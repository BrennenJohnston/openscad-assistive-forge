/**
 * A render that ends after the design changed belongs to a design no longer
 * open: no file is made from it, nothing calls it ready, and the status line
 * says why once.
 *
 * @license GPL-3.0-or-later
 */
import { Buffer } from 'buffer';
import { test, expect } from '@playwright/test';
import { dismissSaveQuestion } from './helpers/save-question.js';

test.skip(
  ({ browserName }) => browserName !== 'chromium',
  'needs worker console messages, which only Chromium passes to the page'
);

test.describe.configure({ timeout: 240_000 });

// Slow on purpose: still rendering while the code is edited.
const SLOW_MODEL = `
rounding = 2;
minkowski() {
  difference() {
    cube(20, center = true);
    sphere(13, $fn = 48);
  }
  sphere(rounding / 2, $fn = 16);
}
`;

const LATE_GENERATE =
  'The design changed while this was generating, so no file was made. Press Generate again.';
const LATE_EXPORT =
  'The design changed while this was exporting, so no file was saved. Export again.';

async function openSlowModel(page) {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
  await page.goto('/');
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    state: 'attached',
    timeout: 180_000,
  });
  await page.locator('#fileInput').setInputFiles({
    name: 'slow.scad',
    mimeType: 'text/plain',
    buffer: Buffer.from(SLOW_MODEL),
  });
  await dismissSaveQuestion(page, { timeout: 180_000 });
  await expect(page.locator('.preview-state-indicator')).toHaveClass(
    /state-current/,
    { timeout: 180_000 }
  );
  const mode = page.locator('#uiModeToggle');
  if ((await mode.getAttribute('aria-checked')) !== 'true') await mode.click();
}

async function openEditor(page) {
  await page.locator('#expertModeToggle').click();
  const editor = page
    .locator('#expertModePanel .cm-content, #expert-mode-textarea')
    .first();
  await expect(editor).toBeVisible({ timeout: 10_000 });
  return editor;
}

// The engine restarts before each render: wait for the render itself.
function engineAtWork(page, argument) {
  return page.waitForEvent('console', {
    predicate: (msg) =>
      msg.text().includes('Calling OpenSCAD') && msg.text().includes(argument),
    timeout: 60_000,
  });
}

/** An edit that changes no parameter: a comment at the end of the code. */
async function editWhileItWorks(page, editor) {
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n// edited\n');
}

test('a Generate that ends after a code edit makes no file and says so', async ({
  page,
}) => {
  await openSlowModel(page);
  // The format list is out of sight while the code editor is open.
  await page.locator('#outputFormat').selectOption('obj');
  const editor = await openEditor(page);
  const primary = page.locator('#primaryActionBtn');
  await expect(primary).toHaveAttribute('data-action', 'generate');

  const working = engineAtWork(page, '.obj');
  await primary.click();
  await working;
  await expect(page.locator('#cancelRenderBtn')).toBeVisible();
  await editWhileItWorks(page, editor);

  await expect(page.locator('#statusArea')).toHaveText(LATE_GENERATE, {
    timeout: 180_000,
  });
  await expect(page.locator('#cancelRenderBtn')).toBeHidden();
  await expect(primary).toBeEnabled();
  await expect(primary).toHaveAttribute('data-action', 'generate');
  await expect(page.getByTestId('friendly-error-modal')).toHaveCount(0);
});

test('an Export that ends after a code edit saves no file and says so', async ({
  page,
}) => {
  await openSlowModel(page);
  const editor = await openEditor(page);
  const downloads = [];
  page.on('download', (download) => downloads.push(download));

  const working = engineAtWork(page, '.obj');
  await page.locator('#fileMenuBtn').click();
  await page
    .locator('#fileMenuItems button')
    .filter({ has: page.getByText('Export', { exact: true }) })
    .click();
  await page
    .locator('#fileMenuItems button')
    .filter({ has: page.getByText('Export as OBJ…', { exact: true }) })
    .click();
  await working;
  await editWhileItWorks(page, editor);

  await expect(page.locator('#statusArea')).toHaveText(LATE_EXPORT, {
    timeout: 180_000,
  });
  // A download would have begun by the time the status line is written.
  await page.evaluate(() => new Promise(requestAnimationFrame));
  expect(downloads).toEqual([]);
  await expect(
    page.getByRole('alert').filter({ hasText: /Export Failed/ })
  ).toHaveCount(0);
});
