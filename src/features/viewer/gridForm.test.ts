import { describe, expect, it } from 'vitest'

import type { DrawingPage, GridLine } from '../../api/types'
import {
  BLANK_GRID_FORM,
  distanceText,
  initialForm,
  measuredFrom,
  presetDistance,
  referencesFor,
  seenDirection,
  seenOrientation,
  seenSlope,
  slopeBetween,
  withNearestReference,
} from './gridForm'

const grid = (label: string, x1: number, y1: number, x2: number, y2: number, orientation: string) =>
  ({ label, x1, y1, x2, y2, orientation, angle: 0, drawn: true, bubbles: [] }) as unknown as GridLine
/** ``scale_ratio`` 96 is 1/8" = 1'-0": one PDF point is 96/72 real inches. */
const page = (rotation: number, grid_edits = {}, scale_ratio: number | null = 96) =>
  ({ rotation, grid_edits, current_run: { scale_ratio } }) as unknown as DrawingPage

describe('grid dialog on a sheet stored turned (Clwan Up: /Rotate 90)', () => {
  it('shows a PDF-horizontal grid as the vertical line seen on the sheet', () => {
    const l4 = grid('L4', 100, 700, 1400, 700, 'horizontal')
    expect(initialForm(page(90), [l4], 'L4').orientation).toBe('vertical')
    expect(initialForm(page(0), [l4], 'L4').orientation).toBe('horizontal')
  })

  it('turns orientation, slope and side back to PDF terms the same way', () => {
    expect(seenOrientation('vertical', 270)).toBe('horizontal')
    expect(seenOrientation('diagonal', 90)).toBe('diagonal')
    expect(seenSlope(seenSlope(0.5, 90), 90)).toBe(0.5)
    expect(seenSlope(0.5, 90)).toBe(-2)
    // seen horizontal on a page turned 90: "above" is towards PDF x = 0, its "-" side
    expect(seenDirection('+', 'horizontal', 90)).toBe('-')
    expect(seenDirection('+', 'vertical', 90)).toBe('+')
    expect(seenDirection('+', 'vertical', 0)).toBe('+')
  })

  it('reads a picked slope as seen on the sheet', () => {
    // two PDF points along x (PDF-horizontal): upright as seen on a page turned 90
    expect(slopeBetween([0, 0], [10, 0], 90)).toBe('')
    expect(slopeBetween([0, 0], [10, 5], 0)).toBe('0.5')
    expect(slopeBetween([0, 0], [10, 5], 90)).toBe('-2')
  })
})

describe('a new grid opens with the closest grid of its group as reference', () => {
  const v1 = grid('V1', 100, 0, 100, 1000, 'vertical')
  const v2 = grid('V2', 400, 0, 400, 1000, 'vertical')
  const h1 = grid('H1', 0, 100, 1000, 100, 'horizontal')
  const h2 = grid('H2', 0, 400, 1000, 400, 'horizontal')

  it('takes the nearer vertical grid and the scaled distance to it, on its left', () => {
    const form = initialForm(page(0), [v1, v2], null, [310, 500])
    // 90 pt at 1/8" = 1'-0" is 120"
    expect(form).toMatchObject({ orientation: 'vertical', reference: 'V2', distance: `10' 0"`, direction: '-' })
  })

  it('rounds to the 1/8", and puts a grid right of its reference on +', () => {
    // 60 pt is 80"
    expect(initialForm(page(0), [v1, v2], null, [160, 500])).toMatchObject({ reference: 'V1', distance: `6' 8"`, direction: '+' })
    // 40 pt is 53.33": 4'-5 3/8"
    expect(initialForm(page(0), [v1, v2], null, [60, 500])).toMatchObject({ reference: 'V1', distance: `4' 5 3/8"`, direction: '-' })
  })

  it('takes a horizontal form’s nearer horizontal grid: above is +, below is -', () => {
    const ctx = { grids: [h1, h2, v1], editing: null, rotation: 0, scaleRatio: 96 }
    const horizontal = { ...BLANK_GRID_FORM, orientation: 'horizontal' as const }
    expect(withNearestReference(horizontal, { ...ctx, point: [500, 160] })).toMatchObject({ reference: 'H1', distance: `6' 8"`, direction: '+' })
    expect(withNearestReference(horizontal, { ...ctx, point: [500, 60] })).toMatchObject({ reference: 'H1', distance: `4' 5 3/8"`, direction: '-' })
  })

  it('measures along the sheet as seen when the page is stored turned (/Rotate 90)', () => {
    // a PDF-horizontal grid is a vertical line on the sheet; the point is 60 pt to its right
    const form = initialForm(page(90), [h1], null, [500, 160])
    expect(form).toMatchObject({ orientation: 'vertical', reference: 'H1', distance: `6' 8"`, direction: '+' })
  })

  it('leaves the distance empty without a scale, or when it rounds to nothing', () => {
    expect(initialForm(page(0, {}, null), [v1, v2], null, [310, 500])).toMatchObject({ reference: 'V2', distance: '' })
    expect(initialForm(page(0), [v1, v2], null, [100.01, 500])).toMatchObject({ reference: 'V1', distance: '' })
  })

  it('leaves the reference empty when the group has no grid', () => {
    expect(initialForm(page(0), [h1, h2], null, [310, 500])).toMatchObject({ reference: '', distance: '' })
  })

  it('measures a diagonal from the nearest grid of the chosen group, on the side it lies', () => {
    const d1 = grid('D1', 0, 0, 1000, 1000, 'diagonal')
    const d2 = grid('D2', 0, 500, 1000, 1500, 'diagonal')
    const steep = grid('S1', 0, 1000, 1000, 0, 'diagonal')
    const ctx = { grids: [d1, d2, steep], editing: null, rotation: 0, scaleRatio: 96 }
    const diagonal = { ...BLANK_GRID_FORM, orientation: 'diagonal' as const, group: '1' }
    // 200 / √2 = 141.4 pt from D1 (not D2, and not S1, which is another slope): 188.56" is 15'-8 1/2"
    expect(withNearestReference(diagonal, { ...ctx, point: [600, 400] })).toMatchObject({ reference: 'D1', distance: `15' 8 1/2"`, direction: '+' })
    expect(withNearestReference(diagonal, { ...ctx, point: [400, 600] })).toMatchObject({ reference: 'D1', direction: '-' })
    // a new slope has no group to measure within
    expect(withNearestReference({ ...diagonal, group: '' }, { ...ctx, point: [600, 400] })).toMatchObject({ reference: '', distance: '' })
  })

  it('measures from the grid picked, or clears the distance for none', () => {
    const form = { ...BLANK_GRID_FORM, reference: 'V2', distance: `10' 0"`, direction: '-' as const }
    expect(measuredFrom(form, v1, [310, 500], 0, 96)).toMatchObject({ reference: 'V1', distance: `23' 4"`, direction: '+' })
    expect(measuredFrom(form, undefined, [310, 500], 0, 96)).toMatchObject({ reference: '', distance: '' })
  })

  it('measures to the nearest 1/8", keeping a fraction the field takes', () => {
    const form = { ...BLANK_GRID_FORM, reference: 'V2' }
    // 172.125 pt × 96 / 72 = 229.5" = 19'-1 1/2"
    expect(measuredFrom(form, v1, [272.125, 500], 0, 96).distance).toBe(`19' 1 1/2"`)
    // a quarter inch is not rounded away
    expect(measuredFrom(form, v1, [100.1875, 500], 0, 96).distance).toBe(`0' 0 1/4"`)
    // a point on the grid (under 1/16") has no distance
    expect(measuredFrom(form, v1, [100.01, 500], 0, 96).distance).toBe('')
    // 15/16" and a bit more carries into the next inch
    expect(measuredFrom(form, v1, [100 + 0.97 * 0.75, 500], 0, 96).distance).toBe(`0' 1"`)
  })

  it.each([
    [`1/16" = 1'-0"`, 192, 40, `8' 10 5/8"`],
    ['1:100', 100, 40, `4' 7 1/2"`],
    [`1/8" = 1'-0"`, 96, 40, `4' 5 3/8"`],
    [`3/16" = 1'-0"`, 64, 40, `2' 11 9/16"`],
    ['1:50', 50, 30, `1' 8 13/16"`],
    [`1/4" = 1'-0"`, 48, 40, `2' 2 11/16"`],
  ])('rounds by the scale of the drawing: to 1/8", or 1/16" on a larger one (%s)', (_, scaleRatio, points, distance) => {
    expect(measuredFrom(BLANK_GRID_FORM, v1, [100 + points, 500], 0, scaleRatio).distance).toBe(distance)
  })

  it('measures a new horizontal grid from the nearest horizontal one', () => {
    expect(initialForm(page(0), [v1, v2, h1, h2], null, [310, 160], 'horizontal')).toMatchObject({
      orientation: 'horizontal',
      reference: 'H1',
      distance: `6' 8"`,
      direction: '+',
    })
  })

  it('offers the grids of its group, never itself or an arc', () => {
    const arc: GridLine = { ...grid('AR', 0, 0, 10, 10, 'vertical'), arc: { cx: 0, cy: 0, r: 5, a0: 0, a1: 90 } }
    const form = { ...BLANK_GRID_FORM, label: 'V2' }
    expect(referencesFor([v1, v2, h1, arc], form, null, 0).map((g) => g.label)).toEqual(['V1'])
    expect(referencesFor([v1, v2, h1], BLANK_GRID_FORM, 'V1', 0).map((g) => g.label)).toEqual(['V2'])
  })

  it('never measures from a grid the page does not draw', () => {
    const absent: GridLine = { ...grid('AA', 110, 0, 110, 1000, 'vertical'), absent: true }
    expect(referencesFor([v1, v2, absent], BLANK_GRID_FORM, null, 0).map((g) => g.label)).toEqual(['V1', 'V2'])
    expect(withNearestReference(BLANK_GRID_FORM, { grids: [v1, absent], point: [112, 500], editing: null, rotation: 0, scaleRatio: 96 }).reference).toBe('V1')
  })

  it('opens an edited grid measured from the nearest other grid, never from itself', () => {
    // V1 sits at x = 100 and V2 at x = 400: 300 pt is 400" = 33'-4", on V2's left
    expect(initialForm(page(0), [v1, v2], 'V1', [100, 500])).toMatchObject({
      label: 'V1',
      orientation: 'vertical',
      reference: 'V2',
      distance: `33' 4"`,
      direction: '-',
    })
  })

  it('opens an edited grid with no point as it is', () => {
    expect(initialForm(page(0), [v1, v2], 'V1')).toMatchObject({ label: 'V1', reference: '', distance: '' })
  })

  describe('a grid saved with a reference keeps it', () => {
    const record = (reference: string) => ({
      grids: [
        {
          label: 'V1',
          orientation: 'vertical',
          x: 100,
          y: 500,
          slope: null,
          real_angle: null,
          reference,
          distance_text: reference ? `-10' 0"` : '',
          distance_in: reference ? -120 : null,
          base: false,
          replaces: null,
        },
      ],
    })

    it('shows the stored distance and side, not a new measurement', () => {
      expect(initialForm(page(0, record('V2')), [v1, v2], 'V1', [100, 500])).toMatchObject({ reference: 'V2', distance: `10' 0"`, direction: '-' })
    })

    it('measures a saved grid that has no reference', () => {
      expect(initialForm(page(0, record('')), [v1, v2], 'V1', [100, 500])).toMatchObject({ reference: 'V2', distance: `33' 4"`, direction: '-' })
    })
  })

  it('keeps the reference a drawn grid was given on another page', () => {
    const carried = { ...v1, from_page: 3, reference: 'V2', distance_text: `-10' 0"` } as GridLine
    expect(initialForm(page(0), [carried, v2], 'V1', [100, 500])).toMatchObject({ reference: 'V2', distance: `10' 0"` })
  })

  it('opens an edited diagonal in its slope group, measured from the nearest grid of it', () => {
    const d1 = grid('D1', 0, 0, 1000, 1000, 'diagonal')
    const d2 = grid('D2', 0, 500, 1000, 1500, 'diagonal')
    const steep = grid('S1', 0, 1000, 1000, 0, 'diagonal')
    const form = initialForm(page(0), [d1, d2, steep], 'D1', [500, 500])
    // D1 lies on the lower side of D2: not S1, which is another slope
    expect(form).toMatchObject({ orientation: 'diagonal', group: '1', reference: 'D2', direction: '+' })
    expect(form.distance).not.toBe('')
  })
})

describe('a spacing preset from the Grids tab', () => {
  const v1 = grid('V1', 100, 0, 100, 1000, 'vertical')
  const v2 = grid('V2', 400, 0, 400, 1000, 'vertical')

  it('writes a distance as the field takes it', () => {
    expect(distanceText(5003.8)).toBe(`16' 5"`)
    expect(distanceText(5005.3875)).toBe(`16' 5 1/16"`)
  })

  it('measures from the given grid, on the side the drawing shows, by the given distance', () => {
    const form = { ...BLANK_GRID_FORM, label: 'V2' }
    expect(presetDistance(form, [v1, v2], v1, [400, 500], 0, 5003.8)).toMatchObject({ reference: 'V1', distance: `16' 5"`, direction: '+' })
    expect(presetDistance(form, [v1, v2], v2, [100, 500], 0, 5003.8)).toMatchObject({ reference: 'V2', direction: '-' })
  })

  it('chooses the diagonal group of the reference, so it is listed', () => {
    const d1 = grid('D1', 0, 0, 100, 100, 'diagonal')
    const d2 = grid('D2', 200, 0, 300, 100, 'diagonal')
    const form = { ...BLANK_GRID_FORM, label: 'D2', orientation: 'diagonal' as const, slope: '1' }
    expect(presetDistance(form, [d1, d2], d1, [250, 50], 0, 5003.8)).toMatchObject({ group: '1', reference: 'D1', distance: `16' 5"` })
  })

  it('leaves the form as it was when the reference line is not on the drawing', () => {
    expect(presetDistance(BLANK_GRID_FORM, [v1], undefined, [400, 500], 0, 5003.8)).toEqual(BLANK_GRID_FORM)
  })
})
