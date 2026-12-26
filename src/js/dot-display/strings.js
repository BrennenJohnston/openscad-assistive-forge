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

  hold: 'Hold still',
  again: 'Move again',
  redraw: 'Redraw the pins',
  feel: 'Time to feel',
  seconds: (number) => `${number} seconds`,
  disconnect: 'Disconnect',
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
  allSelected: 'Every raised shape is selected, so the pins hold still.',
  stillRaised: 'Another shape is still raised here.',
};
