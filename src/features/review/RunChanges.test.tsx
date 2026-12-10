import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { RunChangeMember, RunChanges as Changes } from '../../api/types'
import { RunChanges } from './RunChanges'

const column = { id: 'c1', designation: '', member_type: 'column', length_display: '', label_bbox: [482, 948, 490, 956], geometry: [[486, 952]], review_status: 'unreviewed' } as RunChangeMember
const CHANGES: Changes = {
  previous_run: { id: 'r0', engine_version: '1.180', created_at: '2026-12-10T16:41:00Z' },
  new: [],
  gone: [column],
  changed: [],
  carried: [],
  not_carried: [],
}
vi.mock('../../api/members', () => ({ getRunChanges: async () => CHANGES }))

describe('Changes since the last run (team, 10 Dec 2026)', () => {
  it('names a member with no section by its type', async () => {
    const onShowOld = vi.fn()
    render(
      <QueryClientProvider client={new QueryClient()}>
        <RunChanges pageId="p" runId="r1" onShow={() => {}} onShowOld={onShowOld} />
      </QueryClientProvider>,
    )
    const panel = await screen.findByRole('region', { name: 'Changes since the last run' })
    await userEvent.click(within(panel).getByRole('button', { name: /Changes since the last run/ }))
    await userEvent.click(within(panel).getByRole('button', { name: 'Column (no size) (was here)' }))
    expect(onShowOld).toHaveBeenCalledWith(column, 'Column (no size) (was here)')
  })
})
