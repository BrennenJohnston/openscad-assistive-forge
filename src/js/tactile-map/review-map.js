/**
 * The review map: a street map of the area a tactile map is made of, drawn
 * by the app from the map tiles, standing in the 3D view's place while a
 * person chooses where the map is. Its dots are the start and destination
 * of a route map, or the address of a place map: a search puts a dot on the
 * map, and a click, a tap, a drag or the keyboard moves it.
 *
 * It moves the way every picture in the app moves (S9, navigation.js): a
 * drag on empty ground pans, the Hand tool pans from anywhere, the wheel or
 * two fingers zoom about the pointer, Shift with an arrow moves the view a
 * tenth, and Fit, +, - and four pan buttons stand in its toolbar with the
 * drawing editor's names and sizes. The picture is an application to a
 * screen reader: the bare arrows walk between the dots, Space picks one up,
 * the arrows carry it, Space or Enter puts it down and Escape puts it back,
 * as the editor carries its marks.
 *
 * Tiles come from a tile source (osm-tiles.js), so the draft made later
 * fetches none of them again; a failed or slowed tile is said on the map.
 *
 * @license GPL-3.0-or-later
 */
import {
  ARROW_PANS,
  ARROW_WALKS,
  PAN_MIN_PX,
  ZOOM_STEP,
  clientToViewBox,
  createPinch,
  nearestInDirection,
  pannedView,
  viewAfterDrag,
  zoomedView,
} from '../drawing-editor/navigation.js';
import { EDITOR_STRINGS } from '../drawing-editor/strings.js';
import {
  createFootWatch,
  onlyFootMoved,
} from '../drawing-editor/messages-bar-foot.js';
import {
  TILES_ATTRIBUTION_URL,
  UNITS,
  ZOOM,
  metersPerUnit,
  sharedTileSource,
  toLatLon,
  toUnits,
} from './osm-tiles.js';
import { decodeTile } from './vector-tile.js';
import { watchSideScroll } from '../side-scroll-cue.js';
import {
  AREA_CLASSES,
  LINE_CLASSES,
  chooseLabels,
  nameAt,
  namesMatching,
  shortStreetName,
  textWidthPx,
  tileDrawing,
} from './review-draw.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export const REVIEW_STRINGS = Object.freeze({
  /** A11Y: the map's heading and the picture's name. */
  title: 'Map of the area',
  /** A11Y: the picture's keyboard help, read with its name (25 words at most). */
  help: 'Arrow keys move between the dots; Space picks one up, arrows carry it, Space puts it down. Shift and arrows move the map.',
  /** A11Y: the picture's help once it shows routes (25 words or fewer). */
  helpRoutes:
    'Arrows move between dots and routes; Enter chooses a route; Space picks up a dot, arrows carry it, Space puts it down; Shift pans.',
  /** A11Y: said when the arrow keys reach a route. */
  routeSaid: (words, chosen) =>
    `Route that goes ${words}${chosen ? ', chosen' : ''}.`,
  /** A route's label on the picture: its street in the short form, its length. */
  routeLabel: (street, m) => `${street ?? 'Another way'}, ${m} m`,
  /** A11Y: the tool group's name. */
  toolsLabel: 'Map tools',
  select: 'Select',
  hand: 'Hand',
  /** The tool that moves a place map's frame apart from its address. */
  frame: 'Move frame',
  /** The button that puts the address back in the frame's middle. */
  centerFrame: 'Center on the address',
  /** A11Y: the picture's help while Move frame is on (25 words at most). */
  helpFrame:
    'Arrow keys move the frame a tenth; Shift and arrows move the map.',
  /** A11Y: said when Move frame is chosen. */
  frameNext:
    'Drag the map, or press the arrow keys, to move the frame. The address stays where it is.',
  /** A11Y: said when the frame would take the address's cone off the map. */
  frameEdge: 'The frame goes no further this way: the address is at its edge.',
  /**
   * A11Y: the line under the map, after the frame's, and said after the
   * frame moves: where the address stands in it, by thirds and in percent.
   */
  spot: (fx, fy) => {
    const across = Math.round(fx * 100);
    const down = Math.round(fy * 100);
    if (across === 50 && down === 50) {
      return 'The address stands in its middle.';
    }
    const third = (v, words) => words[v < 1 / 3 ? 0 : v > 2 / 3 ? 2 : 1];
    const row = third(fy, ['upper', 'middle', 'lower']);
    const col = third(fx, ['left', 'middle', 'right']);
    const where =
      row === 'middle' && col === 'middle' ? 'middle' : `${row} ${col}`;
    return `The address stands in its ${where}: ${across}% across, ${down}% down.`;
  },
  /** The dots, by what they are. */
  dots: Object.freeze({
    start: 'Start',
    destination: 'Destination',
    address: 'Address',
  }),
  /** The Customizer's toggle on the map, held sideways (as the header's says it). */
  customizer: 'Customizer',
  /** The tool that places a dot with the next click. */
  place: Object.freeze({
    start: 'Place the start',
    destination: 'Place the destination',
    address: 'Place the address',
  }),
  /** A11Y: said when a place tool is chosen. */
  placeNext: (dot) => `Click or tap the map where the ${dot.toLowerCase()} is.`,
  /** Where a dot stands, in words (review-draw.js nameAt). */
  wordsIn: (name) => `in ${name}`,
  wordsBeside: (name) => `beside ${name}`,
  wordsNear: (name) => `near ${name}`,
  wordsNone: 'a point on the map',
  /** A11Y: the line under the map, and said as a dot is reached or put down. */
  dotSaid: (dot, words) => `${dot}: ${words}.`,
  dotMissing: (dot) => `${dot}: not on the map yet.`,
  /** A11Y: the line under the map, after the dots, once the map's size is set. */
  cover: (wM, hM, plates) =>
    `The frame shows the ground the map covers: ${wM.toLocaleString('en-US')} x ${hM.toLocaleString('en-US')} m, in ${plates === 1 ? 'one plate' : `${plates} plates`}.`,
  /** A11Y: said as a carried dot is put down. */
  dotMoved: (dot, words) => `${dot} moved: ${words}.`,
  /** A11Y: said when Escape puts a carried dot back. */
  dotBack: (dot) => `${dot} put back.`,
  /** The map with no place yet. */
  empty:
    'Search for a place, or for a street or a town near it, and the map of the area shows here.',
  /** A11Y: the map zoomed out past what it loads. */
  zoomIn: 'Zoom in to see the map here.',
  /** A11Y: the tiles failed. */
  tilesFailed:
    'The map tiles did not answer, so part of the map is missing. Move the map to try again, or check your connection.',
  /** A11Y: the tiles asked the site to slow down. */
  tilesRate:
    'The map tiles asked this site to slow down. Wait a minute, then move the map to try again.',
  /** The credit the tile service and the map data ask for. */
  credit: Object.freeze([
    'Tiles by ',
    'OSM US',
    ', © ',
    'OpenStreetMap contributors',
  ]),
});

/** What a thing found on the map is, in the words a search's list uses. */
const FOUND_AS = Object.freeze({
  building: 'building',
  green: 'park',
  water: 'water',
  plaza: 'square',
  'road-major': 'street',
  road: 'street',
  'road-minor': 'service road',
  pedestrian: 'pedestrian street',
  path: 'path',
  steps: 'steps',
});

/** The data's own credit page. */
export const DATA_CREDIT_URL = 'https://www.openstreetmap.org/copyright';
/** The most tiles the map loads for one view; past it, it asks to zoom in. */
export const MAX_TILES_IN_VIEW = 25;
/** The closest the map looks: this many meters across. */
export const MIN_VIEW_M = 120;
/** How wide a view a lone dot is shown in, in meters. */
export const DOT_VIEW_M = 900;
/** A carried dot moves this share of the view a press (five times with Shift). */
export const CARRY_SHARE = 0.02;
/** The names' size on screen, in pixels. */
export const LABEL_PX = 13;
/** The narrowest view fitted to routes, in meters: a short walk still has room. */
const ROUTE_VIEW_M = 250;
/** The margin around routes fitted to the view, in screen pixels. */
const ROUTE_MARGIN_PX = 44;
/**
 * Round the frame a short map (a phone held sideways) keeps most of itself
 * for the frame: the margin takes at most this share of the map's side, but
 * never less than the address's pin needs to stand whole at the frame's
 * edge, its head above its point and its finger's target round it.
 */
const FRAME_MARGIN_SHARE = 1 / 6;
const PIN_ABOVE_PX = 28;
const PIN_AROUND_PX = 22;
/** How long the picture's description waits after the focus leaves it. */
const WHERE_AFTER_BLUR_MS = 250;
/** The most tiles the picture holds; the ones farthest from the view go first. */
export const MAX_TILES_DRAWN = 80;
/** A place this many tiles from the map's origin starts the map afresh there. */
const FAR_TILES = 64;

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const svgEl = (tag, attrs = {}) => {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
};

/**
 * Build the review map.
 *
 * @param {object} args
 * @param {HTMLElement} args.host - the surface it stands in
 * @param {string[]} [args.dots] - the dots it carries, in walking order
 * @param {(which: string, place: {lat: number, lon: number, name: string, words: string}) => void} [args.onDot] -
 *   a dot placed or moved by the person
 * @param {(text: string, failed?: boolean) => void} [args.say] - says a sentence once
 * @param {(spot: {fx: number, fy: number}) => {held: boolean}|null} [args.onFrame] -
 *   the person moved a place map's frame: the address's spot in it asked
 *   for, as shares of its width and height; held: it went only as far as
 *   the address's cone stays on the map
 * @param {{get: Function}} [args.source] - the tile source
 * @returns {object}
 */
export function createReviewMap({
  host,
  dots: dotKeys = ['start', 'destination'],
  onDot = () => {},
  onRoute = () => {},
  say = () => {},
  onFrame = () => null,
  source = sharedTileSource(),
}) {
  const S = REVIEW_STRINGS;
  const E = EDITOR_STRINGS;
  const root = el('div', 'map-review');
  root.dataset.tool = 'select';

  // ── The toolbar: the title, the tools, the view's buttons ──────────────
  const toolbar = el('div', 'drawing-editor-toolbar map-review-toolbar');
  const header = el('div', 'drawing-editor-toolbar-row');
  // Held sideways the app header steps aside while the map has the screen,
  // and with it the Customizer's button: the map carries one of its own
  // there (the stylesheet shows it only then), a drawer toggle like it.
  const customizer = document.createElement('button');
  customizer.type = 'button';
  customizer.className = 'btn btn-secondary map-review-customizer';
  customizer.dataset.travelOpen = 'right';
  customizer.setAttribute('aria-controls', 'paramPanel');
  customizer.setAttribute('aria-expanded', 'false');
  const arrow = document.createElementNS(SVG_NS, 'svg');
  arrow.setAttribute('class', 'drawer-arrow');
  arrow.setAttribute('viewBox', '0 0 24 24');
  arrow.setAttribute('width', '20');
  arrow.setAttribute('height', '20');
  arrow.setAttribute('aria-hidden', 'true');
  arrow.setAttribute('focusable', 'false');
  const tip = document.createElementNS(SVG_NS, 'polygon');
  tip.setAttribute('points', '6,4 18,12 6,20');
  tip.setAttribute('fill', 'currentColor');
  arrow.appendChild(tip);
  customizer.append(arrow, el('span', 'btn-label', S.customizer));
  /** The layout's own Customizer toggle: the phone's under 768 px, the column's from 768. */
  const layoutToggle = () =>
    document.getElementById(
      window.innerWidth < 768 ? 'mobileDrawerToggle' : 'collapseParamPanelBtn'
    );
  customizer.addEventListener('click', () => layoutToggle()?.click());
  const mirrorToggle = () =>
    customizer.setAttribute(
      'aria-expanded',
      layoutToggle()?.getAttribute('aria-expanded') === 'true'
        ? 'true'
        : 'false'
    );
  const toggleWatch = new MutationObserver(mirrorToggle);
  for (const id of ['mobileDrawerToggle', 'collapseParamPanelBtn']) {
    const t = document.getElementById(id);
    if (t) {
      toggleWatch.observe(t, {
        attributes: true,
        attributeFilter: ['aria-expanded'],
      });
    }
  }
  mirrorToggle();
  header.appendChild(customizer);
  const title = el('h2', 'drawing-editor-title map-review-title', S.title);
  title.id = 'mapReviewTitle';
  // The region is named by this heading once the heading is in the page: a
  // name that points at an element not there yet names nothing.
  host.setAttribute('aria-labelledby', title.id);
  title.tabIndex = -1;
  header.appendChild(title);
  const button = (text, className, action) => {
    const b = el('button', `btn btn-secondary ${className}`, text);
    b.type = 'button';
    b.dataset.action = action;
    return b;
  };
  const tools = el('div', 'drawing-editor-tools map-review-tools');
  tools.setAttribute('role', 'group');
  tools.setAttribute('aria-label', S.toolsLabel);
  const toolButtons = new Map();
  const addTool = (key, text) => {
    const b = button(text, 'drawing-editor-tool', `tool-${key}`);
    b.dataset.tool = key;
    b.setAttribute('aria-pressed', String(key === 'select'));
    toolButtons.set(key, b);
    tools.appendChild(b);
  };
  addTool('select', S.select);
  addTool('hand', S.hand);
  // Move frame and its Center button stand while a place map's frame shows.
  addTool('frame', S.frame);
  toolButtons.get('frame').hidden = true;
  const centerBtn = button(
    S.centerFrame,
    'drawing-editor-tool map-review-center',
    'center-frame'
  );
  centerBtn.hidden = true;
  tools.appendChild(centerBtn);
  for (const key of dotKeys) addTool(`place-${key}`, S.place[key]);
  header.appendChild(tools);
  toolbar.appendChild(header);

  const viewRow = el('div', 'drawing-editor-toolbar-row map-review-view-row');
  const zoom = el('div', 'drawing-editor-zoom');
  const fitBtn = button(E.fit, '', 'fit');
  const zoomInBtn = button('+', '', 'zoom-in');
  zoomInBtn.setAttribute('aria-label', E.zoomIn);
  const zoomOutBtn = button('−', '', 'zoom-out');
  zoomOutBtn.setAttribute('aria-label', E.zoomOut);
  const panButtons = [
    ['←', E.panLeft, [-0.1, 0]],
    ['↑', E.panUp, [0, -0.1]],
    ['↓', E.panDown, [0, 0.1]],
    ['→', E.panRight, [0.1, 0]],
  ].map(([glyph, name, by]) => {
    const b = button(glyph, 'drawing-editor-pan', 'pan');
    b.setAttribute('aria-label', name);
    b.addEventListener('click', () => moveView(pannedView(view, ...by)));
    return b;
  });
  zoom.append(fitBtn, zoomInBtn, zoomOutBtn, ...panButtons);
  viewRow.appendChild(zoom);
  toolbar.appendChild(viewRow);
  root.appendChild(toolbar);
  watchSideScroll(toolbar);
  // Held sideways the buttons are one row that scrolls: a button the focus
  // reaches comes wholly into the row, ring and all, as Chrome leaves one
  // that shows only a sliver where it is.
  toolbar.addEventListener('focusin', (event) => {
    event.target.closest?.('button')?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
    });
  });

  // ── The picture ────────────────────────────────────────────────────────
  const stage = el('div', 'map-review-stage');
  const help = el('p', 'sr-only', S.help);
  help.id = 'mapReviewHelp';
  const svg = svgEl('svg', {
    class: 'map-review-picture',
    preserveAspectRatio: 'xMidYMid meet',
    tabindex: 0,
    role: 'application',
    'aria-labelledby': title.id,
    'aria-describedby': `${help.id} mapReviewWhere`,
  });
  const defs = svgEl('defs');
  const tileLayer = svgEl('g', {
    class: 'map-review-tiles',
    'aria-hidden': 'true',
  });
  const labelLayer = svgEl('g', {
    class: 'map-review-labels',
    'aria-hidden': 'true',
  });
  // The ground the map will cover: over the street map, so the ground
  // outside it dims, and under the routes and the dots, which stay bright.
  const coverLayer = svgEl('g', {
    class: 'map-review-cover',
    'aria-hidden': 'true',
  });
  const routeLayer = svgEl('g', { class: 'map-review-routes' });
  const dotLayer = svgEl('g', { class: 'map-review-dots' });
  svg.append(defs, tileLayer, labelLayer, coverLayer, routeLayer, dotLayer);
  const note = el('p', 'map-review-note');
  note.id = 'mapReviewNote';
  note.hidden = true;
  const credit = el('p', 'map-review-credit', S.credit[0]);
  const link = (text, href) => {
    const a = el('a', '', text);
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.appendChild(el('span', 'sr-only', ' (opens in new tab)'));
    return a;
  };
  credit.append(
    link(S.credit[1], TILES_ATTRIBUTION_URL),
    S.credit[2],
    link(S.credit[3], DATA_CREDIT_URL)
  );
  stage.append(help, svg, note, credit);
  root.appendChild(stage);
  const said = el('p', 'braille-panel-help map-review-said');
  said.id = 'mapReviewSaid';
  root.appendChild(said);
  // The picture's description reads a hidden copy of the line, brought up
  // to date only while the picture is not focused. NVDA rereads a focused
  // description whenever it changes, and a change made on the map is
  // already said once by its own sentence.
  const where = el('span');
  where.id = 'mapReviewWhere';
  where.hidden = true;
  root.appendChild(where);
  host.appendChild(root);
  // The map and its credit end above the collapsed messages bar.
  const footWatch = createFootWatch(root);

  // ── State ──────────────────────────────────────────────────────────────
  let origin = null;
  let view = null;
  let tool = 'select';
  const tiles = new Map();
  const dots = new Map();
  let highlighted = null;
  let carry = null;
  let drag = null;
  let failure = null;
  let labelTimer = null;
  let shown = false;
  // The walks the host offers: their points, what is said of each and the
  // label drawn on it; the chosen one, and whether the others show too.
  let routes = [];
  let routeChosen = -1;
  let routesAll = true;
  // Where the routes' labels stand on the picture, for the names to keep off.
  let routeBoxes = [];
  // The view stands fitted to the routes until the person moves it: a new
  // size for the picture (a drawer or a column closing) fits them again.
  let routesFitted = false;
  // The ground the map will cover, its plates' cut lines, and whether the
  // view stands fitted to it (as to the routes, until the person moves it).
  // Moving the frame leaves the view still under it, but a fitted view that
  // only the frame has moved in since is fitted again at a new size, as
  // before any move (the messages bar's band moves only the foot, which
  // keeps the top: the resize watch below).
  let cover = null;
  let coverFitted = false;
  let onlyFrameMoved = false;

  const box = () => svg.getBoundingClientRect();
  const scaleNow = () => {
    const b = box();
    return view && b.width > 0 ? b.width / view.w : 0;
  };
  const worldOf = ({ lat, lon }) => {
    const [x, y] = toUnits(lat, lon);
    return [x - origin[0], y - origin[1]];
  };
  const latLonOf = ([x, y]) => toLatLon(x + origin[0], y + origin[1]);
  const unitsPerMeter = (lat) => 1 / metersPerUnit(lat);

  /**
   * Measured from the tile the map first stood on, so the numbers stay
   * small; a place far from it (another town) starts the map afresh there.
   */
  function ensureOrigin(place) {
    const [x, y] = toUnits(place.lat, place.lon);
    if (origin) {
      const far =
        Math.max(Math.abs(x - origin[0]), Math.abs(y - origin[1])) / UNITS;
      if (far < FAR_TILES) return;
      for (const t of tiles.values()) {
        t?.group.remove();
        t?.clip.remove();
      }
      tiles.clear();
      labelLayer.replaceChildren();
      for (const dot of dots.values()) dot.world = latLonOf(dot.point);
      view = null;
    }
    const previous = origin;
    origin = [Math.floor(x / UNITS) * UNITS, Math.floor(y / UNITS) * UNITS];
    if (previous) {
      for (const dot of dots.values()) {
        dot.point = worldOf(dot.world);
        delete dot.world;
      }
      drawRoutes();
      drawCover();
    }
  }

  /** The view shaped like the picture, so what shows is what it asks for. */
  function shaped(v) {
    const b = box();
    if (!(b.width > 0) || !(b.height > 0)) return v;
    const h = v.w * (b.height / b.width);
    return { x: v.x, y: v.y + (v.h - h) / 2, w: v.w, h };
  }

  /** Kept between the closest look and the most tiles a view may load. */
  function bounded(v) {
    const center = latLonOf([v.x + v.w / 2, v.y + v.h / 2]);
    const minW = MIN_VIEW_M * unitsPerMeter(center.lat);
    const b = box();
    const aspect = b.width > 0 ? b.height / b.width : v.h / v.w;
    const maxW = Math.sqrt(MAX_TILES_IN_VIEW / Math.max(aspect, 0.2)) * UNITS;
    const w = Math.min(maxW * 1.5, Math.max(minW, v.w));
    const h = w * (v.h / v.w);
    return {
      x: v.x + (v.w - w) / 2,
      y: v.y + (v.h - h) / 2,
      w,
      h,
    };
  }

  /** A view the person asked for: it no longer stands fitted to the routes. */
  function moveView(next) {
    routesFitted = false;
    coverFitted = false;
    onlyFrameMoved = false;
    setView(next);
  }

  /** The view after the picture changed size: the routes fitted again, or kept. */
  function refitOrKeep() {
    if ((coverFitted || onlyFrameMoved) && cover) fitCover();
    else if (routesFitted && routes.length) fitRoutes();
    else setView(view);
  }

  function setView(next) {
    if (!next || !origin) return;
    view = bounded(shaped(next));
    svg.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
    placeDots();
    loadTiles();
    clearTimeout(labelTimer);
    labelTimer = setTimeout(drawLabels, 120);
  }

  // ── Tiles ──────────────────────────────────────────────────────────────
  function tilesInView() {
    const x0 = Math.floor((view.x + origin[0]) / UNITS);
    const x1 = Math.floor((view.x + view.w + origin[0]) / UNITS);
    const y0 = Math.floor((view.y + origin[1]) / UNITS);
    const y1 = Math.floor((view.y + view.h + origin[1]) / UNITS);
    const out = [];
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) out.push({ z: ZOOM, x, y });
    }
    return out;
  }

  function showNote(text) {
    note.textContent = text || '';
    note.hidden = !text;
  }

  /** Let go of the drawn tiles farthest from the view, past the most kept. */
  function trimTiles() {
    if (tiles.size <= MAX_TILES_DRAWN) return;
    const cx = view.x + view.w / 2;
    const cy = view.y + view.h / 2;
    const far = [...tiles.entries()]
      .filter(([, t]) => t)
      .map(([key, t]) => {
        const [x0, y0, x1, y1] = t.drawing.square;
        return [key, Math.hypot((x0 + x1) / 2 - cx, (y0 + y1) / 2 - cy)];
      })
      .sort((a, b) => b[1] - a[1]);
    for (const [key] of far.slice(0, tiles.size - MAX_TILES_DRAWN)) {
      tiles.get(key).group.remove();
      tiles.get(key).clip.remove();
      tiles.delete(key);
    }
  }

  function loadTiles() {
    const wanted = tilesInView();
    if (wanted.length > MAX_TILES_IN_VIEW) {
      showNote(S.zoomIn);
      return;
    }
    trimTiles();
    showNote(failure);
    for (const tile of wanted) {
      const key = `${tile.z}/${tile.x}/${tile.y}`;
      if (tiles.has(key)) continue;
      tiles.set(key, null);
      source.get(tile).then(
        (bytes) => drawTile(key, tile, bytes),
        (error) => {
          tiles.delete(key);
          const sentence = error?.code === 'rate' ? S.tilesRate : S.tilesFailed;
          if (failure !== sentence) {
            failure = sentence;
            showNote(sentence);
            say(sentence, true);
          }
        }
      );
    }
  }

  function drawTile(key, tile, bytes) {
    if (!tiles.has(key)) return;
    const drawing = tileDrawing(
      tile,
      bytes.length ? decodeTile(bytes) : {},
      origin
    );
    const clipId = `mapReviewClip-${tile.x}-${tile.y}`;
    const clip = svgEl('clipPath', { id: clipId });
    const [x0, y0, x1, y1] = drawing.square;
    clip.appendChild(
      svgEl('rect', { x: x0, y: y0, width: x1 - x0, height: y1 - y0 })
    );
    defs.appendChild(clip);
    const group = svgEl('g', { 'clip-path': `url(#${clipId})` });
    for (const cls of [...AREA_CLASSES, ...LINE_CLASSES]) {
      if (drawing.tunnels[cls]) {
        group.appendChild(
          svgEl('path', {
            d: drawing.tunnels[cls],
            class: `map-review-${cls} map-review-tunnel`,
          })
        );
      }
    }
    for (const cls of [...AREA_CLASSES, ...LINE_CLASSES]) {
      if (drawing.paths[cls]) {
        group.appendChild(
          svgEl('path', { d: drawing.paths[cls], class: `map-review-${cls}` })
        );
      }
    }
    tileLayer.appendChild(group);
    tiles.set(key, { drawing, group, clip });
    if (failure) {
      failure = null;
      showNote(null);
    }
    clearTimeout(labelTimer);
    labelTimer = setTimeout(drawLabels, 60);
    // A dot placed before its tile arrived is named once the tile is here.
    for (const [which, dot] of dots) {
      if (!dot.named) describe(which);
    }
  }

  const drawings = () =>
    [...tiles.values()].filter(Boolean).map((t) => t.drawing);

  /** The names' size on screen: the font size token the stylesheet gives them. */
  const labelPx = () =>
    parseFloat(getComputedStyle(labelLayer).fontSize) || LABEL_PX;

  /** The credit and a shown note, as boxes in the picture's own pixels. */
  function overPicture() {
    const pic = svg.getBoundingClientRect();
    return [credit, note]
      .filter((n) => !n.hidden)
      .map((n) => n.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0)
      .map((r) => [
        r.left - pic.left,
        r.top - pic.top,
        r.right - pic.left,
        r.bottom - pic.top,
      ]);
  }

  function drawLabels() {
    const scale = scaleNow();
    if (!view || !(scale > 0)) return;
    labelLayer.replaceChildren();
    // Each name is drawn in screen pixels, counter-scaled as the dots are, so
    // it keeps its size at every zoom.
    for (const l of chooseLabels(drawings(), {
      view,
      scale,
      fontPx: labelPx(),
      // No name over a dot: a dot's hit area, 22 px around its point.
      avoid: [...dots.values()].map((d) => ({
        x: d.point[0],
        y: d.point[1],
        r: 22,
      })),
      // Nor under the credit or a note, which stand over the picture.
      blocked: [...overPicture(), ...routeBoxes],
    })) {
      const text = svgEl('text', {
        class: `map-review-label map-review-label--${l.cls}`,
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
        transform: `translate(${l.x} ${l.y}) rotate(${l.angle}) scale(${1 / scale})`,
      });
      text.textContent = l.text;
      labelLayer.appendChild(text);
    }
  }

  // ── Dots ───────────────────────────────────────────────────────────────
  const dotName = (which) => S.dots[which];

  function wordsAt(point) {
    const found = nameAt(point, drawings(), origin);
    if (!found) return { words: S.wordsNone, name: '', named: false };
    const words =
      found.kind === 'in'
        ? S.wordsIn(found.name)
        : found.kind === 'street'
          ? S.wordsBeside(found.name)
          : S.wordsNear(found.name);
    return { words, name: found.name, named: true };
  }

  function describe(which) {
    const dot = dots.get(which);
    if (!dot || dot.fixedWords) return;
    const w = wordsAt(dot.point);
    Object.assign(dot, w);
    refreshSaid();
  }

  // The picture's description, its help and the copy of the line under it,
  // changes only once NVDA has moved on from the picture: while it is
  // focused, or just after the focus leaves it, NVDA reads the whole
  // description again for a change that is already said.
  let blurredAt = -Infinity;
  let describeLater = null;
  const helpText = () => {
    if (tool === 'frame') return S.helpFrame;
    return routesAll && routes.length > 1 ? S.helpRoutes : S.help;
  };
  function syncDescription() {
    clearTimeout(describeLater);
    describeLater = null;
    if (document.activeElement === svg) return;
    const wait = WHERE_AFTER_BLUR_MS - (performance.now() - blurredAt);
    if (wait > 0) {
      describeLater = setTimeout(syncDescription, wait);
      return;
    }
    where.textContent = said.textContent;
    help.textContent = helpText();
  }

  function refreshSaid() {
    said.textContent = [
      ...dotKeys.map((k) =>
        dots.has(k)
          ? S.dotSaid(dotName(k), dots.get(k).words)
          : S.dotMissing(dotName(k))
      ),
      ...(cover
        ? [
            S.cover(
              Math.round(cover.widthM),
              Math.round(cover.heightM),
              cover.plates
            ),
            ...(cover.spot ? [S.spot(cover.spot.fx, cover.spot.fy)] : []),
          ]
        : []),
    ].join(' ');
    syncDescription();
  }

  function dotShape(which) {
    const g = svgEl('g', { class: `map-review-dot map-review-dot--${which}` });
    if (which === 'start') {
      g.append(
        svgEl('circle', { r: 9, class: 'map-review-dot-ring' }),
        svgEl('circle', { r: 3.5, class: 'map-review-dot-core' })
      );
    } else {
      // A pin: its point on the place, its head above it.
      g.append(
        svgEl('path', {
          d: 'M0 0 L-7 -12 A9 9 0 1 1 7 -12 Z',
          class: 'map-review-dot-pin',
        }),
        svgEl('circle', { cy: -17, r: 3.5, class: 'map-review-dot-core' })
      );
    }
    // The target a finger needs: 44 px across, whatever the zoom.
    g.appendChild(svgEl('circle', { r: 22, class: 'map-review-dot-hit' }));
    return g;
  }

  // ── Routes ─────────────────────────────────────────────────────────────
  const routeKey = (i) => `route-${i}`;
  const routeIndex = (key) =>
    typeof key === 'string' && key.startsWith('route-')
      ? Number(key.slice(6))
      : -1;
  const routeShows = (i) => routesAll || i === routeChosen;

  /** A line's length and the point a share of the way along it. */
  function along(line, share) {
    let total = 0;
    for (let k = 1; k < line.length; k += 1) {
      total += Math.hypot(
        line[k][0] - line[k - 1][0],
        line[k][1] - line[k - 1][1]
      );
    }
    let left = total * share;
    for (let k = 1; k < line.length; k += 1) {
      const step = Math.hypot(
        line[k][0] - line[k - 1][0],
        line[k][1] - line[k - 1][1]
      );
      if (left <= step && step > 0) {
        const t = left / step;
        return [
          line[k - 1][0] + (line[k][0] - line[k - 1][0]) * t,
          line[k - 1][1] + (line[k][1] - line[k - 1][1]) * t,
        ];
      }
      left -= step;
    }
    return line[line.length - 1];
  }

  /**
   * Where a route's label may stand, best first: along the longest stretch
   * that is its own, no other route's, so each label marks the way it goes;
   * then along the whole route.
   */
  function labelSpots(i) {
    const own = routes[i].world;
    const others = new Set();
    routes.forEach((r, j) => {
      if (j === i) return;
      for (const p of r.world)
        others.add(`${Math.round(p[0])},${Math.round(p[1])}`);
    });
    let best = null;
    let run = [];
    const close = () => {
      if (run.length > 1) {
        const len = run
          .slice(1)
          .reduce(
            (m, p, k) => m + Math.hypot(p[0] - run[k][0], p[1] - run[k][1]),
            0
          );
        if (!best || len > best.len) best = { len, run };
      }
      run = [];
    };
    for (const p of own) {
      if (others.has(`${Math.round(p[0])},${Math.round(p[1])}`)) close();
      else run.push(p);
    }
    close();
    const shares = [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9];
    return [
      ...(best ? shares.map((t) => along(best.run, t)) : []),
      ...shares.map((t) => along(own, t)),
    ];
  }

  /** The routes' lines and labels, the chosen one drawn last, on top. */
  function drawRoutes() {
    routeLayer.replaceChildren();
    routeBoxes = [];
    for (const r of routes) r.node = null;
    if (!origin || routes.length === 0) return;
    for (const r of routes) r.world = r.points.map(worldOf);
    const order = routes
      .map((_, i) => i)
      .filter((i) => routeShows(i))
      .sort((a, b) => (a === routeChosen) - (b === routeChosen));
    for (const i of order) {
      const r = routes[i];
      const chosen = i === routeChosen;
      routeLayer.appendChild(
        svgEl('path', {
          d: r.world.map(([x, y], k) => `${k ? 'L' : 'M'}${x} ${y}`).join(' '),
          class: `map-review-route${chosen ? ' map-review-route--chosen' : ''}`,
        })
      );
    }
    // A label for each route to tell them apart, and to choose one by.
    if (!routesAll || routes.length < 2) {
      placeRoutes();
      return;
    }
    for (const i of order) {
      const r = routes[i];
      const g = svgEl('g', { class: 'map-review-route-label' });
      g.dataset.route = String(i);
      g.classList.toggle('is-chosen', i === routeChosen);
      const text = svgEl('text', {
        class: 'map-review-route-label-text',
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
      });
      const label = S.routeLabel(
        r.via ? shortStreetName(r.via) : null,
        Math.round(r.lengthM)
      );
      text.textContent = label;
      const w = textWidthPx(label, LABEL_PX) + 16;
      g.append(
        // The target a finger needs: 44 px tall, as the dots' are.
        svgEl('rect', {
          class: 'map-review-route-label-hit',
          x: -Math.max(w, 44) / 2,
          y: -22,
          width: Math.max(w, 44),
          height: 44,
        }),
        svgEl('rect', {
          class: 'map-review-route-label-box',
          x: -w / 2,
          y: -14,
          width: w,
          height: 28,
          rx: 6,
        }),
        text
      );
      r.spots = labelSpots(i);
      r.at = r.spots[0];
      r.w = w;
      r.node = g;
      routeLayer.appendChild(g);
    }
    placeRoutes();
  }

  /**
   * The labels at the screen's size, whatever the zoom, as the dots are:
   * each at its first spot inside the view that keeps clear of the dots and
   * of the labels placed before it, the chosen route's first.
   */
  function placeRoutes() {
    const scale = scaleNow();
    if (!(scale > 0) || !view) return;
    const screen = ([x, y]) => [(x - view.x) * scale, (y - view.y) * scale];
    // A dot's 22 px target, a pin's head above its point, and the credit
    // and a note over the picture.
    const taken = [
      ...[...dots.values()].map((d) => {
        const [sx, sy] = screen(d.point);
        return [sx - 22, sy - 34, sx + 22, sy + 22];
      }),
      ...overPicture(),
    ];
    routeBoxes = [];
    // Each label's 44 px target, so no two targets lie over each other.
    const boxAt = (r, p) => {
      const [sx, sy] = screen(p);
      const half = Math.max(r.w, 44) / 2;
      return [sx - half, sy - 22, sx + half, sy + 22];
    };
    const inside = (b) =>
      b[0] >= 0 &&
      b[1] >= 0 &&
      b[2] <= view.w * scale &&
      b[3] <= view.h * scale;
    const clear = (b) =>
      !taken.some(
        (o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]
      );
    const order = routes
      .map((_, i) => i)
      .sort((a, b) => (b === routeChosen) - (a === routeChosen));
    // A label with no clear spot is left off: two labels over each other
    // read as neither, and the list beside the map names every route.
    for (const i of order) {
      const r = routes[i];
      if (!r.node) continue;
      const spot = r.spots.find(
        (p) => inside(boxAt(r, p)) && clear(boxAt(r, p))
      );
      r.off = !spot;
      if (r.off) {
        r.node.setAttribute('display', 'none');
        continue;
      }
      r.node.removeAttribute('display');
      r.at = spot;
      taken.push(boxAt(r, r.at));
      routeBoxes.push(boxAt(r, r.at));
    }
    routes.forEach((r, i) => {
      if (!r.node || r.off) return;
      r.node.setAttribute(
        'transform',
        `translate(${r.at[0]} ${r.at[1]}) scale(${1 / scale})`
      );
      r.node.classList.toggle('is-highlighted', highlighted === routeKey(i));
      r.node.classList.toggle('is-chosen', i === routeChosen);
    });
  }

  function setHelp() {
    syncDescription();
  }

  function placeDots() {
    placeRoutes();
    const scale = scaleNow();
    if (!(scale > 0)) return;
    for (const [which, dot] of dots) {
      const [x, y] = dot.point;
      dot.node.setAttribute(
        'transform',
        `translate(${x} ${y}) scale(${1 / scale})`
      );
      dot.node.classList.toggle('is-highlighted', highlighted === which);
      dot.node.classList.toggle('is-carried', carry?.which === which);
    }
    // The names step aside for a dot once it settles.
    clearTimeout(labelTimer);
    labelTimer = setTimeout(drawLabels, 120);
  }

  /** A dot set by the host (a search's pick): it keeps the host's words. */
  function setDot(which, place, words = null) {
    if (!place) {
      dots.get(which)?.node.remove();
      dots.delete(which);
      if (highlighted === which) highlighted = null;
      refreshSaid();
      return;
    }
    ensureOrigin(place);
    let dot = dots.get(which);
    if (!dot) {
      const node = dotShape(which);
      node.dataset.dot = which;
      dotLayer.appendChild(node);
      dot = { node };
      dots.set(which, dot);
    }
    dot.point = worldOf(place);
    dot.fixedWords = Boolean(words);
    if (words) Object.assign(dot, { words, name: words, named: true });
    else Object.assign(dot, wordsAt(dot.point));
    refreshSaid();
    placeDots();
  }

  /** A dot the person placed or moved: told to the host with its words. */
  function moveDot(which, point, { announce = true } = {}) {
    const dot = dots.get(which) || null;
    if (!dot) {
      setDot(which, latLonOf(point));
    } else {
      dot.point = point;
      dot.fixedWords = false;
      Object.assign(dot, wordsAt(point));
    }
    const d = dots.get(which);
    refreshSaid();
    placeDots();
    const { lat, lon } = latLonOf(d.point);
    onDot(which, { lat, lon, name: d.name || dotName(which), words: d.words });
    if (announce) say(S.dotMoved(dotName(which), d.words));
  }

  // ── Fitting ────────────────────────────────────────────────────────────
  /** The view around places: a lone one at a walk's width, two with room. */
  function fit(places = [...dots.values()].map((d) => latLonOf(d.point))) {
    const list = places.filter(Boolean);
    if (!list.length) return;
    routesFitted = false;
    ensureOrigin(list[0]);
    const pts = list.map(worldOf);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const lat = list[0].lat;
    const minW = DOT_VIEW_M * unitsPerMeter(lat);
    const w0 = Math.max(Math.max(...xs) - Math.min(...xs), 1);
    const h0 = Math.max(Math.max(...ys) - Math.min(...ys), 1);
    const b = box();
    const aspect = b.width > 0 ? b.height / b.width : 0.75;
    const w = Math.max(minW, w0 * 1.4, (h0 * 1.4) / aspect);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    setView({ x: cx - w / 2, y: cy - (w * aspect) / 2, w, h: w * aspect });
  }

  /** The cover's box in world units: its corner, width and height. */
  function coverBox() {
    const [cx, cy] = worldOf(cover.center);
    const u = unitsPerMeter(cover.center.lat);
    const w = cover.widthM * u;
    const h = cover.heightM * u;
    return { x: cx - w / 2, y: cy - h / 2, w, h, u };
  }

  /**
   * The frame of the ground the map covers, the ground outside it dimmed
   * (a ring far wider than any view, the frame its hole), and the lines
   * where the plates are cut. North is up on both, as the draft has it.
   */
  function drawCover() {
    coverLayer.replaceChildren();
    if (!cover || !origin) return;
    const { x, y, w, h, u } = coverBox();
    const far = UNITS * FAR_TILES;
    const [fx, fy] = [x + w / 2 - far, y + h / 2 - far];
    coverLayer.append(
      svgEl('path', {
        class: 'map-review-outside',
        'fill-rule': 'evenodd',
        d: `M${fx} ${fy}h${2 * far}v${2 * far}h${-2 * far}Z M${x} ${y}h${w}v${h}h${-w}Z`,
      })
    );
    for (const m of cover.seams.x) {
      const at = x + m * u;
      coverLayer.append(
        svgEl('line', {
          class: 'map-review-cut',
          x1: at,
          y1: y,
          x2: at,
          y2: y + h,
        })
      );
    }
    for (const m of cover.seams.y) {
      const at = y + m * u;
      coverLayer.append(
        svgEl('line', {
          class: 'map-review-cut',
          x1: x,
          y1: at,
          x2: x + w,
          y2: at,
        })
      );
    }
    coverLayer.append(
      svgEl('rect', { class: 'map-review-frame', x, y, width: w, height: h })
    );
  }

  /** The margin round the frame on a side of the map this long, in pixels. */
  const frameMargin = (side, pin) =>
    Math.max(pin, Math.min(ROUTE_MARGIN_PX, side * FRAME_MARGIN_SHARE));

  /** Whether the frame stands on the picture with its pin's room round it. */
  function frameStandsWhole() {
    if (!(cover && view)) return true;
    const b = box();
    const s = b.width / view.w;
    const { x, y, w, h } = coverBox();
    const room = [
      [(y - view.y) * s, PIN_ABOVE_PX],
      [b.height - (y + h - view.y) * s, PIN_ABOVE_PX],
      [(x - view.x) * s, PIN_AROUND_PX],
      [b.width - (x + w - view.x) * s, PIN_AROUND_PX],
    ];
    return room.every(([has, needs]) => has >= needs - 0.5);
  }

  /** The view around the frame, fitRoutes' margin round it, less if short. */
  function fitCover() {
    if (!cover) return;
    ensureOrigin(cover.center);
    const { x, y, w: w0, h: h0 } = coverBox();
    const b = box();
    const aspect = b.width > 0 ? b.height / b.width : 0.75;
    const bw = b.width || 1;
    const bh = b.height || 1;
    const keepW = Math.max(0.2, 1 - (2 * frameMargin(bw, PIN_AROUND_PX)) / bw);
    const keepH = Math.max(0.2, 1 - (2 * frameMargin(bh, PIN_ABOVE_PX)) / bh);
    const w = Math.max(w0 / keepW, h0 / keepH / aspect);
    const cx = x + w0 / 2;
    const cy = y + h0 / 2;
    setView({ x: cx - w / 2, y: cy - (w * aspect) / 2, w, h: w * aspect });
    routesFitted = false;
    coverFitted = true;
    onlyFrameMoved = false;
  }

  /** The view around the routes and the dots, closer than around a lone dot. */
  function fitRoutes() {
    const list = [
      ...routes.flatMap((r) => r.points),
      ...[...dots.values()].map((d) => latLonOf(d.point)),
    ];
    if (!list.length) return;
    ensureOrigin(list[0]);
    const pts = list.map(worldOf);
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const b = box();
    const aspect = b.width > 0 ? b.height / b.width : 0.75;
    const w0 = Math.max(...xs) - Math.min(...xs);
    const h0 = Math.max(...ys) - Math.min(...ys);
    // A margin of a dot's target and a pin's head on each side, in screen
    // pixels, so the dots stand whole even on a short map.
    const keepW = Math.max(0.2, 1 - (2 * ROUTE_MARGIN_PX) / (b.width || 1));
    const keepH = Math.max(0.2, 1 - (2 * ROUTE_MARGIN_PX) / (b.height || 1));
    const w = Math.max(
      ROUTE_VIEW_M * unitsPerMeter(list[0].lat),
      w0 / keepW,
      h0 / keepH / aspect
    );
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    setView({ x: cx - w / 2, y: cy - (w * aspect) / 2, w, h: w * aspect });
    routesFitted = true;
  }

  // ── Tools ──────────────────────────────────────────────────────────────
  function setTool(next) {
    tool = next;
    root.dataset.tool = next;
    for (const [key, b] of toolButtons) {
      b.setAttribute('aria-pressed', String(key === next));
    }
    if (next.startsWith('place-')) say(S.placeNext(dotName(next.slice(6))));
    if (next === 'frame') say(S.frameNext);
    syncDescription();
  }

  /** Move frame and Center stand while the frame has the address in it. */
  function syncFrameTool() {
    const on = Boolean(cover?.spot);
    toolButtons.get('frame').hidden = !on;
    centerBtn.hidden = !on;
    if (!on && tool === 'frame') setTool('select');
  }

  /**
   * Asks for the address at this spot in the frame; says where it stands
   * now, or that the frame went only as far as the cone stays on the map.
   */
  function frameTo(spot, { quiet = false } = {}) {
    // The person moves the frame: the view stays still under it, so the
    // address stays where it is on the screen too.
    onlyFrameMoved = coverFitted || onlyFrameMoved;
    coverFitted = false;
    const answer = onFrame(spot);
    if (quiet || !cover?.spot) return answer;
    say(answer?.held ? S.frameEdge : S.spot(cover.spot.fx, cover.spot.fy));
    return answer;
  }
  centerBtn.addEventListener('click', () => frameTo({ fx: 0.5, fy: 0.5 }));
  for (const [key, b] of toolButtons) {
    b.addEventListener('click', () => setTool(tool === key ? 'select' : key));
  }
  fitBtn.addEventListener('click', () => (cover ? fitCover() : fit()));
  zoomInBtn.addEventListener('click', () =>
    moveView(zoomedView(view, ZOOM_STEP))
  );
  zoomOutBtn.addEventListener('click', () =>
    moveView(zoomedView(view, 1 / ZOOM_STEP))
  );

  // ── The pointer ────────────────────────────────────────────────────────
  const pinch = createPinch({
    getView: () => view,
    setView: moveView,
    getBox: () => box(),
    getNatural: () => null,
  });
  const toWorld = (event) => {
    const p = clientToViewBox(box(), view, event.clientX, event.clientY);
    return [p.x, p.y];
  };
  const dotOf = (target) =>
    target?.closest?.('[data-dot]')?.dataset.dot || null;
  const routeOf = (target) => {
    const key = target?.closest?.('[data-route]')?.dataset.route;
    return key === undefined ? -1 : Number(key);
  };

  svg.addEventListener('pointerdown', (event) => {
    if (!view) return;
    if (pinch.down(event)) {
      drag = null;
      return;
    }
    const onDot = tool === 'select' ? dotOf(event.target) : null;
    const frameDrag =
      tool === 'frame' && cover?.spot
        ? { spot: { ...cover.spot }, at: toWorld(event), size: coverBox() }
        : null;
    drag = {
      frame: frameDrag,
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      start: view,
      dot: onDot,
      route: tool === 'select' && !onDot ? routeOf(event.target) : -1,
      moved: false,
    };
    svg.setPointerCapture?.(event.pointerId);
  });
  svg.addEventListener('pointermove', (event) => {
    if (pinch.move(event)) return;
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < PAN_MIN_PX) return;
    drag.moved = true;
    if (drag.frame) {
      const [x, y] = toWorld(event);
      const { spot, at, size } = drag.frame;
      drag.held = Boolean(
        frameTo(
          {
            fx: spot.fx - (x - at[0]) / size.w,
            fy: spot.fy - (y - at[1]) / size.h,
          },
          { quiet: true }
        )?.held
      );
    } else if (drag.dot) {
      dots.get(drag.dot).point = toWorld(event);
      highlighted = drag.dot;
      placeDots();
    } else {
      moveView(viewAfterDrag(drag.start, box(), dx, dy));
    }
  });
  const endPointer = (event) => {
    pinch.up(event);
    if (!drag || drag.id !== event.pointerId) return;
    const was = drag;
    drag = null;
    if (was.frame) {
      if (was.moved && cover?.spot) {
        say(was.held ? S.frameEdge : S.spot(cover.spot.fx, cover.spot.fy));
      }
      return;
    }
    if (was.dot && was.moved) {
      moveDot(was.dot, dots.get(was.dot).point);
      return;
    }
    if (!was.moved && was.route >= 0) {
      onRoute(was.route);
      return;
    }
    if (!was.moved && tool.startsWith('place-')) {
      const which = tool.slice(6);
      highlighted = which;
      moveDot(which, toWorld(event));
      setTool('select');
    }
  };
  svg.addEventListener('pointerup', endPointer);
  svg.addEventListener('pointercancel', (event) => {
    pinch.up(event);
    drag = null;
  });
  svg.addEventListener(
    'wheel',
    (event) => {
      if (!view) return;
      event.preventDefault();
      const [x, y] = toWorld(event);
      moveView(
        zoomedView(view, event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, { x, y })
      );
    },
    { passive: false }
  );

  // ── The keyboard ───────────────────────────────────────────────────────
  // The dots, then the routes' labels while they show.
  const placed = () => [
    ...dotKeys
      .filter((k) => dots.has(k))
      .map((k) => ({
        key: k,
        interior: { x: dots.get(k).point[0], y: dots.get(k).point[1] },
      })),
    ...routes
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => r.node && !r.off)
      .map(({ r, i }) => ({
        key: routeKey(i),
        interior: { x: r.at[0], y: r.at[1] },
      })),
  ];
  function reach(which) {
    highlighted = which;
    placeDots();
    const i = routeIndex(which);
    if (i >= 0) {
      say(S.routeSaid(routes[i].said, i === routeChosen));
      return;
    }
    const dot = dots.get(which);
    say(S.dotSaid(dotName(which), dot.words));
  }
  svg.addEventListener('blur', () => {
    blurredAt = performance.now();
    syncDescription();
  });
  // Back before the wait is over: the description as it now is, at once.
  svg.addEventListener('focus', () => {
    if (describeLater === null) return;
    clearTimeout(describeLater);
    describeLater = null;
    where.textContent = said.textContent;
    help.textContent = helpText();
  });

  svg.addEventListener('keydown', (event) => {
    if (!view) return;
    const dir = ARROW_WALKS[event.key];
    if (carry) {
      if (dir) {
        event.preventDefault();
        const step = view.w * CARRY_SHARE * (event.shiftKey ? 5 : 1);
        const dot = dots.get(carry.which);
        dot.point = [
          dot.point[0] + (dir === 'left' ? -step : dir === 'right' ? step : 0),
          dot.point[1] + (dir === 'up' ? -step : dir === 'down' ? step : 0),
        ];
        placeDots();
        return;
      }
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        const which = carry.which;
        carry = null;
        moveDot(which, dots.get(which).point);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        const which = carry.which;
        dots.get(which).point = carry.from;
        carry = null;
        placeDots();
        say(S.dotBack(dotName(which)));
      }
      return;
    }
    if (dir && !event.shiftKey && tool === 'frame' && cover?.spot) {
      event.preventDefault();
      // The frame moves a tenth that way; the address, the other way in it.
      const [dx, dy] = ARROW_PANS[event.key];
      frameTo({ fx: cover.spot.fx - dx, fy: cover.spot.fy - dy });
      return;
    }
    if (dir && (event.shiftKey || tool === 'hand')) {
      event.preventDefault();
      moveView(pannedView(view, ...ARROW_PANS[event.key]));
      return;
    }
    if (dir) {
      event.preventDefault();
      const list = placed();
      const next = highlighted
        ? nearestInDirection(list, highlighted, dir)
        : (list[0]?.key ?? null);
      if (next) reach(next);
      return;
    }
    if ((event.key === 'Home' || event.key === 'End') && placed().length) {
      event.preventDefault();
      const list = placed();
      reach(event.key === 'Home' ? list[0].key : list[list.length - 1].key);
      return;
    }
    const onRouteKey = routeIndex(highlighted);
    if ((event.key === ' ' || event.key === 'Enter') && onRouteKey >= 0) {
      event.preventDefault();
      onRoute(onRouteKey);
      return;
    }
    if (event.key === ' ' && highlighted && dots.has(highlighted)) {
      event.preventDefault();
      carry = { which: highlighted, from: [...dots.get(highlighted).point] };
      placeDots();
    }
  });

  // A new size for the picture keeps its middle and its zoom. One that moved
  // only its foot (the band above the messages bar, which arrives with the
  // first render, often mid-drag) keeps the top too, so nothing on the map
  // moves under the person; a pan under way keeps it from its press on.
  let laidOut = null;
  const resize =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => {
          const was = laidOut;
          laidOut = box();
          if (!(view && shown)) return;
          if (onlyFootMoved(was, laidOut)) {
            const tall = (v) => ({
              ...v,
              h: v.w * (laidOut.height / laidOut.width),
            });
            if (drag?.start) drag.start = tall(drag.start);
            setView(tall(view));
            // On a short map the band arriving after the fit can leave the
            // frame's foot under the credit: a frame nobody has moved is
            // then fitted again, once.
            if (coverFitted && !drag && !frameStandsWhole()) fitCover();
          } else {
            refitOrKeep();
          }
        })
      : null;
  resize?.observe(svg);

  refreshSaid();
  showNote(S.empty);

  return {
    el: root,
    title,
    picture: svg,
    show() {
      shown = true;
      host.hidden = false;
      host.classList.remove('hidden');
      // The 3D view's pills fade while the map owns the area, as they do
      // for the drawing editor: they speak of the model behind it.
      host.closest('.preview-canvas-section')?.classList.add('has-map-review');
      requestAnimationFrame(() => {
        if (shown) footWatch.watch();
      });
      if (view) refitOrKeep();
      else if (dots.size) fit();
    },
    hide() {
      shown = false;
      host.hidden = true;
      host.classList.add('hidden');
      host
        .closest('.preview-canvas-section')
        ?.classList.remove('has-map-review');
      footWatch.unwatch();
    },
    isShown: () => shown,
    /**
     * The walks to draw: each with its points, what is said of it and its
     * label; the chosen one; and whether the others show (the routes step)
     * or the chosen one alone (the steps after it). An empty list clears.
     *
     * @param {Array<{points: Array<{lat: number, lon: number}>, said: string, via: string|null, lengthM: number}>} list
     * @param {number} chosen
     * @param {{all?: boolean, fit?: boolean}} [options] - fit: the view
     *   moves to the routes
     */
    setRoutes(list, chosen, { all = true, fit: fitThem = false } = {}) {
      routes = list.map((r) => ({ ...r }));
      routeChosen = chosen;
      routesAll = all;
      if (routeIndex(highlighted) >= 0) highlighted = null;
      setHelp();
      drawRoutes();
      if (fitThem && routes.length) fitRoutes();
    },
    /**
     * The ground the map will cover: framed, the ground outside it dimmed,
     * the plates' cut lines across it (meters from its west and north
     * edges), and said in the line under the map. Null takes it away.
     *
     * @param {{center: {lat: number, lon: number}, widthM: number, heightM: number, seams: {x: number[], y: number[]}, plates: number, spot?: {fx: number, fy: number}|null}|null} next - spot: a place map's address in the frame, as shares of its width and height
     * @param {{fit?: boolean}} [options] - fit: the view moves to the frame;
     *   a view still fitted to the last frame follows the new one
     */
    setCover(next, { fit: fitIt = false } = {}) {
      cover = next;
      if (!cover) {
        coverFitted = false;
        onlyFrameMoved = false;
      }
      drawCover();
      syncFrameTool();
      refreshSaid();
      if (cover && (fitIt || coverFitted)) fitCover();
    },
    /** A dot from a search, with the words that name it; null takes it off. */
    setDot(which, place, words) {
      setDot(which, place, words);
      if (place && !view && shown) fit();
    },
    fit,
    /** Where a dot stands now, or null. */
    dot(which) {
      const d = dots.get(which);
      if (!d) return null;
      return { ...latLonOf(d.point), words: d.words, name: d.name };
    },
    /**
     * The named things on the loaded map that match words typed, as places
     * a search lists: what each is, its name, a point in it.
     */
    findNames(query) {
      if (!origin) return [];
      return namesMatching(drawings(), query).map((m) => ({
        ...latLonOf(m.point),
        name: m.name,
        what: FOUND_AS[m.cls] || 'place',
      }));
    },
    /** The tool that places a dot, by the dot's name ('start', ...). */
    toolName: (which) => S.place[which] || null,
    /** The view in world units from the origin (for tests and the routes). */
    view: () => view && { ...view },
    /** Where a place stands on the screen, in client pixels; null with no view. */
    clientOf({ lat, lon }) {
      if (!view || !origin) return null;
      const [x, y] = worldOf({ lat, lon });
      const b = box();
      const scale = b.width / view.w;
      return {
        x: b.left + (x - view.x) * scale,
        y: b.top + (y - view.y) * scale,
      };
    },
    tool: () => tool,
    destroy() {
      resize?.disconnect();
      toggleWatch.disconnect();
      clearTimeout(labelTimer);
      clearTimeout(describeLater);
      footWatch.unwatch();
      host.removeAttribute('aria-labelledby');
      root.remove();
    },
  };
}
