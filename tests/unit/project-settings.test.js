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
