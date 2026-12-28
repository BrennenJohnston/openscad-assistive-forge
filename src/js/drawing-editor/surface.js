/**
 * The drawing editor, where the preview lives.
 *
 * It is a surface, not a block inside the customizer's file control: it
 * takes the whole preview area - the biggest thing on the page, and on a
 * phone the only thing - the way the 2D preview does, with a toolbar across
 * the top, the drawing in the middle, and a side panel of collapsible
 * sections beside it.
 *
 * The editing itself is not here. The roles, the layer column, the
 * delete-and-undo keyed by original index, the tiers, the manual render,
 * the announcements and the persistence are all `svg-preparer-workspace.js`,
 * which has its own large test suite, and it is mounted here rather than
 * re-derived. Its pieces are then put where the surface wants them - the
 * shape list and the warnings in the side panel, the Apply/Save/Keep buttons
 * in the toolbar - by moving the nodes, which keeps every listener the
 * workspace attached to them. The way to lose a pinned behavior is to write
 * it twice. To reverse: build the table into this file and delete the
 * mount.
 *
 * The customizer stays reachable. Focus is trapped only when the editor is
 * opened from the no-model door, where there is nothing behind it to reach.
 * Opened over the preview, a person can Tab straight out into the
 * parameters, which is why the surface is a region rather than a dialog.
 *
 * Two purposes on the one component:
 *   relief   the charm tiles: the workspace's own Foreground / Hole / Ignore
 *            rows, layers and offsets, in the Regions section.
 *   stencil  the Harley law (stencil-colours.js): the drawing's regions, each
 *            with a color, the palette, the plates in paint order and the
 *            loose pieces each plate would leave. The color engine is a lazy
 *            chunk and arrives after the surface does. Its tools are a canvas
 *            a person can point at, a table a person can walk with the arrow
 *            keys, and an Undo that says what came back. The two are one
 *            selection: ticking a row and clicking a region do the same
 *            thing by the same path.
 *   map      the Tactile Map Designer: every shape of a line drawing gets a
 *            class from the map's class table (map-classes.js), in a menu on
 *            its row where the role switches stand for the relief purpose.
 *            The class lives beside the workspace, keyed by the shape's
 *            ORIGINAL index like the roles are: a column of the workspace's
 *            own row model would have to ride its saved choices key, which
 *            is a persistence change. Apply hands the host every surviving
 *            shape with its class and its rings.
 *
 * This file is `surface.js` and not `index.js` for a reason that is worth a
 * line: a chunk is named after its module, and an `index.js` here becomes an
 * `index-<hash>.js` in the build, which the bundle budget counts as the app's
 * own entry chunk. The editor is lazy; its name has to say so.
 *
 * @license GPL-3.0-or-later
 */

import { createSvgPrepWorkspace } from '../svg-preparer-workspace.js';
import { createDocumentFocusTrap, disableKeepingFocus } from '../focus-trap.js';
import { isEnabled } from '../feature-flags.js';
import { REPEAT_GAP_MS } from '../announcer.js';
import { NOT_DONE, partNotLoaded } from '../part-not-loaded.js';
import { parseSvgElements, classifyElements } from '../svg-preparer.js';
import { boundsOf } from '../svg-nesting.js';
import { EDITOR_STRINGS as S } from './strings.js';
import { createCropPanel } from './crop-panel.js';
import { readDrawingBox } from '../image-crop.js';
import { createCommandStack } from './undo.js';
import { createRegionCanvas, TOOLS } from './canvas.js';
import { centerInScroller, NAVIGATION_TOOLS } from './navigation.js';
import { createFootWatch } from './messages-bar-foot.js';
import {
  MAP_CLASSES,
  OWN_NAME_MAX,
  canMakeFrom,
  checkOwnClass,
  classesAbove,
  isAsDrawn,
  menuClassName,
  makeOwnClass,
  mapClass,
} from '../tactile-map/map-classes.js';
import { cutsOf, markHoles, piecesOf } from '../tactile-map/shape-holes.js';
import { fitRoute, routeLengthM } from '../tactile-map/route.js';

/** The color engine, loaded once, on the first stencil open. */
let enginePromise = null;
function loadEngine() {
  if (!enginePromise) {
    enginePromise = Promise.all([
      import('../stencil-colours.js'),
      import('../ring-geometry.js'),
      import('../stencil-plates.js'),
    ])
      .then(([colours, rings, plates]) => ({
        ...colours,
        ...rings,
        paintSequence: plates.paintSequence,
      }))
      .catch((err) => {
        enginePromise = null;
        throw err;
      });
  }
  return enginePromise;
}

/**
 * The code of the braille dot display, loaded when a person first opens its
 * section. Every editor after that asks it whether the page has a display.
 */
let dotDisplay = null;

/** Two editors can be on one page (the preview's and the door's). */
let instances = 0;

const SECTION_ORDER = ['colours', 'regions', 'dots', 'plates', 'warnings'];

/**
 * The width at or below which the side panel is a full-width drawer.
 *
 * The stylesheet carries this number too, as an `@container` query on
 * `.drawing-editor`. It is repeated here because the drawer's STARTING state
 * has to be chosen before the editor is laid out, and a unit test pins the two
 * copies together so they cannot drift.
 */
export const PANEL_DRAWER_MAX_WIDTH = 640;

/** A value made safe inside an attribute selector; jsdom has no CSS.escape. */
const escapeAttr = (value) => String(value).replace(/["\\]/g, '\\$&');

/** Keys that color the selection: 1-8 the palette, 0 the base. */
const NUMBER_KEYS = /^[0-8]$/;

const isTextField = (el) =>
  el &&
  (el.tagName === 'TEXTAREA' ||
    (el.tagName === 'INPUT' &&
      !['checkbox', 'radio', 'button', 'submit'].includes(el.type)) ||
    el.isContentEditable);

/**
 * Build the editor surface and mount the workspace inside it.
 *
 * @param {object} args
 * @param {HTMLElement} args.surfaceEl - The element the surface owns
 * @param {boolean} [args.fullscreen] - True when the surface IS the screen
 *   (the no-model door): focus is trapped and Escape closes it outright
 * @param {Function} [args.onOpen] - Called when the surface takes the area
 * @param {Function} [args.onClose] - Called when it gives the area back
 * @param {Function} [args.onViewChange] - Called with ('drawing'|'charm', stage)
 * @param {Function} [args.announce] - Polite live-region announcer
 * @returns {object} The workspace's own contract, plus the surface's
 */
export function createDrawingEditor({
  surfaceEl,
  fullscreen = false,
  onOpen = null,
  onClose = null,
  onViewChange = null,
  announce = null,
}) {
  const uid = ++instances;
  const titleId = `drawingEditorTitle-${uid}`;
  const panelId = `drawingEditorPanel-${uid}`;
  const canvasLabelId = `drawingEditorCanvasLabel-${uid}`;
  const moreId = `drawingEditorMore-${uid}`;

  const root = document.createElement('div');
  root.className = 'drawing-editor';

  // ── The way in and out for a keyboard, before anything else ─────────────
  const skipToTable = document.createElement('a');
  skipToTable.className = 'drawing-editor-skip';
  skipToTable.href = `#${panelId}`;
  skipToTable.textContent = S.skipToRegions;

  // A plain header, not role="toolbar": that role promises arrow-key movement
  // between its controls, and the tools here are picked by Tab and by their
  // own letter keys. Tab is the honest contract.
  const toolbar = document.createElement('div');
  toolbar.className = 'drawing-editor-toolbar';

  const title = document.createElement('h2');
  title.className = 'drawing-editor-title';
  title.id = titleId;
  title.textContent = S.title;
  // Focusable by script only, so a screen reader meets the name of the
  // surface it just arrived on and Tab is not spent on a heading.
  title.setAttribute('tabindex', '-1');

  const button = (text, className, action) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = className;
    el.dataset.action = action;
    el.textContent = text;
    return el;
  };

  // The tools. Visible text, the key in the accessible name.
  const toolsGroup = document.createElement('div');
  toolsGroup.className = 'drawing-editor-tools';
  toolsGroup.setAttribute('role', 'group');
  toolsGroup.setAttribute('aria-label', S.toolsLabel);
  const toolButtons = new Map();
  for (const { id, key } of TOOLS) {
    const el = button(
      S.tools[id],
      'btn btn-secondary drawing-editor-tool',
      `tool-${id}`
    );
    el.dataset.tool = id;
    el.setAttribute('aria-pressed', String(id === 'select'));
    el.setAttribute('aria-label', S.toolKeyHint(S.tools[id], key));
    el.setAttribute('aria-keyshortcuts', key.toUpperCase());
    toolButtons.set(id, el);
    toolsGroup.appendChild(el);
  }

  // The map purpose's route: Walk this is a tool (above); Clear route empties
  // what it picked.
  const clearRouteBtn = button(
    S.clearRoute,
    'btn btn-secondary drawing-editor-clear-route',
    'clear-route'
  );
  clearRouteBtn.hidden = true;

  // The map purpose's marks: You are here goes to the middle of the view,
  // to be dragged or carried from there (a draft carries it off until then).
  const placeHereBtn = button(
    S.placeHere,
    'btn btn-secondary drawing-editor-place-here',
    'place-here'
  );
  placeHereBtn.hidden = true;
  // The destination the same way, when a draft holds it off: an Off shape
  // lies under the painted ones, out of a pointer's reach until placed.
  const placeConeBtn = button(
    S.placeCone,
    'btn btn-secondary drawing-editor-place-here',
    'place-cone'
  );
  placeConeBtn.hidden = true;

  const paintSelect = document.createElement('select');
  paintSelect.className = 'drawing-editor-paint-select';
  paintSelect.setAttribute('aria-label', S.paintColourLabel);
  const paintSelectionBtn = button(
    S.paintSelection,
    'btn btn-secondary',
    'paint-selection'
  );
  const paintGroup = document.createElement('div');
  paintGroup.className = 'drawing-editor-paint';
  paintGroup.append(paintSelect, paintSelectionBtn);

  const historyPair = () => {
    const undoBtn = button(S.undo, 'btn btn-secondary', 'undo');
    undoBtn.setAttribute('aria-keyshortcuts', 'Control+Z');
    const redoBtn = button(S.redo, 'btn btn-secondary', 'redo');
    redoBtn.setAttribute('aria-keyshortcuts', 'Control+Y Control+Shift+Z');
    const group = document.createElement('div');
    group.className = 'drawing-editor-history';
    group.append(undoBtn, redoBtn);
    return { group, undoBtn, redoBtn };
  };
  const toolbarHistory = historyPair();
  const historyGroup = toolbarHistory.group;
  // The relief purpose's own pair stands over the shape list, where its
  // choices are made: its toolbar has no room for two more words.
  const listHistory = historyPair();

  const fitBtn = button(S.fit, 'btn btn-secondary', 'fit');
  const zoomInBtn = button('+', 'btn btn-secondary', 'zoom-in');
  zoomInBtn.setAttribute('aria-label', S.zoomIn);
  const zoomOutBtn = button('−', 'btn btn-secondary', 'zoom-out');
  zoomOutBtn.setAttribute('aria-label', S.zoomOut);
  // The four pan buttons: the picture moves a tenth of the view a press,
  // for a pointer that cannot drag and a finger on a phone.
  const panButtons = [
    ['←', S.panLeft, 'pan-left', 'panLeft'],
    ['↑', S.panUp, 'pan-up', 'panUp'],
    ['↓', S.panDown, 'pan-down', 'panDown'],
    ['→', S.panRight, 'pan-right', 'panRight'],
  ].map(([glyph, name, action, method]) => {
    const el = button(glyph, 'btn btn-secondary drawing-editor-pan', action);
    el.setAttribute('aria-label', name);
    el.dataset.pan = method;
    return el;
  });
  const zoomGroup = document.createElement('div');
  zoomGroup.className = 'drawing-editor-zoom';
  zoomGroup.append(fitBtn, zoomInBtn, zoomOutBtn, ...panButtons);

  // The view: the untouched drawing or the plan over it, and one
  // plate at a time.
  const showOriginalBtn = button(
    S.showOriginal,
    'btn btn-secondary drawing-editor-show-original',
    'show-original'
  );
  showOriginalBtn.setAttribute('aria-pressed', 'false');

  const stepper = document.createElement('div');
  stepper.className = 'drawing-editor-stepper';
  stepper.setAttribute('role', 'group');
  stepper.setAttribute('aria-label', S.stepperLabel);
  const prevPlateBtn = button('\u25C0', 'btn btn-secondary', 'prev-plate');
  prevPlateBtn.setAttribute('aria-label', S.prevPlate);
  const nextPlateBtn = button('\u25B6', 'btn btn-secondary', 'next-plate');
  nextPlateBtn.setAttribute('aria-label', S.nextPlate);
  const stepperText = button(
    S.allPlates,
    'btn btn-secondary drawing-editor-stepper-text',
    'all-plates'
  );
  stepper.append(prevPlateBtn, stepperText, nextPlateBtn);

  const viewGroup = document.createElement('div');
  viewGroup.className = 'drawing-editor-view';
  viewGroup.append(showOriginalBtn, stepper);

  const stencilTools = document.createElement('div');
  stencilTools.className = 'drawing-editor-stencil-tools';
  // The working hands only; the view, zoom and history groups get the view
  // row. At a 1280 px window the toolbar's real width is 692 px (the editor
  // shares the window with the customizer) and the groups sum to 1,705 px, so
  // two rows cannot hold them: three named rows, none of which wraps.
  stencilTools.append(
    toolsGroup,
    clearRouteBtn,
    placeHereBtn,
    placeConeBtn,
    paintGroup
  );
  stencilTools.hidden = true;
  viewGroup.hidden = true;
  zoomGroup.hidden = true;
  historyGroup.hidden = true;
  listHistory.group.hidden = true;

  const viewControls = document.createElement('div');
  viewControls.className = 'drawing-editor-view-controls';

  // The drawing, or the thing the drawing makes.
  //
  // A real fieldset with two real radios. Two named choices where only one can
  // be true is what a radio group IS, so the markup says it and nothing has to
  // be repaired with ARIA: arrows move between them, the legend names the
  // question, and a screen reader reads "View, Drawing, radio button, 1 of 2"
  // without being told to.
  //
  // The `name` carries the instance id because more than one surface can exist
  // in a document (the preview area's and the standalone door's), and two
  // groups sharing a name would be ONE group - checking Charm on one surface
  // would silently uncheck Drawing on the other.
  const viewSwitch = document.createElement('fieldset');
  viewSwitch.className = 'drawing-editor-view-switch';
  const viewLegend = document.createElement('legend');
  viewLegend.className = 'sr-only';
  viewLegend.textContent = S.viewLegend;
  viewSwitch.appendChild(viewLegend);

  const viewGroupName = `drawingEditorView-${uid}`;
  const viewRadios = {};
  for (const [value, label] of [
    ['drawing', S.viewDrawing],
    ['charm', S.viewCharm],
  ]) {
    const id = `${viewGroupName}-${value}`;
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = viewGroupName;
    input.id = id;
    input.value = value;
    input.checked = value === 'drawing';
    const labelEl = document.createElement('label');
    labelEl.setAttribute('for', id);
    labelEl.textContent = label;
    // The input is laid OVER its own label at full size rather than clipped
    // to a pixel in the corner. A clipped radio leaves the label as the only
    // thing a pointer can hit, and then the 44 px target belongs to the label
    // while the control belongs to the input - which is fine for a mouse and
    // wrong for anything that aims at the control itself.
    const option = document.createElement('span');
    option.className = 'drawing-editor-view-option';
    option.append(input, labelEl);
    viewSwitch.append(option);
    viewRadios[value] = input;
  }
  // Shown only when there is a model behind the editor. Through the standalone
  // door there is no charm, and a control offering a view that cannot exist is
  // worse than no control.
  viewSwitch.hidden = true;
  viewSwitch.addEventListener('change', (e) => {
    if (e.target && e.target.name === viewGroupName) setView(e.target.value);
  });

  // Said out loud, because a person will see the difference and should not
  // be left wondering whether their model changed. It is shown in the charm
  // view only: it describes the picture beneath, and in the drawing view
  // there is no picture beneath to describe. Not in the live region - the
  // switch already announced what happened, and one action gets one
  // sentence, not two.
  const draftNote = document.createElement('p');
  draftNote.className = 'drawing-editor-draft-note';
  draftNote.textContent = S.draftNote;

  // The charm on request. The drawing view combines by itself (the
  // workspace's business); the charm view renders the charm with the drawing
  // as it is now, as a draft the host draws without touching the design, so
  // Undo never steps through drafts and nothing is written until Apply. Shown
  // in the charm view only, and only when a host offers `onDraftRender` (the
  // standalone door has no charm). The note says which drawing the charm
  // shows, since the person may have changed it since.
  const renderCharmBtn = button(
    S.renderCharm,
    'btn btn-primary drawing-editor-render-charm',
    'render-charm'
  );
  renderCharmBtn.setAttribute('aria-label', S.renderCharmLabel);
  renderCharmBtn.hidden = true;

  // The crop. A relief editor whose host can crop shows the button in
  // the drawing view; the view itself takes the stage's place while it is
  // open, and Undo crop appears once the host says a crop can be taken back.
  const cropBtn = button(
    S.crop,
    'btn btn-secondary drawing-editor-crop-btn',
    'crop'
  );
  cropBtn.setAttribute('aria-label', S.cropLabel);
  cropBtn.hidden = true;
  const undoCropBtn = button(
    S.undoCrop,
    'btn btn-secondary drawing-editor-undo-crop',
    'undo-crop'
  );
  undoCropBtn.hidden = true;
  let panelOpenBeforeCrop = null;
  // The crop view opened on a picture nothing has converted yet
  // (Crop first). There is no drawing behind it, so Save crop hands the
  // rectangle over and closes the editor, and Cancel closes it too.
  let cropFirst = false;
  const cropPanel = createCropPanel({
    say: (text) => say(text),
    onSave: (rect, insets) => {
      const onCrop = callbacks.onCrop;
      leaveCropView();
      if (cropFirst) dismissSurface();
      if (typeof onCrop !== 'function') return;
      // A host that could not crop hands back the sentence that says so.
      Promise.resolve(onCrop(rect, insets)).then((sentence) => {
        if (isOpen && typeof sentence === 'string') say(sentence);
      });
    },
    onCancel: () => {
      leaveCropView();
      if (cropFirst) leave();
    },
  });

  /** Crop and Undo crop belong to the drawing view, for a host that crops. */
  function syncCrop() {
    const drawing = purpose !== 'stencil' && view === 'drawing';
    const onUndo = document.activeElement === undoCropBtn;
    cropBtn.hidden = !(drawing && typeof callbacks.onCrop === 'function');
    undoCropBtn.hidden = !(
      drawing &&
      callbacks.cropUndoable === true &&
      typeof callbacks.onUndoCrop === 'function'
    );
    // The button that has the keyboard never goes away from under it.
    if (onUndo && undoCropBtn.hidden) cropBtn.focus();
  }

  function svgDataUrl(svg) {
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  /**
   * The crop view in the stage's place. The drawer closes the way it does
   * for the charm view and comes back as it was; the host's own picture
   * (a photograph, for a traced one) is shown when it gives one, else the
   * drawing itself.
   */
  function openCropView({
    box: givenBox = null,
    href = null,
    sentences = null,
    returnTo = cropBtn,
  } = {}) {
    if (!isOpen || cropPanel.isOpen() || typeof callbacks.onCrop !== 'function')
      return;
    let box = givenBox;
    if (!box) {
      const doc = new DOMParser().parseFromString(
        currentSvg || '',
        'image/svg+xml'
      );
      const svgRoot = doc.querySelector('svg');
      box = (svgRoot && readDrawingBox(svgRoot)) || {
        x: 0,
        y: 0,
        width: 100,
        height: 100,
      };
    }
    panelOpenBeforeCrop =
      panelToggleBtn.getAttribute('aria-expanded') === 'true';
    setPanel(false);
    stage.hidden = true;
    root.dataset.crop = 'open';
    // On a short screen Crop lives behind More: More shuts over the crop view
    // it would cover, and focus comes back to More, the button still there.
    const cropBehindMore = shortScreen && returnTo === cropBtn;
    if (shortScreen) setMore(false);
    cropPanel.open({
      box,
      previewHref:
        href || callbacks.cropPreviewHref || svgDataUrl(currentSvg || ''),
      insets: callbacks.cropInsets || {},
      returnTo: cropBehindMore ? moreBtn : returnTo,
      ...(sentences ? { sentences } : {}),
      ...(purpose === 'map' ? { note: S.cropKeepsClasses } : {}),
    });
  }

  function leaveCropView() {
    stage.hidden = false;
    delete root.dataset.crop;
    if (panelOpenBeforeCrop !== null) {
      setPanel(panelOpenBeforeCrop);
      panelOpenBeforeCrop = null;
    }
  }

  cropBtn.addEventListener('click', () => openCropView());
  undoCropBtn.addEventListener('click', () => {
    if (typeof callbacks.onUndoCrop === 'function') callbacks.onUndoCrop();
  });
  // The note under the charm view is one note in two states: draft quality
  //, and, once a draft was rendered, which drawing the charm shows.
  let draftRendering = false;
  const setCharmNote = (rendered) => {
    draftNote.textContent = rendered ? S.charmNote : S.draftNote;
    draftNote.dataset.draft = rendered ? 'rendered' : '';
  };

  const applyBtn = button(
    S.applyColours,
    'btn btn-primary drawing-editor-apply',
    'editor-apply'
  );
  applyBtn.hidden = true;

  const closeBtn = button(
    S.close,
    'btn btn-secondary drawing-editor-close',
    'editor-close'
  );

  // The picture is the editor; the side panel is a drawer over
  // it, owned by this toggle. State lives in aria-expanded.
  const panelToggleBtn = button(
    S.panelToggle,
    'btn btn-secondary drawing-editor-panel-toggle',
    'panel-toggle'
  );
  panelToggleBtn.setAttribute('aria-expanded', 'false');
  panelToggleBtn.setAttribute('aria-controls', panelId);

  const body = document.createElement('div');
  body.className = 'drawing-editor-body';

  // The workspace's own DOM goes here: the drawing and its panes.
  const stage = document.createElement('div');
  stage.className = 'drawing-editor-stage';

  const panel = document.createElement('div');
  panel.className = 'drawing-editor-panel';
  panel.id = panelId;

  /**
   * One accordion section. Native `details`/`summary`, because a disclosure
   * that a browser already knows how to open is a disclosure that works with
   * a screen reader, a keyboard and a find-in-page without anybody writing
   * ARIA for it.
   */
  const section = (name, label, open = false) => {
    const details = document.createElement('details');
    details.className = 'drawing-editor-section';
    details.dataset.section = name;
    details.open = open;
    const summary = document.createElement('summary');
    summary.className = 'drawing-editor-section-summary';
    const text = document.createElement('span');
    text.className = 'drawing-editor-section-name';
    text.textContent = label;
    const count = document.createElement('span');
    count.className = 'drawing-editor-section-count';
    count.dataset.count = name;
    summary.append(text, count);
    const content = document.createElement('div');
    content.className = 'drawing-editor-section-body';
    details.append(summary, content);
    return { details, content, count };
  };

  const sections = {
    colours: section('colours', S.sectionColours),
    regions: section('regions', S.sectionRegions, true),
    plates: section('plates', S.sectionPlates),
    warnings: section('warnings', S.sectionWarnings),
  };
  if (isEnabled('dot_display')) sections.dots = section('dots', S.sectionDots);
  for (const key of SECTION_ORDER) {
    if (sections[key]) panel.appendChild(sections[key].details);
  }

  const backToToolbar = document.createElement('a');
  backToToolbar.className = 'drawing-editor-skip';
  backToToolbar.href = `#${titleId}`;
  backToToolbar.textContent = S.backToToolbar;
  panel.appendChild(backToToolbar);

  /**
   * Is the panel a full-width drawer at this size, rather than a side strip?
   *
   * The stylesheet decides where that band is, with a container query on the
   * editor. This needs the answer BEFORE anything is laid out - the starting
   * state is chosen as the editor opens - so the number is repeated in
   * PANEL_DRAWER_MAX_WIDTH and a test pins the two together.
   *
   * Falls back to the window when the editor has no width yet, which happens
   * when the purpose is applied before the host is shown.
   */
  function panelIsDrawer() {
    const width = root.getBoundingClientRect().width || window.innerWidth || 0;
    return width > 0 && width <= PANEL_DRAWER_MAX_WIDTH;
  }

  let shortScreen = false;

  /**
   * The drawer's one switch: the panel's own hidden is the state. A drawing
   * that was whole in view stays whole beside it, or above it on a phone.
   */
  function setPanel(open) {
    if (panel.hidden === (open === true)) pictureView().keepWhole();
    panel.hidden = open !== true;
    panelToggleBtn.setAttribute('aria-expanded', String(open === true));
    root.classList.toggle('drawing-editor--panel-open', open === true);
    // On a short screen the list and More share the one place beside the
    // picture.
    if (open === true && shortScreen) setMore(false);
  }

  const status = document.createElement('p');
  status.className = 'drawing-editor-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  // ── The stencil purpose's own content ───────────────────────────────────
  const swatchList = document.createElement('ul');
  swatchList.className = 'drawing-editor-swatches';

  const addColourForm = buildAddColourForm(uid);

  const regionsBlock = document.createElement('div');
  regionsBlock.className = 'drawing-editor-regions';
  regionsBlock.hidden = true;

  const tableUndoBtn = button(
    S.undoBesideTable,
    'btn btn-secondary drawing-editor-table-undo',
    'undo'
  );

  const platesList = document.createElement('ol');
  platesList.className = 'drawing-editor-plates';

  const ruleField = buildRuleField(uid);

  const islandsList = document.createElement('ul');
  islandsList.className = 'drawing-editor-islands';

  sections.colours.content.append(swatchList, addColourForm.form);
  sections.plates.content.append(platesList, ruleField.wrap);

  const canvasLabel = document.createElement('span');
  canvasLabel.className = 'sr-only';
  canvasLabel.id = canvasLabelId;
  canvasLabel.textContent = S.canvasLabel;

  // What the tints mean, in words beside each swatch: color is never the
  // only signal, and the legend is the one place the four looks are named.
  const legend = document.createElement('ul');
  legend.className = 'drawing-editor-legend';
  legend.setAttribute('aria-label', S.legendLabel);
  for (const [kind, text] of [
    ['painted', S.legendPainted],
    ['base', S.legendBase],
    ['removed', S.legendRemoved],
    ['unpainted', S.legendUnpainted],
    ['plate', S.legendPlate],
  ]) {
    const li = document.createElement('li');
    li.dataset.kind = kind;
    const chip = document.createElement('span');
    chip.className = 'drawing-editor-legend-chip';
    chip.setAttribute('aria-hidden', 'true');
    li.append(chip, document.createTextNode(text));
    legend.appendChild(li);
  }
  legend.hidden = true;

  // The map purpose's legend: a shape takes its level's color, as a charm's
  // shape takes its layer's, and a shape left off is hatched.
  const mapLegend = document.createElement('ul');
  mapLegend.className = 'drawing-editor-legend drawing-editor-map-legend';
  mapLegend.setAttribute('aria-label', S.mapLegendLabel);
  for (const [kind, text] of [
    ['level-1', S.mapLegendFloor],
    ['level-2', S.mapLegendSymbol],
    ['level-3', S.mapLegendTop],
    ['off', S.mapLegendOff],
    ['chosen', S.mapLegendChosen],
  ]) {
    const li = document.createElement('li');
    li.dataset.kind = kind;
    const chip = document.createElement('span');
    chip.className = 'drawing-editor-legend-chip';
    chip.setAttribute('aria-hidden', 'true');
    li.append(chip, document.createTextNode(text));
    mapLegend.appendChild(li);
  }
  mapLegend.hidden = true;

  body.append(stage, cropPanel.element, panel);
  // Two rows that never depend on state.
  //
  // One header row holding the title, Shapes, the whole workspace footer
  // (Apply, its hint sentence, Save, Keep original, Reset) and Close wraps at
  // the editor's real 692 px, because the hint alone is 418 px wide, and it
  // reflows whenever the hint comes and goes, so the layout moves as the
  // person works. On a phone the same pile takes 401 px of a 753 px surface.
  //
  // Row 1 is the name of the thing and the two ways out of it. Row 2 is the
  // work: which view, then what to do with it, then a More for the three
  // controls a person reaches for now and then. The hint sentence lives on
  // the status line, where a sentence belongs, so no row's height depends on
  // whether a button happens to be disabled.
  const toolbarHeaderRow = document.createElement('div');
  toolbarHeaderRow.className =
    'drawing-editor-toolbar-row drawing-editor-toolbar-row--header';
  const toolbarViewRow = document.createElement('div');
  toolbarViewRow.className =
    'drawing-editor-toolbar-row drawing-editor-toolbar-row--view';

  // The overflow. In the flow under its row, not over the drawing: the same
  // choice the shapes row's More made, for the same reason - an absolutely
  // positioned menu is clipped by whatever scrolls around it.
  const moreBtn = button(
    S.moreTools,
    'btn btn-secondary drawing-editor-more-btn',
    'editor-more'
  );
  moreBtn.setAttribute('aria-label', S.moreToolsLabel);
  moreBtn.setAttribute('aria-expanded', 'false');
  moreBtn.setAttribute('aria-controls', moreId);
  const morePanel = document.createElement('div');
  morePanel.className = 'drawing-editor-more-panel';
  morePanel.id = moreId;
  morePanel.hidden = true;
  function setMore(open) {
    morePanel.hidden = open !== true;
    moreBtn.setAttribute('aria-expanded', String(open === true));
    root.classList.toggle('drawing-editor--more-open', open === true);
    if (open === true && shortScreen) setPanel(false);
  }
  moreBtn.addEventListener('click', () => setMore(morePanel.hidden));
  /**
   * Escape shuts the innermost thing that is open, and this menu is one of
   * them. Without it, one press with More open would leave the editor
   * entirely. Focus goes back to the button that opened it.
   */
  function closeToolbarMore() {
    if (morePanel.hidden) return false;
    setMore(false);
    moreBtn.focus();
    return true;
  }

  toolbarHeaderRow.append(title, viewSwitch, panelToggleBtn, closeBtn);
  toolbarViewRow.append(
    stencilTools,
    zoomGroup,
    viewGroup,
    historyGroup,
    cropBtn,
    undoCropBtn,
    renderCharmBtn,
    draftNote,
    applyBtn,
    moreBtn
  );
  toolbar.append(toolbarHeaderRow, toolbarViewRow, morePanel);
  // The status line and the Apply hint share one block, so the sentence that
  // says why Apply is off sits beside the sentence that says what happened
  // instead of inside the button row.
  const statusLine = document.createElement('div');
  statusLine.className = 'drawing-editor-statusline';
  statusLine.append(status);
  // The editor opened before any picture: a sentence saying what it takes,
  // and the button that chooses one. The header keeps the name and Close.
  const emptyState = document.createElement('div');
  emptyState.className = 'drawing-editor-empty';
  emptyState.hidden = true;
  const emptySentence = document.createElement('p');
  emptySentence.className = 'drawing-editor-empty-sentence';
  const emptyChoose = document.createElement('button');
  emptyChoose.type = 'button';
  emptyChoose.className = 'btn btn-primary drawing-editor-empty-choose';
  emptyChoose.textContent = S.choosePicture;
  emptyState.append(emptySentence, emptyChoose);
  root.append(skipToTable, toolbar, statusLine, emptyState, body);
  // Whatever else is in the element is an editor nobody destroyed;
  // the surface owns the element and there is one editor in it.
  surfaceEl
    .querySelectorAll(':scope > .drawing-editor')
    .forEach((stale) => stale.remove());
  surfaceEl.appendChild(root);

  // ── Mount the workspace, then put its pieces where the surface wants them
  const workspace = createSvgPrepWorkspace(stage);
  const refs = workspace._refs;
  // Its own title, expand and close would duplicate the surface's.
  refs.title.hidden = true;
  refs.fullscreenBtn.hidden = true;
  refs.closeBtn.hidden = true;
  viewControls.append(
    refs.designWidthGroup,
    refs.compareBtn,
    refs.rolesToggleBtn,
    refs.designWidthHelp
  );
  // Apply / Save SVG / Save DXF / Keep original / Reset: the workspace's
  // footer IS the action row, listeners and all, so it moves whole - into the
  // working row now, before the More it shares the line with.
  toolbarViewRow.insertBefore(refs.footer, moreBtn);
  // The three tools a person reaches for now and then go behind More; the
  // hint sentence goes to the status line. Both leave the button row, which
  // is why its height does not move with the work.
  morePanel.append(viewControls);
  statusLine.append(refs.applyHint);

  // Save, Keep original and Reset are finishing moves, reached for now and
  // then: behind More at every width, so the row keeps to what is in use and
  // the picture keeps the height. Moved, never copied: the same nodes with the
  // same listeners and one accessible name each.
  morePanel.prepend(refs.saveBtn, refs.saveDxfBtn, refs.keepBtn, refs.resetBtn);
  // The workspace hears its buttons through the footer they left: More has
  // to pass their presses on, or Save, Keep original and Reset do nothing.
  morePanel.addEventListener('click', workspace.footerClick);
  /**
   * On the standalone door Save (and Save DXF, for a drawing that came in as
   * one) is the main action, since there is no model and so no Apply, and a
   * main action does not wait behind More: they keep their place on the row
   * there, and go behind More wherever Apply leads.
   */
  function placeSave(onRow) {
    if (onRow) refs.footer.append(refs.saveBtn, refs.saveDxfBtn);
    else morePanel.prepend(refs.saveBtn, refs.saveDxfBtn);
  }

  // ── A short screen ─────────────────────────────────────────────────────
  // A phone held sideways leaves the editor about 220 px of the screen: the
  // header row, the working row and the status line took all of it, and the
  // picture began below the screen's edge. Under 500 px of height the
  // working row folds behind More, whole; Fit and the main action (Apply,
  // or Save on the standalone door) join Shapes, More and Close on the
  // header row; the title and the status line leave the screen for the live
  // region and the app header steps aside until Close (the stylesheet, on
  // data-short); the picture keeps what is left.
  // The same nodes move, listeners and all, and come back to the row in
  // order when the screen is tall again. More opens beside the picture here,
  // where the list opens, one at a time: its zoom and pan buttons have to
  // leave the picture in view to mean anything.
  //
  // Landscape as well as short: an on-screen keyboard can take an upright
  // phone under 500 px, and folding then would move, and so blur, the very
  // field being typed in.
  const SHORT_SCREEN = '(max-height: 500px) and (orientation: landscape)';
  const viewRowOrder = [
    stencilTools,
    zoomGroup,
    viewGroup,
    historyGroup,
    cropBtn,
    undoCropBtn,
    renderCharmBtn,
    draftNote,
    applyBtn,
    refs.footer,
    moreBtn,
  ];
  // The legend (the colors' key under the picture) goes behind More as
  // well, and comes back to its own place in the stage.
  const legendHome = {
    parent: refs.legendRow.parentNode,
    next: refs.legendRow.nextSibling,
  };
  function foldForHeight(short) {
    if (short === shortScreen) return;
    shortScreen = short;
    if (short) {
      toolbarHeaderRow.insertBefore(fitBtn, panelToggleBtn);
      toolbarHeaderRow.insertBefore(applyBtn, panelToggleBtn);
      toolbarHeaderRow.insertBefore(refs.footer, panelToggleBtn);
      toolbarHeaderRow.insertBefore(moreBtn, closeBtn);
      morePanel.prepend(
        stencilTools,
        zoomGroup,
        viewGroup,
        historyGroup,
        cropBtn,
        undoCropBtn,
        renderCharmBtn,
        draftNote
      );
      morePanel.append(refs.legendRow);
      body.prepend(morePanel);
      root.dataset.short = 'true';
    } else {
      zoomGroup.prepend(fitBtn);
      toolbarViewRow.append(...viewRowOrder);
      toolbar.append(morePanel);
      if (legendHome.parent) {
        legendHome.parent.insertBefore(refs.legendRow, legendHome.next);
      }
      delete root.dataset.short;
    }
    if (!surfaceEl.hidden) shareWidth(short);
  }
  const shortMedia =
    typeof window.matchMedia === 'function'
      ? window.matchMedia(SHORT_SCREEN)
      : null;
  if (shortMedia) {
    foldForHeight(shortMedia.matches === true);
    if (typeof shortMedia.addEventListener === 'function') {
      shortMedia.addEventListener('change', (e) => foldForHeight(e.matches));
    }
  }

  // ── Clear of the messages bar ───────────────────────────────────────────
  // 21 px of the shapes panel's last row, and of the picture, would lie under
  // the collapsed OpenSCAD Messages bar on the charm host.
  const footWatch = createFootWatch(root);
  // The map purpose's column name, above the list the menus sit in.
  const classHeading = document.createElement('p');
  classHeading.className = 'drawing-editor-class-heading';
  classHeading.textContent = S.colClass;
  classHeading.hidden = true;
  // A draft's whole classes, one press each, and which rows the list shows.
  const mapGroups = document.createElement('div');
  mapGroups.className = 'drawing-editor-map-groups';
  mapGroups.hidden = true;
  const groupSwitches = document.createElement('fieldset');
  groupSwitches.className = 'drawing-editor-map-switches';
  const groupLegend = document.createElement('legend');
  groupLegend.textContent = S.mapGroupsLegend;
  groupSwitches.appendChild(groupLegend);
  const showRow = document.createElement('div');
  showRow.className = 'drawing-editor-map-show';
  const showSelect = document.createElement('select');
  showSelect.id = `${canvasLabelId}-show`;
  for (const [value, words] of [
    ['all', S.mapShowAll],
    ['on', S.mapShowOn],
  ]) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = words;
    showSelect.appendChild(opt);
  }
  const showLabel = document.createElement('label');
  showLabel.htmlFor = showSelect.id;
  showLabel.textContent = S.mapShow;
  showRow.append(showLabel, showSelect);
  mapGroups.append(groupSwitches, showRow);
  // Choose several: a checkbox on each row, and one class for all the shapes
  // ticked. The bar sticks over the list, so it is the list's neighbor and
  // not the button's: Set class stays at hand in a long one.
  const chooseBlock = document.createElement('div');
  chooseBlock.className = 'drawing-editor-choose';
  chooseBlock.hidden = true;
  const chooseBtn = button(
    S.chooseSeveral,
    'btn btn-secondary drawing-editor-choose-btn',
    'choose-several'
  );
  chooseBtn.setAttribute('aria-pressed', 'false');
  chooseBtn.id = `${canvasLabelId}-choose-several`;
  const chooseWhole = document.createElement('div');
  chooseWhole.className = 'drawing-editor-choose-whole';
  chooseWhole.setAttribute('role', 'group');
  chooseWhole.setAttribute('aria-labelledby', chooseBtn.id);
  chooseWhole.hidden = true;
  const chooseBar = document.createElement('fieldset');
  chooseBar.className = 'drawing-editor-choose-bar';
  chooseBar.hidden = true;
  const chooseCount = document.createElement('legend');
  const chooseAllBtn = button(S.chooseAll, 'btn btn-secondary', 'choose-all');
  const chooseNoneBtn = button(
    S.chooseNone,
    'btn btn-secondary',
    'choose-none'
  );
  const chooseClass = document.createElement('select');
  chooseClass.className = 'drawing-editor-choose-class';
  chooseClass.id = `${canvasLabelId}-choose-class`;
  const chooseClassLabel = document.createElement('label');
  chooseClassLabel.htmlFor = chooseClass.id;
  chooseClassLabel.textContent = S.chooseClass;
  const setClassBtn = button(
    S.setClass,
    'btn btn-primary drawing-editor-set-class',
    'set-class'
  );
  const chooseNewClassBtn = button(
    S.newClass,
    'btn btn-secondary drawing-editor-new-class-btn',
    'new-class-chosen'
  );
  chooseWhole.append(chooseAllBtn, chooseNoneBtn);
  chooseBlock.append(chooseBtn, chooseWhole);
  chooseBar.append(
    chooseCount,
    chooseClassLabel,
    chooseClass,
    setClassBtn,
    chooseNewClassBtn
  );

  // New class: one form, put beside the button that opened it, in a row's
  // More or under the bar.
  const newClassForm = document.createElement('form');
  newClassForm.className = 'drawing-editor-new-class';
  newClassForm.id = `${canvasLabelId}-new-class`;
  newClassForm.hidden = true;
  newClassForm.noValidate = true;
  const newClassSet = document.createElement('fieldset');
  const newClassLegend = document.createElement('legend');
  const newClassNameId = `${canvasLabelId}-new-class-name`;
  const newClassNameLabel = document.createElement('label');
  newClassNameLabel.htmlFor = newClassNameId;
  newClassNameLabel.textContent = S.newClassName;
  const newClassName = document.createElement('input');
  newClassName.type = 'text';
  newClassName.id = newClassNameId;
  newClassName.maxLength = OWN_NAME_MAX;
  newClassName.autocomplete = 'off';
  const newClassHint = document.createElement('p');
  newClassHint.id = `${newClassNameId}-hint`;
  newClassHint.className = 'drawing-editor-new-class-hint';
  newClassHint.textContent = S.newClassNameHint(OWN_NAME_MAX);
  const newClassError = document.createElement('p');
  newClassError.id = `${newClassNameId}-error`;
  newClassError.className = 'drawing-editor-new-class-error';
  newClassError.hidden = true;
  newClassName.setAttribute('aria-describedby', newClassHint.id);
  const newClassLevels = document.createElement('fieldset');
  newClassLevels.className = 'drawing-editor-new-class-levels';
  const newClassLevelsLegend = document.createElement('legend');
  newClassLevelsLegend.textContent = S.newClassLevel;
  newClassLevels.append(newClassLevelsLegend);
  const makeClassBtn = document.createElement('button');
  makeClassBtn.type = 'submit';
  makeClassBtn.className = 'btn btn-primary';
  makeClassBtn.textContent = S.makeClass;
  const cancelClassBtn = button(
    S.cancelClass,
    'btn btn-secondary',
    'cancel-new-class'
  );
  const newClassActions = document.createElement('div');
  newClassActions.className = 'drawing-editor-new-class-actions';
  newClassActions.append(makeClassBtn, cancelClassBtn);
  newClassSet.append(
    newClassLegend,
    newClassNameLabel,
    newClassName,
    newClassHint,
    newClassError,
    newClassLevels,
    newClassActions
  );
  newClassForm.append(newClassSet);
  const newClassNote = document.createElement('p');
  newClassNote.className = 'drawing-editor-new-class-note';
  newClassNote.hidden = true;
  const shapesBlock = document.createElement('div');
  shapesBlock.className = 'drawing-editor-shapes';
  refs.bulkTools.insertBefore(
    refs.layerSummary,
    refs.bulkTools.querySelector('summary').nextSibling
  );
  shapesBlock.append(
    refs.thinNotice,
    refs.thinFix,
    listHistory.group,
    refs.bulkBar,
    mapGroups,
    chooseBlock,
    chooseBar,
    newClassForm,
    newClassNote,
    classHeading,
    refs.objects
  );
  sections.regions.content.append(shapesBlock, regionsBlock);
  sections.warnings.content.append(refs.warnings, islandsList);

  // The region canvas lives in the stage beside the workspace's panes and
  // shows for the stencil purpose, where the panes hide.
  stage.appendChild(canvasLabel);
  const reliefHelp = document.createElement('p');
  reliefHelp.className = 'sr-only';
  reliefHelp.id = `${canvasLabelId}-relief-help`;
  reliefHelp.textContent = S.reliefPictureHelp;
  stage.appendChild(reliefHelp);
  const canvas = createRegionCanvas({
    container: stage,
    labelId: canvasLabelId,
    on: {
      // In the map purpose a shape has no paint: a click, Enter or a double
      // click goes to its row's Class menu, or, while several are being
      // chosen, adds the shape or lets it go.
      onClick: (key, shift, ctrl) => {
        if (purpose === 'map') {
          pressMapShape(key, { ctrl });
          return;
        }
        if (shift) toggleSelected(key);
        else setSelection(new Set([key]));
        announceSelection();
        revealStencilRow(key);
      },
      onEmptyClick: (shift, ctrl) => {
        if (purpose === 'map') {
          if (!shift && !ctrl) clearMapChoice();
          return;
        }
        if (shift || selected.size === 0) return;
        setSelection(new Set());
        announceSelection();
      },
      onMarquee: (keys, shift) => {
        if (purpose === 'map') {
          chooseInside(keys);
          return;
        }
        const next = shift ? new Set(selected) : new Set();
        for (const k of keys) next.add(k);
        setSelection(next);
        announceSelection();
      },
      onPaint: (key) => {
        if (purpose !== 'map') assign([key], paintSelect.value);
      },
      onRemove: (key) => {
        if (purpose !== 'map') remove([key]);
      },
      onHighlight: (key) =>
        purpose === 'map' ? describeMapHighlight(key) : describeHighlight(key),
      onToggle: (key) => {
        if (purpose === 'map') {
          pressMapShape(key);
          return;
        }
        toggleSelected(key);
        announceSelection();
      },
      // The map purpose's marks, dragged or carried; the surface records
      // each whole move as one command and says where the mark stands.
      canMove: (key) =>
        purpose === 'map' && !choosing && markOf(Number(key)) !== null,
      onPickUp: (key) => say(S.markPickedUp(nameOfOriginal(Number(key)))),
      onMoving: (key, dx, dy) => {
        const orig = Number(key);
        const [x, y] = markPosition(orig, dx, dy);
        say(S.markAt(nameOfOriginal(orig), x, y));
      },
      onMoveEnd: (key, dx, dy) => moveMark(Number(key), dx, dy),
      onPutBack: (key) => {
        const orig = Number(key);
        const [x, y] = markPosition(orig);
        say(S.markPutBack(nameOfOriginal(orig), x, y));
      },
      onOpenColour: (key) => {
        if (purpose === 'map') {
          if (!choosing) focusMapRow(key);
          return;
        }
        const select = rowSelect(key);
        if (!select) return;
        select.focus();
        if (typeof select.showPicker === 'function') {
          try {
            select.showPicker();
          } catch {
            // Needs a user gesture in some browsers; focus is enough then.
          }
        }
      },
    },
  });
  canvas.root.hidden = true;
  stage.append(legend, mapLegend);

  let isOpen = false;
  /** Open before any picture: the empty state on screen. */
  let empty = false;
  let chooseFile = null;
  let purpose = 'relief';
  // The map purpose's state: a class per shape, keyed by the shape's
  // ORIGINAL index (the numbering the workspace's roles travel in, the only
  // one that survives a delete), and the elements the drawing was read into.
  const mapClasses = new Map();
  /** The classes made on this map (makeOwnClass), in the order made. */
  let ownClasses = [];
  const classRow = (key) => mapClass(key, ownClasses);
  let mapElements = [];
  /** The rings of a drawing: each one's shape, and the ring it is inside. */
  let mapRings = [];
  /** How each of its shapes cuts the one it is drawn on (shape-holes.js). */
  let mapCuts = [];
  /** The piece each of its shapes is a ring of, with its lines set apart. */
  let mapPieces = [];
  // A draft (a plan from OpenStreetMap): the Class menu's last entry reads
  // Off and Apply says how many features are on.
  let isDraft = false;
  /** Whether Choose several is pressed. */
  let choosing = false;
  // Whether Ctrl or Shift began the choosing rather than the button: then a
  // plain press is one shape again and ends the group, as in any list.
  let choosingByKey = false;
  // The editor setting the list's choice itself, not a press on a row.
  let settingChoice = false;
  // The route under the Walk this tool: the shapes picked, in walking order,
  // with their points (from the host's features), and the class each had
  // before, for Clear route.
  let route = [];
  const routePrev = new Map();
  /** 'drawing' or 'charm'. Back to the drawing on every open. */
  let view = 'drawing';
  /** Whether the drawer was open when the charm view closed it. */
  let panelOpenBeforeCharm = null;
  let callbacks = {};
  let trap = null;
  let previousFocus = null;
  // The stencil purpose's state, all of it.
  let engine = null;
  let currentSvg = null;
  let regions = [];
  let silhouette = null;
  let plan = null;
  let initialPlan = null;
  let openToken = 0;
  let selected = new Set();
  const rows = new Map();
  const stack = createCommandStack({ onChange: updateHistoryButtons });
  // The workspace rebuilds its rows on a delete and on its undo, menus and
  // switches with them, so the map purpose's menus are put back whenever
  // the list changes under it.
  const rowsObserver =
    typeof MutationObserver === 'function'
      ? new MutationObserver(() => {
          if (isOpen && purpose === 'map') ensureClassSelects();
        })
      : null;
  rowsObserver?.observe(refs.objects, { childList: true });
  // The view: the plan or the original, and which plate, if any.
  let showingOriginal = false;
  let plateIndex = -1;

  // The status line is the editor's one voice: a polite region reads its own
  // changes, and the host's announcer as well said every sentence twice. A
  // region only reads a change it was already on screen for, though, so a
  // sentence written in the turn the editor appears, or in the turn it goes,
  // is the announcer's to say instead.
  let statusOnScreen = false;
  let saidThisTurn = null;
  const say = (message) => {
    if (!message) return;
    if (!statusOnScreen) {
      status.textContent = message;
      if (typeof announce === 'function') announce(message);
      return;
    }
    saidThisTurn = message;
    setTimeout(() => {
      if (saidThisTurn === message) saidThisTurn = null;
    }, 0);
    if (message === status.textContent || message === repeating) {
      sayAfterGap(message);
    } else {
      stopRepeat();
      status.textContent = message;
    }
  };

  /**
   * A key pressed again can have the same answer, and a screen reader passes over
   * words that stand there already, so the line is empty for a moment first. It keeps
   * its height, so that the picture below does not move.
   */
  let repeating = null;
  let repeatTimer = null;
  function sayAfterGap(message) {
    const { height } = status.getBoundingClientRect();
    stopRepeat();
    repeating = message;
    status.textContent = '';
    status.style.minHeight = `${height}px`;
    repeatTimer = setTimeout(() => {
      stopRepeat();
      // Something newer may stand there by now.
      if (!status.textContent) status.textContent = message;
    }, REPEAT_GAP_MS);
  }

  function stopRepeat() {
    clearTimeout(repeatTimer);
    repeating = null;
    status.style.minHeight = '';
  }

  /** The same voice for the braille dot display, whose walk can have just emptied the line. */
  const sayAnew = (message) => {
    if (status.textContent) say(message);
    else if (statusOnScreen) sayAfterGap(message);
  };

  /**
   * A shape chosen on the picture is found in the list, the same way in every
   * purpose: the list opens if it was closed, and its row comes to the middle.
   */
  function revealRow(row) {
    if (!row) return;
    if (panel.hidden) setPanel(true);
    sections.regions.details.open = true;
    centerInScroller(row, panel);
  }

  /**
   * A display's keys have gone to a shape. The list shows it, except while a person is
   * at the display's own controls and would lose them from view.
   *
   * @param {HTMLElement} row
   * @returns {boolean} Whether the keyboard was at another shape and came along
   */
  function bringKeyboard(row) {
    const { activeElement } = document;
    const from = activeElement?.closest('.svg-prep-object');
    const isOpen = !panel.hidden && sections.regions.details.open;
    if (isOpen && !sections.dots.details.contains(activeElement)) {
      centerInScroller(row, panel);
    }
    if (!from || from === row) return false;
    const choice =
      activeElement.type === 'radio' &&
      row.querySelector('input[type="radio"]:checked');
    (choice || row).focus({ preventScroll: true });
    return true;
  }

  /** The stencil's row for a region; the keyboard stays with the picture. */
  function revealStencilRow(key) {
    revealRow(rows.get(key)?.tr);
  }

  /** The picture on screen, with one way to move: every purpose answers these. */
  const pictureView = () => (purpose === 'relief' ? workspace.picture : canvas);

  /** Put a count beside a section name, or nothing when there is none. */
  const setCount = (name, n) => {
    const el = sections[name];
    if (!el) return;
    el.count.textContent = n === null || n === undefined ? '' : String(n);
  };

  // ── The braille dot display ────────────────────────────────────────────
  let dots = null;

  /** The pins have a charm's or a logo's shapes, for as long as they are here. */
  function syncDots() {
    if (!dotDisplay || !sections.dots) return;
    if (!isOpen || empty || cropFirst || purpose !== 'relief') {
      dots?.close();
      return;
    }
    if (!dots) {
      const { details, content: host } = sections.dots;
      dots = dotDisplay.mountPanel({ host, workspace, say: sayAnew, undo });
      // Connected in the editor before this one, whose section stood open.
      if (dotDisplay.isConnected()) details.open = true;
    }
    dots.open();
  }

  sections.dots?.details.addEventListener(
    'toggle',
    async () => {
      try {
        dotDisplay ??= await import('../dot-display/panel.js');
        // The editor can be closed by now, or open on something else.
        syncDots();
      } catch (err) {
        console.error('[Drawing editor] the dot display did not load:', err);
        const sentence = partNotLoaded(NOT_DONE.dotDisplay);
        sections.dots.content.textContent = sentence;
        say(sentence);
      }
    },
    { once: true }
  );

  // ── The width beside the Customizer column ─────────────────────────────
  // On a short screen the Customizer may stand open as a column at the
  // left, and the editor in the rest of the width cannot hold its header
  // row. The editor closes the column while it is open, as the app header
  // steps aside, through the column's own button so its state stays one,
  // and opens it again when it closes, so the button that opened the
  // editor is there to return to. A column the person closed stays closed.
  let columnClosedHere = false;
  function focusWhenShown(el, tries = 20) {
    el.focus();
    if (document.activeElement === el || tries <= 0) return;
    requestAnimationFrame(() => focusWhenShown(el, tries - 1));
  }
  function shareWidth(on) {
    const toggle = document.getElementById('collapseParamPanelBtn');
    if (!toggle || toggle.getClientRects().length === 0) return;
    const open = toggle.getAttribute('aria-expanded') === 'true';
    if (on) {
      if (!open || columnClosedHere) return;
      columnClosedHere = true;
      toggle.click();
    } else if (columnClosedHere) {
      columnClosedHere = false;
      if (!open) toggle.click();
    }
  }

  function show() {
    surfaceEl.hidden = false;
    surfaceEl.classList.remove('hidden');
    if (shortScreen) shareWidth(true);
    requestAnimationFrame(() => {
      statusOnScreen = !surfaceEl.hidden;
      footWatch.watch();
    });
  }

  function hide() {
    surfaceEl.hidden = true;
    surfaceEl.classList.add('hidden');
    statusOnScreen = false;
    stopRepeat();
    footWatch.unwatch();
    if (saidThisTurn && typeof announce === 'function') announce(saidThisTurn);
    saidThisTurn = null;
  }

  /**
   * Give the area back. Never calls a callback itself: `finish` does that,
   * BEFORE this runs, because the host reads the workspace's state (roles,
   * deletions, layers) inside its callback and the workspace clears part of
   * that state as it closes.
   */
  function teardown() {
    if (trap) {
      trap.deactivate();
      trap = null;
    }
    workspace.close();
    syncDots();
    if (cropPanel.isOpen()) {
      cropPanel.close();
      leaveCropView();
    }
    hide();
    shareWidth(false);
    cropFirst = false;
    delete root.dataset.cropFirst;
    resetView();
    status.textContent = '';
    leaveEmpty();
    if (typeof onClose === 'function') onClose(surfaceEl);
    // The opener may be inside the Customizer column that is opening again
    // this moment, not yet shown: the focus waits a frame at a time for it.
    const back = fullscreen && previousFocus?.focus ? previousFocus : null;
    previousFocus = null;
    if (back) focusWhenShown(back);
  }

  /**
   * Leave without a verdict: Close, and Escape where Escape is the way out.
   *
   * Close does not mean "the original stands": a look at an applied drawing
   * must not end with the charm reverting to the raw one. A host that offers
   * `onClose` is asked to leave things as they are; one that does not (the
   * Edit Drawing door) gets Keep original. The Keep original button is not
   * routed through here and keeps its meaning.
   */
  function leave() {
    finish(
      typeof callbacks.onClose === 'function' ? 'onClose' : 'onKeepOriginal'
    );
  }

  /**
   * Leave the editor with a verdict. Idempotent: the workspace's own close
   * and the surface's Escape can both arrive for the one gesture, and only
   * the first one counts.
   */
  function finish(which, ...args) {
    if (!isOpen) return;
    isOpen = false;
    const fn = callbacks[which];
    try {
      if (typeof fn === 'function') fn(...args);
    } finally {
      teardown();
    }
  }

  /**
   * Open the surface on a drawing.
   *
   * @param {string} svgString
   * @param {object} analysis - From analyzeSvg
   * @param {object} [options] - The workspace's own options (sourceName,
   *   initialOverrides, initialOffsets, initialDeleted, layersEnabled,
   *   initialLayers, mode, tools, onSave, onSaveDxf) pass straight through,
   *   plus `purpose` ('relief' | 'stencil'), `openedSentence` and
   *   `initialPlan` (a saved plan, laid back over the regions found).
   */
  /** The empty state off, whatever replaces it. */
  function leaveEmpty() {
    empty = false;
    chooseFile = null;
    delete root.dataset.empty;
    emptyState.hidden = true;
  }

  emptyChoose.addEventListener('click', () => {
    if (typeof chooseFile === 'function') chooseFile();
  });

  /** Tab stays inside a full-screen editor, and Escape is the way out. */
  function startFullscreenTrap(initialFocus) {
    trap = createDocumentFocusTrap(root, {
      // A row's menu is the smallest thing open, so it is the first thing
      // Escape shuts. Without this, one press with a menu open left the
      // editor entirely - a long way further than anybody meant to go.
      onEscape: () => {
        if (closeNewClass(true)) return;
        if (cropPanel.isOpen()) {
          cropPanel.cancel();
          return;
        }
        if (closeToolbarMore()) return;
        if (workspace.closeOpenMenu?.()) return;
        leave();
      },
    });
    trap.activate({ initialFocus, initialFocusDelay: 0 });
  }

  /**
   * Open the editor before any picture. It says what it takes (the host
   * builds the sentence from the file types its control accepts) and offers
   * to choose a file; the host opens the editor on the file chosen. Close
   * and Escape close it as any editor.
   *
   * @param {object} options
   * @param {string} options.sentence - what to choose, said once (A11Y)
   * @param {() => void} options.onChooseFile - opens the file chooser
   * @param {() => void} [options.onClose] - the editor closed with nothing
   */
  function openEmpty({
    sentence = '',
    onChooseFile = null,
    onClose: closed,
  } = {}) {
    if (isOpen) return;
    callbacks = typeof closed === 'function' ? { onClose: closed } : {};
    resetView();
    empty = true;
    chooseFile = onChooseFile;
    root.dataset.empty = 'true';
    emptySentence.textContent = sentence;
    emptyState.hidden = false;
    isOpen = true;
    show();
    // Said by the host's announcer, not the status line: the sentence is on
    // screen already, and the status line would show it twice.
    if (typeof announce === 'function' && sentence) announce(sentence);
    if (typeof onOpen === 'function') onOpen(surfaceEl);
    previousFocus = document.activeElement;
    if (fullscreen) startFullscreenTrap(title);
    title.focus();
  }

  function open(svgString, analysis, options = {}) {
    // A drawing chosen from the empty editor opens in it.
    const fromEmpty = empty;
    if (fromEmpty) leaveEmpty();
    const {
      purpose: askedPurpose,
      openedSentence,
      initialPlan: savedPlan,
      initialClasses: savedClasses = null,
      ownClasses: savedOwn = null,
      draft = false,
      startInCropView = false,
      pictureHref = null,
      pictureBox = null,
      ...rest
    } = options;
    const reopening = isOpen;
    callbacks = rest;
    purpose =
      askedPurpose === 'stencil'
        ? 'stencil'
        : askedPurpose === 'map'
          ? 'map'
          : 'relief';
    root.dataset.purpose = purpose;
    isDraft = purpose === 'map' && draft === true;
    // A map host says where its trimmed sheet falls: a dashed frame over
    // the plan, gone for any other purpose or host.
    canvas.showTrim(purpose === 'map' ? rest.trim || null : null);
    // Every open starts on the drawing. A re-trace calls open() on an
    // editor that is already up, and coming back to a charm view of a drawing
    // that has just changed underneath it would be showing the old charm.
    resetView();
    // No charm to switch to without a model behind the editor (`mode` is the
    // same flag the workspace reads to decide whether Apply means anything),
    // and none on the stencil purpose either: what sits behind THAT editor is
    // a tile of plates, and a control labeled Charm would be naming something
    // that is not there.
    viewSwitch.hidden = rest.mode === 'file' || purpose !== 'relief';
    placeSave(rest.mode === 'file');
    syncRenderCharm();
    isOpen = true;
    currentSvg = svgString;
    initialPlan = savedPlan || null;
    show();

    // Crop first. The editor opens on a picture nothing has converted
    // yet, straight into the crop view. There is no drawing, so the
    // workspace is not opened and the rows of drawing tools stay out of the
    // way (the CSS on data-crop-first); Save crop hands the rectangle to the
    // host, whose conversion follows, and Cancel or Escape closes the editor
    // with nothing converted. Only a host that can crop gets it.
    cropFirst = startInCropView === true && typeof rest.onCrop === 'function';
    if (cropFirst) root.dataset.cropFirst = 'true';
    else delete root.dataset.cropFirst;

    if (cropFirst) {
      // A drawing already up (the file control's Crop pressed while the
      // editor shows the drawing) is dropped as it is: the crop replaces it.
      if (reopening) workspace.dismiss();
      applyPurpose();
      syncCrop();
      setCount('warnings', null);
      setCount('regions', null);
      // The crop view says its own sentence for a picture, and `say` puts
      // it on the status line: one action, one sentence, one region.
      openCropView({
        box: pictureBox,
        href: pictureHref,
        returnTo: null,
        sentences: {
          opened: S.cropFirstViewOpen,
          canceled: S.cropFirstCanceled,
        },
      });
    } else {
      // The workspace resolves Apply and Keep itself; the surface only has
      // to give the area back afterwards, and it does that in `finish`.
      workspace.open(svgString, analysis, {
        ...rest,
        hosted: true,
        // The workspace's width help names the map, and a map draft (never
        // traced) gets no too-small-to-trace marks.
        purpose,
        draft: isDraft,
        // A shape chosen on the relief picture: its row found, and a plain
        // press hands the keyboard to the row, one Tab from its controls.
        onPictureChoose: (row, plain) => {
          revealRow(row);
          if (plain) row.focus({ preventScroll: true });
        },
        // The list's selection is what Choose several chooses.
        onSelectionChange: (rows, { say: aloud, row }) => {
          if (settingChoice) {
            syncChosen();
            return true;
          }
          if (purpose === 'map' && !(choosing && !choosingByKey)) {
            return mapSelectionChanged(rows, aloud, row);
          }
          if (!choosing) return false;
          syncChosen();
          if (aloud) sayChosen(row);
          return true;
        },
        // Delete turns a shape off: a class here, a role on the charm.
        onDeleteKey: purpose === 'map' ? deleteKeyOnRows : null,
        onHistoryChange: () => updateHistoryButtons(),
        // The arrow keys' walk says where it is, as the canvas's does. The
        // status line only: a polite region reads its own changes. A finger
        // on a braille dot display can press the same shape again.
        onPictureWalk: (row, extra) => {
          const name = `${row?.getAttribute('aria-label') || ''}.`;
          const words = extra ? `${name} ${extra}` : name;
          if (!dotDisplay?.isConnected()) status.textContent = words;
          else if (!bringKeyboard(row)) sayAnew(words);
          else if (extra) sayAnew(extra);
          else {
            // The keyboard's new place says the name.
            stopRepeat();
            status.textContent = '';
          }
        },
        onPictureState: (reason, changed, said) =>
          dots?.onPictureState(reason, changed, said) ?? null,
        onPictureMove: (kind) => dots?.onPictureMove(kind) ?? null,
        onApply: (...args) => finish('onApply', ...args),
        onKeepOriginal: (...args) => finish('onKeepOriginal', ...args),
      });

      applyPurpose();
      syncCrop();
      setCount('warnings', analysis?.warnings?.length || null);

      if (purpose === 'map') {
        mapElements = analysis?.elements || [];
        mapRings = [];
        mapCuts = [];
        mapPieces = [];
        mapClasses.clear();
        closeNewClass(false);
        ownClasses = Array.isArray(savedOwn)
          ? savedOwn.map((c) => ({ ...c }))
          : [];
        chooseNewClassBtn.hidden = isDraft;
        markMoves.clear();
        route = [];
        routePrev.clear();
        seedClasses(savedClasses);
        fillClassOptions(chooseClass);
        ensureClassSelects();
        buildMapGroups();
        syncPlaceHere();
        setCount('regions', mapElements.length);
        feedMapCanvas(svgString).catch((err) => {
          console.error(
            '[Drawing editor] the map canvas could not be drawn:',
            err
          );
        });
        say(openedSentence || S.opened);
      } else if (purpose === 'stencil') {
        setCount('regions', null);
        setCount('colours', null);
        setCount('plates', null);
        status.textContent = S.findingRegions;
        buildStencil(svgString, openedSentence || S.opened);
      } else {
        setCount('regions', analysis?.elements?.length ?? null);
        // A reopen the workspace painted from its stored
        // result says so, with the counts, and never "The model preview is
        // behind it" as if the drawing were new.
        const asLeft =
          typeof workspace.wasOpenedAsLeft === 'function'
            ? workspace.wasOpenedAsLeft()
            : null;
        say(
          openedSentence ||
            (asLeft
              ? S.openedAsLeft(asLeft.on, asLeft.cutOut, asLeft.off)
              : S.opened)
        );
      }
    }
    syncDots();

    // The crop view's first row is where a Crop first opening lands.
    const cropTop = cropPanel.element.querySelector(
      'input[type="range"][data-inset="top"]'
    );
    if (reopening) {
      // From the empty editor focus was on its button, which is gone now.
      if (fromEmpty) (cropFirst && cropTop ? cropTop : title).focus();
      return;
    }
    if (typeof onOpen === 'function') onOpen(surfaceEl);
    previousFocus = document.activeElement;
    if (fullscreen) {
      // The screen is the editor now, so Tab stays inside it and Escape is
      // the way out. Over the preview there is no trap: the customizer is
      // one Tab away on purpose.
      startFullscreenTrap(cropFirst && cropTop ? cropTop : title);
    }
    // After the host's own open hook: at phone width the customizer drawer
    // stands aside for the editor and moves focus to its toggle as
    // it goes, so the editor's first focus is set last.
    (cropFirst && cropTop ? cropTop : title).focus();
  }

  /**
   * Show the drawing, or the charm the drawing makes.
   *
   * Nothing is torn down and nothing is rebuilt: the editor keeps every role,
   * deletion and layer it had, because all that changes is which of two things
   * is on screen. The charm is not drawn here either - it is the 3D preview
   * this surface is sitting on top of, and showing it is a matter of getting
   * out of its way.
   */
  function setView(next) {
    const wanted = next === 'charm' ? 'charm' : 'drawing';
    if (wanted === view) return;
    // The crop view is the innermost thing open; a view change ends it.
    if (cropPanel.isOpen()) cropPanel.cancel();
    view = wanted;
    root.dataset.view = view;
    if (viewRadios[view] && !viewRadios[view].checked) {
      viewRadios[view].checked = true;
    }
    // The drawer is about the DRAWING's shapes, and in the charm view there is
    // no drawing on screen for it to be about. It also costs more of the charm
    // than anything else does: at 1280 px the editor's chrome covers
    // the canvas's top 215 px and the drawer its right 310 px, and the charm
    // itself is 515 px wide - so the toolbar clips 30 px off its top while the
    // drawer hides 206 px of its side. It closes here and comes back exactly
    // as it was, because closing it was this control's doing and not the
    // person's.
    if (view === 'charm') {
      panelOpenBeforeCharm =
        panelToggleBtn.getAttribute('aria-expanded') === 'true';
      setPanel(false);
    } else if (panelOpenBeforeCharm !== null) {
      setPanel(panelOpenBeforeCharm);
      panelOpenBeforeCharm = null;
    }
    // Same division as open and close: the surface says what it wants shown,
    // and whoever owns the preview decides what that means for the canvas.
    // The stage is the box the charm has to fit inside: everything else in
    // this editor is laid over the canvas, not beside it.
    if (typeof onViewChange === 'function') onViewChange(view, stage);
    syncRenderCharm();
    syncCrop();
    syncPictureControls();
    // One action, one announcement: one control pressed, one sentence
    // saying what is now on screen.
    say(view === 'charm' ? S.viewShowingCharm : S.viewShowingDrawing);
  }

  /** The tools and the movement act on the drawing; the charm has its camera. */
  function syncPictureControls() {
    const drawing = view === 'drawing';
    zoomGroup.hidden = !drawing;
    // Fit sits outside its group on a short screen, and follows it.
    fitBtn.hidden = !drawing;
    stencilTools.hidden = !drawing;
  }

  /** Render preview belongs to the charm view of a host that can draw one. */
  function syncRenderCharm() {
    const offered = typeof callbacks.onDraftRender === 'function';
    renderCharmBtn.hidden = !(view === 'charm' && offered);
  }

  /**
   * Ask the host for a draft of the charm with the drawing as it is now:
   * the current combined result (waiting for the combine if one is in
   * flight, and saying so) and the Layer column (null unless built).
   */
  async function renderCharm() {
    if (draftRendering || typeof callbacks.onDraftRender !== 'function') return;
    draftRendering = true;
    renderCharmBtn.disabled = true;
    try {
      if (workspace.isCombining()) {
        say(S.renderCharmWaiting);
        await workspace.whenCombined();
      }
      if (!isOpen) return;
      const result = workspace.getResult();
      if (!result) {
        say(S.renderCharmNothing);
        return;
      }
      const layerResult = workspace.getLayerAssignments();
      const layers = layerResult?.limit ? layerResult.layers : null;
      callbacks.onDraftRender(result, layers);
      setCharmNote(true);
      say(S.renderCharmStarted);
    } finally {
      draftRendering = false;
      renderCharmBtn.disabled = false;
    }
  }
  renderCharmBtn.addEventListener('click', () => {
    renderCharm();
  });

  /** Put the view back to the drawing, without announcing it. */
  function resetView() {
    const wasCharm = view === 'charm';
    view = 'drawing';
    root.dataset.view = 'drawing';
    if (viewRadios.drawing) viewRadios.drawing.checked = true;
    if (viewRadios.charm) viewRadios.charm.checked = false;
    panelOpenBeforeCharm = null;
    setCharmNote(false);
    syncRenderCharm();
    syncCrop();
    syncPictureControls();
    // Closing or re-opening on the charm view would otherwise leave the
    // preview showing underneath the next drawing.
    if (wasCharm && typeof onViewChange === 'function') {
      onViewChange('drawing', stage);
    }
  }

  /** Show what this purpose needs and nothing it does not. */
  function applyPurpose() {
    const stencil = purpose === 'stencil';
    const map = purpose === 'map';
    // The picture is the editor. The stencil purpose starts with the drawer
    // closed - the canvas and the paint tools carry the task; the relief
    // purpose starts with it open - the shape list is the hands, and the
    // map purpose's menus live in that same list.
    //
    // Except on a narrow screen. There the panel is not a strip beside the
    // drawing, it is a drawer laid over it: 396 px of a 412 px screen. Open,
    // the first thing a person sees after choosing a picture is a list of
    // shapes on top of the picture they chose. Shut, the picture is the first
    // thing seen as well as the first thing read, and the list is one press
    // away on a button already in the header. Nothing changes above the band,
    // where the panel covers nothing.
    // On a short screen the picture is the first thing seen as well, and the
    // list is the same press away.
    setPanel(!stencil && !panelIsDrawer() && !shortScreen);
    sections.colours.details.hidden = !stencil;
    sections.plates.details.hidden = !stencil;
    if (sections.dots) sections.dots.details.hidden = stencil || map;
    regionsBlock.hidden = !stencil;
    shapesBlock.hidden = stencil;
    classHeading.hidden = !map;
    // The map purpose takes two of the stencil's hands, Select and Hand (to
    // drag the picture); the marquee, the paint and the remove tools and the
    // paint menu are the stencil's alone.
    paintGroup.hidden = !stencil;
    for (const [id, el] of toolButtons) {
      el.hidden = map
        ? id !== 'select' && id !== 'hand' && id !== 'route'
        : stencil
          ? id === 'route'
          : !NAVIGATION_TOOLS.includes(id);
    }
    if (!stencil && !map) setTool('select');
    chooseBlock.hidden = !map;
    setChoosing(false);
    syncPictureControls();
    // The relief picture takes its own keys as the canvas does, so it is an
    // application for the same reason (canvas.js).
    for (const pane of [refs.sourcePane, refs.resultPane]) {
      if (!stencil && !map) {
        pane.setAttribute('role', 'application');
        pane.setAttribute('aria-describedby', reliefHelp.id);
      } else {
        pane.setAttribute('role', 'group');
        pane.removeAttribute('aria-describedby');
      }
    }
    clearRouteBtn.hidden = !map;
    if (!map) {
      placeHereBtn.hidden = true;
      placeConeBtn.hidden = true;
    }
    viewGroup.hidden = !stencil;
    historyGroup.hidden = !(stencil || map);
    listHistory.group.hidden = stencil || map;
    updateHistoryButtons();
    // The region canvas is the picture of the two purposes that work on
    // shapes one by one: the stencil paints them, the map classes them.
    canvas.root.hidden = !(stencil || map);
    canvasLabel.textContent = map ? S.mapCanvasLabel : S.canvasLabel;
    const canvasHelp = document.getElementById(`${canvasLabelId}-help`);
    if (canvasHelp) {
      canvasHelp.textContent = map ? S.mapCanvasHelp : S.canvasHelp;
    }
    legend.hidden = !stencil;
    mapLegend.hidden = !map;
    applyBtn.hidden = !(stencil || map);
    applyBtn.textContent = map ? S.applyClasses : S.applyColours;
    // The word follows the purpose too. A region is a thing the stencil lane
    // cuts and paints; what somebody is looking at on a charm is a shape, which
    // is already the word the rows and counts use.
    panelToggleBtn.textContent = stencil ? S.panelToggle : S.panelToggleShapes;
    skipToTable.textContent = stencil ? S.skipToRegions : S.skipToShapes;
    const regionsName = sections.regions?.details?.querySelector(
      '.drawing-editor-section-name'
    );
    if (regionsName) {
      regionsName.textContent = stencil ? S.sectionRegions : S.sectionShapes;
    }
    // Roles, offsets, the design width and the before/after panes are the
    // relief purpose's vocabulary: a stencil region has a color, not a
    // role, a map shape has a class, and the plate's size is a parameter
    // beside the editor.
    refs.rolesToggleBtn.hidden = stencil || map;
    refs.compareBtn.hidden = stencil;
    refs.designWidthGroup.hidden =
      stencil || map || refs.designWidthGroup.hidden;
    refs.legendRow.hidden = stencil || map || refs.legendRow.hidden;
    // The relief purpose's before-and-after panes, its bulk tools and its
    // charm-width sentence act on roles and a flatten the map never makes.
    refs.previews.hidden = stencil || map;
    refs.bulkBar.hidden = map;
    refs.designWidthHelp.hidden = stencil || map || refs.designWidthHelp.hidden;
    // The stencil and map purposes apply their plan with their own button;
    // the workspace's Apply, Save and Reset act on the flatten, which
    // neither uses.
    refs.applyBtn.hidden = stencil || map || refs.applyBtn.hidden;
    refs.applyHint.hidden = stencil || map || refs.applyHint.hidden;
    refs.saveBtn.hidden = stencil || map || refs.saveBtn.hidden;
    refs.saveDxfBtn.hidden = stencil || map || refs.saveDxfBtn.hidden;
    refs.resetBtn.hidden = stencil || map;
    if (!map) {
      mapClasses.clear();
      mapElements = [];
      mapRings = [];
      mapCuts = [];
      mapPieces = [];
      removeClassSelects();
      mapGroups.hidden = true;
    }
    if (!stencil) {
      regionsBlock.replaceChildren();
      swatchList.replaceChildren();
      platesList.replaceChildren();
      islandsList.replaceChildren();
      rows.clear();
      regions = [];
      silhouette = null;
      plan = null;
      selected = new Set();
      stack.clear();
    }
  }

  // ── The stencil purpose ─────────────────────────────────────────────────

  async function buildStencil(svgString, openedSentence) {
    const token = ++openToken;
    try {
      engine = await loadEngine();
    } catch (err) {
      console.error('[Drawing editor] color engine failed to load:', err);
      if (token === openToken && isOpen) say(S.engineFailed);
      return;
    }
    // Closed, or reopened on another drawing, while the chunk was coming.
    if (token !== openToken || !isOpen) return;

    // The SAME reading the plate builder does, so the region keys the plan
    // is written in are the keys the plates are cut by.
    const found = engine.buildRegions(
      classifyElements(parseSvgElements(svgString))
    );
    regions = found.regions;
    silhouette = found.silhouette;
    // A saved plan comes back over the regions just found; otherwise the
    // automatic first pass. Either way the regions are the same shapes.
    const restored = initialPlan
      ? engine.applySavedPlan(initialPlan, regions)
      : null;
    if (restored) {
      plan = {
        palette: restored.palette.map((c) => ({ ...c })),
        order: [...restored.order],
        assignment: { ...restored.assignment },
        rule: restored.rule,
        lineMode: found.lineMode,
      };
    } else {
      const palette = engine.paletteFromFills(regions);
      const assignment = engine.autoAssign(regions, palette);
      plan = {
        palette,
        order: engine.defaultOrder(regions, assignment, palette),
        assignment,
        rule: 'stacked',
        lineMode: found.lineMode,
      };
    }
    selected = new Set();
    stack.clear();
    showingOriginal = false;
    showOriginalBtn.setAttribute('aria-pressed', 'false');
    canvas.setView('plan');
    plateIndex = -1;
    const extent = boundsOf(
      [...(silhouette || []), ...regions.flatMap((r) => r.rings)].flat()
    );
    canvas.setDrawing(
      svgString,
      regions.map((r) => ({
        key: r.key,
        d: engine.ringsToPathData(r.rings),
        bbox: r.bbox,
        interior: r.interior,
      })),
      extent
    );
    setTool('select');
    buildRegionsTable();
    refresh();
    say(
      regions.length === 0
        ? `${openedSentence} ${S.noRegions}`
        : `${openedSentence} ${S.regionsFound(regions.length, plan.palette.length)}`
    );
  }

  /** The plates as the plan stands, with the loose pieces each would leave. */
  function currentCuts() {
    if (!engine || !plan) return [];
    return engine.platesFor(plan, regions, silhouette).map((cut) => ({
      ...cut,
      islands: engine.islandsOf(cut.rings, regions),
    }));
  }

  const regionOf = (key) => regions.find((r) => r.key === key);
  const isRemoved = (key) => plan?.assignment[key] === engine?.REMOVED;
  const baseId = () =>
    plan.palette.find((c) => c.id === engine.BASE_COLOUR_ID)?.id ||
    plan.palette[0]?.id;

  function colourName(id) {
    if (id === engine.UNPAINTED) return S.unpainted;
    return plan.palette.find((c) => c.id === id)?.name || id;
  }

  /** The plate a region's color is painted with, 1-based, or 0 for none. */
  function plateOf(regionKey) {
    const id = plan.assignment[regionKey];
    const at = plan.order.indexOf(id);
    return at < 0 ? 0 : at + 1;
  }

  function plateText(regionKey) {
    if (isRemoved(regionKey)) return S.removedCell;
    const n = plateOf(regionKey);
    return n === 0 ? S.notCut : String(n);
  }

  /** Everything derived from the plan, painted once. */
  function refresh() {
    if (!plan) return;
    const cuts = currentCuts();
    updateRows();
    renderSwatches();
    renderPlates(cuts);
    renderIslands(cuts);
    fillPaintSelect();
    ruleField.input.checked = plan.rule !== 'own';
    paintCanvas();
    renderStepper(cuts);
    setCount('regions', regions.length);
    setCount('colours', plan.palette.length);
    setCount('plates', plan.order.length);
    const warningCount =
      (refs.warnings.querySelectorAll('li').length || 0) +
      cuts.reduce((n, c) => n + c.islands.length, 0);
    setCount('warnings', warningCount || null);
  }

  function paintCanvas() {
    const fills = {};
    const removed = new Set();
    for (const r of regions) {
      const id = plan.assignment[r.key];
      if (id === engine.REMOVED) {
        removed.add(r.key);
        continue;
      }
      if (id === engine.UNPAINTED) continue;
      const colour = plan.palette.find((c) => c.id === id);
      fills[r.key] =
        id === engine.BASE_COLOUR_ID
          ? 'var(--drawing-editor-base-tint)'
          : colour?.hex || '';
    }
    canvas.setState({ fills, selected, removed });
  }

  // ── The view: the toggle and the plate stepper ──────────────────────────

  showOriginalBtn.addEventListener('click', () => {
    showingOriginal = !showingOriginal;
    showOriginalBtn.setAttribute('aria-pressed', String(showingOriginal));
    canvas.setView(showingOriginal ? 'original' : 'plan');
    say(showingOriginal ? S.showingOriginal : S.showingPlan);
  });

  /** The stepper's text and buttons, and the plate drawn on the canvas. */
  function renderStepper(cuts) {
    if (plateIndex >= cuts.length) plateIndex = -1;
    const n = cuts.length;
    const prevOff = n === 0 || plateIndex < 0;
    const nextOff = n === 0 || plateIndex >= n - 1;
    // At either end the button pressed turns off: focus goes to the other.
    if (!prevOff) prevPlateBtn.disabled = false;
    if (!nextOff) nextPlateBtn.disabled = false;
    if (prevOff)
      disableKeepingFocus(prevPlateBtn, nextOff ? null : nextPlateBtn);
    if (nextOff)
      disableKeepingFocus(nextPlateBtn, prevOff ? null : prevPlateBtn);
    if (plateIndex < 0) {
      stepperText.textContent = S.allPlates;
      canvas.showPlate(null);
      return;
    }
    const cut = cuts[plateIndex];
    stepperText.textContent = S.plateOfN(
      plateIndex + 1,
      n,
      colourName(cut.colourId)
    );
    canvas.showPlate(cut.rings.length ? engine.ringsToPathData(cut.rings) : '');
  }

  function stepPlate(to) {
    const cuts = currentCuts();
    if (cuts.length === 0) return;
    plateIndex = to < 0 || to >= cuts.length ? -1 : to;
    renderStepper(cuts);
    if (plateIndex < 0) {
      say(S.showingAllPlates);
      return;
    }
    const names = cuts.map((c) => colourName(c.colourId));
    const sentence = engine.paintSequence(names)[plateIndex] || '';
    say(`${stepperText.textContent}. ${sentence}`);
  }

  prevPlateBtn.addEventListener('click', () => stepPlate(plateIndex - 1));
  nextPlateBtn.addEventListener('click', () => stepPlate(plateIndex + 1));
  stepperText.addEventListener('click', () => stepPlate(-1));
  stepper.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      stepPlate(plateIndex + (event.key === 'ArrowLeft' ? -1 : 1));
    }
  });

  // ── The regions table ───────────────────────────────────────────────────

  function buildRegionsTable() {
    regionsBlock.replaceChildren();
    rows.clear();
    if (regions.length === 0) return;
    const total = regions.reduce((s, r) => s + (r.area || 0), 0) || 1;
    const table = document.createElement('table');
    table.className = 'drawing-editor-regions-table';
    const caption = document.createElement('caption');
    caption.textContent = S.regionsCaption;
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    for (const label of [
      S.colRegion,
      S.colColour,
      S.colPlate,
      S.colShare,
      S.colActions,
    ]) {
      const th = document.createElement('th');
      th.scope = 'col';
      th.textContent = label;
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    const tbody = document.createElement('tbody');
    regions.forEach((r, i) => {
      const tr = document.createElement('tr');
      tr.dataset.region = r.key;

      // The row's name IS the checkbox's label, so ticking a region and
      // hearing which one it is are the same control.
      const name = document.createElement('th');
      name.scope = 'row';
      const label = document.createElement('label');
      label.className = 'drawing-editor-region-label';
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.className = 'drawing-editor-region-check';
      check.id = `drawingEditorRegion-${uid}-${i}`;
      check.dataset.region = r.key;
      check.addEventListener('change', () => {
        const next = new Set(selected);
        if (check.checked) next.add(r.key);
        else next.delete(r.key);
        setSelection(next);
      });
      label.append(check, document.createTextNode(r.name));
      name.appendChild(label);

      const colourCell = document.createElement('td');
      colourCell.className = 'drawing-editor-colour-cell';
      const select = buildColourSelect(r);
      colourCell.appendChild(select);

      const plateCell = document.createElement('td');
      plateCell.dataset.plate = '';

      const share = document.createElement('td');
      const pct = (100 * (r.area || 0)) / total;
      share.textContent = pct < 1 ? S.shareUnderOne : `${Math.round(pct)}%`;

      const actions = document.createElement('td');
      const removeBtn = button(
        S.colActions,
        'btn btn-ghost drawing-editor-region-remove',
        'remove-region'
      );
      removeBtn.dataset.region = r.key;
      removeBtn.addEventListener('click', () => {
        if (isRemoved(r.key)) restore([r.key]);
        else remove([r.key]);
      });
      actions.appendChild(removeBtn);

      tr.append(name, colourCell, plateCell, share, actions);
      tbody.appendChild(tr);
      rows.set(r.key, { tr, check, select, plateCell, removeBtn });
    });
    table.append(caption, thead, tbody);
    const undoRow = document.createElement('div');
    undoRow.className = 'drawing-editor-table-actions';
    undoRow.appendChild(tableUndoBtn);
    regionsBlock.append(table, undoRow);
  }

  /** Patch every row to the plan without rebuilding it: focus stays put. */
  function updateRows() {
    for (const r of regions) {
      const row = rows.get(r.key);
      if (!row) continue;
      const removed = isRemoved(r.key);
      fillColourOptions(row.select, r);
      row.select.disabled = removed;
      row.select.value = removed
        ? row.select.value
        : plan.assignment[r.key] || baseId() || '';
      row.plateCell.textContent = plateText(r.key);
      row.check.checked = selected.has(r.key);
      row.tr.classList.toggle('is-removed', removed);
      row.tr.classList.toggle('is-selected', selected.has(r.key));
      row.removeBtn.textContent = removed ? S.putBack : S.colActions;
      row.removeBtn.setAttribute(
        'aria-label',
        removed ? S.restoreRegion(r.name) : S.removeRegion(r.name)
      );
    }
  }

  const rowSelect = (key) => rows.get(key)?.select || null;

  function buildColourSelect(region) {
    const select = document.createElement('select');
    select.className = 'drawing-editor-colour-select';
    select.setAttribute('aria-label', S.colourFor(region.name));
    select.dataset.region = region.key;
    select.addEventListener('change', () => {
      assign([region.key], select.value);
    });
    return select;
  }

  /**
   * The palette as options, in place, so a select that has focus keeps it.
   *
   * Unpainted only where it can be true. In a line drawing plate 1 is
   * the whole outline and the base coat goes through it, so every face
   * inside the outline is painted at least that; offering "unpainted" there
   * would be offering something the plates cannot do. Filled art has no
   * outline plate, so there a region can really be left as the wall.
   */
  function fillColourOptions(select, region = null) {
    const wanted = plan.palette.map((c) => [c.id, c.name]);
    if (plan.lineMode === 'shapes')
      wanted.push([engine.UNPAINTED, S.unpainted]);
    const same =
      select.options.length === wanted.length &&
      wanted.every(
        ([id, name], i) =>
          select.options[i].value === id &&
          select.options[i].textContent === name
      );
    if (same) return;
    const value = select.value;
    select.replaceChildren();
    for (const [id, name] of wanted) {
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = name;
      select.appendChild(opt);
    }
    if (region) select.value = plan.assignment[region.key] || value;
    else select.value = value;
  }

  function fillPaintSelect() {
    fillColourOptions(paintSelect);
    if (!paintSelect.value || paintSelect.selectedIndex < 0) {
      paintSelect.value =
        plan.palette[Math.min(1, plan.palette.length - 1)]?.id || '';
    }
  }

  // ── Selection: one set, two views ───────────────────────────────────────

  function setSelection(next) {
    selected = next;
    for (const [key, row] of rows) row.check.checked = selected.has(key);
    for (const [key, row] of rows)
      row.tr.classList.toggle('is-selected', selected.has(key));
    paintCanvas();
  }

  function toggleSelected(key) {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSelection(next);
  }

  function announceSelection() {
    say(selected.size === 0 ? S.selectionCleared : S.selected(selected.size));
  }

  function describeHighlight(key) {
    const r = regionOf(key);
    if (!r) return;
    // The status line only: a screen reader reads a polite region on its
    // own, and the app-wide announcer would say it twice.
    status.textContent = isRemoved(key)
      ? S.highlightingRemoved(r.name)
      : S.highlighting(r.name, colourName(plan.assignment[key]), plateOf(key));
  }

  // ── Commands ────────────────────────────────────────────────────────────

  /** Run a change through the stack and say what it did. */
  function command(label, apply, revert, sentence) {
    stack.run({
      label,
      do: () => {
        apply();
        refresh();
      },
      undo: () => {
        revert();
        refresh();
      },
    });
    say(sentence);
  }

  /** A region, or a selection, gets a color. */
  function assign(keys, colourId) {
    if (!plan || !colourId) return;
    const targets = keys.filter((k) => regionOf(k) && !isRemoved(k));
    if (targets.length === 0) return;
    const before = Object.fromEntries(
      targets.map((k) => [k, plan.assignment[k]])
    );
    const name = colourName(colourId);
    const apply = () => {
      for (const k of targets) plan.assignment[k] = colourId;
    };
    const revert = () => {
      for (const k of targets) plan.assignment[k] = before[k];
    };
    if (targets.length === 1) {
      const r = regionOf(targets[0]);
      const sentence =
        colourId === engine.UNPAINTED ? S.regionSetUnpainted(r.name) : null;
      apply();
      const plate = plateOf(targets[0]);
      revert();
      command(
        S.labelSetColour(r.name, name),
        apply,
        revert,
        sentence || S.regionSet(r.name, name, plate)
      );
    } else {
      apply();
      const plate = plateOf(targets[0]);
      revert();
      command(
        S.labelSetColours(targets.length, name),
        apply,
        revert,
        colourId === engine.UNPAINTED
          ? S.regionsSetUnpainted(targets.length)
          : S.regionsSet(targets.length, name, plate)
      );
    }
  }

  function remove(keys) {
    const targets = keys.filter((k) => regionOf(k) && !isRemoved(k));
    if (targets.length === 0) return;
    const before = Object.fromEntries(
      targets.map((k) => [k, plan.assignment[k]])
    );
    const apply = () => {
      for (const k of targets) plan.assignment[k] = engine.REMOVED;
      const next = new Set(selected);
      for (const k of targets) next.delete(k);
      selected = next;
    };
    const revert = () => {
      for (const k of targets) plan.assignment[k] = before[k];
    };
    command(
      targets.length === 1
        ? S.labelRemove(regionOf(targets[0]).name)
        : S.labelRemoveMany(targets.length),
      apply,
      revert,
      targets.length === 1
        ? S.regionRemoved(regionOf(targets[0]).name)
        : S.regionsRemoved(targets.length)
    );
  }

  function restore(keys) {
    const targets = keys.filter((k) => regionOf(k) && isRemoved(k));
    if (targets.length === 0) return;
    const base = baseId();
    const apply = () => {
      for (const k of targets) plan.assignment[k] = base;
    };
    const revert = () => {
      for (const k of targets) plan.assignment[k] = engine.REMOVED;
    };
    command(
      S.labelRestore(regionOf(targets[0]).name),
      apply,
      revert,
      S.regionRestored(regionOf(targets[0]).name)
    );
  }

  /** The relief purpose's choices, and so its steps, are the workspace's. */
  const steps = () => (purpose === 'relief' ? workspace : stack);

  function undo() {
    const cmd = steps().undo();
    answer(cmd ? cmd.undoSentence || S.undone(cmd.label) : S.nothingToUndo);
  }

  function redo() {
    const cmd = steps().redo();
    answer(cmd ? S.redone(cmd.label) : S.nothingToRedo);
  }

  /** Says what Undo or Redo did. A braille dot display has it on its line, too. */
  function answer(sentence) {
    say(sentence);
    dots?.onSaid(sentence);
  }

  /**
   * Ctrl+Z and Ctrl+Y belong to the editor while it has the keyboard. In a
   * text box they are the browser's own, and stop there: the app's undo is
   * for the design behind the editor, and would take the drawing out from
   * under it.
   * @returns {boolean} Whether the press was one of them
   */
  function handleHistoryKey(event) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return false;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return false;
    event.stopPropagation();
    if (isTextField(event.target)) return true;
    event.preventDefault();
    if (key === 'y' || event.shiftKey) redo();
    else undo();
    return true;
  }

  function updateHistoryButtons() {
    const canUndo = steps().canUndo();
    const canRedo = steps().canRedo();
    // Enable before disabling: the step that turns one off turns its partner
    // on, and a focused button that disables itself hands focus to it, not to
    // the page body. The table's Undo has no Redo beside it: the toolbar's.
    if (canUndo) tableUndoBtn.disabled = false;
    for (const { undoBtn, redoBtn } of [toolbarHistory, listHistory]) {
      if (canUndo) undoBtn.disabled = false;
      if (canRedo) redoBtn.disabled = false;
      if (!canUndo) disableKeepingFocus(undoBtn, canRedo ? redoBtn : null);
      if (!canRedo) disableKeepingFocus(redoBtn, canUndo ? undoBtn : null);
    }
    if (!canUndo) {
      disableKeepingFocus(
        tableUndoBtn,
        canRedo ? toolbarHistory.redoBtn : null
      );
    }
  }

  function setTool(id) {
    const picture = pictureView();
    picture.setTool(id);
    for (const [tool, el] of toolButtons) {
      el.setAttribute('aria-pressed', String(tool === picture.getTool()));
    }
  }

  // ── The map purpose ─────────────────────────────────────────────────────

  /** Each live row's original index, in row order. */
  function originalIndices() {
    const deleted = new Set(workspace.getDeletedIndices());
    const out = [];
    for (let i = 0; i < mapElements.length; i++) {
      if (!deleted.has(i)) out.push(i);
    }
    return out;
  }

  const className = (key) =>
    isDraft && key === 'ignore'
      ? S.offOption
      : classRow(key)
        ? menuClassName(key, ownClasses)
        : key;
  // A draft's switches gather its features: the floor's are buildings and
  // parks, so they keep the table's name, Area.
  const groupName = (key) =>
    isDraft && key === 'ignore' ? S.offOption : classRow(key)?.name || key;
  /**
   * A class as a sentence names it: Shape as drawn with its level, since
   * three classes share the name.
   */
  const saidName = (key) =>
    isAsDrawn(key)
      ? S.classAtLevel(className(key), LEVEL_WORDS[classRow(key).level])
      : className(key);
  const choiceName = (c) => saidName(c.key);

  /** A level's word, as the legend under the picture names it. */
  const LEVEL_WORDS = {
    1: S.mapLegendFloor,
    2: S.mapLegendSymbol,
    3: S.mapLegendTop,
  };
  const levelOf = (key) => classRow(key)?.level ?? null;

  /**
   * The classes as a person chooses among them, in the Class menu and the
   * switches: Off first, where most shapes start, then level by level from
   * the floor up, so the height a class gives is where it stands, and A to
   * Z by the name shown within a level, in the page's language. The
   * table's own order is the key's.
   */
  function classesForChoosing() {
    const collator = new Intl.Collator(
      document.documentElement.lang || undefined
    );
    const named = [...MAP_CLASSES, ...ownClasses]
      .filter((c) => c.key !== 'ignore')
      .sort(
        (a, b) =>
          a.level - b.level ||
          // The plain raise first in each level: the shape as it is.
          Number(isAsDrawn(b.key)) - Number(isAsDrawn(a.key)) ||
          collator.compare(className(a.key), className(b.key))
      );
    return [...MAP_CLASSES.filter((c) => c.key === 'ignore'), ...named];
  }

  /**
   * A level's heading in the Class menu: its top from the plate's
   * underside, as the host measured the model's levels, or that the model
   * does not print it. Without the host's heights, the word alone.
   */
  function levelHeading(level) {
    const word = LEVEL_WORDS[level];
    const tops = callbacks.levelTops;
    if (!Array.isArray(tops)) return word;
    return level <= tops.length
      ? S.mapLevelHeading(word, tops[level - 1])
      : S.mapLevelNotPrinted(word, tops.length);
  }

  /** A saved set of classes, by original index, laid back over the shapes. */
  function seedClasses(saved) {
    if (!saved || typeof saved !== 'object') return;
    for (const [index, key] of Object.entries(saved)) {
      const i = Number(index);
      if (!Number.isInteger(i) || key === 'ignore') continue;
      if (classRow(key)) mapClasses.set(i, key);
    }
  }

  function rowNameOf(item, live) {
    return (
      item?.querySelector('.svg-prep-object-name')?.textContent ||
      `Shape ${live + 1}`
    );
  }

  /**
   * The menu's options under one heading a level. A closed menu read by
   * a screen reader speaks the option and not its group, so each option
   * says its level too.
   */
  function fillClassOptions(select) {
    const items = [];
    let group = null;
    for (const c of classesForChoosing()) {
      const opt = document.createElement('option');
      opt.value = c.key;
      if (c.level === undefined) {
        opt.textContent = className(c.key);
        items.push(opt);
        continue;
      }
      opt.textContent = S.classAtLevel(className(c.key), LEVEL_WORDS[c.level]);
      if (group?.dataset.level !== String(c.level)) {
        group = document.createElement('optgroup');
        group.dataset.level = String(c.level);
        group.label = levelHeading(c.level);
        items.push(group);
      }
      group.appendChild(opt);
    }
    select.replaceChildren(...items);
  }

  /**
   * The sentence for a change of class that keeps the height the shapes
   * had, naming classes of the new kind that stand higher; null for a
   * change that moves them, or turns them on or off.
   */
  function sameHeightSentence(befores, next, n = 1) {
    const level = levelOf(next);
    if (level === null || befores.length === 0) return null;
    if (!befores.every((b) => b && levelOf(b) === level)) return null;
    const kind = classRow(next).kind;
    const above = classesAbove(level, kind, ownClasses).map(choiceName);
    const word = LEVEL_WORDS[level];
    return n === 1
      ? S.sameHeight(className(next), word, above)
      : S.sameHeightMany(n, className(next), word, above);
  }

  /** The Class menu on every row that lacks one, the role switches hidden. */
  function ensureClassSelects() {
    // A redrawn list took the form away with its row.
    if (!newClassForm.isConnected) closeNewClass(false);
    if (!newClassNote.isConnected) showNewClassNote(null, null);
    const originals = originalIndices();
    refs.objects.querySelectorAll('.svg-prep-object').forEach((item) => {
      const live = parseInt(item.dataset.index, 10);
      const orig = originals[live];
      if (!Number.isInteger(orig)) return;
      const roleGroup = item.querySelector('.svg-prep-role-group');
      if (roleGroup) roleGroup.hidden = true;
      let select = item.querySelector('.drawing-editor-class-select');
      if (!select) {
        select = document.createElement('select');
        select.className = 'drawing-editor-class-select';
        fillClassOptions(select);
        select.addEventListener('change', () => {
          const at = parseInt(select.dataset.original, 10);
          if (!Number.isInteger(at)) return;
          // A chosen row's menu sets the whole group, which stays chosen.
          const originals = originalIndices();
          const group = workspace
            .getSelectedIndices()
            .map((live) => originals[live]);
          if (group.length > 1 && group.includes(at)) {
            setClasses(group, select.value, { focus: select });
          } else {
            setClass(at, select.value);
          }
        });
        // Where the role switches stand: before them, at the row's trailing
        // edge, ahead of the row's More.
        const before = roleGroup || item.querySelector('.svg-prep-more-btn');
        if (before) item.insertBefore(select, before);
        else item.appendChild(select);
      }
      select.dataset.original = String(orig);
      select.setAttribute('aria-label', S.classFor(rowNameOf(item, live)));
      select.value = mapClasses.get(orig) || 'ignore';
      if (!isDraft) ensureRowNewClass(item, select, live);
      // The Offset grows a charm's shapes; a map's shapes keep their size.
      const offset = item.querySelector('.svg-prep-offset-input');
      if (offset) offset.hidden = true;
    });
    ensureChooseChecks();
    paintMapCanvas();
    syncMapSwitches();
    filterMapRows();
  }

  /** New class in a row's More, before Remove from list. */
  function ensureRowNewClass(item, select, live) {
    const panel = item.querySelector('.svg-prep-more-panel');
    if (!panel) return;
    let make = panel.querySelector('.drawing-editor-row-new-class');
    if (!make) {
      make = button(
        S.newClass,
        'btn btn-secondary drawing-editor-row-new-class',
        'new-class'
      );
      make.setAttribute('aria-expanded', 'false');
      make.setAttribute('aria-controls', newClassForm.id);
      make.addEventListener('click', () => {
        const at = parseInt(select.dataset.original, 10);
        openNewClass(make, { key: mapClasses.get(at) || 'ignore', orig: at });
      });
      panel.insertBefore(make, panel.querySelector('.svg-prep-object-delete'));
    }
    make.setAttribute('aria-label', S.newClassFor(rowNameOf(item, live)));
  }

  function removeClassSelects() {
    closeNewClass(false);
    showNewClassNote(null, null);
    refs.objects
      .querySelectorAll('.svg-prep-offset-input')
      .forEach((offset) => {
        offset.hidden = false;
      });
    refs.objects
      .querySelectorAll(
        '.drawing-editor-class-select, .drawing-editor-choose-check, .drawing-editor-row-new-class'
      )
      .forEach((el) => el.remove());
    refs.objects.querySelectorAll('.svg-prep-role-group').forEach((group) => {
      group.hidden = false;
    });
  }

  /** Every menu to the class its shape has now; focus stays where it is. */
  function syncClassSelects() {
    // A class changed: why New class did nothing may no longer hold.
    if (!newClassNote.hidden) showNewClassNote(null, null);
    refs.objects
      .querySelectorAll('.drawing-editor-class-select')
      .forEach((select) => {
        const at = parseInt(select.dataset.original, 10);
        select.value = mapClasses.get(at) || 'ignore';
      });
    syncMapSwitches();
  }

  /** A draft feature's own class, the one its switch is named by. */
  const featureClass = (orig) => callbacks.features?.[orig]?.class || null;

  /**
   * One switch per class the draft has, in the Class menu's order; You
   * are here has its own row and no switch. A drawing has no features and
   * no switches.
   */
  function buildMapGroups() {
    const features = Array.isArray(callbacks.features)
      ? callbacks.features
      : null;
    groupSwitches
      .querySelectorAll('button')
      .forEach((button) => button.remove());
    showSelect.value = 'all';
    mapGroups.hidden = !(purpose === 'map' && features);
    if (mapGroups.hidden) return;
    const present = new Set(originalIndices().map(featureClass));
    for (const c of classesForChoosing()) {
      if (!present.has(c.key) || c.key === 'you-are-here') continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn btn-secondary drawing-editor-map-switch';
      button.dataset.mapClass = c.key;
      button.addEventListener('click', () => pressGroup(c.key));
      groupSwitches.appendChild(button);
    }
    syncMapSwitches();
    filterMapRows();
  }

  /**
   * Each switch's count and state: pressed when every shape is on. Two
   * states only: NVDA reads a mixed toggle as "not pressed, half checked".
   */
  function syncMapSwitches() {
    if (mapGroups.hidden) return;
    const originals = originalIndices();
    groupSwitches.querySelectorAll('button').forEach((button) => {
      const key = button.dataset.mapClass;
      const shapes = originals.filter((o) => featureClass(o) === key);
      const on = shapes.filter((o) => mapClasses.has(o)).length;
      button.textContent = S.mapGroupSwitch(groupName(key), shapes.length);
      button.setAttribute(
        'aria-pressed',
        String(shapes.length > 0 && on === shapes.length)
      );
      button.hidden = shapes.length === 0;
    });
  }

  /**
   * The list shows every row, or the rows that are on. A row turned off by
   * its own menu stays until the next switch or filter, so focus is never
   * taken from under the person.
   */
  function filterMapRows() {
    const onlyOn = !mapGroups.hidden && showSelect.value === 'on';
    const originals = originalIndices();
    const shown = new Set();
    refs.objects.querySelectorAll('.svg-prep-object').forEach((item) => {
      const live = parseInt(item.dataset.index, 10);
      item.hidden = onlyOn && !mapClasses.has(originals[live]);
      if (!item.hidden) shown.add(live);
    });
    // Set class reaches no shape the list does not show.
    if (!choosing) return;
    const chosen = workspace.getSelectedIndices();
    const kept = chosen.filter((live) => shown.has(live));
    if (kept.length < chosen.length) workspace.setSelectedIndices(kept);
  }

  /** These shapes' classes written together, as one command does it. */
  function writeClasses(origs, pick) {
    for (const o of origs) {
      const next = pick(o);
      if (next && next !== 'ignore') mapClasses.set(o, next);
      else mapClasses.delete(o);
    }
    syncClassSelects();
    paintMapCanvas();
  }

  /**
   * A switch pressed: every shape of its class on, or, when all are on
   * already, every one off; one command Undo takes back as one step.
   */
  function pressGroup(key) {
    const shapes = originalIndices().filter((o) => featureClass(o) === key);
    const turnOn = !shapes.every((o) => mapClasses.has(o));
    const changing = shapes.filter((o) => mapClasses.has(o) !== turnOn);
    if (changing.length === 0) return;
    const before = new Map(changing.map((o) => [o, mapClasses.get(o)]));
    const name = groupName(key);
    const write = (pick) => {
      writeClasses(changing, pick);
      filterMapRows();
    };
    stack.run({
      label: S.labelSetGroup(name, turnOn),
      do: () => write(() => (turnOn ? key : null)),
      undo: () => write((o) => before.get(o) || null),
      undoSentence: S.groupReverted(name, changing.length),
    });
    say(S.groupSet(name, changing.length, turnOn));
  }

  showSelect.addEventListener('change', () => filterMapRows());

  // ── Choose several ──────────────────────────────────────────────────────

  /**
   * The choose bar stays in view above a scrolling list only where two
   * controls and their focus rings fit under it: a phone's sheet can be
   * hardly taller than the bar.
   */
  const STICKY_ROOM = 2 * 50;
  function syncChooseBar() {
    const bar = chooseBar.hidden ? 0 : chooseBar.offsetHeight;
    const sticks = bar > 0 && panel.clientHeight >= bar + STICKY_ROOM;
    if (sticks) root.dataset.chooseSticks = 'true';
    else delete root.dataset.chooseSticks;
    panel.style.scrollPaddingTop = sticks ? `${bar}px` : '';
  }
  if (typeof ResizeObserver === 'function') {
    const chooseRoom = new ResizeObserver(() => syncChooseBar());
    chooseRoom.observe(panel);
    chooseRoom.observe(chooseBar);
  }

  /** A live row's element, by its place in the list. */
  const rowAt = (live) =>
    live >= 0
      ? refs.objects.querySelector(`.svg-prep-object[data-index="${live}"]`)
      : null;

  /**
   * Choose several on or off; either way the choice starts empty, or with
   * the rows given, when Ctrl or Shift began it.
   */
  function setChoosing(on, { byKey = false, keep = [] } = {}) {
    choosing = on === true;
    choosingByKey = choosing && byKey;
    chooseBtn.setAttribute('aria-pressed', String(choosing));
    chooseWhole.hidden = !choosing;
    chooseBar.hidden = !choosing;
    if (!choosing && newClassFor?.orig === null) closeNewClass(false);
    if (choosing) root.dataset.choosing = 'true';
    else delete root.dataset.choosing;
    // Begun by Ctrl, a plain press on a row is that row alone.
    workspace.setRowsToggle(choosing && !choosingByKey);
    if (purpose !== 'map') return;
    toolButtons.get('marquee').hidden = !choosing;
    if (choosing && canvas.isCarrying()) canvas.putBack();
    if (!choosing && canvas.getTool() === 'marquee') setTool('select');
    const help = document.getElementById(`${canvasLabelId}-help`);
    if (help) {
      help.textContent = choosing ? S.reliefPictureHelp : S.mapCanvasHelp;
    }
    settingChoice = true;
    try {
      workspace.setSelectedIndices(choosing ? keep : []);
    } finally {
      settingChoice = false;
    }
    ensureChooseChecks();
    syncChosen();
  }

  /** The list's choice set by the editor itself, not by a press. */
  function setChoiceQuietly(lives) {
    settingChoice = true;
    try {
      workspace.setSelectedIndices(lives);
    } finally {
      settingChoice = false;
    }
  }

  /**
   * The selection, outside the button's Choose several: two or more shapes
   * are a group, chosen and counted as Choose several chooses; one or none
   * is the list as ever. Returns whether the sentence was said here.
   */
  function mapSelectionChanged(rows, aloud, row) {
    // A plain press (no row toggled) on one shape, or the last one let go,
    // ends a group; Ctrl letting go of all but one keeps it.
    const ends = rows.length === 0 || (rows.length === 1 && row === null);
    if (choosingByKey && !ends) {
      syncChosen();
      if (aloud) sayChosen(row);
      return true;
    }
    if (!choosing && rows.length > 1) {
      setChoosing(true, { byKey: true, keep: rows });
      if (aloud) sayChosen(row);
      return true;
    }
    if (choosingByKey) {
      setChoosing(false);
      setChoiceQuietly(rows);
    }
    paintMapCanvas();
    return false;
  }

  /**
   * A plain press on empty ground, on the picture or in the list: nothing
   * chosen, as in any program. The button's Choose several keeps its
   * shapes, since a finger misses.
   */
  function clearMapChoice() {
    if (choosing && !choosingByKey) return;
    const had = workspace.getSelectedIndices().length;
    if (had === 0) return;
    const group = choosingByKey;
    if (group) setChoosing(false);
    else setChoiceQuietly([]);
    paintMapCanvas();
    say(group ? S.chooseEnded : S.noneChosen);
  }

  /** A checkbox leading every row while several are being chosen. */
  function ensureChooseChecks() {
    refs.objects.querySelectorAll('.svg-prep-object').forEach((item) => {
      const live = parseInt(item.dataset.index, 10);
      let check = item.querySelector('.drawing-editor-choose-check');
      if (!choosing) {
        check?.remove();
        return;
      }
      if (!check) {
        check = document.createElement('label');
        check.className = 'drawing-editor-choose-check';
        const box = document.createElement('input');
        box.type = 'checkbox';
        // The checkbox says its own new state; the count is the group's name.
        box.addEventListener('change', () =>
          workspace.chooseRow(parseInt(item.dataset.index, 10), {
            toggle: true,
            announce: false,
          })
        );
        check.appendChild(box);
        item.prepend(check);
      }
      check.firstChild.setAttribute(
        'aria-label',
        S.chooseShape(rowNameOf(item, live))
      );
    });
  }

  /** The checkboxes, the count and the picture, from the list's selection. */
  function syncChosen() {
    if (!choosing) {
      paintMapCanvas();
      return;
    }
    const chosen = new Set(workspace.getSelectedIndices());
    refs.objects.querySelectorAll('.svg-prep-object').forEach((item) => {
      const box = item.querySelector('.drawing-editor-choose-check input');
      if (box) box.checked = chosen.has(parseInt(item.dataset.index, 10));
    });
    chooseCount.textContent = S.shapesChosen(
      chosen.size,
      originalIndices().length
    );
    paintMapCanvas();
  }

  /** The count, with the shape's name when it was one shape's press. */
  function sayChosen(live = null) {
    const chosen = workspace.getSelectedIndices();
    const total = originalIndices().length;
    if (live === null) {
      say(S.shapesChosen(chosen.length, total));
      return;
    }
    const sentence = chosen.includes(live) ? S.shapeChosen : S.shapeNotChosen;
    say(sentence(rowNameOf(rowAt(live), live), chosen.length, total));
  }

  /** A shape pressed on the picture, with the mouse, a finger or Enter. */
  function pressMapShape(key, { ctrl = false } = {}) {
    if (canvas.getTool() === 'route') {
      routePick(key);
      return;
    }
    const live = originalIndices().indexOf(Number(key));
    const item = rowAt(live);
    if (!item) return;
    // A row the Show filter hid is what was asked for: show it.
    if (item.hidden) {
      showSelect.value = 'all';
      filterMapRows();
    }
    // The button's Choose several, or Ctrl: the shape joins or leaves.
    if (ctrl || (choosing && !choosingByKey)) {
      if (!panel.hidden) centerInScroller(item, panel);
      workspace.chooseRow(live, { toggle: true });
      return;
    }
    // A plain press: this shape alone, its row in hand.
    workspace.chooseRow(live, { announce: false });
    canvas.setHighlight(key);
    revealRow(item);
    item.focus({ preventScroll: true });
  }

  /** The shapes inside the marquee, of those the list shows, chosen as well. */
  function chooseInside(keys) {
    if (!choosing) return;
    const originals = originalIndices();
    const inside = keys
      .map((key) => originals.indexOf(Number(key)))
      .filter((live) => rowAt(live)?.hidden === false);
    workspace.setSelectedIndices([
      ...workspace.getSelectedIndices(),
      ...inside,
    ]);
    sayChosen();
  }

  /** One class for these shapes: one step for Undo, and one sentence. */
  /**
   * @param {number[]} origs
   * @param {string} cls
   * @param {{lead?: string, focus?: HTMLElement|null}} [options] - A
   *   sentence said before this one, in the same message, and the control
   *   focus moves to before it is said, so the two are heard whole
   */
  function setClasses(origs, cls, { lead = '', focus = null } = {}) {
    const one = origs.length === 1 ? nameOfOriginal(origs[0]) : null;
    const name = saidName(cls);
    const changing = origs.filter(
      (o) => (mapClasses.get(o) || 'ignore') !== cls
    );
    const before = new Map(changing.map((o) => [o, mapClasses.get(o)]));
    if (changing.length > 0) {
      stack.run({
        label: one
          ? S.labelSetClass(one, name)
          : S.labelSetClasses(origs.length, name),
        do: () => writeClasses(changing, () => cls),
        undo: () => writeClasses(changing, (o) => before.get(o)),
        undoSentence: one
          ? S.classReverted(one, saidName(before.get(origs[0]) || 'ignore'))
          : S.shapesReverted(changing.length),
      });
    }
    const same = sameHeightSentence(
      changing.map((o) => before.get(o) || null),
      cls,
      origs.length
    );
    const done = one
      ? `${S.labelSetClass(one, name)}.`
      : S.shapesSet(origs.length, name);
    const said = !same ? done : one ? `${done} ${same}` : same;
    focus?.focus();
    say(lead ? `${lead} ${said}` : said);
  }

  /** Delete or Backspace in the list: the shapes it reaches, turned off. */
  function deleteKeyOnRows(rows) {
    const originals = originalIndices();
    setClasses(
      rows.map((live) => originals[live]),
      'ignore'
    );
    if (choosing) workspace.setSelectedIndices([]);
  }

  chooseBtn.addEventListener('click', () => {
    setChoosing(!choosing);
    if (choosing) say(S.chooseHelp);
    else status.textContent = '';
  });
  chooseAllBtn.addEventListener('click', () => {
    workspace.setSelectedIndices(
      [...refs.objects.querySelectorAll('.svg-prep-object')]
        .filter((item) => !item.hidden)
        .map((item) => parseInt(item.dataset.index, 10))
    );
    sayChosen();
  });
  chooseNoneBtn.addEventListener('click', () => {
    workspace.setSelectedIndices([]);
    sayChosen();
  });
  // ── New class ───────────────────────────────────────────────────────────

  /** While the form is open: its opener, the class it makes from, and the
   * shape it is for (null for the chosen shapes). */
  let newClassFor = null;

  /** The class a new class copies: a made class's own, or itself. */
  function baseOf(key) {
    const row = classRow(key);
    const base = row?.base || row?.key;
    return canMakeFrom(classRow(base)) ? base : null;
  }

  /** Why New class did nothing, under the button pressed; null hides it. */
  function showNewClassNote(opener, text) {
    newClassNote.textContent = text || '';
    newClassNote.hidden = !text;
    if (text) opener.after(newClassNote);
    else newClassForm.after(newClassNote);
  }

  const classSelectOf = (orig) =>
    refs.objects.querySelector(
      `.drawing-editor-class-select[data-original="${orig}"]`
    );

  function openNewClass(opener, { key, orig = null }) {
    const base = baseOf(key);
    if (!base) {
      const why =
        orig === null ? S.newClassNeedsLineChosen : S.newClassNeedsLine;
      showNewClassNote(opener, why);
      say(why);
      return;
    }
    showNewClassNote(opener, null);
    if (newClassFor) closeNewClass(false);
    const from = classRow(base);
    newClassFor = { opener, base, orig };
    newClassLegend.textContent = S.newClassFrom(className(base));
    newClassName.value = '';
    showNewClassError('');
    newClassLevels.querySelectorAll('label').forEach((l) => l.remove());
    // The other two levels: the class's own would be its form twice.
    const levels = [1, 2, 3].filter((n) => n !== from.level);
    const first = levels.find((n) => n > from.level) ?? levels.at(-1);
    for (const n of levels) {
      const label = document.createElement('label');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = `${newClassNameId}-level`;
      radio.value = String(n);
      radio.checked = n === first;
      label.append(radio, document.createTextNode(levelHeading(n)));
      newClassLevels.append(label);
    }
    if (orig === null) chooseBar.after(newClassForm);
    else opener.after(newClassForm);
    newClassForm.hidden = false;
    opener.setAttribute('aria-expanded', 'true');
    newClassName.focus();
  }

  /**
   * Close the form; true when it was open. It goes back under the bar, as
   * a row it stood in is redrawn with the list.
   */
  function closeNewClass(returnFocus) {
    if (!newClassFor) return false;
    const { opener } = newClassFor;
    newClassFor = null;
    newClassForm.hidden = true;
    chooseBar.after(newClassForm);
    opener.setAttribute('aria-expanded', 'false');
    if (returnFocus && opener.isConnected) opener.focus();
    return true;
  }

  function showNewClassError(code, name = '') {
    const text = {
      'name-empty': S.newClassNameEmpty,
      'name-long': S.newClassNameLong(OWN_NAME_MAX),
      'name-taken': S.newClassNameTaken(name.trim()),
    }[code];
    newClassError.hidden = !text;
    newClassError.textContent = text || '';
    if (text) {
      newClassName.setAttribute('aria-invalid', 'true');
      newClassName.setAttribute(
        'aria-describedby',
        `${newClassHint.id} ${newClassError.id}`
      );
    } else {
      newClassName.removeAttribute('aria-invalid');
      newClassName.setAttribute('aria-describedby', newClassHint.id);
    }
    if (!text) return;
    // Focus coming to the field reads the error with it; a field that
    // already has focus says it.
    if (document.activeElement === newClassName) say(text);
    else newClassName.focus();
  }

  /** Every Class menu again, with the made classes, each at its value. */
  function refillClassMenus() {
    refs.objects
      .querySelectorAll('.drawing-editor-class-select')
      .forEach((select) => {
        fillClassOptions(select);
        const at = parseInt(select.dataset.original, 10);
        select.value = mapClasses.get(at) || 'ignore';
      });
    const was = chooseClass.value;
    fillClassOptions(chooseClass);
    chooseClass.value = was;
  }

  function makeNewClass() {
    if (!newClassFor) return;
    const level = Number(newClassLevels.querySelector('input:checked')?.value);
    const made = { base: newClassFor.base, level, name: newClassName.value };
    const code = checkOwnClass(ownClasses, made);
    if (code) {
      showNewClassError(code, made.name);
      return;
    }
    const own = makeOwnClass(ownClasses, made);
    ownClasses = [...ownClasses, own];
    refillClassMenus();
    const { orig } = newClassFor;
    closeNewClass(false);
    const lead = S.classMade(
      own.name,
      className(own.base),
      LEVEL_WORDS[own.level]
    );
    if (orig !== null) {
      setClasses([orig], own.key, { lead, focus: classSelectOf(orig) });
      return;
    }
    chooseClass.value = own.key;
    const chosen = workspace.getSelectedIndices();
    if (chosen.length === 0) {
      chooseClass.focus();
      say(`${lead} ${S.classMadeChooseShapes}`);
      return;
    }
    const originals = originalIndices();
    setClasses(
      chosen.map((live) => originals[live]),
      own.key,
      { lead, focus: chooseClass }
    );
    workspace.setSelectedIndices([]);
  }

  newClassForm.addEventListener('submit', (event) => {
    event.preventDefault();
    makeNewClass();
  });
  cancelClassBtn.addEventListener('click', () => closeNewClass(true));
  // A name being typed is no longer the one that was wrong.
  newClassName.addEventListener('input', () => {
    if (!newClassError.hidden) showNewClassError('');
  });
  chooseNewClassBtn.setAttribute('aria-expanded', 'false');
  chooseNewClassBtn.setAttribute('aria-controls', newClassForm.id);
  chooseNewClassBtn.addEventListener('click', () =>
    openNewClass(chooseNewClassBtn, { key: chooseClass.value })
  );

  // A plain press on the editor's empty ground lets the chosen shapes go;
  // the picture says the same through onEmptyClick.
  root.addEventListener('click', (event) => {
    if (purpose !== 'map') return;
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (
      event.target.closest(
        '.svg-prep-object, .drawing-editor-canvas-svg, button, select, input, textarea, label, summary, a, fieldset, form, dialog'
      )
    ) {
      return;
    }
    clearMapChoice();
  });

  setClassBtn.addEventListener('click', () => {
    const chosen = workspace.getSelectedIndices();
    if (chosen.length === 0) {
      say(S.chooseFirst);
      return;
    }
    const originals = originalIndices();
    setClasses(
      chosen.map((live) => originals[live]),
      chooseClass.value
    );
    // The next set starts clean, so it never carries this one along.
    workspace.setSelectedIndices([]);
  });

  function nameOfOriginal(orig) {
    const live = originalIndices().indexOf(orig);
    const item = rowAt(live);
    return item ? rowNameOf(item, live) : `Shape ${orig + 1}`;
  }

  // ── The map purpose's picture ───────────────────────────────────────────

  /** The drawing's viewBox as a bounds box, for a drawing whose shapes give none. */
  function viewBoxExtent(svgString) {
    const m = /viewBox\s*=\s*"([^"]+)"/.exec(svgString || '');
    if (!m) return null;
    const [x, y, w, h] = m[1]
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (![x, y, w, h].every(Number.isFinite) || !(w > 0) || !(h > 0)) {
      return null;
    }
    return { minX: x, minY: y, maxX: x + w, maxY: y + h };
  }

  const asPoint = (p) => (Array.isArray(p) ? { x: p[0], y: p[1] } : p);

  /**
   * Every shape of the drawing as a region on the canvas, keyed by its
   * ORIGINAL index (the key its class travels under), over the drawing
   * itself dimmed underneath. The rings come from the same path data Apply
   * hands back, so the picture and the plan cannot disagree.
   */
  async function feedMapCanvas(svgString) {
    const token = ++openToken;
    const geometry = await import('../ring-geometry.js');
    if (token !== openToken || !isOpen || purpose !== 'map') return;
    const list = [];
    const all = [];
    const rings = [];
    mapElements.forEach((el, i) => {
      const d = el?.pathData || '';
      if (!d) return;
      let points = [];
      try {
        const own = geometry.ringsFromPathData(d).map((r) => r.map(asPoint));
        points = own.flat();
        for (const ring of own) if (ring.length >= 3) rings.push({ i, ring });
      } catch {
        points = [];
      }
      all.push(...points);
      const bbox = boundsOf(points);
      // The arrow keys walk by a point inside each shape; the box's middle
      // serves (a ring's true interior is not needed to tell left from right).
      const interior = bbox
        ? { x: (bbox.minX + bbox.maxX) / 2, y: (bbox.minY + bbox.maxY) / 2 }
        : null;
      list.push({ key: String(i), d, bbox, interior });
    });
    // A draft's shapes are the map's own, with no holes to find.
    mapPieces = isDraft ? [] : piecesOf(mapElements);
    const nesting = isDraft
      ? []
      : geometry.nestingBySet(
          rings.map((r) => r.ring),
          rings.map((r) => mapPieces[r.i])
        );
    mapRings = nesting.map(({ parent }, n) => ({ i: rings[n].i, parent }));
    mapCuts = isDraft ? [] : cutsOf(mapElements, mapRings);
    canvas.setView('plan');
    setTool('select');
    canvas.setDrawing(
      svgString,
      list,
      boundsOf(all) || viewBoxExtent(svgString)
    );
    paintMapCanvas();
  }

  const classDef = (i) => classRow(mapClasses.get(i));

  /**
   * The holes the map will have, with the classes as they stand: the shapes
   * that are only an opening in another, and what each opening cuts.
   */
  function mapOpenings(removed) {
    const entries = mapRings.map(({ i }) => ({
      i,
      shape: i,
      cut: mapCuts[i],
      cls: mapClasses.get(i) || 'ignore',
      kind: classDef(i)?.kind || 'ignore',
      parent: null,
      depth: 0,
    }));
    const gone = (n) => removed.has(String(entries[n].i));
    const live = entries.filter((e, n) => {
      if (gone(n)) return false;
      let p = mapRings[n].parent;
      while (p >= 0 && gone(p)) p = mapRings[p].parent;
      e.parent = entries[p] || null;
      return true;
    });
    for (const e of live) {
      for (let p = e.parent; p; p = p.parent) e.depth += 1;
    }
    const cut = new Map();
    const outermost = new Map();
    for (const e of markHoles(live)) {
      const seen = outermost.get(e.i);
      if (!seen || e.depth < seen.depth) outermost.set(e.i, e);
      const inside = e.holes.map((hole) => hole.i).filter((i) => i !== e.i);
      if (inside.length) {
        cut.set(e.i, new Set([...(cut.get(e.i) || []), ...inside]));
      }
    }
    const openings = new Set();
    for (const [i, e] of outermost) if (e.hole) openings.add(i);
    const cuts = {};
    for (const [i, holes] of cut) {
      cuts[i] = [...holes].map((h) => mapElements[h].pathData).join(' ');
    }
    return { openings, cuts };
  }

  /**
   * Each shape in its class's level color, the charm customizer's layer
   * colors (floor, symbol, top), a line class drawn as a line; a shape with
   * no class, or Off, hatched; a hole in a shape left open, as on the map; a
   * deleted row hatched as before.
   */
  function paintMapCanvas() {
    if (purpose !== 'map') return;
    const fills = {};
    const looks = {};
    const removed = new Set(workspace.getDeletedIndices().map(String));
    const { openings, cuts } = mapOpenings(removed);
    mapElements.forEach((_, i) => {
      const key = String(i);
      if (removed.has(key)) return;
      const def = classDef(i);
      if (openings.has(i)) {
        looks[key] = 'opening';
      } else if (def?.level) {
        const shape = def.kind === 'line' ? 'line' : 'area';
        looks[key] = `level-${def.level}-${shape}`;
        fills[key] = `var(--drawing-editor-level-${def.level})`;
      } else {
        looks[key] =
          callbacks.features?.[i]?.kind === 'line' ? 'off-line' : 'off-area';
      }
    });
    const originals = originalIndices();
    const chosen = workspace
      .getSelectedIndices()
      .map((live) => String(originals[live]));
    canvas.setState({ fills, selected: new Set(chosen), removed, looks, cuts });
  }

  /** A live row's canvas key: the shape's original index. */
  function mapKeyOfRow(item) {
    const live = parseInt(item?.dataset.index, 10);
    const orig = originalIndices()[live];
    return Number.isInteger(orig) ? String(orig) : null;
  }

  /** A shape picked on the canvas: its row into view, its Class menu focused. */
  function focusMapRow(key) {
    const item = rowAt(originalIndices().indexOf(Number(key)));
    if (!item) return;
    // A row the Show filter hid is what was asked for: show it.
    if (item.hidden) {
      showSelect.value = 'all';
      filterMapRows();
    }
    revealRow(item);
    canvas.setHighlight(key);
    item
      .querySelector('.drawing-editor-class-select')
      ?.focus({ preventScroll: true });
  }

  /** The status line as the highlight moves: the shape and its class. */
  function describeMapHighlight(key) {
    const orig = Number(key);
    const name = nameOfOriginal(orig);
    const cls = mapClasses.get(orig);
    const sentence = cls
      ? S.mapHighlighting(name, saidName(cls))
      : S.mapHighlightingUnclassed(name);
    const chosen = workspace
      .getSelectedIndices()
      .includes(originalIndices().indexOf(orig));
    status.textContent = chosen ? S.mapHighlightingChosen(sentence) : sentence;
  }

  /**
   * A shape's class, as a command Undo can take back and name. The menu
   * says its own new value as the control a person just operated; Undo says
   * what came back.
   */
  /** The last same-height sentence, taken away once a change moves the shape. */
  let heightNote = null;

  function setClass(orig, next) {
    const before = mapClasses.get(orig) || 'ignore';
    if (before === next) return;
    const name = nameOfOriginal(orig);
    const write = (key) => {
      if (key === 'ignore') mapClasses.delete(orig);
      else mapClasses.set(orig, key);
      syncClassSelects();
      paintMapCanvas();
    };
    stack.run({
      label: S.labelSetClass(name, saidName(next)),
      do: () => write(next),
      undo: () => write(before),
      undoSentence: S.classReverted(name, saidName(before)),
    });
    // The menu speaks its own new value; this only when that value leaves
    // the shape where it was, which a person raising it would not see.
    const same = sameHeightSentence(
      [before === 'ignore' ? null : before],
      next
    );
    if (same) {
      say(same);
      heightNote = same;
    } else if (heightNote && status.textContent === heightNote) {
      // Shown, it would still say the shape kept its height.
      status.textContent = '';
    }
  }

  // ── The marks: the destination and You are here ────────────────────────

  /** The two marks a person may move, by the host's feature at that index. */
  const MARK_CLASSES = new Set(['destination', 'you-are-here']);
  const round1 = (v) => Math.round(v * 10) / 10;
  /** Each moved mark's offset from where the draft put it, by original index. */
  const markMoves = new Map();

  function markOf(orig) {
    const f = callbacks.features?.[orig];
    return f &&
      f.kind === 'point' &&
      MARK_CLASSES.has(f.class) &&
      Array.isArray(f.at) &&
      f.at.length === 2
      ? f
      : null;
  }

  /** Where a mark stands now, in the drawing's millimeters, plus a move in hand. */
  function markPosition(orig, extraX = 0, extraY = 0) {
    const f = markOf(orig);
    const off = markMoves.get(orig) || [0, 0];
    return [
      round1(f.at[0] + off[0] + extraX),
      round1(f.at[1] + off[1] + extraY),
    ];
  }

  /** The live You are here row's original index, or null for a drawing. */
  function hereOriginal() {
    const orig = originalIndices().find(
      (i) => markOf(i)?.class === 'you-are-here'
    );
    return orig === undefined ? null : orig;
  }

  /** The destination's row when the draft held it off, or null. */
  function waitingConeOriginal() {
    const orig = originalIndices().find(
      (i) => markOf(i)?.class === 'destination' && markOf(i).on === false
    );
    return orig === undefined ? null : orig;
  }

  function syncPlaceHere() {
    placeHereBtn.hidden = !(purpose === 'map' && hereOriginal() !== null);
    placeConeBtn.hidden = !(
      purpose === 'map' && waitingConeOriginal() !== null
    );
  }

  /** A move and a class written together, as one command does and undoes them. */
  function writeMark(orig, offset, cls) {
    if (offset) markMoves.set(orig, offset);
    else markMoves.delete(orig);
    canvas.setRegionOffset(String(orig), offset);
    if (cls === 'ignore') mapClasses.delete(orig);
    else mapClasses.set(orig, cls);
    syncClassSelects();
    paintMapCanvas();
  }

  /**
   * A mark moved by a drag or a carry: one command, undone as one. A mark
   * moved is a mark wanted, so an off You are here comes on where it lands.
   */
  function moveMark(orig, dx, dy) {
    const f = markOf(orig);
    if (!f || (dx === 0 && dy === 0)) return;
    const name = nameOfOriginal(orig);
    const before = markMoves.get(orig) || null;
    const after = [
      round1((before?.[0] || 0) + dx),
      round1((before?.[1] || 0) + dy),
    ];
    const classBefore = mapClasses.get(orig) || 'ignore';
    const classAfter = classBefore === 'ignore' ? f.class : classBefore;
    const [x0, y0] = markPosition(orig);
    stack.run({
      label: S.labelMoveMark(name),
      do: () => {
        writeMark(orig, after, classAfter);
        const [x, y] = markPosition(orig);
        say(S.markMoved(name, x, y));
      },
      undo: () => writeMark(orig, before, classBefore),
      undoSentence: S.markPutBack(name, x0, y0),
    });
  }

  /**
   * A mark to the middle of the view, on, highlighted, to be moved from
   * there: You are here, or a destination the draft held off.
   */
  function placeMark(orig, cls, label, sentence) {
    if (orig === null) return;
    const f = markOf(orig);
    const vb = canvas.getViewBox();
    const target = [round1(vb.x + vb.w / 2), round1(vb.y + vb.h / 2)];
    const before = markMoves.get(orig) || null;
    const after = [round1(target[0] - f.at[0]), round1(target[1] - f.at[1])];
    const classBefore = mapClasses.get(orig) || 'ignore';
    stack.run({
      label,
      do: () => {
        writeMark(orig, after, cls);
        canvas.setHighlight(String(orig), { pulse: true });
        const [x, y] = markPosition(orig);
        say(sentence(x, y));
      },
      undo: () => writeMark(orig, before, classBefore),
    });
  }

  function placeHere() {
    placeMark(hereOriginal(), 'you-are-here', S.labelPlaceHere, S.herePlaced);
  }

  function placeCone() {
    const orig = waitingConeOriginal();
    if (orig === null) return;
    const name = nameOfOriginal(orig);
    placeMark(orig, 'destination', S.labelPlaceCone(name), (x, y) =>
      S.conePlaced(name, x, y)
    );
  }

  /**
   * A shape picked with the route tool: it joins the route when one of its
   * ends lies at the route's end (the host's feature points decide; a plain
   * drawing's shapes have none and only take the class), its row goes to
   * Route through the undoable class change, and the status says how long
   * the route is.
   */
  function routePick(key) {
    const orig = Number(key);
    if (route.some((r) => r.orig === orig)) {
      say(S.routeNoFit);
      return;
    }
    const feature = callbacks.features?.[orig];
    const points = Array.isArray(feature?.points) ? feature.points : null;
    if (feature && !points) {
      // A draft's area or symbol is not a segment to walk.
      say(S.routeNoFit);
      return;
    }
    let fitted = { at: 'end', points: [] };
    if (points) {
      fitted = fitRoute(
        route.map((r) => r.points),
        points
      );
      if (!fitted) {
        say(S.routeNoFit);
        return;
      }
    }
    if (!routePrev.has(orig))
      routePrev.set(orig, mapClasses.get(orig) || 'ignore');
    setClass(orig, 'route');
    if (fitted.at === 'start') route.unshift({ orig, points: fitted.points });
    else route.push({ orig, points: fitted.points });
    const meters = Math.round(
      routeLengthM(
        route.map((r) => r.points),
        Number(callbacks.mmPerM) || 0
      )
    );
    say(S.routeJoined(route.length, meters));
  }

  /** Every route row back to the class it had; each step one Undo can take back. */
  function clearRoute() {
    for (const [orig, before] of routePrev) setClass(orig, before);
    route = [];
    routePrev.clear();
    say(S.routeCleared);
  }

  /** The sentence for a tool picked: the route tool says how it works. */
  function sayTool(id) {
    say(id === 'route' ? S.routeHelp : S.toolChosen(S.tools[id]));
  }

  /**
   * Hand the host every surviving shape with its class and its rings, in
   * the drawing's own units, and say what the plan holds as the editor goes.
   */
  async function applyMap() {
    const geometry = await import('../ring-geometry.js');
    if (!isOpen || purpose !== 'map') return;
    const regions = originalIndices().map((orig) => {
      const el = mapElements[orig];
      const pathData = el?.pathData || '';
      const region = {
        key: `shape-${orig}`,
        index: orig,
        name: nameOfOriginal(orig),
        class: mapClasses.get(orig) || 'ignore',
        ...(mapCuts[orig] ? { cut: mapCuts[orig] } : {}),
        ...(mapPieces[orig] != null ? { piece: mapPieces[orig] } : {}),
        pathData,
        rings: pathData ? geometry.ringsFromPathData(pathData) : [],
      };
      // A mark moved in the editor hands back where it now stands.
      if (markMoves.has(orig)) region.at = markPosition(orig);
      return region;
    });
    const n = regions.filter((r) => r.class !== 'ignore').length;
    const sentence = isDraft
      ? S.draftApplied(n, regions.length - n)
      : S.mapApplied(n, regions.length - n);
    status.textContent = sentence;
    // The made classes a shape still carries go with the map.
    const carried = new Set(regions.map((r) => r.class));
    finish('onApply', {
      regions,
      svg: currentSvg,
      ownClasses: ownClasses.filter((c) => carried.has(c.key)),
    });
    // Said by the host's announcer under a source of its own, after the
    // close: the app redraws the preview as the editor goes and says so in
    // the announcer's default slot, where a sentence with no source is
    // replaced inside the hold; one with a source is said beside it.
    if (typeof announce === 'function') {
      announce(sentence, { source: 'drawing-editor' });
    }
  }

  // ── The colors section ─────────────────────────────────────────────────

  function renderSwatches() {
    const focused = document.activeElement;
    const remember =
      focused && swatchList.contains(focused)
        ? {
            action: focused.dataset.action,
            colour: focused.closest('[data-colour]')?.dataset.colour,
          }
        : null;
    swatchList.replaceChildren();
    const base = engine.BASE_COLOUR_ID;
    for (const c of plan.palette) {
      const li = document.createElement('li');
      li.className = 'drawing-editor-swatch-row';
      li.dataset.colour = c.id;
      const chip = document.createElement('span');
      chip.className = 'drawing-editor-swatch';
      chip.setAttribute('aria-hidden', 'true');
      chip.style.setProperty('--swatch', c.hex);
      const used = regions.filter(
        (r) => plan.assignment[r.key] === c.id
      ).length;
      const text = document.createElement('span');
      text.className = 'drawing-editor-swatch-text';
      text.textContent = `${c.name} (${c.hex}), ${S.usedBy(used)}`;
      const actions = document.createElement('span');
      actions.className = 'drawing-editor-swatch-actions';

      const renameBtn = button(S.rename, 'btn btn-ghost', 'rename-colour');
      renameBtn.setAttribute('aria-label', `${S.rename} ${c.name}`);
      renameBtn.addEventListener('click', () => startRename(li, c));

      const merge = document.createElement('select');
      merge.className = 'drawing-editor-merge-select';
      merge.dataset.action = 'merge-colour';
      merge.setAttribute('aria-label', `${S.mergeInto}: ${c.name}`);
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = S.mergeInto;
      merge.appendChild(placeholder);
      for (const other of plan.palette) {
        if (other.id === c.id) continue;
        const opt = document.createElement('option');
        opt.value = other.id;
        opt.textContent = other.name;
        merge.appendChild(opt);
      }
      merge.addEventListener('change', () => {
        if (merge.value) mergeColour(c.id, merge.value);
      });

      const removeBtn = button(
        S.removeColour,
        'btn btn-ghost',
        'remove-colour'
      );
      removeBtn.setAttribute('aria-label', S.removeColourLabel(c.name));
      removeBtn.addEventListener('click', () => removeColour(c.id));

      // The base coat cannot be merged away or removed: plate 1 is where it
      // is sprayed, and a line drawing's outline plate needs it. The buttons
      // stay live and SAY so, because a dimmed button explains nothing.
      if (c.id === base && plan.lineMode !== 'shapes') {
        merge.dataset.base = 'true';
        removeBtn.dataset.base = 'true';
      }
      actions.append(renameBtn, merge, removeBtn);
      li.append(chip, text, actions);
      swatchList.appendChild(li);
    }
    if (remember) {
      const again = swatchList.querySelector(
        `[data-colour="${escapeAttr(remember.colour || '')}"] [data-action="${remember.action}"]`
      );
      if (again) again.focus();
    }
  }

  function startRename(li, colour) {
    const text = li.querySelector('.drawing-editor-swatch-text');
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'drawing-editor-rename-input';
    input.value = colour.name;
    input.setAttribute('aria-label', S.renameLabel(colour.name));
    let done = false;
    const commit = () => {
      if (done) return;
      done = true;
      const next = input.value.trim();
      if (next && next !== colour.name) renameColour(colour.id, next);
      else renderSwatches();
      swatchList
        .querySelector(
          `[data-colour="${escapeAttr(colour.id)}"] [data-action="rename-colour"]`
        )
        ?.focus();
    };
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        commit();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        done = true;
        renderSwatches();
        swatchList
          .querySelector(
            `[data-colour="${escapeAttr(colour.id)}"] [data-action="rename-colour"]`
          )
          ?.focus();
      }
    });
    input.addEventListener('blur', commit);
    text.replaceWith(input);
    input.focus();
    input.select();
  }

  function renameColour(id, name) {
    const colour = plan.palette.find((c) => c.id === id);
    if (!colour) return;
    const from = colour.name;
    command(
      S.labelRename(from, name),
      () => {
        colour.name = name;
      },
      () => {
        colour.name = from;
      },
      S.colourRenamed(from, name)
    );
  }

  function mergeColour(fromId, intoId) {
    const from = plan.palette.find((c) => c.id === fromId);
    const into = plan.palette.find((c) => c.id === intoId);
    if (!from || !into || from === into) return;
    if (fromId === engine.BASE_COLOUR_ID && plan.lineMode !== 'shapes') {
      say(S.baseStays);
      renderSwatches();
      return;
    }
    const moved = regions
      .filter((r) => plan.assignment[r.key] === fromId)
      .map((r) => r.key);
    const index = plan.palette.indexOf(from);
    const orderIndex = plan.order.indexOf(fromId);
    command(
      S.labelMerge(from.name, into.name),
      () => {
        for (const k of moved) plan.assignment[k] = intoId;
        plan.palette.splice(plan.palette.indexOf(from), 1);
        plan.order = plan.order.filter((c) => c !== fromId);
      },
      () => {
        for (const k of moved) plan.assignment[k] = fromId;
        plan.palette.splice(index, 0, from);
        if (orderIndex >= 0) plan.order.splice(orderIndex, 0, fromId);
      },
      S.colourMerged(from.name, into.name, moved.length)
    );
  }

  function removeColour(id) {
    const colour = plan.palette.find((c) => c.id === id);
    if (!colour) return;
    if (id === engine.BASE_COLOUR_ID && plan.lineMode !== 'shapes') {
      say(S.baseStays);
      return;
    }
    const fallback = plan.palette.find((c) => c.id !== id)?.id;
    if (!fallback) return;
    const moved = regions
      .filter((r) => plan.assignment[r.key] === id)
      .map((r) => r.key);
    const index = plan.palette.indexOf(colour);
    const orderIndex = plan.order.indexOf(id);
    command(
      S.labelRemoveColour(colour.name),
      () => {
        for (const k of moved) plan.assignment[k] = fallback;
        plan.palette.splice(plan.palette.indexOf(colour), 1);
        plan.order = plan.order.filter((c) => c !== id);
      },
      () => {
        for (const k of moved) plan.assignment[k] = id;
        plan.palette.splice(index, 0, colour);
        if (orderIndex >= 0) plan.order.splice(orderIndex, 0, id);
      },
      S.colourRemoved(colour.name, moved.length, colourName(fallback))
    );
  }

  addColourForm.form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!engine || !plan) return;
    const hex = String(addColourForm.hex.value || '').toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(hex)) return;
    const taken = new Set(plan.palette.map((c) => c.name));
    let name = String(addColourForm.name.value || '').trim();
    if (!name) {
      // No name given: the color's own plain-language name, numbered when
      // the palette already has one of those (two swatches must not share).
      const label = engine.colourLabel(hex);
      name = label;
      for (let n = 2; taken.has(name); n++) name = `${label} ${n}`;
    }
    let n = plan.palette.length + 1;
    while (plan.palette.some((c) => c.id === `colour-${n}`)) n++;
    const colour = { id: `colour-${n}`, name, hex };
    addColourForm.name.value = '';
    command(
      S.labelAddColour(name),
      () => {
        plan.palette.push(colour);
        plan.order.push(colour.id);
        paintSelect.value = colour.id;
      },
      () => {
        plan.palette = plan.palette.filter((c) => c !== colour);
        plan.order = plan.order.filter((c) => c !== colour.id);
        for (const r of regions) {
          if (plan.assignment[r.key] === colour.id)
            plan.assignment[r.key] = baseId();
        }
      },
      S.colourAdded(name)
    );
    paintSelect.value = colour.id;
  });

  // ── The plates section ──────────────────────────────────────────────────

  function renderPlates(cuts) {
    const focused = document.activeElement;
    const remember =
      focused && platesList.contains(focused)
        ? {
            action: focused.dataset.action,
            colour: focused.closest('[data-colour]')?.dataset.colour,
          }
        : null;
    platesList.replaceChildren();
    const groundFixed = plan.lineMode !== 'shapes' && silhouette?.length > 0;
    cuts.forEach((cut, k) => {
      const li = document.createElement('li');
      li.dataset.colour = cut.colourId;
      const isGround = k === 0 && groundFixed;
      const mine = regions.filter(
        (r) => plan.assignment[r.key] === cut.colourId
      ).length;
      const text = document.createElement('span');
      text.textContent = isGround
        ? S.plateGround(k + 1, colourName(cut.colourId))
        : S.plateLine(
            k + 1,
            colourName(cut.colourId),
            mine,
            cut.islands.length
          );
      const earlier = button(S.paintEarlier, 'btn btn-ghost', 'paint-earlier');
      earlier.setAttribute(
        'aria-label',
        S.orderFor(colourName(cut.colourId), S.paintEarlier)
      );
      const later = button(S.paintLater, 'btn btn-ghost', 'paint-later');
      later.setAttribute(
        'aria-label',
        S.orderFor(colourName(cut.colourId), S.paintLater)
      );
      // The ground plate stays first: the outline is sprayed before anything.
      earlier.disabled = k === 0 || (groundFixed && k === 1);
      later.disabled = k === cuts.length - 1 || isGround;
      earlier.addEventListener('click', () => moveInOrder(k, k - 1));
      later.addEventListener('click', () => moveInOrder(k, k + 1));
      const actions = document.createElement('span');
      actions.className = 'drawing-editor-plate-actions';
      actions.append(earlier, later);
      li.append(text, actions);
      platesList.appendChild(li);
    });
    if (remember) {
      const row = platesList.querySelector(
        `[data-colour="${escapeAttr(remember.colour || '')}"]`
      );
      const again = row?.querySelector(`[data-action="${remember.action}"]`);
      // At the end of the order the same button is off now (focus() on it
      // does nothing): its partner moves the plate back.
      const target =
        again && !again.disabled
          ? again
          : row?.querySelector('[data-action^="paint-"]:not(:disabled)');
      target?.focus();
    }
  }

  function moveInOrder(from, to) {
    if (to < 0 || to >= plan.order.length || from === to) return;
    const id = plan.order[from];
    command(
      S.labelOrder(colourName(id), to + 1),
      () => {
        plan.order.splice(from, 1);
        plan.order.splice(to, 0, id);
      },
      () => {
        plan.order.splice(to, 1);
        plan.order.splice(from, 0, id);
      },
      S.orderChanged(colourName(id), to + 1)
    );
  }

  ruleField.input.addEventListener('change', () => {
    const stacked = ruleField.input.checked;
    const before = plan.rule;
    command(
      S.labelRule(stacked),
      () => {
        plan.rule = stacked ? 'stacked' : 'own';
      },
      () => {
        plan.rule = before;
      },
      stacked ? S.ruleStacked : S.ruleOwn
    );
  });

  /**
   * How many loose pieces a plate lists in full. A traced picture can leave
   * hundreds of loose pieces on a plate, and listing every one is a wall
   * nobody can walk with a screen reader, so each plate shows its largest few
   * and counts the rest; the section's count stays true.
   */
  const ISLAND_LIST_CAP = 8;

  function renderIslands(cuts) {
    islandsList.replaceChildren();
    cuts.forEach((cut, k) => {
      const shown = cut.islands.slice(0, ISLAND_LIST_CAP);
      const rest = cut.islands.length - shown.length;
      for (const island of shown) {
        const li = document.createElement('li');
        const where = island.regionNames.length
          ? island.regionNames.join(', ')
          : `${Math.round(island.area)} units`;
        li.textContent = engine.ISLAND_SENTENCE.replace(
          '{plate}',
          String(k + 1)
        ).replace('{region}', where);
        const remedies = document.createElement('ul');
        for (const code of island.remedies) {
          const r = document.createElement('li');
          r.textContent = engine.REMEDY_SENTENCES[code].replace(
            '{color}',
            colourName(cut.colourId)
          );
          remedies.appendChild(r);
        }
        li.appendChild(remedies);
        islandsList.appendChild(li);
      }
      if (rest > 0) {
        const more = document.createElement('li');
        more.className = 'drawing-editor-islands-more';
        more.textContent = S.moreIslands(k + 1, rest);
        islandsList.appendChild(more);
      }
    });
  }

  // ── Toolbar and keyboard ────────────────────────────────────────────────

  for (const [id, el] of toolButtons) {
    el.addEventListener('click', () => {
      setTool(id);
      sayTool(id);
    });
  }
  clearRouteBtn.addEventListener('click', () => clearRoute());
  placeHereBtn.addEventListener('click', () => placeHere());
  placeConeBtn.addEventListener('click', () => placeCone());
  paintSelectionBtn.addEventListener('click', () => {
    if (selected.size === 0) {
      say(S.nothingSelected);
      return;
    }
    assign([...selected], paintSelect.value);
  });
  for (const { undoBtn, redoBtn } of [toolbarHistory, listHistory]) {
    undoBtn.addEventListener('click', undo);
    redoBtn.addEventListener('click', redo);
  }
  tableUndoBtn.addEventListener('click', undo);
  fitBtn.addEventListener('click', () => pictureView().fit());
  zoomInBtn.addEventListener('click', () => pictureView().zoomIn());
  zoomOutBtn.addEventListener('click', () => pictureView().zoomOut());
  for (const el of panButtons) {
    el.addEventListener('click', () => pictureView()[el.dataset.pan]());
  }
  panelToggleBtn.addEventListener('click', () => setPanel(panel.hidden));
  // The skip link's promise holds with the drawer closed: it opens the
  // drawer on its way there.
  skipToTable.addEventListener('click', () => {
    if (panel.hidden) setPanel(true);
  });

  /**
   * Up and Down walk the table a row at a time, staying in the same column,
   * and the canvas highlight follows. Home and End go to the ends.
   */
  function handleTableKeys(event) {
    const cell = event.target.closest?.('td, th');
    const tr = event.target.closest?.('tr[data-region]');
    if (!cell || !tr || !regionsBlock.contains(tr)) return false;
    const step = { ArrowUp: -1, ArrowDown: 1, Home: -Infinity, End: Infinity }[
      event.key
    ];
    if (step === undefined) return false;
    // A select opens on Up/Down of its own; leave that to it unless the
    // person is walking with Home/End.
    if (event.target.tagName === 'SELECT' && Math.abs(step) === 1) return false;
    const all = [...regionsBlock.querySelectorAll('tbody tr[data-region]')];
    const at = all.indexOf(tr);
    const to =
      step === -Infinity ? 0 : step === Infinity ? all.length - 1 : at + step;
    if (to < 0 || to >= all.length) return true;
    const column = [...tr.children].indexOf(cell);
    const target = all[to].children[column]?.querySelector(
      'input, select, button'
    );
    if (!target) return true;
    event.preventDefault();
    event.stopPropagation();
    target.focus();
    return true;
  }

  root.addEventListener('focusin', (event) => {
    const tr = event.target.closest?.('tr[data-region]');
    if (tr && regionsBlock.contains(tr) && plan) {
      // A keyboard arrival: the highlight pulses, then settles.
      canvas.setHighlight(tr.dataset.region, { pulse: true });
      describeHighlight(tr.dataset.region);
    }
    if (purpose === 'map') {
      const item = event.target.closest?.('.svg-prep-object');
      const key =
        item && refs.objects.contains(item) ? mapKeyOfRow(item) : null;
      if (key) canvas.setHighlight(key, { pulse: true });
    }
  });

  // A pointer over a shape's row lights the shape on the canvas; off the
  // row, the light goes.
  refs.objects.addEventListener('pointerover', (event) => {
    if (purpose !== 'map') return;
    const item = event.target.closest?.('.svg-prep-object');
    const key = item ? mapKeyOfRow(item) : null;
    if (key) canvas.setHighlight(key);
  });
  refs.objects.addEventListener('pointerout', (event) => {
    if (purpose !== 'map') return;
    const item = event.target.closest?.('.svg-prep-object');
    if (item && !item.contains(event.relatedTarget)) canvas.clearHighlight();
  });

  // Every shortcut the editor takes is stopped here. Otherwise Ctrl+Z inside
  // the editor also reaches the app's own undo, which puts the customizer's
  // parameters back a step and rebuilds the file control under the editor's
  // feet.
  root.addEventListener('keydown', (event) => {
    if (purpose === 'relief') {
      if (handleHistoryKey(event)) return;
      // On the picture: V and H pick the tools. The workspace keeps the rest.
      const onPicture =
        event.target === refs.resultPane || event.target === refs.sourcePane;
      if (!onPicture || event.ctrlKey || event.metaKey || event.altKey) return;
      const tool = { v: 'select', h: 'hand' }[event.key.toLowerCase()];
      if (tool) {
        event.preventDefault();
        event.stopPropagation();
        setTool(tool);
        sayTool(tool);
      }
      return;
    }
    if (purpose === 'map') {
      // On the canvas: plus and minus zoom, 0 fits the whole drawing, V and H
      // pick the Select and the Hand tool.
      if (event.target === canvas.svg && !event.ctrlKey && !event.metaKey) {
        const zoom = { '+': 'in', '=': 'in', '-': 'out', 0: 'fit' }[event.key];
        if (zoom) {
          event.preventDefault();
          event.stopPropagation();
          if (zoom === 'in') canvas.zoomIn();
          else if (zoom === 'out') canvas.zoomOut();
          else canvas.fit();
          return;
        }
        const tool = {
          v: 'select',
          h: 'hand',
          w: 'route',
          m: choosing ? 'marquee' : null,
        }[event.key.toLowerCase()];
        if (tool) {
          event.preventDefault();
          event.stopPropagation();
          setTool(tool);
          sayTool(tool);
          return;
        }
      }
      // Undo and Redo only: the workspace keeps Delete and Ctrl+A on its
      // rows, and the menus keep their own keys.
      handleHistoryKey(event);
      return;
    }
    if (purpose !== 'stencil' || !plan) return;
    if (handleTableKeys(event)) return;
    const target = event.target;
    const inText = isTextField(target);
    const mod = event.ctrlKey || event.metaKey;

    if (mod && !inText && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && !inText && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      event.stopPropagation();
      redo();
      return;
    }
    if (mod && !inText && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      event.stopPropagation();
      setSelection(
        new Set(regions.filter((r) => !isRemoved(r.key)).map((r) => r.key))
      );
      announceSelection();
      return;
    }
    if (mod || event.altKey || inText) return;
    if (target.tagName === 'SELECT') return;

    // Plus and minus zoom on the picture, as on every other. 0 stays the base
    // coat's here: the number keys color the selection.
    if (target === canvas.svg && (event.key === '+' || event.key === '=')) {
      event.preventDefault();
      event.stopPropagation();
      canvas.zoomIn();
      return;
    }
    if (target === canvas.svg && event.key === '-') {
      event.preventDefault();
      event.stopPropagation();
      canvas.zoomOut();
      return;
    }

    if (NUMBER_KEYS.test(event.key)) {
      if (selected.size === 0) {
        say(S.nothingSelected);
        return;
      }
      const id =
        event.key === '0' ? baseId() : plan.palette[Number(event.key) - 1]?.id;
      if (!id) return;
      event.preventDefault();
      event.stopPropagation();
      assign([...selected], id);
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (
        target.type === 'checkbox' ||
        target === canvas.svg ||
        target.closest?.('tr[data-region]')
      ) {
        if (selected.size === 0) {
          say(S.nothingSelected);
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        remove([...selected]);
      }
      return;
    }
    const tool = TOOLS.find((t) => t.key === event.key.toLowerCase());
    if (tool) {
      event.preventDefault();
      event.stopPropagation();
      setTool(tool.id);
      sayTool(tool.id);
    }
  });

  // ── Leaving ─────────────────────────────────────────────────────────────

  applyBtn.addEventListener('click', () => {
    if (purpose === 'map') {
      applyMap().catch((err) => {
        console.error('[Drawing editor] the map plan could not be built:', err);
        say(S.engineFailed);
      });
      return;
    }
    // The plan goes with the drawing as it is: the plates are cut from the
    // original and the plan, never from a flatten.
    finish('onApply', currentSvg);
  });

  closeBtn.addEventListener('click', () => {
    // Closing without Apply or Keep changes nothing: what the model holds is
    // what it keeps, whether that is the original or a design applied earlier.
    leave();
  });

  // Capture phase, so this runs before the workspace's own Escape handler and
  // the one gesture takes one path. A marquee in progress is canceled first,
  // and that Escape goes no further.
  root.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || !isOpen) return;
      // Already spent. The focus trap listens on the document in this same
      // phase, so it reaches the press before this does and calls
      // preventDefault before its own handler runs - and it does not stop the
      // event. Without this, one Escape would shut a row's menu in the trap and
      // then close the whole editor here.
      if (event.defaultPrevented) return;
      // The New class form is the innermost thing open where it is.
      if (closeNewClass(true)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      // The crop view is the innermost thing open.
      if (cropPanel.isOpen()) {
        event.preventDefault();
        event.stopPropagation();
        cropPanel.cancel();
        return;
      }
      // A mark in hand goes back where it was; the editor stays open.
      if (canvas.isCarrying()) {
        event.preventDefault();
        event.stopPropagation();
        canvas.putBack();
        return;
      }
      if (canvas.isDragging()) {
        event.preventDefault();
        event.stopPropagation();
        canvas.cancelDrag();
        return;
      }
      // Same rule as the marquee: the innermost thing in progress is what
      // Escape ends, and that press goes no further.
      if (closeToolbarMore() || workspace.closeOpenMenu?.()) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.target.classList?.contains('drawing-editor-rename-input')) {
        return;
      }
      // A group being chosen ends before the editor does, once nothing
      // inside it is open or in progress.
      if (purpose === 'map' && choosing) {
        event.preventDefault();
        event.stopPropagation();
        const lost = !root.contains(document.activeElement);
        setChoosing(false);
        if (lost || !document.activeElement?.isConnected) chooseBtn.focus();
        say(S.chooseEnded);
        return;
      }
      // The drawer does not intercept Escape: Escape from anywhere inside takes
      // one path, and the drawer's own way shut is its toggle.
      event.preventDefault();
      event.stopPropagation();
      leave();
    },
    true
  );

  updateHistoryButtons();

  /** Close without a verdict: no callback, the workspace dropped as it is. */
  function dismissSurface() {
    if (!isOpen) return;
    isOpen = false;
    callbacks = {};
    workspace.dismiss();
    teardown();
  }

  return {
    open,
    openEmpty,
    close: () => leave(),
    dismiss: dismissSurface,
    setCount,
    say,
    /** Resolves once the workspace's ring engine is in. */
    whenReady: () => workspace.whenReady(),
    setDesignWidthMm: (mm) => workspace.setDesignWidthMm(mm),
    /** Whether the crop view is what is on the stage. */
    isCropOpen: () => cropPanel.isOpen(),
    /** Whether the editor is open on a picture, before a conversion. */
    isCropFirst: () => isOpen && cropFirst,
    getResult: () => workspace.getResult(),
    /** The key the result on screen would be trusted by on a reopen. */
    choicesKey: () => workspace.choicesKey(),
    getRoleOverrides: () => workspace.getRoleOverrides(),
    getOffsetOverrides: () => workspace.getOffsetOverrides(),
    getOffsetUnits: () => workspace.getOffsetUnits(),
    getDeletedIndices: () => workspace.getDeletedIndices(),
    getLayerAssignments: () => workspace.getLayerAssignments(),
    /** The color plan, as a saved project can hold it; null for relief. */
    getPlan: () =>
      purpose === 'stencil' && engine && plan
        ? engine.serialisePlan(plan, regions)
        : null,
    /** The map purpose's classes by original index; null on the others. */
    getMapClasses: () =>
      purpose === 'map' ? Object.fromEntries(mapClasses) : null,
    /** The selection and the tool, for a spec that wants to read them. */
    getSelection: () => [...selected],
    getTool: () => pictureView().getTool(),
    getView: () => canvas.getView(),
    getPlateIndex: () => plateIndex,
    stepPlate,
    setTool,
    undo,
    redo,
    destroy: () => {
      dismissSurface();
      dots?.destroy();
      rowsObserver?.disconnect();
      canvas.destroy();
      workspace.destroy();
      root.remove();
    },
    isOpen: () => isOpen,
    _root: root,
    _workspace: workspace,
    _canvas: canvas,
    _sections: sections,
    _stack: stack,
  };
}

/** Name + color + button: the smallest thing that adds a swatch. */
function buildAddColourForm(uid) {
  const form = document.createElement('form');
  form.className = 'drawing-editor-add-colour';
  const fieldset = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = S.addColourLegend;

  const nameLabel = document.createElement('label');
  nameLabel.htmlFor = `drawingEditorColourName-${uid}`;
  nameLabel.textContent = S.addColourName;
  const name = document.createElement('input');
  name.type = 'text';
  name.id = nameLabel.htmlFor;
  name.autocomplete = 'off';

  const hexLabel = document.createElement('label');
  hexLabel.htmlFor = `drawingEditorColourHex-${uid}`;
  hexLabel.textContent = S.addColourHex;
  const hex = document.createElement('input');
  hex.type = 'color';
  hex.id = hexLabel.htmlFor;
  hex.value = '#8b5a2b';

  const button = document.createElement('button');
  button.type = 'submit';
  button.className = 'btn btn-secondary';
  button.textContent = S.addColourButton;

  fieldset.append(legend, nameLabel, name, hexLabel, hex, button);
  form.appendChild(fieldset);
  return { form, name, hex, button };
}

/** The plate rule as one checkbox with its help beside it. */
function buildRuleField(uid) {
  const wrap = document.createElement('div');
  wrap.className = 'drawing-editor-rule';
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = true;
  input.id = `drawingEditorRule-${uid}`;
  const help = document.createElement('p');
  help.className = 'drawing-editor-rule-help';
  help.id = `drawingEditorRuleHelp-${uid}`;
  help.textContent = S.ruleHelp;
  input.setAttribute('aria-describedby', help.id);
  label.append(input, document.createTextNode(` ${S.ruleLabel}`));
  wrap.append(label, help);
  return { wrap, input };
}
