/**
 * Shortcuts that lead somewhere arrive there also when the place is hidden or
 * empty, and closing the save question leaves the design's own tool in view.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test';
import { attachInvariants, expectNoPageErrors } from './helpers/invariants.js';

test.setTimeout(240_000);

test.beforeEach(async ({ page }) => {
  attachInvariants(page);
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
});

test.afterEach(({ page }) => expectNoPageErrors(page));

const opened = (page) =>
  expect(page.locator('.preview-state-indicator')).toHaveClass(
    /state-current/,
    { timeout: 120_000 }
  );

test('the search key shows a hidden Customizer first', async ({ page }) => {
  await page.goto('/?example=simple-box');
  await opened(page);
  await page.keyboard.press('Control+b');
  const search = page.locator('#paramSearchInput');
  await expect(search).not.toBeInViewport();
  await page.keyboard.press('Control+Shift+F');
  await expect(search).toBeFocused();
  await expect(search).toBeInViewport();
  await expect(page.locator('#collapseParamPanelBtn')).toHaveAttribute(
    'aria-expanded',
    'true'
  );
  // Shown already, it stays.
  await page.keyboard.press('Control+Shift+F');
  await expect(search).toBeFocused();
});

test('the search key opens the drawer on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.goto('/?example=simple-box');
  await opened(page);
  await page.keyboard.press('Control+Shift+F');
  const search = page.locator('#paramSearchInput');
  await expect(search).toBeInViewport();
  await expect(search).toBeFocused();
});

test('the saved projects key leads to the sentence that says there are none', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute(
    'data-wasm-ready',
    'true',
    { timeout: 120_000 }
  );
  const empty = page.locator('#savedProjectsEmpty');
  await expect(empty).toHaveText(/No saved projects yet/);
  await expect(empty).toBeVisible();
  await page.keyboard.press('Control+Shift+P');
  await expect(empty).toBeFocused();
  await expect(empty).toBeInViewport();
});

for (const [example, tool] of [
  ['braille-sign', '#brailleTextInput'],
  ['tactile-map', '#tactileMapAddress'],
]) {
  test(`after Not now the ${example}'s own tool is in view, with focus`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/');
    await expect(page.locator('body')).toHaveAttribute(
      'data-wasm-ready',
      'true',
      { timeout: 120_000 }
    );
    await page.locator(`[data-example="${example}"]`).first().click();
    await page.locator('#saveProjectNotNow').click({ timeout: 120_000 });
    await expect(page.locator(tool)).toBeFocused();
    await expect(page.locator(tool)).toBeInViewport({ ratio: 1 });
  });
}
