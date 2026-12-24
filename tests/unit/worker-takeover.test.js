import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TAKEOVER_GRACE_MS } from '../../src/js/worker-takeover.js';
import { RenderController } from '../../src/js/render-controller.js';

// A worker that is loaded only when the test says so, and the page's service
// worker container, which can change hands.
const workers = [];
class StandInWorker {
  constructor() {
    this.sent = [];
    this.ended = false;
    workers.push(this);
  }
  postMessage(message) {
    this.sent.push(message);
  }
  terminate() {
    this.ended = true;
  }
  say(type, payload = {}) {
    this.onmessage({ data: { type, payload } });
  }
}

describe('a new service worker takes charge while the engine starts', () => {
  let container;
  const takeOver = () => container.dispatchEvent(new Event('controllerchange'));

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    workers.length = 0;
    vi.stubGlobal('Worker', StandInWorker);
    container = new EventTarget();
    container.controller = {};
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: container,
    });
  });

  afterEach(() => {
    delete navigator.serviceWorker;
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const start = () => {
    const controller = new RenderController();
    const started = controller.init({ enginePath: '/wasm/test-engine' });
    return { controller, started };
  };

  it('starts another worker when the first was lost, and finishes with it', async () => {
    const { started } = start();
    takeOver();
    vi.advanceTimersByTime(TAKEOVER_GRACE_MS);
    expect(workers).toHaveLength(2);
    expect(workers[0].ended).toBe(true);
    expect(workers[1].sent).toEqual(workers[0].sent);
    workers[1].say('READY');
    await expect(started).resolves.toBeUndefined();
  });

  it('leaves a worker alone that is heard from after the change', async () => {
    const { started } = start();
    takeOver();
    workers[0].say('PROGRESS', { percent: -1, message: 'Loading' });
    vi.advanceTimersByTime(TAKEOVER_GRACE_MS * 2);
    expect(workers).toHaveLength(1);
    workers[0].say('READY');
    await started;
    takeOver();
    vi.advanceTimersByTime(TAKEOVER_GRACE_MS * 2);
    expect(workers).toHaveLength(1);
  });

  it('does not start one over on a first visit, or after it was ended', () => {
    container.controller = null;
    start();
    takeOver();
    vi.advanceTimersByTime(TAKEOVER_GRACE_MS);
    expect(workers).toHaveLength(1);

    container.controller = {};
    const { controller } = start();
    takeOver();
    controller.terminate();
    vi.advanceTimersByTime(TAKEOVER_GRACE_MS);
    expect(workers).toHaveLength(2);
  });
});
