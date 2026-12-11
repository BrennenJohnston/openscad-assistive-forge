/**
 * Which rings of a classed drawing are holes: the one rule the map's plan
 * and the editor's picture of it both follow, so the picture never shows a
 * shape filled that the map leaves open.
 *
 * Data only, no DOM and no geometry: the caller says what is inside what.
 *
 * @license GPL-3.0-or-later
 */

/**
 * How each shape of a drawing cuts the shape it is drawn on: `ring` for a
 * hole its own path has (what is under the path shows through), `light` for
 * a light shape drawn on a dark one, `no` for a shape of its own.
 *
 * @param {Array<{autoRole: string, ringHole: boolean}>} elements - As
 *   analyzeSvg finds them
 * @param {Array<{i: number, parent: number}>} rings - Every ring of the
 *   drawing: its shape, and the ring it is directly inside (-1 for none)
 * @returns {Array<'ring'|'light'|'no'>}
 */
export function cutsOf(elements, rings) {
  const cuts = elements.map((el) => (el.ringHole ? 'ring' : 'no'));
  for (const { i, parent } of rings) {
    const under = rings[parent]?.i;
    if (under === undefined || under === i || cuts[i] !== 'no') continue;
    const dark = elements[under].autoRole === 'foreground';
    if (dark && elements[i].autoRole === 'hole') cuts[i] = 'light';
  }
  return cuts;
}

/**
 * The piece each shape is a ring of, in a drawing whose touching lines were
 * set apart (a path that says `data-piece`); null for any other shape. Pieces
 * lie over each other where lines cross, so one is never inside another.
 *
 * @param {Array<{element: Element}>} elements - As analyzeSvg finds them
 * @returns {Array<number|null>}
 */
export function piecesOf(elements) {
  const pieces = new Map();
  return elements.map(({ element }) => {
    if (!element?.hasAttribute?.('data-piece')) return null;
    if (!pieces.has(element)) pieces.set(element, pieces.size);
    return pieces.get(element);
  });
}

/**
 * Mark every entry `hole` (true or false) and list its own holes in `holes`.
 *
 * A ring directly inside a shape's ring, of the shape's class or ignored, is
 * that shape's hole: a courtyard, the inside of an outlined box. A shape of
 * its own drawn on one of its class (`cut` is `no`) is no hole and only more
 * of the same; where it has a hole, so does the shape under it.
 *
 * @template {{ cls: string, kind: string, parent: object|null, depth: number, shape?: *, cut?: string }} E
 * @param {E[]} entries - One per ring: its class, the class's kind
 *   ('ignore' for none), the entry it is directly inside and how deep, the
 *   shape the ring is of, and how that shape cuts (cutsOf) when that is known
 * @returns {E[]} the entries given
 */
export function markHoles(entries) {
  const merged = new Set();
  for (const e of entries) {
    e.hole = false;
    e.holes = [];
  }
  // A parent is decided before what is inside it.
  for (const e of [...entries].sort((a, b) => a.depth - b.depth)) {
    const { parent } = e;
    if (!parent || parent.hole || parent.kind === 'ignore') continue;
    const own = e.shape !== undefined && e.shape === parent.shape;
    const same = e.cls === parent.cls;
    if (same && e.cut === 'no' && !own) {
      merged.add(e);
    } else if (same || e.kind === 'ignore') {
      e.hole = true;
      parent.holes.push(e);
      if (own || e.cut === 'ring') continue;
      for (let p = parent; merged.has(p); p = p.parent) p.parent.holes.push(e);
    }
  }
  return entries;
}
