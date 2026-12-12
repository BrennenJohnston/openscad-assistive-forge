/**
 * Lines that touch, told apart.
 *
 * A line drawing's ink is often one connected piece: every wire of a circuit
 * diagram, every wall of a floor plan. Traced as it is, that piece is one
 * shape, and a person can give it one class only. Here it comes apart into
 * the lines a person would name:
 *
 *   - A line runs on through a crossing, and through a T it is the bar of.
 *   - A line ends at a T it is the stem of, on the middle of the bar, so the
 *     two stay joined whatever widths they are drawn at later.
 *   - A dot where lines meet is a shape of its own, over the lines through
 *     it: in a circuit diagram the dot is what says the lines are joined.
 *   - A part drawn solid (a diode's triangle) is a shape of its own, and the
 *     lines end at it. So is a tangle (a word written over a line), but a
 *     line that runs straight through one runs on.
 *   - A line that stops just short of another, pointing straight at it, is
 *     joined to it first: a break a scan or a careless hand left.
 *
 * Each line comes back as a clean band along its own middle, through the
 * places where it meets others, so lines overlap where they cross. The
 * bands are what keeps a later centerline free of stubs: a piece cut out of
 * the ink along the nearest line carries the meeting place's corners with
 * it, and its middle grows a branch into each.
 *
 * Small pieces of ink (lettering), pieces that are one line only and
 * filled shapes (a face drawn solid) are left exactly as they were.
 *
 * Pure arithmetic over a mask, no DOM: it runs in the trace worker.
 *
 * @license GPL-3.0-or-later
 */

/** A piece of ink shorter than this on its long side is left alone. */
export const SEPARATE_MIN_SIDE_PX = 40;

/**
 * The same at a known print size: ink shorter than this is lettering or a
 * small mark, which stays the one shape it was traced as.
 */
export const SEPARATE_MIN_SIDE_MM = 15;

/** A picture that would come apart into more pieces than this stays whole. */
export const SEPARATE_MAX_PIECES = 400;

/** A place where more lines than this meet is a tangle, not a joint. */
const MANY_LINES = 12;

/** A stroke shorter than this many of its own widths is its tangle's. */
const STROKE_WIDTHS = 10;

/**
 * A piece of ink that covers more than this share of its own box is a
 * filled shape, not lines: a face drawn solid covers 0.72, a heavy outline
 * with its leads 0.31, a circuit diagram 0.06.
 */
const FILLED_SHARE = 0.45;

/**
 * A place on a line's middle this many half widths from the paper may be
 * more than line: a dot where lines meet, or a part drawn solid. A plain
 * crossing's middle is 1.4 half widths from the paper.
 */
const THICK_HALF_WIDTHS = 2.2;

/**
 * A thick place is a dot or a solid part when it stands this far out of the
 * lines around it, and is no longer than this many of its own widths: a
 * heavy outline among thin wires is thick all along, and is a line.
 */
const STANDS_OUT = 1.6;
const LONG_WIDTHS = 3;

/** A dot where lines meet is at most this many of their half widths. */
const DOT_HALF_WIDTHS = 6;

/**
 * A line that stops within this many of its own widths of another is joined
 * to it, when one of the two is this many widths long or more: the strokes
 * of large lettering point at each other across gaps as small.
 */
const GAP_WIDTHS = 1.5;
const LONG_LINE_WIDTHS = 20;

/** Two lines within this many degrees of facing each other are one line. */
const STRAIGHT_DEGREES = 28;

/** A band is at most this many half widths wide at any point of its line. */
const BAND_HALF_WIDTHS = 1.5;
/** A line may bend this far through a place where a third line ends. */
const BEND_DEGREES = 55;
/** ... when it bends this much less than either does toward the third. */
const CLEARLY_DEGREES = 20;

/**
 * Take the lines of a mask apart.
 *
 * @param {Uint8Array|Uint8ClampedArray} mask - One byte per pixel, non-zero is ink
 * @param {number} width
 * @param {number} height
 * @param {object} [options]
 * @param {number} [options.minSidePx] - Ink pieces shorter than this stay whole
 * @param {number} [options.maxPieces] - More pieces than this: nothing comes apart
 * @returns {{pieces: Array<{kind: 'line'|'dot'|'solid', x: number, y: number,
 *   width: number, height: number, cells: Int32Array}>, rest: Uint8Array,
 *   counts: {lines: number, dots: number, solids: number}, gaps: number,
 *   tooMany: boolean}}
 *   Each piece is
 *   its own box of the picture, `x` and `y` the box's top left corner there
 *   (the box has a margin, so they may be -1) and `cells` its ink in the
 *   box (`pieceMask` draws it); `rest` is the ink that stayed together, the
 *   size of the picture; `gaps` counts the small gaps joined; `tooMany` says
 *   the pieces went over `maxPieces`, so nothing was touched
 */
export function separateLines(mask, width, height, options = {}) {
  const minSide =
    options.minSidePx > 0 ? options.minSidePx : SEPARATE_MIN_SIDE_PX;
  const maxPieces =
    options.maxPieces > 0 ? options.maxPieces : SEPARATE_MAX_PIECES;
  const W = width + 2;
  const H = height + 2;
  const N = W * H;
  const around = [-W, -W + 1, 1, W + 1, W, W - 1, -1, -W - 1];
  const stack = [];
  let ink = readInk(mask, width, height, minSide);
  const gaps = ink ? gapsOf(ink, W, H) : [];
  let drawn = mask;
  if (gaps.length) {
    drawn = Uint8Array.from(mask, (v) => (v ? 1 : 0));
    for (const cells of gaps) {
      for (const k of cells) {
        const x = k % W;
        drawn[((k - x) / W - 1) * width + x - 1] = 1;
      }
    }
    ink = readInk(drawn, width, height, minSide);
  }
  const nothing = (tooMany = false) => ({
    pieces: [],
    rest: Uint8Array.from(tooMany ? mask : drawn, (v) => (v ? 1 : 0)),
    counts: { lines: 0, dots: 0, solids: 0 },
    gaps: tooMany ? 0 : gaps.length,
    tooMany,
  });
  if (!ink) return nothing();
  const { comp, comps, work, dt, sk, half } = ink;

  const discOver = (cx, cy, radius, visit) => {
    const r2 = radius * radius;
    const y0 = Math.max(1, Math.ceil(cy - radius));
    const y1 = Math.min(H - 2, Math.floor(cy + radius));
    const x0 = Math.max(1, Math.ceil(cx - radius));
    const x1 = Math.min(W - 2, Math.floor(cx + radius));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= r2) visit(y * W + x);
      }
    }
  };
  const xOf = (i) => i % W;
  const yOf = (i) => (i - (i % W)) / W;
  const groupsOf = (test) => {
    const into = new Int32Array(N).fill(-1);
    const groups = [];
    for (let i = 0; i < N; i++) {
      if (!test(i) || into[i] >= 0) continue;
      const cells = [];
      into[i] = groups.length;
      stack.push(i);
      while (stack.length) {
        const k = stack.pop();
        cells.push(k);
        for (const d of around) {
          const j = k + d;
          if (test(j) && into[j] < 0) {
            into[j] = groups.length;
            stack.push(j);
          }
        }
      }
      groups.push(cells);
    }
    return { into, groups };
  };

  // Thick places on the middle lines that stand out of the lines around
  // them: dots where lines meet, and solid parts.
  const thick = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (sk[i] && dt[i] > THICK_HALF_WIDTHS * half[comp[i]]) thick[i] = 1;
  }
  const places = [];
  const reached = new Int32Array(N).fill(-1);
  groupsOf((i) => thick[i] === 1).groups.forEach((cells, at) => {
    let top = 0;
    let minX = W;
    let minY = H;
    let maxX = 0;
    let maxY = 0;
    for (const k of cells) {
      if (dt[k] > top) top = dt[k];
      minX = Math.min(minX, xOf(k));
      maxX = Math.max(maxX, xOf(k));
      minY = Math.min(minY, yOf(k));
      maxY = Math.max(maxY, yOf(k));
      reached[k] = at;
    }
    if (Math.max(maxX - minX, maxY - minY) > LONG_WIDTHS * 2 * top) return;
    const near = [];
    let frontier = cells;
    for (let step = 0; step < 3 * top + 4 && frontier.length; step++) {
      const next = [];
      for (const k of frontier) {
        for (const d of around) {
          const j = k + d;
          if (sk[j] && reached[j] !== at) {
            reached[j] = at;
            near.push(dt[j]);
            next.push(j);
          }
        }
      }
      frontier = next;
    }
    near.sort((p, q) => p - q);
    const lines = near.length
      ? Math.max(1, near[near.length >> 1])
      : half[comp[cells[0]]];
    if (top >= STANDS_OUT * lines) places.push({ cells, top, solid: false });
  });

  // The middle lines outside the solid parts, the places they meet, and the
  // runs between those places.
  const solidOf = new Int32Array(N).fill(-1);
  const walked = new Int32Array(N);
  let walk = 0;
  const layOut = () => {
    const line = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (sk[i] && solidOf[i] < 0) line[i] = 1;
    const zone = new Uint8Array(N);
    // The middle lines within `radius` of a cell, followed out from it.
    const claim = (from, radius) => {
      walk += 1;
      const cx = xOf(from);
      const cy = yOf(from);
      const queue = [from];
      walked[from] = walk;
      for (let n = 0; n < queue.length; n++) {
        zone[queue[n]] = 1;
        for (const d of around) {
          const j = queue[n] + d;
          if (!line[j] || walked[j] === walk) continue;
          if ((xOf(j) - cx) ** 2 + (yOf(j) - cy) ** 2 > radius * radius)
            continue;
          walked[j] = walk;
          queue.push(j);
        }
      }
    };
    for (const place of places) {
      if (place.solid) continue;
      for (const k of place.cells) if (line[k]) claim(k, dt[k] + 1);
    }
    for (let i = 0; i < N; i++) {
      if (!line[i]) continue;
      let ways = 0;
      for (let k = 0; k < 8; k++) {
        if (!line[i + around[k]] && line[i + around[(k + 1) % 8]]) ways++;
      }
      if (ways >= 3) claim(i, 1.5 * dt[i] + 1);
    }
    const { into: zoneOf, groups: zones } = groupsOf((i) => zone[i] === 1);
    const { into: branchOf, groups: branches } = groupsOf(
      (i) => line[i] === 1 && !zone[i]
    );
    // Each run's own half width: the middle value along it.
    const own = branches.map((cells) => {
      const list = cells.map((k) => dt[k]).sort((p, q) => p - q);
      return {
        half: Math.max(1, list[list.length >> 1]),
        tapers: list[list.length >> 2] < 0.5 * list[(3 * list.length) >> 2],
      };
    });
    return { zoneOf, zones, branchOf, branches, own };
  };
  /**
   * The whole of a thick place: its ink at least `core` from the paper, and
   * the ink within `core` of that. The lines that reach it, thinner than
   * `core`, are no part of it.
   */
  const wholeOf = (place, core) => {
    const c = comp[place.cells[0]];
    const at = places.indexOf(place);
    const inner = place.cells.filter((k) => dt[k] >= core);
    for (const k of inner) reached[k] = -2 - at;
    let minX = W;
    let minY = H;
    let maxX = 0;
    let maxY = 0;
    for (let n = 0; n < inner.length; n++) {
      const x = xOf(inner[n]);
      const y = yOf(inner[n]);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (const d of around) {
        const j = inner[n] + d;
        if (work[j] && dt[j] >= core && reached[j] !== -2 - at) {
          reached[j] = -2 - at;
          inner.push(j);
        }
      }
    }
    if (!inner.length) return [];
    // Distances from that inner ink, over its own box and a margin.
    const margin = Math.ceil(core) + 1;
    const x0 = Math.max(1, minX - margin);
    const y0 = Math.max(1, minY - margin);
    const bw = Math.min(W - 2, maxX + margin) - x0 + 1;
    const bh = Math.min(H - 2, maxY + margin) - y0 + 1;
    const away = new Float32Array(bw * bh).fill(Infinity);
    for (const k of inner) away[(yOf(k) - y0) * bw + xOf(k) - x0] = 0;
    const at2 = (x, y) =>
      x < 0 || y < 0 || x >= bw || y >= bh ? Infinity : away[y * bw + x];
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const i = y * bw + x;
        if (!away[i]) continue;
        away[i] = Math.min(
          away[i],
          at2(x - 1, y) + 1,
          at2(x, y - 1) + 1,
          at2(x - 1, y - 1) + Math.SQRT2,
          at2(x + 1, y - 1) + Math.SQRT2
        );
      }
    }
    const whole = [];
    for (let y = bh - 1; y >= 0; y--) {
      for (let x = bw - 1; x >= 0; x--) {
        const i = y * bw + x;
        if (away[i]) {
          away[i] = Math.min(
            away[i],
            at2(x + 1, y) + 1,
            at2(x, y + 1) + 1,
            at2(x + 1, y + 1) + Math.SQRT2,
            at2(x - 1, y + 1) + Math.SQRT2
          );
        }
        const j = (y + y0) * W + x + x0;
        if (away[i] <= core && work[j] && comp[j] === c) whole.push(j);
      }
    }
    return whole;
  };
  let laid = layOut();
  // A dot is where three lines or more meet, and a few line widths across:
  // the lines run on through it. Any other thick place is a solid part (a
  // diode's triangle between its two leads, an arrowhead), and lines end at
  // it.
  const solids = [];
  for (const place of places) {
    const z = laid.zoneOf[place.cells[0]];
    const coming = new Set();
    for (const k of laid.zones[z] || []) {
      for (const d of around) {
        const b = laid.branchOf[k + d];
        if (b >= 0) coming.add(b);
      }
    }
    const halves = [...coming]
      .filter(
        (b) =>
          !laid.own[b].tapers && laid.branches[b].length >= 3 * laid.own[b].half
      )
      .map((b) => laid.own[b].half)
      .sort((p, q) => p - q);
    const lines = halves.length
      ? halves[halves.length >> 1]
      : half[comp[place.cells[0]]];
    place.whole = wholeOf(place, Math.min(1.5 * lines + 1, place.top - 0.5));
    if (halves.length >= 3 && place.top <= DOT_HALF_WIDTHS * lines) continue;
    place.solid = true;
    for (const j of place.whole) {
      if (solidOf[j] < 0) solidOf[j] = solids.length;
    }
    solids.push({ comp: comp[place.cells[0]] });
  }
  if (solids.length) laid = layOut();
  const { zoneOf, zones, branchOf, branches, own } = laid;

  const zoneCenter = zones.map((cells) => {
    let sx = 0;
    let sy = 0;
    for (const k of cells) {
      sx += xOf(k);
      sy += yOf(k);
    }
    return [sx / cells.length, sy / cells.length];
  });
  const zoneWidth = zones.map((cells) => {
    let top = 1;
    for (const k of cells) if (dt[k] > top) top = dt[k];
    return top;
  });
  const dotsOfZone = zones.map(() => []);
  for (const place of places) {
    if (place.solid) continue;
    const z = zoneOf[place.cells[0]];
    if (z >= 0) dotsOfZone[z].push(place);
  }

  // Where each line meets a place, and which way it leaves it. A place where
  // more lines meet than a drawing's lines do (a word written over a line,
  // hatching) is a tangle: one solid part with the short strokes out of it.
  const touching = branches.map((cells) => {
    const contacts = new Map();
    let atSolid = false;
    for (const k of cells) {
      for (const d of around) {
        const j = k + d;
        if (zoneOf[j] >= 0) {
          if (!contacts.has(zoneOf[j])) contacts.set(zoneOf[j], []);
          contacts.get(zoneOf[j]).push(k);
        }
        if (solidOf[j] >= 0) atSolid = true;
      }
    }
    return { contacts, atSolid };
  });
  const reaching = zones.map(() => 0);
  for (const { contacts } of touching) {
    for (const z of contacts.keys()) reaching[z] += 1;
  }
  // A place where hundreds meet is a photo's grain, and slow to read.
  if (reaching.some((n) => n > maxPieces)) return nothing(true);
  const tangle = zones.map((_, z) => reaching[z] > MANY_LINES);
  const stroke = branches.map(
    (cells, b) =>
      [...touching[b].contacts.keys()].some((z) => tangle[z]) &&
      cells.length < STROKE_WIDTHS * (2 * own[b].half - 1)
  );
  const meets = zones.map(() => []);
  const ends = branches.map(() => 0);
  const local = branches.map(() => 1);
  const atSolidOnly = branches.map(() => false);
  branches.forEach((cells, b) => {
    const { contacts, atSolid } = touching[b];
    if (atSolid) ends[b] += 1;
    atSolidOnly[b] = atSolid && contacts.size === 0;
    for (const [z, from] of contacts) {
      local[b] = Math.max(local[b], zoneWidth[z]);
      // Far enough to read the way the line leaves, near enough that the
      // next corner along it does not turn the reading.
      const reach = Math.round(1.5 * zoneWidth[z] + 4);
      // A loop back to the same place touches it at its two ends.
      const groups = [];
      for (const k of from) {
        const near = groups.find((list) =>
          list.some(
            (q) =>
              Math.abs(xOf(q) - xOf(k)) <= 2 && Math.abs(yOf(q) - yOf(k)) <= 2
          )
        );
        if (near) near.push(k);
        else groups.push([k]);
      }
      for (const group of groups) {
        const seen = new Set(group);
        let frontier = group;
        let far = group[0];
        for (let step = 0; step < reach && frontier.length; step++) {
          const next = [];
          for (const k of frontier) {
            for (const d of around) {
              const j = k + d;
              if (branchOf[j] === b && !seen.has(j)) {
                seen.add(j);
                next.push(j);
                far = j;
              }
            }
          }
          frontier = next;
        }
        const [zx, zy] = zoneCenter[z];
        const dx = xOf(far) - zx;
        const dy = yOf(far) - zy;
        const len = Math.hypot(dx, dy) || 1;
        ends[b] += 1;
        // The way the line runs into the place: its own heading there.
        const hx = xOf(group[0]) - xOf(far);
        const hy = yOf(group[0]) - yOf(far);
        const span = Math.hypot(hx, hy) || 1;
        meets[z].push({
          branch: b,
          cell: group[0],
          dir: [dx / len, dy / len],
          heading: [hx / span, hy / span],
        });
      }
    }
  });

  // A short dead end is a whisker the thinning left in a corner, not a line;
  // so is a dead end out of a solid part that narrows to nothing, its corner.
  const whisker = branches.map((cells, b) => {
    if (ends[b] !== 1) return false;
    if (atSolidOnly[b]) return own[b].tapers || cells.length < 6 * own[b].half;
    return cells.length < 1.5 * local[b] + 2;
  });

  /** Whether the straight run between two points stays on its ink. */
  const onInk = (c, x0, y0, x1, y1) => {
    const whole = Math.hypot(x1 - x0, y1 - y0);
    for (let s = 0; s <= whole; s += 0.5) {
      const t = whole > 0 ? s / whole : 0;
      const j =
        Math.round(y0 + (y1 - y0) * t) * W + Math.round(x0 + (x1 - x0) * t);
      if (!work[j] || comp[j] !== c) return false;
    }
    return true;
  };

  // Lines run on through a place where two of them face each other.
  const parent = branches.map((_, b) => b);
  const find = (b) => {
    while (parent[b] !== b) {
      parent[b] = parent[parent[b]];
      b = parent[b];
    }
    return b;
  };
  const through = zones.map(() => []);
  const stems = zones.map(() => []);
  /** The lines at a tangle that go straight on into each other, best first. */
  const straightPairs = (all, c) => {
    const facing = [];
    const least = Math.cos((STRAIGHT_DEGREES * Math.PI) / 180);
    for (let a = 0; a < all.length; a++) {
      for (let b = a + 1; b < all.length; b++) {
        const [m, n] = [all[a], all[b]];
        const [x0, y0, x1, y1] = [m.cell, n.cell].flatMap((k) => [
          xOf(k),
          yOf(k),
        ]);
        const far = Math.hypot(x1 - x0, y1 - y0);
        if (m.branch === n.branch || !(far > 0)) continue;
        const [vx, vy] = [(x1 - x0) / far, (y1 - y0) / far];
        const straight = Math.min(
          m.heading[0] * vx + m.heading[1] * vy,
          -(n.heading[0] * vx + n.heading[1] * vy)
        );
        if (straight >= least && onInk(c, x0, y0, x1, y1)) {
          facing.push([straight, a, b]);
        }
      }
    }
    return facing.sort((p, q) => q[0] - p[0]);
  };
  zones.forEach((cells, z) => {
    const all = meets[z];
    if (tangle[z]) {
      // Only a line that goes straight on, all the way on its ink.
      const taken = new Set();
      for (const [, a, b] of straightPairs(all, comp[cells[0]])) {
        if (taken.has(a) || taken.has(b)) continue;
        taken.add(a);
        taken.add(b);
        parent[find(all[a].branch)] = find(all[b].branch);
        through[z].push([all[a], all[b]]);
      }
      return;
    }
    const live = all.map((m) => !whisker[m.branch]);
    const liveAt = all.map((_m, at) => at).filter((at) => live[at]);
    const taken = new Set();
    const join = (a, b) => {
      taken.add(a);
      taken.add(b);
      parent[find(all[a].branch)] = find(all[b].branch);
      through[z].push([all[a], all[b]]);
    };
    /** How far two lines are from facing each other across the place. */
    const bendOf = (a, b) => {
      const dot = all[a].dir[0] * all[b].dir[0] + all[a].dir[1] * all[b].dir[1];
      return 180 - (Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI;
    };
    if (liveAt.length === 2) {
      join(liveAt[0], liveAt[1]);
    } else if (liveAt.length > 2) {
      const facing = [];
      for (let a = 0; a < all.length; a++) {
        for (let b = a + 1; b < all.length; b++) {
          if (!live[a] && !live[b]) continue;
          const bend = bendOf(a, b);
          if (bend <= STRAIGHT_DEGREES) {
            facing.push([live[a] && live[b] ? 0 : 1, bend, a, b]);
          }
        }
      }
      facing.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
      for (const [tail, , a, b] of facing) {
        if (taken.has(a) || taken.has(b)) continue;
        join(a, b);
        // A dead end that a line runs straight on into is that line's own
        // end past the place, not a whisker.
        if (tail) whisker[all[live[a] ? b : a].branch] = false;
      }
      // A line may bend through a place where another runs straight through
      // or a third ends (a wire at a ring): the two ends of one ring, or the
      // two that most nearly face each other when no other two nearly do.
      const left = liveAt.filter((at) => !taken.has(at));
      if (left.length === 2 && taken.size) {
        const [a, b] = left;
        if (all[a].branch === all[b].branch || bendOf(a, b) <= BEND_DEGREES) {
          join(a, b);
        }
      } else if (left.length === 3 && !taken.size) {
        const pairs = [
          [left[0], left[1]],
          [left[0], left[2]],
          [left[1], left[2]],
        ]
          .map(([a, b]) => [bendOf(a, b), a, b])
          .sort((p, q) => p[0] - q[0]);
        const ring = pairs.find(([, a, b]) => all[a].branch === all[b].branch);
        if (ring) {
          join(ring[1], ring[2]);
        } else if (
          pairs[0][0] <= BEND_DEGREES &&
          pairs[1][0] - pairs[0][0] >= CLEARLY_DEGREES
        ) {
          join(pairs[0][1], pairs[0][2]);
        }
      }
    }
    all.forEach((m, at) => {
      if (!whisker[m.branch] && !taken.has(at)) stems[z].push(m);
    });
  });

  // A tangle keeps its strokes but those that are a line's way through it.
  const isLine = new Set();
  branches.forEach((_, b) => {
    if (!whisker[b] && !stroke[b]) isLine.add(find(b));
  });
  branches.forEach((_, b) => {
    if (stroke[b] && !isLine.has(find(b))) whisker[b] = true;
  });
  zones.forEach((_, z) => {
    through[z] = through[z].filter(([m]) => !whisker[m.branch]);
    stems[z] = stems[z].filter((m) => !whisker[m.branch]);
  });

  // The pieces of each connected ink: its lines, its dots, its solid parts.
  // Ink that is one piece only is not taken apart, nor is a tangle and the
  // lines out of it alone (a star).
  const pieces = [];
  const lineOfRoot = new Map();
  const inComp = comps.map(() => 0);
  branches.forEach((cells, b) => {
    if (whisker[b]) return;
    const root = find(b);
    if (lineOfRoot.has(root)) return;
    lineOfRoot.set(root, pieces.length);
    pieces.push({ kind: 'line', comp: comp[cells[0]], cells: [], seeds: [] });
    inComp[comp[cells[0]]] += 1;
  });
  const dotPiece = zones.map(() => -1);
  const tanglePiece = zones.map(() => -1);
  const joints = comps.map(() => 0);
  zones.forEach((cells, z) => {
    const c = comp[cells[0]];
    if (tangle[z]) {
      tanglePiece[z] = pieces.length;
      pieces.push({ kind: 'solid', comp: c, cells: [] });
      inComp[c] += 1;
      joints[c] += 1;
      return;
    }
    if (meets[z].some((m) => !whisker[m.branch])) joints[c] += 1;
    if (!dotsOfZone[z].length) return;
    dotPiece[z] = pieces.length;
    pieces.push({ kind: 'dot', comp: comp[cells[0]], cells: [] });
    inComp[comp[cells[0]]] += 1;
  });
  const solidPiece = solids.map((solid) => {
    joints[solid.comp] += 1;
    pieces.push({ kind: 'solid', comp: solid.comp, cells: [] });
    inComp[solid.comp] += 1;
    return pieces.length - 1;
  });
  const starred = new Set(
    zones
      .filter((_, z) => tangle[z])
      .map(([k]) => comp[k])
      .filter((c) => joints[c] < 2)
  );
  const filled = (c) =>
    comps[c].area >
    FILLED_SHARE *
      (comps[c].maxX - comps[c].minX + 1) *
      (comps[c].maxY - comps[c].minY + 1);
  const apart = inComp.map((n, c) => n > 1 && !starred.has(c) && !filled(c));
  if (!apart.some(Boolean)) return nothing();
  // More pieces than a person would class one by one: not this kind of
  // drawing, and the plain trace serves it better.
  if (pieces.length > maxPieces) return nothing(true);

  const owner = new Int32Array(N).fill(-1);
  const mark = new Int32Array(N).fill(-1);
  const put = (p, j) => {
    if (mark[j] === p) return;
    mark[j] = p;
    pieces[p].cells.push(j);
    if (owner[j] < 0) owner[j] = p;
  };
  const stamp = (p, cx, cy, radius) => {
    const c = pieces[p].comp;
    discOver(cx, cy, radius, (j) => {
      if (work[j] && comp[j] === c) put(p, j);
    });
  };
  const bandAt = (k) =>
    Math.min(dt[k], BAND_HALF_WIDTHS * own[branchOf[k]].half);
  /** A band along a straight run, as far as `length` of it. */
  const run = (p, x0, y0, x1, y1, r0, r1, length) => {
    const whole = Math.hypot(x1 - x0, y1 - y0);
    if (!(whole > 0)) return;
    const upTo = Math.min(whole, length);
    for (let s = 0; s <= upTo; s += 0.5) {
      const t = s / whole;
      stamp(p, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, r0 + (r1 - r0) * t);
    }
  };

  /**
   * Where the headings of a place's stems meet: the point nearest all of
   * them. Headings that never meet near the place give nothing.
   */
  const meetingOf = (list, zx, zy, within) => {
    let a = 0;
    let b = 0;
    let d = 0;
    let u = 0;
    let v = 0;
    for (const m of list) {
      const [hx, hy] = m.heading;
      const x = xOf(m.cell);
      const y = yOf(m.cell);
      a += 1 - hx * hx;
      b -= hx * hy;
      d += 1 - hy * hy;
      u += (1 - hx * hx) * x - hx * hy * y;
      v += (1 - hy * hy) * y - hx * hy * x;
    }
    const det = a * d - b * b;
    if (det < 0.05) return null;
    const px = (d * u - b * v) / det;
    const py = (a * v - b * u) / det;
    return Math.hypot(px - zx, py - zy) <= within ? [px, py] : null;
  };

  /**
   * The way from a line's last cell along a place's middle lines to the
   * cell of the place that `off` scores lowest, the nearest of them first.
   */
  const wayIn = (z, start, off) => {
    const from = new Map([[start, -1]]);
    const queue = [start];
    let best = -1;
    let least = Infinity;
    for (let n = 0; n < queue.length; n++) {
      for (const d of around) {
        const j = queue[n] + d;
        if (zoneOf[j] !== z || from.has(j)) continue;
        from.set(j, queue[n]);
        queue.push(j);
        const score = off(j);
        if (score < least) {
          least = score;
          best = j;
        }
      }
    }
    const way = [];
    for (let k = best; k >= 0 && k !== start; k = from.get(k)) way.push(k);
    return way.reverse();
  };

  branches.forEach((cells, b) => {
    if (whisker[b] || !apart[comp[cells[0]]]) return;
    const piece = pieces[lineOfRoot.get(find(b))];
    for (const k of cells) {
      stamp(lineOfRoot.get(find(b)), xOf(k), yOf(k), bandAt(k));
      piece.seeds.push(k);
    }
  });
  zones.forEach((cells, z) => {
    if (!apart[comp[cells[0]]]) return;
    for (const [a, b] of through[z]) {
      run(
        lineOfRoot.get(find(a.branch)),
        xOf(a.cell),
        yOf(a.cell),
        xOf(b.cell),
        yOf(b.cell),
        bandAt(a.cell),
        bandAt(b.cell),
        Infinity
      );
    }
    if (tangle[z]) {
      for (const k of cells) stamp(tanglePiece[z], xOf(k), yOf(k), dt[k] + 1);
      return;
    }
    const [zx, zy] = zoneCenter[z];
    const meeting =
      through[z].length || stems[z].length < 2
        ? null
        : meetingOf(stems[z], zx, zy, 1.5 * zoneWidth[z] + 2);
    for (const m of stems[z]) {
      const x0 = xOf(m.cell);
      const y0 = yOf(m.cell);
      const r = bandAt(m.cell);
      const p = lineOfRoot.get(find(m.branch));
      const [hx, hy] = m.heading;
      // A stem ends on the middle of the line that runs through: where its
      // own heading crosses it, else the nearest of it. With none running
      // through, the stems end where their headings meet; a stem alone
      // runs on until it is level with the middle of the place.
      const targets = [];
      let nearest = null;
      let least = Infinity;
      for (const [a, b] of through[z]) {
        const ax = xOf(a.cell);
        const ay = yOf(a.cell);
        const bx = xOf(b.cell);
        const by = yOf(b.cell);
        const across = hx * (by - ay) - hy * (bx - ax);
        if (Math.abs(across) > 1e-6) {
          const along =
            ((ax - x0) * (by - ay) - (ay - y0) * (bx - ax)) / across;
          const on = ((ax - x0) * hy - (ay - y0) * hx) / across;
          // A line that comes in at a slant crosses it further along.
          if (along > 0 && on >= -1.5 && on <= 2.5) {
            targets.push([x0 + hx * along, y0 + hy * along, along]);
          }
        }
        const [px, py] = nearestOnRun(x0, y0, ax, ay, bx, by);
        const d = Math.hypot(px - x0, py - y0);
        if (d < least) {
          least = d;
          nearest = [px, py, d];
        }
      }
      targets.sort((e, f) => e[2] - f[2]);
      if (nearest) targets.push(nearest);
      if (meeting) targets.push(meeting);
      const level = Math.max(0, (zx - x0) * hx + (zy - y0) * hy);
      const short = through[z].length || meeting ? r - 0.5 : 0;
      if (!through[z].length) targets.push([x0 + hx * level, y0 + hy * level]);
      const end = targets.find(([tx, ty]) =>
        onInk(pieces[p].comp, x0, y0, tx, ty)
      );
      if (end) {
        const whole = Math.hypot(end[0] - x0, end[1] - y0);
        run(p, x0, y0, end[0], end[1], r, r, whole - short);
        continue;
      }
      // No straight way stays on the ink: the place's own middle lines lead
      // there instead.
      const off = (k) => {
        if (!through[z].length) return Math.hypot(xOf(k) - zx, yOf(k) - zy);
        let best = Infinity;
        for (const [a, b] of through[z]) {
          const [px, py] = nearestOnRun(
            xOf(k),
            yOf(k),
            xOf(a.cell),
            yOf(a.cell),
            xOf(b.cell),
            yOf(b.cell)
          );
          best = Math.min(best, Math.hypot(px - xOf(k), py - yOf(k)));
        }
        return best;
      };
      for (const k of wayIn(z, m.cell, off)) {
        if (!through[z].length || off(k) >= r - 0.5) {
          stamp(p, xOf(k), yOf(k), r);
        }
      }
    }
    if (dotPiece[z] >= 0) {
      for (const place of dotsOfZone[z]) {
        for (const j of place.whole) put(dotPiece[z], j);
      }
    }
  });
  // A band keeps the part its line is in: where the ink pinched it off, the
  // far part is another piece's, or goes to the nearest below.
  pieces.forEach((piece, p) => {
    if (piece.kind !== 'line' || !piece.cells.length) return;
    for (const j of piece.cells) mark[j] = p;
    const kept = [];
    for (const k of piece.seeds) {
      if (mark[k] !== p) continue;
      mark[k] = -1;
      kept.push(k);
    }
    for (let n = 0; n < kept.length; n++) {
      for (const d of around) {
        const j = kept[n] + d;
        if (mark[j] !== p) continue;
        mark[j] = -1;
        kept.push(j);
      }
    }
    for (const j of piece.cells) {
      if (mark[j] !== p) continue;
      mark[j] = -1;
      if (owner[j] === p) owner[j] = -1;
    }
    piece.cells = kept;
  });
  mark.fill(-1);
  for (let i = 0; i < N; i++) {
    if (solidOf[i] >= 0 && apart[comp[i]]) put(solidPiece[solidOf[i]], i);
  }

  // What the bands left (a square end's corners, the inside corners of a
  // meeting place) goes to the nearest piece.
  let frontier = [];
  for (let i = 0; i < N; i++) if (owner[i] >= 0) frontier.push(i);
  while (frontier.length) {
    const next = [];
    for (const k of frontier) {
      for (const d of around) {
        const j = k + d;
        if (work[j] && owner[j] < 0 && apart[comp[j]]) {
          put(owner[k], j);
          next.push(j);
        }
      }
    }
    frontier = next;
  }

  const rest = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y + 1) * W + x + 1;
      if (comp[i] >= 0 && !apart[comp[i]]) rest[y * width + x] = 1;
    }
  }
  const out = [];
  const counts = { lines: 0, dots: 0, solids: 0 };
  for (const piece of pieces) {
    if (!piece.cells.length) continue;
    let minX = W;
    let minY = H;
    let maxX = 0;
    let maxY = 0;
    for (const k of piece.cells) {
      const x = xOf(k);
      const y = yOf(k);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    // The box keeps a margin of one cell of paper all round.
    const w = maxX - minX + 3;
    out.push({
      kind: piece.kind,
      x: minX - 2,
      y: minY - 2,
      width: w,
      height: maxY - minY + 3,
      cells: Int32Array.from(
        piece.cells,
        (k) => (yOf(k) - minY + 1) * w + xOf(k) - minX + 1
      ),
    });
    counts[`${piece.kind}s`] += 1;
  }
  return { pieces: out, rest, counts, gaps: gaps.length, tooMany: false };
}

/**
 * A piece's own mask, the size of its box.
 *
 * @param {{width: number, height: number, cells: Int32Array}} piece
 * @returns {Uint8Array} One byte per cell of the box, 1 is ink
 */
export function pieceMask(piece) {
  const mask = new Uint8Array(piece.width * piece.height);
  for (const i of piece.cells) mask[i] = 1;
  return mask;
}

/**
 * A mask's ink, in a grid with one cell of paper all round: the connected
 * piece each cell is of, the pieces' boxes, and for those at least `minSide`
 * long (`work`) the distances to the paper, the middle lines and each
 * piece's usual half width. Null when no piece is that long.
 */
function readInk(mask, width, height, minSide) {
  const W = width + 2;
  const H = height + 2;
  const N = W * H;
  const around = [-W, -W + 1, 1, W + 1, W, W - 1, -1, -W - 1];
  const comp = new Int32Array(N).fill(-1);
  const comps = [];
  const stack = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask[y * width + x]) comp[(y + 1) * W + x + 1] = -2;
    }
  }
  for (let i = 0; i < N; i++) {
    if (comp[i] !== -2) continue;
    const c = { minX: W, minY: H, maxX: 0, maxY: 0, area: 0 };
    const id = comps.length;
    comp[i] = id;
    stack.push(i);
    while (stack.length) {
      const k = stack.pop();
      const x = k % W;
      const y = (k - x) / W;
      c.area++;
      if (x < c.minX) c.minX = x;
      if (x > c.maxX) c.maxX = x;
      if (y < c.minY) c.minY = y;
      if (y > c.maxY) c.maxY = y;
      for (const d of around) {
        if (comp[k + d] === -2) {
          comp[k + d] = id;
          stack.push(k + d);
        }
      }
    }
    c.long = Math.max(c.maxX - c.minX, c.maxY - c.minY) + 1;
    comps.push(c);
  }
  if (!comps.some((c) => c.long >= minSide)) return null;

  // Another piece is never nearer to a cell than the paper between them, so
  // the distances lose nothing by leaving the small ones out.
  const work = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    if (comp[i] >= 0 && comps[comp[i]].long >= minSide) work[i] = 1;
  }
  const dt = distanceToPaper(work, W, H);
  const sk = skeletonOf(work, W, N);
  const widths = comps.map(() => []);
  for (let i = 0; i < N; i++) if (sk[i]) widths[comp[i]].push(dt[i]);
  const half = widths.map((list) => {
    if (!list.length) return 1;
    list.sort((p, q) => p - q);
    return Math.max(1, list[list.length >> 1]);
  });
  return { comp, comps, work, dt, sk, half };
}

/**
 * The small gaps a line leaves before another line it points straight at,
 * each as the cells of ink that close it.
 */
function gapsOf({ comp, comps, work, dt, sk, half }, W, H) {
  const around = [-W, -W + 1, 1, W + 1, W, W - 1, -1, -W - 1];
  const widthOf = (h) => 2 * h - 1;
  const isLong = (c) => comps[c].long >= LONG_LINE_WIDTHS * widthOf(half[c]);
  const middle = (cells) => {
    let x = 0;
    let y = 0;
    for (const k of cells) {
      x += k % W;
      y += (k - (k % W)) / W;
    }
    return { x: x / cells.length, y: y / cells.length };
  };
  const gaps = [];
  for (let i = 0; i < sk.length; i++) {
    if (!sk[i]) continue;
    let ways = 0;
    for (let k = 0; k < 8; k++) {
      if (!sk[i + around[k]] && sk[i + around[(k + 1) % 8]]) ways++;
    }
    if (ways !== 1) continue;
    // Back along the line, far enough to read which way it points: past the
    // fork the thinning leaves at a square end, and on as one line.
    const seen = new Set([i]);
    const steps = [[i]];
    let h = 1;
    while (steps.length <= 5 * h + 6) {
      const next = [];
      for (const k of steps[steps.length - 1]) {
        for (const d of around) {
          const j = k + d;
          if (sk[j] && !seen.has(j)) {
            seen.add(j);
            next.push(j);
          }
        }
      }
      if (!next.length) break;
      h = Math.max(1, dt[next[0]]);
      steps.push(next);
    }
    if (steps.length <= 5 * h + 6) continue;
    const back = Math.round(2.5 * h) + 1;
    const alone = steps
      .slice(back)
      .every((cells) => cells.length <= 2 && isClose(cells, W));
    if (!alone) continue;
    let from = middle(steps[back]);
    const tail = middle(steps[steps.length - 1]);
    const reach = Math.hypot(from.x - tail.x, from.y - tail.y);
    if (!(reach > 0)) continue;
    const hx = (from.x - tail.x) / reach;
    const hy = (from.y - tail.y) / reach;
    const ex = (i % W) - from.x;
    const ey = (i - (i % W)) / W - from.y;
    let ahead = ex * hx + ey * hy;
    // A line whose tip hooks to one side goes on from the tip, its own way.
    if (Math.abs(ex * hy - ey * hx) > h + 1) {
      from = middle([i]);
      ahead = 0;
    }

    // Out of the line's end, over the paper, to the ink in front.
    let out = -1;
    let hit = -1;
    let into = -1;
    for (let t = Math.max(0, ahead); hit < 0; t += 0.5) {
      const x = Math.round(from.x + hx * t);
      const y = Math.round(from.y + hy * t);
      if (x < 1 || y < 1 || x > W - 2 || y > H - 2) break;
      const j = y * W + x;
      if (out < 0) {
        if (comp[j] < 0) out = t;
      } else if (comp[j] >= 0) {
        if (work[j] && t - out <= GAP_WIDTHS * widthOf(h)) {
          hit = t;
          into = comp[j];
        }
        break;
      } else if (t - out > GAP_WIDTHS * widthOf(h)) break;
    }
    if (hit < 0 || !(isLong(comp[i]) || isLong(into))) continue;
    const at = {
      x: from.x + (hx * (out + hit)) / 2,
      y: from.y + (hy * (out + hit)) / 2,
    };
    // Two ends that point at each other leave one gap.
    if (gaps.some((g) => Math.hypot(g.x - at.x, g.y - at.y) <= h)) continue;
    const cells = new Set();
    const r = h - 0.5;
    for (let u = -r; u <= r; u += 0.5) {
      // Ink that slants away is met a little further on at one side.
      const lane = [];
      let met = 0;
      for (let t = 0; t <= hit + 2 * r; t += 0.5) {
        const x = Math.round(from.x + hx * t - hy * u);
        const y = Math.round(from.y + hy * t + hx * u);
        if (x < 1 || y < 1 || x > W - 2 || y > H - 2) break;
        lane.push(y * W + x);
        if (t <= hit) met = lane.length;
        else if (comp[y * W + x] === into) {
          met = lane.length;
          break;
        }
      }
      for (const k of lane.slice(0, met)) cells.add(k);
    }
    gaps.push({ ...at, cells: [...cells] });
  }
  return gaps.map((gap) => gap.cells);
}

/** Whether cells of a grid `W` wide all lie beside each other. */
function isClose(cells, W) {
  const [a, b] = cells;
  return (
    b === undefined ||
    (Math.abs((a % W) - (b % W)) <= 2 &&
      Math.abs(Math.floor(a / W) - Math.floor(b / W)) <= 2)
  );
}

/** The point of the run from (ax, ay) to (bx, by) nearest to (x, y). */
function nearestOnRun(x, y, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (!(len2 > 0)) return [ax, ay];
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
  return [ax + dx * t, ay + dy * t];
}

/** Each ink cell's distance to the paper, in two passes over the grid. */
function distanceToPaper(ink, W, H) {
  const dt = new Float32Array(W * H);
  const diagonal = Math.SQRT2;
  for (let i = 0; i < dt.length; i++) dt[i] = ink[i] ? Infinity : 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      if (!ink[i]) continue;
      dt[i] = Math.min(
        dt[i],
        dt[i - 1] + 1,
        dt[i - W] + 1,
        dt[i - W - 1] + diagonal,
        dt[i - W + 1] + diagonal
      );
    }
  }
  for (let y = H - 2; y > 0; y--) {
    for (let x = W - 2; x > 0; x--) {
      const i = y * W + x;
      if (!ink[i]) continue;
      dt[i] = Math.min(
        dt[i],
        dt[i + 1] + 1,
        dt[i + W] + 1,
        dt[i + W + 1] + diagonal,
        dt[i + W - 1] + diagonal
      );
    }
  }
  return dt;
}

/**
 * The ink thinned to lines one cell wide (Zhang and Suen). Only a cell beside
 * the paper can go, so each pass looks at those alone: the work follows the
 * ink's area, not its area times its depth.
 */
function skeletonOf(ink, W, N) {
  const sk = ink.slice();
  const around = [-W, -W + 1, 1, W + 1, W, W - 1, -1, -W - 1];
  const listed = new Int32Array(N);
  let round = 0;
  let edge = [];
  for (let i = 0; i < N; i++) {
    if (!sk[i]) continue;
    for (const d of around) {
      if (!sk[i + d]) {
        edge.push(i);
        break;
      }
    }
  }
  let quiet = 0;
  for (let pass = 0; quiet < 2 && edge.length; pass = 1 - pass) {
    const gone = [];
    for (const i of edge) {
      const n = sk[i - W];
      const ne = sk[i - W + 1];
      const e = sk[i + 1];
      const se = sk[i + W + 1];
      const s = sk[i + W];
      const sw = sk[i + W - 1];
      const w = sk[i - 1];
      const nw = sk[i - W - 1];
      const count = n + ne + e + se + s + sw + w + nw;
      if (count < 2 || count > 6) continue;
      const turns =
        (!n && ne) +
        (!ne && e) +
        (!e && se) +
        (!se && s) +
        (!s && sw) +
        (!sw && w) +
        (!w && nw) +
        (!nw && n);
      if (turns !== 1) continue;
      const kept =
        pass === 0
          ? (n && e && s) || (e && s && w)
          : (n && e && w) || (n && s && w);
      if (!kept) gone.push(i);
    }
    quiet = gone.length ? 0 : quiet + 1;
    if (!gone.length) continue;
    for (const i of gone) sk[i] = 0;
    round += 1;
    const next = [];
    for (const i of edge) {
      if (sk[i] && listed[i] !== round) {
        listed[i] = round;
        next.push(i);
      }
    }
    for (const i of gone) {
      for (const d of around) {
        const j = i + d;
        if (sk[j] && listed[j] !== round) {
          listed[j] = round;
          next.push(j);
        }
      }
    }
    edge = next;
  }
  return sk;
}
