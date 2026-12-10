/**
 * Numbers on the map: each named thing's number as a braille wedge, a raised
 * numeral or both, on the thing when it fits there and covers at most half
 * of it, else in the margin band at the end of a lead line, else in the key
 * only. The wedge's figures are the model's.
 *
 * The Ferry Place fixture is the real tiles over 3600 Ferry Pl NE.
 *
 * @license GPL-3.0-or-later
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  anchorOnShape,
  anchorToward,
  BAND_EDGE_MM,
  bandPlan,
  WEDGE,
  wedgeDials,
  brailleCells,
  cellsBraille,
  crossesSeam,
  identifierBox,
  numberBraille,
  KEY_ONLY_SENTENCE,
  LABEL_STYLES,
  startingLabels,
  DEFAULT_LABEL_STYLE,
  WEDGE_PLACES,
  LEAD,
  leadRows,
  leadWidths,
  numeralRows,
  packAlong,
  wedgeCells,
  wedgeDots,
  wedgeRows,
  wedgeSize,
} from '../../src/js/tactile-map/identifiers.js';
import {
  labelPlan,
  OVER_LINE_SENTENCE,
  segmentsCross,
} from '../../src/js/tactile-map/map-labels.js';
import { pointRings } from '../../src/js/tactile-map/levels-svg.js';
import { sheetOf, SHEET_CLEARANCE_MM } from '../../src/js/tactile-map/sheet.js';
import { emptyPlan } from '../../src/js/tactile-map/plan.js';
import {
  applyDetail,
  switchesFor,
} from '../../src/js/tactile-map/detail-levels.js';
import { draftPlan } from '../../src/js/tactile-map/plan-from-osm.js';
import { pullTiles, TILE_URL } from '../../src/js/tactile-map/osm-tiles.js';
import { scaleChoice, groundBox } from '../../src/js/tactile-map/scales.js';

const pt = (id, at, name) => ({
  id,
  class: 'landmark',
  kind: 'point',
  at,
  on: true,
  name,
  what: 'Cafe',
});
const area = (id, x0, y0, x1, y1, name) => ({
  id,
  class: 'building',
  kind: 'area',
  ring: [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ],
  on: true,
  name,
});

/** A name too long for tape in any of these areas: the number stands alone. */
const LONG = 'Hall of a name far too long to go on any tape in this test';

/**
 * Nine named points along the top come first in reading order, so the two
 * buildings below take 10 and 11: two digits, a 22 mm wedge.
 */
function twoBuildings() {
  const plan = emptyPlan(200, 150);
  for (let i = 1; i <= 9; i += 1) {
    plan.features.push(pt(`p${i}`, [i * 20, 4], `P${i}`));
  }
  plan.features.push(
    area('wide', 20, 60, 80, 100, LONG),
    area('small', 90, 120, 110, 140, LONG)
  );
  return plan;
}

describe('the wedge and the numeral, measured as the model builds them', () => {
  it('starts the dials where the model does: a 6 mm foot at 75 degrees', () => {
    const scad = readFileSync(
      'public/examples/tactile-map/tactile_map.scad',
      'utf8'
    );
    const start = (name) =>
      Number(new RegExp('^' + name + ' = (\\d+);', 'm').exec(scad)[1]);
    expect(start('wedge_foot_mm')).toBe(6);
    expect(start('wedge_face_angle_deg')).toBe(75);
    expect(WEDGE.footMm.start).toBe(start('wedge_foot_mm'));
    expect(WEDGE.angleDeg.start).toBe(start('wedge_face_angle_deg'));
    expect(wedgeDials()).toEqual({ footMm: 6, angleDeg: 75 });
  });

  it("gives the model's figures at every foot and angle on the owner's sheet", () => {
    // From the sheet's echo (wedge-figures): width, depth, height.
    expect(wedgeSize(1, { footMm: 2, angleDeg: 75 })).toEqual({
      w: 15.5,
      depth: 10.073,
      h: 10.142,
    });
    expect(wedgeSize(12, { footMm: 6, angleDeg: 60 })).toEqual({
      w: 22,
      depth: 16,
      h: 12.557,
    });
    expect(wedgeSize(99, { footMm: 4, angleDeg: 90 })).toEqual({
      w: 22,
      depth: 8.717,
      h: 12.5,
    });
  });

  it('writes the number sign, then a cell a digit', () => {
    expect(wedgeCells(1)).toEqual([[3, 4, 5, 6], [1]]);
    // 4 is d, 0 is j and 9 is i, as in the model's table.
    expect(wedgeCells(40)).toEqual([
      [3, 4, 5, 6],
      [1, 4, 5],
      [2, 4, 5],
    ]);
    expect(wedgeCells(9)).toEqual([
      [3, 4, 5, 6],
      [2, 4],
    ]);
    expect(wedgeDots({ x: 0, y: 10, depth: 10 }, 1)).toHaveLength(5);
  });

  it('makes a number of one thing: a wedge, a channel for its braille on tape, or a numeral; a wedge past 99 nothing', () => {
    const kinds = (style) =>
      identifierBox(12, style, { footMm: 2, angleDeg: 75 }).parts.map(
        (p) => p.kind
      );
    expect(kinds('wedge')).toEqual(['wedge']);
    expect(kinds('tape')).toEqual(['channel']);
    expect(kinds('raised')).toEqual(['numeral']);
    // On tape, #12 is three cells: 3 x 6.2 mm and 4 mm at each end, the tape
    // 12.7 mm in a channel 0.4 mm wider.
    const tape = identifierBox(12, 'tape');
    expect(tape.w).toBeCloseTo(26.6, 6);
    expect(tape.h).toBeCloseTo(13.1, 6);
    expect(identifierBox(120, 'wedge')).toBeNull();
  });

  it('reads and writes braille as dots, a blank cell a space', () => {
    expect(numberBraille(12)).toBe(cellsBraille(wedgeCells(12)));
    expect(brailleCells(numberBraille(12))).toEqual(wedgeCells(12));
    expect(brailleCells('\u2801 \u2800\u2803')).toEqual([[1], [], [], [1, 2]]);
  });

  it('offers no labels, then the three kinds, one at a time: none to start on a place or route map, braille wedges on one from a drawing', () => {
    expect(LABEL_STYLES.map((s) => s.name)).toEqual([
      'No labels',
      'Braille wedges',
      'Braille label tape',
      'Raised numbers and letters',
    ]);
    expect(DEFAULT_LABEL_STYLE).toBe('wedge');
    expect(startingLabels('place')).toBe('none');
    expect(startingLabels('route')).toBe('none');
    expect(startingLabels('drawing')).toBe('wedge');
    expect(startingLabels(null)).toBe('wedge');
  });
});

describe('the lead line, measured as the model builds it', () => {
  it("starts and holds the section's dials where the model does: a 0.8 mm top, 0.4 mm chamfers, a 0.8 mm skirt", () => {
    const scad = readFileSync(
      'public/examples/tactile-map/tactile_map.scad',
      'utf8'
    );
    const dial = (name) => {
      const m = new RegExp(
        '^' + name + ' = ([\\d.]+); // \\[([\\d.]+):[\\d.]+:([\\d.]+)\\]',
        'm'
      ).exec(scad);
      return { start: Number(m[1]), min: Number(m[2]), max: Number(m[3]) };
    };
    expect(dial('lead_top_mm')).toEqual({ ...LEAD.topMm });
    expect(dial('lead_chamfer_mm')).toEqual({ ...LEAD.chamferMm });
    expect(dial('lead_skirt_mm')).toEqual({ ...LEAD.skirtMm });
  });

  it('gives a 1.6 mm middle and a 3.2 mm foot to start, and holds each dial to its range', () => {
    expect(leadWidths()).toEqual({ middleMm: 1.6, footMm: 3.2 });
    expect(leadWidths({ topMm: 1.2 })).toEqual({ middleMm: 2, footMm: 3.6 });
    // 9 mm held to 2, 0 held to 0.2, a word read as the start.
    expect(leadWidths({ topMm: 9, chamferMm: 0, skirtMm: 'x' })).toEqual({
      middleMm: 2.4,
      footMm: 4,
    });
  });
});

describe('on the thing', () => {
  it("stands a 22 x 13.3 wedge (a 6 mm foot) at a 60 x 40 building's centroid, 12 percent of it", () => {
    const { marks, pending } = labelPlan(twoBuildings(), {
      labels: 'wedge',
    });
    const wide = marks.find((m) => m.featureId === 'wide');
    expect(wide.number).toBe(10);
    expect(wide.where).toBe('thing');
    expect(wide.wedge.w).toBe(22);
    expect(wide.wedge.depth).toBeCloseTo(13.339, 3);
    const box = wide.box;
    expect((box.x0 + box.x1) / 2).toBeCloseTo(50, 2);
    expect((box.y0 + box.y1) / 2).toBeCloseTo(80, 2);
    expect((22 * wide.wedge.depth) / (60 * 40)).toBeLessThan(0.13);
    expect(pending.map((p) => p.f.id)).toContain('small');
  });

  it('stands a number on its building clear of a cut between plates when the middle would cross it', () => {
    const plan = emptyPlan(200, 150);
    plan.features.push(area('hall', 40, 30, 160, 120, 'Hall'));
    const seams = { x: [100], y: [] };
    const middle = labelPlan(plan, { labels: 'wedge' }).marks[0].box;
    expect(crossesSeam(middle, seams)).toBe(true);
    const { marks, pending } = labelPlan(plan, { labels: 'wedge', seams });
    expect(pending).toEqual([]);
    expect(marks[0].where).toBe('thing');
    expect(crossesSeam(marks[0].box, seams)).toBe(false);
    // Still on the building, 3 mm in from its walls.
    expect(marks[0].box.x0).toBeGreaterThanOrEqual(43);
    expect(marks[0].box.x1).toBeLessThanOrEqual(157);
    expect(marks[0].box.y0).toBeGreaterThanOrEqual(33);
    expect(marks[0].box.y1).toBeLessThanOrEqual(117);
  });

  it('leaves a number for the margin when every spot on its building crosses a cut', () => {
    const plan = emptyPlan(200, 150);
    plan.features.push(area('hall', 85, 30, 115, 120, 'Hall'));
    expect(labelPlan(plan, { labels: 'wedge' }).marks).toHaveLength(1);
    const { marks, pending } = labelPlan(plan, {
      labels: 'wedge',
      seams: { x: [100], y: [] },
    });
    expect(marks).toEqual([]);
    expect(pending.map((p) => p.f.id)).toEqual(['hall']);
  });

  describe('with wedges over lines and edges', () => {
    const walk = (id, points) => ({
      id,
      class: 'walkway',
      kind: 'line',
      points,
      on: true,
    });
    /** A kiosk 20 x 15 mm: a one-digit wedge, 15.5 x 13.3, fits only over its edges. */
    const kiosk = () => {
      const plan = emptyPlan(200, 150);
      plan.features.push(area('kiosk', 90, 60, 110, 75, 'Kiosk'));
      return plan;
    };
    /** A stop in a box of walkways: every spot beside it is over one. */
    const ringedStop = () => {
      const plan = emptyPlan(200, 150);
      plan.features.push(
        walk('w1', [
          [80, 60],
          [120, 60],
        ]),
        walk('w2', [
          [80, 90],
          [120, 90],
        ]),
        walk('w3', [
          [80, 60],
          [80, 90],
        ]),
        walk('w4', [
          [120, 60],
          [120, 90],
        ]),
        { ...pt('stop', [100, 75], 'Stop'), class: 'transit-stop' }
      );
      return plan;
    };

    it('offers the margin to start and the lines and edges as the other choice', () => {
      expect(WEDGE_PLACES.map((w) => w.key)).toEqual(['margin', 'over-lines']);
      expect(WEDGE_PLACES.map((w) => w.name)).toEqual([
        'Goes to the margin',
        'Stands over paths and edges',
      ]);
    });

    it("stands a building's wedge over its edge, its middle on the building, when the building cannot hold it", () => {
      expect(labelPlan(kiosk(), { labels: 'wedge' }).pending).toHaveLength(1);
      const { marks, pending, warnings } = labelPlan(kiosk(), {
        labels: 'wedge',
        wedgesOverLines: true,
      });
      expect(pending).toEqual([]);
      expect(marks[0].where).toBe('thing');
      const midX = (marks[0].box.x0 + marks[0].box.x1) / 2;
      const midY = (marks[0].box.y0 + marks[0].box.y1) / 2;
      expect(midX).toBeGreaterThan(90);
      expect(midX).toBeLessThan(110);
      expect(midY).toBeGreaterThan(60);
      expect(midY).toBeLessThan(75);
      expect(warnings).toEqual([]);
    });

    it("stands a point's wedge beside its symbol over a walkway, and warns that the walkway is under it", () => {
      expect(labelPlan(ringedStop(), { labels: 'wedge' }).pending).toHaveLength(
        1
      );
      const { marks, pending, warnings } = labelPlan(ringedStop(), {
        labels: 'wedge',
        wedgesOverLines: true,
      });
      expect(pending).toEqual([]);
      expect(marks[0].where).toBe('thing');
      expect(warnings).toEqual([
        {
          code: 'number-over-line',
          featureId: 'stop',
          text: OVER_LINE_SENTENCE('Cafe: Stop', 1, ['Walkway']),
        },
      ]);
    });

    it('names the place, its number and every kind of line under the wedge', () => {
      expect(OVER_LINE_SENTENCE('Stop', 3, ['Walkway'])).toBe(
        'Stop, number 3, stands over a walkway. A finger following it meets the wedge there.'
      );
      expect(
        OVER_LINE_SENTENCE('Stop', 3, ['Walkway', 'Crossing', 'Walkway'])
      ).toBe(
        'Stop, number 3, stands over a walkway and a crossing. A finger following either meets the wedge there.'
      );
      expect(
        OVER_LINE_SENTENCE('Stop', 3, ['Walkway', 'Crossing', 'Curb or edge'])
      ).toBe(
        'Stop, number 3, stands over a walkway, a crossing and a curb or edge. A finger following any of them meets the wedge there.'
      );
      expect(OVER_LINE_SENTENCE('Stop', 3, ['Edge'])).toBe(
        'Stop, number 3, stands over an edge. A finger following it meets the wedge there.'
      );
    });

    it('still keeps 3 mm from a symbol: a kiosk with an entrance in its middle sends its number to the margin', () => {
      const plan = kiosk();
      plan.features.push({ ...pt('door', [100, 67.5]), class: 'entrance' });
      const { marks, pending } = labelPlan(plan, {
        labels: 'wedge',
        wedgesOverLines: true,
      });
      expect(marks.filter((m) => m.featureId === 'kiosk')).toEqual([]);
      expect(pending.map((p) => p.f.id)).toContain('kiosk');
    });

    it('never crosses a cut between plates', () => {
      const seams = { x: [100], y: [] };
      const { marks, pending } = labelPlan(kiosk(), {
        labels: 'wedge',
        wedgesOverLines: true,
        seams,
      });
      for (const m of marks) expect(crossesSeam(m.box, seams)).toBe(false);
      expect(marks.length + pending.length).toBe(1);
    });

    it('leaves label tape and raised numbers to the usual rules', () => {
      for (const labels of ['tape', 'raised']) {
        const usual = labelPlan(ringedStop(), { labels });
        const asked = labelPlan(ringedStop(), {
          labels,
          wedgesOverLines: true,
        });
        expect(asked.marks).toEqual(usual.marks);
        expect(asked.warnings).toEqual([]);
      }
    });
  });

  it('gives a place on tape a channel for its braille number, #1, and never its name, which is in the key', () => {
    const plan = emptyPlan(200, 150);
    plan.features.push(area('hall', 40, 30, 160, 120, 'Hall'));
    const { marks, labels, plan: out } = labelPlan(plan, { labels: 'tape' });
    const mark = marks.find((m) => m.featureId === 'hall');
    const channel = out.features.find((f) => f.id === 'label-hall');
    expect(mark.channel.length).toBeCloseTo(20.4, 6);
    expect(channel.length).toBeCloseTo(20.4, 6);
    expect(channel.at).toEqual([mark.channel.x, mark.channel.y]);
    expect(labels).toHaveLength(1);
    expect(labels[0]).toMatchObject({
      featureId: 'hall',
      number: 1,
      text: '#1',
      cells: 2,
      braille: numberBraille(1),
    });
    expect(out.features.filter((f) => f.kind === 'channel')).toHaveLength(1);
  });

  it('stands a numeral on the level of the building it is in', () => {
    const plan = emptyPlan(200, 150);
    plan.features.push(area('hall', 40, 30, 160, 120, 'Hall'));
    const { marks } = labelPlan(plan, { labels: 'raised' });
    expect(marks[0].numeral.capMm).toBe(10);
    expect(marks[0].numeral.standsOn).toBeGreaterThan(0);
  });

  it('puts no tape on the map with wedges or raised numbers, and numbers nothing without the switch', () => {
    const plan = emptyPlan(200, 150);
    plan.features.push(area('hall', 40, 30, 160, 120, 'Hall'));
    const wedge = labelPlan(plan, { labels: 'wedge' });
    expect(wedge.labels).toEqual([]);
    expect(wedge.marks[0].wedge).not.toBeNull();
    const print = labelPlan(plan, { labels: 'raised' });
    expect(print.labels).toEqual([]);
    expect(print.marks[0].wedge).toBeNull();
    expect(print.marks[0].numeral).not.toBeNull();
    const none = labelPlan(plan);
    expect(none.marks).toEqual([]);
    expect(none.pending).toEqual([]);
    expect(none.labels).toHaveLength(1);
  });
});

describe('in the band', () => {
  const FACE = { x0: 0, y0: 0, x1: 200, y1: 150 };

  it('sends a 20 x 20 building (73 percent) to the nearest edge, its lead from the building to the wedge', () => {
    const plan = twoBuildings();
    const { pending } = labelPlan(plan, { labels: 'wedge' });
    const small = pending.filter((p) => p.f.id === 'small');
    expect(small[0].number).toBe(11);
    expect((22 * 13.339) / (20 * 20)).toBeGreaterThan(0.5);
    const band = bandPlan({ pending: small, face: FACE, style: 'wedge' });
    expect(band.keyOnly).toEqual([]);
    const [mark] = band.marks;
    expect(mark.where).toBe('bottom');
    // From the middle of the building's bottom edge, straight down to the
    // wedge's back, 3 mm below the face, run 0.5 mm into it.
    expect(mark.lead[0]).toEqual([100, 140]);
    expect(mark.lead[1][0]).toBeCloseTo(100, 6);
    expect(mark.box.y0).toBeCloseTo(153, 6);
    expect(mark.lead[1][1]).toBeCloseTo(153.5, 6);
    // 3 mm, the wedge's depth, 9.525 mm to the sheet's edge, in whole mm.
    expect(band.sides.bottom).toBe(26);
    expect(band.rings.length).toBeGreaterThan(0);
    // The lead comes down onto the building's level (an area's, 1), and the
    // paper draws it at its middle's width.
    expect(mark.leadOn).toBe(1);
    const xs = band.rings.flat().map((p) => p.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(1.6, 6);
  });

  it("keeps a lead's foot off a number on another thing: the 3.2 mm foot goes round one 1.2 mm beside its line, a 2 mm foot passes it", () => {
    const plan = twoBuildings();
    const { pending } = labelPlan(plan, { labels: 'wedge' });
    const small = pending.filter((p) => p.f.id === 'small');
    // Beside the lead's line from (100, 140) down to the bottom band.
    const beside = {
      featureId: 'other',
      box: { x0: 101.2, y0: 141, x1: 120, y1: 149 },
    };
    const start = bandPlan({
      pending: small,
      face: FACE,
      style: 'wedge',
      marks: [beside],
    });
    expect(start.marks[0].where).toBe('left');
    const narrow = bandPlan({
      pending: small,
      face: FACE,
      style: 'wedge',
      marks: [beside],
      lead: { topMm: 0.8, chamferMm: 0.2, skirtMm: 0.4 },
    });
    expect(narrow.marks[0].where).toBe('bottom');
  });

  it('keeps the last order that fits when swapping two numbers of different widths would put one on a seam', () => {
    // Four things above the bottom edge, numbered with one to three digits,
    // and four seams across the bottom band: uncrossing two leads once gave
    // an order that does not fit between the seams, and laying it out threw.
    const things = [
      [103, 125.5, 109.5, 132, 41],
      [25, 145, 27, 147, 113],
      [109, 98, 112, 101, 3],
      [158, 130, 159, 131.5, 90],
    ].map(([x0, y0, x1, y1, number], i) => ({
      f: area(`t${i}`, x0, y0, x1, y1, `T${i}`),
      number,
      name: `T${i}`,
    }));
    const seams = { x: [150.5, 106.5, 175.5, 84] };
    const band = bandPlan({
      pending: things,
      face: FACE,
      style: 'raised',
      seams,
    });
    expect(band.marks.length + band.keyOnly.length).toBe(4);
    const bottom = band.marks.filter((m) => m.where === 'bottom');
    expect(bottom.length).toBeGreaterThan(1);
    for (const m of bottom) expect(crossesSeam(m.box, seams)).toBe(false);
  });

  it('gives three things on one edge slots in their order, and no two leads cross', () => {
    const things = [48, 50, 52].map((x, i) => ({
      f: area(`t${i}`, x - 1, 140, x + 1, 142, 'T'),
      number: i + 1,
      name: `T${i}`,
    }));
    const band = bandPlan({ pending: things, face: FACE, style: 'raised' });
    expect(band.marks.every((m) => m.where === 'bottom')).toBe(true);
    const xs = band.marks.map((m) => m.box.x0);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    for (let i = 1; i < band.marks.length; i += 1) {
      expect(band.marks[i].box.x0 - band.marks[i - 1].box.x1).toBeGreaterThan(
        2.999
      );
    }
    for (let i = 0; i < band.leads.length; i += 1) {
      for (let j = i + 1; j < band.leads.length; j += 1) {
        const [a, b] = band.leads[i];
        const [c, d] = band.leads[j];
        expect(segmentsCross(a, b, c, d)).toBe(false);
      }
    }
  });

  it('changes the order along an edge until no two leads cross, when packing pushes a far thing past a near one', () => {
    // Three near the left edge and one far from it: in the order of their
    // places the far one's lead would cross the last near one's.
    const near = (id, y, number) => ({
      f: area(id, 9, y - 1, 11, y + 1, 'T'),
      number,
      name: id,
    });
    const band = bandPlan({
      pending: [
        near('s1', 60, 1),
        near('s2', 61, 2),
        { f: area('far', 99, 61, 101, 63, 'T'), number: 3, name: 'far' },
        near('q', 64, 4),
      ],
      face: { x0: 0, y0: 0, x1: 400, y1: 300 },
      style: 'raised',
    });
    expect(band.marks.every((m) => m.where === 'left')).toBe(true);
    for (let i = 0; i < band.leads.length; i += 1) {
      for (let j = i + 1; j < band.leads.length; j += 1) {
        const [a, b] = band.leads[i];
        const [c, d] = band.leads[j];
        expect(segmentsCross(a, b, c, d), `leads ${i} and ${j}`).toBe(false);
      }
    }
  });

  it('sends a number to the next edge when its lead would run over a number on a thing', () => {
    const onThing = {
      featureId: 'other',
      number: 1,
      box: { x0: 90, y0: 136, x1: 110, y1: 146 },
    };
    const band = bandPlan({
      pending: [{ f: area('t', 98, 128, 102, 132, 'T'), number: 2, name: 'T' }],
      face: FACE,
      style: 'wedge',
      marks: [onThing],
    });
    const [mark] = band.marks;
    expect(mark.where).not.toBe('bottom');
    const [a, b] = mark.lead;
    const box = onThing.box;
    const corners = [
      [box.x0, box.y0],
      [box.x1, box.y0],
      [box.x1, box.y1],
      [box.x0, box.y1],
    ];
    corners.forEach((c, i) => {
      expect(segmentsCross(a, b, c, corners[(i + 1) % 4])).toBe(false);
    });
  });

  it("judges a lead where its number can stand, below the cue's clearance, not at its ideal place", () => {
    const onThing = {
      featureId: 'other',
      number: 1,
      box: { x0: 170, y0: 40, x1: 180, y1: 55 },
    };
    const band = bandPlan({
      pending: [{ f: area('t', 149, 9, 151, 11, 'T'), number: 2, name: 'T' }],
      face: FACE,
      style: 'wedge',
      zones: [{ x0: 170, y0: -40, x1: 230, y1: 80 }],
      marks: [onThing],
    });
    const [mark] = band.marks;
    expect(mark.where).not.toBe('right');
    const [a, b] = mark.lead;
    const box = onThing.box;
    const corners = [
      [box.x0, box.y0],
      [box.x1, box.y0],
      [box.x1, box.y1],
      [box.x0, box.y1],
    ];
    corners.forEach((c, i) => {
      expect(segmentsCross(a, b, c, corners[(i + 1) % 4])).toBe(false);
    });
  });

  it('stops a lead 3 mm short of a channel on tape', () => {
    const band = bandPlan({
      pending: [{ f: area('t', 99, 140, 101, 142, 'T'), number: 7, name: 'T' }],
      face: FACE,
      style: 'tape',
    });
    const [mark] = band.marks;
    expect(mark.channel.length).toBeCloseTo(20.4, 6);
    const top = mark.channel.y - mark.channel.across / 2;
    expect(top - mark.lead[1][1]).toBeCloseTo(3, 6);
  });

  it('stops a lead 3 mm short of a numeral', () => {
    const band = bandPlan({
      pending: [{ f: area('t', 99, 140, 101, 142, 'T'), number: 7, name: 'T' }],
      face: FACE,
      style: 'raised',
    });
    const [mark] = band.marks;
    expect(mark.numeral.capMm).toBe(16);
    expect(mark.box.y0 - mark.lead[1][1]).toBeCloseTo(3, 1);
  });

  it('puts a number with no room on any edge in the key, and says so', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      f: area(`t${i}`, 99, 74, 101, 76, 'T'),
      number: i + 1,
      name: `Thing ${i + 1}`,
    }));
    const band = bandPlan({
      pending: many,
      face: { x0: 0, y0: 0, x1: 100, y1: 75 },
      style: 'raised',
    });
    expect(band.keyOnly.length).toBeGreaterThan(0);
    expect(band.marks.length + band.keyOnly.length).toBe(40);
    const first = band.keyOnly[0];
    expect(KEY_ONLY_SENTENCE(first.name, first.number)).toBe(
      `No room on the map or in its margin for ${first.name}'s number ${first.number}; it is in the key.`
    );
  });

  it('starts a side band below what the north cue keeps clear', () => {
    const band = bandPlan({
      pending: [{ f: area('t', 196, 2, 198, 4, 'T'), number: 1, name: 'T' }],
      face: FACE,
      style: 'wedge',
      zones: [{ x0: 170, y0: -40, x1: 230, y1: 40 }],
    });
    const [mark] = band.marks;
    expect(mark.where).toBe('right');
    expect(mark.box.y0).toBeGreaterThanOrEqual(40);
  });

  it('keeps every number off the seams between plates', () => {
    expect(
      packAlong([{ ideal: 50, size: 10 }], 0, 100, { blocked: [50] })
    ).toEqual([51]);
    expect(
      packAlong([{ ideal: 95, size: 10 }], 0, 100, { blocked: [92] })
    ).toEqual([81]);
    // Slid back before a seam, its start plus its size can land a rounding
    // step past the seam's gap: still clear, and the slide ends.
    expect(
      packAlong([{ ideal: 120, size: 31.65 }], 0, 140, { blocked: [122.289] })
    ).toEqual([89.639]);
    const things = [60, 100, 140].map((x, i) => ({
      f: area(`t${i}`, x - 1, 140, x + 1, 142, 'T'),
      number: i + 1,
      name: `T${i}`,
    }));
    const seams = { x: [100], y: [] };
    const band = bandPlan({
      pending: things,
      face: FACE,
      style: 'raised',
      seams,
    });
    expect(band.marks).toHaveLength(3);
    for (const m of band.marks) expect(crossesSeam(m.box, seams)).toBe(false);
    expect(crossesSeam({ x0: 90, y0: 0, x1: 110, y1: 10 }, seams)).toBe(true);
    expect(crossesSeam({ x0: 101, y0: 0, x1: 110, y1: 10 }, seams)).toBe(false);
  });

  it('packs along an edge and refuses what does not fit', () => {
    expect(
      packAlong(
        [
          { ideal: 10, size: 10 },
          { ideal: 10, size: 10 },
        ],
        0,
        100
      )
    ).toEqual([5, 18]);
    expect(packAlong([{ ideal: 95, size: 10 }], 0, 100)).toEqual([90]);
    expect(
      packAlong(
        [
          { ideal: 5, size: 60 },
          { ideal: 5, size: 60 },
        ],
        0,
        100
      )
    ).toBeNull();
  });

  it("leaves a lead from a side facing the edge at that side's middle", () => {
    const ring = [
      [10, 10],
      [30, 10],
      [30, 20],
      [10, 20],
    ];
    expect(anchorToward(ring, 'bottom')).toEqual([20, 20]);
    expect(anchorToward(ring, 'left')).toEqual([10, 15]);
    expect(anchorToward(ring, 'right')).toEqual([30, 15]);
  });

  it("leaves a symbol's lead from the symbol's own outline, not the square around it", () => {
    // A triangle pointing up in a 10 mm square: its left side runs from the
    // base's corner to the apex, so the square's side misses it.
    const triangle = [
      [
        { x: 25, y: 80 },
        { x: 30, y: 70 },
        { x: 35, y: 80 },
      ],
    ];
    expect(anchorOnShape(triangle, 'left')).toEqual([25, 80]);
    expect(anchorOnShape(triangle, 'bottom')).toEqual([30, 80]);
    // Two pieces: the outermost wins, then the one nearer the middle.
    const two = [
      [
        [0, 0],
        [4, 0],
        [4, 4],
        [0, 4],
      ],
      [
        [6, 0],
        [10, 0],
        [10, 6],
        [6, 6],
      ],
    ];
    expect(anchorOnShape(two, 'bottom')).toEqual([8, 6]);
    expect(anchorOnShape(two, 'left')).toEqual([0, 2]);
    expect(anchorOnShape([], 'left')).toBeNull();
  });

  it('starts every symbol in the library on its own outline, toward every edge', () => {
    const KEYS = [
      'stairs',
      'elevator-up',
      'elevator-down',
      'entrance',
      'crossing',
      'landmark',
      'furniture',
      'curb-ramp',
      'raised-curb',
      'transit-stop',
      'chevron-uphill',
    ];
    const offOutline = (p, rings) => {
      let best = Infinity;
      for (const r of rings) {
        for (let i = 0; i < r.length; i += 1) {
          const a = r[i];
          const b = r[(i + 1) % r.length];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const l2 = dx * dx + dy * dy;
          const t = l2
            ? Math.max(
                0,
                Math.min(1, ((p[0] - a.x) * dx + (p[1] - a.y) * dy) / l2)
              )
            : 0;
          best = Math.min(
            best,
            Math.hypot(p[0] - (a.x + t * dx), p[1] - (a.y + t * dy))
          );
        }
      }
      return best;
    };
    for (const symbol of KEYS) {
      const rings = pointRings({
        kind: 'point',
        at: [100, 100],
        symbol,
        size: 10,
      });
      for (const side of ['bottom', 'left', 'right']) {
        const at = anchorOnShape(rings, side);
        expect(offOutline(at, rings), `${symbol} ${side}`).toBeLessThan(1e-6);
      }
    }
  });

  it("runs a symbol's lead from its shape when the band is given the shapes: the stairs' foot, 3 mm above its square's", () => {
    const f = {
      id: 'stairs',
      kind: 'point',
      class: 'landmark',
      symbol: 'stairs',
      at: [100, 140],
      size: 10,
      on: true,
      name: 'Stairs',
    };
    const face = { x0: 0, y0: 0, x1: 200, y1: 150 };
    const pending = [{ f, number: 1, name: 'Stairs' }];
    const square = bandPlan({ pending, face, style: 'wedge' });
    expect(square.marks[0].where).toBe('bottom');
    expect(square.marks[0].lead[0]).toEqual([100, 145]);
    const shaped = bandPlan({
      pending,
      face,
      style: 'wedge',
      shapeOf: (g) => pointRings(g),
    });
    const [x, y] = shaped.marks[0].lead[0];
    expect(y).toBeLessThan(145 - 2.9);
    const rings = pointRings(f);
    const low = Math.max(...rings.flat().map((p) => p.y));
    expect(y).toBeCloseTo(low, 3);
    expect(Math.abs(x - 100)).toBeLessThan(5);
  });
});

describe('the sheet and the model rows', () => {
  it("keeps the band's edge clearance the sheet's", () => {
    expect(BAND_EDGE_MM).toBe(SHEET_CLEARANCE_MM);
  });

  it('widens a side for the numbers in its band, never under the margin', () => {
    const sheet = sheetOf({
      face: { w: 200, h: 150 },
      marginMm: 10,
      placement: 'none',
      bandsMm: { bottom: 23, left: 4 },
    });
    expect(sheet.band).toEqual({ left: 10, right: 10, top: 10, bottom: 23 });
    expect(sheet.w).toBe(220);
    expect(sheet.h).toBe(183);
    expect(sheet.faceAt).toEqual([10, 10]);
  });

  it("writes a wedge row on every plate it reaches, the front foot's middle y up in tenths", () => {
    const marks = [
      { number: 4, wedge: { x: 100, y: 50, w: 15.5, depth: 10 }, box: {} },
    ];
    expect(wedgeRows(marks, { x: 0, y: 0, w: 200, h: 100 })).toBe('1000:500:4');
    // Across a seam at x = 95: both plates carry it, each in its own frame.
    expect(wedgeRows(marks, { x: 0, y: 0, w: 95, h: 100 })).toBe('1000:500:4');
    expect(wedgeRows(marks, { x: 95, y: 0, w: 95, h: 100 })).toBe('50:500:4');
    expect(wedgeRows(marks, { x: 0, y: 60, w: 200, h: 100 })).toBe('');
  });

  it("writes a lead row on every plate it reaches: the thing's end, its level, the number's end, y up in tenths, and 1 into a wedge", () => {
    const marks = [
      {
        number: 4,
        wedge: { x: 100, y: 70, w: 15.5, depth: 10 },
        box: {},
        lead: [
          [100, 40],
          [100, 60.5],
        ],
        leadOn: 1,
      },
      {
        number: 5,
        numeral: { x: 30, y: 90, capMm: 16 },
        box: {},
        lead: [
          [30, 20],
          [30, 70],
        ],
      },
      { number: 6, wedge: { x: 160, y: 90, w: 15.5, depth: 10 }, box: {} },
    ];
    expect(leadRows(marks, { x: 0, y: 0, w: 200, h: 100 })).toBe(
      '1000:600:1:1000:395:1|300:800:0:300:300:0'
    );
    // Across a seam at x = 95: the lead at x = 100 reaches both plates (its
    // foot and its slopes run past its line), each in its own frame.
    expect(leadRows(marks, { x: 0, y: 0, w: 95, h: 100 })).toBe(
      '1000:600:1:1000:395:1|300:800:0:300:300:0'
    );
    expect(leadRows(marks, { x: 95, y: 0, w: 95, h: 100 })).toBe(
      '50:600:1:50:395:1'
    );
    expect(leadRows(marks, { x: 0, y: 200, w: 200, h: 100 })).toBe('');
  });

  it('writes a numeral as a centered row on the level under it', () => {
    const rows = numeralRows(
      [{ number: 12, numeral: { x: 40, y: 90, capMm: 10, standsOn: 3 } }],
      100,
      (level) => level * 0.6
    );
    expect(rows).toEqual([{ x: 40, y: 10, h: 10, z: 1.8, text: '#12' }]);
  });
});

describe('at 3600 Ferry Pl NE, Every building', () => {
  const FERRY = { lat: 47.6481285, lon: -122.3086726 };
  const tiles = (x) =>
    readFileSync(`tests/fixtures/tactile-map/sourdough-15-${x}-11438.mvt`);
  const TILE = { 5250: tiles(5250), 5251: tiles(5251) };
  const fetch = async (url) => {
    const x = Object.keys(TILE).find(
      (k) =>
        url ===
        TILE_URL.replace('{z}', 15).replace('{x}', k).replace('{y}', 11438)
    );
    const bytes = x ? TILE[x] : new Uint8Array(0);
    return {
      ok: true,
      status: x ? 200 : 204,
      arrayBuffer: async () =>
        bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength
        ),
    };
  };
  const SIZE = { w: 480, h: 360 };

  it('gives every numbered thing one place: on it, in the band, or in the key', async () => {
    const choice = scaleChoice('block');
    const scale = { ratio: choice.ratio, rules: choice.rules };
    const { elements } = await pullTiles({
      box: groundBox(FERRY, choice.ratio, SIZE),
      fetch,
    });
    const { plan } = draftPlan({
      elements,
      center: FERRY,
      scale,
      landmarks: ['entrance', 'transit-stop'],
      size: SIZE,
      place: {
        name: 'Center on Human Development and Disability South, 3600, Ferry Place Northeast, Seattle',
        query: '3600 Ferry Pl NE',
      },
    });
    // Every building, with all the points, so the band has numbers to place.
    const applied = applyDetail(plan.features, {
      switches: { ...switchesFor('place', 'buildings'), landmarks: 'all' },
      scale,
      mmPerM: plan.meta.geo.mmPerM,
    });
    const p = { ...plan, features: applied.features };
    for (const style of ['wedge', 'tape', 'raised']) {
      const labeled = labelPlan(p, { labels: style });
      const band = bandPlan({
        pending: labeled.pending,
        face: { x0: 0, y0: 0, x1: SIZE.w, y1: SIZE.h },
        style,
      });
      const numbered = labeled.key.numbers.length;
      expect(numbered).toBeGreaterThan(20);
      expect(
        labeled.marks.length + band.marks.length + band.keyOnly.length
      ).toBe(numbered);
      const ids = new Set([
        ...labeled.marks.map((m) => m.featureId),
        ...band.marks.map((m) => m.featureId),
        ...band.keyOnly.map((k) => k.featureId),
      ]);
      expect(ids.size).toBe(numbered);
      expect(labeled.marks.length).toBeGreaterThan(0);
    }
  });
});
