/**
 * Every word the drawing editor says, in one file.
 *
 * One file so the whole surface's language can be read in one sitting
 * rather than hunted through the code, and so a translation - or a change
 * of mind about a word - is one place.
 *
 * US English, no em dashes. A11Y marks a string a screen reader says.
 *
 * @license GPL-3.0-or-later
 */

/** The file types a picture control names, as people say them. */
const DRAWING_FORMATS = { svg: 'SVG', dxf: 'DXF' };
const PHOTO_FORMATS = {
  png: 'PNG',
  jpg: 'JPG',
  jpeg: 'JPG',
  webp: 'WebP',
  gif: 'GIF',
  bmp: 'BMP',
};

/** "an" before a format said with a vowel sound (SVG, an "es"), else "a". */
const article = (word) => (/^[AEFHILMNORSX]/.test(word) ? 'an' : 'a');

/** "PNG", "PNG or JPG", "PNG, JPG or WebP". */
const orList = (words) =>
  words.length <= 1
    ? words[0] || ''
    : `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`;

/**
 * The empty editor's sentence, from the file types the control accepts:
 * "Choose a picture to draw with: an SVG drawing, or a PNG or JPG photo."
 * A11Y.
 * @param {string[]} extensions - as the parameter declares them
 * @returns {string}
 */
export function emptyPictureSentence(extensions = []) {
  const exts = extensions.map((e) =>
    String(e).trim().toLowerCase().replace(/^\./, '')
  );
  const unique = (list) => [...new Set(list)];
  const drawings = unique(
    exts.filter((e) => DRAWING_FORMATS[e]).map((e) => DRAWING_FORMATS[e])
  );
  const photos = unique(
    exts.filter((e) => PHOTO_FORMATS[e]).map((e) => PHOTO_FORMATS[e])
  );
  const parts = [];
  if (drawings.length) {
    parts.push(`${article(drawings[0])} ${orList(drawings)} drawing`);
  }
  if (photos.length) {
    parts.push(`${article(photos[0])} ${orList(photos)} photo`);
  }
  return parts.length
    ? `Choose a picture to draw with: ${parts.join(', or ')}.`
    : 'Choose a picture to draw with.';
}

/** "1 region" or "N regions", and the same for anything else countable. */
export const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** "first", "second" ... for a place in the paint order. */
export const ordinal = (n) => {
  const words = [
    'first',
    'second',
    'third',
    'fourth',
    'fifth',
    'sixth',
    'seventh',
    'eighth',
  ];
  return words[n - 1] || `${n}th`;
};

export const EDITOR_STRINGS = Object.freeze({
  /** The surface's own name, and the first thing focus lands on. */
  title: 'Drawing editor',

  close: 'Close',

  /**
   * The two links that make a long list escapable. A person who tabs into the
   * editor should never have to walk the whole list to reach the toolbar
   * again, and a person reading the toolbar should be able to jump to the
   * list without walking the toolbar.
   *
   * Two words for one link, picked by purpose like the section name above it:
   * the stencil lane cuts and paints regions, and the charm's panel says
   * Shapes. A11Y - the link is spoken, so it must name the section by the
   * name the section has.
   */
  skipToRegions: 'Skip to the regions table',
  skipToShapes: 'Skip to the shapes list',
  backToToolbar: 'Back to the toolbar',

  /**
   * The side panel is a drawer over the drawing: the picture is the editor.
   * The toggle carries the state in aria-expanded; no announcement,
   * because the pressed control already says which way it went.
   */
  panelToggle: 'Regions',

  /**
   * The toolbar's overflow. Three controls a person reaches for now
   * and then - Compare with original, Show roles, Design width - live behind
   * it so the working row holds its actions on one line at the editor's real
   * width (692 px at a 1280 window with the customizer open). A11Y: the
   * button carries aria-expanded and aria-controls, and the panel it opens
   * sits in the flow under the row rather than over the drawing.
   */
  moreTools: 'More',
  moreToolsLabel: 'More editor tools',

  /**
   * The two-state switch between the drawing and the thing it makes.
   *
   * A real radio group, not a button that toggles: there are two named
   * choices and only one can be true, which is what a radio group IS. The
   * legend is the question and the labels are the answers, so a screen
   * reader says "View, Drawing, radio button, 1 of 2" without any ARIA
   * standing in for markup that already exists.
   *
   * It appears only when there is a model behind the editor, and names it
   * Model: the editor is not told whether that is a charm, a plate or a
   * person's own project. Through the standalone door there is no model to
   * show, and a control offering a view that cannot exist is worse than no
   * control.
   */
  viewLegend: 'View',
  viewDrawing: 'Drawing',
  viewCharm: 'Model',
  viewShowingDrawing: 'Showing the drawing.',
  viewShowingCharm: 'Showing the model.',

  /**
   * Said once, in the editor, because the person will see the difference and
   * should not have to wonder whether their model changed. A11Y.
   */
  draftNote: 'Previews are drawn at draft quality while you edit.',
  /**
   * The charm view's Render preview. The drawing combines by itself; the
   * charm is rendered on request, as a draft that touches nothing.
   */
  renderCharm: 'Render preview',
  renderCharmLabel: 'Render the model with the drawing as it is now',
  charmNote:
    'The model shows your drawing as of the last Render preview, at draft quality while you edit.',
  renderCharmWaiting:
    'Waiting for the shapes to be combined, then rendering the model.',
  renderCharmStarted: 'Rendering the model with the drawing as it is now.',
  renderCharmNothing: 'Nothing to render: no shapes are included.',

  sectionColours: 'Colors',
  sectionRegions: 'Regions',
  /**
   * "Shapes" is the word on the charm's panel.
   *
   * A region is a thing the stencil lane cuts and paints, and that lane keeps
   * the word. What somebody is looking at on a charm is a shape, and it is
   * already the word the rows and the counts use ("7 shapes", "Shape 1").
   */
  sectionShapes: 'Shapes',
  panelToggleShapes: 'Shapes',
  sectionDots: 'Braille dot display',
  sectionPlates: 'Plates and paint order',
  sectionWarnings: 'Warnings',

  /**
   * Said once when the surface takes the preview area. A11Y. On the stencil
   * purpose the engine's own finding follows it in the same breath ("21
   * regions found, no colors yet: every one starts as the base coat."), so a
   * drawing that arrived with no plan is never pretended to have one.
   */
  opened: 'Drawing editor open. The model preview is behind it.',

  /**
   * What is said as a drawing opens: traced from a picture, converted from
   * a photo, or opened as it is. A11Y.
   */
  openedForEditing: (fileName, shapes, { traced, converted, seconds } = {}) =>
    traced
      ? `${fileName} traced into ${count(shapes, 'shape', 'shapes')}. Editor opened.`
      : converted
        ? `${fileName} converted in ${seconds.toFixed(1)} seconds, ${count(shapes, 'shape', 'shapes')}. Editor opened.`
        : `${fileName} opened for editing, ${count(shapes, 'shape', 'shapes')}.`,

  /** The status line while the color engine is on its way. A11Y. */
  findingRegions: 'Finding the regions in this drawing.',

  /** What the engine found, said once with the opening. A11Y (two shapes). */
  regionsFound: (regions, colours) =>
    colours > 1
      ? `${count(regions, 'region', 'regions')} found, in ${count(colours, 'color', 'colors')}.`
      : `${count(regions, 'region', 'regions')} found, no colors yet: every one starts as the base coat.`,

  noRegions: 'No regions were found in this drawing.',

  /** Not swallowed: without the chunk the colors cannot be shown at all. A11Y. */
  engineFailed:
    'The color engine could not be loaded, so the regions cannot be shown. Reload the page and try again.',

  // ── The toolbar ────────────────────────────────────────────────────────
  /** The five tools, with the key that picks each in the accessible name. */
  tools: Object.freeze({
    select: 'Select',
    marquee: 'Marquee',
    paint: 'Paint',
    remove: 'Remove',
    hand: 'Hand',
    route: 'Walk this',
  }),
  /** The tool group's name and the key hint read to a screen reader. A11Y. */
  toolsLabel: 'Tools',
  toolKeyHint: (name, key) => `${name}, key ${key.toUpperCase()}`,
  toolChosen: (name) => `${name} tool.`,
  /** The current color for the Paint tool. A11Y. */
  paintColourLabel: 'Paint with',
  /**
   * The Paint tool's own verb, and short enough that the hands row fits the
   * editor's real 692 px at a 1280 px window with room to spare.
   */
  paintSelection: 'Paint selection',
  undo: 'Undo',
  redo: 'Redo',
  fit: 'Fit',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  /** The four pan buttons beside them; arrows on the face, these names read. A11Y. */
  panLeft: 'Pan left',
  panUp: 'Pan up',
  panDown: 'Pan down',
  panRight: 'Pan right',
  /** The stencil purpose's Apply: the plan goes with the drawing. */
  applyColours: 'Apply colors',
  /** What is undone or redone. A11Y. */
  undone: (label) => `Undone: ${label}.`,
  redone: (label) => `Redone: ${label}.`,
  /** The same for the shapes of an ordinary drawing: how things are now. A11Y. */
  undoneNow: (now) => `Undone. ${now}`,
  redoneNow: (now) => `Redone. ${now}`,
  nothingToUndo: 'Nothing to undo.',
  nothingToRedo: 'Nothing to redo.',

  // ── The canvas ─────────────────────────────────────────────────────────
  /** The canvas's own name and its keyboard help. A11Y. */
  canvasLabel: 'The drawing',
  /** An arrow key on an ordinary drawing with no shape on that side. A11Y. */
  noShapeThatWay: 'No shape that way.',
  canvasHelp:
    'Arrow keys move between regions; Enter or Space adds one. Number keys color it. Shift and arrows move the picture.',
  /** The status line as the highlight moves. A11Y (two shapes). */
  highlighting: (name, colour, plate) => `${name}, ${colour}, plate ${plate}.`,
  highlightingRemoved: (name) => `${name}, removed.`,
  /** The relief picture's keyboard help, read with its name. A11Y. */
  reliefPictureHelp:
    'Arrow keys move between shapes; Enter or Space chooses one. Shift and arrows move the picture.',
  /** The canvas in the map purpose: its name and its keyboard help. A11Y. */
  mapCanvasLabel: 'Map shapes',
  mapCanvasHelp:
    'Arrow keys move between shapes; Enter opens the Class menu. Space picks up a mark. Shift and arrows move the picture.',
  /** The status line as the highlight moves in the map purpose. A11Y (two shapes). */
  mapHighlighting: (name, cls) => `${name}, ${cls}.`,
  mapHighlightingUnclassed: (name) => `${name}, no class yet.`,
  /** The same, for a shape chosen with Choose several. A11Y. */
  mapHighlightingChosen: (sentence) => sentence.replace(/\.$/, ', chosen.'),

  // ── The regions table ──────────────────────────────────────────────────
  regionsCaption: 'Regions in this drawing',
  colRegion: 'Region',
  colColour: 'Color',
  colPlate: 'Plate',
  /** The column head; the caption above it says "of this drawing". */
  colShare: 'Share',
  colActions: 'Remove',
  /** The select's name: the row header is visible, the select needs its own. */
  colourFor: (name) => `Color for ${name}`,
  unpainted: 'Unpainted',
  /** The plate cell for a region no plate cuts. */
  notCut: 'Not cut',
  /** The plate cell for a region taken out of the design. */
  removedCell: 'Removed',
  /** Under one percent of the drawing. */
  shareUnderOne: 'under 1%',
  removeRegion: (name) => `Remove ${name}`,
  restoreRegion: (name) => `Put back ${name}`,
  putBack: 'Put back',
  undoBesideTable: 'Undo',

  /** After a color is chosen for a region. A11Y (two shapes). */
  regionSet: (name, colour, plate) =>
    `${name} set to ${colour}. Plate ${plate}.`,
  regionSetUnpainted: (name) => `${name} set to unpainted. No plate cuts it.`,
  /** After a color is given to a selection. A11Y (two shapes). */
  regionsSet: (n, colour, plate) =>
    `${count(n, 'region', 'regions')} set to ${colour}. Plate ${plate}.`,
  regionsSetUnpainted: (n) =>
    `${count(n, 'region', 'regions')} set to unpainted. No plate cuts them.`,
  regionRemoved: (name) => `${name} removed.`,
  regionsRemoved: (n) => `${count(n, 'region', 'regions')} removed.`,
  regionRestored: (name) => `${name} put back.`,
  /** The selection, as the canvas changes it. A11Y (two shapes). */
  selected: (n) => `${count(n, 'region', 'regions')} selected.`,
  selectionCleared: 'Selection cleared.',
  nothingSelected: 'Nothing is selected. Tick a region first.',
  /** Command labels, heard again on undo. */
  labelSetColour: (name, colour) => `${name} set to ${colour}`,
  labelSetColours: (n, colour) =>
    `${count(n, 'region', 'regions')} set to ${colour}`,
  labelRemove: (name) => `${name} removed`,
  labelRemoveMany: (n) => `${count(n, 'region', 'regions')} removed`,
  labelRestore: (name) => `${name} put back`,

  // ── The map purpose ────────────────────────────────────────────────────
  /** The column's name, above the shapes list. A11Y. */
  colClass: 'Class',
  /** The menu's name: the row's name is visible, the menu needs its own. A11Y. */
  classFor: (name) => `Class for ${name}`,
  /**
   * The Class menu's headings: a level and its top, measured from the
   * plate's underside as the map's README gives it. A level the model does
   * not print has no height to give. A11Y.
   */
  mapLevelHeading: (level, mm) => `${level}, ${mm} mm`,
  mapLevelNotPrinted: (level, n) =>
    `${level}, not printed: the model prints ${count(n, 'level', 'levels')}`,
  /**
   * A class in the menu, with its level: a screen reader moving through a
   * closed menu hears the option and not its heading. A11Y.
   */
  classAtLevel: (cls, level) => `${cls}, ${level.toLowerCase()}`,
  /**
   * A change of class that leaves the shape at the height it had, and the
   * classes that would raise it (none past the top). A11Y.
   */
  sameHeight: (cls, level, above) =>
    `${cls} is on the ${level.toLowerCase()}, the same height as before.` +
    (above.length
      ? ` To raise it, choose a class on a higher level, such as ${above.join(' or ')}.`
      : ''),
  sameHeightMany: (n, cls, level, above) =>
    `${count(n, 'shape', 'shapes')} set to ${cls}. ${cls} is on the ${level.toLowerCase()}, the same height as before.` +
    (above.length
      ? ` To raise them, choose a class on a higher level, such as ${above.join(' or ')}.`
      : ''),
  /** The map purpose's Apply: the classes go with the drawing's shapes. */
  applyClasses: 'Apply classes',
  /** Said as the plan leaves the editor. A11Y (two shapes). */
  mapApplied: (n, m) =>
    `Map plan updated: ${count(n, 'feature', 'features')}, ${m} ignored.`,
  /** A draft's Class menu: its last entry switches the feature off. */
  offOption: 'Off',
  /** Said as a draft leaves the editor. A11Y. */
  draftApplied: (on, off) =>
    `Draft map updated: ${on} features on, ${off} off.`,
  /** The route tool picked: how it works. A11Y. */
  routeHelp:
    'Click the sidewalks in the order you walk them. Each one joins the route.',
  /** After a segment joins the route. A11Y. */
  routeJoined: (n, m) =>
    `${n} ${n === 1 ? 'segment' : 'segments'} on the route, ${m} m long.`,
  /** A segment that does not touch the route's end. A11Y. */
  routeNoFit:
    'That segment does not touch the route yet. Pick the one between them first.',
  /** The button that empties the route. */
  clearRoute: 'Clear route',
  /** After Clear route. A11Y. */
  routeCleared: 'Route cleared.',
  /** After Undo takes a class back. A11Y. */
  classReverted: (name, cls) => `Class of ${name} back to ${cls}.`,
  /** The command label, heard again on redo. */
  labelSetClass: (name, cls) => `${name} set to ${cls}`,

  // ── Choose several ─────────────────────────────────────────────────────
  /** The button above the list that shows a checkbox on each row. */
  chooseSeveral: 'Choose several',
  /** After it is pressed. A11Y. */
  chooseHelp:
    'Choose shapes in the list or on the picture, then set their class.',
  /** A row's checkbox, by its shape's name. A11Y. */
  chooseShape: (name) => `Choose ${name}`,
  /** How many are chosen: the group's name, and said as it changes. A11Y. */
  shapesChosen: (n, total) =>
    `${n} of ${count(total, 'shape', 'shapes')} chosen.`,
  /** One shape chosen on the picture or its row, or let go. A11Y. */
  shapeChosen: (name, n, total) => `${name} chosen, ${n} of ${total}.`,
  shapeNotChosen: (name, n, total) => `${name} not chosen, ${n} of ${total}.`,
  /** Choose every shape the list shows, or none. */
  chooseAll: 'All',
  chooseNone: 'None',
  /** The menu of classes for the shapes chosen, and its button. A11Y. */
  chooseClass: 'Class for the chosen shapes',
  setClass: 'Set class',
  /**
   * Escape, or a press on empty ground, while several shapes are chosen:
   * the group let go. A11Y.
   */
  chooseEnded: 'Choose several off. No shapes chosen.',
  /** A press on empty ground with one shape chosen: let go. A11Y. */
  noneChosen: 'No shapes chosen.',
  /** Set class with nothing chosen. A11Y. */
  chooseFirst: 'Choose a shape first.',
  /** After Set class, or the Delete key. A11Y. */
  shapesSet: (n, cls) => `${count(n, 'shape', 'shapes')} set to ${cls}.`,
  /** The command label, heard again on redo. */
  labelSetClasses: (n, cls) => `${count(n, 'shape', 'shapes')} set to ${cls}`,
  /** After Undo takes it back. A11Y. */
  shapesReverted: (n) => `${count(n, 'shape', 'shapes')} back as they were.`,

  // ── A class made on the map ────────────────────────────────────────────
  /**
   * The button, in a row's More and beside Set class: a line class or Area
   * of the map's own, at another level, so one path stands apart unchanged.
   */
  newClass: 'New class',
  /** A row's button, by its shape's name; it holds the visible words. A11Y. */
  newClassFor: (name) => `New class for ${name}`,
  /** The form's name, from the class it is made from. A11Y. */
  newClassFrom: (base) => `New class from ${base}`,
  newClassName: 'Name',
  /** Under the name field. A11Y. */
  newClassNameHint: (max) =>
    `The key prints this name. Up to ${max} characters.`,
  newClassLevel: 'Level',
  makeClass: 'Make class',
  cancelClass: 'Cancel',
  /** What is wrong with the name. A11Y. */
  newClassNameEmpty: 'Type a name for the class.',
  newClassNameLong: (max) => `The name is longer than ${max} characters.`,
  newClassNameTaken: (name) =>
    `There is a class called ${name} already. Type another name.`,
  /** New class on a shape that is Off, a symbol or Text. A11Y. */
  newClassNeedsLine:
    'A new class is made from Shape as drawn or a line class. Give the shape one of those first, such as Shape as drawn or Walkway.',
  /** New class beside Set class, with no such class in its menu. A11Y. */
  newClassNeedsLineChosen:
    'A new class is made from Shape as drawn or a line class. Choose one in Class for the chosen shapes first, such as Shape as drawn or Walkway.',
  /**
   * After Make class: what the class is; the shapes it was made for are
   * said after it. A11Y.
   */
  classMade: (name, base, level) =>
    `${name} made: ${base} on the ${level.toLowerCase()}.`,
  /** After Make class with no shape chosen. A11Y. */
  classMadeChooseShapes: 'Choose shapes, then Set class.',

  // ── The marks: the destination and You are here ────────────────────────
  /** The button that puts You are here at the middle of the view. */
  placeHere: 'Place You are here',
  /** After the button, with where the mark landed. A11Y. */
  herePlaced: (x, y) =>
    `You are here placed at ${x}, ${y} mm. Drag it, or press Space on it and use the arrow keys.`,
  /**
   * The button that puts the destination at the middle of the view, shown
   * when a draft holds it off (the map data lacked the number typed).
   */
  placeCone: 'Place the destination',
  /** After that button, with the destination's name and place. A11Y. */
  conePlaced: (name, x, y) =>
    `${name} placed at ${x}, ${y} mm. Drag it onto the right building, or press Space on it and use the arrow keys.`,
  /** Space on a highlighted mark. A11Y. */
  markPickedUp: (name) =>
    `${name} picked up. Arrow keys move it 1 mm, with Shift 10 mm. Space puts it down, Escape puts it back.`,
  /** Each arrow key during a carry, and the pointer as it drags. A11Y. */
  markAt: (name, x, y) => `${name} at ${x}, ${y} mm.`,
  /** The move done, by pointer or by keyboard. A11Y. */
  markMoved: (name, x, y) => `${name} moved to ${x}, ${y} mm.`,
  /** Escape during a carry, and Undo of a move. A11Y. */
  markPutBack: (name, x, y) => `${name} back at ${x}, ${y} mm.`,
  /** The command labels, heard again on redo. */
  labelMoveMark: (name) => `${name} moved`,
  labelPlaceHere: 'You are here placed',
  labelPlaceCone: (name) => `${name} placed`,
  /** A draft's switches above the list: one per class. A11Y. */
  mapGroupsLegend: 'Turn a whole class on or off',
  /** A switch's words: the class and how many shapes have it. A11Y. */
  mapGroupSwitch: (cls, n) => `${cls} (${n})`,
  /** After a switch. A11Y. */
  groupSet: (cls, n, on) =>
    `${cls}: ${count(n, 'shape', 'shapes')} ${on ? 'on' : 'off'}.`,
  /** After Undo takes a switch back. A11Y. */
  groupReverted: (cls, n) =>
    `${cls}: ${count(n, 'shape', 'shapes')} back as they were.`,
  /** The switch's command label, heard again on redo. */
  labelSetGroup: (cls, on) => `${cls} ${on ? 'on' : 'off'}`,
  /** Which rows the list shows. A11Y. */
  mapShow: 'Show',
  mapShowAll: 'All shapes',
  mapShowOn: 'Only the shapes that are on',

  // ── The colors section ────────────────────────────────────────────────
  /** How many regions a swatch is on (two shapes). */
  usedBy: (n) => `used by ${count(n, 'region', 'regions')}`,
  addColourLegend: 'Add a color',
  addColourName: 'Name',
  addColourHex: 'Color',
  addColourButton: 'Add color',
  /** After a color joins the palette. A11Y. */
  colourAdded: (name) => `${name} added. Choose it for a region.`,
  labelAddColour: (name) => `${name} added`,
  rename: 'Rename',
  renameLabel: (name) => `New name for ${name}`,
  colourRenamed: (from, to) => `${from} is now called ${to}.`,
  labelRename: (from, to) => `${from} renamed ${to}`,
  mergeInto: 'Merge into',
  colourMerged: (from, to, n) =>
    `${from} merged into ${to}: ${count(n, 'region', 'regions')} moved.`,
  labelMerge: (from, to) => `${from} merged into ${to}`,
  removeColour: 'Remove color',
  removeColourLabel: (name) => `Remove ${name}`,
  colourRemoved: (name, n, base) =>
    `${name} removed. ${count(n, 'region', 'regions')} back to ${base}.`,
  labelRemoveColour: (name) => `${name} removed`,
  /** The base coat cannot go: plate 1 is where it is sprayed. */
  baseStays: 'The base coat stays: plate 1 is the whole outline.',

  // ── The plates section ─────────────────────────────────────────────────
  /** Plate 1 of a line drawing: the outline the base coat goes through. */
  plateGround: (k, colour) => `Plate ${k}, ${colour}: the whole outline.`,
  /** Every other plate (two shapes for the count, two for the loose pieces). */
  plateLine: (k, colour, regions, islands) =>
    `Plate ${k}, ${colour}: ${count(regions, 'region', 'regions')}` +
    (islands > 0 ? `, ${count(islands, 'loose piece', 'loose pieces')}.` : '.'),
  paintEarlier: 'Paint earlier',
  paintLater: 'Paint later',
  orderFor: (name, verb) => `${verb}: ${name}`,
  /** After a color moves in the order. A11Y. */
  orderChanged: (name, position) => `${name} now paints ${ordinal(position)}.`,
  labelOrder: (name, position) => `${name} moved to ${ordinal(position)}`,
  /**
   * The plate rule. On is the stacked rule: every later color is cut
   * through this plate too, so nothing can fall out. Off is the hand method.
   */
  ruleLabel: 'Later colors also cut through each plate',
  ruleHelp:
    'On, a piece painted later is held by every plate before it and cannot fall out. Off, each plate cuts its own color only, the way a hand-cut set does, and a loose piece is reported.',
  ruleStacked: 'Later colors cut through each plate.',
  ruleOwn: 'Each plate cuts its own color only.',

  // ── The view ───────────────────────────────────────────────────────────
  /** A pressed toggle: the untouched drawing alone, or the plan over it. */
  showOriginal: 'Show original',
  showingOriginal: 'Showing the original drawing.',
  showingPlan: 'Showing your edits.',
  /** The plate stepper: one plate's cut on the drawing, the rest dimmed. */
  stepperLabel: 'Plate',
  allPlates: 'All plates',
  plateOfN: (k, n, colour) => `Plate ${k} of ${n}, ${colour}`,
  prevPlate: 'Previous plate',
  nextPlate: 'Next plate',
  showingAllPlates: 'Showing all plates.',
  /** The legend under the drawing: what the tints mean. */
  legendLabel: 'What the colors on the drawing mean',
  legendPainted: 'Painted with its color',
  legendBase: 'Base coat',
  legendRemoved: 'Removed',
  legendUnpainted: 'Unpainted (the wall)',
  legendPlate: 'This plate cuts here',
  /**
   * The map purpose's legend: the charm customizer's layer colors, one per
   * level of the map, and the hatch for a shape left off. A11Y.
   */
  mapLegendLabel: 'What the colors on the map mean',
  mapLegendFloor: 'Floor level',
  mapLegendSymbol: 'Symbol level',
  mapLegendTop: 'Top level',
  mapLegendOff: 'Off, not on the map',
  mapLegendChosen: 'Chosen',
  /** After a plate's largest few loose pieces, the rest, counted. */
  moreIslands: (plate, n) =>
    `And ${count(n, 'more loose piece', 'more loose pieces')} on plate ${plate}, all smaller.`,
  labelRule: (stacked) =>
    stacked
      ? 'plates set to cut later colors too'
      : 'plates set to their own color only',

  /**
   * The crop view. Four insets in percent, because a share reads the
   * same whatever the picture's size, and a sentence that says what stays.
   */
  crop: 'Crop',
  cropLabel: 'Crop the picture',
  cropTitle: 'Crop the picture',
  cropTop: 'Top',
  cropBottom: 'Bottom',
  cropLeft: 'Left',
  cropRight: 'Right',
  cropSave: 'Save crop',
  cropCancel: 'Cancel',
  cropViewOpen: 'Crop view open. Four sliders take an edge off the picture.',
  cropHelp: 'How much to take off this edge, as a share of the picture.',
  cropCanceled: 'Crop canceled. Your drawing is unchanged.',
  cropKeeping: (w, h) =>
    `Keeping ${w} % of the width and ${h} % of the height.`,
  cropStartsOver:
    'A crop starts the shape list over: roles, layers and deletions belong to the shapes as they are now.',
  /** The same place, where the shapes keep what was chosen for them. A11Y. */
  cropKeepsClasses: 'The shapes that stay keep their class.',
  cropped: (n) => `Cropped. ${count(n, 'shape', 'shapes')}.`,
  cropNothing: 'The crop would keep nothing of the picture.',
  undoCrop: 'Undo crop',
  cropUndone: (n) => `Crop undone. ${count(n, 'shape', 'shapes')}.`,

  /**
   * Crop first: the crop view on a picture nothing has converted yet. Its own
   * opening sentence (which the status line carries too), and the sentence
   * for leaving it (the editor closes; nothing was converted).
   */
  cropFirstViewOpen:
    'Crop view open on your picture. Four sliders take an edge off; Save crop starts the conversion.',
  cropFirstCanceled: 'Crop canceled. Nothing was converted.',

  /** The empty editor's button, opened before any picture. A11Y. */
  choosePicture: 'Choose a picture',

  /**
   * A reopen whose stored result is trusted, so Apply is ready at once and
   * nothing is combined again. A11Y.
   */
  openedAsLeft: (on, cutOut, off) =>
    `Drawing editor open, as you left it. ${count(on, 'shape', 'shapes')} on, ${cutOut ? `${cutOut} cut out, ` : ''}${off} off.`,
});
