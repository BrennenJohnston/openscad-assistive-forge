/**
 * A list of rows with controls in them, which Tab enters once.
 *
 * One row at a time has a place in the Tab order, and its controls after it;
 * Up, Down, Home and End go from row to row. With every row and every control
 * in the Tab order, seven shapes took 21 presses to get past.
 *
 * The rows stay list items, and the other rows stay in the accessibility
 * tree, so reading by line, touch and voice find every control. The list
 * itself can take focus from a script: NVDA leaves its reading mode on a
 * focused list item, and hands it the arrow keys, only in such a list.
 *
 * @license GPL-3.0-or-later
 */

const CONTROLS = 'button, input, select, textarea, a[href]';

/**
 * @param {HTMLElement} list
 * @param {object} options
 * @param {string} options.rowSelector
 * @param {() => HTMLElement|null} [options.firstRow] - The row Tab goes to
 *   before a person has been on one; the first row without it
 */
export function createOneStopList(list, { rowSelector, firstRow }) {
  let current = null;
  let place = 0;

  const allRows = () => [...list.querySelectorAll(rowSelector)];
  const shownRows = () => allRows().filter((row) => !row.hidden);

  function setInTabOrder(row, isIn) {
    row.tabIndex = isIn ? 0 : -1;
    for (const control of row.querySelectorAll(CONTROLS)) {
      if (isIn) control.removeAttribute('tabindex');
      else control.tabIndex = -1;
    }
  }

  /** Make this the row Tab goes to. */
  function goTo(row) {
    if (!row || !list.contains(row) || row.hidden) return;
    if (current && current !== row) setInTabOrder(current, false);
    current = row;
    place = shownRows().indexOf(row);
    setInTabOrder(row, true);
  }

  /**
   * Every row's place in the Tab order, after rows or controls came or went.
   * A row that is gone hands its place to the one where it was.
   */
  function refresh() {
    const shown = shownRows();
    if (!shown.includes(current)) {
      const wasOnOne = current !== null;
      const first = wasOnOne ? null : firstRow?.();
      current = shown.includes(first)
        ? first
        : (shown[Math.min(place, shown.length - 1)] ?? null);
    }
    place = Math.max(shown.indexOf(current), 0);
    for (const row of allRows()) setInTabOrder(row, row === current);
  }

  /** Another drawing: the way in is the first row again. */
  function restart() {
    current = null;
    place = 0;
    refresh();
  }

  function handleFocusin(event) {
    const row = event.target.closest?.(rowSelector);
    if (row && row !== current) goTo(row);
  }

  function handleKeydown(event) {
    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) {
      return;
    }
    // Inside a control the arrow keys belong to the control.
    if (!event.target.matches?.(rowSelector)) return;
    const shown = shownRows();
    const at = shown.indexOf(event.target);
    const to = {
      ArrowDown: Math.min(at + 1, shown.length - 1),
      ArrowUp: Math.max(at - 1, 0),
      Home: 0,
      End: shown.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    shown[to].focus();
  }

  list.tabIndex = -1;
  list.addEventListener('focusin', handleFocusin);
  list.addEventListener('keydown', handleKeydown);
  // Hosts add controls to the rows, and hide rows, on their own time.
  const watch = new MutationObserver(refresh);
  watch.observe(list, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['hidden'],
  });

  return { goTo, refresh, restart };
}
