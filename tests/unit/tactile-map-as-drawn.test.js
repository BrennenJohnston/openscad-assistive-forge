/**
 * Shape as drawn: one class on each level that keeps a shape's outline and
 * changes nothing but its height. The floor one is Area, as the class has
 * always been saved; the symbol and top ones raise a shape as it is.
 */
import { describe, it, expect } from 'vitest';
import {
  MAP_CLASSES,
  canMakeFrom,
  classesAbove,
  isAsDrawn,
  levelsByClass,
  menuClassName,
} from '../../src/js/tactile-map/map-classes.js';
import { buildLevelRings } from '../../src/js/tactile-map/levels-svg.js';
import { keyFor } from '../../src/js/tactile-map/map-key.js';
import { emptyPlan, validatePlan } from '../../src/js/tactile-map/plan.js';
import { analyzeSvg } from '../../src/js/svg-preparer.js';
import {
  drawingBox,
  planFromRegions,
  regionsAsDrawn,
} from '../../src/js/tactile-map/plan-from-drawing.js';
import {
  applyDetail,
  switchesFor,
} from '../../src/js/tactile-map/detail-levels.js';

const ring = (y) => [
  [10, y],
  [90, y],
  [90, y + 2],
  [10, y + 2],
];

function threeLevels(drawn) {
  const plan = emptyPlan(100, 100);
  if (drawn) plan.meta.drawn = true;
  plan.features.push(
    { id: 'a', class: 'area', kind: 'area', ring: ring(20), on: true },
    { id: 'b', class: 'area-symbol', kind: 'area', ring: ring(50), on: true },
    { id: 'c', class: 'area-top', kind: 'area', ring: ring(80), on: true }
  );
  return plan;
}

describe('Shape as drawn', () => {
  it('is one area class on each level, with no width or style of its own', () => {
    const rows = MAP_CLASSES.filter((c) => isAsDrawn(c.key));
    expect(rows.map((c) => [c.key, c.kind, c.level])).toEqual([
      ['area', 'area', 1],
      ['area-symbol', 'area', 2],
      ['area-top', 'area', 3],
    ]);
    for (const c of rows) {
      expect(c).not.toHaveProperty('widthMm');
      expect(c).not.toHaveProperty('style');
      expect(menuClassName(c.key)).toBe('Shape as drawn');
      expect(canMakeFrom(c)).toBe(true);
    }
    expect(levelsByClass()['area-symbol']).toEqual({ kind: 'area', level: 2 });
    expect(levelsByClass()['area-top']).toEqual({ kind: 'area', level: 3 });
    // Every other class keeps its own name in the menu.
    expect(menuClassName('walkway')).toBe('Walkway');
    expect(classesAbove(1, 'area').map((c) => c.key)).toEqual([
      'area-symbol',
      'area-top',
    ]);
  });

  it('raises each shape to its level with its outline unchanged', () => {
    const { rings } = buildLevelRings(threeLevels(true));
    for (const [level, y] of [
      ['level1', 20],
      ['level2', 50],
      ['level3', 80],
    ]) {
      expect(rings[level]).toHaveLength(1);
      const ys = rings[level][0].map((p) => p.y);
      const xs = rings[level][0].map((p) => p.x);
      expect([Math.min(...ys), Math.max(...ys)]).toEqual([y, y + 2]);
      expect([Math.min(...xs), Math.max(...xs)]).toEqual([10, 90]);
    }
  });

  it('has a key row for each level used, named with its level on a drawing map', () => {
    const areas = (plan) =>
      keyFor(plan)
        .entries.filter((e) => e.kind === 'area')
        .map((e) => [e.name, e.level]);
    expect(areas(threeLevels(true))).toEqual([
      ['Shape as drawn, floor level', 1],
      ['Shape as drawn, symbol level', 2],
      ['Shape as drawn, top level', 3],
    ]);
    // On a map from OpenStreetMap the floor's buildings and parks stay Area.
    expect(areas(threeLevels(false))).toEqual([
      ['Area', 1],
      ['Shape as drawn, symbol level', 2],
      ['Shape as drawn, top level', 3],
    ]);
  });

  it('marks a plan made from a drawing, and the plan stays valid', () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="50mm" viewBox="0 0 100 50"><rect x="10" y="10" width="80" height="2"/></svg>';
    const { plan } = planFromRegions({
      regions: regionsAsDrawn(analyzeSvg(svg).elements),
      box: drawingBox(svg),
      mapWidthMm: 100,
    });
    expect(plan.meta.drawn).toBe(true);
    expect(validatePlan(plan).ok).toBe(true);
    expect(validatePlan(threeLevels(true)).ok).toBe(true);
  });

  it('stays on through a change of detail: a person chose it', () => {
    const plan = threeLevels(false);
    const out = applyDetail(plan.features, {
      type: 'place',
      switches: switchesFor('place', 'way'),
      scale: 1,
      size: plan.size,
      mmPerM: 1,
    }).features;
    expect(
      out.filter((f) => f.class !== 'area').map((f) => [f.class, f.on])
    ).toEqual([
      ['area-symbol', true],
      ['area-top', true],
    ]);
  });
});
