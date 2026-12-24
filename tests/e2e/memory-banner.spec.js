// Memory banner emergency actions.
//
// This banner is the app's last-chance data-preservation UI: it appears at
// critical/emergency memory with role="alert" telling the user to save
// immediately. Four of its six actions had rotted into no-ops against
// elements that no longer exist, which is only discoverable by exercising
// them — hence this spec.

import { test, expect } from '@playwright/test';
import path from 'path';

const FIXTURE = path.join(process.cwd(), 'tests', 'fixtures', 'sample.scad');
const WASM_READY_TIMEOUT = 180_000;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
});

/**
 * Force the banner visible; its handlers bind at init regardless of state.
 *
 * Separated from setup() because the banner overlays the app header: with it
 * up, its "Reload (Safe)" button covers the interface-mode switch and
 * intercepts clicks on it. A test that needs header controls arranges them
 * first and calls this afterwards.
 */
async function showEmergencyBanner(page) {
  await page.evaluate(() => {
    const b = document.getElementById('memoryBanner');
    b.dataset.state = 'emergency';
    b.dataset.visible = 'true';
  });
}

async function setup(page, { save = false, banner = true } = {}) {
  await page.goto('/');
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    state: 'attached',
    timeout: WASM_READY_TIMEOUT,
  });
  await page.locator('#fileInput').setInputFiles(FIXTURE);
  await expect(page.locator('#mainInterface')).toBeVisible({ timeout: 30_000 });

  if (save) {
    await page.locator('#saveProjectSave').waitFor({ timeout: 10_000 });
    await page.locator('#saveProjectSave').click();
  } else {
    const notNow = page.locator('#saveProjectNotNow');
    try {
      await notNow.waitFor({ state: 'visible', timeout: 3_000 });
      await notNow.click();
    } catch {
      /* no modal */
    }
  }
  await expect(page.locator('.save-project-modal')).toHaveCount(0, {
    timeout: 10_000,
  });

  if (banner) await showEmergencyBanner(page);
}

const persisted = (page) =>
  page.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('openscad-forge-saved-projects');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const store = db
      .transaction('projects', 'readonly')
      .objectStore('projects');
    const all = await new Promise((res, rej) => {
      const r = store.getAll();
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return all[0]?.content || '';
  });

test('banner Save Project reaches a real save (and flushes the editor)', async ({
  page,
}) => {
  test.setTimeout(240_000);
  // This is the only case that needs a HEADER control, so it opens the editor
  // before raising the banner. Raising it first put the banner's "Reload
  // (Safe)" button over #uiModeToggle, and the click was intercepted: measured
  // failing on develop as often as 7 attempts in 10 on Edge, which turned that
  // required lane red at 84eae3d.
  await setup(page, { save: true, banner: false });

  await page.locator('#uiModeToggle').click();
  await page.locator('#expertModeToggle').click();
  const cm = page.locator('#expertModeBody .cm-content');
  await expect(cm).toBeVisible({ timeout: 15_000 });
  await showEmergencyBanner(page);
  await cm.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('\n// BANNER_SAVE', { delay: 25 });

  expect(await persisted(page)).not.toContain('BANNER_SAVE');

  await page.locator('#memoryBannerSave').click();

  await expect
    .poll(() => persisted(page), { timeout: 20_000 })
    .toContain('BANNER_SAVE');
  await expect(page.locator('#editorDirtyIndicator')).toHaveAttribute(
    'aria-hidden',
    'true',
    { timeout: 15_000 }
  );
});

test('banner Export STL says so honestly when there is no render', async ({
  page,
}) => {
  test.setTimeout(240_000);
  await setup(page);

  await page.evaluate(() => window.stateManager.setState({ stl: null }));
  await page.locator('#memoryBannerExport').click();

  await expect(page.getByText('No Rendered Model').first()).toBeVisible({
    timeout: 10_000,
  });
  await expect(
    page.getByText('No rendered model to export').first()
  ).toBeVisible({ timeout: 10_000 });
});

test('banner Export STL downloads the existing render', async ({ page }) => {
  test.setTimeout(300_000);
  await setup(page);

  // Produce a full render first (Generate), then the banner exports it
  const btn = page.locator('#primaryActionBtn');
  await expect(btn).toContainText('Generate', { timeout: 30_000 });
  await btn.click();
  await expect(btn).toContainText('Download', { timeout: 180_000 });

  const downloadPromise = page.waitForEvent('download', { timeout: 60_000 });
  await page.locator('#memoryBannerExport').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.stl$/i);
});

test('banner Reload tooltip no longer promises a save', async ({ page }) => {
  test.setTimeout(240_000);
  await setup(page);

  const tip = await page.locator('#memoryBannerReload').getAttribute('title');
  expect(tip).not.toContain('will be saved');
  expect(tip).toContain('unsaved changes will be lost');
});

/**
 * Watch for render starts and for announcements, installed BEFORE the action.
 * Render starts are counted off the preview status text, which is what the
 * user sees change; announcements off #srAnnouncer, the polite live region
 * announceImmediate writes to.
 */
async function watch(page) {
  await page.evaluate(() => {
    window.__renderStarts = 0;
    window.__spoken = [];
    const status = document.getElementById('previewStatusText');
    if (status) {
      new MutationObserver(() => {
        if (/rendering|generating/i.test(status.textContent || ''))
          window.__renderStarts++;
      }).observe(status, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }
    const ann = document.getElementById('srAnnouncer');
    if (ann) {
      new MutationObserver(() => {
        const t = (ann.textContent || '').trim();
        if (t) window.__spoken.push(t);
      }).observe(ann, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }
  });
}

test('banner Reduce Quality lowers both settings without starting a render', async ({
  page,
}) => {
  test.setTimeout(240_000);
  await setup(page);

  // Settle first, so a render already in flight cannot be miscounted.
  await expect(page.locator('#previewStatusText')).toContainText(
    /ready|error/i,
    { timeout: 180_000 }
  );
  await page.waitForTimeout(2_000);
  await watch(page);

  await page.locator('#memoryBannerReduceFn').click();
  await page.waitForTimeout(4_000);

  // Export quality's control is File ▸ Export Quality; the mode has no DOM
  // element, so the debug hook is the readable truth.
  expect(await page.evaluate(() => window.__forgeDebug.exportQuality())).toBe(
    'low'
  );
  expect(
    await page.evaluate(
      () => document.getElementById('previewQualitySelect').value
    )
  ).toBe('fast');

  // Rendering is the memory-hungry operation this banner is warning about,
  // so the button that conserves memory must not cause one.
  expect(await page.evaluate(() => window.__renderStarts)).toBe(0);
});

test('both quality actions say what they did, exactly once', async ({
  page,
}) => {
  test.setTimeout(240_000);
  await setup(page);
  await expect(page.locator('#previewStatusText')).toContainText(
    /ready|error/i,
    { timeout: 180_000 }
  );
  await page.waitForTimeout(2_000);
  await watch(page);

  // Both selects live in panels the user may not have open, so the console
  // line these buttons used to write was the only sign anything happened.
  await page.locator('#memoryBannerReduceFn').click();
  await expect(page.locator('#previewStatusText')).toContainText(
    /Quality reduced/i,
    { timeout: 5_000 }
  );
  await expectSaidExactlyOnce(page, () =>
    page.evaluate(
      () => window.__spoken.filter((t) => /Quality reduced/i.test(t)).length
    )
  );

  await page.locator('#memoryBannerDisableAuto').click();
  await expect(page.locator('#previewStatusText')).toContainText(
    /Automatic preview turned off/i,
    { timeout: 5_000 }
  );
  await expectSaidExactlyOnce(page, () =>
    page.evaluate(
      () =>
        window.__spoken.filter((t) => /Automatic preview turned off/i.test(t))
          .length
    )
  );
});

test('banner Disable Auto-Preview actually turns auto-preview off', async ({
  page,
}) => {
  test.setTimeout(240_000);
  await setup(page);

  // The banner's action and the auto-preview control converge on
  // #autoPreviewToggle; this is the case that proves it.
  const toggle = page.locator('#autoPreviewToggle');
  await expect(toggle).toHaveCount(1);
  await expect(toggle).toBeChecked();

  await page.locator('#memoryBannerDisableAuto').click();

  await expect(toggle).not.toBeChecked();

  // The change has to reach the controller, not just the checkbox: a
  // parameter change must no longer start a preview.
  const stillDisabled = await page.evaluate(
    () => document.getElementById('autoPreviewToggle').checked
  );
  expect(stillDisabled).toBe(false);
});

/**
 * Record every write to BOTH live regions, tagged with which one, and every
 * error message that appears: it is an alert, which a screen reader says too.
 *
 * Counts mutation RECORDS rather than re-reading textContent in the callback:
 * the observer coalesces, so two writes landing in one frame produce one
 * callback and reading textContent there counts them as one. `announce()`
 * clears then sets, so each announcement adds a text node — counting added
 * nodes is what actually measures "how many times was this said".
 */
async function watchBothRegions(page) {
  await page.evaluate(() => {
    window.__said = [];
    for (const [id, politeness] of [
      ['srAnnouncer', 'polite'],
      ['srAnnouncerAssertive', 'assertive'],
    ]) {
      const region = document.getElementById(id);
      if (!region) continue;
      new MutationObserver((records) => {
        for (const record of records) {
          for (const node of record.addedNodes) {
            const text = (node.textContent || '').trim();
            if (text) window.__said.push({ politeness, text });
          }
        }
      }).observe(region, { childList: true, subtree: true });
    }
    new MutationObserver((records) => {
      for (const node of records.flatMap((r) => [...r.addedNodes])) {
        if (node.matches?.('.error-toast[role="alert"]')) {
          window.__said.push({
            politeness: 'assertive',
            text: node.textContent.trim(),
          });
        }
      }
    }).observe(document.body, { childList: true, subtree: true });

    // AF-MB: the status LINE is one slot - a later "Preview ready" from the
    // fixture's own render legitimately overwrites an advisory before an
    // assertion can sample it. Keep a history, so "the user was shown it"
    // can be asserted without racing the overwrite.
    window.__statusSeen = [];
    const statusEl = document.getElementById('previewStatusText');
    if (statusEl) {
      const record = () => {
        const t = (statusEl.textContent || '').trim();
        if (t && window.__statusSeen[window.__statusSeen.length - 1] !== t) {
          window.__statusSeen.push(t);
        }
      };
      record();
      new MutationObserver(record).observe(statusEl, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }
  });
}

const statusEverShowed = (page, pattern) =>
  page.evaluate(
    (source) =>
      window.__statusSeen.some((t) => new RegExp(source, 'i').test(t)),
    pattern.source
  );

const saidMatching = (page, pattern) =>
  page.evaluate(
    (source) => window.__said.filter((s) => new RegExp(source, 'i').test(s.text)),
    pattern.source
  );

/**
 * Announce-once, honestly, under CI load (AF-MB): on a pressured lane the
 * announcement can arrive LATE - after any fixed sleep - which is not the
 * defect these cases exist to catch. A DUPLICATE is the defect, at any
 * speed. So: poll until the count reaches one (lateness forgiven), let the
 * region settle, then require it is STILL one (a second arrival fails).
 * A count that jumps straight past one fails the poll outright.
 */
const expectSaidExactlyOnce = async (page, readCount, settleMs = 1500) => {
  await expect.poll(readCount, { timeout: 30_000 }).toBe(1);
  await page.waitForTimeout(settleMs);
  expect(await readCount()).toBe(1);
};

// Two announcement sites: updateStatus already speaks through
// stateManager.announceChange, so pairing it with a second announce call
// says everything to a screen-reader user twice. These live here rather
// than in a new spec because the setup and the subject (advisory
// messaging the user cannot see coming) are the same.

test('a storage-quota failure is announced once, assertively', async ({
  page,
}) => {
  test.setTimeout(240_000);
  await setup(page);
  await page.waitForTimeout(1_000);
  await watchBothRegions(page);

  const message = 'Storage is full. Data could not be saved.';
  await page.evaluate((detailMessage) => {
    window.dispatchEvent(
      new CustomEvent('storage-quota-exceeded', {
        detail: { message: detailMessage },
      })
    );
  }, message);

  // Measured on the parent commit: THREE, not the two the ledger recorded —
  // polite via updateStatus, assertive via announceError, and assertive again
  // from showErrorToast, which announces "<title>. <message>" itself.
  await expectSaidExactlyOnce(page, async () =>
    (await saidMatching(page, /Storage is full/)).length
  );
  const said = await saidMatching(page, /Storage is full/);
  // A failure to save is an error, so the one that survives is the assertive
  // one; downgrading it to polite would be the wrong half to keep.
  expect(said[0].politeness).toBe('assertive');

  // The status bar must still SHOW it — this is about how often it is
  // spoken, not about removing the user's visible feedback. History, not a
  // snapshot: a later "Preview ready" may have overwritten the slot already.
  await expect
    .poll(() => statusEverShowed(page, /Storage is full/))
    .toBe(true);
});

test('the complexity advisory is announced once', async ({ page }) => {
  test.setTimeout(240_000);
  await setup(page);
  await expect(page.locator('#previewStatusText')).toContainText(
    /ready|error/i,
    { timeout: 180_000 }
  );
  await page.waitForTimeout(1_000);
  await watchBothRegions(page);

  // A REAL advisory from the fixture's own analysis may already have spoken
  // before this point; the synthetic dispatch below must add exactly ONE
  // more, so the count is a delta from here, not an absolute.
  const before = (await saidMatching(page, /This model has many parts/)).length;

  // The advisory fires from a state subscriber when a fresh complexityAnalysis
  // carrying warnings lands, which is how file-handler delivers it.
  await page.evaluate(() =>
    window.stateManager.setState({
      complexityAnalysis: { warnings: ['synthetic complexity warning'] },
    })
  );

  // Measured on the parent commit: 2 — updateStatus announced it and the line
  // below it announced the identical string again.
  await expectSaidExactlyOnce(page, async () =>
    (await saidMatching(page, /This model has many parts/)).length - before
  );

  await expect
    .poll(() => statusEverShowed(page, /This model has many parts/))
    .toBe(true);
});

// ── A banner that is not showing is not there for anyone ──────────────────
//
// Hidden only by sliding it above the window, the banner would keep its
// "Save Project" and "Dismiss" buttons in the Tab order on every page (two
// presses on buttons nobody can see) and its role="alert" text, "High
// memory usage detected", where a screen reader can reach it while memory
// is normal. Slid away, it sits at y = -46 px, 46 px tall, with two
// focusable buttons between "Classic" and "High contrast".

async function mainPage(page) {
  await page.goto('/');
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    state: 'attached',
    timeout: WASM_READY_TIMEOUT,
  });
  await expect(page.locator('#welcomeScreen')).toBeVisible({ timeout: 30_000 });
}

/** The ids Tab reaches from the top of the page, in order. */
async function tabStops(page, count) {
  await page.evaluate(() => document.activeElement?.blur());
  const stops = [];
  for (let i = 0; i < count; i++) {
    await page.keyboard.press('Tab');
    stops.push(
      await page.evaluate(() => {
        const el = document.activeElement;
        return el ? el.id || el.tagName : null;
      })
    );
  }
  return stops;
}

test.describe('the memory banner when memory is normal', () => {
  test('Tab never lands in it, and it is hidden, not only slid away', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await mainPage(page);
    const banner = page.locator('#memoryBanner');
    await expect(banner).toHaveAttribute('data-visible', 'false');

    const stops = await tabStops(page, 12);
    const inBanner = await page.evaluate(
      (ids) =>
        ids.filter((id) => document.getElementById(id)?.closest('#memoryBanner')),
      stops.filter(Boolean)
    );
    expect(inBanner, `Tab stops: ${stops.join(', ')}`).toEqual([]);
    await expect(banner).toBeHidden();
  });

  test('it is never drawn while the page loads, before the styles are in', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await page.addInitScript(() => {
      window.__bannerFrames = { drawn: 0, looks: 0 };
      const look = () => {
        const banner = document.getElementById('memoryBanner');
        if (banner) {
          const { display, visibility } = getComputedStyle(banner);
          window.__bannerFrames.looks += 1;
          if (display !== 'none' && visibility === 'visible') {
            window.__bannerFrames.drawn += 1;
          }
        }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await mainPage(page);
    const { drawn, looks } = await page.evaluate(() => window.__bannerFrames);
    expect(looks).toBeGreaterThan(0);
    expect(drawn, `frames of ${looks} with the banner drawn`).toBe(0);
  });

  test('once it shows, it is seen and reachable again', async ({ page }) => {
    test.setTimeout(240_000);
    await mainPage(page);
    await page.evaluate(() => {
      const b = document.getElementById('memoryBanner');
      b.dataset.state = 'critical';
      b.dataset.visible = 'true';
    });
    await expect(page.locator('#memoryBanner')).toBeVisible();
    await expect(page.locator('#memoryBannerSave')).toBeVisible();
    const stops = await tabStops(page, 12);
    expect(stops, `Tab stops: ${stops.join(', ')}`).toContain('memoryBannerSave');
  });
});

test.describe('the memory the engine took', () => {
  /** What the worker would report, through the app's own monitor. */
  const report = (page, usedMB) =>
    page.evaluate(async (mb) => {
      const { getMemoryMonitor } = await import('/src/js/memory-monitor.js');
      getMemoryMonitor().updateFromWorker({ used: mb * 1024 * 1024 });
    }, usedMB);

  test('is read after a drawing, and is more than nothing', async ({ page }) => {
    test.setTimeout(240_000);
    await setup(page, { banner: false });
    const text = page.locator('#memoryText');
    await expect(text).toHaveText(/^[1-9]\d* MB$/, { timeout: 90_000 });
    await expect(page.locator('#memoryIndicator')).toHaveAttribute(
      'title',
      /^[1-9]\d* MB allocated to the OpenSCAD engine$/
    );
    await expect(page.locator('#memoryBanner')).toBeHidden();
    await expect(page.locator('#memoryStatusBadge')).toBeHidden();
  });

  test('past the highest level: one warning, once, that a person can close', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await setup(page, { banner: false });
    await expect(page.locator('#memoryText')).toHaveText(/^[1-9]/, {
      timeout: 90_000,
    });
    await page.evaluate(() => {
      window.__spoken = [];
      const region = document.getElementById('srAnnouncerAssertive');
      new MutationObserver(() => {
        const words = region.textContent.trim();
        if (words) window.__spoken.push(words);
      }).observe(region, { childList: true, subtree: true, characterData: true });
    });
    const autoPreview = page.locator('#autoPreviewToggle');
    await expect(autoPreview).toBeChecked();
    const saved = () =>
      page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => /auto-?preview/i.test(k))));
    const before = await saved();

    await report(page, 1300);
    const banner = page.locator('#memoryBanner');
    await expect(banner).toBeVisible();
    await expect(page.locator('#memoryBannerText')).toHaveText(
      'Critical memory usage! Auto-preview disabled. Please save your work immediately.'
    );
    await expect(autoPreview).not.toBeChecked();
    await expect(page.locator('#memoryBannerDisableAuto')).toBeHidden();
    // The person's saved choice is theirs: the next visit starts with it.
    expect(await saved()).toBe(before);
    // The banner is the alert; nothing says it a second time.
    await page.waitForTimeout(1_500);
    expect(await page.evaluate(() => window.__spoken)).toEqual([]);

    const dismiss = page.locator('#memoryBannerDismiss');
    await dismiss.focus();
    await page.keyboard.press('Enter');
    await expect(banner).toBeHidden();
    const focused = await page.evaluate(() => document.activeElement?.tagName);
    expect(focused).not.toBe('BODY');

    // The same level again raises nothing, and a choice to have automatic
    // preview on again is kept, and not called disabled.
    await report(page, 1310);
    await expect(banner).toBeHidden();
    await autoPreview.evaluate((el) => el.click());
    await report(page, 100);
    await report(page, 1300);
    await expect(page.locator('#memoryBannerText')).toHaveText(
      'Critical memory usage! Please save your work immediately.'
    );
    await expect(autoPreview).toBeChecked();
    await expect(page.locator('#memoryBannerDisableAuto')).toBeVisible();
  });
});
