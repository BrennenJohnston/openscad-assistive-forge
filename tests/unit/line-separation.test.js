import { describe, it, expect } from 'vitest'
import {
  separateLines,
  pieceMask,
  SEPARATE_MAX_PIECES,
} from '../../src/js/line-separation.js'

/**
 * Lines that touch, told apart.
 *
 * Every picture here is drawn in the test, cell by cell, so what is asked of
 * the answer can be said in the picture's own coordinates: this line runs
 * from here to there, that one ends on the middle of the line it meets.
 */

const W = 200
const H = 200

const blank = () => new Uint8Array(W * H)

/** A straight stroke `t` cells thick between two points on one row or column. */
function bar(mask, x0, y0, x1, y1, t = 5) {
  const r = (t - 1) / 2
  for (let y = Math.round(Math.min(y0, y1) - r); y <= Math.round(Math.max(y0, y1) + r); y++) {
    for (let x = Math.round(Math.min(x0, x1) - r); x <= Math.round(Math.max(x0, x1) + r); x++) {
      if (x >= 0 && y >= 0 && x < W && y < H) mask[y * W + x] = 1
    }
  }
}

/** A stroke at any slant, drawn as a run of small squares. */
function slant(mask, x0, y0, x1, y1, t = 5) {
  const r = (t - 1) / 2
  const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 4)
  for (let s = 0; s <= steps; s++) {
    const px = x0 + ((x1 - x0) * s) / steps
    const py = y0 + ((y1 - y0) * s) / steps
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const x = Math.round(px + dx)
        const y = Math.round(py + dy)
        if (x >= 0 && y >= 0 && x < W && y < H) mask[y * W + x] = 1
      }
    }
  }
}

function disc(mask, cx, cy, radius) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= radius * radius) mask[y * W + x] = 1
    }
  }
}

function ring(mask, cx, cy, radius, t = 5) {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x - cx, y - cy)
      if (Math.abs(d - radius) <= t / 2) mask[y * W + x] = 1
    }
  }
}

/** A triangle pointing down: `half` wide each side at the top, `height` tall. */
function triangle(mask, cx, top, half, height) {
  for (let y = 0; y < height; y++) {
    const w = half * (1 - y / height)
    for (let x = Math.round(cx - w); x <= Math.round(cx + w); x++) {
      mask[(top + y) * W + x] = 1
    }
  }
}

/** A piece in the picture's own coordinates: its extent and its cells. */
function placed(piece) {
  const mask = pieceMask(piece)
  const cells = new Set()
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let y = 0; y < piece.height; y++) {
    for (let x = 0; x < piece.width; x++) {
      if (!mask[y * piece.width + x]) continue
      const px = piece.x + x
      const py = piece.y + y
      cells.add(py * W + px)
      minX = Math.min(minX, px)
      maxX = Math.max(maxX, px)
      minY = Math.min(minY, py)
      maxY = Math.max(maxY, py)
    }
  }
  return {
    kind: piece.kind,
    minX,
    minY,
    maxX,
    maxY,
    size: cells.size,
    has: (x, y) => cells.has(y * W + x),
    cells,
  }
}

const apart = (mask, options = { minSidePx: 40 }) => {
  const result = separateLines(mask, W, H, options)
  return { ...result, placed: result.pieces.map(placed) }
}

const ofKind = (result, kind) => result.placed.filter((p) => p.kind === kind)

/** Every cell of ink is somewhere, and nothing is drawn where there was none. */
function expectAllInkKept(mask, result) {
  const covered = new Uint8Array(W * H)
  for (const piece of result.placed) {
    for (const cell of piece.cells) {
      expect(mask[cell]).toBe(1)
      covered[cell] = 1
    }
  }
  for (let i = 0; i < W * H; i++) {
    if (result.rest[i]) {
      expect(mask[i]).toBe(1)
      covered[i] = 1
    }
  }
  let missed = 0
  for (let i = 0; i < W * H; i++) if (mask[i] && !covered[i]) missed++
  expect(missed).toBe(0)
}

describe('lines that cross', () => {
  it('a crossing is two lines, each whole from end to end', () => {
    const mask = blank()
    bar(mask, 20, 100, 180, 100)
    bar(mask, 100, 20, 100, 180)
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 2, dots: 0, solids: 0 })
    const level = result.placed.find((p) => p.maxX - p.minX > 100)
    const upright = result.placed.find((p) => p.maxY - p.minY > 100)
    expect([level.minX, level.maxX]).toEqual([18, 182])
    expect([upright.minY, upright.maxY]).toEqual([18, 182])
    // Neither is cut at the other: both hold the middle of the crossing.
    expect(level.has(100, 100)).toBe(true)
    expect(upright.has(100, 100)).toBe(true)
    // And neither carries the other's arm: each is as thin as it was drawn,
    // but for the corners of the crossing.
    expect(level.maxY - level.minY).toBeLessThanOrEqual(8)
    expect(upright.maxX - upright.minX).toBeLessThanOrEqual(8)
    expect(result.rest.some((v) => v)).toBe(false)
    expectAllInkKept(mask, result)
  })

  it('two lines that cross at a slant are still two lines', () => {
    const mask = blank()
    slant(mask, 20, 40, 180, 160)
    bar(mask, 20, 110, 180, 110)
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 2, dots: 0, solids: 0 })
    const level = result.placed.find((p) => p.maxY - p.minY < 20)
    expect([level.minX, level.maxX]).toEqual([18, 182])
    expectAllInkKept(mask, result)
  })
})

describe('a line that ends at another', () => {
  it('a T: the bar runs through, and the stem ends on the middle of the bar', () => {
    const mask = blank()
    bar(mask, 20, 60, 180, 60)
    bar(mask, 100, 60, 100, 180)
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 2, dots: 0, solids: 0 })
    const through = result.placed.find((p) => p.maxX - p.minX > 100)
    const stem = result.placed.find((p) => p.maxY - p.minY > 100)
    expect([through.minX, through.maxX]).toEqual([18, 182])
    // On the bar's middle (y 60): not stopped at its edge (63), which would
    // leave the two apart when the bar is drawn thinner, and not through it.
    expect(stem.minY).toBeGreaterThanOrEqual(59)
    expect(stem.minY).toBeLessThanOrEqual(61)
    expect(stem.maxY).toBe(182)
    expectAllInkKept(mask, result)
  })

  it('a line that comes in at a slant ends on the middle too', () => {
    const mask = blank()
    bar(mask, 20, 150, 180, 150)
    slant(mask, 40, 30, 110, 150)
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 2, dots: 0, solids: 0 })
    const stem = result.placed.find((p) => p.minY < 100)
    expect(stem.maxY).toBeGreaterThanOrEqual(149)
    expect(stem.maxY).toBeLessThanOrEqual(151)
    expectAllInkKept(mask, result)
  })

  it('three lines that meet with none running through all end at one place', () => {
    const mask = blank()
    bar(mask, 100, 100, 100, 180)
    slant(mask, 100, 100, 31, 60)
    slant(mask, 100, 100, 169, 60)
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 3, dots: 0, solids: 0 })
    for (const piece of result.placed) {
      const near = [...piece.cells].some((cell) => {
        const x = cell % W
        const y = (cell - x) / W
        return Math.hypot(x - 100, y - 100) <= 2
      })
      expect(near).toBe(true)
    }
    expectAllInkKept(mask, result)
  })

  it('a corner is one line, and is left as it was', () => {
    const mask = blank()
    bar(mask, 20, 60, 120, 60)
    bar(mask, 120, 60, 120, 180)
    const result = apart(mask)
    expect(result.pieces).toEqual([])
    expect(Array.from(result.rest)).toEqual(Array.from(mask))
  })
})

describe('outlines and rings', () => {
  it('a box with a lead at each side is one outline and two leads', () => {
    const mask = blank()
    bar(mask, 60, 80, 140, 80)
    bar(mask, 60, 120, 140, 120)
    bar(mask, 60, 80, 60, 120)
    bar(mask, 140, 80, 140, 120)
    bar(mask, 15, 100, 60, 100)
    bar(mask, 140, 100, 185, 100)
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 3, dots: 0, solids: 0 })
    const box = result.placed.find((p) => p.maxY - p.minY > 30)
    expect([box.minX, box.minY, box.maxX, box.maxY]).toEqual([57, 78, 143, 122])
    // The whole outline, all four sides.
    for (const [x, y] of [[100, 80], [100, 120], [60, 90], [140, 110]]) {
      expect(box.has(x, y)).toBe(true)
    }
    const leads = result.placed.filter((p) => p !== box)
    expect(leads.map((p) => [p.minX, p.maxX]).sort((a, b) => a[0] - b[0])).toEqual([
      [13, 60],
      [140, 187],
    ])
    expectAllInkKept(mask, result)
  })

  it('a heavy outline among thin leads is a line, not a row of dots', () => {
    const mask = blank()
    bar(mask, 60, 70, 140, 70, 11)
    bar(mask, 60, 130, 140, 130, 11)
    bar(mask, 60, 70, 60, 130, 11)
    bar(mask, 140, 70, 140, 130, 11)
    bar(mask, 15, 100, 60, 100, 3)
    bar(mask, 140, 100, 185, 100, 3)
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 3, dots: 0, solids: 0 })
    expectAllInkKept(mask, result)
  })

  it('a wire at a ring: the ring is one closed line and the wire ends on its middle', () => {
    const mask = blank()
    ring(mask, 130, 100, 30)
    bar(mask, 20, 100, 100, 100)
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 2, dots: 0, solids: 0 })
    const round = result.placed.find((p) => p.maxY - p.minY > 40)
    const wire = result.placed.find((p) => p !== round)
    // All the way round, through the place the wire comes to.
    for (const [x, y] of [[100, 100], [160, 100], [130, 70], [130, 130]]) {
      expect(round.has(x, y)).toBe(true)
    }
    expect(wire.minX).toBe(18)
    expect(wire.maxX).toBeGreaterThanOrEqual(99)
    expect(wire.maxX).toBeLessThanOrEqual(101)
    expectAllInkKept(mask, result)
  })

  it('a wire that crosses a ring and stops just inside keeps its end', () => {
    const mask = blank()
    ring(mask, 130, 100, 30)
    bar(mask, 20, 100, 112, 100)
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 2, dots: 0, solids: 0 })
    const round = result.placed.find((p) => p.maxY - p.minY > 40)
    const wire = result.placed.find((p) => p !== round)
    expect(wire.maxX).toBeGreaterThanOrEqual(112)
    expect(round.has(160, 100)).toBe(true)
    expectAllInkKept(mask, result)
  })
})

describe('dots and solid parts', () => {
  it('a dot where lines cross is a shape of its own, over lines that run on', () => {
    const mask = blank()
    bar(mask, 20, 100, 180, 100)
    bar(mask, 100, 20, 100, 180)
    disc(mask, 100, 100, 9)
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 2, dots: 1, solids: 0 })
    const [dot] = ofKind(result, 'dot')
    expect([dot.minX, dot.minY, dot.maxX, dot.maxY]).toEqual([91, 91, 109, 109])
    // The whole dot, with no bite out of it.
    expect(dot.size).toBeGreaterThanOrEqual(250)
    for (const line of ofKind(result, 'line')) {
      expect(line.has(100, 100)).toBe(true)
      expect(Math.max(line.maxX - line.minX, line.maxY - line.minY)).toBe(164)
    }
    expectAllInkKept(mask, result)
  })

  it('a dot on a T: the stem still ends on the middle of the bar', () => {
    const mask = blank()
    bar(mask, 20, 60, 180, 60)
    bar(mask, 100, 60, 100, 180)
    disc(mask, 100, 60, 9)
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 2, dots: 1, solids: 0 })
    const stem = ofKind(result, 'line').find((p) => p.maxY - p.minY > 100)
    expect(stem.minY).toBeGreaterThanOrEqual(59)
    expect(stem.minY).toBeLessThanOrEqual(61)
    expectAllInkKept(mask, result)
  })

  it('a part drawn solid between two leads is its own shape, and the leads end at it', () => {
    const mask = blank()
    bar(mask, 100, 15, 100, 70)
    triangle(mask, 100, 70, 28, 50)
    bar(mask, 100, 118, 100, 185)
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 2, dots: 0, solids: 1 })
    const [solid] = ofKind(result, 'solid')
    expect(solid.has(100, 85)).toBe(true)
    expect(solid.maxX - solid.minX).toBeGreaterThan(50)
    // Neither lead runs on through it.
    for (const lead of ofKind(result, 'line')) {
      expect(lead.has(100, 90)).toBe(false)
      expect(lead.maxY - lead.minY).toBeLessThan(80)
    }
    expectAllInkKept(mask, result)
  })
})

describe('a line that stops just short of another', () => {
  /** A line across and one that comes up to it, `gap` cells of paper between. */
  const short = (gap) => {
    const mask = blank()
    bar(mask, 20, 60, 180, 60)
    bar(mask, 100, 65 + gap, 100, 180)
    return mask
  }
  const drawnTogether = (result, x, y) =>
    result.rest[y * W + x] || result.placed.some((p) => p.has(x, y))

  it.each([1, 4, 7])('%i cells short of it, it is joined to the middle of it', (gap) => {
    const result = apart(short(gap))
    expect(result.gaps).toBe(1)
    expect(result.counts).toEqual({ lines: 2, dots: 0, solids: 0 })
    const stem = result.placed.find((p) => p.maxY - p.minY > 100)
    expect(stem.minY).toBeGreaterThanOrEqual(59)
    expect(stem.minY).toBeLessThanOrEqual(61)
    // As wide over the gap as the line is, not a thread.
    for (let y = 63; y < 63 + gap; y++) {
      for (const x of [98, 100, 102]) expect(stem.has(x, y)).toBe(true)
    }
    expect(stem.maxX - stem.minX).toBeLessThanOrEqual(8)
  })

  it('a slanted wall is met all across the line, with no notch at the far side', () => {
    const mask = blank()
    slant(mask, 60, 10, 180, 190, 5)
    bar(mask, 20, 100, 104, 100, 9)
    const result = apart(mask)
    expect(result.gaps).toBe(1)
    // Along every row of the line's height, ink all the way to the wall.
    for (let y = 97; y <= 103; y++) {
      for (let x = 30; x <= 60 + ((y - 10) * 120) / 180; x++) {
        expect(drawnTogether(result, x, y), `${x}, ${y}`).toBeTruthy()
      }
    }
  })

  it('over one and a half of its widths short, it stays as drawn', () => {
    const mask = short(8)
    const result = apart(mask)
    expect(result.gaps).toBe(0)
    expect(result.pieces).toEqual([])
    expect(Array.from(result.rest)).toEqual(Array.from(mask))
  })

  it('a line at a slant is joined where it points', () => {
    const mask = blank()
    bar(mask, 20, 150, 180, 150)
    slant(mask, 40, 30, 104, 141)
    const result = apart(mask)
    expect(result.gaps).toBe(1)
    expect(result.counts.lines).toBe(2)
    const stem = result.placed.find((p) => p.minY < 100)
    expect(stem.maxY).toBeGreaterThanOrEqual(149)
    expect(stem.maxX).toBeGreaterThanOrEqual(107)
    expect(stem.maxX).toBeLessThanOrEqual(113)
  })

  it('a line whose tip hooks to one side is joined from its tip', () => {
    const mask = blank()
    bar(mask, 20, 160, 180, 160)
    bar(mask, 120, 20, 120, 140)
    slant(mask, 120, 140, 111, 149)
    const result = apart(mask)
    expect(result.gaps).toBe(1)
    expect(result.counts).toEqual({ lines: 2, dots: 0, solids: 0 })
    const stem = result.placed.find((p) => p.minY < 100)
    expect(stem.maxY).toBeGreaterThanOrEqual(159)
    for (let y = 152; y < 158; y++) expect(stem.has(111, y)).toBe(true)
  })

  it('a break in one line is one gap, and the line is whole again', () => {
    const mask = blank()
    bar(mask, 20, 100, 130, 100)
    bar(mask, 138, 100, 180, 100)
    const result = apart(mask)
    expect(result.gaps).toBe(1)
    expect(result.pieces).toEqual([])
    for (let x = 18; x <= 182; x++) expect(result.rest[100 * W + x]).toBe(1)
  })

  it('a break in an outline closes it', () => {
    const mask = blank()
    bar(mask, 40, 40, 160, 40)
    bar(mask, 40, 160, 160, 160)
    bar(mask, 40, 40, 40, 160)
    bar(mask, 160, 40, 160, 160)
    for (let y = 98; y <= 101; y++) {
      for (let x = 30; x < 50; x++) mask[y * W + x] = 0
    }
    const result = apart(mask)
    expect(result.gaps).toBe(1)
    for (let y = 98; y <= 101; y++) expect(drawnTogether(result, 40, y)).toBeTruthy()
  })

  it('a line that ends beside another, pointing past it, is not joined', () => {
    const mask = blank()
    bar(mask, 20, 60, 180, 60)
    bar(mask, 20, 68, 100, 68)
    expect(apart(mask).gaps).toBe(0)
  })

  it('the strokes of large letters are not joined to the next letter', () => {
    const mask = blank()
    // An E and an I, sixty cells tall, four apart.
    bar(mask, 60, 60, 60, 120)
    for (const y of [60, 90, 120]) bar(mask, 60, y, 95, y)
    bar(mask, 104, 60, 104, 120)
    const result = apart(mask)
    expect(result.gaps).toBe(0)
    expectAllInkKept(mask, result)
  })

  it('lettering at the end of a line is not joined to it', () => {
    const mask = blank()
    bar(mask, 20, 100, 140, 100)
    bar(mask, 100, 20, 100, 180)
    bar(mask, 148, 92, 148, 108, 3)
    const result = apart(mask)
    expect(result.gaps).toBe(0)
    expectAllInkKept(mask, result)
  })

  it('too many pieces to take apart: the gaps stay as drawn too', () => {
    const mask = short(4)
    const result = apart(mask, { minSidePx: 40, maxPieces: 1 })
    expect(result.tooMany).toBe(true)
    expect(result.gaps).toBe(0)
    expect(Array.from(result.rest)).toEqual(Array.from(mask))
  })
})

describe('what is left as it was', () => {
  it('small ink, the size of lettering, is not taken apart', () => {
    const mask = blank()
    bar(mask, 83, 100, 117, 100, 3)
    bar(mask, 100, 83, 100, 117, 3)
    const result = apart(mask)
    expect(result.pieces).toEqual([])
    expect(Array.from(result.rest)).toEqual(Array.from(mask))
  })

  it('the size that counts as small is the caller\'s to give', () => {
    const mask = blank()
    bar(mask, 83, 100, 117, 100, 3)
    bar(mask, 100, 83, 100, 117, 3)
    expect(apart(mask, { minSidePx: 30 }).counts.lines).toBe(2)
  })

  it('lettering beside a drawing stays whole while the drawing comes apart', () => {
    const mask = blank()
    bar(mask, 20, 100, 180, 100)
    bar(mask, 100, 20, 100, 180)
    bar(mask, 20, 20, 34, 20, 3)
    bar(mask, 27, 20, 27, 34, 3)
    const result = apart(mask)
    expect(result.counts.lines).toBe(2)
    expect(result.rest[20 * W + 27]).toBe(1)
    expect(result.rest[100 * W + 50]).toBe(0)
    expectAllInkKept(mask, result)
  })

  it('a face drawn solid stays whole, while a crossing beside it comes apart', () => {
    const mask = blank()
    disc(mask, 60, 60, 50)
    // Its eyes and mouth are paper inside it.
    for (const [x, y] of [[42, 45], [78, 45]]) {
      for (let v = y - 7; v <= y + 7; v++) {
        for (let u = x - 7; u <= x + 7; u++) {
          if ((u - x) ** 2 + (v - y) ** 2 <= 49) mask[v * W + u] = 0
        }
      }
    }
    for (let v = 75; v <= 82; v++) for (let u = 40; u <= 80; u++) mask[v * W + u] = 0
    bar(mask, 120, 160, 190, 160)
    bar(mask, 155, 125, 155, 195)
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 2, dots: 0, solids: 0 })
    expect(result.rest[60 * W + 60]).toBe(1)
    expect(result.rest[30 * W + 60]).toBe(1)
    expect(result.rest[160 * W + 125]).toBe(0)
    expectAllInkKept(mask, result)
  })

  it('a tangle, where more lines meet than a drawing\'s do, stays whole', () => {
    const mask = blank()
    // Fourteen strokes through one point: twenty-eight arms at one place.
    for (let k = 0; k < 14; k++) {
      const a = (Math.PI * k) / 14
      slant(mask, 60 - 50 * Math.cos(a), 60 - 50 * Math.sin(a), 60 + 50 * Math.cos(a), 60 + 50 * Math.sin(a), 1)
    }
    // And a plain crossing beside it, which still comes apart.
    bar(mask, 120, 160, 190, 160)
    bar(mask, 155, 125, 155, 195)
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 2, dots: 0, solids: 0 })
    expect(result.rest[60 * W + 20]).toBe(1)
    expect(result.rest[160 * W + 125]).toBe(0)
    expectAllInkKept(mask, result)
  })

  /** Two lines that cross, and a word's worth of strokes over one of them. */
  const wordOnLine = () => {
    const mask = blank()
    bar(mask, 10, 60, 190, 60)
    bar(mask, 160, 10, 160, 190)
    for (let k = 0; k < 8; k++) bar(mask, 40 + 4 * k, 48, 40 + 4 * k, 72, 1)
    return mask
  }

  it('a tangle on a line is a solid part, and the lines still come apart', () => {
    const mask = wordOnLine()
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 2, dots: 0, solids: 1 })
    expectAllInkKept(mask, result)
    // The line the word is written over runs on under it, end to end.
    const across = result.placed.find((p) => p.kind === 'line' && p.maxX - p.minX > 100)
    expect([across.minX, across.maxX]).toEqual([8, 192])
    for (let x = 12; x <= 188; x += 4) expect(across.has(x, 60)).toBe(true)
    expect(across.has(52, 50)).toBe(false)
    // The word is whole: every stroke of it, above the line and below.
    const word = result.placed.find((p) => p.kind === 'solid')
    for (let k = 0; k < 8; k++) {
      for (const y of [49, 55, 65, 71]) expect(word.has(40 + 4 * k, y)).toBe(true)
    }
    expect(word.minX).toBeGreaterThan(25)
    expect(word.maxX).toBeLessThan(85)
  })

  it('a tangle where a line ends: the line ends at it', () => {
    const mask = wordOnLine()
    for (let y = 0; y < H; y++) for (let x = 0; x < 38; x++) mask[y * W + x] = 0
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 2, dots: 0, solids: 1 })
    expectAllInkKept(mask, result)
  })

  it.each([1, 5])('a line %i thick that comes to a tangle from the side is a line of its own', (t) => {
    const mask = wordOnLine()
    bar(mask, 56, 72, 56, 190, t)
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 3, dots: 0, solids: 1 })
    expectAllInkKept(mask, result)
  })

  it('two lines at a tangle with paper between them are two lines', () => {
    const mask = blank()
    bar(mask, 10, 100, 75, 100, 3)
    bar(mask, 115, 100, 190, 100, 3)
    bar(mask, 160, 40, 160, 160, 3)
    for (let k = 0; k < 10; k++) bar(mask, 77 + 4 * k, 88, 77 + 4 * k, 112, 1)
    bar(mask, 75, 97, 115, 97, 1)
    bar(mask, 75, 103, 115, 103, 1)
    for (const x of [75, 115]) bar(mask, x, 97, x, 103, 1)
    const result = apart(mask)
    const across = result.placed.filter((p) => p.kind === 'line' && p.maxX - p.minX > p.maxY - p.minY)
    expect(across).toHaveLength(2)
    expectAllInkKept(mask, result)
  })

  it('two lines that meet at a corner in a tangle are two lines', () => {
    const mask = blank()
    bar(mask, 5, 80, 110, 80, 7)
    bar(mask, 110, 80, 110, 195, 7)
    bar(mask, 30, 40, 30, 120)
    for (let k = 0; k < 13; k++) {
      const a = (Math.PI * (k - 3.2)) / 8
      slant(mask, 110, 80, 110 + 26 * Math.cos(a), 80 - 26 * Math.sin(a), 3)
    }
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 3, dots: 0, solids: 1 })
  })

  it('more pieces than the most allowed: nothing comes apart, and the answer says so', () => {
    const mask = blank()
    for (const at of [40, 80, 120, 160]) {
      bar(mask, 20, at, 180, at, 3)
      bar(mask, at, 20, at, 180, 3)
    }
    const all = apart(mask)
    expect(all.counts.lines).toBe(8)
    expect(all.tooMany).toBe(false)
    const capped = apart(mask, { minSidePx: 40, maxPieces: 5 })
    expect(capped.pieces).toEqual([])
    expect(capped.tooMany).toBe(true)
    expect(Array.from(capped.rest)).toEqual(Array.from(mask))
    expect(SEPARATE_MAX_PIECES).toBeGreaterThan(8)
  })

  it('more lines than that at one place: the same, and before they are read', () => {
    const mask = blank()
    for (let k = 0; k < 14; k++) {
      const a = (Math.PI * k) / 14
      slant(mask, 60 - 50 * Math.cos(a), 60 - 50 * Math.sin(a), 60 + 50 * Math.cos(a), 60 + 50 * Math.sin(a), 1)
    }
    expect(apart(mask, { minSidePx: 40, maxPieces: 20 }).tooMany).toBe(true)
    expect(apart(mask, { minSidePx: 40, maxPieces: 40 }).tooMany).toBe(false)
  })

  it('a picture with no ink, or one line, has nothing to take apart', () => {
    expect(apart(blank()).pieces).toEqual([])
    const mask = blank()
    bar(mask, 20, 100, 180, 100)
    const result = apart(mask)
    expect(result.pieces).toEqual([])
    expect(result.tooMany).toBe(false)
  })
})

describe('a piece and its mask', () => {
  it('pieceMask draws the piece in its own box, with paper all round', () => {
    const mask = blank()
    bar(mask, 20, 100, 180, 100)
    bar(mask, 100, 20, 100, 180)
    const { pieces } = separateLines(mask, W, H, { minSidePx: 40 })
    for (const piece of pieces) {
      const own = pieceMask(piece)
      expect(own.length).toBe(piece.width * piece.height)
      for (let x = 0; x < piece.width; x++) {
        expect(own[x]).toBe(0)
        expect(own[(piece.height - 1) * piece.width + x]).toBe(0)
      }
      for (let y = 0; y < piece.height; y++) {
        expect(own[y * piece.width]).toBe(0)
        expect(own[y * piece.width + piece.width - 1]).toBe(0)
      }
      expect(own.reduce((n, v) => n + v, 0)).toBe(piece.cells.length)
    }
  })

  it('ink at the very edge of the picture is handled like any other', () => {
    const mask = blank()
    bar(mask, 0, 100, 199, 100)
    bar(mask, 100, 0, 100, 199)
    const result = apart(mask)
    expect(result.counts).toEqual({ lines: 2, dots: 0, solids: 0 })
    expectAllInkKept(mask, result)
  })
})
