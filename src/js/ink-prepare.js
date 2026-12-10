/**
 * The photo defaults: what a camera picture goes through before it is
 * traced, and the one place both roads to the tracer call.
 *
 * A photograph of a printed symbol has no transparency, paper grain, and
 * twenty times the pixels a 14 mm charm can print. Traced at the file's own
 * resolution every mode makes thousands of shapes of the grain (a panel
 * photograph: 1,270 / 341 / 3,686 / 3,939 across the four modes), and a
 * marker drawing's advisory reads 0.01 mm for a 0.28 mm line, because the
 * thinnest things in the mask are specks. These steps change that:
 *
 *   - The working resolution: the picture is resampled so that one pixel is
 *     PRINT_CELL_MM at the width the design prints (forty pixels per printed
 *     millimeter; 560 px at the editor's 14 mm), never up, never under
 *     WORKING_MIN_PX on the long side. The panel photo goes from 1331 to 560
 *     px and its Line art from 1,303 shapes to 384 by this step alone.
 *   - The median (`smooth`): the 3x3 median ink-extraction.js already offers
 *     for photographs, on for a camera picture. 384 to 224.
 *   - The speck floor (`speckFloor`): pieces of the ink mask under 0.1 mm² at
 *     the printed size are dropped and counted, and Potrace's turdsize is set
 *     to the same number so the two engines agree. 224 to 25; the marker
 *     drawing's advisory 0.014 to 0.275 mm, because the widths are measured
 *     after it.
 *   - The close, on Solid shape only: a 0.1 mm close bridges the gaps crayon
 *     leaves, so the panel's glove and sponge come out whole (8 to 6). Line
 *     art gets no close; closing a line drawing fills its counters.
 *
 * A file is left exactly as it was: the nine library icons, a logo and the
 * repo's fixtures are pinned unchanged, because the floor that helps a
 * photograph deletes a logo's small text (145 shapes to 22). Which picture
 * is a camera's is the quick look's `camera` verdict (quick-look.js): no
 * transparency, and a ground that is not flat at the thumbnail scale. The
 * host passes it with `mmPerPixel`, `smooth` and `speckFloor`; with none of
 * them set, nothing here runs and the trace is the plain one.
 *
 * The other way round, a picture can be too coarse for its print: a 334 px
 * circuit diagram on a 431 mm map prints each pixel 1.3 mm across. Its ink,
 * found at that size, is a line two pixels wide whose edge steps a
 * millimeter at a time, with lettering that runs together. Such a picture,
 * camera's or file's, is enlarged smoothly before anything looks for ink
 * (`enlargeFactor`, `enlargeBy`), which is what lets the trace follow the
 * line the picture's grays describe and not the squares of its pixels.
 *
 * Pure arithmetic over pixel buffers, no DOM: it runs in the trace worker,
 * and the main-thread converter in image-import.js calls the same functions
 * so the two roads cannot drift. A setting the host passes is not a setting
 * the worker uses until the worker names it.
 *
 * @license GPL-3.0-or-later
 */

import { PRINT_CELL_MM } from './print-cell.js';
import {
  extractInk,
  maskToImageData,
  floorPx,
  dropSmallPieces,
  closeMask,
} from './ink-extraction.js';

/** The long side never goes under this many pixels, however small the print. */
export const WORKING_MIN_PX = 400;

/** The speck floor, in square millimeters at the printed size (floorPx's own). */
export const SPECK_FLOOR_MM2 = 0.1;

/** The close on a Solid shape, in millimeters at the printed size. */
export const CLOSE_MM = 0.1;

/**
 * What one pixel of an enlarged picture prints as, in millimeters: under the
 * 0.4 mm line a common nozzle lays, so a pixel's step is smaller than
 * anything the print can show.
 */
export const ENLARGED_CELL_MM = 0.3;

/** The most a picture is enlarged by; past it there is nothing more in it. */
export const ENLARGE_MAX = 4;

/** An enlargement under this is not worth a pass over the picture. */
export const ENLARGE_FROM = 1.5;

/**
 * The most pixels an enlarged picture has: the conversion's own cap
 * (IMAGE_IMPORT_LIMITS.maxPixels), repeated here because image-import.js
 * loads this module; a test pins the two together.
 */
export const ENLARGE_MAX_PIXELS = 2_000_000;

/** The speck Potrace drops by itself, in pixels of the picture as it came. */
const POTRACE_SPECK_PX = 2;

/**
 * By how much a picture is shrunk to be worked at the print's cell.
 *
 * @param {number} width - The picture's pixels across
 * @param {number} height
 * @param {number} printedWidthMm - How wide it will print
 * @returns {number} A factor above 1 to shrink by, or 1 to leave it alone
 */
export function workingFactor(width, height, printedWidthMm) {
  if (!(width > 0) || !(height > 0) || !(printedWidthMm > 0)) return 1;
  const target = Math.round(printedWidthMm / PRINT_CELL_MM);
  let factor = width / target;
  factor = Math.min(factor, Math.max(width, height) / WORKING_MIN_PX);
  return factor > 1 ? factor : 1;
}

/**
 * Shrink a picture by a fractional factor with a box filter: every output
 * pixel is the area-weighted mean of the source pixels under it, edge
 * pixels weighted by how much of them is under it. `downscaleToCap` takes
 * whole-number steps, which would halve a 600 px picture asked for 560.
 *
 * @param {{width: number, height: number, data: Uint8ClampedArray}} imageData
 * @param {number} factor - Above 1
 * @returns {{imageData: object, factor: number}} The picture and the exact
 *   factor applied (the widths are whole pixels)
 */
export function resampleBy(imageData, factor) {
  const { width, height, data } = imageData;
  if (!(factor > 1)) return { imageData, factor: 1 };
  const w = Math.max(1, Math.round(width / factor));
  const h = Math.max(1, Math.round(height / factor));
  const spans = (n, limit) => {
    const s = limit / n;
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
      const start = i * s;
      const end = Math.min(limit, (i + 1) * s);
      const idx = [];
      const wt = [];
      for (let p = Math.floor(start); p < Math.ceil(end); p++) {
        const overlap = Math.min(end, p + 1) - Math.max(start, p);
        if (overlap > 1e-9) {
          idx.push(p);
          wt.push(overlap);
        }
      }
      out[i] = { idx, wt };
    }
    return out;
  };
  const xs = spans(w, width);
  const ys = spans(h, height);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const { idx: yi, wt: yw } = ys[y];
    for (let x = 0; x < w; x++) {
      const { idx: xi, wt: xw } = xs[x];
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let j = 0; j < yi.length; j++) {
        const row = yi[j] * width;
        for (let i = 0; i < xi.length; i++) {
          const wgt = yw[j] * xw[i];
          const o = (row + xi[i]) * 4;
          r += data[o] * wgt;
          g += data[o + 1] * wgt;
          b += data[o + 2] * wgt;
          a += data[o + 3] * wgt;
          n += wgt;
        }
      }
      const d = (y * w + x) * 4;
      out[d] = r / n;
      out[d + 1] = g / n;
      out[d + 2] = b / n;
      out[d + 3] = a / n;
    }
  }
  return { imageData: { width: w, height: h, data: out }, factor: width / w };
}

/**
 * By how much a picture is enlarged because its pixels would show in the
 * print: up to a pixel of ENLARGED_CELL_MM, ENLARGE_MAX times and the
 * conversion's pixel cap, whichever comes first.
 *
 * @param {number} width - The picture's pixels across
 * @param {number} height
 * @param {number} mmPerPixel - What one of its pixels prints as
 * @returns {number} A factor of ENLARGE_FROM or more, or 1 to leave it alone
 */
export function enlargeFactor(width, height, mmPerPixel) {
  if (!(width > 0) || !(height > 0) || !(mmPerPixel > 0)) return 1;
  const factor = Math.min(
    mmPerPixel / ENLARGED_CELL_MM,
    ENLARGE_MAX,
    Math.sqrt(ENLARGE_MAX_PIXELS / (width * height))
  );
  return factor >= ENLARGE_FROM ? factor : 1;
}

/** Catmull and Rom's cubic: through the pixels, with no blur of its own. */
function cubicWeight(t) {
  const x = Math.abs(t);
  if (x <= 1) return 1.5 * x * x * x - 2.5 * x * x + 1;
  if (x < 2) return -0.5 * x * x * x + 2.5 * x * x - 4 * x + 2;
  return 0;
}

/**
 * Enlarge a picture smoothly: every output pixel is a cubic mean of the
 * four source pixels around it each way, the edge pixels repeated past the
 * edge. A gray edge between ink and paper comes out as a gradient across
 * the new pixels, so a threshold on it follows the line and not the squares.
 *
 * @param {{width: number, height: number, data: Uint8ClampedArray}} imageData
 * @param {number} factor - Above 1
 * @returns {{imageData: object, factor: number}} The picture and the exact
 *   factor applied (the widths are whole pixels)
 */
export function enlargeBy(imageData, factor) {
  const { width, height, data } = imageData;
  if (!(factor > 1)) return { imageData, factor: 1 };
  const w = Math.max(1, Math.round(width * factor));
  const h = Math.max(1, Math.round(height * factor));
  const taps = (n, limit) => {
    const out = new Array(n);
    const step = limit / n;
    for (let i = 0; i < n; i++) {
      const at = (i + 0.5) * step - 0.5;
      const first = Math.floor(at) - 1;
      const idx = [];
      const wt = [];
      let sum = 0;
      for (let p = first; p < first + 4; p++) {
        const weight = cubicWeight(at - p);
        if (weight === 0) continue;
        idx.push(Math.min(limit - 1, Math.max(0, p)));
        wt.push(weight);
        sum += weight;
      }
      out[i] = { idx, wt: wt.map((v) => v / sum) };
    }
    return out;
  };
  const xs = taps(w, width);
  const ys = taps(h, height);
  // Across first, kept as fractions, so the second pass rounds once.
  const wide = new Float32Array(w * height * 4);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < w; x++) {
      const { idx, wt } = xs[x];
      const d = (y * w + x) * 4;
      for (let k = 0; k < idx.length; k++) {
        const o = (row + idx[k]) * 4;
        wide[d] += data[o] * wt[k];
        wide[d + 1] += data[o + 1] * wt[k];
        wide[d + 2] += data[o + 2] * wt[k];
        wide[d + 3] += data[o + 3] * wt[k];
      }
    }
  }
  const out = new Uint8ClampedArray(w * h * 4);
  const sum = new Float32Array(4);
  for (let y = 0; y < h; y++) {
    const { idx, wt } = ys[y];
    for (let x = 0; x < w; x++) {
      sum.fill(0);
      for (let k = 0; k < idx.length; k++) {
        const o = (idx[k] * w + x) * 4;
        sum[0] += wide[o] * wt[k];
        sum[1] += wide[o + 1] * wt[k];
        sum[2] += wide[o + 2] * wt[k];
        sum[3] += wide[o + 3] * wt[k];
      }
      out.set(sum, (y * w + x) * 4);
    }
  }
  return { imageData: { width: w, height: h, data: out }, factor: w / width };
}

/** The modes that find ink in a picture; the others keep its colors. */
const INK_MASK_MODES = new Set(['lineart', 'silhouette']);

/**
 * The picture the trace works on. A camera picture with a known printed
 * width is resampled to the print's cell; a picture whose pixels would show
 * in the print is enlarged, when the mode finds ink (the modes that keep a
 * picture's colors would be handed the blends between them); anything else
 * is handed back as it came, with the millimeters per pixel it arrived with.
 *
 * @param {{width: number, height: number, data: Uint8ClampedArray}} pixels
 * @param {object|null} ink - The ink settings; `camera`, `mode` and
 *   `mmPerPixel` (millimeters one SOURCE pixel prints as) decide
 * @returns {{pixels: object, mmPerPixel: number, working: object|null,
 *   grownBy: number}} `mmPerPixel` is for the pixels handed back; `working`
 *   says what was done; `grownBy` is the enlargement, 1 for none
 */
export function workingPicture(pixels, ink) {
  const mmPerPixel = ink && ink.mmPerPixel > 0 ? ink.mmPerPixel : 0;
  const asItCame = { pixels, mmPerPixel, working: null, grownBy: 1 };
  if (!ink || !(mmPerPixel > 0)) return asItCame;
  const printedWidthMm = mmPerPixel * pixels.width;
  const worked = (imageData, more = {}) => ({
    pixels: imageData,
    mmPerPixel: printedWidthMm / imageData.width,
    working: {
      from: pixels.width,
      width: imageData.width,
      height: imageData.height,
      factor: +(pixels.width / imageData.width).toFixed(2),
      printedWidthMm: +printedWidthMm.toFixed(2),
      ...more,
    },
  });
  if (ink.camera) {
    const factor = workingFactor(pixels.width, pixels.height, printedWidthMm);
    if (factor > 1) {
      return { ...worked(resampleBy(pixels, factor).imageData), grownBy: 1 };
    }
  }
  if (!INK_MASK_MODES.has(ink.mode)) return asItCame;
  const grow = enlargeFactor(pixels.width, pixels.height, mmPerPixel);
  if (!(grow > 1)) return asItCame;
  const { imageData, factor } = enlargeBy(pixels, grow);
  return { ...worked(imageData, { enlarged: true }), grownBy: factor };
}

/**
 * The ink stage with the photo defaults: the median (through extractInk's
 * own `denoise`), the speck floor, the close on a Solid shape. The mask that
 * comes back is the one to measure line widths on and to trace.
 *
 * @param {object} pixels - The picture the trace works on (see workingPicture)
 * @param {object} ink - The ink settings, `mmPerPixel` being the one for
 *   THESE pixels and `grownBy` how much they were enlarged
 * @param {{makeImageData: Function}} deps
 * @returns {{pixels: object, mask: Uint8Array|null, summary: object,
 *   turdsize: number|undefined}} `turdsize` is the floor for Potrace, when
 *   the floor ran; on an enlarged picture with no floor, Potrace's own
 *   speck at the size the picture came in
 */
export function inkStage(pixels, ink, { makeImageData }) {
  const extracted = extractInk(pixels, {
    ...ink,
    denoise: !!ink.smooth,
    makeImageData,
  });
  const { width, height } = pixels;
  let mask = extracted.mask;
  const mmPerPixel = ink.mmPerPixel > 0 ? ink.mmPerPixel : 0;
  const floor =
    mask && ink.speckFloor && mmPerPixel > 0 ? floorPx(mmPerPixel) : 0;
  let specks = 0;
  let closed = false;
  if (floor > 0) {
    mask = new Uint8Array(mask);
    specks = dropSmallPieces(mask, width, height, floor);
  }
  if (mask && ink.mode === 'silhouette' && ink.camera && mmPerPixel > 0) {
    const radius = Math.max(1, Math.round(CLOSE_MM / mmPerPixel));
    mask = closeMask(mask, width, height, radius);
    // A close can leave a sliver where two gaps met; the floor takes it, and
    // what it takes here is not a speck a person would count.
    if (floor > 0) dropSmallPieces(mask, width, height, floor);
    closed = true;
  }
  const changed = mask !== extracted.mask;
  return {
    pixels: changed
      ? maskToImageData(mask, width, height, makeImageData)
      : extracted.imageData,
    mask,
    summary: {
      ...extracted.summary,
      specksDropped: specks,
      speckFloorMm2: floor > 0 ? SPECK_FLOOR_MM2 : null,
      closed,
      ...(mmPerPixel > 0
        ? { printedWidthMm: +(mmPerPixel * width).toFixed(2) }
        : {}),
    },
    turdsize:
      floor > 0
        ? Math.round(floor)
        : ink.grownBy > 1
          ? Math.round(POTRACE_SPECK_PX * ink.grownBy * ink.grownBy)
          : undefined,
  };
}
