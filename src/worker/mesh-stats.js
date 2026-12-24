/**
 * Mesh statistics helpers for worker render outputs.
 * @license GPL-3.0-or-later
 *
 * OFF headers arrive either as `OFF <v> <f> <e>` on one line or with the
 * counts on the line after the keyword; COFF (per-vertex colors) shares the
 * shape. The header counts faces, and a face can have more than three corners:
 * the engine writes a plain box as six squares. A face of n corners is n - 2
 * triangles, so the triangles are counted from the faces themselves.
 */

const OFF_HEADER_INLINE = /^C?OFF\s+(\d+)\s+(\d+)[^\n]*/m;
const OFF_HEADER_NEXT_LINE = /^C?OFF\b[^\n]*\n\s*(\d+)\s+(\d+)[^\n]*/m;

const NEWLINE = 10;
const HASH = 35;
const ZERO = 48;
const NINE = 57;

/**
 * Triangles in the face lines, or null when the file ends before its last face.
 * @param {Uint8Array} bytes
 * @param {number} start - Where the line after the counts begins
 * @param {number} vertices - Vertex lines to pass over first
 * @param {number} faces - Face lines to read
 * @returns {number|null}
 */
function trianglesInFaces(bytes, start, vertices, faces) {
  let line = 0;
  let triangles = 0;
  let at = start;
  while (line < vertices + faces) {
    while (at < bytes.length && bytes[at] <= 32) at++;
    if (at >= bytes.length) return null;
    if (bytes[at] !== HASH) {
      if (line >= vertices) {
        let corners = 0;
        while (bytes[at] >= ZERO && bytes[at] <= NINE) {
          corners = corners * 10 + bytes[at] - ZERO;
          at++;
        }
        triangles += Math.max(0, corners - 2);
      }
      line++;
    }
    while (at < bytes.length && bytes[at] !== NEWLINE) at++;
  }
  return triangles;
}

/**
 * Count the triangles of an OFF/COFF payload.
 *
 * Accepts the render output in any of the shapes the worker sees: a text
 * string, an ArrayBuffer, or a Uint8Array. Only the first kilobyte is decoded,
 * for the header; the faces are read as bytes, one number a line, so huge
 * meshes stay undecoded.
 *
 * @param {string|ArrayBuffer|Uint8Array} input
 * @returns {number} triangles; the header's face count when the faces are not
 *   all there; 0 when no OFF header is found
 */
export function parseOffTriangleCount(input) {
  let head = '';
  let bytes = null;
  if (typeof input === 'string') {
    head = input.slice(0, 1024);
    bytes = new TextEncoder().encode(input);
  } else if (input && typeof input.byteLength === 'number') {
    // Duck-typed instead of instanceof: buffers can cross realms (worker
    // boundaries, test environments) where instanceof fails.
    try {
      bytes = ArrayBuffer.isView(input)
        ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
        : new Uint8Array(input);
      head = new TextDecoder().decode(bytes.subarray(0, 1024));
    } catch {
      return 0;
    }
  } else {
    return 0;
  }

  const match =
    head.match(OFF_HEADER_INLINE) || head.match(OFF_HEADER_NEXT_LINE);
  if (!match) return 0;
  const vertices = parseInt(match[1], 10);
  const faces = parseInt(match[2], 10);
  return (
    trianglesInFaces(bytes, match.index + match[0].length, vertices, faces) ??
    faces
  );
}
