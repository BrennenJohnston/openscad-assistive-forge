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

  it('is made only from a line class of the table', () => {
    expect(checkOwnClass([], { base: 'area', level: 2, name: 'Park' })).toBe('base');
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
