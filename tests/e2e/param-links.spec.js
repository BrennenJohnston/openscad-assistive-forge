/**
 * E2E tests for the shared parameter link.
 *
 * The app writes the user's non-default parameter values into the URL fragment
 * as `#v=1&params=<json>`. These tests pin the whole round trip: a link's values
 * reach the controls, out-of-range and unknown values are refused loudly, and a
 * fragment the app did not write survives everything the app does to the URL.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test'
import { answerDraftQuestion, waitForDraft } from './helpers/draft-question.js'

const payload = (params) =>
  `#v=1&params=${encodeURIComponent(JSON.stringify(params))}`

// Records every announcement so an assertion never has to win a race against
// the next status line. The status area is overwritten within a second by the
// render pipeline; the history is what proves the message was delivered.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true')
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true')
    window.__announcements = []
    document.addEventListener('DOMContentLoaded', () => {
      const announcer = document.getElementById('srAnnouncer')
      if (!announcer) return
      new MutationObserver(() => {
        const text = announcer.textContent.trim()
        if (text) window.__announcements.push(text)
      }).observe(announcer, {
        childList: true,
        characterData: true,
        subtree: true,
      })
    })
  })
})

async function openSimpleBox(page, fragment = '', { draft } = {}) {
  await page.goto(`/?example=simple-box${fragment}`)
  await page
    .locator('.param-control')
    .first()
    .waitFor({ state: 'attached', timeout: 40000 })
  if (draft) await answerDraftQuestion(page, draft)
  const notNow = page.locator('#saveProjectNotNow')
  try {
    await notNow.waitFor({ state: 'visible', timeout: 2000 })
    await notNow.click()
    await notNow.waitFor({ state: 'hidden', timeout: 3000 })
  } catch {
    // This example does not raise the save prompt on every run
  }
  const expandAll = page.locator('#expandAllGroupsBtn')
  if (await expandAll.isVisible().catch(() => false)) {
    await expandAll.click()
  }
}

async function announcements(page) {
  return page.evaluate(() => window.__announcements || [])
}

test.describe('Shared parameter links', () => {
  test('restores a shared value into the control', async ({ page }) => {
    await openSimpleBox(page, payload({ width: 77 }))

    await expect(page.locator('#param-width')).toHaveValue('77')
    await expect(page.locator('#param-width-spinbox')).toHaveValue('77')
  })

  test('leaves parameters the link does not mention at their defaults', async ({
    page,
  }) => {
    await openSimpleBox(page, payload({ width: 77 }))

    await expect(page.locator('#param-width')).toHaveValue('77')
    await expect(page.locator('#param-depth')).toHaveValue('40')
    await expect(page.locator('#param-height')).toHaveValue('30')
  })

  test('clamps an out-of-range value and says that it did', async ({ page }) => {
    // simple_box.scad declares width = 50; // [10:100]
    await openSimpleBox(page, payload({ width: 999 }))

    await expect(page.locator('#param-width')).toHaveValue('100')
    // A notice that stays until dismissed names the parameter and the
    // number, rather than saying only that something was adjusted.
    await expect
      .poll(
        async () =>
          (await announcements(page)).some((line) =>
            line.includes('width was set to 999')
          ),
        { timeout: 15000 }
      )
      .toBe(true)
  })

  test('drops a parameter the model does not have, and says that it did', async ({
    page,
  }) => {
    await openSimpleBox(page, payload({ not_a_real_parameter: 5 }))

    await expect
      .poll(
        async () =>
          (await announcements(page)).some((line) =>
            line.includes('not_a_real_parameter is not a parameter')
          ),
        { timeout: 15000 }
      )
      .toBe(true)
    await expect
      .poll(async () => page.evaluate(() => window.location.hash), {
        timeout: 15000,
      })
      .not.toContain('not_a_real_parameter')
  })

  test('keeps a fragment key it did not write', async ({ page }) => {
    // The deep-link cleanup used to compose the post-load URL from the path and
    // query alone, and the writer used to replace the whole fragment.
    await openSimpleBox(page, '#big=keep-me-please')

    await expect
      .poll(async () => page.evaluate(() => window.location.hash), {
        timeout: 15000,
      })
      .toContain('big=keep-me-please')

    await page.waitForTimeout(2000)
    expect(await page.evaluate(() => window.location.hash)).toContain(
      'big=keep-me-please'
    )
  })

  test('writes a changed value into the fragment without evicting a foreign key', async ({
    page,
  }) => {
    await openSimpleBox(page, '#big=keep-me-please')

    const spinbox = page.locator('#param-width-spinbox')
    await expect(spinbox).toBeVisible({ timeout: 15000 })
    await spinbox.fill('66')
    await spinbox.dispatchEvent('change')

    await expect
      .poll(async () => page.evaluate(() => window.location.hash), {
        timeout: 15000,
      })
      .toContain(encodeURIComponent('"width":66'))
    expect(await page.evaluate(() => window.location.hash)).toContain(
      'big=keep-me-please'
    )
  })

  test('the notice about changed values stays until it is dismissed', async ({
    page,
  }) => {
    // A status line alone would stand for about 660 ms before the render
    // replaced it, so someone who looked up late would never learn their
    // number had changed.
    await openSimpleBox(
      page,
      payload({ width: 999, hole_count: 0, not_a_real_parameter: 5 })
    )

    const notice = page.locator('.parameter-notice')
    await expect(notice).toBeVisible({ timeout: 20000 })

    // Each line names the parameter, what the link asked for, and what it is
    // now - not a general apology.
    await expect(notice).toContainText(
      'width was set to 999, above the highest allowed value. It is now 100.'
    )
    await expect(notice).toContainText(
      'hole_count was set to 0, below the lowest allowed value. It is now 1.'
    )
    await expect(notice).toContainText(
      'not_a_real_parameter is not a parameter of this design'
    )

    // The controls agree with what the notice says.
    await expect(page.locator('#param-width')).toHaveValue('100')
    await expect(page.locator('#param-hole_count')).toHaveValue('1')

    // Long after the status line has moved on to the render, it is still here.
    await expect
      .poll(async () => page.locator('#statusArea').textContent(), {
        timeout: 30000,
      })
      .not.toContain('adjusted')
    await expect(notice).toBeVisible()

    // And it goes when asked, by keyboard.
    await page.locator('.parameter-notice-dismiss').focus()
    await page.keyboard.press('Enter')
    await expect(notice).toHaveCount(0)
  })

  test('letters in a number setting keep the design\'s own number, and are named', async ({
    page,
  }) => {
    await openSimpleBox(page, payload({ width: 'abc', height: '45' }))
    await expect(page.locator('.parameter-notice')).toContainText(
      'width was set to "abc", which is not a number, so the design\'s own value was kept.'
    )
    await expect(page.locator('#param-width-spinbox')).toHaveValue('50')
    await expect(page.locator('#param-height-spinbox')).toHaveValue('45')
  })

  test('a link that fits raises no notice at all', async ({ page }) => {
    await openSimpleBox(page, payload({ width: 77 }))
    await expect(page.locator('#param-width')).toHaveValue('77')
    // Nothing was changed, so there is nothing to say.
    await expect(page.locator('.parameter-notice')).toHaveCount(0)
  })

  test('a link written by the app reloads into the same values', async ({
    page,
  }) => {
    await openSimpleBox(page)

    const spinbox = page.locator('#param-width-spinbox')
    await expect(spinbox).toBeVisible({ timeout: 15000 })
    await spinbox.fill('88')
    await spinbox.dispatchEvent('change')

    await expect
      .poll(async () => page.evaluate(() => window.location.hash), {
        timeout: 15000,
      })
      .toContain('params=')
    const shared = await page.evaluate(() => window.location.hash)

    // The edit left a draft; the link, not the draft, is what is opened here.
    // The draft is written two seconds after the change; the link's reload
    // asks about it only once it is there.
    await waitForDraft(page)
    await openSimpleBox(page, shared, { draft: 'Discard draft' })
    await expect(page.locator('#param-width')).toHaveValue('88')
  })
})

// A tile can name a dial with @label(...) so the customizer stops
// repeating the group's word on every control. The parameter name is
// untouched, which is the whole point: a link, a preset and a project all
// still carry design_scale.
test.describe('Dial labels from the tile', () => {
  async function openCharm(page, fragment = '') {
    await page.goto(`/?example=q-charm${fragment}`)
    await expect
      .poll(() => page.locator('#param-design_scale').count(), {
        timeout: 120000,
      })
      .toBeGreaterThan(0)
    const notNow = page.locator('#saveProjectNotNow')
    try {
      await notNow.waitFor({ state: 'visible', timeout: 2000 })
      await notNow.click()
      await notNow.waitFor({ state: 'hidden', timeout: 3000 })
    } catch {
      // The save prompt only appears on some runs; its absence is fine.
    }
    await page.evaluate(() => {
      document
        .querySelectorAll('details.param-group')
        .forEach((d) => (d.open = true))
    })
  }

  // A file parameter draws its name into a span and carries no
  // data-param-name, so the control is found by the input it holds and the
  // name read from whichever of the two elements it has.
  const labelOf = (page, name) =>
    page
      .locator('.param-control')
      .filter({ has: page.locator(`#param-${name}`) })
      .first()
      .locator('label, .param-label-text')
      .first()

  test('the Design group reads its short labels', async ({ page }) => {
    await openCharm(page)

    await expect(labelOf(page, 'design_file')).toHaveText('Image file')
    await expect(labelOf(page, 'design_scale')).toHaveText('Scale')
    await expect(labelOf(page, 'design_offset')).toHaveText('Offset')
    await expect(labelOf(page, 'design_left_right')).toHaveText('Left / right')
    await expect(labelOf(page, 'design_up_down')).toHaveText('Up / down')
    await expect(labelOf(page, 'design_rotation')).toHaveText('Rotation')
  })

  test('a dial with no label still reads its own name', async ({ page }) => {
    await openCharm(page)

    await expect(labelOf(page, 'charm_width')).toHaveText('charm width')
  })

  test('the slider is named by the label for a screen reader', async ({
    page,
  }) => {
    await openCharm(page)

    await expect(page.locator('#param-design_scale')).toHaveAttribute(
      'aria-label',
      'Scale slider'
    )
  })

  test('a shared link still carries the parameter name', async ({ page }) => {
    await openCharm(page, payload({ design_scale: 80 }))

    await expect(page.locator('#param-design_scale')).toHaveValue('80')
    await expect(labelOf(page, 'design_scale')).toHaveText('Scale')
  })
})
