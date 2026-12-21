/**
 * A code file of the app that did not load, in the words of each browser,
 * becomes one sentence that says what it stopped; any other fault keeps its
 * own words. The map maker says it in the same words as every other place.
 *
 * @license GPL-3.0-or-later
 */
import { describe, it, expect } from 'vitest';
import {
  NOT_DONE,
  failedSentence,
  partDidNotLoad,
  partNotLoaded,
} from '../../src/js/part-not-loaded.js';
import { ADDRESS_STRINGS } from '../../src/js/tactile-map/address-section.js';

const WORDS = [
  'Failed to fetch dynamically imported module: https://example.org/assets/svg-crop-AbC123.js',
  'error loading dynamically imported module: https://example.org/assets/svg-crop-AbC123.js',
  'Importing a module script failed.',
];

describe('a code file that did not load', () => {
  it("is known in each browser's words", () => {
    for (const words of WORDS) {
      expect(partDidNotLoad(new TypeError(words))).toBe(true);
    }
    expect(partDidNotLoad(new Error('Failed to extract ZIP file: ' + WORDS[0])))
      .toBe(true);
    expect(partDidNotLoad(new TypeError('x is undefined'))).toBe(false);
    expect(partDidNotLoad(null)).toBe(false);
  });

  it('says what it stopped and the way back, never the address', () => {
    const said = failedSentence(new TypeError(WORDS[0]), NOT_DONE.cropped);
    expect(said).toBe(
      'Part of the app did not load, so the drawing was not cropped. Check your connection, then reload the page.'
    );
    expect(said).not.toMatch(/https?:/);
  });

  it('leaves any other fault in its own words', () => {
    expect(failedSentence(new Error('The disk is full'), NOT_DONE.backup)).toBe(
      'The disk is full'
    );
  });

  it('has the approved words for each place', () => {
    expect(
      [
        NOT_DONE.drawingEditor,
        NOT_DONE.read('logo.svg'),
        NOT_DONE.converted('plan.dxf'),
        NOT_DONE.retraced,
        NOT_DONE.cropped,
        NOT_DONE.saved('plan-edited.dxf'),
        NOT_DONE.stencilSet,
        NOT_DONE.stencilPlates,
        NOT_DONE.archive,
        NOT_DONE.opened('project.zip'),
        NOT_DONE.backup,
        NOT_DONE.exported('Charm'),
        NOT_DONE.backupRead,
        NOT_DONE.linkedDrawing,
        NOT_DONE.mapMaker,
        NOT_DONE.valuesNote,
      ].map(partNotLoaded)
    ).toEqual(
      [
        'the drawing editor did not open',
        'logo.svg was not read',
        'plan.dxf was not converted',
        'the picture was not traced again',
        'the drawing was not cropped',
        'plan-edited.dxf was not saved',
        'the stencil set was not exported',
        'the stencil plates were not made',
        'the project archive was not downloaded',
        'project.zip was not opened',
        'the backup was not made',
        'Charm was not exported',
        'the backup was not read',
        'the drawing from the link was not opened',
        'the map maker did not open',
        'the note about changed values is not shown',
      ].map(
        (stopped) =>
          `Part of the app did not load, so ${stopped}. Check your connection, then reload the page.`
      )
    );
  });

  it('is the map maker\'s sentence too', () => {
    expect(ADDRESS_STRINGS.partNotLoaded('the map was not made')).toBe(
      partNotLoaded('the map was not made')
    );
  });
});
