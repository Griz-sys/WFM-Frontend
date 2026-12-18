import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'

import { mockBackend } from '../../test/mockBackend'
import { acceptUpload, mockDrawings } from '../../test/mockDrawings'
import { mockProjects } from '../../test/mockProjects'
import { preloadRoutes, renderApp } from '../../test/renderApp'
import { server } from '../../test/server'
import globalCss from '../../styles/global.css?raw'

/** A "Show" option of the drawing toolbar: opens the menu when it is closed. */
async function showOption(name: string | RegExp) {
  if (!screen.queryByRole('menuitemcheckbox', { name })) await userEvent.click(await screen.findByRole('button', { name: 'Show' }))
  return screen.findByRole('menuitemcheckbox', { name })
}

// PDF.js needs a real canvas. The stand-in renders nothing but reports a viewport with the
// same contract as PDF.js (PDF points, y up → CSS pixels, y down) so overlays can be tested.
vi.mock('./pdf', () => ({ loadPdf: async () => ({ numPages: 3 }) }))
vi.mock('./PdfPageCanvas', async () => {
  const { useEffect } = await import('react')
  return {
    PdfPageCanvas: ({
      pageNumber,
      zoom,
      label,
      onViewport,
    }: {
      pageNumber: number
      zoom: number
      label: string
      onViewport?: (vp: unknown) => void
    }) => {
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
      return (
        <div role="img" aria-label={label} data-zoom={zoom}>
          rendered page {pageNumber}
        </div>
      )
    },
  }
})

beforeAll(() => preloadRoutes('/projects/p/pages/p'))

const OWNER = 'estimator@steelo.test'

async function openViewer(pageNumber = 1, role: 'owner' | 'viewer' = 'owner') {
  mockBackend.addUser('viewer@steelo.test', 'member', 'Vik', 'Viewer')
  const project = mockProjects.create('Warehouse', OWNER, {
    'viewer@steelo.test': 'viewer',
  })
  mockBackend.startSession(OWNER)
  await acceptUpload(project.id, new File(['%PDF-1.7 pages:3'], 'GA.pdf'))
  mockBackend.startSession(role === 'owner' ? OWNER : 'viewer@steelo.test')
  const page = mockDrawings.sets[0]!.pages[pageNumber - 1]!
  const view = renderApp(`/projects/${project.id}/pages/${page.id}`)
  await screen.findByRole('heading', {
    level: 1,
    name: new RegExp(`^Page ${pageNumber} of 3`),
  })
  return { project, page, ...view }
}

/** Opens the page strip (closed until asked for). */
async function openStrip() {
  if (!screen.queryByRole('navigation', { name: 'Pages in this drawing set' })) await userEvent.click(screen.getByRole('button', { name: 'Pages' }))
  return screen.findByRole('navigation', { name: 'Pages in this drawing set' })
}

const tab = (name: string) => screen.getByRole('tab', { name: new RegExp(`^${name}`) })
const shapes = (container: HTMLElement) => [...container.querySelectorAll<SVGRectElement>('.member-overlay rect')]

/** Process page 1 from the Page tab, then return to Quantities. */
/** Steps the zoom with the − / + buttons until the drawing is at 100%. */
async function zoomTo100() {
  const drawing = await screen.findByRole('img', { name: /Drawing/ })
  for (let i = 0; i < 20 && drawing.getAttribute('data-zoom') !== '1'; i++) {
    const below = Number(drawing.getAttribute('data-zoom')) < 1
    await userEvent.click(screen.getByRole('button', { name: below ? 'Zoom in' : 'Zoom out' }))
  }
  expect(drawing).toHaveAttribute('data-zoom', '1')
}

async function runPlan() {
  await userEvent.click(tab('Page'))
  const panel = screen.getByRole('tabpanel')
  await userEvent.click(within(panel).getByRole('button', { name: 'Run Plan' }))
  expect(await within(panel).findByText('Completed')).toBeInTheDocument()
  await userEvent.click(tab('Quantities'))
  return screen.findByRole('table', { name: /Detected members/ })
}

describe('Page workspace', () => {
  it('downloads the drawing without waiting for the page strip', async () => {
    let downloadStarted = false
    let releaseStrip = () => {}
    const stripHeld = new Promise<void>((resolve) => (releaseStrip = resolve))
    server.events.on('request:start', ({ request }) => {
      if (new URL(request.url).pathname.endsWith('/file/')) downloadStarted = true
    })
    onTestFinished(() => {
      releaseStrip()
      server.events.removeAllListeners()
    })
    server.use(
      http.get('*/api/v1/drawing-sets/:id/pages/', async () => {
        await stripHeld // then falls through to the default handler
      }),
    )
    await openViewer()
    await waitFor(() => expect(downloadStarted).toBe(true))
  })

  it('downloads the page alone, never its whole set', async () => {
    // Staging, 16 Nov 2026: BLDG 12's page 6 waited for the whole 77.9 MB set (0.28 MB alone).
    const files: string[] = []
    server.events.on('request:start', ({ request }) => {
      const path = new URL(request.url).pathname
      if (path.endsWith('/file/')) files.push(path)
    })
    onTestFinished(() => server.events.removeAllListeners())
    await openViewer()
    await waitFor(() => expect(files.some((f) => /\/drawing-pages\/[^/]+\/file\/$/.test(f))).toBe(true))
    expect(files.filter((f) => f.includes('/drawing-sets/'))).toEqual([])
  })

  it("shows the page's picture at once, while the drawing itself loads", async () => {
    // High School's sheets (300,000+ shapes) took the browser seconds to draw (6 Nov 2026).
    let releaseFile = () => {}
    const fileHeld = new Promise<void>((resolve) => (releaseFile = resolve))
    onTestFinished(() => releaseFile())
    server.use(
      http.get('*/api/v1/drawing-pages/:id/file/', async () => {
        await fileHeld // then falls through to the default handler
      }),
    )
    const { container } = await openViewer()
    await waitFor(() => expect(container.querySelector('img.page-preview')).not.toBeNull())
    expect(container.querySelector('.page-preview__status')).toHaveTextContent(/Loading drawing/)
  })

  it('opens from a page thumbnail', async () => {
    const project = mockProjects.create('Warehouse', OWNER)
    mockBackend.startSession(OWNER)
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:3'], 'GA.pdf'))
    renderApp(`/projects/${project.id}`)
    await userEvent.click(await screen.findByRole('link', { name: 'Open page 2 of GA.pdf' }))
    expect(await screen.findByRole('heading', { level: 1, name: /^Page 2 of 3/ })).toBeInTheDocument()
    expect(await screen.findByRole('img', { name: 'Drawing: page 2 of GA.pdf' })).toBeInTheDocument()
  })

  it('leaves hidden pages out of Previous/Next', async () => {
    const project = mockProjects.create('Warehouse', OWNER)
    mockBackend.startSession(OWNER)
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:3'], 'GA.pdf'))
    const [first, second] = mockDrawings.sets[0]!.pages
    Object.assign(second!, { hidden: true })
    renderApp(`/projects/${project.id}/pages/${first!.id}`)
    await screen.findByRole('heading', { level: 1, name: /^Page 1 of 3/ })
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }))
    expect(await screen.findByRole('heading', { level: 1, name: /^Page 3 of 3/ })).toBeInTheDocument()
  })

  it('opened from a batch, goes through that batch only, in its order, and closes back to it', async () => {
    const project = mockProjects.create('Warehouse', OWNER)
    mockBackend.startSession(OWNER)
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:3'], 'GA.pdf'))
    const [first, , third] = mockDrawings.sets[0]!.pages
    const batch = mockDrawings.addBatch(project.id, 'Level 2 framing', [third!.id, first!.id])
    renderApp(`/projects/${project.id}/pages/${third!.id}?batch=${batch}`)
    await screen.findByRole('heading', { level: 1, name: /^Page 3 of 3/ })
    const strip = await openStrip()
    await waitFor(() => expect(within(strip).getAllByRole('button')).toHaveLength(2))
    expect(screen.getByText('Level 2 framing only')).toBeInTheDocument()
    const back = `/projects/${project.id}/batches/${batch}`
    expect(screen.getByRole('link', { name: 'Close page review' })).toHaveAttribute('href', back)
    expect(screen.getByRole('link', { name: 'Level 2 framing' })).toHaveAttribute('href', back)

    await userEvent.click(screen.getByRole('button', { name: 'Next page' }))
    expect(await screen.findByRole('heading', { level: 1, name: /^Page 1 of 3/ })).toBeInTheDocument()
  })

  it('opened from a tab of the project page, goes through the pages of that tab only', async () => {
    const project = mockProjects.create('Warehouse', OWNER)
    mockBackend.startSession(OWNER)
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:3'], 'GA.pdf'))
    const [first, second, third] = mockDrawings.sets[0]!.pages
    Object.assign(second!, { sheet_kind: 'detail' })
    Object.assign(first!, { sheet_kind: 'plan' })
    Object.assign(third!, { sheet_kind: 'plan' })
    renderApp(`/projects/${project.id}/pages/${first!.id}?sheets=plan`)
    await screen.findByRole('heading', { level: 1, name: /^Page 1 of 3/ })
    const strip = await openStrip()
    await waitFor(() => expect(within(strip).getAllByRole('button')).toHaveLength(2))
    expect(screen.getByText('Plans only')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Warehouse' })).toHaveAttribute('href', `/projects/${project.id}?tab=plan`)

    await userEvent.click(screen.getByRole('button', { name: 'Next page' }))
    expect(await screen.findByRole('heading', { level: 1, name: /^Page 3 of 3/ })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Show all pages' }))
    await waitFor(() => expect(within(strip).getAllByRole('button')).toHaveLength(3))
  })

  it('closes the review and returns to the project', async () => {
    await openViewer(2)
    await userEvent.click(screen.getByRole('link', { name: 'Close page review' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Warehouse' })).toBeInTheDocument()
  })

  it('keeps the page strip closed until asked for, and remembers it', async () => {
    await openViewer(1)
    expect(screen.queryByRole('navigation', { name: 'Pages in this drawing set' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Pages' }))
    expect(screen.getByRole('navigation', { name: 'Pages in this drawing set' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }))
    expect(await screen.findByRole('heading', { level: 1, name: /^Page 2 of 3/ })).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Pages in this drawing set' })).toBeInTheDocument()
    expect(localStorage.getItem('steelo.viewer.page-strip')).toBe('1')
  })

  it('moves between pages with Previous/Next and the page strip, keeping the zoom', async () => {
    await openViewer(1)
    expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled()
    await zoomTo100()
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }))
    expect(screen.queryByText('Opening page…')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: /^Page 2 of 3/ })).toBeInTheDocument()
    expect(await screen.findByRole('img', { name: /Drawing: page 2/ })).toHaveAttribute('data-zoom', '1')

    const strip = await openStrip()
    expect(within(strip).getByRole('button', { name: /^Page 2/ })).toHaveAttribute('aria-current', 'page')
    await userEvent.click(within(strip).getByRole('button', { name: /^Page 3/ }))
    expect(await screen.findByRole('heading', { level: 1, name: /^Page 3 of 3/ })).toBeInTheDocument()
  })

  it('zooms in and out', async () => {
    await openViewer()
    await zoomTo100()
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    await waitFor(() => expect(screen.getByRole('img', { name: /Drawing/ })).toHaveAttribute('data-zoom', '1.25'))
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    await userEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    await waitFor(() => expect(screen.getByRole('img', { name: /Drawing/ })).toHaveAttribute('data-zoom', '0.75'))
  })

  it('zooms with the mouse wheel, and scrolls with Shift and the wheel', async () => {
    await openViewer()
    await zoomTo100()
    const area = screen.getByLabelText(/^Drawing area/)
    const drawing = () => screen.getByRole('img', { name: /Drawing/ })

    expect(fireEvent.wheel(area, { deltaY: -100 })).toBe(false) // the page itself does not scroll
    await waitFor(() => expect(drawing()).toHaveAttribute('data-zoom', '1.25'))
    fireEvent.wheel(area, { deltaY: 100 })
    await waitFor(() => expect(drawing()).toHaveAttribute('data-zoom', '1'))
    fireEvent.wheel(area, { deltaY: 100 })
    await waitFor(() => expect(drawing()).toHaveAttribute('data-zoom', '0.75'))

    // A touchpad sends many small movements: they add up to one step.
    fireEvent.wheel(area, { deltaY: -20 })
    fireEvent.wheel(area, { deltaY: -20 })
    expect(drawing()).toHaveAttribute('data-zoom', '0.75')
    fireEvent.wheel(area, { deltaY: -20 })
    await waitFor(() => expect(drawing()).toHaveAttribute('data-zoom', '1'))

    expect(fireEvent.wheel(area, { deltaY: 100, shiftKey: true })).toBe(true)
    expect(drawing()).toHaveAttribute('data-zoom', '1')
  })

  it('says why pages cannot be run when the project is finalised', async () => {
    const project = mockProjects.create('Warehouse', OWNER)
    mockBackend.startSession(OWNER)
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:3'], 'GA.pdf'))
    Object.assign(mockProjects.all.find((p) => p.id === project.id)!, { status: 'finalized', finalized_at: new Date().toISOString() })
    renderApp(`/projects/${project.id}/pages/${mockDrawings.sets[0]!.pages[0]!.id}`)
    await screen.findByRole('heading', { level: 1, name: /^Page 1 of 3/ })
    expect(screen.getByText(/The project is finalised: reopen it on the project page to run pages/)).toBeInTheDocument()
    await userEvent.click(tab('Page'))
    const panel = screen.getByRole('tabpanel')
    const notice = within(panel).getByText((_, el) => !!el?.classList.contains('notice') && /This project is finalised/.test(el.textContent ?? ''))
    expect(within(notice).getByRole('link', { name: 'Reopen it on the project page' })).toHaveAttribute('href', `/projects/${project.id}`)
    expect(within(panel).queryByRole('button', { name: 'Run Plan' })).not.toBeInTheDocument()
  })

  it('outlines every detected member and lists it in Quantities', async () => {
    const { container } = await openViewer()
    const table = await runPlan()
    const rows = within(table).getAllByRole('row').slice(1)
    // Cell 0 is the tick box for choosing several members.
    expect(rows.map((r) => within(r).getAllByRole('cell')[1]!.textContent)).toEqual(['W12X26', 'W12X26 (12) C=3/4"', 'HSS6X6X1/4'])
    expect(within(rows[0]!).getByText('Not measured')).toHaveClass('visually-hidden') // shown as —
    expect(within(rows[2]!).getByText('Unsupported type · Length not measured')).toBeInTheDocument()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    expect(shapes(container).map((s) => s.dataset.kind)).toEqual(['low', 'detected', 'unsupported'])
    // The measured member shows its length and no length warning; the others explain why not.
    expect(within(rows[1]!).getByText('33\'-4"')).toBeInTheDocument()
    expect(within(rows[0]!).getByText('Length not measured')).toBeInTheDocument()
    // Legend explains the line styles in words.
    const legend = screen.getByRole('list', { name: 'Legend' })
    expect(within(legend).getByText('Detected')).toBeInTheDocument()
    expect(within(legend).getByText('Low confidence (1)')).toBeInTheDocument()
    expect(within(legend).getByText('Unsupported type')).toBeInTheDocument()
    // The key sits in the drawing's corner, not in the one-row toolbar where it was cut off.
    expect(legend.closest('.stage__legend')).not.toBeNull()
    expect(legend.closest('[role="toolbar"]')).toBeNull()
  })

  it('groups the drawing tools: what is shown, editing, export', async () => {
    await openViewer()
    await runPlan()
    const toolbar = screen.getByRole('toolbar', { name: 'Drawing tools' })
    const view = within(toolbar).getByRole('group', { name: 'View' })
    expect(within(view).getByRole('group', { name: 'Show section types' })).toBeInTheDocument()
    // The display switches sit in one Show menu, not as a row of boxes.
    expect(within(toolbar).queryByRole('checkbox')).toBeNull()
    await userEvent.click(within(view).getByRole('button', { name: 'Show' }))
    expect(await screen.findByRole('menuitemcheckbox', { name: 'Labels' })).toBeChecked()
    await userEvent.keyboard('{Escape}')
    const edit = within(toolbar).getByRole('group', { name: 'Edit' })
    expect(within(edit).getByRole('button', { name: 'Pens' })).toBeInTheDocument()
    expect(within(edit).getByRole('button', { name: 'Remove in box' })).toBeInTheDocument()
  })

  it('links the list and the drawing in both directions', async () => {
    const { container } = await openViewer()
    const table = await runPlan()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))

    // List → drawing: highlights the outline and zooms in to it.
    const second = within(table).getByRole('button', {
      name: 'W12X26, member 2. Show on drawing',
    })
    await userEvent.click(second)
    expect(second).toHaveAttribute('aria-pressed', 'true')
    // Selecting only shows it; the edit form opens from its edit button.
    expect(screen.queryByRole('region', { name: /member 2$/ })).not.toBeInTheDocument()
    await userEvent.click(within(table).getByRole('button', { name: 'Edit W12X26, member 2' }))
    expect(screen.getByRole('region', { name: /member 2$/ })).toBeInTheDocument()
    await waitFor(() => expect(shapes(container)[1]).toHaveAttribute('data-selected', 'true'))
    expect(screen.getByRole('img', { name: /Drawing/ })).toHaveAttribute('data-zoom', '1.5')
    // Its measured span (support centre to support centre) is drawn.
    const span = container.querySelector('.member-span line')!
    expect([span.getAttribute('x1'), span.getAttribute('x2')]).toEqual(['225', '675'])

    // Drawing → list: selects the row (and opens Quantities if another tab was showing).
    await userEvent.click(tab('Flags'))
    await userEvent.click(shapes(container)[2]!)
    const hss = await screen.findByRole('button', {
      name: 'HSS6X6X1/4, member 3. Show on drawing',
    })
    expect(hss).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'W12X26, member 2. Show on drawing' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('steps to the member below or above with the arrow keys, showing it on the drawing', async () => {
    const { container } = await openViewer()
    const table = await runPlan()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    const row = (name: string) => within(table).getByRole('button', { name })
    await userEvent.click(row('W12X26, member 2. Show on drawing'))

    await userEvent.keyboard('{ArrowDown}')
    expect(row('HSS6X6X1/4, member 3. Show on drawing')).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(shapes(container)[2]).toHaveAttribute('data-selected', 'true'))
    expect(screen.getByRole('img', { name: /Drawing/ })).toHaveAttribute('data-zoom', '1.5')

    await userEvent.keyboard('{ArrowUp}')
    expect(row('W12X26, member 2. Show on drawing')).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(shapes(container)[1]).toHaveAttribute('data-selected', 'true'))
  })

  it("moves a member's end by dragging it, snapping to the grid (team, 10 Dec 2026)", async () => {
    const { container } = await openViewer()
    const table = await runPlan()
    await userEvent.click(within(table).getByRole('button', { name: 'W12X26, member 2. Show on drawing' }))
    await waitFor(() => expect(container.querySelector('.member-overlay--top .member-span__handle[data-end="end"]')).not.toBeNull())
    expect(screen.getByText(/Drag a purple end to move it/)).toBeInTheDocument()
    const end = container.querySelector<SVGCircleElement>('.member-overlay--top .member-span__handle[data-end="end"]')!
    const zoom = Number(screen.getByRole('img', { name: /Drawing/ }).getAttribute('data-zoom'))
    // From (450, 95) to near (305, 99): it lands on grid A, at (305, 95).
    fireEvent.pointerDown(end, { button: 0, clientX: 450 * zoom, clientY: (1684 - 95) * zoom })
    fireEvent.pointerMove(end, { clientX: 305 * zoom, clientY: (1684 - 99) * zoom })
    // Where it lands, and the length there: 155 pt at 1/8" = 1'-0" (the mock run's scale).
    expect(container.querySelector('.member-span__snap')).toHaveTextContent(`On grid A · 17'-2 11/16"`)
    fireEvent.pointerUp(end, { clientX: 305 * zoom, clientY: (1684 - 99) * zoom })
    expect(await screen.findByText("Length now 17'-3\"")).toBeInTheDocument()
    await waitFor(() => expect(container.querySelector('.member-span line')!.getAttribute('x2')).toBe(String(305 * zoom)))
  })

  it('keeps the angle of a member while its end is dragged with Shift held', async () => {
    const { container } = await openViewer()
    const table = await runPlan()
    await userEvent.click(within(table).getByRole('button', { name: 'W12X26, member 2. Show on drawing' }))
    await waitFor(() => expect(container.querySelector('.member-overlay--top .member-span__handle[data-end="end"]')).not.toBeNull())
    expect(screen.getByText(/Hold Shift to keep its angle/)).toBeInTheDocument()
    const end = container.querySelector<SVGCircleElement>('.member-overlay--top .member-span__handle[data-end="end"]')!
    const zoom = Number(screen.getByRole('img', { name: /Drawing/ }).getAttribute('data-zoom'))
    const at = (x: number, y: number) => ({ clientX: x * zoom, clientY: (1684 - y) * zoom })
    const line = () => container.querySelector('.member-span line')!
    const level = line().getAttribute('y1')

    // A press with Shift would extend a selection made before it across the page
    document.getSelection()!.selectAllChildren(table)
    // The line crosses grid 1 at x = 150 and runs along grid A, which is therefore no snap
    const start = container.querySelector<SVGCircleElement>('.member-overlay--top .member-span__handle[data-end="start"]')!
    fireEvent.pointerDown(start, { button: 0, ...at(150, 95) })
    expect(document.getSelection()!.rangeCount).toBe(0)
    fireEvent.pointerMove(start, { ...at(154, 130), shiftKey: true })
    expect(container.querySelector('.member-span__snap')).toHaveTextContent(/^On grid 1 · /)
    fireEvent.pointerUp(start, { ...at(154, 130), shiftKey: true })

    fireEvent.pointerDown(end, { button: 0, ...at(450, 95) })
    fireEvent.pointerMove(end, { ...at(305, 130), shiftKey: true })
    expect(container.querySelector('.member-span__snap')).toHaveTextContent(`Angle locked · 17'-2 11/16"`)
    expect(line().getAttribute('y2')).toBe(level)
    fireEvent.pointerUp(end, { ...at(305, 130), shiftKey: true })

    expect(await screen.findByText("Length now 17'-3\"")).toBeInTheDocument()
    await waitFor(() => expect(line().getAttribute('x2')).toBe(String(305 * zoom)))
    expect(line().getAttribute('y2')).toBe(level)
  })

  it('undoes and redoes a dragged end, its line and its length, and the open form follows', async () => {
    const { container } = await openViewer()
    const table = await runPlan()
    await userEvent.click(within(table).getByRole('button', { name: 'Edit W12X26, member 2' }))
    const length = () => screen.getByRole('textbox', { name: 'Length' })
    expect(length()).toHaveValue("33'-4\"")
    const undo = () => screen.getByRole('button', { name: 'Undo' })
    expect(undo()).toBeDisabled()

    await waitFor(() => expect(container.querySelector('.member-span__handle[data-end="end"]')).not.toBeNull())
    const end = container.querySelector<SVGCircleElement>('.member-span__handle[data-end="end"]')!
    const zoom = Number(screen.getByRole('img', { name: /Drawing/ }).getAttribute('data-zoom'))
    const endX = () => container.querySelector('.member-span line')!.getAttribute('x2')
    fireEvent.pointerDown(end, { button: 0, clientX: 450 * zoom, clientY: (1684 - 95) * zoom })
    fireEvent.pointerMove(end, { clientX: 305 * zoom, clientY: (1684 - 99) * zoom })
    fireEvent.pointerUp(end, { clientX: 305 * zoom, clientY: (1684 - 99) * zoom })
    await waitFor(() => expect(length()).toHaveValue("17'-3\""))
    expect(undo()).toHaveAttribute('title', 'Undo: W12X26 end moved (Ctrl+Z)')

    await userEvent.keyboard('{Control>}z{/Control}')
    expect(await screen.findByText('Undone: W12X26 end moved')).toBeInTheDocument()
    await waitFor(() => expect(length()).toHaveValue("33'-4\""))
    expect(endX()).toBe(String(450 * zoom))
    expect(undo()).toBeDisabled()

    await userEvent.keyboard('{Control>}y{/Control}')
    expect(await screen.findByText('Redone: W12X26 end moved')).toBeInTheDocument()
    await waitFor(() => expect(length()).toHaveValue("17'-3\""))
    expect(endX()).toBe(String(305 * zoom))
  })

  it('styles the member hint and the "not processed" notice apart, so neither is shifted off the drawing', async () => {
    const style = document.createElement('style')
    style.textContent = globalCss
    document.head.append(style)
    onTestFinished(() => style.remove())
    await openViewer()

    const notice = getComputedStyle(await screen.findByText(/^This page has not been processed yet\. Open Page/))
    expect(notice.position).toBe('absolute')
    expect(notice.transform).toBe('translateX(-50%)')

    const table = await runPlan()
    await userEvent.click(within(table).getByRole('button', { name: 'W12X26, member 2. Show on drawing' }))
    const hint = getComputedStyle(await screen.findByText(/^Drag a purple end to move it/))
    expect(hint.position).toBe('sticky')
    expect(hint.transform).not.toContain('translate')
  })

  it('filters by section type and can hide the outlines', async () => {
    const { container } = await openViewer()
    const table = await runPlan()
    const tabs = screen.getByRole('group', { name: 'Show section types' })
    await userEvent.click(within(tabs).getByRole('button', { name: /^HSS/ }))
    expect(within(table).getAllByRole('row')).toHaveLength(2) // header + 1
    await waitFor(() => expect(shapes(container)).toHaveLength(1))

    await userEvent.click(await showOption('Labels'))
    expect(shapes(container)).toHaveLength(0)
  })

  it('lists members without quantities (totals are in the ABM draft)', async () => {
    await openViewer()
    const table = await runPlan()
    expect(within(table).queryByRole('columnheader', { name: 'Qty' })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Group by section' })).not.toBeInTheDocument()
    expect(screen.getByText(/^3 members/)).toBeInTheDocument()
  })

  it('lists flags and the scale', async () => {
    await openViewer()
    await runPlan()
    await userEvent.click(tab('Flags'))
    const flags = screen.getByRole('list', { name: 'Flags on this page' })
    expect(within(flags).getByText(/lengths are not measured yet/)).toBeInTheDocument()
    expect(within(flags).getAllByText('Check')).toHaveLength(2)

    await userEvent.click(tab('Scale'))
    const panel = screen.getByRole('tabpanel')
    expect(within(panel).getByText(/1\/8" = 1'-0"/)).toBeInTheDocument()
    expect(within(panel).getByText('Confirm')).toBeInTheDocument()
    expect(within(panel).getByText(/3 of 3 printed dimensions measure true at this scale: not enough/)).toBeInTheDocument()
    // the printed grid spacing moved to the Grids tab
    expect(within(panel).queryByRole('table', { name: 'Grid spacing, as printed' })).not.toBeInTheDocument()

    await userEvent.click(tab('Page'))
    expect(within(screen.getByRole('tabpanel')).getByText('Plan')).toBeInTheDocument()
  })

  it('points from the Scale tab to the Grids tab for the grid spacing', async () => {
    await openViewer()
    await runPlan()
    await userEvent.click(tab('Scale'))
    await userEvent.click(within(screen.getByRole('tabpanel')).getByRole('button', { name: 'Grids tab' }))
    expect(tab('Grids')).toHaveAttribute('aria-selected', 'true')
    // the mock plan has one grid each way: nothing to space yet, but a view for each direction
    const panel = screen.getByRole('tabpanel')
    expect(await within(panel).findByText(/one grid in each direction/)).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('lists the grids as they are exported, and marks one on the drawing when it is pressed', async () => {
    const { container } = await openViewer()
    await runPlan()
    await userEvent.click(tab('Grids'))
    const panel = screen.getByRole('tabpanel')
    // the mock plan draws grid 1 (vertical) and A (horizontal): a view for each direction
    await userEvent.click(await within(panel).findByRole('button', { name: 'X grids' }))
    expect(within(within(panel).getByRole('table', { name: 'X grids' })).getByRole('button', { name: '1' })).toBeInTheDocument()
    expect(container.querySelector('.grid-overlay [data-highlighted="true"]')).toBeNull()

    await userEvent.click(within(panel).getByRole('button', { name: 'Y grids' }))
    expect(within(panel).queryByRole('table', { name: 'X grids' })).not.toBeInTheDocument()
    await userEvent.click(within(panel).getByRole('button', { name: 'A' }))
    expect(within(panel).getByRole('button', { name: 'A' })).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelector('.grid-overlay [data-highlighted="true"] title')).toHaveTextContent(/Grid A/)
    expect(container.querySelectorAll('.grid-overlay [data-highlighted="true"]')).toHaveLength(1)
  })

  it('shows a grid on the drawing even when grids were hidden from the Show menu', async () => {
    const { container } = await openViewer()
    await runPlan()
    await userEvent.click(await showOption(/Grids/))
    await waitFor(() => expect(container.querySelector('.grid-overlay')).toBeNull())
    await userEvent.click(tab('Grids'))
    const panel = screen.getByRole('tabpanel')
    await userEvent.click(await within(panel).findByRole('button', { name: 'Y grids' }))
    await userEvent.click(within(panel).getByRole('button', { name: 'A' }))
    await waitFor(() => expect(container.querySelector('.grid-overlay [data-highlighted="true"]')).not.toBeNull())
  })

  it('edits a grid from the Grids tab with the grid form', async () => {
    await openViewer()
    await runPlan()
    await userEvent.click(tab('Grids'))
    const panel = screen.getByRole('tabpanel')
    await userEvent.click(await within(panel).findByRole('button', { name: 'Y grids' }))
    await userEvent.click(within(panel).getByRole('button', { name: 'Edit grid A' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit Grid Line' })
    expect(within(dialog).getByLabelText('Grid Label')).toHaveValue('A')
  })

  it('fills the grid form with the printed spacing picked on the Grids tab, and saves it', async () => {
    let posted: unknown
    server.use(
      // grid 2 drawn 19'-0" right of grid 1, with 16'-5" printed between them
      http.get('*/api/v1/drawing-pages/:id/', () => {
        const run = mockDrawings.sets[0]!.pages[0]!.current_run as unknown as { grids: { label: string }[]; grid_spacings: unknown[] } | null
        if (run && !run.grids.some((g) => g.label === '2')) {
          run.grids.push({ ...run.grids[0]!, label: '2', x1: 321, x2: 321, bubbles: [] } as { label: string })
          run.grid_spacings = [{ grids: ['1', '2'], text: "16'-5\"", value_mm: 5003.8, drawn_mm: 5791.2, agrees: false }]
        }
      }),
      http.post('*/api/v1/drawing-pages/:id/grids/', async ({ request }) => {
        posted = await request.clone().json()
      }),
    )
    await openViewer()
    await runPlan()
    await userEvent.click(tab('Grids'))
    const panel = screen.getByRole('tabpanel')
    await userEvent.click(await within(panel).findByRole('button', { name: "Use the printed 16'-5\" for grid 2 from grid 1" }))

    const dialog = await screen.findByRole('dialog', { name: 'Edit Grid Line' })
    expect(within(dialog).getByLabelText('Grid Label')).toHaveValue('2')
    expect(within(dialog).getByLabelText('Reference Grid (Vertical)')).toHaveValue('1')
    expect(within(dialog).getByLabelText('Distance from Ref (ft / in)')).toHaveValue(`16' 5"`)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Grid' }))
    await waitFor(() => expect(posted).toMatchObject({ action: 'edit', label: '2', grid: { reference: '1', distance: `16' 5"`, direction: '+' } }))
  })

  it('changes the scale of this page, and goes back to the drawing\'s', async () => {
    await openViewer()
    await runPlan()
    await userEvent.click(tab('Scale'))
    const panel = screen.getByRole('tabpanel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Change' }))
    const dialog = await screen.findByRole('dialog', { name: 'Change the scale' })
    const field = within(dialog).getByRole('combobox', { name: 'Scale' })
    await userEvent.clear(field)
    await userEvent.type(field, 'a quarter')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save and run again' }))
    expect(await within(dialog).findByText(/Type a scale like/)).toBeInTheDocument()

    await userEvent.clear(field)
    await userEvent.type(field, '1/4" = 1\'-0"')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save and run again' }))
    expect(await screen.findByText(/Scale 1\/4" = 1'-0" saved: 1 page run again/)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(await within(panel).findByText('Set by you')).toBeInTheDocument()
    expect(within(panel).getByText(/^1\/4" = 1'-0"/)).toBeInTheDocument()

    await userEvent.click(within(panel).getByRole('button', { name: 'Use the drawing’s scale' }))
    await waitFor(() => expect(within(panel).queryByText('Set by you')).not.toBeInTheDocument())
  })

  it('sets the project scale for pages whose scale is not clear', async () => {
    await openViewer()
    await runPlan() // its scale is 1/8" but unconfirmed (several on the sheet)
    await userEvent.click(tab('Scale'))
    const panel = screen.getByRole('tabpanel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Change' }))
    const dialog = await screen.findByRole('dialog', { name: 'Change the scale' })
    await userEvent.click(within(dialog).getByRole('radio', { name: 'All pages in the project' }))
    expect(within(dialog).getByText(/Pages with a clear printed scale keep their own/)).toBeInTheDocument()
    const field = within(dialog).getByRole('combobox', { name: 'Scale' })
    await userEvent.clear(field)
    await userEvent.type(field, '3/16" = 1\'-0"')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save and run again' }))
    expect(await within(panel).findByText('Project scale')).toBeInTheDocument()
    expect(within(panel).queryByRole('button', { name: 'Use the drawing’s scale' })).not.toBeInTheDocument()
  })

  it('asks before replacing review work when the scale changes', async () => {
    const { page } = await openViewer()
    await runPlan()
    await userEvent.click(screen.getByRole('button', { name: /^Accept all \(/ }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: /^Accept \d+ remaining/ })).getByRole('button', { name: 'Accept all remaining' }))
    await screen.findByText(/^Accepted \d+ members?/)
    await userEvent.click(tab('Scale'))
    await userEvent.click(within(screen.getByRole('tabpanel')).getByRole('button', { name: 'Change' }))
    const dialog = await screen.findByRole('dialog', { name: 'Change the scale' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save and run again' }))
    const confirm = await screen.findByRole('dialog', { name: 'This page has review work' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Run again, keeping fixes' }))
    await waitFor(() => expect(mockDrawings.sets[0]!.pages.find((p) => p.id === page.id)!.scale).toBe('1/8" = 1\'-0"'))
  })

  it('offers no scale change to viewers', async () => {
    await openViewer(1, 'viewer')
    await userEvent.click(tab('Scale'))
    expect(within(screen.getByRole('tabpanel')).queryByRole('button', { name: 'Change' })).not.toBeInTheDocument()
  })

  it('gives the drawing the whole window, with the page tools along the top', async () => {
    const { container } = await openViewer()
    const workspace = container.querySelector('.workspace')!
    const header = container.querySelector('.workspace__header')!
    expect(within(header as HTMLElement).getByRole('tablist', { name: 'Page tools' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Full drawing' }))
    expect(workspace).toHaveAttribute('data-full', 'on')
    expect(screen.queryByRole('tabpanel')).not.toBeInTheDocument()
    expect(container.querySelector('.workspace__strip')).toBeNull()

    await userEvent.click(tab('Flags')) // the tools stay at hand
    expect(screen.getByRole('tabpanel')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Exit full drawing' }))
    expect(workspace).toHaveAttribute('data-full', 'off')
    expect(container.querySelector('.workspace__strip')).toBeNull() // back as it was: closed until asked for
  })

  it('collapses the panel when its tab is chosen again', async () => {
    await openViewer()
    expect(tab('Quantities')).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(tab('Quantities'))
    expect(screen.queryByRole('tabpanel')).not.toBeInTheDocument()
    expect(tab('Quantities')).toHaveAttribute('aria-selected', 'false')
  })

  it('viewers can look but not run', async () => {
    await openViewer(1, 'viewer')
    await userEvent.click(tab('Page'))
    const panel = screen.getByRole('tabpanel')
    expect(within(panel).getByText('This page has not been processed yet.')).toBeInTheDocument()
    expect(within(panel).queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows a clear message for an unknown page', async () => {
    const project = mockProjects.create('Warehouse', OWNER)
    mockBackend.startSession(OWNER)
    renderApp(`/projects/${project.id}/pages/00000000-0000-0000-0000-000000000000`)
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  })
})

/** Backend Step B: the page list's runs will be RunListItem (no overlay data, no summary). */
const RUN_LIST_ITEM_FIELDS = [
  'id',
  'status',
  'engine_name',
  'engine_version',
  'engine_outdated',
  'current_engine_version',
  'page_kind',
  'review_reasons',
  'scale_text',
  'scale_ratio',
  'scale_confidence',
  'member_count',
  'created_at',
]

describe('Slim page list (Step B)', () => {
  /** Pages 1 and 2 processed; the list sends slim runs. Opens page 1, then switches to page 2
   *  while its detail is held: meanwhile the viewer has only page 2's list item (and page 1's
   *  detail, kept as placeholder data). */
  async function switchWithSlimList() {
    const project = mockProjects.create('Warehouse', OWNER)
    mockBackend.startSession(OWNER)
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:3'], 'GA.pdf'))
    const [page1, page2] = mockDrawings.sets[0]!.pages
    for (const p of [page1!, page2!]) {
      await fetch(`http://localhost/api/v1/drawing-pages/${p.id}/run-plan/`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    }
    // Page 2's detail differs from page 1's, so stale overlays would show.
    Object.assign(mockDrawings.sets[0]!.pages[1]!.current_run!, { columns: [], grids: [], summary: { ...page2!.current_run!.summary, paths: 1234 } })

    let releaseDetail = () => {}
    const detailHeld = new Promise<void>((resolve) => (releaseDetail = resolve))
    onTestFinished(() => releaseDetail())
    server.use(
      http.get('*/api/v1/drawing-sets/:id/pages/', () =>
        HttpResponse.json(
          mockDrawings.sets[0]!.pages.map((p) => ({
            ...p,
            current_run: p.current_run && Object.fromEntries(Object.entries(p.current_run).filter(([k]) => RUN_LIST_ITEM_FIELDS.includes(k))),
          })),
        ),
      ),
      http.get(`*/api/v1/drawing-pages/${page2!.id}/`, async () => {
        await detailHeld // then falls through to the default handler
      }),
    )
    renderApp(`/projects/${project.id}/pages/${page1!.id}`)
    await screen.findByRole('heading', { level: 1, name: /^Page 1 of 3/ })
    expect(await screen.findByText('Column (3)')).toBeInTheDocument() // page 1's own overlays
    await userEvent.click(screen.getByRole('button', { name: 'Next page' }))
    await screen.findByRole('heading', { level: 1, name: /^Page 2 of 3/ })
    return { releaseDetail }
  }

  it('shows loading for overlays and run panels until the page detail arrives, then its data', async () => {
    const { releaseDetail } = await switchWithSlimList()

    // Page 2 from its list item: no overlays or counts (not page 1's either), and no crash.
    expect(screen.getByText('Loading the drawing overlays…')).toBeInTheDocument()
    expect(screen.queryByText(/^Column \(/)).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: /Grids/ })).not.toBeInTheDocument()
    await userEvent.click(tab('Page'))
    expect(within(screen.getByRole('tabpanel')).getByText('Loading the page analysis…')).toBeInTheDocument()
    await userEvent.click(tab('Scale'))
    expect(within(screen.getByRole('tabpanel')).getByText('Loading the scale…')).toBeInTheDocument()
    await userEvent.click(tab('Level'))
    expect(within(screen.getByRole('tabpanel')).getByText('Loading the grid intersections…')).toBeInTheDocument()

    releaseDetail()
    await waitFor(() => expect(screen.queryByText('Loading the drawing overlays…')).not.toBeInTheDocument())
    expect(screen.queryByText(/^Column \(/)).not.toBeInTheDocument() // page 2 has none
    await userEvent.click(tab('Scale'))
    expect(within(screen.getByRole('tabpanel')).getByText(/^1\/8" = 1'-0"/)).toBeInTheDocument()
    await userEvent.click(tab('Page'))
    expect(within(screen.getByRole('tabpanel')).getByText('1,234')).toBeInTheDocument() // page 2's vector lines
  })
})

describe('Team feedback, 10 Dec 2026', () => {
  it('pans the drawing without dragging away the picture of the page', async () => {
    const { container } = await openViewer()
    await waitFor(() => expect(container.querySelector('img.page-preview')).not.toBeNull())
    for (const img of container.querySelectorAll('img.page-preview')) expect(img).toHaveAttribute('draggable', 'false')
    // a drag started anywhere on the drawing is a pan, never the browser dragging an image
    const scroll = container.querySelector('.stage__scroll')!
    expect(fireEvent.dragStart(scroll)).toBe(false)
  })

  it('draws grids not yet confirmed boldly, and confirmed ones as before', async () => {
    const { container } = await openViewer()
    await runPlan()
    await waitFor(() => expect(container.querySelector('.grid-overlay g[data-confirmed]')).not.toBeNull())
    const of = (label: string) => [...container.querySelectorAll<SVGGElement>('.grid-overlay > g')].find((g) => g.textContent?.includes(label))!
    // grid 1's spacing is printed on the sheet (19'-0" to grid 2); nothing confirms grid A
    expect(of('1')).toHaveAttribute('data-confirmed', 'true')
    expect(of('A')).toHaveAttribute('data-confirmed', 'false')
  })

  it('edits a grid by clicking its label as well as its line', async () => {
    const { container } = await openViewer()
    await runPlan()
    await screen.findByRole('button', { name: 'Edit grid 1' })
    const label = container.querySelector<SVGElement>('.grid-overlay [data-grid-label="1"]')!
    await userEvent.click(label)
    expect(await screen.findByRole('dialog', { name: 'Edit Grid Line' })).toBeInTheDocument()
  })

  it('runs the page from the drawing, also in the full drawing view', async () => {
    await openViewer()
    await userEvent.click(screen.getByRole('button', { name: 'Full drawing' }))
    await userEvent.click(screen.getByRole('button', { name: 'Run Plan — this page' }))
    expect(await screen.findByRole('button', { name: 'Run again — this page' })).toBeInTheDocument()
  })

  it('offers no run from the drawing to viewers', async () => {
    await openViewer(1, 'viewer')
    expect(screen.queryByRole('button', { name: /— this page$/ })).not.toBeInTheDocument()
  })
})
