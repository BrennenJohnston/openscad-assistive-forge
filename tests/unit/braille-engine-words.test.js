/**
 * A braille engine failure in plain words. The translator says where the
 * failure happened (the engine did not start, or it refused this text), and
 * the panel's error box, Translate to braille and Translate to text say it
 * without the engine's own error.
 *
 * @license GPL-3.0-or-later
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const DOWN_TO_BRAILLE =
  'The braille engine did not start, so the text was not translated to braille. Reload the page to try again.';
const DOWN_TO_TEXT =
  'The braille engine did not start, so the braille was not translated to text. Reload the page to try again.';
const REFUSED_TO_BRAILLE =
  'The braille engine could not translate this text, so it was not translated to braille. Change the text or choose another braille table.';
const REFUSED_TO_TEXT =
  'The braille engine could not translate this braille back to text. Change the braille or choose another braille table.';

/** A worker that answers each message as the real one does. */
function stubWorker({ starts = true, translates = true, answers = true }) {
  class StubWorker {
    postMessage({ id, type }) {
      if (!answers && type !== 'init') return;
      const ok = type === 'init' ? starts : translates;
      setTimeout(() =>
        this.onmessage?.({
          data: {
            id,
            type,
            result: ok
              ? { success: true, translation: '\u2801', inputPos: [0] }
              : { success: false, error: 'liblouis said no (test)' },
          },
        })
      );
    }
    terminate() {}
  }
  vi.stubGlobal('Worker', StubWorker);
}

describe('the braille translator says where a failure happened', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const load = () => import('../../src/js/braille-translator.js');

  it('an engine that did not start', async () => {
    stubWorker({ starts: false });
    const { translateText } = await load();
    const error = await translateText('a', 'en-ueb-g2.ctb').catch((e) => e);
    expect(error.code).toBe('BRAILLE_ENGINE_DOWN');
  });

  it('a running engine that refused this text', async () => {
    stubWorker({ translates: false });
    const { translateText } = await load();
    const error = await translateText('a', 'en-ueb-g2.ctb').catch((e) => e);
    expect(error.code).toBe('BRAILLE_TEXT_FAILED');
  });

  it('an engine that stopped answering', async () => {
    vi.useFakeTimers();
    stubWorker({ answers: false });
    const { translateText } = await load();
    const result = translateText('a', 'en-ueb-g2.ctb').catch((e) => e);
    await vi.advanceTimersByTimeAsync(16000);
    expect((await result).code).toBe('BRAILLE_ENGINE_DOWN');
  });
});

describe('the braille panel says it in plain words', () => {
  let translateText;
  let backTranslateText;
  let panel;
  const coded = (code) =>
    Object.assign(new Error('Aborted(CompileError: test)'), { code });

  beforeEach(async () => {
    vi.resetModules();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    translateText = vi.fn();
    backTranslateText = vi.fn();
    vi.doMock('../../src/js/braille-translator.js', () => ({
      translateText,
      backTranslateText,
      getTables: vi.fn(async () => ({
        tables: [{ file: 'en-ueb-g2.ctb', label: 'English (UEB) Grade 2' }],
        defaultTable: 'en-ueb-g2.ctb',
      })),
      disposeTranslator: vi.fn(),
    }));
    vi.doMock('../../src/js/ui-generator.js', () => ({
      setParameterValue: vi.fn(() => true),
    }));
    vi.doMock('../../src/js/announcer.js', () => ({
      announce: vi.fn(),
      announceImmediate: vi.fn(),
    }));
    panel = await import('../../src/js/braille-panel.js');
    const { stateManager } = await import('../../src/js/state.js');
    document.body.innerHTML =
      '<div id="app"><div id="parametersContainer"></div></div>';
    const defaults = { Line_1: '', Braille_1: '' };
    stateManager.setState({ parameters: { ...defaults }, defaults });
    panel.initBraillePanel({
      mode: 'sign',
      lineParams: ['Line_1'],
      brailleLineParams: ['Braille_1'],
      tablesCatalog: '/liblouis/tables.json',
      defaultTable: 'en-ueb-g2.ctb',
    });
  });

  afterEach(() => {
    panel.destroyBraillePanel();
    document.body.innerHTML = '';
    vi.doUnmock('../../src/js/braille-translator.js');
    vi.doUnmock('../../src/js/ui-generator.js');
    vi.doUnmock('../../src/js/announcer.js');
    vi.restoreAllMocks();
  });

  const SETTLE = { timeout: 8000, interval: 25 };
  const errors = () => document.getElementById('brailleErrors').textContent;
  const status = () =>
    document.getElementById('brailleFieldStatus').textContent;
  function type(text) {
    const input = document.getElementById('brailleTextInput');
    input.value = text;
    input.dispatchEvent(new Event('input'));
  }

  it.each([
    ['BRAILLE_ENGINE_DOWN', DOWN_TO_BRAILLE],
    ['BRAILLE_TEXT_FAILED', REFUSED_TO_BRAILLE],
  ])('the error box, %s', async (code, said) => {
    translateText.mockRejectedValue(coded(code));
    type('ROOM 101');
    await vi.waitFor(() => expect(errors()).toContain(said), SETTLE);
    expect(errors()).not.toContain('CompileError');
  });

  it.each([
    ['BRAILLE_ENGINE_DOWN', DOWN_TO_BRAILLE],
    ['BRAILLE_TEXT_FAILED', REFUSED_TO_BRAILLE],
  ])('Translate to braille, %s', async (code, said) => {
    translateText.mockRejectedValue(coded(code));
    document.getElementById('brailleTextInput').value = 'ROOM 101';
    document.getElementById('brailleFieldFromText').click();
    await vi.waitFor(() => expect(status()).toBe(said), SETTLE);
  });

  it.each([
    ['BRAILLE_ENGINE_DOWN', DOWN_TO_TEXT],
    ['BRAILLE_TEXT_FAILED', REFUSED_TO_TEXT],
    ['PART_NOT_LOADED', DOWN_TO_TEXT],
  ])('Translate to text, %s', async (code, said) => {
    backTranslateText.mockRejectedValue(coded(code));
    document.getElementById('brailleFieldInput').value = '\u2801\u2803';
    document.getElementById('brailleFieldToText').click();
    await vi.waitFor(() => expect(status()).toBe(said), SETTLE);
  });

  it('a fault that is not the engine keeps its own words', async () => {
    translateText.mockRejectedValue(new Error('something else (test)'));
    type('ROOM 101');
    await vi.waitFor(
      () =>
        expect(errors()).toContain(
          'Braille translation is unavailable: something else (test).'
        ),
      SETTLE
    );
  });
});
