/**
 * What the keys of a braille dot display do. One table is for every display. A Monarch has
 * a braille keyboard, and keys of its own for some of these as well. A Dot Pad has six keys
 * at its front, which stand for the six dots. What a person does most is one key there.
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
 * `pad` takes the place of `dots` on a Dot Pad. From left to right its keys are dots 3, 2,
 * 1, 4, 5 and 6, so to move the picture is two keys beside each other.
 */
export const COMMANDS = [
  { id: 'previous', dots: '1', pad: '3' },
  { id: 'next', dots: '4', pad: '6' },
  { id: 'left', dots: '3', pad: '23', monarch: 'rightLeft' },
  { id: 'right', dots: '6', pad: '56', monarch: 'rightRight' },
  { id: 'up', dots: '2', pad: '12', monarch: 'rightUp' },
  { id: 'down', dots: '5', pad: '45', monarch: 'rightDown' },
  { id: 'in', dots: '56', pad: '5', monarch: 'zoomIn' },
  { id: 'out', dots: '23', pad: '2', monarch: 'zoomOut' },
  { id: 'higher', letter: 'u', dots: '136', monarch: 'panUp' },
  { id: 'lower', letter: 'd', dots: '145', monarch: 'panDown' },
  { id: 'toggle', dots: '456', pad: '1' },
  { id: 'hold', letter: 'h', dots: '125' },
  { id: 'redraw', letter: 'r', dots: '1235' },
  { id: 'fit', letter: 'f', dots: '124' },
  { id: 'goTo', letter: 'g', dots: '1245' },
  { id: 'overview', letter: 'o', dots: '135', pad: '4' },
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

const byDots = (dots, id) =>
  dots ? [[nameOf([...dots].map((dot) => `dot${dot}`)), id]] : [];

const BY_KEYS = new Map(
  COMMANDS.flatMap(({ id, dots, monarch }) => [
    ...byDots(dots, id),
    ...(monarch ? [[monarch, id]] : []),
  ])
);

// A letter is the same everywhere, also where there is a shorter way.
const BY_PAD_KEYS = new Map([
  ...COMMANDS.flatMap(({ id, letter, dots }) => byDots(letter && dots, id)),
  ...COMMANDS.flatMap(({ id, dots, pad }) => byDots(pad ?? dots, id)),
]);

/** What the front keys of a Dot Pad do, as {id, dots}: single keys, then two beside each other, then the rest. */
export const keysOnPad = () => {
  const rows = COMMANDS.filter(({ dots }) => dots);
  const has = (...ids) => ids.map((id) => rows.find((row) => row.id === id));
  const first = has('previous', 'next', 'out', 'in', 'toggle', 'overview');
  return [...first, ...rows.filter((row) => !first.includes(row))].map(
    ({ id, dots, pad }) => ({ id, dots: pad ?? dots })
  );
};

/**
 * Turns the keys that are held down into commands.
 *
 * @param {(id: string|null) => void} run - Called once for each set of keys, with null
 *   for one that means nothing
 * @param {{frontKeys?: boolean}} [facts] - Those of the display, whether its dots are the
 *   front keys of a Dot Pad
 * @returns {(held: string[]) => void} Hears the names of all keys that are down, after
 *   every change, and none when the last one is up
 */
export function createChords(run, { frontKeys = false } = {}) {
  const table = frontKeys ? BY_PAD_KEYS : BY_KEYS;
  const pressed = new Set();
  return (held) => {
    held.forEach((key) => pressed.add(key));
    // A display that is gone tells once more that no key is down.
    if (held.length || !pressed.size) return;
    const id = table.get(nameOf(pressed)) ?? null;
    pressed.clear();
    run(id);
  };
}
