import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { mockBackend } from '../../test/mockBackend'
import { acceptUpload, mockDrawings } from '../../test/mockDrawings'
import { mockProjects } from '../../test/mockProjects'
import { preloadRoutes, renderApp } from '../../test/renderApp'

const panel = vi.hoisted(() => ({ renders: 0 }))
// Counts each time the page hands the members panel to React: it renders whenever the page does.
vi.mock('./MembersPanel', async (original) => {
  const real = await original<typeof import('./MembersPanel')>()
  return {
    ...real,
    MembersPanel: (props: Parameters<typeof real.MembersPanel>[0]) => {
      panel.renders += 1
      return real.MembersPanel(props)
    },
  }
})
vi.mock('./pdf', () => ({ loadPdf: async () => ({ numPages: 3 }) }))
vi.mock('./PdfPageCanvas', async () => {
  const { useEffect } = await import('react')
  return {
    PdfPageCanvas: ({ zoom, label, onViewport }: { zoom: number; label: string; onViewport?: (vp: unknown) => void }) => {
      useEffect(() => {
        onViewport?.({
          scale: zoom,
          width: 2384 * zoom,
          height: 1684 * zoom,
          convertToViewportRectangle: ([l, b, r, t]: number[]) => [l! * zoom, (1684 - b!) * zoom, r! * zoom, (1684 - t!) * zoom],
          convertToViewportPoint: (x: number, y: number) => [x * zoom, (1684 - y) * zoom],
          convertToPdfPoint: (x: number, y: number) => [x / zoom, 1684 - y / zoom],
        })
      }, [zoom, onViewport])
      return <div role="img" aria-label={label} data-zoom={zoom} />
    },
  }
})

beforeAll(() => preloadRoutes('/projects/p/pages/p'))

describe('Moving the pointer over the drawing with a tool on', () => {
  it('draws the preview without rendering the whole page again for each move', async () => {
    const project = mockProjects.create('Warehouse', 'estimator@steelo.test')
    mockBackend.startSession('estimator@steelo.test')
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:2'], 'GA.pdf'))
    const [page] = mockDrawings.sets[0]!.pages
    await fetch(`http://localhost/api/v1/drawing-pages/${page!.id}/run-plan/`, { method: 'POST' })
    const { container } = renderApp(`/projects/${project.id}/pages/${page!.id}`)
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Members' })).getAllByRole('listitem')).toHaveLength(3))
    const drawing = await screen.findByRole('img', { name: /Drawing/ })
    for (let i = 0; i < 20 && drawing.getAttribute('data-zoom') !== '1'; i++) {
      await userEvent.click(screen.getByRole('button', { name: Number(drawing.getAttribute('data-zoom')) < 1 ? 'Zoom in' : 'Zoom out' }))
    }
    await userEvent.click(screen.getByRole('button', { name: 'Add a missed beam (B)' }))
    const area = screen.getByLabelText(/^Drawing area/)
    fireEvent.pointerMove(area, { clientX: 200, clientY: 1500, pointerType: 'mouse' })
    await waitFor(() => expect(container.querySelector('.ghost-overlay')).toBeInTheDocument())
    const before = panel.renders
    for (let x = 210; x < 330; x += 10) fireEvent.pointerMove(area, { clientX: x, clientY: 1500, pointerType: 'mouse' })
    // the preview followed the pointer ...
    expect(container.querySelector('.ghost-overlay')).toBeInTheDocument()
    // ... and nothing outside it was rendered again
    expect(panel.renders).toBe(before)
    cleanup()
  })
})
