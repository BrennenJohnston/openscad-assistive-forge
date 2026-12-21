/**
 * A braille engine failure in the words a person reads: the engine did not
 * start, or it ran and refused this text. The engine's own error goes to the
 * console; the codes are set where the failure happened, in
 * braille-translator.js, never read from its words.
 *
 * @license GPL-3.0-or-later
 */

import { NOT_DONE, partDidNotLoad, partNotLoaded } from './part-not-loaded.js';

/** The engine did not start, or stopped answering. */
export const BRAILLE_ENGINE_DOWN = 'BRAILLE_ENGINE_DOWN';
/** The engine ran, and refused this text or braille. */
export const BRAILLE_TEXT_FAILED = 'BRAILLE_TEXT_FAILED';

/**
 * A11Y: a braille engine failure in plain words; the engine's own error
 * goes to the console. Null for a fault that is not the engine's.
 * @param {unknown} error
 * @param {'toBraille'|'toText'} way
 * @returns {string|null}
 */
export function engineFailedSentence(error, way) {
  const toBraille = way === 'toBraille';
  if (toBraille && partDidNotLoad(error)) {
    return partNotLoaded(NOT_DONE.braille);
  }
  if (error?.code === BRAILLE_ENGINE_DOWN || partDidNotLoad(error)) {
    return toBraille
      ? 'The braille engine did not start, so the text was not translated to braille. Reload the page to try again.'
      : 'The braille engine did not start, so the braille was not translated to text. Reload the page to try again.';
  }
  if (error?.code === BRAILLE_TEXT_FAILED) {
    return toBraille
      ? 'The braille engine could not translate this text, so it was not translated to braille. Change the text or choose another braille table.'
      : 'The braille engine could not translate this braille back to text. Change the braille or choose another braille table.';
  }
  return null;
}
