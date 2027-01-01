/**
 * Undo and Redo while an ordinary drawing is open in the drawing editor.
 *
 * Ctrl+Z used to pass through the editor to the app behind it, which put the
 * design file back to the one before: the drawing on screen no longer
 * belonged to the design it was opened for.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('../../src/js/focus-trap.js', async (importOriginal) => ({
  ...(await importOriginal()),
  createDocumentFocusTrap: vi.fn(() => ({
    activate: vi.fn(),
    deactivate: vi.fn(),
    isActive: vi.fn(() => false),
  })),
}))
vi.mock('../../src/js/announcer.js', () => ({
  announce: vi.fn(),
  POLITENESS: { POLITE: 'polite', ASSERTIVE: 'assertive' },
}))
vi.mock('../../src/js/feature-flags.js', () => ({
  isEnabled: vi.fn(() => false),
}))

import { createDrawingEditor } from '../../src/js/drawing-editor/surface.js'
import { EDITOR_STRINGS as S } from '../../src/js/drawing-editor/strings.js'
import { analyzeSvg } from '../../src/js/svg-preparer.js'
import { COMBINE_SETTLE_MS } from '../../src/js/svg-preparer-workspace.js'

const THREE =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">' +
  '<circle cx="50" cy="50" r="10" fill="black"/>' +
  '<circle cx="90" cy="50" r="10" fill="black"/>' +
  '<circle cx="130" cy="50" r="10" fill="black"/>' +
  '</svg>'

let surface
let editor
let heardByTheApp

const rows = () => [...surface.querySelectorAll('.svg-prep-object')]
const chosen = () =>
  rows().map((r) => r.querySelector('input[type="radio"]:checked').value)
const choose = (i, role) => {
  const radio = rows()[i].querySelector(`input[type="radio"][value="${role}"]`)
  radio.checked = true
  radio.dispatchEvent(new Event('change', { bubbles: true }))
}
const button = (name) =>
  [...surface.querySelectorAll('.drawing-editor-history button')].find(
    (b) => !b.closest('[hidden]') && b.textContent === name
  )
const status = () => surface.querySelector('.drawing-editor-status').textContent
const press = (target, key, extra = {}) => {
  const event = new KeyboardEvent('keydown', {
    key,
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
    ...extra,
  })
  target.dispatchEvent(event)
  return event
}

beforeEach(() => {
  surface = document.createElement('div')
  document.body.appendChild(surface)
  editor = createDrawingEditor({ surfaceEl: surface, announce: vi.fn() })
  editor.open(THREE, analyzeSvg(THREE), {
    onApply: vi.fn(),
    onKeepOriginal: vi.fn(),
  })
  heardByTheApp = vi.fn()
  document.addEventListener('keydown', heardByTheApp)
})

afterEach(() => {
  document.removeEventListener('keydown', heardByTheApp)
  editor.destroy?.()
  surface.remove()
})

describe('Undo and Redo on an ordinary drawing', () => {
  it('shows the two buttons, off until there is something to take back', () => {
    expect(button(S.undo).closest('.drawing-editor-shapes')).not.toBeNull()
    expect(button(S.undo).disabled).toBe(true)
    expect(button(S.redo).disabled).toBe(true)
    choose(1, 'ignore')
    expect(button(S.undo).disabled).toBe(false)
    button(S.undo).click()
    expect(button(S.undo).disabled).toBe(true)
    expect(button(S.redo).disabled).toBe(false)
  })

  it('Ctrl+Z takes the last choice back, says how things are now, and never reaches the app', () => {
    const before = chosen()
    choose(1, 'ignore')
    const event = press(rows()[1], 'z')
    expect(chosen()).toEqual(before)
    expect(status()).toBe('Undone. Circle 2, On. 3 shapes are On.')
    expect(event.defaultPrevented).toBe(true)
    expect(heardByTheApp).not.toHaveBeenCalled()
  })

  it.each([
    ['Ctrl+Y', 'y', {}],
    ['Ctrl+Shift+Z', 'Z', { shiftKey: true }],
    ['Command+Shift+Z', 'z', { shiftKey: true, ctrlKey: false, metaKey: true }],
  ])('%s brings it again', (_, key, extra) => {
    choose(1, 'ignore')
    const after = chosen()
    press(rows()[1], 'z')
    press(rows()[1], key, extra)
    expect(chosen()).toEqual(after)
    expect(status()).toBe('Redone. Circle 2, Off. 2 shapes are On.')
    expect(heardByTheApp).not.toHaveBeenCalled()
  })

  it('says how things are now for every kind of change, and the preview adds nothing', async () => {
    const region = surface.querySelector('.svg-prep-workspace .sr-only[aria-live]')
    const landed = () => new Promise((done) => setTimeout(done, COMBINE_SETTLE_MS + 60))
    await landed()
    const undoAfter = async (change) => {
      change()
      await landed()
      const added = []
      const watch = new MutationObserver(() => added.push(region.textContent))
      watch.observe(region, { childList: true })
      press(rows()[1], 'z')
      await landed()
      watch.disconnect()
      expect(added).toEqual([])
      return status()
    }
    const row = (i) => rows()[i]
    const select = (i) => row(i).dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))
    expect(
      await undoAfter(() => row(1).querySelector('[data-delete-index]').click())
    ).toBe('Undone. 3 shapes in the list. 3 shapes are On.')
    choose(0, 'hole')
    expect(
      await undoAfter(() => {
        select(0)
        select(1)
        press(row(1), 'Delete', { ctrlKey: false })
      })
    ).toBe('Undone. 2 shapes changed. 2 shapes are On.')
    expect(
      await undoAfter(() => press(row(1), 'Delete', { ctrlKey: false }))
    ).toBe('Undone. 2 shapes changed. 2 shapes are On.')
  })

  it('an arrow key says the shape it comes to, and that there is none on that side', () => {
    const pane = surface.querySelector('.svg-prep-result-pane')
    const arrow = (key) => press(pane, key, { ctrlKey: false })
    arrow('ArrowRight')
    expect(status()).toBe('Circle 1, On. Small, left.')
    arrow('ArrowRight')
    expect(status()).toBe('Circle 2, On. Small, middle.')
    arrow('ArrowUp')
    expect(status()).toBe('No shape that way.')
    arrow('ArrowRight')
    expect(status()).toBe('Circle 3, On. Small, right.')
    // Tab goes on to the row of the shape the walk came to.
    expect(rows().map((r) => r.tabIndex)).toEqual([-1, -1, 0])
  })

  it('the line under the toolbar is never about another shape, or about how one was', () => {
    const walk = (key) =>
      press(surface.querySelector('.svg-prep-result-pane'), key, { ctrlKey: false })
    const walked = 'Circle 1, On. Small, left.'
    walk('Home')
    expect(status()).toBe(walked)
    // A button of a row, and then the row's others: the line stays for those.
    rows()[1].focus()
    expect(status()).toBe('')
    press(rows()[1], 'Delete', { ctrlKey: false })
    press(rows()[1], 'z')
    const undone = 'Undone. Circle 2, On. 3 shapes are On.'
    expect(status()).toBe(undone)
    rows()[1].querySelector('.svg-prep-more-btn').focus()
    expect(status()).toBe(undone)
    rows()[2].focus()
    expect(status()).toBe('')
    // The shape it names is changed.
    walk('Home')
    expect(status()).toBe(walked)
    choose(0, 'ignore')
    expect(status()).toBe('')
  })

  it('with nothing to take back it says so and still never reaches the app', () => {
    press(rows()[0], 'z')
    expect(status()).toBe(S.nothingToUndo)
    press(rows()[0], 'y')
    expect(status()).toBe(S.nothingToRedo)
    expect(heardByTheApp).not.toHaveBeenCalled()
  })

  it('in a number box the browser keeps its own undo, and the app hears nothing', () => {
    choose(1, 'ignore')
    const after = chosen()
    const box = surface.querySelector('.svg-prep-bulk-input')
    const event = press(box, 'z')
    expect(event.defaultPrevented).toBe(false)
    expect(chosen()).toEqual(after)
    expect(heardByTheApp).not.toHaveBeenCalled()
  })
})

describe('the sentence a reopened drawing starts with', () => {
  it('counts what is cut out apart from what is on', () => {
    expect(S.openedAsLeft(2, 1, 3)).toBe(
      'Drawing editor open, as you left it. 2 shapes on, 1 cut out, 3 off.'
    )
    expect(S.openedAsLeft(1, 0, 0)).toBe(
      'Drawing editor open, as you left it. 1 shape on, 0 off.'
    )
  })
})
