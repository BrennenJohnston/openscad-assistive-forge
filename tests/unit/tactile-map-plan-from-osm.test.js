/**
 * A draft map plan from OpenStreetMap elements: the mapping of the class
 * table's osm lists, everything off but the sidewalks near the address and
 * the landmarks ticked, clipped to the map, the You are here point in the
 * middle.
 *
 * The fixture is twenty elements around 47.6, -122.33 placed in meters
 * from the center; the map is 480 x 360 mm at a 250 m radius, so one meter
 * is 0.96 mm and the box reaches 250 m east and west, 187.5 m north and
 * south.
 *
 * @license GPL-3.0-or-later
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  addressName,
  placeTitle,
  draftPlan,
  DRAFT_LIMIT,
} from '../../src/js/tactile-map/plan-from-osm.js';
import { SHAPE_LIST_CAP } from '../../src/js/svg-preparer.js';
import {
  scaleChoice,
  nearestRule,
  groundBox,
} from '../../src/js/tactile-map/scales.js';
import { featureNames } from '../../src/js/tactile-map/feature-names.js';
import { pullTiles, TILE_URL } from '../../src/js/tactile-map/osm-tiles.js';
import {
  projectLatLon,
  toMm,
  trimElement,
} from '../../src/js/tactile-map/osm-geometry.js';
import {
  MAP_CLASSES,
  ROAD_WIDTHS_M,
} from '../../src/js/tactile-map/map-classes.js';
import { validatePlan } from '../../src/js/tactile-map/plan.js';
import { buildLevelRings } from '../../src/js/tactile-map/levels-svg.js';

const CENTER = { lat: 47.6, lon: -122.33 };
const M_PER_DEG_LAT = 110540;
const M_PER_DEG_LON = 111320 * Math.cos((CENTER.lat * Math.PI) / 180);
/** A point east and north of the center, in meters, as lat and lon. */
const at = (e, n) => ({
  lat: CENTER.lat + n / M_PER_DEG_LAT,
  lon: CENTER.lon + e / M_PER_DEG_LON,
});
const way = (id, tags, points) => ({
  type: 'way',
  id,
  tags,
  geometry: points.map(([e, n]) => at(e, n)),
});
const node = (id, tags, [e, n]) => ({ type: 'node', id, tags, ...at(e, n) });
const K = 0.96;
const X = (e) => 240 + e * K;
const Y = (n) => 180 - n * K;

const ELEMENTS = [
  way(1, { highway: 'footway', footway: 'sidewalk', name: 'Near Walk' }, [
    [-50, 20],
    [50, 20],
  ]),
  way(2, { highway: 'footway', footway: 'sidewalk' }, [
    [180, -40],
    [220, 40],
  ]),
  way(3, { highway: 'footway', footway: 'crossing' }, [
    [50, 20],
    [56, 20],
  ]),
  way(4, { building: 'yes', name: 'The Hall' }, [
    [-40, -60],
    [-20, -60],
    [-20, -40],
    [-40, -40],
    [-40, -60],
  ]),
  node(5, { highway: 'bus_stop', public_transport: 'platform' }, [10, 40]),
  way(6, { highway: 'steps' }, [
    [0, -10],
    [0, -30],
  ]),
  way(7, { highway: 'residential', width: '8', name: 'Pine St' }, [
    [-200, 100],
    [200, 100],
  ]),
  node(8, { shop: 'bakery', name: 'Corner Bakery' }, [30, 30]),
  way(9, { leisure: 'park', name: 'Green' }, [
    [100, -150],
    [140, -150],
    [140, -110],
    [100, -110],
    [100, -150],
  ]),
  way(10, { highway: 'footway', footway: 'sidewalk' }, [
    [200, -100],
    [300, -100],
  ]),
  node(11, { entrance: 'main' }, [-15, 5]),
  node(12, { highway: 'crossing', crossing: 'marked' }, [-50, 20]),
  node(13, { amenity: 'bench' }, [20, -5]),
  node(14, { amenity: 'cafe', name: 'Bean' }, [70, 70]),
  node(15, { amenity: 'bicycle_parking' }, [75, 75]),
  way(16, { railway: 'tram' }, [
    [-100, -120],
    [100, -120],
  ]),
  way(17, { highway: 'path', foot: 'yes' }, [
    [-30, 60],
    [30, 60],
  ]),
  way(18, { highway: 'path' }, [
    [-30, 70],
    [30, 70],
  ]),
  way(19, { highway: 'service' }, [
    [-100, -150],
    [-100, -50],
  ]),
  node(20, { note: 'nothing a map reads' }, [5, 5]),
];

const DRAFT = () =>
  draftPlan({
    elements: ELEMENTS,
    center: CENTER,
    radiusM: 250,
    landmarks: ['entrance', 'transit-stop'],
    size: { w: 480, h: 360 },
    place: { name: 'Pine Street Station, Seattle, Washington', ...CENTER },
  });

const byId = (plan, id) => plan.features.find((f) => f.id === id);
const close = (a, b) => expect(a).toBeCloseTo(b, 2);

describe("the class table's osm lists", () => {
  it('name a tag and an element kind for every class that reads OpenStreetMap, and the nine road widths', () => {
    const withOsm = MAP_CLASSES.filter((c) => Array.isArray(c.osm));
    expect(withOsm.map((c) => c.key)).toEqual([
      'curb',
      'walkway',
      'crossing',
      'track',
      'traffic-island',
      'area',
      'stairs',
      'entrance',
      'furniture',
      'landmark',
      'transit-stop',
      'curb-ramp',
      'raised-curb',
    ]);
    for (const c of withOsm) {
      for (const rule of c.osm) {
        expect(typeof rule.tag).toBe('string');
        expect(['way', 'closed', 'node']).toContain(rule.kind);
      }
    }
    expect(ROAD_WIDTHS_M).toEqual({
      motorway: 14,
      trunk: 12,
      primary: 10,
      secondary: 9,
      tertiary: 8,
      unclassified: 7,
      residential: 6,
      living_street: 5,
      service: 4,
    });
  });
});

describe('draftPlan', () => {
  it('makes a plan the validator and the levels builder accept, titled after the place', () => {
    const { plan } = DRAFT();
    expect(validatePlan(plan)).toEqual({ ok: true, errors: [] });
    expect(plan.size).toEqual({ w: 480, h: 360 });
    expect(plan.meta.title).toBe('Pine Street Station');
    expect(plan.meta.geo).toEqual({ center: CENTER, mmPerM: 0.96 });
    const { warnings } = buildLevelRings(plan);
    expect(warnings.filter((w) => w.code === 'line-too-wide')).toEqual([]);
  });

  it('turns the sidewalk near the address on and the far one off, projected north up', () => {
    const { plan } = DRAFT();
    const near = byId(plan, 'osm-way-1');
    expect(near.class).toBe('walkway');
    expect(near.kind).toBe('line');
    expect(near.on).toBe(true);
    expect(near.name).toBe('Near Walk');
    close(near.points[0][0], X(-50));
    close(near.points[0][1], Y(20));
    close(near.points[1][0], X(50));
    const far = byId(plan, 'osm-way-2');
    expect(far.class).toBe('walkway');
    expect(far.on).toBe(false);
  });

  it("turns a crossing touching an on walkway's end on, as a line for a way and a short ticked line across its path for a node", () => {
    const { plan } = DRAFT();
    const crossingWay = byId(plan, 'osm-way-3');
    expect([crossingWay.class, crossingWay.kind, crossingWay.on]).toEqual([
      'crossing',
      'line',
      true,
    ]);
    // Node 12 stands on the end of Near Walk, which runs east to west and
    // has no road near: its crossing is a 6 m line across the walk, north
    // to south, centered on the node, on since the walk is on.
    const crossingNode = byId(plan, 'osm-node-12');
    expect([crossingNode.class, crossingNode.kind, crossingNode.on]).toEqual([
      'crossing',
      'line',
      true,
    ]);
    expect(crossingNode.points).toHaveLength(2);
    const [p, q] = crossingNode.points;
    close(p[0], X(-50));
    close(q[0], X(-50));
    close((p[1] + q[1]) / 2, Y(20));
    close(Math.abs(q[1] - p[1]), 6 * K);
    expect(
      plan.features.some((f) => f.class === 'crossing' && f.kind === 'point')
    ).toBe(false);
  });

  it('draws a crossing node on a road as a ticked line across the road, a meter past each curb, and leaves out one that stands on a crossing way', () => {
    const { plan } = draftPlan({
      elements: [
        ...ELEMENTS,
        node(21, { highway: 'crossing', crossing: 'marked' }, [0, 100]),
        node(22, { highway: 'crossing', crossing: 'marked' }, [53, 20]),
      ],
      center: CENTER,
      radiusM: 250,
      landmarks: ['crossing'],
      size: { w: 480, h: 360 },
    });
    // Pine St is 8 m wide and runs east to west: the crossing is 10 m,
    // north to south, centered on the node.
    const onRoad = byId(plan, 'osm-node-21');
    expect([onRoad.class, onRoad.kind, onRoad.on]).toEqual([
      'crossing',
      'line',
      true,
    ]);
    const [p, q] = onRoad.points;
    close(p[0], X(0));
    close(q[0], X(0));
    close((p[1] + q[1]) / 2, Y(100));
    close(Math.abs(q[1] - p[1]), 10 * K);
    // Node 22 stands on crossing way 3, which draws it already.
    expect(byId(plan, 'osm-node-22')).toBeUndefined();
  });

  it('makes a building and a park areas, off', () => {
    const { plan } = DRAFT();
    const hall = byId(plan, 'osm-way-4');
    expect([hall.class, hall.kind, hall.on, hall.name]).toEqual([
      'area',
      'area',
      false,
      'The Hall',
    ]);
    expect(hall.ring.length).toBeGreaterThanOrEqual(4);
    const park = byId(plan, 'osm-way-9');
    expect([park.class, park.kind, park.on]).toEqual(['area', 'area', false]);
  });

  it('makes the bus stop a transit stop and the entrance an entrance, on when ticked and off when not', () => {
    const { plan } = DRAFT();
    const stop = byId(plan, 'osm-node-5');
    expect([stop.class, stop.kind, stop.on]).toEqual([
      'transit-stop',
      'point',
      true,
    ]);
    const door = byId(plan, 'osm-node-11');
    expect([door.class, door.kind, door.on]).toEqual([
      'entrance',
      'point',
      true,
    ]);
    const { plan: none } = draftPlan({
      elements: ELEMENTS,
      center: CENTER,
      radiusM: 250,
      landmarks: [],
      size: { w: 480, h: 360 },
    });
    expect(byId(none, 'osm-node-5').on).toBe(false);
    expect(byId(none, 'osm-node-11').on).toBe(false);
  });

  it('gives a steps way a stairs point at its middle and a walkway line', () => {
    const { plan } = DRAFT();
    const stairs = byId(plan, 'osm-way-6-stairs');
    expect([stairs.class, stairs.kind, stairs.on]).toEqual([
      'stairs',
      'point',
      false,
    ]);
    close(stairs.at[0], X(0));
    close(stairs.at[1], Y(-20));
    const walk = byId(plan, 'osm-way-6');
    expect([walk.class, walk.kind, walk.on]).toEqual(['walkway', 'line', true]);
  });

  it("gives a road two curb lines half its width each side, off; a service road the table's width", () => {
    const { plan } = DRAFT();
    const left = byId(plan, 'osm-way-7-left');
    const right = byId(plan, 'osm-way-7-right');
    for (const curb of [left, right]) {
      expect([curb.class, curb.kind, curb.on]).toEqual(['curb', 'line', false]);
      expect(curb.points).toHaveLength(2);
      close(curb.points[0][0], X(-200));
      close(curb.points[1][0], X(200));
    }
    const ys = [left.points[0][1], right.points[0][1]].sort((a, b) => a - b);
    close(ys[0], Y(100) - 4 * K);
    close(ys[1], Y(100) + 4 * K);
    const service = byId(plan, 'osm-way-19-left');
    const serviceOther = byId(plan, 'osm-way-19-right');
    const xs = [service.points[0][0], serviceOther.points[0][0]].sort(
      (a, b) => a - b
    );
    close(xs[1] - xs[0], 4 * K);
  });

  it('names no crossing by a street or railway in a tunnel, and keeps the tunnel in the list', () => {
    const { plan } = draftPlan({
      elements: [
        trimElement(
          way(81, { highway: 'trunk', name: 'The Tunnel', tunnel: 'yes' }, [
            [-60, 1],
            [60, 1],
          ])
        ),
        trimElement(
          way(82, { highway: 'residential', name: 'Pine Street' }, [
            [-60, 30],
            [60, 30],
          ])
        ),
        node(83, { highway: 'crossing' }, [0, 0]),
      ],
      center: CENTER,
      radiusM: 250,
    });
    const names = featureNames(plan.features);
    expect(names).toContain('The Tunnel');
    expect(names.filter((n) => / near The Tunnel/.test(n))).toEqual([]);
    expect(names.some((n) => /^Crossing near Pine Street/.test(n))).toBe(true);
  });

  it("clips a line at the map's edge and drops what lies beyond", () => {
    const { plan } = DRAFT();
    const edge = byId(plan, 'osm-way-10');
    expect(edge.on).toBe(false);
    for (const [x] of edge.points) expect(x).toBeLessThanOrEqual(480);
    close(edge.points[0][0], X(200));
    close(edge.points[edge.points.length - 1][0], 480);
    close(edge.points[0][1], Y(-100));
  });

  it("leaves out a building of which the map's edge keeps a strip too thin to print", () => {
    const wide = 240 / K;
    // Its wall leans, so what is left narrows from `inMm` to nothing.
    const reaching = (id, inMm) =>
      way(id, { building: 'yes', name: `Building ${id}` }, [
        [wide - inMm / K, 0],
        [wide + 30, 0],
        [wide + 30, 60],
        [wide, 60],
        [wide - inMm / K, 0],
      ]);
    const { plan } = draftPlan({
      elements: [...ELEMENTS, reaching(91, 1.2), reaching(92, 6)],
      center: CENTER,
      radiusM: 250,
    });
    const ids = plan.features.map((f) => f.id);
    expect(ids).toContain('osm-way-92');
    expect(ids).not.toContain('osm-way-91');
  });

  it('enters every shop and bench, off unless ticked, a named amenity as an on landmark with its kind, and nothing it cannot read', () => {
    const { plan } = DRAFT();
    // In the data and off, so a detail level can turn the group on.
    expect(byId(plan, 'osm-node-8').on).toBe(false);
    expect([
      byId(plan, 'osm-node-13').class,
      byId(plan, 'osm-node-13').on,
    ]).toEqual(['furniture', false]);
    const cafe = byId(plan, 'osm-node-14');
    expect([cafe.class, cafe.kind, cafe.on, cafe.name, cafe.what]).toEqual([
      'landmark',
      'point',
      true,
      'Bean',
      'Cafe',
    ]);
    expect([
      byId(plan, 'osm-node-15').what,
      byId(plan, 'osm-node-15').on,
    ]).toEqual(['Bike parking', false]);
    expect(byId(plan, 'osm-way-18')).toBeUndefined();
    expect(byId(plan, 'osm-node-20')).toBeUndefined();
    const { plan: ticked } = draftPlan({
      elements: ELEMENTS,
      center: CENTER,
      radiusM: 250,
      landmarks: ['shop', 'bench'],
      size: { w: 480, h: 360 },
    });
    const shop = byId(ticked, 'osm-node-8');
    expect([shop.class, shop.on, shop.name, shop.what]).toEqual([
      'landmark',
      true,
      'Corner Bakery',
      'Bakery',
    ]);
    const bench = byId(ticked, 'osm-node-13');
    expect([bench.class, bench.on, bench.what]).toEqual([
      'furniture',
      true,
      'Bench',
    ]);
  });

  it('keeps a named piece of street furniture off in its own class, an unnamed shop off, a named one on', () => {
    const marks = [
      node(30, { amenity: 'vending_machine', name: 'Tickets' }, [10, 10]),
      node(31, { shop: 'bakery' }, [20, 10]),
      node(32, { shop: 'books', name: 'Pages' }, [30, 10]),
      node(33, { amenity: 'toilets' }, [40, 10]),
    ];
    const draft = (landmarks) =>
      draftPlan({
        elements: marks,
        center: CENTER,
        radiusM: 250,
        landmarks,
        size: { w: 480, h: 360 },
      }).plan;
    const plain = draft([]);
    const vending = byId(plain, 'osm-node-30');
    expect([vending.class, vending.on, vending.what]).toEqual([
      'furniture',
      false,
      'Vending machine',
    ]);
    expect(byId(plain, 'osm-node-31').on).toBe(false);
    const toilets = byId(plain, 'osm-node-33');
    expect([toilets.class, toilets.on, toilets.what]).toEqual([
      'landmark',
      false,
      'Toilets',
    ]);
    const shops = draft(['shop']);
    expect(byId(shops, 'osm-node-31').on).toBe(false);
    expect(byId(shops, 'osm-node-32').on).toBe(true);
    // The toilets are a public place a traveler uses; the shops are not.
    expect(
      ['31', '32', '33'].map((id) =>
        Boolean(byId(shops, `osm-node-${id}`).public)
      )
    ).toEqual([false, false, true]);
  });

  it('keeps the ref of a stop and starts a stop position off where its platform stands within 30 m', () => {
    const marks = [
      node(
        40,
        {
          highway: 'bus_stop',
          public_transport: 'platform',
          name: 'Pine & 3rd',
          ref: '29247',
        },
        [0, 20]
      ),
      node(
        41,
        {
          public_transport: 'stop_position',
          bus: 'yes',
          name: 'Pine & 3rd',
          ref: '29247',
        },
        [6, 24]
      ),
      node(
        42,
        {
          public_transport: 'stop_position',
          bus: 'yes',
          name: 'Pine & 9th',
          ref: '29300',
        },
        [150, 24]
      ),
    ];
    const { plan } = draftPlan({
      elements: marks,
      center: CENTER,
      radiusM: 250,
      landmarks: ['transit-stop'],
      size: { w: 480, h: 360 },
    });
    const platform = byId(plan, 'osm-node-40');
    expect([platform.on, platform.what, platform.ref]).toEqual([
      true,
      'Bus stop',
      '29247',
    ]);
    expect(byId(plan, 'osm-node-41').on).toBe(false);
    expect(byId(plan, 'osm-node-42').on).toBe(true);
  });

  it('keeps one of the stops and stations of one name whose symbols would stand closer than the gap, and drops a number two of them disagree on', () => {
    const marks = [
      node(
        60,
        { railway: 'station', public_transport: 'station', name: 'Symphony' },
        [0, -40]
      ),
      node(
        61,
        { railway: 'platform', public_transport: 'platform', name: 'Symphony' },
        [3, -40]
      ),
      node(
        62,
        { railway: 'platform', public_transport: 'platform', name: 'Symphony' },
        [100, -40]
      ),
      node(
        63,
        {
          highway: 'bus_stop',
          public_transport: 'platform',
          name: 'Pine & 3rd',
          ref: '100',
        },
        [0, -80]
      ),
      node(
        64,
        {
          highway: 'bus_stop',
          public_transport: 'platform',
          name: 'Pine & 3rd',
          ref: '101',
        },
        [1, -80]
      ),
      node(
        65,
        {
          highway: 'bus_stop',
          public_transport: 'platform',
          name: 'Pine & 4th',
        },
        [2, -42]
      ),
      node(
        66,
        {
          public_transport: 'stop_position',
          bus: 'yes',
          name: 'Pine & 5th',
          ref: '300',
        },
        [0, -140]
      ),
      node(
        67,
        {
          highway: 'bus_stop',
          public_transport: 'platform',
          name: 'Pine & 5th',
          ref: '300',
        },
        [0.5, -140]
      ),
    ];
    const draft = (landmarks) =>
      draftPlan({
        elements: marks,
        center: CENTER,
        radiusM: 250,
        landmarks,
        size: { w: 480, h: 360 },
      }).plan;
    const plan = draft(['transit-stop']);
    const state = (id, from = plan) => {
      const f = byId(from, `osm-node-${id}`);
      return [f.on, Boolean(f.duplicate), f.ref ?? null];
    };
    expect(state(60)).toEqual([true, false, null]);
    expect(state(61)).toEqual([false, true, null]);
    expect(state(62)).toEqual([true, false, null]);
    expect(state(63)).toEqual([true, false, null]);
    expect(state(64)).toEqual([false, true, '101']);
    expect(state(65)).toEqual([true, false, null]);
    // A stop position at its platform is a duplicate, and the platform is
    // the one kept even when every stop starts off.
    expect(state(66)).toEqual([false, true, '300']);
    expect(state(67)).toEqual([true, false, '300']);
    const off = draft([]);
    expect(state(66, off)).toEqual([false, true, '300']);
    expect(state(67, off)).toEqual([false, false, '300']);
    const names = featureNames(plan.features);
    const nameOf = (id) =>
      names[plan.features.findIndex((f) => f.id === `osm-node-${id}`)];
    expect(nameOf(60)).toBe('Train station: Symphony');
    expect(nameOf(63)).toBe('Bus stop: Pine & 3rd');
  });

  it("starts the address's own entrance on at every scale where entrances are ticked, and no other", () => {
    const marks = [
      node(50, { entrance: 'main' }, [8, 12]),
      node(51, { entrance: 'yes' }, [20, 25]),
      node(52, { entrance: 'yes' }, [60, 0]),
    ];
    const at = (key, landmarks = ['entrance']) =>
      draftPlan({
        elements: marks,
        center: CENTER,
        scale: { ratio: scaleChoice(key).ratio, rules: scaleChoice(key).rules },
        landmarks,
        size: { w: 480, h: 360 },
      }).plan;
    const on = (plan, id) => plan.features.find((f) => f.id === id)?.on;
    expect(
      ['50', '51', '52'].map((id) => on(at('blocks'), `osm-node-${id}`))
    ).toEqual([true, false, false]);
    expect(
      ['50', '51', '52'].map((id) => on(at('neighborhood'), `osm-node-${id}`))
    ).toEqual([true, false, false]);
    expect(on(at('blocks', []), 'osm-node-50')).toBe(false);
  });

  it('marks a building tagged as a public place public, as it marks such a point, and no other building', () => {
    const square = (e) => [
      [e, 0],
      [e + 20, 0],
      [e + 20, 20],
      [e, 20],
      [e, 0],
    ];
    const plan = draftPlan({
      elements: [
        way(
          80,
          { building: 'yes', amenity: 'library', name: 'Library' },
          square(0)
        ),
        way(81, { building: 'hotel', name: 'Hotel' }, square(40)),
        way(82, { building: 'yes', shop: 'books', name: 'Books' }, square(80)),
      ],
      center: CENTER,
      radiusM: 250,
      landmarks: [],
      size: { w: 480, h: 360 },
    }).plan;
    expect(
      ['80', '81', '82'].map((id) =>
        Boolean(byId(plan, `osm-way-${id}`).public)
      )
    ).toEqual([true, false, false]);
  });

  it("measures the reach from the outline of a building the address stands in, so a large building's sidewalks and door start on", () => {
    // A library 100 x 80 m about the address, a sidewalk 10 m past its south
    // wall (50 m from the address), its door on that wall (40 m) and one on
    // its east wall (50 m), and another building's door further east.
    const marks = [
      way(70, { building: 'yes', name: 'Central Library' }, [
        [-50, -40],
        [50, -40],
        [50, 40],
        [-50, 40],
        [-50, -40],
      ]),
      way(71, { highway: 'footway', footway: 'sidewalk' }, [
        [-60, -50],
        [60, -50],
      ]),
      way(72, { highway: 'footway', footway: 'sidewalk' }, [
        [-60, -120],
        [60, -120],
      ]),
      node(73, { entrance: 'main' }, [0, -40]),
      node(74, { entrance: 'yes' }, [50, 0]),
      node(75, { entrance: 'yes' }, [140, 0]),
    ];
    const draft = (place) =>
      draftPlan({
        elements: marks,
        center: CENTER,
        radiusM: 250,
        landmarks: ['entrance'],
        size: { w: 480, h: 360 },
        place,
      }).plan;
    const state = (plan, id) => {
      const f = byId(plan, id);
      return [Boolean(f.on), Boolean(f.address)];
    };
    const library = draft({ name: 'Central Library, Seattle', ...CENTER });
    expect(state(library, 'osm-way-71')).toEqual([true, false]);
    expect(state(library, 'osm-way-72')).toEqual([false, false]);
    expect(state(library, 'osm-node-73')).toEqual([true, true]);
    expect(byId(library, 'osm-node-74').address).toBeFalsy();
    expect(byId(library, 'osm-node-75').address).toBeFalsy();
    // With no address (a route's base) the reach stays at the point.
    const base = draft(null);
    expect(state(base, 'osm-way-71')).toEqual([false, false]);
    expect(byId(base, 'osm-node-73').address).toBeFalsy();
  });

  it('stands the address at its own point when the frame is moved apart from it, and starts on what is near the address, not the middle', () => {
    // The frame's middle 60 m east and 40 m north of the address.
    const middle = {
      lat: CENTER.lat + 40 / M_PER_DEG_LAT,
      lon: CENTER.lon + 60 / M_PER_DEG_LON,
    };
    const centered = DRAFT().plan;
    const { plan } = draftPlan({
      elements: ELEMENTS,
      center: middle,
      radiusM: 250,
      landmarks: ['entrance', 'transit-stop'],
      size: { w: 480, h: 360 },
      place: { name: 'Pine Street Station, Seattle, Washington', ...CENTER },
    });
    const at = (id) => byId(plan, id).at;
    close(at('destination')[0], 240 - 60 * K);
    close(at('destination')[1], 180 + 40 * K);
    expect(at('you-are-here')).toEqual(at('destination'));
    expect(plan.meta.geo.center).toEqual(middle);
    expect([plan.meta.address.lat, plan.meta.address.lon]).toEqual([
      CENTER.lat,
      CENTER.lon,
    ]);
    // What starts on is chosen by its distance from the address: the same
    // things as in the frame centered on it.
    const onIds = (p) =>
      p.features
        .filter((f) => f.on)
        .map((f) => f.id)
        .sort();
    expect(onIds(plan)).toEqual(onIds(centered));
  });

  it('makes the tram a track and the foot path a walkway, both off', () => {
    const { plan } = DRAFT();
    expect(byId(plan, 'osm-way-16').class).toBe('track');
    expect(byId(plan, 'osm-way-16').on).toBe(false);
    expect(byId(plan, 'osm-way-17').class).toBe('walkway');
    expect(byId(plan, 'osm-way-17').on).toBe(false);
  });

  it('marks the address with the destination cone in the middle, named by the place, carries You are here off at the middle for the reader to place, and counts what it drew', () => {
    const { plan, counts } = DRAFT();
    const destination = byId(plan, 'destination');
    expect([
      destination.class,
      destination.kind,
      destination.on,
      destination.at,
      destination.size,
      destination.name,
    ]).toEqual([
      'destination',
      'point',
      true,
      [240, 180],
      4.9,
      'Pine Street Station',
    ]);
    // Off until the person puts it where they stand: the draft cannot know,
    // and an on mark at the middle once read as the address.
    const here = byId(plan, 'you-are-here');
    expect([here.class, here.kind, here.on, here.at, here.name]).toEqual([
      'you-are-here',
      'point',
      false,
      [240, 180],
      'You are here',
    ]);
    expect(plan.meta.address).toEqual({
      name: 'Pine Street Station, Seattle, Washington',
      typed: '',
      lat: CENTER.lat,
      lon: CENTER.lon,
    });
    expect(counts).toEqual({
      walkways: 5,
      crossings: 2,
      buildings: 1,
      landmarks: 7,
      total: 23,
      on: 8,
      leftOut: 0,
    });
    expect(plan.features.filter((f) => f.on).length).toBe(counts.on);
  });

  it('carries the destination off, still named by the typed words, when the map data has no place with the number typed', () => {
    const { plan, counts } = draftPlan({
      elements: ELEMENTS,
      center: CENTER,
      radiusM: 250,
      landmarks: ['entrance', 'transit-stop'],
      size: { w: 480, h: 360 },
      place: {
        name: 'Pine Street, Seattle, Washington',
        query: '1701 Pine St, Seattle',
        missingNumber: '1701',
        ...CENTER,
      },
    });
    const destination = byId(plan, 'destination');
    expect([destination.on, destination.at, destination.name]).toEqual([
      false,
      [240, 180],
      '1701 Pine St',
    ]);
    expect(plan.features.filter((f) => f.on).length).toBe(counts.on);
  });

  it('drops a line under 3 mm and an area under 10 square millimeters', () => {
    const tiny = [
      way(30, { highway: 'footway' }, [
        [0, 0],
        [2, 0],
      ]),
      way(31, { building: 'yes' }, [
        [10, 10],
        [12, 10],
        [12, 12],
        [10, 12],
        [10, 10],
      ]),
    ];
    const { plan } = draftPlan({
      elements: tiny,
      center: CENTER,
      radiusM: 250,
      size: { w: 480, h: 360 },
    });
    expect(plan.features.map((f) => f.id)).toEqual([
      'destination',
      'you-are-here',
    ]);
  });

  it('titles a place by its name, and a place known only by its house number by the number and its street', () => {
    expect(
      placeTitle(
        'Seattle Central Library, 1000, 4th Avenue, Central Business District, Seattle'
      )
    ).toBe('Seattle Central Library');
    expect(
      placeTitle(
        '1000, 4th Avenue, Central Business District, First Hill, Seattle, King County, Washington, 98104, United States'
      )
    ).toBe('1000 4th Avenue');
    expect(placeTitle('12B, Pike Street, Seattle')).toBe('12B Pike Street');
    expect(placeTitle('1000')).toBe('1000');
    expect(placeTitle('')).toBe('');
    expect(placeTitle(undefined)).toBe('');
    const { plan } = draftPlan({
      elements: ELEMENTS,
      center: CENTER,
      radiusM: 100,
      place: {
        name: '1000, 4th Avenue, Central Business District, Seattle',
      },
    });
    expect(plan.meta.title).toBe('1000 4th Avenue');
  });

  it("names the destination by what was typed, up to its first comma, else by the geocoder's house number and street, else by the place's name", () => {
    const uw =
      'Center on Human Development and Disability South, 3600, Ferry Place Northeast, University District, Seattle, King County, Washington, 98195, United States';
    expect(
      addressName({ name: uw, query: '3600 Ferry Pl NE, Seattle, WA 98195' })
    ).toBe('3600 Ferry Pl NE');
    expect(addressName({ name: uw })).toBe('3600 Ferry Place Northeast');
    expect(
      addressName({
        name: '3600, Ferry Place Northeast, University District, Seattle, King County, Washington, 98195, United States',
      })
    ).toBe('3600 Ferry Place Northeast');
    expect(
      addressName({ name: 'Plaza Cafe, University of Washington, Seattle' })
    ).toBe('Plaza Cafe');
    expect(addressName({ name: '' })).toBe('Destination');
    expect(addressName(null)).toBe('Destination');
    const { plan } = draftPlan({
      elements: ELEMENTS,
      center: CENTER,
      radiusM: 250,
      size: { w: 480, h: 360 },
      place: { name: uw, query: '3600 Ferry Pl NE', ...CENTER },
    });
    expect(byId(plan, 'destination').name).toBe('3600 Ferry Pl NE');
    expect(plan.meta.address.typed).toBe('3600 Ferry Pl NE');
  });
});

describe('a draft at a named scale', () => {
  // A residential street (6 m) and a primary road (10 m) east to west, a
  // sidewalk beside the address, a marked and an unmarked crossing.
  const STREETS = [
    way(10, { highway: 'residential', name: 'Lane' }, [
      [-200, 40],
      [200, 40],
    ]),
    way(11, { highway: 'primary', name: 'Avenue' }, [
      [-200, -60],
      [200, -60],
    ]),
    way(12, { highway: 'footway', footway: 'sidewalk', name: 'Walk' }, [
      [-60, 10],
      [60, 10],
    ]),
    way(13, { highway: 'footway', footway: 'crossing', crossing: 'marked' }, [
      [0, 10],
      [0, 34],
    ]),
    way(14, { highway: 'footway', footway: 'crossing', crossing: 'unmarked' }, [
      [60, 10],
      [60, 34],
    ]),
  ];
  const draftAt = (key, ratio) =>
    draftPlan({
      elements: STREETS,
      center: CENTER,
      scale: {
        ratio: ratio ?? scaleChoice(key).ratio,
        rules: scaleChoice(key)?.rules ?? nearestRule(ratio),
      },
      landmarks: [],
      size: { w: 480, h: 360 },
    }).plan;
  const byId = (plan, prefix) =>
    plan.features.filter(
      (f) => f.id === prefix || f.id.startsWith(`${prefix}-`)
    );

  it('takes its millimeters per meter from the ratio: 1 at 1:1000, 0.25 at 1:4000', () => {
    expect(draftAt('block').meta.geo.mmPerM).toBe(1);
    expect(draftAt('neighborhood').meta.geo.mmPerM).toBe(0.25);
    expect(draftAt('building').meta.geo.mmPerM).toBe(2);
    // The sidewalk 10 m north of the address, 60 m each way: 120 mm long at 1:1000.
    const walk = byId(draftAt('block'), 'osm-way-12')[0];
    expect(walk.points[0][0]).toBeCloseTo(240 - 60, 1);
    expect(walk.points[walk.points.length - 1][0]).toBeCloseTo(240 + 60, 1);
  });

  it('draws every street as an off pair of curb lines near a block, and as one line, on, over a neighborhood', () => {
    const block = draftAt('block');
    expect(byId(block, 'osm-way-10').map((f) => f.id)).toEqual([
      'osm-way-10-left',
      'osm-way-10-right',
    ]);
    expect(byId(block, 'osm-way-10').every((f) => !f.on)).toBe(true);
    const hood = draftAt('neighborhood');
    const lane = byId(hood, 'osm-way-10');
    expect(lane.map((f) => [f.id, f.class, f.on])).toEqual([
      ['osm-way-10', 'curb', true],
    ]);
    // Side paths and crossings leave: no sidewalk, no crossing.
    expect(byId(hood, 'osm-way-12')).toEqual([]);
    expect(hood.features.filter((f) => f.class === 'crossing')).toEqual([]);
    expect(hood.features.filter((f) => f.class === 'walkway' && f.on)).toEqual(
      []
    );
  });

  it('marks as the way, over a neighborhood, a street passing within 30 m of the address and no farther one', () => {
    const hood = draftPlan({
      elements: [
        way(20, { highway: 'residential', name: 'Beside' }, [
          [-400, 20],
          [400, 20],
        ]),
        way(21, { highway: 'residential', name: 'Across town' }, [
          [-400, 300],
          [400, 300],
        ]),
      ],
      center: CENTER,
      scale: { ratio: 4000, rules: scaleChoice('neighborhood').rules },
      landmarks: [],
      size: { w: 480, h: 360 },
    }).plan;
    const marks = (id) =>
      byId(hood, `osm-way-${id}`).map((f) => [f.street, !!f.way, f.on]);
    expect(marks(20)).toEqual([[true, true, true]]);
    expect(marks(21)).toEqual([[true, false, true]]);
  });

  it('draws a street as one line over a few blocks where its curbs would fall 3 mm apart or closer', () => {
    const blocks = draftAt('blocks');
    // 6 m at 1:2000 is 3 mm: one line; 10 m is 5 mm: a pair.
    expect(byId(blocks, 'osm-way-10').map((f) => f.id)).toEqual(['osm-way-10']);
    expect(byId(blocks, 'osm-way-11').map((f) => f.id)).toEqual([
      'osm-way-11-left',
      'osm-way-11-right',
    ]);
  });

  it('keeps a crossing marking near a building: an unmarked crossing dashed, a marked one in its ticks; one style at a block', () => {
    const near = draftAt('building');
    expect(byId(near, 'osm-way-13')[0].style).toBeUndefined();
    expect(byId(near, 'osm-way-14')[0].style).toBe('dashed');
    const block = draftAt('block');
    expect(byId(block, 'osm-way-14')[0].style).toBeUndefined();
  });

  it('starts the ticked landmarks on only where their symbols fit: every one near a block, transit stops over a few blocks, none over a neighborhood', () => {
    const marks = [
      ...STREETS,
      // Beyond NEAR_M, so not the address's own entrance.
      node(20, { entrance: 'main', name: 'Door' }, [40, 20]),
      node(
        21,
        { highway: 'bus_stop', public_transport: 'platform', name: 'Stop' },
        [-30, 20]
      ),
    ];
    const at = (key) =>
      draftPlan({
        elements: marks,
        center: CENTER,
        scale: { ratio: scaleChoice(key).ratio, rules: scaleChoice(key).rules },
        landmarks: ['entrance', 'transit-stop'],
        size: { w: 480, h: 360 },
      }).plan;
    const on = (plan, id) => plan.features.find((f) => f.id === id)?.on;
    expect([
      on(at('block'), 'osm-node-20'),
      on(at('block'), 'osm-node-21'),
    ]).toEqual([true, true]);
    expect([
      on(at('blocks'), 'osm-node-20'),
      on(at('blocks'), 'osm-node-21'),
    ]).toEqual([false, true]);
    expect([
      on(at('neighborhood'), 'osm-node-20'),
      on(at('neighborhood'), 'osm-node-21'),
    ]).toEqual([false, false]);
  });

  it('draws a custom ratio by the rules of the nearest named choice', () => {
    const custom = draftAt('custom', 3500);
    expect(custom.meta.geo.mmPerM).toBeCloseTo(1000 / 3500, 6);
    expect(byId(custom, 'osm-way-10').map((f) => f.id)).toEqual(['osm-way-10']);
  });
});

describe('a draft within the editor', () => {
  it('keeps every feature on and the off ones nearest the address, up to what the editor lists, and counts the rest', () => {
    // 1200 off sidewalks spiraling outward, all on the plate, and one on
    // sidewalk by the address.
    const elements = [];
    for (let i = 0; i < 1200; i += 1) {
      const r = 40 + i * 0.1;
      const a = (i * 137.5 * Math.PI) / 180;
      const e = r * Math.cos(a);
      const n = r * Math.sin(a);
      elements.push(
        way(1000 + i, { highway: 'footway', footway: 'sidewalk' }, [
          [e, n],
          [e + 6, n],
        ])
      );
    }
    elements.push(
      way(9, { highway: 'footway', footway: 'sidewalk' }, [
        [-10, 5],
        [10, 5],
      ])
    );
    const { plan, counts } = draftPlan({
      elements,
      center: CENTER,
      scale: { ratio: 1000, rules: scaleChoice('block').rules },
      landmarks: [],
      size: { w: 480, h: 360 },
    });
    expect(plan.features.length).toBe(DRAFT_LIMIT);
    expect(counts.total).toBe(DRAFT_LIMIT);
    // The destination and You are here take two of the seats.
    expect(counts.leftOut).toBe(1201 + 2 - DRAFT_LIMIT);
    // The on sidewalk near the address stays; the kept off ones are the nearest.
    expect(plan.features.find((f) => f.id === 'osm-way-9').on).toBe(true);
    const kept = new Set(plan.features.map((f) => f.id));
    expect(kept.has('osm-way-1000')).toBe(true);
    expect(kept.has('osm-way-2199')).toBe(false);
  });

  it('lists no more than the editor works with', () => {
    expect(DRAFT_LIMIT).toBeLessThanOrEqual(SHAPE_LIST_CAP);
  });
});

describe('the pedestrian base near a building', () => {
  // A sidewalk 10 m north of the address, split where three crossings
  // leave it: a zebra, one with no markings, one painted in lines. Curb
  // nodes stand on the crossings as OpenStreetMap maps them; a traffic
  // island continues the unmarked crossing.
  const BASE = [
    way(20, { highway: 'footway', footway: 'sidewalk' }, [
      [-60, 10],
      [-40, 10],
    ]),
    way(21, { highway: 'footway', footway: 'sidewalk' }, [
      [-40, 10],
      [0, 10],
    ]),
    way(22, { highway: 'footway', footway: 'sidewalk' }, [
      [0, 10],
      [40, 10],
    ]),
    way(23, { highway: 'footway', footway: 'sidewalk' }, [
      [40, 10],
      [60, 10],
    ]),
    way(
      24,
      {
        highway: 'footway',
        footway: 'crossing',
        crossing: 'marked',
        'crossing:markings': 'zebra',
      },
      [
        [0, 10],
        [0, 34],
      ]
    ),
    way(
      25,
      {
        highway: 'footway',
        footway: 'crossing',
        crossing: 'uncontrolled',
        'crossing:markings': 'no',
      },
      [
        [40, 10],
        [40, 34],
      ]
    ),
    way(
      26,
      {
        highway: 'footway',
        footway: 'crossing',
        'crossing:markings': 'lines',
      },
      [
        [-40, 10],
        [-40, 34],
      ]
    ),
    way(27, { highway: 'footway', footway: 'traffic_island' }, [
      [40, 34],
      [40, 40],
    ]),
    node(31, { barrier: 'kerb', kerb: 'lowered' }, [0, 12]),
    node(32, { barrier: 'kerb', kerb: 'lowered' }, [0, 32]),
    node(33, { barrier: 'kerb', kerb: 'raised' }, [40, 12]),
    node(34, { barrier: 'kerb', kerb: 'lowered' }, [-40, 12]),
    // 2.5 m from the one before: 5 mm apart at 1:500, too close to read.
    node(35, { barrier: 'kerb', kerb: 'lowered' }, [-40, 14.5]),
    node(36, { barrier: 'kerb', kerb: 'flush' }, [-40, 30]),
    // On no line the draft shows.
    node(37, { barrier: 'kerb', kerb: 'lowered' }, [100, 60]),
    // On the sidewalk, at a driveway.
    node(38, { barrier: 'kerb', kerb: 'lowered' }, [20, 10]),
  ];
  const draftAt = (key) =>
    draftPlan({
      elements: BASE,
      center: CENTER,
      scale: { ratio: scaleChoice(key).ratio, rules: scaleChoice(key).rules },
      landmarks: [],
      size: { w: 480, h: 360 },
    });
  const one = (plan, id) => plan.features.find((f) => f.id === id);
  const at2 = (e, n) => [240 + e * 2, 180 - n * 2];

  it('draws curb ramps and raised curbs as symbols at their nodes, on where they stand on a sidewalk or crossing the draft shows and do not crowd', () => {
    const { plan, counts } = draftAt('building');
    const curbs = plan.features
      .filter((f) => f.class === 'curb-ramp' || f.class === 'raised-curb')
      .map((f) => [f.id, f.class, f.kind, f.on]);
    expect(curbs).toEqual([
      ['osm-node-31', 'curb-ramp', 'point', true],
      ['osm-node-32', 'curb-ramp', 'point', true],
      ['osm-node-33', 'raised-curb', 'point', true],
      ['osm-node-34', 'curb-ramp', 'point', true],
      ['osm-node-35', 'curb-ramp', 'point', false],
      ['osm-node-36', 'curb-ramp', 'point', true],
      ['osm-node-37', 'curb-ramp', 'point', false],
      ['osm-node-38', 'curb-ramp', 'point', true],
    ]);
    expect(one(plan, 'osm-node-31').at).toEqual(at2(0, 12));
    expect(one(plan, 'osm-node-33').at).toEqual(at2(40, 12));
    // A flush curb leaves no edge for a cane, as a ramp does: drawn as one.
    expect(one(plan, 'osm-node-36').at).toEqual(at2(-40, 30));
    // Curbs are not counted as landmarks.
    expect(counts.landmarks).toBe(0);
    expect(validatePlan(plan).ok).toBe(true);
    // The draft starts with no symbols too close to read.
    const { warnings } = buildLevelRings(plan);
    expect(warnings.filter((w) => w.code === 'too-close')).toEqual([]);
  });

  it("spaces the curb symbols for the set's size: 14 mm from the next is room at 10 mm, not at 13 mm", () => {
    const options = {
      elements: [
        ...BASE,
        node(39, { barrier: 'kerb', kerb: 'lowered' }, [-40, 23]),
      ],
      center: CENTER,
      scale: {
        ratio: scaleChoice('building').ratio,
        rules: scaleChoice('building').rules,
      },
      landmarks: [],
      size: { w: 480, h: 360 },
    };
    expect(one(draftPlan(options).plan, 'osm-node-39').on).toBe(true);
    expect(
      one(draftPlan({ ...options, symbolSizeMm: 13 }).plan, 'osm-node-39').on
    ).toBe(false);
  });

  it('draws a crossing in its markings: zebra and lines in ticks, none dashed; a traffic island as its own line, on with its crossing', () => {
    const { plan } = draftAt('building');
    expect(one(plan, 'osm-way-24').style).toBeUndefined();
    expect(one(plan, 'osm-way-26').style).toBeUndefined();
    expect(one(plan, 'osm-way-25').style).toBe('dashed');
    expect(one(plan, 'osm-way-25').on).toBe(true);
    const island = one(plan, 'osm-way-27');
    expect([island.class, island.kind, island.on]).toEqual([
      'traffic-island',
      'line',
      true,
    ]);
  });

  it('leaves the curbs out from a block up, and keeps the island', () => {
    const { plan } = draftAt('block');
    expect(
      plan.features.filter(
        (f) => f.class === 'curb-ramp' || f.class === 'raised-curb'
      )
    ).toEqual([]);
    expect(one(plan, 'osm-way-27').class).toBe('traffic-island');
    expect(one(plan, 'osm-way-25').style).toBeUndefined();
  });

  it('reads the real tiles around the Gates Center at 1:500: curb ramps where the lowered curbs stand, a zebra in ticks; none at 1:1000', async () => {
    const tile = (x) =>
      readFileSync(`tests/fixtures/tactile-map/sourdough-15-${x}-11437.mvt`);
    const TILE = { 5251: tile(5251), 5252: tile(5252) };
    const fetch = vi.fn(async (url) => {
      const x = Object.keys(TILE).find(
        (k) =>
          url ===
          TILE_URL.replace('{z}', 15).replace('{x}', k).replace('{y}', 11437)
      );
      const bytes = x ? TILE[x] : new Uint8Array(0);
      return {
        ok: true,
        status: x ? 200 : 204,
        arrayBuffer: async () =>
          bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength
          ),
      };
    });
    const GATES = { lat: 47.652873, lon: -122.3044814 };
    const { elements } = await pullTiles({
      box: { south: 47.651, west: -122.308, north: 47.657, east: -122.295 },
      fetch,
    });
    const draft = (key) =>
      draftPlan({
        elements,
        center: GATES,
        scale: {
          ratio: scaleChoice(key).ratio,
          rules: scaleChoice(key).rules,
        },
        landmarks: ['entrance', 'transit-stop', 'crossing'],
        size: { w: 480, h: 360 },
      }).plan;
    const near = draft('building');
    const ramps = near.features.filter((f) => f.class === 'curb-ramp');
    expect(ramps.length).toBeGreaterThan(0);
    expect(ramps.some((f) => f.on)).toBe(true);
    const lowered = elements.filter(
      (e) => e.type === 'node' && e.tags.kerb === 'lowered'
    );
    for (const f of ramps) {
      const id = Number(f.id.replace('osm-node-', ''));
      const el = lowered.find((e) => e.id === id);
      expect(el).toBeTruthy();
      const [x, y] = toMm(projectLatLon(el.lat, el.lon, GATES), near.size, 2);
      expect(f.at[0]).toBeCloseTo(x, 2);
      expect(f.at[1]).toBeCloseTo(y, 2);
    }
    const zebra = elements.find(
      (e) =>
        e.type === 'way' &&
        /^zebra/.test(e.tags['crossing:markings'] || '') &&
        near.features.some((f) => f.id === `osm-way-${e.id}`)
    );
    expect(zebra).toBeTruthy();
    const drawn = near.features.find((f) => f.id === `osm-way-${zebra.id}`);
    expect([drawn.class, drawn.style]).toEqual(['crossing', undefined]);
    const block = draft('block');
    expect(
      block.features.filter(
        (f) => f.class === 'curb-ramp' || f.class === 'raised-curb'
      )
    ).toEqual([]);
  });
});

describe('the place map at 3600 Ferry Pl NE, read from the real tiles', () => {
  // Real tiles over the address (zoom 15, x 5250 and 5251, y 11438, fetched
  // 2026-11-02; map data from OpenStreetMap contributors, ODbL).
  const FERRY = { lat: 47.6481285, lon: -122.3086726 };
  const tiles = (x) =>
    readFileSync(`tests/fixtures/tactile-map/sourdough-15-${x}-11438.mvt`);
  const TILE = { 5250: tiles(5250), 5251: tiles(5251) };
  const fetch = async (url) => {
    const x = Object.keys(TILE).find(
      (k) =>
        url ===
        TILE_URL.replace('{z}', 15).replace('{x}', k).replace('{y}', 11438)
    );
    const bytes = x ? TILE[x] : new Uint8Array(0);
    return {
      ok: true,
      status: x ? 200 : 204,
      arrayBuffer: async () =>
        bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength
        ),
    };
  };
  const SIZE = { w: 480, h: 360 };
  const draft = async (landmarks) => {
    const choice = scaleChoice('block');
    const { elements } = await pullTiles({
      box: groundBox(FERRY, choice.ratio, SIZE),
      fetch,
    });
    return draftPlan({
      elements,
      center: FERRY,
      scale: { ratio: choice.ratio, rules: choice.rules },
      landmarks,
      size: SIZE,
      place: { name: 'Center on Human Development and Disability South' },
    }).plan;
  };
  const named = (plan) => {
    const names = featureNames(plan.features);
    return plan.features.map((f, i) => ({ ...f, said: names[i] }));
  };

  it('starts the named places on with their kind and leaves the benches out at the first ticks', async () => {
    const plan = named(await draft(['entrance', 'transit-stop']));
    const cafe = plan.find((f) => f.name === 'Plaza Cafe');
    expect([cafe.class, cafe.on, cafe.said]).toEqual([
      'landmark',
      true,
      'Restaurant: Plaza Cafe',
    ]);
    expect(plan.filter((f) => f.what === 'Bench' && f.on)).toEqual([]);
    const landmarks = plan.filter((f) => f.class === 'landmark' && f.on);
    expect(landmarks.length).toBeGreaterThan(0);
    for (const f of landmarks) {
      expect(f.name).toBeTruthy();
      expect(f.what).toBeTruthy();
      expect(f.said).not.toMatch(/^Landmark/);
    }
    const stops = plan.filter((f) => f.class === 'transit-stop' && f.on);
    expect(new Set(stops.map((f) => f.said)).size).toBe(stops.length);
    for (const f of stops) expect(f.said).toMatch(/^Bus stop \d+: /);
  });

  it("says the owner's six benches at one spot as benches in one warning", async () => {
    const plan = await draft([
      'entrance',
      'transit-stop',
      'crossing',
      'stairs',
      'shop',
      'bench',
    ]);
    const benches = plan.features.filter((f) => f.what === 'Bench');
    expect(benches.length).toBeGreaterThan(0);
    for (const f of benches)
      expect([f.class, f.on]).toEqual(['furniture', true]);
    const { warnings } = buildLevelRings(plan);
    const close = warnings.filter((w) => w.code === 'too-close');
    const ids = new Set(benches.map((f) => f.id));
    const mentions = new Map();
    for (const w of close) {
      for (const id of w.featureIds) {
        if (ids.has(id)) mentions.set(id, (mentions.get(id) || 0) + 1);
      }
    }
    expect(Math.max(...mentions.values())).toBe(1);
    const grouped = close.filter((w) =>
      /^\d+ benches within 3 mm of one another near .+\. Keep one and turn the others off\.$/.test(
        w.text
      )
    );
    expect(grouped).toHaveLength(1);
  });
});
