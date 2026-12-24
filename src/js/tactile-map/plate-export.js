/**
 * Render every plate: the parameter set each plate renders with, the
 * README that travels with the plates, and the archive's entries. Pure and
 * DOM-free, as project-zip.js is, so a test can assert an archive's
 * contents without a browser; the zip assembly and the render stay in the
 * panel.
 *
 * @license GPL-3.0-or-later
 */

import { svgToDataUrl } from '../svg-text-encoding.js';
import { ringsToPathData } from '../ring-geometry.js';
import { keyLabel } from './key-layout.js';
import { KEY_BED_GAP_MM } from './key-beds.js';
import { plateLevelsSvg, sizeMm, titleLabel } from './plate-tiling.js';
import { levelsSvgFromRings } from './levels-svg.js';
import { plateRows, rowsText } from './sheet.js';
import { leadRows, wedgeRows } from './identifiers.js';
import { TAPE_GRADES, gradeOf } from './tape-cells.js';
import { ATTRIBUTION } from './overpass.js';
import { TRANSIT_STRINGS } from './transit.js';
import { PROTOTYPE_README } from './map-types.js';

/** A11Y: said once in step 5 when the engine cannot load; in the README too. */
export const ENGINE_ESTIMATE_SENTENCE =
  'The braille engine did not load; the channels are sized by an estimate.';

/**
 * The tape a map's labels take, in one sentence: the grade, the labels,
 * their cells and length, and what a switch to the other grade would give.
 *
 * @param {{ grade: string, labels: number, cells: number, lengthMm: number, measured: boolean, tapeWidthMm: number, otherLengthMm?: number|null }} tape
 * @returns {string}
 */
export function tapeSentence(tape) {
  const grade = gradeOf(tape.grade);
  const other = TAPE_GRADES.find((g) => g.key !== grade.key);
  const head = `Label tape: ${grade.said}${tape.measured ? '' : ', sized by an estimate'}.`;
  const n = tape.labels;
  if (!n) return `${head} No labels on the map.`;
  let s =
    `${head} ${n} ${n === 1 ? 'label' : 'labels'}, ${tape.cells} ${tape.cells === 1 ? 'cell' : 'cells'}, ` +
    `about ${Math.round(tape.lengthMm)} mm of ${tape.tapeWidthMm} mm tape`;
  if (tape.otherLengthMm != null) {
    const m = tape.otherLabels;
    s += `; ${other.key === 'g1' ? 'uncontracted' : 'contracted'} would take `;
    s += m
      ? `${m} ${m === 1 ? 'label' : 'labels'}, about ${Math.round(tape.otherLengthMm)} mm`
      : 'no labels';
  }
  return `${s}.`;
}

const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';

/** A levels file with nothing on it: a title plate's, the band alone. */
export const EMPTY_RINGS = () => ({
  level1: [],
  level2: [],
  level3: [],
  here: [],
  channels: [],
  cutouts: [],
  leads: [],
});

/** The tile's own defaults, used when a parameter is not in the state. */
const TILE_DEFAULTS = {
  base: 0.4,
  step: 0.6,
  symbolStep: 0.8,
  levels: 3,
  minWall: 1.2,
};

const num = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

/**
 * A millimeter value as a person reads it: one decimal, two when the value
 * has them (1 -> "1.0", 1.05 -> "1.05").
 * @param {number} value
 * @returns {string}
 */
export function mm(value) {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(Math.round(rounded * 10 * 1000) / 1000)
    ? rounded.toFixed(1)
    : rounded.toFixed(2);
}

/**
 * Which of the map's trimmings a plate carries, so each appears once on a
 * split map: the title on the top-left plate; the north arrow on the
 * top-right plate; a north line on every plate of the top row, since it
 * runs along the whole north edge; no cue when the cue is None. A one-plate
 * map carries both.
 *
 * @param {{ row: number, col: number }} plate - From planPlates
 * @param {{ cols: number }} layout - From planPlates
 * @param {string} northCue - 'Arrow with N', 'North line' or 'None'
 * @returns {{ title: boolean, north: boolean }}
 */
export function plateRoles(plate, layout, northCue) {
  const top = plate.row === 0;
  let north = false;
  if (northCue === 'North line') north = top;
  else if (northCue !== 'None') north = top && plate.col === layout.cols - 1;
  return { title: top && plate.col === 0, north };
}

/**
 * The parameter set each plate renders with: the state's parameters, with
 * the plate's size, its id (under the margin style), whether it draws the
 * title and the north cue, and its levels file as a file value, the same
 * values the plate radio writes.
 *
 * @param {Object} input
 * @param {Object} input.rings - buildLevelRings(...).rings, in the sheet's frame
 * @param {Array<[number, number]>} [input.cones] - Cone centers, sheet mm
 * @param {object[]} [input.marks] - The numbers (identifiers.js), sheet frame
 * @param {Array<[number, number, number, number, string]>} [input.rows] - The
 *   sheet's raised words (sheet.js titleRows), split per plate
 * @param {number|null} [input.sheetH] - The sheet's height, for the rows
 * @param {boolean} [input.titleInside] - Whether the model draws the title
 *   itself on the top-left plate (the title inside the map's face)
 * @param {{ cols: number, plates: Array<{id: string, row: number, col: number}> }} input.layout - From planPlates
 * @param {string} input.idStyle - 'none', 'margin' or 'notches'
 * @param {string} input.northCue - The tile's north_cue value
 * @param {{ mapFileParam: string, widthParam: string, heightParam: string, plateIdParam?: string, plateShowsTitleParam?: string, plateShowsNorthParam?: string, raisedWordsParam?: string }} input.config
 * @param {Object} input.parameters - The state's parameters
 * @returns {Array<{id: string, size: {w: number, h: number}, svg: string, fileName: string, parameters: Object, roles: {title: boolean, north: boolean}}>}
 */
export function plateParameterSets({
  rings,
  cones = [],
  marks = [],
  rows = [],
  sheetH = null,
  titleInside = true,
  layout,
  idStyle,
  northCue,
  config,
  parameters,
}) {
  const last = { col: layout.cols - 1, row: layout.rows - 1 };
  return layout.plates.map((plate) => {
    const out = plateLevelsSvg(rings, plate, { id: idStyle });
    const roles = plateRoles(plate, layout, northCue);
    const fileName = `levels_${plate.id}.svg`;
    const next = {
      ...parameters,
      [config.widthParam]: out.size.w,
      [config.heightParam]: out.size.h,
      [config.mapFileParam]: {
        name: fileName,
        data: svgToDataUrl(out.svg),
        type: 'image/svg+xml',
      },
    };
    if (config.coneMarksParam) {
      next[config.coneMarksParam] = coneRows(cones, plate, {
        lastCol: plate.col === last.col,
        lastRow: plate.row === last.row,
      });
    }
    if (config.numberWedgesParam) {
      next[config.numberWedgesParam] = wedgeRows(marks, plate);
    }
    if (config.leadLinesParam) {
      next[config.leadLinesParam] = leadRows(marks, plate);
    }
    if (config.raisedWordsParam) {
      next[config.raisedWordsParam] = rowsText(
        plateRows(rows, plate, sheetH ?? plate.y + plate.h)
      );
    }
    if (config.plateIdParam) {
      next[config.plateIdParam] = idStyle === 'margin' ? plate.id : '';
    }
    if (config.plateShowsTitleParam) {
      next[config.plateShowsTitleParam] =
        titleInside && roles.title ? 'yes' : 'no';
    }
    if (config.plateShowsNorthParam) {
      next[config.plateShowsNorthParam] = roles.north ? 'yes' : 'no';
    }
    return {
      id: plate.id,
      size: out.size,
      svg: out.svg,
      fileName,
      parameters: next,
      roles,
    };
  });
}

/**
 * The parameter set each title plate renders with: an empty levels file of
 * the plate's size, no cones, no title or north cue of the model's own, and
 * the title's rows that fall on the plate as raised words.
 *
 * @param {Object} input
 * @param {Array<{id: string, x: number, y: number, w: number, h: number}>} input.titlePlates - From planPlates
 * @param {Array<[number, number, number, number, string]>} input.rows - The sheet's raised words
 * @param {number} input.sheetH - The sheet's height
 * @param {{ mapFileParam: string, widthParam: string, heightParam: string, plateIdParam?: string, plateShowsTitleParam?: string, plateShowsNorthParam?: string, raisedWordsParam?: string, coneMarksParam?: string }} input.config
 * @param {Object} input.parameters - The state's parameters, map kind
 * @returns {Array<{id: string, size: {w: number, h: number}, svg: string, fileName: string, parameters: Object, roles: {title: boolean, north: boolean}}>}
 */
export function titlePlateSets({
  titlePlates = [],
  rows,
  sheetH,
  config,
  parameters,
}) {
  return titlePlates.map((plate) => {
    const size = { w: plate.w, h: plate.h };
    const svg = levelsSvgFromRings(EMPTY_RINGS(), size);
    const fileName = `levels_${plate.id}.svg`;
    const next = {
      ...parameters,
      [config.widthParam]: size.w,
      [config.heightParam]: size.h,
      [config.mapFileParam]: {
        name: fileName,
        data: svgToDataUrl(svg),
        type: 'image/svg+xml',
      },
    };
    if (config.coneMarksParam) next[config.coneMarksParam] = '';
    if (config.numberWedgesParam) next[config.numberWedgesParam] = '';
    if (config.leadLinesParam) next[config.leadLinesParam] = '';
    const held = plateRows(rows, plate, sheetH);
    if (config.raisedWordsParam) {
      next[config.raisedWordsParam] = rowsText(held);
    }
    if (config.plateIdParam) next[config.plateIdParam] = '';
    if (config.plateShowsTitleParam) next[config.plateShowsTitleParam] = 'no';
    if (config.plateShowsNorthParam) next[config.plateShowsNorthParam] = 'no';
    return {
      id: plate.id,
      size,
      svg,
      fileName,
      parameters: next,
      roles: { title: false, north: false },
      // No letters reach it: the band's level surface is all it adds.
      blank: held.length === 0,
    };
  });
}

/**
 * The model's cone rows for one plate: "x:y" per cone whose center the
 * plate holds, in tenths of a millimeter from the plate's bottom left (the
 * model's frame, y up; the plan's is y down), rows split by "|". A center
 * on a seam belongs to the plate to its right or below, and the far edge
 * to the last plate, so no cone is printed twice or not at all.
 *
 * @param {Array<[number, number]>} cones - Centers in plan mm
 * @param {{ x: number, y: number, w: number, h: number }} plate
 * @param {{ lastCol?: boolean, lastRow?: boolean }} [edge] - Whether the
 *   plate's far edges are the map's
 * @returns {string}
 */
export function coneRows(
  cones,
  plate,
  { lastCol = true, lastRow = true } = {}
) {
  const inside = (v, lo, span, last) =>
    v >= lo && (last ? v <= lo + span : v < lo + span);
  const tenths = (v) => String(Math.round(v * 10));
  return (cones || [])
    .filter(
      ([x, y]) =>
        inside(x, plate.x, plate.w, lastCol) &&
        inside(y, plate.y, plate.h, lastRow)
    )
    .map(
      ([x, y]) => `${tenths(x - plate.x)}:${tenths(plate.h - (y - plate.y))}`
    )
    .join('|');
}

const GRID_FILLS = {
  level1: '#cfcfcf',
  level2: '#8f8f8f',
  level3: '#3a3a3a',
  here: '#000000',
  leads: '#000000',
};
const round = (v) => Math.round(v * 1000) / 1000;
const GRID_RED = '#c81e1e';
const GRID_BLUE = '#1b6ac9';
const GRID_FONT = 'Liberation Sans, Arial, sans-serif';

const escapeXml = (text) =>
  String(text).replace(
    /[&<>]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]
  );

/**
 * The picture of the plate grid that travels in the zip: the whole map in
 * grays by level, the channels dashed in blue, each plate's rectangle in
 * red with its name, and a caption naming the bed and the layout.
 *
 * @param {Object} input
 * @param {Object} input.rings - buildLevelRings(...).rings
 * @param {{ rows: number, cols: number, plateW: number, plateH: number, plates: Array<{id: string, x: number, y: number, w: number, h: number}> }} input.layout
 * @param {{ w: number, h: number }} input.size - The whole map
 * @param {string} input.bedName
 * @param {object[]} [input.marks] - The numbers (identifiers.js), sheet frame
 * @returns {string} SVG text
 */
export function plateGridSvg({ rings, layout, size, bedName, marks = [] }) {
  const { w, h } = size;
  let body = '';
  for (const level of ['level1', 'level2', 'level3', 'here', 'leads']) {
    const list = rings[level] || [];
    if (list.length) {
      body += `<path d="${ringsToPathData(list, 3)}" fill="${GRID_FILLS[level]}" fill-rule="nonzero"/>`;
    }
  }
  // The whole map's cutouts are the channels cut through: the plates' name
  // notches join that group only when a plate is split off.
  const channels = [...(rings.channels || []), ...(rings.cutouts || [])];
  if (channels.length) {
    body += `<path d="${ringsToPathData(channels, 3)}" fill="none" stroke="${GRID_BLUE}" stroke-width="1.2" stroke-dasharray="4 3"/>`;
  }
  // Each number's box, with its number, where it stands.
  for (const m of marks) {
    const b = m.box;
    body += `<rect x="${b.x0}" y="${b.y0}" width="${round(b.x1 - b.x0)}" height="${round(b.y1 - b.y0)}" fill="none" stroke="#000000" stroke-width="0.8"/>`;
    body += `<text x="${round((b.x0 + b.x1) / 2)}" y="${b.y1 - 2}" font-family="${GRID_FONT}" font-size="8" font-weight="700" text-anchor="middle" fill="#000000">${m.number}</text>`;
  }
  for (const p of [...(layout.titlePlates || []), ...layout.plates]) {
    const name = p.title ? titleLabel(p.id) : p.id;
    body += `<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" fill="none" stroke="${GRID_RED}" stroke-width="2"/>`;
    body += `<text x="${p.x + 8}" y="${p.y + 26}" font-family="${GRID_FONT}" font-size="22" font-weight="700" fill="${GRID_RED}">${escapeXml(name)}</text>`;
  }
  const titles = (layout.titlePlates || []).length;
  const caption =
    `${bedName}: ${layout.rows} x ${layout.cols} plates of ${sizeMm(layout.plateW, layout.plateH)}` +
    (titles
      ? `, and ${titles === 1 ? 'a title plate' : `${titles} title plates`} of ${sizeMm(layout.titlePlates[0].w, layout.titlePlates[0].h)} above`
      : '');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w + 40}" height="${h + 70}" viewBox="-20 -20 ${w + 40} ${h + 70}">` +
    `<rect x="-20" y="-20" width="${w + 40}" height="${h + 70}" fill="#ffffff"/>` +
    `<rect x="0" y="0" width="${w}" height="${h}" fill="#f4f1ea" stroke="#777777" stroke-width="1"/>` +
    body +
    `<text x="0" y="${h + 36}" font-family="${GRID_FONT}" font-size="18" fill="#222222">${escapeXml(caption)}</text>` +
    '</svg>\n'
  );
}

/**
 * The plate's heights from its underside, as the tile computes them: the
 * base, then each level's top.
 *
 * @param {Object} parameters - The state's parameters
 * @returns {{ base: number, tops: number[] }}
 */
export function levelHeights(parameters = {}) {
  const base = num(parameters.base_thickness_mm, TILE_DEFAULTS.base);
  const step = num(parameters.level_step_mm, TILE_DEFAULTS.step);
  const symbolStep = num(parameters.symbol_step_mm, TILE_DEFAULTS.symbolStep);
  const levels = Math.max(
    1,
    Math.min(3, Math.round(num(parameters.levels_used, TILE_DEFAULTS.levels)))
  );
  const baseEff =
    parameters.print_style === 'All printed'
      ? Math.max(base, TILE_DEFAULTS.minWall)
      : base;
  const z1 = baseEff + step;
  const z2 = z1 + symbolStep;
  const z3 = z2 + step;
  return { base: baseEff, tops: [z1, z2, z3].slice(0, levels) };
}

/**
 * What the map is, by its type, for the README's first line; and the
 * credits its data asks to travel with it, for the last lines.
 *
 * @param {{type?: string, place?: string, ratio?: number, from?: string, to?: string, lengthM?: number, journey?: string}} about
 * @returns {{ lead: string|null, credits: string[] }}
 */
export function mapAbout(about = {}) {
  const said = aboutOf(about);
  // A published symbol set's authors are credited last.
  if (about.symbolsCredit) {
    return { ...said, credits: [...said.credits, about.symbolsCredit] };
  }
  return said;
}

function aboutOf(about) {
  const osm = `${ATTRIBUTION}: ${OSM_COPYRIGHT_URL}`;
  if (about.type === 'place') {
    const where = about.place ? ` of ${about.place}` : '';
    const scale = about.ratio ? ` at 1:${about.ratio}` : '';
    return { lead: `A place map${where}${scale}.`, credits: [osm] };
  }
  if (about.type === 'route') {
    let lead = `A route map of a ${about.lengthM} m walk from ${about.from} to ${about.to}.`;
    const credits = [osm];
    if (about.journey) {
      lead += ` The walk is part of a journey by bus and train: ${about.journey}`;
      const words = TRANSIT_STRINGS.attribution.join('').replace(/\.$/, '');
      credits.push(`${words}: ${TRANSIT_STRINGS.sourcesUrl}`);
    }
    return { lead, credits };
  }
  if (about.type === 'drawing') {
    return { lead: 'A map from a drawing.', credits: [] };
  }
  return { lead: null, credits: [] };
}

/**
 * The README that travels with the plates.
 *
 * @param {Object} input
 * @param {string} input.mapName
 * @param {string} input.bedName
 * @param {{ plateW: number, plateH: number, plates: Array<{id: string}> }} input.layout
 * @param {{ w: number, h: number }} input.size - The whole map
 * @param {{ base: number, tops: number[] }} input.heights
 * @param {number} input.tapeWidthMm
 * @param {object} [input.about] - what the map is (`mapAbout`)
 * @param {Array<{id: string, name: string}>} [input.keyPlates] - the key's
 *   pieces in the key's order, each named by its row's words
 * @param {Array<{id: string, pieces: Array<{id: string}>}>} [input.keyBeds] -
 *   the beds the pieces are laid on (key-beds.js `layKeyOnBeds`)
 * @param {string} [input.keyText] - the key as text (map-key.js `keyText`)
 * @param {Array<{id: string, texts: string[]}>} [input.keyTape] - each key
 *   piece's texts to write on label tape, top to bottom
 * @param {string} [input.pdfName] - the PDF in the archive, named first
 * @param {string[]} [input.unspelled] - names the PDF's fonts could not spell
 * @param {number} [input.trimMm] - the margin kept when the sheet was
 *   trimmed to the shapes; nothing when it was not
 * @param {boolean} [input.numbersInMargin] - a side of the margin widened
 *   for the places' numbers standing in it
 * @param {object} [input.tape] - the labels' tape as `tapeSentence` takes
 *   it, with `failed` when the braille engine did not load
 * @param {boolean} [input.labels] - whether the map carries labels, or
 *   channels for them; without any the README speaks of neither
 * @param {boolean} [input.channelsThrough] - the channels cut right through
 *   the plate for tape on the backing board; a recess with a floor when not
 * @returns {string}
 */
export function readmeText({
  mapName,
  bedName,
  layout,
  size,
  heights,
  tapeWidthMm,
  about,
  keyPlates = [],
  keyBeds = [],
  keyText = '',
  keyTape = [],
  pdfName = '',
  unspelled = [],
  trimMm = 0,
  numbersInMargin = false,
  tape = null,
  labels = true,
  channelsThrough = false,
  blankTitles = [],
}) {
  const tapeLists = keyTape.filter((k) => k.texts.length);
  const n = layout.plates.length;
  const ids = layout.plates.map((plate) => plate.id).join(', ');
  const titles = layout.titlePlates || [];
  const titleNote = titles.length
    ? `The title prints on ${titles.length === 1 ? 'a plate of its own' : `${titles.length} plates of its own`}, ` +
      `${titles.map((p) => titleLabel(p.id)).join(', ')}, ${sizeMm(titles[0].w, titles[0].h)}, above row A. `
    : '';
  const blanks = blankTitles.filter((id) => titles.some((p) => p.id === id));
  const them = blanks.length === 1 ? 'it' : 'them';
  const blankNote = blanks.length
    ? `${blanks.map(titleLabel).join(' and ')} ${blanks.length === 1 ? 'carries' : 'carry'} no letters: ` +
      `print ${them} to keep the band level, or leave ${them} off. `
    : '';
  const { lead, credits } = mapAbout(about);
  return (
    `${PROTOTYPE_README}\n\n` +
    (pdfName
      ? labels
        ? `${pdfName} shows where each label goes, with its text, for assembly and labeling.\n`
        : `${pdfName} shows the map with its places named, for assembly.\n`
      : '') +
    (lead ? `${lead}\n` : '') +
    `${mapName}: ${n} ${n === 1 ? 'plate' : 'plates'} for a ${bedName} bed, ` +
    `each ${sizeMm(layout.plateW, layout.plateH)}` +
    (trimMm
      ? `, trimmed to the shapes with a ${trimMm} mm margin${numbersInMargin ? ', wider at the sides that hold numbers' : ''}. `
      : '. ') +
    `Print one of each: ${ids}. ` +
    titleNote +
    blankNote +
    'Lay them out as the grid reads, row A at the top, column 1 at the left, ' +
    `and glue them edge to edge onto a backing board of ${sizeMm(size.w, size.h)}. ` +
    `Levels, measured from the underside: base ${mm(heights.base)} mm, ` +
    `then ${heights.tops.map(mm).join(', ')} mm. ` +
    (labels
      ? `Label channels take ${tapeWidthMm} mm tape, ` +
        (channelsThrough
          ? 'cut right through the plate so the tape lies on the backing board. '
          : 'a recess with a floor under the tape so it sits nearly flush. ')
      : '') +
    (tape ? `${tapeSentence(tape)} ` : '') +
    (tape?.failed ? `${ENGINE_ESTIMATE_SENTENCE} ` : '') +
    'The picture plate_grid.svg shows the layout.\n' +
    keyBedsText(keyPlates, keyBeds) +
    credits.map((line) => `${line}\n`).join('') +
    (keyText ? `\n${keyText}` : '') +
    (tapeLists.length ? '\n' : '') +
    tapeLists
      .map(
        (k) =>
          `${keyLabel(k.id)} piece, label tape top to bottom:\n` +
          k.texts.map((t) => `- ${t}\n`).join('')
      )
      .join('') +
    (unspelled.length
      ? `\nNames the PDF could not spell: ${unspelled.join('; ')}\n`
      : '')
  );
}

/**
 * The key's pieces in the README: each row with its bed, in the order to lay
 * them, then each bed's pieces from the front, each row left to right, so a
 * piece is found by where it stands. A11Y.
 *
 * @param {Array<{id: string, name: string}>} keyPlates - in the key's order
 * @param {Array<{id: string, pieces: Array<{id: string}>}>} keyBeds
 * @returns {string}
 */
function keyBedsText(keyPlates, keyBeds) {
  const n = keyPlates.length;
  if (!n) return '';
  if (n === 1) {
    return (
      `The key prints as one piece on one bed (${keyBeds[0].id}); read it before the map:\n` +
      `- ${keyLabel(keyPlates[0].id)}: ${keyPlates[0].name}\n`
    );
  }
  const m = keyBeds.length;
  const bedOf = new Map();
  keyBeds.forEach((bed, i) => {
    for (const piece of bed.pieces) bedOf.set(piece.id, i + 1);
  });
  const range =
    m === 1 ? keyBeds[0].id : `${keyBeds[0].id} to ${keyBeds[m - 1].id}`;
  return (
    `The key prints as ${n} pieces on ${m === 1 ? 'one bed' : `${m} beds`}, one file a bed (${range}), ` +
    `each piece ${KEY_BED_GAP_MM} mm from the next; read it before the map. ` +
    'Lay the pieces in this order, the first farthest from the reader:\n' +
    keyPlates
      .map((p) => `- ${keyLabel(p.id)}, bed ${bedOf.get(p.id)}: ${p.name}\n`)
      .join('') +
    'On each bed the pieces stand in rows from the front, each row left to right:\n' +
    keyBeds
      .map(
        (bed, i) =>
          `- Bed ${i + 1}: ${bed.pieces.map((p) => keyLabel(p.id)).join(', ')}\n`
      )
      .join('')
  );
}

/**
 * The archive's entries: a mesh per rendered plate, the plan, a levels file
 * per plate of the layout (rendered or not), the plate grid picture and
 * the README.
 *
 * @param {Object} input
 * @param {string} input.stem - The project's file name stem
 * @param {string} input.extension - '.stl' or '.3mf', with the dot
 * @param {Array<{id: string, bytes: ArrayBuffer|Uint8Array}>} input.rendered
 * @param {Array<{id: string, svg: string}>} input.sets - Every plate's set
 * @param {Object} input.plan
 * @param {string} input.readme
 * @param {string} input.grid - plateGridSvg(...)
 * @param {Uint8Array} [input.pdf] - the map's PDF, as map_print.pdf
 * @returns {Array<{name: string, data: string|ArrayBuffer|Uint8Array}>}
 */
export function archiveEntries({
  stem,
  extension,
  rendered,
  sets,
  plan,
  readme,
  grid,
  pdf = null,
}) {
  const entries = rendered.map((plate) => ({
    name: `${stem}_${plate.id}${extension}`,
    data: plate.bytes,
  }));
  entries.push({ name: 'map_plan.json', data: JSON.stringify(plan, null, 2) });
  for (const set of sets) {
    entries.push({ name: `levels_${set.id}.svg`, data: set.svg });
  }
  entries.push({ name: 'plate_grid.svg', data: grid });
  if (pdf) entries.push({ name: PDF_NAME, data: pdf });
  entries.push({ name: 'README.txt', data: readme });
  return entries;
}

/** The map's PDF in the archive. */
export const PDF_NAME = 'map_print.pdf';
