/**
 * A kept draft of a project of several files: after a reload, Restore opens
 * the project whole, its other files and their edits included.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
});

async function twoFileProject() {
  const zip = new JSZip();
  zip.file(
    'main.scad',
    'include <part.scad>\nsize = 10; // [5:20]\npart(size);\n'
  );
  zip.file('part.scad', 'module part(s) { cube(s); }\n');
  const dir = path.join(process.cwd(), 'test-results');
  await fs.promises.mkdir(dir, { recursive: true });
  const zipPath = path.join(dir, `draft-project-files-${Date.now()}.zip`);
  await fs.promises.writeFile(
    zipPath,
    await zip.generateAsync({ type: 'nodebuffer' })
  );
  return zipPath;
}

async function openPartInEditor(page) {
  const mode = page.locator('#uiModeToggle');
  if ((await mode.getAttribute('aria-checked')) !== 'true') await mode.click();
  const list = page.locator('details.project-files-details');
  await expect(list).toBeVisible();
  if (!(await list.evaluate((el) => el.open))) {
    await list.locator('summary').click();
  }
  await page
    .locator('.project-file-item:has(.project-file-name:has-text("part.scad"))')
    .first()
    .locator('button[data-action="edit"]')
    .click();
  return page.locator('#textFileEditorContent');
}

test.describe('A kept draft of a project of several files', () => {
  test.setTimeout(300_000);

  test('Restore opens the project whole, with an edit to one of its other files', async ({
    page,
  }) => {
    await page.goto('/');
    await page.waitForSelector('body[data-wasm-ready="true"]', {
      state: 'attached',
      timeout: 120_000,
    });
    await page.locator('#fileInput').setInputFiles(await twoFileProject());
    await page.locator('#mainInterface').waitFor({ state: 'visible' });
    const notNow = page.locator('#saveProjectNotNow');
    if (await notNow.isVisible({ timeout: 3_000 }).catch(() => false)) {
      await notNow.click();
    }
    await expect(page.locator('.preview-state-indicator')).toHaveClass(
      /state-current/,
      { timeout: 120_000 }
    );

    const editor = await openPartInEditor(page);
    await editor.fill('module part(s) { cube([s, s, s * 3]); } // edited\n');
    await page.locator('#textFileEditorApply').click();
    // The draft is written two seconds after the last change.
    await page.waitForTimeout(3_000);

    await page.reload();
    const question = page.locator('.confirm-modal');
    await expect(question).toBeVisible({ timeout: 60_000 });
    await question
      .getByRole('button', { name: 'Restore draft', exact: true })
      .click();
    await expect(question).toHaveCount(0);

    await expect(page.locator('.preview-state-indicator')).toHaveClass(
      /state-current/,
      { timeout: 120_000 }
    );
    await expect(
      page.locator('.project-file-name', { hasText: 'part.scad' })
    ).toHaveCount(1);
    await expect(await openPartInEditor(page)).toHaveValue(
      'module part(s) { cube([s, s, s * 3]); } // edited\n'
    );
  });

  test('a draft too large to keep its other files says so after Restore', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        'openscad-forge-editor-draft',
        JSON.stringify({
          version: '1.0.0',
          timestamp: Date.now(),
          fileName: 'big.zip',
          fileContent: 'size = 12; // [5:20]\ncube(size);\n',
          parameters: { size: 14 },
          defaults: { size: 12 },
          mainFilePath: 'main.scad',
          projectFilesLeftOut: true,
        })
      );
    });
    await page.goto('/');
    const question = page.locator('.confirm-modal');
    await expect(question).toBeVisible({ timeout: 60_000 });
    await question
      .getByRole('button', { name: 'Restore draft', exact: true })
      .click();
    await expect(page.locator('#statusArea')).toContainText(
      "Draft restored with its main file only. The project's other files were too large to keep in this browser.",
      { timeout: 60_000 }
    );
  });
});
