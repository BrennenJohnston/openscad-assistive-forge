/**
 * A drawing or a photo given to the Main Page's upload area opens in the
 * drawing editor, dropped or chosen, instead of being turned away.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const FIXTURES = path.join(process.cwd(), 'tests', 'fixtures', 'svg-edit');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
  await page.goto('/');
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    timeout: 90_000,
  });
});

const drop = (page, file) =>
  page.evaluate(
    ({ name, base64 }) => {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([bytes], name));
      document
        .getElementById('uploadZone')
        .dispatchEvent(
          new DragEvent('drop', {
            dataTransfer,
            bubbles: true,
            cancelable: true,
          })
        );
    },
    {
      name: file,
      base64: fs.readFileSync(path.join(FIXTURES, file)).toString('base64'),
    }
  );

const editor = (page) => page.locator('#svgEditStandaloneHost');

test('a drawing dropped there opens in the editor', async ({ page }) => {
  await drop(page, 'nested-squares.svg');
  await expect(editor(page)).toBeVisible({ timeout: 30_000 });
  await expect(editor(page).locator('.svg-prep-result-pane')).toBeVisible();
  await expect(page.getByText('Unsupported File Type')).toHaveCount(0);
});

test('a photo dropped there is traced and opens in the editor', async ({
  page,
}) => {
  await drop(page, 'bird-drawing.png');
  await expect(editor(page)).toBeVisible({ timeout: 60_000 });
});

test('a drawing chosen there opens too, and closing goes back to the upload area', async ({
  page,
}) => {
  const input = page.locator('#fileInput');
  expect(await input.getAttribute('accept')).toContain('.svg');
  await input.focus();
  await input.setInputFiles(path.join(FIXTURES, 'nested-squares.svg'));
  await expect(editor(page)).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Escape');
  await expect(editor(page)).toBeHidden();
  await expect(input).toBeFocused();
});
