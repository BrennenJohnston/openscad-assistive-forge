import path from 'node:path';
import { test, expect } from '@playwright/test';

// A page zoomed to 400 % on a 1280 px screen has 320 px of width and about
// 256 px of height (WCAG 2.2, 1.4.10 Reflow). Each part of the app is walked
// there as a keyboard and a mouse meet it: every stop of the Tab key is on
// the screen with nothing over it, nothing needs a sideways scroll, and a
// press at the middle of a control reaches that control.

const WASM_READY_TIMEOUT = process.env.CI ? 120_000 : 90_000;
const DRAWING = path.resolve('tests/fixtures/svg-edit/nested-squares.svg');

test.use({ viewport: { width: 320, height: 256 }, colorScheme: 'dark' });

test.beforeEach(async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
});

async function openProject(page, example = 'simple-box') {
  await page.goto(`/?example=${example}`);
  await page
    .locator('.preview-state-indicator.state-current')
    .waitFor({ state: 'attached', timeout: WASM_READY_TIMEOUT });
}

/** What the focused control shows of itself, read in the page. */
function readFocus() {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  // A control scrolled out of a box or lying under another one is not there
  // for the person using it, wherever its own box is.
  // A file field is worn by its label: the label shows the ring and takes the
  // press.
  const shown = el.type === 'file' ? el.closest('label') ?? el : el;
  const r = shown.getClientRects()[0] ?? shown.getBoundingClientRect();
  const left = Math.max(r.left, 0);
  const right = Math.min(r.right, innerWidth);
  const top = Math.max(r.top, 0);
  const bottom = Math.min(r.bottom, innerHeight);
  const at = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
  window.__stops ??= new Map();
  if (!window.__stops.has(el)) window.__stops.set(el, window.__stops.size);
  // A control that is not to be had now may let the pointer through.
  const unavailable =
    el.disabled || getComputedStyle(el).pointerEvents === 'none';
  return {
    stop: window.__stops.get(el),
    name: `${el.id || el.getAttribute('aria-label') || el.textContent.trim().slice(0, 40)}`,
    box: [r.left, r.top, r.width, r.height].map(Math.round).join(' '),
    inView: right - left >= Math.min(r.width, 8) && bottom - top >= Math.min(r.height, 8),
    cutAtTheSide: r.left < -2 || r.right > innerWidth + 2,
    covered: !unavailable && !(at && shown.contains(at)),
    coveredBy: at ? at.id || String(at.className?.baseVal ?? at.className) : '',
  };
}

/** Tab through everything once; returns the stops that could not be used. */
async function walk(page, { max = 160 } = {}) {
  const seen = new Set();
  const lost = [];
  let ends = 0;
  let last = null;
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    let stop = await page.evaluate(readFocus);
    // Past the last control the next press starts again at the first. A
    // Firefox with no window of its own stays on the last one instead.
    if (stop && stop.stop === last) {
      await page.locator('.skip-link').first().focus();
      stop = await page.evaluate(readFocus);
    }
    if (!stop && ++ends < 3) continue;
    if (!stop) break;
    if (seen.has(stop.stop)) break;
    seen.add(stop.stop);
    last = stop.stop;
    if (!stop.inView || stop.covered || stop.cutAtTheSide) {
      // A skip link slides in: read it once it has arrived.
      await page.waitForTimeout(400);
      stop = await page.evaluate(readFocus);
    }
    if (stop && (!stop.inView || stop.covered || stop.cutAtTheSide)) {
      lost.push(`${stop.name} [${stop.box}] under ${stop.coveredBy}`);
    }
  }
  return { count: seen.size, lost };
}

async function expectAllReachable(page, least) {
  const { count, lost } = await walk(page);
  expect.soft(lost, 'controls Tab reaches but nobody can see').toEqual([]);
  expect(count).toBeGreaterThanOrEqual(least);
  const sideways = await page.evaluate(
    () => document.documentElement.scrollWidth - innerWidth
  );
  expect(sideways, 'the page scrolls sideways').toBeLessThanOrEqual(0);
}

test('the Main Page at 400 percent zoom', async ({ page }) => {
  await page.goto('/');
  await page
    .locator('body[data-wasm-ready="true"]')
    .waitFor({ state: 'attached', timeout: WASM_READY_TIMEOUT });
  await expectAllReachable(page, 25);
});

test('a project at 400 percent zoom, simplified and with its menus', async ({
  page,
}) => {
  await openProject(page);
  await expectAllReachable(page, 10);

  await page.locator('#uiModeToggle').click();
  await expect(page.locator('#helpMenuBtn')).toBeVisible();
  for (const name of ['file', 'edit', 'design', 'view', 'window', 'help']) {
    // A plain press: refused when another button lies over the menu's.
    await page.locator(`#${name}MenuBtn`).click({ timeout: 5000 });
    await expect(page.locator(`#${name}MenuBtn`)).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    await page.keyboard.press('Escape');
  }
  await expectAllReachable(page, 10);
});

test('the Customizer at 400 percent zoom takes the full width', async ({
  page,
}) => {
  await openProject(page);
  await page.locator('#mobileDrawerToggle').click();
  // Focus goes to the parameters, and the page follows it there.
  await expect(page.locator('#paramJumpSelect')).toBeFocused();
  await expect(page.locator('#paramJumpSelect')).toBeInViewport();
  const width = await page
    .locator('#paramPanel')
    .evaluate((el) => el.getBoundingClientRect().width);
  expect(width).toBeGreaterThanOrEqual(300);
  await page
    .locator('#paramPanel')
    .evaluate((el) =>
      el.querySelectorAll('details').forEach((d) => (d.open = true))
    );
  await expectAllReachable(page, 30);
});

for (const [name, toggle] of [
  ['the camera', '#cameraDrawerToggle'],
  ['Preview Settings', '#previewDrawerToggle'],
]) {
  test(`${name} at 400 percent zoom`, async ({ page }) => {
    await openProject(page);
    await page.locator(toggle).click();
    await expect(page.locator(toggle)).toHaveAttribute('aria-expanded', 'true');
    await expectAllReachable(page, 18);
  });
}

test('the preview keeps a height the model can be seen in', async ({
  page,
}) => {
  await openProject(page);
  const seen = await page.locator('#previewContainer').evaluate((el) => {
    el.scrollIntoView({ block: 'end' });
    const r = el.getBoundingClientRect();
    let rows = 0;
    for (let y = Math.max(0, r.top); y < Math.min(innerHeight, r.bottom); y++) {
      if (el.contains(document.elementFromPoint(r.left + 20, y))) rows++;
    }
    return rows;
  });
  expect(seen, 'rows of the preview on screen').toBeGreaterThanOrEqual(150);
});

test('the Keys dialog at 400 percent zoom', async ({ page }) => {
  await openProject(page);
  await page.locator('#shortcutsToggle').click();
  await expect(page.locator('#shortcutsPresetSelect')).toBeVisible();
  await expectAllReachable(page, 40);
});

test('the first visit at 400 percent zoom', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.removeItem('openscad-forge-first-visit-seen')
  );
  await page.goto('/');
  await expect(page.locator('#first-visit-modal')).toBeVisible();
  await expectAllReachable(page, 8);
});

test('the drawing editor at 400 percent zoom', async ({ page }) => {
  await openProject(page, 'q-charm');
  const notNow = page.locator('#saveProjectNotNow');
  await notNow.waitFor({ timeout: 10_000 });
  await notNow.click();
  await page.locator('#mobileDrawerToggle').click();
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
  const picture = page.locator('.svg-prep-result-pane svg').first();
  await expect(picture).toBeVisible({ timeout: 60_000 });
  // Opening it brings it to the person, below the parameters as it stands.
  await expect(page.locator('.drawing-editor-toolbar')).toBeInViewport();
  await expect
    .poll(async () => (await picture.boundingBox())?.height ?? 0)
    .toBeGreaterThanOrEqual(100);
  await expectAllReachable(page, 15);
});

test('a small upright window scrolls as one page too', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 420 });
  await openProject(page);
  await expectAllReachable(page, 10);
  for (const toggle of ['#cameraDrawerToggle', '#previewDrawerToggle']) {
    await page.locator(toggle).click();
    await expect(page.locator(toggle)).toHaveAttribute('aria-expanded', 'true');
    await expectAllReachable(page, 18);
  }
});
