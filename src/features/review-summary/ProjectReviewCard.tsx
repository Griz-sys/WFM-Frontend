import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'

import { getProjectSummary } from '../../api/review'
import type { Project, ProjectSummary } from '../../api/types'
import { ErrorState } from '../../components/feedback/States'
import { Button } from '../../components/ui/Button'
import { StatusBadge } from '../../components/ui/StatusBadge'
import type { StatusTone } from '../../components/ui/StatusIcon'
import { formatTonnes, formatTons } from '../abm/format'
import { drawingSetsQuery } from '../drawings/queries'
import { FinalizeDialog, ReopenDialog } from '../finalize/FinalizeDialog'
import { projectCan } from '../projects/useProjectPermissions'

const STATE: Record<ProjectSummary['state'], { label: string; tone: StatusTone; text: string }> = {
  not_started: {
    label: 'Not started',
    tone: 'neutral',
    text: 'Upload drawings and run extraction on the pages that show members.',
  },
  in_progress: {
    label: 'In progress',
    tone: 'warning',
    text: 'The ABM has unresolved items, or no page has been added yet.',
  },
  ready: {
    label: 'ABM complete',
    tone: 'success',
    text: 'Every entry in the ABM is weighed and none needs a look.',
  },
}

/** Where each blocking exception is resolved: the ABM entries behind it. */
const EXCEPTION_LINKS: Record<string, string | null> = {
  entries_needs_look: 'view=entries',
  entries_columns_await_levels: null,
  entries_no_length: 'length_missing=true&match=matched',
  entries_not_in_section_data: 'match=unmatched,ambiguous,no_section_data',
  entries_unsupported: 'match=unsupported',
  no_section_data: null,
  test_section_data: null,
}

const WIREFRAME_LABELS: Record<string, string> = {
  not_generated: 'Not generated',
  generating: 'Generating…',
  draft: 'Draft',
  failed: 'Last generation failed',
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Review and finalise (PRD §4.6): where the ABM stands, what still blocks an export, and the
 *  way to finalise a version. Which pages need a look is on the project page's strip. */
export function ProjectReviewCard({ project }: { project: Project }) {
  const summary = useQuery({ queryKey: ['abm', project.id, 'review-summary'], queryFn: () => getProjectSummary(project.id), staleTime: 0 })
  // Same cache as the page grid: an upload, or a set finishing its preparation, refreshes the
  // summary. Not the sets' first arrival: the summary is being fetched for this view already.
  const sets = useQuery(drawingSetsQuery(project.id))
  const setsSignature = sets.data?.map((d) => `${d.id}:${d.status}:${d.page_count}`).join('|')
  const seenSets = useRef<string | undefined>(undefined)
  const refetchSummary = summary.refetch
  useEffect(() => {
    if (setsSignature === undefined) return
    if (seenSets.current !== undefined && seenSets.current !== setsSignature) void refetchSummary()
    seenSets.current = setsSignature
  }, [setsSignature, refetchSummary])
  const [dialog, setDialog] = useState<'finalize' | 'reopen' | null>(null)
  const canFinalize = projectCan(project, 'project.finalize')

  if (summary.error) return <ErrorState title="Could not load the project summary" error={summary.error} onRetry={() => void summary.refetch()} />
  const s = summary.data
  if (!s)
    return (
      <section className="card" aria-label="Project review">
        <p className="muted">Loading summary…</p>
      </section>
    )
  const state = STATE[s.state]
  const active = project.status === 'active'
  const exceptionCount = s.exceptions.length

  return (
    <section className="card review-card" aria-labelledby="review-card-heading">
      <div className="card__header">
        <div className="review-card__title">
          <h2 id="review-card-heading">Project review</h2>
          <StatusBadge tone={state.tone} label={state.label} />
        </div>
        <div className="button-row button-row--tight">
          <Link to={`/projects/${project.id}/history`}>Project history</Link>
          {active && canFinalize && s.abm.pages > 0 && (
            <Button variant={exceptionCount ? 'secondary' : 'primary'} onClick={() => setDialog('finalize')}>
              Finalise…
            </Button>
          )}
          {canFinalize && project.status === 'finalized' && <Button onClick={() => setDialog('reopen')}>Reopen…</Button>}
        </div>
      </div>
      {dialog === 'finalize' && <FinalizeDialog project={project} onClose={() => setDialog(null)} />}
      {dialog === 'reopen' && <ReopenDialog project={project} version={s.outputs.versions || null} onClose={() => setDialog(null)} />}
      <p className="muted review-card__state">{state.text}</p>

      <div className="kpis">
        <div className="kpi">
          <p className="kpi__label">ABM</p>
          <p className="kpi__value">{s.abm.entries}</p>
          <p className="kpi__sub">
            {s.abm.entries === 1 ? 'entry' : 'entries'} from {plural(s.abm.pages, 'page')} of {s.pages.total}
            {s.abm.complete ? (s.abm.entries ? ' · complete' : '') : ' · not complete'}
          </p>
          {s.abm.pages > 0 && <Link to={`/projects/${project.id}/abm`}>Open ABM</Link>}
        </div>
        <div className="kpi">
          <p className="kpi__label">Tonnage</p>
          <p className="kpi__value">{formatTons(s.tonnage.reviewed)}</p>
          <p className="kpi__sub">
            {formatTonnes(s.tonnage.reviewed)}
            {Number(s.tonnage.not_final.lb) > 0 && <> · {formatTons(s.tonnage.not_final)} not final</>}
          </p>
        </div>
        <div className="kpi" data-attention={exceptionCount ? true : undefined}>
          <p className="kpi__label">Open items</p>
          <p className="kpi__value">{exceptionCount}</p>
          <p className="kpi__sub">{exceptionCount ? 'to resolve before export' : s.abm.pages ? 'none in the ABM' : 'none yet'}</p>
        </div>
        <div className="kpi">
          <p className="kpi__label">Wireframe</p>
          <p className="kpi__value kpi__value--text">{WIREFRAME_LABELS[s.outputs.wireframe] ?? s.outputs.wireframe}</p>
          <p className="kpi__sub">
            {s.outputs.finalized
              ? `Finalised, version ${s.outputs.versions}`
              : s.outputs.versions
                ? `Reopened after version ${s.outputs.versions}`
                : 'Not finalised'}
          </p>
          <Link to={`/projects/${project.id}/wireframe`}>Open wireframe</Link>
        </div>
      </div>

      {exceptionCount > 0 && (
        <div className="review-card__block">
          <h3>Unresolved exceptions</h3>
          <ul className="review-card__list" aria-label="Unresolved exceptions">
            {s.exceptions.map((e) => {
              const link = EXCEPTION_LINKS[e.code]
              return (
                <li key={e.code}>
                  {e.message} {link && <Link to={`/projects/${project.id}/abm?${link}`}>Show</Link>}
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {s.last_activity && (
        <p className="muted review-card__last">
          Last change {new Date(s.last_activity.occurred_at).toLocaleString()}
          {s.last_activity.actor ? ` by ${s.last_activity.actor}` : ''}.
        </p>
      )}
    </section>
  )
}
