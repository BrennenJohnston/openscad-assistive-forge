/**
 * The review map's drawing, as data: the map tiles' features turned into what
 * the map a person looks around draws before a tactile map is made, the way
 * a street map draws a place: ground, water and parks, buildings, streets
 * and paths, rail, stops, and the names of streets, buildings and parks.
 *
 * Each tile's features become one path a class (a tile draws in a few dozen
 * elements, not thousands), in world units at zoom 15 measured from an
 * origin the map keeps, so the numbers stay small. A tile carries a margin
 * of its neighbors; the map clips each tile to its own square, so nothing
 * draws twice. Names are kept apart from the paths: which fit depends on how
 * far the map is zoomed, so they are chosen at draw time (chooseLabels), and
 * a point on the map is named in words from them (nameAt).
 *
 * No DOM here.
 *
 * @license GPL-3.0-or-later
 */
import { UNITS, metersPerUnit, toLatLon } from './osm-tiles.js';

/** The tile layers the review map reads. */
export const DRAW_LAYERS = Object.freeze([
  'landuse',
  'landcover',
  'leisure',
  'natural',
  'water',
  'waterways',
  'buildings',
  'highways',
  'railways',
  'public_transport',
]);

/** Area classes, bottom first. */
export const AREA_CLASSES = Object.freeze([
  'green',
  'water',
  'plaza',
  'building',
]);

/** Line classes, bottom first: the wide strokes under the thin ones. */
export const LINE_CLASSES = Object.freeze([
  'waterway',
  'rail',
  'road-major',
  'road',
  'road-minor',
  'pedestrian',
  'path',
  'steps',
  'crossing',
]);

const GREEN_LANDUSE = new Set([
  'grass',
  'meadow',
  'recreation_ground',
  'village_green',
  'cemetery',
  'forest',
  'orchard',
  'allotments',
]);
const GREEN_LEISURE = new Set([
  'park',
  'garden',
  'pitch',
  'playground',
  'golf_course',
  'nature_reserve',
  'dog_park',
  'common',
  'recreation_ground',
]);
const GREEN_NATURAL = new Set([
  'wood',
  'scrub',
  'grassland',
  'heath',
  'wetland',
]);
const MAJOR = new Set([
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'motorway_link',
  'trunk_link',
  'primary_link',
  'secondary_link',
]);
const STREET = new Set([
  'tertiary',
  'tertiary_link',
  'unclassified',
  'residential',
  'living_street',
]);
const PATHS = new Set([
  'footway',
  'path',
  'cycleway',
  'bridleway',
  'track',
  'corridor',
]);
const RAIL = new Set(['rail', 'light_rail', 'subway', 'tram', 'narrow_gauge']);
const WATERWAYS = new Set(['river', 'stream', 'canal', 'drain', 'ditch']);

/** Underground, and drawn faint: a building passage is at ground level. */
const isTunnel = (t) =>
  Boolean(t.tunnel) && t.tunnel !== 'no' && t.tunnel !== 'building_passage';

/**
 * What the review map draws a feature as: an area, a line or a point of a
 * class, or null for what it leaves out.
 *
 * @param {string} layer - the tile layer's name
 * @param {{type: number, tags: object}} feature
 * @returns {{kind: 'area'|'line'|'point', cls: string}|null}
 */
export function classify(layer, { type, tags: t = {} }) {
  if (type === 3) {
    if (layer === 'buildings') return { kind: 'area', cls: 'building' };
    if (layer === 'water' || t.natural === 'water') {
      return { kind: 'area', cls: 'water' };
    }
    if (layer === 'highways' && (t.highway || t['area:highway'])) {
      return { kind: 'area', cls: 'plaza' };
    }
    const green =
      (layer === 'landuse' && GREEN_LANDUSE.has(t.landuse)) ||
      (layer === 'leisure' && GREEN_LEISURE.has(t.leisure)) ||
      (layer === 'natural' && GREEN_NATURAL.has(t.natural)) ||
      layer === 'landcover';
    return green ? { kind: 'area', cls: 'green' } : null;
  }
  if (type === 2) {
    if (layer === 'waterways' && WATERWAYS.has(t.waterway)) {
      return { kind: 'line', cls: 'waterway' };
    }
    if (layer === 'railways' && RAIL.has(t.railway)) {
      return { kind: 'line', cls: 'rail' };
    }
    if (layer !== 'highways') return null;
    const hw = t.highway;
    if (MAJOR.has(hw)) return { kind: 'line', cls: 'road-major' };
    if (STREET.has(hw)) return { kind: 'line', cls: 'road' };
    if (hw === 'service') return { kind: 'line', cls: 'road-minor' };
    if (hw === 'pedestrian') return { kind: 'line', cls: 'pedestrian' };
    if (hw === 'steps') return { kind: 'line', cls: 'steps' };
    if (PATHS.has(hw)) {
      return {
        kind: 'line',
        cls: t.footway === 'crossing' ? 'crossing' : 'path',
      };
    }
    return null;
  }
  if (type === 1) {
    if (layer === 'railways' && t.railway === 'station') {
      return { kind: 'point', cls: 'station' };
    }
    if (
      layer === 'public_transport' &&
      (t.public_transport === 'platform' || t.highway === 'bus_stop')
    ) {
      return { kind: 'point', cls: 'stop' };
    }
  }
  return null;
}

const round = (v) => Math.round(v);

/** Points as path data: "M x y L x y ...", closed with Z for a ring. */
function pathOf(points, closed) {
  if (!points || points.length < 2) return '';
  let d = `M${round(points[0][0])} ${round(points[0][1])}`;
  for (let i = 1; i < points.length; i += 1) {
    d += `L${round(points[i][0])} ${round(points[i][1])}`;
  }
  return closed ? `${d}Z` : d;
}

/** The box around points: [minX, minY, maxX, maxY]. */
function boxOf(points) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

/**
 * One tile's drawing, in world units from the origin: a path a class (the
 * tunnels apart, drawn faint), the points, and the named streets and areas
 * the names and the words for a point come from.
 *
 * @param {{z: number, x: number, y: number}} tile
 * @param {Record<string, {extent: number, features: object[]}>} layers - decodeTile's answer
 * @param {[number, number]} origin - world units the map measures from
 * @returns {{ key: string, square: [number, number, number, number], paths: Record<string, string>, tunnels: Record<string, string>, points: Array<{cls: string, x: number, y: number, name: string}>, streets: Array<{name: string, cls: string, points: number[][]}>, areas: Array<{name: string, cls: string, rings: number[][][], box: number[]}> }}
 */
export function tileDrawing(tile, layers, origin) {
  const left = tile.x * UNITS - origin[0];
  const top = tile.y * UNITS - origin[1];
  const paths = {};
  const tunnels = {};
  const points = [];
  const streets = [];
  const areas = [];
  const add = (into, cls, d) => {
    if (d) into[cls] = (into[cls] || '') + d;
  };
  for (const name of DRAW_LAYERS) {
    const layer = layers?.[name];
    if (!layer) continue;
    const k = UNITS / (layer.extent || UNITS);
    const place = ([x, y]) => [left + x * k, top + y * k];
    for (const feature of layer.features || []) {
      const what = classify(name, feature);
      if (!what) continue;
      const t = feature.tags || {};
      const label = typeof t.name === 'string' ? t.name.trim() : '';
      if (what.kind === 'area') {
        const rings = [];
        for (const polygon of feature.geometry) {
          for (const ring of polygon) rings.push(ring.map(place));
        }
        add(paths, what.cls, rings.map((r) => pathOf(r, true)).join(''));
        if (label && rings.length) {
          areas.push({
            name: label,
            // The other names a search may know it by.
            also: ['alt_name', 'official_name', 'short_name', 'ref']
              .map((k) => (typeof t[k] === 'string' ? t[k].trim() : ''))
              .filter(Boolean),
            cls: what.cls,
            rings,
            box: boxOf(rings[0]),
          });
        }
      } else if (what.kind === 'line') {
        const into = isTunnel(t) ? tunnels : paths;
        for (const line of feature.geometry) {
          const pts = line.map(place);
          add(into, what.cls, pathOf(pts, false));
          if (label && !isTunnel(t)) {
            streets.push({ name: label, cls: what.cls, points: pts });
          }
        }
      } else {
        for (const [pt] of feature.geometry) {
          const [x, y] = place(pt);
          points.push({ cls: what.cls, x, y, name: label });
        }
      }
    }
  }
  return {
    key: `${tile.z}/${tile.x}/${tile.y}`,
    square: [left, top, left + UNITS, top + UNITS],
    paths,
    tunnels,
    points,
    streets,
    areas,
  };
}

/** How a name ranks when two would overlap: the lower wins. */
const RANK = Object.freeze({
  'road-major': 1,
  station: 2,
  road: 3,
  water: 4,
  green: 4,
  building: 5,
  'road-minor': 6,
  pedestrian: 6,
  plaza: 7,
  path: 8,
  steps: 9,
  crossing: 9,
  waterway: 5,
  rail: 9,
});

/** How far a run of pieces may turn and still carry a name straight along it. */
const STRAIGHT_RAD = (20 * Math.PI) / 180;

/** A label's width on screen, from its letters: a sans-serif's average. */
export const textWidthPx = (text, fontPx) => text.length * fontPx * 0.56;

/**
 * The names that fit the view at this zoom, without two overlapping:
 * a street's name along its longest straight piece, turned to read upright,
 * when the piece is longer than the name; an area's in its middle when its
 * box holds the name; a station's beside it. Each name once a view.
 *
 * @param {ReturnType<typeof tileDrawing>[]} drawings
 * @param {{view: {x: number, y: number, w: number, h: number}, scale: number, fontPx?: number, max?: number, avoid?: Array<{x: number, y: number, r: number}>}} at -
 *   the view in world units and pixels per world unit, and places no name
 *   may cover (the map's dots: world units, a radius in pixels)
 * @returns {Array<{text: string, x: number, y: number, angle: number, cls: string}>}
 */
export function chooseLabels(
  drawings,
  { view, scale, fontPx = 13, max = 60, avoid = [] }
) {
  const inView = (x, y) =>
    x >= view.x && x <= view.x + view.w && y >= view.y && y <= view.y + view.h;
  const candidates = [];
  for (const d of drawings) {
    for (const s of d.streets) {
      // The longest run of nearly straight pieces: a gently curving street
      // is drawn in many short pieces, none as long as its name.
      let best = null;
      const pts = s.points;
      for (let i = 0; i + 1 < pts.length; i += 1) {
        const start = Math.atan2(
          pts[i + 1][1] - pts[i][1],
          pts[i + 1][0] - pts[i][0]
        );
        let j = i + 1;
        while (j + 1 < pts.length) {
          const turn =
            Math.atan2(pts[j + 1][1] - pts[j][1], pts[j + 1][0] - pts[j][0]) -
            start;
          const wrapped = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)));
          if (wrapped > STRAIGHT_RAD) break;
          j += 1;
        }
        const [ax, ay] = pts[i];
        const [bx, by] = pts[j];
        const len = Math.hypot(bx - ax, by - ay);
        const mx = (ax + bx) / 2;
        const my = (ay + by) / 2;
        if (!inView(mx, my)) continue;
        if (!best || len > best.len) best = { len, ax, ay, bx, by, mx, my };
      }
      if (!best) continue;
      let angle =
        (Math.atan2(best.by - best.ay, best.bx - best.ax) * 180) / Math.PI;
      if (angle > 90) angle -= 180;
      if (angle < -90) angle += 180;
      candidates.push({
        text: s.name,
        x: best.mx,
        y: best.my,
        angle,
        cls: s.cls,
        room: best.len * scale,
      });
    }
    for (const a of d.areas) {
      const [x0, y0, x1, y1] = a.box;
      const x = (x0 + x1) / 2;
      const y = (y0 + y1) / 2;
      if (!inView(x, y)) continue;
      candidates.push({
        text: a.name,
        x,
        y,
        angle: 0,
        cls: a.cls,
        room: (x1 - x0) * scale,
        tall: (y1 - y0) * scale,
      });
    }
    for (const p of d.points) {
      if (p.cls !== 'station' || !p.name || !inView(p.x, p.y)) continue;
      // Beside its point, to the right, so the point stays in sight.
      const shift = (textWidthPx(p.name, fontPx) / 2 + fontPx) / scale;
      candidates.push({
        text: p.name,
        x: p.x + shift,
        y: p.y,
        angle: 0,
        cls: 'station',
        room: Infinity,
      });
    }
  }
  candidates.sort(
    (a, b) => (RANK[a.cls] ?? 10) - (RANK[b.cls] ?? 10) || b.room - a.room
  );
  const placed = [];
  const boxes = avoid.map(({ x, y, r }) => {
    const sx = (x - view.x) * scale;
    const sy = (y - view.y) * scale;
    return [sx - r, sy - r, sx + r, sy + r];
  });
  const seen = new Set();
  const pad = 4;
  for (const c of candidates) {
    if (placed.length >= max || seen.has(c.text)) continue;
    const w = textWidthPx(c.text, fontPx);
    if (w + pad * 2 > c.room) continue;
    if (c.tall !== undefined && fontPx * 1.2 > c.tall) continue;
    const sx = (c.x - view.x) * scale;
    const sy = (c.y - view.y) * scale;
    const rad = (c.angle * Math.PI) / 180;
    const hw =
      (Math.abs(Math.cos(rad)) * w + Math.abs(Math.sin(rad)) * fontPx) / 2;
    const hh =
      (Math.abs(Math.sin(rad)) * w + Math.abs(Math.cos(rad)) * fontPx) / 2;
    const box = [sx - hw - pad, sy - hh - pad, sx + hw + pad, sy + hh + pad];
    // A name cut by the view's edge reads as another word ("tage Bay").
    const inside =
      box[0] >= 0 &&
      box[1] >= 0 &&
      box[2] <= view.w * scale &&
      box[3] <= view.h * scale;
    if (!inside) continue;
    if (
      boxes.some(
        (o) => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1]
      )
    ) {
      continue;
    }
    boxes.push(box);
    seen.add(c.text);
    placed.push({ text: c.text, x: c.x, y: c.y, angle: c.angle, cls: c.cls });
  }
  return placed;
}

/** Is the point inside the ring (even-odd)? */
function insideRing([px, py], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function toSegment([px, py], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t =
    len2 === 0
      ? 0
      : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

/** How far around a point its words may look for a street or a building, in meters. */
export const NAME_REACH_M = 30;

/**
 * A point on the map in words: the named building it stands in, else the
 * named street or path nearest it, else the named building nearest it, each
 * within NAME_REACH_M; null when nothing named is that near.
 *
 * @param {[number, number]} point - world units from the origin
 * @param {ReturnType<typeof tileDrawing>[]} drawings
 * @param {[number, number]} origin
 * @returns {{kind: 'in'|'street'|'near', name: string}|null}
 */
export function nameAt(point, drawings, origin) {
  const { lat } = toLatLon(point[0] + origin[0], point[1] + origin[1]);
  const reach = NAME_REACH_M / metersPerUnit(lat);
  for (const d of drawings) {
    for (const a of d.areas) {
      if (a.cls === 'building' && insideRing(point, a.rings[0])) {
        return { kind: 'in', name: a.name };
      }
    }
  }
  let street = null;
  for (const d of drawings) {
    for (const s of d.streets) {
      if (s.cls === 'crossing') continue;
      for (let i = 1; i < s.points.length; i += 1) {
        const m = toSegment(point, s.points[i - 1], s.points[i]);
        if (m <= reach && (!street || m < street.m)) {
          street = { m, name: s.name };
        }
      }
    }
  }
  if (street) return { kind: 'street', name: street.name };
  let near = null;
  for (const d of drawings) {
    for (const a of d.areas) {
      if (a.cls !== 'building') continue;
      const ring = a.rings[0];
      for (let i = 1; i < ring.length; i += 1) {
        const m = toSegment(point, ring[i - 1], ring[i]);
        if (m <= reach && (!near || m < near.m)) near = { m, name: a.name };
      }
    }
  }
  return near ? { kind: 'near', name: near.name } : null;
}

/** A ring's middle that lies inside it: the box's middle, else its vertices' mean, else a vertex. */
function pointIn(ring) {
  const [x0, y0, x1, y1] = boxOf(ring);
  const mid = [(x0 + x1) / 2, (y0 + y1) / 2];
  if (insideRing(mid, ring)) return mid;
  const mean = ring
    .reduce((a, [x, y]) => [a[0] + x, a[1] + y], [0, 0])
    .map((v) => v / ring.length);
  return insideRing(mean, ring) ? mean : ring[0];
}

/**
 * The named things on the map whose names hold every word typed, in any
 * order and any case: buildings and parks by their names, other names and
 * references, streets and paths by theirs. Each name once, buildings first.
 *
 * @param {ReturnType<typeof tileDrawing>[]} drawings
 * @param {string} query
 * @param {number} [max]
 * @returns {Array<{name: string, cls: string, point: [number, number]}>}
 */
export function namesMatching(drawings, query, max = 5) {
  const words = String(query || '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (!words.length) return [];
  const holds = (texts) =>
    words.every((w) => texts.some((t) => t.toLowerCase().includes(w)));
  const found = new Map();
  for (const d of drawings) {
    for (const a of d.areas) {
      if (found.has(a.name) || !holds([a.name, ...(a.also || [])])) continue;
      found.set(a.name, {
        name: a.name,
        cls: a.cls,
        point: pointIn(a.rings[0]),
      });
    }
  }
  for (const d of drawings) {
    for (const s of d.streets) {
      if (found.has(s.name) || !holds([s.name])) continue;
      const mid = s.points[Math.floor(s.points.length / 2)];
      found.set(s.name, { name: s.name, cls: s.cls, point: [...mid] });
    }
  }
  return [...found.values()].slice(0, max);
}
