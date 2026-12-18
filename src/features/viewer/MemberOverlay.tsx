import { type CSSProperties, memo, type MouseEvent, type PointerEvent, useMemo, useState } from 'react'

import type { ExtractedMember, GridLine } from '../../api/types'
import { spanText, toViewportRect } from './geometry'
import { memberKind } from './memberAppearance'
import type { PageViewport } from './pdf'
import { type Point, type Snap, SNAP_PX, snapEnd } from './snapEnd'
import { TEKLA_COLOURS, type TeklaColour } from './teklaColours'

interface MemberOverlayProps {
  viewport: PageViewport
  members: ExtractedMember[]
  selectedId: string | null
  hoveredId: string | null
  /** Members ticked for a bulk change: outlined, and named "chosen" in the title. */
  chosenIds?: ReadonlySet<string>
  onSelect: (id: string) => void
  onHover: (id: string | null) => void
  /** Tekla checking colours by member id: each coloured member is drawn along its span too. */
  colours?: Map<string, TeklaColour> | null
  /** Given: the selected member's ends can be dragged; they snap to the page's grid crossings,
   *  other members and grid lines (Alt: no snapping; Shift: the angle is kept). Called with the
   *  new line on release. */
  onMoveEnd?: (member: ExtractedMember, geometry: number[][]) => void
  grids?: GridLine[]
  /** The page's scale (real ÷ drawing): the length is shown while an end is dragged. */
  scaleRatio?: number | null
}

/**
 * Outlines each detected member label on the drawing. Pointer only: the keyboard path to the
 * same members is the Quantities list (one focus stop per member there, not hundreds here).
 */
export const MemberOverlay = memo(function MemberOverlay({ viewport, members, selectedId, hoveredId, chosenIds, onSelect, onHover, colours, onMoveEnd, grids, scaleRatio }: MemberOverlayProps) {
  const shapes = useMemo(
    () =>
      members
        .filter((m) => m.label_bbox)
        .map((m) => ({
          member: m,
          rect: toViewportRect(viewport, m.label_bbox!),
          kind: memberKind(m),
        })),
    [members, viewport],
  )

  // The measured span (support centre to support centre) of the selected member.
  const selected = members.find((m) => m.id === selectedId)
  // Team, 10 Dec 2026: drag an end of the selected member (not a column: its line is its height).
  const movable = Boolean(onMoveEnd && selected && selected.geometry.length === 2 && selected.member_type !== 'column')
  const [moving, setMoving] = useState<{ id: string; end: 0 | 1; snap: Snap } | null>(null)
  const dragging = moving && selected && moving.id === selected.id ? moving : null
  const selectedSpan = useMemo(() => {
    if (!selected || selected.geometry.length < 2 || (selected.length_mm == null && !movable)) return null
    const ends = selected.geometry.slice(0, 2) as [number, number][]
    if (dragging) ends[dragging.end] = dragging.snap.point
    const [x1, y1] = viewport.convertToViewportPoint(ends[0]![0], ends[0]![1])
    const [x2, y2] = viewport.convertToViewportPoint(ends[1]![0], ends[1]![1])
    return { x1: x1!, y1: y1!, x2: x2!, y2: y2! }
  }, [selected, viewport, movable, dragging])

  const pdfPoint = (event: PointerEvent<SVGElement>): [number, number] => {
    const box = (event.currentTarget.ownerSVGElement ?? event.currentTarget).getBoundingClientRect()
    return viewport.convertToPdfPoint(event.clientX - box.left, event.clientY - box.top) as [number, number]
  }
  const handle = (end: 0 | 1) =>
    movable
      ? {
          className: 'member-span__handle',
          role: 'presentation',
          onPointerDown: (event: PointerEvent<SVGCircleElement>) => {
            if (event.button !== 0) return
            event.stopPropagation() // not a pan of the drawing
            document.getSelection()?.removeAllRanges() // else Shift selects the page's text up to here
            event.currentTarget.setPointerCapture?.(event.pointerId)
            const [x, y] = selected!.geometry[end] as [number, number]
            setMoving({ id: selected!.id, end, snap: { point: [x, y], label: null } })
          },
          onPointerMove: (event: PointerEvent<SVGCircleElement>) => {
            if (!dragging || dragging.end !== end) return
            const snap = snapEnd(pdfPoint(event), {
              grids: grids ?? [],
              members,
              tolerance: event.altKey ? 0 : SNAP_PX / viewport.scale,
              exclude: selected!.id,
              along: event.shiftKey ? (selected!.geometry as [Point, Point]) : undefined,
            })
            setMoving({ ...dragging, snap })
          },
          onPointerUp: (event: PointerEvent<SVGCircleElement>) => {
            event.stopPropagation()
            if (!dragging) return
            setMoving(null)
            const geometry = selected!.geometry.slice(0, 2).map((p) => [...p])
            const [ox, oy] = geometry[end] as [number, number]
            const [nx, ny] = dragging.snap.point
            if (Math.hypot(nx - ox, ny - oy) * viewport.scale < 1) return // a click, not a move
            geometry[end] = [nx, ny]
            onMoveEnd!(selected!, geometry)
          },
          onClick: (event: MouseEvent) => event.stopPropagation(),
        }
      : {}
  // While dragging: where the end lands and the member's length there (team, 10 Dec 2026).
  const snapAt = dragging ? viewport.convertToViewportPoint(...dragging.snap.point) : null
  const dragText = (() => {
    if (!dragging || !selected) return null
    const other = selected.geometry[dragging.end === 0 ? 1 : 0] as [number, number]
    const length = spanText(other, dragging.snap.point, scaleRatio)
    return [dragging.snap.label ?? 'Free', length].filter(Boolean).join(' · ')
  })()

  // With the Tekla colours on, every coloured member's span, dashed like the old Wireframer's.
  const spans = useMemo(() => {
    if (!colours) return []
    return members.flatMap((m) => {
      const colour = colours.get(m.id)
      if (!colour || m.geometry.length < 2) return []
      const [[ax, ay], [bx, by]] = m.geometry as [[number, number], [number, number]]
      const [x1, y1] = viewport.convertToViewportPoint(ax, ay)
      const [x2, y2] = viewport.convertToViewportPoint(bx, by)
      return [{ id: m.id, colour: TEKLA_COLOURS[colour].colour, x1: x1!, y1: y1!, x2: x2!, y2: y2! }]
    })
  }, [members, viewport, colours])

  return (
    <>
      <svg
        className="member-overlay"
        width={viewport.width}
        height={viewport.height}
        viewBox={`0 0 ${viewport.width} ${viewport.height}`}
        aria-hidden="true"
      >
        {spans.length > 0 && (
          <g className="tekla-spans" aria-hidden="true">
            {spans.map((l) => (
              <line key={l.id} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke={l.colour} />
            ))}
          </g>
        )}
        {shapes.map(({ member, rect, kind }) => {
          const colour = colours?.get(member.id)
          const chosen = chosenIds?.has(member.id) ?? false
          return (
            <rect
              key={member.id}
              data-member-id={member.id}
              data-kind={kind}
              data-tekla={colour}
              style={colour ? ({ '--tekla': TEKLA_COLOURS[colour].colour } as CSSProperties) : undefined}
              data-selected={member.id === selectedId || undefined}
              data-chosen={chosen || undefined}
              data-hovered={member.id === hoveredId || undefined}
              className={`member-shape member-shape--${kind}`}
              x={rect.x}
              y={rect.y}
              width={rect.width}
              height={rect.height}
              rx={2}
              onClick={(event) => {
                event.stopPropagation()
                onSelect(member.id)
              }}
              onPointerEnter={() => onHover(member.id)}
              onPointerLeave={() => onHover(null)}
            >
              <title>{`${member.designation} — ${colour ? TEKLA_COLOURS[colour].label : memberKind(member)}${chosen ? ', chosen' : ''}`}</title>
            </rect>
          )
        })}
      </svg>
      {/* The selected member's line and its end handles: a layer of their own over the column
          squares, so an end on a column can still be grabbed (team, 10 Dec 2026). */}
      {selectedSpan && (
        <svg className="member-overlay member-overlay--top" width={viewport.width} height={viewport.height} viewBox={`0 0 ${viewport.width} ${viewport.height}`} aria-hidden="true">
          <g className="member-span" aria-hidden="true">
            <line x1={selectedSpan.x1} y1={selectedSpan.y1} x2={selectedSpan.x2} y2={selectedSpan.y2} />
            <circle cx={selectedSpan.x1} cy={selectedSpan.y1} r={movable ? 6 : 4} data-end="start" {...handle(0)} />
            <circle cx={selectedSpan.x2} cy={selectedSpan.y2} r={movable ? 6 : 4} data-end="end" {...handle(1)} />
            {snapAt && dragText && (
              <text className="member-span__snap" x={snapAt[0]! + 10} y={snapAt[1]! - 10}>
                {dragText}
              </text>
            )}
          </g>
        </svg>
      )}
    </>
  )
})
