import type { GridLine } from '../../api/types'
import type { Rect } from './geometry'
import type { PageViewport } from './pdf'

export type Point = [number, number]
export type Side = 'top' | 'bottom' | 'left' | 'right'

/** A grid line in pixels of the page layer, with the places its label is drawn. */
export interface ScreenGrid {
  grid: GridLine
  /** The line, or the points along its arc. */
  points: Point[]
  /** Each bubble's centre, or the line's first end when it has no bubble. */
  anchors: Point[]
}

interface FoundLabel {
  grid: GridLine
  side: Side
  /** Distance along the side from the visible part's top-left corner, in pixels. */
  at: number
}

export interface DockedLabel extends FoundLabel {
  /** 0 at the edge; a label that would overlap its neighbour there sits in the next row in. */
  row: number
  /** Distance in pixels from the edge to the near side of the label. */
  inset: number
}

export interface DockedLabels {
  fontSize: number
  labels: DockedLabel[]
}

export const MIN_FONT = 9
export const MAX_FONT = 16
/** Rows of labels in from an edge; a label that fits in none of them is left out. */
export const MAX_ROWS = 4
/** Pixels between the edge and the first row, and between rows. */
export const EDGE_GAP = 4
const ROW_GAP = 2

// Average glyph width, the badge's padding (both sides) and its height, all in multiples of the font size.
const CHAR_EM = 0.62
const PAD_EM = 0.8
const HEIGHT_EM = 1.6
// Two labels for the same grid this close along a side are the same line drawn twice.
const SAME_SPOT = 4
const SIDES: Side[] = ['top', 'bottom', 'left', 'right']

const isAcross = (side: Side) => side === 'top' || side === 'bottom'
const widthEm = (label: string) => label.length * CHAR_EM + PAD_EM
/** Room two neighbouring labels on a side need between their centres, in font sizes: their
 *  widths along the top and bottom, their height down the left and right. */
const roomEm = (side: Side, a: FoundLabel, b: FoundLabel) =>
  isAcross(side) ? (widthEm(a.grid.label) + widthEm(b.grid.label)) / 2 : HEIGHT_EM

/** A curved grid line (OD-33) as points along its arc, in pixels of the page layer. */
export function arcScreenPoints(viewport: PageViewport, arc: NonNullable<GridLine['arc']>): Point[] {
  const steps = Math.max(8, Math.ceil(((arc.a1 - arc.a0) * 180) / Math.PI / 3))
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = arc.a0 + ((arc.a1 - arc.a0) * i) / steps
    return viewport.convertToViewportPoint(arc.cx + arc.r * Math.cos(a), arc.cy + arc.r * Math.sin(a)) as Point
  })
}

export function screenGrid(viewport: PageViewport, grid: GridLine): ScreenGrid {
  const at = (x: number, y: number) => viewport.convertToViewportPoint(x, y) as Point
  const first = at(grid.x1, grid.y1)
  const points = grid.arc ? arcScreenPoints(viewport, grid.arc) : [first, at(grid.x2, grid.y2)]
  const bubbles = grid.bubbles.map(([x = 0, y = 0]) => at(x, y))
  return { grid, points, anchors: bubbles.length > 0 ? bubbles : [first] }
}

const inside = ([x, y]: Point, v: Rect) => x >= v.x && x <= v.x + v.width && y >= v.y && y <= v.y + v.height

/** The part of a segment inside the rectangle (Liang–Barsky), or null when none of it is. */
function clipSegment([ax, ay]: Point, [bx, by]: Point, v: Rect): [Point, Point] | null {
  const dx = bx - ax
  const dy = by - ay
  let t0 = 0
  let t1 = 1
  const edges: [number, number][] = [
    [-dx, ax - v.x],
    [dx, v.x + v.width - ax],
    [-dy, ay - v.y],
    [dy, v.y + v.height - ay],
  ]
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null
      continue
    }
    const r = q / p
    if (p < 0) {
      if (r > t1) return null
      t0 = Math.max(t0, r)
    } else {
      if (r < t0) return null
      t1 = Math.min(t1, r)
    }
  }
  return [
    [ax + t0 * dx, ay + t0 * dy],
    [ax + t1 * dx, ay + t1 * dy],
  ]
}

/** Where a grid's label docks: the visible end of its line nearest a bubble, on the nearest edge. */
function dockOne({ points, anchors }: ScreenGrid, v: Rect): { side: Side; at: number } | null {
  const ends: Point[] = []
  for (let i = 0; i + 1 < points.length; i++) {
    const clipped = clipSegment(points[i]!, points[i + 1]!, v)
    if (clipped) ends.push(...clipped)
  }
  let nearest: Point | null = null
  let best = Infinity
  for (const end of ends) {
    for (const anchor of anchors) {
      const d = Math.hypot(end[0] - anchor[0], end[1] - anchor[1])
      if (d < best) [best, nearest] = [d, end]
    }
  }
  if (!nearest) return null
  const [x, y] = nearest
  const away: Record<Side, number> = { top: y - v.y, bottom: v.y + v.height - y, left: x - v.x, right: v.x + v.width - x }
  const side = SIDES.reduce((a, b) => (away[b] < away[a] ? b : a))
  return { side, at: isAcross(side) ? x - v.x : y - v.y }
}

/** The largest size, at most ``MAX_FONT``, at which every neighbouring pair on a side has room. */
function fitFont(labels: FoundLabel[]): number {
  let font = MAX_FONT
  for (const side of SIDES) {
    const along = labels.filter((l) => l.side === side).sort((a, b) => a.at - b.at)
    for (let i = 1; i < along.length; i++) {
      const [prev, cur] = [along[i - 1]!, along[i]!]
      font = Math.min(font, (cur.at - prev.at) / roomEm(side, prev, cur))
    }
  }
  return Math.max(MIN_FONT, font)
}

/**
 * Labels for the grid lines on screen whose bubbles are not: each sits on the edge of the visible
 * part (``view``, pixels of the page layer) where its line leaves towards its bubble. They share
 * one font size, as large as the room between neighbours allows (never over ``MAX_FONT``). A
 * label that would still overlap a neighbour at ``MIN_FONT`` stays centred on its own line but
 * moves one row further in, so every line can be told apart; only past ``MAX_ROWS`` is one left out.
 */
export function dockGridLabels(grids: ScreenGrid[], view: Rect): DockedLabels {
  const found: FoundLabel[] = []
  for (const g of grids) {
    if (g.grid.secondary || g.anchors.length === 0 || g.anchors.some((a) => inside(a, view))) continue
    const docked = dockOne(g, view)
    if (!docked) continue
    const twice = found.some((f) => f.grid.label === g.grid.label && f.side === docked.side && Math.abs(f.at - docked.at) < SAME_SPOT)
    if (!twice) found.push({ grid: g.grid, ...docked })
  }

  const fontSize = fitFont(found)
  const labels: DockedLabel[] = []
  for (const side of SIDES) {
    const onSide = found.filter((l) => l.side === side).sort((a, b) => a.at - b.at)
    // A row down the left or right edge is as deep as the widest label there; along the top and
    // bottom it is one label tall.
    const widest = Math.max(0, ...onSide.map((l) => widthEm(l.grid.label)))
    const depth = (isAcross(side) ? HEIGHT_EM : widest) * fontSize + ROW_GAP
    const lastInRow: (FoundLabel | undefined)[] = []
    for (const label of onSide) {
      let row = 0
      while (row < MAX_ROWS) {
        const last = lastInRow[row]
        if (!last || label.at - last.at >= roomEm(side, last, label) * fontSize - 0.001) break
        row++
      }
      if (row === MAX_ROWS) continue
      lastInRow[row] = label
      labels.push({ ...label, row, inset: EDGE_GAP + row * depth })
    }
  }
  return { fontSize, labels }
}
