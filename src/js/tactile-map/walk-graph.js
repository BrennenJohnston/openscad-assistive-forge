/**
 * The walking graph of a map's area, and the shortest walk between two
 * places on it.
 *
 * The ways a person may walk (footways and sidewalks, crossings, pedestrian
 * streets, paths, steps) join wherever they share a point; OpenStreetMap
 * ways that meet share a node, and a node's latitude and longitude are the
 * same in both, so points join on their coordinates (no node ids are kept).
 * Streets carry a walk only where no footway does: they cost three times
 * their length. Steps are allowed and marked unless a walk avoids them. A
 * place inside a building starts or ends at that building's doors. A place
 * whose nearest point lies on a piece that joins nothing starts instead on
 * the network that joins both places, within NEAR_M of it.
 *
 * No DOM here: the panel imports this file lazily.
 *
 * @license GPL-3.0-or-later
 */
import { isBuried, projectLatLon } from './osm-geometry.js';
import { NEAR_M } from './plan-from-osm.js';

/** Ways a person walks. */
const WALK = new Set([
  'footway',
  'pedestrian',
  'steps',
  'living_street',
  'corridor',
  'path',
]);
/** Streets: a fallback where no footway joins two points. */
const ROADS = new Set([
  'residential',
  'unclassified',
  'service',
  'tertiary',
  'secondary',
  'primary',
  'tertiary_link',
  'secondary_link',
  'primary_link',
]);
const CLOSED = new Set(['no', 'private']);
const FOOT_ON_CYCLEWAY = new Set(['yes', 'designated']);

/** What a meter of street costs against a meter of footway. */
export const ROAD_FACTOR = 3;
/** What a flight of steps adds when a walk avoids steps, in meters. */
export const AVOID_STEPS_M = 10000;
/** How far from a building's outline a door may be and still be its door. */
export const DOOR_REACH_M = 3;

/** A point's key: its latitude and longitude to 7 decimals (about 1 cm). */
export const pointKey = (lat, lon) => `${lat.toFixed(7)},${lon.toFixed(7)}`;

const meters = (a, b) => {
  const [e, n] = projectLatLon(b.lat, b.lon, a);
  return Math.hypot(e, n);
};

/** How a way is walked: 1 for a footway, ROAD_FACTOR for a street, 0 never. */
function walkFactor(tags = {}) {
  if (CLOSED.has(tags.access) || CLOSED.has(tags.foot)) return 0;
  const hw = tags.highway;
  if (WALK.has(hw)) return 1;
  if (hw === 'cycleway' && FOOT_ON_CYCLEWAY.has(tags.foot)) return 1;
  if (ROADS.has(hw)) return ROAD_FACTOR;
  return 0;
}

/**
 * The graph of every walkable way in the elements.
 *
 * @param {object[]} elements - trimmed elements (osm-geometry.js)
 * @returns {{ points: Map<string, {lat: number, lon: number}>, edges: Map<string, Array<{to: string, m: number, factor: number, way: number|string, steps: boolean}>>, ways: Map<number|string, object> }}
 */
export function buildWalkGraph(elements = []) {
  const points = new Map();
  const edges = new Map();
  const ways = new Map();
  const link = (from, edge) => {
    if (!edges.has(from)) edges.set(from, []);
    edges.get(from).push(edge);
  };
  for (const el of elements) {
    if (el?.type !== 'way' || !Array.isArray(el.geometry)) continue;
    const tags = el.tags || {};
    const factor = walkFactor(tags);
    if (!factor) continue;
    ways.set(el.id, tags);
    const steps = tags.highway === 'steps';
    for (let i = 1; i < el.geometry.length; i += 1) {
      const a = el.geometry[i - 1];
      const b = el.geometry[i];
      const ka = pointKey(a.lat, a.lon);
      const kb = pointKey(b.lat, b.lon);
      if (ka === kb) continue;
      points.set(ka, { lat: a.lat, lon: a.lon });
      points.set(kb, { lat: b.lat, lon: b.lon });
      const m = meters(a, b);
      link(ka, { to: kb, m, factor, way: el.id, steps });
      link(kb, { to: ka, m, factor, way: el.id, steps });
    }
  }
  return { points, edges, ways };
}

/** A small binary heap of [cost, key], least cost first. */
function createHeap() {
  const items = [];
  return {
    get size() {
      return items.length;
    },
    push(item) {
      items.push(item);
      let i = items.length - 1;
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (items[parent][0] <= items[i][0]) break;
        [items[parent], items[i]] = [items[i], items[parent]];
        i = parent;
      }
    },
    pop() {
      const top = items[0];
      const last = items.pop();
      if (items.length > 0) {
        items[0] = last;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1;
          const r = l + 1;
          let least = i;
          if (l < items.length && items[l][0] < items[least][0]) least = l;
          if (r < items.length && items[r][0] < items[least][0]) least = r;
          if (least === i) break;
          [items[least], items[i]] = [items[i], items[least]];
          i = least;
        }
      }
      return top;
    },
  };
}

/**
 * The shortest walk from any of the starts to any of the goals.
 *
 * @param {ReturnType<typeof buildWalkGraph>} graph
 * @param {string[]} starts - point keys
 * @param {string[]} goals - point keys
 * @param {{avoidSteps?: boolean, penalty?: Map<string, number>}} [options] -
 *   penalty: a piece's cost multiplied, by its two points' keys "a>b"
 * @returns {{ lengthM: number, points: Array<{lat: number, lon: number}>, ways: Array<number|string>, steps: Array<number|string>, crossings: Array<number|string> }|null}
 */
export function shortestWalk(
  graph,
  starts,
  goals,
  { avoidSteps = false, penalty = null } = {}
) {
  const goalSet = new Set(goals.filter((k) => graph.points.has(k)));
  const cost = new Map();
  const prev = new Map();
  const heap = createHeap();
  for (const k of starts) {
    if (!graph.points.has(k)) continue;
    cost.set(k, 0);
    heap.push([0, k]);
  }
  let end = null;
  while (heap.size > 0) {
    const [c, u] = heap.pop();
    if (c > cost.get(u)) continue;
    if (goalSet.has(u)) {
      end = u;
      break;
    }
    for (const edge of graph.edges.get(u) || []) {
      const step =
        edge.m * edge.factor * (penalty?.get(`${u}>${edge.to}`) ?? 1) +
        (avoidSteps && edge.steps ? AVOID_STEPS_M : 0);
      const next = c + step;
      if (next < (cost.get(edge.to) ?? Infinity)) {
        cost.set(edge.to, next);
        prev.set(edge.to, { from: u, edge });
        heap.push([next, edge.to]);
      }
    }
  }
  if (end === null) return null;

  const keys = [end];
  const used = [];
  let lengthM = 0;
  for (let k = end; prev.has(k); k = prev.get(k).from) {
    const { from, edge } = prev.get(k);
    lengthM += edge.m;
    used.push(edge.way);
    keys.push(from);
  }
  keys.reverse();
  used.reverse();
  const ways = used.filter((w, i) => i === 0 || used[i - 1] !== w);
  const unique = (list) => list.filter((w, i) => list.indexOf(w) === i);
  return {
    lengthM,
    points: keys.map((k) => graph.points.get(k)),
    ways,
    steps: unique(ways.filter((w) => graph.ways.get(w)?.highway === 'steps')),
    crossings: unique(
      ways.filter((w) => graph.ways.get(w)?.footway === 'crossing')
    ),
  };
}

/** Is the point inside the closed ring (ray casting on latitude and longitude)? */
function insideRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i];
    const b = ring[j];
    if (
      a.lat > pt.lat !== b.lat > pt.lat &&
      pt.lon < ((b.lon - a.lon) * (pt.lat - a.lat)) / (b.lat - a.lat) + a.lon
    ) {
      inside = !inside;
    }
  }
  return inside;
}

/** The distance from a point to a ring's outline (or any line), in meters. */
function toOutlineM(pt, ring) {
  let best = Infinity;
  for (let i = 1; i < ring.length; i += 1) {
    const [ax, ay] = projectLatLon(ring[i - 1].lat, ring[i - 1].lon, pt);
    const [bx, by] = projectLatLon(ring[i].lat, ring[i].lon, pt);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t =
      len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}

/** The graph's point nearest a place, or null on an empty graph. */
function nearestPoint(graph, pt) {
  let best = null;
  let bestM = Infinity;
  for (const [k, p] of graph.points) {
    const m = meters(pt, p);
    if (m < bestM) {
      bestM = m;
      best = k;
    }
  }
  return best;
}

/**
 * Where a walk may start (role 'start') or end (role 'end') for a place.
 * Inside a building: its doors within DOOR_REACH_M of its outline that lie
 * on the graph; a start leaves by any door but an emergency one; an end
 * arrives by a main door when the building has one, else by any door but an
 * exit or an emergency one. A building with no door on the graph, or a place
 * outside every building: the graph's point nearest it.
 *
 * @param {ReturnType<typeof buildWalkGraph>} graph
 * @param {object[]} elements
 * @param {{lat: number, lon: number}} place
 * @param {'start'|'end'} role
 * @returns {{ keys: string[], building: string|null, buildingId: number|string|null }}
 */
export function placeCandidates(graph, elements, place, role) {
  const building = elements.find(
    (el) =>
      el?.type === 'way' &&
      el.tags?.building &&
      Array.isArray(el.geometry) &&
      el.geometry.length > 3 &&
      insideRing(place, el.geometry)
  );
  if (building) {
    const doors = elements.filter(
      (el) =>
        el?.type === 'node' &&
        el.tags?.entrance &&
        graph.points.has(pointKey(el.lat, el.lon)) &&
        toOutlineM(el, building.geometry) <= DOOR_REACH_M
    );
    let chosen;
    if (role === 'start') {
      chosen = doors.filter((d) => d.tags.entrance !== 'emergency');
    } else {
      const main = doors.filter((d) => d.tags.entrance === 'main');
      chosen = main.length
        ? main
        : doors.filter(
            (d) => d.tags.entrance !== 'exit' && d.tags.entrance !== 'emergency'
          );
    }
    const name = building.tags.name || '';
    if (chosen.length > 0) {
      return {
        keys: chosen.map((d) => pointKey(d.lat, d.lon)),
        building: name,
        buildingId: building.id,
      };
    }
    const near = nearestPoint(graph, place);
    return {
      keys: near ? [near] : [],
      building: name,
      buildingId: building.id,
    };
  }
  const near = nearestPoint(graph, place);
  return { keys: near ? [near] : [], building: null, buildingId: null };
}

/** Each graph point's network: points that any walk joins share a number. */
function networks(graph) {
  const of = new Map();
  let n = 0;
  for (const k of graph.points.keys()) {
    if (of.has(k)) continue;
    of.set(k, n);
    const stack = [k];
    while (stack.length > 0) {
      const u = stack.pop();
      for (const edge of graph.edges.get(u) || []) {
        if (!of.has(edge.to)) {
          of.set(edge.to, n);
          stack.push(edge.to);
        }
      }
    }
    n += 1;
  }
  return of;
}

/**
 * Where a place may start on each network: its own candidates that lie on
 * it (0 m), else the network's point nearest the place within NEAR_M.
 *
 * @returns {Map<number, {keys: string[], m: number}>}
 */
function reachedNetworks(graph, net, place, ownKeys) {
  const out = new Map();
  for (const k of ownKeys) {
    const c = net.get(k);
    if (!out.has(c)) out.set(c, { keys: [], m: 0 });
    out.get(c).keys.push(k);
  }
  for (const [k, p] of graph.points) {
    const c = net.get(k);
    if (out.get(c)?.m === 0) continue;
    const m = meters(place, p);
    if (m <= NEAR_M && m < (out.get(c)?.m ?? Infinity)) {
      out.set(c, { keys: [k], m });
    }
  }
  return out;
}

/**
 * The two places' candidates moved onto the network that joins them both,
 * when their own do not meet: map tiles can carry a plaza as an outline no
 * path touches, and a place inside it then starts on a piece that leads
 * nowhere. Of the networks both places reach, the one nearest them both;
 * null when none does.
 */
function onJoinedNetwork(graph, from, to, start, end) {
  const net = networks(graph);
  const fromNets = reachedNetworks(graph, net, from, start.keys);
  const toNets = reachedNetworks(graph, net, to, end.keys);
  let best = null;
  for (const [c, a] of fromNets) {
    const b = toNets.get(c);
    if (b && (!best || a.m + b.m < best.m)) {
      best = { m: a.m + b.m, from: a.keys, to: b.keys };
    }
  }
  return best;
}

/**
 * The walk between two places in the elements, or null when none joins them.
 *
 * @param {{ elements: object[], from: {lat: number, lon: number}, to: {lat: number, lon: number}, avoidSteps?: boolean }} args
 */
export function walkBetween({ elements = [], from, to, avoidSteps = false }) {
  const graph = buildWalkGraph(elements);
  return firstWalk(graph, elements, from, to, avoidSteps);
}

/** The shortest walk and where it starts and ends, or null. */
function firstWalk(graph, elements, from, to, avoidSteps) {
  let start = placeCandidates(graph, elements, from, 'start');
  let end = placeCandidates(graph, elements, to, 'end');
  let walk = shortestWalk(graph, start.keys, end.keys, { avoidSteps });
  if (!walk) {
    const joined = onJoinedNetwork(graph, from, to, start, end);
    if (joined) {
      start = { ...start, keys: joined.from };
      end = { ...end, keys: joined.to };
      walk = shortestWalk(graph, start.keys, end.keys, { avoidSteps });
    }
  }
  if (!walk) return null;
  return { ...walk, from: start, to: end };
}

/** How many walks a person is offered between two places, at most. */
export const OPTIONS_MAX = 3;
/** How many times a walk's pieces cost more for each search after it. */
export const OPTION_PENALTY = 1.6;
/** How many searches look for another walk. */
export const OPTION_ROUNDS = 6;
/** Another walk shares less than this part of its length with each kept one... */
export const OPTION_SHARE = 0.7;
/** ...and is shorter than this many times the shortest. */
export const OPTION_STRETCH = 1.5;
/** How near a named street a walk's piece runs to count as along it. */
export const ALONG_M = 25;

/**
 * Up to OPTIONS_MAX walks between two places, the shortest first: each
 * search after the first makes the pieces of the walks found dearer, and a
 * walk it finds is kept when it shares less than OPTION_SHARE of its length
 * with every kept walk and is shorter than OPTION_STRETCH times the first.
 * Each walk is named "via" a street, the way a list is read from the top:
 * the first by the street it runs along farthest beyond the others, each
 * after it by the street it runs along farthest beyond the walks above it,
 * no name twice; a walk no street tells apart has none (null).
 *
 * @param {{ elements: object[], from: {lat: number, lon: number}, to: {lat: number, lon: number}, avoidSteps?: boolean, max?: number }} args
 * @returns {Array<ReturnType<typeof walkBetween> & {via: string|null}>}
 */
export function walkOptions({
  elements = [],
  from,
  to,
  avoidSteps = false,
  max = OPTIONS_MAX,
}) {
  const graph = buildWalkGraph(elements);
  const first = firstWalk(graph, elements, from, to, avoidSteps);
  if (!first) return [];
  const kept = [{ walk: first, pieces: piecesOf(first) }];
  const penalty = new Map();
  const dearer = (pieces) => {
    for (const piece of pieces.keys()) {
      penalty.set(piece, (penalty.get(piece) ?? 1) * OPTION_PENALTY);
    }
  };
  dearer(kept[0].pieces);
  for (let round = 1; round < OPTION_ROUNDS && kept.length < max; round += 1) {
    const walk = shortestWalk(graph, first.from.keys, first.to.keys, {
      avoidSteps,
      penalty,
    });
    if (!walk) break;
    const pieces = piecesOf(walk);
    dearer(pieces);
    if (walk.lengthM >= first.lengthM * OPTION_STRETCH) continue;
    // A walk that avoids steps offers no other walk with steps.
    if (avoidSteps && walk.steps.length > 0) continue;
    const apart = kept.every(
      (k) => sharedM(pieces, k.pieces) < walk.lengthM * OPTION_SHARE
    );
    if (apart)
      kept.push({ walk: { ...walk, from: first.from, to: first.to }, pieces });
  }
  kept.sort((a, b) => a.walk.lengthM - b.walk.lengthM);
  const along = kept.map((k) => alongStreets(k.walk, elements));
  const named = [];
  for (let i = 0; i < kept.length; i += 1) named.push(viaName(along, i, named));
  return kept.map((k, i) => ({ ...k.walk, via: named[i] }));
}

/** A walk's pieces by both their keys, "a>b" and "b>a", with their length. */
function piecesOf(walk) {
  const keys = walk.points.map((p) => pointKey(p.lat, p.lon));
  const pieces = new Map();
  for (let i = 1; i < keys.length; i += 1) {
    const m = meters(walk.points[i - 1], walk.points[i]);
    pieces.set(`${keys[i - 1]}>${keys[i]}`, m);
    pieces.set(`${keys[i]}>${keys[i - 1]}`, m);
  }
  return pieces;
}

/** How far two walks run together, in meters. */
function sharedM(a, b) {
  let m = 0;
  for (const [piece, len] of a) if (b.has(piece)) m += len;
  // Each piece is held both ways round.
  return m / 2;
}

/** How far a walk runs along each named street, by its pieces' middles. */
function alongStreets(walk, elements) {
  // Each named street with its box grown by ALONG_M, so a piece measures
  // only the streets near it: a town holds thousands of named streets.
  const lat0 = walk.points[0]?.lat ?? 0;
  const padLat = ALONG_M / 110540;
  const padLon = ALONG_M / (111320 * Math.cos((lat0 * Math.PI) / 180));
  const named = elements
    .filter(
      (e) =>
        e.type === 'way' &&
        e.tags?.highway &&
        e.tags?.name &&
        !isBuried(e.tags) &&
        e.geometry
    )
    .map((w) => {
      const lats = w.geometry.map((p) => p.lat);
      const lons = w.geometry.map((p) => p.lon);
      return {
        w,
        s: Math.min(...lats) - padLat,
        n: Math.max(...lats) + padLat,
        west: Math.min(...lons) - padLon,
        east: Math.max(...lons) + padLon,
      };
    });
  const along = new Map();
  for (let i = 1; i < walk.points.length; i += 1) {
    const a = walk.points[i - 1];
    const b = walk.points[i];
    const mid = { lat: (a.lat + b.lat) / 2, lon: (a.lon + b.lon) / 2 };
    let best = null;
    for (const { w, s, n, west, east } of named) {
      if (mid.lat < s || mid.lat > n || mid.lon < west || mid.lon > east) {
        continue;
      }
      // To the street's line, not its corners, which may lie far apart.
      const d = toOutlineM(mid, w.geometry);
      if (d < ALONG_M && (!best || d < best.d)) {
        best = { d, name: w.tags.name };
      }
    }
    if (best) along.set(best.name, (along.get(best.name) ?? 0) + meters(a, b));
  }
  return along;
}

/**
 * The street a walk runs along farthest beyond the walks it is told apart
 * from: the first from all the others, each after it from those above it,
 * and never a name a walk above it already has.
 */
function viaName(along, i, taken) {
  const apartFrom = i === 0 ? along.slice(1) : along.slice(0, i);
  let best = null;
  for (const [name, m] of along[i]) {
    if (taken.includes(name)) continue;
    const others = Math.max(0, ...apartFrom.map((a) => a.get(name) ?? 0));
    const lead = m - others;
    if (lead > 0 && (!best || lead > best.lead)) best = { name, lead };
  }
  return best?.name ?? null;
}
