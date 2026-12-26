/**
 * What the keys of a braille dot display do. One table is for every display: the six keys
 * at the front of a Dot Pad come as the six dots, and a Monarch has keys of its own for
 * some of these as well.
 *
 * Nobody presses several keys in the same moment, or lets go of them in one. So they are
 * gathered until the last one is up, and then they are one command, however long they
 * were held.
 *
 * @license GPL-3.0-or-later
 */

/**
 * One row for each command. `dots` are pressed together, as on a braille keyboard. Where
 * they are a letter, `letter` says which, and the dots follow liblouis's own table,
 * latinLetterDef6Dots.uti. `monarch` is the name of the key that a Monarch has for it.
 */
export const COMMANDS = [
  { id: 'previous', dots: '1' },
  { id: 'next', dots: '4' },
  { id: 'left', dots: '3', monarch: 'rightLeft' },
  { id: 'right', dots: '6', monarch: 'rightRight' },
  { id: 'up', dots: '2', monarch: 'rightUp' },
  { id: 'down', dots: '5', monarch: 'rightDown' },
  { id: 'in', dots: '56', monarch: 'zoomIn' },
  { id: 'out', dots: '23', monarch: 'zoomOut' },
  { id: 'higher', letter: 'u', dots: '136', monarch: 'panUp' },
  { id: 'lower', letter: 'd', dots: '145', monarch: 'panDown' },
  { id: 'toggle', dots: '456' },
  { id: 'hold', letter: 'h', dots: '125' },
  { id: 'redraw', letter: 'r', dots: '1235' },
  { id: 'fit', letter: 'f', dots: '124' },
  { id: 'goTo', letter: 'g', dots: '1245' },
  { id: 'overview', letter: 'o', dots: '135' },
  { id: 'where', letter: 'w', dots: '2456' },
  { id: 'undo', letter: 'z', dots: '1356' },
  { id: 'nextPart', letter: 't', dots: '2345' },
  { id: 'shapeLeft', monarch: 'leftLeft' },
  { id: 'shapeRight', monarch: 'leftRight' },
  { id: 'shapeUp', monarch: 'leftUp' },
  { id: 'shapeDown', monarch: 'leftDown' },
];

/** The keys of a set in one order, whatever order they were pressed in. */
const nameOf = (keys) => [...keys].sort().join(' ');

const BY_KEYS = new Map(
  COMMANDS.flatMap(({ id, dots, monarch }) => [
    ...(dots ? [[nameOf([...dots].map((dot) => `dot${dot}`)), id]] : []),
    ...(monarch ? [[monarch, id]] : []),
  ])
);

/**
 * Turns the keys that are held down into commands.
 *
 * @param {(id: string|null) => void} run - Called once for each set of keys, with null
 *   for one that means nothing
 * @returns {(held: string[]) => void} Hears the names of all keys that are down, after
 *   every change, and none when the last one is up
 */
export function createChords(run) {
  const pressed = new Set();
  return (held) => {
    held.forEach((key) => pressed.add(key));
    // A display that is gone tells once more that no key is down.
    if (held.length || !pressed.size) return;
    const id = BY_KEYS.get(nameOf(pressed)) ?? null;
    pressed.clear();
    run(id);
  };
}
