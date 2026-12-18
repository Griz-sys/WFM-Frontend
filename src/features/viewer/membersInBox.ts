import type { ExtractedMember } from '../../api/types'

type Box = [number, number, number, number]

/** Where a member is on the drawing: its label box's centre, else its line's midpoint. */
function anchor(member: Pick<ExtractedMember, 'label_bbox' | 'geometry'>): [number, number] | null {
  const label = member.label_bbox
  if (label && label.length === 4) return [(label[0]! + label[2]!) / 2, (label[1]! + label[3]!) / 2]
  const [from, to] = member.geometry
  if (from && to) return [(from[0]! + to[0]!) / 2, (from[1]! + to[1]!) / 2]
  return null
}

/** The ids of the members at a place inside the box ([left, bottom, right, top], PDF points). */
export function membersInBox(members: Pick<ExtractedMember, 'id' | 'label_bbox' | 'geometry'>[], box: Box): string[] {
  const [left, bottom, right, top] = box
  return members
    .filter((member) => {
      const at = anchor(member)
      return at !== null && left <= at[0] && at[0] <= right && bottom <= at[1] && at[1] <= top
    })
    .map((member) => member.id)
}
