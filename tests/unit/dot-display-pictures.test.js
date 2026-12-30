/**
 * Whole pictures on the pins of a braille dot display: one height is the area
 * the app prints from, and a shape by itself stands where it stands among all.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createPictures, withLine } from '../../src/js/dot-display/pictures.js';
import {
  boxAround,
  cropped,
  pinWindow,
  raisePins,
  spansOf,
} from '../../src/js/dot-display/pins.js';
import {
  classifyElements,
  flattenLayers,
  isCompoundOnly,
  parseSvgElements,
  readLayerFile,
} from '../../src/js/svg-preparer.js';
import { flattenWithRings } from '../../src/js/flatten-rings.js';
import * as ringEngine from '../../src/js/ring-geometry.js';

const { ringsFromPathData } = ringEngine;

/** How often some functions were called, and modules that count it. */
const calls = vi.hoisted(() => ({}));
const counting = vi.hoisted(() => (...names) => async (original) => {
  const real = await original();
  const counted = names.map((name) => [
    name,
    (...args) => {
      calls[name] = (calls[name] || 0) + 1;
      return real[name](...args);
    },
  ]);
  return { ...real, ...Object.fromEntries(counted) };
});
vi.mock('../../src/js/ring-geometry.js', counting('ringsFromPathData'));
vi.mock('../../src/js/svg-nesting.js', counting('buildNestingTree', 'pointInPolygon'));
vi.mock('../../src/js/dot-display/pins.js', counting('spansOf'));
const callsOf = (name, work) => {
  calls[name] = 0;
  work();
  return calls[name];
};

const ON = 'foreground';
const CUT = 'hole';
const OFF = 'ignore';
const GRIDS = [
  { cols: 60, rows: 40 },
  { cols: 96, rows: 36 },
];
/** A small window where one unit of the drawing is one pin. */
const WIN = { x: 0, y: 0, pinsPerUnit: 1, cols: 16, rows: 11 };

const rect = (x, y, w, h) => `M${x} ${y} h${w} v${h} h${-w} Z`;
/** A state from one [role, path, layer] for each row. */
const stateOf = (...rows) => ({
  traced: false,
  shapes: rows.map(([role, pathData, layer], index) => ({ index, role, layer, pathData })),
});
const withRole = (state, index, role) => ({
  ...state,
  shapes: state.shapes.map((shape) => (shape.index === index ? { ...shape, role } : shape)),
});

const count = (pins) => pins.reduce((sum, pin) => sum + pin, 0);
const differing = (a, b) => [...a.keys()].filter((at) => a[at] !== b[at]);
/** Pictures side by side as text, so that they can be read. */
const seen = (win, ...pictures) =>
  Array.from({ length: win.rows }, (_, row) =>
    pictures
      .map((pins) =>
        Array.from(pins.slice(row * win.cols, (row + 1) * win.cols), (pin) => (pin ? 'O' : '.')).join('')
      )
      .join('  ')
  );

/** One shape by itself, from the functions that have tests of their own. */
const raisedBy = (rings, win) => raisePins(spansOf(rings, win), win);
const areaOf = ({ pathData }, win) => cropped(raisedBy(ringsFromPathData(pathData), win), win);

const TRACED = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M0 0
  H100 V100 H0 Z M10 10 H90 V90 H10 Z M40 40 H60 V60 H40 Z"/></svg>`;
const DRAWINGS = [
  'bird-drawing.svg',
  'class-styled-strokes.svg',
  'nested-squares.svg',
  'two-papers.svg',
  'create-logo-colors-trace.svg',
];
const elementsOf = (svg) => classifyElements(parseSvgElements(svg));
const readDrawing = (name) => elementsOf(readFileSync(resolve('tests/fixtures/svg-edit', name), 'utf8'));
const inThreeLayers = (elements) => ({
  traced: isCompoundOnly(elements),
  shapes: elements.map(({ role, pathData }, index) => ({ index, role, layer: (index % 3) + 1, pathData })),
});

/** A few rows of a long drawing, to stand for all of them. */
const someOf = ({ shapes }) => shapes.filter((_, i) => i < 8 || i % 10 === 0);

/** What each of the app's three layer files covers, as rings. */
function layerFiles(elements, state) {
  const files = flattenLayers(
    elements.map((element, i) => ({ ...element, role: state.shapes[i].role })),
    state.shapes.map(({ layer }) => layer),
    3,
    { viewBox: '0 0 100 100' },
    null,
    {
      compound: state.traced,
      flattenRegion: (shapes, meta) => flattenWithRings(ringEngine, shapes, meta),
    }
  );
  return files.map((file) => (file ? ringsFromPathData(readLayerFile(file).pathData) : []));
}

/** The whole drawing on both displays, and two closer looks at it. */
function windowsOf(box) {
  const look = (zoom, across, down) => ({
    x: box.x + (box.w - box.w / zoom) * across,
    y: box.y + (box.h - box.h / zoom) * down,
    w: box.w / zoom,
    h: box.h / zoom,
  });
  return [box, look(3, 0.5, 0.5), look(4, 0.1, 0.8)].flatMap((view) =>
    GRIDS.map((grid) => pinWindow(view, grid, box))
  );
}

/** The windows and heights where the pins are not what the files cover. */
function unlikeTheFiles(pictures, elements, state) {
  const files = layerFiles(elements, state);
  return windowsOf(pictures.boxOf(state)).flatMap((win, look) =>
    [1, 2, 3].filter((layer) => {
      const theirs = cropped(raisedBy(files[layer - 1], win), win);
      return differing(pictures.oneHeight(state, layer, win), theirs).length > 0;
    }).map((layer) => ({ look, layer }))
  );
}

describe('every shape as an outline', () => {
  it('draws what is On or Cut out, fills what is small, and leaves out what is Off', () => {
    const state = stateOf(
      [ON, rect(1, 1, 6, 5)],
      [CUT, rect(9, 1, 6, 5)],
      [OFF, rect(1, 7, 6, 4)],
      [ON, rect(9, 7, 3, 3)],
      [ON, rect(13, 7, 2.5, 4)]
    );
    expect(seen(WIN, createPictures().allShapes(state, WIN))).toEqual([
      '................',
      '.OOOOOO..OOOOOO.',
      '.O....O..O....O.',
      '.O....O..O....O.',
      '.O....O..O....O.',
      '.OOOOOO..OOOOOO.',
      '................',
      '.........OOO.OO.',
      '.........OOO.OO.',
      '.........OOO.OO.',
      '.............OO.',
    ]);
  });

  it('does not fill a large shape of which only a strip is in view', () => {
    const state = stateOf([ON, rect(-30, 2, 32.5, 6)]);
    expect(count(createPictures().allShapes(state, WIN))).toBe(2 + 2 + 4);
  });

  it('changes only the pins of the shape that is turned Off', () => {
    const pictures = createPictures();
    const moved = [];
    for (const name of DRAWINGS) {
      const state = inThreeLayers(readDrawing(name));
      for (const win of windowsOf(pictures.boxOf(state)).slice(0, 3)) {
        const before = pictures.allShapes(state, win);
        for (const shape of someOf(state)) {
          const after = pictures.allShapes(withRole(state, shape.index, OFF), win);
          const own = areaOf(shape, win);
          if (differing(before, after).some((at) => !own[at])) moved.push([name, shape.index]);
        }
      }
    }
    expect(moved).toEqual([]);
  });
});

describe('one height', () => {
  it('is the area of the layer files, pin for pin', () => {
    const pictures = createPictures();
    for (const name of DRAWINGS) {
      const elements = readDrawing(name);
      expect(unlikeTheFiles(pictures, elements, inThreeLayers(elements)), name).toEqual([]);
    }
  });

  it('follows a traced drawing in every way of giving its rows a layer or Off', () => {
    const pictures = createPictures();
    const elements = elementsOf(TRACED);
    const state = inThreeLayers(elements);
    expect(state.traced).toBe(true);
    const wrong = [];
    for (let way = 0; way < 64; way++) {
      const shapes = state.shapes.map((shape, i) => {
        const layer = Math.floor(way / 4 ** i) % 4;
        // Its role is no help: what is solid follows from the rows round it.
        return { ...shape, layer: layer || 1, role: layer ? [ON, CUT][(way + i) % 2] : OFF };
      });
      if (unlikeTheFiles(pictures, elements, { traced: true, shapes }).length) wrong.push(way);
    }
    expect(wrong).toEqual([]);
  });

  it('rounds an ordinary drawing and takes a traced one as it is, like the files', () => {
    const pictures = createPictures();
    const state = stateOf([ON, rect(0.5004, 1, 4, 1), 1]);
    for (const [traced, row] of [
      [false, 'OOOO............'],
      [true, '.OOOO...........'],
      [false, 'OOOO............'],
    ]) {
      const drawing = { ...state, traced };
      const file = cropped(raisedBy(layerFiles(state.shapes, drawing)[0], WIN), WIN);
      expect(seen(WIN, file)[1]).toBe(row);
      expect(seen(WIN, pictures.oneHeight(drawing, 1, WIN))).toEqual(seen(WIN, file));
    }
  });

  it('is blank in a close look into a hole, and where nothing is On', () => {
    const pictures = createPictures();
    const state = stateOf([ON, rect(0, 0, 40, 40)], [CUT, rect(10, 10, 20, 20)]);
    const inTheHole = { ...WIN, x: 12, y: 14 };
    expect(count(pictures.oneHeight(state, 1, inTheHole))).toBe(0);
    expect(count(pictures.oneHeight(withRole(state, 0, OFF), 1, inTheHole))).toBe(0);
  });

  it('leaves out a page, and any other cut that would leave nothing, as the file does', () => {
    const page = [CUT, rect(0, 0, 16, 11)];
    const slope = [CUT, 'M0 0 H16 L0 11 Z'];
    // Numbers whose last digits do not add up: 0.351 + (15.001 - 0.351) is less.
    const odd = 'M0.351 0.351 H15.001 V10.001 H0.351 Z';
    const frame = [CUT, `${rect(0, 0, 16, 11)} ${rect(6, 4, 4, 3)}`];
    const box = [ON, rect(4, 3, 8, 5)];
    for (const [pins, ...rows] of [
      [40, page, box],
      // As large as the page, give or take what the files round.
      [176, page, [ON, rect(-0.0004, -0.0004, 16.0008, 11.0008)]],
      [150, [CUT, odd], [ON, odd]],
      [48, slope, [ON, rect(0, 0, 8, 5.501)]],
      // A thousandth more on one side is a sliver, and the file keeps only that.
      [0, page, [ON, rect(0, 0, 16.001, 11)]],
      [0, page, [ON, 'M2 2 L16.001 5.13 V5.17 L2 9 Z']],
      // The frame covers every corner of the box, and not its middle.
      [12, frame, box],
      // One half of that middle can go, and then the other half is all there is.
      [6, frame, box, [CUT, rect(6, 4, 2, 3)], [CUT, rect(8, 4, 2, 3)]],
      // Of two boxes on a page the first can go, and then the second is.
      [45, page, [ON, rect(1, 1, 5, 9)], [ON, rect(9, 1, 5, 9)], [CUT, rect(0, 0, 7, 11)], [CUT, rect(8, 0, 8, 11)]],
    ]) {
      const state = stateOf(...rows.map((row) => [...row, 1]));
      const ours = createPictures().oneHeight(state, 1, WIN);
      const file = cropped(raisedBy(layerFiles(state.shapes, state)[0], WIN), WIN);
      expect(seen(WIN, ours)).toEqual(seen(WIN, file));
      expect(count(ours)).toBe(pins);
    }
  });

  it('looks at a shape twice at most, however many are cut out', () => {
    const places = Array.from({ length: 60 }, (_, k) => [20 * (k % 10), 20 * Math.floor(k / 10)]);
    const plate = rect(-9, -9, 218, 138);
    const holes = [
      [ON, plate],
      [CUT, `${plate} ${rect(-5, -5, 210, 130)}`],
      ...places.map(([x, y]) => [CUT, rect(x, y, 10, 10)]),
    ];
    const tiles = places.flatMap(([x, y]) => [
      [ON, rect(x + 2, y + 2, 10, 10)],
      [CUT, `${rect(x, y, 14, 14)} ${rect(x + 4, y + 4, 6, 6)}`],
    ]);
    for (const rows of [holes, tiles]) {
      const draw = () => createPictures().oneHeight(stateOf(...rows), 1, WIN);
      expect(callsOf('spansOf', draw)).toBeLessThanOrEqual(2 * rows.length);
      // Four corners for each shape at most, and two rings to try them on.
      expect(callsOf('pointInPolygon', draw)).toBeLessThanOrEqual(8 * rows.length);
    }
  });

  it('cuts a page out when the tip of a shape is not on it, as the file does', () => {
    const page = rect(0, 0, 16, 11);
    const window = rect(6, 3, 4, 4);
    for (const [cut, path] of [
      [page, 'M8 -0.003 L8.1 0.5 L12 9 H4 L7.9 0.5 Z'],
      [`${page} ${window}`, 'M5 8 H7 L8 6.997 L9 8 H11 V10.05 H5 Z'],
    ]) {
      const state = stateOf([CUT, cut, 1], [ON, path, 1]);
      // Nothing but the tip is left, and it is much too small for a pin.
      const [left] = layerFiles(state.shapes, state);
      const { w, h } = boxAround([left]);
      expect(Math.max(w, h)).toBeLessThan(0.01);
      expect(count(createPictures().oneHeight(state, 1, WIN))).toBe(0);
    }
  });

  it('takes a path that draws nothing for nothing', () => {
    const pictures = createPictures();
    for (const role of [ON, CUT]) {
      const state = stateOf([ON, rect(4, 3, 8, 5)], [role, 'M3 3']);
      expect(count(pictures.oneHeight(state, 1, WIN))).toBe(40);
      expect(count(pictures.allShapes(state, WIN))).toBe(22);
      for (const show of ['all', 1]) expect(count(pictures.only(state, show, [1], WIN))).toBe(0);
    }
    const nothing = stateOf([ON, 'M3 3'], [CUT, rect(4, 3, 8, 5)]);
    expect(count(pictures.oneHeight(nothing, 1, WIN))).toBe(0);
  });

  it('counts a shape without a layer as on the first', () => {
    const pictures = createPictures();
    const state = stateOf([ON, rect(1, 1, 6, 5)], [ON, rect(8, 1, 6, 5), 2]);
    expect(count(pictures.oneHeight(state, 1, WIN))).toBe(60);
    expect(count(pictures.oneHeight(state, 2, WIN))).toBe(30);
  });

  it('changes only the pins of the shape that is turned Off, or one beside them', () => {
    // A wall between two holes can be thinner than a pin. It is the pin that its
    // middle is in, and that can be the next one when a hole beside it goes.
    const pictures = createPictures();
    const moved = [];
    for (const [name, reach] of [
      ['class-styled-strokes.svg', 0],
      ['nested-squares.svg', 0],
      ['create-logo-colors-trace.svg', 1],
    ]) {
      const state = inThreeLayers(readDrawing(name));
      const [win] = windowsOf(pictures.boxOf(state));
      const before = pictures.oneHeight(state, 1, win);
      for (const shape of someOf(state)) {
        const after = pictures.oneHeight(withRole(state, shape.index, OFF), 1, win);
        const own = areaOf(shape, win);
        const isOwn = (at) => own[at] || (reach && [1, -1, win.cols, -win.cols].some((by) => own[at + by]));
        if (!differing(before, after).every(isOwn)) moved.push([name, shape.index]);
      }
    }
    expect(moved).toEqual([]);
  });
});

describe('some shapes by themselves', () => {
  it('are each where they are in the picture of all, whatever they are', () => {
    const pictures = createPictures();
    const wrong = [];
    for (const name of DRAWINGS) {
      const drawing = inThreeLayers(readDrawing(name));
      // The whole drawing on both displays, and a close look.
      for (const win of windowsOf(pictures.boxOf(drawing)).slice(0, 3)) {
        for (const shape of someOf(drawing)) {
          const { index } = shape;
          const line = pictures.allShapes({ ...drawing, shapes: [{ ...shape, role: ON }] }, win);
          for (const role of [ON, CUT, OFF]) {
            const state = withRole(drawing, index, role);
            const isRight =
              !differing(pictures.only(state, 'all', [index], win), line).length &&
              !differing(pictures.only(state, 3, [index], win), areaOf(shape, win)).length;
            if (!isRight) wrong.push([name, index, role]);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('leave everything else down, also what lies over them or cuts into them', () => {
    const pictures = createPictures();
    const state = stateOf([ON, rect(1, 1, 7, 6)], [CUT, rect(5, 4, 8, 6)]);
    expect(seen(WIN, pictures.only(state, 'all', [0], WIN), pictures.only(state, 1, [0], WIN), pictures.only(state, 1, [1], WIN))).toEqual([
      '................  ................  ................',
      '.OOOOOOO........  .OOOOOOO........  ................',
      '.O.....O........  .OOOOOOO........  ................',
      '.O.....O........  .OOOOOOO........  ................',
      '.O.....O........  .OOOOOOO........  .....OOOOOOOO...',
      '.O.....O........  .OOOOOOO........  .....OOOOOOOO...',
      '.OOOOOOO........  .OOOOOOO........  .....OOOOOOOO...',
      '................  ................  .....OOOOOOOO...',
      '................  ................  .....OOOOOOOO...',
      '................  ................  .....OOOOOOOO...',
      '................  ................  ................',
    ]);
  });

  it('are up together when there are several, and nothing is when there are none or none in view', () => {
    const pictures = createPictures();
    const state = stateOf([ON, rect(1, 1, 4, 4)], [OFF, rect(6, 1, 4, 4)], [ON, rect(40, 40, 4, 4)]);
    expect([[0, 1], [1], [2], []].map((rows) => count(pictures.only(state, 'all', rows, WIN)))).toEqual([24, 12, 0, 0]);
    expect([[0, 1], [1], [2], []].map((rows) => count(pictures.only(state, 1, rows, WIN)))).toEqual([32, 16, 0, 0]);
  });

  it('can be up in the picture of all without being in it, and it tells how much of them is', () => {
    const pictures = createPictures();
    const state = stateOf([OFF, rect(1, 1, 7, 6)], [CUT, rect(5, 4, 8, 6)], [OFF, rect(5, 4, 8, 6)]);
    expect(pictures.shareLeft(state, 'all', [0], WIN)).toBeCloseTo(2 / 22);
    // One that lies on another one's line all the way round stays up.
    expect(pictures.shareLeft(state, 'all', [2], WIN)).toBe(1);
    // At a height it is the area that counts.
    const solid = stateOf([ON, rect(1, 1, 14, 9)], [OFF, rect(4, 3, 7, 4)]);
    expect(pictures.shareLeft(solid, 1, [1], WIN)).toBe(1);
    expect(pictures.shareLeft(withRole(solid, 1, CUT), 1, [1], WIN)).toBe(0);
    // Every pin counts, also the last one of the display. None is no share of anything.
    const corner = stateOf([ON, rect(15, 10, 1, 1)]);
    expect([[0], []].map((rows) => pictures.shareLeft(corner, 'all', rows, WIN))).toEqual([1, 0]);
  });
});

describe('what the pictures keep and tell', () => {
  it('read a path once, and how the paths nest once, until they change', () => {
    const pictures = createPictures();
    const twins = stateOf([ON, rect(1, 1, 5, 5)], [ON, rect(1, 1, 5, 5)]);
    expect(callsOf('ringsFromPathData', () => pictures.allShapes(twins, WIN))).toBe(1);

    const state = inThreeLayers(elementsOf(TRACED));
    const drawAll = () => {
      pictures.allShapes(state, WIN);
      pictures.oneHeight(state, 1, WIN);
      pictures.oneHeight(withRole(state, 1, OFF), 2, WIN);
      pictures.only(state, 1, [0], WIN);
    };
    expect(callsOf('buildNestingTree', drawAll)).toBe(1);
    expect(callsOf('ringsFromPathData', drawAll)).toBe(0);

    const changed = { ...state, shapes: state.shapes.map((s, i) => (i ? s : { ...s, pathData: rect(0, 0, 99, 99) })) };
    expect(callsOf('ringsFromPathData', () => pictures.oneHeight(changed, 1, WIN))).toBe(1);
    // The path that had gone is not kept, so a long session does not pile them up.
    expect(callsOf('ringsFromPathData', () => pictures.allShapes(state, WIN))).toBe(1);
    expect(callsOf('buildNestingTree', () => pictures.oneHeight(state, 1, WIN))).toBe(1);
  });

  it('give the box round every shape, Off or not, or round some rows', () => {
    const pictures = createPictures();
    const state = stateOf([ON, rect(1, 1, 6, 5)], [OFF, rect(9, 3, 6, 5)]);
    expect(pictures.boxOf(state)).toEqual({ x: 1, y: 1, w: 14, h: 7 });
    expect(pictures.boxOf(state, [1])).toEqual({ x: 9, y: 3, w: 6, h: 5 });
    expect(pictures.boxOf(state, [7])).toBe(null);
    // A path that is wider than a number can be leaves the drawing without a box.
    const endless = stateOf([ON, 'M-1.7e308 0 h1e308 v5 Z M1.7e308 0 h-1e308 v5 Z'], [ON, rect(9, 3, 6, 5)]);
    expect(pictures.boxOf(endless)).toBe(null);
    expect(pictures.boxOf(endless, [1])).toEqual({ x: 9, y: 3, w: 6, h: 5 });
  });

  it('tell which rows have pins at a height, and which of them stand up', () => {
    const { rowsAt } = createPictures();
    const box = rect(1, 1, 5, 5);
    const state = stateOf([ON, box, 1], [ON, box, 2], [CUT, box, 2], [CUT, box], [OFF, box, 3], [ON, '', 3]);
    // Among outlines a Cut out shape has its own. In a height it is blank.
    expect(rowsAt(state, 'all')).toEqual({ here: [0, 1, 2, 3], raised: [0, 1, 2, 3] });
    expect(rowsAt(state, 1)).toEqual({ here: [0, 1, 2, 3], raised: [0, 1] });
    expect(rowsAt(state, 2)).toEqual({ here: [1, 2], raised: [1] });
    expect(rowsAt(state, 3)).toEqual({ here: [], raised: [] });
    // By the number of its row, and not by its place among the shapes.
    const numbered = { ...state, shapes: state.shapes.slice(1, 3).map((shape, i) => ({ ...shape, index: 7 - i })) };
    expect(rowsAt(numbered, 2)).toEqual({ here: [7, 6], raised: [7] });
  });

  it('tell a hole of a traced drawing from what stands up, whatever the roles say', () => {
    const { rowsAt, oneHeight } = createPictures();
    const elements = elementsOf(TRACED);
    const state = inThreeLayers(elements);
    const on = (...layers) => ({ traced: true, shapes: state.shapes.map((shape, i) => ({ ...shape, layer: layers[i] || 1, role: layers[i] ? ON : OFF })) });
    // A hole comes with the ring round it, and what stands in the hole comes by itself.
    expect(rowsAt(on(2, 1, 1), 2)).toEqual({ here: [0, 1], raised: [0] });
    expect(rowsAt(on(1, 1, 3), 2)).toEqual({ here: [2], raised: [2] });
    expect(rowsAt(on(0, 2, 1), 2)).toEqual({ here: [1, 2], raised: [1] });
    expect(rowsAt(on(1, 1, 1), 'all')).toEqual({ here: [0, 1, 2], raised: [0, 1, 2] });
    // One pin for ten units, and one of them just inside each of the three.
    const win = { x: 0, y: 0, pinsPerUnit: 0.1, cols: 10, rows: 10 };
    const inside = [50, 51, 55];
    const wrong = [];
    for (let way = 0; way < 64; way++) {
      const drawing = on(...[1, 4, 16].map((of) => Math.floor(way / of) % 4));
      drawing.shapes.forEach((shape, i) => shape.role !== OFF && (way + i) % 2 && (shape.role = CUT));
      for (const layer of [1, 2, 3]) {
        const { here, raised } = rowsAt(drawing, layer);
        const pins = oneHeight(drawing, layer, win);
        if (raised.join() !== here.filter((row) => pins[inside[row]]).join()) wrong.push([way, layer]);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('have nothing at any height when every row of a traced drawing was removed', () => {
    const { rowsAt, oneHeight, shareLeft } = createPictures();
    const state = { shapes: [], traced: true };
    for (const show of ['all', 1, 3]) expect(rowsAt(state, show)).toEqual({ here: [], raised: [] });
    expect(count(oneHeight(state, 1, WIN))).toBe(0);
    expect(shareLeft(state, 1, [], WIN)).toBe(0);
  });

  it('tell where a shape is closest to the middle of the display', () => {
    const pictures = createPictures();
    const closest = (pathData, role = ON) => pictures.closestPart(stateOf([ON, rect(0, 0, 1, 1)], [role, pathData]), 1, WIN);
    // The middle is at 8, 5.5. The outline's own point counts, half a pin past its pin.
    expect(closest(rect(1, 1, 5, 5))).toEqual({ x: 6, y: 5.5, isInView: true });
    expect(closest(rect(1, 1, 5, 5), OFF)).toEqual({ x: 6, y: 5.5, isInView: true });
    expect(closest(rect(3, 3, 2, 2))).toEqual({ x: 5, y: 4.5, isInView: true });
    // Round the whole display, an edge is closest. Past a corner of it, a corner is.
    expect(closest(rect(-10, -10, 40, 30))).toEqual({ x: 8, y: 20, isInView: false });
    expect(closest(rect(20, 15, 5, 5))).toEqual({ x: 20, y: 15, isInView: false });
    expect(closest(rect(-9, -9, 5, 5))).toEqual({ x: -4, y: -4, isInView: false });
    // Every ring of a path counts, the hole in a shape too.
    expect(closest(`${rect(-40, -40, 99, 99)} ${rect(-10, -10, 40, 30)}`)).toEqual({ x: 8, y: 20, isInView: false });
    // Its upper edge is closer, but only its right one can be felt.
    expect(closest(rect(-30, -1, 46, 40))).toEqual({ x: 16, y: 5.5, isInView: true });
    expect(closest('')).toBe(null);
  });

  it('draw a dashed box where another window is, over all that stands there', () => {
    const { withBox } = createPictures();
    const blank = new Uint8Array(WIN.cols * WIN.rows);
    const box = (x, y, w, h, pins = blank) =>
      seen(WIN, withBox(pins, WIN, { x, y, pinsPerUnit: 4, cols: 4 * w, rows: 4 * h }));
    expect(box(2, 1, 8, 5.5)).toEqual([
      '................',
      '..OO..OO........',
      '..O......O......',
      '.........O......',
      '................',
      '..O.............',
      '..O..OO..O......',
      '................',
      '................',
      '................',
      '................',
    ]);
    expect(box(2, 1, 8, 5.5, blank.map(() => 1))).toEqual([
      'OOOOOOOOOOOOOOOO',
      'OOOO..OO..OOOOOO',
      'OOOOOOOOOOOOOOOO',
      'OO.OOOOOOOOOOOOO',
      'OO.OOOOOO.OOOOOO',
      'OOOOOOOOO.OOOOOO',
      'OOO..OO..OOOOOOO',
      'OOOOOOOOOOOOOOOO',
      'OOOOOOOOOOOOOOOO',
      'OOOOOOOOOOOOOOOO',
      'OOOOOOOOOOOOOOOO',
    ]);
  });

  it('keep that box on the display, and large enough for a hand to tell', () => {
    const { withBox } = createPictures();
    const full = new Uint8Array(WIN.cols * WIN.rows).fill(1);
    /** The first and last column and row of the box, from the pins it takes away. */
    const sides = (x, y, w, h) => {
      const pins = withBox(full, WIN, { x, y, pinsPerUnit: 4, cols: 4 * w, rows: 4 * h });
      const away = differing(pins, full).map((at) => [at % WIN.cols, Math.floor(at / WIN.cols)]);
      const reach = (n) => [Math.min(...away.map((p) => p[n])), Math.max(...away.map((p) => p[n]))];
      return [...reach(0), ...reach(1)];
    };
    expect(sides(1, 1, 14, 9)).toEqual([1, 14, 1, 9]);
    // Where it goes past the display, its edge is the display's.
    expect(sides(-5, -3, 16, 11)).toEqual([0, 10, 0, 7]);
    expect(sides(5, 3, 16, 11)).toEqual([5, 15, 3, 10]);
    const past = { x: -2, y: -1, pinsPerUnit: 4, cols: 32, rows: 28 };
    expect(seen(WIN, withBox(new Uint8Array(WIN.cols * WIN.rows), WIN, past)).slice(0, 7)).toEqual([
      'OO..OO..........',
      'O...............',
      '................',
      '.....O..........',
      'O....O..........',
      'O..OO...........',
      '................',
    ]);
    // Six pins each way at least, round the same middle.
    expect(sides(10, 5, 0.25, 0.25)).toEqual([7, 12, 2, 7]);
    expect(sides(15, 10, 0.25, 0.25)).toEqual([10, 15, 5, 10]);
    expect(sides(0, 0, 0.25, 0.25)).toEqual([0, 5, 0, 5]);
    // Far off the display, it says which way.
    expect(sides(40, 5, 8, 4)).toEqual([10, 15, 4, 9]);
  });

  it('tell how much of a picture is up', () => {
    const pictures = createPictures();
    expect(pictures.shareUp(new Uint8Array(8))).toBe(0);
    expect(pictures.shareUp(Uint8Array.from([1, 0, 0, 1, 0, 0, 0, 0]))).toBe(0.25);
  });
});

describe('the shape under a finger', () => {
  const under = (state, show, x, y, win = WIN, rows) => createPictures().rowUnder(state, show, { x, y }, win, rows);
  /** The shape under each pin of a small display, by its row, and "." where there is none. */
  const map = (state, show, win = WIN, rows) =>
    Array.from({ length: win.rows }, (_, y) =>
      Array.from({ length: win.cols }, (_, x) => under(state, show, x, y, win, rows) ?? '.').join('')
    );

  it('is the one that has the pin inside it or beside it, and the inner one of two', () => {
    const state = stateOf([ON, rect(1, 1, 12, 9)], [ON, rect(4, 3, 3, 3)]);
    expect(map(state, 'all')).toEqual([
      '00000000000000..',
      '00000000000000..',
      '00011111000000..',
      '00011111000000..',
      '00011111000000..',
      '00011111000000..',
      '00011111000000..',
      '00000000000000..',
      '00000000000000..',
      '00000000000000..',
      '00000000000000..',
    ]);
  });

  it('is not one at the other end of the display', () => {
    const win = { ...WIN, rows: 5 };
    expect(map(stateOf([ON, rect(14, 1, 2, 2)]), 'all', win)).toEqual([
      '.............000',
      '.............000',
      '.............000',
      '.............000',
      '................',
    ]);
    expect(map(stateOf([ON, rect(0, 2, 2, 2)]), 'all', win)).toEqual([
      '................',
      '000.............',
      '000.............',
      '000.............',
      '000.............',
    ]);
  });

  it('is a short shape and not a long thin line that runs through it', () => {
    const state = stateOf([ON, rect(0, 5.4, 16, 0.2)], [ON, rect(7, 4, 3, 3)]);
    expect(under(state, 'all', 8, 5)).toBe(1);
    expect(under(state, 'all', 3, 5)).toBe(0);
  });

  it('is one that is Cut out as well, and never one that is Off', () => {
    const state = stateOf([CUT, rect(1, 1, 12, 9)], [OFF, rect(4, 3, 3, 3)]);
    expect(under(state, 'all', 5, 4)).toBe(0);
    expect(under(withRole(state, 0, OFF), 'all', 5, 4)).toBeNull();
  });

  it('is one of those at the height that shows, and a hole there too', () => {
    const state = stateOf([ON, rect(1, 1, 12, 9), 3], [CUT, rect(3, 3, 3, 3), 2], [ON, rect(8, 3, 3, 3), 1]);
    expect([1, 2, 3].map((show) => [under(state, show, 4, 4), under(state, show, 9, 4)])).toEqual([
      [1, 2],
      [1, 0],
      [0, 0],
    ]);
  });

  it('is one of those that stand there by themselves, whatever they are, and no other', () => {
    const state = stateOf([ON, rect(1, 1, 12, 9), 1], [OFF, rect(4, 3, 4, 4), 1], [ON, rect(14, 4, 2, 2), 1]);
    const box = ['...111111.......', '...111111....222', '...111111....222', '...111111....222', '...111111....222', '...111111.......'];
    const none = '.'.repeat(16);
    // The second layer has nothing of this drawing, and they stand there all the same.
    for (const show of ['all', 2]) expect(map(state, show, WIN, [1, 2])).toEqual([none, none, ...box, none, none, none]);
    expect([under(state, 'all', 5, 4), under(state, 2, 5, 4)]).toEqual([0, null]);
    expect(under(state, 'all', 5, 4, WIN, [])).toBeNull();
  });

  it('goes by the part of the drawing that shows', () => {
    const state = stateOf([ON, rect(1, 1, 12, 9)], [ON, rect(40, 30, 3, 3)]);
    const win = { ...WIN, x: 38, y: 28, pinsPerUnit: 2 };
    // Four pins from the edge, and three pins for each one and a half units.
    expect([under(state, 'all', 4, 4, win), under(state, 'all', 9, 9, win), under(state, 'all', 11, 4, win)]).toEqual([1, 1, null]);
  });

  it('is a ring of a traced drawing, by the row that it has', () => {
    const [outer, inner] = [rect(0, 0, 16, 11), rect(3, 3, 6, 5)];
    const state = { ...stateOf([ON, outer, 1], [ON, inner, 1]), traced: true };
    expect([under(state, 'all', 5, 5), under(state, 1, 5, 5), under(state, 1, 13, 5)]).toEqual([1, 1, 0]);
    // The rows keep their numbers when one has no outline.
    const { shapes } = stateOf([ON, ''], [ON, inner]);
    expect(under({ traced: false, shapes }, 'all', 5, 5)).toBe(1);
  });
});

describe('the line of braille under a Monarch\'s picture', () => {
  const MONARCH = { cols: 96, rows: 40 };
  const FULL = new Uint8Array(96 * 36).fill(1);
  const [ALL_UP, ALL_DOWN] = ['O'.repeat(96), '.'.repeat(96)];

  it('has a blank row above it, and nothing of the picture in its place', () => {
    for (const cells of [null, [], [0, 0x3f, 0], Array(32).fill(0x3f)]) {
      const rows = seen(MONARCH, withLine(FULL, cells));
      expect(rows.slice(0, 36)).toEqual(Array(36).fill(ALL_UP));
      expect(rows[36]).toBe(ALL_DOWN);
      if (!cells?.length) expect(rows.slice(37)).toEqual(Array(3).fill(ALL_DOWN));
    }
    expect(count(FULL)).toBe(96 * 36);
  });

  it('has every dot in its place, and a column between two cells', () => {
    // A cell for each of dots 1 to 6, a blank one, and one with all of them.
    const cells = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0, 0x3f];
    const start = seen(MONARCH, withLine(FULL, cells)).slice(37).map((row) => row.slice(0, 24));
    expect(start.map((row) => row.match(/.../g).join(' '))).toEqual([
      'O.. ... ... .O. ... ... ... OO.',
      '... O.. ... ... .O. ... ... OO.',
      '... ... O.. ... ... .O. ... OO.',
    ]);
    // All 32 fit, also when they come as bytes.
    const full = seen(MONARCH, withLine(FULL, new Uint8Array(32).fill(0x3f))).slice(37);
    expect(full).toEqual(Array(3).fill('OO.'.repeat(32)));
  });
});
