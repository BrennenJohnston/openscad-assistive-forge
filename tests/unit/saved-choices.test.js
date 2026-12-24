/**
 * The values a link, a draft or a saved project brings are checked against
 * the design: a choice it offers is kept, one it does not is named.
 */
import { describe, it, expect } from 'vitest'
import { extractParameters } from '../../src/js/parser.js'
import { sanitizeUrlParams } from '../../src/js/file-param-resolver.js'

const design = extractParameters(
  [
    'auto_size = "On"; // [On, Off]',
    'corners = 1; // [0:None, 1:Rounded, 2:Cut]',
  ].join('\n')
)

describe('a choice from a list', () => {
  it.each([
    ['a word', { auto_size: 'Off' }],
    ['a number with a name', { corners: 2 }],
    ['the first of them', { corners: 0 }],
  ])('is kept: %s', (_what, values) => {
    expect(sanitizeUrlParams(design, values)).toEqual({
      sanitized: values,
      adjustments: {},
    })
  })

  it('is refused and named when the design does not offer it', () => {
    const { sanitized, adjustments } = sanitizeUrlParams(design, {
      auto_size: 'Maybe',
    })
    expect(sanitized).toEqual({})
    expect(adjustments.auto_size).toMatchObject({
      reason: 'enum',
      value: 'Maybe',
    })
  })
})

describe('a value of another kind than the setting takes', () => {
  const box = extractParameters(
    [
      'depth = 30; // [10:100]',
      'holes = 4;',
      'lid = true;',
      'size = [10, 20];',
      'name = "Box";',
    ].join('\n')
  )

  it.each([
    ['letters for a number in a range', { depth: 'abc' }],
    ['nothing for a number', { holes: '' }],
    ['a list for a number', { holes: [1, 2] }],
    ['a word for on or off', { lid: 'maybe' }],
    ['a number for a list', { size: 5 }],
  ])('is left out and named: %s', (_what, values) => {
    const { sanitized, adjustments } = sanitizeUrlParams(box, values)
    expect(sanitized).toEqual({})
    const [name] = Object.keys(values)
    expect(adjustments[name]).toMatchObject({ reason: 'type', value: values[name] })
  })

  it('counts numbers and true or false written as text, and still holds the range', () => {
    expect(
      sanitizeUrlParams(box, { depth: '45', holes: '6', lid: 'false', size: [1, 2], name: 'A' })
    ).toEqual({
      sanitized: { depth: 45, holes: 6, lid: false, size: [1, 2], name: 'A' },
      adjustments: {},
    })
    expect(sanitizeUrlParams(box, { depth: '900' }).sanitized.depth).toBe(100)
  })
})
