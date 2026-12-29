import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { LineEnds } from '../../api/processing'
import type { DrawingPage, GridLine } from '../../api/types'
import { createTestQueryClient } from '../../test/renderApp'
import { server } from '../../test/server'
import { GridDialog } from './GridDialog'
import { BLANK_GRID_FORM, repeatedLine } from './gridForm'

const page = { id: 'pg', rotation: 0, grid_edits: {}, current_run: { scale_ratio: 96 } } as unknown as DrawingPage

const line = (label: string, x: number, extra: Partial<GridLine> = {}) =>
  ({ label, x1: x, y1: 100, x2: x, y2: 900, angle: 90, orientation: 'vertical', drawn: true, bubbles: [], arc: null, ...extra }) as unknown as GridLine

const ends = (g: GridLine): LineEnds => [g.x1, g.y1, g.x2, g.y2]

let posted: Record<string, unknown>[] = []

beforeEach(() => {
  posted = []
  server.use(
    http.post('*/api/v1/drawing-pages/:id/grids/', async ({ request }) => {
      posted.push((await request.json()) as Record<string, unknown>)
      return HttpResponse.json(page)
    }),
  )
})

function open(grids: GridLine[], clicked: GridLine) {
  const onSaved = vi.fn()
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <GridDialog
        page={page}
        grids={grids}
        point={[clicked.x1, 500]}
        editing={clicked.label}
        line={ends(clicked)}
        form={{ ...BLANK_GRID_FORM, label: clicked.label }}
        onForm={() => {}}
        hidden={false}
        onPickSlope={() => {}}
        onSaved={onSaved}
        onClose={() => {}}
      />
    </QueryClientProvider>,
  )
  return { onSaved, dialog: screen.getByRole('dialog', { name: 'Edit Grid Line' }) }
}

describe('GridDialog on a label drawn more than once', () => {
  const real = line('1', 500)
  const copy = line('1', 1000, { secondary: true })

  it('deletes only the line clicked', async () => {
    const { dialog, onSaved } = open([real, copy, line('A', 300)], copy)
    expect(within(dialog).getByText(/2 lines on this sheet are labelled “1”/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete Grid' }))
    const confirm = await screen.findByRole('dialog', { name: 'Delete this line of grid “1”?' })
    expect(within(confirm).getByText(/The other lines labelled “1” stay/)).toBeInTheDocument()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete this line' }))
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(posted).toEqual([expect.objectContaining({ action: 'delete', label: '1', at: ends(copy) })])
  })

  it('removes every line with the label when "Remove all instances" is ticked', async () => {
    const { dialog, onSaved } = open([real, copy, line('A', 300)], copy)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete Grid' }))
    let confirm = await screen.findByRole('dialog', { name: 'Delete this line of grid “1”?' })
    const removeAll = within(confirm).getByRole('checkbox', { name: 'Remove all instances of the grid' })
    expect(removeAll).not.toBeChecked()
    await userEvent.click(removeAll)
    confirm = await screen.findByRole('dialog', { name: 'Delete all 2 lines of grid “1”?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete all lines' }))
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(posted[0]).toMatchObject({ action: 'delete', label: '1', all: true })
    expect(posted[0]).not.toHaveProperty('at')
    expect(onSaved.mock.calls[0]![1]).toMatch(/Grid “1” \(all 2 lines\) deleted/)
  })

  it('saves only the line clicked', async () => {
    const { dialog, onSaved } = open([real, copy], copy)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Grid' }))
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(posted[0]).toMatchObject({ action: 'edit', label: '1', at: ends(copy) })
    expect(onSaved.mock.calls[0]![1]).toMatch(/Grid “1” \(this line only\) updated/)
  })

  it('picks a faded line as the real grid', async () => {
    const { dialog, onSaved } = open([real, copy], copy)
    expect(within(dialog).getByText(/This one is shown faded/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use this line as grid 1' }))
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(posted).toEqual([expect.objectContaining({ action: 'pick', label: '1', at: ends(copy) })])
  })

  it('offers no pick on the line already used', () => {
    const { dialog } = open([real, copy], real)
    expect(within(dialog).getByText(/This one is used as the grid/)).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: /Use this line/ })).not.toBeInTheDocument()
  })

  it('offers the pick on either line of a tie', () => {
    const { dialog } = open([real, line('1', 1000)], real)
    expect(within(dialog).getByText(/could not tell which is the real grid/)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Use this line as grid 1' })).toBeInTheDocument()
  })
})

describe('GridDialog on a label drawn once', () => {
  it('says why the reference was refused', async () => {
    const message = "Grid AA isn't drawn on this page: measure from a grid that is."
    server.use(
      http.post('*/api/v1/drawing-pages/:id/grids/', () =>
        HttpResponse.json({ error: { code: 'validation_error', message: 'Some fields are invalid.', details: { reference: [message] }, request_id: 'r' } }, { status: 400 }),
      ),
    )
    const a = line('A', 300)
    const { dialog } = open([a], a)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Grid' }))
    expect(await within(dialog).findByText(message)).toBeInTheDocument()
  })

  it('deletes by label, as before', async () => {
    const a = line('A', 300)
    const { dialog, onSaved } = open([a, line('1', 500)], a)
    expect(within(dialog).queryByText(/lines on this sheet are labelled/)).not.toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete Grid' }))
    const confirm = await screen.findByRole('dialog', { name: 'Delete grid “A”?' })
    expect(within(confirm).queryByRole('checkbox', { name: /Remove all instances/ })).not.toBeInTheDocument()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete grid' }))
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(posted[0]).toMatchObject({ action: 'delete', label: 'A' })
    expect(posted[0]).not.toHaveProperty('at')
  })
})

describe('repeatedLine', () => {
  it('ignores the clicked ends when the label is drawn once, and matches either way round', () => {
    const a = line('A', 300)
    expect(repeatedLine([a], 'A', ends(a)).clicked).toBeUndefined()
    const b = line('B', 300)
    const b2 = line('B', 600)
    expect(repeatedLine([b, b2], 'B', [600, 900, 600, 100]).clicked).toBe(b2)
  })
})
