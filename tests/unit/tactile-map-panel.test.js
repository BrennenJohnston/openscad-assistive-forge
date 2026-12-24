/**
 * The Tactile Map Designer panel: the bed, the plates and the plate picker
 * above the tile's controls, writing the levels file and the plate's size
 * into the parameters; and the button that renders every plate into one
 * archive.
 *
 * The UI generator and the announcer are mocked; parameter writes land in
 * the real stateManager so the panel's read-back paths run. A render is a
 * stub that answers with 84 bytes (an empty binary STL), and the download
 * is caught instead of saved.
 *
 * @license GPL-3.0-or-later
 */

import {
  NORTH_ARROW_COLUMN_MM,
  northZones,
} from '../../src/js/tactile-map/keep-clear.js';
import { pullTiles } from '../../src/js/tactile-map/osm-tiles.js';
import { groundBox } from '../../src/js/tactile-map/scales.js';
import { numberNamed } from '../../src/js/tactile-map/map-numbers.js';
import {
  CONE_CUT_SENTENCE,
  crossesSeam,
} from '../../src/js/tactile-map/identifiers.js';
import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { layKeyOnBeds } from '../../src/js/tactile-map/key-beds.js';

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
  announceImmediate: vi.fn(),
  announceChange: vi.fn(),
  announceError: vi.fn(),
  withdrawAnnouncement: vi.fn(),
}));

import {
  initMapPanel,
  destroyMapPanel,
  isMapPanelActive,
  getMapPlace,
  getMapData,
  getMapPlan,
} from '../../src/js/tactile-map/map-panel.js';
import {
  projectLatLon,
  trimElement,
} from '../../src/js/tactile-map/osm-geometry.js';
import {
  setDesignFitBoxMm,
  setMapDrawingSizer,
  setPanelWritten,
  setParameterValue,
} from '../../src/js/ui-generator.js';
import {
  drawingFromPlan,
  rowOrder,
} from '../../src/js/tactile-map/plan-drawing.js';
import { settingsForSet } from '../../src/js/tactile-map/levels-svg.js';
import { announce, announceError } from '../../src/js/announcer.js';
import { stateManager } from '../../src/js/state.js';
import { sampleStationPlan } from '../../src/js/tactile-map/plan.js';
import {
  ISSUES_URL,
  PROTOTYPE_NOTE,
  PROTOTYPE_README,
  WORKFLOW_STRINGS,
} from '../../src/js/tactile-map/map-types.js';
import {
  BUILT_IN_SYMBOLS,
  DESTINATION_CONE_MM,
  activeLibrary,
  activeSetKey,
  setActiveSet,
  setLibrary,
} from '../../src/js/tactile-map/symbol-library.js';
import { EDITOR_STRINGS } from '../../src/js/drawing-editor/strings.js';
import { analyzeSvg } from '../../src/js/svg-preparer.js';
import { makeOwnClass } from '../../src/js/tactile-map/map-classes.js';
import { ringsFromPathData } from '../../src/js/ring-geometry.js';
import { svgToDataUrl, dataUrlToText } from '../../src/js/svg-text-encoding.js';

const CONFIG = {
  mapFileParam: 'map_file',
  widthParam: 'map_width_mm',
  heightParam: 'map_height_mm',
  plateIdParam: 'plate_id',
  plateShowsTitleParam: 'plate_shows_title',
  plateShowsNorthParam: 'plate_shows_north',
};

const SETTLE = { timeout: 4000, interval: 25 };
const EMPTY_STL = () => new Uint8Array(84);
const summary = () => document.getElementById('tactileMapSummary').textContent;

// The panel and everything it pulls in (the levels builder, the splitter,
// the plan from a drawing, the symbol library) ride the app's entry chunk
// only if the file handler imports them statically. It must not: the map
// code loads when a map tile opens.
describe('the panel as a lazy chunk', () => {
  it('the file handler imports the panel with import(), never statically', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'src', 'js', 'file-handler.js'),
      'utf8'
    );
    expect(source).not.toMatch(
      /^import\s[^;]*from\s+'\.\/tactile-map\/map-panel\.js'/m
    );
    expect(source).toMatch(/import\(\s*'\.\/tactile-map\/map-panel\.js'\s*\)/);
    // And nothing else in the entry's reach imports a map module statically
    // (the drawing editor's own import rides its lazy chunk).
    const entryFiles = ['main.js', 'js/file-handler.js', 'js/ui-generator.js'];
    for (const file of entryFiles) {
      const text = fs.readFileSync(
        path.join(process.cwd(), 'src', file),
        'utf8'
      );
      expect(text, file).not.toMatch(
        /^import\s[^;]*from\s+'[./]*\/tactile-map\//m
      );
    }
  });
});
const status = () =>
  document.getElementById('tactileMapRenderStatus').textContent;
const params = () => stateManager.getState().parameters || {};
const click = (id) => document.getElementById(id).click();

let files;
let downloads;

/**
 * A stand-in for the braille translator: a cell per letter, none for a
 * space, so the counts are known (jsdom has no worker for the real one).
 */
const letterBraille = vi.fn(async (text) =>
  '⠁'.repeat(String(text).replace(/\s+/g, '').length)
);

function mount({ type = 'drawing', config = {}, ...options } = {}) {
  destroyMapPanel();
  initMapPanel(
    { ...CONFIG, ...config, type },
    {
      plan: sampleStationPlan(),
      setFile: vi.fn((name, fileName, svg) => {
        files.push({ name, fileName, svg });
        return true;
      }),
      render: vi.fn(async () => EMPTY_STL()),
      download: vi.fn((bytes, name, format) => {
        downloads.push({ bytes, name, format });
      }),
      translate: letterBraille,
      ...options,
    }
  );
}

async function readZip() {
  await vi.waitFor(() => expect(downloads.length).toBe(1), SETTLE);
  const zip = await JSZip.loadAsync(downloads[0].bytes);
  const names = Object.keys(zip.files).sort();
  return { zip, names, readme: await zip.file('README.txt').async('string') };
}

beforeEach(() => {
  document.body.innerHTML =
    '<div id="app"><div id="parametersContainer"></div></div>';
  stateManager.setState({
    uploadedFile: { name: 'tactile_map.scad', content: '// tile' },
    outputFormat: 'stl',
    parameters: {
      label_tape_width_mm: '12.7',
      base_thickness_mm: '0.4',
      level_step_mm: '0.6',
      symbol_step_mm: '0.8',
      levels_used: '3',
      print_style: 'Thin plates for a backing board',
      title_text: 'Station',
    },
  });
  files = [];
  downloads = [];
  vi.clearAllMocks();
  mount();
});

afterEach(() => {
  destroyMapPanel();
  document.body.innerHTML = '';
});

describe('the map types and their steps', () => {
  const heading = () => document.querySelector('#tactileMapPanel h2');
  const stepHeading = () => document.getElementById('tactileMapSteps-heading');
  const next = () => document.getElementById('tactileMapSteps-next');
  const back = () => document.getElementById('tactileMapSteps-back');

  it('with no type asks what map to make: three radios, each with its sentence, and Next waiting for a choice', () => {
    mount({ type: null });
    expect(heading().textContent).toBe('What map do you want to make?');
    expect(
      document.getElementById('tactileMapPanel').hasAttribute('data-map-type')
    ).toBe(false);
    const radios = [
      ...document.querySelectorAll('#tactileMapChooser input[type="radio"]'),
    ];
    expect(radios.map((r) => r.value)).toEqual(['place', 'route', 'drawing']);
    expect(
      radios.map(
        (r) => document.querySelector(`label[for="${r.id}"]`).textContent
      )
    ).toEqual(['A place map', 'A route map', 'A map from your drawing']);
    const described = document.getElementById(
      radios[1].getAttribute('aria-describedby')
    );
    expect(described.textContent).toBe(
      'From one place to another, on foot or by bus and train, with the turns, crossings and steps on the way.'
    );
    expect(
      document.querySelector('#tactileMapChooser legend').textContent
    ).toBe('Map type');
    const go = document.getElementById('tactileMapChooserNext');
    expect(go.disabled).toBe(true);
    expect(document.getElementById('tactileMapChooserReason').textContent).toBe(
      'Choose a map type first.'
    );
    // Nothing of a type's steps is on the page yet.
    expect(document.getElementById('tactileMapAddress')).toBeNull();
  });

  it('says under its heading, on the chooser and in the steps, that the map maker is a prototype, with a link to report a mistake in a new tab', () => {
    mount({ type: null });
    const note = () => document.getElementById('tactileMapPrototype');
    const check = () => {
      expect(note().tagName).toBe('P');
      expect(note().previousElementSibling).toBe(heading());
      expect(note().nextElementSibling.id).toBe('tactileMapWorkflow');
      expect(note().textContent).toBe(PROTOTYPE_NOTE.join(''));
      const link = note().querySelector('a');
      expect(link.textContent).toBe('GitHub Issues (opens in a new tab)');
      expect(link.getAttribute('href')).toBe(ISSUES_URL);
      expect(link.target).toBe('_blank');
      expect(link.rel).toBe('noopener noreferrer');
    };
    check();
    const place = document.getElementById('tactileMapType-place');
    place.checked = true;
    place.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('tactileMapChooserNext').click();
    expect(heading().textContent).toBe('A place map');
    check();
    expect(document.querySelectorAll('#tactileMapPrototype')).toHaveLength(1);
  });

  it('choosing a route map opens its steps on the first, focused, and Back returns to the choice with the route still ticked', () => {
    mount({ type: null });
    const route = document.getElementById('tactileMapType-route');
    route.checked = true;
    route.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('tactileMapChooserNext').click();
    expect(heading().textContent).toBe('A route map');
    expect(
      document.getElementById('tactileMapPanel').getAttribute('data-map-type')
    ).toBe('route');
    expect(stepHeading().textContent).toBe('Step 1 of 6: From and To');
    expect(document.activeElement).toBe(stepHeading());
    // The route's first step holds both places, labeled From and To.
    const first = document.getElementById('tactileMapSteps-step-1');
    expect(first.querySelector('#tactileMapAddress')).toBeTruthy();
    expect(first.querySelector('#tactileMapTo')).toBeTruthy();
    expect(
      document.querySelector('label[for="tactileMapAddress"]').textContent
    ).toBe('From');
    expect(
      document.querySelector('label[for="tactileMapTo"]').textContent
    ).toBe('To');
    // A route map shows the empty plate, never the sample station.
    expect(getMapPlan().meta.waiting).toBe(true);
    back().click();
    expect(heading().textContent).toBe('What map do you want to make?');
    expect(document.getElementById('tactileMapType-route').checked).toBe(true);
  });

  it("lays a place map's controls out one step at a time: where, how much ground, what to show, make, check and print", () => {
    mount({ type: 'place' });
    const step = (n) => document.getElementById(`tactileMapSteps-step-${n}`);
    expect(step(1).querySelector('#tactileMapAddress')).toBeTruthy();
    expect(step(1).querySelector('#tactileMapTo')).toBeNull();
    expect(document.getElementById('tactileMapTo')).toBeNull();
    expect(step(2).querySelector('#tactileMapScale')).toBeTruthy();
    // The size and the bed beside the scale; width and height say which way
    // the plate lies, so no orientation.
    expect(step(2).querySelector('#tactileMapSizeW')).toBeTruthy();
    expect(step(2).querySelector('#tactileMapSizeH')).toBeTruthy();
    expect(step(2).querySelector('#tactileMapBed')).toBeTruthy();
    expect(document.getElementById('tactileMapOrientation')).toBeNull();
    expect(step(3).querySelector('#tactileMapDetail')).toBeTruthy();
    expect(step(3).querySelector('#tactileMapGroups')).toBeTruthy();
    expect(step(3).querySelector('#tactileMapSteep')).toBeTruthy();
    expect(step(4).querySelector('#tactileMapMake')).toBeTruthy();
    // A file does for a place, so its button stands beside the search too.
    expect(step(1).querySelector('#tactileMapLoadFile')).toBeTruthy();
    expect(step(5).querySelector('#tactileMapBed')).toBeNull();
    // Only the bed moves: the plates' summary and the sheet's settings stay.
    expect(step(5).querySelector('#tactileMapSummary')).toBeTruthy();
    expect(step(2).querySelector('#tactileMapSummary')).toBeNull();
    expect(step(5).querySelector('#tactileMapRenderAll')).toBeTruthy();
    expect(step(5).querySelector('#tactileMapEditDrawing')).toBeTruthy();
    expect([1, 2, 3, 4, 5].map((n) => step(n).hidden)).toEqual([
      false,
      true,
      true,
      true,
      true,
    ]);
    // Next waits for a place on the first step.
    expect(next().disabled).toBe(true);
    expect(document.getElementById('tactileMapSteps-reason').textContent).toBe(
      'Pick a place first, or use a file instead.'
    );
    // A place map shows the empty plate from the start.
    expect(getMapPlan().meta.waiting).toBe(true);
    expect(params().title_text).toBe('Station');
  });

  it('describes the print bed where it is chosen: by the plates under the size for a place or route map, by the first sentence of Check and print for a drawing', () => {
    const bed = () => document.getElementById('tactileMapBed');
    const describedBy = () =>
      document.getElementById(bed().getAttribute('aria-describedby'));
    const intro = () => document.getElementById('tactileMapHelp').textContent;
    const rest =
      ' Choose a plate to preview and export it; Whole map shows everything at once.';
    mount({ type: 'place' });
    expect(describedBy().id).toBe('tactileMapSizeResult');
    expect(intro()).toBe(
      'The map splits into equal plates for the print bed chosen in step 2.' +
        rest
    );
    mount({ type: 'route' });
    expect(describedBy().id).toBe('tactileMapSizeResult');
    expect(intro()).toBe(
      'The map splits into equal plates for the print bed chosen in step 4.' +
        rest
    );
    mount({ type: 'drawing' });
    expect(describedBy().id).toBe('tactileMapHelp');
    expect(intro()).toBe(
      'Pick your printer’s bed and the map splits into equal plates.' + rest
    );
  });

  it("lays a route map's second step out as how you travel, then the choice of steps on the way, allowed and marked first", () => {
    mount({ type: 'route' });
    const two = document.getElementById('tactileMapSteps-step-2');
    expect(
      [...two.querySelectorAll(':scope > fieldset > legend')].map(
        (l) => l.textContent
      )
    ).toEqual(['On foot, or by bus and train?', 'Steps on the way']);
    const steps = two.querySelector('#tactileMapStepsChoice');
    const radios = [...steps.querySelectorAll('input[type="radio"]')];
    expect(
      radios.map((r) => [
        document.querySelector(`label[for="${r.id}"]`).textContent,
        r.checked,
      ])
    ).toEqual([
      ['Allowed, and marked on the map', true],
      ['Avoided where another way exists', false],
    ]);
    expect(document.getElementById('tactileMapRadius')).toBeNull();
  });

  it('lays a map from a drawing out with its width, its door and the plates, and keeps the sample station', () => {
    stateManager.setState({
      parameters: { ...params(), map_file: 'sample_station.svg' },
    });
    mount({ type: 'drawing' });
    const step = (n) => document.getElementById(`tactileMapSteps-step-${n}`);
    expect(step(1).textContent).toContain(
      'Choose an SVG or a DXF drawing, or a photo to trace. Until you choose one, the map uses the sample station.'
    );
    expect(step(2).querySelector('#tactileMapDrawingWidth')).toBeTruthy();
    expect(step(3).querySelector('#tactileMapEditDrawing')).toBeTruthy();
    expect(step(5).querySelector('#tactileMapBed')).toBeTruthy();
    expect(document.getElementById('tactileMapAddress')).toBeNull();
    expect(getMapPlan().meta.waiting).toBeFalsy();
    expect(next().disabled).toBe(false);
  });
});

describe("a map from a drawing's first step", () => {
  const next = () => document.getElementById('tactileMapSteps-next');
  const reason = () => document.getElementById('tactileMapSteps-reason');
  const stepOne = () => document.getElementById('tactileMapSteps-step-1');
  const group = () => document.querySelector('#parametersContainer details');

  // The tile's Map file control as the Customizer builds it: a group with
  // the file control and the map's width after it.
  function buildCustomizer() {
    document.getElementById('parametersContainer').innerHTML =
      '<div class="forge-disclosure-row"><details class="param-group" open>' +
      '<summary>Map file</summary>' +
      '<div class="param-control param-control--file">' +
      '<label for="param-map_file">Map file</label>' +
      '<input type="file" id="param-map_file"></div>' +
      '<div class="param-control"><input id="param-map_width_mm"></div>' +
      '</details></div>';
    return document.getElementById('param-map_file').closest('.param-control');
  }
  const holdFile = (value) =>
    stateManager.setState({ parameters: { ...params(), map_file: value } });
  const atHome = (control) =>
    control.parentNode === group() &&
    control.nextElementSibling?.querySelector('#param-map_width_mm');

  it('leaves a file on its way in the Map file control: no file of its own over it until it lands', async () => {
    holdFile('sample_station.svg');
    const control = buildCustomizer();
    mount({ type: 'drawing' });
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    const written = files.length;
    control.dataset.picture = 'arriving';
    document.getElementById('tactileMapPanel').__forgeMapPanel.schedule(0);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(files).toHaveLength(written);
    // Only a picture has anything for the person to do first.
    expect(next().disabled).toBe(false);
    // It came to nothing: the file that waited is written.
    delete control.dataset.picture;
    await vi.waitFor(() => expect(files).toHaveLength(written + 1), SETTLE);
  });

  it('leaves a picture in the Map file control until it is converted: no file of its own over it, and Next waits', async () => {
    holdFile('sample_station.svg');
    const control = buildCustomizer();
    mount({ type: 'drawing' });
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    expect(next().disabled).toBe(false);
    control.dataset.picture = 'waiting';
    await vi.waitFor(() => expect(next().disabled).toBe(true));
    expect(reason().textContent).toBe('Convert the picture first.');
    const written = files.length;
    const p = document.getElementById('tactileMapPanel').__forgeMapPanel;
    p.schedule(0);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(files).toHaveLength(written);
    delete control.dataset.picture;
    await vi.waitFor(() => expect(next().disabled).toBe(false));
    expect(reason().textContent).toBe('');
    await vi.waitFor(() => expect(files).toHaveLength(written + 1), SETTLE);
  });

  it("holds the tile's Map file control in step 1 under its note, out of the Customizer", () => {
    holdFile('sample_station.svg');
    const control = buildCustomizer();
    mount({ type: 'drawing' });
    expect(stepOne().contains(control)).toBe(true);
    const note = stepOne().querySelector('.braille-panel-help');
    expect(note.textContent).toBe(
      'Choose an SVG or a DXF drawing, or a photo to trace. Until you choose one, the map uses the sample station.'
    );
    expect(
      note.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(group().querySelector('#param-map_file')).toBeNull();
    expect(group().querySelector('#param-map_width_mm')).toBeTruthy();
    expect(document.querySelectorAll('#param-map_file')).toHaveLength(1);
  });

  it('gives the control back to its place in the Customizer for another map type, in the Alt View and when the panel goes', async () => {
    holdFile('sample_station.svg');
    const control = buildCustomizer();
    mount({ type: 'drawing' });
    document.getElementById('tactileMapSteps-back').click();
    expect(atHome(control)).toBeTruthy();
    const place = document.getElementById('tactileMapType-place');
    place.checked = true;
    place.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('tactileMapChooserNext').click();
    expect(atHome(control)).toBeTruthy();

    mount({ type: 'drawing' });
    expect(stepOne().contains(control)).toBe(true);
    const root = document.documentElement;
    root.setAttribute('data-ui-variant', 'mono');
    try {
      await vi.waitFor(() => expect(atHome(control)).toBeTruthy(), SETTLE);
      root.removeAttribute('data-ui-variant');
      await vi.waitFor(
        () => expect(stepOne().contains(control)).toBe(true),
        SETTLE
      );
    } finally {
      root.removeAttribute('data-ui-variant');
    }

    destroyMapPanel();
    expect(atHome(control)).toBeTruthy();
  });

  it('takes the new control when the Customizer builds its controls again, and leaves no copy behind', async () => {
    holdFile('sample_station.svg');
    const first = buildCustomizer();
    mount({ type: 'drawing' });
    expect(stepOne().contains(first)).toBe(true);
    const second = buildCustomizer();
    await vi.waitFor(
      () => expect(stepOne().contains(second)).toBe(true),
      SETTLE
    );
    expect(first.isConnected).toBe(false);
    expect(document.querySelectorAll('#param-map_file')).toHaveLength(1);
    expect(group().querySelector('#param-map_file')).toBeNull();
  });

  it("shows the control at the Customizer's detail level, and follows a change of it", async () => {
    holdFile('sample_station.svg');
    const container = document.getElementById('parametersContainer');
    container.dataset.detailLevel = 'show';
    const control = buildCustomizer();
    mount({ type: 'drawing' });
    expect(control.closest('[data-detail-level]').dataset.detailLevel).toBe(
      'show'
    );
    container.dataset.detailLevel = 'hide';
    await vi.waitFor(
      () =>
        expect(control.closest('[data-detail-level]').dataset.detailLevel).toBe(
          'hide'
        ),
      SETTLE
    );
  });

  it('waits on step 1 with its reason while the control holds no file, and goes on once it holds one', async () => {
    holdFile(null);
    buildCustomizer();
    mount({ type: 'drawing' });
    expect(next().disabled).toBe(true);
    expect(reason().textContent).toBe('Choose a drawing first.');
    expect(next().getAttribute('aria-describedby')).toBe(reason().id);
    holdFile({ name: 'station.svg', data: svgToDataUrl(DRAWING) });
    await vi.waitFor(() => expect(next().disabled).toBe(false), SETTLE);
    expect(reason().textContent).toBe('');
  });
});

describe('the map panel', () => {
  it('mounts above the parameter controls with its heading and the bed menu', () => {
    const section = document.getElementById('tactileMapPanel');
    expect(section).toBeTruthy();
    expect(section.nextElementSibling.id).toBe('parametersContainer');
    // The heading names the map type the panel works on.
    expect(section.querySelector('h2').textContent).toBe(
      'A map from your drawing'
    );
    const select = document.getElementById('tactileMapBed');
    expect(select.options.length).toBe(9);
    expect(select.options[0].textContent).toBe(
      'Bambu Lab X1C, P1S or P1P (256 x 256 mm)'
    );
    expect(isMapPanelActive()).toBe(true);
  });

  // The sample's 480 x 360 mm face in its 10 mm band is a 500 x 380 mm sheet.
  it('says four plates of 250 x 190 for the sample in its band on an X1C, then nine on an A1 mini', async () => {
    await vi.waitFor(
      () => expect(summary()).toBe('4 plates of 250 x 190 mm, A1 to B2.'),
      SETTLE
    );
    const select = document.getElementById('tactileMapBed');
    select.value = 'a1-mini';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(
      () => expect(summary()).toBe('9 plates of 166.7 x 126.7 mm, A1 to C3.'),
      SETTLE
    );
    const radios = [
      ...document.querySelectorAll('#tactileMapPlates input[type="radio"]'),
    ];
    expect(radios.map((r) => r.value)).toEqual([
      'whole',
      'A1',
      'A2',
      'A3',
      'B1',
      'B2',
      'B3',
      'C1',
      'C2',
      'C3',
    ]);
  });

  it('writes plate B2 as a 250 x 190 levels file and its size, then the whole sheet again', async () => {
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    const before = files.length;
    const b2 = document.querySelector('#tactileMapPlates input[value="B2"]');
    b2.checked = true;
    b2.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(
      () => expect(files.length).toBeGreaterThan(before),
      SETTLE
    );
    const last = files[files.length - 1];
    expect(last.name).toBe('map_file');
    expect(last.fileName).toBe('levels_B2.svg');
    expect(last.svg).toMatch(/viewBox="0 0 250 190"/);
    expect(String(params().map_width_mm)).toBe('250');
    expect(String(params().map_height_mm)).toBe('190');
    expect(setParameterValue).toHaveBeenCalledWith('map_width_mm', 250);
    expect(announce).toHaveBeenCalledWith(
      'Showing plate B2.',
      expect.anything()
    );

    const whole = document.querySelector(
      '#tactileMapPlates input[value="whole"]'
    );
    whole.checked = true;
    whole.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(
      () => expect(String(params().map_width_mm)).toBe('500'),
      SETTLE
    );
    expect(String(params().map_height_mm)).toBe('380');
    expect(files[files.length - 1].fileName).toBe('levels_whole.svg');
    expect(announce).toHaveBeenCalledWith(
      'Showing the whole map.',
      expect.anything()
    );
  });

  it('turns the title and the north cue off on every plate but the top corners, and on again for the whole map', async () => {
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    const choose = async (id) => {
      const radio = document.querySelector(
        `#tactileMapPlates input[value="${id}"]`
      );
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
      const fileName = id === 'whole' ? 'levels_whole.svg' : `levels_${id}.svg`;
      await vi.waitFor(
        () => expect(files[files.length - 1].fileName).toBe(fileName),
        SETTLE
      );
      return [params().plate_shows_title, params().plate_shows_north];
    };
    expect(await choose('A1')).toEqual(['yes', 'no']);
    expect(await choose('A2')).toEqual(['no', 'yes']);
    expect(await choose('B1')).toEqual(['no', 'no']);
    expect(await choose('whole')).toEqual(['yes', 'yes']);
    // A north line runs along the whole top row.
    stateManager.setState({
      parameters: { ...params(), north_cue: 'North line' },
    });
    expect(await choose('A1')).toEqual(['yes', 'yes']);
    expect(await choose('B2')).toEqual(['no', 'no']);
  });

  // A tile that hands the panel its title gets the title on a band above
  // the map: STATION on one 16 mm line is 41 mm of band (16 x 1.35 and
  // 9.525 clear above and below, rounded up), and the 500 x 421 mm sheet still cuts
  // into two rows on an X1C, so the band rides in row A.
  it('with a title parameter the title stands on its band: no plate draws the model title, the rows go to the plates that hold them, and Inside puts it back on A1', async () => {
    mount({
      config: {
        titleParam: 'title_text',
        raisedWordsParam: 'raised_words',
        marginParam: 'margin_mm',
        titleBandParam: 'title_band_mm',
      },
    });
    await vi.waitFor(
      () => expect(summary()).toBe('4 plates of 250 x 210.5 mm, A1 to B2.'),
      SETTLE
    );
    expect(String(params().margin_mm)).toBe('10');
    expect(String(params().title_band_mm)).toBe('41');
    expect(params().plate_shows_title).toBe('no');
    expect(params().raised_words).toBe('100:3855:160:0:STATION');
    const choose = async (id) => {
      const radio = document.querySelector(
        `#tactileMapPlates input[value="${id}"]`
      );
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
      await vi.waitFor(
        () => expect(files[files.length - 1].fileName).toBe(`levels_${id}.svg`),
        SETTLE
      );
    };
    await choose('A1');
    expect(params().plate_shows_title).toBe('no');
    expect(params().raised_words).toBe('100:1750:160:0:STATION');
    // STATION ends at 132 mm: A2 carries none of it.
    await choose('A2');
    expect(params().raised_words).toBe('');
    await choose('B1');
    expect(params().raised_words).toBe('');

    // Inside: the model draws its own title on A1 again and the band leaves.
    const place = document.getElementById('tactileMapTitlePlacement');
    expect([...place.options].map((o) => o.value)).toEqual([
      'band',
      'inside',
      'none',
    ]);
    place.value = 'inside';
    place.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(
      () => expect(summary()).toBe('4 plates of 250 x 190 mm, A1 to B2.'),
      SETTLE
    );
    await choose('A1');
    expect(params().plate_shows_title).toBe('yes');
    expect(params().raised_words).toBe('');
    expect(String(params().title_band_mm)).toBe('0');

    // A wider band: 12 mm makes a 504 x 384 mm sheet, still four plates.
    const margin = document.getElementById('tactileMapMargin');
    expect(margin.min).toBe('10');
    expect(margin.max).toBe('40');
    margin.value = '12';
    margin.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(
      () => expect(summary()).toBe('4 plates of 252 x 192 mm, A1 to B2.'),
      SETTLE
    );
    expect(String(params().margin_mm)).toBe('12');
  });

  it('rebuilds the sheet when the title or its letter height changes in the Customizer', async () => {
    mount({
      config: {
        titleParam: 'title_text',
        raisedWordsParam: 'raised_words',
        titleLetterParam: 'title_char_height_mm',
        marginParam: 'margin_mm',
        titleBandParam: 'title_band_mm',
      },
    });
    await vi.waitFor(
      () => expect(summary()).toBe('4 plates of 250 x 210.5 mm, A1 to B2.'),
      SETTLE
    );
    // The title cleared: the band leaves.
    stateManager.setState({ parameters: { ...params(), title_text: '' } });
    await vi.waitFor(
      () => expect(summary()).toBe('4 plates of 250 x 190 mm, A1 to B2.'),
      SETTLE
    );
    // A 20 mm title: 20 x 1.35 + 19.05 = 46.05 mm of band, rounded up to 47.
    stateManager.setState({
      parameters: {
        ...params(),
        title_text: 'Station',
        title_char_height_mm: '20',
      },
    });
    await vi.waitFor(
      () => expect(summary()).toBe('4 plates of 250 x 213.5 mm, A1 to B2.'),
      SETTLE
    );
    // The 427 mm sheet: the capital's top 19.525 mm from the top, the
    // baseline 20 below it, 387.475 mm up from the bottom.
    expect(String(params().title_band_mm)).toBe('47');
    expect(params().raised_words).toBe('100:3875:200:0:STATION');
  });

  // A hall from 40 to 300 by 60 to 200 and the cone inside it: the printed
  // box is 260 x 140 mm at 40, 60; in its 10 mm band a 280 x 160 sheet.
  const trimPlan = () => {
    const sample = sampleStationPlan();
    return {
      ...sample,
      meta: { ...sample.meta, title: '' },
      features: [
        {
          id: 'hall',
          class: 'area',
          kind: 'area',
          name: 'the hall',
          ring: [
            [40, 60],
            [300, 60],
            [300, 200],
            [40, 200],
          ],
          on: true,
        },
        {
          id: 'destination',
          class: 'destination',
          kind: 'point',
          name: '3600 Ferry Pl NE',
          size: 4.9,
          at: [100, 100],
          on: true,
        },
      ],
    };
  };

  it('offers Trim the empty edges above Print bed for a drawing, unchecked; a place or route map prints at its size, untrimmed', () => {
    const box = () => document.getElementById('tactileMapTrim');
    expect(box()).not.toBeNull();
    expect(box().checked).toBe(false);
    expect(document.getElementById('tactileMapTrimHelp').textContent).toBe(
      'Cuts the empty plate around what prints; the margin stays.'
    );
    expect(box().getAttribute('aria-describedby')).toBe('tactileMapTrimHelp');
    expect(
      document.querySelector('label[for="tactileMapTrim"]').textContent
    ).toBe('Trim the empty edges');
    // Above Print bed in the step.
    const bed = document.getElementById('tactileMapBed');
    expect(
      box().compareDocumentPosition(bed) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    mount({ type: 'place' });
    expect(box()).toBeNull();
    expect(
      document.getElementById('tactileMapPanel').__forgeMapPanel.trim
    ).toBe(false);
    mount({ type: 'route' });
    expect(box()).toBeNull();
  });

  it('trims the sheet to what prints when the switch is on, moves the model rows with it, and gives the whole face back when off', async () => {
    mount({
      plan: trimPlan(),
      config: { coneMarksParam: 'cone_marks' },
    });
    await vi.waitFor(
      () => expect(summary()).toBe('4 plates of 250 x 190 mm, A1 to B2.'),
      SETTLE
    );
    await vi.waitFor(
      () => expect(params().cone_marks).toBe('1100:2700'),
      SETTLE
    );
    const box = document.getElementById('tactileMapTrim');
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(
      () => expect(summary()).toBe('2 plates of 140 x 160 mm, A1 to A2.'),
      SETTLE
    );
    expect(String(params().map_width_mm)).toBe('280');
    expect(String(params().map_height_mm)).toBe('160');
    // The cone at the face's 100, 100: 60, 40 on the trimmed face, 70, 50
    // on the sheet, 110 up from its bottom.
    expect(params().cone_marks).toBe('700:1100');
    expect(files[files.length - 1].svg).toMatch(/viewBox="0 0 280 160"/);
    // The README says the sheet was cut to its shapes.
    document.getElementById('tactileMapRenderAll').click();
    const { readme } = await readZip();
    expect(readme).toContain(
      'each 140 x 160 mm, trimmed to the shapes with a 10 mm margin'
    );
    box.checked = false;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(
      () => expect(summary()).toBe('4 plates of 250 x 190 mm, A1 to B2.'),
      SETTLE
    );
    expect(params().cone_marks).toBe('1100:2700');
  });

  it('says when a cut between plates runs through the cone of a drawing', async () => {
    const plan = trimPlan();
    // The sheet is 500 x 380 mm with the face 10 mm in: its cut across is at
    // 250 on the sheet, 240 on the face.
    plan.features[1].at = [240, 100];
    mount({ plan });
    await vi.waitFor(
      () => expect(summary()).toBe('4 plates of 250 x 190 mm, A1 to B2.'),
      SETTLE
    );
    const said = () =>
      [...document.querySelectorAll('#tactileMapPanel li')].map(
        (li) => li.textContent
      );
    expect(said()).toContain(CONE_CUT_SENTENCE('3600 Ferry Pl NE'));
    mount({ plan: trimPlan() });
    await vi.waitFor(
      () => expect(summary()).toBe('4 plates of 250 x 190 mm, A1 to B2.'),
      SETTLE
    );
    expect(said()).not.toContain(CONE_CUT_SENTENCE('3600 Ferry Pl NE'));
  });

  // A draft with two named places, so the map has labels: the translator
  // measures each, the note sums them, and the other grade's length stands
  // beside. (The panel labels a draft; a drawing keeps the channels drawn.)
  const withPlaces = () => {
    const p = sampleStationPlan();
    p.features.push(
      {
        id: 'pine',
        class: 'landmark',
        kind: 'point',
        at: [80, 100],
        on: true,
        name: 'Pine',
        what: 'Cafe',
      },
      {
        id: 'cafe',
        class: 'landmark',
        kind: 'point',
        at: [200, 100],
        on: true,
        name: 'Plaza Cafe',
        what: 'Restaurant',
      }
    );
    return p;
  };
  const draft = (options = {}) => {
    mount({ plan: withPlaces(), ...options });
    const p = document.getElementById('tactileMapPanel').__forgeMapPanel;
    p.source = 'draft';
    p.schedule(0);
    return p;
  };

  it('offers Braille on tape with uncontracted first, as a hand-press labeler writes, measures the labels through the translator in both grades, and says the tape in the note', async () => {
    const p = draft();
    const select = document.getElementById('tactileMapTapeGrade');
    expect([...select.options].map((o) => [o.value, o.textContent])).toEqual([
      ['g1', 'Uncontracted (Grade 1)'],
      ['g2', 'Contracted (UEB Grade 2)'],
    ]);
    expect(select.value).toBe('g1');
    // A live region only: as the select's description too, NVDA said it twice.
    expect(select.hasAttribute('aria-describedby')).toBe(false);
    const note = document.getElementById('tactileMapTapeNote');
    expect(select.nextElementSibling).toBe(note);
    expect(note.getAttribute('aria-live')).toBe('polite');
    await vi.waitFor(
      () =>
        expect(note.textContent).toMatch(
          /^Label tape: uncontracted braille \(Grade 1\)\. /
        ),
      SETTLE
    );
    // Both tables were asked, the uncontracted one first.
    const tables = [...new Set(letterBraille.mock.calls.map((c) => c[1]))];
    expect(tables).toEqual(['en-ueb-g1.ctb', 'en-ueb-g2.ctb']);
    expect(note.textContent, note.textContent).toMatch(
      /^Label tape: uncontracted braille \(Grade 1\)\. \d+ labels?, \d+ cells?, about \d+ mm of 12\.7 mm tape; contracted would take (no labels|\d+ labels?, about \d+ mm)\.$/
    );
    // The labels carry the measure; a stand-in cell per letter.
    const labels = p.labeled().labels;
    expect(labels.length).toBeGreaterThan(0);
    for (const l of labels) {
      expect(l.measured).toBe(true);
      expect(l.grade).toBe('g1');
      expect(l.braille).toBe('⠁'.repeat(l.text.replace(/\s+/g, '').length));
    }
    // The other grade: the same sentence the other way round, no new pass.
    const calls = letterBraille.mock.calls.length;
    select.value = 'g2';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(
      () =>
        expect(note.textContent).toMatch(
          /^Label tape: contracted braille \(UEB Grade 2\)\. /
        ),
      SETTLE
    );
    expect(note.textContent).toMatch(
      /; uncontracted would take (no labels|\d+ labels?, about \d+ mm)\.$/
    );
    expect(letterBraille.mock.calls.length).toBe(calls);
  });

  it('settles the labels in one pass: a name the estimate refuses and the translator fits is measured at once, and the note says one figure', async () => {
    const plan = withPlaces();
    // Eleven cells by the estimate, six by the stand-in translator.
    plan.features.push({
      id: 'short',
      class: 'landmark',
      kind: 'point',
      at: [140, 40],
      on: true,
      name: 'Al Bo Cy',
    });
    mount({ plan });
    const p = document.getElementById('tactileMapPanel').__forgeMapPanel;
    const note = document.getElementById('tactileMapTapeNote');
    const writes = [];
    new MutationObserver(() => writes.push(note.textContent)).observe(note, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    p.source = 'draft';
    p.schedule(0);
    await vi.waitFor(
      () =>
        expect(p.labeled().labels.map((l) => l.featureId)).toContain('short'),
      SETTLE
    );
    await vi.waitFor(
      () => expect(note.textContent).toMatch(/^Label tape: /),
      SETTLE
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    const sentences = [...new Set(writes)].filter((w) =>
      w.startsWith('Label tape: ')
    );
    expect(sentences).toHaveLength(1);
    expect(sentences[0]).toMatch(/^Label tape: uncontracted braille/);
  });

  it('keeps the estimate, says the engine did not load, and asks it no more until the grade changes', async () => {
    const broken = vi.fn(async () => {
      throw new Error('liblouis worker failed');
    });
    const p = draft({ translate: broken });
    const note = document.getElementById('tactileMapTapeNote');
    await vi.waitFor(
      () =>
        expect(note.textContent).toMatch(
          /^Label tape: uncontracted braille \(Grade 1\), sized by an estimate\. .* The braille engine did not load; the channels are sized by an estimate\.$/
        ),
      SETTLE
    );
    const asked = broken.mock.calls.length;
    expect(asked).toBeGreaterThan(0);
    const labels = p.labeled().labels;
    expect(labels.length).toBeGreaterThan(0);
    expect(labels.every((l) => l.measured === false && l.braille === '')).toBe(
      true
    );
    // Another change asks nothing more of the engine.
    const bed = document.getElementById('tactileMapBed');
    bed.value = 'a1-mini';
    bed.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(summary()).toMatch(/^9 plates/), SETTLE);
    expect(broken.mock.calls.length).toBe(asked);
    // The grade changed: one more try.
    const select = document.getElementById('tactileMapTapeGrade');
    select.value = 'g2';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(
      () => expect(broken.mock.calls.length).toBeGreaterThan(asked),
      SETTLE
    );
  });

  it('offers no title placement to a tile that keeps its title to itself, and draws the title inside the map', () => {
    expect(document.getElementById('tactileMapTitlePlacement')).toBeNull();
    expect(document.getElementById('tactileMapMargin')).not.toBeNull();
  });

  it('keeps the same radios when only the plate changes, so a screen reader says the plate once', async () => {
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    const radio = (id) =>
      document.querySelector(`#tactileMapPlates input[value="${id}"]`);
    const a2 = radio('A2');
    const b2 = radio('B2');
    b2.focus();
    const focused = vi.fn();
    b2.addEventListener('focus', focused);
    b2.checked = true;
    b2.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(
      () => expect(files[files.length - 1].fileName).toBe('levels_B2.svg'),
      SETTLE
    );
    expect(radio('B2')).toBe(b2);
    expect(radio('A2')).toBe(a2);
    expect(b2.checked).toBe(true);
    expect(document.activeElement).toBe(b2);
    expect(focused).not.toHaveBeenCalled();
  });

  it('builds the radios again when the plates change, keeping focus on a plate still there', async () => {
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    const whole = document.querySelector(
      '#tactileMapPlates input[value="whole"]'
    );
    whole.focus();
    const count = () =>
      document.querySelectorAll('#tactileMapPlates input[type="radio"]').length;
    const before = count();
    // A smaller bed cuts the map into more plates.
    const bed = document.getElementById('tactileMapBed');
    bed.value = 'mini';
    bed.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(count()).toBeGreaterThan(before), SETTLE);
    const again = document.querySelector(
      '#tactileMapPlates input[value="whole"]'
    );
    expect(again).not.toBe(whole);
    expect(document.activeElement).toBe(again);
  });

  it('offers the plate name style with notches first, and writes the letters only for the margin style', async () => {
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    const style = document.getElementById('tactileMapIdStyle');
    expect(style.value).toBe('notches');
    expect([...style.options].map((o) => o.textContent)).toEqual([
      'Notches on the bottom edge',
      'Raised letters in the margin',
    ]);
    expect(
      document.querySelector('label[for="tactileMapIdStyle"]').textContent
    ).toBe('Plate name style');
    const b2 = document.querySelector('#tactileMapPlates input[value="B2"]');
    b2.checked = true;
    b2.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(
      () => expect(files[files.length - 1].fileName).toBe('levels_B2.svg'),
      SETTLE
    );
    expect(params().plate_id).toBe('');
    expect(files[files.length - 1].svg).toMatch(/<g id="cutouts"><path /);
    style.value = 'margin';
    style.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(params().plate_id).toBe('B2'), SETTLE);
    expect(files[files.length - 1].svg).toMatch(/viewBox="0 0 250 200"/);
    expect(files[files.length - 1].svg).toMatch(/<g id="cutouts"><\/g>/);
  });

  it('lays the key out a row a piece, in the form Labels chooses: tape without the switch, raised numbers and letters with it, and the tape choices only for tape', async () => {
    expect(document.getElementById('tactileMapKeyWords')).toBeNull();
    mount({
      config: {
        plateKindParam: 'plate_kind',
        raisedWordsParam: 'raised_words',
        keyLetterParam: 'key_letter_height_mm',
      },
    });
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    expect(document.getElementById('tactileMapKeyWords')).toBeNull();
    const p = document.getElementById('tactileMapPanel').__forgeMapPanel;
    const rows = p.keyPages.length;
    expect(rows).toBeGreaterThan(1);
    expect(
      document.querySelectorAll('#tactileMapPlates input[value^="key"]')
    ).toHaveLength(rows);
    const key = document.querySelector('#tactileMapPlates input[value^="key"]');
    key.checked = true;
    key.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() => expect(params().plate_kind).toBe('Key'), SETTLE);
    // The title's row: its words on tape, nothing raised.
    expect(params().raised_words).toBe('');
    expect(files[files.length - 1].svg).toMatch(
      /<g id="channels"><path d="[^"]+"\/><\/g>/
    );
    // A row is its own piece, the size of its row.
    expect(params().map_height_mm).toBeLessThan(75);

    mount({
      config: {
        plateKindParam: 'plate_kind',
        raisedWordsParam: 'raised_words',
        keyLetterParam: 'key_letter_height_mm',
        numberWedgesParam: 'number_wedges',
        brailleWedgesParam: 'braille_wedges',
      },
    });
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    const labels = document.getElementById('tactileMapLabels');
    expect(labels.value).toBe('wedge');
    expect([...labels.options].map((o) => o.textContent)).toEqual([
      'No labels',
      'Braille wedges',
      'Braille label tape',
      'Raised numbers and letters',
    ]);
    // The tape's choices stand only while tape is chosen.
    const grade = document.getElementById('tactileMapTapeGrade');
    expect(grade.hidden).toBe(true);
    labels.value = 'tape';
    labels.dispatchEvent(new Event('change', { bubbles: true }));
    expect(grade.hidden).toBe(false);
    labels.value = 'raised';
    labels.dispatchEvent(new Event('change', { bubbles: true }));
    expect(grade.hidden).toBe(true);
    // The pieces are laid out again in the new form.
    await vi.waitFor(
      () =>
        expect(
          document.querySelector('#tactileMapPlates input[value^="key"]')
        ).not.toBeNull(),
      SETTLE
    );
    const first = document.querySelector(
      '#tactileMapPlates input[value^="key"]'
    );
    first.checked = true;
    first.dispatchEvent(new Event('change', { bubbles: true }));
    // Rows of x:y:h:z:TEXT: the capital 16 mm, standing on the base.
    await vi.waitFor(
      () => expect(params().raised_words).toMatch(/^\d+:\d+:160:0:KEY/),
      SETTLE
    );
  });

  it('writes cone_marks for the whole map, for the plate that holds the cone, and for the key plate with its sample, when the model has the parameter', async () => {
    const plan = sampleStationPlan();
    plan.features.push({
      id: 'destination',
      class: 'destination',
      kind: 'point',
      name: '3600 Ferry Pl NE',
      size: 4.9,
      at: [100, 50],
      on: true,
    });
    mount({
      plan,
      config: {
        plateKindParam: 'plate_kind',
        raisedWordsParam: 'raised_words',
        keyLetterParam: 'key_letter_height_mm',
        coneMarksParam: 'cone_marks',
      },
    });
    // The cone at the face's 100, 50 stands at the sheet's 110, 60: y up
    // from the sheet's bottom, 380 - 60.
    await vi.waitFor(
      () => expect(params().cone_marks).toBe('1100:3200'),
      SETTLE
    );
    const pick = (value) => {
      const radio = document.querySelector(
        `#tactileMapPlates input[value="${value}"]`
      );
      radio.checked = true;
      radio.dispatchEvent(new Event('change', { bubbles: true }));
    };
    pick('A1');
    await vi.waitFor(
      () => expect(params().cone_marks).toBe('1100:1300'),
      SETTLE
    );
    pick('B2');
    await vi.waitFor(() => expect(params().cone_marks).toBe(''), SETTLE);
    // The destination's row, after the title's, holds its cone's sample.
    const panel = document.getElementById('tactileMapPanel').__forgeMapPanel;
    const row = panel.keyPages.find((page) => page.cones.length);
    pick(row.id);
    await vi.waitFor(() => expect(params().plate_kind).toBe('Key'), SETTLE);
    await vi.waitFor(
      () => expect(params().cone_marks).toMatch(/^\d+:\d+$/),
      SETTLE
    );
  });

  it('refuses a bed that cuts the map into plates under 100 x 75 mm, and keeps the whole map', async () => {
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    const select = document.getElementById('tactileMapBed');
    select.value = 'custom';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const w = document.getElementById('tactileMapBedWidth');
    const d = document.getElementById('tactileMapBedDepth');
    w.value = '100';
    d.value = '100';
    w.dispatchEvent(new Event('change', { bubbles: true }));
    d.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(
      () =>
        expect(summary()).toBe(
          'A 100 x 100 mm bed cuts this map into plates of 83.3 x 95 mm, under the 100 x 75 mm minimum. Choose a larger bed.'
        ),
      SETTLE
    );
    expect(
      [
        ...document.querySelectorAll('#tactileMapPlates input[type="radio"]'),
      ].map((r) => r.value)
    ).toEqual(['whole']);
    expect(String(params().map_width_mm)).toBe('500');
    expect(files[files.length - 1].fileName).toBe('levels_whole.svg');
    click('tactileMapRenderAll');
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(downloads).toHaveLength(0);
    expect(status()).toBe('');
  });

  it('offers a custom bed size and refuses nothing under 100 mm silently', async () => {
    const select = document.getElementById('tactileMapBed');
    select.value = 'custom';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const w = document.getElementById('tactileMapBedWidth');
    const d = document.getElementById('tactileMapBedDepth');
    expect(w.min).toBe('100');
    expect(d.max).toBe('600');
    w.value = '300';
    d.value = '300';
    w.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(
      () => expect(summary()).toBe('4 plates of 250 x 190 mm, A1 to B2.'),
      SETTLE
    );
  });

  it('is removed whole by destroyMapPanel', () => {
    destroyMapPanel();
    expect(document.getElementById('tactileMapPanel')).toBeNull();
    expect(isMapPanelActive()).toBe(false);
  });
});

describe('what the map file holds, told to the model', () => {
  it('says drawing while the file control holds a drawing with no shape to put on the map, and levels for a levels file', async () => {
    destroyMapPanel();
    initMapPanel(
      { ...CONFIG, mapFileKindParam: 'map_file_kind', type: 'drawing' },
      {
        plan: sampleStationPlan(),
        setFile: vi.fn((name, fileName, svg) => {
          files.push({ name, fileName, svg });
          return true;
        }),
        render: vi.fn(async () => EMPTY_STL()),
        download: vi.fn(),
      }
    );
    // The panel's own levels file goes to the model as levels.
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    expect(params().map_file_kind).toBe('levels');
    // A drawing chosen in the control with nothing this panel can read in it:
    // the model raises it whole.
    const WORDS = DRAWING.replace(/<rect[^>]*\/>/g, '<text>Hall</text>');
    stateManager.setState({
      parameters: {
        ...params(),
        map_file: { name: 'station.svg', data: svgToDataUrl(WORDS) },
      },
    });
    await vi.waitFor(
      () => expect(params().map_file_kind).toBe('drawing'),
      SETTLE
    );
    // The panel's next pass (here, a new bed) leaves the drawing in the
    // control: its own file waits for the classes.
    const written = files.length;
    const bed = document.getElementById('tactileMapBed');
    bed.value = 'custom';
    bed.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('tactileMapBedWidth').value = '300';
    document.getElementById('tactileMapBedDepth').value = '300';
    document
      .getElementById('tactileMapBedWidth')
      .dispatchEvent(new Event('change', { bubbles: true }));
    // No plates are counted for a drawing that is not on the map.
    await vi.waitFor(
      () => expect(summary()).toBe(WORKFLOW_STRINGS.drawingWaiting),
      SETTLE
    );
    expect(summary()).toBe(
      'No map yet. Open the editor, give shapes a class and press Apply classes.'
    );
    expect(params().map_file.name).toBe('station.svg');
    expect(params().map_file_kind).toBe('drawing');
    expect(files.length).toBe(written);
    // A levels file a person saved and chose again is levels.
    const saved = files[files.length - 1].svg;
    stateManager.setState({
      parameters: {
        ...params(),
        map_file: { name: 'levels_whole.svg', data: svgToDataUrl(saved) },
      },
    });
    await vi.waitFor(
      () => expect(params().map_file_kind).toBe('levels'),
      SETTLE
    );
  });
});

describe('the warnings in Check and print', () => {
  // Two landmarks 12 mm apart: one "too close" warning; four of them, two.
  const landmark = (id, x, y) => ({
    id,
    class: 'landmark',
    kind: 'point',
    symbol: 'landmark',
    at: [x, y],
    on: true,
  });
  const planWith = (pairs) => {
    const plan = sampleStationPlan();
    for (let i = 0; i < pairs; i += 1) {
      plan.features.push(
        landmark(`w${i}a`, 60 + i * 80, 300),
        landmark(`w${i}b`, 72 + i * 80, 300)
      );
    }
    return plan;
  };
  const box = () => document.getElementById('tactileMapWarningsBox');

  const panelNow = () =>
    document.querySelector('#tactileMapPanel, .tactile-map-panel')
      ?.__forgeMapPanel;
  const levelsIn = (zone, sheet) => {
    const { svg } = files[files.length - 1];
    const found = [];
    for (const m of svg.matchAll(/([\d.]+) ([\d.]+)/g)) {
      const [x, y] = [Number(m[1]), Number(m[2])];
      if (
        x > zone.x0 + 0.01 &&
        x < sheet.w &&
        y > zone.y0 &&
        y < zone.y1 - 0.01
      ) {
        found.push([x, y]);
      }
    }
    return found;
  };
  const warningTexts = () =>
    [...document.getElementById('tactileMapWarnings').children].map(
      (li) => li.textContent
    );
  const COLUMN = /north arrow stands in a column of its own/;

  it('gives the north arrow a column of its own where it would stand on the map: nothing moves, nothing is cut, and the plates sentence says so', async () => {
    const plan = sampleStationPlan();
    const { w } = plan.size;
    plan.features.push(landmark('corner', w - 8, 8), {
      id: 'block',
      class: 'area',
      kind: 'area',
      ring: [
        [w - 60, 2],
        [w - 2, 2],
        [w - 2, 60],
        [w - 60, 60],
      ],
      on: true,
    });
    mount({ type: 'drawing', plan });
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    const panel = panelNow();
    const sheet = panel.sheet;
    expect(sheet.band.right).toBe(Math.ceil(NORTH_ARROW_COLUMN_MM));
    const [zone] = northZones({ sheetW: sheet.w, cue: panel.northCue() });
    expect(sheet.faceAt[0] + sheet.face.w).toBeLessThanOrEqual(zone.x0);
    expect(levelsIn(zone, sheet)).toEqual([]);
    const { labeled, moved } = panel.clearedPlan(panel.labeled());
    expect(moved).toEqual([]);
    expect(labeled.plan.features.find((f) => f.id === 'corner').at).toEqual([
      w - 8,
      8,
    ]);
    // The block's far corner is in the levels file where it was drawn.
    const [cx, cy] = [sheet.faceAt[0] + w - 2, sheet.faceAt[1] + 2];
    const { svg } = files[files.length - 1];
    const corner = [...svg.matchAll(/([\d.]+) ([\d.]+)/g)].some(
      (m) =>
        Math.abs(Number(m[1]) - cx) < 0.01 && Math.abs(Number(m[2]) - cy) < 0.01
    );
    expect(corner).toBe(true);
    expect(document.getElementById('tactileMapSummary').textContent).toMatch(
      COLUMN
    );
    expect(warningTexts().filter((t) => /keep the north/.test(t))).toEqual([]);
  });

  it('keeps its margin when the arrow stands on nothing, and says nothing of a column', async () => {
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    const panel = panelNow();
    expect(panel.clearedPlan(panel.labeled()).arrowColumn).toBe(false);
    expect(panel.sheet.band.right).toBe(panel.sheet.marginMm);
    expect(
      document.getElementById('tactileMapSummary').textContent
    ).not.toMatch(COLUMN);
  });

  it('with a north line, a symbol under it moves out, the list says so once, and the sheet keeps its margin', async () => {
    stateManager.setState({
      parameters: { ...params(), north_cue: 'North line' },
    });
    const plan = sampleStationPlan();
    plan.features.push(landmark('top', plan.size.w / 2, 6));
    mount({ type: 'drawing', plan });
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    const panel = panelNow();
    const sheet = panel.sheet;
    expect(sheet.band.right).toBe(sheet.marginMm);
    const [zone] = northZones({ sheetW: sheet.w, cue: panel.northCue() });
    expect(levelsIn(zone, sheet)).toEqual([]);
    expect(warningTexts().filter((t) => /keep the north/.test(t))).toHaveLength(
      1
    );
    expect(
      document.getElementById('tactileMapSummary').textContent
    ).not.toMatch(COLUMN);
  });

  it('folds the list into a closed disclosure that says how many there are', async () => {
    mount({ type: 'drawing', plan: planWith(2) });
    await vi.waitFor(
      () =>
        expect(
          document.getElementById('tactileMapWarnings').children.length
        ).toBe(2),
      SETTLE
    );
    expect(box().tagName).toBe('DETAILS');
    expect(box().classList.contains('forge-disclosure')).toBe(true);
    expect(box().open).toBe(false);
    expect(box().hidden).toBe(false);
    expect(box().querySelector('summary').textContent).toBe('2 warnings');
    expect(box().contains(document.getElementById('tactileMapWarnings'))).toBe(
      true
    );
    // It stands before the render button, as the list did.
    expect(
      box().compareDocumentPosition(
        document.getElementById('tactileMapRenderAll')
      ) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('says one warning in the singular, and hides with none', async () => {
    mount({ type: 'drawing', plan: planWith(1) });
    await vi.waitFor(
      () =>
        expect(box().querySelector('summary').textContent).toBe('1 warning'),
      SETTLE
    );
    mount({ type: 'drawing', plan: sampleStationPlan() });
    await vi.waitFor(() => expect(box().hidden).toBe(true), SETTLE);
    expect(document.getElementById('tactileMapWarnings').children.length).toBe(
      0
    );
  });
});

describe('the tape channels, a recess or cut through', () => {
  const select = () => document.getElementById('tactileMapChannelCut');
  const box = () => document.getElementById('tactileMapWarningsBox');
  const lastSvg = () => files[files.length - 1].svg;
  const choose = async (key) => {
    const before = files.length;
    select().value = key;
    select().dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(
      () => expect(files.length).toBeGreaterThan(before),
      SETTLE
    );
  };
  const THROUGH_WARNING =
    'Cut-through channels leave nothing under the tape on an All printed plate; choose Thin plates for a backing board, or a recess.';

  it('offers a recess first; cut through moves the channels into the cutouts group, the key plates too, and the README says which', async () => {
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    expect(
      document.querySelector('label[for="tactileMapChannelCut"]').textContent
    ).toBe('Tape channels');
    expect([...select().options].map((o) => [o.value, o.textContent])).toEqual([
      ['recess', 'A recess with a floor'],
      ['through', 'Cut through, for a backing board'],
    ]);
    expect(select().value).toBe('recess');
    expect(lastSvg()).toMatch(/<g id="channels"><path d="[^"]+"\/><\/g>/);
    expect(lastSvg()).toMatch(/<g id="cutouts"><\/g>/);
    await choose('through');
    expect(lastSvg()).toMatch(/<g id="channels"><\/g>/);
    expect(lastSvg()).toMatch(/<g id="cutouts"><path d="[^"]+"\/><\/g>/);
    // Thin plates have the board under the tape: no warning.
    expect(box().hidden).toBe(true);
    const panel = document.getElementById('tactileMapPanel').__forgeMapPanel;
    expect(panel.levelSettings().channelsThrough).toBe(true);
    click('tactileMapRenderAll');
    const { readme } = await readZip();
    expect(readme).toContain(
      'Label channels take 12.7 mm tape, cut right through the plate so the tape lies on the backing board. '
    );
  });

  it('warns with All printed, where nothing is under the tape, and stops when the recess or the thin plates come back', async () => {
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    stateManager.setState({
      parameters: { ...params(), print_style: 'All printed' },
    });
    await choose('through');
    const list = () =>
      [...document.querySelectorAll('#tactileMapWarnings li')].map(
        (li) => li.textContent
      );
    await vi.waitFor(() => expect(list()).toEqual([THROUGH_WARNING]), SETTLE);
    expect(box().hidden).toBe(false);
    expect(box().querySelector('summary').textContent).toBe('1 warning');
    await choose('recess');
    await vi.waitFor(() => expect(box().hidden).toBe(true), SETTLE);
    await choose('through');
    await vi.waitFor(() => expect(list()).toEqual([THROUGH_WARNING]), SETTLE);
    // The print style changed in the Customizer takes the warning away.
    stateManager.setState({
      parameters: {
        ...params(),
        print_style: 'Thin plates for a backing board',
      },
    });
    await vi.waitFor(() => expect(box().hidden).toBe(true), SETTLE);
  });

  it('says the warning under the select while it applies, as a polite live region written once', async () => {
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    const note = document.getElementById('tactileMapChannelNote');
    expect(select().hasAttribute('aria-describedby')).toBe(false);
    expect(note.getAttribute('aria-live')).toBe('polite');
    expect(note.textContent).toBe('');
    // It follows the select, before Key words.
    expect(select().nextElementSibling).toBe(note);
    await choose('through');
    expect(note.textContent).toBe('');
    const writes = [];
    new MutationObserver((records) => writes.push(...records)).observe(note, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    stateManager.setState({
      parameters: { ...params(), print_style: 'All printed' },
    });
    await vi.waitFor(
      () => expect(note.textContent).toBe(THROUGH_WARNING),
      SETTLE
    );
    // An update that changes nothing writes nothing: a live region speaks
    // every write, the same sentence or not.
    const panel = document.getElementById('tactileMapPanel').__forgeMapPanel;
    await panel.update();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(writes).toHaveLength(1);
    await choose('recess');
    await vi.waitFor(() => expect(note.textContent).toBe(''), SETTLE);
  });
});

describe('render every plate and download', () => {
  it('lays the key on beds: step 5 counts its pieces and beds, a piece chosen is said as a piece, the zip holds one file a bed, the README says where each row is, and the last sentence names the beds', async () => {
    mount({
      config: {
        plateKindParam: 'plate_kind',
        raisedWordsParam: 'raised_words',
        keyLetterParam: 'key_letter_height_mm',
      },
    });
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    const p = document.getElementById('tactileMapPanel').__forgeMapPanel;
    const pieces = p.keyPages.length;
    expect(pieces).toBeGreaterThan(1);
    const beds = layKeyOnBeds(
      p.keyPages.map((k) => ({ id: k.id, w: k.size.w, h: k.size.h })),
      p.bed()
    );
    const said = beds.length === 1 ? 'one bed' : `${beds.length} beds`;
    const range =
      beds.length === 1 ? 'key-bed-1' : `key-bed-1 to key-bed-${beds.length}`;
    expect(document.getElementById('tactileMapSummary').textContent).toMatch(
      new RegExp(` The key: ${pieces} pieces on ${said}\\.$`)
    );
    const first = document.querySelector(
      '#tactileMapPlates input[value^="key"]'
    );
    first.checked = true;
    first.dispatchEvent(new Event('change', { bubbles: true }));
    expect(announce).toHaveBeenCalledWith(
      'Showing the key 1 piece.',
      expect.anything()
    );
    click('tactileMapRenderAll');
    const { names, readme } = await readZip();
    expect(names.filter((n) => /^tactile_map_key/.test(n))).toEqual(
      beds.map((b) => `tactile_map_${b.id}.stl`)
    );
    expect(readme).toContain(
      `The key prints as ${pieces} pieces on ${said}, one file a bed (${range}), ` +
        'each piece 5 mm from the next; read it before the map. ' +
        'Lay the pieces in this order, the first farthest from the reader:\n' +
        `- Key 1, bed ${beds.findIndex((b) => b.pieces.some((q) => q.id === 'key-1')) + 1}: ${p.keyPages[0].name}\n`
    );
    expect(readme).toContain(
      'On each bed the pieces stand in rows from the front, each row left to right:\n- Bed 1: '
    );
    const mapPlates = 4;
    expect(status()).toBe(
      `The ${mapPlates} map plates and the key on ${said} are in tactile_map_plates.zip; your browser saves it. If nothing arrives, your browser may be asking to allow downloads from this site.`
    );
  });

  it('packs the archive compressed: every entry in its directory is deflated', async () => {
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    document.getElementById('tactileMapRenderAll').click();
    const { names } = await readZip();
    const bytes = downloads[0].bytes;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // Each central directory entry: 'PK' 1 2, its compression method at +10
    // (8 deflate, 0 stored).
    const methods = [];
    for (let i = 0; i + 46 <= bytes.length; i += 1) {
      if (view.getUint32(i, true) === 0x02014b50) {
        methods.push(view.getUint16(i + 10, true));
      }
    }
    expect(methods).toHaveLength(names.length);
    expect(new Set(methods)).toEqual(new Set([8]));
  });

  it('renders the four plates in order into one archive of eleven entries', async () => {
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    const render = document.getElementById('tactileMapRenderAll');
    expect(render.textContent).toBe('Render every plate and download');
    expect(document.getElementById('tactileMapRenderCancel').hidden).toBe(true);
    render.click();
    const { names, zip, readme } = await readZip();
    expect(downloads[0].name).toBe('tactile_map_plates.zip');
    expect(names).toEqual([
      'README.txt',
      'levels_A1.svg',
      'levels_A2.svg',
      'levels_B1.svg',
      'levels_B2.svg',
      'map_plan.json',
      'map_print.pdf',
      'plate_grid.svg',
      'tactile_map_A1.stl',
      'tactile_map_A2.stl',
      'tactile_map_B1.stl',
      'tactile_map_B2.stl',
    ]);
    const pdf = await zip.file('map_print.pdf').async('uint8array');
    expect(String.fromCharCode(...pdf.slice(0, 5))).toBe('%PDF-');
    expect(readme.startsWith(`${PROTOTYPE_README}\n\n`)).toBe(true);
    expect(readme.slice(PROTOTYPE_README.length + 2)).toMatch(
      /^map_print\.pdf shows where each label goes/
    );
    expect(
      (await zip.file('tactile_map_A1.stl').async('uint8array')).length
    ).toBe(84);
    expect(await zip.file('levels_B2.svg').async('string')).toMatch(
      /viewBox="0 0 250 190"/
    );
    // The plan keeps the face; the plates and the board are the sheet.
    expect(
      JSON.parse(await zip.file('map_plan.json').async('string')).size
    ).toEqual({ w: 480, h: 360 });
    expect(readme).toBe(
      `${PROTOTYPE_README}\n\n` +
        'map_print.pdf shows where each label goes, with its text, for assembly and labeling.\n' +
        'A map from a drawing.\n' +
        'Station: 4 plates for a Bambu Lab X1C, P1S or P1P (256 x 256 mm) bed, each 250 x 190 mm. ' +
        'Print one of each: A1, A2, B1, B2. ' +
        'Lay them out as the grid reads, row A at the top, column 1 at the left, and glue them edge to edge onto a backing board of 500 x 380 mm. ' +
        'Levels, measured from the underside: base 0.4 mm, then 1.0, 1.8, 2.4 mm. ' +
        'Label channels take 12.7 mm tape, a recess with a floor under the tape so it sits nearly flush. ' +
        'Label tape: uncontracted braille (Grade 1). No labels on the map. ' +
        'The picture plate_grid.svg shows the layout.\n'
    );
    expect(await zip.file('plate_grid.svg').async('string')).toContain(
      '>B2</text>'
    );
    expect(status()).toBe(
      'All 4 plates are in tactile_map_plates.zip; your browser saves it. If nothing arrives, your browser may be asking to allow downloads from this site.'
    );
    expect(announce).toHaveBeenCalledWith(
      'All 4 plates are in tactile_map_plates.zip; your browser saves it. If nothing arrives, your browser may be asking to allow downloads from this site.',
      expect.anything()
    );
    // The zip takes seconds to pack, and the last plate says so with itself.
    const spoken = announce.mock.calls.map(([text]) => text);
    expect(
      spoken.filter((text) => /^Plate \d|^Packing/.test(text)).slice(-4)
    ).toEqual([
      'Plate 1 of 4 rendered.',
      'Plate 2 of 4 rendered.',
      'Plate 3 of 4 rendered.',
      'Plate 4 of 4 rendered. Packing the zip.',
    ]);
    expect(render.hidden).toBe(false);
    expect(document.getElementById('tactileMapRenderCancel').hidden).toBe(true);
  });

  it('hands each plate to the render as the radio would write it, as STL within 60 seconds', async () => {
    const calls = [];
    mount({
      render: vi.fn(async (parameters, options) => {
        calls.push({ parameters, options });
        return EMPTY_STL();
      }),
    });
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    click('tactileMapRenderAll');
    await readZip();
    expect(calls.length).toBe(4);
    expect(calls.map((c) => c.parameters.map_file.name)).toEqual([
      'levels_A1.svg',
      'levels_A2.svg',
      'levels_B1.svg',
      'levels_B2.svg',
    ]);
    const first = calls[0].parameters;
    expect(first.map_width_mm).toBe(250);
    expect(first.map_height_mm).toBe(190);
    expect(first.plate_id).toBe('');
    expect(first.plate_shows_title).toBe('yes');
    expect(first.plate_shows_north).toBe('no');
    expect(calls[1].parameters.plate_shows_north).toBe('yes');
    expect(calls[3].parameters.plate_shows_title).toBe('no');
    expect(first.map_file.data).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(first.title_text).toBe('Station');
    expect(calls[0].options).toEqual({ format: 'stl', timeoutMs: 60000 });
    expect(String(params().map_width_mm)).toBe('500');
  });

  it('stops after the current plate on Cancel and keeps the chosen plate', async () => {
    const pending = [];
    mount({
      render: vi.fn(
        () =>
          new Promise((resolve, reject) => {
            pending.push({ resolve, reject });
          })
      ),
    });
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    const b2 = document.querySelector('#tactileMapPlates input[value="B2"]');
    b2.checked = true;
    b2.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(
      () => expect(String(params().map_width_mm)).toBe('250'),
      SETTLE
    );

    const render = document.getElementById('tactileMapRenderAll');
    const cancel = document.getElementById('tactileMapRenderCancel');
    render.click();
    expect(render.hidden).toBe(true);
    expect(cancel.hidden).toBe(false);
    expect(document.activeElement).toBe(cancel);
    await vi.waitFor(() => expect(pending.length).toBe(1), SETTLE);
    pending[0].resolve(EMPTY_STL());
    await vi.waitFor(
      () => expect(status()).toBe('Plate 1 of 4 rendered.'),
      SETTLE
    );
    await vi.waitFor(() => expect(pending.length).toBe(2), SETTLE);
    cancel.click();
    expect(status()).toBe('Stopping after this plate.');
    pending[1].resolve(EMPTY_STL());

    const { names, readme } = await readZip();
    expect(names.filter((n) => n.endsWith('.stl'))).toEqual([
      'tactile_map_A1.stl',
      'tactile_map_A2.stl',
    ]);
    expect(readme).toContain('Print one of each: A1, A2, B1, B2.');
    expect(readme).not.toContain('Stopped');
    expect(pending.length).toBe(2);
    expect(announce).toHaveBeenCalledWith(
      'Plate 2 of 4 rendered. Packing the zip.',
      expect.anything()
    );
    expect(status()).toBe(
      'Stopped after plate 2. The zip holds the plates finished so far; your browser saves it.'
    );
    expect(announce).toHaveBeenCalledWith(
      'Stopped after plate 2. The zip holds the plates finished so far; your browser saves it.',
      expect.anything()
    );
    expect(b2.checked).toBe(true);
    expect(String(params().map_width_mm)).toBe('250');
    expect(render.hidden).toBe(false);
    expect(cancel.hidden).toBe(true);
    expect(document.activeElement).toBe(render);
  });

  it('stops with the error after a plate fails, keeping the plates done', async () => {
    let n = 0;
    mount({
      render: vi.fn(async () => {
        n += 1;
        if (n === 3) throw new Error('The engine stopped.');
        return EMPTY_STL();
      }),
    });
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    click('tactileMapRenderAll');
    const { names } = await readZip();
    expect(names.filter((name) => name.endsWith('.stl')).length).toBe(2);
    expect(n).toBe(3);
    expect(announceError).toHaveBeenCalledWith(
      'Stopped after plate 2. The zip holds the plates finished so far; your browser saves it. The engine stopped.',
      expect.anything()
    );
    expect(document.getElementById('tactileMapRenderAll').hidden).toBe(false);
  });

  it('downloads nothing when the first plate fails', async () => {
    mount({
      render: vi.fn(async () => {
        throw new Error('The engine stopped.');
      }),
    });
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    click('tactileMapRenderAll');
    await vi.waitFor(
      () =>
        expect(announceError).toHaveBeenCalledWith(
          'Stopped before the first plate finished; nothing to download. The engine stopped.',
          expect.anything()
        ),
      SETTLE
    );
    expect(downloads.length).toBe(0);
  });
});

/**
 * A drawing at 340 x 240 mm: a 300 x 2 mm bar and a 20 x 20 mm square at
 * its far corner, so the shapes span 300 x 200 mm.
 */
const DRAWING =
  '<svg xmlns="http://www.w3.org/2000/svg" width="340mm" height="240mm" viewBox="0 0 340 240">' +
  '<rect x="20" y="20" width="300" height="2"/>' +
  '<rect x="300" y="200" width="20" height="20"/>' +
  '</svg>';

/** The regions the editor's map purpose hands back for a drawing. */
function regionsOf(svg, classes) {
  return analyzeSvg(svg).elements.map((el, i) => ({
    key: `shape-${i}`,
    index: i,
    name: `Shape ${i + 1}`,
    class: classes[i] || 'ignore',
    pathData: el.pathData,
    rings: ringsFromPathData(el.pathData),
  }));
}

describe('the drawing door', () => {
  let editor;
  let opens;

  function mountWithDoor(options = {}) {
    opens = [];
    editor = {
      open: vi.fn((svg, analysis, opts) => {
        opens.push({ svg, analysis, options: opts });
      }),
      isOpen: vi.fn(() => false),
    };
    mount({ getEditor: vi.fn(async () => editor), ...options });
  }

  const holdDrawing = () => {
    stateManager.setState({
      parameters: {
        ...params(),
        map_file: { name: 'station.svg', data: svgToDataUrl(DRAWING) },
      },
    });
  };

  it('stands above the symbol buttons with its width control, never between the render button and its status', () => {
    mountWithDoor();
    const door = document.getElementById('tactileMapEditDrawing');
    expect(door.textContent).toBe('Edit drawing as a map');
    expect(door.type).toBe('button');
    const width = document.getElementById('tactileMapDrawingWidth');
    expect(width.type).toBe('number');
    expect(
      document.querySelector('label[for="tactileMapDrawingWidth"]').textContent
    ).toBe('Drawing width (mm)');
    expect(width.value).toBe('480');
    const order = [
      ...document.querySelectorAll(
        '#tactileMapDrawingWidth, #tactileMapEditDrawing, .tactile-map-symbols, #tactileMapRenderAll, #tactileMapRenderStatus'
      ),
    ].map((el) => el.id || el.className);
    expect(order).toEqual([
      'tactileMapDrawingWidth',
      'tactileMapEditDrawing',
      'braille-translate-row tactile-map-symbols',
      'tactileMapRenderAll',
      'tactileMapRenderStatus',
    ]);
  });

  it('opens the editor as a map on the picture in the file control, and Apply classes makes the plan', async () => {
    mountWithDoor();
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    holdDrawing();
    click('tactileMapEditDrawing');
    await vi.waitFor(() => expect(opens.length).toBe(1), SETTLE);
    const [{ svg, analysis, options }] = opens;
    expect(svg).toBe(DRAWING);
    expect(analysis.elements).toHaveLength(2);
    expect(options.purpose).toBe('map');
    expect(options.sourceName).toBe('station.svg');
    // As the drawing starts: every shape on the map.
    expect(options.initialClasses).toEqual({ 0: 'area', 1: 'area' });
    expect(document.getElementById('tactileMapDrawingWidth').value).toBe('340');

    const before = files.length;
    options.onApply({
      regions: regionsOf(DRAWING, { 0: 'wall', 1: 'area' }),
      svg: DRAWING,
    });
    // The drawing's 302 x 202 mm in its 10 mm band.
    await vi.waitFor(
      () => expect(summary()).toBe('2 plates of 161 x 222 mm, A1 to A2.'),
      SETTLE
    );
    await vi.waitFor(
      () => expect(files.length).toBeGreaterThan(before),
      SETTLE
    );
    const last = files[files.length - 1];
    expect(last.fileName).toBe('levels_whole.svg');
    expect(last.svg).toMatch(/viewBox="0 0 322 222"/);
    expect(last.svg).toMatch(/<g id="level3">\s*<path/);
    expect(String(params().map_width_mm)).toBe('322');
    expect(String(params().map_height_mm)).toBe('222');
    expect(document.getElementById('tactileMapWarnings').children.length).toBe(
      0
    );
  });

  it('reopens on the drawing it kept, with the classes applied before, when the control holds the levels file', async () => {
    mountWithDoor();
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    holdDrawing();
    click('tactileMapEditDrawing');
    await vi.waitFor(() => expect(opens.length).toBe(1), SETTLE);
    opens[0].options.onApply({
      regions: regionsOf(DRAWING, { 0: 'wall', 1: 'area' }),
      svg: DRAWING,
    });
    await vi.waitFor(
      () => expect(summary()).toBe('2 plates of 161 x 222 mm, A1 to A2.'),
      SETTLE
    );
    const levels = files[files.length - 1];
    stateManager.setState({
      parameters: {
        ...params(),
        map_file: { name: levels.fileName, data: svgToDataUrl(levels.svg) },
      },
    });
    click('tactileMapEditDrawing');
    await vi.waitFor(() => expect(opens.length).toBe(2), SETTLE);
    expect(opens[1].svg).toBe(DRAWING);
    expect(opens[1].options.initialClasses).toEqual({ 0: 'wall', 1: 'area' });
    expect(dataUrlToText(svgToDataUrl(levels.svg))).toBe(levels.svg);
  });

  it('makes the plan with a class the map made, and opens the editor with it again', async () => {
    mountWithDoor();
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    holdDrawing();
    click('tactileMapEditDrawing');
    await vi.waitFor(() => expect(opens.length).toBe(1), SETTLE);
    // The bar as a wall one level down: a Fence.
    const fence = makeOwnClass([], { base: 'wall', level: 2, name: 'Fence' });
    const before = files.length;
    opens[0].options.onApply({
      regions: regionsOf(DRAWING, { 0: fence.key, 1: 'area' }),
      svg: DRAWING,
      ownClasses: [fence],
    });
    await vi.waitFor(
      () => expect(files.length).toBeGreaterThan(before),
      SETTLE
    );
    const last = files[files.length - 1];
    expect(last.fileName).toBe('levels_whole.svg');
    expect(last.svg).toMatch(/<g id="level2">\s*<path/);
    expect(last.svg).not.toMatch(/<g id="level3">\s*<path/);

    click('tactileMapEditDrawing');
    await vi.waitFor(() => expect(opens.length).toBe(2), SETTLE);
    expect(opens[1].options.initialClasses).toEqual({ 0: 'own-1', 1: 'area' });
    expect(opens[1].options.ownClasses).toEqual([fence]);
  });

  describe('the door through the steps of a map from a drawing', () => {
    const step = (n) => document.getElementById(`tactileMapSteps-step-${n}`);
    const next = () => document.getElementById('tactileMapSteps-next');
    const reason = () =>
      document.getElementById('tactileMapSteps-reason').textContent;
    const door = () => document.getElementById('tactileMapEditDrawing');
    const applyNote = () =>
      document.getElementById('tactileMapApplyNote').textContent;
    const held = () => document.getElementById('tactileMapDrawingHeld');
    const hold = async () => {
      mountWithDoor();
      await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
      holdDrawing();
      await vi.waitFor(() => expect(held().hidden).toBe(false), SETTLE);
    };
    const apply = async (classes) => {
      click('tactileMapEditDrawing');
      await vi.waitFor(() => expect(opens.length).toBeGreaterThan(0), SETTLE);
      opens[opens.length - 1].options.onApply({
        regions: regionsOf(DRAWING, classes),
        svg: DRAWING,
      });
    };

    it('stands in the first step once a drawing is held, under the line that names it', async () => {
      mountWithDoor();
      expect(step(3).contains(door())).toBe(true);
      await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
      holdDrawing();
      await vi.waitFor(() => expect(held().hidden).toBe(false), SETTLE);
      expect(step(1).contains(door())).toBe(true);
      expect(
        held().compareDocumentPosition(door()) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      // Its status line travels with it.
      expect(
        step(1).contains(document.getElementById('tactileMapDrawingStatus'))
      ).toBe(true);
    });

    it('follows the person: Class the shapes, Apply classes under its sentence, Check and print before the render button; the width step has none', async () => {
      await hold();
      next().click();
      expect(step(2).hidden).toBe(false);
      expect(step(2).contains(door())).toBe(false);
      next().click();
      expect(step(3).contains(door())).toBe(true);
      expect(step(3).firstElementChild.contains(door())).toBe(true);
      next().click();
      expect(step(4).contains(door())).toBe(true);
      expect(
        document
          .getElementById('tactileMapApplyNote')
          .compareDocumentPosition(door()) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
      await apply({ 0: 'wall', 1: 'area' });
      await vi.waitFor(() => expect(next().disabled).toBe(false), SETTLE);
      next().click();
      expect(step(5).contains(door())).toBe(true);
      expect(
        door().compareDocumentPosition(
          document.getElementById('tactileMapRenderAll')
        ) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();
    });

    it("is the step's own action while nothing of the drawing is on the map: primary, else secondary", async () => {
      mountWithDoor();
      // The sample station's plan is a map already.
      expect(door().classList.contains('btn-secondary')).toBe(true);
      expect(door().classList.contains('btn-primary')).toBe(false);
      await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
      holdDrawing();
      await vi.waitFor(() => expect(getMapPlan().features).toHaveLength(2), SETTLE);
      expect(door().classList.contains('btn-secondary')).toBe(true);
      await apply({});
      await vi.waitFor(
        () => expect(door().classList.contains('btn-primary')).toBe(true),
        SETTLE
      );
      expect(door().classList.contains('btn-secondary')).toBe(false);
      await apply({ 0: 'wall' });
      await vi.waitFor(
        () => expect(door().classList.contains('btn-secondary')).toBe(true),
        SETTLE
      );
      expect(door().classList.contains('btn-primary')).toBe(false);
    });

    it('the drawing is on the map as it is drawn, and Next goes on without the editor', async () => {
      await hold();
      await vi.waitFor(() => expect(getMapPlan().features).toHaveLength(2), SETTLE);
      expect(getMapPlan().features.map((f) => f.class)).toEqual(['area', 'area']);
      next().click();
      next().click();
      next().click();
      expect(step(4).hidden).toBe(false);
      expect(next().disabled).toBe(false);
      expect(reason()).toBe('');
      expect(applyNote()).toBe(WORKFLOW_STRINGS.drawingAsDrawn);
      expect(applyNote()).toBe(
        'The drawing is on the map as it is drawn. To raise a line higher or take a shape off, press Edit drawing as a map. If it is right as it is, go on to the next step.'
      );
      next().click();
      expect(step(5).hidden).toBe(false);
      await vi.waitFor(
        () => expect(summary()).toBe('2 plates of 160 x 220 mm, A1 to A2.'),
        SETTLE
      );
      expect(opens).toHaveLength(0);
    });

    it('with every shape taken off in the editor Next waits, and says why, until some are put back', async () => {
      await hold();
      next().click();
      next().click();
      expect(next().disabled).toBe(false);
      next().click();
      await apply({});
      expect(next().disabled).toBe(true);
      expect(reason()).toBe(WORKFLOW_STRINGS.needApply);
      expect(reason()).toBe('Apply classes in the editor first.');
      expect(applyNote()).toBe(WORKFLOW_STRINGS.drawingNoneApplied);
      await apply({ 0: 'wall' });
      // At once, as the classes land: not when the map's file is written.
      expect(next().disabled).toBe(false);
      expect(reason()).toBe('');
      expect(applyNote()).toBe(WORKFLOW_STRINGS.drawingApplied(1, 2));
      expect(applyNote()).toBe(
        'Applied: 1 of 2 shapes is on the map. The plates in the next step follow what you applied.'
      );
    });

    it('with every shape left at Ignore, nothing is on the map and Next still waits', async () => {
      await hold();
      next().click();
      next().click();
      next().click();
      await apply({});
      await vi.waitFor(
        () => expect(applyNote()).toBe(WORKFLOW_STRINGS.drawingNoneApplied),
        SETTLE
      );
      expect(next().disabled).toBe(true);
      expect(reason()).toBe(WORKFLOW_STRINGS.needApply);
    });

    it('the sample station passes Apply classes as before, with its own sentence', () => {
      stateManager.setState({
        parameters: { ...params(), map_file: 'sample_station.svg' },
      });
      mountWithDoor();
      expect(door().classList.contains('btn-secondary')).toBe(true);
      next().click();
      next().click();
      next().click();
      expect(step(4).hidden).toBe(false);
      expect(next().disabled).toBe(false);
      expect(applyNote()).toBe(WORKFLOW_STRINGS.drawingApply);
    });

    it('a new drawing chosen after Check and print was reached: the plates are its own, as it is drawn', async () => {
      await hold();
      next().click();
      next().click();
      next().click();
      await apply({ 0: 'wall', 1: 'area' });
      await vi.waitFor(() => expect(next().disabled).toBe(false), SETTLE);
      next().click();
      await vi.waitFor(
        () => expect(summary()).toBe('2 plates of 161 x 222 mm, A1 to A2.'),
        SETTLE
      );
      const OTHER = DRAWING.replace('y="200"', 'y="100"');
      stateManager.setState({
        parameters: {
          ...params(),
          map_file: { name: 'other.svg', data: svgToDataUrl(OTHER) },
        },
      });
      await vi.waitFor(
        () => expect(summary()).toBe('2 plates of 160 x 120 mm, A1 to A2.'),
        SETTLE
      );
      expect(getMapPlan().features.map((f) => f.class)).toEqual(['area', 'area']);
      expect(applyNote()).toBe(WORKFLOW_STRINGS.drawingAsDrawn);
    });

    it('a new width is the map\'s at once, before the editor was ever open', async () => {
      await hold();
      await vi.waitFor(() => expect(getMapPlan().size).toEqual({ w: 300, h: 200 }), SETTLE);
      const width = document.getElementById('tactileMapDrawingWidth');
      width.value = '170';
      width.dispatchEvent(new Event('change', { bubbles: true }));
      expect(getMapPlan().size).toEqual({ w: 150, h: 100 });
      await vi.waitFor(
        () => expect(String(params().map_width_mm)).toBe('170'),
        SETTLE
      );
      expect(files[files.length - 1].svg).toMatch(/viewBox="0 0 170 120"/);
    });

    it('a drawing narrower than the least map stands in the middle of one that size', async () => {
      await hold();
      await vi.waitFor(() => expect(getMapPlan().size).toEqual({ w: 300, h: 200 }), SETTLE);
      const width = document.getElementById('tactileMapDrawingWidth');
      width.value = '34';
      width.dispatchEvent(new Event('change', { bubbles: true }));
      // 30 x 20 mm of drawing on the model's least sheet, 100 x 75 with its margins.
      expect(getMapPlan().size).toEqual({ w: 80, h: 55 });
      await vi.waitFor(() => expect(String(params().map_width_mm)).toBe('100'), SETTLE);
      expect(String(params().map_height_mm)).toBe('75');
      const xs = getMapPlan().features.flatMap((f) => f.ring.map(([x]) => x));
      expect(Math.min(...xs)).toBeCloseTo(25, 1);
      expect(Math.max(...xs)).toBeCloseTo(55, 1);
    });
  });

  describe('a crop in the editor', () => {
    /** A square at the left, a bar across and a square at the right. */
    const WIDE =
      '<svg xmlns="http://www.w3.org/2000/svg" width="340mm" height="240mm" viewBox="0 0 340 240">' +
      '<rect x="20" y="100" width="20" height="20"/>' +
      '<rect x="20" y="20" width="300" height="2"/>' +
      '<rect x="300" y="200" width="20" height="20"/>' +
      '</svg>';
    const RIGHT_HALF = { x: 170, y: 0, width: 170, height: 240 };
    const widthShown = () =>
      document.getElementById('tactileMapDrawingWidth').value;
    /** The classes the editor holds, as a person has set them by now. */
    const editorHas = (classes, removed = []) => {
      editor.getMapClasses = () => ({ ...classes });
      editor.getDeletedIndices = () => removed;
    };

    beforeEach(async () => {
      mountWithDoor();
      await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
      stateManager.setState({
        parameters: {
          ...params(),
          map_file: { name: 'wide.svg', data: svgToDataUrl(WIDE) },
        },
      });
      click('tactileMapEditDrawing');
      await vi.waitFor(() => expect(opens.length).toBe(1), SETTLE);
      expect(opens[0].options.cropUndoable).toBe(false);
      editorHas({ 0: 'stairs', 1: 'wall', 2: 'area' });
    });

    it('keeps the class of every shape that stays, and a millimeter a millimeter', async () => {
      await opens[0].options.onCrop(RIGHT_HALF);
      const { analysis, options } = opens[1];
      expect(analysis.elements).toHaveLength(2);
      expect(options.initialClasses).toEqual({ 0: 'wall', 1: 'area' });
      expect(options.designWidthMm).toBe(170);
      expect(options.cropUndoable).toBe(true);
      expect(options.openedSentence).toBe(EDITOR_STRINGS.cropped(2));

      options.onApply({
        regions: regionsOf(opens[1].svg, { 0: 'wall', 1: 'area' }),
        svg: opens[1].svg,
      });
      expect(widthShown()).toBe('170');
      const wall = getMapPlan().features.find((f) => f.class === 'wall');
      const [[from], [to]] = wall.points;
      expect(to - from).toBeCloseTo(150, 0);
      await vi.waitFor(
        () =>
          expect(
            document.getElementById('tactileMapDrawingHeld').textContent
          ).toBe('Your drawing: wide.svg, 2 shapes.'),
        SETTLE
      );
    });

    it('Undo crop brings back the whole drawing with what was chosen since', async () => {
      await opens[0].options.onCrop(RIGHT_HALF);
      // The bar became a curb; the right square was set to Off.
      editorHas({ 0: 'curb' });
      opens[1].options.onUndoCrop();
      expect(opens[2].svg).toBe(WIDE);
      expect(opens[2].options.initialClasses).toEqual({
        0: 'stairs',
        1: 'curb',
      });
      expect(opens[2].options.designWidthMm).toBe(340);
      expect(opens[2].options.cropUndoable).toBe(false);
      expect(opens[2].options.openedSentence).toBe(
        EDITOR_STRINGS.cropUndone(3)
      );
    });

    it('is kept when classes are applied, undone or not, and forgotten when the editor is left', async () => {
      await opens[0].options.onCrop(RIGHT_HALF);
      opens[1].options.onKeepOriginal();
      click('tactileMapEditDrawing');
      await vi.waitFor(() => expect(opens.length).toBe(3), SETTLE);
      expect(opens[2].svg).toBe(WIDE);
      expect(widthShown()).toBe('340');

      editorHas({ 1: 'wall' });
      await opens[2].options.onCrop(RIGHT_HALF);
      opens[3].options.onApply({
        regions: regionsOf(opens[3].svg, { 0: 'wall' }),
        svg: opens[3].svg,
      });
      click('tactileMapEditDrawing');
      await vi.waitFor(() => expect(opens.length).toBe(5), SETTLE);
      expect(opens[4].svg).toBe(opens[3].svg);
      expect(opens[4].options.designWidthMm).toBe(170);

      editorHas({ 0: 'wall' });
      opens[4].options.onUndoCrop();
      opens[5].options.onApply({
        regions: regionsOf(WIDE, { 1: 'wall' }),
        svg: WIDE,
      });
      expect(widthShown()).toBe('340');
    });

    it('a shape taken off the list stays off through a crop and its undo', async () => {
      editorHas({ 0: 'stairs', 1: 'wall', 2: 'area' }, [2]);
      await opens[0].options.onCrop(RIGHT_HALF);
      expect(opens[1].analysis.elements).toHaveLength(1);
      editorHas({ 0: 'wall' });
      opens[1].options.onUndoCrop();
      expect(opens[2].options.initialClasses).toEqual({
        0: 'stairs',
        1: 'wall',
      });
    });

    it('a room with a class of its own keeps it where the crop opens the walls around it', async () => {
      const ROOM =
        '<svg xmlns="http://www.w3.org/2000/svg" width="340mm" height="240mm" viewBox="0 0 340 240">' +
        '<path fill-rule="evenodd" d="M20 20 H320 V220 H20 Z M26 26 V214 H314 V26 Z"/>' +
        '</svg>';
      stateManager.setState({
        parameters: {
          ...params(),
          map_file: { name: 'room.svg', data: svgToDataUrl(ROOM) },
        },
      });
      click('tactileMapEditDrawing');
      await vi.waitFor(() => expect(opens.length).toBe(2), SETTLE);
      expect(opens[1].svg).toBe(ROOM);

      editorHas({ 0: 'wall' });
      await opens[1].options.onCrop(RIGHT_HALF);
      expect(opens[2].options.initialClasses).toEqual({ 0: 'wall' });
      expect(opens[2].analysis.elements).toHaveLength(1);

      editorHas({ 0: 'wall', 1: 'area' });
      await opens[1].options.onCrop(RIGHT_HALF);
      expect(opens[3].options.initialClasses).toEqual({ 0: 'wall', 1: 'area' });
      expect(opens[3].analysis.elements).toHaveLength(2);
    });

    it('an empty part of the drawing is not cropped to', async () => {
      const said = await opens[0].options.onCrop({
        x: 60,
        y: 120,
        width: 60,
        height: 60,
      });
      expect(said).toBe(EDITOR_STRINGS.cropNothing);
      expect(opens).toHaveLength(1);
    });
  });

  it('waits, NO MAP YET, when another drawing comes in after one was applied, so nothing prints the first; applying the new one makes its plan', async () => {
    mountWithDoor();
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    holdDrawing();
    click('tactileMapEditDrawing');
    await vi.waitFor(() => expect(opens.length).toBe(1), SETTLE);
    opens[0].options.onApply({
      regions: regionsOf(DRAWING, { 0: 'wall', 1: 'area' }),
      svg: DRAWING,
    });
    await vi.waitFor(
      () => expect(summary()).toBe('2 plates of 161 x 222 mm, A1 to A2.'),
      SETTLE
    );
    expect(getMapPlan().features.some((f) => f.class === 'wall')).toBe(true);

    const OTHER =
      '<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="100mm" viewBox="0 0 200 100">' +
      '<rect x="10" y="10" width="180" height="4"/>' +
      '</svg>';
    stateManager.setState({
      parameters: {
        ...params(),
        map_file: { name: 'other.svg', data: svgToDataUrl(OTHER) },
      },
    });
    await vi.waitFor(
      () => expect(getMapPlan().meta.waiting).toBe(true),
      SETTLE
    );
    expect(getMapPlan().features.some((f) => f.class === 'wall')).toBe(false);

    click('tactileMapEditDrawing');
    await vi.waitFor(() => expect(opens.length).toBe(2), SETTLE);
    opens[1].options.onApply({
      regions: regionsOf(OTHER, { 0: 'wall' }),
      svg: OTHER,
    });
    await vi.waitFor(
      () => expect(getMapPlan().meta.waiting).toBeFalsy(),
      SETTLE
    );
    expect(
      getMapPlan().features.filter((f) => f.class === 'wall')
    ).toHaveLength(1);
  });

  it("tells the file control the drawing's own size, a new width at once, and nothing on a place map or once the panel has gone", async () => {
    mountWithDoor();
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    setDesignFitBoxMm.mockClear();
    holdDrawing();
    await vi.waitFor(() =>
      expect(setDesignFitBoxMm).toHaveBeenLastCalledWith({ w: 340, h: 240 })
    );
    const width = document.getElementById('tactileMapDrawingWidth');
    width.value = '170';
    width.dispatchEvent(new Event('change', { bubbles: true }));
    expect(setDesignFitBoxMm).toHaveBeenLastCalledWith({ w: 170, h: 120 });
    document.getElementById('tactileMapPanel').__forgeMapPanel.setType('place');
    expect(setDesignFitBoxMm).toHaveBeenLastCalledWith(null);
    document
      .getElementById('tactileMapPanel')
      .__forgeMapPanel.setType('drawing');
    expect(setDesignFitBoxMm).toHaveBeenLastCalledWith({ w: 170, h: 120 });
    destroyMapPanel();
    expect(setDesignFitBoxMm).toHaveBeenLastCalledWith(null);
  });

  it('sizes a picture that declares no size so its plate holds the whole of it: at the width a drawing starts at, a tall one at less, and at the width typed', async () => {
    mountWithDoor();
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    const sized = (w, h) =>
      setMapDrawingSizer.mock.lastCall[0](
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect x="10" y="10" width="90" height="20"/></svg>`
      );
    const start = getMapPlan().size.w;
    expect(sized(1200, 900)).toContain(
      `width="${start}mm" height="${start * 0.75}mm" viewBox="0 0 1200 900"`
    );
    // 450 mm is as tall as the model's plate goes, its margins included.
    expect(sized(900, 1800)).toContain('width="215mm" height="430mm"');
    stateManager.setState({
      parameters: {
        ...params(),
        map_file: { name: 'tall.svg', data: svgToDataUrl(sized(900, 1800)) },
      },
    });
    const width = document.getElementById('tactileMapDrawingWidth');
    await vi.waitFor(() => expect(width.value).toBe('215'));
    await vi.waitFor(() => expect(getMapPlan().features).toHaveLength(1));
    // The next picture starts over, and follows a width once one is typed.
    expect(sized(1200, 900)).toContain(`width="${start}mm"`);
    width.value = '300';
    width.dispatchEvent(new Event('change', { bubbles: true }));
    expect(sized(1200, 900)).toContain('width="300mm" height="225mm"');
    destroyMapPanel();
    expect(setMapDrawingSizer).toHaveBeenLastCalledWith(null);
  });

  it('says the scale when the drawing width changes, and rebuilds the plan at it', async () => {
    mountWithDoor();
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    holdDrawing();
    click('tactileMapEditDrawing');
    await vi.waitFor(() => expect(opens.length).toBe(1), SETTLE);
    opens[0].options.onApply({
      regions: regionsOf(DRAWING, { 0: 'wall', 1: 'area' }),
      svg: DRAWING,
    });
    await vi.waitFor(
      () => expect(summary()).toBe('2 plates of 161 x 222 mm, A1 to A2.'),
      SETTLE
    );
    const width = document.getElementById('tactileMapDrawingWidth');
    width.value = '170';
    width.dispatchEvent(new Event('change', { bubbles: true }));
    expect(announce).toHaveBeenCalledWith(
      'Scale set: one drawing unit is 0.5 mm.',
      expect.anything()
    );
    await vi.waitFor(
      () =>
        expect(summary()).toBe(
          'One plate of 172 x 122 mm; the whole map fits.'
        ),
      SETTLE
    );
    expect(String(params().map_width_mm)).toBe('172');
  });
});

describe('the map data row', () => {
  const PLACE = {
    name: 'Central Library, 1000, 4th Avenue, Seattle, Washington, United States',
    lat: 47.6067,
    lon: -122.3327,
    kind: 'library',
  };
  const OVERPASS = JSON.parse(
    readFileSync('tests/fixtures/tactile-map/overpass-20.json', 'utf8')
  );
  const OSM = readFileSync('tests/fixtures/tactile-map/export.osm', 'utf8');
  const trimmed = () => OVERPASS.elements.map(trimElement).filter(Boolean);
  const answered = (extra = {}) =>
    vi.fn(async () => ({
      elements: trimmed(),
      bytes: 5363,
      ms: 1200,
      ...extra,
    }));
  const refusing = (code, waits = []) =>
    vi.fn(async ({ onWait }) => {
      for (const s of waits) onWait(s);
      const error = new Error(code);
      error.code = code;
      throw error;
    });
  const addressStatus = () =>
    document.getElementById('tactileMapAddressStatus').textContent;
  const make = () => document.getElementById('tactileMapMake');
  const scaleRadios = () => [
    ...document.querySelectorAll('#tactileMapScale input[type="radio"]'),
  ];
  const chooseScale = (key) => {
    const radio = document.getElementById(`tactileMapScale-${key}`);
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
  };
  let opened;
  const editor = {
    open: vi.fn((svg, analysis, options) => {
      opened = { svg, analysis, options };
    }),
  };

  beforeEach(() => {
    opened = null;
    mount({ type: 'place', getEditor: async () => editor });
  });
  const tiers = () => [
    ...document.querySelectorAll('#tactileMapDetail input[type="radio"]'),
  ];
  const labelOf = (control) =>
    document.querySelector(`label[for="${control.id}"]`).textContent;

  async function pickPlace(options) {
    mount({
      type: 'place',
      searchPlaces: vi.fn(async () => [PLACE]),
      getEditor: async () => editor,
      ...options,
    });
    const input = document.getElementById('tactileMapAddress');
    input.value = 'Central Library';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('tactileMapSearch').click();
    await vi.waitFor(() =>
      expect(
        document.querySelectorAll('#tactileMapResults input[type="radio"]')
      ).toHaveLength(1)
    );
    document.querySelector('#tactileMapResults input[type="radio"]').click();
    expect(getMapPlace()).toEqual(PLACE);
  }

  function dropFile(name, text) {
    const fileInput = document.getElementById('tactileMapOsmFile');
    Object.defineProperty(fileInput, 'files', {
      value: [new File([text], name, { type: 'text/xml' })],
      configurable: true,
    });
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
  }

  it('says the ground each scale covers across the size typed, and frames that ground around the address with the plates’ cut lines', async () => {
    await pickPlace();
    const panel = document.getElementById('tactileMapPanel').__forgeMapPanel;
    const said = (r) =>
      document.getElementById(r.getAttribute('aria-describedby')).textContent;
    const width = document.getElementById('tactileMapSizeW');
    width.value = '300';
    width.dispatchEvent(new Event('change', { bubbles: true }));
    // A 300 x 380 mm sheet leaves a face 280 x 360 mm inside its 10 mm
    // margins: at A block, 1:1000, a millimeter a meter.
    expect(panel.sizedSheet().face).toEqual({ w: 280, h: 360 });
    expect(said(scaleRadios()[1])).toBe(
      '280 m across on this plate. A 10 mm symbol stands for 10 m. Sidewalks and crossings draw.'
    );
    // The ground framed around the address, cut where the four plates of
    // 150 x 190 mm meet: the frame stands off so the cone is on one of them.
    const { center, ...cover } = panel.coverNow();
    const [east, north] = projectLatLon(PLACE.lat, PLACE.lon, center);
    expect(east).toBeCloseTo(DESTINATION_CONE_MM / 2 + 3, 6);
    expect(north).toBeCloseTo(-(DESTINATION_CONE_MM / 2 + 3), 6);
    expect(cover).toEqual({
      widthM: 280,
      heightM: 360,
      seams: { x: [140], y: [180] },
      plates: 4,
      spot: { fx: 0.5, fy: 0.5 },
    });
  });

  describe('the frame moved apart from the address', () => {
    /** Where the address stands from the frame's middle, in meters. */
    const addressFromMiddle = (panel) => {
      const [east, north] = projectLatLon(
        PLACE.lat,
        PLACE.lon,
        panel.coverNow().center
      );
      return { east, north };
    };
    async function framedAt300(options) {
      await pickPlace(options);
      const panel = document.getElementById('tactileMapPanel').__forgeMapPanel;
      const width = document.getElementById('tactileMapSizeW');
      width.value = '300';
      width.dispatchEvent(new Event('change', { bubbles: true }));
      // A face 280 x 360 mm at 1:1000: a millimeter a meter.
      expect(panel.sizedSheet().face).toEqual({ w: 280, h: 360 });
      return panel;
    }

    it('stands the address where the frame is moved to, a quarter across and three quarters down', async () => {
      const panel = await framedAt300();
      expect(panel.frameSpot).toEqual({ fx: 0.5, fy: 0.5 });
      expect(panel.moveFrame({ fx: 0.25, fy: 0.75 })).toEqual({
        held: false,
      });
      const at = addressFromMiddle(panel);
      expect(at.east).toBeCloseTo(-70, 6);
      expect(at.north).toBeCloseTo(-90, 6);
      expect(panel.coverNow().widthM).toBe(280);
    });

    it('keeps the address at its spot in the frame when the size changes', async () => {
      const panel = await framedAt300();
      panel.moveFrame({ fx: 0.25, fy: 0.75 });
      const width = document.getElementById('tactileMapSizeW');
      width.value = '400';
      width.dispatchEvent(new Event('change', { bubbles: true }));
      expect(panel.sizedSheet().face.w).toBe(380);
      expect(addressFromMiddle(panel).east).toBeCloseTo(-95, 6);
      expect(panel.frameSpot).toEqual({ fx: 0.25, fy: 0.75 });
    });

    it('holds the destination cone wholly on the map, 3 mm in from the edge', async () => {
      const panel = await framedAt300();
      const inMm = DESTINATION_CONE_MM / 2 + 3;
      expect(panel.moveFrame({ fx: 0, fy: 1 })).toEqual({ held: true });
      const at = addressFromMiddle(panel);
      expect(at.east).toBeCloseTo(-140 + inMm, 6);
      expect(at.north).toBeCloseTo(-180 + inMm, 6);
      expect(panel.moveFrame({ fx: 0.9, fy: 0.1 })).toEqual({ held: false });
    });

    it('Make the map pulls the ground around the moved frame and keeps its middle; a frame moved again asks for new data', async () => {
      const pullArea = answered();
      const panel = await framedAt300({ pullArea });
      panel.moveFrame({ fx: 0.25, fy: 0.75 });
      const center = panel.coverNow().center;
      make().click();
      await vi.waitFor(() => expect(getMapData()).not.toBeNull());
      expect(pullArea.mock.calls[0][0].box).toEqual(
        // Wider by the little a draft may move the frame for the cone.
        groundBox(center, 1000, {
          w: 280 + DESTINATION_CONE_MM + 6,
          h: 360 + DESTINATION_CONE_MM + 6,
        })
      );
      expect(getMapData().center).toEqual(center);
      expect(getMapData().place).toEqual(PLACE);
      expect(panel.address.dataFits()).toBe(true);
      panel.moveFrame({ fx: 0.5, fy: 0.5 });
      expect(panel.address.dataFits()).toBe(false);
    });

    it('drafts a loaded file around the moved frame, the address at its spot in it', async () => {
      const panel = await framedAt300({ pullArea: answered() });
      dropFile('export.osm', OSM);
      await vi.waitFor(() => expect(getMapData()?.source).toBe('file'));
      panel.moveFrame({ fx: 0.25, fy: 0.75 });
      const osm = getMapData();
      const { plan } = await panel.placeDraft(osm, panel.currentDetail(osm));
      const middle = panel.coverNow().center;
      expect(plan.meta.geo.center.lat).toBeCloseTo(middle.lat, 9);
      expect(plan.meta.geo.center.lon).toBeCloseTo(middle.lon, 9);
      const cone = plan.features.find((f) => f.id === 'destination');
      expect(cone.at[0]).toBeCloseTo(0.25 * 280, 2);
      expect(cone.at[1]).toBeCloseTo(0.75 * 360, 2);
    });

    it('centers the frame again for a place picked from the search, and keeps it for the address dragged on the map', async () => {
      const panel = await framedAt300();
      panel.moveFrame({ fx: 0.25, fy: 0.75 });
      const before = panel.coverNow().center;
      // The dot dragged 20 m north: the frame stays, the address moves up
      // 20 mm of the 360 mm face in it (1:1000).
      panel.address.placeFromMap('address', {
        lat: PLACE.lat + 20 / 110540,
        lon: PLACE.lon,
        name: 'Central Library',
        words: 'in Central Library',
      });
      expect(panel.coverNow().center.lat).toBeCloseTo(before.lat, 9);
      expect(panel.coverNow().center.lon).toBeCloseTo(before.lon, 9);
      expect(panel.frameSpot.fx).toBeCloseTo(0.25, 9);
      expect(panel.frameSpot.fy).toBeCloseTo(0.75 - 20 / 360, 9);
      // Dragged past the frame's edge: the frame follows only so far that
      // the cone stays wholly on the map.
      panel.address.placeFromMap('address', {
        lat: PLACE.lat,
        lon: PLACE.lon - 200 / (111320 * Math.cos((PLACE.lat * Math.PI) / 180)),
        name: 'Central Library',
        words: 'in Central Library',
      });
      expect(panel.frameSpot.fx).toBeCloseTo(
        (DESTINATION_CONE_MM / 2 + 3) / 280,
        9
      );
      // The search again, on the same panel (pickPlace mounts a new one).
      const input = document.getElementById('tactileMapAddress');
      input.value = 'Central Library';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('tactileMapSearch').click();
      await vi.waitFor(() =>
        expect(
          document.querySelector('#tactileMapResults input[type="radio"]')
            ?.checked
        ).toBe(false)
      );
      document.querySelector('#tactileMapResults input[type="radio"]').click();
      expect(panel.place).toEqual(PLACE);
      expect(panel.frameSpot).toEqual({ fx: 0.5, fy: 0.5 });
      expect(panel.frameMiddle()).toEqual({ lat: PLACE.lat, lon: PLACE.lon });
    });

    /** How far the cone's middle stands from the nearest cut on the sheet. */
    const fromCuts = (panel) => {
      const { labeled, sheet } = panel.clearedPlan(panel.labeled());
      const { x, y } = panel.seamsOf(sheet);
      const [cx, cy] = labeled.plan.features.find(
        (f) => f.id === 'destination'
      ).at;
      return Math.min(
        ...x.map((v) => Math.abs(v - cx)),
        ...y.map((v) => Math.abs(v - cy))
      );
    };

    it('drafts an address in the middle with its cone whole on one plate, the size and the ground under the cone as they were', async () => {
      const panel = await framedAt300({ pullArea: answered() });
      make().click();
      await vi.waitFor(() => expect(panel.draft).toBeTruthy(), SETTLE);
      expect(fromCuts(panel)).toBeGreaterThan(DESTINATION_CONE_MM / 2 + 2.98);
      expect(panel.sheetSize().w).toBe(300);
      const cone = panel.plan.features.find((f) => f.id === 'destination');
      const { center, mmPerM } = panel.plan.meta.geo;
      const [east, north] = projectLatLon(PLACE.lat, PLACE.lon, center);
      expect(cone.at[0]).toBeCloseTo(
        panel.plan.size.w / 2 + east * mmPerM,
        2
      );
      expect(cone.at[1]).toBeCloseTo(
        panel.plan.size.h / 2 - north * mmPerM,
        2
      );
      expect(
        panel.clearedPlan(panel.labeled()).labeled.warnings.map((w) => w.code)
      ).not.toContain('cone-across-cut');
    });

    it('does the same at the size the draft fits, and opens that draft again when nothing changed', async () => {
      await pickPlace({ pullArea: answered() });
      const panel = document.getElementById('tactileMapPanel').__forgeMapPanel;
      make().click();
      await vi.waitFor(() => expect(panel.draft).toBeTruthy(), SETTLE);
      expect(panel.typedSize).toBeNull();
      expect(fromCuts(panel)).toBeGreaterThan(DESTINATION_CONE_MM / 2 + 2.98);
      expect(panel.draftKeyOf(getMapData())).toBe(panel.draftKey);
      expect(panel.address.dataFits()).toBe(true);
    });

    it('drafts again for another bed, whose cuts fall elsewhere, and stands the cone clear of those', async () => {
      const panel = await framedAt300({ pullArea: answered() });
      const bed = document.getElementById('tactileMapBed');
      const change = (key) => {
        bed.value = key;
        bed.dispatchEvent(new Event('change', { bubbles: true }));
      };
      change('xl');
      make().click();
      await vi.waitFor(() => expect(panel.draft).toBeTruthy(), SETTLE);
      const first = panel.plan;
      change('a1-mini');
      make().click();
      await vi.waitFor(() => expect(panel.plan).not.toBe(first), SETTLE);
      await vi.waitFor(
        () =>
          expect(fromCuts(panel)).toBeGreaterThan(
            DESTINATION_CONE_MM / 2 + 2.98
          ),
        SETTLE
      );
    });
  });

  it('uses a custom scale at once: the frame, the size line and the sentence follow it, and a ratio past the range is held, shown and said', async () => {
    await pickPlace();
    const panel = document.getElementById('tactileMapPanel').__forgeMapPanel;
    const custom = document.getElementById('tactileMapScaleCustom');
    const sentence = () =>
      document.getElementById('tactileMapScale-custom-sentence').textContent;
    const type = (value) => {
      custom.value = value;
      custom.dispatchEvent(new Event('input', { bubbles: true }));
      custom.dispatchEvent(new Event('change', { bubbles: true }));
    };
    document.getElementById('tactileMapSteps-next').click();
    chooseScale('custom');
    type('750');
    expect(panel.coverNow().widthM).toBe(360);
    expect(panel.refs.size.result.textContent).toContain('about 1:750:');
    expect(sentence()).toMatch(/^360 m across on this plate\./);
    expect(announce).toHaveBeenLastCalledWith(sentence(), expect.anything());

    type('50');
    expect(custom.value).toBe('200');
    expect(sentence()).toMatch(
      /^A custom scale can be from 1 to 200 to 1 to 10,000\. 1 to 200 is used\. 96 m across/
    );
    expect(announce).toHaveBeenLastCalledWith(sentence(), expect.anything());
    type('99999');
    expect(custom.value).toBe('10000');
    expect(sentence()).toContain('1 to 10,000 is used.');
    expect(panel.coverNow().widthM).toBe(4800);
    type('');
    expect(custom.value).toBe('1500');
    type('800');
    expect(sentence()).toMatch(/^384 m across/);
  });

  it('offers the scales by the ground they fit, A block ticked, each saying what it fits on the plate; a custom ratio from 200 to 10000; the detail tiers; the attribution link', () => {
    expect(document.querySelector('#tactileMapScale legend').textContent).toBe(
      'Map scale'
    );
    expect(
      scaleRadios().map((r) => [
        document.querySelector(`label[for="${r.id}"]`).textContent,
        r.checked,
      ])
    ).toEqual([
      ['A building and its doors, 1:500', false],
      ['A block, 1:1000', true],
      ['A few blocks, 1:2000', false],
      ['A neighborhood, 1:4000', false],
      ['Custom', false],
    ]);
    const said = (r) =>
      document.getElementById(r.getAttribute('aria-describedby')).textContent;
    expect(said(scaleRadios()[1])).toBe(
      '480 m across on this plate. A 10 mm symbol stands for 10 m. Sidewalks and crossings draw.'
    );
    expect(said(scaleRadios()[3])).toBe(
      '1920 m across on this plate. A 10 mm symbol stands for 40 m. Streets draw as one line; crossings, side paths and landmarks leave.'
    );
    // Custom's ratio waits until Custom is chosen.
    const custom = document.getElementById('tactileMapScaleCustom');
    expect(custom.closest('.tactile-map-scale-custom').hidden).toBe(true);
    expect([custom.type, custom.min, custom.max, custom.value]).toEqual([
      'number',
      '200',
      '10000',
      '1500',
    ]);
    chooseScale('custom');
    expect(custom.closest('.tactile-map-scale-custom').hidden).toBe(false);
    expect(
      document.querySelector('label[for="tactileMapScaleCustom"]').textContent
    ).toBe('Custom scale, 1 to');
    expect(said(scaleRadios()[4])).toBe(
      '720 m across on this plate. A 10 mm symbol stands for 15 m. Sidewalks and crossings draw.'
    );
    custom.value = '3500';
    custom.dispatchEvent(new Event('input', { bubbles: true }));
    expect(said(scaleRadios()[4])).toBe(
      '1680 m across on this plate. A 10 mm symbol stands for 35 m. Streets draw as one line; crossings, side paths and landmarks leave.'
    );
    expect(document.getElementById('tactileMapRadius')).toBeNull();
    expect(document.querySelector('#tactileMapDetail legend').textContent).toBe(
      'How much to show'
    );
    expect(tiers().map((r) => [labelOf(r), r.checked])).toEqual([
      ['The way and its doors', false],
      ['Named places', true],
      ['Every building', false],
      ['Everything in the data', false],
    ]);
    expect(said(tiers()[0])).toBe(
      'The sidewalks and crossings near the address, or over a neighborhood its streets, its door, the steps and You are here; nothing else.'
    );
    expect(said(tiers()[1])).toBe(
      'The way, the transit stops and named public places (a library, a school, a clinic) near it that the scale has room for, and the buildings along it.'
    );
    expect(document.getElementById('tactileMapDetailCount').hidden).toBe(true);
    expect(make().textContent).toBe('Make the map');
    expect(make().disabled).toBe(false);
    expect(document.getElementById('tactileMapLoadFile').textContent).toBe(
      'Use a file instead'
    );
    expect(document.getElementById('tactileMapOsmFile').accept).toBe(
      '.osm,.geojson,.json,application/json,text/xml'
    );
    expect(document.getElementById('tactileMapFileHelp').textContent).toBe(
      'An .osm export from openstreetmap.org, or a .geojson file. The file stays on your device.'
    );
    const link = document.querySelector('#tactileMapAttribution a');
    expect(link.getAttribute('href')).toBe(
      'https://www.openstreetmap.org/copyright'
    );
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.textContent).toContain('OpenStreetMap contributors');
    // The map tiles' service asks for its own credit, with its link.
    const links = [...document.querySelectorAll('#tactileMapAttribution a')];
    expect(links).toHaveLength(2);
    expect(links[1].getAttribute('href')).toBe(
      'https://tiles.openstreetmap.us'
    );
    expect(links[1].getAttribute('target')).toBe('_blank');
    expect(links[1].getAttribute('rel')).toContain('noopener');
    expect(document.getElementById('tactileMapAttribution').textContent).toBe(
      'Map data from OpenStreetMap contributors (opens in new tab), ODbL. Tiles by OSM US (opens in new tab).'
    );
  });

  it('Make the map with no place and no file says to pick one, and asks no server', async () => {
    const pullArea = answered();
    mount({ type: 'place', pullArea, getEditor: async () => editor });
    make().click();
    await vi.waitFor(() =>
      expect(addressStatus()).toBe('Pick a place first, or use a file instead.')
    );
    expect(pullArea).not.toHaveBeenCalled();
    expect(announceError).toHaveBeenCalledWith(addressStatus(), {
      source: 'tactile-map',
    });
  });

  it('Make the map pulls the ground of the chosen scale, keeps the data, shows the counts without saying them, and drafts', async () => {
    const pullArea = answered();
    await pickPlace({ pullArea });
    chooseScale('blocks');
    const shown = [];
    const watcher = new MutationObserver(() => shown.push(addressStatus()));
    watcher.observe(document.getElementById('tactileMapAddressStatus'), {
      childList: true,
      characterData: true,
      subtree: true,
    });
    make().click();
    expect(addressStatus()).toBe(
      `Getting map data for 960 by 720 m around ${PLACE.name}...`
    );
    expect(make().disabled).toBe(true);
    await vi.waitFor(() => expect(opened).not.toBeNull());
    watcher.disconnect();
    expect(addressStatus()).toMatch(/^Draft map ready: /);
    // The points are named by what they are in the draft, not all landmarks.
    const counts =
      '21 map features in 960 by 720 m: 11 walkways, 4 crossings, 3 buildings, 3 other points.';
    expect(shown).toContain(counts);
    expect(announce).not.toHaveBeenCalledWith(counts, expect.anything());
    expect(make().disabled).toBe(false);
    // The ground of 1:2000 on a 480 x 360 mm plate, centered on the place,
    // and what a draft may move the frame by to keep the cone on one plate.
    const play = 2 * (DESTINATION_CONE_MM / 2 + 3) * 2;
    const call = pullArea.mock.calls[0][0];
    const [west, south] = projectLatLon(call.box.south, call.box.west, PLACE);
    const [east, north] = projectLatLon(call.box.north, call.box.east, PLACE);
    expect(east - west).toBeCloseTo(960 + play, 0);
    expect(north - south).toBeCloseTo(720 + play, 0);
    expect(east + west).toBeCloseTo(0, 3);
    expect(typeof call.onWait).toBe('function');
    const osm = getMapData();
    expect(osm.elements).toHaveLength(21);
    expect(osm.center).toEqual({ lat: PLACE.lat, lon: PLACE.lon });
    expect([osm.scale.key, osm.scale.ratio]).toEqual(['blocks', 2000]);
    expect(osm.radiusM).toBe(480);
    expect(osm.source).toBe('overpass');
    expect(osm.place).toEqual(PLACE);
    expect(osm.landmarks).toEqual(['entrance', 'transit-stop']);
    expect(announce).toHaveBeenCalledWith(addressStatus(), {
      source: 'tactile-map',
    });
  });

  it('says the wait when no server answers, and gives up after the second wait', async () => {
    await pickPlace({ pullArea: refusing('busy', [30, 60]) });
    make().click();
    await vi.waitFor(() =>
      expect(addressStatus()).toBe(
        'No map server answered. Try again in a few minutes, or export the area from openstreetmap.org and use the file instead.'
      )
    );
    expect(announce).toHaveBeenCalledWith(
      'No map server answered. Trying again in 30 seconds.',
      { source: 'tactile-map' }
    );
    expect(announce).toHaveBeenCalledWith(
      'No map server answered. Trying again in 60 seconds.',
      { source: 'tactile-map' }
    );
    expect(announceError).toHaveBeenCalledWith(addressStatus(), {
      source: 'tactile-map',
    });
    expect(getMapData()).toBeNull();
    expect(make().disabled).toBe(false);
    expect(opened).toBeNull();
  });

  it('says the data did not arrive when the pull fails', async () => {
    await pickPlace({ pullArea: refusing('no-answer') });
    make().click();
    await vi.waitFor(() =>
      expect(addressStatus()).toBe(
        'The map data did not arrive. Check your connection and try again, or use a file instead.'
      )
    );
  });

  it('warns over 2 MB in the same breath as the draft', async () => {
    await pickPlace({ pullArea: answered({ bytes: 2_600_000 }) });
    make().click();
    await vi.waitFor(() => expect(opened).not.toBeNull());
    expect(addressStatus()).toMatch(
      /^Draft map ready: .* Choose what stays\. 2\.5 MB of map data arrived\. A scale with less ground makes a lighter map\. The key has \d+ symbols? and \d+ numbered places?\.$/
    );
  });

  it('says how many far features a draft left out to stay within what the editor lists', async () => {
    // 1100 sidewalks around the library, 6 m each, all on the plate, and
    // one beside it, which the draft turns on.
    const many = [
      {
        type: 'way',
        id: 4999,
        tags: { highway: 'footway', footway: 'sidewalk' },
        geometry: [
          { lat: PLACE.lat + 5 / 110540, lon: PLACE.lon - 0.0001 },
          { lat: PLACE.lat + 5 / 110540, lon: PLACE.lon + 0.0001 },
        ],
      },
    ];
    for (let i = 0; i < 1100; i += 1) {
      const r = 40 + i * 0.12;
      const a = (i * 137.5 * Math.PI) / 180;
      const lat = PLACE.lat + (r * Math.sin(a)) / 110540;
      const lon =
        PLACE.lon +
        (r * Math.cos(a)) / (111320 * Math.cos((PLACE.lat * Math.PI) / 180));
      many.push({
        type: 'way',
        id: 5000 + i,
        tags: { highway: 'footway', footway: 'sidewalk' },
        geometry: [
          { lat, lon },
          {
            lat,
            lon: lon + 6 / (111320 * Math.cos((PLACE.lat * Math.PI) / 180)),
          },
        ],
      });
    }
    const pullArea = vi.fn(async () => ({
      elements: many,
      bytes: 1000,
      ms: 10,
    }));
    await pickPlace({ pullArea });
    make().click();
    await vi.waitFor(() => expect(opened).not.toBeNull(), { timeout: 15000 });
    expect(getMapPlan().features).toHaveLength(1000);
    // Two of the thousand seats are the marks', the destination and You
    // are here.
    expect(addressStatus()).toMatch(
      / 103 features far from the address were left out: the editor works with 1,000 at a time\. The key has \d+ symbols? and \d+ numbered places?\.$/
    );
  });

  it('a new scale asks for its ground again; the same scale does not', async () => {
    const pullArea = answered();
    await pickPlace({ pullArea });
    make().click();
    await vi.waitFor(() => expect(opened).not.toBeNull());
    expect(pullArea).toHaveBeenCalledTimes(1);
    opened = null;
    make().click();
    await vi.waitFor(() => expect(opened).not.toBeNull());
    expect(pullArea).toHaveBeenCalledTimes(1);
    opened = null;
    chooseScale('blocks');
    make().click();
    await vi.waitFor(() => expect(opened).not.toBeNull());
    expect(pullArea).toHaveBeenCalledTimes(2);
    expect(getMapData().scale.key).toBe('blocks');
    expect(getMapPlan().meta.geo.mmPerM).toBe(0.5);
    // Over a neighborhood only streets draw, and this data has none.
    opened = null;
    chooseScale('neighborhood');
    make().click();
    await vi.waitFor(() =>
      expect(addressStatus()).toBe(
        'No streets in the map data at this scale. Try another scale or another address.'
      )
    );
    expect(opened).toBeNull();
    expect(pullArea).toHaveBeenCalledTimes(3);
  });

  it('a second press for the same place drafts again without asking the server again', async () => {
    const pullArea = answered();
    await pickPlace({ pullArea });
    make().click();
    await vi.waitFor(() => expect(opened).not.toBeNull());
    opened = null;
    make().click();
    await vi.waitFor(() => expect(opened).not.toBeNull());
    expect(pullArea).toHaveBeenCalledTimes(1);
  });

  it('puts one choice a group under the tier, each with its words; a group changed marks the tier, and another tier puts the groups back', () => {
    const groups = document.getElementById('tactileMapGroups');
    expect(groups.tagName).toBe('DETAILS');
    expect(groups.querySelector('summary').textContent).toBe('Change a group');
    const selects = [...groups.querySelectorAll('select')];
    expect(
      selects.map((s) => [
        labelOf(s),
        s.value,
        [...s.options].map((o) => o.textContent),
      ])
    ).toEqual([
      ['Sidewalks', 'way', ['Near the address', 'All']],
      ['Crossings', 'way', ['Near the address', 'All']],
      ['Entrances', 'address', ["The address's door", 'All']],
      ['Buildings', 'along', ['None', 'Along the way', 'Named ones', 'All']],
      [
        'Named places and points',
        'named',
        ['None', 'Named public places', 'All points'],
      ],
      ['Transit stops', 'on', ['Off', 'On']],
      ['Benches, bins and racks', 'off', ['Off', 'On']],
      ['Curb ramps and raised curbs', 'on', ['Off', 'On']],
    ]);
    const furniture = document.getElementById('tactileMapGroup-furniture');
    furniture.value = 'on';
    furniture.dispatchEvent(new Event('change', { bubbles: true }));
    expect(labelOf(tiers()[1])).toBe('Named places (changed)');
    tiers()[2].click();
    expect(labelOf(tiers()[1])).toBe('Named places');
    expect(labelOf(tiers()[2])).toBe('Every building');
    expect(furniture.value).toBe('off');
    expect(document.getElementById('tactileMapGroup-buildings').value).toBe(
      'all'
    );
    // Everything shows each group at its most.
    tiers()[3].click();
    expect(selects.map((s) => s.value)).toEqual([
      'all',
      'all',
      'all',
      'all',
      'all',
      'on',
      'on',
      'on',
    ]);
  });

  it('the file door takes an export, centered on the picked place', async () => {
    await pickPlace({ pullArea: answered() });
    dropFile('export.osm', OSM);
    await vi.waitFor(() =>
      expect(addressStatus()).toBe('export.osm: 5 map features loaded.')
    );
    const osm = getMapData();
    expect(osm.source).toBe('file');
    expect(osm.elements).toHaveLength(5);
    expect(osm.center).toEqual({ lat: PLACE.lat, lon: PLACE.lon });
    // The file is drafted at the scale chosen; its ground reaches 240 m.
    expect(osm.scale.key).toBe('block');
    expect(osm.radiusM).toBe(240);
    expect(document.getElementById('tactileMapOsmFile').value).toBe('');
  });

  it('a wrong file says so', async () => {
    mount({ type: 'place' });
    dropFile('notes.txt', 'hello there');
    await vi.waitFor(() =>
      expect(addressStatus()).toBe(
        'notes.txt is not an OpenStreetMap export or a GeoJSON file.'
      )
    );
    expect(announceError).toHaveBeenCalledWith(addressStatus(), {
      source: 'tactile-map',
    });
    expect(getMapData()).toBeNull();
  });

  it('a file with no place picked does for one: it centers on its own middle, says so under its button, and lets Next go on', async () => {
    mount({ type: 'place' });
    const next = document.getElementById('tactileMapSteps-next');
    const note = document.getElementById('tactileMapFileNote');
    expect(next.disabled).toBe(true);
    expect(
      document.getElementById('tactileMapSteps-reason').textContent
    ).toBe('Pick a place first, or use a file instead.');
    expect(note.hidden).toBe(true);
    dropFile('export.osm', OSM);
    const sentence =
      'export.osm: 5 map features loaded. The map centers on the middle of the file. Pick a place to center it there and mark it with the cone.';
    await vi.waitFor(() => expect(note.textContent).toBe(sentence));
    expect(note.hidden).toBe(false);
    expect(note.closest('section').id).toBe('tactileMapSteps-step-1');
    expect(announce).toHaveBeenLastCalledWith(sentence, {
      source: 'tactile-map',
    });
    expect(next.disabled).toBe(false);
    const osm = getMapData();
    expect(osm.center.lat).toBeCloseTo(47.6085, 4);
    expect(osm.center.lon).toBeCloseTo(-122.3355, 4);
    expect(osm.place).toBeNull();
  });

  it('makes a map of a file with no place picked: its walkways, no cone, no search and no pull', async () => {
    const searchPlaces = vi.fn();
    const pullArea = vi.fn();
    mount({ type: 'place', searchPlaces, pullArea, getEditor: async () => editor });
    dropFile('export.osm', OSM);
    await vi.waitFor(() => expect(getMapData()).toBeTruthy());
    make().click();
    await vi.waitFor(() =>
      expect(addressStatus()).toMatch(/^Draft map ready: /)
    );
    const { features } = getMapPlan();
    expect(features.some((f) => f.class === 'walkway' && f.on)).toBe(true);
    expect(features.find((f) => f.id === 'destination').on).toBe(false);
    expect(searchPlaces).not.toHaveBeenCalled();
    expect(pullArea).not.toHaveBeenCalled();
  });

  it('refuses a file with nothing to map, and says that it holds nothing', async () => {
    mount({ type: 'place' });
    const sentence =
      'empty.osm holds no streets, paths or buildings to map. Export an area that has some, or try another file.';
    dropFile('empty.osm', '<osm version="0.6"></osm>');
    await vi.waitFor(() =>
      expect(document.getElementById('tactileMapFileNote').textContent).toBe(
        sentence
      )
    );
    expect(announceError).toHaveBeenLastCalledWith(sentence, {
      source: 'tactile-map',
    });
    expect(getMapData()).toBeNull();
    expect(document.getElementById('tactileMapSteps-next').disabled).toBe(true);
  });

  it('centers a file on the place picked after it, and lets the file go for a place beyond its ground', async () => {
    const inside = { ...PLACE, name: 'Inside', lat: 47.608, lon: -122.335 };
    const beyond = { ...PLACE, name: 'Beyond', lat: 47.7 };
    mount({ type: 'place', searchPlaces: vi.fn(async () => [inside, beyond]) });
    const note = document.getElementById('tactileMapFileNote');
    dropFile('export.osm', OSM);
    await vi.waitFor(() => expect(getMapData()).toBeTruthy());
    document.getElementById('tactileMapAddress').value = 'Library';
    document.getElementById('tactileMapSearch').click();
    await vi.waitFor(() =>
      expect(document.getElementById('tactileMapPlace2')).toBeTruthy()
    );
    document.getElementById('tactileMapPlace1').click();
    expect(getMapData().center).toEqual({ lat: 47.608, lon: -122.335 });
    expect(getMapData().place).toEqual(inside);
    expect(note.textContent).toBe('export.osm: 5 map features loaded.');
    document.getElementById('tactileMapPlace2').click();
    expect(getMapData()).toBeNull();
    const left =
      'export.osm does not reach this place, so the map data comes from OpenStreetMap.';
    expect(note.textContent).toBe(left);
    expect(announce.mock.lastCall[0]).toMatch(/^Beyond picked\./);
    expect(announce.mock.lastCall[0]).toContain(left);
  });
});

describe('the map Make the map drafts', () => {
  const PLACE = {
    name: 'Central Library, 1000, 4th Avenue, Seattle, Washington, United States',
    lat: 47.6067,
    lon: -122.3327,
    kind: 'library',
  };
  const OVERPASS = JSON.parse(
    readFileSync('tests/fixtures/tactile-map/overpass-20.json', 'utf8')
  );
  const trimmed = () => OVERPASS.elements.map(trimElement).filter(Boolean);
  const make = () => document.getElementById('tactileMapMake');
  const addressStatus = () =>
    document.getElementById('tactileMapAddressStatus').textContent;

  let opened;
  const editor = {
    open: vi.fn((svg, analysis, options) => {
      opened = { svg, analysis, options };
    }),
  };

  async function pullData(elements = trimmed(), options = {}) {
    opened = null;
    mount({
      type: 'place',
      searchPlaces: vi.fn(async () => [PLACE]),
      pullArea: vi.fn(async () => ({ elements, bytes: 5363, ms: 1 })),
      getEditor: async () => editor,
      ...options,
    });
    const input = document.getElementById('tactileMapAddress');
    input.value = 'Central Library';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('tactileMapSearch').click();
    await vi.waitFor(() =>
      expect(
        document.querySelectorAll('#tactileMapResults input[type="radio"]')
      ).toHaveLength(1)
    );
    document.querySelector('#tactileMapResults input[type="radio"]').click();
    make().click();
    await vi.waitFor(() => expect(getMapData()).not.toBeNull());
  }

  // 3600 Ferry Pl NE from its map tiles, with braille wedges unless told: enough
  // numbers that some stand in the margin's band, across plates' seams.
  async function draftFerry(options = { labels: 'wedge' }) {
    const FERRY = {
      name: 'Center on Human Development and Disability South, 3600, Ferry Place Northeast, Seattle',
      lat: 47.6481285,
      lon: -122.3086726,
    };
    const tile = (x) =>
      readFileSync(`tests/fixtures/tactile-map/sourdough-15-${x}-11438.mvt`);
    const TILE = { 5250: tile(5250), 5251: tile(5251) };
    const fetchTile = async (url) => {
      const x = Object.keys(TILE).find((k) => url.includes(`/15/${k}/11438`));
      const bytes = x ? TILE[x] : new Uint8Array(0);
      return {
        ok: true,
        status: x ? 200 : 204,
        arrayBuffer: async () =>
          bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength
          ),
      };
    };
    const { elements } = await pullTiles({
      box: groundBox(FERRY, 1000, { w: 480, h: 360 }),
      fetch: fetchTile,
    });
    opened = null;
    mount({
      type: 'place',
      config: {
        plateKindParam: 'plate_kind',
        raisedWordsParam: 'raised_words',
        numberWedgesParam: 'number_wedges',
      },
      searchPlaces: vi.fn(async () => [FERRY]),
      pullArea: vi.fn(async () => ({ elements, bytes: 1, ms: 1 })),
      getEditor: async () => editor,
      ...options,
    });
    const input = document.getElementById('tactileMapAddress');
    input.value = '3600 Ferry Pl NE';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('tactileMapSearch').click();
    await vi.waitFor(() =>
      expect(
        document.querySelectorAll('#tactileMapResults input[type="radio"]')
      ).toHaveLength(1)
    );
    document.querySelector('#tactileMapResults input[type="radio"]').click();
    make().click();
    await vi.waitFor(() => expect(opened).not.toBeNull(), { timeout: 15000 });
    return document.getElementById('tactileMapPanel').__forgeMapPanel;
  }

  it('is one step for Undo, which brings the empty plate back, and Redo the draft', async () => {
    stateManager.clearHistory();
    await pullData(trimmed(), { config: { titleParam: 'title_text' } });
    await vi.waitFor(() => expect(opened).not.toBeNull(), SETTLE);
    await new Promise((done) => setTimeout(done, 450));
    const draft = getMapPlan();
    expect(draft.features.length).toBeGreaterThan(0);
    expect(params().title_text).toBe('');
    const { steps } = document.getElementById('tactileMapPanel').__forgeMapPanel;
    steps.show(4);
    const said = vi.spyOn(stateManager, 'announceChange');
    const button = document.createElement('button');
    document.body.appendChild(button);
    button.focus();
    stateManager.undo();
    // No map to check and print: the step that makes it again, and it says so.
    expect(steps.index()).toBe(3);
    expect(document.activeElement).toBe(button);
    expect(said.mock.lastCall[0]).toBe(
      "Undid: the map's shapes. Step 4 of 5: Make the map"
    );
    button.remove();
    said.mockRestore();
    expect(getMapPlan().meta.waiting).toBe(true);
    expect(params().title_text).toBe('NO MAP YET');
    expect(stateManager.canUndo()).toBe(false);
    stateManager.redo();
    expect(getMapPlan()).toBe(draft);
    expect(params().title_text).toBe('');
    expect(steps.index()).toBe(3);
    // A control of the step that goes had the keyboard: the heading has it.
    steps.show(4);
    document.querySelector('#tactileMapPlates input').focus();
    stateManager.undo();
    expect(document.activeElement.textContent).toBe(
      'Step 4 of 5: Make the map'
    );
    stateManager.redo();
    // The draft's editor still open as it is taken back: Apply brings the
    // draft, not a waiting plate that says NO MAP YET.
    stateManager.undo();
    const { source } = document.getElementById('tactileMapPanel').__forgeMapPanel;
    expect(source).not.toBe('draft');
    opened.options.onApply({ regions: [] });
    expect(
      document.getElementById('tactileMapPanel').__forgeMapPanel.source
    ).toBe('draft');
    expect(params().title_text).toBe('');
    stateManager.clearHistory();
  });

  const LABELED = {
    plateKindParam: 'plate_kind',
    raisedWordsParam: 'raised_words',
    numberWedgesParam: 'number_wedges',
    leadLinesParam: 'lead_lines',
    brailleWedgesParam: 'braille_wedges',
  };
  const chooseLabels = (value) => {
    const labels = document.getElementById('tactileMapLabels');
    labels.value = value;
    labels.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const keyRadios = () =>
    document.querySelectorAll('#tactileMapPlates input[value^="key"]');

  it('starts with no labels: no number on the map, in the margin or in a row, no key to print, and the README and the plan name the places; a kind chosen brings the numbers and the key', async () => {
    letterBraille.mockClear();
    const panel = await draftFerry({ config: LABELED });
    expect(document.getElementById('tactileMapLabels').value).toBe('none');
    expect(addressStatus()).toMatch(/^Draft map ready: \d+ of \d+ features on;/);
    expect(addressStatus()).not.toMatch(/key|number/i);
    const key = panel.labeled().key;
    expect(key.numbers.length).toBeGreaterThan(0);
    const named = key.numbers.map((n) => n.name);
    for (const name of named) {
      expect(opened.svg).toContain(`data-name="${name}"`);
    }
    expect(letterBraille).not.toHaveBeenCalled();

    await vi.waitFor(
      () => expect(summary()).toMatch(/ No labels, so no key prints\.$/),
      SETTLE
    );
    expect(keyRadios()).toHaveLength(0);
    expect(params().number_wedges).toBe('');
    expect(params().lead_lines).toBe('');
    const { labeled, sheet } = panel.clearedPlan(panel.labeled());
    expect(labeled.marks).toEqual([]);
    expect(Math.max(...Object.values(sheet.band))).toBeLessThanOrEqual(
      sheet.marginMm
    );

    click('tactileMapRenderAll');
    const { zip, names, readme } = await readZip();
    expect(names.some((n) => /key/.test(n))).toBe(false);
    expect(readme).toContain(
      `\nPlaces on the map:\n${named.map((n) => `- ${n}\n`).join('')}`
    );
    expect(readme).toContain('\nSymbols, You are here first:\n');
    expect(readme).toContain(
      'map_print.pdf shows the map with its places named, for assembly.\n'
    );
    expect(readme).not.toMatch(/Numbered places|label|key prints/i);
    const plan = JSON.parse(await zip.file('map_plan.json').async('string'));
    expect(plan.features.some((f) => 'number' in f)).toBe(false);

    chooseLabels('wedge');
    await vi.waitFor(
      () => expect(summary()).toMatch(/ The key: \d+ pieces on /),
      SETTLE
    );
    expect(keyRadios().length).toBeGreaterThan(named.length);
    expect(params().number_wedges).not.toBe('');
    await panel.openDraft();
    expect(opened.svg).toContain(`data-name="1 ${named[0]}"`);
    chooseLabels('none');
    await vi.waitFor(() => expect(params().number_wedges).toBe(''), SETTLE);
    expect(keyRadios()).toHaveLength(0);
  });

  it('starts the labels by the map type, and keeps a choice made when the type changes', async () => {
    mount({ type: 'place', config: LABELED });
    const panel = document.getElementById('tactileMapPanel').__forgeMapPanel;
    const value = () => document.getElementById('tactileMapLabels').value;
    expect(value()).toBe('none');
    panel.setType('drawing');
    expect(value()).toBe('wedge');
    expect(document.getElementById('tactileMapWedgePlace').hidden).toBe(false);
    await vi.waitFor(() => expect(keyRadios().length).toBeGreaterThan(0), SETTLE);
    panel.setType('route');
    expect(value()).toBe('none');
    expect(document.getElementById('tactileMapWedgePlace').hidden).toBe(true);
    chooseLabels('raised');
    panel.setType('place');
    expect(value()).toBe('raised');
    panel.setType('drawing');
    expect(value()).toBe('raised');
    // A model with no wedges of its own has no switch, and keeps its tape.
    mount({ type: 'place' });
    expect(document.getElementById('tactileMapLabels')).toBeNull();
    expect(document.getElementById('tactileMapTapeGrade').hidden).toBe(false);
  });

  it("says in plain words when the editor's code file did not load, without its address", async () => {
    const notLoaded = new TypeError(
      'Failed to fetch dynamically imported module: https://forge.example/assets/surface-B7221thK.js'
    );
    mount({
      type: 'place',
      searchPlaces: vi.fn(async () => [PLACE]),
      pullArea: vi.fn(async () => ({
        elements: trimmed(),
        bytes: 5363,
        ms: 1,
      })),
      getEditor: async () => {
        throw notLoaded;
      },
    });
    const input = document.getElementById('tactileMapAddress');
    input.value = 'Central Library';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('tactileMapSearch').click();
    await vi.waitFor(() =>
      expect(
        document.querySelectorAll('#tactileMapResults input[type="radio"]')
      ).toHaveLength(1)
    );
    document.querySelector('#tactileMapResults input[type="radio"]').click();
    make().click();
    await vi.waitFor(() =>
      expect(addressStatus()).toBe(
        'Part of the app did not load, so the map was not made. Check your connection, then reload the page.'
      )
    );
    expect(addressStatus()).not.toContain('assets/');
  });

  // The Husky Union Building from the campus data, with braille wedges: the
  // destination stands at the map's middle, where the plates' cuts cross.
  async function draftHub() {
    const HUB = {
      name: 'Husky Union Building, 4001, East Stevens Way Northeast, Seattle',
      lat: 47.6553685,
      lon: -122.3051021,
    };
    const raw = JSON.parse(
      readFileSync('tests/fixtures/tactile-map/uw-hub-gates.json', 'utf8')
    );
    const elements = raw.elements.map(trimElement).filter(Boolean);
    opened = null;
    mount({
      type: 'place',
      labels: 'wedge',
      config: {
        plateKindParam: 'plate_kind',
        raisedWordsParam: 'raised_words',
        numberWedgesParam: 'number_wedges',
      },
      searchPlaces: vi.fn(async () => [HUB]),
      pullArea: vi.fn(async () => ({ elements, bytes: 1, ms: 1 })),
      getEditor: async () => editor,
    });
    const input = document.getElementById('tactileMapAddress');
    input.value = 'Husky Union Building';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('tactileMapSearch').click();
    await vi.waitFor(() =>
      expect(
        document.querySelectorAll('#tactileMapResults input[type="radio"]')
      ).toHaveLength(1)
    );
    document.querySelector('#tactileMapResults input[type="radio"]').click();
    make().click();
    await vi.waitFor(() => expect(opened).not.toBeNull(), { timeout: 15000 });
    return document.getElementById('tactileMapPanel').__forgeMapPanel;
  }

  it("keeps the destination building's number on the building, clear of the cuts that cross at the map's middle", async () => {
    const panel = await draftHub();
    const { labeled, sheet } = panel.clearedPlan(panel.labeled());
    const seams = panel.seamsOf(sheet);
    expect(seams.x.length + seams.y.length).toBeGreaterThan(0);
    const hub = labeled.key.numbers.find(
      (n) => n.name === 'Husky Union Building'
    );
    const mark = labeled.marks.find((m) => m.featureId === hub.featureId);
    expect(mark.where).toBe('thing');
    expect(crossesSeam(mark.box, seams)).toBe(false);
    const building = labeled.plan.features.find((f) => f.id === hub.featureId);
    const corners = [
      [mark.box.x0, mark.box.y0],
      [mark.box.x1, mark.box.y0],
      [mark.box.x1, mark.box.y1],
      [mark.box.x0, mark.box.y1],
    ];
    const inside = ([x, y], ring) => {
      let hit = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
          hit = !hit;
        }
      }
      return hit;
    };
    expect(corners.every((c) => inside(c, building.ring))).toBe(true);
  });

  it('with wedges over paths and edges, the bus stop carries its number on the map, warned, and the menu shows only for wedges', async () => {
    const panel = await draftHub();
    const place = document.getElementById('tactileMapWedgePlace');
    const label = document.querySelector('label[for="tactileMapWedgePlace"]');
    expect(label.textContent).toBe('A wedge with no room on its place');
    expect([...place.options].map((o) => o.value)).toEqual([
      'margin',
      'over-lines',
    ]);
    expect([...place.options].map((o) => o.textContent)).toEqual([
      'Goes to the margin',
      'Stands over paths and edges',
    ]);
    expect(place.value).toBe('margin');
    const stopOf = (labeled) =>
      labeled.key.numbers.find((n) => n.name.startsWith('Bus stop'));
    let { labeled } = panel.clearedPlan(panel.labeled());
    const stop = stopOf(labeled);
    expect(
      labeled.marks.find((m) => m.featureId === stop.featureId).where
    ).toBe('bottom');
    place.value = 'over-lines';
    place.dispatchEvent(new Event('change', { bubbles: true }));
    ({ labeled } = panel.clearedPlan(panel.labeled()));
    expect(
      labeled.marks.find((m) => m.featureId === stop.featureId).where
    ).toBe('thing');
    const warned = labeled.warnings.filter(
      (w) => w.code === 'number-over-line'
    );
    expect(warned.map((w) => w.featureId)).toEqual([stop.featureId]);
    expect(
      warned[0].text.startsWith(
        `${stop.name}, number ${stop.number}, stands over `
      )
    ).toBe(true);
    // Raised numbers and tape keep the usual rules, and the menu hides.
    const labels = document.getElementById('tactileMapLabels');
    labels.value = 'raised';
    labels.dispatchEvent(new Event('change', { bubbles: true }));
    expect(place.hidden).toBe(true);
    expect(label.hidden).toBe(true);
    labels.value = 'wedge';
    labels.dispatchEvent(new Event('change', { bubbles: true }));
    expect(place.hidden).toBe(false);
  });

  it('lays out the same sheet and the same marks on every call, whatever the last call left behind', async () => {
    const panel = await draftFerry();
    const once = () => {
      const { sheet, labeled } = panel.clearedPlan(panel.labeled());
      return JSON.stringify({
        w: sheet.w,
        h: sheet.h,
        shift: panel.faceShift(sheet),
        marks: (labeled.marks || []).map((m) => [m.number, m.box]),
      });
    };
    const settled = once();
    expect(once()).toBe(settled);
    panel.bandNeeds = {};
    expect(once()).toBe(settled);
    panel.bandNeeds = { top: 40, right: 40, bottom: 40, left: 40 };
    expect(once()).toBe(settled);
  });

  it('drafts again at the same size: with no size typed, a band of numbers goes around the whole face and does not carry into the next draft', async () => {
    const panel = await draftFerry();
    const sheetOf = () => {
      const sheet = panel.sheetNow();
      return [sheet.w, sheet.h];
    };
    // The face is the plate's whole fit; the band of numbers is on the
    // sheet around it, and the size fields say that sheet.
    expect(panel.plan.size).toEqual({ w: 480, h: 360 });
    const first = sheetOf();
    expect(first[1]).toBeGreaterThan(380);
    expect([
      Number(document.getElementById('tactileMapSizeW').value),
      Number(document.getElementById('tactileMapSizeH').value),
    ]).toEqual(first);
    // Something in steps 1 to 3 changed: the next press drafts again.
    opened = null;
    panel.draftKey = null;
    make().click();
    await vi.waitFor(() => expect(opened).not.toBeNull(), { timeout: 15000 });
    expect(panel.plan.size).toEqual({ w: 480, h: 360 });
    expect(sheetOf()).toEqual(first);
  });

  it('stands first in its step, the status box under it, then the file door and the credit', async () => {
    await pullData();
    for (let i = 0; i < 3; i += 1) {
      document.getElementById('tactileMapSteps-next').click();
    }
    expect(make().textContent).toBe('Make the map');
    const step = make().closest('section');
    expect([...step.children].map((n) => n.id)).toEqual([
      'tactileMapMakeRow',
      'tactileMapAddressStatus',
      '',
      'tactileMapFileHelp',
      'tactileMapAttribution',
    ]);
    expect(step.querySelector('#tactileMapLoadFile')).toBeTruthy();
  });

  it('drafts the plan from the data, says how much is on, and opens the editor as a draft', async () => {
    await pullData();
    await vi.waitFor(() => expect(opened).not.toBeNull());
    expect(addressStatus()).toMatch(
      /^Draft map ready: \d+ of 22 features on; (1 warning|\d+ warnings|no warnings)\. Choose what stays\. The key has \d+ symbols? and \d+ numbered places?\.$/
    );
    expect(announce).toHaveBeenCalledWith(addressStatus(), {
      source: 'tactile-map',
    });
    expect(opened.options.purpose).toBe('map');
    expect(opened.options.draft).toBe(true);
    expect(opened.options.sourceName).toBe('Draft map of Central Library');
    expect(opened.svg).toContain('data-feature="destination"');
    // You are here rides along off, a row the person switches on or places.
    expect(opened.svg).toContain('data-feature="you-are-here"');
    expect(opened.analysis.elements).toHaveLength(22);
    const classes = opened.options.initialClasses;
    expect(Object.keys(classes)).toHaveLength(22);
    const plan = getMapPlan();
    // The rows: what is on first, then what is off, curbs last within each;
    // the editor gets the features in that order and the map's own width.
    const rows = opened.options.features;
    expect(rows.map((f) => f.id)).toEqual(
      rowOrder(plan.features).map((i) => plan.features[i].id)
    );
    rows.forEach((f, i) => {
      expect(classes[i]).toBe(f.on ? f.class : 'ignore');
    });
    const firstOff = rows.findIndex((f) => !f.on);
    expect(rows.slice(firstOff).every((f) => !f.on)).toBe(true);
    expect(classes[rows.findIndex((f) => f.id === 'destination')]).toBe(
      'destination'
    );
    expect(opened.options.designWidthMm).toBe(plan.size.w);
    expect(plan.meta.title).toBe('Central Library');
  });

  it('offers the symbol set in step 3, the basic shapes first: a set chosen is said once and redraws the levels with its shapes, and Your own set reveals the file door', async () => {
    await pullData();
    await vi.waitFor(() => expect(opened).not.toBeNull());
    const choice = document.getElementById('tactileMapSymbolSet');
    expect(choice.parentElement).toBe(
      document.getElementById('tactileMapDetail').parentElement
    );
    expect(choice.querySelector('legend').textContent).toBe('Symbol set');
    const radios = [...choice.querySelectorAll('input[type="radio"]')];
    expect(radios.map((r) => r.value)).toEqual([
      'forge-basic',
      'oregon-2012',
      'seatac-station',
      'file',
    ]);
    expect(
      radios.map(
        (r) => choice.querySelector(`label[for="${r.id}"]`).textContent
      )
    ).toEqual([
      'Forge basic shapes',
      'University of Oregon symbols',
      'SeaTac station symbols',
      'Your own set (a file)',
    ]);
    // Each choice is described by its sentence, read with it.
    expect(
      radios.map(
        (r) =>
          document.getElementById(r.getAttribute('aria-describedby'))
            .textContent
      )
    ).toEqual([
      'Simple shapes at 10 mm, and the turnstile, escalator and ticket machine at their own sizes.',
      'Fourteen symbols from a University of Oregon study at 13 mm, with its street, sidewalk and railroad lines.',
      'Stairs and elevators from my SeaTac station key at 17 to 18 mm, with its turnstile, escalator and ticket machine; the other shapes at 16 mm.',
      'A JSON file of symbols of your own; the symbols guide says how to write one.',
    ]);
    expect(radios[0].checked).toBe(true);
    const door = document.getElementById('tactileMapSymbolDoor');
    expect(door.hidden).toBe(true);
    try {
      const before = files[files.length - 1].svg;
      announce.mockClear();
      radios[1].click();
      expect(activeSetKey()).toBe('oregon-2012');
      await vi.waitFor(
        () => expect(files[files.length - 1].svg).not.toBe(before),
        SETTLE
      );
      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith(
        'Symbols: University of Oregon symbols.',
        { source: 'tactile-map' }
      );
      expect(
        document.getElementById('tactileMapAddressStatus').textContent
      ).toBe('Symbols: University of Oregon symbols.');
      radios[3].click();
      expect(door.hidden).toBe(false);
      expect(
        door.contains(document.getElementById('tactileMapSymbolFile'))
      ).toBe(true);
      expect(activeSetKey()).toBe('forge-basic');
      // No file yet: the map goes back to the basic shapes, nothing said.
      await vi.waitFor(
        () => expect(files[files.length - 1].svg).toBe(before),
        SETTLE
      );
      expect(announce).toHaveBeenCalledTimes(1);
      radios[0].click();
      expect(door.hidden).toBe(true);
    } finally {
      setActiveSet('forge-basic');
    }
  });

  it('says what a set of your own leaves out, and says it again when the set is chosen again', async () => {
    await pullData();
    await vi.waitFor(() => expect(opened).not.toBeNull());
    const own = document.getElementById('tactileMapSymbolSet-file');
    const status = document.getElementById('tactileMapSymbolStatus');
    const standIns =
      'Your set leaves out 15, so their basic shapes stand in: Elevator up, Elevator down, Entrance, Crossing, Landmark, Street furniture, Curb ramp, Raised curb, You are here, Destination cone, Transit stop, Uphill chevron, Turnstile, Escalator, Ticket machine.';
    try {
      own.click();
      const input = document.getElementById('tactileMapSymbolFile');
      const stairs = {
        key: 'stairs',
        name: 'Stairs',
        pathData: 'M 0 0 H 1 V 1 H 0 Z',
        source: 'mine',
      };
      Object.defineProperty(input, 'files', {
        configurable: true,
        value: [
          { name: 'mine.json', text: async () => JSON.stringify([stairs]) },
        ],
      });
      input.dispatchEvent(new Event('change'));
      await vi.waitFor(() => expect(status.textContent).not.toBe(''), SETTLE);
      expect(status.textContent).toBe(
        `Loaded 1 symbol from mine.json. It draws the map until you choose a set above. ${standIns}`
      );
      expect(announce).toHaveBeenCalledWith(status.textContent, {
        source: 'tactile-map',
      });
      document.getElementById('tactileMapSymbolSet-forge-basic').click();
      expect(status.textContent).toBe('');
      own.click();
      expect(status.textContent).toBe(standIns);
    } finally {
      setLibrary(null);
      setActiveSet('forge-basic');
    }
  });

  it('draws the set at its own size: step 2 says 13 mm, the editor draws 13 mm, the README names the set, and closing the panel puts the basic shapes back', async () => {
    await pullData(undefined, {
      config: {
        plateKindParam: 'plate_kind',
        raisedWordsParam: 'raised_words',
        keyLetterParam: 'key_letter_height_mm',
      },
    });
    await vi.waitFor(() => expect(opened).not.toBeNull());
    const block = document.getElementById('tactileMapScale-block');
    const said = () =>
      document.getElementById(block.getAttribute('aria-describedby'))
        .textContent;
    expect(said()).toContain('A 10 mm symbol stands for 10 m.');
    try {
      document.getElementById('tactileMapSymbolSet-oregon-2012').click();
      expect(said()).toContain('A 13 mm symbol stands for 13 m.');
      opened = null;
      make().click();
      await vi.waitFor(() => expect(opened).not.toBeNull());
      const plan = getMapPlan();
      const order = rowOrder(plan.features);
      expect(opened.svg).toBe(
        drawingFromPlan(numberNamed(plan), settingsForSet('oregon-2012'), {
          order,
        })
      );
      document.getElementById('tactileMapRenderAll').click();
      const { readme } = await readZip();
      expect(readme).toContain(
        '\nKey\nSymbols: University of Oregon symbols.\n'
      );
      expect(readme).toContain(
        'Symbols: Lobben and Lawrence 2012, University of Oregon, GPL-3'
      );
      destroyMapPanel();
      expect(activeSetKey()).toBe('forge-basic');
      expect(activeLibrary()).toBe(BUILT_IN_SYMBOLS);
    } finally {
      setActiveSet('forge-basic');
    }
  });

  it("drafts at step 3's tier: the live line says what is on once the data is here, a new tier is said once and the next draft takes it", async () => {
    await pullData();
    await vi.waitFor(() => expect(opened).not.toBeNull());
    const line = document.getElementById('tactileMapDetailCount');
    const plan = getMapPlan();
    const on = plan.features.filter((f) => f.on).length;
    expect(line.hidden).toBe(false);
    expect(line.textContent).toMatch(
      new RegExp(`^${on} features on, \\d+ different symbols?\\.`)
    );
    // Named places: no building away from the way, no bench.
    expect(
      plan.features.filter((f) => f.class === 'furniture' && f.on)
    ).toEqual([]);

    announce.mockClear();
    document.getElementById('tactileMapDetail-everything').click();
    await vi.waitFor(() =>
      expect(line.textContent).toMatch(
        /^21 features on, \d+ different symbols?\./
      )
    );
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(line.textContent, {
      source: 'tactile-map',
    });
    opened = null;
    make().click();
    await vi.waitFor(() => expect(opened).not.toBeNull());
    // Everything but You are here, which waits for the person to place it.
    expect(
      getMapPlan().features.every((f) => f.on || f.class === 'you-are-here')
    ).toBe(true);
    expect(addressStatus()).toMatch(/^Draft map ready: 21 of 22 features on;/);

    document.getElementById('tactileMapDetail-way').click();
    await vi.waitFor(() => expect(line.textContent).not.toMatch(/^21 /));
    opened = null;
    make().click();
    await vi.waitFor(() => expect(opened).not.toBeNull());
    const way = getMapPlan().features.filter((f) => f.on);
    expect(
      way.filter((f) => ['landmark', 'area', 'transit-stop'].includes(f.class))
    ).toEqual([]);
    expect(way.some((f) => f.class === 'walkway')).toBe(true);
    expect(way.some((f) => f.class === 'destination')).toBe(true);
    expect(way.some((f) => f.class === 'you-are-here')).toBe(false);
  });

  it("quiets step 3's line when the scale changes after a draft, counts nothing from the old ground, and counts again after the next draft", async () => {
    await pullData();
    await vi.waitFor(() => expect(opened).not.toBeNull());
    const line = document.getElementById('tactileMapDetailCount');
    expect(line.hidden).toBe(false);
    document.getElementById('tactileMapScale-blocks').click();
    expect(line.hidden).toBe(true);
    document.getElementById('tactileMapDetail-everything').click();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(line.hidden).toBe(true);
    expect(line.textContent).toBe('');
    opened = null;
    make().click();
    await vi.waitFor(() => expect(opened).not.toBeNull());
    await vi.waitFor(() => expect(line.hidden).toBe(false));
    const on = getMapPlan().features.filter((f) => f.on).length;
    expect(line.textContent).toMatch(new RegExp(`^${on} features on, `));
  });

  it('takes the rows back by index: a feature off keeps its class, one on takes the class, and the plan is rebuilt', async () => {
    await pullData();
    await vi.waitFor(() => expect(opened).not.toBeNull());
    const before = JSON.parse(JSON.stringify(getMapPlan()));
    const filesBefore = files.length;
    // The regions come back by the editor's row, which is not the plan's.
    const rows = opened.options.features;
    const regions = rows.map((f, index) => ({
      index,
      class: f.on ? f.class : 'ignore',
    }));
    const onRow = rows.findIndex((f) => f.on && f.kind === 'line');
    const offRow = rows.findIndex((f) => !f.on && f.kind === 'area');
    regions[onRow].class = 'ignore';
    regions[offRow].class = 'area';
    const onIndex = before.features.findIndex((f) => f.id === rows[onRow].id);
    const offIndex = before.features.findIndex((f) => f.id === rows[offRow].id);
    opened.options.onApply({ regions, svg: opened.svg });
    const after = getMapPlan();
    expect(after.features[onIndex].on).toBe(false);
    expect(after.features[onIndex].class).toBe(before.features[onIndex].class);
    expect(after.features[offIndex].on).toBe(true);
    expect(after.features[offIndex].class).toBe('area');
    after.features.forEach((f, i) => {
      expect(f.points ?? f.ring ?? f.at).toEqual(
        before.features[i].points ??
          before.features[i].ring ??
          before.features[i].at
      );
    });
    await vi.waitFor(
      () => expect(files.length).toBeGreaterThan(filesBefore),
      SETTLE
    );
  });

  it('says there is nothing near when no sidewalk lies within reach', async () => {
    const far = trimmed().filter((e) => e.type === 'way' && e.tags.building);
    await pullData(far);
    await vi.waitFor(() =>
      expect(addressStatus()).toBe(
        'No sidewalks within 30 m of the address. Try a scale with more ground, or another address.'
      )
    );
    expect(announceError).toHaveBeenCalledWith(addressStatus(), {
      source: 'tactile-map',
    });
    expect(opened).toBeNull();
  });
});

describe('the steep switch', () => {
  const PLACE = {
    name: 'Central Library, 1000, 4th Avenue, Seattle, Washington, United States',
    lat: 47.6067,
    lon: -122.3327,
    kind: 'library',
  };
  const OVERPASS = JSON.parse(
    readFileSync('tests/fixtures/tactile-map/overpass-20.json', 'utf8')
  );
  const trimmed = () => OVERPASS.elements.map(trimElement).filter(Boolean);
  const M_PER_DEG_LON = 111320 * Math.cos((PLACE.lat * Math.PI) / 180);
  /** A plane rising 10 % to the east. */
  const slope = (lat, lon) => 100 + (lon - PLACE.lon) * M_PER_DEG_LON * 0.1;
  const steepBox = () => document.getElementById('tactileMapSteep');
  const gradeInput = () => document.getElementById('tactileMapGrade');
  const addressStatus = () =>
    document.getElementById('tactileMapAddressStatus').textContent;
  const editor = { open: vi.fn() };

  async function drafted(options = {}) {
    mount({
      type: 'place',
      searchPlaces: vi.fn(async () => [PLACE]),
      pullArea: vi.fn(async () => ({ elements: trimmed(), bytes: 1, ms: 1 })),
      getEditor: async () => editor,
      elevationAt: slope,
      ...options,
    });
    const input = document.getElementById('tactileMapAddress');
    input.value = 'Central Library';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('tactileMapSearch').click();
    await vi.waitFor(() =>
      expect(
        document.querySelectorAll('#tactileMapResults input[type="radio"]')
      ).toHaveLength(1)
    );
    document.querySelector('#tactileMapResults input[type="radio"]').click();
    if (options.steepFirst) {
      steepBox().checked = true;
      steepBox().dispatchEvent(new Event('change', { bubbles: true }));
    }
    document.getElementById('tactileMapMake').click();
    await vi.waitFor(() => expect(getMapPlan().meta.geo).toBeTruthy());
  }

  it('is taken back by Undo, its tick and its marks, and brought again by Redo', async () => {
    await drafted();
    await new Promise((done) => setTimeout(done, 450));
    stateManager.clearHistory();
    const steep = () =>
      getMapPlan().features.filter((f) => f.class === 'steep').length;
    steepBox().click();
    await vi.waitFor(() => expect(steep()).toBeGreaterThan(0), SETTLE);
    await new Promise((done) => setTimeout(done, 450));
    const marked = steep();
    stateManager.undo();
    expect([steep(), steepBox().checked]).toEqual([0, false]);
    stateManager.redo();
    expect([steep(), steepBox().checked]).toEqual([marked, true]);
    stateManager.clearHistory();
  });

  it('is a choice in What to show, unticked, with the grade at 5 from 3 to 12 by 0.5', async () => {
    mount({ type: 'place' });
    expect(steepBox().disabled).toBe(false);
    expect(steepBox().checked).toBe(false);
    expect(
      document.querySelector('label[for="tactileMapSteep"]').textContent
    ).toBe('Mark steep sidewalks');
    expect(document.getElementById('tactileMapSteepHelp').textContent).toBe(
      "Chevrons along sidewalks steeper than the grade below, pointing uphill. A sidewalk's slope comes from the map data where it gives one, otherwise from public terrain tiles at about 3 m per pixel, which can miss a short steep step."
    );
    expect(
      document.querySelector('label[for="tactileMapGrade"]').textContent
    ).toBe('Steep grade (%)');
    expect([
      gradeInput().min,
      gradeInput().max,
      gradeInput().step,
      gradeInput().value,
    ]).toEqual(['3', '12', '0.5', '5']);
    expect(document.getElementById('tactileMapGradeHelp').textContent).toBe(
      'Sidewalks steeper than this get chevrons, 3 to 12 %. 5 % is a gentle slope; 8 % is near the most a ramp may be; 15 % is a steep hill.'
    );
  });

  it('ticked before the map is made, marks the steep runs as the draft is made', async () => {
    await drafted({ steepFirst: true });
    await vi.waitFor(() =>
      expect(
        getMapPlan().features.filter((f) => f.class === 'steep').length
      ).toBeGreaterThan(0)
    );
    expect(steepBox().checked).toBe(true);
  });

  it("ticked before the map is made, keeps the draft's sentence in the box with the steep result after it, and says only the steep result", async () => {
    await drafted({ steepFirst: true });
    await vi.waitFor(() =>
      expect(addressStatus()).toMatch(
        /^Draft map ready: .+ \d+ steep segments marked, steeper than 5 %\.$/
      )
    );
    const steep = addressStatus().match(
      /\d+ steep segments marked, steeper than 5 %\.$/
    )[0];
    expect(announce).toHaveBeenLastCalledWith(steep, expect.anything());
  });

  it('on, reads the heights, marks the steep runs, says so and writes the levels file; off removes them', async () => {
    await drafted();
    const filesBefore = files.length;
    steepBox().checked = true;
    steepBox().dispatchEvent(new Event('change', { bubbles: true }));
    expect(addressStatus()).toMatch(
      /^Reading heights along \d+ sidewalks\.\.\.$/
    );
    await vi.waitFor(() =>
      expect(addressStatus()).toMatch(
        /^\d+ steep segments marked, steeper than 5 %\.$/
      )
    );
    const steep = getMapPlan().features.filter((f) => f.class === 'steep');
    expect(steep.length).toBeGreaterThan(0);
    expect(steep.every((f) => f.style === 'chevrons' && f.on)).toBe(true);
    await vi.waitFor(
      () => expect(files.length).toBeGreaterThan(filesBefore),
      SETTLE
    );
    expect(announce).toHaveBeenCalledWith(addressStatus(), {
      source: 'tactile-map',
    });
    steepBox().checked = false;
    steepBox().dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() =>
      expect(
        getMapPlan().features.filter((f) => f.class === 'steep')
      ).toHaveLength(0)
    );
  });

  it('says there is nothing to measure when no sidewalk is on the map, and reads no terrain tile', async () => {
    const fetchTiles = vi.fn(async () => ({ ok: false, status: 403 }));
    await drafted({ elevationAt: null, fetchTiles });
    const panel = document.getElementById('tactileMapPanel').__forgeMapPanel;
    panel.plan = {
      ...panel.plan,
      features: panel.plan.features.map((f) =>
        f.class === 'walkway' ? { ...f, on: false } : f
      ),
    };
    steepBox().checked = true;
    steepBox().dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() =>
      expect(addressStatus()).toBe(
        'No sidewalk is on the map, so no slope is measured.'
      )
    );
    expect(fetchTiles).not.toHaveBeenCalled();
    expect(steepBox().checked).toBe(true);
  });

  it('says no sidewalk is steeper on flat ground, and reads again at a new grade', async () => {
    await drafted({ elevationAt: () => 100 });
    steepBox().checked = true;
    steepBox().dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() =>
      expect(addressStatus()).toBe('No sidewalk is steeper than 5 %.')
    );
    gradeInput().value = '8';
    gradeInput().dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() =>
      expect(addressStatus()).toBe('No sidewalk is steeper than 8 %.')
    );
    gradeInput().value = '20';
    gradeInput().dispatchEvent(new Event('change', { bubbles: true }));
    expect(gradeInput().value).toBe('12');
  });

  it('takes the incline of each sidewalk from the map data and fetches no terrain tile when every one has a number', async () => {
    const fetchTiles = vi.fn(async () => ({ ok: false, status: 403 }));
    const tagged = () =>
      trimmed().map((el) =>
        el.type === 'way' ? { ...el, tags: { ...el.tags, incline: '8%' } } : el
      );
    await drafted({
      elevationAt: null,
      fetchTiles,
      pullArea: vi.fn(async () => ({ elements: tagged(), bytes: 1, ms: 1 })),
    });
    steepBox().checked = true;
    steepBox().dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() =>
      expect(addressStatus()).toMatch(
        /^\d+ steep segments marked, steeper than 5 %\.$/
      )
    );
    expect(fetchTiles).not.toHaveBeenCalled();
    const read = getMapPlan().features.filter(
      (f) =>
        f.kind === 'line' &&
        f.on &&
        (f.class === 'walkway' || f.class === 'crossing')
    );
    expect(
      getMapPlan().features.filter((f) => f.class === 'steep')
    ).toHaveLength(read.length);
  });

  it('says the tiles did not answer and rests the switch when the heights cannot be read', async () => {
    await drafted({
      elevationAt: null,
      fetchTiles: vi.fn(async () => ({ ok: false, status: 403 })),
    });
    steepBox().checked = true;
    steepBox().dispatchEvent(new Event('change', { bubbles: true }));
    await vi.waitFor(() =>
      expect(addressStatus()).toBe(
        'The height tiles did not answer. Steep sidewalks are not marked this time.'
      )
    );
    expect(steepBox().checked).toBe(false);
    expect(announceError).toHaveBeenCalledWith(addressStatus(), {
      source: 'tactile-map',
    });
  });
});

describe('the Alt View', () => {
  const root = document.documentElement;
  const SENTENCE =
    'The Tactile Map Designer is not available in the Alt View. Its controls return when the Alt View is off.';

  afterEach(() => {
    root.removeAttribute('data-ui-variant');
  });

  it('hides the panel and says so once when the Alt View comes on, and shows it again when it goes off', async () => {
    mount();
    const panel = document.getElementById('tactileMapPanel');
    expect(panel.hidden).toBe(false);
    root.setAttribute('data-ui-variant', 'mono');
    await vi.waitFor(() => expect(panel.hidden).toBe(true));
    expect(announce).toHaveBeenCalledWith(SENTENCE, { source: 'tactile-map' });
    const said = announce.mock.calls.filter((c) => c[0] === SENTENCE).length;
    expect(said).toBe(1);
    root.removeAttribute('data-ui-variant');
    await vi.waitFor(() => expect(panel.hidden).toBe(false));
    expect(announce.mock.calls.filter((c) => c[0] === SENTENCE).length).toBe(1);
  });

  it('leaves the settings it fills in out of the Customizer, only while it is there', async () => {
    const kept = () => setPanelWritten.mock.calls.at(-1)[0];
    mount();
    expect(kept()).toContain('plate_id');
    for (const own of ['map_file', 'map_width_mm', 'map_height_mm'])
      expect(kept()).not.toContain(own);
    root.setAttribute('data-ui-variant', 'mono');
    await vi.waitFor(() => expect(kept()).toEqual([]));
    root.removeAttribute('data-ui-variant');
    await vi.waitFor(() => expect(kept()).toContain('plate_id'));
    destroyMapPanel();
    expect(kept()).toEqual([]);
  });

  it('mounts hidden when the Alt View is already on, and leaves no observer behind', async () => {
    root.setAttribute('data-ui-variant', 'mono');
    mount();
    const panel = document.getElementById('tactileMapPanel');
    expect(panel.hidden).toBe(true);
    expect(announce).toHaveBeenCalledWith(SENTENCE, { source: 'tactile-map' });
    destroyMapPanel();
    announce.mockClear();
    root.removeAttribute('data-ui-variant');
    root.setAttribute('data-ui-variant', 'mono');
    await new Promise((r) => setTimeout(r, 20));
    expect(announce).not.toHaveBeenCalled();
  });
});

describe('the PDF for the transcriber', () => {
  const mediaBox = (bytes) => {
    let s = '';
    for (const b of bytes) s += String.fromCharCode(b);
    return /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(s).slice(1).map(Number);
  };

  it('the button downloads the PDF alone, on Letter, and the Paper choice turns it to A4', async () => {
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    const button = document.getElementById('tactileMapPdf');
    expect(button.textContent).toBe('Download the PDF');
    button.click();
    await vi.waitFor(() => expect(downloads.length).toBe(1), SETTLE);
    expect(downloads[0].name).toBe('tactile_map_print.pdf');
    expect(downloads[0].format).toBe('pdf');
    expect(mediaBox(downloads[0].bytes)).toEqual([792, 612]);
    const paper = document.getElementById('tactileMapPaperSize');
    expect([...paper.options].map((o) => o.textContent)).toEqual([
      'Letter',
      'A4',
    ]);
    paper.value = 'a4';
    paper.dispatchEvent(new Event('change'));
    button.click();
    await vi.waitFor(() => expect(downloads.length).toBe(2), SETTLE);
    expect(mediaBox(downloads[1].bytes)).toEqual([841.89, 595.28]);
    expect(status()).toBe(
      'tactile_map_print.pdf is ready; your browser saves it. If nothing arrives, your browser may be asking to allow downloads from this site.'
    );
  });

  it("leaves the tape's braille off the key page: the labels page draws it as dots, and the PDF's fonts cannot spell it", async () => {
    const plan = sampleStationPlan();
    plan.features.push({
      id: 'pine',
      class: 'landmark',
      kind: 'point',
      at: [400, 300],
      on: true,
      name: 'Pine',
    });
    mount({ plan });
    const p = document.getElementById('tactileMapPanel').__forgeMapPanel;
    p.source = 'draft';
    p.schedule(0);
    await vi.waitFor(
      () =>
        expect(p.labeled().labels.find((l) => l.text === 'Pine')?.braille).toBe(
          '⠁⠁⠁⠁'
        ),
      SETTLE
    );
    const { unspelled, bytes } = p.buildPdf({
      stem: 'tactile_map',
      parameters: params(),
    });
    expect(unspelled).toEqual([]);
    const text = new TextDecoder('latin1').decode(bytes);
    expect(text).toMatch(/Pine: 4 cells, a channel/);
    expect(text).not.toMatch(/Labels to write on braille tape/);
  });
});

describe('the map paper under the plate', () => {
  let pm;
  const toggle = () => document.getElementById('overlayToggle');
  const paperBox = () => document.getElementById('tactileMapPaper');

  beforeEach(() => {
    document.body.insertAdjacentHTML(
      'beforeend',
      '<input type="checkbox" id="overlayToggle">'
    );
    pm = {
      setReferenceOverlaySource: vi.fn(async () => {}),
      setOverlayEnabled: vi.fn(),
      setOverlayZ: vi.fn(),
      setOverlayTransform: vi.fn(),
    };
    mount({ getAutoPreviewController: () => ({ previewManager: pm }) });
  });

  it("loads the whole map's paper, in its own colours, 2 mm under the plate, and turns the overlay on", async () => {
    await vi.waitFor(
      () => expect(pm.setReferenceOverlaySource).toHaveBeenCalled(),
      SETTLE
    );
    const call = pm.setReferenceOverlaySource.mock.calls.at(-1)[0];
    expect(call.kind).toBe('svg');
    expect(call.name).toBe('paper_whole.svg');
    expect(call.keepColors).toBe(true);
    expect(call.dataUrlOrText).toMatch(/the waiting area/);
    await vi.waitFor(
      () => expect(pm.setOverlayEnabled).toHaveBeenLastCalledWith(true),
      SETTLE
    );
    expect(pm.setOverlayZ).toHaveBeenLastCalledWith({
      preset: 'model-bottom',
      customMm: -2,
    });
    expect(pm.setOverlayTransform).toHaveBeenLastCalledWith({
      offsetX: 0,
      offsetY: 0,
      rotationDeg: 0,
    });
    expect(toggle().checked).toBe(true);
    expect(paperBox().checked).toBe(true);
  });

  it('follows the plate shown, and the checkbox clears the paper and brings it back', async () => {
    await vi.waitFor(
      () => expect(pm.setOverlayEnabled).toHaveBeenLastCalledWith(true),
      SETTLE
    );
    click('tactileMapPlate-A1');
    await vi.waitFor(
      () =>
        expect(pm.setReferenceOverlaySource.mock.calls.at(-1)[0].name).toBe(
          'paper_A1.svg'
        ),
      SETTLE
    );
    paperBox().click();
    await vi.waitFor(
      () => expect(pm.setOverlayEnabled).toHaveBeenLastCalledWith(false),
      SETTLE
    );
    expect(pm.setReferenceOverlaySource.mock.calls.at(-1)[0]).toEqual({
      kind: null,
      name: null,
      dataUrlOrText: null,
    });
    expect(toggle().checked).toBe(false);
    paperBox().click();
    await vi.waitFor(
      () => expect(pm.setOverlayEnabled).toHaveBeenLastCalledWith(true),
      SETTLE
    );
    expect(pm.setReferenceOverlaySource.mock.calls.at(-1)[0].name).toBe(
      'paper_A1.svg'
    );
  });

  it('clears the paper when the panel goes', async () => {
    await vi.waitFor(
      () => expect(pm.setOverlayEnabled).toHaveBeenLastCalledWith(true),
      SETTLE
    );
    destroyMapPanel();
    expect(pm.setReferenceOverlaySource.mock.calls.at(-1)[0].kind).toBe(null);
    expect(pm.setOverlayEnabled).toHaveBeenLastCalledWith(false);
    expect(toggle().checked).toBe(false);
  });

  it('draws no paper without a preview to put it on', async () => {
    mount();
    await new Promise((r) => setTimeout(r, 450));
    expect(pm.setReferenceOverlaySource).not.toHaveBeenCalled();
  });
});

describe('the model switch beside the paper', () => {
  const modelBox = () => document.getElementById('tactileMapModel');
  let display;

  beforeEach(() => {
    display = { on: true, get: vi.fn(() => display.on), set: vi.fn() };
  });

  it("shows Show the model in step 5's bed group, as the display options hold it, and sets them quietly: the box speaks its own state", () => {
    display.on = false;
    mount({ getDisplayOptions: () => display });
    const box = modelBox();
    expect(box).not.toBeNull();
    expect(box.type).toBe('checkbox');
    expect(box.checked).toBe(false);
    expect(
      document.querySelector('label[for="tactileMapModel"]').textContent
    ).toBe('Show the model');
    // Right after the paper's switch.
    expect(
      box.closest('div').previousElementSibling.querySelector('input').id
    ).toBe('tactileMapPaper');
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    expect(display.set).toHaveBeenLastCalledWith('model', true, {
      announce: false,
    });
  });

  it("follows the View menu's Show Model, and stops listening once the panel goes", () => {
    mount({ getDisplayOptions: () => display });
    expect(modelBox().checked).toBe(true);
    const say = (enabled) =>
      document.dispatchEvent(
        new CustomEvent('display-option-change', {
          detail: { option: 'model', enabled },
        })
      );
    say(false);
    expect(modelBox().checked).toBe(false);
    // Another option leaves it alone.
    document.dispatchEvent(
      new CustomEvent('display-option-change', {
        detail: { option: 'edges', enabled: true },
      })
    );
    expect(modelBox().checked).toBe(false);
    const box = modelBox();
    destroyMapPanel();
    say(true);
    expect(box.checked).toBe(false);
  });

  it('starts shown while the app has not made its display options yet, and has no switch without them', () => {
    mount({ getDisplayOptions: () => null });
    expect(modelBox().checked).toBe(true);
    modelBox().dispatchEvent(new Event('change'));
    mount();
    expect(modelBox()).toBeNull();
  });
});

describe('the north cue of a map from a drawing', () => {
  const panel = () =>
    document.getElementById('tactileMapPanel').__forgeMapPanel;

  it('starts at None on a drawing, says so in the last step, and gives the arrow back to a place map', async () => {
    stateManager.setState({
      parameters: { ...params(), north_cue: 'Arrow with N' },
    });
    mount({ type: 'drawing' });
    expect(panel().mapType).toBe('drawing');
    await vi.waitFor(() => expect(params().north_cue).toBe('None'), SETTLE);
    expect(document.getElementById('tactileMapPanel').textContent).toContain(
      'A map from a drawing starts with no north cue, since a drawing carries its own; Title and north adds one.'
    );
    panel().setType('place');
    await vi.waitFor(
      () => expect(params().north_cue).toBe('Arrow with N'),
      SETTLE
    );
  });

  it('keeps a cue the person chose, on a drawing and after it', async () => {
    mount({ type: 'drawing' });
    stateManager.setState({
      parameters: { ...params(), north_cue: 'Arrow with N' },
    });
    await vi.waitFor(() => expect(params().north_cue).toBe('None'), SETTLE);
    stateManager.setState({
      parameters: { ...params(), north_cue: 'North line' },
    });
    panel().setType('place');
    expect(params().north_cue).toBe('North line');
    stateManager.setState({
      parameters: { ...params(), north_cue: 'Arrow with N' },
    });
    panel().setType('route');
    expect(params().north_cue).toBe('Arrow with N');
  });
});

describe('Undo and Redo of a map', () => {
  const panel = () =>
    document.getElementById('tactileMapPanel').__forgeMapPanel;
  const opens = [];
  const said = [];
  const plainWrite = setParameterValue.getMockImplementation();

  /** A control a person uses, which records the state before its change. */
  const person = (change) => {
    stateManager.recordParameterState();
    stateManager.setState({ parameters: { ...params(), ...change } });
  };
  const type = (id, value) => {
    const input = document.getElementById(id);
    input.value = value;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  /** The panel's own pass over a change has run. */
  const settled = () => new Promise((done) => setTimeout(done, 420));
  const choose = async (svg = DRAWING, name = 'station.svg') => {
    person({ map_file: { name, data: svgToDataUrl(svg) } });
    await panel().starting;
    await settled();
  };
  const classes = () => getMapPlan().features.map((f) => f.class);
  const apply = async (chosen) => {
    click('tactileMapEditDrawing');
    const before = opens.length;
    await vi.waitFor(() => expect(opens.length).toBeGreaterThan(before), SETTLE);
    opens.at(-1).onApply({ regions: regionsOf(DRAWING, chosen), svg: DRAWING });
    await settled();
  };
  const undo = async () => {
    const back = stateManager.undo();
    await settled();
    return back;
  };
  const redo = async () => {
    const on = stateManager.redo();
    await settled();
    return on;
  };

  beforeEach(async () => {
    opens.length = 0;
    said.length = 0;
    vi.spyOn(stateManager, 'announceChange').mockImplementation((text) =>
      said.push(text)
    );
    // As in the app, where a control set by the panel records like one set
    // by hand.
    setParameterValue.mockImplementation((name, value) => {
      stateManager.recordParameterState();
      return plainWrite(name, value);
    });
    stateManager.clearHistory();
    mount({
      config: { titleParam: 'title_text' },
      getEditor: async () => ({
        open: (svg, analysis, options) => opens.push(options),
        isOpen: () => false,
      }),
    });
    await settled();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setParameterValue.mockImplementation(plainWrite);
    stateManager.clearHistory();
  });

  it('has no step for what the panel writes by itself', () => {
    expect(params().map_width_mm).toBe(500);
    expect(stateManager.canUndo()).toBe(false);
  });

  it('takes back the margin, the width and the drawing one at a time, and brings each again', async () => {
    const sample = getMapPlan();
    await choose();
    expect(classes()).toEqual(['area', 'area']);
    type('tactileMapDrawingWidth', '170');
    await settled();
    type('tactileMapMargin', '20');
    await settled();
    expect(params().map_width_mm).toBe(190);

    await undo();
    expect(document.getElementById('tactileMapMargin').value).toBe('10');
    expect(panel().marginMm).toBe(10);
    expect(getMapPlan().size.w).toBeLessThan(200);
    await undo();
    expect(document.getElementById('tactileMapDrawingWidth').value).toBe('340');
    expect(getMapPlan().size.w).toBeGreaterThan(290);
    expect(panel().drawing.name).toBe('station.svg');
    await undo();
    expect(getMapPlan()).toBe(sample);
    expect(panel().drawing).toBeNull();
    expect(panel().source).toBeNull();
    expect(params().title_text).toBe('Station');
    expect(stateManager.canUndo()).toBe(false);
    expect(said).toEqual([
      'Undid: margin → 10 mm',
      'Undid: drawing width → 340 mm',
      'Undid: drawing → none',
    ]);

    said.length = 0;
    await redo();
    expect(classes()).toEqual(['area', 'area']);
    expect(params().title_text).toBe('');
    await redo();
    expect(document.getElementById('tactileMapDrawingWidth').value).toBe('170');
    await redo();
    expect(panel().marginMm).toBe(20);
    expect(stateManager.canRedo()).toBe(false);
    expect(said).toEqual([
      'Redid: drawing → station.svg',
      'Redid: drawing width → 170 mm',
      'Redid: margin → 20 mm',
    ]);
  });

  it('takes back classes applied in the editor, on the map and in the editor opened again', async () => {
    await choose();
    await apply({ 0: 'wall' });
    expect(classes()).toEqual(['wall']);
    await undo();
    expect(classes()).toEqual(['area', 'area']);
    expect(said).toEqual(["Undid: the map's shapes"]);
    click('tactileMapEditDrawing');
    await vi.waitFor(() => expect(opens).toHaveLength(2), SETTLE);
    expect(opens[1].initialClasses).toEqual({ 0: 'area', 1: 'area' });
    await redo();
    expect(classes()).toEqual(['wall']);
  });

  it('takes back a change pressed a moment before, not yet written', async () => {
    await choose();
    type('tactileMapMargin', '30');
    await undo();
    expect(panel().marginMm).toBe(10);
    expect(panel().drawing.name).toBe('station.svg');
  });

  it("keeps the model's own controls in step: a value changed between two map changes is taken back between them", async () => {
    await choose();
    type('tactileMapMargin', '20');
    await settled();
    person({ base_thickness_mm: '0.8' });
    type('tactileMapMargin', '30');
    await settled();
    await undo();
    expect([panel().marginMm, params().base_thickness_mm]).toEqual([20, '0.8']);
    await undo();
    expect([panel().marginMm, params().base_thickness_mm]).toEqual([20, '0.4']);
    await undo();
    expect([panel().marginMm, params().base_thickness_mm]).toEqual([10, '0.4']);
    expect(said).toEqual([
      'Undid: margin → 20 mm',
      'Undid: base thickness mm → 0.4',
      'Undid: margin → 10 mm',
    ]);
  });

  it('tells the Customizer when its controls fit the step as they stand, and when the drawing needs them drawn again', async () => {
    const levels = {
      name: 'levels_whole.svg',
      data: svgToDataUrl(files.at(-1).svg),
    };
    stateManager.setState({ parameters: { ...params(), map_file: levels } });
    await choose();
    type('tactileMapMargin', '20');
    await settled();
    person({ base_thickness_mm: '0.8' });
    await undo();
    expect(stateManager.setInPlace).toEqual(['base_thickness_mm']);
    await undo();
    expect(stateManager.setInPlace).toEqual([]);
    // Another drawing, or a file taken off and put back.
    await undo();
    expect(panel().drawing).toBeNull();
    expect(stateManager.setInPlace).toBeNull();
    person({ map_file: '' });
    await settled();
    await undo();
    expect(params().map_file.name).toBe('levels_whole.svg');
    expect(stateManager.setInPlace).toBeNull();
    expect(said.at(-1)).toBe('Undid: map file → levels_whole.svg');
    await redo();
    expect(params().map_file).toBe('');
    expect(said.at(-1)).toBe('Redid: map file → none');
  });

  it("gives the file control the drawing's own name, whose picture it keeps, and not the panel's file", async () => {
    await choose();
    stateManager.setState({
      parameters: {
        ...params(),
        map_file: { name: 'levels_whole.svg', data: svgToDataUrl(files.at(-1).svg) },
      },
    });
    type('tactileMapMargin', '20');
    await settled();
    const back = await undo();
    expect(back.map_file.name).toBe('station.svg');
  });

  it('never puts NO MAP YET on a map', async () => {
    await choose();
    stateManager.setState({
      parameters: { ...params(), title_text: 'NO MAP YET' },
    });
    type('tactileMapMargin', '20');
    await settled();
    await undo();
    expect(getMapPlan().features).toHaveLength(2);
    expect(params().title_text).toBe('');
  });

  it('has no step for a drawing chosen again as it was', async () => {
    await choose();
    await choose();
    await undo();
    expect(panel().drawing).toBeNull();
  });

  it('takes back another type of map, and has no step for the first type or for a look at the chooser', async () => {
    mount({ type: null, config: { titleParam: 'title_text' } });
    stateManager.clearHistory();
    await settled();
    panel().setType('place');
    await settled();
    expect(params().title_text).toBe('NO MAP YET');
    expect(stateManager.canUndo()).toBe(false);
    panel().chooseAgain();
    await settled();
    expect(stateManager.canUndo()).toBe(false);
    panel().setType('drawing');
    await settled();
    expect(params().title_text).toBe('');
    await undo();
    expect(panel().mapType).toBe('place');
    expect(params().title_text).toBe('NO MAP YET');
    expect(said).toEqual(['Undid: map type → A place map']);
    expect(document.querySelector('#tactileMapPanel h2').textContent).toBe(
      'A place map'
    );
  });

  it.each([
    ['tactileMapBed', 'custom', 'bedKey'],
    ['tactileMapTitlePlacement', 'none', 'titlePlacement'],
    ['tactileMapIdStyle', null, 'idStyle'],
    ['tactileMapLabels', 'tape', 'labelStyle'],
    ['tactileMapWedgePlace', 'over-lines', 'wedgePlace'],
    ['tactileMapTapeGrade', null, 'tapeGrade'],
    ['tactileMapChannelCut', null, 'channelCut'],
  ])('puts %s back, the control and what it sets', async (id, value, field) => {
    mount({
      config: {
        titleParam: 'title_text',
        numberWedgesParam: 'number_wedges',
        leadLinesParam: 'lead_lines',
        brailleWedgesParam: 'braille_wedges',
      },
    });
    await settled();
    const select = document.getElementById(id);
    const was = select.value;
    const next =
      value ?? [...select.options].map((o) => o.value).find((v) => v !== was);
    type(id, next);
    await settled();
    expect(panel()[field]).toBe(next);
    await undo();
    expect([select.value, panel()[field]]).toEqual([was, was]);
    await redo();
    expect([select.value, panel()[field]]).toEqual([next, next]);
    expect(said).toHaveLength(2);
    expect(said[1]).toMatch(/^Redid: .+ → .+/);
    expect(stateManager.canRedo()).toBe(false);
  });

  it('puts the size of a custom bed back, its boxes hidden again with the bed', async () => {
    type('tactileMapBed', 'custom');
    await settled();
    type('tactileMapBedWidth', '200');
    await settled();
    const boxes = document
      .getElementById('tactileMapBedWidth')
      .closest('[class*="custom"]');
    await undo();
    expect(document.getElementById('tactileMapBedWidth').value).toBe('256');
    expect(boxes.hidden).toBe(false);
    await undo();
    expect(panel().bedKey).not.toBe('custom');
    expect(boxes.hidden).toBe(true);
    expect(stateManager.canUndo()).toBe(false);
  });

  it('puts the trim tick back', async () => {
    await choose();
    const trim = document.getElementById('tactileMapTrim');
    trim.click();
    await settled();
    expect([trim.checked, panel().trim]).toEqual([true, true]);
    await undo();
    expect([trim.checked, panel().trim]).toEqual([false, false]);
    expect(said).toEqual(['Undid: trim the empty edges → off']);
  });

  it('puts a typed map size back', async () => {
    mount({ type: 'place', config: { titleParam: 'title_text' } });
    stateManager.clearHistory();
    await settled();
    panel().showSize();
    const width = document.getElementById('tactileMapSizeW');
    const was = width.value;
    type('tactileMapSizeW', '220');
    await settled();
    expect(panel().typedSize.w).toBe(220);
    await undo();
    expect(panel().typedSize).toBeNull();
    expect(width.value).toBe(was);
    await redo();
    expect(width.value).toBe('220');
    expect(said[1]).toMatch(/^Redid: map size → 220 x \d+ mm$/);
  });

  it('takes a typed map size back one field at a time', async () => {
    mount({ type: 'place', config: { titleParam: 'title_text' } });
    stateManager.clearHistory();
    await settled();
    panel().showSize();
    type('tactileMapSizeW', '220');
    type('tactileMapSizeH', '180');
    expect(panel().typedSize).toEqual({ w: 220, h: 180 });
    await undo();
    expect(panel().typedSize.w).toBe(220);
    expect(panel().typedSize.h).not.toBe(180);
    await undo();
    expect(panel().typedSize).toBeNull();
  });

  it('leaves a control changed while a map is made as it was set', async () => {
    let made;
    const work = panel().asOneStep(
      () =>
        new Promise((done) => {
          made = done;
        })
    );
    panel().schedule(0);
    await settled();
    person({ base_thickness_mm: '0.8' });
    type('tactileMapMargin', '20');
    made();
    await work;
    await settled();
    await undo();
    expect(panel().marginMm).toBe(10);
    expect(params().base_thickness_mm).toBe('0.8');
  });

  it('leaves a control changed during Generate as it was set', async () => {
    stateManager.historyEnabled = false;
    panel().schedule(0);
    await settled();
    stateManager.historyEnabled = true;
    person({ base_thickness_mm: '0.8' });
    type('tactileMapMargin', '20');
    await settled();
    await undo();
    expect(panel().marginMm).toBe(10);
    expect(params().base_thickness_mm).toBe('0.8');
  });

  it('holds work to lose once an address is typed or a place chosen, none when only looked at', async () => {
    mount({ type: 'place', config: { titleParam: 'title_text' } });
    stateManager.clearHistory();
    await settled();
    expect(stateManager.hasUnsavedWork()).toBe(false);
    const { input, toInput } = panel().address.refs;
    for (const box of [input, toInput]) {
      box.value = '3600 Ferry Place';
      expect(stateManager.hasUnsavedWork()).toBe(true);
      box.value = ' ';
      expect(stateManager.hasUnsavedWork()).toBe(false);
    }
    const told = vi.fn();
    stateManager.onUnsavedWork = () => told(stateManager.hasUnsavedWork());
    panel().address.placeFromMap('address', {
      name: 'Ferry Place',
      lat: 43.6,
      lon: -123.1,
      words: 'Ferry Place',
    });
    expect(told).toHaveBeenLastCalledWith(true);
    stateManager.onUnsavedWork = null;
  });

  it('ends with the panel: Undo is the plain Customizer again', async () => {
    const mine = panel();
    destroyMapPanel();
    stateManager.clearHistory();
    const was = params().base_thickness_mm;
    person({ base_thickness_mm: '0.8' });
    const noted = vi.spyOn(mine, 'noteStep');
    stateManager.undo();
    expect(params().base_thickness_mm).toBe(was);
    expect(noted).not.toHaveBeenCalled();
  });

  it('puts the symbol set back, its button and its symbols', async () => {
    mount({ type: 'place' });
    stateManager.clearHistory();
    await settled();
    const own = () => document.getElementById('tactileMapSymbolDoor').hidden;
    const radio = (key) =>
      document.getElementById(`tactileMapSymbolSet-${key}`);
    radio('oregon-2012').click();
    await settled();
    radio('file').click();
    await settled();
    expect(own()).toBe(false);
    await undo();
    expect(radio('oregon-2012').checked).toBe(true);
    expect(activeSetKey()).toBe('oregon-2012');
    expect(own()).toBe(true);
    await undo();
    expect(radio('forge-basic').checked).toBe(true);
    expect(activeSetKey()).toBe('forge-basic');
    expect(stateManager.canUndo()).toBe(false);
    setActiveSet('forge-basic');
  });

  it('puts the north cue back with the type of map that sets it', async () => {
    stateManager.setState({
      parameters: { ...params(), north_cue: 'Arrow with N' },
    });
    mount({ config: { titleParam: 'title_text' } });
    await settled();
    stateManager.clearHistory();
    expect(params().north_cue).toBe('None');
    panel().setType('place');
    await settled();
    expect(params().north_cue).toBe('Arrow with N');
    await undo();
    expect([panel().mapType, params().north_cue]).toEqual(['drawing', 'None']);
    await redo();
    expect([panel().mapType, params().north_cue]).toEqual([
      'place',
      'Arrow with N',
    ]);
    // The drawing that set the cue still gives it up after an Undo.
    await undo();
    panel().setType('place');
    await settled();
    expect(params().north_cue).toBe('Arrow with N');
  });

  it('with the editor left open, Apply still makes the map of the drawing that was in it', async () => {
    await choose();
    click('tactileMapEditDrawing');
    await vi.waitFor(() => expect(opens).toHaveLength(1), SETTLE);
    await undo();
    expect(panel().drawing).toBeNull();
    opens[0].onApply({ regions: regionsOf(DRAWING, { 0: 'wall' }), svg: DRAWING });
    await settled();
    expect(classes()).toEqual(['wall']);
    expect(panel().source).toBe('drawing');
    await undo();
    expect(panel().source).toBeNull();
  });

  it('a step from before this panel gives its values alone', async () => {
    await choose();
    person({ base_thickness_mm: '0.8' });
    mount({ config: { titleParam: 'title_text' } });
    await settled();
    const { plan } = panel();
    await undo();
    expect(params().base_thickness_mm).toBe('0.4');
    expect(panel().plan).toBe(plan);
  });
});

describe('a draft kept in the browser', () => {
  // The model's own starting values for what the panel writes; every other
  // value starts as the test's own.
  const MODEL_STARTS = {
    map_file: 'sample_station.svg',
    map_width_mm: 480,
    map_height_mm: 360,
    plate_id: '',
    plate_shows_title: 'yes',
    plate_shows_north: 'yes',
  };
  const kept = () => localStorage.getItem(stateManager.localStorageKey);

  async function openTheSample() {
    const starts = { ...params(), ...MODEL_STARTS };
    stateManager.setState({ defaults: starts, parameters: starts });
    mount();
    await vi.waitFor(() => expect(files.length).toBeGreaterThan(0), SETTLE);
    localStorage.clear();
  }

  afterEach(() => {
    localStorage.clear();
    stateManager.setState({ defaults: null });
  });

  it("keeps none for the sample alone: what the panel writes is no change of the person's", async () => {
    await openTheSample();
    expect(params().map_width_mm).toBe(500);
    stateManager.performLocalStorageSave();
    expect(kept()).toBeNull();
  });

  it("keeps one once a value of the person's own changes", async () => {
    await openTheSample();
    setParameterValue('base_thickness_mm', '0.8');
    stateManager.performLocalStorageSave();
    expect(JSON.parse(kept()).parameters.base_thickness_mm).toBe('0.8');
  });

  it('keeps none for the empty plate and its waiting title', async () => {
    await openTheSample();
    mount({ type: 'place', config: { titleParam: 'title_text' } });
    await vi.waitFor(
      () => expect(params().title_text).toBe('NO MAP YET'),
      SETTLE
    );
    stateManager.performLocalStorageSave();
    expect(kept()).toBeNull();
  });

  it("keeps one for a drawing of the person's own in the control", async () => {
    await openTheSample();
    stateManager.setState({
      parameters: {
        ...params(),
        map_file: { name: 'station.svg', data: svgToDataUrl(DRAWING) },
      },
    });
    stateManager.performLocalStorageSave();
    expect(JSON.parse(kept()).parameters.map_file.name).toBe('station.svg');
  });

  it('keeps none for a map from a drawing with no drawing yet: the north cue it sets is its own', async () => {
    const starts = { ...params(), ...MODEL_STARTS, north_cue: 'Arrow with N' };
    stateManager.setState({ defaults: starts, parameters: starts });
    mount({ type: 'drawing' });
    await vi.waitFor(() => expect(params().north_cue).toBe('None'), SETTLE);
    localStorage.clear();
    stateManager.performLocalStorageSave();
    expect(kept()).toBeNull();
    setParameterValue('north_cue', 'North line');
    stateManager.performLocalStorageSave();
    expect(JSON.parse(kept()).parameters.north_cue).toBe('North line');
    document.getElementById('tactileMapPanel').__forgeMapPanel.setType('place');
  });

  it('counts every value again once the panel has gone', async () => {
    await openTheSample();
    destroyMapPanel();
    stateManager.performLocalStorageSave();
    expect(JSON.parse(kept()).parameters.map_width_mm).toBe(500);
  });
});
