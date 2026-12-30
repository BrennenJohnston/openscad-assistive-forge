/**
 * The keys of a braille dot display: which of them, pressed together, mean which command,
 * and when it runs.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { COMMANDS, createChords, keysOnPad } from '../../src/js/dot-display/commands.js';
import { readMonarchKeys } from '../../src/js/dot-display/wire.js';

/** The dots of each letter, from the table that liblouis itself reads. */
const TABLE = readFileSync(resolve('public/liblouis/tables/latinLetterDef6Dots.uti'), 'utf8');
const LETTERS = Object.fromEntries([...TABLE.matchAll(/^lowercase (\w) (\d+)$/gm)].map(([, letter, dots]) => [letter, dots]));

const keysOf = ({ dots }) => [...dots].map((dot) => `dot${dot}`);
/** Runs commands into a list, and plays a row of what is held down. */
function chords(about) {
  const ran = [];
  const hear = createChords((id) => ran.push(id), about);
  return { ran, play: (...held) => held.forEach((keys) => hear(keys.split(' ').filter(Boolean))) };
}

describe('the table', () => {
  it('has the dots of liblouis for every letter', () => {
    expect(Object.keys(LETTERS)).toHaveLength(26);
    const letters = COMMANDS.filter(({ letter }) => letter);
    expect(letters.map(({ letter }) => letter).join('')).toBe('udrfgowzt');
    letters.forEach(({ letter, dots }) => expect([letter, dots]).toEqual([letter, LETTERS[letter]]));
  });

  it('has each command, each set of dots and each key once', () => {
    for (const what of ['id', 'dots', 'monarch', 'letter']) {
      const all = COMMANDS.map((row) => row[what]).filter(Boolean);
      expect(new Set(all).size).toBe(all.length);
    }
    COMMANDS.forEach((row) => expect(row.dots ?? row.monarch).toBeDefined());
    // Dots are written from the lowest up, or two rows could be the same set.
    COMMANDS.filter(({ dots }) => dots).forEach(({ dots }) => expect([...dots].sort().join('')).toBe(dots));
  });

  it('knows a Monarch\'s keys by the names that its driver gives', () => {
    const named = readMonarchKeys([0xff, 0xff, 0xff]);
    COMMANDS.filter(({ monarch }) => monarch).forEach(({ monarch }) => expect(named).toContain(monarch));
  });
});

describe('keys that are pressed together', () => {
  it('run one command, when the last of them is up', () => {
    const { ran, play } = chords();
    play('dot1', 'dot1 dot3', 'dot1 dot3 dot6', 'dot3 dot6', 'dot6');
    expect(ran).toEqual([]);
    play('');
    expect(ran).toEqual(['higher']);
  });

  it('are the same set in any order, up and down', () => {
    const { ran, play } = chords();
    play('dot6', 'dot6 dot1', 'dot6 dot1 dot3', 'dot1', '');
    play('dot3 dot6 dot1', '');
    // One was let go before the last one came down.
    play('dot1', 'dot1 dot3', 'dot3', 'dot3 dot6', '');
    expect(ran).toEqual(['higher', 'higher', 'higher']);
  });

  it('run it once, however long they are held', () => {
    const { ran, play } = chords();
    for (let k = 0; k < 300; k++) play('dot4');
    expect(ran).toEqual([]);
    play('', '', '');
    expect(ran).toEqual(['next']);
  });

  it('are no command when they mean nothing, and leave nothing behind', () => {
    const { ran, play } = chords();
    play('dot8', '', 'dot1 space', '', 'dot7', '', 'dot1 dot2 dot3 dot4 dot5 dot6', '', 'zoomIn zoomOut', '');
    expect(ran).toEqual([null, null, null, null, null]);
    play('dot1', '');
    expect(ran.at(-1)).toBe('previous');
  });

  it('are none at all when a display says again that no key is down', () => {
    const { ran, play } = chords();
    play('', '', 'dot1', '', '', '');
    expect(ran).toEqual(['previous']);
  });

  it('run what a key of its own runs on a Monarch', () => {
    const { ran, play } = chords();
    const own = COMMANDS.filter(({ monarch }) => monarch);
    own.forEach(({ monarch }) => play(monarch, ''));
    expect(ran).toEqual(own.map(({ id }) => id));
  });

  it('show one shape or all of them with the space bar, but not when it is held with a dot', () => {
    const { ran, play } = chords();
    play('space', '', 'space', 'space dot4', 'dot4', '');
    expect(ran).toEqual(['only', null]);
  });

  describe('on a Dot Pad', () => {
    /** Its six keys from left to right, by the dots that they stand for. */
    const [PAN_LEFT, F1, F2, F3, F4, PAN_RIGHT] = ['dot3', 'dot2', 'dot1', 'dot4', 'dot5', 'dot6'];

    it.each([
      ['previous', PAN_LEFT],
      ['next', PAN_RIGHT],
      ['out', F1],
      ['in', F4],
      ['toggle', F2],
      ['only', F3],
      ['overview', PAN_LEFT, F2, F4],
      ['left', PAN_LEFT, F1],
      ['right', F4, PAN_RIGHT],
      ['up', F1, F2],
      ['down', F3, F4],
    ])('%s is %s %s %s', (id, ...keys) => {
      const { ran, play } = chords({ frontKeys: true });
      play(keys.join(' '), '');
      expect(ran).toEqual([id]);
    });

    it('the letters are as on every display', () => {
      const { ran, play } = chords({ frontKeys: true });
      const letters = COMMANDS.filter(({ letter }) => letter);
      letters.forEach((row) => play(keysOf(row).join(' '), ''));
      expect(ran).toEqual(letters.map(({ id }) => id));
    });

    it('every command that a braille keyboard has can be reached, by the keys that are listed', () => {
      const listed = keysOnPad();
      const byDots = COMMANDS.filter(({ dots }) => dots).map(({ id }) => id);
      expect(listed.map(({ id }) => id).sort()).toEqual([...byDots, 'only'].sort());
      const { ran, play } = chords({ frontKeys: true });
      listed.forEach((row) => play(keysOf(row).join(' '), ''));
      expect(ran).toEqual(listed.map(({ id }) => id));
      expect(listed.slice(0, 6).every(({ dots }) => dots.length === 1)).toBe(true);
    });
  });

  it.each(COMMANDS.filter(({ dots }) => dots))('$id is $dots', (row) => {
    const { ran, play } = chords();
    play(keysOf(row).join(' '), '');
    expect(ran).toEqual([row.id]);
  });
});
