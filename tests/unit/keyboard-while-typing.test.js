/**
 * Shortcuts pressed while the cursor is in a text field or the code editor.
 * @license GPL-3.0-or-later
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeyboardConfig } from '../../src/js/keyboard-config.js';

describe('shortcuts pressed while typing', () => {
  let kb;
  const press = (selector, init) => {
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      ...init,
    });
    document.querySelector(selector).dispatchEvent(event);
    return event;
  };

  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = `
      <input id="field" type="text" />
      <div class="cm-editor"><textarea id="code"></textarea></div>
      <div role="dialog" aria-modal="true"><input id="asked" type="text" />
        <div id="paramPanel"><input id="drawer" type="text" /></div></div>`;
    kb = new KeyboardConfig();
    kb.init();
  });
  afterEach(() => kb.destroy());

  it.each([
    ['preview', { key: 'F5' }],
    ['render', { key: 'F6' }],
    ['reloadAndPreview', { key: 'F4' }],
    ['download', { key: 'F7' }],
    ['saveFile', { key: 's', ctrlKey: true }],
  ])('%s runs from a field, the code and the Customizer drawer', (action, init) => {
    const ran = vi.fn();
    kb.on(action, ran);
    for (const place of ['#field', '#code', '#drawer']) {
      expect(press(place, init).defaultPrevented, place).toBe(true);
    }
    expect(ran).toHaveBeenCalledTimes(3);
  });

  it('leaves the other shortcuts to the field', () => {
    const undo = vi.fn();
    kb.on('undo', undo);
    expect(press('#field', { key: 'z', ctrlKey: true }).defaultPrevented).toBe(
      false
    );
    expect(undo).not.toHaveBeenCalled();
  });

  it('never takes a key that writes, even one chosen for such an action', () => {
    const preview = vi.fn();
    kb.on('preview', preview);
    kb.shortcuts.preview = { key: 'p', description: 'Preview' };
    expect(press('#field', { key: 'p' }).defaultPrevented).toBe(false);
    expect(preview).not.toHaveBeenCalled();
  });

  it('does not run in a dialog, nor on a key the editor has used', () => {
    const save = vi.fn();
    kb.on('saveFile', save);
    press('#asked', { key: 's', ctrlKey: true });
    document
      .querySelector('#code')
      .addEventListener('keydown', (e) => e.preventDefault());
    press('#code', { key: 's', ctrlKey: true });
    expect(save).not.toHaveBeenCalled();
  });

  it('applies what was typed in the field first, and keeps the cursor there', () => {
    const field = document.querySelector('#field');
    const order = [];
    field.addEventListener('blur', () => order.push('applied'));
    kb.on('preview', () => order.push('preview'));
    field.focus();
    press('#field', { key: 'F5' });
    expect(order).toEqual(['applied', 'preview']);
    expect(document.activeElement).toBe(field);
  });
});
