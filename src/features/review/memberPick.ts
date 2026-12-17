import type { MemberChanges } from '../../api/members'
import type { ExtractedMember } from '../../api/types'

/** What is being picked on the drawing for a member: its two ends (``line``) or the box round its
 *  printed label (``label``). ``target``: 'add' for the add form, else the member's id. */
export interface MemberPick {
  what: 'line' | 'label'
  target: string
}

export const ENDS_PICKED = 'Ends picked on the drawing'
export const LABEL_BOXED = 'Label boxed on the drawing'

/** The edit that gives a member the line picked for it. A length already entered is sent with the
 *  line, or the backend would replace it with the length measured from the line. */
export function pickedEnds(member: ExtractedMember, line: number[][]): MemberChanges {
  return { geometry: line, ...(member.length_mm != null ? { length: `${Number(member.length_mm)} mm` } : {}) }
}
