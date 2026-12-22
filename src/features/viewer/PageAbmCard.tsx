import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'

import { removePageFromProject } from '../../api/abm'
import { toApiError } from '../../api/errors'
import type { DrawingPageListItem } from '../../api/types'
import { notify } from '../../components/feedback/toastStore'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { PageSection } from './PageSection'

/** Where the page stands in the ABM, and the way to take it out again. Adding is the top bar's
 *  Add to ABM, which asks which pages and which members. */
export function PageAbmCard({ page, projectId, canEdit }: { page: DrawingPageListItem; projectId: string; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState(false)
  const added = page.status === 'added'
  const remove = useMutation({
    mutationFn: () => removePageFromProject(page.id),
    meta: { suppressErrorToast: true },
    onSuccess: async () => {
      setConfirming(false)
      notify.success(`Page ${page.page_number} taken out of the ABM`)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['drawing-page', page.id] }),
        queryClient.invalidateQueries({ queryKey: ['drawing-set', page.drawing_set] }),
        queryClient.invalidateQueries({ queryKey: ['abm', projectId] }),
        queryClient.invalidateQueries({ queryKey: ['projects'] }),
      ])
    },
  })
  return (
    <PageSection title="ABM" meta={added ? 'In the ABM' : 'Not in the ABM'} defaultOpen={false}>
      {added ? (
        <p>
          In the ABM: {[page.abm_beams && 'beams', page.abm_columns && 'columns'].filter(Boolean).join(' and ') || 'no members'}.{' '}
          <Link to={`/projects/${projectId}/abm`}>Open ABM</Link>
        </p>
      ) : (
        <p className="muted">Not in the ABM yet: use Add to ABM in the top bar. Its members count unless they need a look.</p>
      )}
      {added && canEdit && (
        <Button onClick={() => setConfirming(true)}>Remove from the ABM</Button>
      )}
      <ConfirmDialog
        open={confirming}
        title={`Remove page ${page.page_number} from the project?`}
        confirmLabel="Remove from project"
        pending={remove.isPending}
        error={remove.error ? toApiError(remove.error).message : null}
        onConfirm={() => remove.mutate()}
        onCancel={() => setConfirming(false)}
      >
        <p>Its members leave the ABM and the tonnage. The page and its members stay; add it again whenever you like.</p>
      </ConfirmDialog>
    </PageSection>
  )
}
