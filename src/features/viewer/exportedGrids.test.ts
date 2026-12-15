import { describe, expect, it } from 'vitest'

import type { GridLine, GridSpacing } from '../../api/types'
import { axisKey, axisName, axisRows, notExported, parseExportedGrids, spacingChoices, spacingRows, unmatchedPrinted } from './exportedGrids'

const HEADER = 'index,direction,values,labels,angle_deg,origin_x_mm,origin_y_mm'
const CSV = [HEADER, '0,X,0.0 5791.2 11582.4,1 2 3,,,', '1,Y,0.0 6096.0,A B,,,', '2,A,0.0 914.4,X1 X2,30.0,100.0,200.0', ''].join('\n')

const printed = (grids: string[], valueMm: number, extra: Partial<GridSpacing> = {}) =>
  ({ grids, text: 'printed', value_mm: valueMm, drawn_mm: valueMm, agrees: true, ...extra }) as GridSpacing

const drawn = (label: string, extra: Partial<GridLine> = {}) => ({ label, secondary: false, arc: null, ...extra }) as unknown as GridLine

describe('parsing the grids CSV the export sends', () => {
  it('reads the X, Y and angled rows', () => {
    expect(parseExportedGrids(CSV)).toEqual([
      {
        direction: 'X',
        angleDeg: null,
        lines: [
          { label: '1', positionMm: 0 },
          { label: '2', positionMm: 5791.2 },
          { label: '3', positionMm: 11582.4 },
        ],
      },
      {
        direction: 'Y',
        angleDeg: null,
        lines: [
          { label: 'A', positionMm: 0 },
          { label: 'B', positionMm: 6096 },
        ],
      },
      {
        direction: 'A',
        angleDeg: 30,
        lines: [
          { label: 'X1', positionMm: 0 },
          { label: 'X2', positionMm: 914.4 },
        ],
      },
    ])
  })

  it('gives nothing for an empty file or one with only a header', () => {
    expect(parseExportedGrids('')).toEqual([])
    expect(parseExportedGrids(`${HEADER}\n`)).toEqual([])
  })

  it('reads quoted fields and Windows line endings', () => {
    const csv = `${HEADER}\r\n0,X,"0.0 100.0","W1 W3.2",,,\r\n`
    expect(parseExportedGrids(csv)).toEqual([
      {
        direction: 'X',
        angleDeg: null,
        lines: [
          { label: 'W1', positionMm: 0 },
          { label: 'W3.2', positionMm: 100 },
        ],
      },
    ])
  })

  it('keeps only the labels that have a position when the counts differ', () => {
    const csv = `${HEADER}\n0,X,0.0 100.0,1 2 3,,,\n`
    expect(parseExportedGrids(csv)[0]?.lines.map((l) => l.label)).toEqual(['1', '2'])
  })

  it('leaves out rows of a direction it does not know', () => {
    expect(parseExportedGrids(`${HEADER}\n0,Z,0.0,1,,,\n`)).toEqual([])
  })
})

describe('the rows of one axis', () => {
  const [x] = parseExportedGrids(CSV)

  it('gives each line its distance from the first and from the one before', () => {
    expect(axisRows(x!, null).map((r) => [r.label, r.fromFirstMm, r.spacingMm])).toEqual([
      ['1', 0, null],
      ['2', 5791.2, 5791.2],
      ['3', 11582.4, 5791.2],
    ])
  })

  it('measures from the first line when the positions do not start at zero', () => {
    const [axis] = parseExportedGrids(`${HEADER}\n0,X,1000.0 7096.0,A B,,,\n`)
    expect(axisRows(axis!, null).map((r) => [r.fromFirstMm, r.spacingMm])).toEqual([
      [0, null],
      [6096, 6096],
    ])
  })

  it('puts the printed spacing on the later line of a neighbouring pair, in either order', () => {
    const rows = axisRows(x!, [printed(['2', '1'], 5791.2)])
    expect(rows[0]?.printed).toBeNull()
    expect(rows[1]?.printed).toEqual({ text: 'printed', valueMm: 5791.2, agrees: true, scaled: false, drawnMm: 5791.2 })
    expect(rows[2]?.printed).toBeNull()
  })

  it('says the export differs from what is printed beyond half an inch', () => {
    const near = axisRows(x!, [printed(['1', '2'], 5791.2 + 12)])
    const far = axisRows(x!, [printed(['1', '2'], 5791.2 + 14)])
    expect(near[1]?.printed?.agrees).toBe(true)
    expect(far[1]?.printed?.agrees).toBe(false)
  })

  it('says the export follows the drawing at its scale when the printed value does not fit the drawing', () => {
    // 19'-0" drawn, 16'-5" printed: the backend leaves the printed value out and places the grid by the scale
    const rows = axisRows(x!, [printed(['1', '2'], 5000, { agrees: false, drawn_mm: 5791.2 })])
    expect(rows[1]?.printed).toEqual({ text: 'printed', valueMm: 5000, agrees: false, scaled: true, drawnMm: 5791.2 })
  })

  it('does not call it scaled when the export is not where the drawing is either (a corrected grid table)', () => {
    const rows = axisRows(x!, [printed(['1', '2'], 5000, { agrees: false, drawn_mm: 6500 })])
    expect(rows[1]?.printed).toMatchObject({ agrees: false, scaled: false })
  })

  it('does not call it scaled when the printed value fits the drawing, or was not checked against it', () => {
    expect(axisRows(x!, [printed(['1', '2'], 5000, { agrees: true, drawn_mm: 5791.2 })])[1]?.printed?.scaled).toBe(false)
    expect(axisRows(x!, [printed(['1', '2'], 5000, { agrees: null, drawn_mm: null })])[1]?.printed?.scaled).toBe(false)
  })

  it('ignores a printed spacing between grids that are not neighbours', () => {
    expect(axisRows(x!, [printed(['1', '3'], 11582.4)]).every((r) => r.printed === null)).toBe(true)
  })
})

describe('printed spacings with no row to sit on', () => {
  const axes = parseExportedGrids(CSV)

  it('lists those between grids that are not neighbours in the export', () => {
    const far = printed(['1', '3'], 11582.4)
    const missing = printed(['7', '8'], 3000)
    expect(unmatchedPrinted(axes, [printed(['1', '2'], 5791.2), far, missing])).toEqual([far, missing])
  })

  it('lists none when every one is a neighbouring pair, or none is printed', () => {
    expect(unmatchedPrinted(axes, [printed(['B', 'A'], 6096)])).toEqual([])
    expect(unmatchedPrinted(axes, null)).toEqual([])
  })
})

describe('grids drawn on the page that the export leaves out', () => {
  const axes = parseExportedGrids(CSV)

  it('says why: another line is the real grid, a curve, or something else', () => {
    const grids = [
      drawn('1'),
      drawn('K', { secondary: true }),
      drawn('R', { arc: { cx: 0, cy: 0, r: 5 } as unknown as GridLine['arc'] }),
      drawn('Q'),
    ]
    expect(notExported(grids, axes)).toEqual([
      { label: 'K', reason: 'secondary' },
      { label: 'R', reason: 'arc' },
      { label: 'Q', reason: 'other' },
    ])
  })

  it('counts a label as sent when its real line is, even if a copy of it is secondary', () => {
    expect(notExported([drawn('1'), drawn('1', { secondary: true })], axes)).toEqual([])
  })

  it('lists each label once', () => {
    expect(notExported([drawn('K', { secondary: true }), drawn('K', { secondary: true })], axes)).toHaveLength(1)
  })

  it('has nothing to say without grids', () => {
    expect(notExported(null, axes)).toEqual([])
  })
})

describe('every spacing at once', () => {
  const axes = parseExportedGrids(CSV)

  it('lists each neighbouring pair of every direction, the first line of an axis having none', () => {
    expect(spacingRows(axes, null).map((r) => [r.axis, r.from, r.to, r.spacingMm])).toEqual([
      ['X', '1', '2', 5791.2],
      ['X', '2', '3', 5791.2],
      ['Y', 'A', 'B', 6096],
      ['Angled 30°', 'X1', 'X2', 914.4],
    ])
  })

  it('carries the printed spacing of a pair', () => {
    const rows = spacingRows(axes, [printed(['3', '2'], 5000)])
    expect(rows[1]?.printed).toEqual({ text: 'printed', valueMm: 5000, agrees: false, scaled: false, drawnMm: 5000 })
    expect(rows[0]?.printed).toBeNull()
  })

  it('has none when there are no grids', () => {
    expect(spacingRows([], null)).toEqual([])
  })
})

describe('naming the directions', () => {
  const [x, y, angled] = parseExportedGrids(CSV)

  it('names an axis for its button and its table', () => {
    expect(axisName(x!)).toBe('X grids')
    expect(axisName(y!)).toBe('Y grids')
    expect(axisName(angled!)).toBe('Angled 30°')
  })

  it('gives each axis its own key, even two angled families', () => {
    const keys = [x!, y!, angled!, { ...angled!, angleDeg: 60 }].map((axis, i) => axisKey(axis, i))
    expect(new Set(keys).size).toBe(4)
  })
})

describe('which value a person can switch a spacing to', () => {
  const match = (agrees: boolean, drawnMm: number | null) => ({ text: 'printed', valueMm: 5000, agrees, scaled: false, drawnMm })

  it('offers the printed value on a spacing that follows the drawing', () => {
    expect(spacingChoices(5791.2, match(false, 5791.2))).toEqual({ printed: true, scaled: false })
  })

  it('offers the scaled value on a spacing that follows a printed value the drawing disagrees with', () => {
    expect(spacingChoices(5000, match(true, 5791.2))).toEqual({ printed: false, scaled: true })
  })

  it('offers neither when the printed and drawn values agree, allowing for the inch rounding', () => {
    expect(spacingChoices(5003, match(true, 5020))).toEqual({ printed: false, scaled: false })
  })

  it('offers both when the spacing is neither, and only printed when nothing was measured', () => {
    expect(spacingChoices(6500, match(false, 5791.2))).toEqual({ printed: true, scaled: true })
    expect(spacingChoices(6500, match(false, null))).toEqual({ printed: true, scaled: false })
  })
})
