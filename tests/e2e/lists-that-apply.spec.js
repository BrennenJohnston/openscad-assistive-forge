/**
 * Preferences and the Keys list name what a person can use: nothing of a look
 * that has not been found, and a word beside the keys a browser tab never
 * hands to the page.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    localStorage.setItem(
      'openscad-forge-ui-mode',
      JSON.stringify({ mode: 'standard' })
    );
  });
  await page.goto('/?example=simple-box');
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    state: 'attached',
    timeout: 120_000,
  });
  await expect(page.locator('#fileMenuBtn')).toBeVisible({ timeout: 30_000 });
});

const openKeys = async (page) => {
  await page.locator('#shortcutsToggle').click();
  const keys = page.locator('#shortcutsModalBody');
  await expect(keys).toBeVisible();
  return keys;
};

const openAdvanced = async (page) => {
  await page.locator('#editMenuBtn').click();
  await page
    .getByRole('menuitem', { name: /Preferences/ })
    .first()
    .click();
  await page.locator('#prefs-tab-advanced').click();
  await expect(page.locator('#soundsToggle')).toBeVisible();
};

test('a look nobody has found is named in neither list, and in both once it is', async ({
  page,
}) => {
  const sounds = page.locator('#soundKindsGroup');
  const keysOfTheLook = page.locator(
    '#shortcutsModalBody [data-category="altView"]'
  );

  await openAdvanced(page);
  await expect(sounds).toBeHidden();
  await expect(page.locator('#preferencesModal')).not.toContainText(
    'Alt View',
    {
      useInnerText: true,
    }
  );
  await page.keyboard.press('Escape');
  await openKeys(page);
  await expect(keysOfTheLook).toBeHidden();
  await page.keyboard.press('Escape');

  await page.evaluate(() => window.__unlockAltView());
  await openAdvanced(page);
  await expect(sounds).toBeVisible();
  await page.keyboard.press('Escape');
  await openKeys(page);
  await expect(keysOfTheLook).toBeVisible();
});

test('the keys a browser keeps say that they need the installed app', async ({
  page,
}) => {
  await page.locator('#fileMenuBtn').click();
  const newFile = page.getByRole('menuitem', { name: 'New File', exact: true });
  await expect(newFile).toContainText('Ctrl+N (installed app only)');
  await expect(newFile).toHaveAccessibleDescription(/installed app only/);
  const menu = await page.locator('#fileMenuItems').boundingBox();
  expect(menu.x + menu.width).toBeLessThanOrEqual(page.viewportSize().width);
  await page.keyboard.press('Escape');

  const keys = await openKeys(page);
  await expect(
    keys.locator('[data-action="newFile"] .shortcut-description')
  ).toHaveText('New file (installed app only)');
  await expect(
    keys.getByRole('button', { name: 'Ctrl+Shift+T', exact: true })
  ).toHaveAccessibleDescription(
    'Change shortcut for Toggle light/dark theme (installed app only)'
  );
});
