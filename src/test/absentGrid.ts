import type { AbsentGrid, AbsentGridMember } from '../api/types'

export const absentMember = (id: string, extra: Partial<AbsentGridMember> = {}): AbsentGridMember => ({
  id,
  designation: 'W16X26',
  member_type: 'beam',
  at: ['end'],
  gap_mm: '31.8',
  gap_display: '0\'-1 1/4"',
  snapped: false,
  ...extra,
})

/** Grid C, 30 ft right of grid B, which sheet S-101 draws. */
export const absentGrid = (members: AbsentGridMember[], extra: Partial<AbsentGrid> = {}): AbsentGrid => ({
  label: 'C',
  direction: 'x',
  line: { x1: 640, y1: 300, x2: 640, y2: 1500 },
  reference: 'B',
  distance_mm: '9144.0',
  distance_display: '30\'-0"',
  sheets: [{ page_id: 's', page_number: 4, sheet_number: 'S-101' }],
  state: 'offered',
  members,
  ...extra,
})
