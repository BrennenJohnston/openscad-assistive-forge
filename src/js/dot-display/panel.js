/**
 * The braille dot display section of the drawing editor: what connects a display and
 * steers its pins, and what is said of it. What is on the pins is up to the follower.
 *
 * A page has one display, and it can have two editors, one over the other. The one
 * opened last has the pins and does the talking. When it closes, the one below goes on.
 *
 * @license GPL-3.0-or-later
 */

import { translateText } from '../braille-translator.js';
import { setBusy } from '../focus-trap.js';
import {
  safeGetItem,
  safeSetItem,
  STORAGE_KEY_DOT_DISPLAY_FEEL,
} from '../storage-keys.js';
import { createBrailleLine } from './braille-line.js';
import { createDotPad } from './dot-pad.js';
import { keysOnPad } from './commands.js';
import { createFollower } from './follow.js';
import { createMonarch } from './monarch.js';
import { createOnScreen } from './on-screen.js';
import { createPictures } from './pictures.js';
import { DotDisplayError, dotDisplay } from './session.js';
import { DOT_STRINGS as S } from './strings.js';

/** How long the pins can be left standing to be felt, in ms. */
const FEELS = [500, 1000, 2000, 3000];
/** The first choice, until a person makes their own. */
const FIRST_FEEL = 1000;

// These belong to the page, because an editor is built anew whenever a setting changes.
/** The open panels. The last one has the pins. */
const panels = [];
/** The id of the driver whose button was pressed last. */
let way = null;
/** Whether the pins are shown on screen, or null until there is something to show. */
let isShown = null;
/** Whether that is because a display was connected, and not because a person asked. */
let isByItself = false;
let made = 0;

/** Whether the page has a display, or is about to have one. */
export const isConnected = () => dotDisplay().state.status !== 'off';

/** English braille without contractions, so that whoever reads braille can read it. */
const translate = (text) =>
  translateText(text, 'en-ueb-g1.ctb', { preserveCaps: true });

/** Such as "F1, F2 and F4: hold still, or move again", from left to right. */
function keyInWords({ id, dots }) {
  const names = [...'321456']
    .filter((dot) => dots.includes(dot))
    .map((dot) => S.padKeyNames[dot]);
  const keys = [names.slice(0, -1).join(', '), names.at(-1)]
    .filter(Boolean)
    .join(' and ');
  return `${keys[0].toUpperCase()}${keys.slice(1)}: ${S.commands[id]}`;
}

function feelChosen() {
  const ms = Number(safeGetItem(STORAGE_KEY_DOT_DISPLAY_FEEL));
  return FEELS.includes(ms) ? ms : FIRST_FEEL;
}

function make(tag, properties, ...children) {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children);
  return element;
}

function makeButton(textContent, action, press) {
  const className = 'btn btn-secondary';
  const button = make('button', { type: 'button', className, textContent });
  button.dataset.action = action;
  button.addEventListener('click', ({ detail }) => {
    // The second half of a double press may land on a button that has just come.
    if (detail < 2) press();
  });
  return button;
}

/**
 * Puts the controls into a section of an editor.
 *
 * @param {object} parts
 * @param {Element} parts.host - Where they go
 * @param {object} parts.workspace - The editor's shape list
 * @param {(sentence: string) => void} parts.say - The editor's one voice
 * @param {() => void} parts.undo - The editor's Undo, which says what it took back
 * @returns {{onPictureState: Function, onPictureMove: Function, open: Function,
 *   close: Function, destroy: Function}} open() when the editor has a drawing, and
 *   close() when it has none any more. Between the two, onPictureState() hears what the
 *   person did, and can give one more sentence for it, and onPictureMove() can give the
 *   view for a zoom or a pan, both as in follow.js
 */
export function mountPanel({ host, workspace, say, undo }) {
  const session = dotDisplay();
  const pictures = createPictures();
  const braille = createBrailleLine({ translate });
  const uid = ++made;
  let { status } = session.state;

  // What this panel has while it has the pins.
  let follower = null;
  let stopHearing = null;
  let stopCopy = null;
  // The height it shows, which it still has when a panel over it has closed.
  let height = 'all';

  async function connect(driver) {
    if (session.state.status !== 'off') return;
    way = driver.id;
    // At once, because a browser shows its list only just after a press.
    const connecting = session.connect(driver);
    say(S.connecting(driver.name));
    // So that the first picture has its words: braille takes a moment to load. The line
    // tries again, and tells the person when it cannot be made.
    translate('').catch((error) =>
      console.error('[DotDisplay] The braille did not load yet:', error)
    );
    try {
      await connecting;
      // Every editor may be closed by now, with an old picture still on the pins.
      if (!panels.length) session.attach().detach();
    } catch (error) {
      say(whyNot(driver, error));
    }
  }

  function whyNot({ id, name }, error) {
    if (!(error instanceof DotDisplayError)) {
      console.error('[DotDisplay] The display did not connect:', error);
      return S.notConnected.silent(name);
    }
    const isMonarch = id === 'monarch' && error.code === 'nothing-chosen';
    return isMonarch ? S.noMonarch : S.notConnected[error.code](name);
  }

  async function disconnect() {
    try {
      await session.disconnect();
    } catch (error) {
      // The display is off all the same, and its pins were down before.
      console.error('[DotDisplay] The display did not close well:', error);
    }
  }

  const listHelp = make('p', {
    id: `dotDisplayList-${uid}`,
    textContent: S.listHelp,
  });
  const ways = new Map();
  const connectPart = make('div', { className: 'dot-display-connect' });
  for (const driver of [
    createDotPad(),
    createDotPad({ usb: true }),
    createMonarch(),
  ]) {
    if (!driver.available()) continue;
    const { id } = driver;
    const button = makeButton(S.connect[id], `connect-${id}`, () =>
      connect(driver)
    );
    const wayPart = make('div', { className: 'dot-display-way' }, button);
    let help = listHelp;
    if (S.help[id]) {
      const helpId = `dotDisplayHelp-${id}-${uid}`;
      help = make('p', { id: helpId, textContent: S.help[id] });
      wayPart.prepend(help);
    }
    button.setAttribute('aria-describedby', help.id);
    ways.set(id, button);
    connectPart.append(wayPart);
  }
  connectPart.prepend(
    ways.size ? listHelp : make('p', { textContent: S.cannotConnect })
  );

  const holdButton = makeButton(S.hold, 'dot-hold', () =>
    session.hold(!session.state.holding)
  );
  const againButton = makeButton(S.again, 'dot-again', () =>
    follower.moveAgain()
  );
  const redrawButton = makeButton(S.redraw, 'dot-redraw', () => {
    session.redraw();
    follower.tell(S.redrawn);
  });
  const goButton = makeButton(S.goToShape, 'dot-go', () =>
    follower.goToShape()
  );
  const overviewButton = makeButton(S.showOverview, 'dot-overview', () =>
    follower.overview()
  );
  const whereButton = makeButton(S.whereAmI, 'dot-where', () =>
    follower.whereAmI()
  );
  const disconnectButton = makeButton(
    S.disconnect,
    'dot-disconnect',
    disconnect
  );

  /** A menu with its label. */
  const choiceOf = (label, select) =>
    make(
      'div',
      { className: 'dot-display-choice' },
      make('label', { htmlFor: select.id, textContent: label }),
      select
    );

  const heightHelp = make('p', {
    id: `dotDisplayHeightHelp-${uid}`,
    textContent: S.heightHelp,
  });
  const heightSelect = make('select', { id: `dotDisplayHeight-${uid}` });
  heightSelect.setAttribute('aria-describedby', heightHelp.id);
  heightSelect.addEventListener('change', () => {
    const { value } = heightSelect;
    follower.setShow(value === 'all' ? value : Number(value));
  });

  /** Keeps the menu at the heights the drawing has, and at the one that shows. */
  function showHeights(heights, show) {
    height = show;
    const names = [...heights.values()];
    const shown = [...heightSelect.options].map((option) => option.textContent);
    // Only when it is another list, because someone may be in the menu.
    if (names.join('|') !== shown.join('|')) {
      const options = [...heights].map(([value, textContent]) =>
        make('option', { value, textContent })
      );
      heightSelect.replaceChildren(...options);
    }
    heightSelect.value = show;
  }

  const feelSelect = make(
    'select',
    { id: `dotDisplayFeel-${uid}` },
    ...FEELS.map((value) =>
      make('option', { value, textContent: S.seconds(value / 1000) })
    )
  );
  feelSelect.addEventListener('change', () => {
    safeSetItem(STORAGE_KEY_DOT_DISPLAY_FEEL, feelSelect.value);
    session.setFeel(Number(feelSelect.value));
  });

  const controls = make(
    'div',
    { className: 'dot-display-controls' },
    holdButton,
    againButton,
    redrawButton,
    goButton,
    overviewButton,
    whereButton,
    make(
      'div',
      { className: 'dot-display-way' },
      heightHelp,
      choiceOf(S.height, heightSelect)
    ),
    choiceOf(S.feel, feelSelect),
    disconnectButton
  );

  const keysPart = make(
    'details',
    { className: 'dot-display-keys' },
    make('summary', {
      className: 'drawing-editor-section-summary',
      textContent: S.padKeys,
    }),
    make(
      'ul',
      {},
      ...keysOnPad().map((row) => make('li', { textContent: keyInWords(row) }))
    )
  );

  const showButton = makeButton(S.show, 'dot-show', () => {
    isShown = !isShown;
    isByItself = false;
    if (isShown) startCopy();
    else stopCopy();
    render();
  });
  const copyPlace = make('div', {});
  const figure = make(
    'figure',
    { className: 'dot-display-copy' },
    copyPlace,
    make('figcaption', { textContent: S.caption })
  );

  const root = make(
    'div',
    { className: 'dot-display' },
    make('p', { textContent: S.intro }),
    connectPart,
    controls,
    keysPart,
    showButton,
    figure
  );
  host.append(root);

  /** Shows what a person can do now. */
  function render() {
    const { facts, holding } = session.state;
    const hasDisplay = status === 'ready' || status === 'lost';
    ways.forEach((button) => setBusy(button, status === 'connecting'));
    holdButton.setAttribute('aria-pressed', holding);
    showButton.setAttribute('aria-pressed', Boolean(isShown));

    const going = [];
    for (const [part, isHere] of [
      [connectPart, !hasDisplay],
      [controls, facts],
      [keysPart, facts?.frontKeys],
      [redrawButton, hasDisplay],
      [disconnectButton, hasDisplay],
      [figure, isShown],
    ]) {
      if (isHere) part.hidden = false;
      else going.push(part);
    }
    // A part that goes must not take the keyboard with it. What comes is there by now.
    if (going.some((part) => part.contains(document.activeElement))) {
      (hasDisplay ? holdButton : ways.get(way)).focus();
    }
    going.forEach((part) => (part.hidden = true));
  }

  function startCopy() {
    const stop = session.copyTo(createOnScreen({ host: copyPlace }));
    stopCopy = () => {
      stop();
      copyPlace.replaceChildren();
    };
  }

  /** Hears what becomes of the display, and says it. */
  function hear({ status: now, name, reason }) {
    const before = status;
    status = now;
    // Until a person has closed it, whoever looks at the screen sees what the pins do.
    if (now === 'ready' && before === 'connecting' && isShown === null) {
      isShown = true;
      isByItself = true;
      startCopy();
    }
    // It goes with the display, unless a person opened it.
    if (now === 'off' && isByItself) {
      isShown = null;
      isByItself = false;
      stopCopy();
    }
    render();
    if (now === before) return;
    const { tell } = follower;
    if (now === 'lost') tell(S.lost(name));
    if (now === 'ready' && before === 'lost') tell(S.back(name));
    if (now === 'ready' && before === 'connecting') {
      tell(S.connected(name, follower.upCount()), follower.news());
    }
    // Why it did not connect is said where it was to be connected.
    if (now === 'off' && before !== 'connecting') {
      tell(reason ? S.gaveUp(name) : S.disconnected(name));
    }
  }

  /** Takes the pins. */
  function comeForward() {
    // What happened to the display in the meantime is no news.
    ({ status } = session.state);
    follower = createFollower({
      workspace,
      session,
      pictures,
      braille,
      say,
      words: S,
      undo,
      show: height,
      onHeights: showHeights,
    });
    // After the follower, which then knows a new display before this speaks of it.
    stopHearing = session.subscribe(hear);
    if (isShown) startCopy();
    const feel = feelChosen();
    feelSelect.value = feel;
    session.setFeel(feel);
    render();
  }

  /** Lets go of them. They go down, unless another panel takes them in a moment. */
  function stepBack() {
    stopHearing();
    follower.close();
    stopCopy?.();
  }

  const panel = { comeForward, stepBack };

  function close() {
    const at = panels.indexOf(panel);
    if (at < 0) return;
    panels.splice(at, 1);
    if (at < panels.length) return;
    stepBack();
    panels.at(-1)?.comeForward();
  }

  render();

  return {
    onPictureState: (reason, rows, said) =>
      follower?.onPictureState(reason, rows, said) ?? null,
    onPictureMove: (kind) => follower?.onPictureMove(kind) ?? null,
    onSaid: (sentence) => follower?.onSaid(sentence),

    open() {
      if (panels.includes(panel)) return;
      panels.at(-1)?.stepBack();
      panels.push(panel);
      height = 'all';
      comeForward();
    },

    close,

    destroy() {
      close();
      root.remove();
    },
  };
}
