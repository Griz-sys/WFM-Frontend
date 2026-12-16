import type { DrawingPageListItem } from '../../api/types'
import { IconButton } from '../../components/ui/IconButton'
import { usePageRun } from '../drawings/usePageRun'

/** Run extraction (or try again, or run it again) for this page, from the top bar. */
export function RunButton({ page, canRun }: { page: DrawingPageListItem; canRun: boolean }) {
  const { action, mutation, confirmDialog } = usePageRun(page, canRun)
  if (!action) return null
  const text = action.label === 'Run again' ? 'Run extraction again' : action.label === 'Retry' ? 'Try again' : 'Run extraction'
  return (
    <>
      <IconButton icon={action.label === 'Run Plan' ? 'run' : 'rerun'} label={text} disabled={mutation.isPending} onClick={action.onClick} />
      {confirmDialog}
    </>
  )
}
