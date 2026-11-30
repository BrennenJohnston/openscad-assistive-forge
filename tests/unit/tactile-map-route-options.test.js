/**
 * The routes list of a route map's second step: each walk said as its
 * street, length, crossings and steps; the chosen one checked; a choice
 * told to the panel; the finding's sentence shown above the list.
 *
 * @license GPL-3.0-or-later
 */
import { describe, it, expect, vi } from 'vitest';
import {
  ROUTE_STRINGS as S,
  createRouteOptions,
} from '../../src/js/tactile-map/route-options.js';

const walk = (via, lengthM, crossings, steps) => ({
  via,
  lengthM,
  crossings: Array.from({ length: crossings }, (_, i) => i),
  steps: Array.from({ length: steps }, (_, i) => i),
});
const OPTIONS = [
  walk('Northeast Pacific Street', 544.4, 2, 1),
  walk('Montlake Boulevard Northeast', 566.6, 2, 0),
  walk(null, 815.2, 1, 2),
];

describe('a route in words', () => {
  it('says its street, its length to the meter, its crossings and its steps', () => {
    expect(S.route(OPTIONS[0])).toBe(
      'via Northeast Pacific Street: 544 m, 2 crossings, 1 flight of steps'
    );
    expect(S.route(OPTIONS[1])).toBe(
      'via Montlake Boulevard Northeast: 567 m, 2 crossings, no steps'
    );
    expect(S.route(OPTIONS[2])).toBe(
      'another way: 815 m, 1 crossing, 2 flights of steps'
    );
    expect(S.route(walk('A Lane', 90, 0, 0))).toBe(
      'via A Lane: 90 m, no crossings, no steps'
    );
  });
});

describe('the routes list', () => {
  const mount = () => {
    const onChoose = vi.fn();
    const list = createRouteOptions({ onChoose });
    document.body.replaceChildren(list.el);
    return { list, onChoose };
  };
  const radios = () => [
    ...document.querySelectorAll('#tactileMapRouteList input[type="radio"]'),
  ];

  it('stands hidden until it has routes or a sentence', () => {
    const { list } = mount();
    expect(list.el.hidden).toBe(true);
    list.setStatus(S.finding);
    expect(list.el.hidden).toBe(false);
    expect(document.getElementById('tactileMapRoutesStatus').textContent).toBe(
      S.finding
    );
    expect(document.getElementById('tactileMapRouteList').hidden).toBe(true);
  });

  it('lists each route as a radio with its words, under its legend, the chosen one checked', () => {
    const { list } = mount();
    list.set(OPTIONS, 1);
    const fieldset = document.getElementById('tactileMapRouteList');
    expect(fieldset.tagName).toBe('FIELDSET');
    expect(fieldset.querySelector('legend').textContent).toBe(S.legend);
    expect(radios().map((r) => r.checked)).toEqual([false, true, false]);
    expect(
      radios().map(
        (r) => document.querySelector(`label[for="${r.id}"]`).textContent
      )
    ).toEqual(OPTIONS.map((o) => S.route(o)));
    expect(new Set(radios().map((r) => r.name)).size).toBe(1);
  });

  it('tells the panel which route a person chose, and checks one the map chose', () => {
    const { list, onChoose } = mount();
    list.set(OPTIONS, 0);
    radios()[2].click();
    expect(onChoose).toHaveBeenCalledWith(2);
    list.choose(1);
    expect(radios().map((r) => r.checked)).toEqual([false, true, false]);
    expect(onChoose).toHaveBeenCalledTimes(1);
  });

  it('empties and hides when cleared', () => {
    const { list } = mount();
    list.set(OPTIONS, 0);
    list.setStatus(S.found(3, S.route(OPTIONS[0])));
    list.clear();
    expect(radios()).toHaveLength(0);
    expect(list.el.hidden).toBe(true);
  });

  it('says how many routes it found and which is chosen', () => {
    expect(S.found(3, S.route(OPTIONS[1]))).toBe(
      '3 routes on foot; the chosen one goes via Montlake Boulevard Northeast: 567 m, 2 crossings, no steps.'
    );
    expect(S.found(1, S.route(OPTIONS[0]))).toBe(
      '1 route on foot; it goes via Northeast Pacific Street: 544 m, 2 crossings, 1 flight of steps.'
    );
    expect(S.chosen(S.route(OPTIONS[2]))).toBe(
      'The chosen route goes another way: 815 m, 1 crossing, 2 flights of steps.'
    );
  });
});
