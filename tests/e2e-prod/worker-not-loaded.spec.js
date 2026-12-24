import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { startHostLike } from './helpers/host-like-server.js';

// A tab left open across an update: the host no longer has any file of the
// build the tab runs, and the new service worker has emptied the app's
// caches. A worker the tab had not started yet, or whose copy the browser
// no longer keeps, cannot start. The tab says so in plain words and stays
// put; it does not reload and lose the open project.

const ASSETS = path.join(process.cwd(), 'dist', 'assets');
const inWords = (stopped) =>
  `Part of the app did not load, so ${stopped}. Check your connection, then reload the page.`;

let host;

test.beforeAll(async () => {
  test.skip(!fs.existsSync(ASSETS), 'needs a build in dist (npm run build)');
  host = await startHostLike();
});

test.afterAll(async () => {
  await host?.close();
});

test.afterEach(() => {
  for (const name of fs.readdirSync(ASSETS)) host.missing(name, 0);
});

function recordPageLoads(page) {
  const loads = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      loads.push(request.url());
    }
  });
  return loads;
}

async function openCharm(page) {
  // Without its list the service worker stores nothing ahead of time: a tab
  // that has only the files it used itself.
  host.missing('offline-files.json', 10 * 60_000);
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    localStorage.setItem('openscad-forge-theme', 'dark');
  });
  await page.goto(`${host.url}/?example=q-charm`);
  await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, {
    timeout: 60_000,
  });
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    state: 'attached',
    timeout: 180_000,
  });
  await page.locator('#saveProjectNotNow').click({ timeout: 60_000 });
  await expect(page.locator('#statusArea')).toHaveText('Preview ready', {
    timeout: 120_000,
  });
}

async function update(page, { browserCacheToo = false } = {}) {
  for (const name of fs.readdirSync(ASSETS)) host.missing(name, 10 * 60_000);
  await page.evaluate(async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith('openscad-forge-'))
        .map((key) => caches.delete(key))
    );
  });
  if (browserCacheToo) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.clearBrowserCache');
  }
}

test('a preview whose engine cannot start again says so, and the page stays', async ({
  page,
}) => {
  await openCharm(page);
  // The browser keeps the engine's file for a year; only a cleared cache
  // leaves the tab without it.
  await update(page, { browserCacheToo: true });
  const loads = recordPageLoads(page);
  await page.evaluate(() => {
    const slider = document.querySelector(
      '#parametersContainer input[type="range"]'
    );
    slider.value = String(Number(slider.value) + Number(slider.step || 1));
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  });
  // The working state while the engine starts, not the earlier result.
  await expect(page.locator('#statusArea')).toHaveText('Rendering preview...', {
    timeout: 5_000,
  });
  await expect(page.locator('#statusArea')).toHaveText(
    inWords('the preview was not made'),
    { timeout: 60_000 }
  );
  expect(loads, 'no page load after the update').toEqual([]);
});

test('braille opened after an update says its text was not translated', async ({
  page,
}) => {
  await openCharm(page);
  await update(page);
  const loads = recordPageLoads(page);
  await page.getByRole('button', { name: 'Main Page' }).first().click();
  await page.locator('[data-example="braille-sign"]').first().click();
  await page.locator('#saveProjectNotNow').click({ timeout: 60_000 });
  await expect(page.locator('#brailleErrors')).toContainText(
    inWords('the text was not translated to braille'),
    { timeout: 60_000 }
  );
  expect(loads, 'no page load after the update').toEqual([]);
});
