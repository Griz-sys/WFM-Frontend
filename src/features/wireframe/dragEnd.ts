import type { WireframeElement, WireframeGrid } from '../../api/types'
import { type Point, type Snap, snapPoint } from '../viewer/snapEnd'
import { elementPoints } from './elementPoints'
import { gridSegments } from './gridGeometry'

/** Beams at another level than the dragged end are not snapped onto (mm). */
const SAME_LEVEL_MM = 50

/** Whether an element's ends can be dragged in the 3D view (team, 10 Dec 2026): straight beams
 *  only. A column's ends are its levels; a curved member follows its path. */
export function canDragEnds(e: WireframeElement): boolean {
  return e.element_type === 'beam' && elementPoints(e)?.length === 2
}

/** Where a dragged end lands in plan (mm), at the level ``z`` it is dragged on: the nearest grid
 *  crossing, else a point on another beam at that level, else a point on a grid line. Given
 *  ``along`` (two points in plan), the end stays on that line. */
export function snapModelEnd(
  at: Point,
  { grids, elements, z, tolerance, exclude, along }: { grids: WireframeGrid[]; elements: WireframeElement[]; z: number; tolerance: number; exclude?: string; along?: [Point, Point] },
): Snap {
  const box = { minX: at[0] - 1, minY: at[1] - 1, maxX: at[0] + 1, maxY: at[1] + 1 }
  const members = elements.flatMap((e) => {
    if (e.id === exclude || !canDragEnds(e)) return []
    const [a, b] = elementPoints(e)!
    if (Math.abs(a![2] - z) > SAME_LEVEL_MM || Math.abs(b![2] - z) > SAME_LEVEL_MM) return []
    return [{ label: e.designation || 'beam', a: [a![0], a![1]] as Point, b: [b![0], b![1]] as Point }]
  })
  return snapPoint(at, {
    lines: gridSegments(grids, box, 0).map((s) => ({ label: s.label, a: s.from, b: s.to })),
    members,
    tolerance,
    along,
  })
}

/** The element's ends with one of them moved to ``point`` in plan; it keeps its level. */
export function endsAfterMove(e: WireframeElement, which: 'start' | 'end', point: Point) {
  const [a, b] = elementPoints(e)!
  const moved = (p: [number, number, number]): [number, number, number] => [point[0], point[1], p[2]]
  return which === 'start' ? { start: moved(a!), end: b! } : { start: a!, end: moved(b!) }
}
