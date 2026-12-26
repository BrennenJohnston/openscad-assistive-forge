/**
 * What a person does in the drawing editor, turned into what they feel: which
 * picture goes to the pins, which shape moves on them, and what is said about it.
 *
 * The shape that moves is the one the next change would reach: the row the person
 * went to last, or every selected row when that row is one of them. It stays so
 * while they use the display's own buttons, because leaving the list changes nothing.
 *
 * No pins are made here and nothing is sent. pictures.js draws, and session.js
 * decides when a picture goes out.
 *
 * @license GPL-3.0-or-later
 */

import { pinWindow } from './pins.js';

/** A picture is worked out when nothing new has come for this long, in ms. */
const GATHER = 100;
/** How often a shape that is Off is raised, for a person who comes to it. */
const RAISES = 3;
/**
 * How the shape is marked when the pins rest: among outlines, and in a height, where
 * shapes are filled. Both are a first choice, because no hand has felt them yet.
 */
const MARKS = { outlines: 'filled', height: 'outline' };
/** What the pins look at when there is neither a view box nor a shape. */
const NOWHERE = { x: 0, y: 0, w: 0, h: 0 };

/** Whether a shape has pins. An Offset that leaves nothing of it empties its path. */
const isUp = ({ role, pathData }) => role !== 'ignore' && pathData !== '';

/** A shape that is Off has no mark, so there can be none to compare. */
const isSamePicture = (a, b) =>
  a === b || !!a?.every((pin, at) => pin === b?.[at]);

const isSamePlan = (a, b) =>
  ['rest', 'other', 'mark'].every((name) => isSamePicture(a[name], b[name]));

const frame = (pins) => pins && { pins, line: null };

/**
 * Follows one drawing editor.
 *
 * @param {object} parts
 * @param {object} parts.workspace - The shape list: pictureState() and
 *   getSelectedIndices()
 * @param {object} parts.session - The page's session, as in session.js
 * @param {object} parts.pictures - What createPictures() gives
 * @param {(sentence: string) => void} parts.say - The editor's one voice
 * @param {{allSelected: string, stillRaised: string}} parts.words
 */
export function createFollower({ workspace, session, pictures, say, words }) {
  const pins = session.attach();
  let { facts } = session.state;
  // Where the person went last. A row's number changes when one above it is
  // removed, so its shape's key is kept as soon as that has been looked up.
  let anchor = { row: null, key: null };
  // What the pins were asked for last, or null when they have forgotten it.
  let plan = null;
  let wasAllSelected = false;

  // What has come since the last picture: a person came to a shape, or changed one.
  // A change is shown at once, and all else when they hold still for a moment.
  let timer = null;
  let isLanding = false;
  let isChange = false;

  /** The rows that the next change would reach, by their numbers of now. */
  function targetsAmong(shapes) {
    const shape = shapes.find(({ index, key }) =>
      anchor.key ? key === anchor.key : index === anchor.row
    );
    if (shape) anchor = { row: shape.index, key: shape.key };
    const selected = workspace.getSelectedIndices();
    if (selected.length > 1 && selected.includes(anchor.row)) return selected;
    return shape ? [shape.index] : [];
  }

  /**
   * The shapes as they are, with the numbers of those that are up and of those that
   * are to move. null when there is nothing to draw on. The person's shape is looked
   * up all the same, so that it is the right one when a display is connected later.
   */
  function look() {
    const state = workspace.pictureState();
    const targets = targetsAmong(state.shapes);
    if (!facts) return null;
    const box = pictures.boxOf(state);
    const win = pinWindow(state.view ?? box ?? NOWHERE, facts, box);
    const up = state.shapes.filter(isUp).map(({ index }) => index);
    // Then nothing is left that a moving shape could be told from.
    const isAllSelected =
      targets.length > 1 &&
      up.length > 0 &&
      up.every((row) => targets.includes(row));
    return { state, win, up, targets, isAllSelected };
  }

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

  /** What is said once, and again only when it was otherwise in between. */
  function newsOf({ isAllSelected }) {
    const isNews = isAllSelected && !wasAllSelected;
    wasAllSelected = isAllSelected;
    return isNews ? words.allSelected : null;
  }

  function forget() {
    clearTimeout(timer);
    isLanding = false;
    isChange = false;
  }

  /** Works out one picture for all that comes in a short while. */
  function soon() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const options = { wait: !isChange, landing: isLanding };
      forget();
      const scene = look();
      if (!scene) return;
      draw(scene, options);
      const news = newsOf(scene);
      if (news) say(news);
    }, GATHER);
  }

  /** A change that a person made to some rows, with what there is to say of it. */
  function change(rows) {
    forget();
    const scene = look();
    if (!scene) return null;
    const { state, win, up } = scene;
    const isOff = !rows.some((row) => up.includes(row));
    draw(scene, { twice: isOff });
    const news = newsOf(scene);
    if (!isOff) return news;
    const { stillUp } = pictures.pulsePair(state, 'all', rows, win);
    return stillUp > 0.5 ? words.stillRaised : news;
  }

  const unsubscribe = session.subscribe((now) => {
    if (now.facts === facts) return;
    // Another display, or none: the session has forgotten every picture.
    facts = now.facts;
    plan = null;
    isChange = true;
    soon();
  });

  isChange = true;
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
      const isMove = reason === 'focus' || reason === 'walk';
      if (isMove) anchor = { row: rows[0], key: null };
      // A person who selects several shapes comes to all of them.
      const isSet = reason === 'select' && rows.length > 1;
      if (isMove || (isSet && rows.includes(anchor.row))) isLanding = true;
      if (reason === 'rows') isChange = true;
      soon();
      // At once, before the row the person came to can get another number.
      const scene = isMove && look();
      return reason === 'walk' && scene ? newsOf(scene) : null;
    },

    /** How many shapes of the drawing are up, those out of view too. */
    upCount: () => workspace.pictureState().shapes.filter(isUp).length,

    /**
     * What there is to say of the shapes and has not been said, or null. It is for a
     * host that has something to say itself and makes one message of the two.
     */
    news() {
      const scene = look();
      return scene && newsOf(scene);
    },

    /** Lets go of the display, with every pin down. What comes later does nothing. */
    close() {
      facts = null;
      unsubscribe();
      pins.detach();
    },
  };
}
