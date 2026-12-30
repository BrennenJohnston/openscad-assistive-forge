/**
 * Every word of the braille dot display section, in one file. A screen reader says
 * nearly all of them, so a change here is a change in what a blind person hears.
 *
 * US English, no em dashes, and no help longer than 25 words. `display` is the name of
 * the display, Dot Pad or Monarch.
 *
 * @license GPL-3.0-or-later
 */

const BY_USB = 'Connect a Dot Pad by USB';

/** Past which edges of the display there is more. */
const SIDES = {
  left: 'to the left',
  right: 'to the right',
  above: 'above',
  below: 'below',
};

export const DOT_STRINGS = {
  intro:
    'Feel the shapes on a braille dot display. Shapes that are On stand up on the pins.',

  /** The connect buttons, by the id of their driver. */
  connect: {
    'dot-pad': 'Connect a Dot Pad',
    'dot-pad-usb': BY_USB,
    monarch: 'Connect a Monarch',
  },
  /** Help for all of them, and what only one of them needs. */
  listHelp:
    'Your browser will show a list of displays. Press Tab, then Down Arrow, to hear them.',
  help: {
    'dot-pad-usb':
      'On a Dot Pad X, use the left port, marked with a braille d. If the list shows two entries, try each.',
    monarch:
      'On the Monarch, open Braille Terminal first. If your screen reader is using the Monarch, set its braille display to none.',
  },
  cannotConnect:
    'This browser cannot connect to a braille dot display. Chrome or Edge on a computer can.',

  only: 'Only this shape',
  onlyHelp:
    'Shows the selected shape by itself. Space bar on a Monarch, F3 on a Dot Pad.',
  redraw: 'Redraw the pins',
  goToShape: 'Go to the shape',
  showOverview: 'Overview',
  whereAmI: 'Where am I',
  height: 'Height',
  heightHelp:
    'While a display is connected, Page Up and Page Down on the picture change the height.',
  disconnect: 'Disconnect',

  /** The keys at the front of a Dot Pad, as its maker names them, by their dots. */
  padKeys: 'Keys of the Dot Pad',
  padKeyNames: {
    3: 'left panning key',
    2: 'F1',
    1: 'F2',
    4: 'F3',
    5: 'F4',
    6: 'right panning key',
  },
  /** What each command does, by its id. */
  commands: {
    previous: 'previous shape',
    next: 'next shape',
    out: 'zoom out',
    in: 'zoom in',
    toggle: 'turn the shape Off, or back',
    only: 'only this shape, or all shapes',
    overview: 'overview',
    left: 'move left',
    right: 'move right',
    up: 'move up',
    down: 'move down',
    higher: 'go up a height',
    lower: 'go down a height',
    redraw: 'redraw the pins',
    fit: 'fit the whole drawing',
    goTo: 'go to the shape',
    where: 'where am I',
    undo: 'undo',
    nextPart: 'next part of the braille line',
  },
  show: 'Show the pins on screen',
  caption: 'On-screen copy of the pins, for someone looking at the screen.',

  connecting: (display) => `Connecting to the ${display}.`,
  connected(display, shapes) {
    if (!shapes)
      return `${display} connected. No shape is On, so every pin is down.`;
    const up = shapes === 1 ? '1 shape is up' : `${shapes} shapes are up`;
    return `${display} connected. ${up}. Lift your hands each time the pins move.`;
  },
  /** Why a display was not connected, by the code of its DotDisplayError. */
  notConnected: {
    'nothing-chosen': () =>
      'No display was chosen. Check that it is on, and near or plugged in, then try again.',
    'no-bluetooth': () =>
      `This computer has no Bluetooth that the browser can use. Try ${BY_USB}.`,
    busy: (display) =>
      `The ${display} is in use by another program, often a screen reader. Free it, then try again.`,
    'no-picture': () =>
      'This display has no pins for pictures, so it cannot show shapes.',
    silent: (display) =>
      `The ${display} did not answer. Turn it off, wait five seconds, turn it on, and try again.`,
  },
  /** In place of nothing-chosen: a Monarch in use is not in the browser's list. */
  noMonarch:
    'No Monarch was chosen. If it was not in the list, free it from your screen reader, then plug it in again.',
  lost: (display) => `The ${display} stopped answering. Trying again.`,
  back: (display) => `${display} connected again.`,
  gaveUp: (display) =>
    `The ${display} is no longer connected. Choose Connect to try again.`,
  disconnected: (display) => `${display} disconnected. All pins are down.`,

  redrawn: 'Pins redrawn.',
  stillRaised: 'Another shape is still raised here.',

  movedTo: (name) => `Moved to show ${name}.`,
  /** Where a shape is that has just been named. The pins stay where they are. */
  outOfView: (sides) =>
    `Out of view${sides.length ? `, ${sides.map((side) => SIDES[side]).join(' and ')}` : ''}. Go to the shape shows it.`,
  /** After the key that shows one shape by itself. A shape that is On needs no word. */
  onlyUp(shapes) {
    const [{ name, word, isOff }, ...others] = shapes;
    if (others.length) return `Only the ${shapes.length} selected shapes.`;
    return `Only ${name}${isOff ? `, ${word}` : ''}.`;
  },
  /** And after the same key once more. */
  allUp(shapes) {
    if (!shapes) return 'No shape is On, so every pin is down.';
    return shapes === 1
      ? 'All shapes. 1 shape is up.'
      : `All ${shapes} shapes.`;
  },
  /** For Where am I. */
  aloneNow: (shapes) =>
    shapes === 1
      ? 'Only this shape is up.'
      : 'Only the selected shapes are up.',
  /** After a move. `sides` are names of SIDES, one or more. */
  more(sides) {
    const others = sides.map((side) => SIDES[side]);
    const last = others.pop();
    return `More ${others.length ? `${others.join(', ')} and ` : ''}${last}.`;
  },
  noMore: 'Nothing more past the edges.',
  /** Which way a key or a button moved the picture. */
  panned: {
    left: 'Moved left.',
    right: 'Moved right.',
    up: 'Moved up.',
    down: 'Moved down.',
  },
  /** When it stays, because nothing stands up that way, or nowhere out of view. */
  noMoreThere: (side) => `Nothing more ${SIDES[side]}.`,
  inView: 'Everything is in view, so the picture stays.',
  crowded: 'Crowded here. Zoom in to feel the shapes apart.',
  whole: 'The whole drawing.',
  zoomed: (times) =>
    times > 1 ? `Zoomed to ${times} times.` : 'Not zoomed in.',

  overview:
    'Overview. The dashed box is where you were. Press any key, or Overview again, to go back.',
  returned: 'Back where you were.',
  /** Where a person is: the shape, the height that shows, and how close it is. */
  here: (name, word, height, zoom) =>
    `${name}, ${word}. Height: ${height}. ${zoom}`,
  hereNoShape: (height, zoom) => `No shape yet. Height: ${height}. ${zoom}`,
  /** The heights, beside the names that the shape list has for its layers. */
  allShapes: 'All shapes',
  solidParts: 'Solid parts',
  /** After a change of height: which one it is, and what stands up there. */
  atHeight(height, shapes) {
    if (!shapes) return `${height}. Nothing here.`;
    return `${height}. ${shapes === 1 ? '1 shape' : `${shapes} shapes`}.`;
  },
  /** For shapes that are not Off. `layer` is where it is, when it is one alone. */
  notHere: (layer) =>
    `Not at this height.${layer ? ` It is on layer ${layer}.` : ''}`,
  noShape: 'No shape yet. Choose one in Shapes first.',

  /** First on the line of braille, for the shape a person is on. */
  onShape: (name, word) => `${name}, ${word}.`,
  noLine: 'The braille line could not be made. The shapes still show.',

  /** What a key of the display brings, where the editor itself says nothing. */
  noShapeThere: 'No shape that way.',
  /** And a finger that presses the pins where nothing is. */
  nothingThere: 'No shape there.',
  /** Several that a key turned Off, when it turns them back into both. */
  asBefore: (shapes) => `${shapes} shapes set to On or Cut out, as before.`,
};
