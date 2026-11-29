/**
 * Clear of the messages bar. On the charm host the collapsed OpenSCAD
 * Messages bar lies over the foot of the preview a picture stands in (the
 * drawing editor, the tactile map's review map). The surface keeps a band at
 * its foot as tall as the bar's overlap while the bar is over it
 * (--drawing-editor-foot, read by the stylesheet), so what it shows ends
 * above the bar. Measured from the bar's own box, so a bar that is not there,
 * or not over this surface (the standalone door), costs nothing.
 *
 * @param {HTMLElement} root - the surface that keeps the band
 * @returns {{ sync: () => void, watch: () => void, unwatch: () => void }}
 */
export function createFootWatch(root) {
  let observer = null;
  function sync() {
    const bar = document.querySelector('#echoDrawer .echo-drawer-toggle');
    let foot = 0;
    if (bar && typeof bar.getBoundingClientRect === 'function') {
      const b = bar.getBoundingClientRect();
      const r = root.getBoundingClientRect();
      const over =
        b.height > 0 &&
        b.left < r.right &&
        b.right > r.left &&
        b.top < r.bottom &&
        b.bottom > r.top;
      if (over) foot = Math.round(Math.min(b.height, r.bottom - b.top));
    }
    root.style.setProperty('--drawing-editor-foot', `${foot}px`);
  }
  function watch() {
    sync();
    if (observer || typeof ResizeObserver !== 'function') return;
    observer = new ResizeObserver(() => sync());
    const drawer = document.getElementById('echoDrawer');
    if (drawer) observer.observe(drawer);
    observer.observe(root);
  }
  function unwatch() {
    if (!observer) return;
    observer.disconnect();
    observer = null;
  }
  return { sync, watch, unwatch };
}
