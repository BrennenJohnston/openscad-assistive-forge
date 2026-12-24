import path from 'node:path';
import { test, expect } from '@playwright/test';

// A contrast theme of the system (Windows contrast themes, emulated here)
// replaces the app's colors. What is chosen, pressed or switched on must still
// look different from what is not, its words must stay readable, and pictures
// must stay pictures. All of it is read from the pixels: the browser draws a
// plate behind texts that no computed style shows.

const WASM_READY_TIMEOUT = process.env.CI ? 120_000 : 90_000;
const DRAWING = path.resolve('tests/fixtures/svg-edit/nested-squares.svg');

test.skip(
  ({ browserName }) => browserName !== 'chromium',
  'only Chromium emulates a contrast theme with its text plates'
);

/** The two main colors of a picture, and how much of it each one takes. */
async function twoColors(page, clip) {
  const png = await page.screenshot({ clip, animations: 'disabled' });
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes]));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    const counts = new Map();
    for (let i = 0; i < data.length; i += 4) {
      const key = `${data[i]},${data[i + 1]},${data[i + 2]}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const luminance = (key) => {
      const [r, g, b] = key.split(',').map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a, b) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const total = data.length / 4;
    const [ground] = [...counts].sort((a, b) => b[1] - a[1])[0];
    // The ink: the pixels that stand out from the ground enough to be read.
    let ink = 0;
    let best = 1;
    for (const [key, n] of counts) {
      const c = contrast(key, ground);
      best = Math.max(best, c);
      if (c >= 4.5) ink += n;
    }
    return { ground, ink: ink / total, contrast: best };
  }, png.toString('base64'));
}

/** The box of an element's own words, or of the element when it has none. */
async function boxOf(locator, { words = true } = {}) {
  return locator.evaluate((el, ofWords) => {
    el.scrollIntoView({ block: 'nearest' });
    const range = document.createRange();
    range.selectNodeContents(el);
    const r =
      ofWords && el.textContent.trim()
        ? range.getBoundingClientRect()
        : el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }, words);
}

async function expectReadable(page, locator, what) {
  const read = await twoColors(page, await boxOf(locator));
  expect.soft(read.ink, `${what}: words that can be read`).toBeGreaterThan(0.025);
  return read;
}

/** One is on and the other is off: both can be read, and they look different. */
async function expectToldApart(page, on, off, what) {
  await page.mouse.move(0, 0);
  const a = await expectReadable(page, on, `${what}, on`);
  const b = await expectReadable(page, off, `${what}, off`);
  expect.soft(a.ground, `${what}: on and off on the same ground`).not.toBe(b.ground);
}

async function openProject(page, example) {
  await page.goto(`/?example=${example}`);
  // Without it every check here would pass on the app's own colors.
  expect(
    await page.evaluate(() => matchMedia('(forced-colors: active)').matches)
  ).toBe(true);
  await page
    .locator('.preview-state-indicator.state-current')
    .waitFor({ state: 'attached', timeout: WASM_READY_TIMEOUT });
  const notNow = page.locator('#saveProjectNotNow');
  if (await notNow.isVisible()) await notNow.click();
}

for (const look of ['dark', 'light']) {
  test.describe(`a ${look} contrast theme`, () => {
    test.use({
      colorScheme: look,
      contextOptions: { forcedColors: 'active' },
      viewport: { width: 1280, height: 720 },
    });

    test.beforeEach(async ({ page }) => {
      test.setTimeout(240_000);
      await page.addInitScript(() => {
        localStorage.setItem('openscad-forge-first-visit-seen', 'true');
        localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
      });
    });

    test('what is on looks on, and its words can be read', async ({ page }) => {
      await openProject(page, 'simple-box');
      const [simplified, standard] = ['basic', 'advanced'].map((side) =>
        page.locator(`#uiModeToggle .ui-mode-option--${side}`)
      );
      await expectToldApart(page, simplified, standard, 'Simplified');
      await page.locator('#uiModeToggle').click();
      await expect(page.locator('#helpMenuBtn')).toBeVisible();
      // The switch is still under the pointer.
      await expectReadable(page, simplified, 'Simplified, under the pointer');
      await expectReadable(page, standard, 'Standard, under the pointer');
      await expectToldApart(page, standard, simplified, 'Standard');

      await page
        .locator('#paramPanel')
        .evaluate((panel) =>
          panel.querySelectorAll('details').forEach((d) => (d.open = true))
        );
      const tabs = page.locator('.console-view-tab');
      await expectToldApart(page, tabs.nth(0), tabs.nth(1), 'the console view');
      const modes = page.locator('.measure-mode-btn');
      await expectToldApart(page, modes.nth(0), modes.nth(1), 'the measure tool');
      await expectReadable(
        page,
        page.locator('.library-badge').first(),
        'the Libraries number'
      );

      const code = page.locator('#expertModeToggle');
      await code.click();
      await expect(page.locator('.cm-content')).toBeVisible();
      await expectToldApart(page, code, page.locator('.expert-mode-header .btn').last(), 'Code');
      await page.keyboard.press('Control+Home');
      await expectReadable(
        page,
        page.locator('.cm-activeLine').first(),
        "the code editor's line with the cursor"
      );
      await code.click();

      await page.locator('#previewDrawerToggle').click();
      const [onSwitch, offSwitch] = await Promise.all(
        ['#autoPreviewToggle', '#autoRotateSetting'].map(async (id) => {
          const box = await boxOf(page.locator(id), { words: false });
          return twoColors(page, box);
        })
      );
      expect.soft(onSwitch.ground, 'a switch that is on').not.toBe(offSwitch.ground);
      expect.soft(onSwitch.ink, 'the thumb of a switch that is on').toBeGreaterThan(0.1);
      expect.soft(offSwitch.ink, 'the thumb of a switch that is off').toBeGreaterThan(0.1);
      await page.locator('#previewDrawerToggle').click();

      const full = page.locator('#focusModeBtn');
      const before = await twoColors(page, await boxOf(full));
      await full.click();
      await page.mouse.move(0, 0);
      const after = await expectReadable(page, full, 'Full Screen, on');
      expect.soft(after.ground, 'Full Screen on').not.toBe(before.ground);
      await full.click();

      await page.locator('#shortcutsToggle').click();
      const kinds = page.locator('#shortcutsModal .preferences-tab');
      await expectToldApart(page, kinds.nth(0), kinds.nth(1), 'the Keys tabs');
    });

    test('a button under the pointer keeps its words, a section its arrow', async ({
      page,
    }) => {
      await openProject(page, 'simple-box');
      await page.locator('#uiModeToggle').click();
      for (const id of ['#fileMenuBtn', '#featuresGuideBtn', '#primaryActionBtn']) {
        await page.locator(id).hover();
        await expectReadable(page, page.locator(id), `${id} under the pointer`);
      }
      await page.mouse.move(0, 0);
      // The arrow at the end of the header, beside a "?" and without one.
      const arrow = async (section) => {
        const r = await boxOf(page.locator(`${section} > summary`), { words: false });
        return twoColors(page, {
          x: r.x + r.width - 20,
          y: r.y + r.height / 2 - 10,
          width: 14,
          height: 20,
        });
      };
      const plain = await arrow('#measureSection');
      const beside = await arrow('#consolePanel');
      expect(plain.ink).toBeGreaterThan(0.02);
      expect(Math.abs(beside.ink - plain.ink), 'the arrow beside a "?"').toBeLessThan(
        0.05
      );
    });

    test('the drawing editor shows the drawing and the tool in use', async ({
      page,
    }) => {
      await openProject(page, 'q-charm');
      await page.setInputFiles('#param-design_file', DRAWING);
      await page.evaluate(() => {
        let d = document.querySelector('#param-design_file').closest('details');
        while (d) {
          d.open = true;
          d = d.parentElement.closest('details');
        }
      });
      await page
        .locator('.svg-prep-status')
        .getByRole('button', { name: 'Open the drawing editor' })
        .first()
        .click({ timeout: 60_000 });
      const shape = page.locator('.svg-prep-result-pane .svg-prep-result-ink').first();
      await expect(shape).toBeVisible({ timeout: 60_000 });
      await page.mouse.move(0, 0);
      const s = await shape.boundingBox();
      // A strip across the shape's edge holds the shape and the ground.
      const edge = await twoColors(page, { x: s.x - 12, y: s.y + 20, width: 24, height: 60 });
      expect(edge.ink, 'the shape against its ground').toBeGreaterThan(0.3);

      const tools = page.locator('.drawing-editor-tool:visible');
      await expectToldApart(page, tools.nth(0), tools.nth(1), 'Select');
      const views = page.locator('.drawing-editor-view-switch label:visible');
      await expectToldApart(page, views.nth(0), views.nth(1), 'Drawing or Model');
    });

    test("Classic's toolbar buttons keep their icons", async ({ page }) => {
      await openProject(page, 'simple-box');
      await page.getByRole('button', { name: /^Classic/ }).first().click();
      const icons = page.locator('button:enabled > .classic-icon:visible');
      await expect(icons.first()).toBeVisible();
      await page.mouse.move(0, 0);
      for (const icon of await icons.all()) {
        const name = await icon.getAttribute('data-icon');
        const read = await twoColors(page, await boxOf(icon, { words: false }));
        expect.soft(read.contrast, `the ${name} icon`).toBeGreaterThanOrEqual(3);
      }
      await icons.first().hover();
      const hovered = await twoColors(
        page,
        await boxOf(icons.first(), { words: false })
      );
      expect(
        hovered.contrast,
        'an icon under the pointer'
      ).toBeGreaterThanOrEqual(3);
    });

    test('the tour dims the page and leaves it there', async ({ page }) => {
      await page.goto('/');
      await page
        .locator('body[data-wasm-ready="true"]')
        .waitFor({ state: 'attached', timeout: WASM_READY_TIMEOUT });
      await page.locator('#startWelcomeTourBtn').click();
      const next = page.locator('.tutorial-btn-next').first();
      await next.click();
      await next.click();
      const lit = page.locator('.tutorial-target-highlight').first();
      await expect(lit).toBeVisible();
      await expectReadable(page, lit, 'the control the step points at');
      const corner = await twoColors(page, { x: 0, y: 200, width: 200, height: 200 });
      const [r, g, b] = corner.ground.split(',').map(Number);
      expect(Math.max(r, g, b), 'the page behind the card is dimmed').toBeLessThan(90);
    });
  });
}
