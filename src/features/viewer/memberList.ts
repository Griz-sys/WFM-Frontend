import type { ExtractedMember } from '../../api/types'
import { isColumnMember } from './memberAppearance'

export type MemberFilter = 'all' | 'beam' | 'column' | 'look' | 'rejected'

/** The warnings the engine puts on a member it rejects itself: a person did not delete those. */
const ENGINE_REJECTIONS = ['reference_view', 'outside_area']

/** The text a member is found by in the search box: section, mark and where it is. */
export const memberRef = (m: ExtractedMember): string => {
  const start = m.grid_refs?.start
  return start && (start.grid_x || start.grid_y) ? `${start.grid_x ?? '—'} / ${start.grid_y ?? '—'}` : ''
}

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
  const q = query.trim().toLowerCase()
  return kind && (!q || `${m.designation} ${m.mark} ${memberRef(m)}`.toLowerCase().includes(q))
}
