/**
 * The page's one connection to a braille dot display, against a display that
 * writes down what it was sent and when. Pins are slow and a hand waits for each
 * picture, so what counts is the order, and that no picture is sent for nothing.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DotDisplayError, createSession, dotDisplay } from '../../src/js/dot-display/session.js';
import { createOnScreen } from '../../src/js/dot-display/on-screen.js';

const GRID = { cols: 4, rows: 2, lineCells: 3, lineInPicture: false };

/** Some pictures, by the names that the tests give them. */
const PINS = {
  blank: [0, 0, 0, 0, 0, 0, 0, 0],
  rest: [1, 1, 0, 0, 0, 0, 1, 1],
  other: [0, 0, 0, 0, 0, 0, 1, 1],
  mark: [1, 1, 1, 0, 0, 0, 1, 1],
  mark2: [1, 1, 0, 0, 0, 1, 1, 1],
};
const picture = (name) => ({ pins: Uint8Array.from(PINS[name]) });
const nameOf = ({ pins }) => Object.keys(PINS).find((name) => PINS[name].join() === pins.join());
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
  vi.restoreAllMocks();
});
/** Counts the time from now on. */
const fromNow = (display) => {
  start = Date.now();
  display.sent.length = 0;
  display.lined.length = 0;
};

/** A display whose pins need `takes` ms to move. A line of its own is there in 100 ms. */
function pretendDisplay({ takes = 1000, lineInPicture = false } = {}) {
  const hears = {};
  const sent = [];
  const lined = [];
  let before = null;
  return {
    name: 'Pretend',
    hears,
    /** Each picture as "ms name", with "whole" when every pin was asked for. */
    sent,
    /** The same with the cells of its line: "ms name 123". */
    lined,
    last: () => sent.at(-1)?.split(' ')[1],
    open: vi.fn(async () => ({ ...GRID, lineInPicture })),
    send: vi.fn(async (frame, { whole }) => {
      const now = `${Date.now() - start} ${nameOf(frame)}`;
      sent.push(whole ? `${now} whole` : now);
      lined.push(`${now} ${[...frame.line].join('')}`.trim());
      const isLineAlone = !whole && !lineInPicture && before === nameOf(frame);
      before = nameOf(frame);
      await new Promise((done) => setTimeout(done, isLineAlone ? 100 : takes));
    }),
    close: vi.fn(async () => {}),
    on: (event, fn) => (hears[event] = fn),
  };
}
/** A send that ends without an answer, after `ms` or at once. */
const fails = (ms) => async () => {
  if (ms) await new Promise((done) => setTimeout(done, ms));
  throw new Error('no answer');
};

/** A session with a display, an editor that draws, and the picture that is there. */
async function connected({ present = 'rest', ...options } = {}) {
  const session = createSession();
  const display = pretendDisplay(options);
  await session.connect(display);
  const editor = session.attach();
  if (present) {
    editor.show(picture(present));
    await run(5000);
    fromNow(display);
  }
  return { session, display, editor };
}
/** Each new status from now on, with its reason. */
const statesOf = (session) => {
  const states = [];
  let known = session.state.status;
  session.subscribe(({ status, reason }) => {
    if (status !== known) states.push(reason ? `${status}, ${reason}` : status);
    known = status;
  });
  return states;
};

describe('connecting a display', () => {
  it('opens it in the same turn as the press, and is ready with its facts', async () => {
    const session = createSession();
    const display = pretendDisplay();
    const states = statesOf(session);
    const opened = session.connect(display);
    // The browser shows its list only just after a press.
    expect(display.open).toHaveBeenCalledTimes(1);
    expect(session.state).toMatchObject({ status: 'connecting', name: 'Pretend' });
    expect(await opened).toEqual(GRID);
    expect(session.state).toEqual({ status: 'ready', name: 'Pretend', facts: GRID, reason: null });
    expect(states).toEqual(['connecting', 'ready']);
  });

  it.each(['nothing-chosen', 'busy', 'no-picture', 'silent'])('is off again after "%s", and passes it on', async (code) => {
    const session = createSession();
    const display = pretendDisplay();
    const error = new DotDisplayError(code, { cause: 'the browser' });
    display.open.mockRejectedValue(error);
    await expect(session.connect(display)).rejects.toBe(error);
    expect(error).toBeInstanceOf(Error);
    expect([error.name, error.code, error.cause]).toEqual(['DotDisplayError', code, 'the browser']);
    expect(session.state).toMatchObject({ status: 'off', facts: null, reason: null });
  });

  it('lets the editor that draws hear its keys and the finger, and no other', async () => {
    const session = createSession();
    const display = pretendDisplay();
    await session.connect(display);
    let heard = [];
    const press = () => {
      heard = [];
      display.hears.keys(['dot1', 'space']);
      display.hears.touch({ x: 3, y: 1 });
      display.hears.touch(null);
      return heard;
    };
    const listening = (name) => ({ onKeys: (names) => heard.push([name, names]), onTouch: (pin) => heard.push([name, pin]) });
    const allBy = (name) => [[name, ['dot1', 'space']], [name, { x: 3, y: 1 }], [name, null]];
    expect(press()).toEqual([]);
    const first = session.attach(listening('first'));
    expect(press()).toEqual(allBy('first'));
    const second = session.attach(listening('second'));
    expect(press()).toEqual(allBy('second'));
    first.detach();
    expect(press()).toEqual(allBy('second'));
    second.detach();
    expect(press()).toEqual([]);
    // An editor does not have to listen.
    session.attach();
    expect(press()).toEqual([]);
  });

  it('tells an editor which pins are there, and not what still waits', async () => {
    const session = createSession();
    await session.connect(pretendDisplay());
    const editor = session.attach();
    const [first, next] = [picture('rest'), picture('mark')];
    expect(editor.there()).toBe(null);
    editor.show(first);
    await run(5000);
    expect(editor.there()).toBe(first.pins);
    editor.show(next);
    expect(editor.there()).toBe(first.pins);
    await run(5000);
    expect(editor.there()).toBe(next.pins);
    // They stay for the next editor, and not for another display.
    expect(session.attach().there()).toBe(next.pins);
    await session.connect(pretendDisplay());
    expect(session.attach().there()).toBe(null);
  });

  it('is one and the same for the whole page', () => {
    expect(dotDisplay()).toBe(dotDisplay());
  });
});

describe('which picture goes next', () => {
  it('sends only the newest of ten that were asked for at once', async () => {
    const { display, editor } = await connected({ present: null });
    for (let k = 0; k < 9; k++) editor.show(picture(k % 2 ? 'other' : 'mark'));
    editor.show(picture('rest'));
    await run(A_WHILE);
    expect(display.sent).toEqual(['0 rest whole']);
  });

  it('sends nothing while pins move, and then only the newest', async () => {
    const { display, editor } = await connected({ present: 'blank' });
    editor.show(picture('mark'));
    for (let k = 0; k < 9; k++) {
      await run(100);
      editor.show(picture(k % 2 ? 'mark2' : 'other'));
    }
    editor.show(picture('rest'));
    await run(A_WHILE);
    expect(display.sent).toEqual(['0 mark', '1000 rest']);
  });

  it('does not send what stands there already', async () => {
    const { display, editor } = await connected();
    editor.show(picture('rest'));
    await run(A_WHILE);
    expect(display.sent).toEqual([]);
  });

  it('can wait until nothing new has come for 400 ms', async () => {
    const { display, editor } = await connected();
    for (const name of ['mark', 'other', 'mark2']) {
      editor.show(picture(name), { wait: true });
      await run(300);
    }
    await run(A_WHILE);
    expect(display.sent).toEqual(['1000 mark2']);
  });

  it('sends a picture again whole when that is asked for, but not over a newer one', async () => {
    const { display, editor } = await connected();
    editor.show(picture('other'), { twice: true });
    await run(A_WHILE);
    expect(display.sent).toEqual(['0 other', '1000 other whole']);

    fromNow(display);
    editor.show(picture('other'), { twice: true });
    await run(A_WHILE);
    expect(display.sent).toEqual(['0 other whole']);

    fromNow(display);
    editor.show(picture('rest'), { twice: true });
    await run(500);
    editor.show(picture('mark'));
    await run(A_WHILE);
    expect(display.sent).toEqual(['0 rest', '1000 mark']);
  });

  it('does not send a picture again that is wanted no more, while the next one waits for quiet', async () => {
    const { session, display, editor } = await connected();
    editor.show(picture('other'), { twice: true });
    await run(900);
    editor.show(picture('rest'), { wait: true });
    await run(A_WHILE);
    expect(display.sent).toEqual(['0 other', '1300 rest']);

    fromNow(display);
    editor.show(picture('other'), { twice: true });
    await run(900);
    session.attach();
    await run(A_WHILE);
    expect(display.sent).toEqual(['0 other']);
  });

  it('draws for the editor that attached last, and for no other', async () => {
    const { session, display, editor } = await connected();
    editor.show(picture('other'), { wait: true });
    await run(300);
    const second = session.attach();
    await run(A_WHILE);
    expect(display.sent).toEqual([]);

    second.show(picture('mark'));
    await run(2000);
    fromNow(display);
    editor.show(picture('other'));
    editor.detach();
    await run(A_WHILE);
    expect(display.sent).toEqual([]);

    second.detach();
    second.show(picture('rest'));
    await run(A_WHILE);
    expect(display.sent).toEqual([`${A_WHILE + 400} blank whole`]);
    expect([...display.send.mock.lastCall[0].line]).toEqual([]);
    expect(session.state).toMatchObject({ status: 'ready', facts: GRID });
  });

  it('leaves the pins standing while an editor is built anew', async () => {
    const { session, display, editor } = await connected();
    editor.detach();
    await run(399);
    const next = session.attach();
    await run(1000);
    next.show(picture('rest'));
    await run(1000);
    expect(display.sent).toEqual([]);
    next.show(picture('mark'));
    await run(A_WHILE);
    expect(display.sent).toEqual(['2399 mark']);
  });

  it('sends the present picture whole when pins stand wrong', async () => {
    const { session, display, editor } = await connected();
    session.redraw();
    await run(500);
    expect(display.sent).toEqual(['0 rest whole']);
    // One that is on its way goes again when it is there, and only once more.
    session.redraw();
    await run(5000);
    expect(display.sent).toEqual(['0 rest whole', '1000 rest whole']);
    fromNow(display);
    editor.show(picture('mark'), { twice: true });
    await run(100);
    session.redraw();
    await run(5000);
    expect(display.sent).toEqual(['0 mark', '1000 mark whole']);

    // One that waits goes in its place.
    fromNow(display);
    editor.show(picture('rest'));
    await run(100);
    editor.show(picture('other'));
    session.redraw();
    await run(A_WHILE);
    expect(display.sent).toEqual(['0 rest', '1000 other whole']);

    // One that was to go twice still does.
    fromNow(display);
    editor.show(picture('rest'));
    await run(100);
    editor.show(picture('other'), { twice: true });
    session.redraw();
    await run(A_WHILE);
    expect(display.sent).toEqual(['0 rest', '1000 other whole', '2000 other whole']);
  });

  it('has nothing to send again before the first picture', async () => {
    const { session, display } = await connected({ present: null });
    session.redraw();
    await run(A_WHILE);
    expect(display.send).not.toHaveBeenCalled();
  });
});

describe('the line of braille', () => {
  const cells = (...list) => Promise.resolve(list);
  const late = (ms, ...list) => new Promise((give) => setTimeout(() => give(list), ms));

  it('is sent by itself when it is new, and stays under every picture', async () => {
    const { display, editor } = await connected();
    editor.write(cells(1, 2, 3));
    for (const name of ['other', 'mark']) {
      await run(1000);
      editor.show(picture(name));
    }
    await run(A_WHILE);
    expect(display.lined).toEqual(['0 rest 123', '1000 other 123', '2000 mark 123']);
    expect(display.sent).toEqual(['0 rest', '1000 other', '2000 mark']);
    // The same cells again are no news.
    editor.write(cells(1, 2, 3));
    await run(A_WHILE);
    expect(display.sent).toHaveLength(3);
    editor.write(cells(1, 2, 7));
    await run(A_WHILE);
    expect(display.lined.at(-1)).toBe(`${2 * A_WHILE + 2000} mark 127`);
  });

  it('goes with the next picture where it is drawn with the pins, because each one moves them all', async () => {
    const { display, editor } = await connected({ lineInPicture: true });
    editor.show(picture('other'));
    editor.write(cells(1));
    await run(500);
    // It is new while pins move. When they have stopped, a picture waits for quiet.
    editor.write(cells(2));
    await run(300);
    editor.show(picture('mark'), { wait: true });
    await run(A_WHILE);
    expect(display.lined).toEqual(['0 other 1', '1200 mark 2']);
    // With no picture to come, the one that is there goes once more.
    editor.write(cells(3));
    await run(A_WHILE);
    expect(display.lined.slice(2)).toEqual([`${A_WHILE + 800} mark 3`]);
    expect(display.sent.at(-1)).toBe(`${A_WHILE + 800} mark`);
  });

  it('goes with a picture that waits for quiet, too', async () => {
    const { display, editor } = await connected({ lineInPicture: true });
    editor.show(picture('mark'), { wait: true });
    editor.write(cells(1));
    await run(A_WHILE);
    expect(display.lined).toEqual(['400 mark 1']);
  });

  it.each([true, false])('goes with the picture of the same moment, which waits for it 150 ms at most (drawn with the pins: %s)', async (lineInPicture) => {
    const { display, editor } = await connected({ lineInPicture });
    editor.show(picture('mark'));
    editor.write(late(100, 5));
    await run(A_WHILE);
    expect(display.lined).toEqual(['100 mark 5']);

    fromNow(display);
    editor.show(picture('other'));
    editor.write(late(400, 6));
    await run(A_WHILE);
    expect(display.lined).toEqual(['150 other 5', '1150 other 6']);
  });

  it('holds back only the first picture after it, however long its cells take', async () => {
    const { display, editor } = await connected({ lineInPicture: true });
    editor.write(new Promise(() => {}));
    editor.show(picture('mark'));
    await run(2000);
    editor.show(picture('other'));
    await run(A_WHILE);
    expect(display.sent).toEqual(['150 mark', '2000 other']);
  });

  it('is the newest one, however late the cells of an older one come', async () => {
    const { display, editor } = await connected();
    editor.write(late(300, 1));
    await run(100);
    editor.write(late(50, 2));
    await run(A_WHILE);
    expect(display.lined).toEqual(['150 rest 2']);
  });

  it('does not take the place of the second time that a picture is sent', async () => {
    const { display, editor } = await connected();
    editor.show(picture('other'), { twice: true });
    await run(500);
    editor.write(cells(7));
    await run(A_WHILE);
    expect(display.sent).toEqual(['0 other', '1000 other whole']);
    expect(display.lined).toEqual(['0 other', '1000 other 7']);
  });

  it('does not bring back the second time of a picture that is wanted no more', async () => {
    const { display, editor } = await connected();
    editor.show(picture('other'), { twice: true });
    await run(950);
    // The first time is over at 1000, and the second one waits for these cells.
    editor.write(late(140, 7));
    await run(100);
    editor.show(picture('rest'), { wait: true });
    await run(A_WHILE);
    expect(display.sent).toEqual(['0 other', '1090 other', '1450 rest']);
    expect(display.lined).toEqual(['0 other', '1090 other 7', '1450 rest 7']);
  });

  it('does not hold up the last picture of all, which may have no time left', async () => {
    const { session, display, editor } = await connected();
    editor.write(late(5000, 5));
    session.disconnect();
    await run(A_WHILE);
    expect(display.sent).toEqual(['0 blank whole']);
    expect(display.lined).toEqual(['0 blank']);
  });

  it('is nothing to a display that has taken the place of another while its pins moved', async () => {
    const { session, display, editor } = await connected();
    editor.show(picture('mark'));
    await run(500);
    const next = pretendDisplay();
    await session.connect(next);
    await run(5000);
    expect(display.sent).toEqual(['0 mark']);
    expect(next.sent).toEqual([]);
    editor.write(cells(4));
    editor.show(picture('rest'));
    await run(5000);
    expect(next.lined).toEqual(['5500 rest 4']);
    expect(next.sent).toEqual(['5500 rest whole']);
  });

  it('goes along when every pin is sent again', async () => {
    const { session, display, editor } = await connected();
    editor.write(cells(1));
    await run(1000);
    session.redraw();
    await run(4000);
    expect(display.lined).toEqual(['0 rest 1', '1000 rest 1']);
    expect(display.sent.at(-1)).toBe('1000 rest whole');
    // The next line goes by itself again.
    editor.write(cells(2));
    await run(A_WHILE);
    expect(display.lined.at(-1)).toBe('5000 rest 2');
    expect(display.sent.at(-1)).toBe('5000 rest');
  });

  it.each([true, false])('is blank when the pins go down for good, and stays so (drawn with the pins: %s)', async (lineInPicture) => {
    const { session, display, editor } = await connected({ lineInPicture });
    editor.write(cells(1, 2, 3));
    await run(5000);
    fromNow(display);
    editor.detach();
    await run(A_WHILE);
    expect(display.lined).toEqual(['400 blank']);

    const next = session.attach();
    next.show(picture('rest'));
    next.write(cells(4));
    await run(5000);
    fromNow(display);
    session.disconnect();
    // Cells that come only now come too late.
    next.write(late(200, 5));
    await run(A_WHILE);
    expect(display.lined).toEqual(['0 blank']);
    expect(session.state.status).toBe('off');
  });

  it('is of the editor that draws, and the next one begins with a blank line', async () => {
    const { session, display, editor } = await connected();
    editor.write(cells(1));
    await run(1000);
    editor.write(late(500, 2));
    fromNow(display);
    const next = session.attach();
    next.show(picture('rest'));
    await run(1000);
    editor.write(cells(3));
    await run(A_WHILE);
    expect(display.lined).toEqual(['0 rest']);
  });

  it('comes back with the picture when a link was lost, and is blank on another display', async () => {
    const { session, display, editor } = await connected();
    editor.write(cells(1));
    await run(1000);
    fromNow(display);
    display.hears.lost();
    await run(A_WHILE);
    expect(display.sent).toEqual(['400 rest whole']);
    expect(display.lined).toEqual(['400 rest 1']);

    await Promise.all([session.disconnect(), run(5000)]);
    const other = pretendDisplay();
    await session.connect(other);
    editor.show(picture('rest'));
    await run(A_WHILE);
    expect(other.lined.map((one) => one.split(' ').slice(1))).toEqual([['rest']]);
  });

  describe('while a picture waits for it', () => {
    async function waiting() {
      const all = await connected({ lineInPicture: true });
      all.editor.show(picture('mark'));
      all.editor.write(late(100, 5));
      await run(50);
      return all;
    }

    it('a newer picture can take its place', async () => {
      const { display, editor } = await waiting();
      editor.show(picture('other'));
      await run(A_WHILE);
      expect(display.lined).toEqual(['100 other 5']);
    });

    it('it can be wanted no more', async () => {
      const { session, display } = await waiting();
      session.attach();
      await run(A_WHILE);
      expect(display.lined).toEqual([]);
    });

    it('the link can be lost', async () => {
      const { display } = await waiting();
      display.hears.lost();
      await run(A_WHILE);
      expect(display.lined).toEqual(['500 mark 5']);
      expect(display.sent).toEqual(['500 mark whole']);
    });

    it('the pins can be asked down', async () => {
      const { session, display } = await waiting();
      session.disconnect();
      await run(A_WHILE);
      expect(display.sent).toEqual(['100 blank whole']);
      expect(session.state.status).toBe('off');
    });
  });
});

describe('a display that does not answer', () => {
  it('is tried once more, and nobody has to know', async () => {
    const { session, display, editor } = await connected();
    const states = statesOf(session);
    display.send.mockImplementationOnce(fails(5000));
    editor.show(picture('mark'));
    await run(1000);
    editor.show(picture('other'));
    await run(A_WHILE);
    // It fails only at its own time limit. The one that waited goes after it.
    expect(display.sent).toEqual(['5000 mark', '6000 other']);
    expect(states).toEqual([]);
  });

  it('is opened again, and gets the present picture whole', async () => {
    const { session, display, editor } = await connected();
    const states = statesOf(session);
    display.send.mockImplementationOnce(fails()).mockImplementationOnce(fails());
    display.open.mockRejectedValueOnce(new Error('not yet'));
    editor.show(picture('mark'));
    await run(A_WHILE);
    // Two tries, each after 400 ms.
    expect(display.sent).toEqual(['800 mark whole']);
    expect(display.open.mock.calls).toEqual([[], [{ again: true }], [{ again: true }]]);
    expect(states).toEqual(['lost', 'ready']);
  });

  it('gets what was asked for while it was lost, whole, even if it was there before', async () => {
    const { session, display, editor } = await connected();
    display.hears.lost();
    expect(session.state.status).toBe('lost');
    editor.show(picture('other'));
    await run(100);
    editor.show(picture('mark'));
    await run(A_WHILE);
    expect(display.sent).toEqual(['400 mark whole']);

    // Its pins may be anywhere now, whatever it was sent before.
    fromNow(display);
    session.subscribe(({ status }) => status === 'ready' && editor.show(picture('mark')));
    display.hears.lost();
    await run(A_WHILE);
    expect(display.sent).toEqual(['400 mark whole']);
  });

  it('is given up after three tries, and the reason is known', async () => {
    const { session, display } = await connected();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const states = statesOf(session);
    const reason = new Error('out of reach');
    display.open.mockRejectedValue(reason);
    display.hears.lost();
    await run(1199);
    expect(display.open).toHaveBeenCalledTimes(3);
    expect(display.close).not.toHaveBeenCalled();
    await run(A_WHILE);
    expect(display.open).toHaveBeenCalledTimes(4);
    expect(display.close).toHaveBeenCalledTimes(1);
    expect(display.sent).toEqual([]);
    expect(states).toEqual(['lost', 'off, gave-up']);
    expect(session.state).toMatchObject({ facts: null, name: 'Pretend' });
    expect(logged.mock.calls).toEqual([['[DotDisplay] The display did not come back:', reason]]);

    // Connected again it is as good as new, even if it is lost again at once.
    display.open.mockResolvedValue(GRID);
    await session.connect(display);
    expect(session.state).toMatchObject({ status: 'ready', reason: null });
    display.hears.lost();
    await run(A_WHILE);
    expect(session.state.status).toBe('ready');
  });

  it('is given up when it opens but takes no picture, and has three tries after one that it took', async () => {
    const { session, display, editor } = await connected();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    display.open.mockRejectedValueOnce(new Error('not yet')).mockRejectedValueOnce(new Error('not yet'));
    display.hears.lost();
    await run(5000);
    expect(session.state.status).toBe('ready');
    expect(display.open).toHaveBeenCalledTimes(4);

    display.send.mockImplementation(fails());
    editor.show(picture('mark'));
    await run(A_WHILE);
    expect(display.open).toHaveBeenCalledTimes(7);
    expect(session.state).toMatchObject({ status: 'off', reason: 'gave-up' });
  });
});

describe('disconnecting', () => {
  it('lowers every pin when the present ones have stopped, and closes after that', async () => {
    const { session, display, editor } = await connected();
    const states = statesOf(session);
    display.close.mockImplementation(async () => display.sent.push(`${Date.now() - start} closed`));
    editor.show(picture('mark'));
    await run(300);
    let isOff = false;
    session.disconnect().then(() => (isOff = true));
    await run(200);
    // An editor that is built anew, and the same press again, change nothing.
    const next = session.attach();
    next.show(picture('rest'));
    await run(1000);
    session.disconnect();
    await run(499);
    expect(isOff).toBe(false);
    await run(A_WHILE);
    expect(isOff).toBe(true);
    expect(display.sent).toEqual(['0 mark', '1000 blank whole', '2000 closed']);
    expect([...display.send.mock.lastCall[0].line]).toEqual([]);
    expect(states).toEqual(['off']);
    expect(session.state).toMatchObject({ facts: null, reason: null });
  });

  it('is done at once with no display', async () => {
    const session = createSession();
    await session.disconnect();
    expect(session.state.status).toBe('off');
  });

  it('does not say that the pins are down when the link is lost, before it or on the way', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const before = await connected();
    before.display.open.mockRejectedValue(new Error('out of reach'));
    before.display.hears.lost();
    await run(100);
    let states = statesOf(before.session);
    before.session.disconnect();
    await run(A_WHILE);
    expect(before.display.open).toHaveBeenCalledTimes(2);
    expect(before.display.close).toHaveBeenCalledTimes(1);
    expect(states).toEqual(['off, gave-up']);

    const onTheWay = await connected();
    states = statesOf(onTheWay.session);
    onTheWay.session.disconnect();
    await run(500);
    onTheWay.display.hears.lost();
    await run(A_WHILE);
    expect(onTheWay.display.open).toHaveBeenCalledTimes(1);
    expect(states).toEqual(['off, gave-up']);
  });

  it('is not a lost link, whatever the display says of it', async () => {
    const { session, display } = await connected();
    const states = statesOf(session);
    display.close.mockImplementation(async () => display.hears.lost());
    session.disconnect();
    await run(A_WHILE);
    display.hears.lost();
    await run(A_WHILE);
    expect(states).toEqual(['off']);
    expect(display.open).toHaveBeenCalledTimes(1);
  });

  it('is off even when closing fails, and passes that on', async () => {
    const { session, display } = await connected();
    const error = new Error('cannot close');
    display.close.mockRejectedValue(error);
    const done = expect(session.disconnect()).rejects.toBe(error);
    await run(A_WHILE);
    await done;
    expect(session.state).toMatchObject({ status: 'off', facts: null });
  });
});

describe('the copy on screen', () => {
  const host = () => document.body.appendChild(document.createElement('div'));
  const pathsOf = (box) => [...box.querySelectorAll('path')].map((path) => path.getAttribute('d'));
  /** A copy that writes down what it draws. */
  const copyInWords = (copy = createOnScreen({ host: host() })) => {
    const drawn = [];
    const draw = (frame, facts) => {
      drawn.push(`${Date.now() - start} ${nameOf(frame) || 'large'}`);
      copy.draw(frame, facts);
    };
    return { ...copy, draw, drawn };
  };

  it('is two paths of dots, for the eyes alone', () => {
    const box = host();
    createOnScreen({ host: box }).draw(picture('rest'), GRID);
    const [svg] = box.children;
    expect(svg.getAttribute('class')).toBe('dot-display-pins');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('focusable')).toBe('false');
    expect(svg.getAttribute('viewBox')).toBe('0 0 4 2');
    expect(pathsOf(box)).toEqual(['M2.5 0.5h0M3.5 0.5h0M0.5 1.5h0M1.5 1.5h0', 'M0.5 0.5h0M1.5 0.5h0M2.5 1.5h0M3.5 1.5h0']);
    const strokes = [...box.querySelectorAll('path')].map((path) => ['stroke', 'stroke-width', 'stroke-linecap'].map((name) => path.getAttribute(name)));
    expect(strokes).toEqual([['currentColor', '0.25', 'round'], ['currentColor', '0.8', 'round']]);
  });

  it('stands in for a Dot Pad when no display is connected', async () => {
    const session = createSession();
    const editor = session.attach();
    editor.show(picture('rest'));
    const copy = copyInWords();
    const stop = session.copyTo(copy);
    expect(session.state).toMatchObject({ status: 'off', facts: { cols: 60, rows: 40, lineCells: 20, lineInPicture: false } });
    editor.show(picture('rest'));
    await run(1000);
    editor.show(picture('other'));
    await run(A_WHILE);
    expect(copy.drawn).toEqual(['0 rest', '1000 other']);

    stop();
    expect(session.state.facts).toBe(null);
    editor.show(picture('mark'));
    await run(A_WHILE);
    expect(copy.drawn).toHaveLength(2);
  });

  it('shows what the display shows, and takes over when that is disconnected', async () => {
    const { session, display, editor } = await connected();
    session.copyTo(copyInWords())();
    const copy = copyInWords();
    session.copyTo(copy);
    editor.show(picture('other'));
    await run(2000);
    editor.show(picture('mark2'));
    await run(A_WHILE);
    expect(display.sent).toEqual(['0 other', '2000 mark2']);
    expect(copy.drawn).toEqual(['0 rest', ...display.sent]);
    expect(session.state.facts).toEqual(GRID);

    session.disconnect();
    await run(A_WHILE);
    expect(session.state).toMatchObject({ status: 'off', facts: { cols: 60, rows: 40 } });
    editor.show(picture('mark'));
    await run(A_WHILE);
    expect(copy.drawn.at(-1)).toBe(`${2 * A_WHILE + 2000} mark`);
  });

  it('gives way to a display, which gets every picture anew', async () => {
    const session = createSession();
    session.copyTo(copyInWords());
    const editor = session.attach();
    editor.show(picture('rest'));
    await run(1000);
    const display = pretendDisplay();
    await session.connect(display);
    fromNow(display);
    session.redraw();
    await run(1000);
    editor.show(picture('rest'));
    await run(A_WHILE);
    expect(display.sent).toEqual(['1000 rest whole']);
  });

  it('stops with one editor and goes on with another', async () => {
    const session = createSession();
    const [first, second] = [copyInWords(), copyInWords()];
    const stop = session.copyTo(first);
    session.copyTo(second);
    stop();
    session.attach().show(picture('rest'));
    await run(1000);
    expect([first.drawn, second.drawn]).toEqual([[], ['0 rest']]);
  });
});
