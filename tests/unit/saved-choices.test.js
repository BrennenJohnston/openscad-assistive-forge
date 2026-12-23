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
