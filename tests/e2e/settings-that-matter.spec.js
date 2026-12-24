/**
 * A setting that changes nothing yet is not shown, and comes with the choice
 * that makes it matter.
 */
import { test, expect } from '@playwright/test';

const WASM_READY_TIMEOUT = 120_000;

test.use({ colorScheme: 'dark' });

async function openExample(page, name) {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    window.__said = [];
    new MutationObserver((changes) => {
      for (const change of changes) {
        const region = (
          change.target.closest ? change.target : change.target.parentElement
        )?.closest('[aria-live]');
        const text = region?.textContent.trim();
        if (text) window.__said.push(text);
      }
    }).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  });
  await page.goto(`/?example=${name}`);
  await page
    .locator('.preview-state-indicator.state-current')
    .waitFor({ state: 'attached', timeout: WASM_READY_TIMEOUT });
  await page.getByRole('button', { name: 'Expand all' }).click();
}

const setting = (page, name) =>
  page.locator(`.param-control[data-param-name="${name}"]`);

async function choose(page, name, value) {
  await setting(page, name).locator('select').selectOption(value);
}

const said = (page, words) =>
  page.evaluate((w) => window.__said.some((s) => s.includes(w)), words);

test('the cylinder shows a top diameter and a wall when its shape has them', async ({
  page,
}) => {
  test.setTimeout(WASM_READY_TIMEOUT + 60_000);
  await openExample(page, 'cylinder');
  const top = setting(page, 'top_diameter');
  const wall = setting(page, 'wall_thickness');
  const tubeGroup = page.locator('.param-group', { hasText: 'Tube Settings' });
  const jump = page.locator('#paramJumpSelect option', {
    hasText: 'Tube Settings',
  });
  await expect(top).toBeHidden();
  await expect(wall).toBeHidden();
  await expect(tubeGroup).toBeHidden();
  await expect(jump).toBeDisabled();

  await choose(page, 'shape', 'cone');
  await expect(top).toBeVisible();
  await expect(tubeGroup).toBeHidden();

  await choose(page, 'shape', 'cylinder');
  await choose(page, 'shape', 'tapered tube');
  await expect(top).toBeVisible();
  await expect(wall).toBeVisible();
  await expect(jump).toBeEnabled();
  await expect
    .poll(() => said(page, 'top diameter and wall thickness are now visible'))
    .toBe(true);
  await expect(page.locator('#parametersContainer')).not.toContainText(
    '@depends'
  );
});

test('a group hidden during a search comes back with its setting', async ({
  page,
}) => {
  test.setTimeout(WASM_READY_TIMEOUT + 60_000);
  await openExample(page, 'cylinder');
  await page.locator('#paramSearchInput').fill('height');
  await expect(setting(page, 'height')).toBeVisible();
  await page.locator('#paramSearchInput').fill('');
  await choose(page, 'shape', 'tube');
  await expect(setting(page, 'wall_thickness')).toBeVisible();
});

test('the organizer shows the screw size for either way to get screw holes', async ({
  page,
}) => {
  test.setTimeout(WASM_READY_TIMEOUT + 60_000);
  await openExample(page, 'cable-organizer');
  const screw = setting(page, 'screw_diameter');
  await expect(screw).toBeHidden();
  await expect(setting(page, 'slot_width')).toBeHidden();
  await choose(page, 'slot_style', 'square');
  await expect(setting(page, 'slot_width')).toBeVisible();
  await choose(page, 'mount_type', 'screw_holes');
  await expect(screw).toBeVisible();
  await choose(page, 'mount_type', 'desk');
  await expect(screw).toBeHidden();
});

test('the honeycomb shows the plate and the rounding when they are in use', async ({
  page,
}) => {
  test.setTimeout(WASM_READY_TIMEOUT + 60_000);
  await openExample(page, 'honeycomb-grid');
  await expect(setting(page, 'bottom_thickness')).toBeHidden();
  await expect(setting(page, 'hex_rounding')).toBeHidden();
  await choose(page, 'cell_shape', 'rounded_hex');
  await expect(setting(page, 'hex_rounding')).toBeVisible();
});
