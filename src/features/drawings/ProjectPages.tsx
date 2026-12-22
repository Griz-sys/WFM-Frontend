import { useMutation, useQueries, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'

import { hidePages } from '../../api/drawings'
import { toApiError } from '../../api/errors'
import { runAllPages, runSelectedPages } from '../../api/processing'
import type { DrawingPageListItem, DrawingSet, Project } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { EmptyState, ErrorState, LoadingState } from '../../components/feedback/States'
import { notify } from '../../components/feedback/toastStore'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { DropOverlay } from '../../components/ui/DropOverlay'
import { Icon } from '../../components/ui/Icon'
import { IconButton } from '../../components/ui/IconButton'
import { MoreMenu } from '../../components/ui/MoreMenu'
import { Pills, type PillItem } from '../../components/ui/Pills'
import { useDropFiles } from '../../lib/useDropFiles'
import { projectCan } from '../projects/useProjectPermissions'
import { AddToBatchDialog, BatchList } from './Batches'
import { MoveToMenu } from './MoveToMenu'
import { PageCard } from './PageCard'
import { isExtracted, PAGE_FILTERS, rangeBetween, type PageFilter } from './pageState'
import { batchesQuery, drawingSetsQuery, pagesQuery } from './queries'
import { ReviewStrip } from './ReviewStrip'
import { mergeRuns, runMessage } from './runResult'
import { KIND_GROUPS, kindGroup, repeatedNumbers, tabFromParam, type KindGroup } from './sheets'
import { useUploads } from './useUploads'
import { usePageActions } from './usePageActions'

/** The sets' page queries as one: each set's pages, whether any still loads, and the first error.
 *  A function of its own, so the combined result is kept while nothing changed. */
function combinePages(results: UseQueryResult<DrawingPageListItem[]>[]) {
  return { lists: results.map((r) => r.data), pending: results.some((r) => r.isPending), error: results.find((r) => r.error)?.error ?? null }
}

interface PageItem {
  page: DrawingPageListItem
  set: DrawingSet
  number: string
  name: string
}

/** The project's pages: the review strip, batches, filters, the page cards, and what can be done to
 *  several at once. Pages from every drawing set are one grid. */
export function ProjectPages({ project }: { project: Project }) {
  const queryClient = useQueryClient()
  const { user } = useAuth()
  const canEdit = projectCan(project, 'project.edit')
  const isLead = projectCan(project, 'project.review')
  const sets = useQuery(drawingSetsQuery(project.id))
  const batches = useQuery(batchesQuery(project.id))
  const { lists, pending: pagesPending, error: pagesError } = useQueries({ queries: (sets.data ?? []).map((set) => pagesQuery(set)), combine: combinePages })
  // Once a batch is assigned, uploads and batches are an owner's or reviewer's.
  const assigned = batches.data?.some((b) => b.assignees.length > 0) ?? false
  const canManage = canEdit && (isLead || !assigned)

  const [params, setParams] = useSearchParams()
  const tab = tabFromParam(params.get('tab'))
  const setTab = (next: KindGroup) =>
    setParams(
      (p) => {
        if (next === 'all') p.delete('tab')
        else p.set('tab', next)
        return p
      },
      { replace: true },
    )
  const [filter, setFilter] = useState<PageFilter>('all')
  const [search, setSearch] = useState('')
  const [showHidden, setShowHidden] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const lastPicked = useRef<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)

  // Every page with its sheet's number and name.
  const items = useMemo<PageItem[]>(() => {
    const out: PageItem[] = []
    ;(sets.data ?? []).forEach((set, i) => {
      const list = lists[i] ?? []
      const repeated = repeatedNumbers(list)
      for (const page of list) {
        const number = page.current_run?.sheet_number
        out.push({
          page,
          set,
          number: number && !repeated.has(number) ? number : '',
          name: page.sheet_name || page.current_run?.sheet_title || '',
        })
      }
    })
    return out
  }, [sets.data, lists])

  const labels = useMemo(() => new Map(items.map((i) => [i.page.id, i.number || `Page ${i.page.page_number}`])), [items])
  const labelOf = useCallback((page: DrawingPageListItem) => labels.get(page.id) ?? `Page ${page.page_number}`, [labels])
  const batchById = useMemo(() => new Map((batches.data ?? []).map((b) => [b.id, b])), [batches.data])
  const { actions, askSelected, requestDelete, dialogs } = usePageActions(project.id, labelOf, labels)
  const uploads = useUploads(project.id)
  const dragging = useDropFiles(uploads.add, { enabled: canManage })

  const hiddenCount = items.filter((i) => i.page.hidden).length
  const inPlay = items.filter((i) => !i.page.hidden)
  const shown = items.filter((i) => showHidden || !i.page.hidden)
  const kindCounts = new Map<string, number>()
  for (const i of shown) kindCounts.set(kindGroup(i.page), (kindCounts.get(kindGroup(i.page)) ?? 0) + 1)
  // A tab with no pages left (all moved out) is not shown: show every page instead.
  const kind = tab !== 'all' && shown.length > 0 && !kindCounts.has(tab) ? 'all' : tab
  const inTab = shown.filter((i) => kind === 'all' || kindGroup(i.page) === kind)
  const query = search.trim().toLowerCase()
  const grid = inTab
    .filter((i) => PAGE_FILTERS.find((f) => f.key === filter)!.keep(i.page))
    .filter((i) => !query || `${i.number} ${i.name} page ${i.page.page_number}`.toLowerCase().includes(query))
  const pills: PillItem<PageFilter>[] = PAGE_FILTERS.map((f) => ({ key: f.key, label: f.label, count: inTab.filter((i) => f.keep(i.page)).length }))

  const clear = () => {
    setSelected(new Set())
    lastPicked.current = null
  }
  const pick = (id: string, range: boolean) => {
    // read now: the updater below runs later, after this page is the last one picked
    const last = lastPicked.current
    const order = grid.map((i) => i.page.id)
    setSelected((current) => {
      const next = new Set(current)
      if (range && last) for (const other of rangeBetween(order, last, id)) next.add(other)
      else if (!next.delete(id)) next.add(id)
      return next
    })
    lastPicked.current = id
  }
  useEffect(() => {
    if (!selected.size) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('[role="dialog"]')) clear()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected.size])

  const ids = [...selected]
  const chosen = items.filter((i) => selected.has(i.page.id))
  const chosenRun = chosen.filter((i) => isExtracted(i.page)).length

  // ---- running pages ----
  const [confirm, setConfirm] = useState<'run' | 'run-all-again' | null>(null)
  // Pages with people's edits that the run left alone: asked about once, then run keeping their fixes.
  const [edited, setEdited] = useState<{ ids: string[]; numbers: number[] } | null>(null)
  const refreshRuns = () => Promise.all([queryClient.invalidateQueries({ queryKey: ['drawing-set'] }), queryClient.invalidateQueries({ queryKey: ['projects'] })])
  const run = useMutation({
    mutationFn: ({ pageIds, runAgain, discard }: { pageIds: string[]; runAgain: boolean; discard: boolean }) => runSelectedPages(project.id, pageIds, runAgain, discard),
    onSuccess: async (result, { pageIds, discard }) => {
      setConfirm(null)
      setEdited(null)
      const { title, description } = runMessage(result)
      notify.info(title, description)
      const reviewed = result.skipped.filter((s) => s.reason === 'review_in_progress').map((s) => s.page)
      if (reviewed.length && !discard) {
        const owned = chosen.filter((i) => pageIds.includes(i.page.id) && reviewed.includes(i.page.page_number)).map((i) => i.page.id)
        if (owned.length) setEdited({ ids: owned, numbers: reviewed })
      }
      clear()
      await refreshRuns()
    },
  })
  const runEvery = useMutation({
    mutationFn: async (runAgain: boolean) => {
      const runnable = (sets.data ?? []).filter((s) => s.status === 'ready')
      const results = await Promise.all(runnable.map((s) => runAllPages(s.id, runAgain)))
      return mergeRuns(results)
    },
    onSuccess: async (result) => {
      setConfirm(null)
      const { title, description } = runMessage(result)
      notify.info(title, description)
      await refreshRuns()
    },
  })
  const outdated = inPlay.filter((i) => i.page.status === 'processed' && i.page.current_run?.engine_outdated).length
  const runOutdated = useMutation({
    mutationFn: async () => {
      const runnable = (sets.data ?? []).filter((s) => s.status === 'ready')
      const results = await Promise.all(runnable.map((s) => runAllPages(s.id, false, true)))
      return mergeRuns(results)
    },
    onSuccess: async (result) => {
      const { title, description } = runMessage(result)
      notify.info(title, description)
      await refreshRuns()
    },
  })

  const hide = useMutation({
    mutationFn: (hidden: boolean) => hidePages(project.id, ids, hidden),
    onSuccess: ({ updated }, hidden) => {
      notify.success(`${updated} ${updated === 1 ? 'page' : 'pages'} ${hidden ? 'hidden' : 'shown again'}`)
      clear()
      return Promise.all([queryClient.invalidateQueries({ queryKey: ['project', project.id, 'drawing-sets'] }), queryClient.invalidateQueries({ queryKey: ['drawing-set'] })])
    },
  })
  const [batching, setBatching] = useState(false)

  const loading = sets.isPending || pagesPending
  const error = sets.error ?? pagesError
  const batchOf = (id: string | null) => (id ? batchById.get(id) : undefined)
  const noPages = !loading && !error && items.length === 0

  return (
    <>
      {inPlay.length > 0 && (
        <ReviewStrip
          projectId={project.id}
          pages={inPlay.map((i) => i.page)}
          onShowLook={() => {
            setFilter('look')
            setTab('all')
          }}
        />
      )}

      {batches.data && batches.data.length > 0 && (
        <details className="project-more" open>
          <summary>Batches ({batches.data.length})</summary>
          <BatchList projectId={project.id} batches={batches.data} userId={user?.id} canAssign={isLead} />
        </details>
      )}

      <section aria-labelledby="pages-heading" className="project-pages">
        <h2 id="pages-heading" className="visually-hidden">
          Pages ({inPlay.length})
        </h2>
        <div className={`pages-head${selected.size ? ' has-picked' : ''}`}>
          {selected.size > 0 ? (
            <div className="selbar" role="toolbar" aria-label="Selected pages">
              <span>
                {selected.size} {selected.size === 1 ? 'page' : 'pages'} selected
              </span>
              <span className="rd-sep" />
              <IconButton icon="run" small tip="up" label="Run extraction" disabled={run.isPending} onClick={() => (chosenRun ? setConfirm('run') : run.mutate({ pageIds: ids, runAgain: false, discard: false }))} />
              <IconButton icon="abmAdd" small tip="up" label="Add selected pages to ABM" onClick={() => askSelected('abm', ids)} />
              <IconButton icon="tekla" small tip="up" label="Push selected pages to Tekla" onClick={() => askSelected('tekla', ids)} />
              {canManage && <IconButton icon="trash" small variant="danger" tip="up" label="Delete selected pages" onClick={() => requestDelete(ids, clear)} />}
              <MoveToMenu
                projectId={project.id}
                pageIds={ids}
                disabled={!ids.length}
                triggerClassName="ibtn ibtn--sm"
                triggerLabel={`Move the ${ids.length} selected pages to another tab`}
                trigger={<Icon name="pages" size={18} />}
                onDone={clear}
              />
              <MoreMenu
                label="More for the selected pages"
                items={[
                  { label: 'Hide pages', icon: 'eye', onSelect: () => hide.mutate(true) },
                  ...(hiddenCount > 0 ? [{ label: 'Show pages again', icon: 'eye' as const, onSelect: () => hide.mutate(false) }] : []),
                  ...(canManage ? [{ label: 'Add to batch…', icon: 'plus' as const, onSelect: () => setBatching(true) }] : []),
                ]}
              />
              <IconButton icon="close" small variant="flat" tip="left" label="Clear selection" onClick={clear} />
            </div>
          ) : (
            <>
              <Pills label="Show pages" items={pills} value={filter} onChange={setFilter} />
              <label className="search-field pages-head__search">
                <Icon name="search" size={16} />
                <input className="input" type="search" aria-label="Search pages" placeholder="Sheet number or name" value={search} onChange={(e) => setSearch(e.target.value)} />
              </label>
            </>
          )}
          <span className="pages-head__spacer" />
          {canEdit && grid.length > 0 && (
            <label className="pages-head__all">
              <input type="checkbox" className="check" checked={selected.size > 0 && grid.every((i) => selected.has(i.page.id))} onChange={(e) => setSelected(e.target.checked ? new Set(grid.map((i) => i.page.id)) : new Set())} />
              Select all
            </label>
          )}
          {canEdit && sets.data && sets.data.length > 0 && (
            <MoreMenu
              label="Page options"
              items={[
                { label: 'Run the pages not run yet', icon: 'run', onSelect: () => runEvery.mutate(false), disabled: runEvery.isPending },
                { label: 'Run every page again…', icon: 'rerun', onSelect: () => setConfirm('run-all-again') },
                ...(outdated > 0 ? [{ label: `Run outdated pages again (${outdated})`, icon: 'rerun' as const, onSelect: () => runOutdated.mutate(), disabled: runOutdated.isPending }] : []),
                ...(hiddenCount > 0 ? [{ label: showHidden ? 'Leave out hidden pages' : `Show hidden pages (${hiddenCount})`, icon: 'eye' as const, separated: true, onSelect: () => setShowHidden((v) => !v) }] : []),
              ]}
            />
          )}
          {canManage && (
            <>
              <Button variant="primary" onClick={() => picker.current?.click()} disabled={!uploads.limits}>
                <Icon name="upload" size={18} />
                Add drawings
              </Button>
              <input
                ref={picker}
                type="file"
                multiple
                accept={uploads.limits?.allowed_extensions.map((e) => `.${e}`).join(',') ?? '.pdf'}
                className="visually-hidden"
                tabIndex={-1}
                aria-label="Choose PDF drawings to add"
                onChange={(e) => {
                  uploads.add(Array.from(e.target.files ?? []))
                  e.target.value = ''
                }}
              />
            </>
          )}
        </div>

        {kindCounts.size > 1 && (
          <Pills
            label="Sheets"
            items={[{ key: 'all', label: 'All', count: shown.length }, ...KIND_GROUPS.filter((g) => kindCounts.has(g.key)).map((g) => ({ key: g.key, label: g.label, count: kindCounts.get(g.key) }))]}
            value={kind}
            onChange={setTab}
          />
        )}

        {loading && <LoadingState label="Loading pages…" />}
        {error && <ErrorState title="Could not load the pages" error={error} onRetry={() => void sets.refetch()} />}
        {noPages && !canManage && <EmptyState title="No drawings yet">Drawing sets uploaded to this project appear here.</EmptyState>}

        {!loading && !error && (items.length > 0 || canManage) && (
          <ol className="pages-grid" aria-label="Pages">
            {grid.map(({ page, set, number, name }) => (
              <PageCard
                key={page.id}
                page={page}
                projectId={project.id}
                setName={set.original_filename}
                canRun={canEdit && (batchOf(page.batch)?.can_work ?? true)}
                sheet={{ number, name }}
                selection={canEdit ? { selected, pick } : undefined}
                actions={canEdit && (batchOf(page.batch)?.can_work ?? true) ? (canManage ? actions : { ask: actions.ask }) : undefined}
                tab={kind}
                inBatch={batchOf(page.batch)}
              />
            ))}
            {uploads.tiles.map((tile) => (
              <li key={tile.id} className="uploading" aria-label={`Uploading ${tile.name}`}>
                <b>{tile.name}</b>
                <progress max={1} value={tile.progress} aria-label={`Uploading ${tile.name}`} />
                <span className="muted">{tile.progress >= 1 ? 'Checking the file…' : `Uploading · ${Math.round(tile.progress * 100)}%`}</span>
              </li>
            ))}
            {canManage && filter === 'all' && !query && (
              <li className="upload-card">
                <button type="button" onClick={() => picker.current?.click()} disabled={!uploads.limits}>
                  <Icon name="upload" size={28} />
                  <span>Add drawings</span>
                  <small>or drop PDFs anywhere on this page</small>
                  {uploads.limits && (
                    <small>
                      PDF, up to {uploads.limits.max_upload_mb} MB and {uploads.limits.max_pages} pages a set
                    </small>
                  )}
                </button>
              </li>
            )}
          </ol>
        )}
        {!loading && !error && items.length > 0 && grid.length === 0 && <p className="muted pages-empty">No pages match.</p>}
      </section>

      {dragging && <DropOverlay>Drop PDFs to add them to this project</DropOverlay>}
      {uploads.dialog}
      {dialogs}

      <ConfirmDialog
        open={confirm === 'run'}
        title={`Run ${chosenRun} ${chosenRun === 1 ? 'page' : 'pages'} again?`}
        confirmLabel="Run selected"
        tone="primary"
        pending={run.isPending}
        error={run.error ? toApiError(run.error).message : null}
        onConfirm={() => run.mutate({ pageIds: ids, runAgain: true, discard: false })}
        onCancel={() => setConfirm(null)}
      >
        <p>
          Pages already run are read again with the latest Steelo rules; each one’s previous result is kept in its history. Pages in the ABM stay in it. Pages people have edited are left as they are, and you are asked
          about them next.
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={edited !== null}
        title={`${edited?.ids.length} ${edited?.ids.length === 1 ? 'page has' : 'pages have'} edits`}
        confirmLabel="Run again, keeping the fixes"
        tone="danger"
        pending={run.isPending}
        error={run.error ? toApiError(run.error).message : null}
        onConfirm={() => edited && run.mutate({ pageIds: edited.ids, runAgain: true, discard: true })}
        onCancel={() => setEdited(null)}
      >
        <p>
          People have changed members on {edited?.numbers.length === 1 ? 'page' : 'pages'} {edited?.numbers.join(', ')}. Running {edited?.ids.length === 1 ? 'it' : 'them'} again reads {edited?.ids.length === 1 ? 'it' : 'them'} afresh
          and carries those fixes over to the new run.
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'run-all-again'}
        title="Run every page again?"
        confirmLabel="Run all again"
        pending={runEvery.isPending}
        error={runEvery.error ? toApiError(runEvery.error).message : null}
        onConfirm={() => runEvery.mutate(true)}
        onCancel={() => {
          setConfirm(null)
          runEvery.reset()
        }}
      >
        <p>
          Every page is read again with the latest Steelo rules, the project’s scale and pens. Each page’s previous result is kept in its history. Pages people have edited are left as they are: run those again with the
          selection bar.
        </p>
      </ConfirmDialog>
      {batching && batches.data && <AddToBatchDialog projectId={project.id} batches={batches.data} pageIds={ids} onClose={(done) => { setBatching(false); if (done) clear() }} />}
    </>
  )
}
