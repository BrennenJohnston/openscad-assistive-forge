/**
 * How lists, code samples, the Full Screen button, the Find bar and the
 * stencil list stand on the page.
 */
import { test, expect } from '@playwright/test';
import { dismissSaveQuestion } from './helpers/save-question.js';

const WASM_READY_TIMEOUT = 120_000;

test.use({ colorScheme: 'dark' });

async function open(page, path = '/', { firstVisit = false } = {}) {
  await page.addInitScript((first) => {
    localStorage.setItem('openscad-forge-theme', 'dark');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    if (!first) localStorage.setItem('openscad-forge-first-visit-seen', 'true');
  }, firstVisit);
  await page.goto(path);
}

async function openBox(page) {
  await open(page, '/?example=simple-box');
  await page
    .locator('.preview-state-indicator.state-current')
    .waitFor({ state: 'attached', timeout: WASM_READY_TIMEOUT });
}

for (const size of [
  { width: 1280, height: 720 },
  { width: 412, height: 915 },
]) {
  test(`every line of the Main Page's lists starts at one edge, ${size.width} wide`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await open(page);
    await expect(page.locator('.role-path-tips').first()).toBeAttached();
    const found = await page.evaluate(() => {
      document
        .querySelectorAll('#welcomeScreen details')
        .forEach((d) => (d.open = true));
      const lines = (el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return [...range.getClientRects()]
          .filter((r) => r.width > 0)
          .map((r) => r.left);
      };
      const arrows = [...document.querySelectorAll('.role-path-tips li')]
        .filter((li) => li.getClientRects().length > 0)
        .map((li) => ({
          text: li.textContent.trim().slice(0, 40),
          fromArrow: Math.max(...lines(li)) - li.getBoundingClientRect().left,
        }));
      const details = [...document.querySelectorAll('.spotlight-detail')]
        .filter((d) => d.getClientRects().length > 0)
        .map((d) => {
          const left = lines(d);
          return {
            text: d.textContent.trim().slice(0, 40),
            spread: Math.max(...left) - Math.min(...left),
          };
        });
      return { arrows, details };
    });
    expect(found.arrows.length).toBeGreaterThan(10);
    expect(found.arrows.filter((a) => a.fromArrow > 32)).toEqual([]);
    expect(found.details.length).toBeGreaterThan(3);
    expect(found.details.filter((d) => d.spread > 1)).toEqual([]);
  });
}

test('the first-visit notes keep space between their two columns', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 940 });
  await open(page, '/', { firstVisit: true });
  const notes = page.locator('.first-visit-note-list li');
  await expect(notes.first()).toBeVisible();
  const first = await notes.nth(0).boundingBox();
  const third = await notes.nth(2).boundingBox();
  // The bullet hangs about 16 px to the left of its words.
  expect(third.x - (first.x + first.width)).toBeGreaterThanOrEqual(28);
});

test('a code sample in Help has one statement a line', async ({ page }) => {
  await open(page);
  const samples = await page
    .locator('#featuresGuideModal pre')
    .evaluateAll((all) => all.map((pre) => pre.textContent));
  expect(samples.length).toBeGreaterThanOrEqual(2);
  for (const sample of samples) {
    for (const line of sample.split('\n')) {
      expect(line).not.toMatch(/;\s*(use|include)\b/);
      if (line.startsWith('//')) expect(line).not.toContain(' = ');
      expect(line.split('//').length).toBeLessThanOrEqual(2);
    }
  }
});

for (const size of [
  { width: 1280, height: 720 },
  { width: 412, height: 915 },
  { width: 844, height: 390 },
]) {
  test(`pressing Full Screen twice in one place opens and leaves it, ${size.width} x ${size.height}`, async ({
    page,
  }) => {
    test.setTimeout(WASM_READY_TIMEOUT + 60_000);
    await page.setViewportSize(size);
    await openBox(page);
    const button = page.locator('#focusModeBtn');
    const before = await button.boundingBox();
    const at = [before.x + before.width / 2, before.y + before.height / 2];
    await page.mouse.click(...at);
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(await button.boundingBox()).toEqual(before);
    await expect(page.locator('#featuresGuideBtn')).toBeHidden();
    await expect(page.locator('#clearFileBtn')).toBeHidden();
    await page.mouse.click(...at);
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#featuresGuideBtn')).toBeVisible();
  });
}

test('the Find bar is as large as the page and nothing lies on anything', async ({
  page,
}) => {
  test.setTimeout(WASM_READY_TIMEOUT + 60_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openBox(page);
  const mode = page.locator('#uiModeToggle');
  if ((await mode.getAttribute('aria-checked')) !== 'true') await mode.click();
  await page.locator('#expertModeToggle').click();
  await page.locator('#expertModePanel .cm-content').click();
  await page.keyboard.press('Control+f');
  const bar = page.locator('.cm-search');
  await expect(bar).toBeVisible();
  for (const name of [
    'Next',
    'Previous',
    'Select all',
    'Replace',
    'Replace all',
    'Close Find',
  ]) {
    await expect(bar.getByRole('button', { name, exact: true })).toBeVisible();
  }
  for (const name of ['Match case', 'Regular expression', 'Whole words']) {
    await expect(bar.getByRole('checkbox', { name })).toBeVisible();
  }
  const look = await bar.evaluate((el) => {
    const parts = [...el.querySelectorAll('.cm-textfield, button, label')].map(
      (node) => ({
        name: node.getAttribute('name') || node.textContent,
        size: parseFloat(getComputedStyle(node).fontSize),
        box: node.getBoundingClientRect(),
      })
    );
    const laid = [];
    parts.forEach((a, i) =>
      parts.slice(i + 1).forEach((b) => {
        const across =
          Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left);
        const down =
          Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top);
        if (across > 0.5 && down > 0.5) laid.push(`${a.name} on ${b.name}`);
      })
    );
    return { small: parts.filter((p) => p.size < 14).map((p) => p.name), laid };
  });
  expect(look.small).toEqual([]);
  expect(look.laid).toEqual([]);
});

test('the stencil list shows its buttons whole beside the drawing', async ({
  page,
}) => {
  test.setTimeout(WASM_READY_TIMEOUT + 60_000);
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page);
  await page
    .locator('body[data-wasm-ready="true"]')
    .waitFor({ state: 'attached', timeout: WASM_READY_TIMEOUT });
  await page.locator('#fileInput').setInputFiles({
    name: 'stencil.scad',
    mimeType: 'text/plain',
    buffer: Buffer.from(
      [
        'design_file = ""; // [file:svg,png,jpg]',
        ...[1, 2, 3].map((n) => `stencil_plate_${n} = ""; // [file:svg]`),
        'cube([20, 20, 1]);',
      ].join('\n')
    ),
  });
  await dismissSaveQuestion(page);
  await page.getByRole('button', { name: 'Expand all' }).click();
  await page.locator('#param-design_file').setInputFiles({
    name: 'four.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100mm" height="100mm">' +
        '<rect x="5" y="5" width="40" height="40" fill="#1f77b4"/>' +
        '<rect x="55" y="5" width="40" height="40" fill="#ff7f0e"/>' +
        '<rect x="5" y="55" width="40" height="40" fill="#2ca02c"/></svg>'
    ),
  });
  await page
    .getByRole('button', { name: 'Open the drawing editor' })
    .first()
    .click();
  const removes = page.locator('.drawing-editor-region-remove');
  await expect(removes).toHaveCount(3);
  await page.getByRole('button', { name: 'Regions', exact: true }).click();
  await removes.nth(1).click();
  await expect(removes.nth(1)).toHaveText('Put back');
  const list = await page
    .locator('.drawing-editor-regions')
    .evaluate((el) => ({ room: el.clientWidth, needs: el.scrollWidth }));
  expect(list.needs).toBeLessThanOrEqual(list.room);
});
