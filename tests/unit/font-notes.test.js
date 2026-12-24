/**
 * The app draws text() with four fonts. These cases hold the note that says
 * so to the names a design really asks for: nothing for a font the app has,
 * nothing it cannot read for certain, and one line for each it lacks.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { missingFonts, fontNotes } from '../../src/js/font-notes.js'

const names = (source, values) =>
  missingFonts(source, values).map((entry) => entry.font)

describe('fonts a design asks for and the app does not have', () => {
  it('names a family and a style that are not there', () => {
    expect(names('text("a", font = "Comic Sans MS");')).toEqual([
      'Comic Sans MS',
    ])
    expect(names('text("a", font="Liberation Sans:style=Bold Italic");')).toEqual(
      ['Liberation Sans:style=Bold Italic']
    )
    expect(names('text("a", font="Liberation Mono:style=Bold");')).toEqual([
      'Liberation Mono:style=Bold',
    ])
  })

  it('says nothing of the four it has, however they are written', () => {
    for (const font of [
      'Liberation Sans',
      'liberation sans',
      'LiberationSans',
      'Liberation Sans:style=Regular',
      'Liberation Sans:style=bold',
      'Liberation Sans:bold',
      'Liberation Sans:style=Italic',
      'Liberation Mono',
      '',
    ]) {
      expect(names(`text("a", font = "${font}");`), font).toEqual([])
    }
    expect(names('text("a");')).toEqual([])
  })

  it('follows a setting, and its value in the Customizer', () => {
    const source =
      'label_font = "Arial"; // [Arial, Liberation Sans]\ntext("a", font = label_font);'
    expect(names(source)).toEqual(['Arial'])
    expect(names(source, { label_font: 'Liberation Sans' })).toEqual([])
    expect(names(source, { label_font: 'Verdana' })).toEqual(['Verdana'])
    const own = 'font = "Arial";\ntext("a", font = font);'
    expect(names(own, { font: 'Liberation Mono' })).toEqual([])
    expect(names(own)).toEqual(['Arial'])
  })

  it('leaves alone what it cannot know', () => {
    expect(names('text("a", font = str(family, ":style=Bold"));')).toEqual([])
    expect(names('module m(f) text("a", font = f); m("Liberation Sans");')).toEqual([])
    expect(names('// text("a", font = "Arial");\n/* font = "Arial" */')).toEqual([])
    expect(names('use <my.ttf>\ntext("a", font = "My Font");')).toEqual([])
    expect(names(undefined)).toEqual([])
  })

  it('writes one line for each, once', () => {
    const twice = 'text("a", font = "Arial"); text("b", font = "Arial");'
    expect(fontNotes(twice)).toEqual([
      'WARNING: The app does not have the font "Arial", so its text is drawn in another one. It has Liberation Sans (Regular, Bold, Italic) and Liberation Mono (Regular).',
    ])
    expect(fontNotes('text("a", font = "Liberation Sans:style=Bold Italic");')).toEqual([
      'WARNING: The app has no "Bold Italic" of the font "Liberation Sans", so its text is drawn in the plain style. It has Liberation Sans (Regular, Bold, Italic) and Liberation Mono (Regular).',
    ])
  })

  it('has nothing to say about the designs the app comes with', () => {
    const walk = (dir) =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name)
        return statSync(path).isDirectory() ? walk(path) : [path]
      })
    const designs = walk(resolve(__dirname, '../../public/examples')).filter(
      (file) => file.endsWith('.scad')
    )
    expect(designs.length).toBeGreaterThan(8)
    for (const file of designs) {
      expect(names(readFileSync(file, 'utf8')), file).toEqual([])
    }
  })
})
