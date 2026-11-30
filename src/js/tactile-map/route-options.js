/**
 * The walks a route map can draw, as a choice in its second step: up to
 * three (walk-graph.js walkOptions), each said as the street it goes by, its
 * length, its crossings and its steps, the shortest first and chosen at the
 * start. The review map draws the same walks; a route chosen on either is
 * chosen on both.
 *
 * @license GPL-3.0-or-later
 */

const crossingWords = (n) =>
  n === 0 ? 'no crossings' : n === 1 ? '1 crossing' : `${n} crossings`;
const stepWords = (n) =>
  n === 0
    ? 'no steps'
    : n === 1
      ? '1 flight of steps'
      : `${n} flights of steps`;

export const ROUTE_STRINGS = Object.freeze({
  /** A11Y: the list's legend. */
  legend: 'Routes on foot',
  /**
   * A11Y: a route's radio label, and the words every sentence about it
   * carries after "goes": "via Montlake Boulevard Northeast: 567 m, ...".
   */
  route: ({ via, lengthM, crossings, steps }) =>
    `${via ? `via ${via}` : 'another way'}: ${Math.round(lengthM)} m, ${crossingWords(crossings.length)}, ${stepWords(steps.length)}`,
  /** A11Y: shown and said while the walks are found. */
  finding: 'Finding the walks between the two places...',
  /** A11Y: shown and said when the walks are found. */
  found: (n, words) =>
    n === 1
      ? `1 route on foot; it goes ${words}.`
      : `${n} routes on foot; the chosen one goes ${words}.`,
  /** A11Y: shown and said when no walk joins the places. */
  none: 'No walking route joins the two places. Move a dot onto a street or a path, or go by bus and train.',
  /** A11Y: shown and said as an error when the map data did not come. */
  failed:
    'The map data did not answer, so the routes are not found. Move a dot to try again, or check your connection.',
  /** A11Y: said when a route is chosen on the map. */
  chosen: (words) => `The chosen route goes ${words}.`,
  /** A11Y: beside Next while the walks are found. */
  needFinding: 'Wait for the routes.',
  /** A11Y: beside Next when no walk joins the places. */
  needNone: 'No walking route joins the two places.',
});

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * The list of routes.
 *
 * @param {{ onChoose: (index: number) => void }} args
 * @returns {{ el: HTMLElement, set: (options: object[], chosen: number) => void, setStatus: (text: string) => void, choose: (index: number) => void, clear: () => void }}
 */
export function createRouteOptions({ onChoose }) {
  const S = ROUTE_STRINGS;
  const wrap = el('div', 'tactile-map-routes');
  wrap.id = 'tactileMapRoutes';
  wrap.hidden = true;
  // Shown, not live: the same sentence goes once through the announcer.
  const status = el('p', 'braille-panel-help');
  status.id = 'tactileMapRoutesStatus';
  status.hidden = true;
  const list = el('fieldset', 'braille-panel-choice tactile-map-route-list');
  list.id = 'tactileMapRouteList';
  list.hidden = true;
  wrap.append(status, list);
  let radios = [];

  return {
    el: wrap,
    set(options, chosen) {
      list.replaceChildren(el('legend', '', S.legend));
      radios = options.map((o, i) => {
        const line = el('div', 'braille-panel-toggle-row');
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = 'tactileMapRoute';
        radio.id = `tactileMapRoute-${i + 1}`;
        radio.value = String(i);
        radio.checked = i === chosen;
        radio.addEventListener('change', () => {
          if (radio.checked) onChoose(i);
        });
        const words = el('label', '', S.route(o));
        words.htmlFor = radio.id;
        line.append(radio, words);
        list.appendChild(line);
        return radio;
      });
      list.hidden = options.length === 0;
      wrap.hidden = list.hidden && status.hidden;
    },
    setStatus(text) {
      status.textContent = text || '';
      status.hidden = !text;
      wrap.hidden = list.hidden && status.hidden;
    },
    choose(index) {
      if (radios[index]) radios[index].checked = true;
    },
    clear() {
      radios = [];
      list.replaceChildren();
      list.hidden = true;
      status.textContent = '';
      status.hidden = true;
      wrap.hidden = true;
    },
  };
}
