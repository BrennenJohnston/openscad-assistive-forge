/**
 * Two figures and names a person checks a design by: which font its text is
 * drawn in, and how many triangles it has.
 *
 * @license GPL-3.0-or-later
 */
import { test, expect } from '@playwright/test';
import { dismissSaveQuestion } from './helpers/save-question.js';

test.beforeEach(async ({ page }) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
  await page.goto('/');
  await page.waitForSelector('body[data-wasm-ready="true"]', { state: 'attached', timeout: 120_000 });
});

async function open(page, name, source) {
  await page.locator('#fileInput').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(source) });
  await dismissSaveQuestion(page);
  await expect(page.locator('.preview-state-indicator')).toHaveClass(/state-current/, { timeout: 90_000 });
}

test('a plain box has twelve triangles, as its file has', async ({ page }) => {
  await open(page, 'box.scad', 'size = 20; // [10:40]\ncube(size);\n');
  await expect(page.getByText(/\b12 triangles/).first()).toBeVisible();
});

test('the console names a font the app does not have, until the setting names one it has', async ({ page }) => {
  await open(
    page,
    'label.scad',
    'label_font = "Arial"; // [Arial, Liberation Sans]\nlinear_extrude(2) text("Hi", font = label_font);\n'
  );
  const standard = page.locator('#uiModeToggle');
  if ((await standard.getAttribute('aria-checked')) !== 'true') await standard.click();
  const log = page.getByLabel('Console messages');
  const note = log.getByText('The app does not have the font "Arial", so its text is drawn in another one.');
  await expect(note).toBeVisible();
  await expect(note).toHaveCount(1);

  await page.getByRole('button', { name: 'Expand all parameter groups' }).click();
  await page.locator('#param-label_font').selectOption('Liberation Sans');
  await expect(page.locator('.preview-state-indicator')).not.toHaveClass(/state-current/);
  await expect(page.locator('.preview-state-indicator')).toHaveClass(/state-current/, { timeout: 60_000 });
  await expect(note).toHaveCount(1);
});
