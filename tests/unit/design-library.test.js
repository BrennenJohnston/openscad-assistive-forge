/**
 * Every design in the charms' and the plate's galleries has something to
 * print. The Crescent moon's two arcs once traced the same half circle there
 * and back: no area, a blank picture in the gallery and a blank pendant.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { analyzeSvg } from '../../src/js/svg-preparer.js'
import {
  evenOddUnion,
  regionArea,
  ringsFromPathData,
} from '../../src/js/ring-geometry.js'

const EXAMPLES = path.join(process.cwd(), 'public', 'examples')

const designs = readdirSync(EXAMPLES, { withFileTypes: true })
  .filter((entry) => existsSync(path.join(EXAMPLES, entry.name, 'manifest.json')))
  .flatMap(({ name }) => {
    const folder = path.join(EXAMPLES, name)
    const manifest = JSON.parse(
      readFileSync(path.join(folder, 'manifest.json'), 'utf8')
    )
    return [manifest.svgLibrary ?? []].flat().flatMap((group) =>
      group.options.map(({ file }) => [
        `${name}: ${file}`,
        path.join(
          folder,
          manifest.files.find((entry) => entry.split('/').pop() === file)
        ),
      ])
    )
  })

describe('the designs in the galleries', () => {
  it('are found', () => {
    expect(designs.length).toBeGreaterThan(20)
  })

  it.each(designs)('%s covers a part of its picture', (_, file) => {
    const { elements } = analyzeSvg(readFileSync(file, 'utf8'))
    const covered = Math.max(
      ...elements.map((el) =>
        Math.abs(regionArea(evenOddUnion(ringsFromPathData(el.pathData, 16))))
      )
    )
    // The gallery's pictures are all 100 by 100.
    expect(covered).toBeGreaterThan(300)
  })
})
