import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { useStableCallback } from './useStableCallback'

describe('useStableCallback', () => {
  it('is the same function on every render', () => {
    const { result, rerender } = renderHook(({ n }) => useStableCallback(() => n), { initialProps: { n: 1 } })
    const first = result.current
    rerender({ n: 2 })
    expect(result.current).toBe(first)
  })

  it('calls the function from the latest render, with its arguments', () => {
    const { result, rerender } = renderHook(({ n }) => useStableCallback((add: number) => n + add), { initialProps: { n: 1 } })
    const call = result.current
    expect(call(10)).toBe(11)
    rerender({ n: 5 })
    act(() => undefined)
    expect(call(10)).toBe(15)
  })
})
