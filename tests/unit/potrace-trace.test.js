// @vitest-environment node
/**
 * The Potrace engine, running the wasm that actually ships.
 *
 * Runs in the node environment because that is what the committed module was
 * built to support alongside web and worker; under jsdom it would take the
 * browser branch and try to fetch its own wasm over a network that is not
 * there. Using the shipped file rather than a fake is the point: a build that
 * came out mirrored or without its holes is a defect nobody would see until a
 * charm was printed.
 *
 * The build itself is guarded separately by scripts/verify-potrace-wasm.mjs,
 * which runs inside the workflow before anything is committed. These tests
 * guard the JavaScript wrapper and the file in the repository.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import {
  trace,
  loadPotrace,
  resetPotrace,
  countSubpaths,
  pathDataToSvg,
  piecesToSvg,
  shiftPathData,
  traceSeparated,
  POTRACE_DEFAULTS,
  POTRACE_WASM_URL,
} from '../../src/js/potrace-trace.js'

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..'
)
const BUILT = path.join(ROOT, 'vendor', 'potrace', 'potrace.mjs')
const WASM = path.join(ROOT, 'public', 'wasm', 'potrace', 'potrace.wasm')
const loader = () => import(pathToFileURL(BUILT).href)

/** A blank mask, one byte per pixel, row 0 at the top. */
function mask(width, height) {
  return { width, height, data: new Uint8Array(width * height) }
}

function fill(m, x0, y0, x1, y1, value = 1) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) m.data[y * m.width + x] = value
  }
  return m
}

const run = (m, options) =>
  trace(m.data, m.width, m.height, { loader, wasmUrl: WASM, ...options })

/** Every coordinate in a piece of path data. */
function box(pathData) {
  const numbers = pathData
    .replace(/[MCLZ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(Number)
  const xs = numbers.filter((_, i) => i % 2 === 0)
  const ys = numbers.filter((_, i) => i % 2 === 1)
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  }
}

describe('the Potrace engine', () => {
  beforeEach(() => resetPotrace())
  afterEach(() => resetPotrace())

  it('the built files are committed where the page will look for them', () => {
    // The loader is JavaScript and the bundler has to treat it as code; the
    // binary keeps a stable URL so the checksum in the README beside it can be
    // checked against what is actually served. Both halves have to be there.
    expect(existsSync(BUILT)).toBe(true)
    expect(existsSync(WASM)).toBe(true)
    expect(POTRACE_WASM_URL).toBe('/wasm/potrace/potrace.wasm')
    // The licence and the recipe travel with the binary or the binary should
    // not be there at all.
    expect(
      existsSync(path.join(ROOT, 'public', 'wasm', 'potrace', 'COPYING.potrace'))
    ).toBe(true)
    expect(
      existsSync(path.join(ROOT, 'public', 'wasm', 'potrace', 'README.txt'))
    ).toBe(true)
  })

  it('carries potrace’s own defaults, so "leave it alone" means the same thing', () => {
    expect(POTRACE_DEFAULTS).toEqual({
      turdsize: 2,
      turnpolicy: 4,
      alphamax: 1.0,
      opttolerance: 0.2,
    })
  })

  it('a blank picture traces to nothing, which is not an error', async () => {
    await expect(run(mask(16, 16))).resolves.toBe('')
  })

  it('a 4x4 bitmap traces to the path it should, to the character', async () => {
    // Two pixels across in the middle of a four-pixel square. Potrace rounds a
    // shape that small into a circle, and this is what that circle is: centred
    // on (2,2), radius 1, control points a shade over half a pixel out - the
    // usual constant for drawing a circle in cubics. Pinned exactly, because
    // the whole engine sits behind this one string.
    const m = new Uint8Array(16)
    for (let y = 1; y < 3; y++) for (let x = 1; x < 3; x++) m[y * 4 + x] = 1
    await expect(trace(m, 4, 4, { loader, wasmUrl: WASM, turdsize: 0 })).resolves.toBe(
      'M1 2C1 2.55 1.45 3 2 3C2.55 3 3 2.55 3 2C3 1.45 2.55 1 2 1C1.45 1 1 1.45 1 2Z'
    )
  })

  it('one pixel in the top left corner comes back in the top left corner', async () => {
    // The sharpest form of the orientation question there is: the whole drawing
    // is one pixel, and it has exactly one right answer.
    const m = new Uint8Array(16)
    m[0] = 1
    const only = await trace(m, 4, 4, { loader, wasmUrl: WASM, turdsize: 0 })
    expect(box(only)).toEqual({ minX: 0, maxX: 1, minY: 0, maxY: 1 })
  })

  it('a square is one closed shape, where it was drawn', async () => {
    const square = await run(fill(mask(16, 16), 4, 4, 12, 12))
    expect(countSubpaths(square)).toBe(1)
    const bounds = box(square)
    // Potrace fits its polygon by least squares and may keep a vertex anywhere
    // inside the unit square of its corner, so this asks for placement, not
    // for exact arithmetic.
    expect(bounds.minX).toBeCloseTo(4, 0)
    expect(bounds.maxX).toBeCloseTo(12, 0)
    expect(bounds.minY).toBeCloseTo(4, 0)
    expect(bounds.maxY).toBeCloseTo(12, 0)
  })

  it('keeps the top of the picture at the top of the drawing', async () => {
    // Potrace counts its rows from the bottom and its own SVG backend flips
    // them back. A build that does only half of that pair traces every picture
    // upside down, and nothing else in the app would notice.
    const top = box(await run(fill(mask(16, 16), 0, 0, 16, 2)))
    const bottom = box(await run(fill(mask(16, 16), 0, 14, 16, 16)))
    expect(top.maxY).toBeLessThanOrEqual(8)
    expect(bottom.minY).toBeGreaterThanOrEqual(8)
  })

  it('keeps the left of the picture on the left', async () => {
    const left = box(await run(fill(mask(16, 16), 0, 0, 2, 16)))
    expect(left.maxX).toBeLessThanOrEqual(8)
  })

  it('a ring keeps its hole, and an island inside the hole comes back', async () => {
    // Two shapes filled even-odd is a ring; three is a ring with something in
    // it. If the hole were lost the charm would print solid.
    const ring = fill(fill(mask(24, 24), 4, 4, 20, 20), 9, 9, 15, 15, 0)
    expect(countSubpaths(await run(ring))).toBe(2)
    const island = fill(ring, 11, 11, 13, 13, 1)
    expect(countSubpaths(await run(island))).toBe(3)
  })

  it('the speck filter reaches the library', async () => {
    const speckled = fill(fill(mask(24, 24), 4, 4, 12, 12), 20, 20, 21, 21)
    expect(countSubpaths(await run(speckled, { turdsize: 0 }))).toBe(2)
    expect(countSubpaths(await run(speckled, { turdsize: 2 }))).toBe(1)
  })

  it('the corner threshold reaches the library', async () => {
    const disc = mask(40, 40)
    for (let y = 0; y < 40; y++) {
      for (let x = 0; x < 40; x++) {
        if ((x - 20) ** 2 + (y - 20) ** 2 < 15 * 15) disc.data[y * 40 + x] = 1
      }
    }
    expect(await run(disc)).toContain('C')
    expect(await run(disc, { alphamax: 0 })).not.toContain('C')
  })

  it('says so when the mask does not match the size it was given', async () => {
    await expect(trace(new Uint8Array(10), 4, 4, { loader, wasmUrl: WASM })).rejects.toThrow(
      /needs 16 bytes, got 10/
    )
  })

  it('refuses a picture with no size at all', async () => {
    await expect(trace(new Uint8Array(0), 0, 0, { loader, wasmUrl: WASM })).rejects.toThrow(
      /Cannot trace a 0x0 picture/
    )
  })

  it('loads the module once and hands the same one back', async () => {
    const first = loadPotrace(loader, { wasmUrl: WASM })
    const second = loadPotrace(loader, { wasmUrl: WASM })
    expect(first).toBe(second)
    await expect(first).resolves.toBe(await second)
  })

  it('a failed load does not poison the next attempt', async () => {
    // Someone whose network drops mid-session gets to try again by tracing
    // again, rather than being told no for the rest of the visit.
    const broken = () => Promise.reject(new Error('offline'))
    await expect(loadPotrace(broken)).rejects.toThrow('offline')
    await expect(loadPotrace(loader, { wasmUrl: WASM })).resolves.toBeTruthy()
  })

  it('refuses a module that is not a loader, rather than failing later', async () => {
    await expect(loadPotrace(async () => ({ default: 42 }))).rejects.toThrow(
      /did not export a loader/
    )
  })

  describe('pathDataToSvg', () => {
    it('wraps a drawing in the envelope the other engine writes', () => {
      expect(pathDataToSvg('M0 0L1 0L1 1Z', 40, 25)).toBe(
        '<svg width="40" height="25" version="1.1" ' +
          'xmlns="http://www.w3.org/2000/svg">' +
          '<path fill="rgb(0,0,0)" fill-rule="evenodd" d="M0 0L1 0L1 1Z"/>' +
          '</svg>'
      )
    })

    it('says even-odd on the path, never by default', () => {
      // SVG fills nonzero unless told otherwise, and a hole drawn as a second
      // subpath only becomes a hole under even-odd. This is the whole
      // agreement between the two halves of the tracer.
      expect(pathDataToSvg('M0 0Z', 4, 4)).toContain('fill-rule="evenodd"')
    })

    it('a picture with no ink is an empty drawing, not a broken one', () => {
      const svg = pathDataToSvg('', 16, 16)
      expect(svg).toContain('<svg width="16" height="16"')
      expect(svg).not.toContain('<path')
    })

    it('round trips a real drawing, holes and all', async () => {
      // Parsing it as a document belongs where a DOMParser exists; this checks
      // the one path really carries the ring's two closed shapes.
      const ring = fill(fill(mask(24, 24), 4, 4, 20, 20), 9, 9, 15, 15, 0)
      const pathData = await run(ring)
      const svg = pathDataToSvg(pathData, ring.width, ring.height)
      expect(svg).toContain(`d="${pathData}"`)
      expect(countSubpaths(pathData)).toBe(2)
      expect(svg.match(/<path /g)).toHaveLength(1)
    })
  })

  describe('lines set apart', () => {
    const apart = (m, mmPerPixel) =>
      traceSeparated(m.data, m.width, m.height, mmPerPixel, {}, (data, width, height, settings) =>
        trace(data, width, height, { loader, wasmUrl: WASM, ...settings })
      )
    /** A 200-pixel square with a line across it and one down it. */
    const crossing = () =>
      fill(fill(mask(200, 200), 20, 98, 180, 103), 98, 20, 103, 180)
    const pathsOf = (svg) =>
      [...svg.matchAll(/<path (?:data-piece="(\w+)" )?[^>]* d="([^"]+)"/g)].map(
        ([, kind, pathData]) => ({ kind, ...box(pathData) })
      )

    it('each line is a path of its own, where it was drawn', async () => {
      const { svg, separated } = await apart(crossing())
      expect(separated).toEqual({ lines: 2, dots: 0, solids: 0, gaps: 0 })
      expect(svg).toContain('<svg width="200" height="200"')
      const paths = pathsOf(svg)
      expect(paths.map((p) => p.kind)).toEqual(['line', 'line'])
      const across = paths.find((p) => p.maxX - p.minX > 100)
      const down = paths.find((p) => p.maxY - p.minY > 100)
      const near = (value, at) => expect(Math.abs(value - at)).toBeLessThanOrEqual(1)
      near(across.minX, 20)
      near(across.maxX, 180)
      near(across.minY, 98)
      near(across.maxY, 103)
      near(down.minY, 20)
      near(down.maxY, 180)
      near(down.minX, 98)
      near(down.maxX, 103)
    })

    it('ink too small to take apart comes back after the pieces, as one path', async () => {
      const { svg } = await apart(fill(crossing(), 20, 20, 30, 26))
      const paths = pathsOf(svg)
      expect(paths.map((p) => p.kind)).toEqual(['line', 'line', undefined])
      expect(paths[2].maxX).toBeLessThan(40)
    })

    it('what counts as small is 15 mm at the printed size', async () => {
      const m = fill(fill(mask(200, 200), 80, 99, 120, 101), 99, 80, 101, 120)
      expect(await apart(m, 0.4)).not.toBeNull()
      expect(await apart(m, 0.3)).toBeNull()
    })

    it('one line, broken, is traced whole, and nothing to set apart is no answer', async () => {
      const line = fill(mask(200, 200), 20, 98, 180, 103)
      expect(await apart(line)).toBeNull()
      fill(line, 120, 90, 124, 110, 0)
      const { svg, separated } = await apart(line)
      expect(separated).toEqual({ lines: 0, dots: 0, solids: 0, gaps: 1 })
      const paths = pathsOf(svg)
      expect(paths).toHaveLength(1)
      expect(paths[0].maxX - paths[0].minX).toBeGreaterThan(150)
    })

    it('too much to set apart says so and draws nothing', async () => {
      // Crosses, fifteen by fifteen: two lines each.
      const m = mask(700, 700)
      for (let y = 10; y < 685; y += 45) {
        for (let x = 10; x < 685; x += 45) {
          fill(m, x, y + 20, x + 41, y + 21)
          fill(m, x + 20, y, x + 21, y + 41)
        }
      }
      expect(await apart(m)).toEqual({ separated: { tooMany: true } })
    })

    it('moves path data by whole pairs, whatever its numbers look like', () => {
      expect(shiftPathData('M1 2C1 2.55 -1.45 3 2 .5L0 0Z', 10, 100)).toBe(
        'M11 102C11 102.55 8.55 103 12 100.5L10 100Z'
      )
      expect(shiftPathData('M1 2Z', 0, 0)).toBe('M1 2Z')
      expect(shiftPathData('', 4, 4)).toBe('')
    })

    it('draws only the kinds of piece it knows', () => {
      const svg = piecesToSvg(
        [
          { kind: 'line', pathData: 'M0 0L1 1Z' },
          { kind: '"><script>', pathData: 'M0 0L1 1Z' },
          { kind: 'dot', pathData: '' },
        ],
        '',
        4,
        4
      )
      expect(svg.match(/<path /g)).toHaveLength(1)
      expect(svg).toContain('data-piece="line"')
      expect(svg).not.toContain('script')
    })
  })

  describe('countSubpaths', () => {
    it('counts one per closed shape', () => {
      expect(countSubpaths('M0 0L1 0L1 1ZM2 2L3 2L3 3Z')).toBe(2)
    })

    it('calls nothing nothing', () => {
      expect(countSubpaths('')).toBe(0)
      expect(countSubpaths(null)).toBe(0)
      expect(countSubpaths(undefined)).toBe(0)
    })
  })
})
