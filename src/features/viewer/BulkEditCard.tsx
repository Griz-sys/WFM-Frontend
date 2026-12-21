import { useMutation } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

import { toApiError } from '../../api/errors'
import { reviewMembers, type MemberChanges } from '../../api/members'
import type { ExtractedMember, Rotation } from '../../api/types'
import { Button } from '../../components/ui/Button'
import { FormAlert, SelectField, TextField } from '../../components/ui/Field'
import { Pills } from '../../components/ui/Pills'
import { NO_ERRORS, toFormErrors, type FormErrors } from '../../lib/formErrors'
import { MEMBER_TYPES } from '../review/memberTypes'
import { MEMBER_CHANGE } from '../review/useMemberCache'
import { isColumnMember } from './memberAppearance'

type Kind = 'beam' | 'column'

const nounOf = (kind: Kind, count: number) => `${count} ${kind}${count === 1 ? '' : 's'}`

/** What a field shows while empty: the value every member has, or "Mixed" where they differ. */
function placeholderOf(members: ExtractedMember[], value: (m: ExtractedMember) => string): string {
  const first = value(members[0]!)
  return members.every((m) => value(m) === first) ? first : 'Mixed'
}

/** Change the same fields on the picked beams, or on the picked columns, at once. A beam and a
 *  column take different fields, so each kind has its own form; with both picked, a switch picks
 *  which one is edited. Only the fields that are filled in change. */
export function BulkEditCard({
  pageId,
  members,
  kind,
  onSaved,
  onClose,
}: {
  pageId: string
  members: ExtractedMember[]
  /** The kind the members list is showing (its Beams or Columns tab); null on the other tabs. */
  kind: Kind | null
  onSaved: (saved: ExtractedMember[]) => void
  onClose: () => void
}) {
  const beams = members.filter((m) => !isColumnMember(m))
  const columns = members.filter(isColumnMember)
  const [chosen, setChosen] = useState<Kind>(() => (kind ?? (columns.length > beams.length ? 'column' : 'beam')))
  // The picks can change under an open card: never edit a kind that has none left.
  const active: Kind = (chosen === 'column' ? columns : beams).length ? chosen : chosen === 'column' ? 'beam' : 'column'
  const ofKind = active === 'column' ? columns : beams
  return (
    <section className="member-editor" aria-labelledby="bulk-edit-title">
      <h3 id="bulk-edit-title">Edit {nounOf(active, ofKind.length)} together</h3>
      {beams.length > 0 && columns.length > 0 && (
        <Pills
          label="Kind"
          value={active}
          onChange={setChosen}
          items={[
            { key: 'beam', label: 'Beams', count: beams.length },
            { key: 'column', label: 'Columns', count: columns.length },
          ]}
        />
      )}
      <p className="muted">Only the fields you fill in change; the rest stay as they are on each {active}.</p>
      <KindForm key={active} pageId={pageId} kind={active} members={ofKind} onSaved={onSaved} onClose={onClose} />
    </section>
  )
}

function KindForm({ pageId, kind, members, onSaved, onClose }: { pageId: string; kind: Kind; members: ExtractedMember[]; onSaved: (saved: ExtractedMember[]) => void; onClose: () => void }) {
  const [designation, setDesignation] = useState('')
  const [memberType, setMemberType] = useState('')
  const [quantity, setQuantity] = useState('')
  const [length, setLength] = useState('')
  const [rotation, setRotation] = useState<Rotation>('')
  const [studs, setStuds] = useState('')
  const [camber, setCamber] = useState('')
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const [note, setNote] = useState<string | null>(null)
  const save = useMutation({
    mutationKey: MEMBER_CHANGE,
    mutationFn: (changes: Omit<MemberChanges, 'mark'>) =>
      // Up to 2,000 members take about half a minute: the button shows it is working.
      reviewMembers(pageId, members, { changes, ...(reason.trim() ? { reason: reason.trim() } : {}) }),
    meta: { suppressErrorToast: true },
    onSuccess: (saved) => onSaved(saved),
    onError: (error) => {
      setErrors(toFormErrors(error))
      setNote(toApiError(error).message)
    },
  })
  function submit(event: FormEvent) {
    event.preventDefault()
    setNote(null)
    const changes: Omit<MemberChanges, 'mark'> = {}
    if (designation.trim()) changes.designation = designation.trim()
    if (memberType) changes.member_type = memberType
    if (quantity.trim()) {
      const count = Number(quantity)
      if (!Number.isInteger(count) || count < 1) return setErrors({ fields: { quantity: ['Enter a whole number of 1 or more.'] }, form: null })
      changes.quantity = count
    }
    if (length.trim()) changes.length = length.trim()
    if (rotation) changes.rotation = rotation
    if (studs.trim()) changes.studs = studs.trim()
    if (camber.trim()) changes.camber = camber.trim()
    setErrors(NO_ERRORS)
    if (!Object.keys(changes).length) return setNote(`Fill in what should change on every picked ${kind}.`)
    save.mutate(changes)
  }
  const saveLabel = `Save ${nounOf(kind, members.length)}`
  return (
    <>
      <FormAlert message={errors.form} />
      {note && !errors.form && (
        <p className="field__error" role="alert">
          {note}
        </p>
      )}
      <form onSubmit={submit} noValidate>
        <fieldset disabled={save.isPending} className="member-editor__fields">
          <legend className="visually-hidden">{kind === 'column' ? 'Column values' : 'Beam values'}</legend>
          <TextField label="Section" value={designation} onChange={(e) => setDesignation(e.target.value)} error={errors.fields.designation} placeholder={placeholderOf(members, (m) => m.designation)} autoCapitalize="characters" spellCheck={false} />
          <SelectField label="Type" value={memberType} onChange={(e) => setMemberType(e.target.value)} error={errors.fields.member_type} options={[{ value: '', label: 'Keep' }, ...MEMBER_TYPES.filter((t) => t.value)]} />
          <TextField label="Quantity" inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value)} error={errors.fields.quantity} placeholder={placeholderOf(members, (m) => String(m.quantity))} />
          <div className="member-editor__wide">
            <TextField
              label="Length"
              value={length}
              onChange={(e) => setLength(e.target.value)}
              error={errors.fields.length}
              placeholder={placeholderOf(members, (m) => m.length_display)}
              hint={kind === 'column' ? "A column's length is its storey height. Type one only to override it." : `e.g. 24'-3" or 7391 mm`}
            />
          </div>
          {kind === 'column' && (
            <div className="member-editor__wide">
              <span className="field__label" id="bulk-rotation-label">
                Rotation
              </span>
              <div className="pills" role="group" aria-labelledby="bulk-rotation-label">
                {(
                  [
                    ['T', 'Top'],
                    ['B', 'Back'],
                  ] as const
                ).map(([value, label]) => (
                  <button key={value} type="button" aria-pressed={rotation === value} onClick={() => setRotation((r) => (r === value ? '' : value))}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
          <TextField label="Studs" value={studs} onChange={(e) => setStuds(e.target.value)} error={errors.fields.studs} placeholder={placeholderOf(members, (m) => m.studs_text)} hint="Shear studs, e.g. 44 or 36, 4, 4" />
          <TextField label="Camber" value={camber} onChange={(e) => setCamber(e.target.value)} error={errors.fields.camber} placeholder={placeholderOf(members, (m) => m.camber_display)} hint="In inches, e.g. 3/4&quot; or 1 1/2&quot;" />
          <TextField label="Reason / note" value={reason} onChange={(e) => setReason(e.target.value)} error={errors.fields.reason} hint="Optional. Saved in each member's history." />
        </fieldset>
        <div className="member-editor__foot">
          <span className="member-editor__spacer" />
          <Button onClick={onClose}>Close</Button>
          <Button type="submit" variant="primary" loading={save.isPending}>
            {save.isPending ? 'Saving…' : saveLabel}
          </Button>
        </div>
      </form>
    </>
  )
}
