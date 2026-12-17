import { describe, expect, it } from 'vitest'

import { messages } from './formErrors'

describe('messages', () => {
  it('reads a list, a single message and errors keyed by a point’s index', () => {
    expect(messages(['Ends must be on the page.'])).toEqual(['Ends must be on the page.'])
    expect(messages({ 0: ['Ensure this field has at least 2 elements.'] })).toEqual(['Ensure this field has at least 2 elements.'])
    expect(messages('Nope')).toEqual(['Nope'])
    expect(messages(undefined)).toEqual([])
  })
})
