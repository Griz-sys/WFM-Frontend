import type { ProjectGrid } from '../../api/types'
import { signedFeetInchesSixteenths } from '../abm/format'
import { parseFeetInches } from './gridPosition'

export type Side = '+' | '-'

/** Angled grids this close (degrees) are taken as one group, parallel to each other. */
const SAME_ANGLE = 0.5

/** The grids a grid can be measured from: those of its own direction, in position order, never
 *  itself. An angled grid is measured from those at its angle (all of them until it has one). */
export function referenceCandidates(
  rows: ProjectGrid[],
  grid: { id: string | null; direction: ProjectGrid['direction']; angle: number | null },
): ProjectGrid[] {
  return rows
    .filter((g) => {
      if (g.id === grid.id || g.direction !== grid.direction) return false
      if (grid.direction !== 'angled' || grid.angle === null || g.angle_deg === null) return true
      return Math.abs(g.angle_deg - grid.angle) <= SAME_ANGLE
    })
    .sort((a, b) => Number(a.position_mm) - Number(b.position_mm))
}

/** Where a grid lies when it is ``distance`` (feet-inches) from ``ref`` on one side; null when the
 *  distance is blank or is not a length. Written as the backend writes a position, so a position
 *  that did not change reads the same as the table's. */
export function positionFromReference(ref: ProjectGrid, distance: string, side: Side): { mm: number; text: string } | null {
  if (distance.trim() === '') return null
  const length = parseFeetInches(distance)
  if (length === null) return null
  const mm = Number(ref.position_mm) + (side === '+' ? 1 : -1) * Math.abs(length)
  return { mm, text: signedFeetInchesSixteenths(String(mm)) ?? '' }
}

/** A position as the backend takes it with no rounding: millimetres to 0.1, which is how it stores
 *  one. Feet-inches text is rounded to 1/16", which would move a grid measured from one that is not on
 *  a 1/16" step, so the spacing between the two would not be the distance given. */
export function positionInput(mm: number): string {
  const rounded = Math.round(mm * 10) / 10
  return rounded === 0 ? '0' : `${rounded.toFixed(1)} mm`
}

/** The signed distance a grid is sent with when it is measured from a reference (``reference`` and
 *  ``distance``): millimetres to 0.1, negative on the - side; null when the distance is blank or not a
 *  length. Not a position worked out here, so the backend places the grid from its reference's position
 *  as it holds it, and the grids measured from this one keep this distance. */
export function distanceInput(distance: string, side: Side): string | null {
  if (distance.trim() === '') return null
  const length = parseFeetInches(distance)
  if (length === null) return null
  return positionInput((side === '+' ? 1 : -1) * Math.abs(length))
}

/** What a row measured from another grid says: that grid, and the distance and side of it, as the
 *  dialog fills them in; null for a row placed from the origin (or whose reference is not in ``rows``). */
export function storedMeasure(grid: ProjectGrid, rows: ProjectGrid[]): { reference: ProjectGrid; distance: string; side: Side } | null {
  if (!grid.reference || grid.distance_mm === null) return null
  const reference = rows.find((g) => g.id === grid.reference)
  if (!reference) return null
  const mm = Number(grid.distance_mm)
  return { reference, distance: signedFeetInchesSixteenths(String(Math.abs(mm))) ?? '', side: mm < 0 ? '-' : '+' }
}

/** The distance from ``ref`` and the side of it that a position at ``positionMm`` lies on. */
export function measureFromReference(ref: ProjectGrid, positionMm: number): { distance: string; side: Side } {
  const offset = positionMm - Number(ref.position_mm)
  return { distance: signedFeetInchesSixteenths(String(Math.abs(offset))) ?? '', side: offset < 0 ? '-' : '+' }
}

/** The candidate closest to a position. */
export function nearestReference(candidates: ProjectGrid[], positionMm: number): ProjectGrid | undefined {
  let nearest: ProjectGrid | undefined
  let best = Infinity
  for (const g of candidates) {
    const away = Math.abs(Number(g.position_mm) - positionMm)
    if (away < best) {
      best = away
      nearest = g
    }
  }
  return nearest
}
