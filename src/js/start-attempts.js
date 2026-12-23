/**
 * How many starts of the engine in a row never ended. A page that dies in
 * its start leaves one behind, and so does a person who reloads or goes back
 * while the engine is still coming down, so one alone says nothing.
 *
 * @license GPL-3.0-or-later
 */

import {
  STORAGE_KEY_WASM_INIT_COMPLETED,
  STORAGE_KEY_WASM_INIT_STARTED,
  safeGetItem,
  safeSetItem,
} from './storage-keys.js';

/** Unfinished starts in a row before a visit opens with careful settings. */
const STARTS_BEFORE_RECOVERY = 2;

/** @returns {number} */
function unfinishedStarts() {
  if (safeGetItem(STORAGE_KEY_WASM_INIT_COMPLETED) === 'true') return 0;
  const kept = safeGetItem(STORAGE_KEY_WASM_INIT_STARTED);
  // Earlier versions kept the word rather than a count.
  if (kept === 'true') return 1;
  return Number.parseInt(kept, 10) || 0;
}

/** @returns {boolean} Whether this visit should open in recovery mode */
export function startsKeepFailing() {
  return unfinishedStarts() >= STARTS_BEFORE_RECOVERY;
}

export function noteEngineStarting() {
  safeSetItem(STORAGE_KEY_WASM_INIT_STARTED, String(unfinishedStarts() + 1));
  safeSetItem(STORAGE_KEY_WASM_INIT_COMPLETED, 'false');
}

export function noteEngineStarted() {
  safeSetItem(STORAGE_KEY_WASM_INIT_COMPLETED, 'true');
}
