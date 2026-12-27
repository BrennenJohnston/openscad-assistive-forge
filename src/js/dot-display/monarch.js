/**
 * A Monarch, by USB or by Bluetooth. To the browser it is a braille display that also
 * takes a whole picture in one message. Messages are called reports here, as in WebHID.
 *
 * Every picture moves all its pins, and it never says when they have stopped. So a
 * picture counts as done after a set time.
 *
 * It tells of a finger on its pins, whether that reads or wants something. Only a short
 * press by itself is passed on, because shapes must not jump under a hand that reads.
 *
 * The numbers are from its guide and from the open projects that draw on it (cad-a11y,
 * BrlMultiline, monarch_daemon). How a link ends was read in Chromium's source.
 *
 * @license GPL-3.0-or-later
 */

import { withLine } from './pictures.js';
import { DotDisplayError } from './session.js';
import { monarchReport, readMonarchKeys, readMonarchTouch } from './wire.js';

/** What the browser's list shows: a Monarch, or any other braille display. */
const FILTERS = [{ vendorId: 0x1c71, productId: 0xd110 }, { usagePage: 0x41 }];

/** The reports: a picture goes out, and its keys and a finger on its pins come in. */
const PICTURE = 0x21;
const KEYS = 0x20;
const TOUCH = 0x40;

/** Its pins. The last four rows are for a line of braille, which is drawn as pins too. */
const COLS = 96;
const ROWS = 40;
const PICTURE_ROWS = 36;
const LINE_CELLS = 32;

/** How long it may take to open it, and to hand it a picture, in ms. */
const OPENING = 10_000;
const HANDING = 5000;
/** How long its pins move, in ms. Its guide says 2.64 seconds for all of them. */
const MOVING = 3000;
/** The longest press, and how long no finger is there before it and after it, in ms. */
const PRESS = 600;
const ALONE = 400;

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** What a promise gives, unless it takes longer than this. */
const within = (ms, promise) =>
  Promise.race([
    promise,
    pause(ms).then(() => {
      throw new Error(`The Monarch took longer than ${ms} ms`);
    }),
  ]);

const bitsOf = ({ items }) =>
  items.reduce(
    (bits, { reportSize, reportCount }) => bits + reportSize * reportCount,
    0
  );

/** Whether a part of a display, or a part inside it, takes a picture of 96 x 40 pins. */
const takesPictures = ({ outputReports, children }) =>
  outputReports.some(
    (report) => report.reportId === PICTURE && bitsOf(report) === COLS * ROWS
  ) || children.some(takesPictures);

/** What a display can do counts, and not its name. */
const isMonarch = ({ collections }) => collections.some(takesPictures);

/**
 * Tells a press from reading. A press comes down and goes up again on one pin, or on one
 * beside it. A finger that reads rests or slides, or comes down again soon. No hand has
 * tried this yet, and the display tells of one finger at a time.
 *
 * @param {(pin: {x: number, y: number}) => void} choose - Gets the pin of a press
 */
function createFinger(choose) {
  // The pin it came down on, and the same one for as long as this can be a press.
  let downAt = null;
  let pressed = null;
  // Runs until a finger that is down rests there, or until one that went up is long gone.
  let timer = null;

  function later(ms, then) {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      then();
    }, ms);
  }

  function comeDown(pin) {
    pressed = timer ? null : pin;
    downAt = pin;
    later(PRESS, () => (pressed = null));
  }

  function goUp() {
    const pin = pressed;
    pressed = null;
    downAt = null;
    later(ALONE, () => pin && choose(pin));
  }

  return {
    /** Hears which pin it is on, or null when it has gone up. */
    hear(pin) {
      if (!pin) {
        if (downAt) goUp();
      } else if (!downAt) comeDown(pin);
      else if (['x', 'y'].some((way) => Math.abs(pin[way] - downAt[way]) > 1))
        pressed = null;
    },

    forget() {
      clearTimeout(timer);
      timer = null;
      pressed = null;
      downAt = null;
    },
  };
}

/** A Monarch for the session, whose header says what it asks of a driver. */
export function createMonarch() {
  let listeners = {};
  let device = null;
  let isUp = false;
  // Ends what is waited for.
  let fail = null;

  // Later, so that an editor that fails over a key holds up nothing here.
  const tell = (event, ...what) =>
    queueMicrotask(() => listeners[event]?.(...what));

  const finger = createFinger((pin) => tell('touch', pin));

  function hear({ reportId, data }) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (reportId === KEYS) tell('keys', readMonarchKeys(bytes));
    if (reportId === TOUCH) finger.hear(readMonarchTouch(bytes));
  }

  function begin() {
    isUp = true;
    device.oninputreport = hear;
    navigator.hid.addEventListener('disconnect', hearOfLoss);
  }

  function end() {
    if (!isUp) return;
    isUp = false;
    // Its last reports can still come after it is known to be gone.
    device.oninputreport = null;
    navigator.hid.removeEventListener('disconnect', hearOfLoss);
    // Nobody hears a key being let go any more, or a finger being lifted.
    tell('keys', []);
    finger.forget();
  }

  /** The browser tells of every display that goes, and not only of this one. */
  function hearOfLoss({ device: gone }) {
    if (gone !== device) return;
    end();
    fail(new Error('The Monarch is gone'));
    tell('lost');
  }

  async function shut() {
    try {
      await device?.close();
    } catch (error) {
      // It is still being opened, or this page may not use it any more.
      if (error.name !== 'InvalidStateError') throw error;
    }
  }

  /** What a promise gives. It fails as soon as the display is gone. */
  const unlessGone = (promise) =>
    new Promise((done, stop) => {
      fail = stop;
      if (!isUp) stop(new Error('There is no link to the Monarch'));
      promise.then(done, stop);
    });

  /** The display from before, one that this page may use already, or one from the list. */
  async function choose(again) {
    const allowed = (await navigator.hid.getDevices()).filter(isMonarch);
    // Plugged in again, the same display is a new one.
    if (allowed.length) return allowed.includes(device) ? device : allowed[0];
    if (again) throw new Error('The Monarch is gone');
    const chosen = await navigator.hid.requestDevice({ filters: FILTERS });
    if (!chosen.length) throw new DotDisplayError('nothing-chosen');
    // One display can come as several devices, and one of them takes the picture.
    const found = chosen.find(isMonarch);
    if (!found) throw new DotDisplayError('no-picture');
    return found;
  }

  return {
    id: 'monarch',
    name: 'Monarch',
    pulses: 3,

    /** Whether this browser can reach it. */
    available: () => Boolean(navigator.hid),

    async open({ again = false } = {}) {
      end();
      device = await choose(again);
      // It can be open already, when it refused a picture or when it opened too late.
      await shut();
      begin();
      try {
        await unlessGone(within(OPENING, device.open()));
      } catch (error) {
        end();
        throw new DotDisplayError('busy', { cause: error });
      }
      return {
        cols: COLS,
        rows: PICTURE_ROWS,
        lineCells: LINE_CELLS,
        lineInPicture: true,
        minFeelMs: 0,
      };
    },

    async send({ pins, line }) {
      const all = monarchReport(withLine(pins, line));
      const report = device.sendReport(PICTURE, all);
      await unlessGone(within(HANDING, report).then(() => pause(MOVING)));
    },

    async close() {
      listeners = {};
      end();
      await shut();
    },

    on(event, fn) {
      listeners[event] = fn;
    },
  };
}
