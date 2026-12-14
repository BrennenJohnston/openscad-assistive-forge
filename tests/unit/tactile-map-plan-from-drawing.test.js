/**
 * A map plan from a classed drawing: the regions the editor's map purpose
 * hands back become features at a real size.
 *
 * What is pinned: a thin shape classed as a line becomes its centerline,
 * the length of the shape; an outline drawn as two rings (the wall's outer
 * and inner edge) becomes ONE closed line between them, whether its inner
 * ring is classed with it or ignored; a fat shape classed as a line stays
 * an area and says so; a shape classed as a point becomes its center; the
 * scale from a width or from two points halves or doubles every coordinate;
 * the map is as big as the shapes kept, plus half the widest line; dots of
 * one line class are joined in order; the bars of one symbol are one point;
 * ignored shapes are dropped; the engine's stroked export reads as filled
 * loops.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect } from 'vitest';
import { analyzeSvg } from '../../src/js/svg-preparer.js';
import { ringsFromPathData } from '../../src/js/ring-geometry.js';
import {
  CELL_MM,
  MAX_LINE_WIDTH_MM,
  drawingBox,
  filledOutlines,
  planFromRegions,
  regionsAsDrawn,
  scaleFromDistance,
  scaleFromWidth,
  scaleSentence,
  withRealWidth,
} from '../../src/js/tactile-map/plan-from-drawing.js';
import { validatePlan } from '../../src/js/tactile-map/plan.js';
import { makeOwnClass } from '../../src/js/tactile-map/map-classes.js';
import { buildLevelRings } from '../../src/js/tactile-map/levels-svg.js';
import { BUILT_IN_SYMBOLS } from '../../src/js/tactile-map/symbol-library.js';

/**
 * A drawing at 480 x 360 units, one unit a millimeter: a 100 x 2 bar, a
 * 20 x 20 square, a 12 mm disc, a 100 x 10 bar, and an outline wall of two
 * rings (100 x 100 outside, 96 x 96 inside), which the analyzer lists as
 * two rows.
 */
const DRAWING =
  '<svg xmlns="http://www.w3.org/2000/svg" width="480mm" height="360mm" viewBox="0 0 480 360">' +
  '<rect x="20" y="20" width="100" height="2"/>' +
  '<rect x="40" y="60" width="20" height="20"/>' +
  '<circle cx="200" cy="100" r="6"/>' +
  '<rect x="20" y="200" width="100" height="10"/>' +
  '<path fill-rule="evenodd" d="M 200 200 L 300 200 L 300 300 L 200 300 Z M 202 202 L 202 298 L 298 298 L 298 202 Z"/>' +
  '</svg>';

/** Ten dots 3 mm apart, and the three bars of a stairs symbol. */
const DOTS_AND_BARS =
  '<svg xmlns="http://www.w3.org/2000/svg" width="480mm" height="360mm" viewBox="0 0 480 360">' +
  Array.from(
    { length: 10 },
    (_, i) => `<circle cx="${40 + 3 * i}" cy="300" r="0.75"/>`
  ).join('') +
  '<rect x="100" y="150" width="10" height="2"/>' +
  '<rect x="100" y="153" width="10" height="2"/>' +
  '<rect x="100" y="156" width="10" height="2"/>' +
  '</svg>';

/** The regions as the editor's map purpose hands them back. */
function regionsOf(svg, classes = {}) {
  const { elements } = analyzeSvg(svg);
  return elements.map((el, i) => ({
    key: `shape-${i}`,
    index: i,
    name: `Shape ${i + 1}`,
    class: classes[i] || 'ignore',
    pathData: el.pathData,
    rings: ringsFromPathData(el.pathData),
  }));
}

const lengthOf = (points) => {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(
      points[i][0] - points[i - 1][0],
      points[i][1] - points[i - 1][1]
    );
  }
  return total;
};

const boundsOf = (pairs) => ({
  minX: Math.min(...pairs.map((p) => p[0])),
  maxX: Math.max(...pairs.map((p) => p[0])),
  minY: Math.min(...pairs.map((p) => p[1])),
  maxY: Math.max(...pairs.map((p) => p[1])),
});

const build = (svg, classes, extra = {}) =>
  planFromRegions({
    regions: regionsOf(svg, classes),
    box: drawingBox(svg),
    mapWidthMm: 480,
    ...extra,
  });

describe("withRealWidth, for a drawing that declares no real size", () => {
  const openTag = (svg) => /<svg\b[^>]*>/.exec(svg)[0];

  it('gives a traced picture the width in millimeters, its height in shape', () => {
    const traced =
      '<svg width="1200" height="900" version="1.1" xmlns="http://www.w3.org/2000/svg"><path d="M0 0h9v9z"/></svg>';
    const out = withRealWidth(traced, 480);
    expect(drawingBox(out)).toEqual({
      x: 0,
      y: 0,
      width: 1200,
      height: 900,
      widthMm: 480,
      heightMm: 360,
    });
    // The drawing itself is untouched, and no attribute is there twice.
    expect(out.replace(openTag(out), '')).toBe(
      traced.replace(openTag(traced), '')
    );
    expect(openTag(out).match(/\bwidth=/g)).toHaveLength(1);
    expect(openTag(out).match(/\bheight=/g)).toHaveLength(1);
  });

  it('keeps a viewBox, and one that starts off the corner', () => {
    const out = withRealWidth('<svg viewBox="-10 20 300 100"><g/></svg>', 150);
    expect(drawingBox(out)).toEqual({
      x: -10,
      y: 20,
      width: 300,
      height: 100,
      widthMm: 150,
      heightMm: 50,
    });
  });

  it('leaves a drawing that declares its size as it is, and one with no size at all', () => {
    const real = '<svg width="340mm" height="240mm" viewBox="0 0 340 240"></svg>';
    expect(withRealWidth(real, 480)).toBe(real);
    expect(withRealWidth('<svg><g/></svg>', 480)).toBe('<svg><g/></svg>');
    const traced = '<svg width="12" height="9"></svg>';
    expect(withRealWidth(traced, 0)).toBe(traced);
  });
});

describe('a drawing as it is drawn', () => {
  const classesOf = (svg) =>
    regionsAsDrawn(analyzeSvg(svg).elements).map((r) => r.class);
  const svgOf = (body) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="100mm" viewBox="0 0 200 100">${body}</svg>`;

  it('has every shape on the map, and the opening of an outline off it', () => {
    expect(classesOf(DRAWING)).toEqual([
      'area',
      'area',
      'area',
      'area',
      'area',
      'ignore',
    ]);
    const { plan } = planFromRegions({
      regions: regionsAsDrawn(analyzeSvg(DRAWING).elements),
      box: drawingBox(DRAWING),
      mapWidthMm: 480,
    });
    expect(plan.features.map((f) => f.kind)).toEqual(Array(5).fill('area'));
    // The outline's wall is the wall: the map is open inside it.
    expect(plan.features[4].holes).toHaveLength(1);
    expect(validatePlan(plan).ok).toBe(true);
  });

  it('leaves the paper under the drawing off the map', () => {
    const PAPER = '<rect width="200" height="100" fill="white"/>';
    const classes = classesOf(
      svgOf(`${PAPER}<rect x="20" y="20" width="60" height="4"/>`)
    );
    expect(classes).toEqual(['ignore', 'area']);
  });

  const planOf = (svg) =>
    planFromRegions({
      regions: regionsAsDrawn(analyzeSvg(svg).elements),
      box: drawingBox(svg),
      mapWidthMm: 200,
    }).plan;

  it('keeps a line set apart out of the lines it lies over, at any class', () => {
    // A box drawn as one line, and a dot all inside that line's width.
    const body = (mark) =>
      `<path ${mark('line')} fill="black" fill-rule="evenodd" d="M20 20H120V80H20Z M40 40V60H100V40Z"/>` +
      `<path ${mark('dot')} fill="black" d="M24 45H36V55H24Z"/>`;
    const planWithDotOff = (svg) => {
      const regions = regionsAsDrawn(analyzeSvg(svg).elements);
      expect(regions.map((r) => r.class)).toEqual(['area', 'ignore', 'area']);
      regions[2].class = 'ignore';
      const { plan } = planFromRegions({ regions, box: drawingBox(svg), mapWidthMm: 200 });
      return { pieces: regions.map((r) => r.piece), plan };
    };
    const apart = planWithDotOff(svgOf(body((kind) => `data-piece="${kind}"`)));
    expect(apart.pieces).toEqual([0, 0, 1]);
    // Off the map, the dot takes nothing out of the line under it.
    expect(apart.plan.features.map((f) => f.holes.length)).toEqual([1]);
    // The same two shapes with no line set apart: the one off the map is cut.
    const whole = planWithDotOff(svgOf(body(() => '')));
    expect(whole.pieces).toEqual([null, null, null]);
    expect(whole.plan.features.map((f) => f.holes.length)).toEqual([2]);
  });

  it('keeps a shape drawn on another as more of the same, never a hole in it', () => {
    const body =
      '<rect x="20" y="20" width="60" height="40"/>' +
      '<rect x="40" y="30" width="10" height="10"/>' +
      // Out over its edge, its corner inside it.
      '<rect x="70" y="50" width="50" height="4"/>';
    expect(classesOf(svgOf(body))).toEqual(['area', 'area', 'area']);
    const { features } = planOf(svgOf(body));
    expect(features).toHaveLength(3);
    expect(features.map((f) => f.holes)).toEqual([undefined, undefined, undefined]);
  });

  it('opens what is drawn white on black, and keeps what is drawn light on paper or on light', () => {
    const dark = '<rect x="20" y="20" width="60" height="40"/>';
    const white = '<rect x="30" y="30" width="40" height="20" fill="white"/>';
    const inside = '<rect x="45" y="35" width="8" height="8"/>';
    expect(classesOf(svgOf(dark + white + inside))).toEqual([
      'area',
      'ignore',
      'area',
    ]);
    const { features } = planOf(svgOf(dark + white + inside));
    expect(features.map((f) => f.holes?.length || 0)).toEqual([1, 0]);

    const PAPER = '<rect width="200" height="100" fill="white"/>';
    const building = '<rect x="20" y="20" width="60" height="40" fill="#fff3c0"/>';
    const room = '<rect x="30" y="30" width="20" height="20" fill="#e0ffe0"/>';
    expect(classesOf(svgOf(PAPER + building + room))).toEqual([
      'ignore',
      'area',
      'area',
    ]);
  });

  it('opens the ground inside every shape stacked under it, and not under a hole of a shape on top', () => {
    const ring = (x, y, w, h) => `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
    // A picture in colors: a street, its curb and the block inside, each
    // the outline of what it covers.
    const colors = svgOf(
      `<path fill="#808080" data-colour="#808080" fill-rule="evenodd" d="${ring(10, 10, 100, 80)}"/>` +
        `<path fill="#202020" data-colour="#202020" fill-rule="evenodd" d="${ring(20, 20, 80, 60)}"/>` +
        `<path fill="#f0f0f0" data-colour="#f0f0f0" data-background="true" fill-rule="evenodd" d="${ring(25, 25, 70, 50)}"/>`
    );
    expect(planOf(colors).features.map((f) => f.holes?.length || 0)).toEqual([1, 1]);
    // An outlined box on a filled one: the filled one shows through.
    const box = svgOf(
      `<path d="${ring(10, 10, 100, 80)}"/>` +
        `<path fill-rule="evenodd" d="${ring(20, 20, 60, 40)} ${ring(25, 25, 50, 30)}"/>`
    );
    expect(planOf(box).features.map((f) => f.holes?.length || 0)).toEqual([0, 1]);
  });

  it('opens the inside of a shape that is one outline of two rings', () => {
    const square = (from, to) => [
      { x: from, y: from },
      { x: to, y: from },
      { x: to, y: to },
      { x: from, y: to },
    ];
    const { plan } = planFromRegions({
      regions: [
        { key: 'a', index: 0, class: 'area', cut: 'no', rings: [square(0, 50), square(10, 40)] },
      ],
      mapWidthMm: 50,
    });
    expect(plan.features.map((f) => f.holes?.length || 0)).toEqual([1]);
  });

  it('leaves the background color of a picture in colors off the map', () => {
    const classes = classesOf(
      svgOf(
        '<path data-background="true" fill="#ffffff" d="M0 0H200V100H0Z"/>' +
          '<path fill="#202020" d="M20 20H80V24H20Z"/>'
      )
    );
    expect(classes).toEqual(['ignore', 'area']);
  });

  it('puts the shapes on the map all the same when none but those are there', () => {
    const white = '<rect x="20" y="20" width="60" height="4" fill="white"/>';
    expect(classesOf(svgOf(white))).toEqual(['area']);
  });

  it('gives each shape the key, the place and the name the editor gives it', () => {
    const regions = regionsAsDrawn(
      analyzeSvg(
        svgOf(
          '<rect data-name="Hall" x="20" y="20" width="60" height="4"/><circle cx="50" cy="60" r="5"/>'
        )
      ).elements
    );
    expect(regions.map(({ key, index, name }) => [key, index, name])).toEqual([
      ['shape-0', 0, 'Hall'],
      ['shape-1', 1, 'Shape 2'],
    ]);
    expect(regions[0].rings[0].length).toBeGreaterThanOrEqual(4);
  });
});

describe('a plan from a drawing', () => {
  it('stands a drawing under the least size in the middle of a map that size, at its own scale', () => {
    const leastMm = { w: 80, h: 55 };
    const { plan } = build(DRAWING, { 1: 'area' }, { leastMm });
    expect(plan.size).toEqual({ w: 80, h: 55 });
    expect(boundsOf(plan.features[0].ring)).toEqual({
      minX: 30,
      maxX: 50,
      minY: 17.5,
      maxY: 37.5,
    });
    // One that is big enough one way grows the other way alone.
    const wide = build(DRAWING, { 3: 'area' }, { leastMm }).plan;
    expect(wide.size).toEqual({ w: 100, h: 55 });
    expect(boundsOf(wide.features[0].ring)).toMatchObject({ minX: 0, maxX: 100 });
  });

  it('lists five rows for the drawing, the outline wall as two', () => {
    expect(regionsOf(DRAWING)).toHaveLength(6);
  });

  it('turns a 100 x 2 mm bar classed wall into one line 100 mm long', () => {
    const { plan, warnings } = build(DRAWING, { 0: 'wall' });
    expect(warnings).toEqual([]);
    expect(plan.features).toHaveLength(1);
    const [line] = plan.features;
    expect(line.kind).toBe('line');
    expect(line.class).toBe('wall');
    expect(line.on).toBe(true);
    expect(line.points.length).toBeGreaterThanOrEqual(2);
    expect(lengthOf(line.points)).toBeGreaterThanOrEqual(99);
    expect(lengthOf(line.points)).toBeLessThanOrEqual(101);
    // The map hugs the bar, 1 mm (half a wall) around it.
    expect(plan.size).toEqual({ w: 102, h: 4 });
    const b = boundsOf(line.points);
    expect(b.minY).toBeGreaterThanOrEqual(1.5);
    expect(b.maxY).toBeLessThanOrEqual(2.5);
    expect(validatePlan(plan).ok).toBe(true);
  });

  it('keeps a bar given a class made on the map as a line of that class', () => {
    const own = makeOwnClass([], { base: 'walkway', level: 2, name: 'Main path' });
    const { plan } = build(DRAWING, { 0: own.key }, { own: [own] });
    expect(plan.features).toHaveLength(1);
    expect(plan.features[0]).toMatchObject({ kind: 'line', class: 'own-1' });
    expect(validatePlan(plan).ok).toBe(true);
    // A class the map does not have is no class: the shape stays off.
    expect(build(DRAWING, { 0: own.key }).plan.features).toHaveLength(0);
  });

  it('turns a 20 x 20 square classed area into one area', () => {
    const { plan, warnings } = build(DRAWING, { 1: 'area' });
    expect(warnings).toEqual([]);
    expect(plan.features).toHaveLength(1);
    const [area] = plan.features;
    expect(area.kind).toBe('area');
    expect(area.class).toBe('area');
    expect(area.holes).toBeUndefined();
    expect(area.ring.length).toBeGreaterThanOrEqual(4);
    expect(plan.size).toEqual({ w: 20, h: 20 });
    expect(boundsOf(area.ring)).toEqual({
      minX: 0,
      maxX: 20,
      minY: 0,
      maxY: 20,
    });
  });

  it('turns a 12 mm disc classed landmark into one point at its center', () => {
    const { plan } = build(DRAWING, { 2: 'landmark' });
    expect(plan.features).toHaveLength(1);
    const [point] = plan.features;
    expect(point.kind).toBe('point');
    expect(point.class).toBe('landmark');
    expect(plan.size).toEqual({ w: 12, h: 12 });
    expect(Math.abs(point.at[0] - 6)).toBeLessThan(0.2);
    expect(Math.abs(point.at[1] - 6)).toBeLessThan(0.2);
  });

  it('halves every coordinate at a scale of 240 mm over a 480-unit drawing', () => {
    const box = drawingBox(DRAWING);
    const scale = scaleFromWidth(box, 240);
    expect(scale.unitsPerMm).toBe(2);
    const { plan } = build(DRAWING, { 0: 'wall', 1: 'area' }, { scale });
    // The bar and the square span 100 x 60 units: 50 x 30 mm, 1 mm around.
    expect(plan.size).toEqual({ w: 52, h: 32 });
    const area = plan.features.find((f) => f.kind === 'area');
    expect(boundsOf(area.ring)).toEqual({
      minX: 11,
      maxX: 21,
      minY: 21,
      maxY: 31,
    });
    const line = plan.features.find((f) => f.kind === 'line');
    expect(lengthOf(line.points)).toBeGreaterThanOrEqual(49.5);
    expect(lengthOf(line.points)).toBeLessThanOrEqual(50.5);
  });

  it('keeps a 10 mm wide bar classed wall as an area and says so', () => {
    expect(MAX_LINE_WIDTH_MM).toBe(6);
    const { plan, warnings } = build(DRAWING, { 3: 'wall' });
    expect(plan.features).toHaveLength(1);
    const [kept] = plan.features;
    expect(kept.kind).toBe('area');
    expect(kept.class).toBe('wall');
    expect(boundsOf(kept.ring)).toEqual({
      minX: 1,
      maxX: 101,
      minY: 1,
      maxY: 11,
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0].featureId).toBe(kept.id);
    expect(warnings[0].text).toBe(
      'Shape 4 was traced as a line but is too wide to find its center; it was kept as an area.'
    );
  });

  it('turns an outline wall of two rings into one closed line between them', () => {
    for (const classes of [{ 4: 'wall', 5: 'wall' }, { 4: 'wall' }]) {
      const { plan, warnings } = build(DRAWING, classes);
      expect(warnings).toEqual([]);
      expect(plan.features).toHaveLength(1);
      const [line] = plan.features;
      expect(line.kind).toBe('line');
      expect(line.points[0]).toEqual(line.points[line.points.length - 1]);
      const length = lengthOf(line.points);
      expect(length).toBeGreaterThanOrEqual(386);
      expect(length).toBeLessThanOrEqual(398);
      expect(plan.size).toEqual({ w: 102, h: 102 });
      const b = boundsOf(line.points);
      expect(b.minX).toBeGreaterThanOrEqual(1.5);
      expect(b.maxX).toBeLessThanOrEqual(100.5);
      expect(b.minX).toBeLessThanOrEqual(2.5);
      expect(b.maxX).toBeGreaterThanOrEqual(99.5);
    }
  });

  it('turns an outline drawn as two rings classed area into one area with one hole', () => {
    for (const classes of [{ 4: 'area', 5: 'area' }, { 4: 'area' }]) {
      const { plan, warnings } = build(DRAWING, classes);
      expect(warnings).toEqual([]);
      expect(plan.features).toHaveLength(1);
      const [area] = plan.features;
      expect(area.kind).toBe('area');
      expect(plan.size).toEqual({ w: 100, h: 100 });
      expect(boundsOf(area.ring)).toEqual({
        minX: 0,
        maxX: 100,
        minY: 0,
        maxY: 100,
      });
      expect(area.holes).toHaveLength(1);
      expect(boundsOf(area.holes[0])).toEqual({
        minX: 2,
        maxX: 98,
        minY: 2,
        maxY: 98,
      });
      expect(validatePlan(plan).ok).toBe(true);
    }
  });

  it('turns a drawn letter classed Text into an area with its counter open, on the symbol level', () => {
    for (const classes of [{ 4: 'text', 5: 'text' }, { 4: 'text' }]) {
      const { plan, warnings } = build(DRAWING, classes);
      expect(warnings).toEqual([]);
      expect(plan.features).toHaveLength(1);
      const [word] = plan.features;
      expect(word.kind).toBe('area');
      expect(word.class).toBe('text');
      expect(word.holes).toHaveLength(1);
      expect(validatePlan(plan).ok).toBe(true);
      const { rings } = buildLevelRings(plan);
      expect(rings.level1).toEqual([]);
      expect(rings.level2).toHaveLength(2);
    }
  });

  it('drops ignored shapes and gives every feature its own id', () => {
    expect(build(DRAWING, {}).plan.features).toEqual([]);
    const { plan } = build(DRAWING, {
      0: 'wall',
      1: 'area',
      2: 'landmark',
      3: 'wall',
      4: 'wall',
    });
    const ids = plan.features.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(plan.features.every((f) => f.name)).toBe(true);
    // "Shape 3" is what the editor calls a shape: read by it, numbered by no one.
    expect(plan.features.filter((f) => f.kind !== 'line').length).toBeGreaterThan(0);
    for (const f of plan.features) {
      if (f.kind !== 'line') expect(f.madeName, f.id).toBe(true);
    }
    expect(validatePlan(plan).ok).toBe(true);
  });

  it('joins dots of one line class into one line, in order', () => {
    const { plan, warnings } = build(DOTS_AND_BARS, {
      0: 'route',
      1: 'route',
      2: 'route',
      3: 'route',
      4: 'route',
      5: 'route',
      6: 'route',
      7: 'route',
      8: 'route',
      9: 'route',
    });
    expect(warnings).toEqual([]);
    expect(plan.features).toHaveLength(1);
    const [route] = plan.features;
    expect(route.kind).toBe('line');
    expect(route.class).toBe('route');
    expect(route.points).toHaveLength(10);
    expect(lengthOf(route.points)).toBeGreaterThanOrEqual(26.5);
    expect(lengthOf(route.points)).toBeLessThanOrEqual(27.5);
    const xs = route.points.map((p) => p[0]);
    const climbs = xs.every((x, i) => i === 0 || x > xs[i - 1]);
    const falls = xs.every((x, i) => i === 0 || x < xs[i - 1]);
    expect(climbs || falls).toBe(true);
  });

  it('makes one point of the three bars of a stairs symbol', () => {
    const { plan } = build(DOTS_AND_BARS, {
      10: 'stairs',
      11: 'stairs',
      12: 'stairs',
    });
    expect(plan.features).toHaveLength(1);
    const [stairs] = plan.features;
    expect(stairs.kind).toBe('point');
    expect(Math.abs(stairs.at[0] - 5)).toBeLessThan(0.2);
    expect(Math.abs(stairs.at[1] - 4)).toBeLessThan(0.2);
  });

  it('reads the scale from a width, from two points, and says it', () => {
    expect(CELL_MM).toBe(0.25);
    expect(drawingBox(DRAWING)).toEqual({
      x: 0,
      y: 0,
      width: 480,
      height: 360,
      widthMm: 480,
      heightMm: 360,
    });
    expect(
      drawingBox(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="10 20 300 200"></svg>'
      )
    ).toEqual({
      x: 10,
      y: 20,
      width: 300,
      height: 200,
      widthMm: null,
      heightMm: null,
    });
    expect(
      drawingBox(
        '<svg xmlns="http://www.w3.org/2000/svg" width="4in" height="2in"></svg>'
      )
    ).toEqual({
      x: 0,
      y: 0,
      width: 4,
      height: 2,
      widthMm: 101.6,
      heightMm: 50.8,
    });
    expect(scaleFromDistance([0, 0], [100, 0], 50)).toEqual({ unitsPerMm: 2 });
    expect(scaleFromWidth({ width: 480 }, 240)).toEqual({ unitsPerMm: 2 });
    expect(scaleSentence({ unitsPerMm: 2 })).toBe(
      'Scale set: one drawing unit is 0.5 mm.'
    );
    expect(scaleSentence({ unitsPerMm: 1 / 25.4 })).toBe(
      'Scale set: one drawing unit is 25.4 mm.'
    );
    expect(scaleSentence({ unitsPerMm: 3 })).toBe(
      'Scale set: one drawing unit is 0.333 mm.'
    );
  });

  it('sizes the map by the shapes kept, with or without a box', () => {
    const regions = regionsOf(DRAWING, { 1: 'area' });
    const { plan } = planFromRegions({
      regions,
      scale: { unitsPerMm: 1 },
    });
    expect(plan.size).toEqual({ w: 20, h: 20 });
    expect(validatePlan(plan).ok).toBe(true);
    const all = build(DRAWING, {
      0: 'wall',
      1: 'area',
      2: 'landmark',
      3: 'wall',
      4: 'wall',
    }).plan;
    // Everything spans 20..300 by 20..300 units: 280 mm, 1 mm around.
    expect(all.size).toEqual({ w: 282, h: 282 });
  });

  it("reads the engine's stroked export as filled loops, and leaves a drawn stroke alone", () => {
    const engine =
      '<?xml version="1.0" standalone="no"?>\n' +
      '<svg width="200mm" height="100mm" viewBox="0 0 200 100" xmlns="http://www.w3.org/2000/svg" version="1.1">\n' +
      '<title>OpenSCAD Model</title>\n' +
      '<path d="\nM 10,10 L 110,10 L 110,110 L 10,110 z\nM 12,12 L 12,108 L 108,108 L 108,12 z\n" stroke="black" fill="none" stroke-width="0.35"/>\n' +
      '</svg>';
    const filled = filledOutlines(engine);
    expect(filled).toContain('fill="#000" fill-rule="evenodd"');
    expect(filled).not.toMatch(/stroke/);
    expect(regionsOf(filled)).toHaveLength(2);
    const { plan } = planFromRegions({
      regions: regionsOf(filled, { 0: 'wall' }),
      box: drawingBox(filled),
      scale: { unitsPerMm: 1 },
    });
    expect(plan.features).toHaveLength(1);
    expect(plan.features[0].kind).toBe('line');
    expect(plan.features[0].points[0]).toEqual(
      plan.features[0].points[plan.features[0].points.length - 1]
    );
    const drawn =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">' +
      '<path d="M 10 10 L 110 10" stroke="black" fill="none" stroke-width="2"/>' +
      '</svg>';
    expect(filledOutlines(drawn)).toBe(drawn);
  });
});

describe('station points from a drawing', () => {
  const svgOf = (body) =>
    '<svg xmlns="http://www.w3.org/2000/svg" width="480mm" height="360mm" viewBox="0 0 480 360">' +
    body +
    '</svg>';
  /** The escalator's three chevrons at 18.469 mm, turned and placed. */
  const escalator = (cx, cy, degrees) => {
    const shape = BUILT_IN_SYMBOLS.find((s) => s.key === 'escalator');
    const a = (degrees * Math.PI) / 180;
    return ringsFromPathData(shape.pathData)
      .map((ring) => {
        const pts = ring.map((p) => {
          const x = (p.x - 0.5) * 18.469;
          const y = (p.y - 0.5) * 18.469;
          return [
            cx + x * Math.cos(a) - y * Math.sin(a),
            cy + x * Math.sin(a) + y * Math.cos(a),
          ];
        });
        return `<path d="M ${pts.map((p) => p.join(' ')).join(' L ')} Z"/>`;
      })
      .join('');
  };
  const sizeOnMap = (plan, id) => {
    const one = { ...plan, features: plan.features.filter((f) => f.id === id) };
    const ring = buildLevelRings(one).rings.level2.flat();
    return [
      Math.max(...ring.map((p) => p.x)) - Math.min(...ring.map((p) => p.x)),
      Math.max(...ring.map((p) => p.y)) - Math.min(...ring.map((p) => p.y)),
    ];
  };

  it('makes each drawn turnstile bar its own turnstile, lying the way the bar lies', () => {
    // Four bars 2 by 4 mm lying across the drawing, 4 mm apart, and four
    // standing up.
    const lying = [100, 104, 108, 112]
      .map((y) => `<rect x="100" y="${y}" width="4" height="2"/>`)
      .join('');
    const standing = [200, 204, 208, 212]
      .map((x) => `<rect x="${x}" y="100" width="2" height="4"/>`)
      .join('');
    const classes = Object.fromEntries(
      Array.from({ length: 8 }, (_, i) => [i, 'turnstile'])
    );
    const { plan } = build(svgOf(lying + standing), classes);
    expect(plan.features).toHaveLength(8);
    for (const f of plan.features) {
      expect(f.kind).toBe('point');
      const [w, h] = sizeOnMap(plan, f.id);
      const across = f.at[0] < 50;
      expect(w, f.id).toBeCloseTo(across ? 4 : 2, 1);
      expect(h, f.id).toBeCloseTo(across ? 2 : 4, 1);
    }
  });

  it('points an escalator the way its drawn chevrons point, and turns no other point', () => {
    const body =
      escalator(60, 60, 0) +
      escalator(160, 60, 90) +
      escalator(260, 60, 180) +
      escalator(360, 60, 270) +
      '<rect x="100" y="200" width="10" height="2"/>' +
      '<rect x="100" y="203" width="10" height="2"/>' +
      '<rect x="100" y="206" width="10" height="2"/>';
    const classes = Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => [i, 'escalator'])
    );
    for (const i of [12, 13, 14]) classes[i] = 'stairs';
    const { plan } = build(svgOf(body), classes);
    const escalators = plan.features
      .filter((f) => f.class === 'escalator')
      .sort((a, b) => a.at[0] - b.at[0]);
    expect(escalators).toHaveLength(4);
    const turned = escalators.map(
      (f) => ((Math.round(f.angle) % 360) + 360) % 360
    );
    expect(turned).toEqual([0, 90, 180, 270]);
    const stairs = plan.features.filter((f) => f.class === 'stairs');
    expect(stairs).toHaveLength(1);
    expect(stairs[0].angle).toBeUndefined();
  });
});
