/**
 * The map's PDF, for the transcriber and the assembler: the map with its
 * plates on the first page, then each plate at full size with every label
 * channel drawn and the text its tape will carry printed in it, then the
 * labels as a list, then the key. Laid under a printed plate, a plate's
 * page shows where every tape goes; read beside it, the list says what
 * each tape says.
 *
 * Built from the same data as the map paper (map-paper.js), drawn with the
 * writer in pdf-writer.js. The page is paper: white, black ink; the plate's
 * levels and channels take the editor's colors, handed in from the tokens.
 *
 * @license GPL-3.0-or-later
 */

import { PdfWriter, textWidthMm } from './pdf-writer.js';
import { THROUGH_DASH_MM, THROUGH_GAP_MM, leaderEnd } from './map-paper.js';
import { LETTER_SPACING } from './key-layout.js';
import { signRowWidthMm } from '../sign-letter-metrics.js';
import { wedgeDots } from './identifiers.js';
import { sizeMm } from './plate-tiling.js';

/** The papers offered, sideways, the first the default. */
export const PAPER_SIZES = Object.freeze([
  { key: 'letter', name: 'Letter', w: 279.4, h: 215.9 },
  { key: 'a4', name: 'A4', w: 297, h: 210 },
]);

/** Clear of the page's edges on every side (mm); the page headings sit in it. */
export const PDF_MARGIN_MM = 10;

const INK = [0, 0, 0];
const FAINT = [0.45, 0.45, 0.45];
const SEAM = [0.8, 0.1, 0.1];
const HEADING_PT = 12;
const BODY_PT = 9;
const NAME_PT = 8;
const LINE_MM = 5;
/** Liberation Sans' capital stands about 0.72 of the size; Helvetica's alike. */
const CAP_OF_SIZE = 0.72;
const PT_OF_MM = 72 / 25.4;
const EDGE_CLEARANCE_MM = 9.525;
const TITLE_LETTER_MM = 16;
const CHANNEL_END_MM = 2;

/** A token's value as the writer's color; anything but a hex reads as ink. */
function colorOf(value) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(value || '').trim());
  if (!m) return INK;
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}

/**
 * One plate (or the whole map) drawn at `scale` with its top left at
 * (x, y): the outline, the levels, the channels with their texts, the
 * names, a key plate's raised words, the title, and the plate seams when
 * a layout is given.
 */
function drawPlate(w, data, { x, y, scale, colors, seams }) {
  const s = scale;
  // The names shrink with a drawing drawn small (the whole map on one
  // page), to 5 pt at the least, so they keep the room they keep on the
  // paper instead of running over one another.
  const namePt = Math.max(5, NAME_PT * s);
  const px = (v) => x + v * s;
  const py = (v) => y + v * s;
  const map = (rings) =>
    (rings || []).map((ring) => ring.map((p) => ({ x: px(p.x), y: py(p.y) })));
  w.rect(x, y, data.size.w * s, data.size.h * s, {
    stroke: FAINT,
    widthMm: 0.3,
  });
  for (const [key, token] of [
    ['level1', colors.level1],
    ['level2', colors.level2],
    ['level3', colors.level3],
    ['here', null],
    ['leads', null],
  ]) {
    w.polygons(map(data.rings?.[key]), {
      fill: token ? colorOf(token) : INK,
    });
  }
  const channel = colorOf(colors.channel);
  for (const ch of data.channels || []) {
    const [cx, cy] = ch.at;
    const rw = (ch.vertical ? ch.across : ch.length) * s;
    const rh = (ch.vertical ? ch.length : ch.across) * s;
    const x0 = px(cx) - rw / 2;
    const y0 = py(cy) - rh / 2;
    if (data.channelsThrough) {
      // A channel cut right through: its white, then a dashed edge, the
      // same sign the paper draws (the writer dashes lines, not boxes).
      w.rect(x0, y0, rw, rh, { stroke: null, fill: [1, 1, 1] });
      const corners = [
        [x0, y0],
        [x0 + rw, y0],
        [x0 + rw, y0 + rh],
        [x0, y0 + rh],
      ];
      corners.forEach(([ax, ay], i) => {
        const [bx, by] = corners[(i + 1) % 4];
        w.line(ax, ay, bx, by, {
          stroke: channel,
          widthMm: 0.4,
          dash: [THROUGH_DASH_MM, THROUGH_GAP_MM],
        });
      });
    } else {
      w.rect(x0, y0, rw, rh, {
        stroke: channel,
        fill: [1, 1, 1],
        widthMm: 0.4,
      });
    }
    if (ch.text) {
      const room = Math.max(1, (ch.length - 2 * CHANNEL_END_MM) * s);
      let pt = namePt;
      while (pt > 4 && textWidthMm(ch.text, pt) > room) pt -= 0.5;
      w.text(px(cx), py(cy) + (pt / PT_OF_MM) * 0.35, pt, ch.text, {
        align: 'center',
        color: INK,
      });
    }
  }
  for (const t of data.texts || []) {
    if (Array.isArray(t.from)) {
      // A name moved off its thing points back to it.
      const [ex, ey] = leaderEnd(t);
      w.line(px(t.from[0]), py(t.from[1]), px(ex), py(ey), {
        stroke: FAINT,
        widthMm: 0.3,
      });
    }
    w.text(
      px(t.at[0]),
      py(t.at[1]) + (namePt / PT_OF_MM) * 0.35,
      namePt,
      t.text,
      {
        align: 'center',
        color: INK,
      }
    );
  }
  // A wedge from above, its braille laid flat on it.
  for (const m of data.marks || []) {
    if (!m.wedge) continue;
    const { x: wx, y: wy, w: ww, depth } = m.wedge;
    w.rect(px(wx - ww / 2), py(wy - depth), ww * s, depth * s, {
      stroke: INK,
      fill: [1, 1, 1],
      widthMm: 0.3,
    });
    for (const [dx, dy] of wedgeDots(m.wedge)) {
      w.circle(px(dx), py(dy), 0.6 * s);
    }
  }
  for (const r of data.words || []) {
    const text = String(r.text);
    if (text.length > 1 && text[0] === '#') {
      // A number, bold and centered on its place, as the model raises it.
      w.text(
        px(r.x),
        py(r.y),
        (r.h / CAP_OF_SIZE) * s * PT_OF_MM,
        text.slice(1),
        {
          align: 'center',
          bold: true,
          color: INK,
        }
      );
      continue;
    }
    // At the width the model prints the row (the sign's measure), so a
    // letter falls on the page where it falls on the plate.
    w.text(px(r.x), py(r.y), (r.h / CAP_OF_SIZE) * s * PT_OF_MM, r.text, {
      color: INK,
      widthMm:
        signRowWidthMm(String(r.text), {
          charHeightMm: r.h,
          letterSpacing: LETTER_SPACING,
        }) * s,
    });
  }
  if (data.title) {
    w.text(
      px(EDGE_CLEARANCE_MM),
      py(EDGE_CLEARANCE_MM + TITLE_LETTER_MM),
      (TITLE_LETTER_MM / CAP_OF_SIZE) * s * PT_OF_MM,
      String(data.title).toUpperCase(),
      { bold: true, color: INK }
    );
  }
  for (const p of seams || []) {
    w.rect(px(p.x), py(p.y), p.w * s, p.h * s, { stroke: SEAM, widthMm: 0.5 });
    w.text(px(p.x) + 2, py(p.y) + 5, BODY_PT, p.id, {
      bold: true,
      color: SEAM,
    });
  }
}

/** A braille cell on tape: its pitch, its dots' spacing and their ink. */
const CELL_MM = 6.2;
const DOT_PITCH_MM = 2.5;
const DOT_R_MM = 0.75;
/** A row of braille dots with the gap under it. */
const BRAILLE_ROW_MM = 9;

/**
 * A braille string as dots, at the labeler's pitch, so a strip of tape laid
 * on the page lines up with it: dots 1 to 3 down the left of each cell,
 * 4 to 6 down the right (the Unicode cell's six low bits).
 */
function writeBraille(w, x, y, braille) {
  let cx = x;
  for (const ch of braille) {
    const bits = (ch.codePointAt(0) - 0x2800) & 0x3f;
    for (let d = 0; d < 6; d++) {
      if (!(bits & (1 << d))) continue;
      const col = d < 3 ? 0 : 1;
      const row = d % 3;
      w.circle(
        cx + DOT_PITCH_MM / 2 + col * DOT_PITCH_MM,
        y + DOT_PITCH_MM / 2 + row * DOT_PITCH_MM,
        DOT_R_MM
      );
    }
    cx += CELL_MM;
  }
}

/**
 * Lines of text down a page, a new page when the first runs out. A line
 * may be `{ text, braille }`: its braille is drawn as dots under the text.
 */
function writeLines(w, size, heading, lines) {
  const bottom = size.h - PDF_MARGIN_MM;
  let y = PDF_MARGIN_MM + 6;
  const start = () => {
    w.page(size.w, size.h);
    w.text(PDF_MARGIN_MM, 7, HEADING_PT, heading, { bold: true });
    y = PDF_MARGIN_MM + 6;
  };
  start();
  for (const line of lines) {
    const text = typeof line === 'string' ? line : line.text;
    const braille = typeof line === 'string' ? '' : line.braille || '';
    const tall = LINE_MM + (braille ? BRAILLE_ROW_MM : 0);
    if (y + tall > bottom + LINE_MM) start();
    w.text(PDF_MARGIN_MM, y, BODY_PT, text);
    y += LINE_MM;
    if (braille) {
      writeBraille(w, PDF_MARGIN_MM, y - 2, braille);
      y += BRAILLE_ROW_MM;
    }
  }
}

/**
 * The PDF.
 *
 * @param {object} input
 * @param {string} input.mapName
 * @param {string} [input.lead] - What the map is, the README's first sentence
 * @param {string} [input.paper] - A PAPER_SIZES key
 * @param {object} input.whole - The whole map's paper data: rings, size, texts, channels, title
 * @param {Array<object>} input.plates - Each plate's paper data with its id (the key plates among them)
 * @param {{ plates: Array<{id: string, x: number, y: number, w: number, h: number}> }} [input.layout]
 * @param {string[]} [input.keyLines] - The key as text, line by line
 * @param {Array<{text: string, cells: number, name: string, lengthMm: number, braille?: string}>} [input.labels] -
 *   each with its braille when the tape was measured, drawn as dots
 * @param {number} [input.tapeWidthMm]
 * @param {string} [input.tapeLine] - the labels' tape in a sentence (plate-export.js `tapeSentence`)
 * @param {Record<string, string>} input.colors - The paper's token values
 * @returns {{ bytes: Uint8Array, pages: number, unspelled: string[] }}
 */
export function mapPdf({
  mapName,
  lead = '',
  paper = PAPER_SIZES[0].key,
  whole,
  plates = [],
  layout = null,
  keyLines = [],
  labels = [],
  tapeWidthMm = 0,
  tapeLine = '',
  colors = {},
}) {
  const size = PAPER_SIZES.find((p) => p.key === paper) || PAPER_SIZES[0];
  const w = new PdfWriter();
  const M = PDF_MARGIN_MM;

  // The map and its plates.
  w.page(size.w, size.h);
  w.text(M, 6, HEADING_PT, mapName, { bold: true });
  if (lead) w.text(M, 10.5, 7, lead, { color: FAINT });
  // The whole map's size and its pieces, as each plate's page says its own.
  const sizeAt = lead ? 14.5 : 10.5;
  const top = sizeAt + 4;
  const scale = Math.min(
    (size.w - 2 * M) / whole.size.w,
    (size.h - top - M) / whole.size.h,
    1
  );
  const pieces = layout?.plates?.length || 1;
  w.text(
    M,
    sizeAt,
    BODY_PT,
    `The whole map, ${sizeMm(whole.size.w, whole.size.h)}, in ${pieces === 1 ? 'one plate' : `${pieces} plates`}, ${scale >= 1 ? 'at full size' : `scaled to ${Math.round(scale * 100)} %`}`,
    // In ink: the faint lead's color would carry on into it.
    { color: INK }
  );
  drawPlate(w, whole, { x: M, y: top, scale, colors, seams: layout?.plates });

  // Each plate at full size when the paper holds it.
  for (const plate of plates) {
    w.page(size.w, size.h);
    const fits =
      plate.size.w + 2 * M <= size.w && plate.size.h + 2 * M <= size.h;
    const s = fits
      ? 1
      : Math.min(
          (size.w - 2 * M) / plate.size.w,
          (size.h - 2 * M) / plate.size.h
        );
    const how = fits ? 'at full size' : `scaled to ${Math.round(s * 100)} %`;
    w.text(
      M,
      7,
      BODY_PT,
      `Plate ${plate.id}, ${sizeMm(plate.size.w, plate.size.h)}, ${how}${plate.blank ? ', no letters' : ''}`,
      { bold: true }
    );
    drawPlate(w, plate, { x: M, y: M, scale: s, colors });
  }

  // The labels, each with its braille as dots when the tape was measured,
  // then the key.
  const labelLines = [
    tapeLine,
    tapeWidthMm
      ? `Label tape ${tapeWidthMm} mm wide; each channel is its label's cells at 6.2 mm plus 4 mm at each end.`
      : '',
    ...labels.map((l) => ({
      text: `${l.text}: ${l.cells} ${l.cells === 1 ? 'cell' : 'cells'}, a channel ${l.lengthMm} mm long, ${l.inside ? 'in' : 'beside'} ${l.name}`,
      braille: l.braille || '',
    })),
  ].filter((line) => line !== '');
  writeLines(
    w,
    size,
    'Labels',
    labelLines.length ? labelLines : ['No labels on this map.']
  );
  const key = keyLines.filter((line, i) => !(i === 0 && line === 'Key'));
  writeLines(w, size, 'Key', key.length ? key : ['No key.']);

  return { bytes: w.save(), pages: w.pageCount(), unspelled: w.unspelled() };
}
