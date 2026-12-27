import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'

import type { DrawingPage } from '../../api/types'
import { createTestQueryClient } from '../../test/renderApp'
import { server } from '../../test/server'
import { MEMBER_CHANGE } from '../review/useMemberCache'
import { GridFileDialog } from './GridFileDialog'

const page = { id: 'pg', rotation: 0, grid_edits: {} } as unknown as DrawingPage

/** Opens the dialog with a file chosen and previewed. ``readPage`` answers the viewer's page query. */
async function choose(readPage: () => Promise<DrawingPage> = async () => page) {
  const applied = vi.fn()
  server.use(
    http.post('*/api/v1/drawing-pages/pg/grids/import/', async ({ request }) => {
      const apply = (await request.formData()).get('apply') === 'true'
      if (apply) applied()
      return HttpResponse.json({ format: 'tekla', applied: apply, grids: [{ label: '4', position_mm: '6096', status: 'set', reference: '1', distance: `20' 0"` }] })
    }),
  )
  const onSaved = vi.fn()
  const client = createTestQueryClient()
  const reads = vi.fn(readPage)
  function Viewer() {
    useQuery({ queryKey: ['drawing-page', 'pg'], queryFn: reads })
    return <GridFileDialog page={page} onSaved={onSaved} onClose={() => {}} />
  }
  render(
    <QueryClientProvider client={client}>
      <Viewer />
    </QueryClientProvider>,
  )
  const dialog = screen.getByRole('dialog', { name: 'Upload grids' })
  await userEvent.upload(within(dialog).getByLabelText('Grids file'), new File(['x'], 'grids.txt', { type: 'text/plain' }))
  const apply = await within(dialog).findByRole('button', { name: 'Apply to 1 grid' })
  return { apply, applied, onSaved, client, reads }
}

describe('Upload grids, one change to the page at a time', () => {
  it('applies nothing while another change is saving, and shows it', async () => {
    const { apply, applied, client } = await choose()
    let finish = () => {}
    const other = client.getMutationCache().build(client, { mutationKey: MEMBER_CHANGE, mutationFn: () => new Promise<void>((done) => (finish = done)) })
    const running = other.execute(undefined)
    await waitFor(() => expect(apply).toHaveAttribute('aria-disabled', 'true'))
    await userEvent.click(apply)
    expect(applied).not.toHaveBeenCalled()
    finish()
    await running
    await waitFor(() => expect(apply).not.toHaveAttribute('aria-disabled'))
  })

  it('is still saving until the page has been read again', async () => {
    let release = () => {}
    const gate = new Promise<void>((done) => (release = done))
    let held = false
    const { apply, onSaved, client, reads } = await choose(async () => {
      if (held) await gate
      return page
    })
    held = true
    await userEvent.click(apply)
    await waitFor(() => expect(reads).toHaveBeenCalledTimes(2))
    expect(client.isMutating({ mutationKey: MEMBER_CHANGE })).toBe(1)
    expect(onSaved).not.toHaveBeenCalled()
    release()
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    await waitFor(() => expect(client.isMutating({ mutationKey: MEMBER_CHANGE })).toBe(0))
  })
})
