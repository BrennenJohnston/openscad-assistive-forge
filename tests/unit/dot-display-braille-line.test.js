// @vitest-environment jsdom
/**
 * The line of braille on a display, against liblouis itself: the engine and the tables that
 * the app ships. No dots are written down here.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { installTables, loadLiblouis, resetLiblouis, translate } from '../../src/js/liblouis-engine.js';
import { createBrailleLine } from '../../src/js/dot-display/braille-line.js';
import { DOT_STRINGS as S } from '../../src/js/dot-display/strings.js';
import { describeElement } from '../../src/js/svg-preparer-workspace.js';
import { analyzeSvg } from '../../src/js/svg-preparer.js';

const TABLE = 'en-ueb-g1.ctb';
const SHIPPED = resolve('public/liblouis');
const DRAWINGS = [
  'bird-drawing.svg',
  'class-styled-strokes.svg',
  'create-logo-colors-trace.svg',
  'many-shapes-210.svg',
  'nested-squares.svg',
  'over-budget-300.svg',
  'two-papers.svg',
];
const WORDS = ['On', 'Cut out', 'Off', 'Layer 2, 1.6 mm up', 'Layer 3, 0.8 mm in'];
const DOT_PAD = 20;
const MONARCH = 32;
let engine;

beforeAll(async () => {
  resetLiblouis();
  engine = await loadLiblouis(() => import(pathToFileURL(resolve('vendor/liblouis/liblouis.mjs')).href), {
    wasmUrl: resolve('public/wasm/liblouis/liblouis.wasm'),
  });
  const { closure } = JSON.parse(readFileSync(join(SHIPPED, 'tables.json'), 'utf8'));
  installTables(engine, closure.map((name) => ({ name, bytes: readFileSync(join(SHIPPED, 'tables', name)) })));
});
afterAll(() => resetLiblouis());

const native = (text) => translate(engine, TABLE, text);
const cellsOf = (braille) => [...braille].map((cell) => cell.codePointAt(0) - 0x2800);
const line = createBrailleLine({ translate: async (text) => native(text) });

/** The parts put together again, as they were before they were broken at a blank cell. */
const together = (parts) => parts.flatMap((part, at) => (at ? [0, ...part] : part));

/** What the editor calls each shape of a drawing. */
function namesIn(file) {
  const { elements, isCompoundPathOnly } = analyzeSvg(readFileSync(resolve('tests/fixtures/svg-edit', file), 'utf8'));
  return elements.map(({ element }, at) => (isCompoundPathOnly ? `Shape ${at + 1}` : describeElement(element, at)));
}

describe('the cells of a sentence', () => {
  it.each(DRAWINGS)('are the ones that liblouis gives, for every shape of %s', async (file) => {
    const names = namesIn(file);
    expect(names.length).toBeGreaterThan(0);
    for (const [at, name] of names.entries()) {
      const text = S.onShape(name, WORDS[at % WORDS.length]);
      const whole = cellsOf(native(text).braille);
      expect(await line.cellsFor(text, 200), text).toEqual([whole]);
      for (const width of [DOT_PAD, MONARCH]) {
        const parts = await line.cellsFor(text, width);
        expect(together(parts), text).toEqual(whole);
        expect(Math.max(...parts.map((part) => part.length)), text).toBeLessThanOrEqual(width);
      }
    }
  });

  it.each(['Cut out', 'Layer 2, 1.6 mm up'])('have the capitals and the number signs of the table in "%s"', async (text) => {
    const [cells] = await line.cellsFor(text, MONARCH);
    expect(cells).toEqual(cellsOf(native(text).braille));
    // With a sign before each capital and each number there are more cells than characters.
    const signs = [...text].filter((letter) => /[A-Z]/.test(letter)).length + text.split(/\D*(?=\d)/).slice(1).length;
    expect(cells.length).toBeGreaterThan(text.length);
    expect(cells.length).toBeLessThanOrEqual(text.length + signs);
    expect(cells).not.toEqual(cellsOf(native(text.toLowerCase()).braille));
  });

  it('of a long sentence come in parts, which are broken only at blank cells', async () => {
    const whole = cellsOf(native(S.crowded).braille);
    expect(whole.length).toBeGreaterThan(2 * DOT_PAD);
    const parts = await line.cellsFor(S.crowded, DOT_PAD);
    expect(parts.length).toBeGreaterThanOrEqual(3);
    expect(together(parts)).toEqual(whole);
    // The next word would not have had room.
    for (const [at, part] of parts.slice(0, -1).entries()) {
      const next = parts[at + 1];
      const word = next.includes(0) ? next.indexOf(0) : next.length;
      expect(part.length + 1 + word).toBeGreaterThan(DOT_PAD);
    }
  });

  it('of a word that is longer than the line are cut where the line ends', async () => {
    const text = 'x'.repeat(45);
    const whole = cellsOf(native(text).braille);
    const parts = await line.cellsFor(text, DOT_PAD);
    expect(parts.every((part) => part.length > 0 && part.length <= DOT_PAD)).toBe(true);
    // A sign that the word goes on may stand at the end of a part.
    expect(parts.flat().filter((cell) => cell === whole[0])).toHaveLength(whole.filter((cell) => cell === whole[0]).length);
    expect(parts.length).toBeGreaterThanOrEqual(3);
  });

  it('of no sentence are none, and nobody is asked for them', async () => {
    const ask = vi.fn();
    expect(await createBrailleLine({ translate: ask }).cellsFor('', DOT_PAD)).toEqual([]);
    expect(ask).not.toHaveBeenCalled();
  });

  it('are asked for once, and an engine that fails is no secret', async () => {
    const ask = vi.fn(async (text) => native(text));
    await createBrailleLine({ translate: ask }).cellsFor(S.crowded, DOT_PAD);
    expect(ask.mock.calls).toEqual([[S.crowded]]);
    const failing = createBrailleLine({ translate: () => Promise.reject(new Error('no engine')) });
    await expect(failing.cellsFor('On', DOT_PAD)).rejects.toThrow('no engine');
  });
});
