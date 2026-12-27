/**
 * A Dot Pad, by Bluetooth or by USB. The packets are the same both ways. How it is
 * found, opened and lost is not, so each way has that to itself.
 *
 * A picture goes out line by line, and only the lines that changed. The pad says of
 * each whether it took it, and later that its pins have stopped. A pad can be
 * switched off or carried away at any moment, often without a word, so nothing here
 * waits for ever.
 *
 * The numbers are from the open drivers for it (NVDA, BRLTTY, raff/dotpad) and from
 * the maker of its radio. How a link ends was read in Chromium's source.
 *
 * @license GPL-3.0-or-later
 */

import { DotDisplayError } from './session.js';
import {
  BOARD_FACTS,
  PICTURE_CELLS,
  SHOW_LINE,
  TEXT_CELLS,
  createDotPadReader,
  dotPadLines,
  dotPadPacket,
} from './wire.js';

/**
 * The two channels of its radio that carry the pad's bytes. The radio can have
 * others that take bytes as well. They set it up, and one writes into its memory, so
 * a channel is never chosen by what it can do.
 */
const SERVICE = '49535343-fe7d-4ae5-8fa9-9fafd205e455';
const TO_PAD = '49535343-8841-43f4-a8d4-ecbe34729bb3';
const FROM_PAD = '49535343-1e4d-4bd9-ba61-23c647249616';

/** The chips in its USB port. The open drivers know the first, and not the second. */
const PORTS = [
  { usbVendorId: 0x0403, usbProductId: 0x6010 },
  { usbVendorId: 0x0403, usbProductId: 0x6015 },
];
const BAUD = 115200;

/** How often a link is tried, the pause between two tries, and how long one takes at most, in ms. */
const TRIES = 3;
const PAUSE = 400;
const OPENING = 10_000;
/** How often a pad is asked what it is, and how long an answer takes at most, in ms. */
const QUESTIONS = 3;
const ANSWER = 1000;
/** How often a line is sent that the pad does not take. */
const GOES = 3;
/** What every Bluetooth link takes at once, in bytes. Many take a whole packet. */
const SMALL = 20;

/** The six keys at its front stand for the six dots of a braille keyboard. */
const DOTS = {
  f2: 'dot1',
  f1: 'dot2',
  panLeft: 'dot3',
  f3: 'dot4',
  f4: 'dot5',
  panRight: 'dot6',
};

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** What a promise gives, or undefined when it takes longer than this. */
const within = (ms, promise) => Promise.race([promise, pause(ms)]);

/**
 * Each way to a pad has the same parts:
 *   - choose(again) finds it. With `again` it is the one from before, and nobody is
 *     asked
 *   - open({hear, lose}) gives the functions that write bytes to it, the best first.
 *     From then on hear(bytes) is told what it sends, and lose() that it is gone
 *   - close() closes what is open, whole or half. It can be called at any time
 *   - closedMeans is what is most likely wrong when it does not open
 * Bluetooth has isThere() as well, whether the computer can do it at all.
 */
function overBluetooth() {
  let device = null;

  return {
    // It was switched off or carried away.
    closedMeans: 'silent',

    async choose(again) {
      if (again) return;
      device = await navigator.bluetooth.requestDevice({
        filters: [{ namePrefix: 'DotPad' }],
        optionalServices: [SERVICE],
      });
    },

    isThere: () => navigator.bluetooth.getAvailability(),

    async open({ hear, lose }) {
      // A link can drop while it is being opened. Then the calls below may never end.
      device.ongattserverdisconnected = () => lose();
      const server = await device.gatt.connect();
      const service = await server.getPrimaryService(SERVICE);
      const channels = await service.getCharacteristics();
      const [toPad, fromPad] = [TO_PAD, FROM_PAD].map((uuid) =>
        channels.find((channel) => channel.uuid === uuid)
      );
      fromPad.oncharacteristicvaluechanged = ({ target: { value } }) =>
        hear(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
      await fromPad.startNotifications();
      return [toPad, fromPad]
        .filter(
          (channel) =>
            channel?.properties.write ||
            channel?.properties.writeWithoutResponse
        )
        .map(
          (channel) => (bytes) =>
            channel.properties.write
              ? channel.writeValueWithResponse(bytes)
              : channel.writeValueWithoutResponse(bytes)
        );
    },

    async close() {
      if (!device) return;
      device.ongattserverdisconnected = null;
      device.gatt.disconnect();
    },
  };
}

function overUsb() {
  let port = null;
  let writer = null;
  let reading = null;
  let stop = null;

  const isDotPad = (one) => {
    const { usbVendorId, usbProductId } = one.getInfo();
    return PORTS.some(
      (known) =>
        known.usbVendorId === usbVendorId && known.usbProductId === usbProductId
    );
  };

  return {
    // Another program holds it.
    closedMeans: 'busy',

    async choose(again) {
      const known = (await navigator.serial.getPorts()).filter(isDotPad);
      // A pad whose cable was out can come back as a new port.
      if (!known.includes(port)) [port] = known;
      if (!port && again) throw new Error('The port is gone');
      port ??= await navigator.serial.requestPort({ filters: PORTS });
    },

    async open({ hear, lose }) {
      await port.open({ baudRate: BAUD });
      port.ondisconnect = () => lose();
      writer = port.writable.getWriter();
      stop = new AbortController();
      // Stopping this only lets go of the stream. To cancel it as well would flush the
      // port in Chromium, and the port can be gone by then.
      reading = port.readable
        .pipeTo(new WritableStream({ write: hear }), {
          signal: stop.signal,
          preventCancel: true,
        })
        .catch(lose);
      return [(bytes) => writer.write(bytes)];
    },

    async close() {
      if (!port) return;
      port.ondisconnect = null;
      // A port closes only when nobody holds its two streams.
      writer?.releaseLock();
      stop?.abort();
      await reading;
      try {
        await port.close();
      } catch (error) {
        // It never opened, or it closed by itself when its cable was pulled out.
        if (error.name !== 'InvalidStateError') throw error;
      }
    },

    /**
     * A pad can have two ports, and a kept one that is the wrong one would hide the
     * other. An older browser cannot do this.
     */
    forget: () => port.forget?.(),
  };
}

/**
 * A Dot Pad for the session, whose header says what it asks of a driver.
 *
 * @param {{usb?: boolean}} [options] - By USB, or else by Bluetooth
 */
export function createDotPad({ usb = false } = {}) {
  const way = usb ? overUsb() : overBluetooth();
  let listeners = {};
  let isUp = false;
  let board = null;

  // How bytes get to the pad, and how many at once.
  let write = null;
  let size = Infinity;

  // What is waited for, {isIt, done, fail}. It is one thing at a time.
  let wait = null;

  // The cells of each line as the pad took them, the lines whose pins may still move,
  // and the names of the keys held down, by group.
  const taken = new Map();
  const moving = new Set();
  const held = new Map();

  // After the bytes at hand are read: what an editor does with a key must not hold up
  // the message behind it.
  const tell = (event, ...what) =>
    queueMicrotask(() => listeners[event]?.(...what));

  function hear(message) {
    // The last bytes can come after the link is known to be lost.
    if (!isUp) return;
    if (message.type === 'keys') {
      held.set(message.group, message.keys);
      const names = [...held.values()].flat();
      tell(
        'keys',
        names.map((name) => DOTS[name] ?? name)
      );
    }
    if (message.type === 'moved') moving.delete(message.line);
    if (wait.isIt(message)) wait.done(message);
  }

  function end() {
    isUp = false;
    // From here on nobody knows what a line shows, or hears a key being let go.
    taken.clear();
    held.clear();
    tell('keys', []);
  }

  function lose(cause) {
    if (!isUp) return;
    end();
    wait.fail(new Error('The link to the Dot Pad was lost', { cause }));
    tell('lost');
  }

  async function letGo() {
    if (isUp) end();
    await way.close();
  }

  /** The first message that `isIt` knows. It fails as soon as the link is lost. */
  const until = (isIt) =>
    new Promise((done, fail) => {
      wait = { isIt, done, fail };
      if (!isUp) fail(new Error('There is no link to the Dot Pad'));
    });

  async function put(packet) {
    for (let at = 0; at < packet.length; at += size) {
      await write(packet.slice(at, at + size));
    }
  }

  /** Sends a packet and gives the message that answers it. */
  async function ask(packet, isIt) {
    // An answer can come before the bytes count as written, so both begin together. The
    // next packet waits for both, because a Bluetooth link does one thing at a time.
    const [answer] = await Promise.all([until(isIt), put(packet)]);
    return answer;
  }

  /** Opens the link and asks the pad what it is. */
  async function begin() {
    isUp = true;
    const reader = createDotPadReader(hear);
    const ways = await within(
      OPENING,
      Promise.race([way.open({ hear: reader.push, lose }), until(() => false)])
    );
    if (!ways) throw new Error('The link to the Dot Pad took too long to open');
    const question = dotPadPacket({ line: 0, command: BOARD_FACTS });
    for (let go = 1; go <= QUESTIONS; go++) {
      // One open project writes to the channel that the pad talks back on.
      write = go < QUESTIONS ? ways[0] : ways.at(-1);
      board = await within(
        ANSWER,
        ask(question, ({ type }) => type === 'board')
      );
      if (board) break;
    }
    if (!board) throw new DotDisplayError('silent');
    if (!board.cols) throw new DotDisplayError('no-picture');
  }

  /** Sends a line until the pad takes it. */
  async function sendLine({ line, mode, cells }) {
    const packet = dotPadPacket({ line, command: SHOW_LINE, mode, cells });
    const isAnswer = (message) =>
      message.type === 'error' ||
      (message.type === 'answer' && message.line === line);
    // From here until it is taken, nobody knows what the line shows.
    taken.delete(line);
    moving.add(line);
    for (let go = 1; ; go++) {
      const answer = await within(
        board.refreshMs + ANSWER,
        ask(packet, isAnswer)
      );
      if (answer?.result === 'accepted') break;
      if (!answer || go === GOES) {
        const why = answer ? JSON.stringify(answer) : 'no answer';
        throw new Error(`The Dot Pad did not take line ${line}: ${why}`);
      }
      // It may be busy with pins that still move.
      await within(
        board.refreshMs,
        until(() => false)
      );
    }
    taken.set(line, String(cells));
  }

  return {
    id: usb ? 'dot-pad-usb' : 'dot-pad',
    name: 'Dot Pad',
    pulses: Infinity,

    /** Whether this browser can reach it. */
    available: () => Boolean(navigator[usb ? 'serial' : 'bluetooth']),

    async open({ again = false } = {}) {
      // A pad can go silent while its link stands. A new pad is asked for at once,
      // because the browser shows its list only just after a press.
      if (again) await letGo();
      try {
        await way.choose(again);
      } catch (error) {
        if (error.name !== 'NotFoundError') throw error;
        // Without Bluetooth the browser says the same as when its list was closed.
        const isThere = !way.isThere || (await way.isThere());
        const code = isThere ? 'nothing-chosen' : 'no-bluetooth';
        throw new DotDisplayError(code, { cause: error });
      }
      // The session makes the tries for a pad that it lost.
      for (let go = again ? TRIES : 1; ; go++) {
        try {
          await begin();
          break;
        } catch (error) {
          await letGo();
          if (error.code === 'silent' && !again) await way.forget?.();
          if (error instanceof DotDisplayError) throw error;
          if (go === TRIES) {
            throw new DotDisplayError(way.closedMeans, { cause: error });
          }
        }
        await pause(PAUSE);
      }
      const { cols, rows, lineCells } = board;
      return {
        cols,
        rows,
        lineCells,
        lineInPicture: false,
        // It says when its pins have stopped. The time that it gives for that is far too
        // long: a real one says 3.6 s and needs 0.3 to 0.7.
        minFeelMs: 0,
        frontKeys: true,
      };
    },

    async send({ pins, line }, { whole = false } = {}) {
      const lines = dotPadLines(pins, board).map((cells, at) => ({
        line: board.firstPictureLine + at,
        mode: PICTURE_CELLS,
        cells,
      }));
      if (line && board.lineCells) {
        // Cells that are not sent would keep the end of a longer text.
        const cells = Array.from(
          { length: board.lineCells },
          (_, at) => line[at] ?? 0
        );
        lines.push({ line: 0, mode: TEXT_CELLS, cells });
      }
      moving.clear();
      try {
        for (const job of lines) {
          if (whole || taken.get(job.line) !== String(job.cells)) {
            await sendLine(job);
          }
        }
        if (moving.size) {
          await within(
            board.refreshMs + ANSWER,
            until(() => !moving.size)
          );
        }
      } catch (error) {
        // The link may take only a little at once. Not every link says so.
        size = SMALL;
        throw error;
      }
    },

    async close() {
      listeners = {};
      await letGo();
    },

    on(event, fn) {
      listeners[event] = fn;
    },
  };
}
