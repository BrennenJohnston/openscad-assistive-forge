import { test, expect } from '@playwright/test';

// A first visit on a slow connection: the page is there and its styles are
// not. The memory banner is hidden by those styles, and it is an alert, so
// until they came its placeholder, "High memory usage detected", was within
// a screen reader's reach with memory normal.

const LATE_MS = 2000;
const WORDS = /High memory usage detected/;

test('the memory banner is out of reach while the styles are late, and works once they are in', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
  let stylesIn = false;
  await page.route('**/assets/*.css', async (route) => {
    await new Promise((done) => setTimeout(done, LATE_MS));
    stylesIn = true;
    await route.continue();
  });

  const cdp = await page.context().newCDPSession(page);
  const loaded = page.goto('/');
  let looks = 0;
  let held = 0;
  while (!stylesIn) {
    // Between two documents there is no tree to read.
    const tree = await cdp
      .send('Accessibility.getFullAXTree')
      .catch(() => null);
    const names = (tree?.nodes ?? [])
      .filter((node) => !node.ignored)
      .map((node) => node.name?.value || '');
    // The page's own heading says the tree is this page's.
    if (names.some((name) => name.includes('OpenSCAD Assistive Forge'))) {
      looks += 1;
      if (names.some((name) => WORDS.test(name))) held += 1;
    }
    await page.waitForTimeout(40);
  }
  await loaded;
  expect(looks, 'the page was there to read before its styles').toBeGreaterThan(
    3
  );
  expect(held, `looks of ${looks} that held the banner`).toBe(0);

  await page.waitForSelector('body[data-wasm-ready="true"]', {
    state: 'attached',
    timeout: 120_000,
  });
  const banner = page.locator('#memoryBanner');
  await expect(banner).toBeHidden();
  await banner.evaluate((el) => {
    el.dataset.state = 'critical';
    el.dataset.visible = 'true';
  });
  await expect(banner).toBeVisible();
  await expect(page.locator('#memoryBannerSave')).toBeVisible();
});
