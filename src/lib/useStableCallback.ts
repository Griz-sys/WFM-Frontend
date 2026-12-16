import { useCallback, useLayoutEffect, useRef } from 'react'

/** A function with the same identity on every render that always calls the latest one passed in, so
 *  an event handler can read current state without being a dependency of effects or memoised
 *  children that would otherwise re-run each time. */
export function useStableCallback<Args extends unknown[], Result>(fn: (...args: Args) => Result): (...args: Args) => Result {
  const latest = useRef(fn)
  useLayoutEffect(() => {
    latest.current = fn
  })
  return useCallback((...args: Args) => latest.current(...args), [])
}
