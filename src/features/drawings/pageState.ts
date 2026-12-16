import type { DrawingPageListItem } from '../../api/types'
import { isActiveJob } from './status'

/** What a page card is doing: the one state it shows, from the page's own fields. */
export type PageState = 'running' | 'failed' | 'none' | 'look' | 'clear'

const RUN = ['processed', 'reviewed', 'added']

/** A page that has been read (it has members), even if it is being read again. */
export const isExtracted = (page: DrawingPageListItem): boolean => RUN.includes(page.status)

/** ``running`` says a run is queued or in progress. It is not ``status``: a page in the ABM keeps
 *  ``added`` while it runs again. */
export function pageState(page: DrawingPageListItem): PageState {
  if (page.running || isActiveJob(page.latest_job)) return 'running'
  if (page.status === 'failed' || (page.latest_job?.status === 'failed' && !isExtracted(page))) return 'failed'
  if (!isExtracted(page)) return 'none'
  return page.look_count > 0 ? 'look' : 'clear'
}

/** 0 not in, 1 in, 2 in but changed since. */
export type Mark = 0 | 1 | 2

export const abmMark = (page: DrawingPageListItem): Mark => (page.status !== 'added' ? 0 : page.abm_changed ? 2 : 1)

/** Beams and columns are pushed on their own: the page is "changed" if either kind pushed has changed since. */
export function teklaMark(page: DrawingPageListItem): Mark {
  const beams = Boolean(page.tekla_beams_pushed_at)
  const columns = Boolean(page.tekla_columns_pushed_at)
  if (!beams && !columns) return 0
  return (beams && page.tekla_beams_changed) || (columns && page.tekla_columns_changed) ? 2 : 1
}

/** "64 columns · 9 beams": only the kinds the page has. */
export function memberCounts(page: DrawingPageListItem): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
  return [page.column_count ? plural(page.column_count, 'column') : '', page.beam_count ? plural(page.beam_count, 'beam') : ''].filter(Boolean).join(' · ')
}

/** The ids from ``a`` to ``b`` in ``order``, both included (Shift-click picks a range). A missing end gives just the other. */
export function rangeBetween(order: readonly string[], a: string | null, b: string): string[] {
  const from = a === null ? -1 : order.indexOf(a)
  const to = order.indexOf(b)
  if (to < 0) return []
  if (from < 0) return [b]
  return order.slice(Math.min(from, to), Math.max(from, to) + 1)
}

/** What each pill of the page filter keeps. */
export const PAGE_FILTERS = [
  { key: 'all', label: 'All', keep: () => true },
  { key: 'look', label: 'Needs a look', keep: (p: DrawingPageListItem) => pageState(p) === 'look' },
  { key: 'none', label: 'Not run', keep: (p: DrawingPageListItem) => ['none', 'failed'].includes(pageState(p)) },
  { key: 'abm', label: 'Not in ABM', keep: (p: DrawingPageListItem) => abmMark(p) !== 1 && isExtracted(p) },
  { key: 'tekla', label: 'Not in Tekla', keep: (p: DrawingPageListItem) => teklaMark(p) !== 1 && isExtracted(p) },
] as const

export type PageFilter = (typeof PAGE_FILTERS)[number]['key']
