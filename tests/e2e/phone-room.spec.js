import { test, expect } from '@playwright/test';
import { fingerDrag } from './helpers/finger.js';

// Room on a phone: the code editor shows enough lines to work in, no menu
// lies under a button while the Camera column is open, the six views keep
// their size, and a model that opens stands wholly inside the picture.

const WASM_READY_TIMEOUT = process.env.CI ? 120_000 : 90_000;

test.use({ hasTouch: true, colorScheme: 'dark' });

async function openProject(page, size, { standard = false } = {}) {
  test.setTimeout(180_000);
  await page.setViewportSize(size);
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
  await page.goto('/?example=simple-box');
  await page
    .locator('.preview-state-indicator.state-current')
    .waitFor({ state: 'attached', timeout: WASM_READY_TIMEOUT });
  if (standard) {
    await page.locator('#uiModeToggle').click();
    await expect(page.locator('#helpMenuBtn')).toBeVisible();
  }
}

/** Whole lines of code on screen, nothing over them. */
function linesOfCode(page) {
  return page.evaluate(
    () =>
      [...document.querySelectorAll('.cm-line')].filter((line) => {
        const r = line.getBoundingClientRect();
        return [r.top + 1, r.bottom - 1].every((y) => {
          const at = document.elementFromPoint(r.left + 4, y);
          return y > 0 && y < innerHeight && at?.closest('.cm-line') === line;
        });
      }).length
  );
}

async function openCode(page, text) {
  await page.locator('#mobileDrawerToggle').click();
  await page.locator('#expertModeToggle').click();
  await expect(page.locator('.cm-content')).toBeVisible();
  if (text) {
    await page.locator('.cm-content').fill(text);
  }
}

const SHORT_FILE = Array.from({ length: 8 }, (_, i) => `a${i} = ${i};`).join(
  '\n'
);

test('a short file fills the code editor on an upright phone', async ({
  page,
}) => {
  await openProject(page, { width: 412, height: 915 }, { standard: true });
  await openCode(page, SHORT_FILE);
  await expect.poll(() => linesOfCode(page)).toBeGreaterThanOrEqual(8);
  const gap = await page.evaluate(() => {
    const code = document.querySelector('.cm-editor').getBoundingClientRect();
    const bar = document.querySelector('#actionsBar').getBoundingClientRect();
    return bar.top - code.bottom;
  });
  expect(Math.abs(gap)).toBeLessThanOrEqual(4);
  // The preview above it is the preview, with no panel's tint over it.
  await expect(page.locator('.customizer-glass').first()).toBeHidden();
  await expect(page.locator('#customizerWidthGrip')).toBeHidden();
});

test('a finger on its handle makes the code editor taller and shorter', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'a finger is driven through Chromium');
  await openProject(page, { width: 412, height: 915 }, { standard: true });
  await openCode(page);
  const height = () =>
    page
      .locator('#paramPanel')
      .evaluate((el) => el.getBoundingClientRect().height);
  const before = await height();
  const handle = await page
    .locator('.expert-mode-drag-handle .drag-handle-bar')
    .boundingBox();
  const from = { x: handle.x + handle.width / 2, y: handle.y + 2 };
  await fingerDrag(page, from, { x: 0, y: -120 });
  await expect.poll(height).toBeGreaterThan(before + 90);
  await fingerDrag(page, { x: from.x, y: from.y - 120 }, { x: 0, y: 180 });
  await expect.poll(height).toBeLessThan(before - 30);
});

test('sideways, the code editor stands beside the preview', async ({
  page,
}) => {
  await openProject(page, { width: 667, height: 375 }, { standard: true });
  await openCode(page);
  // Five whole lines in the code font of Windows, four in the taller one of
  // Linux.
  await expect.poll(() => linesOfCode(page)).toBeGreaterThanOrEqual(4);
  const apart = await page.evaluate(() => {
    const code = document.querySelector('#paramPanel').getBoundingClientRect();
    const picture = document
      .querySelector('#previewContainer')
      .getBoundingClientRect();
    return { left: picture.left - code.right, width: picture.width };
  });
  expect(apart.left).toBeGreaterThanOrEqual(0);
  expect(apart.width).toBeGreaterThanOrEqual(280);
});

test('sideways, no menu lies under a button while the Camera column is open', async ({
  page,
}) => {
  await openProject(page, { width: 844, height: 390 }, { standard: true });
  await page.locator('#cameraPanelToggle').click();
  await expect(page.locator('#cameraPanel')).not.toHaveClass(/collapsed/);
  const cut = await page.evaluate(() =>
    [...document.querySelectorAll('#toolbarMenuBar button')]
      .filter((b) => {
        const r = b.getBoundingClientRect();
        const at = document.elementFromPoint(
          r.left + r.width / 2,
          r.top + r.height / 2
        );
        return !b.contains(at) || b.scrollWidth > b.clientWidth;
      })
      .map((b) => b.textContent.trim())
  );
  expect(cut).toEqual([]);
});

test('sideways, the six views are 44 px squares in the short drawer', async ({
  page,
}) => {
  await openProject(page, { width: 667, height: 375 });
  await page.locator('#cameraDrawerToggle').click();
  const views = page.locator('#cameraDrawer .camera-view-btn');
  await expect(views).toHaveCount(6);
  for (let i = 0; i < 6; i++) {
    const box = await views.nth(i).boundingBox();
    expect(Math.round(box.width)).toBe(44);
    expect(Math.round(box.height)).toBe(44);
  }
});
