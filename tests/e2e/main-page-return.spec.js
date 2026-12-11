/**
 * The Main Page button asks before leaving only when there is something to
 * lose: a parameter changed, or an edit in the code editor. A project only
 * looked at closes at once.
 *
 * @license GPL-3.0-or-later
 */
import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true')
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true')
  })
  await page.goto('/?example=simple-box')
  await page
    .locator('.param-control')
    .first()
    .waitFor({ state: 'attached', timeout: 60_000 })
})

const question = (page) =>
  page.getByRole('alertdialog', { name: 'Go back to the Main Page?' })

test('a project only looked at goes back without a question', async ({ page }) => {
  await page.locator('#clearFileBtn').click()
  await expect(page.locator('#welcomeScreen')).toBeVisible({ timeout: 20_000 })
  await expect(question(page)).toHaveCount(0)
})

test('a changed parameter is asked about first', async ({ page }) => {
  await page.evaluate(() =>
    document
      .querySelectorAll('#parametersContainer details')
      .forEach((d) => (d.open = true))
  )
  const width = page.locator('#param-width')
  await width.fill('60')
  await width.press('Tab')
  await page.locator('#clearFileBtn').click()
  await expect(question(page)).toBeVisible()
  await question(page).getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.locator('#welcomeScreen')).toBeHidden()
})

test.describe('a map', () => {
  const openMap = async (page, type) => {
    await page.goto(`/?example=tactile-map&type=${type}`)
    await expect(page.locator('#tactileMapPanel')).toBeVisible({
      timeout: 60_000,
    })
    await expect
      .poll(() =>
        page.evaluate(
          () => window.stateManager?.getState().parameters?.map_file?.name
        )
      )
      .toBe('levels_whole.svg')
    const notNow = page.locator('#saveProjectNotNow')
    await notNow.click()
    await expect(notNow).toBeHidden()
  }

  test('only looked at goes back without a question', async ({ page }) => {
    await openMap(page, 'drawing')
    await expect(page.locator('#clearFileBtn')).toHaveAccessibleName('Main Page')
    await page.locator('#clearFileBtn').click()
    await expect(page.locator('#welcomeScreen')).toBeVisible({ timeout: 20_000 })
    await expect(question(page)).toHaveCount(0)
  })

  test('changed is asked about first, and its button says so', async ({
    page,
  }) => {
    await openMap(page, 'drawing')
    await page.setInputFiles('#param-map_file', {
      name: 'bar.svg',
      mimeType: 'image/svg+xml',
      buffer: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="340mm" height="240mm" viewBox="0 0 340 240">' +
          '<rect x="20" y="20" width="300" height="2"/></svg>'
      ),
    })
    await expect(page.locator('#tactileMapDrawingHeld')).toContainText(
      'bar.svg',
      { timeout: 30_000 }
    )
    await page
      .locator('#tactileMapPanel')
      .getByRole('button', { name: 'Next', exact: true })
      .click()
    const width = page.locator('#tactileMapDrawingWidth')
    await page.evaluate(() => window.stateManager.clearHistory())
    await width.fill('200')
    await width.press('Tab')
    await expect(page.locator('#clearFileBtn')).toHaveAccessibleName(
      'Main Page. Unsaved changes will be lost.'
    )
    await page.locator('#clearFileBtn').click()
    await expect(question(page)).toBeVisible()
  })

  test('with an address typed is asked about first', async ({ page }) => {
    await openMap(page, 'place')
    const address = page.locator('#tactileMapAddress')
    await address.fill('3600 Ferry Place')
    await address.press('Tab')
    await page.locator('#clearFileBtn').click()
    await expect(question(page)).toBeVisible()
    await question(page)
      .getByRole('button', { name: 'Cancel', exact: true })
      .click()
    await expect(address).toHaveValue('3600 Ferry Place')
    // A place put on the map: the button's name says it too.
    await address.fill('')
    await expect(page.locator('#clearFileBtn')).toHaveAccessibleName('Main Page')
    await page.evaluate(() =>
      document
        .getElementById('tactileMapPanel')
        .__forgeMapPanel.address.placeFromMap('address', {
          name: 'Ferry Place',
          lat: 43.6,
          lon: -123.1,
          words: 'Ferry Place',
        })
    )
    await expect(page.locator('#clearFileBtn')).toHaveAccessibleName(
      'Main Page. Unsaved changes will be lost.'
    )
  })
})
