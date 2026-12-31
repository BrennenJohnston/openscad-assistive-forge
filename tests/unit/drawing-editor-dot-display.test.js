/**
 * The braille dot display's section in the drawing editor: when it is there, when its
 * code is asked for, and which editor's shapes the pins have. The controls themselves
 * have their own tests, so a pretend panel stands in for them here.
 *
 * @license GPL-3.0-or-later
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { analyzeSvg } from '../../src/js/svg-preparer.js';

const PANEL = '../../src/js/dot-display/panel.js';
const PICTURE = 'data:image/png;base64,iVBORw0KGgo=';
const THREE =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">' +
  '<circle cx="50" cy="50" r="10" fill="black"/>' +
  '<circle cx="90" cy="50" r="10" fill="black"/>' +
  '<circle cx="130" cy="50" r="10" fill="black"/>' +
  '</svg>';
const NOT_LOADED =
  'Part of the app did not load, so the braille dot display is not available. Check your connection, then reload the page.';

/** What the page asked of the display's code: how often, and of which panels. */
let asked;
let mounted;
let isConnected;
/** Lets the code arrive. Until then it is on its way. */
let arrive;
let surface;
let createDrawingEditor;

const settled = () => new Promise((done) => setTimeout(done, 20));

/** Each test has a page of its own, because the code is kept for as long as one is open. */
async function loadPage({ flag = true, fails = false, breaks = false, waits = false } = {}) {
  vi.resetModules();
  [asked, mounted, isConnected] = [0, [], false];
  vi.doMock(PANEL, async () => {
    asked++;
    if (waits) await new Promise((done) => (arrive = done));
    if (fails) throw new TypeError('Failed to fetch dynamically imported module: panel.js');
    return {
      isConnected: () => isConnected,
      mountPanel: (parts) => {
        if (breaks) throw new Error('No controls');
        const calls = [];
        const panel = { parts, calls, heard: [], isOpen: false, answer: null, view: null };
        panel.open = () => calls.push('open') && (panel.isOpen = true);
        panel.close = () => calls.push('close') && (panel.isOpen = false);
        panel.destroy = () => calls.push('destroy');
        panel.onPictureState = (reason, rows, said) => {
          calls.push([reason, ...rows]);
          if (said) panel.heard.push(said);
          return panel.answer;
        };
        panel.onSaid = (sentence) => panel.heard.push(sentence);
        panel.onPictureMove = (kind) => {
          calls.push(['move', kind]);
          return panel.view;
        };
        mounted.push(panel);
        return panel;
      },
    };
  });
  const { setUserPreference } = await import('../../src/js/feature-flags.js');
  if (flag) setUserPreference('dot_display', true);
  ({ createDrawingEditor } = await import('../../src/js/drawing-editor/surface.js'));
}

const make = (options = {}) => createDrawingEditor({ surfaceEl: surface, announce: vi.fn(), ...options });

const openOn = (editor, options = {}) => editor.open(THREE, analyzeSvg(THREE), { purpose: 'relief', ...options });

const cropFirst = {
  startInCropView: true,
  onCrop: () => {},
  pictureHref: PICTURE,
  pictureBox: { x: 0, y: 0, width: 800, height: 600 },
};

const section = () => surface.querySelector('details[data-section="dots"]');
const status = () => surface.querySelector('.drawing-editor-status').textContent;

async function openSection() {
  section().open = true;
  await settled();
}

beforeEach(() => {
  localStorage.clear();
  surface = document.createElement('div');
  surface.id = 'drawingEditorSurface';
  surface.hidden = true;
  document.body.append(surface);
});

afterEach(() => {
  vi.useRealTimers();
  vi.doUnmock(PANEL);
  document.body.innerHTML = '';
});

describe('the section', () => {
  it('stands below the shapes, closed, under its own name', async () => {
    await loadPage();
    openOn(make());
    const names = [...surface.querySelectorAll('details.drawing-editor-section')];
    expect(names.map((one) => one.dataset.section)).toEqual(['colours', 'regions', 'dots', 'plates', 'warnings']);
    expect(section().open).toBe(false);
    expect(section().hidden).toBe(false);
    expect(section().querySelector('summary').textContent).toBe('Braille dot display');
  });

  it('is not there without the flag, and neither a walk on the picture nor Undo misses it', async () => {
    await loadPage({ flag: false });
    openOn(make());
    expect(section()).toBeNull();
    const row = surface.querySelector('.svg-prep-object');
    const pane = surface.querySelector('.svg-prep-result-pane');
    pane.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
    expect(status()).toBe(`${row.getAttribute('aria-label')}.`);
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }));
    expect(status()).toBe('Nothing to undo.');
  });

  it.each(['map', 'stencil'])('is not for a %s', async (purpose) => {
    await loadPage();
    openOn(make(), { purpose });
    expect(section().hidden).toBe(true);
  });
});

describe('the code of the display', () => {
  it('is asked for when a person opens the section, and not before', async () => {
    await loadPage();
    openOn(make());
    await settled();
    expect(asked).toBe(0);
    await openSection();
    expect(asked).toBe(1);
  });

  it('puts the controls into the section and gives them the shapes and the voice of this editor', async () => {
    await loadPage();
    const editor = make();
    openOn(editor);
    await openSection();
    expect(mounted).toHaveLength(1);
    const [{ parts, calls }] = mounted;
    expect(calls).toEqual(['open']);
    expect(parts.host.closest('details')).toBe(section());
    expect(parts.workspace).toBe(editor._workspace);
    parts.say('Dot Pad connected.');
    expect(status()).toBe('Dot Pad connected.');
  });

  it('takes back a change with the Undo of this editor, which says how things are', async () => {
    await loadPage();
    openOn(make());
    await openSection();
    const { workspace, undo } = mounted[0].parts;
    const roles = () => workspace.pictureState().shapes.map(({ role }) => role);
    workspace.setRole([1], 'ignore');
    expect(roles()).toEqual(['foreground', 'ignore', 'foreground']);
    undo();
    expect(roles()).toEqual(['foreground', 'foreground', 'foreground']);
    expect(status()).toMatch(/^Undone\. .+, On\. 3 shapes are On\.$/);
    undo();
    expect(status()).toBe('Nothing to undo.');
  });

  it('has the same answer heard again when a key is pressed again', async () => {
    await loadPage();
    const announce = vi.fn();
    const editor = make({ announce });
    openOn(editor);
    await openSection();
    const [{ parts }] = mounted;
    vi.useFakeTimers();
    const [WHOLE, OTHER] = ['The whole drawing.', 'Circle 1, On.'];
    // On a phone a sentence can take two lines, of 21 px each.
    const line = surface.querySelector('.drawing-editor-status');
    const held = () => line.style.minHeight;
    line.getBoundingClientRect = () => ({ height: parseFloat(held()) || (line.textContent ? 42 : 20) });
    parts.say(WHOLE);
    expect([status(), held()]).toEqual([WHOLE, '']);
    // The line has to be empty for a moment, or a screen reader may find nothing new.
    parts.say(WHOLE);
    expect([status(), held()]).toEqual(['', '42px']);
    vi.advanceTimersByTime(60);
    parts.say(WHOLE);
    vi.advanceTimersByTime(60);
    expect([status(), held()]).toEqual(['', '42px']);
    vi.advanceTimersByTime(60);
    expect([status(), held()]).toEqual([WHOLE, '']);
    // What is said in that moment is newer.
    parts.say(WHOLE);
    editor.say(OTHER);
    vi.advanceTimersByTime(200);
    expect([status(), held()]).toEqual([OTHER, '']);
    parts.say(WHOLE);
    parts.say(WHOLE);
    parts.say(OTHER);
    vi.advanceTimersByTime(200);
    expect(status()).toBe(OTHER);
    parts.say(OTHER);
    editor.say(WHOLE);
    parts.say(OTHER);
    expect([status(), held()]).toEqual([OTHER, '']);
    // The editor's own voice is as it was.
    editor.say(OTHER);
    expect(status()).toBe(OTHER);
    // Nothing comes after the editor.
    parts.say(OTHER);
    editor.close();
    announce.mockClear();
    vi.advanceTimersByTime(200);
    expect(announce).not.toHaveBeenCalled();
  });

  it('has a shape named again when a finger on the display presses it again', async () => {
    await loadPage();
    openOn(make());
    await openSection();
    const [{ parts }] = mounted;
    const name = surface.querySelectorAll('.svg-prep-object')[1].getAttribute('aria-label');
    vi.useFakeTimers();
    const press = () => {
      parts.workspace.walkTo(1);
      const atOnce = status();
      vi.advanceTimersByTime(200);
      return [atOnce, status()];
    };
    // Without a display it is as it ever was.
    expect([press(), press()]).toEqual([[`${name}.`, `${name}.`], [`${name}.`, `${name}.`]]);
    isConnected = true;
    expect(press()).toEqual(['', `${name}.`]);
    mounted[0].answer = 'Moved to show it.';
    expect(press()[0]).toBe(`${name}. Moved to show it.`);
  });

  describe('takes the keyboard along to the shape that the display goes to', () => {
    const rowAt = (i) => surface.querySelectorAll('.svg-prep-object')[i];
    const nameAt = (i) => rowAt(i).getAttribute('aria-label');
    const radioOn = (i) => rowAt(i).querySelector('input[type="radio"]:checked');
    async function atRow(place) {
      await loadPage();
      const editor = make();
      openOn(editor);
      await openSection();
      isConnected = true;
      place(0).focus();
      editor.say('Something before it.');
      return mounted[0];
    }

    it('from row to row, and the row says its own name', async () => {
      const one = await atRow(rowAt);
      one.parts.workspace.walkTo(1);
      expect(document.activeElement).toBe(rowAt(1));
      expect(status()).toBe('');
      one.answer = 'Moved to show it.';
      one.parts.workspace.walkTo(2);
      expect(document.activeElement).toBe(rowAt(2));
      await vi.waitFor(() => expect(status()).toBe('Moved to show it.'));
      // What was about to be said of the shape before is no longer true.
      one.answer = 'Moved to show it.';
      one.parts.workspace.walkTo(1);
      one.answer = null;
      one.parts.workspace.walkTo(0);
      await new Promise((done) => setTimeout(done, 200));
      expect(status()).toBe('');
    });

    it('from the choice of one shape to that of the other', async () => {
      const { parts } = await atRow(radioOn);
      parts.workspace.walkTo(2);
      expect(document.activeElement).toBe(radioOn(2));
      expect(rowAt(2).contains(document.activeElement)).toBe(true);
    });

    it('but not from anywhere else, and then the shape is named', async () => {
      const { parts } = await atRow(rowAt);
      const summary = section().querySelector('summary');
      summary.focus();
      parts.workspace.walkTo(1);
      expect(document.activeElement).toBe(summary);
      expect(status()).toBe(`${nameAt(1)}.`);
    });

    it('and not without a display', async () => {
      const { parts } = await atRow(rowAt);
      isConnected = false;
      parts.workspace.walkTo(1);
      expect(document.activeElement).toBe(rowAt(0));
      expect(status()).toBe(`${nameAt(1)}.`);
    });
  });

  it('says once what it means when it does not load, and leaves it to be read', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await loadPage({ fails: true });
    const editor = make();
    openOn(editor);
    await openSection();
    expect(status()).toBe(NOT_LOADED);
    expect(section().querySelector('.drawing-editor-section-body').textContent).toBe(NOT_LOADED);
    expect(error).toHaveBeenCalledTimes(1);

    editor.say('Something else.');
    section().open = false;
    await settled();
    await openSection();
    expect(status()).toBe('Something else.');
    expect(section().querySelector('.drawing-editor-section-body').textContent).toBe(NOT_LOADED);
    openOn(editor);
    expect(editor.isOpen()).toBe(true);
    error.mockRestore();
  });

  it('says the same when the controls cannot be made', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await loadPage({ breaks: true });
    openOn(make());
    await openSection();
    expect(status()).toBe(NOT_LOADED);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('that arrives after the editor has closed waits for the next drawing', async () => {
    await loadPage({ waits: true });
    const editor = make();
    openOn(editor);
    await openSection();
    editor.close();
    arrive();
    await settled();
    expect(mounted).toHaveLength(0);
    openOn(editor);
    expect(mounted).toHaveLength(1);
    expect(mounted[0].calls).toEqual(['open']);
  });

  it('that arrives when the editor waits for a picture does nothing yet', async () => {
    await loadPage({ waits: true });
    const editor = make();
    openOn(editor);
    await openSection();
    editor.close();
    editor.openEmpty({ sentence: 'Choose a picture.' });
    arrive();
    await settled();
    expect(mounted).toHaveLength(0);
  });
});

describe('the pins have the shapes of an editor', () => {
  let editor;
  let panel;
  beforeEach(async () => {
    await loadPage();
    editor = make();
    openOn(editor);
    await openSection();
    [panel] = mounted;
  });

  it('until it closes, and again when it opens', () => {
    editor.close();
    expect(panel.isOpen).toBe(false);
    openOn(editor);
    expect(panel.isOpen).toBe(true);
    expect(mounted).toHaveLength(1);
  });

  it('until it is dismissed', () => {
    editor.dismiss();
    expect(panel.isOpen).toBe(false);
  });

  it('through another trace of the same picture', () => {
    openOn(editor);
    expect(panel.isOpen).toBe(true);
    expect(panel.calls).not.toContain('close');
    expect(mounted).toHaveLength(1);
  });

  it('until its drawing makes way for a picture to be cropped', () => {
    openOn(editor, cropFirst);
    expect(panel.isOpen).toBe(false);
    openOn(editor);
    expect(panel.isOpen).toBe(true);
  });

  it.each(['map', 'stencil'])('until the same editor opens on a %s', (purpose) => {
    openOn(editor, { purpose });
    expect(panel.isOpen).toBe(false);
  });

  it('until it is taken away', () => {
    editor.destroy();
    expect(panel.isOpen).toBe(false);
    expect(panel.calls.at(-1)).toBe('destroy');
  });

  it('and hear what a person does in its list', () => {
    panel.calls.length = 0;
    surface.querySelectorAll('.svg-prep-object')[1].focus();
    expect(panel.calls).toEqual([['focus', 1]]);
  });

  it('and what the list says of it, and the answer to Undo and Redo, word for word', () => {
    const list = surface.querySelector('.svg-prep-workspace [aria-live="polite"][aria-atomic="true"]');
    const press = (name, more) => surface.querySelectorAll('.svg-prep-object')[1].dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more }));
    const heard = () => panel.heard.splice(0);
    press('Delete');
    expect(list.textContent).toMatch(/, Off\. 2 shapes are On\.$/);
    expect(heard()).toEqual([list.textContent]);
    for (const [words, more] of [
      [/^Undone\. .+, On\. 3 shapes are On\.$/, {}],
      ['Nothing to undo.', {}],
      [/^Redone\. .+, Off\. 2 shapes are On\.$/, { shiftKey: true }],
      ['Nothing to redo.', { shiftKey: true }],
    ]) {
      press('z', { ctrlKey: true, ...more });
      expect(status()).toMatch(words);
      expect(heard()).toEqual([status()]);
    }
  });

  it('and can add a sentence to the name of a shape that a person walks to', () => {
    const pane = surface.querySelector('.svg-prep-result-pane');
    const walk = (key) => pane.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    panel.answer = 'More to the left.';
    walk('Home');
    expect(status()).toBe(`${surface.querySelector('.svg-prep-object').getAttribute('aria-label')}. More to the left.`);
    panel.answer = null;
    walk('End');
    expect(status()).toBe(`${[...surface.querySelectorAll('.svg-prep-object')].at(-1).getAttribute('aria-label')}.`);
  });

  it.each([true, false])('and says when there is no shape that way, with a display connected: %s', async (there) => {
    isConnected = there;
    const pane = surface.querySelector('.svg-prep-result-pane');
    const walk = (key) => pane.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    walk('Home');
    for (let i = 0; i < 5; i++) walk('ArrowRight');
    await vi.waitFor(() => expect(status()).toBe('No shape that way.'));
  });
});

describe('a key that moves the picture', () => {
  const press = (key) =>
    surface
      .querySelector('.svg-prep-result-pane')
      .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  const view = () => surface.querySelector('.svg-prep-result-pane svg').getAttribute('viewBox').split(' ').map(Number);

  it('goes where the pins ask, and where it always went when they do not', async () => {
    await loadPage();
    openOn(make());
    press('+');
    const usual = view();
    expect(usual[2]).toBeCloseTo(200 / 1.5, 6);
    press('0');
    expect(view()).toEqual([0, 0, 200, 100]);

    await openSection();
    const [panel] = mounted;
    panel.calls.length = 0;
    press('+');
    expect(view()).toEqual(usual);
    panel.view = { x: 10, y: 20, w: 40, h: 20 };
    press('-');
    expect(view()).toEqual([10, 20, 40, 20]);
    expect(panel.calls).toEqual([['move', 'in'], ['view'], ['move', 'out'], ['view']]);
  });
});

describe('an editor that is made later', () => {
  let first;
  /** The Customizer builds its editor anew: the old one goes, and the next one opens. */
  async function anew() {
    first.destroy();
    const next = make();
    openOn(next);
    await settled();
    return next;
  }
  beforeEach(async () => {
    await loadPage();
    first = make();
    openOn(first);
    await openSection();
  });

  it('takes the display over at once, with its section open', async () => {
    isConnected = true;
    await anew();
    expect(asked).toBe(1);
    expect(mounted).toHaveLength(2);
    expect(mounted[1].isOpen).toBe(true);
    expect(section().open).toBe(true);
  });

  it('leaves its section closed when no display is connected', async () => {
    await anew();
    expect(section().open).toBe(false);
  });

  it('leaves its section closed after a person closed it, whatever it opens on next', async () => {
    isConnected = true;
    const second = await anew();
    section().open = false;
    openOn(second);
    await settled();
    expect(section().open).toBe(false);
    expect(mounted[1].isOpen).toBe(true);
  });

  it('does not ask for the display when the flag is off by then', async () => {
    isConnected = true;
    const { setUserPreference } = await import('../../src/js/feature-flags.js');
    setUserPreference('dot_display', false);
    await anew();
    expect(section()).toBeNull();
    expect(mounted).toHaveLength(1);
  });
});
