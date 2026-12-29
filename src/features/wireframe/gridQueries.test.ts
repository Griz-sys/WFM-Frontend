import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'

import { invalidateGridOutputs } from './gridQueries'

describe('what a grid change makes out of date', () => {
  it('is the project grid table, the project export, and the drawing pages’ exports and absent grids, and nothing else', async () => {
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    await invalidateGridOutputs(client, 'pr')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['project-grids', 'pr'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['project-tekla', 'pr'] })
    expect(invalidate).toHaveBeenCalledTimes(3)
    const pages = invalidate.mock.calls.map(([filters]) => filters).find((filters) => filters?.predicate)
    expect(pages?.queryKey).toEqual(['drawing-page'])
  })

  it('marks a page’s export and its absent grids stale but not its members, its issues or other projects’ tables', async () => {
    const client = new QueryClient()
    const data = { ok: true }
    for (const key of [
      ['drawing-page', 'p1', 'tekla', 'r1'],
      ['drawing-page', 'p1', 'absent-grids', 'r1'],
      ['drawing-page', 'p1', 'members', 'r1'],
      ['drawing-page', 'p1'],
      ['project-grids', 'pr'],
      ['project-grids', 'other'],
      ['project-tekla', 'pr'],
    ])
      client.setQueryData(key, data)
    await invalidateGridOutputs(client, 'pr')
    const stale = (key: string[]) => client.getQueryState(key)?.isInvalidated
    expect(stale(['drawing-page', 'p1', 'tekla', 'r1'])).toBe(true)
    expect(stale(['drawing-page', 'p1', 'absent-grids', 'r1'])).toBe(true)
    expect(stale(['project-grids', 'pr'])).toBe(true)
    expect(stale(['project-tekla', 'pr'])).toBe(true)
    expect(stale(['drawing-page', 'p1', 'members', 'r1'])).toBe(false)
    expect(stale(['drawing-page', 'p1'])).toBe(false)
    expect(stale(['project-grids', 'other'])).toBe(false)
  })
})
