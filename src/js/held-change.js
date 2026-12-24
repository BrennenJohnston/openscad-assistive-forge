/**
 * Whether a control's change belongs to the one before it: a slider being
 * dragged, or a key held down, passes many values on the way to the one the
 * person wants, and Undo should take them back to where they began.
 *
 * @license GPL-3.0-or-later
 */

/** The controls changed since the press began; null when nothing is held. */
let changedInPress = null;

const watched = new WeakSet();

function begin(event) {
  if (event.repeat) return;
  changedInPress = new Set();
}

function end() {
  changedInPress = null;
}

/**
 * Follow the presses on the controls in a container. Asking again for the
 * same container changes nothing.
 * @param {HTMLElement} container
 */
export function watchPresses(container) {
  if (watched.has(container)) return;
  watched.add(container);
  for (const type of ['pointerdown', 'touchstart', 'keydown']) {
    container.addEventListener(type, begin, { capture: true, passive: true });
  }
  container.addEventListener('focusout', end);
  // A drag may end anywhere on the page.
  const page = container.ownerDocument;
  for (const type of ['pointerup', 'touchend', 'touchcancel', 'keyup']) {
    page.addEventListener(type, end, { capture: true, passive: true });
  }
}

/**
 * Call once per change, as it is made.
 * @param {string} name - The parameter
 * @returns {boolean} True for a further value of the same press
 */
export function continuesPress(name) {
  if (!changedInPress) return false;
  if (changedInPress.has(name)) return true;
  changedInPress.add(name);
  return false;
}
