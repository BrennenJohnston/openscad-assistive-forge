/**
 * E2E: a design built as a stack of passes.
 *
 * The acceptance story: three nested squares go in as one drawing, the app
 * works out that they are nested three deep, writes one compound-path SVG per
 * pass, and q-charm builds them as a stepped pyramid on the charm face - each
 * pass standing on the one before it rather than on air.
 *
 * The thing worth guarding is not that files appear. It is that they appear
 * together with their aspects, at their true relative sizes, and that the
 * charm actually renders from them.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test';
import path from 'node:path';
import { dismissSaveQuestion } from './helpers/save-question.js';

const SQUARES = path.join(
  process.cwd(),
  'tests',
  'fixtures',
  'svg-edit',
  'nested-squares.svg'
);

/** One path of two rings, as a trace writes a loop. */
const LOOP =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
  '<path d="M0 0 H100 V100 H0 Z M10 10 H90 V90 H10 Z"/></svg>';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
});

async function openCharm(page, shape = 'q-charm') {
  await page.goto('/');
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    timeout: 120000,
  });
  await page.selectOption('#charmVariantSelect', shape);
  await page.click('#openCharmMakerBtn');
  await page.waitForFunction(
    () =>
      Object.keys(window.stateManager?.getState()?.parameters || {}).length > 0,
    null,
    { timeout: 120000 }
  );
  await dismissSaveQuestion(page);
}

const layerState = (page, prefix = 'design') =>
  page.evaluate((pre) => {
    const p = window.stateManager?.getState()?.parameters || {};
    const nm = (v) => (v && typeof v === 'object' ? v.name : v);
    return {
      design: nm(p[`${pre}_file`]),
      layers: [1, 2, 3].map((n) => nm(p[`${pre}_layer_${n}`])),
      aspects: [1, 2, 3].map((n) => p[`${pre}_layer_${n}_aspect`]),
    };
  }, prefix);

/**
 * Build the stack the way a person does: open the editor, set a layer on
 * each shape that is meant to stand on another, and apply.
 *
 * The app does not assign layers on anyone's behalf, on the upload path or
 * in the editor, where the column starts at all ones. So building a stack
 * means choosing the layers, and this helper does what a person does,
 * rather than pressing Apply over a column the app filled in.
 */
async function openTheEditor(page, fileParam = 'design_file') {
  // The editor's door lives in the design control's status card, inside the
  // Design group, which ships collapsed like every other parameter group.
  await page.evaluate((id) => {
    const input = document.querySelector(`#param-${id}`);
    let d = input?.closest('details');
    while (d) {
      d.open = true;
      d = d.parentElement?.closest('details');
    }
  }, fileParam);
  const door = page
    .locator('.svg-prep-status')
    .getByRole('button', { name: 'Open the drawing editor' })
    .first();
  await door.waitFor({ state: 'visible', timeout: 60000 });
  await door.click({ timeout: 30000 });
}

async function buildStackInTheEditor(page, fileParam = 'design_file') {
  await openTheEditor(page, fileParam);
  const layerSelects = page.locator('.svg-prep-choice-select');
  await expect
    .poll(() => layerSelects.count(), { timeout: 60000 })
    .toBeGreaterThan(0);
  // The column starts at all ones. The middle square goes on layer 2
  // and the inner one on layer 3, which is the stack the rest of this file
  // measures: each pass standing on the one before it. Each row's own menu
  // holds its layer.
  for (const [row, layer] of [
    [1, 'layer-2'],
    [2, 'layer-3'],
  ]) {
    await layerSelects.nth(row).selectOption(layer);
  }
  const chosen = await layerSelects.evaluateAll((els) =>
    els.map((e) => Number(e.value.replace('layer-', '')))
  );
  expect(chosen).toEqual([1, 2, 3]);
  await expect(
    page.getByRole('button', { name: /^Apply/ }).first()
  ).toBeEnabled({ timeout: 90000 });
  await page
    .getByRole('button', { name: /^Apply/ })
    .first()
    .click();
  return chosen;
}

test.describe('A design built as a stack of passes', () => {
  test('the charm declares three passes, and none is on by default', async ({
    page,
  }) => {
    await openCharm(page);
    const declared = await page.evaluate(() => {
      const p = window.stateManager?.getState()?.parameters || {};
      return Object.keys(p)
        .filter((k) => /^design_layer_\d(_aspect|_depth|_style)?$/.test(k))
        .sort();
    });
    // Three files, three aspects, three depths, three styles.
    expect(declared).toHaveLength(12);

    const before = await layerState(page);
    // Additive: the tiered mode is off until someone fills a pass in, so a
    // charm nobody has touched is the charm that shipped.
    expect(before.layers).toEqual(['', '', '']);
  });

  test('the generated companions are hidden from the Customizer', async ({
    page,
  }) => {
    await openCharm(page);
    // They carry values, never controls: the app writes them from the design,
    // and a person typing into one would be overwritten on the next change.
    for (const n of [1, 2, 3]) {
      await expect(page.locator(`#param-design_layer_${n}`)).toHaveCount(0);
      await expect(page.locator(`#param-design_layer_${n}_aspect`)).toHaveCount(
        0
      );
    }
    // The pass controls a person DOES set are present.
    await expect(page.locator('#param-design_layer_1_depth')).toHaveCount(1);
    await expect(page.locator('#param-design_layer_1_style')).toHaveCount(1);
  });

  test('a drawing nobody assigned layers to builds no stack', async ({
    page,
  }) => {
    test.slow();
    await openCharm(page);
    await page.setInputFiles('#param-design_file', SQUARES);

    // The design lands.
    await expect
      .poll(async () => (await layerState(page)).design, { timeout: 90000 })
      .toBe('nested-squares.svg');

    // And the passes stay empty. The model treats any filled layer file as
    // "the stack is on", so a filled pass prints the charm taller than it was
    // asked for (0.80 mm, measured from the STL, with 17,742 extra facets).
    // The depth suggestion is still offered; it is just not applied on
    // anyone's behalf.
    await page.waitForTimeout(1500);
    // Empty is empty whether it is the model's declared "" or the null the app
    // emits to CLEAR a previous design's stack. What matters is that no layer
    // carries a file name.
    const { layers } = await layerState(page);
    expect(layers.filter(Boolean), `layers: ${JSON.stringify(layers)}`).toEqual(
      []
    );
  });

  test('the editor opens on layer 1, and Apply alone builds no stack', async ({
    page,
  }) => {
    // Inner counters of letters (the inside of an R or an A) must not arrive
    // as layer 3 shapes. A column pre-filled from nesting depth would open a
    // logo with hundreds of rows on layers 2 and 3, and an untouched Apply
    // would emit three layer files. So the guard is here: open the editor on a
    // drawing that nests three deep, touch nothing, Apply, and the passes stay
    // empty.
    test.slow();
    await openCharm(page);
    await page.setInputFiles('#param-design_file', SQUARES);
    await expect
      .poll(async () => (await layerState(page)).design, { timeout: 90000 })
      .toBe('nested-squares.svg');

    await openTheEditor(page);
    const layerSelects = page.locator('.svg-prep-choice-select');
    await expect
      .poll(() => layerSelects.count(), { timeout: 60000 })
      .toBeGreaterThan(0);

    // Every shape starts on layer 1, however deep the drawing nests.
    const onOpen = await layerSelects.evaluateAll((els) =>
      els.map((e) => e.value)
    );
    expect(onOpen).toEqual(['layer-1', 'layer-1', 'layer-1']);
    // And it OFFERS three layers, each with where its surface stands at
    // the charm's own depths, then Cut out and Off.
    expect(
      await layerSelects.first().locator('option').allTextContents()
    ).toEqual([
      'Layer 1, 0.8 mm up',
      'Layer 2, 1.6 mm up',
      'Layer 3, 2.4 mm up',
      'Cut out',
      'Off',
    ]);
    await expect(page.locator('.svg-prep-layer-summary')).toContainText(
      'Every shape starts on layer 1'
    );

    await expect(
      page.getByRole('button', { name: /^Apply/ }).first()
    ).toBeEnabled({ timeout: 90000 });
    await page
      .getByRole('button', { name: /^Apply/ })
      .first()
      .click();

    // The design is applied...
    await expect
      .poll(async () => (await layerState(page)).design, { timeout: 90000 })
      .toBe('nested-squares.svg');
    await page.waitForTimeout(2000);
    // ...and not one pass was filled in on the person's behalf.
    const { layers } = await layerState(page);
    expect(
      layers.filter(Boolean),
      `layers after an untouched Apply: ${JSON.stringify(layers)}`
    ).toEqual([]);
  });

  test('Apply is not offered while the shapes are still being combined', async ({
    page,
  }) => {
    // Apply must not be offered before the combine lands. The combine runs in
    // a worker, so between the editor opening and the result landing there
    // are seconds of worker start-up, and an enabled Apply whose handler
    // refuses a null result by returning would do nothing at all when
    // pressed: no stack, no message, no closed editor.
    //
    // The window is milliseconds on a fast machine, so this watches the
    // mutation rather than polling for a state that would be over before the
    // first sample. The observer is armed before the editor exists.
    test.slow();
    await openCharm(page);
    await page.setInputFiles('#param-design_file', SQUARES);
    await expect
      .poll(async () => (await layerState(page)).design, { timeout: 90000 })
      .toBe('nested-squares.svg');

    await page.evaluate(() => {
      window.__combine = { sawBusy: false, applyLive: [], rowShown: false };
      new MutationObserver(() => {
        const pane = document.querySelector('.svg-prep-result-pane');
        if (!pane || pane.getAttribute('aria-busy') !== 'true') return;
        window.__combine.sawBusy = true;
        const apply = document.querySelector('button[data-action="apply"]');
        if (apply) window.__combine.applyLive.push(!apply.disabled);
        const row = document.querySelector('.svg-prep-render-row');
        if (row && !row.hidden) window.__combine.rowShown = true;
      }).observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['aria-busy', 'disabled', 'hidden'],
      });
    });

    await openTheEditor(page);
    await expect
      .poll(() => page.locator('.svg-prep-choice-select').count(), {
        timeout: 60000,
      })
      .toBeGreaterThan(0);

    const seen = await page.evaluate(() => window.__combine);
    expect(seen.sawBusy, 'the combine never reported itself as busy').toBe(
      true
    );
    // Never enabled with nothing behind it.
    expect(
      seen.applyLive.filter(Boolean).length,
      `Apply was pressable ${seen.applyLive.filter(Boolean).length} times while combining`
    ).toBe(0);
    // And a person can SEE the work: the bar and its Cancel live inside the
    // render row, which on a small drawing is hidden the rest of the time, so
    // unhiding the two of them alone showed nothing.
    expect(seen.rowShown, 'nothing on screen said it was combining').toBe(true);

    // Then it lands, and Apply means something again.
    await expect(
      page.getByRole('button', { name: /^Apply/ }).first()
    ).toBeEnabled({ timeout: 90000 });
  });

  test('three nested squares become three passes when asked, and the charm renders', async ({
    page,
  }) => {
    test.slow();
    await openCharm(page);
    await page.setInputFiles('#param-design_file', SQUARES);
    await expect
      .poll(async () => (await layerState(page)).design, { timeout: 90000 })
      .toBe('nested-squares.svg');

    await buildStackInTheEditor(page);

    // All three passes arrive; the deepest is the slowest to appear because it
    // is written last.
    await expect
      .poll(
        async () => (await layerState(page)).layers.filter(Boolean).length,
        {
          timeout: 90000,
        }
      )
      .toBe(3);

    const after = await layerState(page);
    expect(after.design).toBe('nested-squares.svg');
    expect(after.layers).toEqual([
      'nested-squares_layer_1.svg',
      'nested-squares_layer_2.svg',
      'nested-squares_layer_3.svg',
    ]);
    // Every pass carries a measured aspect in the same state as its file: a
    // file whose companion has not caught up would be fitted against the wrong
    // ratio.
    for (const a of after.aspects) expect(a).toBeCloseTo(1, 2);

    // And the model builds from them. The engine is the judge here, not a
    // screenshot: a stack that does not close would not render at all.
    await expect(page.locator('text=Preview ready').first()).toBeVisible({
      timeout: 120000,
    });
  });

  // A traced drawing is one path cut into rows, and the editor joins the
  // kept rows as one even-odd path. A loop raised to layer 2 must take the
  // hole inside it, or the pass prints as a solid block; a row turned Off
  // must stay off every pass, because the model builds a stack from these
  // files alone.
  test('a traced loop raised to layer 2 stays a loop, and a shape turned Off stays off the stack', async ({
    page,
  }) => {
    test.slow();
    await openCharm(page);
    await page.setInputFiles('#param-design_file', {
      name: 'loop.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' +
          '<path d="M0 0 H100 V100 H0 Z M10 10 H90 V90 H10 Z M40 40 H60 V60 H40 Z"/></svg>'
      ),
    });
    await expect
      .poll(async () => (await layerState(page)).design, { timeout: 90000 })
      .toBe('loop.svg');
    await openTheEditor(page);
    const menus = page.locator('.svg-prep-choice-select');
    await expect(menus).toHaveCount(3, { timeout: 60000 });
    await page
      .locator('.svg-prep-object[data-index="0"] .svg-prep-choice-select')
      .selectOption('layer-2');
    await page
      .locator('.svg-prep-object[data-index="2"] .svg-prep-choice-select')
      .selectOption('ignore');
    const apply = page.getByRole('button', { name: /^Apply/ }).first();
    await expect(apply).toBeEnabled({ timeout: 90000 });
    await apply.click();

    const subpaths = () =>
      page.evaluate(() => {
        const p = window.stateManager?.getState()?.parameters || {};
        return [1, 2].map((n) => {
          const f = p[`design_layer_${n}`];
          if (!f?.data) return null;
          const svg = atob(f.data.split(',')[1]);
          return (/ d="([^"]*)"/.exec(svg)?.[1].match(/M/g) || []).length;
        });
      });
    // Layer 1: the edge and the cell, the dot left out. Layer 2: the edge
    // and the cell again, a loop and not a block.
    await expect.poll(subpaths, { timeout: 90000 }).toEqual([2, 2]);
  });

  // What the editor shows is what prints: a shape grown or shrunk by its own
  // Offset has that size in the passes too. A traced drawing's rows are rings
  // of one path, so a hole's Offset closes in on it from every side.
  for (const { drawing, file, layers, grown, widths } of [
    {
      drawing: 'separate shapes',
      file: 'nested-squares.svg',
      layers: ['layer-1', 'layer-2', 'layer-3'],
      grown: 1,
      widths: (mm) => [[36], [20 + 2 * mm], [8]],
    },
    {
      drawing: 'a traced drawing',
      file: 'loop.svg',
      layers: ['layer-2'],
      grown: 1,
      widths: (mm) => [[100, 80 - 2 * mm], [100, 80 - 2 * mm], null],
    },
  ]) {
    test(`a shape's own Offset reaches the passes, in ${drawing}`, async ({
      page,
    }) => {
      test.slow();
      await openCharm(page);
      await page.setInputFiles(
        '#param-design_file',
        file === 'loop.svg'
          ? {
              name: file,
              mimeType: 'image/svg+xml',
              buffer: Buffer.from(LOOP),
            }
          : SQUARES
      );
      await expect
        .poll(async () => (await layerState(page)).design, { timeout: 90000 })
        .toBe(file);
      await openTheEditor(page);
      const row = (i) => page.locator(`.svg-prep-object[data-index="${i}"]`);
      await expect(row(grown)).toBeVisible({ timeout: 60000 });
      for (const [i, layer] of layers.entries()) {
        await row(i).locator('.svg-prep-choice-select').selectOption(layer);
      }
      await row(grown).locator('.svg-prep-more-btn').click();
      const offset = row(grown).locator('.svg-prep-offset-input');
      await offset.fill('1');
      await offset.press('Tab');
      const apply = page.getByRole('button', { name: /^Apply/ }).first();
      await expect(apply).toBeEnabled({ timeout: 90000 });
      const drawn = await page.evaluate(() => {
        const width = document.querySelector('.svg-prep-design-width-input');
        const { viewBox } = document.querySelector('.svg-prep-result-pane svg');
        return { mm: Number(width.value), units: viewBox.baseVal.width };
      });
      await apply.click();

      const read = () =>
        page.evaluate(() => {
          const p = window.stateManager?.getState()?.parameters || {};
          return [1, 2, 3].map((n) => {
            const data = p[`design_layer_${n}`]?.data;
            if (!data) return null;
            const d = / d="([^"]*)"/.exec(atob(data.split(',')[1]))[1];
            const svg = document.createElementNS(
              'http://www.w3.org/2000/svg',
              'svg'
            );
            document.body.append(svg);
            const wide = d.match(/M[^M]*/g).map((ring) => {
              const path = document.createElementNS(svg.namespaceURI, 'path');
              path.setAttribute('d', ring);
              svg.append(path);
              return path.getBBox().width;
            });
            svg.remove();
            return wide.sort((a, b) => b - a);
          });
        });
      await expect
        .poll(async () => (await read())[1], { timeout: 90000 })
        .not.toBeNull();
      const found = await read();
      const wanted = widths(drawn.units / drawn.mm);
      expect(found.map((one) => one?.length)).toEqual(
        wanted.map((one) => one?.length)
      );
      found.flat().forEach((width, k) => {
        if (width !== null) expect(width).toBeCloseTo(wanted.flat()[k], 1);
      });
    });
  }

  test('the passes are written at their true relative sizes', async ({
    page,
  }) => {
    test.slow();
    await openCharm(page);
    await page.setInputFiles('#param-design_file', SQUARES);
    await expect
      .poll(async () => (await layerState(page)).design, { timeout: 90000 })
      .toBe('nested-squares.svg');
    await buildStackInTheEditor(page);
    await expect
      .poll(
        async () => (await layerState(page)).layers.filter(Boolean).length,
        {
          timeout: 90000,
        }
      )
      .toBe(3);

    const geometry = await page.evaluate(() => {
      const p = window.stateManager?.getState()?.parameters || {};
      const read = (n) => {
        const v = p[`design_layer_${n}`];
        const text = atob(String(v.data).split(',')[1]);
        const transform = /<g transform="([^"]*)"/.exec(text)[1];
        const d = / d="([^"]*)"/.exec(text)[1];
        const nums = d.match(/-?\d+(\.\d+)?/g).map(Number);
        const xs = nums.filter((_, i) => i % 2 === 0);
        return {
          transform,
          width: Math.max(...xs) - Math.min(...xs),
          canvas: /viewBox="([^"]*)"/.exec(text)[1],
        };
      };
      return [1, 2, 3].map(read);
    });

    // ONE transform across all three. OpenSCAD's resize() fits the CONTENT
    // box, so a per-pass fit would scale the smallest square up to the size
    // of the largest and the stack would print as three identical slabs.
    expect(new Set(geometry.map((g) => g.transform)).size).toBe(1);
    expect(new Set(geometry.map((g) => g.canvas)).size).toBe(1);

    // 36, 20 and 8 units wide in the drawing, and still in that proportion.
    expect(geometry[0].width).toBeCloseTo(36, 3);
    expect(geometry[1].width).toBeCloseTo(20, 3);
    expect(geometry[2].width).toBeCloseTo(8, 3);
  });

  test('changing a pass depth re-renders without disturbing the others', async ({
    page,
  }) => {
    test.slow();
    await openCharm(page);
    await page.setInputFiles('#param-design_file', SQUARES);
    await expect
      .poll(async () => (await layerState(page)).design, { timeout: 90000 })
      .toBe('nested-squares.svg');
    await buildStackInTheEditor(page);
    await expect
      .poll(
        async () => (await layerState(page)).layers.filter(Boolean).length,
        {
          timeout: 90000,
        }
      )
      .toBe(3);

    const before = await layerState(page);
    // The group ships collapsed, like every other parameter group.
    await page.evaluate(() => {
      document
        .getElementById('param-design_layer_2_depth')
        ?.closest('details')
        ?.setAttribute('open', '');
    });
    const depth = page.locator('#param-design_layer_2_depth');
    await expect(depth).toBeVisible({ timeout: 10000 });
    await depth.fill('1.5');
    await depth.dispatchEvent('change');
    await page.waitForTimeout(1500);

    const after = await layerState(page);
    // A depth dial moves geometry, never the files.
    expect(after.layers).toEqual(before.layers);
    await expect(page.locator('text=Preview ready').first()).toBeVisible({
      timeout: 120000,
    });
  });

  test('a pass depth below the 0.4 mm floor is not offered', async ({
    page,
  }) => {
    await openCharm(page);
    // The floor is a printability limit, not a preference: below it a pass
    // does not survive a 0.4 mm nozzle. The assert in the .scad is the real
    // guard; this checks the app does not invite the mistake.
    for (const n of [1, 2, 3]) {
      const min = await page
        .locator(`#param-design_layer_${n}_depth`)
        .getAttribute('min');
      expect(Number(min)).toBe(0.4);
    }
  });
});

// ---------------------------------------------------------------------------
// The Logo Plate builds the same stack under its own prefix.
// ---------------------------------------------------------------------------

test.describe('The Logo Plate builds a stack too', () => {
  test('the plate declares three passes, and none is on by default', async ({
    page,
  }) => {
    await openCharm(page, 'logo-plate');
    const declared = await page.evaluate(() => {
      const p = window.stateManager?.getState()?.parameters || {};
      return Object.keys(p)
        .filter((k) => /^logo_layer_\d(_aspect|_depth|_style)?$/.test(k))
        .sort();
    });
    expect(declared).toHaveLength(12);
    const before = await layerState(page, 'logo');
    expect(before.design).toBe('sample-logo.svg');
    expect(before.layers).toEqual(['', '', '']);
  });

  test('the generated companions are hidden, the dials are shown', async ({
    page,
  }) => {
    await openCharm(page, 'logo-plate');
    for (const n of [1, 2, 3]) {
      await expect(page.locator(`#param-logo_layer_${n}`)).toHaveCount(0);
      await expect(page.locator(`#param-logo_layer_${n}_aspect`)).toHaveCount(
        0
      );
    }
    await expect(page.locator('#param-logo_layer_1_depth')).toHaveCount(1);
    await expect(page.locator('#param-logo_layer_1_style')).toHaveCount(1);
  });

  test('\u2605 three nested squares become three passes on the plate, and it renders', async ({
    page,
    browserName,
  }) => {
    // The walk runs on Chromium only, like the editor's own walk: the Edge and
    // Firefox lanes are near their time ceilings, and the geometry is the
    // model's, not the browser's.
    test.skip(browserName !== 'chromium', 'Chromium only');
    test.slow();
    await openCharm(page, 'logo-plate');
    await page.setInputFiles('#param-logo_file', SQUARES);
    await expect
      .poll(async () => (await layerState(page, 'logo')).design, {
        timeout: 90000,
      })
      .toBe('nested-squares.svg');

    await buildStackInTheEditor(page, 'logo_file');
    await expect
      .poll(
        async () =>
          (await layerState(page, 'logo')).layers.filter(Boolean).length,
        { timeout: 90000 }
      )
      .toBe(3);

    const after = await layerState(page, 'logo');
    expect(after.layers).toEqual([
      'nested-squares_layer_1.svg',
      'nested-squares_layer_2.svg',
      'nested-squares_layer_3.svg',
    ]);
    for (const a of after.aspects) expect(a).toBeCloseTo(1, 2);

    // The engine is the judge: a stack that does not close would not render.
    await expect(page.locator('text=Preview ready').first()).toBeVisible({
      timeout: 120000,
    });
  });
});

// ---------------------------------------------------------------------------
// The Flat Pendant builds the same stack under the design prefix.
// ---------------------------------------------------------------------------

test.describe('The Flat Pendant builds a stack too', () => {
  test('the pendant declares three passes, and none is on by default', async ({
    page,
  }) => {
    await openCharm(page, 'nasif-charm-maker');
    const declared = await page.evaluate(() => {
      const p = window.stateManager?.getState()?.parameters || {};
      return Object.keys(p)
        .filter((k) => /^design_layer_\d(_aspect|_depth|_style)?$/.test(k))
        .sort();
    });
    expect(declared).toHaveLength(12);
    const before = await layerState(page);
    expect(before.design).toBe('heart.svg');
    expect(before.layers).toEqual(['', '', '']);
  });

  test('the generated companions are hidden, the dials are shown', async ({
    page,
  }) => {
    await openCharm(page, 'nasif-charm-maker');
    for (const n of [1, 2, 3]) {
      await expect(page.locator(`#param-design_layer_${n}`)).toHaveCount(0);
      await expect(page.locator(`#param-design_layer_${n}_aspect`)).toHaveCount(
        0
      );
    }
    await expect(page.locator('#param-design_layer_1_depth')).toHaveCount(1);
    await expect(page.locator('#param-design_layer_1_style')).toHaveCount(1);
  });

  test('\u2605 three nested squares become three passes on the pendant, and it renders', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'Chromium only');
    test.slow();
    await openCharm(page, 'nasif-charm-maker');
    await page.setInputFiles('#param-design_file', SQUARES);
    await expect
      .poll(async () => (await layerState(page)).design, { timeout: 90000 })
      .toBe('nested-squares.svg');

    await buildStackInTheEditor(page);
    await expect
      .poll(
        async () => (await layerState(page)).layers.filter(Boolean).length,
        { timeout: 90000 }
      )
      .toBe(3);

    const after = await layerState(page);
    expect(after.layers).toEqual([
      'nested-squares_layer_1.svg',
      'nested-squares_layer_2.svg',
      'nested-squares_layer_3.svg',
    ]);
    for (const a of after.aspects) expect(a).toBeCloseTo(1, 2);

    await expect(page.locator('text=Preview ready').first()).toBeVisible({
      timeout: 120000,
    });
  });
});
