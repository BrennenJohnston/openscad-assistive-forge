/**
 * The Tactile Map Designer's address section: a typed address or place
 * name, a Search press, up to five places to pick from, and the sentences
 * the panel says on the way. The geocoder is injected; the announcer is
 * mocked; the panel's parameter writes land in the real stateManager.
 *
 * @license GPL-3.0-or-later
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';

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
  getMapPlace,
  getMapPlan,
} from '../../src/js/tactile-map/map-panel.js';
import {
  ADDRESS_STRINGS,
  placeLabels,
} from '../../src/js/tactile-map/address-section.js';
import { STEP_STRINGS } from '../../src/js/tactile-map/steps.js';
import { trimElement } from '../../src/js/tactile-map/osm-geometry.js';
import {
  announce,
  announceError,
  withdrawAnnouncement,
} from '../../src/js/announcer.js';
import { stateManager } from '../../src/js/state.js';
import { sampleStationPlan } from '../../src/js/tactile-map/plan.js';

const CONFIG = {
  mapFileParam: 'map_file',
  widthParam: 'map_width_mm',
  heightParam: 'map_height_mm',
  plateIdParam: 'plate_id',
  plateShowsTitleParam: 'plate_shows_title',
  plateShowsNorthParam: 'plate_shows_north',
  type: 'place',
};

const PLACES = [
  {
    name: 'The Seattle Public Library - Central Library, 1000, 4th Avenue, Seattle, Washington, 98104, United States',
    lat: 47.6067142,
    lon: -122.3326983,
    kind: 'library',
  },
  {
    name: "Howdy Y'all Coffee, 1000, 4th Avenue, Seattle, Washington, 98164, United States",
    lat: 47.6065451,
    lon: -122.3322194,
    kind: 'cafe',
  },
  {
    name: '1000, 4th Avenue, Central Business District, Seattle, Washington, 98104, United States',
    lat: 47.6064367,
    lon: -122.3328731,
    kind: 'toilets',
  },
  {
    name: 'Fountain of Wisdom, 1000, 4th Avenue, Seattle, Washington, 98104, United States',
    lat: 47.6063082,
    lon: -122.332823,
    kind: 'fountain',
  },
  {
    name: 'Seattle Central Library Garage, 1000, 4th Avenue, Seattle, Washington, 98104, United States',
    lat: 47.6069,
    lon: -122.3331,
    kind: 'parking',
  },
];

const failing = (code) =>
  vi.fn(async () => {
    const error = new Error(code);
    error.code = code;
    throw error;
  });

const input = () => document.getElementById('tactileMapAddress');
const searchBtn = () => document.getElementById('tactileMapSearch');
const results = () => document.getElementById('tactileMapResults');
const radios = () => [...results().querySelectorAll('input[type="radio"]')];
const status = () =>
  document.getElementById('tactileMapAddressStatus').textContent;

function mount(searchPlaces) {
  destroyMapPanel();
  initMapPanel(CONFIG, {
    plan: sampleStationPlan(),
    setFile: vi.fn(() => true),
    render: vi.fn(async () => new Uint8Array(84)),
    download: vi.fn(),
    searchPlaces,
  });
}

function type(text) {
  input().value = text;
  input().dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  document.body.innerHTML =
    '<div id="app"><div id="parametersContainer"></div></div>';
  stateManager.setState({
    uploadedFile: { name: 'tactile_map.scad', content: '// tile' },
    outputFormat: 'stl',
    parameters: { label_tape_width_mm: '12.7', title_text: 'Station' },
  });
  vi.clearAllMocks();
});

afterEach(() => {
  destroyMapPanel();
  document.body.innerHTML = '';
});

describe('the address section', () => {
  it('stands in the first step of a place map with its label, sentence and Search button', () => {
    mount(vi.fn(async () => PLACES));
    expect(document.querySelector('#tactileMapPanel h2').textContent).toBe(
      'A place map'
    );
    expect(
      document.getElementById('tactileMapSteps-step-1').contains(input())
    ).toBe(true);
    expect(
      document.querySelector('label[for="tactileMapAddress"]').textContent
    ).toBe('Address or place');
    expect(document.getElementById('tactileMapAddressHelp').textContent).toBe(
      'A street address, an intersection, or the name of a place. Nothing is sent until you press Search.'
    );
    expect(input().getAttribute('type')).toBe('search');
    expect(input().getAttribute('autocomplete')).toBe('off');
    expect(searchBtn().textContent).toBe('Search');
    expect(results().hidden).toBe(true);
    // Shown, not a live region: the panel says each sentence once through
    // the announcer; a live region beside it made NVDA say each one twice.
    const line = document.getElementById('tactileMapAddressStatus');
    expect(line.getAttribute('role')).toBeNull();
    expect(line.getAttribute('aria-live')).toBeNull();
  });

  it('takes back a waiting "Searching..." when the places come back, so it is never said after them', async () => {
    mount(vi.fn(async () => PLACES));
    type('1000 4th Ave, Seattle, WA');
    searchBtn().click();
    await vi.waitFor(() => expect(radios()).toHaveLength(5));
    expect(withdrawAnnouncement).toHaveBeenCalledWith('tactile-map');
  });

  it('searches on the press, says so, lists the places as radios and focuses the first', async () => {
    const searchPlaces = vi.fn(async () => PLACES);
    mount(searchPlaces);
    type('1000 4th Ave, Seattle, WA');
    searchBtn().click();
    expect(status()).toBe('Searching for 1000 4th Ave, Seattle, WA...');
    expect(searchBtn().disabled).toBe(true);
    await vi.waitFor(() => expect(radios()).toHaveLength(5));
    expect(searchPlaces).toHaveBeenCalledWith('1000 4th Ave, Seattle, WA');
    expect(results().hidden).toBe(false);
    expect(results().querySelector('legend').textContent).toBe('Places found');
    expect(
      results().querySelector(`label[for="${radios()[0].id}"]`).textContent
    ).toBe(PLACES[0].name);
    expect(document.activeElement).toBe(radios()[0]);
    expect(status()).toBe('');
    expect(searchBtn().disabled).toBe(false);
    expect(announce).toHaveBeenCalledWith(
      'Searching for 1000 4th Ave, Seattle, WA...',
      {
        source: 'tactile-map',
      }
    );
  });

  it('searches on Enter in the field too, and says what was picked', async () => {
    mount(vi.fn(async () => PLACES));
    type('SeaTac Airport Station');
    input().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    );
    await vi.waitFor(() => expect(radios()).toHaveLength(5));
    radios()[1].click();
    expect(getMapPlace()).toEqual(PLACES[1]);
    expect(status()).toBe(
      `${PLACES[1].name} picked. The preview shows an empty plate until you make the map.`
    );
  });

  it('says when nothing is found, and hides the list', async () => {
    mount(vi.fn(async () => []));
    type('zzzz qqq');
    searchBtn().click();
    await vi.waitFor(() =>
      expect(status()).toBe(
        'No place found for zzzz qqq. Try adding the city or a postal code.'
      )
    );
    expect(results().hidden).toBe(true);
    expect(getMapPlace()).toBeNull();
  });

  it('shows what a search found under its own field, where the person looks, not only in a later step', async () => {
    const note = () => document.getElementById('tactileMapAddressNote');
    let answer = async () => [];
    mount(vi.fn(() => answer()));
    expect(note().hidden).toBe(true);
    expect(input().getAttribute('aria-describedby')).toBe(
      'tactileMapAddressHelp'
    );
    // The line stands in step 1 beside the field, not in step 4's box.
    expect(
      document.getElementById('tactileMapSteps-step-1').contains(note())
    ).toBe(true);
    type('IHDD');
    searchBtn().focus();
    searchBtn().click();
    expect(note().textContent).toBe('Searching for IHDD...');
    await vi.waitFor(() =>
      expect(note().textContent).toBe(
        'No place found for IHDD. Try adding the city or a postal code.'
      )
    );
    expect(note().hidden).toBe(false);
    // Shown, not live: the announcer says the sentence once.
    expect(note().getAttribute('aria-live')).toBeNull();
    // Focus back in the field, whose Search button was off while it searched.
    expect(document.activeElement).toBe(input());
    expect(searchBtn().disabled).toBe(false);
    answer = async () => PLACES;
    type('1000 4th Ave, Seattle, WA');
    searchBtn().click();
    await vi.waitFor(() => expect(radios()).toHaveLength(5));
    expect(note().hidden).toBe(true);
    expect(note().textContent).toBe('');
  });

  it('names what each place found is before its name, and numbers two that would still read the same', async () => {
    const at = { lat: 47.65, lon: -122.3 };
    const places = [
      {
        ...at,
        name: 'University of Washington, 3720, Montlake Boulevard Northeast, Seattle',
        what: 'station',
      },
      { ...at, name: 'Northeast Columbia Road, Seattle', what: 'street' },
      { ...at, name: 'Northeast Columbia Road, Seattle', what: 'service road' },
      { ...at, name: 'Fountain, Seattle', what: 'fountain' },
      { ...at, name: 'Fountain, Seattle', what: 'fountain' },
    ];
    expect(placeLabels(places)).toEqual([
      'Station: University of Washington, 3720, Montlake Boulevard Northeast, Seattle',
      'Street: Northeast Columbia Road, Seattle',
      'Service road: Northeast Columbia Road, Seattle',
      'Fountain: Fountain, Seattle (1 of 2)',
      'Fountain: Fountain, Seattle (2 of 2)',
    ]);
    mount(vi.fn(async () => places));
    type('anything');
    searchBtn().click();
    await vi.waitFor(() => expect(radios()).toHaveLength(5));
    const words = radios().map(
      (r) => results().querySelector(`label[for="${r.id}"]`).textContent
    );
    expect(words).toEqual(placeLabels(places));
    expect(new Set(words).size).toBe(5);
  });

  it('says when no place has the number typed: each place marked, one sentence on what to do, said after the list', async () => {
    const street = {
      name: 'Northeast Columbia Road, South Campus, University District, Seattle, King County, Washington, 98195, United States',
      lat: 47.6487089,
      lon: -122.3075435,
      kind: 'service',
      missingNumber: '1701',
    };
    mount(vi.fn(async () => [street, { ...street, lat: 47.6498576 }]));
    type('1701 NE Columbia Rd, Seattle, WA 98195');
    searchBtn().click();
    await vi.waitFor(() => expect(radios()).toHaveLength(2));
    // Two pieces of one street read the same, so each is numbered.
    expect(
      radios().map(
        (r) => results().querySelector(`label[for="${r.id}"]`).textContent
      )
    ).toEqual([
      `${street.name} (no number 1701 in the map data) (1 of 2)`,
      `${street.name} (no number 1701 in the map data) (2 of 2)`,
    ]);
    const sentence =
      "No place numbered 1701 is in the map data, so the places found lack it. Search the building's name instead, or pick one and drag the destination onto the right building in the editor.";
    expect(status()).toBe(sentence);
    // Shown under the places too: the status box stands in step 4.
    expect(
      document.getElementById('tactileMapPlaceNumberNote').textContent
    ).toBe(sentence);
    expect(
      results().contains(document.getElementById('tactileMapPlaceNumberNote'))
    ).toBe(true);
    expect(announce).toHaveBeenCalledWith(sentence, { source: 'tactile-map' });
    expect(withdrawAnnouncement).not.toHaveBeenCalled();
    radios()[0].click();
    expect(getMapPlace()).toEqual(street);
  });

  it('says when the search did not answer, as an error', async () => {
    mount(failing('no-answer'));
    type('Pike St');
    searchBtn().click();
    await vi.waitFor(() =>
      expect(status()).toBe(
        'The address search did not answer. Check your connection and try again, or use a file instead.'
      )
    );
    expect(announceError).toHaveBeenCalledWith(status(), {
      source: 'tactile-map',
    });
    expect(searchBtn().disabled).toBe(false);
  });

  it('says one search a second when the geocoder refuses the pace', async () => {
    mount(failing('rate'));
    type('Pike St');
    searchBtn().click();
    await vi.waitFor(() =>
      expect(status()).toBe('One search a second; try again in a moment.')
    );
  });

  it('asks for an address before searching nothing, without calling the geocoder', () => {
    const searchPlaces = vi.fn(async () => PLACES);
    mount(searchPlaces);
    type('   ');
    searchBtn().click();
    expect(searchPlaces).not.toHaveBeenCalled();
    expect(status()).toBe('Type an address or a place first.');
  });
});

describe('the pull, sentence by sentence', () => {
  const PLACE = PLACES[0];
  const MAIN = "OpenStreetMap's main server";
  const VK = "VK Maps' server";
  const make = () => document.getElementById('tactileMapMake');

  async function pick(pullArea) {
    destroyMapPanel();
    initMapPanel(CONFIG, {
      plan: sampleStationPlan(),
      setFile: vi.fn(() => true),
      render: vi.fn(async () => new Uint8Array(84)),
      download: vi.fn(),
      searchPlaces: vi.fn(async () => [PLACE]),
      pullArea,
    });
    type('1000 4th Ave, Seattle, WA');
    searchBtn().click();
    await vi.waitFor(() => expect(radios()).toHaveLength(1));
    radios()[0].click();
    vi.clearAllMocks();
  }

  it('says the switch to the second server once, in one sentence, when the main server refuses this site, then the draft, never the counts', async () => {
    await pick(
      vi.fn(async ({ onWait }) => {
        onWait(0, VK, { from: MAIN, reason: 'refused' });
        return { elements: [], bytes: 10, ms: 1, host: VK };
      })
    );
    make().click();
    // No sidewalk in the data: the draft says so, as the last sentence.
    await vi.waitFor(() =>
      expect(status()).toBe(
        'No sidewalks within 30 m of the address. Try a scale with more ground, or another address.'
      )
    );
    expect(announce.mock.calls.map((c) => c[0])).toEqual([
      `Getting map data for 480 by 360 m around ${PLACE.name}...`,
      "OpenStreetMap's main server refused this site's request. Trying VK Maps' server; this can take half a minute.",
    ]);
    expect(announceError.mock.calls.map((c) => c[0])).toEqual([status()]);
  });

  it('names a server that ran out of time, or sent no map data, the same way', async () => {
    await pick(
      vi.fn(async ({ onWait }) => {
        onWait(0, VK, { from: MAIN, reason: 'no-answer' });
        onWait(0, VK, { from: MAIN, reason: 'no-data' });
        return { elements: [], bytes: 10, ms: 1, host: VK };
      })
    );
    make().click();
    await vi.waitFor(() =>
      expect(announce.mock.calls.map((c) => c[0])).toContain(
        "OpenStreetMap's main server sent no map data. Trying VK Maps' server; this can take half a minute."
      )
    );
    expect(announce.mock.calls.map((c) => c[0])).toContain(
      "OpenStreetMap's main server did not answer in time. Trying VK Maps' server; this can take half a minute."
    );
  });

  it('says every stage of a pull that no server answers, in order, and ends on what to do, as an error', async () => {
    await pick(
      vi.fn(async ({ onWait }) => {
        onWait(0, VK, { from: MAIN, reason: 'refused' });
        onWait(30);
        onWait(0, VK, { from: MAIN, reason: 'refused' });
        onWait(60);
        onWait(0, VK, { from: MAIN, reason: 'refused' });
        const error = new Error('busy');
        error.code = 'busy';
        throw error;
      })
    );
    make().click();
    const END =
      'No map server answered. Try again in a few minutes, or export the area from openstreetmap.org and use the file instead.';
    await vi.waitFor(() => expect(status()).toBe(END));
    const SWITCH =
      "OpenStreetMap's main server refused this site's request. Trying VK Maps' server; this can take half a minute.";
    expect(announce.mock.calls.map((c) => c[0])).toEqual([
      `Getting map data for 480 by 360 m around ${PLACE.name}...`,
      SWITCH,
      'No map server answered. Trying again in 30 seconds.',
      SWITCH,
      'No map server answered. Trying again in 60 seconds.',
      SWITCH,
    ]);
    expect(announceError.mock.calls.map((c) => c[0])).toEqual([END]);
    expect(make().disabled).toBe(false);
  });
});

describe('the waiting plate and the status box', () => {
  const PLACE = PLACES[0];
  const make = () => document.getElementById('tactileMapMake');
  const box = () => document.getElementById('tactileMapAddressStatus');
  const next = () => document.getElementById('tactileMapSteps-next');
  const ELEMENTS = () =>
    JSON.parse(
      readFileSync('tests/fixtures/tactile-map/overpass-20.json', 'utf8')
    ).elements.map(trimElement);
  const params = () => stateManager.getState().parameters;
  const DATA = { elements: [], bytes: 10, ms: 1, host: "VK Maps' server" };
  // Making a map loads the draft code on first use, and a full board on a
  // busy machine has stretched that past the one-second default; the case's
  // own limit is ten seconds.
  const MADE = { timeout: 8000 };

  function mountWith(extra = {}) {
    destroyMapPanel();
    initMapPanel(
      { ...CONFIG, titleParam: 'title_text' },
      {
        plan: sampleStationPlan(),
        setFile: vi.fn(() => true),
        render: vi.fn(async () => new Uint8Array(84)),
        download: vi.fn(),
        searchPlaces: vi.fn(async () => [PLACE]),
        ...extra,
      }
    );
  }

  async function pickFirst() {
    type('1000 4th Ave, Seattle, WA');
    searchBtn().click();
    await vi.waitFor(() => expect(radios()).toHaveLength(1));
    radios()[0].click();
  }

  it('is a box directly under Make the map, shown and not live, and hidden while empty', () => {
    mountWith();
    expect(box().classList.contains('tactile-map-status-box')).toBe(true);
    expect(box().previousElementSibling.id).toBe('tactileMapMakeRow');
    expect(box().getAttribute('role')).toBeNull();
    expect(box().getAttribute('aria-live')).toBeNull();
    expect(box().textContent).toBe('');
  });

  it('starts a place map on an empty plate of the same size, titled NO MAP YET, never the sample station, and says so with the pick', async () => {
    mountWith();
    const plan = getMapPlan();
    expect(plan.features).toEqual([]);
    expect(plan.size).toEqual({ w: 480, h: 360 });
    expect(plan.meta.waiting).toBe(true);
    expect(plan.meta.title).toBe('NO MAP YET');
    expect(params().title_text).toBe('NO MAP YET');
    await pickFirst();
    expect(box().textContent).toBe(
      `${PLACE.name} picked. The preview shows an empty plate until you make the map.`
    );
    expect(announce).toHaveBeenLastCalledWith(box().textContent, {
      source: 'tactile-map',
    });
  });

  it('holds the Make the map step until the map is made, saying why, then lets it go on', async () => {
    const editor = { open: vi.fn() };
    mountWith({
      pullArea: vi.fn(async () => ({ ...DATA, elements: ELEMENTS() })),
      getEditor: async () => editor,
    });
    await pickFirst();
    next().click();
    next().click();
    next().click();
    expect(document.getElementById('tactileMapSteps-heading').textContent).toBe(
      'Step 4 of 5: Make the map'
    );
    expect(next().disabled).toBe(true);
    expect(document.getElementById('tactileMapSteps-reason').textContent).toBe(
      'Make the map first.'
    );
    make().click();
    await vi.waitFor(() => expect(editor.open).toHaveBeenCalled(), MADE);
    expect(next().disabled).toBe(false);
  });

  it('comes back from a saved project as it was: the map, its place, its choices and its step', async () => {
    const editor = { open: vi.fn() };
    const options = {
      pullArea: vi.fn(async () => ({ ...DATA, elements: ELEMENTS() })),
      getEditor: async () => editor,
    };
    mountWith(options);
    await pickFirst();
    next().click();
    document.getElementById('tactileMapScale-block').click();
    next().click();
    next().click();
    make().click();
    await vi.waitFor(() => expect(editor.open).toHaveBeenCalled(), MADE);
    const plan = JSON.parse(JSON.stringify(getMapPlan()));
    expect(plan.features.length).toBeGreaterThan(0);
    const kept = JSON.parse(
      JSON.stringify(stateManager.projectSettings().panel)
    );

    mountWith({ ...options, kept });

    expect(JSON.parse(JSON.stringify(getMapPlan()))).toEqual(plan);
    expect(getMapPlace()).toEqual(PLACE);
    expect(input().value).toBe('1000 4th Ave, Seattle, WA');
    expect(document.getElementById('tactileMapScale-block').checked).toBe(true);
    expect(document.getElementById('tactileMapSteps-heading').textContent).toBe(
      'Step 4 of 5: Make the map'
    );
    expect(next().disabled).toBe(false);
    // Nothing is lost by leaving a map just opened, until something changes.
    stateManager.markProjectSaved(stateManager.projectPoint());
    expect(stateManager.hasUnsavedWork()).toBe(false);
    type('Pike Place Market');
    expect(stateManager.hasUnsavedWork()).toBe(true);
  });

  it('keeps nothing of a map before its type is chosen', () => {
    destroyMapPanel();
    initMapPanel({ ...CONFIG, type: null }, { plan: sampleStationPlan() });
    expect(stateManager.projectSettings().panel).toBeNull();
  });

  it('shows a failed pull as a failure: the box marked failed, the failure first, Make still disabled with its reason', async () => {
    const busy = Object.assign(new Error('busy'), { code: 'busy' });
    mountWith({
      pullArea: vi.fn(async () => {
        throw busy;
      }),
    });
    await pickFirst();
    make().click();
    await vi.waitFor(() =>
      expect(box().classList.contains('is-failed')).toBe(true)
    );
    expect(box().textContent.startsWith('No map server answered.')).toBe(true);
    expect(make().disabled).toBe(false);
    // The next sentence that is not a failure clears the mark.
    type('1000 4th Ave, Seattle, WA');
    searchBtn().click();
    await vi.waitFor(() =>
      expect(box().classList.contains('is-failed')).toBe(false)
    );
  });

  it('Edit drawing as a map on the empty plate says what to do instead of opening the editor', async () => {
    const editor = { open: vi.fn() };
    mountWith({ getEditor: async () => editor });
    await pickFirst();
    document.getElementById('tactileMapEditDrawing').click();
    await vi.waitFor(() =>
      expect(
        document.getElementById('tactileMapDrawingStatus').textContent
      ).toBe(
        'No map yet. Make the map first, or choose a drawing for the map file.'
      )
    );
    expect(editor.open).not.toHaveBeenCalled();
  });

  it('clears the NO MAP YET title when a draft is made, and keeps a title the person typed', async () => {
    const elements = JSON.parse(
      readFileSync('tests/fixtures/tactile-map/overpass-20.json', 'utf8')
    ).elements.map(trimElement);
    const editor = { open: vi.fn() };
    const pullArea = vi.fn(async () => ({ ...DATA, elements }));
    mountWith({ pullArea, getEditor: async () => editor });
    await pickFirst();
    expect(params().title_text).toBe('NO MAP YET');
    make().click();
    await vi.waitFor(() => expect(editor.open).toHaveBeenCalled(), MADE);
    expect(params().title_text).toBe('');
    expect(getMapPlan().meta.waiting).toBeFalsy();

    // A title typed while waiting stays through the draft.
    mountWith({ pullArea, getEditor: async () => editor });
    await pickFirst();
    stateManager.setState({
      parameters: { ...params(), title_text: 'Gates Center' },
    });
    make().click();
    await vi.waitFor(() => expect(editor.open).toHaveBeenCalledTimes(2), MADE);
    expect(params().title_text).toBe('Gates Center');
  });

  it('never replaces a draft already made when another place is picked', async () => {
    const elements = JSON.parse(
      readFileSync('tests/fixtures/tactile-map/overpass-20.json', 'utf8')
    ).elements.map(trimElement);
    const editor = { open: vi.fn() };
    mountWith({
      pullArea: vi.fn(async () => ({ ...DATA, elements })),
      getEditor: async () => editor,
    });
    await pickFirst();
    make().click();
    await vi.waitFor(() => expect(editor.open).toHaveBeenCalled(), MADE);
    const drafted = getMapPlan();
    expect(drafted.features.length).toBeGreaterThan(0);
    await pickFirst();
    expect(getMapPlan()).toBe(drafted);
    expect(params().title_text).toBe('');
  });
});

describe('the live line under the detail levels', () => {
  it('says one feature and one symbol in the singular', () => {
    expect(ADDRESS_STRINGS.detailCount(1, 1)).toBe(
      '1 feature on, 1 different symbol.'
    );
    expect(ADDRESS_STRINGS.detailCount(19, 5)).toBe(
      '19 features on, 5 different symbols.'
    );
    const warning = '11 different symbols: more than 10 is hard to remember.';
    expect(ADDRESS_STRINGS.detailCountWarned(1, warning)).toBe(
      `1 feature on, ${warning}`
    );
    expect(ADDRESS_STRINGS.detailCountWarned(301, warning)).toBe(
      `301 features on, ${warning}`
    );
  });

  it("says the draft's one warning in the singular", () => {
    expect(ADDRESS_STRINGS.draftReady(22, 693, 1)).toBe(
      'Draft map ready: 22 of 693 features on; 1 warning. Choose what stays.'
    );
    expect(ADDRESS_STRINGS.draftReady(122, 693, 24)).toBe(
      'Draft map ready: 122 of 693 features on; 24 warnings. Choose what stays.'
    );
  });
});

describe('Generate during the map steps', () => {
  it('is held on steps 1 to 4 and free on step 5; going back holds it again, the panel leaving frees it', () => {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<button type="button" id="primaryActionBtn">Generate</button>'
    );
    const generate = document.getElementById('primaryActionBtn');
    mount(vi.fn(async () => PLACES));
    const panel = document.getElementById('tactileMapPanel').__forgeMapPanel;
    expect(generate.getAttribute('aria-disabled')).toBe('true');
    expect(generate.disabled).toBe(false);
    panel.steps.show(4);
    expect(generate.hasAttribute('aria-disabled')).toBe(false);
    panel.steps.show(1);
    expect(generate.getAttribute('aria-disabled')).toBe('true');
    destroyMapPanel();
    expect(generate.hasAttribute('aria-disabled')).toBe(false);
  });

  it('names the last step in the note a press shows', () => {
    expect(STEP_STRINGS.generateHeld(5, 'Check and print')).toBe(
      "Finish the map's steps first. Generate works at step 5, Check and print."
    );
  });
});
