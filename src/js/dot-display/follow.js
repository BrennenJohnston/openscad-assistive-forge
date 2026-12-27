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
 * The pins show the outlines of all shapes, or what is solid at one height. Another
 * height leaves the place as it is.
 *
 * The display has keys of its own, which commands.js knows by their dots. They do what
 * the editor's buttons and keys do, and leave the keyboard of the computer where it is.
 * What a person then does in the row that has the keyboard brings them back to it. A
 * finger that presses a shape on the pins goes to it in the same way.
 *
 * Whoever cannot hear the editor reads it on the display's line of braille: the shape
 * they are on, and every sentence that comes of what they do.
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
import { createChords } from './commands.js';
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
/** The side of the picture that each of them goes to. */
const SIDE_OF = { left: 'left', right: 'right', up: 'above', down: 'below' };
/** How much of the display a pan moves by, in whole pins. */
const PAN_SHARE = 1 / 4;
/** Which way a key steps through the heights. */
const HEIGHT_STEPS = { higher: 1, lower: -1 };
/** Keys that do not end the overview: these do nothing by themselves, or go on. */
const PASSING_KEYS = ['Tab', 'Shift', 'Control', 'Alt', 'Meta'];
/** With more of the pins up than this, shapes are hard to tell apart. */
const CROWDED = 0.25;
/** What rounding can make of two numbers that are the same, as a share of them. */
const HAIR = 1e-6;
/** A line of braille that nothing has been written on, for a person who is on no shape. */
const NO_LINE = { parts: null, at: 0, name: null };

/** A shape that is Off has no mark, so there can be none to compare. */
const isSamePicture = (a, b) =>
  a === b || !!a?.every((pin, at) => pin === b?.[at]);

/** The pictures of a plan: the true one, and those that point out the targets in it. */
const IN_PLAN = ['rest', 'other', 'mark'];

const isSamePlan = (a, b) =>
  IN_PLAN.every((name) => isSamePicture(a[name], b[name]));

const frame = (pins) => pins && { pins };

const isSamePage = (a, b) => ['x', 'y', 'w', 'h'].every((k) => a?.[k] === b[k]);

const isZoomed = (a, b) => Math.abs(a.pinsPerUnit / b.pinsPerUnit - 1) > HAIR;

const isSameWindow = (a, b) =>
  !isZoomed(a, b) &&
  [a.x - b.x, a.y - b.y].every((by) => Math.abs(by) * b.pinsPerUnit < HAIR);

const middleOf = ({ x, y, w, h }) => ({ x: x + w / 2, y: y + h / 2 });

/** The shape of a place, {row, key}: by its key, or by its row until that is known. */
const shapeAt = (shapes, { row, key }) =>
  shapes.find((shape) => (key ? shape.key === key : shape.index === row));

/** One message of all that there is to say, or null when there is nothing. */
const joined = (...sentences) => sentences.filter(Boolean).join(' ') || null;

/**
 * Follows one drawing editor.
 *
 * @param {object} parts
 * @param {object} parts.workspace - The shape list: pictureState(),
 *   getSelectedIndices(), setRole(), its two walks, and `picture`, which moves it
 * @param {object} parts.session - The page's session, as in session.js
 * @param {object} parts.pictures - What createPictures() gives
 * @param {object} parts.braille - What createBrailleLine() gives
 * @param {(sentence: string) => void} parts.say - The editor's one voice
 * @param {object} parts.words - DOT_STRINGS
 * @param {() => void} parts.undo - Takes the last change back, and says so
 * @param {'all'|number} [parts.show] - The height to begin with
 * @param {(heights: Map, show: 'all'|number) => void} [parts.onHeights] - Hears which
 *   heights the drawing has, by their names, and which one shows
 */
export function createFollower({
  workspace,
  session,
  pictures,
  braille,
  say,
  words,
  undo,
  show = 'all',
  onHeights = () => {},
}) {
  // The keys that are down count for the display they are on, and not for the next one.
  let { facts } = session.state;
  let chords = createChords(run, facts ?? {});
  const pins = session.attach({
    onKeys: (held) => chords(held),
    onTouch: pointAt,
  });
  // The names of the heights, the lowest first, and the shapes of the drawing that
  // they were read from, by their keys.
  let heights = new Map([['all', words.allShapes]]);
  let known = new Set();
  // Where the person went last. A row's number changes when one above it is
  // removed, so its shape's key is kept as soon as that has been looked up.
  let anchor = { row: null, key: null };
  // The same for the row that has the keyboard, once the display's own keys have gone to
  // another shape from there.
  let keyboardAt = null;
  // While one of those keys goes to a shape, and whether the keyboard has come along.
  let isGoing = false;
  let hasKeyboard = false;
  // What the pins were asked for last, or null when they have forgotten it, and the
  // part of the drawing it shows.
  let plan = null;
  let shown = null;
  // For a finger on the pins, which can show what was asked for a while ago: the newest
  // plans, back to the one whose picture stands there.
  let plans = [];
  let wasAllSelected = false;
  let wasCrowded = false;
  // While the overview shows, the view to go back to: {view, win, natural}.
  let kept = null;
  // The key that has ended it, for as long as it is down.
  let heldKey = null;
  let isOwnMove = false;

  // What has come since the last picture:
  //   isChange   what there is to show is another thing now, and that does not wait
  //   isLanding  a person came to a shape, or to several that they selected
  //   isUntold   and has not been told that it is not at this height
  //   isComing   they came to one, and it has to be in view
  //   isBack     that has ended the overview, and has not been said
  let since = {};
  // A move that has not been told: {before, kind, isUntold}, the window before it, what
  // onPictureMove() was asked last, and what else goes with its message. A mouse asks
  // nothing.
  let moved = null;
  let timer = null;
  // What each shape was last, other than Off, by the shape's key.
  const lastRoles = new WeakMap();
  // The line of braille: the promise of its parts, which of them shows, and what the
  // person's shape was called when it was written.
  let line = NO_LINE;
  let isLineMissing = false;
  // What the editor has said by itself and the line does not have yet: {said, isNamed}.
  // With isNamed the name of the person's shape goes before it.
  let unwritten = null;

  /** The shape the person is on, and the rows that the next change would reach. */
  function followed(shapes) {
    const shape = shapeAt(shapes, anchor);
    if (shape) anchor = { row: shape.index, key: shape.key };
    const selected = workspace.getSelectedIndices();
    const isSet = selected.length > 1 && selected.includes(anchor.row);
    return { shape, targets: isSet ? selected : shape ? [shape.index] : [] };
  }

  /** The shapes as they are. What each of them is, other than Off, is remembered. */
  function readState() {
    const state = workspace.pictureState();
    state.shapes.forEach(({ key, role }) => {
      if (role !== 'ignore') lastRoles.set(key, role);
    });
    return state;
  }

  /** Reads which heights the drawing has, and goes to All shapes if this one is gone. */
  function readHeights(state) {
    const { shapes, layerWords } = state;
    // Between two traces there is no drawing, and that is not another one.
    if (shapes.length) {
      const names = layerWords.length ? layerWords : [words.solidParts];
      heights = new Map([
        ['all', words.allShapes],
        ...names.map((name, i) => [i + 1, name]),
      ]);
      // In another drawing every shape is on the first layer again, and a height
      // without any would leave a hand on blank pins.
      const isOther = !shapes.some(({ key }) => known.has(key));
      if (isOther) known = new Set(shapes.map(({ key }) => key));
      const isBlank = isOther && !pictures.rowsAt(state, show).raised.length;
      if (!heights.has(show) || isBlank) show = 'all';
    }
    onHeights(heights, show);
  }

  /**
   * The shapes as they are, with the numbers of those that have pins at this height, of
   * those that stand up on them and of those that are to move, and the part of the
   * drawing that shows. null when there is nothing to draw on. The person's shape is
   * looked up all the same, so that it is the right one when a display is connected
   * later.
   */
  function look() {
    const state = readState();
    const { shape, targets } = followed(state.shapes);
    if (!facts) return null;
    // An overview ends with its drawing.
    if (kept && !isSamePage(state.natural, kept.natural)) kept = null;
    readHeights(state);
    const box = pictures.boxOf(state);
    const win = pinWindow(state.view ?? box ?? NOWHERE, facts, box);
    const whole = box ? pinWindow(box, facts, box) : win;
    const isWhole = isSameWindow(win, whole);
    const shapeBox = box && shape ? pictures.boxOf(state, [shape.index]) : null;
    const { here, raised } = pictures.rowsAt(state, show);
    // Then nothing is left that a moving shape could be told from.
    const isAllSelected =
      targets.length > 1 &&
      raised.length > 0 &&
      raised.every((row) => targets.includes(row));
    return {
      state,
      show,
      box,
      win,
      whole,
      isWhole,
      shape,
      shapeBox,
      here,
      raised,
      targets,
      isAllSelected,
    };
  }

  /** Whether there are pins to feel. The copy on screen alone is for the eyes. */
  const hasDisplay = () => ['ready', 'lost'].includes(session.state.status);

  /** The name of the person's shape and what it is, or null when they are on none. */
  function nameNow() {
    const { shape } = followed(workspace.pictureState().shapes);
    return shape ? words.onShape(shape.name, shape.word) : null;
  }

  /**
   * Puts sentences on the line of braille, after what the editor has said by itself. It
   * begins with their first part. Without any it stays as it is, unless the person's
   * shape has become something else, as after Undo.
   *
   * @param {string|null} sentences
   * @param {string|null} [message] - What has just been said here, if anything
   */
  function write(sentences, message = null) {
    if (!hasDisplay() || !facts?.lineCells) return;
    const name = nameNow();
    const { said, isNamed } = unwritten ?? {};
    unwritten = null;
    const text = joined(isNamed && name, said, sentences);
    if (!text && name === line.name) return;
    const asked = braille.cellsFor(text ?? name ?? '', facts.lineCells);
    const parts = asked.catch((error) => {
      console.error('[DotDisplay] The braille line could not be made:', error);
      // Nobody misses that of an older message, or of a display that has gone.
      if (line.parts === parts && !isLineMissing) {
        isLineMissing = true;
        // Of two sentences close together only the second is heard, so it has both.
        say(joined(message, words.noLine));
      }
      return [];
    });
    line = { parts, at: 0, name };
    pins.write(parts.then(([first = []]) => first));
  }

  /** Shows the next part of the line, and after the last one the first again. */
  function nextPart() {
    if (!line.parts) return;
    const at = ++line.at;
    pins.write(line.parts.then((parts) => parts[at % parts.length] ?? []));
  }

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

  /** The sides past which there is more that stands up, or null when nothing does. */
  function sidesBeyond({ state, win, raised }) {
    const box = pictures.boxOf(state, raised);
    if (!box) return null;
    const { x, y, w, h } = viewOfWindow(win);
    const hair = HAIR / win.pinsPerUnit;
    return Object.entries({
      left: x - box.x,
      right: box.x + box.w - (x + w),
      above: y - box.y,
      below: box.y + box.h - (y + h),
    })
      .filter(([, past]) => past > hair)
      .map(([side]) => side);
  }

  function beyond(scene) {
    const sides = sidesBeyond(scene);
    return sides?.length ? words.more(sides) : words.noMore;
  }

  /** What is said of a move that found nothing the way it was to go. */
  const stayed = (scene, kind) =>
    sidesBeyond(scene)?.length
      ? joined(words.noMoreThere(SIDE_OF[kind]), beyond(scene))
      : words.inView;

  /** What is said of a view: how close it is, if that is news, and what is beyond. */
  const whereabouts = (scene, isZoomNews) =>
    scene.isWhole
      ? words.whole
      : joined(isZoomNews && zoomOf(scene), beyond(scene));

  /** What is said of a height: its name, and how many shapes stand up there. */
  const heightNow = ({ raised }) =>
    words.atHeight(heights.get(show), raised.length);

  /**
   * What is said of shapes that are On or Cut out and have nothing at this height. One
   * by itself is told where it is.
   */
  function notHere({ state, here }, rows) {
    if (show === 'all' || rows.some((row) => here.includes(row))) return null;
    for (let layer = show - 1; layer > 0; layer--) {
      const lower = pictures.rowsAt(state, layer).here;
      if (lower.some((row) => rows.includes(row)))
        return words.notHere(rows.length === 1 && layer);
    }
    return null;
  }

  /** What there is at the height that shows, with no shape pointed out. */
  const pictureOf = (state, win) =>
    show === 'all'
      ? pictures.allShapes(state, win)
      : pictures.oneHeight(state, show, win);

  /** The true picture, and the two others that point out the targets in it. */
  function planFor(scene) {
    const { state, win, here, targets, isAllSelected } = scene;
    const { rest, other, own } = pictures.pulsePair(state, show, targets, win);
    if (isAllSelected)
      return { scene, rest, other: rest, mark: null, times: 0, isOn: true };
    const isOn = targets.some((row) => here.includes(row));
    const kind = show === 'all' ? MARKS.outlines : MARKS.height;
    const mark = isOn
      ? pictures.restMark(state, show, targets, win, kind)
      : null;
    // Without a pin of its own to move, a shape gets its mark at once.
    const canMove = own.some((pin) => pin);
    const times = isOn ? session.state.pulses : RAISES;
    return { scene, rest, other, mark, times: canMove ? times : 0, isOn };
  }

  /** The newest plan with the picture that stands on the pins. */
  const planThere = () => {
    const there = pins.there();
    const hasIt = (one) =>
      IN_PLAN.some((name) => one[name] && isSamePicture(one[name], there));
    return plans.find(hasIt);
  };

  /** Keeps a plan as the newest one, and forgets those that are over. */
  function keep(next) {
    plans = [next, ...plans.slice(0, plans.indexOf(planThere()) + 1)];
  }

  /**
   * Shows what there is now, if it is not the same as before or if a person has just
   * come to a shape. One that is Off is raised for them, and only then.
   */
  function draw(scene, { wait = false, twice = false, landing = false }) {
    const next = planFor(scene);
    shown = scene.win;
    // Otherwise in between, it is news again, even when nothing is said just now.
    if (!scene.isAllSelected) wasAllSelected = false;
    if (show === 'all' && !isCrowded(next.rest)) wasCrowded = false;
    keep(next);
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

  /**
   * The same for outlines that are too close together. Only a move or a first look says
   * it. In a height the shapes are filled, and a full picture is no crowd.
   */
  function crowdedNews(rest) {
    if (show !== 'all' || wasCrowded || !isCrowded(rest)) return null;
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
    write(message, message);
  }

  /** Shows what there is, and says what came of it. */
  function catchUp() {
    const { isChange, isLanding, isUntold, isComing, isBack } = since;
    since = {};
    let scene = look();
    if (!scene) return;
    if (kept) {
      drawOverview(scene);
      tell(isUntold && notHere(scene, scene.targets));
      return;
    }
    const isFirst = !shown && hasDisplay();
    const isBroughtIn = isComing && bringIn(scene);
    if (isBroughtIn) scene = look();
    draw(scene, { wait: !isChange, landing: isLanding });
    if (moved) {
      moved.isUntold ||= isUntold;
      timer = setTimeout(tellMove, SETTLE - GATHER);
      return;
    }
    const more = joined(
      isUntold && notHere(scene, scene.targets),
      newsOf(scene),
      (isBroughtIn || isFirst) && crowdedNews(plan.rest)
    );
    if (isBroughtIn) {
      const message = joined(words.movedTo(scene.shape.name), more);
      say(message);
      // The line begins with its name, as whenever a person comes to a shape.
      unwritten = { ...unwritten, isNamed: true };
      write(joined(words.movedToIt, more), message);
    } else tell(isBack && words.returned, more);
  }

  /** What a mouse does is told only when the pins show something else after it. */
  function tellMove() {
    // Where am I may have told it by now.
    if (!moved) return;
    const { before, kind, isStuck, isUntold } = moved;
    moved = null;
    const scene = look();
    if (!scene) return;
    const { box, win } = scene;
    const isTold =
      box && hasDisplay() && (kind || !before || !isSameWindow(win, before));
    const isZoom =
      kind === 'in' || kind === 'out' || !before || isZoomed(win, before);
    tell(
      isTold &&
        (isStuck
          ? joined(
              before && isZoomed(win, before) && zoomOf(scene),
              stayed(scene, kind)
            )
          : joined(words.panned[kind], whereabouts(scene, isZoom))),
      isUntold && notHere(scene, scene.targets),
      newsOf(scene),
      isTold && crowdedNews(plan.rest)
    );
  }

  /** Shows on the screen where the pins are, for as long as there are any. */
  function markPlace() {
    const { shape } = facts ? followed(workspace.pictureState().shapes) : {};
    workspace.markPlace(shape?.index ?? null);
  }

  /** Works out one picture for all that comes in a short while. */
  function soon() {
    markPlace();
    clearTimeout(timer);
    timer = setTimeout(catchUp, GATHER);
  }

  /** The whole drawing, with a dashed box round what showed before. */
  function drawOverview(scene) {
    const { state, whole, isAllSelected } = scene;
    const all = pictureOf(state, whole);
    if (!isAllSelected) wasAllSelected = false;
    plan = null;
    const rest = pictures.withBox(all, whole, kept.win);
    keep({ scene: { ...scene, win: whole }, rest });
    pins.show(frame(rest));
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

  /**
   * Shows another height in the same place, and says which one it is and what is there.
   *
   * @param {'all'|number} next
   */
  function setShow(next) {
    const isBack = goBack();
    show = next;
    const scene = look();
    if (!scene) return;
    // Where a move went is no news to a person who has gone on.
    moved = null;
    soon();
    tell(isBack && words.returned, heightNow(scene), newsOf(scene));
  }

  /** The next height up or down. At either end it is the same one, said again. */
  function stepShow(by) {
    const all = [...heights.keys()];
    const at = all.indexOf(show) + by;
    setShow(all[Math.min(Math.max(at, 0), all.length - 1)]);
  }

  /** While the overview shows, any key goes back from it and does nothing else. */
  function onKey(event) {
    const { type, key, repeat } = event;
    const isPress = type === 'keydown' && !repeat;
    const isInOverview = kept && !PASSING_KEYS.includes(key);
    if (isPress) heldKey = isInOverview ? key : null;
    // One that is still down from before the overview does nothing in it either.
    if (key !== heldKey && !(isInOverview && repeat)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (type === 'keyup') heldKey = null;
    if (isPress) endOverview();
  }
  const KEYS = ['keydown', 'keyup'];
  // The editor hears Escape on the document, and this has to be before it.
  KEYS.forEach((type) => window.addEventListener(type, onKey, true));

  /** Goes to a shape by one of the editor's own ways. False when there is none. */
  function go(way, ...where) {
    const from = anchor;
    isGoing = true;
    hasKeyboard = false;
    let isThere = false;
    try {
      isThere = workspace[way](...where);
    } finally {
      isGoing = false;
    }
    if (hasKeyboard) keyboardAt = null;
    else if (isThere) keyboardAt ??= from;
    return isThere;
  }

  /** Goes to another shape from the one the person is on. The editor says which. */
  function walk(way, by) {
    const { shape } = followed(workspace.pictureState().shapes);
    if (!go(way, by, shape ? shape.index : null)) tell(words.noShapeThere);
  }

  /** Goes to the shape that a finger has pressed, by the picture that is under it. */
  function pointAt(pin) {
    const under = planThere();
    // Below the picture is the line of braille.
    if (!under || pin.y >= facts.rows) return;
    const { scene, isOn, rest, other, mark } = under;
    const { state, win, targets } = scene;
    const isThere = (picture) => isSamePicture(picture, pins.there());
    const row = pictures.rowUnder(state, scene.show, pin, win, {
      targets,
      // One that is Off can have gone down since the finger was on it.
      isRaised: !isOn && (isThere(other) || session.state.moving),
      rest,
      mark: isThere(mark) ? mark : null,
    });
    // Its row can have another number by now, or be gone.
    const { key } = state.shapes.find(({ index }) => index === row) ?? {};
    const { shapes } = workspace.pictureState();
    const shape = shapeAt(shapes, { row, key });
    if (shape) go('walkTo', shape.index);
    else tell(words.nothingThere);
  }

  /**
   * The row where the keyboard is, when a person has done something to these rows there
   * and not where the display's keys have gone to since. Otherwise null.
   */
  function rowAtKeyboard(rows) {
    if (!keyboardAt || !rows.length) return null;
    const { shapes } = workspace.pictureState();
    const there = shapeAt(shapes, keyboardAt)?.index;
    const isElsewhere = !followed(shapes).targets.some((row) =>
      rows.includes(row)
    );
    return isElsewhere && rows.includes(there) ? there : null;
  }

  /** Moves the picture, as the editor's own buttons do. What cannot move is all there. */
  function move(how) {
    const { state, box } = look();
    if (state.view && box) workspace.picture[how]();
    else tell(words.whole);
  }

  /** Turns what the next change would reach Off, or back to what it was. */
  function toggle() {
    const { shapes } = readState();
    const { targets } = followed(shapes);
    const those = shapes.filter(({ index }) => targets.includes(index));
    if (!those.length) tell(words.noShape);
    const isAnyUp = those.some(({ role }) => role !== 'ignore');
    const next = ({ key }) =>
      isAnyUp ? 'ignore' : (lastRoles.get(key) ?? 'foreground');
    const roles = new Set(those.map(next));
    for (const role of roles) {
      const rows = those.filter((shape) => next(shape) === role);
      const announce = roles.size === 1;
      workspace.setRole(
        rows.map(({ index }) => index),
        role,
        { announce }
      );
    }
    // On for some and Cut out for others is two changes, and one message.
    if (roles.size > 1) tell(words.asBefore(those.length));
  }

  /** Holds a shape that moves, and moves one that rests. */
  function holdOrMove() {
    if (session.state.moving) {
      session.hold(true);
      tell(words.holding);
    } else {
      session.hold(false);
      follower.moveAgain();
    }
  }

  /** What the keys of a display do, by the names in commands.js. */
  const ACTIONS = {
    previous: () => walk('walkBy', -1),
    next: () => walk('walkBy', 1),
    shapeLeft: () => walk('walkToward', 'left'),
    shapeRight: () => walk('walkToward', 'right'),
    shapeUp: () => walk('walkToward', 'up'),
    shapeDown: () => walk('walkToward', 'down'),
    left: () => move('panLeft'),
    right: () => move('panRight'),
    up: () => move('panUp'),
    down: () => move('panDown'),
    in: () => move('zoomIn'),
    out: () => move('zoomOut'),
    fit: () => move('fit'),
    higher: () => follower.onPictureMove('higher'),
    lower: () => follower.onPictureMove('lower'),
    toggle,
    hold: holdOrMove,
    redraw() {
      session.redraw();
      tell(words.redrawn);
    },
    goTo: () => follower.goToShape(),
    overview: () => follower.overview(),
    where: () => follower.whereAmI(),
    undo,
    nextPart,
  };

  /**
   * Does what keys of the display ask for. While the overview shows, any key only goes
   * back from it, as a key of the computer does, and one that means nothing as well. But
   * to read on is not to go on: what the overview says is longer than a line.
   */
  function run(id) {
    if (id === 'nextPart' || (!endOverview() && id)) ACTIONS[id]();
  }

  /**
   * A change that a person made to some rows, with what the editor says of it by itself,
   * or ''. Gives what there is to say besides.
   */
  function change(rows, said) {
    const { isComing, isBack } = since;
    forget();
    let scene = look();
    if (!scene) return null;
    // A click on another row's choice comes to that shape and changes it in one go.
    const isBroughtIn = isComing && bringIn(scene);
    if (isBroughtIn) scene = look();
    const came = isBroughtIn ? words.movedToIt : isBack && words.returned;
    const { state, win, here } = scene;
    const isOff = !rows.some((row) => here.includes(row));
    if (kept) drawOverview(scene);
    else draw(scene, { twice: isOff });
    const news = newsOf(scene);
    const isStillUp =
      isOff && pictures.pulsePair(state, show, rows, win).stillUp > 0.5;
    const more = joined(
      came,
      isOff && notHere(scene, rows),
      isStillUp ? words.stillRaised : news
    );
    unwritten = { said, isNamed: !said };
    write(more);
    return more;
  }

  const unsubscribe = session.subscribe((now) => {
    if (now.facts === facts) return;
    goBack();
    // Another display, or none: the session has forgotten every picture. What is said
    // of a new one is about all shapes, so that is what it begins with.
    facts = now.facts;
    chords = createChords(run, facts ?? {});
    line = NO_LINE;
    unwritten = null;
    show = 'all';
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

  const follower = {
    /**
     * Hears what a person did, from the shape list.
     *
     * @param {'focus'|'walk'|'select'|'role'|'layer'|'view'|'rows'} reason
     * @param {number[]} rows
     * @param {string} [said] - What the editor says of it by itself, for a role, a layer
     *   or a selection. It is '' when a control has said it already
     * @returns {string|null} One more sentence, for a role, a layer or a walk
     */
    onPictureState(reason, rows, said = '') {
      const isArrival = reason === 'focus' || reason === 'walk';
      if (reason === 'focus' && isGoing) {
        hasKeyboard = true;
        return null;
      }
      if (reason === 'focus') keyboardAt = null;
      const back = isArrival ? null : rowAtKeyboard(rows);
      if (back !== null) follower.onPictureState('focus', [back]);
      if (reason === 'role' || reason === 'layer') return change(rows, said);
      if (reason === 'view') {
        if (isOwnMove) return null;
        // When a mouse moves the picture of the overview, that ends it.
        kept = null;
        since.isComing = false;
        moved ??= { before: shown };
      }
      if (isArrival) {
        if (goBack()) since.isBack = true;
        anchor = { row: rows[0], key: null };
        since.isComing = true;
        unwritten = { said: null, isNamed: true };
        // Where a move went is no news to a person who has gone on.
        moved = null;
      }
      // Several are counted, and one is named as well.
      if (reason === 'select' && said)
        unwritten = { said, isNamed: rows.length < 2 };
      // A person who selects several shapes comes to all of them. Their own may have
      // another number by now, so it is looked up.
      const isSet =
        reason === 'select' &&
        followed(workspace.pictureState().shapes).targets.length > 1;
      if (isArrival || isSet) {
        since.isLanding = true;
        since.isUntold = reason !== 'walk';
      }
      if (reason === 'rows') since.isChange = true;
      soon();
      // At once, before the row the person came to can get another number.
      const scene = isArrival && look();
      if (reason !== 'walk' || !scene) return null;
      const { isBack } = since;
      since.isBack = false;
      const more = joined(
        bringIn(scene) ? words.movedToIt : isBack && words.returned,
        notHere(scene, scene.targets),
        newsOf(scene)
      );
      unwritten.said = more;
      return more;
    },

    /**
     * Gives the view for a key or a button that moves the picture, or that shows
     * another height of it. The view stays the same then.
     *
     * @param {'in'|'out'|'left'|'right'|'up'|'down'|'fit'|'higher'|'lower'} kind
     * @returns {{x: number, y: number, w: number, h: number}|null} null for the usual
     *   rule: without a display, and for a move in a drawing without a shape
     */
    onPictureMove(kind) {
      if (endOverview()) return workspace.pictureState().view;
      const scene = hasDisplay() && look();
      if (!scene) return null;
      if (HEIGHT_STEPS[kind]) {
        stepShow(HEIGHT_STEPS[kind]);
        return scene.state.view;
      }
      if (!scene.box) return null;
      const sides = PANS[kind] && sidesBeyond(scene);
      const isNoneThere = Boolean(sides && !sides.includes(SIDE_OF[kind]));
      // To go there would only push the drawing off the pins.
      const view = isNoneThere
        ? (scene.state.view ?? viewOfWindow(scene.win))
        : viewAfter(kind, scene);
      const isStuck =
        kind in PANS &&
        isSameWindow(pinWindow(view, facts, scene.box), scene.win);
      moved = { before: shown, ...moved, kind, isStuck };
      return view;
    },

    /** Brings the person's shape to the middle, and moves it once more. */
    goToShape() {
      if (goBack()) soon();
      const scene = look();
      if (!scene) return;
      const { shape, shapeBox, win, whole } = scene;
      if (!shapeBox) {
        tell(words.noShape);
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
      // The message names it.
      unwritten = null;
      const now = look();
      draw(now, { landing: true });
      tell(
        words.movedTo(shape.name),
        notHere(now, [shape.index]),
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
      shown = win;
      moveTo(wholeView(scene));
      forget();
      drawOverview(look());
      tell(words.overview);
    },

    /** Goes back from it. False when there is none. */
    endOverview,

    setShow,
    stepShow,

    /** Moves what the next change would reach once more. While held, it moves once. */
    moveAgain() {
      if (endOverview()) return;
      const scene = look();
      if (!scene) return;
      // As if the person had just come to it, so that one that is Off shows itself too.
      draw(scene, { landing: true });
      session.moveAgain();
      // Held, it moves this once, and to show it anew for having come would end that.
      if (session.state.holding) since.isLanding = false;
      const { targets, isAllSelected } = scene;
      wasAllSelected = isAllSelected;
      const isMoving = plan.times ? words.moving : words.cannotMove;
      tell(
        isAllSelected && words.allSelected,
        !isAllSelected && (targets.length ? isMoving : words.noShape),
        notHere(scene, targets)
      );
    },

    /** Says the shape, what height shows, how close it is, and what is beyond. */
    whereAmI() {
      if (goBack()) soon();
      const scene = look();
      if (!scene) return;
      moved = null;
      // The message names it.
      unwritten = null;
      const { shape, isWhole } = scene;
      const place = [heights.get(show), zoomOf(scene)];
      const here = shape
        ? words.here(shape.name, shape.word, ...place)
        : words.hereNoShape(...place);
      tell(
        here,
        !isWhole && beyond(scene),
        shape && notHere(scene, [shape.index]),
        newsOf(scene)
      );
    },

    tell,

    /** Hears what Undo and Redo did, in the editor's own words. */
    onSaid(sentence) {
      unwritten = { said: sentence, isNamed: false };
      soon();
    },

    /** How many shapes the drawing has that are not Off, those out of view too. */
    upCount: () => pictures.rowsAt(workspace.pictureState(), 'all').here.length,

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
        crowdedNews(pictureOf(state, win))
      );
    },

    /** Lets go of the display, with every pin down. What comes later does nothing. */
    close() {
      goBack();
      facts = null;
      markPlace();
      line = NO_LINE;
      KEYS.forEach((type) => window.removeEventListener(type, onKey, true));
      unsubscribe();
      pins.detach();
    },
  };
  return follower;
}
