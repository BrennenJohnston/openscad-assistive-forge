import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { startHostLike } from './helpers/host-like-server.js';

// A deploy reaches the host's parts one at a time. For some seconds a page of
// the new build can ask for one of its own files and find it missing. The
// page must wait for the file, not reload itself again and again, and a file
// that never comes must cost one reload at most. The host answers a missing
// code file "not found", never kept; a catch-all rewrite to the site's page
// would answer it with the page under a real file's year-long cache header,
// which the browser keeps.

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
  // Without its list the worker stores nothing ahead of time, so the page is
  // the first to ask for a file, as on a first visit in the middle of a deploy.
  host.missing('offline-files.json', 600_000);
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

  test('a file that never comes on the Main Page: one reload at most', async ({
    page,
  }) => {
    const file = builtFile(SLOW_FILE);
    await openWithWorkerInCharge(page);
    host.missing(file, 120_000);
    const loads = recordPageLoads(page);
    page
      .evaluate((url) => import(url), `/assets/${file}`)
      // The reload takes the page away mid-import, which is the point.
      .catch((error) => error);
    await page.waitForTimeout(45_000);

    expect(
      loads.length,
      `page loads, one reload: ${loads.join(' ')}`
    ).toBe(1);
    expect(loads.join(' '), 'no load was the crash recovery').not.toContain(
      'recovery'
    );
  });

  test('a file that never comes with a project open: the banner, no reload, the work kept', async ({
    page,
  }) => {
    const file = builtFile(SLOW_FILE);
    await openWithWorkerInCharge(page);
    await page.goto(`${host.url}/?example=simple-box`);
    await expect(page.locator('.preview-state-indicator')).toHaveClass(
      /state-current/,
      { timeout: 120_000 }
    );
    const mode = page.locator('#uiModeToggle');
    if ((await mode.getAttribute('aria-checked')) !== 'true') await mode.click();
    await page.locator('#expertModeToggle').click();
    await page
      .locator('#expertModePanel .cm-content, #expert-mode-textarea')
      .first()
      .click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('\n// kept across the update\n');
    const unsaved = page.locator('#editorDirtyIndicator');
    await expect(unsaved).toHaveClass(/visible/);

    const asked = [];
    page.on('dialog', async (dialog) => {
      asked.push(dialog.type());
      await dialog.dismiss();
    });
    host.missing(file, 120_000);
    const loads = recordPageLoads(page);
    const started = Date.now();
    const outcome = await page.evaluate(
      (url) =>
        import(url).then(
          () => 'loaded',
          () => 'failed'
        ),
      `/assets/${file}`
    );

    expect(outcome, 'the tool hears at once that its file failed').toBe(
      'failed'
    );
    expect(Date.now() - started, 'within the retries and the question').toBeLessThan(
      25_000
    );
    await expect(page.locator('#updateBanner')).toBeVisible();
    await page.waitForTimeout(5_000);
    expect(loads, 'no reload').toEqual([]);
    expect(asked, 'no leave-page question').toEqual([]);
    await expect(unsaved).toHaveClass(/visible/);
    await expect(
      page.locator('#expertModePanel .cm-content, #expert-mode-textarea').first()
    ).toContainText('// kept across the update');
  });
});

test.describe('A code file the host does not have', () => {
  test('answers not found, never kept, and any other address opens the app', async ({
    browser,
  }) => {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.goto(`${host.url}/manifest.json`);
    const name = 'never-there.js';
    const statuses = await page.evaluate(async (url) => {
      const out = [];
      for (let i = 0; i < 2; i += 1) {
        const answer = await fetch(url);
        await answer.text();
        out.push(answer.status);
      }
      return out;
    }, `/assets/${name}`);
    expect(statuses, 'each ask is answered not found').toEqual([404, 404]);
    expect(
      host.requests.filter((r) => r.name === name).map((r) => r.answer),
      'the browser asked the host both times: it kept nothing'
    ).toEqual(['not-found', 'not-found']);

    const elsewhere = await page.evaluate(async () => {
      const answer = await fetch('/somewhere/else');
      return {
        status: answer.status,
        app: (await answer.text()).includes('id="mainInterface"'),
      };
    });
    expect(
      elsewhere,
      'an address the site does not have opens the app'
    ).toEqual({ status: 200, app: true });
    await context.close();
  });
});
