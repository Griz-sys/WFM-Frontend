import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useEffectEvent, useMemo, useState } from 'react'

import { getPage } from '../../api/drawings'
import { toApiError } from '../../api/errors'
import { editMember, reviewMember, reviewMembers } from '../../api/members'
import { gridEditsOf, removeColumn, removeInBox, setPageGridEdits, undoRemoveInBox } from '../../api/processing'
import type { ExtractedMember } from '../../api/types'
import { notify } from '../../components/feedback/toastStore'
import { MEMBER_CHANGE, type MemberCache } from '../review/useMemberCache'
import { CannotReverse, opposite, planReversal, type MemberStep, type PageStep, type ReversalGroup } from './pageHistory'

interface Stacks {
  past: PageStep[]
  future: PageStep[]
}

const EMPTY: Stacks = { past: [], future: [] }

interface PageHistoryOptions {
  pageId: string
  /** Whether the person may change the page now. The keyboard shortcuts work only then. */
  enabled: boolean
  /** The page's members as shown. Steps on members that a newer run replaced are not offered. */
  members: ExtractedMember[]
  cache: MemberCache
  /** Refreshes what an undone or redone step reaches. */
  onStep: (step: PageStep, redo: boolean) => void
}

async function saveGroup(pageId: string, group: ReversalGroup, reason: string): Promise<ExtractedMember[]> {
  const { members, changes, status, single } = group
  if (!single) {
    const edits = Object.keys(changes).length > 0
    return reviewMembers(pageId, members, { ...(edits ? { changes } : {}), ...(status ? { status } : {}), reason })
  }
  const saved: ExtractedMember[] = []
  for (const { id, version } of members) {
    const edited = await editMember(id, version, changes, reason)
    saved.push(status ? await reviewMember(id, edited.version, status, reason) : edited)
  }
  return saved
}

/** Removes or brings back each column. Those already as asked (a retry after a failure half-way)
 *  are passed over. */
async function setColumns(pageId: string, points: [number, number][], bringBack: boolean) {
  let missing = 0
  for (const point of points) {
    try {
      await removeColumn(pageId, point, bringBack)
    } catch (error) {
      if (toApiError(error).code !== 'no_column_here') throw error
      missing += 1
    }
  }
  if (missing === points.length) throw new CannotReverse(points.length === 1 ? 'The column is no longer there.' : 'The columns are no longer there.')
}

/** Whether the element takes typed text, where Ctrl+Z belongs to the browser. */
function takesText(target: HTMLElement): boolean {
  if (target instanceof HTMLInputElement) return !['checkbox', 'radio', 'button'].includes(target.type)
  return ['TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable
}

/** Undoes and redoes the changes a person makes on a drawing page, in the order they were made.
 *  Each page keeps its own steps until the viewer is left. */
export function usePageHistory({ pageId, enabled, members, cache, onStep }: PageHistoryOptions) {
  const queryClient = useQueryClient()
  const [pages, setPages] = useState<Record<string, Stacks>>({})
  const stacks = pages[pageId] ?? EMPTY
  const [past, future] = useMemo(() => {
    const listed = new Set(members.map((m) => m.id))
    const usable = (s: PageStep) => s.kind !== 'members' || s.members.every((m) => listed.has(m.id))
    return [stacks.past.filter(usable), stacks.future.filter(usable)]
  }, [stacks, members])

  const change = (id: string, update: (s: Stacks) => Stacks) => setPages((all) => ({ ...all, [id]: update(all[id] ?? EMPTY) }))

  const reverseMembers = async (step: MemberStep, redo: boolean) => {
    // the shown list may be behind: other people and the server itself change members too
    const plan = planReversal(step, await cache.fetch())
    for (const group of plan.groups) (await saveGroup(pageId, group, redo ? 'Redo' : 'Undo')).forEach(cache.replace)
    const rejected = step.added && !redo
    return { after: opposite(step), note: rejected ? 'It stays in the list as rejected: an added member cannot be deleted.' : plan.note }
  }

  const reverse = async (step: PageStep, redo: boolean): Promise<{ after: PageStep; note?: string }> => {
    switch (step.kind) {
      case 'members':
        return reverseMembers(step, redo)
      case 'grids': {
        const page = await queryClient.fetchQuery({ queryKey: ['drawing-page', pageId], queryFn: () => getPage(pageId), staleTime: 0 })
        const edits = gridEditsOf(page.grid_edits)
        // kept, so the next change records its Undo from this and not from the page read above
        queryClient.setQueryData(['drawing-page', pageId], await setPageGridEdits(pageId, step.edits))
        return { after: { ...step, edits } }
      }
      case 'columns':
        await setColumns(pageId, step.points, step.removed)
        return { after: { ...step, removed: !step.removed } }
      case 'box':
        if (!step.removed) return { after: { ...step, removed: await removeInBox(pageId, step.box, step.take) } }
        await undoRemoveInBox(pageId, step.removed)
        return { after: { ...step, removed: null } }
    }
  }

  const mutation = useMutation({
    mutationKey: MEMBER_CHANGE,
    mutationFn: ({ step, redo }: { page: string; step: PageStep; redo: boolean }) => reverse(step, redo),
    meta: { suppressErrorToast: true },
    onSuccess: ({ after, note }, { page, step, redo }) => {
      change(page, (s) =>
        redo
          ? { past: [...s.past, after], future: s.future.filter((x) => x !== step) }
          : { past: s.past.filter((x) => x !== step), future: [...s.future, after] },
      )
      notify.success(`${redo ? 'Redone' : 'Undone'}: ${step.label}`, note)
      onStep(step, redo)
    },
    onError: (error, { page, step, redo }) => {
      const title = `Could not ${redo ? 'redo' : 'undo'}: ${step.label}`
      const { status, message } = toApiError(error)
      if (error instanceof CannotReverse || status === 400 || status === 404) {
        // trying again would fail the same way: dropped, so the next Undo reaches the change before it
        change(page, (s) => ({ past: s.past.filter((x) => x !== step), future: s.future.filter((x) => x !== step) }))
        notify.info(title, message)
        return
      }
      notify.error(title, message)
      if (step.kind === 'members') void cache.refetch()
    },
  })

  const run = (redo: boolean) => {
    const step = (redo ? future : past).at(-1)
    // a change still being saved is not recorded yet, and undoing now would take the one before it
    if (!step || queryClient.isMutating({ mutationKey: MEMBER_CHANGE })) return
    mutation.mutate({ page: pageId, step, redo })
  }

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return
    const key = event.key.toLowerCase()
    const redo = key === 'y' || (key === 'z' && event.shiftKey)
    if (!redo && key !== 'z') return
    if (takesText(event.target as HTMLElement) || document.querySelector('[role="dialog"]')) return
    if (!(redo ? future : past).length) return
    event.preventDefault()
    run(redo)
  })
  useEffect(() => {
    if (!enabled) return
    const listener = (event: KeyboardEvent) => onKey(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [enabled])

  return {
    /** Adds a change just made, on this page unless ``id`` names the one it was saved on. Nothing
     *  is left to redo after it. */
    record: (step: PageStep, id: string = pageId) => change(id, (s) => ({ past: [...s.past, step], future: [] })),
    undo: () => run(false),
    redo: () => run(true),
    /** The change that Undo would take back now. */
    undoLabel: past.at(-1)?.label,
    /** The change that Redo would make again now. */
    redoLabel: future.at(-1)?.label,
    undoing: mutation.isPending && !mutation.variables.redo,
    redoing: mutation.isPending && mutation.variables.redo,
  }
}
