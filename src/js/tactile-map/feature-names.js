/**
 * What a map's features are called where a person reads them: the editor's
 * rows and the warnings. A point that says what it is (`what`, from
 * feature-kinds.js) says it first: "Cafe: Lobby Espresso", "Bus stop 29405:
 * NE Pacific St", unless the name says it already ("Health Sciences
 * Library"). Else a feature's own name (a street, a building); else what it
 * is, or its class, near the nearest named feature ("Bench near Northeast
 * San Juan Road", "Stairs near Husky Union Building"); else that word
 * alone. A name used twice is numbered from its second use, so every row
 * reads apart.
 *
 * No DOM here: a worker may import this file.
 *
 * @license GPL-3.0-or-later
 */
import { mapClass } from './map-classes.js';

const classWord = (key, own) => mapClass(key, own)?.name || 'Shape';

/** A stop's number as said: "99604;99605" is "99604 and 99605". */
const refWords = (ref) =>
  String(ref)
    .split(';')
    .map((r) => r.trim())
    .filter(Boolean)
    .join(' and ');

/** Does the name already say the word ("Health Sciences Library")? */
function saysItself(name, word) {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'i').test(name);
}

/** What a point is, with a stop's number: "Bus stop 29405", "Cafe". */
function whatWord(f) {
  if (!f.what) return null;
  return f.ref ? `${f.what} ${refWords(f.ref)}` : f.what;
}

/** A point that stands for the feature: its place, its middle, or its box's center. */
export function anchorOf(f) {
  if (Array.isArray(f.at)) return f.at;
  const pts = f.points || f.ring;
  if (!Array.isArray(pts) || pts.length === 0) return null;
  if (f.points) return pts[Math.floor(pts.length / 2)];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [
    (Math.min(...xs) + Math.max(...xs)) / 2,
    (Math.min(...ys) + Math.max(...ys)) / 2,
  ];
}

/** Classes that are not places to name another feature by. */
const NOT_A_PLACE = new Set(['you-are-here', 'destination', 'route']);

function toSegment(p, a, b) {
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
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

function insideRing(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i];
    const b = ring[j];
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    ) {
      inside = !inside;
    }
  }
  return inside;
}

/** How far a point is from a feature: its place, its line, or its outline (0 inside). */
export function distanceTo(f, p) {
  if (Array.isArray(f.at)) return Math.hypot(f.at[0] - p[0], f.at[1] - p[1]);
  const pts = f.points || f.ring;
  if (!Array.isArray(pts) || pts.length === 0) return Infinity;
  if (f.ring && pts.length > 2 && insideRing(p, pts)) return 0;
  const line = f.ring ? [...pts, pts[0]] : pts;
  if (line.length === 1)
    return Math.hypot(line[0][0] - p[0], line[0][1] - p[1]);
  let best = Infinity;
  for (let i = 1; i < line.length; i += 1) {
    best = Math.min(best, toSegment(p, line[i - 1], line[i]));
  }
  return best;
}

/**
 * A finder of the named feature nearest a point, by its own name. A street
 * or railway in a tunnel (`buried`) names nothing over it.
 *
 * @param {object[]} features - a plan's features
 * @returns {(at: [number, number]) => string|null}
 */
export function placeFinder(features = []) {
  const places = features.filter(
    (f) => f.name && !f.buried && !NOT_A_PLACE.has(f.class)
  );
  return (at) => {
    let best = null;
    let bestD = Infinity;
    for (const f of places) {
      const d = distanceTo(f, at);
      if (d < bestD) {
        bestD = d;
        best = f.name;
      }
    }
    return best;
  };
}

/**
 * The names of the features, in their order. Repeats are counted, "(2)",
 * so every row of the editor reads apart; `counted: false` gives the plain
 * names, for a reader who tells repeats apart by their numbers.
 *
 * @param {object[]} features - a plan's features
 * @param {{ counted?: boolean, own?: object[] }} [options] - `own`: the
 *   classes the map made (ownClassesOf), named like the table's
 * @returns {string[]}
 */
export function featureNames(features = [], { counted = true, own = [] } = {}) {
  const nearestName = placeFinder(features);
  const bases = features.map((f) => {
    const what = whatWord(f);
    if (f.name) {
      return what && (f.ref || !saysItself(f.name, f.what))
        ? `${what}: ${f.name}`
        : f.name;
    }
    if (what && f.ref) return what;
    const word = what || classWord(f.class, own);
    const at = anchorOf(f);
    const near = at ? nearestName(at) : null;
    return near ? `${word} near ${near}` : word;
  });
  if (!counted) return bases;
  // A stop's second point and a duplicate are counted after the stop they
  // repeat, so the one a key shows never carries a count.
  const repeats = (f) => Boolean(f?.twin || f?.duplicate);
  const names = new Array(features.length);
  const seen = new Map();
  for (const pass of [false, true]) {
    features.forEach((f, i) => {
      if (repeats(f) !== pass) return;
      const times = (seen.get(bases[i]) || 0) + 1;
      seen.set(bases[i], times);
      names[i] = times === 1 ? bases[i] : `${bases[i]} (${times})`;
    });
  }
  return names;
}
