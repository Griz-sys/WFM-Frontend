import type { GridLine, GridPoint } from '../../api/types'

/** How close (PDF points) a click must be to a grid intersection to snap onto it. */
export const SNAP_PT = 24

/** The grid intersection nearest to ``point``, if one is within ``within`` PDF points. */
export function nearestGridPoint(points: GridPoint[] | null | undefined, point: [number, number], within = SNAP_PT): GridPoint | null {
  let best: GridPoint | null = null
  let bestDistance = within
  for (const p of points ?? []) {
    const distance = Math.hypot(p.x - point[0], p.y - point[1])
    if (distance <= bestDistance) {
      best = p
      bestDistance = distance
    }
  }
  return best
}

/** What an absent grid (``GridLine.absent``) says of itself wherever it is shown. */
export const ABSENT_GRID_NOTE = 'Not drawn on this plan: placed from other plans'

/** A grid whose place is settled: set by a person, carried from another page, or spaced by a
 *  printed dimension (``printed``, by label). The rest are drawn boldly until they are. An absent
 *  grid is settled too: a person chose to add it, and the project's other plans give its place. */
export function isConfirmedGrid(grid: GridLine, printed?: ReadonlySet<string>): boolean {
  return Boolean(grid.person || grid.absent || grid.from_page != null || printed?.has(grid.label))
}

/** The end of ``line`` farther from every bubble of ``grids``: a label there does not cover that of
 *  a grid close by. */
export function clearEnd(line: GridLine, grids: GridLine[]): [number, number] {
  const bubbles = grids.flatMap((g) => g.bubbles)
  const room = (x: number, y: number) => Math.min(...bubbles.map(([bx = 0, by = 0]) => Math.hypot(bx - x, by - y)))
  return room(line.x2, line.y2) > room(line.x1, line.y1) ? [line.x2, line.y2] : [line.x1, line.y1]
}

const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
})

/** Grid intersections in a natural order (A/1, A/2, A/10, B/1 …), one per label. */
export function sortedGridPoints(points: GridPoint[] | null | undefined): GridPoint[] {
  const seen = new Set<string>()
  return [...(points ?? [])].sort((a, b) => collator.compare(a.label, b.label)).filter((p) => (seen.has(p.label) ? false : (seen.add(p.label), true)))
}

/** Margin round the plan box, PDF points. */
const PLAN_MARGIN = 20

/** The plan's extent on the sheet ([left, bottom, right, top], PDF points): its grid lines and
 *  bubbles, with a margin — what "Fit plan" zooms to, leaving out the title block and notes.
 *  Lines that only repeat a grid elsewhere (key plan, detail) are left out. */
export function gridsBox(grids: GridLine[] | null | undefined): [number, number, number, number] | null {
  const xs: number[] = []
  const ys: number[] = []
  for (const g of grids ?? []) {
    if (g.secondary) continue
    xs.push(g.x1, g.x2)
    ys.push(g.y1, g.y2)
    for (const [x, y, r] of g.bubbles) {
      xs.push(x! - r!, x! + r!)
      ys.push(y! - r!, y! + r!)
    }
  }
  if (!xs.length) return null
  return [Math.min(...xs) - PLAN_MARGIN, Math.min(...ys) - PLAN_MARGIN, Math.max(...xs) + PLAN_MARGIN, Math.max(...ys) + PLAN_MARGIN]
}
