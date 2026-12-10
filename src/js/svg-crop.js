/**
 * Cropping a vector drawing.
 *
 * A drawing is cropped by clipping: every shape's rings intersected with the
 * kept rectangle through the ring engine, shapes the clip empties dropped,
 * the picture's box rewritten to the rectangle. The host owns the operation
 * (it owns the drawing and the engine); the editor only says the rectangle,
 * in the drawing's own units.
 *
 * A compound path's rings are first resolved into a region under the fill
 * rule the shape really has (evenodd or nonzero), so a hole is a hole before
 * the clip and after it, and the result is written the way the engine hands
 * it back: nonzero, holes wound against their outer ring.
 *
 * @license GPL-3.0-or-later
 */

import {
  analyzeSvg,
  getEffectivePaint,
  parseSvgElements,
} from './svg-preparer.js';
import { readDrawingBox } from './image-crop.js';

export { readDrawingBox };
import {
  difference,
  evenOddUnion,
  intersect,
  nestingOf,
  ringsFromPathData,
  ringsToPathData,
  union,
} from './ring-geometry.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Attributes that carried the geometry; after the clip the geometry is `d`
 * alone, transforms baked in.
 */
const GEOMETRY_ATTRIBUTES = new Set([
  'd',
  'points',
  'x',
  'y',
  'width',
  'height',
  'r',
  'rx',
  'ry',
  'cx',
  'cy',
  'x1',
  'y1',
  'x2',
  'y2',
  'transform',
  'pathLength',
]);

/** Containers whose shapes never draw by themselves. */
const NON_RENDERING = new Set([
  'defs',
  'clippath',
  'mask',
  'marker',
  'pattern',
  'symbol',
  'metadata',
  'title',
  'desc',
]);

function isInsideNonRendering(element) {
  let parent = element.parentElement;
  while (parent) {
    if (NON_RENDERING.has(parent.tagName.toLowerCase())) return true;
    parent = parent.parentElement;
  }
  return false;
}

/**
 * Pull a rectangle back inside a box. Unlike the pixel clamp this keeps
 * fractions, since a drawing's units are whatever its author chose.
 *
 * @param {{x: number, y: number, width: number, height: number}} rect
 * @param {{x: number, y: number, width: number, height: number}} box
 * @returns {{x: number, y: number, width: number, height: number}}
 * @throws {Error} when nothing of the box would be kept
 */
export function clampRectToBox(rect, box) {
  const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  const x = Math.min(Math.max(num(rect?.x, box.x), box.x), right);
  const y = Math.min(Math.max(num(rect?.y, box.y), box.y), bottom);
  const x2 = Math.min(Math.max(x + num(rect?.width, box.width), x), right);
  const y2 = Math.min(Math.max(y + num(rect?.height, box.height), y), bottom);
  const width = x2 - x;
  const height = y2 - y;
  if (!(width > 0 && height > 0)) {
    throw new Error('The crop would keep nothing of the drawing.');
  }
  return { x, y, width, height };
}

function formatNumber(n) {
  return String(+n.toFixed(4));
}

/**
 * The rectangle a drawing is clipped to, pulled inside the drawing, as the
 * ring the clip uses and as the empty drawing the kept shapes go into.
 */
function startCrop(svgString, rect) {
  const source = new DOMParser().parseFromString(svgString, 'image/svg+xml');
  const sourceRoot = source.querySelector('svg');
  const box = sourceRoot ? readDrawingBox(sourceRoot) : null;
  if (!box) throw new Error('The drawing has no size to crop within.');
  const clip = clampRectToBox(rect, box);
  const out = new DOMParser().parseFromString(
    `<svg xmlns="${SVG_NS}"></svg>`,
    'image/svg+xml'
  );
  const root = out.documentElement;
  root.setAttribute(
    'viewBox',
    [clip.x, clip.y, clip.width, clip.height].map(formatNumber).join(' ')
  );
  root.setAttribute('width', formatNumber(clip.width));
  root.setAttribute('height', formatNumber(clip.height));
  return {
    clip,
    clipRing: [
      { x: clip.x, y: clip.y },
      { x: clip.x + clip.width, y: clip.y },
      { x: clip.x + clip.width, y: clip.y + clip.height },
      { x: clip.x, y: clip.y + clip.height },
    ],
    out,
    root,
  };
}

/** What a shape's rings cover, under the fill rule it really has. */
function regionOf(element, rings) {
  const rule = String(
    getEffectivePaint(element, 'fill-rule') || 'nonzero'
  ).toLowerCase();
  return rule === 'evenodd' ? evenOddUnion(rings) : union(rings, []);
}

/** A path that looks as the shape did: its attributes, less the geometry. */
function pathLike({ element, fill, stroke }, out) {
  const path = out.createElementNS(SVG_NS, 'path');
  for (const attr of Array.from(element.attributes)) {
    if (GEOMETRY_ATTRIBUTES.has(attr.name)) continue;
    path.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
  }
  if (fill) path.setAttribute('fill', fill);
  if (stroke) path.setAttribute('stroke', stroke);
  return path;
}

/**
 * Clip a drawing to a rectangle.
 *
 * @param {string} svgString
 * @param {{x: number, y: number, width: number, height: number}} rect - In the drawing's units
 * @returns {{svg: string, kept: number, dropped: number, rect: {x: number, y: number, width: number, height: number}}}
 * @throws {Error} when the string is not a drawing, or the rectangle keeps nothing
 */
export function cropSvgDrawing(svgString, rect) {
  const { clip, clipRing, out, root } = startCrop(svgString, rect);

  // The parser hands back one descriptor per subpath, transforms baked; a
  // shape is the element, so its subpaths are gathered back together here.
  const byElement = new Map();
  for (const descriptor of parseSvgElements(svgString)) {
    if (isInsideNonRendering(descriptor.element)) continue;
    let entry = byElement.get(descriptor.element);
    if (!entry) {
      entry = { descriptor, rings: [] };
      byElement.set(descriptor.element, entry);
    }
    entry.rings.push(...ringsFromPathData(descriptor.pathData));
  }

  let kept = 0;
  let dropped = 0;
  for (const { descriptor, rings } of byElement.values()) {
    const region = regionOf(descriptor.element, rings);
    const clipped = region.length ? intersect(region, [clipRing]) : [];
    if (!clipped.length) {
      dropped += 1;
      continue;
    }
    const path = pathLike(descriptor, out);
    path.setAttribute('d', ringsToPathData(clipped));
    root.appendChild(path);
    kept += 1;
  }

  return {
    svg: new XMLSerializer().serializeToString(out),
    kept,
    dropped,
    rect: clip,
  };
}

/**
 * The holes in one element that the crop's edge opens, each with the shape it
 * is a hole of. Cut on its own, such a hole would share an edge with that
 * shape: the editor would draw a line along the cut, and rings that touch do
 * not say which of them holds the other.
 */
function openedHoles(shapes, rings, clip) {
  const opened = new Map();
  if (!shapes.some((shape) => shape.ringHole)) return opened;
  const inside = ({ x, y }) =>
    x > clip.x &&
    x < clip.x + clip.width &&
    y > clip.y &&
    y < clip.y + clip.height;
  nestingOf(rings.map(([outline]) => outline || [])).forEach(
    ({ parent }, at) => {
      if (parent < 0 || !shapes[at].ringHole) return;
      if (!rings[at].flat().every(inside)) opened.set(at, parent);
    }
  );
  return opened;
}

/**
 * Clip a drawing to a rectangle, shape by shape as the editor lists them
 * (`analyzeSvg`: each ring of a path, a stroke as its outline), so what a
 * person chose for a shape can follow it into the new drawing. A shape the
 * edge cuts in two is two shapes there; a hole it opens is open ground, and
 * no shape, unless it has a class of its own.
 *
 * @param {string} svgString
 * @param {{x: number, y: number, width: number, height: number}} rect - In the drawing's units
 * @param {object} [options] - Shapes here are named by their place in the list
 * @param {number[]} [options.without] - Shapes to leave out
 * @param {Object<number, string>} [options.classes] - The classes chosen
 * @returns {{svg: string, from: number[]}} `from[i]` is the place shape i of
 *   the new drawing had in the old one
 * @throws {Error} when the string is not a drawing
 */
export function cropSvgShapes(
  svgString,
  rect,
  { without = [], classes = {} } = {}
) {
  const { clip, clipRing, out, root } = startCrop(svgString, rect);
  const leftOut = new Set(without);
  const from = [];
  const put = (pieces) => {
    if (!pieces.length) return;
    const [{ shape }] = pieces;
    const path = pathLike(shape, out);
    if (shape.strokeConverted) {
      path.removeAttribute('style');
      path.setAttribute('fill', shape.stroke);
      path.setAttribute('stroke', 'none');
    }
    path.setAttribute('d', ringsToPathData(pieces.map((p) => p.ring)));
    root.appendChild(path);
    for (const { index } of pieces) from.push(index);
  };

  const byElement = new Map();
  analyzeSvg(svgString).elements.forEach((shape, index) => {
    if (leftOut.has(index)) return;
    if (!byElement.has(shape.element)) byElement.set(shape.element, []);
    byElement.get(shape.element).push({ shape, index });
  });
  for (const [element, listed] of byElement) {
    const regions = listed.map(({ shape }) =>
      regionOf(element, ringsFromPathData(shape.pathData))
    );
    const opened = openedHoles(
      listed.map(({ shape }) => shape),
      regions,
      clip
    );
    // The rings of one path go into one path again, so that its holes are
    // read as holes; a traced color's path is listed by its outer ring
    // alone, so each piece of one is a path of its own.
    const together = [];
    const alone = [];
    listed.forEach(({ shape, index }, at) => {
      if (opened.has(at)) {
        const own = classes[index] || 'ignore';
        const around = classes[listed[opened.get(at)].index];
        if (own === 'ignore' || own === around) return;
      }
      const holes = regions.filter((_, hole) => opened.get(hole) === at).flat();
      const region = holes.length
        ? difference(regions[at], holes)
        : regions[at];
      const clipped = region.length ? intersect(region, [clipRing]) : [];
      const pieces = clipped.map((ring) => ({
        shape,
        index,
        ring: shape.ringHole ? [...ring].reverse() : ring,
      }));
      if (opened.has(at) || element.hasAttribute('data-colour'))
        alone.push(...pieces);
      else together.push(...pieces);
    });
    put(together);
    for (const piece of alone) put([piece]);
  }
  return { svg: new XMLSerializer().serializeToString(out), from };
}
