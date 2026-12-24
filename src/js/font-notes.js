/**
 * Says when a design asks text() for a font the app does not have.
 *
 * Desktop OpenSCAD draws with the fonts of the computer it runs on; the app
 * has the four in font-manifest.js. For any other name the engine picks one
 * of those four without a word, so a sign meant for one typeface comes out in
 * another, at another width.
 *
 * Only names that can be read from the source are looked at: text written as
 * font = "..." and variables that hold a plain string. A name built by an
 * expression is left alone, because a wrong warning is worse than none.
 *
 * @license GPL-3.0-or-later
 */

import { FONT_MANIFEST } from './font-manifest.js';

const FONT_ARGUMENT =
  /(?<![\w$])font\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([A-Za-z_$][\w$]*)\s*(?=[,);]))/g;
const OWN_FONT_FILE = /\b(?:use|include)\s*<[^>]+\.(?:ttf|otf)>/i;

// The engine finds a family by its letters alone: "liberation sans" and
// "LiberationSans" are both Liberation Sans.
const letters = (name) => name.toLowerCase().replace(/[\s_-]+/g, '');

const withoutComments = (source) =>
  source.replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (match) =>
    match.startsWith('"') ? match : ' '
  );

function plainStrings(source) {
  const strings = {};
  const assignment =
    /(?<![\w$.])([A-Za-z_$][\w$]*)\s*=\s*"((?:[^"\\]|\\.)*)"\s*;/g;
  for (const [, name, value] of source.matchAll(assignment)) {
    strings[name] = value;
  }
  return strings;
}

/**
 * The fonts a design asks for that the app does not have.
 * @param {string} source - The design's OpenSCAD code
 * @param {Object<string, *>} [values] - The Customizer's values
 * @returns {Array<{ font: string, family: string, style: string|null, familyKnown: boolean }>}
 */
export function missingFonts(source, values = {}) {
  if (!source || OWN_FONT_FILE.test(source)) return [];
  const code = withoutComments(source);
  const strings = plainStrings(code);
  const valueOf = (name) =>
    typeof values[name] === 'string' ? values[name] : strings[name];

  const missing = new Map();
  for (const match of code.matchAll(FONT_ARGUMENT)) {
    const [whole, written, variable] = match;
    const isAssignment = /^\s*;/.test(code.slice(match.index + whole.length));
    const font = variable
      ? valueOf(variable)
      : isAssignment
        ? (valueOf('font') ?? written)
        : written;
    if (!font || !font.trim()) continue;

    const [familyPart, ...rest] = font.split(':');
    const family = familyPart.trim();
    const style =
      rest
        .map((part) => part.trim())
        .map((part) => part.match(/^style\s*=\s*(.+)$/i)?.[1] ?? part)
        .find((part) => part && !part.includes('=')) ?? null;
    const faces = FONT_MANIFEST.filter(
      (entry) => letters(entry.family) === letters(family)
    );
    const familyKnown = !family || faces.length > 0;
    const styleKnown =
      !style || faces.some((entry) => letters(entry.style) === letters(style));
    if (familyKnown && (styleKnown || !family)) continue;
    missing.set(font, { font, family, style, familyKnown });
  }
  return [...missing.values()];
}

function fontsInTheApp() {
  const styles = new Map();
  for (const { family, style } of FONT_MANIFEST) {
    styles.set(family, [...(styles.get(family) ?? []), style]);
  }
  return [...styles]
    .map(([family, names]) => `${family} (${names.join(', ')})`)
    .join(' and ');
}

/**
 * The same as lines for the console, in the engine's own form of a warning.
 * @param {string} source
 * @param {Object<string, *>} [values]
 * @returns {string[]}
 */
export function fontNotes(source, values) {
  return missingFonts(source, values).map(
    ({ family, style, familyKnown }) =>
      (familyKnown
        ? `WARNING: The app has no "${style}" of the font "${family}", so its text is drawn in the plain style.`
        : `WARNING: The app does not have the font "${family}", so its text is drawn in another one.`) +
      ` It has ${fontsInTheApp()}.`
  );
}
