/**
 * Whether a modal dialog stands in front of the page, and a wait until none
 * does. Something said or opened under one would be cut off or go unseen.
 *
 * @license GPL-3.0-or-later
 */

/**
 * Whether a modal dialog stands in front of the page right now.
 * @param {Document} doc
 * @returns {boolean}
 */
export function modalOpen(doc = globalThis.document) {
  // The modal manager makes the app inert while one of its dialogs is up.
  const app = doc.getElementById('app');
  if (app && app.inert) return true;
  // Dialogs the page keeps in the DOM but hides by style are not open: a
  // hidden element has no client rectangles.
  return Array.from(
    // A tour's card is one too, also on a step that leads out of it.
    doc.querySelectorAll('[role="dialog"][aria-modal="true"], .tutorial-panel')
  ).some((el) => {
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
    if (typeof el.getClientRects === 'function') {
      return el.getClientRects().length > 0;
    }
    return true;
  });
}

/**
 * Wait until no modal dialog is open, and has been closed for a moment. An
 * example opened from a link raises "Save this file for quick access?" right
 * after it loads; a drawing delivered under that prompt would open the editor
 * behind an inert page, where it can neither take focus nor say it opened.
 * The settle time covers the gap between the controls appearing and the
 * prompt following them.
 *
 * @param {{document?: Document, settleMs?: number, timeoutMs?: number, intervalMs?: number}} [options]
 * @returns {Promise<boolean>} true when the page is clear, false on timeout
 */
export function waitForNoModal({
  document: doc = globalThis.document,
  settleMs = 600,
  timeoutMs = 600_000,
  intervalMs = 150,
} = {}) {
  const started = Date.now();
  return new Promise((resolve) => {
    let clearSince = null;
    const look = () => {
      const now = Date.now();
      if (modalOpen(doc)) {
        clearSince = null;
      } else if (clearSince === null) {
        clearSince = now;
      } else if (now - clearSince >= settleMs) {
        resolve(true);
        return;
      }
      if (now - started >= timeoutMs) {
        resolve(false);
        return;
      }
      setTimeout(look, intervalMs);
    };
    look();
  });
}
