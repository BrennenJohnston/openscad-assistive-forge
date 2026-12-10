import { test, expect } from '@playwright/test';

// A thin plate seen from far, the way a tactile map sits in the 3D preview.
//
// 1. The bed grid is the ground under the model. A thin plate used to show
//    the grid straight through itself: a surface sits a little behind its own
//    depth (the polygon offset that keeps its edge lines clean), and from far
//    that is more than a 0.4 mm plate is thick. No depth test can say "under"
//    there, so the grid is drawn first.
//
//    The proof is four frames of one pose: nothing, the model alone, the grid
//    alone, both. The grid alone shows where its lines run; the model alone
//    shows where the model is. Where both hold, the frame with both must
//    equal the model alone. Two more counts keep that from passing on
//    nothing: the grid has to run under the model, and it has to be seen
//    beside it.
//
// 2. The plate's top is one color. With the camera's near distance fixed at
//    0.1 mm, one depth step a meter away was wider than the plate, and its
//    underside (drawn in the back-face color) showed through the top in bands.

const WASM_READY_TIMEOUT = 180_000;

// Long enough to send the camera far back, 0.4 mm thick, and narrower than
// the bed so the grid shows on both sides of it.
const THIN_STRIP = 'translate([-190, -45, 0]) cube([380, 90, 0.4]);';

// As large as a four-plate map, so the camera stands about a meter away.
const MAP_SIZE_PLATE = 'translate([-190, -210, 0]) cube([387, 427, 0.4]);';

async function loadModel(page, scad) {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true');
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true');
  });
  await page.goto('/');
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    state: 'attached',
    timeout: WASM_READY_TIMEOUT,
  });
  await page.locator('#fileInput').setInputFiles({
    name: 'thin-plate.scad',
    mimeType: 'text/plain',
    buffer: Buffer.from(scad),
  });
  await expect(page.locator('#welcomeScreen')).toBeHidden({ timeout: 30_000 });
  const notNowBtn = page.locator('#saveProjectNotNow');
  try {
    await notNowBtn.waitFor({ state: 'visible', timeout: 3_000 });
    await notNowBtn.click();
  } catch {
    // Save-project modal did not appear; nothing to dismiss.
  }
}

async function skipWithoutModelOnScreen(page) {
  const canvases = await page.locator('.preview-panel canvas').count();
  test.skip(canvases === 0, 'no WebGL renderer: nothing is drawn');
  const indicator = page.locator('.preview-state-indicator');
  await expect
    .poll(
      async () => (await indicator.getAttribute('class').catch(() => '')) ?? '',
      { timeout: 120_000 }
    )
    .toMatch(/state-current|state-error/);
  const cls = (await indicator.getAttribute('class').catch(() => '')) ?? '';
  test.skip(
    /state-error/.test(cls),
    'preview render failed in this environment: no model to stand on the bed'
  );
  await page.waitForFunction(() => window.previewManager?.mesh, null, {
    timeout: 60_000,
  });
}

/**
 * Four frames of the pose the camera is in, counted in the page. Reads inside
 * a nested requestAnimationFrame so the draw buffer is valid without
 * preserveDrawingBuffer (the pattern axis-depth-truth.spec.js uses).
 */
function gridAgainstModel(page) {
  return page.evaluate(async () => {
    const pm = window.previewManager;
    const frame = (grid, model) =>
      new Promise((resolve) => {
        pm.gridHelper.visible = grid;
        pm.mesh.visible = model;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            const canvas = document.querySelector('.preview-panel canvas');
            const gl =
              canvas &&
              (canvas.getContext('webgl2') || canvas.getContext('webgl'));
            if (!gl) {
              resolve(null);
              return;
            }
            const px = new Uint8Array(canvas.width * canvas.height * 4);
            gl.readPixels(
              0,
              0,
              canvas.width,
              canvas.height,
              gl.RGBA,
              gl.UNSIGNED_BYTE,
              px
            );
            resolve({ px, w: canvas.width, h: canvas.height });
          });
        });
      });

    const nothing = await frame(false, false);
    const modelAlone = await frame(false, true);
    const gridAlone = await frame(true, false);
    const both = await frame(true, true);
    pm.gridHelper.visible = true;
    pm.mesh.visible = true;
    if (!nothing || !modelAlone || !gridAlone || !both) return null;

    const { w, h } = nothing;
    const differ = (a, b, i) =>
      Math.abs(a[i] - b[i]) +
        Math.abs(a[i + 1] - b[i + 1]) +
        Math.abs(a[i + 2] - b[i + 2]) >
      12;
    const onModel = new Uint8Array(w * h);
    for (let p = 0; p < w * h; p++) {
      onModel[p] = differ(modelAlone.px, nothing.px, p * 4) ? 1 : 0;
    }
    // Three pixels in from the model's outline, so its smoothed edge, where
    // the grid beside it rightly shows, is left out.
    const R = 3;
    const wellInside = (x, y) => {
      for (let dy = -R; dy <= R; dy++) {
        for (let dx = -R; dx <= R; dx++) {
          if (!onModel[(y + dy) * w + x + dx]) return false;
        }
      }
      return true;
    };

    let underModel = 0;
    let overModel = 0;
    let seenBeside = 0;
    for (let y = R; y < h - R; y++) {
      for (let x = R; x < w - R; x++) {
        const p = y * w + x;
        if (!differ(gridAlone.px, nothing.px, p * 4)) continue;
        if (!onModel[p]) {
          if (differ(both.px, nothing.px, p * 4)) seenBeside++;
        } else if (wellInside(x, y)) {
          underModel++;
          if (differ(both.px, modelAlone.px, p * 4)) overModel++;
        }
      }
    }
    return { underModel, overModel, seenBeside };
  });
}

const POSES = [
  ['from above', () => window.previewManager.setCameraView('diagonal')],
  [
    'from low over the bed',
    () => {
      const pm = window.previewManager;
      pm.setCameraView('diagonal');
      pm.rotateVertical(-0.42);
    },
  ],
  [
    'from below',
    () => {
      const pm = window.previewManager;
      pm.setCameraView('diagonal');
      pm.rotateVertical(-1.3);
    },
  ],
];

async function expectGridUnderModel(page, strength) {
  for (const [name, pose] of POSES) {
    await page.evaluate(pose);
    await page.waitForTimeout(300);
    const seen = await gridAgainstModel(page);
    test.skip(seen === null, 'WebGL context not readable');
    const where = `${name}, grid at ${strength}`;
    expect(
      seen.underModel,
      `${where}: no grid line runs under the model, so nothing is proved`
    ).toBeGreaterThan(500);
    expect(
      seen.seenBeside,
      `${where}: the grid is not seen beside the model, so the probe is blind`
    ).toBeGreaterThan(500);
    expect(
      seen.overModel,
      `${where}: ${seen.overModel} of ${seen.underModel} grid pixels under the model drew over it`
    ).toBe(0);
  }
}

test.describe('A thin plate in the 3D preview', () => {
  test('a thin plate hides the grid it stands on, from above and from below, at full strength and faded', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await loadModel(page, THIN_STRIP);
    await skipWithoutModelOnScreen(page);
    await page.evaluate(() => window.previewManager.toggleGrid(true));

    await expectGridUnderModel(page, '100%');

    // A bed size or theme change makes a new grid, younger than the model.
    // Left to itself the renderer would then draw the grid after the model.
    await page.evaluate(() => {
      const pm = window.previewManager;
      pm.setGridSize(pm.gridConfig.widthMm, pm.gridConfig.heightMm);
    });
    await expectGridUnderModel(page, '100%, made after the model');

    // A faded grid blends, and the renderer draws blended things last unless
    // told otherwise: the same claim has to hold for it.
    await page.evaluate(() => window.previewManager.setGridOpacity(40));
    await expectGridUnderModel(page, '40%');
  });

  test('the grid opacity setting takes at once and outlives a bed size change', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await loadModel(page, THIN_STRIP);
    await skipWithoutModelOnScreen(page);

    // The mean distance of the grid's pixels from the ground's color, with
    // the model out of the way.
    const gridStrength = () =>
      page.evaluate(
        () =>
          new Promise((resolve) => {
            const pm = window.previewManager;
            pm.mesh.visible = false;
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                const canvas = document.querySelector('.preview-panel canvas');
                const gl =
                  canvas &&
                  (canvas.getContext('webgl2') || canvas.getContext('webgl'));
                if (!gl) {
                  resolve(null);
                  return;
                }
                const px = new Uint8Array(canvas.width * canvas.height * 4);
                gl.readPixels(
                  0,
                  0,
                  canvas.width,
                  canvas.height,
                  gl.RGBA,
                  gl.UNSIGNED_BYTE,
                  px
                );
                let count = 0;
                let sum = 0;
                for (let i = 0; i < px.length; i += 4) {
                  const d =
                    Math.abs(px[i] - px[0]) +
                    Math.abs(px[i + 1] - px[1]) +
                    Math.abs(px[i + 2] - px[2]);
                  if (d > 6) {
                    count++;
                    sum += d;
                  }
                }
                resolve(count ? sum / count : 0);
              });
            });
          })
      );

    await page.evaluate(() => {
      const pm = window.previewManager;
      pm.toggleGrid(true);
      pm.setCameraView('diagonal');
    });
    await page.waitForTimeout(300);
    const full = await gridStrength();
    test.skip(full === null, 'WebGL context not readable');
    expect(full, 'no grid on screen: the probe is blind').toBeGreaterThan(10);

    await page.evaluate(() => window.previewManager.setGridOpacity(30));
    const faded = await gridStrength();
    expect(
      faded,
      `the grid at 30% (${faded}) is as strong as at 100% (${full})`
    ).toBeLessThan(full * 0.6);

    await page.evaluate(() => {
      const pm = window.previewManager;
      pm.setGridSize(pm.gridConfig.widthMm, pm.gridConfig.heightMm);
    });
    const afterBedSize = await gridStrength();
    expect(
      afterBedSize,
      `a bed size change put the grid back to full strength (${afterBedSize})`
    ).toBeLessThan(full * 0.6);
  });

  test('the top of a map-size plate is one color: its underside does not show through', async ({
    page,
  }) => {
    test.setTimeout(300_000);
    await loadModel(page, MAP_SIZE_PLATE);
    await skipWithoutModelOnScreen(page);
    await page.evaluate(() => {
      const pm = window.previewManager;
      pm.toggleGrid(false);
      pm.setCameraView('diagonal');
    });
    await page.waitForTimeout(300);

    // The flat top is lit evenly, so its pixels share one color. Counted
    // against the commonest color, a few pixels in from the outline.
    const seen = await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              const canvas = document.querySelector('.preview-panel canvas');
              const gl =
                canvas &&
                (canvas.getContext('webgl2') || canvas.getContext('webgl'));
              if (!gl) {
                resolve(null);
                return;
              }
              const w = canvas.width;
              const h = canvas.height;
              const px = new Uint8Array(w * h * 4);
              gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
              const far = (i, r, g, b, limit) =>
                Math.abs(px[i] - r) +
                  Math.abs(px[i + 1] - g) +
                  Math.abs(px[i + 2] - b) >
                limit;
              const onModel = new Uint8Array(w * h);
              for (let p = 0; p < w * h; p++) {
                onModel[p] = far(p * 4, px[0], px[1], px[2], 12) ? 1 : 0;
              }
              const R = 3;
              const inside = [];
              for (let y = R; y < h - R; y++) {
                for (let x = R; x < w - R; x++) {
                  let all = true;
                  for (let dy = -R; dy <= R && all; dy++) {
                    for (let dx = -R; dx <= R; dx++) {
                      if (!onModel[(y + dy) * w + x + dx]) {
                        all = false;
                        break;
                      }
                    }
                  }
                  if (all) inside.push((y * w + x) * 4);
                }
              }
              const counts = new Map();
              for (const i of inside) {
                const key =
                  ((px[i] >> 3) << 10) |
                  ((px[i + 1] >> 3) << 5) |
                  (px[i + 2] >> 3);
                counts.set(key, (counts.get(key) || 0) + 1);
              }
              let commonest = 0;
              let most = 0;
              for (const [key, n] of counts) {
                if (n > most) {
                  most = n;
                  commonest = key;
                }
              }
              const r = ((commonest >> 10) & 31) * 8 + 4;
              const g = ((commonest >> 5) & 31) * 8 + 4;
              const b = (commonest & 31) * 8 + 4;
              let other = 0;
              for (const i of inside) if (far(i, r, g, b, 60)) other++;
              const pm = window.previewManager;
              resolve({
                inside: inside.length,
                other,
                distance: pm.camera.position.distanceTo(pm.controls.target),
                near: pm.camera.near,
              });
            });
          });
        })
    );
    test.skip(seen === null, 'WebGL context not readable');

    expect(
      seen.inside,
      'the plate is not on screen, so nothing is proved'
    ).toBeGreaterThan(20_000);
    expect(
      seen.distance,
      'the camera stands too near for the fault to show'
    ).toBeGreaterThan(700);
    expect(
      seen.other,
      `${seen.other} of ${seen.inside} pixels of the plate's top are not its color (near ${seen.near} mm at ${Math.round(seen.distance)} mm)`
    ).toBeLessThan(seen.inside * 0.005);
  });
});
