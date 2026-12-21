/**
 * A worker whose file did not load (an update took it from the host): the
 * browser fires a bare error event, not an ErrorEvent. The engine and the
 * braille translator report it as a part of the app that did not load, and
 * the engine does not wait for the same missing file a second time.
 *
 * @license GPL-3.0-or-later
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { RenderController } from '../../src/js/render-controller.js';
import { previewFailureSentence } from '../../src/js/error-translator.js';

const sentence = (stopped) =>
  `Part of the app did not load, so ${stopped}. Check your connection, then reload the page.`;

/** A Worker whose file never arrives, or whose script fails once loaded. */
function workerThat(fails) {
  const made = [];
  class FakeWorker {
    constructor(url) {
      made.push(String(url));
      setTimeout(() => {
        this.onerror?.(
          fails === 'to load'
            ? new Event('error')
            : new ErrorEvent('error', { message: 'Uncaught RangeError' })
        );
      }, 0);
    }
    postMessage() {}
    terminate() {}
  }
  vi.stubGlobal('Worker', FakeWorker);
  return made;
}

/** An engine that has rendered once, so the next render starts a new one. */
function usedEngine() {
  const controller = new RenderController();
  controller.enginePath = '/engines/forge/openscad.js';
  controller.worker = { postMessage() {}, terminate() {} };
  controller.ready = true;
  controller._moduleUsed = true;
  return controller;
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the engine, its worker file gone', () => {
  it('says the file was not made, after one start', async () => {
    const made = workerThat('to load');
    const onProgress = vi.fn();
    const error = await usedEngine()
      .render('cube(1);', {}, { onProgress })
      .catch((e) => e);
    expect(error.code).toBe('PART_NOT_LOADED');
    expect(error.message).toBe(sentence('the file was not made'));
    expect(made).toHaveLength(1);
    // The working state shows while the engine starts.
    expect(onProgress).toHaveBeenCalled();
  });

  it('a preview says the preview was not made', async () => {
    workerThat('to load');
    const error = await usedEngine()
      .render('cube(1);', {})
      .catch((e) => e);
    expect(previewFailureSentence(error)).toBe(
      sentence('the preview was not made')
    );
  });

  it('a script that loaded and failed keeps the engine words and the second start', async () => {
    const made = workerThat('after loading');
    const error = await usedEngine()
      .render('cube(1);', {})
      .catch((e) => e);
    expect(error.code).toBe('ENGINE_RESTART_FAILED');
    expect(made).toHaveLength(2);
  });
});

describe('the braille translator, its worker file gone', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reports a part that did not load, not a slow worker', async () => {
    // The service worker asks the host again for about 15 s before the
    // browser gives up on the file.
    class LateFailingWorker {
      constructor() {
        setTimeout(() => this.onerror?.(new Event('error')), 16000);
      }
      postMessage() {}
      terminate() {}
    }
    vi.stubGlobal('Worker', LateFailingWorker);
    const { translateText } = await import(
      '../../src/js/braille-translator.js'
    );
    const result = translateText('room', 'en-ueb-g2.ctb').catch((e) => e);
    await vi.advanceTimersByTimeAsync(17000);
    const error = await result;
    expect(error.code).toBe('PART_NOT_LOADED');
  });
});
