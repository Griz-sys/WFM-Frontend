import type { ExtractedMember } from '../../api/types'
import { isColumnMember } from './memberAppearance'

export type MemberFilter = 'all' | 'beam' | 'column' | 'look'

/** The text a member is found by in the search box: section, mark and where it is. */
export const memberRef = (m: ExtractedMember): string => {
  const start = m.grid_refs?.start
  return start && (start.grid_x || start.grid_y) ? `${start.grid_x ?? '—'} / ${start.grid_y ?? '—'}` : ''
}

/** Whether a member shows under a filter and a search. */
export function memberShown(m: ExtractedMember, filter: MemberFilter, query: string): boolean {
  const kind = filter === 'all' || (filter === 'look' ? m.needs_look : filter === 'column' ? isColumnMember(m) : !isColumnMember(m))
  const q = query.trim().toLowerCase()
  return kind && (!q || `${m.designation} ${m.mark} ${memberRef(m)}`.toLowerCase().includes(q))
}
