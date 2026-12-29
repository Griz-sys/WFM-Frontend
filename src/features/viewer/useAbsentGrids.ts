import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'

import { toApiError } from '../../api/errors'
import { changeAbsentGrid, getAbsentGrids, gridEditsOf, type PageGridEdits } from '../../api/processing'
import type { AbsentGrid, AbsentGridChange, DrawingPage } from '../../api/types'
import { notify } from '../../components/feedback/toastStore'
import { MEMBER_CHANGE } from '../review/useMemberCache'
import type { GhostShape } from './DrawingStage'

interface OpenReview {
  runId: string | undefined
  /** As listed when the review opened. Shown if a later answer no longer lists it, so the ticks
   *  and the reason a save was refused stay on screen. */
  grid: AbsentGrid
  index: number
  ticked: ReadonlySet<string>
}

interface Save {
  pageId: string
  runId: string | undefined
  /** The page's grid edits before the change, for Undo. */
  before: PageGridEdits
  /** What was done, as the toast and Undo name it. */
  label: string
  /** What is left to do after it. */
  note?: string
  change: AbsentGridChange
}

interface AbsentGridsOptions {
  pageId: string
  runId: string | undefined
  /** Whether the server can answer for the page now (a plan that has been run). */
  enabled: boolean
  /** Whether the Grids tab is open. A review closes with it. */
  shown: boolean
  onSaved: (save: Save) => void
}

const RUN_AGAIN = 'Run the page again when you have finished with its grids.'
const NO_GRIDS: AbsentGrid[] = []
const NO_SHAPES: GhostShape[] = []

function describe(grid: AbsentGrid, { action, members = [] }: AbsentGridChange): Pick<Save, 'label' | 'note'> {
  const name = `Grid “${grid.label}”`
  if (action === 'ignore') return { label: `${name} ignored` }
  if (action === 'reset') return grid.state === 'used' ? { label: `${name} removed`, note: RUN_AGAIN } : { label: `${name} offered again` }
  const snapped = `${members.length} member${members.length === 1 ? '' : 's'} snapped to it`
  return { label: `${name} ${grid.state === 'used' ? 'updated' : 'added'}, ${snapped}`, note: RUN_AGAIN }
}

/** Lists the project's grids that the plan doesn't draw though members end there, and saves what
 *  a person decides about them. Holds the review that is open, with its ticks. */
export function useAbsentGrids({ pageId, runId, enabled, shown, onSaved }: AbsentGridsOptions) {
  const queryClient = useQueryClient()
  const queryKey = ['drawing-page', pageId, 'absent-grids', runId]
  const list = useQuery({ queryKey, queryFn: () => getAbsentGrids(pageId), enabled: enabled && shown })
  const listed = list.data?.grids ?? NO_GRIDS

  const [opened, setOpened] = useState<OpenReview | null>(null)
  const latest = opened ? listed.find((g) => g.label === opened.grid.label) : undefined
  const review = opened && shown && opened.runId === runId && latest?.state !== 'ignored' ? opened : null
  if (opened && !review) setOpened(null)
  const underReview = review ? (latest ?? review.grid) : null
  const missing = review && !latest ? review : null
  const grids = useMemo(() => (missing ? listed.toSpliced(missing.index, 0, missing.grid) : listed), [listed, missing])

  const busy = useIsMutating({ mutationKey: MEMBER_CHANGE }) > 0

  const save = useMutation({
    // Undo waits for it: a change is recorded only once it is saved
    mutationKey: MEMBER_CHANGE,
    mutationFn: (s: Save) => changeAbsentGrid(s.pageId, s.change),
    meta: { suppressErrorToast: true },
    onSuccess: (page, saved) => {
      // the next change records its Undo from the page, so it cannot wait for the refetch
      queryClient.setQueryData(['drawing-page', saved.pageId], page)
      setOpened((r) => (r && r.runId === saved.runId && r.grid.label === saved.change.label ? null : r))
      onSaved(saved)
    },
    onError: (error, failed) => {
      const apiError = toApiError(error)
      if (apiError.fieldErrors.label) void queryClient.invalidateQueries({ queryKey: ['drawing-page', failed.pageId, 'absent-grids'] })
      const shownInReview = failed.change.action === 'snap' && underReview?.label === failed.change.label
      if (!shownInReview) notify.error(`Could not change grid “${failed.change.label}”`, apiError.fieldErrors.label?.join(' ') ?? apiError.message)
    },
  })
  const snap = save.variables?.change.action === 'snap'
  const snapping = snap && save.isPending
  const failure = snap && save.error ? toApiError(save.error) : null

  const change = (grid: AbsentGrid, action: AbsentGridChange['action'], members?: string[]) => {
    // one change to the page at a time: Undo writes all the grid edits over
    if (queryClient.isMutating({ mutationKey: MEMBER_CHANGE })) return
    const body: AbsentGridChange = { label: grid.label, action, ...(members ? { members } : {}) }
    const before = gridEditsOf(queryClient.getQueryData<DrawingPage>(['drawing-page', pageId])?.grid_edits)
    save.mutate({ pageId, runId, before, change: body, ...describe(grid, body) })
  }

  const line = underReview?.line
  const label = underReview?.label
  /** The line of the grid under review, for the drawing to preview. */
  const preview = useMemo<GhostShape[]>(() => {
    if (!line) return NO_SHAPES
    const a: [number, number] = [line.x1, line.y1]
    const b: [number, number] = [line.x2, line.y2]
    const text = `Grid ${label}`
    return [
      { kind: 'line', a, b },
      { kind: 'label', at: a, text },
      { kind: 'label', at: b, text },
    ]
  }, [line, label])

  return {
    reason: list.data?.reason ?? null,
    /** The first answer is on its way. */
    loading: list.isLoading,
    /** A change to the page is saving: no other can be made until it has. */
    busy,
    /** The grids to list, or undefined until the first answer. */
    grids: list.data ? grids : undefined,
    error: list.data ? null : list.error,
    retry: () => void list.refetch(),
    review: review && {
      label: review.grid.label,
      ticked: review.ticked,
      saving: snapping,
      error: failure ? ([failure.fieldErrors.members, failure.fieldErrors.label].flatMap((m) => m ?? []).join(' ') || failure.message) : null,
    },
    /** Opens the review of a grid in place of any other: all its members ticked, or for a used
     *  grid those already snapped to it. */
    openReview: (grid: AbsentGrid) => {
      if (snapping) return
      if (!save.isPending) save.reset()
      const ticked = grid.state === 'used' ? grid.members.filter((m) => m.snapped) : grid.members
      setOpened({ runId, grid, index: listed.indexOf(grid), ticked: new Set(ticked.map((m) => m.id)) })
    },
    closeReview: () => {
      if (!snapping) setOpened(null)
    },
    tick: (ids: Iterable<string>) => setOpened((r) => r && { ...r, ticked: new Set(ids) }),
    snap: (grid: AbsentGrid, members: string[]) => change(grid, 'snap', members),
    ignore: (grid: AbsentGrid) => change(grid, 'ignore'),
    /** Takes a used grid off the page, or offers an ignored one again. */
    reset: (grid: AbsentGrid) => change(grid, 'reset'),
    preview,
    /** The members ticked in the open review, for the drawing to light. */
    lit: review?.ticked,
  }
}

export type AbsentGridsState = ReturnType<typeof useAbsentGrids>
