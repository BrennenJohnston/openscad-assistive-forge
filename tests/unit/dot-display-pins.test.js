/**
 * One shape on the pins of a braille dot display: a thin line stays one line,
 * nothing is lost, nothing is closed off at the display's edge, and the drawing
 * stays put whichever shapes are Off.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
  withoutGround,
} from '../../src/js/dot-display/pins.js';
import { classifyElements, parseSvgElements } from '../../src/js/svg-preparer.js';
import { ringsFromPathData } from '../../src/js/ring-geometry.js';

const DOT_PAD = { cols: 60, rows: 40 };
const MONARCH = { cols: 96, rows: 36 };
/** A window where one unit of the drawing is one pin. */
const WIN = { x: 0, y: 0, pinsPerUnit: 1, ...DOT_PAD };

const rect = (x, y, w, h) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];
const raised = (rings, win = WIN) => raisePins(spansOf(rings, win), win);
const filled = (rings, win = WIN) => cropped(raised(rings, win), win);
const outline = (rings, win = WIN) => outlineOf(raised(rings, win), win, false);

const count = (pins) => pins.reduce((sum, pin) => sum + pin, 0);
/** The picture as text, so a failure can be read. */
const drawn = (pins, { cols } = WIN) =>
  Array.from({ length: pins.length / cols }, (_, row) =>
    Array.from(pins.slice(row * cols, (row + 1) * cols), (pin) =>
      pin ? 'O' : '.'
    ).join('')
  );
const rowOf = (pins, row, win = WIN) => drawn(pins, win)[row];
const colOf = (pins, col, win = WIN) =>
  drawn(pins, win)
    .map((line) => line[col])
    .join('');

/** Connected pieces, a pin joined to any of the eight round it. */
function pieces(pins, { cols, rows } = WIN) {
  const left = new Set([...pins.keys()].filter((at) => pins[at]));
  let found = 0;
  while (left.size) {
    found += 1;
    const todo = [left.values().next().value];
    while (todo.length) {
      const at = todo.pop();
      if (!left.delete(at)) continue;
      const col = at % cols;
      const row = (at - col) / cols;
      for (let y = Math.max(0, row - 1); y <= Math.min(rows - 1, row + 1); y++) {
        for (let x = Math.max(0, col - 1); x <= Math.min(cols - 1, col + 1); x++) {
          if (left.has(y * cols + x)) todo.push(y * cols + x);
        }
      }
    }
  }
  return found;
}

describe('a shape on the pins', () => {
  it('keeps a thin line in one piece at any width, slope and place', () => {
    const broken = [];
    let tried = 0;
    for (const width of [0.05, 0.1, 0.2, 0.3, 0.5, 0.8, 1]) {
      for (const slope of [0, 0.03, 0.1, 0.33, 0.7, 1]) {
        for (let place = 0; place < 8; place++) {
          const across = 28 / Math.hypot(1, slope);
          const down = across * slope;
          const nx = (-down / 28) * (width / 2);
          const ny = (across / 28) * (width / 2);
          const x = 8.13;
          const y = 4 + place / 8;
          const pins = filled([
            [
              { x: x + nx, y: y + ny },
              { x: x + across + nx, y: y + down + ny },
              { x: x + across - nx, y: y + down - ny },
              { x: x - nx, y: y - ny },
            ],
          ]);
          tried += 1;
          if (pieces(pins) !== 1 || count(pins) < 0.8 * across) {
            broken.push({ width, slope, place, pieces: pieces(pins), up: count(pins) });
          }
        }
      }
    }
    expect(tried).toBe(336);
    expect(broken).toEqual([]);
  });

  it('gives a solid one pin wide one pin, and a gap one pin wide one blank pin', () => {
    const wrong = [];
    for (let place = 0; place < 16; place++) {
      const at = 10 + place / 16;
      const upright = filled([rect(at, 5, 1, 25)]);
      const level = filled([rect(5, at, 25, 1)]);
      const beside = filled([rect(2, 5, at - 2, 25), rect(at + 1, 5, 30, 25)]);
      const above = filled([rect(5, 2, 25, at - 2), rect(5, at + 1, 25, 20)]);
      for (let line = 6; line < 29; line++) {
        if (count(upright.slice(line * 60, line * 60 + 60)) !== 1) wrong.push(['solid across', place, line]);
        if (colOf(level, line).split('O').length !== 2) wrong.push(['solid down', place, line]);
        if (!/O\.O/.test(rowOf(beside, line)) || /O\.\.+O/.test(rowOf(beside, line))) wrong.push(['gap across', place, line]);
        if (!/O\.O/.test(colOf(above, line)) || /O\.\.+O/.test(colOf(above, line))) wrong.push(['gap down', place, line]);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('raises exactly one pin for a speck, wherever it falls', () => {
    const wrong = [];
    for (let across = 0; across < 16; across++) {
      for (let down = 0; down < 16; down++) {
        const x = 20 + across / 16;
        const y = 12 + down / 16;
        const pins = filled([rect(x, y, 0.1, 0.1)]);
        const at = pins.indexOf(1);
        const near =
          Math.abs((at % 60) + 0.5 - (x + 0.05)) <= 0.5 + 1e-9 &&
          Math.abs(Math.floor(at / 60) + 0.5 - (y + 0.05)) <= 0.5 + 1e-9;
        if (count(pins) !== 1 || !near) wrong.push([x, y, count(pins), at]);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('raises one pin for each part of a shape that is too small to meet a line', () => {
    const colon = filled([rect(20.6, 10.6, 0.3, 0.3), rect(20.6, 14.6, 0.3, 0.3)]);
    expect(count(colon)).toBe(2);
    expect([colon[10 * 60 + 20], colon[14 * 60 + 20]]).toEqual([1, 1]);
    const letter = filled([rect(30.2, 12, 1, 10), rect(30.6, 9.6, 0.3, 0.3)]);
    expect(colOf(letter, 30).slice(8, 23)).toBe('.O..OOOOOOOOOO.');
    // In a hole it is an island, and in the solid it changes nothing.
    const solid = [rect(5, 5, 20, 20), rect(10, 10, 10, 10)];
    expect(filled([...solid, rect(15.6, 15.6, 0.2, 0.2)])[15 * 60 + 15]).toBe(1);
    expect(filled([...solid, rect(7.6, 7.6, 0.2, 0.2)])).toEqual(filled(solid));
  });

  it('raises nothing for a shape that is out of view, however small', () => {
    for (const [x, y] of [[70, 12], [-9, 12], [20, 50], [20, -9]]) {
      expect(count(raised([rect(x, y, 0.1, 0.1)])), `${x}, ${y}`).toBe(0);
    }
    expect(count(raised([rect(-40, -40, 20, 20)]))).toBe(0);
    // The middle of these two is in view, and nothing of them is: two far
    // corners of one shape, and a frame round the whole display.
    expect(count(raised([rect(-50, -50, 20, 20), rect(90, 70, 20, 20)]))).toBe(0);
    expect(count(raised([rect(-20, -20, 100, 80), rect(-10, -10, 80, 60)]))).toBe(0);
  });

  it('shows the same pins, only elsewhere, when it is moved by whole pins', () => {
    // Edges on the middles of pins, straight and slanted, where a hair decides.
    const shapes = {
      square: [rect(10.5, 8.5, 13, 9)],
      diamond: [[{ x: 25.5, y: 5.5 }, { x: 37.5, y: 17.5 }, { x: 25.5, y: 29.5 }, { x: 13.5, y: 17.5 }]],
      star: [[{ x: 20.5, y: 6.5 }, { x: 26.5, y: 24.5 }, { x: 11.5, y: 12.5 }, { x: 30.5, y: 12.5 }, { x: 14.5, y: 24.5 }]],
    };
    const wrong = [];
    for (const [name, rings] of Object.entries(shapes)) {
      for (const pinsPerUnit of [0.1, 0.37, 1 / 3, 0.725, 7.3]) {
        const inUnits = rings.map((ring) => ring.map(({ x, y }) => ({ x: 3.3 + x / pinsPerUnit, y: 1.7 + y / pinsPerUnit })));
        const at = (cols, rows) => ({ ...WIN, pinsPerUnit, x: 3.3 - cols / pinsPerUnit, y: 1.7 - rows / pinsPerUnit });
        const here = drawn(filled(inUnits, at(0, 0)));
        for (const [cols, rows] of [[1, 0], [2, 2], [7, 3], [13, 5]]) {
          const there = drawn(filled(inUnits, at(cols, rows)));
          const moved = there.slice(rows).map((line) => line.slice(cols));
          const same = here.slice(0, 40 - rows).map((line) => line.slice(0, 60 - cols));
          if (moved.join() !== same.join()) wrong.push([name, pinsPerUnit, cols, rows]);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('does not take a point that only touches a line for a gap in it', () => {
    // A hole whose tip ends on the middle of row 8. The solid begins past the
    // middle of pin 10, which stays down in that row as in every other one.
    const tip = [{ x: 11.3, y: 8.5 }, { x: 14, y: 12 }, { x: 11, y: 12 }];
    const pins = filled([rect(10.6, 3, 20, 15), tip]);
    expect(rowOf(pins, 8)).toBe(rowOf(pins, 7));
    // The same where two shapes meet, give or take the last digits.
    const line = (...stretches) => ({ rows: [stretches], cols: [] });
    expect(joinSpans([line([1, 2]), line([2 + 1e-9, 3])])).toEqual(line([1, 3]));
    expect(oddSpans([line([1, 2]), line([2 + 1e-9, 3])])).toEqual(line([1, 3]));
  });

  it('keeps a hole open, whichever way round its ring runs', () => {
    const hole = rect(20, 15, 10, 8);
    for (const inner of [hole, [...hole].reverse()]) {
      const pins = filled([rect(10, 5, 30, 28), inner]);
      expect(rowOf(pins, 18).slice(10, 40)).toBe('O'.repeat(10) + '.'.repeat(10) + 'O'.repeat(10));
      expect(count(pins)).toBe(30 * 28 - 10 * 8);
    }
  });
});

describe('an outline at the edge of the display', () => {
  it('has no line along any edge that the shape runs past', () => {
    const past = {
      left: [rect(-10, 10, 30, 20), (pins) => colOf(pins, 0).slice(11, 29)],
      right: [rect(40, 10, 30, 20), (pins) => colOf(pins, 59).slice(11, 29)],
      top: [rect(10, -10, 30, 20), (pins) => rowOf(pins, 0).slice(11, 39)],
      bottom: [rect(10, 30, 30, 20), (pins) => rowOf(pins, 39).slice(11, 39)],
    };
    for (const [side, [ring, edge]] of Object.entries(past)) {
      const pins = outline([ring]);
      expect(edge(pins), side).toMatch(/^\.+$/);
      expect(count(pins), side).toBeGreaterThan(30);
    }
  });

  it('draws a large shape that only peeks in as an outline, not as a block', () => {
    const pins = outline([rect(57, 5, 30, 30)]);
    expect(rowOf(pins, 5).slice(56)).toBe('.OOO');
    expect(rowOf(pins, 20).slice(56)).toBe('.O..');
    expect(rowOf(pins, 34).slice(56)).toBe('.OOO');
  });

  it('keeps a small shape filled when it is told that it is small', () => {
    const rings = [rect(20, 20, 3, 3)];
    expect(outlineOf(raised(rings), WIN, true)).toEqual(filled(rings));
    expect(count(outlineOf(raised(rings), WIN, true))).toBe(9);
    expect(count(outlineOf(raised(rings), WIN, false))).toBe(8);
  });
});

describe('the part of the drawing the pins show', () => {
  const box = { x: 10, y: 20, w: 80, h: 30 };

  it('shows a whole drawing as large as it can be, one blank pin all round', () => {
    for (const grid of [DOT_PAD, MONARCH]) {
      const win = pinWindow({ x: 0, y: 0, w: 100, h: 100 }, grid, box);
      const pins = filled([rect(box.x, box.y, box.w, box.h)], win);
      const lines = drawn(pins, win);
      const up = lines.flatMap((line, row) => (line.includes('O') ? [row] : []));
      const first = Math.min(...lines.map((line) => (line + 'O').indexOf('O')));
      const last = Math.max(...lines.map((line) => line.lastIndexOf('O')));
      expect([first, last], `${grid.cols} across`).toEqual(
        grid === DOT_PAD ? [1, 58] : [3, 92]
      );
      expect([up[0], up.at(-1)], `${grid.rows} down`).toEqual(
        grid === DOT_PAD ? [9, 30] : [1, 34]
      );
    }
  });

  it('lands in the same place for every view that shows the whole drawing', () => {
    const one = pinWindow({ x: 0, y: 0, w: 100, h: 100 }, DOT_PAD, box);
    expect(pinWindow({ x: -30, y: -60, w: 400, h: 200 }, DOT_PAD, box)).toEqual(one);
    expect(pinWindow({ ...box }, DOT_PAD, box)).toEqual(one);
  });

  it('keeps the middle of a closer view, and all of that view in sight', () => {
    const view = { x: 30, y: 25, w: 12, h: 12 };
    const win = pinWindow(view, MONARCH, box);
    expect(win.pinsPerUnit).toBe(3);
    const shown = viewOfWindow(win);
    expect(shown.x + shown.w / 2).toBeCloseTo(36, 9);
    expect(shown.y + shown.h / 2).toBeCloseTo(31, 9);
    expect(shown.w).toBeCloseTo(32, 9);
    expect(shown.h).toBeCloseTo(12, 9);
  });

  it('gives the same window back for the view of a window', () => {
    for (const grid of [DOT_PAD, MONARCH]) {
      for (const view of [
        { x: 0, y: 0, w: 100, h: 100 },
        { x: 30, y: 25, w: 12, h: 12 },
        { x: 11, y: 20, w: 60, h: 31 },
        { x: 40, y: 0, w: 5, h: 90 },
        { x: 88, y: 48, w: 1 / 3, h: 1 / 7 },
      ]) {
        const win = pinWindow(view, grid, box);
        const again = pinWindow(viewOfWindow(win), grid, box);
        for (const key of ['x', 'y', 'pinsPerUnit']) {
          expect(again[key] / win[key], `${key} of ${JSON.stringify(view)}`).toBeCloseTo(1, 9);
        }
      }
    }
  });

  it('never makes the picture smaller while a person looks closer', () => {
    for (const grid of [DOT_PAD, MONARCH]) {
      for (const [w, h] of [[120, 80], [80, 120], [300, 60]]) {
        let last = 0;
        for (let step = 0; step < 300; step++) {
          const share = 0.99 ** step;
          const view = { x: 50 - (w * share) / 2, y: 35 - (h * share) / 2, w: w * share, h: h * share };
          const { pinsPerUnit } = pinWindow(view, grid, box);
          expect(pinsPerUnit).toBeGreaterThanOrEqual(last * (1 - 1e-9));
          last = pinsPerUnit;
        }
      }
    }
  });

  it('has a window for a drawing that is flat, a point, or empty', () => {
    const view = { x: 0, y: 0, w: 100, h: 50 };
    const flat = pinWindow(view, DOT_PAD, { x: 10, y: 20, w: 80, h: 0 });
    expect(flat.pinsPerUnit).toBeCloseTo(58 / 80, 9);
    expect(Object.values(pinWindow(view, DOT_PAD, { x: 5, y: 5, w: 0, h: 0 })).every(Number.isFinite)).toBe(true);
    expect(boxAround([])).toBeNull();
    expect(boxAround([[], [[]]])).toBeNull();
    expect(pinWindow(view, DOT_PAD, null).pinsPerUnit).toBeCloseTo(0.6, 9);
  });

  it('puts every shape of a real drawing on the pins, inside a blank edge', () => {
    const svg = readFileSync(resolve('tests/fixtures/svg-edit/bird-drawing.svg'), 'utf8');
    const shapes = classifyElements(parseSvgElements(svg)).map((el) => ringsFromPathData(el.pathData));
    expect(shapes).toHaveLength(7);
    const all = boxAround(shapes);
    for (const grid of [DOT_PAD, MONARCH]) {
      const win = pinWindow(all, grid, all);
      const own = shapes.map((rings) => outline(rings, win));
      expect(own.map(count).every((up) => up > 0)).toBe(true);
      const together = own[0].map((_, at) => (own.some((pins) => pins[at]) ? 1 : 0));
      const edges = [0, win.rows - 1].map((row) => rowOf(together, row, win)).join('') + [0, win.cols - 1].map((col) => colOf(together, col, win)).join('');
      expect(edges).toMatch(/^\.+$/);
      // The bird stands in a page, and the page fills the height of both displays.
      expect(rowOf(together, 1, win)).toContain('O');
      expect(rowOf(together, win.rows - 2, win)).toContain('O');
    }
  });
});

describe('a view without the empty ground beside the page', () => {
  const page = { x: 10, y: 20, w: 80, h: 40 };

  it('is no larger than the page and lies on it, and the pins show the same for it', () => {
    for (const [view, seen] of [
      [{ x: -20, y: 30, w: 120, h: 20 }, { x: 10, y: 30, w: 80, h: 20 }],
      [{ x: 60, y: 10, w: 60, h: 20 }, { x: 30, y: 20, w: 60, h: 20 }],
      [{ x: 30, y: 30, w: 20, h: 10 }, { x: 30, y: 30, w: 20, h: 10 }],
    ]) {
      const own = withoutGround(view, page);
      expect(own).toEqual(seen);
      for (const grid of [DOT_PAD, MONARCH]) {
        expect(pinWindow(own, grid, page)).toEqual(pinWindow(view, grid, page));
      }
    }
  });

  it('is not mixed up with a view of the same place that a mouse has made', () => {
    const view = { x: 60, y: 10, w: 60, h: 20 };
    const own = withoutGround(view, page);
    for (const grid of [DOT_PAD, MONARCH]) {
      expect(pinWindow({ ...own }, grid, page)).toEqual(pinWindow({ x: 30, y: 20, w: 60, h: 20 }, grid, page));
      expect(pinWindow(own, grid, page)).not.toEqual(pinWindow({ ...own }, grid, page));
    }
  });
});

describe('stretches put together', () => {
  const lines = (...stretches) => ({ rows: [stretches], cols: [] });

  it('joins what any of them covers, and leaves the gaps', () => {
    expect(joinSpans([lines([3, 5], [8, 9]), lines([1, 3.5]), lines([5, 6])])).toEqual(
      lines([1, 6], [8, 9])
    );
    expect(joinSpans([])).toEqual({ rows: [], cols: [] });
    expect(count(raisePins(joinSpans([]), WIN))).toBe(0);
  });

  it('cuts one out of another, from an end, from the middle, or whole', () => {
    const spans = lines([1, 4], [6, 12]);
    expect(cutSpans(spans, lines([0, 2]))).toEqual(lines([2, 4], [6, 12]));
    expect(cutSpans(spans, lines([3, 7], [8, 9]))).toEqual(lines([1, 3], [7, 8], [9, 12]));
    expect(cutSpans(spans, lines([0, 20]))).toEqual(lines());
    expect(cutSpans(spans, lines())).toEqual(spans);
  });

  it('keeps what an odd number of them covers', () => {
    expect(oddSpans([lines([0, 10]), lines([2, 8]), lines([4, 6])])).toEqual(
      lines([0, 2], [4, 6], [8, 10])
    );
    expect(oddSpans([lines([0, 10]), lines([10, 12])])).toEqual(lines([0, 12]));
  });

  it('agrees with counting, one place at a time', () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const some = () => {
      const ends = Array.from({ length: 2 * (1 + Math.floor(random() * 4)) }, () => random() * 60).sort((a, b) => a - b);
      return lines(...Array.from({ length: ends.length / 2 }, (_, n) => [ends[2 * n], ends[2 * n + 1]]));
    };
    const at = (spans, place) => spans.rows[0].filter(([a, b]) => a <= place && place < b).length;
    for (let turn = 0; turn < 60; turn++) {
      const list = [some(), some(), some()];
      const joined = joinSpans(list);
      const cut = cutSpans(list[0], list[1]);
      const odd = oddSpans(list);
      for (let n = 0; n < 200; n++) {
        const place = random() * 60;
        const covered = list.map((spans) => at(spans, place));
        const total = covered[0] + covered[1] + covered[2];
        expect(at(joined, place)).toBe(total ? 1 : 0);
        expect(at(cut, place)).toBe(covered[0] && !covered[1] ? 1 : 0);
        expect(at(odd, place)).toBe(total % 2);
      }
    }
  });

  it('leaves no pin up for what is only rounding', () => {
    const slanted = [
      { x: 10.2, y: 5.1 },
      { x: 33.7, y: 9.4 },
      { x: 28.3, y: 31.9 },
      { x: 7.6, y: 24.2 },
    ];
    const nearly = [...slanted].reverse().map(({ x, y }) => ({ x: x + 1e-10, y: y - 1e-10 }));
    const whole = spansOf([slanted], WIN);
    const same = spansOf([nearly], WIN);
    expect(count(raisePins(whole, WIN))).toBeGreaterThan(400);
    expect(count(raisePins(cutSpans(whole, same), WIN))).toBe(0);
    expect(count(raisePins(oddSpans([whole, same]), WIN))).toBe(0);
  });
});
