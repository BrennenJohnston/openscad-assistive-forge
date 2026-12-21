import { test, expect } from '@playwright/test'

// A large project's files and its record are stored together: a save the
// browser stops at any point leaves the earlier saved copy whole, and the
// files kept beside a project (uploaded drawings, overlay settings) outlive
// a save of the project's own files. The browser's storage is driven
// through the app's own module; every expected file list is built here.

const MANAGER = '/src/js/saved-projects-manager.js'
const DB_NAME = 'openscad-forge-saved-projects'
const FIRST_MAIN = '// main, first'
const SECOND_MAIN = '// main, second'

function partFiles(from, to, label) {
  const files = {}
  for (let i = from; i < to; i++) {
    files[`parts/part-${i}.scad`] = `// ${label} ${i}`
  }
  return files
}

// 75 files: past the count where a project's files get their own records.
const FIRST = partFiles(0, 75, 'first')
// 60 changed, 15 removed, 1 added.
const SECOND = { ...partFiles(0, 60, 'second'), 'parts/added.scad': '// added' }
const BESIDE = {
  'svg-uploads/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  'svg-prep-metadata/logo.svg.json': '{"prepared":true}',
  'overlay-settings.json': '{"version":1}',
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('openscad-forge-first-visit-seen', 'true')
    localStorage.setItem('openscad-forge-tour-nudge-suppressed', 'true')
    // window.__stopAtPut = { store, n } makes the browser abort the
    // transaction that issues the n-th put on that store.
    const stopped = new WeakSet()
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (stopped.has(this.transaction)) return {}
      const plan = window.__stopAtPut
      if (plan && plan.store === this.name && --plan.n === 0) {
        window.__stopAtPut = null
        const request = put.apply(this, args)
        stopped.add(this.transaction)
        this.transaction.abort()
        return request
      }
      return put.apply(this, args)
    }
  })
  await openApp(page)
})

async function openApp(page) {
  await page.goto('/')
  await page.waitForSelector('#welcomeScreen', { state: 'visible' })
}

async function saveNew(page, projectFiles) {
  return page.evaluate(
    async ({ manager, projectFiles, content }) => {
      const m = await import(manager)
      const result = await m.saveProject({
        name: 'Big project',
        originalName: 'big.zip',
        kind: 'zip',
        mainFilePath: 'main.scad',
        content,
        projectFiles,
      })
      if (!result.success) throw new Error(result.error)
      return result.id
    },
    { manager: MANAGER, projectFiles, content: FIRST_MAIN }
  )
}

async function keepBeside(page, id) {
  await page.evaluate(
    async ({ manager, id, beside }) => {
      const m = await import(manager)
      for (const [path, textContent] of Object.entries(beside)) {
        const result = await m.addProjectFile({
          projectId: id,
          path,
          kind: path.endsWith('.svg') ? 'image' : 'json',
          textContent,
        })
        if (!result.success) throw new Error(result.error)
      }
    },
    { manager: MANAGER, id, beside: BESIDE }
  )
}

async function saveAgain(page, id, projectFiles, stopAtPut = null) {
  return page.evaluate(
    async ({ manager, id, projectFiles, content, stopAtPut }) => {
      const m = await import(manager)
      window.__stopAtPut = stopAtPut
      try {
        return await m.updateProject({ id, projectFiles, content })
      } finally {
        window.__stopAtPut = null
      }
    },
    { manager: MANAGER, id, projectFiles, content: SECOND_MAIN, stopAtPut }
  )
}

async function reopen(page, id) {
  await openApp(page)
  return page.evaluate(
    async ({ manager, id }) => {
      const m = await import(manager)
      const project = await m.getProject(id)
      const records = await m.getProjectFiles(id)
      return {
        content: project.content,
        files: project.projectFiles,
        stored: Object.fromEntries(
          records.map((record) => [record.path, record.textContent])
        ),
      }
    },
    { manager: MANAGER, id }
  )
}

// The shape every file record had before this build marked a project's own.
async function storeUnmarked(page, id, extra) {
  await page.evaluate(
    async ({ dbName, id, extra }) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(dbName)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['projectFiles'], 'readwrite')
        const store = tx.objectStore('projectFiles')
        const rows = store.index('projectId').getAll(id)
        rows.onsuccess = () => {
          const old = (record) => ({
            id: record.id,
            projectId: id,
            path: record.path,
            kind: record.kind,
            textContent: record.textContent,
            assetId: null,
            mimeType: null,
            updatedAt: record.updatedAt,
          })
          for (const record of rows.result) store.put(old(record))
          extra.forEach(([path, textContent], i) =>
            store.put(
              old({
                id: `file-old-${i}`,
                path,
                kind: 'json',
                textContent,
                updatedAt: 1,
              })
            )
          )
        }
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
      })
      db.close()
    },
    { dbName: DB_NAME, id, extra }
  )
}

test.describe('a save the browser stops keeps the earlier saved copy', () => {
  const stops = [
    ['at the first file', { store: 'projectFiles', n: 1 }],
    ['partway through the files', { store: 'projectFiles', n: 31 }],
    ['at the project record', { store: 'projects', n: 1 }],
  ]
  for (const [where, stopAtPut] of stops) {
    test(`stopped ${where}`, async ({ page }) => {
      const id = await saveNew(page, FIRST)
      const result = await saveAgain(page, id, SECOND, stopAtPut)
      expect(result.success).toBe(false)

      const reopened = await reopen(page, id)
      expect(reopened.content).toBe(FIRST_MAIN)
      expect(reopened.files).toEqual(FIRST)
      expect(reopened.stored).toEqual(FIRST)
    })
  }
})

test('a save that completes stores the new files and only those', async ({
  page,
}) => {
  const id = await saveNew(page, FIRST)
  const result = await saveAgain(page, id, SECOND)
  expect(result.success).toBe(true)

  const reopened = await reopen(page, id)
  expect(reopened.content).toBe(SECOND_MAIN)
  expect(reopened.files).toEqual(SECOND)
  expect(reopened.stored).toEqual(SECOND)
})

test('the files kept beside a project outlive a save of its own files', async ({
  page,
}) => {
  const id = await saveNew(page, FIRST)
  await keepBeside(page, id)
  const result = await saveAgain(page, id, SECOND)
  expect(result.success).toBe(true)

  const reopened = await reopen(page, id)
  expect(reopened.files).toEqual(SECOND)
  expect(reopened.stored).toEqual({ ...SECOND, ...BESIDE })
})

test('a project saved by an earlier build opens as before and survives a save', async ({
  page,
}) => {
  const id = await saveNew(page, FIRST)
  const logo = ['svg-uploads/logo.svg', BESIDE['svg-uploads/logo.svg']]
  await storeUnmarked(page, id, [logo])

  const before = await reopen(page, id)
  expect(before.files).toEqual({ ...FIRST, [logo[0]]: logo[1] })

  const result = await saveAgain(page, id, SECOND)
  expect(result.success).toBe(true)
  const after = await reopen(page, id)
  expect(after.files).toEqual(SECOND)
  expect(after.stored).toEqual({ ...SECOND, [logo[0]]: logo[1] })
})

test('a project kept in one record opens and saves as before', async ({
  page,
}) => {
  const small = partFiles(0, 3, 'first')
  const id = await saveNew(page, small)
  await keepBeside(page, id)
  const before = await reopen(page, id)
  expect(before.files).toEqual(small)

  const next = partFiles(0, 4, 'second')
  const result = await saveAgain(page, id, next)
  expect(result.success).toBe(true)
  const after = await reopen(page, id)
  expect(after.files).toEqual(next)
  expect(after.stored).toEqual(BESIDE)
})
