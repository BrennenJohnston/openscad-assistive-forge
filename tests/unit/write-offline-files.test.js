/**
 * The list of files the service worker keeps for offline use.
 * @license GPL-3.0-or-later
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { OFFLINE_FILES_NAME, writeOfflineFiles } from '../../scripts/write-offline-files.js'
import { detectLibraries } from '../../src/js/library-manager.js'
import { exampleDefinitions } from '../../src/js/tile-registry.js'

let dir

const put = (address) => {
  const file = path.join(dir, ...address.split('/'))
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, 'x')
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'offline-'))
  for (const address of [
    'assets/index-abc.js',
    'assets/index-abc.js.map',
    'assets/index-abc.css',
    'data/tablets.json',
    'liblouis/tables.json',
    'liblouis/tables/en-ueb-g2.ctb',
    'liblouis/NOTICE.txt',
    'fonts/LiberationSans-Regular.ttf',
    'wasm/liblouis/liblouis.wasm',
    'wasm/potrace/potrace.wasm',
    'wasm/engines/official-1/openscad.wasm',
    'libraries/BOSL2/manifest.json',
    'libraries/BOSL2/archive.zip',
    'libraries/MCAD/manifest.json',
    'libraries/MCAD/archive.zip',
    'libraries/MCAD/boxes.scad',
    'examples/_template/template_tile.scad',
    'examples/benchmarks/one.scad',
  ]) {
    put(address)
  }
  for (const example of Object.values(exampleDefinitions())) {
    for (const file of [example.path, example.manifest, ...(example.additionalFiles ?? [])]) {
      if (file) put(file.slice(1))
    }
  }
})

beforeEach(() => {
  put('wasm/openscad-official/INTEGRITY.json')
  writeFileSync(
    path.join(dir, 'wasm/openscad-official/INTEGRITY.json'),
    JSON.stringify({ files: { 'openscad.wasm': { sha256: '45ce2aedc3356ea1'.repeat(4) } } })
  )
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('writeOfflineFiles', () => {
  it('names every file an example is opened from', () => {
    const files = writeOfflineFiles(dir)
    for (const example of Object.values(exampleDefinitions())) {
      expect(files).toContain(example.path)
      if (example.manifest) expect(files).toContain(example.manifest)
      expect(files).toEqual(expect.arrayContaining(example.additionalFiles ?? []))
    }
    expect(JSON.parse(readFileSync(path.join(dir, OFFLINE_FILES_NAME), 'utf-8'))).toEqual(files)
  })

  it('names the engine at the address it is asked for, the parts of the app and the braille tables', () => {
    expect(writeOfflineFiles(dir)).toEqual(
      expect.arrayContaining([
        '/wasm/openscad-official/openscad.js',
        '/wasm/openscad-official/openscad.wasm?v=45ce2aedc3356ea1',
        '/fonts/LiberationSans-Regular.ttf',
        '/assets/index-abc.js',
        '/assets/index-abc.css',
        '/liblouis/tables/en-ueb-g2.ctb',
        '/wasm/liblouis/liblouis.wasm',
      ])
    )
  })

  it('names each library an example is drawn with, as the one archive the app asks for', () => {
    const used = new Set(
      Object.values(exampleDefinitions())
        .filter((example) => example.path.endsWith('.scad'))
        .flatMap((example) =>
          detectLibraries(readFileSync(path.join('public', example.path), 'utf-8'))
        )
    )
    expect([...used]).toEqual(['MCAD'])
    expect(writeOfflineFiles(dir).filter((file) => file.startsWith('/libraries/'))).toEqual(
      [...used].flatMap((id) => [`/libraries/${id}/archive.zip`, `/libraries/${id}/manifest.json`])
    )
  })

  it('leaves out what a first visit should not carry', () => {
    const files = writeOfflineFiles(dir).join('\n')
    expect(files).not.toMatch(/\.map|_template|benchmarks|BOSL2|\/engines\/|NOTICE/)
  })

  it('stops the build when a folder is missing', () => {
    rmSync(path.join(dir, 'examples'), { recursive: true })
    expect(() => writeOfflineFiles(dir)).toThrow(/examples/)
    expect(existsSync(path.join(dir, OFFLINE_FILES_NAME))).toBe(false)
  })
})
