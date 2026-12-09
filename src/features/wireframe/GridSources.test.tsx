import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { GridSource, ProjectGrid } from '../../api/types'
import { GridSources } from './GridSources'

const SOURCES: GridSource[] = [
  { page_id: 'p1', page_number: 23, sheet_number: 'S222', level_label: 'LEVEL 02', position_mm: '9144.0', position_display: "30'-0\"", reference_label: 'A/1', from_reference_mm: '9144.0', from_reference_display: "30'-0\"", measured_by: 'printed_dimensions', agrees: true },
  { page_id: 'p2', page_number: 24, sheet_number: 'S232', level_label: 'LEVEL 03', position_mm: '9448.8', position_display: "31'-0\"", reference_label: 'A/1', from_reference_mm: '9448.8', from_reference_display: "31'-0\"", measured_by: 'drawn_at_scale', agrees: false },
]
const changeProjectGrid = vi.fn(async () => ({}))
vi.mock('../../api/wireframe', () => ({
  getGridSources: async () => SOURCES,
  changeProjectGrid: (...args: unknown[]) => (changeProjectGrid as (...a: unknown[]) => unknown)(...args),
}))

function renderSources(canEdit: boolean, client = new QueryClient()) {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <GridSources
          projectId="pr"
          grid={{ id: 'g2', label: '2', position_display: "30'-0\"" } as ProjectGrid}
          canEdit={canEdit}
          onClose={() => {}}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('where a grid comes from', () => {
  beforeEach(() => changeProjectGrid.mockClear())

  it('lists each plan, how it placed the line, and the one that disagrees', async () => {
    renderSources(true)
    expect(await screen.findByRole('link', { name: 'p.24 · S232' })).toHaveAttribute('href', '/projects/pr/pages/p2')
    expect(screen.getByText('drawn length at the sheet scale')).toBeInTheDocument()
    expect(screen.getByText(/⚠ No/)).toBeInTheDocument()
    expect(screen.getAllByText('Yes')).toHaveLength(1)
  })

  it('sizes the dialog to its table instead of a fixed width', async () => {
    renderSources(true)
    await screen.findByRole('link', { name: 'p.24 · S232' })
    expect(screen.getByRole('dialog', { name: /where grid 2 comes from/i })).toHaveClass('dialog--fit')
  })

  describe('a plan that disagrees', () => {
    it('sets the grid to where that plan puts it, and locks it, when the person clicks No', async () => {
      const client = new QueryClient()
      const invalidate = vi.spyOn(client, 'invalidateQueries')
      renderSources(true, client)
      await userEvent.click(await screen.findByRole('button', { name: `Use p.24's position for grid 2: 31'-0"` }))
      expect(changeProjectGrid).toHaveBeenCalledWith('pr', 'g2', { position: '9448.8 mm', locked: true })
      await vi.waitFor(() => {
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['project-grids', 'pr'] })
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['project-tekla', 'pr'] })
        expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['drawing-page'], predicate: expect.any(Function) }))
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['grid-sources', 'pr', 'g2'] })
      })
    })

    it('has no button for a plan that agrees', async () => {
      renderSources(true)
      await screen.findByRole('link', { name: 'p.23 · S222' })
      expect(screen.getAllByRole('button', { name: /^Use p\./ })).toHaveLength(1)
    })

    it('stays plain text for someone who cannot edit grids', async () => {
      renderSources(false)
      await screen.findByRole('link', { name: 'p.24 · S232' })
      expect(screen.getByText(/⚠ No/)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /^Use p\./ })).toBeNull()
    })
  })
})
