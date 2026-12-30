/**
 * One shape as the pins of a braille dot display.
 *
 * A pin is only ever up or down, and there are few of them: 60 x 40 on a Dot
 * Pad, 96 x 36 for a picture on a Monarch. Weighing how much of each pin's
 * square a shape covers turns thin lines into loose dots, so a shape is read
 * along lines instead, the way type is drawn at very small sizes. A line runs
 * along the middle of every row of pins and of every column. Each stretch of it
 * that lies inside the shape raises the pins whose middles it holds, or the one
 * pin it sits in when it is too short to hold any. So a thin line stays one
 * line, nothing vanishes, and a solid or a gap one pin wide is one pin wide
 * wherever it falls.
 *
 * Everything here is arithmetic, so it can be tested without a display:
 *   - rings are a path's closed polygons, as `ringsFromPathData` reads them
 *   - a view is {x, y, w, h} in the drawing's units, as in navigation.js
 *   - a grid is {cols, rows}, the pins of the picture
 *   - a window is {x, y, pinsPerUnit, cols, rows}, the part of the drawing the
 *     pins show, from its top left corner
 *   - spans are {rows, cols}, the stretches of every row's line and of every
 *     column's, in pins. They and the raised picture reach one pin past the
 *     grid on every side, so a shape that runs past the display is not closed
 *     off along the edge
 *   - pins are a Uint8Array, row by row from the top left, 1 for up
 *
 * @license GPL-3.0-or-later
 */

/** How many pins the reading reaches past the grid, on every side. */
const PAST = 1;
/** A stretch or a gap shorter than this, in pins, is rounding. */
const HAIR = 1e-6;
/** What a drawing without a width or a height counts as, to have a scale. */
const LEAST_SIZE = 1e-9;
/** How far a box may stick out of a view that holds it, as a share of it. */
const SLACK = 1e-6;

/**
 * The box round every point of every shape.
 *
 * @param {Array<Array<Array<{x: number, y: number}>>>} ringLists - One list of
 *   rings for each shape
 * @returns {{x: number, y: number, w: number, h: number}|null} null for none
 */
export function boxAround(ringLists) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const rings of ringLists) {
    for (const ring of rings) {
      for (const { x, y } of ring) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
    }
  }
  if (left > right) return null;
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** The grid with the pins past it. */
const reach = ({ cols, rows }) => ({
  cols: cols + 2 * PAST,
  rows: rows + 2 * PAST,
});

/**
 * A place in pins without the last digits' noise. An edge that falls exactly on
 * the middle of a pin then stays on the same side of it when the drawing is
 * moved by whole pins.
 */
const settled = (n) => Math.round(n * 1e9) / 1e9;

/** The closest window on an area, in the middle, `blank` pins all round it. */
function windowOn(area, { cols, rows }, blank) {
  const pinsPerUnit = Math.min(
    (cols - 2 * blank) / Math.max(area.w, LEAST_SIZE),
    (rows - 2 * blank) / Math.max(area.h, LEAST_SIZE)
  );
  return {
    x: area.x + area.w / 2 - cols / 2 / pinsPerUnit,
    y: area.y + area.h / 2 - rows / 2 / pinsPerUnit,
    pinsPerUnit,
    cols,
    rows,
  };
}

/** The views that the pins go by, by those that withoutGround() made of them. */
const wholeViews = new WeakMap();

/**
 * A view for the screen, without the empty ground beside the page: no larger than the
 * page, and moved onto it. A wide, low display shows a lot of that ground, and with it
 * the picture on the screen could become smaller when a person looks closer. How large
 * the picture is depends only on the zoom, so moving it does not change that. For
 * pinWindow() this view stands for the one that it was made of.
 *
 * @param {{x: number, y: number, w: number, h: number}} view
 * @param {{x: number, y: number, w: number, h: number}} page
 * @returns {{x: number, y: number, w: number, h: number}}
 */
export function withoutGround(view, page) {
  const w = Math.min(view.w, page.w);
  const h = Math.min(view.h, page.h);
  const x = Math.min(Math.max(view.x, page.x), page.x + page.w - w);
  const y = Math.min(Math.max(view.y, page.y), page.y + page.h - h);
  const seen = { x, y, w, h };
  wholeViews.set(seen, view);
  return seen;
}

/**
 * The part of the drawing the pins show for a view.
 *
 * While all of the drawing fits, it always lands in the same place: as large
 * as it can be with one blank pin all round. What fits is asked of the pins and
 * not of the view, whose shape is the screen's, so looking closer never makes
 * the picture smaller.
 *
 * @param {{x: number, y: number, w: number, h: number}} view
 * @param {{cols: number, rows: number}} grid
 * @param {{x: number, y: number, w: number, h: number}|null} box - Round the
 *   whole drawing. It stays the same when a person turns a shape Off, so that no
 *   other one moves
 * @returns {{x: number, y: number, pinsPerUnit: number, cols: number, rows: number}}
 */
export function pinWindow(view, grid, box) {
  const close = windowOn(wholeViews.get(view) ?? view, grid, 0);
  if (!box) return close;
  const shown = viewOfWindow(close);
  const slackX = shown.w * SLACK;
  const slackY = shown.h * SLACK;
  const holdsAll =
    box.x >= shown.x - slackX &&
    box.y >= shown.y - slackY &&
    box.x + box.w <= shown.x + shown.w + slackX &&
    box.y + box.h <= shown.y + shown.h + slackY;
  return holdsAll ? windowOn(box, grid, 1) : close;
}

/**
 * The view that a window shows, the way back from `pinWindow`.
 *
 * @param {{x: number, y: number, pinsPerUnit: number, cols: number, rows: number}} win
 * @returns {{x: number, y: number, w: number, h: number}}
 */
export function viewOfWindow(win) {
  return {
    x: win.x,
    y: win.y,
    w: win.cols / win.pinsPerUnit,
    h: win.rows / win.pinsPerUnit,
  };
}

/**
 * Put down where one edge crosses each line. A line through a corner takes the
 * edges that begin there and not the ones that end there, seen from the small
 * end of each, so the crossings of a closed ring always pair up.
 *
 * @returns {boolean} Whether it crosses any line, on the grid or past it
 */
function crossLines(lines, u0, v0, u1, v1) {
  const first = Math.ceil(Math.min(u0, u1) - 0.5);
  const end = Math.ceil(Math.max(u0, u1) - 0.5);
  for (let k = Math.max(first, 0); k < Math.min(end, lines.length); k++) {
    lines[k].push(settled(v0 + ((k + 0.5 - u0) * (v1 - v0)) / (u1 - u0)));
  }
  return first < end;
}

/** Stretches in order, with those that meet or overlap made into one. */
function merged(stretches) {
  const line = [];
  for (const [a, b] of stretches) {
    const last = line[line.length - 1];
    if (last && a - last[1] <= HAIR) last[1] = Math.max(last[1], b);
    else line.push([a, b]);
  }
  return line;
}

/** Ends into stretches, first to second, third to fourth: the even-odd rule. */
function paired(ends) {
  ends.sort((a, b) => a - b);
  const stretches = [];
  for (let n = 1; n < ends.length; n += 2) {
    if (ends[n] - ends[n - 1] > HAIR) stretches.push([ends[n - 1], ends[n]]);
  }
  return merged(stretches);
}

/**
 * Where the middle line of each pin row, and of each pin column, runs through a
 * shape.
 *
 * @param {Array<Array<{x: number, y: number}>>} rings - One shape's rings
 * @param {{x: number, y: number, pinsPerUnit: number, cols: number, rows: number}} win
 * @returns {{rows: Array<Array<[number, number]>>, cols: Array<Array<[number, number]>>}}
 */
export function spansOf(rings, win) {
  const { cols: wide, rows: tall } = reach(win);
  const inPins = ({ x, y }) => ({
    x: settled((x - win.x) * win.pinsPerUnit) + PAST,
    y: settled((y - win.y) * win.pinsPerUnit) + PAST,
  });
  const acrossRows = Array.from({ length: tall }, () => []);
  const acrossCols = Array.from({ length: wide }, () => []);
  for (const ring of rings) {
    const points = ring.map(inPins);
    let isMet = false;
    points.forEach((to, n) => {
      const from = points.at(n - 1);
      const inRows = crossLines(acrossRows, from.y, from.x, to.y, to.x);
      const inCols = crossLines(acrossCols, from.x, from.y, to.x, to.y);
      if (inRows || inCols) isMet = true;
    });
    if (isMet || !points.length) continue;
    // Too small to meet a line, like the dot of an i, so it counts where its
    // middle is.
    const { x, y, w, h } = boxAround([[points]]);
    const middle = x + w / 2;
    acrossRows[Math.floor(y + h / 2)]?.push(middle - HAIR, middle + HAIR);
  }
  return { rows: acrossRows.map(paired), cols: acrossCols.map(paired) };
}

/** Do one piece of work for every line that several spans have in common. */
function lineByLine(list, work) {
  const all = (side) =>
    (list[0]?.[side] ?? []).map((_, n) =>
      work(list.map((spans) => spans[side][n]))
    );
  return { rows: all('rows'), cols: all('cols') };
}

/**
 * Everything that any of the shapes covers.
 *
 * @param {Array<{rows: Array, cols: Array}>} list
 * @returns {{rows: Array, cols: Array}} Without a line in it for an empty list
 */
export function joinSpans(list) {
  return lineByLine(list, (lines) =>
    merged(lines.flat().sort((p, q) => p[0] - q[0]))
  );
}

/**
 * What is left of a shape after another one is cut out of it.
 *
 * @param {{rows: Array, cols: Array}} spans
 * @param {{rows: Array, cols: Array}} cut
 * @returns {{rows: Array, cols: Array}}
 */
export function cutSpans(spans, cut) {
  return lineByLine([spans, cut], ([line, away]) => {
    let left = line;
    for (const [from, to] of away) {
      left = left.flatMap(([a, b]) =>
        to <= a || from >= b
          ? [[a, b]]
          : [
              [a, from],
              [to, b],
            ].filter(([c, d]) => d - c > HAIR)
      );
    }
    return left;
  });
}

/**
 * What an odd number of the shapes covers.
 *
 * @param {Array<{rows: Array, cols: Array}>} list
 * @returns {{rows: Array, cols: Array}} Without a line in it for an empty list
 */
export function oddSpans(list) {
  return lineByLine(list, (lines) => paired(lines.flat(2)));
}

/**
 * The pins that stretches raise, filled, with the pins past the grid.
 *
 * A stretch counts the middle at its near end and not the one at its far end.
 * That is what keeps a solid one pin wide from raising two.
 *
 * @param {{rows: Array, cols: Array}} spans
 * @param {{cols: number, rows: number}} win
 * @returns {Uint8Array}
 */
export function raisePins(spans, win) {
  const { cols: wide, rows: tall } = reach(win);
  const raised = new Uint8Array(wide * tall);
  const raise = (line, most, put) => {
    for (const [a, b] of line) {
      let first = Math.ceil(a - 0.5);
      let last = Math.ceil(b - 0.5) - 1;
      if (first > last) first = last = Math.floor((a + b) / 2);
      first = Math.max(first, 0);
      last = Math.min(last, most - 1);
      for (let k = first; k <= last; k++) put(k);
    }
  };
  spans.rows.forEach((line, row) =>
    raise(line, wide, (col) => (raised[row * wide + col] = 1))
  );
  spans.cols.forEach((line, col) =>
    raise(line, tall, (row) => (raised[row * wide + col] = 1))
  );
  return raised;
}

/** The grid's own pins out of a raised picture, those that `keep` keeps. */
function gridPins(raised, win, keep) {
  const wide = reach(win).cols;
  const pins = new Uint8Array(win.cols * win.rows);
  for (let row = 0; row < win.rows; row++) {
    for (let col = 0; col < win.cols; col++) {
      const at = (row + PAST) * wide + col + PAST;
      if (raised[at] && keep(at, wide)) pins[row * win.cols + col] = 1;
    }
  }
  return pins;
}

/**
 * A raised shape as its outline, one pin wide: each raised pin with a blank one
 * above, below, left or right.
 *
 * @param {Uint8Array} raised
 * @param {{cols: number, rows: number}} win
 * @param {boolean} isSmall - Keep it filled. Decide it from the whole shape:
 *   the part in view would turn the edge of a large one into a block
 * @returns {Uint8Array}
 */
export function outlineOf(raised, win, isSmall) {
  return gridPins(
    raised,
    win,
    (at, wide) =>
      isSmall ||
      !raised[at - 1] ||
      !raised[at + 1] ||
      !raised[at - wide] ||
      !raised[at + wide]
  );
}

/**
 * A raised picture without the pins past the grid.
 *
 * @param {Uint8Array} raised
 * @param {{cols: number, rows: number}} win
 * @returns {Uint8Array}
 */
export function cropped(raised, win) {
  return gridPins(raised, win, () => true);
}
