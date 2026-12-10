/**
 * Which rings of a classed drawing are holes: the one rule the map's plan
 * and the editor's picture of it both follow, so the picture never shows a
 * shape filled that the map leaves open.
 *
 * A ring directly inside a shape's ring, of the shape's class or ignored, is
 * that shape's hole: a courtyard, the inside of an outlined box.
 *
 * Data only, no DOM and no geometry: the caller says what is inside what.
 *
 * @license GPL-3.0-or-later
 */

/**
 * Mark every entry `hole` (true or false) and list its own holes in `holes`.
 *
 * @template {{ cls: string, kind: string, parent: object|null, depth: number }} E
 * @param {E[]} entries - One per ring: its class, the class's kind
 *   ('ignore' for none), the entry it is directly inside, and how deep
 * @returns {E[]} the entries given
 */
export function markHoles(entries) {
  for (const e of entries) {
    e.hole = false;
    e.holes = [];
  }
  // A parent is decided before what is inside it.
  for (const e of [...entries].sort((a, b) => a.depth - b.depth)) {
    const { parent } = e;
    if (!parent || parent.hole || parent.kind === 'ignore') continue;
    if (e.cls === parent.cls || e.kind === 'ignore') {
      e.hole = true;
      parent.holes.push(e);
    }
  }
  return entries;
}
