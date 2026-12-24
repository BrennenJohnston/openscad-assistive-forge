/**
 * The Tactile Map Designer's map types: the purpose a person chooses first,
 * each with its own numbered steps. BANA's tactile graphics guidelines (2022,
 * Unit 8) separate the orientation map, an area learned before going there,
 * from the orientation and mobility route map, a travel route planned before
 * walking it; the third type is a map made from a drawing a person already
 * has, a floor plan or a station drawing.
 *
 * Data only: the panel builds the chooser and the steps from it. No DOM here.
 *
 * @license GPL-3.0-or-later
 */

export const MAP_TYPES = Object.freeze([
  Object.freeze({
    key: 'place',
    name: 'A place map',
    sentence:
      'The ground around one address, to learn an area before you go: a block, a campus, the streets around a stop.',
    steps: Object.freeze([
      'Where',
      'How much ground',
      'What to show',
      'Make the map',
      'Check and print',
    ]),
  }),
  Object.freeze({
    key: 'route',
    name: 'A route map',
    sentence:
      'From one place to another, on foot or by bus and train, with the turns, crossings and steps on the way.',
    steps: Object.freeze([
      'From and To',
      'Choose the route',
      'What to show',
      'Size and printer',
      'Make the map',
      'Check and print',
    ]),
  }),
  Object.freeze({
    key: 'drawing',
    name: 'A map from your drawing',
    sentence:
      'A floor plan, a station drawing, a DXF or a traced photo you already have, with your own classes.',
    steps: Object.freeze([
      'Choose the drawing',
      "The drawing's real width",
      'Class the shapes',
      'Apply classes',
      'Check and print',
    ]),
  }),
]);

export const MAP_TYPE_QUESTION = 'What map do you want to make?';

/** Where a person reports a mistake in a map. */
export const ISSUES_URL =
  'https://github.com/BrennenJohnston/openscad-assistive-forge/issues';

/**
 * A11Y: the map maker is a prototype, said under the panel's heading on the
 * chooser and every step: the words before the link, the link, the words
 * after it.
 */
export const PROTOTYPE_NOTE = Object.freeze([
  'This map maker is a prototype and still a work in progress, so a map may have mistakes. Check each map before a reader relies on it. If you find a mistake, please report it on ',
  'GitHub Issues (opens in a new tab)',
  ' so I can fix it.',
]);

/** A11Y: the README's first line, the same note with the issues address. */
export const PROTOTYPE_README = `${PROTOTYPE_NOTE[0]}${ISSUES_URL}${PROTOTYPE_NOTE[2]}`;

/** The words of the chooser and of the steps' needs and notes. */
export const WORKFLOW_STRINGS = Object.freeze({
  /** A11Y: the chooser's group name (the heading above asks the question). */
  chooserLegend: 'Map type',
  /** A11Y: beside Next while no type is chosen. */
  chooserReason: 'Choose a map type first.',
  /** A11Y: beside Next on the first step of a place map. */
  needPlace: 'Pick a place first, or use a file instead.',
  /** A11Y: beside Next on the first step of a route map. */
  needBoth: 'Pick both places first.',
  /** A11Y: beside Next on the Make the map step. */
  needMap: 'Make the map first.',
  /** A11Y: beside Next on a route's second step, by bus and train. */
  needJourney: 'Find and pick a journey first.',
  /** A11Y: beside Next on a map from a drawing's first step, with no file. */
  needDrawing: 'Choose a drawing first.',
  /** A11Y: beside Next on that step while a picture is still to be converted. */
  needConvert: 'Convert the picture first.',
  /** The drawing workflow's first step, above the tile's Map file control. */
  drawingChoose:
    'Choose an SVG or a DXF drawing, or a photo to trace. Until you choose one, the map uses the sample station.',
  /** Under the Map file control: the drawing the map is made from. */
  drawingHeld: (name, shapes) =>
    `Your drawing: ${name}, ${shapes} ${shapes === 1 ? 'shape' : 'shapes'}.`,
  /** The drawing workflow's last step, under its first line. */
  drawingNorth:
    'A map from a drawing starts with no north cue, since a drawing carries its own; Title and north adds one.',
  /** The drawing workflow's fourth step, on the sample station. */
  drawingApply:
    'Press Apply classes in the editor. The plates in the next step follow what you applied.',
  /** That step while the drawing's shapes are on the map as they came. */
  drawingAsDrawn:
    'The drawing is on the map as it is drawn. To raise a line higher or take a shape off, press Edit drawing as a map. If it is right as it is, go on to the next step.',
  /** That step while the drawing held has no classes applied. */
  drawingNotApplied:
    'Nothing is on the map yet. Edit drawing as a map opens the editor: give the shapes you want a class there, then press Apply classes.',
  /** That step when every shape was applied as Ignore. */
  drawingNoneApplied:
    'Every shape is set to Ignore, so nothing is on the map. Edit drawing as a map opens the editor: give the shapes you want a class there, then press Apply classes.',
  /** That step once classes are applied. */
  drawingApplied: (classed, total) =>
    `Applied: ${classed} of ${total} ${total === 1 ? 'shape' : 'shapes'} ${classed === 1 ? 'is' : 'are'} on the map. The plates in the next step follow what you applied.`,
  /** A11Y: beside Next on that step while the drawing's classes wait. */
  needApply: 'Apply classes in the editor first.',
  /** A11Y: Check and print's summary while the drawing's classes wait. */
  drawingWaiting:
    'No map yet. Open the editor, give shapes a class and press Apply classes.',
});

/** @returns {object|null} the type with this key */
export function mapType(key) {
  return MAP_TYPES.find((t) => t.key === key) || null;
}

/**
 * The type a link asks for: `?example=tactile-map&type=route`.
 *
 * @param {string} search - a URL's search part
 * @returns {string|null} a known type's key, else null
 */
export function typeFromUrl(search) {
  const value = new URLSearchParams(search || '').get('type');
  return mapType(value) ? value : null;
}
