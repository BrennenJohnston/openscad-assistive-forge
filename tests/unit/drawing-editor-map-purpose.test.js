/**
 * The drawing editor's map purpose: every shape of a drawing gets a class
 * from the map's class table, in a menu on its row, so a hand-drawn line
 * map becomes a plan.
 *
 * What is pinned: the Class column stands where the role switches stood;
 * the class travels with the shape's ORIGINAL index, so a deleted row
 * never shifts a neighbor's class; a class change is a command Undo takes
 * back and names; Apply hands the host every surviving shape with its
 * class and its rings; the relief purpose is untouched.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../src/js/focus-trap.js', async (importOriginal) => ({
  ...(await importOriginal()),
  createDocumentFocusTrap: vi.fn(() => ({
    activate: vi.fn(),
    deactivate: vi.fn(),
    isActive: vi.fn(() => false),
  })),
}));
vi.mock('../../src/js/announcer.js', () => ({
  announce: vi.fn(),
  POLITENESS: { POLITE: 'polite', ASSERTIVE: 'assertive' },
}));
vi.mock('../../src/js/feature-flags.js', () => ({
  isEnabled: vi.fn(() => false),
}));

import { isEnabled } from '../../src/js/feature-flags.js';
import { createDrawingEditor } from '../../src/js/drawing-editor/surface.js';
import { clientToViewBox } from '../../src/js/drawing-editor/canvas.js';
import { EDITOR_STRINGS as S } from '../../src/js/drawing-editor/strings.js';
import { analyzeSvg } from '../../src/js/svg-preparer.js';
import {
  MAP_CLASSES,
  MAP_CLASS_KEYS,
} from '../../src/js/tactile-map/map-classes.js';

// The Class menu's order, written out: Off first, then the floor level,
// the symbol level and the top level, A to Z by name within each.
const CHOOSING_ORDER = [
  'ignore',
  'area',
  'curb',
  'fare-zone',
  'platform-edge',
  'shoreline',
  'track',
  'walkway',
  'area-symbol',
  'crossing',
  'curb-ramp',
  'destination',
  'elevator-down',
  'elevator-up',
  'entrance',
  'escalator',
  'landmark',
  'raised-curb',
  'route',
  'stairs',
  'steep',
  'furniture',
  'text',
  'ticket-machine',
  'traffic-island',
  'transit-stop',
  'turnstile',
  'you-are-here',
  'area-top',
  'wall',
];

/** Three circles in a row: enough rows to delete one and keep the rest. */
const THREE =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">' +
  '<circle cx="50" cy="50" r="10" fill="black"/>' +
  '<circle cx="90" cy="50" r="10" fill="black"/>' +
  '<circle cx="130" cy="50" r="10" fill="black"/>' +
  '</svg>';

/**
 * A box drawn as an outline with a dot inside it, the way a drawing program
 * writes one: the box's two rings and the dot in one path. The list has the
 * box, the opening in it and the dot.
 */
const BOX =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
  '<path fill="black" fill-rule="evenodd" d="M10 10H90V90H10Z M20 20V80H80V20Z M45 45H55V55H45Z"/>' +
  '</svg>';

let surface;
let announce;
let editor;
let onApply;

const rows = () => [...surface.querySelectorAll('.svg-prep-object')];
const selectOf = (i) => rows()[i].querySelector('.drawing-editor-class-select');
const choose = (i, value) => {
  const select = selectOf(i);
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
};
const status = () =>
  surface.querySelector('.drawing-editor-status').textContent;
const applyButton = () => surface.querySelector('.drawing-editor-apply');

function openMap(extra = {}) {
  onApply = vi.fn();
  editor.open(THREE, analyzeSvg(THREE), {
    purpose: 'map',
    onApply,
    onKeepOriginal: vi.fn(),
    ...extra,
  });
}

beforeEach(() => {
  surface = document.createElement('div');
  surface.id = 'drawingEditorSurface';
  surface.hidden = true;
  document.body.appendChild(surface);
  announce = vi.fn();
  editor = createDrawingEditor({ surfaceEl: surface, announce });
  vi.clearAllMocks();
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the class table', () => {
  it('lists the twenty-nine classes and Ignore last, each with a kind, a name and a source', () => {
    expect(MAP_CLASS_KEYS).toEqual([
      'wall',
      'curb',
      'walkway',
      'route',
      'crossing',
      'shoreline',
      'fare-zone',
      'platform-edge',
      'track',
      'steep',
      'traffic-island',
      'area',
      'area-symbol',
      'area-top',
      'turnstile',
      'stairs',
      'escalator',
      'elevator-up',
      'elevator-down',
      'ticket-machine',
      'entrance',
      'furniture',
      'landmark',
      'destination',
      'you-are-here',
      'transit-stop',
      'curb-ramp',
      'raised-curb',
      'text',
      'ignore',
    ]);
    for (const row of MAP_CLASSES) {
      expect(row.name).toBeTruthy();
      expect(['line', 'area', 'point', 'ignore']).toContain(row.kind);
      expect(row.source).toBeTruthy();
      if (row.kind === 'line') {
        expect(row.widthMm).toBeGreaterThan(0);
        expect([
          'solid',
          'dotted',
          'dashed',
          'double',
          'ticks',
          'chevrons',
          'bars',
          'beads',
        ]).toContain(row.style);
      }
      if (row.kind === 'point') expect(row.symbolKey).toBeTruthy();
    }
    expect(MAP_CLASSES.map((c) => c.name)).toEqual([
      'Wall',
      'Curb or edge',
      'Walkway',
      'Route',
      'Crossing',
      'Shoreline side',
      'Paid fare zone',
      'Platform edge',
      'Track',
      'Steep sidewalk',
      'Traffic island',
      'Area',
      'Shape as drawn',
      'Shape as drawn',
      'Turnstile',
      'Stairs',
      'Escalator',
      'Elevator up',
      'Elevator down',
      'Ticket machine',
      'Entrance',
      'Street furniture',
      'Landmark',
      'Destination',
      'You are here',
      'Transit stop',
      'Curb ramp',
      'Raised curb',
      'Text',
      'Ignore',
    ]);
    // The station classes, as my SeaTac key draws them: the lines on the
    // floor, their bars and blocks on the symbol level, the points on the
    // symbol level, none read from OpenStreetMap.
    const row = (key) => MAP_CLASSES.find((c) => c.key === key);
    expect(row('shoreline')).toMatchObject({
      kind: 'line',
      level: 1,
      widthMm: 1.5,
      style: 'dashed',
      dashMm: 3,
      dashGapMm: 3,
    });
    expect(row('fare-zone')).toMatchObject({
      kind: 'line',
      level: 1,
      widthMm: 5.04,
      style: 'bars',
    });
    expect(row('platform-edge')).toMatchObject({
      kind: 'line',
      level: 1,
      widthMm: 2.4,
      style: 'beads',
    });
    for (const key of ['turnstile', 'escalator', 'ticket-machine']) {
      expect(row(key)).toMatchObject({
        kind: 'point',
        level: 2,
        symbolKey: key,
      });
    }
    for (const key of [
      'shoreline',
      'fare-zone',
      'platform-edge',
      'turnstile',
      'escalator',
      'ticket-machine',
    ]) {
      expect(row(key).osm, key).toBeUndefined();
    }
    // Drawn words are areas one symbol step above the floor they sit on:
    // the title's own raise with the defaults, the symbol level.
    const text = MAP_CLASSES.find((c) => c.key === 'text');
    expect(text.kind).toBe('area');
    expect(text.level).toBe(2);
  });
});

describe('the map purpose', () => {
  it('shows a Class menu on every row, headed Class, with no role switches, Ignore first then level by level, and starts at Ignore', () => {
    openMap();
    expect(surface.querySelector('.drawing-editor').dataset.purpose).toBe(
      'map'
    );
    expect(
      surface.querySelector('.drawing-editor-class-heading').textContent
    ).toBe(S.colClass);
    expect(surface.querySelector('.drawing-editor-class-heading').hidden).toBe(
      false
    );
    expect(rows()).toHaveLength(3);
    for (const row of rows()) {
      expect(row.querySelector('.svg-prep-role-group').hidden).toBe(true);
      const select = row.querySelector('.drawing-editor-class-select');
      expect(select).not.toBeNull();
      expect([...select.options].map((o) => o.value)).toEqual(CHOOSING_ORDER);
      expect(select.options[0].textContent).toBe('Ignore');
      expect(select.value).toBe('ignore');
    }
    expect(selectOf(0).getAttribute('aria-label')).toBe(
      S.classFor('Circle 1')
    );
    // The stencil's furniture stays away, and the workspace's Apply (the
    // flatten) gives way to the map's own.
    expect(
      surface.querySelector('details[data-section="colours"]').hidden
    ).toBe(true);
    expect(surface.querySelector('.drawing-editor-regions').hidden).toBe(true);
    expect(surface.querySelector('.drawing-editor-shapes').hidden).toBe(false);
    expect(applyButton().hidden).toBe(false);
    expect(applyButton().textContent).toBe(S.applyClasses);
    expect(
      surface.querySelector('.svg-prep-footer [data-action="apply"]').hidden
    ).toBe(true);
    expect(editor.getMapClasses()).toEqual({});
  });

  // The picture: the region canvas, one region per shape, the relief panes
  // and tools away (the owner found the map purpose showing the relief
  // purpose's empty result pane).
  const regionPaths = () => [
    ...surface.querySelectorAll(
      '.drawing-editor-canvas-svg [data-layer="regions"] path'
    ),
  ];
  // A shape's region by its key: the canvas stacks the regions by level, so
  // their order on the page is not the drawing's.
  const regionAt = (i) =>
    surface.querySelector(
      `.drawing-editor-canvas-svg [data-layer="regions"] [data-region="${i}"]`
    );

  it('shows the drawing on the region canvas, one region per shape in order, with the relief panes and bulk tools hidden and the zoom buttons shown', async () => {
    openMap();
    const canvas = surface.querySelector('.drawing-editor-canvas');
    expect(canvas.hidden).toBe(false);
    expect(surface.querySelector('.svg-prep-previews').hidden).toBe(true);
    expect(surface.querySelector('.svg-prep-bulk-bar').hidden).toBe(true);
    expect(surface.querySelector('.drawing-editor-zoom').hidden).toBe(false);
    await vi.waitFor(() => expect(regionPaths()).toHaveLength(3));
    expect(regionPaths().map((p) => p.dataset.region)).toEqual(['0', '1', '2']);
    const svg = surface.querySelector('.drawing-editor-canvas-svg');
    expect(
      document.getElementById(svg.getAttribute('aria-labelledby')).textContent
    ).toBe(S.mapCanvasLabel);
    expect(
      document.getElementById(svg.getAttribute('aria-describedby')).textContent
    ).toBe(S.mapCanvasHelp);
  });

  it('tints a classed shape, names shapes under the arrow keys, and Enter on a shape chooses its row', async () => {
    openMap();
    await vi.waitFor(() => expect(regionPaths()).toHaveLength(3));
    choose(0, 'wall');
    expect(regionAt(0).style.getPropertyValue('--region-fill')).not.toBe('');
    // A shape with no class yet is hatched, there and not on the map.
    expect(regionAt(1).dataset.look).toBe('off-area');
    const svg = surface.querySelector('.drawing-editor-canvas-svg');
    svg.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Home', bubbles: true })
    );
    expect(status()).toBe(S.mapHighlighting('Circle 1', 'Wall'));
    svg.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
    );
    expect(status()).toBe(S.mapHighlightingUnclassed('Circle 2'));
    svg.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    );
    expect(document.activeElement).toBe(rows()[1]);
    expect(rows()[1].classList.contains('svg-prep-object--selected')).toBe(
      true
    );
  });

  it("paints each class by its level in the charm customizer's layer colors, a line class as a line, a shape with no class hatched, and names the looks in a legend", async () => {
    openMap();
    await vi.waitFor(() => expect(regionPaths()).toHaveLength(3));
    choose(0, 'wall');
    choose(1, 'area');
    const [a, b, c] = [0, 1, 2].map(regionAt);
    expect(a.dataset.look).toBe('level-3-line');
    expect(a.style.getPropertyValue('--region-fill')).toBe(
      'var(--drawing-editor-level-3)'
    );
    expect(b.dataset.look).toBe('level-1-area');
    expect(b.style.getPropertyValue('--region-fill')).toBe(
      'var(--drawing-editor-level-1)'
    );
    expect(c.dataset.look).toBe('off-area');
    choose(1, 'landmark');
    expect(b.dataset.look).toBe('level-2-area');
    expect(b.style.getPropertyValue('--region-fill')).toBe(
      'var(--drawing-editor-level-2)'
    );
    // Off on a row is the hatch again.
    choose(1, 'ignore');
    expect(b.dataset.look).toBe('off-area');

    const legend = surface.querySelector('.drawing-editor-map-legend');
    expect(legend.hidden).toBe(false);
    expect(legend.getAttribute('aria-label')).toBe(S.mapLegendLabel);
    expect(
      [...legend.querySelectorAll('li:not([hidden])')].map((li) => [
        li.dataset.kind,
        li.textContent,
      ])
    ).toEqual([
      ['level-1', S.mapLegendFloor],
      ['level-2', S.mapLegendSymbol],
      ['level-3', S.mapLegendTop],
      ['off', S.mapLegendOff],
      // Always there, so the picture never moves when a shape is chosen.
      ['chosen', S.mapLegendChosen],
    ]);
    // The stencil's legend stays away.
    expect(surface.querySelector('.drawing-editor-legend').hidden).toBe(true);
  });

  describe('a hole in a shape', () => {
    const d = (i) => regionAt(i).getAttribute('d');
    const edgeOf = (i) =>
      surface
        .querySelector(
          `.drawing-editor-canvas-svg [data-layer="edges"] [data-edge="${i}"]`
        )
        .getAttribute('d');
    const open = async (classes) => {
      editor.open(BOX, analyzeSvg(BOX), {
        purpose: 'map',
        onApply: vi.fn(),
        onKeepOriginal: vi.fn(),
        initialClasses: classes,
      });
      await vi.waitFor(() => expect(regionPaths()).toHaveLength(3));
    };

    it('is left open in the picture, as on the map, and what is inside it is painted', async () => {
      await open({ 0: 'area', 1: 'ignore', 2: 'area' });
      const [box, opening, dot] = [0, 1, 2].map(
        (i) => analyzeSvg(BOX).elements[i].pathData
      );
      expect(regionAt(1).dataset.look).toBe('opening');
      expect(regionAt(1).style.getPropertyValue('--region-fill')).toBe('');
      expect(regionAt(0).dataset.look).toBe('level-1-area');
      expect(d(0)).toBe(`${box} ${opening}`);
      expect(edgeOf(0)).toBe(`${box} ${opening}`);
      expect(regionAt(2).dataset.look).toBe('level-1-area');
      expect(d(2)).toBe(dot);
    });

    it('is one while it has the class of the shape around it, and a shape again at another class', async () => {
      await open({ 0: 'area', 1: 'area' });
      const [box, opening] = [0, 1].map(
        (i) => analyzeSvg(BOX).elements[i].pathData
      );
      expect(regionAt(1).dataset.look).toBe('opening');
      choose(1, 'wall');
      expect(regionAt(1).dataset.look).toBe('level-3-line');
      expect(d(0)).toBe(box);
      choose(1, 'ignore');
      expect(regionAt(1).dataset.look).toBe('opening');
      expect(d(0)).toBe(`${box} ${opening}`);
      // The box off the map leaves nothing for it to be a hole in.
      choose(0, 'ignore');
      expect(regionAt(0).dataset.look).toBe('off-area');
      expect(regionAt(1).dataset.look).toBe('off-area');
      expect(d(0)).toBe(box);
    });

    it('is one no more when the shape around it is deleted, and takes its place from what is inside it when it is deleted itself', async () => {
      await open({ 0: 'area', 1: 'ignore', 2: 'area' });
      const paths = analyzeSvg(BOX).elements.map((el) => el.pathData);
      rows()[0].querySelector('[data-delete-index="0"]').click();
      await vi.waitFor(() => expect(rows()).toHaveLength(2));
      expect(regionAt(1).dataset.look).toBe('off-area');
      expect(d(0)).toBe(paths[0]);

      editor.close();
      await open({ 0: 'area', 1: 'ignore', 2: 'area' });
      await vi.waitFor(() => expect(regionAt(1).dataset.look).toBe('opening'));
      rows()[1].querySelector('[data-delete-index="1"]').click();
      await vi.waitFor(() => expect(rows()).toHaveLength(2));
      // With the opening gone the dot is drawn on the box, more of the same.
      expect(regionAt(2).dataset.look).toBe('level-1-area');
      expect(d(0)).toBe(paths[0]);
    });

    it('is never what a line set apart is in the line it lies over', async () => {
      const APART =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 100">' +
        '<path data-piece="line" fill="black" fill-rule="evenodd" d="M20 20H120V80H20Z M40 40V60H100V40Z"/>' +
        '<path data-piece="dot" fill="black" d="M24 45H36V55H24Z"/></svg>';
      const onApplied = vi.fn();
      editor.open(APART, analyzeSvg(APART), {
        purpose: 'map',
        onApply: onApplied,
        onKeepOriginal: vi.fn(),
        initialClasses: { 0: 'area', 1: 'ignore', 2: 'ignore' },
      });
      await vi.waitFor(() => expect(regionPaths()).toHaveLength(3));
      const paths = analyzeSvg(APART).elements.map((el) => el.pathData);
      // The box's own ring is open; the dot that is off lies on it.
      expect(regionAt(1).dataset.look).toBe('opening');
      expect(regionAt(2).dataset.look).toBe('off-area');
      expect(d(0)).toBe(`${paths[0]} ${paths[1]}`);
      applyButton().click();
      await vi.waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1));
      expect(onApplied.mock.calls[0][0].regions.map((r) => r.piece)).toEqual([
        0, 0, 1,
      ]);
    });

    it('is not what a shape drawn on another of its class is, until that shape is taken off', async () => {
      const ON =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
        '<rect x="10" y="10" width="80" height="80" fill="black"/>' +
        '<rect x="40" y="40" width="20" height="20" fill="black"/>' +
        '<rect x="20" y="20" width="10" height="10" fill="white"/></svg>';
      const onApplied = vi.fn();
      editor.open(ON, analyzeSvg(ON), {
        purpose: 'map',
        onApply: onApplied,
        onKeepOriginal: vi.fn(),
        initialClasses: { 0: 'area', 1: 'area', 2: 'area' },
      });
      await vi.waitFor(() => expect(regionPaths()).toHaveLength(3));
      const paths = analyzeSvg(ON).elements.map((el) => el.pathData);
      expect(regionAt(1).dataset.look).toBe('level-1-area');
      // White on black reads as a hole, at the class of the black or at none.
      expect(regionAt(2).dataset.look).toBe('opening');
      expect(d(0)).toBe(`${paths[0]} ${paths[2]}`);
      choose(1, 'ignore');
      expect(regionAt(1).dataset.look).toBe('opening');
      expect(d(0)).toBe(`${paths[0]} ${paths[1]} ${paths[2]}`);
      applyButton().click();
      await vi.waitFor(() => expect(onApplied).toHaveBeenCalledTimes(1));
      expect(onApplied.mock.calls[0][0].regions.map((r) => r.cut)).toEqual([
        'no',
        'no',
        'light',
      ]);
    });
  });

  it('offers the Select, Hand and Walk this tools and no paint tools; Hand pans the canvas, V comes back to Select', async () => {
    openMap();
    await vi.waitFor(() => expect(regionPaths()).toHaveLength(3));
    const tools = surface.querySelector('.drawing-editor-tools');
    expect(tools.hidden).toBe(false);
    expect(surface.querySelector('.drawing-editor-stencil-tools').hidden).toBe(
      false
    );
    expect(surface.querySelector('.drawing-editor-paint').hidden).toBe(true);
    const shown = [...tools.querySelectorAll('.drawing-editor-tool')]
      .filter((b) => !b.hidden)
      .map((b) => b.dataset.tool);
    expect(shown).toEqual(['select', 'hand', 'route']);
    const svg = surface.querySelector('.drawing-editor-canvas-svg');
    expect(svg.dataset.tool).toBe('select');
    tools.querySelector('[data-tool="hand"]').click();
    expect(svg.dataset.tool).toBe('hand');
    expect(
      tools.querySelector('[data-tool="hand"]').getAttribute('aria-pressed')
    ).toBe('true');
    svg.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'v', bubbles: true })
    );
    expect(svg.dataset.tool).toBe('select');
  });

  it('choosing Wall on a row and applying hands back that shape with class wall and its rings, and says the plan', async () => {
    openMap();
    choose(0, 'wall');
    expect(editor.getMapClasses()).toEqual({ 0: 'wall' });
    applyButton().click();
    await vi.waitFor(() => expect(onApply).toHaveBeenCalledTimes(1));
    const plan = onApply.mock.calls[0][0];
    expect(plan.regions).toHaveLength(3);
    expect(plan.regions.map((r) => [r.key, r.class])).toEqual([
      ['shape-0', 'wall'],
      ['shape-1', 'ignore'],
      ['shape-2', 'ignore'],
    ]);
    expect(plan.regions[0].name).toBe('Circle 1');
    expect(plan.regions[0].rings.length).toBeGreaterThanOrEqual(1);
    expect(plan.regions[0].rings[0].length).toBeGreaterThan(8);
    expect(plan.regions[0].rings[0][0]).toEqual(
      expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) })
    );
    // Said by the host's announcer as the editor goes, under a source of its
    // own, so the preview's sentence on the close is said beside it rather
    // than in its place.
    expect(announce).toHaveBeenCalledWith(
      S.mapApplied(1, 2),
      expect.objectContaining({ source: 'drawing-editor' })
    );
    expect(S.mapApplied(1, 2)).toBe('Map plan updated: 1 feature, 2 ignored.');
    expect(S.mapApplied(2, 0)).toBe('Map plan updated: 2 features, 0 ignored.');
    expect(surface.hidden).toBe(true);
  });

  it('a class change is undoable: Undo puts Ignore back and says so, Redo says what came back', () => {
    openMap();
    choose(1, 'route');
    expect(selectOf(1).value).toBe('route');
    const undo = surface.querySelector(
      '.drawing-editor-history [data-action="undo"]'
    );
    expect(undo.disabled).toBe(false);
    undo.click();
    expect(selectOf(1).value).toBe('ignore');
    expect(editor.getMapClasses()).toEqual({});
    expect(status()).toBe(S.classReverted('Circle 2', 'Ignore'));
    expect(S.classReverted('Circle 2', 'Ignore')).toBe(
      'Class of Circle 2 back to Ignore.'
    );
    surface
      .querySelector('.drawing-editor-history [data-action="redo"]')
      .click();
    expect(selectOf(1).value).toBe('route');
    expect(status()).toBe(
      S.redone(S.labelSetClass('Circle 2', 'Route'))
    );
  });

  it('Ctrl+Z inside the editor undoes a class and never reaches the page', () => {
    openMap();
    choose(2, 'area');
    const heardOutside = vi.fn();
    document.addEventListener('keydown', heardOutside);
    selectOf(2).dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'z',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      })
    );
    expect(selectOf(2).value).toBe('ignore');
    expect(heardOutside).not.toHaveBeenCalled();
    document.removeEventListener('keydown', heardOutside);
  });

  it('a deleted row shifts nothing: the classes travel with the original index', async () => {
    openMap();
    choose(1, 'route');
    choose(2, 'stairs');
    rows()[0].querySelector('[data-delete-index="0"]').click();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    expect(selectOf(0).value).toBe('route');
    expect(selectOf(1).value).toBe('stairs');
    expect(editor.getMapClasses()).toEqual({ 1: 'route', 2: 'stairs' });
    applyButton().click();
    await vi.waitFor(() => expect(onApply).toHaveBeenCalledTimes(1));
    expect(
      onApply.mock.calls[0][0].regions.map((r) => [r.key, r.class])
    ).toEqual([
      ['shape-1', 'route'],
      ['shape-2', 'stairs'],
    ]);
  });

  it('a saved set of classes comes back onto the rows', () => {
    openMap({ initialClasses: { 2: 'entrance' } });
    expect(selectOf(2).value).toBe('entrance');
    expect(selectOf(0).value).toBe('ignore');
  });

  it("draws a map host's trimmed sheet as a dashed frame over the plan, none without a box, and none for the relief purpose", () => {
    openMap({ trim: { x: 1, y: 2, w: 30, h: 20 } });
    const frame = () =>
      surface.querySelector('.drawing-editor-canvas-svg [data-layer="trim"]');
    expect(frame().getAttribute('visibility')).toBe('visible');
    expect(
      ['x', 'y', 'width', 'height'].map((a) => frame().getAttribute(a))
    ).toEqual(['1', '2', '30', '20']);
    expect(frame().getAttribute('aria-hidden')).toBe('true');
    editor.dismiss();
    openMap();
    expect(frame().getAttribute('visibility')).toBe('hidden');
    editor.dismiss();
    editor.open(THREE, analyzeSvg(THREE), {
      purpose: 'relief',
      trim: { x: 1, y: 2, w: 30, h: 20 },
      onApply: vi.fn(),
      onKeepOriginal: vi.fn(),
    });
    expect(frame().getAttribute('visibility')).toBe('hidden');
  });

  it('leaves the relief purpose as it was: role switches, no class menus', () => {
    openMap();
    editor.dismiss();
    editor.open(THREE, analyzeSvg(THREE), {
      purpose: 'relief',
      onApply: vi.fn(),
      onKeepOriginal: vi.fn(),
    });
    expect(surface.querySelector('.drawing-editor').dataset.purpose).toBe(
      'relief'
    );
    expect(
      surface.querySelectorAll('.drawing-editor-class-select')
    ).toHaveLength(0);
    expect(surface.querySelector('.drawing-editor-class-heading').hidden).toBe(
      true
    );
    for (const row of rows()) {
      expect(row.querySelector('.svg-prep-role-group').hidden).toBe(false);
    }
    expect(applyButton().hidden).toBe(true);
    expect(editor.getMapClasses()).toBeNull();
    expect(surface.querySelector('.drawing-editor-map-legend').hidden).toBe(
      true
    );
  });
});

describe('the route tool', () => {
  /** Three line features at the three rows: 0 meets 1, 2 stands apart. */
  const FEATURES = [
    {
      id: 'a',
      class: 'walkway',
      kind: 'line',
      points: [
        [0, 0],
        [10, 0],
      ],
      on: true,
    },
    {
      id: 'b',
      class: 'walkway',
      kind: 'line',
      points: [
        [20, 0],
        [10, 0],
      ],
      on: false,
    },
    {
      id: 'c',
      class: 'walkway',
      kind: 'line',
      points: [
        [40, 0],
        [50, 0],
      ],
      on: false,
    },
  ];
  const routeBtn = () =>
    surface.querySelector('.drawing-editor-tool[data-tool="route"]');
  const clearBtn = () => surface.querySelector('.drawing-editor-clear-route');
  const svgEl = () => surface.querySelector('.drawing-editor-canvas-svg');
  const key = (k) =>
    svgEl().dispatchEvent(
      new KeyboardEvent('keydown', { key: k, bubbles: true })
    );
  const undoButton = () =>
    surface.querySelector('.drawing-editor-history [data-action="undo"]');
  const regionPaths = () => [
    ...surface.querySelectorAll(
      '.drawing-editor-canvas-svg [data-layer="regions"] path'
    ),
  ];

  async function openDraft() {
    openMap({
      draft: true,
      initialClasses: { 0: 'walkway' },
      features: FEATURES,
      mmPerM: 0.5,
    });
    await vi.waitFor(() => expect(regionPaths()).toHaveLength(3));
  }

  it('offers Walk this and Clear route in the map purpose only, pressed when picked, with its help sentence', async () => {
    await openDraft();
    expect(routeBtn().hidden).toBe(false);
    expect(clearBtn().hidden).toBe(false);
    expect(routeBtn().textContent).toBe('Walk this');
    expect(clearBtn().textContent).toBe('Clear route');
    expect(routeBtn().getAttribute('aria-pressed')).toBe('false');
    routeBtn().click();
    expect(routeBtn().getAttribute('aria-pressed')).toBe('true');
    expect(svgEl().dataset.tool).toBe('route');
    expect(status()).toBe(
      'Click the sidewalks in the order you walk them. Each one joins the route.'
    );
    key('v');
    expect(routeBtn().getAttribute('aria-pressed')).toBe('false');
    key('w');
    expect(svgEl().dataset.tool).toBe('route');
    editor.close();
    editor.open(THREE, analyzeSvg(THREE), {
      purpose: 'relief',
      onApply: vi.fn(),
      onKeepOriginal: vi.fn(),
    });
    expect(routeBtn().hidden).toBe(true);
    expect(clearBtn().hidden).toBe(true);
  });

  it('picks two touching shapes onto the route, undoably, says the length, and refuses one that touches neither', async () => {
    await openDraft();
    routeBtn().click();
    key('Home');
    key('Enter');
    expect(selectOf(0).value).toBe('route');
    expect(status()).toBe('1 segment on the route, 20 m long.');
    key('ArrowRight');
    key('Enter');
    expect(selectOf(1).value).toBe('route');
    expect(status()).toBe('2 segments on the route, 40 m long.');
    key('ArrowRight');
    key('Enter');
    expect(selectOf(2).value).toBe('ignore');
    expect(status()).toBe(
      'That segment does not touch the route yet. Pick the one between them first.'
    );
    expect(undoButton().disabled).toBe(false);
    undoButton().click();
    expect(selectOf(1).value).toBe('ignore');
    expect(selectOf(0).value).toBe('route');
  });

  it("joins a pick that meets the route's start, so the first piece may point either way", async () => {
    openMap({
      draft: true,
      initialClasses: { 0: 'walkway' },
      features: [
        FEATURES[0],
        {
          id: 'd',
          class: 'walkway',
          kind: 'line',
          points: [
            [-10, 0],
            [0, 0],
          ],
          on: false,
        },
        FEATURES[2],
      ],
      mmPerM: 0.5,
    });
    await vi.waitFor(() => expect(regionPaths()).toHaveLength(3));
    routeBtn().click();
    key('Home');
    key('Enter');
    expect(status()).toBe('1 segment on the route, 20 m long.');
    key('ArrowRight');
    key('Enter');
    expect(selectOf(1).value).toBe('route');
    expect(status()).toBe('2 segments on the route, 40 m long.');
  });

  it('Clear route puts every picked shape back to its class and says so', async () => {
    await openDraft();
    routeBtn().click();
    key('Home');
    key('Enter');
    key('ArrowRight');
    key('Enter');
    clearBtn().click();
    expect(selectOf(0).value).toBe('walkway');
    expect(selectOf(1).value).toBe('ignore');
    expect(status()).toBe('Route cleared.');
  });

  it('only classes a shape of a plain drawing, which has no points', async () => {
    openMap();
    await vi.waitFor(() => expect(regionPaths()).toHaveLength(3));
    routeBtn().click();
    key('Home');
    key('Enter');
    expect(selectOf(0).value).toBe('route');
    expect(status()).toBe('1 segment on the route, 0 m long.');
  });
});

describe("a draft's class switches", () => {
  /** Three circles: two buildings, one on, and a named place, off. */
  const FEATURES = [
    { id: 'a', class: 'area', kind: 'area', on: true },
    { id: 'b', class: 'area', kind: 'area', on: false },
    { id: 'c', class: 'landmark', kind: 'point', on: false },
  ];
  const switches = () => [
    ...surface.querySelectorAll('.drawing-editor-map-switches button'),
  ];
  const switchFor = (name) =>
    switches().find((b) => b.textContent.startsWith(name));
  const showSelect = () =>
    surface.querySelector('.drawing-editor-map-show select');
  const undoButton = () =>
    surface.querySelector('.drawing-editor-history [data-action="undo"]');

  function openDraft() {
    openMap({
      draft: true,
      initialClasses: { 0: 'area' },
      features: FEATURES,
      mmPerM: 0.5,
    });
  }

  it('offers one switch per class the draft has, each saying its count, pressed only when every shape is on', () => {
    openDraft();
    const fieldset = surface.querySelector('.drawing-editor-map-switches');
    expect(fieldset.tagName).toBe('FIELDSET');
    expect(fieldset.querySelector('legend').textContent).toBe(
      S.mapGroupsLegend
    );
    expect(
      switches().map((b) => [b.textContent, b.getAttribute('aria-pressed')])
    ).toEqual([
      [S.mapGroupSwitch('Area', 2), 'false'],
      [S.mapGroupSwitch('Landmark', 1), 'false'],
    ]);
    expect(S.mapGroupSwitch('Area', 2)).toBe('Area (2)');
    expect(surface.querySelector('.drawing-editor-map-groups').hidden).toBe(
      false
    );
  });

  it('heads the Class menu with each level and the height the host gives it, and names each option with its level', () => {
    openMap({ levelTops: ['1.0', '1.8', '2.4'] });
    const groups = [...selectOf(0).querySelectorAll('optgroup')];
    expect(groups.map((g) => g.label)).toEqual([
      'Floor level, 1.0 mm',
      'Symbol level, 1.8 mm',
      'Top level, 2.4 mm',
    ]);
    // Off stands alone above the levels.
    expect(selectOf(0).options[0].parentElement).toBe(selectOf(0));
    const optionText = (key) =>
      [...selectOf(0).options].find((o) => o.value === key).textContent;
    expect(optionText('walkway')).toBe('Walkway, floor level');
    expect(optionText('route')).toBe('Route, symbol level');
    expect(optionText('wall')).toBe('Wall, top level');
    expect([...groups[2].children].map((o) => o.value)).toEqual([
      'area-top',
      'wall',
    ]);
  });

  it('offers Shape as drawn first under each level, and names its level in the same-height sentence', () => {
    openMap({ initialClasses: { 0: 'walkway' } });
    const groups = [...selectOf(0).querySelectorAll('optgroup')];
    expect(
      groups.map((g) => [g.children[0].value, g.children[0].textContent])
    ).toEqual([
      ['area', 'Shape as drawn, floor level'],
      ['area-symbol', 'Shape as drawn, symbol level'],
      ['area-top', 'Shape as drawn, top level'],
    ]);
    // A walkway made a shape as drawn stays on the floor: the sentence names
    // the two that raise it, each with its level, as the menu does.
    selectOf(0).value = 'area';
    selectOf(0).dispatchEvent(new Event('change', { bubbles: true }));
    expect(status()).toBe(
      'Shape as drawn is on the floor level, the same height as before. To raise it, choose a class on a higher level, such as Shape as drawn, symbol level or Shape as drawn, top level.'
    );
  });

  it('keeps Area on a draft\'s switches, where the floor\'s shapes are buildings and parks', () => {
    openDraft();
    expect(switches()[0].textContent).toBe('Area (2)');
    const opt = [...selectOf(0).options].find((o) => o.value === 'area');
    expect(opt.textContent).toBe('Shape as drawn, floor level');
  });

  it('says a level the model does not print, and gives the word alone without heights', () => {
    openMap({ levelTops: ['1.0', '1.8'] });
    expect(
      [...selectOf(0).querySelectorAll('optgroup')].map((g) => g.label)
    ).toEqual([
      'Floor level, 1.0 mm',
      'Symbol level, 1.8 mm',
      'Top level, not printed: the model prints 2 levels',
    ]);
    editor.close();
    openMap();
    expect(
      [...selectOf(0).querySelectorAll('optgroup')].map((g) => g.label)
    ).toEqual(['Floor level', 'Symbol level', 'Top level']);
  });

  it('says when a new class leaves a shape at the height it had, and names the classes that raise it', () => {
    openMap();
    choose(0, 'area');
    expect(status()).not.toMatch(/same height/);
    choose(0, 'walkway');
    expect(status()).toBe(
      'Walkway is on the floor level, the same height as before. To raise it, choose a class on a higher level, such as Route or Wall.'
    );
    choose(0, 'wall');
    expect(status()).not.toMatch(/same height/);
    // A point on the symbol level has no point class above it.
    choose(1, 'landmark');
    choose(1, 'entrance');
    expect(status()).toBe(
      'Entrance is on the symbol level, the same height as before.'
    );
  });

  it('offers the switches in the Class menu order, by level, not the class table order', () => {
    openMap({
      draft: true,
      features: [
        { id: 'a', class: 'walkway', kind: 'line', on: true },
        { id: 'b', class: 'landmark', kind: 'point', on: true },
        { id: 'c', class: 'area', kind: 'area', on: true },
      ],
      mmPerM: 0.5,
    });
    expect(switches().map((b) => b.dataset.mapClass)).toEqual([
      'area',
      'walkway',
      'landmark',
    ]);
  });

  it('one press turns every shape of a class on, says how many, and one Undo takes them all back', () => {
    openDraft();
    switchFor('Area').click();
    expect([selectOf(0).value, selectOf(1).value]).toEqual(['area', 'area']);
    expect(switchFor('Area').getAttribute('aria-pressed')).toBe('true');
    expect(status()).toBe(S.groupSet('Area', 1, true));
    expect(S.groupSet('Area', 1, true)).toBe('Area: 1 shape on.');
    undoButton().click();
    expect([selectOf(0).value, selectOf(1).value]).toEqual(['area', 'ignore']);
    // Two states only: NVDA reads a mixed toggle as "not pressed, half
    // checked" and leaving it as "pressed, not checked".
    expect(switchFor('Area').getAttribute('aria-pressed')).toBe('false');
    expect(status()).toBe(S.groupReverted('Area', 1));
    // Pressed when every shape is on, it turns them all off.
    switchFor('Area').click();
    switchFor('Area').click();
    expect([selectOf(0).value, selectOf(1).value]).toEqual([
      'ignore',
      'ignore',
    ]);
    expect(status()).toBe(S.groupSet('Area', 2, false));
    // A row's own menu moves its class's switch too.
    choose(2, 'landmark');
    expect(switchFor('Landmark').getAttribute('aria-pressed')).toBe('true');
  });

  it('shows every row, or only the rows that are on', () => {
    openDraft();
    const select = showSelect();
    expect(surface.querySelector(`label[for="${select.id}"]`).textContent).toBe(
      S.mapShow
    );
    expect([...select.options].map((o) => o.textContent)).toEqual([
      S.mapShowAll,
      S.mapShowOn,
    ]);
    expect(select.value).toBe('all');
    select.value = 'on';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(rows().map((r) => r.hidden)).toEqual([false, true, true]);
    switchFor('Landmark').click();
    expect(rows().map((r) => r.hidden)).toEqual([false, true, false]);
    select.value = 'all';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(rows().map((r) => r.hidden)).toEqual([false, false, false]);
  });

  it('has no switches for a drawing, which has no features', () => {
    openMap();
    expect(surface.querySelector('.drawing-editor-map-groups').hidden).toBe(
      true
    );
  });
});

describe('the marks: the destination and You are here', () => {
  /** An area, the destination cone at the middle circle, You are here off at the right one. */
  const FEATURES = [
    { id: 'a', class: 'area', kind: 'area', on: true },
    {
      id: 'destination',
      class: 'destination',
      kind: 'point',
      name: '3600 Ferry Pl NE',
      size: 4.9,
      at: [90, 50],
      on: true,
    },
    {
      id: 'you-are-here',
      class: 'you-are-here',
      kind: 'point',
      name: 'You are here',
      at: [130, 50],
      on: false,
    },
  ];
  const canvasSvg = () => surface.querySelector('.drawing-editor-canvas-svg');
  const regionAt = (i) =>
    surface.querySelector(
      `.drawing-editor-canvas-svg [data-layer="regions"] [data-region="${i}"]`
    );
  const edgeAt = (i) =>
    surface.querySelector(
      `.drawing-editor-canvas-svg [data-layer="edges"] [data-edge="${i}"]`
    );
  const undoButton = () =>
    surface.querySelector('.drawing-editor-history [data-action="undo"]');
  const placeButton = () => surface.querySelector('.drawing-editor-place-here');
  const viewBox = () => {
    const [x, y, w, h] = canvasSvg()
      .getAttribute('viewBox')
      .split(/\s+/)
      .map(Number);
    return { x, y, w, h };
  };
  const BOX = {
    left: 0,
    top: 0,
    width: 400,
    height: 200,
    right: 400,
    bottom: 200,
  };
  const Pointer =
    typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
  const pointer = (target, type, clientX, clientY) =>
    target.dispatchEvent(
      new Pointer(type, {
        clientX,
        clientY,
        button: 0,
        bubbles: true,
        cancelable: true,
      })
    );
  const key = (k, init = {}) =>
    canvasSvg().dispatchEvent(
      new KeyboardEvent('keydown', {
        key: k,
        bubbles: true,
        cancelable: true,
        ...init,
      })
    );
  const round1 = (v) => Math.round(v * 10) / 10;
  // The rows are named by the analyzer here ("Circle 2"); the app's
  // draft names each path itself. The sentences take the row's name.
  const nameOf = (i) =>
    rows()[i].querySelector('.svg-prep-object-name').textContent;

  async function openWithMarks() {
    openMap({
      draft: true,
      initialClasses: { 0: 'area', 1: 'destination' },
      features: FEATURES,
      mmPerM: 0.5,
    });
    await vi.waitFor(() => expect(regionAt(2)?.dataset.movable).toBe('true'));
    canvasSvg().getBoundingClientRect = () => BOX;
  }

  it('marks the two as movable on the canvas, with a grab edge, and says so in the help; a building is not', async () => {
    await openWithMarks();
    expect(regionAt(1).dataset.movable).toBe('true');
    expect(edgeAt(1).dataset.movable).toBe('true');
    expect(regionAt(2).dataset.movable).toBe('true');
    expect(regionAt(0).dataset.movable).toBeUndefined();
    expect(edgeAt(0).dataset.movable).toBeUndefined();
    expect(S.mapCanvasHelp).toContain('Space picks up a mark');
    expect(placeButton().hidden).toBe(false);
    expect(placeButton().textContent).toBe(S.placeHere);
  });

  it('a pointer drag moves the destination, says where it stands, is one undoable move, and Apply hands back the new position', async () => {
    await openWithMarks();
    const vb = viewBox();
    const from = clientToViewBox(BOX, vb, 180, 100);
    const to = clientToViewBox(BOX, vb, 220, 112);
    pointer(regionAt(1), 'pointerdown', 180, 100);
    pointer(canvasSvg(), 'pointermove', 200, 106);
    pointer(canvasSvg(), 'pointermove', 220, 112);
    pointer(canvasSvg(), 'pointerup', 220, 112);
    const x = round1(90 + to.x - from.x);
    const y = round1(50 + to.y - from.y);
    expect(x).not.toBe(90);
    const name = nameOf(1);
    expect(status()).toBe(S.markMoved(name, x, y));
    expect(regionAt(1).getAttribute('transform')).toMatch(/^translate\(/);
    expect(edgeAt(1).getAttribute('transform')).toMatch(/^translate\(/);
    undoButton().click();
    expect(status()).toBe(S.markPutBack(name, 90, 50));
    expect(regionAt(1).getAttribute('transform')).toBeNull();
    editor.redo();
    expect(status()).toBe(S.redone(S.labelMoveMark(name)));
    applyButton().click();
    await vi.waitFor(() => expect(onApply).toHaveBeenCalled());
    const regions = onApply.mock.calls[0][0].regions;
    expect(regions[1].at).toEqual([x, y]);
    expect(regions[0].at).toBeUndefined();
    expect(regions[2].at).toBeUndefined();
  });

  it("a press on a shape is taken over, so a finger's late mouse events cannot pull the focus back from its row", async () => {
    await openWithMarks();
    expect(pointer(regionAt(0), 'pointerdown', 40, 40)).toBe(false);
    expect(document.activeElement).toBe(canvasSvg());
    pointer(regionAt(0), 'pointerup', 40, 40);
    expect(document.activeElement).toBe(rows()[0]);
  });

  it('a click on a mark still opens its row, as on any shape', async () => {
    await openWithMarks();
    pointer(regionAt(1), 'pointerdown', 180, 100);
    pointer(canvasSvg(), 'pointerup', 180, 100);
    expect(regionAt(1).getAttribute('transform')).toBeNull();
    expect(document.activeElement).toBe(rows()[1]);
  });

  it('Space picks a highlighted mark up, the arrows move it 1 mm and 10 mm with Shift, Space puts it down as one undoable move, and Escape puts it back', async () => {
    await openWithMarks();
    const name = nameOf(1);
    selectOf(1).focus();
    canvasSvg().focus();
    key(' ');
    expect(status()).toBe(S.markPickedUp(name));
    key('ArrowRight');
    key('ArrowRight');
    key('ArrowDown', { shiftKey: true });
    expect(status()).toBe(S.markAt(name, 92, 60));
    key(' ');
    expect(status()).toBe(S.markMoved(name, 92, 60));
    undoButton().click();
    expect(status()).toBe(S.markPutBack(name, 90, 50));
    expect(regionAt(1).getAttribute('transform')).toBeNull();
    editor.redo();
    key(' ');
    key('ArrowLeft');
    expect(status()).toBe(S.markAt(name, 91, 60));
    key('Escape');
    expect(status()).toBe(S.markPutBack(name, 92, 60));
    applyButton().click();
    await vi.waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(onApply.mock.calls[0][0].regions[1].at).toEqual([92, 60]);
  });

  it('Place You are here turns the off mark on at the middle of the view, says so, highlights it, and Undo takes it back off', async () => {
    await openWithMarks();
    const vb = viewBox();
    const cx = round1(vb.x + vb.w / 2);
    const cy = round1(vb.y + vb.h / 2);
    placeButton().click();
    expect(status()).toBe(S.herePlaced(cx, cy));
    expect(selectOf(2).value).toBe('you-are-here');
    expect(
      canvasSvg().querySelector('[data-layer="highlight"]').dataset.region
    ).toBe('2');
    undoButton().click();
    expect(selectOf(2).value).toBe('ignore');
    expect(regionAt(2).getAttribute('transform')).toBeNull();
    editor.redo();
    applyButton().click();
    await vi.waitFor(() => expect(onApply).toHaveBeenCalled());
    const r = onApply.mock.calls[0][0].regions[2];
    expect([r.class, r.at]).toEqual(['you-are-here', [cx, cy]]);
  });

  it('a drag of the off You are here turns it on where it lands', async () => {
    await openWithMarks();
    pointer(regionAt(2), 'pointerdown', 260, 100);
    pointer(canvasSvg(), 'pointermove', 280, 100);
    pointer(canvasSvg(), 'pointerup', 280, 100);
    expect(selectOf(2).value).toBe('you-are-here');
    expect(status().startsWith(`${nameOf(2)} moved to `)).toBe(true);
    undoButton().click();
    expect(selectOf(2).value).toBe('ignore');
  });

  it('hides Place You are here for a plain drawing, which has no mark', () => {
    openMap();
    expect(placeButton().hidden).toBe(true);
  });
});

describe("the editor's navigation", () => {
  const zoomGroup = () => surface.querySelector('.drawing-editor-zoom');
  const viewBox = () =>
    surface
      .querySelector('.drawing-editor-canvas-svg')
      .getAttribute('viewBox')
      .split(/\s+/)
      .map(Number);

  it('offers Pan left, up, down and right beside Fit and the zoom buttons, each moving the view a tenth, and says so in the help', async () => {
    openMap();
    await vi.waitFor(() =>
      expect(
        surface.querySelectorAll(
          '.drawing-editor-canvas-svg [data-layer="regions"] path'
        )
      ).toHaveLength(3)
    );
    expect(zoomGroup().hidden).toBe(false);
    const names = [...zoomGroup().querySelectorAll('button')].map(
      (b) => b.getAttribute('aria-label') || b.textContent
    );
    expect(names).toEqual([
      'Fit',
      'Zoom in',
      'Zoom out',
      'Pan left',
      'Pan up',
      'Pan down',
      'Pan right',
    ]);
    const [x0, y0, w, h] = viewBox();
    zoomGroup().querySelector('[data-action="pan-right"]').click();
    expect(viewBox()[0]).toBeCloseTo(x0 + w / 10, 5);
    zoomGroup().querySelector('[data-action="pan-down"]').click();
    expect(viewBox()[1]).toBeCloseTo(y0 + h / 10, 5);
    zoomGroup().querySelector('[data-action="pan-left"]').click();
    zoomGroup().querySelector('[data-action="pan-up"]').click();
    expect(viewBox()[0]).toBeCloseTo(x0, 5);
    expect(viewBox()[1]).toBeCloseTo(y0, 5);
    expect(S.mapCanvasHelp).toContain('Shift and arrows move the picture');
    expect(S.canvasHelp).toContain('Shift and arrows move the picture');
  });
});

describe('choose several', () => {
  /** Two buildings, one on, and a named place, off. */
  const DRAFT = {
    draft: true,
    initialClasses: { 0: 'area' },
    features: [
      { id: 'a', class: 'area', kind: 'area', on: true },
      { id: 'b', class: 'area', kind: 'area', on: false },
      { id: 'c', class: 'landmark', kind: 'point', on: false },
    ],
    mmPerM: 0.5,
  };
  const BOX = {
    left: 0,
    top: 0,
    width: 400,
    height: 200,
    right: 400,
    bottom: 200,
  };
  const NAMES = ['Circle 1', 'Circle 2', 'Circle 3'];
  const find = (selector) => surface.querySelector(selector);
  const action = (name) => find(`[data-action="${name}"]`);
  const several = () => action('choose-several');
  const bar = () => find('.drawing-editor-choose-bar');
  const count = () => bar().querySelector('legend').textContent;
  const checks = () =>
    rows().map((r) => r.querySelector('.drawing-editor-choose-check input'));
  const ticked = () => checks().map((box) => box?.checked);
  const classes = () => [0, 1, 2].map((i) => selectOf(i).value);
  const svg = () => find('.drawing-editor-canvas-svg');
  const regionAt = (i) =>
    find(
      `.drawing-editor-canvas-svg [data-layer="regions"] [data-region="${i}"]`
    );
  const marked = () =>
    surface.querySelectorAll('[data-layer="chosen"] .svg-prep-selected-path')
      .length;
  const undoButton = () => find('.drawing-editor-history [data-action="undo"]');
  const Pointer =
    typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
  const pointer = (target, type, clientX, clientY) =>
    target.dispatchEvent(
      new Pointer(type, {
        clientX,
        clientY,
        button: 0,
        bubbles: true,
        cancelable: true,
      })
    );
  const tap = (i) => {
    pointer(regionAt(i), 'pointerdown', 10, 10);
    pointer(regionAt(i), 'pointerup', 10, 10);
  };
  const key = (target, k, init = {}) =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: k,
        bubbles: true,
        cancelable: true,
        ...init,
      })
    );
  const setClass = (value) => {
    find('.drawing-editor-choose-class').value = value;
    action('set-class').click();
  };
  const toolsShown = () =>
    [...surface.querySelectorAll('.drawing-editor-tool')]
      .filter((b) => !b.hidden)
      .map((b) => b.dataset.tool);

  async function openChoosing(extra = {}) {
    openMap(extra);
    await vi.waitFor(() => expect(regionAt(2)).not.toBeNull());
    svg().getBoundingClientRect = () => BOX;
    several().click();
  }

  it('names the level of Shape as drawn when it sets shapes, since three share the name', async () => {
    await openChoosing();
    checks()[0].click();
    checks()[2].click();
    setClass('area-symbol');
    expect(status()).toMatch(/Shape as drawn, symbol level\.$/);
    undoButton().click();
    checks()[1].click();
    setClass('area-top');
    expect(status()).toBe(`${NAMES[1]} set to Shape as drawn, top level.`);
  });

  it('shows a checkbox on each row, the count, All, None, the classes and Set class while it is pressed, and none of them otherwise', () => {
    openMap();
    expect(several().textContent).toBe('Choose several');
    expect(several().getAttribute('aria-pressed')).toBe('false');
    expect(bar().hidden).toBe(true);
    expect(checks()).toEqual([null, null, null]);
    expect(toolsShown()).toEqual(['select', 'hand', 'route']);

    several().click();
    expect(several().getAttribute('aria-pressed')).toBe('true');
    expect(bar().tagName).toBe('FIELDSET');
    expect(bar().hidden).toBe(false);
    expect(count()).toBe('0 of 3 shapes chosen.');
    expect(checks().map((box) => box.getAttribute('aria-label'))).toEqual(
      NAMES.map((name) => `Choose ${name}`)
    );
    const whole = find('.drawing-editor-choose-whole');
    expect(whole.hidden).toBe(false);
    expect([...whole.children].map((b) => b.textContent)).toEqual([
      'All',
      'None',
    ]);
    expect(document.getElementById(whole.getAttribute('aria-labelledby'))).toBe(
      several()
    );
    expect(action('set-class').textContent).toBe('Set class');
    const menu = find('.drawing-editor-choose-class');
    expect(find(`label[for="${menu.id}"]`).textContent).toBe(
      'Class for the chosen shapes'
    );
    expect([...menu.options].map((o) => o.value)).toEqual(CHOOSING_ORDER);
    expect(status()).toBe(S.chooseHelp);
    expect(toolsShown()).toEqual(['select', 'marquee', 'hand', 'route']);

    several().click();
    expect(bar().hidden).toBe(true);
    expect(checks()).toEqual([null, null, null]);
    expect(toolsShown()).toEqual(['select', 'hand', 'route']);
  });

  it('classes the ticked shapes as one step for Undo, says one sentence, and starts the next set empty', async () => {
    await openChoosing();
    checks()[0].click();
    checks()[2].click();
    expect(ticked()).toEqual([true, false, true]);
    expect(count()).toBe('2 of 3 shapes chosen.');
    expect(marked()).toBe(2);
    // The checkbox said its own state: the status line adds nothing.
    expect(status()).toBe(S.chooseHelp);

    setClass('wall');
    expect(classes()).toEqual(['wall', 'ignore', 'wall']);
    expect(status()).toBe('2 shapes set to Wall.');
    expect(ticked()).toEqual([false, false, false]);
    expect(count()).toBe('0 of 3 shapes chosen.');
    expect(marked()).toBe(0);

    undoButton().click();
    expect(classes()).toEqual(['ignore', 'ignore', 'ignore']);
    expect(status()).toBe('2 shapes back as they were.');
    expect(undoButton().disabled).toBe(true);
    editor.redo();
    expect(classes()).toEqual(['wall', 'ignore', 'wall']);
    expect(status()).toBe('Redone: 2 shapes set to Wall.');
  });

  it('asks for a shape when none is chosen, and names the shape when one is', async () => {
    await openChoosing();
    setClass('wall');
    expect(status()).toBe('Choose a shape first.');
    expect(undoButton().disabled).toBe(true);
    checks()[1].click();
    setClass('area');
    expect(status()).toBe(`${NAMES[1]} set to Shape as drawn, floor level.`);
    undoButton().click();
    expect(status()).toBe(S.classReverted(NAMES[1], 'Ignore'));
  });

  it('All chooses every shape the list shows and None lets them go; a shape the Show filter hides is not reached', async () => {
    await openChoosing(DRAFT);
    action('choose-all').click();
    expect(ticked()).toEqual([true, true, true]);
    expect(status()).toBe('3 of 3 shapes chosen.');
    const show = find('.drawing-editor-map-show select');
    show.value = 'on';
    show.dispatchEvent(new Event('change', { bubbles: true }));
    expect(rows().map((r) => r.hidden)).toEqual([false, true, true]);
    expect(count()).toBe('1 of 3 shapes chosen.');
    action('choose-none').click();
    expect(status()).toBe('0 of 3 shapes chosen.');
    action('choose-all').click();
    expect(ticked()).toEqual([true, false, false]);
    // Ctrl+A in the list is All.
    action('choose-none').click();
    key(rows()[0], 'a', { ctrlKey: true });
    expect(ticked()).toEqual([true, false, false]);
    expect(status()).toBe('1 of 3 shapes chosen.');
  });

  it('a press on the picture chooses a shape or lets it go, with the mouse or Enter, and never opens its Class menu or moves a mark', async () => {
    await openChoosing({
      draft: true,
      features: [
        { id: 'a', class: 'area', kind: 'area', on: true },
        {
          id: 'destination',
          class: 'destination',
          kind: 'point',
          at: [90, 50],
          on: true,
        },
        { id: 'c', class: 'area', kind: 'area', on: false },
      ],
      mmPerM: 0.5,
    });
    tap(2);
    expect(ticked()).toEqual([false, false, true]);
    expect(status()).toBe(`${NAMES[2]} chosen, 1 of 3.`);
    expect(document.activeElement).not.toBe(selectOf(2));
    tap(2);
    expect(status()).toBe(`${NAMES[2]} not chosen, 0 of 3.`);

    key(svg(), 'Home');
    key(svg(), 'Enter');
    expect(ticked()).toEqual([true, false, false]);
    key(svg(), 'ArrowRight');
    expect(status()).toBe(S.mapHighlightingUnclassed(NAMES[1]));
    key(svg(), ' ');
    expect(svg().dataset.carrying).toBeUndefined();
    expect(ticked()).toEqual([true, true, false]);
    key(svg(), 'ArrowLeft');
    expect(status()).toBe(`${NAMES[0]}, no class yet, chosen.`);
    expect(svg().getAttribute('aria-describedby')).toBeTruthy();
    expect(
      document.getElementById(svg().getAttribute('aria-describedby'))
        .textContent
    ).toBe(S.reliefPictureHelp);
  });

  it('a press on a row chooses it or lets it go, and Shift takes every row between', async () => {
    await openChoosing();
    rows()[0].click();
    expect(ticked()).toEqual([true, false, false]);
    expect(status()).toBe(`${NAMES[0]} chosen, 1 of 3.`);
    rows()[2].dispatchEvent(
      new MouseEvent('click', { bubbles: true, shiftKey: true })
    );
    expect(ticked()).toEqual([true, true, true]);
    expect(status()).toBe('3 of 3 shapes chosen.');
    key(rows()[1], ' ');
    expect(ticked()).toEqual([true, false, true]);
    expect(status()).toBe(`${NAMES[1]} not chosen, 2 of 3.`);
  });

  it('the marquee adds the shapes inside it, and the Select tool comes back with the mode', async () => {
    await openChoosing();
    tap(2);
    key(svg(), 'm');
    expect(editor.getTool()).toBe('marquee');
    const vb = svg().getAttribute('viewBox').split(' ').map(Number);
    const scale = 400 / vb[2];
    const height = vb[3] * scale;
    svg().getBoundingClientRect = () => ({ ...BOX, height, bottom: height });
    const px = ([x, y]) => [(x - vb[0]) * scale, (y - vb[1]) * scale];
    pointer(svg(), 'pointerdown', ...px([38, 38]));
    pointer(svg(), 'pointermove', ...px([102, 62]));
    pointer(svg(), 'pointerup', ...px([102, 62]));
    expect(ticked()).toEqual([true, true, true]);
    expect(status()).toBe('3 of 3 shapes chosen.');
    several().click();
    expect(editor.getTool()).toBe('select');
  });

  it('a removed row starts the choice again, and a drawing opened next starts with the mode off', async () => {
    await openChoosing();
    checks()[2].click();
    rows()[0].querySelector('.svg-prep-object-delete').click();
    await vi.waitFor(() => expect(checks()).toHaveLength(2));
    await vi.waitFor(() => expect(checks()[1]).toBeTruthy());
    expect(ticked()).toEqual([false, false]);
    expect(count()).toBe('0 of 2 shapes chosen.');
    checks()[1].click();
    setClass('wall');
    expect(editor.getMapClasses()).toEqual({ 2: 'wall' });
    openMap();
    expect(several().getAttribute('aria-pressed')).toBe('false');
    expect(bar().hidden).toBe(true);
  });

  it('is away in the relief purpose', () => {
    openMap();
    several().click();
    editor.open(THREE, analyzeSvg(THREE), {
      onApply: vi.fn(),
      onKeepOriginal: vi.fn(),
    });
    expect(several().closest('.drawing-editor-choose').hidden).toBe(true);
    expect(checks()).toEqual([null, null, null]);
    expect(toolsShown()).toEqual(['select', 'hand']);
    // A plain press on a row chooses that row alone again.
    rows()[0].click();
    rows()[1].click();
    expect(
      rows().map((r) => r.classList.contains('svg-prep-object--selected'))
    ).toEqual([false, true, false]);
  });

  it('the Delete key turns a shape off in the map too, as one step for Undo', async () => {
    openMap();
    choose(1, 'wall');
    choose(2, 'wall');
    rows()[1].focus();
    key(rows()[1], 'Delete');
    expect(classes()).toEqual(['ignore', 'ignore', 'wall']);
    expect(status()).toBe(`${NAMES[1]} set to Ignore.`);
    undoButton().click();
    expect(classes()).toEqual(['ignore', 'wall', 'wall']);

    several().click();
    action('choose-all').click();
    key(rows()[0], 'Delete');
    expect(classes()).toEqual(['ignore', 'ignore', 'ignore']);
    expect(status()).toBe('3 shapes set to Ignore.');
    expect(ticked()).toEqual([false, false, false]);
    undoButton().click();
    expect(classes()).toEqual(['ignore', 'wall', 'wall']);

    // On a shape that is not ticked it is that shape, and the ticks stay.
    checks()[1].click();
    rows()[2].focus();
    key(rows()[2], 'Delete');
    expect(classes()).toEqual(['ignore', 'wall', 'ignore']);
    expect(ticked()).toEqual([false, true, false]);
  });

  describe('Ctrl and a press: a group without the button', () => {
    const ctrlPointer = (target, type) =>
      target.dispatchEvent(
        new Pointer(type, {
          clientX: 10,
          clientY: 10,
          button: 0,
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        })
      );
    const ctrlTap = (i) => {
      ctrlPointer(regionAt(i), 'pointerdown');
      ctrlPointer(regionAt(i), 'pointerup');
    };
    const rowClick = (i, init = {}) =>
      rows()[i].dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, ...init })
      );

    async function openPicture() {
      openMap({ initialClasses: { 0: 'area', 1: 'area', 2: 'area' } });
      await vi.waitFor(() => expect(regionAt(2)).not.toBeNull());
      svg().getBoundingClientRect = () => BOX;
    }

    it('starts Choose several with the shape pressed before and the one Ctrl-pressed', async () => {
      await openPicture();
      tap(0);
      expect(several().getAttribute('aria-pressed')).toBe('false');
      ctrlTap(2);
      expect(several().getAttribute('aria-pressed')).toBe('true');
      expect(ticked()).toEqual([true, false, true]);
      expect(status()).toBe(`${NAMES[2]} chosen, 2 of 3.`);
      // Ctrl again lets one go; the other stays chosen.
      ctrlTap(0);
      expect(ticked()).toEqual([false, false, true]);
      expect(several().getAttribute('aria-pressed')).toBe('true');
    });

    it("lets the group go with a plain press on the picture's empty ground or the list's", async () => {
      await openPicture();
      tap(0);
      ctrlTap(1);
      ctrlPointer(svg(), 'pointerdown');
      ctrlPointer(svg(), 'pointerup');
      expect(several().getAttribute('aria-pressed')).toBe('true');
      pointer(svg(), 'pointerdown', 5, 5);
      pointer(svg(), 'pointerup', 5, 5);
      expect(several().getAttribute('aria-pressed')).toBe('false');
      expect(ticked()).toEqual([undefined, undefined, undefined]);
      expect(status()).toBe(S.chooseEnded);
      expect(
        rows().some((r) => r.classList.contains('svg-prep-object--selected'))
      ).toBe(false);
      tap(0);
      ctrlTap(2);
      surface
        .querySelector('.drawing-editor-panel')
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(several().getAttribute('aria-pressed')).toBe('false');
      // One shape chosen by a plain press lets go the same way.
      tap(1);
      pointer(svg(), 'pointerdown', 5, 5);
      pointer(svg(), 'pointerup', 5, 5);
      expect(status()).toBe(S.noneChosen);
    });

    it("sets every chosen shape from one chosen row's Class menu, as one Undo step, and keeps them chosen", async () => {
      await openPicture();
      tap(0);
      ctrlTap(1);
      ctrlTap(2);
      selectOf(1).value = 'area-symbol';
      selectOf(1).dispatchEvent(new Event('change', { bubbles: true }));
      expect(classes()).toEqual(['area-symbol', 'area-symbol', 'area-symbol']);
      expect(ticked()).toEqual([true, true, true]);
      undoButton().click();
      expect(classes()).toEqual(['area', 'area', 'area']);
    });

    it('changes only its own shape from a row that is not chosen', async () => {
      await openPicture();
      tap(0);
      ctrlTap(1);
      selectOf(2).value = 'area-top';
      selectOf(2).dispatchEvent(new Event('change', { bubbles: true }));
      expect(classes()).toEqual(['area', 'area', 'area-top']);
      expect(ticked()).toEqual([true, true, false]);
    });

    it('ends the group with a plain press on a shape, which goes to its row as before', async () => {
      await openPicture();
      tap(0);
      ctrlTap(1);
      tap(2);
      expect(several().getAttribute('aria-pressed')).toBe('false');
      expect(checks()).toEqual([null, null, null]);
      expect(document.activeElement).toBe(rows()[2]);
      expect(
        rows().map((r) => r.classList.contains('svg-prep-object--selected'))
      ).toEqual([false, false, true]);
    });

    it('ends the group with Escape, the editor still open', async () => {
      await openPicture();
      tap(0);
      ctrlTap(1);
      key(selectOf(0), 'Escape');
      expect(several().getAttribute('aria-pressed')).toBe('false');
      expect(surface.hidden).toBe(false);
      expect(status()).toBe(S.chooseEnded);
      // The button's own mode ends the same way.
      several().click();
      key(several(), 'Escape');
      expect(several().getAttribute('aria-pressed')).toBe('false');
      expect(surface.hidden).toBe(false);
    });

    it('lets Escape shut an open menu first, the group still chosen', async () => {
      await openPicture();
      tap(0);
      ctrlTap(1);
      const more = action('editor-more');
      more.click();
      expect(more.getAttribute('aria-expanded')).toBe('true');
      key(more, 'Escape');
      expect(more.getAttribute('aria-expanded')).toBe('false');
      expect(several().getAttribute('aria-pressed')).toBe('true');
      key(more, 'Escape');
      expect(several().getAttribute('aria-pressed')).toBe('false');
      expect(surface.hidden).toBe(false);
    });

    it("takes Ctrl and Shift on the list's rows too", async () => {
      await openPicture();
      rowClick(0);
      rowClick(2, { ctrlKey: true });
      expect(several().getAttribute('aria-pressed')).toBe('true');
      expect(ticked()).toEqual([true, false, true]);
      // A plain press on a row ends a group Ctrl began, that row picked.
      rowClick(1);
      expect(several().getAttribute('aria-pressed')).toBe('false');
      expect(
        [...surface.querySelectorAll('.sr-only[aria-live]')].map(
          (region) => region.textContent
        )
      ).toContain('Circle 2 selected.');
      rowClick(0);
      rowClick(2, { shiftKey: true });
      expect(ticked()).toEqual([true, true, true]);
      expect(status()).toBe('3 of 3 shapes chosen.');
      // Ctrl and Space on a focused row, from the keyboard.
      key(selectOf(0), 'Escape');
      rows()[1].focus();
      key(rows()[1], ' ', { ctrlKey: true });
      expect(several().getAttribute('aria-pressed')).toBe('false');
      rows()[2].focus();
      key(rows()[2], ' ', { ctrlKey: true });
      expect(several().getAttribute('aria-pressed')).toBe('true');
      expect(ticked()).toEqual([false, true, true]);
    });

    it("keeps a plain press toggling in the button's mode, for a finger", async () => {
      await openPicture();
      several().click();
      tap(0);
      tap(2);
      expect(ticked()).toEqual([true, false, true]);
      expect(several().getAttribute('aria-pressed')).toBe('true');
    });
  });
});

describe('Crop', () => {
  const crop = () => surface.querySelector('[data-action="crop"]');
  const undoCrop = () => surface.querySelector('[data-action="undo-crop"]');
  const press = (action) =>
    surface.querySelector(`[data-action="${action}"]`).click();

  it('shows for a drawing its host can crop, and Undo crop once it has', () => {
    openMap({ onCrop: vi.fn(), onUndoCrop: vi.fn(), cropUndoable: false });
    expect(crop().hidden).toBe(false);
    expect(undoCrop().hidden).toBe(true);
    openMap({ onCrop: vi.fn(), onUndoCrop: vi.fn(), cropUndoable: true });
    expect(undoCrop().hidden).toBe(false);
  });

  it('takes the keyboard when Undo crop, pressed, goes away', () => {
    openMap({ onCrop: vi.fn(), onUndoCrop: vi.fn(), cropUndoable: true });
    undoCrop().focus();
    openMap({ onCrop: vi.fn(), onUndoCrop: vi.fn(), cropUndoable: false });
    expect(document.activeElement).toBe(crop());
  });

  it('stays away from a draft map, whose frame is its ground', () => {
    openMap({ draft: true });
    expect(crop().hidden).toBe(true);
    expect(undoCrop().hidden).toBe(true);
  });

  it('says the shapes that stay keep their class, where a charm says the list starts over', () => {
    const note = () =>
      surface.querySelector('.drawing-editor-crop-starts-over').textContent;
    openMap({ onCrop: vi.fn() });
    crop().click();
    expect(note()).toBe(S.cropKeepsClasses);
    press('cancel-crop');
    editor.open(THREE, analyzeSvg(THREE), { onCrop: vi.fn() });
    crop().click();
    expect(note()).toBe(S.cropStartsOver);
  });

  it('hands the rectangle over with the classes still set, and says what a host could not do', async () => {
    let classes = null;
    const onCrop = vi.fn(async () => {
      classes = editor.getMapClasses();
      return S.cropNothing;
    });
    openMap({ onCrop });
    choose(1, 'stairs');
    crop().click();
    const top = surface.querySelector(
      '.drawing-editor-crop-controls input[type="range"]'
    );
    top.value = '50';
    top.dispatchEvent(new Event('input', { bubbles: true }));
    press('save-crop');
    expect(onCrop.mock.calls[0][0]).toEqual({
      x: 0,
      y: 50,
      width: 200,
      height: 50,
    });
    expect(classes).toEqual({ 1: 'stairs' });
    await vi.waitFor(() => expect(status()).toBe(S.cropNothing));
  });
});

// A class of the map's own: a line class at another level under a name,
// so one path stands apart without its shape changing.
describe('a class made on the map', () => {
  const find = (selector) => surface.querySelector(selector);
  const form = () => find('.drawing-editor-new-class');
  const rowNew = (i) =>
    rows()[i].querySelector('.drawing-editor-row-new-class');
  const nameField = () => form().querySelector('input[type="text"]');
  const levels = () =>
    [...form().querySelectorAll('.drawing-editor-new-class-levels label')].map(
      (l) => [l.textContent, l.querySelector('input').checked]
    );
  const make = (name) => {
    nameField().value = name;
    form().requestSubmit();
  };
  const undoButton = () => find('.drawing-editor-history [data-action="undo"]');

  it("offers New class in each row's More, before Remove from list, and not in a draft", () => {
    openMap();
    const panel = rows()[0].querySelector('.svg-prep-more-panel');
    expect(
      [...panel.querySelectorAll('button')].map((b) => b.textContent)
    ).toEqual(['New class', 'Remove from list']);
    expect(rowNew(0).getAttribute('aria-label')).toBe(
      'New class for Circle 1'
    );
    expect(rowNew(0).getAttribute('aria-expanded')).toBe('false');
    expect(rowNew(0).getAttribute('aria-controls')).toBe(form().id);

    editor.open(THREE, analyzeSvg(THREE), {
      purpose: 'map',
      draft: true,
      features: [0, 1, 2].map((i) => ({
        id: `f${i}`,
        class: 'walkway',
        kind: 'line',
        on: true,
      })),
      onApply: vi.fn(),
      onKeepOriginal: vi.fn(),
    });
    expect(rowNew(0)).toBeNull();
    expect(find('[data-action="new-class-chosen"]').hidden).toBe(true);
  });

  it("makes a class from the shape's own, at another level, and gives the shape it as one step for Undo", () => {
    openMap({ initialClasses: { 0: 'walkway', 1: 'walkway' } });
    rowNew(0).click();
    expect(form().hidden).toBe(false);
    expect(rowNew(0).getAttribute('aria-expanded')).toBe('true');
    // Under the button, in the row's More.
    expect(rowNew(0).nextElementSibling).toBe(form());
    expect(form().querySelector('legend').textContent).toBe(
      'New class from Walkway'
    );
    expect(document.activeElement).toBe(nameField());
    expect(nameField().maxLength).toBe(40);
    // Walkway's own level is not offered: it would be its form twice.
    expect(levels()).toEqual([
      ['Symbol level', true],
      ['Top level', false],
    ]);

    make('Main path');
    expect(form().hidden).toBe(true);
    expect(rowNew(0).getAttribute('aria-expanded')).toBe('false');
    expect(selectOf(0).value).toBe('own-1');
    expect(selectOf(1).value).toBe('walkway');
    expect(status()).toBe(
      'Main path made: Walkway on the symbol level. Circle 1 set to Main path.'
    );
    expect(document.activeElement).toBe(selectOf(0));
    // Every menu has it, under the symbol level, A to Z there.
    for (const select of [selectOf(1), find('.drawing-editor-choose-class')]) {
      const option = select.querySelector('option[value="own-1"]');
      expect(option.textContent).toBe('Main path, symbol level');
      expect(option.parentElement.dataset.level).toBe('2');
    }

    undoButton().click();
    expect(selectOf(0).value).toBe('walkway');
  });

  it('says what is wrong with the name at the field, and keeps the form open', () => {
    openMap({ initialClasses: { 0: 'walkway' } });
    rowNew(0).click();
    make('   ');
    const error = form().querySelector('.drawing-editor-new-class-error');
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe('Type a name for the class.');
    expect(nameField().getAttribute('aria-invalid')).toBe('true');
    expect(nameField().getAttribute('aria-describedby').split(' ')).toContain(
      error.id
    );
    // The field had focus, so the sentence is said too.
    expect(status()).toBe('Type a name for the class.');
    make('wall');
    expect(error.textContent).toBe(
      'There is a class called wall already. Type another name.'
    );
    // Typing again takes the error away until the next try.
    nameField().value = 'wall2';
    nameField().dispatchEvent(new Event('input', { bubbles: true }));
    expect(error.hidden).toBe(true);
    expect(nameField().hasAttribute('aria-invalid')).toBe(false);
    expect(form().hidden).toBe(false);
    expect(selectOf(0).value).toBe('walkway');
    make('Main path');
    expect(selectOf(0).value).toBe('own-1');
    // A second open starts clean.
    rowNew(0).click();
    expect(error.hidden).toBe(true);
    expect(nameField().hasAttribute('aria-invalid')).toBe(false);
    // From a made class: its own class, Walkway, is the one copied.
    expect(form().querySelector('legend').textContent).toBe(
      'New class from Walkway'
    );
  });

  it('closes on Cancel and on Escape, focus back on its button, and makes nothing', () => {
    openMap({ initialClasses: { 0: 'walkway' } });
    rowNew(0).click();
    nameField().value = 'Main path';
    form().querySelector('[data-action="cancel-new-class"]').click();
    expect(form().hidden).toBe(true);
    expect(document.activeElement).toBe(rowNew(0));
    rowNew(0).click();
    const press = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    nameField().dispatchEvent(press);
    expect(form().hidden).toBe(true);
    expect(document.activeElement).toBe(rowNew(0));
    // The editor stays open: the press closed the innermost thing only.
    expect(surface.hidden).toBe(false);
    expect(selectOf(0).querySelector('option[value="own-1"]')).toBeNull();
  });

  it('comes back under the bar when the list is drawn again while it is open', async () => {
    openMap({ initialClasses: { 0: 'walkway' } });
    rowNew(0).click();
    rows()[2].querySelector('.svg-prep-object-delete').click();
    expect(rows()).toHaveLength(2);
    // The rows' controls are put back as the list is redrawn.
    await vi.waitFor(() => expect(form()).not.toBeNull());
    expect(form().hidden).toBe(true);
    expect(find('.drawing-editor-choose-bar').nextElementSibling).toBe(form());
    rowNew(0).click();
    make('Main path');
    expect(selectOf(0).value).toBe('own-1');
  });

  it('says why under the button when the shape is Off, and makes one from Area', () => {
    openMap({ initialClasses: { 0: 'ignore', 1: 'area' } });
    rowNew(0).click();
    expect(form().hidden).toBe(true);
    expect(status()).toBe(S.newClassNeedsLine);
    const note = find('.drawing-editor-new-class-note');
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe(S.newClassNeedsLine);
    expect(rowNew(0).nextElementSibling).toBe(note);

    // A drawn shape starts as Area: its class raises it as drawn.
    rowNew(1).click();
    expect(note.hidden).toBe(true);
    expect(form().hidden).toBe(false);
    expect(levels()).toEqual([
      ['Symbol level', true],
      ['Top level', false],
    ]);
    make('Raised wire');
    expect(rows()[1].querySelector('.drawing-editor-class-select').value).toBe(
      'own-1'
    );
    expect(status()).toBe(
      'Raised wire made: Shape as drawn on the symbol level. Circle 1 set to Raised wire.'.replace(
        'Circle 1',
        rows()[1].querySelector('.svg-prep-object-name').textContent
      )
    );
  });

  it('hides the Offset box, which a map does not use, and gives it back to a charm', () => {
    isEnabled.mockImplementation((flag) => flag === 'svg_path_offset');
    try {
      openMap();
      const offset = () => rows()[0].querySelector('.svg-prep-offset-input');
      expect(offset().hidden).toBe(true);
      editor.close();
      editor.open(THREE, analyzeSvg(THREE), { onApply: vi.fn() });
      expect(offset().hidden).toBe(false);
    } finally {
      isEnabled.mockImplementation(() => false);
    }
  });

  it("beside Set class, makes the class from the menu's and gives the chosen shapes it", async () => {
    openMap();
    find('[data-action="choose-several"]').click();
    const menu = find('.drawing-editor-choose-class');
    const newBtn = find('[data-action="new-class-chosen"]');
    expect(newBtn.textContent).toBe('New class');
    menu.value = 'ignore';
    newBtn.click();
    expect(form().hidden).toBe(true);
    expect(status()).toBe(S.newClassNeedsLineChosen);

    menu.value = 'wall';
    newBtn.click();
    expect(find('.drawing-editor-choose-bar').nextElementSibling).toBe(form());
    expect(levels()).toEqual([
      ['Floor level', false],
      ['Symbol level', true],
    ]);
    // None chosen yet: the class is made and waits in the menu.
    make('Fence');
    expect(menu.value).toBe('own-1');
    expect(status()).toBe(
      'Fence made: Wall on the symbol level. Choose shapes, then Set class.'
    );
    expect(document.activeElement).toBe(menu);

    const checks = rows().map((r) =>
      r.querySelector('.drawing-editor-choose-check input')
    );
    checks[0].click();
    checks[2].click();
    menu.value = 'wall';
    newBtn.click();
    form()
      .querySelectorAll('.drawing-editor-new-class-levels input')[0]
      .click();
    make('Low wall');
    expect([0, 1, 2].map((i) => selectOf(i).value)).toEqual([
      'own-2',
      'ignore',
      'own-2',
    ]);
    expect(status()).toBe(
      'Low wall made: Wall on the floor level. 2 shapes set to Low wall.'
    );
  });

  it('hands back on Apply the made classes a shape carries, and opens with them again', async () => {
    openMap({ initialClasses: { 0: 'walkway', 1: 'walkway' } });
    rowNew(0).click();
    make('Main path');
    rowNew(1).click();
    make('Side path');
    choose(1, 'walkway');
    applyButton().click();
    await vi.waitFor(() => expect(onApply).toHaveBeenCalled());
    const result = onApply.mock.calls[0][0];
    expect(result.regions.map((r) => r.class)).toEqual([
      'own-1',
      'walkway',
      'ignore',
    ]);
    // Side path is on no shape: it is not kept.
    expect(
      result.ownClasses.map((c) => [c.key, c.name, c.level, c.base])
    ).toEqual([['own-1', 'Main path', 2, 'walkway']]);

    openMap({
      initialClasses: { 0: 'own-1' },
      ownClasses: result.ownClasses,
    });
    expect(selectOf(0).value).toBe('own-1');
    expect(selectOf(0).selectedOptions[0].textContent).toBe(
      'Main path, symbol level'
    );
    // The next one made after it is numbered after it.
    rowNew(1).click();
    expect(form().hidden).toBe(true);
    choose(1, 'curb');
    rowNew(1).click();
    make('Fence');
    expect(selectOf(1).value).toBe('own-2');
  });
});
