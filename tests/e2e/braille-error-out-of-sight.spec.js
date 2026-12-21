/**
 * The braille panel's error box lives in the Customizer. With the drawer
 * closed on a phone, or the Customizer collapsed, the box is out of sight
 * and out of a screen reader's reach, so an error that lands there then is
 * also shown, once, as the app's error toast. With the box in sight it is
 * said by the box alone.
 *
 * @license GPL-3.0-or-later
 */
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
});

/**
 * The braille engine cannot start, so the first layout fails. The braille
 * worker is replaced by one that answers as the real one does then: Firefox
 * does not let a test's routes reach a worker's own requests, so a blocked
 * engine file would only fail in Chromium.
 */
async function withoutBrailleEngine(page) {
  await page.addInitScript(() => {
    const RealWorker = window.Worker;
    function BrailleEngineDown(url, options) {
      if (!String(url).includes('liblouis-worker')) {
        return new RealWorker(url, options);
      }
      const worker = {
        onmessage: null,
        onerror: null,
        terminate() {},
        postMessage({ id, type }) {
          setTimeout(() =>
            worker.onmessage?.({
              data: {
                id,
                type,
                result: {
                  success: false,
                  error: 'the braille engine did not start',
                },
              },
            })
          );
        },
      };
      return worker;
    }
    BrailleEngineDown.prototype = RealWorker.prototype;
    window.Worker = BrailleEngineDown;
  });
}

async function openSign(page) {
  await page.goto('/?example=braille-sign');
  await expect(page.locator('#braillePanel')).toBeAttached({
    timeout: 30000,
  });
  const notNow = page.locator('#saveProjectNotNow');
  await notNow.click({ timeout: 30000 });
  await expect(notNow).toBeHidden();
}

const boxError = (page) =>
  page.locator('#brailleErrors .braille-message-text');
const toast = (page) => page.locator('.error-toast');

/** The box's sentence, without its "Error: " label. */
async function boxSentence(page) {
  await expect(boxError(page)).toHaveCount(1, { timeout: 45000 });
  const text = await boxError(page).textContent();
  return text.replace(/^Error:\s*/, '');
}

test.describe('on a phone held upright', () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true });

  test('with the drawer closed, the error also shows as a toast', async ({
    page,
  }) => {
    await withoutBrailleEngine(page);
    await openSign(page);
    await expect(page.locator('#mobileDrawerToggle')).toHaveAttribute(
      'aria-expanded',
      'false'
    );
    const sentence = await boxSentence(page);
    expect(sentence).toContain('The braille engine did not start, so the text was not translated to braille.');
    await expect(toast(page)).toHaveCount(1, { timeout: 5000 });
    await expect(toast(page)).toBeVisible();
    await expect(toast(page)).toHaveAttribute('role', 'alert');
    await expect(toast(page).locator('.error-toast-message')).toHaveText(
      sentence
    );
  });

  test('with the drawer open, the box alone says it', async ({ page }) => {
    await openSign(page);
    const drawer = page.locator('#mobileDrawerToggle');
    await drawer.click();
    await expect(drawer).toHaveAttribute('aria-expanded', 'true');
    await page.locator('#brailleFieldEditor summary').click();
    await page.locator('#brailleFieldInput').fill('\u2813hello');
    await expect(boxError(page)).toHaveCount(1, { timeout: 20000 });
    await page.waitForTimeout(1000);
    await expect(toast(page)).toHaveCount(0);
  });
});

test.describe('in a desktop window', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test('with the Customizer open, the box alone says it', async ({ page }) => {
    await withoutBrailleEngine(page);
    await openSign(page);
    await expect(boxError(page)).toBeVisible({ timeout: 45000 });
    await page.waitForTimeout(1000);
    await expect(toast(page)).toHaveCount(0);
  });

  test('with the Customizer collapsed, a new error also shows as a toast', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('openscad-drawer-parameters-state', 'true');
    });
    await withoutBrailleEngine(page);
    await openSign(page);
    await expect(page.locator('#paramPanel')).toHaveClass(/collapsed/);
    await expect(toast(page)).toHaveCount(1, { timeout: 45000 });
    await expect(toast(page).locator('.error-toast-message')).toContainText(
      'The braille engine did not start, so the text was not translated to braille.'
    );
  });
});
