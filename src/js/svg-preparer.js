/**
 * SVG Preparer Module
 *
 * Transforms multi-element SVGs into OpenSCAD-compatible compound-path SVGs.
 * OpenSCAD's import() renders all filled SVG elements as solid geometry with
 * no color-based subtraction, so multi-element SVGs that rely on overlapping
 * shapes with different fill colors must be flattened into a single compound
 * path with evenodd winding.
 *
 * Uses path-bool for boolean operations and svg-path-commander for
 * shape-to-path conversion.
 *
 * @license GPL-3.0-or-later
 */

import { parseLuminance } from './image-import.js';
import {
  parsePathString,
  pathToAbsolute,
  pathToCurve,
  pathToString,
  shapeToPathArray,
  splitPath,
  getPathBBox,
} from 'svg-path-commander';
import {
  fromTransformAttribute,
  fromDefinition,
  compose,
  applyToPoint,
} from 'transformation-matrix';
import { offsetDrawing } from './flatten-rings.js';
import { ringsToPathData, union } from './ring-geometry.js';
import { strokeLoops } from './stroke-outline.js';
import { LAYER_EMIT_CAP } from './svg-limits.js';
import {
  polygonFromPathData,
  boundsOf,
  buildNestingTree,
  buildNestingTreeAsync,
  estimateRingPoints,
  signedArea,
  pointInPolygon,
} from './svg-nesting.js';
import {
  pathFromPathData,
  pathToPathData,
  pathBoolean,
  PathBooleanOperation,
  FillRule,
} from 'path-bool';

const SHAPE_TAGS = new Set([
  'path',
  'polygon',
  'polyline',
  'line',
  'circle',
  'ellipse',
  'rect',
]);

const NON_RENDERING_CONTAINERS = new Set([
  'defs',
  'clippath',
  'mask',
  'symbol',
  'marker',
  'pattern',
]);

// Defined once in svg-limits.js, which the parameter UI reads without
// loading this module.
export { LAYER_EMIT_CAP };

/**
 * How many shapes the editor will list at once.
 *
 * This is a list cap - a table nobody can read and a DOM nobody wants - and
 * a different question from how long the boolean takes, which
 * FLATTEN_BUDGET_MS below answers in milliseconds. A shape count is the
 * wrong unit for that.
 */
export const SHAPE_LIST_CAP = 1000;

/** @param {number} count @returns {boolean} */
export function isOverListCap(count) {
  return count > SHAPE_LIST_CAP;
}

/**
 * How many elements, or rings of one compound path, the sliced parse takes
 * between two checkpoints. In Chromium at 4x on a 900-ring traced drawing of
 * 248,000 ring points the whole parse is 530 ms, so a slice of a hundred
 * rings is about 60 ms and a Cancel pressed while the drawing is parsed
 * lands within that.
 */
const PARSE_SLICE = 100;

/**
 * What a person is told when a traced picture comes back with more shapes
 * than the editor lists. The charm host says it on the file
 * control's card and announces it once; the door says it in its error toast.
 * The analyzer's own sentence, further down, is for a vector file over the
 * cap, whose remedy is a vector editor rather than a mode or a crop.
 *
 * @param {number} count - The traced shape count
 * @param {'charm'|'door'} [host] - The door has no Convert again, and no
 *   mode to choose before its editor is open
 * @returns {{badge: string, sentence: string}}
 */
export function shapeCapRefusal(count, host = 'charm') {
  const n = Number(count).toLocaleString('en-US');
  const cap = SHAPE_LIST_CAP.toLocaleString('en-US');
  const fact = `This picture traced into ${n} shapes, and the editor can work with ${cap} at a time.`;
  const advice =
    host === 'door'
      ? 'Try a closer crop of the picture.'
      : 'Try Solid shape, fewer colors, or a closer crop, then Convert again.';
  return {
    badge: `Too many shapes to work with (${n})`,
    sentence: `${fact} ${advice}`,
  };
}

/**
 * How long a combine may be predicted to take before Forge stops doing it
 * unasked.
 *
 * A shape count cannot carry this decision: with the ring engine, the same
 * 200 shapes cost 77 ms as rectangles and 593 ms as curves, and 400 curvy
 * shapes cost 2.5 seconds. The cost is in ring points and in how many shapes
 * have to be folded together, not in either alone.
 */
export const FLATTEN_BUDGET_MS = 300;

/**
 * Milliseconds per (shape x ring point), the shape of the cost.
 *
 * Measured in desktop Node against the ring engine, median of three,
 * synthetic shapes of a fixed complexity so the two axes move independently:
 *
 *   shapes   ring points   points/shape   flatten      ms / (shapes x points)
 *      100           400              4     23.8 ms                  5.9e-4
 *      800         3,200              4    961.9 ms                  3.8e-4
 *       50         3,200             64     44.9 ms                  2.8e-4
 *      400        25,600             64  2,551.1 ms                  2.5e-4
 *      100        19,200            192    708.9 ms                  3.7e-4
 *      400        76,800            192 13,030.9 ms                  4.2e-4
 *      100        64,000            640  6,960.4 ms                  1.1e-3
 *      400       256,000            640     132 s                    1.3e-3
 *
 * and two icons prepared in Illustrator: activities (9 shapes, 2,800
 * points) 36.7 ms = 1.5e-3; Bathroom (7 shapes, 863 points) 7.4 ms =
 * 1.2e-3.
 *
 * Read the last column down: within one class of drawing it moves by less
 * than a quarter across an eight-fold change in shape count, and between
 * classes it spans five-fold. That is why there is a calibration as well as
 * a predictor - the constant belongs to the artwork and the machine, not to
 * the formula.
 *
 * The default is the high end on purpose. Real artwork sits there (both
 * icons do), and being wrong high sends a drawing to a button it did not
 * need; being wrong low starts a combine somebody did not ask for. After
 * the first real flatten the measured value replaces this one.
 */
export const FLATTEN_COST_DEFAULT = 1.5e-3;

/**
 * What a flatten of this size is expected to cost.
 *
 * @param {number} shapes - Shapes that will be folded together
 * @param {number} ringPoints - Their estimated ring points in total
 * @param {number} [costPerUnit] - The calibrated constant, if there is one
 * @returns {number} Milliseconds
 */
export function predictFlattenMs(
  shapes,
  ringPoints,
  costPerUnit = FLATTEN_COST_DEFAULT
) {
  if (!(shapes > 0) || !(ringPoints > 0)) return 0;
  return costPerUnit * shapes * ringPoints;
}

/**
 * The constant a real flatten just proved, for the next prediction.
 *
 * Returns null rather than a number when the flatten was too small to have
 * measured anything: a 0.2 ms combine of three squares is mostly the clock,
 * and calibrating on it would teach the app that everything is free.
 *
 * @param {number} shapes
 * @param {number} ringPoints
 * @param {number} elapsedMs
 * @returns {number|null}
 */
export function flattenCostFrom(shapes, ringPoints, elapsedMs) {
  if (!(shapes > 0) || !(ringPoints > 0)) return null;
  if (!(elapsedMs >= FLATTEN_CALIBRATION_FLOOR_MS)) return null;
  return elapsedMs / (shapes * ringPoints);
}

/**
 * Below this a flatten says more about the clock than about the drawing.
 * The smallest row in the table above is 23.8 ms; 5 ms is well under
 * anything measured and well over timer noise.
 */
export const FLATTEN_CALIBRATION_FLOOR_MS = 5;

/**
 * Total ring points for a set of elements, from their path data alone.
 *
 * @param {Array<{pathData?: string}>} elements
 * @returns {number}
 */
export function ringPointsOf(elements) {
  if (!Array.isArray(elements)) return 0;
  let total = 0;
  for (const el of elements) total += estimateRingPoints(el && el.pathData);
  return total;
}

// CSS Level 2 named colors → hex.
// parseLuminance() (image-import.js) handles rgb() and #hex only;
// named colors like "black"/"white" fall through to the default return 0.
const CSS_NAMED_COLORS = {
  black: '#000000',
  silver: '#c0c0c0',
  gray: '#808080',
  grey: '#808080',
  white: '#ffffff',
  maroon: '#800000',
  red: '#ff0000',
  purple: '#800080',
  fuchsia: '#ff00ff',
  green: '#008000',
  lime: '#00ff00',
  olive: '#808000',
  yellow: '#ffff00',
  navy: '#000080',
  blue: '#0000ff',
  teal: '#008080',
  aqua: '#00ffff',
  orange: '#ffa500',
  cyan: '#00ffff',
  magenta: '#ff00ff',
};

/**
 * Resolve a CSS fill value to a format parseLuminance() can handle.
 * @param {string} fillValue - Raw fill attribute value
 * @returns {string|null} Hex or rgb() string, or null for none/transparent
 */
function resolveColorToHex(fillValue) {
  if (!fillValue) return null;
  const lower = fillValue.trim().toLowerCase();
  if (lower === '' || lower === 'none' || lower === 'transparent') return null;
  if (lower in CSS_NAMED_COLORS) return CSS_NAMED_COLORS[lower];
  return fillValue;
}

/**
 * Points per curve of a drawn line: twice what a nesting bound needs. A line
 * is often thinner than a curve's flat spots are deep, and it is printed.
 */
const LINE_CURVE_STEPS = 32;

/**
 * Turn a line of a drawing into the solid shape it covers.
 *
 * Each piece of the path is outlined on its own, corner by corner, and the
 * outlines are united, so a closed shape keeps its opening and all its
 * corners, and a line that crosses itself stays solid there.
 *
 * @param {string} pathData - SVG path `d` attribute
 * @param {number} strokeWidth - Stroke width, in the path's units
 * @param {string} [lineCap='butt'] - stroke-linecap value
 * @param {object} [options]
 * @param {string} [options.lineJoin='miter'] - stroke-linejoin value
 * @param {number} [options.miterLimit=4] - stroke-miterlimit value
 * @returns {string} The shape's path `d` string; '' for a line that covers
 *   nothing (a dot with flat ends)
 */
export function strokeToFill(
  pathData,
  strokeWidth,
  lineCap = 'butt',
  { lineJoin = 'miter', miterLimit = 4 } = {}
) {
  if (!(strokeWidth > 0)) return pathData;
  const pieces = splitSubpaths(pathData)
    .map((piece) => polygonFromPathData(piece, LINE_CURVE_STEPS))
    .filter(({ points }) => points.length > 0);
  if (pieces.length === 0) return pathData;
  const loops = pieces.flatMap(({ points, closed }) =>
    strokeLoops(points, closed, strokeWidth, {
      cap: lineCap,
      join: lineJoin,
      miterLimit,
    })
  );
  return ringsToPathData(union(loops));
}

/**
 * How a drawing's lines look at one element, the SVG defaults filled in.
 *
 * @param {object} el - A parsed element
 * @returns {{width: number, cap: string, join: string, miterLimit: number}}
 */
function lineStyleOf(el) {
  const read = (prop) => getEffectivePaint(el.element, prop);
  const width = parseFloat(read('stroke-width')) || 1;
  return {
    width: width * (el.transformScale || 1),
    cap: read('stroke-linecap') || 'butt',
    join: read('stroke-linejoin') || 'miter',
    miterLimit: parseFloat(read('stroke-miterlimit')) || 4,
  };
}

/**
 * Extract typed shape attributes from an SVG element for svg-path-commander.
 * @param {Element} element - SVG shape element (circle, rect, etc.)
 * @returns {object|null} Shape descriptor or null if unsupported
 */
function getShapeAttributes(element) {
  const type = element.tagName.toLowerCase();
  const num = (name) => parseFloat(element.getAttribute(name)) || 0;

  switch (type) {
    case 'circle':
      return { type, cx: num('cx'), cy: num('cy'), r: num('r') };
    case 'ellipse':
      return {
        type,
        cx: num('cx'),
        cy: num('cy'),
        rx: num('rx'),
        ry: num('ry'),
      };
    case 'rect':
      return {
        type,
        x: num('x'),
        y: num('y'),
        width: num('width'),
        height: num('height'),
        rx: num('rx'),
        ry: num('ry'),
      };
    case 'line':
      return {
        type,
        x1: num('x1'),
        y1: num('y1'),
        x2: num('x2'),
        y2: num('y2'),
      };
    case 'polygon':
    case 'polyline':
      return { type, points: element.getAttribute('points') || '' };
    default:
      return null;
  }
}

/**
 * Convert any SVG shape element to an SVG path `d` string.
 * @param {Element} element - SVG shape element
 * @returns {string} Path data string, or empty string on failure
 */
function elementToPathData(element) {
  const tag = element.tagName.toLowerCase();
  if (tag === 'path') return element.getAttribute('d') || '';

  const attrs = getShapeAttributes(element);
  if (!attrs) return '';

  const pathArr = shapeToPathArray(attrs);
  if (!pathArr || pathArr === false) return '';
  return pathToString(pathArr);
}

/**
 * Compose the transform matrices from an element and all its SVG ancestors.
 * Outermost transforms are applied first (standard SVG semantics).
 *
 * @param {Element} element - SVG DOM element
 * @returns {object|null} Composed affine matrix, or null if no transforms
 *   or a transform attribute could not be parsed (caller should keep the
 *   original path data and warn).
 */
function collectAncestorTransformMatrix(element) {
  const transformStrings = [];
  let node = element;
  while (node && node.tagName && node.tagName.toLowerCase() !== 'svg') {
    const t = node.getAttribute && node.getAttribute('transform');
    if (t && t.trim()) transformStrings.unshift(t);
    node = node.parentElement;
  }
  if (transformStrings.length === 0) return null;

  const definitions = [];
  for (const str of transformStrings) {
    // fromTransformAttribute throws on malformed input
    definitions.push(...fromDefinition(fromTransformAttribute(str)));
  }
  return compose(definitions);
}

/**
 * Bake an element's own and inherited `transform` attributes into its
 * path data so downstream boolean operations and previews see final
 * coordinates.
 *
 * Arcs are first converted to cubic curves (pathToCurve) so affine
 * matrices can be applied per coordinate pair safely.
 *
 * @param {Element} element - SVG DOM element the path came from
 * @param {string} pathData - Path `d` string in local coordinates
 * @returns {{pathData: string, baked: boolean, failed: boolean, scale?: number}}
 *   `scale` is how much longer the transforms make a line, on average over
 *   its directions: a line's width grows with it
 */
export function bakeElementTransforms(element, pathData) {
  if (!pathData) return { pathData, baked: false, failed: false };

  let matrix;
  try {
    matrix = collectAncestorTransformMatrix(element);
  } catch {
    return { pathData, baked: false, failed: true };
  }
  if (!matrix) return { pathData, baked: false, failed: false };

  try {
    // pathToCurve drops the Z of a closed piece, and a line drawn around it
    // would then miss its last side, so each piece's Z is put back.
    const pieces = splitPath(pathToAbsolute(parsePathString(pathData)));
    const curve = pieces.flatMap((piece) => {
      const closed = piece.some(([cmd]) => cmd === 'Z');
      const curved = pathToCurve(piece).filter(([cmd]) => cmd !== 'Z');
      return closed ? [...curved, ['Z']] : curved;
    });
    const transformed = curve.map((seg) => {
      const [cmd, ...nums] = seg;
      if (cmd === 'Z') return [cmd];
      const out = [cmd];
      for (let i = 0; i + 1 < nums.length; i += 2) {
        const pt = applyToPoint(matrix, { x: nums[i], y: nums[i + 1] });
        out.push(
          Math.round(pt.x * 1000) / 1000,
          Math.round(pt.y * 1000) / 1000
        );
      }
      return out;
    });
    return {
      pathData: pathToString(transformed),
      baked: true,
      failed: false,
      scale: Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c)),
    };
  } catch {
    return { pathData, baked: false, failed: true };
  }
}

/**
 * Resolve the effective paint (fill or stroke) for an element, honoring
 * the presentation attribute, the inline `style` attribute, and inherited
 * values from ancestor elements (e.g. `<g fill="red">`).
 *
 * @param {Element} element - SVG DOM element
 * @param {'fill'|'stroke'} prop - Paint property to resolve
 * @returns {string|null} Effective paint value, or null when unset anywhere
 *   (callers apply the SVG defaults: black fill, no stroke)
 */
/**
 * Declarations a document's <style> blocks give to each class and element
 * name, parsed once per document and cached.
 *
 * CAD and Illustrator exports declare paint by class, not by attribute:
 *
 *   <defs><style>.cls-1 { fill: none; stroke: #000 }</style></defs>
 *   <path class="cls-1" d="..."/>
 *
 * Read without the stylesheet, `fill` resolves to null, the SVG default
 * black is assumed, and a stroke-only line drawing becomes a page of solid
 * black shapes - every element `foreground`, no stroke converted, and the
 * art comes out of a stencil as one hole the shape of its outer boundary.
 *
 * Deliberately small: this resolves simple class, type and id selectors,
 * which is the shape every exporter emits. Anything with a combinator, a
 * pseudo-class or an attribute test is skipped rather than half-understood -
 * a wrong answer here silently changes geometry.
 */
const STYLESHEET_CACHE = new WeakMap();

/**
 * Parse a declaration block ("fill:none;stroke:#000") into a plain object.
 * @param {string} body
 * @returns {Object<string, string>}
 */
function parseDeclarations(body) {
  const out = {};
  for (const part of body.split(';')) {
    const colon = part.indexOf(':');
    if (colon === -1) continue;
    const name = part.slice(0, colon).trim().toLowerCase();
    const value = part.slice(colon + 1).trim();
    if (name && value) out[name] = value;
  }
  return out;
}

/**
 * Build {classes, types, ids} declaration maps from a document's <style>
 * blocks. Later rules win, matching CSS's own last-one-wins for equal
 * specificity.
 *
 * @param {Document} doc
 * @returns {{classes: Object, types: Object, ids: Object}}
 */
function buildStylesheetIndex(doc) {
  const index = { classes: {}, types: {}, ids: {} };
  const styles = doc.querySelectorAll ? doc.querySelectorAll('style') : [];
  for (const styleEl of styles) {
    // Comments first, so a commented-out rule cannot be read as live.
    const css = (styleEl.textContent || '').replace(/\/\*[\s\S]*?\*\//g, '');
    const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
    let match;
    while ((match = ruleRe.exec(css)) !== null) {
      const declarations = parseDeclarations(match[2]);
      if (Object.keys(declarations).length === 0) continue;
      for (const rawSelector of match[1].split(',')) {
        const selector = rawSelector.trim();
        if (!selector) continue;
        let bucket = null;
        let key = null;
        if (/^\.[A-Za-z_][\w-]*$/.test(selector)) {
          bucket = index.classes;
          key = selector.slice(1);
        } else if (/^#[A-Za-z_][\w-]*$/.test(selector)) {
          bucket = index.ids;
          key = selector.slice(1);
        } else if (/^[A-Za-z][\w-]*$/.test(selector)) {
          bucket = index.types;
          key = selector.toLowerCase();
        }
        // Anything else (combinators, pseudo-classes, attribute tests) is
        // left alone rather than guessed at.
        if (!bucket) continue;
        bucket[key] = { ...(bucket[key] || {}), ...declarations };
      }
    }
  }
  return index;
}

/**
 * The value a document's <style> rules give this element for one property,
 * in ascending specificity: type < class < id.
 *
 * @param {Element} element
 * @param {string} prop
 * @returns {string|null}
 */
function stylesheetValueFor(element, prop) {
  const doc = element.ownerDocument;
  if (!doc) return null;
  let index = STYLESHEET_CACHE.get(doc);
  if (!index) {
    index = buildStylesheetIndex(doc);
    STYLESHEET_CACHE.set(doc, index);
  }
  let value = null;
  const type = element.tagName ? element.tagName.toLowerCase() : null;
  if (type && index.types[type] && index.types[type][prop] !== undefined) {
    value = index.types[type][prop];
  }
  const classAttr = element.getAttribute && element.getAttribute('class');
  if (classAttr) {
    for (const name of classAttr.split(/\s+/)) {
      if (
        name &&
        index.classes[name] &&
        index.classes[name][prop] !== undefined
      ) {
        value = index.classes[name][prop];
      }
    }
  }
  const id = element.getAttribute && element.getAttribute('id');
  if (id && index.ids[id] && index.ids[id][prop] !== undefined) {
    value = index.ids[id][prop];
  }
  return value;
}

export function getEffectivePaint(element, prop) {
  const styleRe = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, 'i');
  let node = element;
  // The drawing's own <svg> element is asked too: most outline icon sets
  // write fill="none" and the line's look there, once for every shape.
  while (node && node.tagName) {
    // style attribute wins over the presentation attribute at the same level
    const styleAttr = node.getAttribute && node.getAttribute('style');
    if (styleAttr) {
      const m = styleAttr.match(styleRe);
      if (m) return m[1].trim();
    }
    // A <style> rule outranks a presentation attribute, and loses to
    // the style attribute above. Same order the browser uses.
    const fromSheet = stylesheetValueFor(node, prop);
    if (fromSheet !== null && fromSheet !== '') return fromSheet;
    const attr = node.getAttribute && node.getAttribute(prop);
    if (attr !== null && attr !== undefined && attr !== '') return attr;
    node = node.parentElement;
  }
  return null;
}

/**
 * Split a compound path `d` attribute into individual subpath strings.
 * Uses svg-path-commander's parser so each returned subpath starts with an
 * absolute `M`, preserving coordinates when any subset is later concatenated.
 *
 * @param {string} pathData - SVG path `d` attribute value
 * @returns {string[]} Individual subpath strings (length >= 1)
 */
/**
 * How many closed shapes a traced drawing holds.
 *
 * Not the number of <path> elements: a tracer is free to put every shape in
 * one element, and both of the ones here do it to different degrees. Potrace
 * returns a single compound path; imagetracerjs folds each shape's holes into
 * the shape's own element. Counting elements under-reports both - "35
 * shapes" for the Bathroom icon while the editor beside it lists 52 - so
 * this counts what the editor counts.
 *
 * It counts move commands inside `d` rather than parsing, because it runs on
 * every conversion and `parseSvgElements` already does the expensive version
 * when the editor opens. A move is the only thing `M` or `m` can be in path
 * data, and the two agree exactly: measured on both engines' output for the
 * bird (7 and 6), the Bathroom icon (52 and 52) and the Harley sketch (5 and
 * 4), every count matched `analyzeSvg`.
 *
 * @param {string} svgString
 * @returns {number}
 */
export function countTracedShapes(svgString) {
  if (!svgString) return 0;
  let count = 0;
  const tags = /<path\b[^>]*>/g;
  let match;
  while ((match = tags.exec(svgString)) !== null) {
    const tag = match[0];
    // A traced region is one shape, whatever its holes.
    if (/\sdata-colour=/.test(tag)) {
      count += 1;
      continue;
    }
    const d = /\sd\s*=\s*"([^"]*)"/.exec(tag);
    const moves = d && d[1].match(/[Mm]/g);
    if (moves) count += moves.length;
  }
  return count;
}

function splitSubpaths(pathData) {
  if (!pathData) return [];
  const trimmed = pathData.trim();
  if (!trimmed) return [];
  try {
    const parsed = parsePathString(trimmed);
    const absolute = pathToAbsolute(parsed);
    const split = splitPath(absolute);
    const parts = split
      .map((subpath) => pathToString(subpath))
      .filter((s) => s.trim());
    return parts.length > 0 ? parts : [trimmed];
  } catch {
    // Fall back to the original string if parsing fails unexpectedly.
    return [trimmed];
  }
}

/**
 * The rings of one compound path, measured: polygon, winding sign, a point
 * inside. Shared by the two ring rules below.
 */
const RING_RULE_MAX_RINGS = 1500;

function measureRings(subpaths) {
  return subpaths.map(measureRing);
}

/** One ring of a compound path, measured (see measureRings). */
function measureRing(sp) {
  const { points } = polygonFromPathData(sp);
  const usable = points.length >= 3;
  const area = usable ? signedArea(points) : 0;
  // The probe for "is this ring inside that one" is the ring's own leftmost
  // vertex, not a point of its interior: the interior of a letter O's outer
  // ring is mostly its counter, and a probe there would put the outer ring
  // inside its own hole. A vertex is outside every ring nested in this one
  // and inside every ring around it, as long as rings do not touch.
  let probe = null;
  if (usable) {
    probe = points[0];
    for (const pt of points) {
      if (pt.x < probe.x || (pt.x === probe.x && pt.y < probe.y)) probe = pt;
    }
  }
  return {
    points,
    usable,
    area: Math.abs(area),
    sign: Math.sign(area),
    probe,
  };
}

/**
 * The ring of a traced region that is the region: the one with the largest
 * area. A tracer writes a region's holes as further rings of the same path;
 * whatever sits in those holes is a region of its own, with its own path.
 */
function outerRingOf(subpaths) {
  const rings = measureRings(subpaths);
  let best = 0;
  rings.forEach((r, i) => {
    if (r.area > rings[best].area) best = i;
  });
  return subpaths[best];
}

/**
 * Which rings of a drawn compound path are holes, under the path's own fill
 * rule: under even-odd a ring inside an odd number of the path's other rings;
 * under nonzero (the SVG default) a ring where the winding number, its own
 * turn plus every ring around it, comes to zero. The drawing's meaning, kept
 * when the rings become rows.
 *
 * @param {string[]} subpaths
 * @param {string|null} fillRule - The effective fill-rule, null for nonzero
 * @returns {boolean[]} One flag per ring
 */
function ringHoleFlags(subpaths, fillRule) {
  // A traced noise field is one path with thousands of rings, and testing
  // every ring against every other takes minutes at 4x CPU. Past this many
  // rings the path is read with every ring filled; no drawing a person
  // keeps has that many rings in one path.
  if (subpaths.length > RING_RULE_MAX_RINGS) return subpaths.map(() => false);
  const rings = measureRings(subpaths);
  return holeFlagsOf(rings, fillRule, 0, rings.length, ringBoxes(rings));
}

/**
 * The same flags, the rings measured and judged a slice at a time:
 * `checkpoint` is awaited every `every` rings of each pass. A traced
 * photograph is one path of hundreds of rings, and measuring them was the
 * one piece of the parse nothing could interrupt.
 */
async function ringHoleFlagsAsync(subpaths, fillRule, checkpoint, every) {
  if (subpaths.length > RING_RULE_MAX_RINGS) return subpaths.map(() => false);
  const rings = [];
  for (let i = 0; i < subpaths.length; i++) {
    if (i > 0 && i % every === 0) await checkpoint();
    rings.push(measureRing(subpaths[i]));
  }
  const boxes = ringBoxes(rings);
  const flags = [];
  for (let from = 0; from < rings.length; from += every) {
    if (from > 0) await checkpoint();
    const to = Math.min(from + every, rings.length);
    flags.push(...holeFlagsOf(rings, fillRule, from, to, boxes));
  }
  return flags;
}

/** Each ring's bounding box, null for one that cannot hold anything. */
function ringBoxes(rings) {
  return rings.map((r) => (r.usable ? boundsOf(r.points) : null));
}

/**
 * The hole flags of rings `from` to `to` (exclusive) of a measured list:
 * each against every bigger ring whose box holds its probe. One ring's
 * answer never depends on another's, so the sliced variant takes the list
 * in pieces and the answer is the same.
 */
function holeFlagsOf(rings, fillRule, from, to, boxes) {
  const evenOdd = String(fillRule || '').toLowerCase() === 'evenodd';
  const out = [];
  for (let j = from; j < to; j++) {
    const ring = rings[j];
    if (!ring.probe) {
      out.push(false);
      continue;
    }
    const pt = ring.probe;
    let depth = 0;
    let winding = ring.sign;
    for (let k = 0; k < rings.length; k++) {
      if (k === j) continue;
      const other = rings[k];
      const box = boxes[k];
      // Only a bigger ring can contain this one, and only one whose box
      // holds the probe; the polygon test runs on those alone.
      if (!other.usable || !box || other.area <= ring.area) continue;
      if (
        pt.x < box.minX ||
        pt.x > box.maxX ||
        pt.y < box.minY ||
        pt.y > box.maxY
      ) {
        continue;
      }
      if (pointInPolygon(pt, other.points)) {
        depth += 1;
        winding += other.sign;
      }
    }
    out.push(evenOdd ? depth % 2 === 1 : winding === 0);
  }
  return out;
}

/**
 * Parse an SVG string into an array of shape element descriptors.
 *
 * Each descriptor contains the DOM element, its path data string,
 * fill/stroke values, and computed luminance for classification.
 *
 * Compound paths (a single `<path>` whose `d` attribute contains
 * multiple M-command subpaths) are expanded so each subpath becomes
 * its own descriptor. This lets analyzeSvg and the workspace treat
 * each visual subpath as an independent element. Two rules keep that
 * honest: a traced region, a path carrying `data-colour`, is one
 * descriptor, its outer ring, because a tracer writes the region's holes as
 * rings of the same path and whatever sits in them is a region of its own
 * already (split per ring, a logo's figure becomes a solid disc over the
 * dot's own Hole, and no role on the disc can change anything); and a drawn
 * compound path's rings carry `ringHole` from the path's fill rule, so a
 * letter O's counter is a Hole and not a Raised disc that fills it.
 *
 * @param {string} svgString - Complete SVG markup
 * @returns {Array<{element: Element, pathData: string, fill: string, stroke: string, luminance: number|null, subpathIndex?: number}>}
 */
export function parseSvgElements(svgString) {
  const result = [];
  for (const element of shapeElementsOf(svgString)) {
    const parsed = parseShapeElement(element);
    const holes = parsed.needsHoleFlags
      ? ringHoleFlags(parsed.subpaths, parsed.fillRule)
      : null;
    pushParsedElement(result, element, parsed, holes);
  }
  return result;
}

/**
 * parseSvgElements a slice at a time: `checkpoint` is
 * awaited every `every` elements, and inside a compound path every `every`
 * rings, so a Cancel pressed while a traced drawing is parsed lands within
 * one slice. The result is exactly what parseSvgElements returns.
 *
 * @param {string} svgString - Complete SVG markup
 * @param {object} [options]
 * @param {Function} [options.checkpoint] - The conversion job's own, which
 *   yields to the page and throws on a Cancel
 * @param {number} [options.every] - Elements (or rings) per slice
 * @returns {Promise<Array>}
 */
export async function parseSvgElementsAsync(svgString, options = {}) {
  const every = options.every > 0 ? options.every : PARSE_SLICE;
  const checkpoint =
    typeof options.checkpoint === 'function'
      ? options.checkpoint
      : async () => {};
  const shapes = shapeElementsOf(svgString);
  const result = [];
  for (let i = 0; i < shapes.length; i++) {
    if (i > 0 && i % every === 0) await checkpoint();
    const element = shapes[i];
    const parsed = parseShapeElement(element);
    const holes = parsed.needsHoleFlags
      ? await ringHoleFlagsAsync(
          parsed.subpaths,
          parsed.fillRule,
          checkpoint,
          every
        )
      : null;
    pushParsedElement(result, element, parsed, holes);
  }
  return result;
}

/**
 * The shape elements of a drawing in document order; none when the text is
 * not an SVG.
 */
function shapeElementsOf(svgString) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgString, 'image/svg+xml');
  const svg = doc.querySelector('svg');
  if (!svg) return [];

  // Use querySelectorAll('*') + filter for reliable document-order results.
  // Comma-separated selectors in querySelectorAll may not return document
  // order in all DOM implementations (observed in jsdom).
  return Array.from(svg.querySelectorAll('*')).filter((el) =>
    SHAPE_TAGS.has(el.tagName.toLowerCase())
  );
}

/** One element's geometry and paint, before its rings are told apart. */
function parseShapeElement(element) {
  const rawPathData = elementToPathData(element);
  const baking = bakeElementTransforms(element, rawPathData);
  const pathData = baking.pathData;
  // Resolve paint from attribute, style attribute, or ancestors
  const rawFill = getEffectivePaint(element, 'fill');
  const fill = rawFill ?? '';
  const stroke = getEffectivePaint(element, 'stroke') ?? '';
  // SVG default fill is black when unset anywhere in the tree
  const resolvedFill =
    rawFill === null ? '#000000' : resolveColorToHex(rawFill);
  const luminance = resolvedFill !== null ? parseLuminance(resolvedFill) : null;

  const subpaths = splitSubpaths(pathData);
  const colourRegion =
    subpaths.length > 1 && element.hasAttribute('data-colour');
  const needsHoleFlags = subpaths.length > 1 && !colourRegion;
  return {
    pathData,
    fill,
    stroke,
    luminance,
    baking,
    subpaths,
    colourRegion,
    needsHoleFlags,
    fillRule: needsHoleFlags ? getEffectivePaint(element, 'fill-rule') : null,
  };
}

/** The parsed element's entries in the list: one per ring, or one. */
function pushParsedElement(result, element, parsed, holes) {
  const { pathData, fill, stroke, luminance, baking, subpaths } = parsed;
  if (parsed.colourRegion) {
    result.push({
      element,
      pathData: outerRingOf(subpaths),
      fill,
      stroke,
      luminance,
      transformBaked: baking.baked,
      transformScale: baking.scale,
      transformBakeFailed: baking.failed,
    });
  } else if (parsed.needsHoleFlags) {
    subpaths.forEach((sp, idx) => {
      result.push({
        element,
        pathData: sp,
        fill,
        stroke,
        luminance,
        subpathIndex: idx,
        ringHole: holes[idx] === true,
        transformBaked: baking.baked,
        transformScale: baking.scale,
        transformBakeFailed: baking.failed,
      });
    });
  } else {
    result.push({
      element,
      pathData,
      fill,
      stroke,
      luminance,
      transformBaked: baking.baked,
      transformScale: baking.scale,
      transformBakeFailed: baking.failed,
    });
  }
}

/**
 * The paper a plain drawing sits on, or null.
 *
 * The frame is the one root of the nesting tree, filled and light (over
 * the luminance threshold `classifyElements` uses), with something else
 * drawn on it. A closed shape is inside it by the tree's own containment;
 * an open path (a stroke the classifier will convert) counts as inside when
 * its bounds are. Two light roots side by side are two shapes, not a paper;
 * a dark root is artwork, whatever sits inside it; a light root alone is
 * the whole design. None of those is a frame.
 *
 * @param {Array} elements - Output of parseSvgElements()
 * @param {{nodes: Array, roots: Array}} tree - Their nesting tree
 * @param {{luminanceThreshold?: number}} [options]
 * @returns {Element|null} The frame's DOM element
 */
function plainFrameOf(elements, tree, options = {}) {
  const { luminanceThreshold = 200 } = options;
  const roots = (tree && tree.roots) || [];
  if (roots.length !== 1) return null;
  const root = elements[roots[0]];
  if (!root || root.ringHole) return null;
  const fillLower = (root.fill || '').toLowerCase();
  if (fillLower === 'none' || fillLower === 'transparent') return null;
  if (root.luminance === null || !(root.luminance > luminanceThreshold)) {
    return null;
  }
  const frame = root.element;
  const nodes = (tree && tree.nodes) || [];
  let frameBounds = null;
  let somethingOnIt = false;
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i];
    if (el.element === frame) continue;
    const node = nodes[i];
    if (node && !node.degenerate) {
      // A closed shape: the tree already placed it inside the one root.
      somethingOnIt = true;
      continue;
    }
    const { points } = polygonFromPathData(el.pathData);
    if (points.length === 0) continue;
    if (!frameBounds) {
      frameBounds = boundsOf(polygonFromPathData(root.pathData).points);
    }
    const b = boundsOf(points);
    if (
      b.minX < frameBounds.minX ||
      b.maxX > frameBounds.maxX ||
      b.minY < frameBounds.minY ||
      b.maxY > frameBounds.maxY
    ) {
      return null;
    }
    somethingOnIt = true;
  }
  return somethingOnIt ? frame : null;
}

/**
 * What the Colors mode's wall becomes on a charm: left out, the artwork
 * Raised.
 *
 * `separateColours` marks every path of the background color
 * `data-background="true"`. Decided by luminance alone, a logo of white
 * artwork on a navy ground would come out backwards: the navy wall
 * (luminance under the threshold) Raised and the white lettering
 * (luminance over it) Hole, so the charm renders as a dark plate with the
 * logo cut out of it.
 *
 * The rule, by the separation's own facts rather than by luminance:
 *   - a wall path at nesting depth 0 is the ground the picture sits on, and
 *     a charm does not print its ground: **Ignore**;
 *   - a wall path inside a kept shape is a counter or an island - the middle
 *     of an R, the hole in an A - and that is a **Hole**;
 *   - every other color is the artwork: **Raised**, whatever its luminance.
 *
 * It fires only when there is something else to raise. On a one-color
 * drawing `pickBackground` returns index 0 regardless, so the artwork
 * carries the flag: nine library icons all separate into black paths every
 * one of which is "the wall". A rule that ignored the wall unconditionally
 * would empty them.
 *
 * @param {Array} elements - Output of parseSvgElements()
 * @param {{nodes: Array}|null} [nestingTree] - Reuse a tree already built
 * @returns {Object} Element index to forced role; empty when the rule does
 *   not apply, which leaves every existing drawing exactly as it was
 */
/**
 * The separation's facts about a drawing, as the wall rule reads them: which
 * elements are flagged as the wall, whether anything else is there to raise,
 * and (when nothing is flagged) whether a light filled shape could be the
 * paper. One reading, shared by the rule and by nestingTreeNeeded so the two
 * cannot drift.
 */
function wallFacts(elements, options = {}) {
  const isWall = (el) =>
    el && el.element && typeof el.element.getAttribute === 'function'
      ? el.element.getAttribute('data-background') === 'true'
      : false;
  const walls = [];
  let somethingElse = false;
  elements.forEach((el, i) => {
    if (isWall(el)) walls.push(i);
    else somethingElse = true;
  });
  const { luminanceThreshold = 200 } = options;
  const hasLightFill =
    walls.length === 0 &&
    elements.some((el) => {
      const fillLower = (el.fill || '').toLowerCase();
      return (
        fillLower !== 'none' &&
        fillLower !== 'transparent' &&
        !el.ringHole &&
        el.luminance !== null &&
        el.luminance > luminanceThreshold
      );
    });
  return { walls, somethingElse, hasLightFill };
}

/**
 * Whether the wall rule will want a nesting tree for this drawing. A host
 * that knows builds the tree a slice at a time between two
 * checkpoints and hands it to wallRoleOverrides, so the analysis never
 * holds the thread for it.
 *
 * @param {Array} elements - Output of parseSvgElements()
 * @returns {boolean}
 */
export function nestingTreeNeeded(elements, options = {}) {
  if (!Array.isArray(elements) || elements.length === 0) return false;
  const { walls, somethingElse, hasLightFill } = wallFacts(elements, options);
  return somethingElse && (walls.length > 0 || hasLightFill);
}

export function wallRoleOverrides(elements, nestingTree = null, options = {}) {
  const out = {};
  if (!Array.isArray(elements) || elements.length === 0) return out;
  const { walls, somethingElse, hasLightFill } = wallFacts(elements, options);
  if (!somethingElse) return out;

  if (walls.length === 0) {
    // A drawing that never went through the separation carries no flag, but
    // a drawing program leaves the same ground behind: one light shape under
    // everything. Judged by luminance alone it is a Cut out, and the automatic
    // pass, which subtracts every cut-out from everything, would erase the
    // bird fixture to an empty design while the editor, whose paint only cuts
    // inside a shape that encloses the cut-out, keeps the bird.
    //
    // A drawing with no light filled shape has no paper to find, and skips
    // the nesting tree it would otherwise build for nothing.
    if (!hasLightFill) return out;
    const tree = nestingTree || buildNestingTree(elements);
    const frame = plainFrameOf(elements, tree, options);
    if (frame !== null) {
      // Every ring of the frame carries its role, for the reason below.
      elements.forEach((el, i) => {
        if (el.element === frame) out[i] = 'ignore';
      });
    }
    return out;
  }

  const tree = nestingTree || buildNestingTree(elements);
  const depth = new Map(
    ((tree && tree.nodes) || []).map((n) => [n.index, n.depth])
  );

  // The decision is per path, never per subpath. `parseSvgElements` splits
  // every `d` into its rings, and a traced region's inner rings are its
  // holes: the navy wall of a logo is one path whose inner rings are the
  // letters themselves. Decided per ring, those letter-shaped rings would be
  // Holes and the charm would come out with the lettering drawn in outline.
  // A path's outermost ring says where the path sits, and every ring of it
  // carries that one role; the even-odd fill inside the path does the rest.
  const shallowest = new Map();
  elements.forEach((el, i) => {
    const node = el.element;
    const d = depth.get(i) || 0;
    const seen = shallowest.get(node);
    if (seen === undefined || d < seen) shallowest.set(node, d);
  });

  for (const i of walls) {
    const d = shallowest.get(elements[i].element) || 0;
    // Depth 0 is the ground the picture sits on and a charm does not print
    // it; deeper is an island of wall inside artwork - a letter's counter.
    out[i] = d > 0 ? 'hole' : 'ignore';
  }
  elements.forEach((el, i) => {
    if (out[i] === undefined) out[i] = el.ringHole ? 'hole' : 'foreground';
  });
  return out;
}

/**
 * Classify parsed SVG elements by their role in the compound path.
 *
 * - Elements with luminance > threshold → 'hole'
 * - Elements with luminance ≤ threshold → 'foreground'
 * - Elements with fill="none" and a stroke:
 *   - 'convert' (default): expand stroke to filled outline, classify by stroke color
 *   - 'ignore': exclude from compound path
 *   - 'foreground'/'hole': assign that role directly
 *
 * @param {Array} elements - Output of parseSvgElements()
 * @param {object} [options]
 * @param {string} [options.strokeHandling='convert'] - How to handle stroke-only elements
 * @param {number} [options.luminanceThreshold=200] - Luminance above this → hole
 * @param {object} [options.roleOverrides] - Map of element index → forced role
 * @returns {Array} Elements with added `role` property
 */
export function classifyElements(elements, options = {}) {
  const {
    strokeHandling = 'convert',
    luminanceThreshold = 200,
    roleOverrides = {},
  } = options;

  return elements.map((el, index) => {
    if (roleOverrides[index]) {
      return { ...el, role: roleOverrides[index] };
    }

    let role;
    const fillLower = (el.fill || '').toLowerCase();
    const hasFill = fillLower !== 'none' && fillLower !== 'transparent';
    const hasStroke = el.stroke !== '' && el.stroke.toLowerCase() !== 'none';

    if (!hasFill && hasStroke) {
      if (strokeHandling === 'convert') {
        const line = lineStyleOf(el);
        const expandedPath = strokeToFill(el.pathData, line.width, line.cap, {
          lineJoin: line.join,
          miterLimit: line.miterLimit,
        });
        const strokeColor = resolveColorToHex(el.stroke);
        const strokeLum =
          strokeColor !== null ? parseLuminance(strokeColor) : null;
        role =
          strokeLum !== null && strokeLum > luminanceThreshold
            ? 'hole'
            : 'foreground';
        return { ...el, pathData: expandedPath, role, strokeConverted: true };
      }
      role = strokeHandling;
    } else if (el.ringHole) {
      // A ring the drawing itself cuts out of its path.
      role = 'hole';
    } else if (el.luminance !== null && el.luminance > luminanceThreshold) {
      role = 'hole';
    } else {
      role = 'foreground';
    }

    return { ...el, role };
  });
}

/**
 * Offset one element's path ring by ring, with each ring's own sign.
 *
 * "+" means more ink. An element's path is read as the drawing it is (a ring
 * inside a ring is a hole), a solid ring grows by the offset and a hole ring
 * shrinks by it, and the rings come back as one clean region: a letter O at
 * +0.3 mm is a fatter O, not an O shifted outward. A Cut out element is a
 * hole in the design, so for it every sign flips: "+" shrinks the cut and
 * grows its islands. A hole shrunk to nothing is closed; an element shrunk
 * to nothing is gone (an empty path).
 *
 * `offsetPath` samples the whole `d` as one polygon: right for a single
 * ring, and on a drawn line (two rings) it moves the line instead of
 * thickening it - on a 10-unit square line, +0.3 mm grows the outer ring
 * and the inner ring by 2.14 units, the line 10 wide still, shifted
 * outward.
 *
 * @param {string} pathData
 * @param {number} delta - In SVG units, before the sign
 * @param {object} engine - The ring-geometry module
 * @param {object} [options]
 * @param {string} [options.role='foreground'] - 'hole' flips every sign
 * @returns {string} The offset region's path data; '' when nothing is left
 */
export function offsetRings(
  pathData,
  delta,
  engine,
  { role = 'foreground' } = {}
) {
  if (!delta || !pathData || typeof pathData !== 'string') return pathData;
  const rings = engine.ringsFromPathData(pathData);
  if (rings.length === 0) return pathData;
  const sign = role === 'hole' ? -1 : 1;
  const region = offsetDrawing(engine, rings, () => delta * sign);
  return region.length > 0 ? engine.ringsToPathData(region) : '';
}

/**
 * Apply per-element polygon offsets to classified SVG elements.
 *
 * For each element whose corresponding offset value is non-zero, the path
 * is offset ring by ring through `offsetRings`. Elements with role 'ignore'
 * are never offset. The offset values are in SVG coordinate units — callers
 * convert from mm using mmToSvgUnits().
 *
 * @param {Array} classifiedElements - Output of classifyElements()
 * @param {number[]} offsets - Per-element offset in SVG units (parallel array)
 * @param {object} engine - The ring-geometry module (the offset needs
 *   the rings, and the engine lives in the lazy chunk the caller holds)
 * @returns {Array} Elements with pathData replaced where offset was applied
 */
export function applyPerPathOffsets(classifiedElements, offsets, engine) {
  if (!offsets || offsets.length === 0) return classifiedElements;

  return classifiedElements.map((el, i) => {
    const offset = offsets[i];
    if (!offset || offset === 0) return el;
    if (el.role === 'ignore') return el;
    // Asked for only when a ring is about to be offset: a column of zeros
    // is the usual call and needs no engine.
    if (!engine) {
      throw new Error('applyPerPathOffsets needs the ring engine');
    }

    const newPathData = offsetRings(el.pathData, offset, engine, {
      role: el.role,
    });
    return { ...el, pathData: newPathData };
  });
}

/**
 * Flatten classified elements into a single compound-path SVG string.
 *
 * Unions all foreground paths, unions all hole paths, then subtracts
 * holes from foreground via path-bool Difference. The result is a
 * single `<path>` element with evenodd-compatible winding.
 *
 * Every boolean operation is individually guarded: if path-bool throws or
 * returns nothing, the offending shape is appended verbatim to the compound
 * path (evenodd rendering keeps holes working) and a warning is recorded.
 * Geometry is never dropped and this function never throws on bad input.
 *
 * @param {Array} classifiedElements - Output of classifyElements()
 * @param {object} [svgMeta] - SVG container attributes to preserve
 * @param {string} [svgMeta.viewBox]
 * @param {string} [svgMeta.width]
 * @param {string} [svgMeta.height]
 * @param {string[]} [warningsOut] - Optional sink for merge-fallback warnings
 * @returns {string|null} SVG string with one <path>, or null if no foreground
 */
export function flattenToCompoundPath(
  classifiedElements,
  svgMeta = {},
  warningsOut = null
) {
  const foreground = classifiedElements.filter(
    (el) => el.role === 'foreground' && el.pathData
  );
  const holes = classifiedElements.filter(
    (el) => el.role === 'hole' && el.pathData
  );
  if (foreground.length === 0) return null;

  // Keep all pieces a boolean op returns (differences can split shapes)
  const joinPieces = (pieces) => pieces.map(pathToPathData).join(' ');

  let fallbackCount = 0;

  // Union all foreground shapes into one d string
  let fgD = foreground[0].pathData;
  const fgFallbacks = [];
  for (let i = 1; i < foreground.length; i++) {
    try {
      const result = pathBoolean(
        pathFromPathData(fgD),
        FillRule.EvenOdd,
        pathFromPathData(foreground[i].pathData),
        FillRule.EvenOdd,
        PathBooleanOperation.Union
      );
      if (result.length > 0) {
        fgD = joinPieces(result);
      } else {
        fgFallbacks.push(foreground[i].pathData);
        fallbackCount++;
      }
    } catch {
      fgFallbacks.push(foreground[i].pathData);
      fallbackCount++;
    }
  }

  const nativeHoles = holes.filter((el) => !el.strokeConverted);
  const convertedHoles = holes.filter((el) => el.strokeConverted);

  // Union all hole shapes into one d string
  const holeFallbacks = [];
  if (nativeHoles.length > 0) {
    let holeD = nativeHoles[0].pathData;
    for (let i = 1; i < nativeHoles.length; i++) {
      try {
        const result = pathBoolean(
          pathFromPathData(holeD),
          FillRule.EvenOdd,
          pathFromPathData(nativeHoles[i].pathData),
          FillRule.EvenOdd,
          PathBooleanOperation.Union
        );
        if (result.length > 0) {
          holeD = joinPieces(result);
        } else {
          holeFallbacks.push(nativeHoles[i].pathData);
          fallbackCount++;
        }
      } catch {
        holeFallbacks.push(nativeHoles[i].pathData);
        fallbackCount++;
      }
    }

    // Subtract holes; on failure append them as evenodd subpaths instead
    try {
      const result = pathBoolean(
        pathFromPathData(fgD),
        FillRule.EvenOdd,
        pathFromPathData(holeD),
        FillRule.EvenOdd,
        PathBooleanOperation.Difference
      );
      if (result.length > 0) {
        fgD = joinPieces(result);
      }
    } catch {
      holeFallbacks.push(holeD);
      fallbackCount++;
    }
  }

  let compoundD = fgD;
  for (const d of fgFallbacks) {
    compoundD += ' ' + d;
  }
  for (const d of holeFallbacks) {
    compoundD += ' ' + d;
  }
  for (const ch of convertedHoles) {
    compoundD += ' ' + ch.pathData;
  }

  if (fallbackCount > 0 && Array.isArray(warningsOut)) {
    warningsOut.push(
      `${fallbackCount} shape(s) could not be merged and were appended as-is`
    );
  }
  const { viewBox, width, height } = svgMeta;

  let attrs = 'xmlns="http://www.w3.org/2000/svg"';
  if (viewBox) attrs += ` viewBox="${viewBox}"`;
  if (width) attrs += ` width="${width}"`;
  if (height) attrs += ` height="${height}"`;

  return `<svg ${attrs}><path d="${compoundD}" fill="black" fill-rule="evenodd"/></svg>`;
}

/**
 * Flatten a design into one compound-path SVG per layer.
 *
 * The stacked-mask law, which is the containment law seen from the
 * printer's side: layer L carries the full regions of every element
 * assigned to L and to every layer below it. A layer 2 element is embossed
 * in layer 1 and in layer 2 - each pass lays down a smaller mask on top of
 * the last, so nested regions accumulate height and nothing is ever left
 * standing on air.
 *
 * Not rings, and not per-layer differences: full regions, stacked. A
 * stepped pyramid built this way comes out watertight.
 *
 * Layer 1 therefore costs what a single flatten costs, and each deeper
 * layer holds strictly fewer elements than the one before it.
 *
 * @param {Array} classifiedElements - Output of classifyElements()
 * @param {Array<number>} layers - Layer per element, positionally aligned
 * @param {number} limit - How many layers to emit
 * @param {object} [svgMeta] - viewBox/width/height for the written SVG
 * @param {string[]} [warningsOut] - Receives flatten fallback warnings
 * @returns {Array<string|null>} One SVG per layer; null where a layer has
 *   nothing to build
 */
/**
 * The design's outer silhouette: its outline with every hole filled.
 *
 * A traced bird becomes a bird-shaped pendant. Two facts shape this, and
 * without either one the pendant comes out wrong in a way that renders
 * perfectly and prints as rubbish.
 *
 * It works on the raw geometry, not the converted geometry. The bird's own
 * outline is a stroke - `fill="none" stroke="#1a1a1a" stroke-width="14"` -
 * and strokeToFill turns a stroke into a thin band. Built from the
 * converted paths the pendant would be a hollow ring with the eye and the
 * feathers floating in the hole. The raw subpath, implicitly closed, is the
 * shape the eye sees, and filling it is the whole point of a silhouette.
 *
 * And the outermost shape of a traced photograph is almost never the
 * drawing. This repo's bird fixture has one root: a full-bleed
 * `<rect fill="#efe9dc">`, the paper it was drawn on. Taking roots naively
 * gives a 600x450 rectangle, so every traced photograph would make a
 * rectangular pendant. A root classified as a hole is a background, and
 * this descends past it to the shapes drawn on it.
 *
 * Below the top level, roles stop mattering: a hole is a hole in the RELIEF,
 * not a hole in the pendant. Something marked "cut out" should not saw the
 * body in half.
 *
 * @param {Array} rawElements - Output of parseSvgElements(), NOT classified
 * @param {Array<string>} roles - Role per element, positionally aligned
 * @param {object} [svgMeta] - viewBox/width/height of the source
 * @param {string[]} [warningsOut] - Receives flatten fallback warnings
 * @returns {string|null} One compound-path SVG, or null when there is no shape
 */
export function flattenSilhouette(
  rawElements,
  roles,
  svgMeta = {},
  warningsOut = null
) {
  if (!Array.isArray(rawElements) || rawElements.length === 0) return null;
  const roleAt = (i) => (Array.isArray(roles) ? roles[i] : 'foreground');

  // The tree is built on the RAW outlines, which is also the only tree that
  // matches what a person sees: converting strokes first would put the bird
  // INSIDE its own outline band rather than being it.
  const tree = buildNestingTree(rawElements);

  const outline = [];
  const visit = (index, depth) => {
    const el = rawElements[index];
    const node = tree.nodes[index];
    if (!el || !node || depth > 4) return;
    const role = roleAt(index);
    if (role !== 'hole' && role !== 'ignore' && el.pathData) {
      outline.push({ ...el, role: 'foreground' });
      return;
    }
    for (const child of node.children) visit(child, depth + 1);
  };
  for (const root of tree.roots) visit(root, 0);

  if (outline.length === 0) return null;
  const svg = flattenToCompoundPath(outline, svgMeta, warningsOut);
  if (!svg) return null;
  // Normalized against its own outline, so the body and the relief files land
  // on one canvas and a model needs one scale factor for both.
  return normalizeLayerStack([svg])[0];
}

/**
 * True when every element is a subpath of one traced path: the drawing the
 * editor joins into a single even-odd path rather than combining by role.
 *
 * @param {Array} elements
 * @returns {boolean}
 */
export function isCompoundOnly(elements) {
  return (
    Array.isArray(elements) &&
    elements.length > 1 &&
    elements.every(
      (el) =>
        el.subpathIndex !== undefined && el.element === elements[0].element
    )
  );
}

/**
 * Which rows of a traced drawing make up one layer. The editor joins a
 * traced drawing's kept rows into one even-odd path, so a row is ink or
 * hole by how many kept rows stand around it, whatever its role says. A
 * raised ink row takes the holes directly inside it, so a wire loop raised
 * to layer 2 stays a wire there instead of filling solid; an ink row inside
 * one of those holes rises only when it is raised itself.
 *
 * @param {Array} elements - With the person's roles; 'ignore' is not kept
 * @param {number[]} layers - Each row's layer
 * @param {number} layer - The layer being written
 * @param {{nodes: Array}} tree - The drawing's nesting tree
 * @returns {Array} The rows, in drawing order
 */
export function compoundLayerRows(elements, layers, layer, tree) {
  const nodes = tree?.nodes || [];
  const kept = elements.map((el) => el.role !== 'ignore' && !!el.pathData);
  const keptParent = (i) => {
    let p = nodes[i]?.parent ?? null;
    while (p !== null && !kept[p]) p = nodes[p]?.parent ?? null;
    return p;
  };
  const depth = new Map();
  const depthOf = (i) => {
    if (!depth.has(i)) {
      const p = keptParent(i);
      depth.set(i, p === null ? 0 : depthOf(p) + 1);
    }
    return depth.get(i);
  };
  const inLayer = new Map();
  const included = (i) => {
    if (!inLayer.has(i)) {
      let yes = false;
      if (kept[i]) {
        if (depthOf(i) % 2 === 0) yes = (layers[i] || 1) >= layer;
        else {
          const p = keptParent(i);
          yes = p !== null && included(p);
        }
      }
      inLayer.set(i, yes);
    }
    return inLayer.get(i);
  };
  return elements.filter((_, i) => included(i));
}

/** Rows joined into one even-odd path, as the editor joins a traced drawing. */
function joinSubpaths(rows, svgMeta = {}) {
  if (rows.length === 0) return null;
  const { viewBox, width, height } = svgMeta;
  let attrs = 'xmlns="http://www.w3.org/2000/svg"';
  if (viewBox) attrs += ` viewBox="${viewBox}"`;
  if (width) attrs += ` width="${width}"`;
  if (height) attrs += ` height="${height}"`;
  const d = rows.map((el) => el.pathData).join(' ');
  return `<svg ${attrs}><path d="${d}" fill="black" fill-rule="evenodd"/></svg>`;
}

export function flattenLayers(
  classifiedElements,
  layers,
  limit,
  svgMeta = {},
  warningsOut = null,
  options = {}
) {
  const out = [];
  if (!Array.isArray(classifiedElements) || !Array.isArray(layers)) return out;
  const count = Math.max(0, Math.min(limit || 0, LAYER_EMIT_CAP));
  const raw = [];

  if (options.compound && !options.solid) {
    const tree = buildNestingTree(classifiedElements);
    for (let layer = 1; layer <= count; layer++) {
      const rows = compoundLayerRows(classifiedElements, layers, layer, tree);
      // Joined, a grown ring would invert the fill of what it reaches.
      raw.push(
        rows.some((el) => el.offset)
          ? options.flattenRows(rows, svgMeta, warningsOut)
          : joinSubpaths(rows, svgMeta)
      );
    }
    return normalizeLayerStack(raw);
  }

  for (let layer = 1; layer <= count; layer++) {
    const forThisLayer = classifiedElements
      .filter((el, i) => (layers[i] || 1) >= layer)
      // Solid mode, for the bridge-less stencil. There, depth alone decides
      // and every cut must be one solid region: layer 1's cut is the letter
      // A including where its counter will be, because the counter is cut at
      // layer 1 too and only becomes its own shape at layer 2. That is the
      // whole reason the method needs no bridges - no cut is ever an annulus,
      // so nothing is ever left connected to nothing.
      //
      // Without it the letter A is two subpaths, its counter a hole, and
      // layer 2 is null, because the counter is classified 'hole' and a
      // compound path with no foreground is nothing.
      //
      // The charm keeps roles on purpose - there a hole IS a hole in the
      // relief, and the walls of a counter must not close over as the stack
      // rises. One law, two different jobs.
      .map((el) => (options.solid ? { ...el, role: 'foreground' } : el));
    // `options.flattenRegion` is the ring engine's flatten, handed in by the
    // caller. It cannot be imported here - the ring engine lives in a lazy
    // chunk and its wrapper lives in the workspace, which imports this file -
    // so the caller supplies it and this stays the dependency-free end.
    // Without it the pairwise compound-path flatten runs, which is what the
    // stencil's own tests exercise.
    const flattenRegion =
      typeof options.flattenRegion === 'function'
        ? options.flattenRegion
        : flattenToCompoundPath;
    raw.push(
      forThisLayer.length === 0
        ? null
        : flattenRegion(forThisLayer, svgMeta, warningsOut)
    );
  }
  return normalizeLayerStack(raw);
}

/**
 * Put every layer on one shared, normalized canvas sized from layer 1.
 *
 * Four facts about OpenSCAD 2026.01.03 decide this, and each would
 * otherwise produce geometry that looks correct from directly above:
 *
 *   1. resize() fits the content bounding box, not the document. Fitting
 *      each layer to the charm face independently scales an 8 mm inner
 *      square up to 20 mm, the same size as the 36 mm outer one. Three
 *      identical slabs.
 *   2. import(center = false) preserves absolute user coordinates (a probe
 *      comes back at 2..38 and 16..24 exactly), so layers already share one
 *      coordinate system and need one transform between them.
 *   3. OpenSCAD honors a <g transform> on import: a translate+scale wrapper
 *      moves a square from 16..24 to 12..28 as written.
 *   4. A width with no unit is pixels, converted at 72 dpi: a 100-wide
 *      document comes in at 35.28 mm. The unit is therefore always written.
 *
 * And one quirk worth naming: OpenSCAD maps the viewBox as x_out = x - minX
 * but y_out = (height - minY) - y, so a NEGATIVE minY shifts the result by
 * twice itself. The canvas is always written with minX and minY at zero, and
 * then the mapping is simply a y flip inside [0,W] x [0,H] - the same flip the
 * single-design path already lives with, so the two agree.
 *
 * The result: layer 1 spans the full canvas width, deeper layers sit inside it
 * at their true relative size and position, and the model needs one scale
 * factor plus the aspect it already carries.
 *
 * @param {Array<string|null>} svgs - Per-layer SVGs, layer 1 first
 * @returns {Array<string|null>} The same list on the normalized canvas
 */
function normalizeLayerStack(svgs) {
  const first = svgs.find((v) => v);
  if (!first) return svgs;
  const d = /\sd="([^"]*)"/.exec(first);
  if (!d) return svgs;

  const { points } = polygonFromPathData(d[1]);
  const box = boundsOf(points);
  if (!box) return svgs;
  const width = box.maxX - box.minX;
  const height = box.maxY - box.minY;
  if (!(width > 0) || !(height > 0)) return svgs;

  const scale = LAYER_CANVAS_SPAN / width;
  const canvasH = round6(height * scale);
  // translate(a,b) scale(s) scales first, so this lands the design's own
  // bounding box exactly on [0, SPAN] x [0, canvasH].
  const t =
    `translate(${round6(-scale * box.minX)},${round6(-scale * box.minY)}) ` +
    `scale(${round6(scale)})`;
  const open =
    `<svg xmlns="http://www.w3.org/2000/svg" ` +
    `width="${LAYER_CANVAS_SPAN}mm" height="${canvasH}mm" ` +
    `viewBox="0 0 ${LAYER_CANVAS_SPAN} ${canvasH}">` +
    `<g transform="${t}">`;

  return svgs.map((svg) =>
    svg
      ? svg.replace(/^<svg[^>]*>/, open).replace(/<\/svg>$/, '</g></svg>')
      : null
  );
}

function round6(n) {
  return Math.round(n * 1e6) / 1e6;
}

/**
 * Read back a layer file written by normalizeLayerStack: the path data, the
 * canvas it is normalized to, and the transform BETWEEN the two.
 *
 * The path data inside a layer file is still in the design's own user
 * units; the `<g transform>` is what puts it on the normalized canvas. A
 * reader that takes the `d` and the viewBox and nothing else is holding two
 * coordinate systems and has no way to know it: it would fit 119.81 units
 * of a cat drawing as if they were 100, a 1.198x error on that SVG and 5x
 * on a 503-pixel raster trace - a 285 mm cat on a 100 mm plate. So this is
 * the one reader of a layer file, it always hands back the transform beside
 * the data, and the caller applies it exactly once.
 *
 * @param {string|null} layerSvg - One entry of a flattenLayers result
 * @returns {{pathData: string, canvasSpan: number, canvasHeight: number,
 *   transform: {scale: number, dx: number, dy: number}|null}|null}
 */
export function readLayerFile(layerSvg) {
  if (!layerSvg || typeof layerSvg !== 'string') return null;
  const pathData = / d="([^"]*)"/.exec(layerSvg)?.[1];
  if (!pathData) return null;
  const vb = /viewBox="0 0 ([\d.eE+-]+) ([\d.eE+-]+)"/.exec(layerSvg);
  const t =
    /<g transform="translate\(([^,)]+),([^)]+)\) scale\(([^)]+)\)"/.exec(
      layerSvg
    );
  const num = (s) => {
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : null;
  };
  const scale = t ? num(t[3]) : null;
  const dx = t ? num(t[1]) : null;
  const dy = t ? num(t[2]) : null;
  return {
    pathData,
    canvasSpan: vb ? (num(vb[1]) ?? LAYER_CANVAS_SPAN) : LAYER_CANVAS_SPAN,
    canvasHeight: vb ? (num(vb[2]) ?? LAYER_CANVAS_SPAN) : LAYER_CANVAS_SPAN,
    transform:
      scale !== null && dx !== null && dy !== null ? { scale, dx, dy } : null,
  };
}

/**
 * The width every layer file is normalized to, in millimeters of SVG canvas.
 * A CONTRACT between this emitter and any tile that reads layer files: the
 * model multiplies by one scale factor to reach the size it wants, and may
 * not be changed without changing them together.
 */
export const LAYER_CANVAS_SPAN = 100;

/**
 * Full SVG preparation pipeline.
 *
 * Parses, classifies, and flattens a multi-element SVG into a single
 * compound-path SVG suitable for OpenSCAD import(). Single-element SVGs
 * pass through unchanged.
 *
 * @param {string} svgString - Complete SVG markup
 * @param {object} [options] - Passed to classifyElements(). Additionally
 *   supports `warningsOut` (string[]) to receive flatten fallback warnings.
 * @returns {string} Prepared SVG string (compound path or original)
 */
export function prepareSvg(svgString, options = {}) {
  if (!needsPreparation(svgString)) return svgString;

  const parser = new DOMParser();
  const doc = parser.parseFromString(svgString, 'image/svg+xml');
  const svg = doc.querySelector('svg');
  if (!svg) return svgString;

  const svgMeta = {
    viewBox: svg.getAttribute('viewBox') || '',
    width: svg.getAttribute('width') || '',
    height: svg.getAttribute('height') || '',
  };

  const elements = parseSvgElements(svgString);
  // The wall rule again, for the drawings that never open the editor: the
  // caller's own overrides are a person's choices and still win over the rule.
  const classified = classifyElements(elements, {
    ...options,
    roleOverrides: {
      ...wallRoleOverrides(elements, null, options),
      ...(options.roleOverrides || {}),
    },
  });
  const result = flattenToCompoundPath(
    classified,
    svgMeta,
    options.warningsOut || null
  );
  return result || svgString;
}

/**
 * Check whether an SVG element is inside a non-rendering container
 * (<defs>, <clipPath>, <mask>, <symbol>, <marker>, <pattern>).
 * @param {Element} element - SVG DOM element
 * @returns {boolean}
 */
function isInsideNonRenderingScope(element) {
  let parent = element.parentElement;
  while (parent) {
    if (NON_RENDERING_CONTAINERS.has(parent.tagName.toLowerCase())) return true;
    parent = parent.parentElement;
  }
  return false;
}

/**
 * Measure the width-to-height ratio of an SVG's renderable geometry.
 *
 * OpenSCAD's resize([w, 0], auto) rescales the imported GEOMETRY bounding
 * box, so the ratio that matters for fit is the united bbox of every shape
 * OpenSCAD will render (it fills all shapes regardless of paint, so
 * stroke-only elements count too), excluding non-rendering scopes (defs,
 * clipPath, ...). Transforms are already baked by parseSvgElements.
 *
 * @param {string} svgString - Complete SVG markup
 * @returns {number|null} width/height (rounded to 4 decimals), or null when
 *   there is nothing measurable (no shapes, or degenerate zero extent)
 */
export function measureSvgAspect(svgString) {
  try {
    const elements = parseSvgElements(svgString);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const el of elements) {
      if (isInsideNonRenderingScope(el.element)) continue;
      if (!el.pathData) continue;
      const box = getPathBBox(el.pathData);
      if (
        !box ||
        !Number.isFinite(box.x) ||
        !Number.isFinite(box.y) ||
        !Number.isFinite(box.width) ||
        !Number.isFinite(box.height)
      ) {
        continue;
      }
      minX = Math.min(minX, box.x);
      minY = Math.min(minY, box.y);
      maxX = Math.max(maxX, box.x + box.width);
      maxY = Math.max(maxY, box.y + box.height);
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
    const width = maxX - minX;
    const height = maxY - minY;
    if (width <= 0 || height <= 0) return null;
    return Math.round((width / height) * 10000) / 10000;
  } catch (err) {
    console.warn('[SVG Preparer] Aspect measurement failed:', err);
    return null;
  }
}

/**
 * Analyze an SVG for preparation complexity, element roles, and warnings.
 *
 * Replaces the boolean `needsPreparation()` as the primary entry point
 * for SVG assessment. Returns a structured analysis with confidence score,
 * per-element roles, warnings about unsupported features, and a
 * recommendation for how to proceed.
 *
 * @param {string} svgString - Complete SVG markup
 * @returns {{
 *   status: 'ready'|'needs_review'|'unsupported'|'too_complex',
 *   confidence: number,
 *   elements: Array<{element: Element, pathData: string, fill: string, stroke: string, luminance: number|null, autoRole: string, warnings: string[]}>,
 *   warnings: string[],
 *   unsupportedFeatures: string[],
 *   recommendation: 'auto_prepare'|'open_editor'|'pass_through'|'reject',
 *   singleElement: boolean,
 *   elementCount?: number,
 *   ringPoints?: number,
 *   predictedFlattenMs?: number,
 *   nestingTree?: object|null,
 * }}
 */
export function analyzeSvg(svgString) {
  const parsed = parseForAnalysis(svgString);
  if (parsed.verdict) return parsed.verdict;
  const { renderElements, defsCount } = parsed;
  const tree = nestingTreeNeeded(renderElements)
    ? buildNestingTree(renderElements)
    : null;
  return analyzeParsed(renderElements, defsCount, tree);
}

/**
 * analyzeSvg in slices: the parse, then a checkpoint, then
 * the nesting tree a slice at a time when the wall rule needs one, then a
 * checkpoint, then the classification. The result is the one analyzeSvg
 * returns; a Cancel pressed while it runs lands at the nearest checkpoint.
 * At the list cap in Chromium at 4x the parse whole is 300 to
 * 570 ms and goes in slices of a hundred rings; the tree, 223 ms whole, in
 * slices of a hundred elements; the classification is milliseconds.
 *
 * @param {string} svgString - Complete SVG markup
 * @param {object} [options]
 * @param {Function} [options.checkpoint] - Awaited between the slices; the
 *   conversion job's own, which yields to the page and honors a Cancel
 * @returns {Promise<ReturnType<typeof analyzeSvg>>}
 */
export async function analyzeSvgAsync(svgString, options = {}) {
  const checkpoint =
    typeof options.checkpoint === 'function'
      ? options.checkpoint
      : async () => {};
  const parsed = finishParse(
    await parseSvgElementsAsync(svgString, { checkpoint })
  );
  if (parsed.verdict) return parsed.verdict;
  await checkpoint();
  const { renderElements, defsCount } = parsed;
  const tree = nestingTreeNeeded(renderElements)
    ? await buildNestingTreeAsync(renderElements, { checkpoint })
    : null;
  await checkpoint();
  return analyzeParsed(renderElements, defsCount, tree);
}

/**
 * The parse half of analyzeSvg: either a finished verdict (nothing to
 * analyze, or more shapes than the editor lists) or the elements the rest
 * works on. A text with no <svg> root parses to no elements, which is the
 * same verdict.
 *
 * @returns {{verdict: object}|{renderElements: Array, defsCount: {value: number}}}
 */
function parseForAnalysis(svgString) {
  return finishParse(parseSvgElements(svgString));
}

/** The verdict half of the parse, from the elements the parse found. */
function finishParse(allElements) {
  const passThrough = {
    status: 'ready',
    confidence: 1.0,
    elements: [],
    warnings: [],
    unsupportedFeatures: [],
    recommendation: 'pass_through',
    singleElement: true,
  };

  if (allElements.length === 0) return { verdict: passThrough };

  const renderElements = [];
  const defsCount = { value: 0 };
  for (const el of allElements) {
    if (isInsideNonRenderingScope(el.element)) {
      defsCount.value++;
    } else {
      renderElements.push(el);
    }
  }

  if (isOverListCap(renderElements.length)) {
    return {
      verdict: {
        status: 'too_complex',
        confidence: 0,
        elements: [],
        warnings: [
          `This drawing has ${renderElements.length} shapes, and Forge can work with ${SHAPE_LIST_CAP} at a time. ` +
            'Simplify it in a vector editor (merge paths, remove hidden layers) and try again.',
        ],
        unsupportedFeatures: [],
        recommendation: 'reject',
        singleElement: false,
        elementCount: renderElements.length,
      },
    };
  }

  return { renderElements, defsCount };
}

/**
 * The rest of analyzeSvg, from the elements the parse kept: the roles, the
 * warnings, the confidence, the recommendation.
 *
 * @param {Array} renderElements
 * @param {{value: number}} defsCount
 * @param {object|null} nestingTree - The tree the wall rule uses, when the
 *   drawing needs one; built whole by analyzeSvg, in slices by
 *   analyzeSvgAsync
 */
function analyzeParsed(renderElements, defsCount, nestingTree) {
  const filledElements = renderElements.filter((el) => {
    const fill = (el.fill || '').toLowerCase();
    return fill !== 'none' && fill !== 'transparent';
  });
  const strokedOnlyElements = renderElements.filter((el) => {
    const fill = (el.fill || '').toLowerCase();
    const hasStroke = el.stroke !== '' && el.stroke.toLowerCase() !== 'none';
    return (fill === 'none' || fill === 'transparent') && hasStroke;
  });
  const singleElement = filledElements.length + strokedOnlyElements.length <= 1;

  // A compound path is a single DOM <path> whose d attribute was decomposed
  // into multiple subpaths. It's already OpenSCAD-compatible and doesn't
  // need boolean flattening — only the workspace needs the decomposition.
  const uniqueDomElements = new Set(renderElements.map((el) => el.element));
  const isCompoundPathOnly =
    uniqueDomElements.size === 1 &&
    renderElements.length > 1 &&
    renderElements[0].subpathIndex !== undefined;

  // The separation's own facts decide the wall's role before
  // luminance gets a say. An ordinary drawing carries no such facts and gets
  // an empty override map, so nothing about it changes.
  const classified = classifyElements(renderElements, {
    roleOverrides: wallRoleOverrides(renderElements, nestingTree),
  });

  const warnings = [];
  const unsupportedFeatures = [];
  let confidence = 1.0;

  // Per-element analysis
  const elements = classified.map((el) => {
    const elWarnings = [];
    const fillLower = (el.fill || '').toLowerCase();
    const hasStroke = el.stroke !== '' && el.stroke.toLowerCase() !== 'none';

    if (el.strokeConverted) {
      elWarnings.push('Stroked path: converted to filled outline');
    } else if (fillLower === 'none' && hasStroke) {
      elWarnings.push('Stroked path: not supported for boolean operations');
    }
    if (fillLower.startsWith('url(')) {
      elWarnings.push('Gradient or pattern fill: cannot classify by luminance');
    }
    // Transforms are baked into pathData during parsing; only warn when
    // baking failed and coordinates are still in local space.
    if (el.transformBakeFailed) {
      elWarnings.push('Has transform: could not be baked');
    }
    if (el.element.hasAttribute('clip-path')) {
      elWarnings.push('Has clip-path reference');
    }

    return {
      element: el.element,
      pathData: el.pathData,
      fill: el.fill,
      stroke: el.stroke,
      luminance: el.luminance,
      autoRole: el.role,
      strokeConverted: el.strokeConverted || false,
      subpathIndex: el.subpathIndex,
      ringHole: el.ringHole === true,
      warnings: elWarnings,
    };
  });

  // Global warnings
  if (defsCount.value > 0) {
    warnings.push(`${defsCount.value} element(s) inside <defs> skipped`);
  }

  const convertedCount = elements.filter((el) => el.strokeConverted).length;
  if (convertedCount > 0) {
    warnings.push(
      `${convertedCount} stroked path(s) converted to filled outline(s)`
    );
  }

  const ignoredStrokedCount = elements.filter((el) =>
    el.warnings.some((w) => w.includes('not supported for boolean'))
  ).length;
  if (ignoredStrokedCount > 0) {
    warnings.push(
      `${ignoredStrokedCount} stroked path(s) ignored: stroke to fill is not supported yet`
    );
  }

  // Unsupported feature detection
  const hasGradients = elements.some((el) =>
    el.warnings.some((w) => w.includes('Gradient or pattern'))
  );
  if (hasGradients) unsupportedFeatures.push('gradient or pattern fills');

  const hasClipPaths = elements.some((el) =>
    el.warnings.some((w) => w.includes('clip-path'))
  );
  if (hasClipPaths) unsupportedFeatures.push('clip-path references');

  // All-foreground SVGs need no flattening: OpenSCAD unions overlapping
  // filled shapes natively, so passing the original through is lossless.
  // Identical dark fills are unambiguous here, so no luminance penalty.
  // A hole the drawing cuts out of its own path (a ring the path's
  // fill rule makes a hole) needs no flattening either, because OpenSCAD
  // honors the file's fill rule on import; only a hole drawn as a separate
  // shape over another has to be cut by hand.
  const allForeground =
    elements.length > 0 &&
    unsupportedFeatures.length === 0 &&
    elements.every(
      (el) =>
        (el.autoRole === 'foreground' ||
          (el.autoRole === 'hole' && el.ringHole)) &&
        !el.strokeConverted &&
        !el.transformBakeFailed
    );

  // Confidence scoring — penalize ambiguous or unsupported scenarios
  if (!allForeground && filledElements.length > 1) {
    const luminances = filledElements
      .filter((el) => el.luminance !== null)
      .map((el) => el.luminance);
    if (luminances.length > 1) {
      const min = Math.min(...luminances);
      const max = Math.max(...luminances);
      if (max - min < 50) {
        confidence -= 0.3;
        warnings.push(
          'All elements have similar luminance, so the classification may be ambiguous'
        );
      }
    }
  }
  if (hasGradients) confidence -= 0.2;
  if (hasClipPaths) confidence -= 0.1;
  const hasTransformFailures = elements.some((el) =>
    el.warnings.some((w) => w.includes('could not be baked'))
  );
  if (hasTransformFailures) confidence -= 0.1;
  confidence = Math.max(0, Math.min(1, confidence));

  // Status and recommendation
  let status, recommendation;
  if (singleElement || isCompoundPathOnly || allForeground) {
    status = 'ready';
    recommendation = 'pass_through';
  } else if (unsupportedFeatures.length > 0) {
    status = 'unsupported';
    recommendation = 'open_editor';
  } else if (hasTransformFailures) {
    status = 'needs_review';
    recommendation = 'open_editor';
  } else if (confidence >= 0.7) {
    status = 'ready';
    recommendation = 'auto_prepare';
  } else {
    status = 'needs_review';
    recommendation = 'open_editor';
  }

  // Nothing may start a boolean flatten by itself
  // if that flatten is predicted to outrun the budget. `auto_prepare` is the
  // only recommendation that does, so it becomes `open_editor` and the
  // person decides when to spend the time.
  // `pass_through` is left alone whatever the prediction, on purpose: it
  // means the shapes need no flattening at all (OpenSCAD unions overlapping
  // fills natively), so it costs nothing however many there are, and
  // downgrading it would send people to the editor for a file that is
  // already fine.
  // The advisory copy lives in the UI, not here: this function stays an
  // analyzer, and `warnings` keeps meaning "something about this drawing is
  // off" for the code that already filters it.
  const ringPoints = ringPointsOf(elements);
  const predictedFlattenMs = predictFlattenMs(
    renderElements.length,
    ringPoints
  );
  if (
    predictedFlattenMs > FLATTEN_BUDGET_MS &&
    recommendation === 'auto_prepare'
  ) {
    recommendation = 'open_editor';
  }

  // The tree the wall rule used is over these same elements in this same
  // order, so the editor can take it instead of building a second one at its
  // opening. Only while the geometry is the parse's own: a stroke converted
  // to a filled outline changes the pathData the editor's tree must be built
  // on.
  const treeStands =
    nestingTree !== null && !elements.some((el) => el.strokeConverted);

  return {
    status,
    ringPoints,
    predictedFlattenMs,
    confidence,
    elements,
    warnings,
    unsupportedFeatures,
    recommendation,
    singleElement,
    isCompoundPathOnly,
    elementCount: renderElements.length,
    nestingTree: treeStands ? nestingTree : null,
  };
}

/**
 * Quick check: does this SVG contain more than one filled shape element?
 *
 * Thin wrapper around analyzeSvg() for backward compatibility.
 * Prefer analyzeSvg() for richer analysis.
 *
 * @param {string} svgString - Complete SVG markup
 * @returns {boolean} true if the SVG has multiple filled shapes
 */
export function needsPreparation(svgString) {
  return analyzeSvg(svgString).recommendation !== 'pass_through';
}
