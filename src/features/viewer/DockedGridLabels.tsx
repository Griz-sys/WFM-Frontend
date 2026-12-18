import { useEffect, useMemo, useState, type CSSProperties, type RefObject } from 'react'

import type { GridLine } from '../../api/types'
import { dockGridLabels, screenGrid } from './gridLabelDock'
import type { Rect } from './geometry'
import { isConfirmedGrid } from './grids'
import type { PageViewport } from './pdf'

/** Where the scroll area sits over the stage, and the part of the page layer it shows. */
interface Frame {
  left: number
  top: number
  width: number
  height: number
  view: Rect
}

const sameFrame = (a: Frame | null, b: Frame) =>
  a !== null &&
  a.left === b.left &&
  a.top === b.top &&
  a.width === b.width &&
  a.height === b.height &&
  a.view.x === b.view.x &&
  a.view.y === b.view.y

/**
 * The labels of grid lines on screen whose bubbles are scrolled out of view, docked at the edge
 * of the scroll area so a zoomed-in drawing can still be read. It tracks the scrolling itself,
 * so the drawing and its overlays do not render again on every scroll.
 */
export function DockedGridLabels({
  scrollRef,
  layerRef,
  viewport,
  grids,
  printed,
  highlight,
  onGridClick,
}: {
  scrollRef: RefObject<HTMLDivElement | null>
  layerRef: RefObject<HTMLDivElement | null>
  viewport: PageViewport
  grids: GridLine[]
  printed?: ReadonlySet<string>
  highlight: string | null
  onGridClick?: (label: string, point: [number, number], line: GridLine) => void
}) {
  const [frame, setFrame] = useState<Frame | null>(null)

  useEffect(() => {
    const scroller = scrollRef.current
    const layer = layerRef.current
    if (!scroller || !layer) return
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = scroller
      const next: Frame = {
        left: scroller.offsetLeft + scroller.clientLeft,
        top: scroller.offsetTop + scroller.clientTop,
        width,
        height,
        view: { x: scroller.scrollLeft - layer.offsetLeft, y: scroller.scrollTop - layer.offsetTop, width, height },
      }
      setFrame((previous) => (sameFrame(previous, next) ? previous : next))
    }
    let pending = 0
    const onScroll = () => {
      if (!pending) {
        pending = requestAnimationFrame(() => {
          pending = 0
          measure()
        })
      }
    }
    measure()
    scroller.addEventListener('scroll', onScroll, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(scroller)
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      observer?.disconnect()
      cancelAnimationFrame(pending)
    }
    // The layer moves and resizes with the viewport (zoom, a new page), so measure again then.
  }, [scrollRef, layerRef, viewport])

  const onScreen = useMemo(() => grids.map((g) => screenGrid(viewport, g)), [grids, viewport])
  const docked = useMemo(
    () => (frame && frame.width > 0 && frame.height > 0 ? dockGridLabels(onScreen, frame.view) : null),
    [onScreen, frame],
  )
  if (!frame || !docked || docked.labels.length === 0) return null

  return (
    <div
      className="grid-dock"
      aria-hidden={onGridClick ? undefined : true}
      style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height, fontSize: docked.fontSize }}
    >
      {docked.labels.map(({ grid: g, side, at, row, inset }) => {
        const key = `${g.label}-${side}-${Math.round(at)}`
        // Placed from the edge it sits on; a label in a later row also draws a stem back to the
        // edge, so it hangs from its own line past the labels in the rows before it.
        const style: CSSProperties & { '--stem': string } = {
          ...(side === 'top' || side === 'bottom' ? { left: at } : { top: at }),
          ...{ [side]: inset },
          '--stem': `${inset}px`,
        }
        const props = {
          className: 'grid-dock__label',
          'data-side': side,
          'data-row': row > 0 ? row : undefined,
          'data-person': g.person ? 'true' : undefined,
          'data-confirmed': isConfirmedGrid(g, printed) ? 'true' : 'false',
          'data-highlighted': g.label === highlight ? 'true' : undefined,
          style,
        }
        return onGridClick ? (
          <button
            key={key}
            {...props}
            type="button"
            aria-label={`Edit grid ${g.label}`}
            onClick={() => onGridClick(g.label, [(g.x1 + g.x2) / 2, (g.y1 + g.y2) / 2], g)}
          >
            {g.label}
          </button>
        ) : (
          <span key={key} {...props}>
            {g.label}
          </span>
        )
      })}
    </div>
  )
}
