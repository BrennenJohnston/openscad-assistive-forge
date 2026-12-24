/**
 * How round a curve is drawn, when a file the design includes decides it:
 * the preview has the triangles desktop OpenSCAD gives the same project.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test';
import JSZip from 'jszip';

test('$fa and $fs from an included file shape the preview', async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
  const zip = new JSZip();
  zip.file(
    'main.scad',
    'include <settings.scad>\nsize = 20; // [10:60]\ncylinder(r = size, h = 5);\n'
  );
  zip.file('settings.scad', '$fa = 2;\n$fs = 0.3;\n');

  await page.goto('/');
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    state: 'attached',
    timeout: 120_000,
  });
  await page.locator('#fileInput').setInputFiles({
    name: 'round.zip',
    mimeType: 'application/zip',
    buffer: await zip.generateAsync({ type: 'nodebuffer' }),
  });
  await expect(page.locator('.preview-state-indicator')).toHaveClass(
    /state-current/,
    { timeout: 120_000 }
  );
  // 180 sides of 2 degrees and the two ends, as the saved file has them, not
  // 30 sides of 12.
  await expect(page.locator('#previewStatusStats')).toContainText(
    '716 triangles'
  );
});
