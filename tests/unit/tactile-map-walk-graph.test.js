/**
 * The walking graph of a map's area and the walk between two places: the
 * ways a person may walk joined where they share a point, streets only as a
 * fallback, steps allowed and marked unless a walk avoids them, and a place
 * that is a building reached by its doors.
 *
 * The numbers are the reference walk on the fixture (the Husky Union
 * Building to the Bill & Melinda Gates Center at the University of
 * Washington), computed apart from this code by a Python script with the
 * same rules. Map data from OpenStreetMap contributors, ODbL.
 *
 * @license GPL-3.0-or-later
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  buildWalkGraph,
  shortestWalk,
  placeCandidates,
  walkBetween,
  walkOptions,
  pointKey,
  ROAD_FACTOR,
  OPTION_SHARE,
  OPTION_STRETCH,
} from '../../src/js/tactile-map/walk-graph.js';
import { trimElement } from '../../src/js/tactile-map/osm-geometry.js';
import { NEAR_M } from '../../src/js/tactile-map/plan-from-osm.js';

const FIXTURE = JSON.parse(
  readFileSync('tests/fixtures/tactile-map/uw-hub-gates.json', 'utf8')
);
const ELEMENTS = FIXTURE.elements.map(trimElement).filter(Boolean);
const HUB = { lat: 47.6553685, lon: -122.3051021 };
const GATES = { lat: 47.652873, lon: -122.3044814 };
const HUB_SOUTH_DOOR = '47.6549148,-122.3051535';
const GATES_MAIN_DOOR = '47.6531263,-122.3047276';
const REFERENCE_WAYS = [
  463804371, 463804372, 463804370, 463804373, 446932881, 476761629, 436426110,
  476761630, 967264640, 475704336, 475746060, 475746063, 449757062, 1272903342,
  1272903348,
];

/** A way from points given as [lat, lon]. */
const way = (id, tags, pts) => ({
  type: 'way',
  id,
  tags,
  geometry: pts.map(([lat, lon]) => ({ lat, lon })),
});

describe('the walking graph', () => {
  it('keeps the foot and access tags a walk needs', () => {
    const el = trimElement(
      way(1, { highway: 'path', foot: 'designated', access: 'no' }, [
        [0, 0],
        [0, 0.001],
      ])
    );
    expect(el.tags).toMatchObject({ foot: 'designated', access: 'no' });
  });

  it('joins the fixture ways where they share a point: 1107 points', () => {
    const graph = buildWalkGraph(ELEMENTS);
    expect(graph.points.size).toBe(1107);
  });

  it('finds the reference walk door to door: 243.6 m over 15 ways, the steps and the crossing on it', () => {
    const graph = buildWalkGraph(ELEMENTS);
    const walk = shortestWalk(graph, [HUB_SOUTH_DOOR], [GATES_MAIN_DOOR]);
    expect(walk.lengthM).toBeGreaterThan(243.1);
    expect(walk.lengthM).toBeLessThan(244.1);
    expect(walk.ways).toEqual(REFERENCE_WAYS);
    expect(walk.steps).toEqual([463804370]);
    expect(walk.crossings).toEqual([436426110]);
    expect(pointKey(walk.points[0].lat, walk.points[0].lon)).toBe(
      HUB_SOUTH_DOOR
    );
    const last = walk.points[walk.points.length - 1];
    expect(pointKey(last.lat, last.lon)).toBe(GATES_MAIN_DOOR);
  });

  it('avoids the steps when asked, leaving by whichever HUB door then makes the walk shortest: 260.9 m over 12 ways, no steps', () => {
    const walk = walkBetween({
      elements: ELEMENTS,
      from: HUB,
      to: GATES,
      avoidSteps: true,
    });
    expect(walk.lengthM).toBeGreaterThan(260.4);
    expect(walk.lengthM).toBeLessThan(261.4);
    expect(walk.ways).toHaveLength(12);
    expect(walk.steps).toEqual([]);
  });

  it('takes a street only where no footway joins the places, and never a way closed to people on foot', () => {
    // A to C: a footway bending through B, or a street straight across.
    const A = [0, 0];
    const B = [0.0005, 0.0005];
    const C = [0, 0.001];
    const street = way(2, { highway: 'residential' }, [A, C]);
    const footway = way(1, { highway: 'footway' }, [A, B, C]);
    const g1 = buildWalkGraph([footway, street]);
    expect(shortestWalk(g1, [pointKey(...A)], [pointKey(...C)]).ways).toEqual([
      1,
    ]);
    const closed = way(3, { highway: 'footway', foot: 'no' }, [A, B, C]);
    const g2 = buildWalkGraph([closed, street]);
    const walk = shortestWalk(g2, [pointKey(...A)], [pointKey(...C)]);
    expect(walk.ways).toEqual([2]);
    // 0.001 degrees of longitude at the equator: 111.32 m.
    expect(walk.lengthM).toBeCloseTo(111.32, 1);
    expect(ROAD_FACTOR).toBe(3);
  });

  it('says there is no walk when nothing joins the places', () => {
    const g = buildWalkGraph([
      way(1, { highway: 'footway' }, [
        [0, 0],
        [0, 0.001],
      ]),
      way(2, { highway: 'footway' }, [
        [1, 1],
        [1, 1.001],
      ]),
    ]);
    expect(shortestWalk(g, [pointKey(0, 0)], [pointKey(1, 1.001)])).toBeNull();
  });
});

describe('where a place starts', () => {
  it('a building starts at its doors within 3 m of its outline, and ends at its main door when it has one', () => {
    const graph = buildWalkGraph(ELEMENTS);
    const from = placeCandidates(graph, ELEMENTS, HUB, 'start');
    expect(from.building).toBe('Husky Union Building');
    expect(from.keys).toHaveLength(7);
    expect(from.keys).toContain(HUB_SOUTH_DOOR);
    const to = placeCandidates(graph, ELEMENTS, GATES, 'end');
    expect(to.building).toBe('Bill & Melinda Gates Center');
    expect(to.keys).toEqual([GATES_MAIN_DOOR]);
  });

  it('a point outside any building starts at the nearest point of the graph', () => {
    const graph = buildWalkGraph(ELEMENTS);
    const c = placeCandidates(
      graph,
      ELEMENTS,
      { lat: 47.6544332, lon: -122.3050738 },
      'start'
    );
    expect(c.building).toBeNull();
    expect(c.keys).toHaveLength(1);
    expect(graph.points.has(c.keys[0])).toBe(true);
  });

  it('walks from the HUB to the Gates Center, leaving by the door that makes the walk shortest', () => {
    const walk = walkBetween({ elements: ELEMENTS, from: HUB, to: GATES });
    expect(walk.lengthM).toBeGreaterThan(243.1);
    expect(walk.lengthM).toBeLessThan(244.1);
    expect(walk.ways).toEqual(REFERENCE_WAYS);
    expect(walk.from.building).toBe('Husky Union Building');
    expect(walk.to.building).toBe('Bill & Melinda Gates Center');
  });
});

describe('a place whose nearest point joins nothing', () => {
  // At the equator 0.00001 degrees is about 1.1 m. A plaza's outline that
  // no path touches stands around place A; a footway leaves from P, 11 m
  // east of A, and runs to B.
  const A = { lat: 0, lon: 0 };
  const B = { lat: 0.00001, lon: 0.002 };
  const plaza = way(1, { highway: 'pedestrian' }, [
    [-0.00005, -0.00005],
    [-0.00005, 0.00005],
    [0.00005, 0.00005],
    [0.00005, -0.00005],
    [-0.00005, -0.00005],
  ]);
  const footwayFrom = (lon) =>
    way(2, { highway: 'footway' }, [
      [0, lon],
      [0, 0.002],
    ]);

  it('starts on the nearest point of the network that joins both places, not on the outline', () => {
    const elements = [plaza, footwayFrom(0.0001)];
    const graph = buildWalkGraph(elements);
    const start = placeCandidates(graph, elements, A, 'start');
    const end = placeCandidates(graph, elements, B, 'end');
    expect(shortestWalk(graph, start.keys, end.keys)).toBeNull();
    const walk = walkBetween({ elements, from: A, to: B });
    expect(walk.ways).toEqual([2]);
    expect(walk.from.keys).toEqual([pointKey(0, 0.0001)]);
    expect(walk.points[0]).toEqual({ lat: 0, lon: 0.0001 });
  });

  it('says there is no walk when the joined network lies farther than NEAR_M from a place', () => {
    expect(NEAR_M).toBe(30);
    // P 33 m east of A.
    const elements = [plaza, footwayFrom(0.0003)];
    expect(walkBetween({ elements, from: A, to: B })).toBeNull();
  });

  it('says there is no walk when each place stands on a network of its own', () => {
    const elements = [
      way(1, { highway: 'footway' }, [
        [0, 0],
        [0, 0.001],
      ]),
      way(2, { highway: 'footway' }, [
        [1, 1],
        [1, 1.001],
      ]),
    ];
    expect(
      walkBetween({
        elements,
        from: { lat: 0, lon: 0 },
        to: { lat: 1, lon: 1.001 },
      })
    ).toBeNull();
  });
});

describe('the walks to choose from', () => {
  /** How much of walk a's length runs over walk b's pieces. */
  const sharedShare = (a, b) => {
    const keyOf = (p) => pointKey(p.lat, p.lon);
    const bPieces = new Set();
    for (let i = 1; i < b.points.length; i += 1) {
      const x = keyOf(b.points[i - 1]);
      const y = keyOf(b.points[i]);
      bPieces.add(`${x}>${y}`).add(`${y}>${x}`);
    }
    let m = 0;
    let all = 0;
    for (let i = 1; i < a.points.length; i += 1) {
      const p = a.points[i - 1];
      const q = a.points[i];
      const d = Math.hypot(
        (q.lat - p.lat) * 111320,
        (q.lon - p.lon) * 111320 * Math.cos((p.lat * Math.PI) / 180)
      );
      all += d;
      if (bPieces.has(`${keyOf(p)}>${keyOf(q)}`)) m += d;
    }
    return m / all;
  };

  it('offers the walk the map has drawn so far first, then walks apart from it, shortest first', () => {
    const first = walkBetween({ elements: ELEMENTS, from: HUB, to: GATES });
    const options = walkOptions({ elements: ELEMENTS, from: HUB, to: GATES });
    expect(options.length).toBe(3);
    expect(options[0].lengthM).toBeCloseTo(first.lengthM, 6);
    expect(options[0].ways).toEqual(REFERENCE_WAYS);
    for (let i = 1; i < options.length; i += 1) {
      expect(options[i].lengthM).toBeGreaterThanOrEqual(options[i - 1].lengthM);
      expect(options[i].lengthM).toBeLessThan(
        options[0].lengthM * OPTION_STRETCH
      );
      for (let j = 0; j < i; j += 1) {
        expect(sharedShare(options[i], options[j])).toBeLessThan(OPTION_SHARE);
      }
    }
  });

  it('names each walk by a street it runs along, never one name twice', () => {
    const options = walkOptions({ elements: ELEMENTS, from: HUB, to: GATES });
    const names = new Set(
      ELEMENTS.filter((e) => e.tags?.highway && e.tags?.name).map(
        (e) => e.tags.name
      )
    );
    const vias = options.map((o) => o.via);
    for (const via of vias) expect(names.has(via)).toBe(true);
    expect(new Set(vias).size).toBe(vias.length);
  });

  it('offers no walk with steps when the walk avoids them', () => {
    const first = walkBetween({
      elements: ELEMENTS,
      from: HUB,
      to: GATES,
      avoidSteps: true,
    });
    const options = walkOptions({
      elements: ELEMENTS,
      from: HUB,
      to: GATES,
      avoidSteps: true,
    });
    expect(options.length).toBeGreaterThan(1);
    expect(options[0].lengthM).toBeCloseTo(first.lengthM, 6);
    for (const o of options) expect(o.steps).toEqual([]);
  });

  /** A point x m east and y m north of a corner of the University District. */
  const at = (x, y) => [
    47.65 + y / 111320,
    -122.3 + x / (111320 * Math.cos((47.65 * Math.PI) / 180)),
  ];
  /** A way's points every 10 m along the corners given in meters. */
  const line = (pts) => {
    const out = [];
    for (let i = 1; i < pts.length; i += 1) {
      const [ax, ay] = pts[i - 1];
      const [bx, by] = pts[i];
      const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 10));
      for (let k = i === 1 ? 0 : 1; k <= n; k += 1) {
        out.push(at(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n));
      }
    }
    return out;
  };
  const place = (x, y) => {
    const [lat, lon] = at(x, y);
    return { lat, lon };
  };

  it('offers no walk with steps after a step-free one, though later searches find it', () => {
    // A 1,000 m loop with no steps, and a 300 m path with a 10 m flight of
    // steps: the later searches make the loop dear enough to find the steps.
    const paths = [
      way(
        1,
        { highway: 'footway', name: 'Loop Lane' },
        line([
          [0, 0],
          [0, 350],
          [300, 350],
          [300, 0],
        ])
      ),
      way(
        2,
        { highway: 'footway', name: 'Short Lane' },
        line([
          [0, 0],
          [145, 0],
        ])
      ),
      way(
        3,
        { highway: 'steps' },
        line([
          [145, 0],
          [155, 0],
        ])
      ),
      way(
        4,
        { highway: 'footway', name: 'Short Lane' },
        line([
          [155, 0],
          [300, 0],
        ])
      ),
    ];
    const options = walkOptions({
      elements: paths,
      from: place(0, 0),
      to: place(300, 0),
      avoidSteps: true,
    });
    expect(options.map((o) => o.via)).toEqual(['Loop Lane']);
    expect(options[0].steps).toEqual([]);
  });

  it('leaves out a walk 1.5 times as long as the shortest or longer', () => {
    // Three named paths from A to B, 100 m apart: straight (100 m), a bow
    // 25 m north (134 m), and a detour 60 m south (220 m).
    const paths = [
      way(
        1,
        { highway: 'footway', name: 'Short Lane' },
        line([
          [0, 0],
          [100, 0],
        ])
      ),
      way(
        2,
        { highway: 'footway', name: 'Bow Lane' },
        line([
          [0, 0],
          [10, 25],
          [90, 25],
          [100, 0],
        ])
      ),
      way(
        3,
        { highway: 'footway', name: 'Far Lane' },
        line([
          [0, 0],
          [0, -60],
          [100, -60],
          [100, 0],
        ])
      ),
    ];
    const options = walkOptions({
      elements: paths,
      from: place(0, 0),
      to: place(100, 0),
    });
    expect(options.map((o) => o.via)).toEqual(['Short Lane', 'Bow Lane']);
    // A highway in a tunnel right under the first names no walk; a passage
    // people walk through does.
    const under = (tags) =>
      walkOptions({
        elements: [
          ...paths.map((p) =>
            p.id === 1 ? { ...p, tags: { highway: 'footway' } } : p
          ),
          way(
            9,
            { name: 'Under', tunnel: 'yes', ...tags },
            line([
              [0, 0.5],
              [100, 0.5],
            ])
          ),
        ],
        from: place(0, 0),
        to: place(100, 0),
      }).map((o) => o.via);
    expect(under({ highway: 'trunk' })).not.toContain('Under');
    expect(under({ highway: 'footway' })).toContain('Under');
    expect(options[0].lengthM).toBeCloseTo(100, 0);
    expect(options[1].lengthM).toBeCloseTo(133.9, 0);
  });

  it('offers nothing when nothing joins the places', () => {
    expect(walkOptions({ elements: [], from: HUB, to: GATES })).toEqual([]);
  });
});
