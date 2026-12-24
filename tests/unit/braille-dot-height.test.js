/**
 * The line that says how high the braille dots rise: its figures are the
 * models' own, and it stays true under both settings.
 *
 * @license GPL-3.0-or-later
 */

import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DOT_HEIGHT, dotHeightNote, watchDotHeight } from '../../src/js/braille-dot-height.js'
import { stateManager } from '../../src/js/state.js'

const [BASE, DOME] = DOT_HEIGHT.parts
const at = (base, dome) => dotHeightNote({ [BASE]: base, [DOME]: dome })

describe('the figures', () => {
  it.each([
    'braille-charm/braille_charm.scad',
    'braille-sign/braille_sign.scad',
    'braille-wedge-card/braille_wedge_card.scad',
  ])('are those of %s', (file) => {
    const code = readFileSync(`public/examples/${file}`, 'utf8')
    const sunk = /^DOT_FACE_EMBED\s*=\s*([\d.]+);/m.exec(code)
    const allowed = /^ADA_DOT_HEIGHT_MM\s*=\s*\[([\d.]+), ([\d.]+)\];/m.exec(code)
    expect(Number(sunk[1])).toBe(DOT_HEIGHT.sunkMm)
    expect([Number(allowed[1]), Number(allowed[2])]).toEqual(DOT_HEIGHT.allowedMm)
    expect(code).toContain(
      `assert(in_range(${BASE} + ${DOME} - DOT_FACE_EMBED, ADA_DOT_HEIGHT_MM)`
    )
  })
})

describe('the sentence', () => {
  it('gives the total and what is allowed', () => {
    expect(at(0.35, 0.35)).toEqual({
      text: 'The dots rise 0.68 mm. 0.635 to 0.9 mm is allowed.',
      allowed: true,
    })
    expect(at('0.35', '0.35').text).toContain('0.68 mm')
  })

  it.each([
    [0.3, 0.35, '0.63 mm, too low', false],
    [0.305, 0.35, '0.635 mm.', true],
    [0.46, 0.46, '0.9 mm.', true],
    [0.47, 0.46, '0.91 mm, too high', false],
    [2, 2, '3.98 mm, too high', false],
  ])('%s and %s: %s', (base, dome, words, allowed) => {
    const note = at(base, dome)
    expect(note.text).toContain(words)
    expect(note.allowed).toBe(allowed)
  })

  it('is not there for a design without the two settings', () => {
    expect(dotHeightNote({ [BASE]: 0.35 })).toBeNull()
    expect(dotHeightNote(undefined)).toBeNull()
  })
})

describe('the line under both settings', () => {
  let container
  let stop
  const build = () => {
    container.innerHTML = [BASE, 'rounded_dot_dome_diameter', DOME]
      .map(
        (name) => `<div class="param-control" data-param-name="${name}">
          <input type="range" id="param-${name}" aria-describedby="about-${name}">
          <input type="number" id="param-${name}-spinbox">
        </div>`
      )
      .join('')
  }
  const lines = () => [...container.querySelectorAll('.param-total-note')]

  beforeEach(() => {
    document.body.innerHTML = '<div id="parametersContainer"></div>'
    container = document.getElementById('parametersContainer')
    build()
    stateManager.setState({ parameters: { [BASE]: 0.35, [DOME]: 0.35 } })
    stop = watchDotHeight()
  })

  afterEach(() => {
    stop()
    document.body.innerHTML = ''
  })

  it('describes the slider and the box, beside what described them before', () => {
    expect(lines()).toHaveLength(2)
    const id = `param-${BASE}-total`
    expect(document.getElementById(`param-${BASE}`).getAttribute('aria-describedby')).toBe(
      `about-${BASE} ${id}`
    )
    expect(
      document.getElementById(`param-${BASE}-spinbox`).getAttribute('aria-describedby')
    ).toBe(id)
    expect(document.getElementById(id).textContent).toContain('0.68 mm')
  })

  it('follows a change of either, under both', () => {
    stateManager.setState({ parameters: { [BASE]: 0.35, [DOME]: 0.8 } })
    expect(lines().map((l) => l.textContent)).toEqual(
      Array(2).fill('The dots rise 1.13 mm, too high. 0.635 to 0.9 mm is allowed.')
    )
    expect(lines().every((l) => l.classList.contains('is-refused'))).toBe(true)
  })

  it('comes back when the settings are built again, and stops with the panel', async () => {
    build()
    await Promise.resolve()
    expect(lines()).toHaveLength(2)
    stop()
    stateManager.setState({ parameters: { [BASE]: 0.4, [DOME]: 0.4 } })
    expect(lines()[0].textContent).toContain('0.68 mm')
  })
})
