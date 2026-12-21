/**
 * The braille panel when the liblouis worker's file did not load: its error
 * box (an alert) and Translate to braille say what stopped and the way back,
 * and the alert waits while a dialog is open, where it would not be said.
 *
 * @license GPL-3.0-or-later
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../src/js/braille-translator.js', () => {
  const notLoaded = () =>
    Object.assign(new Error('liblouis worker failed: undefined'), {
      code: 'PART_NOT_LOADED',
    });
  return {
    translateText: vi.fn(async () => {
      throw notLoaded();
    }),
    backTranslateText: vi.fn(async () => ''),
    getTables: vi.fn(async () => ({
      tables: [{ file: 'en-ueb-g2.ctb', label: 'English (UEB) Grade 2' }],
      defaultTable: 'en-ueb-g2.ctb',
    })),
    disposeTranslator: vi.fn(),
  };
});
vi.mock('../../src/js/ui-generator.js', () => ({
  setParameterValue: vi.fn(() => true),
}));
vi.mock('../../src/js/announcer.js', () => ({
  announce: vi.fn(),
  announceImmediate: vi.fn(),
}));

import {
  initBraillePanel,
  destroyBraillePanel,
} from '../../src/js/braille-panel.js';
import { stateManager } from '../../src/js/state.js';

const SAID =
  'Part of the app did not load, so the text was not translated to braille. Check your connection, then reload the page.';
const SETTLE = { timeout: 8000, interval: 25 };

function mountSign() {
  document.body.innerHTML =
    '<div id="app"><div id="parametersContainer"></div></div>';
  const defaults = { Line_1: '', Braille_1: '' };
  stateManager.setState({ parameters: { ...defaults }, defaults });
  initBraillePanel({
    mode: 'sign',
    lineParams: ['Line_1'],
    brailleLineParams: ['Braille_1'],
    tablesCatalog: '/liblouis/tables.json',
    defaultTable: 'en-ueb-g2.ctb',
  });
}

function type(text) {
  const input = document.getElementById('brailleTextInput');
  input.value = text;
  input.dispatchEvent(new Event('input'));
}

const errors = () => document.getElementById('brailleErrors')?.textContent;

describe('braille panel, the worker file gone', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mountSign();
  });

  afterEach(() => {
    destroyBraillePanel();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('the error box says what stopped', async () => {
    type('ROOM 101');
    await vi.waitFor(() => expect(errors()).toContain(SAID), SETTLE);
    expect(errors()).not.toContain('liblouis');
  });

  it('the error box waits while a dialog is open', async () => {
    document.getElementById('app').inert = true;
    type('ROOM 101');
    await new Promise((r) => setTimeout(r, 1500));
    expect(errors() || '').not.toContain('did not load');
    document.getElementById('app').inert = false;
    await vi.waitFor(() => expect(errors()).toContain(SAID), SETTLE);
  });

  it('Translate to braille says what stopped', async () => {
    type('ROOM 101');
    document.getElementById('brailleFieldFromText').click();
    await vi.waitFor(
      () =>
        expect(document.getElementById('brailleFieldStatus').textContent).toBe(
          SAID
        ),
      SETTLE
    );
  });
});
