import { type CSSProperties, memo, type MouseEvent, type PointerEvent, useEffect, useMemo, useState } from 'react'

import type { ExtractedMember, GridLine } from '../../api/types'
import { signedFeetInchesSixteenths } from '../abm/format'
import { toViewportRect } from './geometry'
import { LengthEntry } from './LengthEntry'
import { memberState, type MemberState } from './memberAppearance'
import type { PageViewport } from './pdf'
import type { ExportedAxis } from './exportedGrids'
import { endAtLength, type Point, type Snap, snapEnd } from './snapEnd'
import { spanLength, type SpanContext } from './spanLength'
import { TEKLA_COLOURS, type TeklaColour } from './teklaColours'

interface MemberOverlayProps {
  viewport: PageViewport
  members: ExtractedMember[]
  selectedId: string | null
  hoveredId: string | null
  /** A click on a member: it is highlighted in the list. Not called for a double-click, nor for
   *  Ctrl or ⌘ + click (those call `onOpen`). */
  onSelect: (id: string) => void
  /** Double-click, Ctrl + click or ⌘ + click: open the member for editing. */
  onOpen?: (id: string) => void
  /** The pointer is over a member (with where it is, for the small card), or left it. */
  onHover: (id: string | null, at?: { x: number; y: number }) => void
  /** Members picked together (the thickness switch, or a box): drawn as picked. */
  pickedIds?: ReadonlySet<string>
  /** Members lit without being picked. */
  litIds?: ReadonlySet<string>
  /** Tekla checking colours by member id: each coloured member is drawn along its span too. */
  colours?: Map<string, TeklaColour> | null
  /** Given: the selected member's ends can be dragged; they snap to the page's grid crossings,
   *  other members and grid lines (Alt: no snapping; Shift: the angle is kept). Called with the
   *  new line on release. */
  onMoveEnd?: (member: ExtractedMember, geometry: number[][]) => void
  grids?: GridLine[]
  /** The page's export of its grids: with them the length shown while an end is dragged is the
   *  printed spacing when both ends are on grid lines, as the saved length will be. */
  axes?: ExportedAxis[]
  /** The page's turn (degrees), for placing the grids by the export. */
  rotation?: number
  /** The page's scale (real ÷ drawing): the length is shown while an end is dragged. */
  scaleRatio?: number | null
  /** A moved end still being saved: the selected member's line stays where it was placed (and its
   *  ends cannot be grabbed) until the saved member arrives, instead of jumping back and forth. */
  savingEnd?: { id: string; geometry: number[][] } | null
}

interface Shape {
  member: ExtractedMember
  state: MemberState
  rect: { x: number; y: number; width: number; height: number }
  /** The member's own line, when it has no label to outline. */
  line: { x1: number; y1: number; x2: number; y2: number } | null
}

const STATE_TEXT = { look: 'needs a look', manual: 'edited by hand', ok: 'extracted' } as const

const SNAP_PX = 12 // how near (screen px) a dragged end must come to snap to something

/** An end being dragged. Ctrl while dragging opens a box to type the length (``typing``): it stays
 *  open once the button is let go (``released``), and ``typedMm`` previews what is typed. */
interface Moving {
  id: string
  end: 0 | 1
  snap: Snap
  typing?: boolean
  released?: boolean
  typedMm?: number | null
}

const MM_PER_POINT = (scaleRatio: number) => (25.4 * scaleRatio) / 72

/** The member's length (as feet-inches) with its ends at ``a`` and ``b``: as the saved length will be. */
function lengthText(a: Point, b: Point, context: SpanContext): string | null {
  const mm = spanLength(a, b, context)
  return mm === null ? null : signedFeetInchesSixteenths(mm.toFixed(1))
}

/** Where the dragged end lands: the typed length from the other end, towards the pointer, once one
 *  is typed; otherwise where it snapped. */
function landing(d: Moving, member: ExtractedMember, scaleRatio: number | null | undefined): Point {
  if (d.typing && d.typedMm != null && scaleRatio) {
    const typed = endAtLength(member.geometry[d.end === 0 ? 1 : 0] as Point, d.snap.point, d.typedMm / MM_PER_POINT(scaleRatio), member.geometry[d.end] as Point)
    if (typed) return typed
  }
  return d.snap.point
}

/**
 * Outlines each detected member label on the drawing. Pointer only: the keyboard path to the
 * same members is the Quantities list (one focus stop per member there, not hundreds here).
 */
export const MemberOverlay = memo(function MemberOverlay({ viewport, members, selectedId, hoveredId, onSelect, onOpen, onHover, pickedIds, litIds, colours, onMoveEnd, grids, axes, rotation = 0, scaleRatio, savingEnd }: MemberOverlayProps) {
  const span = useMemo<SpanContext>(() => ({ grids: grids ?? [], axes: axes ?? [], rotation, scaleRatio }), [grids, axes, rotation, scaleRatio])
  const shapes = useMemo(
    () =>
      members.flatMap<Shape>((m) => {
        const state = memberState(m)
        if (m.label_bbox) return [{ member: m, state, rect: toViewportRect(viewport, m.label_bbox), line: null }]
        // Added by hand: no label to outline, so its own line (a beam) or a small square (a column).
        if (m.geometry.length >= 2) {
          const [a, b] = m.geometry as [[number, number], [number, number]]
          const [x1, y1] = viewport.convertToViewportPoint(a[0], a[1]) as [number, number]
          const [x2, y2] = viewport.convertToViewportPoint(b[0], b[1]) as [number, number]
          const rect = { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) }
          return [{ member: m, state, rect, line: { x1, y1, x2, y2 } }]
        }
        if (m.geometry.length === 1) {
          const [x, y] = viewport.convertToViewportPoint(m.geometry[0]![0]!, m.geometry[0]![1]!) as [number, number]
          const half = 8
          return [{ member: m, state, rect: { x: x - half, y: y - half, width: half * 2, height: half * 2 }, line: null }]
        }
        return []
      }),
    [members, viewport],
  )

  // The measured span (support centre to support centre) of the selected member.
  const selected = members.find((m) => m.id === selectedId)
  // Team, 10 Dec 2026: drag an end of the selected member (not a column: its line is its height).
  const saving = savingEnd && selected && savingEnd.id === selected.id ? savingEnd : null
  const movable = Boolean(onMoveEnd && selected && selected.geometry.length === 2 && selected.member_type !== 'column' && !saving)
  const [moving, setMoving] = useState<Moving | null>(null)
  const dragging = moving && selected && moving.id === selected.id ? moving : null
  // Another member picked (or none) while an end is held or its length is being typed: that drag is over.
  const [draggedFor, setDraggedFor] = useState(selectedId)
  if (draggedFor !== selectedId) {
    setDraggedFor(selectedId)
    setMoving(null)
  }
  // Ctrl (⌘) while an end is held opens the box for its length: only on a page with a scale.
  const canType = Boolean(dragging && scaleRatio)
  useEffect(() => {
    if (!canType) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Control' || event.key === 'Meta') setMoving((m) => (m && !m.typing ? { ...m, typing: true, typedMm: null } : m))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canType])
  const selectedSpan = useMemo(() => {
    if (!selected || selected.geometry.length < 2 || (selected.length_mm == null && !movable && !saving)) return null
    const ends = (saving ? saving.geometry : selected.geometry).slice(0, 2) as [number, number][]
    if (dragging) ends[dragging.end] = landing(dragging, selected, scaleRatio)
    const [x1, y1] = viewport.convertToViewportPoint(ends[0]![0], ends[0]![1])
    const [x2, y2] = viewport.convertToViewportPoint(ends[1]![0], ends[1]![1])
    return { x1: x1!, y1: y1!, x2: x2!, y2: y2! }
  }, [selected, viewport, movable, dragging, scaleRatio, saving])

  const pdfPoint = (event: PointerEvent<SVGElement>): [number, number] => {
    const box = (event.currentTarget.ownerSVGElement ?? event.currentTarget).getBoundingClientRect()
    return viewport.convertToPdfPoint(event.clientX - box.left, event.clientY - box.top) as [number, number]
  }
  const moveEndTo = (end: 0 | 1, [x, y]: Point) => {
    const geometry = selected!.geometry.slice(0, 2).map((p) => [...p])
    geometry[end] = [x, y]
    onMoveEnd!(selected!, geometry)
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
            if (!dragging || dragging.end !== end || dragging.released) return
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
            if (!dragging || dragging.released) return
            if (dragging.typing) return setMoving({ ...dragging, released: true }) // the length is still being typed
            setMoving(null)
            const [ox, oy] = selected!.geometry[end] as [number, number]
            const [nx, ny] = dragging.snap.point
            if (Math.hypot(nx - ox, ny - oy) * viewport.scale < 1) return // a click, not a move
            moveEndTo(end, dragging.snap.point)
          },
          onClick: (event: MouseEvent) => event.stopPropagation(),
        }
      : {}
  // While dragging: where the end lands and the member's length there (team, 10 Dec 2026).
  const snapAt = dragging ? viewport.convertToViewportPoint(...dragging.snap.point) : null
  const otherEnd = dragging && selected ? (selected.geometry[dragging.end === 0 ? 1 : 0] as Point) : null
  const dragText =
    dragging && otherEnd && !dragging.typing // while typing, the box says the length
      ? [dragging.snap.label ?? 'Free', lengthText(dragging.snap.point, otherEnd, span)].filter(Boolean).join(' · ')
      : null
  const lengthBox = dragging?.typing && snapAt && otherEnd ? { x: snapAt[0]! + 12, y: snapAt[1]! + 12, initial: lengthText(dragging.snap.point, otherEnd, span) ?? '' } : null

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
        {shapes.map(({ member, rect, state, line }) => {
          const colour = colours?.get(member.id)
          const common = {
            'data-member-id': member.id,
            'data-state': state,
            'data-tekla': colour,
            style: colour ? ({ '--tekla': TEKLA_COLOURS[colour].colour } as CSSProperties) : undefined,
            'data-selected': member.id === selectedId || undefined,
            'data-picked': pickedIds?.has(member.id) || undefined,
            'data-lit': litIds?.has(member.id) || undefined,
            'data-hovered': member.id === hoveredId || undefined,
            className: `member-shape member-shape--${state}${line ? ' member-shape--line' : ''}`,
            onClick: (event: MouseEvent) => {
              event.stopPropagation()
              if (event.ctrlKey || event.metaKey) return onOpen?.(member.id)
              if (event.detail > 1) return // the second click of a double-click: opened by it
              onSelect(member.id)
            },
            onDoubleClick: (event: MouseEvent) => {
              event.stopPropagation()
              onOpen?.(member.id)
            },
            onPointerEnter: (event: PointerEvent) => onHover(member.id, { x: event.clientX, y: event.clientY }),
            onPointerMove: (event: PointerEvent) => onHover(member.id, { x: event.clientX, y: event.clientY }),
            onPointerLeave: () => onHover(null),
          }
          const title = <title>{`${member.designation || 'No section'} — ${colour ? TEKLA_COLOURS[colour].label : STATE_TEXT[state]}`}</title>
          const flag = member.needs_look ? (
            <g className="flag-mark" aria-hidden="true">
              <circle cx={rect.x + rect.width + 6} cy={rect.y - 6} r={8} />
              <text x={rect.x + rect.width + 6} y={rect.y - 5.5}>
                !
              </text>
            </g>
          ) : null
          return line ? (
            <g key={member.id}>
              <line {...common} x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} />
              {title}
              {flag}
            </g>
          ) : (
            <g key={member.id}>
              <rect {...common} x={rect.x} y={rect.y} width={rect.width} height={rect.height} rx={2}>
                {title}
              </rect>
              {flag}
            </g>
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
      {lengthBox && dragging && selected && (
        <LengthEntry
          x={lengthBox.x}
          y={lengthBox.y}
          initial={lengthBox.initial}
          onChange={(typedMm) => setMoving((m) => (m?.typing ? { ...m, typedMm } : m))}
          onApply={(typedMm) => {
            const end = typedMm === null ? dragging.snap.point : landing({ ...dragging, typedMm }, selected, scaleRatio)
            setMoving(null)
            const [ox, oy] = selected.geometry[dragging.end] as Point
            if (Math.hypot(end[0] - ox, end[1] - oy) * viewport.scale >= 1) moveEndTo(dragging.end, end) // else it is where it was
          }}
          onCancel={() => setMoving((m) => (m?.typing ? null : m))}
        />
      )}
    </>
  )
})
