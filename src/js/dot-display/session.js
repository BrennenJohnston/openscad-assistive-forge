/**
 * The page's one connection to a braille dot display: which picture goes to the
 * pins, and when. It knows nothing of shapes and nothing of bytes.
 *
 * Pins are slow, and hands are lifted while they move. So one picture is on its way
 * at a time, only the newest one waits, and a picture that stands on the pins
 * already is not sent again. A shape is pointed out by a pulse: two pictures in
 * turn, each left standing long enough to be felt. However a pulse ends, it ends on
 * a true picture.
 *
 * The connection belongs to the page and not to an editor, because an editor is
 * built anew whenever a setting changes. An editor attaches, and only the one that
 * attached last draws and hears the display's keys: nobody can feel what a key does
 * in another one.
 *
 *   - a frame is {pins, line}: a picture, and the cells of its line of braille. An
 *     editor gives the two apart, because a line can be new when the picture is not
 *   - a driver is a display: {name, pulses, open, send, close, on}. open({again})
 *     gives its facts, {cols, rows, lineCells, lineInPicture, minFeelMs, frontKeys}, and with
 *     `again` it asks nobody. send(frame, {whole}) is done when the pins have
 *     stopped. With `whole` it sends every pin and not only those that changed. Both
 *     end by themselves, one way or the other. on(event, fn) sets the one listener
 *     for keys, touch or lost. A touch is a pin that a finger has pressed and let go,
 *     and a link that the driver closed is not lost
 *   - a copy is the pins drawn on the page: {facts, pulses, draw}
 *
 * @license GPL-3.0-or-later
 */

/** How long nothing new may come before a pulse or a moved view is drawn, in ms. */
const QUIET = 400;
/** How long a picture stands before the pulse goes on, in ms. */
const FEEL = 2000;
/** How long a picture waits for the line that is asked for with it, in ms. */
const WRITING = 150;
/** How often a lost display is opened again, and the pause before each time, in ms. */
const TRIES = 3;
const PAUSE = 400;

/** Why a display could not be connected. */
export class DotDisplayError extends Error {
  /**
   * @param {'nothing-chosen'|'no-bluetooth'|'busy'|'no-picture'|'silent'} code
   * @param {{cause?: unknown}} [options] - What the browser said, if it did
   */
  constructor(code, options) {
    super(`Braille dot display: ${code}`, options);
    this.name = 'DotDisplayError';
    this.code = code;
  }
}

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

const isSameList = (a, b) =>
  a === b ||
  (a?.length === b?.length && !!a?.every((value, at) => value === b[at]));

/**
 * One connection. The page shares the one that dotDisplay() gives.
 *
 * Its `state` is {status, name, facts, pulses, holding, moving, reason}:
 *   - status is off, connecting, ready or lost. reason is gave-up when it is off
 *     because a lost display did not come back, and null otherwise
 *   - facts are those of the display, or of a copy on the page when no display is
 *     connected, and null when there is nothing to draw on. When they change, what
 *     was drawn is forgotten, and every picture has to be made anew
 *   - pulses is how often a shape goes down and up on it
 *   - moving is true from the first picture of a pulse until it ends
 */
export function createSession() {
  let state = {
    status: 'off',
    name: null,
    facts: null,
    pulses: 0,
    holding: false,
    moving: false,
    reason: null,
  };
  const listeners = new Set();
  const copies = new Set();
  let driver = null;
  let owner = null;
  let feel = FEEL;

  // The queue. A job is {frame, play, whole, twice, beat}. `current` is the one that
  // was sent last, `sent` its frame with the line, and `isThere` says that it stands on
  // the pins.
  let waiting = null;
  let current = null;
  let sent = null;
  let isThere = false;
  let working = null;

  // The line of braille under every picture, the promise of a newer one, and another
  // promise that ends when a picture need not wait for it any longer.
  let line = [];
  let coming = null;
  let inTime = null;

  // The link.
  let isBroken = false;
  let isClosing = false;
  let tries = 0;
  let trouble = null;

  // The pulse asked for last, and what is played: {turns, step, isShowing, isOwed}.
  // `isShowing` is for a picture that is still to come and is felt before the pulse.
  // `isOwed` is for a pulse that waits until the page is seen again.
  let pulse = null;
  let play = null;
  // While it runs, a picture is to come.
  let timer = null;

  function change(next) {
    if (Object.keys(next).every((key) => next[key] === state[key])) return;
    state = { ...state, ...next };
    listeners.forEach((fn) => fn(state));
  }

  function never() {
    clearTimeout(timer);
    timer = null;
  }

  function later(ms, then) {
    never();
    timer = setTimeout(() => {
      timer = null;
      then();
    }, ms);
  }

  const draw = (copy, { frame, beat }) =>
    copy.draw(frame, { ...state.facts, beat });

  /** Makes a job the next one, in place of one that still waits. */
  function put(job) {
    waiting = job;
    work();
  }

  function work() {
    working ??= run();
  }

  /** Does what is to be done, one thing at a time, until nothing is left. */
  async function run() {
    // Several changes in one turn of the page make one picture.
    await null;
    try {
      while (isBroken || waiting || isClosing) {
        if (isBroken) await comeBack();
        else if (waiting) await send();
        else await close(null);
      }
    } finally {
      working = null;
    }
  }

  async function send() {
    if (!waiting.frame.line) {
      // The words of a change come with it, and not after all its pins have moved.
      await inTime;
      // Meanwhile another picture may have come, or none may be wanted any more.
      if (!waiting || isBroken) return;
    }
    const job = waiting;
    const { pins } = job.frame;
    const frame = { pins, line: job.frame.line ?? line };
    const doMove = !isThere || job.whole || !isSameList(pins, sent.pins);
    const isSame = !doMove && isSameList(frame.line, sent.line);
    waiting = null;
    current = job;
    sent = frame;
    copies.forEach((copy) => draw(copy, job));
    if (driver && !isSame) {
      const whole = job.whole || !isThere;
      const attempt = () => driver.send(frame, { whole });
      isThere = false;
      try {
        // Once more, because one lost message is not yet a lost display.
        await attempt().catch(attempt);
      } catch (error) {
        lose(error);
        return;
      }
      tries = 0;
      // Another display may have taken its place by now.
      if (current !== job) return;
    }
    isThere = true;
    goOn(job, doMove);
  }

  /** What comes after a picture that is there. `didMove` is false for a new line alone. */
  function goOn(job, didMove) {
    // Otherwise something else has been asked for since, and may still wait for quiet.
    if (job.play === play) {
      if (job.twice) waiting = { ...job, twice: false, whole: true };
      const isNew = didMove || play.isShowing;
      play.isShowing = false;
      if (!pictureAt(play.step)) change({ moving: false });
      else if (isNew) later(Math.max(feel, state.facts.minFeelMs), beat);
      // Its time was over while the line was on its way.
      else if (!timer) beat();
    }
    showLine();
  }

  /**
   * Shows a new line under the picture that is there, unless another picture is to come.
   * A display that draws its line with its pins moves them all for it, so there the line
   * waits for the next beat as well.
   */
  function showLine() {
    // With its pins lowered for good, a display has a blank line of its own.
    if (!isThere || waiting || current.frame.line) return;
    if (isSameList(line, sent.line)) return;
    if (timer && state.facts.lineInPicture) return;
    put({ ...current, whole: false });
  }

  /** Makes these cells the line as soon as they are known. */
  function write(cells) {
    const mine = cells.then((known) => {
      // Those of an older sentence can come later than those of a newer one.
      if (coming !== mine) return;
      coming = null;
      line = known;
      showLine();
    });
    coming = mine;
    inTime = Promise.race([mine, pause(WRITING)]);
  }

  /** Forgets the line, for another editor or another display. */
  function wipe() {
    line = [];
    coming = null;
    inTime = null;
  }

  function lose(cause) {
    trouble = cause;
    isBroken = true;
    if (!isClosing) change({ status: 'lost' });
    work();
  }

  /** Opens a lost display once more, or gives it up. */
  async function comeBack() {
    if (isClosing || tries === TRIES) {
      console.error('[DotDisplay] The display did not come back:', trouble);
      await close('gave-up');
      return;
    }
    tries++;
    await pause(PAUSE);
    try {
      await driver.open({ again: true });
    } catch (error) {
      trouble = error;
      return;
    }
    isBroken = false;
    isThere = false;
    waiting ??= current;
    change({ status: 'ready' });
  }

  async function close(reason) {
    const closed = driver;
    driver = null;
    isBroken = false;
    isClosing = false;
    try {
      await closed.close();
    } finally {
      const [copy] = copies;
      drawOn(copy, { status: 'off', reason });
    }
  }

  function drawOn(display, also) {
    stop();
    wipe();
    current = null;
    isThere = false;
    change({
      facts: display?.facts ?? null,
      pulses: display?.pulses ?? 0,
      ...also,
    });
  }

  /** Forgets the pulse and every picture that is still to come. */
  function stop() {
    never();
    waiting = null;
    pulse = null;
    play = null;
    change({ moving: false });
  }

  function show(frame, { wait = false, twice = false, whole = false } = {}) {
    stop();
    play = { step: 0, isShowing: true };
    const job = { frame, play, whole, twice };
    if (wait) later(QUIET, () => put(job));
    else put(job);
  }

  function lower(how) {
    const { cols, rows } = state.facts;
    const pins = new Uint8Array(cols * rows);
    show({ pins, line: [] }, { ...how, whole: true });
  }

  /**
   * The picture at a step of the pulse, or null when it is over: two for each turn,
   * and then the mark. Without a turn, it is the end alone.
   */
  function pictureAt(step) {
    if (!pulse) return null;
    const { rest, other, mark } = pulse;
    const { turns } = play;
    if (step < 2 * turns) return step % 2 ? rest : other;
    const hasEnd = mark || turns === 0;
    return step === 2 * turns && hasEnd ? (mark ?? rest) : null;
  }

  /** Plays the pulse from its start, when it has been quiet for a while. */
  function begin(turns = state.holding ? 0 : pulse.times) {
    if (!play?.isShowing) {
      waiting = null;
      play = { step: 0, isShowing: false };
      later(QUIET, beat);
    }
    play.isOwed = document.hidden;
    play.turns = play.isOwed ? 0 : turns;
    change({ moving: false });
  }

  function beat() {
    // The picture before this one is being sent again, and has to be felt first.
    if (!isThere && current?.play === play) return;
    const { turns, step } = play;
    const isMoving = step < 2 * turns;
    const isOther = isMoving && step % 2 === 0;
    put({ frame: pictureAt(step), play, beat: isOther, twice: play.isCut });
    play.step++;
    change({ moving: isMoving });
  }

  /** Ends the pulse at once. */
  function settle() {
    never();
    // A hand can have held a pin back. A display that draws its line with its pins sends
    // all of them every time anyway.
    const isCut = !state.facts.lineInPicture;
    play = { turns: 0, step: 0, isOwed: document.hidden, isCut };
    beat();
  }

  document.addEventListener('visibilitychange', () => {
    if (!pulse) return;
    if (!document.hidden) {
      if (play.isOwed) begin();
    } else if (pictureAt(play.step)) {
      settle();
    }
  });

  // There may be no time left for this one, so nothing waits for it.
  window.addEventListener('pagehide', () => {
    if (driver) lower();
  });

  return {
    get state() {
      return state;
    },

    /** Calls `fn` with the state after every change. Gives what stops it. */
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /**
     * Opens a display. The browser shows its list only just after a press, so
     * open() is called before anything is waited for.
     *
     * @returns {Promise<object>} Its facts. It fails with whatever open() fails with
     */
    async connect(next) {
      change({ status: 'connecting', name: next.name, reason: null });
      let facts;
      try {
        facts = await next.open();
      } catch (error) {
        change({ status: 'off' });
        throw error;
      }
      driver = next;
      tries = 0;
      next.on('keys', (names) => owner?.onKeys?.(names));
      next.on('touch', (pin) => owner?.onTouch?.(pin));
      next.on('lost', () => {
        if (driver === next) lose(new Error('The link was lost'));
      });
      drawOn({ facts, pulses: next.pulses }, { status: 'ready' });
      return facts;
    },

    /** Lowers every pin and closes the display. Done when it is off. */
    async disconnect() {
      if (driver && !isClosing) {
        lower();
        isClosing = true;
      }
      await working;
    },

    /**
     * Makes an editor the one that draws, in place of any before.
     *
     * @param {{onKeys?: Function, onTouch?: Function}} [editor] - What it does with the
     *   names of the keys held down on the display, and with a pin that a finger has
     *   pressed, {x, y}
     * @returns {{show: Function, pulse: Function, write: Function, there: Function, detach: Function}}
     *   Its frames have the pins alone.
     *   show(frame, {wait, twice}) ends a pulse and shows a picture: at once, or
     *   with `wait` when nothing new has come for a moment. With `twice` it is sent
     *   again whole, in case a hand held a pin back.
     *   pulse({rest, other, mark, times}) goes from `other` to `rest`, the true
     *   picture, that many times, and ends on `mark` or else on `rest`. A picture
     *   that was shown just before is felt first.
     *   write(cells) takes the promise of a line of braille, which must not fail. It
     *   stays under every picture until there is a newer one
     *   there() gives the pins of the picture that went out last, which can be another
     *   editor's, or null
     *   detach() lowers every pin, if no other editor attaches in a moment, and the
     *   display stays connected
     */
    attach(editor = {}) {
      // The last picture before a display is closed keeps its place in the queue.
      if (!isClosing) stop();
      wipe();
      owner = editor;
      const canDraw = () => owner === editor && !!state.facts && !isClosing;
      return {
        show(frame, options) {
          if (canDraw()) show(frame, options);
        },
        pulse(next) {
          if (!canDraw()) return;
          pulse = next;
          begin();
        },
        write(cells) {
          if (canDraw()) write(cells);
        },
        there: () => current?.frame.pins ?? null,
        detach() {
          // An editor that is built anew would only redraw what stands there now.
          if (canDraw()) lower({ wait: true });
          if (owner === editor) owner = null;
        },
      };
    },

    /** Holds the pins still, on the end of the pulse, or plays it again. */
    hold(on) {
      change({ holding: on });
      if (!pulse) return;
      if (on) settle();
      else begin();
    },

    /** Plays the last pulse from its start. While held, it moves once. */
    moveAgain() {
      if (pulse) begin(state.holding ? 1 : pulse.times);
    },

    /** Sends the present picture whole, for pins that stand wrong. */
    redraw() {
      const present = waiting ?? current;
      if (present) put({ ...present, whole: true });
    },

    /** How long a picture stands before the pulse goes on. A display can ask for more. */
    setFeel(ms) {
      feel = ms;
    },

    /**
     * Draws every picture on the page as well. With no display connected, the copy
     * is what is drawn on.
     *
     * @returns {() => void} Stops it
     */
    copyTo(copy) {
      copies.add(copy);
      if (!state.facts) drawOn(copy);
      else if (current) draw(copy, current);
      return () => {
        copies.delete(copy);
        if (!driver && !copies.size) drawOn(null);
      };
    },
  };
}

let pageSession = null;

/** The one session of the page, whichever editor asks. */
export function dotDisplay() {
  pageSession ??= createSession();
  return pageSession;
}
