/**
 * The Save prompt as it opens: focus moves into it once, onto the project's
 * name, so a screen reader names the dialog once. Two moves in the same
 * moment (the close button, then the name) had NVDA say the dialog's name
 * twice before the field.
 *
 * @license GPL-3.0-or-later
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { initSavedProjectsUI, nameForCopy } from '../../src/js/saved-projects-ui.js';

describe('the Save prompt', () => {
  let moves;
  const record = (e) => moves.push(e.target);

  afterEach(() => {
    document.removeEventListener('focusin', record, true);
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('moves focus into itself once, onto the name, and is named once', () => {
    // Drawn, as in a browser: the focus trap only lands on a control with a
    // box, and this test page lays nothing out.
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}]);
    const ui = initSavedProjectsUI({
      showConfirmDialog: vi.fn(),
      showProcessingOverlay: vi.fn(),
      handleFile: vi.fn(),
      updateStatus: vi.fn(),
      updateCompanionSaveButton: vi.fn(),
      downloadSingleProject: vi.fn(),
      setCurrentSavedProjectId: vi.fn(),
    });
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    moves = [];
    document.addEventListener('focusin', record, true);

    ui.showSaveProjectPrompt({
      uploadedFile: { name: 'box.scad', content: 'cube(1);' },
    });

    const dialog = document.querySelector('.save-project-modal');
    const name = document.getElementById('saveProjectName');
    expect(moves.filter((el) => dialog.contains(el))).toEqual([name]);
    expect(document.activeElement).toBe(name);
    expect(dialog.getAttribute('aria-labelledby')).toBe('saveProjectTitle');
    expect(dialog.hasAttribute('aria-label')).toBe(false);
    expect(dialog.hasAttribute('title')).toBe(false);
  });

  it('says Not now only when the app asks by itself', () => {
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}]);
    const ui = initSavedProjectsUI({
      showConfirmDialog: vi.fn(),
      showProcessingOverlay: vi.fn(),
      handleFile: vi.fn(),
      updateStatus: vi.fn(),
      updateCompanionSaveButton: vi.fn(),
      downloadSingleProject: vi.fn(),
      setCurrentSavedProjectId: vi.fn(),
    });
    const file = { uploadedFile: { name: 'box.scad', content: 'cube(1);' } };
    const words = () => [
      document.getElementById('saveProjectTitle').textContent,
      document.getElementById('saveProjectNotNow').textContent,
      document.getElementById('saveProjectName').value,
      document.getElementById('saveProjectNotes').value,
      document.getElementById('saveProjectNotesCount').textContent,
    ];

    ui.showSaveProjectPrompt(file);
    expect(words()).toEqual(['Save this file for quick access?', 'Not now', 'box.scad', '', '0']);
    document.querySelector('.save-project-modal').remove();

    ui.showSaveProjectPrompt(file, {
      title: 'Save a Copy',
      name: 'Pen <box> copy',
      notes: 'For Ana & Bo',
    });
    expect(words()).toEqual(['Save a Copy', 'Cancel', 'Pen <box> copy', 'For Ana & Bo', '12']);
  });
});

describe('the name Save a Copy offers', () => {
  it.each([
    ['QA box one', [], 'QA box one copy'],
    ['QA box one', ['QA box one', 'QA box one copy'], 'QA box one copy 2'],
    ['a', ['a copy', 'a copy 2'], 'a copy 3'],
    ['simple_box.scad', [], 'simple_box copy.scad'],
    ['kit.v2.zip', ['kit.v2 copy.zip'], 'kit.v2 copy 2.zip'],
  ])('%s, with %j there: %s', (name, taken, offered) => {
    expect(nameForCopy(name, taken)).toBe(offered);
  });
});
