/**
 * The Dot Pad's driver, against a pad that reads its packets and answers as a real one
 * is said to, over a Bluetooth link and a USB port that behave as Chromium's do. What
 * counts is what stands on the pins, that nothing waits for ever, and that no channel
 * is touched but the two that carry the pad's bytes.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createDotPad } from '../../src/js/dot-display/dot-pad.js';
import { createSession } from '../../src/js/dot-display/session.js';

const SERVICE = '49535343-fe7d-4ae5-8fa9-9fafd205e455';
const TO_PAD = '49535343-8841-43f4-a8d4-ecbe34729bb3';
const FROM_PAD = '49535343-1e4d-4bd9-ba61-23c647249616';
// Three more channels that a radio of this kind can have, to be set up with.
const CONTROL = '49535343-4c8a-39b3-2f49-511cff073b7e';
const TIMING = '49535343-6daa-4d02-abf6-19569aca69fe';
const MEMORY = '49535343-aca3-481c-91ec-d85e28a60318';

const WRITES = { write: true, writeWithoutResponse: true };
const KINDS = { 'with a reply': 'write', without: 'writeWithoutResponse' };
const CHANNELS = [
  [TIMING, { read: true, write: true }],
  [MEMORY, { ...WRITES, notify: true }],
  [CONTROL, { ...WRITES, notify: true }],
  [FROM_PAD, { ...WRITES, notify: true }],
  [TO_PAD, WRITES],
];

// 60 x 40 pins in 10 lines that take 0.8 s, and one text line of 20 cells.
const FACTS = [0xc2, 1, 25, 4, 1, 20, 0, 5, 10, 30, 0, 8];
const NO_PICTURE = [0x6e, 1, 25, 4, 2, 40, 0, 5, 0, 0, 0, 0];
const NO_TEXT = [0x82, 1, 25, 4, 0, 0, 0, 0, 10, 30, 0, 8];
const PORT = { usbVendorId: 0x0403, usbProductId: 0x6010 };

// The bytes around a message, where a browser gives a part of something longer. They
// look like the start of a long message.
const AROUND = [0xaa, 0x55, 0, 200];

const times = (n, value) => Array(n).fill(value);
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(' ');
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

/** A message from the pad, with its length and its checksum. */
const message = (line, command, data = []) => {
  const body = [line, command >> 8, command % 256, 0, ...data];
  return [0xaa, 0x55, 0, body.length + 1, ...body, body.reduce((a, b) => a ^ b, 0xa5)];
};

/**
 * The pad itself. `shows` has the cells of each line as its pins stand, and `got` every
 * line it was sent. What it answers to a line is what `answer(line)` gives: 0 for
 * accepted, 1 to 3 for the reasons it is not, 'error', or null for nothing at all.
 */
function createPad(facts = FACTS) {
  const pad = { shows: {}, got: [], questions: [], bad: 0, atOnce: 0, answer: () => 0, movesIn: 300, say: () => {} };
  let held = [];
  let open = 0;
  const later = (ms, bytes) => setTimeout(() => pad.say(bytes), ms);

  function read(line, command, mode, cells) {
    if (command === 0x0110) {
      pad.questions.push(since());
      if (pad.isAwake !== false) later(3, message(0, 0x0111, facts));
      return;
    }
    pad.got.push({ line, mode, cells, at: since() });
    pad.atOnce = Math.max(pad.atOnce, ++open);
    const answer = pad.answer(line, pad.got.length);
    if (answer === 0) pad.shows[line] = cells;
    if (answer === null) return;
    setTimeout(() => open--, 3);
    later(3, answer === 'error' ? message(0, 0x9902, [5]) : message(line, 0x0201, [answer]));
    if (answer === 0 && pad.movesIn !== null) later(3 + pad.movesIn, message(line, 0x0202));
  }

  pad.take = (bytes) => {
    held.push(...bytes);
    while (held.length >= 4) {
      const size = 4 + held[3];
      if (held.length < size) return;
      const packet = held.slice(0, size);
      held = held.slice(size);
      const [line, high, low, mode, , ...rest] = packet.slice(4);
      const isGood = packet[0] === 0xaa && packet[1] === 0x55 && packet.slice(4).reduce((a, b) => a ^ b, 0xa5) === 0;
      if (isGood) read(line, (high << 8) | low, mode, rest.slice(0, -1));
      else pad.bad++;
    }
  };
  /** The keys held down in one group, by the message that tells of them. */
  pad.keys = (command, bytes) => pad.say(message(0, command, bytes));
  return pad;
}

/**
 * The pad's radio, as a page sees it in Chromium. It does one write at a time, and a
 * write that is on its way when the link drops may never end. `connects` says how the
 * next tries go: 'fails', 'hangs', 'hangs for good', or 'drops' once it is connected.
 */
function createRadio(pad, { channels = CHANNELS, most = Infinity, saysSo = true, hearsOn, service = SERVICE } = {}) {
  const radio = { asked: [], calls: [], connects: [], touched: new Set(), used: [], longest: 0, refuse: null, isPresent: true };
  let isBusy = false;
  let cancel = null;

  const make = ([uuid, properties]) => {
    const channel = { uuid, properties, oncharacteristicvaluechanged: null };
    const put = async (kind, value) => {
      radio.touched.add(uuid);
      if (!gatt.connected) throw failure('NetworkError', 'GATT Server is disconnected.');
      if (!properties[KINDS[kind]]) throw failure('NotSupportedError', 'GATT operation not permitted.');
      if (isBusy) throw failure('NetworkError', 'GATT operation already in progress.');
      const bytes = [...new Uint8Array(value.buffer, value.byteOffset, value.byteLength)];
      radio.used.push([uuid, kind]);
      if (bytes.length > most && saysSo) throw failure('InvalidModificationError', 'GATT Error: invalid attribute length.');
      radio.longest = Math.max(radio.longest, bytes.length);
      isBusy = true;
      await wait(2);
      if (bytes.length <= most && (hearsOn ?? uuid) === uuid) pad.take(bytes);
      // The pad answers in 3 ms, so its answer comes before this is done.
      await wait(8);
      isBusy = false;
      if (!gatt.connected) await never();
    };
    channel.writeValueWithResponse = (value) => put('with a reply', value);
    channel.writeValueWithoutResponse = (value) => put('without', value);
    channel.startNotifications = async () => {
      radio.touched.add(uuid);
      pad.say = (bytes) => {
        const { buffer } = Uint8Array.from([...AROUND, ...bytes, ...AROUND]);
        const target = { value: new DataView(buffer, AROUND.length, bytes.length) };
        if (gatt.connected) channel.oncharacteristicvaluechanged?.({ target });
      };
    };
    return channel;
  };

  const gatt = {
    connected: false,
    async connect() {
      radio.calls.push(['connect', since()]);
      const how = radio.connects.shift() ?? 'works';
      if (how === 'fails') throw failure('NetworkError', 'Connection attempt failed.');
      if (how === 'hangs for good') return never();
      if (how === 'hangs') return new Promise((_, fail) => (cancel = () => fail(failure('AbortError', 'Cancelled.'))));
      await wait(50);
      gatt.connected = true;
      isBusy = false;
      if (how === 'drops') setTimeout(radio.drop, 20);
      return {
        getPrimaryService: async (uuid) => {
          if (how === 'drops') await never();
          if (uuid !== service) throw failure('NotFoundError', 'No Services matching UUID found in Device.');
          return { getCharacteristics: async () => channels.map(make) };
        },
      };
    },
    disconnect() {
      radio.calls.push(['disconnect', since()]);
      cancel?.();
      if (gatt.connected) radio.drop();
    },
  };
  const device = { gatt, ongattserverdisconnected: null };
  radio.device = device;
  radio.isLinked = () => gatt.connected;
  radio.drop = () => {
    gatt.connected = false;
    device.ongattserverdisconnected?.(new Event('gattserverdisconnected'));
  };
  /** The browser's list. */
  radio.requestDevice = async (options) => {
    radio.asked.push(options);
    if (!radio.isPresent) throw failure('NotFoundError', 'Bluetooth adapter not available.');
    if (radio.refuse) throw radio.refuse;
    return device;
  };
  radio.getAvailability = async () => radio.isPresent;
  return radio;
}

/** The pad's USB port. It closes once, and only when nobody holds its streams. */
function createPort(pad, numbers = PORT) {
  const port = { getInfo: () => numbers, opened: [], isHeld: false, isForgotten: false, isFlushed: false, ondisconnect: null, readable: null };
  let isOpen = false;
  let out = null;
  let into = null;
  port.isOpen = () => isOpen;
  port.open = async (options) => {
    port.opened.push(options);
    if (isOpen) throw failure('InvalidStateError', 'The port is already open.');
    if (port.isHeld) throw failure('NetworkError', 'Failed to open serial port.');
    isOpen = true;
    port.readable = new ReadableStream({ start: (controller) => (out = controller), cancel: () => void (port.isFlushed = true) });
    port.writable = new WritableStream({ start: (controller) => (into = controller), write: (chunk) => pad.take(chunk) });
    pad.say = (bytes) => isOpen && out.enqueue(Uint8Array.from(bytes));
  };
  port.close = async () => {
    if (!isOpen) throw failure('InvalidStateError', 'The port is already closed.');
    if (port.readable?.locked || port.writable?.locked) throw new TypeError('Cannot cancel a locked stream');
    isOpen = false;
    port.readable = port.writable = null;
  };
  port.forget = async () => {
    port.isForgotten = true;
  };
  /** Its cable is pulled out, and that shows in its streams, in its event, or in both. */
  port.drop = ({ byStreams = true, byEvent = true } = {}) => {
    const gone = failure('NetworkError', 'The device has been lost.');
    if (byStreams) {
      isOpen = false;
      out.error(gone);
      into.error(gone);
      port.readable = port.writable = null;
    }
    if (byEvent) port.ondisconnect?.(new Event('disconnect'));
  };
  return port;
}

/** The ports a page was allowed before, and the list it can open for others. */
function createSerial({ allowed = [], offered = [] } = {}) {
  const serial = { asked: [], getPorts: async () => allowed.filter((port) => !port.isForgotten && !port.isOut) };
  serial.requestPort = async (options) => {
    serial.asked.push(options);
    const port = offered.shift();
    if (!port) throw failure('NotFoundError', 'No port selected by the user.');
    allowed.push(port);
    return port;
  };
  return serial;
}

const inBrowser = (name, value) => Object.defineProperty(navigator, name, { value, configurable: true });

/** Both links, each with a pad that is connected already. */
const WAYS = {
  Bluetooth: async (facts, options) => {
    const pad = createPad(facts);
    const link = createRadio(pad, options);
    inBrowser('bluetooth', link);
    return finish({ pad, link, driver: createDotPad() });
  },
  USB: async (facts) => {
    const pad = createPad(facts);
    const link = createPort(pad);
    inBrowser('serial', createSerial({ allowed: [link] }));
    return finish({ pad, link, driver: createDotPad({ usb: true }) });
  },
};
async function finish(all) {
  const opened = follow(() => all.driver.open());
  await run(200);
  if (opened.error) throw opened.error;
  return { ...all, facts: opened.value };
}

/** Pins that are up where `isUp` says so. */
const picture = (isUp, line = null) => ({
  pins: Uint8Array.from({ length: 2400 }, (_, at) => (isUp(at % 60, Math.floor(at / 60)) ? 1 : 0)),
  line,
});
const BLANK = picture(() => false);
const TOP = picture((x, y) => y === 0);
/** A square that lies on lines 3 and 4 of the picture. */
const SQUARE = picture((x, y) => x >= 10 && x < 16 && y >= 10 && y < 16);
const linesOf = (pad) => pad.got.map(({ line }) => line);
const PICTURE_LINES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** Sends a picture and waits for what comes of it. */
async function send(driver, frame, options, ms = 20_000) {
  const sent = follow(() => driver.send(frame, options));
  await run(ms);
  return sent;
}

beforeEach(() => {
  vi.useFakeTimers();
  start = Date.now();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete navigator.bluetooth;
  delete navigator.serial;
});

describe('a Dot Pad by Bluetooth', () => {
  /** A pad in the air, and a driver that has not been opened. */
  const nearby = (options, facts) => {
    const pad = createPad(facts);
    const radio = createRadio(pad, options);
    inBrowser('bluetooth', radio);
    return { pad, radio, driver: createDotPad() };
  };

  it('is there only in a browser that has Bluetooth, and does not have to be opened to know', () => {
    expect(createDotPad().available()).toBe(false);
    const { driver } = nearby();
    expect(driver.available()).toBe(true);
    expect(createDotPad({ usb: true }).available()).toBe(false);
    expect([driver.id, driver.name, driver.pulses]).toEqual(['dot-pad', 'Dot Pad', Infinity]);
  });

  it('opens the browser\'s list in the same turn as the press, and says what the pad is', async () => {
    const { radio, driver } = nearby();
    const opened = follow(() => driver.open());
    expect(radio.asked).toEqual([{ filters: [{ namePrefix: 'DotPad' }], optionalServices: [SERVICE] }]);
    await run(200);
    expect(opened.value).toEqual({ cols: 60, rows: 40, lineCells: 20, lineInPicture: false, minFeelMs: 0, frontKeys: true });
  });

  it('says when nothing was chosen, and passes on any other error as it is', async () => {
    const { radio, driver } = nearby();
    radio.refuse = failure('NotFoundError', 'User cancelled the requestDevice() chooser.');
    const closed = follow(() => driver.open());
    await run(0);
    expect([closed.code, closed.error.cause]).toEqual(['nothing-chosen', radio.refuse]);
    radio.refuse = failure('SecurityError', 'Must be handling a user gesture to show a permission request.');
    const barred = follow(() => driver.open());
    await run(0);
    expect(barred.error).toBe(radio.refuse);
    expect(radio.calls.filter(([what]) => what === 'connect')).toEqual([]);
  });

  it('says when the computer has no Bluetooth, which the browser reports like a closed list', async () => {
    const { radio, driver } = nearby();
    radio.isPresent = false;
    const opened = follow(() => driver.open());
    expect(radio.asked).toHaveLength(1);
    await run(0);
    expect([opened.code, opened.error.cause.message]).toEqual(['no-bluetooth', 'Bluetooth adapter not available.']);
  });

  it('tries three times, 0.4 s apart, and clears a half-open link in between', async () => {
    const { radio, driver } = nearby();
    radio.connects = ['fails', 'fails', 'works'];
    const opened = follow(() => driver.open());
    await run(2000);
    expect(opened.value?.cols).toBe(60);
    expect(radio.calls).toEqual([
      ['connect', 0],
      ['disconnect', 0],
      ['connect', 400],
      ['disconnect', 400],
      ['connect', 800],
    ]);
    expect(radio.asked).toHaveLength(1);
  });

  it('does not take a pad without the right service for a list that was closed', async () => {
    const { radio, driver } = nearby({ service: 'another' });
    const opened = follow(() => driver.open());
    await run(5000);
    expect([opened.code, opened.error.cause.name, radio.isLinked()]).toEqual(['silent', 'NotFoundError', false]);
  });

  it('gives up after three tries, says that the pad does not answer, and leaves nothing half open', async () => {
    const { radio, driver } = nearby();
    radio.connects = ['fails', 'fails', 'fails'];
    const opened = follow(() => driver.open());
    await run(5000);
    expect([opened.code, opened.error.cause.message, opened.at]).toEqual(['silent', 'Connection attempt failed.', 800]);
    expect(radio.calls.at(-1)).toEqual(['disconnect', 800]);
  });

  it('does not wait for ever for a pad that is out of reach, whether or not the browser can stop', async () => {
    for (const how of ['hangs', 'hangs for good']) {
      const { radio, driver } = nearby();
      radio.connects = [how, how, how];
      const opened = follow(() => driver.open());
      await run(9_999);
      expect(radio.calls).toEqual([['connect', 0]]);
      await run(60_000);
      expect([opened.code, opened.at]).toEqual(['silent', 30_800]);
      expect(opened.error.cause.message).toBe('The link to the Dot Pad took too long to open');
      radio.connects = [how];
      const again = follow(() => driver.open({ again: true }));
      await run(60_000);
      expect([again.code, again.at]).toEqual(['silent', 10_000]);
    }
  });

  it('tries again at once when the link drops while it is being opened, or while the pad is asked', async () => {
    const { pad, radio, driver } = nearby();
    const connects = () => radio.calls.filter(([what]) => what === 'connect').map(([, at]) => at);
    radio.connects = ['drops', 'works'];
    const opened = follow(() => driver.open());
    await run(1000);
    // Connected after 50 ms, dropped 20 ms later, and connected 0.4 s after that.
    expect([opened.value?.cols, connects()]).toEqual([60, [0, 470]]);

    radio.calls.length = 0;
    pad.isAwake = false;
    const asked = follow(() => driver.open());
    await run(500);
    pad.isAwake = true;
    radio.drop();
    await run(1000);
    expect([asked.value?.cols, connects()]).toEqual([60, [0, 900]]);
  });

  it('touches the two channels that carry its bytes, and never one that sets up the radio', async () => {
    for (let turn = 0; turn < CHANNELS.length; turn++) {
      const channels = [...CHANNELS.slice(turn), ...CHANNELS.slice(0, turn)];
      const { pad, radio, driver } = nearby({ channels });
      const opened = follow(() => driver.open());
      await run(200);
      expect(opened.value?.cols).toBe(60);
      await send(driver, TOP);
      expect(Object.keys(pad.shows)).toHaveLength(10);
      expect([...radio.touched].sort()).toEqual([FROM_PAD, TO_PAD]);
      expect(new Set(radio.used.map(([uuid]) => uuid))).toEqual(new Set([TO_PAD]));
    }
    // A pad that never answers is asked in every way there is.
    const { pad, radio, driver } = nearby();
    pad.isAwake = false;
    follow(() => driver.open());
    await run(10_000);
    expect([...radio.touched].sort()).toEqual([FROM_PAD, TO_PAD]);
  });

  it('is written to on the channel it talks back on, when that is the only one or the one it hears', async () => {
    const one = nearby({ channels: [[FROM_PAD, { ...WRITES, notify: true }]] });
    const opened = follow(() => one.driver.open());
    await run(200);
    expect(opened.value?.cols).toBe(60);
    await send(one.driver, TOP);
    expect(Object.keys(one.pad.shows)).toHaveLength(10);

    const other = nearby({ hearsOn: FROM_PAD });
    const heard = follow(() => other.driver.open());
    await run(1999);
    expect(other.pad.questions).toEqual([]);
    await run(200);
    expect(heard.value?.cols).toBe(60);
    await send(other.driver, TOP);
    expect(Object.keys(other.pad.shows)).toHaveLength(10);
  });

  it('is written to with a reply where the channel gives one', async () => {
    const kinds = async (properties) => {
      const { radio, driver } = nearby({ channels: [[FROM_PAD, { notify: true }], [TO_PAD, properties]] });
      follow(() => driver.open());
      await run(200);
      return [...new Set(radio.used.map(([, kind]) => kind))];
    };
    expect(await kinds(WRITES)).toEqual(['with a reply']);
    expect(await kinds({ write: true })).toEqual(['with a reply']);
    expect(await kinds({ writeWithoutResponse: true })).toEqual(['without']);
  });

  it('is asked three times what it is, a second apart, and then counts as silent', async () => {
    const { pad, radio, driver } = nearby({ channels: [[FROM_PAD, { notify: true }], [TO_PAD, WRITES]] });
    pad.isAwake = false;
    const lost = vi.fn();
    driver.on('lost', lost);
    const opened = follow(() => driver.open());
    await run(20_000);
    expect(pad.questions).toEqual([52, 1052, 2052]);
    expect([opened.code, opened.at]).toEqual(['silent', 3050]);
    expect([radio.isLinked(), lost.mock.calls.length]).toEqual([false, 0]);
  });

  it('does not take a key for the answer', async () => {
    const { pad, driver } = nearby();
    const opened = follow(() => driver.open());
    await run(53);
    pad.keys(0x0332, [0x80, 0, 0, 0]);
    await run(200);
    expect(opened.value?.cols).toBe(60);
  });

  it('cannot be used without pins for pictures, and is let go', async () => {
    const { pad, radio, driver } = nearby({}, NO_PICTURE);
    const opened = follow(() => driver.open());
    await run(20_000);
    expect([opened.code, pad.questions.length, radio.isLinked()]).toEqual(['no-picture', 1, false]);
  });

  it('opens the pad from before again, once, without the list, and not through the old link', async () => {
    const { pad, radio, driver } = await WAYS.Bluetooth().then(({ link, ...all }) => ({ ...all, radio: link }));
    radio.calls.length = 0;
    // It went silent, and its link still stands. The start of a long message is all
    // that came.
    pad.say([0xaa, 0x55, 0, 200, 0, 1, 1]);
    const again = follow(() => driver.open({ again: true }));
    await run(200);
    expect(again.value?.cols).toBe(60);
    expect(radio.calls).toEqual([
      ['disconnect', 0],
      ['connect', 0],
    ]);
    radio.connects = ['fails', 'works'];
    const once = follow(() => driver.open({ again: true }));
    await run(5000);
    expect([once.code, once.at, radio.asked.length]).toEqual(['silent', 0, 1]);
  });
});

describe('a Dot Pad by USB', () => {
  const plugged = (options) => {
    const serial = createSerial(options);
    inBrowser('serial', serial);
    return { serial, driver: createDotPad({ usb: true }) };
  };

  it('opens a port that was allowed before, and does not take another device\'s for it', async () => {
    const pad = createPad();
    const others = [{ usbVendorId: 0x0403, usbProductId: 0x6001 }, { usbVendorId: 0x2341, usbProductId: 0x6010 }, {}];
    const [port, ...rest] = [PORT, ...others].map((numbers) => createPort(pad, numbers));
    const { serial, driver } = plugged({ allowed: [...rest, port] });
    expect([driver.id, driver.name, driver.available()]).toEqual(['dot-pad-usb', 'Dot Pad', true]);
    const opened = follow(() => driver.open());
    await run(100);
    expect(opened.value).toEqual({ cols: 60, rows: 40, lineCells: 20, lineInPicture: false, minFeelMs: 0, frontKeys: true });
    expect([port.opened, serial.asked]).toEqual([[{ baudRate: 115200 }], []]);
    expect(rest.flatMap(({ opened: all }) => all)).toEqual([]);
  });

  it('asks for a port when none was allowed, and says when none was chosen', async () => {
    const port = createPort(createPad());
    const { serial, driver } = plugged({ offered: [port] });
    const opened = follow(() => driver.open());
    await run(100);
    expect(opened.value?.cols).toBe(60);
    expect(serial.asked).toEqual([{ filters: [PORT, { usbVendorId: 0x0403, usbProductId: 0x6015 }] }]);

    const none = follow(() => plugged().driver.open());
    await run(0);
    expect([none.code, none.error.cause.name]).toEqual(['nothing-chosen', 'NotFoundError']);
  });

  it('says that another program holds it when it will not open, and opens it when it is free again', async () => {
    const port = createPort(createPad());
    port.isHeld = true;
    const { driver } = plugged({ allowed: [port] });
    const opened = follow(() => driver.open());
    await run(5000);
    expect([opened.code, opened.error.cause.name, port.opened.length, opened.at]).toEqual(['busy', 'NetworkError', 3, 800]);
    const freed = follow(() => driver.open());
    setTimeout(() => (port.isHeld = false), 500);
    await run(1000);
    expect(freed.value?.cols).toBe(60);
  });

  it('forgets a port that never answers, so that the list shows the other one', async () => {
    const wrong = createPort(Object.assign(createPad(), { isAwake: false }));
    const right = createPort(createPad());
    const { serial, driver } = plugged({ offered: [wrong, right] });
    const first = follow(() => driver.open());
    await run(5000);
    expect([first.code, wrong.isOpen(), wrong.isForgotten]).toEqual(['silent', false, true]);
    const second = follow(() => driver.open());
    await run(100);
    expect([second.value?.cols, serial.asked.length]).toEqual([60, 2]);
  });

  it('says that a port does not answer in a browser that cannot forget one', async () => {
    const port = createPort(Object.assign(createPad(), { isAwake: false }));
    delete port.forget;
    const opened = follow(() => plugged({ allowed: [port] }).driver.open());
    await run(5000);
    expect([opened.code, port.isOpen()]).toEqual(['silent', false]);
  });

  it('keeps a port that only sleeps when it is opened again', async () => {
    const { pad, link: port, driver } = await WAYS.USB();
    pad.isAwake = false;
    const again = follow(() => driver.open({ again: true }));
    await run(5000);
    expect([again.code, port.isOpen(), port.isForgotten]).toEqual(['silent', false, false]);
  });

  it('comes back as the same port or as a new one, and nobody is asked', async () => {
    const pad = createPad();
    const [port, next, stranger] = [PORT, PORT, { usbVendorId: 0x0403, usbProductId: 0x6001 }].map((numbers) => createPort(pad, numbers));
    const allowed = [port];
    const { serial, driver } = plugged({ allowed });
    follow(() => driver.open());
    await run(100);
    allowed.unshift(next);
    const same = follow(() => driver.open({ again: true }));
    await run(100);
    expect([same.value?.cols, port.opened.length, next.opened.length]).toEqual([60, 2, 0]);
    // The cable was out, and the pad has a new port. The old one is let go.
    port.isOut = true;
    const other = follow(() => driver.open({ again: true }));
    await run(100);
    expect([other.value?.cols, port.isOpen(), next.isOpen()]).toEqual([60, false, true]);
    next.isOut = true;
    allowed.push(stranger);
    const gone = follow(() => driver.open({ again: true }));
    await run(5000);
    expect([gone.error?.message, gone.at, serial.asked, stranger.opened]).toEqual(['The port is gone', 0, [], []]);
  });
});

describe('a picture', () => {
  it('goes out in the same bytes by Bluetooth and by USB, and they are the right ones', async () => {
    const got = {};
    for (const [name, connect] of Object.entries(WAYS)) {
      const { pad, driver } = await connect();
      for (const frame of [TOP, { ...SQUARE, line: [0x01, 0x04, 0x40] }, BLANK]) await send(driver, frame);
      got[name] = pad.got.map(({ line, mode, cells }) => `${line} ${mode} ${hex(cells)}`);
      expect(pad.bad).toBe(0);
    }
    expect(got.USB).toEqual(got.Bluetooth);
    const blank = (line) => `${line} 0 ${hex(times(30, 0))}`;
    expect(got.USB.slice(0, 10)).toEqual([`1 0 ${hex(times(30, 0x11))}`, ...PICTURE_LINES.slice(1).map(blank)]);
    // The square is 6 pins wide from pin 10, in rows 10 to 15: the lower half of one
    // line, and all of the next.
    const at = (byte) => hex([...times(5, 0), byte, byte, byte, ...times(22, 0)]);
    expect(got.USB.slice(10)).toEqual([blank(1), `3 0 ${at(0xcc)}`, `4 0 ${at(0xff)}`, `0 128 ${hex([0x01, 0x04, 0x40, ...times(17, 0)])}`, blank(3), blank(4)]);
  });

  describe.each(Object.keys(WAYS))('by %s', (name) => {
    it('sends only the lines that changed, and all of them when it is to be whole', async () => {
      const { pad, driver } = await WAYS[name]();
      await send(driver, BLANK);
      expect(linesOf(pad)).toEqual(PICTURE_LINES);
      pad.got.length = 0;
      const same = await send(driver, BLANK);
      expect([same.at, pad.got]).toEqual([0, []]);
      await send(driver, SQUARE);
      expect(linesOf(pad)).toEqual([3, 4]);
      pad.got.length = 0;
      await send(driver, SQUARE, { whole: true });
      expect(linesOf(pad)).toEqual(PICTURE_LINES);
    });

    it('does not count on a line from before it was opened again', async () => {
      const { pad, driver } = await WAYS[name]();
      await send(driver, SQUARE);
      pad.got.length = 0;
      follow(() => driver.open({ again: true }));
      await run(200);
      await send(driver, SQUARE);
      expect(linesOf(pad)).toEqual(PICTURE_LINES);
    });

    it('fills its text line with blanks, and leaves it alone when a picture has none', async () => {
      const { pad, driver } = await WAYS[name]();
      const text = (cells) => send(driver, { ...BLANK, line: cells });
      await text(Uint8Array.from(times(20, 0x3f)));
      expect(pad.shows[0]).toEqual(times(20, 0x3f));
      pad.got.length = 0;
      await text([0x01, 0x04]);
      expect([linesOf(pad), pad.shows[0]]).toEqual([[0], [0x01, 0x04, ...times(18, 0)]]);
      await text(null);
      expect([linesOf(pad), pad.shows[0].slice(0, 2)]).toEqual([[0], [0x01, 0x04]]);
      await text([]);
      expect(pad.shows[0]).toEqual(times(20, 0));
      await text(times(25, 0x01));
      expect(pad.shows[0]).toEqual(times(20, 0x01));
    });

    it('has no text line on a pad without one, and starts at line 0 there', async () => {
      const { pad, facts, driver } = await WAYS[name](NO_TEXT);
      expect(facts.lineCells).toBe(0);
      await send(driver, { ...TOP, line: [0x3f] });
      expect(linesOf(pad)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      expect(pad.shows[0]).toEqual(times(30, 0x11));
    });

    it('is finished when every line says that its pins have stopped', async () => {
      const { pad, driver } = await WAYS[name]();
      const sent = await send(driver, BLANK);
      expect(pad.atOnce).toBe(1);
      expect(sent.at).toBe(pad.got.at(-1).at + 3 + 300);
      // The first of two lines stops last.
      pad.got.length = 0;
      let first = true;
      pad.answer = () => {
        pad.movesIn = first ? 700 : 100;
        first = false;
        return 0;
      };
      const two = await send(driver, SQUARE);
      expect(two.at).toBe(pad.got[0].at + 3 + 700);
    });

    it('is finished a second after its pins should have stopped, when the pad does not say so', async () => {
      const { pad, driver } = await WAYS[name]();
      pad.movesIn = null;
      const sent = await send(driver, SQUARE);
      expect('value' in sent).toBe(true);
      const last = pad.got.at(-1).at;
      expect(sent.at - last).toBeGreaterThanOrEqual(1800);
      expect(sent.at - last).toBeLessThan(1820);
      // What did not say it stopped is not waited for in the next picture.
      pad.movesIn = 300;
      const next = await send(driver, BLANK);
      expect(next.at).toBe(pad.got.at(-1).at + 303);
    });

    it.each([
      ['refused', 1],
      ['told to wait', 2],
      ['garbled', 3],
      ['answered with an error', 'error'],
    ])('sends a line again that was %s, when the pins before it had time to stop', async (_, code) => {
      const { pad, driver } = await WAYS[name]();
      await send(driver, BLANK);
      pad.got.length = 0;
      pad.answer = (line, count) => (count === 1 ? code : 0);
      const sent = await send(driver, SQUARE);
      expect('value' in sent).toBe(true);
      expect(linesOf(pad)).toEqual([3, 3, 4]);
      expect(pad.got[1].at - pad.got[0].at).toBeGreaterThanOrEqual(803);
      expect(pad.got[1].at - pad.got[0].at).toBeLessThan(820);
      expect(hex(pad.shows[3])).toContain('cc cc cc');
    });

    it('fails when a line is not taken three times, and says which and why', async () => {
      const { pad, driver } = await WAYS[name]();
      pad.answer = (line) => (line === 4 ? 1 : 0);
      const sent = await send(driver, BLANK);
      expect(sent.error.message).toBe('The Dot Pad did not take line 4: {"type":"answer","line":4,"result":"refused"}');
      expect(linesOf(pad)).toEqual([1, 2, 3, 4, 4, 4]);
      // It fails with the third answer, and does not wait once more.
      expect(sent.at).toBeLessThan(pad.got.at(-1).at + 20);
    });

    it('does not take the answer to another line for its own', async () => {
      const { pad, driver } = await WAYS[name]();
      pad.answer = (line) => {
        if (line !== 2) return 0;
        setTimeout(() => pad.say(message(1, 0x0201, [0])), 3);
        return null;
      };
      const sent = await send(driver, BLANK);
      expect([sent.error?.message, linesOf(pad)]).toEqual(['The Dot Pad did not take line 2: no answer', [1, 2]]);
    });

    it('fails in time when the pad stops answering, and sends that line again in any case', async () => {
      const { pad, driver } = await WAYS[name]();
      await send(driver, BLANK);
      pad.got.length = 0;
      pad.answer = (line) => (line === 4 ? null : 0);
      const sent = await send(driver, SQUARE);
      expect(sent.error.message).toBe('The Dot Pad did not take line 4: no answer');
      expect(sent.at - pad.got.at(-1).at).toBeGreaterThanOrEqual(1790);
      expect(sent.at - pad.got.at(-1).at).toBeLessThanOrEqual(1800);
      // The pad may have shown it. So the picture from before has to go out there too.
      pad.got.length = 0;
      pad.answer = () => 0;
      await send(driver, BLANK);
      expect(linesOf(pad)).toEqual([3, 4]);
    });

    it('fails at once when the link is lost, whatever it waits for, and at once ever after', async () => {
      const moments = {
        'an answer': { answer: () => null, after: 100 },
        'a busy pad': { answer: () => 2, after: 100 },
        'the pins': { answer: () => 0, movesIn: null, after: 300 },
      };
      for (const [what, { after, ...how }] of Object.entries(moments)) {
        const { pad, link, driver } = await WAYS[name]();
        Object.assign(pad, how);
        const sent = follow(() => driver.send(BLANK));
        await run(after);
        expect([what, sent]).toEqual([what, {}]);
        link.drop();
        await run(5);
        expect([what, sent.error?.message, sent.at]).toEqual([what, 'The link to the Dot Pad was lost', after]);
        // The same picture, which the pad had taken line by line.
        const next = follow(() => driver.send(BLANK));
        await run(5);
        expect([what, next.error?.message, next.at]).toEqual([what, 'There is no link to the Dot Pad', 0]);
      }
    });
  });

  it('goes over a link that takes 20 bytes at once, whether the link says so or loses the rest', async () => {
    for (const saysSo of [true, false]) {
      const { pad, link, driver } = await WAYS.Bluetooth(FACTS, { most: 20, saysSo });
      const first = await send(driver, TOP);
      expect([saysSo, 'error' in first, pad.got.length]).toEqual([saysSo, true, 0]);
      expect(first.at).toBe(saysSo ? 0 : 1800);
      link.longest = 0;
      const second = await send(driver, TOP);
      expect([saysSo, 'value' in second, link.longest, pad.bad]).toEqual([saysSo, true, 20, 0]);
      expect(hex(pad.shows[1])).toBe(hex(times(30, 0x11)));
      expect(Object.keys(pad.shows)).toHaveLength(10);
      // It stays so, also after the link was opened again.
      const again = follow(() => driver.open({ again: true }));
      await run(200);
      expect(again.value?.cols).toBe(60);
      const third = await send(driver, SQUARE);
      expect('value' in third).toBe(true);
    }
  });
});

describe.each(Object.keys(WAYS))('a Dot Pad on its own, by %s', (name) => {
  /** Connected, with a list of all it tells. */
  const telling = async () => {
    const all = await WAYS[name]();
    const told = [];
    for (const event of ['keys', 'touch', 'lost']) all.driver.on(event, (...what) => told.push([event, ...what]));
    return { ...all, told };
  };

  it('tells which keys are down, with its front keys as the six dots, until all are let go', async () => {
    const { pad, told } = await telling();
    pad.keys(0x0332, [0x80, 0, 0, 0]);
    pad.keys(0x0332, [0x90, 0, 0, 0]);
    pad.keys(0x0332, [0, 0, 0, 0]);
    await run(1);
    expect(told).toEqual([
      ['keys', ['dot2']],
      ['keys', ['dot2', 'dot5']],
      ['keys', []],
    ]);
    // The keys come in two groups, and a combination lasts until both are empty.
    told.length = 0;
    pad.keys(0x0332, [0x60, 0, 0, 0]);
    pad.keys(0x0312, [0, 0x06, 0x80, 0]);
    pad.keys(0x0332, [0, 0, 0, 0]);
    pad.keys(0x0312, [0, 0, 0, 0]);
    await run(1);
    expect(told.map(([, names]) => [...names].sort())).toEqual([
      ['dot1', 'dot4'],
      ['center', 'dot1', 'dot3', 'dot4', 'dot6'],
      ['center', 'dot3', 'dot6'],
      [],
    ]);
  });

  it('reads on when an editor fails over a key', async () => {
    const { pad, driver } = await WAYS[name]();
    // The test runner would take the error for its own.
    const runners = process.listeners('uncaughtException');
    process.removeAllListeners('uncaughtException');
    const surfaced = [];
    process.on('uncaughtException', ({ message: words }) => surfaced.push(words));
    try {
      driver.on('keys', () => {
        throw new Error('An editor failed');
      });
      pad.answer = () => {
        pad.say([...message(0, 0x0332, [0x80, 0, 0, 0]), ...message(0, 0x0332, [0, 0, 0, 0])]);
        return 0;
      };
      const sent = await send(driver, SQUARE);
      expect('value' in sent).toBe(true);
      expect(surfaced).toEqual(times(20, 'An editor failed'));
    } finally {
      process.removeAllListeners('uncaughtException');
      runners.forEach((runner) => process.on('uncaughtException', runner));
    }
  });

  it('tells once that it is lost, and lets go of the keys that were down', async () => {
    const { pad, link, told, driver } = await telling();
    pad.keys(0x0332, [0x80, 0, 0, 0]);
    await run(1);
    link.drop();
    await run(1000);
    expect(told).toEqual([
      ['keys', ['dot2']],
      ['keys', []],
      ['lost'],
    ]);
    // A key that was down then is not held in the next combination.
    const again = follow(() => driver.open({ again: true }));
    await run(200);
    expect(again.value?.cols).toBe(60);
    told.length = 0;
    pad.keys(0x0312, [0, 0x04, 0, 0]);
    await run(1);
    expect(told).toEqual([['keys', ['dot3']]]);
  });

  it('tells nothing after it told that it is lost, although its last bytes can come later', async () => {
    const { pad, link, told, driver } = await telling();
    pad.keys(0x0332, [0x80, 0, 0, 0]);
    // A cable's event can be faster than the bytes that are still in the port.
    link.drop({ byStreams: false });
    pad.keys(0x0332, [0xc0, 0, 0, 0]);
    await run(1000);
    expect(told.slice(-2)).toEqual([['keys', []], ['lost']]);
    follow(() => driver.open({ again: true }));
    await run(200);
    told.length = 0;
    pad.keys(0x0312, [0, 0x04, 0, 0]);
    await run(1);
    expect(told).toEqual([['keys', ['dot3']]]);
  });

  it('is not lost when it is closed here, and closing never fails because it is gone already', async () => {
    const { link, told, driver } = await telling();
    const isOpen = () => (name === 'USB' ? link.isOpen() : link.isLinked());
    expect(isOpen()).toBe(true);
    const closed = follow(() => driver.close());
    await run(1);
    expect([closed, isOpen(), told]).toEqual([{ value: undefined, at: 0 }, false, []]);

    const gone = await telling();
    gone.link.drop();
    const after = [follow(() => gone.driver.close()), follow(() => gone.driver.close())];
    await run(1);
    expect(after).toEqual(times(2, { value: undefined, at: 0 }));

    const unopened = follow(() => createDotPad({ usb: name === 'USB' }).close());
    await run(1);
    expect(unopened).toEqual({ value: undefined, at: 0 });
  });

  it('is not lost when it is opened again, and no key is held from before', async () => {
    const { pad, told, driver } = await telling();
    pad.keys(0x0332, [0x80, 0, 0, 0]);
    await run(1);
    const again = follow(() => driver.open({ again: true }));
    await run(500);
    pad.keys(0x0312, [0, 0x04, 0, 0]);
    await run(1);
    expect(again.value?.cols).toBe(60);
    expect(told).toEqual([
      ['keys', ['dot2']],
      ['keys', []],
      ['keys', ['dot3']],
    ]);
  });

  it('is not lost when another one, that was tried before it, goes away', async () => {
    const [before, now] = [createPad(), createPad()];
    before.isAwake = false;
    const [first, second] = [before, now].map((pad) => (name === 'USB' ? createPort(pad) : createRadio(pad)));
    if (name === 'USB') inBrowser('serial', createSerial({ offered: [first, second] }));
    else {
      const [{ device }, other] = [first, second];
      const devices = [device, other.device];
      inBrowser('bluetooth', { requestDevice: async () => devices.shift() });
    }
    const driver = createDotPad({ usb: name === 'USB' });
    const lost = vi.fn();
    const silent = follow(() => driver.open());
    await run(5000);
    const opened = follow(() => driver.open());
    await run(200);
    driver.on('lost', lost);
    expect([silent.code, opened.value?.cols]).toEqual(['silent', 60]);
    first.drop({ byStreams: false });
    await run(1);
    expect(lost).not.toHaveBeenCalled();
    second.drop();
    await run(1);
    expect(lost).toHaveBeenCalledOnce();
  });

  it('is closed for good: what it told before is told to nobody', async () => {
    const { pad, link, told, driver } = await telling();
    follow(() => driver.close());
    await run(1);
    const opened = follow(() => driver.open());
    await run(200);
    expect(opened.value?.cols).toBe(60);
    pad.keys(0x0332, [0x80, 0, 0, 0]);
    link.drop();
    await run(1);
    expect(told).toEqual([]);
  });

  /** The page's session with a pad on it that shows the square, and the states it goes through. */
  async function inSession() {
    const pad = createPad();
    const link = name === 'USB' ? createPort(pad) : createRadio(pad);
    if (name === 'USB') inBrowser('serial', createSerial({ allowed: [link] }));
    else inBrowser('bluetooth', link);
    const session = createSession();
    const states = [];
    session.subscribe(({ status }) => states.at(-1) !== status && states.push(status));
    const connected = follow(() => session.connect(createDotPad({ usb: name === 'USB' })));
    await run(200);
    expect(connected.value?.cols).toBe(60);
    const editor = session.attach();
    editor.show(SQUARE);
    await run(10_000);
    return { pad, session, editor, states };
  }

  it('gets a new line of braille as one message, and no line of the picture with it', async () => {
    const { pad, editor } = await inSession();
    pad.got.length = 0;
    editor.write(Promise.resolve([0x01, 0x04, 0x3f]));
    await run(5000);
    expect(linesOf(pad)).toEqual([0]);
    expect(pad.shows[0]).toEqual([0x01, 0x04, 0x3f, ...times(17, 0)]);
    // It stays there under the next picture.
    editor.show(BLANK);
    await run(5000);
    expect(linesOf(pad)).toEqual([0, 3, 4]);
  });

  it('brings the page\'s session back to the whole picture after three refusals', async () => {
    const { pad, session, states } = await inSession();
    // Line 3 is refused six times, which is two whole sends. Then the pad is itself again.
    let left = 6;
    pad.answer = (line) => (line === 3 && left-- > 0 ? 1 : 0);
    pad.got.length = 0;
    pad.shows = {};
    session.redraw();
    await run(20_000);
    expect(states).toEqual(['connecting', 'ready', 'lost', 'ready']);
    // The line of braille as well, or what another program wrote there would stay.
    expect(linesOf(pad)).toEqual([1, 2, 3, 3, 3, 1, 2, 3, 3, 3, ...PICTURE_LINES, 0]);
    expect(Object.keys(pad.shows)).toHaveLength(11);
    const off = follow(() => session.disconnect());
    await run(20_000);
    expect('value' in off).toBe(true);
    expect(Object.values(pad.shows).flat().every((cell) => cell === 0)).toBe(true);
    expect(states.at(-1)).toBe('off');
  });
});

it('says so when a USB port will not close', async () => {
  const { link, driver } = await WAYS.USB();
  const error = failure('NetworkError', 'The port did not close.');
  link.close = () => Promise.reject(error);
  const closed = follow(() => driver.close());
  await run(1);
  expect(closed.error).toBe(error);
});

it('hears a loss by USB from the streams alone, and from the event alone', async () => {
  for (const how of [{ byEvent: false }, { byStreams: false }]) {
    const { link, driver } = await WAYS.USB();
    const lost = vi.fn();
    driver.on('lost', lost);
    const sent = follow(() => driver.send(BLANK));
    link.drop(how);
    await run(1);
    expect([how, lost.mock.calls.length]).toEqual([how, 1]);
    // What the browser said comes with it, if it said something.
    const said = how.byStreams === false ? undefined : 'The device has been lost.';
    expect([how, sent.error?.message, sent.error?.cause?.message]).toEqual([how, 'The link to the Dot Pad was lost', said]);
    const closed = follow(() => driver.close());
    await run(1);
    expect([how, closed, link.isOpen(), link.isFlushed]).toEqual([how, { value: undefined, at: 0 }, false, false]);
  }
});
