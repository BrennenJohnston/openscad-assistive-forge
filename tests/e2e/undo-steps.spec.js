/**
 * One Undo takes back one thing a person did: a whole drag of a slider, a
 * key held down, one press, one reset.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test';

test.describe('Undo goes back by what a person did', () => {
  test.setTimeout(240_000);

  let width;
  let undo;

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    });
    await page.goto('/?example=simple-box');
    await expect(page.locator('.preview-state-indicator')).toHaveClass(
      /state-current/,
      { timeout: 120_000 }
    );
    await page
      .locator('.param-group[data-group-id="Dimensions"]')
      .evaluate((group) => {
        group.open = true;
      });
    width = page.locator('#param-width');
    undo = page.locator('#undoBtn');
    await expect(width).toHaveValue('50');
    await expect(undo).toBeDisabled();
  });

  test('a drag of a slider is one step', async ({ page }) => {
    await width.scrollIntoViewIfNeeded();
    const box = await width.boundingBox();
    const y = box.y + box.height / 2;
    const at = await width.evaluate(
      (el) => (el.value - el.min) / (el.max - el.min)
    );
    await page.mouse.move(box.x + 10 + at * (box.width - 20), y);
    await page.mouse.down();
    for (let step = 1; step <= 12; step++) {
      await page.mouse.move(
        box.x + 10 + at * (box.width - 20) + step * 3,
        y
      );
    }
    await page.mouse.up();
    expect(Number(await width.inputValue())).toBeGreaterThan(55);
    await undo.click();
    await expect(width).toHaveValue('50');
    await expect(undo).toBeDisabled();
  });

  test('a held key is one step, and two presses are two', async ({ page }) => {
    await width.focus();
    for (let i = 0; i < 8; i++) await page.keyboard.down('ArrowRight');
    await page.keyboard.up('ArrowRight');
    const held = await width.inputValue();
    expect(Number(held)).toBeGreaterThan(55);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await undo.click();
    await undo.click();
    await expect(width).toHaveValue(held);
    await undo.click();
    await expect(width).toHaveValue('50');
    await expect(undo).toBeDisabled();
  });

  test("a control's own reset is one step", async ({ page }) => {
    await width.focus();
    await page.keyboard.press('ArrowRight');
    const moved = await width.inputValue();
    await page
      .locator('.param-control[data-param-name="width"] .param-reset-btn')
      .click();
    await expect(width).toHaveValue('50');
    await undo.click();
    await expect(width).toHaveValue(moved);
  });

  test('a change after a preset is loaded can be undone', async ({ page }) => {
    await width.focus();
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
    await page.locator('#presetSelect').selectOption('__design_defaults__', {
      force: true,
    });
    await expect(width).toHaveValue('50');
    await width.focus();
    await page.keyboard.press('ArrowRight');
    const first = await width.inputValue();
    await page.keyboard.press('ArrowRight');
    await undo.click();
    await expect(width).toHaveValue(first);
  });
});
