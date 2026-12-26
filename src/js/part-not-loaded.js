/**
 * A code file of the app that did not load: after an update the host no
 * longer has the file an open page asks for, or the connection dropped. A
 * page keeps that failure for its life, so the way back is a reload, and
 * each place says what the failure stopped, never the browser's words with
 * the file's address.
 *
 * @license GPL-3.0-or-later
 */

/** A code file that did not load, in the words of Chromium, Firefox and Safari. */
const MODULE_NOT_LOADED =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i;

/**
 * The code a worker's file failed to load with. The browser reports that
 * failure as a bare error event, with no words to match.
 */
export const PART_NOT_LOADED = 'PART_NOT_LOADED';

/**
 * Whether a worker's error event says its file did not load. A script that
 * loaded and then failed sends an ErrorEvent, with its message.
 * @param {Event} event
 * @returns {boolean}
 */
export function workerDidNotLoad(event) {
  return typeof ErrorEvent === 'function' && !(event instanceof ErrorEvent);
}

/** Whether a fault is a code file of the app that did not load. */
export function partDidNotLoad(error) {
  return (
    error?.code === PART_NOT_LOADED ||
    MODULE_NOT_LOADED.test(error?.message || String(error))
  );
}

/**
 * A11Y: a code file of the app did not load, and what that stopped.
 * @param {string} stopped - from NOT_DONE, or a place's own
 * @returns {string}
 */
export const partNotLoaded = (stopped) =>
  `Part of the app did not load, so ${stopped}. Check your connection, then reload the page.`;

/**
 * A fault in the words a person reads: a code file that did not load says
 * what it stopped; any other fault as it is.
 * @param {unknown} error
 * @param {string} stopped
 * @returns {string}
 */
export function failedSentence(error, stopped) {
  return partDidNotLoad(error)
    ? partNotLoaded(stopped)
    : error?.message || String(error);
}

/** A11Y: what a code file that did not load stopped, outside the map maker. */
export const NOT_DONE = Object.freeze({
  drawingEditor: 'the drawing editor did not open',
  read: (name) => `${name} was not read`,
  converted: (name) => `${name} was not converted`,
  retraced: 'the picture was not traced again',
  cropped: 'the drawing was not cropped',
  saved: (name) => `${name} was not saved`,
  stencilSet: 'the stencil set was not exported',
  stencilPlates: 'the stencil plates were not made',
  archive: 'the project archive was not downloaded',
  opened: (name) => `${name} was not opened`,
  backup: 'the backup was not made',
  exported: (project) => `${project} was not exported`,
  backupRead: 'the backup was not read',
  linkedDrawing: 'the drawing from the link was not opened',
  mapMaker: 'the map maker did not open',
  valuesNote: 'the note about changed values is not shown',
  preview: 'the preview was not made',
  fileMade: 'the file was not made',
  braille: 'the text was not translated to braille',
  dotDisplay: 'the braille dot display is not available',
});
