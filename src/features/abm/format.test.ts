import { describe, expect, it } from 'vitest'

import { signedFeetInchesSixteenths } from './format'

describe('signedFeetInchesSixteenths', () => {
  it.each([
    ['5829.3', "19'-1 1/2\""],
    ['5842', "19'-2\""],
    ['0', "0'-0\""],
    ['6.35', "0'-0 1/4\""],
    ['9144', "30'-0\""],
    ['-5829.3', "-19'-1 1/2\""],
    ['-70.0125', "-0'-2 3/4\""],
    ['-0.5', "0'-0\""],
  ])('%s mm is %s', (mm, text) => {
    expect(signedFeetInchesSixteenths(mm)).toBe(text)
  })

  it('carries 15/16 rounding up into the next inch and foot', () => {
    // 11'-11.97" is nearer 12'-0" than 11'-11 15/16"
    expect(signedFeetInchesSixteenths(String((11 * 12 + 11 + 0.97) * 25.4))).toBe("12'-0\"")
    expect(signedFeetInchesSixteenths(String(0.97 * 25.4))).toBe("0'-1\"")
  })

  it('writes the feet without a thousands separator, as the backend does and its parsers read', () => {
    const mm = String(((1410 * 12 + 1 + 1 / 16) * 25.4).toFixed(3))
    expect(signedFeetInchesSixteenths(mm)).toBe("1410'-1 1/16\"")
    expect(signedFeetInchesSixteenths(`-${mm}`)).toBe("-1410'-1 1/16\"")
  })

  it('reduces the fraction', () => {
    expect(signedFeetInchesSixteenths(String(0.125 * 25.4))).toBe("0'-0 1/8\"")
    expect(signedFeetInchesSixteenths(String(0.4375 * 25.4))).toBe("0'-0 7/16\"")
  })

  it('is null for null', () => {
    expect(signedFeetInchesSixteenths(null)).toBeNull()
  })
})
