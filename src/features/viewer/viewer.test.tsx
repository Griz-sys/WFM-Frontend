import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'

import { absentGrid, absentMember } from '../../test/absentGrid'
import { mockBackend } from '../../test/mockBackend'
import { acceptUpload, mockDrawings } from '../../test/mockDrawings'
import { mockProjects } from '../../test/mockProjects'
import { preloadRoutes, renderApp } from '../../test/renderApp'
import { server } from '../../test/server'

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


const tab = (name: string) => screen.getByRole('tab', { name: new RegExp(`^${name}`) })
const memberRows = () => within(screen.getByRole('list', { name: 'Members' })).getAllByRole('listitem')
/** The n-th (1-based) row of a section, by its name. */
const rowButton = (n: number, name = 'W12X26') => screen.getAllByRole('button', { name: new RegExp(`^${name}`) })[n - 1]!
const editButton = (n: number, name = 'W12X26') => screen.getAllByRole('button', { name: new RegExp(`^Edit ${name}`) })[n - 1]!
const pagerOptions = () => within(screen.getByRole('group', { name: 'Pages' })).getAllByRole('option')
const nextPage = () => screen.getByRole('button', { name: /^Next page/ })

/** Steps the zoom with the − / + buttons until the drawing is at 100%. */
async function zoomTo100() {
  const drawing = await screen.findByRole('img', { name: /Drawing/ })
  for (let i = 0; i < 20 && drawing.getAttribute('data-zoom') !== '1'; i++) {
    const below = Number(drawing.getAttribute('data-zoom')) < 1
    await userEvent.click(screen.getByRole('button', { name: below ? 'Zoom in' : 'Zoom out' }))
  }
  expect(drawing).toHaveAttribute('data-zoom', '1')
}

/** Run extraction on the open page from the top bar, and return the list of its members. */
async function runPlan() {
  await userEvent.click(screen.getByRole('button', { name: 'Run extraction' }))
  await waitFor(() => expect(memberRows()).toHaveLength(3))
  return screen.getByRole('list', { name: 'Members' })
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
    await fetch(`http://localhost/api/v1/drawing-pages/${mockDrawings.sets[0]!.pages[1]!.id}/run-plan/`, { method: 'POST' }) // only a page read can be opened
    renderApp(`/projects/${project.id}`)
    await userEvent.click(await screen.findByRole('link', { name: 'Open Page 2 of GA.pdf' }))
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
    expect(pagerOptions()).toHaveLength(2)
    await userEvent.click(nextPage())
    expect(await screen.findByRole('heading', { level: 1, name: /^Page 3 of 3/ })).toBeInTheDocument()
  })

  it('opened from a batch, goes through that batch only, in its order, and goes back to it', async () => {
    const project = mockProjects.create('Warehouse', OWNER)
    mockBackend.startSession(OWNER)
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:3'], 'GA.pdf'))
    const [first, , third] = mockDrawings.sets[0]!.pages
    const batch = mockDrawings.addBatch(project.id, 'Level 2 framing', [third!.id, first!.id])
    renderApp(`/projects/${project.id}/pages/${third!.id}?batch=${batch}`)
    await screen.findByRole('heading', { level: 1, name: /^Page 3 of 3/ })
    await waitFor(() => expect(pagerOptions()).toHaveLength(2))
    const back = `/projects/${project.id}/batches/${batch}`
    expect(screen.getByRole('link', { name: 'Back to project' })).toHaveAttribute('href', back)
    expect(screen.getByRole('link', { name: 'Level 2 framing' })).toHaveAttribute('href', back)

    await userEvent.click(nextPage())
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
    await waitFor(() => expect(pagerOptions()).toHaveLength(2))
    expect(screen.getByText(/Plans only/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Warehouse' })).toHaveAttribute('href', `/projects/${project.id}?tab=plan`)

    await userEvent.click(nextPage())
    expect(await screen.findByRole('heading', { level: 1, name: /^Page 3 of 3/ })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Show all pages' }))
    await waitFor(() => expect(pagerOptions()).toHaveLength(3))
  })

  it('goes back to the project from the back button', async () => {
    await openViewer(2)
    await userEvent.click(screen.getByRole('link', { name: 'Back to project' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Warehouse' })).toBeInTheDocument()
  })

  it('moves between pages with Previous/Next, keeping the zoom', async () => {
    await openViewer(1)
    expect(screen.getByRole('button', { name: /^Previous page/ })).toBeDisabled()
    await zoomTo100()
    await userEvent.click(nextPage())
    expect(screen.queryByText('Opening page…')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: /^Page 2 of 3/ })).toBeInTheDocument()
    expect(await screen.findByRole('img', { name: /Drawing: page 2/ })).toHaveAttribute('data-zoom', '1')
    await userEvent.selectOptions(within(screen.getByRole('group', { name: 'Pages' })).getByLabelText('Page'), pagerOptions()[2]!)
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
    expect(screen.queryByRole('button', { name: 'Run extraction' })).not.toBeInTheDocument()
  })

  it("moves a member's end by dragging it, snapping to the grid (team, 10 Dec 2026)", async () => {
    const { container } = await openViewer()
    await runPlan()
    await userEvent.click(rowButton(2))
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
    const list = await runPlan()
    await userEvent.click(rowButton(2))
    await waitFor(() => expect(container.querySelector('.member-overlay--top .member-span__handle[data-end="end"]')).not.toBeNull())
    expect(screen.getByText(/Hold Shift to keep its angle/)).toBeInTheDocument()
    const end = container.querySelector<SVGCircleElement>('.member-overlay--top .member-span__handle[data-end="end"]')!
    const zoom = Number(screen.getByRole('img', { name: /Drawing/ }).getAttribute('data-zoom'))
    const at = (x: number, y: number) => ({ clientX: x * zoom, clientY: (1684 - y) * zoom })
    const line = () => container.querySelector('.member-span line')!
    const level = line().getAttribute('y1')

    // A press with Shift would extend a selection made before it across the page
    document.getSelection()!.selectAllChildren(list)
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

  describe('typing the length of a dragged end with Ctrl', () => {
    async function dragEndWithCtrl() {
      const { container } = await openViewer()
      await runPlan()
      await userEvent.click(rowButton(2))
      await waitFor(() => expect(container.querySelector('.member-overlay--top .member-span__handle[data-end="end"]')).not.toBeNull())
      expect(screen.getByText(/Press Ctrl while dragging to type its length/)).toBeInTheDocument()
      const end = container.querySelector<SVGCircleElement>('.member-overlay--top .member-span__handle[data-end="end"]')!
      const zoom = Number(screen.getByRole('img', { name: /Drawing/ }).getAttribute('data-zoom'))
      const at = (x: number, y: number) => ({ clientX: x * zoom, clientY: (1684 - y) * zoom })
      const endX = () => container.querySelector('.member-span line')!.getAttribute('x2')
      // The end goes from (450, 95) to grid A at (305, 95), the start staying at (150, 95).
      fireEvent.pointerDown(end, { button: 0, ...at(450, 95) })
      fireEvent.pointerMove(end, at(305, 99))
      fireEvent.keyDown(window, { key: 'Control' })
      const box = await screen.findByRole('textbox', { name: 'Member length' })
      fireEvent.pointerUp(end, at(305, 99))
      return { box, end, endX, zoom, at }
    }

    it('opens a length box, kept after the mouse is released, and moves the end to the typed length', async () => {
      const { box, endX, zoom } = await dragEndWithCtrl()
      expect(box).toHaveValue(`17'-2 11/16"`)
      expect(box).toHaveFocus()
      expect(endX()).toBe(String(305 * zoom)) // released, but nothing moved yet

      await userEvent.clear(box)
      await userEvent.type(box, `20'-0"`)
      // 20'-0" at 1/8" = 1'-0" is 180 pt: from x = 150 towards the pointer, to 330
      await waitFor(() => expect(endX()).toBe(String(330 * zoom)))
      await userEvent.keyboard('{Enter}')

      expect(await screen.findByText(`Length now 20'-0"`)).toBeInTheDocument()
      expect(screen.queryByRole('textbox', { name: 'Member length' })).not.toBeInTheDocument()
      await waitFor(() => expect(endX()).toBe(String(330 * zoom)))
    })

    it('keeps the drawing still and the end where it was placed while the move saves', async () => {
      let release!: () => void
      const held = new Promise<void>((resolve) => (release = resolve))
      onTestFinished(release)
      server.use(
        http.patch('*/api/v1/members/:id/', async () => {
          await held // then falls through to the default handler
        }),
      )
      const { box, endX, zoom } = await dragEndWithCtrl()
      await userEvent.clear(box)
      await userEvent.type(box, `20'-0"{Enter}`)
      await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Member length' })).not.toBeInTheDocument())

      // A status line above the drawing would push it down for the length of the request
      expect(screen.queryByText('Moving the end…')).not.toBeInTheDocument()
      expect(endX()).toBe(String(330 * zoom)) // not back at 450 until the saved member arrives

      release()
      expect(await screen.findByText(`Length now 20'-0"`)).toBeInTheDocument()
      expect(endX()).toBe(String(330 * zoom))
    })

    it("takes a fraction of an inch without whole inches (30' 3/16\")", async () => {
      const { box } = await dragEndWithCtrl()
      await userEvent.clear(box)
      await userEvent.type(box, `30' 3/16"{Enter}`)
      expect(box).not.toHaveAttribute('aria-invalid')
      expect(await screen.findByText(`Length now 30'-0"`)).toBeInTheDocument() // the mock rounds to the inch
    })

    it('keeps the dragged place, snap and all, when Enter is pressed on the length as it was', async () => {
      const { box, endX, zoom } = await dragEndWithCtrl()
      await userEvent.type(box, '{Enter}')
      expect(await screen.findByText("Length now 17'-3\"")).toBeInTheDocument()
      await waitFor(() => expect(endX()).toBe(String(305 * zoom)))
    })

    it('leaves the member alone on Esc', async () => {
      const { box, endX, zoom } = await dragEndWithCtrl()
      await userEvent.type(box, '{Escape}')
      expect(screen.queryByRole('textbox', { name: 'Member length' })).not.toBeInTheDocument()
      expect(endX()).toBe(String(450 * zoom))
      expect(screen.queryByText(/Length now/)).not.toBeInTheDocument()
    })

    it('says what a length looks like and stays open when what is typed is not one', async () => {
      const { box, endX, zoom } = await dragEndWithCtrl()
      await userEvent.clear(box)
      await userEvent.type(box, 'abc{Enter}')
      expect(box).toHaveAttribute('aria-invalid', 'true')
      expect(screen.getByText(`Type a length like 12'-6", 3/16" or 3810 mm`)).toBeInTheDocument()
      expect(endX()).toBe(String(305 * zoom)) // the preview falls back to where the pointer was
      expect(screen.queryByText(/Length now/)).not.toBeInTheDocument()
    })
  })

  it('undoes and redoes a dragged end, its line and its length, and the open form follows', async () => {
    const { container } = await openViewer()
    await runPlan()
    await userEvent.click(editButton(2))
    const length = () => screen.getByRole('textbox', { name: 'Length' })
    expect(length()).toHaveValue("33'-4\"")
    const undo = () => screen.getByRole('button', { name: /^Undo/ })
    expect(undo()).toBeDisabled()

    await waitFor(() => expect(container.querySelector('.member-span__handle[data-end="end"]')).not.toBeNull())
    const end = container.querySelector<SVGCircleElement>('.member-span__handle[data-end="end"]')!
    const zoom = Number(screen.getByRole('img', { name: /Drawing/ }).getAttribute('data-zoom'))
    const endX = () => container.querySelector('.member-span line')!.getAttribute('x2')
    fireEvent.pointerDown(end, { button: 0, clientX: 450 * zoom, clientY: (1684 - 95) * zoom })
    fireEvent.pointerMove(end, { clientX: 305 * zoom, clientY: (1684 - 99) * zoom })
    fireEvent.pointerUp(end, { clientX: 305 * zoom, clientY: (1684 - 99) * zoom })
    await waitFor(() => expect(length()).toHaveValue("17'-3\""))
    expect(undo()).toHaveAttribute('aria-label', 'Undo: W12X26 end moved (Ctrl+Z)')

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

  it('lists the grids, and marks one on the drawing when it is pressed', async () => {
    const { container } = await openViewer()
    await runPlan()
    await userEvent.click(tab('Grids'))
    const panel = screen.getByRole('tabpanel')
    // the mock plan draws grid 1 (vertical) and A (horizontal): a row for each
    const table = await within(panel).findByRole('table', { name: 'Grids' })
    expect(within(table).getByRole('button', { name: '1' })).toBeInTheDocument()
    expect(container.querySelector('.grid-overlay [data-highlighted="true"]')).toBeNull()
    await userEvent.click(within(table).getByRole('button', { name: 'A' }))
    expect(within(table).getByRole('button', { name: 'A' })).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelector('.grid-overlay [data-highlighted="true"] title')).toHaveTextContent(/Grid A/)
    expect(container.querySelectorAll('.grid-overlay [data-highlighted="true"]')).toHaveLength(1)
    // one direction at a time shows the spacing between its grids
    await userEvent.click(within(panel).getByRole('button', { name: 'X grids' }))
    expect(within(within(panel).getByRole('table', { name: 'X grids' })).getByRole('button', { name: '1' })).toBeInTheDocument()
  })

  it('shows a grid on the drawing even when grids were hidden', async () => {
    const { container } = await openViewer()
    await runPlan()
    await userEvent.click(within(screen.getByRole('group', { name: 'Show on the drawing' })).getByRole('checkbox', { name: 'Grids' }))
    await waitFor(() => expect(container.querySelector('.grid-overlay')).toBeNull())
    await userEvent.click(tab('Grids'))
    const panel = screen.getByRole('tabpanel')
    await userEvent.click(await within(panel).findByRole('button', { name: 'A' }))
    await waitFor(() => expect(container.querySelector('.grid-overlay [data-highlighted="true"]')).not.toBeNull())
  })

  it('edits a grid from the Grids tab with the grid form', async () => {
    await openViewer()
    await runPlan()
    await userEvent.click(tab('Grids'))
    await userEvent.click(await screen.findByRole('button', { name: 'Edit grid A' }))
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

  it('shows the scale as a field of the Grids tab: change it, and go back to the drawing\'s', async () => {
    await openViewer()
    await runPlan()
    await userEvent.click(tab('Grids'))
    const panel = screen.getByRole('tabpanel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Change the scale' }))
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
    expect(within(panel).getByText(/Scale 1\/4" = 1'-0"/)).toBeInTheDocument()

    await userEvent.click(within(panel).getByRole('button', { name: 'Change the scale' }))
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Use the drawing’s scale' }))
    await waitFor(() => expect(within(panel).queryByText('Set by you')).not.toBeInTheDocument())
  })

  it('sets the project scale for pages whose scale is not clear', async () => {
    await openViewer()
    await runPlan() // its scale is 1/8" but unconfirmed (several on the sheet)
    await userEvent.click(tab('Grids'))
    const panel = screen.getByRole('tabpanel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Change the scale' }))
    const dialog = await screen.findByRole('dialog', { name: 'Change the scale' })
    await userEvent.click(within(dialog).getByRole('radio', { name: 'All pages in the project' }))
    expect(within(dialog).getByText(/Pages with a clear printed scale keep their own/)).toBeInTheDocument()
    const field = within(dialog).getByRole('combobox', { name: 'Scale' })
    await userEvent.clear(field)
    await userEvent.type(field, '3/16" = 1\'-0"')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save and run again' }))
    expect(await within(panel).findByText('Project scale')).toBeInTheDocument()
    await userEvent.click(within(panel).getByRole('button', { name: 'Change the scale' }))
    expect(within(await screen.findByRole('dialog')).queryByRole('button', { name: 'Use the drawing’s scale' })).not.toBeInTheDocument()
  })

  it('asks before replacing a page’s edits when the scale changes', async () => {
    const { page } = await openViewer()
    await runPlan()
    await userEvent.click(editButton(1))
    await userEvent.click(await screen.findByRole('button', { name: 'Save changes' })) // someone edited the page
    await screen.findByText('Saved')
    await userEvent.click(tab('Grids'))
    await userEvent.click(within(screen.getByRole('tabpanel')).getByRole('button', { name: 'Change the scale' }))
    const dialog = await screen.findByRole('dialog', { name: 'Change the scale' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save and run again' }))
    const confirm = await screen.findByRole('dialog', { name: 'This page has review work' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Run again, keeping fixes' }))
    await waitFor(() => expect(mockDrawings.sets[0]!.pages.find((p) => p.id === page.id)!.scale).toBe('1/8" = 1\'-0"'))
  })

  it('offers no scale change to viewers', async () => {
    await openViewer(1, 'viewer')
    await userEvent.click(tab('Grids'))
    expect(within(screen.getByRole('tabpanel')).queryByRole('button', { name: 'Change the scale' })).not.toBeInTheDocument()
  })

  it('viewers can look but not run', async () => {
    await openViewer(1, 'viewer')
    await userEvent.click(tab('Page'))
    const panel = screen.getByRole('tabpanel')
    expect(within(panel).getByText('This page has not been processed yet.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Run extraction/ })).not.toBeInTheDocument()
  })

  it('shows a clear message for an unknown page', async () => {
    const project = mockProjects.create('Warehouse', OWNER)
    mockBackend.startSession(OWNER)
    renderApp(`/projects/${project.id}/pages/00000000-0000-0000-0000-000000000000`)
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  })
})

describe('Grids the plan does not draw', () => {
  const EARLIER = { grids: [], deleted: ['9'], absent_ignored: ['Z'] }

  const unfold = async () => userEvent.click(await screen.findByRole('button', { name: /^Not drawn on this plan/ }))

  /** Opens the review of grid C, where the first two members of a run page end. */
  async function openAbsentGrid() {
    const view = await openViewer()
    ;(view.page as { grid_edits: unknown }).grid_edits = EARLIER
    await runPlan()
    const [first, second] = mockDrawings.members(view.page.id)
    mockDrawings.offerAbsentGrids(view.page.id, [absentGrid([absentMember(first!.id), absentMember(second!.id, { designation: 'W12X26' })])])
    await userEvent.click(tab('Grids'))
    await unfold()
    await userEvent.click(await screen.findByRole('button', { name: 'Review grid C' }))
    const lit = () => [...view.container.querySelectorAll('.member-overlay [data-lit]')].map((m) => m.getAttribute('data-member-id'))
    const previewed = () => view.container.querySelectorAll('.ghost-overlay__line').length
    return { ...view, first: first!, second: second!, lit, previewed }
  }

  it('snaps the ticked members as one step, and Undo puts back the earlier grid edits', async () => {
    const put: unknown[] = []
    server.use(
      http.put('*/api/v1/drawing-pages/:id/grids/', async ({ request }) => {
        put.push(await request.clone().json())
      }),
    )
    const { container, first, second, lit, previewed } = await openAbsentGrid()
    expect(lit()).toEqual([first.id, second.id])
    expect(previewed()).toBe(1)
    expect(container.querySelector('[data-placing]')).toBeNull()
    await userEvent.click(screen.getByRole('checkbox', { name: /^W12X26/ }))
    expect(lit()).toEqual([first.id])

    await userEvent.click(screen.getByRole('button', { name: 'Snap 1 member' }))
    expect(await screen.findByText(/1 of 2 members snapped/)).toBeInTheDocument()
    expect(lit()).toEqual([])
    expect(previewed()).toBe(0)
    await waitFor(() => expect(container.querySelector('.grid-overlay [data-absent="true"] title')).toHaveTextContent('Grid C. Not drawn on this plan: placed from other plans'))
    expect(container.querySelector('.grid-overlay [data-absent="true"]')).toHaveAttribute('data-confirmed', 'true')
    const row = (await within(screen.getByRole('table', { name: 'Grids' })).findByRole('button', { name: 'C' })).closest('tr')!
    expect(row).toHaveTextContent('Not drawn here')
    expect(screen.getByRole('button', { name: /^Undo/ })).toHaveAttribute('aria-label', 'Undo: Grid “C” added, 1 member snapped to it (Ctrl+Z)')

    await userEvent.click(screen.getByRole('button', { name: /^Undo/ }))
    expect(await screen.findByText(/2 members end here/)).toBeInTheDocument()
    expect(put).toEqual([expect.objectContaining({ grid_edits: EARLIER })])
    expect(screen.getByRole('button', { name: /^Undo/ })).toBeDisabled()
  })

  it('records a change made after an Undo against what the Undo saved, before the page is read again', async () => {
    const put: unknown[] = []
    let held = false
    let release = () => {}
    const gate = new Promise<void>((done) => (release = done))
    server.use(
      http.put('*/api/v1/drawing-pages/:id/grids/', async ({ request }) => {
        put.push(await request.clone().json())
        // the page is not read again until released
        held = true
      }),
      http.get('*/api/v1/drawing-pages/:id/', async () => {
        if (held) await gate
      }),
    )
    await openAbsentGrid()
    await userEvent.click(screen.getByRole('button', { name: 'Snap 2 members' }))
    await screen.findByText(/2 of 2 members snapped/)
    await userEvent.click(screen.getByRole('button', { name: /^Undo/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Ignore grid C' }))
    await screen.findByRole('button', { name: 'Ignored (1)' })
    held = false
    release()
    await userEvent.click(screen.getByRole('button', { name: /^Undo/ }))
    await waitFor(() => expect(put).toHaveLength(2))
    expect(put[1]).toEqual(expect.objectContaining({ grid_edits: EARLIER }))
  })

  it('asks once for the list and once for the export after a save', async () => {
    const asked: string[] = []
    const { container } = await openAbsentGrid()
    await screen.findByRole('table', { name: 'Grids' })
    server.events.on('request:start', ({ request }) => {
      const what = /\/(absent-grids|tekla)\/$/.exec(request.url)?.[1]
      if (what && request.method === 'GET') asked.push(what)
    })
    onTestFinished(() => server.events.removeAllListeners())
    await userEvent.click(screen.getByRole('button', { name: 'Snap 2 members' }))
    expect(await screen.findByText(/2 of 2 members snapped/)).toBeInTheDocument()
    await waitFor(() => expect(container.querySelector('.grid-overlay [data-absent="true"]')).not.toBeNull())
    expect(asked.toSorted()).toEqual(['absent-grids', 'tekla'])
  })

  it('takes the preview off the drawing when another tab is opened', async () => {
    const { lit, previewed } = await openAbsentGrid()
    expect(previewed()).toBe(1)
    await userEvent.click(tab('Members'))
    expect(previewed()).toBe(0)
    expect(lit()).toEqual([])
    await userEvent.click(tab('Grids'))
    await unfold()
    expect(await screen.findByRole('button', { name: 'Review grid C' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('asks for the list again after a member is changed on the page', async () => {
    const asked = vi.fn()
    server.events.on('request:start', ({ request }) => {
      if (request.url.endsWith('/absent-grids/')) asked()
    })
    onTestFinished(() => server.events.removeAllListeners())
    await openAbsentGrid()
    expect(asked).toHaveBeenCalledTimes(1)
    await userEvent.click(tab('Members'))
    await userEvent.click(rowButton(1))
    await userEvent.keyboard('{Delete}')
    await waitFor(() => expect(memberRows()).toHaveLength(2))
    await userEvent.click(tab('Grids'))
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(2))
  })
})

describe('Page tab sections', () => {
  const sectionButtons = () => within(screen.getByRole('tabpanel')).getAllByRole('button', { expanded: undefined }).filter((b) => b.hasAttribute('aria-expanded'))

  it('is a summary, then Flags, Level, Counted area, ABM, Export and Technical details, each folding', async () => {
    await openViewer()
    await runPlan()
    await userEvent.click(tab('Page'))
    const panel = screen.getByRole('tabpanel')
    const titles = within(panel)
      .getAllByRole('heading', { level: 3 })
      .map((h) => h.querySelector('.page-section__title')?.textContent)
    expect(titles).toEqual(['Flags', 'Level', 'Counted area', 'ABM', 'Export', 'Technical details'])
    expect(sectionButtons().length).toBe(titles.length)
  })

  it('leaves the quiet sections closed and opens Export, the one action', async () => {
    await openViewer()
    await runPlan()
    await userEvent.click(tab('Page'))
    const panel = screen.getByRole('tabpanel')
    const open = (name: RegExp) => within(panel).getByRole('button', { name }).getAttribute('aria-expanded')
    expect(open(/^ABM/)).toBe('false')
    expect(open(/^Technical details/)).toBe('false')
    expect(open(/^Export CSV for Tekla/)).toBe('true')
    expect(within(panel).getByRole('button', { name: 'Export CSV' })).toBeVisible()
  })

  it('opens the Level section when the page was opened from a link to it', async () => {
    const project = mockProjects.create('Warehouse', OWNER)
    mockBackend.startSession(OWNER)
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:3'], 'GA.pdf'))
    const page = mockDrawings.sets[0]!.pages[0]!
    await fetch(`http://localhost/api/v1/drawing-pages/${page.id}/run-plan/`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    renderApp(`/projects/${project.id}/pages/${page.id}?tab=level`)
    const level = await screen.findByRole('button', { name: /^Level/ })
    expect(level).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Save level' })).toBeVisible()
  })
})

describe('Tekla export while a page runs again', () => {
  it('is not requested: the backend refuses it for a page that is processing', async () => {
    const project = mockProjects.create('Warehouse', OWNER)
    mockBackend.startSession(OWNER)
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:3'], 'GA.pdf'))
    const page = mockDrawings.sets[0]!.pages[0]!
    await fetch(`http://localhost/api/v1/drawing-pages/${page.id}/run-plan/`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    // Running again: the old run stays current while the status is processing.
    ;(mockDrawings.sets[0]!.pages[0] as { status: string }).status = 'processing'
    const requested: string[] = []
    server.use(
      http.get('*/api/v1/drawing-pages/:id/tekla/', ({ request }) => {
        requested.push(request.url)
        return HttpResponse.json({ error: { code: 'page_not_processed', message: 'Run the page first.' } }, { status: 409 })
      }),
    )
    renderApp(`/projects/${project.id}/pages/${page.id}`)
    await screen.findByRole('heading', { level: 1, name: /^Page 1 of 3/ })
    await screen.findByRole('checkbox', { name: 'Columns 3' })
    expect(requested).toEqual([])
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
    expect(await screen.findByRole('checkbox', { name: 'Columns 3' })).toBeInTheDocument() // page 1's own overlays
    await userEvent.click(nextPage())
    await screen.findByRole('heading', { level: 1, name: /^Page 2 of 3/ })
    return { releaseDetail }
  }

  it('shows loading for overlays and run panels until the page detail arrives, then its data', async () => {
    const { releaseDetail } = await switchWithSlimList()

    // Page 2 from its list item: no overlays or counts (not page 1's either), and no crash.
    expect(screen.getByText('Loading the drawing overlays…')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Columns' })).toBeInTheDocument() // no count: not page 1's
    await userEvent.click(tab('Page'))
    expect(within(screen.getByRole('tabpanel')).getByText('Loading the page analysis…')).toBeInTheDocument()
    expect(within(screen.getByRole('tabpanel')).getByText('Loading the grid intersections…')).toBeInTheDocument()
    await userEvent.click(tab('Grids'))
    expect(within(screen.getByRole('tabpanel')).getByText('Loading the scale…')).toBeInTheDocument()

    releaseDetail()
    await waitFor(() => expect(screen.queryByText('Loading the drawing overlays…')).not.toBeInTheDocument())
    expect(screen.getByRole('checkbox', { name: 'Columns' })).toBeInTheDocument() // page 2 has none
    expect(within(screen.getByRole('tabpanel')).getByText(/Scale 1\/8" = 1'-0"/)).toBeInTheDocument()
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

  it('shows a grid’s row when its label on the drawing is clicked', async () => {
    const { container } = await openViewer()
    await runPlan()
    await waitFor(() => expect(container.querySelector('.grid-overlay [data-grid-label="1"]')).not.toBeNull())
    // the label bubbles of a grid select it, as its line does
    await userEvent.click(container.querySelector('.grid-overlay__hit')!)
    expect(await screen.findByRole('button', { name: 'Edit grid 1' })).toBeInTheDocument()
    expect(tab('Grids')).toHaveAttribute('aria-selected', 'true')
  })

  it('runs the page from the top bar', async () => {
    await openViewer()
    await userEvent.click(screen.getByRole('button', { name: 'Run extraction' }))
    expect(await screen.findByRole('button', { name: 'Run extraction again' })).toBeInTheDocument()
  })

  /** Opens page 1 afresh, already run and with the status given. */
  async function openRunPage(status: 'reviewed' | 'added') {
    const { project, page, unmount } = await openViewer()
    await runPlan()
    unmount()
    Object.assign(page, { status })
    renderApp(`/projects/${project.id}/pages/${page.id}`)
    await screen.findByRole('heading', { level: 1, name: /^Page 1 of 3/ })
    return page
  }

  it('runs a page in the ABM again from the top bar, and keeps it in the ABM', async () => {
    const page = await openRunPage('added')
    const firstRun = page.current_run!.id
    await userEvent.click(await screen.findByRole('button', { name: 'Run extraction again' }))
    const dialog = await screen.findByRole('dialog', { name: 'Run page 1 again?' })
    expect(within(dialog).getByText(/stays in the ABM/)).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Run again' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(page.current_run!.id).not.toBe(firstRun)
    expect(page.status).toBe('added')
    expect(await screen.findByRole('button', { name: 'Run extraction again' })).toBeInTheDocument()
  })

  it('offers to run a reviewed page again, without mentioning the ABM', async () => {
    await openRunPage('reviewed')
    await userEvent.click(await screen.findByRole('button', { name: 'Run extraction again' }))
    const dialog = await screen.findByRole('dialog', { name: 'Run page 1 again?' })
    expect(within(dialog).queryByText(/stays in the ABM/)).not.toBeInTheDocument()
  })

  it('pops up an alert on the run button when an older Steelo read the page', async () => {
    mockDrawings.outdate([1])
    await openViewer()
    await runPlan()
    const alert = await screen.findByRole('group', { name: 'Older version' })
    expect(within(alert).getByRole('alert')).toHaveTextContent('Run again to read it with the latest rules')
    expect(screen.queryByRole('button', { name: /Older version · run again/ })).not.toBeInTheDocument()

    await userEvent.click(within(alert).getByRole('button', { name: 'Run again' }))
    const confirm = await screen.findByRole('dialog', { name: 'Run page 1 again?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }))

    await userEvent.click(within(alert).getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('group', { name: 'Older version' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Run extraction again' })).toHaveAccessibleDescription(/older version/i)
  })

  it('offers Fit plan under the drawing, and Fit drawing only as the F key', async () => {
    await openViewer()
    await runPlan()
    expect(await screen.findByRole('button', { name: 'Fit plan' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Fit drawing/ })).not.toBeInTheDocument()
  })

  it('offers no run from the drawing to viewers', async () => {
    await openViewer(1, 'viewer')
    expect(screen.queryByRole('button', { name: /Run extraction/ })).not.toBeInTheDocument()
  })
})
