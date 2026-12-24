/**
 * The toolbar menus, driven by keyboard after many openings.
 *
 * A menu is rebuilt every time it opens, so anything the rebuild wires up is
 * wired again on every opening. These cases open the same menu several times
 * before pressing a key, which is how a person uses it.
 *
 * @license GPL-3.0-or-later
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getToolbarMenuController,
  resetToolbarMenuController,
} from '../../src/js/toolbar-menu-controller.js';

const INDEX = readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8');

/** The menu bar and the six menu popups, as index.html ships them. */
function mountRealMenuMarkup() {
  const doc = new DOMParser().parseFromString(INDEX, 'text/html');
  document.body.innerHTML = '';
  document.body.append(
    document.importNode(doc.getElementById('toolbarMenuBar'), true)
  );
  for (const modal of doc.querySelectorAll('.toolbar-menu-modal')) {
    document.body.append(document.importNode(modal, true));
  }
}

const LABELS = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight'];

function setUp() {
  resetToolbarMenuController();
  mountRealMenuMarkup();
  const controller = getToolbarMenuController();
  controller.init();
  const runs = Object.fromEntries(LABELS.map((label) => [label, 0]));
  const focusAtRun = {};
  controller.registerMenuBuilder('file', () =>
    LABELS.map((label) => ({
      type: 'action',
      label,
      handler: () => {
        runs[label] += 1;
        focusAtRun[label] = document.activeElement;
      },
    }))
  );
  return { controller, runs, focusAtRun };
}

const press = (key) =>
  document.activeElement.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  );

const focusedLabel = () =>
  document.activeElement?.querySelector('.menu-item-label')?.textContent;

describe('toolbar menus after several openings', () => {
  let ctx;
  beforeEach(() => {
    ctx = setUp();
  });

  it('moves one item for one ArrowDown, however often the menu has opened', () => {
    for (let i = 0; i < 5; i += 1) {
      ctx.controller.openMenu('file');
      ctx.controller.closeAllMenus();
    }
    ctx.controller.openMenu('file');
    expect(focusedLabel()).toBe('One');
    press('ArrowDown');
    expect(focusedLabel()).toBe('Two');
  });

  it('runs an item once for one Enter, however often the menu has opened', () => {
    for (let i = 0; i < 4; i += 1) {
      ctx.controller.openMenu('file');
      ctx.controller.closeAllMenus();
    }
    ctx.controller.openMenu('file');
    press('Enter');
    expect(ctx.runs.One).toBe(1);
  });
});

// The menu a key opens is the focused button's, however focus got there: a
// person who used Help and then went back to File opens File.
describe('the menu bar opens the focused button', () => {
  let ctx;
  const shown = (id) =>
    !document.getElementById(`${id}MenuModal`).classList.contains('hidden');
  beforeEach(() => {
    ctx = setUp();
    document.getElementById('helpMenuBtn').click();
    expect(shown('help')).toBe(true);
    press('Escape');
    document.getElementById('fileMenuBtn').focus();
  });

  it.each(['Enter', ' ', 'ArrowDown'])('%s opens File, not Help, the last one used', (key) => {
    press(key);
    expect(shown('file')).toBe(true);
    expect(shown('help')).toBe(false);
  });

  it('the arrows step from the focused button', () => {
    press('ArrowRight');
    expect(document.activeElement).toBe(document.getElementById('editMenuBtn'));
    press('ArrowLeft');
    press('ArrowLeft');
    expect(document.activeElement).toBe(document.getElementById('helpMenuBtn'));
  });
});

describe('where focus goes when a menu closes', () => {
  let ctx;
  beforeEach(() => {
    ctx = setUp();
  });

  it('goes back to the menu button after Escape', () => {
    ctx.controller.openMenu('file');
    press('Escape');
    expect(document.activeElement).toBe(document.getElementById('fileMenuBtn'));
  });

  it('goes back to the menu button when the menu is closed by its overlay', () => {
    ctx.controller.openMenu('file');
    document.getElementById('fileMenuOverlay').click();
    expect(document.getElementById('fileMenuModal').classList).toContain(
      'hidden'
    );
    expect(document.activeElement).toBe(document.getElementById('fileMenuBtn'));
  });

  it('is on the menu button, not a hidden item, when an item runs', () => {
    ctx.controller.openMenu('file');
    press('Enter');
    expect(ctx.focusAtRun.One).toBe(document.getElementById('fileMenuBtn'));
  });

  it('stays where it is when something else closes the menus', () => {
    const elsewhere = document.createElement('button');
    elsewhere.textContent = 'Elsewhere';
    document.body.append(elsewhere);
    ctx.controller.openMenu('file');
    elsewhere.focus();
    ctx.controller.closeAllMenus();
    expect(document.activeElement).toBe(elsewhere);
  });
});

// The mark at the end of a row with a list points right, and Right opens it.
describe('a list inside a menu, by the arrow keys', () => {
  let ran;
  const shown = (id) =>
    !document.getElementById(`${id}MenuModal`).classList.contains('hidden');
  beforeEach(() => {
    const { controller } = setUp();
    ran = 0;
    controller.registerMenuBuilder('file', () => [
      {
        type: 'submenu',
        label: 'Export',
        items: [{ type: 'action', label: 'STL', handler: () => (ran += 1) }],
      },
      { type: 'submenu', label: 'Recent', enabled: false, items: [] },
      { type: 'action', label: 'Close', handler: () => {} },
    ]);
    controller.openMenu('file');
    expect(focusedLabel()).toBe('Export');
  });

  it('Right opens it on its first item, and Left closes it again', () => {
    press('ArrowRight');
    expect(focusedLabel()).toBe('STL');
    press('ArrowLeft');
    expect(focusedLabel()).toBe('Export');
    expect(document.activeElement.getAttribute('aria-expanded')).toBe('false');
    expect(shown('file')).toBe(true);
    expect(ran).toBe(0);
  });

  it('Right inside the list goes on to the next menu', () => {
    press('ArrowRight');
    press('ArrowRight');
    expect(shown('file')).toBe(false);
    expect(document.getElementById('editMenuBtn').tabIndex).toBe(0);
  });

  it.each([
    ['a row whose list is off', 1],
    ['a row without a list', 2],
  ])('Right on %s goes to the next menu', (_row, downs) => {
    for (let i = 0; i < downs; i += 1) press('ArrowDown');
    press('ArrowRight');
    expect(shown('file')).toBe(false);
  });
});
