/**
 * Shapes on a braille dot display, from the drawing editor of the real page to the pins
 * of a pretend display. Where each shape has to stand is worked out here once more, from
 * the outlines on the screen and with the browser's own geometry. What the line of braille
 * has to say comes from the app's own liblouis, which runs here a second time.
 *
 * What a pretend display proves is the page's half. How it feels takes a hand.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { PNG } from 'pngjs';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { installTables, loadLiblouis, translate } from '../../src/js/liblouis-engine.js';
import {
  announcementMark,
  announcementsSince,
  attachInvariants,
  expectNoPageErrors,
  recordAnnouncements,
} from './helpers/invariants.js';
import { pretendDotPad, pretendMonarch } from './helpers/pretend-displays.js';
import { previewSettled } from './helpers/preview-settled.js';
import { dismissSaveQuestion } from './helpers/save-question.js';

const fixture = (name) => path.join(process.cwd(), 'tests', 'fixtures', 'svg-edit', name);
const BIRD = fixture('bird-drawing.svg');
const TWO_PAPERS = fixture('two-papers.svg');
const FLAG = '/?flag_dot_display=true';

/** The code of the display, by its file on the dev server and in a build. */
const DISPLAY_CODE = /\/dot-display\/panel\.js|\/panel-[\w-]+\.js/;
const NOT_LOADED =
  'Part of the app did not load, so the braille dot display is not available. Check your connection, then reload the page.';

// `moves` is how long the pins of a display move, in ms.
const DOT_PAD = { name: 'Dot Pad', pretend: pretendDotPad, cols: 60, rows: 40, lineCells: 20, moves: 300 };
const MONARCH = { name: 'Monarch', pretend: pretendMonarch, cols: 96, rows: 36, lineCells: 32, moves: 3000 };

// The bird, by its rows: the page behind it, one of its feathers, and its own six shapes.
const PAGE = 0;
const FEATHER = 3;
const BIRD_ALONE = [1, 2, 3, 4, 5, 6];
const ALL = [PAGE, ...BIRD_ALONE];

const ONLY = 'Only this shape';
const section = (page) => page.locator('details[data-section="dots"]:visible');
const control = (page, name) => section(page).getByRole('button', { name, exact: true });
const row = (page, index) => page.locator(`.svg-prep-object[data-index="${index}"]:visible`);

test.beforeEach(async ({ page }) => {
  test.setTimeout(240000);
  attachInvariants(page);
  await recordAnnouncements(page);
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
});

test.afterEach(async ({ page }) => expectNoPageErrors(page));

/** Waits for a sentence that the page says of its own accord, and in this live region. */
const said = (page, region, text) =>
  expect
    .poll(() => page.evaluate(() => window.__announcements.map(({ region, text }) => ({ region, text }))), {
      timeout: 60000,
    })
    .toContainEqual({ region, text });

/** Its loading screen lies over the page until the engine is there. */
async function openApp(page, address = FLAG) {
  await page.goto(address);
  await page.waitForSelector('body[data-wasm-ready="true"]', { timeout: 120000 });
}

/** The page's own editor, on a drawing of the person's, with no model behind it. */
async function openDoor(page, address = FLAG) {
  await openApp(page, address);
  await page.locator('#accessibilitySpotlights > summary').click();
  await page.locator('#svgEditFileInput').setInputFiles(BIRD);
  // What it says of a drawing that has just opened. Either can be the last, and the
  // first of them is in the editor's status line before that.
  await said(page, '#srAnnouncer', 'bird-drawing.svg opened for editing, 7 shapes.');
  await said(page, 'div.sr-only', '6 shapes are On.');
}

/** A setting of the Customizer, with the groups around it open. */
async function setting(page, name) {
  const control = page.locator(`#param-${name}`);
  await expect(control).toBeAttached({ timeout: 120000 });
  await control.evaluate((element) => {
    for (let group = element.closest('details'); group; group = group.parentElement.closest('details')) {
      group.open = true;
    }
  });
  return control;
}

/** Waits until nothing more is said. */
async function quiet(page) {
  await expect(async () => {
    const before = await announcementMark(page);
    await page.waitForTimeout(2000);
    expect(await announcementMark(page)).toBe(before);
  }).toPass({ timeout: 60000 });
}

/** Changes a setting of the model, and waits until it has been drawn and nothing more is said of it. */
async function changeModel(page, act) {
  await act();
  await expect(page.locator('.preview-state-indicator')).not.toHaveClass(/state-current/);
  await previewSettled(page);
  await quiet(page);
}

/**
 * The editor in the Customizer of the charm maker, once the model has been drawn. While
 * the editor is open the model rests, and only a setting has it drawn again.
 */
async function openCharm(page) {
  await openApp(page);
  await page.selectOption('#charmVariantSelect', 'q-charm');
  await page.click('#openCharmMakerBtn');
  await dismissSaveQuestion(page);
  await changeModel(page, async () => (await setting(page, 'design_file')).setInputFiles(BIRD));
  await page.locator('.svg-prep-edit-btn').click();
  await expect(row(page, 0)).toBeVisible({ timeout: 60000 });
  await quiet(page);
}

/** On a phone the panel is shut at first. */
async function openSection(page) {
  if (!(await section(page).count())) await page.getByRole('button', { name: 'Shapes', exact: true }).click();
  await section(page).locator('> summary').click();
}

async function connect(page, name) {
  await openSection(page);
  await control(page, `Connect a ${name}`).click();
  await expect(control(page, ONLY)).toBeFocused();
}

/** Every text of the editor's status line from now on, and where it is empty. */
const statusTexts = (page) =>
  page.evaluateHandle(() => {
    const line = [...document.querySelectorAll('.drawing-editor-status')].find((one) => one.checkVisibility());
    const texts = [];
    new MutationObserver(() => texts.push(line.textContent)).observe(line, { childList: true });
    return texts;
  });

/** Does something, and holds what is said of it against these sentences. */
async function expectHeard(page, act, sentences) {
  const mark = await announcementMark(page);
  const heard = async () => (await announcementsSince(page, mark)).map(({ text }) => text);
  await act();
  await expect.poll(heard, { timeout: 20000 }).toEqual(sentences);
  // One too many would be said by then.
  await page.waitForTimeout(1000);
  expect(await heard()).toEqual(sentences);
}

/**
 * The pins that each shape's outline runs over, by its row, while the whole drawing
 * shows: as large as it can be, with one blank pin all round. The page behind the bird
 * takes no room there, unless it is `withPage`. With `isFilled`, the pins whose middle
 * lies in the shape.
 */
function outlines(page, { cols, rows }, { isFilled = false, withPage = false } = {}) {
  return page.evaluate(
    ([cols, rows, isFilled, isCounted]) => {
      const svg = [...document.querySelectorAll('.svg-prep-result-pane svg')].find((one) => one.checkVisibility());
      const shapes = [...svg.querySelectorAll('.svg-prep-hit-path')];
      const boxes = shapes.filter(({ dataset }) => isCounted || dataset.index !== '0').map((shape) => shape.getBBox());
      const left = Math.min(...boxes.map(({ x }) => x));
      const top = Math.min(...boxes.map(({ y }) => y));
      const right = Math.max(...boxes.map(({ x, width }) => x + width));
      const bottom = Math.max(...boxes.map(({ y, height }) => y + height));
      const pin = Math.max((right - left) / (cols - 2), (bottom - top) / (rows - 2));
      const at = (value, from, to, count) => Math.floor((value - (from + to) / 2) / pin + count / 2);
      const middle = (place, from, to, count) => (from + to) / 2 + (place + 0.5 - count / 2) * pin;
      const found = {};
      for (const shape of shapes) {
        const pins = new Set();
        for (let k = 0; isFilled && k < cols * rows; k++) {
          const [col, line] = [k % cols, Math.floor(k / cols)];
          const point = { x: middle(col, left, right, cols), y: middle(line, top, bottom, rows) };
          if (shape.isPointInFill(point)) pins.add([col, line].join());
        }
        for (let walked = 0; !isFilled && walked <= shape.getTotalLength(); walked += pin / 4) {
          const { x, y } = shape.getPointAtLength(walked);
          pins.add([at(x, left, right, cols), at(y, top, bottom, rows)].join());
        }
        found[shape.dataset.index] = [...pins].map((key) => key.split(',').map(Number));
      }
      return found;
    },
    [cols, rows, isFilled, withPage]
  );
}

const around = ([x, y]) => [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => [x + dx, y + dy]));
/** How much of an outline has a pin up on it or right beside it, from 0 to 1. */
const share = (pins, outline) =>
  outline.filter((pin) => around(pin).some(([x, y]) => pins[y]?.[x] === '#')).length / outline.length;
const upCount = (pins) => pins.join('').replaceAll('.', '').length;

/** Waits until the pins have stood for a while, by default for a second after they stopped. */
const atRest = (display, { moves }, ms = moves + 1000) =>
  expect.poll(display.quietFor, { timeout: 60000 }).toBeGreaterThan(ms);

/**
 * Holds the pins against the shapes that should be up, by their rows.
 * @returns {{notUp: number[], elsewhere: number}} The rows whose outline is not all
 *   there, and how many pins are up where none of these shapes is
 */
function against(pins, shapes, indexes) {
  const near = new Set(
    indexes
      .flatMap((index) => shapes[index])
      .flatMap(around)
      .map(String)
  );
  const up = pins.flatMap((line, y) => [...line].flatMap((pin, x) => (pin === '#' ? [`${x},${y}`] : [])));
  return {
    notUp: indexes.filter((index) => share(pins, shapes[index]) < 1),
    elsewhere: up.filter((pin) => !near.has(pin)).length,
  };
}
const JUST_THESE = { notUp: [], elsewhere: 0 };

/** liblouis with the table that the line is made from. */
async function loadBraille() {
  const from = (...parts) => path.join(process.cwd(), ...parts);
  const engine = await loadLiblouis(() => import(pathToFileURL(from('vendor', 'liblouis', 'liblouis.mjs')).href), {
    wasmUrl: from('public', 'wasm', 'liblouis', 'liblouis.wasm'),
  });
  const { closure } = JSON.parse(readFileSync(from('public', 'liblouis', 'tables.json'), 'utf8'));
  const read = (name) => ({ name, bytes: readFileSync(from('public', 'liblouis', 'tables', name)) });
  installTables(engine, closure.map(read));
  return engine;
}

/** The parts in which a line of so many cells has a sentence: as many whole words as there is room for. */
async function partsOf(sentence, { lineCells }) {
  const { braille } = translate(await loadBraille(), 'en-ueb-g1.ctb', sentence);
  const parts = [];
  for (const word of braille.split('\u2800')) {
    const longer = parts.length ? `${parts.at(-1)}\u2800${word}` : word;
    if (parts.length && longer.length <= lineCells) parts.pop();
    parts.push(longer.length <= lineCells ? longer : word);
  }
  return parts.map((part) => [...part].map((cell) => cell.charCodeAt(0) - 0x2800));
}

/** Waits until the line of braille begins this sentence, as far as it has room. */
const expectOnLine = async (display, kind, sentence) =>
  expect.poll(display.line, { message: sentence, timeout: 15000 }).toEqual((await partsOf(sentence, kind))[0]);

for (const kind of [DOT_PAD, MONARCH]) {
  const { name, rows } = kind;
  test(`a ${name} has the shapes that are up, shows the one a person is on by itself, and lowers it when it is Off`, async ({
    page,
  }) => {
    const display = await kind.pretend(page);
    const asked = [];
    page.on('request', (request) => DISPLAY_CODE.test(request.url()) && asked.push(request.url()));
    let shapes;
    let whole;

    await test.step('connecting puts every outline that is On or Cut out on the pins', async () => {
      await openDoor(page);
      shapes = await outlines(page, kind, { withPage: true });
      await row(page, PAGE).getByRole('radio', { name: 'Cut out' }).check();
      await said(page, 'div.sr-only', 'Preview updated.');
      expect(asked, 'the code of the display waits until its section opens').toEqual([]);
      await expectHeard(page, () => connect(page, name), [
        `Connecting to the ${name}.`,
        `${name} connected. 7 shapes are up. Lift your hands each time the pins move.`,
      ]);
      expect(asked).not.toEqual([]);
      await expect.poll(async () => against(await display.pins(), shapes, ALL)).toEqual(JUST_THESE);
      whole = await display.pins();
      expect(whole[0] + whole[rows - 1], 'one blank pin above and below').not.toContain('#');
      await expectOnLine(display, kind, `${name} connected. 7 shapes are up. Lift your hands each time the pins move.`);
    });

    await test.step('no pin moves when a person comes to a shape', async () => {
      await atRest(display, kind);
      await display.forget();
      await expectHeard(page, () => row(page, FEATHER).focus(), []);
      await expectOnLine(display, kind, 'Shape 4, On.');
      await page.waitForTimeout(5000);
      // The line of a Monarch is pins as well, so its picture comes again with that.
      for (const { pins } of await display.pictures()) expect(pins).toEqual(whole);
      expect(await display.pins()).toEqual(whole);
    });

    await test.step('one button shows that shape by itself, and all of them again', async () => {
      const only = control(page, ONLY);
      await expectHeard(page, () => only.click(), ['Only Shape 4.']);
      await expect(only).toHaveAttribute('aria-pressed', 'true');
      await expect
        .poll(async () => against(await display.pins(), shapes, [FEATHER]), { timeout: 15000 })
        .toEqual(JUST_THESE);
      await expectOnLine(display, kind, 'Only Shape 4.');
      await expectHeard(page, () => only.click(), ['All 7 shapes.']);
      await expect(only).toHaveAttribute('aria-pressed', 'false');
      await expect.poll(display.pins, { timeout: 15000 }).toEqual(whole);
    });

    await test.step('turned Off it goes down and stays down, and Undo brings it back', async () => {
      await row(page, FEATHER).focus();
      await page.keyboard.press('Tab');
      await expectHeard(page, () => page.keyboard.press('ArrowLeft'), ['5 shapes are On.']);
      await expect
        .poll(async () => against(await display.pins(), shapes, ALL).notUp, { timeout: 15000 })
        .toEqual([FEATHER]);
      const without = await display.pins();
      await display.forget();
      await atRest(display, kind);
      for (const { pins } of await display.pictures()) expect(pins).toEqual(without);
      await expectOnLine(display, kind, 'Shape 4, Off.');
      const undone = 'Undone. Shape 4, On. 6 shapes are On.';
      await expectHeard(page, () => page.keyboard.press('Control+z'), [undone]);
      await expect.poll(display.pins, { timeout: 15000 }).toEqual(whole);
      await expectOnLine(display, kind, undone);
    });

    await test.step('a link that breaks is made again, with the same shapes', async () => {
      await atRest(display, kind);
      await expectHeard(page, display.drop, [
        `The ${name} stopped answering. Trying again.`,
        `${name} connected again.`,
      ]);
      await expect.poll(async () => against(await display.pins(), shapes, ALL).notUp, { timeout: 15000 }).toEqual([]);
      await expectOnLine(display, kind, `${name} connected again.`);
      expect(await display.state()).toEqual({ isOpen: true, lists: 1, bad: 0 });
    });

    await test.step('Disconnect lowers every pin, and nothing connects by itself after that', async () => {
      await expectHeard(page, () => control(page, 'Disconnect').click(), [`${name} disconnected. All pins are down.`]);
      await expect(control(page, `Connect a ${name}`)).toBeFocused();
      expect(upCount(await display.pins())).toBe(0);
      expect(await display.line()).toEqual([]);
      expect(await display.state()).toEqual({ isOpen: false, lists: 1, bad: 0 });

      await openDoor(page);
      await section(page).locator('> summary').click();
      await expect(control(page, `Connect a ${name}`)).toBeVisible();
      await page.waitForTimeout(500);
      expect(await display.state()).toEqual({ isOpen: false, lists: 0, bad: 0 });
    });
  });
}

test('an editor that closes leaves every pin down, and the next drawing comes up by itself', async ({ page }) => {
  const display = await pretendDotPad(page);
  await openDoor(page);
  const shapes = await outlines(page, DOT_PAD);
  await connect(page, DOT_PAD.name);
  const upNow = async (indexes) => against(await display.pins(), shapes, indexes);

  // A walk through the picture goes to the shape that it names.
  await page.locator('.svg-prep-result-pane:visible').focus();
  await expectHeard(page, () => page.keyboard.press('End'), ['Shape 7, On. Small, left.']);
  await control(page, ONLY).click();
  await expect.poll(() => upNow([6]), { timeout: 15000 }).toEqual(JUST_THESE);

  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect.poll(async () => upCount(await display.pins()), { timeout: 15000 }).toBe(0);
  await display.forget();
  await atRest(display, DOT_PAD);
  for (const { pins } of await display.pictures()) expect(upCount(pins)).toBe(0);
  expect(await display.state()).toEqual({ isOpen: true, lists: 1, bad: 0 });

  await page.locator('#svgEditFileInput').setInputFiles(BIRD);
  await expect.poll(() => upNow(BIRD_ALONE), { timeout: 30000 }).toEqual(JUST_THESE);
  expect(await display.state()).toEqual({ isOpen: true, lists: 1, bad: 0 });
});

test('a charm keeps its shapes on the pins while the Customizer changes, and its next editor takes them over', async ({
  page,
}) => {
  const display = await pretendMonarch(page);
  await openCharm(page);
  await connect(page, MONARCH.name);
  const shapes = await outlines(page, MONARCH);
  await expect
    .poll(async () => against(await display.pins(), shapes, BIRD_ALONE), { timeout: 15000 })
    .toEqual(JUST_THESE);
  // A line that comes later than its picture brings the picture once more.
  await expectOnLine(display, MONARCH, 'Monarch connected. 6 shapes are up. Lift your hands each time the pins move.');

  await test.step('another value', async () => {
    await display.forget();
    const depth = page.locator('#param-engrave_depth');
    const before = await depth.inputValue();
    await depth.focus();
    await page.keyboard.press('ArrowUp');
    await expect(depth).not.toHaveValue(before);
    await expect(page.locator('.preview-state-indicator')).not.toHaveClass(/state-current/);
    await previewSettled(page);
    expect(await display.pictures()).toEqual([]);
    expect(await display.state()).toEqual({ isOpen: true, lists: 1, bad: 0 });
  });

  await test.step('another drawing, after a reset', async () => {
    // While the pins move, a blank picture would give way to the next one unseen.
    await atRest(display, MONARCH, MONARCH.moves + 500);
    await page.locator('#resetAllBtn').click();
    await page.getByRole('button', { name: 'Reset', exact: true }).last().click();
    await page.setInputFiles('#param-design_file', TWO_PAPERS);
    await said(page, 'div.sr-only', '2 shapes are On.');
    await expect(section(page)).toHaveAttribute('open', '');
    const next = await outlines(page, MONARCH, { withPage: true });
    await expect
      .poll(async () => against(await display.pins(), next, [0, 1, 2, 3]), { timeout: 15000 })
      .toEqual(JUST_THESE);
    for (const { pins } of await display.pictures()) expect(upCount(pins), 'no blank picture in between').not.toBe(0);
    expect(await display.state()).toEqual({ isOpen: true, lists: 1, bad: 0 });
  });
});

test('a charm is felt one height at a time, from the menu and from the picture', async ({ page }) => {
  const display = await pretendDotPad(page);
  await openCharm(page);
  for (const index of [1, FEATHER]) await row(page, index).locator('.svg-prep-choice-select').selectOption('layer-2');
  await quiet(page);
  await connect(page, DOT_PAD.name);
  const shapes = await outlines(page, DOT_PAD);
  const areas = await outlines(page, DOT_PAD, { isFilled: true });
  const height = section(page).getByRole('combobox', { name: 'Height' });
  const picture = page.locator('.svg-prep-result-pane:visible');
  /** That these shapes are up, filled, and no other. */
  const expectFilled = (indexes) =>
    expect
      .poll(
        async () => {
          const pins = await display.pins();
          const isUp = ([x, y]) => pins[y][x] === '#';
          return { blank: indexes.filter((index) => !areas[index].every(isUp)), ...against(pins, areas, indexes) };
        },
        { timeout: 15000 }
      )
      .toEqual({ blank: [], ...JUST_THESE });
  const names = ['All shapes', 'Layer 1, 0.8 mm up', 'Layer 2, 1.6 mm up', 'Layer 3, 2.4 mm up'];
  await expect(height.locator('option')).toHaveText(names);

  await test.step('the menu', async () => {
    await expectHeard(page, () => height.selectOption(names[2]), [`${names[2]}. 2 shapes.`]);
    await expectFilled([1, FEATHER]);
    await expectHeard(page, () => height.selectOption('All shapes'), ['All shapes. 6 shapes.']);
    await expect.poll(async () => against(await display.pins(), shapes, BIRD_ALONE)).toEqual(JUST_THESE);
  });

  await test.step('Page Up and Page Down, and the menu goes with them', async () => {
    await picture.focus();
    await expectHeard(page, () => page.keyboard.press('PageUp'), [`${names[1]}. 6 shapes.`]);
    await expectFilled(BIRD_ALONE);
    await page.keyboard.press('PageUp');
    for (let times = 0; times < 2; times++) {
      await expectHeard(page, () => page.keyboard.press('PageUp'), [`${names[3]}. Nothing here.`]);
      await expect(height).toHaveValue('3');
      await expect.poll(async () => upCount(await display.pins())).toBe(0);
    }
    await expectHeard(page, () => page.keyboard.press('PageDown'), [`${names[2]}. 2 shapes.`]);
    await expect(height).toHaveValue('2');
    await expectFilled([1, FEATHER]);
  });

  await test.step('a layer that is cut in says so', async () => {
    const style = await setting(page, 'design_layer_2_style');
    await changeModel(page, () => style.selectOption('engraved'));
    await picture.focus();
    await page.keyboard.press('PageUp');
    await expectHeard(page, () => page.keyboard.press('PageDown'), ['Layer 2, 0.8 mm in. 2 shapes.']);
    await expect(height.locator('option').nth(2)).toHaveText('Layer 2, 0.8 mm in');
  });
});

// With the screen to itself, the editor hears Escape on the document, before all that is in it.
for (const [where, open] of [
  ['over the model', openCharm],
  ['with the screen to itself', openDoor],
]) {
  test(`any key goes back from the overview and does nothing else, in an editor ${where}`, async ({ page }) => {
    const display = await pretendDotPad(page);
    await open(page);
    await connect(page, DOT_PAD.name);
    const svg = page.locator('.svg-prep-result-pane:visible svg').first();
    const zoomIn = page.locator('.drawing-editor-zoom:visible').getByRole('button', { name: 'Zoom in' });
    await expectHeard(page, () => zoomIn.click(), ['Zoomed to 1.5 times. More to the left, to the right, above and below.']);
    await zoomIn.click();
    await said(
      page,
      'p.drawing-editor-status',
      'Zoomed to 2.3 times. More to the left, to the right, above and below.'
    );
    const view = await svg.getAttribute('viewBox');
    await expect.poll(async () => (await display.pins()).join('').includes('#')).toBe(true);
    const overview = control(page, 'Overview');
    const SHOWN = 'Overview. The dashed box is where you were. Press any key, or Overview again, to go back.';

    // The space bar and Enter would press the button once more, and Escape would close the editor.
    await overview.focus();
    for (const [show, back] of [
      ['Space', 'Space'],
      ['Enter', 'Enter'],
      ['Space', 'Escape'],
      ['Enter', 'a'],
    ]) {
      await expectHeard(page, () => page.keyboard.press(show), [SHOWN]);
      expect(await svg.getAttribute('viewBox'), show).not.toBe(view);
      await expectHeard(page, () => page.keyboard.press(back), ['Back where you were.']);
      expect(await svg.getAttribute('viewBox'), back).toBe(view);
      await expect(overview).toBeFocused();
    }

    // Tab only goes on, and the button goes back as well.
    await expectHeard(page, () => page.keyboard.press('Space'), [SHOWN]);
    await expectHeard(page, () => page.keyboard.press('Tab'), []);
    await expect(control(page, 'Where am I')).toBeFocused();
    await expectHeard(page, () => overview.click(), ['Back where you were.']);
    expect(await svg.getAttribute('viewBox')).toBe(view);

    // Without an overview, Escape is the editor's own again.
    await page.keyboard.press('Escape');
    await expect(section(page)).toHaveCount(0);
  });
}

for (const kind of [DOT_PAD, MONARCH]) {
  test(`the keys of a ${kind.name} do what the editor's own do, and leave the keyboard where it is`, async ({
    page,
  }) => {
    const display = await kind.pretend(page);
    await openDoor(page);
    await connect(page, kind.name);
    const only = control(page, ONLY);
    const WHOLE = 'The whole drawing.';
    /** What a key brings is heard, and stands on the line of braille as well. */
    const press = async (dots, sentences, onLine = sentences[0]) => {
      await expectHeard(page, () => display.press(dots), sentences);
      await expectOnLine(display, kind, onLine);
    };
    // One key for each of these on a Dot Pad, by the dots its keys stand for.
    const { NEXT, BEFORE, OFF, ALONE, CLOSER, RIGHT } =
      kind === DOT_PAD
        ? { NEXT: '6', BEFORE: '3', OFF: '1', ALONE: '4', CLOSER: '5', RIGHT: '56' }
        : { NEXT: '4', BEFORE: '1', OFF: '456', ALONE: ' ', CLOSER: '56', RIGHT: '6' };

    // Letters are pressed as on a braille keyboard: u 1 3 6, w 2 4 5 6, z 1 3 5 6, and so on.
    // The first press begins at the first row, which is the page behind the bird.
    // The line leaves out how large a shape is and where: the pins have that.
    await press(NEXT, ['Rectangle 1, Off. Large.'], 'Rectangle 1, Off.');
    await press(NEXT, ['Shape 2, On. Large.'], 'Shape 2, On.');
    await press(NEXT, ['Circle 3, On. Small, top.'], 'Circle 3, On.');
    await press(BEFORE, ['Shape 2, On. Large.'], 'Shape 2, On.');
    await press(OFF, ['Shape 2, Off. 5 shapes are On.']);
    await expect(row(page, 1).getByRole('radio', { name: 'Off' })).toBeChecked();
    await press('1356', ['Undone. Shape 2, On. 6 shapes are On.']);
    await expect(row(page, 1).getByRole('radio', { name: 'On', exact: true })).toBeChecked();
    await press('2456', [`Shape 2, On. Height: All shapes. ${WHOLE}`]);
    await press('136', ['Solid parts. 6 shapes.']);
    await press('145', ['All shapes. 6 shapes.']);
    await press(ALONE, ['Only Shape 2.']);
    await expect(only).toHaveAttribute('aria-pressed', 'true');
    await press(ALONE, ['All 6 shapes.']);
    await expect(only).toHaveAttribute('aria-pressed', 'false');
    await press('1235', ['Pins redrawn.']);
    await press('135', [WHOLE]);
    const view = () => page.locator('.svg-prep-result-pane:visible svg').getAttribute('viewBox');
    const before = await view();
    await press(RIGHT, ['Everything is in view, so the picture stays.']);
    expect(await view()).toBe(before);
    const twiceIn = async () => {
      await display.press(CLOSER);
      await display.press(CLOSER);
    };
    await expectHeard(page, twiceIn, [expect.stringMatching(/^Zoomed to 2\.3 times\. More /)]);
    await press('124', [WHOLE]);

    // A sentence that is longer than the line goes on, part by part, and then begins again.
    const here = `Shape 2, On. Height: All shapes. ${WHOLE}`;
    await press('2456', [here]);
    await atRest(display, kind, kind.moves + 500);
    await display.forget();
    const [first, ...others] = await partsOf(here, kind);
    expect(others).not.toEqual([]);
    for (const part of [...others, first]) {
      await expectHeard(page, () => display.press('2345'), []);
      await expect.poll(display.line, { timeout: 15000 }).toEqual(part);
    }
    // A Dot Pad's line has a place of its own, so no pin of the picture has moved for it.
    if (kind === DOT_PAD) expect(await display.pictures()).toEqual([]);
    await expect(only).toBeFocused();
    expect(await display.state()).toMatchObject({ isOpen: true, bad: 0 });
  });
}

test('looking closer makes a square drawing larger on the pins, and never smaller on the screen', async ({ page }) => {
  const display = await pretendMonarch(page);
  await openApp(page, FLAG);
  await page.locator('#accessibilitySpotlights > summary').click();
  await page.locator('#svgEditFileInput').setInputFiles('tests/fixtures/svg-edit/nested-squares.svg');
  await said(page, '#srAnnouncer', 'nested-squares.svg opened for editing, 3 shapes.');
  await connect(page, 'Monarch');
  await expect.poll(async () => upCount(await display.pins()), { timeout: 15000 }).toBeGreaterThan(0);
  const drawing = page.locator('.svg-prep-result-pane:visible .svg-prep-hit-path[data-index="0"]');
  const width = async () => (await drawing.boundingBox()).width;
  const widths = [await width()];
  let pins = await display.pins();
  for (let step = 0; step < 4; step++) {
    await page.locator('.drawing-editor-zoom:visible').getByRole('button', { name: 'Zoom in', exact: true }).click();
    await expect.poll(display.pins, { timeout: 15000 }).not.toEqual(pins);
    pins = await display.pins();
    widths.push(await width());
  }
  // Half a pixel for how a browser rounds.
  widths.slice(1).forEach((now, i) => expect(now, `${widths}`).toBeGreaterThan(widths[i] - 0.5));
  expect(widths.at(-1)).toBeGreaterThan(2 * widths[0]);
});

test('the pins stay where a person has zoomed and moved to, whichever shapes show', async ({ page }) => {
  const display = await pretendDotPad(page);
  await openDoor(page);
  await connect(page, 'Dot Pad');
  const view = () => page.locator('.svg-prep-result-pane:visible svg').first().getAttribute('viewBox');
  const whole = await outlines(page, DOT_PAD);
  await expect.poll(async () => against(await display.pins(), whole, BIRD_ALONE), { timeout: 15000 }).toEqual(JUST_THESE);
  const drawing = await display.pins();
  await row(page, 2).focus();
  for (const key of ['5', '5', '56']) await display.press(key);
  await expect.poll(display.pins, { timeout: 15000 }).not.toEqual(drawing);
  await atRest(display, DOT_PAD, 2000);
  const [place, all] = [await view(), await display.pins()];
  /** Does something that changes the pins, and gives them once they have stopped. */
  const after = async (act) => {
    const before = await display.pins();
    await act();
    await expect.poll(display.pins, { timeout: 15000 }).not.toEqual(before);
    await atRest(display, DOT_PAD);
    expect(await view()).toBe(place);
    return display.pins();
  };
  const press = () => control(page, ONLY).click();

  const eye = await after(press);
  const isUpIn = (pins) => (line, y) => [...line].every((pin, x) => pin === '.' || pins[y][x] === '#');
  expect(upCount(eye)).toBeGreaterThan(0);
  expect(upCount(eye)).toBeLessThan(upCount(all));
  expect(eye.every(isUpIn(all)), 'each of its pins was up at the same spot before').toBe(true);
  expect(await after(press)).toEqual(all);
  expect(await after(press)).toEqual(eye);

  // One that is out of view is told, and the picture does not go there by itself.
  const mark = await announcementMark(page);
  const isOut = async () =>
    (await announcementsSince(page, mark)).some(({ text }) => /Out of view, .+ Go to the shape shows it\.$/.test(text));
  for (let times = 0; times < 5 && !(await isOut()); times++) {
    await display.press('6');
    await page.waitForTimeout(1500);
    expect(await view()).toBe(place);
  }
  expect(await isOut()).toBe(true);
  expect(upCount(await display.pins()), 'by itself it has no pin here').toBe(0);
  expect(await after(press)).toEqual(all);
});

test('the keyboard, the list and the picture are at the shape that the keys of a Dot Pad go to', async ({
  page,
}, testInfo) => {
  const display = await pretendDotPad(page);
  await page.addInitScript(() => localStorage.setItem('openscad-forge-theme', 'dark'));
  await openDoor(page);
  await connect(page, 'Dot Pad');
  const roleOf = (index, name) => row(page, index).getByRole('radio', { name, exact: true });
  await row(page, 1).focus();
  await page.keyboard.press('Tab');
  await expect(roleOf(1, 'On')).toBeFocused();
  await display.press('6');
  await expect(roleOf(2, 'On')).toBeFocused();
  expect(await roleOf(2, 'On').evaluate((one) => one.matches(':focus-visible'))).toBe(true);
  await expect(row(page, 2)).toHaveClass(/svg-prep-object--place/);
  await expect(page.locator('.svg-prep-object--place:visible')).toHaveCount(1);
  await expect(row(page, 2)).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.svg-prep-result-pane .svg-prep-highlight-path')).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath('place.png') });
  // The keyboard changes the shape that is under the hand.
  await page.keyboard.press('ArrowLeft');
  await expect(roleOf(2, 'Off')).toBeChecked();
  await display.press('1356');
  await expect(roleOf(2, 'On')).toBeChecked();
  await display.press('3');
  await expect(row(page, 1).locator(':focus')).toHaveCount(1);
  await expect(row(page, 1)).toHaveClass(/svg-prep-object--place/);
});

test('a finger that presses a shape on the pins goes to it, and one that reads goes nowhere', async ({ page }) => {
  const display = await pretendMonarch(page);
  await openDoor(page);
  await connect(page, 'Monarch');
  const EYE = 2;
  const shapes = await outlines(page, MONARCH, { isFilled: true });
  const [eye] = shapes[EYE];
  // Inside the bird's body, which is only a line, there is empty ground below the eye.
  const ground = [eye[0], eye[1] + 6];
  const taken = BIRD_ALONE.flatMap((index) => shapes[index]).map(String);
  expect(around(ground).filter((pin) => taken.includes(String(pin)))).toEqual([]);
  const tap = (pin) => () => display.finger([pin], 100);

  await expectHeard(page, tap(eye), ['Circle 3, On. Small, top.']);
  await expectOnLine(display, MONARCH, 'Circle 3, On.');
  const lines = await outlines(page, MONARCH);
  /** By itself, that shape is the only one that a finger can find. */
  const expectAlone = (index) =>
    expect
      .poll(async () => against(await display.pins(), lines, [index]), { timeout: 20000 })
      .toEqual(JUST_THESE);
  await expectHeard(page, () => control(page, ONLY).click(), ['Only Circle 3.']);
  await expectAlone(EYE);
  await expectHeard(page, tap(shapes[FEATHER][0]), ['No shape there.']);

  // Of the same words a screen reader hears only those that come after an empty line.
  await expectHeard(page, tap(eye), ['Circle 3, On. Small, top.']);
  const texts = await statusTexts(page);
  await tap(eye)();
  await expect.poll(() => texts.jsonValue(), { timeout: 20000 }).toEqual(['', 'Circle 3, On. Small, top.']);
  await expectHeard(page, () => control(page, ONLY).click(), ['All 6 shapes.']);
  await atRest(display, MONARCH);

  // A finger that rests on a shape, or goes across all of them, is reading.
  await expectHeard(page, () => display.finger([shapes[FEATHER][0]], 5000), []);
  const across = Array.from({ length: MONARCH.cols }, (_, x) => [x, 18]);
  // Quicker than the longest press, so that only the way it goes tells them apart.
  await expectHeard(page, () => display.finger(across, 400), []);
  await expectHeard(page, tap(ground), ['No shape there.']);

  // The page behind the bird is Off and takes no room. A person who goes to it can feel
  // all of it by itself, and find it with a finger.
  await row(page, PAGE).focus();
  await expectHeard(page, () => control(page, ONLY).click(), ['Only Rectangle 1, Off.']);
  await control(page, 'Go to the shape').click();
  await said(page, 'p.drawing-editor-status', 'Moved to show Rectangle 1. The whole drawing.');
  const far = await outlines(page, MONARCH, { withPage: true });
  await expect
    .poll(async () => against(await display.pins(), far, [PAGE]), { timeout: 20000 })
    .toEqual(JUST_THESE);
  await quiet(page);
  await expectHeard(page, tap(far[PAGE][0]), ['Rectangle 1, Off. Large.']);
  await expectHeard(page, () => control(page, ONLY).click(), ['All 6 shapes.']);

  // With the page behind the bird there is a shape round the eye, and the inner one is meant.
  await row(page, PAGE).getByRole('radio', { name: 'On', exact: true }).check();
  await quiet(page);
  await atRest(display, MONARCH);
  const [farEye] = (await outlines(page, MONARCH, { isFilled: true, withPage: true }))[EYE];
  await expectHeard(page, tap([farEye[0], farEye[1] + 6]), ['Rectangle 1, On. Large.']);
  // The keyboard comes along from the row of the page, and says the name by that.
  await expectHeard(page, tap(farEye), []);
  await expect(row(page, EYE).getByRole('radio', { name: 'On', exact: true })).toBeFocused();
  expect(await display.state()).toMatchObject({ isOpen: true, bad: 0 });
});

const controls = (page) => section(page).locator('button:visible, .dot-display summary:visible, select:visible');

/** Takes a picture of the window, and gives the color at any place in it. */
async function takePicture(page) {
  const { width, data } = PNG.sync.read(await page.screenshot({ animations: 'disabled' }));
  // Firefox takes it at 1x, whatever the test asks for.
  const scale = width / page.viewportSize().width;
  return (x, y) => {
    const from = (Math.floor(y * scale) * width + Math.floor(x * scale)) * 4;
    return [...data.subarray(from, from + 3)];
  };
}

function contrast(...colors) {
  const [less, more] = colors
    .map((color) => {
      const [r, g, b] = color.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05;
    })
    .sort((a, b) => a - b);
  return more / less;
}

/** Goes through the section with Tab, and gives the controls whose focus ring does not show whole. */
async function brokenRings(page) {
  const broken = [];
  await section(page).locator('> summary').focus();
  for (const target of await controls(page).all()) {
    await page.keyboard.press('Tab');
    await expect(target).toBeFocused();
    const { name, color, away } = await target.evaluate((element) => {
      const { outlineColor, outlineOffset, outlineWidth } = getComputedStyle(element);
      return {
        name: element.dataset.action ?? element.id,
        color: outlineColor.match(/\d+/g).map(Number),
        away: parseFloat(outlineOffset) + parseFloat(outlineWidth) / 2,
      };
    });
    const { x, y, width, height } = await target.boundingBox();
    const at = await takePicture(page);
    const isRing = (px, py) => at(px, py).every((value, k) => Math.abs(value - color[k]) < 24);
    // Along the middle of the ring's four sides, without its round corners.
    const steps = (from, length) => Array.from({ length: Math.floor(length - 12) }, (_, k) => from + 6 + k);
    const isWhole =
      steps(x, width).every((px) => isRing(px, y - away) && isRing(px, y + height + away)) &&
      steps(y, height).every((py) => isRing(x - away, py) && isRing(x + width + away, py));
    if (!isWhole) broken.push(name);
  }
  return broken;
}

/** How small the smallest control is, how close two of them stand, and how many run past the section's edge. */
const layout = (page) =>
  section(page)
    .locator('.dot-display')
    .evaluate((root) => {
      const edge = root.getBoundingClientRect();
      const boxes = [...root.querySelectorAll('button, select, summary')]
        .filter((one) => one.checkVisibility())
        .map((one) => one.getBoundingClientRect());
      const apart = (a, b) => Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom);
      return {
        size: Math.min(...boxes.flatMap(({ width, height }) => [width, height])),
        apart: Math.min(...boxes.flatMap((a, k) => boxes.slice(k + 1).map((b) => apart(a, b)))),
        pastEdge: boxes.filter(({ left, right }) => left < edge.left || right > edge.right).length,
      };
    });

for (const { place, size, apart, ...screen } of [
  { place: 'a desktop', size: 36, apart: 6, viewport: { width: 1280, height: 720 } },
  { place: 'a phone', size: 44, apart: 8, viewport: { width: 412, height: 915 }, hasTouch: true },
]) {
  test.describe(`on ${place}`, () => {
    test.use({ ...screen, colorScheme: 'dark', deviceScaleFactor: 2 });

    test('the list of the keys of a Dot Pad can be read, reached and opened', async ({ page }, testInfo) => {
      await pretendDotPad(page);
      await page.addInitScript(() => localStorage.setItem('openscad-forge-theme', 'dark'));
      await openDoor(page);
      await connect(page, 'Dot Pad');
      const list = section(page).locator('.dot-display-keys');
      expect(await brokenRings(page)).toEqual([]);
      const heading = list.locator('summary');
      await heading.focus();
      await page.keyboard.press('Enter');
      await expect(list.getByRole('listitem')).toHaveCount(19);
      await expect(list.getByRole('listitem').first()).toHaveText('Left panning key: previous shape');
      const now = await layout(page);
      expect(now.size).toBeGreaterThan(size - 0.1);
      expect(now.apart).toBeGreaterThan(apart - 0.1);
      expect(now.pastEdge).toBe(0);
      const { violations } = await new AxeBuilder({ page }).include('.dot-display-keys').analyze();
      expect(violations).toEqual([]);
      await list.screenshot({ path: testInfo.outputPath('keys.png') });
      await page.screenshot({ path: testInfo.outputPath('page.png') });
    });

    test('the section can be read, reached and pressed, whatever it shows', async ({ page }) => {
      const display = await pretendMonarch(page);
      await page.addInitScript(() => localStorage.setItem('openscad-forge-theme', 'dark'));
      const check = async (state) => {
        const { violations } = await new AxeBuilder({ page })
          .include('details[data-section="dots"][open]')
          // These two are left out unless a scan asks for them.
          .options({ rules: { 'label-content-name-mismatch': { enabled: true }, 'target-size': { enabled: true } } })
          .analyze();
        expect.soft(violations, state).toEqual([]);
        // Firefox gives 5.99995 for 6.
        const now = await layout(page);
        expect.soft(now.size, `${state}: the smallest control`).toBeGreaterThan(size - 0.1);
        expect.soft(now.apart, `${state}: the two that are closest`).toBeGreaterThan(apart - 0.1);
        expect.soft(now.pastEdge, `${state}: those that run past the edge`).toBe(0);
      };

      await openDoor(page);
      await openSection(page);
      await expect(control(page, 'Connect a Monarch')).toBeVisible();
      await check('not connected');
      expect.soft(await brokenRings(page)).toEqual([]);

      await control(page, 'Connect a Monarch').click();
      await expect(control(page, 'Disconnect')).toBeVisible();
      await row(page, FEATHER).focus();
      await control(page, ONLY).click();
      await expect(control(page, ONLY)).toHaveAttribute('aria-pressed', 'true');
      await expect(control(page, 'Show the pins on screen')).toHaveAttribute('aria-pressed', 'true');
      await check('connected');
      expect.soft(await brokenRings(page)).toEqual([]);

      await test.step('a button that is on has a line inside its edge', async () => {
        // On a phone they do not all show at once.
        const isOn = async (name) => {
          await control(page, name).scrollIntoViewIfNeeded();
          const at = await takePicture(page);
          const { x, y, height } = await control(page, name).boundingBox();
          return contrast(at(x + 1.5, y + height / 2), at(x + 5, y + height / 2)) >= 3;
        };
        expect(await isOn(ONLY)).toBe(true);
        expect(await isOn('Where am I')).toBe(false);
        expect(await isOn('Show the pins on screen')).toBe(true);
      });

      await test.step('the copy is as wide as the section, and each pin that is up stands out in it', async () => {
        // Every shape again, so that there are many pins to look at.
        await control(page, ONLY).click();
        await atRest(display, MONARCH);
        const copy = section(page).locator('.dot-display-pins');
        await copy.scrollIntoViewIfNeeded();
        const { x, y, width, height } = await copy.boundingBox();
        expect(width).toBeCloseTo((await section(page).locator('.dot-display').boundingBox()).width, 0);
        const at = await takePicture(page);
        const place = (col, line) => at(x + 1 + (col * (width - 2)) / 96, y + 1 + (line * (height - 2)) / 36);
        const ground = place(0, 0);
        // Wherever they fall on the screen's pixels, a pin that is up stands out in a third
        // of its square or more, and one that is down in an eighth at most.
        const parts = [0.1, 0.3, 0.5, 0.7, 0.9].flatMap((dx) => [0.1, 0.3, 0.5, 0.7, 0.9].map((dy) => [dx, dy]));
        const standsOut = (col, line) =>
          parts.filter(([dx, dy]) => contrast(place(col + dx, line + dy), ground) >= 3).length > parts.length / 5;
        const up = await display.pins();
        const seen = up.map((pins, line) => [...pins].map((_, col) => (standsOut(col, line) ? '#' : '.')).join(''));
        expect(seen).toEqual(up);
      });

      await control(page, 'Disconnect').click();
      await page.evaluate(() => {
        navigator.hid.getDevices = () => new Promise(() => {});
      });
      await control(page, 'Connect a Monarch').click();
      await expect(control(page, 'Connect a Monarch')).toHaveAttribute('aria-disabled', 'true');
      await check('connecting');
    });
  });
}

test('the section says once when its code does not load, and leaves it there to be read', async ({ page }) => {
  await pretendDotPad(page);
  // On a built site, the copy for offline use would answer.
  await page.addInitScript(() => delete Navigator.prototype.serviceWorker);
  await page.route(DISPLAY_CODE, (route) => route.abort());
  await openDoor(page);
  await expectHeard(page, () => section(page).locator('> summary').click(), [NOT_LOADED]);
  await expect(section(page).getByText(NOT_LOADED)).toBeVisible();
});

test('the section is not there while it is not turned on', async ({ page }) => {
  await openDoor(page, '/');
  await expect(page.locator('.drawing-editor-section')).not.toHaveCount(0);
  await expect(page.locator('details[data-section="dots"]')).toHaveCount(0);
});
