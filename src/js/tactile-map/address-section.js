/**
 * The Tactile Map Designer's address controls: a typed address or place
 * name, a Search press, up to five places to pick from (and, for a route
 * map, where the walk ends); the map's scale; the steps on the way; the
 * landmarks to show; Make the map, which gets the data and drafts in one
 * press; and a door for an OpenStreetMap export kept on the device. The
 * panel lays these parts out in its numbered steps (`parts`). Nothing is
 * sent until a press (Nominatim forbids autocomplete), one search a
 * second, and every sentence goes once through the announcer under the
 * panel's source, in a status box of its own.
 *
 * The network and file work is handed in (the panel loads each module as a
 * lazy chunk on the first press; a test stubs them):
 * - `searchPlaces(query)` resolves `[{ name, lat, lon, kind }]`, or rejects
 *   with a `code`: 'empty', 'rate', 'no-answer';
 * - `pullArea({ box, onWait })` resolves `{ elements, bytes,
 *   host }`, calling `onWait(seconds)` before each back-off and
 *   `onWait(0, nextServer, { from, reason })` when it moves to the next
 *   server at once, or rejects with 'busy' or 'no-answer';
 * - `readOsmFile(file)` resolves `{ elements, center }` or rejects with
 *   'not-osm'.
 *
 * The data kept for the draft: `{ elements, center, radiusM, scale, source,
 * place, landmarks, bytes, host, key }` with `scale` the choice's `{ key,
 * name, ratio, rules }`, `radiusM` how far its ground reaches, `source`
 * 'overpass' or 'file', `host`
 * the name of the source that answered, and `key` what was asked for, so a
 * second press for the same place reuses it.
 *
 * @license GPL-3.0-or-later
 */
import { putControls, takeControls } from '../kept-controls.js';
import { DETAIL_LEVELS, SWITCHES, switchesFor } from './detail-levels.js';
import { BUILT_IN_SETS } from './symbol-library.js';
import {
  SCALES,
  CUSTOM_RANGE,
  scaleChoice as scaleChoiceOf,
  nearestRule,
  groundAcrossM,
  groundBox,
  sentenceFor,
} from './scales.js';
import { TRANSIT_STRINGS } from './transit.js';
import { ORIENTATIONS } from './sheet.js';
import {
  failedSentence,
  partDidNotLoad,
  partNotLoaded,
} from '../part-not-loaded.js';

/** How a server failed, as the middle of the switch sentence. */
const HOST_FAILED = Object.freeze({
  refused: "refused this site's request",
  'no-answer': 'did not answer in time',
  'no-data': 'sent no map data',
});

export const ADDRESS_STRINGS = Object.freeze({
  label: 'Address or place',
  /** A route map's first place. */
  fromLabel: 'From',
  help: 'A street address, an intersection, or the name of a place. Nothing is sent until you press Search.',
  search: 'Search',
  /** A11Y: the status line while a search runs. */
  searching: (q) => `Searching for ${q}...`,
  /** A11Y: nothing found. */
  none: (q) => `No place found for ${q}. Try adding the city or a postal code.`,
  /** A11Y: nothing found, with the review map showing: its place tool named. */
  noneMap: (q, tool) =>
    `No place found for ${q}. Search for a place near it, or press ${tool} and click the map where it is.`,
  /** A11Y: the address search found nothing, but names on the map match. */
  foundOnMap: (q) =>
    `The address search found no place for ${q}; these names on the map match it.`,
  /** A11Y: the results group's name. */
  found: 'Places found',
  /** A11Y: a found place's name when it lacks the house number typed. */
  withoutNumber: (name, n) => `${name} (no number ${n} in the map data)`,
  /** A11Y: a found place in the list: what it is, then its name. */
  kindFirst: (what, name) =>
    `${what.charAt(0).toUpperCase()}${what.slice(1)}: ${name}`,
  /** A11Y: a found place whose words read the same as another's. */
  repeated: (words, n, of) => `${words} (${n} of ${of})`,
  /** A11Y: said after the list when no place found has the number typed. */
  numberMissing: (n) =>
    `No place numbered ${n} is in the map data, so the places found lack it. Search the building's name instead, or pick one and drag the destination onto the right building in the editor.`,
  /** A11Y: the draft's sentence ends so when the destination waits, off. */
  destinationWaits: (n) =>
    `The map data has no number ${n}, so the destination waits, off: press Place the destination in the editor and drag it onto the right building.`,
  /** A11Y: after a pick. */
  picked: (name) => `${name} picked.`,
  /** A11Y: said after the pick while the preview shows the empty plate. */
  waiting: 'The preview shows an empty plate until you make the map.',
  /** A11Y: Edit drawing as a map pressed on the empty plate. */
  waitingDoor:
    'No map yet. Make the map first, or choose a drawing for the map file.',
  /** A11Y: Make the map pressed with no place and no file. */
  needPlace: 'Pick a place first, or use a file instead.',
  /** A11Y: the search did not answer. */
  noAnswer:
    'The address search did not answer. Check your connection and try again, or use a file instead.',
  /** A11Y: a second search within a second. */
  rate: 'One search a second; try again in a moment.',
  /** A11Y: nothing typed. */
  empty: 'Type an address or a place first.',
  toLabel: 'To',
  toHelp:
    'Pick a destination and the draft follows the walk between the two places.',
  /** A11Y: the destinations group's name. */
  toFound: 'Destinations found',
  /** A11Y: after a destination is picked. */
  toPicked: (name) => `${name} picked as where the walk ends.`,
  /** A11Y: the scale choices' group name. */
  scaleLegend: 'Map scale',
  /** A11Y: a scale choice's name, with its ratio. */
  scaleLabel: (name, ratio) => `${name}, 1:${ratio}`,
  /** A11Y: Custom's ratio field. */
  customLabel: 'Custom scale, 1 to',
  /** A11Y: shown and said when a ratio typed is held to its range. */
  customHeld: ({ min, max }, used) =>
    `A custom scale can be from 1 to ${min.toLocaleString('en-US')} to 1 to ${max.toLocaleString('en-US')}. 1 to ${used.toLocaleString('en-US')} is used.`,
  /** A11Y: which way the plate lies; its two answers come from the sheet. */
  orientationLegend: 'Plate orientation',
  orientationHelp:
    'Portrait turns the plate upright: less ground across, more up and down, at the same scale.',
  /** A11Y: the route's steps choice, its group name and its two answers. */
  stepsLegend: 'Steps on the way',
  stepsAllow: 'Allowed, and marked on the map',
  stepsAvoid: 'Avoided where another way exists',
  /** A11Y: a route's mode question and its two answers (row 15). */
  travelLegend: 'On foot, or by bus and train?',
  travelWalk: 'On foot',
  travelTransit: 'By bus and train',
  /** A11Y: the time a trip by bus and train leaves. */
  leaveAt: 'Leave at',
  findJourneys: 'Find journeys',
  /** A11Y: the journeys' group name; the walk's question and its answers. */
  journeysLegend: 'Journeys',
  whichWalkLegend: 'Which walk to map',
  walkTo: 'The walk to the stop',
  walkFrom: 'The walk from the stop',
  /** A11Y: while the planner is asked, and its answers. */
  findingJourneys: (from, to) => `Finding journeys from ${from} to ${to}...`,
  journeysFound: (n) => (n === 1 ? '1 journey found.' : `${n} journeys found.`),
  journeysNone:
    'No journey by bus and train joins these places at that time. Try another time, or go on foot.',
  journeysRate:
    'The journey planner asks for a moment between searches. Try again shortly.',
  journeysNoAnswer:
    'The journey planner did not answer. Check your connection and try again, or go on foot.',
  /** A11Y: after a route's ready sentence, the journey the walk is part of. */
  journeyNote: (words) => ` The journey: ${words}`,
  /** A11Y: step 3's choice of how much the map shows, and its groups. */
  detailLegend: 'How much to show',
  changed: (name) => `${name} (changed)`,
  groupsTitle: 'Change a group',
  groupLabels: {
    sidewalks: 'Sidewalks',
    crossings: 'Crossings',
    entrances: 'Entrances',
    buildings: 'Buildings',
    landmarks: 'Named places and points',
    transit: 'Transit stops',
    furniture: 'Benches, bins and racks',
    curbs: 'Curb ramps and raised curbs',
  },
  groupChoices: {
    way: 'Near the address',
    all: 'All',
    address: "The address's door",
    none: 'None',
    along: 'Along the way',
    named: 'Named ones',
    off: 'Off',
    on: 'On',
  },
  landmarkChoices: {
    none: 'None',
    named: 'Named public places',
    all: 'All points',
  },
  /** A11Y: the live line under the choices, once the data is here. */
  detailCount: (on, symbols) =>
    `${on} ${on === 1 ? 'feature' : 'features'} on, ${symbols} different ${symbols === 1 ? 'symbol' : 'symbols'}.`,
  /** A11Y: the same line past 10 symbols, the warning naming the count. */
  detailCountWarned: (on, warning) =>
    `${on} ${on === 1 ? 'feature' : 'features'} on, ${warning}`,
  /** A11Y: step 3's choice of the shapes the map draws with. */
  symbolSetLegend: 'Symbol set',
  symbolSetOwn: 'Your own set (a file)',
  /** A11Y: a set of your own read from its file, shown under its button. */
  symbolsLoaded: (count, file) =>
    `Loaded ${count} ${count === 1 ? 'symbol' : 'symbols'} from ${file}. ` +
    `${count === 1 ? 'It draws' : 'They draw'} the map until you choose a set above.`,
  /** A11Y: after it, the shapes the file leaves out. */
  symbolStandIns: (names) =>
    names.length
      ? `Your set leaves out ${names.length}, so ${names.length === 1 ? 'its basic shape stands' : 'their basic shapes stand'} in: ${names.join(', ')}.`
      : '',
  symbolSetSentences: {
    'forge-basic':
      'Simple shapes at 10 mm, and the turnstile, escalator and ticket machine at their own sizes.',
    'oregon-2012':
      'Fourteen symbols from a University of Oregon study at 13 mm, with its street, sidewalk and railroad lines.',
    'seatac-station':
      'Stairs and elevators from my SeaTac station key at 17 to 18 mm, with its turnstile, escalator and ticket machine; the other shapes at 16 mm.',
    file: 'A JSON file of symbols of your own; the symbols guide says how to write one.',
  },
  /** A11Y: said once when the set changes. */
  symbolsSet: (name) => `Symbols: ${name}.`,
  /** The one button: gets the data, drafts, opens the editor. */
  make: 'Make the map',
  /** A11Y: the status line while a pull runs. */
  getting: (w, h, place) =>
    `Getting map data for ${w} by ${h} m around ${place}...`,
  /** A11Y: the status line while a pull for two places runs. */
  gettingRoute: (from, to) => `Getting map data around ${from} and ${to}...`,
  /** A11Y: the status line after a pull for two places. */
  gotRoute: (n, from, to) => `${n} map features around ${from} and ${to}.`,
  /** A11Y: no walk joins the two places in the ground pulled; a wider pull follows. */
  lookingWider: (from, to) =>
    `Looking wider for a walk between ${from} and ${to}...`,
  /** A11Y: the status line after a pull. */
  got: (n, gw, gh, w, c, b, p) =>
    `${n} map features in ${gw} by ${gh} m: ${w} walkways, ${c} crossings, ${b} buildings, ${p} other points.`,
  /** A11Y: one server failed and the pull moves to the next, in one breath. */
  hostSwitch: (from, next, reason) =>
    `${from} ${HOST_FAILED[reason] || HOST_FAILED.refused}. Trying ${next}; this can take half a minute.`,
  /** A11Y: every server failed; a back-off runs before the list again. */
  busyWait: (s) => `No map server answered. Trying again in ${s} seconds.`,
  /** A11Y: the last try of the list failed too. */
  busy: 'No map server answered. Try again in a few minutes, or export the area from openstreetmap.org and use the file instead.',
  /** A11Y: the pull did not answer. */
  noData:
    'The map data did not arrive. Check your connection and try again, or use a file instead.',
  attribution: ['Map data from ', 'OpenStreetMap contributors', ', ODbL.'],
  /** The map tiles' service asks for its own credit, with its link. */
  tilesCredit: [' Tiles by ', 'OSM US', '.'],
  loadFile: 'Use a file instead',
  fileHelp:
    'An .osm export from openstreetmap.org, or a .geojson file. The file stays on your device.',
  /** A11Y: after a file loads. */
  fileLoaded: (name, n) =>
    `${name}: ${n} map ${n === 1 ? 'feature' : 'features'} loaded.`,
  /** A11Y: a file that is neither. */
  notOsm: (name) => `${name} is not an OpenStreetMap export or a GeoJSON file.`,
  /** A11Y: after it, with no place picked. */
  fileNoPlace:
    'The map centers on the middle of the file. Pick a place to center it there and mark it with the cone.',
  /** A11Y: a file of the right kind with nothing a map draws. */
  fileEmpty: (name) =>
    `${name} holds no streets, paths or buildings to map. Export an area that has some, or try another file.`,
  /** A11Y: a place picked beyond the file's ground. */
  fileLeft: (name) =>
    `${name} does not reach this place, so the map data comes from OpenStreetMap.`,
  /** A11Y: a file's map with no place picked and no walkway to draw. */
  nothingInFile:
    'No sidewalks or paths in the file where the map falls. Try a scale with more ground, or another file.',
  /** A11Y: the pull's size warning. */
  big: (mb) =>
    `${mb} MB of map data arrived. A scale with less ground makes a lighter map.`,
  /** A11Y: the status line after a route draft. */
  routeReady: (m, from, to, crossings, steps, w, h) =>
    `Route map ready: a ${m} m walk from ${from} to ${to}, ${crossings === 1 ? '1 crossing' : `${crossings} crossings`} and ${steps === 1 ? '1 flight of steps' : `${steps} flights of steps`} on the way. The map is ${w} x ${h} mm, its title and margin included.`,
  /** A11Y: no walk joins the two places. */
  noWalk: (from, to) =>
    `No walking route joins ${from} and ${to} in this map data. Try other places, or use a file of the area instead.`,
  /** The route draft's name in the editor's header. */
  routeName: (from, to) => `Route map from ${from} to ${to}`,
  /** A11Y: the status line after a draft, with warnings. */
  draftReady: (on, total, w) =>
    `Draft map ready: ${on} of ${total} features on; ${w} ${w === 1 ? 'warning' : 'warnings'}. Choose what stays.`,
  /** A11Y: the same, no warnings. */
  draftReadyClean: (on, total) =>
    `Draft map ready: ${on} of ${total} features on; no warnings. Choose what stays.`,
  /** A11Y: nothing near the address. */
  nothingNear: (d) =>
    `No sidewalks within ${d} m of the address. Try a scale with more ground, or another address.`,
  /** A11Y: after the ready sentence when a draft was over the editor's limit. */
  leftOut: (n) =>
    ` ${n} features far from the address were left out: the editor works with 1,000 at a time.`,
  /** A11Y: a scale that draws no sidewalks found no street either. */
  nothingDrawn:
    'No streets in the map data at this scale. Try another scale or another address.',
  /** The draft's name in the editor's header. */
  draftName: (place) => `Draft map of ${place}`,
  steepLabel: 'Mark steep sidewalks',
  steepHelp:
    "Chevrons along sidewalks steeper than the grade below, pointing uphill. A sidewalk's slope comes from the map data where it gives one, otherwise from public terrain tiles at about 3 m per pixel, which can miss a short steep step.",
  gradeLabel: 'Steep grade (%)',
  /** A11Y: the slope words are AccessMap's, adapted. */
  gradeHelp:
    'Sidewalks steeper than this get chevrons, 3 to 12 %. 5 % is a gentle slope; 8 % is near the most a ramp may be; 15 % is a steep hill.',
  /** A11Y: the status line while the tiles load. */
  reading: (n) => `Reading heights along ${n} sidewalks...`,
  /** A11Y: after, with steep segments. */
  steepMarked: (n, g) => `${n} steep segments marked, steeper than ${g} %.`,
  /** A11Y: the same, none. */
  steepNone: (g) => `No sidewalk is steeper than ${g} %.`,
  /** A11Y: on, with no sidewalk on the map (a far scale draws none). */
  steepNothing: 'No sidewalk is on the map, so no slope is measured.',
  /** A11Y: the tiles did not answer. */
  tilesNoAnswer:
    'The height tiles did not answer. Steep sidewalks are not marked this time.',
  /** A11Y: a code file of the app did not load, and what that stopped. */
  partNotLoaded,
  /** A11Y: what a code file that did not load stopped, in partNotLoaded. */
  notDone: Object.freeze({
    map: 'the map was not made',
    search: 'the search did not run',
    file: (name) => `${name} was not read`,
    area: 'the map of the area is not shown',
    count: 'the features were not counted',
    steep: 'steep sidewalks are not marked',
    routes: 'the routes were not found',
    size: "the map's size was not worked out",
    drawing: 'the drawing editor did not open',
    start: 'the drawing was not put on the map',
    crop: 'the drawing was not cropped',
    plates: 'the plates were not downloaded',
  }),
});

export { partDidNotLoad, failedSentence };

export const GRADE = Object.freeze({ min: 3, max: 12, step: 0.5, value: 5 });

export const ATTRIBUTION_URL = 'https://www.openstreetmap.org/copyright';
export const TILES_CREDIT_URL = 'https://tiles.openstreetmap.us';
/** The scale a place map starts at, and Custom's first ratio. */
export const SCALE_START = 'block';
/** The tier a map starts at: the named places (detail-levels.js). */
export const DETAIL_START = 'named';
export const CUSTOM_START = 1500;
/** Row 37's threshold: a pull heavier than this gets the size warning. */
export const BIG_BYTES = 2 * 1024 * 1024;
export const FILE_ACCEPT = '.osm,.geojson,.json,application/json,text/xml';
/**
 * How many times wider than the first a route's later pulls look, when no
 * walk joins the two places in the ground pulled: the ways that join them
 * can run outside the box around them.
 */
export const ROUTE_WIDER = Object.freeze([2, 4]);

/**
 * The words of found places in a list: what each is, then its name, then
 * the number typed when it lacks it. Two that would still read the same
 * are numbered, "1 of 2", so no two radios share a name.
 *
 * @param {Array<{name: string, what?: string, missingNumber?: string}>} places
 * @returns {string[]}
 */
export function placeLabels(places) {
  const S = ADDRESS_STRINGS;
  const words = (places || []).map((p) => {
    const name = p.what ? S.kindFirst(p.what, p.name) : p.name;
    return p.missingNumber ? S.withoutNumber(name, p.missingNumber) : name;
  });
  return words.map((w, i) => {
    const of = words.filter((x) => x === w).length;
    if (of < 2) return w;
    const n = words.slice(0, i + 1).filter((x) => x === w).length;
    return S.repeated(w, n, of);
  });
}

/**
 * The classes the draft builder may start on, in their order; `on` marks
 * the ones a draft starts with (its first ticks) before step 3's tier
 * decides what is on (detail-levels.js); `value` is the class table's key.
 */
export const LANDMARKS = Object.freeze([
  { key: 'entrances', value: 'entrance', label: 'Entrances', on: true },
  { key: 'transit', value: 'transit-stop', label: 'Transit stops', on: true },
  { key: 'crossings', value: 'crossing', label: 'Crossings', on: false },
  { key: 'steps', value: 'stairs', label: 'Steps and stairs', on: false },
  { key: 'shops', value: 'shop', label: 'Shops', on: false },
  { key: 'benches', value: 'bench', label: 'Benches', on: false },
]);

/**
 * The counts row 27 says: walkways (ways with a highway tag), crossings
 * (crossing nodes and crossing footways), buildings, and the other nodes as
 * points (entrances, stops, benches and named places alike: what each one
 * is waits for the draft).
 *
 * @param {object[]} elements
 * @returns {{n: number, walkways: number, crossings: number, buildings: number, points: number}}
 */
export function countFeatures(elements) {
  const out = { n: 0, walkways: 0, crossings: 0, buildings: 0, points: 0 };
  for (const e of elements || []) {
    const t = e?.tags || {};
    out.n += 1;
    if (e.type === 'node') {
      if (t.highway === 'crossing') out.crossings += 1;
      else out.points += 1;
    } else if (t.building) {
      out.buildings += 1;
    } else if (t.highway) {
      if (t.footway === 'crossing' || t.highway === 'crossing') {
        out.crossings += 1;
      } else {
        out.walkways += 1;
      }
    }
  }
  return out;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Build the address controls.
 *
 * @param {object} args
 * @param {(query: string) => Promise<Array<{name: string, lat: number, lon: number, kind: string}>>} args.searchPlaces
 * @param {(where: object) => Promise<{elements: object[], bytes: number, host?: string}>} args.pullArea
 * @param {(file: File) => Promise<{elements: object[], center: {lat: number, lon: number}|null}>} args.readOsmFile
 * @param {(text: string, failed?: boolean, options?: {quiet?: boolean}) => void} args.say - writes the status box; announces once unless quiet
 * @param {(place: object) => boolean} [args.onPlace] - true when the preview
 *   now shows the empty plate, so the pick says so
 * @param {(osm: object) => void} [args.onData]
 * @param {() => void} [args.unsay] - take back a sentence still waiting to be said
 * @param {() => Promise<void>} [args.onDraft] - draft from the data kept and open the editor
 * @param {(on: boolean, gradePct: number) => void} [args.onSteep] - the switch moved
 * @param {() => void} [args.onChange] - a place, a destination or the data changed (the steps recheck their needs)
 * @param {(query: string) => object[]} [args.findOnMap] - named things on
 *   the review map that match words typed, as places
 * @param {(dot: string) => string|null} [args.mapTool] - the review map's
 *   tool that places a dot ('start', 'destination', 'address'), or null
 * @param {(args: {elements: object[], from: object, to: object}) => Promise<boolean>} [args.walkJoins] -
 *   whether a walk joins the two places in the data; without it a route's
 *   data is pulled once
 * @param {() => {lat: number, lon: number}|null} [args.frameMiddle] - the
 *   middle of the place map's frame, which a person may move apart from the
 *   place; the place itself without it
 * @param {number} [args.framePlayMm] - how far a draft may move the frame
 *   from there to stand the address's cone clear of a cut between plates: the
 *   data is pulled that much wider
 * @returns {{ el: HTMLElement, refs: object, parts: object, setMode: (mode: string) => void, getPlace: () => object|null, getDest: () => object|null, getData: () => object|null, avoidSteps: () => boolean, steepWanted: () => {on: boolean, gradePct: number}, destroy: () => void }}
 */
export function createAddressSection({
  searchPlaces,
  pullArea,
  readOsmFile,
  say,
  unsay = () => {},
  onPlace,
  onData,
  onDraft,
  onSteep,
  onDetail = () => {},
  onSymbolSet = () => {},
  onChange = () => {},
  plateSize = () => ({ w: 480, h: 360 }),
  frameMiddle = () => null,
  framePlayMm = 0,
  planJourneys = null,
  walkJoins = null,
  findOnMap = null,
  mapTool = null,
}) {
  const S = ADDRESS_STRINGS;
  // A holder for the parts until the panel's steps take them.
  const section = el('div', 'tactile-map-address');
  section.id = 'tactileMapAddressSection';

  const label = el('label', 'braille-panel-label', S.label);
  label.htmlFor = 'tactileMapAddress';
  section.appendChild(label);

  const help = el('p', 'braille-panel-help', S.help);
  help.id = 'tactileMapAddressHelp';
  section.appendChild(help);

  const row = el('div', 'braille-translate-row tactile-map-address-row');
  const input = document.createElement('input');
  input.type = 'search';
  input.id = 'tactileMapAddress';
  input.className = 'braille-panel-number tactile-map-address-input';
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('aria-describedby', 'tactileMapAddressHelp');
  input.enterKeyHint = 'search';
  const button = el(
    'button',
    'btn btn-primary braille-translate-btn',
    S.search
  );
  button.type = 'button';
  button.id = 'tactileMapSearch';
  row.appendChild(input);
  row.appendChild(button);
  section.appendChild(row);

  // A search's own outcome, under its field where the person looks (the
  // status box stands in a later step). Shown, not live and not in the
  // field's description: the announcer says the sentence once, and the
  // field's help stays short on every later visit.
  const note = el('p', 'braille-panel-help tactile-map-search-note');
  note.id = 'tactileMapAddressNote';
  note.hidden = true;
  section.appendChild(note);

  const results = el('fieldset', 'braille-panel-choice tactile-map-results');
  results.id = 'tactileMapResults';
  results.hidden = true;
  results.appendChild(el('legend', '', S.found));
  section.appendChild(results);

  const toLabel = el('label', 'braille-panel-label', S.toLabel);
  toLabel.htmlFor = 'tactileMapTo';
  toLabel.id = 'tactileMapToLabel';
  section.appendChild(toLabel);
  const toHelp = el('p', 'braille-panel-help', S.toHelp);
  toHelp.id = 'tactileMapToHelp';
  section.appendChild(toHelp);
  const toRow = el('div', 'braille-translate-row tactile-map-address-row');
  toRow.id = 'tactileMapToRow';
  const toInput = document.createElement('input');
  toInput.type = 'search';
  toInput.id = 'tactileMapTo';
  toInput.className = 'braille-panel-number tactile-map-address-input';
  toInput.setAttribute('autocomplete', 'off');
  toInput.setAttribute('aria-describedby', 'tactileMapToHelp');
  toInput.enterKeyHint = 'search';
  const toButton = el(
    'button',
    'btn btn-secondary braille-translate-btn',
    S.search
  );
  toButton.type = 'button';
  toButton.id = 'tactileMapToSearch';
  toRow.appendChild(toInput);
  toRow.appendChild(toButton);
  section.appendChild(toRow);
  const toNote = el('p', 'braille-panel-help tactile-map-search-note');
  toNote.id = 'tactileMapToNote';
  toNote.hidden = true;
  section.appendChild(toNote);
  const toResults = el('fieldset', 'braille-panel-choice tactile-map-results');
  toResults.id = 'tactileMapToResults';
  toResults.hidden = true;
  toResults.appendChild(el('legend', '', S.toFound));
  section.appendChild(toResults);

  // The scale: named for the ground it fits, each saying what it fits on
  // the plate and what draws; Custom takes a ratio.
  const scaleChoice = el('fieldset', 'braille-panel-choice tactile-map-scale');
  scaleChoice.id = 'tactileMapScale';
  scaleChoice.appendChild(el('legend', '', S.scaleLegend));
  const placeScales = SCALES.filter((c) => c.key !== 'route');
  const scaleSentences = new Map();
  const scaleRadios = placeScales.map((choice) => {
    const line = el('div', 'braille-panel-toggle-row tactile-map-scale-row');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'tactileMapScale';
    radio.id = `tactileMapScale-${choice.key}`;
    radio.value = choice.key;
    radio.checked = choice.key === SCALE_START;
    const words = el(
      'label',
      '',
      choice.ratio ? S.scaleLabel(choice.name, choice.ratio) : choice.name
    );
    words.htmlFor = radio.id;
    const sentence = el('p', 'braille-panel-help tactile-map-scale-sentence');
    sentence.id = `${radio.id}-sentence`;
    radio.setAttribute('aria-describedby', sentence.id);
    scaleSentences.set(choice.key, sentence);
    line.appendChild(radio);
    line.appendChild(words);
    scaleChoice.appendChild(line);
    scaleChoice.appendChild(sentence);
    return radio;
  });
  const customRow = el(
    'div',
    'braille-panel-field-row tactile-map-scale-custom'
  );
  const customLabel = el('label', '', S.customLabel);
  customLabel.htmlFor = 'tactileMapScaleCustom';
  const custom = document.createElement('input');
  custom.type = 'number';
  custom.id = 'tactileMapScaleCustom';
  custom.className = 'braille-panel-number';
  custom.min = String(CUSTOM_RANGE.min);
  custom.max = String(CUSTOM_RANGE.max);
  custom.step = '50';
  custom.value = String(CUSTOM_START);
  custom.inputMode = 'numeric';
  custom.setAttribute('aria-describedby', 'tactileMapScale-custom-sentence');
  customRow.appendChild(customLabel);
  customRow.appendChild(custom);
  customRow.hidden = true;
  scaleChoice.appendChild(customRow);
  section.appendChild(scaleChoice);

  // Which way the plate lies: landscape as the model starts, or portrait,
  // which swaps the draft's width and height at the same scale.
  const orientationChoice = el(
    'fieldset',
    'braille-panel-choice tactile-map-orientation'
  );
  orientationChoice.id = 'tactileMapOrientation';
  orientationChoice.appendChild(el('legend', '', S.orientationLegend));
  const orientationHelp = el('p', 'braille-panel-help', S.orientationHelp);
  orientationHelp.id = 'tactileMapOrientationHelp';
  const orientationRadios = ORIENTATIONS.map((choice, i) => {
    const line = el('div', 'braille-panel-toggle-row');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'tactileMapOrientation';
    radio.id = `tactileMapOrientation-${choice.key}`;
    radio.value = choice.key;
    radio.checked = i === 0;
    radio.setAttribute('aria-describedby', orientationHelp.id);
    const words = el('label', '', choice.name);
    words.htmlFor = radio.id;
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      refreshScale();
      onChange();
    });
    line.appendChild(radio);
    line.appendChild(words);
    orientationChoice.appendChild(line);
    return radio;
  });
  orientationChoice.appendChild(orientationHelp);
  section.appendChild(orientationChoice);

  // A route: on foot, or by bus and train, a journey the planner finds on
  // a press; a trip's map is one of its walks, to the first stop or from
  // the last.
  const choiceRow = (name, id, value, text, on) => {
    const line = el('div', 'braille-panel-toggle-row');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = name;
    radio.id = id;
    radio.value = value;
    radio.checked = on;
    const words = el('label', '', text);
    words.htmlFor = id;
    line.appendChild(radio);
    line.appendChild(words);
    return { line, radio };
  };
  const travelChoice = el(
    'fieldset',
    'braille-panel-choice tactile-map-travel'
  );
  travelChoice.id = 'tactileMapTravel';
  travelChoice.appendChild(el('legend', '', S.travelLegend));
  const travelRadios = [
    ['walk', S.travelWalk, true],
    ['transit', S.travelTransit, false],
  ].map(([value, text, on]) => {
    const { line, radio } = choiceRow(
      'tactileMapTravel',
      `tactileMapTravel-${value}`,
      value,
      text,
      on
    );
    travelChoice.appendChild(line);
    return radio;
  });
  section.appendChild(travelChoice);

  const transitBox = el('div', 'tactile-map-transit');
  transitBox.id = 'tactileMapTransit';
  transitBox.hidden = true;
  const leaveRow = el('div', 'braille-panel-field-row');
  const leaveLabel = el('label', '', S.leaveAt);
  leaveLabel.htmlFor = 'tactileMapLeaveAt';
  const leaveAt = document.createElement('input');
  leaveAt.type = 'datetime-local';
  leaveAt.id = 'tactileMapLeaveAt';
  leaveAt.className = 'braille-panel-number tactile-map-leave-at';
  {
    const d = new Date();
    d.setSeconds(0, 0);
    leaveAt.value = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
  }
  leaveRow.appendChild(leaveLabel);
  leaveRow.appendChild(leaveAt);
  transitBox.appendChild(leaveRow);
  const findRow = el('div', 'braille-translate-row');
  const find = el(
    'button',
    'btn btn-secondary braille-translate-btn',
    S.findJourneys
  );
  find.type = 'button';
  find.id = 'tactileMapFindJourneys';
  findRow.appendChild(find);
  transitBox.appendChild(findRow);
  // Shown, not live: the same sentence goes once through the announcer.
  const journeyStatus = el('p', 'braille-panel-help');
  journeyStatus.id = 'tactileMapJourneyStatus';
  transitBox.appendChild(journeyStatus);
  const journeysBox = el(
    'fieldset',
    'braille-panel-choice tactile-map-journeys'
  );
  journeysBox.id = 'tactileMapJourneys';
  journeysBox.hidden = true;
  transitBox.appendChild(journeysBox);
  const whichWalk = el(
    'fieldset',
    'braille-panel-choice tactile-map-which-walk'
  );
  whichWalk.id = 'tactileMapWhichWalk';
  whichWalk.hidden = true;
  whichWalk.appendChild(el('legend', '', S.whichWalkLegend));
  const walkRadios = [
    ['to', S.walkTo, true],
    ['from', S.walkFrom, false],
  ].map(([value, text, on]) => {
    const { line, radio } = choiceRow(
      'tactileMapWhichWalk',
      `tactileMapWhichWalk-${value}`,
      value,
      text,
      on
    );
    whichWalk.appendChild(line);
    return radio;
  });
  transitBox.appendChild(whichWalk);
  const transitCredit = el('p', 'braille-panel-help tactile-map-attribution');
  transitCredit.id = 'tactileMapTransitCredit';
  transitBox.appendChild(transitCredit);
  section.appendChild(transitBox);

  // A route on foot: may it take steps? Allowed and marked is the default.
  const stepsChoice = el(
    'fieldset',
    'braille-panel-choice tactile-map-steps-choice'
  );
  stepsChoice.id = 'tactileMapStepsChoice';
  stepsChoice.appendChild(el('legend', '', S.stepsLegend));
  const stepsRadios = [
    ['allow', S.stepsAllow, true],
    ['avoid', S.stepsAvoid, false],
  ].map(([value, text, on]) => {
    const line = el('div', 'braille-panel-toggle-row');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'tactileMapSteps';
    radio.id = `tactileMapSteps-${value}`;
    radio.value = value;
    radio.checked = on;
    const words = el('label', '', text);
    words.htmlFor = radio.id;
    // Another answer is another set of walks: they are looked for again.
    radio.addEventListener('change', () => onChange());
    line.appendChild(radio);
    line.appendChild(words);
    stepsChoice.appendChild(line);
    return radio;
  });
  section.appendChild(stepsChoice);

  // What to show: a whole tier at a time (detail-levels.js), and under it
  // one choice per group of features. The draft gets every feature; the
  // tier and the groups decide what is on.
  const detailChoice = el(
    'fieldset',
    'braille-panel-choice tactile-map-detail'
  );
  detailChoice.id = 'tactileMapDetail';
  let detailRadios = [];
  const groups = el('details', 'forge-disclosure tactile-map-groups');
  groups.id = 'tactileMapGroups';
  const groupsSummary = el('summary');
  groupsSummary.appendChild(
    el('span', 'forge-disclosure-title', S.groupsTitle)
  );
  groups.appendChild(groupsSummary);
  const groupSelects = {};
  const groupRows = {};
  for (const [key, choices] of Object.entries(SWITCHES)) {
    const row = el('div', 'braille-panel-field-row tactile-map-group-row');
    const select = document.createElement('select');
    select.id = `tactileMapGroup-${key}`;
    select.className = 'braille-panel-select';
    for (const value of choices) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent =
        key === 'landmarks' ? S.landmarkChoices[value] : S.groupChoices[value];
      select.appendChild(option);
    }
    const words = el('label', '', S.groupLabels[key]);
    words.htmlFor = select.id;
    row.appendChild(words);
    row.appendChild(select);
    groups.appendChild(row);
    groupSelects[key] = select;
    groupRows[key] = row;
  }
  const detailCount = el('p', 'braille-panel-help tactile-map-detail-count');
  detailCount.id = 'tactileMapDetailCount';
  detailCount.hidden = true;
  section.appendChild(detailChoice);
  section.appendChild(groups);
  section.appendChild(detailCount);

  // The shapes the map draws with: one set for the whole map, a built-in
  // set or a file of your own; the file door stands under its choice.
  const symbolSet = el(
    'fieldset',
    'braille-panel-choice tactile-map-symbol-set'
  );
  symbolSet.id = 'tactileMapSymbolSet';
  symbolSet.appendChild(el('legend', '', S.symbolSetLegend));
  const symbolDoor = el('div', 'tactile-map-symbol-door');
  symbolDoor.id = 'tactileMapSymbolDoor';
  symbolDoor.hidden = true;
  const setChoices = [
    ...BUILT_IN_SETS.map((s) => ({ key: s.key, name: s.name })),
    { key: 'file', name: S.symbolSetOwn },
  ];
  const symbolRadios = setChoices.map((choice, i) => {
    const line = el(
      'div',
      'braille-panel-toggle-row tactile-map-symbol-set-row'
    );
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'tactileMapSymbolSet';
    radio.id = `tactileMapSymbolSet-${choice.key}`;
    radio.value = choice.key;
    radio.checked = i === 0;
    const words = el('label', '', choice.name);
    words.htmlFor = radio.id;
    const sentence = el(
      'p',
      'braille-panel-help tactile-map-symbol-set-sentence',
      S.symbolSetSentences[choice.key] || ''
    );
    sentence.id = `${radio.id}-sentence`;
    radio.setAttribute('aria-describedby', sentence.id);
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      symbolDoor.hidden = choice.key !== 'file';
      refreshScale();
      onSymbolSet(choice.key);
    });
    line.appendChild(radio);
    line.appendChild(words);
    symbolSet.appendChild(line);
    symbolSet.appendChild(sentence);
    if (choice.key === 'file') symbolSet.appendChild(symbolDoor);
    return radio;
  });
  section.appendChild(symbolSet);

  const steepRow = el('div', 'braille-panel-toggle-row tactile-map-steep-row');
  const steep = document.createElement('input');
  steep.type = 'checkbox';
  steep.id = 'tactileMapSteep';
  steep.setAttribute('aria-describedby', 'tactileMapSteepHelp');
  const steepLabel = el('label', '', S.steepLabel);
  steepLabel.htmlFor = steep.id;
  steepRow.appendChild(steep);
  steepRow.appendChild(steepLabel);
  section.appendChild(steepRow);
  const steepHelp = el('p', 'braille-panel-help', S.steepHelp);
  steepHelp.id = 'tactileMapSteepHelp';
  section.appendChild(steepHelp);

  const gradeRow = el('div', 'braille-panel-field-row tactile-map-grade-row');
  const gradeLabel = el('label', '', S.gradeLabel);
  gradeLabel.htmlFor = 'tactileMapGrade';
  const grade = document.createElement('input');
  grade.type = 'number';
  grade.id = 'tactileMapGrade';
  grade.className = 'braille-panel-number';
  grade.min = String(GRADE.min);
  grade.max = String(GRADE.max);
  grade.step = String(GRADE.step);
  grade.value = String(GRADE.value);
  grade.inputMode = 'decimal';
  grade.setAttribute('aria-describedby', 'tactileMapGradeHelp');
  gradeRow.appendChild(gradeLabel);
  gradeRow.appendChild(grade);
  section.appendChild(gradeRow);
  const gradeHelp = el('p', 'braille-panel-help', S.gradeHelp);
  gradeHelp.id = 'tactileMapGradeHelp';
  section.appendChild(gradeHelp);

  const makeRow = el('div', 'braille-translate-row tactile-map-make-row');
  makeRow.id = 'tactileMapMakeRow';
  const make = el('button', 'btn btn-primary braille-translate-btn', S.make);
  make.type = 'button';
  make.id = 'tactileMapMake';
  makeRow.appendChild(make);
  section.appendChild(makeRow);

  // A box directly under the button, where a person looks after a press.
  // Shown, not a live region: the panel says each sentence once through the
  // announcer, as it does for the plates line.
  const status = el('p', 'braille-panel-help tactile-map-status-box');
  status.id = 'tactileMapAddressStatus';
  section.appendChild(status);

  const fileRow = el('div', 'braille-translate-row tactile-map-file-row');
  const loadFile = el(
    'button',
    'btn btn-secondary braille-translate-btn',
    S.loadFile
  );
  loadFile.type = 'button';
  loadFile.id = 'tactileMapLoadFile';
  loadFile.setAttribute('aria-describedby', 'tactileMapFileHelp');
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = FILE_ACCEPT;
  fileInput.id = 'tactileMapOsmFile';
  fileInput.hidden = true;
  fileInput.tabIndex = -1;
  fileInput.setAttribute('aria-hidden', 'true');
  fileRow.appendChild(loadFile);
  fileRow.appendChild(fileInput);
  section.appendChild(fileRow);
  const fileHelp = el('p', 'braille-panel-help', S.fileHelp);
  fileHelp.id = 'tactileMapFileHelp';
  section.appendChild(fileHelp);
  // The first step's own line for the file: the status box stands in a later
  // step. Shown, not live, as the search's line is.
  const fileNote = el('p', 'braille-panel-help tactile-map-search-note');
  fileNote.id = 'tactileMapFileNote';
  fileNote.hidden = true;

  const attribution = el(
    'p',
    'braille-panel-help tactile-map-attribution',
    S.attribution[0]
  );
  attribution.id = 'tactileMapAttribution';
  const outLink = (text, href) => {
    const a = el('a', '', text);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.appendChild(el('span', 'sr-only', ' (opens in new tab)'));
    return a;
  };
  attribution.appendChild(outLink(S.attribution[1], ATTRIBUTION_URL));
  attribution.appendChild(document.createTextNode(S.attribution[2]));
  attribution.appendChild(document.createTextNode(S.tilesCredit[0]));
  attribution.appendChild(outLink(S.tilesCredit[1], TILES_CREDIT_URL));
  attribution.appendChild(document.createTextNode(S.tilesCredit[2]));
  section.appendChild(attribution);
  transitCredit.appendChild(
    document.createTextNode(TRANSIT_STRINGS.attribution[0])
  );
  transitCredit.appendChild(
    outLink(TRANSIT_STRINGS.attribution[1], TRANSIT_STRINGS.sourcesUrl)
  );
  transitCredit.appendChild(
    document.createTextNode(TRANSIT_STRINGS.attribution[2])
  );

  /** The groups the panel's steps lay out. */
  const parts = {
    where: [label, help, row, note, results],
    to: [toLabel, toHelp, toRow, toNote, toResults],
    // Width and height say which way the plate lies (the size step).
    scale: [scaleChoice],
    travel: [travelChoice, transitBox],
    steps: [stepsChoice],
    landmarks: [
      detailChoice,
      groups,
      detailCount,
      symbolSet,
      steepRow,
      steepHelp,
      gradeRow,
      gradeHelp,
    ],
    make: [makeRow, status, fileRow, fileHelp, attribution],
    // A map from a drawing has no step 3 of its own: the set choice alone.
    symbolSet: [symbolSet],
  };

  /** The parts a person chooses in, the lists a search found left out. */
  const choiceParts = () =>
    Object.values(parts)
      .flat()
      .filter((part) => part !== results && part !== toResults);

  let mode = 'place';
  let place = null;
  let dest = null;
  let osm = null;
  let running = false;
  let making = false;

  /** A place's own name: the first part of the geocoder's long one. */
  const short = (p) => (p?.name || '').split(',')[0].trim();

  function clearList(list) {
    list.hidden = true;
    for (const node of [...list.children]) {
      if (node.tagName !== 'LEGEND') node.remove();
    }
  }

  /** @returns {boolean} whether the preview now shows the empty plate */
  function setPlace(p) {
    place = p;
    const waiting = place ? Boolean(onPlace?.(place)) : false;
    if (osm?.source === 'file') centerFile();
    else onChange();
    return waiting;
  }

  /**
   * The file read centers on the place picked, or on its own middle with
   * none. A place beyond its ground lets the file go.
   */
  function centerFile() {
    const { box, middle, fileName } = osm;
    const reaches =
      !place ||
      (place.lat >= box.south &&
        place.lat <= box.north &&
        place.lon >= box.west &&
        place.lon <= box.east);
    if (reaches) {
      const center = place ? { lat: place.lat, lon: place.lon } : middle;
      keep({ ...osm, center, place });
      tellFile(fileSentence());
    } else {
      keep(null);
      tellFile(S.fileLeft(fileName));
    }
  }

  /** The line under the file button in the first step; empty hides it. */
  function tellFile(text) {
    fileNote.textContent = text || '';
    fileNote.hidden = !text;
    if (text) fileNote.scrollIntoView?.({ block: 'nearest' });
  }

  /** What the file read holds, and where the map centers with no place. */
  function fileSentence() {
    const loaded = S.fileLoaded(osm.fileName, osm.elements.length);
    return place ? loaded : `${loaded} ${S.fileNoPlace}`;
  }

  /**
   * The destination: with one, the map covers the walk between the two
   * places; data pulled for another destination is let go, a file kept.
   */
  function setDest(p) {
    dest = p;
    if (osm?.source === 'file') {
      keep({ ...osm, to: dest });
    } else if (osm) {
      osm = null;
      onData?.(null);
    }
    onChange();
  }

  function showList(list, places, { name, prefix, onPick }) {
    clearList(list);
    const labels = placeLabels(places);
    places.forEach((p, i) => {
      const line = el('div', 'braille-panel-toggle-row');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = name;
      radio.id = `${prefix}${i + 1}`;
      radio.value = String(i);
      radio.addEventListener('change', () => {
        if (radio.checked) onPick(p);
      });
      const text = el('label', '', labels[i]);
      text.htmlFor = radio.id;
      line.appendChild(radio);
      line.appendChild(text);
      list.appendChild(line);
    });
    list.hidden = places.length === 0;
    status.textContent = '';
    list.querySelector('input[type="radio"]')?.focus();
  }

  const FROM = {
    field: input,
    press: button,
    list: results,
    note,
    name: 'tactileMapPlace',
    prefix: 'tactileMapPlace',
    onPick: (p) => {
      const hadFile = osm?.source === 'file';
      const waiting = setPlace(p);
      const sentences = [S.picked(p.name)];
      if (waiting) sentences.push(S.waiting);
      if (hadFile && !osm) sentences.push(fileNote.textContent);
      say(sentences.join(' '));
    },
    onNone: () => setPlace(null),
  };
  const TO = {
    field: toInput,
    press: toButton,
    list: toResults,
    note: toNote,
    name: 'tactileMapToPlace',
    prefix: 'tactileMapToPlace',
    onPick: (p) => {
      setDest(p);
      say(S.toPicked(short(p)));
    },
    onNone: () => setDest(null),
  };

  /**
   * After a search that found nothing: a "Searching..." still waiting taken
   * back, so it is not said after the outcome, and the field ready to type
   * in again.
   */
  function backToField(which) {
    unsay();
    which.press.disabled = false;
    if (document.activeElement === document.body) which.field.focus();
  }

  /** A search's outcome under its own field; empty hides the line. */
  function tell(which, text) {
    which.note.textContent = text || '';
    which.note.hidden = !text;
    // On a short screen the line can fall below the Customizer's edge.
    if (text) which.note.scrollIntoView?.({ block: 'nearest' });
  }

  async function search(which = FROM) {
    if (running) return;
    const q = which.field.value.trim();
    if (!q) {
      tell(which, S.empty);
      say(S.empty, true);
      which.field.focus();
      return;
    }
    running = true;
    // A focused button switched off drops the focus onto the page; the
    // field is where a search that finds nothing is typed again.
    if (document.activeElement === which.press) which.field.focus();
    which.press.disabled = true;
    tell(which, S.searching(q));
    say(S.searching(q));
    try {
      // The destination's search prefers places near the start.
      const places =
        which === TO && place
          ? await searchPlaces(q, { near: { lat: place.lat, lon: place.lon } })
          : await searchPlaces(q);
      const onMap = !places || places.length === 0 ? findOnMap?.(q) || [] : [];
      if (onMap.length) {
        showList(which.list, onMap, which);
        tell(which, S.foundOnMap(q));
        say(S.foundOnMap(q));
      } else if (!places || places.length === 0) {
        clearList(which.list);
        which.onNone();
        const tool = mapTool?.(
          which === TO ? 'destination' : mode === 'route' ? 'start' : 'address'
        );
        const sentence = tool ? S.noneMap(q, tool) : S.none(q);
        tell(which, sentence);
        backToField(which);
        say(sentence, true);
      } else {
        tell(which, '');
        showList(which.list, places, which);
        if (places.every((p) => p.missingNumber)) {
          // No place has the number typed: what to do instead, said after
          // the first place focus reaches (it replaces the waiting
          // "Searching...") and shown under the places, since the status
          // box stands in a later step.
          const sentence = S.numberMissing(places[0].missingNumber);
          const numberNote = el('p', 'braille-panel-help', sentence);
          numberNote.id = `${which.prefix}NumberNote`;
          which.list.appendChild(numberNote);
          say(sentence);
        } else {
          // The places are said as focus reaches them; a "Searching..." still
          // waiting would be said after them.
          unsay();
        }
      }
    } catch (error) {
      clearList(which.list);
      const failed = partDidNotLoad(error)
        ? S.partNotLoaded(S.notDone.search)
        : error?.code === 'rate'
          ? S.rate
          : error?.code === 'empty'
            ? S.empty
            : S.noAnswer;
      tell(which, failed);
      backToField(which);
      say(failed, true);
    } finally {
      running = false;
      which.press.disabled = false;
    }
  }

  /** The box around both places, with room for the walk between them. */
  function boxAround(a, b, wider = 1) {
    const lat = (a.lat + b.lat) / 2;
    const apartM = Math.hypot(
      (a.lat - b.lat) * 110540,
      (a.lon - b.lon) * 111320 * Math.cos((lat * Math.PI) / 180)
    );
    const marginM = Math.max(150, apartM / 4) * wider;
    const dLat = marginM / 110540;
    const dLon = marginM / (111320 * Math.cos((lat * Math.PI) / 180));
    return {
      south: Math.min(a.lat, b.lat) - dLat,
      west: Math.min(a.lon, b.lon) - dLon,
      north: Math.max(a.lat, b.lat) + dLat,
      east: Math.max(a.lon, b.lon) + dLon,
    };
  }

  /** Custom's ratio, kept inside its range. */
  function customRatio() {
    const n = parseFloat(custom.value);
    if (!Number.isFinite(n)) return CUSTOM_START;
    return Math.min(CUSTOM_RANGE.max, Math.max(CUSTOM_RANGE.min, n));
  }

  /** The scale chosen: its key, name, ratio and drawing rules. */
  function currentScale() {
    const key = scaleRadios.find((r) => r.checked)?.value || SCALE_START;
    const choice = scaleChoiceOf(key);
    const ratio = choice.ratio || customRatio();
    return {
      key,
      name: choice.name,
      ratio,
      rules: choice.rules || nearestRule(ratio),
    };
  }

  /** The ground the chosen scale covers on the plate, in whole meters. */
  function ground() {
    const { ratio } = currentScale();
    const plate = plateSize();
    return {
      w: Math.round(groundAcrossM(ratio, plate.w)),
      h: Math.round(groundAcrossM(ratio, plate.h)),
    };
  }

  /** Why the custom ratio is not the one typed, until another is typed. */
  let customNote = '';

  /** Each choice's sentence for the plate as it is now; Custom's ratio. */
  function refreshScale() {
    const plate = plateSize();
    const chosen = symbolRadios.find((r) => r.checked)?.value;
    const symbolMm = BUILT_IN_SETS.find((s) => s.key === chosen)?.symbolSizeMm;
    for (const radio of scaleRadios) {
      const choice = scaleChoiceOf(radio.value);
      scaleSentences.get(choice.key).textContent = sentenceFor(
        choice,
        plate,
        choice.ratio || customRatio(),
        symbolMm
      );
    }
    if (customNote) {
      const sentence = scaleSentences.get('custom');
      sentence.textContent = `${customNote} ${sentence.textContent}`;
    }
    customRow.hidden = currentScale().key !== 'custom';
    // A new scale, side or plate is new ground: the count of the data kept
    // was of the old one, so it goes until the next draft counts again.
    if (!dataFits()) setCount('');
  }

  /**
   * Whether the data kept is the ground the choices ask for now; a file is
   * its own ground. Make the map pulls again when it is not.
   */
  function dataFits() {
    return !osm || osm.source === 'file' || osm.key === pullKey();
  }

  function setCount(text) {
    detailCount.textContent = text || '';
    detailCount.hidden = !text;
  }

  const ticked = () =>
    LANDMARKS.filter((item) => item.on).map((item) => item.value);

  // The tier chosen and its groups; a group changed by hand marks the tier.
  const levelsFor = () =>
    DETAIL_LEVELS[mode === 'route' ? 'route' : 'place'] || [];
  const detailKey = () =>
    detailRadios.find((r) => r.checked)?.value || DETAIL_START;
  const switchesNow = () =>
    Object.fromEntries(
      Object.entries(groupSelects).map(([key, select]) => [key, select.value])
    );
  const detailChanged = () => {
    const base = switchesFor(mode === 'route' ? 'route' : 'place', detailKey());
    if (base.everything) return false;
    return Object.entries(switchesNow()).some(([k, v]) => base[k] !== v);
  };
  const getDetail = () => {
    const base = switchesFor(mode === 'route' ? 'route' : 'place', detailKey());
    return {
      type: mode === 'route' ? 'route' : 'place',
      level: detailKey(),
      changed: detailChanged(),
      switches: base.everything && !detailChanged() ? base : switchesNow(),
    };
  };
  const markChanged = () => {
    for (const radio of detailRadios) {
      const level = levelsFor().find((l) => l.key === radio.value);
      const words = detailChoice.querySelector(`label[for="${radio.id}"]`);
      if (level && words) {
        words.textContent =
          radio.checked && detailChanged() ? S.changed(level.name) : level.name;
      }
    }
  };
  const setGroups = (key) => {
    const base = switchesFor(mode === 'route' ? 'route' : 'place', key);
    for (const [k, select] of Object.entries(groupSelects)) {
      const choices = SWITCHES[k];
      select.value = base.everything
        ? choices[choices.length - 1]
        : (base[k] ?? choices[0]);
    }
    markChanged();
  };
  const buildDetail = () => {
    const keep = detailRadios.find((r) => r.checked)?.value || DETAIL_START;
    detailChoice.replaceChildren(el('legend', '', S.detailLegend));
    detailRadios = levelsFor().map((level) => {
      const line = el('div', 'braille-panel-toggle-row tactile-map-detail-row');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'tactileMapDetail';
      radio.id = `tactileMapDetail-${level.key}`;
      radio.value = level.key;
      radio.checked = level.key === keep;
      const words = el('label', '', level.name);
      words.htmlFor = radio.id;
      const sentence = el(
        'p',
        'braille-panel-help tactile-map-detail-sentence',
        level.sentence
      );
      sentence.id = `${radio.id}-sentence`;
      radio.setAttribute('aria-describedby', sentence.id);
      radio.addEventListener('change', () => {
        if (!radio.checked) return;
        setGroups(level.key);
        onDetail(getDetail());
      });
      line.appendChild(radio);
      line.appendChild(words);
      detailChoice.appendChild(line);
      detailChoice.appendChild(sentence);
      return radio;
    });
    // A route decides its own sidewalks, crossings and doors.
    for (const key of ['sidewalks', 'crossings', 'entrances']) {
      groupRows[key].hidden = mode === 'route';
    }
    setGroups(detailKey());
  };
  for (const select of Object.values(groupSelects)) {
    select.addEventListener('change', () => {
      markChanged();
      onDetail(getDetail());
    });
  }
  buildDetail();
  const isRoute = () => mode === 'route' && Boolean(dest);

  let journeys = [];
  let journey = null;
  const byTransit = () => travelRadios[1].checked;

  /** How the route goes: on foot, or the journey picked and which walk. */
  function getTravel() {
    if (!byTransit()) return { mode: 'walk' };
    return {
      mode: 'transit',
      journey,
      walk: walkRadios[1].checked ? 'from' : 'to',
    };
  }

  /**
   * The walk a route map draws: between the two places on foot; by bus and
   * train, from the first place to the first stop, or from the last stop to
   * the second place, the stop named with its line.
   */
  function walkEnds() {
    const travel = getTravel();
    if (travel.mode !== 'transit' || !travel.journey) {
      return { from: place, to: dest, stopName: null };
    }
    const rides = travel.journey.legs.filter((l) => l.mode !== 'WALK');
    const ride = travel.walk === 'from' ? rides[rides.length - 1] : rides[0];
    const stop = travel.walk === 'from' ? ride.to : ride.from;
    const at = { name: stop.name, lat: stop.lat, lon: stop.lon };
    const stopName = `${stop.name}, ${ride.routeShortName || ride.mode}`;
    return travel.walk === 'from'
      ? { from: at, to: dest, stopName }
      : { from: place, to: at, stopName };
  }

  /** What a pull asks for: the same key, the same data. */
  function pullKey() {
    if (!place) return null;
    const plate = plateSize();
    if (isRoute()) {
      const ends = walkEnds();
      return `route:${ends.from.lat},${ends.from.lon}:${ends.to.lat},${ends.to.lon}`;
    }
    const middle = frameMiddle() || place;
    return `place:${place.lat},${place.lon}:${middle.lat},${middle.lon}:${currentScale().ratio}:${plate.w}x${plate.h}`;
  }

  function leaveTime() {
    const t = new Date(leaveAt.value);
    return Number.isFinite(t.getTime()) ? t : new Date();
  }

  function showJourneys() {
    journeysBox.replaceChildren(el('legend', '', S.journeysLegend));
    journeys.forEach((j, i) => {
      const { line, radio } = choiceRow(
        'tactileMapJourney',
        `tactileMapJourney-${i + 1}`,
        String(i),
        j.words,
        false
      );
      radio.addEventListener('change', () => {
        journey = journeys[i];
        whichWalk.hidden = false;
        onChange();
      });
      journeysBox.appendChild(line);
    });
    journeysBox.hidden = journeys.length === 0;
    whichWalk.hidden = true;
    journey = null;
  }

  /** Find journeys by bus and train between the two places: one request a press. */
  async function findJourneys() {
    if (!place || !dest || !planJourneys) {
      say(S.needBoth, true);
      return;
    }
    find.disabled = true;
    const asking = S.findingJourneys(short(place), short(dest));
    say(asking);
    journeyStatus.textContent = asking;
    try {
      journeys = await planJourneys({
        from: place,
        to: dest,
        when: leaveTime(),
        mode: 'transit',
      });
      showJourneys();
      const found = S.journeysFound(journeys.length);
      say(found);
      journeyStatus.textContent = found;
    } catch (error) {
      journeys = [];
      showJourneys();
      const failed =
        error?.code === 'rate'
          ? S.journeysRate
          : error?.code === 'none-found'
            ? S.journeysNone
            : S.journeysNoAnswer;
      say(failed, true);
      journeyStatus.textContent = failed;
    } finally {
      find.disabled = false;
      onChange();
    }
  }

  function keep(data) {
    osm = data;
    onData?.(osm);
    onChange();
  }

  /** Row 27, shown, not said: the draft's sentence follows at once. */
  function countsSentence(elements, g, from, to) {
    const c = countFeatures(elements);
    return to
      ? S.gotRoute(c.n, short(from), short(to))
      : S.got(c.n, g.w, g.h, c.walkways, c.crossings, c.buildings, c.points);
  }

  /** A back-off's seconds, or the move to the next server (0 seconds). */
  function sayWait(seconds, next, info) {
    say(
      seconds > 0
        ? S.busyWait(seconds)
        : S.hostSwitch(info?.from, next, info?.reason)
    );
  }

  /** Pull the data for the place (or the walk); true when it arrived. */
  /**
   * The data around a route's two ends: the box around them, looked at two
   * and four times wider while no walk joins them there. The tiles are kept
   * for the session, so a second pull of the same box fetches none again.
   */
  async function pullRoute(at, to, { onWider = () => {}, onWait } = {}) {
    const widths = walkJoins ? [1, ...ROUTE_WIDER] : [1];
    let box;
    let answer;
    for (const [i, wider] of widths.entries()) {
      box = boxAround(at, to, wider);
      if (i > 0) onWider();
      answer = await pullArea({ box, onWait });
      if (i === widths.length - 1) break;
      if (await walkJoins({ elements: answer.elements, from: at, to })) break;
    }
    return { answer, box };
  }

  async function pull() {
    const key = pullKey();
    const ends = isRoute() ? walkEnds() : null;
    const at = ends ? ends.from : place;
    const to = ends ? ends.to : null;
    const middle = to ? null : frameMiddle() || at;
    const scale = currentScale();
    const g = ground();
    say(
      to ? S.gettingRoute(short(at), short(to)) : S.getting(g.w, g.h, at.name)
    );
    let where;
    let answer;
    try {
      if (to) {
        const got = await pullRoute(at, to, {
          onWider: () => say(S.lookingWider(short(at), short(to))),
          onWait: sayWait,
        });
        answer = got.answer;
        where = { box: got.box };
      } else {
        const plate = plateSize();
        where = {
          box: groundBox(middle, scale.ratio, {
            w: plate.w + 2 * framePlayMm,
            h: plate.h + 2 * framePlayMm,
          }),
        };
        answer = await pullArea({ ...where, onWait: sayWait });
      }
    } catch (error) {
      say(
        partDidNotLoad(error)
          ? S.partNotLoaded(S.notDone.map)
          : error?.code === 'busy'
            ? S.busy
            : S.noData,
        true
      );
      return false;
    }
    const { elements, bytes, host } = answer;
    keep({
      elements,
      center: to
        ? { lat: (at.lat + to.lat) / 2, lon: (at.lon + to.lon) / 2 }
        : { lat: middle.lat, lon: middle.lon },
      // How far the ground reaches from the frame's middle, for the height
      // tiles.
      radiusM: to ? null : Math.max(g.w, g.h) / 2,
      scale: to ? null : scale,
      box: where.box,
      source: 'overpass',
      place: at,
      // The typed words: the destination is named by them, so the map
      // says the address the person asked for; a place put on the review
      // map is named by what stands there instead.
      query: at.fromMap ? at.name : input.value.trim(),
      to,
      travel: ends
        ? {
            ...getTravel(),
            stopName: ends.stopName,
            words: journey?.words || null,
          }
        : null,
      landmarks: ticked(),
      bytes,
      host,
      key,
    });
    // The draft's sentence follows at once and is the one said.
    say(countsSentence(elements, g, at, to), false, { quiet: true });
    return true;
  }

  /** Make the map: the data (unless already here), the draft, the editor. */
  async function makeTheMap() {
    if (making) return;
    const fromFile = osm?.source === 'file';
    if (!place && !fromFile) {
      say(S.needPlace, true);
      return;
    }
    making = true;
    make.disabled = true;
    try {
      if (!fromFile && osm?.key !== pullKey()) {
        if (!(await pull())) return;
      }
      if (osm) osm = { ...osm, landmarks: ticked() };
      await onDraft?.();
    } catch (error) {
      // A fault of this code, said where the person looks, not hidden as a
      // failed download.
      say(failedSentence(error, S.notDone.map), true);
    } finally {
      making = false;
      make.disabled = false;
    }
  }

  async function takeFile(file) {
    const name = file.name || 'the file';
    try {
      const { elements, box } = await readOsmFile(file);
      if (!elements.length) {
        tellFile(S.fileEmpty(name));
        say(S.fileEmpty(name), true);
        return;
      }
      const at = place;
      const middle = {
        lat: (box.south + box.north) / 2,
        lon: (box.west + box.east) / 2,
      };
      keep({
        elements,
        fileName: name,
        box,
        middle,
        center: at ? { lat: at.lat, lon: at.lon } : middle,
        radiusM: Math.max(ground().w, ground().h) / 2,
        scale: currentScale(),
        source: 'file',
        place: at,
        to: isRoute() ? dest : null,
        landmarks: ticked(),
        bytes: file.size,
      });
      tellFile(fileSentence());
      say(fileSentence());
    } catch (error) {
      const failed = partDidNotLoad(error)
        ? S.partNotLoaded(S.notDone.file(name))
        : S.notOsm(name);
      tellFile(failed);
      say(failed, true);
    } finally {
      fileInput.value = '';
    }
  }

  button.addEventListener('click', () => {
    search();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      search();
    }
  });
  toButton.addEventListener('click', () => {
    search(TO);
  });
  toInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      search(TO);
    }
  });
  // An emptied destination (typed away, or the field's own clear button)
  // makes the walk's end unknown again.
  toInput.addEventListener('input', () => {
    if (toInput.value.trim() === '' && dest) {
      clearList(toResults);
      setDest(null);
    }
  });
  make.addEventListener('click', () => {
    makeTheMap();
  });
  /** The grade the input holds, kept inside its range. */
  function gradePct() {
    const n = Number(grade.value);
    if (!Number.isFinite(n)) return GRADE.value;
    return Math.min(GRADE.max, Math.max(GRADE.min, n));
  }
  for (const radio of travelRadios) {
    radio.addEventListener('change', () => {
      transitBox.hidden = !byTransit();
      onChange();
    });
  }
  for (const radio of walkRadios) {
    radio.addEventListener('change', () => onChange());
  }
  find.addEventListener('click', () => {
    findJourneys();
  });

  for (const radio of scaleRadios) {
    radio.addEventListener('change', () => {
      refreshScale();
      onChange();
    });
  }
  custom.addEventListener('input', () => {
    customNote = '';
    refreshScale();
  });
  // Typed to the end: the field shows the ratio used, and the frame, the
  // size line and the data follow it, as they do for the other scales.
  custom.addEventListener('change', () => {
    const used = customRatio();
    const typed = custom.value;
    custom.value = String(used);
    customNote = Number(typed) === used ? '' : S.customHeld(CUSTOM_RANGE, used);
    refreshScale();
    onChange();
    say(scaleSentences.get('custom').textContent, false, {
      shown: status.textContent,
    });
  });
  refreshScale();

  steep.addEventListener('change', () => {
    onSteep?.(steep.checked, gradePct());
  });
  grade.addEventListener('change', () => {
    grade.value = String(gradePct());
    if (steep.checked) onSteep?.(true, gradePct());
  });
  loadFile.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const chosen = fileInput.files && fileInput.files[0];
    if (chosen) takeFile(chosen);
  });

  return {
    el: section,
    refs: {
      input,
      button,
      results,
      label,
      toInput,
      toButton,
      toResults,
      scale: scaleChoice,
      custom,
      stepsChoice,
      detail: detailChoice,
      groups,
      groupSelects,
      detailCount,
      symbolSet,
      symbolDoor,
      make,
      loadFile,
      fileInput,
      fileRow,
      fileHelp,
      fileNote,
      steep,
      grade,
      attribution,
      status,
    },
    parts,
    /** A place map reads one place; a route map two. */
    setMode(next) {
      mode = next === 'route' ? 'route' : 'place';
      label.textContent = mode === 'route' ? S.fromLabel : S.label;
      buildDetail();
    },
    /** The tier and the groups chosen in step 3. */
    getDetail,
    /** Which way the plate lies, chosen in step 2: 'landscape' or 'portrait'. */
    getOrientation() {
      return (
        orientationRadios.find((r) => r.checked)?.value || ORIENTATIONS[0].key
      );
    },
    /** The symbol set chosen in step 3: a built-in set's key, or 'file'. */
    getSymbolSet() {
      return symbolRadios.find((r) => r.checked)?.value || setChoices[0].key;
    },
    /** Show a symbol set as the one chosen, as getSymbolSet gave it. */
    setSymbolSet(key) {
      for (const radio of symbolRadios) radio.checked = radio.value === key;
      symbolDoor.hidden = key !== 'file';
      refreshScale();
    },
    /** The count under the choices, once a draft exists. */
    setDetailCount: setCount,
    /** Whether the data kept is the ground the choices ask for now. */
    dataFits: () => dataFits(),
    /** Put a tier and its groups back (a refusal), as getDetail gave them. */
    setDetail(detail) {
      if (!detail) return;
      for (const radio of detailRadios) {
        radio.checked = radio.value === detail.level;
      }
      setGroups(detailKey());
      for (const [key, value] of Object.entries(detail.switches || {})) {
        if (groupSelects[key] && SWITCHES[key].includes(value)) {
          groupSelects[key].value = value;
        }
      }
      markChanged();
    },
    /** The places and the choices of these steps, for a saved project. */
    getChoices() {
      return {
        place,
        dest,
        journeys: byTransit() ? journeys : [],
        journey: journeys.indexOf(journey),
        controls: takeControls(choiceParts()),
      };
    },
    /** Put getChoices()' answer back, once setMode() has built the choices. */
    putChoices(kept) {
      ({ place = null, dest = null, journeys = [] } = kept);
      showJourneys();
      journey = journeys[kept.journey] || null;
      const picked = journeysBox.querySelector(
        `#tactileMapJourney-${kept.journey + 1}`
      );
      if (picked) picked.checked = true;
      whichWalk.hidden = !journey;
      putControls(choiceParts(), kept.controls || {});
      transitBox.hidden = !byTransit();
      markChanged();
      refreshScale();
      if (place) tell(FROM, S.picked(place.name));
      if (dest) tell(TO, S.toPicked(short(dest)));
    },
    getPlace: () => place,
    getDest: () => (mode === 'route' ? dest : null),
    /**
     * A dot the person put on the review map: the place it stands for from
     * now on, named in the map's words; the search's list no longer says
     * which place is meant, so none of its places stays chosen.
     *
     * @param {'start'|'destination'|'address'} which
     * @param {{lat: number, lon: number, name: string, words: string}} at
     */
    placeFromMap(which, at) {
      const placed = {
        name: at.name,
        lat: at.lat,
        lon: at.lon,
        kind: 'map',
        words: at.words,
        fromMap: true,
      };
      const list = which === 'destination' ? toResults : results;
      for (const radio of list.querySelectorAll('input[type="radio"]')) {
        radio.checked = false;
      }
      if (which === 'destination') setDest(placed);
      else setPlace(placed);
    },
    getData: () => osm,
    avoidSteps: () => stepsRadios[1].checked,
    getTravel,
    /**
     * A walk's two places and the data around them, on foot only; null
     * before both places are picked or by bus and train. Says nothing.
     */
    async routeArea({ anyTravel = false } = {}) {
      if (mode !== 'route' || !place || !dest) return null;
      if (!anyTravel && getTravel().mode !== 'walk') return null;
      const ends = walkEnds();
      if (!ends.from || !ends.to) return null;
      const { answer, box } = await pullRoute(ends.from, ends.to);
      return { elements: answer.elements, box, from: ends.from, to: ends.to };
    },
    getScale: () => currentScale(),
    /** The plate's size changed: the ground each choice covers did too. */
    refreshScale,
    steepWanted: () => ({ on: steep.checked, gradePct: gradePct() }),
    destroy() {
      section.remove();
    },
  };
}
