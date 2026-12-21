import type { DrawingPageListItem, ExtractionRun } from '../../../api/types'
import { LoadingState } from '../../../components/feedback/States'
import { StatusBadge } from '../../../components/ui/StatusBadge'
import { PageResult } from '../../drawings/PageResult'
import { PAGE_STATUS } from '../../drawings/status'

const SHEET_KIND_LABELS: Record<string, string> = {
  plan: 'Plan',
  elevation: 'Elevation',
  section: 'Sections',
  detail: 'Details',
  schedule: 'Schedule',
  notes: 'Notes',
}

/** ``page`` may be the page list's item (status, latest job, slim run); ``run`` is the page
 *  detail's run (Step B): null = no run, undefined = the detail is loading. Running the page is
 *  the top bar's run button. */
export function PagePanel({ page, run, canRun }: { page: DrawingPageListItem; run: ExtractionRun | null | undefined; canRun: boolean }) {
  const status = PAGE_STATUS[page.status]
  // Summary keys are optional: older runs may lack some.
  const sheetKind = run?.summary?.sheet_kind
  return (
    <div className="panel">
      <div className="panel__header">
        <h2>Page</h2>
      </div>
      <p>
        Status: <StatusBadge tone={status.tone} label={status.label} />
      </p>
      {page.width_pt && page.height_pt && (
        <p className="muted">
          Sheet {Math.round((page.width_pt / 72) * 25.4)} × {Math.round((page.height_pt / 72) * 25.4)} mm
          {page.rotation ? ` · rotated ${page.rotation}°` : ''}
        </p>
      )}
      {page.error_message && <p className="page-card__error">{page.error_message}</p>}
      <PageResult page={page} showReasons={false} showOutdated={false} />
      {page.current_run && run === undefined && <LoadingState label="Loading the page analysis…" />}
      {run && (
        <dl className="facts">
          {sheetKind && sheetKind !== 'unknown' && (
            <>
              <dt>Sheet</dt>
              <dd>
                {SHEET_KIND_LABELS[sheetKind]}
                {!['plan', 'notes'].includes(sheetKind) && <span className="muted"> · members taken from plans only</span>}
              </dd>
            </>
          )}
          <dt>Vector lines</dt>
          <dd>{run.summary?.paths?.toLocaleString() ?? '—'}</dd>
          <dt>Text characters</dt>
          <dd>{run.summary?.text_chars?.toLocaleString() ?? '—'}</dd>
          <dt>Engine</dt>
          <dd>
            {run.engine_name} {run.engine_version}
          </dd>
        </dl>
      )}
      {!page.latest_job && !page.current_run && (
        <p className="muted">This page has not been processed yet.{canRun ? ' Use Run extraction in the top bar.' : ''}</p>
      )}
    </div>
  )
}
