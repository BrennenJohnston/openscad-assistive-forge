/**
 * The map's class table: what a feature of a tactile map can be, and what
 * that decides. A class names a level, a line width and style, or a symbol,
 * so a person picks a class and never a height. The table is data, and the
 * one copy: the levels builder reads its levels, widths, styles and symbols
 * from it, and the drawing editor's map purpose offers its names.
 *
 * Every row says where its shape or figure comes from. The sizes are the
 * ones my printed station maps settled on where the published guidelines
 * leave room, and the guidelines' figures where they do not.
 *
 * No DOM here: a worker may import this file.
 *
 * @license GPL-3.0-or-later
 */
import { FURNITURE_AMENITIES } from './feature-kinds.js';

/**
 * @typedef {object} MapClass
 * @property {string} key - The class as a plan writes it
 * @property {string} name - The class as a person reads it
 * @property {'line'|'area'|'point'|'ignore'} kind
 * @property {number} [level] - 1 to 3; the level the feature rises to
 * @property {number} [widthMm] - A line's width in millimeters
 * @property {'solid'|'dotted'|'dashed'|'double'|'ticks'|'chevrons'|'bars'|'beads'} [style] - A line's style
 * @property {number} [dashMm] - A dashed line's dash, where it is not the builder's
 * @property {number} [dashGapMm] - A dashed line's gap, where it is not the builder's
 * @property {string} [symbolKey] - A point's symbol in the symbol library
 * @property {'axis'|'direction'} [turn] - A point drawn from a drawing turns
 *   to its shape: 'axis' lays the symbol's long side along the shape's,
 *   'direction' points it the way the shape points (plan-from-drawing.js)
 * @property {boolean} [eachShape] - Each drawn shape is a point of its own,
 *   never joined with its neighbors as the strokes of one symbol
 * @property {string} source - Where the shape or the figure comes from
 * @property {Array<{tag: string, values?: string[], kind: 'way'|'closed'|'node'}>} [osm]
 *   - The OpenStreetMap tags that read as this class (plan-from-osm.js);
 *   `kind` is the element: an open way, a closed way, or a node
 */

/**
 * A road's width when its way carries no `width` tag, in meters: typical
 * figures I inferred for the draft (a curb line each side of the
 * centerline), not a survey. A tagged width always wins.
 */
export const ROAD_WIDTHS_M = Object.freeze({
  motorway: 14,
  trunk: 12,
  primary: 10,
  secondary: 9,
  tertiary: 8,
  unclassified: 7,
  residential: 6,
  living_street: 5,
  service: 4,
});

/** The classes, in the order a menu offers them: lines, the area, the points, then Ignore. */
export const MAP_CLASSES = Object.freeze([
  {
    key: 'wall',
    name: 'Wall',
    kind: 'line',
    level: 3,
    widthMm: 2.0,
    style: 'solid',
    source: 'my printed station maps: a thick solid line on the top level',
  },
  {
    key: 'curb',
    name: 'Curb or edge',
    kind: 'line',
    level: 1,
    widthMm: 1.0,
    style: 'solid',
    source: 'BANA 2022 line styles: a thin solid line',
    // A road: its centerline offset half its width each side (ROAD_WIDTHS_M).
    osm: [{ tag: 'highway', values: Object.keys(ROAD_WIDTHS_M), kind: 'way' }],
  },
  {
    key: 'walkway',
    name: 'Walkway',
    kind: 'line',
    level: 1,
    widthMm: 1.5,
    style: 'solid',
    source: 'BANA 2022 8.6.7: a path a finger traces comfortably',
    osm: [
      { tag: 'footway', values: ['sidewalk'], kind: 'way' },
      {
        tag: 'highway',
        values: ['footway', 'pedestrian', 'steps'],
        kind: 'way',
      },
      { tag: 'highway', values: ['path'], kind: 'way' },
    ],
  },
  {
    key: 'route',
    name: 'Route',
    kind: 'line',
    level: 2,
    widthMm: 1.5,
    style: 'dotted',
    source:
      'BANA 2022 dashed primary lines; the dotted route of my printed maps',
  },
  {
    key: 'crossing',
    name: 'Crossing',
    kind: 'line',
    level: 2,
    widthMm: 1.5,
    style: 'ticks',
    // A crossing drawn as a point: an X, its own form.
    symbolKey: 'crossing',
    source: 'BANA 2022 line styles: short cross-ticks',
    osm: [
      { tag: 'footway', values: ['crossing'], kind: 'way' },
      { tag: 'highway', values: ['crossing'], kind: 'node' },
    ],
  },
  {
    key: 'shoreline',
    name: 'Shoreline side',
    kind: 'line',
    level: 1,
    widthMm: 1.5,
    style: 'dashed',
    dashMm: 3,
    dashGapMm: 3,
    source:
      'my SeaTac station key: the side a cane trails, dashes 3 mm long and 3 mm apart, 1.5 mm wide, on the floor level',
  },
  {
    key: 'fare-zone',
    name: 'Paid fare zone',
    kind: 'line',
    level: 1,
    widthMm: 5.04,
    style: 'bars',
    source:
      'my SeaTac station key: a band 5.04 mm wide on the floor level, with bars across it on the symbol level, 0.72 mm wide every 2.664 mm; I printed and felt the bars at that width',
  },
  {
    key: 'platform-edge',
    name: 'Platform edge',
    kind: 'line',
    level: 1,
    widthMm: 2.4,
    style: 'beads',
    source:
      'my SeaTac station key: a chain of beads 1.55 by 2.4 mm every 3.84 mm on the floor level, joined by necks 0.706 mm at their narrowest, each bead carrying a block 1.4 mm across on the symbol level; I printed and felt the necks at that width',
  },
  {
    key: 'track',
    name: 'Track',
    kind: 'line',
    level: 1,
    widthMm: 1.0,
    style: 'double',
    source: 'Jehoel 2006: a double line reads as two with a gap over 1.3 mm',
    osm: [
      {
        tag: 'railway',
        values: ['rail', 'light_rail', 'tram', 'subway'],
        kind: 'way',
      },
    ],
  },
  {
    key: 'steep',
    name: 'Steep sidewalk',
    kind: 'line',
    level: 2,
    widthMm: 1.5,
    style: 'chevrons',
    symbolKey: 'chevron-uphill',
    source:
      'Ungar 2005 (arrows read by their point); OpenSidewalks incline as rise over run',
  },
  {
    key: 'traffic-island',
    name: 'Traffic island',
    kind: 'line',
    level: 2,
    widthMm: 1.5,
    style: 'solid',
    source:
      "OpenSidewalks: the part of a crossing on a traffic island, mapped as a line; drawn plain on the crossing's level, so the ticks pause where the island stands",
    osm: [{ tag: 'footway', values: ['traffic_island'], kind: 'way' }],
  },
  {
    key: 'area',
    name: 'Area',
    kind: 'area',
    level: 1,
    source: 'BANA 2022 3.4.3.1: a plain raised area; textures only on request',
    osm: [
      { tag: 'building', kind: 'closed' },
      { tag: 'leisure', values: ['park', 'garden', 'pitch'], kind: 'closed' },
    ],
  },
  {
    key: 'turnstile',
    name: 'Turnstile',
    kind: 'point',
    level: 2,
    symbolKey: 'turnstile',
    turn: 'axis',
    eachShape: true,
    source:
      'my SeaTac station key: a bar 2 by 4 mm for each gate, turned to the drawn bar; I printed and felt a row of four, 4 mm apart',
  },
  {
    key: 'stairs',
    name: 'Stairs',
    kind: 'point',
    level: 2,
    symbolKey: 'stairs',
    source: 'A zigzag, from my SeaTac key; BANA 2022',
    // A steps way: a stairs point at its middle and a walkway line.
    osm: [{ tag: 'highway', values: ['steps'], kind: 'way' }],
  },
  {
    key: 'escalator',
    name: 'Escalator',
    kind: 'point',
    level: 2,
    symbolKey: 'escalator',
    turn: 'direction',
    source:
      'my SeaTac station key: three chevrons 18.5 mm long, pointing the way the escalator runs, turned as the drawing points them',
  },
  {
    key: 'elevator-up',
    name: 'Elevator up',
    kind: 'point',
    level: 2,
    symbolKey: 'elevator-up',
    source: 'An outlined triangle, from my SeaTac key',
  },
  {
    key: 'elevator-down',
    name: 'Elevator down',
    kind: 'point',
    level: 2,
    symbolKey: 'elevator-down',
    source: 'An outlined triangle, turned over, from my SeaTac key',
  },
  {
    key: 'ticket-machine',
    name: 'Ticket machine',
    kind: 'point',
    level: 2,
    symbolKey: 'ticket-machine',
    source:
      'my SeaTac station key: an outlined square 15.75 mm holding a T, its frame 1.0 mm and the T 1.05 mm; I printed and felt them at those widths',
  },
  {
    key: 'entrance',
    name: 'Entrance',
    kind: 'point',
    level: 2,
    symbolKey: 'entrance',
    source: 'A door frame, open toward the way in',
    osm: [{ tag: 'entrance', kind: 'node' }],
  },
  {
    key: 'furniture',
    name: 'Street furniture',
    kind: 'point',
    level: 2,
    symbolKey: 'furniture',
    source:
      'Holloway and others 2019: benches and bins are not a place to steer by, so they leave the first tier of a map; the library disc until a symbol set gives them a shape',
    // Before the landmark row: an amenity is read here first. Benches when
    // their box is ticked; the rest only with a name.
    osm: [
      {
        tag: 'amenity',
        values: [...FURNITURE_AMENITIES],
        kind: 'node',
      },
      { tag: 'leisure', values: ['picnic_table'], kind: 'node' },
    ],
  },
  {
    key: 'landmark',
    name: 'Landmark',
    kind: 'point',
    level: 2,
    symbolKey: 'landmark',
    source:
      'A solid diamond; BANA 2022 8.6.5; Jehoel 2009: 5.0 to 6.4 mm identifies a symbol',
    // Shops when their box is ticked; other places with a name.
    osm: [
      { tag: 'shop', kind: 'node' },
      { tag: 'amenity', kind: 'node' },
      {
        tag: 'tourism',
        values: ['hotel', 'museum', 'information'],
        kind: 'node',
      },
      { tag: 'healthcare', kind: 'node' },
      { tag: 'office', kind: 'node' },
    ],
  },
  {
    key: 'destination',
    name: 'Destination',
    kind: 'point',
    level: 2,
    symbolKey: 'destination-cone',
    source:
      'Touch Mapper (skarkkai/touch-mapper, AGPL-3.0): the typed address marked by a cone that stands above everything else on the map',
  },
  {
    key: 'you-are-here',
    name: 'You are here',
    kind: 'point',
    level: 2,
    symbolKey: 'you-are-here',
    source: 'BANA 2022 8.5.6 and ISO 19028: the most prominent symbol',
  },
  {
    key: 'transit-stop',
    name: 'Transit stop',
    kind: 'point',
    level: 2,
    symbolKey: 'transit-stop',
    source:
      'An outlined rectangle, a bus seen from above, chosen by touch on a printed plate; BANA 2022 8.5.4',
    osm: [
      {
        tag: 'public_transport',
        values: ['platform', 'stop_position'],
        kind: 'node',
      },
      { tag: 'highway', values: ['bus_stop'], kind: 'node' },
      {
        tag: 'railway',
        values: ['tram_stop', 'station', 'halt'],
        kind: 'node',
      },
    ],
  },
  {
    key: 'curb-ramp',
    name: 'Curb ramp',
    kind: 'point',
    level: 2,
    symbolKey: 'curb-ramp',
    source:
      'OpenSidewalks curb ramps (barrier=kerb, kerb=lowered), and a flush curb, which leaves a cane no edge either; the library triangle, a wedge for a slope (Jehoel 2009: identified at 6.4 mm)',
    osm: [{ tag: 'kerb', values: ['lowered', 'flush'], kind: 'node' }],
  },
  {
    key: 'raised-curb',
    name: 'Raised curb',
    kind: 'point',
    level: 2,
    symbolKey: 'raised-curb',
    source:
      'OpenSidewalks raised curbs (barrier=kerb, kerb=raised), a step a wheel cannot take; the library square (Jehoel 2009: identified at 5.0 mm)',
    osm: [{ tag: 'kerb', values: ['raised'], kind: 'node' }],
  },
  {
    key: 'text',
    name: 'Text',
    kind: 'area',
    level: 2,
    source:
      'ADA 703.2: raised characters at least 0.8 mm above their surface; my printed station maps raise their words one symbol step above the floor they stand on, the symbol level',
  },
  {
    key: 'ignore',
    name: 'Ignore',
    kind: 'ignore',
    source: 'the drawing keeps the shape; the map leaves it out',
  },
]);

/** The keys, in the same order. */
export const MAP_CLASS_KEYS = Object.freeze(MAP_CLASSES.map((c) => c.key));

/**
 * One class by its key, or null.
 * @param {string} key
 * @returns {MapClass|null}
 */
export function mapClass(key) {
  return MAP_CLASSES.find((c) => c.key === key) || null;
}

/**
 * A class of this kind on each level above this one: the first in the
 * table's order. The drawing editor names them when a change of class
 * leaves a shape at the height it had, so a person who meant to raise it
 * learns which choice does.
 *
 * @param {number} level - 1 to 3
 * @param {string} kind - 'line', 'area' or 'point'
 * @returns {MapClass[]}
 */
export function classesAbove(level, kind) {
  const out = [];
  for (let n = level + 1; n <= 3; n++) {
    const c = MAP_CLASSES.find((m) => m.kind === kind && m.level === n);
    if (c) out.push(c);
  }
  return out;
}

/**
 * The table in the shape the levels builder reads: one entry per class
 * with its kind, level, width, style and symbol, plus the one kind of
 * feature a plan carries that is not a class a shape takes (a label
 * channel). A drawn word is the Text class: an area on the symbol level,
 * its counters the holes the plan keeps; a typed word (the plan's text
 * kind) is drawn by the tile itself and reads no class.
 *
 * @returns {Record<string, {kind: string, level?: number, width?: number, style?: string, symbol?: string, dashMm?: number, dashGapMm?: number}>}
 */
export function levelsByClass() {
  const out = {};
  for (const c of MAP_CLASSES) {
    const row = { kind: c.kind };
    if (c.level !== undefined) row.level = c.level;
    if (c.widthMm !== undefined) row.width = c.widthMm;
    if (c.style !== undefined) row.style = c.style;
    if (c.symbolKey !== undefined) row.symbol = c.symbolKey;
    if (c.dashMm !== undefined) row.dashMm = c.dashMm;
    if (c.dashGapMm !== undefined) row.dashGapMm = c.dashGapMm;
    out[c.key] = row;
  }
  out.channel = { kind: 'channel' };
  return out;
}
