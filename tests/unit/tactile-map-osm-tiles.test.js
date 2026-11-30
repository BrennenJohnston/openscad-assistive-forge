/**
 * The map data from the OpenStreetMap US Sourdough tiles: the zoom 15 tiles
 * over an area, each feature kept once (clipped to its own tile), shapes cut
 * by a tile edge joined again, lines snapped where they meet, and the
 * elements the draft builders read. Then the order of the sources: the tiles
 * first, the Overpass servers when the tiles fail.
 *
 * The two fixtures are real tiles over the University of Washington (zoom
 * 15, x 5251 and 5252, y 11437, fetched 2026-11-01; map data from
 * OpenStreetMap contributors, ODbL). The fetch is injected.
 *
 * @license GPL-3.0-or-later
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  TILES_NAME,
  TILE_URL,
  createTileSource,
  pullTiles,
  tileRange,
  tileUrl,
  joinCrossings,
  snapEnds,
} from '../../src/js/tactile-map/osm-tiles.js';
import { pullMapData } from '../../src/js/tactile-map/map-data.js';
import { OVERPASS_HOSTS } from '../../src/js/tactile-map/overpass.js';
import { draftPlan } from '../../src/js/tactile-map/plan-from-osm.js';
import {
  buildWalkGraph,
  walkBetween,
  pointKey,
} from '../../src/js/tactile-map/walk-graph.js';

const TILE = {
  '15/5251/11437': readFileSync(
    'tests/fixtures/tactile-map/sourdough-15-5251-11437.mvt'
  ),
  '15/5252/11437': readFileSync(
    'tests/fixtures/tactile-map/sourdough-15-5252-11437.mvt'
  ),
};
const GATES = { lat: 47.652873, lon: -122.3044814 };
/** Both fixture tiles, one row: the Gates Center and the athletic fields. */
const BOX = { south: 47.651, west: -122.308, north: 47.657, east: -122.295 };

const urlOf = (z, x, y) =>
  TILE_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y);

/** A fetch that serves the fixture tiles and an empty answer for the rest. */
function tileFetch() {
  return vi.fn(async (url) => {
    const key = Object.keys(TILE).find((k) => url === urlOf(...k.split('/')));
    if (!key)
      return {
        ok: true,
        status: 204,
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    const bytes = TILE[key];
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () =>
        bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength
        ),
    };
  });
}

const tagged = (elements, key, value) =>
  elements.filter((e) => e.tags[key] === value);

describe('the tiles over an area', () => {
  it('names the service and asks for its zoom 15 tiles', () => {
    expect(TILES_NAME).toBe("OpenStreetMap US's map tiles");
    expect(TILE_URL).toBe(
      'https://tiles.openstreetmap.us/vector/sourdough/{z}/{x}/{y}.mvt'
    );
    expect(tileRange({ box: BOX })).toEqual([
      { z: 15, x: 5251, y: 11437 },
      { z: 15, x: 5252, y: 11437 },
    ]);
    // A circle of 250 m around the Gates Center sits in one tile.
    expect(tileRange({ ...GATES, radiusM: 250 })).toEqual([
      { z: 15, x: 5251, y: 11437 },
    ]);
  });
});

describe('pullTiles', () => {
  it('turns the tiles into the elements a draft reads: sidewalks, crossings, steps, entrances, stops and named buildings', async () => {
    const fetch = tileFetch();
    const result = await pullTiles({ box: BOX, fetch });
    expect(fetch).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetch.mock.calls) {
      expect(url.startsWith('https://tiles.openstreetmap.us/')).toBe(true);
      expect(init.headers).toBeUndefined();
      expect(init.signal).toBeTruthy();
    }
    const { elements } = result;
    const ways = elements.filter((e) => e.type === 'way');
    const nodes = elements.filter((e) => e.type === 'node');
    // 18 sidewalk lines touch the box (MEASURED 2026-11-01).
    expect(tagged(ways, 'footway', 'sidewalk').length).toBeGreaterThanOrEqual(
      15
    );
    expect(tagged(ways, 'footway', 'crossing').length).toBeGreaterThan(40);
    expect(tagged(ways, 'highway', 'steps').length).toBeGreaterThan(30);
    expect(tagged(nodes, 'highway', 'crossing').length).toBeGreaterThan(40);
    // Counted in the box by an independent decoder (Python
    // mapbox-vector-tile): 134 entrance points and 18 stop features, which
    // are 12 stops: 6 sit in both the highways and the transit layers.
    expect(nodes.filter((n) => n.tags.entrance).length).toBe(134);
    expect(
      nodes.filter(
        (n) => n.tags.highway === 'bus_stop' || n.tags.public_transport
      ).length
    ).toBe(12);
    const gates = ways.find(
      (w) => w.tags.name === 'Bill & Melinda Gates Center'
    );
    expect(gates.tags.building).toBeTruthy();
    expect(gates.geometry[0]).toEqual(
      gates.geometry[gates.geometry.length - 1]
    );
    // Nothing a map does not read is kept.
    for (const e of elements) {
      expect(e.tags._minzoom).toBeUndefined();
      expect(e.tags.lit).toBeUndefined();
    }
    expect(result.host).toBe("OpenStreetMap US's map tiles");
    expect(result.bytes).toBe(
      TILE['15/5251/11437'].length + TILE['15/5252/11437'].length
    );
    expect(result.attribution).toBe(
      'Map data from OpenStreetMap contributors, ODbL'
    );
  });

  it("reads the curbs from the barriers layer and keeps a crossing's markings and a traffic island", async () => {
    const { elements } = await pullTiles({ box: BOX, fetch: tileFetch() });
    const nodes = elements.filter((e) => e.type === 'node');
    const ways = elements.filter((e) => e.type === 'way');
    expect(tagged(nodes, 'kerb', 'lowered').length).toBeGreaterThan(0);
    expect(tagged(nodes, 'kerb', 'raised').length).toBeGreaterThan(0);
    expect(
      ways.filter((w) => /^zebra/.test(w.tags['crossing:markings'] || ''))
        .length
    ).toBeGreaterThan(10);
    expect(tagged(ways, 'crossing:markings', 'no').length).toBeGreaterThan(0);
    // The fixtures' one traffic island, a feature of two lines, lies south
    // of the box near the tiles' edge: read over the two whole tiles.
    const whole = await pullTiles({
      box: { south: 47.6506, west: -122.3107, north: 47.6579, east: -122.2889 },
      fetch: tileFetch(),
    });
    expect(tagged(whole.elements, 'footway', 'traffic_island')).toHaveLength(2);
  });

  it('gives every element its own number, as the draft builders key them', async () => {
    const { elements } = await pullTiles({ box: BOX, fetch: tileFetch() });
    const ways = elements.filter((e) => e.type === 'way').map((e) => e.id);
    const nodes = elements.filter((e) => e.type === 'node').map((e) => e.id);
    expect(new Set(ways).size).toBe(ways.length);
    expect(new Set(nodes).size).toBe(nodes.length);
    for (const id of [...ways, ...nodes])
      expect(Number.isInteger(id)).toBe(true);
  });

  it('joins a building cut by the tile edge into one outline', async () => {
    const { elements } = await pullTiles({ box: BOX, fetch: tileFetch() });
    const edge = -122.2998046875;
    const tennis = elements.filter(
      (e) => e.tags.name === 'Nordstrom Tennis Center'
    );
    expect(tennis).toHaveLength(1);
    const lons = tennis[0].geometry.map((p) => p.lon);
    expect(Math.min(...lons)).toBeLessThan(edge);
    expect(Math.max(...lons)).toBeGreaterThan(edge);
  });

  it('keeps a point the two tiles both carry once', async () => {
    const { elements } = await pullTiles({ box: BOX, fetch: tileFetch() });
    const key = (n) => `${n.lat.toFixed(7)},${n.lon.toFixed(7)}`;
    const nodes = elements.filter((e) => e.type === 'node');
    const seen = new Map();
    for (const n of nodes) {
      const k = `${key(n)} ${JSON.stringify(n.tags)}`;
      seen.set(k, (seen.get(k) || 0) + 1);
    }
    expect([...seen.values()].every((n) => n === 1)).toBe(true);
  });

  it('keeps a point two layers both carry once, with the tags of both (a stop in the highways and the transit layers)', async () => {
    const FERRY_TILE = readFileSync(
      'tests/fixtures/tactile-map/sourdough-15-5251-11438.mvt'
    );
    const fetch = vi.fn(async (url) => {
      const bytes =
        url === urlOf(15, 5251, 11438) ? FERRY_TILE : new Uint8Array(0);
      return {
        ok: true,
        status: bytes.length ? 200 : 204,
        arrayBuffer: async () =>
          bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength
          ),
      };
    });
    const { elements } = await pullTiles({
      box: { south: 47.646, west: -122.31, north: 47.65, east: -122.302 },
      fetch,
    });
    const stop = elements.filter(
      (e) => e.type === 'node' && e.tags.ref === '29405' && e.tags.highway
    );
    expect(stop).toHaveLength(1);
    expect(stop[0].tags).toMatchObject({
      highway: 'bus_stop',
      public_transport: 'platform',
      name: 'NE Pacific St & Montlake Blvd NE',
    });
    const clinic = elements.filter(
      (e) =>
        e.type === 'node' &&
        e.tags.name === 'University of Washington Medical Center - Montlake'
    );
    expect(clinic).toHaveLength(1);
    expect(clinic[0].tags).toMatchObject({
      amenity: 'doctors',
      healthcare: 'doctor',
    });
  });

  it('meets the walks at the tile edge, so the walk graph runs from one tile into the next', async () => {
    const { elements } = await pullTiles({ box: BOX, fetch: tileFetch() });
    const graph = buildWalkGraph(elements);
    const edge = -122.2998046875;
    const key = (p) => `${p.lat.toFixed(7)},${p.lon.toFixed(7)}`;
    const footways = elements.filter(
      (e) => e.type === 'way' && e.tags.highway === 'footway'
    );
    const west = footways.filter((w) =>
      w.geometry.some((p) => p.lon < edge - 1e-6)
    );
    const east = footways.filter((w) =>
      w.geometry.some((p) => p.lon > edge + 1e-6)
    );
    const onEdge = (w) =>
      w.geometry.filter((p) => Math.abs(p.lon - edge) < 1e-7).map(key);
    const shared = west
      .flatMap(onEdge)
      .filter((k) => east.some((w) => onEdge(w).includes(k)));
    expect(shared.length).toBeGreaterThan(0);
    // The shared point joins both pieces in the walk graph.
    const neighbors = (graph.edges.get(shared[0]) || []).map((e) => e.to);
    const pointOf = (k) => graph.points.get(k);
    expect(neighbors.some((k) => pointOf(k).lon < edge - 1e-7)).toBe(true);
    expect(neighbors.some((k) => pointOf(k).lon > edge + 1e-7)).toBe(true);
  });

  it('keeps only what lies within a circle around a place', async () => {
    const { elements } = await pullTiles({
      ...GATES,
      radiusM: 250,
      fetch: tileFetch(),
    });
    const m = (p) =>
      Math.hypot(
        (p.lat - GATES.lat) * 110540,
        (p.lon - GATES.lon) * 111320 * Math.cos((GATES.lat * Math.PI) / 180)
      );
    for (const e of elements) {
      if (e.type === 'node') expect(m(e)).toBeLessThanOrEqual(251);
    }
    expect(
      elements.some((e) => e.tags.name === 'Nordstrom Tennis Center')
    ).toBe(false);
    expect(
      elements.some((e) => e.tags.name === 'Bill & Melinda Gates Center')
    ).toBe(true);
  });

  it('says refused when the service refuses, rate when it asks to slow down, and no-answer when it is silent past its wait or the device is offline', async () => {
    const refusing = vi.fn(async () => ({
      ok: false,
      status: 403,
      arrayBuffer: async () => new ArrayBuffer(0),
    }));
    await expect(
      pullTiles({ box: BOX, fetch: refusing })
    ).rejects.toMatchObject({ code: 'refused' });
    const slowDown = vi.fn(async () => ({
      ok: false,
      status: 429,
      arrayBuffer: async () => new ArrayBuffer(0),
    }));
    await expect(
      pullTiles({ box: BOX, fetch: slowDown })
    ).rejects.toMatchObject({ code: 'rate' });

    const blocked = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(
      pullTiles({ box: BOX, fetch: blocked, online: () => true })
    ).rejects.toMatchObject({ code: 'refused' });
    await expect(
      pullTiles({ box: BOX, fetch: blocked, online: () => false })
    ).rejects.toMatchObject({ code: 'no-answer' });

    const silent = vi.fn(
      (url, init) =>
        new Promise((_, reject) => {
          init.signal.addEventListener('abort', () =>
            reject(new DOMException('The operation was aborted.', 'AbortError'))
          );
        })
    );
    await expect(
      pullTiles({ box: BOX, fetch: silent, timeoutMs: 5, online: () => true })
    ).rejects.toMatchObject({ code: 'no-answer' });

    const garbled = vi.fn(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => new Uint8Array([0x1a, 0xff, 0xff]).buffer,
    }));
    await expect(pullTiles({ box: BOX, fetch: garbled })).rejects.toMatchObject(
      { code: 'no-data' }
    );
  });

  it('gives a draft of the Gates Center with its sidewalks on and its entrances, from the same builder as the Overpass data', async () => {
    const { elements } = await pullTiles({
      ...GATES,
      radiusM: 250,
      fetch: tileFetch(),
    });
    const { plan, counts } = draftPlan({
      elements,
      center: GATES,
      radiusM: 250,
      landmarks: ['entrance', 'transit-stop'],
      size: { w: 480, h: 360 },
      place: {
        name: 'Bill & Melinda Gates Center, 3800, East Stevens Way Northeast',
        ...GATES,
      },
    });
    expect(plan.features.some((f) => f.class === 'walkway' && f.on)).toBe(true);
    expect(plan.features.some((f) => f.class === 'entrance' && f.on)).toBe(
      true
    );
    expect(counts.on).toBeGreaterThan(0);
  });
});

describe('a tile source keeps each tile it fetched', () => {
  const TILE_A = { z: 15, x: 5251, y: 11437 };
  const TILE_B = { z: 15, x: 5252, y: 11437 };
  const TILE_C = { z: 15, x: 5251, y: 11438 };
  const bytesFor = (url) => new TextEncoder().encode(url);
  const answering = () =>
    vi.fn(async (url) => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => bytesFor(url).buffer,
    }));
  const asked = (fetch, tile) =>
    fetch.mock.calls.filter(([url]) => url === tileUrl(tile)).length;
  const text = (bytes) => new TextDecoder().decode(bytes);

  it('fetches a tile once for every asker, the second waiting on the first', async () => {
    const fetch = answering();
    const source = createTileSource({ fetch });
    const [a, b] = await Promise.all([source.get(TILE_A), source.get(TILE_A)]);
    expect(text(a)).toBe(tileUrl(TILE_A));
    expect(b).toBe(a);
    await source.get(TILE_A);
    expect(asked(fetch, TILE_A)).toBe(1);
  });

  it('forgets a failed fetch, so the next ask tries again', async () => {
    const ok = answering();
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockImplementation(ok);
    const source = createTileSource({ fetch });
    await expect(source.get(TILE_A)).rejects.toThrow('Failed to fetch');
    expect(text(await source.get(TILE_A))).toBe(tileUrl(TILE_A));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps at most its number of tiles, letting go of the one asked for least recently', async () => {
    const fetch = answering();
    const source = createTileSource({ fetch, max: 2 });
    await source.get(TILE_A);
    await source.get(TILE_B);
    await source.get(TILE_A);
    await source.get(TILE_C);
    expect(source.size()).toBe(2);
    await source.get(TILE_A);
    expect(asked(fetch, TILE_A)).toBe(1);
    await source.get(TILE_B);
    expect(asked(fetch, TILE_B)).toBe(2);
  });

  it('lets one asker give up without stopping the tile another waits on', async () => {
    let release;
    const fetch = vi.fn(
      (url) =>
        new Promise((resolve) => {
          release = () =>
            resolve({
              ok: true,
              status: 200,
              arrayBuffer: async () => bytesFor(url).buffer,
            });
        })
    );
    const source = createTileSource({ fetch });
    const giveUp = new AbortController();
    const first = source.get(TILE_A, { signal: giveUp.signal });
    const second = source.get(TILE_A);
    giveUp.abort();
    await expect(first).rejects.toThrow();
    release();
    expect(text(await second)).toBe(tileUrl(TILE_A));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(false);
  });

  it('serves two pulls over the same ground from one fetch a tile', async () => {
    const fetch = tileFetch();
    const source = createTileSource({ fetch });
    await pullTiles({ box: BOX, source });
    await pullTiles({ box: BOX, source });
    expect(fetch).toHaveBeenCalledTimes(tileRange({ box: BOX }).length);
  });
});

describe('pullMapData: the tiles first, the Overpass servers when they fail', () => {
  const where = { ...GATES, radiusM: 250 };

  it('takes the tiles and never asks an Overpass server when the tiles answer', async () => {
    const overpass = vi.fn();
    const onWait = vi.fn();
    const result = await pullMapData({
      ...where,
      fetch: tileFetch(),
      overpass,
      onWait,
    });
    expect(result.host).toBe("OpenStreetMap US's map tiles");
    expect(result.elements.length).toBeGreaterThan(100);
    expect(overpass).not.toHaveBeenCalled();
    expect(onWait).not.toHaveBeenCalled();
  });

  it("moves to OpenStreetMap's main server at once when the tiles fail, saying so, and passes the pull on", async () => {
    const refusing = vi.fn(async () => ({
      ok: false,
      status: 503,
      arrayBuffer: async () => new ArrayBuffer(0),
    }));
    const answer = { elements: [], bytes: 1, ms: 1, host: "VK Maps' server" };
    const overpass = vi.fn(async () => answer);
    const onWait = vi.fn();
    const result = await pullMapData({
      ...where,
      fetch: refusing,
      overpass,
      onWait,
    });
    expect(result).toBe(answer);
    expect(onWait).toHaveBeenCalledTimes(1);
    expect(onWait).toHaveBeenCalledWith(0, OVERPASS_HOSTS[0].name, {
      from: "OpenStreetMap US's map tiles",
      reason: 'refused',
    });
    const passed = overpass.mock.calls[0][0];
    expect([passed.lat, passed.lon, passed.radiusM]).toEqual([
      where.lat,
      where.lon,
      250,
    ]);
    expect(passed.onWait).toBe(onWait);
    expect(passed.fetch).toBe(refusing);
  });

  it('stops at once, asking no other server, when the device is offline', async () => {
    const blocked = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const overpass = vi.fn();
    await expect(
      pullMapData({ ...where, fetch: blocked, overpass, online: () => false })
    ).rejects.toMatchObject({ code: 'no-answer' });
    expect(overpass).not.toHaveBeenCalled();
  });
});

describe('the ends of walks snap onto the walks they meet', () => {
  const line = (...points) => ({ points });

  it('onto a point of the other line when one is that close, else onto a new point in its segment', () => {
    const street = line([0, 0], [100, 0]);
    const nearCorner = line([0.5, 0.5], [0.5, 30]);
    const nearMiddle = line([50, 0.4], [50, 30]);
    // In the lines' order: the street last, so its own ends find the paths
    // already on it.
    snapEnds([nearCorner, nearMiddle, street], 1);
    expect(nearCorner.points[0]).toBe(street.points[0]);
    expect(street.points).toHaveLength(3);
    expect(street.points[1]).toEqual([50, 0]);
    expect(nearMiddle.points[0]).toBe(street.points[1]);
  });

  it('lets a later end meet the point an earlier end put into a line', () => {
    const street = line([0, 0], [100, 0]);
    const first = line([50, 0.5], [50, 30]);
    const second = line([50.4, -0.6], [50.4, -30]);
    snapEnds([street, first, second], 1);
    expect(second.points[0]).toBe(first.points[0]);
    expect(street.points).toHaveLength(3);
  });

  it('leaves an end alone when nothing lies within reach', () => {
    const street = line([0, 0], [100, 0]);
    const far = line([50, 5], [50, 30]);
    snapEnds([street, far], 1);
    expect(far.points[0]).toEqual([50, 5]);
    expect(street.points).toHaveLength(2);
  });

  it('snaps a town of lines in moments, each end looking only near itself', () => {
    // 40,000 short walks over a 4 km square: looking at every segment for
    // every end took minutes at this size.
    const lines = [];
    for (let i = 0; i < 200; i += 1) {
      for (let j = 0; j < 200; j += 1) {
        lines.push(line([i * 100, j * 100], [i * 100 + 99.5, j * 100]));
      }
    }
    const started = performance.now();
    snapEnds(lines, 1);
    expect(performance.now() - started).toBeLessThan(5000);
    // The first walk ends half a unit short of the next one along: it meets
    // that walk's first point.
    expect(lines[0].points[1]).toBe(lines[200].points[0]);
  });
});

describe('ways that cross on one level meet where they cross', () => {
  const shape = (tags, points) => ({ tags, points });

  it('puts the crossing point into both ways, the same numbers in each', () => {
    const a = shape({ highway: 'footway' }, [
      [0, 0],
      [100, 100],
    ]);
    const b = shape({ highway: 'footway', footway: 'sidewalk' }, [
      [0, 100],
      [100, 0],
    ]);
    expect(joinCrossings([a, b])).toBe(1);
    expect(a.points).toEqual([
      [0, 0],
      [50, 50],
      [100, 100],
    ]);
    expect(b.points[1]).toEqual([50, 50]);
  });

  it('keeps a bridge, a tunnel, another layer and another level apart from the ground', () => {
    const ground = () =>
      shape({ highway: 'footway' }, [
        [0, 50],
        [100, 50],
      ]);
    for (const tags of [
      { bridge: 'yes' },
      { tunnel: 'yes' },
      { layer: '1' },
      { level: '1' },
    ]) {
      const over = shape({ highway: 'footway', ...tags }, [
        [50, 0],
        [50, 100],
      ]);
      const under = ground();
      expect(joinCrossings([under, over])).toBe(0);
      expect(under.points).toHaveLength(2);
    }
    const flat = shape({ highway: 'footway', bridge: 'no', layer: '0' }, [
      [50, 0],
      [50, 100],
    ]);
    expect(joinCrossings([ground(), flat])).toBe(1);
  });

  it('meets a building passage, which runs through a building at ground level', () => {
    const crossing = shape({ highway: 'footway', footway: 'crossing' }, [
      [50, 0],
      [50, 100],
    ]);
    const passage = shape({ highway: 'service', tunnel: 'building_passage' }, [
      [0, 50],
      [100, 50],
    ]);
    expect(joinCrossings([crossing, passage])).toBe(1);
    expect(passage.points[1]).toEqual([50, 50]);
    expect(crossing.points[1]).toEqual([50, 50]);
  });

  it('meets Northeast Columbia Road where the road passes through a building, as the map data joins them', async () => {
    // A real tile (zoom 15, x 5251, y 11438; map data from OpenStreetMap
    // contributors, ODbL): the road is a building passage there, and the
    // tile dropped the point a crossing shares with it.
    const bytes = readFileSync(
      'tests/fixtures/tactile-map/sourdough-15-5251-11438.mvt'
    );
    const fetch = vi.fn(async (url) => {
      const hit = url === urlOf(15, 5251, 11438);
      const b = hit ? bytes : new Uint8Array(0);
      return {
        ok: true,
        status: hit ? 200 : 204,
        arrayBuffer: async () =>
          b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength),
      };
    });
    const { elements } = await pullTiles({
      box: { south: 47.648, west: -122.3076, north: 47.649, east: -122.3064 },
      fetch,
    });
    const keys = (e) => e.geometry.map((p) => pointKey(p.lat, p.lon));
    const road = new Set(
      elements
        .filter(
          (e) => e.type === 'way' && e.tags.name === 'Northeast Columbia Road'
        )
        .flatMap(keys)
    );
    const crossing = elements.find(
      (e) =>
        e.type === 'way' &&
        e.tags.footway === 'crossing' &&
        e.geometry.some(
          (p) =>
            Math.abs(p.lat - 47.6484879) < 1e-5 &&
            Math.abs(p.lon + 122.3069957) < 1.5e-5
        )
    );
    expect(crossing).toBeDefined();
    expect(keys(crossing).some((k) => road.has(k))).toBe(true);
  });

  it('adds nothing where two ways only touch at a point they share or an end', () => {
    const a = shape({ highway: 'footway' }, [
      [0, 0],
      [50, 50],
      [100, 0],
    ]);
    const b = shape({ highway: 'footway' }, [
      [50, 50],
      [50, 100],
    ]);
    expect(joinCrossings([a, b])).toBe(0);
    expect(a.points).toHaveLength(3);
    expect(b.points).toHaveLength(2);
  });

  it('puts two crossings on one segment in their order along it', () => {
    const long = shape({ highway: 'footway' }, [
      [0, 0],
      [300, 0],
    ]);
    const near = shape({ highway: 'steps' }, [
      [100, -50],
      [100, 50],
    ]);
    const far = shape({ highway: 'path' }, [
      [200, -50],
      [200, 50],
    ]);
    expect(joinCrossings([far, long, near])).toBe(2);
    expect(long.points).toEqual([
      [0, 0],
      [100, 0],
      [200, 0],
      [300, 0],
    ]);
  });

  it('walks from the University of Washington Link Plaza to Ferry Place Northeast by the stairs, as the map data joins them', async () => {
    // Two real tiles (zoom 15, x 5251, y 11437 and 11438; map data from
    // OpenStreetMap contributors, ODbL): a footway to a flight of stairs
    // crosses a sidewalk without a shared point, and the paths into the
    // station plaza never touch its outline.
    const tile = {
      11437: readFileSync(
        'tests/fixtures/tactile-map/sourdough-15-5251-11437.mvt'
      ),
      11438: readFileSync(
        'tests/fixtures/tactile-map/sourdough-15-5251-11438.mvt'
      ),
    };
    const fetch = vi.fn(async (url) => {
      const y = Object.keys(tile).find((k) => url === urlOf(15, 5251, k));
      const bytes = y ? tile[y] : new Uint8Array(0);
      return {
        ok: true,
        status: bytes.length ? 200 : 204,
        arrayBuffer: async () =>
          bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength
          ),
      };
    });
    const PLAZA = { lat: 47.6498905, lon: -122.3040756 };
    const FERRY_PLACE = { lat: 47.6487434, lon: -122.3085217 };
    const { elements } = await pullTiles({
      box: { south: 47.6474, west: -122.3105, north: 47.6512, east: -122.3021 },
      fetch,
    });
    const graph = buildWalkGraph(elements);
    const outline = elements.find(
      (e) =>
        e.type === 'way' &&
        e.tags.name === 'University of Washington Link Plaza'
    );
    const meeting = new Set();
    for (const p of outline.geometry) {
      for (const e of graph.edges.get(pointKey(p.lat, p.lon)) || []) {
        if (e.way !== outline.id) meeting.add(e.way);
      }
    }
    expect(meeting.size).toBeGreaterThan(0);
    const walk = walkBetween({ elements, from: PLAZA, to: FERRY_PLACE });
    expect(walk).not.toBeNull();
    // On Overpass data the same walk is 625 m with one flight of steps.
    expect(walk.lengthM).toBeGreaterThan(614.8);
    expect(walk.lengthM).toBeLessThan(615.8);
    expect(walk.steps).toHaveLength(1);
    expect(walk.crossings).toHaveLength(3);
  });
});
