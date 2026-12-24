/**
 * Unit tests for src/worker/mesh-stats.js (OFF triangle counting for
 * buffer-delivered outputs).
 * @license GPL-3.0-or-later
 */

import { describe, it, expect } from 'vitest';
import { parseOffTriangleCount } from '../../src/worker/mesh-stats.js';

const OFF_INLINE = 'OFF 8 12 24\n0 0 0\n1 0 0\n';
const OFF_NEXT_LINE = 'OFF\n8 12 24\n0 0 0\n1 0 0\n';
const COFF = 'COFF 4 6 12\n0 0 0 255 0 0 255\n';

describe('parseOffTriangleCount', () => {
  it('parses the inline-header face count from a string', () => {
    expect(parseOffTriangleCount(OFF_INLINE)).toBe(12);
  });

  it('parses the counts-on-second-line variant', () => {
    expect(parseOffTriangleCount(OFF_NEXT_LINE)).toBe(12);
  });

  it('parses COFF (per-vertex color) headers', () => {
    expect(parseOffTriangleCount(COFF)).toBe(6);
  });

  it('parses an ArrayBuffer payload (the render-colors default path)', () => {
    const buffer = new TextEncoder().encode(OFF_INLINE).buffer;
    expect(parseOffTriangleCount(buffer)).toBe(12);
  });

  it('parses a Uint8Array payload', () => {
    const bytes = new TextEncoder().encode(OFF_NEXT_LINE);
    expect(parseOffTriangleCount(bytes)).toBe(12);
  });

  const box = (header) =>
    `${header}\n` +
    '0 0 0\n10 0 0\n10 10 0\n0 10 0\n0 0 10\n10 0 10\n10 10 10\n0 10 10\n' +
    '4 0 1 2 3 255 0 0\n4 4 5 6 7\n4 0 1 5 4\n4 1 2 6 5\n4 2 3 7 6\n4 3 0 4 7\n';

  it('counts the triangles a box of six squares is made of', () => {
    expect(parseOffTriangleCount(box('OFF 8 6 0'))).toBe(12);
    expect(parseOffTriangleCount(box('OFF\n8 6 0'))).toBe(12);
    const bytes = new TextEncoder().encode(box('OFF 8 6 0'));
    expect(parseOffTriangleCount(bytes)).toBe(12);
    expect(parseOffTriangleCount(bytes.buffer)).toBe(12);
  });

  it('counts mixed faces, and passes over notes and empty lines', () => {
    const mixed = 'OFF 5 3 0\n# corners\n0 0 0\n1 0 0\n1 1 0\n0 1 0\n\n0 0 1\n3 0 1 4\n5 0 1 2 3 4\n4 0 1 2 3';
    expect(parseOffTriangleCount(mixed)).toBe(1 + 3 + 2);
  });

  it('only decodes the head of a large buffer', () => {
    const big = OFF_INLINE + 'x'.repeat(5 * 1024 * 1024);
    const buffer = new TextEncoder().encode(big).buffer;
    expect(parseOffTriangleCount(buffer)).toBe(12);
  });

  it('returns 0 for garbage or non-OFF payloads', () => {
    expect(parseOffTriangleCount('solid box\nfacet normal 0 0 1\n')).toBe(0);
    expect(parseOffTriangleCount(new Uint8Array([0, 1, 2, 3, 255]).buffer)).toBe(
      0
    );
    expect(parseOffTriangleCount(null)).toBe(0);
    expect(parseOffTriangleCount(42)).toBe(0);
  });
});
