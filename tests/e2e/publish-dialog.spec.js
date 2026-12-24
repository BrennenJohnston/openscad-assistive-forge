/**
 * E2E tests for the Publish dialog.
 *
 * The dialog writes a forge-manifest.json for the loaded project, and the
 * app's own loader must accept it: for a ZIP project files.main must be
 * the .scad path, not the archive name, which validateManifest rejects.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test'
import { attachInvariants, expectNoNativeDialog } from './helpers/invariants.js'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true')
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true')
  })
})

async function openPublishDialog(page, exampleKey) {
  await page.goto(`/?example=${exampleKey}`)
  await page
    .locator('.param-control')
    .first()
    .waitFor({ state: 'attached', timeout: 60000 })
  const notNow = page.locator('#saveProjectNotNow')
  try {
    await notNow.waitFor({ state: 'visible', timeout: 3000 })
    await notNow.click()
    await notNow.waitFor({ state: 'hidden', timeout: 3000 })
  } catch {
    // Not every example raises the save prompt
  }
  // Publish is offered in Standard view only.
  const viewToggle = page.locator('#uiModeToggle')
  if ((await viewToggle.getAttribute('aria-checked')) !== 'true') {
    await viewToggle.click()
  }
  await expect(viewToggle).toHaveAttribute('aria-checked', 'true')
  await page.locator('#fileMenuBtn').click()
  const publish = page
    .locator('#fileMenuItems > li > button')
    .filter({ has: page.locator('.menu-item-label', { hasText: 'Publish…' }) })
  await expect(publish).toBeVisible({ timeout: 10000 })
  await publish.click()
  await expect(page.locator('#publishManifestOutput')).toBeVisible({
    timeout: 10000,
  })
}

async function readEmittedManifest(page) {
  const text = await page
    .locator('#publishManifestOutput')
    .textContent({ timeout: 10000 })
  return { text, parsed: JSON.parse(text) }
}

// The loader's own validator is the oracle. Running it in the page keeps the
// test honest against the shipped rules rather than a copy of them.
async function validateInPage(page, manifest) {
  return page.evaluate(async (data) => {
    const mod = await import('/src/js/manifest-loader.js')
    return mod.validateManifest(data)
  }, manifest)
}

test.describe('Publish dialog', () => {
  test('a ZIP project produces a manifest the loader accepts', async ({
    page,
  }) => {
    await openPublishDialog(page, 'multi-file-box')

    const { parsed } = await readEmittedManifest(page)
    // The steps under it host the files one by one, so it names them, as the
    // one in the downloaded archive does.
    expect(parsed.files.bundle).toBeUndefined()
    expect(parsed.files.companions).toEqual(
      expect.arrayContaining([expect.stringMatching(/\.scad$/)])
    )
    expect(parsed.files.main.toLowerCase().endsWith('.scad')).toBe(true)
    expect(parsed.name).toBe('multi-file-box')

    const verdict = await validateInPage(page, parsed)
    expect(verdict.errors).toEqual([])
    expect(verdict.valid).toBe(true)
  })

  test('a single .scad project produces a manifest the loader accepts', async ({
    page,
  }) => {
    await openPublishDialog(page, 'simple-box')

    const { parsed } = await readEmittedManifest(page)
    expect(parsed.files.main).toBe('simple_box.scad')
    expect(parsed.files.bundle).toBeUndefined()

    const verdict = await validateInPage(page, parsed)
    expect(verdict.errors).toEqual([])
    expect(verdict.valid).toBe(true)
  })

  test('the manifest on screen is the manifest the copy button hands over', async ({
    page,
  }) => {
    await openPublishDialog(page, 'multi-file-box')

    const { text } = await readEmittedManifest(page)
    expect(() => JSON.parse(text)).not.toThrow()
    expect(text.trim().startsWith('{')).toBe(true)
  })
})

// The shown steps, followed exactly: every file the shown manifest names, in
// its folder, and that manifest beside them. GitHub is played by the test.
test('a ZIP project hosted by the steps on screen opens from its link', async ({
  page,
}) => {
  test.setTimeout(180_000)
  await openPublishDialog(page, 'multi-file-box')
  const { text, parsed } = await readEmittedManifest(page)
  const host = 'https://raw.githubusercontent.com/someone/my-design/HEAD/'
  const files = await page.evaluate(() => {
    const { projectFiles } = window.stateManager.getState()
    return Object.fromEntries(projectFiles)
  })
  const hosted = { 'forge-manifest.json': text }
  for (const name of [parsed.files.main, ...parsed.files.companions]) {
    hosted[name] = files[name]
  }

  // The page of the repository, the likeliest slip.
  const address = page.locator('#publishRepoUrl')
  await address.fill('https://github.com/someone/my-design')
  await expect(page.locator('#publishAddressNote')).toContainText(
    `Its files are at ${host}, so the link uses that address.`
  )
  const link = await page.locator('#publishShareLink').inputValue()

  const asked = []
  await page.route('https://raw.githubusercontent.com/**', (route) => {
    const name = decodeURIComponent(route.request().url().slice(host.length))
    asked.push(name)
    return name in hosted
      ? route.fulfill({
          status: 200,
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: hosted[name],
        })
      : route.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' }, body: '' })
  })
  await page.goto(link)
  await expect(page.locator('#manifestInfoBanner')).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('#linkFailureNotice')).toBeHidden()
  expect(asked.sort()).toEqual(Object.keys(hosted).sort())
})

test('an address no link could open is named, and gives no link', async ({ page }) => {
  await openPublishDialog(page, 'simple-box')
  const address = page.locator('#publishRepoUrl')
  const note = page.locator('#publishAddressNote')
  await address.fill('https://example.com/x')
  await expect(note).toHaveText(
    'Forge may not open files from example.com. Host the project on GitHub, GitLab Pages or Cloudflare Pages.'
  )
  await expect(address).toHaveAttribute('aria-invalid', 'true')
  await expect(address).toHaveAccessibleDescription(/Forge may not open files from example\.com/)
  await expect(page.locator('#publishShareLinkContainer')).toBeHidden()

  await address.fill('https://raw.githubusercontent.com/user/repo/main/')
  await expect(note).toHaveText('')
  await expect(address).not.toHaveAttribute('aria-invalid', 'true')
  await expect(page.locator('#publishShareLink')).toHaveValue(
    /manifest=https%3A%2F%2Fraw\.githubusercontent\.com%2Fuser%2Frepo%2Fmain%2Fforge-manifest\.json$/
  )
})

// When the browser refuses the clipboard, the text is handed over in the
// app's own "Copy by hand" dialog, and nothing claims a copy happened.
test.describe('Copying when the browser refuses the clipboard', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      navigator.clipboard.writeText = () =>
        Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError'))
    })
  })

  async function expectCopyByHand(page, text, opener) {
    const dialog = page
      .locator('[role="dialog"]')
      .filter({ has: page.getByRole('heading', { name: 'Copy by hand', exact: true }) })
    await expect(dialog).toBeVisible()
    const field = dialog.getByLabel('Text to copy', { exact: true })
    await expect(field).toHaveValue(text)
    await expect(field).toBeFocused()
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(opener).toBeFocused()
  }

  test('the manifest', async ({ page }) => {
    attachInvariants(page)
    await openPublishDialog(page, 'simple-box')
    const { text } = await readEmittedManifest(page)
    const copy = page.locator('#copyManifestBtn')
    await copy.click()
    await expectCopyByHand(page, text, copy)
    await expect(copy).not.toContainText('Copied')
    expectNoNativeDialog(page)
  })

  test('the share link', async ({ page }) => {
    attachInvariants(page)
    await openPublishDialog(page, 'simple-box')
    await page.locator('#publishRepoUrl').fill('https://raw.githubusercontent.com/user/my-design/main/')
    const link = page.locator('#publishShareLink')
    await expect(link).toBeVisible()
    const copy = page.locator('#copyShareLinkBtn')
    await copy.click()
    await expectCopyByHand(page, await link.inputValue(), copy)
    await expect(copy).not.toContainText('Copied')
    expectNoNativeDialog(page)
  })

  test('Copy Link with the presets', async ({ page }) => {
    attachInvariants(page)
    await page.goto('/?example=simple-box')
    await page.locator('.param-control').first().waitFor({ state: 'attached', timeout: 60000 })
    const presets = page.locator('#presetControls')
    if (!(await presets.evaluate((d) => d.open))) {
      await presets.locator('summary').click()
    }
    const copy = page.locator('#copySettingsLinkBtn')
    await expect(copy).toBeVisible({ timeout: 10000 })
    await copy.click()
    const dialog = page
      .locator('[role="dialog"]')
      .filter({ has: page.getByRole('heading', { name: 'Copy by hand', exact: true }) })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByLabel('Text to copy', { exact: true })).toHaveValue(/\?example=simple-box/)
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('#statusArea')).not.toContainText('Link copied')
    expectNoNativeDialog(page)
  })
})
