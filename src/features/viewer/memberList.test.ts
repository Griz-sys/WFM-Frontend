import { describe, expect, it } from 'vitest'

import type { ExtractedMember } from '../../api/types'
import { columnSymbolPoint, isDeletedByPerson, memberEnds, memberRef, memberShown, type MemberFilter } from './memberList'

const member = (over: Partial<ExtractedMember> = {}) =>
  ({
    id: 'a',
    designation: 'W12X26',
    mark: '',
    member_type: 'beam',
    geometry: [[100, 100], [300, 100]],
    review_status: 'unreviewed',
    needs_look: false,
    warnings: [],
    original: {},
    ...over,
  }) as unknown as ExtractedMember

const FILTERS: MemberFilter[] = ['all', 'beam', 'column', 'look']

describe('memberShown', () => {
  it('shows only the members people deleted under Rejected', () => {
    expect(memberShown(member({ review_status: 'rejected' }), 'rejected', '')).toBe(true)
    expect(memberShown(member(), 'rejected', '')).toBe(false)
    expect(memberShown(member({ review_status: 'accepted' }), 'rejected', '')).toBe(false)
  })

  it('leaves out what the engine rejected itself', () => {
    for (const warning of ['reference_view', 'outside_area']) {
      expect(memberShown(member({ review_status: 'rejected', warnings: [warning] }), 'rejected', '')).toBe(false)
    }
    expect(memberShown(member({ review_status: 'rejected', warnings: ['low_confidence'] }), 'rejected', '')).toBe(true)
  })

  it('keeps deleted members out of every other filter', () => {
    const deleted = member({ review_status: 'rejected', needs_look: true })
    for (const filter of FILTERS) expect(memberShown(deleted, filter, '')).toBe(false)
    expect(memberShown(member({ needs_look: true }), 'look', '')).toBe(true)
  })

  it('searches within Rejected', () => {
    const deleted = member({ review_status: 'rejected', designation: 'W10X12', mark: 'B7' })
    expect(memberShown(deleted, 'rejected', 'b7')).toBe(true)
    expect(memberShown(deleted, 'rejected', 'W12X26')).toBe(false)
  })
})

const gridRef = (grid_x: string | null, grid_y: string | null) => ({ grid_x, offset_x: null, grid_y, offset_y: null })
const beamRefs = { start: gridRef('A', '1'), end: gridRef('B', '1') }

describe('memberRef', () => {
  it('names both ends of a beam', () => {
    expect(memberRef(member({ grid_refs: beamRefs }))).toBe('A/1 → B/1')
  })

  it('names the one point of a column', () => {
    expect(memberRef(member({ grid_refs: { start: gridRef('A', '1'), end: null } }))).toBe('A / 1')
  })

  it('dashes a grid that is missing', () => {
    expect(memberRef(member({ grid_refs: { start: gridRef(null, null), end: gridRef('B', null) } }))).toBe('—/— → B/—')
  })

  it('is empty without any grid', () => {
    expect(memberRef(member({ grid_refs: { start: gridRef(null, null), end: gridRef(null, null) } }))).toBe('')
    expect(memberRef(member({ grid_refs: { start: gridRef(null, null), end: null } }))).toBe('')
    expect(memberRef(member({ grid_refs: null }))).toBe('')
  })

  it('is searched by either end, with or without spaces around the slash', () => {
    const beam = member({ grid_refs: beamRefs })
    for (const query of ['a/1', 'A / 1', 'b/1', 'B / 1']) expect(memberShown(beam, 'all', query)).toBe(true)
    expect(memberShown(beam, 'all', 'c/1')).toBe(false)
  })
})

describe('memberEnds', () => {
  const at = (grid_x: string | null, offset_x: string | null, grid_y: string | null, offset_y: string | null) => ({ grid_x, offset_x, grid_y, offset_y })

  it('gives the start and end of a beam their offsets, signed', () => {
    const grid_refs = { start: at('A', `2'-0"`, '1', `-1'-6"`), end: at('B', `-0'-3 1/2"`, '2', `4'-0"`) }
    expect(memberEnds(member({ grid_refs }))).toEqual([
      { label: 'Start', x: `A +2'-0"`, y: `1 -1'-6"` },
      { label: 'End', x: `B -0'-3 1/2"`, y: `2 +4'-0"` },
    ])
  })

  it('gives a column its one point', () => {
    const grid_refs = { start: at('A', `2'-0"`, '1', `0'-0"`), end: null }
    expect(memberEnds(member({ grid_refs }))).toEqual([{ label: 'At', x: `A +2'-0"`, y: `1 0'-0"` }])
  })

  it('names the grid alone without an offset, and dashes a grid that is missing', () => {
    const grid_refs = { start: at('A', null, null, `2'-0"`), end: at('B', null, null, null) }
    expect(memberEnds(member({ grid_refs }))).toEqual([
      { label: 'Start', x: 'A', y: '—' },
      { label: 'End', x: 'B', y: '—' },
    ])
  })

  it('is empty without any grid', () => {
    expect(memberEnds(member({ grid_refs: { start: at(null, null, null, null), end: null } }))).toEqual([])
    expect(memberEnds(member({ grid_refs: null }))).toEqual([])
  })

  it('does not stop a search by grid finding a member with offsets', () => {
    const beam = member({ grid_refs: { start: at('A', `2'-0"`, '1', null), end: at('B', null, '1', null) } })
    expect(memberShown(beam, 'all', 'a/1')).toBe(true)
  })
})

describe('isDeletedByPerson', () => {
  it('is a rejected member without an engine warning', () => {
    expect(isDeletedByPerson(member({ review_status: 'rejected' }))).toBe(true)
    expect(isDeletedByPerson(member({ review_status: 'rejected', warnings: ['outside_area'] }))).toBe(false)
    expect(isDeletedByPerson(member())).toBe(false)
  })
})

describe('columnSymbolPoint', () => {
  it('is where the column symbol was read', () => {
    expect(columnSymbolPoint(member({ original: { source: 'column_symbol', symbol: { x: 512.5, y: 340 } } }))).toEqual([512.5, 340])
  })

  it('is null for any other member, or a symbol without a position', () => {
    expect(columnSymbolPoint(member())).toBeNull()
    expect(columnSymbolPoint(member({ original: { source: 'label', symbol: { x: 1, y: 2 } } }))).toBeNull()
    expect(columnSymbolPoint(member({ original: { source: 'column_symbol' } }))).toBeNull()
    expect(columnSymbolPoint(member({ original: { source: 'column_symbol', symbol: { x: '1', y: 2 } } }))).toBeNull()
    expect(columnSymbolPoint(member({ original: { source: 'column_symbol', symbol: null } }))).toBeNull()
  })
})
