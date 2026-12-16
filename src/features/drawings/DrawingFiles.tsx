import * as Menu from '@radix-ui/react-dropdown-menu'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'

import { downloadOriginal, removeDrawingSet, retryDrawingSet } from '../../api/drawings'
import { toApiError } from '../../api/errors'
import { setRevises } from '../../api/revisions'
import type { DrawingSet, Project } from '../../api/types'
import { ErrorState, LoadingState } from '../../components/feedback/States'
import { notify } from '../../components/feedback/toastStore'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Dialog } from '../../components/ui/Dialog'
import { SelectField } from '../../components/ui/Field'
import { StatusBadge } from '../../components/ui/StatusBadge'
import { projectCan } from '../projects/useProjectPermissions'
import { drawingSetsQuery } from './queries'
import { drawingSetStatus, formatBytes } from './status'

/** The uploaded PDFs: name, pages, state, and each one's actions (download, revision of, retry, remove). */
export function DrawingFiles({ project }: { project: Project }) {
  const canEdit = projectCan(project, 'project.edit')
  const query = useQuery(drawingSetsQuery(project.id))
  const sets = query.data
  if (query.isPending) return <LoadingState label="Loading drawing files…" />
  if (query.error) return <ErrorState title="Could not load drawing files" error={query.error} onRetry={() => void query.refetch()} />
  if (!sets?.length) return <p className="muted">No drawing files yet.</p>
  return (
    <ul className="file-strip" aria-label="Drawing sets">
      {sets.map((set) => (
        <li key={set.id}>
          <FileRow drawingSet={set} allSets={sets} canEdit={canEdit} />
        </li>
      ))}
    </ul>
  )
}

/** One uploaded PDF, compact: name, pages, state, and its actions in a menu. */
function FileRow({ drawingSet, allSets, canEdit }: { drawingSet: DrawingSet; allSets: DrawingSet[]; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const [dialog, setDialog] = useState<'remove' | 'revision' | null>(null)
  const status = drawingSetStatus(drawingSet)
  // Preparing the pages ran out of time: nothing failed, the rest is still to prepare.
  const timedOut = drawingSet.status === 'failed' && drawingSet.error_code === 'ingest_timed_out'
  const earlier = allSets.filter((s) => s.id !== drawingSet.id && s.created_at < drawingSet.created_at)
  const revises = allSets.find((s) => s.id === drawingSet.revises)
  const name = drawingSet.original_filename

  const retry = useMutation({
    mutationFn: () => retryDrawingSet(drawingSet.id),
    meta: { successMessage: timedOut ? 'Preparing the rest of the pages' : 'Retrying the pages that failed' },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['project', drawingSet.project, 'drawing-sets'] }),
        queryClient.invalidateQueries({ queryKey: ['drawing-set', drawingSet.id, 'pages'] }),
      ]),
  })

  const remove = useMutation({
    mutationFn: () => removeDrawingSet(drawingSet.id),
    meta: { suppressErrorToast: true, successMessage: `Removed “${name}”` },
    onSuccess: async () => {
      setDialog(null)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['project', drawingSet.project, 'drawing-sets'] }),
        queryClient.invalidateQueries({ queryKey: ['projects'] }),
      ])
    },
  })

  return (
    <article className="file-row" aria-label={name}>
      <span className="file-row__name">{name}</span>
      <span className="muted">
        {drawingSet.page_count} {drawingSet.page_count === 1 ? 'page' : 'pages'}
      </span>
      <StatusBadge tone={status.tone} label={status.label} />
      {revises && (
        <span className="muted">
          Revision of {revises.original_filename} ·{' '}
          <Link to={`/projects/${drawingSet.project}/revisions/${drawingSet.id}`}>Compare changes</Link>
        </span>
      )}
      {canEdit && drawingSet.can_retry && (
        <Button variant="primary" loading={retry.isPending} onClick={() => retry.mutate()}>
          {timedOut ? 'Retry' : 'Retry failed pages'}
        </Button>
      )}
      <Menu.Root>
        <Menu.Trigger className="button button--secondary file-row__menu" aria-label={`Actions for ${name}`}>
          ⋯
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content className="menu" align="end" sideOffset={6}>
            <div className="menu__header">
              <span>
                {formatBytes(drawingSet.size_bytes)} · uploaded by {drawingSet.uploaded_by.full_name} on{' '}
                {new Date(drawingSet.created_at).toLocaleString()}
              </span>
            </div>
            <Menu.Separator className="menu__separator" />
            <Menu.Item
              className="menu__item"
              onSelect={() => downloadOriginal(drawingSet).catch((e) => notify.error('Download failed', toApiError(e).message))}
            >
              Download PDF
            </Menu.Item>
            {canEdit && earlier.length > 0 && (
              <Menu.Item className="menu__item" onSelect={() => setDialog('revision')}>
                Revision of…
              </Menu.Item>
            )}
            {canEdit && (
              <Menu.Item
                className="menu__item"
                onSelect={() => {
                  setDialog('remove')
                  // Pages may have been added to the ABM since the list loaded: warn with fresh counts.
                  void queryClient.invalidateQueries({ queryKey: ['project', drawingSet.project, 'drawing-sets'] })
                }}
              >
                Remove
              </Menu.Item>
            )}
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
      {drawingSet.status === 'failed' && drawingSet.error_message && (
        <p className="field__error file-row__error">{drawingSet.error_message}</p>
      )}
      {dialog === 'revision' && (
        <Dialog open onOpenChange={(open) => !open && setDialog(null)} title={`Is “${name}” a revision?`}>
          <RevisionPicker drawingSet={drawingSet} earlier={earlier} />
          <div className="button-row">
            <Button onClick={() => setDialog(null)}>Done</Button>
          </div>
        </Dialog>
      )}
      <ConfirmDialog
        open={dialog === 'remove'}
        title={`Remove “${name}”?`}
        confirmLabel="Remove drawing set"
        pending={remove.isPending}
        error={remove.error ? toApiError(remove.error).message : null}
        onConfirm={() => remove.mutate()}
        onCancel={() => {
          setDialog(null)
          remove.reset()
        }}
      >
        <p>
          The drawing set and its {drawingSet.page_count} {drawingSet.page_count === 1 ? 'page' : 'pages'} will no
          longer appear in this project. The original file is kept for the project history, and the removal is
          recorded.
        </p>
        {drawingSet.pages_in_abm > 0 && (
          <p className="notice notice--warning" role="note">
            {drawingSet.pages_in_abm} {drawingSet.pages_in_abm === 1 ? 'page is' : 'pages are'} in the ABM. Their members
            will leave the ABM and the tonnage. Finalised versions keep what they recorded.
          </p>
        )}
      </ConfirmDialog>
    </article>
  )
}

/** Which earlier set this one revises (the comparison link is on the file row). */
function RevisionPicker({ drawingSet, earlier }: { drawingSet: DrawingSet; earlier: DrawingSet[] }) {
  const queryClient = useQueryClient()
  const link = useMutation({
    mutationFn: (id: string | null) => setRevises(drawingSet.id, id),
    meta: { successMessage: 'Revision saved' },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['project', drawingSet.project, 'drawing-sets'] }),
  })
  return (
    <SelectField
      label="Revises"
      value={drawingSet.revises ?? ''}
      disabled={link.isPending}
      onChange={(e) => link.mutate(e.target.value || null)}
      options={[{ value: '', label: 'No earlier set' }, ...earlier.map((s) => ({ value: s.id, label: s.original_filename }))]}
    />
  )
}
