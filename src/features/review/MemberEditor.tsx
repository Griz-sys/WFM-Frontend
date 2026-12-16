import { useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent } from 'react'

import { toApiError } from '../../api/errors'
import { editMember, memberHistory, restoreMember, reviewMember, type MemberChanges } from '../../api/members'
import type { ExtractedMember, GridPointInput, GridRef, Rotation } from '../../api/types'
import { Button } from '../../components/ui/Button'
import { FormAlert, SelectField, TextField } from '../../components/ui/Field'
import { Icon } from '../../components/ui/Icon'
import { IconButton } from '../../components/ui/IconButton'
import { StatusBadge } from '../../components/ui/StatusBadge'
import { NO_ERRORS, toFormErrors, type FormErrors } from '../../lib/formErrors'
import { formatKg, formatLb } from '../abm/format'
import { countedElsewhere, isColumnMember, lengthNote, MATCH_LABELS, memberState } from '../viewer/memberAppearance'
import { MEMBER_TYPES } from './memberTypes'
import { MEMBER_CHANGE } from './useMemberCache'

interface MemberEditorProps {
  member: ExtractedMember
  index: number
  canEdit: boolean
  locked: boolean
  onSaved: (member: ExtractedMember) => void
  /** Delete: the member leaves the page and the ABM. Given: a Delete button is shown. */
  onDeleted?: (member: ExtractedMember) => void
  onStale: () => void
  onClose: () => void
  /** Shown after the section in the title (default "member N"). */
  subtitle?: string
  /** The grids a start or end can be placed by (labels), when the page has grids and a scale. */
  grids?: { vertical: string[]; horizontal: string[] }
  /** The width of the line the member is drawn with (points), and how to pick every member drawn so. */
  thickness?: number | null
  onPickThickness?: (width: number) => void
}

/** The type choices, keeping any other type already recorded (e.g. typed through the API). */
function typeOptions(current: string) {
  return MEMBER_TYPES.some((t) => t.value === current) ? MEMBER_TYPES : [...MEMBER_TYPES, { value: current, label: current }]
}

/** A column whose length (its storey height) is still to come from the page levels. */
const awaitingHeight = (member: ExtractedMember) => isColumnMember(member) && member.length_mm == null && !countedElsewhere(member)

/** How the current length was obtained, in words. */
function lengthHint(member: ExtractedMember): string | undefined {
  if (awaitingHeight(member)) {
    return "A column's length is its storey height: filled in from the page levels once this page has its level set (Page tab) and is added to the project. Type a length only to override it."
  }
  const mm = member.length_mm ? `${Number(member.length_mm).toLocaleString()} mm` : ''
  if (member.origin === 'manual' || member.is_corrected) return mm || 'No length entered'
  if (member.length_mm == null) return lengthNote(member) ?? 'Not measured by the extraction'
  const note = lengthNote(member)
  return `${mm} · measured centre-to-centre of supports${note ? ` · ${note.toLowerCase()}` : ''}`
}

const ACTION_LABELS: Record<string, string> = {
  created: 'Added manually',
  edited: 'Corrected',
  reviewed: 'Review decision',
  restored: 'Restored original',
}

function describe(values: Record<string, unknown>): string {
  // A moved line (its ends dragged on the drawing) is said, not listed as page points.
  return Object.entries(values)
    .filter(([k]) => k !== 'geometry')
    .map(([k, v]) => `${k.replace('_mm', '').replace('_', ' ')}: ${v ?? '—'}`)
    .join(', ')
}

/** What the form holds as text; the rotation can be cleared (''), which the member's own never is. */
interface MemberForm {
  designation: string
  mark: string
  member_type: string
  length: string
  quantity: string
  studs: string
  camber: string
  rotation: Rotation
  reason: string
}

interface PointForm {
  grid_x: string
  offset_x: string
  grid_y: string
  offset_y: string
}

const pointOf = (ref: GridRef | null | undefined): PointForm => ({
  grid_x: ref?.grid_x ?? '',
  offset_x: ref?.offset_x ?? '',
  grid_y: ref?.grid_y ?? '',
  offset_y: ref?.offset_y ?? '',
})
const samePoint = (a: PointForm, b: PointForm) => a.grid_x === b.grid_x && a.offset_x === b.offset_x && a.grid_y === b.grid_y && a.offset_y === b.offset_y
const toInput = (p: PointForm): GridPointInput => ({ grid_x: p.grid_x, offset_x: p.offset_x || '0', grid_y: p.grid_y, offset_y: p.offset_y || '0' })

/** One member: correct it, or delete it. Saving it clears its flag; a member counts unless it needs a look. */
export function MemberEditor({ member, index, canEdit, locked, onSaved, onDeleted, onStale, onClose, subtitle, grids, thickness, onPickThickness }: MemberEditorProps) {
  const original = member.original as { designation?: string; length_mm?: number | null; quantity?: number }
  const isColumn = isColumnMember(member)
  const startRef = pointOf(member.grid_refs?.start)
  const endRef = pointOf(member.grid_refs?.end)
  // Opening the editor moves focus to it, so a keyboard or screen reader user is not left on the row.
  const heading = useRef<HTMLHeadingElement | null>(null)
  useEffect(() => heading.current?.focus({ preventScroll: true }), [])
  const [form, setForm] = useState<MemberForm>({
    designation: member.designation,
    mark: member.mark,
    member_type: member.member_type,
    length: member.length_display,
    quantity: String(member.quantity),
    studs: member.studs_text,
    camber: member.camber_display,
    rotation: member.rotation,
    reason: '',
  })
  const [start, setStart] = useState<PointForm>(startRef)
  const [end, setEnd] = useState<PointForm>(endRef)
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const [showHistory, setShowHistory] = useState(false)
  const [statusNote, setStatusNote] = useState<string | null>(null)
  const editable = canEdit && !locked
  const placeable = member.grid_refs != null
  const state = memberState(member)

  const handle = (error: unknown) => {
    setErrors(toFormErrors(error))
    if (toApiError(error).code === 'stale_version') onStale()
  }
  const done = (saved: ExtractedMember, message?: string) => {
    setErrors(NO_ERRORS)
    setForm((f) => ({ ...f, reason: '', length: saved.length_display, designation: saved.designation, studs: saved.studs_text, camber: saved.camber_display, rotation: saved.rotation }))
    setStart(pointOf(saved.grid_refs?.start))
    setEnd(pointOf(saved.grid_refs?.end))
    onSaved(saved)
    if (message) setStatusNote(message)
  }

  const save = useMutation({
    mutationKey: MEMBER_CHANGE,
    mutationFn: (changes: MemberChanges) => editMember(member.id, member.version, changes, form.reason),
    meta: { suppressErrorToast: true },
    onSuccess: (saved) => done(saved, 'Saved'),
    onError: handle,
  })
  const remove = useMutation({
    mutationKey: MEMBER_CHANGE,
    mutationFn: () => reviewMember(member.id, member.version, 'rejected', form.reason),
    meta: { suppressErrorToast: true },
    onSuccess: (saved) => onDeleted?.(saved),
    onError: handle,
  })
  const restore = useMutation({
    mutationKey: MEMBER_CHANGE,
    mutationFn: () => restoreMember(member.id, member.version),
    meta: { suppressErrorToast: true },
    onSuccess: (saved) => {
      setForm((f) => ({ ...f, designation: saved.designation, mark: saved.mark, member_type: saved.member_type, length: saved.length_display, quantity: String(saved.quantity) }))
      done(saved, 'Original values restored')
    },
    onError: handle,
  })
  const history = useQuery({
    queryKey: ['member', member.id, 'history', member.version],
    queryFn: () => memberHistory(member.id),
    enabled: showHistory,
  })
  const busy = save.isPending || remove.isPending || restore.isPending

  function submit(event: FormEvent) {
    event.preventDefault()
    const quantity = Number(form.quantity)
    if (!Number.isInteger(quantity) || quantity < 1) {
      return setErrors({ fields: { quantity: ['Enter a whole number of 1 or more.'] }, form: null })
    }
    // Saving with nothing changed still saves: it is how a person says the member is right.
    const changes: MemberChanges = {}
    if (form.designation.trim().toUpperCase().replace(/\s+/g, '') !== member.designation) changes.designation = form.designation
    if (form.mark !== member.mark) changes.mark = form.mark
    if (form.member_type !== member.member_type) changes.member_type = form.member_type
    if (form.length.trim() !== member.length_display) changes.length = form.length
    if (quantity !== member.quantity) changes.quantity = quantity
    if (form.studs.trim() !== member.studs_text) changes.studs = form.studs.trim()
    if (form.camber.trim() !== member.camber_display) changes.camber = form.camber.trim()
    if (form.rotation !== member.rotation) changes.rotation = form.rotation
    if (placeable && !samePoint(start, startRef)) changes.start = toInput(start)
    if (placeable && !isColumn && !samePoint(end, endRef)) changes.end = toInput(end)
    save.mutate(changes)
  }

  const set = (field: keyof typeof form) => (e: { target: { value: string } }) => {
    setStatusNote(null)
    setForm((f) => ({ ...f, [field]: e.target.value }))
  }
  const gridOptions = (labels: string[] | undefined, current: string) => [
    ...(current && !labels?.includes(current) ? [{ value: current, label: current }] : []),
    ...(labels ?? []).map((l) => ({ value: l, label: l })),
  ]
  const pointFields = (title: string, value: PointForm, onChange: (next: PointForm) => void, prefix: string) => (
    <fieldset className="member-editor__group" disabled={!editable || busy}>
      <legend>{title}</legend>
      <div className="member-editor__pair">
        <SelectField label={`${prefix} grid X`} value={value.grid_x} onChange={(e) => onChange({ ...value, grid_x: e.target.value })} error={errors.fields[prefix === 'End' ? 'end' : 'start']} options={gridOptions(grids?.vertical, value.grid_x)} />
        <TextField label={`${prefix} offset X`} value={value.offset_x} onChange={(e) => onChange({ ...value, offset_x: e.target.value })} placeholder={`e.g. 2'-0"`} />
        <SelectField label={`${prefix} grid Y`} value={value.grid_y} onChange={(e) => onChange({ ...value, grid_y: e.target.value })} options={gridOptions(grids?.horizontal, value.grid_y)} />
        <TextField label={`${prefix} offset Y`} value={value.offset_y} onChange={(e) => onChange({ ...value, offset_y: e.target.value })} placeholder={`e.g. -1'-6"`} />
      </div>
    </fieldset>
  )

  return (
    <section className="member-editor" aria-labelledby="member-editor-title">
      <div className="member-editor__header">
        <Icon name={isColumn ? 'column' : 'beam'} size={20} />
        <h3 id="member-editor-title" ref={heading} tabIndex={-1}>
          {member.designation || 'No section'} <span className="muted">· {subtitle ?? `member ${index}`}</span>
        </h3>
        {state === 'look' ? (
          <StatusBadge tone="warning" label="Needs a look" />
        ) : state === 'manual' ? (
          <StatusBadge tone="info" label={member.origin === 'manual' ? 'Added by hand' : 'Edited by hand'} />
        ) : (
          <StatusBadge tone="success" label="Extracted" />
        )}
        <span className="member-editor__spacer" />
        <IconButton icon="close" small variant="flat" tip="left" label="Close member details" onClick={onClose} />
      </div>
      {member.needs_look && (
        <div className="warnbox" role="note">
          <Icon name="warn" size={18} />
          <ul>
            {member.look_reasons.length ? member.look_reasons.map((r) => <li key={r.code}>{r.message}</li>) : <li>This member needs a look.</li>}
            <li>Fill it in and save, or delete the member if it is not steel.</li>
          </ul>
        </div>
      )}
      <p className="member-editor__meta muted">
        {member.origin === 'manual' ? 'Added manually' : `Detected as ${original.designation ?? '—'}, ${Math.round(member.confidence * 100)}% confidence`}
      </p>
      <p className="member-editor__section">
        {member.section ? (
          <>
            <strong>{member.section.designation}</strong> · {Number(member.section.weight_lb_per_ft)} lb/ft ({Number(member.section.weight_kg_per_m)} kg/m)
            <br />
            {member.weight ? (
              <>
                Weight: <strong>{formatLb(member.weight)}</strong> ({formatKg(member.weight)})
                {member.quantity > 1 && <span className="muted"> for {member.quantity}</span>}
              </>
            ) : awaitingHeight(member) ? (
              <span className="muted">Weight: once its height is known</span>
            ) : (
              <span className="muted">Weight: needs a length</span>
            )}
          </>
        ) : (
          <span className="field__error">{MATCH_LABELS[member.match_status]}</span>
        )}
      </p>
      {locked && <p className="notice notice--compact">This page’s review is complete. Reopen the review to change members.</p>}
      <FormAlert message={errors.form} />
      {statusNote && (
        <p className="member-editor__note" role="status">
          {statusNote}
        </p>
      )}

      <form onSubmit={submit} noValidate>
        <fieldset disabled={!editable || busy} className="member-editor__fields">
          <legend className="visually-hidden">Member values</legend>
          <TextField label="Section" value={form.designation} onChange={set('designation')} error={errors.fields.designation} autoCapitalize="characters" spellCheck={false} placeholder="e.g. HSS6X6X1/4" />
          <TextField label="Mark" value={form.mark} onChange={set('mark')} error={errors.fields.mark} placeholder="e.g. B12" />
          <SelectField label="Type" value={form.member_type} onChange={set('member_type')} error={errors.fields.member_type} options={typeOptions(member.member_type)} />
          <TextField label="Quantity" inputMode="numeric" value={form.quantity} onChange={set('quantity')} error={errors.fields.quantity} />
        </fieldset>
        {placeable && pointFields(isColumn ? 'Position' : 'Start', start, setStart, isColumn ? 'Position' : 'Start')}
        {placeable && !isColumn && pointFields('End', end, setEnd, 'End')}
        <fieldset disabled={!editable || busy} className="member-editor__fields">
          <div className="member-editor__wide">
            <TextField
              label="Length"
              value={form.length}
              onChange={set('length')}
              error={errors.fields.length}
              placeholder={awaitingHeight(member) ? 'From levels' : 'e.g. 24\'-3" or 7391 mm'}
              hint={lengthHint(member)}
            />
          </div>
          {isColumn && (
            <div className="member-editor__wide">
              <span className="field__label" id="rotation-label">
                Rotation
              </span>
              <div className="pills" role="group" aria-labelledby="rotation-label">
                {(
                  [
                    ['T', 'Top'],
                    ['B', 'Back'],
                  ] as const
                ).map(([value, label]) => (
                  <button key={value} type="button" aria-pressed={form.rotation === value} onClick={() => setForm((f) => ({ ...f, rotation: f.rotation === value ? '' : value }))}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <TextField label="Studs" value={form.studs} onChange={set('studs')} error={errors.fields.studs} placeholder="e.g. 44 or 36, 4, 4" hint="Shear studs, as printed in brackets after the label" />
          <TextField label="Camber" value={form.camber} onChange={set('camber')} error={errors.fields.camber} placeholder={'e.g. 3/4" or 1 1/2"'} hint="In inches, as printed after C=" />
          <TextField label="Reason / note" value={form.reason} onChange={set('reason')} error={errors.fields.reason} hint="Optional. Saved in the history." />
        </fieldset>
        {thickness != null && (
          <div className="member-editor__thickness">
            <span className="field__label">Line thickness</span>
            <div className="member-editor__sample">
              <span style={{ borderTopWidth: Math.max(1, Math.min(8, thickness * 3)) }} aria-hidden="true" />
              <b>{Number(thickness.toFixed(2))} pt</b>
            </div>
            {onPickThickness && (
              <Button onClick={() => onPickThickness(thickness)}>
                <Icon name="thickness" size={16} />
                Pick all drawn at {Number(thickness.toFixed(2))} pt
              </Button>
            )}
          </div>
        )}
        <div className="member-editor__foot">
          {editable && onDeleted && <IconButton icon="trash" variant="danger" tip="up" label="Delete member" disabled={busy} onClick={() => remove.mutate()} />}
          <span className="member-editor__spacer" />
          {editable && member.is_corrected && member.origin === 'automated' && (
            <Button onClick={() => restore.mutate()} disabled={busy}>
              Restore original
            </Button>
          )}
          <Button onClick={onClose}>Close</Button>
          {editable && (
            <Button type="submit" variant="primary" loading={save.isPending}>
              Save changes
            </Button>
          )}
        </div>
      </form>

      <button type="button" className="link-button" aria-expanded={showHistory} onClick={() => setShowHistory((s) => !s)}>
        {showHistory ? 'Hide history' : 'Show history'}
      </button>
      {showHistory && (
        <ol className="history" aria-label="Member history">
          {history.isPending && <li className="muted">Loading…</li>}
          {history.data?.length === 0 && <li className="muted">No changes yet.</li>}
          {history.data?.map((rev) => (
            <li key={rev.id}>
              <strong>{ACTION_LABELS[rev.action] ?? rev.action}</strong> by {rev.actor} · <time dateTime={rev.created_at}>{new Date(rev.created_at).toLocaleString()}</time>
              {Object.keys(rev.after).length > 0 && (
                <div className="muted">
                  {describe(rev.before) && <>{describe(rev.before)} → </>}
                  {describe(rev.after)}
                  {'geometry' in rev.after && rev.action === 'edited' && <> · ends moved on the drawing</>}
                </div>
              )}
              {rev.reason && <div>“{rev.reason}”</div>}
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
