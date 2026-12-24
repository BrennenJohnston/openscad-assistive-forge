/**
 * A failure says on screen what happened and what to try: an empty file, a
 * ZIP with no model in it, and a preview that failed.
 *
 * @license GPL-3.0-or-later
 */
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import JSZip from 'jszip';

const FAILURE = '#previewFailure';

async function openApp(page) {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
  await page.goto('/');
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    state: 'attached',
    timeout: 120_000,
  });
}

const give = (page, name, body) =>
  page.locator('#fileInput').setInputFiles({
    name,
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(body),
  });

const notNow = (page) =>
  page
    .locator('#saveProjectNotNow')
    .click({ timeout: 10_000 })
    .catch(() => {});

test('an empty file is called empty', async ({ page }) => {
  await openApp(page);
  await give(page, 'nothing.scad', '');
  const toast = page.getByRole('alert').filter({ hasText: 'This File Is Empty' });
  await expect(toast).toContainText(
    'nothing.scad has nothing in it. Choose another file, or press Start New Project.'
  );
  await expect(page.locator('#mainInterface')).toBeHidden();
});

test('a sound ZIP with no model in it is not called damaged', async ({ page }) => {
  await openApp(page);
  const zip = new JSZip();
  zip.file('readme.txt', 'No model here.');
  await give(page, 'notes.zip', await zip.generateAsync({ type: 'nodebuffer' }));
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('No .scad File in This ZIP');
  await expect(dialog).toContainText(
    'notes.zip opened, but there is no OpenSCAD model (.scad) in it.'
  );
  await dialog.getByRole('button', { name: 'OK' }).click();
  await give(page, 'torn.zip', 'PK this is no archive');
  await expect(dialog).toContainText('ZIP Extraction Failed');
});

test.describe('Under a failed preview', () => {
  test.setTimeout(240_000);

  const BROKEN = [
    [
      'a missing include file',
      'include <not-there.scad>\nrounded_plate(5);\n',
      'Missing File',
      'This model needs the file "not-there.scad"',
    ],
    [
      'a loop past the limit',
      'for (i = [0:20000000]) translate([i, 0, 0]) cube(1);\n',
      'Loop Too Long',
      'asks for 20,000,001 steps',
    ],
    [
      'a module without end',
      'module again(n) { cube(1); again(n + 1); }\nagain(0);\n',
      'Model Too Deep',
      'inside itself',
    ],
  ];
  for (const [what, code, title, words] of BROKEN) {
    test(`${what} is named, with what to try`, async ({ page }) => {
      await openApp(page);
      await give(page, 'broken.scad', code);
      await notNow(page);
      const failure = page.locator(FAILURE);
      await expect(failure).toBeVisible({ timeout: 60_000 });
      await expect(failure.getByRole('heading')).toContainText(title);
      await expect(failure).toContainText(words);
      await expect(failure).toContainText('What to try:');
      await expect(page.locator('#previewStatusText')).toContainText(
        `Preview failed: ${title}`
      );
      await expect(page.getByRole('alertdialog')).toHaveCount(0);
    });
  }

  test('it goes when the model draws again, stays inside a small preview, and passes axe', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await openApp(page);
    await give(
      page,
      'steps.scad',
      'steps = 5; // [1:10]\nmodule again(n) { cube(n + 1); if (steps > 1) again(n + 1); }\nagain(0);\n'
    );
    await notNow(page);
    const failure = page.locator(FAILURE);
    await expect(failure).toBeVisible({ timeout: 60_000 });
    const inside = await failure.evaluate((el) => {
      const card = el.getBoundingClientRect();
      const box = document
        .getElementById('previewCanvasSection')
        .getBoundingClientRect();
      return card.top >= box.top && card.bottom <= box.bottom && card.height > 100;
    });
    expect(inside).toBe(true);
    const { violations } = await new AxeBuilder({ page })
      .include(FAILURE)
      .analyze();
    expect(violations).toEqual([]);
    await page.getByRole('button', { name: 'Expand all' }).click();
    const steps = page.locator(
      '.param-control[data-param-name="steps"] input[type="range"]'
    );
    await steps.focus();
    await page.keyboard.press('Home');
    await expect(failure).toBeHidden({ timeout: 60_000 });
  });
});
