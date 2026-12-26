/**
 * The bytes to and from a braille dot display, against packets worked out by hand:
 * the right pin rises, the text line reads as braille, and nothing a display says
 * is lost or made up, however its bytes are cut.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect } from 'vitest';
import {
  BOARD_FACTS,
  SHOW_LINE,
  TEXT_CELLS,
  createDotPadReader,
  dotPadLines,
  dotPadPacket,
  monarchReport,
  readMonarchKeys,
  readMonarchTouch,
} from '../../src/js/dot-display/wire.js';

const DOT_PAD = { cols: 60, rows: 40 };
const MONARCH = { cols: 96, rows: 40 };

/** Pins that are up where `isUp` says so. */
const pinsWhere = ({ cols, rows }, isUp) =>
  Uint8Array.from({ length: cols * rows }, (_, at) => (isUp(at % cols, Math.floor(at / cols)) ? 1 : 0));
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(' ');
const bytesOf = (text) => Uint8Array.from(text.trim().split(/\s+/), (byte) => parseInt(byte, 16));
const times = (n, byte) => Array(n).fill(byte).join(' ');

/** A message from a Dot Pad, with its length and its checksum. */
const said = (command, data, line = 0) => {
  const body = [line, command >> 8, command % 256, 0, ...data];
  const sum = body.reduce((a, b) => a ^ b, 0xa5);
  return [0xaa, 0x55, 0, body.length + 1, ...body, sum];
};
/** What the reader makes of some deliveries. */
const heard = (...deliveries) => {
  const messages = [];
  const reader = createDotPadReader((message) => messages.push(message));
  for (const bytes of deliveries) reader.push(Uint8Array.from(bytes));
  return messages;
};

// Worked out by hand: a5 with every byte from the line on, by exclusive or.
const ACCEPTED_1 = [...bytesOf('aa 55 00 06 01 02 01 00 00 a7')];
const MOVED_1 = [...bytesOf('aa 55 00 05 01 02 02 00 a4')];
const F1_DOWN = [...bytesOf('aa 55 00 09 00 03 32 00 80 00 00 00 14')];

describe('a picture for a Dot Pad', () => {
  it('is one line of cells for every four rows', () => {
    const lines = dotPadLines(pinsWhere(DOT_PAD, (x, y) => y === 0), DOT_PAD);
    expect(lines.map(hex)).toEqual([times(30, '11'), ...Array(9).fill(times(30, '00'))]);
    const left = dotPadLines(pinsWhere(DOT_PAD, (x) => x === 0), DOT_PAD);
    expect(left.map(hex)).toEqual(Array(10).fill(`0f ${times(29, '00')}`));
  });

  it('has each pin in its own place: down the left column of a cell, then the right', () => {
    const wrong = [];
    for (let k = 0; k < 8; k++) {
      const [x, y] = [14 + Math.floor(k / 4), 20 + (k % 4)];
      const lines = dotPadLines(pinsWhere(DOT_PAD, (col, row) => col === x && row === y), DOT_PAD);
      const up = lines.flatMap((cells, line) => [...cells].map((cell, at) => [line, at, cell]).filter(([, , cell]) => cell));
      if (hex(up.flat()) !== hex([5, 7, 2 ** k])) wrong.push(k);
    }
    expect(wrong).toEqual([]);
  });

  it('goes out in packets with a length and a checksum', () => {
    const picture = (first) => ({ line: 1, command: SHOW_LINE, cells: Uint8Array.from({ length: 30 }, (_, at) => (at ? 0 : first)) });
    expect(hex(dotPadPacket(picture(0)))).toBe(`aa 55 00 24 01 02 00 00 00 ${times(30, '00')} a6`);
    expect(hex(dotPadPacket(picture(0x11)))).toBe(`aa 55 00 24 01 02 00 00 00 11 ${times(29, '00')} b7`);
    // A length past 255 goes into its high byte: 300 cells and 6 more are 0132.
    expect(hex(dotPadPacket({ ...picture(0), cells: new Uint8Array(300) }).slice(0, 4))).toBe('aa 55 01 32');
  });

  it('has a text line of ordinary braille cells, and a question without any', () => {
    const text = (cells) => dotPadPacket({ line: 0, command: SHOW_LINE, mode: TEXT_CELLS, cells });
    expect(hex(text(new Uint8Array(20)))).toBe(`aa 55 00 1a 00 02 00 80 00 ${times(20, '00')} 27`);
    // Dots 1, 2, 3 and 4 are bits 0 to 3, and dot 8 is bit 7. They are not put in picture order.
    expect(hex(text([0x01, 0x04, 0x08, 0x40, 0x80]).slice(9, -1))).toBe('01 04 08 40 80');
    expect(hex(dotPadPacket({ line: 0, command: BOARD_FACTS }))).toBe('aa 55 00 05 00 01 10 00 b4');
  });
});

describe('what a Dot Pad says', () => {
  it('tells whether a line was accepted, and when its pins have stopped', () => {
    expect(heard(ACCEPTED_1, MOVED_1)).toEqual([
      { type: 'answer', line: 1, result: 'accepted' },
      { type: 'moved', line: 1 },
    ]);
    const results = [0, 1, 2, 3].flatMap((byte) => heard(said(0x0201, [byte], 10)));
    expect(results.map(({ line, result }) => [line, result])).toEqual([
      [10, 'accepted'],
      [10, 'refused'],
      [10, 'wait'],
      [10, 'checksum'],
    ]);
    expect(heard(said(0x9902, [4]))).toEqual([{ type: 'error', code: 4 }]);
  });

  it('tells how large its displays are, and how long its pins take', () => {
    // A cell of 8 dots 2.5 mm apart, 4 function keys, a text line of 20 cells that
    // takes 0.7 s, and a picture of 10 rows of 30 cells that takes 1.2 s.
    const facts = [0xee, 1, 25, 4, 1, 20, 0, 7, 10, 30, 0, 12];
    expect(heard(said(0x0111, facts))).toEqual([
      { type: 'board', cols: 60, rows: 40, refreshMs: 1200, lineCells: 20, firstPictureLine: 1 },
    ]);
    const [{ cols, rows }] = heard(said(0x0111, [0x6e, 1, 25, 4, 2, 40, 0, 7, 0, 0, 0, 0]));
    expect([cols, rows]).toEqual([0, 0]);
  });

  it('names the keys that are held down, and none when they are let go', () => {
    expect(heard(F1_DOWN)).toEqual([{ type: 'keys', group: 0x0332, keys: ['f1'] }]);
    const byBit = {
      0x0332: [['f1', 'f2', 'f3', 'f4']],
      0x0312: [
        ['dot7', 'dot3', 'dot2', 'dot1', 'dot4', 'dot5', 'dot6', 'dot8'],
        ['space', '', '', '', '', 'panLeft', 'panRight', ''],
        ['center', 'up', 'right', 'down', 'left'],
      ],
    };
    for (const [command, bytes] of Object.entries(byBit)) {
      bytes.forEach((names, at) =>
        names.forEach((name, bit) => {
          // The first name is the highest bit.
          const data = [0, 1, 2, 3].map((k) => (k === at ? 0x80 >> bit : 0));
          const [{ group, keys }] = heard(said(Number(command), data));
          expect([group, keys]).toEqual([Number(command), name ? [name] : []]);
        })
      );
    }
    const [both] = heard(said(0x0312, [0x30, 0x06, 0, 0]));
    expect(both.keys.sort()).toEqual(['dot1', 'dot2', 'panLeft', 'panRight']);
    expect(heard(said(0x0312, [0, 0, 0, 0]))).toEqual([{ type: 'keys', group: 0x0312, keys: [] }]);
  });

  it('is read whole however it is cut, and one by one when it comes together', () => {
    const whole = heard(F1_DOWN);
    for (let at = 1; at < F1_DOWN.length; at++) {
      expect(heard(F1_DOWN.slice(0, at), F1_DOWN.slice(at)), `cut after ${at}`).toEqual(whole);
    }
    expect(heard(...F1_DOWN.map((byte) => [byte]))).toEqual(whole);
    const inOne = [...ACCEPTED_1, ...F1_DOWN, ...MOVED_1.slice(0, 5)];
    expect(heard(inOne, MOVED_1.slice(5))).toEqual(heard(ACCEPTED_1, F1_DOWN, MOVED_1));
  });

  it('steps over what is not a message, and reads the next one', () => {
    const moved = heard(MOVED_1);
    const badSum = [...ACCEPTED_1.slice(0, -1), 0xa6];
    const withLength = (high, low) => [0xaa, 0x55, high, low];
    for (const [what, rubbish] of [
      ['loose bytes', [0x00, 0x55, 0x12]],
      ['the first byte of a packet, twice', [0xaa]],
      ['a wrong second byte', [0xaa, 0x54, ...MOVED_1.slice(2)]],
      ['a wrong checksum', badSum],
      ['a length that is too long', withLength(0xff, 0xff)],
      ['a length that is too short', withLength(0, 1)],
      ['a message that was cut off', ACCEPTED_1.slice(0, 8)],
      ['a message that nobody asked for', said(0x0101, [0x44, 0x6f, 0x74])],
    ]) {
      expect(heard([...rubbish, ...MOVED_1]), what).toEqual(moved);
    }
  });

  it('takes a packet of 9 to 512 bytes, and no other', () => {
    const sized = (size) => {
      const body = [1, 0x02, 0x02, 0, ...Array(Math.max(0, size - 9)).fill(0)].slice(0, size - 5);
      return [0xaa, 0x55, (size - 4) >> 8, (size - 4) % 256, ...body, body.reduce((a, b) => a ^ b, 0xa5)];
    };
    expect([8, 9, 512, 513].map((size) => [sized(size).length, heard(sized(size)).length])).toEqual([
      [8, 0],
      [9, 1],
      [512, 1],
      [513, 0],
    ]);
  });
});

describe('a Monarch', () => {
  it('gets its picture in blocks, with the pins as braille dots', () => {
    const top = monarchReport(pinsWhere(MONARCH, (x, y) => y === 0));
    expect(hex(top)).toBe(`${times(48, '09')} ${times(432, '00')}`);
    const left = monarchReport(pinsWhere(MONARCH, (x) => x === 0));
    expect(hex(left)).toBe(Array(10).fill(`47 ${times(47, '00')}`).join(' '));
    // Each pin of one block, across the rows. Dot n is bit n - 1.
    const dots = [1, 4, 2, 5, 3, 6, 7, 8].map((dot, k) => {
      const [x, y] = [30 + (k % 2), 16 + Math.floor(k / 2)];
      const report = monarchReport(pinsWhere(MONARCH, (col, row) => col === x && row === y));
      return [...report.entries()].filter(([, block]) => block).map(([at, block]) => [at, block / 2 ** (dot - 1)]);
    });
    expect(dots).toEqual(Array(8).fill([[4 * 48 + 15, 1]]));
  });

  it('names the keys that are held down, the lowest bit first', () => {
    const names = [
      ...['dot1', 'dot2', 'dot3', 'dot4', 'dot5', 'dot6', 'dot7', 'dot8', 'space', 'panUp', 'panDown'],
      ...['rightUp', 'rightDown', 'rightLeft', 'rightRight', 'leftUp', 'leftDown', 'leftLeft', 'leftRight'],
      ...['zoomOut', 'zoomIn'],
    ];
    const read = names.map((_, bit) => {
      const bytes = [0, 0, 0];
      bytes[Math.floor(bit / 8)] = 2 ** (bit % 8);
      return readMonarchKeys(Uint8Array.from(bytes));
    });
    expect(read).toEqual(names.map((name) => [name]));
    expect(readMonarchKeys(bytesOf('01 01 10'))).toEqual(['dot1', 'space', 'zoomIn']);
    expect(readMonarchKeys(new Uint8Array(3))).toEqual([]);
  });

  it('counts a touched pin along the rows, from 1', () => {
    const touch = (n) => readMonarchTouch(Uint8Array.from([n % 256, Math.floor(n / 256)]));
    expect([1, 96, 97, 3745, 3840].map(touch)).toEqual([
      { x: 0, y: 0 },
      { x: 95, y: 0 },
      { x: 0, y: 1 },
      { x: 0, y: 39 },
      { x: 95, y: 39 },
    ]);
    expect(touch(0)).toBeNull();
  });
});
