/**
 * What belongs to one press on a control, and so to one step of Undo.
 * @license GPL-3.0-or-later
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { continuesPress, watchPresses } from '../../src/js/held-change.js';

describe('changes made by one press', () => {
  let input;
  const fire = (type, init = {}) =>
    input.dispatchEvent(
      Object.assign(new Event(type, { bubbles: true }), init)
    );

  beforeEach(() => {
    document.body.innerHTML = '<div id="controls"><input type="range" /></div>';
    watchPresses(document.getElementById('controls'));
    input = document.querySelector('input');
    fire('keyup');
  });

  it('a drag is one, and the next drag another', () => {
    fire('pointerdown');
    expect(continuesPress('width')).toBe(false);
    expect(continuesPress('width')).toBe(true);
    expect(continuesPress('width')).toBe(true);
    fire('pointerup');
    fire('pointerdown');
    expect(continuesPress('width')).toBe(false);
  });

  it('a held key is one, and each press of its own another', () => {
    fire('keydown', { repeat: false });
    expect(continuesPress('width')).toBe(false);
    fire('keydown', { repeat: true });
    expect(continuesPress('width')).toBe(true);
    fire('keyup');
    fire('keydown', { repeat: false });
    expect(continuesPress('width')).toBe(false);
  });

  it('another control changed in the same press is a step of its own', () => {
    fire('pointerdown');
    expect(continuesPress('width')).toBe(false);
    expect(continuesPress('height')).toBe(false);
    expect(continuesPress('height')).toBe(true);
  });

  it('a change with nothing held is always a step of its own', () => {
    expect(continuesPress('width')).toBe(false);
    expect(continuesPress('width')).toBe(false);
  });
});
