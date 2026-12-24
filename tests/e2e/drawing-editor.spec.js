/**
 * The drawing editor, where the preview lives, walked on the charm host:
 * the Drawing / Charm switch, the toolbar, the keyboard walk, the two
 * previews, the too-thin check, crop, the shapes left out, the dot inside
 * the figure.
 *
 * Loading a tile is the whole cost of a case on CI, and the two-shard lanes
 * were a third of a minute from their ceiling before this file existed
 * (tests/unit/e2e-shard.test.js says the number), so walks share a page where
 * they can: sharing changes nothing about what each step proves.
 *
 * @license GPL-3.0-or-later
 */

import { previewSettled } from './helpers/preview-settled.js';
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { goToStep } from './helpers/map-steps.js';
import AxeBuilder from '@axe-core/playwright';
import { PNG } from 'pngjs';
import path from 'node:path';
import {
  recordAnnouncements,
  announcementMark,
  announcementsSince,
} from './helpers/invariants.js';

// Every press in this file waits for the CI runner's page. A press lands at
// once and then waits for the page to acknowledge it, and on a slow CI
// runner the page can be held for tens of seconds by work a person also
// waits for: the emit after Apply, and the close of the editor, which
// marks the charm preview stale and brings its canvas back (Apply has
// acknowledged after 23 s and 64 s in traces; locally the same presses
// acknowledge in 10 to 80 ms). Nothing in this file asserts a press's
// speed (the reopen's own timing assertion is Apply ready within three
// seconds), so the presses get the runner's time rather than the config's
// ten seconds.
test.use({ actionTimeout: 120000 });

const surface = (page) => page.locator('#drawingEditorSurface');

// A row's role is three buttons, or, where the design has layers (the
// charm), one menu: Layer 1 to 3 (On at that layer), Cut out and Off.
// These match the chosen role either way.
const ON =
  ':is(input[type=radio][value="foreground"], option[value^="layer-"]):checked';
const OFF =
  ':is(input[type=radio][value="ignore"], option[value="ignore"]):checked';
const CUT =
  ':is(input[type=radio][value="hole"], option[value="hole"]):checked';

/** Give a row a role the way a person does: its menu, or its button. */
async function setRole(row, role) {
  const menu = row.locator('.svg-prep-choice-select');
  if (await menu.count()) {
    await menu.selectOption(role === 'foreground' ? 'layer-1' : role);
    return;
  }
  await row
    .locator(`input[type=radio][value="${role}"]`)
    .check({ force: true });
}
const canvas = (page) => page.locator('#previewContainer canvas').first();

/** Wait until no region that speaks has been written for a while. */
async function quiet(page, ms = 3000) {
  await expect
    .poll(
      () =>
        page.evaluate((gap) => {
          const writes = window.__announcements || [];
          const last = writes.length ? writes[writes.length - 1].t : 0;
          return performance.now() - last > gap;
        }, ms),
      { timeout: 120000, intervals: [500] }
    )
    .toBe(true);
}

/**
 * Every write of one sentence to a region that speaks, since a mark. Read
 * after the app's announcer would have written its copy (it holds a sentence
 * 350 ms first), so a second voice has had its chance to show up.
 */
async function writesOf(page, mark, sentence) {
  await page.waitForTimeout(1500);
  const writes = await announcementsSince(page, mark);
  return writes.filter((w) =>
    sentence instanceof RegExp ? sentence.test(w.text) : w.text === sentence
  );
}

/**
 * The Drawing / Charm switch, and draft quality while editing.
 *
 * The switch belongs to the charm, so it is walked on the charm host.
 */
test.describe('the Drawing / Charm switch', () => {
  const NESTED = path.join(
    process.cwd(),
    'tests',
    'fixtures',
    'svg-edit',
    'nested-squares.svg'
  );

  async function openCharmEditor(page) {
    await page.addInitScript(() => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    });
    await page.goto('/');
    await page.waitForSelector('body[data-wasm-ready="true"]', {
      timeout: 240000,
    });
    await page.selectOption('#charmVariantSelect', 'q-charm');
    await page.click('#openCharmMakerBtn');
    await page.waitForFunction(
      () =>
        Object.keys(window.stateManager?.getState()?.parameters || {}).length >
        0,
      null,
      { timeout: 120000 }
    );
    for (let i = 0; i < 2; i++) {
      const notNow = page.getByRole('button', { name: 'Not now', exact: true });
      if (await notNow.isVisible().catch(() => false)) {
        await notNow.click();
        await page.waitForTimeout(300);
      }
    }
    await page.setInputFiles('#param-design_file', NESTED);
    await page.evaluate(() => {
      let d = document.querySelector('#param-design_file')?.closest('details');
      while (d) {
        d.open = true;
        d = d.parentElement?.closest('details');
      }
    });
    const door = page
      .locator('.svg-prep-status')
      .getByRole('button', { name: 'Open the drawing editor' })
      .first();
    await door.waitFor({ state: 'visible', timeout: 60000 });
    await door.click({ timeout: 30000 });
    await expect(page.locator('.svg-prep-result-pane svg').first()).toBeVisible(
      { timeout: 90000 }
    );
  }

  const charm = (page) => page.getByRole('radio', { name: 'Model' });
  const drawing = (page) => page.getByRole('radio', { name: 'Drawing' });

  test('it is a real radio group, and the drawing is what it opens on', async ({
    page,
  }) => {
    test.setTimeout(300000);
    await openCharmEditor(page);

    // Two named choices where only one can be true: the markup says so, so
    // nothing has to say it again in ARIA.
    await expect(page.locator('.drawing-editor-view-switch')).toBeVisible();
    await expect(drawing(page)).toBeChecked();
    await expect(charm(page)).not.toBeChecked();

    // Both are real targets, not labels standing in front of a clipped input.
    for (const radio of [drawing(page), charm(page)]) {
      const box = await radio.boundingBox();
      expect(box.width, 'radio width').toBeGreaterThanOrEqual(44);
      expect(box.height, 'radio height').toBeGreaterThanOrEqual(44);
    }
  });

  test('Charm shows the model behind the editor, and Drawing puts it back', async ({
    page,
  }) => {
    test.setTimeout(300000);
    await recordAnnouncements(page);
    await openCharmEditor(page);

    // The drawing is what is on screen, and the canvas behind is out of sight.
    await expect(
      page.locator('.svg-prep-result-pane svg').first()
    ).toBeVisible();
    await expect(canvas(page)).toBeHidden();

    let mark = await announcementMark(page);
    await charm(page).click();
    // The canvas comes back WITHOUT the editor giving up the area: the toolbar
    // is still there and so is the way back.
    await expect(canvas(page)).toBeVisible();
    await expect(page.locator('.drawing-editor-toolbar')).toBeVisible();
    await expect(charm(page)).toBeChecked();
    // The drawing is not merely covered: it is out of the accessibility tree
    // too, because a picture nobody can see must not still be read out.
    await expect(
      page.locator('.svg-prep-result-pane svg').first()
    ).toBeHidden();
    await expect(page.locator('.drawing-editor-status')).toHaveText(
      'Showing the model.'
    );
    // One press, one sentence: the status line says it and nothing again.
    let said = await writesOf(page, mark, 'Showing the model.');
    expect(said, JSON.stringify(said)).toHaveLength(1);

    mark = await announcementMark(page);
    await drawing(page).click();
    await expect(canvas(page)).toBeHidden();
    await expect(
      page.locator('.svg-prep-result-pane svg').first()
    ).toBeVisible();
    await expect(page.locator('.drawing-editor-status')).toHaveText(
      'Showing the drawing.'
    );
    said = await writesOf(page, mark, 'Showing the drawing.');
    expect(said, JSON.stringify(said)).toHaveLength(1);
  });

  test("the drawer gets out of the charm's way, and comes back as it was", async ({
    page,
  }) => {
    test.setTimeout(300000);
    await openCharmEditor(page);

    // At 1280 the drawer covers 310 px of the canvas and the charm
    // is 515 px wide, so leaving it open hides 206 px of the thing the switch
    // exists to show.
    const panel = page.locator('.drawing-editor-panel');
    await expect(panel).toBeVisible();

    await charm(page).click();
    await expect(panel).toBeHidden();

    // Closing it was the switch's doing, so the switch gives it back.
    await drawing(page).click();
    await expect(panel).toBeVisible();
  });

  test('the charm is framed in the window it is seen through', async ({
    page,
  }) => {
    // The editor is laid OVER this canvas and covers a great deal of it.
    // Measured with the charm view open, visible area against canvas area:
    // 66 per cent at 1280, 57 at 900, 39 at 412 - and the shapes differ as
    // much as the sizes, because at 900 the canvas is 476 by 761 while the
    // window left over is 460 by 445. Framed for the canvas, the charm is
    // drawn to fill a tall box and the near-square window shows a band across
    // its middle: a slab, not a charm.
    test.setTimeout(300000);
    await openCharmEditor(page);
    await charm(page).click();
    await expect(canvas(page)).toBeVisible();

    const readBoxes = () =>
      page.evaluate(() => {
        const r = (el) => {
          const b = el.getBoundingClientRect();
          return [
            Math.round(b.left),
            Math.round(b.top),
            Math.round(b.width),
            Math.round(b.height),
          ];
        };
        return {
          canvas: r(document.querySelector('#previewContainer canvas')),
          stage: r(document.querySelector('.drawing-editor-stage')),
          container: r(document.getElementById('previewContainer')),
        };
      });
    // The canvas sits on the window, not on the whole area behind the editor.
    // The canvas is re-framed to the stage a beat after it becomes visible,
    // and a sample taken in that beat can read the previous layout's box, so
    // this waits for the two boxes to agree instead of reading them once.
    await expect
      .poll(
        async () => {
          const b = await readBoxes();
          return Math.max(
            ...[0, 1, 2, 3].map((i) => Math.abs(b.canvas[i] - b.stage[i]))
          );
        },
        { timeout: 15000, message: 'the canvas never settled on the stage' }
      )
      .toBeLessThanOrEqual(2);
    const boxes = await readBoxes();
    // And it is really a different box from the one it would otherwise have.
    expect(boxes.stage[3]).toBeLessThan(boxes.container[3] - 50);

    // Leaving the charm view gives the whole area back. Read from the INLINE
    // size, not from the box: the canvas is display:none again in the drawing
    // view, so its box is 0 by 0 and says nothing. And 'no inline size' was
    // never the resting state either - three.js writes a CSS width and height
    // of its own on every setSize.
    await drawing(page).click();
    const after = await page.evaluate(() => {
      const el = document.querySelector('#previewContainer canvas');
      // clientWidth, not the bounding box: that is what the resize handler
      // reads, and the box includes the container's own border.
      const c = document.getElementById('previewContainer');
      return {
        position: el.style.position,
        width: parseInt(el.style.width, 10),
        height: parseInt(el.style.height, 10),
        container: [c.clientWidth, c.clientHeight],
      };
    });
    expect(after.position).toBe('');
    expect(Math.abs(after.width - after.container[0])).toBeLessThanOrEqual(2);
    expect(Math.abs(after.height - after.container[1])).toBeLessThanOrEqual(2);
  });

  test('the switch keeps every choice the editor had', async ({ page }) => {
    test.setTimeout(300000);
    await openCharmEditor(page);

    const rows = page.locator('.svg-prep-object');
    const before = await rows.count();
    await setRole(page.locator('.svg-prep-object[data-index="1"]'), 'ignore');

    await charm(page).click();
    await drawing(page).click();

    // Nothing was rebuilt, so nothing was lost.
    await expect(rows).toHaveCount(before);
    await expect(
      page.locator(`.svg-prep-object[data-index="1"] ${OFF}`)
    ).toHaveCount(1);
  });

  test('the open editor still passes an accessibility scan in the charm view', async ({
    page,
  }) => {
    test.setTimeout(300000);
    await openCharmEditor(page);
    await charm(page).click();
    await expect(canvas(page)).toBeVisible();

    const results = await new AxeBuilder({ page })
      .include('#drawingEditorSurface')
      .analyze();
    expect(
      results.violations,
      JSON.stringify(results.violations, null, 2)
    ).toEqual([]);
  });

  test('a preview drawn while you edit costs a quarter of a full one', async ({
    page,
  }) => {
    // The charm behind the editor is a thing somebody glances at while they
    // work on the drawing in front of it, and at full quality this charm costs
    // 29,372 triangles and 1.2 MB a render, because q_charm sets its own
    // $fn = 64. So the editor's session renders at draft quality.
    test.setTimeout(600000);
    await openCharmEditor(page);

    const triangles = async () => {
      await expect(page.locator('text=Preview ready').first()).toBeVisible({
        timeout: 240000,
      });
      const text = await page
        .locator('[class*="status"]')
        .filter({ hasText: /triangles/ })
        .first()
        .textContent();
      const found = /([\d,]+)\s+triangles/.exec(text || '');
      return found ? Number(found[1].replace(/,/g, '')) : null;
    };
    // Something has to CHANGE for a preview to be drawn at all.
    const nudge = async (value) => {
      await page.evaluate((v) => {
        const el =
          document.querySelector('#param-engrave_depth') ||
          document.querySelector('input[name="engrave_depth"]');
        if (!el) return;
        el.value = String(v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }, value);
      await page.waitForTimeout(1500);
    };

    await nudge(1.0);
    const whileEditing = await triangles();
    expect(whileEditing, 'triangles while the editor is open').toBeGreaterThan(
      0
    );

    // Keep original waits behind More.
    await page.locator('.drawing-editor-more-btn').click();
    await page.getByRole('button', { name: 'Keep original' }).click();
    await page.waitForTimeout(1000);
    await nudge(1.1);
    const afterClosing = await triangles();

    // The session is cheaper, and the person's own setting comes back the
    // moment it ends (7,500 triangles while editing against 29,388 after, a
    // quarter of the work for a charm that differs only in how round the
    // clip's edges are). Pinned as a ratio, not as two counts: the numbers
    // belong to this charm and this model, and the rule is that editing is
    // cheaper than not editing.
    expect(
      whileEditing,
      `${whileEditing} while editing vs ${afterClosing} after`
    ).toBeLessThan(afterClosing * 0.6);
    expect(afterClosing).toBeGreaterThan(20000);
  });

  test('the switch is not offered where there is no charm to switch to', async ({
    page,
  }) => {
    // Through the standalone door there is no model behind the editor at all.
    test.setTimeout(300000);
    await page.addInitScript(() => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    });
    await page.goto('/');
    await page.waitForSelector('body[data-wasm-ready="true"]', {
      timeout: 240000,
    });
    await page.locator('summary.spotlights-summary').click();
    await page.locator('#editDrawingSpotlightBtn').click();
    await page
      .locator('#svgEditFileInput')
      .setInputFiles(
        path.join(
          process.cwd(),
          'tests',
          'fixtures',
          'svg-edit',
          'nested-squares.svg'
        )
      );
    await expect(page.locator('.svg-prep-result-pane svg').first()).toBeVisible(
      { timeout: 90000 }
    );
    await expect(page.locator('.drawing-editor-view-switch')).toBeHidden();
  });
});

test.describe('the toolbar on the charm host', () => {
  // The charm host is where a cramped toolbar shows: the door host fills the
  // page, but the charm host's editor is 692 px at a 1280 window with the
  // customizer open, where a toolbar holding the 418 px Apply hint wraps and
  // drops Close to a third line. The guard opens the editor where people
  // open it.
  const NESTED = path.join(
    process.cwd(),
    'tests',
    'fixtures',
    'svg-edit',
    'nested-squares.svg'
  );

  async function openCharmEditor(page) {
    await page.addInitScript(() => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    });
    await page.goto('/');
    await page.waitForSelector('body[data-wasm-ready="true"]', {
      timeout: 240000,
    });
    await page.selectOption('#charmVariantSelect', 'q-charm');
    await page.click('#openCharmMakerBtn');
    await page.waitForFunction(
      () =>
        Object.keys(window.stateManager?.getState()?.parameters || {}).length >
        0,
      null,
      { timeout: 120000 }
    );
    for (let i = 0; i < 2; i++) {
      const notNow = page.getByRole('button', { name: 'Not now', exact: true });
      if (await notNow.isVisible().catch(() => false)) {
        await notNow.click();
        await page.waitForTimeout(300);
      }
    }
    await page.setInputFiles('#param-design_file', NESTED);
    await page.evaluate(() => {
      let d = document.querySelector('#param-design_file')?.closest('details');
      while (d) {
        d.open = true;
        d = d.parentElement?.closest('details');
      }
    });
    const door = page
      .locator('.svg-prep-status')
      .getByRole('button', { name: 'Open the drawing editor' })
      .first();
    await door.waitFor({ state: 'visible', timeout: 60000 });
    await door.click({ timeout: 30000 });
    await expect(page.locator('.svg-prep-result-pane svg').first()).toBeVisible(
      { timeout: 90000 }
    );
  }

  test("two rows, Close on the first, at the editor's real width", async ({
    page,
  }) => {
    test.setTimeout(300000);
    await openCharmEditor(page);

    const shape = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.drawing-editor-toolbar-row')]
        .filter((row) => row.getClientRects().length > 0)
        .map((row) => Math.round(row.getBoundingClientRect().height));
      const close = document.querySelector('.drawing-editor-close');
      const header = document.querySelector(
        '.drawing-editor-toolbar-row--header'
      );
      const toolbar = document.querySelector('.drawing-editor-toolbar');
      return {
        rows,
        editorWidth: Math.round(
          document.querySelector('.drawing-editor').getBoundingClientRect()
            .width
        ),
        toolbarHeight: Math.round(toolbar.getBoundingClientRect().height),
        closeOnRow1:
          close.getBoundingClientRect().bottom <=
          header.getBoundingClientRect().bottom + 1,
      };
    });

    // The width a person sees, not the window's.
    expect(shape.editorWidth).toBeLessThan(800);
    expect(shape.rows.length).toBe(2);
    for (const height of shape.rows) expect(height).toBeLessThan(60);
    // It was 170 px of header alone, plus a wrapped footer under it.
    expect(shape.toolbarHeight).toBeLessThan(120);
    expect(shape.closeOnRow1).toBe(true);
  });

  test('the toolbar does not move when the Apply hint goes', async ({
    page,
  }) => {
    test.setTimeout(300000);
    await openCharmEditor(page);

    const toolbarHeight = () =>
      page.evaluate(() =>
        Math.round(
          document
            .querySelector('.drawing-editor-toolbar')
            .getBoundingClientRect().height
        )
      );

    // The hint comes and goes as the flatten finishes and as a choice
    // changes; on a small drawing it may be gone before the editor is even
    // looked at. What matters is that the toolbar does not care either way:
    // a hint that wrapped the button row would lift Close back up when it
    // went, so the layout would move while a person worked.
    const setHint = (hidden) =>
      page.evaluate((h) => {
        document.querySelector('.svg-prep-apply-hint').hidden = h;
      }, hidden);

    await setHint(true);
    await page.waitForTimeout(200);
    const without = await toolbarHeight();

    await setHint(false);
    await page.waitForTimeout(200);
    const withHint = await toolbarHeight();

    expect(withHint).toBe(without);
    // And the sentence is on screen either way, in the status line.
    await expect(
      page.locator('.drawing-editor-statusline .svg-prep-apply-hint')
    ).toHaveCount(1);
  });

  test('the keyboard walk on the charm host: choose, Delete, Ctrl+A', async ({
    page,
  }) => {
    test.setTimeout(300000);
    await recordAnnouncements(page);
    await openCharmEditor(page);

    const rows = page.locator('.svg-prep-object');
    await expect
      .poll(() => rows.count(), { timeout: 60000 })
      .toBeGreaterThan(2);
    const chosen = page.locator('.svg-prep-object--selected');
    const roleOf = (i) =>
      page.evaluate(
        (n) =>
          document
            .querySelectorAll('.svg-prep-object')
            [n].querySelector('input[type="radio"]:checked, option:checked')
            ?.value,
        i
      );

    // Two rows, the way a person would: click, then Ctrl-click.
    await rows.nth(0).locator('.svg-prep-object-name').click();
    await rows
      .nth(1)
      .locator('.svg-prep-object-name')
      .click({ modifiers: ['Control'] });
    await expect(chosen).toHaveCount(2);

    // The picture marks both of them, not just the hover mark of one shape.
    await expect
      .poll(() =>
        page.evaluate(
          () => document.querySelectorAll('.svg-prep-selected-path').length
        )
      )
      .toBeGreaterThanOrEqual(2);

    // Delete sets the selection to Off, in the relief purpose too.
    await rows.nth(1).focus();
    let mark = await announcementMark(page);
    await page.keyboard.press('Delete');
    await expect.poll(() => roleOf(0)).toBe('ignore');
    await expect.poll(() => roleOf(1)).toBe('ignore');
    // Each press says what it did once.
    let said = await writesOf(page, mark, /^2 shapes set to /);
    expect(said, JSON.stringify(said)).toHaveLength(1);

    // Ctrl+A selects every row, and not the page's text.
    mark = await announcementMark(page);
    await page.keyboard.press('Control+a');
    await expect.poll(() => rows.count()).toBeGreaterThan(2);
    await expect(chosen).toHaveCount(await rows.count());
    const pageTextSelected = await page.evaluate(
      () => String(getSelection() || '').length
    );
    expect(
      pageTextSelected,
      `Ctrl+A selected ${pageTextSelected} characters of page text`
    ).toBeLessThan(50);
    said = await writesOf(page, mark, /^All \d+ shapes selected\.$/);
    expect(said, JSON.stringify(said)).toHaveLength(1);
  });

  test('Ignore takes a shape out of the picture without a render', async ({
    page,
  }) => {
    test.setTimeout(300000);
    await openCharmEditor(page);

    const painted = () =>
      page.evaluate(
        () =>
          document.querySelectorAll(
            '.svg-prep-result-pane .svg-prep-standin-path--raised, .svg-prep-result-pane .svg-prep-standin-path--hole'
          ).length
      );
    // Three nested squares combine well under the budget, so the pane holds a
    // real result rather than the stand-in - which is the honest case to say
    // so about: this walk checks the picture ANSWERS, whichever it is showing.
    const before = await page.evaluate(
      () => document.querySelectorAll('.svg-prep-result-pane svg path').length
    );
    expect(before).toBeGreaterThan(0);

    const rows = page.locator('.svg-prep-object');
    await rows.nth(0).locator('.svg-prep-object-name').click();
    await rows.nth(0).focus();
    await page.keyboard.press('Delete');

    await expect
      .poll(async () => {
        const stand = await painted();
        if (stand > 0) return stand;
        return page.evaluate(
          () =>
            document.querySelectorAll('.svg-prep-result-pane svg path').length
        );
      })
      .toBeLessThan(before + 1);
    // The row and its hit target stay: an ignored shape must be findable
    // again, both in the list and on the picture.
    await expect(rows).toHaveCount(3);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.querySelectorAll(
              '.svg-prep-result-pane .svg-prep-hit-path'
            ).length
        )
      )
      .toBe(3);
  });

  // ── The way back into the editor
  // ─────────────────────────────────────────────
  //
  // After Apply (and after Close) the file control's status card must still
  // show the badge and "Open the drawing editor", or a person who has applied
  // can never get back in to change one more shape. The drawing analyzes as
  // `ready` with `open_editor` (a sound drawing sent to the editor only because
  // its combine outruns the budget), and the card needs a branch for that
  // status too. The fixture is the app's own Colors output from a logo.
  test('after the editor closes, the file control still offers a way back in (a ready drawing sent to the editor for its size)', async ({
    page,
  }) => {
    test.setTimeout(300000);
    const LOGO_TRACE = path.join(
      process.cwd(),
      'tests',
      'fixtures',
      'svg-edit',
      'create-logo-colors-trace.svg'
    );
    await page.addInitScript(() => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    });
    await page.goto('/');
    await page.waitForSelector('body[data-wasm-ready="true"]', {
      timeout: 240000,
    });
    await page.selectOption('#charmVariantSelect', 'q-charm');
    await page.click('#openCharmMakerBtn');
    await page.waitForFunction(
      () =>
        Object.keys(window.stateManager?.getState()?.parameters || {}).length >
        0,
      null,
      { timeout: 120000 }
    );
    for (let i = 0; i < 2; i++) {
      const notNow = page.getByRole('button', { name: 'Not now', exact: true });
      if (await notNow.isVisible().catch(() => false)) {
        await notNow.click();
        await page.waitForTimeout(300);
      }
    }
    await page.setInputFiles('#param-design_file', LOGO_TRACE);
    await page.evaluate(() => {
      let d = document.querySelector('#param-design_file')?.closest('details');
      while (d) {
        d.open = true;
        d = d.parentElement?.closest('details');
      }
    });
    // The editor opens by itself on this drawing.
    await expect(surface(page)).toBeVisible({ timeout: 60000 });
    await expect
      .poll(() => page.locator('.svg-prep-object').count(), { timeout: 60000 })
      .toBeGreaterThan(10);

    // Leave without applying, the way a first look does.
    await surface(page).locator('.drawing-editor-close').click();
    await expect(surface(page)).toBeHidden({ timeout: 30000 });

    // The card must still say what the drawing is and offer the editor.
    const control = page.locator('.param-control--file', {
      has: page.locator('#param-design_file'),
    });
    const badge = control.locator('.svg-prep-status-badge');
    await expect(badge).toBeVisible({ timeout: 30000 });
    await expect(badge).toHaveText(/shapes/);
    const door = control
      .locator('.svg-prep-status')
      .getByRole('button', { name: 'Open the drawing editor' });
    await expect(door).toBeVisible({ timeout: 30000 });

    // And it goes back in.
    await door.click();
    await expect(surface(page)).toBeVisible({ timeout: 60000 });
    await expect
      .poll(() => page.locator('.svg-prep-object').count(), { timeout: 60000 })
      .toBeGreaterThan(10);

    // Apply, and the card says the drawing was prepared, with the door still there.
    const render = surface(page).locator('.svg-prep-render-btn');
    if (await render.isVisible().catch(() => false)) {
      await render.click();
    }
    const apply = surface(page).locator(
      '.svg-prep-footer [data-action="apply"]'
    );
    await expect(apply).toBeEnabled({ timeout: 120000 });
    await apply.click();
    await expect(surface(page)).toBeHidden({ timeout: 30000 });
    await expect(badge).toHaveText('Prepared in the drawing editor.', {
      timeout: 30000,
    });
    await expect(door).toBeVisible();

    // Reopen to look, and leave with Close: the applied design stays. Close
    // is not Keep original, so a look at an applied drawing does not end with
    // the charm reverting to the raw drawing (on the logo, a raised slab in
    // place of the lettering).
    const designSize = () =>
      page.evaluate(() => {
        const v = window.stateManager?.getState()?.parameters?.design_file;
        return v && typeof v === 'object' ? v.size : null;
      });
    const applied = await designSize();
    expect(applied).toBeGreaterThan(0);
    await door.click();
    await expect(surface(page)).toBeVisible({ timeout: 60000 });
    await expect
      .poll(() => page.locator('.svg-prep-object').count(), { timeout: 60000 })
      .toBeGreaterThan(10);
    await surface(page).locator('.drawing-editor-close').click();
    await expect(surface(page)).toBeHidden({ timeout: 30000 });
    await expect.poll(designSize).toBe(applied);
    await expect(badge).toHaveText('Prepared in the drawing editor.');
    await expect(door).toBeVisible();
  });
});

// ── Two previews: the drawing by itself, the charm on request ────────────────
//
// The drawing view combines by itself after every change (no Render button;
// a sentence says the combine is coming and how long; Apply waits for the
// result). The charm view has Render preview: a draft of the charm with the
// drawing as it is now, drawn through the preview alone, so nothing is
// written until Apply (no undo entry, no project change) and Close leaves
// the committed design standing. The fixture is the app's own Colors output
// from a logo, which analyzes as `ready` with `open_editor`.
test.describe('two previews: the drawing by itself, the charm on request', () => {
  const LOGO_TRACE = path.join(
    process.cwd(),
    'tests',
    'fixtures',
    'svg-edit',
    'create-logo-colors-trace.svg'
  );

  async function openLogoInTheEditor(page) {
    await page.addInitScript(() => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    });
    await page.goto('/');
    await page.waitForSelector('body[data-wasm-ready="true"]', {
      timeout: 240000,
    });
    await page.selectOption('#charmVariantSelect', 'q-charm');
    await page.click('#openCharmMakerBtn');
    await page.waitForFunction(
      () =>
        Object.keys(window.stateManager?.getState()?.parameters || {}).length >
        0,
      null,
      { timeout: 120000 }
    );
    for (let i = 0; i < 2; i++) {
      const notNow = page.getByRole('button', { name: 'Not now', exact: true });
      if (await notNow.isVisible().catch(() => false)) {
        await notNow.click();
        await page.waitForTimeout(300);
      }
    }
    await page.setInputFiles('#param-design_file', LOGO_TRACE);
    await page.evaluate(() => {
      let d = document.querySelector('#param-design_file')?.closest('details');
      while (d) {
        d.open = true;
        d = d.parentElement?.closest('details');
      }
    });
    await expect(surface(page)).toBeVisible({ timeout: 60000 });
    await expect
      .poll(() => page.locator('.svg-prep-object').count(), { timeout: 60000 })
      .toBeGreaterThan(10);
  }

  const committed = (page) =>
    page.evaluate(() => {
      const sm = window.stateManager;
      const design = sm?.getState()?.parameters?.design_file;
      return {
        size: design && typeof design === 'object' ? design.size : null,
        undo: sm?.history?.undoStack?.length ?? null,
        canUndo: sm?.canUndo?.() ?? null,
      };
    });

  test('the drawing combines by itself, the charm renders a draft on request, and Close leaves the design and its history alone', async ({
    page,
  }) => {
    test.setTimeout(480000);
    await openLogoInTheEditor(page);
    const editor = surface(page);
    const apply = editor.locator('.svg-prep-footer [data-action="apply"]');

    // 1. No button in the drawing view; the first combine lands by itself.
    await expect(editor.locator('.svg-prep-render-btn')).toBeHidden();
    await expect(apply).toBeEnabled({ timeout: 180000 });

    // 2. A change goes stale, says the combine is coming and how long, and
    //    combines again by itself.
    const hint = editor.locator('.svg-prep-apply-hint');
    // A row that is raised now, so the change is a change.
    const raised = page
      .locator('.svg-prep-object', {
        has: page.locator(ON),
      })
      .first();
    await setRole(raised, 'ignore');
    await expect(hint).toBeVisible();
    await expect(hint).toHaveText(
      /^Combining \d+ shapes, about (a second|\d+ seconds)\. Apply is ready when they are combined\.$/,
      { timeout: 10000 }
    );
    await expect(apply).toBeDisabled();
    await expect(apply).toBeEnabled({ timeout: 180000 });

    // 3. What is committed, before any draft.
    const before = await committed(page);
    expect(before.size).toBeGreaterThan(0);

    // 4. The charm view: Render preview is there, at the target floor, and
    //    works from the keyboard.
    await editor
      .locator('.drawing-editor-view-switch input[value="charm"]')
      .check({ force: true });
    const render = editor.locator('.drawing-editor-render-charm');
    await expect(render).toBeVisible();
    await expect(render).toHaveAttribute(
      'aria-label',
      'Render the model with the drawing as it is now'
    );
    const box = await render.boundingBox();
    expect(box.height, '44px target floor').toBeGreaterThanOrEqual(44);
    expect(box.width, '44px target floor').toBeGreaterThanOrEqual(44);
    await render.focus();
    await page.keyboard.press('Enter');

    // 5. The badge says what is on screen is a draft, the note says which
    //    drawing it shows, and nothing was written.
    const badge = page.locator('.preview-state-indicator');
    await expect(badge).toHaveText('Draft of the drawing, not yet applied', {
      timeout: 240000,
    });
    await expect(editor.locator('.drawing-editor-draft-note')).toHaveText(
      'The model shows your drawing as of the last Render preview, at draft quality while you edit.'
    );
    expect(await committed(page)).toEqual(before);

    // 6. Close without applying: the committed charm comes back, and still
    //    nothing was written.
    await editor.locator('.drawing-editor-close').click();
    await expect(editor).toBeHidden({ timeout: 30000 });
    await expect(badge).toHaveText(/Preview ready|Preview \(cached\)/, {
      timeout: 240000,
    });
    expect(await committed(page)).toEqual(before);
  });
});

// ── The too-thin check, on the charm host ────────────────────────────────────
//
// Two things a person meets. The notice above the list counts the shapes
// thinner than 0.5 mm at the width the charm really prints the design (the
// model echoes its fit box, and the host applies the design's aspect and
// passes the width; without it every sentence would use the editor's 14 mm
// default), and "Ignore those" leaves them out in one press, each row
// reversible. And the whole-drawing advisory speaks with the real width.
const LOGO_TRACE = path.join(
  process.cwd(),
  'tests',
  'fixtures',
  'svg-edit',
  'create-logo-colors-trace.svg'
);
const TWO_PAPERS = path.join(
  process.cwd(),
  'tests',
  'fixtures',
  'svg-edit',
  'two-papers.svg'
);

async function openCharmHost(page) {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
  await page.goto('/');
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    timeout: 240000,
  });
  await page.selectOption('#charmVariantSelect', 'q-charm');
  await page.click('#openCharmMakerBtn');
  await page.waitForFunction(
    () =>
      Object.keys(window.stateManager?.getState()?.parameters || {}).length > 0,
    null,
    { timeout: 120000 }
  );
  for (let i = 0; i < 2; i++) {
    const notNow = page.getByRole('button', { name: 'Not now', exact: true });
    if (await notNow.isVisible().catch(() => false)) {
      await notNow.click();
      await page.waitForTimeout(300);
    }
  }
  // The charm's first render carries the fit box; the host must have it.
  await expect(page.locator('.preview-state-indicator')).toHaveText(
    /Preview ready|Preview \(cached\)/,
    { timeout: 240000 }
  );
  await page.evaluate(() => {
    let d = document.querySelector('#param-design_file')?.closest('details');
    while (d) {
      d.open = true;
      d = d.parentElement?.closest('details');
    }
  });
}

test.describe('the too-thin check on the charm host', () => {
  test('the notice names the too-thin shapes at the width the charm prints, Ignore those leaves them out, and one comes back', async ({
    page,
  }) => {
    test.setTimeout(480000);
    await openCharmHost(page);
    await page.setInputFiles('#param-design_file', LOGO_TRACE);
    const editor = surface(page);
    await expect(editor).toBeVisible({ timeout: 60000 });
    await expect
      .poll(() => page.locator('.svg-prep-object').count(), { timeout: 60000 })
      .toBeGreaterThan(10);

    // The width is the charm's, not the editor's default: 11.97 mm for this
    // logo on the default charm (P0), said as 12.
    const notice = editor.locator('.svg-prep-thin-notice');
    await expect(notice).toBeVisible({ timeout: 30000 });
    await expect(notice).toHaveText(
      /^\d+ shapes are thinner than 0\.5 mm at 12 mm wide and may not print\.$/
    );
    const count = Number((await notice.textContent()).match(/^(\d+)/)[1]);
    // A traced region is one row (111 for this logo), and 109 of the 111 are
    // under half a millimeter at 12 mm wide.
    expect(count).toBeGreaterThan(100);
    await expect(editor.locator('.svg-prep-design-width-input')).toHaveValue(
      /^11\.9/
    );

    // A too-thin row says so, read with its name.
    const marked = editor.locator('.svg-prep-object[aria-describedby]').first();
    await expect(marked).toBeVisible();
    const markId = await marked.getAttribute('aria-describedby');
    await expect(page.locator(`#${markId}`)).toContainText('too thin to print');

    // Ignore those: one press, N rows to Ignore, the stand-in loses them.
    const raisedBefore = await editor
      .locator('.svg-prep-result-pane .svg-prep-standin-path--raised')
      .count();
    // The bulk tools fold under List tools.
    await editor.locator('.svg-prep-bulk-tools > summary').click();
    await editor.locator('[data-action="ignore-thin"]').click();
    await expect
      .poll(() => editor.locator(`.svg-prep-object ${OFF}`).count(), {
        timeout: 30000,
      })
      .toBeGreaterThanOrEqual(count);
    await expect
      .poll(
        () =>
          editor
            .locator('.svg-prep-result-pane .svg-prep-standin-path--raised')
            .count(),
        { timeout: 30000 }
      )
      .toBeLessThan(raisedBefore);

    // One row turned back to Raised comes back.
    const first = editor.locator('.svg-prep-object[aria-describedby]').first();
    await setRole(first, 'foreground');
    await expect(first.locator(ON)).toHaveCount(1);
    await expect(editor.locator('[data-action="undo-ignore"]')).toBeEnabled();
  });

  test('the whole-drawing advisory appears on the charm host, at the width the charm prints', async ({
    page,
  }) => {
    test.setTimeout(480000);
    await openCharmHost(page);
    // A traced picture, since the advisory reads the trace's line widths: a
    // 400 px square on white, which the quick look calls quick.
    await page.evaluate(async () => {
      const n = 400;
      const canvas = document.createElement('canvas');
      canvas.width = n;
      canvas.height = n;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, n, n);
      ctx.fillStyle = '#000000';
      ctx.fillRect(n * 0.25, n * 0.25, n * 0.5, n * 0.5);
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      const input = document.querySelector('#param-design_file');
      const dt = new DataTransfer();
      dt.items.add(new File([blob], 'square.png', { type: 'image/png' }));
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const control = page.locator('.param-control--file', {
      has: page.locator('#param-design_file'),
    });
    // Converts by itself, or waits for Start on a slow machine.
    const start = control.locator('.trace-progress-start');
    for (let i = 0; i < 60; i++) {
      const info = (await control.locator('.file-info').textContent()) || '';
      if (/converted from/.test(info)) break;
      if (
        /Ready to convert\./.test(info) &&
        (await start.isVisible().catch(() => false))
      ) {
        await start.click();
      }
      await page.waitForTimeout(1000);
    }
    await expect(control.locator('.file-info')).toContainText(
      'converted from',
      {
        timeout: 120000,
      }
    );
    // A traced picture never opens the editor by itself; the card's door does.
    const door = control
      .locator('.svg-prep-status')
      .getByRole('button', { name: 'Open the drawing editor' });
    await expect(door).toBeVisible({ timeout: 30000 });
    await door.click();
    const editor = surface(page);
    await expect(editor).toBeVisible({ timeout: 60000 });

    // The charm host passes its line widths and width, so this sentence
    // exists here, at the charm's own width.
    // A square is height-limited in the charm's 11.97 by 9.3 mm box, so it
    // prints 9.3 mm wide, and the sentence says so.
    const advisory = editor.locator('.svg-prep-thin-lines');
    await expect(advisory).toBeVisible({ timeout: 30000 });
    await expect(advisory).toHaveText(/at 9\.3 mm wide|thick enough to print/);
    await expect(advisory).not.toContainText("the editor's default width");
    await expect(editor.locator('.svg-prep-design-width-input')).toHaveValue(
      /^9\.3/
    );
  });
});

// ── Crop, on the charm host ──────────────────────────────────────────────────
//
// The same crop view on the host the charm lives on. A vector drawing is
// clipped rather than traced again: every shape's rings against the kept
// rectangle, the shapes the clip empties gone, the box rewritten. The
// logo's wall carries its flag through the clip, so the wall rule still
// applies and the raised shapes are the lettering.
test.describe('crop on the charm host', () => {
  test('the logo trace loses its lower half: fewer shapes, raised ones left, and Undo crop brings them back', async ({
    page,
  }) => {
    test.setTimeout(480000);
    await recordAnnouncements(page);
    await openCharmHost(page);
    await page.setInputFiles('#param-design_file', LOGO_TRACE);
    const editor = surface(page);
    await expect(editor).toBeVisible({ timeout: 60000 });
    const rows = page.locator('.svg-prep-object');
    await expect
      .poll(() => rows.count(), { timeout: 60000 })
      .toBeGreaterThan(10);
    const before = await rows.count();

    const cropBtn = editor.locator('.drawing-editor-crop-btn');
    await expect(cropBtn).toBeVisible();
    // The charm's own render speaks its console message as the drawing
    // arrives; pressed under it, a second voice would be cut off unheard.
    await quiet(page);
    const mark = await announcementMark(page);
    await cropBtn.click();
    const view = editor.locator('.drawing-editor-crop');
    await expect(view).toBeVisible();
    await expect(
      view.locator('input[type="range"][data-inset="top"]')
    ).toBeFocused();
    // The view says it is open once, on the status line.
    const said = await writesOf(
      page,
      mark,
      'Crop view open. Four sliders take an edge off the picture.'
    );
    expect(said, JSON.stringify(said)).toHaveLength(1);
    await view.locator('.slider-spinbox[data-inset="bottom"]').fill('50');
    await expect(view.locator('.drawing-editor-crop-keeping')).toHaveText(
      'Keeping 100 % of the width and 50 % of the height.'
    );
    await view.locator('[data-action="save-crop"]').click();

    await expect(editor.locator('.drawing-editor-status')).toHaveText(
      /^Cropped\. \d+ shapes?\.$/,
      { timeout: 120000 }
    );
    await expect
      .poll(() => rows.count(), { timeout: 60000 })
      .toBeLessThan(before);
    const raised = await page.locator(`.svg-prep-object ${ON}`).count();
    expect(raised).toBeGreaterThan(0);
    // The charm's own width still rules the sentences: half the height makes
    // the drawing wider than the box, so it is still width-limited.
    await expect(editor.locator('.svg-prep-design-width-input')).toHaveValue(
      /^11\.9/
    );

    const undo = editor.locator('.drawing-editor-undo-crop');
    await expect(undo).toBeVisible();
    await undo.click();
    await expect(editor.locator('.drawing-editor-status')).toHaveText(
      /^Crop undone\. \d+ shapes?\.$/,
      { timeout: 60000 }
    );
    await expect.poll(() => rows.count(), { timeout: 60000 }).toBe(before);
    await expect(undo).toBeHidden();
  });

  test('a picture over the pixel cap is cropped where the rectangle was drawn, not in a corner', async ({
    page,
  }) => {
    test.setTimeout(480000);
    await openCharmHost(page);
    // Two thousand pixels square, over the cap, blank but for a black square
    // in its bottom-right quarter. The trace works on a copy half the size,
    // and the crop view's rectangle comes back in the copy's units: kept as
    // pixels of the picture itself, it would hold the empty top-left and
    // lose the square.
    await page.evaluate(async () => {
      const n = 2000;
      const canvas = document.createElement('canvas');
      canvas.width = n;
      canvas.height = n;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, n, n);
      ctx.fillStyle = '#000000';
      ctx.fillRect(n * 0.6, n * 0.6, n * 0.3, n * 0.3);
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      const input = document.querySelector('#param-design_file');
      const dt = new DataTransfer();
      dt.items.add(
        new File([blob], 'square-corner.png', { type: 'image/png' })
      );
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const control = page.locator('.param-control--file', {
      has: page.locator('#param-design_file'),
    });
    // A picture this large waits for Start.
    const start = control.locator('.trace-progress-start');
    for (let i = 0; i < 60; i++) {
      const info = (await control.locator('.file-info').textContent()) || '';
      if (/converted from/.test(info)) break;
      if (
        /Ready to convert\./.test(info) &&
        (await start.isVisible().catch(() => false))
      ) {
        await start.click();
      }
      await page.waitForTimeout(1000);
    }
    await expect(control.locator('.file-info')).toContainText(
      'converted from',
      { timeout: 120000 }
    );
    const door = control
      .locator('.svg-prep-status')
      .getByRole('button', { name: 'Open the drawing editor' });
    await expect(door).toBeVisible({ timeout: 30000 });
    await door.click();
    const editor = surface(page);
    await expect(editor).toBeVisible({ timeout: 60000 });
    const rows = page.locator('.svg-prep-object');
    await expect(rows).toHaveCount(1, { timeout: 60000 });

    await quiet(page);
    await editor.locator('.drawing-editor-crop-btn').click();
    const view = editor.locator('.drawing-editor-crop');
    await expect(view).toBeVisible();
    await view.locator('.slider-spinbox[data-inset="top"]').fill('50');
    await view.locator('.slider-spinbox[data-inset="left"]').fill('50');
    await expect(view.locator('.drawing-editor-crop-keeping')).toHaveText(
      'Keeping 50 % of the width and 50 % of the height.'
    );
    await view.locator('[data-action="save-crop"]').click();
    await expect(editor.locator('.drawing-editor-status')).toHaveText(
      /^Cropped\. 1 shape\.$/,
      { timeout: 180000 }
    );
    // The kept quarter is the square's: the one shape fills most of it.
    const share = await page.evaluate(() => {
      const svg = document.querySelector('.svg-prep-result-pane svg');
      const vb = svg
        .getAttribute('viewBox')
        .split(/[\s,]+/)
        .map(Number);
      const b = svg.querySelector('.svg-prep-hit-path').getBBox();
      return { across: b.width / vb[2], down: b.height / vb[3] };
    });
    expect(share.across).toBeGreaterThan(0.5);
    expect(share.down).toBeGreaterThan(0.5);
  });
});

// ── Every slider row meets the 44 px floor ───────────────────────────────────
//
// The crop view reuses the customizer's slider row, and the number box and
// the range's hit box are 44 px tall everywhere, with the 6 px track
// painted inside the box so the look stays.
test.describe('every slider row meets the 44 px floor', () => {
  // The row's own range, and the box beside it: the page carries hidden
  // panel sliders first in document order, so the range is named, not found.
  const heights = (page, rangeSelector) =>
    page.evaluate((sel) => {
      const range = document.querySelector(sel);
      const spin = range
        ?.closest('.slider-container')
        ?.querySelector('.slider-spinbox');
      const h = (el) =>
        el ? Math.round(el.getBoundingClientRect().height) : null;
      return { range: h(range), spin: h(spin) };
    }, rangeSelector);

  test('in the customizer and in the crop view, the range and the box are 44 px tall', async ({
    page,
  }) => {
    test.setTimeout(480000);
    await openCharmHost(page);
    await page.locator('#param-design_scale').scrollIntoViewIfNeeded();
    const customizer = await heights(page, '#param-design_scale');
    expect(customizer.range, 'the customizer range').toBeGreaterThanOrEqual(44);
    expect(customizer.spin, 'the customizer box').toBeGreaterThanOrEqual(44);

    await page.setInputFiles('#param-design_file', LOGO_TRACE);
    const editor = surface(page);
    await expect(editor).toBeVisible({ timeout: 60000 });
    await expect
      .poll(() => page.locator('.svg-prep-object').count(), { timeout: 60000 })
      .toBeGreaterThan(10);
    await editor.locator('.drawing-editor-crop-btn').click();
    await expect(editor.locator('.drawing-editor-crop')).toBeVisible();
    const crop = await heights(
      page,
      '#drawingEditorSurface .drawing-editor-crop input[type="range"]'
    );
    expect(crop.range, 'the crop view range').toBeGreaterThanOrEqual(44);
    expect(crop.spin, 'the crop view box').toBeGreaterThanOrEqual(44);
  });
});

// ── The shapes you left out, and a view you can steer ────────────────────────
//
// A shape set to Off stays in the picture, painted in the left-out style
// and still under the pointer, so there is something to point at to bring
// it back. And a zoomed picture can be moved: four buttons beside Fit, and
// the arrow keys with the picture focused, move the view a quarter at a
// time (on a phone, two fingers as well).
test.describe('the shapes you left out, and a view you can steer', () => {
  test('a shape set to Ignore stays in the picture, can be chosen there, and comes back', async ({
    page,
  }) => {
    test.setTimeout(480000);
    await openCharmHost(page);
    await page.setInputFiles('#param-design_file', LOGO_TRACE);
    const editor = surface(page);
    await expect(editor).toBeVisible({ timeout: 60000 });
    const rows = page.locator('.svg-prep-object');
    await expect
      .poll(() => rows.count(), { timeout: 60000 })
      .toBeGreaterThan(10);

    // A raised shape, chosen by its row: the first row set to Raised.
    const raisedRow = page
      .locator('.svg-prep-object', {
        has: page.locator(ON),
      })
      .first();
    const index = await raisedRow.getAttribute('data-index');
    // Held by its index from here: the locator above would resolve to the
    // next raised row once this one is set to Ignore.
    const row = page.locator(`.svg-prep-object[data-index="${index}"]`);
    // The panel's bottom rows sit under the messages bar at the foot of the
    // preview; a forced click on a radio there lands on the bar. The row is
    // brought to the middle of the panel before each press.
    const centre = () =>
      row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await centre();
    await setRole(row, 'ignore');

    const pane = editor.locator('.svg-prep-result-pane');
    const leftOut = pane.locator(`.svg-prep-standin-path--ignore`);
    await expect(leftOut.first()).toBeAttached({ timeout: 30000 });
    // Its hit path is still there, and choosing it through the picture says so.
    const hit = pane.locator(`.svg-prep-hit-path[data-index="${index}"]`);
    await expect(hit).toBeAttached();
    await hit.dispatchEvent('click');
    await expect(
      editor.locator('.svg-prep-live, [aria-live="polite"].sr-only').first()
    ).toContainText(/1 of \d+ shapes selected\./, { timeout: 10000 });
    // Back to Raised from its row: it is ink again.
    await centre();
    await setRole(row, 'foreground');
    await expect
      .poll(
        () =>
          pane
            .locator(`.svg-prep-standin-path--ignore[data-index="${index}"]`)
            .count(),
        {
          timeout: 30000,
        }
      )
      .toBe(0);
  });

  test('once zoomed, the buttons move the view', async ({ page }) => {
    test.setTimeout(480000);
    await openCharmHost(page);
    await page.setInputFiles('#param-design_file', LOGO_TRACE);
    const editor = surface(page);
    await expect(editor).toBeVisible({ timeout: 60000 });
    await expect
      .poll(() => page.locator('.svg-prep-object').count(), { timeout: 60000 })
      .toBeGreaterThan(10);
    const pane = editor.locator('.svg-prep-result-pane');
    // The editor's one set of buttons moves every purpose's picture; the
    // pane's own zoom row stays out of the editor.
    const zoom = editor.locator('.drawing-editor-zoom');
    await expect(pane.locator('.svg-prep-zoom-controls')).toBeHidden();
    const vb = () =>
      pane
        .locator('svg')
        .first()
        .evaluate((el) =>
          el
            .getAttribute('viewBox')
            .split(/[\s,]+/)
            .map(Number)
        );
    await zoom.locator('[data-action="zoom-in"]').click();
    await zoom.locator('[data-action="zoom-in"]').click();
    const [x0, y0, w] = await vb();
    const right = zoom.locator('[data-pan="panRight"]');
    await expect(right).toBeVisible();
    await right.click();
    const [x1] = await vb();
    // A press moves the view a tenth of itself.
    expect(x1 - x0).toBeCloseTo(w / 10, 3);
    await zoom.locator('[data-pan="panUp"]').click();
    const [, y2] = await vb();
    expect(y2).toBeLessThan(y0);
    // Every one of the seven is a real target: the token's 36 px with a
    // mouse, 44 on a touch screen.
    const sizes = await zoom
      .locator('button')
      .evaluateAll((els) =>
        els.map((b) => Math.round(b.getBoundingClientRect().height))
      );
    expect(sizes.length).toBe(7);
    for (const h of sizes) expect(h).toBeGreaterThanOrEqual(36);
  });
});

// ── The dot inside the figure's arm ──────────────────────────────────────────
//
// A small dot nested within the arm of a logo character must be a shape a
// person can turn off. A traced region is one row, its outer ring; the dot
// is the wall's island, one Hole row; islands are painted last, so the
// click finds it; and turning it off fills the figure. (Splitting the
// figure's inner ring into a row of its own would paint a solid disc over
// the dot, so the click would find the disc and no role on it would change
// anything.)
test.describe('the dot inside the figure', () => {
  test('the click on the dot finds one Hole row, and Ignore on it fills the figure', async ({
    page,
  }) => {
    test.setTimeout(480000);
    await openCharmHost(page);
    await page.setInputFiles('#param-design_file', LOGO_TRACE);
    const editor = surface(page);
    await expect(editor).toBeVisible({ timeout: 60000 });
    const rows = page.locator('.svg-prep-object');
    await expect.poll(() => rows.count(), { timeout: 60000 }).toBe(111);

    const pane = editor.locator('.svg-prep-result-pane');
    await expect(pane.locator('.svg-prep-hit-path').first()).toBeAttached({
      timeout: 30000,
    });
    // The hit path under the dot, in the drawing's own units.
    const dot = await pane
      .locator('svg')
      .first()
      .evaluate((svg) => {
        const pt = svg.createSVGPoint();
        pt.x = 145;
        pt.y = 135;
        const hits = [...svg.querySelectorAll('.svg-prep-hit-path')].filter(
          (p) => p.isPointInFill(pt)
        );
        // The last one painted is the one a click finds.
        const top = hits[hits.length - 1];
        return top ? { index: top.dataset.index, count: hits.length } : null;
      });
    expect(dot).not.toBeNull();
    const row = page.locator(`.svg-prep-object[data-index="${dot.index}"]`);
    await expect(row.locator(CUT)).toHaveCount(1);

    const filledAtDot = () =>
      pane
        .locator('svg')
        .first()
        .evaluate((svg) => {
          const pt = svg.createSVGPoint();
          pt.x = 145;
          pt.y = 135;
          return [...svg.querySelectorAll('path')]
            .filter(
              (p) => !p.closest('.svg-prep-hit-layer, .svg-prep-role-layer')
            )
            .filter(
              (p) => !p.classList.contains('svg-prep-standin-path--ignore')
            )
            .filter((p) => p.isPointInFill(pt))
            .map((p) => p.getAttribute('class') || 'result');
        });
    // Before: the hole is painted as paper over the ink, or the result has
    // the hole; either way the dot is not solid ink.
    const before = await filledAtDot();
    expect(before.some((c) => /hole/.test(c)) || before.length === 0).toBe(
      true
    );

    await pane
      .locator(`.svg-prep-hit-path[data-index="${dot.index}"]`)
      .dispatchEvent('click');
    await expect(
      editor.locator('.svg-prep-live, [aria-live="polite"].sr-only').first()
    ).toContainText(/1 of 111 shapes selected\./, { timeout: 10000 });

    await setRole(row, 'ignore');
    // The combined result arrives after the settle: the dot is solid ink.
    await expect
      .poll(
        async () => {
          const classes = await filledAtDot();
          return (
            classes.some((c) => /raised|result/.test(c)) &&
            !classes.some((c) => /hole/.test(c))
          );
        },
        { timeout: 60000 }
      )
      .toBe(true);
  });
});

test.describe('the automatic preparation that keeps nothing', () => {
  test('when the automatic pass subtracts everything, the editor opens and says so', async ({
    page,
  }) => {
    test.setTimeout(300000);
    await openCharmHost(page);
    // Two light squares side by side with a dark bar on each: no frame, so
    // both squares are cut-outs, and subtracting them leaves nothing. The
    // old code applied that nothing under "Simplified 4 shapes for 3D
    // printing" and never opened the editor.
    await page.setInputFiles('#param-design_file', TWO_PAPERS);
    const editor = surface(page);
    await expect(editor).toBeVisible({ timeout: 60000 });
    await expect(page.locator('.svg-prep-object')).toHaveCount(4, {
      timeout: 60000,
    });

    // The card says what happened.
    const card = page.locator('.svg-prep-status').first();
    await expect(card).toContainText('Nothing was kept', { timeout: 10000 });

    // And the design the charm holds is the drawing itself, not the empty
    // result.
    const design = await page.evaluate(() => {
      const v = window.stateManager?.getState()?.parameters?.design_file;
      const data = v && typeof v === 'object' ? String(v.data || '') : '';
      const comma = data.indexOf(',');
      if (comma < 0) return data;
      const body = data.slice(comma + 1);
      return /base64/.test(data.slice(0, comma))
        ? atob(body)
        : decodeURIComponent(body);
    });
    expect(design).not.toMatch(/<path d=""/);
    expect(design).toContain('M4 8');
  });
});

// ── Crop first ───────────────────────────────────────────────────────────────
//
// A photograph of a whole page is mostly the page, so it can be cropped
// before it is converted. Crop first sits beside Start from the moment the
// pixels are read and opens the editor straight into the crop view on the
// picture itself; Save crop converts the part that is kept, as the
// person's press; Cancel or Escape closes the editor with nothing
// converted.
test.describe('Crop first', () => {
  /**
   * A sheet of four panels of outlined shapes on a lit, grainy paper,
   * 1400 px (over the self-start line, so it waits for a press), a camera
   * picture by the quick look's verdict.
   */
  async function chooseSheet(page) {
    await page.evaluate(async () => {
      const w = 1400;
      const h = 1400;
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      const img = ctx.createImageData(w, h);
      let seed = 777;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          seed = (seed * 1103515245 + 12345) & 0x7fffffff;
          const noise = ((seed >> 16) & 31) - 15;
          const base = 236 - Math.round((30 * x) / w);
          const i = (y * w + x) * 4;
          img.data[i] = base + noise;
          img.data[i + 1] = base + noise - 3;
          img.data[i + 2] = base + noise - 8;
          img.data[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      const shape = (draw, fill) => {
        ctx.lineWidth = 12;
        ctx.strokeStyle = '#141414';
        ctx.fillStyle = fill;
        ctx.beginPath();
        draw();
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      };
      const panels = [
        [0, 0],
        [700, 0],
        [0, 700],
        [700, 700],
      ];
      const fills = ['#c9a06a', '#6f8f5e', '#b04a3c', '#5b6b8a'];
      panels.forEach(([px, py], k) => {
        shape(() => ctx.rect(px + 80, py + 90, 220, 260), fills[k]);
        shape(
          () => ctx.arc(px + 500, py + 380, 130, 0, Math.PI * 2),
          fills[(k + 1) % 4]
        );
      });
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      window.__testPicture = new File([blob], 'sheet.png', {
        type: 'image/png',
      });
    });
    await page.evaluate(() => {
      const input = document.querySelector('#param-design_file');
      const dt = new DataTransfer();
      dt.items.add(window.__testPicture);
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  const designName = (page) =>
    page.evaluate(() => {
      const v = window.stateManager?.getState()?.parameters?.design_file;
      return v && typeof v === 'object' ? v.name : v || null;
    });

  /** What the polite announcer said, from now on. */
  const listen = (page) =>
    page.evaluate(() => {
      window.__heard = [];
      const node = document.getElementById('srAnnouncer');
      if (!node) return;
      new MutationObserver(() => {
        const t = node.textContent.trim();
        if (t) window.__heard.push(t);
      }).observe(node, { childList: true, characterData: true, subtree: true });
    });

  test('the sheet: Crop first opens the crop view on the photograph before anything is converted, and Save crop converts the one panel', async ({
    page,
  }) => {
    test.setTimeout(480000);
    await openCharmHost(page);
    await chooseSheet(page);
    const start = page.locator('.trace-progress-start').first();
    const cropFirst = page.locator('.trace-progress-crop').first();
    await expect(start).toBeVisible({ timeout: 120000 });
    await expect(start).toHaveText('Start conversion');
    // Beside Start, with the visible words in its name; nothing converted.
    await expect(cropFirst).toBeVisible();
    await expect(cropFirst).toHaveText('Crop first');
    await expect(cropFirst).toHaveAttribute(
      'aria-label',
      'Crop first, before converting the picture'
    );
    expect(await designName(page)).toBeFalsy();

    await cropFirst.click();
    const editor = surface(page);
    await expect(editor).toBeVisible({ timeout: 60000 });
    const view = editor.locator('.drawing-editor-crop');
    await expect(view).toBeVisible();
    // The photograph itself is on the crop view, and its first row has focus.
    await expect(view.locator('image')).toHaveAttribute(
      'href',
      /^data:image\/png/
    );
    await expect(
      view.locator('input[type="range"][data-inset="top"]')
    ).toBeFocused();
    // No drawing behind it: no rows, no drawing tools, and the sentence for a
    // picture on the status line.
    await expect(page.locator('.svg-prep-object')).toHaveCount(0);
    await expect(
      editor.locator('.drawing-editor-toolbar-row--view')
    ).toBeHidden();
    await expect(editor.locator('.drawing-editor-status')).toHaveText(
      /^Crop view open on your picture\./
    );
    expect(await designName(page)).toBeFalsy();

    // The top-left panel: half the width, half the height.
    await view.locator('.slider-spinbox[data-inset="right"]').fill('50');
    await view.locator('.slider-spinbox[data-inset="bottom"]').fill('50');
    await expect(view.locator('.drawing-editor-crop-keeping')).toHaveText(
      'Keeping 50 % of the width and 50 % of the height.'
    );
    await view.locator('[data-action="save-crop"]').click();

    // The conversion is the person's press: the dialog, then the editor on
    // the result, which says it was cropped.
    await expect(editor.locator('.drawing-editor-status')).toHaveText(
      /^Cropped\. \d+ shapes?\.$/,
      { timeout: 240000 }
    );
    const rows = await page.locator('.svg-prep-object').count();
    expect(rows).toBeGreaterThanOrEqual(2);
    expect(rows).toBeLessThan(60);
    // The charm holds the crop's drawing, and the control says where it
    // came from.
    await expect
      .poll(() => designName(page), { timeout: 60000 })
      .toBe('sheet.svg');
    await expect(page.locator('.file-info').first()).toContainText(
      'converted from sheet.png'
    );
    // The button reads Crop now: the same crop, on a converted picture.
    await editor.locator('.drawing-editor-close').click();
    await expect(editor).toBeHidden();
    await expect(cropFirst).toHaveText('Crop');
    await expect(cropFirst).toHaveAttribute('aria-label', 'Crop the picture');
  });

  test('Escape in the crop view closes the editor, converts nothing, says so once, and puts focus back on Crop first', async ({
    page,
  }) => {
    test.setTimeout(300000);
    await openCharmHost(page);
    await chooseSheet(page);
    const cropFirst = page.locator('.trace-progress-crop').first();
    await expect(cropFirst).toBeVisible({ timeout: 120000 });
    // The page's own start-up announcements are over (the first preview is
    // ready); from here the listener counts.
    await page.waitForTimeout(2000);
    await listen(page);

    await cropFirst.click();
    const editor = surface(page);
    await expect(editor.locator('.drawing-editor-crop')).toBeVisible({
      timeout: 60000,
    });
    await page.keyboard.press('Escape');
    await expect(editor).toBeHidden();
    await expect(cropFirst).toBeFocused();
    await expect(cropFirst).toHaveText('Crop first');
    expect(await designName(page)).toBeFalsy();
    await expect(page.locator('.file-info').first()).toContainText(
      'Ready to convert'
    );
    await expect
      .poll(
        async () =>
          (await page.evaluate(() => window.__heard ?? [])).filter((t) =>
            t.startsWith('Crop canceled. Nothing was converted.')
          ).length,
        { timeout: 15000 }
      )
      .toBe(1);
    const heard = await page.evaluate(() => window.__heard ?? []);
    expect(
      heard.filter((t) => t.startsWith('Converted:')),
      `heard: ${heard.join(' | ')}`
    ).toEqual([]);
  });

  test('a small quick picture that started converting by itself is stopped by Crop first, and the one conversion that lands is the crop', async ({
    page,
  }) => {
    test.setTimeout(300000);
    await openCharmHost(page);
    await page.waitForTimeout(2000);
    await listen(page);
    // The press has to land while the self-started run is under way, and that
    // window is the run itself. A CPU throttle cannot widen it: the quick look
    // measures the device, and under a throttle it calls the picture slow, so
    // the start rule waits for a press and nothing starts by itself (at 6x,
    // Start stays on screen for 30 s). So the press comes from inside the
    // page, the moment Start goes away with Crop first still on offer, which
    // is the moment the run began. The quick look's sentence is read by the
    // same observer, because the Start panel hides it once a run begins and a
    // run on this grid is over in under a second: read afterwards, the note
    // is empty.
    await page.evaluate(() => {
      window.__cropPressed = false;
      window.__quickLookSaid = null;
      // q-charm has two file controls; only the design's is watched.
      const control = document
        .querySelector('#param-design_file')
        .closest('.param-control--file');
      const obs = new MutationObserver(() => {
        const note = control.querySelector('.trace-progress-note');
        if (
          note &&
          !window.__quickLookSaid &&
          /Converting should take/.test(note.textContent)
        ) {
          window.__quickLookSaid = note.textContent;
        }
        const crop = control.querySelector('.trace-progress-crop');
        const start = control.querySelector('.trace-progress-start');
        if (
          window.__cropPressed ||
          !crop ||
          crop.hidden ||
          !start ||
          !start.hidden
        )
          return;
        window.__cropPressed = true;
        obs.disconnect();
        crop.click();
      });
      obs.observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['hidden'],
      });
    });
    // 450 px, a grid of 400 dots on white: under the self-start line and
    // quick, so it starts converting the moment it is chosen.
    await page.evaluate(async () => {
      const n = 450;
      const perSide = 20;
      const canvas = document.createElement('canvas');
      canvas.width = n;
      canvas.height = n;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, n, n);
      ctx.fillStyle = '#000000';
      const cell = n / perSide;
      for (let row = 0; row < perSide; row++) {
        for (let col = 0; col < perSide; col++) {
          ctx.beginPath();
          ctx.arc((col + 0.5) * cell, (row + 0.5) * cell, 6, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      window.__testPicture = new File([blob], 'dots-quick.png', {
        type: 'image/png',
      });
    });
    await page.evaluate(() => {
      const input = document.querySelector('#param-design_file');
      const dt = new DataTransfer();
      dt.items.add(window.__testPicture);
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    // The start rule is measured on the device: only a picture the quick look
    // calls quick starts by itself. On a starved CI runner the same 450 px
    // grid can be called "a few seconds", and then nothing starts and the
    // press this guard waits for never comes. A machine that does not
    // self-start cannot test what a self-start does; the guard says so instead
    // of failing on the runner's speed.
    await expect
      .poll(
        () =>
          page.evaluate(() => window.__cropPressed || window.__quickLookSaid),
        { timeout: 120000 }
      )
      .toBeTruthy();
    if (!(await page.evaluate(() => window.__cropPressed))) {
      const said = await page.evaluate(() => window.__quickLookSaid);
      test.skip(
        !/under a second/.test(said || ''),
        `this machine's quick look did not call the picture quick (${said}), so the quick-look rule waits for a press and nothing starts by itself`
      );
    }
    // The run began by itself and the press landed inside it.
    await expect
      .poll(() => page.evaluate(() => window.__cropPressed), {
        timeout: 120000,
      })
      .toBe(true);
    const editor = surface(page);
    const view = editor.locator('.drawing-editor-crop');
    await expect(view).toBeVisible({ timeout: 60000 });
    await expect(page.locator('.conversion-dialog:not(.hidden)')).toHaveCount(
      0
    );
    // Keep the lower-right quarter: ten dots by ten.
    await view.locator('.slider-spinbox[data-inset="top"]').fill('50');
    await view.locator('.slider-spinbox[data-inset="left"]').fill('50');
    await view.locator('[data-action="save-crop"]').click();
    await expect(editor.locator('.drawing-editor-status')).toHaveText(
      /^Cropped\. \d+ shapes\.$/,
      { timeout: 240000 }
    );
    const rows = await page.locator('.svg-prep-object').count();
    expect(rows).toBeGreaterThanOrEqual(90);
    expect(rows).toBeLessThanOrEqual(110);
    // One conversion landed, the crop's: the self-started one never got to
    // say "Converted".
    const heard = await page.evaluate(() => window.__heard ?? []);
    expect(
      heard.filter((t) => t.startsWith('Converted:')),
      `heard: ${heard.join(' | ')}`
    ).toEqual([]);
    await expect
      .poll(() => designName(page), { timeout: 60000 })
      .toBe('dots-quick.svg');
  });
});

test("the header's Drawing editor button opens the drawing the model came with", async ({
  page,
}) => {
  test.setTimeout(300000);
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
  await page.goto('/?example=logo-plate');
  const door = page.locator('#editorDoorBtn');
  await expect(door).toBeVisible({ timeout: 120000 });
  await page
    .getByRole('button', { name: 'Not now', exact: true })
    .click({ timeout: 60000 });
  const file = () =>
    page.evaluate(
      () => window.stateManager.getState().parameters.logo_file ?? null
    );
  const before = await file();
  await door.click();
  const editor = surface(page);
  await expect(editor).toBeVisible({ timeout: 60000 });
  await expect(editor.locator('.svg-prep-object').first()).toBeVisible({
    timeout: 60000,
  });
  await editor.locator('.drawing-editor-close').click();
  await expect(editor).toBeHidden({ timeout: 30000 });
  await expect(door).toBeFocused();
  expect(await file()).toEqual(before);
});

// ── The editor reopens where it was left ─────────────────────────────────────
//
// Reopening the editor after a long conversion and a simplification must
// not run through the simplification again. Two halves. (a) A reopen whose
// stored result was made from the choices it restores, at the width it
// measures, paints that result and arms Apply at once, rather than
// combining everything again. (b) A customizer re-render (a preset, an
// undo, a reset) builds a new file control, and the control restores its
// drawing, its picture and its settings from the stores, so the door into
// the editor, Start and the ink panel stay.
test.describe('the editor reopens where it was left', () => {
  const designName = (page) =>
    page.evaluate(() => {
      const v = window.stateManager?.getState()?.parameters?.design_file;
      return v && typeof v === 'object' ? v.name : v || null;
    });

  test('Off, Apply, move the design, reopen: the editor opens as it was left with Apply ready at once, and no combine runs', async ({
    page,
  }) => {
    test.setTimeout(480000);
    await openCharmHost(page);
    await page.setInputFiles('#param-design_file', LOGO_TRACE);
    const editor = surface(page);
    await expect(editor).toBeVisible({ timeout: 60000 });
    const rows = page.locator('.svg-prep-object');
    await expect
      .poll(() => rows.count(), { timeout: 60000 })
      .toBeGreaterThan(10);
    const total = await rows.count();

    // One shape Off, then Apply once the combine has landed. The counts the
    // reopen will say are read from the rows now: the logo's wall is already
    // Off by the wall rule, so "one off" is not the whole story.
    await setRole(rows.nth(1), 'ignore');
    const offCount = await page.locator(`.svg-prep-object ${OFF}`).count();
    expect(offCount).toBeGreaterThanOrEqual(1);
    const apply = editor.locator('.svg-prep-footer [data-action="apply"]');
    await expect(apply).toBeEnabled({ timeout: 240000 });
    await apply.click();
    await expect(editor).toBeHidden({ timeout: 30000 });
    const control = page.locator('.param-control--file', {
      has: page.locator('#param-design_file'),
    });
    await expect(control.locator('.svg-prep-status-badge')).toHaveText(
      'Prepared in the drawing editor.',
      { timeout: 30000 }
    );

    // Reposition on the charm: Left / right moves the design, not its size.
    const leftRight = page.locator('#param-design_left_right');
    await leftRight.fill('2');
    await leftRight.dispatchEvent('change');
    await expect(page.locator('.preview-state-indicator')).toHaveText(
      /Preview ready|Preview \(cached\)/,
      { timeout: 240000 }
    );

    // Reopen: no "Combining N shapes" wait (a full combine is 14.7 s at 200
    // shapes), and Apply is ready at once.
    const door = control
      .locator('.svg-prep-status')
      .getByRole('button', { name: 'Open the drawing editor' });
    await door.click();
    await expect(editor).toBeVisible({ timeout: 60000 });
    await expect(editor.locator('.drawing-editor-status')).toHaveText(
      /^Drawing editor open, as you left it\. \d+ shapes? on, (\d+ cut out, )?\d+ off\.$/,
      { timeout: 10000 }
    );
    await expect(apply).toBeEnabled({ timeout: 3000 });
    const cutOut = await page.locator(`.svg-prep-object ${CUT}`).count();
    await expect(editor.locator('.drawing-editor-status')).toHaveText(
      new RegExp(
        `${total - offCount - cutOut} shapes on, ${cutOut ? `${cutOut} cut out, ` : ''}${offCount} off\\.$`
      )
    );
    // The choice came back with the result.
    await expect(rows.nth(1).locator(OFF)).toHaveCount(1);
    // No combine is under way: the render row stays quiet.
    await expect(editor.locator('.svg-prep-render-progress')).toBeHidden();

    // The first change combines as ever: Apply waits again.
    await setRole(rows.nth(2), 'ignore');
    await expect(apply).toBeDisabled();
    await expect(apply).toBeEnabled({ timeout: 240000 });
    await editor.locator('.drawing-editor-close').click();
    await expect(editor).toBeHidden({ timeout: 30000 });
  });

  test('Ctrl+Z in the editor takes back the choice made there, and the design keeps its drawing', async ({
    page,
  }) => {
    test.setTimeout(480000);
    await openCharmHost(page);
    await page.setInputFiles('#param-design_file', LOGO_TRACE);
    const editor = surface(page);
    await expect(editor).toBeVisible({ timeout: 60000 });
    const rows = page.locator('.svg-prep-object');
    await expect
      .poll(() => rows.count(), { timeout: 60000 })
      .toBeGreaterThan(10);
    const design = await designName(page);
    const undo = editor.getByRole('button', { name: 'Undo', exact: true });
    const redo = editor.getByRole('button', { name: 'Redo', exact: true });
    await expect(undo).toBeDisabled();

    const menu = rows.nth(1).locator('.svg-prep-choice-select');
    const opened = await menu.inputValue();
    await menu.selectOption('layer-2');
    await menu.selectOption('ignore');
    await expect(undo).toBeEnabled();

    await page.keyboard.press('Control+z');
    await expect(menu).toHaveValue('layer-2');
    await expect(editor.locator('.drawing-editor-status')).toHaveText(
      /^Undone: .+ set to Off\.$/
    );
    await page.keyboard.press('Control+z');
    await expect(menu).toHaveValue(opened);
    // One press too many stays in the editor as well.
    await page.keyboard.press('Control+z');
    await expect(undo).toBeDisabled();
    expect(await designName(page)).toBe(design);
    await expect(editor).toBeVisible();

    await redo.click();
    await expect(menu).toHaveValue('layer-2');
    expect(await designName(page)).toBe(design);
    await editor.locator('.drawing-editor-close').click();
    await expect(editor).toBeHidden({ timeout: 30000 });
  });

  test('a preset, an undo and a slider undo leave the door in place, and Convert again still works after the rebuild', async ({
    page,
  }) => {
    test.setTimeout(480000);
    await openCharmHost(page);
    // A picture, so the control has pixels and settings to lose: 800 px is
    // above the self-start line, so Start is pressed.
    await page.evaluate(async () => {
      const n = 800;
      const canvas = document.createElement('canvas');
      canvas.width = n;
      canvas.height = n;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, n, n);
      ctx.fillStyle = '#000000';
      ctx.fillRect(n * 0.2, n * 0.2, n * 0.6, n * 0.6);
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      const input = document.querySelector('#param-design_file');
      const dt = new DataTransfer();
      dt.items.add(new File([blob], 'square.png', { type: 'image/png' }));
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const control = () =>
      page.locator('.param-control--file', {
        has: page.locator('#param-design_file'),
      });
    const start = () => control().locator('.trace-progress-start');
    await expect(start()).toBeVisible({ timeout: 120000 });
    await expect(start()).toHaveText('Start conversion');
    await start().click();
    await expect(control().locator('.file-info')).toContainText(
      'converted from square.png',
      { timeout: 240000 }
    );
    const door = () =>
      control()
        .locator('.svg-prep-status')
        .getByRole('button', { name: 'Open the drawing editor' });
    await expect(door()).toBeVisible({ timeout: 30000 });
    await expect(page.locator('.preview-state-indicator')).toHaveText(
      /Preview ready|Preview \(cached\)/,
      { timeout: 240000 }
    );

    // A change on the charm first, then a preset that clears the design, then
    // Undo. Applying a preset records no undo step of its own, so Undo
    // restores the state from before the change that preceded it, which here
    // holds the design; the control must then show its card, its door, Start
    // and the ink panel.
    const scale = page.locator('#param-design_scale');
    await scale.fill('80');
    await scale.dispatchEvent('change');
    await page.waitForTimeout(500);
    const presetValue = await page.evaluate(() => {
      const sel = document.querySelector('#presetSelect');
      const opt = [...(sel?.options || [])].find(
        (o) => o.value && !/custom|choose|select/i.test(o.value)
      );
      return opt ? opt.value : null;
    });
    expect(presetValue, 'a preset to apply').toBeTruthy();
    await page.evaluate((v) => {
      const sel = document.querySelector('#presetSelect');
      sel.value = v;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }, presetValue);
    await expect.poll(() => designName(page), { timeout: 30000 }).toBeFalsy();
    await page.locator('#undoBtn').click();
    await expect
      .poll(() => designName(page), { timeout: 30000 })
      .toBe('square.svg');
    await expect(door()).toBeVisible({ timeout: 30000 });
    // One square is one shape, and the card calls that "SVG Ready".
    await expect(control().locator('.svg-prep-status-badge')).toHaveText(
      /shapes?|SVG Ready/
    );
    await expect(start()).toBeVisible();
    await expect(start()).toHaveText('Convert again');
    await expect(control().locator('.trace-progress-crop')).toHaveText('Crop');
    await expect(control().locator('.ink-controls')).toBeVisible();

    // A slider change and its undo: another re-render, the door stays.
    await scale.fill('80');
    await scale.dispatchEvent('change');
    await page.waitForTimeout(500);
    await page.locator('#undoBtn').click();
    await expect
      .poll(() => designName(page), { timeout: 30000 })
      .toBe('square.svg');
    await expect(door()).toBeVisible({ timeout: 30000 });

    // And the pixels are still there: Convert again converts again.
    await start().click();
    await expect(control().locator('.file-info')).toContainText(
      'converted from square.png',
      { timeout: 240000 }
    );
    await expect(door()).toBeVisible({ timeout: 30000 });

    // The door goes in.
    await door().click();
    await expect(surface(page)).toBeVisible({ timeout: 60000 });
    await expect
      .poll(() => page.locator('.svg-prep-object').count(), { timeout: 60000 })
      .toBeGreaterThan(0);
  });
});

// ── The offset, per ring with its own sign ───────────────────────────────────
//
// A drawn line is two rows (its outer ring and its hole ring), so an
// offset applied to one ring at a time would thicken it outward only, thin
// it, or move it, and past a neighbor the even-odd concatenation would
// invert the neighbor. So "+" is more ink on every ring: the outer ring
// grows, the hole ring shrinks, and a line thickens by twice the offset;
// an offset drawing is combined by its rings' parity, never concatenated.
test.describe('the offset thickens a drawn line', () => {
  // The rows' boxes in the combined result, largest first, in svg units,
  // and the units one millimeter is at the width the editor measures at.
  const measure = (page) =>
    page.evaluate(() => {
      const root = document.querySelector('#drawingEditorSurface');
      const svg = root.querySelector('.svg-prep-result-pane svg');
      const d = svg.querySelector('path.svg-prep-result-ink').getAttribute('d');
      const probe = document.createElementNS(
        'http://www.w3.org/2000/svg',
        'svg'
      );
      probe.setAttribute('viewBox', svg.getAttribute('viewBox'));
      probe.style.position = 'absolute';
      probe.style.width = '100px';
      probe.style.height = '100px';
      document.body.appendChild(probe);
      const boxes = d
        .split(/(?=[Mm])/)
        .map((sub) => sub.trim())
        .filter(Boolean)
        .map((sub) => {
          const path = document.createElementNS(
            'http://www.w3.org/2000/svg',
            'path'
          );
          path.setAttribute('d', sub);
          probe.appendChild(path);
          const b = path.getBBox();
          return { x: b.x, y: b.y, w: b.width, h: b.height };
        })
        .sort((a, b) => b.w * b.h - a.w * a.h);
      probe.remove();
      const vbWidth = svg.viewBox.baseVal.width;
      const widthMm = parseFloat(
        root.querySelector('.svg-prep-design-width-input').value
      );
      return { boxes, unitsPerMm: vbWidth / widthMm };
    });

  test('+0.3 mm on both rows of a square line: the outer ring out, the inner ring in, the line 0.6 mm wider', async ({
    page,
  }) => {
    test.setTimeout(300000);
    await openCharmHost(page);
    // A square line, 60 px thick, drawn in the test: one traced path of two
    // rings, so two rows, the inner one a Cut out by the drawing's own
    // parity.
    await page.evaluate(async () => {
      const n = 600;
      const canvas = document.createElement('canvas');
      canvas.width = n;
      canvas.height = n;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, n, n);
      ctx.lineWidth = 60;
      ctx.strokeStyle = '#000000';
      ctx.strokeRect(150, 150, 300, 300);
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      window.__testPicture = new File([blob], 'square-line.png', {
        type: 'image/png',
      });
    });
    await page.evaluate(() => {
      const input = document.querySelector('#param-design_file');
      const dt = new DataTransfer();
      dt.items.add(window.__testPicture);
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const control = page.locator('.param-control--file', {
      has: page.locator('#param-design_file'),
    });
    const door = control
      .locator('.svg-prep-status')
      .getByRole('button', { name: 'Open the drawing editor' });
    // A small picture starts converting by itself on a quick machine; a slow
    // one waits for the press (a CI runner can call this 0.36 MP grid "a few
    // seconds" and offer Start, so the door never comes). The trace is the
    // same either way, so the guard presses Start when Start is what is
    // offered. Once a conversion has finished, the door and Convert again are
    // both on screen, so the wait takes the first one that is visible.
    const start = control.locator('.trace-progress-start');
    await expect(door.or(start).filter({ visible: true }).first()).toBeVisible({
      timeout: 120000,
    });
    if (!(await door.isVisible())) await start.click();
    await expect(door).toBeVisible({ timeout: 120000 });
    await door.click();
    const editor = surface(page);
    await expect(editor).toBeVisible({ timeout: 60000 });
    const rows = page.locator('.svg-prep-object');
    await expect(rows).toHaveCount(2, { timeout: 60000 });
    const apply = editor.locator('.svg-prep-footer [data-action="apply"]');
    await expect(apply).toBeEnabled({ timeout: 120000 });

    const before = await measure(page);
    expect(before.boxes).toHaveLength(2);
    const [outer0, inner0] = before.boxes;
    const band0 = (outer0.w - inner0.w) / 2;
    const mm = before.unitsPerMm;
    expect(band0).toBeGreaterThan(0);

    // +0.3 mm on each row, through the row's More panel.
    for (const i of [0, 1]) {
      const row = rows.nth(i);
      await row.locator('.svg-prep-more-btn').click();
      const input = row.locator(`input[name="svg-prep-offset-${i}"]`);
      await expect(input).toBeVisible();
      await input.fill('0.3');
      await input.dispatchEvent('input');
      await input.dispatchEvent('change');
      await expect(apply).toBeDisabled({ timeout: 5000 });
      await expect(apply).toBeEnabled({ timeout: 120000 });
    }

    // The inner ring shrinks by 0.3 mm, so the band is 0.6 mm wider.
    const after = await measure(page);
    expect(after.boxes).toHaveLength(2);
    const [outer1, inner1] = after.boxes;
    const tolerance = 0.06 * mm;
    expect(Math.abs(outer1.w - (outer0.w + 0.6 * mm))).toBeLessThan(tolerance);
    expect(Math.abs(inner1.w - (inner0.w - 0.6 * mm))).toBeLessThan(tolerance);
    const band1 = (outer1.w - inner1.w) / 2;
    expect(Math.abs(band1 - (band0 + 0.6 * mm))).toBeLessThan(tolerance);
    // The 0.05 mm step that suits a hand-drawn line.
    await expect(
      rows.nth(0).locator('input[name="svg-prep-offset-0"]')
    ).toHaveAttribute('step', '0.05');
    await editor.locator('.drawing-editor-close').click();
    await expect(editor).toBeHidden({ timeout: 30000 });
  });
});

// ── Reset, the width box and the bulk bar say what they do ───────────────────
//
// Reset puts roles, offsets and the Layer column back, and its sentence
// names all three; the Design width box, filled by the charm, says where
// the number came from; and the bulk bar's help says its sizes are the box
// around each shape, not the size the shape will print.
test.describe('Reset puts the Layer column back and says so', () => {
  test('a layer, an offset and an Off row all go back on Reset, the sentence names all three, and the width box says where its number came from', async ({
    page,
  }) => {
    test.setTimeout(300000);
    await openCharmHost(page);
    await page.setInputFiles('#param-design_file', LOGO_TRACE);
    const editor = surface(page);
    await expect(editor).toBeVisible({ timeout: 60000 });
    const rows = page.locator('.svg-prep-object');
    await expect
      .poll(() => rows.count(), { timeout: 60000 })
      .toBeGreaterThan(10);
    const apply = editor.locator('.svg-prep-footer [data-action="apply"]');
    await expect(apply).toBeEnabled({ timeout: 240000 });

    // The width box carries the charm's fit box, and says so. The width
    // control waits behind More with the other now-and-then tools.
    const moreBtn = editor.locator('.drawing-editor-more-btn');
    const openMore = async () => {
      if ((await moreBtn.getAttribute('aria-expanded')) !== 'true') {
        await moreBtn.click();
      }
    };
    await openMore();
    const help = editor.locator('.svg-prep-design-width-help');
    await expect(help).toBeVisible();
    await expect(help).toHaveText(
      'The charm sets this from its size. Type a width only to see what would change.'
    );
    const widthInput = editor.locator('.svg-prep-design-width-input');
    await expect(widthInput).toHaveAttribute(
      'aria-describedby',
      await help.getAttribute('id')
    );
    await expect(editor.locator('.svg-prep-bulk-help')).toHaveText(
      'Sizes are the box around each shape at the design width, so a long thin line measures big. ' +
        "Thinner than measures each shape's narrowest part."
    );

    // A stack, an offset and an Off, on three rows.
    const row = rows.nth(3);
    await row.locator('.svg-prep-more-btn').click();
    const layer = row.locator('select[name="svg-prep-choice-3"]');
    // Its first role, which Reset gives back (a Cut out on this logo).
    const first = await layer.inputValue();
    await layer.selectOption('layer-2');
    await expect(layer).toHaveValue('layer-2');
    await expect(editor.locator('.svg-prep-layer-summary')).toContainText(
      'Layers show on the charm after you press Apply.'
    );
    const offset = row.locator('input[name="svg-prep-offset-3"]');
    await offset.fill('0.3');
    await offset.dispatchEvent('input');
    await setRole(rows.nth(4), 'ignore');
    await expect(apply).toBeEnabled({ timeout: 240000 });

    // Reset: the layer select goes back to 1, and the sentence names roles,
    // offsets and layers. Reset waits behind More.
    await openMore();
    await editor
      .locator('.drawing-editor-more-panel [data-action="reset"]')
      .click();
    await expect(layer).toHaveValue(first);
    await expect(offset).toHaveValue('0');
    await expect(rows.nth(4).locator(OFF)).toHaveCount(0);
    await expect(
      editor.locator(
        '.svg-prep-workspace [aria-live="polite"][aria-atomic="true"]'
      )
    ).toHaveText('Roles, offsets and layers reset.');
    await expect(editor.locator('.svg-prep-layer-summary')).toContainText(
      'Every shape starts on layer 1.'
    );
    await expect(apply).toBeEnabled({ timeout: 240000 });

    // The editor with its two new sentences still passes the scan.
    const results = await new AxeBuilder({ page })
      .include('#drawingEditorSurface')
      .analyze();
    expect(
      results.violations,
      JSON.stringify(results.violations, null, 2)
    ).toEqual([]);
    await editor.locator('.drawing-editor-close').click();
    await expect(editor).toBeHidden({ timeout: 30000 });
  });
});

/**
 * The editor before any picture. The door is on the picture's control from
 * the start; behind it the editor says what it takes and offers to choose a
 * file, and the file chosen opens in it.
 */
/**
 * The map purpose: a class per shape, so a line map becomes a plan.
 *
 * The map's own door builds the editor on the sample station, and the test
 * reopens that editor as its host, to read the plan Apply hands over.
 */
test.describe('the map purpose', () => {
  test("by keyboard: Tab to the first row's class, Home for Ignore, Down for Area, Shift+Tab to Apply classes, Enter; the plan comes back and is said", async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await recordAnnouncements(page);
    await page.addInitScript(() => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    });
    await page.goto('/?example=tactile-map&type=drawing');
    await page.waitForSelector('body[data-wasm-ready="true"]', {
      timeout: 240000,
    });
    await page.waitForFunction(
      () =>
        Object.keys(window.stateManager?.getState()?.parameters || {}).length >
        0,
      null,
      { timeout: 120000 }
    );
    // The save-project prompt comes up a moment after the parameters land
    // (the map panel loads as its own chunk first); wait for it rather than
    // glance, or it opens over the door below.
    const notNow = page.getByRole('button', { name: 'Not now', exact: true });
    try {
      await notNow.waitFor({ state: 'visible', timeout: 8000 });
      await notNow.click();
      await notNow.waitFor({ state: 'hidden', timeout: 5000 });
    } catch {
      // No save-project prompt this time.
    }
    // The map's one door, on the sample station.
    await page.locator('#tactileMapSteps-next').click();
    await page.locator('#tactileMapSteps-next').click();
    await page.locator('#tactileMapEditDrawing').click();
    await expect(
      page.locator('#drawingEditorSurface .drawing-editor').first()
    ).toHaveAttribute('data-purpose', 'map', { timeout: 60000 });

    const rows = await page.evaluate(async () => {
      const editor = document.getElementById(
        'drawingEditorSurface'
      ).__forgeDrawingEditor;
      const { analyzeSvg } = await import('/src/js/svg-preparer.js');
      const svg = await (
        await fetch('/examples/tactile-map/sample_station.svg')
      ).text();
      window.__mapPlan = null;
      editor.open(svg, analyzeSvg(svg), {
        purpose: 'map',
        onApply: (plan) => {
          window.__mapPlan = plan;
        },
        onKeepOriginal: () => {},
      });
      return document.querySelectorAll('#drawingEditorSurface .svg-prep-object')
        .length;
    });
    expect(rows).toBeGreaterThan(1);
    await expect(
      page.locator('#drawingEditorSurface .drawing-editor').first()
    ).toHaveAttribute('data-purpose', 'map');
    const selects = page.locator(
      '#drawingEditorSurface .drawing-editor-class-select'
    );
    await expect(selects).toHaveCount(rows);
    await expect(
      page.locator('#drawingEditorSurface .svg-prep-role-group').first()
    ).toBeHidden();
    // The menu stands at the app's target floor for this pointer: 44 px on
    // touch, the desktop density's floor on a fine pointer (the role switches
    // it replaces are the same height).
    const floor = await page.evaluate(() =>
      parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue(
          '--size-touch-target'
        )
      )
    );
    expect(floor).toBeGreaterThanOrEqual(36);
    const box = await selects.first().boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(floor);

    // Keyboard only, from the editor's title: Tab until the first row's menu.
    await page.evaluate(() =>
      document
        .querySelector('#drawingEditorSurface .drawing-editor-title')
        .focus()
    );
    let landed = false;
    for (let i = 0; i < 80 && !landed; i++) {
      await page.keyboard.press('Tab');
      landed = await page.evaluate(() =>
        document.activeElement?.classList.contains(
          'drawing-editor-class-select'
        )
      );
    }
    expect(landed).toBe(true);
    // Ignore first, then the classes from A to Z: Area is one step down.
    await page.keyboard.press('Home');
    await expect(selects.first()).toHaveValue('ignore');
    await page.keyboard.press('ArrowDown');
    await expect(selects.first()).toHaveValue('area');

    const mark = await announcementMark(page);
    let onApply = false;
    for (let i = 0; i < 120 && !onApply; i++) {
      await page.keyboard.press('Shift+Tab');
      onApply = await page.evaluate(() =>
        document.activeElement?.classList.contains('drawing-editor-apply')
      );
    }
    expect(onApply).toBe(true);
    await page.keyboard.press('Enter');
    await expect
      .poll(
        () => page.evaluate(() => window.__mapPlan?.regions?.length ?? null),
        { timeout: 30000 }
      )
      .toBe(rows);
    const plan = await page.evaluate(() => window.__mapPlan);
    expect(plan.regions[0].class).toBe('area');
    expect(plan.regions.filter((r) => r.class !== 'ignore')).toHaveLength(1);
    expect(plan.regions[0].rings.length).toBeGreaterThanOrEqual(1);
    // The preview the app redraws as the editor closes may be said in the
    // same message, so the sentence is looked for inside the write.
    const sentence = new RegExp(
      `Map plan updated: 1 feature, ${rows - 1} ignored\\.`
    );
    const writes = await writesOf(page, mark, sentence);
    expect(writes.length).toBeGreaterThanOrEqual(1);
    await expect(surface(page)).toBeHidden();
  });
});

// The map purpose's picture, through the plates panel's own door: the shapes
// drawn on the region canvas, named under the arrow keys, and a click on a
// shape opening its row's Class menu. Before the fix the stage showed the
// relief purpose's result pane, empty for the panel's levels file.
test.describe('the map purpose on its canvas', () => {
  test('the door shows the drawing on the canvas; Home and ArrowRight name the shapes; a click chooses the row of the shape', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await page.addInitScript(() => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    });
    await page.goto('/?example=tactile-map&type=drawing');
    await expect(page.locator('#tactileMapPanel')).toBeVisible({
      timeout: 60000,
    });
    const notNow = page.locator('#saveProjectNotNow');
    try {
      await notNow.waitFor({ state: 'visible', timeout: 5000 });
      await notNow.click();
    } catch {
      // no prompt
    }
    const drawing =
      '<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="100mm" viewBox="0 0 200 100">' +
      '<rect x="10" y="10" width="60" height="30"/>' +
      '<circle cx="120" cy="50" r="15"/>' +
      '<rect x="160" y="70" width="20" height="20"/>' +
      '</svg>';
    await page.setInputFiles('#param-map_file', {
      name: 'three.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(drawing),
    });
    await expect(page.locator('#tactileMapDrawingHeld')).toHaveText(
      'Your drawing: three.svg, 3 shapes.',
      { timeout: 30000 }
    );
    await goToStep(page, 3);
    await page.locator('#tactileMapEditDrawing').click();
    await expect(
      page.locator('#drawingEditorSurface .drawing-editor').first()
    ).toHaveAttribute('data-purpose', 'map', { timeout: 60000 });

    const canvas = page.locator('#drawingEditorSurface .drawing-editor-canvas');
    await expect(canvas).toBeVisible();
    expect((await canvas.boundingBox()).width).toBeGreaterThanOrEqual(200);
    const paths = page.locator(
      '#drawingEditorSurface .drawing-editor-canvas-svg [data-layer="regions"] path'
    );
    await expect(paths).toHaveCount(3);
    await expect(
      page.locator('#drawingEditorSurface .svg-prep-previews')
    ).toBeHidden();

    // The keyboard: the canvas has the focus after a click on its empty
    // ground; Home names the first shape, ArrowRight the next.
    const svg = page.locator(
      '#drawingEditorSurface .drawing-editor-canvas-svg'
    );
    await svg.click({ position: { x: 4, y: 4 } });
    await page.keyboard.press('Home');
    const statusLine = page.locator(
      '#drawingEditorSurface .drawing-editor-status'
    );
    await expect(statusLine).toHaveText(/, Shape as drawn, floor level\.$/);
    const first = await statusLine.textContent();
    await page.keyboard.press('ArrowRight');
    await expect(statusLine).toHaveText(/, Shape as drawn, floor level\.$/);
    expect(await statusLine.textContent()).not.toBe(first);

    // A click on a shape: its row takes the focus, chosen.
    await paths.nth(1).click({ force: true });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const el = document.activeElement;
          return el?.classList.contains('svg-prep-object--selected')
            ? el.querySelector('.drawing-editor-class-select')?.dataset.original
            : null;
        })
      )
      .toBe('1');

    // The Hand tool: a drag moves the picture (the viewBox's origin shifts).
    const hand = page.locator(
      '#drawingEditorSurface .drawing-editor-tool[data-tool="hand"]'
    );
    await expect(hand).toBeVisible();
    await expect(
      page.locator(
        '#drawingEditorSurface .drawing-editor-tool[data-tool="paint"]'
      )
    ).toBeHidden();
    await hand.click();
    await expect(svg).toHaveAttribute('data-tool', 'hand');
    const before = await svg.getAttribute('viewBox');
    const box = await svg.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      box.x + box.width / 2 + 80,
      box.y + box.height / 2 + 40,
      {
        steps: 8,
      }
    );
    await page.mouse.up();
    expect(await svg.getAttribute('viewBox')).not.toBe(before);
  });
});

// Choose several: a plan of many shapes, classed a set at a time. Pressed for
// real in both windows: on the short phone the list's sheet is hardly taller
// than the bar, which stuck to its top and took every press meant for a row.
test.describe('the map purpose on a drawing of twelve rooms', () => {
  const SHAPES = 12;
  const ROOMS =
    '<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="100mm" viewBox="0 0 200 100">' +
    Array.from(
      { length: SHAPES },
      (_, i) =>
        `<rect x="${10 + (i % 4) * 48}" y="${8 + Math.floor(i / 4) * 32}" width="30" height="20"/>`
    ).join('') +
    '</svg>';
  /** The editor on a drawing of twelve rooms, as a map from a drawing. */
  async function openRooms(page, { width, height }) {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    });
    await page.goto('/?example=tactile-map&type=drawing');
    await expect(page.locator('#tactileMapPanel')).toBeAttached({
      timeout: 60000,
    });
    const notNow = page.locator('#saveProjectNotNow');
    try {
      await notNow.waitFor({ state: 'visible', timeout: 5000 });
      await notNow.click();
    } catch {
      // no prompt
    }
    const drawer = page.locator('#mobileDrawerToggle');
    if (
      (await drawer.isVisible()) &&
      (await drawer.getAttribute('aria-expanded')) === 'false'
    ) {
      await drawer.click();
    }
    await page.setInputFiles('#param-map_file', {
      name: 'rooms.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(ROOMS),
    });
    await expect(page.locator('#tactileMapDrawingHeld')).toHaveText(
      'Your drawing: rooms.svg, 12 shapes.',
      { timeout: 30000 }
    );
    await goToStep(page, 3);
    await page.locator('#tactileMapEditDrawing').click();
    const editor = page.locator('#drawingEditorSurface');
    await expect(editor.locator('.drawing-editor').first()).toHaveAttribute(
      'data-purpose',
      'map',
      { timeout: 60000 }
    );
    const toggle = editor.locator('.drawing-editor-panel-toggle');
    const setPanel = async (open) => {
      if ((await toggle.getAttribute('aria-expanded')) !== String(open))
        await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', String(open));
    };
    return { editor, setPanel };
  }

  for (const [width, height] of [
    [1280, 720],
    [412, 810],
  ]) {
    test(`at ${width} x ${height}: ticked in the list, pressed and boxed on the picture, then one class and one Undo`, async ({
      page,
    }) => {
      test.setTimeout(300_000);
      const { editor, setPanel } = await openRooms(page, { width, height });
      await setPanel(true);
      const several = editor.getByRole('button', { name: 'Choose several' });
      await several.click();
      await expect(several).toHaveAttribute('aria-pressed', 'true');
      const bar = editor.locator('.drawing-editor-choose-bar');
      const count = bar.locator('legend');
      const checks = editor.locator('.drawing-editor-choose-check input');
      await expect(checks).toHaveCount(SHAPES);
      await checks.nth(0).click();
      await checks.nth(1).click();
      await expect(count).toHaveText(`2 of ${SHAPES} shapes chosen.`);

      // Up the list from its last row, what has the focus is in sight, not
      // under the bar. A row can be taller than the phone's whole list, so
      // any part of it will do.
      await checks.nth(SHAPES - 1).focus();
      for (let i = 0; i < 3 * (SHAPES - 1); i += 1) {
        await page.keyboard.press('Shift+Tab');
        await expect
          .poll(
            () =>
              page.evaluate(() => {
                const el = document.activeElement;
                const r = el.getBoundingClientRect();
                for (let y = r.top + 1; y < r.bottom; y += 4) {
                  const x = r.x + Math.min(r.width / 2, 20);
                  if (el.contains(document.elementFromPoint(x, y))) return true;
                }
                return el.className;
              }),
            { timeout: 3000 }
          )
          .toBe(true);
      }

      await setPanel(false);
      const region = (i) =>
        editor.locator(`[data-layer="regions"] [data-region="${i}"]`);
      await region(2).click({ force: true });
      const status = editor.locator('.drawing-editor-status');
      await expect(status).toHaveText(/ chosen, 3 of 12\.$/);
      await region(2).click({ force: true });
      await expect(status).toHaveText(/ not chosen, 2 of 12\.$/);
      await editor.locator('.drawing-editor-tool[data-tool="marquee"]').click();
      const from = await region(1).boundingBox();
      const to = await region(6).boundingBox();
      await page.mouse.move(from.x - 4, from.y - 4);
      await page.mouse.down();
      await page.mouse.move(to.x + to.width + 4, to.y + to.height + 4, {
        steps: 8,
      });
      await page.mouse.up();
      // Shapes 1, 2, 5 and 6 are in the box; 0 and 1 were ticked already.
      await expect(status).toHaveText('5 of 12 shapes chosen.');

      await setPanel(true);
      await editor
        .getByLabel('Class for the chosen shapes')
        .selectOption('wall');
      // From the top of the list: lower down, a row half under the bar that
      // stays in sight reads as a target too small to press.
      await editor.locator('.drawing-editor-panel').evaluate((list) => {
        list.scrollTop = 0;
      });
      const axe = await new AxeBuilder({ page })
        .include('#drawingEditorSurface')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(axe.violations).toEqual([]);
      await bar.getByRole('button', { name: 'Set class' }).click();
      await expect(status).toHaveText('5 shapes set to Wall.');
      await expect(count).toHaveText(`0 of ${SHAPES} shapes chosen.`);
      const classes = () =>
        editor
          .locator('.drawing-editor-class-select')
          .evaluateAll((all) => all.map((s) => s.value));
      const walls = [0, 1, 2, 5, 6];
      expect(await classes()).toEqual(
        Array.from({ length: SHAPES }, (_, i) =>
          walls.includes(i) ? 'wall' : 'area'
        )
      );
      await editor.getByRole('button', { name: 'Undo', exact: true }).click();
      expect(await classes()).toEqual(Array(SHAPES).fill('area'));
      await several.click();
      await expect(bar).toBeHidden();
      await expect(checks).toHaveCount(0);
    });

    test(`at ${width} x ${height}: a crop and its undo keep every class, and a millimeter stays one`, async ({
      page,
    }) => {
      test.setTimeout(300_000);
      const { editor, setPanel } = await openRooms(page, { width, height });
      await setPanel(true);
      const selects = editor.locator('.drawing-editor-class-select');
      await expect(selects).toHaveCount(SHAPES);
      const classes = () =>
        selects.evaluateAll((all) => all.map((s) => s.value));
      for (const [row, value] of [
        [0, 'stairs'],
        [2, 'wall'],
        [6, 'ignore'],
      ])
        await selects.nth(row).selectOption(value);
      const status = editor.locator('.drawing-editor-status');
      const crop = editor.locator('.drawing-editor-crop-btn');
      const undoCrop = editor.locator('.drawing-editor-undo-crop');
      await expect(undoCrop).toBeHidden();
      const saveHalf = async () => {
        await crop.click();
        const view = editor.locator('.drawing-editor-crop');
        await expect(
          view.getByText('The shapes that stay keep their class.')
        ).toBeVisible();
        await view.locator('.slider-spinbox[data-inset="left"]').fill('50');
        await view.locator('[data-action="save-crop"]').click();
        await expect(status).toHaveText('Cropped. 6 shapes.');
      };

      await saveHalf();
      await expect(crop).toBeFocused();
      await setPanel(true);
      expect(await classes()).toEqual([
        'wall',
        'area',
        'ignore',
        'area',
        'area',
        'area',
      ]);
      await undoCrop.focus();
      await page.keyboard.press('Enter');
      await expect(status).toHaveText('Crop undone. 12 shapes.');
      await expect(undoCrop).toBeHidden();
      await expect(crop).toBeFocused();
      const whole = Array(SHAPES).fill('area');
      expect(await classes()).toEqual(
        Object.assign([...whole], { 0: 'stairs', 2: 'wall', 6: 'ignore' })
      );

      await saveHalf();
      await editor.getByRole('button', { name: 'Apply classes' }).click();
      await expect(editor).toBeHidden();
      // The right half of a drawing 200 mm wide.
      await expect(page.locator('#tactileMapDrawingWidth')).toHaveValue('100');
      await expect(page.locator('#tactileMapDrawingHeld')).toHaveText(
        'Your drawing: rooms.svg, 6 shapes.',
        { timeout: 60000 }
      );
      await page.locator('#tactileMapEditDrawing').click();
      await expect(editor).toBeVisible();
      await expect(selects).toHaveCount(6);
      await expect(undoCrop).toBeVisible();
    });
  }
});

// The map purpose paints in the charm customizer's colors: a shape takes its
// class's level (floor blue, symbol orange, top yellow-green) with a light edge
// that reads on the dark ground, and a shape with no class is hatched. Before
// the fix every shape was a thin gray outline, its filled areas 1.08:1 against
// the ground in Forge dark. Read from the pixels, not from computed styles.
test.describe('the map purpose in color', () => {
  const lum = ([r, g, b]) => {
    const f = (v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const contrast = (a, b) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

  test("in Forge dark each class takes its level's color with an edge that reads on the ground, a shape with no class is hatched, and a legend names the looks", async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await page.addInitScript(() => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
      localStorage.setItem('openscad-forge-theme', 'dark');
    });
    await page.goto('/?example=tactile-map&type=drawing');
    await expect(page.locator('#tactileMapPanel')).toBeVisible({
      timeout: 60000,
    });
    const notNow = page.locator('#saveProjectNotNow');
    try {
      await notNow.waitFor({ state: 'visible', timeout: 5000 });
      await notNow.click();
    } catch {
      // no prompt
    }
    const drawing =
      '<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="100mm" viewBox="0 0 200 100">' +
      '<rect x="10" y="10" width="60" height="30"/>' +
      '<rect x="100" y="35" width="40" height="30"/>' +
      '<rect x="160" y="70" width="20" height="20"/>' +
      '</svg>';
    await page.setInputFiles('#param-map_file', {
      name: 'three.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(drawing),
    });
    await expect(page.locator('#tactileMapDrawingHeld')).toHaveText(
      'Your drawing: three.svg, 3 shapes.',
      { timeout: 30000 }
    );
    await goToStep(page, 3);
    await page.locator('#tactileMapEditDrawing').click();
    await expect(
      page.locator('#drawingEditorSurface .drawing-editor').first()
    ).toHaveAttribute('data-purpose', 'map', { timeout: 60000 });
    const paths = page.locator(
      '#drawingEditorSurface .drawing-editor-canvas-svg [data-layer="regions"] path'
    );
    await expect(paths).toHaveCount(3);
    // By key: the canvas stacks the shapes by level, so their order on the
    // page is not the drawing's.
    const region = (key) =>
      page.locator(
        `#drawingEditorSurface .drawing-editor-canvas-svg [data-layer="regions"] path[data-region="${key}"]`
      );
    const classOf = (i) =>
      page.locator(
        `#drawingEditorSurface .drawing-editor-class-select[data-original="${i}"]`
      );
    await expect(classOf(0)).toHaveValue('area');
    await classOf(1).selectOption('landmark');
    await classOf(2).selectOption('ignore');

    const svg = page.locator(
      '#drawingEditorSurface .drawing-editor-canvas-svg'
    );
    await page.mouse.move(0, 0);
    const box = await svg.boundingBox();
    const png = PNG.sync.read(await svg.screenshot());
    const scale = png.width / box.width;
    const at = (cssX, cssY) => {
      const x = Math.round((cssX - box.x) * scale);
      const y = Math.round((cssY - box.y) * scale);
      const i = (png.width * y + x) * 4;
      return [png.data[i], png.data[i + 1], png.data[i + 2]];
    };
    const ground = at(box.x + 3, box.y + 3);

    for (const [key, hue] of [
      [0, [0x1f, 0x5f, 0xa8]],
      [1, [0xe0, 0x7a, 0x1f]],
    ]) {
      const r = await region(key).boundingBox();
      const cy = r.y + r.height / 2;
      const inside = at(r.x + r.width / 2, cy);
      expect(near(inside, hue), `shape ${key} inside ${inside}`).toBeLessThan(
        40
      );
      // Across the shape's left side, from the ground into the fill: some
      // pixel on the way stands at 3:1 or more against the ground.
      let best = 1;
      for (let x = r.x - 6; x <= r.x + 3; x += 1 / scale) {
        best = Math.max(best, contrast(at(x, cy), ground));
      }
      expect(best, `shape ${key} edge`).toBeGreaterThanOrEqual(3);
    }

    await expect(region(2)).toHaveAttribute('data-look', 'off-area');
    const legend = page.locator(
      '#drawingEditorSurface .drawing-editor-map-legend'
    );
    await expect(legend).toBeVisible();
    // The four looks and the chosen ring, always there.
    await expect(legend.locator('li:not([hidden])')).toHaveCount(5);

    // The crop view: dark ink reads on the part that stays and on the part
    // that goes, and the two parts read apart.
    const surface = page.locator('#drawingEditorSurface');
    await surface.locator('.drawing-editor-crop-btn').click();
    const view = surface.locator('.drawing-editor-crop');
    await view.locator('.slider-spinbox[data-inset="right"]').fill('45');
    await page.mouse.move(0, 0);
    const picture = view.locator('.drawing-editor-crop-picture svg');
    await picture.scrollIntoViewIfNeeded();
    const shown = PNG.sync.read(await picture.screenshot());
    const spots = await picture.evaluate(
      (svgEl, points) => {
        const m = svgEl.getScreenCTM();
        const r = svgEl.getBoundingClientRect();
        return points.map(([x, y]) => [
          (m.a * x + m.e - r.x) / r.width,
          (m.d * y + m.f - r.y) / r.height,
        ]);
      },
      [
        [40, 25],
        [40, 70],
        [170, 80],
        [170, 40],
      ]
    );
    const [inkKept, kept, inkGone, gone] = spots.map(([fx, fy]) => {
      const x = Math.round(fx * shown.width);
      const y = Math.round(fy * shown.height);
      const i = (shown.width * y + x) * 4;
      return [shown.data[i], shown.data[i + 1], shown.data[i + 2]];
    });
    expect(contrast(inkKept, kept), 'the part kept').toBeGreaterThan(3);
    expect(contrast(inkGone, gone), 'the part cut off').toBeGreaterThan(3);
    expect(contrast(kept, gone), 'the two parts').toBeGreaterThan(3);
  });
});

// A map from a drawing as its steps ask for it: the tile's own Map file
// control in the first step, the drawing's real width in the second, the
// classes in the editor in the third, and the plates after.
test.describe('a map from your drawing, step by step', () => {
  test('the drawing chosen in step 1, its width typed in step 2, its shapes classed in step 3, and the plates follow', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await page.addInitScript(() => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    });
    await page.goto('/?example=tactile-map');
    await expect(page.locator('#tactileMapChooser')).toBeVisible({
      timeout: 60000,
    });
    const notNow = page.locator('#saveProjectNotNow');
    try {
      await notNow.waitFor({ state: 'visible', timeout: 6000 });
      await notNow.click();
      await notNow.waitFor({ state: 'hidden', timeout: 5000 });
    } catch {
      // No save-project prompt this time.
    }
    await page.locator('#tactileMapType-drawing').check();
    await page.locator('#tactileMapChooserNext').click();
    const heading = page.locator('#tactileMapSteps-heading');
    const next = page.locator('#tactileMapSteps-next');
    await expect(heading).toHaveText('Step 1 of 5: Choose the drawing');

    // The tile's own control stands in the step, and only there.
    const one = page.locator('#tactileMapSteps-step-1');
    await expect(
      one.getByRole('button', { name: 'Choose file for Map file' })
    ).toBeVisible();
    await expect(page.locator('#param-map_file')).toHaveCount(1);
    await expect(
      page.locator('#parametersContainer #param-map_file')
    ).toHaveCount(0);
    // A drawing at 340 x 240 mm whose shapes, a 300 x 2 mm bar and a
    // 20 x 20 mm square at the far corner, span 300 x 200 mm.
    const drawing =
      '<svg xmlns="http://www.w3.org/2000/svg" width="340mm" height="240mm" viewBox="0 0 340 240">' +
      '<rect x="20" y="20" width="300" height="2"/>' +
      '<rect x="300" y="200" width="20" height="20"/>' +
      '</svg>';
    await one.locator('#param-map_file').setInputFiles({
      name: 'station.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(drawing),
    });
    await expect(page.locator('#tactileMapDrawingHeld')).toHaveText(
      'Your drawing: station.svg, 2 shapes.',
      { timeout: 30000 }
    );
    // One door into the editor, step 3's: the control's own stays out.
    await expect(
      one.getByRole('button', { name: 'Open the drawing editor' })
    ).toHaveCount(0);
    // The drawing is on the map as it is drawn, and the preview of it gives
    // no warnings.
    await expect
      .poll(
        () =>
          page.evaluate(
            () => window.stateManager?.getState()?.parameters?.map_file_kind
          ),
        { timeout: 15000 }
      )
      .toBe('levels');
    await previewSettled(page);
    await expect(page.locator('#echoDrawerLabel')).not.toContainText('warning');

    await next.click();
    await expect(heading).toHaveText("Step 2 of 5: The drawing's real width");
    const width = page.locator('#tactileMapDrawingWidth');
    await expect(width).toHaveValue('340');
    // Half as wide: the shapes span 150 x 100 mm, the map 1 mm (half a
    // wall) around them, and the sheet's 10 mm band around that.
    await width.fill('170');
    await width.blur();

    await next.click();
    await expect(heading).toHaveText('Step 3 of 5: Class the shapes');
    await page.locator('#tactileMapEditDrawing').click();
    await expect(
      page.locator('#drawingEditorSurface .drawing-editor').first()
    ).toHaveAttribute('data-purpose', 'map', { timeout: 60000 });
    const selects = page.locator(
      '#drawingEditorSurface .drawing-editor-class-select'
    );
    await expect(selects).toHaveCount(2);
    await selects.nth(0).selectOption('wall');
    await selects.nth(1).selectOption('area');
    await page.locator('#drawingEditorSurface .drawing-editor-apply').click();
    await expect(page.locator('#drawingEditorSurface')).toBeHidden();

    await next.click();
    await expect(heading).toHaveText('Step 4 of 5: Apply classes');
    await next.click();
    await expect(heading).toHaveText('Step 5 of 5: Check and print');
    await expect(page.locator('#tactileMapSummary')).toHaveText(
      /^One plate of 172 x 122 mm; the whole map fits\. The key: (one piece|\d+ pieces) on (one bed|\d+ beds)\.$/,
      { timeout: 10000 }
    );
    await expect(page.locator('#param-map_width_mm-spinbox')).toHaveValue(
      '172',
      { timeout: 10000 }
    );
  });
});

test.describe('the drawing editor without a picture', () => {
  const STAR = path.join(
    process.cwd(),
    'public',
    'examples',
    'q-charm',
    'star.svg'
  );

  test('the door is there before a picture; the editor asks for one, and the one chosen opens in it', async ({
    page,
  }) => {
    test.setTimeout(300000);
    await page.addInitScript(() => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    });
    await page.goto('/');
    await page.waitForSelector('body[data-wasm-ready="true"]', {
      timeout: 240000,
    });
    await page.selectOption('#charmVariantSelect', 'q-charm');
    await page.click('#openCharmMakerBtn');
    await page.waitForFunction(
      () =>
        Object.keys(window.stateManager?.getState()?.parameters || {}).length >
        0,
      null,
      { timeout: 120000 }
    );
    for (let i = 0; i < 2; i++) {
      const notNow = page.getByRole('button', { name: 'Not now', exact: true });
      if (await notNow.isVisible().catch(() => false)) {
        await notNow.click();
        await page.waitForTimeout(300);
      }
    }
    await page.evaluate(() => {
      let d = document.querySelector('#param-design_file')?.closest('details');
      while (d) {
        d.open = true;
        d = d.parentElement?.closest('details');
      }
    });

    const control = page.locator('.file-upload-container', {
      has: page.locator('#param-design_file'),
    });
    const door = control.getByRole('button', {
      name: 'Open the drawing editor',
    });
    await expect(door).toBeVisible({ timeout: 60000 });
    await door.click();

    await expect(surface(page)).toBeVisible({ timeout: 60000 });
    await expect(surface(page).locator('.drawing-editor-empty p')).toHaveText(
      'Choose a picture to draw with: an SVG or DXF drawing, or a PNG or JPG photo.'
    );
    // Escape closes it like any editor, and focus is back on the door.
    await page.keyboard.press('Escape');
    await expect(surface(page)).toBeHidden({ timeout: 30000 });
    await expect(door).toBeFocused();
    await door.click();
    await expect(surface(page)).toBeVisible({ timeout: 60000 });
    const choose = surface(page).getByRole('button', {
      name: 'Choose a picture',
    });
    await expect(choose).toBeVisible();
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      choose.click(),
    ]);
    await chooser.setFiles(STAR);

    await expect(page.locator('.svg-prep-result-pane svg').first()).toBeVisible(
      { timeout: 90000 }
    );
    await expect(surface(page).locator('.drawing-editor-empty')).toBeHidden();
    // With a drawing in it, the control's own door is the card's again.
    await expect(door).toHaveCount(1);
  });
});

// The route tool on a draft from OpenStreetMap: Walk this by keyboard and by
// mouse, the segments joining where they meet, and Apply handing the panel
// one Route feature.
test.describe('the route tool', () => {
  const OVERPASS = readFileSync(
    'tests/fixtures/tactile-map/overpass-20.json',
    'utf8'
  );
  const PLACE = {
    place_id: 1,
    lat: '47.6067',
    lon: '-122.3327',
    type: 'library',
    importance: 0.5,
    display_name:
      'The Seattle Public Library - Central Library, 1000, 4th Avenue, Seattle, King County, Washington, 98104, United States',
  };

  test('Walk this by keyboard and by mouse joins touching sidewalks; Apply gives the panel one Route feature', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await page.addInitScript(() => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    });
    await page.route('https://nominatim.openstreetmap.org/search*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify([PLACE]),
      })
    );
    // The map tiles refuse, so the pull reaches the routed Overpass answer.
    await page.route('https://tiles.openstreetmap.us/**', (route) =>
      route.fulfill({
        status: 503,
        headers: { 'access-control-allow-origin': '*' },
        body: '',
      })
    );
    await page.route('https://overpass-api.de/api/interpreter', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: OVERPASS,
      })
    );
    await page.goto('/?example=tactile-map&type=place');
    await expect(page.locator('#tactileMapPanel')).toBeVisible({
      timeout: 60000,
    });
    const notNow = page.locator('#saveProjectNotNow');
    try {
      await notNow.waitFor({ state: 'visible', timeout: 5000 });
      await notNow.click();
    } catch {
      // no prompt
    }
    await page.locator('#tactileMapAddress').fill('1000 4th Ave, Seattle');
    await page.locator('#tactileMapSearch').click();
    await page.locator('#tactileMapPlace1').check();
    await goToStep(page, 4);
    await page.locator('#tactileMapMake').click();
    await expect(
      page.locator('#drawingEditorSurface .drawing-editor').first()
    ).toHaveAttribute('data-purpose', 'map', { timeout: 60000 });
    const statusLine = page.locator(
      '#drawingEditorSurface .drawing-editor-status'
    );
    const paths = page.locator(
      '#drawingEditorSurface .drawing-editor-canvas-svg [data-layer="regions"] path'
    );
    // One shape per feature in the data, the off ones too: the fixture's 20
    // drawn features, its bakery, and You are here, off until placed.
    await expect(paths).toHaveCount(22);
    const region = (key) =>
      page.locator(
        `#drawingEditorSurface .drawing-editor-canvas-svg [data-layer="regions"] path[data-region="${key}"]`
      );
    // The editor lists what is on first, then what is off, curbs last within
    // each, the plan's order kept inside a group: a plan feature's row.
    const rowOf = (planIndex) =>
      page.evaluate((i) => {
        const fs =
          document.getElementById('tactileMapPanel').__forgeMapPanel.plan
            .features;
        const rank = (f) =>
          (f.on === false ? 2 : 0) + (f.class === 'curb' ? 1 : 0);
        const order = fs
          .map((_, k) => k)
          .sort((a, b) => rank(fs[a]) - rank(fs[b]) || a - b);
        return order.indexOf(i);
      }, planIndex);
    // The first sidewalk is on, so it is the first row too.
    expect(await rowOf(0)).toBe(0);

    // By keyboard: the tool, then Home on the canvas and Enter.
    const walk = page.locator(
      '#drawingEditorSurface .drawing-editor-tool[data-tool="route"]'
    );
    await expect(walk).toHaveText('Walk this');
    await walk.focus();
    await page.keyboard.press('Space');
    await expect(walk).toHaveAttribute('aria-pressed', 'true');
    await expect(statusLine).toHaveText(
      'Click the sidewalks in the order you walk them. Each one joins the route.'
    );
    const svg = page.locator(
      '#drawingEditorSurface .drawing-editor-canvas-svg'
    );
    await svg.click({ position: { x: 4, y: 4 } });
    await page.keyboard.press('Home');
    await page.keyboard.press('Enter');
    await expect(statusLine).toHaveText(
      /^1 segment on the route, \d+ m long\.$/
    );

    // By mouse: the connector that meets the first sidewalk's east end (the
    // tenth sidewalk of the fixture lies past the map and is clipped away, so
    // the connector is region 9), then the second sidewalk it reaches, which
    // joins reversed.
    await region(await rowOf(9)).click({ force: true });
    await expect(statusLine).toHaveText(
      /^2 segments on the route, \d+ m long\.$/
    );
    await region(await rowOf(1)).click({ force: true });
    await expect(statusLine).toHaveText(
      /^3 segments on the route, \d+ m long\.$/
    );
    // A sidewalk that touches nothing on the route.
    await region(await rowOf(5)).click({ force: true });
    await expect(statusLine).toHaveText(
      'That segment does not touch the route yet. Pick the one between them first.'
    );

    await page.locator('#drawingEditorSurface .drawing-editor-apply').click();
    await expect(page.locator('#drawingEditorSurface')).toBeHidden();
    const routes = await page.evaluate(() => {
      const plan =
        document.getElementById('tactileMapPanel').__forgeMapPanel.plan;
      return plan.features
        .filter((f) => f.class === 'route')
        .map((f) => ({ id: f.id, on: f.on, n: f.points.length }));
    });
    expect(routes).toEqual([{ id: 'route-1', on: true, n: 4 }]);
  });
});

// ── The shapes list ends above the messages bar ──────────────────────────
//
// The collapsed OpenSCAD Messages bar lies over the foot of the preview the
// editor stands in. The editor keeps a band at its foot as tall as that
// overlap, so a row scrolled to the panel's end has its switches whole above
// the bar instead of half under it.
test.describe('the shapes list ends above the messages bar', () => {
  test('at 1280 x 720 the last row sits above the collapsed bar', async ({
    page,
  }) => {
    test.setTimeout(480000);
    await openCharmHost(page);
    await page.setInputFiles('#param-design_file', LOGO_TRACE);
    const editor = surface(page);
    await expect(editor).toBeVisible({ timeout: 60000 });
    const rows = page.locator('.svg-prep-object');
    await expect
      .poll(() => rows.count(), { timeout: 60000 })
      .toBeGreaterThan(10);
    // The charm's render has printed its echo lines by now, so the bar is
    // up; without it there is nothing to keep clear of.
    const bar = page.locator('#echoDrawer.visible #echoDrawerToggle');
    await expect(bar).toBeVisible({ timeout: 60000 });
    await page.waitForTimeout(500);
    const m = await page.evaluate(() => {
      const panel = document.querySelector('.drawing-editor-panel');
      panel.scrollTop = panel.scrollHeight;
      const list = panel.querySelectorAll('.svg-prep-object');
      const last = list[list.length - 1].getBoundingClientRect();
      const bar = document
        .getElementById('echoDrawerToggle')
        .getBoundingClientRect();
      const root = document
        .querySelector('#drawingEditorSurface .drawing-editor')
        .getBoundingClientRect();
      return {
        lastBottom: Math.round(last.bottom),
        panelBottom: Math.round(panel.getBoundingClientRect().bottom),
        barTop: Math.round(bar.top),
        rootBottom: Math.round(root.bottom),
        foot: getComputedStyle(
          document.querySelector('#drawingEditorSurface .drawing-editor')
        )
          .getPropertyValue('--drawing-editor-foot')
          .trim(),
      };
    });
    // The bar is over the editor's foot, and the band is its overlap.
    expect(m.barTop, JSON.stringify(m)).toBeLessThan(m.rootBottom);
    expect(m.foot, JSON.stringify(m)).toBe(`${m.rootBottom - m.barTop}px`);
    expect(m.panelBottom, JSON.stringify(m)).toBeLessThanOrEqual(m.barTop);
    expect(m.lastBottom, JSON.stringify(m)).toBeLessThanOrEqual(m.barTop);
  });
});

// ── The picture holds still when the messages bar comes and goes ─────────
//
// The bar arrives with the first render, often while the picture is in use,
// and the band above it changes only the picture's foot: the picture keeps
// its top and its zoom, so a shape stays where the person sees it.
test.describe('the picture holds still when the messages bar comes and goes', () => {
  test('at 1280 x 720 a shape in the charm picture keeps its place and its size', async ({
    page,
  }) => {
    test.setTimeout(480000);
    await openCharmHost(page);
    await page.setInputFiles('#param-design_file', LOGO_TRACE);
    const editor = surface(page);
    await expect(editor).toBeVisible({ timeout: 60000 });
    await expect
      .poll(() => page.locator('.svg-prep-object').count(), { timeout: 60000 })
      .toBeGreaterThan(10);
    await expect(
      page.locator('#echoDrawer.visible #echoDrawerToggle')
    ).toBeVisible({ timeout: 60000 });
    // When the first combine lands the sentence above the picture shortens,
    // which moves the picture's top: a new size of another kind.
    await expect(
      editor.locator('.svg-prep-footer [data-action="apply"]')
    ).toBeEnabled({ timeout: 180000 });
    const read = () =>
      page.evaluate(() => {
        const box = (el) => {
          const r = el.getBoundingClientRect();
          return [r.x, r.y, r.width, r.height].map(
            (v) => Math.round(v * 10) / 10
          );
        };
        const root = document.querySelector(
          '#drawingEditorSurface .drawing-editor'
        );
        return {
          foot: getComputedStyle(root)
            .getPropertyValue('--drawing-editor-foot')
            .trim(),
          shape: box(
            [
              ...document.querySelectorAll(
                '#drawingEditorSurface .svg-prep-result-pane svg path'
              ),
            ].find((p) => p.getBoundingClientRect().width > 0)
          ),
          picture: box(
            document.querySelector(
              '#drawingEditorSurface .svg-prep-result-pane svg'
            )
          ),
        };
      });
    const settled = async (foot) => {
      await expect.poll(async () => (await read()).foot).toBe(foot);
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r))
          )
      );
      return read();
    };
    await expect.poll(async () => (await read()).foot).not.toBe('0px');
    await page.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r))
        )
    );
    const withBar = await read();
    await page.evaluate(() =>
      document.getElementById('echoDrawer').classList.remove('visible')
    );
    const without = await settled('0px');
    expect(without.picture[3], JSON.stringify(without)).toBeGreaterThan(
      withBar.picture[3]
    );
    for (let i = 0; i < 4; i += 1) {
      expect(
        Math.abs(without.shape[i] - withBar.shape[i]),
        JSON.stringify({ withBar, without })
      ).toBeLessThan(0.5);
    }
    await page.evaluate(() =>
      document.getElementById('echoDrawer').classList.add('visible')
    );
    const back = await settled(withBar.foot);
    for (let i = 0; i < 4; i += 1) {
      expect(
        Math.abs(back.shape[i] - withBar.shape[i]),
        JSON.stringify({ withBar, back })
      ).toBeLessThan(0.5);
    }
    // The picture still ends above the bar.
    const barTop = await page
      .locator('#echoDrawerToggle')
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(back.picture[1] + back.picture[3]).toBeLessThanOrEqual(barTop + 0.5);
  });
});

test.describe('a class made on the map', () => {
  test("New class in a row's More raises that path alone: the levels file has it a level up, the same width, and the map warns of a class that feels the same", async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await page.addInitScript(() => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    });
    await page.goto('/?example=tactile-map&type=drawing');
    await expect(page.locator('#tactileMapPanel')).toBeVisible({
      timeout: 60000,
    });
    const notNow = page.locator('#saveProjectNotNow');
    try {
      await notNow.waitFor({ state: 'visible', timeout: 5000 });
      await notNow.click();
    } catch {
      // no prompt
    }
    // Three paths across a room and a short island between two of them.
    const drawing =
      '<svg xmlns="http://www.w3.org/2000/svg" width="400mm" height="300mm" viewBox="0 0 400 300">' +
      '<rect x="20" y="60" width="360" height="3"/>' +
      '<rect x="20" y="150" width="360" height="3"/>' +
      '<rect x="20" y="240" width="360" height="3"/>' +
      '<rect x="180" y="100" width="40" height="3"/>' +
      '</svg>';
    await page.setInputFiles('#param-map_file', {
      name: 'room.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(drawing),
    });
    await expect(page.locator('#tactileMapDrawingHeld')).toHaveText(
      'Your drawing: room.svg, 4 shapes.',
      { timeout: 30000 }
    );
    await goToStep(page, 3);
    await page.locator('#tactileMapEditDrawing').click();
    const S = '#drawingEditorSurface';
    await expect(page.locator(`${S} .drawing-editor`).first()).toHaveAttribute(
      'data-purpose',
      'map',
      { timeout: 60000 }
    );
    const selects = page.locator(`${S} .drawing-editor-class-select`);
    for (const i of [0, 1, 2]) await selects.nth(i).selectOption('walkway');
    await selects.nth(3).selectOption('traffic-island');

    const row = page.locator(`${S} .svg-prep-object`).first();
    await row.locator('.svg-prep-more-btn').click();
    const newClass = row.locator('.drawing-editor-row-new-class');
    await expect(newClass).toHaveAccessibleName(/^New class for /);
    await newClass.click();
    const name = page.getByRole('textbox', { name: 'Name' });
    await expect(name).toBeFocused();
    await expect(
      page.getByRole('radio', { name: /^Symbol level/ })
    ).toBeChecked();
    await name.fill('Main path');
    await page.keyboard.press('Enter');
    await expect(selects.first()).toHaveValue('own-1');
    await expect(selects.first()).toBeFocused();
    await expect(page.locator(`${S} .drawing-editor-status`)).toHaveText(
      /^Main path made: Walkway on the symbol level\. .+ set to Main path\.$/
    );

    const before = await page.evaluate(
      () => window.stateManager?.getState()?.parameters?.map_file?.data
    );
    await page.locator(`${S} .drawing-editor-apply`).click();
    await expect(page.locator(S)).toBeHidden();
    await expect
      .poll(
        () =>
          page.evaluate(
            () => window.stateManager?.getState()?.parameters?.map_file?.data
          ),
        { timeout: 30000 }
      )
      .not.toBe(before);
    const levels = await page.evaluate(() => {
      const data = window.stateManager.getState().parameters.map_file.data;
      const svg = atob(data.split(',')[1]);
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      // Each outline of a level (a path may hold several): how tall it is.
      const across = (id) =>
        [...doc.querySelectorAll(`#${id} path`)]
          .flatMap((p) => p.getAttribute('d').split(/(?=M)/))
          .filter((ring) => ring.trim())
          .map((ring) => {
            const ys = (ring.match(/-?\d+(\.\d+)?/g) || [])
              .map(Number)
              .filter((_, i) => i % 2 === 1);
            return Math.round((Math.max(...ys) - Math.min(...ys)) * 100) / 100;
          });
      return { level1: across('level1'), level2: across('level2') };
    });
    // Two walkways on the floor; Main path and the island a level up, Main
    // path as wide as a walkway.
    expect(levels.level1).toHaveLength(2);
    expect(levels.level2).toHaveLength(2);
    expect(levels.level2).toContain(levels.level1[0]);
    await expect(page.locator('#tactileMapWarnings')).toContainText(
      'Main path and Traffic island feel the same to a finger',
      { timeout: 30000 }
    );
  });

  test('New class on a shape left as Area raises it as drawn: its outline alone on the symbol level, unchanged', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await page.addInitScript(() => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    });
    await page.goto('/?example=tactile-map&type=drawing');
    await expect(page.locator('#tactileMapPanel')).toBeVisible({
      timeout: 60000,
    });
    const notNow = page.locator('#saveProjectNotNow');
    try {
      await notNow.waitFor({ state: 'visible', timeout: 5000 });
      await notNow.click();
    } catch {
      // no prompt
    }
    // Two wires of a circuit, drawn as thin shapes; both start as Area.
    const drawing =
      '<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="100mm" viewBox="0 0 200 100">' +
      '<rect x="20" y="30" width="160" height="2"/>' +
      '<rect x="20" y="70" width="160" height="2"/>' +
      '</svg>';
    await page.setInputFiles('#param-map_file', {
      name: 'wires.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(drawing),
    });
    await expect(page.locator('#tactileMapDrawingHeld')).toHaveText(
      'Your drawing: wires.svg, 2 shapes.',
      { timeout: 30000 }
    );
    await goToStep(page, 3);
    await page.locator('#tactileMapEditDrawing').click();
    const S = '#drawingEditorSurface';
    await expect(page.locator(`${S} .drawing-editor`).first()).toHaveAttribute(
      'data-purpose',
      'map',
      { timeout: 60000 }
    );
    const selects = page.locator(`${S} .drawing-editor-class-select`);
    await expect(selects.first()).toHaveValue('area');
    const row = page.locator(`${S} .svg-prep-object`).first();
    await row.locator('.svg-prep-more-btn').click();
    // A map's shapes keep their size: no Offset box beside New class.
    await expect(row.locator('.svg-prep-offset-input')).toBeHidden();
    await row.locator('.drawing-editor-row-new-class').click();
    const name = page.getByRole('textbox', { name: 'Name' });
    await expect(name).toBeFocused();
    await name.fill('Raised wire');
    await page.keyboard.press('Enter');
    await expect(selects.first()).toHaveValue('own-1');
    await expect(page.locator(`${S} .drawing-editor-status`)).toHaveText(
      /^Raised wire made: Shape as drawn on the symbol level\. .+ set to Raised wire\.$/
    );

    const before = await page.evaluate(
      () => window.stateManager?.getState()?.parameters?.map_file?.data
    );
    await page.locator(`${S} .drawing-editor-apply`).click();
    await expect(page.locator(S)).toBeHidden();
    await expect
      .poll(
        () =>
          page.evaluate(
            () => window.stateManager?.getState()?.parameters?.map_file?.data
          ),
        { timeout: 30000 }
      )
      .not.toBe(before);
    const levels = await page.evaluate(() => {
      const data = window.stateManager.getState().parameters.map_file.data;
      const svg = atob(data.split(',')[1]);
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      // Each outline of a level: how tall it is.
      const across = (id) =>
        [...doc.querySelectorAll(`#${id} path`)]
          .flatMap((p) => p.getAttribute('d').split(/(?=M)/))
          .filter((ring) => ring.trim())
          .map((ring) => {
            const ys = (ring.match(/-?\d+(\.\d+)?/g) || [])
              .map(Number)
              .filter((_, i) => i % 2 === 1);
            return Math.round((Math.max(...ys) - Math.min(...ys)) * 100) / 100;
          });
      return { level1: across('level1'), level2: across('level2') };
    });
    expect(levels.level1).toHaveLength(1);
    expect(levels.level2).toHaveLength(1);
    expect(levels.level2[0]).toBe(levels.level1[0]);
  });

  test('Shape as drawn, symbol level, chosen in the Class menu raises one wire as it is', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await page.addInitScript(() => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    });
    await page.goto('/?example=tactile-map&type=drawing');
    await expect(page.locator('#tactileMapPanel')).toBeVisible({
      timeout: 60000,
    });
    const notNow = page.locator('#saveProjectNotNow');
    try {
      await notNow.waitFor({ state: 'visible', timeout: 5000 });
      await notNow.click();
    } catch {
      // no prompt
    }
    // Two wires of a circuit, drawn as thin shapes; both start as Area.
    const drawing =
      '<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="100mm" viewBox="0 0 200 100">' +
      '<rect x="20" y="30" width="160" height="2"/>' +
      '<rect x="20" y="70" width="160" height="2"/>' +
      '</svg>';
    await page.setInputFiles('#param-map_file', {
      name: 'wires.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(drawing),
    });
    await expect(page.locator('#tactileMapDrawingHeld')).toHaveText(
      'Your drawing: wires.svg, 2 shapes.',
      { timeout: 30000 }
    );
    await goToStep(page, 3);
    await page.locator('#tactileMapEditDrawing').click();
    const S = '#drawingEditorSurface';
    await expect(page.locator(`${S} .drawing-editor`).first()).toHaveAttribute(
      'data-purpose',
      'map',
      { timeout: 60000 }
    );
    const selects = page.locator(`${S} .drawing-editor-class-select`);
    await expect(selects.first()).toHaveValue('area');
    const option = selects.first().locator('option[value="area-symbol"]');
    await expect(option).toHaveText('Shape as drawn, symbol level');
    await selects.first().selectOption('area-symbol');

    const before = await page.evaluate(
      () => window.stateManager?.getState()?.parameters?.map_file?.data
    );
    await page.locator(`${S} .drawing-editor-apply`).click();
    await expect(page.locator(S)).toBeHidden();
    await expect
      .poll(
        () =>
          page.evaluate(
            () => window.stateManager?.getState()?.parameters?.map_file?.data
          ),
        { timeout: 30000 }
      )
      .not.toBe(before);
    const levels = await page.evaluate(() => {
      const data = window.stateManager.getState().parameters.map_file.data;
      const svg = atob(data.split(',')[1]);
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      // Each outline of a level: how tall it is.
      const across = (id) =>
        [...doc.querySelectorAll(`#${id} path`)]
          .flatMap((p) => p.getAttribute('d').split(/(?=M)/))
          .filter((ring) => ring.trim())
          .map((ring) => {
            const ys = (ring.match(/-?\d+(\.\d+)?/g) || [])
              .map(Number)
              .filter((_, i) => i % 2 === 1);
            return (
              Math.round((Math.max(...ys) - Math.min(...ys)) * 100) / 100
            );
          });
      return { level1: across('level1'), level2: across('level2') };
    });
    expect(levels.level1).toHaveLength(1);
    expect(levels.level2).toHaveLength(1);
    expect(levels.level2[0]).toBe(levels.level1[0]);
  });

  test('a press and two Ctrl+presses on the picture, then one Class menu, raise three symbols together', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await page.addInitScript(() => {
      localStorage.setItem('openscad-forge-first-visit-seen', 'true');
      localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    });
    await page.goto('/?example=tactile-map&type=drawing');
    await expect(page.locator('#tactileMapPanel')).toBeVisible({
      timeout: 60000,
    });
    const notNow = page.locator('#saveProjectNotNow');
    try {
      await notNow.waitFor({ state: 'visible', timeout: 5000 });
      await notNow.click();
    } catch {
      // no prompt
    }
    // A wire and three symbols of a circuit; all start as Area.
    const drawing =
      '<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="100mm" viewBox="0 0 200 100">' +
      '<rect x="20" y="10" width="160" height="2"/>' +
      '<rect x="30" y="40" width="20" height="20"/>' +
      '<rect x="90" y="40" width="20" height="20"/>' +
      '<rect x="150" y="40" width="20" height="20"/>' +
      '</svg>';
    await page.setInputFiles('#param-map_file', {
      name: 'wires.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(drawing),
    });
    await expect(page.locator('#tactileMapDrawingHeld')).toHaveText(
      'Your drawing: wires.svg, 4 shapes.',
      { timeout: 30000 }
    );
    await goToStep(page, 3);
    await page.locator('#tactileMapEditDrawing').click();
    const S = '#drawingEditorSurface';
    await expect(page.locator(`${S} .drawing-editor`).first()).toHaveAttribute(
      'data-purpose',
      'map',
      { timeout: 60000 }
    );
    const selects = page.locator(`${S} .drawing-editor-class-select`);
    await expect(selects.first()).toHaveValue('area');
    const region = (i) =>
      page.locator(
        `${S} .drawing-editor-canvas-svg [data-layer="regions"] [data-region="${i}"]`
      );
    await region(1).click();
    await region(2).click({ modifiers: ['ControlOrMeta'] });
    await region(3).click({ modifiers: ['ControlOrMeta'] });
    await expect(
      page.locator(`${S} [data-action="choose-several"]`)
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator(`${S} .drawing-editor-status`)).toHaveText(
      /chosen, 3 of 4\.$/
    );
    // One chosen row's own menu sets the three.
    await selects.nth(2).selectOption('area-symbol');
    await expect(selects.nth(1)).toHaveValue('area-symbol');
    await expect(selects.nth(3)).toHaveValue('area-symbol');
    await expect(selects.first()).toHaveValue('area');

    const before = await page.evaluate(
      () => window.stateManager?.getState()?.parameters?.map_file?.data
    );
    await page.locator(`${S} .drawing-editor-apply`).click();
    await expect(page.locator(S)).toBeHidden();
    await expect
      .poll(
        () =>
          page.evaluate(
            () => window.stateManager?.getState()?.parameters?.map_file?.data
          ),
        { timeout: 30000 }
      )
      .not.toBe(before);
    const levels = await page.evaluate(() => {
      const data = window.stateManager.getState().parameters.map_file.data;
      const svg = atob(data.split(',')[1]);
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      // Each outline of a level: how tall it is.
      const across = (id) =>
        [...doc.querySelectorAll(`#${id} path`)]
          .flatMap((p) => p.getAttribute('d').split(/(?=M)/))
          .filter((ring) => ring.trim())
          .map((ring) => {
            const ys = (ring.match(/-?\d+(\.\d+)?/g) || [])
              .map(Number)
              .filter((_, i) => i % 2 === 1);
            return Math.round((Math.max(...ys) - Math.min(...ys)) * 100) / 100;
          });
      return { level1: across('level1'), level2: across('level2') };
    });
    expect(levels.level1).toEqual([2]);
    expect(levels.level2).toEqual([20, 20, 20]);
  });
});
