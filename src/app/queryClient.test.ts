import { QueryObserver } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createQueryClient } from './queryClient'

const GC_TIME = 5 * 60_000

describe('PDF documents in the cache', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function watchPdf() {
    const client = createQueryClient()
    const doc = { destroy: vi.fn(async () => {}) }
    const observer = new QueryObserver(client, {
      queryKey: ['page-pdf', 'p1'],
      queryFn: () => doc,
      staleTime: Infinity,
      gcTime: GC_TIME,
    })
    const unsubscribe = observer.subscribe(() => {})
    return { client, doc, unsubscribe }
  }

  it('are kept while a viewer still uses them', async () => {
    const { doc } = watchPdf()
    await vi.advanceTimersByTimeAsync(GC_TIME * 2)
    expect(doc.destroy).not.toHaveBeenCalled()
  })

  it('are destroyed once the cache drops them', async () => {
    const { doc, unsubscribe } = watchPdf()
    await vi.advanceTimersByTimeAsync(0)
    unsubscribe()
    await vi.advanceTimersByTimeAsync(GC_TIME - 1)
    expect(doc.destroy).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(doc.destroy).toHaveBeenCalledTimes(1)
  })

  it('are destroyed when removed explicitly', async () => {
    const { client, doc, unsubscribe } = watchPdf()
    await vi.advanceTimersByTimeAsync(0)
    unsubscribe()
    client.removeQueries({ queryKey: ['page-pdf', 'p1'] })
    expect(doc.destroy).toHaveBeenCalledTimes(1)
  })

  it('leave other queries alone', async () => {
    const client = createQueryClient()
    const data = { destroy: vi.fn() }
    client.setQueryData(['drawing-set', 's1'], data)
    client.removeQueries({ queryKey: ['drawing-set', 's1'] })
    expect(data.destroy).not.toHaveBeenCalled()
  })
})

describe('a failed background refresh', () => {
  async function refreshFails(meta?: { suppressErrorToast?: boolean }) {
    const { notify } = await import('../components/feedback/toastStore')
    const error = vi.spyOn(notify, 'error').mockImplementation(() => 0)
    const client = createQueryClient()
    client.setQueryData(['drawing-page', 'p1', 'tekla'], { grids_csv: '' })
    await client
      .fetchQuery({
        queryKey: ['drawing-page', 'p1', 'tekla'],
        queryFn: () => Promise.reject(new Error('Run the page first.')),
        staleTime: 0,
        retry: false,
        meta,
      })
      .catch(() => {})
    const calls = error.mock.calls.length
    error.mockRestore()
    return calls
  }

  it('is said, with the data still on screen', async () => {
    expect(await refreshFails()).toBe(1)
  })

  it('is not said for a query that expects it (the Tekla export while a page runs again)', async () => {
    expect(await refreshFails({ suppressErrorToast: true })).toBe(0)
  })
})
