/**
 * Saving into the connected folder.
 *
 * A test cannot open the system's folder window, but it can stand in for it:
 * the page is handed a real directory handle from the browser's private file
 * system, which reads, writes and stores like a picked one and only never
 * asks for permission. Everything after the window is the app's own.
 *
 * @license GPL-3.0-or-later
 */

import { test, expect } from '@playwright/test'

const DESIGN = 'width = 50; // [10:100]\r\ncube([width, 20, 10]);\r\n'

test.beforeEach(async ({ page }) => {
  await page.addInitScript((design) => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true')
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true')

    const folder = async () => {
      const root = await navigator.storage.getDirectory()
      return root.getDirectoryHandle('My Box', { create: true })
    }
    window.onDisk = {
      async write(name, text) {
        const file = await (await folder()).getFileHandle(name, { create: true })
        const out = await file.createWritable()
        await out.write(text)
        await out.close()
      },
      async read(name) {
        try {
          const file = await (await folder()).getFileHandle(name)
          return await (await file.getFile()).text()
        } catch {
          return null
        }
      },
    }
    window.showDirectoryPicker = async () => {
      const files = window.folderFiles ?? {
        'box.scad': design,
        'notes.txt': 'as they were',
      }
      for (const [name, text] of Object.entries(files))
        await window.onDisk.write(name, text)
      return folder()
    }
  }, DESIGN)
})

const read = (page, name) => page.evaluate((n) => window.onDisk.read(n), name)
const write = (page, name, text) =>
  page.evaluate(([n, t]) => window.onDisk.write(n, t), [name, text])
const sourceInUse = (page) =>
  page.evaluate(() => window.stateManager.getState().uploadedFile?.content)

async function connectFolder(page, files) {
  await page.goto('/')
  await page.waitForSelector('body[data-wasm-ready="true"]', {
    state: 'attached',
    timeout: 180_000,
  })
  if (files) await page.evaluate((f) => (window.folderFiles = f), files)
  await page.locator('#connectFolderBtn').click()
  await expect(page.locator('#param-width')).toHaveValue('50', {
    timeout: 60_000,
  })
  await expect(page.locator('.preview-state-indicator')).toHaveClass(
    /state-current/,
    { timeout: 120_000 }
  )
  const mode = page.locator('#uiModeToggle')
  if ((await mode.getAttribute('aria-checked')) !== 'true') await mode.click()
}

const editorText = (page) =>
  page.locator('#expertModeBody .cm-content').first()

/** Give the design another width in the code editor, as a person would. */
async function typeWidth(page, value) {
  const toggle = page.locator('#expertModeToggle')
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click()
  await expect(editorText(page)).toContainText('cube')
  const text = await sourceInUse(page)
  await editorText(page).click()
  await page.keyboard.press('Control+a')
  await page.keyboard.insertText(text.replace(/width = \d+/, `width = ${value}`))
}

const save = (page) => page.keyboard.press('Control+s')
const question = (page) =>
  page.getByRole('alertdialog', { name: 'Changed in the folder' })

test.describe('Saving into the connected folder', () => {
  test.describe.configure({ timeout: 240_000 })
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'Only Chromium can open a folder on disk'
  )

  test('Save writes the edited code into the folder, and Load brings it back', async ({
    page,
  }) => {
    await connectFolder(page)
    await typeWidth(page, 80)
    expect(await read(page, 'box.scad')).toBe(DESIGN)

    await save(page)
    await expect(page.locator('#statusArea')).toContainText(
      'Project saved. Written into the folder: box.scad'
    )
    // The one line, and the line endings the file had.
    expect(await read(page, 'box.scad')).toBe(DESIGN.replace('50', '80'))
    expect(await read(page, 'notes.txt')).toBe('as they were')
    expect(await read(page, 'box.json')).toBeNull()

    await page.reload()
    await page.locator('.btn-load-project').first().click({ timeout: 60_000 })
    await expect
      .poll(() => sourceInUse(page), { timeout: 60_000 })
      .toContain('width = 80')

    // Opened again, it is still the folder's project.
    await typeWidth(page, 90)
    await save(page)
    await expect
      .poll(() => read(page, 'box.scad'))
      .toBe(DESIGN.replace('50', '90'))
  })

  test('a folder with one file, and presets made elsewhere, is saved too', async ({
    page,
  }) => {
    const presets = JSON.stringify({
      parameterSets: { Desk: { width: '20', older: 'kept' } },
      fileFormatVersion: '1',
    })
    await connectFolder(page, { 'box.scad': DESIGN })
    await typeWidth(page, 80)
    await save(page)
    await expect
      .poll(() => read(page, 'box.scad'))
      .toBe(DESIGN.replace('50', '80'))

    await connectFolder(page, { 'box.scad': DESIGN, 'box.json': presets })
    await expect(page.locator('#presetSelect')).toContainText('Desk')
    await typeWidth(page, 70)
    await save(page)
    await expect
      .poll(() => read(page, 'box.scad'))
      .toBe(DESIGN.replace('50', '70'))
    expect(await read(page, 'box.json')).toBe(presets)
  })

  test('an edited companion and an added picture go there with Save', async ({
    page,
  }) => {
    await connectFolder(page)
    const main = page.locator('#clearFileBtn')
    await expect(main).toHaveAttribute('aria-label', 'Main Page')
    await page
      .locator('#projectFilesControls details')
      .evaluate((details) => (details.open = true))
    await page
      .locator('#projectFilesList [data-action="edit"][data-path="notes.txt"]')
      .click()
    await page.locator('#textFileEditorContent').fill('changed here')
    await page.locator('#textFileEditorApply').click()
    await expect(page.locator('#statusArea')).toContainText(
      'Save writes it into the folder'
    )
    await expect(main).toHaveAttribute('aria-label', /Unsaved changes/)
    expect(await read(page, 'notes.txt')).toBe('as they were')

    const picture = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    )
    await page
      .locator('#addCompanionFileInput')
      .setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: picture })
    await expect(page.locator('#projectFilesList')).toContainText('dot.png')

    await save(page)
    await expect.poll(() => read(page, 'notes.txt')).toBe('changed here')
    const bytes = await page.evaluate(async () => {
      const root = await navigator.storage.getDirectory()
      const folder = await root.getDirectoryHandle('My Box')
      const file = await (await folder.getFileHandle('dot.png')).getFile()
      return [...new Uint8Array(await file.arrayBuffer())]
    })
    expect(Buffer.from(bytes).equals(picture)).toBe(true)
    await expect(main).toHaveAttribute('aria-label', 'Main Page')
    expect(await read(page, 'box.scad')).toBe(DESIGN)
  })

  test('a Save and a change in the folder at once ask one question', async ({
    page,
  }) => {
    await connectFolder(page)
    await typeWidth(page, 80)
    await write(page, 'box.scad', DESIGN.replace('50', '30'))
    await save(page)
    await save(page)
    const asked = page.getByRole('alertdialog')
    await expect(asked).toHaveCount(1)
    await page.waitForTimeout(5_000)
    await expect(asked).toHaveCount(1)
    await asked.getByRole('button', { name: /^(Replace|Keep mine)$/ }).click()
    await page.waitForTimeout(5_000)
    await expect(asked).toHaveCount(0)
    expect(await read(page, 'box.scad')).toBe(DESIGN.replace('50', '80'))
    expect(await sourceInUse(page)).toContain('width = 80')
  })

  test('after Disconnect, Save says the folder is not connected', async ({
    page,
  }) => {
    await connectFolder(page)
    await typeWidth(page, 80)
    await page.evaluate(() =>
      document.getElementById('folderSyncDisconnectBtn').click()
    )
    await editorText(page).click()
    await save(page)
    const offer = page.getByRole('alertdialog', {
      name: 'Not saved into the folder',
    })
    await expect(offer).toContainText('The folder is not connected.')
    await offer.getByRole('button', { name: 'Not now' }).click()
    expect(await read(page, 'box.scad')).toBe(DESIGN)
    await expect(page.locator('#clearFileBtn')).toHaveAttribute(
      'aria-label',
      /Unsaved changes/
    )
  })

  test('a change in the folder asks before it replaces an edit', async ({
    page,
  }) => {
    await connectFolder(page)
    await typeWidth(page, 80)
    await write(page, 'box.scad', DESIGN.replace('50', '30'))
    await expect(question(page)).toContainText('box.scad', { timeout: 30_000 })
    await question(page).getByRole('button', { name: 'Keep mine' }).click()
    expect(await sourceInUse(page)).toContain('width = 80')

    // The person has answered: Save does not ask the same again.
    await save(page)
    await expect
      .poll(() => read(page, 'box.scad'))
      .toBe(DESIGN.replace('50', '80'))

    await typeWidth(page, 90)
    await write(page, 'box.scad', DESIGN.replace('50', '35'))
    await question(page)
      .getByRole('button', { name: "Use the folder's" })
      .click({ timeout: 30_000 })
    await expect.poll(() => sourceInUse(page)).toContain('width = 35')
    await expect(editorText(page)).toContainText('width = 35')
    await expect(page.locator('#editorDirtyIndicator')).not.toHaveClass(
      /visible/
    )
  })

  test('without an edit, a change in the folder shows by itself', async ({
    page,
  }) => {
    await connectFolder(page)
    await write(page, 'box.scad', DESIGN.replace('50', '30'))
    await expect
      .poll(() => sourceInUse(page), { timeout: 30_000 })
      .toContain('width = 30')
    await expect(question(page)).toHaveCount(0)
  })

  test('what the folder refuses is offered as a download, and stays unsaved', async ({
    page,
  }) => {
    await connectFolder(page)
    await typeWidth(page, 80)
    await page.evaluate(() => {
      FileSystemFileHandle.prototype.createWritable = async () => {
        throw new DOMException('Permission was taken away', 'NotAllowedError')
      }
    })
    await save(page)
    const offer = page.getByRole('alertdialog', {
      name: 'Not saved into the folder',
    })
    await expect(offer).toContainText('Permission was taken away')
    const download = page.waitForEvent('download')
    await offer.getByRole('button', { name: 'Download' }).click()
    expect((await download).suggestedFilename()).toBe('box.scad')
    expect(await read(page, 'box.scad')).toBe(DESIGN)
    await expect(page.locator('#editorDirtyIndicator')).toHaveClass(/visible/)
  })

  test('a preset reaches the folder with Save, not before', async ({ page }) => {
    await connectFolder(page)
    await page.locator('#addPresetBtn').click()
    const form = page.locator('.preset-modal')
    await form.locator('#presetName').fill('Wide')
    await form.locator('button[type="submit"]').first().click()
    await expect(page.locator('#presetSelect')).toContainText('Wide')
    expect(await read(page, 'box.json')).toBeNull()

    await page.evaluate(() => document.activeElement?.blur())
    await save(page)
    await expect.poll(() => read(page, 'box.json')).toContain('"Wide"')
    expect(JSON.parse(await read(page, 'box.json')).parameterSets.Wide.width).toBe(
      '50'
    )
  })

  test('another project never writes into the folder', async ({ page }) => {
    await connectFolder(page)
    await page.locator('#fileInput').setInputFiles({
      name: 'box.scad',
      mimeType: 'text/plain',
      buffer: Buffer.from('width = 11; // [10:100]\nsphere(width);\n'),
    })
    const replace = page.locator('.confirm-modal [data-action="confirm"]')
    await replace.click({ timeout: 5_000 }).catch(() => {})
    await page.locator('#saveProjectSave').click({ timeout: 60_000 })
    await expect.poll(() => sourceInUse(page)).toContain('sphere')
    // Past two looks of the watcher at the folder.
    await page.waitForTimeout(4_000)
    expect(await sourceInUse(page)).toContain('sphere')
    await save(page)
    await page.waitForTimeout(1_000)
    expect(await read(page, 'box.scad')).toBe(DESIGN)
    await expect(page.locator('#saveToFolderBtn')).toBeHidden()
  })

  test('a folder that refuses the write is reported, not swallowed', async ({
    page,
  }) => {
    test.setTimeout(240_000)
    await page.goto('/')

    const result = await page.evaluate(async () => {
      const { createFolderSaveActions } = await import(
        '/src/js/folder-save-actions.js'
      )
      const announced = []
      const statuses = []
      const actions = createFolderSaveActions({
        getWriteBack: () => ({
          isAvailable: () => true,
          writeFile: async () => {
            throw new Error('The user denied permission to the folder')
          },
        }),
        isEnabled: () => true,
        announce: (m) => announced.push(m),
        onStatus: (m, level) => statuses.push([m, level]),
      })
      const out = await actions.saveExport({
        fileName: 'a.stl',
        data: 'X',
        mainFilePath: 'main.scad',
      })
      return { out, announced, statuses }
    })

    expect(result.out.ok).toBe(false)
    expect(result.announced[0]).toMatch(/Could not save a\.stl/)
    expect(result.announced[0]).toMatch(/denied permission/)
    expect(result.statuses[0][1]).toBe('warning')
  })
})
