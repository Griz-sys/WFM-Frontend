import { describe, expect, it } from 'vitest'

import { mergeRuns, runMessage } from './runResult'

describe('mergeRuns', () => {
  it('adds up what several sets queued, found running and skipped', () => {
    expect(
      mergeRuns([
        { queued: [1, 2], running: [3], skipped: [{ page: 4, reason: 'review_in_progress' }] },
        { queued: [5], running: [], skipped: [{ page: 6, reason: 'failed' }] },
      ]),
    ).toEqual({
      queued: [1, 2, 5],
      running: [3],
      skipped: [
        { page: 4, reason: 'review_in_progress' },
        { page: 6, reason: 'failed' },
      ],
    })
  })

  it('is empty for no sets', () => {
    expect(mergeRuns([])).toEqual({ queued: [], running: [], skipped: [] })
  })
})

describe('runMessage', () => {
  it('names the pages with edits that were left as they are', () => {
    const { title, description } = runMessage({ queued: [1], running: [], skipped: [{ page: 2, reason: 'review_in_progress' }] })
    expect(title).toBe('Running 1 page')
    expect(description).toContain('1 page with edits left as they are (2)')
  })
})
