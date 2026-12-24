/**
 * The Tactile Map Designer panel: the print bed, the plates and the plate
 * picker, above the Tactile Map tile's controls.
 *
 * Manifest-driven, like the braille panel: a `tactileMap` block in the
 * tile's manifest names the parameters this panel writes, and
 * file-handler.js mounts it after the parameter UI renders. The panel keeps
 * the map plan, cuts it into plates for the bed a person picks, says in one
 * sentence how many plates there are, and writes the chosen plate's levels
 * file and size into the tile's parameters, so the preview and the export
 * show that plate. Whole map shows everything at once.
 *
 * The levels file reaches the tile through the file control's own input (a
 * File handed to it, as if chosen), because a file input takes no plain
 * value; the sizes go through setParameterValue like any other control.
 *
 * Render every plate and download walks the plates in order, renders each
 * through the app's export path (the render controller the preview
 * controller holds, with the project's files: one engine, one render at a
 * time) with the parameter set the plate radio would write, and offers one
 * archive: a mesh per plate, the plan, a levels file per plate and a
 * README. The panel's own selection and the preview are not touched, so
 * there is nothing to restore after the loop. Cancel stops after the plate
 * under way; a failed plate stops the loop with its message.
 *
 * Edit drawing as a map opens the drawing editor in its map purpose on the
 * picture the tile's file control holds (a drawing a person chose through
 * that control: SVG, DXF, or a photo it traced), with a Class menu on every
 * shape; Apply classes hands the shapes back and planFromRegions turns them
 * into this panel's plan at the width the Drawing width control says, so
 * the summary, the plates and the levels file follow. The drawing is kept
 * here once seen, because the levels file this panel writes replaces it in
 * the control, and the door reopens on the drawing with the classes last
 * applied.
 *
 * @license GPL-3.0-or-later
 */

import { stateManager } from '../state.js';
import {
  setDesignFitBoxMm,
  setMapDrawingSizer,
  setPanelWritten,
  setParameterValue,
} from '../ui-generator.js';
import {
  cutZones,
  keepClear,
  keptClearNote,
  NORTH_ARROW_COLUMN_MM,
  northZones,
  zonesCover,
} from './keep-clear.js';
import {
  announce,
  announceChange,
  announceError,
  withdrawAnnouncement,
} from '../announcer.js';
import { dataUrlToText } from '../svg-text-encoding.js';
import { WAITING_TITLE, sampleStationPlan, waitingPlan } from './plan.js';
import {
  ISSUES_URL,
  MAP_TYPES,
  MAP_TYPE_QUESTION,
  PROTOTYPE_NOTE,
  WORKFLOW_STRINGS,
  mapType,
} from './map-types.js';
import { STEP_STRINGS, createSteps } from './steps.js';
import { ROUTE_STRINGS, createRouteOptions } from './route-options.js';
import {
  holdPrimaryAction,
  releasePrimaryAction,
  hideHoldNote,
} from '../primary-action-hold.js';
import {
  drawingBox,
  filledOutlines,
  planFromRegions,
  regionsAsDrawn,
  scaleFromWidth,
  scaleSentence,
  withRealWidth,
} from './plan-from-drawing.js';
import {
  CHANNEL_CUTS,
  DEFAULT_SETTINGS,
  buildLevelRings,
  featureLevel,
  levelsSvgFromRings,
  pointRings,
  pointSizeMm,
  settingsForSet,
} from './levels-svg.js';
import { keyFor, keySentence, keyText } from './map-key.js';
import { ownClassesOf } from './map-classes.js';
import { numberNamed, withoutNumbers } from './map-numbers.js';
import { keyLabel, keyPieces, keyRows, KEY_LETTER_MM } from './key-layout.js';
import { join3mf, joinStl, layKeyOnBeds } from './key-beds.js';
import {
  channelLengthMm,
  labelPlan,
  numberChannel,
  numberLabel,
} from './map-labels.js';
import {
  CONE_CUT_SENTENCE,
  KEY_ONLY_SENTENCE,
  LABEL_STYLES,
  NO_LABELS,
  startingLabels,
  WEDGE_PLACES,
  bandPlan,
  crossesSeam,
  leadRows,
  leadWidths,
  moveMarks,
  numeralRows,
  plateMarks,
  wedgeDials,
  wedgeRows,
} from './identifiers.js';
import { TAPE_GRADES, TapeMeasure } from './tape-cells.js';
import {
  mapPaperSvg,
  channelBoxes,
  moveTexts,
  paperChannels,
  paperColors,
  paperTexts,
  spreadTexts,
  paperWords,
  shiftTexts,
} from './map-paper.js';
import { PAPER_SIZES, mapPdf } from './map-pdf.js';
import { svgToDataUrl } from '../svg-text-encoding.js';
import {
  BED_PRESETS,
  ID_STYLES,
  PLATE_MIN_MM,
  clearOfCuts,
  isTitleId,
  planPlates,
  plateLevelsSvg,
  titleLabel,
} from './plate-tiling.js';
import {
  MARGIN_MM,
  TITLE_PLACEMENTS,
  plateRows,
  rowsText,
  sheetForSize,
  sheetOnBed,
  shiftRings,
  titleRows,
  trimFace,
} from './sheet.js';
import {
  BUILT_IN_SETS,
  DESTINATION_CONE_MM,
  activeSet,
  activeSetKey,
  ownLibrary,
  standInsFor,
  loadSymbolLibraryFile,
  setActiveSet,
  setLibrary,
} from './symbol-library.js';
import { centerWith, projectLatLon } from './osm-geometry.js';
import { waitForClearPage } from '../save-question.js';
import {
  ADDRESS_STRINGS,
  BIG_BYTES,
  DETAIL_START,
  createAddressSection,
  failedSentence,
  partDidNotLoad,
} from './address-section.js';
import { applyDetail, judgeSymbols, switchesFor } from './detail-levels.js';
import {
  EMPTY_RINGS,
  ENGINE_ESTIMATE_SENTENCE,
  PDF_NAME,
  archiveEntries,
  coneRows,
  levelHeights,
  mapAbout as aboutLines,
  mm,
  plateGridSvg,
  plateParameterSets,
  plateRoles,
  readmeText,
  tapeSentence,
  titlePlateSets,
} from './plate-export.js';
import {
  OUTPUT_FORMATS,
  downloadFile,
  handedOver,
  projectStem,
} from '../download.js';
import {
  DRAWING_FIELDS,
  changeWords,
  putWork,
  takeWork,
} from './map-history.js';

const DEBOUNCE_MS = 350;
const CUSTOM_MIN_MM = 100;
const CUSTOM_MAX_MM = 600;
const SOURCE = 'tactile-map';
/** The model's sheet: the size typed holds to it (map_width_mm, map_height_mm). */
const SIZE_RANGE_MM = Object.freeze({
  min: { w: 100, h: 75 },
  max: { w: 600, h: 450 },
});

/** The words of the map's size: Map width and Map height, and what they give. */
export const SIZE_STRINGS = Object.freeze({
  /** A11Y: the fields' group. */
  legend: 'Map size',
  width: 'Map width (mm)',
  height: 'Map height (mm)',
  /** A11Y: the fields' description: what the size measures, and its range. */
  help: (min, max) =>
    `The whole printed map, its title and margin included: ${min.w} x ${min.h} to ${max.w} x ${max.h} mm.`,
  /** Shown under the fields: the size, its scale, and the bed's plates. */
  result: ({ w, h, ratio, symbolM, bed, plates, plateW, plateH }) =>
    `${w} x ${h} mm, about 1:${ratio.toLocaleString('en-US')}: a 10 mm symbol stands for ${symbolM} m. ` +
    (plates === 1
      ? `On a ${bed.w} x ${bed.d} mm bed: one plate.`
      : `On a ${bed.w} x ${bed.d} mm bed: ${plates} plates of ${plateW} x ${plateH} mm.`),
  /** A11Y: shown and said when a size under the least is raised to it. */
  least: (min) =>
    `At least ${min.w} x ${min.h} mm for this map's title and margin.`,
});

/**
 * A11Y: Check and print's first sentence, by where the bed was chosen: in
 * the step itself for a drawing, beside the size for a place or route map.
 */
export const PLATES_INTRO = Object.freeze({
  here: 'Pick your printer’s bed and the map splits into equal plates. Choose a plate to preview and export it; Whole map shows everything at once.',
  sized: (step) =>
    `The map splits into equal plates for the print bed chosen in step ${step}. Choose a plate to preview and export it; Whole map shows everything at once.`,
});

/** How long the routes wait after a dot moves before they are found again. */
const ROUTES_WAIT_MS = 400;
/** A map from a drawing: the door's own step, and the Apply classes step. */
const DOOR_HOME_STEP = 2;
const APPLY_STEP = 3;
const PLATE_TIMEOUT_MS = 60_000;
const PACKING = 'Packing the zip.';
const ENGINE_NOT_READY =
  'The OpenSCAD engine has not initialized yet. Please wait or refresh the page.';
/** A11Y: the note under Braille on tape while the translator measures the labels. */
export const MEASURING_TAPE = 'Measuring the braille labels';
/**
 * A11Y: the warning when the channels are cut through on a plate printed
 * whole, where no board lies under the tape.
 */
export const THROUGH_ALL_PRINTED_WARNING =
  'Cut-through channels leave nothing under the tape on an All printed plate; choose Thin plates for a backing board, or a recess.';
/** A11Y: said once when the Alt View comes on with this panel mounted. */
export const ALT_VIEW_SENTENCE =
  'The Tactile Map Designer is not available in the Alt View. Its controls return when the Alt View is off.';
/** A11Y: the name of the folded warnings list, its count first. */
export const WARNINGS_TITLE = (n) => (n === 1 ? '1 warning' : `${n} warnings`);
/** A11Y: said when the paper could not be laid on the plate. */
export const PAPER_FAILED = (why) => `The map paper could not be drawn: ${why}`;
/**
 * The paper lies this far under the plate's underside: a sheet under a
 * print, covered until the model is switched off. On the plate it would
 * fight the raised faces for depth: the preview's depth buffer cannot tell
 * surfaces half a millimeter apart on a 480 mm plate (MEASURED).
 */
const PAPER_GAP_MM = 2;

/** The destination cone stands wholly on the map, this far in from its edge. */
const CONE_EDGE_CLEAR_MM = 3;
/** From the cone's middle to an edge, or to a cut between plates. */
const CONE_CLEAR_MM = DESTINATION_CONE_MM / 2 + CONE_EDGE_CLEAR_MM;
/** The place in the middle of the frame, as a new place starts. */
const FRAME_MIDDLE = Object.freeze({ fx: 0.5, fy: 0.5 });

let panel = null;

/** The classes of a drawing's shapes, by the shape's place in the drawing. */
const classesOf = (regions) =>
  Object.fromEntries(regions.map((r) => [r.index, r.class]));

/**
 * A render through the app's export path: the render controller the
 * preview controller holds, the project's files and libraries, the format
 * asked for, and a time limit per plate.
 *
 * @param {Function|undefined} getController - Returns the AutoPreviewController, or null
 * @returns {(parameters: Object, options: {format: string, timeoutMs: number}) => Promise<ArrayBuffer|Uint8Array>}
 */
/** A key plate's id: 'key', or 'key-1' and on when the key takes several. */
const isKeyId = (id) => /^key(-\d+)?$/.test(String(id));

/** A control of the model's set by this panel, which is no step for Undo. */
function setOwnParameter(name, value) {
  return stateManager.quietly(() => setParameterValue(name, value));
}

function renderThroughEngine(getController) {
  return (parameters, { format, timeoutMs }) => {
    const controller = getController?.();
    const engine = controller?.renderController;
    const state = stateManager.getState();
    if (!engine || !state.uploadedFile?.content) {
      return Promise.reject(new Error(ENGINE_NOT_READY));
    }
    return engine
      .renderFull(state.uploadedFile.content, parameters, {
        outputFormat: format,
        timeoutMs,
        paramTypes: state.paramTypes || {},
        files: state.projectFiles,
        mainFile: state.mainFilePath,
        libraries: controller.enabledLibraries || [],
      })
      .then((result) => result.data || result.stl);
  };
}

/**
 * Hand the tile's file control a file, as if a person had chosen it.
 *
 * @param {string} paramName
 * @param {string} fileName
 * @param {string} svgText
 * @param {boolean} [keepName] - the control goes on naming the person's file
 * @returns {boolean} Whether the control took it
 */
export function setFileThroughControl(
  paramName,
  fileName,
  svgText,
  keepName = false
) {
  const input = document.getElementById(`param-${paramName}`);
  if (
    !input ||
    typeof DataTransfer === 'undefined' ||
    typeof File === 'undefined'
  ) {
    return false;
  }
  const transfer = new DataTransfer();
  transfer.items.add(new File([svgText], fileName, { type: 'image/svg+xml' }));
  input.files = transfer.files;
  input.dataset.forgeFromHost = '1';
  if (keepName) input.dataset.forgeKeepName = '1';
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

/**
 * The drawing editor the app shares: the one the file control built on the
 * surface element, or one built here the same way, left on the element
 * for the control to find (it closes whatever it finds before building its
 * own, and this panel never keeps a reference past one opening).
 *
 * @returns {Promise<object|null>} null on a page with no surface element
 */
async function sharedDrawingEditor() {
  const surfaceEl = document.getElementById('drawingEditorSurface');
  if (!surfaceEl) return null;
  if (surfaceEl.__forgeDrawingEditor) return surfaceEl.__forgeDrawingEditor;
  const { createDrawingEditor } = await import('../drawing-editor/surface.js');
  if (surfaceEl.__forgeDrawingEditor) return surfaceEl.__forgeDrawingEditor;
  const editor = createDrawingEditor({
    surfaceEl,
    announce: announceChange,
    onOpen: () => window.dispatchEvent(new CustomEvent('drawing-editor:open')),
    onClose: () =>
      window.dispatchEvent(new CustomEvent('drawing-editor:close')),
    onViewChange: (view, host) =>
      window.dispatchEvent(
        new CustomEvent('drawing-editor:view', { detail: { view, host } })
      ),
  });
  surfaceEl.__forgeDrawingEditor = editor;
  return editor;
}

/**
 * Focus back on the button that opened the drawing editor, as the editor
 * closes over the preview, which keeps no focus of its own to return.
 */
function backTo(button) {
  if (button?.isConnected && !button.disabled) button.focus();
}

/** Where a draft is of: its place and a walk's end, or the file it came from. */
function placeKeyOf(osm) {
  return JSON.stringify({
    at: osm?.place ? [osm.place.lat, osm.place.lon] : null,
    to: osm?.to ? [osm.to.lat, osm.to.lon] : null,
    file: osm?.source === 'file' ? (osm.bytes ?? null) : null,
  });
}

/** The ground a plan's millimeters stand for: its size, center and scale. */
function groundKeyOf(plan) {
  return JSON.stringify({
    size: plan?.size ?? null,
    geo: plan?.meta?.geo ?? null,
  });
}

/** Whether an SVG is a levels file this panel wrote, by its groups. */
function isLevelsFile(svg) {
  return /<g id="level1"/.test(svg) && /<g id="channels"/.test(svg);
}

/**
 * Mount the panel for a tile whose manifest declares `tactileMap`.
 *
 * @param {{ mapFileParam: string, widthParam: string, heightParam: string, plateIdParam?: string }} config
 * @param {{ plan?: object, setFile?: Function, bedKey?: string, idStyle?: string, labels?: string, getAutoPreviewController?: Function, render?: Function, download?: Function, getEditor?: Function }} [options]
 *   `render(parameters, { format, timeoutMs })` and `download(bytes, name,
 *   format)` stand in for the engine and the file save in a test;
 *   `getEditor()` resolves to the drawing editor the door opens.
 */
/**
 * Whether a map from a drawing set the tile's north cue to None. Kept here,
 * not on a panel, so a panel built again (a project opened again) still
 * gives the arrow back when another type is chosen.
 */
let cueSetForDrawing = false;

export function initMapPanel(config, options = {}) {
  destroyMapPanel();
  panel = new MapPanel(config, options);
  panel.mount();
}

/** Remove the panel. */
export function destroyMapPanel() {
  if (panel) {
    panel.destroy();
    panel = null;
  }
}

/** @returns {boolean} Whether the panel is mounted (for tests) */
export function isMapPanelActive() {
  return panel !== null;
}

/** @returns {object|null} The place picked in the address section (for tests) */
export function getMapPlace() {
  return panel?.place ?? null;
}

/** @returns {object|null} The map data last pulled or loaded (for tests) */
export function getMapData() {
  return panel?.osm ?? null;
}

/** @returns {object|null} The panel's plan (for tests) */
export function getMapPlan() {
  return panel?.plan ?? null;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

class MapPanel {
  constructor(config, options) {
    this.config = config;
    // The map type the card or the link chose; none opens the chooser.
    this.mapType = mapType(config.type)?.key ?? null;
    this.lastType = this.mapType;
    // The type's numbered steps (see arrange()) and the parts they hold;
    // the step on show, null on the type chooser.
    this.steps = null;
    this.stepShown = null;
    this.destroyed = false;
    this.parts = {};
    // The review map (review-map.js) once made, the one being made, and the
    // places its dots were last set from.
    this.review = null;
    this.reviewMaking = null;
    this.lastDots = {};
    // A route map's walks to choose from (route-options.js): the list, the
    // walks, the one chosen, what they were found for (both places and the
    // steps choice), where the finding stands, and the finding under way.
    this.routeList = null;
    /** The sentence said when the map of the area could not be made. */
    this.reviewFailure = null;
    /** The size step's line when its code did not load. */
    this.sizeFailure = null;
    this.routes = [];
    this.routeChosen = 0;
    this.routesFor = null;
    this.routesState = 'idle';
    this.routesRun = 0;
    this.routesTimer = null;
    // The walks the review map last fitted its view to.
    this.routesFitted = null;
    this.plan = options.plan || sampleStationPlan();
    this.setFile = options.setFile || setFileThroughControl;
    this.bedKey = options.bedKey || BED_PRESETS[0].key;
    // The map's size, the whole printed sheet (a route map's size step, a
    // place map's second step): the one typed, else the one its draft fits;
    // and the walk and its area that fit is measured on.
    this.typedSize = null;
    this.fittedSize = null;
    this.fitWalk = null;
    this.custom = { w: 256, d: 256 };
    this.plate = 'whole';
    this.idStyle = ID_STYLES.some((s) => s.key === options.idStyle)
      ? options.idStyle
      : ID_STYLES[0].key;
    // What a place's number is made of, on the map and in the key: the
    // Labels switch, at its start for the map's type until a person sets it.
    this.labelsSet = LABEL_STYLES.some((w) => w.key === options.labels);
    this.labelStyle = this.labelsSet
      ? options.labels
      : startingLabels(this.mapType);
    // Where a wedge goes when its place has no room by the usual rules: the
    // margin, or over the lines and edges on its place.
    this.wedgePlace = WEDGE_PLACES.some((w) => w.key === options.wedgePlace)
      ? options.wedgePlace
      : WEDGE_PLACES[0].key;
    // Each side of the band no narrower than the numbers standing there.
    this.bandNeeds = {};
    // The north arrow's own column at the right, when it would stand on the map.
    this.arrowColumnMm = 0;
    // The labels' tape: the grade (uncontracted first) and the translator's
    // measure of the texts, a stand-in translator in tests.
    this.tapeGrade = TAPE_GRADES[0].key;
    this.tape = new TapeMeasure(options.translate);
    this.measuring = null;
    // An engine that failed is not asked again until the grade changes.
    this.tapeStopped = false;
    // How the channels are cut: a recess with a floor, or right through.
    this.channelCut = CHANNEL_CUTS[0].key;
    // The sheet: the band around the face and where the title stands.
    this.marginMm = MARGIN_MM.start;
    this.titlePlacement = TITLE_PLACEMENTS[0].key;
    // No map starts trimmed: a drawing is the size its maker gave it and
    // offers the switch; a place or route map prints at the size set.
    this.trim = false;
    this.view = {
      face: { w: this.plan.size.w, h: this.plan.size.h },
      offset: [0, 0],
      trimmed: false,
    };
    // The face a draft is drawn on, before any orientation swaps it.
    this.baseSize = { w: this.plan.size.w, h: this.plan.size.h };
    this.render =
      options.render || renderThroughEngine(options.getAutoPreviewController);
    this.download = options.download || downloadFile;
    this.getEditor = options.getEditor || sharedDrawingEditor;
    // The map paper: the plate shown, drawn flat with its names, laid on
    // the preview's reference overlay while the checkbox says so.
    this.getController = options.getAutoPreviewController || null;
    // What a saved project or a draft kept of its map (see keptWork()).
    this.kept = options.kept || null;
    // The preview's display options, whose model switch step 5 shows beside
    // the paper's: null until the app has made them.
    this.getDisplayOptions = options.getDisplayOptions || null;
    this.showPaper = options.showPaper !== false;
    this.paper = null;
    this.paperShown = false;
    this.paperToken = 0;
    // The PDF's paper, Letter unless chosen.
    this.paperSize = PAPER_SIZES.some((p) => p.key === options.paperSize)
      ? options.paperSize
      : PAPER_SIZES[0].key;
    // The address section: its geocoder (a test's stub, else the lazy
    // chunk loaded on the first press) and the place last picked.
    this.searchPlaces = options.searchPlaces || null;
    this.planJourneys = options.planJourneys || null;
    this.transitPlanner = null;
    this.pullArea = options.pullArea || null;
    // A test's stand-ins: the terrain host (loadTiles' fetch) or the
    // height reader itself.
    this.fetchTiles = options.fetchTiles || null;
    this.elevationAt = options.elevationAt || null;
    this.place = null;
    // Where the place stands in the frame, as shares of the face from its
    // west and north edges: kept across size and scale changes.
    this.frameSpot = { ...FRAME_MIDDLE };
    // The map data last pulled or loaded, for the draft: { elements, center,
    // radiusM, source, place, landmarks, bytes }.
    this.osm = null;
    this.draft = null;
    // What the person changed in the editor, by feature id, for a draft
    // made again from the same place: its place, the ground its points were
    // measured on, and the inputs the draft on show was made from (the same
    // inputs reopen that draft rather than make another).
    this.edits = new Map();
    this.editsPlace = null;
    this.editsGround = null;
    this.draftKey = null;
    this.address = null;
    // The drawing the door works on: the picture last seen in the file
    // control that was not a levels file of this panel's own, with the
    // classes and the regions the editor last applied.
    this.drawing = null;
    // 'draft' when the plan came from the map data, 'drawing' when from a
    // drawing's classes; Edit drawing as a map reopens that source.
    this.source = null;
    this.lastPictureData = null;
    // Whether the file control holds a picture of the person's own rather
    // than this panel's levels file: the panel's file then waits for the
    // drawing's classes instead of writing over it.
    this.holdsDrawing = false;
    this.drawingWidthMm = null;
    /** The width a drawing starts at, and the one typed in its place. */
    this.startWidthMm = this.plan.size.w;
    this.typedWidthMm = null;
    this.planWarnings = [];
    this.running = false;
    this.cancelRequested = false;
    this.timer = null;
    this.layout = null;
    this.keyPages = [];
    this.lastTape = null;
    this.lastCue = null;
    this.refs = {};
    this.el = null;
    this.unsubscribe = null;
    // The tile's own Map file control while a map from a drawing holds it
    // in its first step, the marker left where the Customizer built it, and
    // the step's slot it stands in.
    this.heldFile = null;
    this.fileHome = null;
    this.fileSlot = null;
    this.customizerObserver = null;
    // For Undo: the map as the history last knew it, how many changes are
    // still under way, and whether a file chosen in the control, recorded
    // there, made this one.
    this.noted = null;
    this.underWay = 0;
    this.fileChosen = false;
  }

  mount() {
    const parametersContainer = document.getElementById('parametersContainer');
    if (!parametersContainer?.parentNode) {
      console.warn('[MapPanel] parametersContainer not found; not mounting');
      return;
    }
    this.el = this.build();
    // The address section stands first: a map begins with where it is.
    this.address = createAddressSection({
      searchPlaces: (query, options) => this.geocode(query, options),
      pullArea: (where) => this.pull(where),
      readOsmFile: (file) => this.readOsmFile(file),
      say: (text, failed, options) => this.sayAddress(text, failed, options),
      unsay: () => withdrawAnnouncement(SOURCE),
      onPlace: (place) => {
        // A dot dragged on the map keeps the frame where it stands, the
        // address at its new spot in it; a place picked from the search
        // stands in the frame's middle again.
        const middle = place?.fromMap ? this.frameMiddle(this.place) : null;
        this.frameSpot = middle
          ? this.spotIn(middle, place)
          : { ...FRAME_MIDDLE };
        this.place = place;
        // The empty plate is behind the review map, out of sight: a pick
        // says so only when the plate is what shows.
        return this.wait() && !this.reviewWanted();
      },
      onData: (osm) => {
        this.osm = osm;
        if (osm) this.wait();
        this.countDetail().catch((err) => this.countFailed(err));
      },
      onDetail: (detail) =>
        this.detailChanged(detail).catch((err) => this.countFailed(err)),
      onSymbolSet: (key) => this.symbolSetChanged(key),
      onDraft: () =>
        this.asOneStep(() => this.makeDraft()).catch((err) => {
          this.sayAddress(
            failedSentence(err, ADDRESS_STRINGS.notDone.map),
            true
          );
        }),
      onChange: () => {
        this.syncDots();
        this.scheduleRoutes();
        this.forgetFit();
        this.refitShown();
        this.syncCover();
        this.steps?.refresh();
        stateManager.updateUndoRedoButtons();
      },
      plateSize: () => this.draftSize(),
      frameMiddle: () => this.frameMiddle(),
      framePlayMm: CONE_CLEAR_MM,
      planJourneys: (ask) => this.journeys(ask),
      walkJoins: (args) => this.walkJoins(args),
      findOnMap: (query) =>
        this.reviewWanted() && this.review ? this.review.findNames(query) : [],
      mapTool: (dot) =>
        this.reviewWanted() && this.review ? this.review.toolName(dot) : null,
      onSteep: (on, gradePct) => {
        this.asOneStep(() => this.markSteep(on, gradePct)).catch((err) => {
          this.sayAddress(
            failedSentence(err, ADDRESS_STRINGS.notDone.steep),
            true
          );
        });
      },
    });
    parametersContainer.parentNode.insertBefore(this.el, parametersContainer);
    // The Customizer builds its controls again on a preset, an undo or a
    // link's values, which leaves the Map file control held here stale; and
    // its detail level, which the held control shows too, can change.
    this.customizerObserver = new MutationObserver(() =>
      this.syncFileControl()
    );
    this.customizerObserver.observe(parametersContainer, {
      childList: true,
      attributes: true,
      attributeFilter: ['data-detail-level'],
    });
    // A place or route map never shows the sample station: the empty plate
    // waits for its draft from the start.
    if (this.mapType === 'place' || this.mapType === 'route') this.wait();
    this.arrange();
    // The Tactile Map Designer steps aside in the Alt View: its sections
    // hide and it says so once; the tile's own controls stay.
    this.altOff = null;
    this.altObserver = new MutationObserver(() => this.syncAltView());
    this.altObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-ui-variant'],
    });
    this.syncAltView();
    // The review map gives the 3D view's place to the drawing editor while
    // it is open, and takes it back after.
    this.onEditorShown = () => this.syncReview();
    window.addEventListener('drawing-editor:open', this.onEditorShown);
    window.addEventListener('drawing-editor:close', this.onEditorShown);
    // The 3D view rebuilds its container as it starts, surfaces and all: the
    // review map follows its surface to the new element.
    this.surfaceObserver = null;
    const container = document.getElementById('previewContainer');
    if (container) {
      this.surfaceObserver = new MutationObserver(() => {
        const surface = document.getElementById('mapReviewSurface');
        const lost = this.review
          ? !surface?.contains(this.review.el)
          : this.reviewFailure !== null;
        if (surface && lost) this.syncReview();
      });
      this.surfaceObserver.observe(container, { childList: true });
    }
    this.syncReview();
    // The panel on its element, as the editor is on its surface, so a page
    // test can read the plan without a global.
    this.el.__forgeMapPanel = this;
    this.lastTape = this.tapeWidth();
    this.lastCue = this.northCue();
    this.lastTitle = this.titleKey();
    this.lastPrintStyle = this.printStyle();
    this.lastWedge = this.wedgeKey();
    // Once a map has been generated, the file stays current: each change
    // re-generates when its preview has settled, so Download never hands over
    // a map that no longer matches the choices on screen.
    this.generated = false;
    this.onFullRender = () => {
      this.generated = true;
    };
    this.onPreviewCurrent = () => {
      if (this.generated)
        window.dispatchEvent(new CustomEvent('forge:regenerate'));
    };
    window.addEventListener('forge:full-render-done', this.onFullRender);
    window.addEventListener('forge:preview-current', this.onPreviewCurrent);
    this.unsubscribe = stateManager.subscribe(() => {
      // A link straight to a map from a drawing: its cue once the model's
      // parameters arrive.
      this.cueForType();
      const tape = this.tapeWidth();
      const cue = this.northCue();
      const title = this.titleKey();
      const printStyle = this.printStyle();
      const wedge = this.wedgeKey();
      if (
        tape !== this.lastTape ||
        cue !== this.lastCue ||
        title !== this.lastTitle ||
        printStyle !== this.lastPrintStyle ||
        wedge !== this.lastWedge
      ) {
        this.lastTape = tape;
        this.lastCue = cue;
        this.lastTitle = title;
        this.lastPrintStyle = printStyle;
        this.lastWedge = wedge;
        this.schedule();
      }
      this.adoptPicture();
      this.syncHeldDrawing();
      if (this.mapType === 'drawing') this.steps?.refresh();
    });
    this.syncFitBox();
    setMapDrawingSizer((svg) => this.sizeDrawing(svg));
    this.cueForType();
    stateManager.setDerivedParameters(() => this.ownValues());
    stateManager.setHistoryPartner({
      work: () => this.noted || this.workNow(),
      settle: () => this.noteStep(),
      restore: (work, parameters) => this.restoreStep(work, parameters),
      holds: (work, parameters) =>
        work?.panel === this &&
        !changeWords(work, this.noted || this.workNow()) &&
        !this.fileDiffers(parameters),
      own: () => this.writtenNames(),
      choices: () => this.address?.getChoices(),
      unsaved: () => this.placeStarted(),
    });
    stateManager.setPanelWork(() => this.keptWork());
    if (this.kept) this.openKept(this.kept);
    this.schedule(0);
  }

  /**
   * What a saved project or a draft keeps of the map: its work as a step of
   * the history has it, the choices it was made with, the plate and the step
   * on show. The ground's own data is read again when the map is made again.
   * @returns {Object|null} null before a map type is chosen
   */
  keptWork() {
    // The type chooser stands over the map last made, which is still it.
    const work = this.mapType ? this.workNow() : this.noted;
    if (!work?.mapType) return null;
    const { panel: _panel, drawn: _drawn, ...kept } = work;
    return {
      ...kept,
      edits: [...work.edits],
      place: this.place,
      frameSpot: this.frameSpot,
      plate: this.plate,
      choices: this.address.getChoices(),
      step: this.steps?.index() ?? 0,
    };
  }

  /** The map as keptWork() gave it, on a panel just mounted. */
  openKept(kept) {
    const { drawing } = kept;
    const drawn = drawing
      ? Object.fromEntries(DRAWING_FIELDS.map((name) => [name, drawing[name]]))
      : {};
    const work = { ...kept, edits: new Map(kept.edits), drawn, panel: this };
    this.place = kept.place;
    this.frameSpot = kept.frameSpot;
    this.restoreStep(work, stateManager.getState().parameters);
    this.address.putChoices(kept.choices);
    this.plate = kept.plate;
    this.steps?.show(kept.step, { focus: false });
  }

  /** Whether a place is typed or chosen, or its data read: no step of Undo. */
  placeStarted() {
    const { address } = this;
    if (!address) return false;
    const { input, toInput } = address.refs;
    return Boolean(
      input.value.trim() ||
      toInput.value.trim() ||
      address.getPlace() ||
      address.getData()
    );
  }

  /** The map as it stands, for a step of the history to keep. */
  workNow() {
    return {
      ...takeWork(this),
      panel: this,
      cueSetForDrawing,
      steep: this.address?.refs?.steep?.checked ?? false,
      symbols: {
        ...activeSet(),
        builtIn: activeSetKey(),
        choice: this.address?.getSymbolSet?.() ?? null,
        own: ownLibrary(),
      },
    };
  }

  /**
   * A change of the map is a step for Undo: recorded once it has settled,
   * with the map as it was before it.
   * @param {Object} [parameters] - As they were before it, when it set one
   */
  noteStep(parameters) {
    // The type chooser stands over the map last made, which is still it.
    if (this.underWay || !this.mapType || !stateManager.historyEnabled) return;
    const was = this.noted;
    this.noted = this.workNow();
    const recorded = this.fileChosen;
    this.fileChosen = false;
    if (was && !recorded && changeWords(was, this.noted))
      stateManager.recordParameterState(parameters, was);
  }

  /** Work that changes the map in several goes is one step for Undo. */
  async asOneStep(work) {
    this.underWay += 1;
    try {
      return await work();
    } finally {
      this.underWay -= 1;
      this.noteStep();
    }
  }

  /** Whether a step had a map file where there is none now, or the reverse. */
  fileDiffers(parameters) {
    const { mapFileParam } = this.config;
    const live = stateManager.getState().parameters;
    return !live[mapFileParam] !== !parameters[mapFileParam];
  }

  /**
   * Undo or Redo: the map a step kept goes back, with the controls that made
   * it, and the panel writes the model's parameters from it again. A step
   * from before this map's type was chosen changes none.
   */
  restoreStep(work, parameters) {
    this.schedule(0);
    if (work?.panel !== this || !work.mapType)
      return { parameters, said: null, redraw: true };
    const now = this.workNow();
    putWork(this, work);
    ({ cueSetForDrawing } = work);
    const { builtIn, own: library, choice } = work.symbols;
    setActiveSet(builtIn);
    setLibrary(library);
    if (choice !== now.symbols.choice) {
      this.address.setSymbolSet(choice);
      this.showStandIns();
      this.countDetail().catch((err) => this.countFailed(err));
    }
    if (this.address?.refs?.steep) this.address.refs.steep.checked = work.steep;
    if (work.plan !== now.plan) this.plate = 'whole';
    this.noted = work;
    this.fileChosen = false;
    this.syncControls(work.mapType !== now.mapType);
    const file = this.fileDiffers(parameters);
    const next = this.parametersOfStep(parameters);
    const words =
      changeWords(now, work) ||
      (file
        ? `map file → ${next[this.config.mapFileParam]?.name || 'none'}`
        : null);
    const step = this.backToMake();
    return {
      parameters: next,
      said: step ? `${words}. ${step}` : words,
      // The file control shows the drawing it holds, so another drawing, or
      // none, is a control drawn again.
      redraw: file || work.drawing !== now.drawing,
    };
  }

  /**
   * Past Make the map with no map any more: that step is shown again. The
   * keyboard stays where it is, unless what it was on goes with the step.
   * @returns {string|null} The step's heading, when it is
   */
  backToMake() {
    const { steps: names } = mapType(this.mapType);
    const at = names.indexOf('Make the map');
    if (at < 0 || this.source === 'draft' || !(this.steps?.index() > at))
      return null;
    this.steps.show(at, { focus: this.el.contains(document.activeElement) });
    return STEP_STRINGS.heading(at + 1, names.length, names[at]);
  }

  /**
   * The parameters of a step as its map needs them: the file control names
   * the person's drawing, whose picture it then offers again, and NO MAP YET
   * stands on the empty plate alone.
   */
  parametersOfStep(parameters) {
    const { mapFileParam, titleParam } = this.config;
    const next = { ...parameters };
    const file = next[mapFileParam];
    if (file?.data && this.source === 'drawing' && this.drawing)
      next[mapFileParam] = { ...file, name: this.drawing.name };
    if (titleParam && this.plan.meta?.waiting) next[titleParam] = WAITING_TITLE;
    else if (titleParam && next[titleParam] === WAITING_TITLE)
      next[titleParam] = '';
    return next;
  }

  /** This panel's own controls, set to the map a step brought back. */
  syncControls(typeChanged) {
    const { refs } = this;
    const show = (control, value) => {
      if (control) control.value = String(value);
    };
    show(
      refs.drawingWidth,
      this.drawingWidthMm > 0 ? this.drawingWidthMm : this.plan.size.w
    );
    show(refs.select, this.bedKey);
    if (refs.custom) {
      refs.custom.hidden = this.bedKey !== 'custom';
      show(refs.custom.querySelector('#tactileMapBedWidth'), this.custom.w);
      show(refs.custom.querySelector('#tactileMapBedDepth'), this.custom.d);
    }
    show(refs.margin, this.marginMm);
    show(refs.titlePlacement, this.titlePlacement);
    show(refs.idStyle, this.idStyle);
    show(refs.labels, this.labelStyle);
    show(refs.wedgePlace, this.wedgePlace);
    show(refs.tapeGrade, this.tapeGrade);
    show(refs.channelCut, this.channelCut);
    if (refs.trim) refs.trim.checked = this.trim;
    this.syncTapeParts();
    this.syncWedgeParts();
    this.syncFitBox();
    if (typeChanged) {
      this.lastType = this.mapType;
      this.arrange();
    }
    this.syncClasses();
    this.showSize();
  }

  /**
   * The parameters this panel writes while the map is its sample or the
   * empty plate: no change of the person's, so the app keeps no draft for
   * them alone. A map drafted or a drawing chosen is the person's work, and
   * then every value counts.
   *
   * @returns {string[]}
   */
  ownValues() {
    if (this.source) return [];
    const c = this.config;
    return [
      ...this.writtenNames(),
      this.plan.meta?.waiting ? c.titleParam : null,
      // The cue a map from a drawing set to None; one the person chose counts.
      cueSetForDrawing &&
      stateManager.getState()?.parameters?.north_cue === 'None'
        ? 'north_cue'
        : null,
    ].filter(Boolean);
  }

  /** The parameters every pass of this panel writes (see update()). */
  writtenNames() {
    const c = this.config;
    return [
      c.mapFileParam,
      c.mapFileKindParam,
      c.widthParam,
      c.heightParam,
      c.plateIdParam,
      c.plateShowsTitleParam,
      c.plateShowsNorthParam,
      c.plateKindParam,
      c.raisedWordsParam,
      c.numberWedgesParam,
      c.leadLinesParam,
      c.brailleWedgesParam,
      c.marginParam,
      c.titleBandParam,
      c.coneMarksParam,
    ].filter(Boolean);
  }

  /**
   * A map from a drawing holds the tile's Map file control in its first
   * step, so choosing, converting and tracing happen there; every other
   * type, the Alt View (where this panel hides and the tile's controls
   * stay) and the panel's end give it back to its place in the Customizer.
   * A control the Customizer built again replaces the stale one held here.
   */
  syncFileControl() {
    const container = document.getElementById('parametersContainer');
    // The Customizer's detail level (descriptions under the names, beside
    // them, or behind a help button) is an attribute on its container.
    if (this.fileSlot) {
      const level = container?.dataset.detailLevel;
      if (level) this.fileSlot.dataset.detailLevel = level;
      else delete this.fileSlot.dataset.detailLevel;
    }
    const fresh =
      container
        ?.querySelector(`[id="param-${this.config.mapFileParam}"]`)
        ?.closest('.param-control') || null;
    if (fresh && this.heldFile && fresh !== this.heldFile) {
      this.heldFile.remove();
      this.heldFile = null;
      this.fileHome = null;
    }
    const want =
      this.mapType === 'drawing' &&
      !this.altOff &&
      Boolean(this.fileSlot?.isConnected);
    if (want) {
      if (!this.heldFile) {
        if (!fresh) return;
        this.fileHome = document.createComment('map file control');
        fresh.before(this.fileHome);
        this.heldFile = fresh;
        this.pictureWatch ??= new MutationObserver(() => {
          this.steps?.refresh();
          // A file of this panel's own may have waited for that one.
          if (!this.heldFile?.dataset.picture) this.schedule();
        });
        this.pictureWatch.observe(fresh, { attributeFilter: ['data-picture'] });
      }
      if (this.heldFile.parentNode !== this.fileSlot)
        this.fileSlot.appendChild(this.heldFile);
      return;
    }
    if (!this.heldFile) return;
    this.pictureWatch?.disconnect();
    if (this.fileHome?.isConnected) this.fileHome.replaceWith(this.heldFile);
    else this.heldFile.remove();
    this.heldFile = null;
    this.fileHome = null;
  }

  /**
   * Tell the model what the map file holds, when the manifest names the
   * parameter: its levels file, or a drawing whose shapes are not classed
   * yet, which the model raises whole instead of looking up levels it lacks.
   */
  setFileKind(kind) {
    const key = this.config.mapFileKindParam;
    if (!key || stateManager.getState()?.parameters?.[key] === kind) return;
    setOwnParameter(key, kind);
  }

  /** Whether the Map file control in step 1 has a picture to convert. */
  pictureWaits() {
    return (
      this.mapType === 'drawing' && this.heldFile?.dataset.picture === 'waiting'
    );
  }

  /** Whether the tile's Map file control holds a file. */
  holdsMapFile() {
    const value =
      stateManager.getState()?.parameters?.[this.config.mapFileParam];
    if (typeof value === 'string') return value.length > 0;
    return Boolean(value?.data || value?.name);
  }

  /**
   * A place or a map file came in: the sample station (or a drawing's plan)
   * gives way to the empty plate titled NO MAP YET, at the map's own size,
   * until a draft is made. A draft already made is never replaced; a pick
   * after one keeps it until the next draft.
   *
   * @returns {boolean} whether the preview shows the empty plate now
   */
  wait() {
    if (this.source === 'draft') return false;
    if (this.plan.meta?.waiting) return true;
    this.plan = waitingPlan(this.plan.size.w, this.plan.size.h);
    this.planWarnings = [];
    this.plate = 'whole';
    // The sample's drawing goes with it: the door opens a drawing chosen
    // from here on, or says what to do.
    this.drawing = null;
    this.source = null;
    this.setTitle(WAITING_TITLE);
    this.schedule(0);
    return true;
  }

  /** The tile's raised title, when the manifest names its parameter. */
  setTitle(text) {
    if (this.config.titleParam) setOwnParameter(this.config.titleParam, text);
  }

  /** The title as typed in the model's control; the waiting words are none. */
  titleText() {
    if (!this.config.titleParam) return '';
    const text = String(
      stateManager.getState()?.parameters?.[this.config.titleParam] || ''
    ).trim();
    return text === WAITING_TITLE ? '' : text;
  }

  /** The raised title's capital height, from the model's control. */
  titleLetterMm() {
    const parameters = stateManager.getState()?.parameters || {};
    return (
      Number(parameters[this.config.titleLetterParam]) ||
      DEFAULT_SETTINGS.titleCharHeightMm
    );
  }

  /** What the title band depends on: the words and their capital height. */
  titleKey() {
    return `${this.titleText()}\n${this.titleLetterMm()}`;
  }

  /**
   * The sheet around the plan's face, as step 5 sets it. A tile that keeps
   * its title to itself (no title parameter in its manifest) draws the
   * title inside the face as it always did.
   */
  sheetNow() {
    if (this.sizeOn() && this.drawnForSize()) return this.sizedSheet();
    return sheetOnBed(
      { ...this.sheetInput(), face: this.view?.face || this.plan.size },
      this.bed()
    );
  }

  /** What the sheet's bands are made of: everything but its face. */
  sheetInput() {
    return {
      marginMm: this.marginMm,
      title: this.titleText(),
      placement: this.config.titleParam ? this.titlePlacement : 'inside',
      letterMm: this.titleLetterMm(),
      bandsMm:
        this.arrowColumnMm > 0
          ? {
              ...this.bandNeeds,
              right: Math.max(
                Number(this.bandNeeds?.right) || 0,
                this.arrowColumnMm
              ),
            }
          : this.bandNeeds,
    };
  }

  /** A place or route map's sheet is the size typed; a drawing's, its own. */
  sizeOn() {
    return this.mapType === 'place' || this.mapType === 'route';
  }

  /** The sheet's size: the one typed, else the one its draft fits. */
  sheetSize() {
    return this.typedSize || this.fittedSize || this.sheetAround(this.baseSize);
  }

  /** The sheet around a face, its size in whole millimeters. */
  sheetAround(face) {
    const s = sheetOnBed({ ...this.sheetInput(), face }, this.bed());
    return { w: Math.ceil(s.w), h: Math.ceil(s.h) };
  }

  /** The sheet of the size: exactly that size, its face what the bands leave. */
  sizedSheet() {
    return sheetForSize(
      { ...this.sheetInput(), size: this.sheetSize() },
      this.bed()
    );
  }

  /** Whether the plan was drawn on the face the size leaves. */
  drawnForSize() {
    const p = this.plan?.size;
    if (!p || this.source !== 'draft') return false;
    const face = this.sizedSheet().face;
    return Math.abs(p.w - face.w) < 0.5 && Math.abs(p.h - face.h) < 0.5;
  }

  /** Whether step `i` is the one that holds the size. */
  sizeShownAt(i) {
    return this.sizeOn() && i === this.sizeStep();
  }

  /** The index of the step that holds the size and the bed; -1 for a drawing. */
  sizeStep() {
    if (!this.sizeOn()) return -1;
    return mapType(this.mapType).steps.indexOf(
      this.mapType === 'route' ? 'Size and printer' : 'How much ground'
    );
  }

  /**
   * The size the draft fits, filled in while the person has typed none: a
   * route map's walk at the model's size, the side it does not fill
   * shrunk to it (plan-from-route.js fitRoute), with its bands; a place
   * map's plate with its bands. At Make the map the draft's own data serves,
   * so nothing is pulled twice.
   */
  async fitSize(osm = null) {
    if (this.mapType === 'route') {
      const area = osm?.to
        ? { elements: osm.elements, from: osm.place, to: osm.to }
        : await this.address?.routeArea?.({ anyTravel: true });
      if (area) {
        const chosen =
          this.address.getTravel().mode === 'walk' ? this.chosenWalk() : null;
        const [{ walkBetween }, { fitRoute }] = await Promise.all([
          import('./walk-graph.js'),
          import('./plan-from-route.js'),
        ]);
        const walk =
          chosen ??
          walkBetween({
            elements: area.elements,
            from: area.from,
            to: area.to,
            avoidSteps: this.address.avoidSteps(),
          });
        if (walk) {
          this.fitWalk = { walk, elements: area.elements, fitRoute };
          const { fitted } = fitRoute({
            elements: area.elements,
            walk,
            size: this.baseSize,
          });
          this.fittedSize = this.sheetAround(fitted);
        }
      }
    } else {
      this.fittedSize = this.sheetAround(this.baseSize);
    }
    this.sizeFailure = null;
    this.showSize();
  }

  /** The fitted size is the old walk's once the places or the walk change. */
  forgetFit() {
    this.fittedSize = null;
    this.fitWalk = null;
  }

  /** The fields, their range and the sentence under them, as the size stands. */
  showSize(raised = false) {
    const refs = this.refs.size;
    if (!refs || !this.sizeOn()) return;
    const size = this.sheetSize();
    const sheet = this.sizedSheet();
    const min = {
      w: Math.max(SIZE_RANGE_MM.min.w, Math.ceil(sheet.least.w)),
      h: Math.max(SIZE_RANGE_MM.min.h, Math.ceil(sheet.least.h)),
    };
    for (const key of ['w', 'h']) {
      refs[key].min = String(min[key]);
      refs[key].max = String(SIZE_RANGE_MM.max[key]);
      refs[key].value = String(size[key]);
    }
    refs.help.textContent = SIZE_STRINGS.help(min, SIZE_RANGE_MM.max);
    const kMmPerM = this.sizeScale(sheet.face);
    const { plates, plateW, plateH } = planPlates({
      w: sheet.w,
      h: sheet.h,
      bed: this.bed(),
      titleBandMm: sheet.titleBand?.h || 0,
    });
    const ratio = kMmPerM > 0 ? 1000 / kMmPerM : 0;
    const symbolM = kMmPerM > 0 ? 10 / kMmPerM : 0;
    refs.result.textContent = ratio
      ? SIZE_STRINGS.result({
          w: Math.round(sheet.w),
          h: Math.round(sheet.h),
          ratio:
            Math.round(ratio / (ratio >= 1000 ? 100 : 10)) *
            (ratio >= 1000 ? 100 : 10),
          symbolM:
            symbolM >= 10 ? Math.round(symbolM) : Math.round(symbolM * 10) / 10,
          bed: this.bed(),
          plates: plates.length,
          plateW: Math.round(plateW),
          plateH: Math.round(plateH),
        })
      : this.sizeFailure || '';
    if (raised) {
      const words = SIZE_STRINGS.least(min);
      refs.result.textContent = `${words} ${refs.result.textContent}`;
      announce(words, { source: SOURCE });
    }
    // A place map's scale choices say the ground across this size's face.
    if (this.mapType === 'place') this.address?.refreshScale?.();
    this.syncCover();
  }

  /** Millimeters a meter at a face: the walk's fit, or the place map's scale. */
  sizeScale(face) {
    if (this.mapType === 'route') {
      if (!this.fitWalk) return 0;
      const { walk, elements, fitRoute } = this.fitWalk;
      return fitRoute({ elements, walk, size: face }).k;
    }
    const ratio = this.address?.getScale?.()?.ratio;
    return ratio ? 1000 / ratio : 0;
  }

  /**
   * The size step on show fits the size again: a dot moved, the scale
   * changed or the routes were found again. Only there, so a step that
   * pulls the map data (Make the map) never pulls for the fit too.
   */
  refitShown() {
    if (!this.sizeShownAt(this.stepShown)) return;
    this.fitSize().catch((err) => {
      const sentence = failedSentence(err, ADDRESS_STRINGS.notDone.size);
      // The size line would stand empty; it says why instead.
      if (partDidNotLoad(err)) {
        this.sizeFailure = sentence;
        this.showSize();
      }
      announceError(sentence, { source: SOURCE });
    });
  }

  /**
   * The ground the map will cover, for the review map's frame: the face the
   * size leaves, at the scale the draft takes (the walk's fit, or the place
   * map's scale), around the center the draft takes, with the plates' cut
   * lines in meters from its west and north edges. Null while nothing says
   * where or how large.
   */
  coverNow() {
    if (!this.sizeOn()) return null;
    const sheet = this.sizedSheet();
    const face = sheet.face;
    let center = null;
    let k = 0;
    let spot = null;
    if (this.mapType === 'route') {
      if (!this.fitWalk) return null;
      const { walk, elements, fitRoute } = this.fitWalk;
      ({ center, k } = fitRoute({
        elements,
        walk,
        size: face,
        cuts: this.cutsFor(sheet),
      }));
    } else {
      const place = this.address?.getPlace?.();
      const ratio = this.address?.getScale?.()?.ratio;
      if (!place || !ratio) return null;
      k = 1000 / ratio;
      center = this.middleClearOfCuts(this.frameMiddle(place), place, ratio);
      const { fx, fy } = this.heldSpot(face);
      spot = { fx, fy };
    }
    if (!(k > 0)) return null;
    const seams = this.seamsOf(sheet);
    const inside = (list, max) => list.filter((v) => v > 0 && v < max);
    const { plates } = planPlates({
      w: sheet.w,
      h: sheet.h,
      bed: this.bed(),
      titleBandMm: sheet.titleBand?.h || 0,
    });
    return {
      center,
      widthM: face.w / k,
      heightM: face.h / k,
      seams: {
        x: inside(seams.x, face.w).map((v) => v / k),
        y: inside(seams.y, face.h).map((v) => v / k),
      },
      plates: plates.length,
      spot,
    };
  }

  /**
   * The place's spot in the frame, held so the destination cone stands
   * wholly on the map's face, CONE_EDGE_CLEAR_MM in from each edge.
   *
   * @param {{w: number, h: number}} face - millimeters
   * @param {{fx: number, fy: number}} [spot]
   * @returns {{fx: number, fy: number, held: boolean}}
   */
  heldSpot(face, spot = this.frameSpot) {
    const hold = (v, sizeMm) => {
      const lo = Math.min(0.5, CONE_CLEAR_MM / sizeMm);
      return Math.min(1 - lo, Math.max(lo, v));
    };
    const fx = hold(spot.fx, face.w);
    const fy = hold(spot.fy, face.h);
    return { fx, fy, held: fx !== spot.fx || fy !== spot.fy };
  }

  /**
   * The middle of a place map's frame: the place at its spot in the frame,
   * held to the face's limit. Null without a place or a scale, and for a
   * route map, whose frame is fitted to its walk.
   *
   * @param {{lat: number, lon: number}|null} [place]
   * @returns {{lat: number, lon: number}|null}
   */
  frameMiddle(place = this.address?.getPlace?.()) {
    const ratio = this.address?.getScale?.()?.ratio;
    if (this.mapType !== 'place' || !place || !ratio) return null;
    const face = this.draftSize();
    const k = 1000 / ratio;
    const { fx, fy } = this.heldSpot(face);
    return centerWith(
      place,
      ((fx - 0.5) * face.w) / k,
      ((0.5 - fy) * face.h) / k
    );
  }

  /** The cuts between a sheet's plates, and how clear of them the cone stands. */
  cutsFor(sheet) {
    return { seams: this.seamsOf(sheet), clearMm: CONE_CLEAR_MM };
  }

  /**
   * A place map's middle, moved the few millimeters that stand the address's
   * cone whole on one plate. The frame moves; the cone keeps its ground.
   *
   * @param {{lat: number, lon: number}} middle
   * @param {{lat: number, lon: number}|null} place
   * @param {number} ratio - the map's scale, 1:ratio
   * @returns {{lat: number, lon: number}}
   */
  middleClearOfCuts(middle, place, ratio) {
    if (!middle || !place || !ratio) return middle;
    const sheet = this.sizedSheet();
    const { w, h } = sheet.face;
    const k = 1000 / ratio;
    const [east, north] = projectLatLon(place.lat, place.lon, middle);
    const at = [w / 2 + east * k, h / 2 - north * k];
    const [x, y] = clearOfCuts(at, {
      ...this.cutsFor(sheet),
      room: {
        x: [CONE_CLEAR_MM, w - CONE_CLEAR_MM],
        y: [CONE_CLEAR_MM, h - CONE_CLEAR_MM],
      },
    });
    if (x === at[0] && y === at[1]) return middle;
    return centerWith(place, (x - w / 2) / k, (h / 2 - y) / k);
  }

  /** The cone of this layout that a cut between plates runs through, if any. */
  coneAcrossCut({ labeled, sheet }) {
    const { seams, clearMm } = this.cutsFor(sheet);
    const near = (v, cuts) =>
      cuts.some((c) => Math.abs(v - c) < clearMm - 0.01);
    return labeled.plan.features.find(
      (f) =>
        f.class === 'destination' &&
        f.on !== false &&
        f.at &&
        (near(f.at[0], seams.x) || near(f.at[1], seams.y))
    );
  }

  /**
   * Where a place stands in a frame around this middle, held to the face's
   * limit, as shares of the face from its west and north edges.
   */
  spotIn(middle, place) {
    const face = this.draftSize();
    const k = 1000 / this.address.getScale().ratio;
    const [east, north] = projectLatLon(place.lat, place.lon, middle);
    const { fx, fy } = this.heldSpot(face, {
      fx: 0.5 + (east * k) / face.w,
      fy: 0.5 - (north * k) / face.h,
    });
    return { fx, fy };
  }

  /**
   * Moves the frame so the place stands at this spot in it (shares of the
   * face from its west and north edges), held to the face's limit.
   *
   * @param {{fx: number, fy: number}} spot
   * @returns {{held: boolean}} held: the frame went only as far as the limit
   */
  moveFrame(spot) {
    const { fx, fy, held } = this.heldSpot(this.draftSize(), spot);
    this.frameSpot = { fx, fy };
    this.syncCover();
    // The data kept is of the ground the frame stood on: its count goes
    // until Make the map pulls the new ground.
    if (this.address?.dataFits?.() === false) {
      this.address.setDetailCount?.('');
    }
    this.steps?.refresh();
    return { held };
  }

  /** The review map's frame: from the size step on, while the map shows. */
  syncCover() {
    if (!this.review) return;
    const wanted =
      this.sizeOn() &&
      this.stepShown != null &&
      this.stepShown >= this.sizeStep();
    const cover = wanted ? this.coverNow() : null;
    const fit = Boolean(cover && this.coverFitPending && this.reviewWanted());
    if (fit) this.coverFitPending = false;
    this.review.setCover(cover, { fit });
  }

  /** A size typed in one field: held to its range, the other field kept. */
  sizeTyped(key, value) {
    const refs = this.refs.size;
    const n = Math.round(Number(value));
    const min = Number(refs[key].min) || SIZE_RANGE_MM.min[key];
    const max = Number(refs[key].max) || SIZE_RANGE_MM.max[key];
    const current = this.sheetSize();
    if (!Number.isFinite(n)) {
      refs[key].value = String(current[key]);
      return;
    }
    const held = Math.min(max, Math.max(min, n));
    this.typedSize = { ...current, [key]: held };
    this.showSize(n < min);
    this.steps?.refresh();
    this.noteStep();
  }

  /** The seams between the plates a sheet cuts into, in the plan's frame. */
  seamsOf(sheet) {
    const { plates } = planPlates({
      w: sheet.w,
      h: sheet.h,
      bed: this.bed(),
      titleBandMm: sheet.titleBand?.h || 0,
    });
    const [dx, dy] = this.faceShift(sheet);
    const once = (list) => [
      ...new Set(list.map((v) => Math.round(v * 1000) / 1000)),
    ];
    return {
      x: once(plates.filter((p) => p.col > 0).map((p) => p.x - dx)),
      y: once(plates.filter((p) => p.row > 0).map((p) => p.y - dy)),
    };
  }

  /** Whether the map carries no labels: no numbers on it, and no key. */
  noLabels() {
    return (
      Boolean(this.config.numberWedgesParam) && this.labelStyle === NO_LABELS
    );
  }

  /** The Labels switch at its start for the map's type, until a person sets it. */
  startLabels() {
    const style = startingLabels(this.mapType);
    if (this.labelsSet || style === this.labelStyle) return;
    this.labelStyle = style;
    if (this.refs.labels) this.refs.labels.value = style;
    this.syncTapeParts();
    this.syncWedgeParts();
    this.schedule(0);
  }

  /** The plan with its places numbered, or with no number at No labels. */
  numbered(plan) {
    return this.noLabels() ? withoutNumbers(plan) : numberNamed(plan);
  }

  /** The key in one sentence, after a draft's; nothing when no key prints. */
  keyNote() {
    return this.noLabels() ? '' : ` ${keySentence(this.labeled().key)}`;
  }

  /** Whether the map and the key carry label tape. */
  usesTape() {
    return !this.config.numberWedgesParam || this.labelStyle === 'tape';
  }

  /** The tape's grade, its note and its cut show only while tape is used. */
  syncTapeParts() {
    for (const part of this.refs.tapeParts || []) {
      part.hidden = !this.usesTape();
    }
  }

  /** Where the wedges stand is asked only while the numbers are wedges. */
  syncWedgeParts() {
    for (const part of this.refs.wedgeParts || []) {
      part.hidden = this.labelStyle !== 'wedge';
    }
  }

  /** The wedge's two dials as the model's controls hold them. */
  wedgeDials() {
    const parameters = stateManager.getState()?.parameters || {};
    return wedgeDials({
      footMm: parameters[this.config.wedgeFootParam],
      angleDeg: parameters[this.config.wedgeAngleParam],
    });
  }

  /** The lead line's section dials as the model's controls hold them. */
  leadDials() {
    const parameters = stateManager.getState()?.parameters || {};
    return {
      topMm: parameters[this.config.leadTopParam],
      chamferMm: parameters[this.config.leadChamferParam],
      skirtMm: parameters[this.config.leadSkirtParam],
    };
  }

  /**
   * What the numbers' places and their leads depend on among the model's
   * controls: the wedge's size, and the lead's foot (kept off the other
   * numbers) and middle (drawn on the paper).
   */
  wedgeKey() {
    const { footMm, angleDeg } = this.wedgeDials();
    const lead = leadWidths(this.leadDials());
    return `${footMm}\n${angleDeg}\n${lead.footMm}\n${lead.middleMm}`;
  }

  /**
   * Each level's top from the plate's underside as the editor's Class menu
   * heads it ("1.0"), for the levels the model prints.
   */
  levelTops() {
    return levelHeights(stateManager.getState()?.parameters || {}).tops.map(mm);
  }

  /** A level's top above the base (mm), as the model stacks them; 0 for none. */
  levelTopMm(level) {
    const { base, tops } = levelHeights(
      stateManager.getState()?.parameters || {}
    );
    return tops[level - 1] === undefined ? 0 : tops[level - 1] - base;
  }

  /**
   * The title plates no letters reach: the band's level surface is all they
   * add, and step 5, the README and the PDF say so.
   */
  blankTitleIds(layout = this.layout, sheet = this.sheet) {
    if (!layout?.titlePlates?.length || !sheet?.titleBand) return [];
    const rows = titleRows(sheet, this.titleLetterMm());
    return layout.titlePlates
      .filter((p) => plateRows(rows, p, sheet.h).length === 0)
      .map((p) => p.id);
  }

  /**
   * The face the sheet goes around: the plan's whole face, or, with the
   * trim on, the box around what prints (the rings and the letters; the
   * tile's own title stands on the sheet's edge and does not count).
   */
  measureView(built, marks = []) {
    const whole = {
      face: { w: this.plan.size.w, h: this.plan.size.h },
      offset: [0, 0],
      trimmed: false,
    };
    if (!this.trim || this.sizeOn()) return whole;
    return trimFace({
      face: this.plan.size,
      printed: {
        rings: built.rings,
        boxes: [
          ...(built.textBoxes || []).filter((b) => !b.title),
          ...marks.map((m) => ({
            x: m.box.x0,
            y: m.box.y0,
            width: m.box.x1 - m.box.x0,
            height: m.box.y1 - m.box.y0,
          })),
        ],
      },
    });
  }

  /** What the face's coordinates add to land on the sheet. */
  faceShift(sheet) {
    const [ox, oy] = this.view?.offset || [0, 0];
    return [sheet.faceAt[0] - ox, sheet.faceAt[1] - oy];
  }

  /**
   * The face a draft is drawn on: the model's size, turned upright when
   * step 2 says portrait (the same scale: less ground across, more up and
   * down). A drawing keeps its own size.
   */
  draftSize() {
    if (this.sizeOn()) return { ...this.sizedSheet().face };
    return { w: this.baseSize.w, h: this.baseSize.h };
  }

  /**
   * What the sheet holds, from the plan's rings: the rings and the cones
   * moved into the sheet's frame, the letters' boxes with them, and the
   * title's rows on the band.
   */
  sheetParts(sheet, built, marks = []) {
    const [dx, dy] = this.faceShift(sheet);
    const placed = moveMarks(marks, [dx, dy]);
    return {
      marks: placed,
      rings: cutZones(
        shiftRings(built.rings, [dx, dy]),
        this.northZonesOn(sheet)
      ),
      cones: (built.cones || []).map(([x, y]) => [x + dx, y + dy]),
      textBoxes: (built.textBoxes || []).map((b) => ({
        ...b,
        x: b.x + dx,
        y: b.y + dy,
      })),
      rows: [
        ...(sheet.titleBand ? titleRows(sheet, this.titleLetterMm()) : []),
        ...numeralRows(placed, sheet.h, (level) => this.levelTopMm(level)),
      ],
    };
  }

  /**
   * Where the north cue stands on a sheet, in the sheet's frame. The model
   * draws it at the top of the plate that shows it: the sheet's top for the
   * whole map, the first plate of the map when the title has plates of its own.
   */
  northZonesOn(sheet) {
    const { plates, titlePlates } = planPlates({
      w: sheet.w,
      h: sheet.h,
      bed: this.bed(),
      titleBandMm: sheet.titleBand?.h || 0,
    });
    const tops = titlePlates.length ? [0, plates[0]?.y ?? 0] : [0];
    return northZones({
      sheetW: sheet.w,
      cue: this.northCue(),
      plateTops: tops,
    });
  }

  /**
   * The labeled plan with the north cue and the marks kept clear, and its
   * rings. The sheet is measured from the plan as drawn, so a symbol moved
   * inside it leaves the sheet as it was. Where the arrow would stand on a
   * symbol or a label, the sheet gives it a column of its own at the right
   * instead, so nothing moves for it. Each call starts with no column, so
   * the same plan gives the same sheet.
   */
  clearedPlan(labeled) {
    this.arrowColumnMm = 0;
    const out = this.layOut(labeled);
    if (!out.underCue || this.northCue() !== 'Arrow with N') return out;
    this.arrowColumnMm = NORTH_ARROW_COLUMN_MM;
    return this.layOut(labeled);
  }

  /** One layout of clearedPlan's, for the column the sheet has now. */
  layOut(given) {
    const settings = this.levelSettings();
    const first = buildLevelRings(given.plan, settings);
    this.view = this.measureView(first, given.marks || []);
    // The numbers the things could not hold go to the band. One that would
    // stand across a seam between plates first looks for another spot on
    // its thing, and goes to the band only when its thing has none; the band
    // is laid out again for the sheet that gives, and the seams found are
    // kept, so the passes settle. Each call starts from no band, so the same
    // plan gives the same sheet whatever an earlier call left: the plates
    // cut in step 5 and the marks a render places come from one layout.
    const seams = { x: [], y: [] };
    this.bandNeeds = {};
    let labeled = given;
    let band = this.placeBand(labeled, seams);
    for (let pass = 0; pass < 3; pass += 1) {
      this.bandNeeds = band.sides;
      const found = this.seamsOf(this.sheetNow());
      if (!band.marks.some((m) => crossesSeam(m.box, found))) break;
      for (const k of ['x', 'y']) {
        for (const v of found[k]) {
          if (!seams[k].some((w) => Math.abs(w - v) < 1e-6)) seams[k].push(v);
        }
      }
      labeled = this.clearOfSeams(given, seams);
      band = this.placeBand(labeled, seams);
    }
    this.bandNeeds = band.sides;
    const sheet = this.sheetNow();
    const [dx, dy] = this.faceShift(sheet);
    const toPlan = (z) => ({
      x0: z.x0 - dx,
      y0: z.y0 - dy,
      x1: z.x1 - dx,
      y1: z.y1 - dy,
    });
    const s = { ...DEFAULT_SETTINGS, ...settings };
    // A number the band took from its thing (clear of the cue or of a seam)
    // leaves no channel and no label there.
    const banded = new Set(
      band.marks
        .filter((m) => m.where !== 'thing')
        .map((m) => `label-${m.featureId}`)
    );
    const base = labeled.plan.features.some((f) => banded.has(f.id))
      ? {
          ...labeled.plan,
          features: labeled.plan.features.filter((f) => !banded.has(f.id)),
        }
      : labeled.plan;
    const keptLabels = (labeled.labels || []).filter(
      (l) => !banded.has(`label-${l.featureId}`)
    );
    const clear = {
      zones: this.northZonesOn(sheet).map(toPlan),
      symbolSizeMm: s.symbolSizeMm,
      sizeOf: (f) => pointSizeMm(f, s),
      gapMm: s.minGapMm,
      channelAcrossMm: s.tapeWidthMm + s.channelClearanceMm,
      bounds: toPlan({ x0: 0, y0: 0, x1: sheet.w, y1: sheet.h }),
    };
    const { features, moved } = keepClear(base.features, clear);
    const plan = features === base.features ? base : { ...base, features };
    // A number beside a symbol the cue moved goes with it.
    const before = new Map(base.features.map((f) => [f.id, f.at]));
    const marks = band.marks.map((m) => {
      if (m.where !== 'thing') return m;
      const now = features.find((f) => f.id === m.featureId)?.at;
      const was = before.get(m.featureId);
      if (!now || !was || (now[0] === was[0] && now[1] === was[1])) return m;
      return moveMarks([m], [now[0] - was[0], now[1] - was[1]])[0];
    });
    const built = plan === given.plan ? first : buildLevelRings(plan, settings);
    // A number on tape in the margin: its channel, cut as the map's are, and
    // the label to write for it.
    const byId = new Map(plan.features.map((f) => [f.id, f]));
    const rowOf = new Map(
      (labeled.key?.numbers || []).map((n) => [n.featureId, n])
    );
    const bandTape = marks.filter((m) => m.channel && m.where !== 'thing');
    const tapeFeatures = bandTape.map((m) =>
      numberChannel(byId.get(m.featureId), m.channel)
    );
    const tapeLabels = bandTape.map((m) =>
      numberLabel(
        byId.get(m.featureId),
        rowOf.get(m.featureId),
        m.channel.length
      )
    );
    const cut = settings.channelsThrough ? 'cutouts' : 'channels';
    const tapeRings = bandTape.map((m) => {
      const { x, y, length, across } = m.channel;
      return [
        { x: x - length / 2, y: y - across / 2 },
        { x: x + length / 2, y: y - across / 2 },
        { x: x + length / 2, y: y + across / 2 },
        { x: x - length / 2, y: y + across / 2 },
      ];
    });
    const cutCone = this.coneAcrossCut({ labeled: { plan }, sheet });
    const labels = [...keptLabels, ...tapeLabels].sort(
      (a, b) => (a.number || 0) - (b.number || 0)
    );
    return {
      labeled: {
        ...labeled,
        plan: tapeFeatures.length
          ? { ...plan, features: [...plan.features, ...tapeFeatures] }
          : plan,
        labels,
        key: labeled.key ? { ...labeled.key, labels } : labeled.key,
        marks,
        keyOnly: band.keyOnly,
        warnings: [
          ...(labeled.warnings || []),
          ...band.keyOnly.map((k) => ({
            code: 'number-key-only',
            featureId: k.featureId,
            text: KEY_ONLY_SENTENCE(k.name, k.number),
          })),
          ...(cutCone
            ? [
                {
                  code: 'cone-across-cut',
                  featureId: cutCone.id,
                  text: CONE_CUT_SENTENCE(cutCone.name || 'the destination'),
                },
              ]
            : []),
        ],
      },
      built: {
        ...built,
        rings: {
          ...built.rings,
          leads: band.rings,
          [cut]: [...(built.rings[cut] || []), ...tapeRings],
        },
      },
      sheet,
      moved,
      underCue: zonesCover(base.features, clear),
      arrowColumn: this.arrowColumnMm > 0,
    };
  }

  /**
   * A draft's numbers placed again knowing where the plates are cut, so a
   * number whose spot on its thing crosses a cut takes another spot there.
   */
  clearOfSeams(labeled, seams) {
    if (this.source !== 'draft' || !labeled.marks?.length) return labeled;
    return labelPlan(this.plan, { ...this.levelSettings(), seams });
  }

  /**
   * The numbers in the margin band: those their things could not hold, and
   * any on a thing under the north cue's clearance, at the nearest edge of
   * the face with room (identifiers.js). The cue's place is read from the
   * sheet as the last pass left it; only its height matters here.
   */
  placeBand(labeled, seams = {}) {
    const marks = labeled.marks || [];
    const pending = [...(labeled.pending || [])];
    const [ox, oy] = this.view.offset;
    const face = {
      x0: ox,
      y0: oy,
      x1: ox + this.view.face.w,
      y1: oy + this.view.face.h,
    };
    const empty = {
      marks,
      rings: [],
      sides: {},
      keyOnly: [],
    };
    if (!marks.length && !pending.length) return empty;
    const sheet = this.sheetNow();
    const [dx, dy] = this.faceShift(sheet);
    const zones = this.northZonesOn(sheet).map((z) => ({
      x0: z.x0 - dx,
      y0: z.y0 - dy,
      x1: z.x1 - dx,
      y1: z.y1 - dy,
    }));
    const hits = (b) =>
      zones.some(
        (z) => b.x1 > z.x0 && b.x0 < z.x1 && b.y1 > z.y0 && b.y0 < z.y1
      );
    const stay = [];
    const byId = new Map(labeled.plan.features.map((f) => [f.id, f]));
    for (const m of marks) {
      if (!hits(m.box) && !crossesSeam(m.box, seams)) {
        stay.push(m);
        continue;
      }
      const f = byId.get(m.featureId);
      const row = labeled.key?.numbers?.find((n) => n.featureId === f?.id);
      if (f) pending.push({ f, number: m.number, name: row?.name || f.name });
    }
    pending.sort((a, b) => a.number - b.number);
    const s = { ...DEFAULT_SETTINGS, ...this.levelSettings() };
    const band = bandPlan({
      pending,
      face,
      style: this.labelStyle,
      dials: this.wedgeDials(),
      symbolSizeMm: s.symbolSizeMm,
      zones,
      marks: stay,
      seams,
      acrossMm: this.tapeWidth() + DEFAULT_SETTINGS.channelClearanceMm,
      lead: this.leadDials(),
      levelOf: (f) => featureLevel(f, s.classes),
      shapeOf: (f) => pointRings(f, s),
    });
    return {
      ...band,
      marks: [...stay, ...band.marks].sort((a, b) => a.number - b.number),
    };
  }

  /** A draft replaced the empty plate: NO MAP YET leaves, a typed title stays. */
  leaveWaiting() {
    const key = this.config.titleParam;
    if (!key) return;
    if (stateManager.getState()?.parameters?.[key] === WAITING_TITLE)
      this.setTitle('');
  }

  /**
   * The picture the file control holds, as text, or null when it holds
   * none or not an SVG.
   */
  currentPicture() {
    const value =
      stateManager.getState()?.parameters?.[this.config.mapFileParam];
    const data = value?.data;
    if (typeof data !== 'string' || !data.startsWith('data:')) return null;
    const svg = dataUrlToText(data);
    if (!svg.includes('<svg')) return null;
    return { svg, name: value.name || 'drawing.svg', data };
  }

  /**
   * A new picture in the file control that is not this panel's own levels
   * file becomes the drawing the door opens, and the Drawing width control
   * takes the width the file declares, when it declares one. Decoded only
   * when the control's value changed.
   */
  adoptPicture() {
    const value =
      stateManager.getState()?.parameters?.[this.config.mapFileParam];
    const data = value?.data;
    if (data === this.lastPictureData) return;
    this.lastPictureData = data;
    const picture = this.currentPicture();
    this.holdsDrawing = Boolean(picture) && !isLevelsFile(picture.svg);
    if (picture) {
      // After the file control's own change has reached the preview: its
      // handler hands the preview the values it had, without this one, and
      // the preview renders the last values it was given.
      const kind = this.holdsDrawing ? 'drawing' : 'levels';
      queueMicrotask(() => this.setFileKind(kind));
    }
    if (!this.holdsDrawing) return;
    // The control recorded its own change as it made it.
    this.fileChosen = true;
    const svg = filledOutlines(picture.svg);
    if (this.drawing && this.drawing.svg === svg) {
      // The same drawing again, over the levels file made from it.
      if (this.drawing.regions) this.schedule(0);
      return;
    }
    this.drawing = {
      svg,
      name: picture.name,
      box: drawingBox(svg),
      classes: null,
      regions: null,
    };
    this.source = 'drawing';
    const declared = this.drawing.box?.widthMm;
    if (declared > 0) {
      this.drawingWidthMm = declared;
    } else if (!(this.drawingWidthMm > 0)) {
      this.drawingWidthMm = this.plan.size.w;
    }
    if (this.refs.drawingWidth)
      this.refs.drawingWidth.value = String(this.drawingWidthMm);
    this.syncFitBox();
    // The plan made from the last drawing is not this one's: the plate waits,
    // NO MAP YET, until this drawing's shapes are read, so neither the
    // preview nor an export carries the other drawing. It waits at the
    // drawing's own size, so the preview shows the whole of it.
    const { w, h } = this.drawingPlate();
    const { size, meta } = this.plan;
    if (!meta?.waiting || size.w !== w || size.h !== h) {
      this.plan = waitingPlan(w, h);
      this.planWarnings = [];
      this.plate = 'whole';
      this.setTitle(WAITING_TITLE);
      this.schedule(0);
    }
    this.syncClasses();
    this.starting = this.asOneStep(() => this.startOnMap(this.drawing)).catch(
      (err) => {
        this.sayDrawing(
          failedSentence(err, ADDRESS_STRINGS.notDone.start),
          true
        );
      }
    );
  }

  /**
   * A drawing just chosen goes on the map as it is drawn, so what the
   * preview shows is what prints and the editor is there for what should be
   * different. Nothing happens when another drawing came in meanwhile.
   */
  async startOnMap(drawing) {
    const { analyzeSvg } = await import('../svg-preparer.js');
    const { elements } = analyzeSvg(drawing.svg);
    drawing.shapes = elements.length;
    if (drawing !== this.drawing || drawing.regions || this.destroyed) return;
    this.syncHeldDrawing();
    if (!elements.length) return;
    drawing.regions = regionsAsDrawn(elements);
    drawing.classes = classesOf(drawing.regions);
    drawing.asDrawn = true;
    this.rebuildFromDrawing();
    this.syncClasses();
  }

  /**
   * A drawing that declares no real size, at the width typed for it or the
   * one a drawing starts at, as far as the model's plate goes.
   */
  sizeDrawing(svg) {
    const box = drawingBox(svg);
    if (!box) return svg;
    // The map's margins go around it, inside the model's largest sheet.
    const w = SIZE_RANGE_MM.max.w - 2 * this.marginMm;
    const h = SIZE_RANGE_MM.max.h - 2 * this.marginMm;
    return withRealWidth(
      svg,
      Math.min(
        this.typedWidthMm || this.startWidthMm,
        w,
        Math.floor((h * box.width) / box.height)
      )
    );
  }

  /** The plate a drawing waits on: its own size, as far as the model goes. */
  drawingPlate() {
    const box = this.drawing?.box;
    if (!box) return this.plan.size;
    const { min, max } = SIZE_RANGE_MM;
    const hold = (value, side) =>
      Math.min(max[side], Math.max(min[side], Math.ceil(value)));
    return {
      w: hold(this.drawingWidthMm, 'w'),
      h: hold((this.drawingWidthMm * box.height) / box.width, 'h'),
    };
  }

  /**
   * The line under the Map file control that names the drawing held and how
   * many shapes it has to class: once classes are applied the control's own
   * line names the levels file this panel gave it.
   */
  syncHeldDrawing() {
    const line = this.refs.drawingHeld;
    if (!line) return;
    const drawing = this.holdsMapFile() ? this.drawing : null;
    line.hidden = !(drawing?.shapes > 0);
    if (!line.hidden) {
      line.textContent = WORKFLOW_STRINGS.drawingHeld(
        drawing.name,
        drawing.shapes
      );
    }
    this.placeDoor();
  }

  /**
   * The door goes to the step shown, when the step has a place for it; the
   * first step's only while a drawing is held, else it waits in Class the
   * shapes. A door already there is left alone: moving the button a person
   * is on would drop their focus.
   */
  placeDoor(index = this.steps?.index()) {
    const slots = this.doorSlots;
    if (!slots) return;
    const held = this.holdsMapFile() && Boolean(this.drawing);
    const slot = index === 0 && !held ? slots[DOOR_HOME_STEP] : slots[index];
    if (!slot || slot.contains(this.refs.editDrawing)) return;
    for (const node of this.parts.door || []) slot.appendChild(node);
  }

  /**
   * How many shapes of the drawing held are on the map, or null when the
   * map is not made from a drawing the person chose (the sample station).
   */
  classedShapes() {
    if (this.mapType !== 'drawing' || this.source !== 'drawing') return null;
    if (!this.drawing) return null;
    return (this.drawing.regions || []).filter(
      (region) => region.class && region.class !== 'ignore'
    ).length;
  }

  /** Whether a drawing is held with none of its shapes on the map yet. */
  classesWait() {
    return this.classedShapes() === 0;
  }

  /**
   * What follows from the classes applied or not: the door is the step's own
   * action while they wait, the Apply classes step says where things stand,
   * and Next there waits.
   */
  syncClasses() {
    const waits = this.classesWait();
    const door = this.refs.editDrawing;
    if (door) {
      door.classList.toggle('btn-primary', waits);
      door.classList.toggle('btn-secondary', !waits);
    }
    const note = this.refs.applyNote;
    if (note) {
      const classed = this.classedShapes();
      const regions = this.drawing?.regions;
      let text = WORKFLOW_STRINGS.drawingApply;
      if (classed > 0 && this.drawing.asDrawn) {
        text = WORKFLOW_STRINGS.drawingAsDrawn;
      } else if (classed > 0) {
        text = WORKFLOW_STRINGS.drawingApplied(classed, regions.length);
      } else if (classed === 0) {
        text = regions
          ? WORKFLOW_STRINGS.drawingNoneApplied
          : WORKFLOW_STRINGS.drawingNotApplied;
      }
      if (note.textContent !== text) note.textContent = text;
    }
    this.steps?.refresh();
  }

  /**
   * The box the file control sizes a picture or drawing by when it reviews
   * one: on a map from a drawing, the drawing's own width (the Drawing width
   * control) at the drawing's shape, else the plate's; on any other map
   * none, so another tile never measures by the map's box.
   */
  syncFitBox() {
    if (this.mapType !== 'drawing' || this.destroyed) {
      setDesignFitBoxMm(null);
      return;
    }
    const w = this.drawingWidthMm > 0 ? this.drawingWidthMm : this.plan.size.w;
    const box = this.drawing?.box;
    const aspect =
      box?.width > 0 && box?.height > 0
        ? box.height / box.width
        : this.plan.size.h / this.plan.size.w;
    setDesignFitBoxMm({ w, h: Math.round(w * aspect * 1000) / 1000 });
  }

  /**
   * Open the drawing editor as a map on the drawing: the one kept here,
   * else whatever the file control holds (the levels file itself, when no
   * drawing was ever chosen: its shapes are a map's shapes too).
   */
  async openDrawing() {
    this.adoptPicture();
    const opener = this.refs.editDrawing;
    if (!this.drawing && this.plan.meta?.waiting) {
      this.sayDrawing(ADDRESS_STRINGS.waitingDoor);
      return;
    }
    // A draft reopens as the draft, with the classes it has now.
    if (this.source === 'draft') {
      await this.openDraft(opener);
      return;
    }
    if (!this.drawing) {
      const picture = this.currentPicture();
      if (!picture) {
        this.sayDrawing('Choose a drawing for the map file first.', true);
        return;
      }
      // The panel's own levels file is this plan drawn: open the plan, with
      // its classes, not its shapes all at Ignore.
      if (isLevelsFile(picture.svg)) {
        await this.openDraft(opener);
        return;
      }
      this.drawing = {
        svg: picture.svg,
        name: picture.name,
        box: drawingBox(picture.svg),
        classes: null,
        regions: null,
      };
      if (!(this.drawingWidthMm > 0)) this.drawingWidthMm = this.plan.size.w;
      if (this.refs.drawingWidth)
        this.refs.drawingWidth.value = String(this.drawingWidthMm);
    }
    const drawing = this.drawing;
    // The editor opens at the classes the drawing starts with.
    await this.starting;
    const editor = await this.getEditor();
    if (!editor || typeof editor.open !== 'function') {
      this.sayDrawing('The drawing editor is not on this page.', true);
      return;
    }
    const [{ analyzeSvg }, { EDITOR_STRINGS }] = await Promise.all([
      import('../svg-preparer.js'),
      import('../drawing-editor/strings.js'),
    ]);
    const cropped = async (shown, rect) => {
      const { cropSvgShapes } = await import('../svg-crop.js');
      const classes = editor.getMapClasses?.() || {};
      const removed = editor.getDeletedIndices?.() || [];
      for (const index of removed) delete classes[index];
      const { svg, from } = cropSvgShapes(shown.svg, rect, {
        without: removed,
        classes,
      });
      if (!from.length) return EDITOR_STRINGS.cropNothing;
      const kept = {};
      from.forEach((was, i) => {
        if (classes[was]) kept[i] = classes[was];
      });
      show(
        {
          svg,
          name: shown.name,
          box: drawingBox(svg),
          classes: kept,
          regions: null,
          from,
          uncropped: { ...shown, classes, uncropped: null },
        },
        EDITOR_STRINGS.cropped
      );
      return null;
    };
    const uncropped = ({ from, uncropped: before }) => {
      const now = editor.getMapClasses?.() || {};
      const classes = { ...before.classes };
      for (const was of from) delete classes[was];
      from.forEach((was, i) => {
        if (now[i]) classes[was] = now[i];
      });
      show({ ...before, classes }, EDITOR_STRINGS.cropUndone);
    };
    // A crop is of the drawing in the editor; the one kept here changes
    // when classes are applied, as they do.
    const show = (shown, sentence = null) => {
      const analysis = analyzeSvg(shown.svg);
      shown.shapes = analysis.elements.length;
      editor.open(shown.svg, analysis, {
        purpose: 'map',
        sourceName: shown.name,
        initialClasses: shown.classes,
        ownClasses: shown.ownClasses || [],
        levelTops: this.levelTops(),
        designWidthMm: this.widthOf(shown),
        designWidthKnown: true,
        ...(sentence
          ? { openedSentence: sentence(analysis.elements.length) }
          : {}),
        ...(shown.box
          ? {
              onCrop: (rect) =>
                cropped(shown, rect).catch((err) =>
                  failedSentence(err, ADDRESS_STRINGS.notDone.crop)
                ),
            }
          : {}),
        cropUndoable: Boolean(shown.uncropped),
        onUndoCrop: () => uncropped(shown),
        onApply: (result) => {
          this.keepDrawing(shown);
          this.takeRegions(result);
          backTo(opener);
        },
        onKeepOriginal: () => backTo(opener),
        onClose: () => backTo(opener),
      });
    };
    show(drawing);
  }

  /** How wide a crop of the drawing is, at the scale the drawing has. */
  widthOf({ box }) {
    const whole = this.drawing?.box;
    if (!box || !whole || box.width === whole.width) return this.drawingWidthMm;
    return (
      Math.round((this.drawingWidthMm * box.width * 100) / whole.width) / 100
    );
  }

  /** The drawing the editor held is the one kept here, at its own width. */
  keepDrawing(drawing) {
    if (drawing === this.drawing) return;
    this.drawingWidthMm = this.widthOf(drawing);
    this.drawing = drawing;
    if (this.refs.drawingWidth)
      this.refs.drawingWidth.value = String(this.drawingWidthMm);
    this.syncFitBox();
  }

  /** The editor's Apply classes: the regions become this panel's plan. */
  takeRegions(result) {
    const regions = Array.isArray(result?.regions) ? result.regions : [];
    if (!this.drawing) return;
    this.drawing.regions = regions;
    this.drawing.classes = classesOf(regions);
    this.drawing.ownClasses = Array.isArray(result?.ownClasses)
      ? result.ownClasses
      : [];
    this.drawing.asDrawn = false;
    this.source = 'drawing';
    this.rebuildFromDrawing();
    this.syncClasses();
  }

  /** The plan from the kept regions at the width the control says. */
  rebuildFromDrawing() {
    const drawing = this.drawing;
    if (!drawing?.regions) return;
    const widthMm =
      this.drawingWidthMm > 0 ? this.drawingWidthMm : this.plan.size.w;
    const { plan, warnings } = planFromRegions({
      regions: drawing.regions,
      own: drawing.ownClasses || [],
      box: drawing.box,
      scale: scaleFromWidth(drawing.box, widthMm),
      mapWidthMm: widthMm,
      // The sheet, this map inside its margins, is at least the model's.
      leastMm: {
        w: SIZE_RANGE_MM.min.w - 2 * MARGIN_MM.min,
        h: SIZE_RANGE_MM.min.h - 2 * MARGIN_MM.min,
      },
    });
    this.plan = plan;
    this.planWarnings = warnings;
    this.plate = 'whole';
    this.leaveWaiting();
    this.schedule(0);
  }

  /**
   * The Drawing width control: the width of the drawing in millimeters,
   * which sets the scale. Said as a scale once a drawing is known, and the
   * plan is rebuilt at it when one was applied.
   */
  setDrawingWidth(value) {
    const input = this.refs.drawingWidth;
    if (!(value > 0)) {
      if (input && this.drawingWidthMm > 0)
        input.value = String(this.drawingWidthMm);
      return;
    }
    this.drawingWidthMm = value;
    this.typedWidthMm = value;
    this.syncFitBox();
    const scale = scaleFromWidth(this.drawing?.box, value);
    if (scale) announce(scaleSentence(scale), { source: SOURCE });
    this.rebuildFromDrawing();
    this.noteStep();
  }

  /** A sentence under the door, said once. */
  sayDrawing(text, failed = false) {
    if (this.refs.drawingStatus) this.refs.drawingStatus.textContent = text;
    (failed ? announceError : announce)(text, { source: SOURCE });
  }

  tapeWidth() {
    const value = Number(
      stateManager.getState()?.parameters?.label_tape_width_mm
    );
    return Number.isFinite(value) && value > 0 ? value : 12.7;
  }

  /**
   * A map from a drawing starts with no north cue: a station drawing carries
   * its own north arrow, the plate's would land on the drawing, and a key
   * sheet needs none. The cue set here goes back when another type is
   * chosen; a cue the person chose stays. Nothing happens before the
   * model's parameters are in.
   */
  cueForType() {
    const cue = stateManager.getState()?.parameters?.north_cue;
    if (typeof cue !== 'string') return;
    if (this.mapType === 'drawing') {
      if (!cueSetForDrawing && cue === 'Arrow with N') {
        cueSetForDrawing = true;
        setOwnParameter('north_cue', 'None');
      }
    } else if (this.mapType && cueSetForDrawing) {
      cueSetForDrawing = false;
      if (cue === 'None') setOwnParameter('north_cue', 'Arrow with N');
    }
  }

  /** The tile's north cue, which decides where a split map's cue goes. */
  northCue() {
    const cue = stateManager.getState()?.parameters?.north_cue;
    return typeof cue === 'string' && cue ? cue : 'Arrow with N';
  }

  bed() {
    if (this.bedKey === 'custom') return { w: this.custom.w, d: this.custom.d };
    return BED_PRESETS.find((b) => b.key === this.bedKey) || BED_PRESETS[0];
  }

  build() {
    const section = el('section', 'braille-panel tactile-map-panel');
    section.id = 'tactileMapPanel';
    if (this.mapType) section.dataset.mapType = this.mapType;
    section.setAttribute('aria-labelledby', 'tactileMapHeading');

    const heading = el('h2', 'braille-panel-heading', '');
    heading.id = 'tactileMapHeading';
    section.appendChild(heading);
    this.refs.heading = heading;

    // Under the heading, so it stands on the chooser and every step.
    const prototype = el('p', 'tactile-map-prototype', PROTOTYPE_NOTE[0]);
    prototype.id = 'tactileMapPrototype';
    const issues = el('a', '', PROTOTYPE_NOTE[1]);
    issues.href = ISSUES_URL;
    issues.target = '_blank';
    issues.rel = 'noopener noreferrer';
    prototype.append(issues, PROTOTYPE_NOTE[2]);
    section.appendChild(prototype);

    // The parts the steps lay out, by group (see arrange()).
    const parts = {};
    const add = (group, node) => {
      (parts[group] ||= []).push(node);
    };
    this.parts = parts;

    const help = el('p', 'braille-panel-help', PLATES_INTRO.here);
    help.id = 'tactileMapHelp';
    add('intro', help);
    this.refs.intro = help;

    // The trim: the empty plate around what prints cut away, the band kept.
    const trimRow = el('div', 'braille-panel-toggle-row');
    const trimBox = document.createElement('input');
    trimBox.type = 'checkbox';
    trimBox.id = 'tactileMapTrim';
    trimBox.checked = this.trim;
    trimBox.setAttribute('aria-describedby', 'tactileMapTrimHelp');
    trimBox.addEventListener('change', () => {
      this.trim = trimBox.checked;
      this.schedule(0);
    });
    const trimLabel = el('label', '', 'Trim the empty edges');
    trimLabel.htmlFor = trimBox.id;
    trimRow.appendChild(trimBox);
    trimRow.appendChild(trimLabel);
    add('trim', trimRow);
    const trimHelp = el(
      'p',
      'braille-panel-help',
      'Cuts the empty plate around what prints; the margin stays.'
    );
    trimHelp.id = 'tactileMapTrimHelp';
    add('trim', trimHelp);
    this.refs.trim = trimBox;

    // The map's size: the whole printed sheet, from which the face is what
    // the bands leave (sheet.js sheetForSize).
    const sizeBox = el('fieldset', 'braille-panel-choice tactile-map-size');
    sizeBox.id = 'tactileMapSize';
    sizeBox.appendChild(el('legend', '', SIZE_STRINGS.legend));
    const sizeHelp = el('p', 'braille-panel-help');
    sizeHelp.id = 'tactileMapSizeHelp';
    sizeBox.appendChild(sizeHelp);
    const sizeInputs = {};
    for (const [key, id, text] of [
      ['w', 'tactileMapSizeW', SIZE_STRINGS.width],
      ['h', 'tactileMapSizeH', SIZE_STRINGS.height],
    ]) {
      const row = el('div', 'braille-panel-toggle-row');
      const label = el('label', 'braille-panel-label', text);
      label.htmlFor = id;
      const input = document.createElement('input');
      input.type = 'number';
      input.id = id;
      input.className = 'braille-panel-number';
      input.step = '1';
      input.setAttribute('aria-describedby', sizeHelp.id);
      input.addEventListener('change', () => this.sizeTyped(key, input.value));
      row.append(label, input);
      sizeBox.appendChild(row);
      sizeInputs[key] = input;
    }
    // Shown, not live: a typed size is said once, when it is raised.
    const sizeResult = el('p', 'braille-panel-help');
    sizeResult.id = 'tactileMapSizeResult';
    sizeBox.appendChild(sizeResult);
    add('size', sizeBox);
    this.refs.size = { help: sizeHelp, result: sizeResult, ...sizeInputs };

    const bedLabel = el('label', 'braille-panel-label', 'Print bed');
    bedLabel.htmlFor = 'tactileMapBed';
    // The printer's bed: in the size step for a place or route map, beside
    // the size it cuts into plates.
    add('printer', bedLabel);

    const select = el('select', 'braille-panel-select');
    select.id = 'tactileMapBed';
    select.setAttribute('aria-describedby', 'tactileMapHelp');
    for (const bed of BED_PRESETS) {
      const option = document.createElement('option');
      option.value = bed.key;
      option.textContent = bed.name;
      select.appendChild(option);
    }
    select.value = this.bedKey;
    select.addEventListener('change', () => {
      this.bedKey = select.value;
      this.refs.custom.hidden = this.bedKey !== 'custom';
      this.showSize();
      this.schedule();
    });
    add('printer', select);
    this.refs.select = select;

    const custom = el('div', 'tactile-map-custom');
    custom.hidden = this.bedKey !== 'custom';
    for (const [key, id, text] of [
      ['w', 'tactileMapBedWidth', 'Bed width (mm)'],
      ['d', 'tactileMapBedDepth', 'Bed depth (mm)'],
    ]) {
      const row = el('div', 'braille-panel-toggle-row');
      const label = el('label', 'braille-panel-label', text);
      label.htmlFor = id;
      const input = document.createElement('input');
      input.type = 'number';
      input.id = id;
      input.className = 'braille-panel-number';
      input.min = String(CUSTOM_MIN_MM);
      input.max = String(CUSTOM_MAX_MM);
      input.step = '1';
      input.value = String(this.custom[key]);
      input.addEventListener('change', () => {
        const value = Number(input.value);
        if (Number.isFinite(value)) {
          this.custom[key] = Math.min(
            CUSTOM_MAX_MM,
            Math.max(CUSTOM_MIN_MM, value)
          );
          input.value = String(this.custom[key]);
          this.schedule();
        }
      });
      row.appendChild(label);
      row.appendChild(input);
      custom.appendChild(row);
    }
    add('printer', custom);
    this.refs.custom = custom;

    const summary = el('p', 'braille-panel-help tactile-map-summary');
    summary.id = 'tactileMapSummary';
    summary.setAttribute('aria-live', 'polite');
    add('bed', summary);
    this.refs.summary = summary;

    const plates = el('fieldset', 'braille-panel-choice');
    plates.id = 'tactileMapPlates';
    plates.appendChild(el('legend', '', 'Plate'));
    add('bed', plates);
    this.refs.plates = plates;

    const paperRow = el(
      'div',
      'braille-panel-toggle-row tactile-map-switch-row'
    );
    const paperBox = document.createElement('input');
    paperBox.type = 'checkbox';
    paperBox.id = 'tactileMapPaper';
    paperBox.checked = this.showPaper;
    paperBox.addEventListener('change', () => {
      this.showPaper = paperBox.checked;
      this.syncPaper();
    });
    const paperLabel = el('label', '', 'Show the map paper');
    paperLabel.htmlFor = paperBox.id;
    paperRow.appendChild(paperBox);
    paperRow.appendChild(paperLabel);
    add('bed', paperRow);
    this.refs.paper = paperBox;

    // The plate itself, beside its paper: off, the model hides so the paper
    // reads. The View menu's Show Model is the same switch, but that menu
    // shows only in Standard mode; each follows the other.
    if (this.getDisplayOptions) {
      const modelRow = el(
        'div',
        'braille-panel-toggle-row tactile-map-switch-row'
      );
      const modelBox = document.createElement('input');
      modelBox.type = 'checkbox';
      modelBox.id = 'tactileMapModel';
      modelBox.checked = this.getDisplayOptions()?.get('model') ?? true;
      modelBox.addEventListener('change', () => {
        // The box speaks its own state; the switch stays quiet.
        this.getDisplayOptions()?.set('model', modelBox.checked, {
          announce: false,
        });
      });
      const modelLabel = el('label', '', 'Show the model');
      modelLabel.htmlFor = modelBox.id;
      modelRow.appendChild(modelBox);
      modelRow.appendChild(modelLabel);
      add('bed', modelRow);
      this.refs.model = modelBox;
      this.onDisplayOption = (event) => {
        if (event.detail?.option === 'model') {
          modelBox.checked = Boolean(event.detail.enabled);
        }
      };
      document.addEventListener('display-option-change', this.onDisplayOption);
    }

    const sizeLabel = el('label', 'braille-panel-label', 'Paper');
    sizeLabel.htmlFor = 'tactileMapPaperSize';
    add('bed', sizeLabel);
    const sizeSelect = el('select', 'braille-panel-select');
    sizeSelect.id = 'tactileMapPaperSize';
    for (const size of PAPER_SIZES) {
      const option = document.createElement('option');
      option.value = size.key;
      option.textContent = size.name;
      sizeSelect.appendChild(option);
    }
    sizeSelect.value = this.paperSize;
    sizeSelect.addEventListener('change', () => {
      this.paperSize = sizeSelect.value;
    });
    add('bed', sizeSelect);
    this.refs.paperSize = sizeSelect;

    // The sheet: the blank band around the face, and where the title
    // stands (on its own band above the face, inside its top edge, or not
    // at all).
    const marginRow = el('div', 'braille-panel-toggle-row');
    const marginLabel = el('label', 'braille-panel-label', 'Margin (mm)');
    marginLabel.htmlFor = 'tactileMapMargin';
    const marginInput = document.createElement('input');
    marginInput.type = 'number';
    marginInput.id = 'tactileMapMargin';
    marginInput.className = 'braille-panel-number';
    marginInput.min = String(MARGIN_MM.min);
    marginInput.max = String(MARGIN_MM.max);
    marginInput.step = '1';
    marginInput.value = String(this.marginMm);
    marginInput.setAttribute('aria-describedby', 'tactileMapMarginHelp');
    marginInput.addEventListener('change', () => {
      const value = Number(marginInput.value);
      if (Number.isFinite(value)) {
        this.marginMm = Math.min(
          MARGIN_MM.max,
          Math.max(MARGIN_MM.min, Math.round(value))
        );
        marginInput.value = String(this.marginMm);
        this.schedule(0);
      }
    });
    marginRow.appendChild(marginLabel);
    marginRow.appendChild(marginInput);
    add('bed', marginRow);
    const marginHelp = el(
      'p',
      'braille-panel-help',
      'The blank band around the map on every side, 10 to 40 mm, where the title and the labels have room to stand clear of the shapes.'
    );
    marginHelp.id = 'tactileMapMarginHelp';
    add('bed', marginHelp);
    this.refs.margin = marginInput;

    if (this.config.titleParam) {
      const placeLabel = el('label', 'braille-panel-label', 'Title placement');
      placeLabel.htmlFor = 'tactileMapTitlePlacement';
      add('bed', placeLabel);
      const placeSelect = el('select', 'braille-panel-select');
      placeSelect.id = 'tactileMapTitlePlacement';
      for (const choice of TITLE_PLACEMENTS) {
        const option = document.createElement('option');
        option.value = choice.key;
        option.textContent = choice.name;
        placeSelect.appendChild(option);
      }
      placeSelect.value = this.titlePlacement;
      placeSelect.addEventListener('change', () => {
        this.titlePlacement = placeSelect.value;
        this.schedule(0);
      });
      add('bed', placeSelect);
      this.refs.titlePlacement = placeSelect;
    }

    const styleLabel = el('label', 'braille-panel-label', 'Plate name style');
    styleLabel.htmlFor = 'tactileMapIdStyle';
    add('bed', styleLabel);
    const styleSelect = el('select', 'braille-panel-select');
    styleSelect.id = 'tactileMapIdStyle';
    for (const style of ID_STYLES) {
      const option = document.createElement('option');
      option.value = style.key;
      option.textContent = style.name;
      styleSelect.appendChild(option);
    }
    styleSelect.value = this.idStyle;
    styleSelect.addEventListener('change', () => {
      this.idStyle = styleSelect.value;
      this.schedule(0);
    });
    add('bed', styleSelect);
    this.refs.idStyle = styleSelect;

    // Whether the map carries labels, and what a place's number and the
    // key's words are made of: braille wedges, braille label tape, or raised
    // numbers and letters. The tape's grade and cut show only for tape.
    if (this.config.numberWedgesParam) {
      const labelsLabel = el('label', 'braille-panel-label', 'Labels');
      labelsLabel.htmlFor = 'tactileMapLabels';
      add('bed', labelsLabel);
      const labelsSelect = el('select', 'braille-panel-select');
      labelsSelect.id = 'tactileMapLabels';
      for (const choice of LABEL_STYLES) {
        const option = document.createElement('option');
        option.value = choice.key;
        option.textContent = choice.name;
        labelsSelect.appendChild(option);
      }
      labelsSelect.value = this.labelStyle;
      labelsSelect.addEventListener('change', () => {
        this.labelStyle = labelsSelect.value;
        this.labelsSet = true;
        this.syncTapeParts();
        this.syncWedgeParts();
        this.schedule(0);
      });
      add('bed', labelsSelect);
      this.refs.labels = labelsSelect;

      const placeLabel = el(
        'label',
        'braille-panel-label',
        'A wedge with no room on its place'
      );
      placeLabel.htmlFor = 'tactileMapWedgePlace';
      add('bed', placeLabel);
      const placeSelect = el('select', 'braille-panel-select');
      placeSelect.id = 'tactileMapWedgePlace';
      for (const choice of WEDGE_PLACES) {
        const option = document.createElement('option');
        option.value = choice.key;
        option.textContent = choice.name;
        placeSelect.appendChild(option);
      }
      placeSelect.value = this.wedgePlace;
      placeSelect.addEventListener('change', () => {
        this.wedgePlace = placeSelect.value;
        this.schedule(0);
      });
      add('bed', placeSelect);
      this.refs.wedgePlace = placeSelect;
      this.refs.wedgeParts = [placeLabel, placeSelect];
      this.syncWedgeParts();
    }

    // The braille on tape: the grade the translator measures the labels
    // in, and under it what the tape comes to.
    const gradeLabel = el('label', 'braille-panel-label', 'Braille on tape');
    gradeLabel.htmlFor = 'tactileMapTapeGrade';
    add('bed', gradeLabel);
    const gradeSelect = el('select', 'braille-panel-select');
    gradeSelect.id = 'tactileMapTapeGrade';
    for (const grade of TAPE_GRADES) {
      const option = document.createElement('option');
      option.value = grade.key;
      option.textContent = grade.name;
      gradeSelect.appendChild(option);
    }
    gradeSelect.value = this.tapeGrade;
    gradeSelect.addEventListener('change', () => {
      this.tapeGrade = gradeSelect.value;
      this.tapeStopped = false;
      this.schedule(0);
    });
    add('bed', gradeSelect);
    this.refs.tapeGrade = gradeSelect;
    // A live region right after its select, and not the select's description
    // too: as both, NVDA said each change twice.
    const tapeNote = el('p', 'braille-panel-help tactile-map-tape-note');
    tapeNote.id = 'tactileMapTapeNote';
    tapeNote.setAttribute('aria-live', 'polite');
    add('bed', tapeNote);
    this.refs.tapeNote = tapeNote;

    // How the channels are cut: a recess with a floor under the tape, or
    // right through the plate for tape that lies on the backing board.
    const cutLabel = el('label', 'braille-panel-label', 'Tape channels');
    cutLabel.htmlFor = 'tactileMapChannelCut';
    add('bed', cutLabel);
    const cutSelect = el('select', 'braille-panel-select');
    cutSelect.id = 'tactileMapChannelCut';
    for (const cut of CHANNEL_CUTS) {
      const option = document.createElement('option');
      option.value = cut.key;
      option.textContent = cut.name;
      cutSelect.appendChild(option);
    }
    cutSelect.value = this.channelCut;
    cutSelect.addEventListener('change', () => {
      this.channelCut = cutSelect.value;
      this.schedule(0);
    });
    add('bed', cutSelect);
    this.refs.channelCut = cutSelect;
    // Empty unless the warning applies; in the tree from the start, so its
    // first sentence is spoken.
    const channelNote = el('p', 'braille-panel-help tactile-map-channel-note');
    channelNote.id = 'tactileMapChannelNote';
    channelNote.setAttribute('aria-live', 'polite');
    add('bed', channelNote);
    this.refs.channelNote = channelNote;
    this.refs.tapeParts = [
      gradeLabel,
      gradeSelect,
      tapeNote,
      cutLabel,
      cutSelect,
      channelNote,
    ];
    this.syncTapeParts();

    // The plan's warnings, folded: a draft of a whole block can carry fifty,
    // and the plates and the render button stand after them.
    const warningsBox = el(
      'details',
      'forge-disclosure tactile-map-warnings-box'
    );
    warningsBox.id = 'tactileMapWarningsBox';
    warningsBox.hidden = true;
    const warningsSummary = el('summary');
    const warningsTitle = el('span', 'forge-disclosure-title');
    warningsSummary.appendChild(warningsTitle);
    warningsBox.appendChild(warningsSummary);
    const warnings = el('ul', 'braille-panel-help tactile-map-warnings');
    warnings.id = 'tactileMapWarnings';
    warningsBox.appendChild(warnings);
    add('warnings', warningsBox);
    this.refs.warnings = warnings;
    this.refs.warningsBox = warningsBox;
    this.refs.warningsTitle = warningsTitle;

    const widthRow = el('div', 'braille-panel-toggle-row tactile-map-drawing');
    const widthLabel = el('label', 'braille-panel-label', 'Drawing width (mm)');
    widthLabel.htmlFor = 'tactileMapDrawingWidth';
    const widthInput = document.createElement('input');
    widthInput.type = 'number';
    widthInput.id = 'tactileMapDrawingWidth';
    widthInput.className = 'braille-panel-number';
    widthInput.min = '1';
    widthInput.step = 'any';
    widthInput.value = String(
      this.drawingWidthMm > 0 ? this.drawingWidthMm : this.plan.size.w
    );
    widthInput.addEventListener('change', () => {
      this.setDrawingWidth(Number(widthInput.value));
    });
    widthRow.appendChild(widthLabel);
    widthRow.appendChild(widthInput);
    add('width', widthRow);
    this.refs.drawingWidth = widthInput;

    const doorRow = el('div', 'braille-translate-row tactile-map-drawing-row');
    const door = el(
      'button',
      'btn btn-secondary braille-translate-btn',
      'Edit drawing as a map'
    );
    door.type = 'button';
    door.id = 'tactileMapEditDrawing';
    this.refs.editDrawing = door;
    door.addEventListener('click', () => {
      this.openDrawing().catch((err) => {
        this.sayDrawing(
          failedSentence(err, ADDRESS_STRINGS.notDone.drawing),
          true
        );
      });
    });
    doorRow.appendChild(door);
    add('door', doorRow);
    const drawingStatus = el('p', 'braille-panel-help');
    drawingStatus.id = 'tactileMapDrawingStatus';
    drawingStatus.setAttribute('role', 'status');
    add('door', drawingStatus);
    this.refs.drawingStatus = drawingStatus;

    // Your own set: the file door under step 3's Symbol set choice. A file
    // loaded stays yours to come back to; a built-in set puts it aside.
    const symbols = el('div', 'braille-translate-row tactile-map-symbols');
    const load = el(
      'button',
      'btn btn-secondary braille-translate-btn',
      'Load a symbol library'
    );
    load.type = 'button';
    const file = document.createElement('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.id = 'tactileMapSymbolFile';
    file.hidden = true;
    file.tabIndex = -1;
    file.setAttribute('aria-hidden', 'true');
    const status = el('p', 'braille-panel-help');
    status.id = 'tactileMapSymbolStatus';
    status.setAttribute('role', 'status');
    load.addEventListener('click', () => file.click());
    file.addEventListener('change', () => {
      const chosen = file.files && file.files[0];
      if (!chosen) return;
      loadSymbolLibraryFile(chosen)
        .then(({ symbols: set, warnings: notes }) => {
          this.ownSymbols = set;
          setActiveSet(BUILT_IN_SETS[0].key);
          setLibrary(set);
          this.showStandIns();
          status.textContent = [
            ADDRESS_STRINGS.symbolsLoaded(set.length, chosen.name),
            status.textContent,
            ...notes,
          ]
            .filter(Boolean)
            .join(' ');
          announce(status.textContent, { source: SOURCE });
          this.schedule(0);
        })
        .catch((err) => {
          status.textContent = err.message;
          announceError(err.message, { source: SOURCE });
        })
        .finally(() => {
          file.value = '';
        });
    });
    symbols.appendChild(load);
    symbols.appendChild(file);
    this.refs.symbolStatus = status;
    add('symbols', symbols);
    add('symbols', status);

    const actions = el('div', 'braille-translate-row tactile-map-actions');
    const renderAll = el(
      'button',
      'btn btn-primary braille-translate-btn',
      'Render every plate and download'
    );
    renderAll.type = 'button';
    renderAll.id = 'tactileMapRenderAll';
    renderAll.addEventListener('click', () => {
      this.renderEveryPlate().catch((err) => {
        this.say(failedSentence(err, ADDRESS_STRINGS.notDone.plates), true);
      });
    });
    const cancel = el(
      'button',
      'btn btn-secondary braille-translate-btn',
      'Cancel'
    );
    cancel.type = 'button';
    cancel.id = 'tactileMapRenderCancel';
    cancel.hidden = true;
    cancel.addEventListener('click', () => {
      if (!this.running) return;
      this.cancelRequested = true;
      this.say('Stopping after this plate.');
    });
    const pdfButton = el(
      'button',
      'btn btn-secondary braille-translate-btn',
      'Download the PDF'
    );
    pdfButton.type = 'button';
    pdfButton.id = 'tactileMapPdf';
    pdfButton.addEventListener('click', () => {
      try {
        this.downloadPdf();
      } catch (err) {
        this.say(err?.message || String(err), true);
      }
    });
    actions.appendChild(renderAll);
    actions.appendChild(pdfButton);
    actions.appendChild(cancel);
    add('render', actions);
    this.refs.renderAll = renderAll;
    this.refs.pdfButton = pdfButton;
    this.refs.cancel = cancel;

    const renderStatus = el('p', 'braille-panel-help');
    renderStatus.id = 'tactileMapRenderStatus';
    add('render', renderStatus);
    this.refs.renderStatus = renderStatus;

    // The chooser or the type's steps: laid out by arrange().
    const workflow = el('div', 'tactile-map-workflow');
    workflow.id = 'tactileMapWorkflow';
    section.appendChild(workflow);
    this.refs.workflow = workflow;

    return section;
  }

  /**
   * The map's purpose first: the chooser when no type is known, else the
   * type's numbered steps with every control in its step. The controls are
   * the same elements whatever the layout (ids kept); a type's unused ones
   * stay out of the page.
   */
  arrange({ focus = false } = {}) {
    const box = this.refs.workflow;
    if (!box) return;
    const heading = this.refs.heading;
    if (!this.mapType) {
      delete this.el.dataset.mapType;
      heading.textContent = MAP_TYPE_QUESTION;
      this.steps = null;
      this.stepShown = null;
      this.syncGenerateHold();
      this.syncReview();
      this.fileSlot = null;
      box.replaceChildren(this.buildChooser());
      this.syncFileControl();
      if (focus) box.querySelector('input[type="radio"]')?.focus();
      return;
    }
    const type = mapType(this.mapType);
    this.el.dataset.mapType = type.key;
    heading.textContent = type.name;
    this.address?.setMode(type.key);
    this.steps = createSteps({
      id: 'tactileMapSteps',
      names: type.steps,
      need: (i) => this.stepNeed(i),
      onShow: (i) => {
        this.stepShown = i;
        this.placeDoor(i);
        this.placeFileButton(i);
        this.syncGenerateHold();
        this.syncReview();
        this.showRoutes();
        if (i === 1) this.scheduleRoutes(0);
        // The size step opens on the frame of the ground the map covers.
        if (this.sizeShownAt(i)) this.coverFitPending = true;
        this.refitShown();
        this.syncCover();
      },
      onBackFromFirst: () => this.chooseAgain(),
    });
    const a = this.address?.parts || {};
    const p = this.parts;
    // Your own set's file door lives under step 3's Symbol set choice.
    const symbolDoor = this.address?.refs?.symbolDoor;
    if (symbolDoor) {
      for (const node of p.symbols || []) symbolDoor.appendChild(node);
    }
    const note = (text) => [el('p', 'braille-panel-help', text)];
    const fill = (section, groups) => {
      for (const group of groups) {
        for (const node of group || []) section.appendChild(node);
      }
    };
    const [s1, s2, s3, s4, s5, s6] = this.steps.sections;
    this.fileSlot = null;
    this.doorSlots = null;
    this.refs.applyNote = null;
    // The bed's plates are said where the bed is chosen: under the size for
    // a place or route map, in Check and print's first sentence for a drawing.
    const sized = this.sizeStep() >= 0;
    this.refs.select?.setAttribute(
      'aria-describedby',
      sized ? 'tactileMapSizeResult' : 'tactileMapHelp'
    );
    if (this.refs.intro) {
      this.refs.intro.textContent = sized
        ? PLATES_INTRO.sized(this.sizeStep() + 1)
        : PLATES_INTRO.here;
    }
    // A route map fits its walk already: no trim switch for it.
    for (const node of p.trim || []) node.remove();
    if (type.key === 'place') {
      // A place map has a size, so it prints at that size: no trim.
      for (const node of p.trim || []) node.remove();
      fill(s1, [a.where, [this.address?.refs?.fileNote]]);
      fill(s2, [a.scale, p.size, p.printer]);
      fill(s3, [a.landmarks]);
      fill(s4, [a.make]);
      fill(s5, [p.intro, p.bed, p.warnings, p.door, p.render]);
    } else if (type.key === 'route') {
      this.routeList ??= createRouteOptions({
        onChoose: (i) => this.chooseRoute(i, 'list'),
      });
      fill(s1, [a.where, a.to]);
      fill(s2, [a.travel, a.steps, [this.routeList.el]]);
      fill(s3, [a.landmarks]);
      fill(s4, [p.size, p.printer]);
      fill(s5, [a.make]);
      fill(s6, [p.intro, p.bed, p.warnings, p.door, p.render]);
    } else {
      this.fileSlot = el('div', 'tactile-map-file-slot');
      const held = el('p', 'braille-panel-help');
      held.id = 'tactileMapDrawingHeld';
      held.hidden = true;
      this.refs.drawingHeld = held;
      // The door has a place in every step but the width's, and stands in
      // the one shown: a person who has just converted a picture, or who is
      // told to press Apply classes, finds the editor where they are.
      const slot = () => el('div', 'tactile-map-door-slot');
      this.doorSlots = { 0: slot(), 2: slot(), 3: slot(), 4: slot() };
      const applyNote = el('p', 'braille-panel-help');
      applyNote.id = 'tactileMapApplyNote';
      this.refs.applyNote = applyNote;
      fill(s1, [
        note(WORKFLOW_STRINGS.drawingChoose),
        [this.fileSlot, held, this.doorSlots[0]],
      ]);
      fill(s2, [p.width]);
      fill(s3, [[this.doorSlots[2]], a.symbolSet]);
      fill(s4, [[applyNote, this.doorSlots[3]]]);
      fill(s5, [
        p.intro,
        note(WORKFLOW_STRINGS.drawingNorth),
        p.trim,
        p.printer,
        p.bed,
        p.warnings,
        [this.doorSlots[4]],
        p.render,
      ]);
      fill(this.doorSlots[DOOR_HOME_STEP], [p.door]);
    }
    this.placeFileButton(0);
    box.replaceChildren(this.steps.el);
    this.syncFileControl();
    this.syncHeldDrawing();
    this.syncClasses();
    if (focus) this.steps.show(0);
  }

  /** The three map types as radios, each with its sentence, and Next. */
  buildChooser() {
    const wrap = el('div', 'tactile-map-chooser');
    const group = el('fieldset', 'braille-panel-choice tactile-map-types');
    group.id = 'tactileMapChooser';
    group.appendChild(el('legend', 'sr-only', WORKFLOW_STRINGS.chooserLegend));
    const radios = MAP_TYPES.map((type) => {
      const card = el('div', 'tactile-map-type-card');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'tactileMapType';
      radio.id = `tactileMapType-${type.key}`;
      radio.value = type.key;
      radio.checked = type.key === this.lastType;
      const name = el('label', 'tactile-map-type-name', type.name);
      name.htmlFor = radio.id;
      const sentence = el('p', 'braille-panel-help', type.sentence);
      sentence.id = `${radio.id}-sentence`;
      radio.setAttribute('aria-describedby', sentence.id);
      card.appendChild(radio);
      card.appendChild(name);
      card.appendChild(sentence);
      group.appendChild(card);
      return radio;
    });
    wrap.appendChild(group);
    const row = el('div', 'braille-translate-row tactile-map-step-actions');
    const next = el(
      'button',
      'btn btn-primary braille-translate-btn',
      STEP_STRINGS.next
    );
    next.type = 'button';
    next.id = 'tactileMapChooserNext';
    const reason = el(
      'span',
      'braille-panel-help tactile-map-step-reason',
      WORKFLOW_STRINGS.chooserReason
    );
    reason.id = 'tactileMapChooserReason';
    const sync = () => {
      const chosen = radios.some((r) => r.checked);
      next.disabled = !chosen;
      reason.textContent = chosen ? '' : WORKFLOW_STRINGS.chooserReason;
      if (chosen) next.removeAttribute('aria-describedby');
      else next.setAttribute('aria-describedby', reason.id);
    };
    for (const r of radios) r.addEventListener('change', sync);
    next.addEventListener('click', () => {
      const chosen = radios.find((r) => r.checked);
      if (chosen) this.setType(chosen.value);
    });
    sync();
    row.appendChild(next);
    row.appendChild(reason);
    wrap.appendChild(row);
    return wrap;
  }

  /**
   * A type chosen: a place or route map shows the empty plate until its
   * draft; a map from a drawing shows the sample station, its example.
   */
  setType(key) {
    const type = mapType(key);
    if (!type) return;
    const before = stateManager.getState()?.parameters;
    this.mapType = type.key;
    this.lastType = type.key;
    this.startLabels();
    this.syncFitBox();
    this.cueForType();
    this.trim = false;
    if (this.refs.trim) this.refs.trim.checked = this.trim;
    if (type.key === 'drawing') {
      if (this.plan.meta?.waiting) {
        this.plan = sampleStationPlan();
        this.source = null;
        this.planWarnings = [];
        this.plate = 'whole';
        this.leaveWaiting();
        this.schedule(0);
      }
    } else {
      this.wait();
    }
    this.arrange({ focus: true });
    this.noteStep(before);
  }

  /** Back from the first step: the chooser again, the type still ticked. */
  chooseAgain() {
    this.lastType = this.mapType;
    this.mapType = null;
    this.syncFitBox();
    this.arrange({ focus: true });
  }

  /**
   * A place map's file button: under the search, where a file does for a
   * place, and in the later steps under Make the map, for a server that does
   * not answer.
   */
  placeFileButton(index) {
    const refs = this.address?.refs;
    if (this.mapType !== 'place' || !refs?.fileRow) return;
    const before = index === 0 ? refs.fileNote : refs.attribution;
    before.before(refs.fileRow, refs.fileHelp);
  }

  /** Why Next waits on a step, or null. */
  stepNeed(index) {
    const key = this.mapType;
    if (
      key === 'place' &&
      index === 0 &&
      !this.address?.getPlace() &&
      this.osm?.source !== 'file'
    ) {
      return WORKFLOW_STRINGS.needPlace;
    }
    if (
      key === 'route' &&
      index === 0 &&
      !(this.address?.getPlace() && this.address?.getDest())
    ) {
      return WORKFLOW_STRINGS.needBoth;
    }
    if (key === 'drawing' && index === 0 && !this.holdsMapFile()) {
      return WORKFLOW_STRINGS.needDrawing;
    }
    if (index === 0 && this.pictureWaits()) return WORKFLOW_STRINGS.needConvert;
    if (index === APPLY_STEP && this.classesWait()) {
      return WORKFLOW_STRINGS.needApply;
    }
    if (key === 'route' && index === 1) {
      const travel = this.address?.getTravel();
      if (travel?.mode === 'transit' && !travel.journey) {
        return WORKFLOW_STRINGS.needJourney;
      }
      if (travel?.mode === 'walk' && this.routesState === 'finding') {
        return ROUTE_STRINGS.needFinding;
      }
      if (travel?.mode === 'walk' && this.routesState === 'none') {
        return ROUTE_STRINGS.needNone;
      }
    }
    const makeAt = key ? mapType(key).steps.indexOf('Make the map') : -1;
    if (key !== 'drawing' && index === makeAt && this.source !== 'draft') {
      return WORKFLOW_STRINGS.needMap;
    }
    return null;
  }

  /**
   * Journeys by bus and train: a stub when a test handed one in, else the
   * planner from the lazy transit chunk, kept for the session.
   */
  async journeys(ask) {
    if (this.planJourneys) return this.planJourneys(ask);
    if (!this.transitPlanner) {
      const { createTransitPlanner } = await import('./transit.js');
      this.transitPlanner = createTransitPlanner();
    }
    return this.transitPlanner.planJourneys(ask);
  }

  /** The geocoder: a stub when a test handed one in, else the lazy chunk. */
  async geocode(query, options) {
    if (!this.searchPlaces) {
      const { searchPlaces } = await import('./geocode.js');
      this.searchPlaces = searchPlaces;
    }
    return options
      ? this.searchPlaces(query, options)
      : this.searchPlaces(query);
  }

  /**
   * The map data pull: a stub when a test handed one in, else the lazy
   * chunk that asks the map tiles first and the Overpass servers after.
   */
  async pull(where) {
    if (!this.pullArea) {
      const { pullMapData } = await import('./map-data.js');
      this.pullArea = pullMapData;
    }
    return this.pullArea(where);
  }

  /** Whether a walk joins two places in the data, as the route draft walks. */
  async walkJoins({ elements, from, to }) {
    const { walkBetween } = await import('./walk-graph.js');
    return walkBetween({ elements, from, to }) !== null;
  }

  /** What the walks are found for: both places and the steps choice. */
  routesKey() {
    const from = this.address?.getPlace();
    const to = this.address?.getDest();
    if (!from || !to) return null;
    return `${from.lat},${from.lon}:${to.lat},${to.lon}:${this.address.avoidSteps()}`;
  }

  /** Whether a route map on foot has both places, so it has walks to offer. */
  routesWanted() {
    return (
      this.mapType === 'route' &&
      this.address?.getTravel()?.mode === 'walk' &&
      this.routesKey() !== null
    );
  }

  /** Find the walks again after a short pause: a dot dragged moves often. */
  scheduleRoutes(waitMs = ROUTES_WAIT_MS) {
    clearTimeout(this.routesTimer);
    this.routesTimer = setTimeout(() => {
      this.routesTimer = null;
      this.findRoutes().catch((err) => {
        announceError(err?.message || String(err), { source: SOURCE });
      });
    }, waitMs);
  }

  /** The finding's sentence: shown under the list, said in the routes step. */
  routesSay(text, failed = false) {
    this.routeList?.setStatus(text);
    if (this.stepShown === 1) {
      (failed ? announceError : announce)(text, { source: SOURCE });
    }
  }

  /**
   * The walks between the two places (walk-graph.js walkOptions), from the
   * data around them, which "Make the map" finds kept. A route chosen before
   * stays chosen when it is found again.
   */
  async findRoutes() {
    if (!this.routesWanted()) {
      this.clearRoutes();
      return;
    }
    const key = this.routesKey();
    if (key === this.routesFor && this.routesState !== 'failed') return;
    const run = ++this.routesRun;
    const before = this.routes[this.routeChosen]?.via ?? null;
    this.routesFor = key;
    this.routesState = 'finding';
    this.routes = [];
    this.routeList?.set([], -1);
    this.routesSay(ROUTE_STRINGS.finding);
    this.showRoutes();
    this.steps?.refresh();
    // Any failure leaves the list failed, never finding: a code file that
    // did not load says so, the data's own failure is said as the data's,
    // and any other fault as it is.
    let area = null;
    let options;
    try {
      area = await this.address.routeArea();
      if (run !== this.routesRun) return;
      if (!area) {
        this.clearRoutes();
        return;
      }
      const { walkOptions } = await import('./walk-graph.js');
      options = walkOptions({
        elements: area.elements,
        from: area.from,
        to: area.to,
        avoidSteps: this.address.avoidSteps(),
      });
    } catch (error) {
      if (run !== this.routesRun) return;
      this.routesState = 'failed';
      this.routesSay(
        partDidNotLoad(error)
          ? ADDRESS_STRINGS.partNotLoaded(ADDRESS_STRINGS.notDone.routes)
          : area
            ? error?.message || String(error)
            : ROUTE_STRINGS.failed,
        true
      );
      this.steps?.refresh();
      return;
    }
    if (run !== this.routesRun) return;
    this.routes = options;
    this.routeChosen = Math.max(
      0,
      options.findIndex((o) => before !== null && o.via === before)
    );
    this.routesState = options.length ? 'found' : 'none';
    this.routeList?.set(options, this.routeChosen);
    this.routesSay(
      options.length
        ? ROUTE_STRINGS.found(
            options.length,
            ROUTE_STRINGS.route(options[this.routeChosen])
          )
        : ROUTE_STRINGS.none
    );
    this.showRoutes();
    this.refitShown();
    this.steps?.refresh();
  }

  /** No walks: the list empty, the map without routes. */
  clearRoutes() {
    this.routesRun += 1;
    this.routes = [];
    this.routeChosen = 0;
    this.routesFor = null;
    this.routesState = 'idle';
    this.routeList?.clear();
    this.review?.setRoutes([], -1);
  }

  /**
   * The walks on the review map: all of them in the routes step, the chosen
   * one alone after it, none before it.
   */
  showRoutes() {
    if (!this.review) return;
    const step = this.stepShown ?? -1;
    if (this.mapType !== 'route' || step < 1 || this.routes.length === 0) {
      this.review.setRoutes([], -1);
      return;
    }
    // The routes step opens on the routes, once for each set found.
    const fit = step === 1 && this.routesFitted !== this.routes;
    if (fit) this.routesFitted = this.routes;
    this.review.setRoutes(
      this.routes.map((o) => ({
        points: o.points,
        said: ROUTE_STRINGS.route(o),
        via: o.via,
        lengthM: o.lengthM,
      })),
      this.routeChosen,
      { all: step === 1, fit }
    );
  }

  /** A route chosen in the list or on the map: chosen on both. */
  chooseRoute(index, from) {
    if (!this.routes[index]) return;
    this.routeChosen = index;
    this.forgetFit();
    if (from === 'map') {
      this.routeList?.choose(index);
      announce(ROUTE_STRINGS.chosen(ROUTE_STRINGS.route(this.routes[index])), {
        source: SOURCE,
      });
    }
    this.showRoutes();
  }

  /** The walk the draft follows: the chosen one, found for these places. */
  chosenWalk(osm) {
    if (osm?.travel && osm.travel.mode !== 'walk') return null;
    if (this.routesState !== 'found' || this.routesFor !== this.routesKey()) {
      return null;
    }
    return this.routes[this.routeChosen] ?? null;
  }

  /** The dots the review map carries: a route's two ends, or one address. */
  reviewDots() {
    return this.mapType === 'route' ? ['start', 'destination'] : ['address'];
  }

  /**
   * Whether the review map stands in the 3D view's place: for a place or
   * route map, on the steps before Make the map, and on that step until a
   * draft is made; never over the open drawing editor, never in the Alt View.
   */
  reviewWanted() {
    if (this.destroyed || this.altOff || this.stepShown === null) return false;
    if (!document.getElementById('mapReviewSurface')) return false;
    if (this.mapType !== 'place' && this.mapType !== 'route') return false;
    const make = mapType(this.mapType).steps.indexOf('Make the map');
    if (this.stepShown > make) return false;
    if (this.stepShown === make && !this.plan?.meta?.waiting) return false;
    const editor = document.getElementById('drawingEditorSurface');
    return !(editor && !editor.hidden);
  }

  /** Show or hide the review map as the step, the editor or the view says. */
  async syncReview() {
    const surface = document.getElementById('mapReviewSurface');
    if (!surface) return;
    if (!this.reviewWanted()) {
      this.review?.hide();
      surface.hidden = true;
      surface.classList.add('hidden');
      surface
        .closest('.preview-canvas-section')
        ?.classList.remove('has-map-review');
      return;
    }
    let review;
    try {
      review = await this.ensureReview(surface);
    } catch (error) {
      if (this.reviewWanted()) this.reviewFailed(error);
      return;
    }
    this.reviewFailure = null;
    document
      .getElementById('mapReviewSurface')
      ?.querySelector('.map-review-failed')
      ?.remove();
    if (!review || !this.reviewWanted()) return;
    review.show();
    this.syncDots();
    this.syncCover();
  }

  /**
   * The map of the area could not be made: its place says why, in the look
   * of the map's own notes, on the surface as it stands now (the 3D view
   * rebuilds it as it starts). Said once: every change asks for the map
   * again, and a page keeps a code file that did not load for its life.
   */
  reviewFailed(error) {
    const surface = document.getElementById('mapReviewSurface');
    if (!surface) return;
    const sentence = failedSentence(error, ADDRESS_STRINGS.notDone.area);
    const said = this.reviewFailure === sentence;
    this.reviewFailure = sentence;
    let note = surface.querySelector('.map-review-failed');
    if (!note) {
      note = el('p', 'map-review-note map-review-failed');
      surface.appendChild(note);
    }
    note.textContent = sentence;
    surface.hidden = false;
    surface.classList.remove('hidden');
    surface.closest('.preview-canvas-section')?.classList.add('has-map-review');
    if (said) return;
    // The map is made as the page opens, when "Save this file for quick
    // access?" may take the focus and cut the sentence off: it waits until
    // no dialog stands in front, and goes unsaid if the map came back.
    waitForClearPage().then(() => {
      if (this.reviewFailure === sentence) {
        announceError(sentence, { source: SOURCE });
      }
    });
  }

  /**
   * The review map on its surface, made once (the module loads on first
   * use), and again when the surface was rebuilt or the map type changed
   * the dots it carries. The surface is looked up again once the module has
   * loaded: the 3D view rebuilds its container as it starts, and a map built
   * on the surface found before the wait would stand on a detached element.
   */
  ensureReview(surface) {
    const current = this.review;
    if (
      current &&
      this.reviewKind === this.reviewDots().join() &&
      surface.contains(current.el)
    ) {
      return Promise.resolve(current);
    }
    if (this.reviewMaking) return this.reviewMaking;
    this.reviewMaking = import('./review-map.js')
      .then(({ createReviewMap }) => {
        const host = document.getElementById('mapReviewSurface');
        if (this.destroyed || !host) return null;
        const kind = this.reviewDots().join();
        this.review?.destroy();
        this.review = createReviewMap({
          host,
          dots: this.reviewDots(),
          onDot: (which, place) => this.address?.placeFromMap(which, place),
          onRoute: (i) => this.chooseRoute(i, 'map'),
          onFrame: (spot) => this.moveFrame(spot),
          say: (text, failed) =>
            (failed ? announceError : announce)(text, { source: SOURCE }),
        });
        this.reviewKind = kind;
        this.lastDots = {};
        this.showRoutes();
        return this.review;
      })
      .finally(() => {
        this.reviewMaking = null;
      });
    return this.reviewMaking;
  }

  /**
   * The places picked as the review map's dots, named as the search named
   * them; a new pick from a search fits the map to the dots, a dot the
   * person moved on the map leaves the view where it is.
   */
  syncDots() {
    const review = this.review;
    if (!review || !this.address) return;
    const places =
      this.mapType === 'route'
        ? {
            start: this.address.getPlace(),
            destination: this.address.getDest(),
          }
        : { address: this.address.getPlace() };
    let picked = false;
    for (const [which, place] of Object.entries(places)) {
      if (this.lastDots[which] === place) continue;
      this.lastDots[which] = place;
      const words = place?.fromMap
        ? place.words
        : (place?.name || '').split(',')[0].trim();
      review.setDot(which, place, place ? words : null);
      if (place && !place.fromMap) picked = true;
    }
    if (picked && review.isShown()) review.fit();
  }

  /**
   * A dropped export read on the device: its elements and the box around
   * them. The reader module is a lazy chunk too.
   */
  async readOsmFile(file) {
    const { elementsFromText, boxOf } = await import('./osm-file.js');
    const text = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () =>
        reject(reader.error || new Error(`${file.name} could not be read.`));
      reader.readAsText(file);
    });
    const elements = elementsFromText(text, file.name);
    return { elements, box: boxOf(elements) };
  }

  /**
   * Make a draft map: the map data through the draft builder (a lazy chunk)
   * into this panel's plan, said in one sentence, then the editor opens on
   * it so the person chooses what stays. Nothing near the address is a
   * sentence and no change.
   */
  /**
   * Step 3's tier and groups, or the first tier's when the section is not
   * there to ask.
   */
  currentDetail(osm = this.osm) {
    const type = osm?.to ? 'route' : 'place';
    const asked = this.address?.getDetail?.();
    if (asked && asked.type === type) return asked;
    return {
      type,
      level: DETAIL_START,
      changed: false,
      switches: switchesFor(type, DETAIL_START),
    };
  }

  /**
   * A place map's draft with step 3's tier applied: the draft builder (a
   * lazy chunk) enters every feature, the tier decides which are on.
   * `found` is false when nothing is near the address to draw.
   */
  async placeDraft(osm, detail) {
    const { draftPlan, NEAR_M } = await import('./plan-from-osm.js');
    const { plan, counts } = draftPlan({
      symbolSizeMm: this.levelSettings().symbolSizeMm,
      elements: osm.elements,
      // Pulled data was pulled around the frame's middle; a file is its own
      // ground, drawn around the frame as it stands now.
      center: this.middleClearOfCuts(
        osm.source === 'file' && osm.place
          ? this.frameMiddle(osm.place) || osm.center
          : osm.center,
        osm.place,
        osm.scale?.ratio
      ),
      radiusM: osm.radiusM,
      scale: osm.scale,
      landmarks: osm.landmarks,
      size: this.draftSize(),
      // The typed words travel with the place: the destination is named
      // by them, so the map says the address the person asked for.
      place: osm.place ? { ...osm.place, query: osm.query || '' } : null,
      noPlace: !osm.place,
    });
    // A scale that draws sidewalks needs one near the address; one that
    // draws streets alone needs a street.
    const drawsSidewalks = osm.scale?.rules?.sidePaths !== false;
    const found = drawsSidewalks
      ? plan.features.some((f) => f.class === 'walkway' && f.on)
      : plan.features.some((f) => f.class === 'curb' && f.on);
    const applied = applyDetail(plan.features, {
      switches: detail.switches,
      scale: osm.scale,
      mmPerM: plan.meta?.geo?.mmPerM,
    });
    return {
      plan: { ...plan, features: applied.features },
      counts: { ...counts, on: applied.on },
      judged: applied,
      found,
      nothing: !drawsSidewalks
        ? ADDRESS_STRINGS.nothingDrawn
        : osm.place
          ? ADDRESS_STRINGS.nothingNear(NEAR_M)
          : ADDRESS_STRINGS.nothingInFile,
    };
  }

  /** A route map's draft with step 3's tier, or no plan when no walk joins. */
  async routeDraft(osm, detail) {
    const { draftRoutePlan } = await import('./plan-from-route.js');
    // A walk of a trip by bus and train ends, or starts, at its stop.
    const travel = osm.travel;
    const stop = travel?.stopName ? { name: travel.stopName } : null;
    const { plan, counts } = draftRoutePlan({
      symbolSizeMm: this.levelSettings().symbolSizeMm,
      elements: osm.elements,
      from: osm.place,
      to: osm.to,
      size: this.draftSize(),
      landmarks: osm.landmarks,
      avoidSteps: this.address?.avoidSteps() ?? false,
      fromStop: travel?.walk === 'from' ? stop : null,
      toStop: travel?.walk === 'to' ? stop : null,
      switches: detail.switches,
      walk: this.chosenWalk(osm),
      keepSize: this.sizeOn(),
      cuts: this.sizeOn() ? this.cutsFor(this.sizedSheet()) : null,
    });
    return {
      plan,
      counts,
      judged: plan ? judgeSymbols(plan.features, detail.switches) : null,
    };
  }

  /** The live line under step 3's choices, from the data kept. */
  async countDetail(detail = this.currentDetail()) {
    const osm = this.osm;
    // Data of other ground (another scale, side or plate) would count that
    // ground: no line until the next draft pulls this one.
    if (
      !osm ||
      !this.address?.setDetailCount ||
      this.address.dataFits?.() === false
    ) {
      this.address?.setDetailCount?.('');
      return null;
    }
    const built = osm.to
      ? await this.routeDraft(osm, detail)
      : await this.placeDraft(osm, detail);
    if (!built.judged || built.found === false) {
      this.address.setDetailCount('');
      return built;
    }
    const { on, symbols, warning, refusal } = built.judged;
    if (!refusal) {
      this.address.setDetailCount(
        warning
          ? ADDRESS_STRINGS.detailCountWarned(on, warning)
          : ADDRESS_STRINGS.detailCount(on, symbols)
      );
    }
    return built;
  }

  /**
   * The count could not be made: its line says why, said while its own step
   * is on show; at Make the map that step's own sentence is said.
   */
  countFailed(err) {
    const sentence = failedSentence(err, ADDRESS_STRINGS.notDone.count);
    this.address?.setDetailCount?.(sentence);
    const countStep = this.mapType
      ? mapType(this.mapType).steps.indexOf('What to show')
      : -1;
    if (this.stepShown === countStep) {
      announceError(sentence, { source: SOURCE });
    }
  }

  /**
   * Step 3's tier or a group changed: the live line follows and is said
   * once; a choice past the symbol limit is refused, said, and put back.
   */
  async detailChanged(detail) {
    if (!this.osm) {
      this.lastDetail = detail;
      return;
    }
    const built = await this.countDetail(detail);
    if (built?.judged?.refusal) {
      this.sayAddress(built.judged.refusal, true);
      this.address?.setDetail?.(this.lastDetail || this.currentDetail());
      return;
    }
    this.lastDetail = detail;
    const line = this.address?.refs?.detailCount?.textContent;
    if (line) this.sayAddress(line);
  }

  /** The inputs a draft is made from: the same inputs make the same draft. */
  draftKeyOf(osm) {
    const detail = this.currentDetail(osm);
    return JSON.stringify({
      data: osm.key ?? null,
      source: osm.source ?? null,
      bytes: osm.bytes ?? null,
      elements: osm.elements?.length ?? 0,
      place: placeKeyOf(osm),
      landmarks: osm.landmarks ?? null,
      travel: osm.travel
        ? { walk: osm.travel.walk ?? null, stop: osm.travel.stopName ?? null }
        : null,
      level: detail.level ?? null,
      switches: detail.switches ?? null,
      size: this.draftSize(),
      bed: this.sizeOn() ? this.bed() : null,
      symbolMm: this.levelSettings().symbolSizeMm,
      avoidSteps: this.address?.avoidSteps?.() ?? false,
    });
  }

  /**
   * The person's changes in the editor laid on a draft made again from the
   * same place, by feature id; a moved mark keeps its place only on the
   * same ground. A new place starts fresh. The count of what is on follows.
   */
  async keptEdits(plan, counts, osm) {
    const place = placeKeyOf(osm);
    if (place !== this.editsPlace) {
      this.edits = new Map();
      this.editsPlace = place;
    }
    if (!this.edits.size) return { plan, counts };
    const { withEdits } = await import('./plan-drawing.js');
    const kept = withEdits(plan, this.edits, {
      withPlaces: groundKeyOf(plan) === this.editsGround,
    });
    const on = kept.features.filter((f) => f.on !== false).length;
    return { plan: kept, counts: { ...counts, on } };
  }

  async makeDraft() {
    const osm = this.osm;
    if (!osm) return;
    // Nothing in steps 1 to 3 changed since the draft on show: that draft
    // opens again as the person left it.
    const key = this.draftKeyOf(osm);
    if (this.source === 'draft' && this.draftKey === key) {
      await this.openDraft();
      return;
    }
    if (osm.to) {
      await this.makeRouteDraft(osm, key);
      return;
    }
    if (!this.typedSize && !this.fittedSize) await this.fitSize(osm);
    const made = await this.placeDraft(osm, this.currentDetail(osm));
    const { judged, found, nothing } = made;
    if (!found) {
      this.sayAddress(nothing, true);
      return;
    }
    if (judged.refusal) {
      this.sayAddress(judged.refusal, true);
      return;
    }
    let { plan, counts } = await this.keptEdits(made.plan, made.counts, osm);
    this.plan = plan;
    this.source = 'draft';
    this.draftKey = key;
    this.planWarnings = [];
    this.plate = 'whole';
    this.leaveWaiting();
    this.schedule(0);
    this.steps?.refresh();
    await this.measureNow();
    let laid = this.clearedPlan(this.labeled());
    ({ plan, counts, laid } = await this.redraftForBands(
      osm,
      () => this.placeDraft(osm, this.currentDetail(osm)),
      { plan, counts, laid }
    ));
    const warnings = this.warningsOf(laid);
    this.draft = { counts, warnings: warnings.length };
    this.sayAddress(
      (warnings.length
        ? ADDRESS_STRINGS.draftReady(counts.on, counts.total, warnings.length)
        : ADDRESS_STRINGS.draftReadyClean(counts.on, counts.total)) +
        (judged.warning ? ` ${judged.warning}` : '') +
        (counts.leftOut ? ADDRESS_STRINGS.leftOut(counts.leftOut) : '') +
        this.bigNote(osm) +
        this.keyNote() +
        this.waitingConeNote(osm)
    );
    await this.steepIfWanted();
    await this.openDraft();
  }

  /** The size becomes the one the draft on show prints, its bands and all. */
  sizeOfDraft() {
    this.fittedSize = this.sheetAround(this.plan.size);
    this.showSize();
  }

  /**
   * A sheet of a typed size stays that size: when the numbers moved to the
   * band or the north arrow's column took room after the draft, the face is
   * drafted again on what the size now leaves, at most twice (the bands
   * settle as the map changes little). Without a size typed, the size
   * becomes the one the draft prints. The bands move the cuts between plates
   * too, so a cone they now cross is drafted clear of them again.
   */
  async redraftForBands(osm, remake, { plan, counts, laid }) {
    let out = { plan, counts, laid };
    // No size typed: the size is the one the draft prints, its bands and
    // all, as the fields say (the face is not drawn again).
    const ownSize = this.sizeOn() && !this.typedSize;
    if (ownSize) {
      this.sizeOfDraft();
      this.draftKey = this.draftKeyOf(osm);
    }
    if (ownSize && !this.coneAcrossCut(laid)) {
      this.schedule(0);
      return out;
    }
    for (let pass = 0; pass < 2; pass += 1) {
      if (!this.sizeOn()) break;
      if (this.drawnForSize() && !this.coneAcrossCut(out.laid)) break;
      const again = await remake();
      if (!again?.plan) break;
      const kept = await this.keptEdits(again.plan, again.counts, osm);
      this.plan = kept.plan;
      out = {
        plan: kept.plan,
        counts: kept.counts,
        laid: this.clearedPlan(this.labeled()),
      };
    }
    if (ownSize) this.draftKey = this.draftKeyOf(osm);
    this.schedule(0);
    return out;
  }

  /**
   * Make a route map: the walk between the two places (a lazy chunk) as
   * this panel's plan, said in one sentence with its length, crossings and
   * steps, then the editor opens on it. No walk is a sentence and no change.
   */
  async makeRouteDraft(osm, key = this.draftKeyOf(osm)) {
    // The size the draft fits, when the size step has not worked it out.
    if (!this.typedSize && !this.fittedSize) await this.fitSize(osm);
    const short = (p) => (p?.name || '').split(',')[0].trim();
    const from = short(osm.place);
    const to = short(osm.to);
    const travel = osm.travel;
    const made = await this.routeDraft(osm, this.currentDetail(osm));
    const { judged } = made;
    if (!made.plan) {
      this.sayAddress(ADDRESS_STRINGS.noWalk(from, to), true);
      return;
    }
    if (judged.refusal) {
      this.sayAddress(judged.refusal, true);
      return;
    }
    let { plan, counts } = await this.keptEdits(made.plan, made.counts, osm);
    this.plan = plan;
    this.source = 'draft';
    this.draftKey = key;
    this.planWarnings = [];
    this.plate = 'whole';
    this.leaveWaiting();
    this.schedule(0);
    this.steps?.refresh();
    await this.measureNow();
    let laid = this.clearedPlan(this.labeled());
    ({ plan, counts, laid } = await this.redraftForBands(
      osm,
      () => this.routeDraft(osm, this.currentDetail(osm)),
      { plan, counts, laid }
    ));
    const warnings = this.warningsOf(laid);
    this.draft = { counts, warnings: warnings.length };
    // The size the fields show: the whole sheet, its title and margin in.
    const sheet = this.sheetNow();
    this.sayAddress(
      ADDRESS_STRINGS.routeReady(
        Math.round(counts.lengthM),
        from,
        to,
        counts.crossings,
        counts.steps,
        Math.round(sheet.w),
        Math.round(sheet.h)
      ) +
        (judged.warning ? ` ${judged.warning}` : '') +
        (travel?.words ? ADDRESS_STRINGS.journeyNote(travel.words) : '') +
        this.bigNote(osm) +
        this.keyNote()
    );
    await this.steepIfWanted();
    await this.openDraft();
  }

  /**
   * The draft in the editor's map purpose: one shape per feature at its
   * index, the on ones with their class and the off ones as Off; Apply
   * lays the rows back over the plan by index and the plates follow.
   * Focus goes back to `opener`, the button that opened it, as it closes.
   */
  async openDraft(opener = this.address?.refs?.make) {
    const editor = await this.getEditor();
    if (!editor || typeof editor.open !== 'function') {
      this.sayAddress('The drawing editor is not on this page.', true);
      return;
    }
    const { drawingFromPlan, applyRowsToPlan, editsBetween, rowOrder } =
      await import('./plan-drawing.js');
    const { joinRoute } = await import('./route.js');
    const { analyzeSvg } = await import('../svg-preparer.js');
    // The rows in the editor's order; Apply lays them back on this plan.
    const opened = this.plan;
    const { source } = this;
    const order = rowOrder(opened.features);
    const rows = order.map((i) => opened.features[i]);
    const svg = drawingFromPlan(this.numbered(opened), this.levelSettings(), {
      order,
    });
    const initialClasses = Object.fromEntries(
      rows.map((f, i) => [i, f.on ? f.class : 'ignore'])
    );
    const place =
      this.plan.meta?.title ||
      this.osm?.place?.name ||
      this.osm?.fileName ||
      'the address';
    const route = this.plan.meta?.route;
    editor.open(svg, analyzeSvg(svg), {
      purpose: 'map',
      draft: true,
      sourceName: route
        ? ADDRESS_STRINGS.routeName(route.from, route.to)
        : ADDRESS_STRINGS.draftName(place),
      initialClasses,
      // A drawing map's own classes, named as it named them.
      ownClasses: ownClassesOf(opened),
      levelTops: this.levelTops(),
      features: rows,
      mmPerM: opened.meta?.geo?.mmPerM ?? null,
      // The thin-shape check measures the map at its own width.
      designWidthMm: opened.size.w,
      designWidthKnown: true,
      // The trimmed sheet's frame over the plan, as step 5 has it now.
      trim: this.view?.trimmed
        ? {
            x: this.view.offset[0],
            y: this.view.offset[1],
            w: this.view.face.w,
            h: this.view.face.h,
          }
        : null,
      onApply: (result) => {
        const applied = applyRowsToPlan(opened, result?.regions || [], order);
        // What the person changed is kept by id, for a draft made again.
        for (const [id, edit] of editsBetween(opened, applied)) {
          this.edits.set(id, edit);
        }
        this.editsGround = groundKeyOf(applied);
        const inHand =
          source === 'draft' &&
          this.osm &&
          this.draftKey === this.draftKeyOf(this.osm);
        // The route's segments that meet become one Route line.
        this.plan = { ...applied, features: joinRoute(applied.features) };
        // Fewer or more numbers can change the margin. The size follows, not
        // the ground, so this draft opens again as it was left.
        if (inHand && this.sizeOn() && !this.typedSize) {
          this.clearedPlan(this.labeled());
          this.sizeOfDraft();
          this.draftKey = this.draftKeyOf(this.osm);
        }
        // Undo may have taken this map off while the editor was open on it.
        this.source = source;
        this.leaveWaiting();
        this.plate = 'whole';
        this.schedule(0);
        backTo(opener);
      },
      onKeepOriginal: () => backTo(opener),
      onClose: () => backTo(opener),
    });
  }

  /** The map data lacks the number typed: the cone waits off, said so. */
  waitingConeNote(osm) {
    const n = osm?.place?.missingNumber;
    const cone = this.plan.features.find((f) => f.id === 'destination');
    return n && cone?.on === false
      ? ` ${ADDRESS_STRINGS.destinationWaits(n)}`
      : '';
  }

  /** Over 2 MB of data: the size warning, said with the draft. */
  bigNote(osm) {
    return osm?.bytes > BIG_BYTES
      ? ' ' + ADDRESS_STRINGS.big((osm.bytes / (1024 * 1024)).toFixed(1))
      : '';
  }

  /**
   * The steep switch ticked before the draft: mark them now. The draft's
   * sentence (its features, warnings and key) stays in the box, the steep
   * result after it; only the steep result is said, the draft's was already.
   */
  async steepIfWanted() {
    const wish = this.address?.steepWanted();
    const after = this.address?.refs?.status?.textContent?.trim() || '';
    if (wish?.on) await this.markSteep(true, wish.gradePct, { after });
  }

  /**
   * Mark steep sidewalks: on, each sidewalk's incline is taken from the
   * map data where it gives a number, the terrain tiles under the draft
   * are read (lazy chunks) for the rest, and the runs steeper than the
   * grade become Steep sidewalk features; off, those features leave. The
   * tiles are the map's third host; a failure says so and the switch rests.
   */
  async markSteep(on, gradePct, { after = '' } = {}) {
    const shown = (text) => (after ? `${after} ${text}` : text);
    const base = {
      ...this.plan,
      features: this.plan.features.filter((f) => f.class !== 'steep'),
    };
    const sw = this.address?.refs?.steep;
    if (!on) {
      if (base.features.length !== this.plan.features.length) {
        this.plan = base;
        this.schedule(0);
      }
      return;
    }
    const geo = base.meta?.geo;
    // Before a draft the switch is a wish, kept for the draft to come.
    if (!geo?.center || !this.draft) return;
    const walkways = base.features.filter(
      (f) => f.kind === 'line' && f.on && f.class === 'walkway'
    ).length;
    // Nothing to measure: no tile is read, and "none is steeper" would read
    // as a finding about ground that was never measured.
    if (!walkways) {
      if (base.features.length !== this.plan.features.length) {
        this.plan = base;
        this.schedule(0);
      }
      const nothing = ADDRESS_STRINGS.steepNothing;
      this.sayAddress(nothing, false, { shown: shown(nothing) });
      return;
    }
    const reading = ADDRESS_STRINGS.reading(walkways);
    this.sayAddress(reading, false, { shown: shown(reading) });
    try {
      const { markSteep, inclinesOf, needsTerrain } =
        await import('./steep.js');
      const inclines = inclinesOf(this.osm?.elements);
      let elevationAt = this.elevationAt;
      if (!elevationAt && needsTerrain(base, inclines)) {
        const { tilesCovering, loadTiles, elevationSampler } =
          await import('./terrain.js');
        const radiusM = this.osm?.radiusM ?? 250;
        const tiles = await loadTiles(tilesCovering(geo.center, radiusM), {
          fetch: this.fetchTiles || undefined,
        });
        elevationAt = elevationSampler(tiles);
      }
      const { plan, steepCount } = markSteep(base, {
        elevationAt,
        gradePct,
        inclines,
      });
      this.plan = plan;
      this.schedule(0);
      const result = steepCount
        ? ADDRESS_STRINGS.steepMarked(steepCount, gradePct)
        : ADDRESS_STRINGS.steepNone(gradePct);
      this.sayAddress(result, false, { shown: shown(result) });
    } catch (error) {
      if (sw) sw.checked = false;
      const failure =
        error?.code === 'no-answer'
          ? ADDRESS_STRINGS.tilesNoAnswer
          : failedSentence(error, ADDRESS_STRINGS.notDone.steep);
      this.sayAddress(failure, true, { shown: shown(failure) });
    }
  }

  /**
   * A sentence in the address section's status box, said once; a failure
   * marks the box until the next sentence.
   */
  sayAddress(text, failed = false, { quiet = false, shown = text } = {}) {
    const line = this.address?.refs?.status;
    if (line) {
      line.textContent = shown;
      line.classList.toggle('is-failed', failed);
    }
    if (!quiet) (failed ? announceError : announce)(text, { source: SOURCE });
  }

  /** Show a sentence under the buttons and say it once through the announcer. */
  say(text, failed = false) {
    if (this.refs.renderStatus) this.refs.renderStatus.textContent = text;
    (failed ? announceError : announce)(text, { source: SOURCE });
  }

  /**
   * Render each plate in turn and offer the archive. One render at a time,
   * in plate order; Cancel stops after the plate under way; a failed plate
   * stops the loop with its message, and the plates finished so far are
   * still offered.
   */
  async renderEveryPlate() {
    if (this.running || !this.layout) return;
    const state = stateManager.getState();
    const format = state.outputFormat === '3mf' ? '3mf' : 'stl';
    const stem = projectStem(state.uploadedFile?.name || 'tactile_map');
    const parameters = state.parameters || {};
    const { labeled, built, sheet } = this.clearedPlan(this.labeled());
    const parts = this.sheetParts(sheet, built, labeled.marks);
    const mapParameters = this.mapKindParameters(parameters);
    const sets = [
      ...titlePlateSets({
        titlePlates: this.layout.titlePlates,
        rows: parts.rows,
        sheetH: sheet.h,
        config: this.config,
        parameters: mapParameters,
      }),
      ...plateParameterSets({
        rings: parts.rings,
        cones: parts.cones,
        marks: parts.marks,
        rows: parts.rows,
        sheetH: sheet.h,
        titleInside: sheet.placement === 'inside',
        layout: this.layout,
        idStyle: this.idStyle,
        northCue: this.northCue(),
        config: this.config,
        parameters: mapParameters,
      }),
      ...this.keyParameterSets(parameters),
    ];
    const n = sets.length;
    const { renderAll, cancel } = this.refs;

    this.running = true;
    this.cancelRequested = false;
    renderAll.hidden = true;
    cancel.hidden = false;
    cancel.focus();

    const rendered = [];
    let stop = null;
    try {
      for (const set of sets) {
        let bytes;
        try {
          bytes = await this.render(set.parameters, {
            format,
            timeoutMs: PLATE_TIMEOUT_MS,
          });
        } catch (err) {
          stop = { error: err?.message || String(err) };
          break;
        }
        rendered.push({ id: set.id, bytes });
        const last = rendered.length === n || this.cancelRequested;
        this.say(
          `Plate ${rendered.length} of ${n} rendered.${last ? ` ${PACKING}` : ''}`
        );
        if (this.cancelRequested) {
          stop = {};
          break;
        }
      }
      if (rendered.length > 0) {
        if (stop?.error) this.say(PACKING);
        // Packing holds the page still: the sentence is drawn first.
        await new Promise((resolve) => setTimeout(resolve, 20));
      }

      // The key's pieces laid on beds: one file a bed, each piece at its place.
      const keyBeds = this.keyBeds();
      let meshes = rendered;
      if (keyBeds.length && rendered.some((r) => isKeyId(r.id))) {
        try {
          meshes = await this.keyBedFiles(rendered, keyBeds, format);
        } catch (err) {
          stop = { error: err?.message || String(err) };
          meshes = rendered.filter((r) => !isKeyId(r.id));
        }
      }

      let sentence;
      if (rendered.length === 0) {
        sentence =
          'Stopped before the first plate finished; nothing to download.';
      } else {
        const fileName = `${stem}_plates.zip`;
        const bytes = await this.buildArchive({
          stem,
          extension: OUTPUT_FORMATS[format]?.extension || '.stl',
          rendered: meshes,
          sets,
          rings: parts.rings,
          sheet,
          parameters,
          marks: parts.marks,
          keyBeds,
        });
        this.download(bytes, fileName, 'zip');
        const mapPlates = n - this.keyPages.length;
        const b = keyBeds.length;
        if (stop) {
          sentence = `Stopped after plate ${rendered.length}. ${handedOver('The zip holds the plates finished so far')}`;
        } else if (b) {
          sentence = handedOver(
            `${mapPlates === 1 ? 'The map plate' : `The ${mapPlates} map plates`} and the key on ${b === 1 ? 'one bed' : `${b} beds`} are in ${fileName}`,
            { hint: true }
          );
        } else if (n === 1) {
          sentence = handedOver(`The plate is in ${fileName}`, { hint: true });
        } else {
          sentence = handedOver(`All ${n} plates are in ${fileName}`, {
            hint: true,
          });
        }
      }
      if (stop?.error) sentence += ` ${stop.error}`;
      this.say(sentence, Boolean(stop?.error));
    } finally {
      this.running = false;
      renderAll.hidden = false;
      if (document.activeElement === cancel) renderAll.focus();
      cancel.hidden = true;
    }
  }

  /**
   * What the map is, for the README: its type, what it was made from, and
   * the published symbol set it draws with, if any.
   */
  mapAbout() {
    const credit = BUILT_IN_SETS.find((s) => s.key === activeSetKey())?.credit;
    const about = this.mapKind();
    return credit ? { ...about, symbolsCredit: credit } : about;
  }

  /** The map's type and what it was made from. */
  mapKind() {
    const short = (p) => (p?.name || '').split(',')[0].trim();
    const osm = this.osm;
    if (this.source === 'draft' && osm?.to) {
      return {
        type: 'route',
        from: short(osm.place),
        to: short(osm.to),
        lengthM: Math.round(this.draft?.counts?.lengthM ?? 0),
        journey: osm.travel?.words,
      };
    }
    if (this.source === 'draft' && osm) {
      return {
        type: 'place',
        place: short(osm.place),
        ratio: osm.scale?.ratio,
      };
    }
    return { type: 'drawing' };
  }

  /** The map's name for the README and the PDF: the title, else the plan's, else the file's. */
  mapName(parameters, stem) {
    return (
      String(parameters.title_text || '').trim() ||
      this.plan.meta?.title ||
      stem
    );
  }

  async buildArchive({
    stem,
    extension,
    rendered,
    sets,
    rings,
    sheet,
    parameters,
    marks = [],
    keyBeds = [],
  }) {
    const bed = this.bed();
    const bedName =
      this.bedKey === 'custom' ? `custom ${bed.w} x ${bed.d} mm` : bed.name;
    const pdf = this.buildPdf({ stem, parameters });
    // The plan as it prints: the margin's numbers on tape among the labels.
    const cleared = this.clearedPlan(this.labeled()).labeled;
    const readme = readmeText({
      mapName: this.mapName(parameters, stem),
      bedName,
      layout: this.layout,
      size: { w: sheet.w, h: sheet.h },
      heights: levelHeights(parameters),
      tapeWidthMm: this.tapeWidth(),
      about: this.mapAbout(),
      keyPlates: this.keyPages.map((p) => ({ id: p.id, name: p.name })),
      keyBeds,
      keyText:
        this.keyPages.length || this.noLabels() ? keyText(cleared.key) : '',
      keyTape: this.keyPages.map((p) => ({ id: p.id, texts: p.tape })),
      pdfName: PDF_NAME,
      unspelled: pdf.unspelled,
      tape: this.usesTape() ? this.tapeSummary(cleared) : null,
      labels:
        !this.noLabels() ||
        cleared.plan.features.some(
          (f) => f.kind === 'channel' && f.on !== false
        ),
      // Said as the sheet was cut: a map at a typed size is never trimmed.
      trimMm: this.view?.trimmed ? sheet.marginMm : 0,
      numbersInMargin: Object.values(sheet.band).some(
        (side) => side > sheet.marginMm
      ),
      channelsThrough: this.channelCut === 'through',
      blankTitles: this.blankTitleIds(this.layout, sheet),
    });
    const grid = plateGridSvg({
      rings,
      layout: this.layout,
      size: { w: sheet.w, h: sheet.h },
      bedName,
      marks,
    });
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    for (const entry of archiveEntries({
      stem,
      extension,
      rendered,
      sets,
      plan: this.numbered(this.plan),
      readme,
      grid,
      pdf: pdf.bytes,
    })) {
      zip.file(entry.name, entry.data);
    }
    // Compressed: a binary STL shrinks to about a quarter, and a map with a
    // key in braille runs to tens of megabytes stored as it is.
    return zip.generateAsync({
      type: 'uint8array',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
  }

  /**
   * The PDF for the transcriber: the whole map with its plates, each plate
   * at full size with its channels and their texts, the labels, the key.
   * Built from the same data as the paper, on the paper size chosen.
   */
  buildPdf({ stem, parameters }) {
    const { labeled, built, sheet } = this.clearedPlan(this.labeled());
    const parts = this.sheetParts(sheet, built, labeled.marks);
    const inside = sheet.placement === 'inside';
    const faceAt = this.faceShift(sheet);
    const whole = this.paperDataFor({
      rings: parts.rings,
      size: { w: sheet.w, h: sheet.h },
      labeled,
      keyPage: null,
      plate: null,
      title: inside,
      words: rowsText(parts.rows),
      faceAt,
      marks: parts.marks,
    });
    const blank = new Set(this.blankTitleIds(this.layout, sheet));
    const titles = (this.layout?.titlePlates || []).map((plate) => ({
      id: titleLabel(plate.id),
      blank: blank.has(plate.id),
      ...this.paperDataFor({
        rings: EMPTY_RINGS(),
        size: { w: plate.w, h: plate.h },
        labeled,
        keyPage: null,
        plate,
        title: false,
        words: rowsText(plateRows(parts.rows, plate, sheet.h)),
        faceAt,
        sheetMarks: parts.marks,
      }),
    }));
    const plates = (this.layout?.plates || []).map((plate) => {
      const out = plateLevelsSvg(parts.rings, plate, { id: this.idStyle });
      const roles = plateRoles(plate, this.layout, this.northCue());
      return {
        id: plate.id,
        ...this.paperDataFor({
          rings: out.rings,
          size: out.size,
          labeled,
          keyPage: null,
          plate,
          title: inside && roles.title,
          words: rowsText(plateRows(parts.rows, plate, sheet.h)),
          faceAt,
          marks: plateMarks(parts.marks, plate),
          sheetMarks: parts.marks,
        }),
      };
    });
    const keys = this.keyPages.map((page) => ({
      id: keyLabel(page.id),
      ...this.paperDataFor({
        rings: null,
        size: page.size,
        labeled,
        keyPage: page,
        plate: null,
        title: false,
      }),
    }));
    const lengths = new Map(
      (labeled.plan.features || [])
        .filter((f) => f.kind === 'channel')
        .map((f) => [f.id, f.length])
    );
    const labels = (labeled.labels || []).map((l) => ({
      ...l,
      lengthMm: lengths.get(`label-${l.featureId}`) ?? 0,
    }));
    return mapPdf({
      mapName: this.mapName(parameters, stem),
      lead: aboutLines(this.mapAbout()).lead || '',
      paper: this.paperSize,
      whole,
      plates: [...titles, ...plates, ...keys],
      layout: this.layout,
      // The labels page draws each label's braille as dots; here it would be
      // a row of question marks, the fonts having no braille to spell it with.
      keyLines: keyText({ ...labeled.key, labels: [] })
        .trimEnd()
        .split('\n'),
      labels,
      tapeWidthMm: this.noLabels() ? 0 : this.tapeWidth(),
      tapeLine: this.noLabels() ? '' : tapeSentence(this.tapeSummary(labeled)),
      colors: this.paperColors(),
    });
  }

  /** Download the PDF alone, as the button asks. */
  downloadPdf() {
    const state = stateManager.getState();
    const parameters = state.parameters || {};
    const stem = projectStem(state.uploadedFile?.name || 'tactile_map');
    const { bytes } = this.buildPdf({ stem, parameters });
    const fileName = `${stem}_print.pdf`;
    this.download(bytes, fileName, 'pdf');
    this.say(handedOver(`${fileName} is ready`, { hint: true }));
  }

  schedule(delay = DEBOUNCE_MS) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.update(), delay);
  }

  /**
   * Step 5's warnings, in the order its list shows them, from one layout
   * (clearedPlan's). A draft's sentence counts this same list once the
   * labels are measured, so it says the number a person finds in step 5.
   */
  warningsOf({ labeled, built, moved }) {
    const list = [
      ...this.planWarnings,
      ...labeled.warnings,
      ...(labeled.key?.notes || []).map((text) => ({
        code: 'shared-shape',
        featureId: null,
        text,
      })),
      ...built.warnings,
      ...this.channelWarnings(),
    ];
    const movedNote = keptClearNote(moved);
    if (movedNote) {
      list.push({ code: 'kept-clear', featureId: null, text: movedNote });
    }
    return list;
  }

  rebuildPlates() {
    const fieldset = this.refs.plates;
    const focused = document.activeElement;
    const hadFocus =
      focused && fieldset.contains(focused) ? focused.value : null;
    const ids = [
      'whole',
      ...(this.layout ? this.layout.titlePlates.map((p) => p.id) : []),
      ...(this.layout ? this.layout.plates.map((p) => p.id) : []),
      ...this.keyPages.map((p) => p.id),
    ];
    if (!ids.includes(this.plate)) this.plate = 'whole';
    const blank = new Set(this.blankTitleIds());
    const labelFor = (id) =>
      id === 'whole'
        ? 'Whole map'
        : isKeyId(id)
          ? keyLabel(id)
          : isTitleId(id)
            ? `${titleLabel(id)}${blank.has(id) ? ' (blank)' : ''}`
            : `Plate ${id}`;
    // The same plates keep their radios: one built again takes focus again,
    // and a screen reader says the plate a second time. Their words follow.
    const shown = [...fieldset.querySelectorAll('input[type="radio"]')];
    if (
      shown.length === ids.length &&
      shown.every((radio, i) => radio.value === ids[i])
    ) {
      for (const radio of shown) {
        radio.checked = radio.value === this.plate;
        const label = fieldset.querySelector(`label[for="${radio.id}"]`);
        const words = labelFor(radio.value);
        if (label && label.textContent !== words) label.textContent = words;
      }
      return;
    }
    for (const row of [
      ...fieldset.querySelectorAll('.braille-panel-toggle-row'),
    ])
      row.remove();
    for (const id of ids) {
      const row = el('div', 'braille-panel-toggle-row');
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'tactileMapPlate';
      input.id = `tactileMapPlate-${id}`;
      input.value = id;
      input.checked = id === this.plate;
      input.addEventListener('change', () => {
        if (!input.checked) return;
        this.plate = id;
        announce(
          id === 'whole'
            ? 'Showing the whole map.'
            : isKeyId(id)
              ? `Showing the ${keyLabel(id).toLowerCase()} piece.`
              : isTitleId(id)
                ? `Showing the ${titleLabel(id).toLowerCase()} plate.`
                : `Showing plate ${id}.`,
          {
            source: SOURCE,
          }
        );
        this.schedule(0);
      });
      const label = el('label', '', labelFor(id));
      label.htmlFor = input.id;
      row.appendChild(input);
      row.appendChild(label);
      fieldset.appendChild(row);
      if (hadFocus === id) input.focus();
    }
    if (hadFocus && !ids.includes(hadFocus)) {
      fieldset.querySelector(`input[value="${this.plate}"]`)?.focus();
    }
  }

  /**
   * The plan as it prints: a draft's named places get channels for their
   * braille labels (map-labels.js), with the key that goes with them; a
   * map from your own drawing keeps the channels you drew.
   */
  labeled() {
    if (this.source !== 'draft' && !this.noLabels()) {
      return {
        plan: numberNamed(this.plan),
        key: keyFor(this.plan, this.levelSettings()),
        warnings: [],
        marks: [],
        pending: [],
      };
    }
    return labelPlan(this.plan, this.levelSettings());
  }

  /**
   * The levels builder's settings: the tape the labels take and the symbol
   * set in use (its shapes, its size, its line styles).
   */
  levelSettings() {
    return {
      tapeWidthMm: this.tapeWidth(),
      tape: this.tape.view(this.tapeGrade),
      channelsThrough: this.channelCut === 'through',
      labels: this.config.numberWedgesParam ? this.labelStyle : null,
      wedge: this.wedgeDials(),
      wedgesOverLines:
        this.labelStyle === 'wedge' && this.wedgePlace === 'over-lines',
      ...settingsForSet(activeSetKey()),
    };
  }

  /** The tile's print style: All printed has no board under the plate. */
  printStyle() {
    return String(stateManager.getState()?.parameters?.print_style || '');
  }

  /**
   * The warning step 5 lists when the channels are cut through on a plate
   * printed whole: nothing would lie under the tape.
   */
  channelWarnings() {
    const bare =
      this.usesTape() &&
      this.channelCut === 'through' &&
      this.printStyle() === 'All printed';
    return bare
      ? [
          {
            code: 'channels-through-all-printed',
            featureId: null,
            text: THROUGH_ALL_PRINTED_WARNING,
          },
        ]
      : [];
  }

  /** Every text the labels and the key put on tape. */
  tapeTexts(labeled) {
    // Every numbered thing's name, placed or not: whether a name fits turns
    // on its measured cells, so one pass settles the labels and the note
    // never speaks a figure it then takes back.
    const texts = (labeled.plan?.features || [])
      .filter((f) => f.number)
      .map((f) => f.name);
    if (this.config.plateKindParam) {
      for (const row of keyRows(labeled.key, this.keyTitle())) {
        texts.push(row.say);
      }
    }
    return texts;
  }

  /**
   * Translate what the layouts will ask for, both grades, once: the
   * layouts run again when the braille lands. The note says the pass is
   * under way; an engine that fails leaves the estimate and is not asked
   * again until the grade changes.
   */
  measureTape(labeled) {
    if (this.measuring || this.tapeStopped || this.noLabels()) return;
    const texts = this.tapeTexts(labeled);
    const grades = TAPE_GRADES.filter(
      (g) => this.tape.missing(texts, g.key).length > 0
    );
    if (!grades.length) return;
    if (this.refs.tapeNote) this.refs.tapeNote.textContent = MEASURING_TAPE;
    this.measuring = (async () => {
      for (const g of grades) await this.tape.measure(texts, g.key);
    })().finally(() => {
      this.measuring = null;
      if (this.tape.failed) this.tapeStopped = true;
      if (this.el) this.schedule(0);
    });
  }

  /**
   * The same pass, awaited: a draft's ready sentence counts the key with
   * the labels measured, not estimated and then corrected a moment later.
   */
  async measureNow() {
    if (this.measuring) await this.measuring;
    if (this.tapeStopped || this.noLabels()) return;
    const texts = this.tapeTexts(this.labeled());
    for (const g of TAPE_GRADES) {
      if (this.tape.missing(texts, g.key).length) {
        await this.tape.measure(texts, g.key);
      }
    }
    if (this.tape.failed) this.tapeStopped = true;
  }

  /**
   * The labels' tape for the grade in use: the labels, their cells and
   * length, whether the translator measured them, and what a switch to the
   * other grade would give, once every name is measured in it. That takes
   * laying the labels out in that grade: which names keep within a channel
   * changes with the grade, so these labels' length would be a figure the
   * switch then contradicts.
   */
  tapeSummary(labeled) {
    const grade = this.tapeGrade;
    const other = TAPE_GRADES.find((g) => g.key !== grade).key;
    // Every strip to write: the map's labels (with the switch, the places'
    // numbers) and the key's, laid out in a grade.
    const strips = (g) => {
      const view = this.tape.view(g);
      // With the switch the map's labels are the places' numbers, the same
      // in either grade, margin and all; without it, names laid out anew.
      const map = (
        g === grade || this.config.numberWedgesParam
          ? labeled.labels || []
          : labelPlan(this.plan, { ...this.levelSettings(), tape: view })
              .labels || []
      ).map((l) => ({ cells: l.cells, measured: l.measured }));
      const pieces =
        this.config.plateKindParam && this.layout
          ? g === grade
            ? this.keyPages
            : this.buildKeyPages(this.layout, view)
          : [];
      const key = pieces
        .flatMap((p) => p.tape)
        .map((text) =>
          /^#\d+$/.test(text)
            ? { cells: text.length, measured: true }
            : view.of(text)
        );
      return [...map, ...key];
    };
    const here = strips(grade);
    const measuredThere =
      here.length > 0 &&
      this.tape.missing(this.tapeTexts(labeled), other).length === 0;
    const there = measuredThere ? strips(other) : null;
    const sum = (list) => list.reduce((n, l) => n + l.cells, 0);
    const length = (list) =>
      list.reduce((n, l) => n + channelLengthMm(l.cells), 0);
    return {
      grade,
      labels: here.length,
      cells: sum(here),
      lengthMm: length(here),
      measured: here.every((l) => l.measured),
      tapeWidthMm: this.tapeWidth(),
      otherLabels: there ? there.length : null,
      otherLengthMm: there ? length(there) : null,
      failed: this.tape.failed,
    };
  }

  /** The note under Braille on tape: the tape sentence, the engine's failure after it. */
  tapeNoteText(labeled) {
    const sentence = tapeSentence(this.tapeSummary(labeled));
    return this.tape.failed
      ? `${sentence} ${ENGINE_ESTIMATE_SENTENCE}`
      : sentence;
  }

  /** Under your own set's file door: the basic shapes that stand in for it. */
  showStandIns() {
    if (!this.refs.symbolStatus) return;
    this.refs.symbolStatus.textContent = ADDRESS_STRINGS.symbolStandIns(
      standInsFor(ownLibrary()).map((s) => s.name)
    );
  }

  /**
   * Step 3's symbol set changed: a built-in set is put in use and said
   * once; Your own set shows the file door and brings a loaded file back.
   */
  symbolSetChanged(key) {
    const own = key === 'file';
    setActiveSet(own ? BUILT_IN_SETS[0].key : key);
    setLibrary(own ? this.ownSymbols || null : null);
    this.showStandIns();
    this.schedule(0);
    this.countDetail().catch((err) => this.countFailed(err));
    // Your own set with no file yet: the door's own button speaks next.
    if (own && !this.ownSymbols) return;
    this.sayAddress(ADDRESS_STRINGS.symbolsSet(activeSet().name));
  }

  /** The map's title for the key: the title control, else the plan's. */
  keyTitle() {
    const parameters = stateManager.getState().parameters || {};
    return (
      String(parameters[this.config.titleParam] || '').trim() ||
      this.plan.meta?.title ||
      ''
    );
  }

  /**
   * The key's pieces, a row each, in the Labels switch's form, no wider than
   * the bed; their channels cut for the tape in use, their wedges' words in
   * contracted braille from the translator.
   */
  buildKeyPages(layout, tapeView = null) {
    if (!this.config.plateKindParam) return [];
    const parameters = stateManager.getState().parameters || {};
    const settings = this.levelSettings();
    if (tapeView) settings.tape = tapeView;
    const contracted = this.tape.view('g2');
    return keyPieces(this.labeled().key, {
      title: this.keyTitle(),
      style: this.config.numberWedgesParam ? this.labelStyle : 'tape',
      letterHeightMm:
        Number(parameters[this.config.keyLetterParam]) || KEY_LETTER_MM,
      maxWidthMm: Math.max(60, this.bed().w - 4),
      settings,
      braille: (text) => contracted.of(text).braille,
    });
  }

  /** The parameters of a map plate: the tile in its Map mode. */
  mapKindParameters(parameters) {
    const next = { ...parameters };
    if (this.config.plateKindParam) next[this.config.plateKindParam] = 'Map';
    if (this.config.raisedWordsParam) next[this.config.raisedWordsParam] = '';
    if (this.config.numberWedgesParam) next[this.config.numberWedgesParam] = '';
    if (this.config.leadLinesParam) next[this.config.leadLinesParam] = '';
    if (this.config.brailleWedgesParam)
      next[this.config.brailleWedgesParam] = '';
    const sheet = this.sheet || this.sheetNow();
    if (this.config.marginParam) next[this.config.marginParam] = sheet.marginMm;
    if (this.config.titleBandParam)
      next[this.config.titleBandParam] = sheet.titleBand?.h || 0;
    return next;
  }

  /** The key's pieces laid on the bed in use (key-beds.js). */
  keyBeds() {
    return layKeyOnBeds(
      this.keyPages.map((p) => ({ id: p.id, w: p.size.w, h: p.size.h })),
      this.bed()
    );
  }

  /**
   * The rendered meshes with the key's pieces joined a file a bed, each
   * piece at its place on its bed; a bed none of whose pieces finished is
   * left out.
   */
  async keyBedFiles(rendered, beds, format) {
    const bytesOf = new Map(rendered.map((r) => [r.id, r.bytes]));
    const out = rendered.filter((r) => !isKeyId(r.id));
    for (const bed of beds) {
      const parts = bed.pieces
        .filter((p) => bytesOf.has(p.id))
        .map((p) => ({
          bytes: bytesOf.get(p.id),
          x: p.x,
          y: p.y,
          name: keyLabel(p.id),
        }));
      if (!parts.length) continue;
      out.push({
        id: bed.id,
        bytes: format === '3mf' ? await join3mf(parts) : joinStl(parts),
      });
    }
    return out;
  }

  /** The key's plates as render sets, in the tile's Key mode. */
  keyParameterSets(parameters) {
    if (!this.config.plateKindParam) return [];
    return this.keyPages.map((page) => {
      const fileName = `levels_${page.id}.svg`;
      const next = {
        ...parameters,
        [this.config.widthParam]: page.size.w,
        [this.config.heightParam]: page.size.h,
        [this.config.mapFileParam]: {
          name: fileName,
          data: svgToDataUrl(page.svg),
          type: 'image/svg+xml',
        },
        [this.config.plateKindParam]: 'Key',
        [this.config.raisedWordsParam]: page.print,
      };
      if (this.config.numberWedgesParam)
        next[this.config.numberWedgesParam] = page.wedges;
      if (this.config.leadLinesParam) next[this.config.leadLinesParam] = '';
      if (this.config.brailleWedgesParam)
        next[this.config.brailleWedgesParam] = page.brailleWedges;
      if (this.config.coneMarksParam) {
        next[this.config.coneMarksParam] = coneRows(page.cones, {
          x: 0,
          y: 0,
          w: page.size.w,
          h: page.size.h,
        });
      }
      if (this.config.plateIdParam) next[this.config.plateIdParam] = '';
      if (this.config.plateShowsTitleParam)
        next[this.config.plateShowsTitleParam] = 'no';
      if (this.config.plateShowsNorthParam)
        next[this.config.plateShowsNorthParam] = 'no';
      if (this.config.mapFileKindParam)
        next[this.config.mapFileKindParam] = 'levels';
      return {
        id: page.id,
        size: page.size,
        svg: page.svg,
        fileName,
        parameters: next,
        roles: { title: false, north: false },
      };
    });
  }

  update() {
    if (!this.el) return;
    const { labeled, built, sheet, moved, arrowColumn } = this.clearedPlan(
      this.labeled()
    );
    this.sheet = sheet;
    const { w, h } = sheet;
    const bed = this.bed();
    const layout = planPlates({
      w,
      h,
      bed,
      titleBandMm: sheet.titleBand?.h || 0,
    });
    // The tile refuses a plate under its floor; a bed that cuts the map
    // that small is refused here, in a sentence, and the whole map stays.
    const tooSmall =
      layout.plateW < PLATE_MIN_MM.w - 1e-9 ||
      layout.plateH < PLATE_MIN_MM.h - 1e-9;
    this.layout = tooSmall ? null : layout;
    const n = layout.plates.length;
    // Plate sizes in tenths of a millimeter at most.
    const pw = Math.round(layout.plateW * 10) / 10;
    const ph = Math.round(layout.plateH * 10) / 10;
    let sentence;
    const waiting = this.classesWait();
    if (waiting) {
      sentence = WORKFLOW_STRINGS.drawingWaiting;
    } else if (tooSmall) {
      sentence = `A ${bed.w} x ${bed.d} mm bed cuts this map into plates of ${pw} x ${ph} mm, under the ${PLATE_MIN_MM.w} x ${PLATE_MIN_MM.h} mm minimum. Choose a larger bed.`;
    } else if (n === 1) {
      sentence = `One plate of ${pw} x ${ph} mm; the whole map fits.`;
    } else {
      sentence = `${n} plates of ${pw} x ${ph} mm, ${layout.plates[0].id} to ${layout.plates[n - 1].id}.`;
    }
    const t = layout.titlePlates.length;
    if (t && !tooSmall && !waiting) {
      sentence += ` The title takes ${t === 1 ? 'a plate of its own' : `${t} plates of its own`} above row A.`;
      const blank = this.blankTitleIds(layout, sheet);
      if (blank.length) {
        sentence += ` ${blank.map(titleLabel).join(' and ')} ${blank.length === 1 ? 'is' : 'are'} blank.`;
      }
    }
    if (arrowColumn && !tooSmall && !waiting) {
      sentence +=
        ' The north arrow stands in a column of its own at the right, clear of the map.';
    }
    this.keyPages = this.layout ? this.buildKeyPages(layout) : [];
    const k = this.keyPages.length;
    if (!waiting && k) {
      const b = this.keyBeds().length;
      sentence += ` The key: ${k === 1 ? 'one piece' : `${k} pieces`} on ${b === 1 ? 'one bed' : `${b} beds`}.`;
    } else if (!waiting && this.layout && this.noLabels()) {
      sentence += ' No labels, so no key prints.';
    }
    if (this.refs.summary.textContent !== sentence)
      this.refs.summary.textContent = sentence;
    this.rebuildPlates();
    // The labels' tape: measured by the translator when a text is new to
    // it (the note says so until the pass lands), summed under the grade.
    this.measureTape(labeled);
    if (this.refs.tapeNote && !this.measuring) {
      const note = this.tapeNoteText(labeled);
      if (this.refs.tapeNote.textContent !== note)
        this.refs.tapeNote.textContent = note;
    }

    // Written only on a change: a live region speaks every write.
    const channelNote = this.channelWarnings()[0]?.text || '';
    if (this.refs.channelNote.textContent !== channelNote)
      this.refs.channelNote.textContent = channelNote;
    const allWarnings = this.warningsOf({ labeled, built, moved });
    this.refs.warnings.replaceChildren(
      ...allWarnings.map((warning) => el('li', '', warning.text))
    );
    this.refs.warningsBox.hidden = allWarnings.length === 0;
    this.refs.warningsTitle.textContent = WARNINGS_TITLE(allWarnings.length);

    // The sheet's frame: the face's rings, cones and letter boxes moved
    // inside the band, the title's rows on its band.
    const parts = this.sheetParts(sheet, built, labeled.marks);
    const inside = sheet.placement === 'inside';
    let wedges = '';
    let leads = '';
    let brailleWedges = '';
    let marks = [];
    let svg;
    let size;
    let fileName;
    let plateId = '';
    let showTitle = inside ? 'yes' : 'no';
    let showNorth = 'yes';
    let keyPage = null;
    let plate = null;
    let rings = parts.rings;
    let words = '';
    let cones = parts.cones;
    const sheetSize = { w: sheet.w, h: sheet.h };
    if (this.plate === 'whole') {
      svg = levelsSvgFromRings(parts.rings, sheetSize, parts.textBoxes);
      size = sheetSize;
      fileName = 'levels_whole.svg';
      words = rowsText(parts.rows);
      marks = parts.marks;
      wedges = wedgeRows(marks, { x: 0, y: 0, w: sheet.w, h: sheet.h });
      leads = leadRows(marks, { x: 0, y: 0, w: sheet.w, h: sheet.h });
    } else if (isKeyId(this.plate)) {
      keyPage = this.keyPages.find((p) => p.id === this.plate);
      svg = keyPage.svg;
      size = keyPage.size;
      fileName = `levels_${keyPage.id}.svg`;
      showTitle = 'no';
      showNorth = 'no';
      words = keyPage.print;
      wedges = keyPage.wedges;
      brailleWedges = keyPage.brailleWedges;
      marks = keyPage.marks;
      cones = keyPage.cones;
    } else if (isTitleId(this.plate)) {
      // The title band on a plate of its own: the title's lines, nothing
      // of the map.
      plate = this.layout.titlePlates.find((p) => p.id === this.plate);
      size = { w: plate.w, h: plate.h };
      rings = EMPTY_RINGS();
      svg = levelsSvgFromRings(rings, size);
      fileName = `levels_${plate.id}.svg`;
      showTitle = 'no';
      showNorth = 'no';
      words = rowsText(plateRows(parts.rows, plate, sheet.h));
      cones = [];
    } else {
      plate = this.layout.plates.find((p) => p.id === this.plate);
      const out = plateLevelsSvg(parts.rings, plate, { id: this.idStyle });
      const roles = plateRoles(plate, this.layout, this.northCue());
      svg = out.svg;
      size = out.size;
      rings = out.rings;
      fileName = `levels_${plate.id}.svg`;
      if (this.idStyle === 'margin') plateId = plate.id;
      showTitle = inside && roles.title ? 'yes' : 'no';
      showNorth = roles.north ? 'yes' : 'no';
      words = rowsText(plateRows(parts.rows, plate, sheet.h));
      marks = plateMarks(parts.marks, plate);
      wedges = wedgeRows(parts.marks, plate);
      leads = leadRows(parts.marks, plate);
    }
    setOwnParameter(this.config.widthParam, size.w);
    setOwnParameter(this.config.heightParam, size.h);
    if (this.config.plateIdParam)
      setOwnParameter(this.config.plateIdParam, plateId);
    if (this.config.plateShowsTitleParam)
      setOwnParameter(this.config.plateShowsTitleParam, showTitle);
    if (this.config.plateShowsNorthParam)
      setOwnParameter(this.config.plateShowsNorthParam, showNorth);
    if (this.config.plateKindParam) {
      setOwnParameter(this.config.plateKindParam, keyPage ? 'Key' : 'Map');
    }
    if (this.config.raisedWordsParam)
      setOwnParameter(this.config.raisedWordsParam, words);
    if (this.config.numberWedgesParam)
      setOwnParameter(this.config.numberWedgesParam, wedges);
    if (this.config.leadLinesParam)
      setOwnParameter(this.config.leadLinesParam, leads);
    if (this.config.brailleWedgesParam)
      setOwnParameter(this.config.brailleWedgesParam, brailleWedges);
    if (this.config.marginParam)
      setOwnParameter(this.config.marginParam, sheet.marginMm);
    if (this.config.titleBandParam)
      setOwnParameter(this.config.titleBandParam, sheet.titleBand?.h || 0);
    if (this.config.coneMarksParam) {
      // The cones the plate holds, in the model's frame; a key page's are
      // its samples, the whole map's every one, a title plate's none.
      const frame =
        plate && !isTitleId(this.plate)
          ? plate
          : { x: 0, y: 0, w: size.w, h: size.h };
      const edge =
        plate && !isTitleId(this.plate)
          ? {
              lastCol: plate.col === this.layout.cols - 1,
              lastRow: plate.row === this.layout.rows - 1,
            }
          : {};
      setOwnParameter(this.config.coneMarksParam, coneRows(cones, frame, edge));
    }
    // A drawing chosen in the control stays there until its shapes are on
    // the map, which this file would take the place of. So does a file still
    // on its way, or a picture still to be converted.
    const arriving =
      this.mapType === 'drawing' && Boolean(this.heldFile?.dataset.picture);
    if (!arriving && (!this.holdsDrawing || this.drawing?.regions)) {
      this.setFileKind('levels');
      const named = this.source === 'drawing' && Boolean(this.drawing);
      if (!this.setFile(this.config.mapFileParam, fileName, svg, named)) {
        console.warn(
          `[MapPanel] No file control for parameter: ${this.config.mapFileParam}`
        );
      }
    }
    this.syncHeightBands();
    if (this.previewManager()) {
      this.paper = this.paperFor({
        rings,
        size,
        labeled,
        keyPage,
        plate,
        title: showTitle === 'yes',
        words,
        faceAt: this.faceShift(sheet),
        marks,
        sheetMarks: parts.marks,
      });
      this.syncPaper();
    }
    this.noteStep();
  }

  /** The preview the paper lies on; none in a test without one. */
  previewManager() {
    return this.getController?.()?.previewManager || null;
  }

  /**
   * What a plate's paper and its PDF page draw: its rings as drawn, every
   * name at its thing, the channels with their tape's text, a key plate's
   * raised words, the title where the raised one stands, the plate's name.
   */
  paperDataFor({
    rings,
    size,
    labeled,
    keyPage,
    plate,
    title,
    words: rows = '',
    faceAt = [0, 0],
    marks = [],
    sheetMarks = marks,
  }) {
    const parameters = stateManager.getState().parameters || {};
    const s = { ...DEFAULT_SETTINGS, ...this.levelSettings() };
    const across = this.tapeWidth() + s.channelClearanceMm;
    const labelText = new Map(
      (labeled.labels || []).map((l) => [`label-${l.featureId}`, l.text])
    );
    const textOf = (f) => labelText.get(f.id) || '';
    // The names and the channels stand in the sheet's frame, inside the
    // band; the names spread so none prints over another or a channel.
    const allChannels = moveTexts(
      paperChannels(labeled.plan.features, across, textOf),
      faceAt
    );
    const allTexts = spreadTexts(moveTexts(paperTexts(labeled.plan), faceAt), {
      size: this.sheet || size,
      obstacles: [
        ...channelBoxes(allChannels),
        ...sheetMarks.map((m) => m.box),
      ],
    });
    let texts = [];
    let channels = [];
    let words = [];
    let plateId = '';
    let drawn = rings;
    if (keyPage) {
      drawn = buildLevelRings(keyPage.plan, s).rings;
      channels = paperChannels(
        keyPage.plan.features,
        across,
        (f, i) => keyPage.tape[i]
      );
      words = paperWords(
        keyPage.print,
        Number(parameters[this.config.keyLetterParam]) || KEY_LETTER_MM,
        keyPage.size.h
      );
      plateId = keyLabel(keyPage.id);
    } else if (plate) {
      texts = shiftTexts(allTexts, plate);
      channels = shiftTexts(allChannels, plate);
      words = paperWords(rows, this.titleLetterMm(), size.h);
      plateId = isTitleId(plate.id) ? titleLabel(plate.id) : plate.id;
    } else {
      texts = allTexts;
      channels = allChannels;
      words = paperWords(rows, this.titleLetterMm(), size.h);
    }
    return {
      rings: drawn,
      size,
      texts,
      channels,
      words,
      channelsThrough: this.channelCut === 'through',
      title: title ? String(parameters[this.config.titleParam] || '') : '',
      plateId,
      marks: keyPage ? keyPage.marks : marks,
    };
  }

  /** The paper's colors: the tokens' values as the page shows them now. */
  paperColors() {
    const style = getComputedStyle(document.documentElement);
    return paperColors((name) => style.getPropertyValue(name));
  }

  /** The paper of the plate shown, as the overlay's SVG. */
  paperFor(input) {
    return {
      name: `paper_${this.plate}.svg`,
      svg: mapPaperSvg({
        ...this.paperDataFor(input),
        colors: this.paperColors(),
      }),
    };
  }

  /**
   * The preview paints each level in its color from the editor's legend,
   * so a line raised above the rest shows from above; asked again for
   * every model, the heights follow the parameters.
   */
  syncHeightBands() {
    const pm = this.previewManager();
    if (!pm?.setHeightBands) return;
    this.heightBandsOf ??= () => {
      const { base, tops } = levelHeights(
        stateManager.getState()?.parameters || {}
      );
      return [
        { z: base, color: '--preview-map-plate' },
        ...tops.map((z, i) => ({
          z,
          color: `--drawing-editor-level-${i + 1}`,
        })),
      ];
    };
    pm.setHeightBands(this.heightBandsOf);
    this.getDisplayOptions?.()?.setOnMap?.(true);
  }

  /**
   * Lay the paper on the preview's reference overlay, or take it off: it
   * keeps its own colors, lies under the plate wherever the model stands,
   * and the overlay's own switch follows it.
   */
  syncPaper() {
    const pm = this.previewManager();
    if (!pm) return;
    const toggle = document.getElementById('overlayToggle');
    if (!this.showPaper || !this.paper) {
      if (!this.paperShown) return;
      this.paperShown = false;
      this.paperToken += 1;
      pm.setReferenceOverlaySource({
        kind: null,
        name: null,
        dataUrlOrText: null,
      });
      pm.setOverlayEnabled(false);
      if (toggle) toggle.checked = false;
      return;
    }
    const { name, svg } = this.paper;
    const token = (this.paperToken += 1);
    Promise.resolve(
      pm.setReferenceOverlaySource({
        kind: 'svg',
        name,
        dataUrlOrText: svg,
        keepColors: true,
      })
    )
      .then(() => {
        if (token !== this.paperToken) return;
        pm.setOverlayTransform({ offsetX: 0, offsetY: 0, rotationDeg: 0 });
        pm.setOverlayZ({ preset: 'model-bottom', customMm: -PAPER_GAP_MM });
        pm.setOverlayEnabled(true);
        this.paperShown = true;
        if (toggle) toggle.checked = true;
      })
      .catch((err) => {
        this.sayAddress(PAPER_FAILED(err?.message || String(err)), true);
      });
  }

  /** The panel's sections, hidden together under the Alt View. */
  sections() {
    return [this.el, this.address?.el].filter(Boolean);
  }

  /** Hide or show the panel as the Alt View goes on or off; say it once. */
  syncAltView() {
    const off =
      document.documentElement.getAttribute('data-ui-variant') === 'mono';
    if (off === this.altOff) return;
    this.altOff = off;
    this.syncWritten();
    for (const el of this.sections()) el.hidden = off;
    this.syncFileControl();
    this.syncGenerateHold();
    this.syncReview();
    if (off) announce(ALT_VIEW_SENTENCE, { source: SOURCE });
  }

  /**
   * The settings only this panel fills in stay out of the Customizer while
   * it is there. The map's file and its size are the person's to set too.
   */
  syncWritten() {
    const c = this.config;
    const open = [c.mapFileParam, c.widthParam, c.heightParam];
    setPanelWritten(
      this.destroyed || this.altOff
        ? []
        : this.writtenNames().filter((name) => !open.includes(name))
    );
  }

  /**
   * Generate waits for the map's last step: the map is made through the
   * steps, and a press before then says so (the type chooser counts as
   * before). Free under the Alt View, where the panel stands aside, and
   * once the panel is gone. A change of step takes a shown note away.
   */
  syncGenerateHold() {
    hideHoldNote();
    // Every type's last step is Check and print; the chooser names it too.
    const names = mapType(this.mapType || 'place').steps;
    const last = names.length - 1;
    const onLast = Boolean(this.mapType) && this.stepShown === last;
    if (!this.destroyed && !this.altOff && !onLast) {
      holdPrimaryAction(STEP_STRINGS.generateHeld(last + 1, names[last]));
    } else {
      releasePrimaryAction();
    }
  }

  destroy() {
    this.destroyed = true;
    clearTimeout(this.routesTimer);
    this.routesRun += 1;
    setDesignFitBoxMm(null);
    setMapDrawingSizer(null);
    this.pictureWatch?.disconnect();
    releasePrimaryAction();
    if (this.onDisplayOption) {
      document.removeEventListener(
        'display-option-change',
        this.onDisplayOption
      );
      this.onDisplayOption = null;
    }
    clearTimeout(this.timer);
    this.paper = null;
    this.syncPaper();
    this.previewManager()?.setHeightBands?.(null);
    this.getDisplayOptions?.()?.setOnMap?.(false);
    // The next panel starts on its first set, as its radios say.
    setLibrary(null);
    setActiveSet(BUILT_IN_SETS[0].key);
    this.altObserver?.disconnect();
    this.altObserver = null;
    this.customizerObserver?.disconnect();
    this.customizerObserver = null;
    window.removeEventListener('drawing-editor:open', this.onEditorShown);
    window.removeEventListener('drawing-editor:close', this.onEditorShown);
    this.surfaceObserver?.disconnect();
    this.surfaceObserver = null;
    this.review?.destroy();
    this.review = null;
    const surface = document.getElementById('mapReviewSurface');
    if (surface) {
      surface.hidden = true;
      surface.classList.add('hidden');
    }
    this.mapType = null;
    this.syncWritten();
    this.syncFileControl();
    window.removeEventListener('forge:full-render-done', this.onFullRender);
    window.removeEventListener('forge:preview-current', this.onPreviewCurrent);
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    stateManager.setDerivedParameters(null);
    stateManager.setHistoryPartner(null);
    stateManager.setPanelWork(null);
    if (this.el?.parentNode) this.el.parentNode.removeChild(this.el);
    this.el = null;
    this.address?.destroy();
    this.address = null;
  }
}
