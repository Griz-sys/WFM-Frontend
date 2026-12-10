import { describe, expect, it } from 'vitest'

import type { ExtractedMember, GridLine } from '../../api/types'
import { snapEnd } from './snapEnd'

const grid = (label: string, x1: number, y1: number, x2: number, y2: number): GridLine =>
  ({ label, x1, y1, x2, y2, angle: 0, orientation: x1 === x2 ? 'vertical' : 'horizontal', drawn: true, bubbles: [], person: false, secondary: false, reference: '', distance_text: '' }) as GridLine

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
