import type { GridLine } from '../../api/types'
import { signedFeetInchesSixteenths } from '../abm/format'
import { kindOf, measuredMm, seen, seenOrientation } from './gridForm'

export const MM_PER_POINT = 25.4 / 72

export interface GridRefsAt {
  grid_x: string | null
  offset_x: string | null
  grid_y: string | null
  offset_y: string | null
}

export interface Placed {
  label: string
  /** Where the line is, across the sheet as it is seen: x for a vertical grid, y for a horizontal one. */
  at: number
}

/** The straight grids a point can be placed by, as the sheet is seen (a turned page swaps them). */
export function placed(grids: GridLine[], rotation: number): { vertical: Placed[]; horizontal: Placed[] } {
  const out = { vertical: [] as Placed[], horizontal: [] as Placed[] }
  for (const g of grids) {
    if (g.arc || g.secondary) continue
    const orientation = seenOrientation(kindOf(g), rotation)
    if (orientation === 'diagonal') continue
    const [x, y] = seen([(g.x1 + g.x2) / 2, (g.y1 + g.y2) / 2], rotation)
    out[orientation].push({ label: g.label, at: orientation === 'vertical' ? x : y })
  }
  return out
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** The labels of the vertical and the horizontal grids, in their natural order: what a start or
 *  end can be placed by. */
export function gridLabels(grids: GridLine[], rotation: number): { vertical: string[]; horizontal: string[] } {
  const { vertical, horizontal } = placed(grids, rotation)
  const labels = (list: Placed[]) => [...new Set(list.map((p) => p.label))].sort(collator.compare)
  return { vertical: labels(vertical), horizontal: labels(horizontal) }
}

function nearest(list: Placed[], at: number): Placed | null {
  return list.reduce<Placed | null>((best, p) => (best === null || Math.abs(p.at - at) < Math.abs(best.at - at) ? p : best), null)
}

/** The nearest vertical and horizontal grid to a point (PDF points) and the signed distance from
 *  each, in feet-inches (plus is right and up as the sheet is shown), as the backend works them out
 *  for a member. Used to show where a click lands before it is saved: the saved member's own
 *  ``grid_refs`` are the figures that count. No offsets without the page's scale. */
export function refsAt(point: [number, number], grids: GridLine[], rotation: number, scaleRatio: number | null | undefined): GridRefsAt {
  const { vertical, horizontal } = placed(grids, rotation)
  const [x, y] = seen(point, rotation)
  const gx = nearest(vertical, x)
  const gy = nearest(horizontal, y)
  const offset = (delta: number) => (scaleRatio ? signedFeetInchesSixteenths(String(delta * MM_PER_POINT * scaleRatio)) : null)
  return {
    grid_x: gx?.label ?? null,
    offset_x: gx ? offset(x - gx.at) : null,
    grid_y: gy?.label ?? null,
    offset_y: gy ? offset(y - gy.at) : null,
  }
}

/** For the Add grid tool: the grid of that direction nearest the pointer and how far the pointer is
 *  from it, rounded as the grid form fills it in. */
export function distanceFromNearest(
  point: [number, number],
  direction: 'vertical' | 'horizontal',
  grids: GridLine[],
  rotation: number,
  scaleRatio: number | null | undefined,
): { label: string; text: string | null } | null {
  // a new grid cannot be measured from one the page doesn't draw
  const list = placed(grids.filter((g) => !g.absent), rotation)[direction]
  const [x, y] = seen(point, rotation)
  const at = direction === 'vertical' ? x : y
  const n = nearest(list, at)
  if (!n) return null
  return { label: n.label, text: scaleRatio ? signedFeetInchesSixteenths(String(measuredMm(Math.abs(at - n.at), scaleRatio))) : null }
}
