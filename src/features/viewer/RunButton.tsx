import { useId, useState } from 'react'

import type { DrawingPageListItem } from '../../api/types'
import { Button } from '../../components/ui/Button'
import { IconButton } from '../../components/ui/IconButton'
import { usePageRun } from '../drawings/usePageRun'

/** Run extraction (or try again, or run it again) for this page, from the top bar. A page read by an
 *  older Steelo also raises an alert here. */
export function RunButton({ page, canRun }: { page: DrawingPageListItem; canRun: boolean }) {
  const { action, mutation, confirmDialog } = usePageRun(page, canRun)
  // The run rather than the page, so that a later outdated run alerts again
  const [dismissedRun, setDismissedRun] = useState<string | null>(null)
  const noteId = useId()
  if (!action) return null
  const text = action.label === 'Run again' ? 'Run extraction again' : action.label === 'Retry' ? 'Try again' : 'Run extraction'
  const run = action.label === 'Run again' && page.current_run?.engine_outdated ? page.current_run : null
  const open = run !== null && run.id !== dismissedRun
  return (
    <>
      <span className={`run-alert${run ? ' is-outdated' : ''}${open ? ' is-open' : ''}`}>
        <IconButton icon={action.label === 'Run Plan' ? 'run' : 'rerun'} label={text} disabled={mutation.isPending} onClick={action.onClick} aria-describedby={run ? noteId : undefined} />
        {run && (
          <span id={noteId} className="visually-hidden">
            This page was read by an older version of Steelo.
          </span>
        )}
        {open && (
          <span className="run-alert__pop" role="group" aria-label="Older version">
            <span role="alert">
              <b>Older version</b>
              <span>
                Read with Steelo {run.engine_version}; now {run.current_engine_version ?? 'newer'}. Run again to read it with the latest rules.
              </span>
            </span>
            <span className="run-alert__actions">
              <Button onClick={() => setDismissedRun(run.id)}>Dismiss</Button>
              <Button variant="primary" onClick={action.onClick}>
                Run again
              </Button>
            </span>
          </span>
        )}
      </span>
      {confirmDialog}
    </>
  )
}
