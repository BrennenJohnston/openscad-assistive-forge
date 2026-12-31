/**
 * SVG Preparation Workspace — Unit tests
 *
 * Tests for createSvgPrepWorkspace DOM structure, ARIA attributes,
 * fullscreen toggle, close behavior, keyboard handling, and lifecycle.
 *
 * focus-trap and announcer are mocked because jsdom does not provide layout
 * dimensions needed for focus trapping, and has no live-region DOM elements.
 *
 * @license GPL-3.0-or-later
 */

import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterEach,
  vi,
} from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// ── Mocks ────────────────────────────────────────────────────────────────────

const mockTrapActivate = vi.fn();
const mockTrapDeactivate = vi.fn();
const mockTrapIsActive = vi.fn(() => false);

vi.mock('../../src/js/focus-trap.js', async (importOriginal) => ({
  // The real helpers (disableKeepingFocus and the like); only the trap is
  // stubbed.
  ...(await importOriginal()),
  createDocumentFocusTrap: vi.fn(() => ({
    activate: mockTrapActivate,
    deactivate: mockTrapDeactivate,
    isActive: mockTrapIsActive,
  })),
}));

vi.mock('../../src/js/announcer.js', () => ({
  announce: vi.fn(),
  POLITENESS: { POLITE: 'polite', ASSERTIVE: 'assertive' },
}));

vi.mock('../../src/js/feature-flags.js', () => ({
  isEnabled: vi.fn(() => false),
}));

// The real ones, with their calls counted.
vi.mock('../../src/js/svg-preparer.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, offsetRings: vi.fn(real.offsetRings) };
});

vi.mock('../../src/js/svg-nesting.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, buildNestingTree: vi.fn(real.buildNestingTree) };
});

import {
  COMBINE_SETTLE_MS,
  createSvgPrepWorkspace,
  describeElement,
  sizeAndPlace,
  thinLineSentence,
  THIN_LINE_MM,
} from '../../src/js/svg-preparer-workspace.js';
import { analyzeSvg, offsetRings } from '../../src/js/svg-preparer.js';
import { buildNestingTree } from '../../src/js/svg-nesting.js';
import { getPathBBox } from 'svg-path-commander';
import { createDocumentFocusTrap } from '../../src/js/focus-trap.js';
import { announce } from '../../src/js/announcer.js';
import { isEnabled } from '../../src/js/feature-flags.js';

// ── Test data ────────────────────────────────────────────────────────────────

function makeAnalysis(elementCount = 3, opts = {}) {
  const parser = new DOMParser();
  const svgParts = [];
  for (let i = 0; i < elementCount; i++) {
    svgParts.push(`<circle cx="${50 + i * 20}" cy="50" r="10" fill="black"/>`);
  }
  const svgString = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">${svgParts.join('')}</svg>`;
  const doc = parser.parseFromString(svgString, 'image/svg+xml');
  const circles = Array.from(doc.querySelectorAll('circle'));

  return {
    status: opts.status || 'needs_review',
    confidence: opts.confidence || 0.8,
    elements: circles.map((el, i) => ({
      element: el,
      pathData: `M${50 + i * 20},40 a10,10 0 1,0 0,20 a10,10 0 1,0 0,-20`,
      fill: 'black',
      stroke: '',
      luminance: 0,
      autoRole: i === 0 ? 'foreground' : 'hole',
      warnings: opts.warnings?.[i] || [],
    })),
    warnings: opts.globalWarnings || [],
    unsupportedFeatures: opts.unsupportedFeatures || [],
    recommendation: opts.recommendation || 'open_editor',
    singleElement: elementCount === 1,
  };
}

const SIMPLE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="black"/></svg>';

/**
 * What a person hears from the workspace from now on: every sentence its own
 * live region is given, then every sentence handed to the app's announcer.
 * The region is the workspace's voice, so a sentence in both is said twice.
 */
function listenTo(ws) {
  const region = ws._root.querySelector(
    ':scope > [aria-live="polite"][aria-atomic="true"]'
  );
  const written = [];
  const text = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
  Object.defineProperty(region, 'textContent', {
    configurable: true,
    get() {
      return text.get.call(this);
    },
    set(value) {
      if (value) written.push(value);
      text.set.call(this, value);
    },
  });
  announce.mockClear();
  return () => [...written, ...announce.mock.calls.map((c) => c[0])];
}

// ── Setup / teardown ─────────────────────────────────────────────────────────

let container;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  vi.clearAllMocks();
});

afterEach(() => {
  document.body.innerHTML = '';
  container = null;
});

// ── Tests ────────────────────────────────────────────────────────────────────

describe('createSvgPrepWorkspace', () => {
  describe('DOM structure', () => {
    it('creates the workspace root with correct ARIA attributes', () => {
      const ws = createSvgPrepWorkspace(container);
      const root = ws._root;

      expect(root).toBeTruthy();
      expect(root.classList.contains('svg-prep-workspace')).toBe(true);
      expect(root.getAttribute('role')).toBe('region');
      expect(root.getAttribute('aria-labelledby')).toBe('svg-prep-title');
      expect(root.hidden).toBe(true);

      ws.destroy();
    });

    it('appends the workspace to the container', () => {
      const ws = createSvgPrepWorkspace(container);
      expect(container.querySelector('.svg-prep-workspace')).toBe(ws._root);
      ws.destroy();
    });

    it('creates a header with title and control buttons', () => {
      const ws = createSvgPrepWorkspace(container);
      const root = ws._root;

      const title = root.querySelector('#svg-prep-title');
      expect(title).toBeTruthy();
      expect(title.tagName).toBe('H3');
      expect(title.textContent).toBe('SVG Preparation Editor');

      const fullscreenBtn = root.querySelector('.svg-prep-fullscreen-btn');
      expect(fullscreenBtn).toBeTruthy();
      expect(fullscreenBtn.getAttribute('aria-label')).toBe('Open fullscreen');

      const closeBtn = root.querySelector('.svg-prep-close-btn');
      expect(closeBtn).toBeTruthy();
      expect(closeBtn.getAttribute('aria-label')).toBe('Close editor');

      ws.destroy();
    });

    // Not role="img" on the panes: a pane holds three zoom buttons, and an
    // element with role="img" may not contain focusable descendants (axe:
    // "nested-interactive", serious, on both panes). The pane is the group
    // that holds the picture and its controls; the picture inside carries
    // role="img".
    it('creates dual preview panes with correct ARIA', () => {
      const ws = createSvgPrepWorkspace(container);
      const root = ws._root;

      const sourcePane = root.querySelector('.svg-prep-source-pane');
      expect(sourcePane).toBeTruthy();
      expect(sourcePane.getAttribute('role')).toBe('group');
      expect(sourcePane.getAttribute('aria-label')).toBe('Source SVG');

      const resultPane = root.querySelector('.svg-prep-result-pane');
      expect(resultPane).toBeTruthy();
      expect(resultPane.getAttribute('role')).toBe('group');
      expect(resultPane.getAttribute('aria-label')).toBe('Prepared result');

      ws.destroy();
    });

    it('creates zoom controls for each preview pane', () => {
      const ws = createSvgPrepWorkspace(container);
      const root = ws._root;

      const sourceZoom = root.querySelector(
        '.svg-prep-source-pane .svg-prep-zoom-controls'
      );
      expect(sourceZoom).toBeTruthy();
      expect(sourceZoom.querySelector('.svg-prep-zoom-fit')).toBeTruthy();
      expect(sourceZoom.querySelector('.svg-prep-zoom-in')).toBeTruthy();
      expect(sourceZoom.querySelector('.svg-prep-zoom-out')).toBeTruthy();

      const resultZoom = root.querySelector(
        '.svg-prep-result-pane .svg-prep-zoom-controls'
      );
      expect(resultZoom).toBeTruthy();

      ws.destroy();
    });

    it('creates an object list container with list role', () => {
      const ws = createSvgPrepWorkspace(container);
      const objects = ws._root.querySelector('.svg-prep-objects');

      expect(objects).toBeTruthy();
      expect(objects.getAttribute('role')).toBe('list');
      expect(objects.getAttribute('aria-label')).toBe('Shapes');

      ws.destroy();
    });

    it('creates a warnings region with aria-live', () => {
      const ws = createSvgPrepWorkspace(container);
      const warnings = ws._root.querySelector('.svg-prep-warnings');

      expect(warnings).toBeTruthy();
      expect(warnings.getAttribute('role')).toBe('status');
      expect(warnings.getAttribute('aria-live')).toBe('polite');

      ws.destroy();
    });

    it('creates footer with Apply, Keep original, and Reset buttons', () => {
      const ws = createSvgPrepWorkspace(container);
      const footer = ws._root.querySelector('.svg-prep-footer');

      expect(footer).toBeTruthy();

      const applyBtn = footer.querySelector('[data-action="apply"]');
      expect(applyBtn).toBeTruthy();
      // One word on the button so the working row holds one line, the
      // whole sentence in the accessible name so a person listening still
      // learns what is applied and where it goes.
      expect(applyBtn.textContent).toBe('Apply');
      expect(applyBtn.getAttribute('aria-label')).toBe(
        'Apply the prepared drawing to your design'
      );
      expect(applyBtn.classList.contains('btn-primary')).toBe(true);

      const keepBtn = footer.querySelector('[data-action="keep"]');
      expect(keepBtn).toBeTruthy();
      expect(keepBtn.textContent).toBe('Keep original');

      const resetBtn = footer.querySelector('[data-action="reset"]');
      expect(resetBtn).toBeTruthy();
      expect(resetBtn.textContent).toBe('Reset');

      ws.destroy();
    });

    it('creates a fullscreen backdrop element (hidden by default)', () => {
      const ws = createSvgPrepWorkspace(container);
      const backdrop = ws._refs.backdrop;

      expect(backdrop).toBeTruthy();
      expect(backdrop.classList.contains('svg-prep-fullscreen-backdrop')).toBe(
        true
      );
      expect(backdrop.classList.contains('hidden')).toBe(true);
      expect(backdrop.getAttribute('aria-hidden')).toBe('true');

      ws.destroy();
    });

    it('backdrop is a sibling of root, not a child (stacking context fix)', () => {
      const ws = createSvgPrepWorkspace(container);
      const backdrop = ws._refs.backdrop;

      expect(ws._root.contains(backdrop)).toBe(false);
      expect(backdrop.parentNode).toBe(container);
      expect(ws._root.parentNode).toBe(container);

      ws.destroy();
    });
  });

  describe('open / close lifecycle', () => {
    it('shows the workspace on open and hides on close', () => {
      const ws = createSvgPrepWorkspace(container);
      const analysis = makeAnalysis(2);

      expect(ws._root.hidden).toBe(true);

      ws.open(SIMPLE_SVG, analysis);
      expect(ws._root.hidden).toBe(false);

      ws.close();
      expect(ws._root.hidden).toBe(true);

      ws.destroy();
    });

    it('announces open and close via the announcer', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));

      expect(announce).toHaveBeenCalledWith('SVG Preparation Editor opened');

      ws.close();
      expect(announce).toHaveBeenCalledWith('SVG Preparation Editor closed');

      ws.destroy();
    });

    it('close is idempotent when already closed', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.close();
      expect(announce).not.toHaveBeenCalledWith(
        'SVG Preparation Editor closed'
      );
      ws.destroy();
    });

    it('re-opening after close resets the workspace', () => {
      const ws = createSvgPrepWorkspace(container);
      const analysis1 = makeAnalysis(2);
      const analysis2 = makeAnalysis(1);

      ws.open(SIMPLE_SVG, analysis1);
      const items1 = ws._root.querySelectorAll('.svg-prep-object');
      expect(items1.length).toBe(2);

      ws.close();
      ws.open(SIMPLE_SVG, analysis2);
      const items2 = ws._root.querySelectorAll('.svg-prep-object');
      expect(items2.length).toBe(1);

      ws.destroy();
    });
  });

  describe('object list population', () => {
    it('creates a list item per analysis element', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(3));

      const items = ws._root.querySelectorAll('.svg-prep-object');
      expect(items.length).toBe(3);

      ws.destroy();
    });

    it('each list item has the listitem role, and one of them is the way in', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(3));
      const items = [...ws._root.querySelectorAll('.svg-prep-object')];
      expect(items.map((item) => item.getAttribute('role'))).toEqual(['listitem', 'listitem', 'listitem']);
      expect(items.map((item) => item.tabIndex)).toEqual([0, -1, -1]);
      ws.destroy();
    });

    it('each list item has a color swatch, name, and role radio group', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));

      const item = ws._root.querySelector('.svg-prep-object');
      expect(item.querySelector('.svg-prep-swatch')).toBeTruthy();
      expect(item.querySelector('.svg-prep-object-name')).toBeTruthy();

      const fieldset = item.querySelector('.svg-prep-role-group');
      expect(fieldset).toBeTruthy();
      expect(fieldset.tagName).toBe('FIELDSET');

      const radios = fieldset.querySelectorAll('input[type="radio"]');
      expect(radios.length).toBe(3);

      const values = Array.from(radios).map((r) => r.value);
      expect(values).toEqual(['foreground', 'hole', 'ignore']);

      ws.destroy();
    });

    it('radio group reflects the autoRole from analysis', () => {
      const ws = createSvgPrepWorkspace(container);
      const analysis = makeAnalysis(2);

      ws.open(SIMPLE_SVG, analysis);

      const items = ws._root.querySelectorAll('.svg-prep-object');
      const firstRadios = items[0].querySelectorAll('input[type="radio"]');
      const checkedFirst = Array.from(firstRadios).find((r) => r.checked);
      expect(checkedFirst.value).toBe('foreground');

      const secondRadios = items[1].querySelectorAll('input[type="radio"]');
      const checkedSecond = Array.from(secondRadios).find((r) => r.checked);
      expect(checkedSecond.value).toBe('hole');

      ws.destroy();
    });

    it('shows warning badge on elements with warnings', () => {
      const analysis = makeAnalysis(2, {
        warnings: [['Stroked path — not supported'], []],
      });
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, analysis);

      const items = ws._root.querySelectorAll('.svg-prep-object');
      const warningBadge = items[0].querySelector('.svg-prep-object-warning');
      expect(warningBadge).toBeTruthy();
      expect(warningBadge.getAttribute('aria-label')).toBe(
        'Stroked path — not supported'
      );

      expect(items[1].querySelector('.svg-prep-object-warning')).toBeFalsy();

      ws.destroy();
    });

    it('aria-label includes element name and role, in the words on screen', () => {
      // The name reads the label ("Raised"), not the role value ("role:
      // foreground"): blind and sighted people reading the same thing is the
      // whole point of the row.
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));

      const item = ws._root.querySelector('.svg-prep-object');
      expect(item.getAttribute('aria-label')).toMatch(/Circle 1.*On/);

      ws.destroy();
    });

    it('the row still says the words on screen after a change and a Reset', () => {
      // Four places write this label. If Reset wrote the old form, every row
      // would turn from "Circle 1, Raised" back into "Circle 1, role:
      // foreground" - a retired word, said only to the people who cannot see
      // the control that says otherwise. The test above pins the row as built;
      // this one pins it after Reset.
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));

      const item = ws._root.querySelector('.svg-prep-object');
      const holeRadio = Array.from(
        item.querySelectorAll('input[type="radio"]')
      ).find((r) => r.value === 'hole');
      holeRadio.checked = true;
      holeRadio.dispatchEvent(new Event('change', { bubbles: true }));
      expect(item.getAttribute('aria-label')).toMatch(/Circle 1.*Cut out/);

      ws._root.querySelector('[data-action="reset"]').click();

      const after = ws._root.querySelector('.svg-prep-object');
      expect(after.getAttribute('aria-label')).toMatch(/Circle 1.*On/);
      expect(after.getAttribute('aria-label')).not.toMatch(/role:/);

      ws.destroy();
    });
  });

  describe('global warnings', () => {
    it('renders global warnings from the analysis', () => {
      const analysis = makeAnalysis(1, {
        globalWarnings: [
          'Stroked path ignored',
          'Elements inside <defs> skipped',
        ],
      });
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, analysis);

      const warningRegion = ws._root.querySelector('.svg-prep-warnings');
      const items = warningRegion.querySelectorAll('li');
      expect(items.length).toBe(2);
      expect(items[0].textContent).toBe('Stroked path ignored');

      ws.destroy();
    });

    it('clears warnings when analysis has none', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1, { globalWarnings: ['test'] }));
      ws.close();
      ws.open(SIMPLE_SVG, makeAnalysis(1));

      const warningRegion = ws._root.querySelector('.svg-prep-warnings');
      expect(warningRegion.querySelectorAll('li').length).toBe(0);

      ws.destroy();
    });
  });

  describe('role change', () => {
    it('updates aria-label when a role radio is changed', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));

      const item = ws._root.querySelector('.svg-prep-object');
      const radios = item.querySelectorAll('input[type="radio"]');

      // Change from foreground to hole
      const holeRadio = Array.from(radios).find((r) => r.value === 'hole');
      holeRadio.checked = true;
      holeRadio.dispatchEvent(new Event('change', { bubbles: true }));

      expect(item.getAttribute('aria-label')).toMatch(/Cut out/);

      ws.destroy();
    });

    it('says in the ARIA live region how many shapes are On after a role change', async () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));
      await ws.whenReady();

      const radios = ws._root.querySelectorAll('input[type="radio"]');
      const ignoreRadio = Array.from(radios).find((r) => r.value === 'ignore');
      ignoreRadio.checked = true;
      ignoreRadio.dispatchEvent(new Event('change', { bubbles: true }));

      await ws.whenCombined();
      const liveRegion = ws._root.querySelector(
        '[aria-live="polite"][aria-atomic="true"]'
      );
      expect(liveRegion).toBeTruthy();
      expect(liveRegion.textContent).toBe('No shapes included. The preview is empty.');

      ws.destroy();
    });
  });

  describe('fullscreen', () => {
    it('adds fullscreen class and shows backdrop on openFullscreen', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));
      ws.openFullscreen();

      expect(ws._root.classList.contains('svg-prep-fullscreen')).toBe(true);

      const backdrop = ws._refs.backdrop;
      expect(backdrop.classList.contains('hidden')).toBe(false);
      expect(backdrop.getAttribute('aria-hidden')).toBe('false');

      ws.destroy();
    });

    it('portals root and backdrop to document.body on openFullscreen', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));
      ws.openFullscreen();

      expect(ws._root.parentNode).toBe(document.body);
      expect(ws._refs.backdrop.parentNode).toBe(document.body);

      ws.destroy();
    });

    it('returns root and backdrop to container on closeFullscreen', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));
      ws.openFullscreen();
      ws.closeFullscreen();

      expect(ws._root.parentNode).toBe(container);
      expect(ws._refs.backdrop.parentNode).toBe(container);

      ws.destroy();
    });

    it('close() returns portalled elements to container', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));
      ws.openFullscreen();
      ws.close();

      expect(ws._root.parentNode).toBe(container);
      expect(ws._refs.backdrop.parentNode).toBe(container);

      ws.destroy();
    });

    it('creates a focus trap on openFullscreen', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));
      ws.openFullscreen();

      expect(createDocumentFocusTrap).toHaveBeenCalledWith(
        ws._root,
        expect.objectContaining({ onEscape: expect.any(Function) })
      );
      expect(mockTrapActivate).toHaveBeenCalled();

      ws.destroy();
    });

    it('announces fullscreen open', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));
      ws.openFullscreen();

      expect(announce).toHaveBeenCalledWith(
        'SVG editor expanded to fullscreen'
      );

      ws.destroy();
    });

    it('updates fullscreen button label on open', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));
      ws.openFullscreen();

      const btn = ws._root.querySelector('.svg-prep-fullscreen-btn');
      expect(btn.getAttribute('aria-label')).toBe('Exit fullscreen');

      ws.destroy();
    });

    it('removes fullscreen class and hides backdrop on closeFullscreen', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));
      ws.openFullscreen();
      ws.closeFullscreen();

      expect(ws._root.classList.contains('svg-prep-fullscreen')).toBe(false);

      const backdrop = ws._refs.backdrop;
      expect(backdrop.classList.contains('hidden')).toBe(true);
      expect(backdrop.getAttribute('aria-hidden')).toBe('true');

      ws.destroy();
    });

    it('deactivates the focus trap on closeFullscreen', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));
      ws.openFullscreen();
      ws.closeFullscreen();

      expect(mockTrapDeactivate).toHaveBeenCalled();

      ws.destroy();
    });

    it('announces fullscreen close', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));
      ws.openFullscreen();
      ws.closeFullscreen();

      expect(announce).toHaveBeenCalledWith('Exited fullscreen SVG editor');

      ws.destroy();
    });

    it('restores fullscreen button label on close', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));
      ws.openFullscreen();
      ws.closeFullscreen();

      const btn = ws._root.querySelector('.svg-prep-fullscreen-btn');
      expect(btn.getAttribute('aria-label')).toBe('Open fullscreen');

      ws.destroy();
    });

    it('openFullscreen is a no-op when workspace is closed', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.openFullscreen();

      expect(createDocumentFocusTrap).not.toHaveBeenCalled();
      expect(ws._root.classList.contains('svg-prep-fullscreen')).toBe(false);

      ws.destroy();
    });

    it('openFullscreen is a no-op when already fullscreen', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));
      ws.openFullscreen();

      vi.clearAllMocks();
      ws.openFullscreen();

      expect(createDocumentFocusTrap).not.toHaveBeenCalled();

      ws.destroy();
    });

    it('close() exits fullscreen automatically', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));
      ws.openFullscreen();
      ws.close();

      expect(mockTrapDeactivate).toHaveBeenCalled();
      expect(ws._root.classList.contains('svg-prep-fullscreen')).toBe(false);

      ws.destroy();
    });
  });

  describe('keyboard handling', () => {
    it('Escape closes the editor when not fullscreen', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));

      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
      });
      ws._root.dispatchEvent(event);

      expect(ws._root.hidden).toBe(true);

      ws.destroy();
    });

    it('Escape exits fullscreen when fullscreen is active', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));
      ws.openFullscreen();

      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
      });
      ws._root.dispatchEvent(event);

      expect(ws._root.classList.contains('svg-prep-fullscreen')).toBe(false);
      expect(ws._root.hidden).toBe(false);

      ws.destroy();
    });
  });

  describe('close button', () => {
    it('close button closes the editor', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));

      const closeBtn = ws._root.querySelector('.svg-prep-close-btn');
      closeBtn.click();

      expect(ws._root.hidden).toBe(true);

      ws.destroy();
    });
  });

  describe('fullscreen button', () => {
    it('fullscreen button opens fullscreen', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));

      const fsBtn = ws._root.querySelector('.svg-prep-fullscreen-btn');
      fsBtn.click();

      expect(ws._root.classList.contains('svg-prep-fullscreen')).toBe(true);

      ws.destroy();
    });

    it('fullscreen button toggles: second click exits fullscreen', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));

      const fsBtn = ws._root.querySelector('.svg-prep-fullscreen-btn');
      fsBtn.click();
      expect(ws._root.classList.contains('svg-prep-fullscreen')).toBe(true);

      fsBtn.click();
      expect(ws._root.classList.contains('svg-prep-fullscreen')).toBe(false);
      expect(ws._root.hidden).toBe(false);

      ws.destroy();
    });

    it('fullscreen button re-enters fullscreen after toggle cycle', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));

      const fsBtn = ws._root.querySelector('.svg-prep-fullscreen-btn');
      fsBtn.click();
      fsBtn.click();
      fsBtn.click();
      expect(ws._root.classList.contains('svg-prep-fullscreen')).toBe(true);

      ws.destroy();
    });
  });

  describe('backdrop click-to-close', () => {
    it('clicking backdrop closes fullscreen', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));
      ws.openFullscreen();

      const backdrop = ws._refs.backdrop;
      backdrop.click();

      expect(ws._root.classList.contains('svg-prep-fullscreen')).toBe(false);
      expect(backdrop.classList.contains('hidden')).toBe(true);
      expect(ws._root.hidden).toBe(false);

      ws.destroy();
    });

    it('clicking backdrop does nothing when not fullscreen', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));

      ws._refs.backdrop.click();

      expect(ws._root.hidden).toBe(false);
      expect(ws._root.classList.contains('svg-prep-fullscreen')).toBe(false);

      ws.destroy();
    });
  });

  describe('footer buttons', () => {
    it('Apply closes the editor', async () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));
      await ws.whenReady();

      const applyBtn = ws._root.querySelector('[data-action="apply"]');
      applyBtn.click();

      expect(ws._root.hidden).toBe(true);

      ws.destroy();
    });

    it('Keep original clears result and closes', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));

      const keepBtn = ws._root.querySelector('[data-action="keep"]');
      keepBtn.click();

      expect(ws._root.hidden).toBe(true);
      expect(ws.getResult()).toBe(null);

      ws.destroy();
    });

    it('Reset announces reset via the live region', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));

      const resetBtn = ws._root.querySelector('[data-action="reset"]');
      resetBtn.click();

      const liveRegion = ws._root.querySelector(
        '[aria-live="polite"][aria-atomic="true"]'
      );
      expect(liveRegion.textContent).toMatch(/reset/i);

      ws.destroy();
    });
  });

  describe('destroy', () => {
    it('removes the workspace and backdrop from the DOM', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.destroy();

      expect(container.querySelector('.svg-prep-workspace')).toBe(null);
      expect(container.querySelector('.svg-prep-fullscreen-backdrop')).toBe(
        null
      );
    });

    it('closes the workspace before destroying', () => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(1));
      ws.openFullscreen();
      ws.destroy();

      expect(mockTrapDeactivate).toHaveBeenCalled();
      expect(container.querySelector('.svg-prep-workspace')).toBe(null);
    });
  });

  describe('getResult', () => {
    it('returns null when no result has been set', () => {
      const ws = createSvgPrepWorkspace(container);
      expect(ws.getResult()).toBe(null);
      ws.destroy();
    });
  });
});

describe('describeElement', () => {
  function makeEl(tag, attrs = {}) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
    return el;
  }

  it('describes a circle, without the numbers of its file', () => {
    expect(describeElement(makeEl('circle', { r: '20' }), 0)).toBe('Circle 1');
  });

  it('describes an ellipse', () => {
    expect(describeElement(makeEl('ellipse', { rx: '10', ry: '5' }), 1)).toBe(
      'Ellipse 2'
    );
  });

  it('describes a rectangle', () => {
    expect(
      describeElement(makeEl('rect', { width: '30', height: '40' }), 2)
    ).toBe('Rectangle 3');
  });

  it('describes a polygon', () => {
    expect(describeElement(makeEl('polygon'), 0)).toBe('Polygon 1');
  });

  it('describes a path as a shape, a word that says something to everybody', () => {
    expect(describeElement(makeEl('path'), 4)).toBe('Shape 5');
  });

  it('describes unknown tags as Shape', () => {
    expect(describeElement(makeEl('g'), 0)).toBe('Shape 1');
  });
});

describe('how large a shape is, and where', () => {
  const DRAWING = { minX: 100, minY: 50, maxX: 400, maxY: 350 };
  const at = (x, y, w, h = w) => ({ minX: 100 + x, minY: 50 + y, maxX: 100 + x + w, maxY: 50 + y + h });

  it('is one of nine places, by the middle of the shape', () => {
    const places = [0, 135, 270].map((y) => [0, 135, 270].map((x) => sizeAndPlace(at(x, y, 30), DRAWING)));
    expect(places).toEqual([
      ['Small, top left', 'Small, top', 'Small, top right'],
      ['Small, left', 'Small, middle', 'Small, right'],
      ['Small, bottom left', 'Small, bottom', 'Small, bottom right'],
    ]);
  });

  it('is large over a half and small under a quarter, by the longer side', () => {
    expect(sizeAndPlace(at(0, 0, 72), DRAWING)).toBe('Small, top left');
    expect(sizeAndPlace(at(0, 0, 75), DRAWING)).toBe('Medium, top left');
    expect(sizeAndPlace(at(0, 0, 153), DRAWING)).toBe('Large');
    expect(sizeAndPlace(at(140, 0, 2, 200), DRAWING)).toBe('Large');
  });

  it('gives each quarter of a drawing its corner, with a rounding in its outline too', () => {
    const quarters = [0, 150].flatMap((y) => [0, 150].map((x) => sizeAndPlace(at(x, y, 150.0001), DRAWING)));
    expect(quarters).toEqual([
      'Medium, top left',
      'Medium, top right',
      'Medium, bottom left',
      'Medium, bottom right',
    ]);
  });

  it('gives each letter of a word its place, though each is as tall as the word', () => {
    const word = { minX: 0, minY: 0, maxX: 500, maxY: 80 };
    const letters = [0, 110, 220, 330, 440].map((x) =>
      sizeAndPlace({ minX: x, minY: 0, maxX: x + 60, maxY: 80 }, word)
    );
    expect(letters).toEqual([
      'Small, left',
      'Small, left',
      'Small, middle',
      'Small, right',
      'Small, right',
    ]);
  });

  it('is the nearest place for a shape beside the drawing, and none without a box', () => {
    expect(sizeAndPlace(at(-90, 400, 20), DRAWING)).toBe('Small, bottom left');
    expect(sizeAndPlace(null, DRAWING)).toBe('');
    expect(sizeAndPlace(at(0, 0, 10), null)).toBe('');
  });

  it('holds in a drawing that is one straight line', () => {
    const line = { minX: 0, minY: 5, maxX: 90, maxY: 5 };
    expect(sizeAndPlace(line, line)).toBe('Large');
    expect(sizeAndPlace({ ...line, maxX: 10 }, line)).toBe('Small, top left');
    const upright = { minX: 5, minY: 0, maxX: 5, maxY: 90 };
    expect(sizeAndPlace(upright, upright)).toBe('Large');
    expect(sizeAndPlace({ ...upright, minY: 80 }, upright)).toBe('Small, bottom left');
  });
});

describe('what a row says of its shape', () => {
  let container;
  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
  });
  afterEach(() => container.remove());

  const said = (ws) =>
    [...ws._root.querySelectorAll('.svg-prep-object')].map((row) => row.getAttribute('aria-label'));
  const open = (svg, callbacks) => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(svg, analyzeSvg(svg), callbacks);
    return ws;
  };
  const BIRD = readFileSync(resolve('tests/fixtures/svg-edit/bird-drawing.svg'), 'utf8');
  const WORDS = [
    'Rectangle 1, Off. Large',
    'Shape 2, On. Large',
    'Circle 3, On. Small, top',
    'Shape 4, On. Small, middle',
    'Shape 5, On. Small, middle',
    'Shape 6, On. Small, bottom',
    'Shape 7, On. Small, left',
  ];

  it('is its name, what it is, how large it is and where', () => {
    const ws = open(BIRD);
    expect(said(ws)).toEqual(WORDS);
    ws.destroy();
  });

  it('keeps the size and the place when shapes are turned Off, the largest too', () => {
    const ws = open(BIRD);
    for (const i of [1, 6]) {
      const off = ws._root.querySelector(`[name="svg-prep-role-${i}"][value="ignore"]`);
      off.checked = true;
      off.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const isOff = (words) => /^Shape [27],/.test(words);
    expect(said(ws)).toEqual(WORDS.map((words) => (isOff(words) ? words.replace(', On', ', Off') : words)));
    ws.destroy();
  });

  it('still counts a shape that a person turned Off once another one is removed', () => {
    const ws = open(BIRD);
    const off = ws._root.querySelector('[name="svg-prep-role-1"][value="ignore"]');
    off.checked = true;
    off.dispatchEvent(new Event('change', { bubbles: true }));
    ws._root.querySelector('[data-delete-index="3"]').click();
    // The numbers close up after a removal, and the words after the name stay.
    const words = (all) => all.map((one) => one.replace(/^[^,]+, (On|Off)\. /, ''));
    expect(words(said(ws))).toEqual(words(WORDS.filter((_, i) => i !== 3)));
    ws.destroy();
  });

  it('is by the shapes that are left once one is removed from the list', () => {
    const ws = open(BIRD);
    ws._root.querySelector('[data-delete-index="1"]').click();
    expect(said(ws).slice(1)).toEqual([
      'Circle 2, On. Small, top',
      'Shape 3, On. Small, right',
      'Shape 4, On. Small, bottom right',
      'Shape 5, On. Small, bottom right',
      'Shape 6, On. Small, top left',
    ]);
    ws.destroy();
  });

  it('is the name alone for a shape that the drawing names itself', () => {
    const ws = open(BIRD.replace('<circle ', '<circle data-name="Eye" '));
    expect(said(ws)[2]).toBe('Eye, On');
    expect(said(ws)[3]).toBe(WORDS[3]);
    // Only a name with its number at the end takes the room of the switches.
    const made = [...ws._root.querySelectorAll('.svg-prep-object-name')].map((name) =>
      name.classList.contains('svg-prep-object-name--made')
    );
    expect(made).toEqual([true, true, false, true, true, true, true]);
    ws.destroy();
  });
});

// ── Live preview, zoom, highlighting ────────────────────────────────────────

describe('source pane rendering', () => {
  it('renders source SVG inline in the source pane on open', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const sourceSvg = ws._root.querySelector('.svg-prep-source-pane svg');
    expect(sourceSvg).toBeTruthy();

    ws.destroy();
  });

  it('appends role-layer and highlight-overlay groups to the source SVG', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const sourceSvg = ws._root.querySelector('.svg-prep-source-pane svg');
    const roleLayer = sourceSvg.querySelector('g.svg-prep-role-layer');
    const overlay = sourceSvg.querySelector('g.svg-prep-overlay');
    expect(roleLayer).toBeTruthy();
    expect(overlay).toBeTruthy();
    expect(roleLayer.getAttribute('aria-hidden')).toBe('true');
    expect(overlay.getAttribute('aria-hidden')).toBe('true');
    // The overlay draws on top of the artwork and the tints, so it comes
    // after both. It is not the last child: the layer a pointer hits goes
    // above everything - the highlight is a picture and the hit layer is a
    // target, and a target under a picture is not a target.
    const kids = [...sourceSvg.children];
    expect(kids.indexOf(overlay)).toBeGreaterThan(kids.indexOf(roleLayer));
    expect(
      sourceSvg.lastElementChild.classList.contains('svg-prep-hit-layer')
    ).toBe(true);

    ws.destroy();
  });

  it('removes source SVG on close', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));
    ws.close();

    const sourceSvg = ws._root.querySelector('.svg-prep-source-pane svg');
    expect(sourceSvg).toBeFalsy();

    ws.destroy();
  });
});

// The flatten runs through the lazily loaded ring engine, so a test
// that reads the result awaits whenReady() once after open. After that the
// engine is in and every later re-render is synchronous.
describe('result pane rendering', () => {
  it('renders prepared result in the result pane on open', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));
    await ws.whenReady();

    const resultSvg = ws._root.querySelector('.svg-prep-result-pane svg');
    expect(resultSvg).toBeTruthy();

    ws.destroy();
  });

  it('result pane contains a single <path> after preparation', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));
    await ws.whenReady();

    // The result is one compound path. The picture also carries a layer of
    // invisible shapes for a pointer to hit, one per element, and counting
    // every path in the pane counts those too. What this test is about is the
    // result.
    const paths = ws._root.querySelectorAll(
      '.svg-prep-result-pane path:not(.svg-prep-hit-path)'
    );
    expect(paths.length).toBe(1);

    ws.destroy();
  });

  it('result path carries the ring flatten fill rule (nonzero)', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));
    await ws.whenReady();

    const path = ws._root.querySelector('.svg-prep-result-pane path');
    expect(path.getAttribute('fill-rule')).toBe('nonzero');

    ws.destroy();
  });

  it('getResult returns prepared SVG string after open', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));
    await ws.whenReady();

    const result = ws.getResult();
    expect(result).not.toBeNull();
    expect(result).toContain('<svg');
    expect(result).toContain('<path');

    ws.destroy();
  });

  it('removes result SVG on close', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));
    ws.close();

    const resultSvg = ws._root.querySelector('.svg-prep-result-pane svg');
    expect(resultSvg).toBeFalsy();

    ws.destroy();
  });
});

describe('role change updates result preview', () => {
  it('changing role to ignore empties the preview', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const radios = ws._root.querySelectorAll('input[type="radio"]');
    const ignoreRadio = Array.from(radios).find((r) => r.value === 'ignore');
    ignoreRadio.checked = true;
    ignoreRadio.dispatchEvent(new Event('change', { bubbles: true }));

    // The pane is never empty: the stand-in stands in for the result that
    // does not exist.
    const resultSvg = ws._root.querySelector('.svg-prep-result-pane svg');
    expect(resultSvg.classList.contains('svg-prep-standin')).toBe(true);
    expect(ws.getResult()).toBeNull();

    ws.destroy();
  });

  it('changing role from hole to foreground updates result path data', async () => {
    const ws = createSvgPrepWorkspace(container);
    const analysis = makeAnalysis(2);
    ws.open(SIMPLE_SVG, analysis);
    await ws.whenReady();

    const initialPath = ws._root.querySelector('.svg-prep-result-pane path');
    const initialD = initialPath ? initialPath.getAttribute('d') : '';

    const items = ws._root.querySelectorAll('.svg-prep-object');
    const secondRadios = items[1].querySelectorAll('input[type="radio"]');
    const fgRadio = Array.from(secondRadios).find(
      (r) => r.value === 'foreground'
    );
    fgRadio.checked = true;
    fgRadio.dispatchEvent(new Event('change', { bubbles: true }));

    const updatedPath = ws._root.querySelector('.svg-prep-result-pane path');
    const updatedD = updatedPath ? updatedPath.getAttribute('d') : '';
    expect(updatedD).not.toBe(initialD);

    ws.destroy();
  });

  it('says how many shapes are On after a role change', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));
    await ws.whenReady();

    const secondItem = ws._root.querySelector(
      '.svg-prep-object[data-index="1"]'
    );
    const radios = secondItem.querySelectorAll('input[type="radio"]');
    const fgRadio = Array.from(radios).find((r) => r.value === 'foreground');
    fgRadio.checked = true;
    fgRadio.dispatchEvent(new Event('change', { bubbles: true }));

    await ws.whenCombined();
    const liveRegion = ws._root.querySelector(
      '[aria-live="polite"][aria-atomic="true"]'
    );
    // The word a person reads on the control, not the value underneath it.
    expect(liveRegion.textContent).toBe('2 shapes are On.');

    ws.destroy();
  });

  // On a map the classes decide what prints and the map's own sentences give
  // those counts: "301 on" here once followed "19 of 301 features on".
  it('says how many shapes are On each time a drawing is opened', async () => {
    const ws = createSvgPrepWorkspace(container);
    const heard = listenTo(ws);
    for (const _ of [1, 2]) {
      ws.open(SIMPLE_SVG, makeAnalysis(2));
      await ws.whenReady();
      await ws.whenCombined();
      ws.close();
    }
    expect(heard().filter((said) => /\bOn\./.test(said))).toEqual(['1 shape is On.', '1 shape is On.']);
    ws.destroy();
  });

  it('says how many shapes are On for a drawing, and nothing for a map', async () => {
    const heardWith = async (options) => {
      const ws = createSvgPrepWorkspace(container);
      const heard = listenTo(ws);
      ws.open(SIMPLE_SVG, makeAnalysis(2), options);
      await ws.whenReady();
      await ws.whenCombined();
      const words = heard().join(' | ');
      ws.destroy();
      return words;
    };
    expect(await heardWith({})).toMatch(/1 shape is On\./);
    expect(await heardWith({ purpose: 'map' })).not.toMatch(/On\.|Preview updated/);
  });
});

describe('object list highlighting (overlay paths)', () => {
  function getOverlay(ws) {
    return ws._root.querySelector('.svg-prep-source-pane .svg-prep-overlay');
  }

  it('inserts a highlight path into the overlay on object mouseover', () => {
    const ws = createSvgPrepWorkspace(container);
    const analysis = makeAnalysis(1);
    ws.open(SIMPLE_SVG, analysis);

    const item = ws._root.querySelector('.svg-prep-object');
    item.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));

    const highlight = getOverlay(ws).querySelector('.svg-prep-highlight-path');
    expect(highlight).toBeTruthy();
    expect(highlight.getAttribute('d')).toBe(analysis.elements[0].pathData);

    ws.destroy();
  });

  it('clears the overlay on object mouseout', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const item = ws._root.querySelector('.svg-prep-object');
    item.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    item.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));

    // The overlay holds two groups of its own - what a person chose and where
    // the pointer is - so "cleared" is about the marks in it, not about the
    // groups.
    expect(
      getOverlay(ws).querySelectorAll('.svg-prep-highlight-path')
    ).toHaveLength(0);

    ws.destroy();
  });

  it('inserts a highlight path on object focusin', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const item = ws._root.querySelector('.svg-prep-object');
    item.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));

    expect(
      getOverlay(ws).querySelector('.svg-prep-highlight-path')
    ).toBeTruthy();

    ws.destroy();
  });

  it('clears the overlay on object focusout', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const item = ws._root.querySelector('.svg-prep-object');
    item.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    item.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));

    expect(
      getOverlay(ws).querySelectorAll('.svg-prep-highlight-path')
    ).toHaveLength(0);

    ws.destroy();
  });

  it('highlights the exact subpath d for each row (indexes never diverge)', () => {
    const ws = createSvgPrepWorkspace(container);
    const analysis = makeAnalysis(3);
    ws.open(SIMPLE_SVG, analysis);

    const items = ws._root.querySelectorAll('.svg-prep-object');
    items[2].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));

    const highlight = getOverlay(ws).querySelector('.svg-prep-highlight-path');
    expect(highlight.getAttribute('d')).toBe(analysis.elements[2].pathData);

    ws.destroy();
  });

  it('compound path: row N highlights subpath N of the single DOM element', () => {
    // Single <path> with 3 M subpaths, expanded into 3 descriptors that
    // all reference the same DOM element.
    const compoundSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
      '<path d="M10,10 L20,10 L20,20 Z M40,40 L50,40 L50,50 Z M70,70 L80,70 L80,80 Z" fill="black"/>' +
      '</svg>';
    const parser = new DOMParser();
    const doc = parser.parseFromString(compoundSvg, 'image/svg+xml');
    const pathEl = doc.querySelector('path');
    const subpaths = [
      'M10,10 L20,10 L20,20 Z',
      'M40,40 L50,40 L50,50 Z',
      'M70,70 L80,70 L80,80 Z',
    ];
    const analysis = {
      status: 'ready',
      confidence: 1,
      elements: subpaths.map((d, i) => ({
        element: pathEl,
        pathData: d,
        fill: 'black',
        stroke: '',
        luminance: 0,
        autoRole: 'foreground',
        subpathIndex: i,
        warnings: [],
      })),
      warnings: [],
      unsupportedFeatures: [],
      recommendation: 'pass_through',
      singleElement: false,
      isCompoundPathOnly: true,
    };

    const ws = createSvgPrepWorkspace(container);
    ws.open(compoundSvg, analysis);

    const items = ws._root.querySelectorAll('.svg-prep-object');
    expect(items.length).toBe(3);

    items[1].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    const highlight = getOverlay(ws).querySelector('.svg-prep-highlight-path');
    expect(highlight.getAttribute('d')).toBe(subpaths[1]);

    ws.destroy();
  });
});

describe('role color-coding layer and legend', () => {
  const legendWords = (ws) =>
    [...ws._root.querySelectorAll('.svg-prep-legend-item')].map((el) =>
      el.textContent.trim()
    );

  it('the legend says what the control beside it says, in both role tables', () => {
    const ws = createSvgPrepWorkspace(container);

    ws.open(SIMPLE_SVG, makeAnalysis(2));
    expect(legendWords(ws)).toEqual(['On', 'Cut out', 'Off']);

    const compoundSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
      '<path d="M10,10 L20,10 L20,20 Z M40,40 L50,40 L50,50 Z" fill="black"/>' +
      '</svg>';
    const pathEl = new DOMParser()
      .parseFromString(compoundSvg, 'image/svg+xml')
      .querySelector('path');
    ws.open(compoundSvg, {
      status: 'ready',
      confidence: 1,
      elements: ['M10,10 L20,10 L20,20 Z', 'M40,40 L50,40 L50,50 Z'].map(
        (d, i) => ({
          element: pathEl,
          pathData: d,
          fill: 'black',
          stroke: '',
          luminance: 0,
          autoRole: 'foreground',
          subpathIndex: i,
          warnings: [],
        })
      ),
      warnings: [],
      unsupportedFeatures: [],
      recommendation: 'pass_through',
      singleElement: false,
      isCompoundPathOnly: true,
    });
    // A compound path is never offered Hole, so the legend must not offer it.
    expect(legendWords(ws)).toEqual(['On', 'Off']);

    ws.destroy();
  });

  it('renders one role path per descriptor with role classes', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const layer = ws._root.querySelector('.svg-prep-role-layer');
    const paths = layer.querySelectorAll('.svg-prep-role-path');
    expect(paths.length).toBe(2);
    expect(paths[0].classList.contains('svg-prep-role--foreground')).toBe(true);
    expect(paths[1].classList.contains('svg-prep-role--hole')).toBe(true);

    ws.destroy();
  });

  it('updates the role layer when a role radio changes', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const items = ws._root.querySelectorAll('.svg-prep-object');
    const radios = items[1].querySelectorAll('input[type="radio"]');
    const ignoreRadio = Array.from(radios).find((r) => r.value === 'ignore');
    ignoreRadio.checked = true;
    ignoreRadio.dispatchEvent(new Event('change', { bubbles: true }));

    const layer = ws._root.querySelector('.svg-prep-role-layer');
    const paths = layer.querySelectorAll('.svg-prep-role-path');
    expect(paths[1].classList.contains('svg-prep-role--ignore')).toBe(true);

    ws.destroy();
  });

  it('header toggle hides the role layer and legend', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const toggle = ws._root.querySelector('.svg-prep-roles-toggle');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');

    toggle.click();

    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    const layer = ws._root.querySelector('.svg-prep-role-layer');
    expect(layer.children.length).toBe(0);
    expect(ws._refs.legendRow.hidden).toBe(true);

    toggle.click();
    expect(layer.children.length).toBe(2);
    expect(ws._refs.legendRow.hidden).toBe(false);

    ws.destroy();
  });

  it('renders a three-chip legend row', () => {
    const ws = createSvgPrepWorkspace(container);
    const chips = ws._root.querySelectorAll('.svg-prep-legend-chip');
    expect(chips.length).toBe(3);
    ws.destroy();
  });

  it('shows visible pane captions', () => {
    const ws = createSvgPrepWorkspace(container);
    const captions = ws._root.querySelectorAll('.svg-prep-pane-caption');
    expect(captions.length).toBe(2);
    expect(captions[0].textContent).toBe('Original');
    expect(captions[1].textContent).toBe('Will print as');
    ws.destroy();
  });
});

describe('zoom controls', () => {
  it('zoom in reduces the source pane viewBox', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const sourceSvg = ws._root.querySelector('.svg-prep-source-pane svg');
    const initialVB = sourceSvg.getAttribute('viewBox');
    const [, , w1] = initialVB.split(/[\s,]+/).map(Number);

    const zoomInBtn = ws._root.querySelector(
      '.svg-prep-source-pane .svg-prep-zoom-in'
    );
    zoomInBtn.click();

    const newVB = sourceSvg.getAttribute('viewBox');
    const [, , w2] = newVB.split(/[\s,]+/).map(Number);
    expect(w2).toBeLessThan(w1);

    ws.destroy();
  });

  it('zoom out expands the source pane viewBox', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const sourceSvg = ws._root.querySelector('.svg-prep-source-pane svg');
    const initialVB = sourceSvg.getAttribute('viewBox');
    const [, , w1] = initialVB.split(/[\s,]+/).map(Number);

    const zoomOutBtn = ws._root.querySelector(
      '.svg-prep-source-pane .svg-prep-zoom-out'
    );
    zoomOutBtn.click();

    const newVB = sourceSvg.getAttribute('viewBox');
    const [, , w2] = newVB.split(/[\s,]+/).map(Number);
    expect(w2).toBeGreaterThan(w1);

    ws.destroy();
  });

  it('fit restores the natural viewBox', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const sourceSvg = ws._root.querySelector('.svg-prep-source-pane svg');
    const naturalVB = sourceSvg.getAttribute('viewBox');

    const zoomInBtn = ws._root.querySelector(
      '.svg-prep-source-pane .svg-prep-zoom-in'
    );
    zoomInBtn.click();
    expect(sourceSvg.getAttribute('viewBox')).not.toBe(naturalVB);

    const fitBtn = ws._root.querySelector(
      '.svg-prep-source-pane .svg-prep-zoom-fit'
    );
    fitBtn.click();
    expect(sourceSvg.getAttribute('viewBox')).toBe(naturalVB);

    ws.destroy();
  });

  it('keyboard + zooms in on focused pane', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const sourcePane = ws._root.querySelector('.svg-prep-source-pane');
    const sourceSvg = sourcePane.querySelector('svg');
    const initialVB = sourceSvg.getAttribute('viewBox');
    const [, , w1] = initialVB.split(/[\s,]+/).map(Number);

    sourcePane.dispatchEvent(
      new KeyboardEvent('keydown', { key: '+', bubbles: true })
    );

    const [, , w2] = sourceSvg
      .getAttribute('viewBox')
      .split(/[\s,]+/)
      .map(Number);
    expect(w2).toBeLessThan(w1);

    ws.destroy();
  });

  it('keyboard - zooms out on focused pane', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const sourcePane = ws._root.querySelector('.svg-prep-source-pane');
    const sourceSvg = sourcePane.querySelector('svg');
    const initialVB = sourceSvg.getAttribute('viewBox');
    const [, , w1] = initialVB.split(/[\s,]+/).map(Number);

    sourcePane.dispatchEvent(
      new KeyboardEvent('keydown', { key: '-', bubbles: true })
    );

    const [, , w2] = sourceSvg
      .getAttribute('viewBox')
      .split(/[\s,]+/)
      .map(Number);
    expect(w2).toBeGreaterThan(w1);

    ws.destroy();
  });

  it('makes preview panes focusable with tabIndex', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const sourcePane = ws._root.querySelector('.svg-prep-source-pane');
    expect(sourcePane.tabIndex).toBe(0);

    const resultPane = ws._root.querySelector('.svg-prep-result-pane');
    expect(resultPane.tabIndex).toBe(0);

    ws.destroy();
  });
});

describe('reset behavior', () => {
  it('Reset restores radio buttons to auto-classification', () => {
    const ws = createSvgPrepWorkspace(container);
    const analysis = makeAnalysis(2);
    ws.open(SIMPLE_SVG, analysis);

    const items = ws._root.querySelectorAll('.svg-prep-object');
    const firstRadios = items[0].querySelectorAll('input[type="radio"]');
    const ignoreRadio = Array.from(firstRadios).find(
      (r) => r.value === 'ignore'
    );
    ignoreRadio.checked = true;
    ignoreRadio.dispatchEvent(new Event('change', { bubbles: true }));

    const resetBtn = ws._root.querySelector('[data-action="reset"]');
    resetBtn.click();

    const fgRadio = Array.from(firstRadios).find(
      (r) => r.value === 'foreground'
    );
    expect(fgRadio.checked).toBe(true);

    ws.destroy();
  });

  it('Reset updates the result preview', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));
    await ws.whenReady();

    const radios = ws._root.querySelectorAll('input[type="radio"]');
    const ignoreRadio = Array.from(radios).find((r) => r.value === 'ignore');
    ignoreRadio.checked = true;
    ignoreRadio.dispatchEvent(new Event('change', { bubbles: true }));

    // The pane is never empty: with every shape ignored there is no combined
    // result, and what stands in its place is the drawing itself, marked as
    // not yet combined.
    expect(
      ws._root.querySelector('.svg-prep-result-pane svg.svg-prep-standin')
    ).toBeTruthy();
    expect(ws._refs.applyBtn.disabled).toBe(true);

    const resetBtn = ws._root.querySelector('[data-action="reset"]');
    resetBtn.click();

    expect(ws._root.querySelector('.svg-prep-result-pane svg')).toBeTruthy();

    ws.destroy();
  });
});

// ── Phase 4a — Callback integration ─────────────────────────────────────

describe('open() callbacks parameter', () => {
  it('open() accepts an optional callbacks parameter', () => {
    const ws = createSvgPrepWorkspace(container);
    const onApply = vi.fn();
    ws.open(SIMPLE_SVG, makeAnalysis(1), { onApply });
    expect(ws._root.hidden).toBe(false);
    ws.destroy();
  });

  it('open() works without callbacks (backward compat)', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));
    expect(ws._root.hidden).toBe(false);
    ws.destroy();
  });
});

describe('Apply button fires onApply callback', () => {
  it('calls onApply with the prepared result on Apply', async () => {
    const onApply = vi.fn();
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1), { onApply });
    await ws.whenReady();

    const applyBtn = ws._root.querySelector('[data-action="apply"]');
    applyBtn.click();

    expect(onApply).toHaveBeenCalledTimes(1);
    const result = onApply.mock.calls[0][0];
    expect(result).toContain('<svg');
    expect(result).toContain('<path');
  });

  it('closes the editor after calling onApply', async () => {
    const onApply = vi.fn();
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1), { onApply });
    await ws.whenReady();

    ws._root.querySelector('[data-action="apply"]').click();
    expect(ws._root.hidden).toBe(true);

    ws.destroy();
  });
});

describe('Keep original fires onKeepOriginal callback', () => {
  it('calls onKeepOriginal on Keep original', () => {
    const onKeepOriginal = vi.fn();
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1), { onKeepOriginal });

    ws._root.querySelector('[data-action="keep"]').click();

    expect(onKeepOriginal).toHaveBeenCalledTimes(1);
  });

  it('clears the result before calling onKeepOriginal', () => {
    const onKeepOriginal = vi.fn();
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1), { onKeepOriginal });

    ws._root.querySelector('[data-action="keep"]').click();
    expect(ws.getResult()).toBeNull();

    ws.destroy();
  });

  it('closes the editor after calling onKeepOriginal', () => {
    const onKeepOriginal = vi.fn();
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1), { onKeepOriginal });

    ws._root.querySelector('[data-action="keep"]').click();
    expect(ws._root.hidden).toBe(true);

    ws.destroy();
  });
});

describe('Escape / close button keep the original', () => {
  it('Escape fires onKeepOriginal (close without Apply = keep original)', () => {
    const onApply = vi.fn();
    const onKeepOriginal = vi.fn();
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1), { onApply, onKeepOriginal });

    ws._root.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );

    expect(onApply).not.toHaveBeenCalled();
    expect(onKeepOriginal).toHaveBeenCalledTimes(1);
    expect(ws.getResult()).toBeNull();

    ws.destroy();
  });

  it('close button fires onKeepOriginal but never onApply', () => {
    const onApply = vi.fn();
    const onKeepOriginal = vi.fn();
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1), { onApply, onKeepOriginal });

    ws._root.querySelector('.svg-prep-close-btn').click();

    expect(onApply).not.toHaveBeenCalled();
    expect(onKeepOriginal).toHaveBeenCalledTimes(1);

    ws.destroy();
  });

  it('close after Apply does not fire onKeepOriginal', () => {
    const onKeepOriginal = vi.fn();
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1), { onKeepOriginal });

    ws._root.querySelector('[data-action="apply"]').click();

    expect(onKeepOriginal).not.toHaveBeenCalled();

    ws.destroy();
  });

  it('Keep original fires onKeepOriginal exactly once (not again on close)', () => {
    const onKeepOriginal = vi.fn();
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1), { onKeepOriginal });

    ws._root.querySelector('[data-action="keep"]').click();

    expect(onKeepOriginal).toHaveBeenCalledTimes(1);

    ws.destroy();
  });

  it('dismiss() closes without firing onKeepOriginal', () => {
    const onKeepOriginal = vi.fn();
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1), { onKeepOriginal });

    ws.dismiss();

    expect(onKeepOriginal).not.toHaveBeenCalled();
    expect(ws._root.hidden).toBe(true);

    ws.destroy();
  });
});

describe('Apply button disabled state', () => {
  it('disables Apply and shows the hint when nothing is included', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));
    await ws.whenReady();

    const applyBtn = ws._root.querySelector('[data-action="apply"]');
    expect(applyBtn.disabled).toBe(false);

    const radios = ws._root.querySelectorAll('input[type="radio"]');
    const ignoreRadio = Array.from(radios).find((r) => r.value === 'ignore');
    ignoreRadio.checked = true;
    ignoreRadio.dispatchEvent(new Event('change', { bubbles: true }));

    expect(applyBtn.disabled).toBe(true);
    expect(applyBtn.getAttribute('aria-disabled')).toBe('true');
    expect(ws._refs.applyHint.hidden).toBe(false);

    ws.destroy();
  });

  it('re-enables Apply when the preview becomes non-empty again', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));
    await ws.whenReady();

    const radios = ws._root.querySelectorAll('input[type="radio"]');
    const ignoreRadio = Array.from(radios).find((r) => r.value === 'ignore');
    const fgRadio = Array.from(radios).find((r) => r.value === 'foreground');

    ignoreRadio.checked = true;
    ignoreRadio.dispatchEvent(new Event('change', { bubbles: true }));
    fgRadio.checked = true;
    fgRadio.dispatchEvent(new Event('change', { bubbles: true }));
    // The combine follows the settle.
    await ws.whenCombined();

    const applyBtn = ws._root.querySelector('[data-action="apply"]');
    expect(applyBtn.disabled).toBe(false);
    expect(ws._refs.applyHint.hidden).toBe(true);

    ws.destroy();
  });

  it('clicking a disabled-state Apply does not fire onApply', () => {
    const onApply = vi.fn();
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1), { onApply });

    const radios = ws._root.querySelectorAll('input[type="radio"]');
    const ignoreRadio = Array.from(radios).find((r) => r.value === 'ignore');
    ignoreRadio.checked = true;
    ignoreRadio.dispatchEvent(new Event('change', { bubbles: true }));

    ws._root.querySelector('[data-action="apply"]').click();
    expect(onApply).not.toHaveBeenCalled();
    expect(ws._root.hidden).toBe(false);

    ws.destroy();
  });
});

describe('compound-path mode (Include/Exclude)', () => {
  function makeCompoundAnalysis() {
    const compoundSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
      '<path d="M10,10 L20,10 L20,20 Z M40,40 L50,40 L50,50 Z" fill="black"/>' +
      '</svg>';
    const parser = new DOMParser();
    const doc = parser.parseFromString(compoundSvg, 'image/svg+xml');
    const pathEl = doc.querySelector('path');
    return {
      svg: compoundSvg,
      analysis: {
        status: 'ready',
        confidence: 1,
        elements: ['M10,10 L20,10 L20,20 Z', 'M40,40 L50,40 L50,50 Z'].map(
          (d, i) => ({
            element: pathEl,
            pathData: d,
            fill: 'black',
            stroke: '',
            luminance: 0,
            autoRole: 'foreground',
            subpathIndex: i,
            warnings: [],
          })
        ),
        warnings: [],
        unsupportedFeatures: [],
        recommendation: 'pass_through',
        singleElement: false,
        isCompoundPathOnly: true,
      },
    };
  }

  it('renders only Include/Exclude radios for compound paths', () => {
    const { svg, analysis } = makeCompoundAnalysis();
    const ws = createSvgPrepWorkspace(container);
    ws.open(svg, analysis);

    const item = ws._root.querySelector('.svg-prep-object');
    const radios = item.querySelectorAll('input[type="radio"]');
    expect(radios.length).toBe(2);
    const values = Array.from(radios).map((r) => r.value);
    expect(values).toEqual(['foreground', 'ignore']);

    const labels = Array.from(item.querySelectorAll('fieldset label')).map(
      (l) => l.textContent
    );
    expect(labels).toEqual(['On', 'Off']);

    ws.destroy();
  });

  it('labels rows "Shape N" in compound mode', () => {
    // The wording: a person is choosing whether a shape is in the drawing,
    // not about a `d` attribute. Potrace is the default and returns one
    // compound path, so this is what a screen reader says about every traced
    // picture, not the occasional one.
    const { svg, analysis } = makeCompoundAnalysis();
    const ws = createSvgPrepWorkspace(container);
    ws.open(svg, analysis);

    const names = Array.from(
      ws._root.querySelectorAll('.svg-prep-object-name')
    ).map((n) => n.textContent);
    expect(names).toEqual(['Shape 1', 'Shape 2']);

    const labels = Array.from(
      ws._root.querySelectorAll('.svg-prep-object')
    ).map((el) => el.getAttribute('aria-label'));
    // Compound mode has its own two words: a subpath is included or excluded,
    // and "Hole" would be a lie because subpaths are concatenated, not
    // subtracted. The name reads whichever table is in force.
    expect(labels[0]).toBe('Shape 1, On. Medium, top left');

    ws.destroy();
  });

  it('excluding a subpath removes it from the result', async () => {
    const { svg, analysis } = makeCompoundAnalysis();
    const ws = createSvgPrepWorkspace(container);
    ws.open(svg, analysis);

    const items = ws._root.querySelectorAll('.svg-prep-object');
    const excludeRadio = Array.from(
      items[1].querySelectorAll('input[type="radio"]')
    ).find((r) => r.value === 'ignore');
    excludeRadio.checked = true;
    excludeRadio.dispatchEvent(new Event('change', { bubbles: true }));
    await ws.whenCombined();

    const result = ws.getResult();
    expect(result).toContain('M10,10');
    expect(result).not.toContain('M40,40');

    ws.destroy();
  });
});

describe('viewBox fallback and zoom preservation', () => {
  it('derives a viewBox from width/height when absent', () => {
    const noVbSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="100mm">' +
      '<circle cx="50" cy="50" r="40" fill="black"/></svg>';
    const ws = createSvgPrepWorkspace(container);
    ws.open(noVbSvg, makeAnalysis(1));

    const sourceSvg = ws._root.querySelector('.svg-prep-source-pane svg');
    expect(sourceSvg.getAttribute('viewBox')).toBe('0 0 200 100');

    // Zoom controls work because the derived viewBox exists
    const zoomInBtn = ws._root.querySelector(
      '.svg-prep-source-pane .svg-prep-zoom-in'
    );
    zoomInBtn.click();
    const [, , w] = sourceSvg
      .getAttribute('viewBox')
      .split(/[\s,]+/)
      .map(Number);
    expect(w).toBeLessThan(200);

    ws.destroy();
  });

  it('preserves result pane zoom across preview re-renders', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));
    await ws.whenReady();

    const zoomInBtn = ws._root.querySelector(
      '.svg-prep-result-pane .svg-prep-zoom-in'
    );
    zoomInBtn.click();

    const zoomedVB = ws._root
      .querySelector('.svg-prep-result-pane svg')
      .getAttribute('viewBox');

    // Trigger a preview re-render via a role change
    const items = ws._root.querySelectorAll('.svg-prep-object');
    const fgRadio = Array.from(
      items[1].querySelectorAll('input[type="radio"]')
    ).find((r) => r.value === 'foreground');
    fgRadio.checked = true;
    fgRadio.dispatchEvent(new Event('change', { bubbles: true }));
    await ws.whenCombined();

    const newSvg = ws._root.querySelector('.svg-prep-result-pane svg');
    expect(newSvg.getAttribute('viewBox')).toBe(zoomedVB);

    ws.destroy();
  });
});

describe('preview error handling', () => {
  it('shows an inline error instead of dying when preview generation throws', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));
    await ws.whenReady();

    // Force the next preview render to explode mid-pipeline
    const RealDOMParser = globalThis.DOMParser;
    globalThis.DOMParser = class {
      parseFromString() {
        throw new Error('boom');
      }
    };

    try {
      const items = ws._root.querySelectorAll('.svg-prep-object');
      const fgRadio = Array.from(
        items[1].querySelectorAll('input[type="radio"]')
      ).find((r) => r.value === 'foreground');
      fgRadio.checked = true;
      expect(() =>
        fgRadio.dispatchEvent(new Event('change', { bubbles: true }))
      ).not.toThrow();
      // The combine, and so the throw, comes after the settle.
      await ws.whenCombined();
    } finally {
      globalThis.DOMParser = RealDOMParser;
    }

    const errorMsg = ws._root.querySelector('.svg-prep-result-error');
    expect(errorMsg).toBeTruthy();
    expect(errorMsg.textContent).toMatch(/original will be kept/i);

    const applyBtn = ws._root.querySelector('[data-action="apply"]');
    expect(applyBtn.disabled).toBe(true);

    // Recovering: a valid change re-renders and clears the error
    const items = ws._root.querySelectorAll('.svg-prep-object');
    const holeRadio = Array.from(
      items[1].querySelectorAll('input[type="radio"]')
    ).find((r) => r.value === 'hole');
    holeRadio.checked = true;
    holeRadio.dispatchEvent(new Event('change', { bubbles: true }));
    await ws.whenCombined();

    expect(ws._root.querySelector('.svg-prep-result-error')).toBeFalsy();
    expect(applyBtn.disabled).toBe(false);

    ws.destroy();
  });
});

describe('callbacks are cleared on close', () => {
  it('does not fire stale callbacks on re-open without callbacks', () => {
    const onApply = vi.fn();
    const ws = createSvgPrepWorkspace(container);

    ws.open(SIMPLE_SVG, makeAnalysis(1), { onApply });
    ws.close();
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    ws._root.querySelector('[data-action="apply"]').click();
    expect(onApply).not.toHaveBeenCalled();

    ws.destroy();
  });
});

// ── Persistence support ─────────────────────────────────────────────────

describe('getRoleOverrides()', () => {
  it('returns current roles as an array copy', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(3));

    const overrides = ws.getRoleOverrides();
    expect(Array.isArray(overrides)).toBe(true);
    expect(overrides).toHaveLength(3);
    expect(overrides[0]).toBe('foreground');
    expect(overrides[1]).toBe('hole');
    expect(overrides[2]).toBe('hole');

    ws.destroy();
  });

  it('returns a copy that does not mutate internal state', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const overrides = ws.getRoleOverrides();
    overrides[0] = 'ignore';

    const fresh = ws.getRoleOverrides();
    expect(fresh[0]).toBe('foreground');

    ws.destroy();
  });

  it('reflects role changes made via radio buttons', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const radios = ws._root.querySelectorAll('input[type="radio"]');
    const ignoreRadio = Array.from(radios).find(
      (r) => r.name === 'svg-prep-role-0' && r.value === 'ignore'
    );
    ignoreRadio.checked = true;
    ignoreRadio.dispatchEvent(new Event('change', { bubbles: true }));

    const overrides = ws.getRoleOverrides();
    expect(overrides[0]).toBe('ignore');

    ws.destroy();
  });

  it('is callable from the onApply callback before close()', async () => {
    let capturedOverrides = null;
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2), {
      onApply: () => {
        capturedOverrides = ws.getRoleOverrides();
      },
    });
    await ws.whenReady();

    ws._root.querySelector('[data-action="apply"]').click();
    expect(capturedOverrides).toBeTruthy();
    expect(capturedOverrides[0]).toBe('foreground');

    ws.destroy();
  });
});

describe('open() with initialOverrides', () => {
  it('applies initial overrides to radio buttons', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(3), {
      initialOverrides: ['ignore', 'foreground', 'hole'],
    });

    const overrides = ws.getRoleOverrides();
    expect(overrides).toEqual(['ignore', 'foreground', 'hole']);

    const radios0 = ws._root.querySelectorAll('input[name="svg-prep-role-0"]');
    const checked0 = Array.from(radios0).find((r) => r.checked);
    expect(checked0.value).toBe('ignore');

    const radios1 = ws._root.querySelectorAll('input[name="svg-prep-role-1"]');
    const checked1 = Array.from(radios1).find((r) => r.checked);
    expect(checked1.value).toBe('foreground');

    ws.destroy();
  });

  it('updates aria-labels when applying initial overrides', () => {
    // This path must write the control's own words (Raised, Hole, Ignore),
    // not "role: ignore" or "role: foreground": a test and code that agree
    // with each other and with nothing a person reads would stay green.
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2), {
      initialOverrides: ['ignore', 'foreground'],
    });

    const items = ws._root.querySelectorAll('.svg-prep-object');
    expect(items[0].getAttribute('aria-label')).toContain('Off');
    expect(items[1].getAttribute('aria-label')).toContain('On');
    expect(items[0].getAttribute('aria-label')).not.toContain('role:');
    expect(items[1].getAttribute('aria-label')).not.toContain('role:');

    ws.destroy();
  });

  it('ignores overrides beyond the element count', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2), {
      initialOverrides: ['ignore', 'foreground', 'hole', 'foreground'],
    });

    const overrides = ws.getRoleOverrides();
    expect(overrides).toHaveLength(2);
    expect(overrides).toEqual(['ignore', 'foreground']);

    ws.destroy();
  });

  it('skips null entries in initialOverrides', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(3), {
      initialOverrides: [null, 'foreground', null],
    });

    const overrides = ws.getRoleOverrides();
    expect(overrides[0]).toBe('foreground');
    expect(overrides[1]).toBe('foreground');
    expect(overrides[2]).toBe('hole');

    ws.destroy();
  });

  it('works without initialOverrides (backward compat)', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const overrides = ws.getRoleOverrides();
    expect(overrides[0]).toBe('foreground');
    expect(overrides[1]).toBe('hole');

    ws.destroy();
  });

  it('result preview reflects initial overrides', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2), {
      initialOverrides: ['ignore', 'ignore'],
    });

    // The pane is never empty; with every shape ignored the stand-in
    // stands in and there is no result.
    const picture = ws._root.querySelector('.svg-prep-result-pane svg');
    expect(picture.classList.contains('svg-prep-standin')).toBe(true);
    expect(ws.getResult()).toBeNull();

    ws.destroy();
  });
});

// ── Phase 6b — Accessibility validation ──────────────────────────────────

describe('accessibility — screen reader landmarks', () => {
  it('workspace root is a labelled region', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    expect(ws._root.getAttribute('role')).toBe('region');
    expect(ws._root.getAttribute('aria-labelledby')).toBe('svg-prep-title');
    const title = ws._root.querySelector('#svg-prep-title');
    expect(title).toBeTruthy();
    expect(title.textContent).not.toBe('');

    ws.destroy();
  });

  it('object list is a labelled list landmark', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const list = ws._root.querySelector('.svg-prep-objects');
    expect(list.getAttribute('role')).toBe('list');
    expect(list.getAttribute('aria-label')).toBe('Shapes');

    const items = list.querySelectorAll('[role="listitem"]');
    expect(items.length).toBe(2);

    ws.destroy();
  });

  it('preview panes are named groups, and the picture inside is the image', () => {
    const ws = createSvgPrepWorkspace(container);

    const src = ws._root.querySelector('.svg-prep-source-pane');
    expect(src.getAttribute('role')).toBe('group');
    expect(src.getAttribute('aria-label')).toBe('Source SVG');

    const res = ws._root.querySelector('.svg-prep-result-pane');
    expect(res.getAttribute('role')).toBe('group');
    expect(res.getAttribute('aria-label')).toBe('Prepared result');

    // The zoom buttons are why: role="img" cannot hold focusable children.
    expect(src.querySelectorAll('button').length).toBeGreaterThan(0);
    expect(res.querySelectorAll('button').length).toBeGreaterThan(0);

    ws.destroy();
  });

  it('the live region is not a child of the object list', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const list = ws._root.querySelector('.svg-prep-objects');
    // role="list" accepts listitem children and nothing else. A live region
    // parked among them made the whole list invalid to assistive technology.
    const strays = [...list.children].filter(
      (child) => child.getAttribute('role') !== 'listitem'
    );
    expect(strays.map((el) => el.className)).toEqual([]);
    expect(ws._root.querySelector('[aria-live="polite"]')).toBeTruthy();

    ws.destroy();
  });

  it('warning region is a live status landmark', () => {
    const ws = createSvgPrepWorkspace(container);

    const w = ws._root.querySelector('.svg-prep-warnings');
    expect(w.getAttribute('role')).toBe('status');
    expect(w.getAttribute('aria-live')).toBe('polite');

    ws.destroy();
  });

  it('inline live region is polite and atomic', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const lr = ws._root.querySelector(
      '[aria-live="polite"][aria-atomic="true"]'
    );
    expect(lr).toBeTruthy();
    expect(lr.classList.contains('sr-only')).toBe(true);

    ws.destroy();
  });
});

describe('accessibility — all interactive elements have names', () => {
  it('fullscreen button has an accessible name', () => {
    const ws = createSvgPrepWorkspace(container);
    const btn = ws._root.querySelector('.svg-prep-fullscreen-btn');
    expect(btn.getAttribute('aria-label')).toBeTruthy();
    ws.destroy();
  });

  it('close button has an accessible name', () => {
    const ws = createSvgPrepWorkspace(container);
    const btn = ws._root.querySelector('.svg-prep-close-btn');
    expect(btn.getAttribute('aria-label')).toBeTruthy();
    ws.destroy();
  });

  it('all zoom buttons have accessible names', () => {
    const ws = createSvgPrepWorkspace(container);
    const zoomBtns = ws._root.querySelectorAll(
      '.svg-prep-zoom-controls button'
    );
    expect(zoomBtns.length).toBeGreaterThanOrEqual(6);

    zoomBtns.forEach((btn) => {
      expect(btn.getAttribute('aria-label')).toBeTruthy();
    });

    ws.destroy();
  });

  it('footer action buttons have visible text labels', () => {
    const ws = createSvgPrepWorkspace(container);
    const footer = ws._root.querySelector('.svg-prep-footer');
    const btns = footer.querySelectorAll('button');

    btns.forEach((btn) => {
      expect(btn.textContent.trim()).not.toBe('');
    });

    ws.destroy();
  });

  it('each radio group has a legend for screen readers', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const fieldsets = ws._root.querySelectorAll('.svg-prep-role-group');
    fieldsets.forEach((fs) => {
      const legend = fs.querySelector('legend');
      expect(legend).toBeTruthy();
      expect(legend.textContent).toMatch(/Role for/);
      expect(legend.classList.contains('sr-only')).toBe(true);
    });

    ws.destroy();
  });

  it('color swatches are hidden from screen readers', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const swatches = ws._root.querySelectorAll('.svg-prep-swatch');
    swatches.forEach((s) => {
      expect(s.getAttribute('aria-hidden')).toBe('true');
    });

    ws.destroy();
  });

  it('color swatches are non-interactive decorative elements, not checkboxes', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const swatches = ws._root.querySelectorAll('.svg-prep-swatch');
    expect(swatches.length).toBe(2);
    swatches.forEach((s) => {
      expect(s.tagName).toBe('SPAN');
      expect(s.querySelector('input')).toBeNull();
      expect(s.getAttribute('role')).toBeNull();
    });

    ws.destroy();
  });

  it('backdrop is marked aria-hidden when shown and hidden', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const backdrop = ws._refs.backdrop;
    expect(backdrop.getAttribute('aria-hidden')).toBe('true');

    ws.openFullscreen();
    expect(backdrop.getAttribute('aria-hidden')).toBe('false');

    ws.closeFullscreen();
    expect(backdrop.getAttribute('aria-hidden')).toBe('true');

    ws.destroy();
  });
});

describe('accessibility — keyboard walkthrough', () => {
  it('Tab goes to a shape that is On, and Up and Down reach every shape', () => {
    const ws = createSvgPrepWorkspace(container);
    const svg = readFileSync(resolve('tests/fixtures/svg-edit/bird-drawing.svg'), 'utf8');
    ws.open(svg, analyzeSvg(svg));
    const items = [...ws._root.querySelectorAll('.svg-prep-object')];
    const wayIn = () => items.findIndex((item) => item.tabIndex === 0);
    // The first row is the page behind the bird, which is Off.
    expect(wayIn()).toBe(1);
    items[1].focus();
    const press = (key) =>
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    press('ArrowUp');
    expect(document.activeElement).toBe(items[0]);
    for (let i = 1; i < items.length; i++) {
      press('ArrowDown');
      expect(document.activeElement).toBe(items[i]);
    }
    // Choosing a shape, and walking to it on the picture, make it the way in.
    ws.chooseRow(3);
    expect(wayIn()).toBe(3);
    ws.close();
    ws.open(svg, analyzeSvg(svg));
    expect([...ws._root.querySelectorAll('.svg-prep-object')].findIndex((item) => item.tabIndex === 0)).toBe(1);
    ws.destroy();
  });

  it('the list is described by how to get about in it, in fewer than 25 words', () => {
    const ws = createSvgPrepWorkspace(container);
    const words = ws._root.querySelector(`#${ws._refs.objects.getAttribute('aria-describedby')}`).textContent;
    expect(words).toMatch(/^Up and Down go from shape to shape\./);
    expect(words.split(' ').length).toBeLessThan(25);
    ws.destroy();
  });

  it('preview panes are keyboard-focusable for zoom shortcuts', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const srcPane = ws._root.querySelector('.svg-prep-source-pane');
    const resPane = ws._root.querySelector('.svg-prep-result-pane');
    expect(srcPane.tabIndex).toBe(0);
    expect(resPane.tabIndex).toBe(0);

    ws.destroy();
  });

  it('Escape in fullscreen exits fullscreen without closing editor', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));
    ws.openFullscreen();

    ws._root.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );

    expect(ws._root.classList.contains('svg-prep-fullscreen')).toBe(false);
    expect(ws._root.hidden).toBe(false);

    ws.destroy();
  });

  it('Escape when not fullscreen closes the editor', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    ws._root.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    );

    expect(ws._root.hidden).toBe(true);

    ws.destroy();
  });

  it('radio inputs use shared name per element for arrow-key navigation', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const group0 = ws._root.querySelectorAll('input[name="svg-prep-role-0"]');
    expect(group0.length).toBe(3);

    const group1 = ws._root.querySelectorAll('input[name="svg-prep-role-1"]');
    expect(group1.length).toBe(3);

    expect(group0[0].name).not.toBe(group1[0].name);

    ws.destroy();
  });

  it('keyboard = key zooms in on focused source pane', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const sourcePane = ws._root.querySelector('.svg-prep-source-pane');
    const svg = sourcePane.querySelector('svg');
    const [, , w1] = svg
      .getAttribute('viewBox')
      .split(/[\s,]+/)
      .map(Number);

    sourcePane.dispatchEvent(
      new KeyboardEvent('keydown', { key: '=', bubbles: true })
    );

    const [, , w2] = svg
      .getAttribute('viewBox')
      .split(/[\s,]+/)
      .map(Number);
    expect(w2).toBeLessThan(w1);

    ws.destroy();
  });
});

describe('accessibility — focus management', () => {
  it('openFullscreen creates a focus trap', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));
    ws.openFullscreen();

    expect(createDocumentFocusTrap).toHaveBeenCalledWith(
      ws._root,
      expect.objectContaining({ onEscape: expect.any(Function) })
    );
    expect(mockTrapActivate).toHaveBeenCalledWith(
      expect.objectContaining({ initialFocus: expect.any(HTMLElement) })
    );

    ws.destroy();
  });

  it('closeFullscreen deactivates the focus trap', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));
    ws.openFullscreen();
    ws.closeFullscreen();

    expect(mockTrapDeactivate).toHaveBeenCalled();

    ws.destroy();
  });

  it('close() deactivates fullscreen trap if active', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));
    ws.openFullscreen();

    vi.clearAllMocks();
    ws.close();

    expect(mockTrapDeactivate).toHaveBeenCalled();

    ws.destroy();
  });

  it('announces lifecycle events for screen readers', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));
    expect(announce).toHaveBeenCalledWith('SVG Preparation Editor opened');

    ws.openFullscreen();
    expect(announce).toHaveBeenCalledWith('SVG editor expanded to fullscreen');

    ws.closeFullscreen();
    expect(announce).toHaveBeenCalledWith('Exited fullscreen SVG editor');

    ws.close();
    expect(announce).toHaveBeenCalledWith('SVG Preparation Editor closed');

    ws.destroy();
  });
});

// ── Fullscreen sticky layout CSS contract ────────────────────────────────
//
// jsdom does not compute styles from external CSS. These tests read the
// stylesheet source to verify the layout contract for fullscreen mode.

describe('Fullscreen sticky layout CSS contract', () => {
  let css;

  beforeAll(() => {
    css = readFileSync(resolve('src/styles/components.css'), 'utf-8');
  });

  it('fullscreen root sets overflow: hidden so only objects list scrolls', () => {
    const match = css.match(
      /\.svg-prep-workspace\.svg-prep-fullscreen\s*\{([^}]*)\}/
    );
    expect(match).not.toBeNull();
    expect(match[1]).toMatch(/overflow\s*:\s*hidden/);
  });

  it('fullscreen objects list has overflow-y: auto', () => {
    expect(css).toMatch(
      /\.svg-prep-fullscreen\s+\.svg-prep-objects\s*\{[^}]*overflow-y\s*:\s*auto/
    );
  });

  it('540px stacking media query is scoped to non-fullscreen only', () => {
    const mediaBlocks = [
      ...css.matchAll(
        /@media\s*\(\s*max-width\s*:\s*540px\s*\)\s*\{([\s\S]*?\n\})/g
      ),
    ];
    const nonFullscreenBlock = mediaBlocks.find((m) =>
      /:not\(\.svg-prep-fullscreen\)/.test(m[1])
    );
    expect(nonFullscreenBlock).toBeDefined();
  });

  it('540px fullscreen block uses compact padding with safe-area-insets', () => {
    const mediaBlocks = [
      ...css.matchAll(
        /@media\s*\(\s*max-width\s*:\s*540px\s*\)\s*\{([\s\S]*?\n\})/g
      ),
    ];
    const fullscreenBlock = mediaBlocks.find(
      (m) =>
        /\.svg-prep-fullscreen/.test(m[1]) &&
        !/\:not\(/.test(m[1].split('.svg-prep-fullscreen')[0].split('\n').pop())
    );
    expect(fullscreenBlock).toBeDefined();
    expect(fullscreenBlock[1]).toMatch(/env\(safe-area-inset-top/);
    expect(fullscreenBlock[1]).toMatch(/env\(safe-area-inset-bottom/);
  });

  it('non-fullscreen workspace preserves default overflow', () => {
    const baseMatch = css.match(/\.svg-prep-workspace\s*\{([^}]*)\}/);
    expect(baseMatch).not.toBeNull();
    expect(baseMatch[1]).not.toMatch(/overflow\s*:\s*hidden/);
  });
});

// ── Offset input unit tests ──────────────────────────────────────────────

describe('offset inputs (flag disabled)', () => {
  it('does not render offset inputs when flag is disabled', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const inputs = ws._root.querySelectorAll('.svg-prep-offset-input');
    expect(inputs.length).toBe(0);

    ws.destroy();
  });

  it('design-width group is hidden when flag is disabled', () => {
    const ws = createSvgPrepWorkspace(container);

    const group = ws._root.querySelector('.svg-prep-design-width');
    expect(group.hidden).toBe(true);

    ws.destroy();
  });
});

describe('offset inputs (flag enabled)', () => {
  beforeEach(() => {
    isEnabled.mockReturnValue(true);
  });
  afterEach(() => {
    isEnabled.mockReturnValue(false);
  });

  it('renders an offset input per element', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(3));

    const inputs = ws._root.querySelectorAll('.svg-prep-offset-input');
    expect(inputs.length).toBe(3);

    ws.destroy();
  });

  it('offset input has correct type, range, and step', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const input = ws._root.querySelector('.svg-prep-offset-input');
    expect(input.type).toBe('number');
    expect(input.min).toBe('-2');
    expect(input.max).toBe('2');
    // 0.05 mm, a step fine enough to be useful.
    expect(input.step).toBe('0.05');
    expect(input.value).toBe('0');

    ws.destroy();
  });

  it('offset input has aria-label including element name and units', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const input = ws._root.querySelector('.svg-prep-offset-input');
    expect(input.getAttribute('aria-label')).toMatch(/Offset for .+ \(mm\)/);
    expect(input.closest('label').textContent).toBe('Offsetmm');

    ws.destroy();
  });

  it('offset input starts disabled when autoRole is "ignore"', () => {
    const analysis = makeAnalysis(2);
    analysis.elements[1].autoRole = 'ignore';
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, analysis);

    const items = ws._root.querySelectorAll('.svg-prep-object');
    const secondInput = items[1].querySelector('.svg-prep-offset-input');
    expect(secondInput.disabled).toBe(true);

    const firstInput = items[0].querySelector('.svg-prep-offset-input');
    expect(firstInput.disabled).toBe(false);

    ws.destroy();
  });

  it('disables offset input when role changes to "ignore"', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const item = ws._root.querySelector('.svg-prep-object');
    const ignoreRadio = Array.from(
      item.querySelectorAll('input[type="radio"]')
    ).find((r) => r.value === 'ignore');
    ignoreRadio.checked = true;
    ignoreRadio.dispatchEvent(new Event('change', { bubbles: true }));

    const offsetInput = item.querySelector('.svg-prep-offset-input');
    expect(offsetInput.disabled).toBe(true);

    ws.destroy();
  });

  it('re-enables offset input when role changes back from "ignore"', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const item = ws._root.querySelector('.svg-prep-object');
    const radios = item.querySelectorAll('input[type="radio"]');
    const ignoreRadio = Array.from(radios).find((r) => r.value === 'ignore');
    const fgRadio = Array.from(radios).find((r) => r.value === 'foreground');

    ignoreRadio.checked = true;
    ignoreRadio.dispatchEvent(new Event('change', { bubbles: true }));

    fgRadio.checked = true;
    fgRadio.dispatchEvent(new Event('change', { bubbles: true }));

    expect(item.querySelector('.svg-prep-offset-input').disabled).toBe(false);

    ws.destroy();
  });

  it('resets offset value to 0 when role changes to "ignore"', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const item = ws._root.querySelector('.svg-prep-object');
    const offsetInput = item.querySelector('.svg-prep-offset-input');
    offsetInput.value = '0.5';
    offsetInput.dispatchEvent(new Event('input', { bubbles: true }));

    const ignoreRadio = Array.from(
      item.querySelectorAll('input[type="radio"]')
    ).find((r) => r.value === 'ignore');
    ignoreRadio.checked = true;
    ignoreRadio.dispatchEvent(new Event('change', { bubbles: true }));

    expect(offsetInput.value).toBe('0');

    ws.destroy();
  });
});

describe('getOffsetOverrides()', () => {
  beforeEach(() => {
    isEnabled.mockReturnValue(true);
  });
  afterEach(() => {
    isEnabled.mockReturnValue(false);
  });

  it('returns initial zeros for all elements', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(3));

    expect(ws.getOffsetOverrides()).toEqual([0, 0, 0]);

    ws.destroy();
  });

  it('reflects offset changes from input events', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const inputs = ws._root.querySelectorAll('.svg-prep-offset-input');
    inputs[0].value = '0.5';
    inputs[0].dispatchEvent(new Event('input', { bubbles: true }));

    expect(ws.getOffsetOverrides()[0]).toBe(0.5);
    expect(ws.getOffsetOverrides()[1]).toBe(0);

    ws.destroy();
  });

  it('returns a copy that does not mutate internal state', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const overrides = ws.getOffsetOverrides();
    overrides[0] = 99;

    expect(ws.getOffsetOverrides()[0]).toBe(0);

    ws.destroy();
  });

  it('is callable from the onApply callback before close', async () => {
    let capturedOffsets = null;
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2), {
      onApply: () => {
        capturedOffsets = ws.getOffsetOverrides();
      },
    });
    await ws.whenReady();

    const inputs = ws._root.querySelectorAll('.svg-prep-offset-input');
    inputs[0].value = '1.0';
    inputs[0].dispatchEvent(new Event('input', { bubbles: true }));

    ws._root.querySelector('[data-action="apply"]').click();
    expect(capturedOffsets).toEqual([1.0, 0]);

    ws.destroy();
  });
});

describe('open() with initialOffsets', () => {
  beforeEach(() => {
    isEnabled.mockReturnValue(true);
  });
  afterEach(() => {
    isEnabled.mockReturnValue(false);
  });

  it('applies initial offsets to input values', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(3), {
      initialOffsets: [0.5, -0.3, 0],
    });

    const inputs = ws._root.querySelectorAll('.svg-prep-offset-input');
    expect(inputs[0].value).toBe('0.5');
    expect(inputs[1].value).toBe('-0.3');
    expect(inputs[2].value).toBe('0');

    ws.destroy();
  });

  it('getOffsetOverrides reflects initial offsets', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2), {
      initialOffsets: [1.0, -0.5],
    });

    expect(ws.getOffsetOverrides()).toEqual([1.0, -0.5]);

    ws.destroy();
  });

  it('ignores non-finite values in initialOffsets', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(3), {
      initialOffsets: [NaN, null, undefined],
    });

    expect(ws.getOffsetOverrides()).toEqual([0, 0, 0]);

    ws.destroy();
  });

  it('works without initialOffsets (backward compat)', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    expect(ws.getOffsetOverrides()).toEqual([0, 0]);

    ws.destroy();
  });
});

describe('design-width input', () => {
  beforeEach(() => {
    isEnabled.mockReturnValue(true);
  });
  afterEach(() => {
    isEnabled.mockReturnValue(false);
  });

  it('renders with default value of 14', () => {
    const ws = createSvgPrepWorkspace(container);

    const input = ws._root.querySelector('.svg-prep-design-width-input');
    expect(input).toBeTruthy();
    expect(input.value).toBe('14');

    ws.destroy();
  });

  it('has correct type and constraints', () => {
    const ws = createSvgPrepWorkspace(container);

    const input = ws._root.querySelector('.svg-prep-design-width-input');
    expect(input.type).toBe('number');
    expect(input.min).toBe('1');
    expect(input.max).toBe('200');
    expect(input.step).toBe('1');

    ws.destroy();
  });

  it('design-width group is visible when flag is enabled', () => {
    const ws = createSvgPrepWorkspace(container);

    const group = ws._root.querySelector('.svg-prep-design-width');
    expect(group.hidden).toBe(false);

    ws.destroy();
  });

  it('has a label with "mm" unit suffix', () => {
    const ws = createSvgPrepWorkspace(container);

    const unit = ws._root.querySelector('.svg-prep-design-width-unit');
    expect(unit).toBeTruthy();
    expect(unit.textContent).toBe('mm');

    ws.destroy();
  });
});

describe('Reset restores offsets', () => {
  beforeEach(() => {
    isEnabled.mockReturnValue(true);
  });
  afterEach(() => {
    isEnabled.mockReturnValue(false);
  });

  it('Reset clears offset values to zero', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const inputs = ws._root.querySelectorAll('.svg-prep-offset-input');
    inputs[0].value = '1.5';
    inputs[0].dispatchEvent(new Event('input', { bubbles: true }));

    ws._root.querySelector('[data-action="reset"]').click();

    expect(inputs[0].value).toBe('0');
    expect(ws.getOffsetOverrides()).toEqual([0, 0]);

    ws.destroy();
  });

  it('Reset re-enables offset inputs disabled by ignore role', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));

    const item = ws._root.querySelector('.svg-prep-object');
    const ignoreRadio = Array.from(
      item.querySelectorAll('input[type="radio"]')
    ).find((r) => r.value === 'ignore');
    ignoreRadio.checked = true;
    ignoreRadio.dispatchEvent(new Event('change', { bubbles: true }));

    expect(item.querySelector('.svg-prep-offset-input').disabled).toBe(true);

    ws._root.querySelector('[data-action="reset"]').click();

    expect(item.querySelector('.svg-prep-offset-input').disabled).toBe(false);

    ws.destroy();
  });
});

/**
 * Removing shapes from the list, not just from the output.
 *
 * The sharp edge here is not the deleting, it is what deleting does to
 * everything that is keyed by position: the rows' data-index, the radio group
 * names, the roles and offsets arrays, and above all the saved
 * prepOverrides / prepOffsets. The editor reopens on the raw SVG and
 * re-analyses it, so a saved role array that is positional against the
 * post-delete list would be applied to the wrong shapes on the next visit.
 */
describe('deleting shapes from the list', () => {
  const openWith = (ws, count, callbacks = {}) => {
    const analysis = makeAnalysis(count);
    ws.open(SIMPLE_SVG, analysis, callbacks);
    return analysis;
  };
  const rows = (ws) => ws._root.querySelectorAll('.svg-prep-object');
  const deleteRow = (ws, i) =>
    ws._root
      .querySelector(`.svg-prep-object-delete[data-delete-index="${i}"]`)
      .click();

  it('a row delete removes exactly that row and renumbers the rest', () => {
    const ws = createSvgPrepWorkspace(container);
    openWith(ws, 5);
    expect(rows(ws).length).toBe(5);

    deleteRow(ws, 1);

    const after = rows(ws);
    expect(after.length).toBe(4);
    // Renumbered with no gaps: a stale data-index is how a radio in one row
    // ends up driving another.
    expect(Array.from(after).map((r) => r.dataset.index)).toEqual([
      '0',
      '1',
      '2',
      '3',
    ]);
    ws.destroy();
  });

  it('keeps the surviving roles with their own shapes, not their old slots', () => {
    const ws = createSvgPrepWorkspace(container);
    openWith(ws, 4, {
      initialOverrides: ['foreground', 'hole', 'ignore', 'hole'],
    });

    deleteRow(ws, 1); // the 'hole' at index 1 goes

    const checked = Array.from(rows(ws)).map(
      (r) => r.querySelector('input[type="radio"]:checked').value
    );
    expect(checked).toEqual(['foreground', 'ignore', 'hole']);
    ws.destroy();
  });

  it('saves roles against the original indices, so a reopen lands them right', () => {
    const ws = createSvgPrepWorkspace(container);
    openWith(ws, 4, {
      initialOverrides: ['foreground', 'hole', 'ignore', 'hole'],
    });

    deleteRow(ws, 1);

    // Position 1 in the saved array is still the shape that was at position 1,
    // and it is absent because it was deleted.
    const saved = ws.getRoleOverrides();
    expect(saved[0]).toBe('foreground');
    expect(saved[1]).toBeUndefined();
    expect(saved[2]).toBe('ignore');
    expect(saved[3]).toBe('hole');
    expect(ws.getDeletedIndices()).toEqual([1]);
    ws.destroy();
  });

  it('round-trips a delete through save and reopen', () => {
    const ws = createSvgPrepWorkspace(container);
    openWith(ws, 4, {
      initialOverrides: ['foreground', 'hole', 'ignore', 'hole'],
    });
    deleteRow(ws, 1);
    const savedRoles = ws.getRoleOverrides();
    const savedDeleted = ws.getDeletedIndices();

    // Reopen on a FRESH analysis of the untouched source, the way the Edit
    // button does - four elements again, with the saved arrays applied.
    ws.open(SIMPLE_SVG, makeAnalysis(4), {
      initialOverrides: savedRoles,
      initialDeleted: savedDeleted,
    });

    expect(rows(ws).length).toBe(3);
    const checked = Array.from(rows(ws)).map(
      (r) => r.querySelector('input[type="radio"]:checked').value
    );
    expect(checked).toEqual(['foreground', 'ignore', 'hole']);
    ws.destroy();
  });

  it('reads a saved project from before deletions existed unchanged', () => {
    // prepDeleted is absent in older saves, which is exactly right: nothing
    // was deleted then, and the dense positional array still means what it did.
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(3), {
      initialOverrides: ['hole', 'foreground', 'ignore'],
    });
    expect(rows(ws).length).toBe(3);
    expect(
      Array.from(rows(ws)).map(
        (r) => r.querySelector('input[type="radio"]:checked').value
      )
    ).toEqual(['hole', 'foreground', 'ignore']);
    ws.destroy();
  });

  it('Undo delete, pressed, hands focus to Delete those rather than the page', () => {
    const ws = createSvgPrepWorkspace(container);
    openWith(ws, 4, {
      initialOverrides: ['foreground', 'hole', 'ignore', 'hole'],
    });
    deleteRow(ws, 1);
    const undoBtn = ws._root.querySelector('[data-action="undo-delete"]');
    undoBtn.focus();
    undoBtn.click();
    expect(undoBtn.disabled).toBe(true);
    expect(document.activeElement).toBe(
      ws._root.querySelector('[data-action="delete-small"]')
    );
    ws.destroy();
  });

  it('undo is one level and puts the shape back where it was', () => {
    const ws = createSvgPrepWorkspace(container);
    openWith(ws, 4, {
      initialOverrides: ['foreground', 'hole', 'ignore', 'hole'],
    });

    const undoBtn = ws._root.querySelector('[data-action="undo-delete"]');
    expect(undoBtn.disabled).toBe(true);

    deleteRow(ws, 1);
    expect(rows(ws).length).toBe(3);
    expect(undoBtn.disabled).toBe(false);

    undoBtn.click();
    expect(rows(ws).length).toBe(4);
    expect(
      Array.from(rows(ws)).map(
        (r) => r.querySelector('input[type="radio"]:checked').value
      )
    ).toEqual(['foreground', 'hole', 'ignore', 'hole']);
    expect(ws.getDeletedIndices()).toEqual([]);
    // One level only: a second undo has nothing to do.
    expect(undoBtn.disabled).toBe(true);
    ws.destroy();
  });

  it('the bulk bar lives outside the list, which takes listitems only', () => {
    // A toolbar inside role="list" is dropped from the accessibility
    // tree, so this is a placement the markup has to keep.
    const ws = createSvgPrepWorkspace(container);
    openWith(ws, 3);
    const list = ws._root.querySelector('.svg-prep-objects');
    const bar = ws._root.querySelector('.svg-prep-bulk-bar');
    expect(bar).not.toBeNull();
    expect(list.contains(bar)).toBe(false);
    expect(bar.getAttribute('role')).toBe('group');
    ws.destroy();
  });

  it('says how many shapes are left, and updates as they go', () => {
    const ws = createSvgPrepWorkspace(container);
    openWith(ws, 5);
    const count = ws._root.querySelector('.svg-prep-bulk-count');
    expect(count.textContent).toBe('5 shapes');
    deleteRow(ws, 0);
    expect(count.textContent).toBe('4 shapes');
    ws.destroy();
  });

  it('says one shape as one, not "1 shapes"', () => {
    const ws = createSvgPrepWorkspace(container);
    openWith(ws, 2);
    const heard = listenTo(ws);
    deleteRow(ws, 0);
    expect(heard().join(' | ')).toMatch(/1 shape left\./);
    ws.destroy();
  });

  it('announces the delete and the undo, with the count left', () => {
    const ws = createSvgPrepWorkspace(container);
    openWith(ws, 3);
    const heard = listenTo(ws);
    deleteRow(ws, 0);
    const deleted = heard().filter((s) => s.startsWith('Deleted'));
    expect(deleted).toHaveLength(1);
    expect(deleted[0]).toMatch(/2 shapes left/);
    expect(deleted[0]).toMatch(/Undo available/);
    ws._root.querySelector('[data-action="undo-delete"]').click();
    expect(heard().filter((s) => s === 'Undone. 3 shapes.')).toHaveLength(1);
    ws.destroy();
  });

  it('every delete control clears the 44 px target floor in its own styles', () => {
    // jsdom has no layout, so the rule is asserted where it is written rather
    // than measured - the e2e walk measures it for real. The block is cut at
    // its own closing brace: reading a fixed number of characters would let a
    // neighbouring rule's min-height satisfy this, which is a guard that
    // cannot fail.
    const css = readFileSync(
      resolve(process.cwd(), 'src/styles/components.css'),
      'utf8'
    );
    const ruleBlock = (selector) => {
      const at = css.indexOf(`${selector} {`);
      if (at === -1) return null;
      const open = css.indexOf('{', at);
      const close = css.indexOf('}', open);
      return css.slice(open, close);
    };
    for (const sel of [
      '.svg-prep-object-delete',
      '.svg-prep-bulk-btn',
      '.svg-prep-bulk-input',
    ]) {
      const block = ruleBlock(sel);
      expect(block, `${sel} must have a rule of its own`).not.toBeNull();
      expect(block, sel).toMatch(/min-height:\s*44px/);
    }
  });
});

// ── The Layer column ─────────────────────────────────────────────────────────

/** Nested squares as an analysis, outermost first. */
function makeNestedAnalysis(count = 3, outer = 100) {
  const parser = new DOMParser();
  const parts = [];
  const paths = [];
  for (let i = 0; i < count; i++) {
    const size = outer - i * (outer / (count + 1));
    const at = (outer - size) / 2;
    paths.push(
      `M ${at} ${at} L ${at + size} ${at} L ${at + size} ${at + size} ` +
        `L ${at} ${at + size} Z`
    );
    parts.push(`<path d="${paths[i]}" fill="black"/>`);
  }
  const svgString =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${outer} ${outer}">` +
    `${parts.join('')}</svg>`;
  const doc = parser.parseFromString(svgString, 'image/svg+xml');
  const els = Array.from(doc.querySelectorAll('path'));
  return {
    svgString,
    analysis: {
      status: 'needs_review',
      confidence: 0.8,
      elements: els.map((el, i) => ({
        element: el,
        pathData: paths[i],
        fill: 'black',
        stroke: '',
        luminance: 0,
        autoRole: 'foreground',
        warnings: [],
      })),
      warnings: [],
      unsupportedFeatures: [],
      recommendation: 'open_editor',
      singleElement: false,
    },
  };
}

// With layers, each row's one menu holds its layer, Cut out and Off.
const layerSelects = (ws) =>
  Array.from(ws._refs.objects.querySelectorAll('.svg-prep-choice-select'));

/** What each row's menu shows: its layer as '1' to '3', or its role. */
const layerValues = (ws) =>
  layerSelects(ws).map((s) => s.value.replace(/^layer-/, ''));

function setChoice(ws, i, value) {
  const s = layerSelects(ws)[i];
  s.value = value;
  s.dispatchEvent(new Event('change', { bubbles: true }));
}

function setLayer(ws, i, value) {
  setChoice(ws, i, `layer-${value}`);
}

/**
 * Give row `i` a role the way a person does: its button, or in a layered
 * editor its menu, where On is the layer the row already stands on.
 */
function setRole(ws, i, role) {
  const row = ws._root.querySelector(`.svg-prep-object[data-index="${i}"]`);
  const menu = row.querySelector('.svg-prep-choice-select');
  if (menu) {
    menu.value =
      role !== 'foreground'
        ? role
        : menu.value.startsWith('layer-')
          ? menu.value
          : 'layer-1';
    menu.dispatchEvent(new Event('change', { bubbles: true }));
    return;
  }
  const radio = row.querySelector(`input[type=radio][value="${role}"]`);
  radio.checked = true;
  radio.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('the Layer column', () => {
  describe('opt-in', () => {
    it('is absent for a tile that did not ask for it', () => {
      // The control case: a non-layered editor must be exactly what it was.
      const ws = createSvgPrepWorkspace(container);
      const { svgString, analysis } = makeNestedAnalysis(3);
      ws.open(svgString, analysis);
      expect(layerSelects(ws)).toHaveLength(0);
      expect(ws._refs.layerSummary.hidden).toBe(true);
      expect(ws.getLayerAssignments()).toEqual({
        layers: [],
        limit: 0,
        problems: [],
      });
    });

    it('appears when the tile opts in', () => {
      const ws = createSvgPrepWorkspace(container);
      const { svgString, analysis } = makeNestedAnalysis(3);
      ws.open(svgString, analysis, { layersEnabled: true });
      expect(layerSelects(ws)).toHaveLength(3);
      expect(ws._refs.layerSummary.hidden).toBe(false);
    });

    it('names each layer with where its surface stands, as the host says', () => {
      const ws = createSvgPrepWorkspace(container);
      const { svgString, analysis } = makeNestedAnalysis(3);
      ws.open(svgString, analysis, {
        layersEnabled: true,
        layerHeights: () => [
          { mm: 0.8, way: 'up' },
          { mm: 1.6, way: 'up' },
          { mm: 1.2, way: 'in' },
        ],
      });
      expect(
        Array.from(layerSelects(ws)[0].options).map((o) => o.textContent)
      ).toEqual([
        'Layer 1, 0.8 mm up',
        'Layer 2, 1.6 mm up',
        'Layer 3, 1.2 mm in',
        'Cut out',
        'Off',
      ]);
      const row = ws._refs.objects.querySelector(
        '.svg-prep-object[data-index="0"]'
      );
      expect(row.getAttribute('aria-label')).toMatch(/, Layer 1, 0\.8 mm up\. Large$/);

      // A model that does not say its heights: the layer stands alone.
      const plain = createSvgPrepWorkspace(container);
      plain.open(svgString, analysis, { layersEnabled: true });
      expect(
        Array.from(layerSelects(plain)[0].options).map((o) => o.textContent)
      ).toEqual(['Layer 1', 'Layer 2', 'Layer 3', 'Cut out', 'Off']);
    });

    it('offers three layers when nothing encloses anything', () => {
      const ws = createSvgPrepWorkspace(container);
      const parser = new DOMParser();
      const a = 'M 0 0 L 10 0 L 10 10 L 0 10 Z';
      const b = 'M 50 0 L 60 0 L 60 10 L 50 10 Z';
      const svgString =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
        `<path d="${a}"/><path d="${b}"/></svg>`;
      const doc = parser.parseFromString(svgString, 'image/svg+xml');
      const els = Array.from(doc.querySelectorAll('path'));
      const analysis = {
        status: 'needs_review',
        elements: els.map((el, i) => ({
          element: el,
          pathData: i === 0 ? a : b,
          fill: 'black',
          stroke: '',
          luminance: 0,
          autoRole: 'foreground',
          warnings: [],
        })),
        warnings: [],
        unsupportedFeatures: [],
        recommendation: 'open_editor',
      };
      ws.open(svgString, analysis, { layersEnabled: true });
      expect(ws.getLayerAssignments().limit).toBe(3);
      expect(ws._refs.layerSummary.textContent).toContain('3 layers');
    });
  });

  // Nesting depth decides how many layers a drawing offers and never what a
  // shape sits on. Starting rows from their depth, a 553-row logo would
  // open 394 rows on layer 2 and 158 on layer 3, and Apply would emit a
  // three-layer stack nobody built.
  describe('the starting column', () => {
    it('starts every shape on layer 1, however deep the artwork nests', () => {
      const ws = createSvgPrepWorkspace(container);
      const { svgString, analysis } = makeNestedAnalysis(3);
      ws.open(svgString, analysis, { layersEnabled: true });
      expect(layerValues(ws)).toEqual(['1', '1', '1']);
    });

    it('offers three layers whatever the artwork nests to', () => {
      const ws = createSvgPrepWorkspace(container);
      const { svgString, analysis } = makeNestedAnalysis(2);
      ws.open(svgString, analysis, { layersEnabled: true });
      for (const s of layerSelects(ws)) {
        expect(Array.from(s.options).map((o) => o.value)).toEqual([
          'layer-1',
          'layer-2',
          'layer-3',
          'hole',
          'ignore',
        ]);
      }
      expect(ws._refs.layerSummary.textContent).toContain(
        '3 layers, each with its own height on the charm.'
      );
    });

    it('says the default in the summary, and how to build a stack', () => {
      const ws = createSvgPrepWorkspace(container);
      const { svgString, analysis } = makeNestedAnalysis(3);
      ws.open(svgString, analysis, { layersEnabled: true });
      const said = ws._refs.layerSummary.textContent;
      expect(said).toContain('Every shape starts on layer 1.');
      expect(said).toContain(
        "Choose a higher layer in a shape's menu to build a stack."
      );
      expect(said).not.toContain('—');
    });

    it('drops the starting sentence once a stack is built, and says when it shows', () => {
      const ws = createSvgPrepWorkspace(container);
      const { svgString, analysis } = makeNestedAnalysis(3);
      ws.open(svgString, analysis, { layersEnabled: true });
      setLayer(ws, 1, 2);
      const said = ws._refs.layerSummary.textContent;
      expect(said).not.toContain('Every shape starts on layer 1');
      expect(said).toContain(
        '3 layers, each with its own height on the charm.'
      );
      // The charm behind the editor is the last APPLIED design, so a
      // stack that has not been applied is not on it yet.
      expect(said).toContain('Layers show on the charm after you press Apply.');
    });

    it('reports no stack until somebody builds one', () => {
      const ws = createSvgPrepWorkspace(container);
      const { svgString, analysis } = makeNestedAnalysis(3);
      ws.open(svgString, analysis, { layersEnabled: true });
      // What Apply reads: null means "leave every layer file empty", which is
      // the ordinary design with its holes cut.
      const untouched = ws.getLayerAssignments();
      expect(untouched.layers).toBeNull();
      expect(untouched.limit).toBe(3);
      expect(untouched.problems).toEqual([]);

      setLayer(ws, 1, 2);
      expect(ws.getLayerAssignments().layers).toEqual([1, 2, 1]);
    });

    it('counts a saved column above layer 1 as a stack somebody built', () => {
      const ws = createSvgPrepWorkspace(container);
      const { svgString, analysis } = makeNestedAnalysis(3);
      ws.open(svgString, analysis, {
        layersEnabled: true,
        initialLayers: [1, 2, 3],
      });
      expect(ws.getLayerAssignments().layers).toEqual([1, 2, 3]);
    });

    it('a saved column of ones is still no stack', () => {
      const ws = createSvgPrepWorkspace(container);
      const { svgString, analysis } = makeNestedAnalysis(3);
      ws.open(svgString, analysis, {
        layersEnabled: true,
        initialLayers: [1, 1, 1],
      });
      expect(ws.getLayerAssignments().layers).toBeNull();
    });

    it('forgets the stack when the editor opens on another drawing', () => {
      const ws = createSvgPrepWorkspace(container);
      const first = makeNestedAnalysis(3);
      ws.open(first.svgString, first.analysis, { layersEnabled: true });
      setLayer(ws, 1, 2);
      expect(ws.getLayerAssignments().layers).not.toBeNull();

      const second = makeNestedAnalysis(3);
      ws.open(second.svgString, second.analysis, { layersEnabled: true });
      expect(layerValues(ws)).toEqual(['1', '1', '1']);
      expect(ws.getLayerAssignments().layers).toBeNull();
    });

    it('never offers a fourth layer, whatever the artwork nests to', () => {
      const ws = createSvgPrepWorkspace(container);
      const { svgString, analysis } = makeNestedAnalysis(5);
      ws.open(svgString, analysis, { layersEnabled: true });
      expect(ws.getLayerAssignments().limit).toBe(3);
      for (const s of layerSelects(ws)) {
        expect(
          Array.from(s.options).filter((o) => o.value.startsWith('layer-'))
        ).toHaveLength(3);
      }
    });

    it('every menu carries an accessible name, and its row says what it chose', () => {
      const ws = createSvgPrepWorkspace(container);
      const { svgString, analysis } = makeNestedAnalysis(3);
      ws.open(svgString, analysis, { layersEnabled: true });
      for (const s of layerSelects(ws)) {
        expect(s.getAttribute('aria-label')).toMatch(/^Role for .+/);
      }
      setLayer(ws, 1, 2);
      const row = ws._refs.objects.querySelector(
        '.svg-prep-object[data-index="1"]'
      );
      expect(row.getAttribute('aria-label')).toMatch(/, Layer 2\. Large$/);
      // The row keeps no On / Cut out / Off buttons beside its menu.
      expect(
        ws._refs.objects.querySelectorAll('input[type="radio"]')
      ).toHaveLength(0);
    });
  });

  describe('layers are height classes, and no row is ever marked', () => {
    /**
     * Open the nested squares and build the stack, the way a person does: the
     * column starts at all ones, so the middle square is put on layer 2 and
     * the inner one on layer 3 by hand. No row can be stranded: the emission
     * writes a layer 3 shape into every layer's file and the model extrudes
     * each raised pass from below every floor, so nothing floats.
     */
    function openNested(count = 3) {
      const ws = createSvgPrepWorkspace(container);
      const { svgString, analysis } = makeNestedAnalysis(count);
      ws.open(svgString, analysis, { layersEnabled: true });
      for (let i = 1; i < count && i < 3; i++) setLayer(ws, i, i + 1);
      return ws;
    }

    it('accepts a stack that stands on itself', () => {
      const ws = openNested();
      expect(layerValues(ws)).toEqual(['1', '2', '3']);
      expect(ws.getLayerAssignments().problems).toEqual([]);
    });

    it('a layer 3 shape with nothing on layer 2 around it is not a problem: nothing floats', () => {
      const ws = openNested();
      // The middle square back on layer 1: the inner one is on layer 3 with
      // no layer 2 around it. It carries its own column from the face.
      announce.mockClear();
      setLayer(ws, 1, 1);
      expect(ws.getLayerAssignments().problems).toEqual([]);
      expect(ws._refs.objects.querySelectorAll('[aria-invalid]')).toHaveLength(
        0
      );
      expect(
        ws._refs.objects.querySelectorAll('.svg-prep-layer-note')
      ).toHaveLength(0);
      expect(ws._refs.layerSummary.textContent).not.toMatch(/different layer/);
      expect(ws._refs.layerSummary.textContent).not.toMatch(/nothing under/);
      const said = announce.mock.calls.map((c) => c[0]);
      expect(said.join(' ')).not.toMatch(/under it|different layer/);
    });

    it('never reassigns the layer the person chose', () => {
      const ws = openNested();
      setLayer(ws, 1, 1);
      expect(layerValues(ws)[2]).toBe('3');
      expect(ws.getLayerAssignments().layers[2]).toBe(3);
    });

    it('no row wears the retired warning text', () => {
      const ws = openNested();
      setLayer(ws, 1, 1);
      expect(ws._refs.objects.textContent).not.toMatch(
        /nothing under it|cut away before layer/
      );
    });
  });

  describe('working with the rest of the editor', () => {
    it('Off in the menu turns a shape off, and a layer puts it back on at that layer', () => {
      const ws = createSvgPrepWorkspace(container);
      const { svgString, analysis } = makeNestedAnalysis(3);
      ws.open(svgString, analysis, { layersEnabled: true });
      setChoice(ws, 2, 'ignore');
      expect(ws.getRoleOverrides()[2]).toBe('ignore');
      expect(layerValues(ws)[2]).toBe('ignore');
      setLayer(ws, 2, 3);
      expect(ws.getRoleOverrides()[2]).toBe('foreground');
      expect(ws.getLayerAssignments().layers[2]).toBe(3);
    });

    it('restores layers saved from a previous visit', () => {
      const ws = createSvgPrepWorkspace(container);
      const { svgString, analysis } = makeNestedAnalysis(3);
      ws.open(svgString, analysis, {
        layersEnabled: true,
        initialLayers: [1, 1, 2],
      });
      expect(layerValues(ws)).toEqual(['1', '1', '2']);
      expect(ws.getLayerAssignments().problems).toEqual([]);
    });

    it('never restores a layer past the limit', () => {
      const ws = createSvgPrepWorkspace(container);
      const { svgString, analysis } = makeNestedAnalysis(2);
      ws.open(svgString, analysis, {
        layersEnabled: true,
        initialLayers: [1, 5],
      });
      expect(layerValues(ws)[1]).toBe('3');
    });

    it('keys assignments by original index, so a delete cannot shift them', () => {
      const ws = createSvgPrepWorkspace(container);
      const { svgString, analysis } = makeNestedAnalysis(3);
      ws.open(svgString, analysis, { layersEnabled: true });
      setLayer(ws, 1, 2);
      setLayer(ws, 2, 3);
      expect(ws.getLayerAssignments().layers).toEqual([1, 2, 3]);
    });
  });
});

// One picture by default: the edited drawing is the editor, with the
// elements turning on or off in it; the original arrives beside it only
// when Compare is pressed.
describe('one picture by default', () => {
  it('opens with the original pane hidden and the edited drawing alone', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const previews = ws._root.querySelector('.svg-prep-previews');
    expect(previews.classList.contains('svg-prep-previews--single')).toBe(true);
    const sourceWrap = ws._root.querySelector('.svg-prep-pane-wrap--source');
    expect(sourceWrap).toBeTruthy();
    expect(sourceWrap.hidden).toBe(true);
    const resultWrap = ws._root.querySelector('.svg-prep-pane-wrap--result');
    expect(resultWrap).toBeTruthy();
    expect(resultWrap.hidden).toBe(false);

    ws.destroy();
  });

  it('offers Compare as an unpressed toggle in the header', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const compareBtn = ws._root.querySelector('.svg-prep-compare-btn');
    expect(compareBtn).toBeTruthy();
    expect(compareBtn.getAttribute('aria-pressed')).toBe('false');

    ws.destroy();
  });

  it('Compare shows the pair, says so, and un-pressing hides it again', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));

    const compareBtn = ws._root.querySelector('.svg-prep-compare-btn');
    const sourceWrap = ws._root.querySelector('.svg-prep-pane-wrap--source');
    const previews = ws._root.querySelector('.svg-prep-previews');

    compareBtn.click();
    expect(compareBtn.getAttribute('aria-pressed')).toBe('true');
    expect(sourceWrap.hidden).toBe(false);
    expect(previews.classList.contains('svg-prep-previews--single')).toBe(
      false
    );
    expect(announce).toHaveBeenCalledWith(
      'Comparing with the original drawing.'
    );

    compareBtn.click();
    expect(compareBtn.getAttribute('aria-pressed')).toBe('false');
    expect(sourceWrap.hidden).toBe(true);
    expect(previews.classList.contains('svg-prep-previews--single')).toBe(true);
    expect(announce).toHaveBeenCalledWith('Showing your edited drawing.');

    ws.destroy();
  });

  it('a fresh open returns to the one-picture default', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(2));
    ws._root.querySelector('.svg-prep-compare-btn').click();
    ws.close();

    ws.open(SIMPLE_SVG, makeAnalysis(1));
    const compareBtn = ws._root.querySelector('.svg-prep-compare-btn');
    const sourceWrap = ws._root.querySelector('.svg-prep-pane-wrap--source');
    expect(compareBtn.getAttribute('aria-pressed')).toBe('false');
    expect(sourceWrap.hidden).toBe(true);

    ws.destroy();
  });
});

describe('the thin-line advisory', () => {
  // Measured on nine stock icons at charm size: their outlines land between
  // 0.31 and 0.65 mm. Some print and some do not, and nothing said which.
  const px = (p10) => ({ p10, p50: p10 * 2, ridgePx: 100 });

  it('turns pixels into the millimetres this will actually print at', () => {
    // Three pixels on a 700-pixel icon is 0.06 mm on a 14 mm charm. The same
    // three pixels on a 60 mm coaster is 0.26 mm. The pixel count alone is not
    // a fact anybody can act on.
    expect(thinLineSentence(px(3), 700, 14)).toContain('about 0.06 mm');
    expect(thinLineSentence(px(3), 700, 60)).toContain('about 0.26 mm');
  });

  it('names the width it measured at, and the lever', () => {
    const said = thinLineSentence(px(10), 700, 14);
    expect(said).toBe(
      'Thin lines: about 0.20 mm at 14 mm wide. Lines under 0.5 mm may not ' +
        'print. Offset in the Design group adds twice its value to every ' +
        'line, so these need about 0.15 mm; or make the design bigger.'
    );
  });

  it('says when the width is the editor’s own default, not the model’s', () => {
    // A number the person did not choose, presented as if they had, is the
    // kind of thing that sends someone hunting for where they set it.
    expect(thinLineSentence(px(10), 700, 14, false)).toContain(
      "14 mm wide, the editor's default width"
    );
    expect(thinLineSentence(px(10), 700, 14, true)).not.toContain('default');
  });

  it('says so when there is nothing to worry about', () => {
    // 30 px on a 700 px icon at 14 mm is 0.6 mm, over the line.
    expect(thinLineSentence(px(30), 700, 14)).toBe(
      'Lines look thick enough to print.'
    );
  });

  it('the line is half a millimetre, which is what a 0.4 mm nozzle can do', () => {
    expect(THIN_LINE_MM).toBe(0.5);
    // Exactly on the line counts as thick enough: 25 px of 700 at 14 mm is
    // 0.5 mm exactly.
    expect(thinLineSentence(px(25), 700, 14)).toBe(
      'Lines look thick enough to print.'
    );
  });

  it('says nothing at all when there is no measurement', () => {
    expect(thinLineSentence(null, 700, 14)).toBe('');
    expect(thinLineSentence(px(0), 700, 14)).toBe('');
    expect(thinLineSentence(px(3), 0, 14)).toBe('');
    expect(thinLineSentence(px(3), 700, 0)).toBe('');
  });

  it('proposes and never acts: no default is changed by it', () => {
    // This is a proposal, not an action: nine icons at 0.31 to 0.65 mm means
    // a blanket offset would fatten the ones already fine.
    const said = thinLineSentence(px(3), 700, 14);
    // The dial reads "Offset"; the lever names it.
    expect(said).toContain('Offset in the Design group adds twice its value');
    expect(said).toContain('or make the design bigger');
    // Half of what the line lacks: 0.06 mm lacks 0.44, so about 0.22, in the
    // Offset's 0.05 mm steps.
    expect(said).toContain('these need about 0.25 mm');
  });
});

describe('the result pane is never empty', () => {
  // "One picture" must be built by showing, not by hiding. With the source
  // pane behind Compare, a result pane emptied above the auto budget would
  // show somebody who opened a 210-shape drawing "Will print as", an empty
  // rectangle, two zoom buttons floating in it, and a sentence telling them
  // to press a button. Small drawings combine at once, so only a large one
  // can show it.

  // Above FLATTEN_BUDGET_MS, which is the band the blank lived in. Below it
  // the editor combines on its own and the pane holds a real result.
  //
  // Each of these elements is an M and two arcs, which the estimator prices at
  // 33 ring points, so the prediction is 1.5e-3 x n x 33n and the 300 ms
  // budget falls between 77 and 78 of them. 100 is over it with room; a
  // count picked against an older budget would sit under this one, so the
  // drawing has to move with the budget.
  const ABOVE_BUDGET = 100;

  it('shows the drawing where the combined result will go', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(ABOVE_BUDGET));

    const pane = ws._root.querySelector('.svg-prep-result-pane');
    const picture = pane.querySelector('svg');
    expect(picture).not.toBeNull();
    expect(picture.classList.contains('svg-prep-standin')).toBe(true);

    ws.destroy();
  });

  it('says what it is, so nobody mistakes it for the result', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(ABOVE_BUDGET));

    const picture = ws._root.querySelector('.svg-prep-result-pane svg');
    expect(picture.getAttribute('role')).toBe('img');
    // The name counts what is in the picture, because the picture is painted
    // from the roles and changes when they do. It still says plainly that this
    // is not the combined result.
    expect(picture.getAttribute('aria-label')).toMatch(
      /^The drawing as it is now: \d+ raised, \d+ holes?, \d+ left out, not yet combined$/
    );

    ws.destroy();
  });

  it('a picture in the pane is still not a result: Apply stays refused', () => {
    // The pane having something in it must not be mistaken for having a
    // result. currentResult === null is the staleness flag, and Apply and Save
    // read it, not the pane.
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(ABOVE_BUDGET));

    expect(ws._root.querySelector('.svg-prep-result-pane svg')).not.toBeNull();
    expect(ws._refs.applyBtn.disabled).toBe(true);
    expect(ws._refs.saveBtn.disabled).toBe(true);

    ws.destroy();
  });

  it('carries the role tints, so the two panes agree about every shape', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(ABOVE_BUDGET));

    const layers = ws._root.querySelectorAll('.svg-prep-role-layer');
    expect(layers.length).toBeGreaterThanOrEqual(2);
    for (const layer of layers) {
      expect(layer.querySelectorAll('.svg-prep-role-path').length).toBe(
        ABOVE_BUDGET
      );
    }

    ws.destroy();
  });

  it('the stand-in is redrawn when a change makes the result stale again', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(ABOVE_BUDGET));
    const first = ws._root.querySelector('.svg-prep-result-pane svg');
    expect(first).not.toBeNull();

    // Re-opening is what a re-trace does.
    ws.open(SIMPLE_SVG, makeAnalysis(ABOVE_BUDGET + 1));
    const second = ws._root.querySelector('.svg-prep-result-pane svg');
    expect(second).not.toBeNull();
    expect(second.classList.contains('svg-prep-standin')).toBe(true);

    ws.destroy();
  });
});

describe('the drawer breakpoint lives in two files', () => {
  it('the number in surface.js and the number in the stylesheet are the same', async () => {
    // surface.js has to choose the drawer's starting state before anything is
    // laid out, so it cannot ask the stylesheet - it repeats the number. Two
    // copies of a number drift; this is what stops them.
    const { PANEL_DRAWER_MAX_WIDTH } =
      await import('../../src/js/drawing-editor/surface.js');
    const css = readFileSync(resolve('src/styles/components.css'), 'utf-8');
    expect(css).toContain(
      `@container (max-width: ${PANEL_DRAWER_MAX_WIDTH}px)`
    );
  });
});

// ── Choosing shapes, and changing them together ─────────────────────────────
//
// Choosing shapes has to work: Delete and Ignore must act on the chosen
// shapes, Ctrl+A must choose shapes rather than page text, and the
// picture must mark the selection, not only the hover of one shape.

describe('choosing shapes and changing them together', () => {
  const rows = (ws) => [
    ...ws._refs.objects.querySelectorAll('.svg-prep-object'),
  ];
  const roleOf = (ws, i) =>
    rows(ws)[i].querySelector('input[type="radio"]:checked')?.value;
  const selectedRows = (ws) =>
    ws._refs.objects.querySelectorAll('.svg-prep-object--selected');
  const selectionPaths = (ws) =>
    ws._root.querySelectorAll('.svg-prep-selected-path');
  const clickRow = (ws, i, opts = {}) =>
    rows(ws)
      [i].querySelector('.svg-prep-object-name')
      .dispatchEvent(new MouseEvent('click', { bubbles: true, ...opts }));
  /** A press, as the browser delivers it: from a target, bubbling. */
  const press = (target, key, opts = {}) => {
    const e = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...opts,
    });
    target.dispatchEvent(e);
    return e;
  };

  function openThree() {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(3));
    return ws;
  }

  // One region speaks for the editor, so a preview landing after a newer
  // sentence would replace it; the newest sentence stands and the preview
  // still paints.
  describe('the newest sentence stands', () => {
    const settle = () =>
      new Promise((resolve) => setTimeout(resolve, COMBINE_SETTLE_MS + 30));
    const nextTask = () => Promise.resolve();
    const applyOn = (ws) =>
      !ws._root.querySelector('[data-action="apply"]').disabled;

    it('a choice made before the first preview lands is not spoken over', async () => {
      const ws = openThree();
      const heard = listenTo(ws);
      // A press is its own task, after the one that opened the editor.
      await nextTask();
      press(rows(ws)[0], 'a', { ctrlKey: true });
      await ws.whenReady();
      await ws.whenCombined();
      expect(heard()).toEqual(['All 3 shapes selected.']);
      expect(applyOn(ws)).toBe(true);
      ws.destroy();
    });

    it('a change that says how things are is the only message, and the preview is silent', async () => {
      const ws = openThree();
      await ws.whenReady();
      await ws.whenCombined();
      clickRow(ws, 1);
      const heard = listenTo(ws);
      press(rows(ws)[1], 'Delete');
      await settle();
      await ws.whenCombined();
      expect(heard()).toEqual(['Circle 2, Off. 1 shape is On.']);
      expect(applyOn(ws)).toBe(true);
      ws.destroy();
    });

    it('a preview with a long wait still says that it is there', async () => {
      const ws = openThree();
      await ws.whenReady();
      await ws.whenCombined();
      const heard = listenTo(ws);
      const asked = performance.now();
      press(rows(ws)[1], 'Delete');
      const clock = vi.spyOn(performance, 'now').mockReturnValue(asked + 5000);
      await settle();
      await ws.whenCombined();
      clock.mockRestore();
      expect(heard()).toEqual(['Circle 2, Off. 1 shape is On.', 'Preview updated.']);
      ws.destroy();
    });

    // The radio says "Off" itself, so what follows is the count alone, and
    // the same count is not said twice.
    it('a radio is followed by the count, or by the preview when the count is the same', async () => {
      const ws = openThree();
      await ws.whenReady();
      await ws.whenCombined();
      const heard = listenTo(ws);
      const choose = async (i, role) => {
        const radio = ws._root.querySelector(`[name="svg-prep-role-${i}"][value="${role}"]`);
        radio.checked = true;
        radio.dispatchEvent(new Event('change', { bubbles: true }));
        await settle();
        await ws.whenCombined();
      };
      await choose(2, 'foreground');
      await choose(1, 'ignore');
      await choose(2, 'ignore');
      expect(heard()).toEqual(['2 shapes are On.', 'Preview updated.', '1 shape is On.']);
      ws.destroy();
    });

    it('nothing left On is said once, by the change', async () => {
      const ws = openThree();
      await ws.whenReady();
      await ws.whenCombined();
      press(rows(ws)[0], 'a', { ctrlKey: true });
      const heard = listenTo(ws);
      press(rows(ws)[0], 'Delete');
      await settle();
      await ws.whenCombined();
      expect(heard()).toEqual(['3 shapes, Off. No shapes are On.']);
      ws.destroy();
    });

    it('a choice made while a change waits for its preview is not spoken over', async () => {
      const ws = openThree();
      await ws.whenReady();
      await ws.whenCombined();
      clickRow(ws, 1);
      const heard = listenTo(ws);
      press(rows(ws)[1], 'Delete');
      await nextTask();
      press(rows(ws)[0], 'a', { ctrlKey: true });
      await settle();
      await ws.whenCombined();
      expect(heard().at(-1)).toBe('All 3 shapes selected.');
      expect(heard()).toHaveLength(2);
      expect(applyOn(ws)).toBe(true);
      ws.destroy();
    });
  });

  it('paints every selected shape on the picture, not just the rows', () => {
    const ws = openThree();
    clickRow(ws, 0);
    clickRow(ws, 2, { ctrlKey: true });

    expect(selectedRows(ws)).toHaveLength(2);
    // One outline per selected shape, in the picture.
    expect(selectionPaths(ws).length).toBeGreaterThanOrEqual(2);
    ws.destroy();
  });

  it('the hover mark and the selection do not wipe each other', () => {
    const ws = openThree();
    clickRow(ws, 0);
    expect(selectionPaths(ws).length).toBeGreaterThanOrEqual(1);

    // Moving the pointer over another row draws the hover mark...
    rows(ws)[1].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(
      ws._root.querySelectorAll('.svg-prep-highlight-path').length
    ).toBeGreaterThanOrEqual(1);
    // ...and the selection is still there.
    expect(selectionPaths(ws).length).toBeGreaterThanOrEqual(1);

    // And moving off clears the hover mark alone.
    rows(ws)[1].dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    expect(ws._root.querySelectorAll('.svg-prep-highlight-path')).toHaveLength(
      0
    );
    expect(selectionPaths(ws).length).toBeGreaterThanOrEqual(1);
    ws.destroy();
  });

  it('says one chosen shape by its name, and several by count', () => {
    const ws = openThree();
    const heard = listenTo(ws);
    clickRow(ws, 1);
    clickRow(ws, 2, { ctrlKey: true });
    clickRow(ws, 1, { ctrlKey: true });
    clickRow(ws, 2, { ctrlKey: true });
    expect(heard()).toEqual([
      'Circle 2 selected.',
      '2 of 3 shapes selected.',
      'Circle 3 selected.',
      'Nothing selected.',
    ]);
    ws.destroy();
  });

  it('a layer chosen on a row of the selection is chosen for the whole selection, and said once', () => {
    const ws = createSvgPrepWorkspace(container);
    const { svgString, analysis } = makeNestedAnalysis(3);
    ws.open(svgString, analysis, { layersEnabled: true });
    clickRow(ws, 0);
    clickRow(ws, 2, { ctrlKey: true });
    const heard = listenTo(ws);
    setLayer(ws, 2, 3);
    expect(ws.getLayerAssignments().layers).toEqual([3, 1, 3]);
    expect(heard()).toEqual(['2 shapes, Layer 3. 3 shapes are On.']);
    expect(ws.undo().now).toBe('2 shapes, Layer 1. 3 shapes are On.');
    ws.destroy();
  });

  it('Delete sets the whole selection to Ignore, and says so once', () => {
    const ws = openThree();
    clickRow(ws, 0);
    clickRow(ws, 1, { ctrlKey: true });
    const heard = listenTo(ws);

    const e = press(rows(ws)[1], 'Delete');

    expect(roleOf(ws, 0)).toBe('ignore');
    expect(roleOf(ws, 1)).toBe('ignore');
    expect(roleOf(ws, 2)).not.toBe('ignore');
    // One sentence for the whole action, not one per shape.
    const said = heard();
    expect(said).toEqual(['2 shapes, Off. No shapes are On.']);
    // One was On and one was Cut out.
    expect(ws.undo().now).toBe('2 shapes changed. 1 shape is On.');
    // And the press is spent here: the app never sees it.
    expect(e.defaultPrevented).toBe(true);
    ws.destroy();
  });

  it('Backspace does the same thing as Delete', () => {
    const ws = openThree();
    clickRow(ws, 2);
    press(rows(ws)[2], 'Backspace');
    expect(roleOf(ws, 2)).toBe('ignore');
    ws.destroy();
  });

  it('with nothing selected, Delete acts on the row a person is standing on', () => {
    const ws = openThree();
    const heard = listenTo(ws);
    press(rows(ws)[1], 'Delete');
    expect(roleOf(ws, 1)).toBe('ignore');
    expect(roleOf(ws, 0)).not.toBe('ignore');
    expect(heard()).toEqual(['Circle 2, Off. 1 shape is On.']);
    ws.destroy();
  });

  it('with nothing selected and nowhere to act, it asks rather than guessing', () => {
    const ws = openThree();
    const heard = listenTo(ws);
    press(ws._refs.objects, 'Delete');
    expect(rows(ws).some((_, i) => roleOf(ws, i) === 'ignore')).toBe(false);
    expect(heard()).toEqual(['Choose a shape first.']);
    ws.destroy();
  });

  it('Ctrl+A selects every row, and the press never reaches the page', () => {
    const ws = openThree();
    const heard = listenTo(ws);
    // What the app would hear, if the editor let the press through: 35,759
    // characters of page text going blue.
    const heardOutside = vi.fn();
    document.addEventListener('keydown', heardOutside);

    const e = press(rows(ws)[0], 'a', { ctrlKey: true });

    expect(selectedRows(ws)).toHaveLength(3);
    expect(heard()).toEqual(['All 3 shapes selected.']);
    // preventDefault is what stops the browser selecting the whole page...
    expect(e.defaultPrevented).toBe(true);
    // ...and stopPropagation is what keeps it out of the app's own shortcuts.
    expect(heardOutside).not.toHaveBeenCalled();

    document.removeEventListener('keydown', heardOutside);
    ws.destroy();
  });

  it('leaves typing alone: Delete in a number box is Delete in a number box', () => {
    const ws = openThree();
    const e = press(ws._refs.designWidthInput, 'Delete');
    expect(e.defaultPrevented).toBe(false);
    expect(rows(ws).some((_, i) => roleOf(ws, i) === 'ignore')).toBe(false);
    ws.destroy();
  });

  it('a press on the empty picture clears the selection', () => {
    const ws = openThree();
    clickRow(ws, 0);
    expect(selectedRows(ws)).toHaveLength(1);

    ws._refs.sourcePane.dispatchEvent(
      new MouseEvent('click', { bubbles: true })
    );
    expect(selectedRows(ws)).toHaveLength(0);
    expect(selectionPaths(ws)).toHaveLength(0);
    ws.destroy();
  });

  it('the bulk button says Remove from list, because Delete means Ignore', () => {
    const ws = openThree();
    clickRow(ws, 0);
    expect(ws._refs.deleteSelectedBtn.textContent).toBe('Remove from list (1)');
    // And the row menu agrees with it.
    const rowBtn = rows(ws)[0].querySelector('.svg-prep-object-delete');
    expect(rowBtn.textContent).toBe('Remove from list');
    expect(rowBtn.getAttribute('aria-label')).toMatch(
      /^Remove from list: .+$/
    );
    ws.destroy();
  });

  it('the selection mark is its own style, and survives a forced-colors theme', () => {
    // jsdom has no layout and no forced-colors mode, so the rule is asserted
    // where it is WRITTEN. What matters is that the mark is an OUTLINE (a fill
    // would argue with the role tint under it) and that a theme which throws
    // the app's colors away leaves something behind.
    const css = readFileSync(
      resolve(process.cwd(), 'src/styles/components.css'),
      'utf8'
    );
    const block = (selector) => {
      const at = css.indexOf(`${selector} {`);
      if (at === -1) return null;
      const open = css.indexOf('{', at);
      return css.slice(open, css.indexOf('}', open));
    };
    const mark = block('.svg-prep-selected-path');
    expect(
      mark,
      '.svg-prep-selected-path must have a rule of its own'
    ).not.toBeNull();
    expect(mark).toMatch(/fill:\s*none/);
    expect(mark).toMatch(/stroke:/);
    expect(mark).toMatch(/vector-effect:\s*non-scaling-stroke/);
    // And the forced-colors block names it.
    const forced = css.indexOf('@media (forced-colors: active)');
    expect(
      css.slice(forced, forced + 600),
      'a forced-colors theme must still mark the selection'
    ).toBeTruthy();
    expect(css).toMatch(
      /@media \(forced-colors: active\)[\s\S]{0,400}\.svg-prep-selected-path/
    );
  });

  it('Ignore takes the shape out of the picture at once', () => {
    // Above the combine budget the "Will print as" pane is a stand-in, painted
    // from the roles: pressing Ignore must change what a person sees, not only
    // a radio. 100 elements puts the drawing above the budget, in the band the
    // stand-in lives in, the same count the suite above uses for the same
    // reason.
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(100));

    const painted = () =>
      ws._refs.resultPane.querySelectorAll(
        '.svg-prep-standin-path--raised, .svg-prep-standin-path--hole'
      ).length;
    const before = painted();
    expect(before).toBeGreaterThan(0);

    clickRow(ws, 0);
    press(rows(ws)[0], 'Delete');

    expect(painted()).toBe(before - 1);
    // And the shape is still choosable: its row is there and so is its hit
    // target, because an invisible shape somebody has to turn back on is
    // worse than no shape at all.
    expect(rows(ws)).toHaveLength(100);
    expect(
      ws._refs.resultPane.querySelectorAll('.svg-prep-hit-path')
    ).toHaveLength(100);
    ws.destroy();
  });

  it('one radio still changes one shape, and stays quiet about it', () => {
    // The control announces itself; a second sentence would be the editor
    // talking over the screen reader.
    const ws = openThree();
    announce.mockClear();
    const radio = rows(ws)[1].querySelector('input[value="ignore"]');
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
    expect(roleOf(ws, 1)).toBe('ignore');
    expect(announce).not.toHaveBeenCalled();
    ws.destroy();
  });

  it('the selection mark is drawn so it shows on a dark shape: a light halo under the outline', () => {
    // An outline in the ink color over shapes painted in the ink color shows
    // no mark a person can see: the DOM count would say 6 and the eyes 0.
    const ws = openThree();
    clickRow(ws, 0);
    clickRow(ws, 2, { ctrlKey: true });
    const halos = ws._root.querySelectorAll('.svg-prep-selected-halo');
    expect(halos.length, 'one halo per selected shape, per picture').toBe(
      selectionPaths(ws).length
    );
    expect(halos.length).toBeGreaterThanOrEqual(2);
    // The halo sits UNDER its outline in the same layer.
    const layer = ws._root.querySelector('.svg-prep-overlay-selection');
    expect(
      layer.firstElementChild.classList.contains('svg-prep-selected-halo')
    ).toBe(true);
    ws.destroy();
  });

  it('the halo and the outline have rules of their own, in colors that are not the ink', () => {
    const css = readFileSync(
      resolve(process.cwd(), 'src/styles/components.css'),
      'utf8'
    );
    const block = (selector) => {
      const at = css.indexOf(`${selector} {`);
      if (at === -1) return null;
      const open = css.indexOf('{', at);
      return css.slice(open, css.indexOf('}', open));
    };
    const halo = block('.svg-prep-selected-halo');
    expect(
      halo,
      '.svg-prep-selected-halo must have a rule of its own'
    ).not.toBeNull();
    expect(halo).toMatch(/fill:\s*none/);
    expect(halo).toMatch(/stroke:\s*var\(--color-bg-primary\)/);
    expect(halo).toMatch(/vector-effect:\s*non-scaling-stroke/);
    const mark = block('.svg-prep-selected-path');
    // The outline must not be the ink color, or it vanishes on a raised shape.
    expect(mark).not.toMatch(/stroke:\s*var\(--color-text-primary\)/);
    expect(mark).toMatch(/stroke:\s*var\(--color-focus\)/);
    // And a forced-colors theme keeps both.
    expect(css).toMatch(
      /@media \(forced-colors: active\)[\s\S]{0,600}\.svg-prep-selected-halo/
    );
  });

  it("a Shift-click extends the choice, not the page's text selection", () => {
    // Measured on the built app: a Shift-click on a row can leave 49
    // characters of the rows' own text selected and painted blue across two
    // rows, because the browser extends its text selection on Shift before
    // the click lands.
    const ws = openThree();
    clickRow(ws, 0);
    const name = rows(ws)[2].querySelector('.svg-prep-object-name');
    const down = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      shiftKey: true,
    });
    name.dispatchEvent(down);
    expect(down.defaultPrevented, 'the text selection must not start').toBe(
      true
    );
    clickRow(ws, 2, { shiftKey: true });
    expect(selectedRows(ws)).toHaveLength(3);
    // A plain press is left alone: the row takes focus the ordinary way.
    const plain = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
    });
    name.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
    ws.destroy();
  });

  it('the wall behind a Colors drawing is not a pointer target while it is ignored', () => {
    // A traced logo's background wall can be one element the size of the
    // whole canvas, set to Ignore by the wall rule. If its hit path sat under
    // every point of the picture, pointing at the background would wash the
    // whole drawing in the hover color and a click on empty space would
    // choose "Path 1, Ignore" instead of clearing the choice.
    const analysis = makeAnalysis(100);
    analysis.elements[0].element.setAttribute('data-background', 'true');
    analysis.elements[0].autoRole = 'ignore';
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, analysis);
    const hits = () =>
      ws._refs.resultPane.querySelectorAll('.svg-prep-hit-path').length;
    expect(roleOf(ws, 0)).toBe('ignore');
    expect(hits(), 'the ignored wall has no hit path').toBe(99);
    // Every other ignored shape keeps its target.
    clickRow(ws, 5);
    press(rows(ws)[5], 'Delete');
    expect(roleOf(ws, 5)).toBe('ignore');
    expect(hits()).toBe(99);
    // And a wall somebody RAISES is a shape again, and can be pointed at.
    const radio = rows(ws)[0].querySelector('input[value="foreground"]');
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
    expect(hits()).toBe(100);
    ws.destroy();
  });
});

describe('the drawing view combines by itself', () => {
  // Over the 300 ms budget (see the arithmetic on ABOVE_BUDGET in the
  // describe above this one).
  const OVER = 100;
  const settle = () =>
    new Promise((resolve) => setTimeout(resolve, COMBINE_SETTLE_MS + 30));

  it('a drawing over the budget combines on open, with no button to press', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(OVER));
    await ws.whenReady();
    await ws.whenCombined();

    expect(ws.getResult()).toBeTruthy();
    const picture = ws._root.querySelector('.svg-prep-result-pane svg');
    expect(picture.classList.contains('svg-prep-standin')).toBe(false);
    expect(ws._refs.applyBtn.disabled).toBe(false);
    expect(ws._refs.renderBtn.hidden).toBe(true);
    expect(ws._refs.renderRow.hidden).toBe(true);
    ws.destroy();
  });

  it('a change goes stale at once, says the combine is coming, and combines once the changes settle', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(3));
    await ws.whenReady();
    await ws.whenCombined();
    expect(ws.isCombining()).toBe(false);

    const radio = ws._root.querySelector(
      '.svg-prep-object input[type=radio][value="foreground"]'
    );
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));

    expect(ws.isCombining()).toBe(true);
    expect(ws.getResult()).toBeNull();
    expect(ws._refs.applyBtn.disabled).toBe(true);
    expect(ws._refs.applyHint.textContent).toMatch(
      /^Combining 3 shapes, about a second\. Apply is ready when they are combined\.$/
    );
    expect(
      ws._root
        .querySelector('.svg-prep-result-pane svg')
        .classList.contains('svg-prep-standin')
    ).toBe(true);

    await ws.whenCombined();
    await ws.whenCombined();
    expect(ws.isCombining()).toBe(false);
    expect(ws.getResult()).toBeTruthy();
    expect(ws._refs.applyBtn.disabled).toBe(false);
    ws.destroy();
  });

  it('three quick changes make one combine, after the last of them settles', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SIMPLE_SVG, makeAnalysis(3));
      await ws.whenReady();
      const radios = ws._root.querySelectorAll(
        '.svg-prep-object input[type=radio][value="foreground"]'
      );
      for (let i = 0; i < 3; i++) {
        radios[i].checked = true;
        radios[i].dispatchEvent(new Event('change', { bubbles: true }));
        vi.advanceTimersByTime(100);
      }
      // 200 ms after the last change: still settling.
      vi.advanceTimersByTime(200);
      expect(ws.isCombining()).toBe(true);
      expect(ws.getResult()).toBeNull();
      // 350 ms after it: combined, once.
      vi.advanceTimersByTime(COMBINE_SETTLE_MS - 200 + 5);
      expect(ws.isCombining()).toBe(false);
      expect(ws.getResult()).toBeTruthy();
      ws.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('whenCombined resolves at once when nothing is combining', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(3));
    await ws.whenReady();
    await ws.whenCombined();
    let resolved = false;
    await ws.whenCombined().then(() => {
      resolved = true;
    });
    expect(resolved).toBe(true);
    ws.destroy();
  });

  it('closing with a combine pending leaves nothing waiting', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(3));
    await ws.whenReady();
    await ws.whenCombined();
    const radio = ws._root.querySelector(
      '.svg-prep-object input[type=radio][value="foreground"]'
    );
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
    const waited = ws.whenCombined();
    ws.close();
    await waited;
    expect(ws.isCombining()).toBe(false);
    await settle();
    ws.destroy();
  });
});

describe('the too-thin shapes, and one press to leave them out', () => {
  // A 200-unit picture at the editor's default 14 mm: 0.07 mm per unit. A bar
  // 2 units tall is 0.14 mm and 2 px: too thin to print, too small to trace.
  // A 40-unit square is 2.8 mm and 40 px: fine both ways.
  const BAR = 'M10,10h100v2h-100z';
  const BAR2 = 'M10,30h100v2h-100z';
  const SQUARE = 'M120,20h40v40h-40z';
  const SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"></svg>';
  function analysisOf(paths) {
    const doc = new DOMParser().parseFromString(SVG, 'image/svg+xml');
    return {
      status: 'ready',
      confidence: 1,
      isCompoundPathOnly: false,
      elements: paths.map((d, i) => {
        const el = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
        el.setAttribute('d', d);
        return {
          element: el,
          index: i,
          type: 'path',
          pathData: d,
          fill: '#000000',
          autoRole: 'foreground',
          warnings: [],
        };
      }),
      warnings: [],
      unsupportedFeatures: [],
    };
  }
  const roleOf = (ws, i) =>
    ws._root.querySelector(
      `.svg-prep-object[data-index="${i}"] input[type=radio]:checked`
    )?.value;
  const markOf = (ws, i) => {
    const row = ws._root.querySelector(`.svg-prep-object[data-index="${i}"]`);
    const id = row?.getAttribute('aria-describedby');
    if (!id) return null;
    const mark = document.getElementById(id);
    // The badge says "thin" to the eye; the description is the words.
    expect(mark.querySelector('.svg-prep-thin-mark-badge').textContent).toBe(
      'thin'
    );
    return mark.querySelector('.svg-prep-thin-mark-words')?.textContent ?? null;
  };

  it('the notice counts the shapes under the print floor at the design width, in a sentence', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR, SQUARE]));
    await ws.whenReady();
    const notice = ws._root.querySelector('.svg-prep-thin-notice');
    expect(notice).not.toBeNull();
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.hidden).toBe(false);
    expect(notice.textContent).toBe(
      '1 shape is thinner than 0.5 mm at 14 mm wide and may not print.'
    );
    ws.close();
    ws.open(SVG, analysisOf([BAR, BAR2, SQUARE]));
    await ws.whenReady();
    expect(notice.textContent).toBe(
      '2 shapes are thinner than 0.5 mm at 14 mm wide and may not print.'
    );
    ws.destroy();
  });

  it('each too-thin row carries its mark, read with the name; a sound row carries none', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR, SQUARE]));
    await ws.whenReady();
    expect(markOf(ws, 0)).toBe('too thin to print, too small to trace clearly');
    expect(markOf(ws, 1)).toBeNull();
    ws.destroy();
  });

  it('Turn those back on, pressed, hands focus to Turn those off rather than the page', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR, BAR2, SQUARE]));
    await ws.whenReady();
    await ws.whenCombined();
    const btn = ws._root.querySelector('[data-action="ignore-thin"]');
    const undo = ws._root.querySelector('[data-action="undo-ignore"]');
    btn.click();
    undo.focus();
    undo.click();
    expect(undo.disabled).toBe(true);
    expect(document.activeElement).toBe(btn);
    ws.destroy();
  });

  it('Ignore those sets the flagged rows to Ignore in one press and says so; Undo ignore puts them back', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR, BAR2, SQUARE]));
    await ws.whenReady();
    await ws.whenCombined();
    const btn = ws._root.querySelector('[data-action="ignore-thin"]');
    expect(btn.textContent).toBe('Turn those off');
    expect(btn.getAttribute('aria-label')).toBe(
      'Ignore the shapes thinner than this'
    );
    const undo = ws._root.querySelector('[data-action="undo-ignore"]');
    expect(undo.disabled).toBe(true);
    btn.click();
    expect(roleOf(ws, 0)).toBe('ignore');
    expect(roleOf(ws, 1)).toBe('ignore');
    expect(roleOf(ws, 2)).toBe('foreground');
    expect(
      ws._root.querySelector('.svg-prep-live, [aria-live="polite"].sr-only')
        ?.textContent
    ).toBe('2 thin shapes turned off. Each can be turned back on in the list.');
    expect(undo.disabled).toBe(false);
    undo.click();
    expect(roleOf(ws, 0)).toBe('foreground');
    expect(roleOf(ws, 1)).toBe('foreground');
    expect(undo.disabled).toBe(true);
    expect(
      ws._root.querySelector('.svg-prep-live, [aria-live="polite"].sr-only')
        ?.textContent
    ).toBe('Undone. 2 shapes are back to how they were.');
    ws.destroy();
  });

  it('with nothing under the floor the press says so and changes nothing', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([SQUARE]));
    await ws.whenReady();
    expect(ws._root.querySelector('.svg-prep-thin-notice').hidden).toBe(true);
    ws._root.querySelector('[data-action="ignore-thin"]').click();
    expect(roleOf(ws, 0)).toBe('foreground');
    expect(
      ws._root.querySelector('.svg-prep-live, [aria-live="polite"].sr-only')
        ?.textContent
    ).toBe('Nothing is thinner than 0.5 mm.');
    ws.destroy();
  });

  it('the floor field moves the floor, and the notice follows it', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR, SQUARE]));
    await ws.whenReady();
    const field = ws._root.querySelector('.svg-prep-thin-input');
    expect(field.value).toBe('0.5');
    field.value = '3';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    expect(ws._root.querySelector('.svg-prep-thin-notice').textContent).toBe(
      '2 shapes are thinner than 3 mm at 14 mm wide and may not print.'
    );
    expect(markOf(ws, 1)).toBe('too thin to print');
    ws.destroy();
  });

  it('the design width moves the print floor but not the picture floor', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR, SQUARE]));
    await ws.whenReady();
    const width = ws._refs.designWidthInput;
    width.value = '200';
    width.dispatchEvent(new Event('input', { bubbles: true }));
    expect(ws._root.querySelector('.svg-prep-thin-notice').hidden).toBe(true);
    expect(markOf(ws, 0)).toBe('too small to trace clearly');
    ws.destroy();
  });

  /** A model's Offset as the host hands it over, kept in a box. */
  function offsetHost(start = 0, { step = 0.05, max = 1.5 } = {}) {
    const box = { mm: start, sets: [] };
    box.modelOffset = {
      get: () => box.mm,
      set: (mm) => {
        box.mm = mm;
        box.sets.push(mm);
      },
      step,
      max,
    };
    return box;
  }
  const said = (ws) =>
    ws._root.querySelector('.svg-prep-live, [aria-live="polite"].sr-only')
      ?.textContent;

  it('Thicken lines sets the model Offset to what the thinnest line needs, says so, and Undo thicken puts it back', async () => {
    const host = offsetHost();
    const ws = createSvgPrepWorkspace(container);
    // The bar is 0.14 mm at 14 mm wide: it lacks 0.36 mm, so it needs 0.18 mm
    // on each side, which is 0.2 in 0.05 mm steps.
    ws.open(SVG, analysisOf([BAR, SQUARE]), { modelOffset: host.modelOffset });
    await ws.whenReady();
    const fix = ws._root.querySelector('.svg-prep-thin-fix');
    const thicken = ws._root.querySelector('[data-action="thicken"]');
    const undo = ws._root.querySelector('[data-action="undo-thicken"]');
    const notice = ws._root.querySelector('.svg-prep-thin-notice');
    expect(fix.hidden).toBe(false);
    expect(thicken.hidden).toBe(false);
    expect(thicken.textContent).toBe('Thicken lines');
    expect(undo.hidden).toBe(true);

    thicken.focus();
    thicken.click();
    expect(host.sets).toEqual([0.2]);
    expect(said(ws)).toBe(
      'Offset set to 0.2 mm, so every line that prints is at least 0.5 mm thick. Each line grows on every side: small details thicken, and gaps and cut-outs shrink. Undo thicken puts Offset back to 0 mm.'
    );
    expect(notice.hidden).toBe(true);
    expect(markOf(ws, 0)).toBe('too small to trace clearly');
    expect(thicken.hidden).toBe(true);
    expect(undo.hidden).toBe(false);
    expect(document.activeElement).toBe(undo);

    undo.click();
    expect(host.sets).toEqual([0.2, 0]);
    // One press, one sentence: the count the notice now shows is said with
    // it, and the notice keeps quiet for this change.
    expect(said(ws)).toBe(
      'Undone. Offset is back to 0 mm. 1 shape is thinner than 0.5 mm at 14 mm wide and may not print.'
    );
    expect(notice.hidden).toBe(false);
    expect(notice.textContent).toBe(
      '1 shape is thinner than 0.5 mm at 14 mm wide and may not print.'
    );
    expect(notice.getAttribute('aria-live')).toBe('off');
    expect(markOf(ws, 0)).toBe('too thin to print, too small to trace clearly');
    expect(undo.hidden).toBe(true);
    expect(document.activeElement).toBe(thicken);
    ws.destroy();
  });

  it('a thin cut-out left after the press is said with its sentence', async () => {
    const host = offsetHost();
    const ws = createSvgPrepWorkspace(container);
    const analysis = analysisOf([BAR, BAR2, SQUARE]);
    analysis.elements[1].autoRole = 'hole';
    ws.open(SVG, analysis, { modelOffset: host.modelOffset });
    await ws.whenReady();
    ws._root.querySelector('[data-action="thicken"]').click();
    expect(said(ws)).toBe(
      'Offset set to 0.2 mm, so every line that prints is at least 0.5 mm thick. Each line grows on every side: small details thicken, and gaps and cut-outs shrink. Undo thicken puts Offset back to 0 mm. 1 shape is thinner than 0.5 mm at 14 mm wide and may not print.'
    );
    ws.destroy();
  });

  it('a press keeps the thin notice quiet only for its own change', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const host = offsetHost();
      const ws = createSvgPrepWorkspace(container);
      ws.open(SVG, analysisOf([BAR, SQUARE]), {
        modelOffset: host.modelOffset,
      });
      await ws.whenReady();
      const notice = ws._root.querySelector('.svg-prep-thin-notice');
      expect(notice.getAttribute('aria-live')).toBe('polite');
      ws._root.querySelector('[data-action="thicken"]').click();
      ws._root.querySelector('[data-action="undo-thicken"]').click();
      expect(notice.getAttribute('aria-live')).toBe('off');
      vi.advanceTimersByTime(1500);
      // A change from anything else (a width typed) is the notice's to say.
      expect(notice.getAttribute('aria-live')).toBe('polite');
      ws.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('there is no Thicken lines until the model has said its width', async () => {
    const host = offsetHost();
    const ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR, SQUARE]), {
      modelOffset: host.modelOffset,
      designWidthKnown: false,
    });
    await ws.whenReady();
    expect(ws._root.querySelector('.svg-prep-thin-notice').hidden).toBe(false);
    expect(ws._root.querySelector('[data-action="thicken"]').hidden).toBe(true);
    ws.setDesignWidthMm(10);
    expect(ws._root.querySelector('[data-action="thicken"]').hidden).toBe(false);
    ws.destroy();
  });

  it('with no Offset on the model there is no Thicken lines', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR, SQUARE]));
    await ws.whenReady();
    expect(ws._root.querySelector('.svg-prep-thin-notice').hidden).toBe(false);
    expect(ws._root.querySelector('.svg-prep-thin-fix').hidden).toBe(true);
    ws.destroy();
  });

  it('it sets the Offset in the setting’s own steps, and no further than its most', async () => {
    const coarse = offsetHost(0, { step: 0.3 });
    let ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR, SQUARE]), {
      modelOffset: coarse.modelOffset,
    });
    await ws.whenReady();
    ws._root.querySelector('[data-action="thicken"]').click();
    expect(coarse.sets).toEqual([0.3]);
    ws.destroy();

    const low = offsetHost(0, { max: 0.1 });
    ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR, BAR2, SQUARE]), {
      modelOffset: low.modelOffset,
    });
    await ws.whenReady();
    ws._root.querySelector('[data-action="thicken"]').click();
    expect(low.sets).toEqual([0.1]);
    expect(said(ws)).toBe(
      'Offset set to 0.1 mm, its most. 2 lines are still thinner than 0.5 mm. Undo thicken puts Offset back to 0 mm.'
    );
    // At its most there is nothing more for the press to do.
    expect(ws._root.querySelector('[data-action="thicken"]').hidden).toBe(true);
    ws.destroy();
  });

  it('an Offset already on counts, and only for a shape that prints as ink', async () => {
    const host = offsetHost(0.2);
    const ws = createSvgPrepWorkspace(container);
    const analysis = analysisOf([BAR, BAR2, SQUARE]);
    // An Offset shrinks a cut-out, so it cannot thicken one.
    analysis.elements[1].autoRole = 'hole';
    ws.open(SVG, analysis, { modelOffset: host.modelOffset });
    await ws.whenReady();
    expect(markOf(ws, 0)).toBe('too small to trace clearly');
    expect(markOf(ws, 1)).toBe('too thin to print, too small to trace clearly');
    expect(ws._root.querySelector('.svg-prep-thin-notice').textContent).toBe(
      '1 shape is thinner than 0.5 mm at 14 mm wide and may not print.'
    );
    expect(ws._root.querySelector('[data-action="thicken"]').hidden).toBe(true);
    ws.destroy();
  });

  it('the notice and the marks follow a deletion', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR, SQUARE]));
    await ws.whenReady();
    ws._root
      .querySelector('.svg-prep-object[data-index="0"] [data-delete-index="0"]')
      ?.click();
    if (ws._root.querySelectorAll('.svg-prep-object').length === 1) {
      expect(ws._root.querySelector('.svg-prep-thin-notice').hidden).toBe(true);
      expect(markOf(ws, 0)).toBeNull();
    }
    ws.destroy();
  });
});

describe('the width the host knows', () => {
  const BAR = 'M10,10h100v2h-100z';
  const SQUARE = 'M120,20h40v40h-40z';
  const SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"></svg>';
  function analysisOf(paths) {
    const doc = new DOMParser().parseFromString(SVG, 'image/svg+xml');
    return {
      status: 'ready',
      confidence: 1,
      isCompoundPathOnly: false,
      elements: paths.map((d, i) => {
        const el = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
        el.setAttribute('d', d);
        return {
          element: el,
          index: i,
          type: 'path',
          pathData: d,
          fill: '#000000',
          autoRole: 'foreground',
          warnings: [],
        };
      }),
      warnings: [],
      unsupportedFeatures: [],
    };
  }

  it('a host that knows the width opens the editor at it, and the sentences say so', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR, SQUARE]), {
      designWidthMm: 11.97,
      designWidthKnown: true,
      lineWidthPx: { p10: 2 },
    });
    await ws.whenReady();
    expect(ws._refs.designWidthInput.value).toBe('11.97');
    expect(ws._root.querySelector('.svg-prep-thin-notice').textContent).toBe(
      '1 shape is thinner than 0.5 mm at 12 mm wide and may not print.'
    );
    const advisory = ws._root.querySelector('.svg-prep-thin-lines');
    expect(advisory.hidden).toBe(false);
    expect(advisory.textContent).toContain('at 12 mm wide.');
    expect(advisory.textContent).not.toContain("the editor's default width");
    ws.destroy();
  });

  it('a width that arrives while the editor is open moves the box, the notice and the advisory', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR, SQUARE]), { lineWidthPx: { p10: 2 } });
    await ws.whenReady();
    expect(ws._root.querySelector('.svg-prep-thin-notice').hidden).toBe(false);
    ws.setDesignWidthMm(200);
    expect(ws._refs.designWidthInput.value).toBe('200');
    expect(ws._root.querySelector('.svg-prep-thin-notice').hidden).toBe(true);
    expect(ws._root.querySelector('.svg-prep-thin-lines').textContent).toBe(
      'Lines look thick enough to print.'
    );
    ws.destroy();
  });

  it('typing a width moves the advisory too', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR, SQUARE]), { lineWidthPx: { p10: 2 } });
    await ws.whenReady();
    const width = ws._refs.designWidthInput;
    width.value = '200';
    width.dispatchEvent(new Event('input', { bubbles: true }));
    expect(ws._root.querySelector('.svg-prep-thin-lines').textContent).toBe(
      'Lines look thick enough to print.'
    );
    ws.destroy();
  });
});

describe('the shapes you left out, and a view you can steer', () => {
  const BAR = 'M10,10h100v20h-100z';
  const SQUARE = 'M120,20h40v40h-40z';
  const SVG =
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"></svg>';
  function analysisOf(paths) {
    const doc = new DOMParser().parseFromString(SVG, 'image/svg+xml');
    return {
      status: 'ready',
      confidence: 1,
      isCompoundPathOnly: false,
      elements: paths.map((d, i) => {
        const el = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
        el.setAttribute('d', d);
        return {
          element: el,
          index: i,
          type: 'path',
          pathData: d,
          fill: '#000000',
          autoRole: 'foreground',
          warnings: [],
        };
      }),
      warnings: [],
      unsupportedFeatures: [],
    };
  }
  const vbOf = (svg) =>
    svg
      .getAttribute('viewBox')
      .split(/[\s,]+/)
      .map(Number);

  it('a shape set to Ignore stays in the picture, in the left-out style, and keeps its hit path', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR, SQUARE]));
    await ws.whenReady();
    setRole(ws, 0, 'ignore');
    const pane = ws._root.querySelector('.svg-prep-result-pane');
    const leftOut = pane.querySelectorAll('.svg-prep-standin-path--ignore');
    expect(leftOut).toHaveLength(1);
    expect(leftOut[0].getAttribute('d')).toBe(BAR);
    // Not painted as raised.
    const raised = Array.from(
      pane.querySelectorAll('.svg-prep-standin-path--raised')
    ).map((p) => p.getAttribute('d'));
    expect(raised).toEqual([SQUARE]);
    // And still a shape a pointer can choose.
    expect(
      pane.querySelector('.svg-prep-hit-path[data-index="0"]')
    ).not.toBeNull();
    // Turned back on, it is ink again.
    setRole(ws, 0, 'foreground');
    expect(
      pane.querySelectorAll('.svg-prep-standin-path--ignore')
    ).toHaveLength(0);
    ws.destroy();
  });

  it('the combined result keeps the left-out shapes in view', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR, SQUARE]));
    await ws.whenReady();
    setRole(ws, 1, 'ignore');
    await ws.whenCombined();
    const pane = ws._root.querySelector('.svg-prep-result-pane');
    expect(pane.querySelector('svg.svg-prep-standin')).toBeNull();
    const leftOut = pane.querySelectorAll('.svg-prep-standin-path--ignore');
    expect(leftOut).toHaveLength(1);
    expect(leftOut[0].getAttribute('d')).toBe(SQUARE);
    ws.destroy();
  });

  describe('the hatch of a shape that is Off, where other shapes lie over it', () => {
    const PAGE = 'M0,0h200v100h-200z';
    const DOT = 'M30,15h10v10h-10z';
    const AWAY = 'M170,70h10v10h-10z';
    const open = async (paths) => {
      const ws = createSvgPrepWorkspace(container);
      ws.open(SVG, analysisOf(paths));
      await ws.whenReady();
      return ws;
    };
    // The outlines that the hatch of a shape keeps clear of, by the shape's row.
    const clearOf = (ws) => {
      const pane = ws._root.querySelector('.svg-prep-result-pane');
      const off = pane.querySelectorAll('.svg-prep-standin-path--ignore');
      return Object.fromEntries(
        [...off].map((p) => {
          const id = /^url\(#(.+)\)$/.exec(p.getAttribute('mask') || '')?.[1];
          const masks = id ? pane.querySelectorAll(`mask[id="${id}"]`) : [];
          expect(masks).toHaveLength(id ? 1 : 0);
          const paths = id ? [...masks[0].querySelectorAll('path')] : [];
          return [p.dataset.index, paths.map((q) => q.getAttribute('d')).sort()];
        })
      );
    };

    it('keeps the hatch of the page off the shapes that are On or Cut out', async () => {
      const ws = await open([PAGE, BAR, SQUARE]);
      setRole(ws, 0, 'ignore');
      expect(clearOf(ws)).toEqual({ 0: [BAR, SQUARE] });
      setRole(ws, 2, 'hole');
      expect(clearOf(ws)).toEqual({ 0: [BAR, SQUARE] });
      // The finished picture is another one, built from the same shapes.
      await ws.whenCombined();
      expect(ws._root.querySelector('svg.svg-prep-standin')).toBeNull();
      expect(clearOf(ws)).toEqual({ 0: [BAR, SQUARE] });
      // A shape that is Off as well wears its own hatch over that of the page.
      setRole(ws, 1, 'ignore');
      expect(clearOf(ws)).toEqual({ 0: [SQUARE], 1: [] });
      ws.destroy();
    });

    it('still shows a shape that is Off on top of one that is On', async () => {
      const ws = await open([BAR, DOT]);
      setRole(ws, 1, 'ignore');
      expect(clearOf(ws)).toEqual({ 1: [] });
      setRole(ws, 0, 'ignore');
      setRole(ws, 1, 'foreground');
      expect(clearOf(ws)).toEqual({ 0: [DOT] });
      ws.destroy();
    });

    it('leaves out a shape that does not reach the one that is Off', async () => {
      const ws = await open([BAR, DOT, AWAY]);
      setRole(ws, 0, 'ignore');
      expect(clearOf(ws)).toEqual({ 0: [DOT] });
      ws.destroy();
    });

    it('goes by the real size of the shapes, wherever the page begins', async () => {
      const farPage = 'M500,500h200v100h-200z';
      const wide = 'M505,505L695,505L695,595L505,595Z';
      const frame = 'M500,500H700V600H500ZM510,510V590H690V510Z';
      const ws = await open([farPage, wide, frame]);
      setRole(ws, 0, 'ignore');
      expect(clearOf(ws)).toEqual({ 0: [frame, wide] });
      ws.destroy();
    });

    it('paints on when an outline cannot be read to its end', async () => {
      const ws = await open([PAGE, 'garbage', BAR]);
      setRole(ws, 0, 'ignore');
      expect(clearOf(ws)).toEqual({ 0: [BAR] });
      setRole(ws, 1, 'ignore');
      expect(clearOf(ws)).toEqual({ 0: [BAR], 1: [] });
      ws.destroy();
    });

    it('gives each shape that is Off a clearing of its own', async () => {
      const ws = await open([PAGE, BAR, DOT, SQUARE]);
      setRole(ws, 0, 'ignore');
      setRole(ws, 1, 'ignore');
      expect(clearOf(ws)).toEqual({ 0: [SQUARE, DOT], 1: [DOT] });
      ws.destroy();
    });
  });

  it('the ignored wall of a Colors drawing is not painted as left out', async () => {
    const ws = createSvgPrepWorkspace(container);
    const analysis = analysisOf([BAR, SQUARE]);
    analysis.elements[0].element.setAttribute('data-background', 'true');
    ws.open(SVG, analysis);
    await ws.whenReady();
    setRole(ws, 0, 'ignore');
    const pane = ws._root.querySelector('.svg-prep-result-pane');
    expect(
      pane.querySelectorAll('.svg-prep-standin-path--ignore')
    ).toHaveLength(0);
    ws.destroy();
  });

  it('four buttons move the view by a tenth of it, and Shift with an arrow key does the same', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR, SQUARE]));
    await ws.whenReady();
    const pane = ws._root.querySelector('.svg-prep-result-pane');
    const zoom = pane.querySelector('.svg-prep-zoom-controls');
    const svg = () => pane.querySelector('svg');
    zoom.querySelector('.svg-prep-zoom-in').click();
    const [x0, y0, w, h] = vbOf(svg());
    zoom.querySelector('.svg-prep-pan-right').click();
    expect(vbOf(svg())[0]).toBeCloseTo(x0 + w / 10, 5);
    zoom.querySelector('.svg-prep-pan-down').click();
    expect(vbOf(svg())[1]).toBeCloseTo(y0 + h / 10, 5);
    zoom.querySelector('.svg-prep-pan-left').click();
    zoom.querySelector('.svg-prep-pan-up').click();
    expect(vbOf(svg())[0]).toBeCloseTo(x0, 5);
    expect(vbOf(svg())[1]).toBeCloseTo(y0, 5);
    pane.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
    );
    expect(vbOf(svg())[0]).toBeCloseTo(x0 + w / 10, 5);
    pane.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowUp',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      })
    );
    expect(vbOf(svg())[1]).toBeCloseTo(y0 - h / 10, 5);
    ws.destroy();
  });

  it('the view cannot be steered off the drawing', async () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR, SQUARE]));
    await ws.whenReady();
    const pane = ws._root.querySelector('.svg-prep-result-pane');
    const zoom = pane.querySelector('.svg-prep-zoom-controls');
    const svg = () => pane.querySelector('svg');
    zoom.querySelector('.svg-prep-zoom-in').click();
    for (let i = 0; i < 40; i++)
      zoom.querySelector('.svg-prep-pan-right').click();
    const [x, , w] = vbOf(svg());
    // The view's middle never leaves the drawing's box (0..200 wide).
    expect(x + w / 2).toBeLessThanOrEqual(200 + 1e-6);
    for (let i = 0; i < 40; i++)
      zoom.querySelector('.svg-prep-pan-left').click();
    const [x2, , w2] = vbOf(svg());
    expect(x2 + w2 / 2).toBeGreaterThanOrEqual(0 - 1e-6);
    ws.destroy();
  });

  it('the four buttons carry their names, in both panes', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SVG, analysisOf([BAR]));
    for (const pane of ['source', 'result']) {
      const zoom = ws._root.querySelector(
        `.svg-prep-${pane}-pane .svg-prep-zoom-controls`
      );
      expect(
        zoom.querySelector('.svg-prep-pan-left').getAttribute('aria-label')
      ).toBe(`Move the ${pane} view left`);
      expect(
        zoom.querySelector('.svg-prep-pan-right').getAttribute('aria-label')
      ).toBe(`Move the ${pane} view right`);
      expect(
        zoom.querySelector('.svg-prep-pan-up').getAttribute('aria-label')
      ).toBe(`Move the ${pane} view up`);
      expect(
        zoom.querySelector('.svg-prep-pan-down').getAttribute('aria-label')
      ).toBe(`Move the ${pane} view down`);
    }
    ws.destroy();
  });
});

// ── The words On / Cut out / Off, and the layer colors ───────────────────────
describe('the words On / Cut out / Off, and the layer colors', () => {
  const legendWords = (ws) =>
    [...ws._root.querySelectorAll('.svg-prep-legend-item')].map((el) =>
      el.textContent.trim()
    );
  const openLayered = (count = 3) => {
    const ws = createSvgPrepWorkspace(container);
    const { svgString, analysis } = makeNestedAnalysis(count);
    ws.open(svgString, analysis, { layersEnabled: true });
    return ws;
  };

  it('the legend and the rows say On, Cut out and Off', async () => {
    const ws = createSvgPrepWorkspace(container);
    const { svgString, analysis } = makeNestedAnalysis(2);
    ws.open(svgString, analysis);
    await ws.whenReady();
    expect(legendWords(ws)).toEqual(['On', 'Cut out', 'Off']);
    const labels = [
      ...ws._refs.objects.querySelectorAll(
        '.svg-prep-object[data-index="0"] label'
      ),
    ]
      .map((l) => l.textContent.trim())
      .filter((t) =>
        ['On', 'Cut out', 'Off', 'Raised', 'Hole', 'Ignore'].includes(t)
      );
    expect(labels).toEqual(['On', 'Cut out', 'Off']);
    expect(
      ws._refs.objects
        .querySelector('.svg-prep-object[data-index="0"]')
        .getAttribute('aria-label')
    ).toMatch(/, On\. Large$/);
    setRole(ws, 0, 'ignore');
    expect(
      ws._refs.objects
        .querySelector('.svg-prep-object[data-index="0"]')
        .getAttribute('aria-label')
    ).toMatch(/, Off\. Large$/);
    ws.destroy();
  });

  it('with layers, the legend names the layers and every shape is painted in its layer', async () => {
    const ws = openLayered(3);
    await ws.whenReady();
    setLayer(ws, 1, 2);
    setLayer(ws, 2, 3);
    expect(legendWords(ws)).toEqual([
      'Layer 1',
      'Layer 2',
      'Layer 3',
      'Cut out',
      'Off',
    ]);
    const pane = ws._root.querySelector('.svg-prep-result-pane');
    const raised = (i) =>
      pane.querySelector(`.svg-prep-standin-path--raised[data-index="${i}"]`);
    // Layer 1 is the ink itself (the stand-in's path, or the combined union).
    expect(pane.querySelector('.svg-prep-standin-layer-1')).not.toBeNull();
    expect(raised(1).classList.contains('svg-prep-standin-layer-2')).toBe(true);
    expect(raised(2).classList.contains('svg-prep-standin-layer-3')).toBe(true);
    // A layer change repaints at once, without a recombine.
    setLayer(ws, 2, 2);
    expect(raised(2).classList.contains('svg-prep-standin-layer-2')).toBe(true);
    ws.destroy();
  });

  it('a shape turned off is hatched in its layer color: a pattern in the picture, a fill that points at it', async () => {
    const ws = openLayered(3);
    await ws.whenReady();
    setLayer(ws, 2, 3);
    setRole(ws, 2, 'ignore');
    const pane = ws._root.querySelector('.svg-prep-result-pane');
    const off = pane.querySelector(
      '.svg-prep-standin-path--ignore[data-index="2"]'
    );
    expect(off).not.toBeNull();
    const fill = off.getAttribute('fill');
    const id = /^url\(#(.+)\)$/.exec(fill || '')?.[1];
    expect(id, `fill was ${fill}`).toBeTruthy();
    const pattern = pane.querySelector(`pattern[id="${id}"]`);
    expect(pattern).not.toBeNull();
    expect(pattern.querySelector('.svg-prep-hatch-3')).not.toBeNull();
    expect(off.classList.contains('svg-prep-standin-layer-3')).toBe(true);
    ws.destroy();
  });

  it('without layers the hatch is neutral and the legend says On', async () => {
    const ws = createSvgPrepWorkspace(container);
    const { svgString, analysis } = makeNestedAnalysis(2);
    ws.open(svgString, analysis);
    await ws.whenReady();
    setRole(ws, 1, 'ignore');
    const pane = ws._root.querySelector('.svg-prep-result-pane');
    const off = pane.querySelector(
      '.svg-prep-standin-path--ignore[data-index="1"]'
    );
    const id = /^url\(#(.+)\)$/.exec(off.getAttribute('fill') || '')?.[1];
    expect(
      pane.querySelector(`pattern[id="${id}"] .svg-prep-hatch-0`)
    ).not.toBeNull();
    expect(legendWords(ws)).toEqual(['On', 'Cut out', 'Off']);
    ws.destroy();
  });

  it('the combined result carries the layer paint: the union in layer 1, deeper layers over it', async () => {
    const ws = openLayered(3);
    await ws.whenReady();
    // A role press asks for the combine; the layer is set once it has landed
    // and repaints the result by itself.
    setRole(ws, 0, 'foreground');
    await ws.whenCombined();
    setLayer(ws, 2, 3);
    const pane = ws._root.querySelector('.svg-prep-result-pane');
    expect(pane.querySelector('svg.svg-prep-standin')).toBeNull();
    const union = pane.querySelector('.svg-prep-result-ink');
    expect(union).not.toBeNull();
    expect(union.classList.contains('svg-prep-standin-layer-1')).toBe(true);
    const over = pane.querySelector(
      '.svg-prep-standin-path--raised.svg-prep-standin-layer-3[data-index="2"]'
    );
    expect(over).not.toBeNull();
    // A layer 1 shape is the union itself, not a second coat.
    expect(
      pane.querySelector(
        '.svg-prep-standin-path--raised.svg-prep-standin-layer-1'
      )
    ).toBeNull();
    ws.destroy();
  });

  it("a cut-out that encloses the drawing goes under the ink, not over it (the bird's paper)", async () => {
    // A paper rectangle around a black bar: the paper is a Cut out by its
    // luminance and by far the biggest shape. Painted as a second pass over
    // the ink, it hid the bar (and, in the journal picture, the whole bird).
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
      '<rect width="100" height="100" fill="#efe9dc"/>' +
      '<path d="M20 40 H80 V60 H20 Z" fill="black"/></svg>';
    const ws = createSvgPrepWorkspace(container);
    ws.open(svg, analyzeSvg(svg), { layersEnabled: true });
    await ws.whenReady();
    const pane = ws._root.querySelector('.svg-prep-result-pane');
    // The paper starts Off; a person can still call it a Cut out, and
    // this is what that press paints.
    setRole(ws, 0, 'hole');
    // A role press puts the stand-in up while the combine runs; read it
    // before anything is awaited.
    setRole(ws, 1, 'foreground');
    const art = pane.querySelector('.svg-prep-standin-art');
    expect(art).not.toBeNull();
    const painted = [...art.querySelectorAll('path')].map(
      (p) => p.dataset.index
    );
    expect(painted).toEqual(['0', '1']);
    expect(
      art
        .querySelector('path[data-index="0"]')
        .classList.contains('svg-prep-standin-path--hole')
    ).toBe(true);
    expect(
      art
        .querySelector('path[data-index="1"]')
        .classList.contains('svg-prep-standin-path--raised')
    ).toBe(true);
    // Over the combined result, the paper is never painted again.
    await ws.whenCombined();
    expect(pane.querySelector('svg.svg-prep-standin')).toBeNull();
    expect(pane.querySelectorAll('.svg-prep-result-layers path')).toHaveLength(
      0
    );
    ws.destroy();
  });

  it('over the result, a cut-out inside a layer 2 shape is painted again as paper; the paper around everything is not', async () => {
    const ws = openLayered(3);
    await ws.whenReady();
    // Nested squares: the outer a Cut out around everything (a paper), the
    // middle on layer 2, the inner a Cut out inside the middle.
    setLayer(ws, 1, 2);
    setRole(ws, 0, 'hole');
    setRole(ws, 2, 'hole');
    await ws.whenCombined();
    const pane = ws._root.querySelector('.svg-prep-result-pane');
    const over = [...pane.querySelectorAll('.svg-prep-result-layers path')].map(
      (p) => [p.dataset.index, p.getAttribute('class')]
    );
    expect(over).toEqual([
      ['1', 'svg-prep-standin-path--raised svg-prep-standin-layer-2'],
      ['2', 'svg-prep-standin-path--hole'],
    ]);
    ws.destroy();
  });

  it('a compound path says On and Off', async () => {
    const ws = createSvgPrepWorkspace(container);
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
      '<path d="M0 0 H40 V40 H0 Z M60 60 H100 V100 H60 Z" fill="black"/></svg>';
    const analysis = analyzeSvg(svg);
    ws.open(svg, analysis);
    await ws.whenReady();
    expect(legendWords(ws)).toEqual(['On', 'Off']);
    ws.destroy();
  });
});

describe('a role pressed on a chosen row is pressed for the selection', () => {
  const clickRow = (ws, i, opts = {}) =>
    ws._refs.objects
      .querySelectorAll('.svg-prep-object')
      [i].querySelector('.svg-prep-object-name')
      .dispatchEvent(new MouseEvent('click', { bubbles: true, ...opts }));

  it('two chosen rows both turn Off from one row\u2019s switch, and the announcement counts them', async () => {
    const ws = createSvgPrepWorkspace(container);
    const { svgString, analysis } = makeNestedAnalysis(3);
    ws.open(svgString, analysis);
    await ws.whenReady();
    clickRow(ws, 0);
    clickRow(ws, 2, { ctrlKey: true });
    const heard = listenTo(ws);
    const radio = ws._refs.objects.querySelector(
      'input[name="svg-prep-role-2"][value="ignore"]'
    );
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
    const checked = (i) =>
      ws._refs.objects.querySelector(`input[name="svg-prep-role-${i}"]:checked`)
        .value;
    expect(checked(0)).toBe('ignore');
    expect(checked(2)).toBe('ignore');
    expect(checked(1)).toBe('foreground');
    expect(heard()).toEqual(['2 shapes, Off. 1 shape is On.']);
    ws.destroy();
  });

  it('a row outside the selection is only itself', async () => {
    const ws = createSvgPrepWorkspace(container);
    const { svgString, analysis } = makeNestedAnalysis(3);
    ws.open(svgString, analysis);
    await ws.whenReady();
    clickRow(ws, 0);
    clickRow(ws, 1, { ctrlKey: true });
    const radio = ws._refs.objects.querySelector(
      'input[name="svg-prep-role-2"][value="hole"]'
    );
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
    const checked = (i) =>
      ws._refs.objects.querySelector(`input[name="svg-prep-role-${i}"]:checked`)
        .value;
    expect(checked(2)).toBe('hole');
    expect(checked(0)).toBe('foreground');
    expect(checked(1)).toBe('foreground');
    ws.destroy();
  });
});

describe('three layers, whatever the drawing nests to', () => {
  it('two shapes side by side still offer layers 1, 2 and 3, and the summary says so', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
      '<rect x="0" y="0" width="40" height="40" fill="black"/>' +
      '<rect x="60" y="60" width="40" height="40" fill="black"/></svg>';
    const ws = createSvgPrepWorkspace(container);
    ws.open(svg, analyzeSvg(svg), { layersEnabled: true });
    await ws.whenReady();
    const options = [
      ...ws._refs.objects.querySelectorAll(
        '.svg-prep-object[data-index="0"] .svg-prep-choice-select option'
      ),
    ].map((o) => o.value);
    expect(options).toEqual([
      'layer-1',
      'layer-2',
      'layer-3',
      'hole',
      'ignore',
    ]);
    expect(ws._refs.layerSummary.textContent).toMatch(/^3 layers/);
    expect(ws._refs.layerSummary.textContent).not.toMatch(/supports/);
    ws.destroy();
  });
});

describe('Reset puts the Layer column back and says what it reset', () => {
  it('resets a layer a person set, so no stack is left standing', () => {
    const ws = createSvgPrepWorkspace(container);
    const { svgString, analysis } = makeNestedAnalysis(3);
    ws.open(svgString, analysis, { layersEnabled: true });
    setLayer(ws, 1, 2);
    expect(ws.getLayerAssignments().layers).not.toBeNull();
    expect(ws._refs.layerSummary.textContent).not.toContain(
      'Every shape starts on layer 1'
    );

    ws._root.querySelector('[data-action="reset"]').click();

    expect(layerValues(ws)).toEqual(['1', '1', '1']);
    // A column of ones is no stack: Apply will emit none.
    expect(ws.getLayerAssignments().layers).toBeNull();
    expect(ws._refs.layerSummary.textContent).toContain(
      'Every shape starts on layer 1'
    );
    const liveRegion = ws._root.querySelector(
      '[aria-live="polite"][aria-atomic="true"]'
    );
    expect(liveRegion.textContent).toBe('Roles, offsets and layers reset.');
    ws.destroy();
  });

  it('names only what the editor has: no Layer column, no "layers"', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1));
    ws._root.querySelector('[data-action="reset"]').click();
    const liveRegion = ws._root.querySelector(
      '[aria-live="polite"][aria-atomic="true"]'
    );
    expect(liveRegion.textContent).toBe('Roles and offsets reset.');
    ws.destroy();
  });
});

describe('the Design width box says where its number came from', () => {
  beforeEach(() => {
    isEnabled.mockReturnValue(true);
  });
  afterEach(() => {
    isEnabled.mockReturnValue(false);
  });

  it('describes the box, in words a person can see, when the charm set the width', () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1), {
      designWidthMm: 11.97,
      designWidthKnown: true,
    });
    const help = ws._root.querySelector('.svg-prep-design-width-help');
    const input = ws._root.querySelector('.svg-prep-design-width-input');
    expect(help.hidden).toBe(false);
    expect(help.id).toBeTruthy();
    expect(input.getAttribute('aria-describedby')).toBe(help.id);
    expect(help.textContent).toBe(
      'The charm sets this from its size. Type a width only to see what would change.'
    );
    ws.destroy();
  });

  it("says the width is the editor's own where no charm set it", () => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(1), { designWidthKnown: false });
    const help = ws._root.querySelector('.svg-prep-design-width-help');
    expect(help.textContent).toBe(
      "The editor's default width. Type the width your design prints at."
    );
    // The charm's width arriving later changes the words with it.
    ws.setDesignWidthMm(9.3);
    expect(help.textContent).toContain('The charm sets this from its size.');
    ws.destroy();
  });

  it('is hidden with the box when the offset flag is off', () => {
    isEnabled.mockReturnValue(false);
    const ws = createSvgPrepWorkspace(container);
    expect(ws._root.querySelector('.svg-prep-design-width-help').hidden).toBe(
      true
    );
    ws.destroy();
  });
});

describe('the bulk bar says which size it measures', () => {
  it('names the box around each shape, and what that does to a long thin line', () => {
    const ws = createSvgPrepWorkspace(container);
    const help = ws._root.querySelector('.svg-prep-bulk-help');
    expect(help.textContent).toBe(
      'Sizes are the box around each shape at the design width, so a long thin line measures big. ' +
        "Thinner than measures each shape's narrowest part."
    );
    // All three fields: the two sizes and the thin threshold.
    expect(ws._root.querySelectorAll('.svg-prep-bulk-input')).toHaveLength(3);
    for (const input of ws._root.querySelectorAll('.svg-prep-bulk-input')) {
      expect(input.getAttribute('aria-describedby')).toBe(help.id);
    }
    ws.destroy();
  });
});

describe('Undo and Redo of what a person chose', () => {
  const openWith = (count, callbacks = {}) => {
    const ws = createSvgPrepWorkspace(container);
    ws.open(SIMPLE_SVG, makeAnalysis(count), callbacks);
    return ws;
  };
  const rows = (ws) => [...ws._root.querySelectorAll('.svg-prep-object')];
  const chosen = (ws) =>
    rows(ws).map((r) => r.querySelector('input[type="radio"]:checked').value);
  const choose = (ws, i, role) => {
    const radio = rows(ws)[i].querySelector(
      `input[type="radio"][value="${role}"]`
    );
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const press = (ws, action) =>
    ws._root.querySelector(`[data-action="${action}"]`).click();
  const removeRow = (ws, i) =>
    ws._root
      .querySelector(`.svg-prep-object-delete[data-delete-index="${i}"]`)
      .click();

  it('has nothing to undo when a drawing opens', () => {
    const ws = openWith(3);
    expect(ws.canUndo()).toBe(false);
    expect(ws.canRedo()).toBe(false);
    expect(ws.undo()).toBeNull();
    ws.destroy();
  });

  it('takes a role back and brings it again, and names the shape and the role', () => {
    const ws = openWith(3);
    choose(ws, 1, 'ignore');
    expect(chosen(ws)).toEqual(['foreground', 'ignore', 'hole']);

    const undone = ws.undo();
    expect(undone.label).toMatch(/set to Off$/);
    expect(undone.label).toContain(
      rows(ws)[1].querySelector('.svg-prep-object-name').textContent
    );
    expect(chosen(ws)).toEqual(['foreground', 'hole', 'hole']);
    expect(ws.getRoleOverrides()).toEqual(['foreground', 'hole', 'hole']);

    ws.redo();
    expect(chosen(ws)).toEqual(['foreground', 'ignore', 'hole']);
    expect(ws.canRedo()).toBe(false);
    ws.destroy();
  });

  it('takes a role set on several shapes back in one press', () => {
    const ws = openWith(4);
    ws.setSelectedIndices([1, 2, 3]);
    choose(ws, 2, 'ignore');
    expect(chosen(ws)).toEqual(['foreground', 'ignore', 'ignore', 'ignore']);
    expect(ws.undo().label).toBe('3 shapes set to Off');
    expect(chosen(ws)).toEqual(['foreground', 'hole', 'hole', 'hole']);
    ws.destroy();
  });

  it('puts removed shapes back with their roles, and removes them again', () => {
    const ws = openWith(4, {
      initialOverrides: ['foreground', 'ignore', 'hole', 'foreground'],
    });
    removeRow(ws, 1);
    removeRow(ws, 1);
    expect(ws.getDeletedIndices()).toEqual([1, 2]);

    ws.undo();
    expect(ws.getDeletedIndices()).toEqual([1]);
    expect(chosen(ws)).toEqual(['foreground', 'hole', 'foreground']);
    ws.undo();
    expect(ws.getDeletedIndices()).toEqual([]);
    expect(chosen(ws)).toEqual(['foreground', 'ignore', 'hole', 'foreground']);

    ws.redo();
    ws.redo();
    expect(ws.getDeletedIndices()).toEqual([1, 2]);
    ws.destroy();
  });

  it('undoes a role chosen before a removal on the shape it was chosen for', () => {
    const ws = openWith(4);
    choose(ws, 3, 'ignore');
    removeRow(ws, 0);
    expect(chosen(ws)).toEqual(['hole', 'hole', 'ignore']);
    ws.undo();
    ws.undo();
    expect(chosen(ws)).toEqual(['foreground', 'hole', 'hole', 'hole']);
    ws.destroy();
  });

  it('takes a Reset back', () => {
    const ws = openWith(3);
    choose(ws, 0, 'ignore');
    choose(ws, 1, 'foreground');
    press(ws, 'reset');
    expect(chosen(ws)).toEqual(['foreground', 'hole', 'hole']);
    expect(ws.undo().label).toBe('Reset');
    expect(chosen(ws)).toEqual(['ignore', 'foreground', 'hole']);
    ws.destroy();
  });

  it('a Reset that changes nothing is no step', () => {
    const ws = openWith(3);
    press(ws, 'reset');
    expect(ws.canUndo()).toBe(false);
    ws.destroy();
  });

  it('the Undo delete button and Undo stay in step with each other', () => {
    const ws = openWith(3);
    const undoDelete = ws._root.querySelector('[data-action="undo-delete"]');
    removeRow(ws, 1);
    undoDelete.click();
    expect(ws.getDeletedIndices()).toEqual([]);
    // Undo takes the button's own press back: the shape is removed again.
    ws.undo();
    expect(ws.getDeletedIndices()).toEqual([1]);
    expect(undoDelete.disabled).toBe(false);
    ws.undo();
    expect(ws.getDeletedIndices()).toEqual([]);
    expect(undoDelete.disabled).toBe(true);
    ws.destroy();
  });

  it('a new change after an Undo ends the way forward', () => {
    const ws = openWith(3);
    choose(ws, 1, 'ignore');
    ws.undo();
    choose(ws, 2, 'ignore');
    expect(ws.canRedo()).toBe(false);
    ws.undo();
    expect(chosen(ws)).toEqual(['foreground', 'hole', 'hole']);
    ws.destroy();
  });

  it('the next drawing starts with nothing to undo', () => {
    const ws = openWith(3);
    choose(ws, 1, 'ignore');
    ws.open(SIMPLE_SVG, makeAnalysis(2));
    expect(ws.canUndo()).toBe(false);
    ws.destroy();
  });

  it('tells the host each time there is more or less to undo', () => {
    const onHistoryChange = vi.fn();
    const ws = openWith(3, { onHistoryChange });
    onHistoryChange.mockClear();
    choose(ws, 1, 'ignore');
    expect(onHistoryChange).toHaveBeenCalledTimes(1);
    ws.undo();
    expect(onHistoryChange).toHaveBeenCalledTimes(2);
    ws.destroy();
  });

  it('keeps the keyboard in the list when Undo rebuilds it', () => {
    const ws = openWith(4);
    removeRow(ws, 3);
    rows(ws)[1].focus();
    ws.undo();
    expect(document.activeElement).toBe(rows(ws)[1]);
    ws.destroy();
  });

  it('says a count of shapes that are On once, also when all of them changed', () => {
    const ws = openWith(3);
    choose(ws, 1, 'foreground');
    ws.setSelectedIndices([0, 1, 2]);
    choose(ws, 0, 'ignore');
    expect(ws.undo().now).toBe('3 shapes changed. 2 shapes are On.');
    choose(ws, 2, 'foreground');
    choose(ws, 2, 'ignore');
    expect(ws.undo().now).toBe('3 shapes are On.');
    expect(ws.redo().now).toBe('3 shapes, Off. No shapes are On.');
    ws.destroy();
  });

  describe('offsets', () => {
    beforeEach(() => isEnabled.mockReturnValue(true));
    afterEach(() => isEnabled.mockReturnValue(false));

    const box = (ws, i) => rows(ws)[i].querySelector('.svg-prep-offset-input');
    const type = (ws, i, ...values) => {
      for (const value of values) {
        box(ws, i).value = value;
        box(ws, i).dispatchEvent(new Event('input', { bubbles: true }));
      }
    };

    it('typing one offset is one step, however many keys it took', () => {
      const ws = openWith(3);
      type(ws, 0, '1', '1.', '1.2', '1.25');
      expect(ws.getOffsetOverrides()).toEqual([1.25, 0, 0]);
      expect(ws.undo().label).toMatch(/^offset of /);
      expect(ws.getOffsetOverrides()).toEqual([0, 0, 0]);
      expect(box(ws, 0).value).toBe('0');
      expect(ws.canUndo()).toBe(false);
      ws.redo();
      expect(ws.getOffsetOverrides()).toEqual([1.25, 0, 0]);
      expect(box(ws, 0).value).toBe('1.25');
      ws.destroy();
    });

    it('says the offset as it is now, one by name and several by count', () => {
      const ws = openWith(3);
      type(ws, 0, '1.25');
      expect(ws.undo().now).toBe('Circle 1, offset 0 mm.');
      expect(ws.redo().now).toBe('Circle 1, offset 1.25 mm.');
      type(ws, 1, '2');
      ws._root.querySelector('[data-action="reset"]').click();
      expect(ws.undo().now).toBe('2 offsets changed.');
      ws.destroy();
    });

    it('leaving the box ends the step', () => {
      const ws = openWith(3);
      type(ws, 0, '1');
      box(ws, 0).dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      type(ws, 0, '2');
      ws.undo();
      expect(ws.getOffsetOverrides()).toEqual([1, 0, 0]);
      ws.destroy();
    });

    it('typing that ends where it began is passed over', () => {
      const ws = openWith(3);
      choose(ws, 1, 'ignore');
      type(ws, 0, '1', '0');
      expect(ws.undo().label).toMatch(/set to Off$/);
      expect(chosen(ws)).toEqual(['foreground', 'hole', 'hole']);
      ws.destroy();
    });
  });

  it('takes a layer back, and with it the stack it began', () => {
    const ws = createSvgPrepWorkspace(container);
    const { svgString, analysis } = makeNestedAnalysis(3);
    ws.open(svgString, analysis, { layersEnabled: true });
    const menu = layerSelects(ws)[1];
    menu.value = 'layer-2';
    menu.dispatchEvent(new Event('change', { bubbles: true }));
    expect(ws.getLayerAssignments().layers[1]).toBe(2);
    expect(ws.undo().label).toMatch(/set to Layer 2/);
    expect(ws.getLayerAssignments().layers).toBeNull();
    ws.redo();
    expect(ws.getLayerAssignments().layers[1]).toBe(2);
    ws.destroy();
  });

  it('a removal leaves every shape its own layer', () => {
    const ws = createSvgPrepWorkspace(container);
    const { svgString, analysis } = makeNestedAnalysis(3);
    ws.open(svgString, analysis, { layersEnabled: true });
    const menu = layerSelects(ws)[2];
    menu.value = 'layer-3';
    menu.dispatchEvent(new Event('change', { bubbles: true }));
    removeRow(ws, 0);
    expect(ws.getLayerAssignments().layers[2]).toBe(3);
    ws.destroy();
  });
});

// ── A host that shows the shapes in its own way ──────────────────────────────
describe('a host that follows the shapes', () => {
  // Three squares in a row and one below the first, 20 units wide each.
  const FOUR =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">' +
    '<rect x="10" y="10" width="20" height="20"/>' +
    '<rect x="50" y="10" width="20" height="20"/>' +
    '<rect x="90" y="10" width="20" height="20"/>' +
    '<rect x="10" y="60" width="20" height="20"/></svg>';

  /** Opened by a host that keeps what it is told, and gives back `answers`. */
  function hostOf(
    answers = {},
    { svg = FOUR, analysis = analyzeSvg(svg), ...callbacks } = {}
  ) {
    const told = [];
    const ws = createSvgPrepWorkspace(container);
    ws.open(svg, analysis, {
      hosted: true,
      onPictureState: (reason, rows) => {
        told.push([reason, rows]);
        return answers[reason];
      },
      ...callbacks,
    });
    /** What one thing that is done tells, but for `rows`. */
    const after = (act) => {
      told.length = 0;
      act();
      return told.filter(([reason]) => reason !== 'rows');
    };
    return { ws, told, after };
  }
  const row = (ws, i) =>
    ws._refs.objects.querySelector(`.svg-prep-object[data-index="${i}"]`);
  const pane = (ws) => ws._refs.resultPane;
  const viewBox = (ws) => pane(ws).querySelector('svg').getAttribute('viewBox');
  const numbers = ({ x, y, w, h }) => `${x} ${y} ${w} ${h}`;
  const key = (el, name, more = {}) =>
    el.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: name,
        bubbles: true,
        cancelable: true,
        ...more,
      })
    );
  const pointer = (el, type, x, more = {}) =>
    el.dispatchEvent(
      Object.assign(new Event(type, { bubbles: true, cancelable: true }), {
        button: 0,
        clientX: x,
        clientY: 50,
        pointerId: 1,
        pointerType: 'mouse',
        ...more,
      })
    );
  /** The picture 200 pixels wide and 100 high, at the page's corner. */
  const laidOut = (ws) => {
    pane(ws).querySelector('svg').getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 200,
      height: 100,
    });
  };
  const shapeOf = (ws, index) =>
    ws.pictureState().shapes.find((shape) => shape.index === index);

  describe('is told', () => {
    it('that the keyboard came into a row, once, and never where the mouse is', () => {
      const { ws, after } = hostOf();
      const outside = document.body.appendChild(
        document.createElement('button')
      );
      const radio = row(ws, 1).querySelector('input[type="radio"]');
      expect(
        after(() =>
          row(ws, 1).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
        )
      ).toEqual([]);
      expect(after(() => row(ws, 1).focus())).toEqual([['focus', [1]]]);
      expect(after(() => radio.focus())).toEqual([]);
      expect(after(() => row(ws, 1).focus())).toEqual([]);
      expect(after(() => row(ws, 2).focus())).toEqual([['focus', [2]]]);
      expect(after(() => outside.focus())).toEqual([]);
      expect(after(() => radio.focus())).toEqual([['focus', [1]]]);
      ws.close();
      expect(after(() => row(ws, 2).focus())).toEqual([]);
      ws.destroy();
    });

    it('which rows are selected, each time that changes', () => {
      const { ws, after } = hostOf();
      expect(after(() => ws.chooseRow(2))).toEqual([['select', [2]]]);
      expect(after(() => ws.chooseRow(0, { toggle: true }))).toEqual([
        ['select', [2, 0]],
      ]);
      expect(after(() => ws.setSelectedIndices([]))).toEqual([['select', []]]);
      ws.destroy();
    });

    it('a new role once, for one row or for all that are selected', () => {
      const { ws, after } = hostOf();
      expect(after(() => setRole(ws, 1, 'ignore'))).toEqual([['role', [1]]]);
      ws.setSelectedIndices([0, 2, 3]);
      expect(after(() => setRole(ws, 2, 'ignore'))).toEqual([
        ['role', [0, 2, 3]],
      ]);
      expect(after(() => key(row(ws, 1), 'Delete'))).toEqual([
        ['role', [0, 2, 3]],
      ]);
      ws.destroy();
    });

    it('a new role when the shapes already have it', () => {
      let role;
      const { ws } = hostOf(
        {},
        {
          initialOffsets: [0, 1, 0, 0],
          onPictureState: (reason) => {
            if (reason === 'role') role = [shapeOf(ws, 1).role, shapeOf(ws, 1).word];
          },
        }
      );
      setRole(ws, 1, 'ignore');
      expect(role).toEqual(['ignore', 'Off']);
      ws.destroy();
    });

    it('a choice in a layer menu once, and no role beside it', () => {
      const { svgString: svg, analysis } = makeNestedAnalysis(3);
      const { ws, after } = hostOf({}, { svg, analysis, layersEnabled: true });
      expect(after(() => setLayer(ws, 1, 2))).toEqual([['layer', [1]]]);
      expect(after(() => setChoice(ws, 1, 'ignore'))).toEqual([['layer', [1]]]);
      expect(after(() => setLayer(ws, 1, 3))).toEqual([['layer', [1]]]);
      ws.setSelectedIndices([0, 1]);
      expect(after(() => setChoice(ws, 0, 'hole'))).toEqual([
        ['layer', [0, 1]],
      ]);
      ws.destroy();
    });

    it('what the list says of it by itself, word for word, and nothing when it says nothing', () => {
      const said = [];
      const onPictureState = (reason, rows, words) => {
        if (reason !== 'rows') said.push([reason, words]);
      };
      const { ws } = hostOf({}, { onPictureState });
      let heard = listenTo(ws);
      ws.chooseRow(2);
      ws.chooseRow(0, { toggle: true });
      key(row(ws, 0), 'a', { ctrlKey: true });
      expect(said).toEqual(heard().map((words) => ['select', words]));
      expect(said[2][1]).toBe('All 4 shapes selected.');
      expect(said).toHaveLength(3);
      // The shape's own control has said it, or nobody has asked for a word.
      said.length = 0;
      ws.setSelectedIndices([]);
      setRole(ws, 1, 'ignore');
      expect(said).toEqual([
        ['select', ''],
        ['role', ''],
      ]);
      said.length = 0;
      heard = listenTo(ws);
      key(row(ws, 1), 'Delete');
      ws.setSelectedIndices([0, 1, 2]);
      setRole(ws, 1, 'hole');
      expect(said).toEqual([
        ['role', heard()[0]],
        ['select', ''],
        ['role', '3 shapes, Cut out. 1 shape is On.'],
      ]);
      expect(heard()).toHaveLength(2);
      ws.destroy();
    });

    it('what the list says of a layer', () => {
      const { svgString: svg, analysis } = makeNestedAnalysis(3);
      const said = [];
      const onPictureState = (reason, rows, words) => {
        if (reason === 'layer') said.push(words);
        return 'Extra.';
      };
      const { ws } = hostOf({}, { svg, analysis, layersEnabled: true, onPictureState });
      const heard = listenTo(ws);
      setLayer(ws, 1, 2);
      ws.setSelectedIndices([0, 1]);
      setChoice(ws, 0, 'hole');
      expect(said).toEqual(['', '2 shapes, Cut out. 1 shape is On.']);
      expect(heard()).toEqual(['Extra.', '2 shapes, Cut out. 1 shape is On. Extra.']);
      ws.destroy();
    });

    it('no words of a selection that the host counts itself', () => {
      const said = [];
      const onPictureState = (reason, rows, words) => reason === 'select' && said.push(words);
      const { ws } = hostOf({}, { onPictureState, onSelectionChange: () => true });
      ws.chooseRow(2);
      expect(said).toEqual(['']);
      ws.destroy();
    });

    it('to look at the rows again after everything that changes them', () => {
      const seen = [];
      let ws = null;
      const words = () => ws?.pictureState().shapes.map(({ word }) => word);
      ({ ws } = hostOf(
        {},
        {
          onPictureState: (reason) => {
            if (reason === 'rows') seen.push(words());
          },
        }
      ));
      const lookedAt = (act) => {
        seen.length = 0;
        act();
        expect(seen.at(-1)).toEqual(words());
        return words();
      };
      expect(lookedAt(() => setRole(ws, 1, 'ignore'))).toEqual(['On', 'Off', 'On', 'On']);
      expect(lookedAt(() => ws.undo())).toEqual(['On', 'On', 'On', 'On']);
      expect(lookedAt(() => ws.redo())).toEqual(['On', 'Off', 'On', 'On']);
      expect(
        lookedAt(() =>
          ws._root.querySelector('[data-delete-index="0"]').click()
        )
      ).toEqual(['Off', 'On', 'On']);
      expect(lookedAt(() => ws.undo())).toEqual(['On', 'Off', 'On', 'On']);
      expect(
        lookedAt(() => ws._root.querySelector('[data-action="reset"]').click())
      ).toEqual(['On', 'On', 'On', 'On']);
      ws.destroy();
    });

    it('of a layer that nothing else shows yet', () => {
      const { svgString: svg, analysis } = makeNestedAnalysis(2);
      const { ws, told } = hostOf({}, { svg, analysis, layersEnabled: true });
      pane(ws).querySelector('svg').remove();
      told.length = 0;
      setLayer(ws, 1, 2);
      expect(told).toEqual([
        ['rows', []],
        ['layer', [1]],
      ]);
      ws.destroy();
    });

    it('a walk over the picture', () => {
      const { ws, after } = hostOf();
      expect(after(() => key(pane(ws), 'ArrowRight'))).toEqual([['walk', [0]]]);
      expect(after(() => key(pane(ws), 'ArrowRight'))).toEqual([['walk', [1]]]);
      expect(after(() => key(pane(ws), 'End'))).toEqual([['walk', [3]]]);
      expect(after(() => key(pane(ws), 'ArrowDown'))).toEqual([]);
      ws.destroy();
    });

    it.each([
      ['a button', (ws) => pane(ws).querySelector('.svg-prep-zoom-in').click()],
      ['a key', (ws) => key(pane(ws), '-')],
      [
        'the wheel',
        (ws) => pane(ws).dispatchEvent(new WheelEvent('wheel', { deltaY: -1 })),
      ],
      [
        'a drag',
        (ws) => {
          pointer(pane(ws), 'pointerdown', 100);
          pointer(pane(ws), 'pointermove', 120);
        },
      ],
      [
        'two fingers',
        (ws) => {
          for (const pointerId of [1, 2])
            pointer(pane(ws), 'pointerdown', 40 * pointerId, {
              pointerId,
              pointerType: 'touch',
            });
          pointer(pane(ws), 'pointermove', 160, {
            pointerId: 2,
            pointerType: 'touch',
          });
        },
      ],
      ['the host', (ws) => ws.picture.setView({ x: 5, y: 6, w: 70, h: 35 })],
    ])('the view that %s asks for', (_, act) => {
      const { ws, after } = hostOf();
      laidOut(ws);
      expect(after(() => act(ws))).toEqual([['view', []]]);
      expect(viewBox(ws)).not.toBe('0 0 200 100');
      expect(numbers(ws.pictureState().view)).toBe(viewBox(ws));
      ws.destroy();
    });

    it('nothing of the view in an editor that no host holds', () => {
      const { ws, after } = hostOf({}, { hosted: false });
      expect(after(() => key(pane(ws), '+'))).toEqual([]);
      ws.destroy();
    });

    describe('nothing of a new size of the box round the picture', () => {
      const boxes = [];
      beforeEach(() => {
        boxes.length = 0;
        vi.stubGlobal(
          'ResizeObserver',
          class {
            constructor(tell) {
              this.tell = tell;
            }
            observe(el) {
              boxes.push({ el, tell: this.tell });
            }
            disconnect() {}
          }
        );
      });
      afterEach(() => vi.unstubAllGlobals());
      const resize = (ws, height) => {
        pane(ws).querySelector('svg').getBoundingClientRect = () => ({
          left: 0,
          top: 0,
          width: 200,
          height,
        });
        boxes.find(({ el }) => el === pane(ws)).tell();
      };

      it('when it shows less of the drawing', () => {
        const { ws, after } = hostOf();
        const asked = { x: 40, y: 20, w: 80, h: 40 };
        ws.picture.setView(asked);
        resize(ws, 100);
        expect(after(() => resize(ws, 50))).toEqual([]);
        expect(viewBox(ws)).toBe('40 20 80 20');
        expect(ws.pictureState().view).toEqual(asked);
        ws.destroy();
      });

      it('when it fits the whole drawing in again', () => {
        const onPictureMove = vi.fn();
        const { ws, after } = hostOf({}, { onPictureMove });
        resize(ws, 100);
        ws.picture.keepWhole();
        expect(after(() => resize(ws, 50))).toEqual([]);
        expect(viewBox(ws)).toBe('0 0 200 100');
        expect(onPictureMove).not.toHaveBeenCalled();
        ws.destroy();
      });
    });
  });

  describe('may add a sentence', () => {
    const MORE = { role: 'Extra.', layer: 'Extra.', walk: 'Extra.' };

    it('to a role, in one text with the count', () => {
      const { ws } = hostOf(MORE);
      const heard = listenTo(ws);
      setRole(ws, 3, 'ignore');
      expect(heard()).toEqual(['Extra. 3 shapes are On.']);
      ws.setSelectedIndices([0, 1, 2]);
      setRole(ws, 1, 'ignore');
      expect(heard()).toEqual(['Extra. 3 shapes are On.', '3 shapes, Off. No shapes are On. Extra.']);
      ws.destroy();
    });

    it('to a layer, in one text', () => {
      const { svgString: svg, analysis } = makeNestedAnalysis(3);
      const { ws } = hostOf(MORE, { svg, analysis, layersEnabled: true });
      const heard = listenTo(ws);
      setLayer(ws, 0, 2);
      expect(heard()).toEqual(['Extra.']);
      ws.setSelectedIndices([1, 2]);
      setChoice(ws, 1, 'ignore');
      expect(heard()).toEqual(['Extra.', '2 shapes, Off. 1 shape is On. Extra.']);
      // A layer that also turns a shape On is counted, one that only moves it is not.
      ws.setSelectedIndices([]);
      setLayer(ws, 2, 1);
      expect(heard().at(-1)).toBe('Extra. 2 shapes are On.');
      setLayer(ws, 2, 2);
      expect(heard().at(-1)).toBe('Extra.');
      ws.destroy();
    });

    it('to a walk, which the host says itself', () => {
      const onPictureWalk = vi.fn();
      const { ws } = hostOf(MORE, { onPictureWalk });
      const heard = listenTo(ws);
      key(pane(ws), 'ArrowRight');
      expect(onPictureWalk.mock.calls).toEqual([[row(ws, 0), 'Extra.']]);
      expect(heard()).toEqual([]);
      ws.destroy();
    });
  });

  describe('may choose where a key or a button moves the picture', () => {
    const button = (name) => (ws) =>
      pane(ws).querySelector(`.svg-prep-${name}`).click();
    const press =
      (name, more = {}) =>
      (ws) =>
        key(pane(ws), name, more);
    const MOVES = [
      ['in', button('zoom-in'), press('+'), press('=')],
      ['out', button('zoom-out'), press('-')],
      ['fit', button('zoom-fit'), press('0')],
      ['left', button('pan-left'), press('ArrowLeft', { shiftKey: true })],
      ['right', button('pan-right'), press('ArrowRight', { shiftKey: true })],
      ['up', button('pan-up'), press('ArrowUp', { shiftKey: true })],
      ['down', button('pan-down'), press('ArrowDown', { shiftKey: true })],
    ];

    it.each(MOVES)('%s, from each of its doors', (kind, ...doors) => {
      const onPictureMove = vi.fn(() => ({ x: 1, y: 2, w: 30, h: 15 }));
      const { ws } = hostOf({}, { onPictureMove });
      for (const move of doors) {
        ws.picture.setView({ x: 40, y: 20, w: 80, h: 40 });
        onPictureMove.mockClear();
        move(ws);
        expect(onPictureMove.mock.calls).toEqual([
          [kind, { x: 40, y: 20, w: 80, h: 40 }],
        ]);
        expect(viewBox(ws)).toBe('1 2 30 15');
      }
      ws.destroy();
    });

    it('with the bare arrows of the Hand tool too', () => {
      const onPictureMove = vi.fn();
      const { ws } = hostOf({}, { onPictureMove });
      ws.picture.setTool('hand');
      key(pane(ws), 'ArrowUp');
      expect(onPictureMove.mock.calls.map(([kind]) => kind)).toEqual(['up']);
      ws.destroy();
    });

    it.each(MOVES)('%s, and the usual rule stays when it does not', (_, ...doors) => {
      const { ws } = hostOf({}, { onPictureMove: () => null });
      const { ws: alone } = hostOf();
      for (const move of doors) {
        for (const each of [ws, alone]) {
          each.picture.setView({ x: 40, y: 20, w: 80, h: 40 });
          move(each);
        }
        expect(viewBox(ws)).toBe(viewBox(alone));
        expect(viewBox(ws)).not.toBe('40 20 80 40');
      }
      ws.destroy();
      alone.destroy();
    });

    it.each([
      ['PageUp', 'higher'],
      ['PageDown', 'lower'],
    ])('%s asks for a height, and the browser scrolls when there is none', (name, kind) => {
      const view = { x: 40, y: 20, w: 80, h: 40 };
      const onPictureMove = vi.fn(() => view);
      const { ws, after } = hostOf({}, { onPictureMove });
      ws.picture.setView(view);
      const press = (to) => {
        const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
        to.dispatchEvent(event);
        return event.defaultPrevented;
      };
      expect(press(pane(ws))).toBe(true);
      expect(onPictureMove.mock.calls).toEqual([[kind, view]]);
      onPictureMove.mockReturnValue(null);
      expect(press(pane(ws))).toBe(false);
      // Not the picture's keys: those of a row in the list.
      onPictureMove.mockClear();
      expect(press(row(ws, 0))).toBe(false);
      expect(onPictureMove).not.toHaveBeenCalled();
      // The view is the same one, so there is no move to tell of.
      onPictureMove.mockReturnValue(view);
      expect(after(() => press(pane(ws)))).toEqual([]);
      expect(viewBox(ws)).toBe('40 20 80 40');
      ws.destroy();
      const { ws: alone } = hostOf();
      expect(press(pane(alone))).toBe(false);
      alone.destroy();
    });

    it('and is not asked by the wheel, a drag or two fingers', () => {
      const onPictureMove = vi.fn();
      const { ws, after } = hostOf({}, { onPictureMove });
      laidOut(ws);
      const views = after(() => {
        pane(ws).dispatchEvent(new WheelEvent('wheel', { deltaY: 1 }));
        pointer(pane(ws), 'pointerdown', 100);
        pointer(pane(ws), 'pointermove', 120);
        pointer(pane(ws), 'pointerup', 120);
        for (const pointerId of [1, 2])
          pointer(pane(ws), 'pointerdown', 40 * pointerId, {
            pointerId,
            pointerType: 'touch',
          });
        pointer(pane(ws), 'pointermove', 160, {
          pointerId: 2,
          pointerType: 'touch',
        });
      });
      expect(views).toHaveLength(3);
      expect(onPictureMove).not.toHaveBeenCalled();
      ws.destroy();
    });
  });

  describe('can ask for the shapes', () => {
    it('as the rows show them', () => {
      const { ws } = hostOf();
      setRole(ws, 1, 'ignore');
      setRole(ws, 2, 'hole');
      const state = ws.pictureState();
      expect(
        state.shapes.map(({ index, role, word }) => [index, role, word])
      ).toEqual([
        [0, 'foreground', 'On'],
        [1, 'ignore', 'Off'],
        [2, 'hole', 'Cut out'],
        [3, 'foreground', 'On'],
      ]);
      for (const { index, name, word } of state.shapes)
        expect(row(ws, index).getAttribute('aria-label')).toMatch(
          new RegExp(`^${name}, ${word}\\. Small, `)
        );
      expect(state.shapes[0].name).toBe('Rectangle 1');
      expect(state.shapes.map(({ layer }) => layer)).toEqual([1, 1, 1, 1]);
      expect(state).toMatchObject({
        traced: false,
        layerWords: [],
        natural: { x: 0, y: 0, w: 200, h: 100 },
        view: { x: 0, y: 0, w: 200, h: 100 },
      });
      ws.destroy();
    });

    it('and says which of them the editor itself left Off, whatever a person did since', () => {
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 450"><rect width="600" height="450" fill="#efe9dc"/><circle cx="250" cy="190" r="16" fill="#1a1a1a"/></svg>';
      const { ws } = hostOf({}, { svg, analysis: analyzeSvg(svg) });
      const left = () =>
        ws
          .pictureState()
          .shapes.map(({ role, startsOff }) => [role, startsOff]);
      expect(left()).toEqual([
        ['ignore', true],
        ['foreground', false],
      ]);
      setRole(ws, 0, 'foreground');
      setRole(ws, 1, 'ignore');
      expect(left()).toEqual([
        ['foreground', true],
        ['ignore', false],
      ]);
      ws.destroy();
    });

    it('with their layers, in the words of the menus', () => {
      const { svgString: svg, analysis } = makeNestedAnalysis(3);
      const { ws } = hostOf(
        {},
        {
          svg,
          analysis: { ...analysis, isCompoundPathOnly: true },
          layersEnabled: true,
          layerHeights: () => [
            { mm: 0.8, way: 'up' },
            { mm: 1.6, way: 'up' },
            { mm: 1.2, way: 'in' },
          ],
        }
      );
      setLayer(ws, 2, 3);
      const state = ws.pictureState();
      expect(state.traced).toBe(true);
      expect(state.layerWords).toEqual([
        'Layer 1, 0.8 mm up',
        'Layer 2, 1.6 mm up',
        'Layer 3, 1.2 mm in',
      ]);
      expect(state.shapes.map(({ layer, word }) => [layer, word])).toEqual([
        [1, 'Layer 1, 0.8 mm up'],
        [1, 'Layer 1, 0.8 mm up'],
        [3, 'Layer 3, 1.2 mm in'],
      ]);
      ws.destroy();
    });

    it('without the wall left out and without a row that has no path', () => {
      const analysis = analyzeSvg(FOUR);
      analysis.elements[0].element.setAttribute('data-background', 'true');
      analysis.elements[0].autoRole = 'ignore';
      analysis.elements[2].pathData = '';
      const { ws } = hostOf({}, { analysis });
      const indexes = () => ws.pictureState().shapes.map(({ index }) => index);
      expect(indexes()).toEqual([1, 3]);
      // A wall that somebody turns on is a shape again.
      setRole(ws, 0, 'foreground');
      expect(indexes()).toEqual([0, 1, 3]);
      ws.destroy();
    });

    it('and gets an empty list while there is no drawing', () => {
      const nothing = {
        shapes: [],
        traced: false,
        layerWords: [],
        natural: null,
        view: null,
      };
      const ws = createSvgPrepWorkspace(container);
      expect(ws.pictureState()).toEqual(nothing);
      ws.open(FOUR, { ...analyzeSvg(FOUR), elements: [] }, { hosted: true });
      expect(ws.pictureState().shapes).toEqual([]);
      ws.open(FOUR, analyzeSvg(FOUR), { hosted: true, layersEnabled: true });
      expect(ws.pictureState().shapes).toHaveLength(4);
      ws.close();
      expect(ws.pictureState()).toEqual(nothing);
      ws.destroy();
    });

    it('and gets no view of a drawing that has no view box', () => {
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg"><rect width="9" height="9"/></svg>';
      const { ws } = hostOf({}, { svg });
      expect(ws.pictureState()).toMatchObject({ natural: null, view: null });
      expect(ws.pictureState().shapes).toHaveLength(1);
      ws.destroy();
    });

    it('and the list is searched once for 210 of them', () => {
      const svg = readFileSync(
        resolve(__dirname, '../fixtures/svg-edit/many-shapes-210.svg'),
        'utf8'
      );
      const { ws } = hostOf({}, { svg });
      const list = ws._refs.objects;
      const all = vi.spyOn(list, 'querySelectorAll');
      const one = vi.spyOn(list, 'querySelector');
      expect(ws.pictureState().shapes).toHaveLength(210);
      expect(all).toHaveBeenCalledTimes(1);
      expect(one).not.toHaveBeenCalled();
      ws.destroy();
    });

    it('and knows each again after a removal, but not after a new trace', () => {
      const { ws } = hostOf();
      const { key: third } = shapeOf(ws, 2);
      const place = () =>
        ws.pictureState().shapes.find((shape) => shape.key === third)?.index;
      ws._root.querySelector('[data-delete-index="0"]').click();
      expect(place()).toBe(1);
      ws.undo();
      expect(place()).toBe(2);
      ws._root.querySelector('[data-delete-index="2"]').click();
      expect(place()).toBeUndefined();
      ws.open(FOUR, analyzeSvg(FOUR), { hosted: true });
      expect(place()).toBeUndefined();
      ws.destroy();
    });

    it('and a new drawing starts with all of it in view', () => {
      const { ws } = hostOf();
      ws.picture.setView({ x: 5, y: 6, w: 70, h: 35 });
      ws.open(FOUR, analyzeSvg(FOUR), { hosted: true });
      expect(numbers(ws.pictureState().view)).toBe('0 0 200 100');
      ws.destroy();
    });
  });

  describe('can act on the rows', () => {
    it('with a role that is said, and that Undo takes back', () => {
      const { ws, told, after } = hostOf();
      const heard = listenTo(ws);
      expect(after(() => ws.setRole([1], 'ignore'))).toEqual([['role', [1]]]);
      ws.setRole([0, 2], 'hole');
      expect(heard()).toEqual([
        'Rectangle 2, Off. 3 shapes are On.',
        '2 shapes, Cut out. 1 shape is On.',
      ]);
      expect(ws.undo().label).toBe('2 shapes set to Cut out');
      told.length = 0;
      expect(ws.undo().label).toBe('Rectangle 2 set to Off');
      expect(shapeOf(ws, 1).role).toBe('foreground');
      expect(told).toContainEqual(['rows', []]);
      ws.destroy();
    });

    it('by walking down the list and up again, to either end', () => {
      const onPictureWalk = vi.fn();
      const { ws, after } = hostOf({}, { onPictureWalk });
      const walks = (by, ...from) => after(() => ws.walkBy(by, ...from));
      expect(walks(-1)).toEqual([['walk', [0]]]);
      expect(ws.walkBy(-1)).toBe(false);
      expect(walks(1)).toEqual([['walk', [1]]]);
      expect(walks(1)).toEqual([['walk', [2]]]);
      expect(walks(-1)).toEqual([['walk', [1]]]);
      expect(walks(1, 2)).toEqual([['walk', [3]]]);
      expect(walks(1)).toEqual([]);
      expect(ws.walkBy(1)).toBe(false);
      expect(ws.walkBy(-1)).toBe(true);
      expect(onPictureWalk).toHaveBeenLastCalledWith(row(ws, 2), undefined);
      // No row to walk from.
      expect(walks(1, null)).toEqual([['walk', [0]]]);
      ws.destroy();
    });

    it('by walking to the nearest shape one way', () => {
      const { ws, after } = hostOf();
      const walks = (way, ...from) => after(() => ws.walkToward(way, ...from));
      expect(walks('down')).toEqual([['walk', [0]]]);
      expect(walks('down')).toEqual([['walk', [3]]]);
      expect(ws.walkToward('down')).toBe(false);
      expect(walks('left')).toEqual([]);
      expect(walks('right', 1)).toEqual([['walk', [2]]]);
      expect(ws.walkToward('left')).toBe(true);
      ws.destroy();
    });

    it('by walking to one row, if there is such a row', () => {
      const { ws, after } = hostOf();
      expect(after(() => ws.walkTo(2))).toEqual([['walk', [2]]]);
      expect(ws.walkTo(0)).toBe(true);
      expect(ws.walkTo(4)).toBe(false);
      ws.destroy();
    });

    // A narrow shape and a wide one, by where they start and end. Which one is
    // nearer by its middle is not the one with the nearer start, or end.
    it.each([
      ['right', [100, 104], [70, 130], 2],
      ['right', [80, 84], [60, 140], 1],
      ['down', [100, 104], [70, 130], 2],
      ['down', [80, 84], [60, 140], 1],
    ])(
      '%s to %j or %j, by the middle of each, however its path is written',
      (way, narrow, wide, nearer) => {
        const paths = [[10, 30], narrow, wide].map(([from, to]) =>
          way === 'right'
            ? `<path d="M${from} 45H${to}v10H${from}z"/>`
            : `<path d="M45 ${from}V${to}h10V${from}z"/>`
        );
        const svg =
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">' +
          `${paths.join('')}</svg>`;
        const { ws, after } = hostOf({}, { svg });
        expect(after(() => ws.walkToward(way, 0))).toEqual([
          ['walk', [nearer]],
        ]);
        ws.destroy();
      }
    );

    it('and a path that nobody can read has a row but no place', async () => {
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">' +
        '<rect x="10" y="40" width="20" height="20"/>' +
        '<path d="M60 50 L oops"/>' +
        '<rect x="150" y="40" width="20" height="20"/></svg>';
      const { ws, after } = hostOf({}, { svg, initialOffsets: [0, 1, 0] });
      await ws.whenReady();
      // The result has it as it is, Offset or no.
      expect(shapeOf(ws, 1).pathData).toBe('M60 50 L oops');
      expect(after(() => ws.walkToward('right', 0))).toEqual([['walk', [2]]]);
      expect(after(() => ws.walkBy(-1))).toEqual([['walk', [1]]]);
      ws.destroy();
    });

    it('and never walks onto the wall left out, as the arrow keys do', () => {
      const box = (x, y, w, h) =>
        `d="M${x} ${y}L${x + w} ${y}L${x + w} ${y + h}L${x} ${y + h}Z"`;
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">' +
        `<path data-background="true" ${box(0, 0, 200, 100)}/>` +
        `<path ${box(10, 40, 20, 20)}/><path ${box(170, 40, 20, 20)}/></svg>`;
      const analysis = analyzeSvg(svg);
      analysis.elements[0].autoRole = 'ignore';
      const { ws, after } = hostOf({}, { svg, analysis });
      expect(after(() => ws.walkBy(1))).toEqual([['walk', [1]]]);
      expect(ws.walkBy(-1)).toBe(false);
      expect(after(() => ws.walkToward('right'))).toEqual([['walk', [2]]]);
      expect(after(() => ws.walkToward('left', null))).toEqual([['walk', [1]]]);
      expect(after(() => key(pane(ws), 'ArrowRight'))).toEqual([['walk', [0]]]);
      ws.destroy();
    });
  });

  describe('gets each shape with its own Offset', () => {
    // 2 units are 1 mm.
    const WIDTH = { designWidthMm: 100 };
    const wide = (pathData) => getPathBBox(pathData).width;
    // Each inside the one before it, and one beside them.
    const OUTER = 'M20 10 H180 V90 H20 Z';
    const INNER = 'M60 30 H140 V70 H60 Z';
    const CORE = 'M90 45 H110 V55 H90 Z';
    const LONE = 'M2 2 H6 V6 H2 Z';
    /** The rings of one traced path. */
    function traced(rings = [OUTER, INNER, CORE]) {
      const analysis = analyzeSvg(FOUR);
      return {
        ...analysis,
        isCompoundPathOnly: true,
        elements: rings.map((pathData, i) => ({
          ...analysis.elements[i],
          pathData,
          autoRole: 'foreground',
        })),
      };
    }

    it('larger when it is On, smaller when it is Cut out, as drawn when it is Off', async () => {
      const { ws } = hostOf({}, { ...WIDTH, initialOffsets: [1, 1, 0, 0] });
      await ws.whenReady();
      setRole(ws, 1, 'hole');
      expect(wide(shapeOf(ws, 0).pathData)).toBeCloseTo(24, 1);
      expect(wide(shapeOf(ws, 1).pathData)).toBeCloseTo(16, 1);
      expect(wide(shapeOf(ws, 2).pathData)).toBe(20);
      setRole(ws, 0, 'ignore');
      expect(wide(shapeOf(ws, 0).pathData)).toBe(20);
      ws.destroy();
    });

    /** How wide each shape is that is not Off, the widest first. */
    const widths = (ws) =>
      ws
        .pictureState()
        .shapes.filter(({ role }) => role !== 'ignore')
        .map(({ pathData }) => +wide(pathData).toFixed(1))
        .sort((a, b) => b - a);

    it('in a trace by the rings kept round it, as the result has it', async () => {
      const { ws } = hostOf(
        {},
        { ...WIDTH, analysis: traced(), initialOffsets: [0, 1, 1] }
      );
      await ws.whenReady();
      const inResult = async () => {
        await ws.whenCombined();
        const drawn = ws.getResult().match(/ d="([^"]+)"/)[1];
        return drawn
          .split(/(?=M)/)
          .filter((ring) => ring.trim())
          .map((ring) => +wide(ring).toFixed(1))
          .sort((a, b) => b - a);
      };
      // A hole in the first shrinks, and what stands in the hole grows.
      expect(widths(ws)).toEqual([160, 76, 24]);
      expect(await inResult()).toEqual(widths(ws));
      setRole(ws, 0, 'ignore');
      expect(widths(ws)).toEqual([84, 16]);
      expect(await inResult()).toEqual(widths(ws));
      ws.destroy();
    });

    it('in a trace with layers in the same way, by the tree it has', async () => {
      const { ws } = hostOf(
        {},
        {
          ...WIDTH,
          analysis: traced(),
          initialOffsets: [0, 1, 1],
          layersEnabled: true,
        }
      );
      await ws.whenReady();
      buildNestingTree.mockClear();
      expect(widths(ws)).toEqual([160, 76, 24]);
      expect(buildNestingTree).not.toHaveBeenCalled();
      ws.destroy();
    });

    it('in a trace by the rows as they are after a removal', async () => {
      for (const layersEnabled of [false, true]) {
        const { ws } = hostOf(
          {},
          {
            ...WIDTH,
            analysis: traced([LONE, OUTER, INNER]),
            initialOffsets: [0, 0, 1],
            layersEnabled,
          }
        );
        await ws.whenReady();
        expect(widths(ws)).toEqual([160, 76, 4]);
        ws._root.querySelector('[data-delete-index="0"]').click();
        expect(widths(ws)).toEqual([160, 76]);
        ws.undo();
        expect(widths(ws)).toEqual([160, 76, 4]);
        ws.destroy();
      }
    });

    it('with an empty path when the Offset leaves nothing of it', async () => {
      const { ws } = hostOf({}, { ...WIDTH, initialOffsets: [-6, 0, 0, 0] });
      await ws.whenReady();
      expect(shapeOf(ws, 0)).toMatchObject({ role: 'foreground', pathData: '' });
      ws.destroy();
    });

    describe('from its box', () => {
      beforeEach(() => isEnabled.mockReturnValue(true));
      afterEach(() => isEnabled.mockReturnValue(false));

      it('and is told to look again, as it is for another width', async () => {
        const { ws, told } = hostOf({}, WIDTH);
        await ws.whenReady();
        const lookedAt = async (act) => {
          told.length = 0;
          act();
          await vi.waitFor(() => expect(told).toContainEqual(['rows', []]));
          return wide(shapeOf(ws, 0).pathData);
        };
        const typed = () => {
          const box = row(ws, 0).querySelector('.svg-prep-offset-input');
          box.value = '1';
          box.dispatchEvent(new Event('input', { bubbles: true }));
        };
        expect(await lookedAt(typed)).toBeCloseTo(24, 1);
        const narrower = () => ws.setDesignWidthMm(50);
        expect(await lookedAt(narrower)).toBeCloseTo(28, 1);
        ws.destroy();
      });
    });

    it('but is told nothing of it once it is closed', async () => {
      const { ws, told } = hostOf({}, { ...WIDTH, initialOffsets: [1, 0, 0, 0] });
      ws.close();
      told.length = 0;
      await ws.whenReady();
      expect(told).toEqual([]);
      ws.destroy();
    });

    it('as drawn until the rings can be read, and is then told to look again', async () => {
      for (const analysis of [undefined, traced()]) {
        const { ws, told } = hostOf(
          {},
          { ...WIDTH, analysis, initialOffsets: [1, 1, 0, 0] }
        );
        const drawn = wide(shapeOf(ws, 0).pathData);
        told.length = 0;
        await ws.whenReady();
        expect(told).toEqual([['rows', []]]);
        expect(wide(shapeOf(ws, 0).pathData)).toBeCloseTo(drawn + 4, 1);
        ws.destroy();
      }
      // Without an Offset there is nothing new to look at.
      const { ws, told } = hostOf();
      told.length = 0;
      await ws.whenReady();
      expect(told).toEqual([]);
      ws.destroy();
    });

    it('worked out once, until its Offset, its width or what lies round it changes', async () => {
      const { ws } = hostOf(
        {},
        {
          ...WIDTH,
          analysis: traced([OUTER, INNER]),
          initialOffsets: [0, 1],
        }
      );
      await ws.whenReady();
      const times = () => {
        offsetRings.mockClear();
        ws.pictureState();
        ws.pictureState();
        return offsetRings.mock.calls.length;
      };
      expect(times()).toBe(1);
      expect(times()).toBe(0);
      setRole(ws, 0, 'ignore');
      expect(times()).toBe(1);
      ws.setDesignWidthMm(50);
      expect(times()).toBe(1);
      buildNestingTree.mockClear();
      setRole(ws, 0, 'foreground');
      expect(times()).toBe(1);
      expect(buildNestingTree).not.toHaveBeenCalled();
      ws.destroy();
    });
  });
});
