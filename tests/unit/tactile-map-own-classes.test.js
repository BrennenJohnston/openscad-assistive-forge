import { describe, it, expect } from 'vitest';
import {
  MAP_CLASSES,
  checkOwnClass,
  makeOwnClass,
  mapClass,
  classesAbove,
  levelsByClass,
  formTwins,
} from '../../src/js/tactile-map/map-classes.js';
import { buildLevelRings } from '../../src/js/tactile-map/levels-svg.js';
import { keyFor } from '../../src/js/tactile-map/map-key.js';
import {
  keyPieces,
  estimateBraille,
} from '../../src/js/tactile-map/key-layout.js';
import { featureLevel } from '../../src/js/tactile-map/levels-svg.js';
import { featureNames } from '../../src/js/tactile-map/feature-names.js';
import { emptyPlan } from '../../src/js/tactile-map/plan.js';

// A class a map maker makes from a line class: the same width and style, a
// level and a name of their own, so one path can stand apart without
// changing its shape, and the key still says what it is.
describe('a class made on the map', () => {
  const walkway = mapClass('walkway');

  it('keeps the width and style of the class it is made from, at its own level', () => {
    const own = makeOwnClass([], { base: 'walkway', level: 2, name: 'Main path' });
    expect(own).toMatchObject({
      key: 'own-1',
      name: 'Main path',
      kind: 'line',
      level: 2,
      widthMm: walkway.widthMm,
      style: walkway.style,
      base: 'walkway',
    });
  });

  it('numbers made classes in the order they are made', () => {
    const one = makeOwnClass([], { base: 'walkway', level: 2, name: 'Main path' });
    const two = makeOwnClass([one], { base: 'curb', level: 3, name: 'Fence' });
    expect(two.key).toBe('own-2');
  });

  it('keeps a dashed class its own dashes', () => {
    const own = makeOwnClass([], { base: 'shoreline', level: 2, name: 'Guide side' });
    expect(own.dashMm).toBe(mapClass('shoreline').dashMm);
    expect(own.dashGapMm).toBe(mapClass('shoreline').dashGapMm);
  });

  it('says what is wrong with a name or a level, and nothing when both are right', () => {
    const one = makeOwnClass([], { base: 'walkway', level: 2, name: 'Main path' });
    const check = (made) => checkOwnClass([one], { base: 'walkway', ...made });
    expect(check({ level: 3, name: 'Side path' })).toBe('');
    expect(check({ level: 3, name: '   ' })).toBe('name-empty');
    expect(check({ level: 3, name: 'x'.repeat(41) })).toBe('name-long');
    // Another class's name, the map's own or the table's, case ignored.
    expect(check({ level: 3, name: 'main PATH' })).toBe('name-taken');
    expect(check({ level: 3, name: 'Wall' })).toBe('name-taken');
    // Its own class's level would be the same form under two names.
    expect(check({ level: 1, name: 'Side path' })).toBe('level-same');
    expect(check({ level: 4, name: 'Side path' })).toBe('level-range');
  });

  it('is made only from a line class of the table or Area', () => {
    expect(checkOwnClass([], { base: 'area', level: 2, name: 'Park' })).toBe('');
    expect(checkOwnClass([], { base: 'stairs', level: 3, name: 'Steps' })).toBe('base');
    expect(checkOwnClass([], { base: 'nothing', level: 2, name: 'X' })).toBe('base');
  });

  it('is found by its key, offered above its level, and read by the levels builder', () => {
    const own = makeOwnClass([], { base: 'walkway', level: 2, name: 'Main path' });
    expect(mapClass('own-1', [own])).toBe(own);
    expect(mapClass('own-1')).toBeNull();
    expect(classesAbove(1, 'line', [own]).map((c) => c.key)).toEqual([
      'own-1',
      'wall',
    ]);
    const levels = levelsByClass([own]);
    expect(levels['own-1']).toEqual({
      kind: 'line',
      level: 2,
      width: walkway.widthMm,
      style: walkway.style,
    });
    // The table itself is untouched.
    expect(levelsByClass()['own-1']).toBeUndefined();
    expect(MAP_CLASSES.some((c) => c.key === 'own-1')).toBe(false);
  });

  it('names the classes on a map that a finger cannot tell apart', () => {
    // Walkway raised to level 2 is a solid 1.5 mm line on level 2, which is
    // Traffic island's form.
    const own = makeOwnClass([], { base: 'walkway', level: 2, name: 'Main path' });
    expect(formTwins(['own-1', 'traffic-island', 'walkway'], [own])).toEqual([
      ['own-1', 'traffic-island'],
    ]);
    // Not when only one of the two is on the map.
    expect(formTwins(['own-1', 'walkway'], [own])).toEqual([]);
  });
});

// The map carries the classes it made, so everything that reads its plan
// (the levels, the key, the names, the warnings) reads them the same way.
describe('a map that carries a class it made', () => {
  const line = (id, cls, y) => ({
    id,
    class: cls,
    kind: 'line',
    points: [
      [10, y],
      [90, y],
    ],
    on: true,
  });
  function planWith(...features) {
    const own = makeOwnClass([], { base: 'walkway', level: 2, name: 'Main path' });
    const plan = emptyPlan(100, 100);
    plan.ownClasses = [own];
    plan.features.push(...features);
    return plan;
  }

  it('raises the line of the made class to its level, shape unchanged', () => {
    const plan = planWith(line('w', 'walkway', 20), line('m', 'own-1', 60));
    const { rings } = buildLevelRings(plan);
    expect(rings.level1).toHaveLength(1);
    expect(rings.level2).toHaveLength(1);
    const across = (ring) => {
      const ys = ring.map((p) => p.y);
      return Math.max(...ys) - Math.min(...ys);
    };
    // The same 1.5 mm Walkway line, one level up.
    expect(across(rings.level2[0])).toBeCloseTo(across(rings.level1[0]), 5);
  });

  it('gives the made class its own key row, after the class it was made from', () => {
    const plan = planWith(line('w', 'walkway', 20), line('m', 'own-1', 60));
    const lines = keyFor(plan).entries.filter((e) => e.kind === 'line');
    expect(lines.map((e) => [e.name, e.level])).toEqual([
      ['Walkway', 1],
      ['Main path', 2],
    ]);
  });

  it("prints the key row's sample at the made level, as on the map", () => {
    const plan = planWith(line('w', 'walkway', 20), line('m', 'own-1', 60));
    const samples = keyPieces(keyFor(plan), {
      style: 'raised',
      braille: estimateBraille,
    })
      .flatMap((piece) => piece.plan.features)
      .filter((f) => f.kind === 'line' && f.id.startsWith('key-sample'));
    expect(
      samples.map((f) => [f.class, featureLevel(f, {})]).sort()
    ).toEqual([
      ['own-1', 2],
      ['walkway', 1],
    ]);
  });

  it('calls an unnamed shape of the made class by the class name', () => {
    const plan = planWith(line('m', 'own-1', 60));
    expect(featureNames(plan.features, { own: plan.ownClasses })[0]).toMatch(
      /^Main path/
    );
  });

  it('warns when a made class feels the same as another class on the map', () => {
    const plan = planWith(
      line('m', 'own-1', 60),
      line('i', 'traffic-island', 80)
    );
    const same = buildLevelRings(plan).warnings.filter(
      (w) => w.code === 'same-form'
    );
    expect(same).toHaveLength(1);
    expect(same[0].text).toBe(
      'Main path and Traffic island feel the same to a finger: both are a solid 1.5 mm line on level 2. Put one of them on another level, or use one class for both.'
    );
    expect(
      buildLevelRings(planWith(line('m', 'own-1', 60))).warnings.some(
        (w) => w.code === 'same-form'
      )
    ).toBe(false);
  });
});

// A drawing's lines start as Area, the shape as drawn; a class made from
// Area raises that shape as drawn, one level up.
describe('a class made from Area', () => {
  it('is an area at the chosen level, with no line width or style', () => {
    expect(checkOwnClass([], { base: 'area', level: 2, name: 'Raised wire' })).toBe('');
    expect(checkOwnClass([], { base: 'area', level: 1, name: 'Raised wire' })).toBe('level-same');
    // Text keeps its letters by a rule of its own; it is not a base.
    expect(checkOwnClass([], { base: 'text', level: 3, name: 'Big words' })).toBe('base');
    const own = makeOwnClass([], { base: 'area', level: 2, name: 'Raised wire' });
    expect(own).toMatchObject({ key: 'own-1', kind: 'area', level: 2, base: 'area' });
    expect(own).not.toHaveProperty('widthMm');
    expect(own).not.toHaveProperty('style');
    expect(levelsByClass([own])['own-1']).toEqual({ kind: 'area', level: 2 });
  });

  it('raises the area to its level, outline unchanged, with a key row and a sample at that level', () => {
    const own = makeOwnClass([], { base: 'area', level: 2, name: 'Raised wire' });
    const ring = (y) => [
      [10, y],
      [90, y],
      [90, y + 2],
      [10, y + 2],
    ];
    const plan = emptyPlan(100, 100);
    plan.ownClasses = [own];
    plan.features.push(
      { id: 'a', class: 'area', kind: 'area', ring: ring(20), on: true },
      { id: 'b', class: 'own-1', kind: 'area', ring: ring(60), on: true }
    );
    const { rings } = buildLevelRings(plan);
    expect(rings.level1).toHaveLength(1);
    expect(rings.level2).toHaveLength(1);
    const ys = rings.level2[0].map((p) => p.y);
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([60, 62]);

    const areas = keyFor(plan).entries.filter((e) => e.kind === 'area');
    expect(areas.map((e) => [e.name, e.level])).toEqual([
      ['Area', 1],
      ['Raised wire', 2],
    ]);
    const samples = keyPieces(keyFor(plan), {
      style: 'raised',
      braille: estimateBraille,
    })
      .flatMap((piece) => piece.plan.features)
      .filter((f) => f.kind === 'area' && f.id.startsWith('key-sample'));
    expect(samples.map((f) => featureLevel(f, {})).sort()).toEqual([1, 2]);
  });
});
