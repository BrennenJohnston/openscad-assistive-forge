/**
 * The review map's drawing, as data: what the map a person looks around
 * draws from the map tiles, its names, and a point named in words.
 *
 * The fixture is a real tile (zoom 15, x 5251, y 11438, over Ferry Place
 * and the clinic on Northeast Columbia Road; map data from OpenStreetMap
 * contributors, ODbL).
 *
 * @license GPL-3.0-or-later
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { decodeTile } from '../../src/js/tactile-map/vector-tile.js';
import {
  UNITS,
  metersPerUnit,
  toUnits,
} from '../../src/js/tactile-map/osm-tiles.js';
import {
  AREA_CLASSES,
  LINE_CLASSES,
  chooseLabels,
  classify,
  joinPieces,
  shortStreetName,
  nameAt,
  namesMatching,
  textWidthPx,
  tileDrawing,
} from '../../src/js/tactile-map/review-draw.js';

const TILE = { z: 15, x: 5251, y: 11438 };
const LAYERS = decodeTile(
  readFileSync('tests/fixtures/tactile-map/sourdough-15-5251-11438.mvt')
);
const ORIGIN = [TILE.x * UNITS, TILE.y * UNITS];
const DRAWING = tileDrawing(TILE, LAYERS, ORIGIN);
const at = (lat, lon) => {
  const [x, y] = toUnits(lat, lon);
  return [x - ORIGIN[0], y - ORIGIN[1]];
};

describe('what the review map draws a feature as', () => {
  const area = (layer, tags) => classify(layer, { type: 3, tags });
  const line = (layer, tags) => classify(layer, { type: 2, tags });

  it('draws buildings, water, parks and plazas as areas, and leaves the rest of the ground plain', () => {
    expect(area('buildings', { building: 'yes' })).toEqual({
      kind: 'area',
      cls: 'building',
    });
    expect(area('water', { natural: 'water' }).cls).toBe('water');
    expect(area('leisure', { leisure: 'park' }).cls).toBe('green');
    expect(area('landuse', { landuse: 'grass' }).cls).toBe('green');
    expect(area('highways', { highway: 'pedestrian' }).cls).toBe('plaza');
    expect(area('landuse', { landuse: 'residential' })).toBeNull();
  });

  it('draws streets by how big they are, paths, steps and crossings apart, and rail', () => {
    expect(line('highways', { highway: 'primary' }).cls).toBe('road-major');
    expect(line('highways', { highway: 'residential' }).cls).toBe('road');
    expect(line('highways', { highway: 'service' }).cls).toBe('road-minor');
    expect(line('highways', { highway: 'footway' }).cls).toBe('path');
    expect(
      line('highways', { highway: 'footway', footway: 'crossing' }).cls
    ).toBe('crossing');
    expect(line('highways', { highway: 'steps' }).cls).toBe('steps');
    expect(line('railways', { railway: 'light_rail' }).cls).toBe('rail');
    expect(line('highways', { highway: 'construction' })).toBeNull();
  });

  it('marks a station and a stop, and nothing else, as a point', () => {
    const point = (layer, tags) => classify(layer, { type: 1, tags });
    expect(point('railways', { railway: 'station' }).cls).toBe('station');
    expect(point('public_transport', { highway: 'bus_stop' }).cls).toBe('stop');
    expect(point('amenities', { amenity: 'bench' })).toBeNull();
  });
});

describe("one tile's drawing", () => {
  it('draws one path a class, every class it holds known, in the tile square give or take its margin', () => {
    const classes = Object.keys(DRAWING.paths);
    expect(classes).toEqual(
      expect.arrayContaining(['building', 'path', 'crossing', 'road-minor'])
    );
    for (const cls of classes) {
      expect([...AREA_CLASSES, ...LINE_CLASSES]).toContain(cls);
      expect(DRAWING.paths[cls]).toMatch(/^M-?\d+ -?\d+/);
    }
    expect(DRAWING.square).toEqual([0, 0, UNITS, UNITS]);
    const numbers = Object.values(DRAWING.paths)
      .join(' ')
      .match(/-?\d+/g)
      .map(Number);
    expect(Math.min(...numbers)).toBeGreaterThan(-UNITS / 4);
    expect(Math.max(...numbers)).toBeLessThan(UNITS * 1.25);
  });

  it('keeps the named streets and buildings, for the names and the words for a point', () => {
    expect(DRAWING.streets.map((s) => s.name)).toContain(
      'Northeast Columbia Road'
    );
    expect(DRAWING.areas.map((a) => a.name)).toContain(
      'Center on Human Development and Disability Clinic'
    );
  });

  it('draws a building passage at ground level and a tunnel faint, apart', () => {
    const passage = {
      layer: 'highways',
      tile: {
        highways: {
          extent: UNITS,
          features: [
            {
              type: 2,
              tags: {
                highway: 'service',
                tunnel: 'building_passage',
                name: 'A',
              },
              geometry: [
                [
                  [0, 0],
                  [100, 0],
                ],
              ],
            },
            {
              type: 2,
              tags: { highway: 'service', tunnel: 'yes', name: 'B' },
              geometry: [
                [
                  [0, 50],
                  [100, 50],
                ],
              ],
            },
          ],
        },
      },
    };
    const d = tileDrawing({ z: 15, x: 0, y: 0 }, passage.tile, [0, 0]);
    expect(d.paths['road-minor']).toBe('M0 0L100 0');
    expect(d.tunnels['road-minor']).toBe('M0 50L100 50');
    expect(d.streets.map((s) => s.name)).toEqual(['A']);
  });
});

describe('the names that fit the view', () => {
  const whole = { x: 0, y: 0, w: UNITS, h: UNITS };

  it('names streets and buildings when zoomed in, each once, no two overlapping', () => {
    // About 1 px a world unit: a tile of 825 m is 4,096 px across.
    const labels = chooseLabels([DRAWING], { view: whole, scale: 1 });
    const texts = labels.map((l) => l.text);
    expect(texts).toContain('NE Columbia Rd');
    expect(new Set(texts).size).toBe(texts.length);
    for (const l of labels) {
      expect(l.angle).toBeGreaterThanOrEqual(-90);
      expect(l.angle).toBeLessThanOrEqual(90);
    }
  });

  it('names fewer things zoomed out, where fewer fit', () => {
    const near = chooseLabels([DRAWING], { view: whole, scale: 1 });
    const far = chooseLabels([DRAWING], { view: whole, scale: 0.12 });
    expect(far.length).toBeLessThan(near.length);
  });

  it('names only what lies in the view', () => {
    const corner = { x: 0, y: 0, w: UNITS / 8, h: UNITS / 8 };
    for (const l of chooseLabels([DRAWING], { view: corner, scale: 4 })) {
      expect(l.x).toBeLessThanOrEqual(UNITS / 8);
      expect(l.y).toBeLessThanOrEqual(UNITS / 8);
    }
  });

  it('keeps every name whole inside the view, and off the dots', () => {
    const scale = 1;
    const labels = chooseLabels([DRAWING], { view: whole, scale });
    for (const l of labels) {
      const half = textWidthPx(l.text, 13) / 2;
      if (l.angle === 0) {
        expect(l.x - half).toBeGreaterThanOrEqual(0);
        expect(l.x + half).toBeLessThanOrEqual(UNITS);
      }
    }
    const first = labels.find((l) => l.text === 'NE Columbia Rd');
    const moved = chooseLabels([DRAWING], {
      view: whole,
      scale,
      avoid: [{ x: first.x, y: first.y, r: 22 }],
    });
    // The street is several ways in the data: its name moves to another
    // piece, never onto the dot (22 px around it, at 1 px a world unit).
    expect(first).toBeDefined();
    for (const l of moved) {
      expect(Math.hypot(l.x - first.x, l.y - first.y)).toBeGreaterThan(22);
    }
  });

  // The desktop's map: 900 m across a picture 690 px wide, the University
  // of Washington station in its middle.
  const station = DRAWING.points.find(
    (p) => p.cls === 'station' && p.name === 'University of Washington'
  );
  const deskW = 900 / metersPerUnit(47.65);
  const desk = {
    x: station.x - deskW / 2,
    y: station.y - (deskW * 0.584) / 2,
    w: deskW,
    h: deskW * 0.584,
  };
  const deskScale = 690 / deskW;

  it('names a street the map data splits into many short ways', () => {
    // Montlake Boulevard Northeast comes as many ways, none as long as its
    // name; joined where their ends meet, it has room.
    const texts = chooseLabels([DRAWING], { view: desk, scale: deskScale }).map(
      (l) => l.text
    );
    expect(texts).toContain('Montlake Blvd NE');
  });

  it("puts a station's name beside it, clear of a dot that stands on it", () => {
    const labels = chooseLabels([DRAWING], {
      view: desk,
      scale: deskScale,
      avoid: [{ x: station.x, y: station.y, r: 22 }],
    });
    const name = labels.find((l) => l.text === 'University of Washington');
    expect(name).toBeDefined();
    const leftEnd =
      (name.x - station.x) * deskScale - textWidthPx(name.text, 13) / 2;
    expect(leftEnd).toBeGreaterThan(22);
  });

  it("puts a station's name on its left where the right has no room", () => {
    // The station 100 px from the picture's right edge, nothing else named.
    const near = { ...desk, x: station.x - 590 / deskScale };
    const alone = { ...DRAWING, streets: [], areas: [], points: [station] };
    const labels = chooseLabels([alone], {
      view: near,
      scale: deskScale,
      avoid: [{ x: station.x, y: station.y, r: 22 }],
    });
    const name = labels.find((l) => l.text === 'University of Washington');
    expect(name).toBeDefined();
    expect(name.x).toBeLessThan(station.x);
  });

  it("puts a station's name under it where neither side has room", () => {
    // A phone's map, 370 px wide, the station in its middle.
    const w = 370 / deskScale;
    const narrow = { x: station.x - w / 2, y: desk.y, w, h: desk.h };
    const alone = { ...DRAWING, streets: [], areas: [], points: [station] };
    const labels = chooseLabels([alone], {
      view: narrow,
      scale: deskScale,
      avoid: [{ x: station.x, y: station.y, r: 22 }],
    });
    const name = labels.find((l) => l.text === 'University of Washington');
    expect(name).toBeDefined();
    expect(name.x).toBeCloseTo(station.x, 5);
    expect((name.y - station.y) * deskScale - 13 / 2).toBeGreaterThan(22);
  });

  it('keeps every name off a box over the picture, such as its credit', () => {
    const free = chooseLabels([DRAWING], { view: desk, scale: deskScale });
    const street = free.find((l) => l.text === 'Montlake Blvd NE');
    expect(street).toBeDefined();
    // A box in the picture's pixels over where the name stood.
    const sx = (street.x - desk.x) * deskScale;
    const sy = (street.y - desk.y) * deskScale;
    const box = [sx - 30, sy - 30, sx + 30, sy + 30];
    const held = chooseLabels([DRAWING], {
      view: desk,
      scale: deskScale,
      blocked: [box],
    });
    for (const l of held) {
      const lx = (l.x - desk.x) * deskScale;
      const ly = (l.y - desk.y) * deskScale;
      const half = textWidthPx(l.text, 13) / 2;
      const r = (l.angle * Math.PI) / 180;
      const hw = Math.abs(Math.cos(r)) * half + Math.abs(Math.sin(r)) * 6.5;
      const hh = Math.abs(Math.sin(r)) * half + Math.abs(Math.cos(r)) * 6.5;
      const clear =
        lx + hw <= box[0] ||
        lx - hw >= box[2] ||
        ly + hh <= box[1] ||
        ly - hh >= box[3];
      expect(clear, `${l.text} clear of the box`).toBe(true);
    }
  });

  it('measures a name by its letters', () => {
    expect(textWidthPx('Station', 10)).toBeCloseTo(7 * 10 * 0.56);
  });
});

describe("a street's name on the picture", () => {
  it('prints the short forms street maps print', () => {
    expect(shortStreetName('Montlake Boulevard Northeast')).toBe(
      'Montlake Blvd NE'
    );
    expect(shortStreetName('Northeast Pacific Street')).toBe('NE Pacific St');
    expect(shortStreetName('East Montlake Place East')).toBe('E Montlake Pl E');
    expect(shortStreetName('Walla Walla Road Northeast')).toBe(
      'Walla Walla Rd NE'
    );
  });

  it('keeps whole a word that is part of the name itself', () => {
    expect(shortStreetName('Court Street')).toBe('Court St');
    expect(shortStreetName('Pike Place Market')).toBe('Pike Place Market');
    expect(shortStreetName('Montlake Cut')).toBe('Montlake Cut');
    expect(shortStreetName('Burke-Gilman Trail')).toBe('Burke-Gilman Trail');
    expect(shortStreetName('Broadway')).toBe('Broadway');
    expect(shortStreetName('East')).toBe('East');
  });
});

describe("a street's pieces", () => {
  it('joins pieces end to end where their ends meet, either way round, and leaves a piece apart alone', () => {
    const lines = joinPieces([
      [
        [0, 0],
        [10, 0],
      ],
      [
        [20, 0],
        [10, 0],
      ],
      [
        [20, 0],
        [30, 5],
      ],
      [
        [100, 100],
        [110, 100],
      ],
    ]);
    expect(lines).toHaveLength(2);
    const long = lines.find((l) => l.length === 4);
    expect([long, [...long].reverse()]).toContainEqual([
      [0, 0],
      [10, 0],
      [20, 0],
      [30, 5],
    ]);
  });
});

describe('a point on the map in words', () => {
  it('names the building a point stands in', () => {
    expect(nameAt(at(47.648576, -122.308166), [DRAWING], ORIGIN)).toEqual({
      kind: 'in',
      name: 'Center on Human Development and Disability Clinic',
    });
  });

  it('names the street a point stands beside when it is in no building', () => {
    // On Northeast Columbia Road west of the clinic, by the road's own point.
    const road = DRAWING.streets.find(
      (s) => s.name === 'Northeast Columbia Road'
    );
    const [x, y] = road.points[0];
    const said = nameAt([x + 5, y + 5], [DRAWING], ORIGIN);
    expect(said.name).toBeTruthy();
    expect(['in', 'street', 'near']).toContain(said.kind);
  });

  it('says nothing for a point far from anything named', () => {
    expect(nameAt([-5 * UNITS, -5 * UNITS], [DRAWING], ORIGIN)).toBeNull();
  });
});

describe('names on the map that match words typed', () => {
  it('finds buildings by every word in any order and case, and by their references', () => {
    const names = namesMatching([DRAWING], 'development HUMAN').map(
      (m) => m.name
    );
    expect(names).toContain(
      'Center on Human Development and Disability Clinic'
    );
    expect(namesMatching([DRAWING], 'CHCL').map((m) => m.name)).toEqual([
      'Center on Human Development and Disability Clinic',
    ]);
  });

  it('gives a point inside the building, so a walk ends at its doors', () => {
    const [clinic] = namesMatching([DRAWING], 'CHCL');
    expect(nameAt(clinic.point, [DRAWING], ORIGIN)).toEqual({
      kind: 'in',
      name: 'Center on Human Development and Disability Clinic',
    });
  });

  it('finds nothing for words no name holds', () => {
    expect(namesMatching([DRAWING], 'IHDD')).toEqual([]);
    expect(namesMatching([DRAWING], '  ')).toEqual([]);
  });
});
