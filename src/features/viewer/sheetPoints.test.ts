import { describe, expect, it } from 'vitest'

import type { ExtractedMember } from '../../api/types'
import { middleOf, nearestGridPointOf } from './sheetPoints'

const member = (over: Partial<ExtractedMember>) => ({ label_bbox: null, geometry: [], ...over }) as ExtractedMember

describe('middleOf', () => {
  it('is the middle of the label when there is one', () => {
    expect(middleOf(member({ label_bbox: [0, 0, 10, 20] }))).toEqual([5, 10])
  })
  it('is the middle of a beam, else the point of a column', () => {
    expect(middleOf(member({ geometry: [[0, 0], [10, 4]] }))).toEqual([5, 2])
    expect(middleOf(member({ geometry: [[7, 8]] }))).toEqual([7, 8])
  })
  it('is nothing for a member with no place on the sheet', () => {
    expect(middleOf(member({}))).toBeNull()
  })
})

describe('nearestGridPointOf', () => {
  const points = [
    { x: 0, y: 0, label: 'A/1' },
    { x: 100, y: 0, label: 'A/2' },
  ]
  it('snaps to the closest crossing within reach', () => {
    expect(nearestGridPointOf(points, [95, 3])?.label).toBe('A/2')
  })
  it('does not snap to a crossing out of reach, or when the page has none', () => {
    expect(nearestGridPointOf(points, [50, 50])).toBeNull()
    expect(nearestGridPointOf(null, [0, 0])).toBeNull()
  })
})
