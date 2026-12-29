import { describe, expect, it } from 'vitest'

import type { ExtractedMember, GridLine } from '../../api/types'
import { endAtLength, snapEnd } from './snapEnd'

const grid = (label: string, x1: number, y1: number, x2: number, y2: number): GridLine =>
  ({ label, x1, y1, x2, y2, angle: 0, orientation: x1 === x2 ? 'vertical' : 'horizontal', drawn: true, bubbles: [], person: false, absent: false, secondary: false, reference: '', distance_text: '' }) as GridLine

const member = (id: string, geometry: number[][], designation = 'W16X26') => ({ id, designation, geometry }) as ExtractedMember

// Grid B runs up the sheet at x = 100, grid 3 across it at y = 200 (drawn short of each other).
const grids = [grid('B', 100, 300, 100, 260), grid('3', 140, 200, 400, 200)]

describe('snapEnd (team, 10 Dec 2026)', () => {
  it('snaps to a grid crossing, even where the drawn lines stop short of it', () => {
    expect(snapEnd([104, 197], { grids, members: [], tolerance: 10 })).toEqual({ point: [100, 200], label: 'B / 3' })
  })

  it('snaps onto another member when no crossing is near', () => {
    const girder = member('g', [[300, 100], [300, 180]], 'W24X55')
    expect(snapEnd([306, 150], { grids, members: [girder], tolerance: 10 })).toEqual({ point: [300, 150], label: 'On W24X55' })
  })

  it('snaps onto a grid line, then leaves the point free', () => {
    expect(snapEnd([250, 205], { grids, members: [], tolerance: 10 })).toEqual({ point: [250, 200], label: 'On grid 3' })
    expect(snapEnd([250, 250], { grids, members: [], tolerance: 10 })).toEqual({ point: [250, 250], label: null })
  })

  it('never snaps onto the member being moved, nor a curved grid', () => {
    const self = member('self', [[300, 100], [300, 180]])
    const arc = { ...grid('C', 290, 100, 290, 180), arc: { cx: 0, cy: 0, r: 1, start: 0, end: 1 } } as unknown as GridLine
    expect(snapEnd([306, 150], { grids: [arc], members: [self], tolerance: 10, exclude: 'self' })).toEqual({ point: [306, 150], label: null })
  })
})

describe('snapEnd with the angle locked', () => {
  // A member rising 1 in 2 from (200, 100): its line meets x = 300 at (300, 150).
  const along: [[number, number], [number, number]] = [[200, 100], [280, 140]]
  const options = { grids: [], members: [], tolerance: 10, along }
  const expectSnap = (snap: ReturnType<typeof snapEnd>, [x, y]: [number, number], label: string) => {
    expect(snap.label).toBe(label)
    expect(snap.point[0]).toBeCloseTo(x)
    expect(snap.point[1]).toBeCloseTo(y)
  }

  it('keeps the end on the line of the member, however far off it the pointer is', () => {
    expectSnap(snapEnd([290, 170], options), [300, 150], 'Angle locked')
    expectSnap(snapEnd([340, 220], options), [360, 180], 'Angle locked')
  })

  it('snaps where that line crosses a grid line or a member', () => {
    expectSnap(snapEnd([305, 150], { ...options, grids: [grid('D', 300, 0, 300, 20)] }), [300, 150], 'On grid D')
    const girder = member('g', [[300, 100], [300, 180]], 'W24X55')
    expectSnap(snapEnd([305, 150], { ...options, members: [girder] }), [300, 150], 'On W24X55')
  })

  it('does not leave the line for a grid crossing beside it', () => {
    const beside = [grid('E', 308, 0, 308, 300), grid('5', 0, 156, 400, 156)]
    expectSnap(snapEnd([300, 156], { ...options, grids: beside }), [308, 154], 'On grid E')
  })

  it('passes over a member that stops short of the line', () => {
    const short = member('g', [[300, 10], [300, 100]], 'W24X55')
    expectSnap(snapEnd([300, 150], { ...options, members: [short] }), [300, 150], 'Angle locked')
  })

  it('passes over a grid line the member all but runs along', () => {
    const nearlyParallel = grid('3', 200, 101, 360, 180)
    const at: [number, number] = [360, 180]
    expectSnap(snapEnd(at, { ...options, grids: [nearlyParallel] }), at, 'Angle locked')
  })

  it('only follows the line when the tolerance is 0 (Shift + Alt)', () => {
    expectSnap(snapEnd([305, 150], { ...options, grids: [grid('D', 300, 0, 300, 20)], tolerance: 0 }), [304, 152], 'Angle locked')
  })
})

describe('endAtLength (a typed length for a dragged end)', () => {
  it('puts the end at the length from the fixed end, towards the pointer', () => {
    const end = endAtLength([100, 100], [160, 180], 50, [300, 100])
    expect(end?.[0]).toBeCloseTo(130)
    expect(end?.[1]).toBeCloseTo(140)
  })

  it('goes past the pointer when the length is longer than the pointer is far', () => {
    const end = endAtLength([0, 0], [3, 4], 10, [50, 0])
    expect(end?.[0]).toBeCloseTo(6)
    expect(end?.[1]).toBeCloseTo(8)
  })

  it('falls back to where the end was when the pointer sits on the fixed end', () => {
    const end = endAtLength([100, 100], [100, 100], 40, [300, 100])
    expect(end?.[0]).toBeCloseTo(140)
    expect(end?.[1]).toBeCloseTo(100)
  })

  it('has no end for a length of zero or less, or without any direction', () => {
    expect(endAtLength([0, 0], [3, 4], 0, [50, 0])).toBeNull()
    expect(endAtLength([0, 0], [3, 4], -5, [50, 0])).toBeNull()
    expect(endAtLength([0, 0], [0, 0], 5, [0, 0])).toBeNull()
  })
})
