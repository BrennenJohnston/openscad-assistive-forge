/**
 * The bytes that go to and come from a braille dot display. No device and no
 * page is touched here, so all of it can be tested without a display.
 *
 *   - pins are a Uint8Array, row by row from the top left, 1 for up
 *   - a cell is one byte for 2 pins across and 4 down. A Dot Pad's picture and
 *     braille number those 8 pins differently, and a cell in the wrong order
 *     looks almost right
 *
 * The numbers were read in the open drivers for the Dot Pad (NVDA, BRLTTY,
 * raff/dotpad) and for the Monarch (cad-a11y, BrlMultiline, monarch_daemon).
 *
 * @license GPL-3.0-or-later
 */

/** What a packet can ask of a Dot Pad. */
export const SHOW_LINE = 0x0200;
export const BOARD_FACTS = 0x0110;
/** How a Dot Pad reads the cells of a line. */
export const PICTURE_CELLS = 0x00;
export const TEXT_CELLS = 0x80;

/** The bit of each pin in a cell: the left column from the top, then the right. */
const PICTURE_BITS = [
  [0, 1, 2, 3],
  [4, 5, 6, 7],
];
const BRAILLE_BITS = [
  [0, 1, 2, 6],
  [3, 4, 5, 7],
];

const PACKET_START = [0xaa, 0x55];
/** The shortest and the longest a whole packet can be, in bytes. */
const SHORTEST = 9;
const LONGEST = 512;

const RESULTS = ['accepted', 'refused', 'wait', 'checksum'];

/** A Dot Pad's keys, by the message that tells of them and by its bytes. */
const DOT_PAD_KEYS = {
  0x0312: [
    {
      dot7: 0x80,
      dot3: 0x40,
      dot2: 0x20,
      dot1: 0x10,
      dot4: 0x08,
      dot5: 0x04,
      dot6: 0x02,
      dot8: 0x01,
    },
    { space: 0x80, panLeft: 0x04, panRight: 0x02 },
    { center: 0x80, up: 0x40, right: 0x20, down: 0x10, left: 0x08 },
  ],
  0x0332: [{ f1: 0x80, f2: 0x40, f3: 0x20, f4: 0x10 }],
};

const MONARCH_COLS = 96;
/** A Monarch's keys, from the lowest bit up. */
const MONARCH_KEYS = [
  ...['dot1', 'dot2', 'dot3', 'dot4', 'dot5', 'dot6', 'dot7', 'dot8'],
  ...['space', 'panUp', 'panDown'],
  ...['rightUp', 'rightDown', 'rightLeft', 'rightRight'],
  ...['leftUp', 'leftDown', 'leftLeft', 'leftRight'],
  ...['zoomOut', 'zoomIn'],
];

/** Pins as cells, in reading order. */
function cellsOf(pins, cols, bits) {
  const across = cols / 2;
  const cells = new Uint8Array(pins.length / 8);
  pins.forEach((pin, at) => {
    const col = at % cols;
    const row = (at - col) / cols;
    if (pin)
      cells[(row >> 2) * across + (col >> 1)] |= 1 << bits[col & 1][row & 3];
  });
  return cells;
}

/**
 * A picture as a Dot Pad's lines, from the top.
 *
 * @param {Uint8Array} pins
 * @param {{cols: number, rows: number}} grid
 * @returns {Uint8Array[]} The cells of each line
 */
export function dotPadLines(pins, { cols, rows }) {
  const cells = cellsOf(pins, cols, PICTURE_BITS);
  const across = cols / 2;
  return Array.from({ length: rows / 4 }, (_, line) =>
    cells.slice(line * across, (line + 1) * across)
  );
}

const checksum = (body) => body.reduce((sum, byte) => sum ^ byte, 0xa5);

/**
 * A packet for a Dot Pad.
 *
 * @param {object} packet
 * @param {number} packet.line - 0 is the text line, and the picture's come after
 * @param {number} packet.command - SHOW_LINE or BOARD_FACTS
 * @param {number} [packet.mode] - PICTURE_CELLS or TEXT_CELLS
 * @param {ArrayLike<number>} [packet.cells]
 * @returns {Uint8Array}
 */
export function dotPadPacket({
  line,
  command,
  mode = PICTURE_CELLS,
  cells = [],
}) {
  const body = [line, command >> 8, command & 0xff, mode];
  // Which cell is the first is only said when there are any.
  if (cells.length) body.push(0, ...cells);
  const length = body.length + 1;
  return Uint8Array.from([
    ...PACKET_START,
    length >> 8,
    length & 0xff,
    ...body,
    checksum(body),
  ]);
}

/**
 * How long the packet is that these bytes begin with: Infinity while its length
 * has not come, and 0 when they begin with none.
 */
function packetSize([first, second = PACKET_START[1], high, low]) {
  if (first !== PACKET_START[0] || second !== PACKET_START[1]) return 0;
  if (low === undefined) return Infinity;
  const size = 4 + (high << 8) + low;
  return size >= SHORTEST && size <= LONGEST ? size : 0;
}

/** What a Dot Pad says, or null for what nobody here asks about. */
function messageOf(line, command, data) {
  const keys = DOT_PAD_KEYS[command];
  if (keys) {
    return {
      type: 'keys',
      group: command,
      keys: keys.flatMap((names, at) =>
        Object.keys(names).filter((name) => names[name] & data[at])
      ),
    };
  }
  switch (command) {
    case 0x0201:
      return { type: 'answer', line, result: RESULTS[data[0]] };
    case 0x0202:
      return { type: 'moved', line };
    case 0x0111: {
      // Four bytes on its cells and its keys, then four on the text line and four
      // on the picture: rows, columns, where a row is divided, and how long its
      // pins take, in tenths of a second.
      const [textRows, textColumns, , , rows, columns, , tenths] =
        data.slice(4);
      return {
        type: 'board',
        cols: columns * 2,
        rows: rows * 4,
        refreshMs: tenths * 100,
        lineCells: textColumns,
        firstPictureLine: textRows,
      };
    }
    case 0x9902:
      return { type: 'error', code: data[0] };
    default:
      return null;
  }
}

/**
 * Reads what a Dot Pad sends. A delivery can hold several messages, or a part of
 * one, or bytes that are none.
 *
 * The messages:
 *   {type: 'answer', line, result}: accepted, refused, wait or checksum
 *   {type: 'moved', line}: the pins of that line have stopped
 *   {type: 'board', cols, rows, refreshMs, lineCells, firstPictureLine}: cols and
 *     rows are the picture's pins, and 0 on a display without a picture
 *   {type: 'keys', group, keys}: the names of what is held down in one group of
 *     keys, and none when it is let go
 *   {type: 'error', code}
 *
 * @param {(message: object) => void} onMessage
 * @returns {{push: (bytes: Iterable<number>) => void}}
 */
export function createDotPadReader(onMessage) {
  let held = [];
  return {
    push(bytes) {
      held.push(...bytes);
      while (held.length) {
        const size = packetSize(held);
        if (size > held.length) return;
        const body = held.slice(4, size);
        // Its own checksum takes a good packet to 0, and an empty one never.
        const isGood = checksum(body) === 0;
        held = held.slice(isGood ? size : 1);
        if (!isGood) continue;
        const [line, high, low] = body;
        const message = messageOf(line, (high << 8) | low, body.slice(4, -1));
        if (message) onMessage(message);
      }
    },
  };
}

/**
 * A whole picture for a Monarch, its report 0x21.
 *
 * @param {Uint8Array} pins - 96 across and 40 down
 * @returns {Uint8Array} 480 cells
 */
export const monarchReport = (pins) =>
  cellsOf(pins, MONARCH_COLS, BRAILLE_BITS);

/**
 * The names of the keys held down on a Monarch, from its report 0x20.
 *
 * @param {Uint8Array} bytes - 3
 * @returns {string[]}
 */
export function readMonarchKeys([low, middle, high]) {
  const held = low | (middle << 8) | (high << 16);
  return MONARCH_KEYS.filter((_, bit) => (held >> bit) & 1);
}

/**
 * The pin under a finger on a Monarch, from its report 0x40. It counts pins along
 * the rows and from 1, and not cell by cell as a picture is sent.
 *
 * @param {Uint8Array} bytes - 2
 * @returns {{x: number, y: number}|null} null when no finger is there
 */
export function readMonarchTouch([low, high]) {
  const at = low + (high << 8) - 1;
  return at < 0
    ? null
    : { x: at % MONARCH_COLS, y: Math.floor(at / MONARCH_COLS) };
}
