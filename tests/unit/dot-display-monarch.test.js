/**
 * The Monarch's driver, against a display that keeps what it is sent, behind a browser
 * that refuses what Chromium refuses. What counts is what stands on the pins, that
 * nothing waits for ever, and that only a display that takes a picture is opened.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createMonarch } from '../../src/js/dot-display/monarch.js';
import { createSession } from '../../src/js/dot-display/session.js';

const BRAILLE = 0x41;
/** A report as a browser describes it: items of so many bits, and how many of each. */
const report = (reportId, ...items) => ({
  reportId,
  items: items.map(([reportSize, reportCount]) => ({ reportSize, reportCount })),
});
const part = (usagePage, reports, ...children) => ({
  usagePage,
  inputReports: [],
  outputReports: [],
  featureReports: [],
  ...reports,
  children,
});

const PICTURE = report(0x21, [1, 3840]);
const TELLS = [report(0x20, [1, 21], [3, 1]), report(0x40, [16, 1])];
const TEXT = [1, 2, 3, 4, 5, 6, 7, 8].map((row) => report(0x30 + row, [8, 32]));
/** A Monarch as Windows describes it, and as other systems do, one part inside another. */
const IN_ONE = [part(BRAILLE, { inputReports: TELLS, outputReports: [...TEXT, PICTURE] })];
const NESTED = [
  part(
    BRAILLE,
    { inputReports: TELLS },
    part(BRAILLE, { outputReports: [PICTURE] }, ...TEXT.map((row) => part(BRAILLE, { outputReports: [row] })))
  ),
];
const CELLS_ONLY = [part(BRAILLE, { inputReports: TELLS, outputReports: TEXT })];

// The bytes around a message, where a browser gives a part of something longer.
const AROUND = [0xff, 0xff, 0xff];

const times = (n, value) => Array(n).fill(value);
const never = () => new Promise(() => {});
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const failure = (name, message) => new DOMException(message, name);

/** Lets time pass, and every promise with it. */
const run = (ms) => vi.advanceTimersByTimeAsync(ms);
let start;
const since = () => Date.now() - start;
/** Starts something, and tells what comes of it and when, while the clock is moved by hand. */
const follow = (begin) => {
  const outcome = {};
  start = Date.now();
  begin().then(
    (value) => Object.assign(outcome, { value, at: since() }),
    (error) => Object.assign(outcome, { error, code: error.code, at: since() })
  );
  return outcome;
};

/**
 * A display as a page sees it in Chromium. `got` has the reports that reached it. A test
 * can say how long it takes to open and to take a report, whether another program holds
 * it, and how many reports it refuses.
 */
function createDisplay({ vendorId = 0x1c71, productId = 0xd110, collections = IN_ONE, got = [] } = {}) {
  const display = { vendorId, productId, collections, got, opened: false, oninputreport: null, tries: 0 };
  Object.assign(display, { opensIn: 30, takesIn: 20, isHeld: false, refuses: 0 });
  const waiting = new Set();
  let isChanging = false;
  let links = 0;

  const check = () => {
    if (isChanging) throw failure('InvalidStateError', 'An operation that changes the device state is in progress.');
  };
  const lasts = (ms) =>
    new Promise((done, stop) => {
      waiting.add(stop);
      if (ms < Infinity) setTimeout(done, ms);
    });

  display.open = async () => {
    display.tries++;
    check();
    if (display.opened) throw failure('InvalidStateError', 'The device is already open.');
    isChanging = true;
    const isIn = await lasts(display.opensIn).then(
      () => true,
      () => false
    );
    isChanging = false;
    if (!isIn || display.isHeld) throw failure('NotAllowedError', 'Failed to open the device.');
    links++;
    display.opened = true;
  };
  display.close = async () => {
    check();
    links++;
    display.opened = false;
  };
  display.sendReport = async (reportId, data) => {
    check();
    if (!display.opened) throw failure('InvalidStateError', 'The device must be opened first.');
    const bytes = [...data];
    const link = links;
    await lasts(display.takesIn);
    // When the page closes a display, nobody says what becomes of a report on its way.
    if (link !== links) await never();
    if (display.refuses-- > 0) throw failure('NotAllowedError', 'Failed to write the report.');
    got.push({ reportId, bytes, at: since() });
  };

  /** A report from it. */
  display.say = (reportId, bytes) => {
    const { buffer } = Uint8Array.from([...AROUND, ...bytes, ...AROUND]);
    const data = new DataView(buffer, AROUND.length, bytes.length);
    if (display.opened) display.oninputreport?.({ device: display, reportId, data });
  };
  display.keys = (...bytes) => display.say(0x20, bytes);
  display.touch = (n) => display.say(0x40, [n % 256, Math.floor(n / 256)]);
  display.cut = () => {
    links++;
    display.opened = false;
    waiting.forEach((stop) => stop(failure('InvalidStateError', 'The device was closed unexpectedly.')));
  };
  return display;
}

const inBrowser = (value) => Object.defineProperty(navigator, 'hid', { value, configurable: true });

/**
 * A computer with its displays, and the browser on it. `lists` has what was in each list
 * that the browser showed, and when. `choose` is the person at that list. The displays
 * come in no order that means anything: here the newest is the first.
 */
function createComputer() {
  const hid = new EventTarget();
  const computer = { lists: [], choose: (offered) => offered };
  const allowed = new Set();
  let here = [];

  /** To the page, a display is a new one each time it is plugged in. */
  computer.plugIn = ({ isAllowed = false, ...about } = {}) => {
    const display = createDisplay(about);
    here = [display, ...here];
    if (isAllowed) allowed.add(display);
    return display;
  };
  /** The page hears of it by an event and from the calls that wait, in any order. */
  computer.pullOut = (display, { byEvent = true, byCalls = true } = {}) => {
    here = here.filter((one) => one !== display);
    if (byCalls) display.cut();
    if (byEvent) hid.dispatchEvent(Object.assign(new Event('disconnect'), { device: display }));
  };

  const isIn = (display, { vendorId, productId, usagePage }) =>
    [undefined, display.vendorId].includes(vendorId) &&
    [undefined, display.productId].includes(productId) &&
    (usagePage === undefined || display.collections.some((one) => one.usagePage === usagePage));
  hid.getDevices = async () => here.filter((one) => allowed.has(one));
  hid.requestDevice = async ({ filters }) => {
    const offered = here.filter((one) => filters.some((filter) => isIn(one, filter)));
    computer.lists.push({ offered, at: since() });
    const chosen = await computer.choose(offered);
    chosen.forEach((one) => allowed.add(one));
    return chosen;
  };
  inBrowser(hid);
  return computer;
}

/** A Monarch that is connected already, and what its driver tells. */
async function connected(about) {
  const computer = createComputer();
  const monarch = computer.plugIn({ isAllowed: true, ...about });
  const driver = createMonarch();
  const opened = follow(() => driver.open());
  await run(100);
  if (opened.error) throw opened.error;
  const told = [];
  for (const event of ['keys', 'touch', 'lost']) driver.on(event, (...what) => told.push([event, ...what]));
  return { computer, monarch, driver, told };
}

/** Pins that are up where `isUp` says so. */
const picture = (isUp) => ({
  pins: Uint8Array.from({ length: 96 * 36 }, (_, at) => (isUp(at % 96, Math.floor(at / 96)) ? 1 : 0)),
  line: null,
});
const TOP = picture((x, y) => y === 0);
const LEFT = picture((x) => x === 0);
const NOISE = picture((x, y) => (x * 7 + y * 13) % 5 < 2);

/** The pins that its bytes raise. In each byte is a braille cell, dots 1 to 8. */
const DOTS = [
  [0, 1, 2, 6],
  [3, 4, 5, 7],
];
const pinsOf = ({ bytes }) =>
  Array.from({ length: 96 * 40 }, (_, at) => {
    const [x, y] = [at % 96, Math.floor(at / 96)];
    return (bytes[Math.floor(y / 4) * 48 + Math.floor(x / 2)] >> DOTS[x % 2][y % 4]) & 1;
  });

beforeEach(() => {
  vi.useFakeTimers();
  start = Date.now();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete navigator.hid;
});

describe('finding a Monarch', () => {
  it('is there only in a browser that has WebHID, and does not have to be opened to know', () => {
    expect(createMonarch().available()).toBe(false);
    createComputer();
    const driver = createMonarch();
    expect(driver.available()).toBe(true);
    expect([driver.id, driver.name, driver.pulses]).toEqual(['monarch', 'Monarch', 3]);
  });

  it('shows the braille displays in the browser\'s list at once, and says what the chosen one is', async () => {
    const computer = createComputer();
    computer.plugIn({ vendorId: 0x046d, productId: 0xc077, collections: [part(0x01)] });
    computer.plugIn({ vendorId: 0x1c71, productId: 0x0001, collections: [part(0x01)] });
    const otherMaker = computer.plugIn({ vendorId: 0x0904, productId: 0x6103, collections: CELLS_ONLY });
    const byNumbers = computer.plugIn({ collections: [part(0xff00, { outputReports: [PICTURE] })] });
    computer.choose = () => [byNumbers];
    const opened = follow(() => createMonarch().open());
    await run(100);
    expect(computer.lists).toEqual([{ offered: [byNumbers, otherMaker], at: 0 }]);
    expect(opened.value).toEqual({ cols: 96, rows: 36, lineCells: 32, lineInPicture: true, minFeelMs: 0 });
    expect(byNumbers.opened).toBe(true);
  });

  it('waits as long as a person takes to choose', async () => {
    const computer = createComputer();
    const monarch = computer.plugIn();
    computer.choose = () => wait(60_000).then(() => [monarch]);
    const opened = follow(() => createMonarch().open());
    await run(61_000);
    expect(opened.value?.cols).toBe(96);
  });

  it('says when nothing was chosen, and passes on any other error as it is', async () => {
    const computer = createComputer();
    computer.plugIn();
    computer.choose = () => [];
    const none = follow(() => createMonarch().open());
    await run(1);
    expect(none.code).toBe('nothing-chosen');
    const refused = failure('SecurityError', 'Must be handling a user gesture to show a permission request.');
    computer.choose = () => Promise.reject(refused);
    const other = follow(() => createMonarch().open());
    await run(1);
    expect(other.error).toBe(refused);
  });

  it('opens one that was allowed before without a question, and not another display for it', async () => {
    const computer = createComputer();
    const monarch = computer.plugIn({ isAllowed: true });
    const otherMaker = computer.plugIn({ collections: CELLS_ONLY, isAllowed: true });
    const opened = follow(() => createMonarch().open());
    await run(100);
    expect([opened.value?.cols, monarch.opened, otherMaker.tries, computer.lists]).toEqual([96, true, 0, []]);
  });

  it('shows the list when only another display was allowed before', async () => {
    const computer = createComputer();
    computer.plugIn({ collections: CELLS_ONLY, isAllowed: true });
    const monarch = computer.plugIn();
    computer.choose = () => [monarch];
    const opened = follow(() => createMonarch().open());
    await run(100);
    expect([opened.value?.cols, computer.lists.length]).toEqual([96, 1]);
  });

  it('cannot use a display that does not take a picture, and does not open it', async () => {
    const near = {
      'text alone': CELLS_ONLY,
      'a picture that it tells': [part(BRAILLE, { inputReports: [PICTURE] })],
      'a setting with the same number': [part(BRAILLE, { featureReports: [PICTURE] })],
      'another number': [part(BRAILLE, { outputReports: [report(0x22, [1, 3840])] })],
      'fewer pins': [part(BRAILLE, { outputReports: [report(0x21, [1, 2400])] })],
      'as many items, of 8 bits': [part(BRAILLE, { outputReports: [report(0x21, [8, 3840])] })],
    };
    for (const [name, collections] of Object.entries(near)) {
      const display = createComputer().plugIn({ collections });
      const opened = follow(() => createMonarch().open());
      await run(100);
      expect([name, opened.code, display.tries]).toEqual([name, 'no-picture', 0]);
    }
  });

  it('finds the report for its picture wherever the browser puts it', async () => {
    const inPieces = [part(BRAILLE, { outputReports: [report(0x21, [8, 240], [1, 1920])] })];
    const afterAnother = [part(0x01), ...IN_ONE];
    for (const collections of [IN_ONE, NESTED, inPieces, afterAnother]) {
      const display = createComputer().plugIn({ collections });
      const opened = follow(() => createMonarch().open());
      await run(100);
      expect([opened.value?.cols, display.opened]).toEqual([96, true]);
    }
    // One display can come as several, and any of them can be the one.
    for (const isAllowed of [true, false]) {
      const computer = createComputer();
      const parts = [CELLS_ONLY, IN_ONE, CELLS_ONLY].map((collections) => computer.plugIn({ collections, isAllowed }));
      const opened = follow(() => createMonarch().open());
      await run(100);
      expect([opened.value?.cols, parts.map((one) => one.tries)]).toEqual([96, [0, 1, 0]]);
    }
  });

  it('says that another program holds it when it will not open, and opens it when it is free again', async () => {
    const computer = createComputer();
    const monarch = computer.plugIn();
    const driver = createMonarch();
    monarch.isHeld = true;
    const held = follow(() => driver.open());
    await run(100);
    expect([held.code, held.error.cause.message]).toEqual(['busy', 'Failed to open the device.']);
    monarch.isHeld = false;
    const opened = follow(() => driver.open());
    await run(100);
    expect([opened.value?.cols, computer.lists.length]).toEqual([96, 1]);
  });

  it('does not wait for ever for one that does not open', async () => {
    const monarch = createComputer().plugIn({ isAllowed: true });
    monarch.opensIn = Infinity;
    const opened = follow(() => createMonarch().open());
    await run(60_000);
    expect([opened.code, opened.at]).toEqual(['busy', 10_000]);
  });

  it('can be opened after it opened too late', async () => {
    const monarch = createComputer().plugIn({ isAllowed: true });
    monarch.opensIn = 12_000;
    const late = follow(() => createMonarch().open());
    await run(20_000);
    expect([late.code, monarch.opened]).toEqual(['busy', true]);
    monarch.opensIn = 30;
    const opened = follow(() => createMonarch().open());
    await run(100);
    expect([opened.value?.cols, monarch.opened]).toEqual([96, true]);
  });

  it('gives up at once when it is pulled out while it is being opened', async () => {
    for (const how of [{ byCalls: false }, { byEvent: false }]) {
      const computer = createComputer();
      const monarch = computer.plugIn({ isAllowed: true });
      const opened = follow(() => createMonarch().open());
      await run(10);
      computer.pullOut(monarch, how);
      await run(100);
      expect([how, opened.code, opened.at]).toEqual([how, 'busy', 10]);
    }
  });
});

describe('a picture', () => {
  it('goes out as one report, with every pin in its place and four blank rows below', async () => {
    const { monarch, driver } = await connected();
    for (const frame of [TOP, LEFT, NOISE]) {
      follow(() => driver.send(frame));
      await run(5000);
    }
    const [top, left, noise] = monarch.got;
    expect(monarch.got.map(({ reportId, bytes }) => [reportId, bytes.length])).toEqual(times(3, [0x21, 480]));
    expect(top.bytes).toEqual([...times(48, 0x09), ...times(432, 0)]);
    const firstCells = left.bytes.filter((_, at) => at % 48 === 0);
    expect(firstCells).toEqual([...times(9, 0x47), 0]);
    expect(left.bytes.filter((cell) => cell)).toHaveLength(9);
    expect(pinsOf(noise)).toEqual([...NOISE.pins, ...times(4 * 96, 0)]);
  });

  it('has its line of braille below it, as pins, and a blank row between them', async () => {
    const { monarch, driver } = await connected();
    // Dots 1 2 5, a blank cell, and all six in the last cell.
    follow(() => driver.send({ ...NOISE, line: [0x13, 0, ...times(29, 0), 0x3f] }));
    await run(5000);
    const pins = pinsOf(monarch.got[0]);
    const row = (at) => pins.slice(96 * at, 96 * (at + 1)).join('');
    const line = (first, last) => first + '0'.repeat(96 - first.length - last.length) + last;
    expect(pins.slice(0, 96 * 36)).toEqual([...NOISE.pins]);
    expect([36, 37, 38, 39].map(row)).toEqual([line('', ''), line('10', '110'), line('11', '110'), line('00', '110')]);
  });

  it('is done three seconds after the display took it, and not before', async () => {
    const { monarch, driver } = await connected();
    monarch.takesIn = 110;
    const sent = follow(() => driver.send(NOISE));
    await run(10_000);
    expect([monarch.got[0].at, 'value' in sent, sent.at]).toEqual([110, true, 3110]);
  });

  it('goes out whole every time, also when it is the one that stands there', async () => {
    const { monarch, driver } = await connected();
    for (const whole of [false, true, false]) {
      follow(() => driver.send(NOISE, { whole }));
      await run(5000);
    }
    expect(monarch.got.map(pinsOf)).toEqual(times(3, pinsOf(monarch.got[0])));
  });

  it('fails when the display does not take it, and in time when nobody says whether it did', async () => {
    const { monarch, driver } = await connected();
    monarch.refuses = 1;
    const refused = follow(() => driver.send(NOISE));
    await run(5000);
    expect([refused.error?.message, refused.at]).toEqual(['Failed to write the report.', 20]);
    monarch.takesIn = Infinity;
    const lost = follow(() => driver.send(NOISE));
    await run(60_000);
    expect([lost.error?.message, lost.at]).toEqual(['The Monarch took longer than 5000 ms', 5000]);
    monarch.takesIn = 20;
    const sent = follow(() => driver.send(NOISE));
    await run(5000);
    expect('value' in sent).toBe(true);
  });

  it('fails at once when the display is gone, whatever it waits for, and at once ever after', async () => {
    for (const how of [undefined, { byCalls: false }]) {
      for (const moment of [10, 1000]) {
        const { computer, monarch, driver } = await connected();
        const sent = follow(() => driver.send(NOISE));
        await run(moment);
        computer.pullOut(monarch, how);
        await run(1);
        expect([how, moment, sent.at]).toEqual([how, moment, moment]);
        expect(sent.error).toBeInstanceOf(Error);
        const next = follow(() => driver.send(NOISE));
        await run(1);
        expect([how, next.error?.message, next.at]).toEqual([how, 'There is no link to the Monarch', 0]);
      }
    }
  });
});

describe('what a Monarch tells', () => {
  it('tells which keys are down, until all are let go', async () => {
    const { monarch, told } = await connected();
    monarch.keys(0x01, 0x01, 0);
    monarch.keys(0x00, 0x00, 0x10);
    monarch.keys(0, 0, 0);
    // What lies behind a shorter report is not a part of it.
    monarch.keys(0x02);
    await run(1);
    expect(told).toEqual([
      ['keys', ['dot1', 'space']],
      ['keys', ['zoomIn']],
      ['keys', []],
      ['keys', ['dot2']],
    ]);
  });

  it('tells once that it is lost, and first that no key is down', async () => {
    const { computer, monarch, told } = await connected();
    monarch.keys(0x01, 0, 0);
    // A cable's event can be faster than the reports that are still on their way.
    computer.pullOut(monarch, { byCalls: false });
    monarch.keys(0x03, 0, 0);
    await run(5000);
    expect(told).toEqual([['keys', ['dot1']], ['keys', []], ['lost']]);
  });

  it('is not lost when another display goes', async () => {
    const { computer, monarch, driver, told } = await connected();
    const other = computer.plugIn({ isAllowed: true });
    const sent = follow(() => driver.send(NOISE));
    computer.pullOut(other);
    await run(5000);
    expect([told, 'value' in sent]).toEqual([[], true]);
    computer.pullOut(monarch);
    await run(1);
    expect(told.at(-1)).toEqual(['lost']);
  });

  it('is lost all the same when an editor fails over it', async () => {
    const { computer, monarch, driver, told } = await connected();
    // The test runner would take the errors for its own.
    const runners = process.listeners('uncaughtException');
    process.removeAllListeners('uncaughtException');
    const surfaced = [];
    process.on('uncaughtException', ({ message }) => surfaced.push(message));
    try {
      driver.on('keys', () => {
        throw new Error('An editor failed over keys');
      });
      const sent = follow(() => driver.send(NOISE));
      await run(1000);
      computer.pullOut(monarch);
      await run(1);
      expect([sent.error?.message, sent.at, told]).toEqual(['The Monarch is gone', 1000, [['lost']]]);
      expect(surfaced).toEqual(['An editor failed over keys']);
    } finally {
      process.removeAllListeners('uncaughtException');
      runners.forEach((runner) => process.on('uncaughtException', runner));
    }
  });

  it('is not lost when it is closed here, and closing never fails because it is gone already', async () => {
    const { computer, monarch, driver, told } = await connected();
    const closed = follow(() => driver.close());
    await run(1);
    expect([closed, monarch.opened, told]).toEqual([{ value: undefined, at: 0 }, false, []]);
    // Nobody is told that a display went which this driver does not use any more.
    const lost = vi.fn();
    driver.on('lost', lost);
    computer.pullOut(monarch);
    await run(1);
    expect(lost).not.toHaveBeenCalled();

    const gone = await connected();
    gone.computer.pullOut(gone.monarch);
    gone.monarch.close = () => Promise.reject(failure('InvalidStateError', 'The device is forgotten.'));
    const after = [follow(() => gone.driver.close()), follow(() => gone.driver.close())];
    await run(1);
    expect(after).toEqual(times(2, { value: undefined, at: 0 }));

    const unopened = follow(() => createMonarch().close());
    await run(1);
    expect(unopened).toEqual({ value: undefined, at: 0 });
  });

  it('says so when it will not close', async () => {
    const { monarch, driver } = await connected();
    const error = failure('NotSupportedError', 'Script context has shut down.');
    monarch.close = () => Promise.reject(error);
    const closed = follow(() => driver.close());
    await run(1);
    expect(closed.error).toBe(error);
  });

  it('is closed for good: what it told before is told to nobody', async () => {
    const { computer, monarch, driver, told } = await connected();
    follow(() => driver.close());
    await run(1);
    const opened = follow(() => driver.open());
    await run(100);
    expect(opened.value?.cols).toBe(96);
    monarch.keys(0x01, 0, 0);
    computer.pullOut(monarch);
    await run(1);
    expect(told).toEqual([]);
  });
});

describe('a finger on the pins of a Monarch', () => {
  /** The number of a pin, counted along the rows from 1. */
  const pin = (x, y) => y * 96 + x + 1;
  /**
   * What a Monarch tells of a finger: [ms, x, y] for each pin that it is on, and [ms] when
   * it is lifted. Its own cells come with them, as they do in its own reports.
   * @returns {Promise<Array>} Each press as [ms, x, y]
   */
  async function pressesOf(...moves) {
    const { monarch, driver } = await connected();
    const from = since();
    const presses = [];
    driver.on('touch', ({ x, y }) => presses.push([since() - from, x, y]));
    for (const [ms, x, y] of moves) {
      await run(from + ms - since());
      const isUp = x === undefined;
      monarch.touch(isUp ? 0 : pin(x, y));
      monarch.say(0x41, times(32, isUp ? 0 : 1));
    }
    await run(10_000);
    return presses;
  }

  it('is told of when it comes down and goes up again, and only that', async () => {
    expect(await pressesOf([1000, 0, 1], [1150])).toEqual([[1550, 0, 1]]);
    expect(await pressesOf([1000, 95, 39], [1010])).toEqual([[1410, 95, 39]]);
    // It counts as a press for so long.
    expect(await pressesOf([1000, 5, 5], [1599])).toEqual([[1999, 5, 5]]);
  });

  it('is never taken for a key', async () => {
    const { monarch, told } = await connected();
    monarch.touch(pin(5, 5));
    monarch.say(0x41, times(32, 1));
    await run(1);
    expect(told.filter(([event]) => event === 'keys')).toEqual([]);
  });

  it('may turn over to a pin beside the first one, and that is one press on the first', async () => {
    const around = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => [7 + dx, 7 + dy]));
    for (const [x, y] of around) expect(await pressesOf([1000, 7, 7], [1050, x, y], [1200])).toEqual([[1600, 7, 7]]);
  });

  it('chooses nothing when it rests', async () => {
    expect(await pressesOf([1000, 5, 5], [1600])).toEqual([]);
    expect(await pressesOf([1000, 5, 5], [6000])).toEqual([]);
    // Some displays may tell of it again and again.
    expect(await pressesOf(...times(50, 0).map((_, i) => [1000 + 100 * i, 5, 5]), [6000])).toEqual([]);
  });

  it('chooses nothing when it slides, also when it ends where it began', async () => {
    for (const [x, y] of [[9, 7], [5, 7], [7, 9], [7, 5]]) {
      expect(await pressesOf([1000, 7, 7], [1050, x, y], [1200])).toEqual([]);
      expect(await pressesOf([1000, 7, 7], [1050, x, y], [1100, 7, 7], [1200])).toEqual([]);
    }
    const across = Array.from({ length: 60 }, (_, i) => [1000 + 9 * i, 20 + i, 12]);
    expect(await pressesOf(...across, [1550])).toEqual([]);
  });

  it('chooses nothing when it belongs to a hand that reads, which comes down again and again', async () => {
    // Up for 399 ms at most in between, so none of them stands alone.
    expect(await pressesOf([1000, 5, 5], [1100], [1499, 5, 5], [1600], [1700, 5, 5], [1800])).toEqual([]);
    expect(await pressesOf([1000, 5, 5], [1100], [1200, 40, 5], [1900], [2299, 5, 5], [2400])).toEqual([]);
    // Another 400 ms later it can be a press again.
    expect(await pressesOf([1000, 5, 5], [1700], [2100, 5, 5], [2200])).toEqual([[2600, 5, 5]]);
  });

  it('is one press when the display says twice that it is up', async () => {
    expect(await pressesOf([500], [1000, 5, 5], [1100], [1200], [1400])).toEqual([[1500, 5, 5]]);
  });

  it('is nothing to a display that has gone, and nothing from one before it', async () => {
    // One that comes back may say first that no finger is there, or not.
    for (const [isDown, isTold] of [[true, true], [true, false], [false, true], [false, false]]) {
      const { computer, monarch, driver, told } = await connected();
      await run(1000);
      monarch.touch(pin(5, 5));
      await run(100);
      if (!isDown) monarch.touch(0);
      computer.pullOut(monarch);
      await run(200);
      const back = computer.plugIn({ isAllowed: true });
      const again = follow(() => driver.open({ again: true }));
      await run(100);
      expect(again.value?.cols).toBe(96);
      if (isTold) back.touch(0);
      await run(5000);
      expect(told.filter(([event]) => event === 'touch')).toEqual([]);
      back.touch(pin(20, 20));
      back.touch(0);
      await run(5000);
      expect(told.at(-1)).toEqual(['touch', { x: 20, y: 20 }]);
    }
  });
});

describe('a Monarch that is opened again', () => {
  it('lets go of the link that it has, and is not lost', async () => {
    const { computer, monarch, driver, told } = await connected();
    monarch.keys(0x01, 0, 0);
    await run(1);
    const again = follow(() => driver.open({ again: true }));
    await run(100);
    expect([again.value?.cols, monarch.opened, computer.lists]).toEqual([96, true, []]);
    monarch.keys(0x02, 0, 0);
    await run(1);
    expect(told).toEqual([['keys', ['dot1']], ['keys', []], ['keys', ['dot2']]]);
  });

  it('is the same one, although this page may use another one too', async () => {
    const { computer, monarch, driver } = await connected();
    const other = computer.plugIn({ isAllowed: true });
    const again = follow(() => driver.open({ again: true }));
    await run(100);
    expect([again.value?.cols, monarch.tries, other.tries]).toEqual([96, 2, 0]);
  });

  it('is found when it was plugged in again, and only then', async () => {
    const { computer, monarch, driver, told } = await connected();
    computer.pullOut(monarch);
    const tooSoon = follow(() => driver.open({ again: true }));
    await run(100);
    expect([tooSoon.error?.message, tooSoon.at]).toEqual(['The Monarch is gone', 0]);
    const back = computer.plugIn({ isAllowed: true });
    const again = follow(() => driver.open({ again: true }));
    await run(100);
    expect([again.value?.cols, back.opened, computer.lists]).toEqual([96, true, []]);
    // What is still said of the one from before does not count.
    told.length = 0;
    computer.pullOut(monarch);
    await run(1);
    expect(told).toEqual([]);
    back.keys(0x01, 0, 0);
    await run(1);
    expect(told).toEqual([['keys', ['dot1']]]);
  });

  it('is tried once, and nobody is asked, when another program holds it', async () => {
    const { computer, monarch, driver, told } = await connected();
    monarch.isHeld = true;
    const again = follow(() => driver.open({ again: true }));
    await run(60_000);
    expect([again.code, monarch.tries, computer.lists]).toEqual(['busy', 2, []]);
    // There is no link now that could be lost.
    computer.pullOut(monarch);
    await run(1);
    expect(told).toEqual([['keys', []], ['keys', []]]);
  });
});

describe('a Monarch in the page\'s session', () => {
  /** A session with the picture on the pins, and the states it goes through. */
  const showing = async () => {
    const computer = createComputer();
    const monarch = computer.plugIn({ isAllowed: true });
    const session = createSession();
    const states = [];
    session.subscribe(({ status, reason }) => states.at(-1) !== (reason ?? status) && states.push(reason ?? status));
    follow(() => session.connect(createMonarch()));
    await run(100);
    session.attach().show(NOISE);
    await run(5000);
    expect([states, monarch.got.length]).toEqual([['connecting', 'ready'], 1]);
    return { computer, monarch, session, states };
  };

  it('comes back by itself with the whole picture when it is plugged in again in time', async () => {
    const { computer, monarch, session, states } = await showing();
    computer.pullOut(monarch);
    // The first try is 0.4 s after the loss, and the second at 0.8 s.
    await run(500);
    const back = computer.plugIn({ isAllowed: true });
    await run(5000);
    expect(states).toEqual(['connecting', 'ready', 'lost', 'ready']);
    expect(back.got.map(pinsOf)).toEqual([pinsOf(monarch.got[0])]);
    const off = follow(() => session.disconnect());
    await run(5000);
    expect(['value' in off, states.at(-1), back.opened]).toEqual([true, 'off', false]);
    expect(pinsOf(back.got.at(-1))).toEqual(times(96 * 40, 0));
  });

  it('comes back when it only refused twice', async () => {
    const { monarch, session, states } = await showing();
    monarch.refuses = 2;
    session.redraw();
    await run(5000);
    expect([states, monarch.got.length, monarch.tries]).toEqual([['connecting', 'ready', 'lost', 'ready'], 2, 2]);
  });

  it('is given up when it does not come back', async () => {
    const { computer, monarch, states } = await showing();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    computer.pullOut(monarch);
    await run(5000);
    expect(states).toEqual(['connecting', 'ready', 'lost', 'gave-up']);
    expect(logged.mock.calls[0].at(-1).message).toBe('The Monarch is gone');
  });
});
