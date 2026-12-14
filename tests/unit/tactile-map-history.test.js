/**
 * What Undo and Redo bring back of a map: what a step keeps of the panel,
 * and the words for what it changed.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect } from 'vitest';
import {
  changeWords,
  putWork,
  takeWork,
} from '../../src/js/tactile-map/map-history.js';

const panel = (more = {}) => ({
  mapType: 'drawing',
  plan: { size: { w: 100, h: 80 }, features: [{ id: 'a', class: 'area' }] },
  drawing: { svg: '<svg/>', name: 'plan.svg', regions: [1], asDrawn: true },
  drawingWidthMm: 100,
  typedSize: null,
  bedKey: 'bambu-256',
  custom: { w: 256, d: 256 },
  marginMm: 10,
  titlePlacement: 'band',
  idStyle: 'both',
  labelStyle: 'none',
  wedgePlace: 'margin',
  tapeGrade: 'uncontracted',
  channelCut: 'recess',
  trim: false,
  edits: new Map([['a', { class: 'wall' }]]),
  ...more,
});

describe('what a step keeps of the map', () => {
  it('goes back on the panel as it was, whatever the panel changed in place since', () => {
    const map = panel();
    const { drawing } = map;
    const kept = takeWork(map);
    map.marginMm = 20;
    map.custom.w = 180;
    map.edits.set('b', { on: false });
    map.drawing.regions = [1, 2];
    map.drawing.asDrawn = false;
    map.drawing = null;
    putWork(map, kept);
    expect(map.marginMm).toBe(10);
    expect(map.custom).toEqual({ w: 256, d: 256 });
    expect([...map.edits.keys()]).toEqual(['a']);
    expect(map.drawing).toBe(drawing);
    expect(map.drawing.regions).toEqual([1]);
    expect(map.drawing.asDrawn).toBe(true);
  });

  it("takes back a class the map made, with the classes that used it", () => {
    const fence = { key: 'own-1', name: 'Fence', kind: 'line', level: 2 };
    const map = panel();
    const kept = takeWork(map);
    map.drawing.classes = { 0: 'own-1' };
    map.drawing.ownClasses = [fence];
    putWork(map, kept);
    expect(map.drawing.classes).toBeUndefined();
    expect(map.drawing.ownClasses).toBeUndefined();
  });

  it('is not changed by what the panel does after it went back', () => {
    const map = panel();
    const kept = takeWork(map);
    putWork(map, kept);
    map.custom.w = 180;
    map.edits.clear();
    putWork(map, kept);
    expect(map.custom.w).toBe(256);
    expect(map.edits.size).toBe(1);
  });
});

describe('the words for what a step changed', () => {
  const words = (from, to) =>
    changeWords(takeWork(panel(from)), takeWork(panel(to)));

  it('are none when the map is the same, its plan made again alike', () => {
    expect(words({}, {})).toBeNull();
    expect(
      words({}, { plan: JSON.parse(JSON.stringify(panel().plan)) })
    ).toBeNull();
  });

  it.each([
    ['map type → A place map', { mapType: 'place' }],
    ['drawing → other.svg', { drawing: { svg: '<svg>2</svg>', name: 'other.svg' } }],
    ['drawing → none', { drawing: null }],
    ['drawing width → 412.5 mm', { drawingWidthMm: 412.5 }],
    ['map size → 200 x 150 mm', { typedSize: { w: 200, h: 150 } }],
    ['print bed → 180 x 170 mm', { bedKey: 'custom', custom: { w: 180, d: 170 } }],
    ['margin → 20 mm', { marginMm: 20 }],
    ['trim the empty edges → on', { trim: true }],
    ["the map's shapes", { plan: { size: { w: 100, h: 80 }, features: [] } }],
  ])('say %s', (said, to) => {
    expect(words({}, to)).toBe(said);
  });

  it('call a choice by the name it has on the page, never by its key', () => {
    for (const [field, value] of [
      ['labelStyle', 'wedge'],
      ['wedgePlace', 'over-lines'],
      ['bedKey', 'custom'],
    ]) {
      const said = words({}, { [field]: value });
      expect(said, field).toMatch(/ → ./);
      expect(said, field).not.toMatch(/ → (wedge|over-lines|custom)$/);
    }
  });

  it('name a step by its first cause: a drawing chosen changes the width and the shapes too', () => {
    expect(
      words(
        {},
        {
          drawing: { svg: '<svg>2</svg>', name: 'other.svg' },
          drawingWidthMm: 300,
          plan: { size: { w: 300, h: 80 }, features: [] },
        }
      )
    ).toBe('drawing → other.svg');
  });
});
