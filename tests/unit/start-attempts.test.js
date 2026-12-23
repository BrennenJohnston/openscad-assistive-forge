/**
 * One start that never ended is a reload; two in a row are a crash.
 * @license GPL-3.0-or-later
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  noteEngineStarted,
  noteEngineStarting,
  startsKeepFailing,
} from '../../src/js/start-attempts.js';
import {
  STORAGE_KEY_WASM_INIT_COMPLETED,
  STORAGE_KEY_WASM_INIT_STARTED,
} from '../../src/js/storage-keys.js';

describe('starts of the engine that never ended', () => {
  beforeEach(() => localStorage.clear());

  it('is not failing on a first visit, nor after one such start', () => {
    expect(startsKeepFailing()).toBe(false);
    noteEngineStarting();
    expect(startsKeepFailing()).toBe(false);
  });

  it('is failing after two in a row, and until one ends', () => {
    noteEngineStarting();
    noteEngineStarting();
    expect(startsKeepFailing()).toBe(true);
    noteEngineStarting();
    expect(startsKeepFailing()).toBe(true);
    noteEngineStarted();
    expect(startsKeepFailing()).toBe(false);
  });

  it('counts from none after a start that ended', () => {
    noteEngineStarting();
    noteEngineStarted();
    noteEngineStarting();
    expect(startsKeepFailing()).toBe(false);
  });

  it('counts the mark an earlier version left as one', () => {
    localStorage.setItem(STORAGE_KEY_WASM_INIT_STARTED, 'true');
    localStorage.removeItem(STORAGE_KEY_WASM_INIT_COMPLETED);
    expect(startsKeepFailing()).toBe(false);
    noteEngineStarting();
    expect(startsKeepFailing()).toBe(true);
  });
});
