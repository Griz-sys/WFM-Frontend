import type { MemberChanges } from '../../api/members'
import type { PageGridEdits, RemovedInBox } from '../../api/processing'
import type { ExtractedMember, ReviewStatus } from '../../api/types'
import { REVIEW_STATUS } from '../review/reviewStatus'
import { memberName } from './memberAppearance'

/** What a person can change on a member, with lengths as numbers so "7391" equals "7391.0". */
interface MemberValues {
  designation: string
  mark: string
  member_type: string
  length_mm: number | null
  quantity: number
  studs_text: string
  camber_mm: number | null
  geometry: number[][]
  label_bbox: number[] | null
  review_status: ReviewStatus
}

interface MemberChange {
  id: string
  name: string
  /** The changed values as the step left them. */
  left: Partial<MemberValues>
  /** The same values as reversing the step puts them back. */
  target: Partial<MemberValues>
  /** Whether the page levels managed the length on each side (a column's storey height). */
  fromLevels: { left: boolean; target: boolean }
}

export interface MemberStep {
  kind: 'members'
  label: string
  members: MemberChange[]
  /** Set when the step added its member, which can be rejected but not deleted. */
  added?: boolean
}

export interface BoxTake {
  columns: boolean
  members: boolean
  grids: boolean
}

/** A change on the page that can be reversed. Reversing one gives its ``opposite``, so undo and
 *  redo are the same operation on two stacks. */
export type PageStep =
  | MemberStep
  /** ``edits``: the page's grid edits to put back. */
  | { kind: 'grids'; label: string; edits: PageGridEdits }
  /** ``removed``: the columns are off the page now, and reversing brings them back. */
  | { kind: 'columns'; label: string; points: [number, number][]; removed: boolean }
  /** ``removed``: what the box took off the page, or null once it was brought back. */
  | { kind: 'box'; label: string; box: [number, number, number, number]; take: BoxTake; removed: RemovedInBox | null }

/** Thrown when a step can never be reversed, with the reason to show. */
export class CannotReverse extends Error {}

const FIELDS = ['designation', 'mark', 'member_type', 'length_mm', 'quantity', 'studs_text', 'camber_mm', 'geometry', 'label_bbox', 'review_status'] as const
const FROM_LEVELS = 'length_from_levels'
const MM_PER_INCH = 25.4
/** The most members the bulk endpoint takes in one request. */
const BULK_LIMIT = 500

const toNumber = (value: string | null) => (value == null ? null : Number(value))

const valuesOf = (m: ExtractedMember): MemberValues => ({
  designation: m.designation,
  mark: m.mark,
  member_type: m.member_type,
  length_mm: toNumber(m.length_mm),
  quantity: m.quantity,
  studs_text: m.studs_text,
  camber_mm: toNumber(m.camber_mm),
  geometry: m.geometry,
  label_bbox: m.label_bbox,
  review_status: m.review_status,
})

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function pick(values: MemberValues, fields: readonly (keyof MemberValues)[]): Partial<MemberValues> {
  return Object.fromEntries(fields.map((f) => [f, values[f]]))
}

function describe(changes: MemberChange[]): string {
  const changed = new Set(changes.flatMap((c) => Object.keys(c.left)))
  const statuses = new Set(changes.map((c) => c.left.review_status))
  const [status] = statuses
  let what = 'edited'
  if (changed.size === 1 && status && statuses.size === 1) what = `marked ${REVIEW_STATUS[status].label.toLowerCase()}`
  else if (changed.size === 1 && changed.has('label_bbox')) what = 'label boxed'
  else if (changed.has('geometry') && changes.every((c) => c.target.geometry?.length === 0)) what = 'ends picked'
  else if (changed.size === 2 && changed.has('geometry')) what = 'end moved' // the line and its length
  return `${changes.length === 1 ? changes[0]!.name : `${changes.length} members`} ${what}`
}

/** The step that changed members ``before`` into ``after`` (matched by id), or null when none of
 *  their values changed. */
export function memberStep(before: ExtractedMember[], after: ExtractedMember[]): MemberStep | null {
  const earlier = new Map(before.map((m) => [m.id, m]))
  const members = after.flatMap((m): MemberChange[] => {
    const was = earlier.get(m.id)
    if (!was) return []
    const [left, target] = [valuesOf(m), valuesOf(was)]
    // a line sent without a length is measured again at the page's scale
    const fields = FIELDS.filter((f) => !same(left[f], target[f]) || (f === 'length_mm' && !same(left.geometry, target.geometry)))
    if (!fields.length) return []
    return [
      {
        id: m.id,
        name: memberName(m),
        left: pick(left, fields),
        target: pick(target, fields),
        fromLevels: { left: m.warnings.includes(FROM_LEVELS), target: was.warnings.includes(FROM_LEVELS) },
      },
    ]
  })
  return members.length ? { kind: 'members', label: describe(members), members } : null
}

/** The step that added ``m``. Reversing it rejects the member. */
export function addedStep(m: ExtractedMember): MemberStep {
  return {
    kind: 'members',
    label: `${memberName(m)} added`,
    added: true,
    members: [
      {
        id: m.id,
        name: memberName(m),
        left: { review_status: m.review_status },
        target: { review_status: 'rejected' },
        fromLevels: { left: false, target: false },
      },
    ],
  }
}

/** The step that does a reversed member step again. */
export function opposite(step: MemberStep): MemberStep {
  return {
    ...step,
    members: step.members.map((c) => ({
      ...c,
      left: c.target,
      target: c.left,
      fromLevels: { left: c.fromLevels.target, target: c.fromLevels.left },
    })),
  }
}

/** Members that get the same values back, saved together. */
export interface ReversalGroup {
  members: { id: string; version: number }[]
  changes: MemberChanges
  status: ReviewStatus | undefined
  /** The bulk endpoint takes no mark, line or label box, so these are saved one by one. */
  single: boolean
}

/** The values as the API takes them, exact to the stored 0.1 mm. */
function toChanges(values: Partial<MemberValues>): MemberChanges {
  const changes: MemberChanges = {}
  if (values.designation !== undefined) changes.designation = values.designation
  if (values.mark !== undefined) changes.mark = values.mark
  if (values.member_type !== undefined) changes.member_type = values.member_type
  if (values.length_mm !== undefined) changes.length = values.length_mm === null ? '' : `${values.length_mm} mm`
  if (values.quantity !== undefined) changes.quantity = values.quantity
  if (values.studs_text !== undefined) changes.studs = values.studs_text
  if (values.camber_mm !== undefined) changes.camber = values.camber_mm === null ? '' : (values.camber_mm / MM_PER_INCH).toFixed(5)
  if (values.geometry !== undefined) changes.geometry = values.geometry
  if (values.label_bbox !== undefined) changes.label_bbox = values.label_bbox
  return changes
}

/** The saves that reverse ``step`` on the members as ``listed`` now. Values already put back are
 *  left out, so a reversal that failed half-way can be tried again. Throws ``CannotReverse`` when
 *  a value was changed since, or cannot be put back through the API. */
export function planReversal(step: MemberStep, listed: ExtractedMember[]): { groups: ReversalGroup[]; note?: string } {
  const now = new Map(listed.map((m) => [m.id, m]))
  const groups = new Map<string, ReversalGroup[]>()
  let offLevels = false
  for (const change of step.members) {
    const m = now.get(change.id)
    if (!m) throw new CannotReverse(`${change.name} is no longer on this page.`)
    const current = valuesOf(m)
    const fields = FIELDS.filter((f) => f in change.target)
    if (fields.some((f) => !same(current[f], change.left[f]) && !same(current[f], change.target[f])))
      throw new CannotReverse(`${change.name} was changed since, so its newer values are kept.`)
    const open = fields.filter((f) => !same(current[f], change.target[f]))
    if (!open.length) continue
    if (open.includes('designation') && !change.target.designation)
      throw new CannotReverse(`${change.name} had no size before, and a section cannot be blank again. Edit it to correct the section.`)
    if (open.includes('geometry') && change.target.geometry?.length === 0)
      throw new CannotReverse(`${change.name} had no line before, and a line cannot be taken away. Use Restore as added to remove it.`)
    if (open.includes('geometry') && !open.includes('length_mm')) open.push('length_mm')
    const values = pick({ ...current, ...change.target }, open)
    if (change.fromLevels.target && values.length_mm != null) offLevels = true

    const changes = toChanges(values)
    const key = JSON.stringify([changes, values.review_status])
    const batches = groups.get(key) ?? []
    let batch = batches.at(-1)
    if (!batch || batch.members.length === BULK_LIMIT) {
      batch = { members: [], changes, status: values.review_status, single: 'mark' in changes || 'geometry' in changes || 'label_bbox' in changes }
      groups.set(key, [...batches, batch])
    }
    batch.members.push({ id: m.id, version: m.version })
  }
  return {
    groups: [...groups.values()].flat(),
    ...(offLevels ? { note: 'Its height no longer follows the page levels: it is kept as a typed length.' } : {}),
  }
}
