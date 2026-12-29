import { useIsMutating, useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

import { toApiError } from '../../api/errors'
import { changePageGrid, gridEditsOf, type LineEnds, type PageGridEdits, type PageGridInput } from '../../api/processing'
import type { DrawingPage, GridLine } from '../../api/types'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Dialog } from '../../components/ui/Dialog'
import { FormAlert, SelectField, TextField } from '../../components/ui/Field'
import { NO_ERRORS, toFormErrors, type FormErrors } from '../../lib/formErrors'
import { MEMBER_CHANGE } from '../review/useMemberCache'
import { measuredFrom, referencesFor, repeatedLine, seenDirection, seenOrientation, seenSlope, slopeGroups, withNearestReference, type GridForm } from './gridForm'

interface GridDialogProps {
  page: DrawingPage
  grids: GridLine[]
  /** The point clicked on the sheet (PDF points). */
  point: [number, number]
  /** The grid being edited (its label), or null when adding one. */
  editing: string | null
  /** The ends of the line clicked: when its label names several lines, only that one changes. */
  line?: LineEnds
  form: GridForm
  onForm: (form: GridForm) => void
  /** Hidden while the person picks the second point of a slope. */
  hidden: boolean
  onPickSlope: () => void
  /** The page's grid edits before this change (for Undo), once saved. */
  onSaved: (before: PageGridEdits, message: string) => void
  /** Opens at the question "Delete this grid?" (the Delete button of a row in the grid table). */
  startWithDelete?: boolean
  onClose: () => void
}

/** "Add Grid Line" / "Edit Grid Line", as the old Wireframer's: label, orientation, base grid,
 *  reference grid and the distance from it (ft-in, + or -); a diagonal's slope from an existing
 *  group, typed, or picked from two points. Shown at once; the page runs again when asked. */
type GridAction = 'add' | 'edit' | 'delete' | 'pick'

export function GridDialog({ page, grids, point, editing, line, form, onForm, hidden, onPickSlope, onSaved, onClose, startWithDelete = false }: GridDialogProps) {
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const [reviewWarning, setReviewWarning] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(startWithDelete)
  // a misidentified label: Delete removes every line with it, not just the one clicked
  const [removeAll, setRemoveAll] = useState(false)
  const set = (changes: Partial<GridForm>) => onForm({ ...form, ...changes })
  const rotation = page.rotation
  const groups = slopeGroups(grids)
  const diagonal = form.orientation === 'diagonal'
  const groupSlope = form.group ? Number(form.group) : null
  const references = referencesFor(grids, form, editing, rotation)
  const scaleRatio = page.current_run?.scale_ratio ?? null
  // A change of orientation or group measures again from the closest grid of the new one.
  const measureAgain = (changes: Partial<GridForm>) =>
    onForm(withNearestReference({ ...form, ...changes }, { grids, point, editing, rotation, scaleRatio }))
  const before = gridEditsOf(page.grid_edits)
  const repeated = repeatedLine(grids, editing, line)
  // the drawn line meant, when the label names several (person-placed lines go by their label)
  const at: LineEnds | undefined = repeated.clicked && !repeated.clicked.person ? line : undefined

  const queryClient = useQueryClient()
  // another change to the page saving: one sent now would record its Undo from before it
  const busy = useIsMutating({ mutationKey: MEMBER_CHANGE }) > 0
  const save = useMutation({
    mutationKey: MEMBER_CHANGE,
    mutationFn: ({ action, discardReview }: { action: GridAction; discardReview?: boolean }) => {
      // The form is the sheet as seen; the page keeps its grids in PDF terms (``gridForm``).
      const grid: PageGridInput = {
        label: form.label.trim(),
        orientation: seenOrientation(form.orientation, rotation),
        x: point[0],
        y: point[1],
        slope: diagonal ? (groupSlope ?? (form.slope.trim() ? seenSlope(Number(form.slope), rotation) : null)) : null,
        real_angle: diagonal && form.realAngle.trim() ? Number(form.realAngle) : null,
        reference: form.reference,
        distance: form.reference ? form.distance.trim() : '',
        direction: seenDirection(form.direction, form.orientation, rotation),
        base: !diagonal && form.base,
      }
      return changePageGrid(
        page.id,
        action === 'delete' && removeAll
          ? { action, label: editing!, all: true }
          : action === 'delete' || action === 'pick'
          ? { action, label: editing!, at: action === 'pick' ? line : at }
          : { action, label: editing ?? undefined, at, grid },
        { discardReview },
      )
    },
    meta: { suppressErrorToast: true },
    onSuccess: (saved, { action }) => {
      queryClient.setQueryData(['drawing-page', page.id], saved)
      const label = action === 'delete' || action === 'pick' ? editing : form.label.trim()
      const done = { add: 'added', edit: 'updated', delete: 'deleted', pick: 'set to this line' }[action]
      const which =
        action === 'delete' && removeAll
          ? ` (all ${repeated.count} lines)`
          : at && (action === 'edit' || action === 'delete')
          ? ' (this line only)'
          : ''
      onSaved(before, `Grid “${label}”${which} ${done}: run the page again when you have finished with its grids`)
    },
    onError: (error) => {
      const apiError = toApiError(error)
      if (apiError.code === 'review_in_progress') return setReviewWarning(apiError.message)
      setConfirmDelete(false)
      setErrors(toFormErrors(error))
    },
  })
  const action = editing ? 'edit' : 'add'
  const send = (change: { action: GridAction; discardReview?: boolean }) => {
    if (!queryClient.isMutating({ mutationKey: MEMBER_CHANGE })) save.mutate(change)
  }
  const waiting = (busy && !save.isPending) || undefined

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!form.label.trim()) return setErrors({ fields: { label: ['Enter the grid label.'] }, form: null })
    if (diagonal && groupSlope === null && !form.slope.trim())
      return setErrors({ fields: { slope: ['Give the slope, pick two points, or choose a diagonal group.'] }, form: null })
    send({ action })
  }

  const pill = (value: string, label: string, current: string, onPick: () => void) => (
    <button key={value} type="button" className="pill" aria-pressed={current === value} onClick={onPick}>
      {label}
    </button>
  )

  return (
    <>
      <Dialog open={!hidden && !reviewWarning} onOpenChange={(o) => !o && onClose()} title={editing ? 'Edit Grid Line' : 'Add Grid Line'} movable modal={false}>
        <FormAlert message={errors.form ?? errors.fields.label?.[0] ?? errors.fields.at?.[0] ?? null} />
        <form onSubmit={submit} noValidate className="grid-form">
          <p className="muted">
            Picked point: x {point[0].toFixed(1)}, y {point[1].toFixed(1)} (PDF points)
          </p>
          {repeated.clicked && (
            <div className="grid-form__repeated">
              <p className="muted">
                {repeated.count} lines on this sheet are labelled “{editing}”.{' '}
                {repeated.isReal
                  ? 'This one is used as the grid; the others are shown faded.'
                  : repeated.clicked.secondary
                  ? 'This one is shown faded: another is used as the grid.'
                  : 'Steelo could not tell which is the real grid.'}{' '}
                Saving or deleting changes this line only.
              </p>
              {!repeated.isReal && (
                <Button aria-disabled={waiting} onClick={() => send({ action: 'pick' })} loading={save.isPending && save.variables?.action === 'pick'}>
                  Use this line as grid {editing}
                </Button>
              )}
            </div>
          )}
          <TextField label="Grid Label" value={form.label} onChange={(e) => set({ label: e.target.value })} placeholder="e.g., A, 1, D1" maxLength={16} autoFocus />
          <div className="pill-group" role="group" aria-label="Orientation">
            <span className="pill-group__label">Orientation</span>
            {pill('vertical', 'Vertical', form.orientation, () => measureAgain({ orientation: 'vertical' }))}
            {pill('horizontal', 'Horizontal', form.orientation, () => measureAgain({ orientation: 'horizontal' }))}
            {pill('diagonal', 'Diagonal', form.orientation, () => measureAgain({ orientation: 'diagonal', base: false }))}
          </div>
          {!diagonal && (
            <label className="checkbox">
              <input type="checkbox" checked={form.base} onChange={(e) => set({ base: e.target.checked })} /> Base grid
            </label>
          )}
          {diagonal && (
            <>
              <SelectField
                label="Diagonal Group (existing slope)"
                value={form.group}
                onChange={(e) => measureAgain({ group: e.target.value })}
                options={[
                  { value: '', label: '— New slope —' },
                  ...groups.map((g) => ({ value: String(g.slope), label: `Slope ${seenSlope(g.slope, rotation)} (${g.labels.join(', ')})` })),
                ]}
              />
              {!form.group && (
                <TextField
                  label="Slope (rise/run, e.g. 0.5 = 1:2)"
                  value={form.slope}
                  onChange={(e) => set({ slope: e.target.value })}
                  error={errors.fields.slope}
                  inputMode="decimal"
                />
              )}
              <TextField
                label="Real-World Angle (degrees, optional)"
                value={form.realAngle}
                onChange={(e) => set({ realAngle: e.target.value })}
                inputMode="decimal"
              />
            </>
          )}
          <SelectField
            label={diagonal ? 'Reference Grid (same group)' : `Reference Grid (${form.orientation === 'vertical' ? 'Vertical' : 'Horizontal'})`}
            value={form.reference}
            onChange={(e) => onForm(measuredFrom(form, grids.find((g) => g.label === e.target.value), point, rotation, scaleRatio))}
            options={[{ value: '', label: '—' }, ...references.map((g) => ({ value: g.label, label: g.label }))]}
            error={errors.fields.reference}
          />
          {form.reference && (
            <>
              <TextField
                label="Distance from Ref (ft / in)"
                value={form.distance}
                onChange={(e) => set({ distance: e.target.value })}
                error={errors.fields.distance}
                placeholder={`e.g., 10' 6"`}
              />
              <div className="pill-group" role="group" aria-label="Direction (relative to Ref)">
                <span className="pill-group__label">Direction (relative to Ref)</span>
                {pill('+', diagonal ? '+ (Towards bottom left)' : '+ (Right / Above)', form.direction, () => set({ direction: '+' }))}
                {pill('-', diagonal ? '- (Towards top right)' : '- (Left / Below)', form.direction, () => set({ direction: '-' }))}
              </div>
            </>
          )}
          <div className="button-row">
            <Button type="submit" variant="primary" aria-disabled={waiting} loading={save.isPending && (save.variables?.action === 'add' || save.variables?.action === 'edit')}>
              {editing ? 'Save Grid' : 'Add Grid'}
            </Button>
            {diagonal && <Button onClick={onPickSlope}>Pick Points for Slope</Button>}
            {editing && (
              <Button variant="danger" onClick={() => setConfirmDelete(true)}>
                Delete Grid
              </Button>
            )}
            <Button onClick={onClose}>Cancel</Button>
          </div>
        </form>
      </Dialog>
      <ConfirmDialog
        open={confirmDelete && !reviewWarning}
        title={
          removeAll
            ? `Delete all ${repeated.count} lines of grid “${editing}”?`
            : at
            ? `Delete this line of grid “${editing}”?`
            : `Delete grid “${editing}”?`
        }
        confirmLabel={removeAll ? 'Delete all lines' : at ? 'Delete this line' : 'Delete grid'}
        tone="danger"
        pending={busy}
        error={save.error && !reviewWarning ? toApiError(save.error).message : null}
        onConfirm={() => send({ action: 'delete' })}
        onCancel={() => {
          setConfirmDelete(false)
          setRemoveAll(false)
        }}
      >
        {at && !removeAll ? (
          <p>The other lines labelled “{editing}” stay, and grids measured from it keep their reference.</p>
        ) : (
          <p>
            {removeAll && `Every line labelled “${editing}” on this sheet is deleted. `}
            Grids measured from it are measured from its own reference grid instead, with the distances added.
          </p>
        )}
        {repeated.count > 1 && (
          <label className="checkbox">
            <input type="checkbox" checked={removeAll} onChange={(e) => setRemoveAll(e.target.checked)} /> Remove all instances of the grid
          </label>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        open={reviewWarning !== null}
        title="This page has review work"
        confirmLabel="Run again, keeping fixes"
        tone="danger"
        pending={busy}
        onConfirm={() => send({ action: save.variables?.action ?? action, discardReview: true })}
        onCancel={() => {
          setReviewWarning(null)
          save.reset()
        }}
      >
        <p>{reviewWarning}</p>
      </ConfirmDialog>
    </>
  )
}
