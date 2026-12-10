/**
 * The picture tracer's Potrace engine.
 *
 * This is the whole of the JavaScript side: load the wasm once, hand it an ink
 * mask, get back SVG path data. Deciding what counts as ink, and what to do
 * with the drawing afterwards, belongs to the code that already does it.
 *
 * The wasm and its loader are build output, written by
 * scripts/build-potrace-wasm.sh, and they live apart on purpose:
 *
 *   - `vendor/potrace/potrace.mjs` is JavaScript, so the bundler treats it as
 *     code. Vite refuses to let a module import a .js file out of public/
 *     ("copied as-is on build, can only be referenced via <script src>"), and
 *     as a lazy chunk it is also a payload the bundle budget can see.
 *   - `public/wasm/potrace/potrace.wasm` keeps a stable, unhashed URL, with
 *     the upstream COPYING and the build's README beside it. The GPL asks the
 *     source of a distributed binary to be findable, and a fixed address is
 *     how a person checks the checksum of the thing actually served.
 *
 * This file is the only hand-written part of it.
 *
 * @license GPL-3.0-or-later
 */

/** Where the binary is served from. Given to emscripten as its locateFile. */
export const POTRACE_WASM_URL = '/wasm/potrace/potrace.wasm';

/**
 * Potrace's own defaults, copied from potracelib.c so that "leave it alone"
 * means the same thing here as it does in the library.
 */
export const POTRACE_DEFAULTS = Object.freeze({
  /** Ignore any speck smaller than this many pixels. */
  turdsize: 2,
  /** How an ambiguous turn is resolved. 4 is potrace's MINORITY. */
  turnpolicy: 4,
  /** Corner threshold. 0 makes every corner sharp; 1.34 rounds everything. */
  alphamax: 1.0,
  /** How far an optimized curve may stray from the one it replaces. */
  opttolerance: 0.2,
});

/**
 * What Forge asks Potrace for, where it differs from the library's own answer.
 *
 * Potrace's own opttolerance is 0.2, which follows a boundary so closely
 * that the ring flatten - which turns every curve into a fixed number of
 * points - is handed 2.4x as many points as the other engine produces, and
 * gives back the whole of Potrace's speed and a little more.
 *
 * Over twelve pictures, Line art: at 0.2 the trace and the flatten together
 * cost 4,671 ms against imagetracerjs's 4,071; at 1.0 they cost 3,978. The
 * drawing does not change - same shape count, same overlap, same line width
 * to a hundredth of a millimeter - so this buys the difference for nothing.
 */
export const FORGE_POTRACE_SETTINGS = Object.freeze({
  opttolerance: 1.0,
});

let modulePromise = null;

/**
 * Load the Potrace module, once per page.
 *
 * @param {() => Promise<object>} [loader] where the module comes from. The
 *   default is the built loader; tests and the build's own verification pass
 *   their own so they can point at a file on disk.
 * @param {object} [options]
 * @param {string} [options.wasmUrl] where the binary is, if not the served
 *   one. Node has no site to fetch from, so the tests give it a path.
 * @returns {Promise<object>} the instantiated emscripten module
 */
export function loadPotrace(loader, options = {}) {
  if (!modulePromise) {
    const importModule =
      loader || (() => import('../../vendor/potrace/potrace.mjs'));
    const wasmUrl = options.wasmUrl || POTRACE_WASM_URL;
    modulePromise = Promise.resolve()
      .then(importModule)
      .then((mod) => {
        const factory = mod?.default || mod;
        if (typeof factory !== 'function') {
          throw new Error('The Potrace module did not export a loader.');
        }
        // Told outright rather than left to be worked out from the chunk's own
        // URL, which a bundler is free to rename and move.
        return factory({ locateFile: () => wasmUrl });
      })
      .catch((error) => {
        // A failed load must not poison every later attempt: a person who
        // loses the network mid-session can retry by tracing again.
        modulePromise = null;
        throw error;
      });
  }
  return modulePromise;
}

/** Forget the loaded module. Tests use this; nothing in the app does. */
export function resetPotrace() {
  modulePromise = null;
}

/**
 * Trace an ink mask.
 *
 * @param {Uint8Array|Uint8ClampedArray} mask one byte per pixel, non-zero is
 *   ink, row 0 at the top
 * @param {number} width pixels
 * @param {number} height pixels
 * @param {object} [options] any of POTRACE_DEFAULTS, plus `loader` and
 *   `wasmUrl`
 * @returns {Promise<string>} SVG path data, to be filled EVEN-ODD. Empty when
 *   the picture held no ink.
 */
export async function trace(mask, width, height, options = {}) {
  if (!(width > 0) || !(height > 0)) {
    throw new Error(`Cannot trace a ${width}x${height} picture.`);
  }
  if (mask.length !== width * height) {
    throw new Error(
      `The mask does not match its size: ${width}x${height} needs ${width * height} bytes, got ${mask.length}.`
    );
  }

  const settings = { ...POTRACE_DEFAULTS, ...options };
  const mod = await loadPotrace(options.loader, { wasmUrl: options.wasmUrl });

  const ptr = mod._malloc(mask.length);
  if (!ptr) throw new Error('Potrace ran out of memory reading the picture.');

  let pathData;
  try {
    // Read HEAPU8 after the allocation, never before: the module is built with
    // ALLOW_MEMORY_GROWTH, and a growth swaps the buffer out from under any
    // view taken earlier.
    mod.HEAPU8.set(mask, ptr);
    const resultPtr = mod._potrace_trace_to_path(
      ptr,
      width,
      height,
      settings.turdsize,
      settings.turnpolicy,
      settings.alphamax,
      settings.opttolerance
    );
    if (!resultPtr) throw new Error('Potrace could not trace this picture.');
    try {
      pathData = mod.UTF8ToString(resultPtr);
    } finally {
      mod._potrace_free_result(resultPtr);
    }
  } finally {
    mod._free(ptr);
  }

  return pathData;
}

/**
 * Wrap path data in the same envelope the other engine writes, so everything
 * downstream reads one shape of document whichever engine drew it.
 *
 * Potrace answers in one color, and its boundaries and holes only make a
 * drawing when they are filled EVEN-ODD, so the rule is written on the path
 * rather than left to a default.
 *
 * @param {string} pathData from trace(); empty means the picture held no ink
 * @param {number} width pixels
 * @param {number} height pixels
 * @returns {string}
 */
export function pathDataToSvg(pathData, width, height) {
  const shape = pathData
    ? `<path fill="rgb(0,0,0)" fill-rule="evenodd" d="${pathData}"/>`
    : '';
  return (
    `<svg width="${width}" height="${height}" version="1.1" ` +
    `xmlns="http://www.w3.org/2000/svg">${shape}</svg>`
  );
}

/**
 * Path data from trace(), moved by (dx, dy): a piece traced in a box of its
 * own goes back to its place in the picture. The glue writes absolute M, C,
 * L and Z only, so every number is one of an x, y pair.
 *
 * @param {string} pathData from trace()
 * @param {number} dx
 * @param {number} dy
 * @returns {string}
 */
export function shiftPathData(pathData, dx, dy) {
  if (!pathData || (!dx && !dy)) return pathData;
  let isX = false;
  return pathData.replace(/-?\d*\.?\d+/g, (text) => {
    isX = !isX;
    return String(+(Number(text) + (isX ? dx : dy)).toFixed(3));
  });
}

/** What a piece set apart can be (line-separation.js). */
const PIECE_KINDS = new Set(['line', 'dot', 'solid']);

/**
 * The envelope for a drawing whose lines were set apart: each piece a path
 * of its own that says so (`data-piece`), then the ink left as it was. The
 * pieces overlap where lines cross, and a reader told by `data-piece` knows a
 * piece's holes are the rings of its own path only.
 *
 * @param {Array<{kind: 'line'|'dot'|'solid', pathData: string}>} pieces
 * @param {string} restData path data of the ink left whole; may be empty
 * @param {number} width pixels
 * @param {number} height pixels
 * @returns {string}
 */
export function piecesToSvg(pieces, restData, width, height) {
  const shapes = [];
  for (const piece of pieces) {
    if (!piece.pathData || !PIECE_KINDS.has(piece.kind)) continue;
    shapes.push(
      `<path data-piece="${piece.kind}" fill="rgb(0,0,0)" fill-rule="evenodd" d="${piece.pathData}"/>`
    );
  }
  if (restData) {
    shapes.push(
      `<path fill="rgb(0,0,0)" fill-rule="evenodd" d="${restData}"/>`
    );
  }
  return (
    `<svg width="${width}" height="${height}" version="1.1" ` +
    `xmlns="http://www.w3.org/2000/svg">${shapes.join('')}</svg>`
  );
}

/**
 * A line drawing traced with its lines set apart (line-separation.js): each
 * in its own box and put back in place, and the ink that stayed together as
 * it always was.
 *
 * @param {Uint8Array|Uint8ClampedArray} mask one byte per pixel, non-zero is ink
 * @param {number} width pixels
 * @param {number} height pixels
 * @param {number} mmPerPixel the printed size of a pixel, when it is known
 * @param {object} settings as trace() takes them
 * @param {Function} [traceMask] what traces a mask
 * @returns {Promise<{svg?: string, separated: {lines?: number, dots?: number,
 *   solids?: number, gaps?: number, tooMany?: boolean}}|null>} null when the
 *   drawing had nothing to set apart; no `svg` when it had too much
 */
export async function traceSeparated(
  mask,
  width,
  height,
  mmPerPixel,
  settings,
  traceMask = trace
) {
  const { separateLines, pieceMask, SEPARATE_MIN_SIDE_MM } =
    await import('./line-separation.js');
  const split = separateLines(mask, width, height, {
    minSidePx:
      mmPerPixel > 0
        ? Math.max(8, Math.round(SEPARATE_MIN_SIDE_MM / mmPerPixel))
        : undefined,
  });
  if (split.tooMany) return { separated: { tooMany: true } };
  if (!split.pieces.length && !split.gaps) return null;
  const pieces = [];
  for (const piece of split.pieces) {
    const pathData = await traceMask(
      pieceMask(piece),
      piece.width,
      piece.height,
      settings
    );
    if (pathData) {
      pieces.push({
        kind: piece.kind,
        pathData: shiftPathData(pathData, piece.x, piece.y),
      });
    }
  }
  const rest = await traceMask(split.rest, width, height, settings);
  const count = (kind) => pieces.filter((p) => p.kind === kind).length;
  return {
    svg: piecesToSvg(pieces, rest, width, height),
    separated: {
      lines: count('line'),
      dots: count('dot'),
      solids: count('solid'),
      gaps: split.gaps,
    },
  };
}

/**
 * How many closed shapes a piece of path data holds. Each 'M' starts one, so
 * this counts boundaries and holes alike.
 *
 * @param {string} pathData
 * @returns {number}
 */
export function countSubpaths(pathData) {
  if (!pathData) return 0;
  let count = 0;
  for (let i = 0; i < pathData.length; i++) {
    if (pathData[i] === 'M') count++;
  }
  return count;
}
