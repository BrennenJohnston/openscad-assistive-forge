/**
 * The standalone drawing editor's door when part of its code did not load:
 * opening, a crop, and Save as DXF each say what stopped and the way back,
 * never the browser's words with the file's address.
 *
 * @license GPL-3.0-or-later
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const fault = vi.hoisted(() => ({ surface: false, opened: null }));
const notLoaded = vi.hoisted(
  () => () =>
    new TypeError(
      'Failed to fetch dynamically imported module: https://example.org/assets/chunk-AbC123.js'
    )
);

// The browser's words reach the same catch a failed import does; a factory
// that throws is wrapped in the test runner's own words instead.
vi.mock('../../src/js/drawing-editor/surface.js', () => ({
  get createDrawingEditor() {
    if (fault.surface) throw notLoaded();
    return () => ({
      open: (svg, analysis, options) => {
        fault.opened = options;
      },
    });
  },
}));
vi.mock('../../src/js/svg-crop.js', () => ({
  get cropSvgDrawing() {
    throw notLoaded();
  },
}));
vi.mock('../../src/js/dxf-convert.js', () => ({
  get svgToDxf() {
    throw notLoaded();
  },
  get dxfToSvg() {
    throw notLoaded();
  },
  dxfSize: () => null,
}));

const { createSvgEditEntry } = await import('../../src/js/svg-edit-entry.js');

const sentence = (stopped) =>
  `Part of the app did not load, so ${stopped}. Check your connection, then reload the page.`;

const drawing = () =>
  new File(
    [
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect x="2" y="2" width="10" height="10"/></svg>',
    ],
    'logo.svg',
    { type: 'image/svg+xml' }
  );

function door() {
  const onError = vi.fn();
  const announce = vi.fn();
  const entry = createSvgEditEntry({ announce, onError, render: vi.fn() });
  return { entry, onError, announce };
}

beforeEach(() => {
  fault.surface = false;
  fault.opened = null;
});

describe('the drawing editor door, part of it not loaded', () => {
  it('says the drawing editor did not open', async () => {
    fault.surface = true;
    const { entry, onError } = door();
    expect(await entry.openFile(drawing())).toBe(false);
    expect(onError).toHaveBeenCalledWith(
      sentence('the drawing editor did not open')
    );
  });

  it('says a drawing was not cropped', async () => {
    const { entry, onError } = door();
    expect(await entry.openFile(drawing())).toBe(true);
    await fault.opened.onCrop(
      { x: 0, y: 0, width: 5, height: 5 },
      { top: 0, right: 0.5, bottom: 0.5, left: 0 }
    );
    expect(onError).toHaveBeenCalledWith(sentence('the drawing was not cropped'));
  });

  it('says the DXF was not saved', async () => {
    const { entry, onError } = door();
    expect(await entry.openFile(drawing())).toBe(true);
    await fault.opened.onSaveDxf('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(onError).toHaveBeenCalledWith(
      sentence('logo-edited.dxf was not saved')
    );
  });
});
