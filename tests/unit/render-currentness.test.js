/**
 * Whether a generated file still belongs to the design as it stands.
 * @license GPL-3.0-or-later
 */
import { describe, it, expect } from 'vitest';
import { isOutputCurrent } from '../../src/js/render-currentness.js';

const made = {
  data: new Uint8Array([1, 2, 3]),
  format: 'obj',
  paramsHash: '{"w":1}',
  inputsRevision: 4,
};
const now = { format: 'obj', paramsHash: '{"w":1}', inputsRevision: 4 };

describe('isOutputCurrent', () => {
  it('is current for the same format, values and inputs', () => {
    expect(isOutputCurrent(made, now)).toBe(true);
  });

  it('reads a missing format as STL, and compares formats without case', () => {
    expect(
      isOutputCurrent({ ...made, format: undefined }, { ...now, format: 'stl' })
    ).toBe(true);
    expect(isOutputCurrent({ ...made, format: 'OBJ' }, now)).toBe(true);
  });

  it('is not current once the source, files or libraries moved on', () => {
    expect(isOutputCurrent(made, { ...now, inputsRevision: 5 })).toBe(false);
  });

  it('is not current for other values or another format', () => {
    expect(isOutputCurrent(made, { ...now, paramsHash: '{"w":2}' })).toBe(
      false
    );
    expect(isOutputCurrent(made, { ...now, format: 'off' })).toBe(false);
  });

  it('is not current for another export quality', () => {
    const low = { ...made, quality: 'standard-export-low' };
    expect(isOutputCurrent(low, { ...now, quality: 'standard-export-low' })).toBe(
      true
    );
    expect(isOutputCurrent(low, { ...now, quality: 'standard-export-high' })).toBe(
      false
    );
    expect(isOutputCurrent(low, now)).toBe(false);
  });

  it('is never current without data or without the inputs it was made from', () => {
    expect(isOutputCurrent(null, now)).toBe(false);
    expect(isOutputCurrent({ ...made, data: null }, now)).toBe(false);
    expect(isOutputCurrent({ ...made, inputsRevision: undefined }, now)).toBe(
      false
    );
  });
});
