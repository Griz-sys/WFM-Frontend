import { describe, expect, it } from 'vitest'

import type { GridLine } from '../../api/types'
import { parseExportedGrids } from './exportedGrids'
import { gridHint } from './gridHint'

const grid = (label: string, orientation: GridLine['orientation'], x1: number, y1: number, x2: number, y2: number, extra: Partial<GridLine> = {}): GridLine => ({
  label,
  x1,
  y1,
  x2,
  y2,
  angle: 0,
  orientation,
  drawn: true,
  bubbles: [],
  person: false,
  absent: false,
  secondary: false,
  reference: '',
  distance_text: '',
  ...extra,
})

// 72 points of paper at 1/8" = 1'-0" (ratio 96) is 8'-0".
const grids = [
  grid('1', 'vertical', 36, 0, 36, 500),
  grid('2', 'vertical', 108, 0, 108, 500),
  grid('A', 'horizontal', 0, 50, 500, 50),
]

const csv = ['index,direction,values,labels,angle_deg,origin_x_mm,origin_y_mm', '0,X,0 4150.4,1 2,,,', ''].join('\n')

describe('gridHint', () => {
  it('names the grid, its direction and its distance from the base, from the export when it has the grid', () => {
    const hint = gridHint('2', { grids, rotation: 0, scaleRatio: 96, axes: parseExportedGrids(csv) })
    expect(hint).toEqual({ title: 'Grid 2', detail: 'Vertical · 13\'-7 3/8" from base', note: null })
  })

  it('calls the first grid of its direction the base grid', () => {
    expect(gridHint('1', { grids, rotation: 0, scaleRatio: 96, axes: parseExportedGrids(csv) })?.detail).toBe('Vertical · Base grid')
  })

  it('measures the drawn lines with the page scale when there is no export', () => {
    expect(gridHint('2', { grids, rotation: 0, scaleRatio: 96, axes: [] })?.detail).toBe('Vertical · 8\'-0" from base')
    expect(gridHint('1', { grids, rotation: 0, scaleRatio: 96, axes: [] })?.detail).toBe('Vertical · Base grid')
  })

  it('gives the direction alone when the page has no scale', () => {
    expect(gridHint('2', { grids, rotation: 0, scaleRatio: null, axes: [] })?.detail).toBe('Vertical')
  })

  it('says Horizontal for a horizontal grid', () => {
    expect(gridHint('A', { grids, rotation: 0, scaleRatio: 96, axes: [] })?.detail).toBe('Horizontal · Base grid')
  })

  it('swaps the directions on a turned page, as the sheet is seen', () => {
    expect(gridHint('1', { grids, rotation: 90, scaleRatio: 96, axes: [] })?.detail).toMatch(/^Horizontal/)
    expect(gridHint('A', { grids, rotation: 90, scaleRatio: 96, axes: [] })?.detail).toMatch(/^Vertical/)
  })

  it('gives no distance for an angled or a curved grid that is not in the export', () => {
    const angled = [grid('D1', 'angled', 0, 0, 100, 100), grid('C1', 'arc', 0, 0, 100, 100, { arc: { cx: 0, cy: 0, r: 50, a0: 0, a1: 1.5 } })]
    expect(gridHint('D1', { grids: angled, rotation: 0, scaleRatio: 96, axes: [] })?.detail).toBe('Diagonal')
    expect(gridHint('C1', { grids: angled, rotation: 0, scaleRatio: 96, axes: [] })?.detail).toBe('Curved')
  })

  it('carries the notes the line has on the drawing', () => {
    const stub = [grid('S', 'vertical', 36, 0, 36, 20, { drawn: false })]
    expect(gridHint('S', { grids: stub, rotation: 0, scaleRatio: 96, axes: [] })?.note).toBe('Only a stub is drawn; its position is inferred')
    const carried = [grid('K', 'vertical', 36, 0, 36, 20, { from_page: 3, reference: 'J', distance_text: '10\'-0"' })]
    expect(gridHint('K', { grids: carried, rotation: 0, scaleRatio: 96, axes: [] })?.note).toBe('10\'-0" from J, typed on page 3')
  })

  it('says that an absent grid is not drawn on the plan, not that a stub of it is', () => {
    const absent = [grid('C', 'vertical', 36, 0, 36, 20, { drawn: false, person: true, absent: true, reference: 'B', distance_text: '30\'-0"' })]
    expect(gridHint('C', { grids: absent, rotation: 0, scaleRatio: 96, axes: [] })?.note).toBe('Not drawn on this plan: placed from other plans')
  })

  it('prefers the real grid to a secondary line with the same label', () => {
    const both = [grid('1', 'horizontal', 0, 5, 50, 5, { secondary: true }), ...grids]
    expect(gridHint('1', { grids: both, rotation: 0, scaleRatio: 96, axes: [] })?.detail).toMatch(/^Vertical/)
  })

  it('has nothing for a label that is not on the page', () => {
    expect(gridHint('Z', { grids, rotation: 0, scaleRatio: 96, axes: [] })).toBeNull()
  })
})
