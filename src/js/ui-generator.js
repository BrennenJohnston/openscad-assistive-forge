/**
 * UI Generator - Renders form controls from schema
 * @license GPL-3.0-or-later
 */

import { formatFileSize } from './download.js';
import { RESET_GLYPH } from './reset-glyph.js';
import { announceChange, announceImmediate } from './announcer.js';
import { reapplyDetailLevel } from './param-detail-controller.js';
import { isRasterImageFile } from './file-param-resolver.js';
import {
  loadImageData,
  validateImageDimensions,
  RELIEF_COLOUR_SHARE_FLOOR,
} from './image-import.js';
import { isEnabled } from './feature-flags.js';
import { stateManager } from './state.js';
import { continuesPress, watchPresses } from './held-change.js';
// The drawing geometry loads when a picture first needs it; the numbers the
// customizer needs while it renders come from svg-limits.js.
import {
  loadSvgGeometry,
  preloadSvgGeometry,
  svgGeometry,
  isSvgGeometryLoaded,
} from './svg-geometry.js';
import {
  LAYER_EMIT_CAP,
  LAYER_CAP,
  DEFAULT_DESIGN_WIDTH_MM,
  drawingTooLarge,
} from './svg-limits.js';
import {
  cropImageDataRect,
  imageDataToDataUrl,
  insetRect,
} from './image-crop.js';
import {
  EDITOR_STRINGS as EDITOR_S,
  emptyPictureSentence,
} from './drawing-editor/strings.js';
import { createTraceRunner, TraceCancelled } from './trace-runner.js';
import { createTraceProgress } from './trace-progress.js';
import { createConversionJob, TraceRefused } from './conversion-job.js';
import { createConversionDialog } from './conversion-dialog.js';
import { quickLook, quickLookSentence, COST_BANDS } from './quick-look.js';
import { startsBySelf } from './conversion-start-rule.js';
import { STENCIL_PLATE_CAP, JIG_DEFAULTS } from './stencil-limits.js';
import { svgToDataUrl, dataUrlToText } from './svg-text-encoding.js';
import { NOT_DONE, partDidNotLoad, partNotLoaded } from './part-not-loaded.js';
import {
  loadOpenGroupIds,
  saveOpenGroupIds,
} from './customizer-group-state.js';
import {
  normalizeStarterList,
  resolveStarterParameters,
  starterViewApplies,
  starterAnnouncement,
  starterHint,
  SHOW_ALL_LABEL,
  SHOW_STARTER_LABEL,
} from './starter-parameters.js';

// Active fileId for the Customizer pane. Set when a project is loaded
// so subsequent group toggles (including programmatic Expand/Collapse
// All) can persist per-file state without every re-render call site
// needing to know about it.
let _activeCustomizerFileId = null;

/**
 * Tell the Customizer pane which project file is currently active.
 * Set to `null` to disable per-file persistence (e.g. on welcome screen).
 *
 * @param {string|null} fileId
 */
export function setCustomizerFileId(fileId) {
  _activeCustomizerFileId =
    typeof fileId === 'string' && fileId.length > 0 ? fileId : null;
}

/**
 * @returns {string|null}
 */
export function getCustomizerFileId() {
  return _activeCustomizerFileId;
}

// The starter subset a manifest declared, and the project it declared it for.
// Keyed by file so it cannot survive into the next project somebody opens:
// a starter list belongs to the design it came with.
let _starterDeclaration = { names: [], fileKey: null };

/**
 * Tell the Customizer which parameters this project says to show first.
 *
 * @param {unknown} names    `defaults.starterParameters` from a manifest
 * @param {string|null} fileKey  The main file this list belongs to
 */
export function setStarterParameters(names, fileKey = null) {
  _starterDeclaration = {
    names: normalizeStarterList(names),
    fileKey: typeof fileKey === 'string' && fileKey ? fileKey : null,
  };
}

/**
 * @returns {{names: string[], fileKey: string|null}}
 */
export function getStarterParameters() {
  return { ..._starterDeclaration, names: [..._starterDeclaration.names] };
}

/** Forget any declared starter subset. */
export function clearStarterParameters() {
  _starterDeclaration = { names: [], fileKey: null };
}

/**
 * Read the currently-expanded group IDs from a Customizer container.
 * Useful when a re-render needs to preserve user-driven UI state.
 *
 * @param {HTMLElement|null} container
 * @returns {Set<string>}
 */
export function getOpenGroupIdsFromDOM(container) {
  const out = new Set();
  if (!container) return out;
  const groups = container.querySelectorAll('details.param-group');
  groups.forEach((d) => {
    if (d.open && d.dataset.groupId) out.add(d.dataset.groupId);
  });
  return out;
}

/**
 * Format a parameter name for display: the tile's @label when it has one,
 * otherwise the parameter name with underscores as spaces
 * @param {Object|string} param - Parameter definition, or a bare parameter name
 * @returns {string} Formatted name
 */
function formatParamName(param) {
  if (param && typeof param === 'object') {
    return param.label || String(param.name ?? '').replace(/_/g, ' ');
  }

  const name = String(param ?? '');
  return parameterMetadata[name]?.label || name.replace(/_/g, ' ');
}

/**
 * Create a label container with optional help tooltip and reset button
 * Consolidates duplicated label creation logic across control types
 * @param {Object} param - Parameter definition
 * @param {Object} options - Creation options
 * @param {boolean} [options.includeResetButton=false] - Include individual reset button
 * @param {boolean} [options.useLabel=true] - Use <label> element (false uses <span>)
 * @param {Function} [options.onChange] - Change handler (required if includeResetButton is true)
 * @returns {HTMLElement} Label container element
 */
function createLabelContainer(param, options = {}) {
  const {
    includeResetButton = false,
    useLabel = true,
    onChange = null,
  } = options;

  const labelContainer = document.createElement('div');
  labelContainer.className = 'param-label-container';

  // Create either <label> or <span> for the text
  if (useLabel) {
    const label = document.createElement('label');
    label.htmlFor = `param-${param.name}`;
    label.textContent = formatParamName(param);
    labelContainer.appendChild(label);
  } else {
    const labelText = document.createElement('span');
    labelText.className = 'param-label-text';
    labelText.textContent = formatParamName(param);
    labelContainer.appendChild(labelText);
  }

  // Add visible description element (visibility controlled by data-detail-level CSS)
  if (param.description) {
    labelContainer.dataset.hasDescription = 'true';
    const descEl = document.createElement('span');
    descEl.className = 'param-description';
    descEl.textContent = param.description;
    labelContainer.appendChild(descEl);
  }

  // Add help tooltip if description exists
  const helpTooltip = createHelpTooltip(param);
  if (helpTooltip) {
    labelContainer.appendChild(helpTooltip);
  }

  // Add individual reset button if requested
  if (includeResetButton && onChange) {
    const resetBtn = createParameterResetButton(param);
    labelContainer.appendChild(resetBtn);
  }

  return labelContainer;
}

/**
 * Optionally prepare an SVG for OpenSCAD import when the svg_preparer
 * feature flag is enabled. Multi-element SVGs are flattened into a single
 * compound path. Single-element SVGs pass through unchanged.
 * @param {string} svgText - Raw SVG markup
 * @returns {string} Prepared SVG or the original if no preparation needed
 */
function maybePrepareForOpenScad(svgText) {
  try {
    if (
      isEnabled('svg_preparer') &&
      svgGeometry().preparer.needsPreparation(svgText)
    ) {
      const prepared = svgGeometry().preparer.prepareSvg(svgText);
      console.log(
        '[SVG Preparer] Auto-prepared multi-element SVG for OpenSCAD'
      );
      return prepared;
    }
  } catch (err) {
    console.warn('[SVG Preparer] Preparation failed, using original:', err);
  }
  return svgText;
}

// Gallery options for file parameters (populated by example manifest loading)
let galleryOptionsMap = {};

// Per-param references to gallery listbox DOM nodes for dynamic insertion
const galleryListboxRefs = {};

// Optional listener called when a user uploads an SVG via the file picker
let fileUploadListener = null;
let draftRenderer = null;
// The box the model fits a design into, in mm, from its own
// echo ("design fit box mm: w=... h=..."); null until a render has said it.
// Each file control applies its design's aspect to it.
let designFitBoxMm = null;
const fitBoxListeners = new Set();

// SVG preparation metadata keyed by filename — persisted to saved projects
// so that reopening a project restores the exact preparation state.
let svgPrepMetadataByFile = {};

// The picture a traced drawing came from, keyed by the
// drawing's name, in memory only (a photo is megabytes; it never joins the
// metadata a project saves). A file control rebuilt with that drawing
// (a preset, an undo, a reset, a restored project) gets its pixels and its
// ink settings back, so Convert again and Crop work as before the rebuild.
let pictureByFile = {};

/** What a rebuilt control needs to convert its picture again. */
export function getStoredPicture(fileName) {
  return pictureByFile[fileName] || null;
}

/**
 * Register bundled SVG gallery options for a file parameter.
 * Called when loading an example whose manifest declares an svgLibrary.
 * @param {string} paramName - File parameter name
 * @param {Array<{file: string, label: string, url: string}>} options - Gallery entries
 */
export function setGalleryOptions(paramName, options) {
  galleryOptionsMap[paramName] = options;
}

// ── The drawing editor's door in the Customizer's header ─────────────────
// Every file control that takes a drawing registers the way into its editor,
// and the header's button opens the first one that holds a drawing (the first
// of all when none does), so the door stands in the sticky header whatever is
// folded or scrolled away.
// A tile whose own panel carries the door (the map maker's Map file) is
// left out by name.
const editorDoors = new Map();
let editorDoorExclusions = new Set();
let boundHeaderDoor = null;

/**
 * Name the file parameters whose drawing editor has a door of its own, so the
 * header offers none for them, and their drawing is handed over as it is: not
 * merged into one design, and no editor opened by itself. Called when a
 * manifest loads; an empty list clears it.
 * @param {string[]} paramNames
 */
export function setEditorDoorExclusions(paramNames) {
  editorDoorExclusions = new Set(paramNames || []);
  syncHeaderDoor();
}

let mapDrawingSizer = null;

/**
 * How a map's drawing is sized for its plate before the model reads it, from
 * the panel that owns it; null when no such panel is up.
 * @param {((svgText: string) => string)|null} fn
 */
export function setMapDrawingSizer(fn) {
  mapDrawingSizer = fn;
}

/** The door the header may open, if any. */
function headerDoorOpener() {
  const doors = [...editorDoors]
    .filter(([name]) => !editorDoorExclusions.has(name))
    .map(([, door]) => door);
  return (doors.find((door) => door.holdsDrawing()) || doors[0])?.open || null;
}

function registerEditorDoor(paramName, door) {
  editorDoors.set(paramName, door);
  syncHeaderDoor();
}

/** Show the header's door while a control offers one; each button bound once. */
function syncHeaderDoor() {
  const button = document.getElementById('editorDoorBtn');
  if (!button) return;
  button.classList.toggle('hidden', !headerDoorOpener());
  if (boundHeaderDoor === button) return;
  boundHeaderDoor = button;
  button.addEventListener('click', () => {
    const open = headerDoorOpener();
    if (!open) return;
    open(button).catch((err) => {
      console.error('[Drawing editor] the door did not open:', err);
    });
  });
}

/**
 * Clear all gallery options (called when switching examples or clearing files).
 */
export function clearGalleryOptions() {
  galleryOptionsMap = {};
  for (const key of Object.keys(galleryListboxRefs)) {
    delete galleryListboxRefs[key];
  }
  svgPrepMetadataByFile = {};
  pictureByFile = {};
}

/**
 * Get stored SVG preparation metadata for a given filename.
 * Returns the metadata object or null if none is stored.
 * @param {string} fileName
 * @returns {{rawSvg: string, preparedSvg: string|null, prepOverrides: string[]|null, prepOffsets: number[]|null, prepDeleted: number[]|null, prepLayers: number[]|null, prepAnalysis: Object|null}|null}
 */
export function getSvgPrepMetadata(fileName) {
  return svgPrepMetadataByFile[fileName] || null;
}

/**
 * Store SVG preparation metadata for a given filename.
 * Pass null to clear metadata for the file.
 * @param {string} fileName
 * @param {{rawSvg: string, preparedSvg: string|null, prepOverrides: string[]|null, prepOffsets: number[]|null, prepDeleted: number[]|null, prepLayers: number[]|null}|null} metadata
 */
export function setSvgPrepMetadata(fileName, metadata) {
  if (metadata) {
    svgPrepMetadataByFile[fileName] = metadata;
  } else {
    delete svgPrepMetadataByFile[fileName];
  }
}

/**
 * Clear all stored SVG preparation metadata.
 */
export function clearSvgPrepMetadata() {
  svgPrepMetadataByFile = {};
  pictureByFile = {};
}

/**
 * Return the parameter names that currently have gallery options registered.
 * @returns {string[]}
 */
export function getGalleryParamNames() {
  return Object.keys(galleryOptionsMap);
}

/**
 * Set a listener that is called when the user uploads an SVG via a file picker.
 * @param {Function|null} fn - Callback `(paramName, fileObj) => void`
 */
export function setFileUploadListener(fn) {
  fileUploadListener = fn;
}

/**
 * How the app draws a draft of the charm with a drawing that has not
 * been applied. `(paramName, value, extra)` are exactly what `emitFileValue`
 * would hand `onChange` for the same drawing, and the app renders them
 * through the preview alone: no state change, no undo entry, no project flag.
 * @param {Function|null} fn
 */
export function setDraftRenderer(fn) {
  draftRenderer = typeof fn === 'function' ? fn : null;
}

/**
 * The engine's render, for a DXF chosen for a design parameter. main.js
 * lends it as a provider rather than a function, because the controller that
 * renders is built after the first file controls are; asking at the moment of
 * choosing means the order they came up in does not matter.
 */
let dxfRenderProvider = null;
export function setDxfRenderProvider(fn) {
  dxfRenderProvider = typeof fn === 'function' ? fn : null;
}

let modelFileReader = null;

/**
 * How a file control reads a file the model brought with it, so the design a
 * model starts with opens in the editor like one a person chose.
 * @param {((path: string) => string|null)|null} fn - The file's text, or null
 */
export function setModelFileReader(fn) {
  modelFileReader = typeof fn === 'function' ? fn : null;
}

/**
 * A prepared drawing whose paths hold no path data. `prepareSvg`
 * writes one `<path d="...">` per pass; a pass that kept nothing writes
 * `d=""`, and a number anywhere in a `d` is a shape. A result with no path
 * element at all is not this case.
 * @param {string} svgText
 * @returns {boolean}
 */
function designIsEmpty(svgText) {
  const paths = [
    ...String(svgText || '').matchAll(/<path\b[^>]*\sd="([^"]*)"/g),
  ];
  return paths.length > 0 && paths.every((m) => !/\d/.test(m[1]));
}

/**
 * The extension of a file name, lowercased, without the dot.
 * @param {string} name
 * @returns {string}
 */
function fileExtensionOf(name) {
  const match = String(name || '').match(/\.([^.\\/]+)$/);
  return match ? match[1].toLowerCase() : '';
}

/**
 * What the model just said its design box is, in mm. The
 * app reads it from the render's echo and hands it here; every file control
 * turns it into the width its own design prints at, and an open editor hears
 * the new width at once.
 * @param {{w: number, h: number}|null} box
 */
export function setDesignFitBoxMm(box) {
  const next =
    box &&
    Number.isFinite(box.w) &&
    Number.isFinite(box.h) &&
    box.w > 0 &&
    box.h > 0
      ? { w: box.w, h: box.h }
      : null;
  // Every render says the box again; only a changed box is news, so a width
  // the person typed into the editor is not overwritten by a draft render.
  const same =
    (next === null && designFitBoxMm === null) ||
    (next !== null &&
      designFitBoxMm !== null &&
      next.w === designFitBoxMm.w &&
      next.h === designFitBoxMm.h);
  designFitBoxMm = next;
  if (same) return;
  fitBoxListeners.forEach((fn) => fn(designFitBoxMm));
}

/** For tests and the console: the box as last said. */
export function getDesignFitBoxMm() {
  return designFitBoxMm;
}

/** The base name of a design: a path, or the file object a choice travels in. */
const designNameOf = (value) =>
  String(value?.name ?? value ?? '')
    .split('/')
    .pop();

function setOptionChosen(option, isChosen) {
  option.classList.toggle('svg-gallery-option--active', isChosen);
  option.setAttribute('aria-selected', String(isChosen));
}

/**
 * Mark the design the model shows, in the gallery and among the person's own
 * uploads, or none when it is neither.
 * @param {string} paramName
 * @param {string|object|null} value - The parameter's value; null is its default
 * @param {{own?: boolean}} [options] - own: a file the person chose, which is
 *   not the gallery's even when it has the same name
 */
function markShownDesign(paramName, value, { own = false } = {}) {
  const ref = galleryListboxRefs[paramName];
  if (!ref) return;
  const name = designNameOf(value ?? ref.paramDef.default);
  const uploads = [
    ...(ref.userListbox?.querySelectorAll('[role="option"]') ?? []),
  ];
  const upload =
    value && typeof value === 'object'
      ? uploads.find((option) => option.dataset.file === name)
      : null;
  uploads.forEach((option) => setOptionChosen(option, option === upload));
  ref.markFile(upload || own ? null : name);
}

/**
 * Dynamically append a user-uploaded SVG option to a live gallery.
 * If the gallery DOM is not rendered, the option is only added to the options map
 * so it appears on next render.
 * @param {string} paramName - File parameter name
 * @param {{file: string, label: string, url: string, userUpload?: boolean}} svgOpt
 */
export function appendUserSvgToGallery(paramName, svgOpt) {
  if (!galleryOptionsMap[paramName]) {
    galleryOptionsMap[paramName] = [];
  }
  const opts = galleryOptionsMap[paramName];

  if (opts.some((o) => o.file === svgOpt.file && o.userUpload)) return;

  opts.push(svgOpt);

  const ref = galleryListboxRefs[paramName];
  if (!ref) return;

  const { listbox, onSelectFn, paramDef } = ref;

  // Insert a "Your uploads" heading before the first user upload
  if (!listbox.parentNode.querySelector('.svg-gallery-user-heading')) {
    const heading = document.createElement('span');
    heading.className = 'svg-gallery-heading svg-gallery-user-heading';
    heading.textContent = 'Your uploads';
    listbox.parentNode.insertBefore(heading, listbox.nextSibling);
    const userListbox = document.createElement('div');
    userListbox.className = 'svg-gallery-listbox svg-gallery-user-listbox';
    userListbox.setAttribute('role', 'listbox');
    userListbox.setAttribute('aria-label', 'Your uploaded designs');
    heading.parentNode.insertBefore(userListbox, heading.nextSibling);
    ref.userListbox = userListbox;
  }

  const targetListbox = ref.userListbox || listbox;
  const userCount = targetListbox.querySelectorAll('[role="option"]').length;

  const option = document.createElement('button');
  option.type = 'button';
  option.className = 'svg-gallery-option';
  option.setAttribute('role', 'option');
  option.setAttribute('aria-selected', 'false');
  option.id = `gallery-user-${paramDef.name}-${userCount}`;
  option.dataset.file = svgOpt.file;
  option.title = svgOpt.label;

  const thumb = document.createElement('img');
  thumb.src = svgOpt.url;
  thumb.alt = svgOpt.label;
  thumb.className = 'svg-gallery-thumb';
  thumb.loading = 'lazy';
  thumb.setAttribute('aria-hidden', 'true');
  option.appendChild(thumb);

  const label = document.createElement('span');
  label.className = 'svg-gallery-label';
  label.textContent = svgOpt.label;
  option.appendChild(label);

  option.addEventListener('click', () => {
    fetch(svgOpt.url)
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to fetch ${svgOpt.file}`);
        return res.text();
      })
      // The file control reads the design as soon as it is chosen.
      .then((svgText) => loadSvgGeometry().then(() => svgText))
      .then((svgText) => {
        const toUse = isEnabled('svg_preparer')
          ? svgText
          : maybePrepareForOpenScad(svgText);
        const svgDataUrl = svgToDataUrl(toUse);
        announceChange(`Selected design: ${svgOpt.label}`);
        onSelectFn(paramDef.name, {
          name: svgOpt.file.split('/').pop(),
          size: toUse.length,
          type: 'image/svg+xml',
          data: svgDataUrl,
          _rawSvg: svgText,
        });
      })
      .catch((err) => {
        console.error('[SvgGallery] user upload fetch error:', err);
      });
  });

  targetListbox.appendChild(option);
  const shown = currentParameterValues[paramName];
  if (shown && designNameOf(shown) === svgOpt.file) {
    markShownDesign(paramName, shown);
  }
}

// Store current parameter values for dependency checking
let currentParameterValues = {};

// Store default values for reset functionality
const defaultParameterValues = {};

// Store original schema limits for unlock functionality
let originalParameterLimits = {};

// Track if limits are unlocked
let limitsUnlocked = false;

// True while the app itself sets a control: only what a person types is held
// to a setting's limits.
let settingByProgram = false;

// Store parameter metadata for search
let parameterMetadata = {};

/**
 * The number a typed entry gives a setting. One past a limit is held to it,
 * and an entry that is no number leaves the setting as it was; the note says
 * so, and is empty when the entry stands as typed. The design's own value
 * stands whatever its limits are.
 * @param {{name: string, type?: string, minimum?: number, maximum?: number, unit?: string}} param
 * @param {string} typed
 * @param {number} previous - The value in use
 * @returns {{value: number, note: string, kept: boolean}} kept: nothing changed
 */
export function holdTypedNumber(param, typed, previous) {
  const entered = parseFloat(typed);
  if (isNaN(entered)) {
    return {
      value: previous,
      note: `A number is needed here, so it is ${previous} again.`,
      kept: true,
    };
  }
  const number = param.type === 'integer' ? Math.trunc(entered) : entered;
  const free =
    limitsUnlocked ||
    settingByProgram ||
    number === Number(defaultParameterValues[param.name]);
  const unit = param.unit ? ` ${param.unit}` : '';
  if (!free && param.minimum !== undefined && number < param.minimum) {
    return {
      value: param.minimum,
      note: `The lowest value is ${param.minimum}${unit}, so ${typed} became ${param.minimum}.`,
      kept: false,
    };
  }
  if (!free && param.maximum !== undefined && number > param.maximum) {
    return {
      value: param.maximum,
      note: `The highest value is ${param.maximum}${unit}, so ${typed} became ${param.maximum}.`,
      kept: false,
    };
  }
  return {
    value: number,
    note:
      number === entered
        ? ''
        : `Only whole numbers work here, so ${typed} became ${number}.`,
    kept: false,
  };
}

/** How long a screen reader may still be reading the box somebody left. */
const NOTE_TIE_MS = 1000;

/**
 * Make the line under a number box part of what is read with the box. Tied
 * while the box is in use, it was read as a change of the box on top of the
 * announcement: the same sentence twice.
 * @param {HTMLInputElement} box
 * @param {HTMLElement} line
 */
function tieNoteOnceLeft(box, line) {
  // Always after a while: a change that Tab brings about is told when the box
  // has already let go of the focus, and a screen reader is not that far yet.
  const later = () => setTimeout(tie, NOTE_TIE_MS);
  const tie = () => {
    if (!line.isConnected) return;
    if (document.activeElement === box) {
      box.addEventListener('blur', later, { once: true });
      return;
    }
    const ids = (box.getAttribute('aria-describedby') || '')
      .split(' ')
      .filter((token) => token && token !== line.id);
    box.setAttribute('aria-describedby', [...ids, line.id].join(' '));
  };
  later();
}

/**
 * Put the note under a number box, say it and tie it to the box; an empty
 * note takes the last one away.
 * @param {HTMLElement} place - What the line goes at the end of
 * @param {HTMLInputElement} box
 * @param {string} name - The setting's name, said before the note
 * @param {string} note
 */
function showLimitNote(place, box, name, note) {
  const id = `${box.id}-limit-note`;
  const described = (box.getAttribute('aria-describedby') || '')
    .split(' ')
    .filter((token) => token && token !== id);
  let line = place.querySelector(':scope > .param-limit-note');
  if (note) {
    if (!line) {
      line = document.createElement('p');
      line.className = 'param-limit-note';
      line.id = id;
      place.appendChild(line);
    }
    line.textContent = note;
    announceImmediate(`${name}: ${note}`, { source: 'limits' });
  } else {
    line?.remove();
  }
  if (described.length > 0) {
    box.setAttribute('aria-describedby', described.join(' '));
  } else {
    box.removeAttribute('aria-describedby');
  }
  if (note) tieNoteOnceLeft(box, line);
}

/**
 * Set whether parameter limits are unlocked
 * @param {boolean} unlocked - Whether limits should be unlocked
 */
export function setLimitsUnlocked(unlocked) {
  limitsUnlocked = unlocked;

  // Update all numeric inputs to reflect the new state
  document.querySelectorAll('.param-control').forEach((control) => {
    const paramName = control.dataset.paramName;
    if (!paramName) return;

    const limits = originalParameterLimits[paramName];
    if (!limits) return;

    // Update range inputs
    const rangeInput = control.querySelector('input[type="range"]');
    if (rangeInput) {
      if (unlocked) {
        // Expand limits significantly
        const range = limits.max - limits.min;
        rangeInput.min = limits.min - range;
        rangeInput.max = limits.max + range;
        control.classList.add('limits-unlocked');
      } else {
        // Restore original limits
        rangeInput.min = limits.min;
        rangeInput.max = limits.max;
        control.classList.remove('limits-unlocked');
      }
    }

    // Update number inputs (including slider spinboxes)
    const numberInputs = control.querySelectorAll('input[type="number"]');
    numberInputs.forEach((numberInput) => {
      if (unlocked) {
        numberInput.removeAttribute('min');
        numberInput.removeAttribute('max');
        control.classList.add('limits-unlocked');
      } else {
        if (limits.min !== undefined) numberInput.min = limits.min;
        if (limits.max !== undefined) numberInput.max = limits.max;
        control.classList.remove('limits-unlocked');
        // A value that went past its limit is held to it again.
        if (
          numberInput.validity.rangeUnderflow ||
          numberInput.validity.rangeOverflow
        ) {
          numberInput.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }
    });
  });
}

/**
 * Check if limits are currently unlocked
 * @returns {boolean}
 */
export function areLimitsUnlocked() {
  return limitsUnlocked;
}

/**
 * Get default value for a parameter
 * @param {string} paramName - Parameter name
 * @returns {*} Default value or undefined
 */
export function getDefaultValue(paramName) {
  return defaultParameterValues[paramName];
}

/**
 * Get all default values
 * @returns {Object} Map of parameter names to default values
 */
export function getAllDefaults() {
  return { ...defaultParameterValues };
}

/**
 * Clear the parameter search filter (if active)
 */
export function clearParameterSearch() {
  const searchInput = document.getElementById('paramSearchInput');
  if (!searchInput) return;
  if (!searchInput.value) return;
  searchInput.value = '';
  // Trigger the existing input handler which calls filterParameters()
  searchInput.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Attempt to locate a parameter control by paramName or by label text.
 * @param {string} paramName - Parameter name (key)
 * @param {string|null} labelHint - Optional label text from backend errors
 * @returns {HTMLElement|null}
 */
function findParamControl(paramName, labelHint = null) {
  if (paramName) {
    const direct = document.querySelector(
      `.param-control[data-param-name="${paramName}"]`
    );
    if (direct) return direct;
  }

  // Fallback: try to match by label text in metadata (more reliable than DOM text).
  if (labelHint) {
    const hint = String(labelHint).trim().toLowerCase();
    for (const [name, meta] of Object.entries(parameterMetadata || {})) {
      const lbl = String(meta?.label || '')
        .trim()
        .toLowerCase();
      // A hint can be the tile's label or the parameter name itself, because a
      // labeled dial does not show its name anywhere.
      const spacedName = name.replace(/_/g, ' ').toLowerCase();
      if ((lbl && lbl === hint) || spacedName === hint) {
        const byLabel = document.querySelector(
          `.param-control[data-param-name="${name}"]`
        );
        if (byLabel) return byLabel;
      }
    }
  }

  return null;
}

/**
 * Locate a parameter key in the UI without side effects (no scrolling/focus).
 * @param {string} paramName - Parameter name (key guess)
 * @param {Object} options
 * @param {string|null} options.labelHint - Optional label text for fallback lookup
 * @returns {string|null} The found parameter key (data-param-name), or null
 */
export function locateParameterKey(paramName, options = {}) {
  const { labelHint = null } = options;
  const control = findParamControl(paramName, labelHint);
  return control?.dataset?.paramName || null;
}

/**
 * Focus and visually highlight a parameter control in the UI.
 * If the target is hidden due to a dependency, focus the dependency toggle instead.
 *
 * @param {string} paramName - Parameter name to focus (key)
 * @param {Object} options
 * @param {string|null} options.labelHint - Optional label text for fallback lookup
 * @param {number} options.highlightMs - How long to keep highlight class
 * @returns {{focusedParam: string|null, found: boolean}}
 */
export function focusParameter(paramName, options = {}) {
  const { labelHint = null, highlightMs = 4500 } = options;
  clearParameterSearch();

  const control = findParamControl(paramName, labelHint);
  if (!control) return { focusedParam: null, found: false };

  // If hidden by dependency, focus the dependency controller instead.
  const isHiddenByDependency = control.getAttribute('aria-hidden') === 'true';
  if (isHiddenByDependency) {
    const dependsOn = control.dataset.depends;
    if (dependsOn) {
      const dep = findParamControl(dependsOn, null);
      if (dep) {
        dep.scrollIntoView({ behavior: 'smooth', block: 'center' });
        dep.classList.add('param-highlight');
        const depInput = dep.querySelector('input, select, textarea, button');
        if (depInput) depInput.focus();
        window.setTimeout(() => dep.classList.remove('param-highlight'), 2500);
        announceChange(
          `This option is hidden. Change ${formatParamName(dependsOn)} first.`
        );
        return { focusedParam: dependsOn, found: true };
      }
    }
  }

  // Expand containing group if applicable
  const group = control.closest('.param-group');
  if (group) group.open = true;

  control.scrollIntoView({ behavior: 'smooth', block: 'center' });
  control.classList.add('param-highlight');
  const input = control.querySelector('input, select, textarea, button');
  if (input) input.focus();

  window.setTimeout(() => {
    control.classList.remove('param-highlight');
  }, highlightMs);

  announceChange(`Highlighted ${formatParamName(paramName)}`);
  return { focusedParam: paramName, found: true };
}

/**
 * Set a parameter value via its UI control (and dispatch change events).
 * Intended for guided fixes (e.g., toggles required by the model).
 *
 * @param {string} paramName
 * @param {string|number|boolean} value
 * @returns {boolean} true if set successfully
 */
export function setParameterValue(paramName, value) {
  const control = findParamControl(paramName, null);
  if (!control) return false;

  const input = control.querySelector('input, select, textarea');
  if (!input) return false;

  settingByProgram = true;
  try {
    setControlValue(control, input, value);
  } finally {
    settingByProgram = false;
  }

  currentParameterValues[paramName] = String(value);
  return true;
}

function setControlValue(control, input, value) {
  if (input.type === 'checkbox') {
    const strVal = String(value).toLowerCase();
    input.checked = strVal === 'yes' || strVal === 'true' || value === true;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  } else if (input.tagName === 'SELECT') {
    input.value = String(value);
    input.dispatchEvent(new Event('change', { bubbles: true }));
  } else if (input.type === 'range') {
    input.value = String(value);
    // Also update paired spinbox if present
    const spinbox = control.querySelector('.slider-spinbox');
    if (spinbox) {
      spinbox.value = String(value);
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
  } else {
    input.value = String(value);
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

/**
 * Reset a single parameter to its default value
 * @param {string} paramName - Parameter name to reset
 * @param {Function} onChange - Callback to notify of change
 * @returns {*} The default value, or undefined if not found
 */
export function resetParameter(paramName, onChange) {
  const defaultValue = defaultParameterValues[paramName];
  if (defaultValue === undefined) return undefined;

  // Find the control and update it
  const control = document.querySelector(
    `.param-control[data-param-name="${paramName}"]`
  );
  if (!control) return defaultValue;

  // Update the input element
  const input = control.querySelector('input, select');
  if (input) {
    if (input.type === 'checkbox') {
      const strVal = String(defaultValue).toLowerCase();
      input.checked = strVal === 'yes' || strVal === 'true';
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (input.type === 'range') {
      input.value = defaultValue;
      // Also update paired spinbox if present
      const spinbox = control.querySelector('.slider-spinbox');
      if (spinbox) {
        spinbox.value = defaultValue;
      }
      input.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      input.value = defaultValue;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  // Update current values
  currentParameterValues[paramName] = defaultValue;

  // Notify onChange
  if (onChange) {
    onChange({ ...currentParameterValues });
  }

  return defaultValue;
}

/** What each setting that waits for another one waits for, by its control. */
const controlDependencies = new WeakMap();

const conditionsOf = (dependency) => [dependency, ...(dependency.or || [])];

/**
 * Check if one of a dependency's conditions is met
 * @param {Object} dependency - Dependency object with parameter, operator,
 *   value, and any further conditions in `or`
 * @param {Object} currentParams - Current parameter values
 * @returns {boolean} True if dependency is met (parameter should be visible)
 */
function checkDependency(dependency, currentParams) {
  if (!dependency) return true;

  return conditionsOf(dependency).some(({ parameter, operator, value }) => {
    const same = String(currentParams[parameter] ?? '') === value;
    return operator === '!=' ? !same : same;
  });
}

/**
 * Say in one sentence which settings came or went.
 * @param {string[]} names - The settings' names as they are shown
 * @param {'visible'|'hidden'} state
 */
function visibilitySentence(names, state) {
  if (names.length === 0) return '';
  if (names.length > 3) return `${names.length} settings are now ${state}`;
  const last = names[names.length - 1];
  const list =
    names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${last}` : last;
  return `${list} ${names.length > 1 ? 'are' : 'is'} now ${state}`;
}

/**
 * A group is on screen while one of its settings is. The jump list leaves out
 * a group whose settings all wait for another one.
 */
function refreshGroupVisibility() {
  const jumpSelect = document.getElementById('paramJumpSelect');
  const waits = (control) => control.getAttribute('aria-hidden') === 'true';

  document.querySelectorAll('.param-group').forEach((group) => {
    const controls = [...group.querySelectorAll('.param-control')];
    group.classList.toggle(
      'search-empty',
      !controls.some((c) => !waits(c) && !c.classList.contains('search-hidden'))
    );

    const option = [...(jumpSelect?.options || [])].find(
      (o) => o.value === group.dataset.groupId
    );
    if (option) {
      option.hidden = controls.length > 0 && controls.every(waits);
      option.disabled = option.hidden;
    }
  });
}

function showControl(control) {
  control.classList.remove('hidden');
  control.setAttribute('aria-hidden', 'false');

  // Re-enable inputs for accessibility
  const inputs = control.querySelectorAll('input, select, textarea');
  inputs.forEach((input) => input.removeAttribute('tabindex'));
}

function hideControl(control) {
  control.classList.add('hidden');
  control.setAttribute('aria-hidden', 'true');

  // Move focus to a visible element if the hidden control was focused
  if (control.contains(document.activeElement)) {
    // Find next visible sibling or parent summary
    const group = control.closest('.param-group');
    const nextVisible = control.nextElementSibling?.matches(':not(.hidden)')
      ? control.nextElementSibling
      : group?.querySelector('summary');
    if (nextVisible) {
      const focusable =
        nextVisible.querySelector('input, select, textarea, button') ||
        nextVisible;
      focusable.focus();
    }
  }

  // Remove from tab order when hidden
  const inputs = control.querySelectorAll('input, select, textarea');
  inputs.forEach((input) => input.setAttribute('tabindex', '-1'));
}

// The settings a project's panel writes by itself.
let panelWritten = new Set();

/**
 * Leave out of the Customizer what a project's panel writes: the panel has
 * the controls for it, and what is typed here would be written over or stop
 * the model. The values stay. An empty list shows the settings again.
 * @param {string[]} names - Parameter names
 */
export function setPanelWritten(names) {
  const before = panelWritten;
  panelWritten = new Set(names);
  for (const control of document.querySelectorAll('.param-control')) {
    const name = control.dataset.paramName;
    if (panelWritten.has(name)) {
      hideControl(control);
    } else if (before.has(name)) {
      const dependency = controlDependencies.get(control);
      if (!dependency || checkDependency(dependency, currentParameterValues))
        showControl(control);
    }
  }
  refreshGroupVisibility();
}

/**
 * Update visibility of dependent parameters
 * @param {string} changedParam - Name of the parameter that changed
 * @param {*} newValue - New value of the changed parameter
 */
export function updateDependentParameters(changedParam, newValue) {
  // Update stored values
  currentParameterValues[changedParam] = newValue;

  // Find all parameters that depend on changedParam
  const allControls = document.querySelectorAll('.param-control[data-depends]');
  const shown = [];
  const hidden = [];

  allControls.forEach((control) => {
    const dependency = controlDependencies.get(control);
    if (!dependency || panelWritten.has(control.dataset.paramName)) return;

    if (conditionsOf(dependency).some((c) => c.parameter === changedParam)) {
      const shouldShow = checkDependency(dependency, currentParameterValues);
      const isShown = control.getAttribute('aria-hidden') !== 'true';
      if (shouldShow === isShown) return;

      const paramName = control.dataset.paramName;

      if (shouldShow) {
        showControl(control);
        shown.push(formatParamName(paramName));
      } else {
        hideControl(control);
        hidden.push(formatParamName(paramName));
      }
    }
  });

  if (shown.length === 0 && hidden.length === 0) return;
  refreshGroupVisibility();
  announceChange(
    [visibilitySentence(shown, 'visible'), visibilitySentence(hidden, 'hidden')]
      .filter(Boolean)
      .join('. ')
  );
}

/**
 * Apply dependency attributes and initial visibility to a parameter control
 * @param {HTMLElement} container - The parameter control container
 * @param {Object} param - Parameter definition with optional dependency
 * @param {Object} currentParams - Current parameter values for dependency checking
 */
function applyDependency(container, param, currentParams) {
  if (!param.dependency) return;

  container.dataset.paramName = param.name;
  container.dataset.depends = param.dependency.parameter;
  controlDependencies.set(container, param.dependency);

  // Check if dependency is met and set initial visibility
  if (!checkDependency(param.dependency, currentParams)) {
    container.classList.add('hidden');
    container.setAttribute('aria-hidden', 'true');

    // Remove from tab order when hidden
    const inputs = container.querySelectorAll('input, select, textarea');
    inputs.forEach((input) => input.setAttribute('tabindex', '-1'));
  }
}

/**
 * Create a help tooltip button
 * WCAG 2.2 compliant: aria-describedby links trigger to tooltip,
 * tooltip shows on focus as well as click
 * @param {Object} param - Parameter definition
 * @returns {HTMLElement|null} Help button element with tooltip
 */
function createHelpTooltip(param) {
  if (!param.description) return null;

  const wrapper = document.createElement('div');
  wrapper.className = 'param-help-wrapper';

  const tooltipId = `tooltip-${param.name.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

  const button = document.createElement('button');
  button.className = 'param-help-button';
  button.type = 'button';
  button.setAttribute('aria-label', `Help for ${formatParamName(param)}`);
  button.setAttribute('aria-expanded', 'false');
  // WCAG: Link trigger to tooltip content for SR announcement
  button.setAttribute('aria-describedby', tooltipId);
  button.innerHTML = '?';

  const tooltip = document.createElement('div');
  tooltip.className = 'param-tooltip';
  tooltip.setAttribute('role', 'tooltip');
  tooltip.id = tooltipId;
  tooltip.textContent = param.description;
  tooltip.style.display = 'none';
  // Ensure tooltip is not in tab order
  tooltip.setAttribute('tabindex', '-1');

  // Show tooltip helper
  const showTooltip = () => {
    // Hide all other tooltips first
    document.querySelectorAll('.param-tooltip').forEach((t) => {
      if (t !== tooltip) {
        t.style.display = 'none';
      }
    });
    document.querySelectorAll('.param-help-button').forEach((b) => {
      if (b !== button) {
        b.setAttribute('aria-expanded', 'false');
      }
    });

    tooltip.style.display = 'block';
    button.setAttribute('aria-expanded', 'true');
  };

  // Hide tooltip helper
  const hideTooltip = () => {
    tooltip.style.display = 'none';
    button.setAttribute('aria-expanded', 'false');
  };

  // A pointer press focuses the button before its click: if the focus opened
  // the tip, the click would close it again at once. So during a press the
  // click alone decides; focus from the keyboard still opens it.
  let pointerPress = false;
  button.addEventListener('pointerdown', () => {
    pointerPress = true;
  });

  // Toggle tooltip on click
  button.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    pointerPress = false;

    const isVisible = tooltip.style.display === 'block';
    if (isVisible) {
      hideTooltip();
    } else {
      showTooltip();
    }
  });

  // Show tooltip on focus (WCAG: keyboard accessible)
  button.addEventListener('focus', () => {
    if (!pointerPress) showTooltip();
  });

  // Hide tooltip on blur
  button.addEventListener('blur', () => {
    pointerPress = false;
    // Small delay to allow click on tooltip if needed
    setTimeout(() => {
      if (!wrapper.contains(document.activeElement)) {
        hideTooltip();
      }
    }, 100);
  });

  // Keyboard support: Escape to close
  button.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && tooltip.style.display === 'block') {
      e.preventDefault();
      hideTooltip();
      button.focus();
    }
  });

  wrapper.appendChild(button);
  wrapper.appendChild(tooltip);

  return wrapper;
}

// Close all tooltips when clicking outside
document.addEventListener('click', (e) => {
  if (!e.target.closest('.param-help-wrapper')) {
    document.querySelectorAll('.param-tooltip').forEach((t) => {
      t.style.display = 'none';
    });
    document.querySelectorAll('.param-help-button').forEach((b) => {
      b.setAttribute('aria-expanded', 'false');
    });
  }
});

// Global Escape key handler to close all tooltips
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const visibleTooltips = document.querySelectorAll(
      '.param-tooltip[style*="display: block"]'
    );
    if (visibleTooltips.length > 0) {
      e.preventDefault();
      document.querySelectorAll('.param-tooltip').forEach((t) => {
        t.style.display = 'none';
      });
      document.querySelectorAll('.param-help-button').forEach((b) => {
        b.setAttribute('aria-expanded', 'false');
      });
    }
  }
});

/**
 * Initialize parameter search functionality
 * Call this after rendering the parameter UI
 */
export function initParameterSearch() {
  const searchInput = document.getElementById('paramSearchInput');
  const clearBtn = document.getElementById('clearParamSearchBtn');
  const jumpSelect = document.getElementById('paramJumpSelect');
  const showAllBtn = document.getElementById('showAllParamsBtn');

  if (!searchInput) return;

  // Search input handler
  searchInput.addEventListener('input', (e) => {
    const query = e.target.value.trim().toLowerCase();
    filterParameters(query);

    // Show/hide clear button
    if (clearBtn) {
      clearBtn.classList.toggle('hidden', !query);
    }
  });

  // Clear button handler
  if (clearBtn) {
    clearBtn.addEventListener('click', () => {
      searchInput.value = '';
      filterParameters('');
      clearBtn.classList.add('hidden');
      searchInput.focus();
    });
  }

  // Jump to group handler
  if (jumpSelect) {
    jumpSelect.addEventListener('change', (e) => {
      const groupId = e.target.value;
      if (!groupId) return;

      const groupElement = document.querySelector(
        `.param-group[data-group-id="${groupId}"]`
      );
      if (groupElement) {
        // The jump list offers every group, including ones the starter
        // wall is hiding. Jumping to one has to bring it back, or the jump
        // lands on nothing.
        if (groupElement.classList.contains('starter-empty')) {
          setStarterViewExpanded(
            document.getElementById('parametersContainer'),
            true,
            { announce: false }
          );
        }
        // Expand the group if collapsed
        groupElement.open = true;
        // Scroll into view
        groupElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
        // Focus the group summary
        const summary = groupElement.querySelector('summary');
        if (summary) summary.focus();
        // Announce for screen readers
        announceChange(
          `Jumped to ${groupElement.querySelector('summary')?.textContent || groupId} group`
        );
      }
      // Reset select
      jumpSelect.value = '';
    });
  }

  // Show all button handler
  if (showAllBtn) {
    showAllBtn.addEventListener('click', () => {
      searchInput.value = '';
      filterParameters('');
      if (clearBtn) clearBtn.classList.add('hidden');
      searchInput.focus();
    });
  }
}

/**
 * Filter parameters by search query
 * @param {string} query - Search query (lowercase)
 */
// Each group's open state from before the first keystroke of a search, so
// that clearing the search gives the groups back as the person had them.
let groupStateBeforeSearch = null;

function filterParameters(query) {
  const groupsNow = document.querySelectorAll('.param-group');
  if (query && groupStateBeforeSearch === null) {
    groupStateBeforeSearch = new Map(
      [...groupsNow].map((group) => [group, group.open])
    );
  }
  if (!query && groupStateBeforeSearch !== null) {
    for (const [group, wasOpen] of groupStateBeforeSearch) {
      if (group.isConnected) group.open = wasOpen;
    }
    groupStateBeforeSearch = null;
  }
  // A search that cannot find a parameter the design HAS is a lie, and
  // the starter wall would make it one. Searching drops the wall and says so.
  // It stays down afterwards: raising it again under someone who just went
  // looking for something would be worse than leaving it open.
  if (query) {
    const container = document.getElementById('parametersContainer');
    if (isStarterViewActive(container)) {
      setStarterViewExpanded(container, true, { announce: true });
    }
  }

  const paramControls = document.querySelectorAll(
    '.param-control[data-param-name]'
  );
  const paramGroups = document.querySelectorAll('.param-group');
  const filterStats = document.getElementById('paramFilterStats');
  const filterCount = document.getElementById('paramFilterCount');

  let visibleCount = 0;
  const totalCount = paramControls.length;

  paramControls.forEach((control) => {
    const paramName = control.dataset.paramName;
    const metadata = parameterMetadata[paramName] || {};

    // Skip if already hidden by dependency
    const isHiddenByDependency = control.getAttribute('aria-hidden') === 'true';

    if (!query) {
      // No search - show all (unless hidden by dependency)
      control.classList.remove('search-hidden');
      if (!isHiddenByDependency) visibleCount++;
    } else {
      // Check if parameter matches search
      const searchableText = [
        paramName.toLowerCase().replace(/_/g, ' '),
        (metadata.label || '').toLowerCase(),
        (metadata.description || '').toLowerCase(),
        (metadata.group || '').toLowerCase(),
      ].join(' ');

      const matches = searchableText.includes(query);
      control.classList.toggle('search-hidden', !matches);

      if (matches && !isHiddenByDependency) visibleCount++;
    }
  });

  refreshGroupVisibility();

  // Auto-expand groups with matches when searching
  if (query) {
    paramGroups.forEach((group) => {
      if (!group.classList.contains('search-empty')) group.open = true;
    });
  }

  // Update filter stats display
  if (filterStats && filterCount) {
    if (query) {
      filterStats.classList.remove('hidden');
      filterCount.textContent = visibleCount;
      announceChange(`${visibleCount} of ${totalCount} parameters shown`);
    } else {
      filterStats.classList.add('hidden');
    }
  }
}

/**
 * Classify whether a parameter group belongs to the Simple tier.
 *
 * Classification heuristic (works for ANY .scad file):
 *   1. Annotation override: if group.annotation === 'advanced', return false
 *   2. Mounting-keyword rule: groups whose names contain mounting terms are Advanced
 *   3. Threshold: if <= 7 groups total, all are Simple
 *   4. First 7 groups (by document order) are Simple; rest are Advanced
 *
 * @param {Object} group - Group definition with id, label, annotation, etc.
 * @param {Array} allGroups - All groups in sort order
 * @param {number} index - This group's index in allGroups
 * @returns {boolean} true if the group belongs to the Simple tier
 */
export function isSimpleGroup(group, allGroups, index) {
  // 1. Explicit annotation overrides everything
  if (group.annotation === 'advanced') return false;

  // 2. Mounting-keyword groups default to Advanced
  const mountingKeywords = /velcro|clip|post|shelf|tab|strap/i;
  if (mountingKeywords.test(group.label)) return false;

  // 3. Threshold: if <= 7 groups total, all are Simple
  if (allGroups.length <= 7) return true;

  // 4. First 7 groups (by document order) are Simple
  return index < 7;
}

/**
 * Populate the jump-to-group dropdown with all groups.
 * @param {Array} groups - Array of group definitions
 */
export function populateGroupJumpSelect(groups) {
  const jumpSelect = document.getElementById('paramJumpSelect');
  if (!jumpSelect) return;

  // Clear existing options (keep placeholder)
  jumpSelect.innerHTML = '<option value="">Jump to group...</option>';

  // Add options for each group
  groups.forEach((group) => {
    const option = document.createElement('option');
    option.value = group.id;
    option.textContent = group.label;
    jumpSelect.appendChild(option);
  });
  refreshGroupVisibility();
}

/**
 * Get count of modified parameters (different from defaults)
 * @returns {number} Count of modified parameters
 */
export function getModifiedParameterCount() {
  let count = 0;
  for (const [name, value] of Object.entries(currentParameterValues)) {
    if (String(value) !== String(defaultParameterValues[name])) {
      count++;
    }
  }
  return count;
}

/**
 * How many characters a parameter's longest value needs in its number box:
 * its minimum, maximum and default written at the decimals its step uses, a
 * sign where the range goes below zero, and the wider range when limits are
 * unlocked. The box is sized to this, so the slider beside it keeps the rest
 * of the row.
 * @param {{minimum?: number, maximum?: number, default?: number|string, step?: number|string}} param
 * @param {{unlocked?: boolean}} [options]
 * @returns {number} characters, at least 2
 */
export function numberBoxChars(param, { unlocked = false } = {}) {
  const decimalsOf = (v) => {
    const s = String(v ?? '');
    const dot = s.indexOf('.');
    return dot < 0 ? 0 : s.length - dot - 1;
  };
  const min = Number(param.minimum);
  const max = Number(param.maximum);
  const values = [param.default, param.minimum, param.maximum]
    .map(Number)
    .filter(Number.isFinite);
  if (unlocked && Number.isFinite(min) && Number.isFinite(max)) {
    const span = max - min;
    values.push(min - span, max + span);
  }
  const decimals = Math.max(
    decimalsOf(param.step),
    decimalsOf(param.default),
    decimalsOf(param.minimum),
    decimalsOf(param.maximum)
  );
  const longest = values.reduce(
    (most, v) => Math.max(most, v.toFixed(decimals).length),
    0
  );
  return Math.max(2, longest);
}

/**
 * Create a range slider control with editable spinbox
 * Users need to enter precise pixel values (0-10000 range)
 * Sliders alone make it impossible to enter discrete values accurately.
 * @param {Object} param - Parameter definition
 * @param {Function} onChange - Change handler
 * @returns {HTMLElement} Control element
 */
function createSliderControl(param, onChange) {
  const container = document.createElement('div');
  container.className = 'param-control';
  container.dataset.paramName = param.name;

  // Store original limits for unlock functionality
  originalParameterLimits[param.name] = {
    min: param.minimum,
    max: param.maximum,
    step: param.step || 1,
  };

  // Label container with help tooltip and reset button
  const labelContainer = createLabelContainer(param, {
    includeResetButton: true,
    onChange,
  });
  container.appendChild(labelContainer);

  const sliderContainer = document.createElement('div');
  sliderContainer.className = 'slider-container';

  const input = document.createElement('input');
  input.type = 'range';
  input.id = `param-${param.name}`;
  input.min = limitsUnlocked
    ? param.minimum - (param.maximum - param.minimum)
    : param.minimum;
  input.max = limitsUnlocked
    ? param.maximum + (param.maximum - param.minimum)
    : param.maximum;
  input.step = param.step || 1;
  input.value = param.default;
  // No aria-value* here: they win over the value and range the browser reports
  // for a slider by itself, and a screen reader then hears the first ones for
  // good.
  input.setAttribute('aria-label', `${formatParamName(param)} slider`);

  // Create editable spinbox for precise value entry
  const spinbox = document.createElement('input');
  spinbox.type = 'number';
  spinbox.id = `param-${param.name}-spinbox`;
  spinbox.className = 'slider-spinbox';
  spinbox.min = limitsUnlocked ? '' : param.minimum;
  spinbox.max = limitsUnlocked ? '' : param.maximum;
  // Spinbox step is INDEPENDENT of slider step (desktop OpenSCAD parity)
  // For integers: step=1 so user can type any whole number (e.g., 1234 for [0:50:10000])
  // For floats: step="any" so user can type precise decimal values (e.g., 3.14 for [0:0.5:10])
  spinbox.step = param.type === 'integer' ? 1 : 'any';
  spinbox.value = param.default;
  spinbox.style.setProperty(
    '--value-chars',
    String(numberBoxChars(param, { unlocked: limitsUnlocked }))
  );
  spinbox.setAttribute(
    'inputmode',
    param.type === 'integer' ? 'numeric' : 'decimal'
  );
  spinbox.setAttribute(
    'aria-label',
    `${formatParamName(param)} value${param.unit ? ' in ' + param.unit : ''}, editable`
  );
  // Link slider and spinbox for screen readers
  spinbox.setAttribute('aria-describedby', `param-${param.name}`);

  // Display value with unit if available
  const formatValueWithUnit = (val) => {
    return param.unit ? `${val} ${param.unit}` : val;
  };

  // Unit label (display only, not editable)
  const unitLabel = param.unit
    ? (() => {
        const span = document.createElement('span');
        span.className = 'slider-unit';
        span.textContent = param.unit;
        span.setAttribute('aria-hidden', 'true');
        return span;
      })()
    : null;

  // The value in use, which an emptied box goes back to.
  let current = param.default;

  // Shared update logic
  const updateValue = (value, source) => {
    const parsedValue =
      param.type === 'integer' ? parseInt(value) : parseFloat(value);

    if (isNaN(parsedValue)) return;

    // Update both controls bidirectionally
    if (source !== 'slider') {
      input.value = parsedValue;
    }
    if (source !== 'spinbox') {
      spinbox.value = parsedValue;
    }

    // Check if value is out of original range
    const limits = originalParameterLimits[param.name];
    if (limits && (parsedValue < limits.min || parsedValue > limits.max)) {
      container.classList.add('out-of-range');
    } else {
      container.classList.remove('out-of-range');
    }

    // Update reset button state
    updateResetButtonState(param.name, parsedValue);

    return parsedValue;
  };

  // Slider input event - updates spinbox in real-time
  input.addEventListener('input', (e) => {
    const value = updateValue(e.target.value, 'slider');
    if (value !== undefined) {
      current = value;
      showLimitNote(container, spinbox, formatParamName(param), '');
      onChange(param.name, value);
    }
  });

  // Spinbox input event - updates slider in real-time for visual feedback
  spinbox.addEventListener('input', (e) => {
    updateValue(e.target.value, 'spinbox');
    // Don't trigger onChange on every keystroke - wait for change event
  });

  // Spinbox change event - triggers preview update (on Enter or blur)
  spinbox.addEventListener('change', () => {
    const { value, note, kept } = holdTypedNumber(
      param,
      spinbox.value,
      current
    );
    current = value;
    spinbox.value = value;
    updateValue(value, 'spinbox');
    showLimitNote(container, spinbox, formatParamName(param), note);
    if (!kept) onChange(param.name, value);
  });

  // Independent spinbox step for keyboard/wheel interactions
  // Uses 1 for integers, 0.1 for floats (not the slider's coarse step)
  const spinboxStep = param.type === 'integer' ? 1 : 0.1;

  // Keyboard enhancements for spinbox
  spinbox.addEventListener('keydown', (e) => {
    const currentVal = parseFloat(spinbox.value) || 0;

    // Shift+Arrow for 10x step increment (power user feature)
    if (e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const multiplier = e.key === 'ArrowUp' ? 10 : -10;
      const newValue = currentVal + spinboxStep * multiplier;

      // Respect limits unless unlocked
      const limits = originalParameterLimits[param.name];
      if (!limitsUnlocked && limits) {
        if (newValue < limits.min || newValue > limits.max) return;
      }

      spinbox.value = newValue;
      spinbox.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });

  // Wheel event handler for spinbox (desktop OpenSCAD parity: scroll wheel changes value)
  spinbox.addEventListener(
    'wheel',
    (e) => {
      // Only handle wheel when spinbox is focused (don't hijack page scroll)
      if (document.activeElement !== spinbox) return;
      e.preventDefault();

      const currentVal = parseFloat(spinbox.value) || 0;
      // Shift+wheel for 10x step (matching Shift+Arrow behavior)
      const effectiveStep = e.shiftKey ? spinboxStep * 10 : spinboxStep;
      const direction = e.deltaY < 0 ? 1 : -1; // Scroll up = increment
      const newValue = currentVal + effectiveStep * direction;

      // Respect limits unless unlocked
      const limits = originalParameterLimits[param.name];
      if (!limitsUnlocked && limits) {
        if (newValue < limits.min || newValue > limits.max) return;
      }

      spinbox.value =
        param.type === 'integer' ? Math.round(newValue) : newValue;
      spinbox.dispatchEvent(new Event('change', { bubbles: true }));
    },
    { passive: false }
  );

  sliderContainer.appendChild(input);
  sliderContainer.appendChild(spinbox);
  if (unitLabel) {
    sliderContainer.appendChild(unitLabel);
  }

  // Show original default value hint (COGA: reduce memory load)
  // Use stored original default, not the current/effective value
  const originalDefault = defaultParameterValues[param.name];
  if (originalDefault !== undefined) {
    const defaultHint = document.createElement('span');
    defaultHint.className = 'param-default-value';
    defaultHint.textContent = formatValueWithUnit(originalDefault);
    defaultHint.setAttribute(
      'title',
      `Default: ${formatValueWithUnit(originalDefault)}`
    );
    sliderContainer.appendChild(defaultHint);
  }

  container.appendChild(sliderContainer);

  // Apply limits-unlocked class if needed
  if (limitsUnlocked) {
    container.classList.add('limits-unlocked');
  }

  return container;
}

/**
 * Create a parameter reset button
 * @param {Object} param - Parameter definition
 * @returns {HTMLElement} Reset button element
 */
function createParameterResetButton(param) {
  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'param-reset-btn';
  resetBtn.textContent = RESET_GLYPH;
  resetBtn.title = `Reset ${formatParamName(param)} to default`;
  resetBtn.setAttribute(
    'aria-label',
    `Reset ${formatParamName(param)} to default value`
  );
  resetBtn.dataset.paramName = param.name;

  resetBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    // The control reports the change itself, as for any other.
    resetParameter(param.name);
  });

  return resetBtn;
}

/**
 * Update reset button state based on current value
 * @param {string} paramName - Parameter name
 * @param {*} currentValue - Current value
 */
function updateResetButtonState(paramName, currentValue) {
  const defaultValue = defaultParameterValues[paramName];
  const resetBtn = document.querySelector(
    `.param-reset-btn[data-param-name="${paramName}"]`
  );

  if (resetBtn) {
    // Compare values (handle type coercion)
    const isModified = String(currentValue) !== String(defaultValue);
    resetBtn.classList.toggle('modified', isModified);
  }
}

/**
 * Create a number input control
 * @param {Object} param - Parameter definition
 * @param {Function} onChange - Change handler
 * @returns {HTMLElement} Control element
 */
function createNumberInput(param, onChange) {
  const container = document.createElement('div');
  container.className = 'param-control';
  container.dataset.paramName = param.name;

  // Store original limits for unlock functionality
  if (param.minimum !== undefined || param.maximum !== undefined) {
    originalParameterLimits[param.name] = {
      min: param.minimum,
      max: param.maximum,
      step: param.step,
    };
  }

  // Label container with help tooltip and reset button
  const labelContainer = createLabelContainer(param, {
    includeResetButton: true,
    onChange,
  });
  container.appendChild(labelContainer);

  // Create wrapper for input + unit
  const inputContainer = document.createElement('div');
  inputContainer.className = 'number-input-container';

  const input = document.createElement('input');
  input.type = 'number';
  input.id = `param-${param.name}`;
  input.value = param.default;
  input.style.setProperty(
    '--value-chars',
    String(numberBoxChars(param, { unlocked: limitsUnlocked }))
  );
  input.setAttribute(
    'aria-label',
    `Enter ${formatParamName(param)}${param.unit ? ' in ' + param.unit : ''}`
  );

  // Only apply limits if not unlocked
  if (!limitsUnlocked) {
    if (param.minimum !== undefined) {
      input.min = param.minimum;
      input.setAttribute('aria-valuemin', param.minimum);
    }
    if (param.maximum !== undefined) {
      input.max = param.maximum;
      input.setAttribute('aria-valuemax', param.maximum);
    }
  }
  if (param.step !== undefined) input.step = param.step;

  // The value in use, which an emptied box goes back to.
  let current = param.default;

  input.addEventListener('change', () => {
    const { value, note, kept } = holdTypedNumber(param, input.value, current);
    current = value;
    input.value = value;
    showLimitNote(container, input, formatParamName(param), note);

    // Check if value is out of original range
    const limits = originalParameterLimits[param.name];
    if (
      limits &&
      ((limits.min !== undefined && value < limits.min) ||
        (limits.max !== undefined && value > limits.max))
    ) {
      container.classList.add('out-of-range');
    } else {
      container.classList.remove('out-of-range');
    }

    // Update reset button state
    updateResetButtonState(param.name, value);

    if (!kept) onChange(param.name, value);
  });

  inputContainer.appendChild(input);

  // Add unit label if present
  if (param.unit) {
    const unitLabel = document.createElement('span');
    unitLabel.className = 'unit-label';
    unitLabel.textContent = param.unit;
    unitLabel.setAttribute('aria-hidden', 'true'); // Decorative, already in aria-label
    inputContainer.appendChild(unitLabel);
  }

  // Show original default value hint (COGA: reduce memory load)
  const originalDefault = defaultParameterValues[param.name];
  if (originalDefault !== undefined) {
    const defaultHint = document.createElement('span');
    defaultHint.className = 'param-default-value';
    defaultHint.textContent = param.unit
      ? `${originalDefault} ${param.unit}`
      : String(originalDefault);
    defaultHint.setAttribute(
      'title',
      `Default: ${originalDefault}${param.unit ? ' ' + param.unit : ''}`
    );
    inputContainer.appendChild(defaultHint);
  }

  container.appendChild(inputContainer);

  // Apply limits-unlocked class if needed
  if (
    limitsUnlocked &&
    (param.minimum !== undefined || param.maximum !== undefined)
  ) {
    container.classList.add('limits-unlocked');
  }

  return container;
}

/**
 * Create a select dropdown control
 * @param {Object} param - Parameter definition
 * @param {Function} onChange - Change handler
 * @returns {HTMLElement} Control element
 */
function createSelectControl(param, onChange) {
  const container = document.createElement('div');
  container.className = 'param-control';
  container.dataset.paramName = param.name;

  // Label container with help tooltip
  const labelContainer = createLabelContainer(param);
  container.appendChild(labelContainer);

  const select = document.createElement('select');
  select.id = `param-${param.name}`;
  select.setAttribute('aria-label', `Select ${formatParamName(param)}`);

  param.enum.forEach((item) => {
    const option = document.createElement('option');
    // Support both new labeled format { value, label } and legacy string format
    const value = typeof item === 'object' ? item.value : item;
    const label = typeof item === 'object' ? item.label : item;

    option.value = value;
    option.textContent = label;

    // Check for selected - compare with string version of default
    const defaultStr = String(param.default);
    if (value === defaultStr || value === param.default) {
      option.selected = true;
    }
    select.appendChild(option);
  });

  select.addEventListener('change', (e) => {
    let value = e.target.value;
    if (param.type === 'integer') {
      const n = parseInt(value, 10);
      if (!isNaN(n)) value = n;
    } else if (param.type === 'number') {
      const n = parseFloat(value);
      if (!isNaN(n)) value = n;
    }
    onChange(param.name, value);
  });

  container.appendChild(select);

  return container;
}

/**
 * Create a toggle switch control
 * Supports both yes/no enums and true/false booleans
 * @param {Object} param - Parameter definition
 * @param {Function} onChange - Change handler
 * @returns {HTMLElement} Control element
 */
function createToggleControl(param, onChange) {
  const container = document.createElement('div');
  container.className = 'param-control';
  container.dataset.paramName = param.name;

  // Label container with help tooltip
  const labelContainer = createLabelContainer(param, { useLabel: false });
  container.appendChild(labelContainer);

  const toggleContainer = document.createElement('div');
  toggleContainer.className = 'toggle-switch';

  // Determine if this is a boolean (true/false) or yes/no toggle
  const isBoolean = param.type === 'boolean';
  const defaultStr = String(param.default).toLowerCase();
  const isChecked = isBoolean ? defaultStr === 'true' : defaultStr === 'yes';

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = `param-${param.name}`;
  input.setAttribute('role', 'switch');
  input.checked = isChecked;
  input.setAttribute('aria-label', `Toggle ${formatParamName(param)}`);
  input.setAttribute('aria-checked', String(isChecked));

  const label = document.createElement('label');
  label.htmlFor = `param-${param.name}`;
  label.className = 'toggle-label';
  label.textContent = formatParamName(param);

  input.addEventListener('change', (e) => {
    // Return appropriate value type based on parameter type
    const value = isBoolean
      ? e.target.checked
        ? 'true'
        : 'false'
      : e.target.checked
        ? 'yes'
        : 'no';
    input.setAttribute('aria-checked', String(e.target.checked));
    onChange(param.name, value);
  });

  toggleContainer.appendChild(input);
  toggleContainer.appendChild(label);

  container.appendChild(toggleContainer);

  return container;
}

/**
 * Create a text input control
 * @param {Object} param - Parameter definition
 * @param {Function} onChange - Change handler
 * @returns {HTMLElement} Control element
 */
function createTextInput(param, onChange) {
  const container = document.createElement('div');
  container.className = 'param-control';
  container.dataset.paramName = param.name;

  // Label container with help tooltip
  const labelContainer = createLabelContainer(param);
  container.appendChild(labelContainer);

  const input = document.createElement('input');
  input.type = 'text';
  input.id = `param-${param.name}`;
  input.value = param.default;
  input.setAttribute('aria-label', `Enter ${formatParamName(param)}`);

  // Apply maxLength if specified (OpenSCAD Customizer format: //8)
  if (param.maxLength && param.maxLength > 0) {
    input.maxLength = param.maxLength;
    input.setAttribute('aria-describedby', `${input.id}-hint`);

    // Add a hint about the character limit for accessibility
    const hint = document.createElement('span');
    hint.id = `${input.id}-hint`;
    hint.className = 'param-hint';
    hint.textContent = `(max ${param.maxLength} characters)`;
    labelContainer.appendChild(hint);
  }

  // A phone's keyboard may send no change event, so the value also applies
  // on Enter as a key press and on leaving the field: once per new value.
  // Enter during an input method's composition only confirms the characters.
  input.setAttribute('enterkeyhint', 'done');
  let applied = input.value;
  const apply = () => {
    if (input.value === applied) return;
    applied = input.value;
    onChange(param.name, input.value);
  };
  input.addEventListener('change', apply);
  input.addEventListener('blur', apply);
  input.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.keyCode === 13) && !e.isComposing) apply();
  });
  container.appendChild(input);

  const applyHint = document.createElement('span');
  applyHint.id = `${input.id}-apply-hint`;
  applyHint.className = 'param-hint';
  applyHint.textContent = 'Applies when you press Enter or leave the field';
  container.appendChild(applyHint);

  const describedBy = [input.getAttribute('aria-describedby'), applyHint.id]
    .filter(Boolean)
    .join(' ');
  input.setAttribute('aria-describedby', describedBy);

  return container;
}

/**
 * Create a color picker control
 * @param {Object} param - Parameter definition
 * @param {Function} onChange - Change handler
 * @returns {HTMLElement} Control element
 */
function createColorControl(param, onChange) {
  const container = document.createElement('div');
  container.className = 'param-control param-control--color';

  // Label container with help tooltip
  const labelContainer = createLabelContainer(param);
  container.appendChild(labelContainer);

  const colorContainer = document.createElement('div');
  colorContainer.className = 'color-picker-container';

  // Normalize color value to hex format
  let hexValue = param.default || '#FF0000';
  if (!hexValue.startsWith('#')) {
    hexValue = '#' + hexValue;
  }
  // Ensure it's 6 digits
  if (hexValue.length === 4) {
    // Convert #RGB to #RRGGBB
    hexValue =
      '#' +
      hexValue[1] +
      hexValue[1] +
      hexValue[2] +
      hexValue[2] +
      hexValue[3] +
      hexValue[3];
  }

  const colorInput = document.createElement('input');
  colorInput.type = 'color';
  colorInput.id = `param-${param.name}`;
  colorInput.value = hexValue;
  colorInput.className = 'color-picker';
  colorInput.setAttribute(
    'aria-label',
    `Select color for ${formatParamName(param)}`
  );

  const hexInput = document.createElement('input');
  hexInput.type = 'text';
  hexInput.className = 'color-hex-input';
  hexInput.value = hexValue.substring(1).toUpperCase(); // Remove # for display
  hexInput.placeholder = 'RRGGBB';
  hexInput.maxLength = 6;
  hexInput.setAttribute(
    'aria-label',
    `Hex color code for ${formatParamName(param)}`
  );

  const preview = document.createElement('div');
  preview.className = 'color-preview';
  preview.style.backgroundColor = hexValue;
  preview.setAttribute('role', 'img');
  preview.setAttribute('aria-label', `Color preview: ${hexValue}`);

  // Update on color picker change
  colorInput.addEventListener('input', (e) => {
    const hex = e.target.value;
    hexInput.value = hex.substring(1).toUpperCase();
    preview.style.backgroundColor = hex;
    preview.setAttribute('aria-label', `Color preview: ${hex}`);
    onChange(param.name, hex.substring(1)); // Store without #
  });

  // Update on hex input change
  hexInput.addEventListener('input', (e) => {
    const hex = e.target.value.toUpperCase().replace(/[^0-9A-F]/g, '');
    hexInput.value = hex;

    if (hex.length === 6) {
      const fullHex = '#' + hex;
      colorInput.value = fullHex;
      preview.style.backgroundColor = fullHex;
      preview.setAttribute('aria-label', `Color preview: ${fullHex}`);
      onChange(param.name, hex); // Store without #
    }
  });

  colorContainer.appendChild(preview);
  colorContainer.appendChild(colorInput);
  colorContainer.appendChild(hexInput);

  container.appendChild(colorContainer);

  return container;
}

/**
 * Create an accessible SVG gallery picker for file parameters with bundled options.
 * Implements WCAG listbox pattern with arrow key navigation and focus management.
 *
 * @param {Array<{file: string, label: string, url: string}>} options - Gallery entries
 * @param {Object} param - Parameter definition
 * @param {Function} onSelect - Called with file-like object when a design is selected
 * @returns {HTMLElement} Gallery container element
 */
function createSvgGallery(options, param, onSelect) {
  const gallery = document.createElement('div');
  gallery.className = 'svg-gallery';

  const heading = document.createElement('span');
  heading.className = 'svg-gallery-heading';
  heading.textContent = 'Choose a design';
  heading.id = `gallery-heading-${param.name}`;
  gallery.appendChild(heading);

  const listbox = document.createElement('div');
  listbox.className = 'svg-gallery-listbox';
  listbox.setAttribute('role', 'listbox');
  listbox.setAttribute('aria-labelledby', heading.id);
  listbox.setAttribute('tabindex', '0');

  let activeIndex = -1;

  function setActiveOption(index) {
    const items = listbox.querySelectorAll('[role="option"]');
    items.forEach((item, i) => setOptionChosen(item, i === index));
    listbox.removeAttribute('aria-activedescendant');
    if (items[index]) {
      listbox.setAttribute('aria-activedescendant', items[index].id);
      if (typeof items[index].scrollIntoView === 'function') {
        items[index].scrollIntoView({ block: 'nearest' });
      }
    }
    activeIndex = index;
  }

  function selectOption(index) {
    const opt = options[index];
    if (!opt) return null;
    setActiveOption(index);

    return (
      fetch(opt.url)
        .then((res) => {
          if (!res.ok) throw new Error(`Failed to fetch ${opt.file}`);
          return res.text();
        })
        // The file control reads the design as soon as it is chosen.
        .then((svgText) => loadSvgGeometry().then(() => svgText))
        .then((svgText) => {
          const toUse = isEnabled('svg_preparer')
            ? svgText
            : maybePrepareForOpenScad(svgText);
          const svgDataUrl = svgToDataUrl(toUse);
          announceChange(`Selected design: ${opt.label}`);
          onSelect(param.name, {
            name: opt.file.split('/').pop(),
            size: toUse.length,
            type: 'image/svg+xml',
            data: svgDataUrl,
            _rawSvg: svgText,
          });
        })
        .catch((err) => {
          console.error('[SvgGallery] fetch error:', err);
          announceChange(`Failed to load design: ${opt.label}`);
        })
    );
  }

  // The option the model shows as the gallery is built is marked. A file the
  // person chose is an upload when there is one of its name.
  const shown = currentParameterValues[param.name] ?? param.default;
  const matches = options
    .map((opt, i) => (designNameOf(opt.file) === designNameOf(shown) ? i : -1))
    .filter((i) => i >= 0);
  const shownIndex =
    (typeof shown === 'object' ? matches.at(-1) : matches[0]) ?? -1;

  options.forEach((opt, index) => {
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'svg-gallery-option';
    option.setAttribute('role', 'option');
    setOptionChosen(option, index === shownIndex);
    if (index === shownIndex) activeIndex = index;
    option.id = `gallery-${param.name}-${index}`;
    option.title = opt.label;

    const thumb = document.createElement('img');
    thumb.src = opt.url;
    thumb.alt = opt.label;
    thumb.className = 'svg-gallery-thumb';
    thumb.loading = 'lazy';
    thumb.setAttribute('aria-hidden', 'true');
    option.appendChild(thumb);

    const label = document.createElement('span');
    label.className = 'svg-gallery-label';
    label.textContent = opt.label;
    option.appendChild(label);

    option.addEventListener('click', () => selectOption(index));

    listbox.appendChild(option);
  });

  if (activeIndex >= 0) {
    listbox.setAttribute(
      'aria-activedescendant',
      `gallery-${param.name}-${activeIndex}`
    );
  }

  /**
   * Choose an option by its file name, as a press on it would: the file
   * control's door reads the model's default design this way.
   * @param {string} name - The file's base name
   * @returns {Promise<void>|null} the read, or null when no option matches
   */
  gallery.selectByFile = (name) => {
    const index = options.findIndex(
      (opt) => opt.file.split('/').pop() === name
    );
    return index >= 0 ? selectOption(index) : null;
  };

  // Arrow key navigation within the listbox
  listbox.addEventListener('keydown', (e) => {
    const count = options.length;
    if (!count) return;

    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = activeIndex < count - 1 ? activeIndex + 1 : 0;
      setActiveOption(next);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = activeIndex > 0 ? activeIndex - 1 : count - 1;
      setActiveOption(prev);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (activeIndex >= 0) selectOption(activeIndex);
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveOption(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActiveOption(count - 1);
    }
  });

  gallery.appendChild(listbox);

  galleryListboxRefs[param.name] = {
    listbox,
    onSelectFn: onSelect,
    paramDef: param,
    markFile: (name) =>
      setActiveOption(
        name ? options.findIndex((opt) => designNameOf(opt.file) === name) : -1
      ),
  };

  return gallery;
}

/**
 * Create a file upload control with optional image preview and
 * automatic PNG/JPG-to-SVG conversion when the parameter accepts SVG.
 * @param {Object} param - Parameter definition
 * @param {Function} onChange - Change handler
 * @returns {HTMLElement} Control element
 */
/**
 * True when a parameter is the auto-measured aspect companion of a file
 * parameter: named "<file_param>_aspect" where <file_param> exists and is a
 * file control. Companions carry the uploaded design's width/height ratio
 * so the model can contain-fit it; they are set by the file control, never
 * by hand, and are hidden from the generated UI.
 *
 * @param {string} name - Parameter name to test
 * @param {Object} parameters - All extracted parameters, keyed by name
 * @returns {boolean}
 */
export function isAspectCompanionParam(name, parameters) {
  if (!name.endsWith('_aspect')) return false;
  const base = parameters[name.slice(0, -'_aspect'.length)];
  return !!base && base.uiType === 'file';
}

/**
 * Width over height of a layer file's viewBox: the shared canvas
 * normalizeLayerStack writes, which is what the model fits. The content's
 * own aspect would be the canvas's for layer 1 and something else for a
 * layer holding a few shapes, so layer 2 would come out at another size
 * in another place.
 *
 * @param {string} svg - A layer file
 * @returns {number|null}
 */
export function layerCanvasAspect(svg) {
  const m =
    /viewBox="\s*[-\d.eE+]+\s+[-\d.eE+]+\s+([-\d.eE+]+)\s+([-\d.eE+]+)\s*"/.exec(
      svg || ''
    );
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  return Number.isFinite(w) && Number.isFinite(h) && h > 0 && w > 0
    ? w / h
    : null;
}

/**
 * The per-layer companions a layered tile declares.
 *
 * A file parameter named `design_file` looks for `design_layer_1`,
 * `design_layer_2`, `design_layer_3` and their `_aspect` companions. A
 * tile that declares none is not a layered tile and nothing below this
 * ever runs for it.
 *
 * @param {Object} param - The file parameter
 * @param {Object} parameters - All extracted parameters, keyed by name
 * @returns {Array<{file: Object, aspect: Object|null, layer: number}>}
 */
/**
 * The stencil plates a layered tile declares.
 *
 * A file parameter looks for `stencil_plate_1..3` beside it. A tile that
 * declares none is not a layered stencil and nothing below this runs for it.
 *
 * @param {Object} parameters - All extracted parameters, keyed by name
 * @returns {Array<{file: Object, plate: number}>}
 */
export function findLaserParam(parameters) {
  const p = parameters && parameters.stencil_laser_file;
  return p && p.uiType === 'file' ? p : null;
}

/**
 * Everything that turns a drawing into stencil plates, loaded on demand.
 *
 * It is a lazy chunk because it does not fit: the color model, the ring
 * geometry, the plate builder and the jig come to a little over 4 KB
 * gzipped, more than the core bundle's budget has room for. Most people
 * never open a stencil, so this is where it belongs anyway.
 *
 * The load starts as soon as a tile with plate parameters builds its
 * controls, which is seconds before anybody can choose a file. If a drawing
 * somehow arrives first, the plates are emitted again the moment the chunk
 * lands rather than half-emitted from a module that is not there.
 */
let stencilEngine = null;
let stencilEnginePromise = null;

function loadStencilEngine() {
  if (!stencilEnginePromise) {
    stencilEnginePromise = Promise.all([
      import('./stencil-plates.js'),
      import('./stencil-colours.js'),
      import('./stencil-jig.js'),
    ])
      .then(([plates, colours, jig]) => {
        stencilEngine = { ...plates, ...colours, ...jig };
        return stencilEngine;
      })
      .catch((err) => {
        // Not swallowed: without this chunk the layered mode cannot work, and
        // saying nothing would leave a person waiting for plates that are
        // never coming.
        console.error('The stencil engine could not be loaded:', err);
        stencilEnginePromise = null;
        throw err;
      });
  }
  return stencilEnginePromise;
}

export function findPlateParams(parameters) {
  if (!parameters) return [];
  const out = [];
  // Up to STENCIL_PLATE_CAP, which is not the charm engine's LAYER_EMIT_CAP:
  // one is how many paint colors a stencil may have (eight) and the other
  // is how many relief passes a tiered charm builds (three). Reading the
  // wrong one would cap a six-colour cat at three plates.
  for (let n = 1; n <= STENCIL_PLATE_CAP; n++) {
    const file = parameters[`stencil_plate_${n}`];
    if (!file || file.uiType !== 'file') break;
    out.push({ file, plate: n });
  }
  return out;
}

/**
 * The number that thickens a file's design, `<base>_offset` beside
 * `<base>_file` (the charms' design_offset, the Logo Plate's logo_offset).
 * @returns {object|null} the parameter, when it is a number with a range
 */
export function findOffsetParam(param, parameters) {
  if (!param || !parameters) return null;
  const base = param.name.endsWith('_file')
    ? param.name.slice(0, -'_file'.length)
    : param.name;
  const offset = parameters[`${base}_offset`];
  if (!offset || (offset.type !== 'number' && offset.type !== 'integer')) {
    return null;
  }
  return offset;
}

export function findSilhouetteParams(param, parameters) {
  if (!param || !parameters) return null;
  const base = param.name.endsWith('_file')
    ? param.name.slice(0, -'_file'.length)
    : param.name;
  const file = parameters[`${base}_silhouette`];
  if (!file || file.uiType !== 'file') return null;
  return { file, aspect: parameters[`${base}_silhouette_aspect`] || null };
}

/**
 * Where each layer's surface stands, as a layered model puts it: a raised
 * layer's top is every raised depth up to its own above the face, an
 * engraved layer's floor every engraved depth up to its own below it.
 * Read from `<base>_layer_<n>_depth` and `_style`; a layer whose model
 * declares neither gets null, and its name stands without a height.
 *
 * @param {string} base - The file parameter's name without `_file`
 * @param {Object} values - The parameters' current values
 * @param {number} count - How many layers
 * @returns {Array<{mm: number, way: 'up'|'in'}|null>}
 */
export function layerSurfaces(base, values, count) {
  const out = [];
  let up = 0;
  let down = 0;
  for (let n = 1; n <= count; n++) {
    const depth = Number(values?.[`${base}_layer_${n}_depth`]);
    const style = values?.[`${base}_layer_${n}_style`];
    if (!(depth > 0) || typeof style !== 'string') {
      out.push(null);
      continue;
    }
    if (style === 'raised') {
      up += depth;
      out.push({ mm: up, way: 'up' });
    } else {
      down += depth;
      out.push({ mm: down, way: 'in' });
    }
  }
  return out;
}

export function findLayerParams(param, parameters) {
  if (!param || !parameters) return [];
  const base = param.name.endsWith('_file')
    ? param.name.slice(0, -'_file'.length)
    : param.name;
  const out = [];
  for (let n = 1; n <= LAYER_EMIT_CAP; n++) {
    const file = parameters[`${base}_layer_${n}`];
    if (!file || file.uiType !== 'file') break;
    out.push({
      file,
      aspect: parameters[`${base}_layer_${n}_aspect`] || null,
      layer: n,
    });
  }
  return out;
}

/**
 * Whether a parameter is a per-layer companion the app writes for itself.
 *
 * Like the aspect companions, these get a value but no control: they are
 * derived from the design and the Layer column, never typed.
 *
 * @param {string} name - Parameter name to test
 * @param {Object} parameters - All extracted parameters, keyed by name
 * @returns {boolean}
 */
export function isLayerCompanionParam(name, parameters) {
  if (/^stencil_plate_\d+$/.test(name)) return true;
  const m = /^(.*)_(?:layer_\d+|silhouette)(_aspect)?$/.exec(name);
  if (!m) return false;
  const base = parameters[`${m[1]}_file`] || parameters[m[1]];
  return !!base && base.uiType === 'file';
}

/**
 * A file name with its extension removed, for naming layer companions after
 * the design they were cut from.
 *
 * @param {string} name
 * @returns {string}
 */
function layerFileStem(name) {
  const safe = String(name || 'design');
  const dot = safe.lastIndexOf('.');
  return dot > 0 ? safe.slice(0, dot) : safe;
}

/**
 * Where the hole warning is shown, if this model can have one.
 *
 * One region for the whole model rather than one per control: the warning is
 * about a PLACE, and the three numbers that decide it (across, up, and the
 * hole's size) each move it. Announcing from three different controls would
 * say the same sentence three times.
 */
let holeWarningEl = null;
let lastHoleWarning = null;

export function resetHolePlacementRegion() {
  holeWarningEl = null;
  lastHoleWarning = null;
}

function ensureHoleWarningRegion(container) {
  if (holeWarningEl && holeWarningEl.isConnected) return holeWarningEl;
  holeWarningEl = document.createElement('p');
  holeWarningEl.className = 'hole-placement-warning';
  holeWarningEl.setAttribute('role', 'status');
  holeWarningEl.setAttribute('aria-live', 'polite');
  holeWarningEl.hidden = true;
  container.prepend(holeWarningEl);
  return holeWarningEl;
}

/**
 * Check the hole against the design's outline and say so, once.
 *
 * Nothing is moved and nothing is blocked: the person is told, with the
 * numbers, and decides. Silently relocating a ring on a pendant shaped like
 * their own drawing would be a change they never made and never saw.
 *
 * @param {Object} values - Current parameter values
 * @param {Object} parameters - The model's parameter table
 */
export function reportHolePlacement(values, parameters) {
  if (!holeWarningEl || !values || !parameters) return;
  const outlineParam = Object.keys(parameters).find((n) =>
    n.endsWith('_silhouette')
  );
  if (!outlineParam) return;

  // The charm model cuts its outline from the drawing only for the "design"
  // shape (its shape_is_design); on a circle or a heart the drawing decorates
  // a body of its own, so the drawing's outline says nothing about the hole.
  if ('charm_shape' in values && values.charm_shape !== 'design') {
    showHoleWarning(null);
    return;
  }

  const outline = values[outlineParam];
  const svgText =
    outline && typeof outline === 'object' && outline.data
      ? dataUrlToText(outline.data)
      : null;

  if (!isSvgGeometryLoaded()) {
    // The check measures against the drawing's outline, so it waits for the
    // geometry, which the outline's file control has already started. If the
    // geometry never arrives the check stays undone; choosing a drawing is
    // where that is said.
    preloadSvgGeometry().then((geometry) => {
      if (geometry) reportHolePlacement(values, parameters);
    });
    return;
  }
  const result = svgGeometry().holes.checkHolePlacement({
    outlineSvg: svgText,
    widthMm: Number(values.charm_width) || 0,
    holeDiameterMm: Number(values.hole_diameter) || 0,
    offsetXMm: Number(values.attachment_x) || 0,
    offsetYMm: Number(values.attachment_y) || 0,
  });

  const attached = values.attachment_type && values.attachment_type !== 'none';
  showHoleWarning(attached && !result.ok ? result.message : null);
}

/** Show the hole warning, or take it away; said once per change. */
function showHoleWarning(message) {
  if (message === lastHoleWarning) return;
  lastHoleWarning = message;

  holeWarningEl.textContent = message || '';
  holeWarningEl.hidden = !message;
  if (message) announceChange(message);
}

/**
 * The bridge warning: a shape that will fall out when the sheet is cut.
 *
 * Not dismissible, on purpose. The failure is invisible until the material is
 * cut and the piece is on the floor, so there is no moment at which hiding it
 * helps. It shares the one warning region, because a model is either a pendant
 * or a stencil and never both.
 *
 * @param {string|null} message
 */
export function reportBridgeWarning(message) {
  if (!holeWarningEl) return;
  if (message === lastHoleWarning) return;
  lastHoleWarning = message;
  holeWarningEl.textContent = message || '';
  holeWarningEl.hidden = !message;
  if (message) announceChange(message);
}

function createFileControl(
  param,
  onChange,
  aspectParam = null,
  layerParams = [],
  silhouetteParams = null,
  plateParams = [],
  laserParam = null,
  offsetParam = null
) {
  // Start the stencil engine on its way now. A person needs seconds at least
  // to choose a drawing, and by then the chunk is here.
  if (plateParams.length > 0) loadStencilEngine().catch(() => {});

  // `data-picture` while a file chosen here is on its way to the model:
  // "waiting" for a picture still to be converted, "arriving" for any other.
  // A host that writes to this control leaves it alone until then.
  const container = document.createElement('div');
  container.className = 'param-control param-control--file';

  // Label container with help tooltip
  const labelContainer = createLabelContainer(param);
  container.appendChild(labelContainer);

  const fileContainer = document.createElement('div');
  fileContainer.className = 'file-upload-container';

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.id = `param-${param.name}`;
  fileInput.className = 'file-input';
  fileInput.setAttribute(
    'aria-label',
    `Upload file for ${formatParamName(param)}`
  );

  // Set accepted file types if specified. Phones and programs save one kind of
  // photo under two endings, and a file window hides the one not named.
  if (param.acceptedExtensions && param.acceptedExtensions.length > 0) {
    const extensions = param.acceptedExtensions.flatMap((ext) =>
      ext === 'jpg' || ext === 'jpeg' ? ['jpg', 'jpeg'] : ext
    );
    fileInput.accept = [...new Set(extensions)]
      .map((ext) => `.${ext}`)
      .join(',');
  }

  const fileButton = document.createElement('button');
  fileButton.type = 'button';
  fileButton.className = 'file-upload-button';
  fileButton.textContent = '📁 Choose File';
  fileButton.setAttribute(
    'aria-label',
    `Choose file for ${formatParamName(param)}`
  );

  const fileInfo = document.createElement('div');
  fileInfo.className = 'file-info';
  // A default can be a string or a file OBJECT (the shape a saved plate
  // value travels in). The object's name is the honest text; anything
  // else would print "[object Object]" to the person and the screen reader.
  const defaultFileLabel =
    typeof param.default === 'string'
      ? param.default
      : typeof param.default?.name === 'string'
        ? param.default.name
        : '';
  fileInfo.textContent = defaultFileLabel || 'No file selected';
  fileInfo.setAttribute('role', 'status');
  fileInfo.setAttribute('aria-live', 'polite');

  // Image preview thumbnail (hidden until a raster image is uploaded)
  const preview = document.createElement('img');
  preview.className = 'file-preview-thumbnail';
  preview.style.display = 'none';
  preview.setAttribute('role', 'img');
  preview.alt = '';

  const clearButton = document.createElement('button');
  clearButton.type = 'button';
  clearButton.className = 'file-clear-button';
  clearButton.textContent = '✕';
  clearButton.title = 'Clear file';
  clearButton.setAttribute(
    'aria-label',
    `Clear file for ${formatParamName(param)}`
  );
  clearButton.style.display = 'none';

  let currentRawSvg = null;
  let currentFileName = null;
  let currentSvgAnalysis = null;

  const acceptsSvg = param.acceptedExtensions?.includes('svg');
  // The drawing geometry starts on its way too, for the same reason; every
  // path below that reads a drawing waits for this same load, and says so if
  // it never arrives.
  if (acceptsSvg) preloadSvgGeometry();

  /**
   * Every change to this parameter's file value goes through here so the
   * aspect companion (when the model declares one) always travels in the
   * SAME state update: the design and its measured width/height ratio can
   * never be seen apart by the renderer or by undo.
   * @param {Object|null} value - File object {name, data, ...} or null
   */
  // ── The ring engine, for the companions ────────────────────────────────
  // The editor keeps its own copy for its preview; the file control needs one
  // too, because the layer companions are built on every emit whether or not
  // anyone has opened the editor. Lazy, so clipper stays out of the core
  // chunk, and started the moment a design arrives rather than at boot, so a
  // model nobody gives a design to never pays for it.
  let ringEngineModule = null;
  let ringEnginePromise = null;
  function ensureRingEngine() {
    if (ringEngineModule) return Promise.resolve(ringEngineModule);
    if (!ringEnginePromise) {
      ringEnginePromise = import('./ring-geometry.js')
        .then((m) => {
          ringEngineModule = m;
          return m;
        })
        .catch((err) => {
          // Not fatal: the companions fall back to the older flatten, which is
          // slow but correct. Never silent, though.
          ringEnginePromise = null;
          console.warn('[Design] ring engine failed to load:', err);
          return null;
        });
    }
    return ringEnginePromise;
  }

  /**
   * The per-layer companion values for one design.
   *
   * Runs on the raw svg, because by the time a value reaches emitFileValue it
   * is a single compound path and the element identities the layers are cut
   * from are gone.
   *
   * Every layer param the model declares gets a value on every emit,
   * including null when there is nothing to build at that depth. Leaving a
   * stale layer file behind would print the previous design's second pass on
   * top of this one.
   *
   * A stack is something a person builds. The model's layers are additive
   * over the ordinary design, so filling `design_layer_1` and
   * `design_layer_2` from nesting depth alone would give the charm a pass
   * nobody asked for: on a traced icon the design alone tops out at 9.450 mm
   * with 65,288 facets, and with self-filled companions at 10.250 mm and
   * 83,030 facets. The model says it plainly: "Leave every file empty to keep
   * the charm exactly as it was; fill layer 1 in to turn the stack on." The
   * editor agrees: it starts every shape on layer 1 and reports no stack
   * until a person builds one, so `assignments` is null on an untouched
   * drawing.
   *
   * @param {Object|null} value - The file value being emitted
   * @param {Array<number>|null} assignments - The editor's Layer column, by
   *   original index; null means nobody has built a stack
   * @param {Object|null} ringEngine - The ring-geometry module when it is in
   *   hand; see the flatten note below
   * @returns {Object} Parameter names to values, for the SAME state update
   */
  function buildLayerCompanions(
    value,
    assignments,
    ringEngine = null,
    choices = null
  ) {
    const out = {};
    for (const { file, aspect } of layerParams) {
      out[file.name] = null;
      if (aspect) out[aspect.name] = aspect.default ?? 1;
    }
    if (!value || !currentRawSvg) return out;
    // A Layer column of all 1s is not a stack either: every element would sit
    // on layer 1, which is the design a second time at the same height.
    if (!Array.isArray(assignments) || !assignments.some((v) => v >= 2)) {
      return out;
    }

    const {
      classifyElements,
      parseSvgElements,
      flattenLayers,
      isCompoundOnly,
      applyPerPathOffsets,
    } = svgGeometry().preparer;
    const { extractSvgMeta, flattenWithRings, flattenCompoundRings } =
      svgGeometry().workspace;
    let svgs = [];
    try {
      // The roles the person chose, by original index, so a shape turned
      // Off (the paper behind a traced picture among them) stays off the
      // stack; the model builds a stack from these files alone.
      const deleted = new Set(choices?.deleted || []);
      const asDrawn = classifyElements(parseSvgElements(currentRawSvg)).map(
        (el, i) => {
          const role = deleted.has(i) ? 'ignore' : choices?.roles?.[i];
          return role ? { ...el, role } : el;
        }
      );
      // Grown and shrunk on the same two roads as the editor's own picture.
      const compound = isCompoundOnly(asDrawn);
      const offsets = choices?.offsets || [];
      const elements = compound
        ? asDrawn.map((el, i) => ({ ...el, offset: offsets[i] || 0 }))
        : applyPerPathOffsets(asDrawn, offsets, ringEngine);
      // Three layers whatever the drawing nests to.
      const limit = LAYER_CAP;
      const layers = elements.map((_, i) => assignments[i] || 1);
      const meta = extractSvgMeta(currentRawSvg);
      // The ring engine, not `flattenToCompoundPath`: the pairwise path-bool
      // chain over the whole drawing, on the main thread, on every emit, takes
      // 18,905 ms of an 18,960 ms emit on the activities icon at 1x, while the
      // trace that produced the drawing takes 186 ms. The ring engine does the
      // same work and is order-independent besides. Same stack, same layers:
      //
      //   Bathroom icon   52 elements   3,693 ms -> 262 ms    (14.1x)
      //   activities icon 74 elements  22,131 ms -> 584 ms    (37.9x)
      //   a photograph    168 elements 37,936 ms -> 1,330 ms  (28.5x)
      //
      // The engine arrives as an argument because it lives in the lazy chunk
      // and this file is core. When it has not landed yet the pairwise path
      // still runs, so a stack is never silently dropped; `ensureRingEngine()`
      // is awaited on every path that can, which is every path a person uses.
      svgs = flattenLayers(elements, layers, limit, meta, null, {
        compound,
        flattenRows: (rows, svgMeta, warnings) =>
          flattenCompoundRings(ringEngine, rows, svgMeta, warnings),
        flattenRegion: ringEngine
          ? (els, svgMeta, warnings) =>
              flattenWithRings(ringEngine, els, svgMeta, warnings)
          : null,
      });
    } catch (err) {
      // A design the layer analysis cannot read still uploads: the ordinary
      // single-file path is unaffected, and the layer params stay null rather
      // than carrying half a stack.
      console.warn('Per-layer emission failed:', err);
      return out;
    }

    layerParams.forEach(({ file, aspect, layer }) => {
      const svg = svgs[layer - 1];
      if (!svg) return;
      const name = `${layerFileStem(value.name)}_layer_${layer}.svg`;
      out[file.name] = {
        name,
        data: svgToDataUrl(svg),
        type: 'image/svg+xml',
      };
      if (aspect) {
        // The model fits the layer file by its canvas, the shared one
        // every layer is written on, so the aspect it needs is the canvas's.
        out[aspect.name] = layerCanvasAspect(svg) ?? aspect.default ?? 1;
      }
    });
    return out;
  }

  /**
   * The design's outline, for a model that can take its shape from it.
   *
   * Cut from the raw svg for the same reason the layers are: by the time a
   * value reaches emitFileValue it is one compound path. And from the raw
   * geometry specifically - an outline drawn as a stroke would otherwise come
   * back as a thin band and the pendant would print as a hollow ring.
   *
   * @param {Object|null} value - The file value being emitted
   * @returns {Object} Parameter names to values, for the SAME state update
   */
  function buildSilhouetteCompanion(value) {
    const { file, aspect } = silhouetteParams;
    const out = { [file.name]: null };
    if (aspect) out[aspect.name] = aspect.default ?? 1;
    if (!value || !currentRawSvg) return out;
    const {
      parseSvgElements,
      classifyElements,
      flattenSilhouette,
      measureSvgAspect,
    } = svgGeometry().preparer;
    const { extractSvgMeta } = svgGeometry().workspace;
    try {
      const raw = parseSvgElements(currentRawSvg);
      const roles = classifyElements(raw).map((el) => el.role);
      const svg = flattenSilhouette(raw, roles, extractSvgMeta(currentRawSvg));
      if (!svg) return out;
      out[file.name] = {
        name: `${layerFileStem(value.name)}_outline.svg`,
        data: svgToDataUrl(svg),
        type: 'image/svg+xml',
      };
      if (aspect)
        out[aspect.name] = measureSvgAspect(svg) ?? aspect.default ?? 1;
    } catch (err) {
      // A design whose outline cannot be read still uploads as an ordinary
      // design; only the shape-from-design option is unavailable.
      console.warn('Silhouette emission failed:', err);
    }
    return out;
  }

  /**
   * The stencil plates, for a tile that builds them.
   *
   * A contract with the Stencil Maker's stencil_maker.scad (the tile is
   * shelved, and its model is not in this repository): the plate size is
   * read from `plate_width`, `plate_height` and `margin`, and the jig from
   * `registration` and its five numbers, because the app writes plates that
   * are already mm-true and the model is a dumb extruder. Change those names
   * in the model and change them here.
   *
   * A plate is a color, not a nesting depth. The regions of the drawing are
   * found, given colors, put in a paint order, and each plate cuts what its
   * rule says. A drawing with no colors of its own and no plan from the
   * editor gets one color - the base coat - and therefore one plate cutting
   * the whole silhouette. That is the honest answer to "what colors does
   * this line drawing have", and it is an answer a person changes by
   * painting regions rather than one the app guesses from nesting depth.
   *
   * @param {Object|null} value - The design being emitted
   * @param {Object} values - Current parameter values, for the plate size
   * @returns {Object} Parameter names to values, for the SAME state update
   */
  function buildPlateCompanions(value, values) {
    const out = {};
    for (const { file } of plateParams) out[file.name] = null;
    if (laserParam) out[laserParam.name] = null;
    if (!value || !currentRawSvg) return out;

    if (!stencilEngine) {
      // The chunk is still on its way. Emit nothing rather than half of it,
      // and do the whole emission again when it lands, so a plate is never in
      // a different state update from the design it was cut from.
      loadStencilEngine().then(
        () => {
          if (currentRawSvg) emitFileValue(value);
        },
        (err) => {
          console.error('[Stencil] the plates did not load:', err);
          const sentence = partNotLoaded(NOT_DONE.stencilPlates);
          fileInfo.textContent = sentence;
          fileInfo.className = 'file-info file-info--error';
          announceChange(sentence);
        }
      );
      return out;
    }
    const {
      buildStencilPlate,
      buildLaserSheet,
      fitRingsToPlate,
      buildRegions,
      paletteFromFills,
      autoAssign,
      defaultOrder,
      platesFor,
      jigFits,
    } = stencilEngine;

    const { classifyElements, parseSvgElements, flattenToCompoundPath } =
      svgGeometry().preparer;
    const { extractSvgMeta } = svgGeometry().workspace;
    const { boundsOf, buildNestingTree } = svgGeometry().nesting;
    const { buildBridges, bridgesToPathData } = svgGeometry().bridges;
    try {
      const els = classifyElements(parseSvgElements(currentRawSvg));
      const meta = extractSvgMeta(currentRawSvg);

      const plateW = Number(values.plate_width) || 200;
      const plateH = Number(values.plate_height) || 200;
      const marginMm = Number(values.margin) || 15;
      const scalePercent = Number(values.design_scale) || 100;
      const registration = String(values.registration || 'crosses');
      const wantPegs = registration === 'pegs' || registration === 'both';
      const wantCrosses =
        values.marks !== 'no' &&
        (registration === 'crosses' || registration === 'both');
      const askedPegs = wantPegs
        ? {
            pegDiameter:
              Number(values.peg_diameter) || JIG_DEFAULTS.pegDiameter,
            keyWidth: Number(values.key_width) || JIG_DEFAULTS.keyWidth,
            keyDepth: Number(values.key_depth) || JIG_DEFAULTS.keyDepth,
            featureInset:
              Number(values.feature_inset) || JIG_DEFAULTS.featureInset,
            holeClearance:
              values.hole_clearance === undefined
                ? JIG_DEFAULTS.holeClearance
                : Number(values.hole_clearance),
          }
        : null;
      // A jig that would break the plate edge or reach into the design is not
      // drawn at all: half a registration hole is worse than none. The model
      // asserts the same thing, so the two cannot disagree about it.
      const jigOk = askedPegs
        ? jigFits({ plateW, plateH, marginMm, ...askedPegs })
        : null;
      if (jigOk && !jigOk.ok) console.warn('Stencil jig:', jigOk.reason);
      const pegs = jigOk && jigOk.ok ? askedPegs : null;

      const { regions, silhouette, lineMode } = buildRegions(els);
      // The person's plan when they have applied one, the automatic first
      // pass otherwise. Same regions, same keys, either way.
      const planned = currentPlan
        ? stencilEngine.applySavedPlan(currentPlan, regions)
        : null;
      const palette = planned?.palette || paletteFromFills(regions);
      const assignment = planned?.assignment || autoAssign(regions, palette);
      const order = (
        planned?.order || defaultOrder(regions, assignment, palette)
      ).slice(0, STENCIL_PLATE_CAP);
      const plan = {
        palette,
        order,
        assignment,
        rule: planned?.rule || 'stacked',
        lineMode,
      };
      const cuts = platesFor(plan, regions, silhouette);
      const names = new Map(palette.map((c) => [c.id, c.name]));

      // One content box for every plate and for the laser sheet, so the
      // colors land on each other, and one fit from it onto the plate.
      const contentBox = boundsOf(
        [...(silhouette || []), ...cuts.flatMap((c) => c.rings)].flat()
      );
      if (!contentBox) return out;
      const plateSpec = { plateW, plateH, marginMm, scalePercent };

      if (laserParam) {
        const whole = flattenToCompoundPath(els, meta);
        const wholeD = whole ? (/ d="([^"]*)"/.exec(whole)?.[1] ?? null) : null;
        let ribD = '';
        let warning = null;
        if (values.bridges !== 'no') {
          const b = buildBridges(els, buildNestingTree(els), {
            count: Number(values.bridge_count) || 2,
            widthMm: Number(values.bridge_width) || undefined,
          });
          ribD = bridgesToPathData(b.rects);
          warning = b.message;
        }
        const sheet = buildLaserSheet({
          cutPathData: wholeD,
          // The whole-design flatten and the bridges are both in the design's
          // own units, so they take the same move onto the shared box that
          // the plates take.
          cutTransform: {
            scale: 1,
            dx: -contentBox.minX,
            dy: -contentBox.minY,
          },
          bridgePathData: ribD,
          canvasSpan: contentBox.maxX - contentBox.minX,
          canvasHeight: contentBox.maxY - contentBox.minY,
          plateW,
          plateH,
          marginMm,
          scalePercent,
          marks: wantCrosses,
        });
        out[laserParam.name] = {
          name: `${layerFileStem(value.name)}_laser.svg`,
          data: svgToDataUrl(sheet.svg),
          type: 'image/svg+xml',
        };
        reportBridgeWarning(warning);
      }

      plateParams.forEach(({ file, plate }) => {
        const cut = cuts[plate - 1];
        if (!cut) return;
        const { svg } = buildStencilPlate({
          rings: fitRingsToPlate(cut.rings, contentBox, plateSpec),
          plateW,
          plateH,
          marginMm,
          scalePercent,
          marks: wantCrosses,
          pegs,
          layer: plate,
          layerCount: cuts.length,
          colourName: names.get(cut.colourId) || null,
        });
        out[file.name] = {
          name: `${layerFileStem(value.name)}_plate_${plate}.svg`,
          data: svgToDataUrl(svg),
          type: 'image/svg+xml',
        };
      });
    } catch (err) {
      // A design the plate builder cannot read still uploads as an ordinary
      // single-sheet stencil; only the layered mode is unavailable.
      console.warn('Stencil plate emission failed:', err);
    }
    return out;
  }

  /**
   * The companions that ride with a design's value: the aspect, the layer
   * files, the silhouette, the plates. Built here for the emit AND for a
   * draft render, so a draft is drawn from exactly what Apply would
   * emit.
   */
  function buildEmissionExtra(
    value,
    assignments = null,
    ringEngine = null,
    choices = null
  ) {
    let extra = null;
    if (aspectParam) {
      let aspect = null;
      const isSvgValue =
        value &&
        typeof value === 'object' &&
        value.data &&
        (value.type === 'image/svg+xml' ||
          (value.name || '').toLowerCase().endsWith('.svg'));
      if (isSvgValue) {
        aspect = svgGeometry().preparer.measureSvgAspect(
          dataUrlToText(value.data)
        );
      }
      // Cleared or unmeasurable: back to the declared default so the
      // model's fallback stays deterministic.
      extra = { [aspectParam.name]: aspect ?? aspectParam.default ?? 1 };
    }
    // Every layer file and every layer aspect rides
    // in the SAME state update as the design itself, so the renderer and undo
    // can never see a stack half-changed.
    if (layerParams.length > 0) {
      extra = {
        ...(extra || {}),
        // Whatever the caller hands over, else whatever has already landed.
        ...buildLayerCompanions(
          value,
          assignments,
          ringEngine || ringEngineModule,
          choices
        ),
      };
    }
    if (silhouetteParams) {
      extra = { ...(extra || {}), ...buildSilhouetteCompanion(value) };
    }
    if (plateParams.length > 0) {
      extra = {
        ...(extra || {}),
        ...buildPlateCompanions(value, currentParameterValues),
      };
    }
    return extra;
  }

  /** Whether the design is a file the person chose, not one of the gallery's. */
  let isOwnFile = false;

  function emitFileValue(
    value,
    assignments = null,
    ringEngine = null,
    choices = null
  ) {
    const extra = buildEmissionExtra(value, assignments, ringEngine, choices);
    onChange(param.name, value, extra);
    markShownDesign(param.name, value, { own: isOwnFile });
  }

  // ── SVG analysis status card ───────────────────────────────────────────
  const statusCard = document.createElement('div');
  statusCard.className = 'svg-prep-status';
  statusCard.style.display = 'none';
  statusCard.setAttribute('role', 'status');
  statusCard.setAttribute('aria-live', 'polite');

  // ── The way into the editor, always on the control ─────────────────────
  // Beside the card rather than in it: the card is a live region, and a
  // button written into it after Clear would be read out. Hidden only while
  // the card offers a button of its own, or refuses a drawing nothing can
  // edit, so the control shows one door at a time and never none.
  let openAfterChoose = false;
  /** The files chosen here so far, so the latest is known. */
  let fileRuns = 0;
  let cardRefuses = false;
  let lastOpener = null;
  let gallerySelectByFile = null;
  const door = acceptsSvg ? document.createElement('button') : null;
  if (door) {
    door.type = 'button';
    door.className = 'btn btn-ghost svg-prep-door';
    door.textContent = 'Open the drawing editor';
    door.addEventListener('click', () => {
      openDoor(door).catch((err) => {
        console.error('[Design file] the editor did not open:', err);
      });
    });
    new MutationObserver(syncDoor).observe(statusCard, {
      attributes: true,
      attributeFilter: ['style'],
      childList: true,
    });
    syncDoor();
    // A chooser closed with nothing chosen leaves no file to open later.
    fileInput.addEventListener('cancel', () => {
      openAfterChoose = false;
    });
  }

  function syncDoor() {
    if (!door) return;
    const cardShown = statusCard.style.display !== 'none';
    const cardHasDoor =
      cardShown && Boolean(statusCard.querySelector('.svg-prep-edit-btn'));
    door.hidden = cardHasDoor || (cardShown && cardRefuses);
  }

  /** The design the model shows, by file name: a chosen one or the default. */
  function currentDesignName() {
    const value = currentParameterValues[param.name];
    const name = typeof value === 'string' ? value : value?.name;
    return String(name || defaultFileLabel || '')
      .split('/')
      .pop();
  }

  /**
   * Open the editor on whatever the control holds: the drawing read here; a
   * picture waiting to be converted (its crop view); a design the model shows
   * from its own files, read now, as the gallery would read it if it is one of
   * the gallery's; or nothing,
   * when the empty editor asks for a picture.
   * @param {HTMLElement} [opener] - The button focus returns to on close
   * @returns {Promise<boolean>} whether an editor opened
   */
  async function openDoor(opener = door) {
    lastOpener = opener;
    if (currentRawSvg && currentSvgAnalysis) return openEditor();
    if (inkSourceImageData) return openEditorOnPicture();
    const name = currentDesignName();
    const read = name && gallerySelectByFile ? gallerySelectByFile(name) : null;
    if (read) {
      await read;
      return openEditor();
    }
    const own = modelsOwnDrawing();
    if (own) {
      if (!(await getEditor())) return false;
      currentFileName = name;
      currentRawSvg = own;
      currentSvgAnalysis = svgGeometry().preparer.analyzeSvg(own);
      return openEditor();
    }
    return openEmptyEditor();
  }

  /** The drawing the model brought for this control, as text, or null. */
  function modelsOwnDrawing() {
    const value = currentParameterValues[param.name];
    const path = typeof value === 'string' && value ? value : defaultFileLabel;
    if (fileExtensionOf(path) !== 'svg') return null;
    return modelFileReader?.(path) || null;
  }

  async function openEmptyEditor() {
    const editor = await getEditor();
    if (!editor || typeof editor.openEmpty !== 'function') return false;
    editor.openEmpty({
      sentence: emptyPictureSentence(param.acceptedExtensions || []),
      onChooseFile: () => {
        openAfterChoose = true;
        fileInput.click();
      },
      // Closed with nothing chosen: back to the button that opened it.
      onClose: () => {
        openAfterChoose = false;
        const opener = lastOpener;
        lastOpener = null;
        (opener?.isConnected ? opener : door)?.focus();
      },
    });
    return true;
  }

  // ── Ink controls, for a picture that had to be traced ──────────────────
  // Built only when a raster file arrives, and kept with its pixels so a mode
  // change re-reads the same picture instead of the file.
  const inkControlsContainer = document.createElement('div');
  inkControlsContainer.className = 'ink-controls-container';
  inkControlsContainer.hidden = true;
  let inkControls = null;
  let inkSourceImageData = null;
  let inkSourceFileName = null;
  // The picture the pixels came from, for the crop view; what a crop
  // replaced, for one level of undo; and the crop itself, for the project.
  let inkSourceDataUrl = null;
  let cropUndo = null;
  let lastCrop = null;
  // Set for the one analysis that follows a crop or its undo, so the
  // editor reopens with that sentence whatever the analysis alone would do.
  let reopenSentence = null;
  // The name of the PICTURE the drawing came from, for the "converted from"
  // line. Kept beside the pixels so every conversion path can say it.
  let sourceFileLabel = null;
  let inkRetraceTimer = null;

  // ── Start, the bar, and Cancel ─────────────────────────────────────────
  // The conversion does not begin by itself for anything but a picture small
  // enough that it is over before a person could have pressed the button.
  // Everything else waits to be started, reports the stage it has reached,
  // and can be canceled at any moment.
  //
  // The size and the rule around it live in conversion-start-rule.js
  // (`startsBySelf`). Start stays on screen either way, because re-running
  // after a change is the common case, and the press is the person's when
  // the picture is not quick.
  let runningStartedBy = 'self';
  let settingsNoteShown = false;
  // Whether this picture has been converted once: the waiting button and
  // the waiting sentence say Start conversion until it has, and Convert
  // again after, even when a setting changes before the first run.
  let convertedOnce = false;
  const startLabel = () =>
    convertedOnce ? 'Convert again' : 'Start conversion';
  const settingsChangedNote = () =>
    `Settings changed. Press ${startLabel()} when you are ready.`;
  // What the quick look said about the picture now in hand, kept so the
  // auto-start rule and the sentence agree with each other.
  let currentQuickLook = null;

  /**
   * A setting changed on the ink panel never starts a conversion by itself,
   * even on a small quick picture: Colors chosen after a render would start
   * a run nobody asked for, with no dialog for its first second. The one
   * self-start is the small picture at the moment it is chosen; a change is
   * a decision, and the press is the person's.
   */
  function changeRunsBySelf() {
    return false;
  }
  // The trace this drawing came from, if any, for the
  // editor's whole-drawing advisory.
  let lastTrace = null;

  /**
   * How wide this design prints, from the model's fit box and the design's
   * own aspect (the model resizes the design into the box the way
   * `resize([w, 0], auto = true)` does: the axis it hits first decides).
   * @returns {number|null} null until a render has said the box
   */
  function knownDesignWidthMm() {
    if (!designFitBoxMm || !currentRawSvg) return null;
    const aspect = svgGeometry().preparer.measureSvgAspect(currentRawSvg) || 1;
    const { w, h } = designFitBoxMm;
    return aspect >= w / h ? w : h * aspect;
  }

  /**
   * How wide this picture will print, before it is traced: the same
   * arithmetic as knownDesignWidthMm from the picture's own pixels instead
   * of a drawing, and the editor's default width until a render has said
   * the fit box. It is what the worker's working resolution and speck floor
   * are scaled by.
   * @returns {number} millimeters
   */
  function printedWidthForPicture() {
    if (!inkSourceImageData || !designFitBoxMm) return DEFAULT_DESIGN_WIDTH_MM;
    const aspect = inkSourceImageData.width / inkSourceImageData.height || 1;
    const { w, h } = designFitBoxMm;
    return aspect >= w / h ? w : h * aspect;
  }

  fitBoxListeners.add(() => {
    const mm = knownDesignWidthMm();
    if (
      mm != null &&
      workspace &&
      typeof workspace.setDesignWidthMm === 'function'
    ) {
      workspace.setDesignWidthMm(mm);
    }
  });
  const traceProgress = createTraceProgress({
    onStart: () =>
      startConversion({ announceResult: true, startedBy: 'person' }),
    // Crop first. The crop view on the picture itself, before (or
    // after) any conversion; what follows a Save crop is a conversion of
    // the cropped pixels as a person's press.
    onCrop: () => {
      openEditorOnPicture().catch((err) => {
        console.error('[Crop first] the editor did not open:', err);
      });
    },
  });
  traceProgress.hide();
  let traceRunner = null;

  function ensureTraceRunner() {
    if (!traceRunner) traceRunner = createTraceRunner();
    return traceRunner;
  }

  // One conversion job behind one dialog. Both are built on first use;
  // a project with no picture never pays for them.
  let conversionDialog = null;
  let conversionJob = null;

  function ensureConversionDialog() {
    if (!conversionDialog) {
      conversionDialog = createConversionDialog({
        onCancel: () => cancelConversion(),
        stageText: isMapDrawing() ? { updating: 'Updating the map' } : {},
      });
    }
    return conversionDialog;
  }

  function ensureConversionJob() {
    if (!conversionJob) {
      const dialog = ensureConversionDialog();
      conversionJob = createConversionJob({
        runner: ensureTraceRunner(),
        onStage: (s) => dialog.stage(s),
      });
    }
    return conversionJob;
  }

  // The editor's opening, held back by processSvgForOpenScad while a
  // conversion dialog stands in front of the page (see applyTracedImage).
  let deferredEditorOpen = null;
  // A drawing that arrived by a link asked for the editor.
  let linkAsksEditor = false;
  function takeDeferredEditorOpen() {
    const fn = deferredEditorOpen;
    deferredEditorOpen = null;
    return fn;
  }

  // ── The drawing editor ─────────────────────────────────────────────────
  // It lives in the preview area, not in a block inside this control. The
  // container below survives for the case where there is no preview area to
  // take - a unit test mounting this generator on its own - so the editing
  // still works and nothing has to know which it got.
  const workspaceContainer = document.createElement('div');
  workspaceContainer.className = 'svg-prep-workspace-container';

  let workspace = null;
  // The color plan the person applied in the editor (stencil purpose), as
  // `serialisePlan` wrote it, saved with the project; null means the plates
  // follow the automatic first pass.
  let currentPlan = null;

  /**
   * The editor, built on first use. The surface and everything it pulls in
   * is a lazy chunk: a person who never opens it never downloads it.
   */
  async function getEditor() {
    if (!acceptsSvg) return null;
    try {
      await loadSvgGeometry();
    } catch (err) {
      return editorDidNotOpen(err);
    }
    // The preview rebuilds its container when it re-initialises, and an
    // editor built inside the old one is a tree nothing is attached to.
    if (workspace && workspace._root && !workspace._root.isConnected) {
      workspace.destroy();
      workspace = null;
    }
    if (workspace) return workspace;
    const surfaceEl = document.getElementById('drawingEditorSurface');
    if (surfaceEl) {
      let createDrawingEditor;
      try {
        ({ createDrawingEditor } = await import('./drawing-editor/surface.js'));
      } catch (err) {
        return editorDidNotOpen(err);
      }
      // Two uploads in quick succession can both be waiting on the chunk.
      if (workspace) return workspace;
      // The surface element is one, and this control is not. The customizer is
      // rendered again on a preset, an undo, a reset, a restored project, and
      // every render is a new file control with no editor of its own; each one
      // would build a new editor into the same element beside the last, three
      // and four toolbars side by side. The editor bound to the element goes
      // before another is built.
      const previous = surfaceEl.__forgeDrawingEditor;
      if (previous && typeof previous.destroy === 'function') {
        try {
          previous.destroy();
        } catch (err) {
          console.warn(
            '[Drawing editor] the previous editor did not close cleanly:',
            err
          );
        }
      }
      workspace = createDrawingEditor({
        surfaceEl,
        announce: announceChange,
        // The preview manager lives in main.js and this module does not
        // reach for it: the surface says it is opening and whoever owns the
        // preview decides what that means for the canvas.
        onOpen: () =>
          window.dispatchEvent(new CustomEvent('drawing-editor:open')),
        onClose: () =>
          window.dispatchEvent(new CustomEvent('drawing-editor:close')),
        onViewChange: (view, host) =>
          window.dispatchEvent(
            new CustomEvent('drawing-editor:view', { detail: { view, host } })
          ),
      });
      surfaceEl.__forgeDrawingEditor = workspace;
    } else {
      workspace =
        svgGeometry().workspace.createSvgPrepWorkspace(workspaceContainer);
    }
    return workspace;
  }

  /** What the editor needs to reopen the current drawing as it was left. */
  function editorOptions(extra = {}) {
    const storedMeta = currentFileName
      ? getSvgPrepMetadata(currentFileName)
      : null;
    return {
      purpose: plateParams.length > 0 ? 'stencil' : 'relief',
      onApply: handleEditorApply,
      onKeepOriginal: handleEditorKeep,
      // Close leaves the design as it stands, applied or not.
      onClose: handleEditorClose,
      // The charm view's Render preview, on a charm host with an app
      // behind it. A stencil tile makes plates, not a charm; the standalone
      // door has no app.
      ...(plateParams.length === 0 && draftRenderer
        ? { onDraftRender: handleEditorDraft }
        : {}),
      // The trace's line widths and the width the design prints at, so the
      // editor's advisory and its too-thin measure speak of the real size
      // rather than the editor's own default width.
      lineWidthPx: lastTrace
        ? ((lastTrace.creditRemoved
            ? lastTrace.summary?.lineWidthPxBody
            : lastTrace.summary?.lineWidthPx) ?? null)
        : null,
      ...(knownDesignWidthMm() != null
        ? { designWidthMm: knownDesignWidthMm(), designWidthKnown: true }
        : { designWidthKnown: false }),
      // The crop, on the relief purpose; the host owns the operation
      // and the one-level undo. A traced picture shows its own photograph in
      // the crop view; a drawing shows itself.
      ...(plateParams.length === 0 ? { onCrop: handleEditorCrop } : {}),
      // The model's own Offset, which Thicken lines sets and which counts in
      // what the editor calls too thin. A stencil's plates are cut, not
      // grown, so it has none.
      ...(offsetParam && plateParams.length === 0
        ? {
            modelOffset: {
              get: () =>
                Number(
                  currentParameterValues[offsetParam.name] ??
                    offsetParam.default
                ),
              set: (mm) => setParameterValue(offsetParam.name, mm),
              step: Number(offsetParam.step) || 0.05,
              max: Number(offsetParam.maximum),
            },
          }
        : {}),
      ...(cropUndo ? { onUndoCrop: handleUndoCrop, cropUndoable: true } : {}),
      ...(lastTrace && inkSourceImageData && inkSourceDataUrl
        ? { cropPreviewHref: inkSourceDataUrl }
        : {}),
      sourceName: currentFileName,
      initialOverrides: storedMeta?.prepOverrides || null,
      initialOffsets: storedMeta?.prepOffsets || null,
      // Restored before the roles above, because the editor reopens on
      // the raw SVG and re-analyses it - so everything saved is expressed in
      // the ORIGINAL element indices, the only numbering a delete leaves
      // meaningful. Absent in older saved projects, which is exactly right:
      // nothing was deleted then.
      initialDeleted: storedMeta?.prepDeleted || null,
      // The column exists only for a tile that declares layer params.
      layersEnabled: layerParams.length > 0,
      layerHeights: () =>
        layerSurfaces(
          param.name.replace(/_file$/, ''),
          currentParameterValues,
          layerParams.length
        ),
      initialLayers: storedMeta?.prepLayers || null,
      // The color plan a person applied, keyed by region (a property
      // of the shape) so it survives the regions being found again. Absent
      // in older saves and in a drawing nobody has colored yet, which means
      // what it always did: the automatic first pass.
      initialPlan: currentPlan || storedMeta?.prepPlan || null,
      // The result Apply stored and the key it is trusted by.
      // The editor paints from it, with Apply ready at once, when the
      // choices it restores still match; otherwise it combines as ever.
      initialResult: storedMeta?.preparedSvg || null,
      initialResultKey: storedMeta?.prepKey || null,
      ...extra,
    };
  }

  /** The editor's code did not arrive: said, and no editor. */
  function editorDidNotOpen(err) {
    console.error('[Drawing editor] did not load:', err);
    announceChange(partNotLoaded(NOT_DONE.drawingEditor));
    return null;
  }

  /** Open the editor on the current drawing; the surface says so itself. */
  function openEditor(extra = {}) {
    const svg = currentRawSvg;
    const analysis = currentSvgAnalysis;
    if (!svg || !analysis) return Promise.resolve(false);
    return getEditor().then((editor) => {
      // The drawing may have been replaced while the chunk was coming.
      if (!editor || currentRawSvg !== svg) return false;
      editor.open(svg, analysis, editorOptions(extra));
      return true;
    });
  }

  /**
   * Does the drawing bring colors of its own? Two distinct fills at least;
   * a line drawing is all black or all unfilled and brings none.
   */
  function hasOwnColours(analysis) {
    const fills = new Set();
    for (const el of analysis?.elements || []) {
      const hex = (el.fill || '').trim().toLowerCase();
      if (/^#[0-9a-f]{3,8}$/.test(hex)) fills.add(hex);
    }
    return fills.size >= 2;
  }

  function createStatusEditButton() {
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'svg-prep-edit-btn btn btn-ghost';
    // Not just "Edit": the button says what it opens, and on a stencil tile
    // what it opens is the whole task.
    editBtn.textContent = 'Open the drawing editor';
    editBtn.setAttribute('aria-label', 'Open the drawing editor');
    editBtn.addEventListener('click', () => {
      openEditor();
    });
    return editBtn;
  }

  /**
   * The card for a trace with more shapes than the editor
   * lists. No editor button: there is no drawing to open. The card is a
   * status region; the caller announces the sentence once.
   */
  function showRefusalCard(count) {
    const { badge: badgeText, sentence } =
      svgGeometry().preparer.shapeCapRefusal(count);
    cardRefuses = true;
    statusCard.innerHTML = '';
    const badge = document.createElement('span');
    badge.className = 'svg-prep-status-badge';
    badge.textContent = badgeText;
    badge.dataset.level = 'error';
    statusCard.appendChild(badge);
    const guidance = document.createElement('p');
    guidance.className = 'svg-prep-status-guidance';
    guidance.textContent = sentence;
    statusCard.appendChild(guidance);
    statusCard.style.display = '';
  }

  /**
   * What a conversion's last prepare step writes (the card,
   * the raw drawing, the analysis), taken before the run so a Cancel that
   * lands after that step can put it all back: a canceled conversion
   * changes nothing. The card's NODES are kept, not their markup, because
   * the editor button's listener lives on the node.
   */
  function snapshotDesign() {
    return {
      rawSvg: currentRawSvg,
      analysis: currentSvgAnalysis,
      plan: currentPlan,
      fileName: currentFileName,
      trace: lastTrace,
      cardNodes: Array.from(statusCard.childNodes),
      cardDisplay: statusCard.style.display,
    };
  }

  function restoreDesign(before) {
    currentRawSvg = before.rawSvg;
    currentSvgAnalysis = before.analysis;
    currentPlan = before.plan;
    currentFileName = before.fileName;
    lastTrace = before.trace;
    statusCard.replaceChildren(...before.cardNodes);
    statusCard.style.display = before.cardDisplay;
    deferredEditorOpen = null;
  }

  /**
   * Whether this control holds a map's drawing, whose shapes are classed one
   * by one in the map's own editor (see setEditorDoorExclusions).
   */
  function isMapDrawing() {
    return editorDoorExclusions.has(param.name);
  }

  /**
   * The card for a drawing. A map's speaks only of what stops or limits its
   * drawing: the rest of the card is about a charm.
   */
  function showStatusCard(analysis) {
    updateStatusCard(analysis);
    const speaks =
      !isMapDrawing() ||
      analysis.status === 'too_complex' ||
      analysis.status === 'unsupported';
    statusCard.style.display = speaks ? '' : 'none';
  }

  function updateStatusCard(analysis, extraWarnings = null) {
    cardRefuses = false;
    statusCard.innerHTML = '';
    const badge = document.createElement('span');
    badge.className = 'svg-prep-status-badge';
    const count = analysis.elements.length;
    // A drawing a person has prepared in the editor says so, whatever the
    // analyzer thought of it on the way in, and keeps the door open: once the
    // editor has closed, this card is the only way back into it. Matched on
    // the raw drawing as well as the name, so a new picture under an old name
    // is not called prepared.
    const stored = currentFileName ? getSvgPrepMetadata(currentFileName) : null;
    const prepared = Boolean(
      stored && stored.preparedSvg && stored.rawSvg === currentRawSvg
    );

    if (prepared && analysis.status !== 'too_complex') {
      badge.textContent = 'Prepared in the drawing editor.';
      badge.dataset.level = 'ready';
      statusCard.appendChild(badge);
      statusCard.appendChild(createStatusEditButton());
    } else if (analysis.recommendation === 'pass_through') {
      // "Using original, OpenSCAD merges these automatically" is true for a
      // charm, where a merge is the whole answer, and the wrong sentence
      // entirely for a stencil, where merging every shape into one turns a
      // drawing into a single silhouette hole. On a tile that makes plates, the
      // same drawing gets a sentence that says there is something to decide and
      // a way to go and decide it.
      // "SVG Ready" is for a drawing with a shape in it. An empty one says so,
      // and offers no editor, because there is nothing to edit.
      if (count === 0) {
        badge.textContent = 'Nothing was kept from this picture.';
        badge.dataset.level = 'warn';
        statusCard.appendChild(badge);
        return;
      }
      badge.textContent =
        plateParams.length > 0
          ? `${count} shapes, no colors yet. Open the editor to say what each one gets.`
          : count > 1
            ? `Using original (${count} shapes). OpenSCAD merges these automatically.`
            : 'SVG Ready';
      badge.dataset.level = 'ready';
      statusCard.appendChild(badge);
      statusCard.appendChild(createStatusEditButton());
    } else if (analysis.recommendation === 'auto_prepare') {
      badge.textContent = `Simplified ${count} shapes for 3D printing`;
      badge.dataset.level = 'ready';
      statusCard.appendChild(badge);
      statusCard.appendChild(createStatusEditButton());
    } else if (
      analysis.status === 'needs_review' ||
      // A sound drawing whose combine would outrun the budget is sent to the
      // editor with its status left at 'ready'. Without this branch the card
      // would be blank while the editor is open, with no way back into it after
      // Apply or Close.
      (analysis.status === 'ready' && analysis.recommendation === 'open_editor')
    ) {
      // The things in the list are shapes; "elements" is a code word.
      badge.textContent = `Needs review (${count} shapes)`;
      badge.dataset.level = 'review';
      statusCard.appendChild(badge);
      statusCard.appendChild(createStatusEditButton());
    } else if (analysis.status === 'unsupported') {
      badge.textContent = 'Unsupported features';
      badge.dataset.level = 'unsupported';
      statusCard.appendChild(badge);

      if (analysis.warnings && analysis.warnings.length > 0) {
        const ul = document.createElement('ul');
        ul.className = 'svg-prep-status-warnings';
        analysis.warnings.forEach((w) => {
          const li = document.createElement('li');
          li.textContent = w;
          ul.appendChild(li);
        });
        statusCard.appendChild(ul);
      }
      statusCard.appendChild(createStatusEditButton());
    } else if (analysis.status === 'too_complex') {
      badge.textContent = `Too complex (${analysis.elementCount ?? '?'} elements)`;
      badge.dataset.level = 'error';
      statusCard.appendChild(badge);

      if (analysis.warnings && analysis.warnings.length > 0) {
        const guidance = document.createElement('p');
        guidance.className = 'svg-prep-status-guidance';
        guidance.textContent = analysis.warnings[0];
        statusCard.appendChild(guidance);
      }
    }

    if (extraWarnings && extraWarnings.length > 0) {
      const ul = document.createElement('ul');
      ul.className = 'svg-prep-status-warnings';
      extraWarnings.forEach((w) => {
        const li = document.createElement('li');
        li.textContent = w;
        ul.appendChild(li);
      });
      statusCard.appendChild(ul);
    }

    // The Design card's summary line: what the plates will be, once a plan
    // has been applied. A color can be painted twice, so the two counts are
    // not the same number.
    if (currentPlan) {
      const summary = document.createElement('p');
      summary.className = 'svg-prep-status-plan';
      const colours = currentPlan.palette.length;
      const plates = currentPlan.order.length;
      summary.textContent =
        `${colours} ${colours === 1 ? 'color' : 'colors'}, ` +
        `${plates} ${plates === 1 ? 'plate' : 'plates'}.`;
      statusCard.appendChild(summary);
    }
  }

  function handleEditorApply(result) {
    if (!result) return;
    // The stencil purpose's color plan rides with the drawing, so the
    // plates that come out follow what the person said and not the automatic
    // first pass. Null for a relief tile, which has no plan.
    currentPlan =
      workspace && typeof workspace.getPlan === 'function'
        ? workspace.getPlan()
        : null;
    const overrides = workspace ? workspace.getRoleOverrides() : null;
    const offsetOverrides = workspace ? workspace.getOffsetOverrides() : null;
    const deleted = workspace ? workspace.getDeletedIndices() : null;
    // The Layer column travels with the roles and offsets, in the same
    // ORIGINAL-index numbering, so reopening the design finds the layers the
    // person set rather than re-suggesting over the top of them.
    const layerResult = workspace ? workspace.getLayerAssignments() : null;
    const prepLayers = layerResult?.limit ? layerResult.layers : null;
    if (currentFileName) {
      setSvgPrepMetadata(currentFileName, {
        rawSvg: currentRawSvg,
        preparedSvg: result,
        prepOverrides: overrides,
        prepOffsets: offsetOverrides,
        prepDeleted: deleted,
        prepLayers,
        prepPlan: currentPlan,
        // The crop this drawing went through, for the record. The
        // drawing saved IS the cropped one, so nothing is re-clipped on the
        // way back in.
        prepCrop: lastCrop,
        // The key the result above is trusted by on a
        // reopen; the editor compares it with the choices it restores.
        prepKey:
          workspace && typeof workspace.choicesKey === 'function'
            ? workspace.choicesKey()
            : null,
      });
    }
    // After the metadata, so the card can see the prepared drawing.
    if (currentSvgAnalysis) updateStatusCard(currentSvgAnalysis);
    const svgDataUrl = svgToDataUrl(result);
    const fileObj = {
      name: currentFileName || 'prepared.svg',
      size: result.length,
      type: 'image/svg+xml',
      data: svgDataUrl,
    };
    // The same ring engine the editor's own preview used, so the layer
    // files agree with what the person just looked at and cost what the
    // preview cost rather than seconds of the pairwise flatten.
    withEditorChoices((ringEngine, choices) => {
      emitFileValue(fileObj, prepLayers, ringEngine, choices);
      if (fileUploadListener) fileUploadListener(param.name, fileObj);
      announceChange('SVG prepared for OpenSCAD');
    });
  }

  /**
   * Calls back with the editor's ring engine and what the layer files need of a
   * person's choices. An editor opened as it was left can be applied before its
   * engine is in, and an Offset cannot do without one: only then is it waited for.
   */
  function withEditorChoices(use) {
    const ringEngine = workspace?.getRingEngine?.() ?? ringEngineModule;
    const choices = {
      roles: workspace?.getRoleOverrides?.() ?? null,
      deleted: workspace?.getDeletedIndices?.() ?? null,
      offsets: workspace?.getOffsetUnits?.() ?? null,
    };
    if (ringEngine || !choices.offsets?.some(Boolean)) use(ringEngine, choices);
    else ensureRingEngine().then((engine) => use(engine, choices));
  }

  /**
   * The editor was closed without Apply or Keep original. Nothing
   * about the design changes: the value the model holds is the value it keeps,
   * whether that is the original drawing or a version applied earlier. Only
   * the card is redrawn, so it says what the drawing is and offers the editor.
   */
  /**
   * The editor's charm view asked for a draft of the charm with the
   * drawing as it is now. The file object and its companions are built as
   * Apply builds them, and the app draws them through the preview alone -
   * nothing is written, so Undo never steps through drafts and Close leaves
   * the committed design standing.
   */
  /**
   * Crop the drawing's source to the rectangle the editor said, then
   * show the result. A traced picture is cropped in its pixels and traced
   * again through the job and its dialog; a vector drawing is clipped (the
   * clip loads with the ring engine, on demand). One level of undo, this
   * session. The rectangle is in the drawing's units. For a traced picture
   * those are the pixels of the copy the trace worked on, which is smaller
   * than the picture itself when the picture was over the pixel cap or came
   * from a camera, so the picture is cropped by the insets instead: shares
   * of the whole, the same on the copy and on the picture.
   */
  async function handleEditorCrop(rect, insets) {
    if (!currentRawSvg) return;
    const before = {
      rawSvg: currentRawSvg,
      fileName: currentFileName,
      imageData: inkSourceImageData,
      sourceDataUrl: inkSourceDataUrl,
      trace: lastTrace,
      metadata: currentFileName ? getSvgPrepMetadata(currentFileName) : null,
    };
    if (lastTrace && inkSourceImageData && inkControls) {
      const pixelRect = insetRect(
        {
          x: 0,
          y: 0,
          width: inkSourceImageData.width,
          height: inkSourceImageData.height,
        },
        insets
      );
      const cropped = cropImageDataRect(inkSourceImageData, pixelRect);
      inkSourceImageData = cropped;
      inkSourceDataUrl = imageDataToDataUrl(cropped);
      currentQuickLook = quickLook(cropped);
      cropUndo = before;
      lastCrop = { rect: pixelRect, insets, source: 'picture' };
      reopenSentence = (n) => EDITOR_S.cropped(n);
      try {
        await applyTracedImage(inkControls.getSettings(), {
          announceResult: false,
          startedBy: 'person',
        });
      } finally {
        reopenSentence = null;
      }
      return;
    }
    let cropSvgDrawing;
    try {
      ({ cropSvgDrawing } = await import('./svg-crop.js'));
    } catch (err) {
      console.error('[Crop] did not load:', err);
      announceChange(partNotLoaded(NOT_DONE.cropped));
      return;
    }
    let clipped;
    try {
      clipped = cropSvgDrawing(currentRawSvg, rect);
    } catch (err) {
      // The rectangle keeps nothing: said, and the editor stays as it was.
      announceChange(EDITOR_S.cropNothing);
      console.warn('[Crop] refused:', err.message);
      return;
    }
    cropUndo = before;
    lastCrop = { rect, insets, source: 'drawing' };
    await showCroppedDrawing(clipped.svg, (n) => EDITOR_S.cropped(n), null);
  }

  /** Put back what the last crop replaced. */
  async function handleUndoCrop() {
    if (!cropUndo) return;
    const before = cropUndo;
    cropUndo = null;
    lastCrop = null;
    inkSourceImageData = before.imageData;
    inkSourceDataUrl = before.sourceDataUrl;
    if (before.imageData) currentQuickLook = quickLook(before.imageData);
    currentFileName = before.fileName;
    if (before.fileName) setSvgPrepMetadata(before.fileName, before.metadata);
    await showCroppedDrawing(
      before.rawSvg,
      (n) => EDITOR_S.cropUndone(n),
      before.trace
    );
  }

  /**
   * The crop beside Start. "Crop first" before this picture has
   * converted; "Crop" after, when it is the same crop the editor offers.
   */
  function offerCropButton() {
    if (!inkSourceImageData) return;
    if (convertedOnce) {
      traceProgress.offerCrop(EDITOR_S.crop, EDITOR_S.cropLabel);
    } else {
      traceProgress.offerCrop();
    }
  }

  /**
   * Crop first. The editor opens on the picture itself, straight into
   * the crop view, with nothing converted: the person slides the four edges
   * onto the part that matters, and Save crop converts that part as their
   * own press. Cancel or Escape closes the editor with nothing converted and
   * puts focus back on the button. A conversion that started by itself
   * (a small quick picture) is stopped first: the crop's own
   * conversion is the one the person wants, and it comes after.
   */
  async function openEditorOnPicture() {
    if (!inkSourceImageData || !inkSourceDataUrl) return false;
    if (conversionJob && conversionJob.isRunning()) conversionJob.cancel();
    const editor = await getEditor();
    if (!editor || !inkSourceImageData) return false;
    const { width, height } = inkSourceImageData;
    editor.open(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"></svg>`,
      { elements: [], warnings: [], recommendation: 'pass_through' },
      editorOptions({
        startInCropView: true,
        pictureHref: inkSourceDataUrl,
        pictureBox: { x: 0, y: 0, width, height },
        onCrop: handlePictureCrop,
        onClose: handleCropFirstClose,
      })
    );
    return true;
  }

  /** The picture cropped in its pixels, then converted as a press. */
  async function handlePictureCrop(rect, insets) {
    if (!inkSourceImageData || !inkControls) return;
    const before = {
      rawSvg: currentRawSvg,
      fileName: currentFileName,
      imageData: inkSourceImageData,
      sourceDataUrl: inkSourceDataUrl,
      trace: lastTrace,
      metadata: currentFileName ? getSvgPrepMetadata(currentFileName) : null,
    };
    const cropped = cropImageDataRect(inkSourceImageData, rect);
    inkSourceImageData = cropped;
    inkSourceDataUrl = imageDataToDataUrl(cropped);
    currentQuickLook = quickLook(cropped);
    traceProgress.setNote(quickLookSentence(currentQuickLook));
    // A picture that had converted keeps the editor's one-level Undo crop;
    // one nothing had converted has no drawing to put back.
    cropUndo = currentRawSvg ? before : null;
    lastCrop = { rect, insets, source: 'picture' };
    // The dialog returns focus to the button the crop began from.
    traceProgress.cropButton.focus();
    reopenSentence = (n) => EDITOR_S.cropped(n);
    try {
      await applyTracedImage(inkControls.getSettings(), {
        // The editor says the crop as it opens; a map's drawing opens none.
        announceResult: isMapDrawing(),
        startedBy: 'person',
      });
    } catch {
      // applyTracedImage reports every failure itself and re-throws;
      // nobody awaits a crop view's Save, so the rejection ends
      // here rather than as an unhandled one.
    } finally {
      reopenSentence = null;
    }
  }

  /** The crop view left without a crop; the button gets focus back. */
  function handleCropFirstClose() {
    handleEditorClose();
    if (traceProgress.cropButton && !traceProgress.cropButton.hidden) {
      traceProgress.cropButton.focus();
    }
  }

  /**
   * A drawing that replaced the current one by a crop or its undo: analyzed
   * and emitted the way a chosen file is, then the editor on it. When the
   * metadata already knows the drawing (an undo), the analysis path says
   * nothing, so the editor is opened here with the sentence.
   */
  async function showCroppedDrawing(svg, sentence, trace) {
    await loadSvgGeometry();
    reopenSentence = sentence;
    let processed;
    try {
      processed = processSvgForOpenScad(svg, { deferOpen: true, trace });
    } finally {
      reopenSentence = null;
    }
    const reopen = takeDeferredEditorOpen();
    const fileObj = {
      name: currentFileName || 'drawing.svg',
      size: processed.length,
      type: 'image/svg+xml',
      data: svgToDataUrl(processed),
    };
    // As a chosen file does, the companions flatten with the ring
    // engine, so wait for it rather than fall back to the pairwise chain.
    if (layerParams.length > 0) await ensureRingEngine();
    emitFileValue(fileObj);
    if (fileUploadListener) fileUploadListener(param.name, fileObj);
    if (reopen) reopen();
    else {
      openEditor({
        openedSentence: sentence(currentSvgAnalysis?.elements?.length || 0),
      });
    }
  }

  function handleEditorDraft(result, prepLayers = null) {
    if (!result || !draftRenderer) return;
    const svgDataUrl = svgToDataUrl(result);
    const fileObj = {
      name: currentFileName || 'prepared.svg',
      size: result.length,
      type: 'image/svg+xml',
      data: svgDataUrl,
    };
    withEditorChoices((ringEngine, choices) => {
      draftRenderer(
        param.name,
        fileObj,
        buildEmissionExtra(fileObj, prepLayers, ringEngine, choices)
      );
    });
  }

  function handleEditorClose() {
    if (currentSvgAnalysis) updateStatusCard(currentSvgAnalysis);
    // The card was drawn again, its "Open the drawing editor" with it, and
    // the editor that had focus is hidden: back to the button that opened
    // it, the header's or the control's while it still shows, else the
    // card's new one, never the page body.
    const opener = lastOpener;
    lastOpener = null;
    const shown =
      opener?.isConnected &&
      !opener.hidden &&
      !opener.classList.contains('hidden');
    // On a short screen the editor closed the Customizer column for its
    // width and is opening it again this moment: the button inside it takes
    // the focus only once the column shows it, so the focus is asked for a
    // frame at a time until it lands.
    focusWhenShown(
      shown ? opener : statusCard.querySelector('.svg-prep-edit-btn') || door
    );
  }

  function focusWhenShown(el, tries = 30) {
    if (!el || typeof el.focus !== 'function') return;
    el.focus();
    if (document.activeElement === el || tries <= 0) return;
    requestAnimationFrame(() => focusWhenShown(el, tries - 1));
  }

  function handleEditorKeep() {
    if (!currentRawSvg) return;
    currentPlan = null;
    if (currentFileName) {
      setSvgPrepMetadata(currentFileName, {
        rawSvg: currentRawSvg,
        preparedSvg: null,
        prepOverrides: null,
        prepOffsets: null,
        prepDeleted: null,
        prepLayers: null,
        prepPlan: null,
      });
    }
    // After the metadata, so the card no longer calls the drawing prepared.
    if (currentSvgAnalysis) updateStatusCard(currentSvgAnalysis);
    const svgDataUrl = svgToDataUrl(currentRawSvg);
    const fileObj = {
      name: currentFileName || 'original.svg',
      size: currentRawSvg.length,
      type: 'image/svg+xml',
      data: svgDataUrl,
    };
    emitFileValue(fileObj);
    if (fileUploadListener) fileUploadListener(param.name, fileObj);
    announceChange('Keeping original SVG');
  }

  /**
   * Analyze and optionally prepare an SVG when the svg_preparer flag is on.
   * Shows the status card and opens the editor for complex/ambiguous SVGs.
   * Falls back to the legacy silent-prep when the flag is off.
   * @param {string} rawSvgText
   * @returns {string} SVG text to use (prepared or original)
   */
  /**
   * Build the ink-mode panel, once, on the first picture that needs it.
   * Lazily imported: a project with no image parameter never loads it.
   */
  async function ensureInkControls() {
    if (inkControls) {
      inkControlsContainer.hidden = false;
      return inkControls;
    }
    const { createInkControls } = await import('./ink-controls.js');
    inkControls = createInkControls({
      idPrefix: `ink-${param.name}`,
      announce: announceChange,
      // The tile that declares plates is a stencil; every other host
      // of this control is relief, and its words say so.
      purpose: plateParams.length > 0 ? 'stencil' : 'relief',
      // A map's lines are classed one by one, and a relief's put on layers
      // one by one, so both offer to set touching lines apart. A stencil
      // is one cut, its lines never apart.
      separation: isMapDrawing()
        ? 'class'
        : plateParams.length > 0
          ? false
          : 'layer',
      runsBySelf: () =>
        (conversionJob && conversionJob.isRunning()) || changeRunsBySelf(),
      startLabel,
      onChange: (settings) => {
        clearTimeout(inkRetraceTimer);
        inkRetraceTimer = setTimeout(() => {
          // A change never re-runs by itself: Convert again is offered
          // and the press is the person's. A conversion already running
          // is superseded either way: the person is waiting on it, and
          // the newest settings are what they want; it keeps the
          // standing it had, so a person-started run's dialog stays.
          const running = conversionJob && conversionJob.isRunning();
          if (!running && !changeRunsBySelf()) {
            traceProgress.offer(startLabel());
            traceProgress.setNote(settingsChangedNote());
            settingsNoteShown = true;
            return;
          }
          // applyTracedImage re-throws after reporting, and this call
          // is a timer callback with nobody to await it. The catch exists only
          // so a re-trace failure cannot become an unhandled rejection - the
          // user has already been shown and told, in applyTracedImage itself.
          applyTracedImage(settings, {
            announceResult: false,
            startedBy: running ? runningStartedBy : 'self',
          }).catch(() => {});
        }, 180);
      },
    });
    inkControlsContainer.appendChild(inkControls.element);
    inkControlsContainer.hidden = false;
    return inkControls;
  }

  /**
   * Trace the held pixels with the given ink settings and mount the result as
   * this parameter's value.
   *
   * @param {Object} settings - From the ink panel
   * @param {Object} [options]
   * @param {boolean} [options.announceResult]
   */
  /**
   * Stop whatever conversion is running, and say so once.
   *
   * The page can do this at any moment because the work is in a worker:
   * terminate() returns in a fraction of a millisecond and the next
   * main-thread tick follows immediately.
   */
  function cancelConversion() {
    if (!conversionJob || !conversionJob.isRunning()) return;
    conversionJob.cancel();
    traceProgress.finish();
    traceProgress.offer('Start conversion');
    if (conversionDialog) conversionDialog.close();
    fileInfo.textContent = 'Conversion canceled';
    fileInfo.removeAttribute('aria-busy');
    fileButton.disabled = false;
    if (inkControls) inkControls.setFailed('Conversion canceled');
    // One action, one announcement.
    announceChange('Conversion canceled');
  }

  /** Begin a conversion of the picture already read, with the current settings. */
  function startConversion(opts = {}) {
    if (!inkSourceImageData || !inkControls) return Promise.resolve();
    return applyTracedImage(inkControls.getSettings(), opts).catch(() => {});
  }

  /**
   * Hand a traced drawing to the model as the design file.
   *
   * Used by Undo, which puts back the drawing as the tracer produced it -
   * credit line and all - without tracing the picture again. The trace is the
   * expensive part and it has not changed; only the decision about the caption
   * has.
   *
   * @param {string} svgText the drawing to emit
   * @param {object|null} summary the ink summary that produced it
   */
  async function emitTracedSvg(svgText, summary) {
    await loadSvgGeometry();
    const processedSvg = processSvgForOpenScad(svgText, {
      trace: { summary, creditRemoved: false },
    });
    const convertedFile = {
      name: inkSourceFileName,
      size: processedSvg.length,
      type: 'image/svg+xml',
      data: svgToDataUrl(processedSvg),
    };
    const pathCount = svgGeometry().preparer.countTracedShapes(svgText);
    if (inkControls) inkControls.setSummary(summary, pathCount);
    if (layerParams.length > 0) await ensureRingEngine();
    emitFileValue(convertedFile);
    if (fileUploadListener) fileUploadListener(param.name, convertedFile);
    // One action, one announcement: pressing Undo is the action, and what it
    // produced is the sentence.
    announceChange(
      `Credit line put back: ${pathCount} ${pathCount === 1 ? 'shape' : 'shapes'}`
    );
  }

  /**
   * Trace the held pixels with the given ink settings and mount the result as
   * this parameter's value: one job, behind one dialog.
   *
   * The dialog stands in front of the page from the moment a conversion is
   * under way until the charm has taken the result, with the stage the page
   * is actually in and a Cancel that lands between stages. The editor, when
   * the drawing needs a look, opens only AFTER the dialog has gone: an editor
   * opened behind an inert page could neither take focus nor say it had
   * opened.
   *
   * @param {Object} settings - From the ink panel
   * @param {Object} [options]
   * @param {boolean} [options.announceResult]
   * @param {'person'|'self'} [options.startedBy] - Who started it. A press on
   *   Start shows the dialog at once; a conversion that started by itself
   *   (a small picture the quick look called quick) shows it only if
   *   the job is still running after the quick band, so a sub-second
   *   conversion never flashes a dialog at somebody who pressed nothing.
   */
  async function applyTracedImage(
    settings,
    { announceResult = false, startedBy = 'self' } = {}
  ) {
    if (!inkSourceImageData) return;
    const geometry = isSvgGeometryLoaded()
      ? svgGeometry()
      : await loadSvgGeometry();
    const {
      countTracedShapes,
      isOverListCap,
      shapeCapRefusal,
      analyzeSvgAsync,
    } = geometry.preparer;
    const { removeCreditLineAsync } = geometry.creditLine;
    runningStartedBy = startedBy;
    // Read BEFORE Start is hidden: focus leaves a hidden button for the body,
    // and the dialog needs to know where to put it back.
    const focusBefore = document.activeElement;
    if (inkControls) inkControls.setBusy(true);
    traceProgress.show();
    // A conversion that started by itself keeps Crop first on offer;
    // a press on it ends this run and opens the crop (openEditorOnPicture).
    traceProgress.begin({ keepCrop: startedBy === 'self' });
    // The change the note announced is being converted now.
    if (settingsNoteShown) {
      traceProgress.setNote('');
      settingsNoteShown = false;
    }
    const job = ensureConversionJob();
    const dialog = ensureConversionDialog();
    const showDialog = () => {
      if (!dialog.isOpen()) {
        dialog.open(sourceFileLabel || inkSourceFileName, {
          returnTo: focusBefore,
        });
      }
    };
    let graceTimer = null;
    if (startedBy === 'person') {
      showDialog();
    } else {
      graceTimer = setTimeout(() => {
        if (job.isRunning()) showDialog();
      }, COST_BANDS.quickMs);
    }
    let openEditorAfter = null;
    // The first two prepare steps are pure; the third writes
    // the card and the drawing. Kept from before the run so a Cancel that
    // lands after the third step puts the control back exactly as it was.
    const before = snapshotDesign();
    let touched = false;
    let tracedCount = 0;
    try {
      const outcome = await job.run({
        imageData: inkSourceImageData,
        // Unfolded, a two-color logo arrives as 553 shapes, because
        // the anti-aliased edge between the two colors is quantized
        // into four colors of its own. They are folded back into the
        // colors they sit between, relief only: a stencil is painted
        // by hand, and a cat's green eyes at under a percent are the
        // point of it.
        settings: {
          ...settings,
          // What this picture is and how wide it prints, so the
          // worker can work a camera picture at the print's cell and floor
          // its specks at the printed size. A file gets none of it: the
          // quick look's verdict is the gate, and its switches start off.
          camera: !!(currentQuickLook && currentQuickLook.camera),
          mmPerPixel: printedWidthForPicture() / inkSourceImageData.width,
          // A map knows its print size before it converts; a relief's is
          // often a guess changed after, so its lines come apart by the
          // picture's own size.
          ...(isMapDrawing() ? {} : { separateAtPictureSize: true }),
          ...(plateParams.length === 0
            ? { shareFloor: RELIEF_COLOUR_SHARE_FLOOR }
            : {}),
        },
        // A trace with more shapes than the editor lists is turned away here,
        // the moment the worker is done, before the credit line or any parse.
        // The count is a regex over the traced text, two milliseconds on a
        // megabyte. Otherwise a 3,939-shape Colors run on a photograph would be
        // parsed for 5.1 s at 4x, refused by the analyzer as too complex, and
        // emitted to the model anyway as a 1.89 MB design.
        refuse: ({ svg: traced }) => {
          tracedCount = countTracedShapes(traced);
          return isOverListCap(tracedCount)
            ? shapeCapRefusal(tracedCount).sentence
            : null;
        },
        // Preparing the drawing, in three steps with a checkpoint between
        // each, so a Cancel lands inside the stage and not after it:
        // the credit line; the analysis, sliced inside; then the card, the
        // count and the panel. The editor's opening is held back (deferOpen)
        // until the dialog is gone.
        prepare: [
          async ({ svg: traced, summary }, { checkpoint }) => {
            // A stock icon arrives with its attribution printed along the
            // bottom, and traced that is forty-odd shapes of unreadable
            // specks rather than a caption. Taking it off is the default, and
            // Undo below puts the whole drawing back exactly as it was traced.
            // In slices: on a traced photograph this pass is one box per ring,
            // hundreds of them.
            const credit = await removeCreditLineAsync(
              traced,
              {},
              { checkpoint }
            );
            return { credit, summary };
          },
          async ({ credit, summary }, { checkpoint }) => {
            const analysis = await analyzeSvgAsync(credit.svg, { checkpoint });
            return { credit, summary, analysis };
          },
          ({ credit, summary, analysis }) => {
            // The analyzer's own cap is the second line behind the gate
            // above; a count the two disagree on ends here, never emitted.
            if (analysis.recommendation === 'reject') {
              tracedCount = analysis.elementCount || tracedCount;
              throw new TraceRefused(shapeCapRefusal(tracedCount).sentence, {
                svg: credit.original,
                summary,
              });
            }
            touched = true;
            const svg = credit.svg;
            currentFileName = inkSourceFileName;
            // The picture this drawing came from, for a
            // control rebuilt with the drawing later. In memory only.
            pictureByFile[inkSourceFileName] = {
              dataUrl: inkSourceDataUrl,
              label: sourceFileLabel,
              settings: { ...settings },
              trace: { summary, creditRemoved: credit.removed > 0 },
              // The traced drawing itself: a conversion nobody has applied
              // writes no metadata, and the card needs the drawing back.
              rawSvg: svg,
            };
            const processedSvg = processSvgForOpenScad(svg, {
              deferOpen: true,
              trace: { summary, creditRemoved: credit.removed > 0 },
              analysis,
            });
            openEditorAfter = takeDeferredEditorOpen();
            const pathCount = countTracedShapes(svg);
            if (inkControls) {
              // The Colors mode has its own sentence: the ink summary is
              // about how much of a picture counted as a line, which is not
              // a question this mode asks. It also feeds the wall-colour
              // list, which cannot be offered until the colors are known.
              if (summary && summary.mode === 'colours') {
                inkControls.setColourResult(summary.colours, {
                  factor: summary.downscale ? summary.downscale.factor : null,
                  working: summary.working || null,
                  specks: summary.specksDropped || 0,
                  printedWidthMm: summary.printedWidthMm,
                });
              } else {
                inkControls.setSummary(summary, pathCount, {
                  creditLine:
                    credit.removed > 0
                      ? {
                          removed: credit.removed,
                          onUndo: () => emitTracedSvg(credit.original, summary),
                        }
                      : null,
                });
              }
            }
            return { processedSvg, pathCount };
          },
        ],
        // Updating the charm: the emit.
        update: async ({ processedSvg, pathCount }, { checkpoint }) => {
          // A conversion that kept nothing is not a design. The file
          // value stays as it was: the picture is still there, the settings
          // are still there, and Convert again is the next thing to press.
          if (pathCount === 0) return { pathCount, emitted: false };
          const convertedFile = {
            name: inkSourceFileName,
            size: processedSvg.length,
            type: 'image/svg+xml',
            data: svgToDataUrl(processedSvg),
          };
          // Wait for the ring engine before emitting, so the layer
          // companions are flattened by it rather than by the
          // pairwise chain. The chunk is already on its way (started when
          // the file was chosen), so this costs nothing on the second
          // picture and a chunk fetch on the first.
          if (layerParams.length > 0) await ensureRingEngine();
          // The last moment a Cancel can land. The data URL is built
          // and nothing is written yet; after the emit there is nothing to
          // cancel, and the model has the drawing.
          await checkpoint();
          delete container.dataset.picture;
          emitFileValue(convertedFile);
          if (fileUploadListener) {
            fileUploadListener(param.name, convertedFile);
          }
          return { pathCount, emitted: true };
        },
      });

      // Start is back on screen BEFORE the dialog closes, so the focus the
      // dialog took from it has somewhere visible to return to; then the page
      // is live again before anything is said or opened.
      clearTimeout(graceTimer);
      convertedOnce = true;
      traceProgress.finish();
      traceProgress.offer('Convert again');
      offerCropButton();
      dialog.close();
      const { pathCount, emitted } = outcome;

      if (!emitted) {
        if (sourceFileLabel) {
          fileInfo.textContent = `${sourceFileLabel}: nothing was kept from this picture.`;
          fileInfo.title = sourceFileLabel;
          fileInfo.className = 'file-info';
        }
        fileInfo.removeAttribute('aria-busy');
        if (announceResult) {
          announceChange(
            'Nothing was kept from this picture. Try another setting, or another mode, and convert again.'
          );
        }
        return;
      }

      // The converted name belongs here, not in one caller, so that every way
      // of starting a conversion - the button, a re-run after a settings
      // change, or the small picture that starts itself - ends with the file
      // control saying the same true thing.
      if (sourceFileLabel) {
        fileInfo.textContent = `${inkSourceFileName} (converted from ${sourceFileLabel})`;
        fileInfo.title = inkSourceFileName;
        fileInfo.className = 'file-info';
      }
      fileInfo.removeAttribute('aria-busy');
      if (announceResult) {
        // One action, one announcement: the completion speaks, the
        // stages do not. The count is what a person actually wants to hear,
        // because it decides whether the drawing is workable at all.
        announceChange(
          `Converted: ${pathCount} ${pathCount === 1 ? 'shape' : 'shapes'}`,
          { source: 'conversion' }
        );
      }
      // Last, with the page live: the editor, when the drawing needs a look.
      if (openEditorAfter) openEditorAfter();
    } catch (err) {
      clearTimeout(graceTimer);
      // Superseded by a newer conversion (a setting changed while this
      // one ran): the newer one owns the panel and the dialog from here, so
      // this one leaves without touching either, and without a word.
      if (err instanceof TraceCancelled && err.reason === 'superseded') return;
      if (err instanceof TraceRefused) {
        // Nothing was prepared and nothing was emitted: the
        // model keeps whatever design it had, the picture and its settings
        // stay, and Convert again is the next press. The card says what
        // happened and what to try, once; the panel still shows what the
        // worker found, quietly, so "fewer colors" has its list to point at.
        convertedOnce = true;
        traceProgress.finish();
        traceProgress.offer('Convert again');
        offerCropButton();
        dialog.close();
        showRefusalCard(tracedCount);
        if (sourceFileLabel) {
          fileInfo.textContent = `${sourceFileLabel}: too many shapes to work with.`;
          fileInfo.title = sourceFileLabel;
          fileInfo.className = 'file-info';
        }
        fileInfo.removeAttribute('aria-busy');
        const summary = err.traced ? err.traced.summary : null;
        if (inkControls) {
          if (summary && summary.mode === 'colours') {
            inkControls.setColourResult(summary.colours, {
              factor: summary.downscale ? summary.downscale.factor : null,
              working: summary.working || null,
              specks: summary.specksDropped || 0,
              printedWidthMm: summary.printedWidthMm,
            });
          } else {
            inkControls.setSummary(summary, tracedCount, { quiet: true });
          }
        }
        announceChange(err.sentence);
        return;
      }
      traceProgress.finish();
      traceProgress.offer('Start conversion');
      dialog.close();
      // A cancel is not a failure and must not be reported as one. Its one
      // announcement was already made by cancelConversion, which is the action
      // the person took.
      if (err instanceof TraceCancelled) {
        // A Cancel that landed after the card was written
        // (the third step, or the emit's own checkpoint) puts the control
        // back as it was. A canceled conversion changes nothing.
        if (touched) restoreDesign(before);
        if (err.reason === 'cancelled') return;
        throw err;
      }
      const notLoaded = partDidNotLoad(err)
        ? partNotLoaded(
            convertedOnce
              ? NOT_DONE.retraced
              : NOT_DONE.read(sourceFileLabel || inkSourceFileName)
          )
        : null;
      const shown = notLoaded || `Conversion failed: ${err.message}`;
      fileInfo.textContent = shown;
      fileInfo.className = 'file-info file-info--error';
      // setBusy wrote "Re-reading the picture…" and only setSummary clears it,
      // so without this the ink panel would still claim work was under way.
      if (inkControls) inkControls.setFailed(shown);
      announceChange(notLoaded || `Image conversion failed: ${err.message}`);
      console.error('[ImageImport] Conversion error:', err);
      // Re-thrown, not swallowed: returning normally would let the awaiting
      // caller run on and overwrite the message above with "<name>.svg
      // (converted from <name>.png)" - the control claiming success while
      // wearing the error class, the model parameter empty, and "Preview
      // ready" over the previous design. The caller's own catch does its job.
      throw err;
    }
  }

  function processSvgForOpenScad(
    rawSvgText,
    { deferOpen = false, trace = null, analysis: given = null } = {}
  ) {
    // The trace's line widths, when this drawing came from a
    // trace, so the editor's advisory can speak; a plain upload has none.
    lastTrace = trace;
    // A host that has already analyzed this drawing (in slices,
    // behind the dialog, where a Cancel can land) hands the analysis in, so
    // the drawing is not parsed a second time here.
    // While a conversion dialog stands in front of the page, the
    // editor's opening is handed back to the caller instead of started here,
    // so it opens once the page is live again.
    const requestOpen = (extra) => {
      // Asked for here, so the empty editor's own request is answered.
      openAfterChoose = false;
      if (deferOpen) deferredEditorOpen = () => openEditor(extra);
      else openEditor(extra);
    };
    currentRawSvg = rawSvgText;
    // A new drawing has no plan yet; the plates start from the first pass.
    currentPlan = null;

    // Picking a new design must never leave a stale editor open.
    // dismiss() skips the keep-original callback — the old file is
    // being replaced, not kept.
    if (workspace) workspace.dismiss();

    if (!isEnabled('svg_preparer')) {
      statusCard.style.display = 'none';
      currentSvgAnalysis = null;
      return maybePrepareForOpenScad(rawSvgText);
    }

    const { analyzeSvg, prepareSvg } = svgGeometry().preparer;
    try {
      if (isMapDrawing()) {
        linkAsksEditor = false;
        currentSvgAnalysis = given || analyzeSvg(rawSvgText);
        showStatusCard(currentSvgAnalysis);
        if (currentSvgAnalysis.recommendation === 'reject') {
          announceChange(
            currentSvgAnalysis.warnings?.[0] || 'SVG is too complex to prepare'
          );
        }
        return mapDrawingSizer ? mapDrawingSizer(rawSvgText) : rawSvgText;
      }

      const stored = currentFileName
        ? getSvgPrepMetadata(currentFileName)
        : null;
      if (stored && stored.rawSvg === rawSvgText) {
        // Always re-analyze: persisted analyses lose their DOM references
        // through JSON serialization and crash the editor on restore.
        currentSvgAnalysis = given || analyzeSvg(rawSvgText);
        // The plan the person applied comes back before the plates
        // are emitted, so a reopened project cuts what it cut when it was
        // saved and not the automatic first pass.
        currentPlan = stored.prepPlan || null;
        updateStatusCard(currentSvgAnalysis);
        statusCard.style.display = '';
        return stored.preparedSvg || rawSvgText;
      }

      const analysis = given || analyzeSvg(rawSvgText);

      currentSvgAnalysis = analysis;
      updateStatusCard(analysis);
      statusCard.style.display = '';

      // A drawing that arrived by a link opens the editor whatever the
      // analysis would have decided, because editing it is what the link was
      // for. A drawing with nothing in it is the one exception: there is
      // nothing to edit, and the status card says so.
      const askedByLink = linkAsksEditor;
      linkAsksEditor = false;
      if (
        askedByLink &&
        analysis.recommendation !== 'reject' &&
        (analysis.elements?.length || 0) > 0
      ) {
        requestOpen({
          openedSentence:
            'Drawing editor open. The drawing from your link is ready to edit.',
        });
        return rawSvgText;
      }

      // A crop, or its undo, reopens the editor on the result and says
      // so, whatever the analysis alone would have done with the drawing.
      const cropSentence = reopenSentence;
      reopenSentence = null;
      if (cropSentence && analysis.recommendation !== 'reject') {
        requestOpen({
          openedSentence: cropSentence(analysis.elements?.length || 0),
        });
        return rawSvgText;
      }

      if (analysis.recommendation === 'pass_through') {
        // For a charm there is nothing to decide about a plain drawing:
        // OpenSCAD fills every shape it is given. On a tile that makes plates,
        // a drawing with no colors of its own is the task - every region is
        // base coat until somebody says otherwise - so the editor opens on it,
        // saying so. A drawing that brings its colors (a traced picture, a
        // filled SVG) already has a first pass worth looking at, and the card's
        // button is the way in.
        if (plateParams.length > 0 && !hasOwnColours(analysis)) {
          // The surface says what it found as it opens ("21 regions found,
          // no colors yet: every one starts as the base coat"), so there is
          // no second sentence to write here.
          requestOpen({});
        }
        return rawSvgText;
      }

      if (analysis.recommendation === 'reject') {
        announceChange(
          analysis.warnings?.[0] || 'SVG is too complex to prepare'
        );
        return rawSvgText;
      }

      if (analysis.recommendation === 'open_editor') {
        // Keep the original until the user explicitly applies a
        // prepared version from the editor.
        requestOpen({
          openedSentence:
            'Drawing editor open. This drawing needs a look before it is used.',
        });
        return rawSvgText;
      }

      const prepWarnings = [];
      const prepared = prepareSvg(rawSvgText, { warningsOut: prepWarnings });

      // The automatic pass subtracts every cut-out from everything, and a
      // drawing whose cut-outs cover its artwork comes out empty. An empty
      // design is nothing to apply, and applying it under "Simplified N shapes
      // for 3D printing" would render a bare charm: the card says so instead,
      // and the editor opens on the drawing so the person can say what to keep.
      if (designIsEmpty(prepared)) {
        updateStatusCard(analysis, [
          ...prepWarnings,
          'Choose what to keep in the drawing editor.',
        ]);
        const badge = statusCard.querySelector('.svg-prep-status-badge');
        if (badge) {
          badge.textContent = 'Nothing was kept by the automatic preparation.';
          badge.dataset.level = 'warn';
        }
        requestOpen({
          openedSentence:
            'Drawing editor open. The automatic preparation kept nothing of this drawing, so choose what to keep here.',
        });
        return rawSvgText;
      }

      if (prepWarnings.length > 0) {
        updateStatusCard(analysis, prepWarnings);
      }

      return prepared;
    } catch (err) {
      console.error('[SVG Preparer] Processing failed:', err);
      currentSvgAnalysis = null;

      statusCard.innerHTML = '';
      const badge = document.createElement('span');
      badge.className = 'svg-prep-status-badge';
      badge.textContent = 'Preparation failed';
      badge.dataset.level = 'error';
      statusCard.appendChild(badge);

      const guidance = document.createElement('p');
      guidance.className = 'svg-prep-status-guidance';
      guidance.textContent =
        'An error occurred while analyzing this SVG. ' +
        'Try a simpler file or use a vector editor to clean up the SVG.';
      statusCard.appendChild(guidance);
      statusCard.style.display = '';

      announceChange('SVG preparation failed. Try a simpler file.');
      return rawSvgText;
    }
  }

  // Button triggers file input
  fileButton.addEventListener('click', () => {
    fileInput.click();
  });

  // Handle file selection
  fileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    handleChosenFile(file);
  });

  /**
   * A DXF chosen for a design parameter is converted to SVG through
   * the app's own engine, the way the standalone door converts one, and then
   * takes the SVG path under its own name with the extension changed. The
   * engine's warnings go to the console; the sentence says how long it took.
   */
  async function convertChosenDxf(file) {
    const render = dxfRenderProvider ? dxfRenderProvider() : null;
    const { svgTextForFile } = await import('./svg-edit-entry.js');
    fileInfo.textContent = `Converting ${file.name}\u2026`;
    fileInfo.setAttribute('aria-busy', 'true');
    fileButton.disabled = true;
    try {
      const result = await svgTextForFile(file, null, render);
      const name = file.name.replace(/\.[^.]+$/, '.svg');
      const svgFile = new File([result.svg], name, { type: 'image/svg+xml' });
      const seconds = result.ms ? (result.ms / 1000).toFixed(1) : null;
      announceChange(
        seconds
          ? `${file.name} converted in ${seconds} seconds.`
          : `${file.name} converted.`
      );
      if (result.warnings && result.warnings.length > 0) {
        console.warn(
          '[DXF] The engine warned while converting:',
          result.warnings
        );
      }
      return svgFile;
    } finally {
      fileInfo.removeAttribute('aria-busy');
      fileButton.disabled = false;
    }
  }

  async function handleChosenFile(chosen) {
    // A drawing sent by a link asks for two things a hand-picked file
    // does not: the conversion starts without a press (the flag the overlay's
    // "Use as design" already sets, read further down), and the editor opens
    // whatever the analysis would have decided. Read once and cleared, so it
    // never leaks into the next file a person picks by hand.
    linkAsksEditor = fileInput.dataset.forgeOpenEditor === '1';
    delete fileInput.dataset.forgeOpenEditor;
    // A host's own file, which a file chosen after it replaces even when the
    // host's is the last to be read.
    const fromHost = fileInput.dataset.forgeFromHost === '1';
    delete fileInput.dataset.forgeFromHost;
    // A file the host made from the one a person chose: theirs stays named.
    const keepName = fileInput.dataset.forgeKeepName === '1';
    delete fileInput.dataset.forgeKeepName;
    const tooLarge = acceptsSvg && drawingTooLarge(chosen);
    if (tooLarge) {
      // The design stays as it was. Emptied, the input hears the same file
      // chosen again once it has been made smaller.
      fileInput.value = '';
      fileInfo.textContent = tooLarge;
      fileInfo.className = 'file-info file-info--error';
      announceChange(tooLarge);
      linkAsksEditor = false;
      return;
    }
    const run = ++fileRuns;
    isOwnFile = true;
    let file = chosen;
    if (!fromHost) {
      container.dataset.picture =
        isRasterImageFile(file.name) && acceptsSvg ? 'waiting' : 'arriving';
    }
    if (fileExtensionOf(file.name) === 'dxf' && acceptsSvg) {
      try {
        file = await convertChosenDxf(file);
      } catch (err) {
        const notLoaded = partDidNotLoad(err)
          ? partNotLoaded(NOT_DONE.converted(file.name))
          : null;
        fileInfo.textContent = notLoaded || `Conversion failed: ${err.message}`;
        fileInfo.className = 'file-info file-info--error';
        announceChange(notLoaded || `DXF conversion failed: ${err.message}`);
        console.error('[DXF] Conversion error:', err);
        linkAsksEditor = false;
        delete container.dataset.picture;
        return;
      }
    }

    if (acceptsSvg || fileExtensionOf(file.name) === 'svg') {
      try {
        await loadSvgGeometry();
      } catch (err) {
        // The browser's own message names a chunk file. It stays in the
        // console; the person hears what to do.
        const sentence = partNotLoaded(NOT_DONE.read(file.name));
        fileInfo.textContent = sentence;
        fileInfo.className = 'file-info file-info--error';
        announceChange(sentence);
        console.error('[Design] the drawing geometry did not load:', err);
        linkAsksEditor = false;
        delete container.dataset.picture;
        return;
      }
    }

    // Start the ring engine's chunk now, while the file is still being
    // read and (for a picture) traced. By the time the companions are built it
    // has almost always landed, so the wait before the emit is nothing.
    if (layerParams.length > 0) ensureRingEngine();

    const reader = new FileReader();
    reader.onload = async (evt) => {
      if (fromHost && run !== fileRuns) return;
      const dataUrl = evt.target.result;

      // Show image preview for raster uploads
      if (isRasterImageFile(file.name)) {
        preview.src = dataUrl;
        preview.alt = `Preview of ${file.name}`;
        preview.style.display = 'block';
      } else {
        preview.style.display = 'none';
        preview.alt = '';
      }

      // A picture the param can take as SVG: read it, then offer to
      // convert it. Choosing a file does not start the work. Reading
      // the pixels is cheap and has to happen before anything can be
      // said about the picture; the conversion itself waits for
      // Start, except for a picture small enough to be over before a
      // person could press it.
      if (isRasterImageFile(file.name) && acceptsSvg) {
        try {
          fileInfo.textContent = 'Reading the picture\u2026';
          fileInfo.setAttribute('aria-busy', 'true');
          fileButton.disabled = true;

          // Refuse a file that is not a readable picture before offering
          // to convert it. The size advisory is the quick look's job: it
          // says it in the same sentence as what the picture is and what
          // it will cost, rather than as a separate warning about a
          // number.
          const img = new Image();
          await new Promise((resolve, reject) => {
            img.onload = () =>
              resolve(validateImageDimensions(img.width, img.height));
            img.onerror = () => reject(new Error('Failed to load image'));
            img.src = dataUrl;
          });

          const svgName = file.name.replace(/\.[^.]+$/, '.svg');
          inkSourceImageData = await loadImageData(dataUrl);
          convertedOnce = false;
          inkSourceDataUrl = dataUrl;
          cropUndo = null;
          lastCrop = null;
          inkSourceFileName = svgName;
          sourceFileLabel = file.name;
          await ensureInkControls();

          fileInfo.removeAttribute('aria-busy');
          fileButton.disabled = false;
          clearButton.style.display = 'inline-block';
          traceProgress.show();
          traceProgress.offer('Start conversion');
          // And the crop, from the moment the pixels are read.
          offerCropButton();

          // One sentence about what this is and what it will cost here.
          // Never blocking, never a refusal. It costs a thumbnail pass and a
          // fixed calibration, measured in single-digit milliseconds.
          currentQuickLook = quickLook(inkSourceImageData);
          traceProgress.setNote(quickLookSentence(currentQuickLook));
          // A camera picture starts with the photo defaults on, a
          // file with them off; the panel's help says which is which.
          inkControls.setPictureClass({ camera: currentQuickLook.camera });

          const pixelCount =
            inkSourceImageData.width * inkSourceImageData.height;
          // Somewhere else has already asked for this. The contract is
          // `dataset.forgeStartConversion` on the input, set by the overlay
          // panel's "Use as design" button just before it dispatches the
          // change. That button is not choosing a file - it is asking for
          // the thing the conversion produces - so making the person press
          // Start afterwards would make it look broken. Read once and
          // cleared, so it can never leak into the next file the person
          // picks by hand.
          const askedForElsewhere =
            fileInput.dataset.forgeStartConversion === '1';
          delete fileInput.dataset.forgeStartConversion;

          // The start rule (conversion-start-rule.js): at most 0.5 MP, and the
          // quick look calls it quick.
          if (
            startsBySelf({
              pixelCount,
              costBand: currentQuickLook.costBand,
              asked: askedForElsewhere,
            })
          ) {
            // Small enough to start itself, and it still goes through the same
            // bar and the same Cancel - there is no second, invisible path.
            fileInfo.textContent = `${file.name} (${formatFileSize(file.size)})`;
            await applyTracedImage(inkControls.getSettings(), {
              announceResult: true,
              // "Use as design" is a press; a picture that starts itself is
              // not, and gets the dialog only if it turns out to take a while.
              startedBy: askedForElsewhere ? 'person' : 'self',
            });
          } else {
            // The quick look's sentence already says the picture is large and
            // will be scaled down, so a size warning would repeat it.
            fileInfo.textContent = `${file.name} (${formatFileSize(file.size)}). Ready to convert.`;
            fileInfo.title = file.name;
          }
          // Chosen from the empty editor: a converted picture opens in it,
          // and one still to convert opens in its crop view, where Save crop
          // starts the conversion.
          if (openAfterChoose) {
            openAfterChoose = false;
            if (currentRawSvg && currentSvgAnalysis) openEditor();
            else openEditorOnPicture();
          }
        } catch (err) {
          const notLoaded = partDidNotLoad(err)
            ? partNotLoaded(NOT_DONE.read(file.name))
            : null;
          // The conversion's own catch has already said it, in these words.
          const alreadySaid = notLoaded && fileInfo.textContent === notLoaded;
          fileInfo.textContent =
            notLoaded || `Conversion failed: ${err.message}`;
          fileInfo.className = 'file-info file-info--error';
          fileInfo.removeAttribute('aria-busy');
          fileButton.disabled = false;
          preview.style.display = 'none';
          // A picture that could not be read is not waiting to be converted.
          if (traceProgress.root.hidden) delete container.dataset.picture;
          if (!alreadySaid) {
            announceChange(
              notLoaded || `Image conversion failed: ${err.message}`
            );
          }
          console.error('[ImageImport] Conversion error:', err);
        }
        return;
      }

      // Standard file upload path (non-raster or no SVG conversion needed)
      if (!keepName) {
        fileInfo.textContent = `${file.name} (${formatFileSize(file.size)})`;
        fileInfo.title = file.name;
        fileInfo.className = 'file-info';
      }
      clearButton.style.display = 'inline-block';

      const uploadedFileObj = {
        name: file.name,
        size: file.size,
        type: file.type,
        data: dataUrl,
      };
      const isSvgFile =
        file.type === 'image/svg+xml' ||
        file.name.toLowerCase().endsWith('.svg');
      if (isSvgFile) {
        const rawSvgText = dataUrlToText(dataUrl);
        currentFileName = file.name;
        // A host's own file made from the picture converted here leaves the
        // picture, so it can still be converted again at other settings.
        if (!(fromHost && convertedOnce && inkSourceDataUrl)) forgetPicture();
        const processed = processSvgForOpenScad(rawSvgText);
        // Chosen from the empty editor: it opens on the drawing, whatever
        // the analysis alone would have done.
        if (openAfterChoose) {
          openAfterChoose = false;
          if (currentSvgAnalysis) openEditor();
        }
        if (processed !== rawSvgText) {
          uploadedFileObj.data = svgToDataUrl(processed);
          uploadedFileObj.size = processed.length;
        }
      } else {
        currentRawSvg = null;
        currentFileName = null;
        currentSvgAnalysis = null;
        statusCard.style.display = 'none';
        delete container.dataset.picture;
      }
      // As in applyTracedImage, the companions flatten with the ring
      // engine, so wait for it rather than fall back to the pairwise chain.
      if (isSvgFile && layerParams.length > 0) await ensureRingEngine();
      if (fromHost) stateManager.quietly(() => emitFileValue(uploadedFileObj));
      else emitFileValue(uploadedFileObj);
      if (fileUploadListener && isSvgFile) {
        fileUploadListener(param.name, uploadedFileObj);
      }
    };
    reader.onerror = () => {
      fileInfo.textContent = 'Error reading file';
      fileInfo.className = 'file-info file-info--error';
      delete container.dataset.picture;
    };
    reader.readAsDataURL(file);
  }

  /**
   * The picture a file brought, forgotten: its conversion stopped, and its
   * offer, its crop and what to keep from it put away, since a cleared
   * control or a drawing chosen after it has no picture to convert again.
   * Silently: clearing or choosing is the person's own action and already
   * speaks for itself, and a cancel said on top of it would be a second
   * announcement for one action.
   */
  function forgetPicture() {
    if (traceRunner && traceRunner.isRunning()) traceRunner.cancel();
    delete container.dataset.picture;
    traceProgress.finish();
    traceProgress.hide();
    inkControlsContainer.hidden = true;
    inkSourceImageData = null;
    inkSourceFileName = null;
    inkSourceDataUrl = null;
    cropUndo = null;
    lastCrop = null;
    sourceFileLabel = null;
    currentQuickLook = null;
  }

  // Clear file
  clearButton.addEventListener('click', () => {
    if (currentFileName) setSvgPrepMetadata(currentFileName, null);
    forgetPicture();
    fileInput.value = '';
    fileInfo.textContent = 'No file selected';
    fileInfo.className = 'file-info';
    clearButton.style.display = 'none';
    statusCard.style.display = 'none';
    if (workspace) workspace.dismiss();
    currentRawSvg = null;
    currentFileName = null;
    currentSvgAnalysis = null;
    currentPlan = null;
    isOwnFile = false;
    preview.style.display = 'none';
    preview.alt = '';
    emitFileValue(null);
  });

  // SVG gallery picker (rendered when bundled options are registered)
  const galleryOptions = galleryOptionsMap[param.name];
  if (galleryOptions && galleryOptions.length > 0) {
    const gallery = createSvgGallery(galleryOptions, param, (name, fileObj) => {
      isOwnFile = false;
      forgetPicture();
      if (fileObj._rawSvg) {
        const rawSvg = fileObj._rawSvg;
        delete fileObj._rawSvg;
        currentFileName = fileObj.name;
        const processed = processSvgForOpenScad(rawSvg);
        if (processed !== rawSvg) {
          fileObj.data = svgToDataUrl(processed);
          fileObj.size = processed.length;
        }
      } else {
        currentRawSvg = null;
        currentFileName = null;
        currentSvgAnalysis = null;
        statusCard.style.display = 'none';
      }
      fileInfo.textContent = `${fileObj.name} (design library)`;
      fileInfo.title = fileObj.name;
      clearButton.style.display = 'inline-block';
      preview.style.display = 'none';
      preview.alt = '';
      emitFileValue(fileObj);
    });
    gallerySelectByFile = (name) => gallery.selectByFile(name);
    fileContainer.appendChild(gallery);
  }

  fileContainer.appendChild(fileButton);
  fileContainer.appendChild(preview);
  fileContainer.appendChild(fileInfo);
  fileContainer.appendChild(clearButton);
  fileContainer.appendChild(statusCard);
  if (door) {
    fileContainer.appendChild(door);
    registerEditorDoor(param.name, {
      open: openDoor,
      holdsDrawing: () =>
        Boolean(currentRawSvg || inkSourceImageData || currentDesignName()),
    });
  }
  fileContainer.appendChild(fileInput);

  container.appendChild(fileContainer);
  if (acceptsSvg) {
    // Start, the bar and Cancel sit above the ink panel, because they are what
    // the person acts on and the ink settings are what they adjust before doing
    // so. The file control is the region whose content is unsettled while a
    // conversion runs, so it is the one marked busy.
    container.appendChild(traceProgress.root);
    traceProgress.describeRegion(fileContainer);
    container.appendChild(inkControlsContainer);
    container.appendChild(workspaceContainer);
  }

  /**
   * The customizer is rendered again on a preset, an undo, a reset and a
   * restored project, and every render is a new file control that knows only
   * its file's name: no status card, no "Open the drawing editor", no Start,
   * no ink panel, though the design stands in the state and the metadata
   * store survives. What the stores know comes back: the raw
   * drawing and its analysis (the card and the door), and for a traced
   * picture its pixels and the settings it was traced with (Convert again
   * and Crop). The info line is left as built, so the rebuild announces
   * nothing of its own.
   */
  async function restoreFromStore(fileObj) {
    if (!acceptsSvg || !fileObj || typeof fileObj !== 'object') return false;
    const name = typeof fileObj.name === 'string' ? fileObj.name : null;
    if (!name) return false;
    const stored = getSvgPrepMetadata(name);
    const picture = pictureByFile[name];
    if (!stored && !picture) return false;
    currentFileName = name;
    if (picture && picture.dataUrl) {
      inkSourceFileName = name;
      sourceFileLabel = picture.label || name;
      inkSourceDataUrl = picture.dataUrl;
      // Before the wait: a host's file that lands in it leaves the picture.
      convertedOnce = true;
      inkSourceImageData = await loadImageData(picture.dataUrl);
      currentQuickLook = quickLook(inkSourceImageData);
      lastTrace = picture.trace || null;
      preview.src = picture.dataUrl;
      preview.style.display = 'inline-block';
      clearButton.style.display = 'inline-block';
      await ensureInkControls();
      if (picture.settings) inkControls.setSettings(picture.settings);
      traceProgress.show();
      traceProgress.setNote(quickLookSentence(currentQuickLook));
      traceProgress.offer('Convert again');
      offerCropButton();
    }
    const rawSvg =
      (stored && stored.rawSvg) || (picture && picture.rawSvg) || null;
    if (rawSvg) {
      const { analyzeSvgAsync } = (await loadSvgGeometry()).preparer;
      currentRawSvg = rawSvg;
      currentPlan = (stored && stored.prepPlan) || null;
      currentSvgAnalysis = await analyzeSvgAsync(rawSvg);
      showStatusCard(currentSvgAnalysis);
    }
    return true;
  }
  restoreFromStore(param.default).catch((err) => {
    console.warn(
      '[Design file] the rebuilt control could not restore its design:',
      err
    );
  });

  return container;
}

/**
 * Create a vector parameter control with individual component inputs
 * @param {Object} param - Parameter definition with components array
 * @param {Function} onChange - Change handler
 * @returns {HTMLElement} Control element
 */
function createVectorControl(param, onChange) {
  const container = document.createElement('fieldset');
  container.className = 'param-control vector-parameter';
  container.dataset.paramName = param.name;

  // Create legend (acts like label for fieldset)
  const legend = document.createElement('legend');
  legend.className = 'parameter-label';
  legend.textContent = formatParamName(param);

  // Add help button if description exists
  const helpTooltip = createHelpTooltip(param);
  if (helpTooltip) {
    legend.appendChild(helpTooltip);
  }

  container.appendChild(legend);

  // Add description paragraph if exists
  if (param.description) {
    const descId = `${param.name}-desc`;
    const descPara = document.createElement('p');
    descPara.className = 'parameter-description';
    descPara.id = descId;
    descPara.textContent = param.description;
    container.appendChild(descPara);
  }

  // Create vector inputs container
  const vectorInputs = document.createElement('div');
  vectorInputs.className = 'vector-inputs';
  vectorInputs.setAttribute('role', 'group');
  vectorInputs.setAttribute(
    'aria-label',
    `Vector parameter ${formatParamName(param)}`
  );

  // Store original limits for unlock functionality
  if (param.minimum !== undefined || param.maximum !== undefined) {
    originalParameterLimits[param.name] = {
      min: param.minimum,
      max: param.maximum,
      step: param.step,
    };
  }

  // Create input for each component
  const values = Array.isArray(param.default) ? [...param.default] : [];
  const components = param.components || [];

  components.forEach((comp, index) => {
    const compContainer = document.createElement('div');
    compContainer.className = 'vector-component';

    const inputId = `${param.name}-${index}`;
    const rangeId = `${inputId}-range`;

    // Component label
    const label = document.createElement('label');
    label.htmlFor = inputId;
    label.className = 'component-label';
    label.textContent = comp.label || `[${index}]`;
    compContainer.appendChild(label);

    // Number input
    const input = document.createElement('input');
    input.type = 'number';
    input.id = inputId;
    input.name = `${param.name}[${index}]`;
    input.value = comp.value ?? values[index] ?? 0;
    input.className = 'vector-input';

    // Build aria-describedby
    const describedBy = [];
    if (param.description) describedBy.push(`${param.name}-desc`);
    describedBy.push(rangeId);
    input.setAttribute('aria-describedby', describedBy.join(' '));

    // Set constraints
    if (comp.minimum !== undefined) {
      input.min = comp.minimum;
      input.setAttribute('aria-valuemin', comp.minimum);
    } else if (param.minimum !== undefined) {
      input.min = param.minimum;
      input.setAttribute('aria-valuemin', param.minimum);
    }

    if (comp.maximum !== undefined) {
      input.max = comp.maximum;
      input.setAttribute('aria-valuemax', comp.maximum);
    } else if (param.maximum !== undefined) {
      input.max = param.maximum;
      input.setAttribute('aria-valuemax', param.maximum);
    }

    if (comp.step !== undefined) {
      input.step = comp.step;
    } else if (param.step !== undefined) {
      input.step = param.step;
    }

    // Input event handler
    input.addEventListener('input', () => {
      const newValue = parseFloat(input.value);
      if (isNaN(newValue)) return;
      values[index] = newValue;

      // Announce change for screen readers
      announceChange(
        `${comp.label || `Component ${index + 1}`}: ${values[index]}${comp.unit ? ' ' + comp.unit : ''}`
      );

      // Trigger onChange with the full vector
      onChange(param.name, [...values]);
    });

    // Leaving the box or pressing Enter: held to the limits, like any number.
    input.addEventListener('change', () => {
      const { value, note } = holdTypedNumber(
        {
          name: '',
          minimum: comp.minimum ?? param.minimum,
          maximum: comp.maximum ?? param.maximum,
          unit: comp.unit,
        },
        input.value,
        values[index] ?? 0
      );
      input.value = value;
      showLimitNote(
        compContainer,
        input,
        `${formatParamName(param)} ${comp.label || index + 1}`,
        note
      );
      if (value === values[index]) return;
      values[index] = value;
      onChange(param.name, [...values]);
    });

    // Keyboard navigation: arrow keys increment/decrement
    input.addEventListener('keydown', (e) => {
      const step =
        comp.step !== undefined
          ? comp.step
          : param.step !== undefined
            ? param.step
            : 1;
      const currentVal = parseFloat(input.value) || 0;

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        const newVal = currentVal + step;
        const maxVal =
          comp.maximum !== undefined
            ? comp.maximum
            : param.maximum !== undefined
              ? param.maximum
              : Infinity;
        if (newVal <= maxVal) {
          input.value = newVal;
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        const newVal = currentVal - step;
        const minVal =
          comp.minimum !== undefined
            ? comp.minimum
            : param.minimum !== undefined
              ? param.minimum
              : -Infinity;
        if (newVal >= minVal) {
          input.value = newVal;
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
      } else if (e.key === 'Escape') {
        // Reset to default
        const defaultVal = param.default?.[index] ?? 0;
        input.value = defaultVal;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });

    compContainer.appendChild(input);

    // Range hint below input
    const rangeHint = document.createElement('span');
    rangeHint.id = rangeId;
    rangeHint.className = 'range-hint';
    const min =
      comp.minimum !== undefined
        ? comp.minimum
        : param.minimum !== undefined
          ? param.minimum
          : null;
    const max =
      comp.maximum !== undefined
        ? comp.maximum
        : param.maximum !== undefined
          ? param.maximum
          : null;
    if (min !== null && max !== null) {
      rangeHint.textContent = `${min} - ${max}`;
    } else if (min !== null) {
      rangeHint.textContent = `≥ ${min}`;
    } else if (max !== null) {
      rangeHint.textContent = `≤ ${max}`;
    }
    compContainer.appendChild(rangeHint);

    vectorInputs.appendChild(compContainer);
  });

  container.appendChild(vectorInputs);

  // Apply limits-unlocked class if needed
  if (
    limitsUnlocked &&
    (param.minimum !== undefined || param.maximum !== undefined)
  ) {
    container.classList.add('limits-unlocked');
  }

  return container;
}

/**
 * Create a raw/read-only parameter control for unparseable values
 * @param {Object} param - Parameter definition with rawValue
 * @param {Function} onChange - Change handler
 * @returns {HTMLElement} Control element
 */
function createRawControl(param, onChange) {
  const container = document.createElement('div');
  container.className = 'param-control raw-parameter';
  container.dataset.paramName = param.name;

  // Label container with help tooltip
  const labelContainer = createLabelContainer(param);
  container.appendChild(labelContainer);

  const rawContainer = document.createElement('div');
  rawContainer.className = 'raw-value-container';

  // Create text input for raw editing
  const input = document.createElement('input');
  input.type = 'text';
  input.id = `param-${param.name}`;
  input.className = 'raw-input';
  input.value =
    param.rawValue ||
    (Array.isArray(param.default)
      ? JSON.stringify(param.default)
      : param.default);
  input.setAttribute(
    'aria-label',
    `Enter ${formatParamName(param)} as OpenSCAD expression`
  );

  // Add warning if parsing failed
  if (param.parseFailureReason) {
    const warning = document.createElement('span');
    warning.className = 'raw-warning';
    warning.textContent = 'Contains expressions - edit as text';
    warning.setAttribute('role', 'note');
    rawContainer.appendChild(warning);
  }

  input.addEventListener('change', (e) => {
    const value = e.target.value;
    // Try to parse as JSON array, fallback to string
    try {
      const parsed = JSON.parse(value);
      onChange(param.name, parsed);
    } catch {
      // Keep as string - will be passed to OpenSCAD as-is
      onChange(param.name, value);
    }
  });

  rawContainer.appendChild(input);
  container.appendChild(rawContainer);

  return container;
}

/**
 * Render parameter UI from extracted parameters.
 *
 * Group-collapse semantics:
 *   1. If `options.openGroupIds` is supplied, those exact groups render
 *      expanded and everything else collapses. Pass an empty Set to
 *      force "all collapsed" explicitly.
 *   2. Otherwise, if `options.useStoredState` is true, the per-file
 *      remembered state (loaded from localStorage via the active fileId)
 *      is used. This is the "first render after file load" path.
 *   3. Otherwise, the current DOM state of the container is preserved
 *      (so a theme change / preset apply / dependency re-render keeps
 *      the user's expand/collapse choices intact).
 *   4. If none of the above yields any groups, the default is
 *      "all collapsed".
 *
 * Group toggles are persisted automatically when an active fileId has
 * been set via {@link setCustomizerFileId}.
 *
 * @param {Object} extractedParams - Output from extractParameters()
 * @param {HTMLElement} container - Container to render into
 * @param {Function} onChange - Called when parameter changes; the change is
 *   already recorded for Undo
 * @param {Object} [initialValues] - Optional initial values to override defaults
 * @param {Object} [options]
 * @param {Set<string>|null} [options.openGroupIds]
 * @param {boolean}          [options.useStoredState]
 * @param {(groupId: string, isOpen: boolean) => void} [options.onGroupToggle]
 * @returns {Object} Current parameter values
 */
/** Counts parameter-UI renders, so a replaced control can tell it is stale. */
let parameterUiGeneration = 0;

/**
 * Apply an edit the person has typed but not yet applied (a field in the
 * controls that still has focus) before something replaces the controls.
 * Leaving the field applies it, as it would by hand.
 * @param {HTMLElement} container - The parameter controls' container
 */
export function commitPendingParameterEdit(container) {
  const active = document.activeElement;
  if (
    active &&
    container?.contains(active) &&
    active.matches('input, textarea')
  ) {
    active.blur();
  }
}

export function renderParameterUI(
  extractedParams,
  container,
  onChange,
  initialValues = null,
  options = {}
) {
  // The file controls of the UI being replaced listened for the fit box, and
  // offered the header its doors; the new ones register again.
  fitBoxListeners.clear();
  editorDoors.clear();
  syncHeaderDoor();
  const {
    openGroupIds = null,
    useStoredState = false,
    onGroupToggle = null,
  } = options || {};

  // Resolve which groups should be open before we wipe the container.
  let resolvedOpenIds;
  if (openGroupIds instanceof Set) {
    resolvedOpenIds = openGroupIds;
  } else if (useStoredState && _activeCustomizerFileId) {
    resolvedOpenIds = loadOpenGroupIds(_activeCustomizerFileId) ?? new Set();
  } else {
    // Preserve the user's current expand/collapse state across an
    // automatic re-render (theme change, preset apply, etc.).
    resolvedOpenIds = getOpenGroupIdsFromDOM(container);
  }
  // Controls replaced below can still fire (a focused field commits as it is
  // removed); their callbacks hold the old values, so only this render's
  // controls may apply.
  const generation = ++parameterUiGeneration;
  container.innerHTML = '';
  watchPresses(container);

  const { groups, parameters } = extractedParams;

  // One warning region for the model, built only when this model can
  // take its shape from a design and therefore can have a hole in mid-air.
  resetHolePlacementRegion();
  if (
    Object.keys(parameters).some(
      (n) => n.endsWith('_silhouette') || n === 'stencil_laser_file'
    )
  ) {
    ensureHoleWarningRegion(container);
  }
  const currentValues = initialValues ? { ...initialValues } : {};

  // Reset stored limits and metadata when re-rendering
  originalParameterLimits = {};
  parameterMetadata = {};

  // Group parameters by group
  // Also collect global parameters (isGlobal: true) to show on all tabs (OpenSCAD Customizer spec)
  const paramsByGroup = {};
  const globalParams = [];

  Object.values(parameters).forEach((param) => {
    if (!paramsByGroup[param.group]) {
      paramsByGroup[param.group] = [];
    }
    // Use initialValues if provided, otherwise use default
    const effectiveDefault =
      initialValues && initialValues[param.name] !== undefined
        ? initialValues[param.name]
        : param.default;

    currentValues[param.name] = effectiveDefault;

    // Store the original default value (from schema, not initialValues)
    defaultParameterValues[param.name] = param.default;

    // A "<file_param>_aspect" companion is set automatically by its file
    // control (measured from the uploaded design), so it gets a value but
    // no control and no search entry.
    if (isAspectCompanionParam(param.name, parameters)) return;

    // Per-layer design companions are written by the file control from the
    // Layer column, so they too get a value but no control.
    if (isLayerCompanionParam(param.name, parameters)) return;

    // Create a copy of param with the effective default
    const paramWithValue = { ...param, default: effectiveDefault };

    // Collect global parameters separately (they'll be shown on ALL groups)
    if (param.isGlobal) {
      globalParams.push(paramWithValue);
    } else {
      paramsByGroup[param.group].push(paramWithValue);
    }

    // Store metadata for search functionality
    parameterMetadata[param.name] = {
      label: formatParamName(param),
      description: param.description || '',
      group: param.group,
      type: param.type,
      uiType: param.uiType,
    };
  });

  // Store current values for dependency checking
  currentParameterValues = { ...currentValues };

  // Sort groups by order
  const sortedGroups = [...groups].sort((a, b) => a.order - b.order);

  // Populate the jump-to-group dropdown (all groups visible)
  populateGroupJumpSelect(sortedGroups);

  // Render each group
  sortedGroups.forEach((group, index) => {
    const groupParams = paramsByGroup[group.id] || [];

    // Skip groups with no params (unless there are global params to show)
    if (groupParams.length === 0 && globalParams.length === 0) return;

    // Combine global params (shown at top of every group) with group-specific params
    // Global params are sorted by their order, then group params by their order
    const sortedGlobalParams = [...globalParams].sort(
      (a, b) => a.order - b.order
    );
    const sortedGroupParams = [...groupParams].sort(
      (a, b) => a.order - b.order
    );
    const allGroupParams = [...sortedGlobalParams, ...sortedGroupParams];

    const details = document.createElement('details');
    details.className = 'param-group forge-disclosure';
    details.open = resolvedOpenIds.has(group.id);
    details.dataset.groupId = group.id;

    // Persist per-file group state on every user toggle. The
    // <details> 'toggle' event fires for both user clicks and our own
    // programmatic Expand/Collapse-All flips, so a single listener
    // covers both cases.
    details.addEventListener('toggle', () => {
      if (_activeCustomizerFileId) {
        saveOpenGroupIds(
          _activeCustomizerFileId,
          getOpenGroupIdsFromDOM(container)
        );
      }
      if (typeof onGroupToggle === 'function') {
        onGroupToggle(group.id, details.open);
      }
    });

    // Tag group with its settings level classification (metadata only, all groups visible)
    const simple = isSimpleGroup(group, sortedGroups, index);
    details.dataset.settingsLevel = simple ? 'simple' : 'advanced';

    const summary = document.createElement('summary');
    summary.className = 'param-group-summary';

    const summaryLabel = document.createElement('span');
    summaryLabel.textContent = group.label;
    summary.appendChild(summaryLabel);

    // The Hide button is not inside this <summary>: a control inside the
    // disclosure's own control is axe's nested-interactive, once per group.
    // It lives in an actions layer stacked over the header, and a slot of the
    // same size keeps this row's layout identical. The layer comes first in
    // source order, so Tab reaches Hide one stop before its header rather
    // than behind every parameter in the group.
    const hideSlot = document.createElement('span');
    hideSlot.className = 'param-group-hide-slot';
    hideSlot.setAttribute('aria-hidden', 'true');
    summary.appendChild(hideSlot);

    // Hide group button — keyboard accessible with aria-pressed
    const hideBtn = document.createElement('button');
    hideBtn.className = 'param-group-hide-btn';
    hideBtn.type = 'button';
    hideBtn.setAttribute('aria-label', `Hide ${group.label} group`);
    hideBtn.setAttribute('aria-pressed', 'false');
    hideBtn.title = 'Hide this group';
    hideBtn.innerHTML = '&#x2715;'; // × character
    hideBtn.addEventListener('click', (e) => {
      // The button sits outside the <summary>, so it cannot toggle the
      // disclosure by bubbling; these keep the click from reaching any other
      // listener on the way up.
      e.stopPropagation();
      e.preventDefault();
      // Dispatch custom event so main.js can persist the hidden state
      details.dispatchEvent(
        new CustomEvent('group-hide', {
          bubbles: true,
          detail: { groupId: group.id, groupLabel: group.label },
        })
      );
    });

    details.appendChild(summary);

    allGroupParams.forEach((param) => {
      let control;

      // Create onChange handler that also updates dependent parameters.
      // extraValues lets a control commit companion values (e.g. a design's
      // measured aspect) in the SAME state snapshot as its own change.
      const handleChange = (name, value, extraValues) => {
        if (generation !== parameterUiGeneration) return;
        currentValues[name] = value;
        currentParameterValues[name] = value;
        if (extraValues) {
          for (const [extraName, extraValue] of Object.entries(extraValues)) {
            currentValues[extraName] = extraValue;
            currentParameterValues[extraName] = extraValue;
          }
        }
        // Update dependent parameters visibility
        updateDependentParameters(name, value);
        // A hole on a design-shaped body can land on a wingtip or on
        // nothing at all, and neither shows in a preview.
        reportHolePlacement(currentValues, parameters);
        // Pass a shallow copy so callers (e.g. stateManager.setState) never
        // hold a reference to our mutable currentValues object — this is
        // critical for undo/redo: recordParameterState() must snapshot the
        // *previous* state.parameters before the next mutation.
        if (!continuesPress(name)) stateManager.recordParameterState();
        onChange({ ...currentValues });
      };

      switch (param.uiType) {
        case 'slider':
          control = createSliderControl(param, handleChange);
          break;

        case 'select':
          control = createSelectControl(param, handleChange);
          break;

        case 'toggle':
          control = createToggleControl(param, handleChange);
          break;

        case 'color':
          control = createColorControl(param, handleChange);
          break;

        case 'file':
          control = createFileControl(
            param,
            handleChange,
            parameters[`${param.name}_aspect`] || null,
            findLayerParams(param, parameters),
            findSilhouetteParams(param, parameters),
            findPlateParams(parameters),
            findLaserParam(parameters),
            findOffsetParam(param, parameters)
          );
          break;

        case 'vector':
          control = createVectorControl(param, handleChange);
          break;

        case 'raw':
          control = createRawControl(param, handleChange);
          break;

        case 'input':
        default:
          if (param.type === 'integer' || param.type === 'number') {
            control = createNumberInput(param, handleChange);
          } else {
            control = createTextInput(param, handleChange);
          }
          break;
      }

      // Apply dependency attributes and initial visibility
      applyDependency(control, param, currentValues);
      if (panelWritten.has(param.name)) hideControl(control);

      details.appendChild(control);
    });

    // Actions layer first, so Tab reaches Hide immediately before the header
    // it belongs to. The row only stacks the two — .param-group keeps
    // every class, id and attribute the rest of the app matches on.
    const row = document.createElement('div');
    row.className = 'forge-disclosure-row';
    const actions = document.createElement('div');
    actions.className =
      'forge-disclosure-actions forge-disclosure-actions--no-chevron';
    actions.appendChild(hideBtn);
    row.appendChild(actions);
    row.appendChild(details);

    container.appendChild(row);
  });

  // If this project declared a starter subset, show it and put the rest
  // one button away. Applied AFTER the groups exist, because it is a decision
  // about what is on screen, not about what is built.
  applyStarterView(container, extractedParams);

  refreshGroupVisibility();

  // Initialize parameter search after rendering
  initParameterSearch();

  // Re-apply detail level to newly rendered parameters
  reapplyDetailLevel();

  return { ...currentValues };
}

/**
 * Put the starter subset on screen with one control that reveals the rest.
 *
 * Nothing is removed. Every control stays in the DOM and comes back on the
 * reveal; the wall is a class, the same idiom the parameter search already
 * uses, and it hides things from everybody equally rather than from assistive
 * technology only.
 *
 * @param {HTMLElement} container
 * @param {Object} extractedParams
 * @returns {{applied: boolean, shown: number, total: number, unknown: string[]}}
 */
function applyStarterView(container, extractedParams) {
  const declaration = _starterDeclaration;
  const { known, unknown, groupIds, total } = resolveStarterParameters(
    extractedParams,
    declaration.names
  );

  if (!starterViewApplies(declaration, _activeCustomizerFileId, known.length)) {
    return { applied: false, shown: 0, total, unknown };
  }

  if (unknown.length > 0) {
    console.warn(
      `[Starter] This project lists ${unknown.length} starting parameter(s) it does not have:`,
      unknown
    );
  }

  const starterSet = new Set(known);
  const controls = container.querySelectorAll(
    '.param-control[data-param-name]'
  );
  controls.forEach((control) => {
    const isStarter = starterSet.has(control.dataset.paramName);
    control.classList.toggle('is-starter', isStarter);
    control.classList.toggle('starter-hidden', !isStarter);
  });

  container.querySelectorAll('.param-group').forEach((group) => {
    const hasStarter = groupIds.has(group.dataset.groupId);
    group.classList.toggle('starter-empty', !hasStarter);
    // A starter group collapsed is a starter group nobody can see.
    if (hasStarter) group.open = true;
  });

  container.insertBefore(
    createStarterReveal(container, known.length, total),
    container.firstChild
  );

  return { applied: true, shown: known.length, total, unknown };
}

/**
 * The reveal control.
 *
 * It is a TOGGLE, not a button that vanishes when used. A control that removes
 * itself takes the keyboard focus with it, and the way back to a shorter
 * screen should not be "reload the page".
 *
 * @param {HTMLElement} container
 * @param {number} shown
 * @param {number} total
 * @returns {HTMLElement}
 */
function createStarterReveal(container, shown, total) {
  const wrap = document.createElement('div');
  wrap.className = 'starter-reveal';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'starter-reveal-btn';
  button.id = 'starterRevealBtn';
  button.textContent = SHOW_ALL_LABEL;
  button.setAttribute('aria-expanded', 'false');
  if (container.id) button.setAttribute('aria-controls', container.id);

  const hint = document.createElement('p');
  hint.className = 'starter-reveal-hint';
  hint.id = 'starterRevealHint';
  hint.textContent = starterHint(shown, total);
  button.setAttribute('aria-describedby', hint.id);

  button.addEventListener('click', () => {
    const expanded = button.getAttribute('aria-expanded') === 'true';
    setStarterViewExpanded(container, !expanded, { announce: true });
  });

  wrap.appendChild(button);
  wrap.appendChild(hint);
  return wrap;
}

/**
 * Show every parameter, or go back to the starter subset.
 *
 * @param {HTMLElement|null} container
 * @param {boolean} expanded
 * @param {{announce?: boolean}} [options]
 */
export function setStarterViewExpanded(container, expanded, options = {}) {
  const root = container || document.getElementById('parametersContainer');
  if (!root) return;
  const button = root.querySelector('.starter-reveal-btn');
  if (!button) return;

  root.classList.toggle('starter-revealed', expanded);
  root.querySelectorAll('.param-control.starter-hidden').forEach((control) => {
    control.classList.toggle('starter-wall-open', expanded);
  });
  root.querySelectorAll('.param-group.starter-empty').forEach((group) => {
    group.classList.toggle('starter-wall-open', expanded);
  });

  button.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  button.textContent = expanded ? SHOW_STARTER_LABEL : SHOW_ALL_LABEL;

  const hint = root.querySelector('.starter-reveal-hint');
  const shown = root.querySelectorAll('.param-control.is-starter').length;
  const total = root.querySelectorAll('.param-control[data-param-name]').length;
  if (hint) {
    hint.textContent = expanded
      ? starterHint(total, total)
      : starterHint(shown, total);
  }

  if (options.announce) {
    // announceImmediate, not announceChange: a polite announcement is
    // debounced 350 ms, and any other polite announcement inside that window
    // cancels it - "Rendering preview..." arrives about 200 ms after a reveal
    // and this sentence would never reach the region. Pressing this button is
    // a discrete action somebody took on purpose, which is exactly what
    // announceImmediate is for.
    announceImmediate(starterAnnouncement(expanded, shown, total));
  }
}

/**
 * Is a starter wall currently standing in this container?
 *
 * @param {HTMLElement|null} container
 * @returns {boolean}
 */
export function isStarterViewActive(container) {
  const root = container || document.getElementById('parametersContainer');
  if (!root) return false;
  const button = root.querySelector('.starter-reveal-btn');
  return Boolean(button) && button.getAttribute('aria-expanded') !== 'true';
}
