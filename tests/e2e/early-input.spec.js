/**
 * A press, a chosen file or a dropped file made before the app's own code has
 * arrived is kept, said, and acted on once the app listens.
 *
 * The wait is made here by holding the app's code back, as a slow line does.
 *
 * @license GPL-3.0-or-later
 */
import { test, expect } from '@playwright/test';

const NOTE = '#startingNote';
const CUBE = {
  name: 'early-cube.scad',
  mimeType: 'text/plain',
  buffer: Buffer.from('size = 10; // [5:20]\ncube(size);\n'),
};

/** Open the Main Page with the app's code held back until let() is called. */
async function openHeld(page, { firstVisit = false } = {}) {
  await page.addInitScript((seen) => {
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    if (seen) localStorage.setItem('openscad-forge-first-visit-seen', 'true');
  }, !firstVisit);
  let let_;
  const held = new Promise((resolve) => (let_ = resolve));
  await page.route(/\/src\/main\.js|\/assets\/index-[^/]*\.js/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.locator('#uploadZone')).toBeVisible();
  return let_;
}

const openName = (page) =>
  page.evaluate(() => window.stateManager?.getState()?.uploadedFile?.name);

test.describe('Before the app listens', () => {
  test('a file chosen at once is kept, said, and opened', async ({ page }) => {
    const letIn = await openHeld(page);
    await page.locator('#fileInput').setInputFiles(CUBE);
    await expect(page.locator(NOTE)).toHaveText(
      'Still starting. early-cube.scad opens when the app is ready.'
    );
    await expect(page.locator(NOTE)).toBeInViewport();
    letIn();
    await expect(page.locator('#mainInterface')).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => openName(page)).toBe('early-cube.scad');
    await expect(page.locator(NOTE)).toHaveText('');
  });

  test('a dropped file is kept, and the browser does not leave for it', async ({
    page,
  }) => {
    const letIn = await openHeld(page);
    const prevented = await page.evaluate(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['cube(12);'], 'dropped.scad'));
      const zone = document.getElementById('uploadZone');
      return ['dragover', 'drop'].map((type) => {
        const event = new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
        });
        zone.dispatchEvent(event);
        return event.defaultPrevented;
      });
    });
    expect(prevented).toEqual([true, true]);
    letIn();
    await expect(page.locator('#mainInterface')).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => openName(page)).toBe('dropped.scad');
  });

  test('a press is kept and done once; a second impatient press adds nothing', async ({
    page,
  }) => {
    const letIn = await openHeld(page);
    const theme = page.locator('#themeToggle');
    await theme.click();
    await theme.click();
    await expect(page.locator(NOTE)).toHaveText(
      'Still starting. What you pressed works when the app is ready.'
    );
    await page.evaluate(() => {
      window.__presses = 0;
      document
        .getElementById('themeToggle')
        .addEventListener('click', () => (window.__presses += 1));
    });
    letIn();
    await expect.poll(() => page.evaluate(() => window.__presses), {
      timeout: 30_000,
    }).toBe(1);
    await theme.click();
    expect(await page.evaluate(() => window.__presses)).toBe(2);
  });

  test('a question the app asks while it starts can be answered', async ({
    page,
  }) => {
    await page.addInitScript(() =>
      localStorage.setItem(
        'openscad-forge-storage-prefs',
        JSON.stringify({ allowLargeDownloads: false })
      )
    );
    const letIn = await openHeld(page);
    await page.locator('#fileInput').setInputFiles(CUBE);
    letIn();
    const ask = page.getByRole('alertdialog', { name: 'Download the engine?' });
    await ask.getByRole('button', { name: 'Download' }).click();
    await expect(ask).toHaveCount(0);
    await expect(page.locator('#mainInterface')).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => openName(page)).toBe('early-cube.scad');
  });

  test('on a first visit the file opens after the dialog is answered', async ({
    page,
  }) => {
    const letIn = await openHeld(page, { firstVisit: true });
    await page.locator('#fileInput').setInputFiles(CUBE);
    letIn();
    await expect(page.locator('#first-visit-modal')).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.locator(NOTE)).toHaveText('');
    await expect(page.locator('#mainInterface')).toBeHidden();
    await page.locator('#first-visit-continue').click();
    await expect(page.locator('#mainInterface')).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => openName(page)).toBe('early-cube.scad');
  });
});
