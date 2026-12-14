/**
 * A map plan into the drawing editor and back by index. A draft's geometry
 * is exact (it came from OpenStreetMap through a projection) and is never
 * re-traced: the editor only decides which features are on and what class
 * each has, and the plan keeps every point.
 *
 * `drawingFromPlan` writes ONE path per feature, in feature order or in the
 * order given (`rowOrder`: what is on before what is off, curbs last), each
 * marked `data-feature="<id>"`, off features included so the editor can
 * switch them on. The analyzer lists a path that carries `data-colour` as
 * one element (its outer ring) whatever its holes, so every path carries
 * it: a stroked loop or an area with holes stays one row, at the feature's
 * index. `applyRowsToPlan` reads the rows back by that index, through the
 * same order; the plan's own order never changes.
 *
 * No DOM here: a worker may import this file.
 *
 * @license GPL-3.0-or-later
 */

import { ringsToPathData, union } from '../ring-geometry.js';
import { activeLibrary } from './symbol-library.js';
import { featureNames } from './feature-names.js';
import { ownClassesOf } from './map-classes.js';
import { numberedName } from './map-numbers.js';
import {
  BUILTIN_SYMBOLS,
  DEFAULT_SETTINGS,
  LEVELS_BY_CLASS,
  strokePolyline,
  symbolMap,
  symbolRings,
} from './levels-svg.js';

const toPts = (pairs) => pairs.map(([x, y]) => ({ x, y }));
const rect = (x0, y0, x1, y1) => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

function escapeAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;');
}

/** The rings that draw one feature, as the levels builder would raise it. */
function ringsOf(f, settings, symbols) {
  const cls = LEVELS_BY_CLASS[f.class] || {};
  if (f.kind === 'line') {
    const width = f.width ?? cls.width ?? 1.5;
    const pieces = strokePolyline(f.points, width);
    return pieces.length ? union(pieces) : [];
  }
  if (f.kind === 'area') {
    return [toPts(f.ring), ...(f.holes || []).map(toPts)];
  }
  if (f.kind === 'point') {
    const key = f.symbol ?? cls.symbol ?? 'circle';
    const shape = symbols[key] || symbols.circle || BUILTIN_SYMBOLS.circle;
    const size = f.size ?? shape.sizeMm ?? settings.symbolSizeMm;
    return symbolRings(shape, size, f.at, f.angle);
  }
  if (f.kind === 'text') {
    const size = f.size ?? settings.titleCharHeightMm;
    const [x, y] = f.at;
    return [
      rect(x, y, x + f.text.length * size * settings.letterAdvance, y + size),
    ];
  }
  if (f.kind === 'channel') {
    const across = settings.tapeWidthMm + settings.channelClearanceMm;
    const [cx, cy] = f.at;
    const half = f.vertical
      ? [across / 2, f.length / 2]
      : [f.length / 2, across / 2];
    return [rect(cx - half[0], cy - half[1], cx + half[0], cy + half[1])];
  }
  return [];
}

/**
 * The plan as a drawing for the editor's map purpose.
 *
 * @param {object} plan
 * @param {object} [settings] - the levels builder's settings (sizes)
 * @returns {string} SVG
 */
export function drawingFromPlan(plan, settings = {}, { order = null } = {}) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const symbols = symbolMap(s.symbols || activeLibrary());
  const w = plan.size.w;
  const h = plan.size.h;
  const all = plan.features || [];
  const names = featureNames(all, { own: ownClassesOf(plan) });
  const rows = order || all.map((_, i) => i);
  const paths = rows.map((i) => {
    const f = all[i];
    const rings = ringsOf(f, s, symbols).filter((r) => r && r.length >= 3);
    const d = ringsToPathData(rings);
    const fillRule = f.kind === 'area' ? ' fill-rule="evenodd"' : '';
    return (
      `<path data-feature="${escapeAttr(f.id)}" data-colour="draft"` +
      ` data-name="${escapeAttr(numberedName(f, names[i]))}"${fillRule} d="${d}"/>`
    );
  });
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" ` +
    `viewBox="0 0 ${w} ${h}">` +
    paths.join('') +
    '</svg>'
  );
}

/**
 * The order the editor lists a plan's features in, as indexes into the
 * plan: what is on first, then what is off, and the curbs last within each
 * (a draft has scores of road edges; a person reads what is on the map
 * before what is not). The plan's order is kept within each group.
 *
 * @param {object[]} features
 * @returns {number[]}
 */
export function rowOrder(features = []) {
  const rank = (f) => (f.on === false ? 2 : 0) + (f.class === 'curb' ? 1 : 0);
  return features
    .map((_, i) => i)
    .sort((a, b) => rank(features[a]) - rank(features[b]) || a - b);
}

/**
 * The editor's rows laid back over the plan by index: a row classed
 * `ignore` switches its feature off (the class kept, so switching it back
 * on restores it); any other class switches it on with that class. A row
 * with an `at` moves its point there (the destination and You are here,
 * dragged in the editor); every other feature's geometry is untouched; the
 * plan returned is new.
 *
 * @param {object} plan
 * @param {Array<{index: number, class: string, at?: [number, number]}>} regions
 * @param {number[]|null} [order] - the rows' order the drawing was written in
 * @returns {object}
 */
export function applyRowsToPlan(plan, regions, order = null) {
  const features = (plan.features || []).map((f) => ({ ...f }));
  for (const region of regions || []) {
    const row = Number(region?.index);
    const i = order && Number.isInteger(row) ? order[row] : row;
    const f = Number.isInteger(i) ? features[i] : null;
    if (!f) continue;
    const cls = typeof region.class === 'string' ? region.class : 'ignore';
    if (cls === 'ignore') {
      f.on = false;
    } else {
      f.on = true;
      f.class = cls;
    }
    if (
      f.kind === 'point' &&
      Array.isArray(region.at) &&
      region.at.length === 2 &&
      region.at.every((v) => Number.isFinite(v))
    ) {
      f.at = [region.at[0], region.at[1]];
    }
  }
  return { ...plan, features };
}

const sameAt = (a, b) =>
  Array.isArray(a) && Array.isArray(b) && a[0] === b[0] && a[1] === b[1];

/**
 * What the editor changed, feature by feature: each feature whose on,
 * class or place differs between the plan opened and the plan applied, by
 * id, with the state it ended in. A draft made again from the same place
 * takes these back by id (`withEdits`).
 *
 * @param {object} before - the plan the editor opened on
 * @param {object} after - the plan Apply made
 * @returns {Array<[string, {on: boolean, class: string, at?: [number, number]}]>}
 */
export function editsBetween(before, after) {
  const was = new Map((before?.features || []).map((f) => [f.id, f]));
  const edits = [];
  for (const f of after?.features || []) {
    const b = f.id ? was.get(f.id) : null;
    if (!b) continue;
    const on = f.on !== false;
    const moved =
      f.kind === 'point' && Array.isArray(f.at) && !sameAt(f.at, b.at);
    if (on === (b.on !== false) && f.class === b.class && !moved) continue;
    const edit = { on, class: f.class };
    if (moved) edit.at = [f.at[0], f.at[1]];
    edits.push([f.id, edit]);
  }
  return edits;
}

/**
 * A plan with the person's edits laid back on by id: on and class, and a
 * point's place unless the ground was measured anew (another scale or
 * plate, where the old millimeters mean somewhere else). Features the
 * edits do not name stay as drafted; the plan returned is new.
 *
 * @param {object} plan
 * @param {Map|Array} edits - `editsBetween`'s pairs, or a Map of them
 * @param {{ withPlaces?: boolean }} [options]
 * @returns {object}
 */
export function withEdits(plan, edits, { withPlaces = true } = {}) {
  const byId = edits instanceof Map ? edits : new Map(edits || []);
  if (!byId.size) return plan;
  const features = (plan.features || []).map((f) => {
    const edit = byId.get(f.id);
    if (!edit) return f;
    const next = { ...f, on: edit.on, class: edit.class };
    if (withPlaces && edit.at && f.kind === 'point') {
      next.at = [edit.at[0], edit.at[1]];
    }
    return next;
  });
  return { ...plan, features };
}
