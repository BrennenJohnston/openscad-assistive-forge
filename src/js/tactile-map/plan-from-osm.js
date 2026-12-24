/**
 * A draft map plan from OpenStreetMap elements (an Overpass pull or a
 * dropped export, trimmed by osm-geometry.js): the mapping the class table
 * carries in its `osm` lists, projected about the address with north up,
 * clipped to the map, simplified, and switched off except for the
 * sidewalks near the address, the crossings they end on, the landmarks
 * ticked and the You are here point. The person turns the rest on in the
 * drawing editor's map purpose.
 *
 * Rules the table cannot say as data live here and say so: a steps way is
 * a stairs point at its middle AND a walkway line, so the path continues;
 * a road is two curb lines offset half its width each side; a path needs
 * foot=yes or designated; shops and benches enter the plan only when their
 * box is ticked; a named place is a landmark, on where the scale draws
 * landmarks, and street furniture with a name an off point of its own
 * class; the entrance nearest the address within NEAR_M starts on at every
 * scale while entrances are ticked (NEAR_M, for it and for the sidewalks,
 * reaches from a building's outline when the address is inside one); a
 * stop position starts off where its
 * platform stands within NEAR_M; curb ramps and raised curbs enter only at
 * a scale whose rules draw them, on where they stand on a sidewalk or
 * crossing that is on and leave room for the symbols already on.
 *
 * A point says what it is (`what`, feature-kinds.js) and a stop keeps its
 * number (`ref`), so the editor and the warnings name it; a public place a
 * traveler uses is marked `public`, the named places a tier numbers.
 *
 * No DOM here: a worker may import this file.
 *
 * @license GPL-3.0-or-later
 */

import { emptyPlan } from './plan.js';
import { MAP_CLASSES, ROAD_WIDTHS_M } from './map-classes.js';
import { isBuried, mmPerMeter, projectLatLon, toMm } from './osm-geometry.js';
import { areaOf, intersect, simplify } from '../ring-geometry.js';
import { pointInPolygon } from '../svg-nesting.js';
import { mmPerMeterAt, sidewalksAsOneLine } from './scales.js';
import { DEFAULT_SETTINGS } from './levels-svg.js';
import { kindOf, isFurniture, isPublicPlace } from './feature-kinds.js';
import { DESTINATION_CONE_MM } from './symbol-library.js';
import { segmentsCross } from './map-labels.js';
import { NEAR_M } from './detail-levels.js';

/** A walkway with a point this close to the address starts on. */
export { NEAR_M };
/** A crossing whose end lies this close to an on walkway's end starts on. */
export const TOUCH_MM = 2;
/**
 * A crossing mapped as a point draws across the nearest road or path
 * within this reach; one standing this close to a crossing way is the
 * way's; it runs a meter past each curb, or this long across a path.
 */
export const CROSSING_REACH_M = 8;
export const CROSSING_ON_WAY_M = 2;
export const CROSSING_PAST_CURB_M = 1;
export const CROSSING_ACROSS_PATH_M = 6;
/** Simplification: the largest deviation allowed. */
export const SIMPLIFY_MM = 0.5;
/** Lines shorter than this and areas smaller than this are left out. */
export const MIN_LINE_MM = 3;
export const MIN_AREA_MM2 = 10;
/** So is what the map's edge leaves of an area, when it is on average this thin. */
export const MIN_STRIP_MM = 1;
/**
 * The most features a draft holds: the drawing editor lists at most 1,000
 * shapes (`SHAPE_LIST_CAP` in svg-preparer.js), one per feature.
 */
export const DRAFT_LIMIT = 1000;

const ROAD_VALUES = Object.keys(ROAD_WIDTHS_M);
const FOOT_PATH = ['yes', 'designated'];
/** A crossing tagged with no marking on the road. */
const UNMARKED = ['unmarked', 'no'];
const CURB_CLASSES = new Set(['curb-ramp', 'raised-curb']);

/**
 * Is a crossing painted? `crossing:markings` says it outright and wins;
 * without it, `crossing=unmarked` or `no` says it is not. Every painted
 * pattern (zebra, ladder, lines, dashes) reads as one: the ticks.
 */
function unmarked(tags) {
  const markings = tags['crossing:markings'];
  if (markings !== undefined) return markings === 'no';
  return UNMARKED.includes(tags.crossing);
}

const round3 = (v) => Math.round(v * 1000) / 1000;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Does the element's tag set match one rule of a class's osm list? */
function matches(rule, tags, elementKind) {
  if (rule.kind !== elementKind) return false;
  const v = tags[rule.tag];
  if (v === undefined) return false;
  return !rule.values || rule.values.includes(v);
}

/**
 * The table's class whose osm list the element matches, or null. A rule on
 * a sub-tag (footway=crossing, footway=sidewalk) says more than one on
 * `highway` alone, so those are read first whatever the table's order.
 */
function classFromTable(tags, elementKind) {
  for (const pass of [(rule) => rule.tag !== 'highway', () => true]) {
    for (const c of MAP_CLASSES) {
      for (const rule of c.osm || []) {
        if (pass(rule) && matches(rule, tags, elementKind)) return c.key;
      }
    }
  }
  return null;
}

/** The distance from a point to the segment a-b. */
function segmentDistance(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t =
    len2 === 0
      ? 0
      : Math.max(
          0,
          Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)
        );
  return dist(p, [a[0] + t * dx, a[1] + t * dy]);
}

function isClosed(points) {
  if (points.length < 4) return false;
  const a = points[0];
  const b = points[points.length - 1];
  return a.lat === b.lat && a.lon === b.lon;
}

/** Liang-Barsky: the part of segment a-b inside the box, or null. */
function clipSegment(a, b, w, h) {
  let t0 = 0;
  let t1 = 1;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const checks = [
    [-dx, a[0]],
    [dx, w - a[0]],
    [-dy, a[1]],
    [dy, h - a[1]],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return null;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return null;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return null;
      if (r < t1) t1 = r;
    }
  }
  return [
    [a[0] + t0 * dx, a[1] + t0 * dy],
    [a[0] + t1 * dx, a[1] + t1 * dy],
  ];
}

/** A polyline cut to the box: one or more pieces of two or more points. */
function clipLine(points, w, h) {
  const pieces = [];
  let piece = null;
  for (let i = 1; i < points.length; i += 1) {
    const seg = clipSegment(points[i - 1], points[i], w, h);
    if (!seg) {
      piece = null;
      continue;
    }
    if (piece && dist(piece[piece.length - 1], seg[0]) < 1e-6) {
      piece.push(seg[1]);
    } else {
      piece = [seg[0], seg[1]];
      pieces.push(piece);
    }
  }
  return pieces;
}

/** Ramer-Douglas-Peucker on an open polyline. */
function simplifyLine(points, epsilon) {
  if (points.length <= 2) return points;
  const first = points[0];
  const last = points[points.length - 1];
  let worst = 0;
  let at = -1;
  const len = dist(first, last);
  for (let i = 1; i < points.length - 1; i += 1) {
    const p = points[i];
    const d =
      len === 0
        ? dist(p, first)
        : Math.abs(
            (last[0] - first[0]) * (first[1] - p[1]) -
              (first[0] - p[0]) * (last[1] - first[1])
          ) / len;
    if (d > worst) {
      worst = d;
      at = i;
    }
  }
  if (worst <= epsilon) return [first, last];
  return [
    ...simplifyLine(points.slice(0, at + 1), epsilon).slice(0, -1),
    ...simplifyLine(points.slice(at), epsilon),
  ];
}

function lineLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i += 1)
    total += dist(points[i - 1], points[i]);
  return total;
}

function ringArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

/**
 * The centerline offset by `d` mm to each side: a perpendicular offset per
 * segment, joined at the vertices by the bisector (the miter capped at
 * three widths, so a hairpin does not spike).
 */
function offsetLine(points, d) {
  const n = points.length;
  const normals = [];
  for (let i = 1; i < n; i += 1) {
    const dx = points[i][0] - points[i - 1][0];
    const dy = points[i][1] - points[i - 1][1];
    const len = Math.hypot(dx, dy) || 1;
    normals.push([-dy / len, dx / len]);
  }
  const side = (sign) =>
    points.map((p, i) => {
      const before = normals[Math.max(0, i - 1)];
      const after = normals[Math.min(normals.length - 1, i)];
      let nx = before[0] + after[0];
      let ny = before[1] + after[1];
      const len = Math.hypot(nx, ny);
      if (len < 1e-9) {
        nx = after[0];
        ny = after[1];
      } else {
        nx /= len;
        ny /= len;
      }
      const cos = nx * after[0] + ny * after[1];
      const scale = Math.min(3, 1 / Math.max(cos, 1e-6));
      return [p[0] + sign * nx * d * scale, p[1] + sign * ny * d * scale];
    });
  return { left: side(-1), right: side(1) };
}

/** The ring clipped to the box through the clipper: zero or more rings. */
function clipRing(ring, w, h) {
  const box = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ];
  const subject = ring.map(([x, y]) => ({ x, y }));
  const inside = subject.every(
    (p) => p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h
  );
  const meanWidth = (r) => {
    const around = r.reduce((sum, p, i) => {
      const q = r[(i + 1) % r.length];
      return sum + Math.hypot(q.x - p.x, q.y - p.y);
    }, 0);
    return (2 * Math.abs(areaOf(r))) / around;
  };
  const rings = inside
    ? [subject]
    : intersect([subject], [box]).filter((r) => meanWidth(r) >= MIN_STRIP_MM);
  return simplify(rings, SIMPLIFY_MM).map((r) => r.map((p) => [p.x, p.y]));
}

/**
 * The destination's name: what was typed, up to its first comma; else the
 * geocoder's house number and the street after it; else the place's own
 * name, the display name's first part; else the word Destination.
 *
 * @param {{name?: string, query?: string}|null} place
 * @returns {string}
 */
export function addressName(place) {
  const typed = String(place?.query || '')
    .split(',')[0]
    .trim();
  if (typed) return typed;
  const parts = String(place?.name || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const number = parts.findIndex((p) => /^\d+[a-z]?$/i.test(p));
  if (number >= 0 && parts[number + 1])
    return `${parts[number]} ${parts[number + 1]}`;
  return parts[0] || 'Destination';
}

/**
 * A place's short name, as a title and a sentence say it: the name's first
 * part, or, for a place known only by its house number, the number and its
 * street ("1000 4th Avenue", not "1000").
 *
 * @param {string} [name] - the geocoder's display name
 * @returns {string}
 */
export function placeTitle(name) {
  const parts = String(name || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (/^\d+[a-z]?$/i.test(parts[0] || '') && parts[1]) {
    return `${parts[0]} ${parts[1]}`;
  }
  return parts[0] || '';
}

/**
 * Build the draft.
 *
 * @param {object} args
 * @param {object[]} args.elements - trimmed elements (osm-geometry.js)
 * @param {{lat: number, lon: number}} args.center - the map's middle: the
 *   address, or the middle of a frame moved apart from it
 * @param {number} args.radiusM - the map's reach from its middle
 * @param {string[]} [args.landmarks] - class keys ticked: entrance,
 *   transit-stop, crossing, stairs, shop, bench
 * @param {{w: number, h: number}} [args.size] - the map in mm
 * @param {{name?: string, lat?: number, lon?: number}|null} [args.place] -
 *   the place picked, for the title; its point is the address's spot
 * @param {boolean} [args.noPlace] - a file's map with no place picked: no cone
 * @param {number} [args.symbolSizeMm] - the symbol set's size, for the spacing
 * @returns {{ plan: object, counts: {walkways: number, crossings: number, buildings: number, landmarks: number, total: number, on: number} }}
 */
export function draftPlan({
  elements = [],
  center,
  radiusM,
  scale = null,
  landmarks = [],
  size = { w: 480, h: 360 },
  place = null,
  noPlace = false,
  symbolSizeMm = DEFAULT_SETTINGS.symbolSizeMm,
} = {}) {
  const w = size.w;
  const h = size.h;
  const k = scale ? mmPerMeterAt(scale.ratio) : mmPerMeter(w, radiusM);
  // What draws at this scale; without one, everything, as before scales.
  const rules = scale?.rules || {
    streetsAsOneLine: false,
    crossings: true,
    crossingMarkings: false,
    sidePaths: true,
  };
  // A ticked landmark starts on where its symbol fits the scale.
  const fits = (cls) => !rules.landmarks || rules.landmarks.includes(cls);
  const landmarkOn = (cls) => ticked.has(cls) && fits(cls);
  const streetAsOneLine = (widthM) =>
    rules.streetsAsOneLine === true ||
    (rules.streetsAsOneLine === 'whereUnder3mm' &&
      sidewalksAsOneLine(scale.ratio, widthM));
  const ticked = new Set(landmarks);
  const plan = emptyPlan(w, h);
  plan.meta.title = placeTitle(place?.name);
  plan.meta.geo = { center: { lat: center.lat, lon: center.lon }, mmPerM: k };

  const mm = (pt) =>
    toMm(projectLatLon(pt.lat, pt.lon, center), size, k).map(round3);
  const insideBox = ([x, y]) => x >= 0 && x <= w && y >= 0 && y <= h;
  // A walkway passing within NEAR_M of the address starts on: the distance
  // to its segments, since a sidewalk's vertices may be a block apart. An
  // address inside a building is that building to a reader, so the reach
  // runs from its outline, as a route's end does (walk-graph.js), and a
  // large building drafts as a small one does.
  // The address's spot on the map, where the frame put it; the map's middle
  // without a place's point.
  const middle =
    Number.isFinite(place?.lat) && Number.isFinite(place?.lon)
      ? mm(place)
      : [w / 2, h / 2];
  const asXY = (ring) => ring.map(([x, y]) => ({ x, y }));
  const inRing = (p, xy) => pointInPolygon({ x: p[0], y: p[1] }, xy);
  const home = place
    ? elements.find(
        (el) =>
          el?.type === 'way' &&
          el.tags?.building &&
          Array.isArray(el.geometry) &&
          el.geometry.length > 3 &&
          inRing(middle, asXY(el.geometry.map(mm)))
      )
    : null;
  const outline = home ? home.geometry.map(mm) : null;
  const outlineXY = outline ? asXY(outline) : null;
  const edges = outline ? outline.slice(1).map((e, i) => [outline[i], e]) : [];
  const toOutline = (p) =>
    Math.min(...edges.map(([c, e]) => segmentDistance(p, c, e)));
  const toAddress = (a, b) => {
    const d = segmentDistance(middle, a, b);
    if (!outline) return d;
    if (inRing(a, outlineXY) || inRing(b, outlineXY)) return 0;
    let best = d;
    for (const [c, e] of edges) {
      if (segmentsCross(a, b, c, e)) return 0;
      best = Math.min(
        best,
        segmentDistance(a, c, e),
        segmentDistance(b, c, e),
        segmentDistance(c, a, b),
        segmentDistance(e, a, b)
      );
    }
    return best;
  };
  const nearCenter = (points) =>
    points.some((p, i) => i > 0 && toAddress(points[i - 1], p) <= NEAR_M * k);

  const features = [];
  const counts = {
    walkways: 0,
    crossings: 0,
    buildings: 0,
    landmarks: 0,
    total: 0,
    on: 0,
    leftOut: 0,
  };

  // Whether the way being read runs in a tunnel: it names nothing over it.
  let buried = false;
  const addLine = (id, cls, points, on, name) => {
    for (const [i, piece] of clipLine(points, w, h).entries()) {
      const pts = simplifyLine(piece, SIMPLIFY_MM).map((p) => p.map(round3));
      if (lineLength(pts) < MIN_LINE_MM) continue;
      const f = {
        id: i ? `${id}-${i + 1}` : id,
        class: cls,
        kind: 'line',
        points: pts,
        on,
      };
      if (name) f.name = name;
      if (buried) f.buried = true;
      features.push(f);
    }
  };
  const addArea = (id, cls, ring, on, name, what, publicPlace = false) => {
    for (const [i, piece] of clipRing(ring, w, h).entries()) {
      if (piece.length < 3 || ringArea(piece) < MIN_AREA_MM2) continue;
      const f = {
        id: i ? `${id}-${i + 1}` : id,
        class: cls,
        kind: 'area',
        ring: piece.map((p) => p.map(round3)),
        on,
      };
      if (name) f.name = name;
      if (what) f.what = what;
      if (publicPlace) f.public = true;
      features.push(f);
    }
  };
  const addPoint = (id, cls, at, on, name, tags = {}) => {
    if (!insideBox(at)) return;
    const f = { id, class: cls, kind: 'point', at, on };
    if (name) f.name = name;
    const what = kindOf(tags);
    if (what) f.what = what;
    if (cls === 'transit-stop' && typeof tags.ref === 'string' && tags.ref) {
      f.ref = tags.ref;
    }
    if (cls === 'landmark' && isPublicPlace(tags)) f.public = true;
    features.push(f);
    return f;
  };
  // Stop positions, read against their platforms once every stop is in.
  const stopPositions = new Set();
  // The roads, paths and crossing ways, for the crossings mapped as points,
  // which wait until every way is read.
  const roads = [];
  const paths = [];
  const crossingWays = [];
  const pendingCrossings = [];

  for (const el of elements) {
    const t = el.tags || {};
    const name = typeof t.name === 'string' ? t.name : undefined;
    buried = el.type === 'way' && isBuried(t);
    if (el.type === 'way') {
      const geometry = Array.isArray(el.geometry) ? el.geometry : [];
      if (geometry.length < 2) continue;
      const closed = isClosed(geometry);
      const points = geometry.map(mm);
      const id = `osm-way-${el.id}`;
      const highway = t.highway;

      if (highway === 'steps') {
        if (!rules.sidePaths) continue;
        const mid = Math.floor(points.length / 2);
        const at =
          points.length % 2 === 0
            ? [
                round3((points[mid - 1][0] + points[mid][0]) / 2),
                round3((points[mid - 1][1] + points[mid][1]) / 2),
              ]
            : points[mid];
        const stairs = addPoint(
          `${id}-stairs`,
          'stairs',
          at,
          ticked.has('stairs'),
          name
        );
        if (stairs) stairs.way = nearCenter(points);
        addLine(id, 'walkway', points, nearCenter(points), name);
        continue;
      }
      if (highway === 'path' && !FOOT_PATH.includes(t.foot)) continue;
      if (ROAD_VALUES.includes(highway)) {
        const widthM =
          Number(t.width) > 0 ? Number(t.width) : ROAD_WIDTHS_M[highway];
        roads.push({ points, widthM });
        // A street whose curbs would fall too close to read as two draws as
        // one line; over a whole neighborhood the streets are the map, on,
        // and one passing the address is the way, as a sidewalk is nearer.
        if (streetAsOneLine(widthM)) {
          addLine(id, 'curb', points, rules.streetsAsOneLine === true, name);
          if (rules.streetsAsOneLine === true) {
            const way = nearCenter(points);
            for (const f of features) {
              if (f.id === id || f.id.startsWith(`${id}-`)) {
                f.street = true;
                f.way = way;
              }
            }
          }
          continue;
        }
        const { left, right } = offsetLine(points, (widthM / 2) * k);
        addLine(`${id}-left`, 'curb', left, false, name);
        addLine(`${id}-right`, 'curb', right, false, name);
        continue;
      }
      const cls =
        classFromTable(t, closed ? 'closed' : 'way') ??
        classFromTable(t, 'way');
      if (!cls) continue;
      if (cls === 'area') {
        addArea(
          id,
          'area',
          closed ? points.slice(0, -1) : points,
          false,
          name,
          t.building ? 'Building' : t.leisure ? 'Park' : undefined,
          Boolean(t.building) && isPublicPlace(t)
        );
      } else if (cls === 'crossing') {
        if (!rules.crossings) continue;
        crossingWays.push(points);
        addLine(id, 'crossing', points, ticked.has('crossing'), name);
        // Near a building the crossing's marking is kept: one with none is
        // dashed, a marked one keeps the class's ticks.
        if (rules.crossingMarkings && unmarked(t)) {
          for (const f of features) {
            if (f.id === id || f.id.startsWith(`${id}-`)) f.style = 'dashed';
          }
        }
      } else if (cls === 'walkway') {
        if (!rules.sidePaths) continue;
        paths.push(points);
        addLine(id, 'walkway', points, nearCenter(points), name);
      } else if (cls === 'traffic-island') {
        if (!rules.crossings) continue;
        addLine(id, cls, points, false, name);
      } else {
        addLine(id, cls, points, false, name);
      }
    } else if (el.type === 'node') {
      if (!Number.isFinite(el.lat) || !Number.isFinite(el.lon)) continue;
      const at = mm(el);
      const id = `osm-node-${el.id}`;
      if (t.shop !== undefined) {
        addPoint(
          id,
          'landmark',
          at,
          ticked.has('shop') && !!name && fits('landmark'),
          name,
          t
        );
        continue;
      }
      if (isFurniture(t)) {
        addPoint(
          id,
          'furniture',
          at,
          t.amenity === 'bench' && ticked.has('bench') && fits('furniture'),
          name,
          t
        );
        continue;
      }
      const cls = classFromTable(t, 'node');
      if (!cls) continue;
      if (cls === 'landmark') {
        addPoint(id, 'landmark', at, !!name && fits('landmark'), name, t);
        continue;
      }
      if (cls === 'crossing') {
        if (rules.crossings)
          pendingCrossings.push({
            id,
            at,
            on: ticked.has('crossing'),
            name,
            tags: t,
          });
        continue;
      }
      if (CURB_CLASSES.has(cls)) {
        if (rules.curbRamps) addPoint(id, cls, at, false, name);
        continue;
      }
      const f = addPoint(id, cls, at, landmarkOn(cls), name, t);
      if (f && cls === 'transit-stop' && t.public_transport === 'stop_position')
        stopPositions.add(f);
    }
  }

  buried = false;

  // A crossing mapped as a point is the thing a crossing way is: it draws
  // as a short ticked line across the road it stands on, as wide as the
  // road and a meter past each curb, so the key has one form for a
  // crossing. One standing on a crossing way is the way's, which draws it.
  // With no road near, the line runs across the nearest path; with nothing
  // near, north to south.
  const nearest = (lines, p, within) => {
    let best = null;
    for (const line of lines) {
      for (let i = 1; i < line.points.length; i += 1) {
        const a = line.points[i - 1];
        const b = line.points[i];
        const d = segmentDistance(p, a, b);
        if (d <= within && (!best || d < best.d)) best = { d, a, b, line };
      }
    }
    return best;
  };
  const nodeCrossings = new Set();
  for (const { id, at, on, name, tags } of pendingCrossings) {
    const ways = crossingWays.map((points) => ({ points }));
    if (nearest(ways, at, CROSSING_ON_WAY_M * k)) continue;
    const road = nearest(roads, at, CROSSING_REACH_M * k);
    const path = road
      ? null
      : nearest(
          paths.map((points) => ({ points })),
          at,
          CROSSING_REACH_M * k
        );
    const along = road || path;
    let nx = 0;
    let ny = 1;
    if (along) {
      const vx = along.b[0] - along.a[0];
      const vy = along.b[1] - along.a[1];
      const len = Math.hypot(vx, vy) || 1;
      nx = -vy / len;
      ny = vx / len;
    }
    const halfM = road
      ? road.line.widthM / 2 + CROSSING_PAST_CURB_M
      : CROSSING_ACROSS_PATH_M / 2;
    // Never under the shortest line the draft keeps.
    const half = Math.max(halfM * k, (MIN_LINE_MM + 1) / 2);
    const before = features.length;
    addLine(
      id,
      'crossing',
      [
        [at[0] - nx * half, at[1] - ny * half],
        [at[0] + nx * half, at[1] + ny * half],
      ],
      on,
      name
    );
    for (const f of features.slice(before)) {
      nodeCrossings.add(f);
      if (rules.crossingMarkings && unmarked(tags)) f.style = 'dashed';
    }
  }

  // The address's own entrance: the one nearest it within NEAR_M (of its
  // building's outline, when it has one), on at every scale while
  // entrances are ticked (it is where the map leads).
  let door = null;
  let doorD = Infinity;
  for (const f of features) {
    if (f.class !== 'entrance') continue;
    const d = dist(f.at, middle);
    const reach = outline ? Math.min(d, toOutline(f.at)) : d;
    if (reach > NEAR_M * k) continue;
    if (d <= doorD) {
      door = f;
      doorD = d;
    }
  }
  if (door) {
    door.address = true;
    if (ticked.has('entrance')) door.on = true;
  }

  // A stop position is where the vehicle halts; its platform, where people
  // wait, is the stop on a map. One with a platform of the same number (or
  // the same name, without numbers) within NEAR_M starts off.
  const sameStop = (a, b) =>
    a.ref && b.ref ? a.ref === b.ref : !!a.name && a.name === b.name;
  for (const f of stopPositions) {
    if (
      features.some(
        (g) =>
          g.class === 'transit-stop' &&
          !stopPositions.has(g) &&
          sameStop(f, g) &&
          dist(f.at, g.at) <= NEAR_M * k
      )
    ) {
      f.on = false;
      f.twin = true;
    }
  }

  // Stops and stations of one name whose symbols would stand closer than
  // the levels builder's gap (a station and its platforms, a stop's two
  // directions, a platform and its stop position) are one place to a
  // reader: one stays and the rest are duplicates, off under every tier and
  // still in the editor, so the place has one symbol, one number and one
  // row in the key. Two numbers for it name neither, so the one kept then
  // says none.
  const clear = symbolSizeMm + DEFAULT_SETTINGS.minGapMm;
  const nameKey = (f) =>
    String(f.name || '')
      .trim()
      .toLowerCase();
  // A platform is kept before a stop position, then one that is on first.
  const rank = (f) => (f.twin ? 2 : 0) + (f.on ? 0 : 1);
  const stops = features
    .filter(
      (f) => f.class === 'transit-stop' && f.kind === 'point' && nameKey(f)
    )
    .sort((a, b) => rank(a) - rank(b));
  const keptStops = [];
  for (const f of stops) {
    const kept = keptStops.find(
      (g) =>
        nameKey(g) === nameKey(f) &&
        Math.max(Math.abs(f.at[0] - g.at[0]), Math.abs(f.at[1] - g.at[1])) <
          clear
    );
    if (!kept) {
      keptStops.push(f);
      continue;
    }
    f.on = false;
    f.duplicate = true;
    if (kept.ref && f.ref && f.ref !== kept.ref) delete kept.ref;
  }

  // A file's map with no place picked has nothing to be near: with no
  // walkway by its middle, the one nearest the middle starts on.
  const walkways = features.filter((f) => f.class === 'walkway');
  if (noPlace && walkways.length && !walkways.some((f) => f.on)) {
    const away = (f) =>
      Math.min(
        ...f.points
          .slice(1)
          .map((p, i) => segmentDistance(middle, f.points[i], p))
      );
    walkways.reduce((a, b) => (away(b) < away(a) ? b : a)).on = true;
  }
  for (const f of walkways) f.way = f.on;
  // A crossing whose end lies on an on walkway's end starts on.
  const walkwayEnds = features
    .filter((f) => f.class === 'walkway' && f.on)
    .flatMap((f) => [f.points[0], f.points[f.points.length - 1]]);
  const touches = (p) => walkwayEnds.some((e) => dist(e, p) <= TOUCH_MM);
  for (const f of features) {
    if (f.class !== 'crossing' || f.on) continue;
    const ends =
      f.kind === 'line' ? [f.points[0], f.points[f.points.length - 1]] : [f.at];
    // One drawn from a point touches by that point, the line's middle.
    if (nodeCrossings.has(f)) {
      const a = f.points[0];
      const b = f.points[f.points.length - 1];
      ends.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    }
    if (ends.some(touches)) {
      f.on = true;
      f.way = true;
    }
  }

  // An island starts on where it meets a crossing that is on.
  const crossingEnds = features
    .filter((f) => f.class === 'crossing' && f.on && f.kind === 'line')
    .flatMap((f) => [f.points[0], f.points[f.points.length - 1]]);
  for (const f of features) {
    if (f.class !== 'traffic-island') continue;
    const ends = [f.points[0], f.points[f.points.length - 1]];
    if (ends.some((p) => crossingEnds.some((e) => dist(e, p) <= TOUCH_MM))) {
      f.on = true;
      f.way = true;
    }
  }

  // A curb starts on where it stands on a sidewalk or crossing that is on,
  // unless its symbol would come closer to a symbol already on than the
  // levels builder's gap (the same square measure its warning uses).
  const onPaths = features.filter(
    (f) =>
      (f.class === 'crossing' || f.class === 'walkway') &&
      f.on &&
      f.kind === 'line'
  );
  const reach = symbolSizeMm + DEFAULT_SETTINGS.minGapMm;
  const placed = [
    middle,
    ...features
      .filter((f) => f.kind === 'point' && f.on && !CURB_CLASSES.has(f.class))
      .map((f) => f.at),
  ];
  const roomAt = (p) =>
    placed.every(
      (q) => Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])) >= reach
    );
  for (const f of features) {
    if (!CURB_CLASSES.has(f.class)) continue;
    const onPath = onPaths.some((c) =>
      c.points.some(
        (p, i) => i > 0 && segmentDistance(f.at, c.points[i - 1], p) <= TOUCH_MM
      )
    );
    if (onPath && roomAt(f.at)) {
      f.on = true;
      f.roomy = true;
      placed.push(f.at);
    }
  }

  // Over the editor's limit: every feature on stays, then the off ones
  // nearest the address; the rest are counted, not drawn.
  let leftOut = 0;
  if (features.length + 1 > DRAFT_LIMIT) {
    const reach = (f) => {
      const pts =
        f.kind === 'line' ? f.points : f.kind === 'area' ? f.ring : [f.at];
      return Math.min(...pts.map((pt) => dist(pt, middle)));
    };
    const on = features.filter((f) => f.on);
    const off = features
      .filter((f) => !f.on)
      .map((f) => [reach(f), f])
      .sort((a, b) => a[0] - b[0])
      .map(([, f]) => f);
    // Two seats kept for the marks pushed below: the destination and You
    // are here.
    const room = Math.max(0, DRAFT_LIMIT - 2 - on.length);
    const keep = new Set([...on, ...off.slice(0, room)]);
    leftOut = features.length - keep.size;
    const kept = features.filter((f) => keep.has(f));
    features.length = 0;
    features.push(...kept);
  }

  // The typed address is the destination, marked by the cone at the
  // geocoder's point (its spot in the frame on the first draft) and named by
  // what was typed. You are here is the reader's own place: the draft carries
  // it off, at the address, for the person to put where they stand in the
  // editor (Place You are here, or a drag); nothing prints until they do.
  // A place without the number typed is the street alone, so the cone waits
  // off the same way until the person drags it onto the right building; so
  // it does on a file's map with no place picked.
  features.push(
    {
      id: 'destination',
      class: 'destination',
      kind: 'point',
      name: addressName(place),
      size: DESTINATION_CONE_MM,
      at: [...middle],
      on: !noPlace && !place?.missingNumber,
    },
    {
      id: 'you-are-here',
      class: 'you-are-here',
      kind: 'point',
      name: 'You are here',
      at: [...middle],
      on: false,
    }
  );
  plan.meta.address = {
    name: place?.name || '',
    typed: place?.query || '',
    lat: Number.isFinite(place?.lat) ? place.lat : center.lat,
    lon: Number.isFinite(place?.lon) ? place.lon : center.lon,
  };

  for (const f of features) {
    counts.total += 1;
    if (f.on) counts.on += 1;
    if (f.class === 'walkway') counts.walkways += 1;
    else if (f.class === 'crossing') counts.crossings += 1;
    else if (f.class === 'area' && f.id.startsWith('osm-way-')) {
      if (isBuilding(f, elements)) counts.buildings += 1;
    } else if (
      f.kind === 'point' &&
      f.class !== 'destination' &&
      f.class !== 'you-are-here' &&
      f.class !== 'crossing' &&
      !CURB_CLASSES.has(f.class)
    ) {
      counts.landmarks += 1;
    }
  }

  counts.leftOut = leftOut;
  plan.features = features;
  return { plan, counts };
}

/** Is this area feature a building (not a park)? Read back from its element. */
function isBuilding(f, elements) {
  const id = Number(f.id.replace(/^osm-way-/, '').split('-')[0]);
  const el = elements.find((e) => e.type === 'way' && e.id === id);
  return Boolean(el?.tags?.building);
}
