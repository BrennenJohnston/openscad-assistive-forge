/**
 * "Save this file for quick access?" comes after a file's first good drawing:
 * not over a mistake that is there to be read, and not over somebody's work.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test'

const GOOD = `// Width of the box
width = 20; // [10:50]
// What stands on it
label = "A";
cube([width, 10, 10]);
`
const BAD = `width = 20; // [10:50]
cube([width, 10, 10]
`
/** Draws, but not at once: there is time to press something first. */
const SLOW = `// Width of the box
width = 20; // [10:50]
// What stands on it
label = "A";
minkowski() {
  cube([width, 10, 10]);
  sphere(r = 2, $fn = 40);
}
translate([40, 0, 0]) minkowski() {
  sphere(r = 8, $fn = 40);
  sphere(r = 2, $fn = 40);
}
`

const question = (page) =>
  page.getByRole('dialog', { name: 'Save this file for quick access?' })

const previewState = (page) =>
  page.evaluate(() => window.__drawn || [])

async function openFile(page, name, content) {
  await page
    .locator('#fileInput')
    .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content) })
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true')
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true')
    window.__drawn = []
    for (const [event, word] of [
      ['forge:preview-current', 'drawn'],
      ['forge:preview-failed', 'failed'],
    ]) {
      window.addEventListener(event, () => window.__drawn.push(word))
    }
  })
  await page.goto('/')
  await page.waitForSelector('body[data-wasm-ready="true"]', { timeout: 120_000 })
})

test('comes once the model is drawn, and gives the focus back', async ({ page }) => {
  await openFile(page, 'box.scad', GOOD)
  await expect(question(page)).toBeVisible({ timeout: 60_000 })
  expect(await previewState(page)).toContain('drawn')

  await question(page).getByRole('button', { name: 'Not now', exact: true }).click()
  await expect(question(page)).toHaveCount(0)
  // Back at the settings, where opening the file had put it.
  await expect(page.locator('#parametersContainer :focus')).toHaveCount(1)
})

test('does not cover a file that has a mistake', async ({ page }) => {
  await openFile(page, 'broken.scad', BAD)
  await expect.poll(() => previewState(page), { timeout: 60_000 }).toContain('failed')
  // Long enough for a dialog that follows the drawing to have opened.
  await page.waitForTimeout(1500)
  await expect(question(page)).toHaveCount(0)
})

test('does not come over somebody who has begun to type', async ({ page }) => {
  test.setTimeout(240_000)
  await openFile(page, 'slow.scad', SLOW)
  await page.getByRole('button', { name: 'Expand all' }).click()
  const label = page.locator('.param-control[data-param-name="label"] input').first()
  await expect(label).toBeVisible({ timeout: 30_000 })
  await label.focus()
  await page.keyboard.type('BC')
  await expect.poll(() => previewState(page), { timeout: 120_000 }).toContain('drawn')
  await page.waitForTimeout(1500)
  await expect(question(page)).toHaveCount(0)
  await expect(label).toBeFocused()
})

test('Save asks for a name as Save, and a copy is offered under the project\'s name', async ({
  page,
}) => {
  await openFile(page, 'box.scad', GOOD)
  await question(page).getByRole('button', { name: 'Not now', exact: true }).click({
    timeout: 60_000,
  })

  // The menus are for the Standard interface.
  await page.locator('#uiModeToggle').click()
  const fileMenu = async (label) => {
    await page.locator('#fileMenuBtn').click()
    await page.getByRole('menuitem', { name: label, exact: false }).first().click()
  }
  await fileMenu('Save')
  const save = page.getByRole('dialog', { name: 'Save as Project', exact: true })
  await expect(save.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible()
  await save.getByLabel('Project Name').fill('Pen box')
  await save.getByLabel(/^Notes/).fill('For Ana')
  await save.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(save).toHaveCount(0)

  await fileMenu('Save a Copy')
  const copy = page.getByRole('dialog', { name: 'Save a Copy', exact: true })
  await expect(copy.getByLabel('Project Name')).toHaveValue('Pen box copy')
  await expect(copy.getByLabel(/^Notes/)).toHaveValue('For Ana')
  await copy.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(copy).toHaveCount(0)

  await fileMenu('Save a Copy')
  await expect(copy.getByLabel('Project Name')).toHaveValue('Pen box copy 2')
})
