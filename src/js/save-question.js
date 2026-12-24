/**
 * When "Save this file for quick access?" is asked: once for each file, after
 * its first good drawing. A file with a mistake is not worth keeping yet, and
 * a question over the error would hide what there is to read.
 *
 * @license GPL-3.0-or-later
 */

import { modalOpen, waitForNoModal } from './modal-wait.js';

/** Sent when the preview shows the model as it is set now. */
export const DRAWN_EVENT = 'forge:preview-current';
/** Sent when a drawing failed, or was canceled with nothing to show. */
export const NOT_DRAWN_EVENT = 'forge:preview-failed';

let toCome = null;

/**
 * A file that will be asked about is opening. What would open or be said
 * under the question waits for it: see waitForClearPage().
 * @returns {(result?: *) => void} To call with what the question ended in, or
 *   with nothing once it is known that none comes now
 */
export function expectSaveQuestion() {
  let settle;
  const mine = new Promise((resolve) => {
    settle = resolve;
  });
  toCome = mine;
  mine.then(() => {
    if (toCome === mine) toCome = null;
  });
  return settle;
}

/** Whether the question may still open by itself, or is open. */
export function saveQuestionToCome() {
  return toCome !== null;
}

/**
 * Resolves once no save question is to come and no dialog stands in front of
 * the page.
 * @returns {Promise<boolean>} See waitForNoModal()
 */
export async function waitForClearPage() {
  await toCome;
  return waitForNoModal();
}

/**
 * @param {Object} deps
 * @param {() => Promise<*>} deps.ask - Opens the question.
 * @param {() => boolean} deps.wanted - Whether the file is still open and not
 *   saved yet.
 * @param {() => boolean} deps.atWork - Whether something in it was changed. A
 *   dialog that opens then would take the keys of whoever is typing.
 * @param {boolean} deps.drawing - Whether the first drawing is on its way. If
 *   not (Automatic preview is off), nothing has to wait for the question.
 * @param {Window} [deps.win]
 * @returns {{settled: Promise<*>, drop: () => void}} `settled` gives what the
 *   question ended in, or null as soon as it is known that none comes now. A
 *   file that is repaired and then draws is still asked about.
 */
export function askOnceDrawn({ ask, wanted, atWork, drawing, win = window }) {
  let settle;
  const settled = new Promise((resolve) => {
    settle = resolve;
  });
  let typed = false;
  const onInput = (event) => {
    if (event.isTrusted) typed = true;
  };
  const onNotDrawn = () => settle(null);

  const stop = () => {
    win.removeEventListener(DRAWN_EVENT, onDrawn);
    win.removeEventListener(NOT_DRAWN_EVENT, onNotDrawn);
    win.document.removeEventListener('input', onInput, true);
  };
  const drop = () => {
    stop();
    settle(null);
  };
  const timely = () => wanted() && !typed && !atWork();

  async function onDrawn() {
    win.removeEventListener(DRAWN_EVENT, onDrawn);
    if (timely() && modalOpen(win.document)) {
      await waitForNoModal({ document: win.document });
    }
    const asking = timely();
    stop();
    settle(asking ? ask() : null);
  }

  win.addEventListener(DRAWN_EVENT, onDrawn);
  win.addEventListener(NOT_DRAWN_EVENT, onNotDrawn);
  win.document.addEventListener('input', onInput, true);
  if (!drawing) settle(null);
  return { settled, drop };
}
