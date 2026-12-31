/**
 * SVG Preparation Workspace
 *
 * Inline editor component for SVG preparation. Provides a dual-pane preview
 * (source + prepared result), an object list with role assignment, fullscreen
 * expansion with focus trapping, and ARIA live announcements.
 *
 * Follows the fullscreen pattern from image-measurement.js (classList toggle,
 * backdrop, createDocumentFocusTrap, announce).
 *
 * @license GPL-3.0-or-later
 */

import {
  ARROW_PANS,
  ARROW_WALKS,
  PAN_FRACTION,
  PAN_MIN_PX,
  ZOOM_STEP,
  centerInScroller,
  clientToViewBox,
  createPinch,
  createWholeHold,
  nearestInDirection,
  pannedView,
  showsWhole,
  viewAfterDrag,
  viewKeptAtTop,
  zoomedView,
} from './drawing-editor/navigation.js';
import { onlyFootMoved } from './drawing-editor/messages-bar-foot.js';
import { createCommandStack } from './drawing-editor/undo.js';
import { createDocumentFocusTrap, disableKeepingFocus } from './focus-trap.js';
import { announce } from './announcer.js';
import {
  measureAllThickness,
  THIN_PRINT_MM,
  THIN_PICTURE_PX,
} from './shape-thickness.js';
import {
  classifyElements,
  applyPerPathOffsets,
  offsetRings,
  FLATTEN_COST_DEFAULT,
  predictFlattenMs,
  flattenCostFrom,
} from './svg-preparer.js';
import {
  buildNestingTree,
  polygonFromPathData,
  boundsOf,
  LAYER_CAP,
  estimateRingPoints,
} from './svg-nesting.js';
import { getPathBBox } from 'svg-path-commander';
import { mmToSvgUnits } from './svg-offset.js';
import { isEnabled } from './feature-flags.js';
// Re-exported below so every caller keeps the import it has. The flatten
// itself lives in a module a worker can load: see flatten-rings.js.
import { flattenWithRings, flattenCompoundRings } from './flatten-rings.js';
import { createFlattenRunner, FlattenCancelled } from './flatten-runner.js';
import { choicesKeyOf } from './reopen-key.js';
import { createOneStopList } from './one-stop-list.js';
import { DEFAULT_DESIGN_WIDTH_MM } from './svg-limits.js';

export { flattenWithRings };

// ── Constants ────────────────────────────────────────────────────────────────

// How wide a design prints when the model does not say, defined once in
// svg-limits.js, which the parameter UI reads without loading this module.
export { DEFAULT_DESIGN_WIDTH_MM };

/** The Design width box's own ceiling; a host's wider width raises it. */
const DESIGN_WIDTH_MAX_MM = 200;

const SVG_NS = 'http://www.w3.org/2000/svg';

/** The keys on the picture that ask a host for the next height, and which one. */
const HEIGHT_KEYS = { PageUp: 'higher', PageDown: 'lower' };

/**
 * The three things a shape can be, in the words a person reads.
 *
 * On, Cut out, Off: what the shape is in the drawing - printed at its
 * layer, cut out of what it sits in, or as if it had never been drawn. Not
 * "Foreground", which is a word about drawing programs, and not "Raised"
 * and "Hole", which name a 3D outcome the style decides (with the engraved
 * style a "hole" stands up as an island and a "raised" shape is cut in).
 * The value underneath stays `foreground`, because that is the model's
 * parameter and changing a parameter is a different decision from changing
 * a label.
 */
const ROLE_OPTIONS = [
  { value: 'foreground', label: 'On' },
  { value: 'hole', label: 'Cut out' },
  { value: 'ignore', label: 'Off' },
];

// Compound paths only distinguish included vs excluded subpaths —
// "Hole" is meaningless because subpaths are concatenated, not subtracted.
const COMPOUND_ROLE_OPTIONS = [
  // One vocabulary: the same On and Off as every other shape.
  { value: 'foreground', label: 'On' },
  { value: 'ignore', label: 'Off' },
];

/**
 * The legend's chips, in the words of whichever role table is in force.
 *
 * It is painted again when a drawing arrives, because a compound path is not
 * offered Cut out at all - only On and Off - and a legend that disagrees
 * with the control beside it, for the same color, is the defect this pair
 * was built to stop.
 *
 * @param {HTMLElement} legendRow
 * @param {Array<{value: string, label: string}>} options
 */
/**
 * The legend under the picture says what the picture paints. With layers
 * an On shape is painted in its layer's color, so the On chip
 * becomes one chip per layer the design supports; Cut out and Off keep
 * their one chip each.
 *
 * @param {HTMLElement} legendRow
 * @param {Array<{value: string, label: string}>} options
 * @param {number} [layerCount] - 0 or 1 paints ink, more paints per layer
 */
function paintLegend(legendRow, options, layerCount = 0) {
  legendRow.replaceChildren();
  const chip = (className, label) => {
    const chipWrap = document.createElement('span');
    chipWrap.className = 'svg-prep-legend-item';
    const swatch = document.createElement('span');
    swatch.className = `svg-prep-legend-chip ${className}`;
    swatch.setAttribute('aria-hidden', 'true');
    chipWrap.append(swatch, document.createTextNode(label));
    legendRow.appendChild(chipWrap);
  };
  options.forEach(({ value: role, label }) => {
    if (role === 'foreground' && layerCount > 1) {
      for (let n = 1; n <= layerCount; n++) {
        chip(`svg-prep-legend-chip--layer-${n}`, `Layer ${n}`);
      }
      return;
    }
    chip(`svg-prep-legend-chip--${role}`, label);
  });
}

/**
 * The word for a role, from whichever table is in force.
 *
 * The row's accessible name reads the label, not the value ("On", not
 * "foreground"), so blind and sighted people read the same word and
 * nothing has to be kept in step by hand.
 *
 * @param {string} value
 * @param {Array<{value: string, label: string}>} options
 * @returns {string}
 */
function roleWord(value, options) {
  const found = (options || ROLE_OPTIONS).find((o) => o.value === value);
  return found ? found.label : value;
}

/**
 * A layer's name in a row's menu, with where its surface stands when the
 * host knows it: "Layer 2, 1.6 mm up", or "1.6 mm in" for an engraved one.
 *
 * @param {number} n
 * @param {{mm: number, way: 'up'|'in'}|null} [height]
 */
function layerWord(n, height) {
  return height && height.mm > 0
    ? `Layer ${n}, ${height.mm.toFixed(1)} mm ${height.way === 'in' ? 'in' : 'up'}`
    : `Layer ${n}`;
}

/** Every layer's name in a row's menu, from the lowest. */
function layerWords({ limit, heights }) {
  return Array.from({ length: limit }, (_, i) =>
    layerWord(i + 1, heights?.[i])
  );
}

/**
 * A layered row's menu: a layer for each band a shape can stand on, then
 * the row's other roles. On is a layer, so it is not listed on its own.
 *
 * @param {Array<{value: string, label: string}>} roleOptions
 * @param {{limit: number, heights?: Array}} layerInfo
 */
function choiceOptions(roleOptions, layerInfo) {
  const out = layerWords(layerInfo).map((label, i) => ({
    value: `layer-${i + 1}`,
    label,
  }));
  for (const o of roleOptions) if (o.value !== 'foreground') out.push(o);
  return out;
}

/** The menu value that stands for a role and a layer. */
function choiceValue(role, layer) {
  return role === 'foreground' ? `layer-${layer || 1}` : role;
}

/** Viewport width below which the editor opens fullscreen automatically. */
const AUTO_FULLSCREEN_MAX_WIDTH = 768;

// ── Utility functions ────────────────────────────────────────────────────────

/**
 * Build a human-readable description for an SVG shape element.
 * @param {Element} element - SVG DOM element
 * @param {number} index - Zero-based index
 * @returns {string}
 */
export function describeElement(element, index) {
  // A drawing that names its shapes (a draft map names each by its street
  // or building) is read by those names.
  const named = element.getAttribute && element.getAttribute('data-name');
  if (named) return named;
  const tag = element.tagName.toLowerCase();
  const n = index + 1;

  switch (tag) {
    case 'circle':
      return `Circle ${n}`;
    case 'ellipse':
      return `Ellipse ${n}`;
    case 'rect':
      return `Rectangle ${n}`;
    case 'polygon':
      return `Polygon ${n}`;
    case 'polyline':
      return `Polyline ${n}`;
    case 'line':
      return `Line ${n}`;
    default:
      return `Shape ${n}`;
  }
}

/** The name a drawing gives a shape itself, as a street on a map has. */
function ownName(el) {
  return el.element?.getAttribute?.('data-name') || '';
}

/** In percent of the drawing: more is large, less is small. */
const LARGE_OVER = 50;
const SMALL_UNDER = 25;

/**
 * How large a shape is beside the whole drawing, and in which ninth of it its
 * middle lies: "Small, top left". A large one is nearly everywhere, so it has
 * no place. The longest sides are compared, because every letter of a word is
 * as tall as the drawing, and none of them is large.
 *
 * @param {{minX: number, minY: number, maxX: number, maxY: number}|null} box
 * @param {{minX: number, minY: number, maxX: number, maxY: number}|null} drawing
 * @returns {string} '' when either has no box
 */
export function sizeAndPlace(box, drawing) {
  if (!box || !drawing) return '';
  // A drawing that is one straight line has no width, or no height.
  const w = drawing.maxX - drawing.minX || 1;
  const h = drawing.maxY - drawing.minY || 1;
  const longest = Math.max(box.maxX - box.minX, box.maxY - box.minY);
  // Whole percents, so that a half stays a half whatever the outline's rounding.
  const percent = Math.round((100 * longest) / Math.max(w, h));
  if (percent > LARGE_OVER) return 'Large';
  const third = (at) => Math.min(Math.max(Math.floor(at * 3), 0), 2);
  const down = third(((box.minY + box.maxY) / 2 - drawing.minY) / h);
  const across = third(((box.minX + box.maxX) / 2 - drawing.minX) / w);
  const place =
    [['top', '', 'bottom'][down], ['left', '', 'right'][across]]
      .filter(Boolean)
      .join(' ') || 'middle';
  return `${percent < SMALL_UNDER ? 'Small' : 'Medium'}, ${place}`;
}

/**
 * Derive a CSS-safe color for the swatch thumbnail.
 * @param {{fill: string, stroke: string}} el - Parsed element descriptor
 * @returns {string}
 */
function swatchColor(el) {
  const fill = (el.fill || '').toLowerCase();
  if (fill && fill !== 'none' && fill !== 'transparent') return el.fill;
  const stroke = (el.stroke || '').toLowerCase();
  if (stroke && stroke !== 'none') return el.stroke;
  return '#000000';
}

/**
 * viewBox/width/height off an SVG, deriving a viewBox when it has none.
 *
 * Exported for the per-layer emission: every layer file must be written on
 * the SAME viewBox as the design, or the passes print offset from each other.
 *
 * @param {string} svgString
 * @returns {{viewBox: string, width: string, height: string}}
 */
export function extractSvgMeta(svgString) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgString, 'image/svg+xml');
  const svg = doc.querySelector('svg');
  if (!svg) return { viewBox: '', width: '', height: '' };

  const width = svg.getAttribute('width') || '';
  const height = svg.getAttribute('height') || '';
  let viewBox = svg.getAttribute('viewBox') || '';
  if (!viewBox) {
    // Derive a viewBox from width/height (units stripped) so zoom
    // controls and mm offsets keep working on viewBox-less SVGs.
    const w = parseFloat(width);
    const h = parseFloat(height);
    if (w > 0 && h > 0) viewBox = `0 0 ${w} ${h}`;
  }
  return { viewBox, width, height };
}

function parseViewBox(str) {
  if (!str) return null;
  const parts = str
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  if (parts.length !== 4 || parts.some(isNaN)) return null;
  return { x: parts[0], y: parts[1], w: parts[2], h: parts[3] };
}

function viewBoxString(vb) {
  return `${vb.x} ${vb.y} ${vb.w} ${vb.h}`;
}

// ── DOM Construction ─────────────────────────────────────────────────────────

/**
 * Build the static workspace DOM shell.
 * @returns {{root: HTMLElement, refs: Object}} Root element and named references
 */
function buildWorkspaceDom() {
  const root = document.createElement('div');
  root.className = 'svg-prep-workspace';
  root.setAttribute('role', 'region');
  root.setAttribute('aria-labelledby', 'svg-prep-title');
  root.hidden = true;

  // Header
  const header = document.createElement('div');
  header.className = 'svg-prep-header';

  const title = document.createElement('h3');
  title.id = 'svg-prep-title';
  title.textContent = 'SVG Preparation Editor';

  const rolesToggleBtn = document.createElement('button');
  rolesToggleBtn.className = 'svg-prep-roles-toggle btn btn-ghost';
  rolesToggleBtn.type = 'button';
  rolesToggleBtn.textContent = 'Show roles';
  rolesToggleBtn.setAttribute('aria-pressed', 'true');

  // The edited drawing is the editor's one picture; the original
  // sits beside it only while this is pressed.
  const compareBtn = document.createElement('button');
  compareBtn.className = 'svg-prep-compare-btn btn btn-secondary';
  compareBtn.type = 'button';
  compareBtn.textContent = 'Compare with original';
  compareBtn.setAttribute('aria-pressed', 'false');

  const fullscreenBtn = document.createElement('button');
  fullscreenBtn.className = 'svg-prep-fullscreen-btn';
  fullscreenBtn.setAttribute('aria-label', 'Open fullscreen');
  fullscreenBtn.textContent = '\u26F6';

  const closeBtn = document.createElement('button');
  closeBtn.className = 'svg-prep-close-btn';
  closeBtn.setAttribute('aria-label', 'Close editor');
  closeBtn.textContent = '\u00D7';

  const designWidthGroup = document.createElement('div');
  designWidthGroup.className = 'svg-prep-design-width';
  designWidthGroup.hidden = !isEnabled('svg_path_offset');

  const designWidthLabel = document.createElement('label');
  designWidthLabel.textContent = 'Design width ';

  const designWidthInput = document.createElement('input');
  designWidthInput.type = 'number';
  designWidthInput.className = 'svg-prep-design-width-input';
  designWidthInput.min = '1';
  designWidthInput.max = String(DESIGN_WIDTH_MAX_MM);
  designWidthInput.step = '1';
  designWidthInput.value = String(DEFAULT_DESIGN_WIDTH_MM);

  // Under the tools, above the picture. Not in the header beside the width
  // control, though the two numbers do belong together: the header is a
  // flex row of buttons and a sentence collapses to nothing between them. A
  // sentence that has to wrap does not live in a button row.
  //
  // Not inside designWidthGroup either: that is hidden unless the offset
  // control is on, and a line that will not print is worth saying regardless.
  const thinLines = document.createElement('p');
  thinLines.className = 'svg-prep-thin-lines';
  thinLines.hidden = true;

  const designWidthUnit = document.createElement('span');
  designWidthUnit.className = 'svg-prep-design-width-unit';
  designWidthUnit.textContent = 'mm';

  designWidthLabel.append(designWidthInput, ' ', designWidthUnit);
  designWidthGroup.appendChild(designWidthLabel);

  // The box arrives filled by the charm's fit box, and a person who did not
  // type it is owed the reason. One sentence, under the tools row where a
  // sentence can wrap (the header is a row of buttons), tied to the box by
  // aria-describedby; its words follow whether the width is the charm's or
  // the editor's own (updateDesignWidthHelp).
  const designWidthHelp = document.createElement('p');
  designWidthHelp.className = 'svg-prep-design-width-help';
  designWidthHelp.id = 'svgPrepDesignWidthHelp';
  designWidthHelp.hidden = designWidthGroup.hidden;
  designWidthInput.setAttribute('aria-describedby', designWidthHelp.id);

  header.append(
    title,
    designWidthGroup,
    compareBtn,
    rolesToggleBtn,
    fullscreenBtn,
    closeBtn
  );

  // Dual preview panes
  const previews = document.createElement('div');
  previews.className = 'svg-prep-previews';

  const sourcePaneWrap = document.createElement('div');
  sourcePaneWrap.className = 'svg-prep-pane-wrap svg-prep-pane-wrap--source';
  // One picture by default: the original waits behind Compare.
  sourcePaneWrap.hidden = true;

  const sourceCaption = document.createElement('span');
  sourceCaption.className = 'svg-prep-pane-caption';
  sourceCaption.textContent = 'Original';

  const sourcePane = document.createElement('div');
  sourcePane.className = 'svg-prep-source-pane';
  // A group, not an image: these panes hold zoom buttons, and role="img" with
  // focusable descendants is refused by assistive technology. The
  // picture itself carries role="img" when it is rendered in.
  sourcePane.setAttribute('role', 'group');
  sourcePane.setAttribute('aria-label', 'Source SVG');

  const sourceZoom = buildZoomControls('source');
  sourcePane.appendChild(sourceZoom);
  sourcePaneWrap.append(sourceCaption, sourcePane);

  const resultPaneWrap = document.createElement('div');
  resultPaneWrap.className = 'svg-prep-pane-wrap svg-prep-pane-wrap--result';

  const resultCaption = document.createElement('span');
  resultCaption.className = 'svg-prep-pane-caption';
  resultCaption.textContent = 'Will print as';

  const resultPane = document.createElement('div');
  resultPane.className = 'svg-prep-result-pane';
  resultPane.setAttribute('role', 'group');
  resultPane.setAttribute('aria-label', 'Prepared result');

  // The bulk bar. It sits outside the object list on purpose: that list is
  // role="list", which accepts only listitem children, so a toolbar inside it
  // would be dropped from the accessibility tree.
  const bulkBar = document.createElement('div');
  bulkBar.className = 'svg-prep-bulk-bar';
  bulkBar.setAttribute('role', 'group');
  bulkBar.setAttribute('aria-label', 'Remove or ignore shapes');

  const bulkCount = document.createElement('span');
  bulkCount.className = 'svg-prep-bulk-count';

  const bulkHelp = document.createElement('p');
  bulkHelp.className = 'svg-prep-bulk-help';
  bulkHelp.id = 'svgPrepBulkHelp';
  bulkHelp.textContent =
    "Sizes are the box around each shape at the design width, so a long thin line measures big. Thinner than measures each shape's narrowest part.";

  const smallLabel = document.createElement('label');
  smallLabel.className = 'svg-prep-bulk-field';
  smallLabel.append(document.createTextNode('Smaller than '));
  const smallInput = document.createElement('input');
  smallInput.type = 'number';
  smallInput.className = 'svg-prep-bulk-input';
  smallInput.min = '0';
  smallInput.step = '0.1';
  smallInput.value = '1';
  smallInput.setAttribute('aria-describedby', bulkHelp.id);
  smallLabel.append(smallInput, document.createTextNode(' mm²'));

  const deleteSmallBtn = document.createElement('button');
  deleteSmallBtn.type = 'button';
  deleteSmallBtn.className = 'btn btn-secondary svg-prep-bulk-btn';
  deleteSmallBtn.dataset.action = 'delete-small';
  deleteSmallBtn.textContent = 'Delete those';

  const keepLabel = document.createElement('label');
  keepLabel.className = 'svg-prep-bulk-field';
  keepLabel.append(document.createTextNode('Keep largest '));
  const keepInput = document.createElement('input');
  keepInput.type = 'number';
  keepInput.className = 'svg-prep-bulk-input';
  keepInput.setAttribute('aria-describedby', bulkHelp.id);
  keepInput.min = '1';
  keepInput.step = '1';
  keepInput.value = '50';
  keepLabel.appendChild(keepInput);

  const keepLargestBtn = document.createElement('button');
  keepLargestBtn.type = 'button';
  keepLargestBtn.className = 'btn btn-secondary svg-prep-bulk-btn';
  keepLargestBtn.dataset.action = 'keep-largest';
  keepLargestBtn.textContent = 'Delete the rest';

  // The shapes too thin to print, and one press to leave them out. Opt-in:
  // nothing is turned off until the button is pressed, every row keeps its
  // own On / Cut out / Off control, and the undo is one level.
  const thinLabel = document.createElement('label');
  thinLabel.className = 'svg-prep-bulk-field';
  thinLabel.append(document.createTextNode('Thinner than '));
  const thinInput = document.createElement('input');
  thinInput.type = 'number';
  thinInput.className = 'svg-prep-bulk-input svg-prep-thin-input';
  thinInput.min = '0';
  thinInput.step = '0.1';
  thinInput.value = String(THIN_PRINT_MM);
  thinInput.setAttribute('aria-describedby', bulkHelp.id);
  thinLabel.append(thinInput, document.createTextNode(' mm'));

  const ignoreThinBtn = document.createElement('button');
  ignoreThinBtn.type = 'button';
  ignoreThinBtn.className = 'btn btn-secondary svg-prep-bulk-btn';
  ignoreThinBtn.dataset.action = 'ignore-thin';
  ignoreThinBtn.textContent = 'Turn those off';
  ignoreThinBtn.setAttribute(
    'aria-label',
    'Ignore the shapes thinner than this'
  );

  const undoIgnoreBtn = document.createElement('button');
  undoIgnoreBtn.type = 'button';
  undoIgnoreBtn.className = 'btn btn-secondary svg-prep-bulk-btn';
  undoIgnoreBtn.dataset.action = 'undo-ignore';
  undoIgnoreBtn.textContent = 'Turn those back on';
  undoIgnoreBtn.disabled = true;

  // A selection nobody can act on is not a feature, and Delete is
  // the thing people said they wanted it for. It says how many, because "3"
  // is the whole reason somebody selected rather than deleted one at a time.
  const deleteSelectedBtn = document.createElement('button');
  deleteSelectedBtn.type = 'button';
  deleteSelectedBtn.className = 'btn btn-secondary svg-prep-bulk-btn';
  deleteSelectedBtn.dataset.action = 'delete-selected';
  deleteSelectedBtn.textContent = 'Remove from list';
  deleteSelectedBtn.hidden = true;

  const undoDeleteBtn = document.createElement('button');
  undoDeleteBtn.type = 'button';
  undoDeleteBtn.className = 'btn btn-secondary svg-prep-bulk-btn';
  undoDeleteBtn.dataset.action = 'undo-delete';
  undoDeleteBtn.textContent = 'Undo delete';
  undoDeleteBtn.disabled = true;

  // Folded, so the first rows stand near the top of the list: open, these
  // fields took 370 of the 391 px the list has at a 1280 window.
  const bulkTools = document.createElement('details');
  bulkTools.className = 'svg-prep-bulk-tools';
  const bulkToolsSummary = document.createElement('summary');
  bulkToolsSummary.textContent = 'List tools';
  bulkTools.append(
    bulkToolsSummary,
    smallLabel,
    deleteSmallBtn,
    keepLabel,
    keepLargestBtn,
    thinLabel,
    ignoreThinBtn,
    undoIgnoreBtn,
    bulkHelp
  );

  bulkBar.append(bulkCount, bulkTools, deleteSelectedBtn, undoDeleteBtn);

  const resultZoom = buildZoomControls('result');
  resultPane.appendChild(resultZoom);

  // The render row, hidden until a combine runs.
  const renderRow = document.createElement('div');
  renderRow.className = 'svg-prep-render-row';
  renderRow.hidden = true;

  const renderNote = document.createElement('p');
  renderNote.className = 'svg-prep-render-note';
  renderNote.id = 'svgPrepRenderNote';

  const renderBtn = document.createElement('button');
  renderBtn.type = 'button';
  renderBtn.className = 'btn btn-primary svg-prep-render-btn';
  renderBtn.dataset.action = 'render-preview';
  renderBtn.textContent = 'Render preview';
  renderBtn.setAttribute('aria-describedby', renderNote.id);
  // The combine runs by itself, so the drawing view has no button
  // to ask for it. The row still carries the bar and Cancel while it runs.
  renderBtn.hidden = true;

  // While the combine runs it runs in a worker, so there is a bar to
  // watch and a way to stop it. A native <progress> with no value: the ring
  // union is one call into the engine and cannot say where it has got to, and
  // an honest bar with no number beats a number that is made up.
  const renderProgress = document.createElement('progress');
  renderProgress.className = 'svg-prep-render-progress';
  renderProgress.id = 'svgPrepRenderProgress';
  renderProgress.hidden = true;
  // A <label for> does not name a <progress> in Chromium; aria-labelledby
  // does.
  renderProgress.setAttribute('aria-labelledby', renderNote.id);

  const renderCancelBtn = document.createElement('button');
  renderCancelBtn.type = 'button';
  renderCancelBtn.className = 'btn btn-secondary svg-prep-render-cancel';
  renderCancelBtn.dataset.action = 'cancel-render';
  renderCancelBtn.textContent = 'Cancel';
  renderCancelBtn.hidden = true;
  renderCancelBtn.setAttribute('aria-describedby', renderNote.id);

  renderRow.append(renderNote, renderProgress, renderBtn, renderCancelBtn);
  resultPaneWrap.append(resultCaption, resultPane, renderRow);

  previews.append(sourcePaneWrap, resultPaneWrap);
  previews.classList.add('svg-prep-previews--single');

  // Role color legend (shown under the source pane)
  const legendRow = document.createElement('div');
  legendRow.className = 'svg-prep-legend';
  paintLegend(legendRow, ROLE_OPTIONS);

  // How many layers the design offers, and how to build a stack. Sits
  // outside the role="list".
  const layerSummary = document.createElement('p');
  layerSummary.className = 'svg-prep-layer-summary';
  layerSummary.hidden = true;

  // How many shapes are under the print floor at the design width,
  // said above the list. A status region, so a screen reader hears the count
  // change as the width or the floor moves.
  const thinNotice = document.createElement('p');
  thinNotice.className = 'svg-prep-thin-notice';
  thinNotice.setAttribute('role', 'status');
  thinNotice.setAttribute('aria-live', 'polite');
  thinNotice.hidden = true;

  // One press that thickens every line that prints up to the floor, through
  // the model's own Offset, and one press back. Only for a host that has an
  // Offset to set; the setting stays where the person can see and change it.
  const thinFix = document.createElement('div');
  thinFix.className = 'svg-prep-thin-fix';
  thinFix.hidden = true;
  const thickenBtn = document.createElement('button');
  thickenBtn.type = 'button';
  thickenBtn.className = 'btn btn-secondary svg-prep-bulk-btn';
  thickenBtn.dataset.action = 'thicken';
  thickenBtn.textContent = 'Thicken lines';
  const undoThickenBtn = document.createElement('button');
  undoThickenBtn.type = 'button';
  undoThickenBtn.className = 'btn btn-secondary svg-prep-bulk-btn';
  undoThickenBtn.dataset.action = 'undo-thicken';
  undoThickenBtn.textContent = 'Undo thicken';
  undoThickenBtn.hidden = true;
  thinFix.append(thickenBtn, undoThickenBtn);
  const thinMarkPrefix = `svg-prep-thin-${Math.random().toString(36).slice(2, 8)}`;

  // Object list
  const objects = document.createElement('div');
  objects.className = 'svg-prep-objects';
  objects.setAttribute('role', 'list');
  objects.setAttribute('aria-label', 'Shapes');

  // The keys, said once, where a person meets the list.
  //
  // A shortcut nobody is told about is a shortcut nobody has. It is a
  // DESCRIPTION rather than aria-keyshortcuts, because the keys belong to the
  // selection and not to any one control - and it is read out when the list is
  // entered, which is the moment it is useful.
  const objectsHelp = document.createElement('p');
  objectsHelp.className = 'sr-only';
  objectsHelp.id = `svg-prep-objects-help-${Math.random().toString(36).slice(2, 8)}`;
  // The list is described by the first two sentences only: a description is
  // read whole every time, and the rest is there to be read once.
  const objectsHelpFirst = document.createElement('span');
  objectsHelpFirst.id = `${objectsHelp.id}-first`;
  objectsHelpFirst.textContent =
    'Up and Down go from shape to shape. Space or a click chooses one, and Delete turns it off.';
  objectsHelp.append(
    objectsHelpFirst,
    ' Ctrl or Cmd adds one, Shift takes a range, and Ctrl+A takes all. Tab goes on to the buttons of the shape.'
  );
  objects.setAttribute('aria-describedby', objectsHelpFirst.id);

  // Warning summary
  const warnings = document.createElement('div');
  warnings.className = 'svg-prep-warnings';
  warnings.setAttribute('role', 'status');
  warnings.setAttribute('aria-live', 'polite');

  // Footer
  const footer = document.createElement('div');
  footer.className = 'svg-prep-footer';

  const applyBtn = document.createElement('button');
  applyBtn.className = 'btn btn-primary';
  applyBtn.dataset.action = 'apply';
  // One word on the button, the whole sentence in the accessible name.
  // The row has to hold six controls at the editor's real 692 px, and "Apply
  // prepared SVG" is a third of that on its own; but a person listening still
  // needs to know WHAT is applied and WHERE it goes.
  applyBtn.textContent = 'Apply';
  applyBtn.setAttribute(
    'aria-label',
    'Apply the prepared drawing to your design'
  );

  const applyHint = document.createElement('span');
  applyHint.className = 'svg-prep-apply-hint';
  applyHint.textContent = 'No shapes included';
  applyHint.hidden = true;

  const saveBtn = document.createElement('button');
  saveBtn.className = 'btn btn-secondary';
  saveBtn.dataset.action = 'save';
  saveBtn.textContent = 'Save SVG';
  saveBtn.setAttribute(
    'aria-label',
    'Save the edited SVG to a file on this computer'
  );

  const saveDxfBtn = document.createElement('button');
  saveDxfBtn.className = 'btn btn-secondary';
  saveDxfBtn.dataset.action = 'save-dxf';
  saveDxfBtn.textContent = 'Save DXF';
  saveDxfBtn.setAttribute(
    'aria-label',
    'Save the edited drawing as a DXF file on this computer'
  );
  saveDxfBtn.hidden = true;

  const keepBtn = document.createElement('button');
  keepBtn.className = 'btn btn-secondary';
  keepBtn.dataset.action = 'keep';
  keepBtn.textContent = 'Keep original';

  const resetBtn = document.createElement('button');
  resetBtn.className = 'btn btn-ghost';
  resetBtn.dataset.action = 'reset';
  resetBtn.textContent = 'Reset';

  footer.append(applyBtn, applyHint, saveBtn, saveDxfBtn, keepBtn, resetBtn);

  // Fullscreen backdrop (hidden by default)
  const backdrop = document.createElement('div');
  backdrop.className = 'svg-prep-fullscreen-backdrop hidden';
  backdrop.setAttribute('aria-hidden', 'true');

  // A slot a host can put its own controls in - the ink-mode panel, when the
  // drawing came from a photograph. Empty and hidden otherwise, so the editor
  // looks exactly as it did when nothing fills it.
  const toolsSlot = document.createElement('div');
  toolsSlot.className = 'svg-prep-tools-slot';
  toolsSlot.hidden = true;

  // The picture first, at every width.
  //
  // The ink panel is tall - with a traced icon through the Edit Drawing
  // door it runs 694 px at 1280, 853 at 900 and 1,242 at 412 - so placed
  // before the picture it would put the person's own picture below the fold
  // at every width on a 900-tall window, and nearly two screens down on a
  // phone: a column of settings for a drawing they cannot see.
  //
  // What sits with the picture stays with it: the thin-line advisory and the
  // tint legend both describe what is in the frame above them.
  root.append(
    header,
    designWidthHelp,
    previews,
    thinLines,
    legendRow,
    toolsSlot,
    thinNotice,
    thinFix,
    layerSummary,
    bulkBar,
    objects,
    // On the ROOT rather than beside the list, because a host may move the
    // list into a panel of its own (the surface does) and aria-describedby
    // reaches across the whole document by id.
    objectsHelp,
    warnings,
    footer
  );

  return {
    root,
    refs: {
      header,
      toolsSlot,
      title,
      designWidthGroup,
      designWidthInput,
      designWidthHelp,
      thinLines,
      compareBtn,
      rolesToggleBtn,
      fullscreenBtn,
      closeBtn,
      previews,
      sourcePane,
      sourcePaneWrap,
      resultPane,
      resultPaneWrap,
      sourceCaption,
      resultCaption,
      legendRow,
      layerSummary,
      sourceZoom,
      resultZoom,
      bulkBar,
      bulkTools,
      deleteSelectedBtn,
      bulkCount,
      smallInput,
      keepInput,
      thinNotice,
      thinFix,
      thickenBtn,
      undoThickenBtn,
      thinInput,
      ignoreThinBtn,
      undoIgnoreBtn,
      thinMarkPrefix,
      deleteSmallBtn,
      keepLargestBtn,
      undoDeleteBtn,
      renderRow,
      renderNote,
      renderBtn,
      renderProgress,
      renderCancelBtn,
      objects,
      warnings,
      footer,
      applyBtn,
      applyHint,
      saveBtn,
      saveDxfBtn,
      keepBtn,
      resetBtn,
      backdrop,
    },
  };
}

/**
 * Build zoom controls for a preview pane.
 * @param {string} pane - Pane identifier ('source' or 'result')
 * @returns {HTMLElement}
 */
function buildZoomControls(pane) {
  const container = document.createElement('div');
  container.className = 'svg-prep-zoom-controls';

  const fitBtn = document.createElement('button');
  fitBtn.className = 'svg-prep-zoom-fit';
  fitBtn.setAttribute('aria-label', `Fit ${pane} to view`);
  fitBtn.textContent = 'Fit';

  const zoomInBtn = document.createElement('button');
  zoomInBtn.className = 'svg-prep-zoom-in';
  zoomInBtn.setAttribute('aria-label', `Zoom in ${pane}`);
  zoomInBtn.textContent = '+';

  const zoomOutBtn = document.createElement('button');
  zoomOutBtn.className = 'svg-prep-zoom-out';
  zoomOutBtn.setAttribute('aria-label', `Zoom out ${pane}`);
  zoomOutBtn.textContent = '\u2212';

  // Once the picture is zoomed, a person needs a way to move the view: four
  // buttons, a quarter of a view each; the arrow keys do the same with the
  // picture focused.
  const pan = (dir, glyph, label) => {
    const btn = document.createElement('button');
    btn.className = `svg-prep-pan svg-prep-pan-${dir}`;
    btn.setAttribute('aria-label', label);
    btn.textContent = glyph;
    return btn;
  };
  container.append(
    fitBtn,
    zoomInBtn,
    zoomOutBtn,
    pan('left', '\u25C0', `Move the ${pane} view left`),
    pan('up', '\u25B2', `Move the ${pane} view up`),
    pan('down', '\u25BC', `Move the ${pane} view down`),
    pan('right', '\u25B6', `Move the ${pane} view right`)
  );
  return container;
}

// ── Object list ──────────────────────────────────────────────────────────────

/**
 * Populate the object list from analysis data.
 * @param {HTMLElement} listEl - The .svg-prep-objects container
 * @param {Array} elements - Elements from analyzeSvg().elements
 * @param {HTMLElement} liveRegion - ARIA live region for announcements. It
 *   lives on the workspace root, NOT in this list: role="list" accepts only
 *   listitem children, and a live region among them made the whole list
 *   invalid to assistive technology.
 * @param {boolean} [isCompound=false] - Compound-path mode (Include/Exclude)
 * @param {{limit: number, heights?: Array}|null} [layerInfo=null] - How many
 *   layers this drawing can offer and where each one's surface stands; null
 *   for a tile that did not ask for layers. The starting VALUE is always
 *   layer 1.
 * @returns {{roles: string[], offsets: number[], layers: number[]}} Initial
 *   assignments
 */
function populateObjectList(
  listEl,
  elements,
  liveRegion,
  isCompound = false,
  layerInfo = null
) {
  listEl.innerHTML = '';
  const roles = [];
  const offsets = [];
  const offsetEnabled = isEnabled('svg_path_offset');
  const roleOptions = isCompound ? COMPOUND_ROLE_OPTIONS : ROLE_OPTIONS;
  const layerCount = layerInfo ? layerInfo.limit : 0;
  const layers = [];

  elements.forEach((el, i) => {
    // "Shape", not "Subpath". A subpath is SVG's word for an internal detail
    // of a path's `d` attribute, and nobody in this editor is choosing about a
    // `d` attribute - they are choosing whether a shape is part of the
    // drawing. Potrace, the default tracer, returns one compound path, so this
    // branch is the usual one and the word is what a screen reader says about
    // every traced picture. Element mode keeps describeElement's richer names,
    // which say something true about the shape ("Circle 3").
    const name = isCompound ? `Shape ${i + 1}` : describeElement(el.element, i);
    const color = swatchColor(el);
    let role = el.autoRole || 'ignore';
    // Compound subpaths are either included or excluded
    if (isCompound && role !== 'ignore') role = 'foreground';
    roles.push(role);
    offsets.push(0);

    const item = document.createElement('div');
    item.className = 'svg-prep-object';
    item.setAttribute('role', 'listitem');
    item.dataset.index = String(i);

    // Color swatch
    const swatch = document.createElement('span');
    swatch.className = 'svg-prep-swatch';
    swatch.setAttribute('aria-hidden', 'true');
    swatch.style.background = color;

    // Element name
    const nameSpan = document.createElement('span');
    nameSpan.className = 'svg-prep-object-name';
    nameSpan.classList.toggle('svg-prep-object-name--made', !ownName(el));
    nameSpan.textContent = name;

    // Every shape starts on layer 1. Pre-selecting each shape's nesting
    // depth would open a Colors logo with 394 of 553 rows on layer 2 and 158
    // on layer 3, so the counter inside an R would read "Layer 3" and Apply
    // would emit a three-layer stack nobody built. Nesting depth decides how
    // many layers a drawing can offer, not what a shape sits on: a stack is
    // something a person builds.
    layers.push(1);

    let control;
    if (layerCount > 0) {
      // With layers, one menu says where the shape stands: a layer and its
      // height, Cut out or Off. Behind More the layer was a second choice
      // nobody found, and On said nothing about how high.
      control = document.createElement('select');
      control.className = 'svg-prep-choice-select';
      control.name = `svg-prep-choice-${i}`;
      control.setAttribute('aria-label', `Role for ${name}`);
      for (const { value, label } of choiceOptions(roleOptions, layerInfo)) {
        control.add(new Option(label, value));
      }
      control.value = choiceValue(role, 1);
    } else {
      control = document.createElement('fieldset');
      control.className = 'svg-prep-role-group';

      const legend = document.createElement('legend');
      legend.className = 'sr-only';
      legend.textContent = `Role for ${name}`;
      control.appendChild(legend);

      roleOptions.forEach(({ value, label }) => {
        const lbl = document.createElement('label');
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = `svg-prep-role-${i}`;
        radio.value = value;
        if (role === value) radio.checked = true;
        lbl.append(radio, document.createTextNode(label));
        control.appendChild(lbl);
      });
    }

    item.append(swatch, nameSpan, control);

    // Offset and Delete do not compete with the name for the one line;
    // they live behind one control instead.
    //
    // A button and a panel it names, not a <details>: the panel has to take
    // the row's full width when it opens, and a <details> keeps its summary
    // and its panel in one box, so the row would either grow a narrow column
    // or need `display: contents` to escape it. An absolutely positioned menu
    // was the other way and would be clipped by the drawer that scrolls these
    // rows, on the row that most needs it - the last one.
    const moreId = `svg-prep-more-${i}`;
    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'svg-prep-more-btn';
    moreBtn.dataset.moreIndex = String(i);
    moreBtn.textContent = 'More';
    // The visible word is the same on every row, so the accessible name says
    // which row it belongs to - and it CONTAINS the visible word, which is
    // what anybody driving this by voice will say.
    moreBtn.setAttribute('aria-label', `More for ${name}`);
    moreBtn.setAttribute('aria-expanded', 'false');
    moreBtn.setAttribute('aria-controls', moreId);

    const morePanel = document.createElement('div');
    morePanel.className = 'svg-prep-more-panel';
    morePanel.id = moreId;
    morePanel.hidden = true;

    item.append(moreBtn, morePanel);

    if (offsetEnabled) {
      const offsetField = document.createElement('label');
      offsetField.className = 'svg-prep-offset-field';
      const offsetInput = document.createElement('input');
      offsetInput.type = 'number';
      offsetInput.className = 'svg-prep-offset-input';
      offsetInput.name = `svg-prep-offset-${i}`;
      offsetInput.min = '-2';
      offsetInput.max = '2';
      // 0.05 mm, the step found useful in practice.
      offsetInput.step = '0.05';
      offsetInput.value = '0';
      offsetInput.setAttribute('aria-label', `Offset for ${name} (mm)`);
      if (role === 'ignore') offsetInput.disabled = true;
      offsetField.append('Offset', offsetInput, 'mm');
      morePanel.appendChild(offsetField);
    }

    if (el.warnings && el.warnings.length > 0) {
      const warning = document.createElement('span');
      warning.className = 'svg-prep-object-warning';
      warning.setAttribute('aria-label', el.warnings.join('; '));
      warning.textContent = '\u26A0';
      // Beside the NAME, not after the menu button. It is an advisory about
      // this shape, and appended at the end it read as though it belonged to
      // More - which is a control, not a shape.
      nameSpan.after(warning);
    }

    // Off removes a shape from the output; this removes it from the list. At
    // 831 rows that is the difference between a table you can work in and one
    // you only scroll past.
    //
    // It says "Remove from list": the Delete key sets a shape to Off and
    // leaves it in the list, so two things called Delete would mean two
    // different things one press apart.
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'svg-prep-object-delete';
    deleteBtn.dataset.deleteIndex = String(i);
    deleteBtn.textContent = 'Remove from list';
    deleteBtn.setAttribute('aria-label', `Remove from list: ${name}`);
    morePanel.appendChild(deleteBtn);

    listEl.appendChild(item);
  });

  return { roles, offsets, layers };
}

/**
 * Render global warnings from the analysis into the warnings region.
 * @param {HTMLElement} warningsEl - The .svg-prep-warnings container
 * @param {string[]} warnings - Global warnings from analyzeSvg()
 */
function renderWarnings(warningsEl, warnings) {
  warningsEl.innerHTML = '';
  if (!warnings || warnings.length === 0) return;

  const ul = document.createElement('ul');
  warnings.forEach((msg) => {
    const li = document.createElement('li');
    li.textContent = msg;
    ul.appendChild(li);
  });
  warningsEl.appendChild(ul);
}

// ── Main factory ─────────────────────────────────────────────────────────────

/**
 * Create an SVG preparation workspace and attach it to the given container.
 *
 * Returns a controller object for managing the workspace lifecycle.
 * The workspace starts hidden and must be opened with controller.open().
 *
 * @param {HTMLElement} containerEl - Parent element to append the workspace into
 * @returns {{
 *   open: (svgString: string, analysis: Object, callbacks?: Object) => void,
 *   close: () => void,
 *   getResult: () => string|null,
 *   getRoleOverrides: () => string[],
 *   getOffsetOverrides: () => number[],
 *   destroy: () => void,
 *   openFullscreen: () => void,
 *   closeFullscreen: () => void,
 *   toggleFullscreen: () => void,
 *   _root: HTMLElement,
 *   _refs: Object,
 * }}
 */
/**
 * The name an edited SVG is saved under. Provenance-aware: the file it came
 * from is still recognizable in what goes back, which is the whole point when
 * the file is traveling between two tools and a person.
 *
 * @param {string|null} sourceName - The file the editor was opened on
 * @returns {string}
 */
/**
 * Under this, a 0.4 mm nozzle cannot be relied on to lay a line down. One
 * number, kept where the per-shape measure lives.
 */
export const THIN_LINE_MM = THIN_PRINT_MM;

/**
 * What to say about how thin the lines are, at the size this will be printed.
 *
 * The measurement arrives in picture pixels, which mean nothing to anybody: a
 * three-pixel line on a 700-pixel icon is 0.06 mm on a charm and 0.6 mm on a
 * coaster. It only becomes a fact a person can act on once it is converted at
 * the width the design will actually be, so this needs that width and says
 * which one it used.
 *
 * A proposal, never an action. On nine stock icons at charm size the
 * outlines land between 0.31 and 0.65 mm: some print and some do not,
 * and a blanket offset applied to all of them would fatten the ones that were
 * already fine. So it names the lever and leaves the hand on it.
 *
 * @param {{p10: number}|null} lineWidthPx from the trace summary
 * @param {number} pictureWidthPx the traced picture's width
 * @param {number} designWidthMm how wide this will be printed
 * @param {boolean} [widthKnown] false when designWidthMm is the editor's own
 *   default rather than a width read from the model
 * @returns {string} empty when there is nothing measured to say
 */
export function thinLineSentence(
  lineWidthPx,
  pictureWidthPx,
  designWidthMm,
  widthKnown = true
) {
  const p10 = lineWidthPx && lineWidthPx.p10;
  if (!p10 || !(pictureWidthPx > 0) || !(designWidthMm > 0)) return '';

  const mm = (p10 * designWidthMm) / pictureWidthPx;
  if (mm >= THIN_LINE_MM) return 'Lines look thick enough to print.';

  const at = widthKnown
    ? `${+designWidthMm.toFixed(1)} mm wide`
    : `${+designWidthMm.toFixed(1)} mm wide, the editor's default width`;
  // Offset grows a line on both sides, so a line needs half of what it
  // lacks, in the charm Offset's 0.05 mm steps.
  const need = Math.ceil(((THIN_LINE_MM - mm) / 2) * 20 - 1e-9) / 20;
  return (
    `Thin lines: about ${mm.toFixed(2)} mm at ${at}. ` +
    `Lines under ${THIN_LINE_MM} mm may not print. ` +
    `Offset in the Design group adds twice its value to every line, so these need about ${need.toFixed(2)} mm; or make the design bigger.`
  );
}

export function editedSvgFileName(sourceName) {
  const base = String(sourceName || 'drawing')
    .split(/[\\/]/)
    .pop()
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${base || 'drawing'}-edited.svg`;
}

/**
 * The edited drawing as a file to keep. Other programs read a drawing's size
 * from its width and height, and take bare numbers there as pixels. A drawing
 * that names a real unit keeps it; one in bare numbers is sized in millimeters
 * at the width the design prints at, its proportion kept. The viewBox is not
 * touched, and neither is what Apply hands the model.
 * @param {string} svgString
 * @param {number} widthMm
 * @returns {string}
 */
export function svgSizedInMm(svgString, widthMm) {
  if (!(widthMm > 0)) return svgString;
  const doc = new DOMParser().parseFromString(svgString, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg') return svgString;
  const bare = (value) => value === null || /^\s*[\d.]+\s*$/.test(value);
  const w = root.getAttribute('width');
  const h = root.getAttribute('height');
  if (!bare(w) || !bare(h)) return svgString;

  const box = (root.getAttribute('viewBox') || '')
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  let ratio = null;
  if (box.length === 4 && box[2] > 0 && box[3] > 0) {
    ratio = box[3] / box[2];
  } else if (parseFloat(w) > 0 && parseFloat(h) > 0) {
    ratio = parseFloat(h) / parseFloat(w);
    root.setAttribute('viewBox', `0 0 ${parseFloat(w)} ${parseFloat(h)}`);
  }
  if (!ratio) return svgString;

  const mm = (n) => `${+n.toFixed(3)}mm`;
  root.setAttribute('width', mm(widthMm));
  root.setAttribute('height', mm(widthMm * ratio));
  return new XMLSerializer().serializeToString(doc);
}

function downloadSvgString(svgString, fileName) {
  const blob = new Blob([svgString], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Mark a rendered SVG as the picture in its pane. The pane around it is a
 * group, because it holds zoom controls; the drawing itself is the image.
 *
 * @param {SVGElement} svgEl
 * @param {string} label
 */
function markAsPicture(svgEl, label) {
  svgEl.setAttribute('role', 'img');
  svgEl.setAttribute('aria-label', label);
}

/**
 * How long the changes have to settle before the combine runs by
 * itself. A person clicking through a column of radios makes one combine,
 * not one per click; a change during a combine supersedes it.
 */
export const COMBINE_SETTLE_MS = 350;

/** A preview that took longer than this says that it is there. */
const LONG_WAIT_MS = 2000;

export function createSvgPrepWorkspace(containerEl) {
  const { root, refs } = buildWorkspaceDom();
  containerEl.appendChild(refs.backdrop);
  containerEl.appendChild(root);

  // ── State ──────────────────────────────────────────────────────────────
  let isOpen = false;
  let isFullscreen = false;
  let fullscreenTrap = null;
  let previousFocusEl = null;
  let currentResult = null;
  /** The counts of a reopen painted from its stored result, or null. */
  let openedAsLeft = null;
  /** The region's write count when the preview now on its way was asked for. */
  let previewAskedAt = 0;
  // What the finished preview still has to say: nothing when the change that
  // asked for it said how things are, unless the wait was long.
  let previewTold = false;
  let previewAskedTime = 0;
  // The count of shapes that are On, as it was last said.
  let saidOnCount = null;
  let roles = [];
  let offsets = [];
  let currentSvgString = null;
  let currentAnalysis = null;
  let currentSvgMeta = null;
  let currentCallbacks = {};
  let currentSourceName = null;
  // 'parameter' - the editor is preparing a value for a model's file parameter
  // (Apply writes it back). 'file' - the editor was opened on a file with no
  // model behind it, so saving is the only thing Apply could have meant.
  let hostMode = 'parameter';
  let sourceZoomCleanup = null;
  let resultZoomCleanup = null;
  let highlightCleanup = null;
  let picturePointerCleanup = null;
  let offsetDebounceTimer = null;
  // The combine runs by itself after every change, once the changes settle.
  // The flatten budget does not gate it; the prediction phrases the wait
  // instead, and the painted stand-in is the picture until a result exists.
  let combineSettleTimer = null;
  let combineWaiters = [];
  // True once Apply or Keep original has fired; closing without either
  // triggers the keep-original callback so the original is never silently
  // replaced by an auto-prepared version.
  let resolved = false;
  let rolesVisible = true;
  // One picture by default; Compare turns the pair on.
  let compareOpen = false;
  // Whether the combine runs by itself, which every drawing does (see
  // setPreviewBand).
  let autoPreview = true;
  // The flatten goes through the ring engine, which lives in the
  // lazy chunk. Loaded once at the first open; a preview asked for before
  // it lands is re-run the moment it does.
  let ringEngine = null;
  let ringEnginePromise = null;

  // The flatten runs off the main thread: on it, 800 traced shapes freeze
  // the page for eight and a half minutes (the table is in flatten-rings.js).
  let flattenRunner = null;
  /** Where the measured constant is kept between visits. */
  const FLATTEN_COST_KEY = 'openscad-forge-flatten-cost';

  /**
   * The bounds a stored constant has to be inside to be believed.
   *
   * The whole measured range is 1.6e-4 (synthetic shapes) to 1.5e-3 (real
   * prepped artwork). These are two orders either side of that, which is wide
   * enough for a machine far slower or faster than any measured here and
   * narrow enough that a corrupted value cannot teach the app that a
   * thousand-shape drawing is free.
   */
  const FLATTEN_COST_MIN = 1e-6;
  const FLATTEN_COST_MAX = 1e-1;

  /** @returns {number} the remembered constant, or the default */
  function readFlattenCost() {
    try {
      const raw = localStorage.getItem(FLATTEN_COST_KEY);
      if (!raw) return FLATTEN_COST_DEFAULT;
      const value = Number(raw);
      if (!Number.isFinite(value)) return FLATTEN_COST_DEFAULT;
      if (value < FLATTEN_COST_MIN || value > FLATTEN_COST_MAX) {
        return FLATTEN_COST_DEFAULT;
      }
      return value;
    } catch {
      // A private window, or storage the person has turned off. The default
      // is a working answer, so there is nothing to report and nothing to fix.
      return FLATTEN_COST_DEFAULT;
    }
  }

  /** Keep what a real flatten just proved, for the next visit. */
  function writeFlattenCost(value) {
    try {
      localStorage.setItem(FLATTEN_COST_KEY, String(value));
    } catch {
      // Same: the session still has the number in hand.
    }
  }

  function getFlattenRunner() {
    if (!flattenRunner) flattenRunner = createFlattenRunner();
    return flattenRunner;
  }
  /**
   * Can the work actually leave this thread?
   *
   * Everywhere a person uses this, yes. Under jsdom there is no Worker at all,
   * and the alternative to running it inline there is not running the tests.
   * Narrow on purpose, and said out loud rather than discovered.
   */
  const canUseWorker = () => typeof Worker !== 'undefined';
  let previewWaitingForEngine = false;
  /**
   * Milliseconds per (shape x ring point), as this machine has measured it.
   *
   * There is a calibration as well as a predictor because the constant
   * belongs to the artwork and the machine, not to the formula: it moves less
   * than a quarter within one class of drawing and five-fold between classes.
   * It starts at the default and is replaced by the first real flatten big
   * enough to have measured anything.
   *
   * It is remembered between visits: without that, the first drawing of
   * every visit is judged by the cautious default and some quick drawings are
   * handed a button they did not need. What is kept is one number about this
   * machine's speed - never a drawing, never a file name.
   */
  let flattenCost = readFlattenCost();
  function loadRingEngine() {
    if (!ringEnginePromise) {
      ringEnginePromise = import('./ring-geometry.js')
        .then((m) => {
          ringEngine = m;
          if (isOpen && previewWaitingForEngine) {
            previewWaitingForEngine = false;
            updateResultPreview();
          }
          // Until now a shape with an Offset was told as it is drawn.
          if (isOpen && offsets.some(Boolean)) tellHost('rows');
          return m;
        })
        .catch((err) => {
          ringEnginePromise = null;
          console.error('[SVG Prep] ring engine failed to load:', err);
          throw err;
        });
    }
    return ringEnginePromise;
  }
  // Deleting a row shifts every index after it, and roles, offsets, the
  // rows' data-index, the radio names and the SAVED prepOverrides/prepOffsets
  // are ALL positional. So each surviving row remembers the index it had in
  // the analysis as first read, and everything that leaves this module is
  // expressed in those ORIGINAL indices. Without it, deleting one shape and
  // reopening the project would silently apply every later shape's role to
  // its neighbor.
  let originalIndex = [];
  // The element list as it stands after deletions - what the rows, roles and
  // offsets are parallel to. currentAnalysis.elements keeps the full original.
  let liveElements = [];
  // One level, this session only. A stack that rode prepMetadata into saved
  // projects would grow without bound in a 2 MB localStorage lane.
  let lastDeletion = null;
  // Every row's thickness at the width and floor as they stand, and
  // the last batch of rows they turned off, for one level of undo.
  let thickness = null;
  let lastIgnore = null;
  // The Offset before the last Thicken lines, for its one level back.
  let lastThicken = null;
  // The layer column appears only for a tile that asked for it, so a
  // non-layered editor carries none of it.
  let layersEnabled = false;
  let nestingTree = null;
  // The box of each shape's outline, measured when it is first asked for.
  const boxes = new WeakMap();
  // The box round the drawing, for the shapes in the list now.
  let drawingBox = { elements: null, box: null };
  let layerCount = 0;
  let layers = [];
  // A stack exists only once a person has built one: a Layer select changed
  // this session, or a saved column restored above layer 1. Until then
  // getLayerAssignments() reports no stack at all, so the emit leaves every
  // layer file empty and the charm is the ordinary design with its holes
  // cut.
  let layersTouched = false;
  // When a host surface has mounted this workspace inside itself, the
  // host owns the announcements and the size: it says "opened" once, in its
  // own words, and it is already the biggest thing on the page, so there is
  // no cramped inline box to expand out of.
  let hosted = false;
  // The hosted picture's tool, its keyboard walk, and the drag now under way.
  let pictureTool = 'select';
  let walkIndex = null;
  let paneDrag = null;
  let swallowClick = false;
  /** Each pane's view controls, by pane. */
  const paneViews = new Map();
  /** Paints the shape under the pointer or the walk, in every picture. */
  let paintPointed = () => {};
  /** The row that a braille dot display is at, or null. */
  let place = null;
  /** What the hosting editor wants to hear about the picture and the list. */
  let hostHooks = {};
  /** The view last asked for, or null for the whole drawing. */
  let viewAsked = null;
  /** The path of each shape with an Offset, as last worked out. */
  const offsetPaths = new WeakMap();
  /** What lies in what, for a traced drawing without layers. */
  let ringTree = { elements: null, tree: null };

  /**
   * Tell the host what a person did, and in which rows.
   *
   * `rows` as the reason says only that the shapes may be others now. It can
   * come several times for one change, and before the change is finished.
   *
   * @param {'focus'|'walk'|'select'|'role'|'layer'|'view'|'rows'} reason
   * @param {number[]} [rows]
   * @param {string} [said] - What this list says of a selection, a role or a
   *   layer by itself
   * @returns {string|null|undefined} One more sentence, for role, layer and walk
   */
  const tellHost = (reason, rows = [], said) =>
    hostHooks.onPictureState?.(reason, rows, said);

  // ARIA live region for role-change and preview announcements: the
  // workspace's one voice for what a press did. A polite region reads its own
  // changes, so nothing repeats them to the app's announcer (that said every
  // sentence twice).
  const liveRegion = document.createElement('div');
  liveRegion.className = 'sr-only';
  liveRegion.setAttribute('aria-live', 'polite');
  liveRegion.setAttribute('aria-atomic', 'true');
  // On the root, never inside the object list: see populateObjectList.
  root.appendChild(liveRegion);
  // Every change to the region, whoever writes it, so a preview can tell
  // whether a newer sentence came after it was asked for. Counted from the
  // region itself because writers outside this closure use it too.
  let liveWrites = 0;
  const liveWatch = new MutationObserver((records) => {
    liveWrites += records.length;
  });
  liveWatch.observe(liveRegion, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  function liveWritesNow() {
    liveWrites += liveWatch.takeRecords().length;
    return liveWrites;
  }

  // ── Internal rendering ────────────────────────────────────────────────

  /**
   * Draw the drawing into a pane, with its role tints over it.
   *
   * @param {HTMLElement} pane
   * @param {HTMLElement} before - the zoom controls to insert ahead of
   * @param {string} label - what a screen reader calls this picture
   * @param {boolean} [withOverlay] - add the hover-highlight layer, which only
   *   the pane the list points at has any use for
   * @returns {SVGElement|null}
   */
  function renderPictureInto(pane, before, label, withOverlay = false) {
    const existingSvg = pane.querySelector('svg');
    if (existingSvg) existingSvg.remove();
    if (!currentSvgString) return null;

    const parser = new DOMParser();
    const doc = parser.parseFromString(currentSvgString, 'image/svg+xml');
    const svg = doc.querySelector('svg');
    if (!svg) return null;

    const imported = document.importNode(svg, true);

    // Ensure a usable viewBox for zoom controls on viewBox-less SVGs
    if (!imported.getAttribute('viewBox') && currentSvgMeta?.viewBox) {
      imported.setAttribute('viewBox', currentSvgMeta.viewBox);
    }

    // Role tint layer below the hover-highlight overlay; both draw on top
    // of the artwork and are purely decorative.
    const roleLayer = document.createElementNS(SVG_NS, 'g');
    roleLayer.setAttribute('class', 'svg-prep-role-layer');
    roleLayer.setAttribute('aria-hidden', 'true');
    imported.appendChild(roleLayer);

    if (withOverlay) imported.appendChild(buildOverlay());
    imported.appendChild(buildHitLayer());

    markAsPicture(imported, label);
    pane.insertBefore(imported, before);
    return imported;
  }

  function renderSourcePane() {
    return renderPictureInto(
      refs.sourcePane,
      refs.sourceZoom,
      'Source SVG',
      true
    );
  }

  /**
   * The picture that stands in until a combined result exists.
   *
   * Without it the result pane is empty while a combine is pending - a
   * captioned box, "Will print as", with nothing in it and two zoom buttons
   * floating in it - and the source pane is behind Compare. So this fills
   * it: the same drawing, with the same role tints, marked as not yet
   * combined. It is a picture of what the person has, standing where the
   * picture of what they will get goes, and the status sentence says which
   * is which.
   */
  function renderStandInResult() {
    // The name says what is in the picture, because the picture changes with
    // the roles. Somebody who cannot see it presses Off and hears the count
    // fall, which is the same answer the drawing gives.
    const counts = { foreground: 0, hole: 0, ignore: 0 };
    liveElements.forEach((el, i) => {
      if (!el.pathData) return;
      const role = roles[i] || 'ignore';
      if (counts[role] !== undefined) counts[role] += 1;
    });
    const picture = renderPaintedInto(
      refs.resultPane,
      refs.resultZoom,
      `The drawing as it is now: ${counts.foreground} raised, ` +
        `${counts.hole} ${counts.hole === 1 ? 'hole' : 'holes'}, ` +
        `${counts.ignore} left out, not yet combined`
    );
    if (picture) {
      picture.classList.add('svg-prep-standin');
      renderRoleLayer();
    }
    return picture;
  }

  /**
   * The drawing as the roles have left it.
   *
   * Raw art with translucent role tints over it would leave a shape sitting
   * in the picture exactly as it was after a person turned it off: a radio, a
   * tint at 12 % opacity and a number in a note would change, and nothing a
   * person can see. So this paints the picture from the live elements
   * instead: On shapes in ink, cut-outs in the paper color over them, and Off
   * shapes in the left-out style, so a shape turned off visibly leaves the
   * drawing and can still be found and turned on again.
   *
   * The hit layer is still built from every element, Off ones included: a
   * shape turned off is still a shape a person must be able to choose again,
   * and its row is still in the list pointing at it.
   */
  function renderPaintedInto(pane, before, label) {
    const existingSvg = pane.querySelector('svg');
    if (existingSvg) existingSvg.remove();
    if (!currentSvgString) return null;

    const svg = document.createElementNS(SVG_NS, 'svg');
    const viewBox =
      currentSvgMeta?.viewBox ||
      (() => {
        const parsed = new DOMParser().parseFromString(
          currentSvgString,
          'image/svg+xml'
        );
        return parsed.querySelector('svg')?.getAttribute('viewBox') || '';
      })();
    if (viewBox) svg.setAttribute('viewBox', viewBox);

    svg.appendChild(buildHatchDefs(viewBox));
    svg.dataset.hatch = hatchPrefix;
    svg.appendChild(buildStandinArt());

    // A shape set to Off stays in the picture, painted in the left-out style
    // above the ink, so it can be seen where it was and pointed at to bring
    // it back.
    svg.appendChild(buildLeftOutLayer(hatchPrefix));

    const roleLayer = document.createElementNS(SVG_NS, 'g');
    roleLayer.setAttribute('class', 'svg-prep-role-layer');
    roleLayer.setAttribute('aria-hidden', 'true');
    svg.appendChild(roleLayer);

    svg.appendChild(buildOverlay());

    svg.appendChild(buildHitLayer());

    markAsPicture(svg, label);
    pane.insertBefore(svg, before);
    return svg;
  }

  function clearSvgGroup(group) {
    while (group.firstChild) group.removeChild(group.firstChild);
  }

  /**
   * Render one translucent tint path per descriptor, color-coded by its
   * current role, into the role layer of the source pane.
   */
  function renderRoleLayer() {
    // Every layer, not just the source pane's: the stand-in picture in the
    // result pane carries one too, and the two must never disagree about what
    // color a shape is.
    const layers = root.querySelectorAll('.svg-prep-role-layer');
    layers.forEach((layer) => paintRoleLayer(layer));
    // A rebuilt picture is a picture with an empty selection group in it, and
    // the selection did not change just because the drawing was repainted.
    paintSelectionLayers();
    tellHost('rows');
  }

  /**
   * One shape per element, invisible, on top, and the only thing in the
   * picture a pointer can hit.
   *
   * The list can point at the picture; this is the other direction. It is
   * its own layer rather than the role tints, because the tints are a view -
   * "Show roles" turns them off - and a picture you can no longer touch
   * because you turned the colors off would be a strange thing to build.
   *
   * `pointer-events: all` is what makes an unpainted shape hittable: it means
   * "answer for your fill and your stroke whatever they are painted", which is
   * the only way a stroke-only drawing (every CAD export) can be pointed at
   * at all.
   */
  /**
   * The marks layer of a picture: what a person CHOSE, and where the pointer
   * IS. Two groups, because one must not wipe the other - the selection stays
   * until it is changed and the hover mark is cleared on every move.
   */
  function buildOverlay() {
    const overlay = document.createElementNS(SVG_NS, 'g');
    overlay.setAttribute('class', 'svg-prep-overlay');
    overlay.setAttribute('aria-hidden', 'true');
    const selectionLayer = document.createElementNS(SVG_NS, 'g');
    selectionLayer.setAttribute('class', 'svg-prep-overlay-selection');
    const hoverLayer = document.createElementNS(SVG_NS, 'g');
    hoverLayer.setAttribute('class', 'svg-prep-overlay-hover');
    overlay.append(selectionLayer, hoverLayer);
    return overlay;
  }

  /**
   * The wall behind a Colors drawing, while it is left out. That element is
   * the whole canvas, so its hit target would sit under every point of the
   * picture: pointing at the background would wash the whole drawing in the
   * hover color, and a click on empty space would choose the wall instead of
   * clearing the choice. Its row stays, and a wall somebody turns on is a
   * shape again and can be pointed at. Every other Off shape keeps its
   * target.
   */
  function isIgnoredWall(el, i) {
    return (
      (roles[i] || 'ignore') === 'ignore' &&
      typeof el.element?.getAttribute === 'function' &&
      el.element.getAttribute('data-background') === 'true'
    );
  }

  const STANDIN_CLASS = {
    foreground: 'svg-prep-standin-path--raised',
    hole: 'svg-prep-standin-path--hole',
  };

  /**
   * The stand-in's art, one painter's pass in area order: the biggest shape
   * first, islands last. A cut-out inside a shape is smaller than the shape
   * and lands over it, which is what "cut out of what it sits in" looks
   * like; a cut-out that encloses the drawing (a bird's paper) is bigger
   * than everything and lands under it, where it cannot hide the bird. With
   * layers, an On shape wears its layer's class and color. Rebuilt by itself
   * when a layer changes.
   */
  function buildStandinArt() {
    const art = document.createElementNS(SVG_NS, 'g');
    art.setAttribute('class', 'svg-prep-standin-art');
    paintOrder().forEach((i) => {
      const el = liveElements[i];
      const role = roles[i] || 'ignore';
      const className = STANDIN_CLASS[role];
      if (!el.pathData || !className) return;
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', el.pathData);
      p.setAttribute('fill-rule', 'evenodd');
      p.setAttribute('class', className + layerClass(i, role));
      p.dataset.index = String(i);
      art.appendChild(p);
    });
    return art;
  }

  /**
   * The nearest On shape around a shape, by the nesting tree the layers
   * keep; null at the top or without a tree.
   */
  function enclosingOn(i) {
    if (!nestingTree || !nestingTree.nodes) return null;
    let parent = nestingTree.nodes[i]?.parent;
    while (parent !== null && parent !== undefined) {
      if ((roles[parent] || 'ignore') === 'foreground') return parent;
      parent = nestingTree.nodes[parent]?.parent;
    }
    return null;
  }

  /**
   * A layer change repaints what the layers decide, in whichever
   * picture the pane holds, without combining again: the geometry did not
   * change, only its colors did.
   */
  function refreshLayerPaint() {
    tellHost('rows');
    const svg = refs.resultPane.querySelector('svg');
    if (!svg) return;
    const prefix = svg.dataset.hatch || hatchPrefix;
    const art = svg.querySelector('.svg-prep-standin-art');
    if (art) art.replaceWith(buildStandinArt());
    const layersGroup = svg.querySelector('.svg-prep-result-layers');
    if (layersGroup) layersGroup.replaceWith(buildLayerPaint());
    const leftOut = svg.querySelector('.svg-prep-standin-left-out');
    if (leftOut) leftOut.replaceWith(buildLeftOutLayer(prefix));
    svg.querySelectorAll('.svg-prep-result-ink').forEach((p) => {
      p.classList.toggle('svg-prep-standin-layer-1', paintsByLayer());
    });
  }

  /** Colors follow the layers only where the host offers layers. */
  function paintsByLayer() {
    return layersEnabled && layerCount > 1;
  }

  /** The layer class an On or Off shape wears, or nothing without layers. */
  function layerClass(i, role) {
    if (!paintsByLayer() || role === 'hole') return '';
    return ` svg-prep-standin-layer-${layers[i] || 1}`;
  }

  // Each painted picture carries its own hatch patterns, so their ids never
  // collide between the two panes or across re-renders.
  let hatchSeq = 0;
  let hatchPrefix = '';

  /**
   * The hatch an Off shape wears, one pattern per layer (and one
   * neutral pattern where there are no layers), sized to the drawing so the
   * texture reads at every scale: a hundredth of the drawing's width.
   */
  function buildHatchDefs(viewBox) {
    hatchPrefix = `svg-prep-hatch-${++hatchSeq}`;
    const defs = document.createElementNS(SVG_NS, 'defs');
    const vbWidth = (parseViewBox(viewBox) || {}).width || 600;
    const size = Math.max(vbWidth / 100, 1e-3);
    const bands = paintsByLayer() ? [1, 2, 3].slice(0, layerCount) : [0];
    for (const n of bands) {
      const pattern = document.createElementNS(SVG_NS, 'pattern');
      pattern.setAttribute('id', `${hatchPrefix}-${n}`);
      pattern.setAttribute('patternUnits', 'userSpaceOnUse');
      pattern.setAttribute('width', String(size));
      pattern.setAttribute('height', String(size));
      pattern.setAttribute('patternTransform', 'rotate(45)');
      const ground = document.createElementNS(SVG_NS, 'rect');
      ground.setAttribute('width', String(size));
      ground.setAttribute('height', String(size));
      ground.setAttribute('class', `svg-prep-hatch-ground svg-prep-hatch-${n}`);
      const line = document.createElementNS(SVG_NS, 'rect');
      line.setAttribute('width', String(size / 3));
      line.setAttribute('height', String(size));
      line.setAttribute('class', `svg-prep-hatch-line svg-prep-hatch-${n}`);
      pattern.append(ground, line);
      defs.appendChild(pattern);
    }
    return defs;
  }

  /**
   * The shapes turned off, painted so they can be seen and chosen again.
   * Every Off shape but the wall of a Colors drawing, which is the whole
   * canvas and would flood the picture; its row still turns it on. The paint
   * is the layer's color muted under a hatch, so the shape is plainly there
   * and plainly off. The hatch stops where a smaller shape that is On or Cut
   * out lies over it: the page behind a drawing must not make the whole
   * drawing look off.
   */
  function buildLeftOutLayer(prefix = hatchPrefix) {
    const layer = document.createElementNS(SVG_NS, 'g');
    layer.setAttribute('class', 'svg-prep-standin-left-out');
    layer.setAttribute('aria-hidden', 'true');
    paintOrder().forEach((i) => {
      const el = liveElements[i];
      if (!el.pathData || (roles[i] || 'ignore') !== 'ignore') return;
      if (isIgnoredWall(el, i)) return;
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', el.pathData);
      p.setAttribute('fill-rule', 'evenodd');
      p.setAttribute(
        'class',
        'svg-prep-standin-path--ignore' + layerClass(i, 'ignore')
      );
      const band = paintsByLayer() ? layers[i] || 1 : 0;
      p.setAttribute('fill', `url(#${prefix}-${band})`);
      p.dataset.index = String(i);
      const over = shapesOver(i);
      if (over.length > 0) {
        const mask = buildHatchMask(`${prefix}-over-${i}`, i, over);
        p.setAttribute('mask', `url(#${mask.id})`);
        layer.appendChild(mask);
      }
      layer.appendChild(p);
    });
    return layer;
  }

  /**
   * The shapes that are On or Cut out, no larger than a shape and at least partly
   * where it is.
   */
  function shapesOver(i) {
    const box = boxOf(liveElements[i]);
    if (!box) return [];
    const size = (b) => (b.maxX - b.minX) * (b.maxY - b.minY);
    return liveElements.flatMap((el, j) => {
      if (!STANDIN_CLASS[roles[j]] || !el.pathData) return [];
      const other = boxOf(el);
      const isOver =
        other &&
        size(other) <= size(box) &&
        other.minX < box.maxX &&
        other.maxX > box.minX &&
        other.minY < box.maxY &&
        other.maxY > box.minY;
      return isOver ? [j] : [];
    });
  }

  /** Lets an Off shape's hatch show everywhere but on the shapes over it. */
  function buildHatchMask(id, i, over) {
    const { minX, minY, maxX, maxY } = boxOf(liveElements[i]);
    const mask = document.createElementNS(SVG_NS, 'mask');
    mask.setAttribute('id', id);
    mask.setAttribute('maskUnits', 'userSpaceOnUse');
    const ground = document.createElementNS(SVG_NS, 'rect');
    ground.setAttribute('fill', '#fff');
    // Room for the dashed edge, half of which lies outside the shape.
    const room = Math.max(maxX - minX, maxY - minY) / 10;
    for (const area of [mask, ground]) {
      area.setAttribute('x', String(minX - room));
      area.setAttribute('y', String(minY - room));
      area.setAttribute('width', String(maxX - minX + 2 * room));
      area.setAttribute('height', String(maxY - minY + 2 * room));
    }
    mask.appendChild(ground);
    for (const j of over) {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', liveElements[j].pathData);
      p.setAttribute('fill-rule', 'evenodd');
      p.setAttribute('fill', '#000');
      mask.appendChild(p);
    }
    return mask;
  }

  /** The box a shape fills, or null when its path cannot be read. */
  function boxOf(el) {
    if (!boxes.has(el))
      boxes.set(el, boundsOf(polygonFromPathData(el.pathData).points));
    return boxes.get(el);
  }

  /**
   * Over the combined result, the union is painted as layer 1, and
   * every On shape on a deeper layer is painted over it in its own color,
   * with the cut-outs as paper over those, so the picture shows the stack
   * the way the model builds it. Nothing without layers.
   */
  function buildLayerPaint() {
    const layer = document.createElementNS(SVG_NS, 'g');
    layer.setAttribute('class', 'svg-prep-result-layers');
    layer.setAttribute('aria-hidden', 'true');
    if (!paintsByLayer()) return layer;
    // The union already carries every cut-out; only a cut-out inside a
    // deeper layer's shape, which this paint has just covered, is painted
    // again as paper. A cut-out around the drawing (the paper) is not.
    const wanted = (i) => {
      const role = roles[i] || 'ignore';
      if (role === 'foreground') return (layers[i] || 1) > 1;
      if (role !== 'hole') return false;
      const around = enclosingOn(i);
      return around !== null && (layers[around] || 1) > 1;
    };
    paintOrder().forEach((i) => {
      const el = liveElements[i];
      if (!el.pathData || !wanted(i)) return;
      const role = roles[i];
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', el.pathData);
      p.setAttribute('fill-rule', 'evenodd');
      p.setAttribute('class', STANDIN_CLASS[role] + layerClass(i, role));
      p.dataset.index = String(i);
      layer.appendChild(p);
    });
    return layer;
  }

  /**
   * The order the picture is painted and hit-tested in. Containers first and
   * islands last, by the box each outline fills, so a dot inside a figure's
   * arm is painted over the figure and is what a click there finds. Element
   * order would put the wall's islands under everything.
   */
  function paintOrder() {
    const area = (el) => {
      if (!el.pathData) return 0;
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      const nums = el.pathData.match(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi);
      if (!nums) return 0;
      for (let k = 0; k + 1 < nums.length; k += 2) {
        const x = Number(nums[k]);
        const y = Number(nums[k + 1]);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      return Math.max(0, maxX - minX) * Math.max(0, maxY - minY);
    };
    return liveElements
      .map((el, i) => ({ i, a: area(el) }))
      .sort((p, q) => q.a - p.a || p.i - q.i)
      .map((p) => p.i);
  }

  function buildHitLayer() {
    const layer = document.createElementNS(SVG_NS, 'g');
    layer.setAttribute('class', 'svg-prep-hit-layer');
    layer.setAttribute('aria-hidden', 'true');
    paintOrder().forEach((i) => {
      const el = liveElements[i];
      if (!el.pathData || isIgnoredWall(el, i)) return;
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', el.pathData);
      p.setAttribute('class', 'svg-prep-hit-path');
      p.dataset.index = String(i);
      layer.appendChild(p);
    });
    return layer;
  }

  function paintRoleLayer(layer) {
    clearSvgGroup(layer);
    if (!rolesVisible || !currentAnalysis) return;

    liveElements.forEach((el, i) => {
      if (!el.pathData) return;
      const role = roles[i] || 'ignore';
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', el.pathData);
      p.setAttribute('class', `svg-prep-role-path svg-prep-role--${role}`);
      layer.appendChild(p);
    });
  }

  /**
   * Build an SVG string by concatenating selected subpath d-values into a
   * single compound path. Used for compound-path SVGs where boolean
   * flattening would destroy the original spatial arrangement.
   */
  function concatenateSubpaths(classified, svgMeta) {
    const included = classified.filter(
      (el) => el.role !== 'ignore' && el.pathData
    );
    if (included.length === 0) return null;

    const compoundD = included.map((el) => el.pathData).join(' ');
    const { viewBox, width, height } = svgMeta;
    let attrs = 'xmlns="http://www.w3.org/2000/svg"';
    if (viewBox) attrs += ` viewBox="${viewBox}"`;
    if (width) attrs += ` width="${width}"`;
    if (height) attrs += ` height="${height}"`;
    return `<svg ${attrs}><path d="${compoundD}" fill="black" fill-rule="evenodd"/></svg>`;
  }

  /**
   * @param {boolean} enabled
   * @param {string} [hint] - Why not, when disabled. Naming the real reason
   *   matters: "No shapes included" is a lie when the shapes are there and
   *   only the flatten is waiting.
   * @param {{combining?: boolean}} [options] - The hint is a combine's, gone
   *   as soon as it lands, so it must not move what a person is aiming at.
   */
  function setApplyEnabled(
    enabled,
    hint = 'No shapes included',
    { combining = false } = {}
  ) {
    refs.applyBtn.disabled = !enabled;
    refs.applyBtn.setAttribute('aria-disabled', String(!enabled));
    if (!enabled) refs.applyHint.textContent = hint;
    refs.applyHint.hidden = enabled;
    refs.applyHint.toggleAttribute('data-combining', combining);
    // Nothing to save either: an empty result is an empty file.
    refs.saveBtn.disabled = !enabled;
    refs.saveBtn.setAttribute('aria-disabled', String(!enabled));
    refs.saveDxfBtn.disabled = !enabled;
    refs.saveDxfBtn.setAttribute('aria-disabled', String(!enabled));
  }

  function clearResultError() {
    const err = refs.resultPane.querySelector('.svg-prep-result-error');
    if (err) err.remove();
  }

  function showResultError(message) {
    clearResultError();
    const err = document.createElement('p');
    err.className = 'svg-prep-result-error';
    err.textContent = message;
    refs.resultPane.insertBefore(err, refs.resultZoom);
  }

  /**
   * How big the combine on screen actually is: the shapes that will be folded
   * together, and the ring points they will make.
   *
   * Off shapes are left out of BOTH numbers because the flatten leaves
   * them out too, and the prediction and the calibration have to be measured
   * on the same thing or the constant learned from one would be read back
   * against the other.
   */
  function flattenSizeOf() {
    let shapes = 0;
    let points = 0;
    for (let i = 0; i < liveElements.length; i++) {
      if (roles[i] === 'ignore') continue;
      const pathData = liveElements[i] && liveElements[i].pathData;
      if (!pathData) continue;
      shapes++;
      points += estimateRingPoints(pathData);
    }
    return { shapes, points };
  }

  /**
   * The combine's band. Every drawing combines by itself, whatever it is
   * predicted to cost; the prediction is still made, to say how long the
   * wait is.
   */
  function setPreviewBand() {
    autoPreview = true;
    refs.renderRow.hidden = true;
  }

  /**
   * A change was made: the pane goes stale at once, and the combine follows
   * once the changes settle.
   *
   * The combine always runs by itself, in the worker, after the settle, and
   * a change made while one is in flight supersedes it (the runner's start()
   * does that). A person who keeps changing a very large drawing gets a
   * result when they pause for the predicted wait, and the status sentence
   * says so.
   */
  function requestResultPreview() {
    notePreviewAsked();
    markPreviewStale();
    clearTimeout(combineSettleTimer);
    combineSettleTimer = setTimeout(() => {
      combineSettleTimer = null;
      updateResultPreview();
    }, COMBINE_SETTLE_MS);
  }

  /**
   * Remember what the region had said when a preview was asked for. Counted
   * now, for a preview that lands at once, and again once the asking task
   * ends, because the change that asked says its own sentence after asking:
   * that sentence belongs to the ask, and only a later one is newer.
   */
  function notePreviewAsked() {
    const asked = liveWritesNow();
    previewAskedAt = asked;
    previewAskedTime = performance.now();
    previewTold = false;
    queueMicrotask(() => {
      previewAskedAt = liveWritesNow();
      if (previewAskedAt !== asked) previewTold = true;
    });
  }

  /** How many shapes are On, in the words every change says it in. */
  function onCountSentence() {
    const n = roles.filter(
      (role, i) => role === 'foreground' && liveElements[i].pathData
    ).length;
    saidOnCount = n === 1 ? '1 shape is On.' : `${n || 'No'} shapes are On.`;
    return saidOnCount;
  }

  /**
   * What the finished preview says. A change that said how things are has
   * told it all, and a second message would talk over the reading of the
   * first; a radio or a menu says only itself, so the count follows here. A
   * change that leaves the count as it was, and one with a long wait, say
   * that the preview is there.
   */
  function previewLandedSentence() {
    const before = saidOnCount;
    const long = performance.now() - previewAskedTime > LONG_WAIT_MS;
    if (previewTold) return long ? 'Preview updated.' : '';
    const count = onCountSentence();
    return count === before ? 'Preview updated.' : count;
  }

  /**
   * Show that the result pane is out of date, rather than silently showing a
   * picture of older choices, and say that the combine is on its way.
   */
  function markPreviewStale({ keepZoom = true } = {}) {
    // currentResult === null IS "stale": Apply and Save already refuse on it,
    // so a second flag saying the same thing could only drift from it.
    currentResult = null;
    // The person's zoom outlives the picture: the stand-in that replaces the
    // result keeps the viewBox the result had, as the result keeps the
    // stand-in's when it lands.
    const previousViewBox = keepZoom
      ? refs.resultPane.querySelector('svg')?.getAttribute('viewBox') || null
      : null;
    // A combine already in flight is answering a question nobody is asking any
    // more: it was built from the choices as they stood before this change, so
    // letting it land would put the very picture of older choices into the
    // pane that this function exists to prevent - and arm Apply with the
    // replaced choice's result.
    if (flattenRunner && flattenRunner.isRunning()) {
      flattenRunner.cancel('stale');
    }
    clearResultError();
    // The pane is REPLACED, never emptied. See renderStandInResult.
    renderStandInResult();
    if (previousViewBox) {
      const picture = refs.resultPane.querySelector('svg');
      if (picture) picture.setAttribute('viewBox', previousViewBox);
    }
    setApplyEnabled(false, combiningSentence(), { combining: true });
  }

  /** Whether a combine is pending or in flight. */
  function isCombining() {
    return (
      combineSettleTimer !== null ||
      Boolean(flattenRunner && flattenRunner.isRunning())
    );
  }

  /**
   * Resolves once no combine is pending or in flight: the charm view's
   * Render preview waits on this before it asks for the current result.
   * @returns {Promise<void>}
   */
  function whenCombined() {
    if (!isCombining()) return Promise.resolve();
    return new Promise((resolve) => {
      combineWaiters.push(resolve);
    });
  }

  function settleCombineWaiters() {
    if (isCombining()) return;
    const waiting = combineWaiters;
    combineWaiters = [];
    waiting.forEach((resolve) => resolve());
  }

  /**
   * The predicted wait in words somebody can act on.
   *
   * A number of milliseconds is not a decision. "About four seconds" is: a
   * person can decide to wait for that, and cannot decide anything about
   * 3,847. The bands are coarse on purpose - the prediction is good to a
   * factor, not to a digit, and a sentence precise beyond its own accuracy
   * is a lie with a decimal point in it.
   */
  function waitInWords(ms) {
    if (ms < 1500) return 'about a second';
    if (ms < 90000) return `about ${Math.round(ms / 1000)} seconds`;
    return `about ${Math.round(ms / 60000)} minutes`;
  }

  /**
   * The status sentence while the shapes are being combined. Both
   * numbers read fresh: holding the prediction from when the band was last set
   * would let the count move while the duration stood still.
   */
  function combiningSentence() {
    const { shapes, points } = flattenSizeOf();
    const ms = predictFlattenMs(shapes, points, flattenCost);
    return (
      `Combining ${shapes} shapes, ${waitInWords(ms)}. ` +
      'Apply is ready when they are combined.'
    );
  }

  /** Show the combine as work in progress, with a way to stop it. */
  function setRenderBusy(busy) {
    // The bar and the Cancel button live inside the render row, which is
    // hidden when nothing is combining, so the row itself has to be shown for
    // them to be seen. It goes back to its own state after.
    refs.renderRow.hidden = busy ? false : autoPreview;
    refs.renderProgress.hidden = !busy;
    refs.renderCancelBtn.hidden = !busy;
    refs.resultPane.setAttribute('aria-busy', String(busy));
    if (busy) {
      const { shapes } = flattenSizeOf();
      refs.renderNote.textContent = `Combining ${shapes} shapes.`;
    }
  }

  async function updateResultPreview() {
    try {
      await runResultPreview();
    } finally {
      settleCombineWaiters();
    }
  }

  /**
   * Put a combined drawing in the result pane and arm Apply on it. One
   * builder for the two ways a result arrives: the combine that just landed
   * and a stored result a reopen trusts; a second copy of the painting would
   * drift from the first.
   *
   * @param {string} resultSvgString
   * @param {object} [options]
   * @param {string|null} [options.previousViewBox] - The zoom to keep when
   *   no picture stands in the pane
   * @param {boolean} [options.announce] - Say it in the workspace's own live
   *   region (a reopen says its own sentence instead)
   * @returns {boolean} Whether a drawing was painted
   */
  function paintCombinedResult(
    resultSvgString,
    { previousViewBox = null, announce: sayUpdated = false } = {}
  ) {
    currentResult = resultSvgString;
    setApplyEnabled(true);

    // Now, and not before: the old picture held the pane while the combine
    // ran. And the zoom is read now, from that picture, not from when the
    // combine began: a person may pinch the stand-in while the combine runs,
    // and a result landing with the earlier viewBox would undo it.
    const stale = refs.resultPane.querySelector('svg');
    const keptViewBox = stale
      ? stale.getAttribute('viewBox') || previousViewBox
      : previousViewBox;
    if (stale) stale.remove();

    const parser = new DOMParser();
    const doc = parser.parseFromString(resultSvgString, 'image/svg+xml');
    const svg = doc.querySelector('svg');
    if (!svg) return false;

    const imported = document.importNode(svg, true);
    if (keptViewBox) imported.setAttribute('viewBox', keptViewBox);
    // The union is layer 1's paint; deeper layers go over it.
    imported.insertBefore(
      buildHatchDefs(keptViewBox || currentSvgMeta.viewBox),
      imported.firstChild
    );
    imported.dataset.hatch = hatchPrefix;
    imported.querySelectorAll('path').forEach((p) => {
      p.setAttribute(
        'class',
        'svg-prep-result-ink' +
          (paintsByLayer() ? ' svg-prep-standin-layer-1' : '')
      );
    });
    // The picture a person is looking at is the one the list has to be able
    // to point at, and that is this one, built through the same builder as
    // every other picture so its marks cannot drift from theirs.
    // The combined result is what will print, and the shapes left out are
    // drawn over it in the left-out style, so they can be seen and chosen
    // again here too.
    imported.appendChild(buildLayerPaint());
    imported.appendChild(buildLeftOutLayer(hatchPrefix));
    imported.appendChild(buildOverlay());
    imported.appendChild(buildHitLayer());
    markAsPicture(imported, 'Prepared result');
    refs.resultPane.insertBefore(imported, refs.resultZoom);

    // On a map the classes decide what prints, and the map's own sentences
    // give those counts; this picture stands behind its canvas.
    if (sayUpdated && currentCallbacks.purpose !== 'map') {
      const sentence = previewLandedSentence();
      if (sentence) liveRegion.textContent = sentence;
    }
    return true;
  }

  async function runResultPreview() {
    if (!currentAnalysis || !currentSvgMeta) return;

    // Preserve the user's zoom level across preview re-renders.
    //
    // The old picture is not removed here: the combine runs in a worker and
    // the await below can last seconds, which would leave the pane empty for
    // all of them. Whatever is in the pane stays there until there is
    // something better to put in it.
    const existingSvg = refs.resultPane.querySelector('svg');
    const previousViewBox = existingSvg
      ? existingSvg.getAttribute('viewBox')
      : null;
    clearResultError();

    try {
      const roleOverrides = {};
      roles.forEach((role, i) => {
        roleOverrides[i] = role;
      });

      const classified = classifyElements(liveElements, {
        roleOverrides,
      });

      const vb = parseViewBox(currentSvgMeta.viewBox);
      const vbWidth = vb ? vb.w : 0;
      const designWidthMm =
        parseFloat(refs.designWidthInput.value) || DEFAULT_DESIGN_WIDTH_MM;
      const svgOffsets = offsets.map((mm) =>
        mmToSvgUnits(mm, vbWidth, designWidthMm)
      );
      const anyOffset = svgOffsets.some(
        (units, i) => units && roles[i] !== 'ignore'
      );

      const isCompound = currentAnalysis.isCompoundPathOnly;
      // An offset needs the drawing's rings, and the rings
      // need the engine. On the ring road each element is offset here, ring
      // by ring with its own sign, before the fold; on the compound road
      // the rows go to the combine with their offsets, because the sign of
      // each row is the parity of the rows kept, which only the combine
      // reads. A compound drawing with no offset keeps its concatenation:
      // exact, instant, and every picture it ever made.
      if (anyOffset && !isCompound && !ringEngine) {
        previewWaitingForEngine = true;
        loadRingEngine().catch(() => {});
        return;
      }
      const withOffsets = isCompound
        ? classified.map((el, i) =>
            svgOffsets[i] && el.role !== 'ignore'
              ? { ...el, offset: svgOffsets[i] }
              : el
          )
        : applyPerPathOffsets(classified, svgOffsets, ringEngine);

      let resultSvgString;
      if (isCompound && !anyOffset) {
        resultSvgString = concatenateSubpaths(withOffsets, currentSvgMeta);
      } else if (canUseWorker()) {
        // The order-independent ring flatten, never the pairwise chain, and
        // off this thread, because it is the most expensive thing this app does
        // to a drawing.
        setRenderBusy(true);
        // There is no result to apply until the combine lands, which takes
        // seconds of worker start-up and work, and Apply's handler refuses a
        // null result by returning - so an enabled button would do nothing at
        // all when pressed.
        setApplyEnabled(false, combiningSentence(), { combining: true });
        try {
          const size = flattenSizeOf();
          const out = await getFlattenRunner().start(
            withOffsets,
            currentSvgMeta,
            { compound: isCompound }
          );
          resultSvgString = out.svg;
          // The calibration: what this drawing really cost, on this
          // machine, replaces the default for every prediction after it.
          // The compound combine is another job with another cost and does
          // not teach the predictor.
          const measured = isCompound
            ? null
            : flattenCostFrom(size.shapes, size.points, out.ms);
          if (measured !== null) {
            flattenCost = measured;
            writeFlattenCost(measured);
          }
        } catch (error) {
          // None of the three is a failure and none may be reported as one:
          // the person stopped this combine, a newer one replaced it, or the
          // choices it was built from changed under it.
          if (error instanceof FlattenCancelled) {
            if (error.reason === 'superseded') {
              // The job that replaced this one owns the pane now. Clearing the
              // busy state here would take the bar and the Cancel button away
              // from work that is still running, and tell a screen reader the
              // pane had settled while it had not.
              return;
            }
            setRenderBusy(false);
            // Only the person's own Cancel has anything to say here. A job
            // abandoned because the choices changed has already been spoken
            // for by markPreviewStale, and one dropped because the editor
            // closed has nowhere to say it.
            if (error.reason !== 'cancelled') return;
            currentResult = null;
            setApplyEnabled(
              false,
              'Combining was stopped, so there is no result to apply.'
            );
            // The way back is any change: the combine runs again by itself.
            refs.renderNote.textContent = 'Combining canceled.';
            liveRegion.textContent =
              'Combining canceled. Change anything and it runs again.';
            return;
          }
          setRenderBusy(false);
          currentResult = null;
          setApplyEnabled(
            false,
            'The shapes could not be combined, so there is nothing to apply.'
          );
          showResultError(
            `The drawing could not be combined: ${error.message}`
          );
          liveRegion.textContent = `The drawing could not be combined: ${error.message}`;
          return;
        }
        setRenderBusy(false);
      } else if (ringEngine) {
        // No Worker here, which in practice means a test environment. Running
        // it inline is the only way to run at all; see canUseWorker.
        resultSvgString = isCompound
          ? flattenCompoundRings(ringEngine, withOffsets, currentSvgMeta)
          : flattenWithRings(ringEngine, withOffsets, currentSvgMeta);
      } else {
        // The engine is still on its way (first open). No fallback to the
        // order-dependent path - the preview re-runs when the chunk lands.
        previewWaitingForEngine = true;
        loadRingEngine().catch(() => {});
        return;
      }

      if (!resultSvgString) {
        currentResult = null;
        setApplyEnabled(false);
        // The pane keeps the drawing rather than emptying: there is no result
        // to show, and showing nothing at all is worse.
        renderStandInResult();
        if (!previewTold) {
          liveRegion.textContent = 'No shapes included. The preview is empty.';
        }
        return;
      }

      // The newest sentence stands: a person who chose or pressed something
      // after this preview was asked for hears that, not the counts; the
      // picture still changes.
      paintCombinedResult(resultSvgString, {
        previousViewBox,
        announce: liveWritesNow() === previewAskedAt,
      });
    } catch (err) {
      console.error('[SVG Prep] Preview failed:', err);
      currentResult = null;
      setApplyEnabled(false);
      showResultError(
        'Preview failed for this combination. The original will be kept.'
      );
      liveRegion.textContent =
        'Preview failed for this combination. The original will be kept.';
    }
  }

  function setupPaneZoom(pane, zoomEl, naturalVBStr) {
    const naturalVB = parseViewBox(naturalVBStr);
    if (!naturalVB) return null;

    pane.tabIndex = 0;

    function getSvg() {
      return pane.querySelector('svg');
    }

    /** Draw a view. A new size of the picture's box asks for no more. */
    function drawVB(vb) {
      const text = viewBoxString(vb);
      if (hosted) {
        for (const p of [refs.sourcePane, refs.resultPane]) {
          p.querySelector('svg')?.setAttribute('viewBox', text);
        }
        return;
      }
      const svg = getSvg();
      if (svg) svg.setAttribute('viewBox', text);
    }

    /** Draw a view that somebody asked for, and tell the host. */
    function applyVB(vb) {
      drawVB(vb);
      if (!hosted) return;
      viewAsked = vb;
      tellHost('view');
    }

    function currentVB() {
      const svg = getSvg();
      if (!svg) return null;
      return parseViewBox(svg.getAttribute('viewBox')) || { ...naturalVB };
    }

    /** Where a key or a button moves the picture: the host's view, or `usual`. */
    const viewFor = (kind, usual) =>
      hostHooks.onPictureMove?.(kind, currentVB()) ?? usual;

    function handleFit() {
      applyVB(viewFor('fit', { ...naturalVB }));
    }

    function handleZoomIn() {
      const cur = currentVB();
      if (cur) applyVB(viewFor('in', zoomedView(cur, ZOOM_STEP)));
    }

    function handleZoomOut() {
      const cur = currentVB();
      if (cur) applyVB(viewFor('out', zoomedView(cur, 1 / ZOOM_STEP)));
    }

    /**
     * Move the view by a share of itself. The view's middle never
     * leaves the drawing's box, so the picture cannot be steered out of
     * sight; Fit brings the whole drawing back.
     */
    function handlePan(way, fx, fy) {
      const cur = currentVB();
      if (cur) applyVB(viewFor(way, pannedView(cur, fx, fy, naturalVB)));
    }
    const handlePanLeft = () => handlePan('left', -PAN_FRACTION, 0);
    const handlePanRight = () => handlePan('right', PAN_FRACTION, 0);
    const handlePanUp = () => handlePan('up', 0, -PAN_FRACTION);
    const handlePanDown = () => handlePan('down', 0, PAN_FRACTION);

    const wholeHold = createWholeHold();
    const inView = (box) => showsWhole(currentVB(), box, naturalVB);
    paneViews.set(pane, {
      fit: handleFit,
      keepWhole() {
        const svg = getSvg();
        if (svg) wholeHold.hold(inView(svg.getBoundingClientRect()));
      },
      zoomIn: handleZoomIn,
      zoomOut: handleZoomOut,
      panLeft: handlePanLeft,
      panUp: handlePanUp,
      panDown: handlePanDown,
      panRight: handlePanRight,
      setView: applyVB,
    });

    function handlePaneKeydown(e) {
      if (hosted) {
        handleHostedPictureKey(e);
        return;
      }
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        handleZoomIn();
      } else if (e.key === '-') {
        e.preventDefault();
        handleZoomOut();
      } else if (ARROW_PANS[e.key]) {
        e.preventDefault();
        handlePan(ARROW_WALKS[e.key], ...ARROW_PANS[e.key]);
      }
    }

    /**
     * The editor's one keyboard for a picture: the arrows walk the shapes,
     * Shift with an arrow moves the picture (the bare arrows do in the Hand
     * tool), plus and minus zoom, 0 fits, Enter or Space chooses the shape
     * walked to. Page Up and Page Down are for a host that shows heights.
     */
    function handleHostedPictureKey(e) {
      if (e.target !== pane || e.ctrlKey || e.metaKey || e.altKey) return;
      const taken = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (e.key === '+' || e.key === '=') {
        taken();
        handleZoomIn();
      } else if (e.key === '-') {
        taken();
        handleZoomOut();
      } else if (e.key === '0') {
        taken();
        handleFit();
      } else if (ARROW_PANS[e.key]) {
        taken();
        if (e.shiftKey || pictureTool === 'hand') {
          handlePan(ARROW_WALKS[e.key], ...ARROW_PANS[e.key]);
        } else {
          walkPicture(ARROW_WALKS[e.key]);
        }
      } else if (e.key === 'Home' || e.key === 'End') {
        taken();
        walkTo(e.key === 'Home' ? 0 : liveElements.length - 1);
      } else if ((e.key === 'Enter' || e.key === ' ') && walkIndex !== null) {
        taken();
        chooseRow(walkIndex);
        revealChosen(walkIndex, true);
      } else if (HEIGHT_KEYS[e.key]) {
        // The view stays as it is. Without an answer the page scrolls, as ever.
        if (viewFor(HEIGHT_KEYS[e.key], null)) taken();
      }
    }

    const fitBtn = zoomEl.querySelector('.svg-prep-zoom-fit');
    const zoomInBtn = zoomEl.querySelector('.svg-prep-zoom-in');
    const zoomOutBtn = zoomEl.querySelector('.svg-prep-zoom-out');
    const panLeftBtn = zoomEl.querySelector('.svg-prep-pan-left');
    const panRightBtn = zoomEl.querySelector('.svg-prep-pan-right');
    const panUpBtn = zoomEl.querySelector('.svg-prep-pan-up');
    const panDownBtn = zoomEl.querySelector('.svg-prep-pan-down');

    fitBtn.addEventListener('click', handleFit);
    zoomInBtn.addEventListener('click', handleZoomIn);
    zoomOutBtn.addEventListener('click', handleZoomOut);
    panLeftBtn?.addEventListener('click', handlePanLeft);
    panRightBtn?.addEventListener('click', handlePanRight);
    panUpBtn?.addEventListener('click', handlePanUp);
    panDownBtn?.addEventListener('click', handlePanDown);
    pane.addEventListener('keydown', handlePaneKeydown);

    // ── Two fingers ─────────────────────────────────────────────────────
    //
    // A cache keyed by pointerId, which is the pattern the platform is built
    // for: a touch is not a mouse with one position, it is N pointers that
    // arrive and leave independently, and anything that tracks "the" pointer
    // gets the second finger wrong.
    //
    // The split: two fingers pinch and pan the picture, ONE
    // finger scrolls the page. That is `touch-action: pan-y` on the picture
    // and nowhere else - the browser keeps vertical panning, which is how
    // somebody gets DOWN a long editor on a phone, and hands us everything
    // else. A tap still lands as a click, so tapping a shape still chooses it.
    //
    // Nothing here is the only way to do anything (WCAG 2.5.7): Fit, + and -
    // are single-pointer, and the keyboard walks the panes.
    const pinch = createPinch({
      getView: currentVB,
      setView: applyVB,
      getBox: () => pane.getBoundingClientRect(),
      getNatural: () => naturalVB,
    });

    function endDrag() {
      if (!paneDrag) return;
      try {
        pane.releasePointerCapture?.(paneDrag.pointerId);
      } catch {
        // Not captured in this environment; nothing to release.
      }
      paneDrag = null;
      delete pane.dataset.panning;
    }

    function onPointerDown(e) {
      // Not every drag ends in the click it armed against: a finger's does not,
      // nor one whose picture was replaced under it. A new press is a new
      // gesture, so a click still owed then is not coming.
      swallowClick = false;
      if (pinch.down(e)) {
        endDrag();
        return;
      }
      if (!hosted) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      // A press on a shape stays a click on it; on empty ground, or anywhere
      // under the Hand tool, a drag moves the picture.
      const onShape = e.target.closest?.('.svg-prep-hit-path');
      if (onShape && pictureTool !== 'hand') return;
      if (e.target.closest?.('button')) return;
      const view = currentVB();
      if (!view) return;
      paneDrag = {
        view,
        clientX: e.clientX,
        clientY: e.clientY,
        moved: false,
        pointerId: e.pointerId,
      };
      pane.setPointerCapture?.(e.pointerId);
      pane.focus?.({ preventScroll: true });
    }

    function onPointerMove(e) {
      if (pinch.move(e)) return;
      if (!paneDrag || paneDrag.pointerId !== e.pointerId) return;
      const dx = e.clientX - paneDrag.clientX;
      const dy = e.clientY - paneDrag.clientY;
      if (
        !paneDrag.moved &&
        Math.abs(dx) < PAN_MIN_PX &&
        Math.abs(dy) < PAN_MIN_PX
      ) {
        return;
      }
      paneDrag.moved = true;
      pane.dataset.panning = 'true';
      const box = getSvg()?.getBoundingClientRect();
      if (box) applyVB(viewAfterDrag(paneDrag.view, box, dx, dy, naturalVB));
    }

    function onPointerUp(e) {
      pinch.up(e);
      if (!paneDrag || paneDrag.pointerId !== e.pointerId) return;
      // The click this release is about to fire was a drag.
      swallowClick = paneDrag.moved;
      endDrag();
    }

    function onWheel(e) {
      if (!hosted) return;
      const svg = getSvg();
      const cur = currentVB();
      if (!svg || !cur) return;
      e.preventDefault();
      applyVB(
        zoomedView(
          cur,
          e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP,
          clientToViewBox(
            svg.getBoundingClientRect(),
            cur,
            e.clientX,
            e.clientY
          )
        )
      );
    }

    pane.addEventListener('wheel', onWheel, { passive: false });
    pane.addEventListener('pointerdown', onPointerDown);
    pane.addEventListener('pointermove', onPointerMove);
    pane.addEventListener('pointerup', onPointerUp);
    pane.addEventListener('pointercancel', onPointerUp);
    pane.addEventListener('pointerleave', (e) => pinch.up(e));

    // In the drawing editor the band above the messages bar arrives with the
    // first render, often while the picture is in use: when only the foot
    // moves, this pane's own picture keeps its top and its zoom (a pan under
    // way too), so nothing moves under the person.
    let laidOut = null;
    const resize =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(() => {
            const svg = getSvg();
            const now = svg ? svg.getBoundingClientRect() : null;
            if (svg && onlyFootMoved(laidOut, now)) {
              if (paneDrag) {
                paneDrag.view = viewKeptAtTop(paneDrag.view, laidOut, now);
              }
              svg.setAttribute(
                'viewBox',
                viewBoxString(viewKeptAtTop(currentVB(), laidOut, now))
              );
            }
            if (svg && wholeHold.on() && !inView(now)) drawVB(naturalVB);
            laidOut = now;
          })
        : null;
    resize?.observe(pane);

    return () => {
      fitBtn.removeEventListener('click', handleFit);
      zoomInBtn.removeEventListener('click', handleZoomIn);
      zoomOutBtn.removeEventListener('click', handleZoomOut);
      panLeftBtn?.removeEventListener('click', handlePanLeft);
      panRightBtn?.removeEventListener('click', handlePanRight);
      panUpBtn?.removeEventListener('click', handlePanUp);
      panDownBtn?.removeEventListener('click', handlePanDown);
      pane.removeEventListener('keydown', handlePaneKeydown);
      pane.removeEventListener('pointerdown', onPointerDown);
      pane.removeEventListener('pointermove', onPointerMove);
      pane.removeEventListener('pointerup', onPointerUp);
      pane.removeEventListener('pointercancel', onPointerUp);
      pane.removeEventListener('wheel', onWheel);
      resize?.disconnect();
      pinch.clear();
      endDrag();
      paneViews.delete(pane);
      pane.removeAttribute('tabindex');
    };
  }

  /**
   * The picture answers a pointer, and the list follows.
   *
   * Hover lights the shape up and marks its row; a press chooses it, with the
   * same Ctrl and Shift as the list.
   *
   * Built on the SVG picture, not on the stencil's region canvas: the editor
   * shows one picture, and mounting a second one to be able to touch it would
   * undo that.
   */
  function setupPicturePointer() {
    const indexOf = (e) => {
      const hit = e.target.closest?.('.svg-prep-hit-path');
      if (!hit) return null;
      const i = parseInt(hit.dataset.index, 10);
      return Number.isInteger(i) ? i : null;
    };

    function paint(index) {
      hoverLayersIn(root).forEach((layer) => {
        clearSvgGroup(layer);
        const el = liveElements[index ?? place];
        if (!el || !el.pathData) return;
        const p = document.createElementNS(SVG_NS, 'path');
        p.setAttribute('d', el.pathData);
        p.setAttribute('class', 'svg-prep-highlight-path');
        layer.appendChild(p);
      });
      refs.objects.querySelectorAll('.svg-prep-object').forEach((r) => {
        r.classList.toggle(
          'svg-prep-object--pointed',
          index !== null && parseInt(r.dataset.index, 10) === index
        );
      });
    }

    paintPointed = paint;

    function onMove(e) {
      if (paneDrag) return;
      paint(indexOf(e));
    }

    function onLeave() {
      paint(null);
    }

    function onClick(e) {
      if (swallowClick) {
        swallowClick = false;
        return;
      }
      if (hosted && pictureTool === 'hand') return;
      const index = indexOf(e);
      if (index === null) {
        // Empty picture: the same thing a click on empty space does in every
        // list of things people already use.
        if (selected.size > 0) {
          selectionAnchor = null;
          setSelection(new Set());
        }
        return;
      }
      chooseRow(index, {
        toggle: e.ctrlKey || e.metaKey,
        range: e.shiftKey,
      });
      revealChosen(index, !(e.ctrlKey || e.metaKey || e.shiftKey));
    }

    const panes = [refs.sourcePane, refs.resultPane];
    panes.forEach((pane) => {
      pane.addEventListener('pointermove', onMove);
      pane.addEventListener('pointerleave', onLeave);
      pane.addEventListener('click', onClick);
    });

    return () => {
      panes.forEach((pane) => {
        pane.removeEventListener('pointermove', onMove);
        pane.removeEventListener('pointerleave', onLeave);
        pane.removeEventListener('click', onClick);
      });
    };
  }

  /**
   * A row chosen on the picture is found in the list: in its middle, and in
   * the editor with the list open, whatever state the list was in.
   *
   * @param {number} index
   * @param {boolean} plain - One shape chosen, so the keyboard goes to its row
   */
  function revealChosen(index, plain) {
    const row = refs.objects.querySelector(
      `.svg-prep-object[data-index="${index}"]`
    );
    if (!row) return;
    if (typeof hostHooks.onPictureChoose === 'function') {
      hostHooks.onPictureChoose(row, plain);
      return;
    }
    let scroller = row.parentElement;
    while (scroller && scroller.scrollHeight <= scroller.clientHeight) {
      scroller = scroller.parentElement;
    }
    centerInScroller(row, scroller);
  }

  /** The middle of a shape, from its path's own coordinates. */
  function interiorOf(el) {
    const numbers = (el?.pathData || '').match(/-?\d*\.?\d+(?:e-?\d+)?/gi);
    if (!numbers || numbers.length < 2) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let i = 0; i + 1 < numbers.length; i += 2) {
      const x = Number(numbers[i]);
      const y = Number(numbers[i + 1]);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
  }

  /** @returns {boolean} Whether there is such a row */
  function walkTo(index) {
    if (!liveElements[index]) return false;
    walkIndex = index;
    paintPointed(index);
    const row = rowAt(index);
    // Tab goes on from the picture to this shape's row.
    rowStops.goTo(row);
    const more = tellHost('walk', [index]);
    hostHooks.onPictureWalk?.(row, more);
    return true;
  }

  /**
   * Marks where a braille dot display is, in the list and on the picture, until
   * it is somewhere else.
   *
   * @param {number|null} index - Its row, or null for none
   */
  function markPlace(index) {
    // The rows can have been built anew since.
    refs.objects.querySelectorAll('.svg-prep-object').forEach((row) => {
      const isThere = index !== null && Number(row.dataset.index) === index;
      row.classList.toggle('svg-prep-object--place', isThere);
    });
    if (index === place) return;
    place = index;
    paintPointed(null);
  }

  function walkPicture(direction) {
    const regions = liveElements
      .map((el, i) => ({ key: i, interior: interiorOf(el) }))
      .filter((r) => r.interior);
    const next = nearestInDirection(regions, walkIndex, direction);
    if (next === null) hostHooks.onPictureWalk?.(null);
    else walkTo(next);
  }

  /**
   * The two walks of a host: to the nearest shape one way, and a row down the
   * list, or up it when `by` is negative. They pass over what the host is not
   * handed, and begin at the first row when there is none to walk from.
   *
   * @param {'left'|'right'|'up'|'down'} direction
   * @param {number|null} [from] - The row to walk from
   * @returns {boolean} Whether there is a shape to walk to
   */
  function walkToward(direction, from = walkIndex) {
    const regions = [];
    liveElements.forEach((el, key) => {
      const box =
        isPictured(key) && boundsOf(polygonFromPathData(el.pathData).points);
      if (!box) return;
      const x = (box.minX + box.maxX) / 2;
      regions.push({ key, interior: { x, y: (box.minY + box.maxY) / 2 } });
    });
    const next = nearestInDirection(regions, from, direction);
    return next !== null && walkTo(next);
  }

  function walkBy(by, from = walkIndex) {
    const rows = liveElements.map((_, i) => i).filter(isPictured);
    let next = rows[0];
    if (liveElements[from]) {
      next =
        by > 0
          ? rows.find((i) => i > from)
          : rows.filter((i) => i < from).pop();
    }
    return next !== undefined && walkTo(next);
  }

  /** The hosted picture's movement, for the editor's one set of buttons. */
  const pictureView = {
    fit: () => paneViews.get(refs.resultPane)?.fit(),
    keepWhole: () => paneViews.get(refs.resultPane)?.keepWhole(),
    zoomIn: () => paneViews.get(refs.resultPane)?.zoomIn(),
    zoomOut: () => paneViews.get(refs.resultPane)?.zoomOut(),
    panLeft: () => paneViews.get(refs.resultPane)?.panLeft(),
    panUp: () => paneViews.get(refs.resultPane)?.panUp(),
    panDown: () => paneViews.get(refs.resultPane)?.panDown(),
    panRight: () => paneViews.get(refs.resultPane)?.panRight(),
    setView: (view) => paneViews.get(refs.resultPane)?.setView(view),
    setTool(name) {
      pictureTool = name === 'hand' ? 'hand' : 'select';
      refs.sourcePane.dataset.tool = pictureTool;
      refs.resultPane.dataset.tool = pictureTool;
    },
    getTool: () => pictureTool,
  };

  /** Where the pointer is this instant, in every picture on screen. */
  function hoverLayersIn(scope) {
    return scope.querySelectorAll('.svg-prep-overlay-hover');
  }

  /** What a person has chosen, in every picture on screen. */
  function selectionLayersIn(scope) {
    return scope.querySelectorAll('.svg-prep-overlay-selection');
  }

  function setupObjectHighlighting() {
    // Highlight paths are drawn into an overlay <g> keyed by the
    // descriptor's own pathData (viewBox coordinates, transforms baked),
    // so indexes always match the object list — including subpaths of
    // compound paths — and rendering works in every browser.
    /**
     * Every picture on screen, not one named pane.
     *
     * The source pane alone is not enough: with one picture by default the
     * source is behind Compare and 0 by 0, and a highlight drawn there would
     * be invisible, so the list could no longer point at the drawing and
     * nothing would say so.
     *
     * Every overlay, so Compare lights the shape up in both pictures at once -
     * the same rule renderRoleLayer already follows for the tints.
     */
    const hoverLayers = () => hoverLayersIn(root);

    function highlight(e) {
      const item = e.target.closest('.svg-prep-object');
      if (!item || !currentAnalysis) return;
      const idx = parseInt(item.dataset.index, 10);
      const el = liveElements[idx];
      hoverLayers().forEach((layer) => {
        clearSvgGroup(layer);
        if (!el || !el.pathData) return;
        const p = document.createElementNS(SVG_NS, 'path');
        p.setAttribute('d', el.pathData);
        p.setAttribute('class', 'svg-prep-highlight-path');
        layer.appendChild(p);
      });
    }

    function unhighlight(e) {
      const item = e.target.closest('.svg-prep-object');
      if (!item) return;
      if (place === null) hoverLayers().forEach(clearSvgGroup);
      else paintPointed(null);
    }

    // Never for what the mouse passes over, and once for a row: Tab from a row
    // to its own controls stays in it.
    function tellFocus(e) {
      const item = e.target.closest('.svg-prep-object');
      if (!item || item.contains(e.relatedTarget)) return;
      tellHost('focus', [parseInt(item.dataset.index, 10)]);
    }

    refs.objects.addEventListener('mouseover', highlight);
    refs.objects.addEventListener('mouseout', unhighlight);
    refs.objects.addEventListener('focusin', highlight);
    refs.objects.addEventListener('focusout', unhighlight);
    refs.objects.addEventListener('focusin', tellFocus);

    return () => {
      refs.objects.removeEventListener('mouseover', highlight);
      refs.objects.removeEventListener('mouseout', unhighlight);
      refs.objects.removeEventListener('focusin', highlight);
      refs.objects.removeEventListener('focusout', unhighlight);
      refs.objects.removeEventListener('focusin', tellFocus);
    };
  }

  function clearPanes() {
    const srcSvg = refs.sourcePane.querySelector('svg');
    if (srcSvg) srcSvg.remove();
    const resSvg = refs.resultPane.querySelector('svg');
    if (resSvg) resSvg.remove();
    clearResultError();
  }

  // ── Event handlers ─────────────────────────────────────────────────────

  /**
   * Escape, innermost thing first.
   *
   * A row's menu is the smallest thing open, so it is the first thing Escape
   * shuts - anything else and one press with a menu open would close the whole
   * editor, which is a long way further than anybody meant to go.
   *
   * This has to live here rather than on the list. The focus trap listens on
   * the document in the capture phase, so it reaches Escape before any
   * bubbling listener inside the editor could, and the menu would stay open
   * while the editor closed under it. One Escape policy, one place.
   *
   * @returns {boolean} whether the press was spent
   */
  function closeOpenMenu() {
    const open = refs.objects.querySelector(
      '.svg-prep-more-btn[aria-expanded="true"]'
    );
    if (!open) return false;
    setMoreOpen(open, false);
    open.focus();
    return true;
  }

  /** A key pressed inside a control belongs to the control. */
  function isTypingTarget(target) {
    if (!target || !target.tagName) return false;
    const tag = target.tagName.toLowerCase();
    if (tag === 'input') {
      const type = (target.type || 'text').toLowerCase();
      // A radio or a checkbox is not a place anybody types, and the shapes
      // list is made of radios: Delete pressed on one is Delete pressed on
      // the row it belongs to.
      return type !== 'radio' && type !== 'checkbox' && type !== 'button';
    }
    return tag === 'textarea' || tag === 'select' || target.isContentEditable;
  }

  /**
   * Delete and Ctrl+A, in the relief purpose.
   *
   * Unbound, Delete does nothing at all and Ctrl+A selects the whole page's
   * text - the whole app turns blue - because the browser's own select-all
   * takes the press.
   *
   * Both are handled here and stopped here. The app has its own Ctrl+Z and
   * its own ideas about Delete, and an editor that lets its shortcuts through
   * to the page sets them off.
   */
  function handleShortcutKey(e) {
    if (e.altKey || isTypingTarget(e.target)) return false;
    const mod = e.ctrlKey || e.metaKey;

    if (mod && !e.shiftKey && e.key.toLowerCase() === 'a') {
      if (liveElements.length === 0) return false;
      selectAllRows();
      return true;
    }
    if (mod) return false;

    if (e.key === 'Delete' || e.key === 'Backspace') {
      // The selection if there is one; otherwise the row a person is standing
      // on, which is what Delete means everywhere else in a list.
      let rows = [...selected];
      if (rows.length === 0) {
        const focused = e.target.closest?.('.svg-prep-object');
        const idx = focused ? parseInt(focused.dataset.index, 10) : NaN;
        if (Number.isInteger(idx)) rows = [idx];
      }
      if (rows.length === 0) {
        const sentence = 'Choose a shape first.';
        liveRegion.textContent = sentence;
        return true;
      }
      // A host whose shapes carry something other than a role turns its own
      // shapes off.
      if (typeof hostHooks.onDeleteKey === 'function') {
        hostHooks.onDeleteKey(rows);
        return true;
      }
      setRole(rows, 'ignore');
      return true;
    }
    return false;
  }

  /**
   * The shortcut keys, wherever the press lands.
   *
   * This is attached to the list as well as to the root: the surface moves
   * the shapes list out of the workspace and into its own panel
   * (`shapesBlock.append(refs.layerSummary, refs.bulkBar, refs.objects)`), so
   * a press on a row does not bubble through the workspace root at all.
   * Listeners belong on the elements that travel.
   */
  function handleShortcutKeydown(e) {
    if (e.key === 'Escape') return;
    if (!handleShortcutKey(e)) return;
    e.preventDefault();
    e.stopPropagation();
  }

  function handleKeydown(e) {
    if (e.key !== 'Escape' && handleShortcutKey(e)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (e.key === 'Escape') {
      // Somebody upstream has already spent this press. The surface's focus
      // trap listens on the document in the capture phase and calls
      // preventDefault before its own handler runs, and it does not stop the
      // event - so without this, one Escape would shut the row's menu on the
      // way down and then close the whole editor on the way up.
      if (e.defaultPrevented) return;
      e.preventDefault();
      if (closeOpenMenu()) return;
      if (isFullscreen) {
        closeFullscreen();
      } else {
        close();
      }
    }
  }

  // ── The selection ──────────────────────────────────────────────────────
  //
  // Click selects, Shift and Ctrl extend. The row is the target and nothing
  // is added to it - which is not only tidy, it is the only thing that fits:
  // at the drawer's 280 px floor the row has no spare width at all, so a
  // checkbox per row (about 30 px once it clears the 44 px floor) would cost
  // the row its one line.
  //
  // What it does not do is claim `aria-selected`. That attribute belongs to
  // options and grid rows; these are list items, and they hold radios and a
  // button, which an option may not. Rather than change what the whole list
  // reads as, the state is said out loud when it changes and counted where
  // the actions are.

  /** Indices currently selected. */
  let selected = new Set();
  /** Where a Shift range starts: the last row chosen on its own. */
  let selectionAnchor = null;
  /** A plain press on a row adds or removes it, as Ctrl does. */
  let rowsToggle = false;

  function selectionSentence() {
    if (selected.size === 0) return 'Nothing selected.';
    if (selected.size === 1) return `${rowName([...selected][0])} selected.`;
    return `${selected.size} of ${liveElements.length} shapes selected.`;
  }

  /**
   * The selection, drawn on the picture as well as on the rows: a person
   * choosing shapes to turn off has to see which shapes they have chosen in
   * the one place where shapes look like anything.
   *
   * An outline, not a fill: the role tints already fill, and two fills over
   * one shape is a color nobody chose. `non-scaling-stroke` keeps the outline
   * one width at every zoom.
   */
  function paintSelectionLayers() {
    selectionLayersIn(root).forEach((layer) => {
      clearSvgGroup(layer);
      if (selected.size === 0) return;
      for (const index of selected) {
        const el = liveElements[index];
        if (!el || !el.pathData) continue;
        // A light halo under the outline, so the mark shows on a shape painted
        // in the ink color as well as on the paper: an outline in the ink color
        // over shapes in the ink color marks nothing a person can see.
        const halo = document.createElementNS(SVG_NS, 'path');
        halo.setAttribute('d', el.pathData);
        halo.setAttribute('class', 'svg-prep-selected-halo');
        layer.appendChild(halo);
        const p = document.createElementNS(SVG_NS, 'path');
        p.setAttribute('d', el.pathData);
        p.setAttribute('class', 'svg-prep-selected-path');
        layer.appendChild(p);
      }
    });
  }

  /** Paint the rows, the picture, the count and the button from `selected`. */
  function renderSelection() {
    refs.objects.querySelectorAll('.svg-prep-object').forEach((row) => {
      const on = selected.has(parseInt(row.dataset.index, 10));
      row.classList.toggle('svg-prep-object--selected', on);
    });
    paintSelectionLayers();
    refs.deleteSelectedBtn.hidden = selected.size === 0;
    // "Remove from list" and not "Delete", because the Delete key means
    // something else on this list - it sets the chosen shapes to Off, which
    // keeps them in the drawing. This button takes rows out of the list and is
    // the one that cannot be undone by a radio.
    refs.deleteSelectedBtn.textContent =
      selected.size > 0
        ? `Remove from list (${selected.size})`
        : 'Remove from list';
  }

  /** Every row the list shows, in one press (Ctrl+A). */
  function selectAllRows() {
    const all = new Set(
      [...refs.objects.querySelectorAll('.svg-prep-object')]
        .filter((row) => !row.hidden)
        .map((row) => parseInt(row.dataset.index, 10))
    );
    selectionAnchor = all.size > 0 ? Math.min(...all) : null;
    setSelection(all, {
      sentence: all.size > 1 ? `All ${all.size} shapes selected.` : null,
    });
  }

  /**
   * Change the selection and say what it is now, unless the hosting editor
   * answers that it counts the shapes in its own words.
   *
   * @param {Set<number>} next
   * @param {object} [options]
   * @param {boolean} [options.announce] - Say it
   * @param {string|null} [options.sentence] - What to say, or the count
   * @param {number|null} [options.row] - The one row added or removed
   */
  function setSelection(
    next,
    { announce: say = true, sentence = null, row = null } = {}
  ) {
    selected = next;
    renderSelection();
    const told =
      hostHooks.onSelectionChange?.([...selected], { say, row }) === true;
    const words = say && !told ? sentence || selectionSentence() : '';
    tellHost('select', [...selected], words);
    if (words) liveRegion.textContent = words;
  }

  function clearSelection() {
    if (selected.size === 0) return;
    selectionAnchor = null;
    setSelection(new Set(), { announce: false });
  }

  /**
   * One press on a row.
   *
   * Plain: this row alone. Ctrl or Cmd: add or remove this row. Shift: every
   * row from the last single choice to this one, which is what every list
   * people already use does.
   */
  function chooseRow(
    index,
    { toggle = false, range = false, announce: say = true } = {}
  ) {
    if (!Number.isInteger(index) || index < 0) return;
    const next = new Set(selected);
    const ranged = range && selectionAnchor !== null;
    if (ranged) {
      const from = Math.min(selectionAnchor, index);
      const to = Math.max(selectionAnchor, index);
      for (let i = from; i <= to; i++) next.add(i);
    } else if (toggle) {
      if (next.has(index)) next.delete(index);
      else next.add(index);
      selectionAnchor = index;
    } else {
      next.clear();
      next.add(index);
      selectionAnchor = index;
    }
    rowStops.goTo(rowAt(index));
    setSelection(next, {
      announce: say,
      row: toggle && !ranged ? index : null,
    });
  }

  /**
   * A press on the row, but not on anything the row holds.
   *
   * The radios, the menu and everything inside it are controls with their own
   * jobs; a click on one of those is not a click on the row.
   */
  function handleRowClick(e) {
    const row = e.target.closest('.svg-prep-object');
    if (!row || !refs.objects.contains(row)) return;
    if (
      e.target.closest(
        'input, button, select, label, .svg-prep-more-panel, .svg-prep-role-group'
      )
    ) {
      return;
    }
    chooseRow(parseInt(row.dataset.index, 10), {
      toggle: rowsToggle || e.ctrlKey || e.metaKey,
      range: e.shiftKey,
    });
  }

  /**
   * A Shift-click chooses a range of rows. The browser's own Shift-click
   * extends a text selection from wherever the caret was, painting the rows'
   * own text blue. The default is stopped for that one modifier, and the row
   * still takes focus, which is the part of the default worth keeping.
   */
  function handleRowMousedown(e) {
    if (!e.shiftKey) return;
    const row = e.target.closest('.svg-prep-object');
    if (!row || !refs.objects.contains(row)) return;
    if (
      e.target.closest(
        'input, button, select, label, .svg-prep-more-panel, .svg-prep-role-group'
      )
    ) {
      return;
    }
    e.preventDefault();
    row.focus({ preventScroll: true });
  }

  /** The same three choices from the keyboard, on the focused row. */
  function handleRowKeydown(e) {
    if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
    const row = e.target.closest('.svg-prep-object');
    // Only when the ROW itself has focus: inside a control, Space and Enter
    // belong to the control.
    if (!row || e.target !== row) return;
    e.preventDefault();
    chooseRow(parseInt(row.dataset.index, 10), {
      toggle: rowsToggle || e.ctrlKey || e.metaKey,
      range: e.shiftKey,
    });
  }

  /** Which role table this drawing is using. */
  function currentRoleOptions() {
    return currentAnalysis?.isCompoundPathOnly
      ? COMPOUND_ROLE_OPTIONS
      : ROLE_OPTIONS;
  }

  /**
   * Set a role on one shape or on fifty, with one repaint, one preview
   * request and one sentence.
   *
   * The Delete key acts on a selection, and a selection is often several
   * shapes: two lines of small text on a logo are dozens. Doing
   * this per row would ask for the combine dozens of times and say dozens of
   * sentences, and a screen reader would still be reading the first when the
   * last arrived.
   *
   * @param {Iterable<number>} indices - Rows, in the LIVE numbering
   * @param {string} role - foreground, hole or ignore
   * @param {object} [options]
   * @param {boolean} [options.announce] - Say what happened. False for a
   *   radio, which announces itself as the control a person just operated.
   * @param {boolean} [options.tell] - Tell the host. False inside a change that
   *   tells it by itself.
   * @returns {number} How many rows changed
   */
  function applyRole(
    indices,
    role,
    { announce: say = false, tell = true } = {}
  ) {
    const options = currentRoleOptions();
    if (!options.some((o) => o.value === role)) return 0;
    const rows = [...new Set(indices)].filter(
      (i) => Number.isInteger(i) && i >= 0 && i < liveElements.length
    );
    if (rows.length === 0) return 0;

    for (const idx of rows) {
      roles[idx] = role;
      const item = refs.objects.querySelector(
        `.svg-prep-object[data-index="${idx}"]`
      );
      if (!item) continue;
      syncRow(item, idx);

      const offsetInput = item.querySelector('.svg-prep-offset-input');
      if (offsetInput) {
        if (role === 'ignore') {
          offsetInput.disabled = true;
          offsetInput.value = '0';
          offsets[idx] = 0;
        } else {
          offsetInput.disabled = false;
        }
      }
    }

    if (layersEnabled) updateLayerSummary();
    renderRoleLayer();
    requestResultPreview();
    // With the model's Offset on, only a row that prints as ink is grown by
    // it, so a new role can make a row thin or not.
    if ((modelOffset()?.mm || 0) > 0) {
      refreshThinMarks();
      updateThinNotice();
    }

    let sentence = '';
    if (say) {
      sentence = rowsNow(rows);
    }
    sayChange(sentence, tell && tellHost('role', rows, sentence));
    return rows.length;
  }

  /**
   * What a change says, with what the host adds: one text, written once. The
   * preview then has nothing to add, so after a new role the count is in it,
   * also when a radio or a menu has said the role itself.
   */
  function sayChange(sentence, more, { isRole = true } = {}) {
    const count = more && !sentence && isRole && onCountSentence();
    const words = [sentence, more, count].filter(Boolean).join(' ');
    if (words) liveRegion.textContent = words;
  }

  /** Give rows a role, as one step that Undo takes back. */
  function setRole(rows, role, { announce: say = true } = {}) {
    const word = roleWord(role, currentRoleOptions());
    step(rowsNamed(rows, `set to ${word}`), () =>
      applyRole(rows, role, { announce: say })
    );
  }

  function handleRoleChange(e) {
    if (e.target.type !== 'radio') return;
    const match = e.target.name.match(/^svg-prep-role-(\d+)$/);
    if (!match) return;
    const idx = parseInt(match[1], 10);
    // A role pressed on a row that is part of the selection is pressed for
    // the whole selection: the row's own switch is the action that reaches
    // them all, and the announcement counts the rows it changed. A row outside
    // the selection is just itself, and the radio says its own name and state.
    const many = selected.size > 1 && selected.has(idx);
    const rows = many ? [...selected] : [idx];
    setRole(rows, e.target.value, { announce: many });
  }

  /**
   * No containment check here: every shape on layer N or deeper is written
   * into layer N's file and the model extrudes each raised pass from below
   * every floor, so a layer 3 shape carries its own column wherever it sits,
   * and a warning that it would print with nothing under it would be false.
   */
  function updateLayerSummary() {
    if (!refs.layerSummary) return;
    if (!layersEnabled || layerCount === 0) {
      refs.layerSummary.hidden = true;
      return;
    }
    refs.layerSummary.hidden = false;
    // The sentence says what the column holds, not only what the drawing
    // could carry: until somebody builds a stack every shape is on layer 1,
    // and the way to build one is worth saying once. Three layers, always;
    // the sentence says
    // what they are for.
    const limitText = `${layerCount} layers, each with its own height on the charm.`;
    const startText = layersTouched
      ? ''
      : " Every shape starts on layer 1. Choose a higher layer in a shape's menu to build a stack.";
    // Once a stack exists, the thing worth knowing is WHEN it shows.
    // The charm behind the editor is the last APPLIED design, so a person who
    // has just built a stack and is looking at an unchanged charm is owed the
    // reason rather than left to conclude the layers did nothing.
    const builtText =
      layersTouched && layerCount > 1
        ? ' Layers show on the charm after you press Apply.'
        : '';
    refs.layerSummary.textContent = limitText + startText + builtText;
  }

  /**
   * A layered row's menu: a layer puts the shape on, at that layer; Cut out
   * and Off are the roles they always were. Chosen on a row of the
   * selection, it is chosen for the whole selection, as a role is.
   */
  function handleChoiceChange(e) {
    const target = e.target;
    if (!target || !target.classList.contains('svg-prep-choice-select')) return;
    const match = target.name.match(/^svg-prep-choice-(\d+)$/);
    if (!match) return;
    const idx = parseInt(match[1], 10);
    const rows = selected.size > 1 && selected.has(idx) ? [...selected] : [idx];
    const layer = target.value.match(/^layer-(\d+)$/);
    const role = layer ? 'foreground' : target.value;
    // A new layer on a shape already on is paint only; the combine runs
    // for the rows whose role changed.
    const changing = rows.filter((i) => roles[i] !== role);
    step(rowsNamed(rows, `set to ${rowWord(idx)}`), () => {
      if (layer) {
        const n = parseInt(layer[1], 10);
        for (const i of rows) layers[i] = n;
        if (n > 1) layersTouched = true;
        updateLayerSummary();
        refreshLayerPaint();
      }
      if (changing.length) applyRole(changing, role, { tell: false });
      for (const i of rows) {
        const item = refs.objects.querySelector(
          `.svg-prep-object[data-index="${i}"]`
        );
        if (item) syncRow(item, i);
      }
    });
    const sentence = rows.length > 1 ? rowsNow(rows) : '';
    sayChange(sentence, tellHost('layer', rows, sentence), {
      isRole: changing.length > 0,
    });
  }

  /** How things are now: "Shape 4, Off. 5 shapes are On." */
  function rowsNow(rows) {
    const count = onCountSentence();
    const n = rows.length;
    if (n === 1) return `${rowName(rows[0])}, ${rowWord(rows[0])}. ${count}`;
    const words = [...new Set(rows.map((i) => rowWord(i)))];
    if (words.length > 1) return `${n} shapes changed. ${count}`;
    // Every shape that is On was in the change: the count alone says it.
    const all = `${n} shapes are ${words[0]}.`;
    return all === count ? count : `${n} shapes, ${words[0]}. ${count}`;
  }

  /** A row of the list, by its number. */
  function rowAt(idx) {
    return refs.objects.querySelector(`.svg-prep-object[data-index="${idx}"]`);
  }

  // The way in is a shape that is On: the first row of a drawing is often the
  // page behind it, which is Off.
  const rowStops = createOneStopList(refs.objects, {
    rowSelector: '.svg-prep-object',
    firstRow: () => rowAt(roles.indexOf('foreground')),
  });

  /** What a row's control says it is: its menu's words, or its role's. */
  function rowWord(idx, item = rowAt(idx)) {
    const choice = item?.querySelector('.svg-prep-choice-select');
    return choice
      ? choice.selectedOptions[0]?.textContent || ''
      : roleWord(roles[idx], currentRoleOptions());
  }

  /**
   * How large a shape is and where, for one without a name of its own: "Shape
   * 4" and "Shape 5" alone do not say which part of the drawing is which. What
   * the editor itself left Off, as the page behind a drawing, does not count
   * for the size of the drawing. What a person turns Off does, so that no other
   * shape changes its words.
   */
  function rowPlace(idx) {
    const el = liveElements[idx];
    if (ownName(el)) return '';
    if (drawingBox.elements !== liveElements) {
      const kept = liveElements.filter((one) => one.autoRole !== 'ignore');
      const all = (kept.length ? kept : liveElements).map(boxOf);
      const corners = all.flatMap((box) =>
        box
          ? [
              { x: box.minX, y: box.minY },
              { x: box.maxX, y: box.maxY },
            ]
          : []
      );
      drawingBox = { elements: liveElements, box: boundsOf(corners) };
    }
    return sizeAndPlace(boxOf(el), drawingBox.box);
  }

  /**
   * Put a row's control and its name for assistive tech in step with its
   * role and layer. Every place that sets a role comes through here, so the
   * menu, the radios and what a screen reader hears never disagree.
   */
  function syncRow(item, idx) {
    const role = roles[idx];
    const choice = item.querySelector('.svg-prep-choice-select');
    if (choice) choice.value = choiceValue(role, layers[idx]);
    item.querySelectorAll('input[type="radio"]').forEach((r) => {
      r.checked = r.value === role;
    });
    const what = `${rowName(idx, item)}, ${rowWord(idx, item)}`;
    item.setAttribute(
      'aria-label',
      [what, rowPlace(idx)].filter(Boolean).join('. ')
    );
  }

  /** The layers and where each one's surface stands, as the host says. */
  function layerInfoNow() {
    if (!layersEnabled || layerCount === 0) return null;
    const heights = currentCallbacks?.layerHeights?.() || null;
    return { limit: layerCount, heights };
  }

  function handleRolesToggle() {
    rolesVisible = !rolesVisible;
    refs.rolesToggleBtn.setAttribute('aria-pressed', String(rolesVisible));
    refs.legendRow.hidden = !rolesVisible;
    renderRoleLayer();
    liveRegion.textContent = rolesVisible
      ? 'Role colors shown'
      : 'Role colors hidden';
  }

  /**
   * One picture by default. The edited drawing is the editor;
   * pressing Compare puts the original beside it, un-pressing takes it away.
   */
  function setCompare(on, { silent = false } = {}) {
    compareOpen = on === true;
    refs.compareBtn.setAttribute('aria-pressed', String(compareOpen));
    refs.sourcePaneWrap.hidden = !compareOpen;
    refs.previews.classList.toggle('svg-prep-previews--single', !compareOpen);
    if (silent) return;
    announce(
      compareOpen
        ? 'Comparing with the original drawing.'
        : 'Showing your edited drawing.'
    );
  }

  function handleCompareToggle() {
    setCompare(!compareOpen);
  }

  function handleOffsetChange(e) {
    const match =
      e.target.name && e.target.name.match(/^svg-prep-offset-(\d+)$/);
    if (!match) return;
    const idx = parseInt(match[1], 10);
    const mm = parseFloat(e.target.value) || 0;
    if (offsetStep?.idx === idx) {
      offsets[idx] = mm;
      offsetStep.made.after = choicesNow();
    } else {
      const made = step(`offset of ${rowName(idx)}`, () => {
        offsets[idx] = mm;
      });
      if (made) offsetStep = { idx, made };
    }

    clearTimeout(offsetDebounceTimer);
    offsetDebounceTimer = setTimeout(() => {
      requestResultPreview();
      if (currentResult) {
        const item = refs.objects.querySelector(
          `.svg-prep-object[data-index="${idx}"]`
        );
        const nameSpan = item?.querySelector('.svg-prep-object-name');
        const nameText = nameSpan ? nameSpan.textContent : `Element ${idx + 1}`;
        liveRegion.textContent = `Offset for ${nameText} updated to ${offsets[idx]} mm`;
      }
    }, 300);
  }

  /** Leaving the box ends the step its keys were part of. */
  function handleOffsetDone() {
    offsetStep = null;
  }

  /**
   * The whole-drawing advisory at the width as it stands: the trace's
   * line widths against the box beside it, saying which width it used.
   */
  function updateThinLineSentence() {
    const thin = thinLineSentence(
      currentCallbacks.lineWidthPx,
      parseFloat(currentSvgMeta?.width) || 0,
      currentDesignWidthMm(),
      currentCallbacks.designWidthKnown !== false
    );
    refs.thinLines.textContent = thin;
    refs.thinLines.hidden = thin === '';
    updateDesignWidthHelp();
  }

  /**
   * What the Design width box holds and why: the charm's own width on the
   * charm host, the editor's default on a host that has no charm to measure
   * (the door).
   */
  function updateDesignWidthHelp() {
    refs.designWidthHelp.textContent =
      currentCallbacks.designWidthKnown === false
        ? "The editor's default width. Type the width your design prints at."
        : currentCallbacks.purpose === 'map'
          ? 'The map sets this from its size. Type a width only to see what would change.'
          : 'The charm sets this from its size. Type a width only to see what would change.';
  }

  /**
   * The width the host has learned since the editor opened (the charm
   * re-renders and its fit box arrives after the drawing was chosen). Sets
   * the box and everything that reads it.
   * @param {number} mm
   */
  function setDesignWidthMm(mm) {
    if (!Number.isFinite(mm) || mm <= 0) return;
    const next = String(+mm.toFixed(2));
    if (refs.designWidthInput.value === next) return;
    refs.designWidthInput.value = next;
    if (!isOpen) return;
    currentCallbacks = { ...currentCallbacks, designWidthKnown: true };
    handleDesignWidthChange();
  }

  function handleDesignWidthChange() {
    // The print floor is a width away; the marks, the notice and the
    // advisory follow the box at once (65 ms on the logo), the combine after
    // the settle.
    measureThickness();
    updateThinLineSentence();
    clearTimeout(offsetDebounceTimer);
    // Through requestResultPreview, not straight at the combine: like every
    // other change in this editor, the width waits for the settle rather than
    // starting a flatten on every keystroke.
    offsetDebounceTimer = setTimeout(requestResultPreview, 300);
  }

  /** Stop a combine in flight. The person gets the page and the button back. */
  function cancelRender() {
    if (!flattenRunner || !flattenRunner.isRunning()) return;
    // The announcement is made HERE, by the action the person took, and
    // updateResultPreview says nothing more about it (one action, one
    // announcement).
    flattenRunner.cancel();
    announce('Combining canceled');
  }

  // ── Undo and Redo ──────────────────────────────────────────────────────
  //
  // A step is what a person had chosen before a change and after it. Putting
  // the choices back whole, rather than reversing each kind of change, is what
  // lets one press undo a role on fifty shapes, a Reset or a removal alike.

  const history = createCommandStack({
    onChange: () => hostHooks.onHistoryChange?.(),
  });
  // Typing in one Offset box is one step, however many keys it took.
  let offsetStep = null;

  function choicesNow() {
    return {
      elements: liveElements,
      originalIndex,
      roles: [...roles],
      offsets: [...offsets],
      layers: [...layers],
      layersTouched,
      lastDeletion,
      lastIgnore,
      lastThicken,
      modelOffsetMm: modelOffset()?.mm ?? null,
    };
  }

  const isSameList = (a, b) =>
    a.length === b.length && a.every((value, i) => value === b[i]);

  const isSameChoice = (a, b) =>
    a.originalIndex === b.originalIndex &&
    a.modelOffsetMm === b.modelOffsetMm &&
    isSameList(a.roles, b.roles) &&
    isSameList(a.offsets, b.offsets) &&
    isSameList(a.layers, b.layers);

  /**
   * Make a change a person can take back.
   *
   * @param {string} label - What it did, in the words Undo and Redo say
   * @param {Function} change
   * @returns {{before: object, after: object}|null} null when it changed nothing
   */
  function step(label, change) {
    offsetStep = null;
    const before = choicesNow();
    change();
    const made = { before, after: choicesNow() };
    if (isSameChoice(before, made.after)) return null;
    let isDone = true;
    history.run({
      label,
      do: () => {
        if (!isDone) putBack(made.after, made.before);
        isDone = true;
      },
      undo: () => {
        putBack(made.before, made.after);
        isDone = false;
      },
      isNothing: () => isSameChoice(made.before, made.after),
    });
    return made;
  }

  /** The person's choices as they stood, on the rows, the picture and the result. */
  function putBack(choices, from) {
    const rowsChange = choices.originalIndex !== originalIndex;
    liveElements = choices.elements;
    originalIndex = choices.originalIndex;
    roles = [...choices.roles];
    offsets = [...choices.offsets];
    layers = [...choices.layers];
    ({ layersTouched, lastDeletion, lastIgnore, lastThicken } = choices);
    if (choices.modelOffsetMm !== from.modelOffsetMm) {
      modelOffset()?.set(choices.modelOffsetMm);
    }
    if (rowsChange) {
      const row = document.activeElement?.closest?.('.svg-prep-object');
      rebuildRows();
      // The rows are new, so the keyboard goes to the one in the same place.
      if (row) {
        const place = Math.min(Number(row.dataset.index), roles.length - 1);
        refs.objects
          .querySelector(`.svg-prep-object[data-index="${place}"]`)
          ?.focus();
      }
    } else {
      syncRows();
    }
    updateDeleteUi();
    if (lastIgnore) refs.undoIgnoreBtn.disabled = false;
    else disableKeepingFocus(refs.undoIgnoreBtn, refs.ignoreThinBtn);
  }

  /** Every row's controls, the picture and the result, from the choices. */
  function syncRows() {
    refs.objects.querySelectorAll('.svg-prep-object').forEach((item, i) => {
      syncRow(item, i);
      const offsetInput = item.querySelector('.svg-prep-offset-input');
      if (offsetInput) {
        offsetInput.value = String(offsets[i]);
        offsetInput.disabled = roles[i] === 'ignore';
      }
    });
    if (layersEnabled && layerCount > 0) {
      updateLayerSummary();
      refreshLayerPaint();
    }
    renderRoleLayer();
    refreshThinMarks();
    updateThinNotice({ quiet: true });
    requestResultPreview();
  }

  /**
   * One step back or forward, past any that ended where it began.
   * @returns {{label: string, now: string}|null} What the step was called,
   *   and how things are after it
   */
  function moveInHistory(direction) {
    offsetStep = null;
    const before = choicesNow();
    let cmd = history[direction]();
    while (cmd?.isNothing()) cmd = history[direction]();
    if (!cmd) return cmd;
    // The host says this sentence, and it says the count.
    previewTold = true;
    return { label: cmd.label, now: changedSince(before) };
  }

  /**
   * How things are where they differ from these choices. Undo says this and
   * not the name of the change: "Undone: Shape 4 set to Off" is heard as
   * Off, when the shape is On again.
   */
  function changedSince(before) {
    if (before.originalIndex !== originalIndex) {
      const n = liveElements.length;
      return `${n} ${n === 1 ? 'shape' : 'shapes'} in the list. ${onCountSentence()}`;
    }
    const rowsWhere = (differs) => roles.map((_, i) => i).filter(differs);
    const set = rowsWhere(
      (i) => roles[i] !== before.roles[i] || layers[i] !== before.layers[i]
    );
    if (set.length > 0) return rowsNow(set);
    const moved = rowsWhere((i) => offsets[i] !== before.offsets[i]);
    if (moved.length === 1) {
      return `${rowName(moved[0])}, offset ${offsetWords(offsets[moved[0]])}.`;
    }
    return moved.length > 1
      ? `${moved.length} offsets changed.`
      : `Offset is ${offsetWords(modelOffset()?.mm ?? 0)}.`;
  }

  /** What a change to these rows is called: the one by name, several by count. */
  function rowsNamed(rows, what) {
    return rows.length === 1
      ? `${rowName(rows[0])} ${what}`
      : `${rows.length} shapes ${what}`;
  }

  // ── Deleting rows, and keeping the saved metadata honest ────────────────

  /**
   * Rebuild the rows from `liveElements`, then put the kept roles and offsets
   * back on them.
   *
   * Re-running populateObjectList rather than surgically renumbering the DOM:
   * data-index, the radio group names, the offset input names and every
   * aria-label all carry the index, and a partial renumber that misses one of
   * them is a defect nobody sees until a radio in row 40 drives row 41.
   */
  function rebuildRows() {
    const keptRoles = [...roles];
    const keptOffsets = [...offsets];
    const keptLayers = [...layers];
    // Deleting a shape changes what encloses what: remove the outer square
    // and nothing encloses the inner one. The tree has to be rebuilt or it
    // would describe a design that no longer exists. Deleting is deliberate
    // and occasional, so the 157 ms is affordable here in a way it would not
    // be on every role click.
    if (layersEnabled) {
      nestingTree = buildNestingTree(liveElements);
      layerCount = LAYER_CAP;
    }
    const populated = populateObjectList(
      refs.objects,
      liveElements,
      liveRegion,
      Boolean(currentAnalysis?.isCompoundPathOnly),
      layerInfoNow()
    );
    roles = populated.roles;
    offsets = populated.offsets;
    layers = populated.layers;
    for (let i = 0; i < roles.length; i++) {
      if (keptRoles[i]) roles[i] = keptRoles[i];
      offsets[i] = keptOffsets[i] ?? 0;
      // A layer the person chose survives, but never above a limit the
      // shortened design can no longer support.
      if (keptLayers[i]) layers[i] = Math.min(keptLayers[i], layerCount || 1);
    }
    applyInitialOverrides(roles);
    applyInitialOffsets(offsets);
    syncRowControls();
    rowStops.refresh();
    renderRoleLayer();
    // The band is a property of what is left to combine, so it is re-read
    // after every delete and undo.
    //
    // After the roles are back, not before: the band reads them, and until
    // this point `roles` is still the array from before the rebuild and is a
    // different length from `liveElements`.
    setPreviewBand();
    // Every index after a deleted row has moved, so a selection kept across
    // the rebuild would point at different shapes than the ones a person
    // chose. It goes rather than lies.
    clearSelection();
    requestResultPreview();
    measureThickness();
  }

  /** Put every row in step with its role and layer, then refresh the summary. */
  function syncRowControls() {
    const items = refs.objects.querySelectorAll('.svg-prep-object');
    for (const item of items) syncRow(item, parseInt(item.dataset.index, 10));
    updateLayerSummary();
  }

  /**
   * The name a row shows, for announcements.
   * @param {number} i - Position in the CURRENT list
   * @param {HTMLElement} [item] - The row, if it is already at hand
   */
  function rowName(i, item = rowAt(i)) {
    const span = item?.querySelector('.svg-prep-object-name');
    return span ? span.textContent : `Element ${i + 1}`;
  }

  // ── The shapes, for a host that shows them in its own way ────────────────

  /** Whether a row is a shape that can be shown: not the wall left out. */
  function isPictured(i) {
    const el = liveElements[i];
    return Boolean(el.pathData) && !isIgnoredWall(el, i);
  }

  /** A traced ring is a hole where an odd number of the rows kept lie round it. */
  function tracedRole(i) {
    if (!nestingTree && ringTree.elements !== liveElements) {
      ringTree = {
        elements: liveElements,
        tree: buildNestingTree(liveElements),
      };
    }
    const { nodes } = nestingTree || ringTree.tree;
    let around = 0;
    for (let p = nodes[i].parent; p !== null; p = nodes[p].parent) {
      if (roles[p] !== 'ignore') around += 1;
    }
    return around % 2 === 1 ? 'hole' : 'foreground';
  }

  /**
   * A row's path as the result has it, its own Offset included: empty when the
   * Offset leaves nothing of it. As drawn while the ring engine is on its way.
   */
  function resultPath(i) {
    const el = liveElements[i];
    if (roles[i] === 'ignore' || !offsets[i] || !ringEngine) return el.pathData;
    const units = mmToSvgUnits(
      offsets[i],
      parseViewBox(currentSvgMeta.viewBox)?.w,
      currentDesignWidthMm()
    );
    const role = currentAnalysis.isCompoundPathOnly ? tracedRole(i) : roles[i];
    const key = `${role} ${units}`;
    const known = offsetPaths.get(el);
    if (known?.key === key) return known.path;
    const path = offsetRings(el.pathData, units, ringEngine, { role });
    offsetPaths.set(el, { key, path });
    return path;
  }

  /**
   * The shapes as they stand, and the view last asked for. The picture's own
   * view may be another, because it follows the size of its box.
   *
   * A shape's `index` is the number of its row, which changes when a row above
   * it is removed. Its `key` stands for the shape itself: it is the same for as
   * long as the drawing is open, and a new trace brings new ones. `startsOff` says
   * that the editor itself left it Off, as it does with the page behind a drawing.
   *
   * @returns {{shapes: Array<{index: number, key: object, name: string,
   *   word: string, role: string, startsOff: boolean, layer: number,
   *   pathData: string}>,
   *   traced: boolean, layerWords: string[], natural: object|null,
   *   view: object|null}} The views are null for a drawing without a view box
   */
  function pictureState() {
    const shapes = [];
    if (!currentAnalysis) {
      return {
        shapes,
        traced: false,
        layerWords: [],
        natural: null,
        view: null,
      };
    }
    refs.objects.querySelectorAll('.svg-prep-object').forEach((item) => {
      const index = parseInt(item.dataset.index, 10);
      if (!isPictured(index)) return;
      shapes.push({
        index,
        key: liveElements[index],
        name: rowName(index, item),
        word: rowWord(index, item),
        role: roles[index],
        startsOff: (liveElements[index].autoRole || 'ignore') === 'ignore',
        layer: layers[index] || 1,
        pathData: resultPath(index),
      });
    });
    const layerInfo = layerInfoNow();
    const natural = parseViewBox(currentSvgMeta?.viewBox);
    return {
      shapes,
      traced: Boolean(currentAnalysis.isCompoundPathOnly),
      layerWords: layerInfo ? layerWords(layerInfo) : [],
      natural,
      view: viewAsked ?? natural,
    };
  }

  /**
   * Remove rows by their CURRENT positions, remembering enough to undo.
   * @param {number[]} positions
   * @param {string} what - How to describe them in the announcement
   */
  function deleteRows(positions, what) {
    if (!currentAnalysis || positions.length === 0) return;
    const doomed = new Set(positions);
    step(rowsNamed(positions, 'removed from the list'), () => {
      lastDeletion = {
        elements: liveElements,
        roles: [...roles],
        offsets: [...offsets],
        layers: [...layers],
        originalIndex,
      };
      const keep = (arr) => arr.filter((_, i) => !doomed.has(i));
      liveElements = keep(liveElements);
      roles = keep(roles);
      offsets = keep(offsets);
      layers = keep(layers);
      originalIndex = keep(originalIndex);
      forgetLastIgnore();
      rebuildRows();
    });
    updateDeleteUi();
    const message =
      positions.length === 1
        ? `Deleted ${what}. ${liveElements.length} ${liveElements.length === 1 ? 'shape' : 'shapes'} left. Undo available.`
        : `Deleted ${positions.length} shapes. ${liveElements.length} left. Undo available.`;
    liveRegion.textContent = message;
  }

  /** Put the last deletion back. One level, by design. */
  function undoDelete() {
    if (!lastDeletion) return;
    step('removed shapes put back', () => {
      liveElements = lastDeletion.elements;
      roles = lastDeletion.roles;
      offsets = lastDeletion.offsets;
      layers = lastDeletion.layers;
      originalIndex = lastDeletion.originalIndex;
      lastDeletion = null;
      forgetLastIgnore();
      rebuildRows();
    });
    updateDeleteUi();
    const message = `Undone. ${liveElements.length} ${liveElements.length === 1 ? 'shape' : 'shapes'}.`;
    liveRegion.textContent = message;
  }

  /** Its rows are numbered as the list was, and the list is another now. */
  function forgetLastIgnore() {
    lastIgnore = null;
    disableKeepingFocus(refs.undoIgnoreBtn, refs.ignoreThinBtn);
  }

  // ── The shapes too thin to print ─────────────────────────────────────────

  function thinFloorMm() {
    const v = parseFloat(refs.thinInput.value);
    return Number.isFinite(v) && v >= 0 ? v : THIN_PRINT_MM;
  }

  function currentDesignWidthMm() {
    return parseFloat(refs.designWidthInput.value) || DEFAULT_DESIGN_WIDTH_MM;
  }

  /**
   * Measure every row at the width and the floor as they stand, then show
   * it: the marks on the rows and the notice above the list. About 65 ms for
   * a logo's 206 shapes, 95 ms for 1,200.
   */
  function measureThickness() {
    const vb = parseViewBox(currentSvgMeta?.viewBox);
    if (!currentAnalysis || !vb || !vb.w) {
      thickness = null;
    } else {
      thickness = measureAllThickness(
        liveElements.map((el) => el.pathData || ''),
        {
          viewBoxWidth: vb.w,
          designWidthMm: currentDesignWidthMm(),
          thinPrintMm: thinFloorMm(),
          // A map draft is drawn from its data and never traced, so no row
          // of it is too small to trace.
          thinPicturePx: currentCallbacks.draft ? 0 : THIN_PICTURE_PX,
        }
      );
    }
    refreshThinMarks();
    updateThinNotice();
  }

  /**
   * The model's own Offset, when the host has one. It grows every line
   * that prints by twice its value, so it counts in what is too thin.
   * @returns {{mm: number, step: number, max: number, set: Function}|null}
   */
  function modelOffset() {
    const o = currentCallbacks.modelOffset;
    if (!o || typeof o.set !== 'function' || typeof o.get !== 'function') {
      return null;
    }
    const mm = Number(o.get());
    return {
      mm: Number.isFinite(mm) && mm > 0 ? mm : 0,
      step: o.step > 0 ? o.step : 0.05,
      max: o.max > 0 ? o.max : Infinity,
      set: o.set,
    };
  }

  /**
   * The rows under the print floor, in list order. A row that prints as ink
   * is measured with the model's Offset added on both sides; a cut-out or a
   * row turned off is measured as drawn.
   */
  function thinRows() {
    const out = [];
    if (!thickness) return out;
    const floor = thinFloorMm();
    const grown = 2 * (modelOffset()?.mm || 0);
    thickness.shapes.forEach((shape, i) => {
      if (shape.measure !== 'ridge') return;
      const mm = shape.printedMm + (roles[i] === 'foreground' ? grown : 0);
      if (mm < floor) out.push(i);
    });
    return out;
  }

  /**
   * What Thicken lines would set: the Offset that brings the thinnest line
   * that prints up to the floor, in the setting's own steps and no further
   * than its most. Not while the width is the editor's own default: an
   * Offset worked out for a guessed width could be too little or too much.
   * @returns {{from: number, to: number}|null}
   */
  function thickenPlan() {
    const offset = modelOffset();
    if (!offset || !thickness) return null;
    if (currentCallbacks.designWidthKnown === false) return null;
    const rows = thinRows().filter((i) => roles[i] === 'foreground');
    if (rows.length === 0) return null;
    const thinnest = Math.min(
      ...rows.map((i) => thickness.shapes[i].printedMm)
    );
    const need = (thinFloorMm() - thinnest) / 2;
    const decimals = (String(offset.step).split('.')[1] || '').length;
    const to = Math.min(
      offset.max,
      Number(
        (Math.ceil(need / offset.step - 1e-9) * offset.step).toFixed(decimals)
      )
    );
    return to > offset.mm ? { from: offset.mm, to } : null;
  }

  function updateThinFix() {
    refs.thickenBtn.hidden = !thickenPlan();
    refs.undoThickenBtn.hidden = !lastThicken;
    refs.thinFix.hidden = refs.thickenBtn.hidden && refs.undoThickenBtn.hidden;
  }

  const offsetWords = (mm) => `${+mm.toFixed(2)} mm`;

  /** One press: the model's Offset up to what the thinnest line needs. */
  function thicken() {
    const plan = thickenPlan();
    if (!plan) return;
    const hadFocus = document.activeElement === refs.thickenBtn;
    step('lines thickened', () => {
      modelOffset().set(plan.to);
      lastThicken = plan;
    });
    refreshThinMarks();
    const notice = updateThinNotice({ quiet: true });
    const floor = thinFloorMm();
    const left = thinRows().filter((i) => roles[i] === 'foreground').length;
    const back = `Undo thicken puts Offset back to ${offsetWords(plan.from)}.`;
    // At its most the sentence counts what is left itself.
    liveRegion.textContent =
      left === 0
        ? `Offset set to ${offsetWords(plan.to)}, so every line that prints is at least ${floor} mm thick. Each line grows on every side: small details thicken, and gaps and cut-outs shrink. ${back}${notice ? ` ${notice}` : ''}`
        : `Offset set to ${offsetWords(plan.to)}, its most. ${left === 1 ? '1 line is' : `${left} lines are`} still thinner than ${floor} mm. ${back}`;
    if (hadFocus) refs.undoThickenBtn.focus();
  }

  /** The Offset back to what it was before Thicken lines. One level. */
  function undoThicken() {
    if (!lastThicken) return;
    const hadFocus = document.activeElement === refs.undoThickenBtn;
    const { from } = lastThicken;
    step('lines as thin as they were', () => {
      modelOffset()?.set(from);
      lastThicken = null;
    });
    refreshThinMarks();
    const notice = updateThinNotice({ quiet: true });
    liveRegion.textContent = `Undone. Offset is back to ${offsetWords(from)}.${notice ? ` ${notice}` : ''}`;
    if (hadFocus && !refs.thickenBtn.hidden) refs.thickenBtn.focus();
  }

  function handleThinFixClick(e) {
    const btn = e.target.closest('button');
    if (btn?.dataset.action === 'thicken') thicken();
    else if (btn?.dataset.action === 'undo-thicken') undoThicken();
  }

  /** Each too-thin row says so beside its name, read with it. */
  function refreshThinMarks() {
    const thin = new Set(thinRows());
    refs.objects.querySelectorAll('.svg-prep-object').forEach((item) => {
      const i = parseInt(item.dataset.index, 10);
      const shape = thickness && thickness.shapes[i];
      const words = [];
      if (thin.has(i)) words.push('too thin to print');
      if (shape && shape.tooSmallToTrace) {
        words.push('too small to trace clearly');
      }
      let mark = item.querySelector('.svg-prep-thin-mark');
      if (words.length === 0) {
        if (mark) mark.remove();
        item.removeAttribute('aria-describedby');
        return;
      }
      if (!mark) {
        mark = document.createElement('span');
        mark.className = 'svg-prep-thin-mark';
        mark.id = `${refs.thinMarkPrefix}-${i}`;
        // A short badge to the eye, the full words to a screen reader as the
        // row's description. The words themselves after the name would wrap the
        // one-line row on wider fonts.
        const badge = document.createElement('span');
        badge.className = 'svg-prep-thin-mark-badge';
        badge.setAttribute('aria-hidden', 'true');
        badge.textContent = 'thin';
        const wordsEl = document.createElement('span');
        wordsEl.className = 'sr-only svg-prep-thin-mark-words';
        mark.append(badge, wordsEl);
        const name = item.querySelector('.svg-prep-object-name');
        if (name) name.after(mark);
        else item.appendChild(mark);
      }
      mark.querySelector('.svg-prep-thin-mark-words').textContent =
        words.join(', ');
      item.setAttribute('aria-describedby', mark.id);
    });
  }

  /**
   * The count of thin shapes, shown and, as a status region, said when it
   * changes. A press that says the count in its own sentence passes quiet:
   * the region is silent for that change alone, so the press is one
   * sentence, not two.
   * @param {{quiet?: boolean}} [options]
   * @returns {string} The words shown, or '' when nothing is thin
   */
  function updateThinNotice({ quiet = false } = {}) {
    updateThinFix();
    if (quiet) quietThinNotice();
    const n = thinRows().length;
    if (n === 0) {
      refs.thinNotice.hidden = true;
      refs.thinNotice.textContent = '';
      return '';
    }
    const floor = thinFloorMm();
    const at = `${+currentDesignWidthMm().toFixed(1)} mm wide`;
    const words =
      n === 1
        ? `1 shape is thinner than ${floor} mm at ${at} and may not print.`
        : `${n} shapes are thinner than ${floor} mm at ${at} and may not print.`;
    // A status region: the same words written again would be said again.
    if (refs.thinNotice.textContent !== words) {
      refs.thinNotice.textContent = words;
    }
    refs.thinNotice.hidden = false;
    return words;
  }

  // Long enough for the browser to have passed the change by as silent;
  // after it, the notice speaks for anything else that changes it.
  const THIN_NOTICE_QUIET_MS = 1000;
  let thinNoticeQuietTimer = null;
  function quietThinNotice() {
    refs.thinNotice.setAttribute('aria-live', 'off');
    clearTimeout(thinNoticeQuietTimer);
    thinNoticeQuietTimer = setTimeout(() => {
      thinNoticeQuietTimer = null;
      refs.thinNotice.setAttribute('aria-live', 'polite');
    }, THIN_NOTICE_QUIET_MS);
  }

  /** One press: every row under the floor to Off, through applyRole. */
  function ignoreThin() {
    const rows = thinRows().filter((i) => roles[i] !== 'ignore');
    if (rows.length === 0) {
      const nothing = `Nothing is thinner than ${thinFloorMm()} mm.`;
      liveRegion.textContent = nothing;
      return;
    }
    const label =
      rows.length === 1
        ? '1 thin shape turned off'
        : `${rows.length} thin shapes turned off`;
    step(label, () => {
      lastIgnore = { rows, roles: rows.map((i) => roles[i]) };
      applyRole(rows, 'ignore');
    });
    refs.undoIgnoreBtn.disabled = false;
    const sentence =
      rows.length === 1
        ? '1 thin shape turned off. It can be turned back on in the list.'
        : `${rows.length} thin shapes turned off. Each can be turned back on in the list.`;
    liveRegion.textContent = sentence;
  }

  /** The last batch back to the roles it had. One level, by design. */
  function undoIgnore() {
    if (!lastIgnore) return;
    const groups = new Map();
    lastIgnore.rows.forEach((i, k) => {
      const role = lastIgnore.roles[k];
      if (!groups.has(role)) groups.set(role, []);
      groups.get(role).push(i);
    });
    const n = lastIgnore.rows.length;
    step('thin shapes turned back on', () => {
      for (const [role, rows] of groups) applyRole(rows, role);
      lastIgnore = null;
    });
    // Pressed, it turns itself off: focus to the button that does the reverse.
    disableKeepingFocus(refs.undoIgnoreBtn, refs.ignoreThinBtn);
    const sentence =
      n === 1
        ? 'Undone. 1 shape is back to how it was.'
        : `Undone. ${n} shapes are back to how they were.`;
    liveRegion.textContent = sentence;
  }

  /**
   * The bbox area of a row's path, in square millimeters.
   *
   * The viewBox-to-mm mapping is the one the offsets already use: the design's
   * width in mm (the header field) divided by the viewBox width. Quoting the
   * area in mm rather than SVG units matters because "smaller than 1" means
   * nothing without a unit, and the person is deciding about a printed thing.
   *
   * @param {number} i - Position in the CURRENT list
   * @returns {number} Area in mm squared, or 0 when it cannot be measured
   */
  function rowAreaMm2(i) {
    const el = liveElements[i];
    if (!el || !el.pathData) return 0;
    const vb = parseViewBox(currentSvgMeta?.viewBox);
    if (!vb || !vb.w) return 0;
    const designWidthMm =
      parseFloat(refs.designWidthInput.value) || DEFAULT_DESIGN_WIDTH_MM;
    const perUnit = designWidthMm / vb.w;
    try {
      const box = getPathBBox(el.pathData);
      if (!box || !Number.isFinite(box.width) || !Number.isFinite(box.height)) {
        return 0;
      }
      return box.width * perUnit * (box.height * perUnit);
    } catch {
      return 0;
    }
  }

  /** Keep the delete controls telling the truth about what they can do. */
  function updateDeleteUi() {
    const count = liveElements.length;
    // Enable before disabling, and a focused button that turns itself off
    // hands focus to one that can still act: Undo delete to Delete those,
    // the delete buttons (nothing left) to Undo delete.
    if (lastDeletion) refs.undoDeleteBtn.disabled = false;
    if (count > 0) {
      refs.deleteSmallBtn.disabled = false;
      refs.keepLargestBtn.disabled = false;
    }
    if (!lastDeletion) {
      disableKeepingFocus(
        refs.undoDeleteBtn,
        count > 0 ? refs.deleteSmallBtn : null
      );
    }
    if (count === 0) {
      const back = lastDeletion ? refs.undoDeleteBtn : null;
      disableKeepingFocus(refs.deleteSmallBtn, back);
      disableKeepingFocus(refs.keepLargestBtn, back);
    }
    refs.bulkCount.textContent = `${count} ${count === 1 ? 'shape' : 'shapes'}`;
  }

  /** A click on a row's Delete, or on one of the bulk controls. */
  /** Open or shut one row's menu. */
  function setMoreOpen(btn, open) {
    if (!btn) return;
    const panel = refs.objects.querySelector(
      `#${CSS.escape(btn.getAttribute('aria-controls'))}`
    );
    btn.setAttribute('aria-expanded', String(open === true));
    if (panel) panel.hidden = open !== true;
  }

  /** Shut every row's menu except the one named. */
  function closeOtherMenus(keep) {
    refs.objects
      .querySelectorAll('.svg-prep-more-btn[aria-expanded="true"]')
      .forEach((btn) => {
        if (btn !== keep) setMoreOpen(btn, false);
      });
  }

  function handleMoreClick(e) {
    const btn = e.target.closest('.svg-prep-more-btn');
    if (!btn || !refs.objects.contains(btn)) return;
    const open = btn.getAttribute('aria-expanded') !== 'true';
    // One at a time: two open menus on a long list is two rows' worth of
    // controls with nothing saying which row each belongs to.
    closeOtherMenus(open ? btn : null);
    setMoreOpen(btn, open);
  }

  function handleDeleteClick(e) {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.deleteIndex !== undefined) {
      const i = parseInt(btn.dataset.deleteIndex, 10);
      if (Number.isInteger(i)) deleteRows([i], rowName(i));
      return;
    }
    if (btn.dataset.action === 'undo-delete') {
      undoDelete();
    } else if (btn.dataset.action === 'ignore-thin') {
      ignoreThin();
    } else if (btn.dataset.action === 'undo-ignore') {
      undoIgnore();
    } else if (btn.dataset.action === 'delete-small') {
      const limit = parseFloat(refs.smallInput.value);
      if (!Number.isFinite(limit) || limit < 0) return;
      const doomed = [];
      for (let i = 0; i < liveElements.length; i++) {
        if (rowAreaMm2(i) < limit) doomed.push(i);
      }
      if (doomed.length === 0) {
        const nothing = `Nothing is smaller than ${limit} square millimeters.`;
        liveRegion.textContent = nothing;
        return;
      }
      deleteRows(doomed, `${doomed.length} small shapes`);
    } else if (btn.dataset.action === 'delete-selected') {
      const doomed = [...selected].filter((i) => i < liveElements.length);
      if (doomed.length === 0) return;
      clearSelection();
      deleteRows(doomed, `${doomed.length} selected shapes`);
    } else if (btn.dataset.action === 'keep-largest') {
      const keep = parseInt(refs.keepInput.value, 10);
      if (!Number.isInteger(keep) || keep < 1) return;
      if (keep >= liveElements.length) {
        const nothing = `There are already ${liveElements.length} or fewer shapes.`;
        liveRegion.textContent = nothing;
        return;
      }
      const ranked = liveElements
        .map((_, i) => ({ i, area: rowAreaMm2(i) }))
        .sort((a, b) => b.area - a.area);
      const doomed = ranked.slice(keep).map((r) => r.i);
      deleteRows(doomed, `${doomed.length} smaller shapes`);
    }
  }

  function handleFooterClick(e) {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;

    if (btn.dataset.action === 'apply') {
      if (!currentResult) return;
      resolved = true;
      if (currentCallbacks.onApply) currentCallbacks.onApply(currentResult);
      close();
    } else if (btn.dataset.action === 'save') {
      if (!currentResult) return;
      const fileName = editedSvgFileName(currentSourceName);
      downloadSvgString(
        svgSizedInMm(currentResult, currentDesignWidthMm()),
        fileName
      );
      // A host told of the Save says it, in its own words; two sentences for
      // one Save were both read out.
      if (currentCallbacks.onSave) currentCallbacks.onSave(fileName);
      else liveRegion.textContent = `Saved ${fileName}`;
    } else if (btn.dataset.action === 'save-dxf') {
      if (!currentResult || !currentCallbacks.onSaveDxf) return;
      // The host owns the conversion: it is the only layer with an engine.
      currentCallbacks.onSaveDxf(currentResult, currentSourceName);
    } else if (btn.dataset.action === 'keep') {
      currentResult = null;
      resolved = true;
      if (currentCallbacks.onKeepOriginal) currentCallbacks.onKeepOriginal();
      close();
    } else if (btn.dataset.action === 'reset') {
      if (currentAnalysis) {
        step('Reset', () => {
          roles = liveElements.map((el) => {
            let role = el.autoRole || 'ignore';
            if (currentAnalysis.isCompoundPathOnly && role !== 'ignore') {
              role = 'foreground';
            }
            return role;
          });
          offsets = liveElements.map(() => 0);
          // The layers go back to 1 with the rest, or Reset would leave a
          // stack standing that the sentence never mentions. A column of ones
          // is no stack: the summary says so again and Apply emits none.
          if (layersEnabled && layerCount > 0) {
            layers = liveElements.map(() => 1);
            layersTouched = false;
          }
          syncRows();
        });
      }
      // The sentence names what the editor has.
      liveRegion.textContent =
        layersEnabled && layerCount > 0
          ? 'Roles, offsets and layers reset.'
          : 'Roles and offsets reset.';
    }
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────

  function applyInitialOverrides(overrides) {
    if (!Array.isArray(overrides)) return;
    overrides.forEach((role, i) => {
      if (i >= roles.length || !role) return;
      roles[i] = role;
      const item = refs.objects.querySelector(
        `.svg-prep-object[data-index="${i}"]`
      );
      if (!item) return;
      syncRow(item, i);
    });
  }

  function applyInitialOffsets(initialOffsets) {
    if (!Array.isArray(initialOffsets)) return;
    initialOffsets.forEach((val, i) => {
      if (i >= offsets.length) return;
      const num = typeof val === 'number' && Number.isFinite(val) ? val : 0;
      offsets[i] = num;
      const item = refs.objects.querySelector(
        `.svg-prep-object[data-index="${i}"]`
      );
      if (!item) return;
      const input = item.querySelector('.svg-prep-offset-input');
      if (input) input.value = String(num);
    });
  }

  /**
   * Re-index a saved array (original indices) onto the CURRENT rows.
   * @param {Array} saved
   * @returns {Array} One entry per surviving row, in row order
   */
  function byOriginalIndex(saved) {
    if (!Array.isArray(saved)) return [];
    return originalIndex.map((orig) => saved[orig]);
  }

  /**
   * Roles as an array indexed by ORIGINAL element index, so a saved project
   * can be reopened against a fresh analysis of the untouched source file.
   *
   * The editor reopens on the RAW svg and re-analyses it (ui-generator's Edit
   * button), so anything positional against the post-delete list would be
   * applied to the wrong shapes. Deleted positions are left undefined and the
   * deleted list carries them instead.
   */
  /**
   * The key a stored result is trusted by on a reopen: the
   * choices as they stand (roles, offsets, deletions and layers by ORIGINAL
   * index), the width the editor measures at, and the raw drawing itself.
   * Null when nothing is open.
   */
  function choicesKey() {
    if (!isOpen || !currentSvgString) return null;
    return choicesKeyOf({
      roles: getRoleOverrides(),
      offsets: getOffsetOverrides(),
      deleted: getDeletedIndices(),
      layers: getLayerAssignments().layers,
      designWidthMm:
        parseFloat(refs.designWidthInput.value) || DEFAULT_DESIGN_WIDTH_MM,
      svg: currentSvgString,
    });
  }

  /** The counts a trusted reopen was painted with, else null. */
  function wasOpenedAsLeft() {
    return openedAsLeft ? { ...openedAsLeft } : null;
  }

  function getRoleOverrides() {
    const out = [];
    originalIndex.forEach((orig, i) => {
      out[orig] = roles[i];
    });
    return out;
  }

  function getOffsetOverrides() {
    const out = [];
    originalIndex.forEach((orig, i) => {
      out[orig] = offsets[i];
    });
    return out;
  }

  /** Original indices of the shapes removed from the list. */
  function getDeletedIndices() {
    const kept = new Set(originalIndex);
    const total = currentAnalysis?.elements?.length ?? 0;
    const out = [];
    for (let i = 0; i < total; i++) if (!kept.has(i)) out.push(i);
    return out;
  }

  /**
   * Layer per element, keyed by ORIGINAL index - the same numbering the role
   * and offset overrides travel in, and the only one that survives a delete.
   *
   * A SPARSE ARRAY, the same shape roles and offsets travel in, so the
   * persistence and reopen plumbing needs no special case for layers.
   *
   * `layers` is null until somebody builds a stack, which is what
   * `buildLayerCompanions` reads as "no stack to emit". A column of ones is
   * not a stack, and reporting it as one would send a three-layer emission
   * out of an editor nobody had touched.
   *
   * @returns {{layers: Array|null, limit: number, problems: Array}} Empty when
   *   the tile did not opt in; `layers: null` when no stack has been built.
   */
  function getLayerAssignments() {
    if (!layersEnabled || layerCount === 0) {
      return { layers: [], limit: 0, problems: [] };
    }
    if (!layersTouched) {
      return { layers: null, limit: layerCount, problems: [] };
    }
    const out = [];
    originalIndex.forEach((original, live) => {
      out[original] = layers[live] || 1;
    });
    const problems = [];
    return { layers: out, limit: layerCount, problems };
  }

  function open(svgString, analysis, callbacks = {}) {
    // A re-trace calls open() on an editor that is already up. Closing drops
    // it out of fullscreen and hands focus back to whatever opened it, which
    // is not what "the picture changed" should do to someone mid-adjustment.
    const wasFullscreen = isFullscreen;
    const focusedBefore = wasFullscreen ? document.activeElement : null;
    if (isOpen) dismiss();

    isOpen = true;
    resolved = false;
    rolesVisible = true;
    refs.rolesToggleBtn.setAttribute('aria-pressed', 'true');
    refs.legendRow.hidden = false;
    setCompare(false, { silent: true });
    // The flatten needs the ring engine; start it on its way now so
    // the first preview rarely has to wait for it.
    loadRingEngine().catch(() => {});
    root.hidden = false;

    currentCallbacks = callbacks;
    lastThicken = null;
    lastIgnore = null;
    currentSourceName = callbacks.sourceName || null;
    hostMode = callbacks.mode === 'file' ? 'file' : 'parameter';
    hosted = callbacks.hosted === true;
    hostHooks = {
      onPictureChoose: callbacks.onPictureChoose,
      onPictureWalk: callbacks.onPictureWalk,
      onPictureState: callbacks.onPictureState,
      onPictureMove: callbacks.onPictureMove,
      onSelectionChange: callbacks.onSelectionChange,
      onDeleteKey: callbacks.onDeleteKey,
      onHistoryChange: callbacks.onHistoryChange,
    };
    offsetStep = null;
    history.clear();
    walkIndex = null;
    place = null;
    viewAsked = null;
    swallowClick = false;
    pictureView.setTool('select');
    currentSvgString = svgString;
    currentAnalysis = analysis;
    currentSvgMeta = extractSvgMeta(svgString);

    // A host that knows how wide the design prints says so,
    // and the box starts there rather than at the editor's default.
    // A map is wider than any charm: the box's ceiling grows to the width a
    // host gives and returns to its own on the next open.
    refs.designWidthInput.max = String(DESIGN_WIDTH_MAX_MM);
    if (
      Number.isFinite(callbacks.designWidthMm) &&
      callbacks.designWidthMm > 0
    ) {
      if (callbacks.designWidthMm > DESIGN_WIDTH_MAX_MM) {
        refs.designWidthInput.max = String(Math.ceil(callbacks.designWidthMm));
      }
      refs.designWidthInput.value = String(+callbacks.designWidthMm.toFixed(2));
    }
    // How thin the thinnest lines are, at the width this will be printed. The
    // measurement comes from the trace; the width comes from the control right
    // beside this sentence, so the two numbers are read together.
    updateThinLineSentence();

    // With no model behind the editor there is nothing for Apply to apply to,
    // and "Keep original" would keep it where? Saving is the whole task.
    refs.applyBtn.hidden = hostMode === 'file';
    refs.keepBtn.hidden = hostMode === 'file';
    refs.saveBtn.classList.toggle('btn-primary', hostMode === 'file');
    refs.saveBtn.classList.toggle('btn-secondary', hostMode !== 'file');
    // A file-mode host has no page behind the editor worth returning to, so
    // there is no inline size to shrink back into.
    refs.fullscreenBtn.hidden = hostMode === 'file';
    // Only offered where a host can actually convert: the engine lives there.
    refs.saveDxfBtn.hidden = typeof callbacks.onSaveDxf !== 'function';

    if (callbacks.tools) {
      // Re-inserting the SAME element would move it in the DOM, and moving a
      // node blurs whatever inside it had focus. A re-trace happens every time
      // a slider moves, so re-parenting here would throw a keyboard user out
      // of the control they are using, on every change.
      if (refs.toolsSlot.firstChild !== callbacks.tools) {
        refs.toolsSlot.replaceChildren(callbacks.tools);
      }
      refs.toolsSlot.hidden = false;
    } else {
      refs.toolsSlot.replaceChildren();
      refs.toolsSlot.hidden = true;
    }

    // Deletions are restored first, so the roles and offsets that follow
    // are read against the list the person actually left behind. They travel as
    // ORIGINAL indices, which is the only numbering that survives a delete.
    const allElements = analysis.elements || [];
    const deleted = new Set(
      Array.isArray(callbacks.initialDeleted) ? callbacks.initialDeleted : []
    );
    originalIndex = allElements.map((_, i) => i).filter((i) => !deleted.has(i));
    liveElements = originalIndex.map((i) => allElements[i]);
    lastDeletion = null;

    // The tree is built once per open, on the geometry the emission will
    // actually use - analysis.elements carries stroke-converted pathData. On
    // an 831-element drawing that is 157 ms against 9 ms on the raw geometry;
    // recomputing it on every radio click would be that cost per click, and
    // the depth suggestion is a starting point that does not need to chase
    // each role change.
    layersEnabled = callbacks.layersEnabled === true;
    layersTouched = false;
    if (layersEnabled) {
      // The analysis may carry the tree it built for the wall
      // rule, over these same elements in this same order; a reopen with
      // deletions restored has fewer live elements and builds its own.
      const given = analysis && analysis.nestingTree;
      nestingTree =
        given &&
        Array.isArray(given.nodes) &&
        given.nodes.length === liveElements.length
          ? given
          : buildNestingTree(liveElements);
      // The layers are height classes a person assigns, so a host with
      // layers offers all three whatever the drawing nests to; capped by
      // nesting depth, a line drawing would offer only one or two.
      layerCount = LAYER_CAP;
    } else {
      nestingTree = null;
      layerCount = 0;
    }
    // The legend follows the role table AND the layers, so it is
    // painted once both are known.
    paintLegend(refs.legendRow, currentRoleOptions(), layerCount);

    const populated = populateObjectList(
      refs.objects,
      liveElements,
      liveRegion,
      Boolean(analysis.isCompoundPathOnly),
      layerInfoNow()
    );
    roles = populated.roles;
    offsets = populated.offsets;
    layers = populated.layers;

    if (callbacks.initialOverrides) {
      applyInitialOverrides(byOriginalIndex(callbacks.initialOverrides));
    }
    if (callbacks.initialOffsets) {
      applyInitialOffsets(byOriginalIndex(callbacks.initialOffsets));
    }
    if (layersEnabled && callbacks.initialLayers) {
      const saved = byOriginalIndex(callbacks.initialLayers);
      for (let i = 0; i < layers.length; i++) {
        const v = parseInt(saved[i], 10);
        if (v >= 1) layers[i] = Math.min(v, layerCount || 1);
      }
      // A saved column that stands above layer 1 is a stack somebody
      // built in an earlier visit, so reopening the design keeps it rather
      // than quietly flattening their work back to one pass.
      if (layers.some((v) => v >= 2)) layersTouched = true;
    }
    // The layers go into the selects and the summary is said once on open,
    // rather than waiting for the person to touch a control first.
    syncRowControls();
    rowStops.restart();
    updateDeleteUi();

    renderWarnings(refs.warnings, analysis.warnings || []);

    renderSourcePane();
    renderRoleLayer();
    // The first combine runs at once (there is nothing to settle);
    // every change after it waits for the settle. The stand-in goes up
    // first, so the pane is never empty while the engine loads or the
    // worker works.
    setPreviewBand();
    clearSelection();
    // A reopen whose stored result was made from exactly these choices, at
    // this width, on this drawing, is painted from that result and Apply is
    // ready at once; the first change combines as ever. Anything else takes
    // the usual road: the stand-in, the combine. Combining again on every
    // reopen would cost 14.7 s at 200 shapes, with Apply waiting for all of
    // it.
    openedAsLeft = null;
    saidOnCount = null;
    if (
      typeof callbacks.initialResult === 'string' &&
      callbacks.initialResult &&
      typeof callbacks.initialResultKey === 'string' &&
      callbacks.initialResultKey === choicesKey()
    ) {
      const roleOverrides = {};
      roles.forEach((role, i) => {
        roleOverrides[i] = role;
      });
      const classified = classifyElements(liveElements, { roleOverrides });
      if (paintCombinedResult(callbacks.initialResult)) {
        openedAsLeft = {
          on: classified.filter((el) => el.role === 'foreground' && el.pathData)
            .length,
          cutOut: classified.filter((el) => el.role === 'hole' && el.pathData)
            .length,
          off: classified.filter((el) => el.role === 'ignore').length,
        };
      }
    }
    if (!openedAsLeft) {
      notePreviewAsked();
      markPreviewStale({ keepZoom: false });
      updateResultPreview();
    }
    measureThickness();

    sourceZoomCleanup = setupPaneZoom(
      refs.sourcePane,
      refs.sourceZoom,
      currentSvgMeta.viewBox
    );
    resultZoomCleanup = setupPaneZoom(
      refs.resultPane,
      refs.resultZoom,
      currentSvgMeta.viewBox
    );
    highlightCleanup = setupObjectHighlighting();
    picturePointerCleanup = setupPicturePointer();

    root.addEventListener('keydown', handleKeydown);
    refs.objects.addEventListener('change', handleRoleChange);
    refs.objects.addEventListener('change', handleChoiceChange);
    refs.objects.addEventListener('input', handleOffsetChange);
    refs.objects.addEventListener('focusout', handleOffsetDone);
    refs.designWidthInput.addEventListener('input', handleDesignWidthChange);
    refs.thinInput.addEventListener('input', measureThickness);
    refs.footer.addEventListener('click', handleFooterClick);
    refs.renderCancelBtn.addEventListener('click', cancelRender);
    refs.objects.addEventListener('click', handleRowClick);
    refs.objects.addEventListener('mousedown', handleRowMousedown);
    refs.objects.addEventListener('keydown', handleRowKeydown);
    refs.objects.addEventListener('keydown', handleShortcutKeydown);
    refs.objects.addEventListener('click', handleMoreClick);
    refs.objects.addEventListener('click', handleDeleteClick);
    refs.bulkBar.addEventListener('click', handleDeleteClick);
    refs.thinFix.addEventListener('click', handleThinFixClick);
    refs.rolesToggleBtn.addEventListener('click', handleRolesToggle);
    refs.compareBtn.addEventListener('click', handleCompareToggle);
    refs.closeBtn.addEventListener('click', close);
    refs.fullscreenBtn.addEventListener('click', handleFullscreenButton);
    refs.backdrop.addEventListener('click', closeFullscreen);

    if (wasFullscreen) {
      // Put it back the way it was, with focus where the person left it.
      openFullscreen({
        initialFocus:
          focusedBefore && root.contains(focusedBefore)
            ? focusedBefore
            : refs.closeBtn,
      });
      return;
    }

    if (hosted) return;

    announce('SVG Preparation Editor opened');

    // Small screens: the inline editor is cramped, expand automatically
    if (
      typeof window !== 'undefined' &&
      window.innerWidth < AUTO_FULLSCREEN_MAX_WIDTH
    ) {
      openFullscreen();
    }
  }

  function close() {
    if (!isOpen) return;

    // A combine outlives the editor otherwise. `destroy` stops one, but the
    // surface's Close calls this, so the worker would carry on with a drawing
    // nobody is looking at any more and then draw its result into the closed
    // editor and announce it.
    if (flattenRunner && flattenRunner.isRunning()) {
      flattenRunner.cancel('closed');
    }

    // Closing without Apply/Keep counts as keeping the original
    if (!resolved) {
      resolved = true;
      currentResult = null;
      if (currentCallbacks.onKeepOriginal) currentCallbacks.onKeepOriginal();
    }

    if (isFullscreen) closeFullscreen();
    isOpen = false;
    root.hidden = true;

    if (sourceZoomCleanup) {
      sourceZoomCleanup();
      sourceZoomCleanup = null;
    }
    if (resultZoomCleanup) {
      resultZoomCleanup();
      resultZoomCleanup = null;
    }
    if (highlightCleanup) {
      highlightCleanup();
      highlightCleanup = null;
    }
    if (picturePointerCleanup) {
      picturePointerCleanup();
      picturePointerCleanup = null;
    }
    clearPanes();

    currentSvgString = null;
    currentAnalysis = null;
    currentSvgMeta = null;
    currentCallbacks = {};

    clearTimeout(offsetDebounceTimer);
    offsetDebounceTimer = null;
    clearTimeout(combineSettleTimer);
    combineSettleTimer = null;
    // Nothing may wait on a combine the closing editor will never run.
    const waiting = combineWaiters;
    combineWaiters = [];
    waiting.forEach((resolve) => resolve());

    root.removeEventListener('keydown', handleKeydown);
    refs.objects.removeEventListener('change', handleRoleChange);
    refs.objects.removeEventListener('change', handleChoiceChange);
    refs.objects.removeEventListener('input', handleOffsetChange);
    refs.objects.removeEventListener('focusout', handleOffsetDone);
    refs.designWidthInput.removeEventListener('input', handleDesignWidthChange);
    refs.thinInput.removeEventListener('input', measureThickness);
    thickness = null;
    lastIgnore = null;
    lastThicken = null;
    offsetStep = null;
    history.clear();
    refs.undoIgnoreBtn.disabled = true;
    clearTimeout(thinNoticeQuietTimer);
    thinNoticeQuietTimer = null;
    refs.thinNotice.setAttribute('aria-live', 'polite');
    refs.thinNotice.hidden = true;
    refs.thinNotice.textContent = '';
    refs.thinFix.hidden = true;
    refs.thinFix.removeEventListener('click', handleThinFixClick);
    refs.footer.removeEventListener('click', handleFooterClick);
    refs.objects.removeEventListener('click', handleRowClick);
    refs.objects.removeEventListener('mousedown', handleRowMousedown);
    refs.objects.removeEventListener('keydown', handleRowKeydown);
    refs.objects.removeEventListener('keydown', handleShortcutKeydown);
    refs.objects.removeEventListener('click', handleMoreClick);
    refs.objects.removeEventListener('click', handleDeleteClick);
    refs.bulkBar.removeEventListener('click', handleDeleteClick);
    refs.rolesToggleBtn.removeEventListener('click', handleRolesToggle);
    refs.compareBtn.removeEventListener('click', handleCompareToggle);
    refs.closeBtn.removeEventListener('click', close);
    refs.fullscreenBtn.removeEventListener('click', handleFullscreenButton);
    refs.backdrop.removeEventListener('click', closeFullscreen);

    if (!hosted) announce('SVG Preparation Editor closed');
  }

  function openFullscreen({ initialFocus } = {}) {
    if (isFullscreen || !isOpen) return;

    isFullscreen = true;
    previousFocusEl = document.activeElement;

    // Portal: reparent root and backdrop to document.body to escape
    // any ancestor transform/will-change containing blocks (e.g. drawer).
    document.body.appendChild(refs.backdrop);
    document.body.appendChild(root);

    root.classList.add('svg-prep-fullscreen');
    refs.backdrop.classList.remove('hidden');
    refs.backdrop.setAttribute('aria-hidden', 'false');
    refs.fullscreenBtn.setAttribute('aria-label', 'Exit fullscreen');

    fullscreenTrap = createDocumentFocusTrap(root, {
      // In file mode there is nothing behind the editor: Escape must close it
      // outright rather than strand it inline at the foot of the page.
      onEscape: () => {
        if (closeOpenMenu()) return;
        if (hostMode === 'file') close();
        else closeFullscreen();
      },
    });
    fullscreenTrap.activate({
      initialFocus: initialFocus || refs.closeBtn,
      initialFocusDelay: 50,
    });

    announce('SVG editor expanded to fullscreen');
  }

  function closeFullscreen() {
    if (!isFullscreen) return;

    isFullscreen = false;

    root.classList.remove('svg-prep-fullscreen');
    refs.backdrop.classList.add('hidden');
    refs.backdrop.setAttribute('aria-hidden', 'true');
    refs.fullscreenBtn.setAttribute('aria-label', 'Open fullscreen');

    // Portal: move root and backdrop back to original container
    containerEl.appendChild(refs.backdrop);
    containerEl.appendChild(root);

    if (fullscreenTrap) {
      fullscreenTrap.deactivate();
      fullscreenTrap = null;
    }

    if (previousFocusEl?.focus) previousFocusEl.focus();
    previousFocusEl = null;

    announce('Exited fullscreen SVG editor');
  }

  function toggleFullscreen() {
    if (isFullscreen) {
      closeFullscreen();
    } else {
      openFullscreen();
    }
  }

  // The fullscreen button is wired to this rather than openFullscreen so a
  // click event can never arrive where an options object is expected.
  function handleFullscreenButton() {
    toggleFullscreen();
  }

  function getResult() {
    return currentResult;
  }

  /**
   * Close programmatically without firing the keep-original callback.
   * Used when a new file replaces the one being edited.
   */
  function dismiss() {
    if (!isOpen) return;
    resolved = true;
    close();
  }

  function destroy() {
    if (isOpen) dismiss();
    liveWatch.disconnect();
    // A combine outlives the editor otherwise: the worker keeps grinding on a
    // drawing nobody is looking at any more.
    if (flattenRunner) {
      flattenRunner.destroy();
      flattenRunner = null;
    }
    if (refs.backdrop.parentNode)
      refs.backdrop.parentNode.removeChild(refs.backdrop);
    if (root.parentNode) root.parentNode.removeChild(root);
  }

  return {
    open,
    close,
    dismiss,
    getResult,
    choicesKey,
    wasOpenedAsLeft,
    getRoleOverrides,
    getOffsetOverrides,
    getDeletedIndices,
    getLayerAssignments,
    /** The rows selected, in the list's own numbering. */
    getSelectedIndices: () => [...selected],
    /**
     * Take the last change to the shapes back, or bring it again.
     * @returns {{label: string, now: string}|null} What it was called and how
     *   things are after it; null when there is none
     */
    undo: () => moveInHistory('undo'),
    redo: () => moveInHistory('redo'),
    canUndo: () => history.canUndo(),
    canRedo: () => history.canRedo(),
    /** Select exactly these rows; the hosting editor says so itself. */
    setSelectedIndices: (indices) => {
      selectionAnchor = null;
      setSelection(new Set(indices), { announce: false });
    },
    chooseRow,
    /** Whether a plain press on a row adds or removes it. */
    setRowsToggle: (on) => {
      rowsToggle = on === true;
    },
    isCombining,
    whenCombined,
    setDesignWidthMm,
    /**
     * The ring engine, once the lazy chunk is in; null while it is not.
     * The file control's layer companions flatten with the same engine
     * the preview uses, and the control cannot import the chunk itself without
     * pulling clipper into the core bundle.
     */
    getRingEngine: () => ringEngine,
    /**
     * Shut a row's open menu, and say whether there was one.
     *
     * Escape belongs to whoever is hosting this editor - the standalone door
     * traps focus and uses Escape as the way out, and the surface's trap
     * listens on the document in the capture phase, so nothing inside the
     * workspace can reach the press first: the workspace's own keydown handler
     * never runs. So the host asks this before it acts, and the innermost open
     * thing is the first thing Escape shuts.
     *
     * @returns {boolean} true if a menu was open and is now shut
     */
    closeOpenMenu,
    destroy,
    openFullscreen,
    closeFullscreen,
    toggleFullscreen,
    /**
     * Resolves once the ring engine is in and any preview that waited on
     * it has re-run (the internal re-run is chained on the same promise,
     * registered first, so awaiting this is deterministic).
     */
    whenReady: () => (ringEnginePromise || Promise.resolve()).catch(() => {}),
    _root: root,
    _refs: refs,
    /** The picture's movement, for a hosting editor's own buttons. */
    picture: pictureView,
    pictureState,
    setRole,
    walkTo,
    walkBy,
    walkToward,
    markPlace,
    /**
     * The footer's press handler, for a host that moves its buttons out of
     * the footer: a button in another container is otherwise never heard.
     */
    footerClick: handleFooterClick,
  };
}
