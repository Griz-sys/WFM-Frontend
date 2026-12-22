import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState, type ReactNode } from 'react'

import { removePages } from '../../api/drawings'
import { toApiError } from '../../api/errors'
import type { DrawingPageListItem } from '../../api/types'
import { notify } from '../../components/feedback/toastStore'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import type { ScopeKind } from '../abm/ScopeDialog'
import { useScopeDialog } from '../abm/useScopeDialog'
import type { PageActions } from './PageCard'

/** What a page card (or the selection bar) can ask for: the shared Add to ABM / Push to Tekla
 *  dialog and a confirmed delete. Render ``dialogs`` once in the screen. ``labelOf`` names a
 *  page in the dialog's result ("S-101"). */
export function usePageActions(
  projectId: string,
  labelOf: (page: DrawingPageListItem) => string,
  labels?: ReadonlyMap<string, string>,
): {
  actions: PageActions
  askSelected: (kind: ScopeKind, pageIds: string[]) => void
  askProject: (kind: ScopeKind) => void
  requestDelete: (pageIds: string[], onDone?: () => void) => void
  dialogs: ReactNode
} {
  const queryClient = useQueryClient()
  const scope = useScopeDialog(projectId, labels)
  const [deleting, setDeleting] = useState<{ ids: string[]; onDone?: () => void } | null>(null)
  const remove = useMutation({
    mutationFn: (ids: string[]) => removePages(projectId, ids),
    meta: { suppressErrorToast: true },
    onSuccess: async ({ removed }) => {
      deleting?.onDone?.()
      setDeleting(null)
      notify.success(removed === 1 ? 'Page deleted' : `${removed} pages deleted`)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['project', projectId, 'drawing-sets'] }),
        queryClient.invalidateQueries({ queryKey: ['drawing-set'] }),
        queryClient.invalidateQueries({ queryKey: ['abm', projectId] }),
        queryClient.invalidateQueries({ queryKey: ['projects'] }),
      ])
    },
  })

  const { ask } = scope
  const actions = useMemo<PageActions>(
    () => ({
      ask: (kind, page) => ask(kind, { page: { id: page.id, label: labelOf(page) } }),
      remove: (page) => setDeleting({ ids: [page.id] }),
    }),
    [ask, labelOf],
  )
  const count = deleting?.ids.length ?? 0
  const dialogs = (
    <>
      {scope.dialog}
      <ConfirmDialog
        open={deleting !== null}
        title={count === 1 ? 'Delete this page?' : `Delete ${count} pages?`}
        confirmLabel={count === 1 ? 'Delete page' : 'Delete pages'}
        pending={remove.isPending}
        error={remove.error ? toApiError(remove.error).message : null}
        onConfirm={() => deleting && remove.mutate(deleting.ids)}
        onCancel={() => {
          setDeleting(null)
          remove.reset()
        }}
      >
        <p>
          {count === 1 ? 'Its' : 'Their'} members are also taken out of the ABM. Anything already pushed to Tekla stays in the Tekla model. What was read from
          {count === 1 ? ' it' : ' them'} and its history are kept for the audit trail.
        </p>
      </ConfirmDialog>
    </>
  )
  return {
    actions,
    askSelected: (kind, pageIds) => ask(kind, { selected: pageIds }),
    askProject: (kind) => ask(kind),
    requestDelete: (ids, onDone) => setDeleting({ ids, onDone }),
    dialogs,
  }
}
