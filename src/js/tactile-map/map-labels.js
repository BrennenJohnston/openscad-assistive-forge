/**
 * Labels on the map: the name of a named thing on braille label tape at the
 * thing, laid in when the map is built (the plan the editor edits keeps none
 * of them). A point's channel stands beside its symbol, right, left, below,
 * above or at a corner, and takes a name of at most LABEL_CELLS cells. An
 * area's stands inside the area, at its centroid or the nearest place that
 * works, and covers at most half of it. Each keeps 3 mm from every symbol,
 * line, area, title and other channel (BANA 2022 8.5.3; the levels builder's
 * channelKeepClearMm). A thing with no room for its name carries only its
 * number, and the key names it. The lower numbers are placed first, so they
 * get the room.
 *
 * With the Labels switch given (identifiers.js), a thing carries only its
 * number: a braille wedge, a channel for its braille number on tape, or a
 * raised numeral, and its name is in the key; at No labels it carries
 * nothing. Given where the plates are cut, no piece stands across a cut. A number with no room on its thing is
 * handed on for the margin band; with wedges over lines allowed, a wedge
 * first tries its thing once more, over lines and edges, still 3 mm from
 * every symbol, number and channel, and each line it stands over is warned.
 *
 * No DOM here: a worker may import this file.
 *
 * @license GPL-3.0-or-later
 */
import { centroid } from '../ring-geometry.js';
import { keyFor, labelCells, LABEL_CELLS } from './map-key.js';
import { mapClass, ownClassesOf } from './map-classes.js';
import {
  numberedName,
  numberedThings,
  numberNamed,
  withoutNumbers,
} from './map-numbers.js';
import {
  buildLevelRings,
  DEFAULT_SETTINGS,
  LEVELS_BY_CLASS,
  pointSizeMm,
} from './levels-svg.js';
import {
  channelLengthMm,
  crossesSeam,
  identifierBox,
  LABEL_CELL_MM,
  LABEL_END_MM,
  markAt,
  NO_LABELS,
  numberBraille,
  PART_GAP_MM,
  wedgeCells,
} from './identifiers.js';

export { LABEL_CELL_MM, LABEL_END_MM, channelLengthMm };

/** A channel keeps this far inside the plate's edge. */
const EDGE_MM = 2;
/** A channel covers at most this share of the area it stands in. */
export const LABEL_MAX_SHARE = 0.5;
/**
 * The warning for a wedge standing over lines (A11Y): the place, its
 * number, and what a finger following those lines meets.
 */
export const OVER_LINE_SENTENCE = (name, n, classes) => {
  const kinds = [...new Set(classes.map((c) => c.toLowerCase()))].map(
    (k) => `${/^[aeiou]/.test(k) ? 'an' : 'a'} ${k}`
  );
  const listed =
    kinds.length > 1
      ? `${kinds.slice(0, -1).join(', ')} and ${kinds.at(-1)}`
      : kinds[0];
  const them = ['it', 'either'][kinds.length - 1] || 'any of them';
  return `${name}, number ${n}, stands over ${listed}. A finger following ${them} meets the wedge there.`;
};

/** The steps of the search for a place inside an area (mm). */
const GRID_MM = 2;

const rect = (cx, cy, hw, hh) => ({
  x0: cx - hw,
  y0: cy - hh,
  x1: cx + hw,
  y1: cy + hh,
});

function rectRect(a, b) {
  const dx = Math.max(0, b.x0 - a.x1, a.x0 - b.x1);
  const dy = Math.max(0, b.y0 - a.y1, a.y0 - b.y1);
  return Math.hypot(dx, dy);
}

function pointRect([x, y], r) {
  const dx = Math.max(r.x0 - x, 0, x - r.x1);
  const dy = Math.max(r.y0 - y, 0, y - r.y1);
  return Math.hypot(dx, dy);
}

function pointSegment(p, a, b) {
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

/** Whether segments a-b and c-d cross at a point inside both. */
export function segmentsCross(a, b, c, d) {
  const cross = (o, p, q) =>
    (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

const corners = (r) => [
  [r.x0, r.y0],
  [r.x1, r.y0],
  [r.x1, r.y1],
  [r.x0, r.y1],
];

/** How far a segment is from a rectangle; 0 where they meet. */
function segmentRect(a, b, r) {
  if (pointRect(a, r) === 0 || pointRect(b, r) === 0) return 0;
  const c = corners(r);
  for (let i = 0; i < 4; i += 1) {
    if (segmentsCross(a, b, c[i], c[(i + 1) % 4])) return 0;
  }
  return Math.min(
    pointRect(a, r),
    pointRect(b, r),
    ...c.map((p) => pointSegment(p, a, b))
  );
}

function insideRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i];
    const b = ring[j];
    if (
      a[1] > y !== b[1] > y &&
      x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]
    ) {
      inside = !inside;
    }
  }
  return inside;
}

/** The things a channel keeps clear of, from the features that are on. */
function obstaclesOf(plan, s, textBoxes) {
  const out = [];
  const classes = s.classes || {};
  for (const f of plan.features || []) {
    if (f.on === false) continue;
    const cls = classes[f.class] || {};
    if (f.kind === 'point') {
      const h = pointSizeMm(f, s) / 2;
      out.push({ rect: rect(f.at[0], f.at[1], h, h) });
    } else if (f.kind === 'line' && Array.isArray(f.points)) {
      const half = (f.width ?? cls.width ?? 1.5) / 2;
      for (let i = 1; i < f.points.length; i += 1) {
        out.push({ seg: [f.points[i - 1], f.points[i]], half, line: f });
      }
    } else if (f.kind === 'area' && Array.isArray(f.ring)) {
      const level =
        f.level ?? cls.level ?? LEVELS_BY_CLASS[f.class]?.level ?? 1;
      out.push({ ring: f.ring, featureId: f.id, level });
    } else if (f.kind === 'channel' && Array.isArray(f.at)) {
      const across = s.tapeWidthMm + s.channelClearanceMm;
      const half = f.vertical
        ? [across / 2, f.length / 2]
        : [f.length / 2, across / 2];
      out.push({ rect: rect(f.at[0], f.at[1], half[0], half[1]) });
    }
  }
  for (const b of textBoxes || []) {
    out.push({
      rect: { x0: b.x, y0: b.y, x1: b.x + b.width, y1: b.y + b.height },
    });
  }
  return out;
}

function clearance(r, obstacles) {
  let best = Infinity;
  for (const o of obstacles) {
    let d;
    if (o.rect) d = rectRect(r, o.rect);
    else if (o.seg) d = segmentRect(o.seg[0], o.seg[1], r) - o.half;
    else {
      const ring = o.ring;
      if (
        corners(r).some((p) => insideRing(p, ring)) ||
        ring.some((p) => pointRect(p, r) === 0)
      ) {
        d = 0;
      } else {
        d = Infinity;
        for (let i = 0; i < ring.length; i += 1) {
          d = Math.min(d, segmentRect(ring[i], ring[(i + 1) % ring.length], r));
        }
      }
    }
    if (d < best) best = d;
    if (best <= 0) return best;
  }
  return best;
}

function ringArea(ring) {
  let twice = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[(i + 1) % ring.length];
    twice += x0 * y1 - x1 * y0;
  }
  return Math.abs(twice) / 2;
}

/** How far a rectangle inside a ring stands from the ring's edges. */
function edgeClearance(r, ring) {
  if (ring.some((p) => pointRect(p, r) === 0)) return 0;
  let best = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    best = Math.min(best, segmentRect(ring[i], ring[(i + 1) % ring.length], r));
  }
  return best;
}

/**
 * The places a channel may stand inside an area: its centroid, then a grid
 * over its box, nearest the centroid first.
 */
function placesInside(ring, length, across, keep) {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  const x0 = Math.min(...xs) + keep + length / 2;
  const x1 = Math.max(...xs) - keep - length / 2;
  const y0 = Math.min(...ys) + keep + across / 2;
  const y1 = Math.max(...ys) - keep - across / 2;
  if (x1 < x0 || y1 < y0) return [];
  const c = centroid(ring.map(([x, y]) => ({ x, y })));
  const spots = [];
  for (let x = x0; x <= x1 + 1e-9; x += GRID_MM) {
    for (let y = y0; y <= y1 + 1e-9; y += GRID_MM) spots.push([x, y]);
  }
  const away = ([x, y]) => Math.hypot(x - c.x, y - c.y);
  spots.sort((a, b) => away(a) - away(b));
  return [[c.x, c.y], ...spots];
}

/**
 * The places a piece `length` wide and `across` tall may stand beside a
 * symbol: right, left, below, above, then the four corners.
 */
function candidates([x, y], half, length, across, gap) {
  const sideX = half + gap + length / 2;
  const sideY = half + gap + across / 2;
  return [
    [x + sideX, y],
    [x - sideX, y],
    [x, y + sideY],
    [x, y - sideY],
    [x + sideX, y + sideY],
    [x + sideX, y - sideY],
    [x - sideX, y + sideY],
    [x - sideX, y - sideY],
  ];
}

/**
 * The plan with its label channels, the labels, the key that goes with
 * them and the warnings.
 *
 * @param {object} plan
 * @param {object} [settings] - the levels builder's
 * @param {{ grade: string, measured: boolean, of: (text: string) => {cells: number, braille: string, measured: boolean, grade: string} }} [settings.tape] -
 *   the tape measure's view (tape-cells.js); without one the cells are estimated
 * @param {string} [settings.labels] - the Labels switch (identifiers.js
 *   LABEL_STYLES); without it no number is placed and the names go on tape alone
 * @param {{ footMm?: number, angleDeg?: number }} [settings.wedge] - the wedge's dials
 * @param {{ x?: number[], y?: number[] }} [settings.seams] - where the plates
 *   are cut, in the plan's millimeters; without them a piece may stand anywhere
 * @param {boolean} [settings.wedgesOverLines] - with wedges, a number with no
 *   room on its thing may stand on it over lines and edges (warned)
 * @returns {{ plan: object, labels: Array<{featureId: string, number: number, text: string, cells: number, braille: string, measured: boolean, grade: string|null, name: string, inside: boolean}>, key: object, warnings: Array<{code: string, featureId: string, text: string}>, marks: object[], pending: Array<{f: object, number: number, name: string}> }}
 */
export function labelPlan(plan, settings = {}) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  if (s.labels === NO_LABELS) {
    return {
      plan: withoutNumbers(plan),
      labels: [],
      key: { ...keyFor(plan, s), labels: [], numbered: false },
      warnings: [],
      marks: [],
      pending: [],
    };
  }
  const keep = s.channelKeepClearMm;
  const across = s.tapeWidthMm + s.channelClearanceMm;
  const { textBoxes } = buildLevelRings(plan, s);
  const obstacles = obstaclesOf(plan, s, textBoxes);
  const { w, h } = plan.size;

  const inBounds = (r) =>
    r.x0 >= EDGE_MM &&
    r.y0 >= EDGE_MM &&
    r.x1 <= w - EDGE_MM &&
    r.y1 <= h - EDGE_MM &&
    !crossesSeam(r, s.seams);

  // A piece `bw` wide and `bh` tall: a channel, a number, or the two.
  const placeBeside = (f, bw, bh) => {
    const half = pointSizeMm(f, s) / 2;
    for (const [cx, cy] of candidates(f.at, half, bw, bh, keep + 0.2)) {
      const r = rect(cx, cy, bw / 2, bh / 2);
      if (!inBounds(r) || clearance(r, obstacles) < keep) continue;
      obstacles.push({ rect: r });
      return { at: [round(cx), round(cy)], standsOn: 0 };
    }
    return null;
  };

  const placeInside = (f, bw, bh) => {
    const area =
      ringArea(f.ring) -
      (f.holes || []).reduce((sum, hole) => sum + ringArea(hole), 0);
    if (bw * bh > LABEL_MAX_SHARE * area) return null;
    // Its own ring and any area around it hold the piece; what else stands
    // in the area, its holes among them, keeps the piece clear.
    const within = (ring) => f.ring.every((p) => insideRing(p, ring));
    const holding = obstacles.filter(
      (o) => o.ring && (o.featureId === f.id || within(o.ring))
    );
    const others = [
      ...obstacles.filter((o) => !holding.includes(o)),
      ...(f.holes || []).map((ring) => ({ ring })),
    ];
    // A numeral stands on the highest of the areas that hold it.
    const standsOn = Math.max(0, ...holding.map((o) => o.level || 0));
    for (const [cx, cy] of placesInside(f.ring, bw, bh, keep)) {
      const r = rect(cx, cy, bw / 2, bh / 2);
      if (!inBounds(r)) continue;
      if (!corners(r).every((p) => insideRing(p, f.ring))) continue;
      if (edgeClearance(r, f.ring) < keep) continue;
      if (clearance(r, others) < keep) continue;
      obstacles.push({ rect: r });
      return { at: [round(cx), round(cy)], standsOn };
    }
    return null;
  };

  // A wedge on its thing, over the lines and edges there: its middle on the
  // area, or beside the point's symbol; clear of every symbol, number,
  // channel and title, and of every other area but those that hold it.
  const placeOver = (f, bw, bh) => {
    const own = (o) =>
      o.ring &&
      (o.featureId === f.id || f.ring?.every((p) => insideRing(p, o.ring)));
    const hard = obstacles.filter((o) => o.rect);
    const others = obstacles.filter((o) => o.ring && !own(o));
    let spots;
    if (f.kind === 'area') {
      const xs = f.ring.map((p) => p[0]);
      const ys = f.ring.map((p) => p[1]);
      const c = centroid(f.ring.map(([x, y]) => ({ x, y })));
      spots = [];
      for (let x = Math.min(...xs); x <= Math.max(...xs) + 1e-9; x += GRID_MM) {
        for (
          let y = Math.min(...ys);
          y <= Math.max(...ys) + 1e-9;
          y += GRID_MM
        ) {
          if (insideRing([x, y], f.ring)) spots.push([x, y]);
        }
      }
      const away = ([x, y]) => Math.hypot(x - c.x, y - c.y);
      spots.sort((a, b) => away(a) - away(b));
      spots.unshift([c.x, c.y]);
    } else {
      spots = candidates(f.at, pointSizeMm(f, s) / 2, bw, bh, keep + 0.2);
    }
    for (const [cx, cy] of spots) {
      const r = rect(cx, cy, bw / 2, bh / 2);
      if (!inBounds(r)) continue;
      if (f.kind === 'area' && !insideRing([cx, cy], f.ring)) continue;
      if (clearance(r, hard) < keep) continue;
      if (clearance(r, others) <= 0) continue;
      const under = new Map();
      for (const o of obstacles) {
        if (o.seg && segmentRect(o.seg[0], o.seg[1], r) - o.half <= 0) {
          under.set(o.line.id, o.line);
        }
      }
      obstacles.push({ rect: r });
      return {
        at: [round(cx), round(cy)],
        standsOn: 0,
        over: [...under.values()],
      };
    }
    return null;
  };

  // The number over its tape, or either alone.
  const pieceOf = (idBox, length) => {
    if (idBox && length) {
      return {
        w: Math.max(idBox.w, length),
        h: idBox.h + PART_GAP_MM + across,
        idBox,
        length,
      };
    }
    if (idBox) return { w: idBox.w, h: idBox.h, idBox, length: 0 };
    return { w: length, h: across, idBox: null, length };
  };

  // The cells a text takes on tape: the braille translator's count when the
  // settings carry the tape measure (tape-cells.js), the estimate otherwise.
  const measure = s.tape?.of
    ? (text) => s.tape.of(text)
    : (text) => ({
        cells: labelCells(text),
        braille: '',
        measured: false,
        grade: null,
      });

  const style = s.labels || null;
  const numbered = numberNamed(plan);
  const key = keyFor(plan, s);
  const numberOf = new Map(key.numbers.map((n) => [n.featureId, n]));

  const placed = [];
  const pending = [];
  for (const f of numberedThings(plan)) {
    const row = numberOf.get(f.id);
    const cells = measure(f.name).cells;
    // With the switch the name is in the key: the map carries the number.
    const tape =
      !style && (f.kind === 'area' || cells <= LABEL_CELLS)
        ? channelLengthMm(cells)
        : 0;
    const idBox = style
      ? identifierBox(row.number, style, s.wedge, { acrossMm: across })
      : null;
    const tries = [];
    if (idBox && tape) tries.push(pieceOf(idBox, tape));
    if (idBox) tries.push(pieceOf(idBox, 0));
    if (tape) tries.push(pieceOf(null, tape));
    let spot = null;
    let piece = null;
    for (const t of tries) {
      spot =
        f.kind === 'area' ? placeInside(f, t.w, t.h) : placeBeside(f, t.w, t.h);
      if (spot) {
        piece = t;
        break;
      }
    }
    if (!spot && style === 'wedge' && s.wedgesOverLines && idBox) {
      spot = placeOver(f, idBox.w, idBox.h);
      if (spot) piece = pieceOf(idBox, 0);
    }
    if (spot) placed.push({ f, spot, cells, piece, row });
    if (style && !piece?.idBox) {
      pending.push({ f, number: row.number, name: row.name });
    }
  }

  const labels = [];
  const channels = [];
  const marks = [];
  const warnings = [];
  for (const { f, spot, cells, piece, row } of placed) {
    if (spot.over?.length) {
      warnings.push({
        code: 'number-over-line',
        featureId: f.id,
        text: OVER_LINE_SENTENCE(
          row.name,
          row.number,
          spot.over.map(
            (line) =>
              mapClass(line.class, ownClassesOf(plan))?.name || line.class
          )
        ),
      });
    }
    const top = spot.at[1] - piece.h / 2;
    if (piece.idBox) {
      const mark = markAt({
        featureId: f.id,
        number: row.number,
        box: piece.idBox,
        x0: spot.at[0] - piece.idBox.w / 2,
        y0: top,
        where: 'thing',
        standsOn: spot.standsOn,
      });
      marks.push(mark);
      // A number on tape: its channel, and the label to write for it.
      if (mark.channel) {
        labels.push(numberLabel(f, row, mark.channel.length));
        channels.push(numberChannel(f, mark.channel));
      }
    }
    if (!piece.length) continue;
    const m = measure(f.name);
    labels.push({
      featureId: f.id,
      number: row.number,
      text: f.name,
      cells,
      braille: m.braille,
      measured: m.measured,
      grade: m.grade,
      lengthMm: piece.length,
      name: numberedName(row, row.name),
      inside: f.kind === 'area',
    });
    channels.push({
      id: `label-${f.id}`,
      class: 'channel',
      kind: 'channel',
      at: piece.idBox
        ? [spot.at[0], round(top + piece.idBox.h + PART_GAP_MM + across / 2)]
        : spot.at,
      length: piece.length,
      on: true,
    });
  }
  return {
    plan: { ...numbered, features: [...numbered.features, ...channels] },
    labels,
    key: { ...key, labels },
    warnings,
    marks,
    pending,
  };
}

function round(v) {
  return Math.round(v * 1000) / 1000;
}

/**
 * The label a number on tape takes: its braille number, the number sign
 * and the digits, the same in either grade.
 *
 * @param {object} f - the thing
 * @param {{number: number, name: string}} row - its key row
 * @param {number} lengthMm - its channel's length
 */
export function numberLabel(f, row, lengthMm) {
  return {
    featureId: f.id,
    number: row.number,
    text: `#${row.number}`,
    cells: wedgeCells(row.number).length,
    braille: numberBraille(row.number),
    measured: true,
    grade: null,
    lengthMm,
    name: numberedName(row, row.name),
    inside: f.kind === 'area',
  };
}

/** The channel feature for a number on tape, from its mark's channel. */
export function numberChannel(f, channel) {
  return {
    id: `label-${f.id}`,
    class: 'channel',
    kind: 'channel',
    at: [round(channel.x), round(channel.y)],
    length: channel.length,
    on: true,
  };
}
