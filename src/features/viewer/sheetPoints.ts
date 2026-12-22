import type { ExtractedMember } from '../../api/types'

type Point = [number, number]

/** The middle of a member on the sheet (its label, or its line), PDF points. */
export function middleOf(m: ExtractedMember): Point | null {
  if (m.label_bbox) return [(m.label_bbox[0]! + m.label_bbox[2]!) / 2, (m.label_bbox[1]! + m.label_bbox[3]!) / 2]
  if (m.geometry.length >= 2) return [(m.geometry[0]![0]! + m.geometry[1]![0]!) / 2, (m.geometry[0]![1]! + m.geometry[1]![1]!) / 2]
  if (m.geometry.length === 1) return [m.geometry[0]![0]!, m.geometry[0]![1]!]
  return null
}

/** The grid intersection nearest to the click, when one is close (the reference point snaps to it). */
export function nearestGridPointOf(points: { x: number; y: number; label: string }[] | null | undefined, point: Point, within = 24) {
  let best: { x: number; y: number; label: string } | null = null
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
