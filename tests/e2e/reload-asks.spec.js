/**
 * Reload opens the design again with the values its code gives. Settings a
 * person changed are asked about first, and one Undo brings them back.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test';

test.describe('Reload with changed settings', () => {
  test.setTimeout(240_000);

  let width;
  let undo;
  let question;

  const setWidth = async (page, value) => {
    await width.evaluate((el, next) => {
      el.value = next;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
    await page.evaluate(() => document.activeElement?.blur());
  };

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
    width = page.locator('#param-width');
    undo = page.locator('#undoBtn');
    question = page.getByRole('alertdialog', { name: 'Reload the design?' });
    await expect(width).toHaveValue('50');
  });

  test('Keep Changes leaves everything as it was', async ({ page }) => {
    await setWidth(page, '77');
    await page.keyboard.press('F4');
    await expect(question).toBeVisible();
    await question.getByRole('button', { name: 'Keep Changes' }).click();
    await expect(question).toHaveCount(0);
    await expect(width).toHaveValue('77');
    await expect(undo).toBeEnabled();
  });

  test('Reload sets the defaults, and one Undo brings the change back', async ({
    page,
  }) => {
    await setWidth(page, '77');
    await page.keyboard.press('F4');
    await question.getByRole('button', { name: 'Reload', exact: true }).click();
    await expect(width).toHaveValue('50');
    await expect(undo).toBeEnabled();
    await undo.click();
    await expect(width).toHaveValue('77');
    await expect(undo).toBeDisabled();
  });

  test('with nothing changed it does not ask', async ({ page }) => {
    await page.keyboard.press('F4');
    await expect(width).toHaveValue('50');
    await expect(page.locator('.preview-state-indicator')).toHaveClass(
      /state-current/,
      { timeout: 60_000 }
    );
    await expect(question).toHaveCount(0);
    await expect(undo).toBeDisabled();
  });

  test('a design with a panel of its own keeps the panel, and no Undo is promised', async ({
    page,
  }) => {
    await page.goto('/?example=braille-sign');
    const text = page.locator('#brailleTextInput');
    await expect(text).toHaveValue('Room 101', { timeout: 120_000 });
    const later = page.getByRole('button', { name: 'Not now', exact: true });
    await later.click({ timeout: 30_000 });
    await text.fill('KITCHEN');
    await expect(undo).toBeEnabled({ timeout: 60_000 });
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('F4');
    await expect(question).toContainText('You cannot undo this action.');
    await question.getByRole('button', { name: 'Reload', exact: true }).click();
    await expect(text).toHaveValue('Room 101', { timeout: 60_000 });
    await expect(undo).toBeDisabled();
  });
});
