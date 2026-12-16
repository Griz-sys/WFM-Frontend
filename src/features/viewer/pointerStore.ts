/** Where the pointer is on the sheet (PDF points) and the zoom it was read at. */
export interface PointerAt {
  point: [number, number]
  scale: number
}

/** A value outside React state for something that changes with every mouse move: only the parts
 *  that subscribe to it render again, not the page that holds the drawing. */
export function createPointerStore() {
  let value: PointerAt | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => value,
    set(next: PointerAt | null) {
      if (next === null ? value === null : value !== null && value.point[0] === next.point[0] && value.point[1] === next.point[1] && value.scale === next.scale) return
      value = next
      listeners.forEach((listener) => listener())
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

export type PointerStore = ReturnType<typeof createPointerStore>
