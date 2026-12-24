/**
 * What File > Export says and saves: downloaded files are named for the
 * project and the day.
 *
 * @license GPL-3.0-or-later
 */
import { test, expect } from '@playwright/test';
import {
  announcementMark,
  announcementsSince,
  recordAnnouncements,
} from './helpers/invariants.js';

test.describe.configure({ timeout: 180_000 });

async function openBox(page) {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
  await recordAnnouncements(page);
  await page.goto('/?example=simple-box');
  await expect(page.locator('.preview-state-indicator')).toHaveClass(
    /state-current/,
    { timeout: 120_000 }
  );
}

/** File > Export > the item with this label, by the menu, in Standard. */
async function exportAs(page, label) {
  const mode = page.locator('#uiModeToggle');
  if ((await mode.getAttribute('aria-checked')) !== 'true') await mode.click();
  await page.locator('#fileMenuBtn').click();
  await page
    .locator('#fileMenuItems button')
    .filter({ has: page.getByText('Export', { exact: true }) })
    .click();
  await page
    .locator('#fileMenuItems button')
    .filter({ has: page.getByText(label, { exact: true }) })
    .click();
}

// A place whose day is never UTC's day for most of the clock, so a name
// carrying UTC's day is caught wherever the test runs.
test.use({ timezoneId: new Date().getUTCHours() < 12 ? 'Pacific/Pago_Pago' : 'Pacific/Kiritimati' });

const today = (page) =>
  page.evaluate(() => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()));

test('downloads are named for the project and the day; the STL kinds apart', async ({
  page,
  browserName,
}) => {
  // Three exports in a row run past the download timeout on the Firefox and
  // WebKit CI lanes (green locally in both); the names are the same in every
  // browser, so Chromium's lane measures them.
  test.skip(
    !!process.env.CI && browserName !== 'chromium',
    'three exports in a row time out on the slow CI lanes'
  );
  await openBox(page);
  const day = await today(page);
  const names = [];
  for (const label of [
    'Export as STL (ascii)…',
    'Export as STL (binary)…',
    'Export as Image…',
  ]) {
    const download = page.waitForEvent('download', { timeout: 60_000 });
    await exportAs(page, label);
    names.push((await download).suggestedFilename());
  }
  expect(names).toEqual([
    `simple_box-${day}-ascii.stl`,
    `simple_box-${day}-binary.stl`,
    'simple_box-preview.png',
  ]);
});

test('Export Changed Settings names the project in its file and says the browser saves it', async ({
  page,
}) => {
  await openBox(page);
  await page.evaluate(() => {
    const g = document.querySelector(
      '.param-group[data-group-id="Dimensions"]'
    );
    if (g) g.open = true;
  });
  const field = page.locator('#param-width-spinbox');
  await field.fill('55');
  await field.press('Enter');
  await expect(page.locator('.preview-state-indicator')).toHaveClass(
    /state-current/,
    { timeout: 120_000 }
  );
  const mode = page.locator('#uiModeToggle');
  if ((await mode.getAttribute('aria-checked')) !== 'true') await mode.click();
  // The button is in the Customizer's Advanced section, folded by default.
  await page.evaluate(() => {
    for (
      let p = document.getElementById('exportChangedBtn');
      p;
      p = p.parentElement
    ) {
      if (p.tagName === 'DETAILS') p.open = true;
    }
  });
  const mark = await announcementMark(page);
  const download = page.waitForEvent('download', { timeout: 30_000 });
  await page.locator('#exportChangedBtn').click();
  const file = await download;
  const day = await today(page);
  const name = `simple_box-${day}-changed-settings.json`;
  expect(file.suggestedFilename()).toBe(name);
  // The page cannot see the file arrive: it says the browser saves it.
  await expect(page.locator('#previewStatusText')).toHaveText(
    'Ready: changed settings'
  );
  await expect
    .poll(async () => (await announcementsSince(page, mark)).map((a) => a.text))
    .toContain(
      `1 changed parameter is ready as ${name}; your browser saves it.`
    );
  const text = await new Promise((resolve, reject) => {
    file.createReadStream().then((s) => {
      let out = '';
      s.on('data', (c) => (out += c));
      s.on('end', () => resolve(out));
      s.on('error', reject);
    });
  });
  expect(JSON.parse(text).modelName).toBe('simple_box.scad');
});

test('while it generates, the Generate button says so in its name too', async ({
  page,
}) => {
  // The engine's work is held back four seconds, so the generating state
  // lasts long enough to be read.
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...rest) {
      if (message?.type === 'RENDER') {
        setTimeout(() => post.call(this, message, ...rest), 4_000);
        return undefined;
      }
      return post.call(this, message, ...rest);
    };
  });
  await openBox(page);
  const button = page.locator('#primaryActionBtn');
  await expect(button).toHaveAccessibleName(/^Generate STL file/);
  await button.click();
  await expect(button).toHaveText(/Generating STL/);
  await expect(button).toHaveAccessibleName(
    'Generating STL file from current parameters'
  );
  await expect(button).toHaveAttribute('data-action', 'download', {
    timeout: 120_000,
  });
  await expect(button).toHaveAccessibleName(/^Download generated STL file/);
});
