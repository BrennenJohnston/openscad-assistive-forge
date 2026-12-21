/**
 * The update banner's Refresh and Dismiss are targets a person must hit to
 * keep their work: each is at least the touch target the layout asks for,
 * 44 px on a touch screen and the compact size with a mouse.
 *
 * @license GPL-3.0-or-later
 */
import { test, expect } from '@playwright/test';

async function bannerTargets(page) {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
  await page.goto('/');
  await page.locator('#updateBanner').evaluate((banner) => {
    banner.classList.remove('hidden');
  });
  const target = await page.evaluate(() =>
    parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        '--size-touch-target'
      )
    )
  );
  const sizes = {};
  for (const id of ['updateBannerRefresh', 'updateBannerDismiss']) {
    const box = await page.locator(`#${id}`).boundingBox();
    sizes[id] = { width: box.width, height: box.height };
  }
  return { target, sizes };
}

function expectAtLeast({ target, sizes }, floor) {
  expect(target).toBeGreaterThanOrEqual(floor);
  for (const [id, size] of Object.entries(sizes)) {
    expect(size.height, `${id} height`).toBeGreaterThanOrEqual(target);
    expect(size.width, `${id} width`).toBeGreaterThanOrEqual(target);
  }
}

test.describe('with a mouse, 1280 x 720', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test('Refresh and Dismiss are at least the touch target', async ({
    page,
  }) => {
    expectAtLeast(await bannerTargets(page), 36);
  });
});

test.describe('on a touch phone, 412 x 915', () => {
  // No isMobile: Firefox rejects it when the browser context is created.
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true });

  test('Refresh and Dismiss are at least 44 px', async ({ page }) => {
    expectAtLeast(await bannerTargets(page), 44);
  });
});
