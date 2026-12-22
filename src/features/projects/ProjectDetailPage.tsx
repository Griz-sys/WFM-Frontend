import { useMutation, usePrefetchQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'

import { getProject, markProjectOpened, setArchived, updateProject } from '../../api/projects'
import { toApiError } from '../../api/errors'
import { PROJECT_STATUS_LABELS, type Project } from '../../api/types'
import { ErrorState, LoadingState } from '../../components/feedback/States'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Dialog } from '../../components/ui/Dialog'
import { FormAlert, TextField } from '../../components/ui/Field'
import { IconLink } from '../../components/ui/IconButton'
import { MoreMenu } from '../../components/ui/MoreMenu'
import { StatusBadge } from '../../components/ui/StatusBadge'
import { NO_ERRORS, toFormErrors, type FormErrors } from '../../lib/formErrors'
import { ProjectAbmButtons } from '../abm/ProjectAbmCard'
import { useScopeDialog } from '../abm/useScopeDialog'
import { ProjectOutputsCard } from '../finalize/ProjectOutputsCard'
import { ProjectReviewCard } from '../review-summary/ProjectReviewCard'
import { DrawingFiles } from '../drawings/DrawingFiles'
import { ProjectPages } from '../drawings/ProjectPages'
import { drawingSetsQuery } from '../drawings/queries'
import { ProjectSectionData } from '../sections/ProjectSectionData'
import { DeleteProjectDialog } from './DeleteProjectDialog'
import { MembersSection } from './MembersSection'
import { detailsOf, detailsPayload, formatDay } from './projectDetails'
import { ProjectDetailsFields } from './ProjectDetailsFields'
import { projectCan } from './useProjectPermissions'
import { ProjectPensList } from './ProjectPens'

export function ProjectDetailPage() {
  const { projectId = '' } = useParams()
  const query = useQuery({ queryKey: ['project', projectId], queryFn: () => getProject(projectId) })
  // Started with the project rather than once it has loaded and the Drawings section renders.
  usePrefetchQuery(drawingSetsQuery(projectId))
  const heading = useRef<HTMLHeadingElement>(null)
  const loadedId = query.data?.id
  // Who opened the project last, for the home page's cards. Nothing depends on it, so a failure is ignored.
  useEffect(() => {
    if (loadedId) void markProjectOpened(loadedId).catch(() => {})
  }, [loadedId])
  // Move focus to the page title once per project, so screen readers announce the page.
  useEffect(() => {
    if (loadedId) heading.current?.focus()
  }, [loadedId])

  if (query.isPending) return <LoadingState label="Loading project…" />
  if (query.error) {
    const notFound = toApiError(query.error).status === 404
    return notFound ? (
      <div className="state state--empty">
        <h1 className="state__title">Project not found</h1>
        <p>It does not exist, or you are not a member of it.</p>
        <Link to="/projects">Back to projects</Link>
      </div>
    ) : (
      <ErrorState title="Could not load the project" error={query.error} onRetry={() => void query.refetch()} />
    )
  }

  const project = query.data
  return (
    <>
      <div className="project-head">
        <IconLink icon="back" label="All projects" tip="right" to="/projects" />
        <div className="project-head__title">
          <h1 ref={heading} tabIndex={-1}>
            {project.name}
          </h1>
          <p className="muted page-header__meta">
            {project.status !== 'active' && (
              <StatusBadge tone={project.status === 'archived' ? 'neutral' : 'info'} label={PROJECT_STATUS_LABELS[project.status]} />
            )}
            {settingsLine(project) && <span>{settingsLine(project)}</span>}
          </p>
        </div>
        <span className="project-head__spacer" />
        <ProjectActions project={project} />
      </div>

      {project.status === 'archived' && (
        <p className="notice" role="status">
          This project is archived and read-only
          {project.archived_at ? ` since ${new Date(project.archived_at).toLocaleDateString()}` : ''}.
          {projectCan(project, 'project.archive') ? ' Restore it to make changes.' : ''}
        </p>
      )}

      {project.status === 'finalized' && (
        <p className="notice" role="status">
          This project is finalised
          {project.finalized_at ? ` (${new Date(project.finalized_at).toLocaleDateString()})` : ''} and read-only. Download
          the finalised version below, or reopen the project to make changes.
        </p>
      )}

      <ProjectPages project={project} />

      <details className="project-more">
        <summary>Drawing files</summary>
        <DrawingFiles project={project} />
      </details>

      <details className="project-more">
        <summary>Review and finalise</summary>
        <ProjectReviewCard project={project} />
        <ProjectOutputsCard project={project} />
      </details>

      <details className="project-more">
        <summary>Section data</summary>
        <ProjectSectionData project={project} />
      </details>

      <details className="project-more">
        <summary>Members</summary>
        <MembersSection project={project} />
      </details>
    </>
  )
}

function ProjectActions({ project }: { project: Project }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { ask, dialog } = useScopeDialog(project.id)
  const [renaming, setRenaming] = useState(false)
  const [confirmArchive, setConfirmArchive] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const archived = project.status === 'archived'

  const archive = useMutation({
    mutationFn: () => setArchived(project.id, !archived, project.version),
    meta: { successMessage: archived ? 'Project restored' : 'Project archived' },
    onSuccess: (updated) => {
      queryClient.setQueryData(['project', project.id], updated)
      void queryClient.invalidateQueries({ queryKey: ['projects'] })
      setConfirmArchive(false)
    },
  })

  return (
    <>
      <div className="toolgroup" role="group" aria-label="3D model">
        <IconLink icon="cube" label="3D model" to={`/projects/${project.id}/wireframe`} />
      </div>
      <ProjectAbmButtons project={project} ask={(kind) => ask(kind)} />
      <MoreMenu
        label="More for this project"
        items={[
          ...(projectCan(project, 'project.edit') ? [{ label: 'Project settings', icon: 'edit' as const, onSelect: () => setRenaming(true) }] : []),
          { label: 'Project history', icon: 'pages', onSelect: () => void navigate(`/projects/${project.id}/history`) },
          { label: 'Column scheduler', icon: 'column', onSelect: () => void navigate(`/projects/${project.id}/columns`) },
          ...(projectCan(project, 'project.archive')
            ? [
                archived
                  ? { label: 'Restore project', icon: 'rerun' as const, separated: true, onSelect: () => archive.mutate() }
                  : { label: 'Archive project', icon: 'lock' as const, separated: true, onSelect: () => setConfirmArchive(true) },
                { label: 'Delete project', icon: 'trash' as const, danger: true, onSelect: () => setDeleting(true) },
              ]
            : []),
        ]}
      />
      {dialog}
      {deleting && <DeleteProjectDialog project={project} onClose={() => setDeleting(false)} onDeleted={() => navigate('/projects')} />}
      {renaming && <SettingsDialog project={project} onClose={() => setRenaming(false)} />}
      <ConfirmDialog
        open={confirmArchive}
        title={`Archive “${project.name}”?`}
        confirmLabel="Archive project"
        pending={archive.isPending}
        error={archive.error ? toApiError(archive.error).message : null}
        onConfirm={() => archive.mutate()}
        onCancel={() => setConfirmArchive(false)}
      >
        <p>
          The project becomes read-only for everyone and moves to the Archived list. Nothing is deleted, and an
          owner can restore it at any time.
        </p>
      </ConfirmDialog>
    </>
  )
}

/** "Acme Builders · Team North · Tekla 2024 SP3 · Target 15 Dec 2026", from what is set. */
function settingsLine(project: Project): string {
  return [
    project.client_name,
    project.team_name,
    project.tekla_version && `Tekla ${project.tekla_version}`,
    project.target_completion_date && `Target ${formatDay(project.target_completion_date)}`,
  ]
    .filter(Boolean)
    .join(' · ')
}

function SettingsDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const queryClient = useQueryClient()
  const [name, setName] = useState(project.name)
  const [details, setDetails] = useState(() => detailsOf(project))
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)

  const mutation = useMutation({
    mutationFn: () => updateProject(project.id, { name: name.trim(), ...detailsPayload(details) }, project.version),
    meta: { suppressErrorToast: true, successMessage: 'Project settings saved' },
    onSuccess: (updated) => {
      queryClient.setQueryData(['project', project.id], updated)
      void queryClient.invalidateQueries({ queryKey: ['projects'] })
      onClose()
    },
    onError: (error) => {
      setErrors(toFormErrors(error))
      // Someone else changed the project: load their version so a retry is based on it.
      if (toApiError(error).code === 'stale_version') {
        void queryClient.invalidateQueries({ queryKey: ['project', project.id] })
      }
    },
  })

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) return setErrors({ fields: { name: ['Enter a project name.'] }, form: null })
    mutation.mutate()
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Project settings">
      <FormAlert message={errors.form} />
      <form onSubmit={handleSubmit} noValidate>
        <TextField
          label="Project name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={errors.fields.name}
          maxLength={200}
          autoFocus
        />
        <ProjectDetailsFields value={details} onChange={setDetails} errors={errors} />
        <ProjectPensList project={project} canEdit />
        <dl className="settings-facts">
          <dt>Upload date</dt>
          <dd>
            {project.first_upload_at ? new Date(project.first_upload_at).toLocaleDateString() : 'No drawings uploaded yet'}
          </dd>
          <dt>Created</dt>
          <dd>
            {new Date(project.created_at).toLocaleDateString()} by {project.created_by.full_name}
          </dd>
        </dl>
        <div className="button-row">
          <Button type="submit" variant="primary" loading={mutation.isPending}>
            Save settings
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  )
}
