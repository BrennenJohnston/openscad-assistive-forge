/**
 * What the page's catch-all says to a screen reader. The browser reports a
 * resize put off to the next frame as if it were an error; nothing failed,
 * so nothing is said. A real error still is.
 *
 * @license GPL-3.0-or-later
 */
import { test, expect } from '@playwright/test';

const SAID = 'An unexpected error occurred.';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    window.__said = [];
    document.addEventListener('DOMContentLoaded', () => {
      const region = document.getElementById('srAnnouncerAssertive');
      new MutationObserver(() => {
        if (region.textContent) window.__said.push(region.textContent);
      }).observe(region, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    });
  });
});

const said = (page) => page.evaluate(() => window.__said);

/** An error as the browser hands it to the page's catch-all. */
const raise = (page, message) =>
  page.evaluate(
    (text) => window.dispatchEvent(new ErrorEvent('error', { message: text })),
    message
  );

async function openApp(page) {
  await page.goto('/');
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    state: 'attached',
    timeout: 60000,
  });
}

test.describe('on a phone held upright', () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true });

  test('opening the Braille Sign reports no error', async ({ page }) => {
    await page.goto('/?example=braille-sign');
    await page.locator('#saveProjectNotNow').click({ timeout: 60000 });
    await expect(page.locator('#braillePreview')).not.toBeEmpty({
      timeout: 45000,
    });
    await page.waitForTimeout(1500);
    expect(await said(page)).not.toContain(SAID);
  });
});

for (const notice of [
  'ResizeObserver loop completed with undelivered notifications.',
  'ResizeObserver loop limit exceeded',
]) {
  test(`the browser's resize notice is not announced: ${notice}`, async ({
    page,
  }) => {
    await openApp(page);
    await raise(page, notice);
    await page.waitForTimeout(500);
    expect(await said(page)).not.toContain(SAID);
  });
}

test('a real error is still announced', async ({ page }) => {
  await openApp(page);
  await raise(page, 'Uncaught TypeError: x is not a function');
  await expect.poll(() => said(page)).toContain(SAID);
});

test('a promise that fails with nobody to handle it is still announced', async ({
  page,
}) => {
  await openApp(page);
  await page.evaluate(() => {
    Promise.reject(new Error('nobody handles this (test)'));
  });
  await expect.poll(() => said(page)).toContain(SAID);
});
