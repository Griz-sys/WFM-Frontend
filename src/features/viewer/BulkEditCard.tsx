import { useMutation } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

import { toApiError } from '../../api/errors'
import { reviewMembers, type MemberChanges } from '../../api/members'
import type { ExtractedMember } from '../../api/types'
import { Button } from '../../components/ui/Button'
import { FormAlert, SelectField, TextField } from '../../components/ui/Field'
import { NO_ERRORS, toFormErrors, type FormErrors } from '../../lib/formErrors'
import { MEMBER_TYPES } from '../review/memberTypes'
import { MEMBER_CHANGE } from '../review/useMemberCache'

/** The value the picked members share, or '' where they differ. */
const shared = (members: ExtractedMember[], value: (m: ExtractedMember) => string) => (members.every((m) => value(m) === value(members[0]!)) ? value(members[0]!) : '')

/** Change the same field on every picked member at once. Only what is filled in changes. */
export function BulkEditCard({ pageId, members, onSaved, onClose }: { pageId: string; members: ExtractedMember[]; onSaved: (saved: ExtractedMember[]) => void; onClose: () => void }) {
  const [designation, setDesignation] = useState(shared(members, (m) => m.designation))
  const [mark, setMark] = useState(shared(members, (m) => m.mark))
  const [memberType, setMemberType] = useState(shared(members, (m) => m.member_type))
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const [note, setNote] = useState<string | null>(null)
  const save = useMutation({
    mutationKey: MEMBER_CHANGE,
    mutationFn: () => {
      const changes: Omit<MemberChanges, 'mark'> & { mark?: string } = {}
      if (designation.trim() && designation !== shared(members, (m) => m.designation)) changes.designation = designation
      if (mark.trim() && mark !== shared(members, (m) => m.mark)) changes.mark = mark
      if (memberType && memberType !== shared(members, (m) => m.member_type)) changes.member_type = memberType
      return reviewMembers(pageId, members, { changes })
    },
    // Up to 2,000 members take about half a minute: the button shows it is working.
    meta: { suppressErrorToast: true },
    onSuccess: (saved) => onSaved(saved),
    onError: (error) => {
      setErrors(toFormErrors(error))
      setNote(toApiError(error).message)
    },
  })
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!designation.trim() && !mark.trim() && !memberType) return setNote('Fill in what should change on every picked member.')
    save.mutate()
  }
  return (
    <section className="member-editor" aria-labelledby="bulk-edit-title">
      <h3 id="bulk-edit-title">
        Edit {members.length} members together
      </h3>
      <p className="muted">Only the fields you fill in change; the rest stay as they are on each member.</p>
      <FormAlert message={errors.form} />
      {note && !errors.form && (
        <p className="field__error" role="alert">
          {note}
        </p>
      )}
      <form onSubmit={submit} noValidate>
        <TextField label="Section" value={designation} onChange={(e) => setDesignation(e.target.value)} error={errors.fields.designation} placeholder="Mixed" autoCapitalize="characters" spellCheck={false} />
        <TextField label="Mark" value={mark} onChange={(e) => setMark(e.target.value)} error={errors.fields.mark} placeholder="Mixed" />
        <SelectField label="Type" value={memberType} onChange={(e) => setMemberType(e.target.value)} error={errors.fields.member_type} options={[{ value: '', label: 'Mixed' }, ...MEMBER_TYPES.filter((t) => t.value)]} />
        <div className="member-editor__foot">
          <span className="member-editor__spacer" />
          <Button onClick={onClose}>Close</Button>
          <Button type="submit" variant="primary" loading={save.isPending}>
            {save.isPending ? 'Saving…' : `Save ${members.length} members`}
          </Button>
        </div>
      </form>
    </section>
  )
}
