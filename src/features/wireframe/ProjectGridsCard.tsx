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
  const refresh = () => queryClient.invalidateQueries({ queryKey: key })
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
                <th scope="col" className="num">Spacing</th>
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
        <GridDialog projectId={projectId} grid={editing === 'new' ? null : editing} onDone={() => setEditing(null)} onSaved={refresh} />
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

function GridDialog({
  projectId,
  grid,
  onDone,
  onSaved,
}: {
  projectId: string
  grid: ProjectGrid | null
  onDone: () => void
  onSaved: () => unknown
}) {
  const [form, setForm] = useState({
    label: grid?.label ?? '',
    direction: grid?.direction ?? ('x' as ProjectGrid['direction']),
    position: grid?.position_display ?? '',
    angle: grid?.angle_deg != null ? String(Math.round(grid.angle_deg * 100) / 100) : '',
  })
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const set = (field: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [field]: e.target.value }))
  const save = useMutation({
    mutationFn: () => {
      const angle = form.direction === 'angled' && form.angle.trim() ? Number(form.angle) : null
      if (!grid) return addProjectGrid(projectId, { label: form.label.trim(), direction: form.direction, position: form.position.trim(), angle_deg: angle })
      const changes: GridChanges = {}
      if (form.label.trim() !== grid.label) changes.label = form.label.trim()
      if (form.position.trim() !== grid.position_display) changes.position = form.position.trim()
      if (grid.direction === 'angled' && angle !== grid.angle_deg) changes.angle_deg = angle
      // A line a person corrects stays as they set it when the table is refreshed or a grids file is loaded
      if (Object.keys(changes).length > 0) changes.locked = true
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
    save.mutate()
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onDone()} title={grid ? `Grid ${grid.label}` : 'Add a grid'}>
      <FormAlert message={errors.form} />
      <form onSubmit={submit} noValidate>
        <TextField label="Label" value={form.label} onChange={set('label')} error={errors.fields.label} maxLength={32} autoFocus />
        {!grid && (
          <SelectField
            label="Direction"
            value={form.direction}
            onChange={set('direction')}
            error={errors.fields.direction}
            options={[
              { value: 'x', label: 'Along X (drawn up the plan)' },
              { value: 'y', label: 'Along Y (drawn across the plan)' },
              { value: 'angled', label: 'Angled' },
            ]}
          />
        )}
        <TextField
          label="From the origin"
          value={form.position}
          onChange={set('position')}
          error={errors.fields.position}
          placeholder={'e.g. 30\'-0" or -12\'-6"'}
          hint="Measured from the reference crossing; negative on the other side."
        />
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
