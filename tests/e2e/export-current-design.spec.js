/**
 * A file handed over belongs to the design as it stands: an edit in the
 * code editor, a changed project file or a switched library makes the file
 * in hand out of date even when no parameter moved.
 *
 * @license GPL-3.0-or-later
 */
import { Buffer } from 'buffer';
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

test.describe('a file is made at the Export Quality chosen', () => {
  async function openBall(page) {
    await skipIntro(page);
    await page.goto('/');
    await page.waitForSelector('body[data-wasm-ready="true"]', {
      state: 'attached',
      timeout: 120_000,
    });
    await page.locator('#fileInput').setInputFiles({
      name: 'ball.scad',
      mimeType: 'text/plain',
      buffer: Buffer.from('size = 20; // [10:40]\nsphere(d = size);\n'),
    });
    await page.locator('#saveProjectNotNow').click({ timeout: 30_000 });
    await waitForPreview(page);
  }

  async function chooseQuality(page, label) {
    await advanced(page);
    await page.locator('#fileMenuBtn').click();
    await page
      .locator('#fileMenuItems button')
      .filter({ has: page.getByText('Export Quality', { exact: true }) })
      .click();
    await page.getByRole('menuitemradio', { name: label, exact: true }).click();
  }

  async function downloadSize(page) {
    const download = page.waitForEvent('download');
    await primary(page).click();
    const file = await (await download).path();
    return (await fs.promises.stat(file)).size;
  }

  test('a new quality turns Download back into Generate, and the file follows', async ({
    page,
  }) => {
    await openBall(page);
    await chooseQuality(page, 'Smoother');
    await generate(page);
    const low = await downloadSize(page);

    await chooseQuality(page, 'Smoothest');
    await expect(primary(page)).toHaveAttribute('data-action', 'generate');
    await generate(page);
    expect(await downloadSize(page)).toBeGreaterThan(low * 2);
  });

  test('the Export menu makes its file at that quality, each time it changes', async ({
    page,
  }) => {
    await openBall(page);
    await chooseQuality(page, 'Smoother');
    const low = await exportText(page, 'Export as OBJ…');
    await chooseQuality(page, 'Smoothest');
    const high = await exportText(page, 'Export as OBJ…');
    expect(high.length).toBeGreaterThan(low.length * 2);
  });
});

// A project of several files holds its main file twice, as the open file and
// in its list of files, and the engine draws the one in the list.
test.describe('an edit to the main file of a project of several files', () => {
  const MAIN =
    'include <part.scad>\nsize = 10; // [5:20]\npart(size);\n';
  const PART = 'module part(s) { cube(s); }\n';
  const FAR_CUBE = '\ntranslate([300, 0, 0]) cube(5);\n';

  async function openFile(page, file, { save = false } = {}) {
    await skipIntro(page);
    await page.goto('/');
    await page.waitForSelector('body[data-wasm-ready="true"]', {
      state: 'attached',
      timeout: 120_000,
    });
    await page.locator('#fileInput').setInputFiles(file);
    await page
      .locator(save ? '#saveProjectSave' : '#saveProjectNotNow')
      .click({ timeout: 30_000 });
    await waitForPreview(page);
  }

  async function openProject(page, options) {
    const zip = new JSZip();
    zip.file('main.scad', MAIN);
    zip.file('part.scad', PART);
    await openFile(
      page,
      {
        name: 'project.zip',
        mimeType: 'application/zip',
        buffer: await zip.generateAsync({ type: 'nodebuffer' }),
      },
      options
    );
  }

  /** The triangles the status line counts for the drawn preview. */
  const triangles = (page) =>
    page.evaluate(() =>
      Number(
        (document.body.innerText.match(/([\d,]+) triangles/) || ['', '0'])[1]
          .replace(/,/g, '')
      )
    );

  async function changeSize(page) {
    await page
      .locator('.param-control[data-param-name="size"] input[type="range"]')
      .evaluate((slider) => {
        for (let el = slider; el; el = el.parentElement) {
          if (el.tagName === 'DETAILS') el.open = true;
        }
        slider.value = '11';
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        slider.dispatchEvent(new Event('change', { bubbles: true }));
      });
  }

  test('is in the preview, the export and the generated file', async ({
    page,
  }) => {
    await openProject(page);
    const before = await triangles(page);
    expect(before).toBeGreaterThan(0);
    const editor = await openEditor(page);
    await addFarCube(page, editor);
    expect(maxX(await exportText(page, 'Export as OBJ…'))).toBe(305);

    await page.locator('#expertModeToggle').click();
    await changeSize(page);
    await expect.poll(() => triangles(page), { timeout: 60_000 }).toBeGreaterThan(
      before
    );

    await page.locator('#outputFormat').selectOption('obj');
    await generate(page);
    const download = page.waitForEvent('download');
    await primary(page).click();
    const file = await fs.promises.readFile(await (await download).path(), 'utf8');
    expect(maxX(file)).toBe(305);
  });

  async function savePresetTen(page) {
    await page.locator('#addPresetBtn').click();
    const dialog = page.locator('.preset-modal');
    await dialog.locator('#presetName').fill('Ten');
    await dialog.locator('button[type="submit"]').first().click();
    await dialog.waitFor({ state: 'detached' });
  }

  /** Move off the saved values, then choose the preset that holds them. */
  async function choosePresetTen(page) {
    await changeSize(page);
    await page.locator('#presetSelect').evaluate((select) => {
      const saved = [...select.options].find((o) =>
        o.textContent.includes('Ten')
      );
      select.value = saved.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(
      page.locator('.param-control[data-param-name="size"] input[type="range"]')
    ).toHaveValue('10');
  }

  test('stays when a saved preset is chosen after it', async ({ page }) => {
    await openProject(page);
    await savePresetTen(page);
    const editor = await openEditor(page);
    await addFarCube(page, editor);
    await page.waitForTimeout(1_500);
    await page.locator('#expertModeToggle').click();
    await choosePresetTen(page);
    expect(maxX(await exportText(page, 'Export as OBJ…'))).toBe(305);
  });

  test('made on disk in a connected folder stays when a saved preset is chosen', async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName !== 'chromium',
      'a folder can be connected in Chromium only'
    );
    // The folder picker hands over a folder the test can write to.
    await page.addInitScript(() => {
      const folder = async () =>
        (await navigator.storage.getDirectory()).getDirectoryHandle('proj', {
          create: true,
        });
      window.showDirectoryPicker = folder;
      window.__writeOnDisk = async (name, text) => {
        const file = await (await folder()).getFileHandle(name, {
          create: true,
        });
        const out = await file.createWritable();
        await out.write(text);
        await out.close();
      };
    });
    await skipIntro(page);
    await page.goto('/');
    await page.waitForSelector('body[data-wasm-ready="true"]', {
      state: 'attached',
      timeout: 120_000,
    });
    await page.evaluate(
      async ([main, part]) => {
        await window.__writeOnDisk('main.scad', main);
        await window.__writeOnDisk('part.scad', part);
      },
      [MAIN, PART]
    );
    await page.locator('#connectFolderBtn').click();
    // main.scad is the file already chosen.
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await waitForPreview(page);
    await advanced(page);
    await savePresetTen(page);

    await page.evaluate(
      (text) => window.__writeOnDisk('main.scad', text),
      MAIN + FAR_CUBE
    );
    // The app looks at the folder while the engine is idle.
    await page.waitForFunction(
      () =>
        window.stateManager
          .getState()
          .uploadedFile.content.includes('translate([300'),
      null,
      { timeout: 60_000 }
    );
    expect(maxX(await exportText(page, 'Export as OBJ…'))).toBe(305);
    await choosePresetTen(page);
    expect(maxX(await exportText(page, 'Export as OBJ…'))).toBe(305);
  });

  test('is drawn after a file is added to a design of one file', async ({
    page,
  }) => {
    await openFile(page, {
      name: 'one.scad',
      mimeType: 'text/plain',
      buffer: Buffer.from('size = 10; // [5:20]\ncube(size);\n'),
    });
    await advanced(page);
    await page.locator('#addCompanionFileInput').setInputFiles({
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('notes'),
    });
    await expect(
      page.locator('.project-file-name', { hasText: 'notes.txt' }).first()
    ).toBeAttached({ timeout: 15_000 });
    const editor = await openEditor(page);
    await addFarCube(page, editor);
    expect(maxX(await exportText(page, 'Export as OBJ…'))).toBe(305);
  });

  test('is drawn when a project saved without it in the list is opened', async ({
    page,
  }) => {
    await openProject(page, { save: true });
    // As the app saved it before: the edit in the source, not in the list.
    const stored = await page.evaluate(async (edit) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('openscad-forge-saved-projects');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const [project] = await new Promise((resolve) => {
        const all = db.transaction('projects').objectStore('projects').getAll();
        all.onsuccess = () => resolve(all.result);
      });
      project.content += edit;
      await new Promise((resolve, reject) => {
        const tx = db.transaction('projects', 'readwrite');
        tx.objectStore('projects').put(project);
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
      });
      db.close();
      return JSON.stringify(project.projectFiles);
    }, FAR_CUBE);
    expect(stored).toContain('main.scad');
    expect(stored).not.toContain('300');

    await page.goto('/');
    await page.waitForSelector('body[data-wasm-ready="true"]', {
      state: 'attached',
      timeout: 120_000,
    });
    await page.locator('.btn-load-project').first().click();
    await waitForPreview(page);
    expect(maxX(await exportText(page, 'Export as OBJ…'))).toBe(305);
  });
});
