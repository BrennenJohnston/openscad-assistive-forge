/**
 * A drawing made of lines becomes solid shapes with the size, the corners and
 * the openings the browser shows.
 */
import { describe, it, expect } from 'vitest';
import {
  strokeToFill,
  parseSvgElements,
  classifyElements,
  analyzeSvg,
} from '../../src/js/svg-preparer.js';
import {
  ringsFromPathData,
  evenOddUnion,
  regionArea,
  areaOf,
} from '../../src/js/ring-geometry.js';
import { boundsOf } from '../../src/js/svg-nesting.js';

/** The region a path fills under even-odd, which is how the flatten reads it. */
const regionOf = (pathData) => evenOddUnion(ringsFromPathData(pathData));
const areaOfPath = (pathData) => regionArea(regionOf(pathData));
const holesOf = (pathData) => regionOf(pathData).filter((r) => areaOf(r) < 0);
const boxOf = (pathData) => {
  const b = boundsOf(ringsFromPathData(pathData).flat());
  return [b.minX, b.minY, b.maxX, b.maxY].map((v) => Math.round(v * 100) / 100);
};
const svg = (body, attrs = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" ${attrs}>${body}</svg>`;
const solid = (text) => classifyElements(parseSvgElements(text));

describe('a closed shape drawn as a line', () => {
  it('a rectangle keeps four sides, four square corners and its opening', () => {
    const d = strokeToFill('M10 10 L90 10 L90 50 L10 50 Z', 3);
    expect(boxOf(d)).toEqual([8.5, 8.5, 91.5, 51.5]);
    expect(areaOfPath(d)).toBeCloseTo(83 * 43 - 77 * 37, 1);
    expect(holesOf(d)).toHaveLength(1);
  });

  it('a circle is a ring all the way around', () => {
    const [ring] = solid(
      svg(
        '<circle cx="70" cy="75" r="15" fill="none" stroke="black" stroke-width="3"/>'
      )
    );
    const wanted = Math.PI * (16.5 ** 2 - 13.5 ** 2);
    expect(areaOfPath(ring.pathData)).toBeGreaterThan(wanted * 0.99);
    expect(areaOfPath(ring.pathData)).toBeLessThan(wanted * 1.01);
    expect(holesOf(ring.pathData)).toHaveLength(1);
  });

  it('a line wider than the shape leaves no hole in the middle', () => {
    const [dot] = solid(
      svg(
        '<circle cx="50" cy="50" r="1" fill="none" stroke="black" stroke-width="4"/>'
      )
    );
    expect(holesOf(dot.pathData)).toHaveLength(0);
    expect(areaOfPath(dot.pathData)).toBeGreaterThan(Math.PI * 9 * 0.98);
  });

  it('separate pieces of one path are not joined', () => {
    const d = strokeToFill('M0 0 L10 0 M0 20 L10 20', 2);
    expect(regionOf(d)).toHaveLength(2);
    expect(areaOfPath(d)).toBeCloseTo(40, 3);
  });

  it('a line that crosses itself stays solid where it crosses', () => {
    const d = strokeToFill('M0 0 L20 20 M0 20 L20 0', 2);
    const each = Math.hypot(20, 20) * 2;
    expect(areaOfPath(d)).toBeCloseTo(each * 2 - 4, 1);
  });
});

describe('corners and ends as the drawing asks for them', () => {
  const corner = 'M0 0 L20 0 L20 20';

  it('a corner is square unless the drawing says otherwise', () => {
    expect(areaOfPath(strokeToFill(corner, 4))).toBeCloseTo(160 + 0, 1);
    expect(
      areaOfPath(strokeToFill(corner, 4, 'butt', { lineJoin: 'bevel' }))
    ).toBeCloseTo(158, 1);
    const round = areaOfPath(
      strokeToFill(corner, 4, 'butt', { lineJoin: 'round' })
    );
    expect(round).toBeGreaterThan(158.9);
    expect(round).toBeLessThan(159.3);
  });

  it('a corner too sharp for the miter limit is cut off', () => {
    const sharp = 'M0 0 L40 0 L0 4';
    const [, , pointed] = boxOf(
      strokeToFill(sharp, 2, 'butt', { miterLimit: 40 })
    );
    const [, , cut] = boxOf(strokeToFill(sharp, 2));
    expect(pointed).toBeGreaterThan(55);
    expect(cut).toBeLessThan(41);
  });

  it('ends are flat, square or round', () => {
    expect(boxOf(strokeToFill('M10 50 L90 50', 10))).toEqual([10, 45, 90, 55]);
    expect(boxOf(strokeToFill('M10 50 L90 50', 10, 'square'))).toEqual([
      5, 45, 95, 55,
    ]);
    const round = strokeToFill('M10 50 L90 50', 10, 'round');
    expect(boxOf(round)).toEqual([5, 45, 95, 55]);
    expect(areaOfPath(round)).toBeGreaterThan(800 + 25 * Math.PI * 0.98);
    expect(areaOfPath(round)).toBeLessThan(800 + 25 * Math.PI);
  });

  it('a dot drawn as a line of no length prints with round ends only', () => {
    expect(
      areaOfPath(strokeToFill('M5 5 L5 5', 4, 'round'))
    ).toBeGreaterThan(12);
    expect(strokeToFill('M5 5 L5 5', 4)).toBe('');
  });
});

describe('where a drawing says how its lines look', () => {
  it('on the whole drawing, as most icon sets do', () => {
    const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18"/><line x1="9" y1="3" x2="9" y2="21"/></svg>`;
    const [frame, line] = solid(icon);
    expect(frame.strokeConverted).toBe(true);
    expect(frame.role).toBe('foreground');
    expect(holesOf(frame.pathData)).toHaveLength(1);
    expect(boxOf(frame.pathData)).toEqual([2, 2, 22, 22]);
    expect(boxOf(line.pathData)).toEqual([8, 2, 10, 22]);
  });

  it('on a group, in a style, or in a class', () => {
    const box = (text) => boxOf(solid(text)[0].pathData);
    const line = 'd="M10 50 L90 50"';
    const wanted = [10, 45, 90, 55];
    expect(
      box(
        svg(
          `<g fill="none" stroke="black" stroke-width="10"><path ${line}/></g>`
        )
      )
    ).toEqual(wanted);
    expect(
      box(
        svg(`<path style="fill:none;stroke:black;stroke-width:10px" ${line}/>`)
      )
    ).toEqual(wanted);
    expect(
      box(
        svg(
          `<style>.a{fill:none;stroke:#000;stroke-width:10}</style><path class="a" ${line}/>`
        )
      )
    ).toEqual(wanted);
  });

  it('a line in an enlarged group is enlarged with it', () => {
    const [shape] = solid(
      svg(
        '<g transform="scale(2)" fill="none" stroke="black" stroke-width="4"><path d="M5 5 H45 V45 H5 Z"/></g>'
      )
    );
    expect(boxOf(shape.pathData)).toEqual([6, 6, 94, 94]);
    expect(areaOfPath(shape.pathData)).toBeCloseTo(88 * 88 - 72 * 72, 0);
  });

  it('a filled drawing on a plain page reads as it did', () => {
    const [shape] = solid(svg('<rect x="10" y="10" width="20" height="20"/>'));
    expect(shape.strokeConverted).toBeUndefined();
    expect(areaOfPath(shape.pathData)).toBeCloseTo(400, 3);
  });
});

describe('the finished drawing', () => {
  it('a square, a frame and a ring keep every side and every opening', () => {
    const text = svg(
      '<path d="M10 10 L90 10 L90 50 L10 50 Z" fill="none" stroke="black" stroke-width="3"/>' +
        '<rect x="10" y="60" width="30" height="30" fill="none" stroke="black" stroke-width="3"/>' +
        '<circle cx="70" cy="75" r="15" fill="none" stroke="black" stroke-width="3"/>'
    );
    const { elements } = analyzeSvg(text);
    expect(elements).toHaveLength(3);
    const areas = elements.map((el) => areaOfPath(el.pathData));
    expect(areas[0]).toBeCloseTo(720, 0);
    expect(areas[1]).toBeCloseTo(360, 0);
    expect(areas[2]).toBeGreaterThan(280);
    expect(areas[2]).toBeLessThan(284);
    for (const el of elements) expect(holesOf(el.pathData)).toHaveLength(1);
  });
});
