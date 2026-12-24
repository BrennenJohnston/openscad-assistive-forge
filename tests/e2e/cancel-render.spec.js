/**
 * Cancel stops the work: the drawing the engine is at and the one waiting
 * for it. The badge says what is on screen, also after a code edit.
 *
 * @license GPL-3.0-or-later
 */
import { test, expect } from '@playwright/test';

// Tens of seconds of work at 60, none worth naming at 1.
const SLOW = `n = 60; // [1:200]
module b(i) { rotate([i * 7, i * 13, i * 3]) minkowski() { cube(20, center = true); sphere(4, $fn = 48); } }
difference() { union() for (i = [0:n]) b(i); for (i = [0:n]) translate([i / 3, 0, 0]) b(i + 0.5); }
`;

async function openModel(page, name, code) {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
  await page.goto('/');
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    state: 'attached',
    timeout: 120_000,
  });
  await page.locator('#fileInput').setInputFiles({
    name,
    mimeType: 'text/plain',
    buffer: Buffer.from(code),
  });
  await page
    .locator('#saveProjectNotNow')
    .click({ timeout: 10_000 })
    .catch(() => {});
}

test('Cancel during a preview stops it and the waiting Generate at once, and the next change draws', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openModel(page, 'slow.scad', SLOW);
  const badge = page.locator('.preview-state-indicator');
  await expect(badge).toContainText('Generating');
  await page.locator('#primaryActionBtn').click();
  const cancel = page.locator('#cancelRenderBtn');
  await expect(cancel).toBeVisible();
  await cancel.click();

  await expect(badge).toHaveText('No preview', { timeout: 1000 });
  await expect(page.locator('#previewStatusText')).toHaveText(
    'Generation canceled by user',
    { timeout: 1000 }
  );
  await expect(cancel).toBeHidden();
  await expect(page.locator('#primaryActionBtn')).toBeEnabled();
  await expect(page.locator('.preview-rendering-overlay')).toBeHidden();

  await page.getByRole('button', { name: 'Expand all' }).click();
  await page
    .locator('.param-control[data-param-name="n"] input[type="range"]')
    .focus();
  await page.keyboard.press('Home');
  // The engine starts again and draws one body; what was canceled would
  // have kept it for tens of seconds.
  await expect(badge).toContainText('Preview ready', { timeout: 20_000 });
});

test('after a code edit the badge says the model on screen is outdated', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.addInitScript(() =>
    localStorage.setItem(
      'openscad-forge-ui-mode',
      JSON.stringify({ mode: 'standard' })
    )
  );
  await openModel(page, 'cube.scad', 'cube(10);\n');
  const badge = page.locator('.preview-state-indicator');
  await expect(badge).toContainText('Preview ready', { timeout: 60_000 });
  await page.locator('#expertModeToggle').click();
  const editor = page.locator('#expertModeBody .cm-content').first();
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('// more');
  await expect(badge).toHaveText('⚠ Preview outdated', { timeout: 5000 });
});
