/**
 * A part of the map maker whose code file did not load, in a real browser:
 * each engine words that failure its own way, and the map maker says what
 * it stopped and the way back, never the browser's words with the file's
 * address.
 *
 * @license GPL-3.0-or-later
 */
import { test, expect } from '@playwright/test';
import {
  announcementsSince,
  recordAnnouncements,
} from './helpers/invariants.js';

const inWords = (stopped) =>
  `Part of the app did not load, so ${stopped}. Check your connection, then reload the page.`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
});

/** A place map with the code file named never arriving. */
async function openPlaceMapWithout(page, file) {
  await page.route(`**/tactile-map/${file}*`, (route) => route.abort());
  await page.goto('/?example=tactile-map&type=place');
  // On a phone the panel waits in the closed Customizer.
  await expect(page.locator('#tactileMapPanel')).toBeAttached({
    timeout: 30000,
  });
  const notNow = page.locator('#saveProjectNotNow');
  try {
    await notNow.waitFor({ state: 'visible', timeout: 5000 });
    await notNow.click();
  } catch {
    // Not every load raises the save prompt
  }
}

test('the map of the area says in its own place that it is not shown', async ({
  page,
}) => {
  await openPlaceMapWithout(page, 'review-map.js');
  await expect(page.locator('#mapReviewSurface .map-review-note')).toHaveText(
    inWords('the map of the area is not shown'),
    { timeout: 30000 }
  );
  await expect(page.locator('#mapReviewSurface')).toBeVisible();
});

test('the map of the area says it is not shown once the save prompt is closed', async ({
  page,
}) => {
  await recordAnnouncements(page);
  await page.route('**/tactile-map/review-map.js*', (route) => route.abort());
  await page.goto('/?example=tactile-map&type=place');
  const sentence = inWords('the map of the area is not shown');
  const said = async () =>
    (await announcementsSince(page, 0)).filter((a) => a.text.includes(sentence))
      .length;
  const notNow = page.locator('#saveProjectNotNow');
  await expect(notNow).toBeVisible({ timeout: 30000 });
  await expect(page.locator('#mapReviewSurface .map-review-note')).toHaveText(
    sentence,
    { timeout: 30000 }
  );
  // Said under the prompt, it would be cut off as the prompt takes the
  // focus.
  await page.waitForTimeout(1500);
  expect(await said()).toBe(0);
  await notNow.click();
  await expect.poll(said, { timeout: 10000 }).toBe(1);
});

// Held sideways the header steps aside for the map, which brings its own
// Customizer toggle; a map that did not load brings none, so the header stays.
for (const [width, height] of [
  [667, 375],
  [844, 390],
]) {
  test.describe(`held sideways, ${width} x ${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true });

    test('the Customizer still opens when the map of the area did not load', async ({
      page,
    }) => {
      await openPlaceMapWithout(page, 'review-map.js');
      await expect(
        page.locator('#mapReviewSurface .map-review-note')
      ).toHaveText(inWords('the map of the area is not shown'), {
        timeout: 30000,
      });
      const toggle =
        width < 768
          ? page.locator('#mobileDrawerToggle')
          : page.locator('#collapseParamPanelBtn');
      // A browser that reports no touch pointer (Playwright's Firefox)
      // starts with the column open; the case is the Customizer closed.
      if ((await toggle.getAttribute('aria-expanded')) === 'true') {
        await toggle.click();
      }
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('.app-header')).toBeVisible();
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator('#tactileMapSteps-heading')).toBeVisible();
    });
  });
}

test('a search says it did not run', async ({ page }) => {
  await openPlaceMapWithout(page, 'geocode.js');
  await page.locator('#tactileMapAddress').fill('Husky Union Building');
  await page.locator('#tactileMapSearch').click();
  // Under the field, where the person is.
  await expect(page.locator('#tactileMapAddressNote')).toHaveText(
    inWords('the search did not run'),
    { timeout: 15000 }
  );
});
