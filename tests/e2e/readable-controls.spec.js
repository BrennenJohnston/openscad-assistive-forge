import { test, expect } from '@playwright/test';
import { boxOf, readPixels } from './helpers/pixels.js';

// What a control says must be readable, and a control that does nothing must
// be unavailable to everybody: to a mouse, to a keyboard and to a screen
// reader. The contrasts are read from the pixels.

const WASM_READY_TIMEOUT = process.env.CI ? 120_000 : 90_000;
const READABLE = 4.5;

const LOOKS = {
  dark: { theme: 'dark' },
  light: { theme: 'light' },
  'dark high contrast': { theme: 'dark', highContrast: true },
  'light high contrast': { theme: 'light', highContrast: true },
};

async function openProject(page, example, { theme, highContrast = false }) {
  await page.addInitScript(
    ([look, contrast]) => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
      localStorage.setItem('openscad-forge-theme', look);
      localStorage.setItem('openscad-forge-high-contrast', String(contrast));
    },
    [theme, highContrast]
  );
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`/?example=${example}`);
  await page
    .locator('.preview-state-indicator.state-current')
    .waitFor({ state: 'attached', timeout: WASM_READY_TIMEOUT });
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  if (highContrast) {
    await expect(page.locator('html')).toHaveAttribute(
      'data-high-contrast',
      'true'
    );
  }
  const notNow = page.locator('#saveProjectNotNow');
  if (await notNow.isVisible()) await notNow.click();
  await page.locator('#uiModeToggle').click();
}

test.beforeEach(() => test.setTimeout(180_000));

for (const [name, look] of Object.entries(LOOKS)) {
  test(`the console's count can be read, ${name}`, async ({ page }) => {
    await openProject(page, 'simple-box', look);
    const count = page.locator('#console-badge');
    await expect(count).toBeVisible();
    await expect(count).not.toHaveClass(/has-errors/);
    const grounds = [];
    for (const kinds of ['', 'has-warnings', 'has-warnings has-errors']) {
      await count.evaluate((el, k) => {
        el.className = `console-badge ${k}`;
      }, kinds);
      const read = await readPixels(page, await boxOf(count, { words: false }));
      expect
        .soft(read.contrast, `the count, ${kinds || 'plain'}`)
        .toBeGreaterThanOrEqual(READABLE);
      grounds.push(read.ground);
    }
    expect.soft(grounds[0], 'plain in the error color').not.toBe(grounds[2]);
  });
}

test('with Override off, the appearance settings are unavailable and can be read', async ({
  page,
}) => {
  await openProject(page, 'simple-box', LOOKS.dark);
  await page.locator('#previewDrawerToggle').click();
  const names = ['Model opacity', 'Brightness', 'Contrast'];
  for (const name of names) {
    const slider = page.getByRole('slider', { name, exact: true });
    await expect(slider).toBeDisabled();
    const label = page.locator(`#${await slider.getAttribute('aria-labelledby')}`);
    const read = await readPixels(page, await boxOf(label));
    expect.soft(read.contrast, name).toBeGreaterThanOrEqual(READABLE);
  }
  await expect(page.locator('#resetAppearanceBtn')).toBeDisabled();
  await expect(page.locator('#modelColorPicker')).toBeDisabled();
  await expect(page.locator('#modelColorReset')).toBeDisabled();

  await page.locator('#modelAppearanceEnabled').focus();
  await page.keyboard.press('Space');
  const brightness = page.getByRole('slider', { name: 'Brightness', exact: true });
  await expect(brightness).toBeEnabled();
  await brightness.focus();
  await page.keyboard.press('ArrowRight');
  await expect(brightness).toHaveValue('105');
  await expect(page.locator('#resetAppearanceBtn')).toBeEnabled();
  await expect(page.locator('#modelColorPicker')).toBeDisabled();

  await page.locator('#modelColorEnabled').focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#modelColorPicker')).toBeEnabled();
  await expect(page.locator('#modelColorReset')).toBeEnabled();
});

test('a list the browser draws has the look of the page', async ({ page }) => {
  await openProject(page, 'simple-box', LOOKS.dark);
  await page.locator('#previewDrawerToggle').click();
  const list = page.locator('#gridPresetSelect, .settings-col select').first();
  const read = await readPixels(page, await boxOf(list, { words: false }));
  expect(read.contrast, 'the words of a list').toBeGreaterThanOrEqual(READABLE);
  await expect(list).toHaveCSS('color-scheme', 'dark');

  await page.getByRole('button', { name: /^Classic/ }).first().click();
  await expect(page.locator('body')).toHaveCSS('color-scheme', 'light');
});

test('a button is spoken as it is written', async ({ page }) => {
  await openProject(page, 'q-charm', LOOKS.dark);
  await page
    .locator('#paramPanel')
    .evaluate((panel) =>
      panel.querySelectorAll('details').forEach((d) => (d.open = true))
    );
  await page.locator('#previewDrawerToggle').click();
  for (const words of [
    'View source',
    'Reset group',
    'Export changed settings',
    'Fit to model',
    'What are libraries?',
    'Reset appearance',
  ]) {
    const button = page.locator('button:visible').filter({
      hasText: new RegExp(words.replace('?', '\\?'), 'i'),
    });
    await expect(button.first(), words).toHaveAccessibleName(
      new RegExp(`^${words.replace('?', '\\?')}`, 'i')
    );
  }
});
