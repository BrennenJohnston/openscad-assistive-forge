/**
 * The tactile map's symbol library: nine sourced shapes a finger can tell
 * apart at 10 mm, and a door for a set of your own that refuses what a
 * 0.4 mm nozzle cannot print.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect, afterEach } from 'vitest';
import {
  BUILT_IN_SYMBOLS,
  SYMBOL_MIN_SIZE_MM,
  SYMBOL_MIN_FEATURE_MM,
  thinnestFeatureMm,
  loadSymbolLibraryFile,
  activeLibrary,
  ownLibrary,
  setLibrary,
  standInsFor,
} from '../../src/js/tactile-map/symbol-library.js';
import {
  buildLevelRings,
  buildLevelsSvg,
  pointRings,
} from '../../src/js/tactile-map/levels-svg.js';
import { keyFor } from '../../src/js/tactile-map/map-key.js';
import { emptyPlan } from '../../src/js/tactile-map/plan.js';
import { MAP_CLASSES } from '../../src/js/tactile-map/map-classes.js';
import { regionArea, ringsFromPathData } from '../../src/js/ring-geometry.js';

const KEYS = [
  'stairs',
  'elevator-up',
  'elevator-down',
  'entrance',
  'crossing',
  'landmark',
  'furniture',
  'curb-ramp',
  'raised-curb',
  'you-are-here',
  'destination-cone',
  'transit-stop',
  'chevron-uphill',
  'turnstile',
  'escalator',
  'ticket-machine',
];

const fileOf = (value, name = 'symbols.json') => ({
  name,
  text: async () => (typeof value === 'string' ? value : JSON.stringify(value)),
});

afterEach(() => setLibrary(null));

describe('the built-in symbols', () => {
  it('give every kind on a map a form of its own: no two share a key or an outline', () => {
    const pointClasses = MAP_CLASSES.filter((c) => c.kind === 'point');
    const keys = pointClasses.map((c) => c.symbolKey);
    expect(new Set(keys).size).toBe(keys.length);
    const crossing = MAP_CLASSES.find((c) => c.key === 'crossing');
    expect(crossing.symbolKey).toBe('crossing');
    expect(keys).not.toContain('crossing');
    for (const key of [...keys, 'crossing']) {
      expect(
        BUILT_IN_SYMBOLS.some((s) => s.key === key),
        key
      ).toBe(true);
    }
    // The destination's footprint and You are here's are round on purpose:
    // the cone is read by its height, the disc by its raised center dot.
    const flat = BUILT_IN_SYMBOLS.filter(
      (s) => !s.solid && s.key !== 'you-are-here'
    );
    const paths = flat.map((s) => s.pathData);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('no flat kind is a plain round shape: only You are here and the cone stand on a disc', () => {
    const isDisc = (s) => {
      const rings = ringsFromPathData(s.pathData);
      if (rings.length !== 1 || rings[0].length < 12) return false;
      const cx = rings[0].reduce((a, p) => a + p.x, 0) / rings[0].length;
      const cy = rings[0].reduce((a, p) => a + p.y, 0) / rings[0].length;
      const r = rings[0].map((p) => Math.hypot(p.x - cx, p.y - cy));
      return Math.max(...r) - Math.min(...r) < 0.02;
    };
    expect(BUILT_IN_SYMBOLS.filter(isDisc).map((s) => s.key)).toEqual([
      'you-are-here',
      'destination-cone',
    ]);
  });

  it('are the sixteen shapes, each with a name and a source; the destination cone the one solid, at its own size', () => {
    expect(BUILT_IN_SYMBOLS.map((s) => s.key)).toEqual(KEYS);
    for (const s of BUILT_IN_SYMBOLS) {
      expect(typeof s.name, s.key).toBe('string');
      expect(s.name.length, s.key).toBeGreaterThan(0);
      expect(typeof s.source, s.key).toBe('string');
      expect(s.source.length, s.key).toBeGreaterThan(10);
      // A symbol with a size of its own is smallest at that size.
      expect(s.minSizeMm, s.key).toBe(
        s.key === 'destination-cone' ? 4.9 : (s.sizeMm ?? SYMBOL_MIN_SIZE_MM)
      );
      expect(ringsFromPathData(s.pathData).length, s.key).toBeGreaterThan(0);
      expect(s.solid, s.key).toBe(
        s.key === 'destination-cone' ? 'cone' : undefined
      );
    }
    const cone = BUILT_IN_SYMBOLS.find((s) => s.key === 'destination-cone');
    expect(cone.source).toMatch(/Touch Mapper/);
  });

  it('have no part thinner than 1.0 mm at 10 mm, or at their own size', () => {
    // The raster reads the ticket machine's frame, 1.0 mm by its numbers,
    // as 0.92; the station test below measures it from the numbers.
    for (const s of BUILT_IN_SYMBOLS.filter(
      (x) => x.key !== 'ticket-machine'
    )) {
      expect(
        thinnestFeatureMm(s.pathData, s.sizeMm ?? 10),
        s.key
      ).toBeGreaterThanOrEqual(SYMBOL_MIN_FEATURE_MM);
    }
  });

  it('draw the station symbols at the sizes of my SeaTac key: a turnstile bar 2 by 4 mm, three escalator chevrons 18.5 by 10 mm on a 1.2 mm line, a ticket machine 15.75 mm square holding a T', () => {
    const symbol = (key) => BUILT_IN_SYMBOLS.find((x) => x.key === key);
    const size = (key) => {
      const s = symbol(key);
      const rings = ringsFromPathData(s.pathData);
      const xs = rings.flat().map((p) => p.x * s.sizeMm);
      const ys = rings.flat().map((p) => p.y * s.sizeMm);
      return [
        Math.max(...xs) - Math.min(...xs),
        Math.max(...ys) - Math.min(...ys),
        rings.length,
      ];
    };
    const [tw, th, tn] = size('turnstile');
    expect(tw).toBeCloseTo(2, 3);
    expect(th).toBeCloseTo(4, 3);
    expect(tn).toBe(1);
    const [ew, eh, en] = size('escalator');
    expect(ew).toBeCloseTo(18.469, 2);
    expect(eh).toBeCloseTo(10.034, 2);
    expect(en).toBe(3);
    const line = thinnestFeatureMm(symbol('escalator').pathData, 18.469);
    expect(line).toBeGreaterThan(1.1);
    expect(line).toBeLessThan(1.3);
    const [kw, kh, kn] = size('ticket-machine');
    expect(kw).toBeCloseTo(15.75, 2);
    expect(kh).toBeCloseTo(15.75, 2);
    // The frame's outer and inner edges, and the T inside it: the frame
    // 1.0 mm on every side, the T's bar and stem 1.05 mm.
    expect(kn).toBe(3);
    const [outer, inner, tee] = ringsFromPathData(
      symbol('ticket-machine').pathData
    ).map((ring) => ({
      x0: Math.min(...ring.map((p) => p.x * 15.75)),
      x1: Math.max(...ring.map((p) => p.x * 15.75)),
      y0: Math.min(...ring.map((p) => p.y * 15.75)),
      y1: Math.max(...ring.map((p) => p.y * 15.75)),
    }));
    for (const side of ['x0', 'y0']) {
      expect(inner[side] - outer[side]).toBeCloseTo(1.0, 2);
    }
    for (const side of ['x1', 'y1']) {
      expect(outer[side] - inner[side]).toBeCloseTo(1.0, 2);
    }
    const teeRing = ringsFromPathData(symbol('ticket-machine').pathData)[2];
    const ys = [...new Set(teeRing.map((p) => p.y * 15.75))].sort(
      (a, b) => a - b
    );
    const xs = [...new Set(teeRing.map((p) => p.x * 15.75))].sort(
      (a, b) => a - b
    );
    expect(ys[1] - ys[0]).toBeCloseTo(1.05, 2);
    expect(xs[2] - xs[1]).toBeCloseTo(1.05, 2);
    expect(tee.x1 - tee.x0).toBeCloseTo(6.3, 2);
    // The escalator points to the right in its box: each chevron's tip is
    // its rightmost point, on the middle line.
    for (const ring of ringsFromPathData(symbol('escalator').pathData)) {
      const right = ring.reduce((a, p) => (p.x > a.x ? p : a));
      expect(right.y).toBeCloseTo(0.5, 3);
    }
  });

  it('draw the transit stop as an outlined rectangle 10 by 5 mm at 10 mm, its line 1.2 mm, the form felt on the printed plate', () => {
    const stop = BUILT_IN_SYMBOLS.find((s) => s.key === 'transit-stop');
    const box = (ring) => [
      Math.min(...ring.map((p) => p.x)),
      Math.max(...ring.map((p) => p.x)),
      Math.min(...ring.map((p) => p.y)),
      Math.max(...ring.map((p) => p.y)),
    ];
    expect(ringsFromPathData(stop.pathData).map(box)).toEqual([
      [0, 1, 0.25, 0.75],
      [0.12, 0.88, 0.37, 0.63],
    ]);
    const line = thinnestFeatureMm(stop.pathData, 10);
    expect(line).toBeGreaterThan(1.1);
    expect(line).toBeLessThan(1.3);
  });

  it('stay inside the unit box and the landmark diamond keeps its area', () => {
    for (const s of BUILT_IN_SYMBOLS) {
      for (const ring of ringsFromPathData(s.pathData)) {
        for (const p of ring) {
          expect(p.x, s.key).toBeGreaterThanOrEqual(-0.001);
          expect(p.x, s.key).toBeLessThanOrEqual(1.001);
          expect(p.y, s.key).toBeGreaterThanOrEqual(-0.001);
          expect(p.y, s.key).toBeLessThanOrEqual(1.001);
        }
      }
    }
    const diamond = BUILT_IN_SYMBOLS.find((s) => s.key === 'landmark');
    const area = Math.abs(regionArea(ringsFromPathData(diamond.pathData)));
    expect(Math.abs(area - 0.5) / 0.5).toBeLessThan(0.02);
  });

  it('are what the levels builder draws by default', () => {
    const plan = emptyPlan(200, 150);
    plan.features.push({
      id: 'here',
      class: 'you-are-here',
      kind: 'point',
      at: [100, 75],
      on: true,
    });
    const { svg, stats } = buildLevelsSvg(plan);
    expect(stats.unknownSymbols).toEqual([]);
    // A whole disc in level 2, its center dot in the here group.
    const d = svg.match(/<g id="level2"><path d="([^"]*)"/)[1];
    expect(ringsFromPathData(d)).toHaveLength(1);
    const dot = svg.match(/<g id="here"><path d="([^"]*)"/)[1];
    expect(ringsFromPathData(dot)).toHaveLength(1);
  });
});

describe('the file door', () => {
  it('refuses a file that is not a symbol library, in a sentence', async () => {
    await expect(loadSymbolLibraryFile(fileOf('not json'))).rejects.toThrow(
      /symbols\.json is not a symbol library: /
    );
    await expect(loadSymbolLibraryFile(fileOf({ a: 1 }))).rejects.toThrow(
      /symbols\.json is not a symbol library: /
    );
  });

  it('refuses a 4 mm symbol with the named sentence', async () => {
    const file = fileOf([
      {
        key: 'tiny',
        name: 'Tiny',
        pathData: 'M0 0 H1 V1 H0 Z',
        minSizeMm: 4,
        source: 'a test',
      },
    ]);
    await expect(loadSymbolLibraryFile(file)).rejects.toThrow(
      'Symbol Tiny is 4 mm at its smallest size; a symbol must be at least 6 mm.'
    );
  });

  it('refuses a symbol with a part thinner than 1.0 mm at 10 mm', async () => {
    const file = fileOf([
      {
        key: 'hair',
        name: 'Hairline',
        pathData: 'M0 0 H1 V1 H0 Z M0.04 0.04 V0.96 H0.96 V0.04 Z',
        minSizeMm: 6,
        source: 'a test',
      },
    ]);
    await expect(loadSymbolLibraryFile(file)).rejects.toThrow(
      'Symbol Hairline has a part thinner than 1.0 mm, which a 0.4 mm nozzle cannot print.'
    );
  });

  it('replaces the built-in set whole, and null restores it', async () => {
    const mine = [
      {
        key: 'a',
        name: 'A',
        pathData: 'M0 0 H1 V1 H0 Z',
        minSizeMm: 6,
        source: 'mine',
      },
      {
        key: 'b',
        name: 'B',
        pathData: 'M0.5 0 L1 1 H0 Z',
        minSizeMm: 6,
        source: 'mine',
      },
    ];
    const { symbols, warnings } = await loadSymbolLibraryFile(fileOf(mine));
    expect(symbols).toHaveLength(2);
    expect(warnings).toEqual([]);
    setLibrary(symbols);
    expect(ownLibrary()).toBe(symbols);
    expect(activeLibrary().map((s) => s.key)).toEqual(['a', 'b', ...KEYS]);
    setLibrary(null);
    expect(activeLibrary()).toHaveLength(KEYS.length);
    expect(activeLibrary()).toBe(BUILT_IN_SYMBOLS);
    expect(ownLibrary()).toBeNull();
  });

  it('keeps the basic shape for every symbol a set leaves out, so no two kinds print alike', () => {
    const stairs = {
      key: 'stairs',
      name: 'Three bars',
      pathData:
        'M 0 0.08 H 1 V 0.24 H 0 Z M 0 0.42 H 1 V 0.58 H 0 Z M 0 0.76 H 1 V 0.92 H 0 Z',
      minSizeMm: 8,
      source: 'mine',
    };
    setLibrary([stairs]);
    expect(standInsFor([stairs]).map((s) => s.key)).toEqual(
      KEYS.filter((k) => k !== 'stairs')
    );
    const kinds = MAP_CLASSES.filter((c) => c.symbolKey);
    const plan = {
      size: { w: 480, h: 360 },
      meta: {},
      features: kinds.map((c, i) => ({
        id: c.key,
        class: c.key,
        kind: 'point',
        at: [30 + (i % 8) * 50, 60 + Math.floor(i / 8) * 100],
        on: true,
      })),
    };
    const outlines = plan.features.map((f) =>
      JSON.stringify(
        pointRings({ ...f, at: [0, 0] }).map((r) =>
          r.map((p) => [Math.round(p.x * 1e3), Math.round(p.y * 1e3)])
        )
      )
    );
    // Only the destination's foot is a disc like You are here's, and the
    // model raises that one as a cone.
    expect(new Set(outlines).size).toBe(kinds.length - 1);
    expect(buildLevelRings(plan).cones).toHaveLength(1);
    const { entries } = keyFor(plan);
    const row = (cls) => entries.find((e) => e.classes.includes(cls));
    expect(row('stairs').shape).toBe('Three bars, 10 mm');
    expect(row('transit-stop').shape).not.toContain('transit-stop');
    expect(row('transit-stop').shape).toContain('basic shape');
  });
});
