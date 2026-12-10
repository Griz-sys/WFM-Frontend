import type { ExtractedMember, GridLine } from '../../api/types'

export type Point = [number, number]

export interface Snap {
  point: Point
  /** What it snapped to ("B / 3", "On W24X55", "On grid 3"); null: where it was let go. */
  label: string | null
}

/** Where a dragged member end lands (team, 10 Dec 2026), in PDF points: the nearest grid
 *  crossing, else a point on another member, else a point on a grid line, each within
 *  ``tolerance``; otherwise where it is. Grid lines count as running on past their drawn ends. */
export function snapEnd(
  at: Point,
  { grids, members, tolerance, exclude }: { grids: GridLine[]; members: ExtractedMember[]; tolerance: number; exclude?: string },
): Snap {
  return snapPoint(at, {
    lines: grids.filter((g) => !g.arc && !g.secondary).map((g) => ({ label: g.label, a: [g.x1, g.y1] as Point, b: [g.x2, g.y2] as Point })),
    members: members
      .filter((m) => m.id !== exclude && m.geometry.length >= 2)
      .map((m) => ({ label: m.designation, a: m.geometry[0] as Point, b: m.geometry[1] as Point })),
    tolerance,
  })
}

export interface SnapLine {
  label: string
  a: Point
  b: Point
}

/** The snapping itself, in any one plane and unit: grid ``lines`` (run on past their ends) and
 *  ``members`` (their segments only). Shared by the drawing (PDF points) and the 3D model (mm). */
export function snapPoint(at: Point, { lines, members, tolerance }: { lines: SnapLine[]; members: SnapLine[]; tolerance: number }): Snap {
  let best: Snap | null = null
  let bestD = tolerance
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) {
      const p = crossing(lines[i]!.a, lines[i]!.b, lines[j]!.a, lines[j]!.b)
      const d = p && dist(p, at)
      if (p && d! <= bestD) [best, bestD] = [{ point: p, label: `${lines[i]!.label} / ${lines[j]!.label}` }, d!]
    }
  }
  if (best) return best

  for (const m of members) {
    const p = project(at, m.a, m.b, true)
    const d = dist(p, at)
    if (d <= bestD) [best, bestD] = [{ point: p, label: `On ${m.label}` }, d]
  }
  if (best) return best

  for (const g of lines) {
    const p = project(at, g.a, g.b, false)
    const d = dist(p, at)
    if (d <= bestD) [best, bestD] = [{ point: p, label: `On grid ${g.label}` }, d]
  }
  return best ?? { point: at, label: null }
}

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** The nearest point to ``p`` on line a–b (on the segment only, when ``clamp``). */
function project(p: Point, a: Point, b: Point, clamp: boolean): Point {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
  const len2 = dx * dx + dy * dy
  if (len2 === 0) return a
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2
  if (clamp) t = Math.max(0, Math.min(1, t))
  return [a[0] + t * dx, a[1] + t * dy]
}

/** Where the infinite lines a–b and c–d cross; null when (nearly) parallel. */
function crossing(a: Point, b: Point, c: Point, d: Point): Point | null {
  const [rx, ry, sx, sy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]]
  const den = rx * sy - ry * sx
  if (Math.abs(den) < 1e-9 * Math.hypot(rx, ry) * Math.hypot(sx, sy)) return null
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den
  return [a[0] + t * rx, a[1] + t * ry]
}
