import type { SetRunResult } from '../../api/processing'

const plural = (n: number) => (n === 1 ? 'page' : 'pages')

/** The toast after running pages: what was queued, already running, or couldn't be run. */
export function runMessage(result: SetRunResult): { title: string; description?: string } {
  const notes: string[] = []
  if (result.running.length) notes.push(`${result.running.length} ${plural(result.running.length)} already running.`)
  const reviewed = result.skipped.filter((s) => s.reason === 'review_in_progress')
  const notReady = result.skipped.filter((s) => s.reason !== 'review_in_progress')
  if (reviewed.length) {
    notes.push(`${reviewed.length} ${plural(reviewed.length)} with edits left as they are (${reviewed.map((s) => s.page).join(', ')}).`)
  }
  if (notReady.length) {
    notes.push(`${notReady.length} ${plural(notReady.length)} could not be run (${notReady.map((s) => s.page).join(', ')}): use “Try again” on the page first.`)
  }
  const description = notes.length ? notes.join(' ') : undefined
  if (result.queued.length) return { title: `Running ${result.queued.length} ${plural(result.queued.length)}`, description }
  if (result.running.length || result.skipped.length) return { title: 'No new pages to run', description }
  return {
    title: 'Every page has already been run',
    description: 'To read every page again (for example after a Steelo update), use “Run all again”.',
  }
}

/** What several drawing sets' runs did, as one: pages queued, already running, and skipped. */
export function mergeRuns(results: SetRunResult[]): SetRunResult {
  return results.reduce<SetRunResult>(
    (all, r) => ({ queued: [...all.queued, ...r.queued], running: [...all.running, ...r.running], skipped: [...all.skipped, ...r.skipped] }),
    { queued: [], running: [], skipped: [] },
  )
}
