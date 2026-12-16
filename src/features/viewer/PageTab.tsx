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
import { ModelPanel } from './panels/ModelPanel'
import { PagePanel } from './panels/PagePanel'
import { TeklaExport } from './TeklaExport'

interface PageTabProps {
  projectId: string
  project: Project
  finalised: boolean
  page: DrawingPageListItem
  /** The page's run with its overlay data: null = no run, undefined = still loading. */
  run: ComponentProps<typeof PagePanel>['run'] | undefined
  runLoading: boolean
  canRun: boolean
  members: ExtractedMember[]
  issues: ExtractionIssue[]
  issuesLoading: boolean
  selectedId: string | null
  /** A member named by what changed since the last run: shown on the Members tab. */
  onShowChange: (id: string) => void
  /** A member named by a flag: shown on the Members tab, whatever the filter. */
  onShowFlag: (id: string) => void
  /** A member picked in the 3D model. */
  onPickMember: (id: string) => void
  onShowOld: (member: RunChangeMember, label: string) => void
  level: Pick<ComponentProps<typeof LevelPanel>, 'picked' | 'pickedLabel' | 'gridPoints' | 'onPick' | 'onChoose' | 'onPickedSaved'>
  area: Pick<ComponentProps<typeof PageAreaControls>, 'drawing' | 'onDraw' | 'proposed' | 'onPropose'>
}

/** The Page tab: its sheet details, ABM, level, area, what changed since the last run, flags, the
 *  Tekla export and the 3D model. */
export function PageTab({ projectId, project, finalised, page, run, runLoading, canRun, members, issues, issuesLoading, selectedId, onShowChange, onShowFlag, onPickMember, onShowOld, level, area }: PageTabProps) {
  return (
    <div className="page-tab">
      {finalised && <ProjectLockedNotice project={project} />}
      <PagePanel key={page.id} page={page} run={page.current_run ? run : null} canRun={canRun} />
      {isExtracted(page) && <PageAbmCard page={page} projectId={projectId} canEdit={canRun} />}
      <LevelPanel key={`level-${page.id}`} projectId={projectId} page={page} canEdit={canRun} gridPointsLoading={runLoading} {...level} />
      <PageAreaControls page={page} canEdit={canRun} {...area} />
      {page.current_run && <RunChanges pageId={page.id} runId={page.current_run.id} onShow={onShowChange} onShowOld={onShowOld} />}
      <FlagsPanel issues={issues} members={members} loading={issuesLoading} onShowMember={onShowFlag} />
      {page.current_run && kindGroup(page) === 'plan' && <TeklaExport projectId={projectId} pageId={page.id} />}
      {page.current_run && <ModelPanel projectId={projectId} memberId={selectedId} onPickMember={onPickMember} />}
    </div>
  )
}
