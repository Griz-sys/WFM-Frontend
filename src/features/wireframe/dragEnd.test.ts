import { describe, expect, it } from 'vitest'

import type { WireframeElement, WireframeGrid } from '../../api/types'
import { canDragEnds, endsAfterMove, endsAtLength, snapModelEnd } from './dragEnd'

const grid = (label: string, direction: 'x' | 'y', position: number): WireframeGrid =>
  ({ label, direction, position_mm: String(position), angle_deg: null, start_mm: null, end_mm: null }) as WireframeGrid

const beam = (id: string, start: number[], end: number[], designation = 'W16X26') =>
  ({ id, element_type: 'beam', designation, start: start.map(String), end: end.map(String), details: {} }) as unknown as WireframeElement

// Grid B at x = 6000, grid 3 at y = 9000 (mm).
const grids = [grid('B', 'x', 6000), grid('3', 'y', 9000)]

describe('dragging a member end in the 3D model (team, 10 Dec 2026)', () => {
  it('snaps to a grid crossing in plan', () => {
    expect(snapModelEnd([6100, 8950], { grids, elements: [], z: 4000, tolerance: 300 })).toEqual({ point: [6000, 9000], label: 'B / 3' })
  })

  it('snaps onto a beam at the same level only', () => {
    const girder = beam('g', [12000, 0, 4000], [12000, 9000, 4000], 'W24X55')
    const below = beam('b', [15000, 0, 0], [15000, 9000, 0])
    const options = { grids: [], elements: [girder, below], z: 4000, tolerance: 300 }
    expect(snapModelEnd([12150, 4000], options)).toEqual({ point: [12000, 4000], label: 'On W24X55' })
    expect(snapModelEnd([15100, 4000], options)).toEqual({ point: [15100, 4000], label: null })
  })

  it("never snaps onto the beam being moved", () => {
    const self = beam('self', [12000, 0, 4000], [12000, 9000, 4000])
    expect(snapModelEnd([12150, 4000], { grids: [], elements: [self], z: 4000, tolerance: 300, exclude: 'self' }).label).toBeNull()
  })

  it('keeps the angle of the beam when locked, snapping only where its line crosses a beam at its level', () => {
    const girder = beam('g', [12000, 0, 4000], [12000, 9000, 4000], 'W24X55')
    const below = beam('b', [15000, 0, 0], [15000, 9000, 0])
    const options = { grids: [], elements: [girder, below], z: 4000, tolerance: 300, along: [[6000, 4000], [9000, 4000]] as [[number, number], [number, number]] }
    expect(snapModelEnd([12150, 5200], options)).toEqual({ point: [12000, 4000], label: 'On W24X55' })
    expect(snapModelEnd([15100, 5200], options)).toEqual({ point: [15100, 4000], label: 'Angle locked' })
  })

  it('moves one end and keeps its level', () => {
    const b = beam('m', [0, 9000, 4000], [6000, 9000, 4000])
    expect(endsAfterMove(b, 'end', [7500, 9000])).toEqual({ start: [0, 9000, 4000], end: [7500, 9000, 4000] })
    expect(endsAfterMove(b, 'start', [500, 8000])).toEqual({ start: [500, 8000, 4000], end: [6000, 9000, 4000] })
  })

  it('puts an end at a typed length, towards the pointer, keeping its level', () => {
    const b = beam('m', [0, 9000, 4000], [6000, 9000, 4000])
    const ends = endsAtLength(b, 'end', [7000, 9000], 9000)
    expect(ends?.start).toEqual([0, 9000, 4000])
    expect(ends?.end[0]).toBeCloseTo(9000)
    expect(ends?.end[1]).toBeCloseTo(9000)
    expect(ends?.end[2]).toBe(4000)
  })

  it('counts the length in 3D: a sloping beam is shorter in plan', () => {
    const sloped = beam('s', [0, 0, 0], [6000, 0, 3000])
    // 5000 along a 3000 rise leaves 4000 in plan
    const ends = endsAtLength(sloped, 'end', [8000, 0], 5000)
    expect(ends?.end[0]).toBeCloseTo(4000)
    expect(ends?.end[2]).toBe(3000)
    expect(endsAtLength(sloped, 'end', [8000, 0], 3000)).toBeNull() // no longer than its rise
    expect(endsAtLength(sloped, 'end', [8000, 0], 2000)).toBeNull()
  })

  it('offers its ends on straight beams only', () => {
    expect(canDragEnds(beam('m', [0, 0, 0], [1, 0, 0]))).toBe(true)
    expect(canDragEnds({ ...beam('c', [0, 0, 0], [0, 0, 1]), element_type: 'column' } as WireframeElement)).toBe(false)
    expect(canDragEnds({ ...beam('a', [0, 0, 0], [9, 0, 0]), details: { path: [['0', '0', '0'], ['4', '2', '0'], ['9', '0', '0']] } } as WireframeElement)).toBe(false)
  })
})
