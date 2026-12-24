/**
 * A worker that is still being loaded can be lost when a new service worker
 * takes charge of the page, as it does after a release: the browser drops the
 * request, and neither the worker nor an error ever arrives.
 *
 * @license GPL-3.0-or-later
 */

/** How long a worker may stay silent after the change before it counts as lost. */
export const TAKEOVER_GRACE_MS = 2000;

/**
 * Watch a worker's start for that case.
 * @param {() => void} onLost - Called when nothing was heard from the worker
 *   since another service worker took charge. It may come again, once for each
 *   change.
 * @param {ServiceWorkerContainer} [container]
 * @returns {{heard: () => void, stop: () => void}} `heard` to call with every
 *   message of the worker, `stop` once it has started or failed.
 */
export function watchTakeover(
  onLost,
  container = globalThis.navigator?.serviceWorker
) {
  // On a first visit no service worker carried the requests, so none is lost
  // when the first one takes charge.
  if (!container?.controller) return { heard() {}, stop() {} };

  let timer = null;
  const heard = () => {
    clearTimeout(timer);
    timer = null;
  };
  const onChange = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      onLost();
    }, TAKEOVER_GRACE_MS);
  };
  container.addEventListener('controllerchange', onChange);
  return {
    heard,
    stop() {
      heard();
      container.removeEventListener('controllerchange', onChange);
    },
  };
}
