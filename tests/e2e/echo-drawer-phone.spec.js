/**
 * E2E tests for the preview's OpenSCAD Messages bar at phone width: it stays
 * above the Actions and Camera bar, open and folded, so the messages can be
 * folded, opened again and read in the full console; and the bar is named
 * by the words it shows.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect, devices } from '@playwright/test'
import { Buffer } from 'node:buffer'

const WARNING_MODEL = {
  name: 'echo-warning.scad',
  mimeType: 'text/plain',
  buffer: Buffer.from(
    'size = 5; // [1:20]\ncube(size);\necho("marker");\necho(undefined_thing);\n'
  ),
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true')
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true')
  })
})

/** Whether a press at the middle of this element reaches it. */
async function reachable(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el || !el.offsetParent) return `${sel} is not shown`
    const r = el.getBoundingClientRect()
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    if (top && el.contains(top)) return true
    return `${sel} is under ${top?.id || top?.className || top?.tagName}`
  }, selector)
}

/** The model with a warning, open and rendered: its messages bar shows. */
async function openTheWarningModel(page, press) {
  await page.goto('/')
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    state: 'attached',
    timeout: 180_000,
  })
  await page.locator('#fileInput').setInputFiles(WARNING_MODEL)
  const notNow = page.locator('#saveProjectNotNow')
  try {
    await notNow.waitFor({ state: 'visible', timeout: 30_000 })
    await press(notNow)
  } catch {
    // Not every load raises the save prompt
  }
  await expect(page.locator('.preview-state-indicator')).toHaveClass(
    /state-current/,
    { timeout: 120_000 }
  )
}

async function foldAndOpenTheMessages(page, press) {
  await openTheWarningModel(page, press)

  const bar = page.locator('#echoDrawerToggle')
  await expect(bar).toBeVisible({ timeout: 15_000 })
  // Named by what it shows, so saying the words reaches it.
  await expect(bar).toHaveAccessibleName(
    (await page.locator('#echoDrawerLabel').textContent()).trim()
  )
  await expect(bar).toHaveAccessibleName(/^OpenSCAD Messages \(/)
  // A warning opens the messages by itself.
  await expect(bar).toHaveAttribute('aria-expanded', 'true')
  expect(await reachable(page, '#echoDrawerToggle')).toBe(true)
  expect(await reachable(page, '#echoViewConsoleBtn')).toBe(true)

  await press(bar)
  await expect(bar).toHaveAttribute('aria-expanded', 'false')
  expect(await reachable(page, '#echoDrawerToggle')).toBe(true)

  await press(bar)
  await expect(bar).toHaveAttribute('aria-expanded', 'true')
  expect(await reachable(page, '#echoViewConsoleBtn')).toBe(true)
  await press(page.locator('#echoViewConsoleBtn'))
  await expect(page.locator('#consoleOutputModal')).toBeVisible()
}

test.describe('at 412 x 839', () => {
  test.use({ viewport: { width: 412, height: 839 } })

  test('the messages bar stays reachable when folded and opened again', async ({
    page,
  }) => {
    await foldAndOpenTheMessages(page, (locator) => locator.click())
  })
})

// The descriptor's own browser type would force a worker of its own.
// eslint-disable-next-line no-unused-vars
const { defaultBrowserType, ...pixel7 } = devices['Pixel 7']

test.describe('on a Pixel 7, by touch', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'only Chromium emulates a phone, with touch'
  )
  test.use(pixel7)

  test('the messages bar stays reachable when folded and opened again', async ({
    page,
  }) => {
    await foldAndOpenTheMessages(page, (locator) => locator.tap())
  })
})

/**
 * What of the status line and the ready badge shows against the messages:
 * a part on screen over the bar's name, above the preview's top edge, or
 * under the open drawer's edge. Read in the page; a faded part shows nothing.
 */
function readLineAndBadge() {
  const section = document.getElementById('previewCanvasSection')
  const drawer = document.getElementById('echoDrawer')
  const name = document.getElementById('echoDrawerLabel')
  const line = document.getElementById('previewStatusBar')
  const badge = document.querySelector('.preview-state-indicator')
  const shown = (el) =>
    Boolean(el) &&
    el.checkVisibility() &&
    Number(getComputedStyle(el).opacity) > 0.01
  const s = section.getBoundingClientRect()
  const d = drawer.getBoundingClientRect()
  const n = name.getBoundingClientRect()
  const l = line.getBoundingClientRect()
  const b = badge?.getBoundingClientRect()
  const overName =
    Math.max(0, Math.min(l.right, n.right) - Math.max(l.left, n.left)) *
    Math.max(0, Math.min(l.bottom, n.bottom) - Math.max(l.top, n.top))
  const there = drawer.classList.contains('visible')
  return {
    open: there && !drawer.classList.contains('collapsed'),
    lineShown: shown(line),
    lineOverName: shown(line) && overName > 0.5,
    lineCutAtTop: shown(line) && l.top < s.top - 0.5,
    lineUnderDrawer: shown(line) && there && d.top < l.bottom - 0.5,
    badgeUnderDrawer: Boolean(
      shown(badge) && there && b && d.top < b.bottom - 0.5
    ),
    // Faded, the line stays in the page, so a screen reader still hears it.
    lineInPage: line.checkVisibility() && line.textContent.trim().length > 0,
    lineText: line.textContent.replace(/\s+/g, ' ').trim(),
  }
}

// Held sideways the open messages fill the preview. The status line (pinned
// to the preview's top under 768 px wide, resting on the drawer from 768 px)
// and the ready badge give way while the open drawer reaches them, and come
// back when it shuts.
for (const size of [
  { width: 667, height: 375 },
  { width: 844, height: 390 },
]) {
  test.describe(`held sideways at ${size.width} x ${size.height}, by touch`, () => {
    test.skip(
      ({ browserName }) => browserName !== 'chromium',
      'only Chromium emulates a phone, with touch'
    )
    test.use({ viewport: size, hasTouch: true, isMobile: true })

    test('the open messages show no status line or badge over them', async ({
      page,
    }) => {
      test.setTimeout(240_000)
      await openTheWarningModel(page, (locator) => locator.tap())
      const bar = page.locator('#echoDrawerToggle')
      await expect(bar).toBeVisible({ timeout: 15_000 })
      await expect(bar).toHaveAttribute('aria-expanded', 'true')

      await expect
        .poll(
          async () => {
            const m = await page.evaluate(readLineAndBadge)
            return {
              lineOverName: m.lineOverName,
              lineCutAtTop: m.lineCutAtTop,
              lineUnderDrawer: m.lineUnderDrawer,
              badgeUnderDrawer: m.badgeUnderDrawer,
            }
          },
          {
            message:
              'open, nothing of the status line or the badge shows over the messages or past the preview',
            timeout: 5_000,
          }
        )
        .toEqual({
          lineOverName: false,
          lineCutAtTop: false,
          lineUnderDrawer: false,
          badgeUnderDrawer: false,
        })
      const open = await page.evaluate(readLineAndBadge)
      expect(
        open.lineInPage,
        `the line stays in the page: "${open.lineText}"`
      ).toBe(true)

      await bar.tap()
      await expect(bar).toHaveAttribute('aria-expanded', 'false')
      await expect
        .poll(async () => (await page.evaluate(readLineAndBadge)).lineShown, {
          message: 'the line comes back when the messages shut',
          timeout: 5_000,
        })
        .toBe(true)
      const shut = await page.evaluate(readLineAndBadge)
      expect(shut.lineCutAtTop, 'shut, the line is whole in the preview').toBe(
        false
      )
      expect(shut.lineUnderDrawer, 'shut, the line is clear of the bar').toBe(
        false
      )
    })
  })
}
