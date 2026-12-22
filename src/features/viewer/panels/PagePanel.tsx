import type { DrawingPageListItem, ExtractionRun } from '../../../api/types'
import { LoadingState } from '../../../components/feedback/States'
import { StatusBadge } from '../../../components/ui/StatusBadge'
import { PageResult } from '../../drawings/PageResult'
import { PAGE_STATUS } from '../../drawings/status'
import { PageSection } from '../PageSection'

const SHEET_KIND_LABELS: Record<string, string> = {
  plan: 'Plan',
  elevation: 'Elevation',
  section: 'Sections',
  detail: 'Details',
  schedule: 'Schedule',
  notes: 'Notes',
}

interface PageSummaryProps {
  page: DrawingPageListItem
  /** The page detail's run (Step B): null = no run, undefined = the detail is loading. */
  run: ExtractionRun | null | undefined
  canRun: boolean
}

/** What this page is and where it stands, always on show at the top of the Page tab. ``page`` may
 *  be the page list's item (status, latest job, slim run). Running the page is the top bar's run
 *  button. */
export function PageSummary({ page, run, canRun }: PageSummaryProps) {
  const status = PAGE_STATUS[page.status]
  // Summary keys are optional: older runs may lack some.
  const sheetKind = run?.summary?.sheet_kind
  return (
    <div className="page-summary">
      {/* the tab is already named Page: the heading is for the outline of the sections below */}
      <h2 className="visually-hidden">Page</h2>
      <p className="page-summary__line">
        <StatusBadge tone={status.tone} label={status.label} />
        {page.width_pt && page.height_pt && (
          <span className="muted">
            Sheet {Math.round((page.width_pt / 72) * 25.4)} × {Math.round((page.height_pt / 72) * 25.4)} mm
            {page.rotation ? ` · rotated ${page.rotation}°` : ''}
          </span>
        )}
      </p>
      {page.error_message && <p className="page-card__error">{page.error_message}</p>}
      <PageResult page={page} showReasons={false} showOutdated={false} />
      {sheetKind && sheetKind !== 'unknown' && (
        <p>
          <strong>{SHEET_KIND_LABELS[sheetKind] ?? sheetKind}</strong>
          {!['plan', 'notes'].includes(sheetKind) && <span className="muted"> · members taken from plans only</span>}
        </p>
      )}
      {page.current_run && run === undefined && <LoadingState label="Loading the page analysis…" />}
      {!page.latest_job && !page.current_run && (
        <p className="muted">This page has not been processed yet.{canRun ? ' Use Run extraction in the top bar.' : ''}</p>
      )}
    </div>
  )
}

/** How the page was read: for someone chasing an odd result, not for everyday use. */
export function PageFacts({ run }: { run: ExtractionRun }) {
  return (
    <PageSection title="Technical details" meta={`Engine ${run.engine_version}`} defaultOpen={false}>
      <dl className="facts">
        <dt>Vector lines</dt>
        <dd>{run.summary?.paths?.toLocaleString() ?? '—'}</dd>
        <dt>Text characters</dt>
        <dd>{run.summary?.text_chars?.toLocaleString() ?? '—'}</dd>
        <dt>Engine</dt>
        <dd>
          {run.engine_name} {run.engine_version}
        </dd>
      </dl>
    </PageSection>
  )
}
