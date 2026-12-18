import { describe, expect, it } from 'vitest'

import type { GridLine } from '../../api/types'
import { dockGridLabels, MAX_FONT, MIN_FONT, screenGrid, type Point, type ScreenGrid } from './gridLabelDock'
import type { PageViewport } from './pdf'

const VIEW = { x: 0, y: 0, width: 400, height: 300 }

function line(label: string, points: Point[], anchors: Point[], extra: Partial<GridLine> = {}): ScreenGrid {
  return { grid: { label, secondary: false, ...extra } as GridLine, points, anchors }
}

const vertical = (label: string, x: number, bubble: 'top' | 'bottom' | 'none' = 'top') =>
  line(label, [[x, -500], [x, 800]], bubble === 'top' ? [[x, -520]] : bubble === 'bottom' ? [[x, 820]] : [])
const horizontal = (label: string, y: number, bubble: 'left' | 'right') =>
  line(label, [[-600, y], [1000, y]], bubble === 'left' ? [[-620, y]] : [[1020, y]])

describe('dockGridLabels', () => {
  it('labels a line whose bubble is off screen, at the edge nearest the bubble', () => {
    const { labels } = dockGridLabels([vertical('A', 100, 'top'), vertical('B', 300, 'bottom')], VIEW)
    expect(labels.map((l) => [l.grid.label, l.side, l.at])).toEqual([
      ['A', 'top', 100],
      ['B', 'bottom', 300],
    ])
    expect(labels.map((l) => l.row)).toEqual([0, 0])
  })

  it('docks a horizontal line at the left or right edge, at its height', () => {
    const { labels } = dockGridLabels([horizontal('1', 80, 'left'), horizontal('2', 220, 'right')], VIEW)
    expect(labels.map((l) => [l.grid.label, l.side, l.at])).toEqual([
      ['1', 'left', 80],
      ['2', 'right', 220],
    ])
  })

  it('measures the position from the visible part, not from the page', () => {
    const view = { x: 1000, y: 500, width: 400, height: 300 }
    const g = line('A', [[1100, 0], [1100, 2000]], [[1100, -20]])
    expect(dockGridLabels([g], view).labels).toMatchObject([{ side: 'top', at: 100 }])
  })

  it('gives no label while a bubble of the grid is on screen', () => {
    const both = line('A', [[100, -500], [100, 800]], [[100, -520], [100, 150]])
    expect(dockGridLabels([both], VIEW).labels).toEqual([])
  })

  it('gives no label to a line that is not on screen', () => {
    expect(dockGridLabels([vertical('A', 900, 'top'), horizontal('1', 500, 'left')], VIEW).labels).toEqual([])
  })

  it('skips a secondary line, which repeats the real grid', () => {
    const g = line('A', [[100, -500], [100, 800]], [[100, -520]], { secondary: true })
    expect(dockGridLabels([g], VIEW).labels).toEqual([])
  })

  it('docks a slanted line where it leaves the screen towards its bubble', () => {
    const g = line('A', [[50, -100], [250, 500]], [[50, -100]])
    const [label] = dockGridLabels([g], VIEW).labels
    expect(label).toMatchObject({ side: 'top' })
    expect(label?.at).toBeCloseTo(83.3, 0)
  })

  it('docks a curved line where its arc crosses the edge', () => {
    const arc = line('C', [[-50, -100], [100, 150], [250, -100]], [[-60, -110]])
    expect(dockGridLabels([arc], VIEW).labels).toMatchObject([{ side: 'top', at: 10 }])
  })

  it('shows one label where the same grid is drawn twice at the same place', () => {
    const { labels } = dockGridLabels([vertical('A', 100), vertical('A', 101)], VIEW)
    expect(labels).toHaveLength(1)
  })

  describe('size', () => {
    const at = (gap: number) => dockGridLabels([vertical('A', 100), vertical('B', 100 + gap)], VIEW)

    it('grows with the room between labels, up to a limit', () => {
      const tight = at(20).fontSize
      expect(tight).toBeGreaterThan(MIN_FONT)
      expect(tight).toBeLessThan(MAX_FONT)
      expect(at(30).fontSize).toBeGreaterThan(tight)
      expect(at(250).fontSize).toBe(MAX_FONT)
    })

    it('stops shrinking at a readable size and shows a label that does not fit in the next row in', () => {
      const crowded = at(3)
      expect(crowded.fontSize).toBe(MIN_FONT)
      const [a, b] = crowded.labels
      expect(crowded.labels.map((l) => l.grid.label)).toEqual(['A', 'B'])
      expect([a?.row, b?.row]).toEqual([0, 1])
      expect(b!.inset).toBeGreaterThan(a!.inset)
      expect([a?.at, b?.at]).toEqual([100, 103]) // each stays on its own line
    })

    it('shows every crowded label, keeping those in a row apart at the chosen size', () => {
      const grids = Array.from({ length: 12 }, (_, i) => vertical(`G${i}`, 20 + i * 14))
      const { labels, fontSize } = dockGridLabels(grids, VIEW)
      expect(fontSize).toBe(MIN_FONT)
      expect(labels).toHaveLength(grids.length)
      expect(Math.max(...labels.map((l) => l.row))).toBeLessThanOrEqual(1)
      const width = (label: string) => (label.length * 0.62 + 0.8) * fontSize
      for (const row of [0, 1]) {
        const inRow = labels.filter((l) => l.row === row)
        for (let i = 1; i < inRow.length; i++) {
          const [prev, cur] = [inRow[i - 1]!, inRow[i]!]
          expect(cur.at - prev.at).toBeGreaterThanOrEqual((width(prev.grid.label) + width(cur.grid.label)) / 2 - 0.001)
        }
      }
    })

    it('goes back to one row where there is room', () => {
      const rows = dockGridLabels([vertical('A', 100), vertical('B', 300)], VIEW).labels.map((l) => l.row)
      expect(rows).toEqual([0, 0])
    })

    it('gives up on a label only after a few rows', () => {
      const pile = ['A', 'B', 'C', 'D', 'E', 'F'].map((name, i) => vertical(name, 100 + i * 0.2))
      const { labels } = dockGridLabels(pile, VIEW)
      expect(labels.map((l) => l.row)).toEqual([0, 1, 2, 3])
    })

    it('puts a staggered row down the left edge a badge width further in, not a badge height', () => {
      const { labels } = dockGridLabels([horizontal('1', 100, 'left'), horizontal('2', 101, 'left')], VIEW)
      const [first, second] = labels
      expect([first?.row, second?.row]).toEqual([0, 1])
      expect(second!.inset - first!.inset).toBeCloseTo((0.62 + 0.8) * MIN_FONT + 2, 5)
    })

    it('uses the height of a label, not its width, down the left and right edges', () => {
      const rows = (gap: number) => dockGridLabels([horizontal('1', 100, 'left'), horizontal('2', 100 + gap, 'left')], VIEW).fontSize
      expect(rows(16)).toBeCloseTo(10, 5)
      expect(rows(200)).toBe(MAX_FONT)
    })
  })
})

describe('screenGrid', () => {
  const viewport = { convertToViewportPoint: (x: number, y: number) => [x * 2, 1000 - y * 2] } as unknown as PageViewport
  const base = { label: 'A', x1: 10, y1: 20, x2: 10, y2: 400, bubbles: [[10, 410, 9]], secondary: false } as unknown as GridLine

  it('puts the line and its bubbles in layer pixels', () => {
    expect(screenGrid(viewport, base)).toMatchObject({ points: [[20, 960], [20, 200]], anchors: [[20, 180]] })
  })

  it('anchors a grid with no bubble (one a person added) at its first end', () => {
    expect(screenGrid(viewport, { ...base, bubbles: [], person: true }).anchors).toEqual([[20, 960]])
  })

  it('follows an arc instead of its straight ends', () => {
    const arc = { cx: 0, cy: 0, r: 10, a0: 0, a1: Math.PI / 2 }
    const { points } = screenGrid(viewport, { ...base, arc })
    expect(points.length).toBeGreaterThan(2)
    expect(points[0]).toEqual([20, 1000])
  })
})
