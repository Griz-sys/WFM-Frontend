import { useEffect } from 'react'

import { useStableCallback } from './useStableCallback'

/** Calls ``handler`` for every key pressed anywhere on the page. The listener is added once; the
 *  handler may read current state freely. */
export function useWindowKeydown(handler: (event: KeyboardEvent) => void) {
  const onKeyDown = useStableCallback(handler)
  useEffect(() => {
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onKeyDown])
}
