/**
 * Whole pictures for a braille dot display, and the pair of them that makes one
 * shape move under a hand.
 *
 * There are two kinds. All shapes: everything On or Cut out as an outline, one
 * pin wide. One height: what is solid at that layer, filled, which is the area
 * the layer's file prints. A pin can only be up or down, so a shape is pointed
 * out by swapping two pictures: the true one, and the same one with the shape's
 * own pins the other way.
 *
 * What the functions are handed:
 *   - a state is {shapes, traced}. A shape is {index, role, layer, pathData}. Its
 *     role is foreground (On), hole (Cut out) or ignore (Off). In a traced
 *     drawing a place is solid when an odd number of its rows lie round it,
 *     whatever their roles say
 *   - show is 'all', or a layer counted from 1
 *   - targets are the `index` of every shape that the next change would reach
 *   - a window and pins are as in pins.js
 *
 * @license GPL-3.0-or-later
 */

import {
  fromPath64,
  ringsFromPathData,
  SCALE,
  toPath64,
} from '../ring-geometry.js';
import {
  buildNestingTree,
  distanceToEdge,
  pointInPolygon,
} from '../svg-nesting.js';
import { compoundLayerRows } from '../svg-preparer.js';
import {
  boxAround,
  cropped,
  cutSpans,
  joinSpans,
  oddSpans,
  outlineOf,
  pinWindow,
  raisePins,
  spansOf,
} from './pins.js';

/** A shape less than this many pins wide or tall is filled and not outlined. */
const SMALL = 4;
/** A mark that changes fewer pins than this is too slight to find by touch. */
const ENOUGH = 6;
/** How closely a drawing is read to see whether a cut leaves anything. */
const CLOSE_READING = { cols: 120, rows: 120 };
/** A corner past an edge by less than this is lost when the files round it. */
const ROUNDING = 0.9 / SCALE;

const countUp = (pins) => pins.reduce((sum, pin) => sum + pin, 0);

/** How much of a picture is up, from 0 to 1. */
const shareUp = (pins) => countUp(pins) / pins.length;

/** How much of one picture's raised pins are up in another, from 0 to 1. */
const shareOf = (pins, picture) =>
  countUp(pins.map((pin, at) => pin & picture[at])) / (countUp(pins) || 1);

/** What is up in any of the pictures. */
function together(pictures, { cols, rows }) {
  const pins = new Uint8Array(cols * rows);
  for (const picture of pictures) {
    for (let at = 0; at < pins.length; at++) pins[at] |= picture[at];
  }
  return pins;
}

/** The blank pins that touch a raised one, at a corner too. */
function pinsAround(pins, { cols, rows }) {
  const around = new Uint8Array(pins.length);
  pins.forEach((pin, at) => {
    if (!pin) return;
    const col = at % cols;
    const row = (at - col) / cols;
    for (let y = Math.max(row - 1, 0); y <= Math.min(row + 1, rows - 1); y++) {
      for (
        let x = Math.max(col - 1, 0);
        x <= Math.min(col + 1, cols - 1);
        x++
      ) {
        if (!pins[y * cols + x]) around[y * cols + x] = 1;
      }
    }
  });
  return around;
}

/** The line next to a shape's outline, on the inside. */
const secondLine = (area, edge, { cols }) =>
  area.map((pin, at) => {
    const col = at % cols;
    const isNext =
      edge[at - cols] ||
      edge[at + cols] ||
      (col > 0 && edge[at - 1]) ||
      (col < cols - 1 && edge[at + 1]);
    return pin && !edge[at] && isNext ? 1 : 0;
  });

const raisedOf = ({ rings }, win) => raisePins(spansOf(rings, win), win);

/** Decided from the whole shape, however much of it is in view. */
const isSmall = ({ box }, { pinsPerUnit }) =>
  !!box && Math.min(box.w, box.h) * pinsPerUnit < SMALL;

const outlines = (shapes, win) =>
  together(
    shapes.map((shape) =>
      outlineOf(raisedOf(shape, win), win, isSmall(shape, win))
    ),
    win
  );

/** Whether a point is inside a shape or on its edge, as the layer files round. */
const covers = ({ rings, box }, point) =>
  !!box &&
  point.x >= box.x &&
  point.y >= box.y &&
  point.x <= box.x + box.w + ROUNDING &&
  point.y <= box.y + box.h + ROUNDING &&
  (rings.reduce((odd, ring) => odd !== pointInPolygon(point, ring), false) ||
    rings.some((ring) => distanceToEdge(point, ring) <= ROUNDING));

/**
 * Cuts shapes out of others one by one, as long as something is left. That is
 * asked of the whole drawing and not of the part in view: a close look into a
 * hole finds nothing left either.
 *
 * @returns {(cut: object) => boolean} False for one that would leave nothing, and
 *   it is not cut out then
 */
function cutterFor(shapes, box) {
  const win = pinWindow(box, CLOSE_READING, box);
  const spans = ({ rings }) => spansOf(rings, win);
  const corners = shapes.flatMap(({ rings }) => rings.flat());
  const cuts = [];
  // The first corner outside every cut. One is enough to know that something is
  // left, and it finds what is too small to meet a line. The lines are read only
  // when every corner is covered.
  let outside = 0;
  let lines = null;
  return (cut) => {
    // The newest first, because it is the likeliest to cover the next corner.
    const all = [cut, ...cuts];
    const isCovered = (corner) => all.some((shape) => covers(shape, corner));
    let next = outside;
    while (next < corners.length && isCovered(corners[next])) next++;
    const hasCorner = next < corners.length;
    if (!hasCorner)
      lines ??= cuts.map(spans).reduce(cutSpans, joinSpans(shapes.map(spans)));
    const left = lines && cutSpans(lines, spans(cut));
    if (!hasCorner && ![...left.rows, ...left.cols].some((line) => line.length))
      return false;
    cuts.push(cut);
    outside = next;
    lines = left;
    return true;
  };
}

/**
 * What is solid at a height of an ordinary drawing: the shapes that are On, less
 * each Cut out one in turn. One that would leave nothing is the paper the drawing
 * sits on, and like the layer files this leaves it out.
 */
function solidSpans(here, win) {
  const on = here.filter(({ role }) => role === 'foreground');
  const box = boxAround(on.map(({ rings }) => rings));
  let solid = joinSpans(on.map(({ rings }) => spansOf(rings, win)));
  if (!box) return solid;
  const leavesSome = cutterFor(on, box);
  for (const cut of here.filter(({ role }) => role === 'hole')) {
    if (leavesSome(cut)) solid = cutSpans(solid, spansOf(cut.rings, win));
  }
  return solid;
}

/** The targets that move: those that count here, or every one if none does. */
function movingOf(shapes, here, targets) {
  const chosen = shapes.filter(({ index }) => targets.includes(index));
  const counted = chosen.filter((shape) => here.includes(shape));
  return counted.length ? counted : chosen;
}

/**
 * The marks that can point out one shape in a picture at rest, the wanted one
 * first. A mark lowers some pins, or none, and then raises some.
 */
function marksFor({ raised, area, isFilled }, { rest, solid }, win, kind) {
  const edge = outlineOf(raised, win, false);
  const second = secondLine(area, edge, win);
  const near = pinsAround(area, win);
  const far = pinsAround(together([area, near], win), win);
  // What is blank here stays blank, and the line goes round it.
  if (solid && shareOf(area, rest) <= 0.5)
    return [{ down: far, up: near }, { up: second }];
  const ringed = { down: near, up: far };
  // Drawn from what stands of it here, so that a hole in it keeps its edge.
  const standing = solid && raised.map((pin, at) => pin & solid[at]);
  const lines = standing
    ? { down: area, up: outlineOf(standing, win, false) }
    : { up: together([edge, second], win) };
  if (isFilled) return [ringed, lines];
  const hidesAnother = area.some((pin, at) => pin && rest[at] && !edge[at]);
  const fill = hidesAnother ? lines : { up: area };
  return [{ filled: fill, ringed }[kind] ?? lines, ringed, lines];
}

/**
 * A path's rings, and the box round them: null for a path without any. The layer
 * files round an ordinary drawing and take a traced one as it is. So does this.
 */
function readPath(pathData, traced) {
  const read = ringsFromPathData(pathData);
  const rings = traced ? read : read.map((ring) => fromPath64(toPath64(ring)));
  return { rings, box: boxAround([rings]) };
}

/** Pictures that keep what they have read, for one editor. */
export function createPictures() {
  let known = { traced: false, paths: new Map() };
  let nesting = { paths: [], tree: null };

  /** The state's shapes with what their paths say. A path is read once. */
  function readShapes({ shapes, traced }) {
    const before = known.traced === traced ? known.paths : new Map();
    const paths = new Map();
    const read = shapes.map((shape) => {
      const { pathData } = shape;
      const path =
        paths.get(pathData) ??
        before.get(pathData) ??
        readPath(pathData, traced);
      paths.set(pathData, path);
      return { ...shape, ...path };
    });
    known = { traced, paths };
    return read;
  }

  function treeOf(shapes) {
    const paths = shapes.map(({ pathData }) => pathData);
    const isKnown =
      paths.length === nesting.paths.length &&
      paths.every((path, i) => path === nesting.paths[i]);
    if (!isKnown) nesting = { paths, tree: buildNestingTree(shapes) };
    return nesting.tree;
  }

  /** The shapes that count: not Off, and in a layer as high as the one shown. */
  function shapesHere(shapes, show, traced) {
    const isOn = ({ role }) => role !== 'ignore';
    if (show === 'all') return shapes.filter(isOn);
    const layers = shapes.map(({ layer }) => layer || 1);
    return traced
      ? compoundLayerRows(shapes, layers, show, treeOf(shapes))
      : shapes.filter((shape, i) => isOn(shape) && layers[i] >= show);
  }

  /** What is solid at a height, with the pins past the grid. */
  const solidAt = (here, traced, win) =>
    raisePins(
      traced
        ? oddSpans(here.map(({ rings }) => spansOf(rings, win)))
        : solidSpans(here, win),
      win
    );

  /**
   * The box round every shape, the ones that are Off too, or round some rows.
   *
   * @param {{shapes: Array}} state
   * @param {number[]} [targets]
   * @returns {{x: number, y: number, w: number, h: number}|null}
   */
  function boxOf(state, targets) {
    const shapes = readShapes(state);
    return boxAround(
      shapes
        .filter(({ index }) => !targets || targets.includes(index))
        .map(({ rings }) => rings)
    );
  }

  /** Every shape that is On or Cut out, as its own outline. */
  function allShapes(state, win) {
    return outlines(shapesHere(readShapes(state), 'all'), win);
  }

  /** What is solid at a layer, filled. */
  function oneHeight(state, layer, win) {
    const here = shapesHere(readShapes(state), layer, state.traced);
    return cropped(solidAt(here, state.traced, win), win);
  }

  /**
   * The two pictures that make the targets move: `rest`, the true one, and
   * `other`, the same with the targets' own pins the other way.
   *
   * @returns {{rest: Uint8Array, other: Uint8Array, own: Uint8Array, stillUp: number}}
   *   `stillUp` is how much of the targets stays up at rest, from 0 to 1
   */
  function pulsePair(state, show, targets, win) {
    const shapes = readShapes(state);
    const here = shapesHere(shapes, show, state.traced);
    const moving = movingOf(shapes, here, targets);
    if (show === 'all') {
      const others = outlines(
        here.filter((shape) => !moving.includes(shape)),
        win
      );
      const line = outlines(moving, win);
      const both = together([others, line], win);
      const [rest, other] = here.includes(moving[0])
        ? [both, others]
        : [others, both];
      const own = line.map((pin, at) => (others[at] ? 0 : pin));
      return { rest, other, own, stillUp: shareOf(line, rest) };
    }
    const rest = cropped(solidAt(here, state.traced, win), win);
    const areas = moving.map((shape) => cropped(raisedOf(shape, win), win));
    const other = rest.slice();
    // The largest first, so that one inside another still moves by itself.
    for (const area of areas.sort((a, b) => countUp(b) - countUp(a))) {
      const isUp = shareOf(area, rest) > 0.5;
      area.forEach((pin, at) => {
        if (pin) other[at] = isUp ? 0 : 1;
      });
    }
    const own = together(areas, win);
    return { rest, other, own, stillUp: shareOf(own, rest) };
  }

  /**
   * The true picture with the targets marked, for a display that rests. Another
   * mark steps in where the wanted one would not show.
   *
   * @param {'filled'|'thick'|'ringed'|'outline'} kind - The first three are for
   *   All shapes, the last two for a height
   * @returns {Uint8Array}
   */
  function restMark(state, show, targets, win, kind) {
    const here = shapesHere(readShapes(state), show, state.traced);
    const solid = show === 'all' ? null : solidAt(here, state.traced, win);
    const rest = solid ? cropped(solid, win) : outlines(here, win);
    const marked = here
      .filter(({ index }) => targets.includes(index))
      .map((shape) => {
        const raised = raisedOf(shape, win);
        const area = cropped(raised, win);
        return { raised, area, isFilled: isSmall(shape, win) };
      })
      .sort((a, b) => countUp(b.area) - countUp(a.area));
    let picture = rest;
    for (const shape of marked) {
      const drawn = marksFor(shape, { rest, solid }, win, kind)
        // Without a pin to raise it would only take something away.
        .filter(({ up }) => countUp(up))
        .map(({ up, down }) =>
          picture.map((pin, at) => (up[at] ? 1 : down?.[at] ? 0 : pin))
        );
      const changed = (next) =>
        countUp(next.map((pin, at) => pin ^ picture[at]));
      picture =
        drawn.find((next) => changed(next) >= ENOUGH) ??
        drawn.reduce((a, b) => (changed(b) > changed(a) ? b : a), picture);
    }
    return picture;
  }

  return { boxOf, allShapes, oneHeight, pulsePair, restMark, shareUp };
}
