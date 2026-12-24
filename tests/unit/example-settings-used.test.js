/**
 * Every setting a built-in design shows is one its model reads. A setting no
 * line uses takes a value and redraws, and nothing changes.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'fs'
import { join, resolve } from 'path'
import { extractParameters } from '../../src/js/parser.js'

const EXAMPLES = resolve(__dirname, '../../public/examples')

// The map's panel writes these two into the file as a record of its layout,
// and the settings' own words say so.
const RECORDS = ['margin_mm', 'title_band_mm']

const designs = readdirSync(EXAMPLES, { recursive: true })
  .map(String)
  .filter((name) => name.endsWith('.scad'))

/** The source without comments and strings, so a name in words is no use. */
const codeOf = (source) =>
  source
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')

describe('the settings of the built-in designs', () => {
  it.each(designs)('are all read by the model: %s', (name) => {
    const source = readFileSync(join(EXAMPLES, name), 'utf8')
    const code = codeOf(source)
    const unused = Object.values(extractParameters(source).parameters)
      .filter((param) => param.group !== 'Hidden' && !param.name.startsWith('$'))
      .filter((param) => {
        const uses = code.match(new RegExp(`(?<![\\w$])${param.name}(?![\\w$])`, 'g'))
        return (uses?.length ?? 0) < 2
      })
      .map((param) => param.name)
      .filter((param) => !(name.includes('tactile_map') && RECORDS.includes(param)))
    expect(unused).toEqual([])
  })
})
