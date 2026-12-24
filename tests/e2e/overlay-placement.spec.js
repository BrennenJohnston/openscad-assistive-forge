/**
 * Where the reference image sits, and whether the project remembers.
 *
 * Two things are being proved here, and neither can be seen in a screenshot:
 *
 *  1. The height is chosen by naming a surface, not by typing -0.25. "Top of
 *     the model" asks the model, so it follows the object as it changes.
 *  2. That placement belongs to the project. Opacity and colour stay
 *     app-level; offsets, rotation, size and the z
 *     preset are measured against one design and are saved with it.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

// A raster the repo already ships, so this spec does not depend on a
// screenshot's name staying put.
const RASTER = path.join(
  process.cwd(),
  'tests',
  'fixtures',
  'svg-edit',
  'bird-drawing.png'
);

const SEEN_KEY = 'openscad-forge-first-visit-seen';

async function boot(page) {
  await page.addInitScript((seen) => {
    localStorage.setItem(seen, 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  }, SEEN_KEY);
  await page.goto('/');
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    timeout: 120000,
  });
}

/** Open a charm so there is a model for "Top of the model" to mean something. */
async function openCharm(page) {
  await page.selectOption('#charmVariantSelect', 'q-charm');
  await page.click('#openCharmMakerBtn');
  await page.waitForFunction(
    () =>
      Object.keys(window.stateManager?.getState()?.parameters || {}).length > 0,
    null,
    { timeout: 120000 }
  );
  await page.waitForTimeout(2000);
}

/** Take the SAVE branch of the tile's own prompt, so a project exists. */
async function saveProject(page) {
  const notNow = page.getByRole('button', { name: 'Not now', exact: true });
  if (!(await notNow.isVisible().catch(() => false))) return false;
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(4000);
  return true;
}

/** The Reference Image panel is a Standard-mode surface. */
async function openOverlayPanel(page) {
  const mode = await page.evaluate(() => document.body.dataset.uiMode);
  if (mode !== 'standard') {
    await page.click('#uiModeToggle');
    await page.waitForTimeout(1000);
  }
  await page.evaluate(() => {
    const s = document.getElementById('overlaySection');
    s.open = true;
    s.querySelectorAll('details').forEach((d) => (d.open = true));
  });
}

const placement = (page) =>
  page.evaluate(() => window.__forgeDebug?.overlayPlacement?.() ?? null);

test.describe('Reference image placement', () => {
  test.use({ viewport: { width: 1400, height: 1024 } });

  test('the height is chosen by naming a surface, and the choice is not gated', async ({
    page,
  }) => {
    await boot(page);
    await openCharm(page);
    await saveProject(page);
    await openOverlayPanel(page);

    const select = page.locator('#overlayZPresetSelect');
    await expect(select).toBeVisible();
    // NOT inside the manual-calibration fieldset: choosing which surface to
    // trace against has nothing to do with entering a px-per-mm figure, and
    // putting it there left the control permanently disabled.
    await expect(select).toBeEnabled();

    await expect(select).toHaveValue('under-plate');
    await expect(page.locator('#overlayZCustomRow')).toBeHidden();

    await select.selectOption('build-plate');
    await expect.poll(async () => (await placement(page))?.zPosition).toBe(0);

    // The millimetre field belongs to the "a height I choose" preset only.
    await select.selectOption('custom');
    await expect(page.locator('#overlayZCustomRow')).toBeVisible();
    await page.locator('#overlayZCustomInput').fill('3.5');
    await expect.poll(async () => (await placement(page))?.zPosition).toBe(3.5);

    await select.selectOption('model-top');
    await expect(page.locator('#overlayZCustomRow')).toBeHidden();
    // A charm is a few millimetres tall, so the overlay lands above the plate
    // and above nothing-at-all. The exact height is the model's business.
    await expect
      .poll(async () => (await placement(page))?.zPosition)
      .toBeGreaterThan(0);
  });

  test('cropping saves a copy, keyboard-first, and hands focus back', async ({
    page,
  }) => {
    test.setTimeout(240000);
    await boot(page);
    await openCharm(page);
    await saveProject(page);
    await openOverlayPanel(page);

    // Nothing chosen yet, so there is nothing to crop and the button says so
    // rather than opening an empty dialog.
    const cropBtn = page.locator('#overlayCropBtn');
    await expect(cropBtn).toBeDisabled();

    await page.locator('#overlayFileInput').setInputFiles(RASTER);
    await expect(cropBtn).toBeEnabled({ timeout: 30000 });

    await cropBtn.click();
    const modal = page.locator('#cropImageModal');
    await expect(modal).not.toHaveClass(/hidden/);
    // The numeric fields are the control, so one of them takes focus - not a
    // drag handle nobody can reach.
    await expect(page.locator('#cropX')).toBeFocused({ timeout: 10000 });

    // It opens on the whole picture: the first thing shown is what you have.
    const full = await page.locator('#cropWidth').inputValue();
    expect(Number(full)).toBeGreaterThan(0);
    await expect(page.locator('#cropSizeNote')).toContainText('Keeping');

    // An impossible rectangle is pulled back, and the FIELD says so, so what
    // is shown and what would be cropped cannot disagree.
    await page.locator('#cropX').fill('10');
    await page.locator('#cropWidth').fill('999999');
    await expect
      .poll(async () => Number(await page.locator('#cropWidth').inputValue()))
      .toBeLessThanOrEqual(Number(full));

    await page.locator('#cropApplyBtn').click();
    await expect(modal).toHaveClass(/hidden/, { timeout: 60000 });

    // The copy is what the overlay now uses, and the ORIGINAL is still listed.
    const options = await page
      .locator('#overlaySourceSelect option')
      .allTextContents();
    expect(options.some((o) => o.includes('-crop'))).toBe(true);
    expect(options.some((o) => o.includes('bird-drawing.png'))).toBe(true);
    await expect(page.locator('#overlaySourceSelect')).toBeEnabled();
    await expect(page.locator('#overlaySourceSelect')).toHaveValue(/-crop\./);

    // Focus goes back to the button that opened the dialog, never to <body>.
    await expect(cropBtn).toBeFocused({ timeout: 10000 });
  });

  /**
   * The picture you have been tracing against is usually the picture you
   * want on the model.
   *
   * The handoff goes in through the parameter's own file input, as a real
   * File on a real change event. That is the whole point: the upload path
   * already traces a raster, opens the editor when the drawing needs it, and
   * emits the aspect companion in the same state update. A second path would
   * have to copy all of that and then stay copied, so the case below asserts
   * the aspect landed, which is the cheapest proof it really is one path and
   * not two.
   */
  test('the reference image can be handed to a design, aspect and all', async ({
    page,
  }) => {
    test.setTimeout(240000);
    await boot(page);
    await openCharm(page);
    await saveProject(page);
    await openOverlayPanel(page);

    // Nothing chosen yet, so there is nothing to hand over.
    await expect(page.locator('#overlayUseRow')).toBeHidden();

    await page.locator('#overlayFileInput').setInputFiles(RASTER);
    await expect(page.locator('#overlayUseRow')).toBeVisible({
      timeout: 30000,
    });

    // q-charm has two design slots, so the choice is offered. With one slot
    // the select would be hidden: one choice is not a choice.
    const target = page.locator('#overlayUseTargetSelect');
    await expect(target).toBeVisible();
    const options = await target.locator('option').allTextContents();
    expect(options.length).toBeGreaterThan(1);
    // Both slots are labelled "Image file"; the group tells them apart.
    expect(options).toEqual([
      'Design: Image file',
      'Design Layer 2: Image file',
    ]);

    await page.locator('#overlayUseAsDesignBtn').click();

    // The raster was traced and the design parameter took the SVG...
    await expect
      .poll(
        async () =>
          page.evaluate(() => {
            const v = window.stateManager?.getState()?.parameters?.design_file;
            return v && typeof v === 'object' ? v.name : v;
          }),
        { timeout: 120000 }
      )
      .toMatch(/bird-drawing\.svg$/);

    // ...and its measured aspect arrived with it, in the same snapshot.
    const aspect = await page.evaluate(
      () => window.stateManager?.getState()?.parameters?.design_file_aspect
    );
    expect(typeof aspect).toBe('number');
    expect(aspect).toBeGreaterThan(0);
  });

  test('Use as design converts even when the picture would not start itself', async ({
    page,
  }) => {
    test.setTimeout(240000);
    // A chosen picture does not convert on its own, and "Use as design" hands
    // the picture over by dispatching a change on the file input, so it looks
    // exactly like choosing a file. The hand-off sets a flag so the picture
    // converts anyway; otherwise the design parameter would stay empty until
    // the person found a Start button in a control they may not have open.
    // This pins the contract rather than the machine's speed: with the flag,
    // a picture that would never start itself still converts.
    await boot(page);
    await openCharm(page);
    await saveProject(page);

    await page.evaluate(() => {
      const input = document.querySelector('#param-design_file');
      let d = input?.closest('details');
      while (d) {
        d.open = true;
        d = d.parentElement?.closest('details');
      }
    });

    await page.evaluate(() => {
      document.querySelector(
        '#param-design_file'
      ).dataset.forgeStartConversion = '1';
    });
    await page.locator('#param-design_file').setInputFiles(RASTER);

    await expect
      .poll(
        async () =>
          page.evaluate(() => {
            const v = window.stateManager?.getState()?.parameters?.design_file;
            return v && typeof v === 'object' ? v.name : v;
          }),
        { timeout: 180000 }
      )
      .toMatch(/bird-drawing\.svg$/);

    // And the flag is read once and cleared, so it can never leak into the
    // next file the person picks by hand.
    const left = await page.evaluate(
      () =>
        document.querySelector('#param-design_file').dataset
          .forgeStartConversion ?? null
    );
    expect(left).toBeNull();
  });

  test('Escape leaves the picture alone', async ({ page }) => {
    test.setTimeout(180000);
    await boot(page);
    await openCharm(page);
    await saveProject(page);
    await openOverlayPanel(page);
    await page.locator('#overlayFileInput').setInputFiles(RASTER);
    const cropBtn = page.locator('#overlayCropBtn');
    await expect(cropBtn).toBeEnabled({ timeout: 30000 });

    const before = await page
      .locator('#overlaySourceSelect option')
      .allTextContents();

    await cropBtn.click();
    await expect(page.locator('#cropImageModal')).not.toHaveClass(/hidden/);
    // The trap moves focus into the dialog on the next animation frame; an
    // Escape typed before that lands on the button OUTSIDE the dialog and
    // the dialog's own listener never hears it. A person cannot type
    // between two frames - this test could (measured: one failure in four
    // runs) - so it waits for the focus a person would see.
    await expect
      .poll(
        async () =>
          page.evaluate(() =>
            document
              .getElementById('cropImageModal')
              ?.contains(document.activeElement)
          ),
        { timeout: 10000 }
      )
      .toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator('#cropImageModal')).toHaveClass(/hidden/);

    const after = await page
      .locator('#overlaySourceSelect option')
      .allTextContents();
    expect(after).toEqual(before);
    await expect(cropBtn).toBeFocused({ timeout: 10000 });
  });

  test('a picture of the project comes back where it was put', async ({
    page,
  }) => {
    test.setTimeout(240000);
    const zip = new JSZip();
    zip.file('plate.scad', 'width = 60; // [10:100]\ncube([width, 40, 5]);\n');
    zip.file('photo.png', fs.readFileSync(RASTER));
    await boot(page);
    await page.setInputFiles('#fileInput', {
      name: 'plate.zip',
      mimeType: 'application/zip',
      buffer: await zip.generateAsync({ type: 'nodebuffer' }),
    });
    await page.locator('#saveProjectSave').click({ timeout: 60000 });
    await openOverlayPanel(page);

    await page.locator('#overlaySourceSelect').selectOption('photo.png');
    await page.locator('label:has(#overlayToggle)').click();
    await page.evaluate(() => {
      const set = (id, value) => {
        const el = document.getElementById(id);
        if (el.type === 'checkbox') el.checked = value;
        else el.value = String(value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      set('overlayManualOverrideToggle', true);
      set('overlayWidthInput', 90);
      set('overlayOffsetXInput', 12);
      set('overlayRotationInput', 5);
      set('overlayZPresetSelect', 'build-plate');
    });
    const before = await placement(page);
    expect(before).toMatchObject({
      enabled: true,
      width: 90,
      offsetX: 12,
      rotationDeg: 5,
      zPreset: 'build-plate',
    });
    // The write follows the last change by most of a second.
    await page.waitForTimeout(2000);

    await page.reload();
    await page
      .locator('.saved-project-card .btn-load-project')
      .first()
      .click({ timeout: 60000 });
    await expect
      .poll(async () => (await placement(page))?.enabled, { timeout: 60000 })
      .toBe(true);
    await expect.poll(() => placement(page)).toEqual(before);
    await openOverlayPanel(page);
    await expect(page.locator('#overlaySourceSelect')).toHaveValue('photo.png');
    await expect(page.locator('#overlayWidthInput')).toHaveValue('90');
    await expect(page.locator('#overlayOffsetXInput')).toHaveValue('12');
    await expect(page.locator('#overlayRotationInput')).toHaveValue('5');
    await expect(page.locator('#overlayStatus')).toHaveText('On');
  });

  test('placement is written into the project', async ({
    page,
  }) => {
    test.setTimeout(240000);
    await boot(page);
    await openCharm(page);
    const saved = await saveProject(page);
    test.skip(
      !saved,
      'no save prompt appeared, so there is no project to save into'
    );
    await openOverlayPanel(page);

    // Manual calibration is what unlocks size and offset, so this works
    // through it.
    await page.evaluate(() => {
      const t = document.getElementById('overlayManualOverrideToggle');
      if (t && !t.checked) {
        t.checked = true;
        t.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await page.locator('#overlayZPresetSelect').selectOption('build-plate');
    await page.evaluate(() => {
      const set = (id, v) => {
        const el = document.getElementById(id);
        if (!el || el.disabled) return;
        el.value = String(v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      set('overlayOffsetXInput', 7);
      set('overlayOffsetYInput', -3);
      set('overlayRotationInput', 25);
    });

    const before = await expect
      .poll(
        async () => {
          const p = await placement(page);
          return p && p.offsetX === 7 && p.rotationDeg === 25 ? p : null;
        },
        { timeout: 20000 }
      )
      .not.toBeNull()
      .then(() => placement(page));

    // The write is debounced; give it room to land in the project store.
    await page.waitForTimeout(2500);
    const stored = await page.evaluate(async () => {
      const dbs = await indexedDB.databases();
      for (const d of dbs) {
        const db = await new Promise((res) => {
          const r = indexedDB.open(d.name);
          r.onsuccess = () => res(r.result);
          r.onerror = () => res(null);
        });
        if (!db) continue;
        for (const store of Array.from(db.objectStoreNames)) {
          const rows = await new Promise((res) => {
            try {
              const rq = db
                .transaction(store, 'readonly')
                .objectStore(store)
                .getAll();
              rq.onsuccess = () => res(rq.result);
              rq.onerror = () => res([]);
            } catch {
              res([]);
            }
          });
          const hit = rows.find((r) => r?.path === 'overlay-settings.json');
          if (hit) {
            db.close();
            return hit.textContent;
          }
        }
        db.close();
      }
      return null;
    });

    expect(
      stored,
      'overlay-settings.json must be in the project store'
    ).not.toBeNull();
    const record = JSON.parse(stored);
    expect(record.version).toBe(1);
    expect(record.offsetX).toBe(7);
    expect(record.offsetY).toBe(-3);
    expect(record.rotationDeg).toBe(25);
    expect(record.zPreset).toBe('build-plate');
    // A snapshot, kept so the sizes can be explained later - never played back
    // into the shared px/mm scale.
    expect(record).toHaveProperty('calibrationMmPerPx');
    expect(before.offsetX).toBe(7);
  });
});
