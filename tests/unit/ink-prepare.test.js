/**
 * The photo defaults: the working resolution, the
 * median, the speck floor and the close, as the one module both roads to the
 * tracer call. Pure arithmetic over hand-built pictures small enough to read.
 *
 * @license GPL-3.0-or-later
 */
import { describe, it, expect } from 'vitest';
import {
  WORKING_MIN_PX,
  SPECK_FLOOR_MM2,
  ENLARGED_CELL_MM,
  ENLARGE_MAX,
  ENLARGE_MAX_PIXELS,
  workingFactor,
  resampleBy,
  enlargeFactor,
  enlargeBy,
  workingPicture,
  inkStage,
} from '../../src/js/ink-prepare.js';
import { IMAGE_IMPORT_LIMITS } from '../../src/js/image-import.js';
import { PRINT_CELL_MM } from '../../src/js/print-cell.js';
import { componentCount } from '../../src/js/ink-extraction.js';

const makeImageData = (width, height) => ({
  width,
  height,
  data: new Uint8ClampedArray(width * height * 4),
});

/** A white picture with black rectangles painted on it. */
function paper(width, height, rects) {
  const img = makeImageData(width, height);
  img.data.fill(255);
  for (const [x0, y0, w, h] of rects) {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        const i = (y * width + x) * 4;
        img.data[i] = 0;
        img.data[i + 1] = 0;
        img.data[i + 2] = 0;
      }
    }
  }
  return img;
}

const INK = { mode: 'lineart', lightnessMax: 55, chromaMax: 25 };

describe('the working resolution', () => {
  it('forty pixels per printed millimeter: 1400 px at 14 mm shrinks by 2.5', () => {
    expect(PRINT_CELL_MM).toBe(0.025);
    expect(workingFactor(1400, 1000, 14)).toBeCloseTo(2.5, 5);
  });

  it('never grows a picture, and leaves one already at the cell alone', () => {
    expect(workingFactor(560, 400, 14)).toBe(1);
    expect(workingFactor(300, 300, 14)).toBe(1);
  });

  it('never goes under 400 px on the long side, whatever the print', () => {
    // 1400 px wide printing at 3 mm would want 120 px; the long side stays
    // at WORKING_MIN_PX instead, so the factor is 1400 / 400.
    expect(WORKING_MIN_PX).toBe(400);
    expect(workingFactor(1400, 500, 3)).toBeCloseTo(3.5, 5);
    // A tall picture: the long side is its height.
    expect(workingFactor(500, 1400, 3)).toBeCloseTo(3.5, 5);
  });

  it('a picture with no size or no printed width is left alone', () => {
    expect(workingFactor(0, 0, 14)).toBe(1);
    expect(workingFactor(1400, 1000, 0)).toBe(1);
  });
});

describe('resampleBy: a fractional box filter', () => {
  it('halving a checkerboard gives the mean of each block', () => {
    const img = makeImageData(4, 4);
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const v = (x + y) % 2 === 0 ? 0 : 255;
        const i = (y * 4 + x) * 4;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
        img.data[i + 3] = 255;
      }
    }
    const { imageData, factor } = resampleBy(img, 2);
    expect(factor).toBe(2);
    expect(imageData.width).toBe(2);
    expect(imageData.height).toBe(2);
    // 127.5 rounds to 128 in a clamped array.
    for (let p = 0; p < 4; p++) expect(imageData.data[p * 4]).toBe(128);
    expect(imageData.data[3]).toBe(255);
  });

  it('a flat color survives a fractional factor exactly, at the rounded size', () => {
    const img = makeImageData(600, 450);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = 10;
      img.data[i + 1] = 200;
      img.data[i + 2] = 30;
      img.data[i + 3] = 255;
    }
    const { imageData } = resampleBy(img, 600 / 560);
    expect(imageData.width).toBe(560);
    expect(imageData.height).toBe(420);
    // One count, not a million assertions: the board runs this beside two
    // hundred other files.
    let wrong = 0;
    for (let i = 0; i < imageData.data.length; i += 4) {
      if (
        imageData.data[i] !== 10 ||
        imageData.data[i + 1] !== 200 ||
        imageData.data[i + 2] !== 30 ||
        imageData.data[i + 3] !== 255
      ) {
        wrong++;
      }
    }
    expect(wrong).toBe(0);
  });

  it('a factor of one or less hands the picture back untouched', () => {
    const img = makeImageData(10, 10);
    expect(resampleBy(img, 1).imageData).toBe(img);
    expect(resampleBy(img, 0.5).imageData).toBe(img);
  });

  it('an edge keeps its place: a half-black picture halved is half black', () => {
    const img = paper(200, 100, [[0, 0, 100, 100]]);
    const { imageData } = resampleBy(img, 2.5);
    expect(imageData.width).toBe(80);
    // Column 39 is still black, column 40 still white: the edge at x = 100
    // lands between output columns 39 and 40 (each 2.5 source pixels wide).
    expect(imageData.data[(20 * 80 + 39) * 4]).toBe(0);
    expect(imageData.data[(20 * 80 + 40) * 4]).toBe(255);
  });
});

describe('workingPicture: only a camera picture with a printed width', () => {
  it('resamples a camera picture to the cell and re-scales its millimeters per pixel', () => {
    const img = paper(1400, 1000, [[100, 100, 400, 400]]);
    const out = workingPicture(img, {
      ...INK,
      camera: true,
      mmPerPixel: 14 / 1400,
    });
    expect(out.pixels.width).toBe(560);
    expect(out.pixels.height).toBe(400);
    expect(out.mmPerPixel).toBeCloseTo(0.025, 6);
    expect(out.working).toEqual({
      from: 1400,
      width: 560,
      height: 400,
      factor: 2.5,
      printedWidthMm: 14,
    });
  });

  it('leaves a file at its own pixels, whatever its width', () => {
    const img = paper(1400, 1000, []);
    const out = workingPicture(img, { ...INK, camera: false, mmPerPixel: 0.01 });
    expect(out.pixels).toBe(img);
    expect(out.working).toBeNull();
    expect(out.mmPerPixel).toBe(0.01);
  });

  it('leaves a camera picture alone when nobody said how wide it prints', () => {
    const img = paper(1400, 1000, []);
    const out = workingPicture(img, { ...INK, camera: true });
    expect(out.pixels).toBe(img);
    expect(out.working).toBeNull();
    expect(out.mmPerPixel).toBe(0);
  });

  it('and with no ink settings at all', () => {
    const img = paper(40, 40, []);
    expect(workingPicture(img, null).pixels).toBe(img);
  });
});

describe('inkStage: the median, the floor and the close', () => {
  // A 200 x 200 picture at 0.025 mm per pixel (a 5 mm print): a 60 x 60
  // block and a 2 x 2 speck. The floor at that cell is 160 px.
  const scene = () =>
    paper(200, 200, [
      [50, 50, 60, 60],
      [150, 20, 2, 2],
    ]);
  const at = { camera: true, mmPerPixel: 0.025 };

  it('the floor drops the speck, counts it, and hands Potrace the same floor', () => {
    const out = inkStage(scene(), { ...INK, ...at, speckFloor: true }, {
      makeImageData,
    });
    expect(out.summary.specksDropped).toBe(1);
    expect(out.summary.speckFloorMm2).toBe(SPECK_FLOOR_MM2);
    expect(out.turdsize).toBe(160);
    expect(componentCount(out.mask, 200, 200)).toBe(1);
    // The speck is gone from the mask and from the painted picture alike.
    expect(out.mask[20 * 200 + 150]).toBe(0);
    expect(out.pixels.data[(20 * 200 + 150) * 4]).toBe(255);
    expect(out.summary.printedWidthMm).toBe(5);
  });

  it('with the switch off nothing is dropped and Potrace gets no floor', () => {
    const out = inkStage(scene(), { ...INK, ...at, speckFloor: false }, {
      makeImageData,
    });
    expect(out.summary.specksDropped).toBe(0);
    expect(out.summary.speckFloorMm2).toBeNull();
    expect(out.turdsize).toBeUndefined();
    expect(componentCount(out.mask, 200, 200)).toBe(2);
  });

  it('a file never gets the floor, even with the switch on', () => {
    const out = inkStage(
      scene(),
      { ...INK, camera: false, mmPerPixel: 0, speckFloor: true },
      { makeImageData }
    );
    expect(out.summary.specksDropped).toBe(0);
    expect(out.turdsize).toBeUndefined();
  });

  it('the close bridges a crayon gap on a Solid shape, and only there', () => {
    // Two blocks three pixels apart: at 0.025 mm per pixel the close's
    // radius is four, wide enough to join them.
    const gap = paper(120, 60, [
      [10, 10, 40, 40],
      [53, 10, 40, 40],
    ]);
    const solid = inkStage(
      { ...gap },
      { mode: 'silhouette', lightnessMax: 55, ...at },
      { makeImageData }
    );
    expect(solid.summary.closed).toBe(true);
    expect(componentCount(solid.mask, 120, 60)).toBe(1);
    const lines = inkStage(gap, { ...INK, ...at }, { makeImageData });
    expect(lines.summary.closed).toBe(false);
    expect(componentCount(lines.mask, 120, 60)).toBe(2);
  });

  it('the median runs through extractInk when the switch is on, and says so', () => {
    const speckled = paper(60, 60, [[30, 30, 1, 1]]);
    const smoothed = inkStage(speckled, { ...INK, ...at, smooth: true }, {
      makeImageData,
    });
    expect(smoothed.summary.denoised).toBe(true);
    expect(componentCount(smoothed.mask, 60, 60)).toBe(0);
    const raw = inkStage(speckled, { ...INK, ...at, smooth: false }, {
      makeImageData,
    });
    expect(raw.summary.denoised).toBe(false);
    expect(componentCount(raw.mask, 60, 60)).toBe(1);
  });
});

describe('enlargeFactor: a picture that prints coarse', () => {
  it('a 334 px picture on a 431 mm map is enlarged four times, the most there is', () => {
    expect(ENLARGE_MAX).toBe(4);
    expect(enlargeFactor(334, 348, 431 / 334)).toBe(4);
  });

  it('aims at a pixel of 0.3 mm: 0.8 mm a pixel is enlarged by 0.8 / 0.3', () => {
    expect(ENLARGED_CELL_MM).toBe(0.3);
    expect(enlargeFactor(600, 450, 0.8)).toBeCloseTo(0.8 / 0.3, 6);
  });

  it('leaves a picture that prints fine enough alone', () => {
    // 1200 px on 480 mm is 0.4 mm a pixel: under half again the cell.
    expect(enlargeFactor(1200, 900, 0.4)).toBe(1);
    // A charm: 700 px on 14 mm.
    expect(enlargeFactor(700, 700, 0.02)).toBe(1);
  });

  it('stays inside the pixel cap the conversion has, which is its own', () => {
    expect(ENLARGE_MAX_PIXELS).toBe(IMAGE_IMPORT_LIMITS.maxPixels);
    // 800 x 600 at 1 mm a pixel would want 3.33; the cap allows 2.04.
    const factor = enlargeFactor(800, 600, 1);
    expect(factor).toBeCloseTo(Math.sqrt(2_000_000 / 480_000), 6);
    expect(800 * 600 * factor * factor).toBeLessThanOrEqual(2_000_000 + 1);
    // 1000 x 1000 at 1 mm a pixel: the cap allows 1.41, which is not worth it.
    expect(enlargeFactor(1000, 1000, 1)).toBe(1);
  });

  it('a picture with no size or no printed size is left alone', () => {
    expect(enlargeFactor(0, 100, 1)).toBe(1);
    expect(enlargeFactor(100, 100, 0)).toBe(1);
  });
});

describe('enlargeBy: a smooth enlargement', () => {
  it('a flat color survives exactly, at the rounded size', () => {
    const img = makeImageData(10, 7);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = 200;
      img.data[i + 1] = 100;
      img.data[i + 2] = 50;
      img.data[i + 3] = 255;
    }
    const out = enlargeBy(img, 2.5);
    expect(out.imageData.width).toBe(25);
    expect(out.imageData.height).toBe(18);
    expect(out.factor).toBeCloseTo(2.5, 6);
    for (let i = 0; i < out.imageData.data.length; i += 4) {
      expect(out.imageData.data[i]).toBe(200);
      expect(out.imageData.data[i + 1]).toBe(100);
      expect(out.imageData.data[i + 2]).toBe(50);
      expect(out.imageData.data[i + 3]).toBe(255);
    }
  });

  it('an edge keeps its place: a half-black picture stays half black', () => {
    const out = enlargeBy(paper(20, 8, [[0, 0, 10, 8]]), 4).imageData;
    expect(out.width).toBe(80);
    for (let y = 0; y < out.height; y++) {
      let dark = 0;
      for (let x = 0; x < out.width; x++) {
        if (out.data[(y * out.width + x) * 4] < 128) dark++;
      }
      expect(dark).toBe(40);
    }
  });

  it('a slanted line comes out without the steps of its pixels', () => {
    // A line two pixels thick going down one pixel in two across, as a
    // scanner or a drawing program gives it: each pixel as gray as the line
    // covers it. Its ink found at this size has an edge that holds still and
    // then jumps a pixel (four rows, once enlarged); found after a smooth
    // enlargement the edge moves a row at a time, along the line drawn.
    const img = paper(40, 30, []);
    const inLine = (x, y) => {
      const top = 5 + x * 0.5;
      return x >= 4 && x < 36 && y >= top && y < top + 2;
    };
    for (let y = 0; y < 30; y++) {
      for (let x = 0; x < 40; x++) {
        let cover = 0;
        for (let sy = 0; sy < 8; sy++) {
          for (let sx = 0; sx < 8; sx++) {
            if (inLine(x + (sx + 0.5) / 8, y + (sy + 0.5) / 8)) cover++;
          }
        }
        const i = (y * 40 + x) * 4;
        const gray = Math.round(255 * (1 - cover / 64));
        img.data[i] = img.data[i + 1] = img.data[i + 2] = gray;
      }
    }
    const out = enlargeBy(img, 4).imageData;
    const top = [];
    const off = [];
    for (let x = 40; x < 120; x++) {
      let y = 0;
      while (y < out.height && out.data[(y * out.width + x) * 4] >= 128) y++;
      top.push(y);
      off.push(Math.abs(y - 4 * (5 + ((x + 0.5) / 4) * 0.5)));
    }
    const jumps = top.slice(1).map((y, i) => Math.abs(y - top[i]));
    expect(Math.max(...jumps)).toBe(1);
    expect(Math.max(...off)).toBeLessThan(1);
  });

  it('a factor of one or less hands the picture back untouched', () => {
    const img = paper(8, 8, []);
    expect(enlargeBy(img, 1).imageData).toBe(img);
    expect(enlargeBy(img, 0.5).imageData).toBe(img);
  });
});

describe('workingPicture: a picture that prints coarse is enlarged first', () => {
  const coarse = { mmPerPixel: 431 / 334 };

  it('a small file on a big map, for Line art and for a Solid shape', () => {
    for (const mode of ['lineart', 'silhouette']) {
      const img = paper(334, 348, [[20, 20, 200, 2]]);
      const out = workingPicture(img, { ...INK, mode, camera: false, ...coarse });
      expect(out.pixels.width).toBe(1336);
      expect(out.pixels.height).toBe(1392);
      expect(out.mmPerPixel).toBeCloseTo(431 / 1336, 6);
      expect(out.grownBy).toBe(4);
      expect(out.working).toEqual({
        from: 334,
        width: 1336,
        height: 1392,
        factor: 0.25,
        printedWidthMm: 431,
        enlarged: true,
      });
    }
  });

  it('not for Light and dark or Colors, whose pixels are colors to keep', () => {
    for (const mode of ['standard', 'colours']) {
      const img = paper(334, 348, []);
      const out = workingPicture(img, { mode, camera: false, ...coarse });
      expect(out.pixels).toBe(img);
      expect(out.working).toBeNull();
      expect(out.grownBy).toBe(1);
    }
  });

  it('a small camera picture too, and never one the print shrinks', () => {
    const small = workingPicture(paper(334, 348, []), {
      ...INK,
      camera: true,
      ...coarse,
    });
    expect(small.pixels.width).toBe(1336);
    const big = workingPicture(paper(1400, 1000, []), {
      ...INK,
      camera: true,
      mmPerPixel: 14 / 1400,
    });
    expect(big.pixels.width).toBe(560);
    expect(big.grownBy).toBe(1);
    expect(big.working.enlarged).toBeUndefined();
  });

  it('a speck of the picture is a speck after it: the floor for Potrace grows with the picture', () => {
    const img = paper(60, 60, [[10, 10, 30, 2]]);
    const worked = workingPicture(img, { ...INK, mmPerPixel: 1.2 });
    expect(worked.grownBy).toBe(4);
    const stage = inkStage(
      worked.pixels,
      { ...INK, mmPerPixel: worked.mmPerPixel, grownBy: worked.grownBy },
      { makeImageData }
    );
    // Potrace's own two pixels, at the size the picture came in.
    expect(stage.turdsize).toBe(32);
    const plain = inkStage(img, { ...INK, mmPerPixel: 1.2 }, { makeImageData });
    expect(plain.turdsize).toBeUndefined();
  });
});
