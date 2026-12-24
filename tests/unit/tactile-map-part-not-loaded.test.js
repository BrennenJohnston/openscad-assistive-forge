/**
 * A code file of the map maker that did not load, said in plain words at
 * each place that loads one when it is first needed: what it stopped and
 * the way back, a reload; never the browser's message with the file's
 * address, and never another failure's reason.
 *
 * @license GPL-3.0-or-later
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../src/js/ui-generator.js', async () => {
  const { stateManager } = await import('../../src/js/state.js');
  return {
    setParameterValue: vi.fn((name, value) => {
      const params = { ...(stateManager.getState().parameters || {}) };
      params[name] = value;
      stateManager.setState({ parameters: params });
      return true;
    }),
    setDesignFitBoxMm: vi.fn(),
    setMapDrawingSizer: vi.fn(),
    setPanelWritten: vi.fn(),
  };
});

vi.mock('../../src/js/announcer.js', () => ({
  announce: vi.fn(),
  announceChange: vi.fn(),
  announceError: vi.fn(),
  withdrawAnnouncement: vi.fn(),
}));

import {
  initMapPanel,
  destroyMapPanel,
} from '../../src/js/tactile-map/map-panel.js';
import {
  ADDRESS_STRINGS as S,
  failedSentence,
} from '../../src/js/tactile-map/address-section.js';
import { ROUTE_STRINGS } from '../../src/js/tactile-map/route-options.js';
import { BUILT_IN_SETS } from '../../src/js/tactile-map/symbol-library.js';
import { announceError } from '../../src/js/announcer.js';
import { stateManager } from '../../src/js/state.js';
import { sampleStationPlan } from '../../src/js/tactile-map/plan.js';

// Each browser words a module that did not load its own way.
const BROWSER_WORDS = [
  'Failed to fetch dynamically imported module: https://forge.example/assets/geocode-B7221thK.js',
  'error loading dynamically imported module: https://forge.example/assets/geocode-B7221thK.js',
  'Importing a module script failed.',
];
const notLoaded = () => new TypeError(BROWSER_WORDS[0]);
// Written out in full: these are the words a person reads and hears.
const inWords = (stopped) =>
  `Part of the app did not load, so ${stopped}. Check your connection, then reload the page.`;
const refusing = () =>
  vi.fn(async () => {
    throw notLoaded();
  });

const CONFIG = {
  mapFileParam: 'map_file',
  widthParam: 'map_width_mm',
  heightParam: 'map_height_mm',
  plateIdParam: 'plate_id',
  plateShowsTitleParam: 'plate_shows_title',
  plateShowsNorthParam: 'plate_shows_north',
};
const HUB = {
  name: 'Husky Union Building, 4001, East Stevens Way Northeast, Seattle, Washington, 98195, United States',
  lat: 47.6553685,
  lon: -122.3051021,
  kind: 'university',
};
const GATES = {
  name: 'Bill & Melinda Gates Center, 3800, East Stevens Way Northeast, Seattle, Washington, 98195, United States',
  lat: 47.652873,
  lon: -122.3044814,
  kind: 'university',
};
// A wait shorter than its test, so a failure says what was shown instead.
const SETTLE = { timeout: 8_000, interval: 25 };

const $ = (id) => document.getElementById(id);
const addressStatus = () => $('tactileMapAddressStatus').textContent;
const panel = () => $('tactileMapPanel').__forgeMapPanel;
const errorsSaid = () => announceError.mock.calls.map((c) => c[0]);
let files;

function mount({ type = 'place', ...options } = {}) {
  destroyMapPanel();
  initMapPanel(
    { ...CONFIG, type },
    {
      plan: sampleStationPlan(),
      setFile: vi.fn((name, fileName, svg) => {
        files.push({ name, fileName, svg });
        return true;
      }),
      render: vi.fn(async () => new Uint8Array(84)),
      download: vi.fn(),
      searchPlaces: vi.fn(async (q) => (/gates/i.test(q) ? [GATES] : [HUB])),
      pullArea: vi.fn(async () => ({ elements: [], bytes: 10 })),
      ...options,
    }
  );
}

async function pick(inputId, buttonId, resultsId, text) {
  const input = $(inputId);
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  $(buttonId).click();
  await vi.waitFor(
    () =>
      expect(
        document.querySelectorAll(`#${resultsId} input[type="radio"]`)
      ).toHaveLength(1),
    SETTLE
  );
  document.querySelector(`#${resultsId} input[type="radio"]`).click();
}

const pickFrom = () =>
  pick('tactileMapAddress', 'tactileMapSearch', 'tactileMapResults', 'HUB');
// The geocoder's policy: one search a second; the app refuses a faster one.
const pickTo = async () => {
  await new Promise((r) => setTimeout(r, 1100));
  await pick(
    'tactileMapTo',
    'tactileMapToSearch',
    'tactileMapToResults',
    'Gates'
  );
};

beforeEach(() => {
  document.body.innerHTML =
    '<div id="app"><div id="parametersContainer"></div></div>';
  stateManager.setState({
    uploadedFile: { name: 'tactile_map.scad', content: '// tile' },
    outputFormat: 'stl',
    parameters: { label_tape_width_mm: '12.7', title_text: '' },
  });
  files = [];
  vi.clearAllMocks();
});

afterEach(() => {
  destroyMapPanel();
  document.body.innerHTML = '';
});

describe('the sentence', () => {
  it.each(BROWSER_WORDS)('says it in words, whatever the browser: %s', (m) => {
    expect(failedSentence(new TypeError(m), S.notDone.map)).toBe(
      'Part of the app did not load, so the map was not made. Check your connection, then reload the page.'
    );
  });

  it('says any other fault as it is', () => {
    expect(
      failedSentence(new TypeError('plan.features is undefined'), S.notDone.map)
    ).toBe('plan.features is undefined');
    expect(failedSentence('a thrown string', S.notDone.map)).toBe(
      'a thrown string'
    );
  });

  it('names no file and holds no em dash, whatever it stopped', () => {
    const stopped = Object.values(S.notDone).map((n) =>
      typeof n === 'function' ? n('area.osm') : n
    );
    for (const s of stopped) {
      expect(S.partNotLoaded(s)).toMatch(
        /^Part of the app did not load, so .+\. Check your connection, then reload the page\.$/
      );
      expect(s).not.toMatch(/https?:|\.js\b|—/);
    }
  });
});

describe(
  'where a part of the map maker did not load',
  { timeout: 20_000 },
  () => {
    it('a search says the search did not run, not that the service did not answer', async () => {
      mount({ searchPlaces: refusing() });
      $('tactileMapAddress').value = 'HUB';
      $('tactileMapSearch').click();
      const sentence = inWords('the search did not run');
      await vi.waitFor(() => expect(addressStatus()).toBe(sentence), SETTLE);
      expect(errorsSaid()).toContain(sentence);
    });

    it('Make the map says the map was not made, not that the data did not arrive', async () => {
      mount({ pullArea: refusing() });
      await pickFrom();
      $('tactileMapMake').click();
      const sentence = inWords('the map was not made');
      await vi.waitFor(() => expect(addressStatus()).toBe(sentence), SETTLE);
      expect(errorsSaid()).toContain(sentence);
    });

    it('Make the map, the count stopped too, says only that the map was not made; the count line shows its own', async () => {
      mount();
      vi.spyOn(panel(), 'countDetail').mockImplementation(refusing());
      vi.spyOn(panel(), 'makeDraft').mockImplementation(refusing());
      await pickFrom();
      panel().steps.show(3, { focus: false });
      vi.clearAllMocks();
      $('tactileMapMake').click();
      const map = inWords('the map was not made');
      const count = inWords('the features were not counted');
      await vi.waitFor(() => expect(addressStatus()).toBe(map), SETTLE);
      await vi.waitFor(
        () => expect($('tactileMapDetailCount').textContent).toBe(count),
        SETTLE
      );
      expect(errorsSaid()).toEqual([map]);
    });

    it('a file says it was not read, not that it is no map export', async () => {
      mount();
      vi.spyOn(panel(), 'readOsmFile').mockImplementation(refusing());
      const input = $('tactileMapOsmFile');
      Object.defineProperty(input, 'files', {
        value: [new File(['<osm/>'], 'area.osm', { type: 'text/xml' })],
        configurable: true,
      });
      input.dispatchEvent(new Event('change', { bubbles: true }));
      const sentence = inWords('area.osm was not read');
      await vi.waitFor(() => expect(addressStatus()).toBe(sentence), SETTLE);
    });

    it('the routes on foot fail, never stay finding, and say the routes were not found', async () => {
      mount({ type: 'route', pullArea: refusing() });
      await pickFrom();
      await pickTo();
      const sentence = inWords('the routes were not found');
      await vi.waitFor(
        () => expect($('tactileMapRoutesStatus').textContent).toBe(sentence),
        SETTLE
      );
      expect(panel().routesState).toBe('failed');
    });

    it('the routes on foot still say the data did not answer when it did not', async () => {
      mount({
        type: 'route',
        pullArea: vi.fn(async () => {
          throw new Error('no-answer');
        }),
      });
      await pickFrom();
      await pickTo();
      await vi.waitFor(
        () =>
          expect($('tactileMapRoutesStatus').textContent).toBe(
            ROUTE_STRINGS.failed
          ),
        SETTLE
      );
      expect(panel().routesState).toBe('failed');
    });

    it('the map of the area says in its own place that it is not shown, and says it once', async () => {
      mount();
      const surface = document.createElement('div');
      surface.id = 'mapReviewSurface';
      surface.hidden = true;
      document.body.appendChild(surface);
      vi.spyOn(panel(), 'reviewWanted').mockReturnValue(true);
      vi.spyOn(panel(), 'ensureReview').mockImplementation(refusing());
      vi.clearAllMocks();
      await panel().syncReview();
      await panel().syncReview();
      const sentence = inWords('the map of the area is not shown');
      expect(surface.hidden).toBe(false);
      expect(surface.querySelector('.map-review-note').textContent).toBe(
        sentence
      );
      await vi.waitFor(() => expect(errorsSaid()).toEqual([sentence]), SETTLE);
      await new Promise((r) => setTimeout(r, 1000));
      expect(errorsSaid()).toEqual([sentence]);
    });

    /** The review map refused, its surface on the page. */
    async function reviewRefused() {
      mount();
      const surface = document.createElement('div');
      surface.id = 'mapReviewSurface';
      surface.hidden = true;
      document.body.appendChild(surface);
      vi.spyOn(panel(), 'reviewWanted').mockReturnValue(true);
      vi.spyOn(panel(), 'ensureReview').mockImplementation(refusing());
      vi.clearAllMocks();
      await panel().syncReview();
      return surface;
    }

    it('the map of the area waits to say it is not shown until no dialog stands in front', async () => {
      // The modal manager makes the app inert while its dialog is up.
      $('app').inert = true;
      const surface = await reviewRefused();
      const sentence = inWords('the map of the area is not shown');
      expect(surface.querySelector('.map-review-note').textContent).toBe(
        sentence
      );
      await new Promise((r) => setTimeout(r, 1500));
      expect(errorsSaid()).toEqual([]);
      $('app').inert = false;
      await vi.waitFor(() => expect(errorsSaid()).toEqual([sentence]), SETTLE);
    });

    it('the map of the area says nothing once it came back while the dialog stood', async () => {
      $('app').inert = true;
      await reviewRefused();
      // As a later syncReview that made the map does.
      panel().reviewFailure = null;
      $('app').inert = false;
      await new Promise((r) => setTimeout(r, 1500));
      expect(errorsSaid()).toEqual([]);
    });

    it('a symbol set chosen on its step says on the count line that the features were not counted', async () => {
      mount();
      // What to show, the count line's own step.
      panel().steps.show(2, { focus: false });
      vi.spyOn(panel(), 'countDetail').mockImplementation(refusing());
      panel().symbolSetChanged(BUILT_IN_SETS[0].key);
      const sentence = inWords('the features were not counted');
      await vi.waitFor(
        () => expect($('tactileMapDetailCount').textContent).toBe(sentence),
        SETTLE
      );
      expect($('tactileMapDetailCount').hidden).toBe(false);
      expect(errorsSaid()).toContain(sentence);
    });

    it("the size step says on its line that the map's size was not worked out", async () => {
      mount({ type: 'route' });
      vi.spyOn(panel(), 'sizeShownAt').mockReturnValue(true);
      vi.spyOn(panel(), 'fitSize').mockImplementation(refusing());
      panel().refitShown();
      const sentence = inWords("the map's size was not worked out");
      await vi.waitFor(
        () => expect($('tactileMapSizeResult').textContent).toBe(sentence),
        SETTLE
      );
      expect(errorsSaid()).toContain(sentence);
    });

    it('Edit drawing as a map says the drawing editor did not open', async () => {
      mount({ type: 'drawing', getEditor: refusing() });
      // The panel writes its levels file into the file control, which then
      // holds it, as it does on the page; the door opens that drawing.
      await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
      stateManager.setState({
        parameters: {
          ...stateManager.getState().parameters,
          map_file: {
            name: 'levels_whole.svg',
            data: 'data:image/svg+xml;base64,' + btoa(files.at(-1).svg),
          },
        },
      });
      $('tactileMapEditDrawing').click();
      const sentence = inWords('the drawing editor did not open');
      await vi.waitFor(
        () => expect($('tactileMapDrawingStatus').textContent).toBe(sentence),
        SETTLE
      );
    });

    it('Render every plate says the plates were not downloaded', async () => {
      mount();
      await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
      vi.spyOn(panel(), 'buildArchive').mockImplementation(refusing());
      $('tactileMapRenderAll').click();
      const sentence = inWords('the plates were not downloaded');
      await vi.waitFor(
        () => expect($('tactileMapRenderStatus').textContent).toBe(sentence),
        SETTLE
      );
    });
  }
);
