/**
 * Geocoding for the Tactile Map Designer: a typed address or place name
 * becomes up to five places from Nominatim, the OpenStreetMap geocoder.
 *
 * Under its usage policy, as read on 2026-10-29: at most one request a
 * second, no autocomplete (a search runs on a press, never on a keystroke),
 * the application identified (the page's origin travels as the Referer; no
 * email is added), the attribution shown beside the results. The request is
 * a plain GET with no custom header, so the browser sends it without a
 * preflight.
 *
 * Errors carry a `code`: 'empty' (nothing to search), 'rate' (a second
 * search within a second), 'no-answer' (the server did not answer 200, or
 * the network failed, or the 15 s ran out).
 *
 * No DOM here.
 *
 * @license GPL-3.0-or-later
 */

export const NOMINATIM_SEARCH_URL =
  'https://nominatim.openstreetmap.org/search';
/** The policy's floor between two requests, in milliseconds. */
export const MIN_INTERVAL_MS = 1000;
/** How long a search may take before it counts as no answer. */
export const TIMEOUT_MS = 15000;
export const RESULT_LIMIT = 5;
/** Half the side of the box a search near a place prefers, in degrees (about 2 km). */
export const NEAR_DEG = 0.02;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * The house number a search starts with ("1701 NE Columbia Rd"), or ''. An
 * ordinal street ("3rd Ave") and a lone postal code are not one.
 *
 * @param {string} query
 * @returns {string}
 */
export function typedNumber(query) {
  const m = String(query ?? '')
    .trim()
    .match(/^(\d+[A-Za-z]?)(?=[\s,])/);
  return m ? m[1] : '';
}

/**
 * The house numbers a place carries: Nominatim's address part when asked
 * for, else the parts of its long name that are a number ("..., 1000, 4th
 * Avenue, ...").
 */
function numbersOf(hit) {
  const listed = String(hit?.address?.house_number ?? '')
    .split(/[;,]/)
    .map((s) => s.trim());
  const named = String(hit?.display_name ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^\d+[A-Za-z]?$/.test(s));
  return [...listed, ...named].filter(Boolean).map((s) => s.toLowerCase());
}

/** Street classes, which a person calls a street whatever the class. */
const STREETS = new Set([
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
  'living_street',
  'motorway_link',
  'trunk_link',
  'primary_link',
  'secondary_link',
  'tertiary_link',
]);

/** Words for a category and type the type's own words would not say well. */
const KIND_WORDS = Object.freeze({
  'highway:service': 'service road',
  'highway:pedestrian': 'pedestrian street',
  'highway:footway': 'path',
  'highway:path': 'path',
  'highway:cycleway': 'path',
  'highway:bridleway': 'path',
  'highway:bus_stop': 'bus stop',
  'railway:station': 'station',
  'railway:halt': 'station',
  'railway:subway_entrance': 'station entrance',
  'public_transport:station': 'station',
  'public_transport:stop_position': 'stop',
  'public_transport:platform': 'stop',
  'place:suburb': 'neighborhood',
  'place:neighbourhood': 'neighborhood',
  'place:quarter': 'neighborhood',
  'place:house': 'address',
  'boundary:administrative': 'area',
});

/**
 * What a found place is, in a few plain words, from the geocoder's category
 * and type: "station", "street", "service road", "library". A type of "yes"
 * (a building tagged only as a building) says its category.
 *
 * @param {{ category?: string, type?: string }} hit
 * @returns {string}
 */
export function kindWords({ category = '', type = '' } = {}) {
  const c = String(category);
  const t = String(type);
  if (KIND_WORDS[`${c}:${t}`]) return KIND_WORDS[`${c}:${t}`];
  if (c === 'highway' && STREETS.has(t)) return 'street';
  if (c === 'building') return 'building';
  if (c === 'landuse' || c === 'boundary') return 'area';
  return (t === 'yes' || !t ? c : t).replace(/_/g, ' ').trim();
}

/**
 * A geocoder with its own clock and fetch (injected for tests) and its own
 * one-a-second gate.
 *
 * @param {{ fetch?: Function, now?: () => number }} [deps]
 * @returns {{ searchPlaces: (query: string, options?: { signal?: AbortSignal, near?: {lat: number, lon: number}|null }) => Promise<Array<{ name: string, lat: number, lon: number, kind: string, what: string, missingNumber?: string }>> }}
 */
export function createGeocoder({
  fetch: fetchImpl = globalThis.fetch,
  now = Date.now,
} = {}) {
  let lastAt = -Infinity;

  async function searchPlaces(query, { signal, near = null } = {}) {
    const q = String(query ?? '').trim();
    if (!q) throw fail('empty', 'Nothing to search for.');
    const at = now();
    if (at - lastAt < MIN_INTERVAL_MS) {
      throw fail('rate', 'One search a second.');
    }
    lastAt = at;

    // Near a place already found, the places around it come first: a view
    // box Nominatim prefers, not one it keeps to (no "bounded").
    const prefer =
      near && Number.isFinite(near.lat) && Number.isFinite(near.lon)
        ? `&viewbox=${[
            near.lon - NEAR_DEG,
            near.lat + NEAR_DEG,
            near.lon + NEAR_DEG,
            near.lat - NEAR_DEG,
          ]
            .map((v) => v.toFixed(5))
            .join(',')}`
        : '';
    const url =
      `${NOMINATIM_SEARCH_URL}?format=jsonv2&limit=${RESULT_LIMIT}` +
      `&q=${encodeURIComponent(q)}${prefer}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    const onOuterAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', onOuterAbort, { once: true });
    }
    let text;
    try {
      const response = await fetchImpl(url, { signal: controller.signal });
      if (!response.ok) {
        throw fail(
          'no-answer',
          `The address search answered ${response.status}.`
        );
      }
      text = await response.text();
    } catch (error) {
      if (error && error.code) throw error;
      throw fail(
        'no-answer',
        `The address search did not answer: ${error?.message || error}`
      );
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onOuterAbort);
    }

    let list;
    try {
      list = JSON.parse(text);
    } catch {
      throw fail(
        'no-answer',
        'The address search answered something other than places.'
      );
    }
    if (!Array.isArray(list)) return [];
    // A number the map data does not hold comes back as the street alone:
    // such a place is marked, so the destination never claims the number.
    const asked = typedNumber(q);
    return list.slice(0, RESULT_LIMIT).map((hit) => {
      const place = {
        name: String(hit.display_name ?? hit.name ?? ''),
        lat: Number(hit.lat),
        lon: Number(hit.lon),
        kind: String(hit.type ?? hit.category ?? ''),
        what: kindWords(hit),
      };
      if (asked && !numbersOf(hit).includes(asked.toLowerCase())) {
        place.missingNumber = asked;
      }
      return place;
    });
  }

  return { searchPlaces };
}

const shared = createGeocoder();

/** The app's one geocoder: its gate is shared by every caller on the page. */
export const searchPlaces = shared.searchPlaces;
