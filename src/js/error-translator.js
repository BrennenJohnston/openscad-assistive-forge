/**
 * Error Translator - Converts technical OpenSCAD errors to plain language
 * Implements W3C COGA guidelines for user-friendly error messages
 * @license GPL-3.0-or-later
 */

import { announceError, announceImmediate } from './announcer.js';
import { createFocusTrap } from './focus-trap.js';
import { canTakeFocusBack } from './modal-manager.js';
import {
  MODEL_NOT_2D_SUGGESTION,
  MODEL_NOT_2D_EXPLANATION,
  ENGINE_CRASH_WORDS,
} from '../worker/error-translations.js';
import { libraryManager, LIBRARY_DEFINITIONS } from './library-manager.js';
import { NOT_DONE, partDidNotLoad, partNotLoaded } from './part-not-loaded.js';

/**
 * What OpenSCAD prints when an angle-bracket library id will not resolve:
 *   WARNING: Can't open include file 'MCAD/boxes.scad', ...
 *   WARNING: Can't open library 'MCAD/boxes.scad'. in file ...
 * A path with no folder in it is a companion file, not a library, so the
 * separator is required.
 */
const MISSING_LIBRARY_PATTERN =
  /Can't open (?:include file|library) '([^'/]+)\/[^']*'/i;

/**
 * The library id a model asked for and did not get, or null.
 *
 * Exported because the failure has to be recognized in two places: here, to
 * word the message, and in the render error handler, which otherwise reports
 * the CONSEQUENCE (empty geometry) instead of the cause.
 *
 * @param {string} text - Error message or raw OpenSCAD output
 * @returns {string|null} Library id, e.g. "MCAD"
 */
export function findMissingLibrary(text) {
  const match = MISSING_LIBRARY_PATTERN.exec(String(text || ''));
  return match ? match[1] : null;
}

/**
 * What OpenSCAD prints when one of a model's own checks, an assert(), stops
 * it, with the check's message or without one:
 *   ERROR: Assertion '(x > 0)' failed: "x must be 1 or more." in file ..., line 2
 *   ERROR: Assertion '(x > 0)' failed in file ..., line 2
 */
const FAILED_CHECK_PATTERN =
  /Assertion '(.+?)' failed(?::\s*"(.*?)")?(?=\s+in file\b|$)/m;

/**
 * The model's own words for the check that stopped it, or null.
 *
 * Exported for the render error handler, which otherwise reports the
 * consequence (an empty top-level object) and sends people looking for an
 * option that is not there.
 *
 * @param {string} text - Error message or raw OpenSCAD output
 * @returns {{message: string}|{condition: string}|null} The check's message,
 *   or its condition when it has no message
 */
export function findFailedCheck(text) {
  const match = FAILED_CHECK_PATTERN.exec(String(text || ''));
  if (!match) return null;
  return match[2] ? { message: match[2] } : { condition: match[1] };
}

/**
 * Is this one of the bundles this build ships, and is it currently switched
 * off? Only then can we honestly tell someone to switch it back on.
 * @param {string} libraryId - The library id from the failing include path
 * @returns {boolean}
 */
function isKnownLibraryOff(libraryId) {
  return (
    Boolean(LIBRARY_DEFINITIONS[libraryId]) &&
    !libraryManager.isEnabled(libraryId)
  );
}

/**
 * The missing-library translation, kept as its own value because it is used
 * twice: in the pattern list below, and ahead of the worker's error code,
 * which classifies this failure by its symptom (an unknown module) rather
 * than its cause.
 */
// An experimental builtin module the browser engine does not switch on
// (roof() and its kin). The engine leaves the top level empty and the worker
// says only that the module is unknown; the raw output names it.
const EXPERIMENTAL_MODULE_PATTERN =
  /Experimental builtin module '([^']+)' is not enabled/i;
const EXPERIMENTAL_MODULE_TRANSLATION = {
  pattern: EXPERIMENTAL_MODULE_PATTERN,
  title: 'Module Not Available',
  explanation: (match) =>
    `This model uses a module the browser engine does not switch on (an experimental one, such as ${match[1]}()).`,
  suggestion: 'It may work in desktop OpenSCAD.',
};

const MISSING_LIBRARY_TRANSLATION = {
  pattern: MISSING_LIBRARY_PATTERN,
  title: 'Missing Library',
  explanation: (match) =>
    isKnownLibraryOff(match[1])
      ? `This model needs the ${match[1]} library, which is switched off.`
      : `This model needs a library called "${match[1]}" that could not be loaded.`,
  suggestion: (match) =>
    isKnownLibraryOff(match[1])
      ? 'Turn it back on in the Libraries panel.'
      : "Check the Libraries panel, or put the library's own folder inside your project.",
};

// A file of the model's own that is not there. OpenSCAD goes on without it,
// so what fails is the first module or function that was in it.
const MISSING_FILE_TRANSLATION = {
  pattern:
    /Can't (?:open|find) (?:include file|import file|library|file) '"?([^'"]+)"?'/i,
  title: 'Missing File',
  explanation: (match) =>
    `This model needs the file "${match[1]}", which did not come with it.`,
  suggestion:
    'Open the whole project as a folder or a ZIP, or add the file under Companion Files.',
};

const LOOP_TOO_LONG_TRANSLATION = {
  pattern: /too many elements(?: \((\d+)\))?/i,
  title: 'Loop Too Long',
  explanation: (match) =>
    match[1]
      ? `A loop in the model asks for ${Number(match[1]).toLocaleString('en-US')} steps, more than OpenSCAD takes, so it was left out.`
      : 'A loop in the model asks for more steps than OpenSCAD takes, so it was left out.',
  suggestion:
    'Give the loop fewer steps, or a larger step between its start and its end.',
};

// What these failures are called when the cause is one of the two above, or a
// module that calls itself without end: nothing was drawn, or a name was
// not known.
const SYMPTOM_CODES = new Set([
  'UNKNOWN_MODULE',
  'UNKNOWN_FUNCTION',
  'UNDEFINED_VARIABLE',
  'NO_GEOMETRY',
  'EMPTY_GEOMETRY',
  'FILE_NOT_FOUND',
]);
const RECURSION_PATTERN = /Recursion detected/i;

/**
 * The cause the engine's own output names for a failure that is known only by
 * its symptom, or null.
 * @param {string} [code] - The failure's code
 * @param {string} [details] - The engine's output
 * @returns {Object|null} A translation, without its technical text
 */
export function findNamedCause(code, details) {
  if (!SYMPTOM_CODES.has(code) || typeof details !== 'string') return null;
  if (RECURSION_PATTERN.test(details)) return TRANSLATIONS_BY_CODE.RECURSION;
  for (const entry of [MISSING_FILE_TRANSLATION, LOOP_TOO_LONG_TRANSLATION]) {
    const match = entry.pattern.exec(details);
    if (match) return applyPattern(entry, match, details);
  }
  return null;
}

/**
 * Resolve one pattern entry against its match into a translation result.
 * @param {Object} entry - An ERROR_PATTERNS member
 * @param {RegExpMatchArray} match
 * @param {string} technicalError - Kept verbatim for the details section
 * @returns {Object}
 */
function applyPattern(entry, match, technicalError) {
  return {
    title: entry.title,
    explanation:
      typeof entry.explanation === 'function'
        ? entry.explanation(match)
        : entry.explanation,
    suggestion:
      typeof entry.suggestion === 'function'
        ? entry.suggestion(match)
        : entry.suggestion,
    technical: technicalError,
  };
}

/**
 * Common OpenSCAD error patterns and their user-friendly translations
 */
const ERROR_PATTERNS = [
  // Syntax errors
  {
    pattern: /syntax error/i,
    title: 'Code Problem Found',
    explanation: "There's a typo or missing character in the model code.",
    suggestion:
      'Check for missing semicolons, brackets, or parentheses in your OpenSCAD file.',
  },
  {
    pattern: /unexpected token/i,
    title: 'Unexpected Character',
    explanation: 'The model code has a character in an unexpected place.',
    suggestion:
      'Review the code near the line number shown for extra or missing punctuation.',
  },
  {
    pattern: /undefined variable[:\s]+(\w+)/i,
    title: 'Missing Variable',
    explanation: (match) =>
      `The model references a variable called "${match[1]}" that doesn't exist.`,
    suggestion:
      'Make sure all parameter names are spelled correctly and defined before use.',
  },
  {
    pattern: /unknown function[:\s]+(\w+)/i,
    title: 'Unknown Function',
    explanation: (match) =>
      `The model uses a function called "${match[1]}" that OpenSCAD doesn't recognize.`,
    suggestion:
      "This might be from a library that's not enabled. Check the Libraries panel.",
  },

  // Geometry errors
  {
    pattern: /invalid polygon/i,
    title: 'Shape Problem',
    explanation:
      'The model created a shape with invalid geometry (like overlapping edges).',
    suggestion:
      'Try adjusting dimensions to create simpler shapes, or reduce the number of sides.',
  },
  {
    pattern: /non-planar face/i,
    title: 'Geometry Issue',
    explanation:
      "One of the surfaces in the model isn't flat when it should be.",
    suggestion:
      'This can happen with complex extrusions. Try simplifying the shape.',
  },
  {
    pattern: /degenerate/i,
    title: 'Invalid Shape',
    explanation:
      "The current parameter values created a shape that's too thin or has no volume.",
    suggestion:
      'Increase dimension values or change parameters to create a valid 3D shape.',
  },

  // Memory and timeout errors
  {
    pattern: /out of memory|memory limit|allocation failed/i,
    title: 'Model Too Complex',
    explanation: 'This model requires more memory than available.',
    suggestion:
      'Try reducing complexity: lower $fn values, simpler shapes, or fewer operations.',
  },
  {
    pattern: /timeout|timed out|too long/i,
    title: 'Taking Too Long',
    explanation: 'The model is taking too long to generate.',
    suggestion:
      'Reduce $fn values, simplify the model, or try the "Fast" preview quality setting.',
  },
  {
    pattern: /Render cancelled.*hard cancel/i,
    title: 'Render Timed Out',
    explanation:
      'The model took too long to render and was canceled. ' +
      'This often happens with minkowski() or all-edges rounding at high quality.',
    suggestion:
      'Try setting "All-edges rounding radius" to 0 (use side-only rounding instead), ' +
      'lower the $fn value, or reduce the number of rounding operations.',
  },

  // File errors
  {
    pattern: /file not found[:\s]+(.+)/i,
    title: 'Missing File',
    explanation: (match) =>
      `The model needs a file called "${match[1]}" that wasn't found.`,
    suggestion:
      'If using a ZIP file, ensure all referenced files are included.',
  },
  {
    pattern: /cannot open/i,
    title: 'File Access Problem',
    explanation: "OpenSCAD couldn't read one of the required files.",
    suggestion:
      'Try re-uploading the file or check if all included files are present.',
  },

  // Library errors
  //
  // This first entry matches what OpenSCAD actually prints when an
  // angle-bracket library id will not resolve:
  //   WARNING: Can't open include file 'MCAD/boxes.scad', ...
  //   WARNING: Can't open library 'MCAD/boxes.scad'. in file ...
  // The two entries below it match `use <Lib/x.scad>` and
  // `include <Lib/x.scad>`, which is source syntax rather than error text,
  // so they do not fire for this failure; without this entry it would fall
  // through to the generic "Something Went Wrong ... try resetting
  // parameters to defaults", the one thing that is not the cause.
  //
  // A path with no folder in it is a companion file, not a library, and is
  // deliberately left to the patterns below: sending someone to the Libraries
  // panel to find helpers.scad would waste their time.
  MISSING_LIBRARY_TRANSLATION,
  {
    pattern: /use\s+(?:<([^>]+)>|"([^"]+)")/i,
    title: 'Library Required',
    explanation: (match) =>
      `This model needs the "${match[1] || match[2]}" library.`,
    suggestion: 'Enable the required library in the 📚 Libraries panel.',
  },
  {
    pattern: /include\s+(?:<([^>]+)>|"([^"]+)")/i,
    title: 'Missing Include',
    explanation: (match) =>
      `The model includes "${match[1] || match[2]}" which wasn't found.`,
    suggestion:
      'This file might be from an external library. Check the Libraries panel.',
  },

  // CGAL assertion failures. Older builds crashed here on projection() and
  // roof(): openscad-wasm#6, openscad#6582, CGAL#7560.
  {
    pattern: /CGAL assertion|CGAL_assertion|CGAL precondition/i,
    ...ENGINE_CRASH_WORDS.CGAL_ASSERTION,
  },
  // Emscripten abort — unrecoverable WASM crash
  {
    pattern: /Aborted\(|abort\(|Emscripten.*abort/i,
    ...ENGINE_CRASH_WORDS.WASM_ABORT,
  },
  // WASM RuntimeError: unreachable
  {
    pattern: /RuntimeError:\s*unreachable/i,
    ...ENGINE_CRASH_WORDS.WASM_UNREACHABLE,
  },
  // WASM RuntimeError: memory access out of bounds
  {
    pattern: /RuntimeError:\s*memory access out of bounds/i,
    title: 'Memory Access Error',
    explanation:
      'The rendering engine tried to access memory outside its bounds. ' +
      'This can happen with very complex models or certain geometry operations.',
    suggestion:
      'Reduce model complexity (lower $fn), remove minkowski() operations, ' +
      'or simplify boolean operations.',
  },
  // General CGAL errors (non-fatal, complex boolean operations)
  {
    pattern: /CGAL error|cgal|nef/i,
    title: 'Complex Geometry Issue',
    explanation:
      "The model's shapes have geometry that's difficult to process.",
    suggestion:
      'Try simpler parameter values, or avoid very thin walls or sharp angles.',
  },

  // 2D model exported to 3D format — applies to any project producing 2D output
  {
    pattern: /MODEL_IS_2D|not a 3D object|Top level object is a 2D object/i,
    title: '2D Model Detected',
    explanation:
      'Your model produces 2D geometry (using projection() or 2D primitives). ' +
      '2D models cannot be previewed in the 3D viewer.',
    suggestion:
      'To export: select SVG or DXF output format, then click Generate. ' +
      'To preview in 3D: adjust your model parameters to produce 3D geometry.',
  },

  // Render quality errors
  {
    pattern: /\$fn.*value.*(\d+)/i,
    title: 'Quality Setting Issue',
    explanation: (match) =>
      `The $fn value of ${match[1]} might be causing problems.`,
    suggestion:
      'Try a lower $fn value (32-64 is usually sufficient for most models).',
  },

  // Generic parameter errors
  {
    pattern: /parameter.*out of range|value.*too (large|small)/i,
    title: 'Value Out of Range',
    explanation: 'One of the parameter values is outside the acceptable range.',
    suggestion:
      'Check your parameter values and try using values closer to the defaults.',
  },
];

/**
 * Rich translations keyed on the render worker's error codes.
 *
 * The worker classifies raw stderr into { message, code, raw } using
 * src/worker/error-translations.js; passing that code to translateError()
 * resolves the classification directly instead of re-matching the worker's
 * prose against ERROR_PATTERNS, which would downgrade several
 * worker-classified errors to the generic fallback.
 *
 * INTERNAL_ERROR and RENDER_FAILED are deliberately absent: they are
 * catch-all codes whose message text may still match a specific legacy
 * pattern, so they fall through to the regex path.
 */
export const TRANSLATIONS_BY_CODE = {
  SYNTAX_ERROR: {
    title: 'Code Problem Found',
    explanation: "There's a typo or missing character in the model code.",
    suggestion:
      'Check for missing semicolons, brackets, or parentheses in your OpenSCAD file.',
  },
  TIMEOUT: {
    title: 'Taking Too Long',
    explanation: 'The model is taking too long to generate.',
    suggestion:
      'Reduce $fn values, simplify the model, or try the "Fast" preview quality setting.',
  },
  OUT_OF_MEMORY: {
    title: 'Model Too Complex',
    explanation: 'This model requires more memory than available.',
    suggestion:
      'Try reducing complexity: lower $fn values, simpler shapes, or fewer operations.',
  },
  UNKNOWN_MODULE: {
    title: 'Missing Module',
    explanation: 'The model uses a module that could not be found.',
    suggestion:
      'Check include/use statements and enable any required libraries in the Libraries panel.',
  },
  UNKNOWN_FUNCTION: {
    title: 'Unknown Function',
    explanation: "The model uses a function that OpenSCAD doesn't recognize.",
    suggestion:
      "This might be from a library that's not enabled. Check the Libraries panel.",
  },
  UNDEFINED_VARIABLE: {
    title: 'Missing Variable',
    explanation: "The model references a variable that doesn't exist.",
    suggestion:
      'Make sure all parameter names are spelled correctly and defined before use.',
  },
  NON_MANIFOLD_WARNING: {
    title: 'Geometry Warning',
    explanation:
      'The model has geometry issues (non-manifold edges). It may still render but could cause problems for 3D printing.',
    suggestion:
      'Check for overlapping or touching surfaces and adjust dimensions slightly to avoid exact coincidence.',
  },
  NO_GEOMETRY: {
    title: 'No Shapes Found',
    explanation: 'The model does not produce any geometry.',
    suggestion:
      'Make sure the code creates at least one shape (cube, sphere, etc.) and that top-level shapes are not all disabled.',
  },
  EMPTY_GEOMETRY: {
    title: 'Empty Result',
    explanation: 'This parameter combination produces no geometry.',
    suggestion:
      'Check that the selected options are compatible. Some combinations intentionally produce empty output.',
  },
  MODEL_IS_2D: {
    title: '2D Model Detected',
    explanation:
      'Your model produces 2D geometry (using projection() or 2D primitives). ' +
      '2D models cannot be previewed in the 3D viewer.',
    suggestion:
      'To export: select SVG or DXF output format, then click Generate. ' +
      'To preview in 3D: adjust your model parameters to produce 3D geometry.',
  },
  MODEL_NOT_2D: {
    title: '2D Output Required',
    explanation: MODEL_NOT_2D_EXPLANATION,
    suggestion: MODEL_NOT_2D_SUGGESTION,
  },
  UNSUPPORTED_CONFIG: {
    title: 'Unsupported Option Combination',
    explanation: 'This combination of options is not supported by the model.',
    suggestion:
      'Check the "generate" setting and related options for conflicting choices.',
  },
  FILE_NOT_FOUND: {
    title: 'Missing File',
    explanation: 'A file referenced by the model could not be found.',
    suggestion:
      'Check include/use paths and file names. If using a ZIP project, ensure all referenced files are included.',
  },
  RECURSION: {
    title: 'Model Too Deep',
    explanation:
      'The model repeats a module or function inside itself more times than this browser can follow.',
    suggestion:
      'Try a smaller value for the setting that sets how many times it repeats. Desktop OpenSCAD can go deeper.',
  },
  ENGINE_OUT_OF_ROOM: {
    title: 'Engine Ran Out of Room',
    explanation:
      'The browser engine ran out of room while building the model. The most common cause is a module or function that repeats inside itself many times.',
    suggestion:
      'Try a smaller value for the setting that sets how many times it repeats. Desktop OpenSCAD can go deeper.',
  },
  ...ENGINE_CRASH_WORDS,
  ENGINE_RESTART_FAILED: {
    title: 'Engine Stopped',
    explanation: 'The OpenSCAD engine stopped and could not start again.',
    suggestion:
      'Change a value or press Preview to try again. If it still fails, reload the page.',
  },
  WASM_OOB: {
    title: 'Memory Access Error',
    explanation:
      'The rendering engine tried to access memory outside its bounds. ' +
      'This can happen with very complex models or certain geometry operations.',
    suggestion:
      'Reduce model complexity (lower $fn), remove minkowski() operations, ' +
      'or simplify boolean operations.',
  },
};

// The render controller's own stop at the time limit means what the worker's
// TIMEOUT means, and is told the same way.
TRANSLATIONS_BY_CODE.RENDER_TIMEOUT = TRANSLATIONS_BY_CODE.TIMEOUT;

/**
 * The first "ERROR:" line the engine wrote, without its level word. A run
 * that fails says it with its own announcement, so the message panels leave
 * error lines unsaid.
 * @param {*} details - The failure's engine output
 * @returns {string|null}
 */
export function engineErrorLine(details) {
  return /\bERROR:\s*([^\n]+)/.exec(String(details || ''))?.[1]?.trim() || null;
}

/**
 * The status line, and the announcement, for a preview that failed.
 * @param {Error} error - The failure, with the code the pipeline gave it
 * @returns {string}
 */
export function previewFailureSentence(error) {
  if (partDidNotLoad(error)) return partNotLoaded(NOT_DONE.preview);
  if (error?.code === 'RENDER_TIMEOUT' && error.timeoutSeconds) {
    return (
      `Preview stopped: it took longer than ${error.timeoutSeconds} seconds. ` +
      'Try a simpler setting, then change a value to preview again.'
    );
  }
  const friendly = translateError(error?.message || String(error), {
    code: error?.code,
    details: error?.details,
  });
  // A title alone cannot tell the person that the next change starts the
  // engine again.
  if (error?.code === 'ENGINE_RESTART_FAILED') {
    return `Preview failed: ${friendly.title}. ${friendly.suggestion}`;
  }
  // The engine's own first error line, where it gave one: the title alone
  // left the error itself to be found on screen.
  const engineLine = engineErrorLine(error?.details);
  return engineLine
    ? `Preview failed: ${friendly.title}. ${engineLine}`
    : `Preview failed: ${friendly.title}`;
}

/**
 * Default fallback for unknown errors
 */
const DEFAULT_ERROR = {
  title: 'Something Went Wrong',
  explanation: "The model couldn't be generated due to an unexpected error.",
  suggestion:
    'Try resetting parameters to defaults, or try a simpler model first.',
};

/**
 * Translate a technical error message to user-friendly language.
 *
 * When the error carries a worker classification code, the rich
 * TRANSLATIONS_BY_CODE entry wins; the legacy regex path over the message
 * text remains the fallback for uncoded errors and catch-all codes.
 *
 * @param {string} technicalError - The raw error message from OpenSCAD
 * @param {Object} [options]
 * @param {string} [options.code] - Worker error code (error.code from the
 *   render pipeline)
 * @returns {Object} User-friendly error object with title, explanation, suggestion
 */
export function translateError(technicalError, { code, details } = {}) {
  // A named library beats any code the worker assigned. The worker classifies
  // this failure as "unknown module", which is the symptom; the library that
  // never loaded is the cause, and only the raw output still names it.
  for (const candidate of [technicalError, details]) {
    if (typeof candidate !== 'string' || !candidate) continue;
    const libraryMatch = MISSING_LIBRARY_PATTERN.exec(candidate);
    if (libraryMatch) {
      return applyPattern(
        MISSING_LIBRARY_TRANSLATION,
        libraryMatch,
        technicalError
      );
    }
    // The same for a module the engine knows but does not switch on.
    const experimentalMatch = EXPERIMENTAL_MODULE_PATTERN.exec(candidate);
    if (experimentalMatch) {
      return applyPattern(
        EXPERIMENTAL_MODULE_TRANSLATION,
        experimentalMatch,
        technicalError
      );
    }
  }

  const known = findNamedCause(code, details) || TRANSLATIONS_BY_CODE[code];
  if (known) {
    return {
      ...known,
      technical:
        typeof technicalError === 'string' && technicalError
          ? technicalError
          : 'No error details available',
    };
  }

  if (!technicalError || typeof technicalError !== 'string') {
    return {
      ...DEFAULT_ERROR,
      technical: technicalError || 'No error details available',
    };
  }

  // Try to match against known patterns.
  //
  // The raw OpenSCAD output is searched as well as the message, because the
  // worker classifies errors before the main thread ever sees them: a missing
  // library is reported as "Ignoring unknown module", which the worker turns
  // into prose that no longer contains the failing path, so the message
  // alone cannot name the specific cause.
  const haystacks = [technicalError];
  if (typeof details === 'string' && details) haystacks.push(details);

  for (const haystack of haystacks) {
    for (const entry of ERROR_PATTERNS) {
      const match = haystack.match(entry.pattern);
      if (match) {
        return applyPattern(entry, match, technicalError);
      }
    }
  }

  // No pattern matched, return default with technical details
  return {
    ...DEFAULT_ERROR,
    technical: technicalError,
  };
}

/**
 * The engine's own error and warning lines, the first few.
 * @param {*} details - The failure's engine output
 * @returns {string}
 */
function engineLines(details) {
  return String(details || '')
    .split('\n')
    .filter((line) => /\b(?:ERROR|WARNING):/.test(line))
    .slice(0, 8)
    .join('\n');
}

/**
 * A failure's full explanation: what happened, what to try, and the engine's
 * own lines. Shown under a failed preview, whose sentence is already said,
 * so it is no live region there.
 * @param {string} technicalError - The raw error message
 * @param {{code?: string, details?: string, live?: boolean}} [options]
 * @returns {HTMLElement} The error display element
 */
export function createFriendlyErrorDisplay(
  technicalError,
  { code, details: engineOutput, live = true } = {}
) {
  const error = translateError(technicalError, { code, details: engineOutput });
  error.technical = engineLines(engineOutput) || error.technical;

  const container = document.createElement('div');
  container.className = 'error-message-friendly';
  if (live) {
    container.setAttribute('role', 'alert');
    container.setAttribute('aria-live', 'assertive');
  }

  // Title with icon (built via DOM to avoid innerHTML XSS risk)
  const title = document.createElement('h3');
  title.className = 'error-title';
  const titleIcon = document.createElement('span');
  titleIcon.setAttribute('aria-hidden', 'true');
  titleIcon.textContent = '⚠️';
  title.appendChild(titleIcon);
  title.appendChild(document.createTextNode(' ' + error.title));
  container.appendChild(title);

  // Plain language explanation
  const explanation = document.createElement('p');
  explanation.className = 'error-explanation';
  explanation.textContent = error.explanation;
  container.appendChild(explanation);

  // Helpful suggestion (built via DOM to avoid innerHTML XSS risk)
  const suggestion = document.createElement('p');
  suggestion.className = 'error-suggestion';
  const suggestionLabel = document.createElement('strong');
  suggestionLabel.textContent = 'What to try:';
  suggestion.appendChild(suggestionLabel);
  suggestion.appendChild(document.createTextNode(' ' + error.suggestion));
  container.appendChild(suggestion);

  // Technical details (collapsed by default)
  if (error.technical) {
    const details = document.createElement('details');
    details.className = 'error-details-toggle';

    const summary = document.createElement('summary');
    summary.textContent = 'Show technical details';
    details.appendChild(summary);

    const technical = document.createElement('pre');
    technical.className = 'error-technical';
    technical.textContent = error.technical;
    details.appendChild(technical);

    container.appendChild(details);
  }

  return container;
}

/**
 * Display a friendly error in a container
 * @param {string} technicalError - The raw error message
 * @param {HTMLElement} container - Container to display the error in
 */
export function showFriendlyError(technicalError, container) {
  if (!container) return;

  const errorDisplay = createFriendlyErrorDisplay(technicalError);
  container.innerHTML = '';
  container.appendChild(errorDisplay);
  container.classList.remove('hidden');

  // Announce to screen readers via assertive region
  const error = translateError(technicalError);
  announceError(`Error: ${error.title}. ${error.explanation}`);
}

/**
 * Clear a friendly error display
 * @param {HTMLElement} container - Container to clear
 */
export function clearFriendlyError(container) {
  if (!container) return;
  container.innerHTML = '';
  container.classList.add('hidden');
}

// ---------------------------------------------------------------------------
// Tiered error display: modal (critical) + toast (informational)
// ---------------------------------------------------------------------------

let _modalIdCounter = 0;

/**
 * The failures that may be the engine's own fault rather than the model's:
 * an assertion inside CGAL, the WebAssembly runtime stopping, the engine
 * failing to start or to restart. A model that is too deep, too slow, too
 * big or simply wrong is not on the list: another engine would not help.
 */
const ENGINE_FAULT_CODES = new Set([
  'CGAL_ASSERTION',
  'WASM_ABORT',
  'WASM_UNREACHABLE',
  'WASM_OOB',
  'INTERNAL_ERROR',
  'ENGINE_OUT_OF_ROOM',
  'WASM_DOUBLE_INVOKE',
  'ENGINE_RESTART_FAILED',
  'INIT_FAILED',
  'ENGINE_COPY_MISMATCH',
]);

/**
 * @param {string} [code] - a failure's code
 * @returns {boolean} Whether another engine might not fail the same way
 */
export function isEngineFault(code) {
  return ENGINE_FAULT_CODES.has(code);
}

/**
 * Show a modal error dialog for critical errors that block workflow.
 * Uses role="alertdialog" with focus trap and keyboard dismissal.
 * @param {Object} options
 * @param {string} options.title - Error title
 * @param {string} options.message - Error explanation
 * @param {string} [options.suggestion] - What the user can try
 * @param {string} [options.technical] - Technical details (collapsible)
 * @param {string} [options.extra] - one more paragraph, after the suggestion
 * @param {Array<{label: string, primary?: boolean, focus?: boolean, onClick: Function}>} [options.actions]
 *   - buttons in place of OK; each closes the dialog, then runs its onClick.
 *   `focus` names the button focus starts on (the least risky one).
 * @param {HTMLElement|(() => HTMLElement|null)} [options.returnFocus] - where
 *   focus goes on closing if the control that had it is gone or hidden by
 *   then (a render's Cancel button)
 * @returns {Promise<void>} Resolves when the user dismisses the dialog
 */
export function showErrorModal({
  title,
  message,
  suggestion,
  technical,
  extra,
  actions,
  returnFocus,
}) {
  return new Promise((resolve) => {
    const opener = document.activeElement;
    const id = `error-modal-${++_modalIdCounter}`;
    const titleId = `${id}-title`;
    const descId = `${id}-desc`;

    const overlay = document.createElement('div');
    overlay.className = 'friendly-error-modal';
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', titleId);
    overlay.setAttribute('aria-describedby', descId);
    overlay.dataset.testid = 'friendly-error-modal';

    const content = document.createElement('div');
    content.className = 'friendly-error-modal-content';
    overlay.appendChild(content);

    // Header
    const header = document.createElement('div');
    header.className = 'friendly-error-modal-header';
    content.appendChild(header);

    const titleEl = document.createElement('h3');
    titleEl.id = titleId;
    titleEl.className = 'friendly-error-modal-title';
    const iconSpan = document.createElement('span');
    iconSpan.setAttribute('aria-hidden', 'true');
    iconSpan.textContent = '\u26A0\uFE0F';
    titleEl.appendChild(iconSpan);
    titleEl.appendChild(document.createTextNode(' ' + title));
    header.appendChild(titleEl);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'friendly-error-modal-close';
    closeBtn.setAttribute('aria-label', 'Close error dialog');
    closeBtn.textContent = '\u00D7';
    header.appendChild(closeBtn);

    // Body
    const body = document.createElement('div');
    body.className = 'friendly-error-modal-body';
    body.id = descId;
    content.appendChild(body);

    const messageEl = document.createElement('p');
    messageEl.className = 'error-explanation';
    messageEl.textContent = message;
    body.appendChild(messageEl);

    if (suggestion) {
      const suggEl = document.createElement('p');
      suggEl.className = 'error-suggestion';
      const strong = document.createElement('strong');
      strong.textContent = 'What to try:';
      suggEl.appendChild(strong);
      suggEl.appendChild(document.createTextNode(' ' + suggestion));
      body.appendChild(suggEl);
    }

    if (extra) {
      const extraEl = document.createElement('p');
      extraEl.className = 'error-offer';
      extraEl.textContent = extra;
      body.appendChild(extraEl);
    }

    if (technical) {
      const details = document.createElement('details');
      details.className = 'error-details-toggle';
      const summary = document.createElement('summary');
      summary.textContent = 'Show technical details';
      details.appendChild(summary);
      const pre = document.createElement('pre');
      pre.className = 'error-technical';
      pre.textContent = technical;
      details.appendChild(pre);
      body.appendChild(details);
    }

    // Footer
    const footer = document.createElement('div');
    footer.className = 'friendly-error-modal-footer';
    content.appendChild(footer);

    const trap = createFocusTrap(overlay, { onEscape: () => cleanup() });

    // Closed, focus goes back where the person was, never to the page body,
    // where a keyboard or screen reader user loses their place.
    const cleanup = () => {
      trap.deactivate();
      overlay.remove();
      [
        opener,
        typeof returnFocus === 'function' ? returnFocus() : returnFocus,
        document.getElementById('main-content'),
      ]
        .find(canTakeFocusBack)
        ?.focus();
      resolve();
    };

    // The offered actions stand in for OK: one of them already says "not
    // now", and a second way to say it would only be noise.
    let firstFocus = null;
    if (actions?.length) {
      // A longer list reads as one choice per line: side by side, the
      // labels wrap into narrow columns.
      if (actions.length > 2) {
        footer.classList.add('friendly-error-modal-footer--stacked');
      }
      for (const action of actions) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = action.primary
          ? 'btn btn-primary'
          : 'btn btn-secondary';
        button.textContent = action.label;
        button.addEventListener('click', () => {
          cleanup();
          action.onClick?.();
        });
        footer.appendChild(button);
        if (action.focus) firstFocus = button;
      }
      firstFocus ??= footer.querySelector('button');
    } else {
      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'btn btn-primary';
      okBtn.textContent = 'OK';
      footer.appendChild(okBtn);
      okBtn.addEventListener('click', cleanup);
      firstFocus = okBtn;
    }

    closeBtn.addEventListener('click', cleanup);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) cleanup();
    });

    // Nothing goes to a live region: a screen reader reads the dialog's name
    // and words as focus moves into it, and a second telling is a repeat.
    document.body.appendChild(overlay);
    firstFocus.focus();
    trap.activate({ initialFocus: firstFocus });
  });
}

function _getToastContainer() {
  let container = document.getElementById('error-toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'error-toast-container';
    container.className = 'error-toast-container';
    document.body.appendChild(container);
  }
  return container;
}

/**
 * Show a toast notification for non-blocking informational errors.
 * Auto-dismisses after the specified duration.
 * A11Y: its role="alert" is what a screen reader says. Announcing the same
 * words as well had every message read twice.
 * @param {Object} options
 * @param {string} options.title - Toast title
 * @param {string} options.message - Toast message
 * @param {number} [options.duration=8000] - Auto-dismiss delay in ms (0 = no auto-dismiss)
 */
export function showErrorToast(options) {
  showToast({ ...options, kind: 'error' });
}

const TOAST_ICONS = { error: '\u26A0\uFE0F', success: '\u2713', info: 'i' };

/**
 * The same notice for news that is not an error: its own mark and color, and
 * a polite announcement in place of the alert.
 * @param {Object} options - As showErrorToast() takes them, and:
 * @param {'success'|'info'|'error'} options.kind
 */
export function showToast({ kind, title, message, duration = 8000 }) {
  const container = _getToastContainer();

  const toast = document.createElement('div');
  toast.className = 'error-toast';
  if (kind === 'error') {
    toast.setAttribute('role', 'alert');
  } else {
    toast.classList.add(`toast-${kind}`);
    announceImmediate([title, message].filter(Boolean).join('. '));
  }

  const icon = document.createElement('span');
  icon.className = 'error-toast-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = TOAST_ICONS[kind];
  toast.appendChild(icon);

  const textWrap = document.createElement('div');
  textWrap.className = 'error-toast-text';
  toast.appendChild(textWrap);

  if (title) {
    const titleEl = document.createElement('strong');
    titleEl.className = 'error-toast-title';
    titleEl.textContent = title;
    textWrap.appendChild(titleEl);
  }

  const msgEl = document.createElement('span');
  msgEl.className = 'error-toast-message';
  msgEl.textContent = message;
  textWrap.appendChild(msgEl);

  const dismissBtn = document.createElement('button');
  dismissBtn.type = 'button';
  dismissBtn.className = 'error-toast-dismiss';
  dismissBtn.setAttribute('aria-label', 'Dismiss notification');
  dismissBtn.textContent = '\u00D7';
  toast.appendChild(dismissBtn);

  let timeoutId = null;
  const dismiss = () => {
    if (timeoutId) clearTimeout(timeoutId);
    toast.classList.add('error-toast-exit');
    toast.addEventListener('animationend', () => toast.remove(), {
      once: true,
    });
    setTimeout(() => {
      if (toast.parentNode) toast.remove();
    }, 400);
  };

  dismissBtn.addEventListener('click', dismiss);
  container.appendChild(toast);

  if (duration > 0) {
    timeoutId = setTimeout(dismiss, duration);
  }
}
