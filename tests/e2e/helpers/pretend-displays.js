/**
 * Pretend braille dot displays for tests in a real browser. Each stands where the browser
 * would give a page the real one, answers as the open drivers for it say, and keeps every
 * picture it is sent. What they prove is what the page does, never what a hand feels.
 *
 * Call one before the first navigation. It is there after a reload as well, and what the
 * browser would remember of it is remembered then.
 *
 * @license GPL-3.0-or-later
 */

/** Runs in the page: a Dot Pad in the air, 60 x 40 pins in ten lines and a text line. */
function putDotPad() {
  const [SERVICE, TO_PAD, FROM_PAD] = [
    'fe7d-4ae5-8fa9-9fafd205e455',
    '8841-43f4-a8d4-ecbe34729bb3',
    '1e4d-4bd9-ba61-23c647249616',
  ].map((end) => `49535343-${end}`);
  // The answer of a real Dot Pad X: ten lines of 30 cells, and one text line of 20. It says
  // that each takes 3.6 s, although its pins stop after 0.3 to 0.7 s.
  const FACTS = [0xc6, 1, 26, 4, 1, 20, 0, 36, 10, 30, 0, 36];
  const kept = (window.__dotPad = { lists: 0, isOpen: false, bad: 0, pictures: [], changedAt: 0, text: [] });
  const lines = Array.from({ length: 10 }, () => new Array(30).fill(0));
  const refuse = (name, message) => {
    throw new DOMException(message, name);
  };
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));

  /** The pins as they stand. The left column of a cell is bits 0 to 3, the right one 4 to 7. */
  kept.pins = () =>
    Array.from({ length: 40 }, (_, y) =>
      Array.from({ length: 60 }, (_, x) => {
        const bit = (y % 4) + (x % 2 ? 4 : 0);
        return (lines[y >> 2][x >> 1] >> bit) & 1 ? '#' : '.';
      }).join('')
    );
  const keep = () => {
    kept.changedAt = Math.round(performance.now());
    kept.pictures.push({ at: kept.changedAt, pins: kept.pins() });
  };
  /** Its line of braille, one number for each cell, with dots 1 to 8 as bits 0 to 7. */
  kept.line = () => kept.text;

  const sum = (bytes) => bytes.reduce((all, byte) => all ^ byte, 0xa5);
  let say = () => {};
  const answer = (ms, line, command, data = []) => {
    const body = [line, command >> 8, command & 255, 0, ...data];
    setTimeout(() => say([0xaa, 0x55, 0, body.length + 1, ...body, sum(body)]), ms);
  };

  let held = [];
  function take(bytes) {
    held.push(...bytes);
    while (held.length >= 4 && held.length >= 4 + held[3]) {
      const packet = held.splice(0, 4 + held[3]);
      const [line, high, low, mode, , ...rest] = packet.slice(4);
      if (packet[0] !== 0xaa || packet[1] !== 0x55 || sum(packet.slice(4)) !== 0) {
        kept.bad++;
      } else if (((high << 8) | low) === 0x0110) {
        answer(3, 0, 0x0111, FACTS);
      } else {
        const cells = rest.slice(0, -1);
        if (mode === 0x80) kept.text = cells;
        else lines[line - 1] = cells;
        if (mode !== 0x80) keep();
        answer(3, line, 0x0201, [0]);
        answer(300, line, 0x0202);
      }
    }
  }

  // Its keys by the dots they stand for: the message that tells of each, and its two bytes.
  const KEYS = {
    1: [0x0332, 0x40, 0],
    2: [0x0332, 0x80, 0],
    3: [0x0312, 0, 0x04],
    4: [0x0332, 0x20, 0],
    5: [0x0332, 0x10, 0],
    6: [0x0312, 0, 0x02],
  };
  /** The keys for these dots are down now. Each of its two groups that has changed tells so. */
  let down = { 0x0332: [0, 0], 0x0312: [0, 0] };
  kept.hold = (dots) => {
    const next = { 0x0332: [0, 0], 0x0312: [0, 0] };
    for (const dot of dots) {
      const [group, first, second] = KEYS[dot];
      next[group] = [next[group][0] | first, next[group][1] | second];
    }
    for (const group of [0x0332, 0x0312]) {
      if (String(next[group]) !== String(down[group])) answer(1, 0, group, [...next[group], 0, 0]);
    }
    down = next;
  };

  const gatt = { connected: false };
  let isBusy = false;
  const channel = (uuid, properties, hear) => {
    const one = { uuid, properties, oncharacteristicvaluechanged: null };
    // One write at a time, as Chromium has it.
    one.writeValueWithResponse = async (value) => {
      if (!gatt.connected) refuse('NetworkError', 'GATT Server is disconnected.');
      if (isBusy) refuse('NetworkError', 'GATT operation already in progress.');
      isBusy = true;
      const bytes = [...new Uint8Array(value.buffer, value.byteOffset, value.byteLength)];
      await wait(2);
      hear(bytes);
      isBusy = false;
    };
    one.startNotifications = async () => {
      say = (bytes) => {
        const target = { value: new DataView(Uint8Array.from(bytes).buffer) };
        if (gatt.connected) one.oncharacteristicvaluechanged?.({ target });
      };
    };
    return one;
  };
  const device = { name: 'DotPad320A-0000', gatt, ongattserverdisconnected: null };
  gatt.connect = async () => {
    await wait(20);
    kept.isOpen = gatt.connected = true;
    return {
      getPrimaryService: async (uuid) => {
        if (uuid !== SERVICE) refuse('NotFoundError', 'No Services matching UUID found in Device.');
        const both = { write: true, writeWithoutResponse: true };
        return {
          getCharacteristics: async () => [
            channel(FROM_PAD, { ...both, notify: true }, () => {}),
            channel(TO_PAD, both, take),
          ],
        };
      },
    };
  };
  gatt.disconnect = () => {
    if (!gatt.connected) return;
    kept.isOpen = gatt.connected = false;
    device.ongattserverdisconnected?.(new Event('gattserverdisconnected'));
  };
  /** It is switched off, and its pins go down. */
  kept.drop = () => {
    lines.forEach((line) => line.fill(0));
    kept.text = [];
    gatt.disconnect();
  };

  const bluetooth = {
    getAvailability: async () => true,
    async requestDevice() {
      if (!navigator.userActivation.isActive)
        refuse('SecurityError', 'Must be handling a user gesture to show a permission request.');
      kept.lists++;
      return device;
    },
  };
  Object.defineProperty(navigator, 'bluetooth', { value: bluetooth, configurable: true });
}

/** Runs in the page: a Monarch on a cable, 96 x 40 pins in one report. */
function putMonarch() {
  const ALLOWED = 'pretend-monarch-allowed';
  const kept = (window.__monarch = { lists: 0, isOpen: false, bad: 0, pictures: [], changedAt: 0 });
  let cells = new Uint8Array(480);
  const refuse = (name, message) => {
    throw new DOMException(message, name);
  };

  /** Every pin as it stands, in the order of braille dots: 1 2 3 7 down, then 4 5 6 8. */
  const allPins = () =>
    Array.from({ length: 40 }, (_, y) =>
      Array.from({ length: 96 }, (_, x) => {
        const bit = [0, 1, 2, 6, 3, 4, 5, 7][(y % 4) + (x % 2 ? 4 : 0)];
        return (cells[(y >> 2) * 48 + (x >> 1)] >> bit) & 1 ? '#' : '.';
      }).join('')
    );
  /** The picture, without the braille below it. */
  kept.pins = () => allPins().slice(0, 36);
  /** The braille in the last three rows, in cells of 2 x 3 pins with one pin between them. */
  kept.line = () => {
    const rows = allPins().slice(37);
    const dots = (at) => [0, 1, 2, 3, 4, 5].filter((dot) => rows[dot % 3][3 * at + (dot > 2 ? 1 : 0)] === '#');
    return Array.from({ length: 32 }, (_, at) => dots(at).reduce((all, dot) => all | (1 << dot), 0));
  };

  const report = (reportId, reportSize, reportCount) => ({ reportId, items: [{ reportSize, reportCount }] });
  const device = {
    vendorId: 0x1c71,
    productId: 0xd110,
    productName: 'Pretend Monarch',
    opened: false,
    oninputreport: null,
    collections: [
      {
        usagePage: 0x41,
        usage: 1,
        inputReports: [report(0x20, 1, 24), report(0x40, 16, 1)],
        outputReports: [report(0x21, 1, 3840)],
        featureReports: [],
        children: [],
      },
    ],
    async open() {
      if (device.opened) refuse('InvalidStateError', 'The device is already open.');
      kept.isOpen = device.opened = true;
    },
    async close() {
      kept.isOpen = device.opened = false;
    },
    async sendReport(id, data) {
      if (!device.opened) refuse('InvalidStateError', 'The device must be opened first.');
      cells = Uint8Array.from(data);
      const [above, ...rows] = allPins().slice(36);
      const isApart = !above.includes('#') && rows.every((row) => [...row].every((pin, x) => x % 3 < 2 || pin === '.'));
      if (id !== 0x21 || data.length !== 480 || !isApart) kept.bad++;
      kept.changedAt = Math.round(performance.now());
      kept.pictures.push({ at: kept.changedAt, pins: kept.pins() });
    },
  };

  /** The keys for these dots are down now. Dot 1 is the lowest bit. */
  kept.hold = (dots) => {
    const bits = [...dots].reduce((all, dot) => all | (1 << (dot - 1)), 0);
    device.oninputreport?.({ reportId: 0x20, data: new DataView(Uint8Array.of(bits, 0, 0).buffer), device });
  };
  /** A finger is on this pin now, [x, y], or on none. The display tells of its own braille cells too. */
  kept.touch = (pin) => {
    const at = pin ? pin[1] * 96 + pin[0] + 1 : 0;
    for (const [reportId, ...bytes] of [
      [0x40, at & 255, at >> 8],
      [0x41, pin ? 1 : 0],
    ])
      device.oninputreport?.({ reportId, data: new DataView(Uint8Array.from(bytes).buffer), device });
  };

  const hid = new EventTarget();
  const allowed = () => (sessionStorage.getItem(ALLOWED) ? [device] : []);
  hid.getDevices = async () => allowed();
  hid.requestDevice = async () => {
    if (!navigator.userActivation.isActive)
      refuse('SecurityError', 'Must be handling a user gesture to show a permission request.');
    kept.lists++;
    sessionStorage.setItem(ALLOWED, 'yes');
    return allowed();
  };
  /** Its cable is pulled out, and its pins go down. */
  kept.drop = () => {
    cells = new Uint8Array(480);
    kept.isOpen = device.opened = false;
    hid.dispatchEvent(Object.assign(new Event('disconnect'), { device }));
  };
  Object.defineProperty(navigator, 'hid', { value: hid, configurable: true });
}

/**
 * What a test can ask of a display. The pins are rows from the top, '#' for one that is
 * up and '.' for one that is down.
 */
const inPage = (page, name) => ({
  /** The pins as they stand now. */
  pins: () => page.evaluate((key) => window[key].pins(), name),
  /** The cells of its line of braille up to the last one that is not blank. */
  line: () =>
    page.evaluate((key) => {
      const cells = window[key].line();
      return cells.slice(0, cells.findLastIndex((cell) => cell) + 1);
    }, name),
  /** What the pins looked like after each message that changed them, {at, pins}, at in ms. */
  pictures: () => page.evaluate((key) => window[key].pictures, name),
  /** The pictures that stood still for a second or more, which is what a hand can feel. */
  felt: () =>
    page.evaluate((key) => {
      const { pictures } = window[key];
      const stood = ({ at }, k) => (pictures[k + 1]?.at ?? performance.now()) - at >= 1000;
      return pictures.filter(stood).map(({ pins }) => pins);
    }, name),
  forget: () => page.evaluate((key) => void (window[key].pictures.length = 0), name),
  /** For how long no message has changed the pins, in ms. */
  quietFor: () => page.evaluate((key) => performance.now() - window[key].changedAt, name),
  /** Whether a page has it open, how often the browser's list was shown, and how many messages made no sense. */
  state: () =>
    page.evaluate((key) => {
      const { isOpen, lists, bad } = window[key];
      return { isOpen, lists, bad };
    }, name),
  drop: () => page.evaluate((key) => window[key].drop(), name),
  /** Presses the keys for these dots one after the other, and lets go of them the same way. */
  press: async (dots) => {
    for (let n = 1; n <= dots.length; n++)
      await page.evaluate(([key, now]) => window[key].hold(now), [name, dots.slice(0, n)]);
    for (let n = 1; n <= dots.length; n++)
      await page.evaluate(([key, now]) => window[key].hold(now), [name, dots.slice(n)]);
  },
  /** A finger comes down, goes over these pins, [x, y], and goes up again, all in so many ms. */
  finger: (pins, ms) =>
    page.evaluate(
      async ([key, pins, ms]) => {
        for (const pin of pins) {
          window[key].touch(pin);
          await new Promise((done) => setTimeout(done, ms / pins.length));
        }
        window[key].touch(null);
      },
      [name, pins, ms]
    ),
});

/** @param {import('@playwright/test').Page} page */
export async function pretendDotPad(page) {
  await page.addInitScript(putDotPad);
  return inPage(page, '__dotPad');
}

/** @param {import('@playwright/test').Page} page */
export async function pretendMonarch(page) {
  await page.addInitScript(putMonarch);
  return inPage(page, '__monarch');
}
