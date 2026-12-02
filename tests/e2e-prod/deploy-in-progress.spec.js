import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { startHostLike } from './helpers/host-like-server.js';

// A deploy reaches the host's parts one at a time. For some seconds a page of
// the new build can be answered with the site's page in place of one of its
// own files, under the year-long cache header of a real /assets/ file. The
// page must wait for the file, not reload itself again and again, and a file
// that never comes must cost one reload at most.

const ASSETS = path.join(process.cwd(), 'dist', 'assets');
const MAP_PAGE = '/?example=tactile-map&type=place';
const SLOW_FILE = 'hole-placement';

function builtFile(prefix) {
  return fs
    .readdirSync(ASSETS)
    .find((name) => name.startsWith(`${prefix}-`) && name.endsWith('.js'));
}

let host;

test.beforeAll(async () => {
  test.skip(!fs.existsSync(ASSETS), 'needs a build in dist (npm run build)');
  host = await startHostLike();
});

test.afterAll(async () => {
  await host?.close();
});

async function openWithWorkerInCharge(page) {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    localStorage.setItem('openscad-forge-theme', 'dark');
  });
  await page.goto(`${host.url}/`);
  await page.waitForFunction(
    () => !!navigator.serviceWorker?.controller,
    null,
    {
      timeout: 60_000,
    }
  );
  // Leaving while the engine starts would read as a crash on the next page,
  // which then opens in recovery mode: a load that is not the worker's.
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    state: 'attached',
    timeout: 180_000,
  });
}

// A page load is a navigation request: the app's own tidying of its address
// (it drops ?example= once the example is open) changes the URL in place.
function recordPageLoads(page) {
  const loads = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      loads.push(request.url().replace(host.url, ''));
    }
  });
  return loads;
}

function backgroundLoadFailures(page) {
  const said = [];
  page.on('console', (message) => {
    if (message.text().includes('did not load in the background'))
      said.push(message.text());
  });
  return said;
}

test.describe('A page opened while a deploy is still spreading', () => {
  test('a file a few seconds late: the page waits for it and does not reload', async ({
    page,
  }) => {
    const file = builtFile(SLOW_FILE);
    expect(file, `dist/assets holds ${SLOW_FILE}-*.js`).toBeTruthy();
    await openWithWorkerInCharge(page);
    expect(
      host.requests.some((r) => r.name === file),
      'the Main Page does not ask for the drawing tools, so the map page is the first to'
    ).toBe(false);

    const failures = backgroundLoadFailures(page);
    host.missing(file, 5_000);
    const loads = recordPageLoads(page);
    await page.goto(`${host.url}${MAP_PAGE}`);
    await page.waitForTimeout(25_000);

    expect(loads, 'page loads: the visit itself and no reload').toEqual([
      MAP_PAGE,
    ]);
    expect(failures, 'the drawing tools loaded in the background').toEqual([]);
    const usable = await page.evaluate(
      (url) =>
        import(url).then(
          () => true,
          () => false
        ),
      `/assets/${file}`
    );
    expect(usable, 'the page can use the late file').toBe(true);
  });

  test('a file that never comes: one reload at most', async ({ page }) => {
    const file = builtFile(SLOW_FILE);
    await openWithWorkerInCharge(page);
    host.missing(file, 120_000);
    const loads = recordPageLoads(page);
    await page.goto(`${host.url}${MAP_PAGE}`);
    await page.waitForTimeout(45_000);

    expect(
      loads.length,
      `page loads, the visit itself and one reload: ${loads.join(' ')}`
    ).toBe(2);
    expect(loads.join(' '), 'no load was the crash recovery').not.toContain(
      'recovery'
    );
  });
});
