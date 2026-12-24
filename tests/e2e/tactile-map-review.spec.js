/**
 * The review map: a street map of a tactile map's area, standing in the 3D
 * view's place while the place and route are chosen. Its dots are put there
 * by a search and moved by a click, a drag or the keyboard; it moves as every
 * picture in the app moves (S9); held sideways it folds the app header away
 * and carries its own Customizer toggle (S6); it gives way to the drawing
 * editor.
 *
 * The geocoder answers from a fixture and the map tiles from the repository's
 * real tiles over the University of Washington (zoom 15; map data from
 * OpenStreetMap contributors, ODbL).
 *
 * @license GPL-3.0-or-later
 */
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { goToStep } from './helpers/map-steps.js';
import { fingerDrag } from './helpers/finger.js';

const TILES = Object.fromEntries(
  [
    [5250, 11438],
    [5251, 11437],
    [5251, 11438],
    [5252, 11437],
  ].map(([x, y]) => [
    `15/${x}/${y}`,
    readFileSync(`tests/fixtures/tactile-map/sourdough-15-${x}-${y}.mvt`),
  ])
);
const STATION = {
  place_id: 3,
  osm_type: 'node',
  osm_id: 8511481731,
  lat: '47.6498518',
  lon: '-122.3037660',
  category: 'railway',
  type: 'station',
  importance: 0.4,
  name: 'University of Washington',
  display_name:
    'University of Washington, 3720, Montlake Boulevard Northeast, Seattle, Washington, 98105, United States',
};
/** The middle of the clinic building on Northeast Columbia Road. */
const CLINIC = { lat: 47.648576, lon: -122.308166 };

async function routeServices(page) {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
    localStorage.setItem('openscad-forge-theme', 'dark');
  });
  await page.route('https://nominatim.openstreetmap.org/search*', (route) => {
    const q = new URL(route.request().url()).searchParams.get('q') || '';
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(/station/i.test(q) ? [STATION] : []),
    });
  });
  await page.route('https://tiles.openstreetmap.us/**', (route) => {
    const key = (route
      .request()
      .url()
      .match(/(\d+\/\d+\/\d+)\.mvt/) || [])[1];
    const body = TILES[key];
    return route.fulfill({
      status: body ? 200 : 204,
      headers: { 'access-control-allow-origin': '*' },
      body: body || '',
    });
  });
}

async function openRouteMap(page, type = 'route') {
  await page.goto(`/?example=tactile-map&type=${type}`);
  await expect(page.locator('#mainInterface')).toBeVisible({ timeout: 30000 });
  const notNow = page.locator('#saveProjectNotNow');
  try {
    await notNow.waitFor({ state: 'visible', timeout: 5000 });
    await notNow.click();
  } catch {
    // The prompt did not appear.
  }
  await expect(page.locator('#mapReviewSurface')).toBeVisible({
    timeout: 30000,
  });
}

async function pickStation(page) {
  await page
    .locator('#tactileMapAddress')
    .fill('University of Washington Station');
  await page.locator('#tactileMapSearch').click();
  await page.locator('#tactileMapPlace1').check();
  await expect(page.locator('#mapReviewSaid')).toHaveText(
    /^Start: University of Washington\./
  );
}

/** A place map with the station as its address, at its ground's step. */
async function placeMapFramed(page) {
  await routeServices(page);
  await openRouteMap(page, 'place');
  const toggle = page.locator('#mobileDrawerToggle');
  if (!(await page.locator('#tactileMapAddress').isVisible())) {
    await toggle.click();
  }
  await page
    .locator('#tactileMapAddress')
    .fill('University of Washington Station');
  await page.locator('#tactileMapSearch').click();
  await page.locator('#tactileMapPlace1').check();
  await expect(page.locator('#mapReviewSaid')).toHaveText(
    /^Address: University of Washington\./
  );
  await expect(page.locator('[data-action="tool-frame"]')).toBeHidden();
  await goToStep(page, 2);
  if ((await toggle.getAttribute('aria-expanded')) === 'true') {
    await toggle.click();
  }
  await expect(page.locator('.map-review-frame')).toHaveCount(1);
}

/** The address's spot in the frame, from the line under the map. */
async function spotSaid(page) {
  const text = await page.locator('#mapReviewSaid').textContent();
  if (/The address stands in its middle\.$/.test(text)) return [50, 50];
  const m = text.match(
    /The address stands in its [a-z ]+: (\d+)% across, (\d+)% down\.$/
  );
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** Where a place stands on the screen now, through the map's own reading. */
function clientOf(page, place) {
  return page.evaluate(
    (p) =>
      document
        .getElementById('tactileMapPanel')
        .__forgeMapPanel.review.clientOf(p),
    place
  );
}

const viewOf = (page) =>
  page.evaluate(() =>
    document.getElementById('tactileMapPanel').__forgeMapPanel.review.view()
  );

test.describe('the review map, 1280 x 720', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test("stands in the 3D view's place from the first step, the pills faded, and asks for a place", async ({
    page,
  }) => {
    await routeServices(page);
    await openRouteMap(page);
    await expect(page.locator('#mapReviewNote')).toHaveText(
      'Search for a place, or for a street or a town near it, and the map of the area shows here.'
    );
    await expect(
      page.locator('.preview-canvas-section.has-map-review')
    ).toHaveCount(1);
    await expect(page.locator('#mapReviewTitle')).toHaveText('Map of the area');
    await expect(page.locator('#mapReviewSurface')).toHaveAccessibleName(
      'Map of the area'
    );
    await pickStation(page);
    await expect(page.locator('#mapReviewNote')).toBeHidden();
    await expect(page.locator('.map-review-dot--start')).toHaveCount(1);
    await expect(page.locator('.map-review-tiles path').first()).toBeAttached();
    await expect(page.locator('.map-review-credit')).toContainText(
      'Tiles by OSM US'
    );
  });

  test('puts the destination where a click lands, names it in words, and lets the first step go on', async ({
    page,
  }) => {
    await routeServices(page);
    await openRouteMap(page);
    await pickStation(page);
    // Nominatim's policy: one search a second; the app refuses a faster one.
    await page.waitForTimeout(1100);
    await page.locator('#tactileMapTo').fill('IHDD');
    await page.locator('#tactileMapToSearch').click();
    await expect(page.locator('#tactileMapToNote')).toHaveText(
      'No place found for IHDD. Search for a place near it, or press Place the destination and click the map where it is.'
    );
    await expect(page.locator('#tactileMapSteps-next')).toBeDisabled();
    await page.locator('[data-action="zoom-out"]').click();
    const place = page.locator('[data-action="tool-place-destination"]');
    await place.click();
    await expect(place).toHaveAttribute('aria-pressed', 'true');
    const at = await clientOf(page, CLINIC);
    await page.mouse.click(at.x, at.y);
    await expect(page.locator('#mapReviewSaid')).toHaveText(
      'Start: University of Washington. Destination: in Center on Human Development and Disability Clinic.'
    );
    await expect(place).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#tactileMapSteps-next')).toBeEnabled();
  });

  test('lists the names on the map that match words the address search does not find', async ({
    page,
  }) => {
    await routeServices(page);
    await openRouteMap(page);
    await pickStation(page);
    await expect(page.locator('.map-review-tiles path').first()).toBeAttached();
    await page.waitForTimeout(1100);
    await page.locator('#tactileMapTo').fill('Human Development Clinic');
    await page.locator('#tactileMapToSearch').click();
    await expect(page.locator('#tactileMapToNote')).toHaveText(
      'The address search found no place for Human Development Clinic; these names on the map match it.'
    );
    await expect(page.locator('label[for="tactileMapToPlace1"]')).toHaveText(
      'Building: Center on Human Development and Disability Clinic'
    );
    await page.locator('#tactileMapToPlace1').check();
    await expect(page.locator('.map-review-dot--destination')).toHaveCount(1);
    await expect(page.locator('#tactileMapSteps-next')).toBeEnabled();
  });

  test('moves a dot by a drag, and carries it by keys: Space, arrows, Space; Escape puts it back', async ({
    page,
  }) => {
    await routeServices(page);
    await openRouteMap(page);
    await pickStation(page);
    const dot = page.locator('.map-review-dot--start');
    const before = await dot.boundingBox();
    const cx = before.x + before.width / 2;
    const cy = before.y + before.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 40, cy + 30, { steps: 8 });
    await page.mouse.up();
    await expect
      .poll(async () => (await dot.boundingBox()).x)
      .toBeGreaterThan(before.x + 30);
    const dragged = await dot.boundingBox();

    // What the announcer writes, and every write to the picture's
    // description, while the map has the keys.
    await page.evaluate(() => {
      window.__mapSaid = [];
      window.__describedWrites = 0;
      const box = document.getElementById('srAnnouncer');
      new MutationObserver(() => {
        const text = box.textContent.trim();
        if (text) window.__mapSaid.push(text);
      }).observe(box, { childList: true, characterData: true, subtree: true });
      new MutationObserver((records) => {
        if (document.activeElement?.classList.contains('map-review-picture')) {
          window.__describedWrites += records.length;
        }
      }).observe(document.getElementById('mapReviewWhere'), {
        childList: true,
        characterData: true,
        subtree: true,
      });
    });
    // The announcer joins what it is given in 350 ms into one message.
    const saidCount = () => page.evaluate(() => window.__mapSaid.length);
    const saidSince = (n) =>
      expect.poll(() =>
        page.evaluate((k) => window.__mapSaid.slice(k).join(' | '), n)
      );
    const picture = page.locator('.map-review-picture');
    await picture.focus();
    let n = await saidCount();
    // Home reaches the first dot (the drag left it highlighted, and an arrow
    // with no dot that way says nothing, as in the drawing editor).
    await page.keyboard.press('Home');
    await expect(dot).toHaveClass(/is-highlighted/);
    await saidSince(n).toMatch(/Start: /);
    n = await saidCount();
    await page.keyboard.press(' ');
    await expect(dot).toHaveClass(/is-carried/);
    for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowLeft');
    await page.keyboard.press(' ');
    await expect(dot).not.toHaveClass(/is-carried/);
    await saidSince(n).toMatch(/Start moved: /);
    const carried = await dot.boundingBox();
    expect(carried.x).toBeLessThan(dragged.x - 20);

    n = await saidCount();
    await page.keyboard.press(' ');
    for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    const back = await dot.boundingBox();
    expect(Math.abs(back.y - carried.y)).toBeLessThan(2);
    await saidSince(n).toMatch(/Start put back\./);

    // The 3D view behind the map took none of its arrows: no "Rotating left".
    const said = await page.evaluate(() => window.__mapSaid);
    expect(said.filter((t) => /Rotating|Panning|Zoom/.test(t))).toEqual([]);
    // A change made on the map is said once, by its sentence: NVDA would
    // read a focused picture's changed description a second time.
    expect(await page.evaluate(() => window.__describedWrites)).toBe(0);
    // Brought up to date once the focus has moved on, not at the blur.
    await page.evaluate(() => {
      window.__whereAtBlur = null;
      document.querySelector('.map-review-picture').addEventListener(
        'blur',
        () => {
          window.__whereAtBlur =
            document.getElementById('mapReviewWhere').textContent;
        },
        { once: true }
      );
    });
    const stale = await page.locator('#mapReviewWhere').textContent();
    await page.locator('.map-review [data-action="fit"]').focus();
    expect(await page.evaluate(() => window.__whereAtBlur)).toBe(stale);
    await expect(page.locator('#mapReviewWhere')).toHaveText(
      (await page.locator('#mapReviewSaid').textContent()) || ''
    );
  });

  test('moves as every picture moves (S9): Shift and an arrow a tenth, the pan buttons, zoom and Fit', async ({
    page,
  }) => {
    await routeServices(page);
    await openRouteMap(page);
    await pickStation(page);
    const start = await viewOf(page);
    await page.locator('.map-review-picture').focus();
    await page.keyboard.press('Shift+ArrowRight');
    const moved = await viewOf(page);
    expect(moved.x - start.x).toBeCloseTo(start.w * 0.1, 0);
    await page.getByRole('button', { name: 'Pan left' }).click();
    expect((await viewOf(page)).x).toBeCloseTo(start.x, 0);
    await page.getByRole('button', { name: 'Zoom in' }).click();
    expect((await viewOf(page)).w).toBeLessThan(start.w);
    await page.getByRole('button', { name: 'Fit' }).click();
    expect((await viewOf(page)).w).toBeCloseTo(start.w, 0);
    for (const name of ['Pan left', 'Pan up', 'Pan down', 'Pan right']) {
      await expect(page.getByRole('button', { name })).toBeVisible();
    }
    await expect(page.locator('.map-review-picture')).toHaveAttribute(
      'role',
      'application'
    );
  });

  test('shows its focus ring on the picture, inside the stage that clips it', async ({
    page,
  }) => {
    await routeServices(page);
    await openRouteMap(page);
    await pickStation(page);
    await page.getByRole('button', { name: 'Pan right' }).focus();
    await page.keyboard.press('Tab');
    const picture = page.locator('.map-review-picture');
    await expect(picture).toBeFocused();
    const ring = await picture.evaluate(
      (el) => getComputedStyle(el).outlineColor
    );
    // Read from the pixels: the band just inside the stage's left edge, under
    // its 1 px border, is the ring's color down its whole height. Read again
    // for a few seconds: under load a frame can catch the map mid-draw over
    // the edge, while a ring that is not there reads near nothing each time.
    const ringShare = async () => {
      const png = await page.locator('.map-review-stage').screenshot();
      return page.evaluate(
        async ({ b64, ring }) => {
          const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          const bmp = await createImageBitmap(
            new Blob([bytes], { type: 'image/png' })
          );
          const cv = new OffscreenCanvas(bmp.width, bmp.height);
          const cx = cv.getContext('2d');
          cx.drawImage(bmp, 0, 0);
          const { data, width, height } = cx.getImageData(
            0,
            0,
            bmp.width,
            bmp.height
          );
          const want = ring.match(/\d+/g).slice(0, 3).map(Number);
          let hit = 0;
          let all = 0;
          for (let y = 8; y < height - 8; y += 1) {
            const i = (y * width + 2) * 4;
            all += 1;
            if (want.every((v, k) => Math.abs(data[i + k] - v) <= 24)) hit += 1;
          }
          return hit / all;
        },
        { b64: png.toString('base64'), ring }
      );
    };
    await expect.poll(ringShare, { timeout: 8000 }).toBeGreaterThan(0.95);
  });

  test("gives the 3D view's place to the drawing editor and takes it back on going back to the first step", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await routeServices(page);
    await openRouteMap(page);
    await page.waitForSelector('body[data-wasm-ready="true"]', {
      state: 'attached',
      timeout: 180_000,
    });
    await pickStation(page);
    await page.locator('[data-action="zoom-out"]').click();
    await page.locator('[data-action="tool-place-destination"]').click();
    const at = await clientOf(page, CLINIC);
    await page.mouse.click(at.x, at.y);
    await goToStep(page, 5);
    await expect(page.locator('#mapReviewSurface')).toBeVisible();
    await page.locator('#tactileMapMake').click();
    await expect(page.locator('#tactileMapAddressStatus')).toHaveText(
      /^Route map ready: a \d+ m walk from University of Washington to Center on Human Development and Disability Clinic/,
      { timeout: 60_000 }
    );
    await expect(page.locator('#mapReviewSurface')).toBeHidden();
    await page.keyboard.press('Escape');
    await goToStep(page, 1);
    await expect(page.locator('#mapReviewSurface')).toBeVisible();
  });

  test('offers the walks in the second step, chosen in the list or on the map, and the draft follows the one chosen', async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await routeServices(page);
    await openRouteMap(page);
    await page.waitForSelector('body[data-wasm-ready="true"]', {
      state: 'attached',
      timeout: 180_000,
    });
    await pickStation(page);
    await page.locator('[data-action="zoom-out"]').click();
    await page.locator('[data-action="tool-place-destination"]').click();
    const at = await clientOf(page, CLINIC);
    await page.mouse.click(at.x, at.y);
    // The picture's help changes for the routes only once NVDA has moved on
    // from the picture: not while it has the focus, nor at the blur.
    await page.locator('.map-review-picture').focus();
    await page.evaluate(() => {
      const svg = document.querySelector('.map-review-picture');
      window.__helpEarly = 0;
      svg.addEventListener(
        'blur',
        () => {
          window.__blurAt = performance.now();
        },
        { once: true }
      );
      new MutationObserver(() => {
        const since = performance.now() - (window.__blurAt ?? Infinity);
        if (document.activeElement === svg || since < 200) {
          window.__helpEarly += 1;
        }
      }).observe(document.getElementById('mapReviewHelp'), {
        childList: true,
        characterData: true,
        subtree: true,
      });
    });
    await goToStep(page, 2);
    await expect(page.locator('#tactileMapSteps-heading')).toHaveText(
      'Step 2 of 6: Choose the route'
    );
    await expect(page.locator('#mapReviewHelp')).toHaveText(
      /^Arrows move between dots and routes;/
    );
    expect(await page.evaluate(() => window.__helpEarly)).toBe(0);
    const radios = page.locator('#tactileMapRouteList input[type="radio"]');
    await expect(radios.first()).toBeChecked({ timeout: 30_000 });
    const count = await radios.count();
    expect(count).toBeGreaterThan(1);
    await expect(page.locator('#tactileMapRoutesStatus')).toHaveText(
      new RegExp(`^${count} routes on foot; the chosen one goes via `)
    );
    await expect(page.locator('.map-review-route')).toHaveCount(count);
    await expect(page.locator('.map-review-route--chosen')).toHaveCount(1);

    // By keys: End reaches the route of the highest number with a label on
    // the map (the first is chosen at the start), Enter chooses it.
    const shown = async () =>
      (
        await page
          .locator('.map-review-route-label:not([display])')
          .evaluateAll((nodes) => nodes.map((n) => Number(n.dataset.route)))
      ).sort((a, b) => a - b);
    const last = (await shown()).at(-1);
    expect(last).toBeGreaterThan(0);
    await page.locator('.map-review-picture').focus();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(radios.nth(last)).toBeChecked();

    // A click on another route's label on the map chooses it in the list.
    const other = page.locator(
      '.map-review-route-label:not([display]):not(.is-chosen)'
    );
    const pick = Number(await other.first().getAttribute('data-route'));
    const box = await other.first().boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(radios.nth(pick)).toBeChecked();
    await expect(
      page.locator(`.map-review-route-label[data-route="${pick}"]`)
    ).toHaveClass(/is-chosen/);

    // A route that is not the shortest, so the draft's length tells which
    // walk it drew: chosen in the list when the map's click took the first.
    let drawn = pick;
    if (drawn === 0) {
      await radios.nth(last).check();
      drawn = last;
    }
    await expect(
      page.locator(`.map-review-route-label[data-route="${drawn}"]`)
    ).toHaveClass(/is-chosen/);
    const metresOf = async (i) =>
      (
        await page
          .locator(`label[for="tactileMapRoute-${i + 1}"]`)
          .textContent()
      ).match(/: (\d+) m,/)[1];
    const metres = await metresOf(drawn);
    expect(metres).not.toBe(await metresOf(0));

    // The chosen walk alone after the routes step, and the draft draws it.
    await goToStep(page, 3);
    await expect(page.locator('.map-review-route')).toHaveCount(1);
    await goToStep(page, 5);
    await page.locator('#tactileMapMake').click();
    await expect(page.locator('#tactileMapAddressStatus')).toHaveText(
      new RegExp(
        `^Route map ready: a ${metres} m walk from University of Washington`
      ),
      { timeout: 60_000 }
    );
  });

  test('frames the ground the map covers from the size step, cut where its plates meet, and follows a size typed', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await routeServices(page);
    await openRouteMap(page);
    await pickStation(page);
    await page.locator('[data-action="zoom-out"]').click();
    await page.locator('[data-action="tool-place-destination"]').click();
    const at = await clientOf(page, CLINIC);
    await page.mouse.click(at.x, at.y);
    const next = page.locator('#tactileMapSteps-next');
    const heading = page.locator('#tactileMapSteps-heading');
    const frame = page.locator('.map-review-frame');
    const said = page.locator('#mapReviewSaid');
    const go = async (n, name) => {
      await expect(next).toBeEnabled({ timeout: 30_000 });
      await next.click();
      await expect(heading).toHaveText(`Step ${n} of 6: ${name}`);
    };
    await go(2, 'Choose the route');
    await go(3, 'What to show');
    await expect(frame).toHaveCount(0);
    await go(4, 'Size and printer');
    await expect(frame).toHaveCount(1);
    await expect(page.locator('.map-review-cut')).toHaveCount(2);
    const ground = async () =>
      (await said.textContent())
        .match(
          /The frame shows the ground the map covers: ([\d,]+) x ([\d,]+) m, in 4 plates\.$/
        )
        .slice(1)
        .map((n) => Number(n.replace(/,/g, '')));
    await expect.poll(ground).toHaveLength(2);
    const [w1, h1] = await ground();
    // The view stands on the whole frame.
    const inside = async () => {
      const f = await frame.boundingBox();
      const p = await page.locator('.map-review-picture').boundingBox();
      return (
        f.x >= p.x - 1 &&
        f.y >= p.y - 1 &&
        f.x + f.width <= p.x + p.width + 1 &&
        f.y + f.height <= p.y + p.height + 1
      );
    };
    await expect.poll(inside).toBe(true);
    // The frame takes no pointer: the map under its middle answers a click.
    const box = await frame.boundingBox();
    expect(
      await page.evaluate(
        ([x, y]) =>
          document.elementFromPoint(x, y)?.closest('.map-review-cover') ?? null,
        [box.x + box.width / 2, box.y + box.height / 2]
      )
    ).toBeNull();
    // A narrower map: the walk still across it, more ground up and down, and
    // the view follows the frame.
    await page.fill('#tactileMapSizeW', '300');
    await page.locator('#tactileMapSizeW').press('Tab');
    await expect.poll(async () => (await ground())[1]).toBeGreaterThan(h1);
    expect(Math.abs((await ground())[0] - w1)).toBeLessThanOrEqual(1);
    await expect.poll(inside).toBe(true);
    // Back before the size step: no frame.
    await page.locator('#tactileMapSteps-back').click();
    await expect(heading).toHaveText('Step 3 of 6: What to show');
    await expect(frame).toHaveCount(0);
    await expect(said).not.toContainText('The frame');
  });

  test('moves the frame apart from the address: Move frame, a drag, the arrows a tenth, held at the edge, and Center on the address', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await placeMapFramed(page);
    const said = page.locator('#mapReviewSaid');
    const tool = page.locator('[data-action="tool-frame"]');
    const center = page.locator('[data-action="center-frame"]');
    const frame = page.locator('.map-review-frame');
    const pin = page.locator('.map-review-dot--address');
    await expect(said).toHaveText(/The address stands in its middle\.$/);
    await expect(tool).toHaveText('Move frame');
    await expect(tool).toHaveAttribute('aria-pressed', 'false');
    await expect(center).toHaveText('Center on the address');
    await page.evaluate(() => {
      window.__mapSaid = [];
      const box = document.getElementById('srAnnouncer');
      new MutationObserver(() => {
        const text = box.textContent.trim();
        if (text) window.__mapSaid.push(text);
      }).observe(box, { childList: true, characterData: true, subtree: true });
    });
    const saidCount = () => page.evaluate(() => window.__mapSaid.length);
    const saidSince = (n) =>
      expect.poll(() =>
        page.evaluate((k) => window.__mapSaid.slice(k).join(' | '), n)
      );

    let n = await saidCount();
    await tool.click();
    await expect(tool).toHaveAttribute('aria-pressed', 'true');
    await saidSince(n).toContain(
      'Drag the map, or press the arrow keys, to move the frame. The address stays where it is.'
    );
    await expect(page.locator('#mapReviewHelp')).toHaveText(
      'Arrow keys move the frame a tenth; Shift and arrows move the map.'
    );

    // A drag moves the frame with the pointer; the address stays.
    const pinBefore = await pin.boundingBox();
    const f0 = await frame.boundingBox();
    const cx = f0.x + f0.width / 2;
    const cy = f0.y + f0.height / 2;
    n = await saidCount();
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + f0.width * 0.25, cy + f0.height * 0.25, {
      steps: 8,
    });
    await page.mouse.up();
    const f1 = await frame.boundingBox();
    // With the address in the middle, the frame stood up to 5.45 mm off so
    // the cone was clear of the cuts between plates; moved, it need not.
    const off = (f0.width * 5.45) / 480;
    expect(Math.abs(f1.x - f0.x - f0.width * 0.25)).toBeLessThan(3 + off);
    expect(Math.abs(f1.y - f0.y - f0.height * 0.25)).toBeLessThan(3 + off);
    const pinAfter = await pin.boundingBox();
    expect(Math.abs(pinAfter.x - pinBefore.x)).toBeLessThan(1);
    expect(Math.abs(pinAfter.y - pinBefore.y)).toBeLessThan(1);
    await expect(said).toHaveText(
      /The address stands in its upper left: \d+% across, \d+% down\.$/
    );
    const [across, down] = await spotSaid(page);
    expect(Math.abs(across - 25)).toBeLessThanOrEqual(2);
    expect(Math.abs(down - 25)).toBeLessThanOrEqual(2);
    await saidSince(n).toMatch(/The address stands in its upper left: /);

    // The arrows move the frame a tenth; Shift and an arrow move the map.
    await page.locator('.map-review-picture').focus();
    n = await saidCount();
    await page.keyboard.press('ArrowLeft');
    await expect.poll(async () => (await spotSaid(page))[0]).toBe(across + 10);
    await saidSince(n).toMatch(/The address stands in its /);
    const view = await viewOf(page);
    await page.keyboard.press('Shift+ArrowRight');
    await expect
      .poll(async () => (await viewOf(page)).x)
      .toBeGreaterThan(view.x);
    expect((await spotSaid(page))[0]).toBe(across + 10);

    // Held where the address's cone would leave the map, 3 mm in.
    n = await saidCount();
    for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowRight');
    await saidSince(n).toContain(
      'The frame goes no further this way: the address is at its edge.'
    );
    const [held] = await spotSaid(page);
    expect(held).toBeGreaterThanOrEqual(1);
    expect(held).toBeLessThanOrEqual(3);

    // Center on the address puts it back in the middle.
    n = await saidCount();
    await center.click();
    await expect(said).toHaveText(/The address stands in its middle\.$/);
    await saidSince(n).toContain('The address stands in its middle.');
    const f2 = await frame.boundingBox();
    const p2 = await pin.boundingBox();
    expect(Math.abs(f2.x + f2.width / 2 - (p2.x + p2.width / 2))).toBeLessThan(
      2 + off
    );

    // The tool pressed again goes back to Select, and the help with it.
    await tool.click();
    await expect(tool).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#mapReviewHelp')).toHaveText(
      /^Arrow keys move between the dots/
    );
  });

  test('holds still when the messages bar comes and goes under it', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await placeMapFramed(page);
    // The bar comes with the first render's message, often while the map is
    // in use; the band above it changes only the picture's foot, and the map
    // keeps its top and its zoom, so the address and the frame stay put.
    await expect(
      page.locator('#echoDrawer.visible .echo-drawer-toggle')
    ).toBeVisible({ timeout: 60000 });
    const read = () =>
      page.evaluate(() => {
        const box = (s) => {
          const r = document.querySelector(s).getBoundingClientRect();
          return [r.x, r.y, r.width, r.height].map(
            (v) => Math.round(v * 10) / 10
          );
        };
        return {
          foot: getComputedStyle(document.querySelector('.map-review'))
            .getPropertyValue('--drawing-editor-foot')
            .trim(),
          address: box('.map-review-dot--address'),
          frame: box('.map-review-frame'),
          stage: box('.map-review-stage'),
        };
      });
    const settled = async (foot) => {
      await expect.poll(async () => (await read()).foot).toBe(foot);
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r))
          )
      );
      return read();
    };
    const same = (a, b, what) => {
      for (const part of ['address', 'frame']) {
        for (let i = 0; i < 4; i += 1) {
          expect(
            Math.abs(a[part][i] - b[part][i]),
            `${what}: ${part} ${JSON.stringify({ a, b })}`
          ).toBeLessThan(0.5);
        }
      }
    };
    await expect.poll(async () => (await read()).foot).not.toBe('0px');
    await page.evaluate(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r))
        )
    );
    const withBar = await read();
    await page.evaluate(() =>
      document.getElementById('echoDrawer').classList.remove('visible')
    );
    const without = await settled('0px');
    expect(without.stage[3]).toBeGreaterThan(withBar.stage[3]);
    same(withBar, without, 'the bar gone');
    await page.evaluate(() =>
      document.getElementById('echoDrawer').classList.add('visible')
    );
    const back = await settled(withBar.foot);
    same(withBar, back, 'the bar back');
  });

  test('after Move frame a new map size fits the frame again, while a map the person moved stays as they left it', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await placeMapFramed(page);
    const panel = page.locator('#collapseParamPanelBtn');
    const picture = page.locator('.map-review-picture');
    await expect(panel).toHaveAttribute('aria-expanded', 'true');
    const fitted = () =>
      page.evaluate(() => {
        const p = document
          .querySelector('.map-review-picture')
          .getBoundingClientRect();
        const f = document
          .querySelector('.map-review-frame')
          .getBoundingClientRect();
        const inside =
          f.left >= p.left - 1 &&
          f.top >= p.top - 1 &&
          f.right <= p.right + 1 &&
          f.bottom <= p.bottom + 1;
        // Fitted, the frame stands in the middle of the map's height.
        const even = Math.abs(f.top - p.top - (p.bottom - f.bottom)) < 2;
        return inside && even;
      });
    // The map takes its new size, and holds it, before the view is read.
    const panelTo = async (open) => {
      const before = (await picture.boundingBox()).width;
      await panel.click();
      await expect(panel).toHaveAttribute('aria-expanded', String(open));
      await expect
        .poll(async () => (await picture.boundingBox()).width)
        .not.toBeCloseTo(before, 0);
      await expect
        .poll(async () => {
          const a = await picture.boundingBox();
          await page.waitForTimeout(150);
          const b = await picture.boundingBox();
          return a.width === b.width && a.height === b.height;
        })
        .toBe(true);
    };
    const frameDown = async (times) => {
      const said = await spotSaid(page);
      await picture.focus();
      for (let i = 0; i < times; i += 1) await page.keyboard.press('ArrowDown');
      await expect
        .poll(async () => (await spotSaid(page))[1])
        .toBeLessThan(said[1]);
    };
    // Kept, a view keeps its left edge and its width: fitted again, the
    // frame comes to the middle and the width follows the map's shape.
    const keeps = async (was, what) => {
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r))
          )
      );
      const now = await viewOf(page);
      for (const k of ['x', 'w']) {
        expect(now[k], `${what}: ${k}`).toBeCloseTo(was[k], 0);
      }
    };
    // No render under way, so the messages bar comes and goes only here.
    await expect(page.locator('.preview-state-indicator')).not.toHaveClass(
      /state-(pending|rendering)/,
      { timeout: 90_000 }
    );
    await page.locator('[data-action="tool-frame"]').click();
    await frameDown(2);
    expect(await fitted()).toBe(false);

    // A new height alone (the messages bar's band going, then coming back)
    // keeps the view: the frame stays where the person put it.
    const band = async () => {
      const tall = (await picture.boundingBox()).height;
      await page.evaluate(() =>
        document.getElementById('echoDrawer').classList.toggle('visible')
      );
      await expect
        .poll(async () => (await picture.boundingBox()).height)
        .not.toBeCloseTo(tall, 0);
    };
    const moved = await viewOf(page);
    await band();
    await keeps(moved, 'the band gone');
    await band();
    await keeps(moved, 'the band back');

    // A new width (the Customizer closing) fits the frame moved alone again:
    // kept, the wider map's view would make it taller than the map.
    await panelTo(false);
    await expect.poll(fitted).toBe(true);

    // The frame moved, then the map: the view stays as the person left it.
    await frameDown(1);
    await page.keyboard.press('Shift+ArrowRight');
    const panned = await viewOf(page);
    await panelTo(true);
    await keeps(panned, 'the map moved after the frame');

    // A frame moved in a map the person moved: the view stays too.
    await frameDown(1);
    const kept = await viewOf(page);
    await panelTo(false);
    await keeps(kept, 'the frame moved after the map');
  });

  test('passes an axe scan with the map shown', async ({ page }) => {
    await routeServices(page);
    await openRouteMap(page);
    await pickStation(page);
    const results = await new AxeBuilder({ page })
      .include('#mapReviewSurface')
      .analyze();
    expect(
      results.violations,
      results.violations.map((v) => `${v.id}: ${v.help}`).join('\n')
    ).toEqual([]);
  });
});

test.describe('the review map on a phone, 412 x 915', () => {
  test.use({ viewport: { width: 412, height: 915 }, hasTouch: true });

  test('a finger places the destination, drags a dot and pans the map, and the view buttons are a finger wide (S9)', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'a touch through CDP, Chromium only');
    await routeServices(page);
    await openRouteMap(page);
    const toggle = page.locator('#mobileDrawerToggle');
    if (!(await page.locator('#tactileMapAddress').isVisible())) {
      await toggle.tap();
    }
    await pickStation(page);
    if ((await toggle.getAttribute('aria-expanded')) === 'true') {
      await toggle.tap();
    }
    const picture = page.locator('.map-review-picture');
    await expect(picture).toBeInViewport();

    const buttons = page.locator('.map-review .drawing-editor-zoom button');
    await expect(buttons).toHaveCount(7);
    for (let i = 0; i < 7; i += 1) {
      const box = await buttons.nth(i).boundingBox();
      expect
        .soft(box.width, `view button ${i} wide enough`)
        .toBeGreaterThanOrEqual(43.5);
      expect
        .soft(box.height, `view button ${i} tall enough`)
        .toBeGreaterThanOrEqual(43.5);
    }

    // A finger's drag on a dot moves it.
    const dot = page.locator('.map-review-dot--start');
    const before = await dot.boundingBox();
    await fingerDrag(
      page,
      { x: before.x + before.width / 2, y: before.y + before.height / 2 },
      { x: 40, y: 30 }
    );
    await expect
      .poll(async () => (await dot.boundingBox()).x)
      .toBeGreaterThan(before.x + 30);
    await expect(page.locator('#mapReviewSaid')).toHaveText(
      /^Start: (beside|in|near) /
    );

    // A finger's drag on empty ground pans, and the next tap still lands.
    const frame = await picture.boundingBox();
    const startView = await viewOf(page);
    await fingerDrag(
      page,
      { x: frame.x + 40, y: frame.y + frame.height - 60 },
      { x: 60, y: -30 }
    );
    await expect
      .poll(async () => (await viewOf(page)).x)
      .toBeLessThan(startView.x);
    await page.locator('.map-review [data-action="zoom-out"]').tap();
    await expect
      .poll(async () => (await viewOf(page)).w)
      .toBeGreaterThan(startView.w);

    // A finger's tap with Place the destination puts the dot where it lands.
    const place = page.locator('[data-action="tool-place-destination"]');
    await place.tap();
    await expect(place).toHaveAttribute('aria-pressed', 'true');
    const at = await clientOf(page, CLINIC);
    const shown = await picture.boundingBox();
    expect(at.x).toBeGreaterThan(shown.x);
    expect(at.x).toBeLessThan(shown.x + shown.width);
    expect(at.y).toBeGreaterThan(shown.y);
    expect(at.y).toBeLessThan(shown.y + shown.height);
    await page.touchscreen.tap(at.x, at.y);
    await expect(page.locator('#mapReviewSaid')).toHaveText(
      /Destination: in Center on Human Development and Disability Clinic\.$/
    );
    await expect(place).toHaveAttribute('aria-pressed', 'false');
  });

  test('a finger moves the frame with Move frame, both of its buttons a finger wide', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'a touch through CDP, Chromium only');
    test.setTimeout(120_000);
    await placeMapFramed(page);
    const tool = page.locator('[data-action="tool-frame"]');
    const center = page.locator('[data-action="center-frame"]');
    for (const button of [tool, center]) {
      await button.scrollIntoViewIfNeeded();
      const box = await button.boundingBox();
      expect(box.width).toBeGreaterThanOrEqual(43.5);
      expect(box.height).toBeGreaterThanOrEqual(43.5);
    }
    await tool.tap();
    await expect(tool).toHaveAttribute('aria-pressed', 'true');
    const frame = page.locator('.map-review-frame');
    const picture = await page.locator('.map-review-picture').boundingBox();
    const f0 = await frame.boundingBox();
    await fingerDrag(
      page,
      { x: picture.x + picture.width / 2, y: picture.y + picture.height / 2 },
      { x: -40, y: 30 }
    );
    await expect
      .poll(async () => (await frame.boundingBox()).x)
      .toBeLessThan(f0.x - 30);
    await expect(page.locator('#mapReviewSaid')).toHaveText(
      /The address stands in its [a-z ]+: \d+% across, \d+% down\.$/
    );
    await center.tap();
    await expect(page.locator('#mapReviewSaid')).toHaveText(
      /The address stands in its middle\.$/
    );
  });

  test("a finger on a route's label chooses it, each label a finger's target", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await routeServices(page);
    await openRouteMap(page);
    const toggle = page.locator('#mobileDrawerToggle');
    const drawer = async (open) => {
      if (((await toggle.getAttribute('aria-expanded')) === 'true') !== open) {
        await toggle.tap();
      }
      await expect(toggle).toHaveAttribute('aria-expanded', String(open));
    };
    await drawer(true);
    await pickStation(page);
    await drawer(false);
    await page.locator('.map-review [data-action="zoom-out"]').tap();
    await page.locator('[data-action="tool-place-destination"]').tap();
    const at = await clientOf(page, CLINIC);
    await page.touchscreen.tap(at.x, at.y);
    await expect(page.locator('#mapReviewSaid')).toHaveText(
      /Destination: in Center on Human Development and Disability Clinic\.$/
    );
    await drawer(true);
    await page.locator('#tactileMapSteps-next').tap();
    const radios = page.locator('#tactileMapRouteList input[type="radio"]');
    await expect(radios.first()).toBeChecked({ timeout: 30_000 });
    await drawer(false);
    const labels = page.locator('.map-review-route-label:not([display])');
    await expect(labels.first()).toBeVisible();
    for (const box of await labels.evaluateAll((nodes) =>
      nodes.map((n) => n.getBoundingClientRect().toJSON())
    )) {
      expect(box.height).toBeGreaterThanOrEqual(43.5);
      expect(box.width).toBeGreaterThanOrEqual(43.5);
    }
    const other = page.locator(
      '.map-review-route-label:not([display]):not(.is-chosen)'
    );
    const pick = Number(await other.first().getAttribute('data-route'));
    // The Customizer slides away over the map: tap once the label is clear.
    await expect
      .poll(() =>
        other.first().evaluate((label) => {
          const r = label.getBoundingClientRect();
          return label.contains(
            document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
          );
        })
      )
      .toBe(true);
    const box = await other.first().boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(radios.nth(pick)).toBeChecked();
  });
});

// A touch screen held sideways. (layout.css gives a mouse under 768 px wide
// the same layout.) A browser that reports no touch pointer (Playwright's
// Firefox) never matches.
const SIDEWAYS_QUERY =
  '(orientation: landscape) and (pointer: coarse) and (max-height: 500px)';

test.describe('the review map held sideways, 667 x 375', () => {
  test.use({ viewport: { width: 667, height: 375 }, hasTouch: true });

  test('folds the app header away while the Customizer is closed, its own Customizer toggle bringing both back (S6)', async ({
    page,
  }) => {
    await routeServices(page);
    await openRouteMap(page);
    const own = page.locator('.map-review-customizer');
    await expect(own).toBeVisible();
    await expect(page.locator('.app-header')).toBeHidden();
    await expect(own).toHaveAttribute('data-travel-open', 'right');
    await expect(own).toHaveAttribute('aria-expanded', 'false');
    const share = await page.evaluate(
      () =>
        document.querySelector('.map-review-picture').getBoundingClientRect()
          .height / innerHeight
    );
    expect(share).toBeGreaterThanOrEqual(0.4);
    // The row scrolls, so it cuts away what is drawn outside it: each
    // button leaves room in it for its focus ring.
    const room = await page.evaluate(() => {
      const row = document
        .querySelector('.map-review-toolbar')
        .getBoundingClientRect();
      const first = document.querySelector('.map-review-toolbar .btn');
      first.focus();
      const style = getComputedStyle(first);
      const ring =
        parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      const b = first.getBoundingClientRect();
      first.blur();
      return { above: b.top - row.top, below: row.bottom - b.bottom, ring };
    });
    expect(room.ring).toBeGreaterThan(0);
    expect(room.above).toBeGreaterThanOrEqual(room.ring - 0.5);
    expect(room.below).toBeGreaterThanOrEqual(room.ring - 0.5);
    // A button out of sight at the right, scrolled to the row's edge as Tab
    // reaches it (not to the row's end, where the row's own padding is),
    // keeps the room too.
    const steps = await page.evaluate(() => {
      const row = document.querySelector('.map-review-toolbar');
      row.scrollLeft = 0;
      const r = row.getBoundingClientRect();
      const buttons = [...row.querySelectorAll('.btn')];
      buttons[0].focus();
      return buttons
        .slice(0, -1)
        .findIndex((b) => b.getBoundingClientRect().right > r.right);
    });
    expect(steps).toBeGreaterThan(0);
    for (let i = 0; i < steps; i += 1) await page.keyboard.press('Tab');
    const end = await page.evaluate(() => {
      const row = document.querySelector('.map-review-toolbar');
      const r = row.getBoundingClientRect();
      const b = document.activeElement.getBoundingClientRect();
      return { right: r.right - b.right, scrolled: row.scrollLeft };
    });
    expect(end.scrolled).toBeGreaterThan(0);
    expect(end.right).toBeGreaterThanOrEqual(room.ring - 0.5);
    // The map and its credit end above the collapsed messages bar, which
    // comes with the first render's message, after the map.
    const barToggle = page.locator('#echoDrawer .echo-drawer-toggle');
    await expect(barToggle).toBeVisible({ timeout: 60000 });
    const bar = await barToggle.boundingBox();
    await expect
      .poll(async () => {
        const credit = await page.locator('.map-review-credit').boundingBox();
        return credit.y + credit.height;
      })
      .toBeLessThanOrEqual(bar.y + 0.5);
    await own.click();
    await expect(page.locator('#mobileDrawerToggle')).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    await expect(page.locator('.app-header')).toBeVisible();
    await expect(own).toBeHidden();
  });

  test('the row shows an arrow at each edge it has more past', async ({
    page,
  }) => {
    await routeServices(page);
    await openRouteMap(page);
    const row = page.locator('.map-review-toolbar');
    await expect(row).toHaveAttribute('data-more', 'end');
    /** How many light pixels stand in the middle of the row's given edge. */
    const arrowAt = async (side) => {
      const b = await row.boundingBox();
      const png = await page.screenshot({
        clip: {
          x: side === 'end' ? b.x + b.width - 24 : b.x,
          y: b.y + b.height / 2 - 8,
          width: 24,
          height: 16,
        },
      });
      return page.evaluate(async (data) => {
        const img = new Image();
        img.src = `data:image/png;base64,${data}`;
        await img.decode();
        const c = new OffscreenCanvas(img.width, img.height);
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0);
        const px = g.getImageData(0, 0, img.width, img.height).data;
        // The arrow alone: the outer 8 px on either side of it are ground.
        let light = 0;
        for (let i = 0; i < px.length; i += 4) if (px[i] > 200) light++;
        return light / (px.length / 4);
      }, png.toString('base64'));
    };
    expect(await arrowAt('end')).toBeGreaterThan(0.1);
    await row.evaluate((el) => (el.scrollLeft = 40));
    await expect(row).toHaveAttribute('data-more', 'start end');
    expect(await arrowAt('start')).toBeGreaterThan(0.1);
    await row.evaluate((el) => (el.scrollLeft = el.scrollWidth));
    await expect(row).toHaveAttribute('data-more', 'start');
    // Reached by Tab from the other end, each button stands clear of them.
    await row.evaluate((el) => {
      el.scrollLeft = 0;
      el.querySelector('.btn').focus();
    });
    const count = await row.locator('.btn:visible').count();
    for (let i = 1; i < count; i++) {
      await page.keyboard.press('Tab');
      const clear = await row.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const b = document.activeElement.getBoundingClientRect();
        const more = el.dataset.more ?? '';
        return {
          name: document.activeElement.textContent,
          left: b.left - r.left >= (more.includes('start') ? 20 : 0),
          right: r.right - b.right >= (more.includes('end') ? 20 : 0),
        };
      });
      expect(clear).toMatchObject({ left: true, right: true });
    }
  });

  test('fits the routes again when the Customizer closes, until the map is moved', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await routeServices(page);
    await openRouteMap(page);
    test.skip(
      !(await page.evaluate((q) => matchMedia(q).matches, SIDEWAYS_QUERY)),
      'this browser does not report a touch screen held sideways'
    );
    const toggle = page.locator('#mobileDrawerToggle');
    const drawer = async (open) => {
      if (((await toggle.getAttribute('aria-expanded')) === 'true') !== open) {
        await page
          .locator(open ? '.map-review-customizer' : '#mobileDrawerToggle')
          .click();
      }
      await expect(toggle).toHaveAttribute('aria-expanded', String(open));
    };
    await drawer(true);
    await pickStation(page);
    await drawer(false);
    // The picture grows as the Customizer closes: read where the clinic is
    // once its size holds still.
    const picture = page.locator('.map-review-picture');
    await expect
      .poll(async () => {
        const a = await picture.boundingBox();
        await page.waitForTimeout(150);
        const b = await picture.boundingBox();
        return a.width === b.width && a.height === b.height;
      })
      .toBe(true);
    await page.locator('.map-review [data-action="zoom-out"]').click();
    await page.locator('[data-action="tool-place-destination"]').click();
    const at = await clientOf(page, CLINIC);
    await page.mouse.click(at.x, at.y);
    await expect(page.locator('#mapReviewSaid')).toHaveText(
      /Destination: in Center on Human Development and Disability Clinic\.$/
    );
    await drawer(true);
    await page.locator('#tactileMapSteps-next').click();
    await expect(
      page.locator('#tactileMapRouteList input[type="radio"]').first()
    ).toBeChecked({ timeout: 30_000 });
    await drawer(false);
    // Fitted with the Customizer open, the routes would shrink to about an
    // eighth of the map's width once it closes (measured 13 percent); fitted
    // again, on this short map limited by its height, about a fifth (23
    // percent), and both dots stand inside it.
    const spread = () =>
      page.evaluate(() => {
        const pic = document
          .querySelector('.map-review-picture')
          .getBoundingClientRect();
        const boxes = [...document.querySelectorAll('.map-review-route')].map(
          (p) => p.getBoundingClientRect()
        );
        const left = Math.min(...boxes.map((b) => b.left));
        const right = Math.max(...boxes.map((b) => b.right));
        const inside = [...document.querySelectorAll('.map-review-dot')].every(
          (d) => {
            const b = d.getBoundingClientRect();
            const x = b.left + b.width / 2;
            const y = b.bottom - 4;
            return (
              x > pic.left && x < pic.right && y > pic.top && y < pic.bottom
            );
          }
        );
        return { share: (right - left) / pic.width, inside };
      });
    await expect.poll(async () => (await spread()).share).toBeGreaterThan(0.18);
    expect((await spread()).inside).toBe(true);
    // Moved by the person, the view stays as they left it.
    await page.locator('.map-review [data-action="zoom-out"]').click();
    const moved = await viewOf(page);
    await drawer(true);
    await drawer(false);
    expect((await viewOf(page)).w).toBeCloseTo(moved.w, 0);
  });

  test('frames the ground on most of the short map, the address pin whole at the frame edge', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await routeServices(page);
    await openRouteMap(page, 'place');
    test.skip(
      !(await page.evaluate((q) => matchMedia(q).matches, SIDEWAYS_QUERY)),
      'this browser does not report a touch screen held sideways'
    );
    const toggle = page.locator('#mobileDrawerToggle');
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') {
      await page.locator('.map-review-customizer').click();
    }
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await page
      .locator('#tactileMapAddress')
      .fill('University of Washington Station');
    await page.locator('#tactileMapSearch').click();
    await page.locator('#tactileMapPlace1').check();
    await goToStep(page, 2);
    await expect(page.locator('.map-review-frame')).toHaveCount(1);
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const read = () =>
      page.evaluate(() => {
        const p = document
          .querySelector('.map-review-picture')
          .getBoundingClientRect();
        const f = document
          .querySelector('.map-review-frame')
          .getBoundingClientRect();
        const pin = document
          .querySelector('.map-review-dot--address .map-review-dot-pin')
          .getBoundingClientRect();
        return {
          share: f.height / p.height,
          pinWhole: pin.top >= p.top - 0.5 && pin.bottom <= p.bottom + 0.5,
        };
      });
    // Beside the open Customizer the map is about 110 px tall: the frame
    // takes about half of it, where a fixed margin left it a fifth.
    await expect.poll(async () => (await read()).share).toBeGreaterThan(0.4);
    // The messages bar arrives after the fit and shortens the map; the
    // frame is fitted again, whole above the credit line.
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            getComputedStyle(document.querySelector('.map-review'))
              .getPropertyValue('--drawing-editor-foot')
              .trim()
          ),
        { timeout: 60000 }
      )
      .not.toBe('0px');
    const whole = () =>
      page.evaluate(() => {
        const p = document
          .querySelector('.map-review-picture')
          .getBoundingClientRect();
        const f = document
          .querySelector('.map-review-frame')
          .getBoundingClientRect();
        const credit = document
          .querySelector('.map-review-credit')
          .getBoundingClientRect();
        return f.top >= p.top - 0.5 && f.bottom <= credit.top + 0.5;
      });
    await expect.poll(whole).toBe(true);
    expect((await read()).share).toBeGreaterThan(0.4);
    // The address held at the frame's top edge, then Fit: its pin's head
    // stays on the map.
    await page.locator('[data-action="tool-frame"]').click();
    await page.locator('.map-review-picture').focus();
    for (let i = 0; i < 12; i += 1) await page.keyboard.press('ArrowDown');
    await expect
      .poll(async () => (await spotSaid(page))[1])
      .toBeLessThanOrEqual(3);
    await page.locator('.map-review [data-action="fit"]').click();
    await expect.poll(async () => (await read()).pinWhole).toBe(true);
    expect((await read()).share).toBeGreaterThan(0.4);
  });
});
