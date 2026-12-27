/**
 * The braille dot display section of the drawing editor: what connects a display and
 * steers its pins, what is said of it, and where the keyboard is when a part of the
 * section comes or goes.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// The page: its code, its one session, the displays that its drivers reach, and what its
// braille engine is asked for.
const page = vi.hoisted(() => ({ displays: {}, asked: [], hasBraille: true }));
vi.mock('../../src/js/dot-display/dot-pad.js', () => ({
  createDotPad: ({ usb = false } = {}) => page.displays[usb ? 'dot-pad-usb' : 'dot-pad'],
}));
vi.mock('../../src/js/dot-display/monarch.js', () => ({ createMonarch: () => page.displays.monarch }));
// Each cell has the number of its letter, so that the line can be read again.
vi.mock('../../src/js/braille-translator.js', () => ({
  translateText: async (...asked) => {
    page.asked.push(asked);
    if (!page.hasBraille) throw new Error('It did not load');
    const letters = [...asked[0]];
    const cellOf = (letter) => String.fromCharCode(0x2800 + (letter === ' ' ? 0 : letter.charCodeAt(0)));
    return { braille: letters.map(cellOf).join(''), inputPos: letters.map((_, at) => at) };
  },
}));

const ON = 'foreground';
const OFF = 'ignore';
const FEEL_KEY = 'openscad-forge-dot-display-feel';
const GRID = { cols: 24, rows: 8, lineCells: 0, lineInPicture: false, minFeelMs: 0 };

const INTRO = 'Feel the shapes on a braille dot display. Shapes that are On stand up on the pins.';
const LIST = 'Your browser will show a list of displays. Press Tab, then Down Arrow, to hear them.';
const USB_HELP = 'On a Dot Pad X, use the left port, marked with a braille d. If the list shows two entries, try each.';
const MONARCH_HELP =
  'On the Monarch, open Braille Terminal first. If your screen reader is using the Monarch, set its braille display to none.';
const CAPTION = 'On-screen copy of the pins, for someone looking at the screen.';
const HEIGHT_HELP = 'While a display is connected, Page Up and Page Down on the picture change the height.';
const [PAD, PAD_USB, MONARCH] = ['Connect a Dot Pad', 'Connect a Dot Pad by USB', 'Connect a Monarch'];
const OFFERS = [LIST, PAD, USB_HELP, PAD_USB, MONARCH_HELP, MONARCH];
const SHOW = 'Show the pins on screen';
/** What finds a shape, a place and a height, with a display or with the copy alone. */
const FIND = ['Go to the shape', 'Overview', 'Where am I', HEIGHT_HELP, 'Height'];

// Three squares side by side. The pins are read as the numbers of those that are up.
const square = (place) => `M${8 * place + 1} 1 h6 v6 h-6 Z`;
const read = ({ pins }) =>
  [0, 1, 2].filter((place) => pins[GRID.cols + 8 * place + 1]).map((place) => place + 1).join(' ') ||
  (pins.some((pin) => pin) ? 'something else' : 'nothing');

/** Loads the page anew. Only what a browser keeps of the one before is still there. */
async function loadPage() {
  vi.useRealTimers();
  vi.resetModules();
  const { dotDisplay, DotDisplayError } = await import('../../src/js/dot-display/session.js');
  const { isConnected, mountPanel } = await import('../../src/js/dot-display/panel.js');
  Object.assign(page, { session: dotDisplay(), DotDisplayError, isConnected, mountPanel, asked: [], hasBraille: true });
  page.displays = {
    'dot-pad': pretendDisplay('dot-pad', 'Dot Pad', Infinity),
    'dot-pad-usb': pretendDisplay('dot-pad-usb', 'Dot Pad', Infinity),
    monarch: pretendDisplay('monarch', 'Monarch', 3),
  };
  document.body.innerHTML = '';
  vi.useFakeTimers();
  start = Date.now();
}

/** Lets time pass, and every promise with it. */
const run = (ms) => vi.advanceTimersByTimeAsync(ms);
let start;
const since = () => Date.now() - start;

/** A display whose pins need a second to move, and whose list waits for the person. */
function pretendDisplay(id, name, pulses) {
  const listeners = {};
  let line = [];
  const display = {
    id,
    name,
    pulses,
    facts: GRID,
    isThere: true,
    /** Whether it answers when it is opened again. */
    isNear: true,
    sent: [],
    available: () => display.isThere,
    open: vi.fn(({ again = false } = {}) => {
      const { facts } = display;
      if (!again) return new Promise((choose, refuse) => Object.assign(display, { choose: () => choose(facts), refuse }));
      return display.isNear ? Promise.resolve(facts) : Promise.reject(new Error('It is out of reach'));
    }),
    send: vi.fn(async (frame, { whole }) => {
      if (!display.isNear) throw new Error('It is out of reach');
      display.sent.push(`${since()} ${read(frame)}${whole ? ' whole' : ''}`);
      line = [...frame.line];
      await new Promise((done) => setTimeout(done, 1000));
    }),
    close: vi.fn(async () => {}),
    on: (event, fn) => (listeners[event] = fn),
    /** Presses keys together, and lets go of them. */
    press: (...keys) => {
      listeners.keys(keys);
      listeners.keys([]);
    },
    lose: () => {
      display.isNear = false;
      listeners.lost();
    },
    /** What the pins show now. */
    now: () => display.sent.at(-1)?.split(' ').slice(1).join(' ').replace(' whole', ''),
    /** What the line of braille says now. */
    line: () => String.fromCharCode(...line.map((cell) => cell || 32)),
  };
  return display;
}

/** The shape list as the section needs it, with a square for each role. */
function pretendList(roles) {
  const WHOLE = { x: 0, y: 0, w: 24, h: 8 };
  const list = {
    rows: roles.map((role, place) => ({ key: {}, role, layer: 1, pathData: square(place) })),
    selected: [],
    layerWords: [],
    view: WHOLE,
    getSelectedIndices: () => list.selected,
    markPlace: () => {},
    picture: { setView: (view) => (list.view = view) },
    pictureState: () => ({
      shapes: list.rows.map((row, index) => ({ ...row, index, name: `Square ${index + 1}`, word: row.role })),
      traced: false,
      layerWords: list.layerWords,
      natural: WHOLE,
      view: list.view,
    }),
  };
  return list;
}

/** An editor with the section in it, open unless it is said otherwise. */
function edit({ roles = [ON, ON, ON], isOpen = true, undo } = {}) {
  const host = document.body.appendChild(document.createElement('div'));
  const list = pretendList(roles);
  const said = [];
  const panel = page.mountPanel({ host, workspace: list, say: (sentence) => said.push(sentence), undo });
  if (isOpen) panel.open();
  const isShown = (element) => !element.closest('[hidden]');
  const button = (name) => [...host.querySelectorAll('button')].find((one) => one.textContent === name && isShown(one));
  const menu = (name) => [...host.querySelectorAll('select')].find(({ labels }) => labels[0]?.textContent === name);
  const editor = {
    host,
    list,
    said,
    panel,
    button,
    /** Everything a person can read, in its order. */
    onShow: () => [...host.querySelectorAll('p, button, label, figcaption')].filter(isShown).map((one) => one.textContent),
    feel: menu('Time to feel'),
    height: menu('Height'),
    copy: () => [...host.querySelectorAll('svg')].find(isShown),
    /** Goes to a button and presses it, as a person at the keyboard does. */
    press: (name) => {
      button(name).focus();
      button(name).click();
    },
    come: (row) => panel.onPictureState('focus', [row]),
    select: (...rows) => {
      list.selected = rows;
      panel.onPictureState('select', rows);
    },
    /** Connects a display, some time after which the count of time begins anew. */
    connect: async (name = PAD, display = page.displays['dot-pad']) => {
      editor.press(name);
      display.choose();
      await run(5000);
      start = Date.now();
      display.sent.length = 0;
      said.length = 0;
      return display;
    },
  };
  return editor;
}

/** Where the keyboard is. A browser drops it to the page when its place is hidden. */
const keyboard = () => {
  const { activeElement } = document;
  return activeElement.closest('[hidden]') ? 'nowhere' : activeElement.textContent;
};

beforeEach(async () => {
  localStorage.clear();
  await loadPage();
  // Nothing that is hidden can take the keyboard in a browser.
  const { focus } = HTMLElement.prototype;
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (...options) {
    if (!this.closest('[hidden]')) focus.apply(this, options);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('what a person finds before a display is connected', () => {
  it('is a button for each display, with the help it needs, and the pins on screen', () => {
    const editor = edit();
    expect(editor.onShow()).toEqual([INTRO, ...OFFERS, SHOW]);
    expect(editor.said).toEqual([]);
  });

  it('is help that a screen reader reads with each control, in 25 words or fewer', () => {
    const { button, height } = edit();
    const helpOf = (control) => document.getElementById(control.getAttribute('aria-describedby')).textContent;
    expect([PAD, PAD_USB, MONARCH].map((name) => helpOf(button(name)))).toEqual([LIST, USB_HELP, MONARCH_HELP]);
    expect(helpOf(height)).toBe(HEIGHT_HELP);
    [LIST, USB_HELP, MONARCH_HELP, HEIGHT_HELP].forEach((help) => expect(help.split(' ').length).toBeLessThanOrEqual(25));
  });

  it('has its own help in each of two editors', () => {
    const [one, other] = [edit(), edit()];
    const ids = [one, other].flatMap(({ host }) => [...host.querySelectorAll('[id]')].map(({ id }) => id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(other.host.querySelector(`#${other.button(MONARCH).getAttribute('aria-describedby')}`)).not.toBeNull();
    expect(other.host.contains(other.feel) && other.host.contains(other.height)).toBe(true);
  });

  it('is only what the browser can reach', () => {
    page.displays['dot-pad'].isThere = false;
    page.displays.monarch.isThere = false;
    expect(edit().onShow()).toEqual([INTRO, LIST, USB_HELP, PAD_USB, SHOW]);
  });

  it('is the browsers that can, when this one cannot, and still the pins on screen', async () => {
    Object.values(page.displays).forEach((display) => (display.isThere = false));
    const editor = edit();
    expect(editor.onShow()).toEqual([
      INTRO,
      'This browser cannot connect to a braille dot display. Chrome or Edge on a computer can.',
      SHOW,
    ]);
    editor.press(SHOW);
    await run(1000);
    expect(editor.copy()).toBeDefined();
  });

  it('is made of buttons that send no form', () => {
    const { host } = edit();
    expect([...host.querySelectorAll('button')].every(({ type }) => type === 'button')).toBe(true);
  });
});

describe('connecting', () => {
  it('opens the browser\'s list in the same turn as the press, and says what is going on', () => {
    const editor = edit();
    editor.press(MONARCH);
    expect(page.displays.monarch.open).toHaveBeenCalledTimes(1);
    expect(editor.said).toEqual(['Connecting to the Monarch.']);
  });

  it('takes no second press, and leaves the keyboard where it is', () => {
    const editor = edit();
    editor.press(PAD);
    const offers = [PAD, PAD_USB, MONARCH].map(editor.button);
    expect(offers.map((offer) => offer.getAttribute('aria-disabled'))).toEqual(['true', 'true', 'true']);
    expect(offers.some(({ disabled }) => disabled)).toBe(false);
    expect(keyboard()).toBe(PAD);
    editor.press(PAD);
    editor.press(MONARCH);
    expect(page.displays['dot-pad'].open).toHaveBeenCalledTimes(1);
    expect(page.displays.monarch.open).not.toHaveBeenCalled();
    expect(editor.said).toHaveLength(1);
  });

  it.each([
    ['none', [OFF, OFF, OFF], 'Dot Pad connected. No shape is On, so every pin is down.'],
    ['one', [OFF, ON, OFF], 'Dot Pad connected. 1 shape is up. Lift your hands each time the pins move.'],
    ['several', [ON, OFF, 'hole'], 'Dot Pad connected. 2 shapes are up. Lift your hands each time the pins move.'],
  ])('ends with how many shapes are up: %s', async (_, roles, sentence) => {
    const editor = edit({ roles });
    editor.press(PAD);
    editor.said.length = 0;
    page.displays['dot-pad'].choose();
    await run(10_000);
    expect(editor.said).toEqual([sentence]);
  });

  it('ends with the keyboard on Hold still, and what steers the pins in place of the offers', async () => {
    const editor = edit();
    await editor.connect();
    expect(editor.onShow()).toEqual([
      INTRO,
      'Hold still',
      'Move again',
      'Redraw the pins',
      ...FIND,
      'Time to feel',
      'Disconnect',
      SHOW,
      CAPTION,
    ]);
    expect(keyboard()).toBe('Hold still');
  });

  it('takes a double press for one press, whatever its second half lands on', async () => {
    const editor = edit();
    const click = (name, detail) => editor.button(name).dispatchEvent(new MouseEvent('click', { detail }));
    click(MONARCH, 1);
    page.displays.monarch.choose();
    await run(200);
    click('Disconnect', 2);
    await run(10_000);
    expect(page.session.state.status).toBe('ready');
    click('Disconnect', 1);
    await run(5000);
    click(MONARCH, 2);
    expect(page.session.state.status).toBe('off');
  });

  it('leaves the keyboard alone, if the person has gone on in the meantime', async () => {
    const editor = edit();
    editor.press(PAD);
    editor.button(SHOW).focus();
    page.displays['dot-pad'].choose();
    await run(1000);
    expect(editor.button('Hold still')).toBeDefined();
    expect(keyboard()).toBe(SHOW);
  });

  it('says in one message that the pins hold still, if every raised shape is selected', async () => {
    const editor = edit();
    editor.select(0, 1, 2);
    editor.come(1);
    editor.press(PAD);
    editor.said.length = 0;
    page.displays['dot-pad'].choose();
    await run(10_000);
    expect(editor.said).toEqual([
      'Dot Pad connected. 3 shapes are up. Lift your hands each time the pins move. ' +
        'Every raised shape is selected, so the pins hold still. Crowded here. Zoom in to feel the shapes apart.',
    ]);
  });

  it('says in the same message where the pins are, when the picture is closer already', async () => {
    const editor = edit({ roles: [ON, OFF, ON] });
    editor.list.view = { x: 0, y: 0, w: 16, h: 16 / 3 };
    editor.press(PAD);
    editor.said.length = 0;
    page.displays['dot-pad'].choose();
    await run(10_000);
    expect(editor.said).toEqual([
      'Dot Pad connected. 2 shapes are up. Lift your hands each time the pins move. ' +
        'Zoomed to 1.5 times. More to the right and below.',
    ]);
  });

  it.each([
    [PAD, 'nothing-chosen', 'No display was chosen. Check that it is on, and near or plugged in, then try again.'],
    [PAD, 'no-bluetooth', 'This computer has no Bluetooth that the browser can use. Try Connect a Dot Pad by USB.'],
    [PAD, 'silent', 'The Dot Pad did not answer. Turn it off, wait five seconds, turn it on, and try again.'],
    [PAD, 'no-picture', 'This display has no pins for pictures, so it cannot show shapes.'],
    [
      MONARCH,
      'nothing-chosen',
      'No Monarch was chosen. If it was not in the list, free it from your screen reader, then plug it in again.',
    ],
    [MONARCH, 'busy', 'The Monarch is in use by another program, often a screen reader. Free it, then try again.'],
  ])('says once why it did not go well, on %s: %s', async (name, code, sentence) => {
    const problem = vi.spyOn(console, 'error').mockImplementation(() => {});
    const editor = edit();
    const display = page.displays[name === PAD ? 'dot-pad' : 'monarch'];
    editor.press(name);
    editor.said.length = 0;
    display.refuse(new page.DotDisplayError(code));
    await run(10_000);
    expect(editor.said).toEqual([sentence]);
    expect(problem).not.toHaveBeenCalled();
    // The person can press the same button again.
    expect(keyboard()).toBe(name);
    expect(editor.button(name).hasAttribute('aria-disabled')).toBe(false);
    editor.press(name);
    expect(display.open).toHaveBeenCalledTimes(2);
  });

  it('says why it did not go well even if the editor has closed in the meantime', async () => {
    const editor = edit();
    editor.press(PAD);
    editor.panel.close();
    page.displays['dot-pad'].refuse(new page.DotDisplayError('silent'));
    await run(0);
    expect(editor.said).toHaveLength(2);
    expect(editor.said[1]).toContain('The Dot Pad did not answer.');
  });

  it('leaves every pin down, if the editor has closed in the meantime', async () => {
    const editor = edit();
    editor.press(PAD);
    editor.panel.close();
    page.displays['dot-pad'].choose();
    await run(5000);
    expect(page.displays['dot-pad'].sent).toEqual(['400 nothing whole']);
    expect(editor.said).toEqual(['Connecting to the Dot Pad.']);
  });

  it('ends in the editor that is open by then, also when that is another one', async () => {
    const below = edit();
    below.press(PAD);
    const above = edit({ roles: [ON, OFF, OFF] });
    expect(above.button(PAD).getAttribute('aria-disabled')).toBe('true');
    above.press(MONARCH);
    expect(page.displays.monarch.open).not.toHaveBeenCalled();
    page.displays['dot-pad'].choose();
    await run(5000);
    expect(below.said).toEqual(['Connecting to the Dot Pad.']);
    expect(above.said).toEqual(['Dot Pad connected. 1 shape is up. Lift your hands each time the pins move.']);
    expect(page.displays['dot-pad'].now()).toBe('1');
  });

  it('counts anything else as no answer, and keeps the browser\'s words for whoever looks into it', async () => {
    const problem = vi.spyOn(console, 'error').mockImplementation(() => {});
    const editor = edit();
    const error = new DOMException('Must be handling a user gesture.', 'SecurityError');
    editor.press(PAD);
    editor.said.length = 0;
    page.displays['dot-pad'].refuse(error);
    await run(0);
    expect(editor.said).toEqual(['The Dot Pad did not answer. Turn it off, wait five seconds, turn it on, and try again.']);
    expect(problem.mock.calls).toEqual([['[DotDisplay] The display did not connect:', error]]);
  });
});

describe('while a display is connected', () => {
  it('Hold still stops the pins, and says that it is pressed until it is pressed again', async () => {
    const editor = edit();
    const pad = await editor.connect();
    const hold = editor.button('Hold still');
    expect(hold.getAttribute('aria-pressed')).toBe('false');
    editor.come(1);
    await run(20_000);
    editor.press('Hold still');
    expect(hold.getAttribute('aria-pressed')).toBe('true');
    await run(5000);
    pad.sent.length = 0;
    await run(60_000);
    expect(pad.sent).toEqual([]);
    editor.press('Hold still');
    expect(hold.getAttribute('aria-pressed')).toBe('false');
    await run(20_000);
    expect(pad.sent.length).toBeGreaterThan(4);
    expect(editor.said).toEqual([]);
  });

  it('Move again moves a shape that has come to rest, and says so', async () => {
    const editor = edit();
    const monarch = await editor.connect(MONARCH, page.displays.monarch);
    editor.come(1);
    await run(60_000);
    monarch.sent.length = 0;
    editor.press('Move again');
    await run(60_000);
    expect(monarch.sent.map((sent) => sent.replace(/^\d+ /, ''))).toEqual(['1 3', '1 2 3', '1 3', '1 2 3', '1 3', '1 2 3', '1 2 3']);
    expect(editor.said).toEqual(['Moving again.']);
  });

  it('Move again raises a shape that has just been turned Off, and says it when there is none to move', async () => {
    const editor = edit({ roles: [ON, OFF, ON] });
    const pad = await editor.connect();
    editor.press('Move again');
    expect(editor.said).toEqual(['No shape yet. Choose one in Shapes first.']);
    editor.come(1);
    editor.panel.onPictureState('role', [1]);
    await run(5000);
    pad.sent.length = 0;
    editor.press('Move again');
    await run(60_000);
    expect(pad.sent.map((sent) => sent.replace(/^\d+ /, ''))).toEqual(['1 2 3', '1 3', '1 2 3', '1 3', '1 2 3', '1 3']);
    expect(editor.said.at(-1)).toBe('Moving again.');
  });

  it('a key of the display is heard, and Undo is the editor\'s own', async () => {
    const undo = vi.fn();
    const editor = edit({ undo });
    const pad = await editor.connect();
    pad.press('dot1', 'dot3', 'dot5', 'dot6');
    expect(undo).toHaveBeenCalledTimes(1);
    pad.press('dot1', 'dot2', 'dot3', 'dot5');
    expect(editor.said).toEqual(['Pins redrawn.']);
  });

  it('has a list of the front keys for a display that has them, and for no other', async () => {
    const keys = (editor) => editor.host.querySelector('.dot-display-keys');
    const other = edit();
    await other.connect();
    expect(keys(other).hidden).toBe(true);
    await loadPage();
    page.displays['dot-pad'].facts = { ...GRID, frontKeys: true };
    const editor = edit();
    expect(keys(editor).hidden).toBe(true);
    const pad = await editor.connect();
    expect(keys(editor).hidden).toBe(false);
    expect(keys(editor).querySelector('summary').textContent).toBe('Keys of the Dot Pad');
    const listed = [...keys(editor).querySelectorAll('li')].map(({ textContent }) => textContent);
    expect(listed.slice(0, 8)).toEqual([
      'Left panning key: previous shape',
      'Right panning key: next shape',
      'F1: zoom out',
      'F4: zoom in',
      'F2: turn the shape Off, or back',
      'F3: overview',
      'Left panning key and F1: move left',
      'F4 and right panning key: move right',
    ]);
    expect(listed).toContain('F1, F2 and F4: hold still, or move again');
    expect(listed).toHaveLength(19);
    expect(listed.join()).not.toContain('undefined');
    // They are what the keys do.
    pad.press('dot4');
    expect(editor.said.at(-1)).toBe('The whole drawing.');
  });

  it('shows the copy of the pins on screen by itself, until a person closes it', async () => {
    const editor = edit();
    expect(editor.onShow()).not.toContain(CAPTION);
    await editor.connect();
    expect(editor.onShow()).toContain(CAPTION);
    expect(editor.copy()).toBeDefined();
    expect(editor.button(SHOW).getAttribute('aria-pressed')).toBe('true');
    editor.press(SHOW);
    expect(editor.onShow()).not.toContain(CAPTION);
    editor.press('Disconnect');
    await run(5000);
    await editor.connect();
    expect(editor.onShow()).not.toContain(CAPTION);
  });

  it('Redraw the pins sends every pin once more, and says so', async () => {
    const editor = edit();
    const pad = await editor.connect();
    editor.press('Redraw the pins');
    await run(5000);
    expect(pad.sent).toEqual(['0 1 2 3 whole']);
    expect(editor.said).toEqual(['Pins redrawn.']);
  });

  /** How long the pins stand still between two pictures of a pulse, in ms. */
  const timeToFeel = async (editor, pad) => {
    editor.come(1);
    await run(20_000);
    const [one, next] = pad.sent.slice(-2).map((sent) => parseInt(sent, 10));
    pad.sent.length = 0;
    return next - one - 1000;
  };

  it('Time to feel offers four paces, and begins with one second', async () => {
    const editor = edit();
    const pad = await editor.connect();
    expect([...editor.feel.options].map(({ textContent }) => textContent)).toEqual([
      '0.5 seconds',
      '1 second',
      '2 seconds',
      '3 seconds',
    ]);
    expect(editor.feel.value).toBe('1000');
    expect(await timeToFeel(editor, pad)).toBe(1000);
  });

  const choose = (editor, value) => {
    editor.feel.value = value;
    editor.feel.dispatchEvent(new Event('change', { bubbles: true }));
  };

  it('Time to feel is what a person chose, now and in every editor after this one', async () => {
    const editor = edit();
    const pad = await editor.connect();
    choose(editor, '3000');
    expect(await timeToFeel(editor, pad)).toBe(3000);
    expect(localStorage.getItem(FEEL_KEY)).toBe('3000');
    await loadPage();
    const later = edit();
    expect(later.feel.value).toBe('3000');
    expect(await timeToFeel(later, await later.connect())).toBe(3000);
  });

  it.each(['', '0', '2500', '-3000', 'NaN', '{"a":1}'])('Time to feel begins anew if "%s" was kept', async (value) => {
    localStorage.setItem(FEEL_KEY, value);
    const editor = edit();
    expect(editor.feel.value).toBe('1000');
    expect(await timeToFeel(editor, await editor.connect())).toBe(1000);
  });

  it('Time to feel follows the editor on top when the one below comes back', async () => {
    const below = edit();
    const above = edit();
    choose(above, '2000');
    above.panel.close();
    expect(below.feel.value).toBe('2000');
  });
});

describe('when a display goes', () => {
  it('says that the link was lost, and that it is back, and takes nothing away', async () => {
    const editor = edit();
    const pad = await editor.connect();
    const before = editor.onShow();
    pad.lose();
    await run(300);
    expect(editor.said).toEqual(['The Dot Pad stopped answering. Trying again.']);
    expect(editor.onShow()).toEqual(before);
    pad.isNear = true;
    await run(5000);
    expect(editor.said).toEqual(['The Dot Pad stopped answering. Trying again.', 'Dot Pad connected again.']);
    expect(keyboard()).toBe('Hold still');
  });

  it('says that it is gone for good, with the keyboard on the button that connects it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const editor = edit();
    const pad = await editor.connect(PAD_USB, page.displays['dot-pad-usb']);
    pad.lose();
    await run(5000);
    expect(editor.said).toEqual([
      'The Dot Pad stopped answering. Trying again.',
      'The Dot Pad is no longer connected. Choose Connect to try again.',
    ]);
    expect(editor.onShow()).toEqual([INTRO, ...OFFERS, SHOW]);
    expect(keyboard()).toBe(PAD_USB);
  });

  it('Disconnect puts the pins down, says so then, and leaves the keyboard on the button that connects it', async () => {
    const editor = edit();
    const monarch = await editor.connect(MONARCH, page.displays.monarch);
    editor.press('Disconnect');
    await run(900);
    expect(editor.said).toEqual([]);
    await run(200);
    expect(monarch.sent).toEqual(['0 nothing whole']);
    expect(monarch.close).toHaveBeenCalledTimes(1);
    expect(editor.said).toEqual(['Monarch disconnected. All pins are down.']);
    expect(editor.onShow()).toEqual([INTRO, ...OFFERS, SHOW]);
    expect(keyboard()).toBe(MONARCH);
  });

  it('Disconnect does not say that the pins are down, if the link was lost before', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const editor = edit();
    const pad = await editor.connect();
    pad.lose();
    editor.press('Disconnect');
    await run(5000);
    expect(editor.said.at(-1)).toBe('The Dot Pad is no longer connected. Choose Connect to try again.');
    expect(editor.said.filter((sentence) => sentence.includes('down'))).toEqual([]);
  });

  it('Disconnect is done all the same when the display does not close well', async () => {
    const problem = vi.spyOn(console, 'error').mockImplementation(() => {});
    const editor = edit();
    const pad = await editor.connect();
    const error = new Error('The port is stuck');
    pad.close.mockRejectedValue(error);
    editor.press('Disconnect');
    await run(5000);
    expect(editor.said).toEqual(['Dot Pad disconnected. All pins are down.']);
    expect(problem.mock.calls).toEqual([['[DotDisplay] The display did not close well:', error]]);
  });
});

describe('the pins on screen', () => {
  const STEER = ['Hold still', 'Move again', ...FIND, 'Time to feel'];

  it('can be shown without a display, and steered, and taken away again', async () => {
    const editor = edit();
    expect(editor.button(SHOW).getAttribute('aria-pressed')).toBe('false');
    editor.press(SHOW);
    await run(1000);
    expect(editor.button(SHOW).getAttribute('aria-pressed')).toBe('true');
    expect(editor.onShow()).toEqual([INTRO, ...OFFERS, ...STEER, SHOW, CAPTION]);
    expect(editor.copy().getAttribute('aria-hidden')).toBe('true');
    expect(editor.copy().getAttribute('viewBox')).toBe('0 0 60 40');
    expect(editor.host.querySelector('figcaption').closest('[aria-hidden]')).toBeNull();
    editor.press(SHOW);
    expect(editor.button(SHOW).getAttribute('aria-pressed')).toBe('false');
    expect(editor.onShow()).toEqual([INTRO, ...OFFERS, SHOW]);
    expect(editor.host.querySelector('svg')).toBeNull();
    expect(page.session.state.facts).toBeNull();
    expect([keyboard(), editor.said]).toEqual([SHOW, []]);
  });

  it('are those of the display that is connected', async () => {
    const editor = edit();
    await editor.connect();
    expect(editor.copy().getAttribute('viewBox')).toBe('0 0 24 8');
    expect(editor.onShow()).toContain(CAPTION);
    editor.press(SHOW);
    expect(editor.onShow()).not.toContain(CAPTION);
    expect(editor.button('Disconnect')).toBeDefined();
  });

  it('go with the display when they came with it', async () => {
    const editor = edit();
    await editor.connect();
    editor.press('Disconnect');
    await run(5000);
    expect(editor.onShow()).toEqual([INTRO, ...OFFERS, SHOW]);
    expect(editor.host.querySelector('svg')).toBeNull();
    await editor.connect();
    expect(editor.onShow()).toContain(CAPTION);
  });

  it('go on after Disconnect when a person asked for them, and the keyboard stays on what steers them', async () => {
    const editor = edit();
    editor.press(SHOW);
    const pad = await editor.connect();
    editor.press('Disconnect');
    editor.button('Move again').focus();
    await run(5000);
    expect(pad.close).toHaveBeenCalled();
    expect(editor.onShow()).toEqual([INTRO, ...OFFERS, ...STEER, SHOW, CAPTION]);
    expect(keyboard()).toBe('Move again');
    expect(editor.copy().getAttribute('viewBox')).toBe('0 0 60 40');
  });

  it('stay when the editor is built anew, and are not drawn for one that is closed', async () => {
    const editor = edit();
    editor.press(SHOW);
    editor.panel.close();
    expect(page.session.state.facts).toBeNull();
    editor.panel.destroy();
    const next = edit();
    await run(1000);
    expect(next.button(SHOW).getAttribute('aria-pressed')).toBe('true');
    expect(next.host.querySelectorAll('svg')).toHaveLength(1);
    expect(next.copy()).toBeDefined();
  });
});

describe('the height', () => {
  const LAYERS = ['Layer 1, 0.8 mm up', 'Layer 2, 1.6 mm up', 'Layer 3, 2.4 mm up'];
  const choices = ({ height }) => [...height.options].map(({ textContent }) => textContent);
  const chosen = ({ height }) => height.selectedOptions[0].textContent;
  const choose = ({ height }, name) => {
    height.value = [...height.options].find(({ textContent }) => textContent === name).value;
    height.dispatchEvent(new Event('change'));
  };
  /** Squares on the layers of a charm, with a display connected. */
  async function charm(...layers) {
    const editor = edit();
    editor.list.layerWords = LAYERS;
    editor.list.rows.forEach((row, i) => (row.layer = layers[i]));
    return { ...editor, pad: await editor.connect() };
  }

  it('can be chosen by the names that the list has, and is said and shown', async () => {
    const editor = await charm(1, 2, 3);
    expect(choices(editor)).toEqual(['All shapes', ...LAYERS]);
    expect(chosen(editor)).toBe('All shapes');
    choose(editor, LAYERS[1]);
    expect(editor.said).toEqual(['Layer 2, 1.6 mm up. 2 shapes.']);
    await run(1000);
    expect(editor.pad.now()).toBe('2 3');
    choose(editor, 'All shapes');
    expect(editor.said.at(-1)).toBe('All shapes. 3 shapes.');
    await run(1000);
    expect(editor.pad.now()).toBe('1 2 3');
  });

  it('is all shapes or the solid parts, without layers', async () => {
    const editor = edit({ roles: [ON, 'hole', ON] });
    editor.press(SHOW);
    await run(1000);
    expect(choices(editor)).toEqual(['All shapes', 'Solid parts']);
    choose(editor, 'Solid parts');
    expect(editor.said).toEqual(['Solid parts. 2 shapes.']);
  });

  it('can go back to all shapes when the last shape has gone', async () => {
    const editor = await charm(1, 2, 3);
    choose(editor, LAYERS[1]);
    editor.list.rows = [];
    choose(editor, 'All shapes');
    expect(editor.said.at(-1)).toBe('All shapes. Nothing here.');
    expect(chosen(editor)).toBe('All shapes');
  });

  it('follows the keys on the picture, and leaves its choices alone', async () => {
    const editor = await charm(1, 2, 3);
    const before = [...editor.height.options];
    expect(editor.panel.onPictureMove('higher')).toBe(editor.list.view);
    expect(chosen(editor)).toBe(LAYERS[0]);
    editor.panel.onPictureMove('higher');
    expect(chosen(editor)).toBe(LAYERS[1]);
    editor.panel.onPictureMove('lower');
    expect(chosen(editor)).toBe(LAYERS[0]);
    // The very same ones, or a browser would close a menu that is open.
    expect([...editor.height.options].every((option, i) => option === before[i])).toBe(true);
    expect(editor.said).toHaveLength(3);
    // The model may put its layers somewhere else at any time.
    editor.list.layerWords = LAYERS.map((name) => name.replace('up', 'in'));
    editor.come(0);
    expect(choices(editor)[1]).toBe('Layer 1, 0.8 mm in');
    expect(chosen(editor)).toBe('Layer 1, 0.8 mm in');
  });

  it('is all shapes for a display that is connected', async () => {
    const editor = await charm(1, 2, 3);
    choose(editor, LAYERS[2]);
    editor.press('Disconnect');
    await run(5000);
    editor.press(PAD);
    editor.pad.choose();
    await run(5000);
    expect(chosen(editor)).toBe('All shapes');
    expect(editor.pad.now()).toBe('1 2 3');
  });

  it('is still there when an editor over this one has closed, and not for another drawing', async () => {
    const editor = await charm(1, 2, 3);
    choose(editor, LAYERS[1]);
    await run(1000);
    const above = edit();
    await run(5000);
    expect(chosen(above)).toBe('All shapes');
    expect(editor.pad.now()).toBe('1 2 3');
    above.panel.close();
    await run(5000);
    expect(chosen(editor)).toBe(LAYERS[1]);
    expect(editor.pad.now()).toBe('2 3');
    editor.panel.close();
    editor.panel.open();
    await run(5000);
    expect(chosen(editor)).toBe('All shapes');
    expect(editor.pad.now()).toBe('1 2 3');
    // Coming forward again is no news, and three outlines are a crowd here.
    expect(editor.said).toEqual(['Layer 2, 1.6 mm up. 2 shapes.', 'Crowded here. Zoom in to feel the shapes apart.']);
  });
});

describe('the buttons that find a shape and a place', () => {
  it('go to the shape, show the whole drawing and back again, and say where it is', async () => {
    const editor = edit();
    await editor.connect();
    editor.press('Go to the shape');
    // The third one is small enough for a display that shows a third of the drawing.
    editor.list.rows[2].pathData = 'M20 3 h1 v1 h-1 Z';
    editor.come(2);
    editor.list.view = { x: 0, y: 0, w: 8, h: 8 / 3 };
    await run(1000);
    for (const name of ['Go to the shape', 'Overview', 'Overview', 'Where am I']) editor.press(name);
    const beyond = 'More to the left, above and below.';
    expect(editor.said).toEqual([
      'No shape yet. Choose one in Shapes first.',
      'Moved to show Square 3.',
      `Moved to show Square 3. ${beyond}`,
      'Overview. The dashed box is where you were. Press any key, or Overview again, to go back.',
      'Back where you were.',
      `Square 3, ${ON}. Height: All shapes. Zoomed to 3 times. ${beyond}`,
    ]);
  });
});

describe('the line of braille on a display', () => {
  const CONNECTED = 'Dot Pad connected. 1 shape is up. Lift your hands each time the pins move.';

  /** An editor on a display that has room for every sentence. With one shape there is no crowd. */
  async function onLine() {
    const display = page.displays['dot-pad'];
    display.facts = { ...GRID, lineCells: 200 };
    const editor = edit({ roles: [ON, OFF, OFF] });
    editor.press(PAD);
    display.choose();
    await run(5000);
    return { ...editor, display };
  }

  it('has what is said of the display and by the section\'s buttons, in the same words', async () => {
    const { said, press, display } = await onLine();
    const both = () => [said.at(-1), display.line()];
    expect(both()).toEqual([CONNECTED, CONNECTED]);
    for (const [name, sentence] of [
      ['Redraw the pins', 'Pins redrawn.'],
      ['Where am I', 'No shape yet. Height: All shapes. The whole drawing.'],
      ['Overview', 'The whole drawing.'],
    ]) {
      press(name);
      await run(5000);
      expect(both()).toEqual([sentence, sentence]);
    }
    display.lose();
    display.isNear = true;
    await run(5000);
    expect(said.at(-2)).toBe('The Dot Pad stopped answering. Trying again.');
    expect(both()).toEqual(['Dot Pad connected again.', 'Dot Pad connected again.']);
  });

  it('has the shape that a person is on, and what the editor says by itself', async () => {
    const { list, panel, come, said, display } = await onLine();
    come(0);
    await run(5000);
    expect(display.line()).toBe(`Square 1, ${ON}.`);
    list.rows[0].role = OFF;
    panel.onPictureState('role', [0], 'Square 1 set to Off.');
    await run(5000);
    expect(display.line()).toBe('Square 1 set to Off.');
    panel.onSaid('Undone: Square 1 set to Off.');
    await run(5000);
    expect(display.line()).toBe('Undone: Square 1 set to Off.');
    expect(said).toEqual(['Connecting to the Dot Pad.', CONNECTED]);
    // With the editor closed there is nobody to tell.
    panel.close();
    expect(() => panel.onSaid('Nothing to undo.')).not.toThrow();
  });

  it('goes on to its next part with a key of the display', async () => {
    const display = page.displays['dot-pad'];
    display.facts = { ...GRID, lineCells: 20 };
    const editor = edit();
    await editor.connect();
    expect(display.line()).toBe('Dot Pad connected. 3');
    display.press('dot2', 'dot3', 'dot4', 'dot5');
    await run(1000);
    expect(display.line()).toBe('shapes are up. Lift');
    expect(editor.said).toEqual([]);
  });

  it('is English braille without contractions, with its capitals', async () => {
    await onLine();
    expect(page.asked.at(-1)).toEqual([CONNECTED, 'en-ueb-g1.ctb', { preserveCaps: true }]);
  });

  it('has its braille on the way when a person connects, and not before', async () => {
    const editor = edit();
    editor.press(SHOW);
    editor.come(1);
    editor.press('Where am I');
    await run(5000);
    expect(page.asked).toEqual([]);
    editor.press(PAD);
    expect(page.asked).toEqual([['', 'en-ueb-g1.ctb', { preserveCaps: true }]]);
  });

  it('asks for no words on a display without one', async () => {
    const editor = edit();
    await editor.connect();
    editor.come(1);
    editor.press('Where am I');
    await run(5000);
    expect(editor.said.at(-1)).toMatch(/^Square 2, /);
    expect(page.asked.filter(([text]) => text)).toEqual([]);
  });

  it('is told once when its braille does not load, and the pins do not wait for it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    page.hasBraille = false;
    const { said, display } = await onLine();
    expect(said).toEqual([
      'Connecting to the Dot Pad.',
      CONNECTED,
      `${CONNECTED} The braille line could not be made. The shapes still show.`,
    ]);
    expect(display.now()).toBe('1');
    expect(display.line()).toBe('');
    expect(log.mock.calls.map(([text]) => text)).toEqual([
      '[DotDisplay] The braille did not load yet:',
      '[DotDisplay] The braille line could not be made:',
    ]);
  });
});

describe('an editor that opens and closes', () => {
  it('has the pins only while it is open', async () => {
    const editor = edit({ roles: [ON, OFF, ON], isOpen: false });
    expect(editor.onShow()).toEqual([INTRO, ...OFFERS, SHOW]);
    page.session.connect(page.displays['dot-pad']);
    page.displays['dot-pad'].choose();
    await run(5000);
    expect(page.displays['dot-pad'].sent).toEqual([]);
    expect(editor.panel.onPictureState('walk', [1])).toBeNull();
    expect(editor.panel.onPictureMove('in')).toBeNull();
    expect(() => editor.panel.onSaid('Nothing to undo.')).not.toThrow();
    editor.panel.open();
    await run(5000);
    expect(page.displays['dot-pad'].now()).toBe('1 3');
    expect(editor.said).toEqual([]);
    expect(editor.onShow()).toContain('Disconnect');
    expect(editor.panel.onPictureMove('in').w).toBeCloseTo(16, 6);
    editor.panel.close();
    expect(editor.panel.onPictureMove('in')).toBeNull();
  });

  it('puts the pins down when it closes, with the display still connected, and shows its shapes when it opens again', async () => {
    const editor = edit({ roles: [ON, OFF, ON] });
    const pad = await editor.connect();
    editor.panel.close();
    await run(5000);
    expect(pad.sent).toEqual(['400 nothing whole']);
    expect(page.isConnected()).toBe(true);
    start = Date.now();
    pad.sent.length = 0;
    editor.panel.open();
    await run(5000);
    expect(pad.sent).toEqual(['100 1 3']);
    expect(editor.said).toEqual([]);
  });

  it('does not begin anew when it opens on another drawing without having closed', async () => {
    const editor = edit();
    const pad = await editor.connect();
    editor.come(1);
    await run(400);
    editor.panel.open();
    await run(4000);
    expect(pad.sent).toEqual(['500 1 3', '2500 1 2 3']);
  });

  it('can close twice', async () => {
    const editor = edit();
    const other = edit();
    const pad = await other.connect();
    editor.panel.close();
    editor.panel.close();
    await run(5000);
    expect(pad.sent).toEqual([]);
    other.come(1);
    await run(1000);
    expect(pad.now()).toBe('1 3');
    // And the other one can still close.
    other.panel.close();
    await run(5000);
    expect(pad.now()).toBe('nothing');
  });

  it('is told nothing of what happened to the display while it was closed', async () => {
    const editor = edit();
    await editor.connect();
    editor.press(SHOW);
    editor.panel.close();
    await run(5000);
    page.session.disconnect();
    await run(5000);
    editor.panel.open();
    await run(5000);
    expect(editor.said).toEqual([]);
    expect(editor.onShow()).toContain(PAD);
  });

  it('is gone when it is destroyed, and hears nothing more', async () => {
    const editor = edit();
    const pad = await editor.connect();
    editor.panel.destroy();
    await run(5000);
    expect(pad.now()).toBe('nothing');
    expect(editor.host.childElementCount).toBe(0);
    pad.lose();
    await run(100);
    expect(page.session.state.status).toBe('lost');
    expect(editor.said).toEqual([]);
  });

  it('is followed by one that finds the display connected, says nothing, and shows its shapes', async () => {
    const before = edit();
    const pad = await before.connect(PAD_USB, page.displays['dot-pad-usb']);
    before.panel.destroy();
    await run(5000);
    const editor = edit({ roles: [OFF, ON, ON] });
    expect(editor.onShow()).toContain('Disconnect');
    await run(5000);
    expect([pad.now(), editor.said]).toEqual(['2 3', []]);
    // It knows the button too, although it was not pressed here.
    editor.press('Disconnect');
    await run(5000);
    expect(keyboard()).toBe(PAD_USB);
  });

  it('gives back what there is to say of a change, for the editor to say it', async () => {
    const editor = edit();
    await editor.connect();
    editor.list.selected = [0, 1, 2];
    expect(editor.panel.onPictureState('walk', [1])).toBe('Every raised shape is selected, so the pins hold still.');
    editor.list.selected = [];
    // The second square lies on the first.
    editor.list.rows[1].pathData = editor.list.rows[0].pathData;
    editor.list.rows[0].role = OFF;
    expect(editor.panel.onPictureState('role', [0])).toBe('Another shape is still raised here.');
    expect(editor.said).toEqual([]);
  });

  it('knows whether the page has a display, or is about to have one', async () => {
    expect(page.isConnected()).toBe(false);
    const editor = edit();
    editor.press(PAD);
    expect(page.isConnected()).toBe(true);
    page.displays['dot-pad'].choose();
    await run(1000);
    expect(page.isConnected()).toBe(true);
    page.displays['dot-pad'].lose();
    expect(page.isConnected()).toBe(true);
    page.displays['dot-pad'].isNear = true;
    await run(5000);
    editor.press('Disconnect');
    await run(5000);
    expect(page.isConnected()).toBe(false);
  });
});

describe('two editors on one page', () => {
  /** One with the first two squares, and one over it with the last two. */
  const both = async () => {
    const below = edit({ roles: [ON, ON, OFF] });
    const pad = await below.connect();
    const above = edit({ roles: [OFF, ON, ON] });
    await run(5000);
    return { below, above, pad };
  };

  it('the one opened last has the pins, and what is done in the one below does not reach them', async () => {
    const { below, pad } = await both();
    // They went from one drawing to the other, without going down in between.
    expect(pad.sent).toEqual(['100 2 3']);
    below.come(0);
    expect(below.panel.onPictureState('role', [0])).toBeNull();
    await run(5000);
    expect(pad.sent).toHaveLength(1);
  });

  it('closing the one below changes nothing for the one above', async () => {
    const { below, above, pad } = await both();
    above.come(1);
    await run(5000);
    below.panel.close();
    // The shape that was moving goes on.
    pad.sent.length = 0;
    await run(12_000);
    expect(pad.sent.length).toBeGreaterThan(2);
    above.come(2);
    await run(1000);
    expect(pad.now()).toBe('2');
  });

  it('closing the one above gives the pins back to the one below', async () => {
    const { below, above, pad } = await both();
    start = Date.now();
    pad.sent.length = 0;
    above.panel.close();
    await run(5000);
    expect(pad.sent).toEqual(['100 1 2']);
    expect(below.said).toEqual([]);
    below.come(1);
    await run(1000);
    expect(pad.now()).toBe('1');
  });

  it('only the one with the pins speaks of the display', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { below, above, pad } = await both();
    pad.lose();
    await run(5000);
    expect(above.said).toHaveLength(2);
    expect(below.said).toEqual([]);
    // The one below learns of it when it is on top again, and has the right buttons then.
    above.panel.close();
    expect(below.onShow()).toEqual([INTRO, ...OFFERS, SHOW]);
    expect(below.said).toEqual([]);
  });

  it('the copy on screen goes with the pins', async () => {
    const { below, above } = await both();
    expect([below.copy(), above.copy()].map(Boolean)).toEqual([false, true]);
    above.panel.close();
    expect(below.copy()).toBeDefined();
    expect(below.button(SHOW).getAttribute('aria-pressed')).toBe('true');
    expect(above.host.querySelector('svg')).toBeNull();
  });
});
