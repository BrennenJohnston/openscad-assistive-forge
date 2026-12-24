import path from 'node:path';
import { test, expect } from '@playwright/test';
import { dismissSaveQuestion } from './helpers/save-question.js';

// Where a finger is the main pointer, every control is at least 44 px in both
// directions (docs/specs/UI_STANDARDS.md). Each screen is opened with all of
// its sections, and every control in it is measured, so a new small one is
// caught wherever it is added.

const WASM_READY_TIMEOUT = process.env.CI ? 120_000 : 90_000;
const DRAWING = path.resolve('tests/fixtures/svg-edit/nested-squares.svg');

test.use({
  viewport: { width: 412, height: 915 },
  hasTouch: true,
  isMobile: true,
  colorScheme: 'dark',
});

test.skip(
  ({ browserName }) => browserName !== 'chromium',
  'only Chromium emulates a phone, with touch'
);

test.beforeEach(async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
});

/** Every control in the scope that a finger can miss, with its size. */
function tooSmall(scope) {
  const LEAST = 44;
  const near = (v) => v >= LEAST - 0.6;
  const found = [];
  for (const el of document.querySelectorAll(
    `${scope} :is(button, a[href], input, select, textarea, summary, [role='button'], [role='tab'])`
  )) {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
      continue;
    if (el.closest('[inert], .sr-only') || el.disabled) continue;
    // A slider is dragged along its length; its row is what a finger needs,
    // and its number box beside it is measured on its own.
    if (el.type === 'range' || el.type === 'file') continue;
    // A link inside a sentence is as tall as the sentence's lines.
    const style = getComputedStyle(el);
    if (el.tagName === 'A' && style.display === 'inline') continue;
    // A tick box and its words are one target.
    let box = el.getBoundingClientRect();
    if (box.width < 1.5) continue;
    if (el.type === 'checkbox' || el.type === 'radio') {
      for (const label of el.labels ?? []) {
        const l = label.getBoundingClientRect();
        if (l.width < 1.5 || l.top > box.bottom || l.bottom < box.top) continue;
        box = new DOMRect(
          Math.min(l.left, box.left),
          Math.min(l.top, box.top),
          Math.max(l.right, box.right) - Math.min(l.left, box.left),
          Math.max(l.bottom, box.bottom) - Math.min(l.top, box.top)
        );
      }
    }
    if (near(box.width) && near(box.height)) continue;
    // A control may take presses past its own box.
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const half = LEAST / 2 - 1;
    const takes = (px, py) => {
      const at = document.elementFromPoint(px, py);
      return Boolean(at) && el.contains(at);
    };
    if (
      (near(box.width) || (takes(x - half, y) && takes(x + half, y))) &&
      (near(box.height) || (takes(x, y - half) && takes(x, y + half)))
    )
      continue;
    const name = el.id || el.getAttribute('aria-label') || el.textContent.trim();
    found.push(
      `${name.slice(0, 40)} ${Math.round(box.width)} x ${Math.round(box.height)}`
    );
  }
  return found;
}

async function expectFingerSized(page, scope, where) {
  await expect(page.locator(scope).first()).toBeVisible();
  expect.soft(await page.evaluate(tooSmall, scope), where).toEqual([]);
}

async function openProject(page, example, { standard = true } = {}) {
  await page.goto(`/?example=${example}`);
  await page
    .locator('.preview-state-indicator.state-current')
    .waitFor({ state: 'attached', timeout: WASM_READY_TIMEOUT });
  await dismissSaveQuestion(page, {
    whenAsked: () =>
      expectFingerSized(page, '.save-project-modal', 'the save question'),
  });
  if (standard && !(await page.locator('#helpMenuBtn').isVisible())) {
    await page.locator('#uiModeToggle').click();
    await expect(page.locator('#helpMenuBtn')).toBeVisible();
  }
}

/** The Customizer, with every section in it open. */
async function openCustomizer(page) {
  await page.locator('#mobileDrawerToggle').click();
  // It slides in; a press before it stands still lands beside it.
  await expect
    .poll(async () => (await page.locator('#paramPanel').boundingBox()).x)
    .toBe(0);
  await page.locator('#paramPanel').evaluate((panel) => {
    for (const d of panel.querySelectorAll('details')) d.open = true;
  });
}

test('the Main Page and the first visit', async ({ page }) => {
  await page.goto('/');
  await page
    .locator('body[data-wasm-ready="true"]')
    .waitFor({ state: 'attached', timeout: WASM_READY_TIMEOUT });
  await expectFingerSized(page, 'body', 'the Main Page');
  await page.evaluate(() => localStorage.clear());
  await page.addInitScript(() =>
    localStorage.removeItem('openscad-forge-first-visit-seen')
  );
  await page.reload();
  await expectFingerSized(page, '#first-visit-modal', 'the first visit');
});

for (const example of [
  'simple-box',
  'q-charm',
  'braille-sign',
  'braille-wedge-card',
  'tactile-map',
]) {
  test(`the Customizer of ${example}, every section open`, async ({ page }) => {
    await openProject(page, example);
    await openCustomizer(page);
    await expectFingerSized(page, '#paramPanel', 'the Customizer');
    await expectFingerSized(page, 'body', 'the page around it');
  });
}

test('Preview Settings, the camera and the code editor', async ({ page }) => {
  await openProject(page, 'simple-box');
  await page.locator('#previewDrawerToggle').click();
  await page
    .locator('#previewInfoSection')
    .evaluate((el) =>
      el.querySelectorAll('details').forEach((d) => (d.open = true))
    );
  await expectFingerSized(page, '#previewInfoSection', 'Preview Settings');
  await page.locator('#previewDrawerToggle').click();
  await page.locator('#cameraDrawerToggle').click();
  await expectFingerSized(page, '#actionsBar', 'the camera');
  await page.locator('#cameraDrawerToggle').click();
  await page.locator('#mobileDrawerToggle').click();
  await page.locator('#expertModeToggle').click();
  await expect(page.locator('.cm-content')).toBeVisible();
  await expectFingerSized(page, '#paramPanel', 'the code editor');
});

test('Keys, Help, the menus and Preferences', async ({ page }) => {
  await openProject(page, 'simple-box');
  await page.locator('#shortcutsToggle').click();
  await expectFingerSized(page, '#shortcutsModal', 'Keys');
  await page.keyboard.press('Escape');
  await page.locator('#featuresGuideBtn').click();
  await expectFingerSized(page, '#featuresGuideModal', 'Help');
  await page.keyboard.press('Escape');
  await page.locator('#editMenuBtn').click();
  const preferences = page.getByRole('menuitem', { name: /^Preferences/ });
  await expect(preferences).toBeVisible();
  await expectFingerSized(page, 'body', 'the Edit menu');
  await preferences.click();
  const tabs = page.locator(
    '.preferences-tab:not([aria-disabled="true"]):visible'
  );
  await expect(tabs.first()).toBeVisible();
  for (const tab of await tabs.all()) {
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
    await expectFingerSized(page, 'body', `Preferences, ${await tab.textContent()}`);
  }
});

test('the drawing editor, its list and its More', async ({ page }) => {
  await openProject(page, 'q-charm');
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
  await expect(page.locator('.svg-prep-result-pane svg').first()).toBeVisible({
    timeout: 60_000,
  });
  const list = page.locator('.drawing-editor-panel-toggle');
  if ((await list.getAttribute('aria-expanded')) !== 'true') await list.click();
  await expectFingerSized(page, '.drawing-editor', 'the drawing editor');
  // Opened by script: each one opened moves the next.
  await page.evaluate(() => {
    for (const more of document.querySelectorAll(
      '.drawing-editor button[aria-expanded="false"]'
    )) {
      if (more.checkVisibility()) more.click();
    }
  });
  await expectFingerSized(page, '.drawing-editor', 'with More open');
});
