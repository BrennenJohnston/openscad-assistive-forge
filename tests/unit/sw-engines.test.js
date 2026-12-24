// @vitest-environment node
/**
 * The service worker and the downloaded engines: public/sw.js itself, run in
 * a sandbox with a stand-in Cache API. A new version of the app deletes its
 * old caches but keeps the engines; a kept engine is answered from its cache;
 * the worker never stores an engine on its own; Clear Cache still empties
 * everything.
 * @license GPL-3.0-or-later
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, it, expect, vi } from 'vitest';

const SOURCE = readFileSync(
  path.resolve(__dirname, '../../public/sw.js'),
  'utf8'
);
const ORIGIN = 'https://forge.example';
const ENGINE_URL = `${ORIGIN}/wasm/engines/official-2026-10-18/openscad.wasm?v=45ce2aedc3356ea1`;

/**
 * A message channel whose reply arrives in a microtask, so a case on fake
 * timers sees it before any wait of the worker's runs out.
 */
class StandInChannel {
  constructor() {
    const port1 = { onmessage: null };
    this.port1 = port1;
    this.port2 = {
      postMessage: (data) =>
        queueMicrotask(() => port1.onmessage?.({ data })),
    };
  }
}

/** A page that answers the worker's STALE_FILE question with `handled`. */
function pageThatAnswers(id, url, handled) {
  const page = {
    id,
    url,
    navigate: vi.fn(async () => {}),
    asked: [],
    postMessage: vi.fn((message, ports = []) => {
      page.asked.push(message.type);
      if (message.type === 'STALE_FILE') ports[0]?.postMessage({ handled });
    }),
  };
  return page;
}

function load(initialCaches, { client = null, clients = null } = {}) {
  const pages = clients ?? (client ? [client] : []);
  const stores = new Map(
    Object.entries(initialCaches).map(([name, entries]) => [
      name,
      new Map(Object.entries(entries)),
    ])
  );
  // A real cache keeps full addresses, also for a path it is given.
  const full = (req) =>
    new URL(typeof req === 'string' ? req : req.url, ORIGIN).href;
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        // A host may send `Vary: Origin`, and the page's own request for a
        // script never has the headers of the worker's: a real cache then
        // finds the file only when it is told to ignore that.
        match: async (req, options) => {
          const found = store.get(full(req));
          return found?.varies && !options?.ignoreVary ? undefined : found;
        },
        put: async (req, res) => store.set(full(req), res),
        delete: async (req) => store.delete(full(req)),
        keys: async () => [...store.keys()].map((url) => ({ url })),
        addAll: async () => {},
      };
    },
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
  };
  const handlers = {};
  const fetch = vi.fn(async () => ({
    status: 200,
    clone() {
      return this;
    },
    from: 'network',
  }));
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type, fn) => {
      handlers[type] = fn;
    },
    registration: { installing: null, waiting: null },
    skipWaiting: async () => {},
    clients: {
      claim: async () => {},
      matchAll: async () => pages,
      get: async (id) => pages.find((page) => page.id === id) ?? null,
    },
  };
  // The test's own clock and timers, so a case can use vitest's fake ones.
  const context = vm.createContext({
    self,
    caches,
    fetch,
    URL,
    Request: class {
      constructor(url) {
        this.url = String(url);
      }
    },
    Promise,
    MessageChannel: StandInChannel,
    Date: globalThis.Date,
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (id) => globalThis.clearTimeout(id),
    console: { log() {}, warn() {}, error() {} },
  });
  new vm.Script(SOURCE).runInContext(context);
  return { handlers, stores, fetch, registration: self.registration };
}

async function dispatchFetch(
  handlers,
  url,
  cache = 'default',
  clientId = undefined
) {
  let answer;
  handlers.fetch({
    request: { url, method: 'GET', cache, mode: 'cors' },
    clientId,
    respondWith: (promise) => {
      answer = promise;
    },
  });
  return answer;
}

/** The host's answer for a path it does not have: the page, 200, text/html. */
const fallbackHtml = () => ({
  status: 200,
  headers: {
    get: (name) =>
      name === 'content-type' ? 'text/html; charset=utf-8' : null,
  },
  clone() {
    return this;
  },
  from: 'fallback',
});

/** A real file's answer. */
const realFile = (type) => ({
  status: 200,
  headers: { get: (name) => (name === 'content-type' ? type : null) },
  clone() {
    return this;
  },
  from: 'network',
});

describe('the service worker and the downloaded engines', () => {
  it('a new version deletes its old caches and keeps the engines', async () => {
    const { handlers, stores } = load({
      'openscad-forge-build-old': { a: 1 },
      'openscad-forge-__SW_CACHE_VERSION__': { b: 1 },
      'forge-engines-v1': { [ENGINE_URL]: { kept: true } },
    });
    let done;
    handlers.activate({ waitUntil: (p) => (done = p) });
    await done;
    expect([...stores.keys()].sort()).toEqual(
      ['forge-engines-v1', 'openscad-forge-__SW_CACHE_VERSION__'].sort()
    );
  });

  it('answers a kept engine from its cache without asking the network', async () => {
    const kept = { kept: true };
    const { handlers, fetch } = load({
      'forge-engines-v1': { [ENGINE_URL]: kept },
    });
    expect(await dispatchFetch(handlers, ENGINE_URL)).toBe(kept);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('fetches an engine that is not kept and stores it nowhere', async () => {
    const { handlers, fetch, stores } = load({});
    const answer = await dispatchFetch(handlers, ENGINE_URL);
    expect(answer.from).toBe('network');
    expect(fetch).toHaveBeenCalledTimes(1);
    for (const store of stores.values()) expect(store.size).toBe(0);
  });

  it('goes to the network past a kept copy when asked to reload it', async () => {
    const { handlers, fetch } = load({
      'forge-engines-v1': { [ENGINE_URL]: { kept: true } },
    });
    const answer = await dispatchFetch(handlers, ENGINE_URL, 'reload');
    expect(answer.from).toBe('network');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('Clear Cache empties the engines too', async () => {
    const { handlers, stores } = load({
      'openscad-forge-__SW_CACHE_VERSION__': { b: 1 },
      'forge-engines-v1': { [ENGINE_URL]: { kept: true } },
    });
    let done;
    handlers.message({
      data: { type: 'CLEAR_CACHE' },
      ports: [],
      waitUntil: (p) => (done = p),
    });
    await done;
    expect(stores.size).toBe(0);
  });
});

describe('the service worker after a deploy', () => {
  // The worker asks again for about 15 s before it takes a file as gone.
  const RETRIES_MS = 15_000;

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not store the host's HTML fallback under an asset's address, and sends the page to reload once", async () => {
    vi.useFakeTimers();
    const client = {
      id: 'page-1',
      url: `${ORIGIN}/`,
      navigate: vi.fn(async () => {}),
    };
    const { handlers, stores, fetch } = load(
      { 'openscad-forge-v9': {} },
      { client }
    );
    fetch.mockImplementation(async () => fallbackHtml());
    const first = dispatchFetch(
      handlers,
      `${ORIGIN}/assets/index-old.css`,
      'default',
      'page-1'
    );
    await vi.advanceTimersByTimeAsync(RETRIES_MS + 1_000);
    const answer = await first;
    expect(answer.from).toBe('fallback');
    const stored = [...stores.values()].flatMap((store) => [...store.keys()]);
    expect(stored).not.toContain(`${ORIGIN}/assets/index-old.css`);
    expect(client.navigate).toHaveBeenCalledWith(`${ORIGIN}/`);
    const second = dispatchFetch(
      handlers,
      `${ORIGIN}/assets/index-old.js`,
      'default',
      'page-1'
    );
    await vi.advanceTimersByTimeAsync(RETRIES_MS + 1_000);
    await second;
    expect(client.navigate).toHaveBeenCalledTimes(1);
  });

  it('asks again for a file the host has not got yet, past the browser copy, and answers the real one without a reload', async () => {
    vi.useFakeTimers();
    const client = {
      id: 'page-3',
      url: `${ORIGIN}/`,
      navigate: vi.fn(async () => {}),
    };
    const { handlers, stores, fetch } = load({}, { client });
    fetch
      .mockImplementationOnce(async () => fallbackHtml())
      .mockImplementationOnce(async () => fallbackHtml())
      .mockImplementation(async () => realFile('application/javascript'));
    const pending = dispatchFetch(
      handlers,
      `${ORIGIN}/assets/late-abc.js`,
      'default',
      'page-3'
    );
    await vi.advanceTimersByTimeAsync(RETRIES_MS + 1_000);
    const answer = await pending;
    expect(answer.from).toBe('network');
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls[1][1]).toMatchObject({ cache: 'reload' });
    const stored = [...stores.values()].flatMap((store) => [...store.keys()]);
    expect(stored).toContain(`${ORIGIN}/assets/late-abc.js`);
    expect(client.navigate).not.toHaveBeenCalled();
  });

  it('a file that never comes: the page reloads once, and only after the retries', async () => {
    vi.useFakeTimers();
    const client = {
      id: 'page-4',
      url: `${ORIGIN}/?example=tactile-map`,
      navigate: vi.fn(async () => {}),
    };
    const { handlers, fetch } = load({}, { client });
    fetch.mockImplementation(async () => fallbackHtml());
    const pending = dispatchFetch(
      handlers,
      `${ORIGIN}/assets/gone-abc.js`,
      'default',
      'page-4'
    );
    await vi.advanceTimersByTimeAsync(RETRIES_MS - 1_000);
    expect(client.navigate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    await pending;
    expect(client.navigate).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(5);
  });

  it('a new page at the same address within a minute of a reload is not reloaded again', async () => {
    vi.useFakeTimers();
    // The reloaded page has a new id, and the app has dropped ?example= from
    // its address by the time a file fails.
    const before = {
      id: 'page-5',
      url: `${ORIGIN}/?example=tactile-map`,
      navigate: vi.fn(async () => {}),
    };
    const after = {
      id: 'page-6',
      url: `${ORIGIN}/`,
      navigate: vi.fn(async () => {}),
    };
    const { handlers, fetch } = load({}, { clients: [before, after] });
    fetch.mockImplementation(async () => fallbackHtml());
    const first = dispatchFetch(
      handlers,
      `${ORIGIN}/assets/gone-abc.js`,
      'default',
      'page-5'
    );
    await vi.advanceTimersByTimeAsync(RETRIES_MS + 1_000);
    await first;
    expect(before.navigate).toHaveBeenCalledTimes(1);
    const second = dispatchFetch(
      handlers,
      `${ORIGIN}/assets/gone-abc.js`,
      'default',
      'page-6'
    );
    await vi.advanceTimersByTimeAsync(RETRIES_MS + 1_000);
    await second;
    expect(after.navigate).not.toHaveBeenCalled();
  });

  it('a minute after a reload the same address may be reloaded again', async () => {
    vi.useFakeTimers();
    const before = {
      id: 'page-7',
      url: `${ORIGIN}/`,
      navigate: vi.fn(async () => {}),
    };
    const later = {
      id: 'page-8',
      url: `${ORIGIN}/`,
      navigate: vi.fn(async () => {}),
    };
    const { handlers, fetch } = load({}, { clients: [before, later] });
    fetch.mockImplementation(async () => fallbackHtml());
    const first = dispatchFetch(
      handlers,
      `${ORIGIN}/assets/gone-abc.js`,
      'default',
      'page-7'
    );
    await vi.advanceTimersByTimeAsync(RETRIES_MS + 1_000);
    await first;
    await vi.advanceTimersByTimeAsync(60_000);
    const second = dispatchFetch(
      handlers,
      `${ORIGIN}/assets/gone-abc.js`,
      'default',
      'page-8'
    );
    await vi.advanceTimersByTimeAsync(RETRIES_MS + 1_000);
    await second;
    expect(later.navigate).toHaveBeenCalledTimes(1);
  });

  it('a page that keeps itself after a file is gone is asked, and not reloaded', async () => {
    vi.useFakeTimers();
    const page = pageThatAnswers('page-7', `${ORIGIN}/`, true);
    const { handlers, fetch } = load({}, { client: page });
    fetch.mockImplementation(async () => fallbackHtml());
    const pending = dispatchFetch(
      handlers,
      `${ORIGIN}/assets/gone-abc.js`,
      'default',
      'page-7'
    );
    await vi.advanceTimersByTimeAsync(RETRIES_MS + 2_000);
    const answer = await pending;
    expect(answer.from).toBe('fallback');
    expect(page.asked).toEqual(['STALE_FILE']);
    expect(page.navigate).not.toHaveBeenCalled();
  });

  it('a page that does not answer within a second is reloaded once, as before', async () => {
    vi.useFakeTimers();
    const page = pageThatAnswers('page-8', `${ORIGIN}/`, undefined);
    page.postMessage.mockImplementation((message) =>
      page.asked.push(message.type)
    );
    const { handlers, fetch } = load({}, { client: page });
    fetch.mockImplementation(async () => fallbackHtml());
    const pending = dispatchFetch(
      handlers,
      `${ORIGIN}/assets/gone-abc.js`,
      'default',
      'page-8'
    );
    await vi.advanceTimersByTimeAsync(RETRIES_MS + 500);
    expect(page.navigate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_500);
    await pending;
    expect(page.asked).toEqual(['STALE_FILE']);
    expect(page.navigate).toHaveBeenCalledTimes(1);
  });

  it('a page that answers it cannot keep itself is reloaded once', async () => {
    vi.useFakeTimers();
    const page = pageThatAnswers('page-9', `${ORIGIN}/`, false);
    const { handlers, fetch } = load({}, { client: page });
    fetch.mockImplementation(async () => fallbackHtml());
    const pending = dispatchFetch(
      handlers,
      `${ORIGIN}/assets/gone-abc.js`,
      'default',
      'page-9'
    );
    await vi.advanceTimersByTimeAsync(RETRIES_MS + 1_000);
    await pending;
    expect(page.navigate).toHaveBeenCalledTimes(1);
  });

  it('the answer does not wait for a reload the person declined', async () => {
    vi.useFakeTimers();
    // "Leave site?" answered Stay: the browser never settles the navigation.
    const client = {
      id: 'page-10',
      url: `${ORIGIN}/`,
      navigate: vi.fn(() => new Promise(() => {})),
    };
    const { handlers, fetch } = load({}, { client });
    fetch.mockImplementation(async () => fallbackHtml());
    let settled = false;
    const pending = dispatchFetch(
      handlers,
      `${ORIGIN}/assets/gone-abc.js`,
      'default',
      'page-10'
    ).then((answer) => {
      settled = true;
      return answer;
    });
    await vi.advanceTimersByTimeAsync(RETRIES_MS + 2_000);
    expect(client.navigate).toHaveBeenCalledTimes(1);
    expect(settled).toBe(true);
    expect((await pending).from).toBe('fallback');
  });

  it('does not store an HTML fallback for a font either, and leaves the page alone', async () => {
    const client = {
      id: 'page-2',
      url: `${ORIGIN}/`,
      navigate: vi.fn(async () => {}),
    };
    const { handlers, stores, fetch } = load({}, { client });
    fetch.mockImplementation(async () => fallbackHtml());
    await dispatchFetch(
      handlers,
      `${ORIGIN}/fonts/Missing.ttf`,
      'default',
      'page-2'
    );
    const stored = [...stores.values()].flatMap((store) => [...store.keys()]);
    expect(stored).not.toContain(`${ORIGIN}/fonts/Missing.ttf`);
    expect(client.navigate).not.toHaveBeenCalled();
  });

  it('stores a real stylesheet as before', async () => {
    const { handlers, stores, fetch } = load({});
    fetch.mockImplementation(async () => realFile('text/css'));
    await dispatchFetch(handlers, `${ORIGIN}/assets/index-new.css`);
    const stored = [...stores.values()].flatMap((store) => [...store.keys()]);
    expect(stored).toContain(`${ORIGIN}/assets/index-new.css`);
  });

  it("the trim never removes the shell's own files", async () => {
    const entries = {
      [`${ORIGIN}/`]: { from: 'shell' },
      [`${ORIGIN}/index.html`]: { from: 'shell' },
      [`${ORIGIN}/assets/index-abc.js`]: { from: 'shell' },
      [`${ORIGIN}/assets/index-abc.css`]: { from: 'shell' },
    };
    for (let i = 0; i < 420; i++)
      entries[`${ORIGIN}/sounds/set/file-${i}.wav`] = { from: 'sound' };
    // The worker's own cache in the sandbox carries the uninjected version token.
    const { handlers, stores, fetch } = load({
      'openscad-forge-__SW_CACHE_VERSION__': entries,
    });
    fetch.mockImplementation(async () => realFile('application/wasm'));
    await dispatchFetch(
      handlers,
      `${ORIGIN}/wasm/openscad-official/openscad.wasm`
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    const keys = [...stores.values()].flatMap((store) => [...store.keys()]);
    expect(keys).toEqual(
      expect.arrayContaining([
        `${ORIGIN}/`,
        `${ORIGIN}/index.html`,
        `${ORIGIN}/assets/index-abc.js`,
        `${ORIGIN}/assets/index-abc.css`,
      ])
    );
    expect(keys.filter((k) => k.includes('/sounds/')).length).toBeLessThan(420);
  });
});

describe('keeping the files for offline use', () => {
  const LIST = ['/examples/a.scad', '/examples/b.scad', '/assets/part-1.js'];
  const ask = async (handlers) => {
    let done;
    handlers.message({
      data: { type: 'KEEP_FOR_OFFLINE' },
      waitUntil: (promise) => (done = promise),
    });
    await done;
  };
  const answers = (gone = [], list = LIST) => async (request) => {
    const url = typeof request === 'string' ? request : request.url;
    if (url === '/offline-files.json') {
      return {
        ok: true,
        status: 200,
        json: async () => [...list],
        clone() {
          return this;
        },
      };
    }
    if (gone.some((part) => url.endsWith(part))) return fallbackHtml();
    return realFile('text/plain');
  };
  const kept = (stores) =>
    [...stores.values()]
      .flatMap((store) => [...store.keys()])
      .filter((key) => key !== `${ORIGIN}/offline-files.json`)
      .sort();

  it("the trim takes a library's files, not the ones kept for offline use", async () => {
    const { handlers, stores, fetch } = load({});
    fetch.mockImplementation(answers());
    await ask(handlers);
    const store = stores.get('openscad-forge-__SW_CACHE_VERSION__');
    for (let i = 0; i < 420; i++)
      store.set(`${ORIGIN}/libraries/big/file-${i}.scad`, { from: 'library' });
    await dispatchFetch(handlers, `${ORIGIN}/wasm/potrace/potrace.wasm`);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const left = kept(stores);
    expect(left).toEqual(
      expect.arrayContaining(LIST.map((file) => ORIGIN + file))
    );
    expect(left.filter((key) => key.includes('/libraries/')).length).toBeLessThan(420);
  });

  it('keeps every file of the list, and asks for none it has', async () => {
    const { handlers, stores, fetch } = load({
      'openscad-forge-__SW_CACHE_VERSION__': {
        [`${ORIGIN}/examples/a.scad`]: { from: 'before' },
      },
    });
    fetch.mockImplementation(answers());
    await ask(handlers);
    expect(kept(stores)).toEqual(LIST.map((file) => ORIGIN + file).sort());
    const asked = fetch.mock.calls.map(([request]) => request.url ?? request);
    expect(asked).not.toContain(`${ORIGIN}/examples/a.scad`);
  });

  it("does not keep the host's page in place of a file it no longer has", async () => {
    const { handlers, stores, fetch } = load({});
    fetch.mockImplementation(answers(['part-1.js']));
    await ask(handlers);
    expect(kept(stores)).not.toContain(`${ORIGIN}/assets/part-1.js`);
    expect(kept(stores)).toContain(`${ORIGIN}/examples/b.scad`);
  });

  it("does not keep the host's page in place of the list itself", async () => {
    const { handlers, stores, fetch } = load({});
    fetch.mockImplementation(async () => ({
      ...fallbackHtml(),
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected token <');
      },
      clone() {
        return this;
      },
    }));
    await ask(handlers);
    expect([...stores.values()].flatMap((store) => [...store.keys()])).toEqual([]);
  });

  it('leaves what a lost connection cut off for the next visit', async () => {
    const { handlers, stores, fetch } = load({});
    const online = answers();
    fetch.mockImplementation(async (request) => {
      if (request.url?.endsWith('b.scad')) throw new TypeError('Failed to fetch');
      return online(request);
    });
    await ask(handlers);
    fetch.mockImplementation(online);
    await ask(handlers);
    expect(kept(stores)).toEqual(LIST.map((file) => ORIGIN + file).sort());
  });

  it('answers the page from a kept file on a host that sends Vary', async () => {
    const varies = { from: 'kept', varies: true };
    const { handlers, fetch } = load({
      'openscad-forge-__SW_CACHE_VERSION__': {
        [`${ORIGIN}/assets/part-1.js`]: varies,
        [`${ORIGIN}/offline-page`]: varies,
      },
      'forge-engines-v1': { [`${ORIGIN}/wasm/engines/x/openscad.js`]: varies },
    });
    fetch.mockImplementation(async () => {
      throw new TypeError('Failed to fetch');
    });
    for (const path of [
      '/assets/part-1.js',
      '/offline-page',
      '/wasm/engines/x/openscad.js',
    ]) {
      expect(await dispatchFetch(handlers, ORIGIN + path)).toBe(varies);
    }
  });

  it('stops as soon as a newer version of the worker is there', async () => {
    const { handlers, stores, fetch, registration } = load({});
    const long = Array.from({ length: 40 }, (_, i) => `/examples/${i}.scad`);
    const online = answers([], long);
    fetch.mockImplementation(async (request) => {
      if (request.url?.endsWith('/5.scad')) registration.installing = {};
      return online(request);
    });
    await ask(handlers);
    // The four under way are finished, and no other is begun.
    expect(kept(stores).length).toBeLessThan(12);
    const before = fetch.mock.calls.length;
    registration.installing = null;
    registration.waiting = {};
    await ask(handlers);
    expect(fetch.mock.calls.length).toBe(before);
  });
});
