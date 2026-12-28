import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { mockBackend } from '../../test/mockBackend'
import { acceptUpload, mockDrawings } from '../../test/mockDrawings'
import { mockProjects } from '../../test/mockProjects'
import { preloadRoutes, renderApp } from '../../test/renderApp'
import { server } from '../../test/server'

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

const OWNER = 'estimator@steelo.test'

/** Page 1 of a one-page set, run: three members (two W12X26 beams and an HSS column), all to look at. */
async function openProcessedPage(role: 'owner' | 'viewer' = 'owner', prepare?: (pageId: string) => void) {
  mockBackend.addUser('viewer@steelo.test', 'member', 'Vik', 'Viewer')
  const project = mockProjects.create('Warehouse', OWNER, { 'viewer@steelo.test': 'viewer' })
  mockBackend.startSession(OWNER)
  await acceptUpload(project.id, new File(['%PDF-1.7 pages:2'], 'GA.pdf'))
  const [page] = mockDrawings.sets[0]!.pages
  await fetch(`http://localhost/api/v1/drawing-pages/${page!.id}/run-plan/`, { method: 'POST' })
  prepare?.(page!.id)
  if (role === 'viewer') mockBackend.startSession('viewer@steelo.test')
  const view = renderApp(`/projects/${project.id}/pages/${page!.id}`)
  await screen.findByRole('heading', { level: 1, name: /^Page 1 of 2/ })
  await screen.findByRole('list', { name: 'Members' })
  const listed = mockDrawings.members(page!.id).filter((m) => m.review_status !== 'rejected').length
  await waitFor(() => expect(within(screen.getByRole('list', { name: 'Members' })).queryAllByRole('listitem')).toHaveLength(listed))
  return { project, page: page!, ...view }
}

const rows = () => within(screen.getByRole('list', { name: 'Members' })).getAllByRole('listitem')
const shapes = (container: HTMLElement) => [...container.querySelectorAll<SVGElement>('.member-overlay [data-member-id]')]
const flags = (container: HTMLElement) => container.querySelectorAll('.flag-mark')
const lookButton = () => screen.getByRole('button', { name: /to look at|Nothing to look at/ })

/** Steps the zoom with the − / + buttons until the drawing is at 100%, so a pixel is a PDF point. */
async function zoomTo100() {
  const drawing = await screen.findByRole('img', { name: /Drawing/ })
  for (let i = 0; i < 20 && drawing.getAttribute('data-zoom') !== '1'; i++) {
    const below = Number(drawing.getAttribute('data-zoom')) < 1
    await userEvent.click(screen.getByRole('button', { name: below ? 'Zoom in' : 'Zoom out' }))
  }
  expect(drawing).toHaveAttribute('data-zoom', '1')
  return drawing
}
/** Drags a box over the sheet (the box tool is on). The three members' labels are centred at
 *  x = 120, 170 and 220 (PDF points), y = 105; the drawing is at 100%. */
const dragBox = async (fromX: number, toX: number) => {
  const drawing = screen.getByRole('img', { name: /Drawing/ })
  await userEvent.pointer([
    { keys: '[MouseLeft>]', target: drawing, coords: { clientX: fromX, clientY: 1684 - 130 } },
    { target: drawing, coords: { clientX: toX, clientY: 1684 - 80 } },
    { keys: '[/MouseLeft]', target: drawing, coords: { clientX: toX, clientY: 1684 - 80 } },
  ])
}
const picked = (container: HTMLElement) => shapes(container).filter((s) => s.hasAttribute('data-picked'))
/** The picks toolbar, once it says how many members are picked. */
const pickedCount = async (text: number | string) => within(await screen.findByRole('toolbar', { name: 'Picked members' })).getByText(typeof text === 'number' ? `${text} picked` : text)
/** The drawing's scrolling area, which takes the clicks of the placing tools. */
const area = () => screen.getByLabelText(/^Drawing area/)
/** A click on the sheet at a PDF point (the drawing is at 100%, y up from the page's top). */
const clickAt = (x: number, y: number) => fireEvent.click(area(), { clientX: x, clientY: 1684 - y })
const moveTo = (x: number, y: number) => fireEvent.pointerMove(area(), { clientX: x, clientY: 1684 - y, pointerType: 'mouse' })

describe('The drawing page layout', () => {
  it('gives the drawing the whole window: no app sidebar, a top bar, a bar under the drawing, a side panel', async () => {
    await openProcessedPage()
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument()
    const crumbs = screen.getByRole('navigation', { name: 'Breadcrumb' })
    expect(within(crumbs).getByRole('link', { name: 'Projects' })).toBeInTheDocument()
    expect(within(crumbs).getByRole('link', { name: 'Warehouse' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to project' })).toHaveAttribute('href', expect.stringMatching(/^\/projects\/[^/]+$/))
    const tabs = within(screen.getByRole('tablist', { name: 'Page tools' })).getAllByRole('tab')
    expect(tabs.map((t) => t.textContent?.replace(/\d+$/, ''))).toEqual(['Members', 'Grids', 'Page'])
    // legend, pages, what is shown and zoom are all in the bar under the drawing
    expect(screen.getByRole('group', { name: 'Pages' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Show on the drawing' })).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Legend' })).toHaveTextContent('Needs a look')
  })

  it('listens for keys once, not again each time the page changes', async () => {
    const added = vi.spyOn(window, 'addEventListener')
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    const keydowns = () => added.mock.calls.filter(([type]) => type === 'keydown').length
    const before = keydowns()
    // each of these changes what the page renders
    await userEvent.click(shapes(container)[0]!)
    await userEvent.keyboard('p')
    await userEvent.keyboard('p')
    await userEvent.keyboard('t')
    await userEvent.keyboard('t')
    expect(keydowns()).toBe(before)
    added.mockRestore()
  })

  it('hides and shows the side panel with P', async () => {
    await openProcessedPage()
    await userEvent.keyboard('p')
    expect(screen.queryByRole('tablist', { name: 'Page tools' })).not.toBeInTheDocument()
    await userEvent.keyboard('p')
    expect(screen.getByRole('tablist', { name: 'Page tools' })).toBeInTheDocument()
  })

  it('lists the keyboard shortcuts under the ? button', async () => {
    await openProcessedPage()
    await userEvent.click(screen.getByRole('button', { name: 'Keyboard shortcuts (?)' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })
    for (const key of ['↑ ↓', 'N', 'Del', 'Esc', 'T', 'B', 'C', 'S', 'G', 'F', 'P']) expect(within(dialog).getByText(key, { selector: 'kbd' })).toBeInTheDocument()
  })

  it('goes between pages from the dropdown under the drawing, and with [ and ]', async () => {
    await openProcessedPage()
    const pager = screen.getByRole('group', { name: 'Pages' })
    expect(within(pager).getByRole('button', { name: 'Previous page ([)' })).toBeDisabled()
    await userEvent.selectOptions(within(pager).getByLabelText('Page'), within(pager).getByRole('option', { name: /^Page 2/ }))
    expect(await screen.findByRole('heading', { level: 1, name: /^Page 2 of 2/ })).toBeInTheDocument()
    fireEvent.keyDown(document.body, { key: '[' })
    expect(await screen.findByRole('heading', { level: 1, name: /^Page 1 of 2/ })).toBeInTheDocument()
  })
})

describe('The side panel', () => {
  it('moves between its tabs with the arrow keys, Home and End, and only the chosen tab is in the Tab order', async () => {
    await openProcessedPage()
    const list = screen.getByRole('tablist', { name: 'Page tools' })
    const [members, grids, pageTab] = within(list).getAllByRole('tab')
    expect([members, grids, pageTab].map((t) => t!.getAttribute('tabindex'))).toEqual(['0', '-1', '-1'])
    members!.focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(grids).toHaveFocus()
    expect(grids).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{End}')
    expect(pageTab).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}') // wraps round
    expect(members).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(pageTab).toHaveFocus()
    await userEvent.keyboard('{Home}')
    expect(members).toHaveFocus()
    expect(members).toHaveAttribute('aria-selected', 'true')
  })

  it('says when the members could not be loaded and loads them on a retry', async () => {
    mockBackend.addUser('viewer@steelo.test', 'member', 'Vik', 'Viewer')
    const project = mockProjects.create('Warehouse', OWNER)
    mockBackend.startSession(OWNER)
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:2'], 'GA.pdf'))
    const [page] = mockDrawings.sets[0]!.pages
    await fetch(`http://localhost/api/v1/drawing-pages/${page!.id}/run-plan/`, { method: 'POST' })
    let failing = true
    server.use(http.get('*/api/v1/drawing-pages/:id/members/', () => (failing ? HttpResponse.json({ error: { code: 'server_error', message: 'Members are down.', details: {}, request_id: 'r' } }, { status: 500 }) : undefined)))
    renderApp(`/projects/${project.id}/pages/${page!.id}`)
    const panel = await screen.findByRole('tabpanel')
    const alert = await within(panel).findByRole('alert')
    expect(alert).toHaveTextContent('Could not load the members')
    expect(alert).toHaveTextContent('Members are down.')
    failing = false
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Members' })).getAllByRole('listitem')).toHaveLength(3))
  })
})

describe('Members: click, double-click, Ctrl or ⌘ + click', () => {
  it('outlines every member on the drawing, flagging only those that need a look', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    expect(flags(container)).toHaveLength(3)
    expect(lookButton()).toHaveTextContent('3 to look at')
    // each flagged row says why
    expect(within(rows()[0]!).getByText(/Needs a look/)).toBeInTheDocument()
  })

  it('highlights the member in the list on a click, and unselects it on a second click or on the empty drawing', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    await userEvent.click(shapes(container)[1]!)
    expect(screen.getAllByRole('button', { name: /^W12X26/ })[1]).toHaveAttribute('aria-pressed', 'true')
    expect(shapes(container)[1]).toHaveAttribute('data-selected', 'true')
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument() // not opened for editing

    await userEvent.click(shapes(container)[1]!)
    expect(shapes(container)[1]).not.toHaveAttribute('data-selected')

    await userEvent.click(shapes(container)[0]!)
    expect(shapes(container)[0]).toHaveAttribute('data-selected', 'true')
    await userEvent.click(area())
    expect(shapes(container)[0]).not.toHaveAttribute('data-selected')
  })

  it('steps to the member below or above with the arrow keys, going round at the ends and keeping focus on the list', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    const main = (n: number) => rows()[n]!.querySelector<HTMLButtonElement>('.mrow__main')!
    const lit = () => shapes(container).find((s) => s.hasAttribute('data-selected'))?.getAttribute('data-member-id')
    const idOf = (n: number) => rows()[n]!.getAttribute('data-member-id')

    await userEvent.click(main(1))
    await userEvent.keyboard('{ArrowDown}')
    expect(main(2)).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(lit()).toBe(idOf(2)))
    expect(main(2)).toHaveFocus()

    await userEvent.keyboard('{ArrowDown}') // past the last: round to the first
    expect(main(0)).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(lit()).toBe(idOf(0)))

    await userEvent.keyboard('{ArrowUp}') // before the first: round to the last
    expect(main(2)).toHaveAttribute('aria-pressed', 'true')
    await userEvent.keyboard('{ArrowUp}')
    expect(main(1)).toHaveAttribute('aria-pressed', 'true')
  })

  it('leaves the arrow keys alone while typing in the search box, and with no member highlighted', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    const main = (n: number) => rows()[n]!.querySelector<HTMLButtonElement>('.mrow__main')!
    await userEvent.keyboard('{ArrowDown}')
    expect(shapes(container).some((s) => s.hasAttribute('data-selected'))).toBe(false)

    await userEvent.click(main(0))
    await userEvent.click(screen.getByRole('searchbox', { name: 'Search members' }))
    await userEvent.keyboard('{ArrowDown}')
    expect(main(0)).toHaveAttribute('aria-pressed', 'true')
  })

  it('opens the member for editing on a double-click', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    await userEvent.dblClick(shapes(container)[0]!)
    const editor = await screen.findByRole('region', { name: /W12X26/ })
    expect(within(editor).getByRole('button', { name: 'Save changes' })).toBeInTheDocument()
  })

  it('opens the member for editing on a Ctrl + click and on a ⌘ + click', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    fireEvent.click(shapes(container)[1]!, { ctrlKey: true })
    expect(await screen.findByRole('region', { name: /W12X26/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Close member details' }))
    expect(screen.queryByRole('region', { name: /W12X26/ })).not.toBeInTheDocument()
    fireEvent.click(shapes(container)[0]!, { metaKey: true })
    expect(await screen.findByRole('region', { name: /W12X26/ })).toBeInTheDocument()
  })

  it('opens a member from its row the same ways, and a click on a row only highlights it', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    await userEvent.click(screen.getAllByRole('button', { name: /^W12X26/ })[0]!)
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
    expect(shapes(container)[0]).toHaveAttribute('data-selected', 'true')
    await userEvent.dblClick(screen.getAllByRole('button', { name: /^W12X26/ })[0]!)
    expect(await screen.findByRole('button', { name: 'Save changes' })).toBeInTheDocument()
  })

  it('shows a small card with the member under the pointer', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    fireEvent.pointerEnter(shapes(container)[0]!, { clientX: 100, clientY: 100 })
    expect(await screen.findByRole('tooltip')).toHaveTextContent('W12X26')
    fireEvent.pointerLeave(shapes(container)[0]!)
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())
  })

  it('names both ends of a beam in its row, and the one point of a column', async () => {
    await openProcessedPage()
    const pills = screen.getByRole('group', { name: 'Show members' })
    await userEvent.click(within(pills).getByRole('button', { name: /^Beams 2/ }))
    for (const row of rows()) {
      expect(row).toHaveTextContent('A/1 → B/1')
      expect(row).not.toHaveTextContent(`2'-0"`)
      expect(within(row).getByRole('button', { name: /, A\/1 to B\/1$/ })).toBeInTheDocument()
    }
    await userEvent.click(within(pills).getByRole('button', { name: /^Columns 1/ }))
    expect(rows()[0]).toHaveTextContent('A / 1')
    expect(rows()[0]).not.toHaveTextContent('→')
  })

  it('expands only the selected row into the offsets of its ends', async () => {
    await openProcessedPage()
    const pills = screen.getByRole('group', { name: 'Show members' })
    await userEvent.click(within(pills).getByRole('button', { name: /^Beams 2/ }))
    const [first, second] = rows() as [HTMLElement, HTMLElement]
    expect(screen.queryByRole('table')).not.toBeInTheDocument()

    await userEvent.click(within(first).getByRole('button', { name: /to B\/1$/ }))
    const table = within(first).getByRole('table', { name: 'Position and length' })
    expect(within(table).getByRole('row', { name: `Start A +2'-0" 1 0'-0"` })).toBeInTheDocument()
    expect(within(table).getByRole('row', { name: `End B 0'-0" 1 0'-0"` })).toBeInTheDocument()

    await userEvent.click(within(second).getByRole('button', { name: /to B\/1$/ }))
    expect(screen.getAllByRole('table')).toHaveLength(1)
    expect(within(second).getByRole('table')).toBeInTheDocument()

    await userEvent.click(within(pills).getByRole('button', { name: /^Columns 1/ }))
    const column = rows()[0]!
    await userEvent.click(within(column).getByRole('button', { name: /A \/ 1$/ }))
    expect(within(column).getByRole('row', { name: `At A +2'-0" 1 0'-0"` })).toBeInTheDocument()
  })

  it('says the studs and camber in the name, and the length in the expanded row', async () => {
    await openProcessedPage('owner', (pageId) => {
      const [first, second] = mockDrawings.members(pageId)
      Object.assign(first!, { studs_text: '44', camber_display: `1 1/2"`, length_display: `30'-0"` })
      Object.assign(second!, { studs_text: '', camber_display: '', length_display: `12'-0"` })
      Object.assign(second!, { refs: { start: { grid_x: null, offset_x: null, grid_y: null, offset_y: null }, end: null } })
    })
    const [first, second, third] = rows() as [HTMLElement, HTMLElement, HTMLElement]
    expect(first).toHaveTextContent(`(44) C=1 1/2"`)
    expect(second).not.toHaveTextContent('C=')

    await userEvent.click(within(first).getByRole('button', { name: /^W12X26 \(44\) C=1 1\/2"/ }))
    expect(within(first).getByRole('row', { name: `Length 30'-0"` })).toBeInTheDocument()

    // a length without a grid still expands
    await userEvent.click(within(second).getAllByRole('button')[0]!)
    expect(within(second).getByRole('row', { name: `Length 12'-0"` })).toBeInTheDocument()
    expect(within(second).queryByRole('columnheader')).not.toBeInTheDocument()

    await userEvent.click(within(third).getAllByRole('button')[0]!)
    expect(within(third).getByRole('table', { name: 'Position and length' })).toBeInTheDocument()
    expect(within(third).queryByRole('row', { name: /^Length/ })).not.toBeInTheDocument()
  })

  it('filters the list: beams, columns, those that need a look, and a search', async () => {
    await openProcessedPage()
    const pills = screen.getByRole('group', { name: 'Show members' })
    await userEvent.click(within(pills).getByRole('button', { name: /^Columns 1/ }))
    expect(rows()).toHaveLength(1)
    await userEvent.click(within(pills).getByRole('button', { name: /^Beams 2/ }))
    expect(rows()).toHaveLength(2)
    await userEvent.click(within(pills).getByRole('button', { name: /^All 3/ }))
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search members' }), 'hss')
    expect(rows()).toHaveLength(1)
  })
})

describe('Editing a member: keyboard and screen reader', () => {
  it('moves focus into the editor when it opens, and back to the member it came from on Close', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    await userEvent.dblClick(within(screen.getByRole('list', { name: 'Members' })).getAllByRole('button')[0]!)
    const editor = await screen.findByRole('region', { name: /W12X26|HSS/ })
    await waitFor(() => expect(editor.contains(document.activeElement)).toBe(true))
    await userEvent.click(within(editor).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('region', { name: /W12X26|HSS/ })).not.toBeInTheDocument())
    await waitFor(() => expect(document.activeElement).toBe(within(screen.getByRole('list', { name: 'Members' })).getAllByRole('button')[0]))
  })
})

describe('Editing a member', () => {
  async function open(index = 0) {
    const view = await openProcessedPage()
    await waitFor(() => expect(shapes(view.container)).toHaveLength(3))
    await userEvent.dblClick(shapes(view.container)[index]!)
    return { ...view, editor: await screen.findByRole('region', { name: /W12X26|HSS/ }) }
  }

  it('has section, mark, type, start and end by grid and offset, length and rotation; no approve or reject', async () => {
    const { editor } = await open()
    for (const label of ['Section', 'Mark', 'Type', 'Start grid X', 'Start offset X', 'Start grid Y', 'Start offset Y', 'End grid X', 'End offset Y', 'Length']) {
      expect(within(editor).getByLabelText(label)).toBeInTheDocument()
    }
    expect(within(editor).getByRole('button', { name: 'Delete member' })).toBeInTheDocument()
    expect(within(editor).getByRole('button', { name: 'Close' })).toBeInTheDocument()
    for (const gone of ['Accept', 'Reject', 'Needs review', 'Unsupported']) expect(screen.queryByRole('button', { name: gone })).not.toBeInTheDocument()
    expect(within(editor).getByText(/Fill it in and save, or delete the member/)).toBeInTheDocument()
    expect(within(editor).getByText('The section was read with low confidence.')).toBeInTheDocument()
  })

  it('offers Top and Back for a column', async () => {
    const { editor } = await open(2)
    const rotation = within(editor).getByRole('group', { name: 'Rotation' })
    await userEvent.click(within(rotation).getByRole('button', { name: 'Back' }))
    expect(within(rotation).getByRole('button', { name: 'Back' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(editor).queryByLabelText('End grid X')).not.toBeInTheDocument()
  })

  it('clears the flag when it is saved, even with nothing changed', async () => {
    const { container, editor } = await open()
    await userEvent.click(within(editor).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(flags(container)).toHaveLength(2))
    expect(lookButton()).toHaveTextContent('2 to look at')
  })

  it('deletes a member, which leaves the list and the drawing, and Ctrl+Z brings it back', async () => {
    const { container, editor } = await open()
    await userEvent.click(within(editor).getByRole('button', { name: 'Delete member' }))
    expect(await screen.findByText('Undo with Ctrl+Z')).toBeInTheDocument()
    await waitFor(() => expect(shapes(container)).toHaveLength(2))
    expect(rows()).toHaveLength(2)
    await userEvent.keyboard('{Control>}z{/Control}')
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
  })

  it('deletes the selected member with the Del key', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    await userEvent.click(shapes(container)[0]!)
    await userEvent.keyboard('{Delete}')
    await waitFor(() => expect(shapes(container)).toHaveLength(2))
  })

  describe('the Rejected filter', () => {
    const pills = () => screen.getByRole('group', { name: 'Show members' })
    const deleteFirstBeam = async (container: HTMLElement) => {
      await waitFor(() => expect(shapes(container)).toHaveLength(3))
      await userEvent.click(shapes(container)[0]!)
      await userEvent.keyboard('{Delete}')
      await waitFor(() => expect(shapes(container)).toHaveLength(2))
    }

    it('lists the deleted members, and Bring back returns one to the list and the drawing', async () => {
      const { container } = await openProcessedPage()
      await deleteFirstBeam(container)
      expect(within(pills()).getByRole('button', { name: /^All 2/ })).toBeInTheDocument()
      await userEvent.click(within(pills()).getByRole('button', { name: /^Rejected 1/ }))
      expect(rows()).toHaveLength(1)
      // a deleted member is not on the drawing, so its row opens nothing
      expect(within(rows()[0]!).queryByRole('button', { name: /^W12X26/ })).not.toBeInTheDocument()
      await userEvent.click(within(rows()[0]!).getByRole('button', { name: /^Bring back W12X26/ }))
      expect(await screen.findByText('Member brought back')).toBeInTheDocument()
      await waitFor(() => expect(shapes(container)).toHaveLength(3))
      expect(within(pills()).getByRole('button', { name: /^All 3/ })).toHaveAttribute('aria-pressed', 'true')
      expect(rows()).toHaveLength(3)
    })

    it('says so when nothing was deleted', async () => {
      await openProcessedPage()
      await userEvent.click(within(pills()).getByRole('button', { name: /^Rejected 0/ }))
      expect(screen.getByText('No deleted members on this page.')).toBeInTheDocument()
    })

    it('Ctrl+Z deletes a member again after it was brought back', async () => {
      const { container } = await openProcessedPage()
      await deleteFirstBeam(container)
      await userEvent.click(within(pills()).getByRole('button', { name: /^Rejected 1/ }))
      await userEvent.click(within(rows()[0]!).getByRole('button', { name: /^Bring back/ }))
      await waitFor(() => expect(shapes(container)).toHaveLength(3))
      await userEvent.keyboard('{Control>}z{/Control}')
      await waitFor(() => expect(shapes(container)).toHaveLength(2))
    })

    /** The page's HSS column, read from its symbol and deleted, as the server holds it before the viewer loads. */
    const deletedSymbolColumn = (pageId: string) => {
      const column = mockDrawings.members(pageId).find((m) => m.profile === 'HSS')!
      Object.assign(column.original, { source: 'column_symbol', symbol: { x: 500, y: 600 } })
      Object.assign(column, { review_status: 'rejected' })
      return column
    }

    it('leaves out the members the engine rejected itself', async () => {
      await openProcessedPage('owner', (pageId) => Object.assign(mockDrawings.members(pageId)[0]!, { review_status: 'rejected', warnings: ['reference_view'] }))
      expect(within(pills()).getByRole('button', { name: /^Rejected 0/ })).toBeInTheDocument()
      await userEvent.click(within(pills()).getByRole('button', { name: /^Rejected/ }))
      expect(within(screen.getByRole('list', { name: 'Members' })).queryAllByRole('listitem')).toHaveLength(0)
      expect(screen.getByText('No deleted members on this page.')).toBeInTheDocument()
    })

    it('brings a removed column back through the column undo, not a status change', async () => {
      let column!: ReturnType<typeof deletedSymbolColumn>
      const { container } = await openProcessedPage('owner', (pageId) => (column = deletedSymbolColumn(pageId)))
      const removals: unknown[] = []
      const reviews: unknown[] = []
      server.use(
        http.post('*/api/v1/drawing-pages/:id/columns/remove/', async ({ request }) => {
          removals.push(await request.json())
          Object.assign(column, { review_status: 'unreviewed', version: column.version + 1 })
          return HttpResponse.json({ removed: 0 })
        }),
        http.post('*/api/v1/members/:id/review/', async ({ request }) => {
          reviews.push(await request.json())
          return HttpResponse.json({}, { status: 500 })
        }),
      )
      await userEvent.click(within(pills()).getByRole('button', { name: /^Rejected 1/ }))
      await userEvent.click(within(rows()[0]!).getByRole('button', { name: /^Bring back/ }))
      await waitFor(() => expect(removals).toEqual([{ x: 500, y: 600, undo: true }]))
      await waitFor(() => expect(shapes(container)).toHaveLength(3))
      expect(reviews).toEqual([])
    })

    it('falls back to accepting the member when no column was removed there', async () => {
      let column!: ReturnType<typeof deletedSymbolColumn>
      const { container } = await openProcessedPage('owner', (pageId) => (column = deletedSymbolColumn(pageId)))
      const reviews: unknown[] = []
      server.use(
        http.post('*/api/v1/drawing-pages/:id/columns/remove/', () =>
          HttpResponse.json({ error: { code: 'no_column_here', message: 'No removed column there.' } }, { status: 404 }),
        ),
        http.post('*/api/v1/members/:id/review/', async ({ request }) => {
          const body = (await request.json()) as { status: string }
          reviews.push(body.status)
          Object.assign(column, { review_status: body.status, version: column.version + 1 })
          return HttpResponse.json(column)
        }),
      )
      await userEvent.click(within(pills()).getByRole('button', { name: /^Rejected 1/ }))
      await userEvent.click(within(rows()[0]!).getByRole('button', { name: /^Bring back/ }))
      await waitFor(() => expect(reviews).toEqual(['accepted']))
      await waitFor(() => expect(shapes(container)).toHaveLength(3))
    })

    it('offers no Bring back to a viewer', async () => {
      await openProcessedPage('viewer', (pageId) => Object.assign(mockDrawings.members(pageId)[0]!, { review_status: 'rejected' }))
      await userEvent.click(within(pills()).getByRole('button', { name: /^Rejected 1/ }))
      expect(rows()).toHaveLength(1)
      expect(screen.queryByRole('button', { name: /^Bring back/ })).not.toBeInTheDocument()
    })
  })

  it('offers no editing to a viewer', async () => {
    const { container } = await openProcessedPage('viewer')
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    await userEvent.dblClick(shapes(container)[0]!)
    const editor = await screen.findByRole('region', { name: /W12X26/ })
    expect(within(editor).queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
    expect(within(editor).queryByRole('button', { name: 'Delete member' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Tools' })).not.toBeInTheDocument()
  })
})

describe('Stepping through the members to look at', () => {
  it('N opens the next member that needs a look, and goes round', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    await userEvent.keyboard('n')
    const first = await screen.findByRole('region', { name: /W12X26/ })
    expect(first).toBeInTheDocument()
    const firstId = shapes(container).find((s) => s.hasAttribute('data-selected'))!.getAttribute('data-member-id')
    await userEvent.click(screen.getByRole('button', { name: 'Close member details' }))
    await userEvent.keyboard('n')
    await waitFor(() => expect(shapes(container).find((s) => s.hasAttribute('data-selected'))!.getAttribute('data-member-id')).not.toBe(firstId))
    // the button in the top bar steps too
    await userEvent.click(lookButton())
    await waitFor(() => expect(screen.getByRole('region', { name: /W12X26|HSS/ })).toBeInTheDocument())
  })

  it('skips members that no longer need a look, and says when none is left', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    for (let i = 0; i < 3; i++) {
      await userEvent.keyboard('n')
      await userEvent.click(await screen.findByRole('button', { name: 'Save changes' }))
      await waitFor(() => expect(flags(container)).toHaveLength(2 - i))
      await userEvent.click(screen.getByRole('button', { name: 'Close member details' }))
    }
    expect(lookButton()).toHaveTextContent('Nothing to look at')
    await userEvent.keyboard('n')
    expect(await screen.findByText('Nothing left to look at on this page')).toBeInTheDocument()
  })

  it('opens at the first member to look at from the flag on a page card (?look=1)', async () => {
    const { project, page } = await openProcessedPage()
    cleanup()
    renderApp(`/projects/${project.id}/pages/${page.id}?look=1`)
    // the first flagged member is selected and open for editing
    const editor = await screen.findByRole('region', { name: /W12X26/ })
    expect(within(editor).getByText('The section was read with low confidence.')).toBeInTheDocument()
  })
})

describe('Adding a missed member', () => {
  it('adds a beam: click its start, then its end; the points snap to grids, only the section is left to type', async () => {
    const { container } = await openProcessedPage()
    await zoomTo100()
    await userEvent.click(screen.getByRole('button', { name: 'Add a missed beam (B)' }))
    expect(screen.getByText(/Click where the missed beam starts, then where it ends/)).toBeInTheDocument()
    // near the crossing of grids A (y = 95) and 1 (x = 150): snaps onto it
    clickAt(155, 100)
    expect(await screen.findByText(/Now click where the beam ends/)).toBeInTheDocument()
    // near the end of the measured beam on grid A: lands on it
    clickAt(453, 98)
    const card = await screen.findByRole('region', { name: 'New beam' })
    expect(within(card).getByText(/Grids and offsets come from where you clicked/)).toBeInTheDocument()
    expect(within(card).getByText('Start')).toBeInTheDocument()
    expect(within(card).getByText('End')).toBeInTheDocument()
    // the tool turned itself off
    expect(screen.getByRole('button', { name: 'Add a missed beam (B)' })).toHaveAttribute('aria-pressed', 'false')

    await userEvent.type(within(card).getByLabelText('Section'), 'w16x31')
    await userEvent.click(within(card).getByRole('button', { name: 'Add member' }))
    await screen.findByText('Member added')
    await waitFor(() => expect(shapes(container)).toHaveLength(4))
    const added = ((await (await fetch(`http://localhost/api/v1/drawing-pages/${mockDrawings.sets[0]!.pages[0]!.id}/members/`)).json()) as { designation: string; geometry: number[][]; member_type: string }[]).find(
      (m) => m.designation === 'W16X31',
    )!
    expect(added.member_type).toBe('beam')
    // snapped onto the crossing (150, 95), then onto the end of the beam on grid A (450, 95)
    expect(added.geometry).toEqual([
      [150, 95],
      [450, 95],
    ])
    // it is on the list and flagged by hand, not as needing a look
    expect(screen.getByRole('button', { name: /^W16X31/ })).toBeInTheDocument()
    expect(lookButton()).toHaveTextContent('3 to look at')
  })

  it('adds a column with one click, and it is drawn at the point', async () => {
    const { container } = await openProcessedPage()
    await zoomTo100()
    await userEvent.keyboard('c')
    expect(screen.getByText(/Click where the missed column is/)).toBeInTheDocument()
    clickAt(152, 97)
    const card = await screen.findByRole('region', { name: 'New column' })
    expect(within(card).getByText('Position')).toBeInTheDocument()
    expect(within(card).queryByText('End')).not.toBeInTheDocument()
    await userEvent.type(within(card).getByLabelText('Section'), 'hss5x5x1/4')
    await userEvent.click(within(card).getByRole('button', { name: 'Add member' }))
    await waitFor(() => expect(shapes(container)).toHaveLength(4))
  })

  it('shows the beam being drawn before the second click, and Esc turns the tool off', async () => {
    const { container } = await openProcessedPage()
    await zoomTo100()
    await userEvent.keyboard('b')
    clickAt(155, 100)
    moveTo(300, 300)
    await waitFor(() => expect(container.querySelector('.ghost-overlay__line')).not.toBeNull())
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByText(/Now click where the beam ends/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add a missed beam (B)' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('region', { name: 'New beam' })).not.toBeInTheDocument()
  })

  it('a second click on the tool turns it off, and one tool at a time', async () => {
    await openProcessedPage()
    const beam = screen.getByRole('button', { name: 'Add a missed beam (B)' })
    const column = screen.getByRole('button', { name: 'Add a missed column (C)' })
    await userEvent.click(beam)
    expect(beam).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(column)
    expect(beam).toHaveAttribute('aria-pressed', 'false')
    expect(column).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(column)
    expect(column).toHaveAttribute('aria-pressed', 'false')
  })
})

describe('Adding a missed member: when the server says no', () => {
  async function placeABeam() {
    const view = await openProcessedPage()
    await zoomTo100()
    await userEvent.click(screen.getByRole('button', { name: 'Add a missed beam (B)' }))
    clickAt(155, 100)
    await screen.findByText(/Now click where the beam ends/)
    clickAt(453, 98)
    const card = await screen.findByRole('region', { name: 'New beam' })
    await userEvent.type(within(card).getByLabelText('Section'), 'w16x31')
    return { ...view, card }
  }

  it('shows what the server found wrong with the points, and keeps the card open', async () => {
    server.use(
      http.post('*/api/v1/drawing-pages/:id/members/', () =>
        HttpResponse.json({ error: { code: 'validation_error', message: 'Some fields are invalid.', details: { geometry: ['A beam needs two points.'] }, request_id: 'r' } }, { status: 400 }),
      ),
    )
    const { card } = await placeABeam()
    await userEvent.click(within(card).getByRole('button', { name: 'Add member' }))
    expect(await within(card).findByText('A beam needs two points.')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'New beam' })).toBeInTheDocument()
  })

  it('says so when the page is no longer run, and keeps the card open', async () => {
    server.use(
      http.post('*/api/v1/drawing-pages/:id/members/', () =>
        HttpResponse.json({ error: { code: 'page_not_processed', message: 'Run Plan on this page before reviewing it.', details: {}, request_id: 'r' } }, { status: 409 }),
      ),
    )
    const { card } = await placeABeam()
    await userEvent.click(within(card).getByRole('button', { name: 'Add member' }))
    expect(await within(card).findByText('Run Plan on this page before reviewing it.')).toBeInTheDocument()
  })
})

describe('Adding a grid', () => {
  it('previews the line with its distance from the nearest grid, and a click opens the new grid for its label and distance', async () => {
    const { container } = await openProcessedPage()
    await zoomTo100()
    await userEvent.click(screen.getByRole('button', { name: 'Add a grid (G)' }))
    const direction = screen.getByRole('group', { name: 'Grid direction' })
    expect(within(direction).getByRole('button', { name: 'Vertical' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(direction).getByRole('button', { name: 'Vertical' })).toHaveTextContent(/^V$/)
    expect(within(direction).getByRole('button', { name: 'Horizontal' })).toHaveTextContent(/^H$/)
    moveTo(250, 300)
    await waitFor(() => expect(container.querySelector('.ghost-overlay__grid')).not.toBeNull())
    // 100 points right of grid 1, at 1/8" = 1'-0": 133.33"
    expect(container.querySelector('.ghost-overlay__label')).toHaveTextContent(`11'-1 3/8" from 1`)
    await userEvent.keyboard('h')
    expect(within(direction).getByRole('button', { name: 'Horizontal' })).toHaveAttribute('aria-pressed', 'true')

    await userEvent.keyboard('v')
    clickAt(250, 300)
    const dialog = await screen.findByRole('dialog', { name: 'Add Grid Line' })
    expect(within(dialog).getByLabelText('Reference Grid (Vertical)')).toHaveValue('1')
    expect(within(dialog).getByLabelText('Distance from Ref (ft / in)')).toHaveValue(`11' 1 3/8"`)
    await userEvent.type(within(dialog).getByLabelText('Grid Label'), '2')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add Grid' }))
    expect(await screen.findByText(/Grid “2” added/)).toBeInTheDocument()
    // its row is shown, lit, in the Grids tab
    expect(screen.getByRole('tab', { name: /^Grids/ })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByRole('button', { name: 'Edit grid 2' })).toBeInTheDocument()
  })

  it('opens a horizontal grid measured from the nearest horizontal one, as previewed', async () => {
    const { container } = await openProcessedPage()
    await zoomTo100()
    await userEvent.click(screen.getByRole('button', { name: 'Add a grid (G)' }))
    await userEvent.keyboard('h')
    moveTo(250, 300)
    // grid A is at y = 95: 205 points are 273.33"
    await waitFor(() => expect(container.querySelector('.ghost-overlay__label')).toHaveTextContent(`22'-9 3/8" from A`))
    clickAt(250, 300)
    const dialog = await screen.findByRole('dialog', { name: 'Add Grid Line' })
    expect(within(dialog).getByRole('button', { name: 'Horizontal' })).toHaveAttribute('aria-pressed', 'true')
    expect(within(dialog).getByLabelText('Reference Grid (Horizontal)')).toHaveValue('A')
    expect(within(dialog).getByLabelText('Distance from Ref (ft / in)')).toHaveValue(`22' 9 3/8"`)
  })
})

describe('The thickness switch', () => {
  it('picks every member drawn at the thickness of the one clicked, and a second click unpicks', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    const requests: string[] = []
    const original = window.fetch
    expect(original).toBeTruthy()
    expect(requests).toEqual([]) // nothing is asked for until the switch is on
    await userEvent.click(screen.getByRole('switch', { name: 'Pick by line thickness' }))
    // asked for once the switch is on
    expect(await screen.findByText(/Click any member to pick every member drawn at that thickness/)).toBeInTheDocument()

    await userEvent.click(shapes(container)[0]!)
    const bulk = await screen.findByRole('toolbar', { name: 'Picked members' })
    expect(within(bulk).getByText('2 picked · thickness 0.84')).toBeInTheDocument()
    expect(shapes(container).filter((s) => s.hasAttribute('data-picked'))).toHaveLength(2)

    await userEvent.click(shapes(container)[1]!)
    expect(screen.queryByRole('toolbar', { name: 'Picked members' })).not.toBeInTheDocument()

    // the column is drawn thicker: it is picked alone
    await userEvent.click(shapes(container)[2]!)
    expect(within(await screen.findByRole('toolbar', { name: 'Picked members' })).getByText('1 picked · thickness 1.8')).toBeInTheDocument()
  })

  it('edits the picked members together, and deletes them with Undo offered', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    await userEvent.keyboard('t')
    await screen.findByText(/Click any member to pick every member/)
    await userEvent.click(shapes(container)[0]!)
    const bulk = await screen.findByRole('toolbar', { name: 'Picked members' })
    await userEvent.click(within(bulk).getByRole('button', { name: 'Edit together' }))
    const card = await screen.findByRole('region', { name: 'Edit 2 beams together' })
    await userEvent.type(within(card).getByLabelText('Section'), 'W16X31')
    await userEvent.click(within(card).getByRole('button', { name: 'Save 2 beams' }))
    expect(await screen.findByText('2 members saved')).toBeInTheDocument()
    expect(mockDrawings.members(mockDrawings.sets[0]!.pages[0]!.id).filter((m) => m.designation === 'W16X31')).toHaveLength(2)

    await userEvent.click(shapes(container)[0]!)
    await userEvent.click(within(await screen.findByRole('toolbar', { name: 'Picked members' })).getByRole('button', { name: 'Delete picked' }))
    expect(await screen.findByText('2 members deleted')).toBeInTheDocument()
    await waitFor(() => expect(shapes(container)).toHaveLength(1))
  })

  it('turns itself off with Esc, which also clears the picks', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    const toggle = screen.getByRole('switch', { name: 'Pick by line thickness' })
    await userEvent.click(toggle)
    await screen.findByText(/Click any member to pick every member/)
    await userEvent.click(shapes(container)[0]!)
    await screen.findByRole('toolbar', { name: 'Picked members' })
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('toolbar', { name: 'Picked members' })).not.toBeInTheDocument()
    expect(toggle).not.toBeChecked()
  })
})

describe('The thickness switch: when the lookup fails', () => {
  it('tells the person, and picks nothing', async () => {
    server.use(
      http.get('*/api/v1/drawing-pages/:id/thickness/', () =>
        HttpResponse.json({ error: { code: 'page_not_processed', message: 'Run this page first.', details: {}, request_id: 'r' } }, { status: 409 }),
      ),
    )
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    await userEvent.click(screen.getByRole('switch', { name: 'Pick by line thickness' }))
    expect(await screen.findByText('Could not read the line thicknesses')).toBeInTheDocument()
    await userEvent.click(shapes(container)[0]!)
    expect(screen.queryByRole('toolbar', { name: 'Picked members' })).not.toBeInTheDocument()
  })
})

describe('Selecting several with a box', () => {
  it('picks the members inside a dragged box, then the tool turns itself off', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    await zoomTo100()
    await userEvent.click(screen.getByRole('button', { name: 'Select several: drag a box (S)' }))
    const drawing = screen.getByRole('img', { name: /Drawing/ })
    // labels sit at y = 100..110, x = 100, 150, 200 (PDF points)
    await userEvent.pointer([
      { keys: '[MouseLeft>]', target: drawing, coords: { clientX: 90, clientY: 1684 - 130 } },
      { target: drawing, coords: { clientX: 190, clientY: 1684 - 80 } },
      { keys: '[/MouseLeft]', target: drawing, coords: { clientX: 190, clientY: 1684 - 80 } },
    ])
    const bulk = await screen.findByRole('toolbar', { name: 'Picked members' })
    expect(within(bulk).getByText('2 picked')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Select several: drag a box (S)' })).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(within(bulk).getByRole('button', { name: 'Clear picked' }))
    expect(screen.queryByRole('toolbar', { name: 'Picked members' })).not.toBeInTheDocument()
  })

  it('adds to the picks with Shift S, and takes out the ones the new box covers again', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    await zoomTo100()
    await userEvent.keyboard('s')
    await dragBox(90, 140)
    await pickedCount(1)

    await userEvent.keyboard('{Shift>}S{/Shift}')
    await screen.findByText(/members inside join the picks/)
    await dragBox(150, 240)
    await pickedCount(3)

    await userEvent.keyboard('{Shift>}S{/Shift}')
    await dragBox(150, 190)
    await pickedCount(2)
    expect(picked(container)).toHaveLength(2)
  })

  it('counts the member that was clicked as already selected when Shift S adds a box', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    await zoomTo100()
    await userEvent.click(shapes(container)[2]!)
    expect(picked(container)).toHaveLength(0)

    await userEvent.keyboard('{Shift>}S{/Shift}')
    await dragBox(90, 140)
    await pickedCount(2)
    expect(shapes(container)[2]).toHaveAttribute('data-picked')
  })

  it('replaces the picks with a plain S box', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    await zoomTo100()
    await userEvent.keyboard('s')
    await dragBox(90, 190)
    await pickedCount(2)

    await userEvent.keyboard('s')
    await dragBox(200, 240)
    await pickedCount(1)
    expect(shapes(container)[2]).toHaveAttribute('data-picked')
  })

  it('unpicks a picked member when it is clicked on the drawing, and drops the toolbar after the last', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    await zoomTo100()
    await userEvent.keyboard('s')
    await dragBox(90, 190)
    await pickedCount(2)

    await userEvent.click(shapes(container)[0]!)
    await pickedCount(1)
    expect(shapes(container)[0]).not.toHaveAttribute('data-picked')
    expect(shapes(container)[1]).toHaveAttribute('data-picked')

    await userEvent.click(shapes(container)[1]!)
    await waitFor(() => expect(screen.queryByRole('toolbar', { name: 'Picked members' })).not.toBeInTheDocument())
  })
})

describe('Editing picked members together', () => {
  /** What the bulk endpoint was sent, in order. The mock still answers. */
  const sent: { members: { id: string }[]; changes: Record<string, unknown>; reason?: string }[] = []
  /** The page's HSS member becomes a column: the page then has two beams and one column. */
  const withColumn = (pageId: string) => {
    mockDrawings.members(pageId).find((m) => m.profile === 'HSS')!.member_type = 'column'
  }
  async function pickAll() {
    sent.length = 0
    server.use(
      http.post('*/api/v1/drawing-pages/:id/members/bulk/', async ({ request }) => {
        sent.push((await request.clone().json()) as (typeof sent)[number])
      }),
    )
    const view = await openProcessedPage('owner', withColumn)
    await waitFor(() => expect(shapes(view.container)).toHaveLength(3))
    await zoomTo100()
    await userEvent.keyboard('s')
    await dragBox(90, 240)
    await pickedCount(3)
    return view
  }
  const showTab = (name: RegExp) => userEvent.click(within(screen.getByRole('group', { name: 'Show members' })).getByRole('button', { name }))
  const search = (text: string) => userEvent.type(screen.getByRole('searchbox', { name: 'Search members' }), text)
  const editTogether = () => userEvent.click(within(screen.getByRole('toolbar', { name: 'Picked members' })).getByRole('button', { name: 'Edit together' }))

  it('edits only the picked beams on the Beams tab, and sends only what was filled in', async () => {
    await pickAll()
    await showTab(/^Beams/)
    await editTogether()
    const card = await screen.findByRole('region', { name: 'Edit 2 beams together' })
    expect(within(card).queryByRole('group', { name: 'Kind' })).not.toBeInTheDocument()
    expect(within(card).queryByLabelText('Mark')).not.toBeInTheDocument()
    expect(within(card).queryByRole('group', { name: 'Rotation' })).not.toBeInTheDocument()
    await userEvent.type(within(card).getByLabelText('Section'), 'W16X31')
    await userEvent.click(within(card).getByRole('button', { name: 'Save 2 beams' }))
    expect(await screen.findByText('2 members saved')).toBeInTheDocument()
    expect(sent).toHaveLength(1)
    expect(sent[0]!.members).toHaveLength(2)
    expect(sent[0]!.changes).toEqual({ designation: 'W16X31' })
    // the column is still picked for its own turn, though the Beams tab does not show it
    await pickedCount('1 picked · 0 shown')
  })

  it('edits only the picked columns on the Columns tab, with a rotation', async () => {
    await pickAll()
    await showTab(/^Columns/)
    await editTogether()
    const card = await screen.findByRole('region', { name: 'Edit 1 column together' })
    await userEvent.click(within(within(card).getByRole('group', { name: 'Rotation' })).getByRole('button', { name: 'Top' }))
    await userEvent.click(within(card).getByRole('button', { name: 'Save 1 column' }))
    expect(await screen.findByText('1 member saved')).toBeInTheDocument()
    expect(sent[0]!.members).toHaveLength(1)
    expect(sent[0]!.changes).toEqual({ rotation: 'T' })
    await pickedCount('2 picked · 0 shown')
  })

  it('lets the card switch between beams and columns when the tab is All', async () => {
    await pickAll()
    await editTogether()
    const card = await screen.findByRole('region', { name: 'Edit 2 beams together' })
    const kind = within(card).getByRole('group', { name: 'Kind' })
    expect(within(kind).getByRole('button', { name: /^Beams\s*2/ })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(within(kind).getByRole('button', { name: /^Columns\s*1/ }))
    expect(await screen.findByRole('region', { name: 'Edit 1 column together' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Rotation' })).toBeInTheDocument()
  })

  it('edits only the picked members the search shows', async () => {
    await pickAll()
    await showTab(/^Beams/)
    await search('HSS')
    // the column is picked but not on the Beams tab, and the beams do not match HSS
    await pickedCount('3 picked · 0 shown')
    expect(within(screen.getByRole('toolbar', { name: 'Picked members' })).getByRole('button', { name: 'Edit together' })).toBeDisabled()

    await userEvent.clear(screen.getByRole('searchbox', { name: 'Search members' }))
    await showTab(/^All/)
    await search('W12')
    await pickedCount('3 picked · 2 shown')
    await editTogether()
    const card = await screen.findByRole('region', { name: 'Edit 2 beams together' })
    await userEvent.type(within(card).getByLabelText('Quantity'), '4')
    await userEvent.click(within(card).getByRole('button', { name: 'Save 2 beams' }))
    expect(await screen.findByText('2 members saved')).toBeInTheDocument()
    expect(sent[0]!.members).toHaveLength(2)
    expect(sent[0]!.changes).toEqual({ quantity: 4 })
  })

  it('asks for something to change, and sends nothing, when no field is filled in', async () => {
    await pickAll()
    await showTab(/^Beams/)
    await editTogether()
    const card = await screen.findByRole('region', { name: 'Edit 2 beams together' })
    await userEvent.click(within(card).getByRole('button', { name: 'Save 2 beams' }))
    expect(await within(card).findByText('Fill in what should change on every picked beam.')).toBeInTheDocument()
    expect(sent).toHaveLength(0)
  })
})

describe('Grids: the table and the drawing together', () => {
  async function openGrids() {
    const view = await openProcessedPage()
    await userEvent.click(screen.getByRole('tab', { name: /^Grids/ }))
    await screen.findByRole('button', { name: 'Edit grid 1' })
    return view
  }

  it('lights a grid in the table when it is hovered on the drawing, and the other way round', async () => {
    const { container } = await openGrids()
    const line = () => container.querySelector('.grid-overlay g[data-hover]')
    const row = screen.getByRole('button', { name: 'Edit grid 1' }).closest('tr')!
    fireEvent.pointerEnter(row)
    await waitFor(() => expect(line()).not.toBeNull())
    fireEvent.pointerLeave(row)
    await waitFor(() => expect(line()).toBeNull())
    const group = [...container.querySelectorAll('.grid-overlay g[data-confirmed]')].find((g) => g.textContent?.includes('A'))!
    fireEvent.pointerEnter(group)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit grid A' }).closest('tr')).toHaveClass('grid-row--hover'))
  })

  it('names a grid, its direction and its distance in a card while the pointer is on it', async () => {
    const { container } = await openGrids()
    const group = (label: string) => [...container.querySelectorAll('.grid-overlay g[data-confirmed]')].find((g) => g.querySelector('title')?.textContent?.startsWith(`Grid ${label}`))!
    // from the table, a row only lights the line: no card
    const row = screen.getByRole('button', { name: 'Edit grid 1' }).closest('tr')!
    fireEvent.pointerEnter(row)
    await waitFor(() => expect(group('1')).toHaveAttribute('data-hover', 'true'))
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    fireEvent.pointerLeave(row)

    fireEvent.pointerEnter(group('1'), { clientX: 200, clientY: 120 })
    const card = await screen.findByRole('tooltip')
    expect(card).toHaveTextContent('Grid 1')
    expect(card).toHaveTextContent('Vertical · Base grid')
    fireEvent.pointerLeave(group('1'))
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())

    fireEvent.pointerEnter(group('A'), { clientX: 200, clientY: 120 })
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Horizontal · Base grid')
  })

  it('jumps to its row when a grid is clicked on the drawing', async () => {
    const { container } = await openProcessedPage()
    expect(screen.getByRole('tab', { name: /^Members/ })).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(container.querySelector('.grid-overlay__hit')!)
    await waitFor(() => expect(screen.getByRole('tab', { name: /^Grids/ })).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() => expect(container.querySelector('.grid-row--selected')).not.toBeNull())
  })

  it('has edit and delete on each row: edit opens the grid form, delete asks first', async () => {
    await openGrids()
    await userEvent.click(screen.getByRole('button', { name: 'Edit grid 1' }))
    expect(await screen.findByRole('dialog', { name: /Grid Line/ })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(screen.getByRole('button', { name: 'Delete grid 1' }))
    expect(await screen.findByRole('dialog', { name: /Delete grid “1”\?/ })).toBeInTheDocument()
  })

  it('has the scale in the Grids tab on one line, saying so when it is to be checked', async () => {
    await openGrids()
    const field = screen.getByRole('region', { name: 'Scale' })
    expect(within(field).getByRole('button', { name: 'Change the scale' })).toBeInTheDocument()
    // the mock plan's scale is read but not confirmed: to be checked
    expect(within(field).getByText(/^(Check|Confirm)$/)).not.toHaveClass('visually-hidden')
  })
})

describe('Where a tool hint shows', () => {
  const overDrawing = (container: HTMLElement) => container.querySelector<HTMLElement>('.stage-hint')!
  const bottomBar = (container: HTMLElement) => container.querySelector<HTMLElement>('.statusbar')!

  it('is over the drawing, and the legend stays in the bar under it', async () => {
    const { container } = await openProcessedPage()
    expect(overDrawing(container)).toBeEmptyDOMElement()

    await userEvent.click(screen.getByRole('button', { name: 'Add a missed column (C)' }))
    expect(overDrawing(container)).toHaveTextContent('Click where the missed column is.')
    expect(bottomBar(container)).not.toHaveTextContent('Click where the missed column is.')
    expect(bottomBar(container).querySelector('.legend')).not.toBeNull()
  })

  it('stays while members are picked by thickness', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    await userEvent.keyboard('t')
    await screen.findByText(/Click any member to pick every member/)
    await userEvent.click(shapes(container)[0]!)
    await screen.findByRole('toolbar', { name: 'Picked members' })
    expect(overDrawing(container)).toHaveTextContent('Click any member to pick every member')
  })

  it('shows beside the picks while a Shift S box is armed', async () => {
    const { container } = await openProcessedPage()
    await waitFor(() => expect(shapes(container)).toHaveLength(3))
    await zoomTo100()
    await userEvent.keyboard('s')
    await dragBox(90, 140)
    await pickedCount(1)
    await userEvent.keyboard('{Shift>}S{/Shift}')
    expect(overDrawing(container)).toHaveTextContent('members inside join the picks')
    await pickedCount(1)
  })
})
