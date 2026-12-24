/**
 * Jump to next error says where the line is when the editor does not hold
 * the file.
 *
 * @license GPL-3.0-or-later
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

const announceImmediate = vi.fn()
vi.mock('../../src/js/announcer.js', () => ({
  announceImmediate: (...args) => announceImmediate(...args),
}))

const { EditActionsController } = await import(
  '../../src/js/edit-actions-controller.js'
)

const withErrors = (entries, onJumpToLine) =>
  new EditActionsController({
    getErrorLogPanel: () => ({ getEntries: () => entries }),
    onJumpToLine,
  })

describe('Jump to next error', () => {
  beforeEach(() => announceImmediate.mockClear())

  it('goes to the line and says it', () => {
    const jump = vi.fn(() => true)
    withErrors([{ file: 'box.scad', line: 112, message: 'syntax error' }], jump).jumpToNextError()
    expect(jump).toHaveBeenCalledWith('box.scad', 112)
    expect(announceImmediate).toHaveBeenCalledWith('Error 1 of 1, line 112: syntax error')
  })

  it('names the file when the line is in another one', () => {
    withErrors(
      [{ file: 'modules/lid.scad', line: 4, message: 'syntax error' }],
      () => false
    ).jumpToNextError()
    expect(announceImmediate).toHaveBeenCalledWith(
      'Error 1 of 1, line 4 of lid.scad: syntax error'
    )
  })
})
