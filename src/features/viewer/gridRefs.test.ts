import { describe, expect, it } from 'vitest'

import type { GridLine } from '../../api/types'
import { distanceFromNearest, gridLabels, refsAt } from './gridRefs'

const line = (label: string, x1: number, y1: number, x2: number, y2: number, extra: Partial<GridLine> = {}) =>
  ({ label, x1, y1, x2, y2, orientation: x1 === x2 ? 'vertical' : y1 === y2 ? 'horizontal' : 'diagonal', arc: null, secondary: false, bubbles: [], ...extra }) as unknown as GridLine

const GRIDS = [line('A', 100, 0, 100, 500), line('B', 300, 0, 300, 500), line('1', 0, 100, 400, 100), line('2', 0, 400, 400, 400)]
// 1/8" = 1'-0": 96 times the drawing
const RATIO = 96
const mmPerPt = 25.4 / 72

describe('refsAt', () => {
  it('names the nearest vertical and horizontal grids and the signed distance from each', () => {
    const at = refsAt([130, 90], GRIDS, 0, RATIO)
    expect(at.grid_x).toBe('A')
    expect(at.grid_y).toBe('1')
    // 30 points right of A is 30 × 25.4/72 × 96 mm = 1016 mm = 3'-4"; 10 points below 1 is -1'-1 5/16"
    expect(at.offset_x).toBe(`3'-4"`)
    expect(at.offset_y).toBe(`-1'-1 5/16"`)
    expect(Math.round(30 * mmPerPt * RATIO)).toBe(1016)
  })

  it('takes the nearer of two grids, and a negative distance to the left or below', () => {
    const at = refsAt([260, 380], GRIDS, 0, RATIO)
    expect(at.grid_x).toBe('B')
    expect(at.offset_x?.startsWith('-')).toBe(true)
    expect(at.grid_y).toBe('2')
  })

  it('has no distances without the scale, and no grid where the page has none in that direction', () => {
    expect(refsAt([130, 90], GRIDS, 0, null)).toMatchObject({ grid_x: 'A', offset_x: null, grid_y: '1', offset_y: null })
    expect(refsAt([130, 90], [GRIDS[0]!], 0, RATIO)).toMatchObject({ grid_x: 'A', grid_y: null, offset_y: null })
  })

  it('sees a turned page as it is shown: its vertical grids are across the sheet', () => {
    // On a page stored turned 90°, the PDF's vertical lines are horizontal as seen.
    const turned = [line('A', 100, 0, 100, 500), line('1', 0, 100, 400, 100)]
    expect(gridLabels(turned, 90)).toEqual({ vertical: ['1'], horizontal: ['A'] })
    expect(gridLabels(turned, 0)).toEqual({ vertical: ['A'], horizontal: ['1'] })
  })

  it('leaves out curved, secondary and diagonal lines', () => {
    const odd = [line('C', 0, 0, 100, 100), line('D', 50, 0, 50, 500, { secondary: true }), line('E', 70, 0, 70, 500, { arc: { cx: 0, cy: 0, r: 5, a0: 0, a1: 1 } })]
    expect(gridLabels(odd, 0)).toEqual({ vertical: [], horizontal: [] })
  })
})

describe('gridLabels', () => {
  it('lists each direction in natural order, once', () => {
    const more = [...GRIDS, line('10', 0, 900, 400, 900), line('A', 100, 600, 100, 700)]
    expect(gridLabels(more, 0)).toEqual({ vertical: ['A', 'B'], horizontal: ['1', '2', '10'] })
  })
})

describe('distanceFromNearest', () => {
  it('says how far a new grid line would be from the nearest grid of its direction', () => {
    expect(distanceFromNearest([130, 0], 'vertical', GRIDS, 0, RATIO)).toEqual({ label: 'A', text: `3'-4"` })
    expect(distanceFromNearest([0, 430], 'horizontal', GRIDS, 0, RATIO)?.label).toBe('2')
    expect(distanceFromNearest([130, 0], 'vertical', [], 0, RATIO)).toBeNull()
  })

  it('rounds as the grid form does, by the scale of the drawing', () => {
    // 40 points are 53.33" at 1/8" = 1'-0", and 26.67" at 1/4" = 1'-0"
    expect(distanceFromNearest([140, 0], 'vertical', GRIDS, 0, 96)?.text).toBe(`4'-5 3/8"`)
    expect(distanceFromNearest([140, 0], 'vertical', GRIDS, 0, 48)?.text).toBe(`2'-2 11/16"`)
  })

  it('passes over a grid the page does not draw, though members are still placed by it', () => {
    const grids = [...GRIDS, line('AA', 140, 0, 140, 500, { absent: true })]
    expect(distanceFromNearest([130, 0], 'vertical', grids, 0, RATIO)?.label).toBe('A')
    expect(refsAt([130, 90], grids, 0, RATIO).grid_x).toBe('AA')
  })
})
