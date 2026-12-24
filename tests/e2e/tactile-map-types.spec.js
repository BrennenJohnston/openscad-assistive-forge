/**
 * The three map types end to end, by keyboard, from the chooser to Check
 * and print: a place map at "A building and its doors" with its curb ramps
 * and folded warnings; a route by bus and train with a journey picked and
 * the walk to its stop made; a map from a drawing, on the map as it is drawn
 * until its shapes are classed, rendered into a zip whose README says what it
 * is.
 * The panel passes an axe scan at every step, and the whole page at the
 * end. The address search, the map tiles (the University of Washington,
 * fetched 2026-11-01; OpenStreetMap contributors, ODbL) and the journey
 * planner (Transitous's answer for the HUB to downtown, measured
 * 2026-11-01) answer from fixtures.
 *
 * @license GPL-3.0-or-later
 */
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import JSZip from 'jszip';
import {
  routeMapServices,
  openChooser,
  tabTo,
  axeClean,
  chooseByKeyboard,
  nextStep,
  searchByKeyboard,
} from './helpers/map-keyboard.js';
import { previewSettled } from './helpers/preview-settled.js';

const parameter = (page, key) =>
  page.evaluate((k) => {
    const v = window.stateManager?.getState()?.parameters?.[k];
    return typeof v === 'object' && v !== null ? v.name : v;
  }, key);

async function wholePageClean(page, where) {
  await previewSettled(page);
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations,
    `${where}: ${results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`).join('\n')}`
  ).toEqual([]);
}

test.beforeEach(async ({ page }) => {
  await routeMapServices(page);
});

test.describe('the three map types end to end', () => {
  test('a place map near a building: the scale by arrow keys, curb ramps in the draft, the warnings folded in Check and print', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await openChooser(page);
    await chooseByKeyboard(page, 'A place map');
    await expect(page.locator('#tactileMapSteps-heading')).toBeFocused();
    await searchByKeyboard(page, '#tactileMapAddress', '3800 E Stevens Way NE');
    const place = page
      .locator('#tactileMapResults input[type="radio"]')
      .first();
    await expect(place).toBeFocused({ timeout: 15000 });
    await page.keyboard.press('Space');
    await axeClean(page, 'place step 1');

    await nextStep(page, 2, 'How much ground');
    // A block is where the scale starts; one arrow up is the building.
    await page.locator('#tactileMapScale-block').focus();
    await page.keyboard.press('ArrowUp');
    await expect(page.locator('#tactileMapScale-building')).toBeChecked();
    await expect(page.locator('#tactileMapScale-building-sentence')).toHaveText(
      '240 m across on this plate. A 10 mm symbol stands for 5 m. Every sidewalk, curb ramp and raised curb draws, and a crossing without markings is dashed.'
    );
    await axeClean(page, 'place step 2');
    await nextStep(page, 3, 'What to show');
    await axeClean(page, 'place step 3');
    // Everything in the data, by arrow keys: a map that full has warnings.
    await page.locator('#tactileMapDetail-named').focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('#tactileMapDetail-everything')).toBeChecked();
    await nextStep(page, 4, 'Make the map');
    await tabTo(page, '#tactileMapMake');
    await page.keyboard.press('Enter');
    await expect(
      page.locator('#drawingEditorSurface .drawing-editor').first()
    ).toHaveAttribute('data-purpose', 'map', { timeout: 60000 });
    await expect(page.locator('#tactileMapAddressStatus')).toHaveText(
      /^Draft map ready: \d+ of \d+ features on/
    );
    const plan = await page.evaluate(() => {
      const p = document.getElementById('tactileMapPanel').__forgeMapPanel.plan;
      return {
        mmPerM: p.meta.geo.mmPerM,
        ramps: p.features.filter((f) => f.class === 'curb-ramp').length,
        rampsOn: p.features.filter((f) => f.class === 'curb-ramp' && f.on)
          .length,
      };
    });
    expect(plan.mmPerM).toBe(2);
    expect(plan.ramps).toBeGreaterThan(0);
    expect(plan.rampsOn).toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('#tactileMapMake')).toBeFocused();

    await nextStep(page, 5, 'Check and print');
    await expect(page.locator('#tactileMapSummary')).toHaveText(
      /^\d+ plates? of [\d.]+ x [\d.]+ mm/
    );
    const box = page.locator('#tactileMapWarningsBox');
    const summary = box.locator('summary');
    const count = Number(
      ((await summary.textContent()) || '').match(/^(\d+) warnings?$/)?.[1]
    );
    expect(count).toBeGreaterThan(0);
    await expect(box).not.toHaveAttribute('open', '');
    await tabTo(page, '#tactileMapWarningsBox summary');
    await page.keyboard.press('Enter');
    await expect(box).toHaveAttribute('open', '');
    await expect(page.locator('#tactileMapWarnings li')).toHaveCount(count);
    await axeClean(page, 'place step 5');
    await wholePageClean(page, 'place map, the whole page');
  });

  test('a route by bus and train: a journey picked by keyboard, the walk to its stop made, the journey said after the map', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    const journeys = readFileSync(
      'tests/fixtures/tactile-map/transitous-hub-downtown.json',
      'utf8'
    );
    await page.route('https://api.transitous.org/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: journeys,
      })
    );
    await openChooser(page);
    await chooseByKeyboard(page, 'A route map');
    await searchByKeyboard(page, '#tactileMapAddress', 'Husky Union Building');
    const from = page.locator('#tactileMapResults input[type="radio"]').first();
    await expect(from).toBeFocused({ timeout: 15000 });
    await page.keyboard.press('Space');
    // Nominatim's policy: one search a second; the app refuses a faster one.
    await page.waitForTimeout(1100);
    await searchByKeyboard(page, '#tactileMapTo', 'Gates Center');
    const to = page.locator('#tactileMapToResults input[type="radio"]').first();
    await expect(to).toBeFocused({ timeout: 15000 });
    await page.keyboard.press('Space');

    await nextStep(page, 2, 'Choose the route');
    await page.locator('#tactileMapTravel-walk').focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('#tactileMapTravel-transit')).toBeChecked();
    await tabTo(page, '#tactileMapFindJourneys');
    await page.keyboard.press('Enter');
    await expect(page.locator('#tactileMapJourneys label')).toHaveCount(3, {
      timeout: 30000,
    });
    await tabTo(page, '#tactileMapJourney-1');
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('#tactileMapJourney-3')).toBeChecked();
    await expect(page.locator('#tactileMapWhichWalk-to')).toBeChecked();
    await axeClean(page, 'route step 2, a journey picked');

    await nextStep(page, 3, 'What to show');
    await nextStep(page, 4, 'Size and printer');
    await nextStep(page, 5, 'Make the map');
    await tabTo(page, '#tactileMapMake');
    await page.keyboard.press('Enter');
    // The sentence comes before the editor opens: Escape waits for it.
    await expect(
      page.locator('#drawingEditorSurface .drawing-editor').first()
    ).toHaveAttribute('data-purpose', 'map', { timeout: 60000 });
    await expect(page.locator('#tactileMapAddressStatus')).toHaveText(
      /^Route map ready: a \d+ m walk from Husky Union Building to East Stevens Way NE & Benton Ln, .* The journey: 22 min, 1 change: the 72 to Stevens Way & Rainier Vista NE, then the 2 Line to Symphony\.$/,
      { timeout: 60000 }
    );
    const stop = await page.evaluate(
      () =>
        document
          .getElementById('tactileMapPanel')
          .__forgeMapPanel.plan.features.find(
            (f) => f.id === 'destination-stop'
          )?.name
    );
    expect(stop).toBe('East Stevens Way NE & Benton Ln, 72');
    await page.keyboard.press('Escape');
    await expect(page.locator('#tactileMapMake')).toBeFocused();
    await nextStep(page, 6, 'Check and print');
    await axeClean(page, 'route step 6');
  });

  test('a map from a drawing: on the map as it is drawn, then classed, rendered, and its README says what it is', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await openChooser(page);
    await chooseByKeyboard(page, 'A map from your drawing');
    await expect(page.locator('#tactileMapSteps-heading')).toHaveText(
      'Step 1 of 5: Choose the drawing'
    );
    // A drawing at 340 x 240 mm: a 300 x 2 mm bar and a 20 x 20 mm square.
    const drawing =
      '<svg xmlns="http://www.w3.org/2000/svg" width="340mm" height="240mm" viewBox="0 0 340 240">' +
      '<rect x="20" y="20" width="300" height="2"/>' +
      '<rect x="300" y="200" width="20" height="20"/>' +
      '</svg>';
    await page.setInputFiles('#param-map_file', {
      name: 'station.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(drawing),
    });
    // On the map at once, every shape at the floor level.
    await expect
      .poll(() => parameter(page, 'map_file'), { timeout: 30000 })
      .toBe('levels_whole.svg');
    expect(await parameter(page, 'map_file_kind')).toBe('levels');
    const plate = async () => [
      await parameter(page, 'map_width_mm'),
      await parameter(page, 'map_height_mm'),
    ];
    expect(await plate()).toEqual([320, 220]);
    await expect(
      page.locator('#tactileMapSteps-step-1 .file-info')
    ).toContainText('station.svg');
    await axeClean(page, 'drawing step 1');

    await nextStep(page, 2, "The drawing's real width");
    const width = page.locator('#tactileMapDrawingWidth');
    await expect(width).toHaveValue('340');
    // A width typed is the map's at once, plate and drawing both.
    for (const [mm, sheet] of [
      ['170', [170, 120]],
      ['340', [320, 220]],
    ]) {
      await width.fill(mm);
      await width.press('Tab');
      await expect.poll(plate, { timeout: 10000 }).toEqual(sheet);
      await expect
        .poll(
          () =>
            page.evaluate(() => {
              const { data } =
                window.stateManager.getState().parameters.map_file;
              return /viewBox="([^"]+)"/.exec(atob(data.split(',')[1]))[1];
            }),
          { timeout: 10000 }
        )
        .toBe(`0 0 ${sheet.join(' ')}`);
    }
    await axeClean(page, 'drawing step 2');
    await nextStep(page, 3, 'Class the shapes');
    await tabTo(page, '#tactileMapEditDrawing');
    await page.keyboard.press('Enter');
    await expect(
      page.locator('#drawingEditorSurface .drawing-editor').first()
    ).toHaveAttribute('data-purpose', 'map', { timeout: 60000 });
    const selects = page.locator(
      '#drawingEditorSurface .drawing-editor-class-select'
    );
    await expect(selects).toHaveCount(2);
    for (const i of [0, 1]) await expect(selects.nth(i)).toHaveValue('area');
    await selects.nth(0).selectOption('wall');
    await tabTo(page, '#drawingEditorSurface .drawing-editor-apply');
    await page.keyboard.press('Enter');
    await expect(page.locator('#drawingEditorSurface')).toBeHidden();
    await expect
      .poll(() => parameter(page, 'map_file'), { timeout: 30000 })
      .toBe('levels_whole.svg');
    await expect
      .poll(() => parameter(page, 'map_file_kind'), { timeout: 10000 })
      .toBe('levels');

    await nextStep(page, 4, 'Apply classes');
    await nextStep(page, 5, 'Check and print');
    await expect(page.locator('#tactileMapSummary')).toHaveText(
      /^2 plates of 161 x 222 mm, A1 to A2\. The key: (one piece|\d+ pieces) on (one bed|\d+ beds)\.$/,
      { timeout: 10000 }
    );
    await axeClean(page, 'drawing step 5');
    await tabTo(page, '#tactileMapRenderAll');
    const download = page.waitForEvent('download', { timeout: 240_000 });
    await page.keyboard.press('Enter');
    const zip = await JSZip.loadAsync(
      readFileSync(await (await download).path())
    );
    const readme = await zip.file('README.txt').async('string');
    const lines = readme.split('\n');
    // The prototype note first, then a blank line.
    expect(lines[0]).toMatch(
      /^This map maker is a prototype .* report it on https:\/\/github\.com\/BrennenJohnston\/openscad-assistive-forge\/issues so I can fix it\.$/
    );
    expect(lines[1]).toBe('');
    expect(lines[2]).toMatch(/^map_print\.pdf shows where each label goes/);
    expect(lines[3]).toBe('A map from a drawing.');
    expect(readme).not.toMatch(/OpenStreetMap/);
  });

  test('a drawing chosen in the moment the map writes a file of its own is the one kept', async ({
    page,
  }) => {
    await openChooser(page);
    await chooseByKeyboard(page, 'A map from your drawing');
    await expect
      .poll(() => parameter(page, 'map_file'), { timeout: 15000 })
      .toBeTruthy();
    // The file box reads a file in its own time: the map writes meanwhile.
    await page.evaluate(() => {
      const input = document.getElementById('param-map_file');
      const transfer = new DataTransfer();
      transfer.items.add(
        new File(
          [
            '<svg xmlns="http://www.w3.org/2000/svg" width="340mm" height="240mm" viewBox="0 0 340 240">' +
              '<rect x="20" y="20" width="300" height="2"/>' +
              '<rect x="300" y="200" width="20" height="20"/></svg>',
          ],
          'station.svg',
          { type: 'image/svg+xml' }
        )
      );
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('tactileMapPanel').__forgeMapPanel.update();
    });
    await expect(page.locator('#tactileMapDrawingHeld')).toHaveText(
      'Your drawing: station.svg, 2 shapes.',
      { timeout: 15000 }
    );
    // Its own map, of its own two shapes, in place of the sample's.
    await page.waitForTimeout(1500);
    expect(
      await page.evaluate(() =>
        document
          .getElementById('tactileMapPanel')
          .__forgeMapPanel.plan.features.map((f) => f.class)
      )
    ).toEqual(['area', 'area']);
    expect(await parameter(page, 'map_width_mm')).toBe(320);
    expect(await parameter(page, 'map_file_kind')).toBe('levels');
    await expect(
      page.locator('#tactileMapSteps-step-1 .file-info')
    ).toContainText('station.svg');
  });

  test('a photo: the file box offers pictures and DXFs, and a colored picture, cropped too, stays in the steps and opens as a map', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openChooser(page);
    await chooseByKeyboard(page, 'A map from your drawing');
    // A test hands its file past the box's filter, so the filter is read.
    await expect(page.locator('#param-map_file')).toHaveAttribute(
      'accept',
      '.svg,.png,.jpg,.jpeg,.dxf'
    );
    // Streets drawn pale over a park, a lake and five buildings: in Colors
    // the shapes are close in lightness, which sends a charm to its editor.
    const picture = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 1200;
      c.height = 900;
      const x = c.getContext('2d');
      const box = (color, ...r) => {
        x.fillStyle = color;
        x.fillRect(...r);
      };
      box('#f2efe9', 0, 0, 1200, 900);
      box('#aad3df', 0, 700, 1200, 200);
      box('#c8facc', 700, 60, 400, 130);
      for (const [color, width] of [
        ['#bbb', 26],
        ['#fff', 22],
      ]) {
        x.strokeStyle = color;
        x.lineWidth = width;
        for (const [x0, y0, x1, y1] of [
          [0, 200, 1200, 220],
          [300, 0, 320, 700],
          [0, 480, 1200, 470],
          [640, 0, 650, 700],
        ]) {
          x.beginPath();
          x.moveTo(x0, y0);
          x.lineTo(x1, y1);
          x.stroke();
        }
      }
      for (const r of [
        [60, 40, 140, 100],
        [60, 270, 180, 140],
        [380, 280, 200, 120],
        [700, 520, 180, 120],
        [380, 40, 160, 90],
      ]) {
        box('#d9d0c9', ...r);
      }
      return c.toDataURL('image/png').split(',')[1];
    });
    await page.setInputFiles('#param-map_file', {
      name: 'streets.png',
      mimeType: 'image/png',
      buffer: Buffer.from(picture, 'base64'),
    });
    const start = page.locator('.trace-progress-start');
    await expect(start).toHaveText('Start conversion', { timeout: 30000 });
    // A picture still to be converted is no drawing yet: Next waits and says
    // so, and nothing the panel writes takes the picture away.
    const next = page.locator('#tactileMapSteps-next');
    await expect(next).toBeDisabled();
    await expect(page.locator('#tactileMapSteps-reason')).toHaveText(
      'Convert the picture first.'
    );
    await page.evaluate(() =>
      document.getElementById('tactileMapPanel').__forgeMapPanel.schedule(0)
    );
    await page.waitForTimeout(1000);
    await expect(start).toHaveText('Start conversion');
    await page
      .locator('.ink-controls input[type="radio"][value="colours"]')
      .check();
    await start.click();

    const surface = page.locator('#drawingEditorSurface');
    const held = page.locator('#tactileMapDrawingHeld');
    await expect(held).toHaveText(
      /^Your drawing: streets\.svg, \d+ shapes\.$/,
      { timeout: 60000 }
    );
    await expect(page.locator('#tactileMapSteps-step-1 .file-info')).toHaveText(
      'streets.svg (converted from streets.png)'
    );
    await expect(next).toBeEnabled();
    // The whole of it is on the map: a picture's pixels are no millimeters,
    // so it has a size that its plate holds, its margins around it.
    const sizes = () =>
      page.evaluate(() => {
        const p = window.stateManager.getState().parameters;
        const svg = atob(p.map_file.data.split(',')[1]);
        const mm = (name) =>
          Number(new RegExp(` ${name}="([\\d.]+)mm"`).exec(svg)?.[1]);
        return {
          drawing: [mm('width'), mm('height')].map(Math.round),
          plate: [p.map_width_mm, p.map_height_mm],
          kind: p.map_file_kind,
        };
      });
    await expect.poll(sizes, { timeout: 15000 }).toEqual({
      drawing: [500, 380],
      plate: [500, 380],
      kind: 'levels',
    });
    // The streets and the buildings stand up, the ground between them does
    // not: no shape of the plan is open where another shape stands.
    const stands = await page.evaluate(async () => {
      const { pointInPolygon } = await import('/src/js/svg-nesting.js');
      const { plan } =
        document.getElementById('tactileMapPanel').__forgeMapPanel;
      const pts = (ring) => ring.map(([x, y]) => ({ x, y }));
      const mm = 480 / 1200;
      return [
        ['a building', 130, 90],
        ['a building in a block the streets go all around', 480, 340],
        ['the ground of that block', 350, 260],
        ['the ground of another block', 450, 180],
        ['a street', 800, 210],
        ['the lake', 600, 800],
      ].map(([name, x, y]) => {
        const at = { x: x * mm, y: y * mm };
        const on = plan.features.some(
          (f) =>
            pointInPolygon(at, pts(f.ring)) &&
            !(f.holes || []).some((hole) => pointInPolygon(at, pts(hole)))
        );
        return `${name}: ${on ? 'up' : 'flat'}`;
      });
    });
    expect(stands).toEqual([
      'a building: up',
      'a building in a block the streets go all around: up',
      'the ground of that block: flat',
      'the ground of another block: flat',
      'a street: up',
      'the lake: up',
    ]);
    // The picture can still be converted at other settings.
    await expect(start).toBeVisible();
    await expect(start).toHaveText('Convert again');
    await expect(page.locator('#tactileMapSteps-step-1 .file-info')).toHaveText(
      'streets.svg (converted from streets.png)'
    );
    // Past the moment the editor opened by itself, before.
    await page.waitForTimeout(1500);
    await expect(surface).toBeHidden();
    await expect(
      page.locator('#tactileMapSteps-step-1 .svg-prep-status')
    ).toBeHidden();
    await axeClean(page, 'photo step 1');

    // Cropped in step 1 after it converted: converted again, in the steps.
    const dataOf = () =>
      page.evaluate(
        () => window.stateManager.getState().parameters.map_file.data
      );
    const uncropped = await dataOf();
    await page.locator('.trace-progress-crop').click();
    const crop = page.locator('#drawingEditorSurface .drawing-editor-crop');
    await expect(crop).toBeVisible();
    const top = crop.locator('input[type="range"]').first();
    await top.focus();
    for (let i = 0; i < 25; i += 1) await page.keyboard.press('ArrowRight');
    await crop.getByRole('button', { name: 'Save crop' }).click();
    await expect.poll(dataOf, { timeout: 60000 }).not.toBe(uncropped);
    await expect(surface).toBeHidden();
    await page.waitForTimeout(1500);
    await expect(surface).toBeHidden();

    await nextStep(page, 2, "The drawing's real width");
    await nextStep(page, 3, 'Class the shapes');
    const said = await held.textContent();
    await page.locator('#tactileMapEditDrawing').click();
    await expect(
      page.locator('#drawingEditorSurface .drawing-editor').first()
    ).toHaveAttribute('data-purpose', 'map', { timeout: 60000 });
    const selects = page.locator(
      '#drawingEditorSurface .drawing-editor-class-select'
    );
    const shapes = Number(said.match(/(\d+) shapes/)[1]);
    expect(shapes).toBeGreaterThan(5);
    await expect(selects).toHaveCount(shapes);
    await selects.nth(1).selectOption('area');
    await page.locator('#drawingEditorSurface .drawing-editor-apply').click();
    await expect(surface).toBeHidden();
    await expect
      .poll(() => parameter(page, 'map_file_kind'), { timeout: 30000 })
      .toBe('levels');
    // The line still names the drawing, where the box has the map's file.
    await expect(held).toHaveText(said);
  });

  test('a small line picture: enlarged before its lines are found, on the map at the width typed with no need of the editor, and the editor one press away in every step', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openChooser(page);
    await chooseByKeyboard(page, 'A map from your drawing');
    // A diagram as the web gives one: 300 pixels across, lines two pixels
    // thick, for a map that prints each pixel a millimeter and a half wide.
    const picture = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 300;
      c.height = 240;
      const x = c.getContext('2d');
      x.fillStyle = '#fff';
      x.fillRect(0, 0, 300, 240);
      x.strokeStyle = '#000';
      x.lineWidth = 2;
      x.strokeRect(60, 50, 160, 120);
      x.beginPath();
      x.arc(180, 110, 20, 0, 2 * Math.PI);
      x.stroke();
      for (const [x0, y0, x1, y1] of [
        [20, 50, 60, 50],
        [220, 110, 280, 110],
        [140, 50, 140, 170],
        [60, 170, 100, 220],
      ]) {
        x.beginPath();
        x.moveTo(x0, y0);
        x.lineTo(x1, y1);
        x.stroke();
      }
      return c.toDataURL('image/png').split(',')[1];
    });
    await page.setInputFiles('#param-map_file', {
      name: 'circuit.png',
      mimeType: 'image/png',
      buffer: Buffer.from(picture, 'base64'),
    });
    // A picture this small converts by itself; a bigger one waits for Start.
    const start = page.locator('.trace-progress-start');
    const held = page.locator('#tactileMapDrawingHeld');
    const waits = async () =>
      (await start.isVisible()) &&
      (await start.textContent()) === 'Start conversion';
    await expect
      .poll(
        async () =>
          (await waits()) || /Your drawing: /.test(await held.textContent()),
        { timeout: 60000 }
      )
      .toBe(true);
    if (await waits()) await start.click();
    await expect(held).toHaveText(
      /^Your drawing: circuit\.svg, \d+ shapes?\.$/,
      { timeout: 60000 }
    );
    // Four times its pixels, and the conversion says so.
    const box = await page.evaluate(() => {
      const { drawing } =
        document.getElementById('tactileMapPanel').__forgeMapPanel;
      return /viewBox="([^"]+)"/.exec(drawing.svg)[1];
    });
    expect(box).toBe('0 0 1200 960');
    await expect(page.locator('.ink-controls-summary').first()).toContainText(
      /Enlarged to 1200 px wide first, so its lines stay smooth at [\d.]+ mm\./,
      { timeout: 60000 }
    );

    // The door stands under the line that names the drawing; the drawing is
    // on the map already, and the picture can still be converted again.
    const door = page.locator('#tactileMapEditDrawing');
    await expect(
      page.locator('#tactileMapSteps-step-1').locator(door)
    ).toBeVisible();
    await expect
      .poll(() => parameter(page, 'map_file_kind'), { timeout: 15000 })
      .toBe('levels');
    await expect(door).toHaveClass(/btn-secondary/);
    await expect(start).toBeVisible();
    await expect(start).toHaveText('Convert again');
    await expect(page.locator('#tactileMapSteps-step-1 .file-info')).toHaveText(
      'circuit.svg (converted from circuit.png)'
    );
    await axeClean(page, 'small picture step 1');
    await nextStep(page, 2, "The drawing's real width");
    await expect(door).toBeHidden();
    // 100 mm for the picture's 300 pixels: its lines span 262 of them, 87 mm.
    await page.locator('#tactileMapDrawingWidth').fill('100');
    await page.locator('#tactileMapDrawingWidth').press('Tab');
    await expect
      .poll(async () => Number(await parameter(page, 'map_width_mm')), {
        timeout: 15000,
      })
      .toBeLessThan(112);
    expect(Number(await parameter(page, 'map_width_mm'))).toBeGreaterThan(104);
    await nextStep(page, 3, 'Class the shapes');
    await expect(
      page.locator('#tactileMapSteps-step-3').locator(door)
    ).toBeVisible();
    await nextStep(page, 4, 'Apply classes');
    const next = page.locator('#tactileMapSteps-next');
    await expect(next).toBeEnabled();
    const note = page.locator('#tactileMapApplyNote');
    await expect(note).toHaveText(
      'The drawing is on the map as it is drawn. To raise a line higher or take a shape off, press Edit drawing as a map. If it is right as it is, go on to the next step.'
    );
    await axeClean(page, 'small picture step 4');

    const surface = page.locator('#drawingEditorSurface');
    const selects = surface.locator('.drawing-editor-class-select');
    const openDoor = async () => {
      await tabTo(page, '#tactileMapEditDrawing');
      await page.keyboard.press('Enter');
      await expect(surface.locator('.drawing-editor').first()).toHaveAttribute(
        'data-purpose',
        'map',
        { timeout: 60000 }
      );
      await expect(surface).toBeVisible();
    };
    await openDoor();
    // The picture shows the diagram's lines, open between them as on the map.
    const lines = surface.locator(
      '[data-layer="regions"] path[data-look="level-1-area"]'
    );
    await expect(lines.first()).toBeVisible();
    await expect(
      surface.locator('[data-layer="regions"] path[data-look="opening"]')
    ).not.toHaveCount(0);
    // A press four pixels off a line, on the open ground beside it, is for
    // the line: its Class menu takes the focus.
    const beside = await lines.evaluateAll((paths) => {
      const lookAt = (x, y) => document.elementFromPoint(x, y)?.dataset.look;
      for (const path of paths) {
        const m = path.getScreenCTM();
        const all = path.getTotalLength();
        for (let i = 0; i < 400; i += 1) {
          const p = path.getPointAtLength((all * i) / 400);
          const [x, y] = [m.a * p.x + m.e, m.d * p.y + m.f];
          for (const [dx, dy] of [
            [4, 0],
            [-4, 0],
            [0, 4],
            [0, -4],
          ]) {
            if (lookAt(x + dx, y + dy) === 'opening')
              return { x: x + dx, y: y + dy, key: path.dataset.region };
          }
        }
      }
      return null;
    });
    expect(beside).not.toBeNull();
    await page.mouse.click(beside.x, beside.y);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.activeElement?.querySelector(
              '.drawing-editor-class-select'
            )?.dataset.original
        )
      )
      .toBe(beside.key);

    // Every shape taken off: the step says so, and Next waits.
    await surface.getByRole('button', { name: 'Choose several' }).click();
    const bar = surface.locator('.drawing-editor-choose-bar');
    await surface.getByRole('button', { name: 'All', exact: true }).click();
    await surface
      .getByLabel('Class for the chosen shapes')
      .selectOption('ignore');
    await bar.getByRole('button', { name: 'Set class' }).click();
    await surface.locator('.drawing-editor-apply').click();
    await expect(surface).toBeHidden();
    await expect(next).toBeDisabled();
    await expect(page.locator('#tactileMapSteps-reason')).toHaveText(
      'Apply classes in the editor first.'
    );
    await expect(note).toHaveText(
      'Every shape is set to Ignore, so nothing is on the map. Edit drawing as a map opens the editor: give the shapes you want a class there, then press Apply classes.'
    );
    await expect(door).toHaveClass(/btn-primary/);

    await openDoor();
    await selects.first().selectOption('wall');
    await surface.locator('.drawing-editor-apply').click();
    await expect(surface).toBeHidden();
    await expect(door).toBeFocused();
    await expect(door).toHaveClass(/btn-secondary/);
    await expect(note).toHaveText(
      /^Applied: 1 of \d+ shapes? is on the map\. The plates in the next step follow what you applied\.$/
    );
    await expect(next).toBeEnabled();
    await nextStep(page, 5, 'Check and print');
    await expect(
      page.locator('#tactileMapSteps-step-5').locator(door)
    ).toBeVisible();
    await expect(page.locator('#tactileMapSummary')).toHaveText(
      /^(One plate|\d+ plates) of /,
      { timeout: 10000 }
    );
  });

  test('a circuit diagram: its wires come apart as it is converted, one is raised by itself, and the switch keeps them together', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openChooser(page);
    await chooseByKeyboard(page, 'A map from your drawing');
    // A chip, a wire that stops three pixels short of it, and a wire that
    // crosses that one: everything but the gap touches.
    const picture = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 1000;
      c.height = 800;
      const x = c.getContext('2d');
      x.fillStyle = '#fff';
      x.fillRect(0, 0, 1000, 800);
      x.fillStyle = '#000';
      x.strokeStyle = '#000';
      x.lineWidth = 8;
      x.strokeRect(604, 204, 292, 392);
      x.fillRect(100, 396, 497, 8);
      x.fillRect(346, 100, 8, 600);
      x.fillRect(346, 692, 400, 8);
      x.fillRect(742, 600, 8, 100);
      return c.toDataURL('image/png').split(',')[1];
    });
    await page.setInputFiles('#param-map_file', {
      name: 'circuit.png',
      mimeType: 'image/png',
      buffer: Buffer.from(picture, 'base64'),
    });
    const start = page.locator('.trace-progress-start');
    const held = page.locator('#tactileMapDrawingHeld');
    const said = page.locator('.ink-controls-summary').first();
    const apart = page.getByLabel('Separate the lines');
    const convert = async () => {
      await start.click();
      await expect(start).toHaveText('Convert again', { timeout: 60000 });
      await expect(held).toHaveText(/^Your drawing: circuit\.svg, /, {
        timeout: 60000,
      });
    };
    await expect(start).toHaveText('Start conversion', { timeout: 30000 });
    await expect(apart).toBeChecked();
    await convert();
    await expect(said).toContainText(
      'Lines that touch were separated: 3 lines. 1 small gap was joined.'
    );
    await expect(held).toHaveText('Your drawing: circuit.svg, 4 shapes.');
    await axeClean(page, 'circuit step 1');

    await nextStep(page, 2, "The drawing's real width");
    await nextStep(page, 3, 'Class the shapes');
    await tabTo(page, '#tactileMapEditDrawing');
    await page.keyboard.press('Enter');
    const surface = page.locator('#drawingEditorSurface');
    await expect(surface.locator('.drawing-editor').first()).toHaveAttribute(
      'data-purpose',
      'map',
      { timeout: 60000 }
    );
    const selects = surface.locator('.drawing-editor-class-select');
    const regions = surface.locator('[data-layer="regions"] path');
    await expect(regions).toHaveCount(4);
    // The wire across, found by a press on it, left of the one it crosses.
    const across = await regions.evaluateAll((all) => {
      const boxes = all.map((p) => ({ p, b: p.getBoundingClientRect() }));
      const { p, b } = boxes
        .filter(({ b }) => b.height < 30)
        .sort((m, n) => n.b.width - m.b.width)[0];
      return {
        key: p.dataset.region,
        x: b.left + b.width * 0.2,
        y: b.top + b.height / 2,
      };
    });
    await page.mouse.click(across.x, across.y);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            document.activeElement?.querySelector(
              '.drawing-editor-class-select'
            )?.dataset.original
        )
      )
      .toBe(across.key);
    await page.evaluate(() => document.activeElement.blur());
    // A class on the floor, like the drawing's own, says it changes nothing
    // and names the classes that raise the wire.
    await selects.nth(Number(across.key)).selectOption('walkway');
    await expect(surface.locator('.drawing-editor-status')).toHaveText(
      'Walkway is on the floor level, the same height as before. To raise it, choose a class on a higher level, such as Route or Wall.'
    );
    await selects.nth(Number(across.key)).selectOption('wall');
    await expect(surface.locator('.drawing-editor-status')).not.toContainText(
      'same height'
    );
    await expect(
      surface.locator('[data-layer="regions"] path[data-look="level-3-line"]')
    ).toHaveCount(1);
    await surface.locator('.drawing-editor-apply').click();
    await expect(surface).toBeHidden();
    // One wire at the wall's height, whole: across the one it crosses and up
    // to the middle of the chip's side. The rest stays at the floor.
    const lines = await page.evaluate(() => {
      const { plan } =
        document.getElementById('tactileMapPanel').__forgeMapPanel;
      const wall = plan.features.filter((f) => f.class === 'wall');
      const xs = wall.flatMap((f) => (f.points || []).map(([x]) => x));
      return {
        classes: plan.features.map((f) => f.class).sort(),
        walls: wall.map((f) => f.kind),
        long: (Math.max(...xs) - Math.min(...xs)) / plan.size.w,
      };
    });
    expect(lines.classes).toEqual(['area', 'area', 'wall']);
    expect(lines.walls).toEqual(['line']);
    // 100 to 604 of a drawing from 100 to 900.
    expect(lines.long).toBeGreaterThan(0.58);
    expect(lines.long).toBeLessThan(0.66);
    // The preview paints the wall in the top level's color, the rest in the
    // floor's, so the raised wire shows from above.
    const painted = () =>
      page.evaluate(() => {
        const geometry = window.previewManager?.mesh?.geometry;
        const color = geometry?.attributes?.color;
        if (!geometry?.userData.heightBanded || !color) return null;
        const css = getComputedStyle(document.documentElement);
        const want = (name) => {
          const hex = css.getPropertyValue(name).trim().slice(1);
          return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
        };
        // The preview keeps colors as the page gives them, 0..1 of 255.
        const srgb = (c) => Math.round(255 * c);
        const count = (rgb) => {
          let n = 0;
          for (let v = 0; v < color.count; v += 3) {
            const got = [color.getX(v), color.getY(v), color.getZ(v)].map(srgb);
            if (got.every((g, k) => Math.abs(g - rgb[k]) <= 1)) n++;
          }
          return n;
        };
        return {
          top: count(want('--drawing-editor-level-3')),
          floor: count(want('--drawing-editor-level-1')),
        };
      });
    await expect
      .poll(async () => (await painted())?.top ?? 0, { timeout: 60000 })
      .toBeGreaterThan(0);
    const faces = await painted();
    expect(faces.top).toBeGreaterThan(0);
    expect(faces.floor).toBeGreaterThan(faces.top);

    // With the switch off the wires are the one shape they touch to make.
    await page.locator('#tactileMapSteps-back').click();
    await page.locator('#tactileMapSteps-back').click();
    await apart.focus();
    await page.keyboard.press('Space');
    await expect(apart).not.toBeChecked();
    await convert();
    await expect(said).not.toContainText('separated');
    await expect(said).not.toContainText('gap');
    await expect(
      page.locator('.ink-controls input[type="radio"][value="colours"]')
    ).toBeVisible();
    await page
      .locator('.ink-controls input[type="radio"][value="colours"]')
      .check();
    await expect(apart).toBeDisabled();
    await expect(page.locator('label', { has: apart })).toHaveCSS(
      'opacity',
      '0.5'
    );

    // On a phone held sideways the settings keep to their column.
    await page.setViewportSize({ width: 844, height: 390 });
    const pastTheEdge = () =>
      page.locator('.ink-controls').evaluate((panel) => {
        const { right } = panel.getBoundingClientRect();
        return [...panel.querySelectorAll('*')]
          .filter((el) => el.getBoundingClientRect().right > right)
          .map((el) => el.id || el.className);
      });
    await expect.poll(pastTheEdge).toEqual([]);
  });

  test('Undo and Redo: a picture made into a map, its width, a class and the margin, one at a time, with the controls left where they are', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await page.addInitScript(() => {
      window.__said = [];
      new MutationObserver((changes) => {
        for (const { target } of changes) {
          const at = target.nodeType === 1 ? target : target.parentElement;
          const live = at?.closest(
            '[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"]'
          );
          const text = live?.textContent.trim();
          if (text) window.__said.push(text);
        }
      }).observe(document, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    });
    await openChooser(page);
    await chooseByKeyboard(page, 'A map from your drawing');
    const undo = page.locator('#undoBtn');
    const redo = page.locator('#redoBtn');
    await expect
      .poll(() => parameter(page, 'map_file'), { timeout: 30000 })
      .toBe('levels_whole.svg');
    // The map has written its parameters; the person has done nothing yet.
    await expect(undo).toBeDisabled();

    const map = () =>
      page.evaluate(() => {
        const { plan, drawing } =
          document.getElementById('tactileMapPanel').__forgeMapPanel;
        return {
          drawing: drawing?.name ?? null,
          classes: [...new Set(plan.features.map((f) => f.class))].sort(),
          w: plan.size.w,
        };
      });
    const sample = await map();
    const picture = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 1000;
      c.height = 800;
      const x = c.getContext('2d');
      x.fillStyle = '#fff';
      x.fillRect(0, 0, 1000, 800);
      x.fillStyle = '#000';
      x.fillRect(100, 100, 800, 50);
      x.fillRect(600, 400, 300, 300);
      return c.toDataURL('image/png').split(',')[1];
    });
    await page.setInputFiles('#param-map_file', {
      name: 'two-shapes.png',
      mimeType: 'image/png',
      buffer: Buffer.from(picture, 'base64'),
    });
    const start = page.locator('.trace-progress-start');
    const held = page.locator('#tactileMapDrawingHeld');
    await expect(start).toHaveText('Start conversion', { timeout: 30000 });
    await start.click();
    await expect(held).toHaveText('Your drawing: two-shapes.svg, 2 shapes.', {
      timeout: 60000,
    });
    await expect.poll(async () => (await map()).classes).toEqual(['area']);
    await expect
      .poll(() => parameter(page, 'map_file'), { timeout: 30000 })
      .toBe('levels_whole.svg');
    const converted = await map();

    await nextStep(page, 2, "The drawing's real width");
    const width = page.locator('#tactileMapDrawingWidth');
    const startWidth = await width.inputValue();
    await width.fill('180');
    await width.press('Tab');
    await expect.poll(async () => (await map()).w).toBeLessThan(181);
    const narrowed = await map();

    await nextStep(page, 3, 'Class the shapes');
    await page.locator('#tactileMapEditDrawing').click();
    const surface = page.locator('#drawingEditorSurface');
    const selects = surface.locator('.drawing-editor-class-select');
    await expect(selects).toHaveCount(2, { timeout: 60000 });
    await selects.nth(0).selectOption('wall');
    await surface.locator('.drawing-editor-apply').click();
    await expect(surface).toBeHidden();
    await expect
      .poll(async () => (await map()).classes)
      .toEqual(['area', 'wall']);
    const classed = await map();

    await nextStep(page, 4, 'Apply classes');
    await nextStep(page, 5, 'Check and print');
    const margin = page.locator('#tactileMapMargin');
    await margin.fill('20');
    await margin.press('Tab');
    await margin.scrollIntoViewIfNeeded();
    await expect
      .poll(() => parameter(page, 'margin_mm'), { timeout: 10000 })
      .toBe(20);

    // Sentences that come close together are said as one message, so this
    // run, quicker than any hand, can hear the width's scale and the
    // margin's undo together: a sentence counts wherever it is in a message.
    const hears = (text) =>
      expect
        .poll(
          () =>
            page.evaluate(
              (t) => window.__said.some((said) => said.includes(t)),
              text
            ),
          { timeout: 10000, message: `heard: ${text}` }
        )
        .toBe(true);

    // Back by the button: the controls stay where the person is.
    const stood = await margin.boundingBox();
    await undo.click();
    await hears('Undid: margin → 10 mm');
    await expect(margin).toHaveValue('10');
    await expect
      .poll(() => parameter(page, 'margin_mm'), { timeout: 10000 })
      .toBe(10);
    expect(await margin.boundingBox()).toEqual(stood);
    expect(await map()).toEqual(classed);
    // Back by the keyboard.
    await page.keyboard.press('Control+z');
    await hears("Undid: the map's shapes");
    expect(await map()).toEqual(narrowed);
    await page.keyboard.press('Control+z');
    await hears(`Undid: drawing width → ${startWidth} mm`);
    expect(await map()).toEqual(converted);
    await expect(width).toHaveValue(startWidth);
    await page.keyboard.press('Control+z');
    await hears('Undid: drawing → none');
    expect(await map()).toEqual(sample);
    await expect(undo).toBeDisabled();
    await expect(redo).toBeFocused();
    await expect(held).toBeHidden();

    // And on again: the picture is in the file control, to convert again.
    await redo.click();
    await hears('Redid: drawing → two-shapes.svg');
    expect(await map()).toEqual(converted);
    await expect
      .poll(() => parameter(page, 'map_file'), { timeout: 30000 })
      .toBe('levels_whole.svg');
    await redo.click();
    await hears('Redid: drawing width → 180 mm');
    expect(await map()).toEqual(narrowed);
    await redo.click();
    await hears("Redid: the map's shapes");
    expect(await map()).toEqual(classed);
    await redo.click();
    await hears('Redid: margin → 20 mm');
    await expect(margin).toHaveValue('20');
    await expect(redo).toBeDisabled();
    for (let i = 0; i < 4; i += 1) {
      await page.locator('#tactileMapSteps-back').click();
    }
    await expect(start).toHaveText('Convert again');
    await expect(start).toBeVisible();
    const said = await page.evaluate(() => window.__said);
    expect(said.filter((text) => text.includes('[object'))).toEqual([]);
  });

  test('on a phone, Undo and Redo leave the Customizer where it is scrolled', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openChooser(page);
    await chooseByKeyboard(page, 'A map from your drawing');
    await page.setInputFiles('#param-map_file', {
      name: 'station.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="340mm" height="240mm" viewBox="0 0 340 240">' +
          '<rect x="20" y="20" width="300" height="2"/>' +
          '<rect x="300" y="200" width="20" height="20"/></svg>'
      ),
    });
    await expect(page.locator('#tactileMapDrawingHeld')).toHaveText(
      'Your drawing: station.svg, 2 shapes.',
      { timeout: 30000 }
    );
    await nextStep(page, 2, "The drawing's real width");
    await page.setViewportSize({ width: 412, height: 915 });
    const drawer = page.locator('#mobileDrawerToggle');
    await expect(drawer).toBeVisible();
    if ((await drawer.getAttribute('aria-expanded')) === 'false')
      await drawer.click();
    const width = page.locator('#tactileMapDrawingWidth');
    await width.fill('200');
    await width.press('Tab');
    const undo = page.locator('#undoBtn');
    const redo = page.locator('#redoBtn');
    await expect(redo).toBeDisabled();
    await width.evaluate((field) => field.scrollIntoView({ block: 'center' }));
    const scroll = () =>
      page.locator('#paramPanel').evaluate((panel) => panel.scrollTop);
    await expect.poll(scroll).toBeGreaterThan(100);
    // The drawer has slid all the way in.
    await expect
      .poll(async () => (await undo.boundingBox()).x)
      .toBeGreaterThan(0);
    const at = await scroll();
    // A press at the button's place: click() itself would scroll to it.
    const press = async (button) => {
      const box = await button.boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    };
    await press(undo);
    await expect(width).toHaveValue('340');
    expect(await scroll()).toBe(at);
    // Nothing is left to redo: the button hands the keyboard to its partner.
    await press(redo);
    await expect(width).toHaveValue('200');
    await expect(undo).toBeFocused();
    expect(await scroll()).toBe(at);
  });

  test('a station drawing: every station class, turnstiles and an escalator turned as drawn, my SeaTac set in step 3, and the key in its words', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openChooser(page);
    await chooseByKeyboard(page, 'A map from your drawing');
    // Three lines 100 mm long, two turnstile bars lying across the drawing
    // 4 mm apart, an escalator's three chevrons pointing down it, and a
    // ticket machine, on a drawing 340 x 240 mm.
    const chevron = (tx, ty) =>
      [
        [0, -1.704],
        [4.165, -5.869],
        [5.017, -5.017],
        [0, 0],
        [-5.017, -5.017],
        [-4.165, -5.869],
      ]
        .map(([x, y], i) => `${i ? 'L' : 'M'} ${tx + x} ${ty + y}`)
        .join(' ') + ' Z';
    const drawing =
      '<svg xmlns="http://www.w3.org/2000/svg" width="340mm" height="240mm" viewBox="0 0 340 240">' +
      '<rect x="20" y="20" width="100" height="1.5"/>' +
      '<rect x="20" y="60" width="100" height="5"/>' +
      '<rect x="20" y="100" width="100" height="2.4"/>' +
      '<rect x="200" y="20" width="4" height="2"/>' +
      '<rect x="200" y="24" width="4" height="2"/>' +
      [0, 1, 2]
        .map((i) => `<path d="${chevron(250, 120 + 6.3 * i)}"/>`)
        .join('') +
      '<rect x="280" y="180" width="16" height="16"/>' +
      '</svg>';
    await page.setInputFiles('#param-map_file', {
      name: 'station.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(drawing),
    });
    await expect(page.locator('#tactileMapDrawingHeld')).toHaveText(
      'Your drawing: station.svg, 9 shapes.',
      { timeout: 30000 }
    );
    await nextStep(page, 2, "The drawing's real width");
    await nextStep(page, 3, 'Class the shapes');
    await tabTo(page, '#tactileMapEditDrawing');
    await page.keyboard.press('Enter');
    await expect(
      page.locator('#drawingEditorSurface .drawing-editor').first()
    ).toHaveAttribute('data-purpose', 'map', { timeout: 60000 });
    const selects = page.locator(
      '#drawingEditorSurface .drawing-editor-class-select'
    );
    const classes = [
      'shoreline',
      'fare-zone',
      'platform-edge',
      'turnstile',
      'turnstile',
      'escalator',
      'escalator',
      'escalator',
      'ticket-machine',
    ];
    await expect(selects).toHaveCount(classes.length);
    for (const [i, cls] of classes.entries()) {
      await selects.nth(i).selectOption(cls);
    }
    await tabTo(page, '#drawingEditorSurface .drawing-editor-apply');
    await page.keyboard.press('Enter');
    await expect(page.locator('#drawingEditorSurface')).toBeHidden();
    await expect
      .poll(() => parameter(page, 'map_file_kind'), { timeout: 30000 })
      .toBe('levels');
    await tabTo(page, '#tactileMapSymbolSet-forge-basic');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(
      page.locator('#tactileMapSymbolSet-seatac-station')
    ).toBeChecked();
    await axeClean(page, 'station step 3');

    const { features, rows, set } = await page.evaluate(() => {
      const panel = document.getElementById('tactileMapPanel').__forgeMapPanel;
      return {
        features: panel.plan.features.map((f) => ({
          class: f.class,
          kind: f.kind,
          angle: f.angle ?? null,
        })),
        rows: panel.labeled().key.entries.map((e) => `${e.name}: ${e.shape}`),
        set: panel.labeled().key.set,
      };
    });
    expect(set).toEqual({
      key: 'seatac-station',
      name: 'SeaTac station symbols',
    });
    const of = (cls) => features.filter((f) => f.class === cls);
    // Each bar is a gate, lying across; the three chevrons are one
    // escalator, pointing down the map.
    expect(of('turnstile').map((f) => [f.kind, Math.abs(f.angle)])).toEqual([
      ['point', 90],
      ['point', 90],
    ]);
    expect(of('escalator').map((f) => [f.kind, f.angle])).toEqual([
      ['point', 90],
    ]);
    for (const cls of ['shoreline', 'fare-zone', 'platform-edge']) {
      expect(
        of(cls).map((f) => f.kind),
        cls
      ).toEqual(['line']);
    }
    expect(rows).toEqual(
      expect.arrayContaining([
        'Escalator: three chevrons 18.5 mm long, pointing the way it runs',
        'Turnstile: a bar 2 by 4 mm',
        'Ticket machine: an outlined square 15.8 mm holding a T',
        'Platform edge: a chain of beads 2.4 mm wide, a block on each, the beads low and the blocks middle',
        'Paid fare zone: a band 5 mm wide with bars across it, the band low and the bars middle',
        'Shoreline side: short dashes 1.5 mm wide, 3 mm long and 3 mm apart, low',
      ])
    );
    await nextStep(page, 4, 'Apply classes');
    await nextStep(page, 5, 'Check and print');
    await axeClean(page, 'station step 5');
  });
});
