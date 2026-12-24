/**
 * The outline of a drawn line: a polyline and a width in, closed loops out.
 *
 * The loops are meant for a NonZero union, which is what makes them right.
 * Each side of the line is walked edge by edge, and wherever the side folds
 * back on itself it passes through the line's own corner, so the loops add up
 * to one rectangle per edge plus one wedge per corner, all turning the same
 * way. Nothing can cancel out: a line that crosses itself, or one wider than
 * the shape it draws, stays solid.
 *
 * Joins and caps are the SVG ones, with the SVG defaults: a corner is mitered
 * up to a limit of 4 and cut off past it, and an end is flat.
 *
 * No DOM and no clipper here: the caller owns the union.
 *
 * @license GPL-3.0-or-later
 */

/** The turn one straight piece of a round join or cap covers, in radians. */
const ARC_STEP = Math.PI / 24;

const isSame = (a, b) =>
  Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9;

/** The points of an arc around c, both ends left out. */
function arcPoints(c, radius, from, sweep) {
  const steps = Math.ceil(Math.abs(sweep) / ARC_STEP - 1e-9);
  const out = [];
  for (let s = 1; s < steps; s++) {
    const angle = from + (sweep * s) / steps;
    out.push({
      x: c.x + radius * Math.cos(angle),
      y: c.y + radius * Math.sin(angle),
    });
  }
  return out;
}

/** Each edge's direction and its normal on the side being walked. */
function edgesOf(points, closed) {
  const edges = [];
  const count = closed ? points.length : points.length - 1;
  for (let i = 0; i < count; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const dx = (b.x - a.x) / len;
    const dy = (b.y - a.y) / len;
    edges.push({ a, b, dx, dy, nx: dy, ny: -dx });
  }
  return edges;
}

/** What one side of the line does at the corner between two edges. */
function joinPoints(edge, next, half, join, miterLimit) {
  const corner = edge.b;
  const cross = edge.dx * next.dy - edge.dy * next.dx;
  const dot = edge.dx * next.dx + edge.dy * next.dy;
  // The inside of the turn, or a turn straight back.
  if (cross <= 0) return dot > 0 && cross > -1e-12 ? [] : [corner];

  const turn = Math.atan2(cross, dot);
  // A curve arrives as many small turns. Whatever the join is called, their
  // corners belong to the curve, and the point of a small turn is on it.
  const isCurve = turn <= ARC_STEP;
  const reach = 1 / Math.sqrt(Math.max((1 + dot) / 2, 1e-12));
  if (isCurve || (join === 'miter' && reach <= miterLimit)) {
    const k = half / (1 + dot);
    return [
      {
        x: corner.x + (edge.nx + next.nx) * k,
        y: corner.y + (edge.ny + next.ny) * k,
      },
    ];
  }
  if (join === 'round') {
    return arcPoints(corner, half, Math.atan2(edge.ny, edge.nx), turn);
  }
  return [];
}

/** One side of the line, walked in the points' own order. */
function sideOf(points, closed, half, options) {
  const { join, miterLimit } = options;
  const edges = edgesOf(points, closed);
  const out = [];
  edges.forEach((edge, i) => {
    const { a, b, nx, ny } = edge;
    out.push(
      { x: a.x + nx * half, y: a.y + ny * half },
      { x: b.x + nx * half, y: b.y + ny * half }
    );
    const next = edges[i + 1] || (closed ? edges[0] : null);
    if (next) out.push(...joinPoints(edge, next, half, join, miterLimit));
  });
  return out;
}

/** The end of an open line, from one side around to the other. */
function capPoints(edge, half, cap) {
  const { b, dx, dy, nx, ny } = edge;
  if (cap === 'round') {
    return arcPoints(b, half, Math.atan2(ny, nx), Math.PI);
  }
  if (cap !== 'square') return [];
  return [
    { x: b.x + (nx + dx) * half, y: b.y + (ny + dy) * half },
    { x: b.x + (dx - nx) * half, y: b.y + (dy - ny) * half },
  ];
}

/** A line with no length: a dot, when its ends reach out at all. */
function dotLoops(c, half, cap) {
  if (cap === 'round') {
    return [[{ x: c.x + half, y: c.y }, ...arcPoints(c, half, 0, 2 * Math.PI)]];
  }
  if (cap !== 'square') return [];
  return [
    [
      { x: c.x - half, y: c.y - half },
      { x: c.x + half, y: c.y - half },
      { x: c.x + half, y: c.y + half },
      { x: c.x - half, y: c.y + half },
    ],
  ];
}

/**
 * The outline of a line of the given width, as loops for a NonZero union.
 *
 * @param {Array<{x: number, y: number}>} points - The line's corners in order
 * @param {boolean} closed - Whether the last corner joins the first
 * @param {number} width
 * @param {object} [options]
 * @param {string} [options.cap='butt'] - butt, round or square
 * @param {string} [options.join='miter'] - miter, round or bevel
 * @param {number} [options.miterLimit=4]
 * @returns {Array<Array<{x: number, y: number}>>}
 */
export function strokeLoops(points, closed, width, options = {}) {
  const { cap = 'butt', join = 'miter', miterLimit = 4 } = options;
  if (!Array.isArray(points) || !(width > 0)) return [];
  const corners = points.filter((p, i) => i === 0 || !isSame(p, points[i - 1]));
  if (closed && corners.length > 1 && isSame(corners[0], corners.at(-1))) {
    corners.pop();
  }
  const half = width / 2;
  if (corners.length === 0) return [];
  if (corners.length === 1) return dotLoops(corners[0], half, cap);

  const back = [...corners].reverse();
  const sides = { join, miterLimit };
  // Two corners and a closing edge are one line walked twice.
  if (closed && corners.length > 2) {
    return [
      sideOf(corners, true, half, sides),
      sideOf(back, true, half, sides),
    ];
  }
  const lastOf = (line) => edgesOf(line.slice(-2), false)[0];
  return [
    [
      ...sideOf(corners, false, half, sides),
      ...capPoints(lastOf(corners), half, cap),
      ...sideOf(back, false, half, sides),
      ...capPoints(lastOf(back), half, cap),
    ],
  ];
}
