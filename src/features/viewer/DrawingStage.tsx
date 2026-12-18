import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from 'react'

import type { ColumnSymbol, DimensionLine, ExtractedMember, GridLine } from '../../api/types'
import { ErrorState, LoadingState } from '../../components/feedback/States'
import { Button } from '../../components/ui/Button'
import { describeColumn } from './columnSymbols'
import { spanText, toViewportRect } from './geometry'
import { DockedGridLabels } from './DockedGridLabels'
import { arcScreenPoints } from './gridLabelDock'
import { gridsBox, isConfirmedGrid } from './grids'
import { MemberOverlay } from './MemberOverlay'
import type { loadPdf, PageViewport } from './pdf'
import { PdfPageCanvas } from './PdfPageCanvas'
import { pickEnd, type Point, type Snap } from './snapEnd'
import type { TeklaColour } from './teklaColours'

const ZOOM_STEPS = [0.1, 0.15, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4]
const MIN_ZOOM = ZOOM_STEPS[0]!
const MAX_ZOOM = ZOOM_STEPS[ZOOM_STEPS.length - 1]!
/** Zoom used when jumping to a member if the drawing is shown smaller than this. */
const FOCUS_ZOOM = 1.5
const DRAG_THRESHOLD = 4 // px of movement before a press counts as panning, not clicking
/** Wheel movement (px) per zoom step: one notch of a mouse wheel; a touchpad's small moves add up. */
const WHEEL_STEP = 50

function nextZoom(z: number, direction: 1 | -1) {
  const candidates = direction === 1 ? ZOOM_STEPS.filter((s) => s > z + 0.001) : ZOOM_STEPS.filter((s) => s < z - 0.001)
  return direction === 1 ? (candidates[0] ?? MAX_ZOOM) : (candidates[candidates.length - 1] ?? MIN_ZOOM)
}

type Fit = 'width' | 'page' | null

/** [left, bottom, right, top] of part of the sheet, PDF points. */
export type Box = [number, number, number, number]

/** Zoom to a box of the sheet; a new ``nonce`` asks again for the same box. */
export interface ZoomRequest {
  box: Box
  nonce: number
}

export interface FocusRequest {
  memberId: string
  nonce: number // a new request for the same member still re-centres
}

interface DrawingStageProps {
  widthPt: number
  heightPt: number
  rotation: number
  pageNumber: number
  /** The page's number in the PDF loaded (``pdfState``): 1 for the page's own file. */
  docPage?: number
  label: string
  pdfState: { data?: Awaited<ReturnType<typeof loadPdf>>; error: Error | null; isPending: boolean; refetch: () => unknown }
  download: { loaded: number; total?: number } | null
  /** The page as a picture (``usePagePreview``): shown at once, under the PDF as it is drawn. */
  previewUrl?: string | null
  members: ExtractedMember[]
  showLabels: boolean
  /** Tekla checking colours by member id (the "Tekla colours" switch), or none. */
  teklaColours?: Map<string, TeklaColour> | null
  selectedId: string | null
  /** Given: the selected member's ends can be dragged on the drawing (snapping to grids). */
  onMoveEnd?: (member: ExtractedMember, geometry: number[][]) => void
  /** The page's scale (real ÷ drawing), for the length shown while an end is dragged. */
  scaleRatio?: number | null
  hoveredId: string | null
  /** Members ticked in the list (for a bulk change), outlined on the drawing. */
  chosenIds?: ReadonlySet<string>
  focus: FocusRequest | null
  onSelect: (id: string | null) => void
  onHover: (id: string | null) => void
  toolbar?: ReactNode
  /** Undo buttons and messages for the tools: a line under the toolbar, only while there are any. */
  status?: ReactNode
  /** The key to the overlays, in the drawing's corner (not in the one-row toolbar). */
  legend?: ReactNode
  /** When true, the next click on the drawing reports its PDF-space point instead of selecting. */
  placing?: boolean
  onPlace?: (point: [number, number]) => void
  /** While placing: a drag draws a box instead of panning, reported in PDF points
   *  ([left, bottom, right, top]); a plain click still reports a point (``onPlace``). */
  boxing?: boolean
  onBox?: (box: [number, number, number, number]) => void
  /** While placing: two clicks give a member's two ends (snapping as a dragged end does), not one
   *  point. The value names the pick, so that another pick starts at its own first end. */
  pickingLine?: string | null
  onPickLine?: (line: [Point, Point]) => void
  /** A picked line that is not saved yet, drawn on the drawing. */
  previewLine?: [Point, Point] | null
  /** A label box that is not saved yet, drawn on the drawing. */
  previewBox?: Box | null
  onCancelPlace?: () => void
  /** The part of the sheet counted ([left, bottom, right, top], PDF points): outside is dimmed. */
  area?: [number, number, number, number] | null
  /** A labelled point to mark on the drawing (PDF points), e.g. the reference grid point. */
  marker?: { point: [number, number]; label: string } | null
  /** The line a pen was just read from ([x1, y1, x2, y2], PDF points), highlighted while it is
   *  being decided on. */
  highlightLine?: [number, number, number, number] | null
  /** Text shown while placing (default: placing a member). */
  placingHint?: string
  /** Column symbols found on the plan (drawn with the outlines). */
  columns?: ColumnSymbol[] | null
  /** A click on a column's box (a person removing a column found wrongly); none: not clickable. */
  onColumnClick?: (column: ColumnSymbol) => void
  /** Clicking a grid line edits it (Add grids): its label, the point clicked and the line (which
   *  one, when the label names several). */
  onGridClick?: (label: string, point: [number, number], line: GridLine) => void
  /** Structural grid lines found on the plan, drawn when ``showGrids`` is on. */
  grids?: GridLine[] | null
  /** Reference lines at the ends of dimensions printed from a grid line, drawn with the grids. */
  dimensionLines?: DimensionLine[] | null
  showGrids?: boolean
  /** Grids whose spacing a printed dimension gives (drawn as confirmed, with those a person set). */
  printedGrids?: ReadonlySet<string>
  /** The label of a grid to mark out on the drawing (every line drawn with it). */
  highlightGrid?: string | null
  /** Zoom to a part of the sheet and centre on it, e.g. the grid shown from the Grids tab. */
  zoomTo?: ZoomRequest | null
  showDimensionLines?: boolean
}

function downloadLabel(download: { loaded: number; total?: number } | null): string {
  if (!download) return 'Loading drawing…'
  const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`
  if (!download.total) return `Loading drawing… ${mb(download.loaded)}`
  const percent = Math.min(100, Math.round((download.loaded / download.total) * 100))
  return percent >= 100 ? 'Preparing drawing…' : `Loading drawing… ${percent}% of ${mb(download.total)}`
}

export function DrawingStage(props: DrawingStageProps) {
  const { widthPt, heightPt, rotation, pageNumber, label, pdfState, download, members, showLabels, focus } = props
  const scrollRef = useRef<HTMLDivElement>(null)
  const layerRef = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(0.25)
  const [fit, setFit] = useState<Fit>('width')
  // Tied to its page so the previous page's geometry is never used for the next page.
  const [pageViewport, setPageViewport] = useState<{ page: number; viewport: PageViewport } | null>(null)
  const viewport = pageViewport?.page === pageNumber ? pageViewport.viewport : null
  const onViewport = useCallback((vp: PageViewport) => setPageViewport({ page: pageNumber, viewport: vp }), [pageNumber])
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null)
  // A box being drawn (layer pixels from its corner where the press started), and whether the
  // last press drew one (then its click is not a placement).
  const boxStart = useRef<{ x: number; y: number } | null>(null)
  const boxed = useRef(false)
  const [band, setBand] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const handledFocus = useRef<number | null>(null)

  const [displayW, displayH] = rotation === 90 || rotation === 270 ? [heightPt, widthPt] : [widthPt, heightPt]
  const gridsShown = (props.showGrids && props.grids) || []
  // The selected member's ends can be dragged (as MemberOverlay offers them): say so.
  const selectedMember = members.find((m) => m.id === props.selectedId)
  const movableSelected = Boolean(selectedMember && selectedMember.geometry.length === 2 && selectedMember.member_type !== 'column')
  const dimensionLinesShown = (props.showDimensionLines && props.dimensionLines) || []

  const fitZoom = useCallback(
    (mode: Exclude<Fit, null>) => {
      const box = scrollRef.current
      if (!box || !displayW || !displayH) return 1
      const availW = box.clientWidth - 32
      const availH = box.clientHeight - 32
      const z = mode === 'width' ? availW / displayW : Math.min(availW / displayW, availH / displayH)
      return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))
    },
    [displayW, displayH],
  )

  useEffect(() => {
    if (!fit) return
    // Ignore changes under 1%: a fit that adds or removes a scrollbar must not refit forever
    // (the drawing kept re-rendering, "blurring", on tall sheets: 18 Oct 2026).
    const apply = () => {
      const next = fitZoom(fit)
      setZoom((z) => (Math.abs(next - z) / z < 0.01 ? z : next))
    }
    apply()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(apply)
    if (observer && scrollRef.current) observer.observe(scrollRef.current)
    return () => observer?.disconnect()
  }, [fit, fitZoom])

  // Jump to a member, step 1 (during render, on a new request): zoom in if the drawing is
  // shown small. Step 2 (effect below) centres the label once the page has re-rendered.
  const [seenFocus, setSeenFocus] = useState<number | null>(null)
  if (focus && focus.nonce !== seenFocus) {
    setSeenFocus(focus.nonce)
    if (zoom < FOCUS_ZOOM) {
      setFit(null)
      setZoom(FOCUS_ZOOM)
    }
  }

  useEffect(() => {
    if (!focus || handledFocus.current === focus.nonce || !viewport) return
    const member = members.find((m) => m.id === focus.memberId)
    if (!member?.label_bbox) return
    if (Math.abs(viewport.scale - zoom) > 0.001) return // wait for the re-rendered viewport
    handledFocus.current = focus.nonce
    const box = scrollRef.current
    const layer = layerRef.current
    if (!box || !layer) return
    const rect = toViewportRect(viewport, member.label_bbox)
    box.scrollTo({
      left: layer.offsetLeft + rect.x + rect.width / 2 - box.clientWidth / 2,
      top: layer.offsetTop + rect.y + rect.height / 2 - box.clientHeight / 2,
      behavior: 'smooth',
    })
  }, [focus, viewport, zoom, members])

  // Zoom to a box of the sheet (PDF points), then centre on it once the page has re-rendered at
  // that zoom: Fit plan (the plan's grids, not the title block and notes) and a grid shown from
  // the Grids tab (``zoomTo``).
  // Only where grids can be shown: elsewhere (the ABM) they are given for snapping alone.
  const planBox = useMemo(() => (props.showGrids === undefined ? null : gridsBox(props.grids)), [props.showGrids, props.grids])
  const [boxRequest, setBoxRequest] = useState<{ box: Box; nonce: number } | null>(null)
  const handledBox = useRef(0)
  const zoomToBox = useCallback(
    (target: Box) => {
      const scroller = scrollRef.current
      if (!viewport || !scroller) return
      const rect = toViewportRect(viewport, target)
      const z = Math.min((scroller.clientWidth - 32) / (rect.width / viewport.scale), (scroller.clientHeight - 32) / (rect.height / viewport.scale))
      setFit(null)
      setZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z)))
      setBoxRequest((r) => ({ box: target, nonce: (r?.nonce ?? 0) + 1 }))
    },
    [viewport],
  )
  const fitPlan = () => {
    if (planBox) zoomToBox(planBox)
  }
  useEffect(() => {
    if (!boxRequest || handledBox.current === boxRequest.nonce || !viewport) return
    if (Math.abs(viewport.scale - zoom) > 0.001) return // wait for the re-rendered viewport
    handledBox.current = boxRequest.nonce
    const scroller = scrollRef.current
    const layer = layerRef.current
    if (!scroller || !layer) return
    const rect = toViewportRect(viewport, boxRequest.box)
    scroller.scrollTo({
      left: layer.offsetLeft + rect.x + rect.width / 2 - scroller.clientWidth / 2,
      top: layer.offsetTop + rect.y + rect.height / 2 - scroller.clientHeight / 2,
    })
  }, [boxRequest, viewport, zoom])
  const { zoomTo } = props
  const seenZoomTo = useRef(0)
  useEffect(() => {
    if (!zoomTo || seenZoomTo.current === zoomTo.nonce || !viewport) return
    seenZoomTo.current = zoomTo.nonce
    zoomToBox(zoomTo.box)
  }, [zoomTo, viewport, zoomToBox])

  // Esc leaves placement mode.
  const { placing, onCancelPlace, onPlace } = props
  useEffect(() => {
    if (!placing) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancelPlace?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [placing, onCancelPlace])

  const pickKey = placing && props.pickingLine ? `${pageNumber}:${props.pickingLine}` : null
  const [picked, setPicked] = useState<{ key: string; point: Point } | null>(null)
  if (picked && picked.key !== pickKey) setPicked(null) // a pick that ended leaves no first end
  const firstEnd = picked && picked.key === pickKey ? picked.point : null

  const pdfAt = (event: React.MouseEvent): Point | null => {
    const layer = layerRef.current
    if (!layer || !viewport) return null
    const box = layer.getBoundingClientRect()
    return viewport.convertToPdfPoint(event.clientX - box.left, event.clientY - box.top) as Point
  }
  const placeAt = (event: React.MouseEvent) => {
    const at = pdfAt(event)
    if (at) onPlace?.([tenth(at[0]), tenth(at[1])])
  }
  const pickAt = (event: React.MouseEvent) => {
    const at = pdfAt(event)
    if (!at || !viewport || !pickKey) return
    const snap = pickEnd(at, { first: firstEnd, grids: props.grids ?? [], members, scale: viewport.scale, shift: event.shiftKey, alt: event.altKey })
    const end: Point = [tenth(snap.point[0]), tenth(snap.point[1])]
    if (!firstEnd) return setPicked({ key: pickKey, point: end })
    if (Math.hypot(end[0] - firstEnd[0], end[1] - firstEnd[1]) * viewport.scale < 1) return // the same point: no line yet
    setPicked(null)
    props.onPickLine?.([firstEnd, end])
  }

  const step = (direction: 1 | -1) => {
    setFit(null)
    setZoom((z) => nextZoom(z, direction))
  }

  // The mouse wheel zooms about the point under the pointer (Shift + wheel scrolls). A native
  // listener, because React's wheel listener is passive and cannot stop the page scrolling.
  const zoomNow = useRef(zoom)
  const wheelSum = useRef(0)
  // The drawing point (at zoom 1) to keep under the pointer, and where the pointer is in the box.
  const anchor = useRef<{ x: number; y: number; px: number; py: number } | null>(null)
  useEffect(() => {
    const box = scrollRef.current
    if (!box) return
    const onWheel = (event: globalThis.WheelEvent) => {
      if (event.shiftKey) return
      event.preventDefault()
      const lines = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? box.clientHeight : 1
      wheelSum.current += event.deltaY * lines
      if (Math.abs(wheelSum.current) < WHEEL_STEP || anchor.current) return
      const direction = wheelSum.current < 0 ? 1 : -1
      wheelSum.current = 0
      const z = zoomNow.current
      const next = nextZoom(z, direction)
      if (next === z) return
      const at = box.getBoundingClientRect()
      const layer = layerRef.current
      const px = event.clientX - at.left
      const py = event.clientY - at.top
      anchor.current = {
        x: (box.scrollLeft + px - (layer?.offsetLeft ?? 0)) / z,
        y: (box.scrollTop + py - (layer?.offsetTop ?? 0)) / z,
        px,
        py,
      }
      setFit(null)
      setZoom(next)
    }
    box.addEventListener('wheel', onWheel, { passive: false })
    return () => box.removeEventListener('wheel', onWheel)
  }, [])

  useLayoutEffect(() => {
    zoomNow.current = zoom
    const a = anchor.current
    anchor.current = null
    const box = scrollRef.current
    const layer = layerRef.current
    if (!a || !box || !layer) return
    box.scrollLeft = layer.offsetLeft + a.x * zoom - a.px
    box.scrollTop = layer.offsetTop + a.y * zoom - a.py
  }, [zoom])

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse' || event.button !== 0 || !scrollRef.current) return
    if (placing && props.boxing && layerRef.current) {
      const at = layerRef.current.getBoundingClientRect()
      boxStart.current = { x: event.clientX - at.left, y: event.clientY - at.top }
      setBand(null)
      return
    }
    drag.current = { x: event.clientX, y: event.clientY, left: scrollRef.current.scrollLeft, top: scrollRef.current.scrollTop, moved: false }
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = boxStart.current
    if (start && layerRef.current) {
      const at = layerRef.current.getBoundingClientRect()
      const x = event.clientX - at.left
      const y = event.clientY - at.top
      if (Math.hypot(x - start.x, y - start.y) < DRAG_THRESHOLD) return
      setBand({ left: Math.min(x, start.x), top: Math.min(y, start.y), width: Math.abs(x - start.x), height: Math.abs(y - start.y) })
      return
    }
    const d = drag.current
    if (!d || !scrollRef.current) return
    const dx = event.clientX - d.x
    const dy = event.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
    d.moved = true
    scrollRef.current.scrollLeft = d.left - dx
    scrollRef.current.scrollTop = d.top - dy
  }
  const onPointerUp = () => {
    const start = boxStart.current
    boxStart.current = null
    if (!start || !band || !viewport) return
    const [x1, y1] = viewport.convertToPdfPoint(band.left, band.top) as [number, number]
    const [x2, y2] = viewport.convertToPdfPoint(band.left + band.width, band.top + band.height) as [number, number]
    const r = (v: number) => Math.round(v * 10) / 10
    boxed.current = true
    setBand(null)
    props.onBox?.([r(Math.min(x1, x2)), r(Math.min(y1, y2)), r(Math.max(x1, x2)), r(Math.max(y1, y2))])
  }
  // A drag must not count as a click on a member (or as a click clearing the selection).
  const onClickCapture = (event: React.MouseEvent) => {
    if (boxed.current) {
      boxed.current = false
      event.stopPropagation()
      event.preventDefault()
      return
    }
    if (drag.current?.moved) {
      event.stopPropagation()
      event.preventDefault()
    }
    drag.current = null
  }

  return (
    <section className="stage" aria-label="Drawing">
      <div className="stage__toolbar" role="toolbar" aria-label="Drawing tools">
        {props.toolbar}
        <div className="stage__zoom">
          {planBox && (
            <Button onClick={fitPlan} disabled={!viewport} title="Zoom to the plan (its grids), leaving out the title block and notes">
              Fit plan
            </Button>
          )}
          <Button onClick={() => step(-1)} disabled={zoom <= MIN_ZOOM} aria-label="Zoom out">
            −
          </Button>
          <span className="viewer__zoom-value" aria-live="polite">
            {Math.round(zoom * 100)}%
          </span>
          <Button onClick={() => step(1)} disabled={zoom >= MAX_ZOOM} aria-label="Zoom in">
            +
          </Button>
        </div>
      </div>
      <div className="stage__status">{props.status}</div>
      <div
        ref={scrollRef}
        className="viewer__scroll stage__scroll"
        tabIndex={0}
        aria-label="Drawing area. Use arrow keys or drag to move around; mouse wheel to zoom, Shift and mouse wheel to scroll."
        title="Mouse wheel: zoom · Shift + wheel: scroll · drag: move around"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        // A drag is a pan: never the browser dragging the page's picture away (team, 10 Dec 2026).
        onDragStart={(event) => event.preventDefault()}
        onClickCapture={(event) => {
          onClickCapture(event)
          if (placing && !event.defaultPrevented) {
            event.stopPropagation()
            if (pickKey) pickAt(event)
            else placeAt(event)
          }
        }}
        onClick={() => props.onSelect(null)}
        data-placing={placing || undefined}
      >
        {!placing && showLabels && props.onMoveEnd && movableSelected && (
          <p className="stage__hint" role="status">
            Drag a purple end to move it: it snaps to grid crossings, members and grid lines. Hold Shift to keep its angle, Alt to place it freely.
          </p>
        )}
        {placing && (
          <p className="stage__placing" role="status">
            {pickKey
              ? firstEnd
                ? 'Click the second end (Shift: square to the page, Alt: no snapping)'
                : 'Click the first end of the member'
              : (props.placingHint ?? 'Click the drawing where the member is')}{' '}
            · Esc to cancel
          </p>
        )}
        {pdfState.isPending && !props.previewUrl && <LoadingState label={downloadLabel(download)} />}
        {pdfState.error && (
          <ErrorState title="The drawing could not be loaded" error={pdfState.error} onRetry={() => void pdfState.refetch()} />
        )}
        {pdfState.isPending && props.previewUrl && (
          <div className="page-layer" style={{ width: Math.floor(displayW * zoom), height: Math.floor(displayH * zoom) }}>
            <img className="page-preview" src={props.previewUrl} alt="" draggable={false} />
            <p className="page-preview__status" role="status">
              {downloadLabel(download)}
            </p>
          </div>
        )}
        {pdfState.data && (
          <div ref={layerRef} className="page-layer" style={{ width: Math.floor(displayW * zoom), height: Math.floor(displayH * zoom) }}>
            {props.previewUrl && (
              <img
                className="page-preview"
                src={props.previewUrl}
                alt=""
                draggable={false}
                style={{ width: Math.floor(displayW * zoom), height: Math.floor(displayH * zoom) }}
              />
            )}
            <PdfPageCanvas
              key={pageNumber}
              doc={pdfState.data}
              pageNumber={props.docPage ?? pageNumber}
              zoom={zoom}
              label={label}
              onViewport={onViewport}
            />
            {(gridsShown.length > 0 || dimensionLinesShown.length > 0) && viewport && Math.abs(viewport.scale - zoom) < 0.001 && (
              <GridOverlay
                viewport={viewport}
                grids={gridsShown}
                dimensionLines={dimensionLinesShown}
                printed={props.printedGrids}
                highlight={props.highlightGrid ?? null}
                onGridClick={placing ? undefined : props.onGridClick}
              />
            )}
            {showLabels && viewport && Math.abs(viewport.scale - zoom) < 0.001 && (
              <MemberOverlay
                viewport={viewport}
                members={members}
                selectedId={props.selectedId}
                hoveredId={props.hoveredId}
                chosenIds={props.chosenIds}
                onSelect={props.onSelect}
                onHover={props.onHover}
                colours={props.teklaColours}
                onMoveEnd={placing ? undefined : props.onMoveEnd}
                grids={props.grids ?? undefined}
                scaleRatio={props.scaleRatio}
              />
            )}
            {showLabels && props.columns && props.columns.length > 0 && viewport && Math.abs(viewport.scale - zoom) < 0.001 && (
              <ColumnOverlay viewport={viewport} columns={props.columns} onClick={placing ? undefined : props.onColumnClick} />
            )}
            {props.area && viewport && Math.abs(viewport.scale - zoom) < 0.001 && (
              <AreaOverlay viewport={viewport} area={props.area} />
            )}
            {props.marker && viewport && Math.abs(viewport.scale - zoom) < 0.001 && (
              <PointMarker viewport={viewport} {...props.marker} />
            )}
            {props.highlightLine && viewport && Math.abs(viewport.scale - zoom) < 0.001 && (
              <PenLineOverlay viewport={viewport} line={props.highlightLine} />
            )}
            {props.previewLine && viewport && Math.abs(viewport.scale - zoom) < 0.001 && (
              <PreviewLine viewport={viewport} line={props.previewLine} />
            )}
            {props.previewBox && viewport && Math.abs(viewport.scale - zoom) < 0.001 && (
              <PreviewBox viewport={viewport} box={props.previewBox} />
            )}
            {pickKey && viewport && Math.abs(viewport.scale - zoom) < 0.001 && (
              <LinePick
                layerRef={layerRef}
                viewport={viewport}
                first={firstEnd}
                grids={props.grids}
                members={members}
                scaleRatio={props.scaleRatio}
              />
            )}
            {band && <div className="stage__band" style={band} aria-hidden="true" />}
          </div>
        )}
      </div>
      {gridsShown.length > 0 && viewport && pdfState.data && Math.abs(viewport.scale - zoom) < 0.001 && (
        <DockedGridLabels
          scrollRef={scrollRef}
          layerRef={layerRef}
          viewport={viewport}
          grids={gridsShown}
          printed={props.printedGrids}
          highlight={props.highlightGrid ?? null}
          onGridClick={placing ? undefined : props.onGridClick}
        />
      )}
      {props.legend && <div className="stage__legend">{props.legend}</div>}
    </section>
  )
}

/** The page's area: everything outside it dimmed (not counted), the box outlined. */
function AreaOverlay({ viewport, area }: { viewport: PageViewport; area: [number, number, number, number] }) {
  const [x1, y1] = viewport.convertToViewportPoint(area[0], area[3]) as [number, number]
  const [x2, y2] = viewport.convertToViewportPoint(area[2], area[1]) as [number, number]
  const [left, right, top, bottom] = [Math.min(x1, x2), Math.max(x1, x2), Math.min(y1, y2), Math.max(y1, y2)]
  const { width, height } = viewport
  return (
    <svg className="area-overlay" width={width} height={height} aria-hidden="true">
      <path
        fillRule="evenodd"
        d={`M0 0H${width}V${height}H0Z M${left} ${top}H${right}V${bottom}H${left}Z`}
        className="area-overlay__outside"
      />
      <rect x={left} y={top} width={right - left} height={bottom - top} className="area-overlay__box">
        <title>The area counted on this page</title>
      </rect>
    </svg>
  )
}

function PointMarker({ viewport, point, label }: { viewport: PageViewport; point: [number, number]; label: string }) {
  const [x, y] = viewport.convertToViewportPoint(point[0], point[1]) as [number, number]
  return (
    <svg className="point-marker" width={viewport.width} height={viewport.height} aria-hidden="true">
      <circle cx={x} cy={y} r={12} />
      <line x1={x - 20} y1={y} x2={x + 20} y2={y} />
      <line x1={x} y1={y - 20} x2={x} y2={y + 20} />
      <text x={x + 16} y={y - 14}>{label}</text>
    </svg>
  )
}

const tenth = (v: number) => Math.round(v * 10) / 10

/** A member's line picked on the drawing and not saved yet. */
function PreviewLine({ viewport, line }: { viewport: PageViewport; line: [Point, Point] }) {
  const [x1, y1] = viewport.convertToViewportPoint(...line[0]) as [number, number]
  const [x2, y2] = viewport.convertToViewportPoint(...line[1]) as [number, number]
  return (
    <svg className="line-preview" width={viewport.width} height={viewport.height} aria-hidden="true">
      <line x1={x1} y1={y1} x2={x2} y2={y2} />
      <circle cx={x1} cy={y1} r={5} />
      <circle cx={x2} cy={y2} r={5} />
    </svg>
  )
}

/** A member's label box drawn on the drawing and not saved yet. */
function PreviewBox({ viewport, box }: { viewport: PageViewport; box: Box }) {
  return (
    <svg className="box-preview" width={viewport.width} height={viewport.height} aria-hidden="true">
      <rect {...toViewportRect(viewport, box)} rx={2} />
    </svg>
  )
}

/** While two ends are picked: where the next click would land, and the line from the first end to
 *  there. Its own component, so that moving the pointer re-renders only this. */
function LinePick({
  layerRef,
  viewport,
  first,
  grids,
  members,
  scaleRatio,
}: {
  layerRef: RefObject<HTMLDivElement | null>
  viewport: PageViewport
  first: Point | null
  grids?: GridLine[] | null
  members: ExtractedMember[]
  scaleRatio?: number | null
}) {
  const [hover, setHover] = useState<Snap | null>(null)
  useEffect(() => {
    const layer = layerRef.current
    if (!layer) return
    const move = (event: globalThis.PointerEvent) => {
      const box = layer.getBoundingClientRect()
      const at = viewport.convertToPdfPoint(event.clientX - box.left, event.clientY - box.top) as Point
      setHover(pickEnd(at, { first, grids: grids ?? [], members, scale: viewport.scale, shift: event.shiftKey, alt: event.altKey }))
    }
    layer.addEventListener('pointermove', move)
    return () => layer.removeEventListener('pointermove', move)
  }, [layerRef, viewport, first, grids, members])

  const start = first && (viewport.convertToViewportPoint(...first) as [number, number])
  const end = hover && (viewport.convertToViewportPoint(...hover.point) as [number, number])
  const text = hover && [hover.label, first && spanText(first, hover.point, scaleRatio)].filter(Boolean).join(' · ')
  return (
    <svg className="line-pick" width={viewport.width} height={viewport.height} aria-hidden="true">
      {start && end && <line x1={start[0]} y1={start[1]} x2={end[0]} y2={end[1]} />}
      {start && <circle cx={start[0]} cy={start[1]} r={5} />}
      {end && <circle cx={end[0]} cy={end[1]} r={5} />}
      {end && text && (
        <text x={end[0] + 10} y={end[1] - 10}>
          {text}
        </text>
      )}
    </svg>
  )
}

/** The line a pen was read from: a wide halo under a solid stroke. Decorative only, since the
 *  pen dialog names the pen in text. */
function PenLineOverlay({ viewport, line }: { viewport: PageViewport; line: [number, number, number, number] }) {
  const [x1, y1] = viewport.convertToViewportPoint(line[0], line[1]) as [number, number]
  const [x2, y2] = viewport.convertToViewportPoint(line[2], line[3]) as [number, number]
  const ends = { x1: tenth(x1), y1: tenth(y1), x2: tenth(x2), y2: tenth(y2) }
  return (
    <svg className="pen-line-overlay" width={viewport.width} height={viewport.height} aria-hidden="true">
      <line className="pen-line-overlay__halo" {...ends} />
      <line className="pen-line-overlay__core" {...ends} />
    </svg>
  )
}

/** A box around each column symbol found on the plan (outline + legend text, not colour alone). */
function ColumnOverlay({
  viewport,
  columns,
  onClick,
}: {
  viewport: PageViewport
  columns: ColumnSymbol[]
  onClick?: (column: ColumnSymbol) => void
}) {
  const half = 9 // PDF points: just larger than the symbol
  return (
    <svg
      className="column-overlay"
      data-clickable={onClick ? 'true' : undefined}
      width={viewport.width}
      height={viewport.height}
      aria-hidden={onClick ? undefined : true}
    >
      {columns.map((c, i) => {
        const [x1, y1] = viewport.convertToViewportPoint(c.x - half, c.y + half) as [number, number]
        const [x2, y2] = viewport.convertToViewportPoint(c.x + half, c.y - half) as [number, number]
        const title = <title>{describeColumn(c)}</title>
        const click = onClick
          ? {
              role: 'button',
              tabIndex: 0,
              'aria-label': `Column ${i + 1}: ${describeColumn(c)}`,
              onClick: (event: React.MouseEvent) => {
                event.stopPropagation()
                onClick(c)
              },
              onPointerDown: (event: React.PointerEvent) => event.stopPropagation(),
              onKeyDown: (event: React.KeyboardEvent) => {
                if (event.key === 'Enter' || event.key === ' ') onClick(c)
              },
            }
          : {}
        return c.shape === 'round_tube' ? (
          <circle key={`${c.x},${c.y}`} cx={(x1 + x2) / 2} cy={(y1 + y2) / 2} r={Math.abs(x2 - x1) / 2} data-shape={c.shape} {...click}>
            {title}
          </circle>
        ) : (
          <rect
            key={`${c.x},${c.y}`}
            x={Math.min(x1, x2)}
            y={Math.min(y1, y2)}
            width={Math.abs(x2 - x1)}
            height={Math.abs(y2 - y1)}
            data-shape={c.shape ?? 'wide_flange'}
            {...click}
          >
            {title}
          </rect>
        )
      })}
    </svg>
  )
}

/** Grid lines found on the plan, with their labels at each bubble. A line whose extent was
 *  inferred from a short stub is drawn fainter. Reference lines from printed dimensions are
 *  drawn apart, named on hover only (a plan can have twenty: STRU S201). A grid not yet
 *  confirmed (no printed spacing, not set by a person) is drawn boldly until it is (team, 10 Dec
 *  2026: too faint to check). A label opens the grid's form as its line does. */
function GridOverlay({
  viewport,
  grids,
  dimensionLines,
  printed,
  highlight,
  onGridClick,
}: {
  viewport: PageViewport
  grids: GridLine[]
  dimensionLines: DimensionLine[]
  printed?: ReadonlySet<string>
  highlight: string | null
  onGridClick?: (label: string, point: [number, number], line: GridLine) => void
}) {
  return (
    <svg
      className={`grid-overlay${onGridClick ? ' grid-overlay--editable' : ''}`}
      width={viewport.width}
      height={viewport.height}
      aria-hidden={onGridClick ? undefined : true}
    >
      {dimensionLines.map((d) => {
        const [x1, y1] = viewport.convertToViewportPoint(d.x1, d.y1) as [number, number]
        const [x2, y2] = viewport.convertToViewportPoint(d.x2, d.y2) as [number, number]
        return (
          <g key={d.label} data-reference="true">
            <line x1={x1} y1={y1} x2={x2} y2={y2}>
              <title>{`Reference line ${d.label}: ${d.text} from grid ${d.from_line} (a printed dimension's end, not a grid)`}</title>
            </line>
          </g>
        )
      })}
      {grids.map((g, i) => {
        const [x1, y1] = viewport.convertToViewportPoint(g.x1, g.y1) as [number, number]
        const [x2, y2] = viewport.convertToViewportPoint(g.x2, g.y2) as [number, number]
        const note = g.secondary ? ' (another line is the real grid; no grid points here)' : g.drawn ? '' : ' (only a stub is drawn; position inferred)'
        const carried = g.from_page != null ? `: ${g.distance_text} from ${g.reference} (typed on page ${g.from_page})` : ''
        const title = <title>{`Grid ${g.label}${carried}${note}`}</title>
        const edit = onGridClick
          ? () => onGridClick(g.label, [(g.x1 + g.x2) / 2, (g.y1 + g.y2) / 2], g)
          : undefined
        return (
          <g
            key={`${g.label}-${i}`}
            data-drawn={g.drawn}
            data-secondary={g.secondary ? 'true' : undefined}
            data-person={g.person ? 'true' : undefined}
            data-confirmed={isConfirmedGrid(g, printed) ? 'true' : 'false'}
            data-highlighted={g.label === highlight ? 'true' : undefined}
          >
            {g.label === highlight && !g.arc && <line className="grid-overlay__halo" x1={x1} y1={y1} x2={x2} y2={y2} />}
            {g.arc ? (
              <polyline points={arcPoints(viewport, g.arc)} fill="none">
                {title}
              </polyline>
            ) : (
              <line x1={x1} y1={y1} x2={x2} y2={y2}>
                {title}
              </line>
            )}
            {g.person && g.bubbles.length === 0 && (
              <text x={x1} y={y1 - 8}>
                {g.label}
              </text>
            )}
            {edit && !g.arc && (
              <line
                className="grid-overlay__hit"
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                role="button"
                tabIndex={0}
                aria-label={`Edit grid ${g.label}`}
                onClick={(event) => {
                  event.stopPropagation()
                  edit()
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    edit()
                  }
                }}
              />
            )}
            {g.bubbles.map(([bx = 0, by = 0, r = 9]) => {
              const [cx, cy] = viewport.convertToViewportPoint(bx, by) as [number, number]
              const radius = Math.max(r * viewport.scale, 6) + 3
              return (
                <g
                  key={`${bx},${by}`}
                  className={edit ? 'grid-overlay__bubble' : undefined}
                  data-grid-label={g.label}
                  onClick={
                    edit
                      ? (event) => {
                          event.stopPropagation()
                          edit()
                        }
                      : undefined
                  }
                >
                  <circle cx={cx} cy={cy} r={radius} />
                  <text x={cx} y={cy - radius - 4}>
                    {g.label}
                  </text>
                </g>
              )
            })}
          </g>
        )
      })}
    </svg>
  )
}

/** A curved grid line (OD-33) as screen points along its arc. */
function arcPoints(viewport: PageViewport, arc: { cx: number; cy: number; r: number; a0: number; a1: number }): string {
  return arcScreenPoints(viewport, arc)
    .map(([x, y]) => `${x},${y}`)
    .join(' ')
}
