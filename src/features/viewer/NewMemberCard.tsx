import { useMutation } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

import { addManualMember } from '../../api/members'
import type { ExtractedMember } from '../../api/types'
import { Button } from '../../components/ui/Button'
import { FormAlert, TextField } from '../../components/ui/Field'
import { Icon } from '../../components/ui/Icon'
import { StatusBadge } from '../../components/ui/StatusBadge'
import { NO_ERRORS, toFormErrors, type FormErrors } from '../../lib/formErrors'
import { MEMBER_CHANGE } from '../review/useMemberCache'
import type { GridRefsAt } from './gridRefs'

interface NewMemberCardProps {
  pageId: string
  kind: 'beam' | 'column'
  /** What was clicked, in PDF points: two points for a beam, one for a column. */
  points: [number, number][]
  /** Where each point lands on the grids, worked out here to show; the saved member's own are the figures that count. */
  refs: GridRefsAt[]
  onAdded: (member: ExtractedMember) => void
  onCancel: () => void
}

const say = (r: GridRefsAt | undefined) =>
  r && (r.grid_x || r.grid_y) ? `${r.grid_x ?? '—'} ${r.offset_x ?? ''} / ${r.grid_y ?? '—'} ${r.offset_y ?? ''}`.replace(/\s+/g, ' ') : 'No grid near'

/** A member the extraction missed, placed on the drawing: the grids and offsets come from where
 *  it was clicked, so only the section is left to type. */
export function NewMemberCard({ pageId, kind, points, refs, onAdded, onCancel }: NewMemberCardProps) {
  const [designation, setDesignation] = useState('')
  const [mark, setMark] = useState('')
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const add = useMutation({
    mutationKey: MEMBER_CHANGE,
    mutationFn: () => addManualMember(pageId, { designation, mark, member_type: kind, quantity: 1, geometry: points }),
    meta: { suppressErrorToast: true },
    onSuccess: onAdded,
    onError: (error) => setErrors(toFormErrors(error)),
  })
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!designation.trim()) return setErrors({ fields: { designation: ['Enter the section, e.g. W12X26.'] }, form: null })
    add.mutate()
  }
  return (
    <section className="member-editor" aria-labelledby="new-member-title">
      <div className="member-editor__header">
        <Icon name={kind} size={20} />
        <h3 id="new-member-title">New {kind}</h3>
        <StatusBadge tone="info" label="Added by hand" />
      </div>
      <div className="warnbox" role="note">
        <Icon name="warn" size={18} />
        <span>Grids and offsets come from where you clicked. Add the section to finish.</span>
      </div>
      <dl className="member-editor__refs">
        <dt>{kind === 'beam' ? 'Start' : 'Position'}</dt>
        <dd>{say(refs[0])}</dd>
        {kind === 'beam' && (
          <>
            <dt>End</dt>
            <dd>{say(refs[1])}</dd>
          </>
        )}
      </dl>
      <FormAlert message={errors.form ?? errors.fields.geometry?.join(' ') ?? errors.fields.start?.join(' ') ?? errors.fields.end?.join(' ') ?? null} />
      <form onSubmit={submit} noValidate>
        <TextField label="Section" value={designation} onChange={(e) => setDesignation(e.target.value)} error={errors.fields.designation} placeholder="e.g. W12X26" autoFocus autoCapitalize="characters" spellCheck={false} />
        <TextField label="Mark" value={mark} onChange={(e) => setMark(e.target.value)} error={errors.fields.mark} />
        <div className="member-editor__foot">
          <span className="member-editor__spacer" />
          <Button onClick={onCancel}>Discard</Button>
          <Button type="submit" variant="primary" loading={add.isPending}>
            Add member
          </Button>
        </div>
      </form>
    </section>
  )
}
