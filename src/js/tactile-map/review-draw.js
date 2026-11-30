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

/** A compass word shortened as street maps print it, first or last in a name. */
const COMPASS_SHORT = Object.freeze({
  North: 'N',
  South: 'S',
  East: 'E',
  West: 'W',
  Northeast: 'NE',
  Northwest: 'NW',
  Southeast: 'SE',
  Southwest: 'SW',
});

/** A street's type word shortened, last in its name or before a compass word. */
const TYPE_SHORT = Object.freeze({
  Avenue: 'Ave',
  Boulevard: 'Blvd',
  Court: 'Ct',
  Drive: 'Dr',
  Lane: 'Ln',
  Parkway: 'Pkwy',
  Place: 'Pl',
  Road: 'Rd',
  Street: 'St',
});

/**
 * A street's name as the picture draws it, in the short forms street maps
 * print: "Montlake Boulevard Northeast" is "Montlake Blvd NE". Only a compass
 * word first or last and the type word at the end are shortened, so a word
 * that is part of the name itself stays whole. Everything said or listed
 * keeps the full name.
 *
 * @param {string} name
 * @returns {string}
 */
export function shortStreetName(name) {
  const words = String(name).split(' ');
  if (words.length < 2) return name;
  const last = words.length - 1;
  if (COMPASS_SHORT[words[0]]) words[0] = COMPASS_SHORT[words[0]];
  let type = last;
  if (COMPASS_SHORT[words[last]]) {
    words[last] = COMPASS_SHORT[words[last]];
    type = last - 1;
  }
  if (type > 0 && TYPE_SHORT[words[type]])
    words[type] = TYPE_SHORT[words[type]];
  return words.join(' ');
}

/** How many of a street's longest straight runs are offered for its name. */
const RUNS_TRIED = 3;

/** How near two ends of one street's pieces are to count as one point. */
const JOIN_UNITS = 1;

/**
 * One street's pieces joined end to end where their ends meet: the map data
 * splits a street at every junction and bridge, so no single piece is as
 * long as its name.
 *
 * @param {Array<Array<[number, number]>>} pieces
 * @returns {Array<Array<[number, number]>>}
 */
export function joinPieces(pieces) {
  const left = pieces.filter((p) => p.length > 1).map((p) => [...p]);
  const near = (a, b) =>
    Math.abs(a[0] - b[0]) <= JOIN_UNITS && Math.abs(a[1] - b[1]) <= JOIN_UNITS;
  const lines = [];
  while (left.length) {
    let line = left.pop();
    for (let grew = true; grew; ) {
      grew = false;
      for (let i = 0; i < left.length; i += 1) {
        const p = left[i];
        const head = line[0];
        const tail = line[line.length - 1];
        if (near(tail, p[0])) line = line.concat(p.slice(1));
        else if (near(tail, p[p.length - 1])) {
          line = line.concat(p.slice(0, -1).reverse());
        } else if (near(head, p[p.length - 1])) line = p.concat(line.slice(1));
        else if (near(head, p[0]))
          line = [...p].reverse().concat(line.slice(1));
        else continue;
        left.splice(i, 1);
        grew = true;
        break;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** One street's lines, its pieces joined: the streets of a drawing by name. */
function streetLines(streets) {
  const byName = new Map();
  for (const s of streets) {
    const key = `${s.cls}:${s.name}`;
    if (!byName.has(key)) byName.set(key, { ...s, pieces: [] });
    byName.get(key).pieces.push(s.points);
  }
  const out = [];
  for (const s of byName.values()) {
    for (const points of joinPieces(s.pieces)) {
      out.push({ name: s.name, cls: s.cls, points });
    }
  }
  return out;
}

/** A label's width on screen, from its letters: a sans-serif's average. */
export const textWidthPx = (text, fontPx) => text.length * fontPx * 0.56;

/**
 * The names that fit the view at this zoom, without two overlapping:
 * a street's name along one of its longest nearly straight runs, turned to
 * read upright, when the run is longer than the name; an area's in its
 * middle when its box holds the name; a station's beside it. Each name once
 * a view.
 *
 * @param {ReturnType<typeof tileDrawing>[]} drawings
 * @param {{view: {x: number, y: number, w: number, h: number}, scale: number, fontPx?: number, max?: number, avoid?: Array<{x: number, y: number, r: number}>, blocked?: Array<[number, number, number, number]>}} at -
 *   the view in world units and pixels per world unit, and places no name
 *   may cover: the map's dots (world units, a radius in pixels) and boxes
 *   over the picture (its credit: left, top, right, bottom in pixels from
 *   the view's corner)
 * @returns {Array<{text: string, x: number, y: number, angle: number, cls: string}>}
 */
export function chooseLabels(
  drawings,
  { view, scale, fontPx = 13, max = 60, avoid = [], blocked = [] }
) {
  const inView = (x, y) =>
    x >= view.x && x <= view.x + view.w && y >= view.y && y <= view.y + view.h;
  // A station's name starts clear of a dot that may stand on its point.
  const clearPx = Math.max(fontPx, ...avoid.map((o) => o.r)) + 6;
  const candidates = [];
  for (const d of drawings) {
    for (const s of streetLines(d.streets)) {
      // Runs of nearly straight pieces: a gently curving street is drawn in
      // many short pieces, none as long as its name. The longest few, each
      // offered at its middle and a quarter from either end, so a dot on the
      // street does not cost it its name.
      const runs = [];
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
        runs.push({ len: Math.hypot(bx - ax, by - ay), ax, ay, bx, by });
      }
      runs.sort((a, b) => b.len - a.len);
      for (const run of runs.slice(0, RUNS_TRIED)) {
        let angle =
          (Math.atan2(run.by - run.ay, run.bx - run.ax) * 180) / Math.PI;
        if (angle > 90) angle -= 180;
        if (angle < -90) angle += 180;
        for (const t of [0.5, 0.25, 0.75]) {
          const x = run.ax + (run.bx - run.ax) * t;
          const y = run.ay + (run.by - run.ay) * t;
          if (!inView(x, y)) continue;
          candidates.push({
            text: shortStreetName(s.name),
            x,
            y,
            angle,
            cls: s.cls,
            room: 2 * Math.min(t, 1 - t) * run.len * scale,
          });
        }
      }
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
      // Beside its point, so the point stays in sight: to the right, to the
      // left, then under it or over it where neither side has room.
      const across = (textWidthPx(p.name, fontPx) / 2 + clearPx) / scale;
      const down = (fontPx / 2 + clearPx) / scale;
      for (const [dx, dy] of [
        [across, 0],
        [-across, 0],
        [0, down],
        [0, -down],
      ]) {
        candidates.push({
          text: p.name,
          x: p.x + dx,
          y: p.y + dy,
          angle: 0,
          cls: 'station',
          room: Infinity,
        });
      }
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
  boxes.push(...blocked);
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
