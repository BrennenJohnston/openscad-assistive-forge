/**
 * What a person does in the shape list, and what they feel for it: the shape that
 * the next change would reach goes down and up, one that is turned Off goes down and
 * stays down, and nothing moves that did not have to.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createFollower } from '../../src/js/dot-display/follow.js';
import { createPictures } from '../../src/js/dot-display/pictures.js';
import { createSession } from '../../src/js/dot-display/session.js';
import { createSvgPrepWorkspace } from '../../src/js/svg-preparer-workspace.js';
import { analyzeSvg } from '../../src/js/svg-preparer.js';

const ON = 'foreground';
const CUT = 'hole';
const OFF = 'ignore';
const WORDS = {
  allSelected: 'Every raised shape is selected, so the pins hold still.',
  stillRaised: 'Another shape is still raised here.',
};
const GRID = { cols: 24, rows: 8, lineCells: 3, lineInPicture: false, minFeelMs: 0 };
const WHOLE = { x: 0, y: 0, w: 24, h: 8 };

// Three places in a row, where a square of 6 x 6 pins can stand. A picture is read as
// "1 2 3" with all three up, "1 - 3" with the second one down, and "1 (2) 3" with the
// second one filled, which is its mark. Any other picture has no name.
const square = (place, y = 1) => `M${8 * place + 1} ${y} h6 v6 h-6 Z`;
const NAMES = new Map();
for (let code = 0; code < 27; code++) {
  const states = [Math.floor(code / 9), Math.floor(code / 3) % 3, code % 3];
  const pins = new Uint8Array(GRID.cols * GRID.rows);
  states.forEach((state, place) => {
    for (let at = 0; state && at < 36; at++) {
      const [x, y] = [at % 6, Math.floor(at / 6)];
      const isEdge = x === 0 || x === 5 || y === 0 || y === 5;
      if (isEdge || state === 2) pins[(y + 1) * GRID.cols + 8 * place + 1 + x] = 1;
    }
  });
  NAMES.set(pins.join(), states.map((state, i) => ['-', `${i + 1}`, `(${i + 1})`][state]).join(' '));
}
const nameOf = ({ pins }) => NAMES.get(pins.join()) ?? 'another picture';

/** Lets time pass, and every promise with it. */
const run = (ms) => vi.advanceTimersByTimeAsync(ms);
const A_WHILE = 120_000;

let start;
beforeEach(() => {
  vi.useFakeTimers();
  start = Date.now();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

/** A display whose pins need a second to move. It keeps each picture as "ms name". */
function pretendDisplay({ pulses = Infinity, facts = GRID, name = nameOf } = {}) {
  const sent = [];
  return {
    name: 'Pretend',
    pulses,
    sent,
    last: () => sent.at(-1)?.replace(/^\d+ /, ''),
    open: async () => facts,
    send: async (frame, { whole }) => {
      sent.push(`${Date.now() - start} ${name(frame)}${whole ? ' whole' : ''}`);
      await new Promise((done) => setTimeout(done, 1000));
    },
    close: async () => {},
    on: () => {},
  };
}

/** Counts the calls of everything that createPictures() gives. */
const countedPictures = () =>
  Object.fromEntries(Object.entries(createPictures()).map(([name, fn]) => [name, vi.fn(fn)]));
/** How many pictures were worked out. The box round the shapes is none. */
const callsOf = (pictures) =>
  Object.entries(pictures).reduce((sum, [name, { mock }]) => sum + (name === 'boxOf' ? 0 : mock.calls.length), 0);

/** The shape list as the follower knows it: one square for each role, in its own place. */
function pretendList(roles) {
  const list = {
    rows: roles.map((role, place) => ({ key: {}, role, layer: 1, pathData: square(place) })),
    selected: [],
    natural: WHOLE,
    view: WHOLE,
    getSelectedIndices: () => list.selected,
    pictureState: vi.fn(() => ({
      shapes: list.rows
        .map((row, index) => ({ ...row, index, name: `Square ${index + 1}`, word: row.role }))
        .filter(({ isLeftOut }) => !isLeftOut),
      traced: false,
      layerWords: [],
      natural: list.natural,
      view: list.view,
    })),
  };
  return list;
}

/** An editor on a display, some time after the first picture went out. */
async function visit({ pulses, name, roles = [ON, ON, ON], isConnected = true, prepare = () => {} } = {}) {
  const session = createSession();
  const display = pretendDisplay({ pulses, name });
  const list = pretendList(roles);
  prepare(list);
  const pictures = countedPictures();
  const said = [];
  if (isConnected) await session.connect(display);
  start = Date.now();
  const say = (sentence) => said.push(sentence);
  const follower = createFollower({ workspace: list, session, pictures, say, words: WORDS });
  const tell = follower.onPictureState;
  const all = {
    session,
    display,
    list,
    pictures,
    said,
    follower,
    tell,
    come: (row) => tell('focus', [row]),
    select: (...rows) => {
      list.selected = rows;
      return tell('select', rows);
    },
    /** As the list tells a new role: to look again, twice, and then what it was. */
    set: (rows, role, reason = 'role') => {
      rows.forEach((row) => (list.rows[row].role = role));
      tell('rows', []);
      tell('rows', []);
      return tell(reason, rows);
    },
    /** Undo and Redo, which tell only that the rows may be others. */
    putBack: (row, role) => {
      list.rows[row].role = role;
      tell('rows', []);
      tell('rows', []);
    },
    /** Counts the time from now on, and forgets what was sent and drawn before. */
    fromNow: () => {
      start = Date.now();
      display.sent.length = 0;
      said.length = 0;
      Object.values(pictures).forEach((fn) => fn.mockClear());
      list.pictureState.mockClear();
    },
  };
  if (isConnected) {
    await run(5000);
    expect(display.sent).toHaveLength(1);
    all.fromNow();
  }
  return all;
}

/** Turns of a pulse: a picture every three seconds, a second to move and two to feel. */
const turns = (from, ...names) => names.map((name, i) => `${from + 3000 * i} ${name}`);

describe('the first picture', () => {
  it('goes out by itself, when a display is connected already', async () => {
    const session = createSession();
    const display = pretendDisplay();
    await session.connect(display);
    start = Date.now();
    createFollower({ workspace: pretendList([ON, OFF, CUT]), session, pictures: createPictures(), say: vi.fn(), words: WORDS });
    await run(A_WHILE);
    expect(display.sent).toEqual(['100 1 - 3 whole']);
  });
});

describe.each([
  ['a display that goes on', Infinity],
  ['a display that moves a shape three times', 3],
])('on %s', (_, pulses) => {
  /** A pulse from `from` on: down and up again, and what comes after three times. */
  const pulsing = (from, rest, other, mark) =>
    turns(from, other, rest, other, rest, other, rest, ...(pulses === 3 ? [mark] : [other, rest]));
  const PULSE = pulsing(500, '1 2 3', '1 - 3', '1 (2) 3');
  /** What was sent in the time of a pulse, and whether it went on after that. */
  const felt = async ({ display }, expected) => {
    await run(start + parseInt(expected.at(-1), 10) + 1000 - Date.now());
    expect(display.sent).toEqual(expected);
    display.sent.length = 0;
    await run(A_WHILE);
    if (pulses === 3) expect(display.sent).toEqual([]);
    else expect(display.sent.length).toBeGreaterThan(30);
  };
  /** Exactly this was sent, however long one waits. */
  const heldStill = async ({ display }, expected) => {
    await run(A_WHILE);
    expect(display.sent).toEqual(expected);
  };

  it.each([
    ['On', ON],
    ['Cut out', CUT],
  ])('a shape that is %s goes down and up when a person comes to it', async (__, role) => {
    const at = await visit({ pulses, roles: [ON, role, ON] });
    expect(at.come(1)).toBeNull();
    await felt(at, PULSE);
    expect(at.said).toEqual([]);
  });

  it('does so again when they come back to it', async () => {
    const at = await visit({ pulses });
    at.come(1);
    await run(A_WHILE);
    at.fromNow();
    at.come(1);
    await felt(at, PULSE);
  });

  it('a shape that is Off is raised three times, and ends down', async () => {
    const at = await visit({ pulses, roles: [ON, OFF, ON] });
    at.come(1);
    await run(16_400);
    expect(at.session.state.moving).toBe(true);
    // It ends with its last move, and not a moment later as with a mark.
    await run(200);
    expect(at.session.state.moving).toBe(false);
    await heldStill(at, turns(500, '1 2 3', '1 - 3', '1 2 3', '1 - 3', '1 2 3', '1 - 3'));
  });

  it('a shape without a pin of its own gets its mark, and nothing moves', async () => {
    // Two squares in one place: each stands on the pins of the other.
    const prepare = (list) => list.rows.push({ key: {}, role: ON, layer: 1, pathData: square(1) });
    const at = await visit({ pulses, prepare });
    at.come(3);
    await heldStill(at, ['500 1 (2) 3']);
    at.list.rows[3].role = OFF;
    at.tell('role', [3]);
    await run(A_WHILE);
    at.fromNow();
    // Off, it has no mark, and raising it would change nothing.
    at.come(3);
    await heldStill(at, []);
  });

  it.each([
    ['On', ON],
    ['Cut out', CUT],
  ])('a shape turned %s comes up at once, and then goes down and up', async (__, role) => {
    const at = await visit({ pulses, roles: [ON, OFF, ON] });
    at.come(1);
    await run(A_WHILE);
    at.fromNow();
    expect(at.set([1], role)).toBeNull();
    await felt(at, ['0 1 2 3', ...pulsing(3000, '1 2 3', '1 - 3', '1 (2) 3')]);
  });

  it.each([
    ['before it moves', 200, ['0 1 - 3', '1000 1 - 3 whole']],
    ['on its way down', 900, ['600 1 - 3 whole']],
    ['down', 2500, ['0 1 - 3 whole']],
    ['on its way up', 3900, ['600 1 - 3', '1600 1 - 3 whole']],
    ['up', 5500, ['0 1 - 3', '1000 1 - 3 whole']],
  ])('a shape turned Off goes down and stays down, when it was %s', async (__, ms, expected) => {
    const at = await visit({ pulses });
    at.come(1);
    await run(ms);
    at.fromNow();
    expect(at.set([1], OFF)).toBeNull();
    await heldStill(at, expected);
  });

  it('a shape that is Cut out, or gets another layer, goes on as it was', async () => {
    const at = await visit({ pulses });
    at.come(1);
    await run(4000);
    at.set([1], CUT);
    await run(3000);
    at.list.rows[1].layer = 2;
    at.tell('rows', []);
    at.tell('layer', [1]);
    await run(PULSE.length * 3000 - 7000 + 400);
    expect(at.display.sent).toEqual(PULSE);
  });

  it('another view goes out when it holds still, and then the shape moves again', async () => {
    const at = await visit({ pulses });
    at.come(2);
    await run(A_WHILE);
    at.fromNow();
    // Eight pins to the right: the second square stands in the first place now.
    for (const x of [2, 4, 6, 8]) {
      at.list.view = { ...WHOLE, x };
      at.tell('view', []);
      await run(90);
    }
    const from = 3 * 90 + 500;
    at.display.sent.splice(0, at.display.sent.findIndex((sent) => sent === `${from} 1 2 -`));
    await felt(at, [`${from} 1 2 -`, ...pulsing(from + 3000, '1 2 -', '1 - -', '1 (2) -')]);
  });

  it('a change of something else goes out at once, and then the shape moves again', async () => {
    const at = await visit({ pulses, roles: [OFF, ON, ON] });
    at.come(1);
    await run(A_WHILE);
    at.session.redraw();
    await run(5000);
    at.fromNow();
    at.putBack(0, ON);
    await run(100);
    // On the endless one a picture may have been on its way.
    const [first] = at.display.sent;
    expect(first.replace(/^\d+ /, '')).toBe('1 2 3');
    await felt(at, [first, ...pulsing(3000 + parseInt(first, 10), '1 2 3', '1 - 3', '1 (2) 3')]);
  });

  it('several selected shapes move together, if the person is on one of them', async () => {
    const at = await visit({ pulses });
    at.select(0, 2);
    at.come(2);
    await felt(at, pulsing(500, '1 2 3', '- 2 -', '(1) 2 (3)'));
  });

  it('only the shape they are on moves, if it is not one of the selected', async () => {
    const at = await visit({ pulses });
    at.select(0, 2);
    at.come(1);
    await felt(at, PULSE);
  });

  it('of several selected shapes, the ones that are Off stay down', async () => {
    const at = await visit({ pulses, roles: [ON, OFF, ON] });
    at.select(0, 1);
    at.come(1);
    await felt(at, pulsing(500, '1 - 3', '- - 3', '(1) - 3'));
  });

  it('several shapes that are all Off are raised together, as soon as they are selected', async () => {
    const at = await visit({ pulses, roles: [OFF, OFF, ON] });
    at.come(1);
    await run(1000);
    expect(at.display.sent).toEqual(['500 - 2 3']);
    at.fromNow();
    at.select(0, 1);
    await heldStill(at, turns(500, '1 2 3', '- - 3', '1 2 3', '- - 3', '1 2 3', '- - 3'));
    // One of them alone is nothing that the person came to.
    at.fromNow();
    at.select(0);
    await heldStill(at, []);
  });

  it('a shape that is Off stays down when others are selected', async () => {
    const at = await visit({ pulses, roles: [ON, OFF, ON] });
    at.come(1);
    await run(A_WHILE);
    at.fromNow();
    at.select(0, 2);
    await heldStill(at, []);
  });

  it('what a selection was is not shown any more when it is gone', async () => {
    const off = await visit({ pulses, roles: [OFF, OFF, ON] });
    off.come(1);
    off.select(0, 1);
    await run(1000);
    off.select();
    await heldStill(off, ['500 1 2 3', '1500 - - 3']);
    // Two squares in each of two places, so that only their marks can tell them.
    const prepare = (list) => (list.rows = [0, 0, 2, 2].map((place) => ({ key: {}, role: ON, layer: 1, pathData: square(place) })));
    const twins = await visit({ pulses, prepare });
    twins.come(0);
    twins.select(0, 2);
    await run(5000);
    expect(twins.display.sent).toEqual(['500 (1) - (3)']);
    twins.fromNow();
    twins.select();
    await heldStill(twins, ['500 (1) - 3']);
  });

  it('nothing moves when every raised shape is selected, and that is said once', async () => {
    const at = await visit({ pulses, roles: [ON, CUT, OFF] });
    at.come(0);
    await run(2000);
    at.fromNow();
    at.select(0, 1);
    await run(100);
    expect(at.said).toEqual([WORDS.allSelected]);
    // The first square was down, and does not stay down.
    await heldStill(at, ['500 1 2 -']);
    at.come(1);
    at.tell('rows', []);
    await run(A_WHILE);
    expect(at.said).toEqual([WORDS.allSelected]);
    // One of them alone moves again, and all of them are news again after that.
    at.select(1);
    await run(1000);
    expect(at.display.last()).toBe('1 - -');
    at.select(0, 1, 2);
    await run(100);
    expect(at.said).toEqual([WORDS.allSelected, WORDS.allSelected]);
    await run(A_WHILE);
    expect(at.display.last()).toBe('1 2 -');
  });

  it('one raised shape alone still moves, and so do several when none is raised', async () => {
    const alone = await visit({ pulses, roles: [OFF, ON, OFF] });
    alone.come(1);
    await felt(alone, pulsing(500, '- 2 -', '- - -', '- (2) -'));
    expect(alone.said).toEqual([]);
    const none = await visit({ pulses, roles: [OFF, OFF, OFF] });
    none.select(0, 1, 2);
    none.come(0);
    await run(1000);
    expect(none.display.last()).toBe('1 2 3');
    expect(none.said).toEqual([]);
  });
});

describe('what is said', () => {
  it('comes back for a role, and is not said beside it: another shape is still raised', async () => {
    const prepare = (list) => list.rows.push({ key: {}, role: ON, layer: 1, pathData: square(1) });
    const at = await visit({ prepare });
    at.come(3);
    expect(at.set([3], OFF)).toBe(WORDS.stillRaised);
    expect(at.set([3], ON)).toBeNull();
    expect(at.set([3], CUT)).toBeNull();
    expect(at.set([3], OFF, 'layer')).toBe(WORDS.stillRaised);
    // Of the shapes that were turned Off, and not of the one the person is on.
    at.come(0);
    at.set([3], ON);
    expect(at.set([3], OFF)).toBe(WORDS.stillRaised);
    expect(at.set([2], OFF)).toBeNull();
    // Half of the pins is not enough.
    at.set([3, 2], ON);
    expect(at.set([3, 2], OFF)).toBeNull();
    // An Offset has left nothing of the first one, and the others are up.
    at.list.rows[0].pathData = '';
    expect(at.set([0, 1, 3], ON)).toBeNull();
    await run(A_WHILE);
    expect(at.said).toEqual([]);
  });

  it('comes back for a role that raises the selected shapes and nothing else', async () => {
    const at = await visit({ roles: [OFF, OFF, OFF] });
    at.come(0);
    at.select(0, 1);
    expect(at.set([0, 1], ON)).toBe(WORDS.allSelected);
  });

  it('comes back for a role that leaves nothing else raised', async () => {
    const at = await visit();
    at.select(0, 1);
    at.come(0);
    await run(1000);
    expect(at.set([2], OFF)).toBe(WORDS.allSelected);
    await run(A_WHILE);
    expect(at.said).toEqual([]);
    expect(at.display.last()).toBe('1 2 - whole');
  });

  it('comes back for a walk, and is not said again after it', async () => {
    const at = await visit({ roles: [ON, ON, OFF] });
    at.come(2);
    at.select(0, 1);
    await run(1000);
    expect(at.tell('walk', [0])).toBe(WORDS.allSelected);
    expect(at.tell('walk', [1])).toBeNull();
    await run(A_WHILE);
    expect(at.said).toEqual([]);
  });

  it('is said aloud for the keyboard, because nothing takes an answer there', async () => {
    const at = await visit({ roles: [ON, ON, OFF] });
    at.come(2);
    at.select(0, 1);
    await run(1000);
    expect(at.come(0)).toBeNull();
    expect(at.said).toEqual([]);
    await run(100);
    expect(at.said).toEqual([WORDS.allSelected]);
  });

  it('can be asked for by a host that has something to say itself, and is not said after that', async () => {
    const at = await visit({ isConnected: false });
    at.select(0, 1, 2);
    at.come(1);
    await run(1000);
    expect(at.follower.news()).toBeNull();
    await at.session.connect(at.display);
    expect(at.follower.news()).toBe(WORDS.allSelected);
    expect(at.follower.news()).toBeNull();
    await run(A_WHILE);
    expect(at.said).toEqual([]);
    at.select(0, 1);
    expect(at.follower.news()).toBeNull();
    at.select(0, 1, 2);
    at.follower.close();
    expect(at.follower.news()).toBeNull();
  });

  it('is nothing for all that needs no word', async () => {
    const at = await visit();
    for (const reason of ['focus', 'walk', 'select', 'view', 'rows']) {
      expect(at.tell(reason, [1])).toBeNull();
      await run(1000);
    }
    expect(at.said).toEqual([]);
  });
});

describe('one picture for what comes together', () => {
  it('for a key held down in the list, only the last shape is drawn and moves', async () => {
    const at = await visit();
    for (let step = 0; step < 30; step++) {
      at.come(step % 3);
      await run(33);
    }
    expect(callsOf(at.pictures)).toBe(0);
    expect(at.display.sent).toEqual([]);
    await run(600);
    expect(at.pictures.pulsePair).toHaveBeenCalledTimes(1);
    expect(at.display.sent.map((sent) => sent.replace(/^\d+ /, ''))).toEqual(['1 2 -']);
  });

  it('for a role that comes just after the keyboard', async () => {
    const at = await visit();
    at.come(0);
    await run(5000);
    at.fromNow();
    at.come(1);
    at.set([1], OFF);
    await run(A_WHILE);
    // The person came to a shape that they turned Off themselves: it is not raised.
    expect(at.display.sent.at(-1)).toMatch(/ 1 - 3 whole$/);
    expect(at.display.sent.filter((sent) => / 1 2 3/.test(sent))).toEqual([]);
    expect(at.pictures.pulsePair).toHaveBeenCalledTimes(2);
  });

  it('and none when the pins would show the same', async () => {
    const at = await visit();
    at.come(1);
    for (let i = 0; i < 40; i++) {
      await run(500);
      at.tell('rows', []);
      at.select(1);
    }
    expect(at.display.sent).toEqual(turns(500, '1 - 3', '1 2 3', '1 - 3', '1 2 3', '1 - 3', '1 2 3', '1 - 3'));
  });

  it('a raised shape that is Off ends its three times, whatever else is told', async () => {
    const at = await visit({ roles: [ON, OFF, ON] });
    at.come(1);
    await run(4000);
    at.tell('rows', []);
    at.select(1);
    await run(A_WHILE);
    expect(at.display.sent).toEqual(turns(500, '1 2 3', '1 - 3', '1 2 3', '1 - 3', '1 2 3', '1 - 3'));
  });

  it('but another view ends them, because the person has gone on', async () => {
    const at = await visit({ roles: [ON, OFF, ON] });
    at.come(1);
    await run(4000);
    at.fromNow();
    at.list.view = { ...WHOLE, x: 8 };
    at.tell('view', []);
    await run(A_WHILE);
    expect(at.display.sent).toEqual(['500 - 2 -']);
  });
});

describe('the shape that is followed', () => {
  it('is the same one when a row above it is removed, and when that is undone', async () => {
    const at = await visit();
    at.come(2);
    await run(A_WHILE);
    const [removed] = at.list.rows.splice(1, 1);
    at.tell('rows', []);
    await run(9000);
    at.fromNow();
    await run(6000);
    expect(at.display.sent.map((sent) => sent.replace(/^\d+ /, '')).sort()).toEqual(['1 - -', '1 - 3']);
    at.list.rows.splice(1, 0, removed);
    at.tell('rows', []);
    await run(9000);
    at.fromNow();
    await run(6000);
    expect(at.display.sent.map((sent) => sent.replace(/^\d+ /, '')).sort()).toEqual(['1 2 -', '1 2 3']);
  });

  it('is the same one when a row above it is removed at that moment', async () => {
    const at = await visit();
    at.come(1);
    at.list.rows.splice(0, 1, ...at.list.rows.splice(1, 1), at.list.rows[0]);
    at.tell('rows', []);
    await run(1000);
    expect(at.display.sent).toEqual(['500 1 - 3']);
  });

  it('is one of the selected by its number of now', async () => {
    const at = await visit({ roles: [ON, OFF, ON] });
    at.come(2);
    await run(1000);
    at.list.rows.splice(1, 1);
    at.tell('rows', []);
    await run(1000);
    at.list.rows.push({ key: {}, role: ON, layer: 1, pathData: square(1) });
    at.tell('rows', []);
    await run(A_WHILE);
    at.fromNow();
    at.select(0, 1);
    await run(4000);
    expect(at.display.sent.map((sent) => sent.replace(/^\d+ /, ''))).toContain('- 2 -');
  });

  it('is none when it is removed itself, and is that one again when it is put back', async () => {
    const at = await visit();
    at.come(1);
    await run(1000);
    const [removed] = at.list.rows.splice(1, 1);
    at.tell('rows', []);
    await run(A_WHILE);
    expect(at.display.last()).toBe('1 - 3');
    at.fromNow();
    await run(A_WHILE);
    expect(at.display.sent).toEqual([]);
    at.list.rows.splice(1, 0, removed);
    at.tell('rows', []);
    await run(3200);
    expect(at.display.sent.map((sent) => sent.replace(/^\d+ /, ''))).toEqual(['1 2 3', '1 - 3']);
  });

  it('is none in a new drawing', async () => {
    const at = await visit();
    at.come(1);
    await run(4600);
    at.fromNow();
    at.list.rows = at.list.rows.map((row) => ({ ...row, key: {} }));
    at.list.rows[0].role = OFF;
    at.tell('rows', []);
    await run(A_WHILE);
    expect(at.display.sent).toEqual(['100 - 2 3']);
  });

  it('is none on a row that has no shape to show, and the one before stops', async () => {
    const prepare = (list) => (list.rows[1].isLeftOut = true);
    const at = await visit({ prepare, roles: [ON, OFF, ON] });
    at.come(0);
    await run(1600);
    expect(at.display.last()).toBe('- - 3');
    at.fromNow();
    at.come(1);
    await run(A_WHILE);
    expect(at.display.sent).toEqual(['500 1 - 3']);
    // A row like that can be turned on, and is a shape then.
    at.fromNow();
    delete at.list.rows[1].isLeftOut;
    at.set([1], ON);
    await run(4000);
    expect(at.display.sent).toEqual(['0 1 2 3', '3000 1 - 3']);
  });

  it('can be reached from such a row, when several are selected', async () => {
    const prepare = (list) => (list.rows[0].isLeftOut = true);
    const at = await visit({ prepare, roles: [OFF, ON, CUT] });
    at.come(0);
    at.select(0, 1, 2);
    await run(100);
    expect(at.said).toEqual([WORDS.allSelected]);
  });
});

describe('what there is to draw', () => {
  it.each([
    ['for an open drawing without a shape', WHOLE],
    ['for none at all', null],
  ])('is blank %s', async (_, natural) => {
    const at = await visit();
    at.come(1);
    await run(5000);
    at.fromNow();
    Object.assign(at.list, { rows: [], natural, view: natural });
    at.tell('rows', []);
    await run(A_WHILE);
    expect(at.display.sent.at(-1)).toMatch(/ - - -$/);
    expect(at.display.sent.length).toBeLessThan(3);
  });

  it('is seen anew when an edge leaves the display, although nothing else tells of it', async () => {
    // With its edge on the last pins or past them, the shape has the same mark.
    const upTo = (right) => `M10 -5 H${right} V20 H10 Z`;
    const name = ({ pins }) => [...pins.slice(4 * GRID.cols, 5 * GRID.cols).keys()].filter((col) => pins[4 * GRID.cols + col]).join();
    const at = await visit({ pulses: 3, name, roles: [ON], prepare: (list) => (list.rows[0].pathData = upTo(24)) });
    at.come(0);
    await run(A_WHILE);
    expect(at.display.sent.slice(0, 2)).toEqual(['500 ', '3500 10,23']);
    expect(at.display.last()).toBe('10,11,12,13,14,15,16,17,18,19,20,21,22,23');
    at.fromNow();
    at.list.rows[0].pathData = upTo(25);
    at.tell('rows', []);
    await run(1000);
    expect(at.display.sent).toEqual(['100 10']);
  });

  it('is the whole drawing when it has no view box', async () => {
    const at = await visit({ prepare: (list) => Object.assign(list, { natural: null, view: null }), roles: [ON, OFF, ON] });
    at.set([1], ON);
    await run(1000);
    expect(at.display.sent).toEqual(['0 1 2 3']);
  });

  it('is blank for paths that are empty or that nobody can read', async () => {
    const prepare = (list) => {
      Object.assign(list, { natural: null, view: null });
      list.rows.forEach((row, i) => (row.pathData = ['', 'M0 0 L foo', 'nothing'][i]));
    };
    const session = createSession();
    const display = pretendDisplay();
    await session.connect(display);
    const list = pretendList([ON, ON, CUT]);
    prepare(list);
    const { onPictureState, upCount } = createFollower({ workspace: list, session, pictures: createPictures(), say: vi.fn(), words: WORDS });
    for (const row of [0, 1, 2]) {
      onPictureState('focus', [row]);
      await run(1000);
      onPictureState('role', [row]);
      await run(1000);
    }
    expect(new Set(display.sent.map((sent) => sent.replace(/^\d+ /, '')))).toEqual(new Set(['- - - whole']));
    // An Offset that leaves nothing of a shape leaves nothing to count.
    expect(upCount()).toBe(2);
  });

  it('is counted: On and Cut out, and not Off', async () => {
    const at = await visit({ roles: [ON, CUT, OFF] });
    expect(at.follower.upCount()).toBe(2);
    at.set([0], OFF);
    expect(at.follower.upCount()).toBe(1);
  });
});

describe('without a display', () => {
  it('nothing is worked out, and the shape a person came to moves when there is one', async () => {
    const at = await visit({ isConnected: false });
    at.come(1);
    at.select(0, 1, 2);
    at.select(1);
    expect(at.set([2], OFF)).toBeNull();
    expect(at.tell('walk', [1])).toBeNull();
    at.tell('view', []);
    await run(A_WHILE);
    expect(callsOf(at.pictures)).toBe(0);
    expect(at.pictures.boxOf).not.toHaveBeenCalled();
    expect(at.said).toEqual([]);
    start = Date.now();
    await at.session.connect(at.display);
    await run(4000);
    expect(at.display.sent).toEqual(['100 1 2 - whole', '3100 1 - -']);
  });

  it('the shape is still the right one when a row above it was put back', async () => {
    const at = await visit({ isConnected: false });
    const [removed] = at.list.rows.splice(1, 1);
    at.come(1);
    await run(1000);
    at.list.rows.splice(1, 0, removed);
    at.tell('rows', []);
    await run(1000);
    start = Date.now();
    await at.session.connect(at.display);
    await run(4000);
    expect(at.display.sent).toEqual(['100 1 2 3 whole', '3100 1 2 -']);
  });

  it('a shape that is Off is not raised again for a display that came later', async () => {
    const at = await visit({ isConnected: false, roles: [ON, OFF, ON] });
    at.come(1);
    await run(1000);
    start = Date.now();
    await at.session.connect(at.display);
    await run(A_WHILE);
    expect(at.display.sent).toEqual(['100 1 - 3 whole']);
  });

  it('the same one gets its picture again when it is connected again', async () => {
    const at = await visit();
    at.come(1);
    await run(1000);
    at.session.disconnect();
    await run(5000);
    at.fromNow();
    await at.session.connect(at.display);
    await run(4000);
    expect(at.display.sent).toEqual(['100 1 2 3 whole', '3100 1 - 3']);
  });

  it('nothing is drawn when it is gone, and all of it when there is another', async () => {
    const at = await visit();
    at.come(1);
    await run(1000);
    at.session.disconnect();
    await run(5000);
    at.fromNow();
    at.come(2);
    at.set([0], OFF);
    await run(5000);
    expect(callsOf(at.pictures)).toBe(0);
    // Twice as many pins each way, so every picture is another one.
    const facts = { ...GRID, cols: 48, rows: 16 };
    const other = pretendDisplay({ facts, name: ({ pins }) => `${pins.length}` });
    start = Date.now();
    await at.session.connect(other);
    await run(4000);
    expect(other.sent).toEqual(['100 768 whole', '3100 768']);
  });
});

describe('closing', () => {
  it('lowers every pin, stops everything that waits, and keeps the display', async () => {
    const at = await visit();
    at.come(1);
    await run(1000);
    at.fromNow();
    at.come(2);
    at.follower.close();
    await run(A_WHILE);
    expect(at.display.sent.at(-1)).toMatch(/ - - - whole$/);
    expect(callsOf(at.pictures)).toBe(0);
    expect(at.session.state.status).toBe('ready');
    at.session.disconnect();
    await run(5000);
    await at.session.connect(at.display);
    expect(at.tell('role', [1])).toBeNull();
    at.come(1);
    await run(A_WHILE);
    expect(callsOf(at.pictures)).toBe(0);
  });
});

describe('with the real shape list', () => {
  const FOUR =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 16">' +
    [square(0), square(1), square(2), square(0, 9)].map((d) => `<path d="${d}"/>`).join('') +
    '</svg>';
  const FACTS = { ...GRID, rows: 16 };

  /** The upper three places are read as above, and the lower left one is the fourth. */
  const nameOfFour = ({ pins }) => {
    const [upper, lower] = [pins.slice(0, pins.length / 2), pins.slice(pins.length / 2)];
    const name = (half) => nameOf({ pins: half });
    return `${name(upper)} ${name(lower).replace('1', '4').replace(/ - -$/, '')}`;
  };

  async function opened() {
    vi.useRealTimers();
    const container = document.body.appendChild(document.createElement('div'));
    const workspace = createSvgPrepWorkspace(container);
    let follower = null;
    workspace.open(FOUR, analyzeSvg(FOUR), {
      hosted: true,
      onPictureState: (reason, rows) => follower?.onPictureState(reason, rows),
    });
    await workspace.whenReady();
    await workspace.whenCombined();
    vi.useFakeTimers();
    const session = createSession();
    const display = pretendDisplay({ facts: FACTS, name: nameOfFour });
    await session.connect(display);
    const pictures = countedPictures();
    follower = createFollower({ workspace, session, pictures, say: vi.fn(), words: WORDS });
    await run(5000);
    expect(display.last()).toBe('1 2 3 4 whole');
    const fromNow = () => {
      start = Date.now();
      display.sent.length = 0;
      Object.values(pictures).forEach((fn) => fn.mockClear());
    };
    fromNow();
    const row = (i) => workspace._refs.objects.querySelector(`.svg-prep-object[data-index="${i}"]`);
    const set = (i, role) => {
      const radio = row(i).querySelector(`input[value="${role}"]`);
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
    };
    return { workspace, display, pictures, row, set, fromNow };
  }

  it('Off lowers a shape for good, and Undo brings it back with one new picture', async () => {
    const { workspace, display, pictures, row, set, fromNow } = await opened();
    row(1).focus();
    await run(1000);
    expect(display.sent).toEqual(['500 1 - 3 4']);
    set(1, OFF);
    await run(A_WHILE);
    expect(display.last()).toBe('1 - 3 4 whole');
    fromNow();
    workspace.undo();
    await run(100);
    expect(display.sent).toEqual(['100 1 2 3 4']);
    expect(pictures.pulsePair).toHaveBeenCalledTimes(1);
    await run(4000);
    expect(display.last()).toBe('1 - 3 4');
    workspace.destroy();
  });

  it('a mouse over a row, a Tab inside it and a tool that changes no shape do nothing', async () => {
    const { workspace, display, row, fromNow } = await opened();
    row(1).focus();
    await run(1500);
    fromNow();
    row(2).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    row(1).querySelector('input[type="radio"]').focus();
    workspace._refs.rolesToggleBtn.click();
    document.body.appendChild(document.createElement('button')).focus();
    await run(5000);
    expect(display.sent).toEqual(turns(2000, '1 2 3 4', '1 - 3 4'));
    workspace.destroy();
  });

  it('Tab through the rows moves the last one', async () => {
    const { workspace, display, row } = await opened();
    for (const i of [0, 1, 2, 3]) {
      row(i).focus();
      await run(50);
    }
    await run(1000);
    expect(display.sent).toEqual(['650 1 2 3 -']);
    workspace.destroy();
  });

  it('a key that zooms or pans brings one new picture', async () => {
    const { workspace, display } = await opened();
    for (let i = 0; i < 3; i++) {
      workspace.picture.zoomIn();
      await run(50);
    }
    await run(5000);
    expect(display.sent).toHaveLength(1);
    workspace.destroy();
  });
});
