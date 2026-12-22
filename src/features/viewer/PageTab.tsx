import type { ComponentProps } from 'react'

import type { DrawingPageListItem, ExtractedMember, ExtractionIssue, Project, RunChangeMember } from '../../api/types'
import { isExtracted } from '../drawings/pageState'
import { kindGroup } from '../drawings/sheets'
import { ProjectLockedNotice } from '../finalize/ProjectLockedNotice'
import { RunChanges } from '../review/RunChanges'
import { PageAbmCard } from './PageAbmCard'
import { PageAreaControls } from './PageAreaControls'
import { FlagsPanel } from './panels/FlagsPanel'
import { LevelPanel } from './panels/LevelPanel'
import { PageFacts, PageSummary } from './panels/PagePanel'
import { PageSection } from './PageSection'
import { TeklaExport } from './TeklaExport'

interface PageTabProps {
  projectId: string
  project: Project
  finalised: boolean
  page: DrawingPageListItem
  /** The page's run with its overlay data: null = no run, undefined = still loading. */
  run: ComponentProps<typeof PageSummary>['run'] | undefined
  runLoading: boolean
  canRun: boolean
  members: ExtractedMember[]
  issues: ExtractionIssue[]
  issuesLoading: boolean
  /** A member named by what changed since the last run: shown on the Members tab. */
  onShowChange: (id: string) => void
  /** A member named by a flag: shown on the Members tab, whatever the filter. */
  onShowFlag: (id: string) => void
  onShowOld: (member: RunChangeMember, label: string) => void
  level: Pick<ComponentProps<typeof LevelPanel>, 'picked' | 'pickedLabel' | 'gridPoints' | 'onPick' | 'onChoose' | 'onPickedSaved'>
  area: Pick<ComponentProps<typeof PageAreaControls>, 'drawing' | 'onDraw' | 'proposed' | 'onPropose'>
  /** Opened from a link to the level set-up. */
  openLevel: boolean
}

/** The Page tab: where the page stands, then what needs a look first (flags, what changed since the
 *  last run), then its set-up (level, area), ABM and the CSV export. Each is a folding section with
 *  its state in the header. Running the page, the 3D model and pushing to Tekla are the top bar's. */
export function PageTab({ projectId, project, finalised, page, run, runLoading, canRun, members, issues, issuesLoading, onShowChange, onShowFlag, onShowOld, level, area, openLevel }: PageTabProps) {
  const pageRun = page.current_run ? run : null
  return (
    <div className="page-tab">
      {finalised && <ProjectLockedNotice project={project} />}
      <PageSummary key={page.id} page={page} run={pageRun} canRun={canRun} />
      {page.current_run && <FlagsPanel issues={issues} members={members} loading={issuesLoading} onShowMember={onShowFlag} />}
      {page.current_run && <RunChanges pageId={page.id} runId={page.current_run.id} onShow={onShowChange} onShowOld={onShowOld} />}
      <LevelPanel key={`level-${page.id}`} projectId={projectId} page={page} canEdit={canRun} gridPointsLoading={runLoading} openFirst={openLevel} {...level} />
      <PageAreaControls page={page} canEdit={canRun} {...area} />
      {isExtracted(page) && <PageAbmCard page={page} projectId={projectId} canEdit={canRun} />}
      {page.current_run && kindGroup(page) === 'plan' && (
        <PageSection title="Export" meta="CSV for Tekla" defaultOpen>
          <p className="muted">This page’s beams, columns and grids, placed as the 3D model places them.</p>
          <TeklaExport pageId={page.id} />
        </PageSection>
      )}
      {pageRun && <PageFacts run={pageRun} />}
    </div>
  )
}
