/**
 * A tool whose code file did not load, in a real browser: it says what it
 * stopped and the way back, never the browser's words with the file's
 * address.
 *
 * @license GPL-3.0-or-later
 */
import { test, expect } from '@playwright/test';

const inWords = (stopped) =>
  `Part of the app did not load, so ${stopped}. Check your connection, then reload the page.`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
});

async function openApp(page) {
  await page.goto('/');
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    timeout: 60000,
  });
}

/**
 * The ZIP code gone after the app started, as in a tab left open across an
 * update. Blocked from the start, the engine's own worker could not start.
 */
async function withoutZipCode(page) {
  await page.route('**/jszip*', (route) => route.abort());
}

test('the drawing editor from the Main Page says it did not open', async ({
  page,
}) => {
  await page.route('**/src/js/svg-edit-entry.js*', (route) => route.abort());
  await openApp(page);
  await page.locator('#svgEditFileInput').setInputFiles({
    name: 'logo.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect width="10" height="10"/></svg>'
    ),
  });
  await expect(page.locator('.error-toast-message')).toHaveText(
    inWords('the drawing editor did not open'),
    { timeout: 15000 }
  );
});

test('the map maker says it did not open, once the save prompt is answered', async ({
  page,
}) => {
  await page.route('**/tactile-map/map-panel.js*', (route) => route.abort());
  await page.goto('/?example=tactile-map&type=place');
  const toast = page.locator('.error-toast');
  const notNow = page.locator('#saveProjectNotNow');
  await expect(notNow).toBeVisible({ timeout: 60000 });
  // Shown under the prompt, it would be cut off as the prompt takes the
  // focus, and could time out before the prompt is closed.
  await page.waitForTimeout(1500);
  await expect(toast).toHaveCount(0);
  await notNow.click();
  await expect(toast.locator('.error-toast-message')).toHaveText(
    inWords('the map maker did not open'),
    { timeout: 10000 }
  );
  // The sentence says it all; a title would only repeat it.
  await expect(toast.locator('.error-toast-title')).toHaveCount(0);
});

test('a project ZIP says it was not opened, with no advice about the file', async ({
  page,
}) => {
  await openApp(page);
  await withoutZipCode(page);
  await page.locator('#fileInput').setInputFiles({
    name: 'project.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from('PK\u0005\u0006' + '\u0000'.repeat(18), 'binary'),
  });
  const dialog = page.locator('.friendly-error-modal');
  await expect(dialog.locator('.error-explanation')).toHaveText(
    inWords('project.zip was not opened'),
    { timeout: 15000 }
  );
  await expect(dialog.locator('.error-suggestion')).toHaveCount(0);
});

test('a backup says it was not made', async ({ page }) => {
  await openApp(page);
  await withoutZipCode(page);
  // The button sits in a closed panel; its handler is what is under test.
  await page.evaluate(() =>
    document.getElementById('exportAllProjectsBtn').click()
  );
  await expect(page.locator('#statusArea')).toHaveText(
    inWords('the backup was not made'),
    { timeout: 15000 }
  );
});
