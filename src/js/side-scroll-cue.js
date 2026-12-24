/**
 * Says which way a row that scrolls sideways has more: `data-more` holds
 * "start", "end" or both, and the stylesheet draws an arrow at that edge. A
 * phone hides its scrollbars, so without the arrow a button past the edge
 * leaves no sign of itself.
 * @license GPL-3.0-or-later
 * @param {HTMLElement} row - The box that scrolls
 */
export function watchSideScroll(row) {
  const mark = () => {
    const past = row.scrollWidth - row.clientWidth;
    const at = Math.abs(row.scrollLeft);
    const more = [at > 1 && 'start', at < past - 1 && 'end']
      .filter(Boolean)
      .join(' ');
    if (more) row.dataset.more = more;
    else delete row.dataset.more;
  };
  row.addEventListener('scroll', mark, { passive: true });
  if (typeof ResizeObserver !== 'function') return;
  // The row's own size, and its contents': a button that appears lengthens
  // the row without resizing it.
  const sizes = new ResizeObserver(mark);
  sizes.observe(row);
  for (const child of row.children) sizes.observe(child);
}
