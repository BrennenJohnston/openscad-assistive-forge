/**
 * How high the braille dots rise, beside the two settings that make it up.
 * Each has a range of its own and the model allows only part of what they add
 * up to, so the sum and what is allowed stand under both. The settings keep
 * their ranges, and the model still has the last word.
 *
 * @license GPL-3.0-or-later
 */

import { stateManager } from './state.js';

/**
 * As the braille models have it: `DOT_FACE_EMBED` and `ADA_DOT_HEIGHT_MM` in
 * each .scad file. tests/unit/braille-dot-height.test.js holds the two
 * together.
 */
export const DOT_HEIGHT = Object.freeze({
  parts: Object.freeze(['rounded_dot_base_height', 'rounded_dot_dome_height']),
  sunkMm: 0.02,
  allowedMm: Object.freeze([0.635, 0.9]),
});

/**
 * @param {Object} parameters
 * @returns {{text: string, allowed: boolean}|null} null when the design does
 *   not have both settings
 */
export function dotHeightNote(parameters) {
  const heights = DOT_HEIGHT.parts.map((name) =>
    parseFloat(parameters?.[name])
  );
  if (!heights.every(Number.isFinite)) return null;
  const [min, max] = DOT_HEIGHT.allowedMm;
  // Rounded past the smallest step, so 0.45 + 0.45 is not 0.9000000000000001.
  const rise = Number((heights[0] + heights[1] - DOT_HEIGHT.sunkMm).toFixed(3));
  const allowed = rise >= min && rise <= max;
  const verdict = allowed ? '' : rise < min ? ', too low' : ', too high';
  return {
    text: `The dots rise ${rise} mm${verdict}. ${min} to ${max} mm is allowed.`,
    allowed,
  };
}

const NOTE_CLASS = 'param-total-note';

function write(container) {
  const note = dotHeightNote(stateManager.getState().parameters);
  for (const name of DOT_HEIGHT.parts) {
    const control = container.querySelector(
      `.param-control[data-param-name="${name}"]`
    );
    if (!control) continue;
    let line = control.querySelector(`.${NOTE_CLASS}`);
    if (!note) {
      line?.remove();
      continue;
    }
    if (!line) {
      line = document.createElement('p');
      line.className = NOTE_CLASS;
      line.id = `param-${name}-total`;
      control.appendChild(line);
      for (const box of control.querySelectorAll('input')) {
        const ids = (box.getAttribute('aria-describedby') || '')
          .split(' ')
          .filter(Boolean);
        box.setAttribute('aria-describedby', [...ids, line.id].join(' '));
      }
    }
    if (line.textContent !== note.text) line.textContent = note.text;
    line.classList.toggle('is-refused', !note.allowed);
  }
}

/**
 * Keep the lines there and true for as long as the braille panel is mounted.
 * @param {HTMLElement|null} [container] - The Customizer's settings
 * @returns {() => void} Stops it
 */
export function watchDotHeight(
  container = document.getElementById('parametersContainer')
) {
  if (!container) return () => {};
  const unsubscribe = stateManager.subscribe(() => write(container));
  // The Customizer is built again for a preset or another detail level.
  const rebuilt = new MutationObserver(() => write(container));
  rebuilt.observe(container, { childList: true });
  write(container);
  return () => {
    unsubscribe();
    rebuilt.disconnect();
  };
}
