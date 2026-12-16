import type { DrawingPageListItem } from '../../api/types'
import { pageState } from '../drawings/pageState'

/** "S-101 Foundation plan" or "Page 3": a page in the page list under the drawing. */
export function pagerLabel(page: DrawingPageListItem): string {
  const number = page.current_run?.sheet_number
  const name = page.sheet_name || page.current_run?.sheet_title || ''
  return [number || `Page ${page.page_number}`, name].filter(Boolean).join(' ')
}

export function pagerNote(page: DrawingPageListItem): string {
  const state = pageState(page)
  return state === 'look' ? `${page.look_count} to look at` : state === 'running' ? 'running' : state === 'failed' ? 'failed' : state === 'none' ? 'not run' : ''
}
