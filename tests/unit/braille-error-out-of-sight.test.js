/**
 * The braille panel's error box out of sight (the drawer closed on a phone,
 * the Customizer collapsed): a new error is also shown as the app's toast,
 * once, and not while the Alt View has set the panel aside.
 *
 * @license GPL-3.0-or-later
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../src/js/braille-translator.js', () => ({
  translateText: vi.fn(async () => {
    throw new Error('the braille engine did not start');
  }),
  backTranslateText: vi.fn(async () => ''),
  getTables: vi.fn(async () => ({
    tables: [{ file: 'en-ueb-g2.ctb', label: 'English (UEB) Grade 2' }],
    defaultTable: 'en-ueb-g2.ctb',
  })),
  disposeTranslator: vi.fn(),
}));
vi.mock('../../src/js/ui-generator.js', () => ({
  setParameterValue: vi.fn(() => true),
}));
vi.mock('../../src/js/announcer.js', () => ({
  announce: vi.fn(),
  announceImmediate: vi.fn(),
}));
vi.mock('../../src/js/error-translator.js', () => ({
  showErrorToast: vi.fn(),
}));

import {
  initBraillePanel,
  destroyBraillePanel,
} from '../../src/js/braille-panel.js';
import { showErrorToast } from '../../src/js/error-translator.js';
import { stateManager } from '../../src/js/state.js';

const SETTLE = { timeout: 8000, interval: 25 };
const SAID =
  'Braille translation is unavailable: the braille engine did not start. Reload the page to try again.';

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

/** Whether the browser draws the error box. */
function boxInSight(inSight) {
  Element.prototype.checkVisibility = vi.fn(function () {
    return this.id === 'brailleErrors' ? inSight : true;
  });
}

describe('braille panel, its error box out of sight', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    destroyBraillePanel();
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('data-ui-variant');
    delete Element.prototype.checkVisibility;
    vi.restoreAllMocks();
  });

  it('shows the error as a toast, once while it stays the same', async () => {
    boxInSight(false);
    mountSign();
    type('ROOM 101');
    await vi.waitFor(() => expect(errors()).toContain(SAID), SETTLE);
    expect(showErrorToast).toHaveBeenCalledTimes(1);
    expect(showErrorToast).toHaveBeenCalledWith({ message: SAID });

    type('ROOM 102');
    await new Promise((r) => setTimeout(r, 1200));
    expect(showErrorToast).toHaveBeenCalledTimes(1);
  });

  it('with the box in sight, the box alone says it', async () => {
    boxInSight(true);
    mountSign();
    type('ROOM 101');
    await vi.waitFor(() => expect(errors()).toContain(SAID), SETTLE);
    expect(showErrorToast).not.toHaveBeenCalled();
  });

  it('in the Alt View, where the panel has stepped aside, no toast', async () => {
    boxInSight(false);
    document.documentElement.setAttribute('data-ui-variant', 'mono');
    mountSign();
    type('ROOM 101');
    await vi.waitFor(() => expect(errors()).toContain(SAID), SETTLE);
    expect(showErrorToast).not.toHaveBeenCalled();
  });
});
