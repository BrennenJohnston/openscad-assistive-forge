/**
 * A list of rows with controls in them, which Tab enters once.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createOneStopList } from '../../src/js/one-stop-list.js'

let list
let stops
let first

const ROW = '<div class="row"><input type="radio"><input type="radio"><button>More</button></div>'
const rows = () => [...list.querySelectorAll('.row')]
/** Which rows have a place in the Tab order, and with how many controls. */
const inOrder = () =>
  rows().flatMap((row, i) =>
    row.tabIndex === 0
      ? [[i, [...row.querySelectorAll('input, button, select')].filter((c) => c.tabIndex === 0).length]]
      : []
  )
const outOfOrder = () =>
  rows()
    .filter((row) => row.tabIndex !== 0)
    .every((row) => [...row.querySelectorAll('input, button, select')].every((c) => c.tabIndex === -1))
const press = (key, extra = {}) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra })
  document.activeElement.dispatchEvent(event)
  return event
}
const at = () => rows().indexOf(document.activeElement)
const watched = () => new Promise((done) => setTimeout(done, 0))

beforeEach(() => {
  list = document.createElement('div')
  list.innerHTML = ROW.repeat(5)
  document.body.append(list)
  first = 0
  stops = createOneStopList(list, { rowSelector: '.row', firstRow: () => rows()[first] ?? null })
  stops.restart()
})
afterEach(() => list.remove())

describe('a list with one stop', () => {
  it('gives one row its place in the Tab order, with its controls', () => {
    expect(inOrder()).toEqual([[0, 3]])
    expect(outOfOrder()).toBe(true)
  })

  it('can take focus itself, from a script and not from Tab', () => {
    expect(list.tabIndex).toBe(-1)
    expect(list.hasAttribute('tabindex')).toBe(true)
  })

  it('begins at the row it is told, and at the first when that one is not there', () => {
    first = 2
    stops.restart()
    expect(inOrder()).toEqual([[2, 3]])
    first = 9
    stops.restart()
    expect(inOrder()).toEqual([[0, 3]])
    first = 1
    rows()[1].hidden = true
    stops.restart()
    expect(inOrder()).toEqual([[0, 3]])
  })

  it('goes from row to row with the arrow keys, Home and End, and stays at the ends', () => {
    rows()[0].focus()
    const went = ['ArrowDown', 'ArrowDown', 'ArrowUp', 'End', 'ArrowDown', 'Home', 'ArrowUp'].map((key) => {
      expect(press(key).defaultPrevented).toBe(true)
      return at()
    })
    expect(went).toEqual([1, 2, 1, 4, 4, 0, 0])
    expect(inOrder()).toEqual([[0, 3]])
    expect(outOfOrder()).toBe(true)
  })

  it('leaves out the rows that are hidden', () => {
    rows()[1].hidden = true
    rows()[4].hidden = true
    rows()[0].focus()
    press('ArrowDown')
    expect(at()).toBe(2)
    press('End')
    expect(at()).toBe(3)
  })

  it('leaves the arrow keys to a control, and every other key alone', () => {
    rows()[1].querySelector('button').focus()
    expect(press('ArrowDown').defaultPrevented).toBe(false)
    rows()[1].focus()
    for (const extra of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }, { shiftKey: true }]) {
      expect(press('ArrowDown', extra).defaultPrevented).toBe(false)
    }
    expect(press('ArrowRight').defaultPrevented).toBe(false)
    expect(at()).toBe(1)
  })

  it('follows the focus, wherever a press puts it', () => {
    rows()[3].querySelector('button').focus()
    expect(inOrder()).toEqual([[3, 3]])
    expect(outOfOrder()).toBe(true)
    expect(document.activeElement).toBe(rows()[3].querySelector('button'))
  })

  it('goes to a row without moving the focus, and not to one that is hidden', () => {
    stops.goTo(rows()[2])
    expect(inOrder()).toEqual([[2, 3]])
    expect(document.activeElement).toBe(document.body)
    rows()[4].hidden = true
    stops.goTo(rows()[4])
    stops.goTo(null)
    expect(inOrder()).toEqual([[2, 3]])
  })

  it('takes in a control that comes later, in the right order', async () => {
    for (const row of rows()) row.append(document.createElement('select'))
    await watched()
    expect(inOrder()).toEqual([[0, 4]])
    expect(outOfOrder()).toBe(true)
  })

  it('hands the place of a row that is gone or hidden to the one where it was', async () => {
    stops.goTo(rows()[2])
    rows()[2].remove()
    await watched()
    expect(inOrder()).toEqual([[2, 3]])
    rows()[2].hidden = true
    rows()[3].hidden = true
    await watched()
    expect(inOrder()).toEqual([[1, 3]])
    list.innerHTML = ''
    await watched()
    list.innerHTML = ROW.repeat(2)
    await watched()
    expect(inOrder()).toEqual([[0, 3]])
  })
})
