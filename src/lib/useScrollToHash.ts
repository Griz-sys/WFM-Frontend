import { useEffect } from 'react'
import { useLocation } from 'react-router'

/** Scrolls to the element a URL's #hash names once the page has what it needs to render it.
 *  React Router does not do this, and the element only exists after the page's data loads. */
export function useScrollToHash(ready: boolean) {
  const { hash, key } = useLocation()
  useEffect(() => {
    if (!ready || !hash) return
    const target = document.getElementById(decodeURIComponent(hash.slice(1)))
    if (!target) return
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    target.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' })
    // `key` changes on every navigation, so the same link followed twice scrolls twice
  }, [ready, hash, key])
}
