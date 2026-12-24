import { test, expect } from '@playwright/test';

const WASM_READY_TIMEOUT = process.env.CI ? 120_000 : 90_000;

test('the storage line follows what the browser holds', async ({ page }) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    // The engine's files arrive with the engine, as on a first visit.
    window.__heldMb = () =>
      document.body?.hasAttribute('data-wasm-ready') ? 12 : 0.05;
    navigator.storage.estimate = async () => ({
      usage: window.__heldMb() * 1024 * 1024,
      quota: 1024 ** 3,
    });
  });
  await page.goto('/');
  const line = page.locator('#storage-used');
  await expect(line).toHaveText(/^0\.05 MB used/);
  await page
    .locator('body[data-wasm-ready="true"]')
    .waitFor({ state: 'attached', timeout: WASM_READY_TIMEOUT });
  await expect(line).toHaveText('12 MB used', { timeout: 15_000 });

  // The dialog under the line names the same amount.
  await page.evaluate(() => {
    window.__heldMb = () => 14;
  });
  await page.locator('#clearStorageBtn').click();
  await expect(line).toHaveText('14 MB used');
});
