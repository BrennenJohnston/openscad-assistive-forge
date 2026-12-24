/**
 * The Tactile Map Designer fills in some of the model's settings by itself.
 * They are not in the Customizer while its panel is there: a value typed
 * there was written over, or stopped the model.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test';

const WRITTEN = [
  'margin_mm',
  'title_band_mm',
  'raised_words',
  'number_wedges',
  'lead_lines',
];
const OWN = ['map_width_mm', 'title_text', 'wedge_foot_mm', 'lead_top_mm'];

test('settings the map panel writes are out of the Customizer, its search and its jump list', async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
  await page.goto('/?example=tactile-map');
  await page.locator('#saveProjectNotNow').click({ timeout: 120_000 });
  await page.getByRole('button', { name: 'Expand all' }).click();

  const control = (name) =>
    page.locator(`.param-control[data-param-name="${name}"]`);
  for (const name of OWN) await expect(control(name)).toBeVisible();
  for (const name of WRITTEN) await expect(control(name)).toBeHidden();
  await expect(
    page.locator('.param-group[data-group-id="Sheet"]')
  ).toBeHidden();
  await expect(
    page.locator('#paramJumpSelect option[value="Sheet"]')
  ).toBeDisabled();

  const search = page.getByRole('searchbox', {
    name: /^Search the Customizer/,
  });
  await search.fill('margin mm');
  await expect(control('margin_mm')).toBeHidden();
  await search.fill('');

  // Without its panel the model's own settings are all there is.
  await page.evaluate(() =>
    document.documentElement.setAttribute('data-ui-variant', 'mono')
  );
  for (const name of WRITTEN) await expect(control(name)).toBeVisible();
});
