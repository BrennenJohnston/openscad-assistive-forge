/**
 * What importing presets says, and what it leaves alone.
 *
 * @license GPL-3.0-or-later
 */
import { test, expect } from '@playwright/test';
import JSZip from 'jszip';

const MODEL = 'width = 20; // [10:100]\nheight = 10; // [5:50]\ncube([width, width, height]);\n';
const presets = (parameterSets) => ({ parameterSets, fileFormatVersion: '1' });

async function openFile(page, name, buffer) {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
  await page.goto('/');
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    state: 'attached',
    timeout: 120_000,
  });
  await page
    .locator('#fileInput')
    .setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
  await page
    .locator('#saveProjectNotNow')
    .click({ timeout: 10_000 })
    .catch(() => {});
  await expect(page.locator('#managePresetsBtn')).toBeVisible();
}

/** Import one file; returns the notice. The dialog is open before and after. */
async function importFile(page, name, data, mode = 'merge') {
  const dialog = page.locator('.preset-modal');
  if (!(await dialog.isVisible())) {
    await page.locator('#managePresetsBtn').click();
  }
  await dialog.locator('[data-action="import"]').click();
  await page.locator(`dialog input[name="importMode"][value="${mode}"]`).check();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('dialog button[value="ok"]').click();
  await (await chooser).setFiles({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)),
  });
  return page.locator('.error-toast').last();
}

const presetNames = (page) =>
  page
    .locator('#presetSelect option')
    .allTextContents()
    .then((all) => all.map((t) => t.trim()).slice(2));

test('a preset of another model says how many settings fit, on import and on loading', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openFile(page, 'box.scad', Buffer.from(MODEL));

  const good = await importFile(
    page,
    'mine.json',
    presets({ 'design default values': {}, Small: { width: '15' } })
  );
  await expect(good).toHaveText(/Presets Imported\s*Imported 1 preset\. All settings fit/);
  await expect(good).toHaveClass(/toast-success/);
  await expect(page.locator('.preset-modal [data-action="import"]')).toBeFocused();
  expect(await presetNames(page)).toEqual(['Small']);
  // Nothing was loaded, so nothing is shown as loaded.
  const state = await page.evaluate(() => window.stateManager.getState());
  expect(state.currentPresetName).not.toBe('Small');
  expect(state.parameters.width).toBe(20);

  const other = await importFile(
    page,
    'other.json',
    presets({ Other: { ring: '1', tail: 'yes', eyes: '2', fur: '3', paw: '4' } })
  );
  await expect(other).toContainText('"Other": 0 of 5 settings fit this model.');
  await page.locator('.preset-modal-close').click();
  await page.locator('#presetSelect').selectOption({ label: 'Other' }, { force: true });
  await expect(page.locator('#statusArea')).toContainText(
    'Loaded preset: Other (0 of 5 settings fit this model)'
  );
});

test('Replace keeps the presets when the file holds none, and replaces those of a ZIP project', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const zip = new JSZip();
  zip.file('box.scad', MODEL);
  zip.file('notes.txt', 'a second file');
  await openFile(page, 'project.zip', await zip.generateAsync({ type: 'nodebuffer' }));

  await importFile(page, 'mine.json', presets({ Small: { width: '15' }, Big: { width: '90' } }));
  await expect.poll(() => presetNames(page)).toEqual(['Big', 'Small']);

  const wrong = await importFile(page, 'project.json', { name: 'x' }, 'replace');
  await expect(wrong).toContainText('Your presets are kept.');
  expect(await presetNames(page)).toEqual(['Big', 'Small']);

  await importFile(page, 'new.json', presets({ Small: { width: '30' } }), 'replace');
  await page
    .locator('[role="alertdialog"]')
    .getByRole('button', { name: 'Replace all', exact: true })
    .click();
  await expect.poll(() => presetNames(page)).toEqual(['Small']);
  const saved = await page.evaluate(() =>
    JSON.stringify(Object.entries(localStorage).filter(([k]) => /preset/i.test(k)))
  );
  expect(saved).not.toContain('Big');
});
