/**
 * The Alt View's character-size shortcuts: a pair of bare keys that clash
 * with no other default, listed as one command in Keyboard Shortcuts, and
 * kept out of text fields.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_CATEGORIES,
  generateShortcutsEditorHTML,
  generateShortcutsHelpHTML,
  keptByBrowser,
  keyboardConfig,
  shortcutHint,
} from '../../src/js/keyboard-config.js'

const signature = (s) =>
  [s.ctrl && 'ctrl', s.shift && 'shift', s.alt && 'alt', s.meta && 'meta', s.key.toLowerCase()]
    .filter(Boolean)
    .join('+')

describe('the Alt View character-size shortcuts', () => {
  beforeEach(() => {
    localStorage.clear()
    keyboardConfig.resetAll?.()
  })

  it('are the minus and equals keys, bare, and clash with no other default', () => {
    expect(DEFAULT_SHORTCUTS.altViewSmaller).toMatchObject({ key: '-' })
    expect(DEFAULT_SHORTCUTS.altViewLarger).toMatchObject({ key: '=' })
    for (const action of ['altViewSmaller', 'altViewLarger']) {
      const shortcut = DEFAULT_SHORTCUTS[action]
      expect(shortcut.global).toBeFalsy()
      expect(shortcut.editorOnly).toBeFalsy()
      const twins = Object.entries(DEFAULT_SHORTCUTS).filter(
        ([, s]) => signature(s) === signature(shortcut)
      )
      expect(twins.map(([name]) => name)).toEqual([action])
    }
  })

  it('are listed once, as one command with two keys', () => {
    const entries = Object.values(SHORTCUT_CATEGORIES).flatMap((c) => c.actions)
    expect(entries).toContainEqual(['altViewSmaller', 'altViewLarger'])

    const host = document.createElement('div')
    host.innerHTML = generateShortcutsHelpHTML()
    const rows = [...host.querySelectorAll('dd')].filter(
      (dd) => dd.textContent === 'Alt View: smaller or larger characters'
    )
    expect(rows).toHaveLength(1)
    const keys = [...rows[0].previousElementSibling.querySelectorAll('kbd')].map((k) =>
      k.textContent.trim()
    )
    expect(keys).toEqual(['-', '='])
  })

  it('are listed only once the look has its button', () => {
    const listed = (html) => {
      const host = document.createElement('div')
      host.innerHTML = html
      return !host.querySelector('[data-category="altView"]').hidden
    }
    expect(listed(generateShortcutsHelpHTML())).toBe(false)
    expect(listed(generateShortcutsEditorHTML())).toBe(false)
    document.body.innerHTML = '<button id="_hfmToggle"></button>'
    expect(listed(generateShortcutsHelpHTML())).toBe(true)
    expect(listed(generateShortcutsEditorHTML())).toBe(true)
    document.body.innerHTML = ''
  })
})

describe('the shortcuts a browser keeps to itself', () => {
  const installed = (mode) =>
    vi.stubGlobal('matchMedia', (query) => ({ matches: query === `(display-mode: ${mode})` }))
  const rowOf = (text) => {
    const host = document.createElement('div')
    host.innerHTML = generateShortcutsEditorHTML()
    return [...host.querySelectorAll('.shortcut-description')]
      .map((el) => el.textContent)
      .find((name) => name.startsWith(text))
  }

  beforeEach(() => {
    localStorage.clear()
    keyboardConfig.resetAll?.()
  })
  afterEach(() => vi.unstubAllGlobals())

  it('say in a tab that they need the installed app', () => {
    expect(rowOf('New file')).toBe('New file (installed app only)')
    expect(rowOf('Toggle light/dark theme')).toBe('Toggle light/dark theme (installed app only)')
    expect(rowOf('Save file')).toBe('Save file')
    expect(shortcutHint(DEFAULT_SHORTCUTS.newFile)).toBe('Ctrl+N (installed app only)')
    expect(shortcutHint(DEFAULT_SHORTCUTS.saveFile)).toBe('Ctrl+S')
  })

  it('say nothing of it in the installed app', () => {
    installed('standalone')
    expect(rowOf('New file')).toBe('New file')
    expect(shortcutHint(DEFAULT_SHORTCUTS.newFile)).toBe('Ctrl+N')
  })

  it('are the window and tab keys alone, and free on a Mac', () => {
    const kept = Object.entries(DEFAULT_SHORTCUTS)
      .filter(([, shortcut]) => keptByBrowser(shortcut))
      .map(([action]) => action)
    expect(kept.sort()).toEqual(['newFile', 'toggleTheme'])
    expect(keptByBrowser({ key: 'n', ctrl: true, alt: true })).toBe(false)
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel')
    expect(keptByBrowser(DEFAULT_SHORTCUTS.newFile)).toBe(false)
    vi.restoreAllMocks()
  })
})
