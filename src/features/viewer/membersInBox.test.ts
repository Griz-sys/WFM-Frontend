import { describe, expect, it } from 'vitest'

import { membersInBox } from './membersInBox'

const member = (id: string, label_bbox: number[] | null, geometry: number[][] = []) => ({ id, label_bbox, geometry })

describe('membersInBox', () => {
  const box: [number, number, number, number] = [100, 90, 200, 120]

  it('takes a member whose label box centre is inside the box', () => {
    const members = [member('in', [110, 100, 150, 110]), member('out', [300, 100, 340, 110])]
    expect(membersInBox(members, box)).toEqual(['in'])
  })

  it('leaves out a member whose label box only touches the box', () => {
    // centre (205, 105) is outside, although the label's left edge is inside
    expect(membersInBox([member('edge', [180, 100, 230, 110])], box)).toEqual([])
  })

  it('uses the midpoint of the line when the member has no label box', () => {
    const inside = member('line-in', null, [[120, 100], [180, 100]])
    const outside = member('line-out', null, [[320, 100], [380, 100]])
    expect(membersInBox([inside, outside], box)).toEqual(['line-in'])
  })

  it('prefers the label box over the line', () => {
    // the line crosses the box but its label is far away
    expect(membersInBox([member('far-label', [500, 100, 540, 110], [[100, 100], [200, 100]])], box)).toEqual([])
  })

  it('skips a member with neither a label box nor a line', () => {
    expect(membersInBox([member('nowhere', null)], box)).toEqual([])
  })

  it('counts a centre on the box edge as inside', () => {
    expect(membersInBox([member('on-edge', [90, 100, 110, 110])], box)).toEqual(['on-edge'])
  })
})
