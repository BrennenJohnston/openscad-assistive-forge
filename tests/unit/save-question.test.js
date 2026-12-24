/**
 * "Save this file for quick access?" comes once for a file, after its first
 * good drawing, and never over somebody's work.
 *
 * @license GPL-3.0-or-later
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  askOnceDrawn,
  DRAWN_EVENT,
  NOT_DRAWN_EVENT,
} from '../../src/js/save-question.js';

const drawn = () => window.dispatchEvent(new CustomEvent(DRAWN_EVENT));
const notDrawn = () => window.dispatchEvent(new CustomEvent(NOT_DRAWN_EVENT));
/** What a promise has come to by now, or "waiting". */
const soFar = (promise) =>
  Promise.race([promise, new Promise((r) => setTimeout(r, 0, 'waiting'))]);

describe('when the save question is asked', () => {
  let ask;
  let question;
  const start = (deps = {}) => {
    question = askOnceDrawn({
      ask,
      wanted: () => true,
      atWork: () => false,
      drawing: true,
      ...deps,
    });
    return question;
  };

  beforeEach(() => {
    ask = vi.fn(async () => ({ saved: true }));
  });

  afterEach(() => {
    question?.drop();
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('waits for the first good drawing, then asks once', async () => {
    const { settled } = start();
    expect(await soFar(settled)).toBe('waiting');
    expect(ask).not.toHaveBeenCalled();
    drawn();
    expect(await settled).toEqual({ saved: true });
    drawn();
    await soFar(settled);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('does not ask over a failed drawing, and asks once the file draws', async () => {
    const { settled } = start();
    notDrawn();
    expect(await settled).toBeNull();
    expect(ask).not.toHaveBeenCalled();
    drawn();
    await soFar(settled);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['something was changed', { atWork: () => true }],
    ['the file was closed or saved', { wanted: () => false }],
  ])('does not ask when %s', async (_why, deps) => {
    const { settled } = start(deps);
    drawn();
    expect(await settled).toBeNull();
    expect(ask).not.toHaveBeenCalled();
  });

  it('does not ask somebody who is typing', async () => {
    const heard = vi.spyOn(document, 'addEventListener');
    const { settled } = start();
    const onInput = heard.mock.calls.find(([type]) => type === 'input')[1];
    onInput({ isTrusted: true });
    drawn();
    expect(await settled).toBeNull();
    expect(ask).not.toHaveBeenCalled();
    heard.mockRestore();
  });

  it('holds nothing up when no drawing is on its way, and still asks after one', async () => {
    const { settled } = start({ drawing: false });
    expect(await settled).toBeNull();
    drawn();
    await soFar(settled);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('waits behind an open dialog', async () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div role="dialog" aria-modal="true"></div>';
    const dialog = document.querySelector('[role="dialog"]');
    vi.spyOn(dialog, 'getClientRects').mockReturnValue([{}]);
    start();
    drawn();
    await vi.advanceTimersByTimeAsync(5000);
    expect(ask).not.toHaveBeenCalled();
    dialog.remove();
    await vi.advanceTimersByTimeAsync(2000);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('is dropped when another file opens', async () => {
    const { settled, drop } = start();
    drop();
    expect(await settled).toBeNull();
    drawn();
    await soFar(settled);
    expect(ask).not.toHaveBeenCalled();
  });
});
