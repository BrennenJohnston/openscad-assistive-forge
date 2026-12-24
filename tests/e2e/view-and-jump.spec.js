/**
 * Two commands that spoke and did nothing: Show Crosshairs, and Jump to next
 * error.
 *
 * @license GPL-3.0-or-later
 */
import { test, expect } from '@playwright/test';
import { PNG } from 'pngjs';
import { skipWithoutWebGL } from './helpers/webgl.js';
import { dismissSaveQuestion } from './helpers/save-question.js';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
  await page.setViewportSize({ width: 1280, height: 720 });
});

async function openWith(page, name, source) {
  await page.goto('/');
  await page.waitForSelector('body[data-wasm-ready="true"]', { state: 'attached', timeout: 120_000 });
  await page.locator('#fileInput').setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(source) });
  await dismissSaveQuestion(page);
  const standard = page.locator('#uiModeToggle');
  if ((await standard.getAttribute('aria-checked')) !== 'true') await standard.click();
}

const menuItem = (page, menu, name) =>
  page.locator(`#${menu}MenuItems`).getByRole(/crosshairs/i.test(name) ? 'menuitemcheckbox' : 'menuitem', { name });

test('Show Crosshairs draws a cross, over the model and after a zoom', async ({ page }) => {
  test.setTimeout(180_000);
  await openWith(page, 'cube.scad', 'size = 20; // [10:40]\ncube(size, center = true);\n');
  await skipWithoutWebGL(page, 'the crosshairs are drawn in the 3D picture');
  await expect(page.locator('.preview-state-indicator')).toHaveClass(/state-current/, { timeout: 90_000 });
  // The middle of the view, where the camera's point is. A message fades out
  // lower down, so a picture is taken only once two in a row are the same.
  const box = await page.locator('#previewContainer canvas').first().boundingBox();
  const clip = {
    x: Math.round(box.x + box.width / 2 - 100),
    y: Math.round(box.y + box.height / 2 - 100),
    width: 200,
    height: 200,
  };
  const still = async () => {
    let last = await page.screenshot({ clip });
    await expect(async () => {
      const next = await page.screenshot({ clip });
      const same = next.equals(last);
      last = next;
      expect(same).toBe(true);
    }).toPass({ timeout: 15_000 });
    return PNG.sync.read(last);
  };
  const changed = async (act) => {
    const before = await still();
    await act();
    const after = await still();
    let n = 0;
    for (let i = 0; i < before.data.length; i += 4) {
      const far =
        Math.abs(before.data[i] - after.data[i]) +
        Math.abs(before.data[i + 1] - after.data[i + 1]) +
        Math.abs(before.data[i + 2] - after.data[i + 2]);
      if (far > 90) n++;
    }
    return n;
  };
  const toggle = async () => {
    await page.locator('#viewMenuBtn').click();
    await menuItem(page, 'view', /Show Crosshairs/).click();
  };
  expect(await changed(toggle)).toBeGreaterThan(150);
  await toggle();
  await page.locator('#viewMenuBtn').click();
  await menuItem(page, 'view', /^Zoom In/).click();
  expect(await changed(toggle)).toBeGreaterThan(150);
});

test('Jump to next error goes to the line', async ({ page }) => {
  test.setTimeout(180_000);
  const lines = Array.from({ length: 80 }, (_, i) => `// line ${i + 1}`);
  lines[59] = 'cube(10;';
  await openWith(page, 'broken.scad', lines.join('\n'));
  await page.locator('#expertModeToggle').click();
  const line = page.locator('.cm-line', { hasText: 'cube(10;' });
  await expect(page.locator('.cm-editor')).toBeVisible({ timeout: 30_000 });
  await expect(line).not.toBeInViewport();
  await expect(async () => {
    await page.locator('#editMenuBtn').click();
    await menuItem(page, 'edit', /Jump to next error/).click();
    await expect(line).toBeInViewport({ timeout: 2000 });
  }).toPass({ timeout: 60_000 });
  await expect(page.locator('.cm-content')).toBeFocused();
  // The cursor is there too: what is typed lands on that line.
  await page.keyboard.type('X');
  await expect(page.locator('.cm-line', { hasText: 'Xcube(10;' })).toHaveCount(1);
});
