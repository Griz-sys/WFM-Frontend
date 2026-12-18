import type { ExtractedMember, GridLine } from '../../api/types'

export type Point = [number, number]

export interface Snap {
  point: Point
  /** What it snapped to ("B / 3", "On W24X55", "On grid 3"), or "Angle locked" when only held to
   *  the member's line; null: where it was let go. */
  label: string | null
}

/** How near (screen px) an end being placed must come to snap to something. */
export const SNAP_PX = 12

/** Lines closer than this to the angle of a locked member are not snapped to. Detected lines are
 *  slightly off, so a beam drawn along a grid would cross it at an arbitrary point. */
const MIN_CROSSING_SIN = Math.sin((3 * Math.PI) / 180)

/** Where a dragged member end lands (team, 10 Dec 2026), in PDF points: the nearest grid
 *  crossing, else a point on another member, else a point on a grid line, each within
 *  ``tolerance``; otherwise where it is. Grid lines count as running on past their drawn ends.
 *  Given ``along``, the end stays on that line and snaps only where the line crosses something. */
export function snapEnd(
  at: Point,
  { grids, members, tolerance, exclude, along }: { grids: GridLine[]; members: ExtractedMember[]; tolerance: number; exclude?: string; along?: [Point, Point] },
): Snap {
  return snapPoint(at, {
    lines: grids.filter((g) => !g.arc && !g.secondary).map((g) => ({ label: g.label, a: [g.x1, g.y1] as Point, b: [g.x2, g.y2] as Point })),
    members: members
      .filter((m) => m.id !== exclude && m.geometry.length >= 2)
      .map((m) => ({ label: m.designation, a: m.geometry[0] as Point, b: m.geometry[1] as Point })),
    tolerance,
    along,
  })
}

/** Where a click lands while the two ends of a new line are picked: snapped as a dragged end is.
 *  With Shift, the second end is held level with or above ``first`` (whichever is nearer), since a
 *  new line has no angle of its own to keep. Alt: no snapping. */
export function pickEnd(
  at: Point,
  { first, grids, members, scale, shift, alt }: { first?: Point | null; grids: GridLine[]; members: ExtractedMember[]; scale: number; shift: boolean; alt: boolean },
): Snap {
  let along: [Point, Point] | undefined
  if (first && shift) {
    const level = Math.abs(at[0] - first[0]) >= Math.abs(at[1] - first[1])
    along = [first, level ? [first[0] + 1, first[1]] : [first[0], first[1] + 1]]
  }
  return snapEnd(at, { grids, members, tolerance: alt ? 0 : SNAP_PX / scale, along })
}

export interface SnapLine {
  label: string
  a: Point
  b: Point
}

/** The snapping itself, in any one plane and unit: grid ``lines`` (run on past their ends) and
 *  ``members`` (their segments only). Shared by the drawing (PDF points) and the 3D model (mm). */
export function snapPoint(
  at: Point,
  { lines, members, tolerance, along }: { lines: SnapLine[]; members: SnapLine[]; tolerance: number; along?: [Point, Point] },
): Snap {
  if (along) return snapAlong(at, along, { lines, members, tolerance })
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

/** Holds the end to the line ``a``–``b``, at the nearest place it crosses a member, else a grid
 *  line, within ``tolerance``. */
function snapAlong(at: Point, [a, b]: [Point, Point], { lines, members, tolerance }: { lines: SnapLine[]; members: SnapLine[]; tolerance: number }): Snap {
  const held = project(at, a, b, false)
  let best: Snap | null = null
  let bestD = tolerance
  for (const m of members) {
    const p = crossing(a, b, m.a, m.b, MIN_CROSSING_SIN)
    if (!p || dist(project(p, m.a, m.b, true), p) > tolerance) continue
    const d = dist(p, held)
    if (d <= bestD) [best, bestD] = [{ point: p, label: `On ${m.label}` }, d]
  }
  if (best) return best

  for (const g of lines) {
    const p = crossing(a, b, g.a, g.b, MIN_CROSSING_SIN)
    const d = p && dist(p, held)
    if (p && d! <= bestD) [best, bestD] = [{ point: p, label: `On grid ${g.label}` }, d!]
  }
  return best ?? { point: held, label: 'Angle locked' }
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

/** Where the infinite lines a–b and c–d cross; null when the sine of the angle between them is
 *  ``minSin`` or less. */
function crossing(a: Point, b: Point, c: Point, d: Point, minSin = 1e-9): Point | null {
  const [rx, ry, sx, sy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]]
  const den = rx * sy - ry * sx
  if (Math.abs(den) <= minSin * Math.hypot(rx, ry) * Math.hypot(sx, sy)) return null
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den
  return [a[0] + t * rx, a[1] + t * ry]
}
