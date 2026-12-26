/**
 * What the line of braille on a display says: a sentence as braille cells, in parts that
 * each fit the line.
 *
 * The cells are liblouis's, and the parts are the rows that a braille card would have, so
 * that a word is not cut where it does not have to be.
 *
 * @license GPL-3.0-or-later
 */

import { BRAILLE_SPACE, layoutBrailleText } from '../braille-wrap.js';

const BLANK = BRAILLE_SPACE.charCodeAt(0);

/**
 * @param {object} parts
 * @param {(text: string) => Promise<{braille: string, inputPos: number[]|null}>} parts.translate
 */
export function createBrailleLine({ translate }) {
  return {
    /**
     * @param {string} text - A sentence
     * @param {number} width - How many cells the line has
     * @returns {Promise<number[][]>} The parts, each of at most that many cells. A cell has
     *   dots 1 to 8 as bits 0 to 7
     */
    async cellsFor(text, width) {
      const { allLines } = await layoutBrailleText({
        text,
        translate,
        cellsPerLine: width,
        rowsPerCard: Infinity,
        splitCards: false,
        maxTotalLines: Infinity,
      });
      return allLines.flatMap(({ braille }) => {
        const cells = [...braille].map((cell) => cell.charCodeAt(0) - BLANK);
        const parts = [];
        // One word can still be longer than a line.
        for (let at = 0; at < cells.length; at += width) {
          parts.push(cells.slice(at, at + width));
        }
        return parts;
      });
    },
  };
}
