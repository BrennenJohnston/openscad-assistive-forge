/**
 * What a person does in the drawing editor, turned into what they feel: which
 * picture goes to the pins, which shape moves on them, and what is said about it.
 *
 * The shape that moves is the one the next change would reach: the row the person
 * went to last, or every selected row when that row is one of them. It stays so
 * while they use the display's own buttons, because leaving the list changes nothing.
 *
 * The screen and the pins share one view, so that a person who looks on sees the same
 * place. With a display connected, the keys and buttons that move it go by the pins,
 * and the shape the person is on is not lost: a zoom is about it, and coming to it
 * brings it into view. navigation.js has the arithmetic. A mouse and fingers move the
 * picture as ever.
 *
 * No pins are made here and nothing is sent. pictures.js draws, and session.js
 * decides when a picture goes out.
 *
 * @license GPL-3.0-or-later
 */

import {
  centeredOn,
  grownToHold,
  keptOnDrawing,
  movedBy,
  movedToShow,
  PINCH_MIN_SHARE,
  ZOOM_STEP,
  zoomedView,
} from '../drawing-editor/navigation.js';
import { pinWindow, viewOfWindow } from './pins.js';

/** A picture is worked out when nothing new has come for this long, in ms. */
const GATHER = 100;
/** A move is told when no other has come for this long: people press several in a row. */
const SETTLE = 400;
/** How often a shape that is Off is raised, for a person who comes to it. */
const RAISES = 3;
/**
 * How the shape is marked when the pins rest: among outlines, and in a height, where
 * shapes are filled. Both are a first choice, because no hand has felt them yet.
 */
const MARKS = { outlines: 'filled', height: 'outline' };
/** What the pins look at when there is neither a view box nor a shape. */
const NOWHERE = { x: 0, y: 0, w: 0, h: 0 };
/** The ways a pan goes, across and down. */
const PANS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
/** How much of the display a pan moves by, in whole pins. */
const PAN_SHARE = 1 / 4;
/** With more of the pins up than this, shapes are hard to tell apart. */
const CROWDED = 0.25;
/** What rounding can make of two numbers that are the same, as a share of them. */
const HAIR = 1e-6;

/** Whether a shape has pins. An Offset that leaves nothing of it empties its path. */
const isUp = ({ role, pathData }) => role !== 'ignore' && pathData !== '';

/** A shape that is Off has no mark, so there can be none to compare. */
const isSamePicture = (a, b) =>
  a === b || !!a?.every((pin, at) => pin === b?.[at]);

const isSamePlan = (a, b) =>
  ['rest', 'other', 'mark'].every((name) => isSamePicture(a[name], b[name]));

const frame = (pins) => pins && { pins, line: null };

const isSamePage = (a, b) => ['x', 'y', 'w', 'h'].every((k) => a?.[k] === b[k]);

const isZoomed = (a, b) => Math.abs(a.pinsPerUnit / b.pinsPerUnit - 1) > HAIR;

const isSameWindow = (a, b) =>
  !isZoomed(a, b) &&
  [a.x - b.x, a.y - b.y].every((by) => Math.abs(by) * b.pinsPerUnit < HAIR);

const middleOf = ({ x, y, w, h }) => ({ x: x + w / 2, y: y + h / 2 });

/** One message of all that there is to say, or null when there is nothing. */
const joined = (...sentences) => sentences.filter(Boolean).join(' ') || null;

/**
 * Follows one drawing editor.
 *
 * @param {object} parts
 * @param {object} parts.workspace - The shape list: pictureState(),
 *   getSelectedIndices() and picture.setView()
 * @param {object} parts.session - The page's session, as in session.js
 * @param {object} parts.pictures - What createPictures() gives
 * @param {(sentence: string) => void} parts.say - The editor's one voice
 * @param {object} parts.words - DOT_STRINGS
 */
export function createFollower({ workspace, session, pictures, say, words }) {
  const pins = session.attach();
  let { facts } = session.state;
  // Where the person went last. A row's number changes when one above it is
  // removed, so its shape's key is kept as soon as that has been looked up.
  let anchor = { row: null, key: null };
  // What the pins were asked for last, or null when they have forgotten it, and the
  // part of the drawing it shows.
  let plan = null;
  let shown = null;
  let wasAllSelected = false;
  let wasCrowded = false;
  // While the overview shows, the view to go back to: {view, win, natural}.
  let kept = null;
  let isOwnMove = false;

  // What has come since the last picture:
  //   isChange   what there is to show is another thing now, and that does not wait
  //   isLanding  a person came to a shape, or to several that they selected
  //   isComing   they came to one, and it has to be in view
  //   isBack     that has ended the overview, and has not been said
  let since = {};
  // A move that has not been told: {before, kind}, the window before it, and what
  // onPictureMove() was asked last. A mouse asks nothing.
  let moved = null;
  let timer = null;

  /** The shape the person is on, and the rows that the next change would reach. */
  function followed(shapes) {
    const shape = shapes.find(({ index, key }) =>
      anchor.key ? key === anchor.key : index === anchor.row
    );
    if (shape) anchor = { row: shape.index, key: shape.key };
    const selected = workspace.getSelectedIndices();
    const isSet = selected.length > 1 && selected.includes(anchor.row);
    return { shape, targets: isSet ? selected : shape ? [shape.index] : [] };
  }

  /**
   * The shapes as they are, with the numbers of those that are up and of those that
   * are to move, and the part of the drawing that shows. null when there is nothing to
   * draw on. The person's shape is looked up all the same, so that it is the right one
   * when a display is connected later.
   */
  function look() {
    const state = workspace.pictureState();
    const { shape, targets } = followed(state.shapes);
    if (!facts) return null;
    // An overview ends with its drawing.
    if (kept && !isSamePage(state.natural, kept.natural)) kept = null;
    const box = pictures.boxOf(state);
    const win = pinWindow(state.view ?? box ?? NOWHERE, facts, box);
    const whole = box ? pinWindow(box, facts, box) : win;
    const isWhole = isSameWindow(win, whole);
    const shapeBox = box && shape ? pictures.boxOf(state, [shape.index]) : null;
    const up = state.shapes.filter(isUp).map(({ index }) => index);
    // Then nothing is left that a moving shape could be told from.
    const isAllSelected =
      targets.length > 1 &&
      up.length > 0 &&
      up.every((row) => targets.includes(row));
    return {
      state,
      box,
      win,
      whole,
      isWhole,
      shape,
      shapeBox,
      up,
      targets,
      isAllSelected,
    };
  }

  /** Whether there are pins to feel. The copy on screen alone is for the eyes. */
  const hasDisplay = () => ['ready', 'lost'].includes(session.state.status);

  /** Shows a view on the screen as well. That the list then tells of it is no news. */
  function moveTo(view) {
    isOwnMove = true;
    workspace.picture.setView(view);
    isOwnMove = false;
  }

  /** The page, and the shapes that lie beside it. */
  const wholeView = ({ state, box }) =>
    state.natural ? grownToHold(state.natural, box) : box;

  /** The view itself, or the whole drawing when the pins would show all of it. */
  const orWhole = (view, scene) =>
    isSameWindow(pinWindow(view, facts, scene.box), scene.whole)
      ? wholeView(scene)
      : view;

  /** The part of the person's shape that is closest to the middle of a view. */
  const partIn = (view, { state, shape }) =>
    pictures.closestPart(state, shape.index, pinWindow(view, facts, null));

  /**
   * The view moved as little as it can be for the person's shape to be felt. All of it
   * is there, across or down or both ways, wherever it fits: a wide, low display often
   * has room for one side and not for the other. And when that shows not one pin of it,
   * the closest part comes in.
   */
  function holding(view, scene) {
    const { shapeBox } = scene;
    if (!shapeBox) return view;
    const pin = view.w / facts.cols;
    const { x, y, w, h } = shapeBox;
    const withSides = (other) => ({
      ...other,
      ...(w <= view.w && { x, w }),
      ...(h <= view.h && { y, h }),
    });
    const held = movedToShow(view, withSides(view), pin);
    const part = partIn(held, scene);
    if (part.isInView) return held;
    // With a quarter of the display beyond it, so that a hand comes across it.
    const around = zoomedView(centeredOn(held, part), 2);
    return movedToShow(held, withSides(around), pin);
  }

  /** Zoomed about the person's shape, or about the middle when they are on none. */
  function zoomed(kind, scene) {
    const { box, shapeBox, win, whole } = scene;
    const most = whole.pinsPerUnit / PINCH_MIN_SHARE / win.pinsPerUnit;
    const factor =
      kind === 'in' ? Math.max(Math.min(ZOOM_STEP, most), 1) : 1 / ZOOM_STEP;
    const view = viewOfWindow(win);
    let about = null;
    if (shapeBox) {
      // About the middle of a side that fits afterwards. The middle of one that does
      // not can be empty ground, so there a part stays where the hand has just felt it.
      const middle = middleOf(shapeBox);
      const part = partIn(view, scene);
      about = {
        x: (shapeBox.w * factor <= view.w ? middle : part).x,
        y: (shapeBox.h * factor <= view.h ? middle : part).y,
      };
    }
    const next = zoomedView(view, factor, about);
    return holding(keptOnDrawing(next, box), scene);
  }

  /** The view after a key or a button that moves the picture. */
  function viewAfter(kind, scene) {
    const { box, win, whole } = scene;
    if (kind === 'fit') return wholeView(scene);
    if (PANS[kind]) {
      const [across, down] = PANS[kind];
      const step = (pins) => Math.round(pins * PAN_SHARE) / win.pinsPerUnit;
      const view = movedBy(
        viewOfWindow(win),
        across * step(facts.cols),
        down * step(facts.rows),
        box
      );
      return orWhole(view, scene);
    }
    const view = zoomed(kind, scene);
    // As far out as the whole drawing, it is the whole drawing.
    const isFar = view.w > viewOfWindow(whole).w * (1 - HAIR);
    return isFar ? wholeView(scene) : orWhole(view, scene);
  }

  /**
   * Brings the shape that a person came to into view. False when it is there, and for
   * one that does not fit when a part of it is there.
   */
  function bringIn(scene) {
    const { shapeBox } = scene;
    if (!hasDisplay() || !shapeBox) return false;
    const view = viewOfWindow(scene.win);
    const doesFit = shapeBox.w <= view.w && shapeBox.h <= view.h;
    if (!doesFit && partIn(view, scene).isInView) return false;
    const next = holding(view, scene);
    if (next === view) return false;
    moveTo(orWhole(next, scene));
    return true;
  }

  /** How close the view is, against the whole drawing. */
  function zoomOf({ win, whole, isWhole }) {
    if (isWhole) return words.whole;
    // The hair makes 2.25 times the same number on the way in and on the way out.
    const times = win.pinsPerUnit / whole.pinsPerUnit + HAIR;
    return words.zoomed(Number(times.toFixed(1)));
  }

  /** Past which edges there is more. What is Off is not up, and does not count. */
  function beyond({ state, win, up }) {
    const box = pictures.boxOf(state, up);
    if (!box) return words.noMore;
    const { x, y, w, h } = viewOfWindow(win);
    const hair = HAIR / win.pinsPerUnit;
    const sides = Object.entries({
      left: x - box.x,
      right: box.x + box.w - (x + w),
      above: y - box.y,
      below: box.y + box.h - (y + h),
    }).filter(([, past]) => past > hair);
    return sides.length
      ? words.more(sides.map(([side]) => side))
      : words.noMore;
  }

  /** What is said of a view: how close it is, if that is news, and what is beyond. */
  const whereabouts = (scene, isZoomNews) =>
    scene.isWhole
      ? words.whole
      : joined(isZoomNews && zoomOf(scene), beyond(scene));

  /** The true picture, and the two others that point out the targets in it. */
  function planFor({ state, win, up, targets, isAllSelected }) {
    const { rest, other, own } = pictures.pulsePair(state, 'all', targets, win);
    if (isAllSelected)
      return { rest, other: rest, mark: null, times: 0, isOn: true };
    const isOn = targets.some((row) => up.includes(row));
    const mark = isOn
      ? pictures.restMark(state, 'all', targets, win, MARKS.outlines)
      : null;
    // Without a pin of its own to move, a shape gets its mark at once.
    const canMove = own.some((pin) => pin);
    const times = isOn ? session.state.pulses : RAISES;
    return { rest, other, mark, times: canMove ? times : 0, isOn };
  }

  /**
   * Shows what there is now, if it is not the same as before or if a person has just
   * come to a shape. One that is Off is raised for them, and only then.
   */
  function draw(scene, { wait = false, twice = false, landing = false }) {
    const next = planFor(scene);
    shown = scene.win;
    if (!isCrowded(next.rest)) wasCrowded = false;
    if (plan && isSamePlan(next, plan) && !landing) return;
    const moves = next.isOn || landing;
    const isTrue = plan && isSamePicture(next.rest, plan.rest);
    if (!isTrue || !moves) pins.show(frame(next.rest), { wait, twice });
    if (moves) {
      const { rest, other, mark, times } = next;
      pins.pulse({
        rest: frame(rest),
        other: frame(other),
        mark: frame(mark),
        times,
      });
    }
    plan = next;
  }

  const isCrowded = (rest) => pictures.shareUp(rest) > CROWDED;

  /** What is said once, and again only when it was otherwise in between. */
  function newsOf({ isAllSelected }) {
    const isNews = isAllSelected && !wasAllSelected;
    wasAllSelected = isAllSelected;
    return isNews ? words.allSelected : null;
  }

  /** The same for a picture that is too full. Only a move or a first look says it. */
  function crowdedNews(rest) {
    if (wasCrowded || !isCrowded(rest)) return null;
    wasCrowded = true;
    return words.crowded;
  }

  function forget() {
    clearTimeout(timer);
    since = {};
    moved = null;
  }

  /** Says all there is to say in one message, and nothing when there is nothing. */
  function tell(...sentences) {
    const message = joined(...sentences);
    if (message) say(message);
  }

  /** Shows what there is, and says what came of it. */
  function catchUp() {
    const { isChange, isLanding, isComing, isBack } = since;
    since = {};
    let scene = look();
    if (!scene) return;
    // Otherwise in between, it is news again, even when nothing is said just now.
    if (!scene.isAllSelected) wasAllSelected = false;
    if (kept) {
      drawOverview(scene);
      return;
    }
    const isFirst = !shown && hasDisplay();
    const isBroughtIn = isComing && bringIn(scene);
    if (isBroughtIn) scene = look();
    draw(scene, { wait: !isChange, landing: isLanding });
    if (moved) {
      timer = setTimeout(tellMove, SETTLE - GATHER);
      return;
    }
    tell(
      isBroughtIn ? words.movedTo(scene.shape.name) : isBack && words.returned,
      newsOf(scene),
      (isBroughtIn || isFirst) && crowdedNews(plan.rest)
    );
  }

  /** What a mouse does is told only when the pins show something else after it. */
  function tellMove() {
    // Where am I may have told it by now.
    if (!moved) return;
    const { before, kind } = moved;
    moved = null;
    const scene = look();
    if (!scene) return;
    const { box, win } = scene;
    const isTold =
      box && hasDisplay() && (kind || !before || !isSameWindow(win, before));
    const isZoom =
      kind === 'in' || kind === 'out' || !before || isZoomed(win, before);
    tell(
      isTold && whereabouts(scene, isZoom),
      newsOf(scene),
      isTold && crowdedNews(plan.rest)
    );
  }

  /** Works out one picture for all that comes in a short while. */
  function soon() {
    clearTimeout(timer);
    timer = setTimeout(catchUp, GATHER);
  }

  /** The whole drawing, with a dashed box round what showed before. */
  function drawOverview({ state, whole }) {
    const all = pictures.allShapes(state, whole);
    plan = null;
    pins.show(frame(pictures.withBox(all, whole, kept.win)));
  }

  /** Ends the overview, and shows the view from before it. False if there is none. */
  function goBack() {
    if (!kept) return false;
    const { view, natural } = kept;
    kept = null;
    // Another drawing may have come since, and the view would mean nothing there.
    if (!isSamePage(workspace.pictureState().natural, natural)) return false;
    moveTo(view);
    return true;
  }

  function endOverview() {
    if (!goBack()) return false;
    const scene = look();
    draw(scene, {});
    tell(words.returned, newsOf(scene));
    return true;
  }

  /** A change that a person made to some rows, with what there is to say of it. */
  function change(rows) {
    const { isComing, isBack } = since;
    forget();
    let scene = look();
    if (!scene) return null;
    // A click on another row's choice comes to that shape and changes it in one go.
    const isBroughtIn = isComing && bringIn(scene);
    if (isBroughtIn) scene = look();
    const came = isBroughtIn ? words.movedToIt : isBack && words.returned;
    const { state, win, up } = scene;
    const isOff = !rows.some((row) => up.includes(row));
    if (kept) drawOverview(scene);
    else draw(scene, { twice: isOff });
    const news = newsOf(scene);
    if (!isOff) return joined(came, news);
    const { stillUp } = pictures.pulsePair(state, 'all', rows, win);
    return joined(came, stillUp > 0.5 ? words.stillRaised : news);
  }

  const unsubscribe = session.subscribe((now) => {
    if (now.facts === facts) return;
    goBack();
    // Another display, or none: the session has forgotten every picture.
    facts = now.facts;
    plan = null;
    shown = null;
    moved = null;
    if (hasDisplay()) {
      // One that has just been connected is told all that is true of it.
      wasAllSelected = false;
      wasCrowded = false;
    }
    since.isChange = true;
    soon();
  });

  since.isChange = true;
  soon();

  return {
    /**
     * Hears what a person did, from the shape list.
     *
     * @param {'focus'|'walk'|'select'|'role'|'layer'|'view'|'rows'} reason
     * @param {number[]} rows
     * @returns {string|null} One more sentence, for a role, a layer or a walk
     */
    onPictureState(reason, rows) {
      if (reason === 'role' || reason === 'layer') return change(rows);
      if (reason === 'view') {
        if (isOwnMove) return null;
        // When a mouse moves the picture of the overview, that ends it.
        kept = null;
        since.isComing = false;
        moved ??= { before: shown };
      }
      const isArrival = reason === 'focus' || reason === 'walk';
      if (isArrival) {
        if (goBack()) since.isBack = true;
        anchor = { row: rows[0], key: null };
        since.isComing = true;
        // Where a move went is no news to a person who has gone on.
        moved = null;
      }
      // A person who selects several shapes comes to all of them.
      const isSet = reason === 'select' && rows.length > 1;
      if (isArrival || (isSet && rows.includes(anchor.row)))
        since.isLanding = true;
      if (reason === 'rows') since.isChange = true;
      soon();
      // At once, before the row the person came to can get another number.
      const scene = isArrival && look();
      if (reason !== 'walk' || !scene) return null;
      const { isBack } = since;
      since.isBack = false;
      return joined(
        bringIn(scene) ? words.movedToIt : isBack && words.returned,
        newsOf(scene)
      );
    },

    /**
     * Gives the view for a key or a button that moves the picture.
     *
     * @param {'in'|'out'|'left'|'right'|'up'|'down'|'fit'} kind
     * @returns {{x: number, y: number, w: number, h: number}|null} null for the usual
     *   rule: without a display, and in a drawing without a shape
     */
    onPictureMove(kind) {
      if (endOverview()) return workspace.pictureState().view;
      const scene = hasDisplay() && look();
      if (!scene?.box) return null;
      moved = { before: shown, ...moved, kind };
      return viewAfter(kind, scene);
    },

    /** Brings the person's shape to the middle, and moves it once more. */
    goToShape() {
      if (goBack()) soon();
      const scene = look();
      if (!scene) return;
      const { shape, shapeBox, win, whole } = scene;
      if (!shapeBox) {
        say(words.noShape);
        return;
      }
      const from = centeredOn(viewOfWindow(win), middleOf(shapeBox));
      // Out by whole steps, until it fits with one blank pin all round.
      const { cols, rows } = facts;
      const fill = Math.max(
        (shapeBox.w / from.w) * (cols / (cols - 2)),
        (shapeBox.h / from.h) * (rows / (rows - 2))
      );
      const steps = Math.ceil(Math.log(fill) / Math.log(ZOOM_STEP));
      const view = zoomedView(from, ZOOM_STEP ** Math.min(-steps, 0));
      const isFar = view.w > viewOfWindow(whole).w * (1 + HAIR);
      moveTo(isFar ? wholeView(scene) : orWhole(view, scene));
      forget();
      const now = look();
      draw(now, { landing: true });
      tell(
        words.movedTo(shape.name),
        whereabouts(now, isZoomed(now.win, win)),
        newsOf(now),
        crowdedNews(plan.rest)
      );
    },

    /** Shows the whole drawing for a while, with the place the person was at. */
    overview() {
      if (endOverview()) return;
      const scene = look();
      if (!scene) return;
      if (scene.isWhole) {
        moved = null;
        tell(words.whole, newsOf(scene));
        return;
      }
      const { state, win } = scene;
      kept = { view: state.view, win, natural: state.natural };
      moveTo(wholeView(scene));
      forget();
      drawOverview(look());
      say(words.overview);
    },

    /** Goes back from it. False when there is none. */
    endOverview,

    /** Says the shape, what height shows, how close it is, and what is beyond. */
    whereAmI() {
      if (goBack()) soon();
      const scene = look();
      if (!scene) return;
      moved = null;
      const { shape, isWhole } = scene;
      const zoom = zoomOf(scene);
      const here = shape
        ? words.here(shape.name, shape.word, words.allShapes, zoom)
        : words.hereNoShape(words.allShapes, zoom);
      tell(here, !isWhole && beyond(scene), newsOf(scene));
    },

    /** How many shapes of the drawing are up, those out of view too. */
    upCount: () => workspace.pictureState().shapes.filter(isUp).length,

    /**
     * What there is to say of a display that has just been connected, or null. It is
     * for a host that has something to say itself and makes one message of the two.
     */
    news() {
      const scene = look();
      if (!scene) return null;
      const { state, win, isWhole } = scene;
      return joined(
        !isWhole && whereabouts(scene, true),
        newsOf(scene),
        crowdedNews(pictures.allShapes(state, win))
      );
    },

    /** Lets go of the display, with every pin down. What comes later does nothing. */
    close() {
      goBack();
      facts = null;
      unsubscribe();
      pins.detach();
    },
  };
}
