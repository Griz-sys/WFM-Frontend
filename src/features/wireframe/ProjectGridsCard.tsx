import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useLocation } from 'react-router'

import { toApiError } from '../../api/errors'
import type { GridImportResult, ProjectGrid } from '../../api/types'
import {
  addProjectGrid,
  changeProjectGrid,
  deleteProjectGrid,
  fillProjectGrids,
  importProjectGrids,
  listProjectGrids,
  type GridChanges,
  type GridPlacement,
} from '../../api/wireframe'
import { LoadingState } from '../../components/feedback/States'
import { notify } from '../../components/feedback/toastStore'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Dialog } from '../../components/ui/Dialog'
import { FormAlert, SelectField, TextField } from '../../components/ui/Field'
import { NO_ERRORS, toFormErrors, type FormErrors } from '../../lib/formErrors'
import { signedFeetInchesSixteenths } from '../abm/format'
import { gridConflicts, type GridConflictKind } from './gridConflicts'
import { parseFeetInches } from './gridPosition'
import { invalidateGridOutputs } from './gridQueries'
import {
  distanceInput,
  measureFromReference,
  nearestReference,
  positionFromReference,
  positionInput,
  referenceCandidates,
  storedMeasure,
  type Side,
} from './gridReference'
import { GridSources } from './GridSources'

const DIRECTIONS: Record<ProjectGrid['direction'], string> = { x: 'Along X', y: 'Along Y', angled: 'Angled' }
const SOURCES: Record<ProjectGrid['source'], string> = { found: 'Drawings', person: 'You', csv: 'Grids file' }

/** The project's grid lines (the old Wireframer's grid table): filled from the drawings, put
 *  right by a person, and drawn in the 3D view when the wireframe is generated. */
/** What each grid conflict means, in plain words. */
const CONFLICTS: Record<GridConflictKind, (grids: ProjectGrid[], openSources: (grid: ProjectGrid) => void) => ReactNode> = {
  same_label: (g) => `Grid ${g[0]!.label} is in the table ${g.length} times (${g.map((x) => x.position_display).join(', ')}): keep the right one.`,
  overlapping: (g) => `Grids ${g[0]!.label} and ${g[1]!.label} are in the same place (${g[0]!.position_display}, ${g[1]!.position_display}): one line drawn twice?`,
  // The count of plans is the way into the plans themselves, where one can be taken as the position.
  plans_disagree: (g, openSources) => (
    <>
      Grid {g[0]!.label}:{' '}
      <button type="button" className="link-button" onClick={() => openSources(g[0]!)}>
        {g[0]!.plans_agreeing} of {g[0]!.plans} plans agree on where it is
      </button>
      . Check it, then lock it.
    </>
  ),
}

/** Whether a part of the card is unfolded; the person's choice is remembered in this browser. */
function useRememberedFold(storageKey: string) {
  const [shown, setShown] = useState(() => {
    try {
      return localStorage.getItem(storageKey) !== '0'
    } catch {
      return true
    }
  })
  const toggle = () =>
    setShown((was) => {
      try {
        localStorage.setItem(storageKey, was ? '0' : '1')
      } catch {
        // storage unavailable: the choice lasts this visit
      }
      return !was
    })
  return [shown, setShown, toggle] as const
}

export function ProjectGridsCard({ projectId, canEdit }: { projectId: string; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const key = ['project-grids', projectId]
  const grids = useQuery({ queryKey: key, queryFn: () => listProjectGrids(projectId) })
  const [editing, setEditing] = useState<ProjectGrid | 'new' | null>(null)
  const [deleting, setDeleting] = useState<ProjectGrid | null>(null)
  // By id, looked up in the table below, so the dialog shows the line's value after it is changed.
  const [tracingId, setTracingId] = useState<string | null>(null)
  // The table, and the exports its grids reach (the project's and the drawing pages').
  const refresh = () => invalidateGridOutputs(queryClient, projectId)
  const fileInput = useRef<HTMLInputElement>(null)
  // A grids file read and lined up with the project, waiting to be applied.
  const [loaded, setLoaded] = useState<{ file: File; result: GridImportResult } | null>(null)
  const preview = useMutation({
    mutationFn: (file: File) => importProjectGrids(projectId, file, false),
    meta: { suppressErrorToast: true },
    onSuccess: (result, file) => setLoaded({ file, result }),
  })

  const fill = useMutation({
    mutationFn: () => fillProjectGrids(projectId),
    onSuccess: async (result) => {
      notify.success(
        `Grids from the drawings: ${result.added} added, ${result.updated} updated, ${result.removed} removed` +
          (result.kept ? `; ${result.kept} you set or locked kept` : ''),
      )
      await refresh()
    },
  })
  const toggle = useMutation({
    mutationFn: ({ grid, changes }: { grid: ProjectGrid; changes: GridChanges }) => changeProjectGrid(projectId, grid.id, changes),
    onSuccess: () => refresh(),
  })
  const remove = useMutation({
    mutationFn: (grid: ProjectGrid) => deleteProjectGrid(projectId, grid.id),
    onSuccess: async () => {
      setDeleting(null)
      await refresh()
    },
  })

  const rows = grids.data ?? []
  const tracing = rows.find((g) => g.id === tracingId) ?? null
  // The table can be folded away (it runs to dozens of rows), and so can the conflicts above it.
  const [shown, setShown, toggleShown] = useRememberedFold(`steelo.grids-table-shown.${projectId}`)
  const [conflictsShown, , toggleConflictsShown] = useRememberedFold(`steelo.grid-conflicts-shown.${projectId}`)
  // A link to #grids unfolds the table, once per visit to the link; the fold choice saved above is left as it was.
  const { hash, key: visit } = useLocation()
  const [unfoldedFor, setUnfoldedFor] = useState<string | null>(null)
  if (hash === '#grids' && visit !== unfoldedFor) {
    setUnfoldedFor(visit)
    setShown(true)
  }
  const counts = {
    x: rows.filter((g) => g.direction === 'x').length,
    y: rows.filter((g) => g.direction === 'y').length,
    angled: rows.filter((g) => g.direction === 'angled').length,
    locked: rows.filter((g) => g.locked).length,
    hidden: rows.filter((g) => g.hidden).length,
  }
  const conflicts = gridConflicts(rows)
  // Spacing to the previous grid of the same direction, as the table is ordered.
  const spacing = new Map<string, string>()
  for (const direction of ['x', 'y'] as const) {
    const line = rows.filter((g) => g.direction === direction && !g.hidden)
    line.forEach((g, i) => {
      if (i > 0) spacing.set(g.id, signedFeetInchesSixteenths(String(Number(g.position_mm) - Number(line[i - 1]!.position_mm))) ?? '')
    })
  }

  // The grid a row is measured from, with the distance: "25'-0" from 2".
  const byId = new Map(rows.map((g) => [g.id, g]))
  const measuredFrom = (g: ProjectGrid) => {
    const reference = g.reference ? byId.get(g.reference) : undefined
    return reference && g.distance_display ? `${g.distance_display} from ${reference.label}` : null
  }

  return (
    <section className="card" id="grids" aria-labelledby="wf-grids">
      <div className="card__header">
        <h2 id="wf-grids">Grids</h2>
        {canEdit && (
          <div className="button-row button-row--tight">
            <Button loading={fill.isPending} onClick={() => fill.mutate()}>
              {rows.length ? 'Refresh from the drawings' : 'Fill from the drawings'}
            </Button>
            <Button onClick={() => setEditing('new')}>Add grid</Button>
            <Button loading={preview.isPending} onClick={() => fileInput.current?.click()}>
              Load grids file…
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept=".csv,.txt,text/csv,text/plain"
              className="visually-hidden"
              aria-label="Grids file"
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) preview.mutate(file)
              }}
            />
          </div>
        )}
      </div>
      {preview.error && (
        <p className="field__error" role="alert">
          {toApiError(preview.error).fieldErrors.file?.join(' ') ?? toApiError(preview.error).message}
        </p>
      )}
      <p className="muted">
        The project’s grid lines, measured from the reference crossing (the origin) as the plans place them, or loaded from a Tekla grids file. Put a line right
        here if the drawings read it wrong: the 3D view draws this table when the wireframe is generated again. A line you
        change is locked, and locked lines are kept when the table is refreshed from the drawings or a grids file is loaded.
      </p>
      {grids.isPending && <LoadingState label="Loading the grids…" />}
      {grids.data && rows.length === 0 && (
        <p className="muted">No grid table yet: the 3D view draws the grid lines the drawings show. Fill it from the drawings to check and correct them.</p>
      )}
      {conflicts.length > 0 && (
        <div className="notice notice--warning grid-conflicts" role="region" aria-label="Grid conflicts">
          <div className="grids-fold">
            <p className="grids-fold__summary">
              <strong>{conflicts.length === 1 ? '1 grid conflict' : `${conflicts.length} grid conflicts`}</strong> to resolve before the 3D view is
              generated again{conflictsShown ? ':' : '.'}
            </p>
            <Button aria-expanded={conflictsShown} aria-controls="grid-conflicts-list" onClick={toggleConflictsShown}>
              {conflictsShown ? 'Hide conflicts' : 'Show conflicts'} <span aria-hidden="true">{conflictsShown ? '▴' : '▾'}</span>
            </Button>
          </div>
          {conflictsShown && (
            <ul id="grid-conflicts-list">
              {conflicts.map((c) => (
                <li key={`${c.kind}-${c.grids.map((g) => g.id).join('-')}`}>
                  {CONFLICTS[c.kind](c.grids, (g) => setTracingId(g.id))}
                  {c.grids.map((g) => {
                    // Where it comes from opens for anyone (a disagreement links to it from its message);
                    // putting the line right is for editors.
                    const actions: ReactNode[] = []
                    if (g.plans > 0 && c.kind !== 'plans_disagree')
                      actions.push(
                        <button key="sources" type="button" className="link-button" onClick={() => setTracingId(g.id)}>
                          Where {g.label} comes from
                        </button>,
                      )
                    if (canEdit)
                      actions.push(
                        <button key="edit" type="button" className="link-button" onClick={() => setEditing(g)}>
                          Edit {g.label}
                        </button>,
                      )
                    if (canEdit && c.kind !== 'plans_disagree')
                      actions.push(
                        <button key="delete" type="button" className="link-button" onClick={() => setDeleting(g)}>
                          Delete {g.label} ({g.position_display})
                        </button>,
                      )
                    if (actions.length === 0) return null
                    return (
                      <span key={g.id} className="grid-conflicts__actions">
                        {' '}
                        {actions.flatMap((action, i) => (i === 0 ? [action] : [' · ', action]))}
                      </span>
                    )
                  })}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <div className="grids-fold">
          <p className="grids-fold__summary">
            <strong>{rows.length} grid lines</strong>: {counts.x} along X, {counts.y} along Y
            {counts.angled > 0 && `, ${counts.angled} angled`} · {counts.locked} locked · {counts.hidden} hidden
          </p>
          <Button aria-expanded={shown} aria-controls="grids-table" onClick={toggleShown}>
            {shown ? 'Hide table' : 'Show table'} <span aria-hidden="true">{shown ? '▴' : '▾'}</span>
          </Button>
        </div>
      )}
      {rows.length > 0 && shown && (
        <div className="table-wrap" id="grids-table">
          <table className="table table--compact">
            <caption className="visually-hidden">The project’s grid lines</caption>
            <thead>
              <tr>
                <th scope="col">Grid</th>
                <th scope="col">Direction</th>
                <th scope="col" className="num">From the origin</th>
                <th scope="col" className="num" title="Gap to the grid in the row above (same direction)">
                  Spacing<span className="visually-hidden"> from the grid above</span>
                </th>
                <th scope="col" title="The grid it is measured from: it moves with that grid">
                  Measured from
                </th>
                <th scope="col">From</th>
                <th scope="col">On the plans</th>
                <th scope="col">Locked</th>
                <th scope="col">Hidden</th>
                {canEdit && (
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((g) => (
                <tr key={g.id} data-hidden={g.hidden || undefined}>
                  <th scope="row">{g.label}</th>
                  <td>
                    {DIRECTIONS[g.direction]}
                    {g.direction === 'angled' && g.angle_deg != null && <span className="muted"> {Math.round(g.angle_deg)}°</span>}
                  </td>
                  <td className="num nowrap">{g.position_display}</td>
                  <td className="num nowrap">{spacing.get(g.id) || <span className="muted">—</span>}</td>
                  <td className="nowrap">{measuredFrom(g) ?? <span className="muted">—</span>}</td>
                  <td>{SOURCES[g.source]}</td>
                  <td>
                    {g.plans === 0 ? (
                      <span className="muted">—</span>
                    ) : (
                      <>
                        {g.disagrees ? (
                          <span
                            className="field__error"
                            title="Some plans place this line elsewhere (more than 1/16 inch away): a sheet may be read at a wrong scale, or the label names another line there. The position is the one the plans that agree give."
                          >
                            ⚠ {g.plans_agreeing} of {g.plans} agree
                          </span>
                        ) : (
                          `${g.plans} ${g.plans === 1 ? 'plan' : 'plans'}`
                        )}{' '}
                        <button type="button" className="link-button" aria-label={`Where grid ${g.label} comes from`} onClick={() => setTracingId(g.id)}>
                          Where from?
                        </button>
                      </>
                    )}
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Lock grid ${g.label}`}
                      checked={g.locked}
                      disabled={!canEdit}
                      onChange={(e) => toggle.mutate({ grid: g, changes: { locked: e.target.checked } })}
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Hide grid ${g.label}`}
                      checked={g.hidden}
                      disabled={!canEdit}
                      onChange={(e) => toggle.mutate({ grid: g, changes: { hidden: e.target.checked } })}
                    />
                  </td>
                  {canEdit && (
                    <td className="nowrap">
                      <button type="button" className="link-button" aria-label={`Edit grid ${g.label}`} title="Edit" onClick={() => setEditing(g)}>
                        ✎
                      </button>{' '}
                      <button type="button" className="link-button" aria-label={`Delete grid ${g.label}`} title="Delete" onClick={() => setDeleting(g)}>
                        ×
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {loaded && (
        <GridFileDialog
          projectId={projectId}
          loaded={loaded}
          onDone={() => setLoaded(null)}
          onApplied={refresh}
        />
      )}
      {editing && (
        <GridDialog projectId={projectId} grid={editing === 'new' ? null : editing} grids={rows} onDone={() => setEditing(null)} onSaved={refresh} />
      )}
      {tracing && <GridSources projectId={projectId} grid={tracing} canEdit={canEdit} onClose={() => setTracingId(null)} />}
      <ConfirmDialog
        open={deleting !== null}
        title={`Delete grid ${deleting?.label ?? ''}?`}
        confirmLabel="Delete grid"
        pending={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting)}
        onCancel={() => setDeleting(null)}
      >
        <p>It goes from the table. If the drawings show it, refreshing from the drawings brings it back.</p>
      </ConfirmDialog>
    </section>
  )
}

/** Which way the + side of a grid's reference lies, in words. */
const SIDES: Record<ProjectGrid['direction'], Record<Side, string>> = {
  x: { '+': '+ (Right)', '-': '- (Left)' },
  y: { '+': '+ (Above)', '-': '- (Below)' },
  angled: { '+': '+ (Higher position)', '-': '- (Lower position)' },
}

function GridDialog({
  projectId,
  grid,
  grids,
  onDone,
  onSaved,
}: {
  projectId: string
  grid: ProjectGrid | null
  /** The whole table, for the grids this one can be measured from. */
  grids: ProjectGrid[]
  onDone: () => void
  onSaved: () => unknown
}) {
  const [form, setForm] = useState({
    label: grid?.label ?? '',
    direction: grid?.direction ?? ('x' as ProjectGrid['direction']),
    position: grid?.position_display ?? '',
    angle: grid?.angle_deg != null ? String(Math.round(grid.angle_deg * 100) / 100) : '',
  })
  // The position is typed from the origin, or worked out from another grid (its label), a distance and a side.
  // A grid already measured from another opens as it was saved, so the grids measured from it keep following.
  const [stored] = useState(() => (grid ? storedMeasure(grid, grids) : null))
  const [measureFrom, setMeasureFrom] = useState<'origin' | 'grid'>(stored ? 'grid' : 'origin')
  const [reference, setReference] = useState(stored?.reference.label ?? '')
  const [distance, setDistance] = useState(stored?.distance ?? '')
  const [side, setSide] = useState<Side>(stored?.side ?? '+')
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const set = (field: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [field]: e.target.value }))

  const typedAngle = form.direction === 'angled' && form.angle.trim() !== '' && Number.isFinite(Number(form.angle)) ? Number(form.angle) : null
  const candidates = referenceCandidates(grids, { id: grid?.id ?? null, direction: form.direction, angle: typedAngle })
  const referenceGrid = candidates.find((g) => g.label === reference)
  const fromReference = referenceGrid ? positionFromReference(referenceGrid, distance, side) : null
  // A grid measured from another is sent with that grid and the distance, in millimetres since feet-inches
  // text is rounded to 1/16" and would shift the spacing; the backend places it, and moves with it the
  // grids measured from it. A position is for a grid measured from the origin.
  const fromGrid = measureFrom === 'grid' ? fromReference : null
  const position = form.position.trim()
  const distanceToSend = referenceGrid ? distanceInput(distance, side) : null

  // What the form was filled in with, for a grid measured from another (as saved, or as worked out when
  // moving to a reference grid): the distance is rounded to 1/16", so while it is as filled in the grid
  // stays where it is, however its position reads against the reference's.
  const [filledIn, setFilledIn] = useState<{ reference: string; distance: string; side: Side } | null>(
    stored ? { reference: stored.reference.label, distance: stored.distance, side: stored.side } : null,
  )
  const asFilledIn = filledIn?.reference === reference && filledIn.distance === distance && filledIn.side === side

  /** Moving to a reference grid starts from where the grid is now: the nearest grid and the distance to it. */
  function measureFromGrid() {
    setMeasureFrom('grid')
    // the grid's stored position, unless the person has typed another since
    const untouched = grid !== null && form.position.trim() === grid.position_display
    if (stored && untouched) {
      // back to the grid it is measured from, not the nearest one
      setReference(stored.reference.label)
      setDistance(stored.distance)
      setSide(stored.side)
      setFilledIn({ reference: stored.reference.label, distance: stored.distance, side: stored.side })
      return
    }
    const now = untouched ? Number(grid.position_mm) : form.position.trim() === '' ? null : parseFeetInches(form.position)
    const nearest = now === null ? undefined : nearestReference(candidates, now)
    if (now === null || !nearest) return
    const measured = measureFromReference(nearest, now)
    setReference(nearest.label)
    setDistance(measured.distance)
    setSide(measured.side)
    setFilledIn({ reference: nearest.label, distance: measured.distance, side: measured.side })
  }
  function measureFromOrigin() {
    setMeasureFrom('origin')
    if (fromReference) setForm((f) => ({ ...f, position: fromReference.text }))
  }

  const save = useMutation({
    mutationFn: () => {
      const angle = form.direction === 'angled' && form.angle.trim() ? Number(form.angle) : null
      const label = form.label.trim()
      if (!grid) {
        const placement: GridPlacement = fromGrid && referenceGrid && distanceToSend !== null ? { reference: referenceGrid.id, distance: distanceToSend } : { position }
        return addProjectGrid(projectId, { label, direction: form.direction, ...placement, angle_deg: angle })
      }
      const changes: GridChanges = {}
      if (label !== grid.label) changes.label = label
      // Sent unless it is as the table shows it (origin) or as filled in (grid). Whether it moved is for
      // the backend, which compares the stored millimetres; it locks the line when it did.
      if (fromGrid && referenceGrid && distanceToSend !== null) {
        if (!asFilledIn) Object.assign(changes, { reference: referenceGrid.id, distance: distanceToSend })
      } else if (grid.reference) {
        // From the origin now: a position is what takes the grid off the one it was measured from. As
        // typed it reads the same, so the stored millimetres go, and the grid does not move by rounding.
        changes.position = position === grid.position_display ? positionInput(Number(grid.position_mm)) : position
      } else if (position !== grid.position_display) {
        changes.position = position
      }
      if (grid.direction === 'angled' && angle !== grid.angle_deg) changes.angle_deg = angle
      return changeProjectGrid(projectId, grid.id, changes)
    },
    meta: { suppressErrorToast: true, successMessage: grid ? 'Grid saved' : 'Grid added' },
    onSuccess: async () => {
      await onSaved()
      onDone()
    },
    onError: (error) => setErrors(toFormErrors(error)),
  })
  function submit(event: FormEvent) {
    event.preventDefault()
    if (measureFrom === 'grid') {
      if (!referenceGrid) return setErrors({ fields: { reference: ['Choose the grid to measure from.'] }, form: null })
      if (!fromReference) {
        const problem = distance.trim() ? `Use feet and inches, like 25'-0".` : 'Enter the distance from the reference grid.'
        return setErrors({ fields: { distance: [problem] }, form: null })
      }
    }
    save.mutate()
  }
  const pill = (value: string, label: string, current: string, onPick: () => void) => (
    <button key={value} type="button" className="pill" aria-pressed={current === value} onClick={onPick}>
      {label}
    </button>
  )
  return (
    <Dialog open onOpenChange={(o) => !o && onDone()} title={grid ? `Grid ${grid.label}` : 'Add a grid'}>
      <FormAlert message={errors.form} />
      <form onSubmit={submit} noValidate>
        <TextField label="Label" value={form.label} onChange={set('label')} error={errors.fields.label} maxLength={32} autoFocus />
        {!grid && (
          <SelectField
            label="Direction"
            value={form.direction}
            onChange={(e) => {
              set('direction')(e)
              // the grids to measure from are those of the direction
              setReference('')
            }}
            error={errors.fields.direction}
            options={[
              { value: 'x', label: 'Along X (drawn up the plan)' },
              { value: 'y', label: 'Along Y (drawn across the plan)' },
              { value: 'angled', label: 'Angled' },
            ]}
          />
        )}
        <div className="pill-group" role="group" aria-label="Measure from">
          <span className="pill-group__label">Measure from</span>
          {pill('origin', 'The origin', measureFrom, measureFromOrigin)}
          {pill('grid', 'Another grid', measureFrom, measureFromGrid)}
        </div>
        {measureFrom === 'origin' ? (
          <TextField
            label="From the origin"
            value={form.position}
            onChange={set('position')}
            error={errors.fields.position}
            placeholder={'e.g. 30\'-0" or -12\'-6"'}
            hint="Measured from the reference crossing; negative on the other side."
          />
        ) : (
          <>
            <SelectField
              label="Reference grid"
              value={referenceGrid?.label ?? ''}
              onChange={(e) => setReference(e.target.value)}
              error={errors.fields.reference}
              hint={candidates.length === 0 ? 'No other grid in this direction to measure from.' : undefined}
              options={[{ value: '', label: '—' }, ...candidates.map((g) => ({ value: g.label, label: `${g.label} (${g.position_display})` }))]}
            />
            <TextField
              label="Distance from the reference grid"
              value={distance}
              onChange={(e) => setDistance(e.target.value)}
              error={errors.fields.distance}
              placeholder={`e.g. 25' 0"`}
            />
            <div className="pill-group" role="group" aria-label="Side of the reference grid">
              <span className="pill-group__label">Side of the reference grid</span>
              {(['+', '-'] as const).map((s) => pill(s, SIDES[form.direction][s], side, () => setSide(s)))}
            </div>
            <p className="muted" role="status">
              {fromReference
                ? `From the origin: ${fromReference.text}`
                : referenceGrid
                ? 'Give the distance in feet and inches to see where the grid lies.'
                : 'Choose the reference grid to see where the grid lies.'}
            </p>
            {errors.fields.position && (
              <p className="field__error" role="alert">
                The table did not take this position: {errors.fields.position.join(' ')}
              </p>
            )}
          </>
        )}
        {form.direction === 'angled' && (
          <TextField label="Angle (degrees)" inputMode="decimal" value={form.angle} onChange={set('angle')} error={errors.fields.angle_deg} />
        )}
        <div className="button-row">
          <Button type="submit" variant="primary" loading={save.isPending}>
            {grid ? 'Save' : 'Add grid'}
          </Button>
          <Button onClick={onDone}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  )
}

const ORIGIN: Record<GridImportResult['origin'], string> = {
  reference: 'Moved so the project’s reference crossing is at the origin, as on the drawings.',
  drawings: 'The file doesn’t have the reference crossing’s lines: moved onto the grid lines the drawings show.',
  file: 'Nothing to line it up on yet (no plan is placed): positions are as the file has them.',
}
const ACTIONS: Record<GridImportResult['grids'][number]['action'], string> = {
  add: 'Added',
  replace: 'Replaces the table’s',
  locked: 'Locked: kept as it is',
}

/** What a grids file says, line by line against the drawings, before it goes in the table. */
function GridFileDialog({
  projectId,
  loaded,
  onDone,
  onApplied,
}: {
  projectId: string
  loaded: { file: File; result: GridImportResult }
  onDone: () => void
  onApplied: () => unknown
}) {
  const { file, result } = loaded
  const apply = useMutation({
    mutationFn: () => importProjectGrids(projectId, file, true),
    meta: { successMessage: 'Grids from the file put in the table' },
    onSuccess: async () => {
      await onApplied()
      onDone()
    },
  })
  const off = result.grids.filter((g) => g.difference_mm != null && Math.abs(Number(g.difference_mm)) > 152.4).length
  return (
    <Dialog open onOpenChange={(o) => !o && onDone()} title={`Grids file: ${file.name}`} description={ORIGIN[result.origin]}>
      <p>
        {result.grids.length} grid lines read ({result.format === 'tekla' ? 'Tekla' : result.format} layout)
        {off > 0 && (
          <>
            {' '}
            · <span className="field__error">⚠ {off} more than 6" from where the drawings place them</span>
          </>
        )}
        .
      </p>
      {result.unplaced.length > 0 && (
        <p className="muted">Not used (the file doesn’t say which way they run, and no plan shows them): {result.unplaced.join(', ')}</p>
      )}
      <div className="table-wrap">
        <table className="table table--compact">
          <caption className="visually-hidden">Grid lines in the file</caption>
          <thead>
            <tr>
              <th scope="col">Grid</th>
              <th scope="col">Direction</th>
              <th scope="col" className="num">From the origin</th>
              <th scope="col" className="num">Drawings differ by</th>
              <th scope="col">In the table</th>
            </tr>
          </thead>
          <tbody>
            {result.grids.map((g) => {
              const far = g.difference_mm != null && Math.abs(Number(g.difference_mm)) > 152.4
              return (
                <tr key={`${g.direction}:${g.label}`}>
                  <th scope="row">{g.label}</th>
                  <td>{DIRECTIONS[g.direction]}</td>
                  <td className="num nowrap">{g.position_display}</td>
                  <td className={`num nowrap${far ? ' field__error' : ''}`}>
                    {g.difference_mm == null ? <span className="muted">Not on the drawings</span> : `${far ? '⚠ ' : ''}${g.difference_display}`}
                  </td>
                  <td>{ACTIONS[g.action]}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {apply.error && <FormAlert message={toApiError(apply.error).message} />}
      <div className="button-row">
        <Button variant="primary" loading={apply.isPending} onClick={() => apply.mutate()}>
          Put in the table
        </Button>
        <Button onClick={onDone}>Cancel</Button>
      </div>
    </Dialog>
  )
}
