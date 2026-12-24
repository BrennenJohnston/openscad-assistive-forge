/**
 * The largest corner radius still draws the part.
 *
 * A radius of exactly half a side leaves nothing for the model to round, and
 * the whole charm or plate used to vanish with an error, or, on the braille
 * charm, to leave its dots with no charm under them. Every model that rounds a
 * rectangle is opened here at that radius, and its width is measured.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test'

const CASES = [
  {
    example: 'nasif-charm-maker',
    wide: 30,
    params: {
      charm_shape: 'rounded_rect',
      charm_width: 30,
      charm_height: 30,
      corner_radius: 15,
    },
  },
  {
    example: 'braille-charm',
    wide: 30,
    params: {
      charm_shape: 'rounded_rect',
      charm_width: 30,
      charm_height: 30,
      corner_radius: 15,
    },
  },
  {
    example: 'q-charm',
    wide: 22,
    params: { charm_height: 8, profile_corner_radius: 4 },
  },
  {
    example: 'logo-plate',
    wide: 60,
    params: { plate_depth: 20, corner_radius: 10 },
  },
]

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true')
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true')
  })
})

for (const { example, wide, params } of CASES) {
  test(`${example} is drawn with its corners fully round`, async ({ page }) => {
    test.setTimeout(180_000)
    await page.goto(
      `/?example=${example}#v=1&params=${encodeURIComponent(JSON.stringify(params))}`
    )
    const state = page.locator('.preview-state-indicator')
    await expect(state).toHaveClass(/state-(current|error)/, {
      timeout: 150_000,
    })
    await expect(state).toHaveClass(/state-current/)
    const width = await page.evaluate(() => {
      const { geometry } = window.previewManager.mesh
      geometry.computeBoundingBox()
      return geometry.boundingBox.max.x - geometry.boundingBox.min.x
    })
    expect(Math.abs(width - wide)).toBeLessThan(0.1)
    for (const [name, value] of Object.entries(params)) {
      await expect(page.locator(`#param-${name}`)).toHaveValue(String(value))
    }
  })
}
