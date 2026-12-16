import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Link } from 'react-router'

import { nameSheet } from '../../api/drawings'
import { toApiError } from '../../api/errors'
import type { DrawingPageListItem } from '../../api/types'
import { notify } from '../../components/feedback/toastStore'
import { Button } from '../../components/ui/Button'
import { Icon, type IconName } from '../../components/ui/Icon'
import { IconButton } from '../../components/ui/IconButton'
import { StatusBadge } from '../../components/ui/StatusBadge'
import type { ScopeKind } from '../abm/ScopeDialog'
import { abmMark, isExtracted, memberCounts, pageState, teklaMark, type Mark } from './pageState'
import type { KindGroup } from './sheets'
import { Thumbnail } from './Thumbnail'
import { usePageRun } from './usePageRun'

/** What a card can ask its screen to do: the shared Add to ABM / Push to Tekla dialog, and delete. */
export interface PageActions {
  ask: (kind: ScopeKind, page: DrawingPageListItem) => void
  /** Not given to someone who may run pages but not remove them (batches assigned to others). */
  remove?: (page: DrawingPageListItem) => void
}

/** Ticking pages: ``pick`` is called with Shift held for a range. */
export interface PageSelection {
  selected: ReadonlySet<string>
  pick: (pageId: string, range: boolean) => void
}

interface PageCardProps {
  page: DrawingPageListItem
  projectId: string
  setName: string
  canRun: boolean
  /** The sheet's number ("S-101") and its name ("Foundation plan"), as read or as a person named them. */
  sheet: { number: string; name: string }
  selection?: PageSelection
  actions?: PageActions
  /** In a batch: move the page one place earlier or later. */
  move?: { earlier?: () => void; later?: () => void; pending: boolean }
  /** The project page's tab it is shown under: page review then goes through that tab's pages. */
  tab?: KindGroup
  /** Shown on its batch's page: page review then goes through the batch's pages only. */
  batchId?: string
  /** On the project page, the batch the page is in: shown as a link to the batch's page. */
  inBatch?: { id: string; name: string }
}

const MARK_TEXT: Record<'abm' | 'tekla', [string, string, string]> = {
  abm: ['Not in the ABM', 'In the ABM', 'In the ABM, but the page changed since. Add it again to update.'],
  tekla: ['Not pushed to Tekla', 'Pushed to Tekla', 'Pushed to Tekla, but the page changed since. Push again to update.'],
}

function Marker({ kind, mark, icon }: { kind: 'abm' | 'tekla'; mark: Mark; icon: IconName }) {
  const text = MARK_TEXT[kind][mark]
  return (
    <span className={`mk${mark === 1 ? ' is-in' : mark === 2 ? ' is-old' : ''}`} role="img" aria-label={text} title={text}>
      <Icon name={icon} size={17} />
    </span>
  )
}

export function PageCard({ page, projectId, setName, canRun, sheet, selection, actions, move, tab = 'all', batchId, inBatch }: PageCardProps) {
  const queryClient = useQueryClient()
  const { action, mutation, confirmDialog } = usePageRun(page, canRun)
  const state = pageState(page)
  const extracted = isExtracted(page)
  const picked = selection?.selected.has(page.id) ?? false
  const abm = abmMark(page)
  const tekla = teklaMark(page)
  const changed = abm === 2 || tekla === 2
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState(sheet.name)
  const field = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (renaming) {
      field.current?.focus()
      field.current?.select()
    }
  }, [renaming])
  const save = useMutation({
    mutationFn: (next: string) => nameSheet(page.id, next),
    meta: { suppressErrorToast: true },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['drawing-set', page.drawing_set] }),
    onError: (error) => notify.error('Could not rename the sheet', toApiError(error).message),
  })
  function finishRename(keep: boolean) {
    setRenaming(false)
    const next = draft.trim()
    // Saved empty, the sheet goes back to the name read from the drawing.
    if (keep && next !== sheet.name.trim()) save.mutate(next)
    else setDraft(sheet.name)
  }
  function onKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') finishRename(true)
    if (event.key === 'Escape') {
      event.stopPropagation()
      finishRename(false)
    }
  }

  const openTo = `/projects/${projectId}/pages/${page.id}`
  const query = batchId ? `?batch=${batchId}` : tab === 'all' ? '' : `?sheets=${tab}`
  const lookQuery = `${query}${query ? '&' : '?'}look=1`
  const label = `Page ${page.page_number}`
  const running = state === 'running'
  const showRun = action && (state === 'none' || state === 'failed')

  const sub =
    state === 'failed' ? (
      <StatusBadge tone="error" label="Could not read this page" />
    ) : running ? (
      <StatusBadge tone="info" label="Extracting…" />
    ) : state === 'none' ? (
      <StatusBadge tone="neutral" label="Not run yet" />
    ) : changed ? (
      <StatusBadge tone="warning" label="Changed since last added" />
    ) : (
      <span>{memberCounts(page) || 'No members'}</span>
    )

  return (
    <li className={`pcard${picked ? ' is-picked' : ''}`} data-state={state} data-hidden={page.hidden || undefined} aria-label={label}>
      {selection && (
        <input
          type="checkbox"
          className="pcard__check"
          checked={picked}
          onChange={() => {}}
          onClick={(event) => selection.pick(page.id, event.shiftKey)}
          aria-label={`Select ${sheet.number || label} of ${setName}`}
        />
      )}
      {(canRun || actions) && (
        <div className="pcard__quick" role="group" aria-label={`Actions for ${label}`}>
          {extracted && canRun && action && <IconButton icon="rerun" small variant="flat" tip="left" label={`Run extraction again, ${label}`} onClick={action.onClick} />}
          {extracted && actions && !running && (
            <>
              <IconButton icon="abmAdd" small variant="flat" tip="left" label={`Add ${label} to ABM`} onClick={() => actions.ask('abm', page)} />
              <IconButton icon="tekla" small variant="flat" tip="left" label={`Push ${label} to Tekla`} onClick={() => actions.ask('tekla', page)} />
            </>
          )}
          {canRun && <IconButton icon="edit" small variant="flat" tip="left" label={`Rename ${label}`} onClick={() => setRenaming(true)} />}
          {actions?.remove && canRun && <IconButton icon="trash" small variant="flat" tip="left" label={`Delete ${label}`} onClick={() => actions.remove?.(page)} />}
        </div>
      )}
      <div className="pcard__media">
      {extracted ? (
        <Link to={`${openTo}${query}`} className="pcard__thumb" aria-label={`Open ${label} of ${setName}`}>
          <Thumbnail page={page} alt="" />
          {running && (
            <span className="pcard__over">
              <i className="ring" aria-hidden="true" />
            </span>
          )}
        </Link>
      ) : (
        <div className="pcard__thumb is-dim">
          <Thumbnail page={page} alt="" />
          <span className="pcard__over">
            {running && <i className="ring" aria-hidden="true" />}
            {showRun && (
              <Button loading={mutation.isPending} onClick={action.onClick}>
                <Icon name={state === 'failed' ? 'rerun' : 'run'} size={15} />
                {state === 'failed' ? 'Try again' : 'Run extraction'}
              </Button>
            )}
          </span>
        </div>
      )}
      {state === 'look' && (
        <Link to={`${openTo}${lookQuery}`} className="pin pin--look pin--on-card" aria-label={`${page.look_count} to look at on ${label}: open at the first`} title="Open at the first member to look at">
          <Icon name="warn" size={13} />
          {page.look_count}
        </Link>
      )}
      </div>
      <div className="pcard__meta">
        <div className="pcard__txt">
          <div className="pcard__no">{sheet.number || label}</div>
          {renaming ? (
            <input
              ref={field}
              className="input pcard__rename"
              aria-label={`Sheet name, ${label}`}
              value={draft}
              maxLength={200}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKey}
              onBlur={() => finishRename(true)}
            />
          ) : (
            <div className="pcard__name" title={sheet.name}>
              {sheet.name || ' '}
            </div>
          )}
        </div>
        {extracted && (
          <div className="marks" role="group" aria-label="In the ABM and in Tekla">
            <Marker kind="abm" mark={abm} icon="abm" />
            <Marker kind="tekla" mark={tekla} icon="tekla" />
          </div>
        )}
      </div>
      <div className="pcard__sub">
        {sub}
        {page.hidden && <StatusBadge tone="neutral" label="Hidden" />}
      </div>
      {inBatch && (
        <p className="pcard__batch">
          Batch: <Link to={`/projects/${projectId}/batches/${inBatch.id}`}>{inBatch.name}</Link>
        </p>
      )}
      {move && (
        <span className="page-card__move">
          <Button disabled={!move.earlier || move.pending} onClick={move.earlier} aria-label={`Move ${label} earlier`}>
            ◀
          </Button>
          <Button disabled={!move.later || move.pending} onClick={move.later} aria-label={`Move ${label} later`}>
            ▶
          </Button>
        </span>
      )}
      {mutation.error && !running && <p className="page-card__error">{toApiError(mutation.error).message}</p>}
      {page.error_message && state === 'failed' && <p className="page-card__error">{page.error_message}</p>}
      {confirmDialog}
    </li>
  )
}
