/**
 * A typed number past a setting's limit is held to it, and a line under the
 * box says so, on screen and to a screen reader.
 *
 * @license GPL-3.0-or-later
 */
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const parameter = (page, name) =>
  page.evaluate((key) => window.stateManager.getState().parameters[key], name);

test('500 in a 10 to 100 box is explained in words, and Unlock Parameter Limits lets it through', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    window.__said = [];
    document.addEventListener('DOMContentLoaded', () => {
      const region = document.getElementById('srAnnouncer');
      new MutationObserver(() => {
        const text = region.textContent.trim();
        if (text) window.__said.push(text);
      }).observe(region, { childList: true, characterData: true, subtree: true });
    });
  });
  await page.goto('/?example=simple-box');
  await page.locator('.param-control').first().waitFor({ state: 'attached', timeout: 60_000 });
  await page
    .locator('#saveProjectNotNow')
    .click({ timeout: 10_000 })
    .catch(() => {});
  await page.locator('#expandAllGroupsBtn').click();
  const box = page.locator('#param-width-spinbox');
  await box.fill('500');
  await box.press('Enter');

  const note = page.locator('.param-control[data-param-name="width"] .param-limit-note');
  await expect(note).toHaveText(/^The highest value is 100.*, so 500 became 100\.$/);
  await expect(box).toHaveValue('100');
  expect(await parameter(page, 'width')).toBe(100);
  await expect
    .poll(() => page.evaluate(() => window.__said.join(' | ')))
    .toContain('so 500 became 100.');
  // Said once: a screen reader also reads a description that changes on the
  // control in use, so the line becomes the box's own once it is left.
  await expect(box).not.toHaveAccessibleDescription(/500 became 100/);
  await box.press('Tab');
  await expect(box).toHaveAccessibleDescription(/500 became 100/);
  await box.focus();
  await expect(box).toHaveAccessibleDescription(/500 became 100/);
  const { violations } = await new AxeBuilder({ page })
    .include('.param-control[data-param-name="width"]')
    .analyze();
  expect(violations).toEqual([]);

  // The same when Tab itself ends the typing.
  await box.fill('');
  await box.press('Tab');
  await expect(box).not.toHaveAccessibleDescription(/A number is needed/);
  await expect(box).toHaveAccessibleDescription(/A number is needed/);
  await expect(box).toHaveValue('100');
  await expect(note).toHaveText('A number is needed here, so it is 100 again.');

  await box.fill('60');
  await box.press('Enter');
  await expect(note).toHaveCount(0);

  // With the limits unlocked it goes past them, and is held again after.
  const unlock = page.locator('#unlockLimitsToggle');
  await unlock.evaluate((toggle) => toggle.click());
  await box.fill('150');
  await box.press('Enter');
  expect(await parameter(page, 'width')).toBe(150);
  await expect(note).toHaveCount(0);
  await unlock.evaluate((toggle) => toggle.click());
  await expect(box).toHaveValue('100');
  expect(await parameter(page, 'width')).toBe(100);
});
