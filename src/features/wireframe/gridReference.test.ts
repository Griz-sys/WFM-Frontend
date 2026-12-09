import { describe, expect, it } from 'vitest'

import type { ProjectGrid } from '../../api/types'
import {
  distanceInput,
  measureFromReference,
  nearestReference,
  positionFromReference,
  positionInput,
  referenceCandidates,
  storedMeasure,
} from './gridReference'

function grid(label: string, direction: ProjectGrid['direction'], mm: number, angle: number | null = null): ProjectGrid {
  return {
    id: `${direction}-${label}`,
    label,
    direction,
    position_mm: mm.toFixed(1),
    position_display: '',
    reference: null,
    distance_mm: null,
    distance_display: null,
    angle_deg: angle,
    start_mm: null,
    end_mm: null,
    source: 'found',
    plans: 0,
    plans_agreeing: 0,
    spread_mm: null,
    disagrees: false,
    locked: false,
    hidden: false,
  }
}

const rows = [
  grid('3', 'x', 18288),
  grid('1', 'x', 0),
  grid('2', 'x', 9144),
  grid('A', 'y', 0),
  grid('D1', 'angled', 3000, 45),
  grid('D2', 'angled', 6000, 45),
  grid('D3', 'angled', 9000, 30),
]

describe('referenceCandidates', () => {
  it('offers the grids of the same direction in position order, never the grid itself', () => {
    expect(referenceCandidates(rows, { id: 'x-2', direction: 'x', angle: null }).map((g) => g.label)).toEqual(['1', '3'])
    expect(referenceCandidates(rows, { id: null, direction: 'y', angle: null }).map((g) => g.label)).toEqual(['A'])
  })

  it('offers angled grids at the same angle only, or all of them while no angle is given', () => {
    expect(referenceCandidates(rows, { id: 'angled-D1', direction: 'angled', angle: 45 }).map((g) => g.label)).toEqual(['D2'])
    expect(referenceCandidates(rows, { id: null, direction: 'angled', angle: null }).map((g) => g.label)).toEqual(['D1', 'D2', 'D3'])
  })
})

describe('positionFromReference', () => {
  const ref = grid('2', 'x', 9144) // 30'-0"

  it('adds the distance on the + side', () => {
    const result = positionFromReference(ref, `25'-0"`, '+')
    expect(result?.text).toBe(`55'-0"`)
    expect(result?.mm).toBeCloseTo(9144 + 7620, 3)
  })

  it('subtracts it on the - side, which can cross the origin', () => {
    expect(positionFromReference(ref, `25'-0"`, '-')?.text).toBe(`5'-0"`)
    expect(positionFromReference(ref, `35'-0"`, '-')?.text).toBe(`-5'-0"`)
  })

  it('keeps fractions of an inch to 1/16"', () => {
    expect(positionFromReference(ref, `2'-6 1/2"`, '+')?.text).toBe(`32'-6 1/2"`)
  })

  it('takes the size of a distance typed with a sign, the side being chosen apart', () => {
    expect(positionFromReference(ref, `-5'-0"`, '+')?.text).toBe(`35'-0"`)
  })

  it('writes a position past 1000 feet without a thousands separator', () => {
    const far = grid('1', 'x', -(1408 * 12 + 11 + 1 / 16) * 25.4) // -1408'-11 1/16"
    expect(positionFromReference(far, `1'-2"`, '-')?.text).toBe(`-1410'-1 1/16"`)
  })

  it('is null for a blank or unreadable distance', () => {
    expect(positionFromReference(ref, '', '+')).toBeNull()
    expect(positionFromReference(ref, 'far', '+')).toBeNull()
  })
})

describe('measureFromReference', () => {
  const ref = grid('1', 'x', 9144)

  it('gives the distance and the side a position lies on', () => {
    expect(measureFromReference(ref, 9144 + 7620)).toEqual({ distance: `25'-0"`, side: '+' })
    expect(measureFromReference(ref, 9144 - 7620)).toEqual({ distance: `25'-0"`, side: '-' })
    expect(measureFromReference(ref, 9144)).toEqual({ distance: `0'-0"`, side: '+' })
  })

  it('reads back into the same position', () => {
    const { distance, side } = measureFromReference(ref, 20000)
    expect(positionFromReference(ref, distance, side)?.mm).toBeCloseTo(20000, -2)
  })
})

describe('positionInput', () => {
  it('writes a position in millimetres to 0.1, as the backend stores it', () => {
    expect(positionInput(9455.3)).toBe('9455.3 mm')
    expect(positionInput(-429794.94)).toBe('-429794.9 mm')
    expect(positionInput(0)).toBe('0')
  })
})

describe('distanceInput', () => {
  it('is the signed distance in millimetres, as the backend takes it: negative on the - side', () => {
    expect(distanceInput(`25'-0"`, '+')).toBe('7620.0 mm')
    expect(distanceInput(`25'-0"`, '-')).toBe('-7620.0 mm')
  })

  it('takes the size of a distance typed with a sign, the side being chosen apart', () => {
    expect(distanceInput(`-25'-0"`, '+')).toBe('7620.0 mm')
  })

  it('is null for a blank or unreadable distance', () => {
    expect(distanceInput('', '+')).toBeNull()
    expect(distanceInput('far', '-')).toBeNull()
  })
})

describe('storedMeasure', () => {
  const one = grid('1', 'x', 0)
  const measured = (distanceMm: string | null, reference: string | null = one.id): ProjectGrid => ({
    ...grid('2', 'x', 9144),
    reference,
    distance_mm: distanceMm,
  })

  it('is the grid a row is measured from, with the distance and the side it lies on', () => {
    expect(storedMeasure(measured('7620.0'), [one])).toEqual({ reference: one, distance: `25'-0"`, side: '+' })
    expect(storedMeasure(measured('-7620.0'), [one])).toEqual({ reference: one, distance: `25'-0"`, side: '-' })
  })

  it('is null for a grid measured from none, or from one that is not in the table', () => {
    expect(storedMeasure(measured(null, null), [one])).toBeNull()
    expect(storedMeasure(measured('7620.0', 'x-gone'), [one])).toBeNull()
  })
})

describe('nearestReference', () => {
  it('is the closest grid to a position, or nothing without candidates', () => {
    const near = referenceCandidates(rows, { id: 'x-2', direction: 'x', angle: null })
    expect(nearestReference(near, 5000)?.label).toBe('1')
    expect(nearestReference(near, 17000)?.label).toBe('3')
    expect(nearestReference([], 0)).toBeUndefined()
  })
})
