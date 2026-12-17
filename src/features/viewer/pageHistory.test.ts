import { describe, expect, it } from 'vitest'

import type { ExtractedMember } from '../../api/types'
import { CannotReverse, memberStep, opposite, planReversal } from './pageHistory'

const member = (over: Partial<ExtractedMember> = {}) =>
  ({
    id: 'a',
    version: 1,
    designation: 'W12X26',
    mark: '',
    member_type: 'beam',
    length_mm: '7391.0',
    quantity: 1,
    studs_text: '',
    camber_mm: null,
    geometry: [[100, 100], [300, 100]],
    review_status: 'unreviewed',
    warnings: [],
    ...over,
  }) as ExtractedMember

/** The step of changing ``before`` into ``after``, and its undo planned on the list ``now``. */
const undoOf = (before: ExtractedMember[], after: ExtractedMember[], now = after) => planReversal(memberStep(before, after)!, now)

describe('memberStep', () => {
  it('keeps only the values that changed', () => {
    const step = memberStep([member()], [member({ designation: 'W12X30', version: 2 })])!
    expect(step.members).toMatchObject([{ id: 'a', left: { designation: 'W12X30' }, target: { designation: 'W12X26' } }])
    expect(step.label).toBe('W12X30 edited')
  })

  it('is nothing when no value changed', () => {
    expect(memberStep([member()], [member({ version: 2, length_mm: '7391' })])).toBeNull()
  })

  it('says what was done, to how many', () => {
    const b = member({ id: 'b' })
    expect(memberStep([member()], [member({ geometry: [[100, 100], [250, 100]], length_mm: '5000.0' })])!.label).toBe('W12X26 end moved')
    expect(memberStep([member()], [member({ review_status: 'rejected' })])!.label).toBe('W12X26 marked rejected')
    expect(memberStep([member(), b], [member({ quantity: 2 }), member({ id: 'b', quantity: 2 })])!.label).toBe('2 members edited')
  })
})

describe('planReversal', () => {
  it('sends the exact length, camber and studs, and blanks what was blank', () => {
    const before = member({ length_mm: '7391.4', camber_mm: '19.1', studs_text: '36, 4' })
    const after = member({ length_mm: null, camber_mm: null, studs_text: '', version: 2 })
    const [group] = undoOf([before], [after]).groups
    expect(group!.changes).toEqual({ length: '7391.4 mm', camber: '0.75197', studs: '36, 4' })
    expect(Number(group!.changes.camber) * 25.4).toBeCloseTo(19.1, 2)
    expect(undoOf([after], [before]).groups[0]!.changes).toEqual({ length: '', camber: '', studs: '' })
  })

  it('always sends the length with the line, which would otherwise be measured again', () => {
    const before = member({ length_mm: '7391.0' })
    const after = member({ geometry: [[100, 100], [250, 100]], length_mm: '7391.0', version: 2 })
    expect(undoOf([before], [after]).groups).toEqual([
      { members: [{ id: 'a', version: 2 }], changes: { geometry: [[100, 100], [300, 100]], length: '7391 mm' }, status: undefined, single: true },
    ])
  })

  it('groups the members that get the same values back, at most 500 at a time', () => {
    const many = Array.from({ length: 501 }, (_, i) => member({ id: `m${i}` }))
    const other = member({ id: 'x', review_status: 'needs_review' })
    const { groups } = undoOf([...many, other], [...many, other].map((m) => ({ ...m, review_status: 'accepted', version: 2 })))
    expect(groups.map((g) => [g.members.length, g.status])).toEqual([[500, 'unreviewed'], [1, 'unreviewed'], [1, 'needs_review']])
  })

  it('uses the version the page lists now', () => {
    expect(undoOf([member()], [member({ quantity: 2, version: 2 })], [member({ quantity: 2, version: 7 })]).groups[0]!.members).toEqual([{ id: 'a', version: 7 }])
  })

  it('refuses when a value is no longer what the step left', () => {
    const plan = () => undoOf([member()], [member({ quantity: 2 })], [member({ quantity: 5 })])
    expect(plan).toThrow(CannotReverse)
    expect(plan).toThrow(/W12X26 was changed since/)
  })

  it('ignores a later change of another value', () => {
    expect(undoOf([member()], [member({ quantity: 2 })], [member({ quantity: 2, mark: 'B1' })]).groups[0]!.changes).toEqual({ quantity: 1 })
  })

  it('leaves out what a half-finished undo already put back', () => {
    const [a, b] = [member(), member({ id: 'b' })]
    const after = [a, b].map((m) => ({ ...m, quantity: 2, review_status: 'accepted' }) as ExtractedMember)
    const now = [a, { ...after[1]!, quantity: 1 }]
    expect(undoOf([a, b], after, now).groups).toMatchObject([{ members: [{ id: 'b' }], changes: {}, status: 'unreviewed' }])
  })

  it('refuses to take the section away again: the API has no blank section', () => {
    const unnamed = member({ designation: '', member_type: 'column', warnings: ['size_not_shown'] })
    expect(() => undoOf([unnamed], [member({ member_type: 'column' })])).toThrow(/had no size/)
  })

  it('refuses to take a picked line away again: the API has no empty line', () => {
    const step = memberStep([member({ geometry: [] })], [member({ version: 2 })])!
    expect(step.label).toBe('W12X26 ends picked')
    expect(() => planReversal(step, [member({ version: 2 })])).toThrow(CannotReverse)
    expect(() => planReversal(step, [member({ version: 2 })])).toThrow(/had no line before/)
  })

  it('puts a label box back as it was, or takes it away', () => {
    const step = memberStep([member({ label_bbox: null })], [member({ label_bbox: [1, 2, 3, 4], version: 2 })])!
    expect(step.label).toBe('W12X26 label boxed')
    const [group] = planReversal(step, [member({ label_bbox: [1, 2, 3, 4], version: 2 })]).groups
    expect(group).toMatchObject({ changes: { label_bbox: null }, single: true })
  })

  it('says when a column height no longer follows the levels', () => {
    const column = member({ member_type: 'column', warnings: ['length_from_levels'] })
    expect(undoOf([column], [member({ member_type: 'column', length_mm: '4000.0' })]).note).toMatch(/no longer follow/)
    expect(undoOf([column], [{ ...column, quantity: 2 }]).note).toBeUndefined()
  })
})

describe('opposite', () => {
  it('turns an undone step into the one that does it again', () => {
    const after = member({ quantity: 2 })
    const redo = opposite(memberStep([member()], [after])!)
    expect(planReversal(redo, [member({ version: 3 })]).groups[0]!.changes).toEqual({ quantity: 2 })
  })
})
