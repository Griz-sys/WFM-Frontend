import { useEffect, useMemo, useState, type ReactNode } from 'react'

import type { GridLine, GridSpacing, PageTekla } from '../../../api/types'
import { EmptyState, ErrorState, LoadingState } from '../../../components/feedback/States'
import { IconButton } from '../../../components/ui/IconButton'
import { StatusBadge } from '../../../components/ui/StatusBadge'
import { feetInches, signedFeetInchesSixteenths } from '../../abm/format'
import {
  axisKey,
  axisName,
  axisRows,
  notExported,
  parseExportedGrids,
  spacingChoices,
  spacingRows,
  unmatchedPrinted,
  type ExportedAxis,
  type GridPreset,
  type NotExportedReason,
  type PrintedMatch,
  type SpacingRow,
} from '../exportedGrids'

interface ExportedGridsQuery {
  data?: PageTekla
  isPending: boolean
  /** A fetch is under way, also when the rows below are from before it (after a grid edit). */
  isFetching: boolean
  error: Error | null
  refetch: () => unknown
}

interface GridsPanelProps {
  /** Whether the page has a run (its grids are read by Run Plan). */
  hasRun: boolean
  /** Only plan pages are exported to Tekla: on any other page there is no exported spacing. */
  exportable: boolean
  /** The page detail, which carries the run's overlay data, is still loading. */
  runLoading: boolean
  /** The grid lines drawn on the page (from the page detail). */
  runGrids: GridLine[] | null | undefined
  /** The spacings the drawing prints between grid lines. */
  printed: GridSpacing[] | null | undefined
  /** The page's export, whose grids CSV is what Tekla receives. */
  exported: ExportedGridsQuery
  selected: string | null
  /** The grid under the pointer on the drawing: its row is lit (and the other way round). */
  hover?: string | null
  onHover?: (label: string | null) => void
  canEdit: boolean
  /** Add grids is waiting for a click on the drawing. */
  adding: boolean
  /** The page's scale, as a field that can be changed: it sets the distances between grids. */
  scale?: ReactNode
  /** The project's grids this plan leaves out (``AbsentGrids``), above the tables. */
  absent?: ReactNode
  onSelect: (label: string) => void
  onDelete?: (label: string) => void
  /** With a preset, the grid form opens filled in with that distance. */
  onEdit: (label: string, preset?: GridPreset) => void
  onAdd: () => void
}

const NOT_SENT: Record<NotExportedReason, string> = {
  secondary: 'another line with this label is the grid',
  arc: 'a curved line: Tekla is sent straight grid lines only',
  other: 'left out of the export',
}

const distance = (mm: number) => signedFeetInchesSixteenths(String(mm)) ?? ''

function axisCaption(axis: ExportedAxis): string {
  if (axis.direction !== 'A') return `${axis.direction} grids`
  return axis.angleDeg === null ? 'Angled grids' : `Angled grids at ${Number(axis.angleDeg.toFixed(1))}°`
}

/** The page's grids and the spacing between them as the export sends them to Tekla, beside what
 *  the drawing prints. Pressing a grid shows it on the drawing. */
export function GridsPanel({ hasRun, exportable, runLoading, runGrids, printed, exported, selected, hover, onHover, canEdit, adding, scale, absent, onSelect, onDelete, onEdit, onAdd }: GridsPanelProps) {
  const axes = useMemo(() => (exported.data ? parseExportedGrids(exported.data.grids_csv) : []), [exported.data])
  const fromTable = exported.data?.grid_spacing.from_table
  // All spacings together, or one direction (several directions only): the key of its axis.
  const [view, setView] = useState('all')
  const keys = axes.map(axisKey)
  const active = keys.includes(view) ? view : 'all'
  const shownIndex = axes.length === 1 ? 0 : keys.indexOf(active)
  const shownAxis = axes[shownIndex]
  const drawnLabels = useMemo(() => [...new Set((runGrids ?? []).map((g) => g.label))], [runGrids])
  const absentLabels = useMemo(() => new Set((runGrids ?? []).filter((g) => g.absent).map((g) => g.label)), [runGrids])
  // A grid pressed on the drawing: its row is brought into view.
  useEffect(() => {
    document.querySelector('.grid-row--selected')?.scrollIntoView?.({ block: 'nearest' })
  }, [selected])

  return (
    <div className="panel">
      <div className="panel__header">
        <h2>Grids</h2>
      </div>
      <div className="grids-tools">
        {scale}
        {hasRun && !runLoading && canEdit && (
          <IconButton icon="gridPick" small tip="left" pressed={adding} label={adding ? 'Stop adding grids' : 'Add grids'} onClick={onAdd} />
        )}
      </div>
      {!hasRun && <p className="muted">Run Plan on this page to read its grids.</p>}
      {hasRun && runLoading && <LoadingState label="Loading the grids…" />}
      {hasRun && !runLoading && (
        <>
          {absent}
          {!exportable ? (
            <>
              <p className="muted">Only plan pages are sent to Tekla, so there is no exported spacing for this page.</p>
              <DrawnGrids labels={drawnLabels} absent={absentLabels} printed={printed} selected={selected} onSelect={onSelect} />
            </>
          ) : exported.error ? (
            <>
              <ErrorState title="Could not work out the exported spacing" error={exported.error} onRetry={() => void exported.refetch()} />
              <DrawnGrids labels={drawnLabels} absent={absentLabels} printed={printed} selected={selected} onSelect={onSelect} />
            </>
          ) : exported.isPending && !exported.data ? (
            <LoadingState label="Working out the exported spacing…" />
          ) : axes.length === 0 && drawnLabels.length === 0 ? (
            <EmptyState title="No grids on this page">
              Add them by clicking on the drawing, or upload a grids file from the Grids menu above it.
            </EmptyState>
          ) : (
            <>
              {/* the old rows stay, so a value from before an edit is never shown as the current one without this */}
              {exported.isFetching && exported.data && (
                <p className="muted" role="status">
                  Updating the spacing…
                </p>
              )}
              {axes.length > 1 && (
                <div className="family-tabs grid-views" role="group" aria-label="Show">
                  <button type="button" aria-pressed={active === 'all'} onClick={() => setView('all')}>
                    All
                  </button>
                  {axes.map((axis, i) => (
                    <button key={keys[i]} type="button" aria-pressed={active === keys[i]} onClick={() => setView(keys[i] ?? 'all')}>
                      {axisName(axis)}
                    </button>
                  ))}
                </div>
              )}
              {shownAxis ? (
                <AxisTable
                  axis={shownAxis}
                  printed={printed}
                  fromTable={fromTable ?? []}
                  absent={absentLabels}
                  selected={selected}
                  hover={hover}
                  onHover={onHover}
                  canEdit={canEdit}
                  onSelect={onSelect}
                  onDelete={onDelete}
                  onEdit={onEdit}
                />
              ) : (
                <>
                  <AllGrids axes={axes} printed={printed} absent={absentLabels} selected={selected} hover={hover} onHover={onHover} canEdit={canEdit} onSelect={onSelect} onEdit={onEdit} onDelete={onDelete} />
                  <AllSpacings rows={spacingRows(axes, printed)} selected={selected} canEdit={canEdit} onSelect={onSelect} onEdit={onEdit} />
                </>
              )}
              {(axes.length <= 1 || !shownAxis) && (
                <>
                  <NotSent grids={runGrids} axes={axes} selected={selected} onSelect={onSelect} />
                  <OtherPrinted axes={axes} printed={printed} />
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
  )
}

/** Marks the row of a grid that was added from the project's other plans. */
function AbsentNote() {
  return <span className="muted grid-row__note">Not drawn here</span>
}

/** What the drawing has when there is no export to show: its grids and the spacings it prints. */
function DrawnGrids({
  labels,
  absent,
  printed,
  selected,
  onSelect,
}: {
  labels: string[]
  absent: ReadonlySet<string>
  printed: GridSpacing[] | null | undefined
  selected: string | null
  onSelect: (label: string) => void
}) {
  return (
    <>
      {labels.length > 0 && (
        <section className="grid-list" aria-label="Grids on the drawing">
          <h3>On the drawing</h3>
          <ul>
            {labels.map((label) => (
              <li key={label}>
                <SelectButton label={label} selected={selected} onSelect={onSelect} />
                {absent.has(label) && <AbsentNote />}
              </li>
            ))}
          </ul>
        </section>
      )}
      <OtherPrinted axes={[]} printed={printed} />
    </>
  )
}

function SelectButton({ label, selected, onSelect }: { label: string; selected: string | null; onSelect: (label: string) => void }) {
  return (
    <button
      type="button"
      className="link-button"
      aria-pressed={selected === label}
      title={`Show grid ${label} on the drawing`}
      onClick={() => onSelect(label)}
    >
      {label}
    </button>
  )
}

function PrintedBadge({ printed }: { printed: PrintedMatch | null }) {
  if (!printed) return <StatusBadge tone="neutral" label="No dimension found" />
  if (printed.agrees) return <StatusBadge tone="success" label={`Matches ${printed.text}`} />
  return printed.scaled ? (
    <StatusBadge tone="warning" label={`Scaled (printed ${printed.text} disagrees)`} />
  ) : (
    <StatusBadge tone="warning" label={`Differs\n${printed.text}`} />
  )
}

/** Buttons that open the grid form with the printed or the scaled distance filled in. */
function SpacingChoice({
  from,
  to,
  spacingMm,
  printed,
  onEdit,
}: {
  from: string
  to: string
  spacingMm: number
  printed: PrintedMatch
  onEdit: (label: string, preset: GridPreset) => void
}) {
  const offered = spacingChoices(spacingMm, printed)
  const button = (kind: 'printed' | 'scaled', text: string, distanceMm: number) => (
    <button
      type="button"
      className="link-button grid-row__edit"
      aria-label={`Use the ${kind} ${text} for grid ${to} from grid ${from}`}
      title="Opens the grid form with this distance filled in"
      onClick={() => onEdit(to, { reference: from, distanceMm })}
    >
      Use {kind}
    </button>
  )
  // rounded to the inch here only: the export sends positions to 0.1 mm
  const scaledMm = printed.drawnMm === null ? null : Math.round(printed.drawnMm / 25.4) * 25.4
  return (
    <>
      {offered.printed && button('printed', printed.text, printed.valueMm)}
      {offered.scaled && scaledMm !== null && button('scaled', distance(scaledMm), scaledMm)}
    </>
  )
}

/** Every grid of the page in one table: its direction, how far it is from the first of its direction
 *  (the base), and the way to edit or delete it. Hovering or pressing a row lights the grid on the drawing. */
function AllGrids({
  axes,
  printed,
  absent,
  selected,
  hover,
  onHover,
  canEdit,
  onSelect,
  onEdit,
  onDelete,
}: {
  axes: ExportedAxis[]
  printed: GridSpacing[] | null | undefined
  absent: ReadonlySet<string>
  selected: string | null
  hover?: string | null
  onHover?: (label: string | null) => void
  canEdit: boolean
  onSelect: (label: string) => void
  onEdit: (label: string, preset?: GridPreset) => void
  onDelete?: (label: string) => void
}) {
  const rows = axes.flatMap((axis) => axisRows(axis, printed).map((row, i) => ({ ...row, direction: axisName(axis), base: i === 0 })))
  if (rows.length === 0) return null
  return (
    <div className="grid-axis">
      <table className="table table--compact">
        <caption>Grids</caption>
        <thead>
          <tr>
            <th scope="col">Grid</th>
            <th scope="col">Direction</th>
            <th scope="col" className="num">
              From base
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={`${row.direction}-${row.label}`}
              className={`grid-row${selected === row.label ? ' grid-row--selected' : ''}${hover === row.label ? ' grid-row--hover' : ''}`}
              onPointerEnter={onHover ? () => onHover(row.label) : undefined}
              onPointerLeave={onHover ? () => onHover(null) : undefined}
            >
              <th scope="row">
                <SelectButton label={row.label} selected={selected} onSelect={onSelect} />
                {canEdit && (
                  <span className="grid-row__acts">
                    <IconButton icon="edit" small variant="flat" tip="up" label={`Edit grid ${row.label}`} onClick={() => onEdit(row.label)} />
                    {onDelete && <IconButton icon="trash" small variant="flat" tip="up" label={`Delete grid ${row.label}`} onClick={() => onDelete(row.label)} />}
                  </span>
                )}
                {absent.has(row.label) && <AbsentNote />}
              </th>
              <td>{row.direction}</td>
              <td className="num" title={`${row.fromFirstMm.toFixed(1)} mm`}>
                {row.base ? <span title="Base grid: the others are measured from it">Base</span> : distance(row.fromFirstMm)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Every spacing of the export in one list, direction by direction. */
function AllSpacings({
  rows,
  selected,
  canEdit,
  onSelect,
  onEdit,
}: {
  rows: SpacingRow[]
  selected: string | null
  canEdit: boolean
  onSelect: (label: string) => void
  onEdit: (label: string, preset: GridPreset) => void
}) {
  if (rows.length === 0) return <p className="muted">There is only one grid in each direction, so there is no spacing to show.</p>
  return (
    <div className="grid-axis">
      <table className="table table--compact">
        <caption>All spacings</caption>
        <thead>
          <tr>
            <th scope="col">Direction</th>
            <th scope="col">Between</th>
            <th scope="col" className="num">
              Spacing
            </th>
            <th scope="col">Printed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={`${row.axis}-${row.from}-${row.to}-${i}`}>
              <td>{row.axis}</td>
              <td>
                <SelectButton label={row.from} selected={selected} onSelect={onSelect} /> – <SelectButton label={row.to} selected={selected} onSelect={onSelect} />
              </td>
              <td className="num" title={`${row.spacingMm.toFixed(1)} mm`}>
                {distance(row.spacingMm)}
              </td>
              <td>
                <PrintedBadge printed={row.printed} />
                {canEdit && row.printed && <SpacingChoice from={row.from} to={row.to} spacingMm={row.spacingMm} printed={row.printed} onEdit={onEdit} />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function AxisTable({
  axis,
  printed,
  fromTable,
  absent,
  selected,
  hover,
  onHover,
  canEdit,
  onSelect,
  onDelete,
  onEdit,
}: {
  axis: ExportedAxis
  printed: GridSpacing[] | null | undefined
  fromTable: string[]
  absent: ReadonlySet<string>
  selected: string | null
  hover?: string | null
  onHover?: (label: string | null) => void
  canEdit: boolean
  onSelect: (label: string) => void
  onDelete?: (label: string) => void
  onEdit: (label: string, preset?: GridPreset) => void
}) {
  const rows = axisRows(axis, printed)
  return (
    <div className="grid-axis">
      <table className="table table--compact">
        <caption>{axisCaption(axis)}</caption>
        <thead>
          <tr>
            <th scope="col">Grid</th>
            <th scope="col" className="num">
              From first
            </th>
            <th scope="col" className="num">
              Spacing
            </th>
            <th scope="col">Printed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr
              key={`${row.label}-${i}`}
              className={`grid-row${selected === row.label ? ' grid-row--selected' : ''}${hover === row.label ? ' grid-row--hover' : ''}`}
              onPointerEnter={onHover ? () => onHover(row.label) : undefined}
              onPointerLeave={onHover ? () => onHover(null) : undefined}
            >
              <th scope="row">
                <SelectButton label={row.label} selected={selected} onSelect={onSelect} />
                {canEdit && (
                  <span className="grid-row__acts">
                    <IconButton icon="edit" small variant="flat" tip="up" label={`Edit grid ${row.label}`} onClick={() => onEdit(row.label)} />
                    {onDelete && <IconButton icon="trash" small variant="flat" tip="up" label={`Delete grid ${row.label}`} onClick={() => onDelete(row.label)} />}
                  </span>
                )}
                {fromTable.includes(row.label) && <span className="muted grid-row__note">From grid table</span>}
                {absent.has(row.label) && <AbsentNote />}
              </th>
              <td className="num" title={`${row.fromFirstMm.toFixed(1)} mm`}>
                {row.spacingMm === null ? '—' : distance(row.fromFirstMm)}
              </td>
              <td className="num" title={row.spacingMm === null ? undefined : `${row.spacingMm.toFixed(1)} mm`}>
                {row.spacingMm === null ? '—' : distance(row.spacingMm)}
              </td>
              <td>
                {row.spacingMm === null ? '—' : <PrintedBadge printed={row.printed} />}
                {canEdit && row.spacingMm !== null && row.printed && (
                  <SpacingChoice from={axis.lines[i - 1]!.label} to={row.label} spacingMm={row.spacingMm} printed={row.printed} onEdit={onEdit} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function NotSent({
  grids,
  axes,
  selected,
  onSelect,
}: {
  grids: GridLine[] | null | undefined
  axes: ExportedAxis[]
  selected: string | null
  onSelect: (label: string) => void
}) {
  const left = notExported(grids, axes)
  if (left.length === 0) return null
  return (
    <section className="grid-list" aria-label="Not sent to Tekla">
      <h3>Not sent to Tekla</h3>
      <ul>
        {left.map(({ label, reason }) => (
          <li key={label}>
            <SelectButton label={label} selected={selected} onSelect={onSelect} />: {NOT_SENT[reason]}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** The printed spacings that sit between grids the export does not place side by side. */
function OtherPrinted({ axes, printed }: { axes: ExportedAxis[]; printed: GridSpacing[] | null | undefined }) {
  const other = unmatchedPrinted(axes, printed)
  if (other.length === 0) return null
  return (
    <div className="grid-axis">
      <table className="table table--compact">
        <caption>{axes.length > 0 ? 'Other printed spacings' : 'Printed spacings'}</caption>
        <thead>
          <tr>
            <th scope="col">Grids</th>
            <th scope="col">Printed</th>
            <th scope="col">On the drawing</th>
          </tr>
        </thead>
        <tbody>
          {other.map((s) => (
            <tr key={s.grids.join('|')}>
              <td>{s.grids.join(' – ')}</td>
              <td>{s.text}</td>
              <td>{s.agrees === true ? 'Matches' : s.agrees === false ? `Measures ${feetInches(String(s.drawn_mm))}` : 'Not checked'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
