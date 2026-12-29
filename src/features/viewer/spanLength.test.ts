import { describe, expect, it } from 'vitest'

import type { GridLine } from '../../api/types'
import type { ExportedAxis } from './exportedGrids'
import { spanLength } from './spanLength'

const line = (label: string, x1: number, y1: number, x2: number, y2: number): GridLine => ({
  label,
  x1,
  y1,
  x2,
  y2,
  angle: x1 === x2 ? 90 : 0,
  orientation: x1 === x2 ? 'vertical' : 'horizontal',
  drawn: true,
  bubbles: [],
  person: false, absent: false,
  secondary: false,
  reference: '',
  distance_text: '',
})

// 1/8" = 1'-0": 96 times the drawing, so a point is 33.87 mm
const RATIO = 96
const MM_PER_PT = (25.4 * RATIO) / 72
const FT = 304.8

// Grids 5 and 6 printed 30'-0" apart (66'-10 1/2" and 96'-10 1/2" from the base grid) but drawn
// 270.1 pt = 30'-0 1/8" apart; E is the horizontal grid the beam runs along.
const GRIDS = [line('5', 100, 40, 100, 600), line('6', 370.1, 40, 370.1, 600), line('E', 40, 300, 600, 300)]
const AXES: ExportedAxis[] = [
  {
    direction: 'X',
    angleDeg: null,
    lines: [
      { label: '5', positionMm: 66 * FT + 10.5 * 25.4 },
      { label: '6', positionMm: 96 * FT + 10.5 * 25.4 },
    ],
  },
  { direction: 'Y', angleDeg: null, lines: [{ label: 'E', positionMm: 0 }] },
]
const context = { grids: GRIDS, axes: AXES, rotation: 0, scaleRatio: RATIO }

describe('spanLength', () => {
  it('is the printed grid spacing when both ends sit on grid lines, not what the drawing measures', () => {
    const mm = spanLength([100, 300], [370.1, 300], context)
    expect(mm).toBeCloseTo(30 * FT, 6)
    expect(mm).not.toBeCloseTo(270.1 * MM_PER_PT, 0)
  })

  it('is the same whichever end comes first, and for ends a point or two off the lines', () => {
    expect(spanLength([370.1, 300], [100, 300], context)).toBeCloseTo(30 * FT, 6)
    expect(spanLength([101.5, 301], [368.9, 299], context)).toBeCloseTo(30 * FT, 6)
  })

  it('takes an even division of the bay as exact too: an end at the middle of 5 to 6 is 15\'-0"', () => {
    expect(spanLength([100, 300], [235.05, 300], context)).toBeCloseTo(15 * FT, 6)
  })

  it('is measured at the scale, not on the grid, when an end is between grid lines', () => {
    const mm = spanLength([100, 300], [330, 300], context)
    expect(mm).toBeCloseTo(230 * MM_PER_PT, 6)
  })

  it('is measured at the scale for an end past the last grid line, though the other is on one', () => {
    const mm = spanLength([370.1, 300], [420, 300], context)
    expect(mm).toBeCloseTo(49.9 * MM_PER_PT, 6)
  })

  it('is the scale distance when the page has no exported grids', () => {
    expect(spanLength([100, 300], [370.1, 300], { ...context, axes: [] })).toBeCloseTo(270.1 * MM_PER_PT, 6)
  })

  it('ignores an exported line the page does not draw, and a drawn line the export does not give', () => {
    const only5 = [{ direction: 'X' as const, angleDeg: null, lines: [{ label: '5', positionMm: 20000 }, { label: '9', positionMm: 50000 }] }]
    expect(spanLength([100, 300], [370.1, 300], { ...context, axes: only5 })).toBeCloseTo(270.1 * MM_PER_PT, 6)
  })

  it('is null without the page\'s scale', () => {
    expect(spanLength([100, 300], [370.1, 300], { ...context, scaleRatio: null })).toBeNull()
  })

  it('adds the other direction of a member across the bays, each exact on its own grids', () => {
    const grids = [...GRIDS, line('D', 40, 150, 600, 150)]
    const axes = [AXES[0]!, { direction: 'Y' as const, angleDeg: null, lines: [{ label: 'D', positionMm: 0 }, { label: 'E', positionMm: 20 * FT }] }]
    // 5/D to 6/E: 30'-0" across and 20'-0" up, though the sheet draws the 20'-0" as 150 pt = 16'-8"
    expect(spanLength([100, 150], [370.1, 300], { ...context, grids, axes })).toBeCloseTo(Math.hypot(30 * FT, 20 * FT), 6)
  })

  it('reads a page stored turned a quarter: the vertical grids lie across the sheet as it is seen', () => {
    // The same sheet turned 90°: the PDF's x runs up, so grids 5 and 6 (constant x) lie across it
    const turned = { ...context, rotation: 90 }
    expect(spanLength([100, 300], [370.1, 300], turned)).toBeCloseTo(30 * FT, 6)
  })

  it('reads grid positions that fall as the sheet rises, as a page turned the other way gives them', () => {
    const falling: ExportedAxis[] = [
      { direction: 'X', angleDeg: null, lines: [{ label: '6', positionMm: 0 }, { label: '5', positionMm: 30 * FT }] },
      AXES[1]!,
    ]
    expect(spanLength([100, 300], [370.1, 300], { ...context, axes: falling })).toBeCloseTo(30 * FT, 6)
  })
})
