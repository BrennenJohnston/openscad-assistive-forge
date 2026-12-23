/**
 * What Undo and Redo bring back of a map. The model's parameters hold what
 * the map panel last wrote; the map itself (its plan, the drawing and its
 * classes, the print settings) is the panel's own. A step of the history
 * keeps both, so a step taken back is the map as it was and the controls
 * that made it.
 *
 * @license GPL-3.0-or-later
 */

import { mapType } from './map-types.js';
import { LABEL_STYLES, WEDGE_PLACES } from './identifiers.js';
import { CHANNEL_CUTS } from './levels-svg.js';
import { BED_PRESETS, ID_STYLES } from './plate-tiling.js';
import { TITLE_PLACEMENTS } from './sheet.js';
import { TAPE_GRADES } from './tape-cells.js';

/** The panel's fields a step keeps; each is replaced, never changed in place. */
const FIELDS = [
  'mapType',
  'plan',
  'planWarnings',
  'source',
  'draft',
  'draftKey',
  'editsPlace',
  'editsGround',
  'drawing',
  'holdsDrawing',
  'drawingWidthMm',
  'typedWidthMm',
  'typedSize',
  'fittedSize',
  'bedKey',
  'marginMm',
  'titlePlacement',
  'idStyle',
  'labelStyle',
  'labelsSet',
  'wedgePlace',
  'tapeGrade',
  'channelCut',
  'trim',
  'ownSymbols',
];

/** What the editor changes on the drawing held, which stays one object. */
export const DRAWING_FIELDS = [
  'shapes',
  'regions',
  'classes',
  'ownClasses',
  'asDrawn',
];

/**
 * The map as it stands, for a step of the history to keep.
 *
 * @param {object} panel - The map panel
 * @returns {object}
 */
export function takeWork(panel) {
  const work = {};
  for (const field of FIELDS) work[field] = panel[field];
  work.custom = { ...panel.custom };
  work.edits = new Map(panel.edits);
  work.drawn = {};
  if (panel.drawing) {
    for (const field of DRAWING_FIELDS)
      work.drawn[field] = panel.drawing[field];
  }
  return work;
}

/**
 * Put a kept map back on its panel: the fields alone, not what shows them.
 *
 * @param {object} panel
 * @param {object} work - What takeWork() gave
 */
export function putWork(panel, work) {
  for (const field of FIELDS) panel[field] = work[field];
  panel.custom = { ...work.custom };
  panel.edits = new Map(work.edits);
  if (panel.drawing) Object.assign(panel.drawing, work.drawn);
}

const mm = (value) => (value > 0 ? `${Math.round(value * 100) / 100} mm` : '');
const named = (list, key) => list.find((x) => x.key === key)?.name || '';

/**
 * What a step can change, in the order a step is named by: a drawing chosen
 * changes the width and the shapes too, and is called the drawing. Each is
 * its name, the value compared, and the value said.
 */
const CHANGES = [
  ['map type', (w) => w.mapType, (w) => mapType(w.mapType)?.name || ''],
  ['drawing', (w) => w.drawing?.svg, (w) => w.drawing?.name || 'none'],
  ['drawing width', (w) => w.drawingWidthMm, (w) => mm(w.drawingWidthMm)],
  [
    'map size',
    (w) => w.typedSize,
    (w) => (w.typedSize ? `${w.typedSize.w} x ${w.typedSize.h} mm` : ''),
  ],
  [
    'print bed',
    (w) => [w.bedKey, w.custom],
    (w) =>
      w.bedKey === 'custom'
        ? `${w.custom.w} x ${w.custom.d} mm`
        : named(BED_PRESETS, w.bedKey),
  ],
  ['margin', (w) => w.marginMm, (w) => mm(w.marginMm)],
  [
    'title placement',
    (w) => w.titlePlacement,
    (w) => named(TITLE_PLACEMENTS, w.titlePlacement),
  ],
  ['plate name style', (w) => w.idStyle, (w) => named(ID_STYLES, w.idStyle)],
  ['labels', (w) => w.labelStyle, (w) => named(LABEL_STYLES, w.labelStyle)],
  [
    'a wedge with no room on its place',
    (w) => w.wedgePlace,
    (w) => named(WEDGE_PLACES, w.wedgePlace),
  ],
  [
    'braille on tape',
    (w) => w.tapeGrade,
    (w) => named(TAPE_GRADES, w.tapeGrade),
  ],
  [
    'tape channels',
    (w) => w.channelCut,
    (w) => named(CHANNEL_CUTS, w.channelCut),
  ],
  ['trim the empty edges', (w) => w.trim, (w) => (w.trim ? 'on' : 'off')],
  ['symbol set', (w) => w.symbols, (w) => w.symbols?.name || ''],
  ["the map's shapes", (w) => w.plan, () => ''],
];

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * What differs between two kept maps, in words that end on the second one's
 * value ("drawing width → 100 mm"); null when nothing does.
 *
 * @param {object} from
 * @param {object} to
 * @returns {string|null}
 */
export function changeWords(from, to) {
  const change = CHANGES.find(([, value]) => !same(value(from), value(to)));
  if (!change) return null;
  const [name, , said] = change;
  const value = said(to);
  return value ? `${name} → ${value}` : name;
}
