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
  viewOfWindow,
} from './pins.js';

/** A shape less than this many pins wide or tall is filled and not outlined. */
const SMALL = 4;
/** A mark that changes fewer pins than this is too slight to find by touch. */
const ENOUGH = 6;
/** A dashed box is at least this many pins wide and tall, so that a hand can tell it. */
const LEAST_BOX = 6;
/** The pins of a Monarch, with the row where its line of braille begins. */
const MONARCH = { cols: 96, rows: 40, lineTop: 37 };
/** How closely a drawing is read to see whether a cut leaves anything. */
const CLOSE_READING = { cols: 120, rows: 120 };
/** A corner past an edge by less than this is lost when the files round it. */
const ROUNDING = 0.9 / SCALE;

// Loops, because a call for each pin is slow, and 1,000 shapes ask this thousands of times.
function countUp(pins) {
  let count = 0;
  for (const pin of pins) count += pin;
  return count;
}

/** How much of a picture is up, from 0 to 1. */
const shareUp = (pins) => countUp(pins) / pins.length;

/** How much of one picture's raised pins are up in another, from 0 to 1. */
function shareOf(pins, picture) {
  let both = 0;
  for (let at = 0; at < pins.length; at++) both += pins[at] & picture[at];
  return both / (countUp(pins) || 1);
}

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

/** The pins as close to a finger as this, across and down. */
const pinsNear = ({ x, y }, far, { cols, rows }) =>
  [...Array(cols * rows).keys()].filter(
    (at) =>
      Math.abs((at % cols) - x) <= far &&
      Math.abs(Math.floor(at / cols) - y) <= far
  );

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

/** The point on some rings that is closest to a point. null when there is none. */
function closestOn(rings, { x, y }) {
  let closest = null;
  let least = Infinity;
  for (const ring of rings) {
    ring.forEach((to, n) => {
      const from = ring.at(n - 1);
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const long = dx * dx + dy * dy;
      const along = ((x - from.x) * dx + (y - from.y) * dy) / long;
      const share = long ? Math.min(Math.max(along, 0), 1) : 0;
      const point = { x: from.x + share * dx, y: from.y + share * dy };
      const far = (point.x - x) ** 2 + (point.y - y) ** 2;
      if (far < least) {
        least = far;
        closest = point;
      }
    });
  }
  return closest;
}

/**
 * Where the first and the last pin of one side of a dashed box stand. An edge of it
 * that lies past the display stands on the display's own edge.
 */
function sideOfBox(from, size, most) {
  const first = Math.max(Math.round(from), 0);
  const last = Math.min(Math.round(from + size), most) - 1;
  const short = LEAST_BOX - (last - first + 1);
  if (short <= 0) return [first, last];
  const start = first - Math.floor(short / 2);
  const held = Math.min(Math.max(start, 0), most - LEAST_BOX);
  return [held, held + LEAST_BOX - 1];
}

/**
 * A picture with a dashed box over it, round what another window shows: two pins up
 * and two down in turn along its edges, whatever stands there.
 */
function withBox(pins, win, shown) {
  const { x, y, w, h } = viewOfWindow(shown);
  const scale = win.pinsPerUnit;
  const [left, right] = sideOfBox((x - win.x) * scale, w * scale, win.cols);
  const [top, bottom] = sideOfBox((y - win.y) * scale, h * scale, win.rows);
  return pins.map((pin, at) => {
    const col = at % win.cols;
    const row = (at - col) / win.cols;
    const isOver = col >= left && col <= right && row >= top && row <= bottom;
    const isInside = col > left && col < right && row > top && row < bottom;
    if (!isOver || isInside) return pin;
    return (col - left + row - top) % 4 < 2 ? 1 : 0;
  });
}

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
 * Each shape's own pins, the largest shape first, so that one inside another comes
 * later. They are counted once, because a drawing can have 1,000 shapes.
 */
function largestFirst(shapes, win) {
  return shapes
    .map((shape) => {
      const raised = raisedOf(shape, win);
      const area = cropped(raised, win);
      const isFilled = isSmall(shape, win);
      return { raised, area, isFilled, size: countUp(area) };
    })
    .sort((a, b) => b.size - a.size);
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

/**
 * A Monarch's picture with the line of braille under it, which is pins as well. A row
 * of pins between the two stays down, and a column after each cell.
 *
 * @param {Uint8Array} pins - 96 across and 36 down
 * @param {Iterable<number>|null} cells - At most 32, with dots 1 to 6 as bits 0 to 5.
 *   null for a blank line
 * @returns {Uint8Array} 96 across and 40 down
 */
export function withLine(pins, cells) {
  const { cols, rows, lineTop } = MONARCH;
  const all = new Uint8Array(cols * rows);
  all.set(pins);
  Array.from(cells ?? []).forEach((cell, at) => {
    for (let dot = 0; dot < 6; dot++) {
      const col = 3 * at + Math.floor(dot / 3);
      all[(lineTop + (dot % 3)) * cols + col] = (cell >> dot) & 1;
    }
  });
  return all;
}

/** Pictures that keep what they have read, for one editor. */
export function createPictures() {
  let known = { traced: false, paths: new Map() };
  let nesting = { paths: [], tree: buildNestingTree([]) };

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

  /** The shapes that stand up at a height. What is cut out of them is blank. */
  function solidOf(shapes, here, traced) {
    if (!traced) return here.filter(({ role }) => role === 'foreground');
    // A row is a hole where an odd number of the others here lie round it.
    const { nodes } = treeOf(shapes);
    const isHere = new Set(here);
    const isHole = (at) => {
      const { parent } = nodes[at];
      if (parent === null) return false;
      return isHere.has(shapes[parent]) !== isHole(parent);
    };
    return shapes.filter((shape, at) => isHere.has(shape) && !isHole(at));
  }

  /**
   * The rows that have pins in a picture, by their numbers.
   *
   * @param {{shapes: Array, traced: boolean}} state
   * @param {'all'|number} show
   * @returns {{here: number[], raised: number[]}} All of them, a hole as well, and
   *   those that stand up
   */
  function rowsAt(state, show) {
    const shapes = readShapes(state);
    // An Offset that leaves nothing of a shape empties its path.
    const here = shapesHere(shapes, show, state.traced).filter(
      ({ pathData }) => pathData !== ''
    );
    const raised = show === 'all' ? here : solidOf(shapes, here, state.traced);
    const numbers = (some) => some.map(({ index }) => index);
    return { here: numbers(here), raised: numbers(raised) };
  }

  /** Those shapes that have a pin as close to a finger as this, their insides too. */
  function shapesNear(shapes, finger, far, win) {
    const near = pinsNear(finger, far, win);
    // No pin of a shape is as much as one pin away from its box.
    const reach = (far + 1) / win.pinsPerUnit;
    const isBeside = (from, size, at) =>
      at > from - reach && at < from + size + reach;
    const x = win.x + (finger.x + 0.5) / win.pinsPerUnit;
    const y = win.y + (finger.y + 0.5) / win.pinsPerUnit;
    return (
      shapes
        // The box first, because a drawing can have 1,000 shapes.
        .filter(
          ({ box }) =>
            box && isBeside(box.x, box.w, x) && isBeside(box.y, box.h, y)
        )
        .filter((shape) => {
          const area = cropped(raisedOf(shape, win), win);
          return near.some((at) => area[at]);
        })
    );
  }

  /**
   * The shape under a finger: one with a pin there or right beside it, blank inside its
   * outline or not. Of several it is the smallest, so that one inside another can be
   * chosen. A hole counts as well, because its edge can be felt.
   *
   * @param {{shapes: Array, traced: boolean}} state
   * @param {'all'|number} show
   * @param {{x: number, y: number}} finger - The pin it is on, from the top left one
   * @param {object} win
   * @param {{targets: number[], isRaised?: boolean, rest?: Uint8Array, mark?: Uint8Array}} own
   *   The rows that are pointed out: whether they are raised for a while without being
   *   here, the true picture, and the one with their mark
   * @returns {number|null} Its row
   */
  function rowUnder(state, show, finger, win, own) {
    const { targets, isRaised, rest, mark } = own;
    const shapes = readShapes(state);
    const here = shapesHere(shapes, show, state.traced);
    const isOwn = ({ index }) => targets.includes(index);
    const up = isRaised ? [...here, ...shapes.filter(isOwn)] : here;
    const near = shapesNear(up, finger, 1, win);
    // A mark can be a ring, two pins away from its shape. It gives way to another shape
    // whose own pins are there too.
    const beside = pinsNear(finger, 1, win);
    const isOnMark =
      mark &&
      beside.some((at) => mark[at] && !rest[at]) &&
      !(near.length && beside.some((at) => mark[at] && rest[at]));
    const under = isOnMark
      ? shapesNear(here.filter(isOwn), finger, 3, win)
      : near;
    // By its sides, because a thin line has little area and can still be long.
    const [smallest] = under.sort(
      ({ box: a }, { box: b }) => a.w + a.h - b.w - b.h
    );
    return smallest?.index ?? null;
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
   * @returns {{x: number, y: number, w: number, h: number}|null} null for none, and
   *   for one that is wider than a number can be
   */
  function boxOf(state, targets) {
    const shapes = readShapes(state);
    const box = boxAround(
      shapes
        .filter(({ index }) => !targets || targets.includes(index))
        .map(({ rings }) => rings)
    );
    return box && Object.values(box).every(Number.isFinite) ? box : null;
  }

  /**
   * The part of a shape's outline that is closest to the middle of a window: at the
   * closest of its pins there, if it has any.
   *
   * @param {{shapes: Array}} state
   * @param {number} row
   * @param {object} win
   * @returns {{x: number, y: number, isInView: boolean}|null} In the drawing's units,
   *   and whether it can be felt there. null for a shape without an outline
   */
  function closestPart(state, row, win) {
    const shape = readShapes(state).find(({ index }) => index === row);
    const { x, y, w, h } = viewOfWindow(win);
    const middle = { x: x + w / 2, y: y + h / 2 };
    const pins = [...outlines([shape], win).entries()]
      .filter(([, pin]) => pin)
      .map(([at]) => ({
        x: win.x + ((at % win.cols) + 0.5) / win.pinsPerUnit,
        y: win.y + (Math.floor(at / win.cols) + 0.5) / win.pinsPerUnit,
      }));
    // The outline runs up to a pin beside the one it raises. Its own point is given,
    // because a zoom about that one leaves the outline on the same pin.
    const pin = closestOn(
      pins.map((one) => [one]),
      middle
    );
    const point = closestOn(shape.rings, pin ?? middle);
    return point && { ...point, isInView: !!pin };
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
    const parts = largestFirst(moving, win);
    const other = rest.slice();
    // One inside another still moves by itself.
    for (const { area } of parts) {
      const isUp = shareOf(area, rest) > 0.5;
      area.forEach((pin, at) => {
        if (pin) other[at] = isUp ? 0 : 1;
      });
    }
    const own = together(
      parts.map(({ area }) => area),
      win
    );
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
    const marked = largestFirst(
      here.filter(({ index }) => targets.includes(index)),
      win
    );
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

  return {
    boxOf,
    rowsAt,
    rowUnder,
    closestPart,
    allShapes,
    oneHeight,
    pulsePair,
    restMark,
    withBox,
    shareUp,
  };
}
