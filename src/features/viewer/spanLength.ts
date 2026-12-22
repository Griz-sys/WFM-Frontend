import type { GridLine } from '../../api/types'
import type { ExportedAxis } from './exportedGrids'
import { seen } from './gridForm'
import { MM_PER_POINT, placed, type Placed } from './gridRefs'
import type { Point } from './snapEnd'

// The backend's tolerances (``gridmap``): an end this close to a grid line is on it, and this close
// to an even division of a bay is on that.
const ON_GRID_PT = 2
const ON_DIVISION_PT = 1
const DIVISIONS = [2, 3, 4, 5, 6]
const SAME_LINE_PT = 0.5
/** Ends this much apart along a direction (mm) do not differ along it. */
const SAME_AT_MM = 1

/** A grid line on one axis: where it is on the sheet as it is seen (pt), and where the export puts it (mm). */
type Entry = readonly [at: number, mm: number]

export interface SpanContext {
  /** The page's grid lines. */
  grids: GridLine[]
  /** The page's export: the printed positions of the lines. */
  axes: ExportedAxis[]
  rotation: number
  scaleRatio: number | null | undefined
}

/** The page's grids that the export positions, as one axis of ``Entry``, lowest on the sheet first. */
function axisOf(lines: Placed[], positions: Map<string, number>): Entry[] {
  const entries: Entry[] = []
  for (const { label, at } of lines) {
    const mm = positions.get(label)
    if (mm !== undefined && !entries.some(([other]) => Math.abs(other - at) <= SAME_LINE_PT)) entries.push([at, mm])
  }
  return entries.sort((a, b) => a[0] - b[0])
}

/** A sheet coordinate along one axis as the backend's ``gridmap.place_exact`` puts it: on a grid line
 *  or an even division of its bay exactly where the export has it, else at the sheet's scale from the
 *  nearest line. ``exact`` says which. */
function place(axis: Entry[], pt: number, mmPerPt: number): { mm: number; exact: boolean } {
  const first = axis[0]
  const last = axis[axis.length - 1]
  if (!first || !last) return { mm: pt * mmPerPt, exact: false }
  const nearest = axis.reduce((best, e) => (Math.abs(e[0] - pt) < Math.abs(best[0] - pt) ? e : best))
  if (Math.abs(nearest[0] - pt) <= ON_GRID_PT) return { mm: nearest[1], exact: true }

  const bay = axis.findIndex((e, i) => i < axis.length - 1 && e[0] <= pt && pt <= axis[i + 1]![0])
  if (bay !== -1) {
    const [p0, m0] = axis[bay]!
    const [p1, m1] = axis[bay + 1]!
    const share = (pt - p0) / (p1 - p0)
    for (const n of DIVISIONS) {
      const k = Math.round(share * n)
      if (k > 0 && k < n && Math.abs(share - k / n) * (p1 - p0) <= ON_DIVISION_PT) return { mm: m0 + ((m1 - m0) * k) / n, exact: true }
    }
    return { mm: m0 + share * (m1 - m0), exact: false }
  }
  // Past the outer lines the sheet's scale carries on, in the way the positions run.
  const run = Math.sign(last[1] - first[1]) || 1
  return pt < first[0] ? { mm: first[1] + (pt - first[0]) * mmPerPt * run, exact: false } : { mm: last[1] + (pt - last[0]) * mmPerPt * run, exact: false }
}

/** The length (mm) of a member whose ends are at ``a`` and ``b`` (PDF points), as the backend sets it
 *  when an end is moved: between the ends placed on the printed grid (the export) when both are on it
 *  (a grid line, or an even division of a bay) along the member, otherwise what the drawing measures
 *  at the page's scale. Null without the scale.
 *
 *  Unlike the backend, grid lines of another view stacked on the sheet are not told apart: on such a
 *  sheet an end in one view can be placed by the lines of another. */
export function spanLength(a: Point, b: Point, { grids, axes, rotation, scaleRatio }: SpanContext): number | null {
  if (!scaleRatio) return null
  const mmPerPt = MM_PER_POINT * scaleRatio
  const [ax, ay] = seen(a, rotation)
  const [bx, by] = seen(b, rotation)
  const drawn = Math.hypot(ax - bx, ay - by) * mmPerPt

  // The export names a line by its label, in the project's directions: the page's lines are found
  // by label, in the sheet's.
  const positions = new Map(axes.filter((axis) => axis.direction !== 'A').flatMap((axis) => axis.lines.map((l) => [l.label, l.positionMm] as const)))
  if (positions.size === 0) return drawn
  const { vertical, horizontal } = placed(grids, rotation)
  const across = axisOf(vertical, positions)
  const up = axisOf(horizontal, positions)

  const [x1, x2] = [place(across, ax, mmPerPt), place(across, bx, mmPerPt)]
  const [y1, y2] = [place(up, ay, mmPerPt), place(up, by, mmPerPt)]
  const exact = (Math.abs(x2.mm - x1.mm) < SAME_AT_MM || (x1.exact && x2.exact)) && (Math.abs(y2.mm - y1.mm) < SAME_AT_MM || (y1.exact && y2.exact))
  return exact ? Math.hypot(x2.mm - x1.mm, y2.mm - y1.mm) : drawn
}
