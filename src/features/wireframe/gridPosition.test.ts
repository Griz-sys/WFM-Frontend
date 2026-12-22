import { describe, expect, it } from 'vitest'

import type { WireframeGrid } from '../../api/types'
import { gridPoint, nearestGrid, parseFeetInches, straightGrids } from './gridPosition'

const grid = (label: string, direction: 'x' | 'y', position_mm: string, angle_deg: number | null = null): WireframeGrid => ({
  label,
  direction,
  position_mm,
  angle_deg,
  start_mm: null,
  end_mm: null,
})

const GRIDS = [
  grid('A', 'x', '0.0'),
  grid('B', 'x', '9144.0'), // 30'-0"
  grid('1', 'y', '0.0'),
  grid('2', 'y', '7620.0'), // 25'-0"
  grid('D1', 'x', '100.0', 30), // diagonal: not a straight line to measure from
]

describe('parseFeetInches', () => {
  it.each([
    ["2'-6\"", 762],
    ["2' 6\"", 762],
    ["-2'-6\"", -762],
    ["6\"", 152.4],
    ["1'-0 1/2\"", 317.5],
    ["10'", 3048],
    ["1,410'-1 1/16\"", 429_794.99],
    ['0', 0],
    ['', 0],
    // as the backend's parser reads them: a fraction on its own, words for the units, either quote
    ["30' 3/16\"", 30 * 304.8 + 4.7625],
    ['3/16"', 4.7625],
    ["30'3/16\"", 30 * 304.8 + 4.7625],
    ["30'6\"", 30 * 304.8 + 152.4],
    ["30' 6 1/2\"", 30 * 304.8 + 165.1],
    ['30 ft 6 in', 30 * 304.8 + 152.4],
    ['2 feet', 609.6],
    ['6 inches', 152.4],
    ['30’-6”', 30 * 304.8 + 152.4],
    ["2.5'", 762],
    ['7391 mm', 7391],
    ['7.391 m', 7391],
    ['7391', 7391], // a bare number is mm
    ["+2'-0\"", 609.6],
    ["−2'-0\"", -609.6],
  ])('%s is %s mm', (text, mm) => {
    expect(parseFeetInches(text)).toBeCloseTo(mm, 1)
  })

  it.each(['abc', "2'-x\"", '1/0"', "30' 6", 'mm', '"', "'", '-', '--6"'])('%s is not a length', (text) => {
    expect(parseFeetInches(text)).toBeNull()
  })
})

describe('grid positions', () => {
  it('lists the straight grids of a direction in order, diagonals left out', () => {
    expect(straightGrids(GRIDS, 'x').map((g) => g.label)).toEqual(['A', 'B'])
  })

  it('a grid crossing plus offsets is a point, in feet-inches as the fields take it', () => {
    expect(gridPoint(GRIDS, { label: 'B', offset: "-2'-6\"" }, { label: '2', offset: '0' })).toEqual(["27'-6\"", "25'-0\""])
  })

  it('an unknown grid or offset is said, not guessed', () => {
    expect(gridPoint(GRIDS, { label: 'Z', offset: '0' }, { label: '1', offset: '0' })).toBe('Pick an X grid.')
    expect(gridPoint(GRIDS, { label: 'A', offset: 'abc' }, { label: '1', offset: '0' })).toBe('X offset: type a length like 2\'-6".')
  })

  it('a point is named by its nearest grid and the offset from it', () => {
    expect(nearestGrid(GRIDS, 'x', '8382.0')).toEqual({ label: 'B', offset: "-2'-6\"" })
    expect(nearestGrid(GRIDS, 'y', '0.0')).toEqual({ label: '1', offset: '0' })
    expect(nearestGrid([], 'x', '100')).toEqual({ label: '', offset: '0' })
  })

  describe('a grid at a fractional inch', () => {
    const fractional = [grid('1.6', 'x', '5829.3'), grid('1', 'y', '0.0')] // 19'-1 1/2"

    it('a crossing with no offset keeps the fraction', () => {
      expect(gridPoint(fractional, { label: '1.6', offset: '0' }, { label: '1', offset: '0' })).toEqual(["19'-1 1/2\"", "0'-0\""])
    })

    it('a point on the grid is on it; a quarter inch past it is not', () => {
      expect(nearestGrid(fractional, 'x', '5829.3')).toEqual({ label: '1.6', offset: '0' })
      expect(nearestGrid(fractional, 'x', String(5829.3 + 6.35))).toEqual({ label: '1.6', offset: "0'-0 1/4\"" })
    })
  })
})
