/**
 * A file handed over belongs to the design as it stands: an edit in the
 * code editor, a changed project file or a switched library makes the file
 * in hand out of date even when no parameter moved.
 *
 * @license GPL-3.0-or-later
 */
import { test, expect } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import {
  announcementMark,
  announcementsSince,
  recordAnnouncements,
} from './helpers/invariants.js';

test.describe.configure({ timeout: 240_000 });

async function skipIntro(page) {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
}

async function waitForPreview(page) {
  await expect(page.locator('.preview-state-indicator')).toHaveClass(
    /state-current/,
    { timeout: 120_000 }
  );
}

async function openBox(page) {
  await skipIntro(page);
  await recordAnnouncements(page);
  await page.goto('/?example=simple-box');
  await waitForPreview(page);
}

async function advanced(page) {
  const mode = page.locator('#uiModeToggle');
  if ((await mode.getAttribute('aria-checked')) !== 'true') await mode.click();
  await expect(mode).toHaveAttribute('aria-checked', 'true');
}

/** File > Export > the item with this label; resolves the file's text. */
async function exportText(page, label) {
  await advanced(page);
  const download = page.waitForEvent('download', { timeout: 120_000 });
  await page.locator('#fileMenuBtn').click();
  await page
    .locator('#fileMenuItems button')
    .filter({ has: page.getByText('Export', { exact: true }) })
    .click();
  await page
    .locator('#fileMenuItems button')
    .filter({ has: page.getByText(label, { exact: true }) })
    .click();
  return fs.promises.readFile(await (await download).path(), 'utf8');
}

/** The largest X of an OBJ file's vertices, in model units (mm). */
function maxX(obj) {
  let max = -Infinity;
  for (const line of obj.split('\n')) {
    if (!line.startsWith('v ')) continue;
    max = Math.max(max, Number(line.split(/\s+/)[1]));
  }
  return max;
}

async function openEditor(page) {
  await advanced(page);
  await page.locator('#expertModeToggle').click();
  const editor = page
    .locator('#expertModePanel .cm-content, #expert-mode-textarea')
    .first();
  await expect(editor).toBeVisible({ timeout: 10_000 });
  return editor;
}

/** Add a cube far out along X, so the edit shows in the file's extent. */
async function addFarCube(page, editor) {
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\ntranslate([300, 0, 0]) cube(5);\n');
}

const primary = (page) => page.locator('#primaryActionBtn');

async function generate(page) {
  await expect(primary(page)).toHaveAttribute('data-action', 'generate');
  await primary(page).click();
  await expect(primary(page)).toHaveAttribute('data-action', 'download', {
    timeout: 180_000,
  });
}

test.describe('the file in hand follows the design', () => {
  for (const [when, pause] of [
    ['right after typing', 0],
    ['after a pause', 1_500],
  ]) {
    test(`a second OBJ export after a code edit, ${when}, is the edited design`, async ({
      page,
    }) => {
      await openBox(page);
      const editor = await openEditor(page);
      const before = await exportText(page, 'Export as OBJ…');
      expect(maxX(before)).toBeLessThan(200);

      await addFarCube(page, editor);
      if (pause) await page.waitForTimeout(pause);
      const after = await exportText(page, 'Export as OBJ…');

      expect(after).not.toBe(before);
      expect(maxX(after)).toBeGreaterThanOrEqual(300);
    });
  }

  test('a second OBJ export with nothing changed hands over the same file without generating again', async ({
    page,
  }) => {
    await openBox(page);
    const first = await exportText(page, 'Export as OBJ…');
    const mark = await announcementMark(page);
    const second = await exportText(page, 'Export as OBJ…');
    expect(second).toBe(first);
    const said = await announcementsSince(page, mark);
    expect(
      said.filter((a) => /Generating OBJ/i.test(a.text)),
      JSON.stringify(said)
    ).toHaveLength(0);
  });

  test('after Generate, a changed project file turns Download back into Generate', async ({
    page,
  }) => {
    const zip = new JSZip();
    zip.file('main.scad', 'include <part.scad>\nsize = 10; // [5:20]\npart(size);\n');
    zip.file('part.scad', 'module part(s) { cube(s); }\n');
    const dir = path.join(process.cwd(), 'test-results');
    await fs.promises.mkdir(dir, { recursive: true });
    const zipPath = path.join(dir, `export-current-design-${Date.now()}.zip`);
    await fs.promises.writeFile(
      zipPath,
      await zip.generateAsync({ type: 'nodebuffer' })
    );

    await skipIntro(page);
    await page.goto('/');
    await page.waitForSelector('body[data-wasm-ready="true"]', {
      state: 'attached',
      timeout: 120_000,
    });
    await page.locator('#fileInput').setInputFiles(zipPath);
    await page.locator('#mainInterface').waitFor({ state: 'visible' });
    const notNow = page.locator('#saveProjectNotNow');
    if (await notNow.isVisible({ timeout: 3_000 }).catch(() => false)) {
      await notNow.click();
    }
    await waitForPreview(page);
    await generate(page);

    await advanced(page);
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
    await page
      .locator('#textFileEditorContent')
      .fill('module part(s) { cube([s, s, s * 3]); }\n');
    await page.locator('#textFileEditorApply').click();

    await expect(primary(page)).toHaveAttribute('data-action', 'generate', {
      timeout: 30_000,
    });
  });

  test('after Generate, switching a library turns Download back into Generate', async ({
    page,
  }) => {
    await openBox(page);
    await generate(page);
    // The library list's rows can be disabled where a library's files are
    // not served (a worktree without them); the manager is what they call.
    await page.evaluate(async () => {
      const { libraryManager } = await import('/src/js/library-manager.js');
      const id = Object.keys(libraryManager.libraries)[0];
      if (libraryManager.libraries[id].enabled) libraryManager.disable(id);
      else libraryManager.enable(id);
    });
    await expect(primary(page)).toHaveAttribute('data-action', 'generate');
  });
});
