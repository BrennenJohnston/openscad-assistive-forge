/**
 * What a map's features are called in the editor's rows and in the
 * warnings: a feature's own name, else its class near the nearest named
 * feature, else its class; repeats numbered so every row reads apart.
 *
 * @license GPL-3.0-or-later
 */
import { describe, it, expect } from 'vitest';
import { featureNames } from '../../src/js/tactile-map/feature-names.js';
import { drawingFromPlan } from '../../src/js/tactile-map/plan-drawing.js';
import { numberNamed } from '../../src/js/tactile-map/map-numbers.js';
import { buildLevelRings } from '../../src/js/tactile-map/levels-svg.js';
import { describeElement } from '../../src/js/svg-preparer-workspace.js';

const PLAN = {
  size: { w: 200, h: 100 },
  origin: [0, 0],
  meta: {},
  features: [
    {
      id: 'osm-way-1',
      class: 'area',
      kind: 'area',
      name: 'Husky Union Building',
      ring: [
        [10, 10],
        [60, 10],
        [60, 40],
        [10, 40],
      ],
      on: true,
    },
    {
      id: 'osm-way-2-left',
      class: 'curb',
      kind: 'line',
      name: 'East Stevens Way Northeast',
      points: [
        [10, 80],
        [190, 80],
      ],
      on: true,
    },
    {
      id: 'osm-way-2-right',
      class: 'curb',
      kind: 'line',
      name: 'East Stevens Way Northeast',
      points: [
        [10, 90],
        [190, 90],
      ],
      on: true,
    },
    {
      id: 'osm-way-3-stairs',
      class: 'stairs',
      kind: 'point',
      at: [62, 30],
      on: true,
    },
    {
      id: 'you-are-here',
      class: 'you-are-here',
      kind: 'point',
      name: 'You are here',
      at: [62, 30.5],
      on: true,
    },
  ],
};

describe('feature names', () => {
  it('names a feature by its own name, numbers repeats, and an unnamed one by its class near the nearest named feature', () => {
    expect(featureNames(PLAN.features)).toEqual([
      'Husky Union Building',
      'East Stevens Way Northeast',
      'East Stevens Way Northeast (2)',
      'Stairs near Husky Union Building',
      'You are here',
    ]);
  });

  it('never names a place by a street or railway in a tunnel under it', () => {
    const [building, way, ...rest] = PLAN.features;
    const stairs = PLAN.features.find((f) => f.class === 'stairs');
    const tunnel = {
      ...way,
      id: 'tunnel',
      name: 'State Route 99 Tunnel',
      points: [stairs.at, [stairs.at[0] + 5, stairs.at[1]]],
    };
    const names = (buried) =>
      featureNames([building, way, ...rest, { ...tunnel, buried }]);
    expect(names(false)).toContain('Stairs near State Route 99 Tunnel');
    expect(names(true)).toContain('Stairs near Husky Union Building');
    // Its own row still says what it is.
    expect(names(true)).toContain('State Route 99 Tunnel');
  });

  it('gives the plain names, repeats uncounted, when asked', () => {
    expect(featureNames(PLAN.features, { counted: false })).toEqual([
      'Husky Union Building',
      'East Stevens Way Northeast',
      'East Stevens Way Northeast',
      'Stairs near Husky Union Building',
      'You are here',
    ]);
  });

  it("counts a stop's duplicate and its second point after the stop, so the stop a key shows carries no count", () => {
    const stop = (id, extra) => ({
      id,
      class: 'transit-stop',
      kind: 'point',
      at: [50, 50],
      what: 'Bus stop',
      ref: '660',
      name: '4th Avenue & Madison Street',
      ...extra,
    });
    expect(
      featureNames([
        stop('a', { duplicate: true, on: false }),
        stop('b', { twin: true, on: false }),
        stop('c', { on: true }),
      ])
    ).toEqual([
      'Bus stop 660: 4th Avenue & Madison Street (2)',
      'Bus stop 660: 4th Avenue & Madison Street (3)',
      'Bus stop 660: 4th Avenue & Madison Street',
    ]);
  });

  it('names an unnamed feature by its class alone when nothing named is on the map', () => {
    expect(
      featureNames([
        { id: 'a', class: 'stairs', kind: 'point', at: [0, 0], on: true },
        { id: 'b', class: 'stairs', kind: 'point', at: [9, 9], on: true },
      ])
    ).toEqual(['Stairs', 'Stairs (2)']);
  });

  it('says what a point is before its name, and leaves the word out where the name already says it', () => {
    const point = (id, what, name, at, ref) => ({
      id,
      class: 'landmark',
      kind: 'point',
      at,
      on: true,
      what,
      ...(name ? { name } : {}),
      ...(ref ? { ref } : {}),
    });
    expect(
      featureNames([
        point('a', 'Restaurant', 'Plaza Cafe', [10, 10]),
        point('b', 'Cafe', 'Lobby Espresso', [20, 10]),
        point('c', 'Library', 'Health Sciences Library', [30, 10]),
        point(
          'd',
          'Bus stop',
          'NE Pacific St & Montlake Blvd NE',
          [40, 10],
          '29405'
        ),
        point('e', 'Bus stop', null, [50, 10], '29247'),
        point('f', 'Bench', null, [12, 12]),
        point('g', 'Entrance', 'Center on Human Development', [60, 10]),
      ])
    ).toEqual([
      'Restaurant: Plaza Cafe',
      'Cafe: Lobby Espresso',
      'Health Sciences Library',
      'Bus stop 29405: NE Pacific St & Montlake Blvd NE',
      'Bus stop 29247',
      'Bench near Plaza Cafe',
      'Entrance: Center on Human Development',
    ]);
  });

  it('names an unnamed point by what it is near the nearest place, and by what it is alone with nothing named', () => {
    expect(
      featureNames([
        {
          id: 'a',
          class: 'furniture',
          kind: 'point',
          what: 'Bench',
          at: [0, 0],
          on: true,
        },
        {
          id: 'b',
          class: 'furniture',
          kind: 'point',
          what: 'Bench',
          at: [9, 9],
          on: true,
        },
      ])
    ).toEqual(['Bench', 'Bench (2)']);
  });

  it('writes each name onto its path in the drawing the editor opens', () => {
    const svg = drawingFromPlan(PLAN);
    expect(svg).toContain('data-name="Husky Union Building"');
    // A numbered plan's rows read with the number first.
    const numbered = drawingFromPlan(numberNamed(PLAN));
    expect(numbered).toMatch(/data-name="\d+ Husky Union Building"/);
    expect(numbered).toContain('data-name="Stairs near Husky Union Building"');
    expect(svg).toContain('data-name="East Stevens Way Northeast (2)"');
    expect(svg).toContain('data-name="Stairs near Husky Union Building"');
  });

  it("gives a row its shape's name when the drawing names it, and the shape's kind and number otherwise", () => {
    const doc = new DOMParser().parseFromString(
      '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0" data-name="Husky Union Building"/><path d="M0 0"/></svg>',
      'image/svg+xml'
    );
    const [named, plain] = doc.querySelectorAll('path');
    expect(describeElement(named, 0)).toBe('Husky Union Building');
    expect(describeElement(plain, 1)).toBe('Shape 2');
  });

  it('names features in the warnings the same way, never by an OpenStreetMap code', () => {
    const { warnings } = buildLevelRings(PLAN);
    const close = warnings.find((w) => w.code === 'too-close');
    expect(close.text).toBe(
      'Stairs near Husky Union Building and You are here are 0 mm apart, closer than the 3 mm minimum. Move one or turn one off.'
    );
    for (const w of warnings) expect(w.text).not.toMatch(/osm-(way|node)-/);
  });

  it('names the destination by its address and never names another feature near it', () => {
    const names = featureNames([
      {
        id: 'destination',
        class: 'destination',
        kind: 'point',
        name: '3600 Ferry Pl NE',
        at: [0, 0],
        on: true,
      },
      { id: 's', class: 'stairs', kind: 'point', at: [4, 0], on: true },
    ]);
    expect(names).toEqual(['3600 Ferry Pl NE', 'Stairs']);
  });
});
