import type { ExtractedMember, GridRef } from '../../api/types'
import { isColumnMember } from './memberAppearance'

export type MemberFilter = 'all' | 'beam' | 'column' | 'look' | 'rejected'

/** The warnings the engine puts on a member it rejects itself: a person did not delete those. */
const ENGINE_REJECTIONS = ['reference_view', 'outside_area']

const onGrid = (ref: GridRef) => Boolean(ref.grid_x || ref.grid_y)
const gridName = (ref: GridRef, slash: string) => `${ref.grid_x ?? '—'}${slash}${ref.grid_y ?? '—'}`

/** The start and end of a beam, or the one point of a column. None without any grid. */
const gridPoints = (m: ExtractedMember): GridRef[] => {
  const { start, end } = m.grid_refs ?? {}
  if (!start || !(onGrid(start) || (end && onGrid(end)))) return []
  return end ? [start, end] : [start]
}

/** Where a member is by grid alone. */
export const memberRef = (m: ExtractedMember): string => {
  const points = gridPoints(m)
  return points.map((p) => gridName(p, points.length > 1 ? '/' : ' / ')).join(' → ')
}

/** A grid and the signed distance from it. */
const fromGrid = (grid: string | null, offset: string | null) => {
  if (!grid) return '—'
  if (!offset) return grid
  return `${grid} ${offset.startsWith('-') || offset === `0'-0"` ? '' : '+'}${offset}`
}

/** Each of the member's grid points with its offsets, labelled for the selected row's table. */
export const memberEnds = (m: ExtractedMember) =>
  gridPoints(m).map((p, i, points) => ({
    label: points.length === 1 ? 'At' : i === 0 ? 'Start' : 'End',
    x: fromGrid(p.grid_x, p.offset_x),
    y: fromGrid(p.grid_y, p.offset_y),
  }))

/** So that a search for A/1 also finds A / 1. */
const searchText = (text: string) => text.trim().toLowerCase().replace(/\s*\/\s*/g, '/')

/** A member a person deleted (Del, or removing its column): it can be brought back. */
export const isDeletedByPerson = (m: ExtractedMember): boolean => m.review_status === 'rejected' && !m.warnings.some((w) => ENGINE_REJECTIONS.includes(w))

/** Where the column symbol a member was made from stands (PDF points). Removing and bringing back
 *  a column find its member by this point, not by the member's own geometry. */
export function columnSymbolPoint(m: ExtractedMember): [number, number] | null {
  const { source, symbol } = m.original
  if (source !== 'column_symbol' || typeof symbol !== 'object' || symbol === null || !('x' in symbol) || !('y' in symbol)) return null
  const { x, y } = symbol
  return typeof x === 'number' && typeof y === 'number' ? [x, y] : null
}

/** Whether a member shows under a filter and a search. A deleted member shows only under Rejected. */
export function memberShown(m: ExtractedMember, filter: MemberFilter, query: string): boolean {
  const kind =
    filter === 'rejected'
      ? isDeletedByPerson(m)
      : m.review_status !== 'rejected' && (filter === 'all' || (filter === 'look' ? m.needs_look : filter === 'column' ? isColumnMember(m) : !isColumnMember(m)))
  const q = searchText(query)
  return kind && (!q || searchText(`${m.designation} ${m.mark} ${memberRef(m)}`).includes(q))
}
