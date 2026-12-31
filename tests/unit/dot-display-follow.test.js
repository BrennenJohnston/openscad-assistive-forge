/**
 * What a person does in the shape list, and what they feel for it: every shape, or only
 * the one that the next change would reach, in the place and as close as they left it.
 * No pin moves that did not have to.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { COMMANDS } from '../../src/js/dot-display/commands.js';
import { createFollower } from '../../src/js/dot-display/follow.js';
import { createPictures } from '../../src/js/dot-display/pictures.js';
import { createSession } from '../../src/js/dot-display/session.js';
import { DOT_STRINGS as WORDS } from '../../src/js/dot-display/strings.js';
import { boxAround, outlineOf, pinWindow, raisePins, spansOf, viewOfWindow } from '../../src/js/dot-display/pins.js';
import { zoomedView } from '../../src/js/drawing-editor/navigation.js';
import { ringsFromPathData } from '../../src/js/ring-geometry.js';
import { createSvgPrepWorkspace } from '../../src/js/svg-preparer-workspace.js';
import { analyzeSvg, classifyElements, parseSvgElements } from '../../src/js/svg-preparer.js';

const ON = 'foreground';
const CUT = 'hole';
const OFF = 'ignore';
const GRID = { cols: 24, rows: 8, lineCells: 3, lineInPicture: false };
const WHOLE = { x: 0, y: 0, w: 24, h: 8 };

// Three places in a row, where a square of 6 x 6 pins can stand. A picture is read as
// "1 2 3" with all three up, "1 - 3" with the second one down, and "1 (2) 3" with the
// second one filled, as it is at a height. Any other picture has no name.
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
/** The editors of a test. One that stays open would go on hearing the keys of the page. */
const editors = [];
beforeEach(() => {
  vi.useFakeTimers();
  start = Date.now();
});
afterEach(() => {
  editors.splice(0).forEach((follower) => follower.close());
  vi.useRealTimers();
  document.body.innerHTML = '';
});

/** Cells that can be read again: each is the number of its letter. A part ends at a space. */
const readable = {
  cellsFor: async (text, width) =>
    (text.match(new RegExp(`\\S.{0,${width - 1}}(?!\\S)`, 'g')) ?? []).map((part) => [...part].map((letter) => letter.charCodeAt(0))),
};
/** For what has nothing to do with the line of braille: it stays blank. */
const blankLine = { cellsFor: async () => [] };

/**
 * A display whose pins need a second to move, and a line of its own a tenth of that. It
 * keeps each picture as "ms name", and each line as "ms text".
 */
function pretendDisplay({ facts = GRID, name = nameOf } = {}) {
  const sent = [];
  const lined = [];
  const pictures = [];
  let text = '';
  const listeners = {};
  return {
    name: 'Pretend',
    sent,
    lined,
    pictures,
    /** What its line says now. */
    line: () => text,
    last: () => sent.at(-1)?.replace(/^\d+ /, ''),
    open: async () => facts,
    send: async (frame, { whole }) => {
      const isLineAlone = !whole && !facts.lineInPicture && frame.pins === pictures.at(-1);
      pictures.push(frame.pins);
      sent.push(`${Date.now() - start} ${name(frame)}${whole ? ' whole' : ''}`);
      text = String.fromCharCode(...frame.line);
      lined.push(`${Date.now() - start} ${text}`);
      await new Promise((done) => setTimeout(done, isLineAlone ? 100 : 1000));
    },
    close: async () => {},
    on: (event, fn) => (listeners[event] = fn),
    lose: () => listeners.lost(),
    /** These of its keys are down now, by the names that a driver gives. */
    hold: (...keys) => listeners.keys(keys),
    /** A finger has pressed this pin. */
    touch: (x, y) => listeners.touch({ x, y }),
    /** Presses keys together, and lets go of them. */
    press(...keys) {
      listeners.keys(keys);
      listeners.keys([]);
    },
  };
}

/** Counts the calls of everything that createPictures() gives. */
const countedPictures = () =>
  Object.fromEntries(Object.entries(createPictures()).map(([name, fn]) => [name, vi.fn(fn)]));
/** How many pictures were worked out. The box round the shapes is none, nor which of them are up. */
const callsOf = (pictures) =>
  Object.entries(pictures).reduce(
    (sum, [name, { mock }]) => sum + (['boxOf', 'rowsAt'].includes(name) ? 0 : mock.calls.length),
    0
  );

/** The shape list as the follower knows it: one square for each role, in its own place. */
function pretendList(roles) {
  const list = {
    rows: roles.map((role, place) => ({ key: {}, role, layer: 1, pathData: square(place) })),
    selected: [],
    layerWords: [],
    natural: WHOLE,
    view: WHOLE,
    /** Hears of every view, as the editor does. */
    tell: () => null,
    picture: {
      setView(view) {
        list.view = view;
        list.tell('view', []);
      },
    },
    getSelectedIndices: () => list.selected,
    markPlace: (row) => (list.place = row),
    pictureState: vi.fn(() => ({
      shapes: list.rows
        .map((row, index) => ({ ...row, index, name: `Square ${index + 1}`, word: row.role }))
        .filter(({ isLeftOut }) => !isLeftOut),
      traced: false,
      layerWords: list.layerWords,
      natural: list.natural,
      view: list.view,
    })),
  };
  return list;
}

/** An editor on a display, some time after the first picture went out. */
async function visit({ facts, name, roles = [ON, ON, ON], isConnected = true, prepare = () => {}, braille = blankLine, ...more } = {}) {
  const session = createSession();
  const display = pretendDisplay({ facts, name });
  const list = pretendList(roles);
  prepare(list);
  const pictures = countedPictures();
  const said = [];
  if (isConnected) await session.connect(display);
  start = Date.now();
  const say = (sentence) => said.push(sentence);
  const follower = createFollower({ workspace: list, session, pictures, braille, say, words: WORDS, ...more });
  editors.push(follower);
  const tell = follower.onPictureState;
  list.tell = tell;
  const all = {
    session,
    display,
    list,
    pictures,
    said,
    follower,
    tell,
    come: (row) => tell('focus', [row]),
    /** A key or a button that moves the picture, which takes what it is given. */
    move(kind) {
      const view = follower.onPictureMove(kind);
      if (view) list.picture.setView(view);
      return view;
    },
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
      display.lined.length = 0;
      said.length = 0;
      Object.values(pictures).forEach((fn) => fn.mockClear());
      list.pictureState.mockClear();
    },
  };
  if (isConnected) {
    await run(5000);
    // More than one only for a line that says something.
    if (braille === blankLine) expect(display.sent).toHaveLength(1);
    all.fromNow();
  }
  return all;
}

describe('the first picture', () => {
  it('goes out by itself, when a display is connected already', async () => {
    const session = createSession();
    const display = pretendDisplay();
    await session.connect(display);
    start = Date.now();
    createFollower({ workspace: pretendList([ON, OFF, CUT]), session, pictures: createPictures(), braille: blankLine, say: vi.fn(), words: WORDS });
    await run(A_WHILE);
    expect(display.sent).toEqual(['100 1 - 3 whole']);
  });
});

describe('every shape at once', () => {
  it('stays as it is, whatever a person comes to or selects', async () => {
    const at = await visit({ roles: [ON, OFF, CUT] });
    for (const act of [() => at.come(0), () => at.come(1), () => at.tell('walk', [2]), () => at.select(0, 2), () => at.select()]) {
      expect(act()).toBeNull();
      await run(A_WHILE);
    }
    expect(at.display.sent).toEqual([]);
    expect(at.said).toEqual([]);
    // Nothing waits to move later either.
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ['On', ON, '0 1 2 3'],
    ['Cut out', CUT, '0 1 2 3'],
  ])('has a shape as soon as it is turned %s, once', async (_, role, picture) => {
    const at = await visit({ roles: [ON, OFF, ON] });
    at.come(1);
    await run(1000);
    at.fromNow();
    expect(at.set([1], role)).toBeNull();
    await run(A_WHILE);
    expect(at.display.sent).toEqual([picture]);
  });

  it('is without a shape as soon as it is turned Off, and that is sent twice', async () => {
    const at = await visit();
    at.come(1);
    await run(1000);
    at.fromNow();
    expect(at.set([1], OFF)).toBeNull();
    await run(A_WHILE);
    expect(at.display.sent).toEqual(['0 1 - 3', '1000 1 - 3 whole']);
  });

  it('is the same when a shape is Cut out, or gets another layer', async () => {
    const at = await visit();
    at.come(1);
    at.set([1], CUT);
    at.list.rows[1].layer = 2;
    at.tell('rows', []);
    at.tell('layer', [1]);
    await run(A_WHILE);
    expect(at.display.sent).toEqual([]);
  });
});

describe('one shape by itself', () => {
  const ALL = 'All 3 shapes.';
  const NONE = 'No shape yet. Choose one in Shapes first.';

  it.each([
    ['On', ON, 'Only Square 2.', '1 2 3', ALL],
    ['Cut out', CUT, 'Only Square 2.', '1 2 3', ALL],
    ['Off', OFF, `Only Square 2, ${OFF}.`, '1 - 3', 'All 2 shapes.'],
  ])('is up at once, and so are all of them again, when it is %s', async (_, role, only, everything, all) => {
    const at = await visit({ roles: [ON, role, ON] });
    at.come(1);
    await run(1000);
    for (const [picture, sentence] of [['- 2 -', only], [everything, all], ['- 2 -', only]]) {
      at.fromNow();
      at.follower.switchShapes();
      expect(at.said).toEqual([sentence]);
      await run(A_WHILE);
      expect(at.display.sent).toEqual([`0 ${picture}`]);
      expect(at.said).toHaveLength(1);
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it('gives way to the next one that the person comes to, without a word', async () => {
    const at = await visit({ alone: true, roles: [ON, ON, OFF] });
    at.come(0);
    await run(1000);
    expect(at.display.sent).toEqual(['500 1 - -']);
    at.fromNow();
    expect(at.tell('walk', [1])).toBeNull();
    await run(1000);
    at.come(2);
    await run(A_WHILE);
    expect(at.display.sent).toEqual(['500 - 2 -', '1500 - - 3']);
    expect(at.said).toEqual([]);
  });

  it('is several when the person is on one of those that are selected', async () => {
    const at = await visit({ roles: [ON, ON, OFF] });
    at.select(0, 2);
    at.come(2);
    await run(1000);
    at.fromNow();
    at.follower.switchShapes();
    expect(at.said).toEqual(['Only the 2 selected shapes.']);
    await run(1000);
    // To one that is not selected, and back.
    at.come(1);
    await run(1000);
    at.come(0);
    await run(1000);
    at.select(0);
    await run(A_WHILE);
    expect(at.display.sent).toEqual(['0 1 - 3', '1500 - 2 -', '2500 1 - 3', '3500 1 - -']);
  });

  it('stays up when it is turned Off, and everything else can change unfelt', async () => {
    const at = await visit({ alone: true });
    at.come(1);
    await run(1000);
    at.fromNow();
    for (const role of [OFF, CUT, ON]) expect(at.set([1], role)).toBeNull();
    at.set([0], OFF);
    at.putBack(2, CUT);
    await run(A_WHILE);
    expect(at.display.sent.map((sent) => sent.replace(' whole', '').replace(/^\d+ /, ''))).toEqual(
      Array(at.display.sent.length).fill('- 2 -')
    );
    // Its own outline is another one after an Offset, or after Undo.
    at.fromNow();
    at.list.rows[1].pathData = square(0);
    at.tell('rows', []);
    await run(A_WHILE);
    expect(at.display.sent).toEqual(['100 1 - -']);
  });

  it('needs a shape, and says how to get one', async () => {
    const onAlone = vi.fn();
    const at = await visit({ onAlone });
    at.follower.switchShapes();
    expect(at.said).toEqual([NONE]);
    at.come(1);
    await run(A_WHILE);
    expect(at.display.sent).toEqual([]);
    expect(onAlone).not.toHaveBeenCalled();
    // One that is removed leaves the others up, and there is a way back from there too.
    at.follower.switchShapes();
    await run(1000);
    at.list.rows.splice(1, 1);
    at.tell('rows', []);
    await run(1000);
    expect(at.display.last()).toBe('1 - 3');
    at.follower.switchShapes();
    expect(at.said.at(-1)).toBe('All 2 shapes.');
    expect(onAlone.mock.calls).toEqual([[true], [false]]);
  });

  it('has a word for all when no more than one of them is On', async () => {
    const at = await visit({ alone: true, roles: [OFF, ON, OFF] });
    at.come(0);
    at.follower.switchShapes();
    expect(at.said).toEqual(['All shapes. 1 shape is up.']);
    at.follower.switchShapes();
    at.set([1], OFF);
    at.follower.switchShapes();
    expect(at.said.at(-1)).toBe('No shape is On, so every pin is down.');
  });

  it('is filled at a height, whatever stands there, and its name comes with the height', async () => {
    const prepare = (list) => {
      list.layerWords = ['Layer 1, 0.8 mm up', 'Layer 2, 1.6 mm up'];
      list.rows[2].layer = 2;
    };
    const at = await visit({ roles: [ON, CUT, ON], prepare });
    at.come(1);
    at.follower.setShow(1);
    await run(5000);
    at.fromNow();
    at.follower.switchShapes();
    await run(1000);
    at.follower.switchShapes();
    await run(1000);
    expect(at.display.sent).toEqual(['0 - (2) -', '1000 (1) - (3)']);
    expect(at.said).toEqual(['Only Square 2.', 'Layer 1, 0.8 mm up. 2 shapes.']);
    // One that is lower is up all the same, and that is told.
    at.follower.setShow(2);
    await run(1000);
    at.fromNow();
    at.follower.switchShapes();
    expect(at.said).toEqual(['Only Square 2. Not at this height. It is on layer 1.']);
    at.come(2);
    at.follower.setShow('all');
    await run(1000);
    expect(at.display.last()).toBe('- - 3');
  });

  it('goes back from the overview first, in one message', async () => {
    const at = await visit();
    at.come(1);
    at.move('in');
    const { view } = at.list;
    at.follower.overview();
    await run(5000);
    at.said.length = 0;
    at.follower.switchShapes();
    expect(at.said).toEqual(['Back where you were. Only Square 2.']);
    expect(at.list.view).toBe(view);
    // The overview of one shape has that one in it, and nothing else but the box.
    at.follower.overview();
    await run(5000);
    const { only, withBox, boxOf } = createPictures();
    const state = at.list.pictureState();
    const whole = pinWindow(WHOLE, GRID, boxOf(state));
    expect(at.display.pictures.at(-1)).toEqual(withBox(only(state, 'all', [1], whole), whole, pinWindow(view, GRID, null)));
  });

  it('is what the editor begins with if it is told so, also after a lost link, and not on another display', async () => {
    const onAlone = vi.fn();
    const at = await visit({ alone: true, onAlone });
    at.come(1);
    await run(1000);
    at.display.lose();
    await run(5000);
    expect(at.display.last()).toBe('- 2 - whole');
    expect(onAlone).not.toHaveBeenCalled();
    at.session.disconnect();
    await run(5000);
    await at.session.connect(at.display);
    await run(5000);
    expect(at.display.last()).toBe('1 2 3 whole');
    expect(onAlone).toHaveBeenLastCalledWith(false);
  });

  it('does nothing without a display, and works for the copy on screen', async () => {
    const at = await visit({ isConnected: false });
    at.come(1);
    at.follower.switchShapes();
    const draw = vi.fn();
    at.session.copyTo({ facts: GRID, draw });
    await run(1000);
    expect(nameOf(draw.mock.lastCall[0])).toBe('1 2 3');
    expect(at.said).toEqual([]);
    at.follower.switchShapes();
    await run(1000);
    expect(nameOf(draw.mock.lastCall[0])).toBe('- 2 -');
    expect(at.said).toEqual(['Only Square 2.']);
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

  it('can be asked for by a host that has something to say itself, and is not said after that', async () => {
    const at = await visit({ isConnected: false });
    at.come(1);
    await run(1000);
    expect(at.follower.news()).toBeNull();
    await at.session.connect(at.display);
    // Three squares are a lot for so few pins.
    expect(at.follower.news()).toBe(WORDS.crowded);
    expect(at.follower.news()).toBeNull();
    await run(A_WHILE);
    expect(at.said).toEqual([]);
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
  it('for a key held down in the list, only the last shape is drawn', async () => {
    const at = await visit({ alone: true });
    for (let step = 0; step < 30; step++) {
      at.come(step % 3);
      await run(33);
    }
    expect(callsOf(at.pictures)).toBe(0);
    expect(at.display.sent).toEqual([]);
    await run(A_WHILE);
    // Once to draw it, and once to see whether it is in view.
    expect(at.pictures.only).toHaveBeenCalledTimes(2);
    expect(at.display.sent.map((sent) => sent.replace(/^\d+ /, ''))).toEqual(['- - 3']);
  });

  it('for a role that comes just after the keyboard', async () => {
    const at = await visit();
    at.come(0);
    await run(5000);
    at.fromNow();
    at.come(1);
    at.set([1], OFF);
    await run(A_WHILE);
    expect(at.display.sent).toEqual(['0 1 - 3', '1000 1 - 3 whole']);
    expect(at.pictures.allShapes).toHaveBeenCalledTimes(1);
  });

  it('and none when the pins would show the same', async () => {
    const at = await visit({ alone: true });
    at.come(1);
    for (let i = 0; i < 40; i++) {
      await run(500);
      at.tell('rows', []);
      at.select(1);
    }
    expect(at.display.sent).toEqual(['500 - 2 -']);
  });

  it('for another view, when that holds still', async () => {
    const at = await visit();
    // Eight pins to the right: the second square stands in the first place then.
    for (const x of [2, 4, 6, 8]) {
      at.list.view = { ...WHOLE, x };
      at.tell('view', []);
      await run(90);
    }
    await run(A_WHILE);
    expect(at.display.sent).toEqual([`${3 * 90 + 500} 1 2 -`]);
  });

  it('for Undo and Redo, at once', async () => {
    const at = await visit({ roles: [OFF, ON, ON] });
    at.come(1);
    await run(1000);
    at.fromNow();
    at.putBack(0, ON);
    await run(A_WHILE);
    expect(at.display.sent).toEqual(['100 1 2 3']);
  });
});

describe('the shape that is followed', () => {
  it('is the same one when a row above it is removed, and when that is undone', async () => {
    const at = await visit({ alone: true });
    at.come(2);
    await run(1000);
    expect(at.display.last()).toBe('- - 3');
    at.fromNow();
    const [removed] = at.list.rows.splice(1, 1);
    at.tell('rows', []);
    await run(5000);
    at.list.rows.splice(1, 0, removed);
    at.tell('rows', []);
    await run(5000);
    expect(at.display.sent).toEqual([]);
  });

  it('is the same one when a row above it is removed at that moment', async () => {
    const at = await visit({ alone: true });
    at.come(1);
    at.list.rows.splice(0, 1, ...at.list.rows.splice(1, 1), at.list.rows[0]);
    at.tell('rows', []);
    await run(1000);
    expect(at.display.sent).toEqual(['100 - 2 -']);
  });

  it('is one of the selected by its number of now', async () => {
    const at = await visit({ alone: true, roles: [ON, OFF, ON] });
    at.come(2);
    await run(1000);
    at.list.rows.splice(1, 1);
    at.tell('rows', []);
    await run(1000);
    at.list.rows.push({ key: {}, role: ON, layer: 1, pathData: square(1) });
    at.tell('rows', []);
    await run(1000);
    at.fromNow();
    at.select(0, 1);
    await run(1000);
    expect(at.display.sent).toEqual(['500 1 - 3']);
  });

  it('is none when it is removed itself, and is that one again when it is put back', async () => {
    const at = await visit({ alone: true });
    at.come(1);
    await run(5000);
    at.fromNow();
    const [removed] = at.list.rows.splice(1, 1);
    at.tell('rows', []);
    await run(1000);
    at.list.rows.splice(1, 0, removed);
    at.tell('rows', []);
    await run(1000);
    expect(at.display.sent).toEqual(['100 1 - 3', '1100 - 2 -']);
  });

  it('is none in a new drawing', async () => {
    const at = await visit({ alone: true });
    at.come(1);
    await run(5000);
    at.fromNow();
    at.list.rows = at.list.rows.map((row) => ({ ...row, key: {} }));
    at.list.rows[0].role = OFF;
    at.tell('rows', []);
    await run(A_WHILE);
    expect(at.display.sent).toEqual(['100 - 2 3']);
  });

  it('is none on a row that has no shape to show', async () => {
    const prepare = (list) => (list.rows[1].isLeftOut = true);
    const at = await visit({ alone: true, prepare, roles: [ON, OFF, ON] });
    at.come(0);
    await run(1600);
    expect(at.display.last()).toBe('1 - -');
    at.fromNow();
    at.come(1);
    await run(A_WHILE);
    expect(at.display.sent).toEqual(['500 1 - 3']);
    // A row like that can be turned on, and is a shape then.
    at.fromNow();
    delete at.list.rows[1].isLeftOut;
    at.set([1], ON);
    await run(4000);
    expect(at.display.sent).toEqual(['0 - 2 -']);
  });

  it('can be reached from such a row, when several are selected', async () => {
    const prepare = (list) => (list.rows[1].isLeftOut = true);
    const at = await visit({ alone: true, prepare, roles: [ON, OFF, CUT] });
    at.come(1);
    at.select(1, 2);
    await run(1000);
    expect(at.display.sent).toEqual(['500 - - 3']);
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
    const upTo = (right) => `M10 -5 H${right} V20 H10 Z`;
    const name = ({ pins }) => [...pins.slice(4 * GRID.cols, 5 * GRID.cols).keys()].filter((col) => pins[4 * GRID.cols + col]).join();
    const at = await visit({ name, roles: [ON], prepare: (list) => (list.rows[0].pathData = upTo(24)) });
    // With its edge on the last pins, and past them.
    for (const [right, columns] of [[25, '10'], [24, '10,23']]) {
      at.fromNow();
      at.list.rows[0].pathData = upTo(right);
      at.tell('rows', []);
      await run(1000);
      expect(at.display.sent).toEqual([`100 ${columns}`]);
    }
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
    const { onPictureState, upCount } = createFollower({ workspace: list, session, pictures: createPictures(), braille: blankLine, say: vi.fn(), words: WORDS });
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
  it('nothing is worked out, and the shape a person came to is known when there is one', async () => {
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
    at.follower.switchShapes();
    await run(1000);
    expect(at.display.sent).toEqual(['100 1 2 - whole', '4000 - 2 -']);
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
    at.follower.switchShapes();
    await run(1000);
    expect(at.display.sent).toEqual(['100 1 2 3 whole', '4000 - - 3']);
  });

  it('a row that gets its shape there is still known when a row above it is removed', async () => {
    const at = await visit({ isConnected: false });
    const wall = at.list.rows[2];
    wall.isLeftOut = true;
    at.come(2);
    await run(200);
    wall.isLeftOut = false;
    expect(at.set([2], ON)).toBeNull();
    at.list.rows.splice(1, 1);
    at.tell('rows', []);
    start = Date.now();
    await at.session.connect(at.display);
    await run(4000);
    at.follower.switchShapes();
    await run(1000);
    expect(at.display.sent).toEqual(['100 1 - 3 whole', '4000 - - 3']);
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
    at.follower.switchShapes();
    await run(1000);
    expect(at.display.sent).toEqual(['100 1 2 3 whole', '4000 - 2 -']);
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
    expect(other.sent).toEqual(['100 768 whole']);
  });
});

const PAD = { cols: 60, rows: 40, lineCells: 20, lineInPicture: false };
const MONARCH = { cols: 96, rows: 36, lineCells: 32, lineInPicture: true };
const DISPLAYS = [
  ['a Dot Pad', PAD],
  ['a Monarch', MONARCH],
];

/** An editor with one of its own test drawings, on a display of the real size. */
async function lookAt(name, facts, { rows, ...parts } = {}) {
  const svg = name && readFileSync(resolve('tests/fixtures/svg-edit', name), 'utf8');
  const read = () => classifyElements(parseSvgElements(svg)).map(({ role, pathData }) => ({ key: {}, role, layer: 1, pathData }));
  const [x, y, w, h] = svg ? svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number) : [];
  const prepare = (list) => {
    list.rows = rows ?? read();
    list.natural = list.view = svg ? { x, y, w, h } : parts.page;
  };
  const at = await visit({ facts, name: ({ pins }) => pins.join(''), prepare, ...parts });
  const rings = at.list.rows.map(({ pathData }) => ringsFromPathData(pathData));
  const box = boxAround(rings);
  const boxes = rings.map((of) => boxAround([of]));
  const win = () => pinWindow(at.list.view, facts, box);
  const place = () => viewOfWindow(win());
  return {
    ...at,
    boxes,
    win,
    place,
    /** Whether a shape has a pin on the display, or would have one if it were On. */
    isFelt: (row) => outlineOf(raisePins(spansOf(rings[row], win()), win()), win(), false).some((pin) => pin),
    /** Whether all of a shape is in view, and whether it could be. */
    isWhole: (row) => isIn(boxes[row], place()),
    couldBe: (row) => boxes[row].w <= place().w && boxes[row].h <= place().h,
  };
}
const isIn = (box, view) => {
  const hair = 1e-6 * view.w;
  return (
    box.x > view.x - hair &&
    box.y > view.y - hair &&
    box.x + box.w < view.x + view.w + hair &&
    box.y + box.h < view.y + view.h + hair
  );
};
/** A few rows of a long drawing, to stand for all of them. */
const someOf = (rows) => [...rows.keys()].filter((i) => i < 6 || i % 12 === 0);

describe.each(DISPLAYS)('one shape by itself on %s', (_, facts) => {
  it.each(['bird-drawing.svg', 'nested-squares.svg', 'create-logo-colors-trace.svg'])(
    'is exactly where it was among all, however close, and leaves the place alone: %s',
    async (name) => {
      const at = await lookAt(name, facts);
      const setView = vi.spyOn(at.list.picture, 'setView');
      const { allShapes, only } = createPictures();
      const last = () => at.display.pictures.at(-1);
      for (const [row, ...moves] of [[1], [0, 'in', 'in', 'right'], [2, 'in', 'down'], [1, 'left']]) {
        at.come(row);
        moves.forEach(at.move);
        await run(5000);
        const [{ view }, count] = [at.list, setView.mock.calls.length];
        const state = at.list.pictureState();
        const [all, own] = [allShapes(state, at.win()), only(state, 'all', [row], at.win())];
        expect(last()).toEqual(all);
        at.follower.switchShapes();
        await run(5000);
        expect(last()).toEqual(own);
        // To another shape and back, which may be out of view by now.
        at.come((row + 1) % 3);
        await run(5000);
        at.come(row);
        await run(5000);
        expect(last()).toEqual(own);
        at.follower.switchShapes();
        await run(5000);
        expect(last()).toEqual(all);
        expect(at.list.view).toBe(view);
        expect(setView).toHaveBeenCalledTimes(count);
      }
    }
  );
});

describe.each(DISPLAYS)('the page behind a drawing, which the editor left Off, on %s', (_, facts) => {
  const { allShapes, only } = createPictures();
  const PAGE = { x: 0, y: 0, w: 600, h: 450 };
  const [BEHIND, BODY, EYE, , , , BEAK] = [0, 1, 2, 3, 4, 5, 6];

  /** The bird, with its page as the editor leaves it, and what the pins have to show. */
  const bird = async ({ areOff = false, ...parts } = {}) => {
    const svg = readFileSync(resolve('tests/fixtures/svg-edit/bird-drawing.svg'), 'utf8');
    const read = analyzeSvg(svg).elements.map(({ autoRole: role, pathData }) => ({ role, pathData, layer: 1 }));
    expect(read.map(({ role }) => role)).toEqual([OFF, ...Array(6).fill(ON)]);
    const rows = read.map(({ role, ...row }) => {
      const startsOff = areOff || role === OFF;
      return { key: {}, ...row, startsOff, role: startsOff ? OFF : role };
    });
    const at = await lookAt('bird-drawing.svg', facts, { rows, ...parts });
    const on = (some) => pinWindow(PAGE, facts, boxAround(some.map(({ pathData }) => ringsFromPathData(pathData))));
    return {
      ...at,
      last: () => at.display.pictures.at(-1),
      state: () => at.list.pictureState(),
      close: on(rows.slice(1)),
      far: on(rows),
    };
  };

  it('takes no room, so the drawing is as large as it can be', async () => {
    const at = await bird();
    expect(at.close.pinsPerUnit / at.far.pinsPerUnit).toBeGreaterThan(1.35);
    expect(at.last()).toEqual(allShapes(at.state(), at.close));
  });

  it('comes in when a person turns it On, and leaves again when it is Off', async () => {
    const at = await bird();
    at.set([BEHIND], ON);
    await run(5000);
    expect(at.last()).toEqual(allShapes(at.state(), at.far));
    at.putBack(BEHIND, OFF);
    await run(5000);
    expect(at.last()).toEqual(allShapes(at.state(), at.close));
  });

  it('is not like a shape that a person turns Off, which keeps its room, so that no other one moves', async () => {
    const at = await bird();
    at.set([BODY, BEAK], OFF);
    await run(5000);
    expect(at.last()).toEqual(allShapes(at.state(), at.close));
    expect(at.last()).not.toEqual(at.display.pictures[0]);
  });

  it('moves nothing when a person comes to it, and Go to the shape makes room for it until they fit the drawing', async () => {
    const at = await bird();
    at.come(BEHIND);
    at.follower.switchShapes();
    await run(5000);
    expect(at.last()).toEqual(only(at.state(), 'all', [BEHIND], at.close));
    at.follower.goToShape();
    await run(5000);
    expect(at.last()).toEqual(only(at.state(), 'all', [BEHIND], at.far));
    // The place stays for the next shape, too.
    at.come(EYE);
    await run(5000);
    expect(at.last()).toEqual(only(at.state(), 'all', [EYE], at.far));
    at.follower.switchShapes();
    at.move('fit');
    await run(5000);
    expect(at.last()).toEqual(allShapes(at.state(), at.close));
  });

  it('has its room when there is nothing else in the drawing', async () => {
    const at = await bird({ areOff: true });
    at.come(EYE);
    at.follower.switchShapes();
    await run(5000);
    expect(at.last()).toEqual(only(at.state(), 'all', [EYE], at.far));
  });

  it('is told when all of it is out of view, and then Go to the shape shows it', async () => {
    const paths = ['M0 0 h100 v100 h-100 Z', 'M45 45 h10 v10 h-10 Z'];
    const rows = paths.map((pathData, i) => ({ key: {}, pathData, layer: 1, role: i ? ON : OFF, startsOff: !i }));
    const page = { x: 0, y: 0, w: 100, h: 100 };
    const at = await lookAt(null, facts, { rows, page });
    at.follower.switchShapes();
    at.come(BEHIND);
    at.follower.switchShapes();
    await run(5000);
    expect(at.said.at(-1)).toBe(`Only Square 1, ${OFF}. ${WORDS.outOfView(['left'])}`);
    expect(at.display.pictures.at(-1).some((pin) => pin)).toBe(false);
    at.follower.goToShape();
    await run(5000);
    const all = pinWindow(page, facts, page);
    expect(at.display.pictures.at(-1)).toEqual(only(at.list.pictureState(), 'all', [BEHIND], all));
    expect(at.list.view).toEqual(page);
  });
});

describe.each(DISPLAYS)('zooming and panning on %s', (_, facts) => {
  it.each(['bird-drawing.svg', 'nested-squares.svg', 'two-papers.svg', 'create-logo-colors-trace.svg'])(
    'never loses the shape a person is on, ten times in and ten times out: %s',
    async (name) => {
      const at = await lookAt(name, facts);
      const whole = at.win();
      for (const row of someOf(at.list.rows)) {
        at.come(row);
        for (let step = 1; step <= 20; step++) {
          at.move(step <= 10 ? 'in' : 'out');
          const zoom = at.win().pinsPerUnit / whole.pinsPerUnit;
          expect(zoom).toBeCloseTo(1.5 ** (step <= 10 ? step : 20 - step), 6);
          expect(at.isFelt(row), `row ${row}, step ${step}`).toBe(true);
          if (at.couldBe(row)) expect(at.isWhole(row), `row ${row}, step ${step}`).toBe(true);
        }
        // Out again, it is the whole drawing, and on the screen the whole page.
        expect(at.win()).toEqual(whole);
        expect(at.list.view).toEqual(at.list.natural);
      }
    }
  );

  it('keeps the middle of a shape where it is while there is room for it', async () => {
    const at = await lookAt('bird-drawing.svg', facts);
    const row = at.boxes.findIndex(({ w, h }) => w < 60 && h < 60);
    const { x, y, w, h } = at.boxes[row];
    at.come(row);
    const before = at.place();
    at.move('in');
    const after = at.place();
    expect((x + w / 2 - after.x) / after.w).toBeCloseTo((x + w / 2 - before.x) / before.w, 9);
    expect((y + h / 2 - after.y) / after.h).toBeCloseTo((y + h / 2 - before.y) / before.h, 9);
  });

  it.each(['bird-drawing.svg', 'nested-squares.svg', 'two-papers.svg', 'class-styled-strokes.svg'])(
    'keeps a side of the shape in view whole for as long as that fits, though the other does not: %s',
    async (name) => {
      const at = await lookAt(name, facts);
      let onlyOne = 0;
      for (const row of at.boxes.keys()) {
        at.come(row);
        for (let step = 1; step <= 16; step++) {
          at.move(step <= 8 ? 'in' : 'out');
          const [box, view] = [at.boxes[row], at.place()];
          const [across, down] = [box.w <= view.w, box.h <= view.h];
          // The other side is taken as if it were there.
          const seen = { x: across ? box.x : view.x, w: across ? box.w : 0, y: down ? box.y : view.y, h: down ? box.h : 0 };
          expect(isIn(seen, view), `row ${row}, step ${step}`).toBe(true);
          if (across !== down) onlyOne += 1;
        }
      }
      expect(onlyOne).toBeGreaterThan(5);
    }
  );

  it.each(['bird-drawing.svg', 'nested-squares.svg', 'two-papers.svg'])(
    'leaves the closest part of a shape that is too large in its place, where a hand can find it again: %s',
    async (name) => {
      const at = await lookAt(name, facts);
      const { closestPart } = createPictures();
      let kept = 0;
      for (const row of at.boxes.keys()) {
        at.come(row);
        for (let step = 0; step < 8; step++) {
          const [before, box] = [at.win(), at.boxes[row]];
          const part = closestPart(at.list.pictureState(), row, before);
          at.move('in');
          const [after, view] = [at.win(), at.place()];
          for (const [from, size] of [['x', 'w'], ['y', 'h']]) {
            if (box[size] <= view[size]) continue;
            const [was, is] = [before, after].map((win) => (part[from] - win[from]) * win.pinsPerUnit);
            expect(is, `row ${row}, step ${step}, ${from}`).toBeCloseTo(was, 6);
            kept += 1;
          }
        }
        at.move('fit');
      }
      expect(kept).toBeGreaterThan(15);
    }
  );

  it('comes back to the whole drawing when a pan is undone', async () => {
    const at = await lookAt('bird-drawing.svg', facts);
    // A mouse can push it off to one side. A key goes only where there is more.
    const { x, y, w, h } = at.place();
    const step = (facts === PAD ? 10 : 9) / at.win().pinsPerUnit;
    at.list.picture.setView({ x, y: y + 2 * step, w, h });
    await run(5000);
    expect(at.isWhole(0)).toBe(false);
    for (let i = 0; i < 4; i++) at.move('up');
    await run(5000);
    expect(at.said.at(-1)).toBe('Everything is in view, so the picture stays.');
    expect(at.list.view).toEqual(at.list.natural);
  });

  it('pans a quarter of the display, by whole pins, and stays on the drawing', async () => {
    const at = await lookAt('bird-drawing.svg', facts);
    const [across, down] = facts === PAD ? [15, 10] : [24, 9];
    const pan = (kind) => {
      const before = at.win();
      at.move(kind);
      const after = at.win();
      expect(after.pinsPerUnit).toBeCloseTo(before.pinsPerUnit, 9);
      return [(after.x - before.x) * after.pinsPerUnit, (after.y - before.y) * after.pinsPerUnit].map((pins) => Number(pins.toFixed(6)));
    };
    for (let i = 0; i < 4; i++) at.move('in');
    expect(pan('right')).toEqual([across, 0]);
    expect(pan('down')).toEqual([0, down]);
    expect(pan('left')).toEqual([-across, 0]);
    expect(pan('up')).toEqual([0, -down]);
    // It stops with the last raised shape in view, and not a whole step past that.
    for (let i = 0; i < 40; i++) at.move('right');
    const { x, w } = at.place();
    const { shapes: all } = at.list.pictureState();
    const shapes = all.filter(({ role }) => role !== OFF).map(({ index }) => at.boxes[index]);
    const past = x + w - Math.max(...shapes.map((box) => box.x + box.w));
    expect(past).toBeGreaterThanOrEqual(-1e-6);
    expect(past).toBeLessThan(across / at.win().pinsPerUnit);
    expect(pan('right')).toEqual([0, 0]);
  });

  it('fits the same pins every time, whatever came before', async () => {
    const at = await lookAt('create-logo-colors-trace.svg', facts);
    const whole = at.display.pictures[0];
    for (const [row, ...moves] of [[3, 'in'], [40, 'in', 'in', 'left', 'up'], [80, 'right', 'down'], [7, 'out', 'out']]) {
      at.come(row);
      moves.forEach(at.move);
      await run(5000);
      at.move('fit');
      expect(at.list.view).toEqual(at.list.natural);
      await run(5000);
      expect(at.display.pictures.at(-1)).toEqual(whole);
    }
  });

  it('shows something else after the first zoom from the whole drawing', async () => {
    for (const name of ['bird-drawing.svg', 'nested-squares.svg', 'two-papers.svg', 'class-styled-strokes.svg']) {
      const at = await lookAt(name, facts);
      at.move('in');
      await run(5000);
      expect(at.display.pictures).toHaveLength(2);
      expect(at.display.pictures[1]).not.toEqual(at.display.pictures[0]);
    }
  });
});

// A page where a unit is a pin of a Dot Pad, and a square of 8 x 8 in each corner of it.
const PAGE = { x: 0, y: 0, w: 60, h: 40 };
const CORNERS = [
  [1, 1],
  [51, 1],
  [1, 31],
  [51, 31],
];
const shapeAt = (x, y, w = 8, h = w, role = ON) => ({
  key: {},
  role,
  layer: 1,
  pathData: `M${x} ${y} h${w} v${h} h-${w} Z`,
});
const cornered = (role = ON) => CORNERS.map(([x, y]) => shapeAt(x, y, 8, 8, role));

/** That page on a Dot Pad. `at.views` counts how often the picture was moved. */
async function onPage({ rows = cornered(), facts = PAD, ...parts } = {}) {
  const at = await lookAt(null, facts, { rows, page: PAGE, ...parts });
  const setView = vi.spyOn(at.list.picture, 'setView');
  return {
    ...at,
    views: () => setView.mock.calls.length,
    /** What is said until the pins and the voice are at rest, and from then on nothing. */
    heard: async () => {
      at.said.length = 0;
      await run(5000);
      return [...at.said];
    },
  };
}
const near = (view, [x, y, w, h]) => {
  expect(view.x).toBeCloseTo(x, 6);
  expect(view.y).toBeCloseTo(y, 6);
  expect(view.w).toBeCloseTo(w, 6);
  expect(view.h).toBeCloseTo(h, 6);
};

describe('where the picture can go', () => {
  it('is by whole pins on a display of any size', async () => {
    const at = await onPage({ facts: { ...PAD, cols: 26, rows: 10 } });
    for (let i = 0; i < 5; i++) at.move('in');
    const { x, y, pinsPerUnit } = at.win();
    at.move('right');
    at.move('down');
    // A quarter would be 6.5 and 2.5.
    expect((at.win().x - x) * pinsPerUnit).toBeCloseTo(7, 6);
    expect((at.win().y - y) * pinsPerUnit).toBeCloseTo(3, 6);
  });

  it('is by the pins as well while a display that was lost is looked for', async () => {
    const at = await onPage();
    at.display.lose();
    expect(at.session.state.status).toBe('lost');
    expect(at.follower.onPictureMove('in').w).toBeCloseTo(40, 6);
  });

  it('is not further out by a key that looks closer, however close a mouse has gone', async () => {
    const at = await onPage();
    at.list.picture.setView({ x: 30, y: 20, w: 0.3, h: 0.2 });
    at.move('in');
    expect(at.place().w).toBeCloseTo(0.3, 9);
  });

  it('has the middle of the display on the drawing after a zoom, as after a pan', async () => {
    const at = await onPage();
    const middle = () => at.place().x + at.place().w / 2;
    // The last square on the right, at the left edge of the display.
    at.come(1);
    at.list.picture.setView({ x: 50, y: 0, w: 160 / 9, h: 320 / 27 });
    at.move('out');
    expect(middle()).toBeCloseTo(59, 6);
    expect(at.isWhole(1)).toBe(true);
    // Without a shape, from where a mouse has left the picture.
    at.come(null);
    at.list.picture.setView({ x: 55, y: 0, w: 30, h: 20 });
    at.move('in');
    expect(middle()).toBeCloseTo(59, 6);
  });

  it('is closer to the middle of the pins when the shape is out of view, and not to that', async () => {
    const at = await onPage();
    at.come(0);
    at.list.picture.setView({ x: 25, y: 15, w: 30, h: 20 });
    for (const kind of ['in', 'in', 'out']) {
      at.move(kind);
      const { x, y, w, h } = at.place();
      expect(x + w / 2).toBeCloseTo(40, 6);
      expect(y + h / 2).toBeCloseTo(25, 6);
    }
    expect(at.isFelt(0)).toBe(false);
  });

  it('is all of the drawing for Fit, with a shape that lies beside the page', async () => {
    const at = await onPage({ rows: [...cornered(), shapeAt(80, 10)] });
    at.follower.whereAmI();
    expect(at.said).toEqual(['No shape yet. Height: All shapes. Zoomed to 1.5 times. More to the right.']);
    at.move('fit');
    expect(await at.heard()).toEqual(['The whole drawing.']);
    near(at.list.view, [0, 0, 88, 40]);
    expect(at.isWhole(4)).toBe(true);
  });

  it('is nowhere without a view box, and every command says so', async () => {
    const at = await onPage({ page: null, rows: [...cornered(), shapeAt(1, 1, 58, 38)] });
    at.list.picture.setView = vi.fn();
    at.come(4);
    at.follower.goToShape();
    expect(at.said).toEqual(['Moved to show Square 5. The whole drawing.']);
    at.come(3);
    expect(await at.heard()).toEqual([]);
    for (const [name, sentence] of [
      ['goToShape', 'Moved to show Square 4. The whole drawing.'],
      ['overview', 'The whole drawing.'],
      ['whereAmI', 'Square 4, foreground. Height: All shapes. The whole drawing.'],
    ]) {
      at.follower[name]();
      expect(await at.heard()).toEqual([]);
      at.follower[name]();
      expect(at.said).toEqual([sentence]);
    }
  });
});

describe.each(DISPLAYS)('the picture on the screen beside %s', (_, facts) => {
  // As the editor has them on a desktop, on a phone upright and on one held sideways.
  const PANES = [[808, 559], [396, 171], [400, 250], [400, 400]];
  // Tall, square, and wider step by step, up to wider than either display.
  const PAGES = [[300, 600], [400, 400], [560, 400], [600, 450], [640, 400], [1200, 400]];
  // In the middle, and at the edges, where the pins show the most empty ground.
  const PLACES = [[0.45, 0.45], [0, 0], [0.9, 0.45], [0.9, 0.9]];

  it.each(PAGES)('is never smaller when a person looks closer, on a page of %i by %i', async (w, h) => {
    const page = { x: 0, y: 0, w, h };
    for (const [across, down] of PLACES) {
      const rows = [shapeAt(0, 0, w, h), shapeAt(across * w, down * h, w / 10, h / 10)];
      const at = await onPage({ rows, facts, page });
      at.come(1);
      let before = page;
      for (let step = 1; step <= 6; step++) {
        const { view } = at.move('in') && at.list;
        for (const [width, height] of PANES) {
          const sizeIn = (of) => Math.min(width / of.w, height / of.h);
          expect(sizeIn(view), `step ${step}, ${across} ${down}`).toBeGreaterThan(sizeIn(before) * (1 - 1e-6));
        }
        // It still has all of the page that is on the pins.
        const [pins, seen] = [at.place(), at.list.view];
        const right = Math.min(pins.x + pins.w, w);
        const bottom = Math.min(pins.y + pins.h, h);
        const [left, top] = [Math.max(pins.x, 0), Math.max(pins.y, 0)];
        expect(isIn({ x: left, y: top, w: right - left, h: bottom - top }, seen)).toBe(true);
        before = view;
      }
    }
  });

  it('stays as large as it is when a person moves it, also past the edge of the page', async () => {
    const at = await onPage({ facts });
    at.come(null);
    for (let i = 0; i < 3; i++) at.move('in');
    const { w, h } = at.list.view;
    let pastEdge = 0;
    for (const kind of [...Array(12).fill('right'), ...Array(12).fill('down'), 'left', 'up']) {
      const { view } = at.move(kind) && at.list;
      expect([view.w, view.h], kind).toEqual([expect.closeTo(w, 6), expect.closeTo(h, 6)]);
      expect(isIn(view, PAGE)).toBe(true);
      if (!isIn(at.place(), PAGE)) pastEdge += 1;
    }
    expect(pastEdge).toBeGreaterThan(2);
  });

  it('leaves the pins where a key has taken them, and what is said of them', async () => {
    const at = await onPage({ facts });
    at.come(3);
    for (let i = 0; i < 3; i++) at.move('in');
    at.follower.goToShape();
    const place = at.place();
    expect(isIn(place, PAGE), 'there is empty ground on the right').toBe(false);
    expect(isIn(at.list.view, PAGE)).toBe(true);
    expect(place.x + place.w / 2).toBeCloseTo(55, 6);
    await run(5000);
    at.move('right');
    expect(at.place()).toEqual(place);
    expect(await at.heard()).toEqual(['Nothing more to the right. More to the left and above.']);
  });
});

describe('what is said of a move', () => {
  it('is how close the pins are after a zoom, and past which edges there is more', async () => {
    const at = await onPage();
    at.move('in');
    expect(await at.heard()).toEqual(['Zoomed to 1.5 times. More to the left, to the right, above and below.']);
    at.move('out');
    expect(await at.heard()).toEqual(['The whole drawing.']);
    at.come(0);
    at.move('in');
    expect(await at.heard()).toEqual(['Zoomed to 1.5 times. More to the right and below.']);
    at.move('fit');
    expect(await at.heard()).toEqual(['The whole drawing.']);
  });

  it('is which way it went, and the edges, after a pan', async () => {
    const at = await onPage();
    at.move('in');
    await run(5000);
    for (const [kind, sentence] of [
      ['left', 'Moved left. More to the right, above and below.'],
      ['right', 'Moved right. More to the left, to the right, above and below.'],
      ['right', 'Moved right. More to the left, above and below.'],
      ['up', 'Moved up. More to the left and below.'],
      ['down', 'Moved down. More to the left, above and below.'],
      ['down', 'Moved down. More to the left and above.'],
    ]) {
      at.move(kind);
      expect(await at.heard()).toEqual([sentence]);
    }
  });

  it.each(['left', 'right', 'up', 'down'])('leaves everything in view where it is, whatever way: %s', async (kind) => {
    const at = await onPage();
    const { view } = at.list;
    at.fromNow();
    for (let k = 0; k < 3; k++) at.move(kind);
    expect(await at.heard()).toEqual(['Everything is in view, so the picture stays.']);
    expect(at.list.view).toEqual(view);
    expect(at.display.sent).toEqual([]);
  });

  it('stays at an edge with nothing past it, and says so', async () => {
    const at = await onPage();
    at.move('in');
    at.move('left');
    await at.heard();
    const { view } = at.list;
    at.move('left');
    expect(await at.heard()).toEqual(['Nothing more to the left. More to the right, above and below.']);
    expect(at.list.view).toEqual(view);
    // From there it can go every other way.
    at.move('right');
    expect((await at.heard())[0]).toMatch(/^Moved right\. More to the left, /);
  });

  it('does not say that it moved when the whole drawing, all of it Off, still shows as it did', async () => {
    const at = await onPage({ rows: [shapeAt(10, 20, 40, 4, OFF)] });
    for (const kind of ['up', 'down']) {
      at.move(kind);
      expect(await at.heard()).toEqual([WORDS.inView]);
    }
  });

  it('keeps the middle of the pins on the drawing, also when all of it is Off', async () => {
    const at = await onPage({ rows: cornered(OFF) });
    ['in', 'in', ...Array(20).fill('right'), ...Array(20).fill('down')].forEach(at.move);
    const { x, y, w, h } = at.place();
    const box = at.pictures.boxOf(at.list.pictureState());
    expect(x + w / 2).toBeCloseTo(box.x + box.w, 6);
    expect(y + h / 2).toBeCloseTo(box.y + box.h, 6);
  });

  it('counts only what is up as more', async () => {
    const at = await onPage({ rows: [shapeAt(26, 16), ...cornered(OFF)] });
    at.move('in');
    expect(await at.heard()).toEqual(['Zoomed to 1.5 times. Nothing more past the edges.']);
    at.set([4], CUT);
    at.move('right');
    expect(await at.heard()).toEqual(['Moved right. More below.']);
    at.set([0, 4], OFF);
    at.move('left');
    expect(await at.heard()).toEqual(['Moved left. Nothing more past the edges.']);
  });

  it('has the same numbers on the way in and on the way out, up to 64 times', async () => {
    const at = await onPage();
    at.come(0);
    const zoom = async (kind) => {
      at.move(kind);
      return parseFloat((await at.heard())[0].replace('Zoomed to ', ''));
    };
    const heard = { in: [], out: [] };
    for (const kind of ['in', 'out']) {
      for (let i = 0; i < 10; i++) heard[kind].push(await zoom(kind));
    }
    expect(heard.in).toEqual([1.5, 2.3, 3.4, 5.1, 7.6, 11.4, 17.1, 25.6, 38.4, 57.7]);
    expect(heard.out).toEqual([...heard.in.slice(0, -1).reverse(), NaN]);
    for (let i = 0; i < 10; i++) at.move('in');
    expect([await zoom('in'), await zoom('in')]).toEqual([64, 64]);
    expect(at.place().w).toBeCloseTo(60 / 64, 9);
  });

  it('comes once for five quick presses, for the last of them', async () => {
    const at = await onPage();
    at.come(0);
    await run(5000);
    at.fromNow();
    for (let i = 0; i < 5; i++) {
      at.move('in');
      await run(150);
    }
    expect(at.said).toEqual([]);
    await run(249);
    expect(at.said).toEqual([]);
    await run(1);
    // So close, the square itself goes past every edge.
    expect(at.said).toEqual(['Zoomed to 7.6 times. More to the left, to the right, above and below.']);
    await run(A_WHILE);
    expect(at.said).toHaveLength(1);
  });

  it('answers a key that cannot go further', async () => {
    const at = await onPage();
    for (const kind of ['out', 'fit']) {
      at.move(kind);
      expect(await at.heard()).toEqual(['The whole drawing.']);
    }
    at.move('in');
    for (let i = 0; i < 9; i++) at.move('left');
    await run(5000);
    at.move('left');
    expect(await at.heard()).toEqual(['Nothing more to the left. More to the right, above and below.']);
  });

  it('comes for a mouse only when the pins show something else', async () => {
    const at = await onPage();
    const { setView } = at.list.picture;
    // The screen is wider than the pins: all of the drawing is still there.
    setView({ x: -20, y: -5, w: 100, h: 50 });
    expect(await at.heard()).toEqual([]);
    // One turn of the wheel in many steps, and then a drag.
    for (let i = 1; i <= 30; i++) {
      setView({ x: i / 2, y: i / 3, w: 60 - i, h: 40 - (2 * i) / 3 });
      await run(16);
    }
    expect(await at.heard()).toEqual(['Zoomed to 2 times. More to the left, to the right, above and below.']);
    setView({ x: 0, y: 10, w: 30, h: 20 });
    expect(await at.heard()).toEqual(['More to the right, above and below.']);
    setView({ x: 0, y: 10, w: 30, h: 20 });
    expect(await at.heard()).toEqual([]);
    // Empty ground looks the same everywhere, and it is another place all the same.
    for (const x of [22, 24]) {
      setView({ x, y: 14, w: 15, h: 10 });
      expect(await at.heard()).toHaveLength(1);
    }
    setView({ x: 24, y: 14, w: 15, h: 10 });
    expect(await at.heard()).toEqual([]);
    // Nor does a wheel that goes in and out again, although it leaves a hair of it.
    setView({ x: 3, y: 2, w: 21, h: 14 });
    expect(await at.heard()).toHaveLength(1);
    const before = at.win();
    const about = { x: 7.3, y: 4.9 };
    setView(zoomedView(at.list.view, 1.5, about));
    setView(zoomedView(at.list.view, 1 / 1.5, about));
    expect(at.win().pinsPerUnit).not.toBe(before.pinsPerUnit);
    expect(at.win().x).not.toBe(before.x);
    expect(await at.heard()).toEqual([]);
  });

  it('counts a hair past the edge as nothing', async () => {
    const at = await onPage();
    at.list.picture.setView({ x: 1 + 1e-9, y: 0, w: 30, h: 20 });
    expect(await at.heard()).toEqual(['Zoomed to 2 times. More to the right and below.']);
  });

  it('has the zoom in it when any of the quick presses was one', async () => {
    const at = await onPage();
    at.move('in');
    await run(150);
    at.move('right');
    expect(await at.heard()).toEqual(['Moved right. Zoomed to 1.5 times. More to the left, above and below.']);
    at.move('in');
    await run(150);
    at.move('out');
    expect((await at.heard())[0]).toMatch(/^Zoomed to 1\.5 times\. /);
    at.move('fit');
    await at.heard();
    for (const kind of ['in', 'left', 'left']) {
      at.move(kind);
      await run(150);
    }
    expect(await at.heard()).toEqual(['Zoomed to 1.5 times. Nothing more to the left. More to the right, above and below.']);
  });

  it('is told of a mouse that was quicker than the first picture', async () => {
    const at = await onPage({ isConnected: false });
    await at.session.connect(at.display);
    at.list.picture.setView({ x: 0, y: 0, w: 30, h: 20 });
    expect(await at.heard()).toEqual(['Zoomed to 2 times. More to the right and below.']);
  });

  it('is not told of a move from before another display', async () => {
    const at = await onPage();
    at.move('in');
    at.session.disconnect();
    await run(200);
    await at.session.connect(pretendDisplay({ facts: MONARCH }));
    expect(await at.heard()).toEqual([]);
  });

  it('is nothing in a drawing without a shape, where a move goes by the screen', async () => {
    const at = await onPage({ rows: [] });
    for (const kind of ['in', 'left', 'fit']) expect(at.follower.onPictureMove(kind)).toBeNull();
    at.list.picture.setView({ x: 10, y: 10, w: 20, h: 10 });
    expect(await at.heard()).toEqual([]);
  });

  it('is dropped when the person has gone on to something else', async () => {
    const at = await onPage();
    at.move('in');
    at.come(0);
    expect(await at.heard()).toEqual(['Out of view, to the left. Go to the shape shows it.']);
    at.move('right');
    at.set([0], CUT);
    expect(await at.heard()).toEqual([]);
    at.tell('rows', []);
    expect(await at.heard()).toEqual([]);
  });
});

describe('a crowded picture', () => {
  // Three squares are 31 percent of the small display, and two are 21.
  const CROWDED = 'Crowded here. Zoom in to feel the shapes apart.';

  it('is told of the first one after connecting', async () => {
    const at = await visit({ isConnected: false });
    await at.session.connect(at.display);
    await run(5000);
    expect(at.said).toEqual([CROWDED]);
    const sparse = await visit({ isConnected: false, roles: [ON, ON, OFF] });
    await sparse.session.connect(sparse.display);
    await run(5000);
    expect(sparse.said).toEqual([]);
    // Another display has a first picture of its own, with fewer pins for the same.
    const other = await visit({ isConnected: false });
    await other.session.connect(pretendDisplay({ facts: { ...GRID, cols: 48, rows: 16 } }));
    await run(5000);
    expect(other.said).toEqual([]);
    other.session.disconnect();
    await run(5000);
    await other.session.connect(other.display);
    await run(5000);
    expect(other.said).toEqual([CROWDED]);
  });

  it('is told again of a display that is connected again', async () => {
    const at = await visit({ isConnected: false });
    const heard = [];
    for (let i = 0; i < 2; i++) {
      await at.session.connect(at.display);
      heard.push(at.follower.news());
      await run(5000);
      // With a copy on the page there is still something to draw on, and nothing new to say.
      const stop = at.session.copyTo({ facts: { ...GRID }, draw: vi.fn() });
      at.session.disconnect();
      await run(5000);
      stop();
    }
    expect(heard).toEqual(Array(2).fill(CROWDED));
    expect(at.said).toEqual([]);
  });

  it('is not told of the copy on screen, which is for the eyes', async () => {
    const at = await visit({ isConnected: false });
    at.session.copyTo({ facts: GRID, draw: vi.fn() });
    await run(5000);
    expect(at.said).toEqual([]);
  });

  // Many small squares close together, and one that stands alone.
  const crowd = () => [
    shapeAt(1, 1),
    ...Array.from({ length: 64 }, (_, i) => shapeAt(39 + 2.5 * (i % 8), 19 + 2.5 * (i >> 3), 2)),
  ];

  it('is no message of its own after a walk that ends an overview, even the very first', async () => {
    const prepare = (list) => {
      list.rows = crowd();
      list.natural = PAGE;
      list.view = { x: 30, y: 20, w: 30, h: 20 };
    };
    const at = await visit({ isConnected: false, facts: PAD, prepare });
    await at.session.connect(at.display);
    // Before there was a picture of anything else.
    at.follower.overview();
    await run(200);
    at.said.length = 0;
    expect(at.tell('walk', [37])).toBe('Back where you were.');
    await run(5000);
    expect(at.said).toEqual([]);
  });

  it('is told where a person goes to a shape, and where they go back to it', async () => {
    const at = await onPage({ rows: crowd() });
    at.come(0);
    for (let i = 0; i < 3; i++) at.move('in');
    expect((await at.heard())[0]).not.toContain(CROWDED);
    at.come(37);
    await run(5000);
    for (let i = 0; i < 2; i++) {
      at.said.length = 0;
      at.follower.goToShape();
      expect(at.said).toEqual([`Moved to show Square 38. More to the left, above and below. ${CROWDED}`]);
      for (let k = 0; k < 8; k++) at.move('left');
      expect((await at.heard())[0]).not.toContain(CROWDED);
    }
  });

  it('is told once, and again only when it was less in between', async () => {
    const at = await visit();
    const heard = async () => {
      at.said.length = 0;
      await run(5000);
      return [...at.said];
    };
    at.move('fit');
    expect(await heard()).toEqual(['The whole drawing.']);
    expect(at.set([0], OFF)).toBeNull();
    expect(at.set([0], ON)).toBeNull();
    // Not for a role: the person has just chosen to raise it. Nor for Undo and Redo.
    expect(await heard()).toEqual([]);
    for (const role of [OFF, ON]) {
      at.putBack(0, role);
      expect(await heard()).toEqual([]);
    }
    at.move('fit');
    expect(await heard()).toEqual([`The whole drawing. ${CROWDED}`]);
    at.move('fit');
    expect(await heard()).toEqual(['The whole drawing.']);
  });
});

describe('coming to a shape that is out of view', () => {
  /** Three steps closer on the first square, where a square is 27 pins wide. */
  async function closeUp(parts) {
    const at = await onPage(parts);
    at.come(0);
    for (let i = 0; i < 3; i++) at.move('in');
    await run(5000);
    at.fromNow();
    at.display.pictures.length = 0;
    return at;
  }

  const goTo = 'Go to the shape shows it.';

  it('moves nothing, and says once where it is', async () => {
    const at = await closeUp();
    const [{ view }, views] = [at.list, at.views()];
    at.come(3);
    expect(await at.heard()).toEqual([`Out of view, to the right and below. ${goTo}`]);
    await run(A_WHILE);
    expect(at.said).toHaveLength(1);
    expect(at.display.sent).toEqual([]);
    expect([at.list.view, at.views()]).toEqual([view, views]);
    at.follower.goToShape();
    expect(at.isWhole(3)).toBe(true);
    // From there the first one is the other way.
    at.come(0);
    expect(await at.heard()).toEqual([`Out of view, to the left and above. ${goTo}`]);
  });

  it.each([
    [0, 'to the left and above'],
    [1, 'to the right and above'],
    [2, 'to the left and below'],
    [3, 'to the right and below'],
    [4, 'to the left'],
    [5, 'to the right'],
    [6, 'above'],
    [7, 'below'],
  ])('knows every side: shape %i is %s', async (row, where) => {
    const between = [[1, 16], [51, 16], [26, 1], [26, 31]].map(([x, y]) => shapeAt(x, y));
    const at = await onPage({ rows: [...cornered(), ...between] });
    at.list.picture.setView({ x: 24, y: 16, w: 12, h: 8 });
    await run(5000);
    at.come(row);
    expect(await at.heard()).toEqual([`Out of view, ${where}. ${goTo}`]);
  });

  it('leaves the pins blank for one that shows by itself, until the person goes to it', async () => {
    const at = await closeUp({ alone: true, rows: [...cornered().slice(0, 3), shapeAt(51, 31, 8, 8, OFF)] });
    const up = () => at.display.pictures.at(-1).reduce((sum, pin) => sum + pin, 0);
    at.come(3);
    expect(await at.heard()).toEqual([`Out of view, to the right and below. ${goTo}`]);
    expect(up()).toBe(0);
    at.follower.goToShape();
    await run(5000);
    // The whole outline of the square, 27 pins wide.
    expect(up()).toBe(104);
    // The switch says it as well.
    at.come(0);
    await run(5000);
    at.said.length = 0;
    for (let i = 0; i < 2; i++) at.follower.switchShapes();
    expect(at.said).toEqual(['All 3 shapes.', `Only Square 1. Out of view, to the left and above. ${goTo}`]);
  });

  it('gives the words back for a walk, because its line is written already', async () => {
    const at = await closeUp();
    expect(at.tell('walk', [3])).toBe(`Out of view, to the right and below. ${goTo}`);
    expect(at.tell('walk', [0])).toBeNull();
    expect(await at.heard()).toEqual([]);
  });

  it('says nothing of a shape that is in view, or in the whole drawing', async () => {
    const at = await onPage({ rows: [...cornered(), shapeAt(20, 14)] });
    for (const row of [3, 0, 4]) at.come(row);
    expect(at.tell('walk', [1])).toBeNull();
    at.come(4);
    at.move('in');
    await run(5000);
    const views = at.views();
    at.come(4);
    expect(at.tell('walk', [4])).toBeNull();
    expect(await at.heard()).toEqual([]);
    expect(at.views()).toBe(views);
  });

  it.each(DISPLAYS)('is told of each shape without a pin on the display, and of no other, on %s', async (_, facts) => {
    const at = await lookAt('bird-drawing.svg', facts);
    for (let i = 0; i < 4; i++) at.move('in');
    const { view } = at.list;
    const told = [...at.boxes.keys()].map((row) => at.tell('walk', [row]) !== null);
    expect(told).toEqual([...at.boxes.keys()].map((row) => !at.isFelt(row)));
    expect(new Set(told).size).toBe(2);
    expect(at.list.view).toBe(view);
  });

  it('goes by the closest part of a shape that lies all round', async () => {
    // A frame round the page, and a square in the middle of it.
    const at = await onPage({ rows: [shapeAt(1, 1, 58, 38), shapeAt(26, 16)] });
    at.come(1);
    for (let i = 0; i < 3; i++) at.move('in');
    expect(at.isFelt(0)).toBe(false);
    await run(5000);
    at.come(0);
    expect(await at.heard()).toEqual([`Out of view, above. ${goTo}`]);
  });

  it('is for a click too, which comes to a shape and changes it in one go', async () => {
    const at = await closeUp({ rows: [...cornered(), shapeAt(51, 31)] });
    const views = at.views();
    for (const [row, role, reason, extra] of [
      // Off, it has no pins to go to.
      [3, OFF, 'role', null],
      [0, CUT, 'role', null],
      [2, ON, 'layer', `Out of view, below. ${goTo}`],
      [2, CUT, 'role', `Out of view, below. ${goTo}`],
    ]) {
      at.come(row);
      expect(at.set([row], role, reason)).toBe(extra);
      expect(await at.heard()).toEqual([]);
    }
    // Later it is a change like every other.
    expect(at.set([2], ON)).toBeNull();
    expect(at.views()).toBe(views);
  });

  it('says nothing of one that is Off, which has no pins among the others, but says it when it shows by itself', async () => {
    const at = await closeUp({ rows: [...cornered().slice(0, 3), shapeAt(51, 31, 8, 8, OFF)] });
    at.come(3);
    expect(await at.heard()).toEqual([]);
    expect(at.tell('walk', [3])).toBeNull();
    at.follower.switchShapes();
    expect(at.said).toEqual([`Only Square 4, ${OFF}. Out of view, to the right and below. ${goTo}`]);
  });

  it('is told once for a key held down in the list, of the last shape', async () => {
    const at = await closeUp();
    for (let step = 0; step < 30; step++) {
      at.come(step % 4);
      await run(33);
    }
    expect(at.said).toEqual([]);
    at.come(2);
    expect(await at.heard()).toEqual([`Out of view, below. ${goTo}`]);
  });

  it('says nothing of a large shape that has a part in view', async () => {
    // Close up it is 135 pins across and 13 down. Its upper edge is above the display.
    const at = await closeUp({ rows: [...cornered(), shapeAt(5, 12, 40, 4)] });
    at.list.picture.setView({ x: 10, y: 13, w: 160 / 9, h: 320 / 27 });
    await run(5000);
    const views = at.views();
    at.come(4);
    expect(await at.heard()).toEqual([]);
    expect(at.views()).toBe(views);
    expect(at.isFelt(4)).toBe(true);
  });

  it('is told of the one they came to, and of several only when none of them is in view', async () => {
    const at = await closeUp();
    at.select(1, 2);
    at.select(0, 1, 2);
    expect(await at.heard()).toEqual([]);
    // It has just been named, and only another one of the three is in view.
    at.come(2);
    expect(await at.heard()).toEqual([`Out of view, below. ${goTo}`]);
    at.select(2, 3);
    expect(await at.heard()).toEqual([`Out of view, below. ${goTo}`]);
    at.select(0, 2);
    expect(await at.heard()).toEqual([]);
    at.follower.switchShapes();
    expect(at.said).toEqual(['Only the 2 selected shapes.']);
  });

  it('comes in the message of a pan that is just after it', async () => {
    const at = await closeUp();
    at.come(3);
    at.move('right');
    expect(await at.heard()).toEqual([`Moved right. More to the left, to the right and below. Out of view, to the right and below. ${goTo}`]);
  });

  it('is not without a display, nor with the copy on screen alone', async () => {
    const at = await onPage({ isConnected: false });
    at.list.view = { x: 0, y: 0, w: 20, h: 14 };
    const views = at.views();
    at.come(3);
    expect(at.tell('walk', [3])).toBeNull();
    for (const kind of ['in', 'right', 'fit']) expect(at.follower.onPictureMove(kind)).toBeNull();
    await run(5000);
    const copy = { facts: PAD, draw: vi.fn() };
    at.session.copyTo(copy);
    await run(5000);
    expect(copy.draw).toHaveBeenCalled();
    at.come(1);
    expect(at.tell('walk', [3])).toBeNull();
    for (const kind of ['in', 'right', 'fit']) expect(at.follower.onPictureMove(kind)).toBeNull();
    at.list.picture.setView({ x: 0, y: 0, w: 30, h: 20 });
    expect(await at.heard()).toEqual([]);
    expect(at.views()).toBe(views + 1);
  });
});

describe('Go to the shape', () => {
  it('has it in the middle of the display, with one picture', async () => {
    const at = await onPage();
    at.come(3);
    for (let i = 0; i < 3; i++) at.move('in');
    await run(5000);
    at.move('left');
    await run(5000);
    for (const pictures of [1, 0]) {
      at.fromNow();
      at.follower.goToShape();
      expect(at.said).toEqual(['Moved to show Square 4. More to the left and above.']);
      near(at.place(), [55 - 80 / 9, 35 - 160 / 27, 160 / 9, 320 / 27]);
      await run(A_WHILE);
      expect(at.said).toHaveLength(1);
      // It is there already the second time.
      expect(at.display.sent).toHaveLength(pictures);
    }
  });

  it('goes out by whole steps until all of it fits, and says how close that is', async () => {
    const at = await onPage({ rows: [...cornered(), shapeAt(15, 18, 30, 4)] });
    at.come(4);
    for (let i = 0; i < 3; i++) at.move('in');
    await run(5000);
    at.follower.goToShape();
    expect(at.said.at(-1)).toBe('Moved to show Square 5. Zoomed to 1.5 times. More to the left, to the right, above and below.');
    near(at.place(), [10, 20 - 40 / 3, 40, 80 / 3]);
    // One blank pin all round is what "fits" means, across and down. At 1.5 times that
    // leaves room for 38.7 across and 25.3 down.
    const from = async (shape) => {
      at.list.rows[4].pathData = shape.pathData;
      at.move('fit');
      at.move('in');
      at.move('in');
      await run(5000);
      at.follower.goToShape();
      return at.said.at(-1);
    };
    expect(await from(shapeAt(10, 18, 38.5, 4))).toMatch(/^Moved to show Square 5\. Zoomed to 1\.5 times\. /);
    expect(await from(shapeAt(10.5, 18, 39, 4))).toBe('Moved to show Square 5. The whole drawing.');
    expect(at.list.view).toBe(PAGE);
    expect(await from(shapeAt(28, 7, 4, 25))).toMatch(/^Moved to show Square 5\. Zoomed to 1\.5 times\. /);
    expect(await from(shapeAt(28, 7, 4, 26))).toBe('Moved to show Square 5. The whole drawing.');
  });

  it('goes no further out than the whole drawing', async () => {
    const at = await onPage({ rows: [...cornered(), shapeAt(1, 18, 45, 4)] });
    at.come(4);
    await run(5000);
    // Between two steps of the keys, where a mouse can stop.
    at.list.picture.setView({ x: 2, y: 8, w: 60 / 1.35, h: 40 / 1.35 });
    await run(5000);
    at.follower.goToShape();
    expect(at.said.at(-1)).toBe('Moved to show Square 5. The whole drawing.');
    expect(at.list.view).toBe(PAGE);
  });

  it('says no zoom when there was none, whatever is left of it by rounding', async () => {
    const at = await onPage();
    at.come(0);
    at.list.picture.setView({ x: 3, y: 2, w: 16.2, h: 10.8 });
    await run(5000);
    const { pinsPerUnit } = at.win();
    at.follower.goToShape();
    expect(at.said.at(-1)).toBe('Moved to show Square 1. More to the right and below.');
    expect(at.win().pinsPerUnit).not.toBe(pinsPerUnit);
  });

  it('is one message, also when it comes just after a move', async () => {
    const at = await onPage();
    at.come(0);
    at.move('in');
    await run(5000);
    at.said.length = 0;
    at.move('right');
    at.follower.goToShape();
    expect(at.said).toEqual(['Moved to show Square 1. More to the right and below.']);
    await run(5000);
    expect(at.said).toHaveLength(1);
  });

  it('ends the overview, with a shape and without one', async () => {
    const at = await onPage();
    at.come(3);
    at.move('in');
    await run(5000);
    at.follower.overview();
    await run(5000);
    at.said.length = 0;
    at.follower.goToShape();
    expect(at.said).toEqual(['Moved to show Square 4. More to the left and above.']);
    await run(5000);
    expect(at.follower.endOverview()).toBe(false);
    near(at.place(), [35, 35 - 40 / 3, 40, 80 / 3]);

    at.come(null);
    await run(5000);
    const before = at.display.pictures.at(-1);
    at.follower.overview();
    await run(5000);
    expect(at.display.pictures.at(-1)).not.toEqual(before);
    at.follower.goToShape();
    await run(5000);
    expect(at.said.at(-1)).toBe('No shape yet. Choose one in Shapes first.');
    expect(at.display.pictures.at(-1)).toEqual(before);
  });

  it('is the whole drawing for a shape as large as that', async () => {
    const at = await onPage({ rows: [shapeAt(1, 1, 58, 38), shapeAt(26, 16)] });
    at.come(1);
    for (let i = 0; i < 6; i++) at.move('in');
    at.come(0);
    await run(5000);
    at.follower.goToShape();
    expect(at.said.at(-1)).toBe('Moved to show Square 1. The whole drawing.');
    expect(at.list.view).toBe(PAGE);
  });

  it('needs a shape, and says how to get one', async () => {
    const at = await onPage();
    at.move('in');
    await run(5000);
    const views = at.views();
    at.follower.goToShape();
    expect(await at.heard()).toEqual([]);
    expect(at.views()).toBe(views);
    at.follower.goToShape();
    expect(at.said).toEqual(['No shape yet. Choose one in Shapes first.']);
    // An Offset has left nothing of the one they chose.
    at.come(0);
    at.list.rows[0].pathData = '';
    await run(5000);
    at.said.length = 0;
    at.follower.goToShape();
    expect(at.said).toEqual(['No shape yet. Choose one in Shapes first.']);
  });

  it('goes to the one the person is on, of several', async () => {
    const at = await onPage();
    at.select(0, 3);
    at.come(3);
    at.move('in');
    await run(5000);
    at.follower.goToShape();
    expect(at.said.at(-1)).toMatch(/^Moved to show Square 4\. /);
    near(at.place(), [35, 35 - 40 / 3, 40, 80 / 3]);
  });
});

describe('the overview', () => {
  /** Three steps closer on the last square. */
  async function closeUp(parts) {
    const at = await onPage(parts);
    at.come(3);
    for (let i = 0; i < 3; i++) at.move('in');
    await run(5000);
    at.fromNow();
    at.display.pictures.length = 0;
    return { ...at, place: at.list.view };
  }
  const SHOWN = 'Overview. The dashed box is where you were. Press any key, or Overview again, to go back.';
  const BACK = 'Back where you were.';

  it('is the whole drawing with a dashed box round the place, and nothing moves', async () => {
    const at = await closeUp();
    at.follower.overview();
    expect(at.said).toEqual([SHOWN]);
    expect(at.list.view).toBe(PAGE);
    await run(A_WHILE);
    expect(at.said).toEqual([SHOWN]);
    const { allShapes, withBox } = createPictures();
    const state = at.list.pictureState();
    const whole = pinWindow(PAGE, PAD, PAGE);
    const place = pinWindow(at.place, PAD, null);
    expect(at.display.pictures).toEqual([withBox(allShapes(state, at.win()), at.win(), place)]);
    expect(at.win().pinsPerUnit).toBeCloseTo(whole.pinsPerUnit, 0);
  });

  it('ends when it is asked for again, with the same view to the last digit', async () => {
    const at = await closeUp();
    at.follower.overview();
    await run(5000);
    at.display.pictures.length = 0;
    at.follower.overview();
    expect(at.said).toEqual([SHOWN, BACK]);
    expect(at.list.view).toBe(at.place);
    await run(5000);
    expect(at.said).toHaveLength(2);
    expect(at.display.pictures[0]).toEqual(createPictures().allShapes(at.list.pictureState(), at.win()));
    expect(at.follower.endOverview()).toBe(false);
  });

  it.each([0, 200])('is all that is said when it comes %i ms after a move', async (ms) => {
    const at = await closeUp();
    at.move('left');
    await run(ms);
    at.follower.overview();
    await run(5000);
    expect(at.said).toEqual([SHOWN]);
    // The whole drawing is told once as well, by whichever of the two.
    at.follower.endOverview();
    await run(5000);
    at.said.length = 0;
    at.display.pictures.length = 0;
    at.move('fit');
    await run(ms);
    at.follower.overview();
    await run(5000);
    expect(at.said).toEqual(['The whole drawing.']);
    expect(at.display.pictures[0]).toEqual(createPictures().allShapes(at.list.pictureState(), at.win()));
  });

  it.each(['in', 'out', 'left', 'right', 'up', 'down', 'fit'])('ends with a key that moves the picture, which does only that: %s', async (kind) => {
    const at = await closeUp();
    at.follower.overview();
    await run(5000);
    at.said.length = 0;
    expect(at.move(kind)).toBe(at.place);
    expect(at.list.view).toBe(at.place);
    await run(5000);
    expect(at.said).toEqual([BACK]);
    // The next one is a move again.
    at.move('left');
    expect(at.list.view).not.toBe(at.place);
  });

  it('ends when the person comes to a shape, with one message for both', async () => {
    const at = await closeUp();
    const away = `${BACK} Out of view, to the left and above. Go to the shape shows it.`;
    for (const [act, extra, said] of [
      [() => at.come(3), undefined, [BACK]],
      [() => at.come(0), undefined, [away]],
      [() => at.tell('walk', [0]), away, []],
      [() => at.tell('walk', [3]), BACK, []],
      [() => at.come(3) ?? at.set([3], CUT), BACK, []],
    ]) {
      at.follower.overview();
      await run(5000);
      at.said.length = 0;
      expect(act() ?? undefined).toBe(extra);
      await run(5000);
      expect(at.said).toEqual(said);
      expect(at.list.view).toBe(at.place);
    }
  });

  it('ends for a mouse that moves the picture, and says where that went', async () => {
    const at = await closeUp();
    at.follower.overview();
    await run(5000);
    at.said.length = 0;
    const there = { x: 0, y: 0, w: 30, h: 20 };
    at.list.picture.setView(there);
    await run(5000);
    expect(at.said).toEqual(['Zoomed to 2 times. More to the right and below.']);
    expect(at.list.view).toBe(there);
    expect(at.follower.endOverview()).toBe(false);
  });

  it('follows a change of the shapes, and still knows the way back', async () => {
    const at = await closeUp();
    at.follower.overview();
    await run(5000);
    at.display.pictures.length = 0;
    expect(at.set([0], OFF)).toBeNull();
    await run(5000);
    at.putBack(0, ON);
    await run(5000);
    const { allShapes, withBox } = createPictures();
    const place = pinWindow(at.place, PAD, null);
    const picture = () => withBox(allShapes(at.list.pictureState(), at.win()), at.win(), place);
    expect(at.display.pictures.at(-1)).toEqual(picture());
    at.list.rows[0].role = OFF;
    expect(at.display.pictures[0]).toEqual(picture());
    at.follower.overview();
    expect(at.list.view).toBe(at.place);
  });

  it('says only that it is the whole drawing when that shows already', async () => {
    const at = await onPage();
    at.follower.overview();
    expect(at.said).toEqual(['The whole drawing.']);
    await run(5000);
    expect(at.display.sent).toEqual([]);
    expect(at.follower.endOverview()).toBe(false);
  });

  it('is forgotten when another drawing has come', async () => {
    const at = await closeUp();
    at.follower.overview();
    await run(5000);
    at.said.length = 0;
    const other = { x: 0, y: 0, w: 30, h: 20 };
    Object.assign(at.list, { rows: [shapeAt(5, 5)], natural: other, view: other });
    at.tell('rows', []);
    await run(5000);
    expect(at.follower.endOverview()).toBe(false);
    expect(at.list.view).toBe(other);
    // Also when there is none any more, and when the display goes before anything has
    // told of the new one.
    at.move('in');
    at.follower.overview();
    Object.assign(at.list, { rows: [], natural: null, view: null });
    at.tell('rows', []);
    await run(5000);
    expect(at.follower.endOverview()).toBe(false);
    Object.assign(at.list, { rows: [shapeAt(5, 5)], natural: other, view: other });
    at.tell('rows', []);
    await run(5000);
    at.move('in');
    at.follower.overview();
    Object.assign(at.list, { natural: PAGE, view: PAGE });
    at.session.disconnect();
    await run(5000);
    expect(at.list.view).toBe(PAGE);
    expect(at.said.filter((sentence) => sentence === BACK)).toEqual([]);
  });

  it('takes no key and leaves no box when another drawing has just come', async () => {
    const other = { x: 0, y: 0, w: 30, h: 20 };
    const replaced = async () => {
      const at = await closeUp();
      at.follower.overview();
      await run(5000);
      at.said.length = 0;
      Object.assign(at.list, { rows: [shapeAt(1, 1), shapeAt(20, 10)], natural: other, view: other });
      at.tell('rows', []);
      return at;
    };
    const moved = await replaced();
    moved.move('in');
    // The shapes are 27 across, and 58 of the 60 pins show them.
    expect(moved.list.view.w).toBeCloseTo((27 * 60) / 58 / 1.5, 6);
    await run(5000);
    expect(moved.said).toEqual(['Zoomed to 1.5 times. More to the left, to the right, above and below.']);
    const changed = await replaced();
    expect(changed.set([0], CUT)).toBeNull();
    await run(5000);
    expect(changed.display.pictures.at(-1)).toEqual(createPictures().allShapes(changed.list.pictureState(), pinWindow(other, PAD, { x: 1, y: 1, w: 27, h: 17 })));
    const come = await replaced();
    expect(come.tell('walk', [0])).toBeNull();
    expect(await run(5000) && come.said).toEqual([]);
  });

  it.each([
    ['the display is disconnected', (at) => at.session.disconnect()],
    ['the editor closes', (at) => at.follower.close()],
  ])('gives the screen its view back when %s, without a word', async (_, end) => {
    const at = await closeUp();
    at.follower.overview();
    await run(5000);
    at.said.length = 0;
    end(at);
    await run(5000);
    expect(at.list.view).toBe(at.place);
    expect(at.said).toEqual([]);
  });
});

describe('Where am I', () => {
  it('says the shape, what shows of it, how close it is and where there is more', async () => {
    const at = await onPage({ rows: [...cornered().slice(0, 3), shapeAt(51, 31, 8, 8, CUT)] });
    const ask = () => {
      at.said.length = 0;
      at.follower.whereAmI();
      expect(at.said).toHaveLength(1);
      return at.said[0];
    };
    expect(ask()).toBe('No shape yet. Height: All shapes. The whole drawing.');
    at.move('in');
    expect(ask()).toBe('No shape yet. Height: All shapes. Zoomed to 1.5 times. More to the left, to the right, above and below.');
    at.come(3);
    const away = 'Out of view, to the right. Go to the shape shows it.';
    expect(ask()).toBe(`Square 4, hole. Height: All shapes. Zoomed to 1.5 times. More to the left, to the right, above and below. ${away}`);
    at.move('fit');
    expect(ask()).toBe('Square 4, hole. Height: All shapes. The whole drawing.');
    // Dragged from the whole drawing, it is as large as before.
    at.list.picture.setView({ ...PAGE, x: -PAGE.w / 4 });
    expect(ask()).toBe(`Square 4, hole. Height: All shapes. Not zoomed in. More to the right. ${away}`);
  });

  it('goes back to the place first, during the overview', async () => {
    const at = await onPage();
    at.come(0);
    at.move('in');
    await run(5000);
    const place = at.list.view;
    at.follower.overview();
    await run(5000);
    at.said.length = 0;
    at.display.pictures.length = 0;
    at.follower.whereAmI();
    expect(at.said).toEqual(['Square 1, foreground. Height: All shapes. Zoomed to 1.5 times. More to the right and below.']);
    expect(at.list.view).toBe(place);
    await run(5000);
    expect(at.said).toHaveLength(1);
    expect(at.display.pictures[0]).toEqual(createPictures().allShapes(at.list.pictureState(), at.win()));
  });

  it.each([0, 200])('is all that is said of the place when it is asked %i ms after a move', async (ms) => {
    const at = await onPage();
    at.come(0);
    at.move('in');
    await run(ms);
    at.follower.whereAmI();
    await run(5000);
    expect(at.said).toEqual(['Square 1, foreground. Height: All shapes. Zoomed to 1.5 times. More to the right and below.']);
    expect(at.display.pictures.at(-1)).toEqual(createPictures().allShapes(at.list.pictureState(), at.win()));
  });

  it('is all that is said of a shape out of view when it is asked just after coming there', async () => {
    const at = await onPage();
    at.come(0);
    at.move('in');
    await run(5000);
    at.said.length = 0;
    at.come(3);
    at.follower.whereAmI();
    await run(5000);
    expect(at.said).toEqual([
      'Square 4, foreground. Height: All shapes. Zoomed to 1.5 times. More to the right and below. Out of view, to the right and below. Go to the shape shows it.',
    ]);
  });

  it('says that no other shape is up, and what there is of this one past the edges', async () => {
    const at = await onPage();
    at.come(0);
    at.move('in');
    at.follower.switchShapes();
    at.follower.whereAmI();
    expect(at.said.at(-1)).toBe('Square 1, foreground. Height: All shapes. Zoomed to 1.5 times. Only this shape is up. Nothing more past the edges.');
    at.select(0, 3);
    at.follower.whereAmI();
    expect(at.said.at(-1)).toBe('Square 1, foreground. Height: All shapes. Zoomed to 1.5 times. Only the selected shapes are up. More to the right and below.');
  });

  it('is said of a display that is connected while the view is closer', async () => {
    const at = await onPage({ isConnected: false });
    at.list.view = { x: 0, y: 0, w: 40, h: 80 / 3 };
    await at.session.connect(at.display);
    expect(at.follower.news()).toBe('Zoomed to 1.5 times. More to the right and below.');
    await run(5000);
    expect(at.said).toEqual([]);
  });
});

describe('the three commands without a display', () => {
  it('work for the copy on screen as well, and do nothing when there is no copy', async () => {
    const at = await onPage({ isConnected: false });
    const commands = () => {
      at.said.length = 0;
      for (const name of ['goToShape', 'overview', 'whereAmI', 'overview', 'endOverview']) at.follower[name]();
      return at.said;
    };
    at.come(0);
    at.list.view = { x: 0, y: 0, w: 40, h: 80 / 3 };
    const before = at.list.view;
    expect(commands()).toEqual([]);
    expect(at.list.view).toBe(before);
    at.session.copyTo({ facts: PAD, draw: vi.fn() });
    await run(5000);
    expect(commands()).toEqual([
      'Moved to show Square 1. More to the right and below.',
      WORDS.overview,
      'Square 1, foreground. Height: All shapes. Zoomed to 1.5 times. More to the right and below.',
      WORDS.overview,
      'Back where you were.',
    ]);
  });
});

describe('another height', () => {
  const LAYERS = ['Layer 1, 0.8 mm up', 'Layer 2, 1.6 mm up', 'Layer 3, 2.4 mm up'];
  /** Puts the squares on layers of a charm. */
  const onLayers = (...layers) => (list) => {
    list.layerWords = LAYERS;
    list.rows.forEach((row, place) => (row.layer = layers[place]));
  };
  /** At a height already, some time after it was said. */
  async function atHeight(show, parts) {
    const at = await visit(parts);
    at.follower.setShow(show);
    await run(5000);
    at.fromNow();
    return at;
  }

  it('is one step up or down, with its name and how many shapes stand up there', async () => {
    const at = await visit({ roles: [ON, ON, CUT], prepare: onLayers(1, 2, 2) });
    const felt = [];
    for (const by of [1, 1, 1, 1, -1, -1, -1, -1]) {
      at.follower.stepShow(by);
      await run(5000);
      felt.push(at.display.last());
    }
    const [first, second, third, all] = [
      'Layer 1, 0.8 mm up. 2 shapes.',
      'Layer 2, 1.6 mm up. 1 shape.',
      'Layer 3, 2.4 mm up. Nothing here.',
      'All shapes. 3 shapes.',
    ];
    expect(at.said).toEqual([first, second, third, third, second, first, all, all]);
    expect(felt).toEqual(['(1) (2) -', '- (2) -', '- - -', '- - -', '- (2) -', '(1) (2) -', '1 2 3', '1 2 3']);
  });

  it('is what is solid, in a drawing without layers', async () => {
    const at = await visit({ roles: [ON, OFF, CUT] });
    at.follower.stepShow(1);
    at.follower.stepShow(1);
    expect(at.said).toEqual(['Solid parts. 1 shape.', 'Solid parts. 1 shape.']);
    await run(5000);
    expect(at.display.last()).toBe('(1) - -');
  });

  it('is said at once and each time, and goes out when no other is asked for', async () => {
    const at = await visit({ prepare: onLayers(1, 2, 3) });
    for (const show of [1, 2, 3]) {
      at.follower.setShow(show);
      expect(at.said.at(-1)).toMatch(`Layer ${show}, `);
      await run(90);
    }
    await run(A_WHILE);
    expect(at.said).toHaveLength(3);
    expect(at.display.sent).toEqual([`${2 * 90 + 500} - - (3)`]);
  });

  it('has the same place, and the shape that shows by itself is the only one there too', async () => {
    const at = await visit({ alone: true, prepare: onLayers(1, 2, 2) });
    const { view } = at.list;
    at.come(1);
    await run(1000);
    at.fromNow();
    at.follower.setShow(2);
    await run(A_WHILE);
    expect(at.said).toEqual(['Layer 2, 1.6 mm up. 2 shapes.']);
    expect(at.display.sent).toEqual(['500 - (2) -']);
    expect(at.list.view).toBe(view);
  });

  it('has a hole where a shape is Cut out, for a person who is on it too', async () => {
    const at = await atHeight(1, { roles: [ON, CUT, ON] });
    expect(at.display.pictures).toHaveLength(2);
    at.come(1);
    await run(A_WHILE);
    expect(nameOf({ pins: at.display.pictures.at(-1) })).toBe('(1) - (3)');
    expect([at.display.sent, at.said]).toEqual([[], []]);
  });

  it('says where a shape is that is lower', async () => {
    const at = await atHeight(3, { prepare: onLayers(1, 2, 3) });
    at.come(0);
    await run(A_WHILE);
    expect(at.display.sent).toEqual([]);
    expect(at.said).toEqual(['Not at this height. It is on layer 1.']);
    // Given back where something takes an answer, and not said beside it.
    at.said.length = 0;
    expect(at.tell('walk', [1])).toBe('Not at this height. It is on layer 2.');
    expect(at.set([1], CUT)).toBe('Not at this height. It is on layer 2.');
    at.list.rows[2].layer = 1;
    at.tell('rows', []);
    expect(at.tell('layer', [2])).toBe('Not at this height. It is on layer 1.');
    await run(A_WHILE);
    expect(at.said).toEqual([]);
    // One that is Off says so itself, and one that is there needs no word.
    expect(at.set([0], OFF)).toBeNull();
    at.come(0);
    at.list.rows[2].layer = 3;
    expect(at.tell('layer', [2])).toBeNull();
    at.come(2);
    await run(A_WHILE);
    expect(at.said).toEqual([]);
  });

  it('says it of several only when not one of them is there', async () => {
    const at = await atHeight(3, { prepare: onLayers(1, 2, 3) });
    at.come(0);
    at.select(0, 1);
    await run(1000);
    expect(at.said).toEqual(['Not at this height.']);
    expect(at.tell('layer', [0, 1])).toBe('Not at this height.');
    at.list.rows[1].layer = 3;
    expect(at.tell('layer', [0, 1])).toBeNull();
    at.select(0, 1);
    await run(1000);
    expect(at.said).toHaveLength(1);
  });

  it.each([
    ['after a zoom', (at) => [at.move('in'), at.select(0, 1)]],
    ['before a zoom', (at) => [at.select(0, 1), at.move('in')]],
    ['between two', (at) => [at.move('in'), at.select(0, 1), at.move('in')]],
    ['before a zoom that has another one after it', async (at) => {
      at.select(0, 1);
      at.move('in');
      await run(200);
      at.move('in');
    }],
  ])('says it of several that are selected just %s, in the message of the move', async (_, act) => {
    const at = await atHeight(3, { prepare: onLayers(1, 2, 3) });
    at.come(0);
    await run(1000);
    at.said.length = 0;
    await act(at);
    await run(A_WHILE);
    expect(at.said).toHaveLength(1);
    expect(at.said[0]).toMatch(/^Zoomed to .* Not at this height\.$/);
  });

  it('says it once, and not again after a move or with the next picture', async () => {
    const at = await atHeight(3, { prepare: onLayers(1, 2, 3) });
    at.come(0);
    await run(1000);
    at.move('in');
    await run(1000);
    at.follower.overview();
    at.tell('rows', []);
    await run(1000);
    expect(at.said).toEqual([
      'Not at this height. It is on layer 1.',
      'Zoomed to 1.5 times. More to the right, above and below.',
      WORDS.overview,
    ]);
  });

  it('says it of several that are selected while the overview shows', async () => {
    const at = await atHeight(3, { prepare: onLayers(1, 2, 3) });
    at.come(0);
    at.move('in');
    at.follower.overview();
    await run(1000);
    at.said.length = 0;
    at.select(0, 1);
    await run(A_WHILE);
    expect(at.said).toEqual(['Not at this height.']);
  });

  it('knows which shape a person is on when a row above it has gone just before that', async () => {
    const at = await atHeight(3, { prepare: onLayers(3, 1, 2) });
    at.come(2);
    await run(1000);
    at.fromNow();
    at.list.rows.shift();
    at.tell('rows', []);
    at.select(0, 1);
    await run(A_WHILE);
    expect(at.said).toEqual(['Not at this height.']);
    expect(at.display.sent).toEqual(['100 - - -']);
  });

  it('says once where a shape is, for a walk that comes just after the keyboard', async () => {
    const at = await atHeight(3, { prepare: onLayers(1, 2, 3) });
    at.come(0);
    await run(50);
    expect(at.tell('walk', [1])).toBe('Not at this height. It is on layer 2.');
    await run(A_WHILE);
    expect(at.said).toEqual([]);
  });

  it('keeps a place raised that another shape fills, and says so', async () => {
    // Two squares in one place, on two layers.
    const prepare = (list) => {
      list.rows = [square(0), square(0), square(2)].map((pathData) => ({ key: {}, role: ON, layer: 2, pathData }));
      list.layerWords = LAYERS;
    };
    const at = await atHeight(2, { prepare });
    expect(at.set([0], OFF)).toBe(WORDS.stillRaised);
    at.set([0], ON);
    at.list.rows[0].layer = 1;
    expect(at.tell('layer', [0])).toBe(`Not at this height. It is on layer 1. ${WORDS.stillRaised}`);
    await run(A_WHILE);
    // Both fill the same pins, so not one of them has moved.
    expect(at.display.sent).toEqual([]);
    // The outlines of the two are the same as well, and a height without layers too.
    const parts = await atHeight(1, { prepare: (list) => list.rows.push({ key: {}, role: ON, layer: 1, pathData: square(1) }) });
    expect(parts.set([3], OFF)).toBe(WORDS.stillRaised);
    expect(parts.set([0], OFF)).toBeNull();
  });

  it('is asked for by a key on the picture, which leaves the view and tells no move', async () => {
    const at = await visit({ prepare: onLayers(1, 2, 3) });
    expect(at.follower.onPictureMove('higher')).toBe(at.list.view);
    expect(at.follower.onPictureMove('higher')).toBe(at.list.view);
    expect(at.follower.onPictureMove('lower')).toBe(at.list.view);
    await run(5000);
    expect(at.said).toEqual(['Layer 1, 0.8 mm up. 3 shapes.', 'Layer 2, 1.6 mm up. 2 shapes.', 'Layer 1, 0.8 mm up. 3 shapes.']);
    expect(at.display.last()).toBe('(1) (2) (3)');
  });

  it('is no answer to a key without a display, and the menu works for the copy alone', async () => {
    const at = await visit({ isConnected: false });
    expect(at.follower.onPictureMove('higher')).toBeNull();
    at.follower.setShow(1);
    at.follower.stepShow(1);
    const draw = vi.fn();
    at.session.copyTo({ facts: GRID, draw });
    await run(1000);
    expect(at.follower.onPictureMove('higher')).toBeNull();
    expect(at.said).toEqual([]);
    at.follower.setShow(1);
    expect(at.said).toEqual(['Solid parts. 3 shapes.']);
    await run(1000);
    expect(nameOf(draw.mock.lastCall[0])).toBe('(1) (2) (3)');
  });

  it('drops the words of a move from just before', async () => {
    const at = await visit({ prepare: onLayers(1, 2, 3) });
    at.move('in');
    await run(200);
    at.follower.stepShow(1);
    await run(5000);
    expect(at.said).toEqual(['Layer 1, 0.8 mm up. 3 shapes.']);
  });

  it('counts only what stands up there as more past the edges', async () => {
    const at = await atHeight(2, { roles: [ON, ON, CUT], prepare: onLayers(1, 2, 2) });
    at.come(1);
    at.move('in');
    await run(1000);
    // The third square, to the right, is Cut out, and that is blank in a height.
    expect(at.said).toEqual(['Zoomed to 1.5 times. More below.']);
    at.follower.setShow(1);
    at.follower.whereAmI();
    expect(at.said.at(-1)).toBe(`Square 2, ${ON}. Height: Layer 1, 0.8 mm up. Zoomed to 1.5 times. More to the left and below.`);
  });

  it('is all shapes before there is a drawing', async () => {
    const at = await visit({ roles: [] });
    at.follower.whereAmI();
    expect(at.said).toEqual(['No shape yet. Height: All shapes. The whole drawing.']);
    for (const by of [1, -1]) {
      at.follower.stepShow(by);
      expect(at.said.at(-1)).toBe('All shapes. Nothing here.');
    }
    expect(at.said).toHaveLength(3);
  });

  it('is named by Where am I', async () => {
    const at = await atHeight(2, { prepare: onLayers(1, 2, 3) });
    at.follower.whereAmI();
    at.come(1);
    at.follower.whereAmI();
    expect(at.said).toEqual([
      'No shape yet. Height: Layer 2, 1.6 mm up. The whole drawing.',
      `Square 2, ${ON}. Height: Layer 2, 1.6 mm up. The whole drawing.`,
    ]);
  });

  it('without the shape the person is on is what Go to the shape and Where am I tell of', async () => {
    const at = await atHeight(3, { prepare: onLayers(1, 1, 3) });
    at.come(0);
    await run(A_WHILE);
    at.fromNow();
    at.follower.goToShape();
    at.follower.whereAmI();
    const there = 'Not at this height. It is on layer 1.';
    const height = 'Height: Layer 3, 2.4 mm up.';
    expect(at.said).toEqual([
      `Moved to show Square 1. ${there} More to the right.`,
      `Square 1, ${ON}. ${height} Not zoomed in. More to the right. ${there}`,
    ]);
    // Of the shape that is named, and not of the others that are selected with it.
    at.list.rows[1].layer = 3;
    at.select(0, 1);
    await run(A_WHILE);
    at.said.length = 0;
    at.follower.whereAmI();
    at.follower.goToShape();
    expect(at.said).toEqual([
      `Square 1, ${ON}. ${height} Not zoomed in. More to the right. ${there}`,
      `Moved to show Square 1. ${there} More to the right.`,
    ]);
    at.said.length = 0;
    at.come(2);
    at.follower.whereAmI();
    at.follower.goToShape();
    expect(at.said.join(' ')).not.toMatch('Not at this height');
  });

  it('is no crowd, and a crowd of outlines is still known after it', async () => {
    // Two outlines are no crowd on the small display, and three are one.
    const at = await visit({ roles: [ON, ON, OFF] });
    const fit = async () => {
      at.move('fit');
      await run(1000);
      return at.said.at(-1);
    };
    // Filled, two squares take more pins than three outlines.
    at.follower.setShow(1);
    await run(1000);
    expect(await fit()).toBe('The whole drawing.');
    at.follower.setShow('all');
    at.set([2], ON);
    await run(1000);
    expect(await fit()).toBe(`The whole drawing. ${WORDS.crowded}`);
    // Not even a height with nothing in it makes it news again.
    at.list.layerWords = LAYERS;
    for (const show of [1, 'all', 3, 'all']) {
      at.follower.setShow(show);
      await run(1000);
      expect(await fit()).toBe('The whole drawing.');
    }
  });

  it('shows in the overview too', async () => {
    const at = await atHeight(2, { prepare: onLayers(1, 2, 3) });
    at.come(1);
    at.move('in');
    const place = pinWindow(at.list.view, GRID, null);
    await run(5000);
    at.display.pictures.length = 0;
    at.follower.overview();
    await run(5000);
    const { oneHeight, withBox } = createPictures();
    const state = at.list.pictureState();
    const whole = pinWindow(WHOLE, GRID, createPictures().boxOf(state));
    expect(at.display.pictures).toEqual([withBox(oneHeight(state, 2, whole), whole, place)]);
  });

  it('ends the overview when it is chosen there, in one message', async () => {
    const at = await visit({ prepare: onLayers(1, 2, 3) });
    at.come(1);
    at.move('in');
    const { view } = at.list;
    at.follower.overview();
    await run(5000);
    at.fromNow();
    at.follower.setShow(2);
    expect(at.said).toEqual(['Back where you were. Layer 2, 1.6 mm up. 2 shapes.']);
    expect(at.list.view).toBe(view);
    await run(5000);
    expect(at.said).toHaveLength(1);
    // The key on the picture does nothing else there.
    at.follower.overview();
    at.said.length = 0;
    expect(at.follower.onPictureMove('higher')).toBe(view);
    expect(at.said).toEqual(['Back where you were.']);
  });

  it('is told to the panel by name, with the one that shows', async () => {
    const onHeights = vi.fn();
    const heard = () => {
      const [heights, show] = onHeights.mock.lastCall;
      return [[...heights], show];
    };
    const at = await visit({ onHeights });
    expect(heard()).toEqual([[['all', 'All shapes'], [1, 'Solid parts']], 'all']);
    at.follower.stepShow(1);
    expect(heard()[1]).toBe(1);
    // The model may put its layers somewhere else at any time.
    onLayers(1, 1, 1)(at.list);
    at.come(0);
    expect(heard()).toEqual([[['all', 'All shapes'], ...LAYERS.map((name, i) => [i + 1, name])], 1]);
  });

  it('begins with the one it is given', async () => {
    const at = await visit({ prepare: onLayers(1, 2, 3), show: 2, isConnected: false });
    expect(at.follower.news()).toBeNull();
    const session = createSession();
    const display = pretendDisplay();
    await session.connect(display);
    editors.push(createFollower({ workspace: at.list, session, pictures: createPictures(), braille: blankLine, say: vi.fn(), words: WORDS, show: 2 }));
    await run(5000);
    expect(display.last()).toBe('- (2) (3) whole');
  });

  it('is all shapes again for another display, without a word', async () => {
    const at = await atHeight(1);
    at.session.disconnect();
    await run(1000);
    const next = pretendDisplay();
    await at.session.connect(next);
    await run(5000);
    expect(next.last()).toBe('1 2 3 whole');
    expect(at.said).toEqual([WORDS.crowded]);
    at.follower.whereAmI();
    expect(at.said.at(-1)).toBe('No shape yet. Height: All shapes. The whole drawing.');
  });

  it('is the same one when a link has come back', async () => {
    const at = await atHeight(1);
    at.display.lose();
    await run(5000);
    expect(at.session.state.status).toBe('ready');
    expect(at.display.last()).toBe('(1) (2) (3) whole');
  });

  it.each([
    ['that has no such layer', { layerWords: [], layers: [1, 1, 1] }, '1 2 3', 'All shapes. 3 shapes.'],
    ['with nothing there', { layerWords: LAYERS, layers: [1, 1, 1] }, '1 2 3', 'All shapes. 3 shapes.'],
    ['with a shape there', { layerWords: LAYERS, layers: [1, 2, 1] }, '- (2) -', 'Layer 2, 1.6 mm up. 1 shape.'],
  ])('in another drawing, %s, is without a word what a hand can feel', async (_, { layerWords, layers }, picture, now) => {
    const at = await atHeight(2, { prepare: onLayers(2, 2, 2) });
    // Between two traces there is no drawing at all.
    Object.assign(at.list, { rows: [], layerWords: [] });
    at.tell('rows', []);
    await run(5000);
    expect(at.display.last()).toBe('- - -');
    const rows = layers.map((layer, place) => ({ key: {}, role: ON, layer, pathData: square(place) }));
    Object.assign(at.list, { rows, layerWords });
    at.tell('rows', []);
    await run(5000);
    expect(at.display.last()).toBe(picture);
    expect(at.said).toEqual([]);
    at.follower.stepShow(0);
    expect(at.said).toEqual([now]);
  });

  it('is all shapes again when the same drawing has no such layer any more', async () => {
    const at = await atHeight(2, { prepare: onLayers(1, 2, 3) });
    at.list.layerWords = [];
    at.tell('rows', []);
    await run(5000);
    expect(at.display.last()).toBe('1 2 3');
    expect(at.said).toEqual([]);
    at.follower.stepShow(1);
    expect(at.said).toEqual(['Solid parts. 3 shapes.']);
  });

  it('stays in the same drawing when the last shape has left it', async () => {
    const at = await atHeight(2, { prepare: onLayers(1, 1, 2) });
    at.list.rows[2].layer = 1;
    expect(at.tell('layer', [2])).toBe('Not at this height. It is on layer 1.');
    await run(5000);
    // Whatever goes down for good is sent twice.
    expect(at.display.sent).toEqual(['0 - - -', '1000 - - - whole']);
    // A row that is removed is no other drawing either.
    at.list.rows.pop();
    at.tell('rows', []);
    at.follower.stepShow(0);
    expect(at.said).toEqual(['Layer 2, 1.6 mm up. Nothing here.']);
  });
});

describe('any key', () => {
  /** A key as the page hears it. */
  function press(key, { type = 'keydown', ...more } = {}) {
    const event = new KeyboardEvent(type, { key, bubbles: true, cancelable: true, ...more });
    const heard = vi.fn();
    window.addEventListener(type, heard, true);
    document.body.dispatchEvent(event);
    window.removeEventListener(type, heard, true);
    // Taken means that nothing else on the page has heard of it.
    return heard.mock.calls.length || !event.defaultPrevented ? 'passed on' : 'taken';
  }
  async function inOverview() {
    const at = await visit();
    at.move('in');
    at.follower.overview();
    await run(1000);
    at.fromNow();
    return at;
  }
  const BACK = 'Back where you were.';

  it.each(['a', 'Escape', 'Enter', ' ', 'ArrowDown', 'PageUp', 'F5', '+'])('ends the overview and does nothing else: %s', async (key) => {
    const at = await inOverview();
    expect(press(key)).toBe('taken');
    expect(at.said).toEqual([BACK]);
    // For as long as it is down, and when it comes up, too.
    expect(press(key, { repeat: true })).toBe('taken');
    expect(press(key, { type: 'keyup' })).toBe('taken');
    expect(at.said).toEqual([BACK]);
    // After that it is a key like any other, one that was pressed in another window too.
    expect(press(key, { repeat: true })).toBe('passed on');
    expect(press(key)).toBe('passed on');
    expect(press(key, { type: 'keyup' })).toBe('passed on');
    expect(at.said).toEqual([BACK]);
  });

  it.each(['Tab', 'Shift', 'Control', 'Alt', 'Meta'])('does not mean %s', async (key) => {
    const at = await inOverview();
    expect(press(key)).toBe('passed on');
    expect(press(key, { repeat: true })).toBe('passed on');
    expect(press(key, { type: 'keyup' })).toBe('passed on');
    expect(at.said).toEqual([]);
    expect(at.follower.endOverview()).toBe(true);
  });

  it('is none that has been down since before, until it is pressed again', async () => {
    const at = await visit();
    at.move('in');
    // Enter on the button that shows the overview.
    expect(press('Enter')).toBe('passed on');
    at.follower.overview();
    at.said.length = 0;
    expect(press('Enter', { repeat: true })).toBe('taken');
    expect(press('Enter', { type: 'keyup' })).toBe('passed on');
    expect(at.said).toEqual([]);
    expect(press('Enter')).toBe('taken');
    expect(at.said).toEqual([BACK]);
  });

  it('is a key like any other without an overview, and after the editor has closed', async () => {
    const at = await visit();
    expect(press('a')).toBe('passed on');
    expect(press('a', { repeat: true })).toBe('passed on');
    const other = await inOverview();
    other.follower.close();
    expect(press('Escape')).toBe('passed on');
    expect(other.said).toEqual([]);
    expect(at.said).toEqual([]);
  });

  it('that came up somewhere else is one like any other when it is pressed again', async () => {
    const at = await inOverview();
    press('a');
    expect(press('a')).toBe('passed on');
    expect(press('a', { repeat: true })).toBe('passed on');
    expect(at.said).toEqual([BACK]);
  });
});

describe('the keys of a display', () => {
  const command = (id) => COMMANDS.find((one) => one.id === id);
  const withoutViews = (pictureState) => () => ({ ...pictureState(), natural: null, view: null });
  const dotsOf = ({ dots }) => [...dots].map((dot) => `dot${dot}`);
  /** Every way to ask for a command: its dots, and the key that a Monarch has for it. */
  const waysTo = ({ dots, monarch }) => [dots && dotsOf({ dots }), monarch && [monarch]].filter(Boolean);

  /** What the editor does of itself, as far as the follower needs it, and all it was asked. */
  function withEditor(list, asked) {
    const heard = (name, act = () => {}) => (...given) => {
      asked.push([name, ...given]);
      return act(...given);
    };
    const goTo = (row) => {
      if (list.rows[row]) list.tell('walk', [row]);
      return !!list.rows[row];
    };
    const steps = { left: -1, right: 1, up: -3, down: 3 };
    list.walkBy = heard('walkBy', (by, from) => goTo(from === null ? 0 : from + by));
    list.walkToward = heard('walkToward', (way, from) => goTo(from === null ? 0 : from + steps[way]));
    list.walkTo = heard('walkTo', goTo);
    list.setRole = heard('setRole', (rows, role) => {
      rows.forEach((row) => (list.rows[row].role = role));
      list.tell('rows', []);
      list.tell('role', rows);
    });
    ['panLeft', 'panRight', 'panUp', 'panDown', 'zoomIn', 'zoomOut', 'fit'].forEach(
      (name) => (list.picture[name] = heard(name))
    );
  }

  /** An editor on a display with keys, some time after a person came to a shape, or to none. */
  async function atKeys({ row = 1, prepare = () => {}, ...more } = {}) {
    const asked = [];
    const undo = vi.fn();
    const at = await visit({
      undo,
      prepare(list) {
        withEditor(list, asked);
        prepare(list);
      },
      ...more,
    });
    if (row !== null) at.come(row);
    await run(A_WHILE);
    at.fromNow();
    const press = (id) => at.display.press(...waysTo(command(id))[0]);
    return { ...at, asked, undo, press };
  }

  it.each([
    ['previous', ['walkBy', -1, 1]],
    ['next', ['walkBy', 1, 1]],
    ['shapeLeft', ['walkToward', 'left', 1]],
    ['shapeRight', ['walkToward', 'right', 1]],
    ['shapeUp', ['walkToward', 'up', 1]],
    ['shapeDown', ['walkToward', 'down', 1]],
    ['left', ['panLeft']],
    ['right', ['panRight']],
    ['up', ['panUp']],
    ['down', ['panDown']],
    ['in', ['zoomIn']],
    ['out', ['zoomOut']],
    ['fit', ['fit']],
    ['toggle', ['setRole', [1], OFF, { announce: true }]],
  ])('%s goes to the editor, from every key that means it', async (id, call) => {
    for (const keys of waysTo(command(id))) {
      const at = await atKeys();
      at.display.press(...keys);
      expect(at.asked).toEqual([call]);
      expect(at.undo).not.toHaveBeenCalled();
    }
  });

  it.each([
    ['higher', ['Solid parts. 3 shapes.']],
    ['lower', ['All shapes. 3 shapes.']],
    ['redraw', ['Pins redrawn.']],
    ['goTo', ['Moved to show Square 2. The whole drawing.']],
    ['overview', ['The whole drawing.']],
    ['where', [`Square 2, ${ON}. Height: All shapes. The whole drawing.`]],
    ['only', ['Only Square 2.']],
    ['undo', []],
    ['nextPart', []],
  ])('%s is done here, from every key that means it', async (id, said) => {
    for (const keys of waysTo(command(id))) {
      const at = await atKeys();
      at.display.press(...keys);
      expect(at.said).toEqual(said);
      expect(at.asked).toEqual([]);
      expect(at.undo).toHaveBeenCalledTimes(id === 'undo' ? 1 : 0);
    }
  });

  it('has something to do for each command, and each is tried here', () => {
    expect(COMMANDS).toHaveLength(14 + 9);
  });

  it('a set runs once, when the last key is up', async () => {
    const at = await atKeys();
    for (const held of [['dot1'], ['dot1', 'dot3'], ['dot1', 'dot3', 'dot6'], ['dot6']]) at.display.hold(...held);
    await run(10_000);
    expect(at.said).toEqual([]);
    at.display.hold();
    expect(at.said).toEqual(['Solid parts. 3 shapes.']);
  });

  it('a key that was down when the display was disconnected is no part of a set on the next one', async () => {
    const at = await atKeys();
    at.display.hold('dot4');
    at.session.disconnect();
    await run(5000);
    await at.session.connect(at.display);
    await run(5000);
    at.display.press('dot5', 'dot6');
    expect(at.asked).toEqual([['zoomIn']]);
  });

  it('knows the heights at once, in an editor that has just opened', async () => {
    const prepare = (list) => (list.layerWords = ['Layer 1, 0.8 mm up', 'Layer 2, 1.6 mm up']);
    const { session, display, list, said, follower } = await visit({ prepare });
    follower.close();
    createFollower({ workspace: list, session, pictures: createPictures(), braille: blankLine, say: (sentence) => said.push(sentence), words: WORDS });
    display.press('dot1', 'dot3', 'dot6');
    expect(said).toEqual(['Layer 1, 0.8 mm up. 3 shapes.']);
  });

  it('sends the present picture whole for Redraw', async () => {
    const at = await atKeys({ alone: true });
    at.press('redraw');
    await run(5000);
    expect(at.display.sent).toEqual(['0 - 2 - whole']);
  });

  describe('a walk', () => {
    it('says so when there is no shape that way', async () => {
      const at = await atKeys({ row: 2 });
      for (const id of ['next', 'shapeRight']) at.press(id);
      expect(at.said).toEqual(['No shape that way.', 'No shape that way.']);
      at.press('previous');
      expect(at.said).toHaveLength(2);
      expect(at.asked.at(-1)).toEqual(['walkBy', -1, 2]);
    });

    it('goes from the shape itself when a row above it has gone, and from none when it has gone itself', async () => {
      const at = await atKeys({ row: 1 });
      at.list.rows.shift();
      at.press('next');
      expect(at.asked).toEqual([['walkBy', 1, 0]]);
      at.list.rows.pop();
      at.press('next');
      expect(at.asked.at(-1)).toEqual(['walkBy', 1, null]);
    });

    it('begins at the first one when the person is on none', async () => {
      const at = await atKeys({ row: null });
      at.press('previous');
      at.press('shapeDown');
      expect(at.asked).toEqual([
        ['walkBy', -1, null],
        ['walkToward', 'down', 0],
      ]);
    });

    it('ends at the last one when they come faster than the pins move', async () => {
      const at = await atKeys({ row: 0, alone: true });
      at.press('next');
      await run(50);
      at.press('next');
      await run(A_WHILE);
      expect(at.display.sent).toEqual(['550 - - 3']);
    });
  });

  describe('a finger that presses the pins', () => {
    /** The middle of the square in a place, which is blank ground inside its outline. */
    const middleOf = (place) => [8 * place + 4, 4];

    it('goes to the shape there, which is named as after any walk and can show by itself', async () => {
      const at = await atKeys({ row: 0 });
      at.display.touch(...middleOf(1));
      expect(at.asked).toEqual([['walkTo', 1]]);
      await run(1000);
      expect([at.said, at.display.sent]).toEqual([[], []]);
      at.press('only');
      expect(at.said).toEqual(['Only Square 2.']);
      await run(1000);
      expect(at.display.sent).toEqual(['1000 - 2 -']);
    });

    it('goes to the shape that the person is on as well, and moves nothing', async () => {
      const at = await atKeys({ row: 1 });
      at.display.touch(...middleOf(1));
      expect(at.asked).toEqual([['walkTo', 1]]);
      await run(1000);
      expect(at.display.sent).toEqual([]);
    });

    it('is told when there is no shape, and nothing moves', async () => {
      const at = await atKeys({ roles: [ON, OFF, ON], row: 0 });
      at.display.touch(...middleOf(1));
      expect(at.said).toEqual(['No shape there.']);
      expect(at.asked).toEqual([]);
      await run(A_WHILE);
      expect(at.display.sent).toEqual([]);
    });

    it('does nothing on the line of braille below the picture', async () => {
      const at = await atKeys({ row: 0 });
      at.display.touch(4, GRID.rows);
      at.display.touch(4, GRID.rows + 3);
      expect([at.said, at.asked]).toEqual([[], []]);
      at.display.touch(4, GRID.rows - 1);
      expect(at.asked).toEqual([['walkTo', 0]]);
    });

    it('goes by what is on the pins, and not by a view that they do not show yet', async () => {
      for (const [ms, row] of [[0, 1], [5000, 0]]) {
        const at = await atKeys({ row: 0 });
        // The left third is to fill the pins, and at first they still have all of it.
        at.list.picture.setView({ x: 0, y: 0, w: 8, h: 8 / 3 });
        await run(ms);
        at.display.touch(...middleOf(1));
        expect(at.asked).toEqual([['walkTo', row]]);
      }
    });

    it('does nothing before the pins show anything', async () => {
      const at = await atKeys({ row: 0 });
      at.session.disconnect();
      await run(5000);
      await at.session.connect(at.display);
      at.display.touch(...middleOf(1));
      expect(at.asked).toEqual([]);
      await run(5000);
      at.display.touch(...middleOf(1));
      expect(at.asked).toEqual([['walkTo', 1]]);
    });

    it('goes to a shape in the overview, and so back from it', async () => {
      const at = await atKeys({ roles: [ON, OFF, ON], row: 0 });
      at.list.picture.setView({ x: 0, y: 0, w: 8, h: 8 / 3 });
      await run(5000);
      at.press('overview');
      expect(at.said.at(-1)).toBe(WORDS.overview);
      await run(5000);
      // Empty ground ends nothing.
      at.display.touch(...middleOf(1));
      expect(at.said.at(-1)).toBe('No shape there.');
      at.display.touch(...middleOf(2));
      expect(at.asked).toEqual([['walkTo', 2]]);
      expect(at.follower.endOverview()).toBe(false);
    });

    it('goes by the height that shows, and to a hole there too', async () => {
      const at = await atKeys({ roles: [ON, CUT, ON], row: 0, prepare: (list) => (list.layerWords = ['Layer 1', 'Layer 2']) });
      at.follower.setShow(1);
      await run(5000);
      at.display.touch(...middleOf(1));
      expect(at.asked).toEqual([['walkTo', 1]]);
      // Nothing is on the second layer.
      at.follower.setShow(2);
      await run(5000);
      at.display.touch(...middleOf(2));
      expect(at.said.at(-1)).toBe('No shape there.');
      expect(at.asked).toHaveLength(1);
      // And the pins do not have the first one again at once.
      at.follower.setShow(1);
      at.display.touch(...middleOf(2));
      expect(at.said.at(-1)).toBe('No shape there.');
      await run(5000);
      at.display.touch(...middleOf(2));
      expect(at.asked.at(-1)).toEqual(['walkTo', 2]);
    });

    it.each([
      ['is Off', { roles: [ON, OFF, ON] }, 'all'],
      ['is on another layer', { prepare: (list) => (list.layerWords = ['Layer 1', 'Layer 2']) }, 2],
    ])('goes to a shape that %s while it shows by itself, and to no other', async (_, how, show) => {
      const at = await atKeys({ row: 1, alone: true, ...how });
      at.follower.setShow(show);
      await run(5000);
      at.said.length = 0;
      at.display.touch(...middleOf(0));
      expect([at.asked, at.said]).toEqual([[], ['No shape there.']]);
      at.display.touch(...middleOf(1));
      expect(at.asked).toEqual([['walkTo', 1]]);
      // It still stands there until the pins have all of them.
      at.press('only');
      at.display.touch(...middleOf(1));
      expect(at.asked).toHaveLength(2);
      await run(5000);
      at.display.touch(...middleOf(1));
      expect(at.asked).toHaveLength(2);
      expect(at.said.at(-1)).toBe('No shape there.');
    });

    it('goes to one that is still up, although it has just been turned Off', async () => {
      const at = await atKeys({ row: 0 });
      at.set([1], OFF);
      at.display.touch(...middleOf(1));
      expect(at.asked).toEqual([['walkTo', 1]]);
    });

    it('knows a shape again whose row has another number by now, and one that is gone', async () => {
      const at = await atKeys({ row: 0 });
      at.list.rows.shift();
      at.display.touch(...middleOf(1));
      expect(at.asked).toEqual([['walkTo', 0]]);
      at.list.rows.pop();
      at.display.touch(...middleOf(2));
      expect([at.asked.length, at.said]).toEqual([1, ['No shape there.']]);
    });

    it('goes to another shape with the same pins once the first one is gone', async () => {
      const prepare = (list) => (list.rows[3].pathData = square(1));
      const at = await atKeys({ roles: [ON, ON, ON, ON], row: 0, prepare });
      at.list.rows.splice(1, 1);
      at.tell('rows', []);
      await run(100);
      expect(at.display.sent).toEqual([]);
      at.display.touch(...middleOf(1));
      expect(at.asked).toEqual([['walkTo', 2]]);
    });

    it('goes by the new place at once when the pins there are the same', async () => {
      const halves = (list) => ['M0 0 h12 v8 h-12 Z', 'M12 0 h12 v8 h-12 Z'].forEach((path, row) => (list.rows[row].pathData = path));
      const at = await atKeys({ roles: [ON, ON], row: null, prepare: halves, name: ({ pins }) => pins.filter((pin) => pin).length });
      // Inside the one and then inside the other, with nothing of their outlines.
      at.list.picture.setView({ x: 3, y: 3, w: 6, h: 2 });
      await run(A_WHILE);
      expect(at.display.last()).toBe('0');
      at.list.picture.setView({ x: 15, y: 3, w: 6, h: 2 });
      await run(200);
      at.display.touch(...middleOf(1));
      expect(at.asked).toEqual([['walkTo', 1]]);
    });

    it('goes by the overview until the pins show the closer view again', async () => {
      const at = await atKeys({ row: 0 });
      at.list.picture.setView({ x: 0, y: 0, w: 8, h: 8 / 3 });
      await run(5000);
      at.press('overview');
      await run(500);
      at.press('overview');
      expect(at.said.at(-1)).toBe(WORDS.returned);
      at.display.touch(...middleOf(2));
      expect(at.asked).toEqual([['walkTo', 2]]);
    });

    it('goes by the wider overview of a drawing that has grown meanwhile', async () => {
      const at = await atKeys({ roles: [ON, ON, ON, ON], row: 0, prepare: (list) => (list.rows[3].pathData = '') });
      at.list.picture.setView({ x: 0, y: 0, w: 8, h: 8 / 3 });
      await run(5000);
      at.press('overview');
      // Undo brings back a shape that lies beside the page.
      at.list.rows[3].pathData = square(3);
      at.tell('rows', []);
      await run(5000);
      const whole = boxAround(at.list.rows.map(({ pathData }) => ringsFromPathData(pathData)));
      const { x, y, pinsPerUnit } = pinWindow(whole, GRID, whole);
      const [left, top] = middleOf(3);
      at.display.touch(Math.floor((left - x) * pinsPerUnit), Math.floor((top - y) * pinsPerUnit));
      expect(at.asked).toEqual([['walkTo', 3]]);
    });

    it('does nothing while the pins still show the picture of another editor', async () => {
      const at = await atKeys({ row: 0 });
      const list = pretendList([OFF, ON, ON]);
      list.walkTo = vi.fn();
      at.follower.close();
      const say = vi.fn();
      const parts = { workspace: list, session: at.session, pictures: createPictures(), braille: blankLine, say, words: WORDS };
      editors.push(createFollower(parts));
      // All pins are sent once more, so the first picture of its own has to wait.
      at.session.redraw();
      await run(500);
      at.display.touch(...middleOf(1));
      expect(list.walkTo).not.toHaveBeenCalled();
      expect(say).not.toHaveBeenCalledWith('No shape there.');
      await run(5000);
      at.display.touch(...middleOf(1));
      expect(list.walkTo).toHaveBeenCalledWith(1);
    });

    it('leaves the keyboard in its row, and a change there goes back to it', async () => {
      const at = await atKeys({ row: 0 });
      at.display.touch(...middleOf(2));
      at.set([0], CUT);
      at.press('only');
      expect(at.said).toEqual(['Only Square 1.']);
    });
  });

  describe('On and Off', () => {
    it.each([
      ['On', ON],
      ['Cut out', CUT],
    ])('turns a shape Off, and back to %s', async (_, role) => {
      const at = await atKeys({ roles: [ON, role, ON] });
      at.press('toggle');
      await run(5000);
      expect(at.display.last()).toBe('1 - 3 whole');
      at.press('toggle');
      expect(at.asked).toEqual([
        ['setRole', [1], OFF, { announce: true }],
        ['setRole', [1], role, { announce: true }],
      ]);
      expect(at.said).toEqual([]);
    });

    it('turns one that was Off before to On', async () => {
      const at = await atKeys({ roles: [ON, OFF, ON] });
      at.press('toggle');
      expect(at.asked).toEqual([['setRole', [1], ON, { announce: true }]]);
    });

    it('goes back to what a shape was last, whoever turned it Off', async () => {
      const at = await atKeys({ roles: [ON, CUT, ON] });
      at.list.setRole([1], OFF);
      at.press('toggle');
      expect(at.list.rows[1].role).toBe(CUT);
      at.list.setRole([1], ON);
      at.list.setRole([1], OFF);
      at.press('toggle');
      expect(at.list.rows[1].role).toBe(ON);
    });

    it('knows what a shape was before a display was connected', async () => {
      const at = await visit({ isConnected: false, roles: [ON, CUT, ON], undo: vi.fn(), prepare: (list) => withEditor(list, []) });
      await run(1000);
      at.come(1);
      at.list.setRole([1], OFF);
      await run(1000);
      await at.session.connect(at.display);
      await run(5000);
      at.display.press('dot4', 'dot5', 'dot6');
      expect(at.list.rows[1].role).toBe(CUT);
    });

    it('knows what a shape was a moment ago, when Undo has just brought it back', async () => {
      const at = await atKeys({ roles: [ON, OFF, ON] });
      at.putBack(1, CUT);
      at.press('toggle');
      at.press('toggle');
      expect(at.list.rows[1].role).toBe(CUT);
    });

    it('keeps what a shape was by the shape and not by its row', async () => {
      const at = await atKeys({ row: 2, roles: [ON, ON, CUT] });
      at.press('toggle');
      at.list.rows.shift();
      at.press('toggle');
      at.come(0);
      at.press('toggle');
      at.press('toggle');
      expect(at.asked.map(([, rows, role]) => [rows, role])).toEqual([
        [[2], OFF],
        [[1], CUT],
        [[0], OFF],
        [[0], ON],
      ]);
    });

    it('turns several Off when any of them is not, and all of them back', async () => {
      const at = await atKeys({ roles: [ON, OFF, ON] });
      at.select(0, 1, 2);
      at.press('toggle');
      at.press('toggle');
      expect(at.asked).toEqual([
        ['setRole', [0, 1, 2], OFF, { announce: true }],
        ['setRole', [0, 1, 2], ON, { announce: true }],
      ]);
    });

    it('gives each of several what it was, and says it in one message', async () => {
      const at = await atKeys({ roles: [ON, CUT, ON] });
      at.select(0, 1, 2);
      at.press('toggle');
      at.said.length = 0;
      at.press('toggle');
      expect(at.asked.slice(1)).toEqual([
        ['setRole', [0, 2], ON, { announce: false }],
        ['setRole', [1], CUT, { announce: false }],
      ]);
      expect(at.list.rows.map(({ role }) => role)).toEqual([ON, CUT, ON]);
      expect(at.said).toEqual(['3 shapes, On or Cut out, as before.']);
    });

    it('leaves out what is not in the picture, and says it when there is no shape', async () => {
      const at = await atKeys();
      at.list.rows[2].isLeftOut = true;
      at.select(1, 2);
      at.press('toggle');
      expect(at.asked).toEqual([['setRole', [1], OFF, { announce: true }]]);
      const other = await atKeys({ row: null });
      other.press('toggle');
      expect(other.asked).toEqual([]);
      expect(other.said).toEqual(['No shape yet. Choose one in Shapes first.']);
    });
  });

  it('are those of the display that is connected now', async () => {
    const at = await atKeys({ row: null, isConnected: false, facts: { ...GRID, frontKeys: true } });
    await at.session.connect(at.display);
    await run(5000);
    at.display.press('dot6');
    expect(at.asked.at(-1)).toEqual(['walkBy', 1, null]);
    at.display.press('dot1');
    expect(at.asked.at(-1)[0]).toBe('setRole');
  });

  it('say once that a shape is not at this height, when the keyboard comes along to it', async () => {
    const at = await atKeys({
      row: 0,
      prepare(list) {
        list.layerWords = ['Layer 1', 'Layer 2'];
        list.rows[0].layer = 2;
        const { walkBy } = list;
        list.walkBy = (by, from) => {
          const isThere = walkBy(by, from);
          list.tell('focus', [from + by]);
          return isThere;
        };
      },
    });
    at.follower.setShow(2);
    await run(5000);
    at.said.length = 0;
    const told = [];
    const { tell } = at.list;
    at.list.tell = (...given) => {
      told.push(tell(...given));
      return told.at(-1);
    };
    at.press('next');
    await run(5000);
    expect(told).toEqual(['Not at this height. It is on layer 1.', null]);
    expect(at.said).toEqual([]);
  });

  describe('while the keyboard is in the row of another shape', () => {
    /** The person's keyboard is in the row of square 1, and the display's keys went to square 2. */
    async function apart(more) {
      const at = await atKeys({ row: 0, alone: true, ...more });
      at.press('next');
      await run(A_WHILE);
      at.fromNow();
      return at;
    }

    it.each([
      ['a change', (at) => at.set([0], OFF), ['0 1 - -', '1000 1 - - whole']],
      ['another layer', (at) => at.set([0], ON, 'layer'), ['0 1 - -']],
      ['a selection', (at) => at.select(0), ['500 1 - -']],
    ])('%s there comes to that shape', async (_, act, pictures) => {
      const at = await apart();
      expect(act(at)).toBeNull();
      await run(8000);
      expect(at.display.sent).toEqual(pictures);
      at.press('next');
      expect(at.asked.at(-1)).toEqual(['walkBy', 1, 0]);
    });

    it('several that are selected there show, and not the one that the display went to', async () => {
      const at = await apart();
      at.select(0, 2);
      await run(4000);
      expect(at.display.sent).toEqual(['500 1 - 3']);
    });

    it('a change of others leaves the person where the display went', async () => {
      const at = await apart();
      at.set([2], OFF);
      at.press('next');
      expect(at.asked.at(-1)).toEqual(['walkBy', 1, 1]);
    });

    it('it is found when a row above it has gone', async () => {
      const at = await atKeys({ row: 1 });
      at.press('next');
      at.list.rows.shift();
      at.set([0], OFF);
      at.press('previous');
      expect(at.asked.at(-1)).toEqual(['walkBy', -1, 0]);
    });

    it('a shape of several stays the person\'s own when a key changes them one role at a time', async () => {
      const at = await apart({ roles: [ON, CUT, ON] });
      at.select(0, 1, 2);
      at.press('toggle');
      at.press('toggle');
      at.press('next');
      expect(at.asked.at(-1)).toEqual(['walkBy', 1, 1]);
    });

    it('says where that shape is when it is out of view', async () => {
      const at = await atKeys({ row: 0 });
      at.press('next');
      at.press('next');
      // A little of the third one is all that shows.
      at.list.picture.setView({ x: 15, y: 2, w: 6, h: 2 });
      await run(5000);
      expect(at.set([0], CUT)).toBe('Out of view, to the left. Go to the shape shows it.');
    });

    it('is still so when the display goes over that row and on', async () => {
      const at = await atKeys({ row: 1 });
      ['previous', 'next', 'next'].forEach(at.press);
      at.set([0], OFF);
      at.press('previous');
      expect(at.asked.at(-1)).toEqual(['walkBy', -1, 2]);
      at.press('next');
      at.set([1], OFF);
      at.press('previous');
      expect(at.asked.at(-1)).toEqual(['walkBy', -1, 1]);
    });

    it('is not so when there was no shape to go to', async () => {
      const at = await atKeys({ row: 2 });
      at.press('next');
      at.tell('walk', [0]);
      at.set([2], OFF);
      at.press('next');
      expect(at.asked.at(-1)).toEqual(['walkBy', 1, 0]);
    });

    it('is over when the keyboard goes to another row', async () => {
      const at = await apart();
      at.come(2);
      at.set([0], OFF);
      at.press('previous');
      expect(at.asked.at(-1)).toEqual(['walkBy', -1, 2]);
    });
  });

  it.each(COMMANDS.map(({ id }) => id).filter((id) => id !== 'nextPart'))('%s only goes back while the overview shows', async (id) => {
    const at = await atKeys();
    at.move('in');
    at.move('in');
    await run(5000);
    const { view } = at.list;
    at.follower.overview();
    await run(5000);
    expect(at.list.view).not.toEqual(view);
    at.said.length = 0;
    at.press(id);
    expect(at.said).toEqual(['Back where you were.']);
    expect(at.list.view).toEqual(view);
    expect(at.asked).toEqual([]);
    expect(at.undo).not.toHaveBeenCalled();
  });

  it('that mean nothing go back from the overview as well, and do nothing otherwise', async () => {
    const at = await atKeys();
    at.move('in');
    at.move('in');
    at.follower.overview();
    await run(5000);
    at.said.length = 0;
    at.display.press('dot8');
    expect(at.said).toEqual(['Back where you were.']);
    at.display.press('dot8');
    at.display.press('dot1', 'dot7');
    await run(5000);
    expect(at.said).toHaveLength(1);
    expect(at.asked).toEqual([]);
  });

  it.each([
    ['without a view', (list) => (list.pictureState = vi.fn(withoutViews(list.pictureState)))],
    ['without a shape', (list) => (list.rows = [])],
  ])('say that the whole drawing is there when a drawing %s cannot move', async (_, prepare) => {
    const at = await atKeys({ row: null, prepare });
    const moves = ['left', 'right', 'up', 'down', 'in', 'out', 'fit'];
    moves.forEach(at.press);
    expect(at.said).toEqual(moves.map(() => WORDS.whole));
    expect(at.asked).toEqual([]);
  });

  it('do nothing in an editor that has closed', async () => {
    const at = await atKeys();
    at.follower.close();
    COMMANDS.forEach(({ id }) => at.press(id));
    expect(at.asked).toEqual([]);
    expect(at.said).toEqual([]);
  });
});

describe('the line of braille', () => {
  const WIDE = { ...GRID, lineCells: 200 };
  const DRAWN = { ...WIDE, lineInPicture: true };
  // Nothing is said of these when a display is connected. More would be a crowd.
  const FEW = [ON, OFF, OFF];
  const keysOf = (id) => {
    const { dots, monarch } = COMMANDS.find((one) => one.id === id);
    return dots ? [...dots].map((dot) => `dot${dot}`) : [monarch];
  };

  /** An editor on a display with a line, some time after a person came to a shape, or to none. */
  async function atLine({ row = 1, ...more } = {}) {
    const at = await visit({ facts: WIDE, braille: readable, ...more });
    if (row !== null) at.come(row);
    await run(A_WHILE);
    at.fromNow();
    return { ...at, line: at.display.line, press: (id) => at.display.press(...keysOf(id)) };
  }

  describe('has the shape that a person comes to', () => {
    it('at once, on a display with a line of its own', async () => {
      const at = await atLine({ row: 0, alone: true });
      at.come(1);
      await run(1000);
      expect(at.display.lined).toEqual([`100 Square 2, ${ON}.`, `500 Square 2, ${ON}.`]);
      expect(at.display.sent).toEqual(['100 1 - -', '500 - 2 -']);
    });

    it('with its first picture, where the line is drawn with the pins', async () => {
      const at = await atLine({ row: 0, alone: true, facts: DRAWN });
      at.come(1);
      await run(1000);
      expect(at.display.lined).toEqual([`500 Square 2, ${ON}.`]);
      expect(at.display.sent).toEqual(['500 - 2 -']);
    });

    it('with what the picture says of it after a walk', async () => {
      const at = await atLine({ row: null, prepare: (list) => (list.view = { x: 0, y: 2, w: 6, h: 2 }) });
      const away = 'Out of view, to the right. Go to the shape shows it.';
      expect(at.tell('walk', [2])).toBe(away);
      await run(200);
      expect(at.line()).toBe(`Square 3, ${ON}. ${away}`);
      expect(at.tell('walk', [0])).toBeNull();
      await run(200);
      expect(at.line()).toBe(`Square 1, ${ON}.`);
      // The keyboard brings the same to the line, and there it is said as well.
      at.come(2);
      await run(200);
      expect(at.said).toEqual([away]);
      expect(at.line()).toBe(`Square 3, ${ON}. ${away}`);
    });

    const inLayers = (list) => {
      list.layerWords = ['Layer 1, 0.8 mm up', 'Layer 2, 1.6 mm up', 'Layer 3, 2.4 mm up'];
      list.rows.forEach((row, i) => (row.layer = i + 1));
    };

    it('with what the section says of it', async () => {
      const at = await atLine({ row: null, roles: [ON, ON, OFF], prepare: inLayers });
      at.follower.setShow(2);
      await run(A_WHILE);
      at.come(0);
      await run(200);
      expect(at.said.at(-1)).toBe('Not at this height. It is on layer 1.');
      expect(at.line()).toBe(`Square 1, ${ON}. Not at this height. It is on layer 1.`);
    });

    it('and what a command brings, if that is faster', async () => {
      const at = await atLine({ row: 0, prepare: inLayers });
      at.come(1);
      at.press('higher');
      await run(200);
      expect(at.said).toEqual(['Layer 1, 0.8 mm up. 3 shapes.']);
      expect(at.line()).toBe(`Square 2, ${ON}. Layer 1, 0.8 mm up. 3 shapes.`);
      // Three of them name the shape themselves.
      for (const id of ['goTo', 'where', 'only']) {
        at.come(0);
        at.press(id);
        await run(1000);
        expect(at.line(), id).toBe(at.said.at(-1));
      }
    });

    it('and where a move went that came with it', async () => {
      const at = await atLine({ row: 0 });
      at.come(1);
      await run(50);
      at.move('in');
      await run(1000);
      expect(at.said).toEqual([expect.stringMatching(/^Zoomed to /)]);
      expect(at.line()).toBe(`Square 2, ${ON}. ${at.said[0]}`);
    });

    it('and is the fifth one after five of them in a hurry, whichever cells come last', async () => {
      const waits = [];
      const slow = {
        async cellsFor(...asked) {
          await new Promise((done) => setTimeout(done, waits.shift() ?? 0));
          return readable.cellsFor(...asked);
        },
      };
      const at = await atLine({ row: null, braille: slow });
      waits.push(900, 700, 500, 300, 100);
      for (const row of [0, 1, 2, 0, 1]) {
        at.come(row);
        await run(150);
      }
      await run(A_WHILE);
      expect(waits).toEqual([]);
      expect(at.line()).toBe(`Square 2, ${ON}.`);
    });
  });

  describe('has every message, whole', () => {
    it.each([
      ['higher', 'Solid parts. 3 shapes.'],
      ['redraw', 'Pins redrawn.'],
      ['goTo', 'Moved to show Square 2. The whole drawing.'],
      ['overview', 'The whole drawing.'],
      ['where', `Square 2, ${ON}. Height: All shapes. The whole drawing.`],
      ['only', 'Only Square 2.'],
      ['next', 'No shape that way.'],
    ])('of %s', async (id, message) => {
      const at = await atLine({ prepare: (list) => (list.walkBy = () => false) });
      at.press(id);
      await run(200);
      expect(at.said).toEqual([message]);
      expect(at.line()).toBe(message);
    });

    it('of no shape at all', async () => {
      const nowhere = await atLine({ row: null });
      for (const id of ['goTo', 'toggle', 'only']) {
        nowhere.press('redraw');
        await run(2000);
        nowhere.press(id);
        await run(2000);
        expect(nowhere.said.at(-1), id).toBe(WORDS.noShape);
        expect(nowhere.line(), id).toBe(WORDS.noShape);
      }
    });

    it('of a move, and the shape is no part of it when the person was there before', async () => {
      const at = await atLine();
      at.move('in');
      await run(1000);
      expect(at.said).toEqual([expect.stringMatching(/^Zoomed to /)]);
      expect(at.line()).toBe(at.said[0]);
    });

    it('of a drawing that cannot be moved', async () => {
      const withoutViews = (list) => {
        const { pictureState } = list;
        list.pictureState = vi.fn(() => ({ ...pictureState(), natural: null, view: null }));
      };
      const at = await atLine({ prepare: withoutViews });
      at.press('left');
      await run(200);
      expect(at.said).toEqual([WORDS.whole]);
      expect(at.line()).toBe(WORDS.whole);
    });

    it('that another part of the section has for it', async () => {
      const at = await atLine();
      at.follower.tell('Dot Pad connected.', null, 'Crowded here.');
      await run(200);
      expect(at.said).toEqual(['Dot Pad connected. Crowded here.']);
      expect(at.line()).toBe('Dot Pad connected. Crowded here.');
    });
  });

  describe('has what the editor says by itself', () => {
    it('of a new role, with what there is to say besides', async () => {
      const prepare = (list) => list.rows.push({ key: {}, role: ON, layer: 1, pathData: square(1) });
      const at = await atLine({ prepare });
      at.list.rows[1].role = OFF;
      expect(at.tell('role', [1], 'Square 2, Off. 3 shapes are On.')).toBe(WORDS.stillRaised);
      await run(200);
      expect(at.line()).toBe(`Square 2, Off. 3 shapes are On. ${WORDS.stillRaised}`);
      expect(at.said).toEqual([]);
    });

    it('or the shape as it is now, when a control has said it already', async () => {
      const at = await atLine();
      for (const role of [OFF, CUT]) {
        at.list.rows[1].role = role;
        at.tell('role', [1], '');
        await run(5000);
        expect(at.line()).toBe(`Square 2, ${role}.`);
      }
      // It is there again after another message, even when it is what it was.
      at.press('redraw');
      await run(5000);
      at.tell('role', [1], '');
      await run(200);
      expect(at.line()).toBe(`Square 2, ${CUT}.`);
    });

    it('of shapes that are selected, where one has its name once', async () => {
      const at = await atLine({ row: 0 });
      const select = async (...rows) => {
        at.list.selected = rows;
        const words = ['Nothing', `Square ${rows[0] + 1}`][rows.length] ?? `${rows.length} of 3 shapes`;
        at.tell('select', rows, `${words} selected.`);
        await run(200);
        return at.line();
      };
      expect(await select(0, 1)).toBe('2 of 3 shapes selected.');
      at.list.selected = [];
      at.come(2);
      expect(await select(2)).toBe('Square 3 selected.');
      expect(await select()).toBe(`Square 3, ${ON}. Nothing selected.`);
      // One that nobody has asked for is no message.
      at.press('redraw');
      at.tell('select', [2], '');
      await run(5000);
      expect(at.line()).toBe('Pins redrawn.');
    });

    it('of Undo, and it stays when that changes the shape', async () => {
      const at = await atLine();
      at.list.rows[1].role = OFF;
      at.tell('rows', []);
      at.follower.onSaid('Undone. Square 2, Off. 2 shapes are On.');
      await run(1000);
      expect(at.line()).toBe('Undone. Square 2, Off. 2 shapes are On.');
      expect(at.said).toEqual([]);
      // Nothing has come of it, and it is told all the same.
      at.follower.onSaid('Nothing to undo.');
      await run(1000);
      expect(at.line()).toBe('Nothing to undo.');
    });
  });

  it('has the name again when the shape has become something else without a word', async () => {
    const at = await atLine();
    at.putBack(1, OFF);
    await run(5000);
    expect(at.line()).toBe(`Square 2, ${OFF}.`);
    // The row itself has gone.
    at.list.rows.splice(1, 1);
    at.tell('rows', []);
    await run(200);
    expect(at.line()).toBe('');
    expect(at.said).toEqual([]);
  });

  it('has the name also when the shape was away at first', async () => {
    const at = await atLine({ row: null, roles: FEW });
    at.come(1);
    const gone = at.list.rows.splice(1, 1);
    at.tell('rows', []);
    await run(5000);
    expect(at.line()).toBe('');
    at.list.rows.splice(1, 0, ...gone);
    at.tell('rows', []);
    await run(200);
    expect(at.line()).toBe(`Square 2, ${OFF}.`);
  });

  /** An editor that shows the overview of a drawing which it was zoomed into. */
  async function inOverview(more) {
    const at = await atLine(more);
    at.move('in');
    at.move('in');
    await run(5000);
    at.press('overview');
    await run(5000);
    return at;
  }

  it('has every message while the overview shows', async () => {
    const at = await inOverview();
    expect(at.line()).toBe(WORDS.overview);
    at.select(0, 1);
    at.tell('select', [0, 1], '2 of 3 shapes selected.');
    await run(200);
    expect(at.line()).toBe('2 of 3 shapes selected.');
  });

  describe('that is short', () => {
    const NARROW = { ...GRID, lineCells: 22 };
    const PARTS = [`Square 2, ${ON}.`, 'Height: All shapes.', 'The whole drawing.'];

    it('goes on to the next part, and after the last one begins again', async () => {
      const at = await atLine({ facts: NARROW });
      at.press('where');
      const read = [];
      for (let k = 0; k < 7; k++) {
        await run(200);
        read.push(at.line());
        at.press('nextPart');
      }
      expect(read).toEqual([...PARTS, ...PARTS, PARTS[0]]);
      expect(at.said).toHaveLength(1);
    });

    it('begins a new message with its first part', async () => {
      const at = await atLine({ facts: NARROW });
      at.press('where');
      at.press('nextPart');
      at.press('nextPart');
      await run(200);
      expect(at.line()).toBe(PARTS[2]);
      at.press('goTo');
      await run(200);
      expect(at.line()).toBe('Moved to show Square');
      at.press('nextPart');
      await run(200);
      expect(at.line()).toBe('2. The whole drawing.');
    });

    it('does not leave the overview to read on, as any other key does', async () => {
      const at = await inOverview({ facts: NARROW });
      at.said.length = 0;
      const read = [at.line()];
      for (let k = 0; k < 6; k++) {
        at.press('nextPart');
        await run(200);
        read.push(at.line());
      }
      expect(read.join(' ')).toContain(WORDS.overview);
      expect(at.said).toEqual([]);
      expect(at.follower.endOverview()).toBe(true);
    });

    it('has no other part before the first message, and none after one that is short', async () => {
      const at = await atLine({ row: null, facts: NARROW, roles: FEW });
      at.press('nextPart');
      await run(A_WHILE);
      expect(at.display.sent).toEqual([]);
      at.press('redraw');
      await run(5000);
      at.fromNow();
      at.press('nextPart');
      await run(A_WHILE);
      expect(at.display.sent).toEqual([]);
    });

    it('forgets its parts with the display that had them', async () => {
      const at = await atLine({ facts: NARROW });
      at.press('where');
      await run(5000);
      at.session.disconnect();
      await run(5000);
      await at.session.connect(at.display);
      await run(5000);
      at.fromNow();
      at.press('nextPart');
      await run(5000);
      expect(at.display.lined.map((one) => one.replace(/^\d+ /, ''))).not.toContain(PARTS[1]);
    });
  });

  it('has nothing from the time before the display', async () => {
    const at = await visit({ facts: WIDE, braille: readable, roles: FEW, isConnected: false });
    at.come(1);
    at.follower.onSaid('Nothing to undo.');
    await run(5000);
    await at.session.connect(at.display);
    at.follower.tell('Pretend connected.');
    await run(5000);
    expect(at.display.line()).toBe('Pretend connected.');
  });

  describe('that cannot be made', () => {
    const failing = { cellsFor: () => Promise.reject(new Error('no engine')) };
    /** One that fails some time after it was asked. */
    const failingLate = {
      async cellsFor() {
        await new Promise((done) => setTimeout(done, 5000));
        throw new Error('no engine');
      },
    };
    const roles = FEW;
    let log;
    beforeEach(() => (log = vi.spyOn(console, 'error').mockImplementation(() => {})));
    afterEach(() => log.mockRestore());

    it('is told once in a visit, stays blank, and is no secret for the log', async () => {
      const at = await atLine({ row: null, roles, braille: failing });
      at.press('redraw');
      await run(2000);
      expect(at.said).toEqual(['Pins redrawn.', `Pins redrawn. ${WORDS.noLine}`]);
      expect(at.line()).toBe('');
      at.press('redraw');
      await run(2000);
      expect(at.said.slice(2)).toEqual(['Pins redrawn.']);
      expect(log).toHaveBeenCalledTimes(2);
    });

    it('is told after a shape that the editor has said itself', async () => {
      const at = await atLine({ row: null, roles, braille: failing });
      at.come(1);
      await run(2000);
      expect(at.said).toEqual([WORDS.noLine]);
    });

    it('is not missed when a newer message has come since', async () => {
      const at = await atLine({ row: null, roles, braille: failingLate });
      at.press('redraw');
      await run(3000);
      at.press('overview');
      await run(4000);
      const both = ['Pins redrawn.', 'The whole drawing.'];
      expect(at.said).toEqual(both);
      await run(5000);
      expect(at.said).toEqual([...both, `The whole drawing. ${WORDS.noLine}`]);
    });

    it('is not missed when the newer message has its line', async () => {
      let isBroken = true;
      const mended = { cellsFor: (...asked) => (isBroken ? failingLate : readable).cellsFor(...asked) };
      const at = await atLine({ row: null, roles, braille: mended });
      at.press('redraw');
      isBroken = false;
      at.press('overview');
      await run(9000);
      expect(at.said).toEqual(['Pins redrawn.', 'The whole drawing.']);
      expect(at.line()).toBe('The whole drawing.');
      // The next one that fails is the first that is missed.
      isBroken = true;
      at.press('redraw');
      await run(9000);
      expect(at.said.slice(2)).toEqual(['Pins redrawn.', `Pins redrawn. ${WORDS.noLine}`]);
    });

    it('is not missed on a display that has gone, and is told of the next one', async () => {
      const at = await atLine({ row: null, roles, braille: failingLate });
      at.session.copyTo({ facts: GRID, draw() {} });
      at.press('redraw');
      await run(1000);
      at.session.disconnect();
      await run(9000);
      expect(at.said).toEqual(['Pins redrawn.']);
      await at.session.connect(at.display);
      await run(1000);
      at.press('redraw');
      await run(9000);
      expect(at.said.slice(1)).toEqual(['Pins redrawn.', `Pins redrawn. ${WORDS.noLine}`]);
    });

    it('has no other part', async () => {
      const at = await atLine({ row: null, roles, braille: failing });
      at.press('redraw');
      await run(2000);
      at.press('nextPart');
      await run(2000);
      expect(at.line()).toBe('');
      expect(at.session.state.status).toBe('ready');
    });

    it('is tried again with the next message', async () => {
      let isBroken = true;
      const mended = { cellsFor: (...asked) => (isBroken ? failing : readable).cellsFor(...asked) };
      const at = await atLine({ row: null, roles, braille: mended });
      at.press('redraw');
      await run(2000);
      isBroken = false;
      at.press('overview');
      await run(2000);
      expect(at.line()).toBe('The whole drawing.');
    });

    it('is not told any more when the editor or the display has gone', async () => {
      const at = await atLine({ row: null, roles, braille: failingLate });
      at.press('redraw');
      at.follower.close();
      await run(9000);
      expect(at.said).toEqual(['Pins redrawn.']);
    });
  });

  it.each([
    ['a display without one', { facts: { ...GRID, lineCells: 0 } }],
    ['the copy on screen alone', { isConnected: false }],
  ])('is not made for %s', async (_, more) => {
    const cellsFor = vi.fn(readable.cellsFor);
    const at = await visit({ braille: { cellsFor }, ...more });
    if (!at.session.state.facts) at.session.copyTo({ facts: GRID, draw() {} });
    at.come(1);
    at.follower.whereAmI();
    await run(5000);
    at.set([1], OFF);
    at.follower.onSaid('Nothing to undo.');
    await run(5000);
    expect(at.said).toHaveLength(1);
    expect(cellsFor).not.toHaveBeenCalled();
  });
});

describe('paths that nobody can measure', () => {
  it.each([
    ['wider than a number can be', 'M-1.7e308 0 h1e308 v5 Z M1.7e308 0 h-1e308 v5 Z'],
    ['past every number', 'M0 0 H1e999 V9 Z'],
    ['unreadable', 'M0 0 L foo'],
    ['empty', ''],
  ])('stop no key and no command, and leave the picture on the screen alone: %s', async (_, pathData) => {
    const at = await onPage({ rows: [{ ...shapeAt(0, 0), pathData }, ...cornered()] });
    const act = () => {
      for (const row of [0, 1]) {
        at.come(row);
        for (const kind of ['in', 'left', 'out', 'fit', 'in']) at.move(kind);
        at.tell('walk', [row]);
        for (const name of ['goToShape', 'goToShape', 'overview', 'whereAmI', 'endOverview', 'news']) at.follower[name]();
        expect(Object.values(at.list.view).every(Number.isFinite)).toBe(true);
      }
    };
    act();
    await run(5000);
    act();
    await run(5000);
    at.set([1, 2, 3, 4], OFF);
    act();
    await run(5000);
    expect(at.said.join(' ')).not.toMatch(/NaN|Infinity|undefined|null/);
  });
});

describe('closing', () => {
  it('leaves nothing on the page that hears its keys', async () => {
    const [add, remove] = ['addEventListener', 'removeEventListener'].map((name) => vi.spyOn(window, name));
    const at = await visit();
    const added = add.mock.calls.filter(([type]) => type.startsWith('key'));
    expect(added.map(([type]) => type)).toEqual(['keydown', 'keyup']);
    at.follower.close();
    expect(remove.mock.calls).toEqual(expect.arrayContaining(added));
    vi.restoreAllMocks();
  });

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

  async function opened(hooks = {}) {
    vi.useRealTimers();
    const container = document.body.appendChild(document.createElement('div'));
    const workspace = createSvgPrepWorkspace(container);
    let follower = null;
    workspace.open(FOUR, analyzeSvg(FOUR), {
      hosted: true,
      onPictureState: (reason, rows) => follower?.onPictureState(reason, rows),
      onPictureMove: (kind) => follower?.onPictureMove(kind),
      ...hooks,
    });
    await workspace.whenReady();
    await workspace.whenCombined();
    vi.useFakeTimers();
    const session = createSession();
    const display = pretendDisplay({ facts: FACTS, name: nameOfFour });
    await session.connect(display);
    const pictures = countedPictures();
    const said = [];
    const undo = vi.fn(() => workspace.undo());
    follower = createFollower({ workspace, session, pictures, braille: blankLine, say: (sentence) => said.push(sentence), words: WORDS, undo });
    await run(5000);
    expect(display.last()).toBe('1 2 3 4 whole');
    const fromNow = () => {
      start = Date.now();
      said.length = 0;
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
    return { workspace, display, session, follower, pictures, said, row, set, fromNow, undo };
  }

  it('Off lowers a shape for good, and Undo brings it back with one new picture', async () => {
    const { workspace, display, pictures, row, set, fromNow } = await opened();
    row(1).focus();
    await run(1000);
    expect(display.sent).toEqual([]);
    set(1, OFF);
    await run(A_WHILE);
    expect(display.last()).toBe('1 - 3 4 whole');
    fromNow();
    workspace.undo();
    await run(A_WHILE);
    expect(display.sent).toEqual(['100 1 2 3 4']);
    expect(pictures.allShapes).toHaveBeenCalledTimes(1);
    workspace.destroy();
  });

  it('a key of the display changes a shape, Undo takes it back, and the keyboard stays where it is', async () => {
    const { workspace, display, row, set, undo } = await opened();
    const roleOf = (i) => workspace.pictureState().shapes[i].role;
    set(1, CUT);
    row(1).focus();
    const { activeElement } = document;
    await run(5000);
    display.press('dot4', 'dot5', 'dot6');
    expect(roleOf(1)).toBe(OFF);
    display.press('dot4', 'dot5', 'dot6');
    expect(roleOf(1)).toBe(CUT);
    display.press('dot1', 'dot3', 'dot5', 'dot6');
    expect(roleOf(1)).toBe(OFF);
    display.press('dot1', 'dot3', 'dot5', 'dot6');
    expect(roleOf(1)).toBe(CUT);
    expect(undo).toHaveBeenCalledTimes(2);
    for (const { dots, monarch } of COMMANDS) {
      display.press(...(dots ? [...dots].map((dot) => `dot${dot}`) : [monarch]));
      await run(1000);
      expect(document.activeElement).toBe(activeElement);
    }
    workspace.destroy();
  });

  it('the list marks the shape that the pins are at, and no other, for as long as there is a display', async () => {
    const { workspace, display, row, set, session, follower } = await opened();
    const marked = () =>
      [...workspace._refs.objects.querySelectorAll('.svg-prep-object--place')].map((one) => Number(one.dataset.index));
    const onPicture = () => workspace._root.querySelectorAll('.svg-prep-overlay-hover .svg-prep-highlight-path').length;
    expect([marked(), onPicture()]).toEqual([[], 0]);
    row(1).focus();
    expect(marked()).toEqual([1]);
    display.press('dot4');
    expect(marked()).toEqual([2]);
    // A mouse that passes by takes nothing away.
    const pane = workspace._refs.resultPane;
    pane.dispatchEvent(new Event('pointerleave'));
    expect([marked(), onPicture() > 0]).toEqual([[2], true]);
    set(2, OFF);
    await run(5000);
    expect(marked()).toEqual([2]);
    session.disconnect();
    await run(5000);
    expect([marked(), onPicture()]).toEqual([[], 0]);
    follower.close();
    workspace.destroy();
  });

  it('a keyboard that comes along to the next shape is no second arrival', async () => {
    const { workspace, display, follower, row, said, fromNow } = await opened({
      onPictureWalk: (to) => to.focus(),
    });
    row(1).focus();
    follower.switchShapes();
    await run(5000);
    fromNow();
    display.press('dot4');
    expect(document.activeElement).toBe(row(2));
    await run(1000);
    expect(display.sent).toEqual(['500 - - 3 -']);
    expect(said).toEqual([]);
    // What the keyboard does now is done to that shape.
    display.press('dot1');
    expect(document.activeElement).toBe(row(1));
    workspace.destroy();
  });

  it('a finger that presses a shape goes to it, and the list says nothing by itself', async () => {
    const { workspace, display, follower, said, row, fromNow } = await opened();
    row(1).focus();
    const { activeElement } = document;
    await run(5000);
    fromNow();
    display.touch(4, 12);
    await run(1000);
    expect([said, document.activeElement]).toEqual([[], activeElement]);
    display.touch(12, 12);
    expect(said).toEqual(['No shape there.']);
    follower.switchShapes();
    await run(1000);
    expect(display.sent).toEqual(['1000 - - - 4']);
    workspace.destroy();
  });

  it('a change in the row that has the keyboard comes back to its shape', async () => {
    const { workspace, display, row, set, fromNow } = await opened();
    row(1).focus();
    display.press('dot4');
    await run(5000);
    fromNow();
    set(1, OFF);
    await run(30_000);
    expect(display.sent.map((sent) => sent.replace(/^\d+ /, ''))).toEqual(['1 - 3 4', '1 - 3 4 whole']);
    workspace.destroy();
  });

  it('a mouse over a row, a Tab inside it and a tool that changes no shape do nothing', async () => {
    const { workspace, display, follower, row, fromNow } = await opened();
    row(1).focus();
    follower.switchShapes();
    await run(1500);
    fromNow();
    row(2).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    row(1).querySelector('input[type="radio"]').focus();
    workspace._refs.rolesToggleBtn.click();
    document.body.appendChild(document.createElement('button')).focus();
    await run(5000);
    expect(display.sent).toEqual([]);
    workspace.destroy();
  });

  it('Tab through the rows shows the last one by itself, once', async () => {
    const { workspace, display, follower, row, fromNow } = await opened();
    row(0).focus();
    follower.switchShapes();
    await run(5000);
    fromNow();
    for (const i of [1, 2, 3]) {
      row(i).focus();
      await run(50);
    }
    await run(5000);
    expect(display.sent).toEqual(['600 - - - 4']);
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

  it('the keys on the picture keep the shape on the screen too, and 0 shows all of it', async () => {
    const { workspace, follower, row, said } = await opened();
    const pane = workspace._refs.resultPane;
    const press = (key, more) => pane.dispatchEvent(new KeyboardEvent('keydown', { key, ...more, bubbles: true, cancelable: true }));
    const view = () => pane.querySelector('svg').getAttribute('viewBox').split(' ').map(Number);
    const page = view();
    row(3).focus();
    for (let i = 0; i < 3; i++) press('+');
    // The fourth square is 1 to 7 across and 9 to 15 down. It fits across, and not down.
    const [x, , w, h] = view();
    expect(w).toBeCloseTo(24 / 1.5 ** 3, 6);
    expect(x).toBeLessThan(1);
    expect(x + w).toBeGreaterThan(7);
    expect(h).toBeLessThan(6);
    await run(5000);
    expect(said).toEqual(['Zoomed to 3.4 times. More to the right, above and below.']);
    // A quarter of the display is 6 pins, and 3.375 pins are one unit.
    press('ArrowRight', { shiftKey: true });
    expect(view()[0]).toBeCloseTo(x + 6 / 3.375, 6);
    await run(5000);
    said.length = 0;
    // The third one is 17 to 23 across. The screen goes there when it is asked to.
    const before = view();
    row(2).focus();
    await run(5000);
    expect(said).toEqual(['Out of view, to the right and above. Go to the shape shows it.']);
    expect(view()).toEqual(before);
    follower.goToShape();
    const [left, , wide] = view();
    expect(left).toBeLessThan(17);
    expect(left + wide).toBeGreaterThan(23);
    press('0');
    expect(view()).toEqual(page);
    workspace.destroy();
  });
});
