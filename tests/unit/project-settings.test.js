/**
 * A saved project keeps the settings changed from the design's own: through
 * a save, an update, and a backup opened somewhere else.
 */
import { describe, it, expect, beforeEach } from 'vitest'
import {
  initSavedProjectsDB,
  saveProject,
  updateProject,
  getProject,
  deleteProject,
  listSavedProjects,
} from '../../src/js/saved-projects-manager.js'
import {
  exportProjectsBackup,
  exportSingleProject,
  importProjectsBackup,
} from '../../src/js/storage-manager.js'
import { presetManager } from '../../src/js/preset-manager.js'

const BOX = {
  name: 'Box',
  originalName: 'box.scad',
  kind: 'scad',
  mainFilePath: 'box.scad',
  content: 'width = 50;\ncube(width);\n',
}
const SETTINGS = {
  parameters: {
    width: 72,
    label: 'Kitchen',
    drawing: { name: 'map.svg', data: 'data:image/svg+xml;base64,PHN2Zy8+' },
  },
  panel: { controls: { brailleTextInput: 'Kitchen' }, settled: true },
}
const WIDER = { parameters: { width: 80 }, panel: null }

describe('The settings of a saved project', () => {
  beforeEach(async () => {
    localStorage.clear()
    await initSavedProjectsDB()
    for (const { id } of await listSavedProjects()) await deleteProject(id)
  })

  it('come back with the project, a drawing among them', async () => {
    const { id } = await saveProject({ ...BOX, settings: SETTINGS })
    expect((await getProject(id)).settings).toEqual(SETTINGS)
  })

  it('are replaced by an update, and left alone by one that names none', async () => {
    const { id } = await saveProject({ ...BOX, settings: SETTINGS })
    await updateProject({ id, notes: 'for the door' })
    expect((await getProject(id)).settings).toEqual(SETTINGS)
    await updateProject({ id, settings: WIDER })
    expect((await getProject(id)).settings).toEqual(WIDER)
  })

  it('are none in a project saved before they were kept', async () => {
    const { id } = await saveProject(BOX)
    expect((await getProject(id)).settings).toBeNull()
  })

  it.each([
    ['every project', () => exportProjectsBackup()],
    ['one project', (id) => exportSingleProject(id)],
  ])('go with a backup of %s', async (_what, backup) => {
    const { id } = await saveProject({ ...BOX, settings: SETTINGS })
    const { success, blob } = await backup(id)
    expect(success).toBe(true)
    await deleteProject(id)
    expect(await importProjectsBackup(blob)).toMatchObject({ imported: 1 })
    const [{ id: back }] = await listSavedProjects()
    expect((await getProject(back)).settings).toEqual(SETTINGS)
  })
})

describe('The presets of a saved project', () => {
  const ZIPPED = {
    name: 'Sign',
    originalName: 'sign-v2.zip',
    kind: 'zip',
    mainFilePath: 'src/sign.scad',
    content: 'width = 50;\ncube(width);\n',
    projectFiles: { 'src/sign.scad': 'width = 50;\ncube(width);\n' },
  }
  const kept = (model) =>
    presetManager
      .getPresetsForModel(model)
      .map(({ name, parameters }) => [name, parameters.width])

  beforeEach(async () => {
    localStorage.clear()
    presetManager.presets = {}
    await initSavedProjectsDB()
    for (const { id } of await listSavedProjects()) await deleteProject(id)
  })

  it.each([
    ['every project', () => exportProjectsBackup()],
    ['one project', (id) => exportSingleProject(id)],
  ])('go with a backup of %s', async (_what, backup) => {
    const { id } = await saveProject(BOX)
    await saveProject(ZIPPED)
    presetManager.savePreset('box.scad', 'Wide', { width: 90 })
    presetManager.savePreset('src/sign.scad', 'Door', { width: 70 })
    presetManager.savePreset('other.scad', 'Not this', { width: 1 })
    const { blob } = await backup(id)

    presetManager.presets = {}
    expect(await importProjectsBackup(blob)).toMatchObject({
      success: true,
      presetsLeftOut: [],
    })
    expect(kept('box.scad')).toEqual([['Wide', 90]])
    expect(kept('other.scad')).toEqual([])
    if (_what === 'every project') {
      expect(kept('src/sign.scad')).toEqual([['Door', 70]])
    }
  })

  it('do not replace one of the same name, and say which was kept', async () => {
    const { id } = await saveProject(BOX)
    presetManager.savePreset('box.scad', 'Wide', { width: 90 })
    presetManager.savePreset('box.scad', 'Small', { width: 20 })
    const { blob } = await exportSingleProject(id)

    presetManager.savePreset('box.scad', 'Wide', { width: 99 })
    const { presetsLeftOut } = await importProjectsBackup(blob)
    expect(presetsLeftOut).toEqual(['Wide'])
    expect(kept('box.scad')).toEqual([
      ['Wide', 99],
      ['Small', 20],
    ])
  })

  it('from a project of an older archive name go too', async () => {
    const { id } = await saveProject(ZIPPED)
    presetManager.savePreset('sign-v2.zip', 'Old', { width: 30 })
    const { blob } = await exportSingleProject(id)
    presetManager.presets = {}
    await importProjectsBackup(blob)
    expect(kept('src/sign.scad')).toEqual([['Old', 30]])
  })

  it('that are not presets are left out', async () => {
    await presetManager.addPresetsFromBackup('box.scad', [
      { name: 'Wide', path: 'presets/Wide.json' },
      { name: '', parameters: { width: 1 } },
      null,
      { name: 'Good', parameters: { width: 2 } },
    ])
    expect(kept('box.scad')).toEqual([['Good', 2]])
  })
})
