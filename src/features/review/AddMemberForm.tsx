import { useMutation } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

import { addManualMember } from '../../api/members'
import type { ExtractedMember } from '../../api/types'
import { Button } from '../../components/ui/Button'
import { FormAlert, SelectField, TextField } from '../../components/ui/Field'
import { messages, NO_ERRORS, toFormErrors, type FormErrors } from '../../lib/formErrors'
import { isColumnMember } from '../viewer/memberAppearance'
import type { Box } from '../viewer/DrawingStage'
import type { Point } from '../viewer/snapEnd'
import { MEMBER_TYPES } from './memberTypes'
import { MEMBER_CHANGE } from './useMemberCache'

/** What is picked on the drawing: a column's point, or the two ends of any other member. */
export type PickKind = 'point' | 'line'

interface AddMemberFormProps {
  pageId: string
  location: Point | null
  line: [Point, Point] | null
  /** The box round the printed label (not for a column). */
  box: Box | null
  onPick: (what: PickKind | 'label') => void
  /** The type now chosen is picked the other way. */
  onKind: (kind: PickKind) => void
  onAdded: (member: ExtractedMember) => void
  onCancel: () => void
}

/** Add a member the extraction missed, optionally placed on the drawing. */
export function AddMemberForm({ pageId, location, line, box, onPick, onKind, onAdded, onCancel }: AddMemberFormProps) {
  const [form, setForm] = useState({ designation: '', mark: '', member_type: '', length: '', quantity: '1', reason: '' })
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const column = isColumnMember(form)
  const mutation = useMutation({
    mutationKey: MEMBER_CHANGE,
    mutationFn: () =>
      addManualMember(pageId, {
        designation: form.designation,
        mark: form.mark,
        member_type: form.member_type,
        length: form.length,
        quantity: Number(form.quantity),
        reason: form.reason,
        // The backend takes a column's point, or another member's line: never an empty line.
        ...(column ? { location } : { ...(line && { geometry: line }), ...(box && { label_bbox: box }) }),
      }),
    meta: { suppressErrorToast: true, successMessage: 'Member added' },
    onSuccess: onAdded,
    onError: (error) => setErrors(toFormErrors(error)),
  })
  const set = (field: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [field]: e.target.value }))
  const setType = (e: { target: { value: string } }) => {
    const toColumn = isColumnMember({ member_type: e.target.value })
    set('member_type')(e)
    if (toColumn !== column) onKind(toColumn ? 'point' : 'line')
  }
  const placeErrors = [errors.fields.geometry, errors.fields.location, errors.fields.label_bbox].flatMap(messages)

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!form.designation.trim()) return setErrors({ fields: { designation: ['Enter the section, e.g. W12X26.'] }, form: null })
    const quantity = Number(form.quantity)
    if (!Number.isInteger(quantity) || quantity < 1) return setErrors({ fields: { quantity: ['Enter a whole number of 1 or more.'] }, form: null })
    mutation.mutate()
  }

  return (
    <section className="member-editor" aria-labelledby="add-member-title">
      <h3 id="add-member-title">Add a missed member</h3>
      {column ? (
        <p className="muted">
          {location ? 'Location picked on the drawing. ' : 'No location on the drawing yet. '}
          <button type="button" className="link-button" onClick={() => onPick('point')}>
            {location ? 'Pick again' : 'Pick on the drawing'}
          </button>
        </p>
      ) : (
        <>
          <p className="muted">
            {line ? 'Ends picked on the drawing. ' : 'No ends picked yet. '}
            <button type="button" className="link-button" onClick={() => onPick('line')}>
              {line ? 'Pick again' : 'Pick its ends on the drawing'}
            </button>
            {!line && ' Without its ends it won’t appear in the 3D wireframe.'}
          </p>
          <p className="muted">
            {box ? 'Label boxed on the drawing. ' : 'No label boxed yet. '}
            <button type="button" className="link-button" onClick={() => onPick('label')}>
              {box ? 'Box again' : 'Box its printed label'}
            </button>
          </p>
        </>
      )}
      <FormAlert message={errors.form} />
      <form onSubmit={submit} noValidate>
        <TextField label="Section" value={form.designation} onChange={set('designation')} error={errors.fields.designation} placeholder="e.g. W12X26" autoFocus />
        <TextField label="Mark" value={form.mark} onChange={set('mark')} error={errors.fields.mark} />
        <SelectField label="Type" value={form.member_type} onChange={setType} error={errors.fields.member_type} options={MEMBER_TYPES} />
        <TextField
          label="Length"
          value={form.length}
          onChange={set('length')}
          error={errors.fields.length}
          placeholder={'e.g. 24\'-3" or 7391 mm'}
          hint={!column && line ? 'Optional: measured from the picked line if the page has a scale.' : undefined}
        />
        <TextField label="Quantity" inputMode="numeric" value={form.quantity} onChange={set('quantity')} error={errors.fields.quantity} />
        <TextField label="Reason / note" value={form.reason} onChange={set('reason')} hint="Optional. Saved in the history." />
        {placeErrors.length > 0 && <p className="field__error">{placeErrors.join(' ')}</p>}
        <div className="button-row">
          <Button type="submit" variant="primary" loading={mutation.isPending}>
            Add member
          </Button>
          <Button onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </section>
  )
}
