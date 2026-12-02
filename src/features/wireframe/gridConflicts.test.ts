import { describe, expect, it } from 'vitest'

import type { ProjectGrid } from '../../api/types'
import { gridConflicts } from './gridConflicts'

const grid = (id: string, label: string, direction: 'x' | 'y', mm: number, extra: Partial<ProjectGrid> = {}): ProjectGrid =>
  ({
    id,
    label,
    direction,
    position_mm: String(mm),
    position_display: '',
    angle_deg: null,
    start_mm: null,
    end_mm: null,
    source: 'found',
    plans: 2,
    plans_agreeing: 2,
    spread_mm: null,
    disagrees: false,
    locked: false,
    hidden: false,
    ...extra,
  }) as ProjectGrid

describe('Grid conflicts', () => {
  it('finds a label used twice, lines on top of each other, and plans that disagree', () => {
    const rows = [
      grid('1', 'A', 'x', 0),
      grid('2', 'A', 'x', 9144),
      grid('3', 'B', 'y', 0),
      grid('4', 'B.1', 'y', 12.7), // ½" from B: one line drawn twice
      grid('5', 'C', 'y', 6096, { disagrees: true, spread_mm: '304.8', plans_agreeing: 1 }),
      grid('6', 'D', 'y', 6200, { hidden: true }), // hidden: not shown, not a conflict
    ]
    const found = gridConflicts(rows)
    expect(found.map((c) => [c.kind, c.grids.map((g) => g.id)])).toEqual([
      ['same_label', ['1', '2']],
      ['overlapping', ['3', '4']],
      ['plans_disagree', ['5']],
    ])
  })

  it('does not ask for a check on a line a person has locked, but still reports one in the wrong place', () => {
    const disagreeing = { disagrees: true, spread_mm: '304.8', plans_agreeing: 1 }
    expect(gridConflicts([grid('1', 'C', 'y', 6096, { ...disagreeing, locked: true })])).toEqual([])
    // Locking does not make two lines one, or two labels different
    const found = gridConflicts([
      grid('1', 'A', 'x', 0, { locked: true }),
      grid('2', 'A', 'x', 9144, { locked: true }),
      grid('3', 'B', 'y', 0, { locked: true }),
      grid('4', 'B.1', 'y', 12.7, { locked: true }),
    ])
    expect(found.map((c) => c.kind)).toEqual(['same_label', 'overlapping'])
  })

  it('only calls lines overlapping when they are under 1" apart', () => {
    const overlapping = (gap_mm: number) =>
      gridConflicts([grid('1', 'B', 'y', 0), grid('2', 'B.1', 'y', gap_mm)]).some((c) => c.kind === 'overlapping')
    expect(overlapping(25.3)).toBe(true)
    expect(overlapping(25.4)).toBe(false) // exactly 1"
    expect(overlapping(76.2)).toBe(false) // 3"
  })

  it('finds nothing in a clean table', () => {
    expect(gridConflicts([grid('1', 'A', 'x', 0), grid('2', 'B', 'x', 9144), grid('3', '1', 'y', 0)])).toEqual([])
  })
})
