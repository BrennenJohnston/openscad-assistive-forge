/**
 * The braille tools say how high the dots rise, and what is allowed, beside
 * the two settings that make it up: before the model has to refuse.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const BASE = 'rounded_dot_base_height';
const DOME = 'rounded_dot_dome_height';

for (const tool of ['braille-charm', 'braille-sign', 'braille-wedge-card']) {
  test(`${tool}: the total stands under both height settings and follows them`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.addInitScript(() => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    });
    await page.goto(`/?example=${tool}`);
    await expect(page.locator('#braillePanel')).toBeAttached({
      timeout: 60_000,
    });
    await page.locator('#saveProjectNotNow').click({ timeout: 120_000 });
    await page.getByRole('button', { name: 'Expand all' }).click();

    const line = (name) =>
      page.locator(
        `.param-control[data-param-name="${name}"] .param-total-note`
      );
    for (const name of [BASE, DOME]) {
      await expect(line(name)).toHaveText(
        'The dots rise 0.68 mm. 0.635 to 0.9 mm is allowed.'
      );
    }

    const dome = page.locator(`#param-${DOME}-spinbox`);
    await dome.fill('0.8');
    await dome.press('Enter');
    const refused =
      'The dots rise 1.13 mm, too high. 0.635 to 0.9 mm is allowed.';
    for (const name of [BASE, DOME])
      await expect(line(name)).toHaveText(refused);
    await expect(dome).toHaveAccessibleDescription(
      /The dots rise 1\.13 mm, too high/
    );
    // The model keeps its own check.
    await expect(page.locator('.preview-state-indicator')).toHaveClass(
      /state-error/,
      {
        timeout: 120_000,
      }
    );

    const { violations } = await new AxeBuilder({ page })
      .include(`.param-control[data-param-name="${DOME}"]`)
      .analyze();
    expect(violations).toEqual([]);
  });
}
