/**
 * A guide that says "press Export in the header" sends a reader looking for
 * a button that is not there. Every name a guide tells the reader to press,
 * open or choose has to stand somewhere in the app, and every Ctrl key it
 * gives has to be one the app or its code editor listens to.
 */

import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DEFAULT_SHORTCUTS } from '../../src/js/keyboard-config.js'

const ROOT = resolve(__dirname, '../..')

const GUIDES = [
  'ACCESSIBILITY_GUIDE',
  'BRAILLE_CARD_GUIDE',
  'CONCEPTUAL_MODEL',
  'EXPERT_MODE_GUIDE',
  'GETTING_STARTED',
  'KEYGUARD_WORKFLOW_GUIDE',
  'STANDARD_MODE_GUIDE',
  'TACTILE_MAP_GUIDE',
  'TROUBLESHOOTING_USER_GUIDE',
  'WELCOME_SCREEN',
]

// Not a control's whole name: a reader's own preset, a line the app writes
// out of parts, and the short form of a longer choice.
const NOT_A_WHOLE_NAME = {
  ACCESSIBILITY_GUIDE: ['Also connected'],
  BRAILLE_CARD_GUIDE: ['Exactly as typed'],
  CONCEPTUAL_MODEL: ['iPad 9th gen'],
}

// The browser's own keys, and those of the code editor and the shape list.
const KEYS_FROM_ELSEWHERE = [
  'Ctrl+R', 'Ctrl+A', 'Ctrl+End', 'Ctrl+Home', 'Ctrl+/', 'Ctrl+Alt+G',
  'Ctrl+Enter', 'Ctrl+Shift+K',
]

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })

const squash = (text) => text.replace(/\s+/g, ' ')

// A name as it reads on the control: without the icon before it.
const bare = (text) => squash(text).trim().replace(/^[^\p{L}\p{N}+(⧉−↩]+/u, '')

const page = readFileSync(join(ROOT, 'index.html'), 'utf8')
  .replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/&hellip;/g, '…')
  .replace(/&(?:#x?\w+|\w+);/g, ' ')
const scripts = walk(join(ROOT, 'src'))
  .filter((file) => file.endsWith('.js'))
  .map((file) =>
    readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/^\s*\/\/.*$/gm, ' ')
  )
const designs = walk(join(ROOT, 'public/examples'))
  .filter((file) => file.endsWith('.scad'))
  .map((file) => readFileSync(file, 'utf8'))
  .join(' ')

const wholeNames = new Set(
  [page, ...scripts]
    .flatMap((text) => [
      ...[...text.matchAll(/>([^<>]+)</g)].map((match) => match[1]),
      ...[...text.matchAll(/(["'])((?:(?!\1)[^\\\n]|\\.)*)\1/g)].map(
        (match) => match[2].replace(/\\(.)/g, '$1')
      ),
      ...[...text.matchAll(/^\s*([^<>{}=]+?)\s*$/gm)].map((match) => match[1]),
    ])
    .map(bare)
)

const isInTheApp = (name) => wholeNames.has(bare(name)) || designs.includes(name)

const LABEL = String.raw`(?:\*\*["“]?[^*]+?["”]?\*\*|["“][^"”]{2,40}["”])`
const NAMED = new RegExp(
  String.raw`\b(?:press|click|choose|open|turn on|under|select)\s+(?:the\s+)?` +
    String.raw`(${LABEL}(?:\s*(?:→|,? then)\s*(?:the\s+)?${LABEL})*)`,
  'gi'
)

const readGuide = (guide) =>
  squash(readFileSync(join(ROOT, `docs/guides/${guide}.md`), 'utf8'))

function missingNames(guide) {
  const skip = NOT_A_WHOLE_NAME[guide] ?? []
  const names = [...readGuide(guide).matchAll(NAMED)]
    .flatMap((match) => match[1].match(new RegExp(LABEL, 'g')))
    .map((label) => label.replace(/^[*"“]+|[*"”]+$/g, '').trim())
    .filter((name) => !skip.includes(name))
    .flatMap((name) => name.split(/\s*[>▸]\s*/))
    .map((name) => name.replace(/[:.,]$/, ''))
  return [...new Set(names.filter((name) => !isInTheApp(name)))]
}

const spell = ({ key, ctrl, shift, alt }) =>
  [
    ctrl && 'Ctrl',
    alt && 'Alt',
    shift && 'Shift',
    key.length === 1 ? key.toUpperCase() : key,
  ]
    .filter(Boolean)
    .join('+')

const appKeys = new Set(
  Object.values(DEFAULT_SHORTCUTS).map(spell).concat(KEYS_FROM_ELSEWHERE)
)

describe('the guides name what is in the app', () => {
  it.each(GUIDES)('%s: every button, menu and list it names', (guide) => {
    expect(missingNames(guide)).toEqual([])
  })

  it.each(GUIDES)('%s: every Ctrl key it gives', (guide) => {
    const keys = [...readGuide(guide).matchAll(/`(Ctrl\+[^`]+)`/g)].map(
      (match) => match[1]
    )
    expect([...new Set(keys)].filter((key) => !appKeys.has(key))).toEqual([])
  })
})
