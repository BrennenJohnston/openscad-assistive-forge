/**
 * The drawing editor's view: the plan drawn over the art, "Show
 * original", the two-stroke highlight that pulses and settles (and never
 * pulses under reduced motion), the plate stepper, and the contrast the
 * highlight's two strokes have against any region colour, measured with the
 * app's own helper on the tokens' own values.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('../../src/js/focus-trap.js', async (importOriginal) => ({
  // The real helpers (disableKeepingFocus and the like); only the trap is
  // stubbed.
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

import { createRegionCanvas } from '../../src/js/drawing-editor/canvas.js';
import { createDrawingEditor } from '../../src/js/drawing-editor/surface.js';
import { EDITOR_STRINGS as S } from '../../src/js/drawing-editor/strings.js';
import { readDrawingBox } from '../../src/js/svg-crop.js';
import { analyzeSvg } from '../../src/js/svg-preparer.js';
import { contrastRatio, relativeLuminance } from '../../src/js/color-utils.js';
import { paintSequence } from '../../src/js/stencil-plates.js';

const CAT_SVG = readFileSync(
  join('tests', 'fixtures', 'harley', 'sketch4.svg'),
  'utf8'
);
const VARIABLES_CSS = readFileSync(
  join('src', 'styles', 'variables.css'),
  'utf8'
);

const REGIONS = [
  {
    key: 'a',
    d: 'M 0 0 H 10 V 10 H 0 Z',
    bbox: { minX: 0, minY: 0, maxX: 10, maxY: 10 },
    interior: { x: 5, y: 5 },
  },
  {
    key: 'b',
    d: 'M 20 0 H 30 V 10 H 20 Z',
    bbox: { minX: 20, minY: 0, maxX: 30, maxY: 10 },
    interior: { x: 25, y: 5 },
  },
];

/** Pretend the person asked for less motion, or did not. */
function setReducedMotion(reduce) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((query) => ({
      matches: reduce && /prefers-reduced-motion: reduce/.test(query),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    })),
  });
}

/**
 * The last sentence the editor said. Its status line is its voice once it
 * is on screen, so the host's announcer never says that sentence as well.
 */
function lastSaid(surface, announce) {
  const sentence = surface.querySelector('.drawing-editor-status').textContent;
  expect(announce).not.toHaveBeenCalledWith(sentence);
  return sentence;
}

describe('the canvas view', () => {
  let container;
  let canvas;
  const label = document.createElement('span');

  beforeEach(() => {
    setReducedMotion(false);
    container = document.createElement('div');
    label.id = 'lbl';
    document.body.append(label, container);
    canvas = createRegionCanvas({ container, labelId: 'lbl', on: {} });
    canvas.setDrawing(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 10"><rect width="40" height="10"/></svg>',
      REGIONS,
      { minX: 0, minY: 0, maxX: 40, maxY: 10 }
    );
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('draws the layers in order: art, edges, regions, plate, trim, highlight, chosen, marquee', () => {
    const layers = [...canvas.svg.querySelectorAll('[data-layer]')].map(
      (el) => el.dataset.layer
    );
    expect(layers).toEqual([
      'art',
      'edges',
      'regions',
      'plate',
      'trim',
      'highlight',
      'chosen',
      'marquee',
    ]);
    expect(canvas.svg.querySelector('defs pattern')).not.toBeNull();
    expect(canvas.getView()).toBe('plan');
  });

  it('draws the trimmed sheet as a dashed frame the host gives, hidden from assistive tech and until a box comes, and takes it away again', () => {
    const frame = canvas.svg.querySelector('[data-layer="trim"]');
    expect(frame.tagName).toBe('rect');
    expect(frame.getAttribute('class')).toBe('drawing-editor-trim');
    expect(frame.getAttribute('aria-hidden')).toBe('true');
    expect(frame.getAttribute('visibility')).toBe('hidden');
    canvas.showTrim({ x: 4, y: 1, w: 20, h: 8 });
    expect(frame.getAttribute('visibility')).toBe('visible');
    expect(['x', 'y', 'width', 'height'].map((a) => frame.getAttribute(a))).toEqual([
      '4',
      '1',
      '20',
      '8',
    ]);
    canvas.showTrim(null);
    expect(frame.getAttribute('visibility')).toBe('hidden');
    // An empty box is no frame.
    canvas.showTrim({ x: 0, y: 0, w: 0, h: 8 });
    expect(frame.getAttribute('visibility')).toBe('hidden');
  });

  it('Show original is a view the stylesheet reads off the svg', () => {
    canvas.setView('original');
    expect(canvas.svg.dataset.view).toBe('original');
    canvas.setView('plan');
    expect(canvas.svg.dataset.view).toBe('plan');
    canvas.setView('nonsense');
    expect(canvas.svg.dataset.view).toBe('plan');
  });

  it('a removed region is hatched through the pattern in defs', () => {
    canvas.setState({
      fills: {},
      selected: new Set(),
      removed: new Set(['a']),
    });
    const a = canvas.svg.querySelector('[data-region="a"]');
    const pattern = canvas.svg.querySelector('defs pattern');
    expect(a.getAttribute('fill')).toBe(`url(#${pattern.id})`);
    canvas.setState({ fills: {}, selected: new Set(), removed: new Set() });
    expect(a.hasAttribute('fill')).toBe(false);
  });

  it('a keyboard highlight is two strokes over the region that pulse, then settle on animationend', () => {
    canvas.setHighlight('b', { pulse: true });
    const layer = canvas.highlightLayer;
    expect(layer.getAttribute('visibility')).toBe('visible');
    expect(layer.dataset.region).toBe('b');
    expect(layer.classList.contains('is-pulsing')).toBe(true);
    expect(layer.classList.contains('is-steady')).toBe(false);
    const [halo, stroke] = layer.querySelectorAll('path');
    expect(halo.getAttribute('d')).toBe(REGIONS[1].d);
    expect(stroke.getAttribute('d')).toBe(REGIONS[1].d);
    layer.dispatchEvent(new Event('animationend', { bubbles: true }));
    expect(layer.classList.contains('is-pulsing')).toBe(false);
    expect(layer.classList.contains('is-steady')).toBe(true);
  });

  it('a click or hover highlight settles at once; clearing hides the strokes', () => {
    canvas.setHighlight('a');
    expect(canvas.highlightLayer.classList.contains('is-steady')).toBe(true);
    expect(canvas.highlightLayer.classList.contains('is-pulsing')).toBe(false);
    canvas.clearHighlight();
    expect(canvas.highlightLayer.getAttribute('visibility')).toBe('hidden');
    expect(canvas.getHighlight()).toBeNull();
  });

  it('under reduced motion the pulsing class is never applied', () => {
    setReducedMotion(true);
    canvas.setHighlight('b', { pulse: true });
    expect(canvas.highlightLayer.classList.contains('is-pulsing')).toBe(false);
    expect(canvas.highlightLayer.classList.contains('is-steady')).toBe(true);
  });

  it('hover draws the steady look on the region itself', () => {
    const a = canvas.svg.querySelector('[data-region="a"]');
    a.dispatchEvent(new MouseEvent('pointerover', { bubbles: true }));
    expect(a.classList.contains('is-hover')).toBe(true);
    a.dispatchEvent(new MouseEvent('pointerout', { bubbles: true }));
    expect(a.classList.contains('is-hover')).toBe(false);
  });

  it('a plate is drawn over the dimmed plan, and cleared', () => {
    canvas.showPlate('M 0 0 H 5 V 5 H 0 Z');
    expect(canvas.svg.dataset.plate).toBe('true');
    expect(
      canvas.svg.querySelector('[data-layer="plate"] path').getAttribute('d')
    ).toBe('M 0 0 H 5 V 5 H 0 Z');
    canvas.showPlate(null);
    expect(canvas.svg.dataset.plate).toBeUndefined();
    expect(canvas.svg.querySelector('[data-layer="plate"] path')).toBeNull();
  });
});

describe('the two strokes read on any region colour', () => {
  /** A token's value in a theme block of variables.css. */
  const token = (name, blockStart) => {
    const from = VARIABLES_CSS.indexOf(blockStart);
    expect(from, blockStart).toBeGreaterThanOrEqual(0);
    const m = VARIABLES_CSS.slice(from).match(
      new RegExp(`${name}:\\s*(#[0-9a-fA-F]{3,6})`)
    );
    return m ? m[1] : null;
  };

  it('the page background under the focus colour fails on a white region', () => {
    // #66b3ff is the dark theme's --color-focus and the accent's neighbour
    // in light; either way a light blue on the cat's white fur is under 3:1.
    expect(contrastRatio('#66b3ff', '#fafbf8')).toBeLessThan(3);
  });

  it('the text colour and the background colour together clear 3:1 against the darkest and the lightest swatch, in every theme', () => {
    const swatches = [
      '#171411',
      '#fafbf8',
      '#997048',
      '#8b9770',
      '#b0767d',
      '#978b84',
    ];
    const themes = [
      ':root {',
      "[data-theme='dark']",
      "[data-high-contrast='true']",
    ];
    for (const theme of themes) {
      const text = token('--color-text-primary', theme);
      const bg = token('--color-bg-primary', theme);
      expect(text, `${theme} text`).not.toBeNull();
      expect(bg, `${theme} bg`).not.toBeNull();
      for (const swatch of swatches) {
        const best = Math.max(
          contrastRatio(text, swatch),
          contrastRatio(bg, swatch)
        );
        expect(
          best,
          `${theme}: ${text} / ${bg} against ${swatch}`
        ).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('the helper is the WCAG arithmetic', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 5);
    expect(relativeLuminance('#000000')).toBe(0);
    expect(contrastRatio('nonsense', '#fff')).toBeNull();
  });
});

describe('the surface: Show original and the plate stepper', () => {
  let surface;
  let announce;
  let editor;

  const table = () => surface.querySelector('.drawing-editor-regions-table');
  const addColour = (name, hex) => {
    const form = surface.querySelector('.drawing-editor-add-colour');
    form.querySelector('input[type="text"]').value = name;
    form.querySelector('input[type="color"]').value = hex;
    form.dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true })
    );
  };
  async function openCat() {
    editor.open(CAT_SVG, analyzeSvg(CAT_SVG), {
      purpose: 'stencil',
      onApply: vi.fn(),
      onKeepOriginal: vi.fn(),
    });
    await vi.waitFor(() => expect(table()).not.toBeNull(), { timeout: 15000 });
  }

  beforeEach(() => {
    setReducedMotion(false);
    surface = document.createElement('div');
    surface.id = 'drawingEditorSurface';
    document.body.appendChild(surface);
    announce = vi.fn();
    editor = createDrawingEditor({ surfaceEl: surface, announce });
    vi.clearAllMocks();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('Show original is a pressed toggle that flips the view and says so both ways', async () => {
    await openCat();
    const btn = surface.querySelector('.drawing-editor-show-original');
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    btn.click();
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    expect(editor.getView()).toBe('original');
    expect(lastSaid(surface, announce)).toBe(S.showingOriginal);
    btn.click();
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    expect(editor.getView()).toBe('plan');
    expect(lastSaid(surface, announce)).toBe(S.showingPlan);
  });

  it('focusing a row pulses the highlight on that region; the legend names the looks', async () => {
    await openCat();
    const row = surface.querySelectorAll(
      '.drawing-editor-regions-table tbody tr'
    )[3];
    row.querySelector('input[type="checkbox"]').focus();
    const layer = editor._canvas.highlightLayer;
    expect(layer.dataset.region).toBe(row.dataset.region);
    expect(layer.classList.contains('is-pulsing')).toBe(true);
    layer.dispatchEvent(new Event('animationend', { bubbles: true }));
    expect(layer.classList.contains('is-steady')).toBe(true);
    const legend = surface.querySelector('.drawing-editor-legend');
    expect(legend.hidden).toBe(false);
    expect(
      [...legend.querySelectorAll('li')].map((li) => li.textContent)
    ).toEqual([
      S.legendPainted,
      S.legendBase,
      S.legendRemoved,
      S.legendUnpainted,
      S.legendPlate,
    ]);
  });

  it('the stepper walks the plates with its buttons and Left/Right, says the paint sentence, and draws that plate', async () => {
    await openCat();
    addColour('Brown', '#997048');
    addColour('White', '#fafbf8');
    const text = surface.querySelector('.drawing-editor-stepper-text');
    const prev = surface.querySelector('[data-action="prev-plate"]');
    const next = surface.querySelector('[data-action="next-plate"]');
    expect(text.textContent).toBe(S.allPlates);
    expect(prev.disabled).toBe(true);
    expect(next.disabled).toBe(false);
    expect(
      editor._canvas.svg.querySelector('[data-layer="plate"] path')
    ).toBeNull();

    next.click();
    expect(text.textContent).toBe(S.plateOfN(1, 3, 'Base coat'));
    expect(editor.getPlateIndex()).toBe(0);
    expect(editor._canvas.svg.dataset.plate).toBe('true');
    expect(lastSaid(surface, announce)).toBe(
      `${S.plateOfN(1, 3, 'Base coat')}. ${paintSequence(['Base coat', 'Brown', 'White'])[0]}`
    );
    next.click();
    expect(text.textContent).toBe(S.plateOfN(2, 3, 'Brown'));
    // Plate 2 under the stacked rule cuts Brown and White together: no
    // region has either yet, so the cut is empty and the path says so.
    expect(
      editor._canvas.svg.querySelector('[data-layer="plate"] path')
    ).toBeNull();

    text.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
    );
    expect(text.textContent).toBe(S.plateOfN(3, 3, 'White'));
    expect(next.disabled).toBe(true);
    text.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
    );
    expect(text.textContent).toBe(S.allPlates);
    expect(lastSaid(surface, announce)).toBe(S.showingAllPlates);
    expect(editor._canvas.svg.dataset.plate).toBeUndefined();

    // A colour given to a region shows up on its plate.
    const rows = surface.querySelectorAll(
      '.drawing-editor-regions-table tbody tr'
    );
    const select = rows[rows.length - 1].querySelector('select');
    select.value = editor.getPlan().palette[1].id;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    editor.stepPlate(1);
    const cut = editor._canvas.svg.querySelector('[data-layer="plate"] path');
    expect(cut).not.toBeNull();
    expect(cut.getAttribute('d')).toMatch(/^M /);
  });

  it('a reopen resets the view: plan shown, all plates', async () => {
    await openCat();
    surface.querySelector('.drawing-editor-show-original').click();
    surface.querySelector('[data-action="next-plate"]').click();
    editor.dismiss();
    await openCat();
    expect(editor.getView()).toBe('plan');
    expect(editor.getPlateIndex()).toBe(-1);
    expect(
      surface
        .querySelector('.drawing-editor-show-original')
        .getAttribute('aria-pressed')
    ).toBe('false');
  });
});

// The picture is the editor. The side panel is a drawer over it - closed
// by default on the stencil purpose, where the canvas and the paint tools
// carry the task; open on the relief purpose, where the shape list is the
// hands - and the toolbar holds two rows at desktop width instead of
// wrapping to four.
describe('the panel drawer and the two-row toolbar', () => {
  let surface;
  let announce;
  let editor;

  const table = () => surface.querySelector('.drawing-editor-regions-table');
  async function openCat() {
    editor.open(CAT_SVG, analyzeSvg(CAT_SVG), {
      purpose: 'stencil',
      onApply: vi.fn(),
      onKeepOriginal: vi.fn(),
    });
    await vi.waitFor(() => expect(table()).not.toBeNull(), { timeout: 15000 });
  }

  beforeEach(() => {
    setReducedMotion(false);
    surface = document.createElement('div');
    surface.id = 'drawingEditorSurface';
    document.body.appendChild(surface);
    announce = vi.fn();
    editor = createDrawingEditor({ surfaceEl: surface, announce });
    vi.clearAllMocks();
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('the stencil purpose starts with the panel closed behind an unexpanded toggle', async () => {
    await openCat();
    const panel = surface.querySelector('.drawing-editor-panel');
    const toggle = surface.querySelector('.drawing-editor-panel-toggle');
    expect(panel.hidden).toBe(true);
    expect(toggle).not.toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe(panel.id);
  });

  it('the relief purpose starts with the panel open: the shape list is the hands', () => {
    editor.open(CAT_SVG, analyzeSvg(CAT_SVG), {
      onApply: vi.fn(),
      onKeepOriginal: vi.fn(),
    });
    const panel = surface.querySelector('.drawing-editor-panel');
    const toggle = surface.querySelector('.drawing-editor-panel-toggle');
    expect(panel.hidden).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });

  it('the toggle opens and closes the panel', async () => {
    await openCat();
    const panel = surface.querySelector('.drawing-editor-panel');
    const toggle = surface.querySelector('.drawing-editor-panel-toggle');
    toggle.click();
    expect(panel.hidden).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    toggle.click();
    expect(panel.hidden).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('the skip link opens the panel on its way to the table', async () => {
    await openCat();
    const panel = surface.querySelector('.drawing-editor-panel');
    const skip = surface.querySelector('.drawing-editor-skip');
    expect(panel.hidden).toBe(true);
    skip.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true })
    );
    expect(panel.hidden).toBe(false);
  });

  it('Escape inside the open drawer keeps the one path: the editor closes', async () => {
    // "Escape from anywhere inside takes one path" is pinned behaviour the
    // editor already has; the drawer never intercepts it. Its way shut is
    // the toggle.
    const onKeepOriginal = vi.fn();
    editor.open(CAT_SVG, analyzeSvg(CAT_SVG), {
      purpose: 'stencil',
      onApply: vi.fn(),
      onKeepOriginal,
    });
    await vi.waitFor(() => expect(table()).not.toBeNull(), { timeout: 15000 });
    const panel = surface.querySelector('.drawing-editor-panel');
    surface.querySelector('.drawing-editor-panel-toggle').click();
    expect(panel.hidden).toBe(false);
    const summary = panel.querySelector('summary');
    summary.focus();
    summary.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      })
    );
    expect(onKeepOriginal).toHaveBeenCalledTimes(1);
  });

  it('a fresh stencil open returns the panel to closed', async () => {
    await openCat();
    surface.querySelector('.drawing-editor-panel-toggle').click();
    editor.dismiss();
    await openCat();
    expect(surface.querySelector('.drawing-editor-panel').hidden).toBe(true);
  });

  it('the toolbar is two named rows: the header, then one flowing working row', async () => {
    // The header names the thing and holds the two ways out and the view
    // switch; everything a person works with flows on one row and wraps as
    // the width asks, so the picture and the shapes list keep the height.
    await openCat();
    const rows = surface.querySelectorAll('.drawing-editor-toolbar-row');
    expect(rows.length).toBe(2);
    expect(rows[0].querySelector('.drawing-editor-title')).not.toBeNull();
    expect(rows[0].querySelector('.drawing-editor-close')).not.toBeNull();
    expect(
      rows[0].querySelector('.drawing-editor-panel-toggle')
    ).not.toBeNull();
    expect(rows[0].querySelector('.drawing-editor-view-switch')).not.toBeNull();
    expect(rows[1].querySelector('.drawing-editor-view')).not.toBeNull();
    expect(rows[1].querySelector('.drawing-editor-zoom')).not.toBeNull();
    expect(rows[1].querySelector('.drawing-editor-tools')).not.toBeNull();
    expect(rows[1].querySelector('.drawing-editor-paint')).not.toBeNull();
    expect(rows[1].querySelector('.drawing-editor-more-btn')).not.toBeNull();
  });

  it('Compare belongs to the relief purpose and stays out of the stencil toolbar', async () => {
    await openCat();
    const compare = surface.querySelector('.svg-prep-compare-btn');
    expect(compare.hidden).toBe(true);
    editor.open(CAT_SVG, analyzeSvg(CAT_SVG), {
      onApply: vi.fn(),
      onKeepOriginal: vi.fn(),
    });
    expect(compare.hidden).toBe(false);
  });
});

describe('the charm view renders the charm on request', () => {
  let surface;
  let editor;
  let announce;

  beforeEach(() => {
    surface = document.createElement('div');
    surface.id = 'drawingEditorSurface';
    document.body.appendChild(surface);
    announce = vi.fn();
    editor = createDrawingEditor({ surfaceEl: surface, announce });
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  const openRelief = (callbacks) => {
    editor.open(CAT_SVG, analyzeSvg(CAT_SVG), {
      purpose: 'relief',
      onApply: vi.fn(),
      onKeepOriginal: vi.fn(),
      onClose: vi.fn(),
      ...callbacks,
    });
  };
  const showCharm = () => {
    const radio = surface.querySelector(
      '.drawing-editor-view-switch input[value="charm"]'
    );
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const combined = async () => {
    await editor._workspace.whenReady();
    await editor._workspace.whenCombined();
  };

  it('the view switch names the model, not a charm: a plate or a project of its own opens here too', () => {
    openRelief({ onDraftRender: vi.fn() });
    const labels = [
      ...surface.querySelectorAll('.drawing-editor-view-switch label'),
    ].map((l) => l.textContent);
    expect(labels).toEqual(['Drawing', 'Model']);
    showCharm();
    expect(announce).toHaveBeenCalledWith('Showing the model.');
    for (const words of [
      S.renderCharmLabel,
      S.charmNote,
      S.renderCharmWaiting,
      S.renderCharmStarted,
    ]) {
      expect(words).not.toMatch(/charm/i);
    }
  });

  it('Render preview belongs to the charm view of a host that can draw a draft', () => {
    openRelief({ onDraftRender: vi.fn() });
    const btn = surface.querySelector('.drawing-editor-render-charm');
    expect(btn).not.toBeNull();
    expect(btn.hidden).toBe(true);
    showCharm();
    expect(btn.hidden).toBe(false);
    expect(btn.textContent).toBe(S.renderCharm);
    expect(btn.getAttribute('aria-label')).toBe(S.renderCharmLabel);
    expect(
      surface.querySelector('.drawing-editor-draft-note').textContent
    ).toBe(S.draftNote);
  });

  it('a host with no draft to offer (the door) shows no Render preview in either view', () => {
    openRelief({});
    const btn = surface.querySelector('.drawing-editor-render-charm');
    expect(btn.hidden).toBe(true);
    showCharm();
    expect(btn.hidden).toBe(true);
  });

  it('pressing it hands the host the combined result and the layers, and the note says what the charm shows', async () => {
    const onDraftRender = vi.fn();
    openRelief({ onDraftRender });
    await combined();
    showCharm();
    surface.querySelector('.drawing-editor-render-charm').click();
    await Promise.resolve();
    await Promise.resolve();
    expect(onDraftRender).toHaveBeenCalledTimes(1);
    const [svg, layers] = onDraftRender.mock.calls[0];
    expect(svg).toBe(editor._workspace.getResult());
    expect(svg).toContain('<svg');
    expect(layers).toBeNull();
    expect(
      surface.querySelector('.drawing-editor-draft-note').textContent
    ).toBe(S.charmNote);
    expect(announce).toHaveBeenCalledWith(S.renderCharmStarted);
  });

  it('while the shapes are still combining it waits, says so, and renders once they are', async () => {
    const onDraftRender = vi.fn();
    openRelief({ onDraftRender });
    await combined();
    // The surface moves the shapes list out of the workspace root,
    // so the rows are found from the surface.
    const radio = surface.querySelector(
      '.svg-prep-object input[type=radio][value="ignore"]'
    );
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
    expect(editor._workspace.isCombining()).toBe(true);
    showCharm();
    surface.querySelector('.drawing-editor-render-charm').click();
    await Promise.resolve();
    expect(announce).toHaveBeenCalledWith(S.renderCharmWaiting);
    expect(onDraftRender).not.toHaveBeenCalled();
    await editor._workspace.whenCombined();
    await Promise.resolve();
    await Promise.resolve();
    expect(onDraftRender).toHaveBeenCalledTimes(1);
    expect(onDraftRender.mock.calls[0][0]).toBe(editor._workspace.getResult());
  });

  it('the note keeps saying what the charm shows until a reopen, and the button leaves with the view', async () => {
    const onDraftRender = vi.fn();
    openRelief({ onDraftRender });
    await combined();
    showCharm();
    surface.querySelector('.drawing-editor-render-charm').click();
    await Promise.resolve();
    await Promise.resolve();
    const note = surface.querySelector('.drawing-editor-draft-note');
    expect(note.textContent).toBe(S.charmNote);
    const drawing = surface.querySelector(
      '.drawing-editor-view-switch input[value="drawing"]'
    );
    drawing.checked = true;
    drawing.dispatchEvent(new Event('change', { bubbles: true }));
    // The note is the charm view's (the stylesheet hides it elsewhere); the
    // drawing the charm shows has not changed, so neither has the sentence.
    expect(note.textContent).toBe(S.charmNote);
    expect(surface.querySelector('.drawing-editor-render-charm').hidden).toBe(
      true
    );
    surface.querySelector('.drawing-editor-close').click();
    openRelief({ onDraftRender });
    expect(
      surface.querySelector('.drawing-editor-draft-note').textContent
    ).toBe(S.draftNote);
  });
});

describe('the crop view in the surface', () => {
  let surface;
  let editor;
  let announce;

  beforeEach(() => {
    surface = document.createElement('div');
    surface.id = 'drawingEditorSurface';
    document.body.appendChild(surface);
    announce = vi.fn();
    editor = createDrawingEditor({ surfaceEl: surface, announce });
  });

  afterEach(() => {
    document.body.innerHTML = '';
  });

  const openRelief = (callbacks) => {
    editor.open(CAT_SVG, analyzeSvg(CAT_SVG), {
      purpose: 'relief',
      onApply: vi.fn(),
      onKeepOriginal: vi.fn(),
      onClose: vi.fn(),
      ...callbacks,
    });
  };
  const showCharm = () => {
    const radio = surface.querySelector(
      '.drawing-editor-view-switch input[value="charm"]'
    );
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const escapeOn = (el) =>
    el.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      })
    );

  it('Crop belongs to the drawing view of a relief editor whose host can crop', () => {
    openRelief({ onCrop: vi.fn() });
    const btn = surface.querySelector('.drawing-editor-crop-btn');
    expect(btn).not.toBeNull();
    expect(btn.hidden).toBe(false);
    expect(btn.textContent).toBe(S.crop);
    expect(btn.getAttribute('aria-label')).toBe(S.cropLabel);
    showCharm();
    expect(btn.hidden).toBe(true);
    editor.close();
    openRelief({});
    expect(surface.querySelector('.drawing-editor-crop-btn').hidden).toBe(true);
  });

  it('pressing Crop opens the view in place of the drawing with focus on Top; Escape brings the drawing back, focus on Crop, the editor still open', async () => {
    openRelief({ onCrop: vi.fn() });
    // Pressed on an editor already on screen, as a person presses it.
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const btn = surface.querySelector('.drawing-editor-crop-btn');
    btn.click();
    const view = surface.querySelector('.drawing-editor-crop');
    expect(view.hidden).toBe(false);
    expect(surface.querySelector('.drawing-editor-stage').hidden).toBe(true);
    expect(lastSaid(surface, announce)).toBe(S.cropViewOpen);
    const top = view.querySelector('input[type="range"][data-inset="top"]');
    expect(document.activeElement).toBe(top);
    expect(view.querySelector('image').getAttribute('href')).toMatch(
      /^data:image\/svg\+xml/
    );
    escapeOn(top);
    expect(view.hidden).toBe(true);
    expect(surface.querySelector('.drawing-editor-stage').hidden).toBe(false);
    expect(document.activeElement).toBe(btn);
    expect(surface.hidden).toBe(false);
  });

  it("Save crop hands the host the rectangle in the drawing's units and the insets, and the drawing comes back", () => {
    const onCrop = vi.fn();
    openRelief({ onCrop });
    surface.querySelector('.drawing-editor-crop-btn').click();
    const view = surface.querySelector('.drawing-editor-crop');
    const top = view.querySelector('input[type="range"][data-inset="top"]');
    top.value = '50';
    top.dispatchEvent(new Event('input', { bubbles: true }));
    view.querySelector('[data-action="save-crop"]').click();
    expect(onCrop).toHaveBeenCalledTimes(1);
    const [rect, insets] = onCrop.mock.calls[0];
    const box = readDrawingBox(
      new DOMParser().parseFromString(CAT_SVG, 'image/svg+xml').documentElement
    );
    expect(rect).toEqual({
      x: box.x,
      y: box.y + box.height / 2,
      width: box.width,
      height: box.height / 2,
    });
    expect(insets).toEqual({ top: 50, bottom: 0, left: 0, right: 0 });
    expect(view.hidden).toBe(true);
    expect(surface.querySelector('.drawing-editor-stage').hidden).toBe(false);
  });

  it('Undo crop shows when the host says a crop can be undone, and asks the host', () => {
    const onUndoCrop = vi.fn();
    openRelief({ onCrop: vi.fn(), onUndoCrop, cropUndoable: true });
    const undo = surface.querySelector('.drawing-editor-undo-crop');
    expect(undo.hidden).toBe(false);
    expect(undo.textContent).toBe(S.undoCrop);
    undo.click();
    expect(onUndoCrop).toHaveBeenCalledTimes(1);
    editor.close();
    openRelief({ onCrop: vi.fn(), onUndoCrop });
    expect(surface.querySelector('.drawing-editor-undo-crop').hidden).toBe(
      true
    );
  });

  it('closing the editor with the crop view open takes the view with it; the next open starts on the drawing', () => {
    openRelief({ onCrop: vi.fn() });
    surface.querySelector('.drawing-editor-crop-btn').click();
    editor.close();
    openRelief({ onCrop: vi.fn() });
    expect(surface.querySelector('.drawing-editor-crop').hidden).toBe(true);
    expect(surface.querySelector('.drawing-editor-stage').hidden).toBe(false);
  });
});
