import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { mockBackend } from '../../test/mockBackend'
import { acceptUpload, mockDrawings } from '../../test/mockDrawings'
import { mockProjects } from '../../test/mockProjects'
import { preloadRoutes, renderApp } from '../../test/renderApp'
import { server } from '../../test/server'
import { similarSearchPolling } from '../viewer/useSetSimilarSearch'

vi.mock('../viewer/pdf', () => ({ loadPdf: async () => ({ numPages: 3 }) }))
vi.mock('../viewer/PdfPageCanvas', async () => {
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
          convertToPdfPoint: (x: number, y: number) => [x / zoom + 500, 1684 - y / zoom - 400],
        })
      }, [zoom, onViewport])
      return <div role="img" aria-label={label} data-zoom={zoom} />
    },
  }
})

beforeAll(() => preloadRoutes('/projects/p/pages/p'))

const OWNER = 'estimator@steelo.test'

async function openProcessedPage(role: 'owner' | 'viewer' = 'owner') {
  mockBackend.addUser('viewer@steelo.test', 'member', 'Vik', 'Viewer')
  const project = mockProjects.create('Warehouse', OWNER, { 'viewer@steelo.test': 'viewer' })
  mockBackend.startSession(OWNER)
  await acceptUpload(project.id, new File(['%PDF-1.7 pages:1'], 'GA.pdf'))
  const page = mockDrawings.sets[0]!.pages[0]!
  if (role === 'viewer') mockBackend.startSession('viewer@steelo.test')
  const view = renderApp(`/projects/${project.id}/pages/${page.id}`)
  await screen.findByRole('heading', { level: 1, name: /^Page 1 of 1/ })
  // Process the page (as the owner) with the run button in the top bar.
  if (role === 'owner') {
    await userEvent.click(screen.getByRole('button', { name: 'Run extraction' }))
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Members' })).getAllByRole('listitem')).toHaveLength(3))
  }
  return { page, project, ...view }
}

/** An item of the top bar's tools menu (Pens, Remove in box, Upload grids …). */
async function toolsMenu(item: RegExp | string) {
  await userEvent.click(screen.getByRole('button', { name: 'More page tools' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: item }))
}

describe('Pens', () => {
  it('reads the pen of a line clicked and sets it as the project’s member pen', async () => {
    const { project } = await openProcessedPage()
    await screen.findByRole('list', { name: 'Members' })
    await toolsMenu(/^Pens/)
    expect(screen.getByText(/Click a line on the drawing to see its pen/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Pen of this line' })
    expect(await within(dialog).findByText(/42 lines drawn with it on this page/)).toBeInTheDocument()
    expect(within(dialog).getByText('1.08 pt · #000000')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Member lines are this pen' }))
    expect(await screen.findByText(/Pens saved: 1 page running again/)).toBeInTheDocument()
    expect(mockProjects.all.find((p) => p.id === project.id)!.pens).toEqual({ member: [{ width: 1.08, colour: '#000000' }], grid: [], column: [] })
  })

  it('sets the pen of a column clicked as the project’s column pen, as the old Wireframer did', async () => {
    const { project } = await openProcessedPage()
    await screen.findByRole('list', { name: 'Members' })
    await toolsMenu(/^Pens/)
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Pen of this line' })
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Columns are this pen' }))
    expect(await screen.findByText(/Pens saved: 1 page running again/)).toBeInTheDocument()
    expect(mockProjects.all.find((p) => p.id === project.id)!.pens).toEqual({ member: [], grid: [], column: [{ width: 1.08, colour: '#000000' }] })
  })

  describe('the line read', () => {
    const highlight = () => document.querySelector<SVGLineElement>('.pen-line-overlay__core')

    async function pickLine() {
      await screen.findByRole('list', { name: 'Members' })
      await toolsMenu(/^Pens/)
      const drawing = screen.getByRole('img', { name: /Drawing/ })
      await userEvent.click(drawing)
      const dialog = await screen.findByRole('dialog', { name: 'Pen of this line' })
      return { dialog, zoom: Number(drawing.dataset.zoom) }
    }

    it('is highlighted on the drawing (the mock line 150,95 → 450,95), with the dialog movable over a darkened, unblurred page', async () => {
      await openProcessedPage()
      const { dialog, zoom } = await pickLine()
      await within(dialog).findByText(/42 lines drawn with it on this page/)
      const line = highlight()!
      const at = (v: number) => String(Math.round(v * 10) / 10)
      expect(line.getAttribute('x1')).toBe(at(150 * zoom))
      expect(line.getAttribute('y1')).toBe(at((1684 - 95) * zoom))
      expect(line.getAttribute('x2')).toBe(at(450 * zoom))
      expect(line.getAttribute('y2')).toBe(at((1684 - 95) * zoom))
      expect(dialog.querySelector('.dialog__header--movable')).not.toBeNull()
      expect(document.querySelector('.dialog-overlay')).toHaveClass('dialog-overlay--plain')
    })

    it('goes as soon as the pen is sent, before the save comes back', async () => {
      await openProcessedPage()
      let release: () => void = () => {}
      server.use(
        http.post('*/api/v1/projects/:id/pens/', async () => {
          await new Promise<void>((resolve) => (release = resolve))
          return HttpResponse.json({ pens: { member: [], grid: [], column: [] }, queued: [], skipped: [] })
        }),
      )
      const { dialog } = await pickLine()
      await within(dialog).findByText(/42 lines drawn/)
      expect(highlight()).not.toBeNull()
      await userEvent.click(within(dialog).getByRole('button', { name: 'Member lines are this pen' }))
      expect(highlight()).toBeNull()
      expect(screen.getByRole('dialog', { name: 'Pen of this line' })).toBeInTheDocument()
      release()
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Pen of this line' })).not.toBeInTheDocument())
      expect(highlight()).toBeNull()
    })

    it('goes when the dialog is cancelled', async () => {
      await openProcessedPage()
      const { dialog } = await pickLine()
      await within(dialog).findByText(/42 lines drawn/)
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      expect(highlight()).toBeNull()
    })

    it('goes when the dialog is closed with Escape', async () => {
      await openProcessedPage()
      const { dialog } = await pickLine()
      await within(dialog).findByText(/42 lines drawn/)
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Pen of this line' })).not.toBeInTheDocument())
      expect(highlight()).toBeNull()
    })

    it('is not drawn when there is no line where the drawing was clicked', async () => {
      await openProcessedPage()
      server.use(
        http.get('*/api/v1/drawing-pages/:id/pen/', () =>
          HttpResponse.json({ error: { code: 'no_line_here', message: 'No line there: click right on the line whose pen you want.' } }, { status: 404 }),
        ),
      )
      const { dialog } = await pickLine()
      await within(dialog).findByText(/No line there/)
      expect(highlight()).toBeNull()
    })
  })
})

/** An item of the toolbar's Grids menu (Add grids, Upload grids). */
async function gridsMenu(item: string) {
  if (item.startsWith('Add grids')) return userEvent.click(screen.getByRole('button', { name: 'Add a grid (G)' }))
  return toolsMenu(item)
}

describe('Add grids (as the old Wireframer)', () => {
  it('adds a grid at the point clicked, with its reference and distance, and Undo takes it away', async () => {
    const { page, project, queryClient } = await openProcessedPage()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    // what a grid edit on the page reaches: the project's grid table and export, and the pages' exports
    const refreshed = () => {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['project-grids', project.id] })
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['project-tekla', project.id] })
      expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['drawing-page'], predicate: expect.any(Function) }))
    }
    await screen.findByRole('list', { name: 'Members' })
    await gridsMenu('Add grids (G)')
    expect(screen.getByText(/Click to place grid line/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Add Grid Line' })
    // opens measured from the closest vertical grid (the only one, 1): the point is 350 pt to its
    // right (the test's viewport puts the click at x = 500, grid 1 is at 150), 350 × 96 / 72 = 466.67"
    expect(within(dialog).getByLabelText('Reference Grid (Vertical)')).toHaveValue('1')
    expect(within(dialog).getByLabelText('Distance from Ref (ft / in)')).toHaveValue(`38' 10 5/8"`)
    expect(within(dialog).getByRole('button', { name: '+ (Right / Above)' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.type(within(dialog).getByLabelText('Grid Label'), '2')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vertical' }))
    await userEvent.selectOptions(within(dialog).getByLabelText('Reference Grid (Vertical)'), '1')
    // a distance finer than the one filled in is kept as typed
    await userEvent.clear(within(dialog).getByLabelText('Distance from Ref (ft / in)'))
    await userEvent.type(within(dialog).getByLabelText('Distance from Ref (ft / in)'), "10' 6 3/16\"")
    await userEvent.click(within(dialog).getByRole('button', { name: '- (Left / Below)' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add Grid' }))
    expect(await screen.findByText(/Grid “2” added: run the page again when you have finished/)).toBeInTheDocument()
    // shown at once; the page says its columns follow the grids when it runs again
    expect(await screen.findByRole('button', { name: 'Grids changed · run again' })).toBeInTheDocument()
    const [record] = (mockDrawings.sets[0]!.pages[0]!.grid_edits as { grids: Record<string, unknown>[] }).grids
    expect(record).toMatchObject({ label: '2', orientation: 'vertical', reference: '1', distance: "10' 6 3/16\"", direction: '-' })
    expect(page.id).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Edit grid 2' })).toBeInTheDocument()
    refreshed()

    invalidate.mockClear()
    await userEvent.click(screen.getByRole('button', { name: /^Undo/ }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit grid 2' })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: /^Redo/ })).toBeEnabled()
    refreshed()
  })

  it('adds a grid from the Grids tab, which lists it with how its spacing compares with the printed one', async () => {
    await openProcessedPage()
    await screen.findByRole('list', { name: 'Members' })
    await userEvent.click(screen.getByRole('tab', { name: /^Grids/ }))
    const panel = screen.getByRole('tabpanel')
    await userEvent.click(await within(panel).findByRole('button', { name: 'Add grids' }))
    expect(within(panel).getByRole('button', { name: 'Stop adding grids' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Add Grid Line' })
    // not while the form is open: another would swap it and lose what was typed
    expect(within(panel).queryByRole('button', { name: /^Edit grid/ })).not.toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText('Grid Label'), '2')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vertical' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add Grid' }))
    // the export is asked again: grid 2 joins grid 1, and the drawing prints 19'-0" between them
    const all = await within(panel).findByRole('table', { name: 'All spacings' })
    expect(within(all).getByText(/^Differs 19'-0"/)).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: 'Add grids' })).toBeInTheDocument()
    await userEvent.click(within(panel).getByRole('button', { name: 'X grids' }))
    expect(within(panel).getByRole('button', { name: 'Edit grid 2' })).toBeInTheDocument()
  })

  it('leaves the drawing usable while the form is open, and a click outside does not close it', async () => {
    await openProcessedPage()
    await screen.findByRole('list', { name: 'Members' })
    await userEvent.keyboard('g')
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Add Grid Line' })
    await userEvent.type(within(dialog).getByLabelText('Grid Label'), 'X1')
    expect(document.querySelector('.dialog-overlay')).toBeNull()

    // a grid line no longer opens its own form over the one being filled in
    expect(screen.queryByRole('button', { name: 'Grid A' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    expect(screen.getByRole('dialog', { name: 'Add Grid Line' })).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Grid Label')).toHaveValue('X1')

    // the drawing can still be zoomed
    const drawing = screen.getByRole('img', { name: /Drawing/ })
    const zoom = drawing.getAttribute('data-zoom')
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    await waitFor(() => expect(drawing.getAttribute('data-zoom')).not.toBe(zoom))
    expect(within(dialog).getByLabelText('Grid Label')).toHaveValue('X1')

    // Escape still closes it, and the grid lines can be edited again
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add Grid Line' })).not.toBeInTheDocument())
    expect(await screen.findByRole('button', { name: 'Grid A' })).toBeInTheDocument()
  })

  it('measures again from the closest grid when the orientation changes, or another reference is picked', async () => {
    await openProcessedPage()
    await screen.findByRole('list', { name: 'Members' })
    await userEvent.keyboard('g')
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Add Grid Line' })
    // horizontal: the closest is A (y = 95); the point is at y = 1284, 1189 pt above it: 1189 × 96 / 72 = 1585.33"
    await userEvent.click(within(dialog).getByRole('button', { name: 'Horizontal' }))
    expect(within(dialog).getByLabelText('Reference Grid (Horizontal)')).toHaveValue('A')
    expect(within(dialog).getByLabelText('Distance from Ref (ft / in)')).toHaveValue(`132' 1 3/8"`)
    // no reference: no distance
    await userEvent.selectOptions(within(dialog).getByLabelText('Reference Grid (Horizontal)'), '—')
    expect(within(dialog).queryByLabelText('Distance from Ref (ft / in)')).not.toBeInTheDocument()
    // and back to a vertical grid: measured from 1 again
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vertical' }))
    expect(within(dialog).getByLabelText('Reference Grid (Vertical)')).toHaveValue('1')
    expect(within(dialog).getByLabelText('Distance from Ref (ft / in)')).toHaveValue(`38' 10 5/8"`)
  })

  it('a grid is edited from its row in the Grids tab; Delete Grid removes it', async () => {
    await openProcessedPage()
    await screen.findByRole('list', { name: 'Members' })
    await userEvent.click(screen.getByRole('tab', { name: /^Grids/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Edit grid A' }))
    let dialog = await screen.findByRole('dialog', { name: 'Edit Grid Line' })
    expect(within(dialog).getByLabelText('Grid Label')).toHaveValue('A')
    expect(within(dialog).getByRole('button', { name: 'Horizontal' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.clear(within(dialog).getByLabelText('Grid Label'))
    await userEvent.type(within(dialog).getByLabelText('Grid Label'), 'B')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Grid' }))
    expect(await screen.findByText(/Grid “B” updated/)).toBeInTheDocument()

    await userEvent.click(await screen.findByRole('button', { name: 'Edit grid B' }))
    dialog = await screen.findByRole('dialog', { name: 'Edit Grid Line' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete Grid' }))
    const confirm = await screen.findByRole('dialog', { name: 'Delete grid “B”?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete grid' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit grid B' })).not.toBeInTheDocument())
  })

  it('G starts adding a grid; a diagonal takes its slope from two points picked', async () => {
    await openProcessedPage()
    await screen.findByRole('list', { name: 'Members' })
    await userEvent.keyboard('g')
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    let dialog = await screen.findByRole('dialog', { name: 'Add Grid Line' })
    await userEvent.type(within(dialog).getByLabelText('Grid Label'), 'X1')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Diagonal' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Pick Points for Slope' }))
    expect(screen.queryByRole('dialog', { name: 'Add Grid Line' })).not.toBeInTheDocument()
    expect(screen.getByText(/Click a second point on the grid line/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('img', { name: /Drawing/ }), { clientX: 120, clientY: 60 })
    dialog = await screen.findByRole('dialog', { name: 'Add Grid Line' })
    expect(within(dialog).getByLabelText('Grid Label')).toHaveValue('X1')
    expect(within(dialog).getByLabelText(/^Slope/)).not.toHaveValue('')
  })

  it('uploads a grids file from Tekla: previewed, then the grids of the page get its distances', async () => {
    await openProcessedPage()
    await screen.findByRole('list', { name: 'Members' })
    await gridsMenu('Upload grids…')
    const dialog = await screen.findByRole('dialog', { name: 'Upload grids' })
    const file = new File(['COORDINATES\nX: 0 20\'-0"\nY: 0 20\'-0"\nLABELS\nX: 1 4\nY: A\n'], 'grids.txt', { type: 'text/plain' })
    await userEvent.upload(within(dialog).getByLabelText('Grids file'), file)
    const table = await within(dialog).findByRole('table', { name: /grids in the file/ })
    const rows = within(table).getAllByRole('row').slice(1).map((r) => r.textContent)
    expect(rows).toEqual(['1Measured from', "4Not on this page: left out", "A140' 0\"40' 1\"Gets the file’s distance"])
    expect(mockDrawings.sets[0]!.pages[0]!.grid_edits ?? null).toEqual(null) // a preview changes nothing
    await userEvent.click(within(dialog).getByRole('button', { name: 'Apply to 1 grid' }))
    expect(await screen.findByText(/Distances from the grids file set on 1 grid/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Upload grids' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Undo/ })).toBeEnabled()
  })

  it('uses the grid distances typed on any page on every page drawing the same grids', async () => {
    await openProcessedPage()
    await screen.findByRole('list', { name: 'Members' })
    await gridsMenu('Use grid distances on all pages')
    expect(await screen.findByText('Grid distances used on 2 pages')).toBeInTheDocument()
    // the toast text can also be mirrored in the screen-reader announcement
    expect((await screen.findAllByText(/1 running again; 1 left as they are/)).length).toBeGreaterThan(0)
  })

  it('a label already on the page is refused', async () => {
    await openProcessedPage()
    await screen.findByRole('list', { name: 'Members' })
    await gridsMenu('Add grids (G)')
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Add Grid Line' })
    await userEvent.type(within(dialog).getByLabelText('Grid Label'), '1')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add Grid' }))
    expect(await within(dialog).findByText(/Grid labels must be unique/)).toBeInTheDocument()
  })
})

describe('Removing a column', () => {
  it('removes a column found wrongly, and Undo brings it back', async () => {
    await openProcessedPage()
    await screen.findByRole('list', { name: 'Members' })
    const [first] = await screen.findAllByRole('button', { name: /^Column 1:/ })
    expect(screen.getByRole('checkbox', { name: 'Columns 3' })).toBeInTheDocument()
    await userEvent.click(first!)
    const dialog = await screen.findByRole('dialog', { name: 'Remove this column?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove column' }))
    expect(await screen.findByRole('checkbox', { name: 'Columns 2' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Undo/ }))
    expect(await screen.findByRole('checkbox', { name: 'Columns 3' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Undo/ })).toBeDisabled()
  })

  it('finds the columns drawn like one removed, after confirming', async () => {
    await openProcessedPage()
    await screen.findByRole('list', { name: 'Members' })
    const [first] = await screen.findAllByRole('button', { name: /^Column 1:/ })
    await userEvent.click(first!)
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Remove this column?' })).getByRole('button', { name: 'Remove column' }))
    await screen.findByRole('checkbox', { name: 'Columns 2' })
    await userEvent.click(screen.getByRole('button', { name: 'Remove all like this' }))
    // The mock's other columns are a square and a round tube: none drawn like the "I".
    const dialog = await screen.findByRole('dialog', { name: 'No other column is drawn like it' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }))
    expect(screen.getByRole('checkbox', { name: 'Columns 2' })).toBeInTheDocument()
  })

  it('offers no removal to viewers', async () => {
    await openProcessedPage('viewer')
    await screen.findByRole('heading', { level: 1, name: /^Page 1/ })
    expect(screen.queryByRole('button', { name: /^Column \d+:/ })).not.toBeInTheDocument()
  })
})

describe('Page area', () => {
  /** Drag a box on the drawing from one PDF point to another (the stand-in viewport's mapping). */
  async function dragBox([x1, y1]: [number, number], [x2, y2]: [number, number]) {
    const drawing = screen.getByRole('img', { name: /Drawing/ })
    const zoom = Number(drawing.dataset.zoom)
    const screenPoint = (x: number, y: number) => ({ clientX: (x - 500) * zoom, clientY: (1684 - 400 - y) * zoom })
    await userEvent.pointer([
      { keys: '[MouseLeft>]', target: drawing, coords: screenPoint(x1, y1) },
      { target: drawing, coords: screenPoint(x2, y2) },
      { keys: '[/MouseLeft]', target: drawing, coords: screenPoint(x2, y2) },
    ])
  }

  it('counts only the members inside the box drawn, and clears it again', async () => {
    const { container } = await openProcessedPage()
    await screen.findByRole('list', { name: 'Members' })
    await userEvent.click(screen.getByRole('tab', { name: /^Page/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Counted area/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Area' }))
    expect(screen.getByText(/around the part of the sheet to count/)).toBeInTheDocument()
    await dragBox([100, 200], [200, 50]) // around members 1 and 2 (labels at x 120, 170)
    const confirm = await screen.findByRole('dialog', { name: 'Count only inside this area?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Save area and run again' }))
    expect(await screen.findByText('Area saved: the page is running again')).toBeInTheDocument()

    const page = mockDrawings.sets[0]!.pages[0]!
    expect(page.area).toEqual([100, 50, 200, 200])
    await waitFor(() => expect(container.querySelector('.area-overlay')).not.toBeNull())
    // the column outside the box is deleted: out of the list
    await userEvent.click(screen.getByRole('tab', { name: /^Members/ }))
    await waitFor(() => expect(screen.queryByRole('button', { name: /^HSS6X6X1\/4/ })).not.toBeInTheDocument())
    await userEvent.click(screen.getByRole('tab', { name: /^Page/ }))

    await userEvent.click(screen.getByRole('button', { name: /^Counted area/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Clear area' }))
    const clear = await screen.findByRole('dialog', { name: 'Count the whole sheet again?' })
    await userEvent.click(within(clear).getByRole('button', { name: 'Clear area and run again' }))
    await waitFor(() => expect(container.querySelector('.area-overlay')).toBeNull())
    expect(page.area).toBeNull()
  })

  it('asks before replacing review work', async () => {
    await openProcessedPage()
    await screen.findByRole('list', { name: 'Members' })
    // someone saved a member: the page has edits
    await userEvent.click(screen.getAllByRole('button', { name: /^Edit W12X26/ })[0]!)
    await userEvent.click(await screen.findByRole('button', { name: 'Save changes' }))
    await screen.findByText('Saved')
    await userEvent.click(screen.getByRole('tab', { name: /^Page/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Counted area/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Area' }))
    await dragBox([100, 200], [200, 50])
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Count only inside this area?' })).getByRole('button', { name: 'Save area and run again' }))
    const warning = await screen.findByRole('dialog', { name: 'This page has review work' })
    await userEvent.click(within(warning).getByRole('button', { name: 'Run again, keeping fixes' }))
    await waitFor(() => expect(mockDrawings.sets[0]!.pages[0]!.area).toEqual([100, 50, 200, 200]))
  })

  it('offers no area to viewers', async () => {
    await openProcessedPage('viewer')
    await userEvent.click(screen.getByRole('tab', { name: /^Page/ }))
    expect(screen.queryByRole('button', { name: 'Area' })).not.toBeInTheDocument()
  })
})

describe('Remove in box', () => {
  async function dragBox([x1, y1]: [number, number], [x2, y2]: [number, number]) {
    const drawing = screen.getByRole('img', { name: /Drawing/ })
    const zoom = Number(drawing.dataset.zoom)
    const screenPoint = (x: number, y: number) => ({ clientX: (x - 500) * zoom, clientY: (1684 - 400 - y) * zoom })
    await userEvent.pointer([
      { keys: '[MouseLeft>]', target: drawing, coords: screenPoint(x1, y1) },
      { target: drawing, coords: screenPoint(x2, y2) },
      { keys: '[/MouseLeft]', target: drawing, coords: screenPoint(x2, y2) },
    ])
  }

  it('removes the columns and members in a box, and Undo brings them back', async () => {
    await openProcessedPage()
    await screen.findByRole('list', { name: 'Members' })
    expect(screen.getByRole('checkbox', { name: 'Columns 3' })).toBeInTheDocument()
    await toolsMenu(/^Remove in box/)
    expect(screen.getByText(/Drag a box around the false finds to remove/)).toBeInTheDocument()
    await dragBox([440, 120], [480, 80]) // round the "I" column at (460, 95)
    const dialog = await screen.findByRole('dialog', { name: 'Remove what is in this box?' })
    expect(within(dialog).getByLabelText(/1 column/)).toBeChecked()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText(/Removed 1 column/)).toBeInTheDocument()
    expect(await screen.findByRole('checkbox', { name: 'Columns 2' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Undo/ }))
    expect(await screen.findByRole('checkbox', { name: 'Columns 3' })).toBeInTheDocument()
  })

  it('deletes the grids with a bubble in the box, and Undo brings them back', async () => {
    await openProcessedPage()
    await screen.findByRole('list', { name: 'Members' })
    await toolsMenu(/^Remove in box/)
    await dragBox([130, 640], [170, 600]) // round grid 1's bubble at (150, 620)
    const dialog = await screen.findByRole('dialog', { name: 'Remove what is in this box?' })
    expect(within(dialog).getByLabelText(/1 grid \(1\)/)).toBeChecked()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText(/Removed .*1 grid/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Undo/ }))
    expect(await screen.findByText('Undone: Box removal')).toBeInTheDocument()
  })

  it('offers no box removal to viewers', async () => {
    await openProcessedPage('viewer')
    await screen.findByRole('heading', { level: 1, name: /^Page 1/ })
    expect(screen.queryByRole('button', { name: 'More page tools' })).not.toBeInTheDocument()
  })
})

// Find similar is hidden for now (SHOW_FIND_SIMILAR in PageViewerPage): un-skip when it returns.
describe.skip('Find similar', () => {
  beforeEach(() => {
    similarSearchPolling.intervalMs = 20 // the job is polled every 2 s in the app
  })

  /** Counts requests by path while the test runs. */
  function countRequests() {
    const seen: string[] = []
    server.events.on('request:start', ({ request }) => seen.push(`${request.method} ${new URL(request.url).pathname}`))
    onTestFinished(() => server.events.removeAllListeners())
    return (pattern: RegExp) => seen.filter((r) => pattern.test(r)).length
  }

  async function findOnPage() {
    await openProcessedPage()
    await screen.findByRole('list', { name: 'Members' })
    await userEvent.click(screen.getByRole('button', { name: 'Find similar' }))
    expect(screen.getByText(/around a column symbol Steelo missed/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    expect(await screen.findByText(/3 columns added on this page/)).toBeInTheDocument()
  }

  it('adds the columns drawn like the one clicked, then searches the whole set as a job', async () => {
    const count = countRequests()
    await findOnPage()
    await userEvent.click(screen.getByRole('button', { name: 'Also on every plan of this set' }))
    expect(await screen.findByText(/Searching every plan of this set/)).toBeInTheDocument()
    expect(await screen.findByText(/5 columns added on 1 page\./)).toBeInTheDocument()
    expect(count(/^POST .*\/find-similar-columns\/jobs\/$/)).toBe(1)
    expect(count(/^POST .*\/find-similar-columns\/$/)).toBe(1) // the page search only: no synchronous set search
    expect(count(/^GET .*\/similar-columns-jobs\/[^/]+\/$/)).toBeGreaterThanOrEqual(2) // polled until done
    // Polling stops once the job has ended.
    const polls = count(/^GET .*\/similar-columns-jobs\//)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(count(/^GET .*\/similar-columns-jobs\//)).toBe(polls)
  })

  it('refreshes the pages when the job ends, without downloading the drawing again', async () => {
    const count = countRequests()
    await findOnPage()
    await waitFor(() => expect(count(/\/drawing-pages\/[^/]+\/file\/$/)).toBe(1))
    const listsBefore = count(/^GET .*\/drawing-sets\/[^/]+\/pages\/$/)
    await userEvent.click(screen.getByRole('button', { name: 'Also on every plan of this set' }))
    expect(await screen.findByText(/5 columns added on 1 page\./)).toBeInTheDocument()
    await waitFor(() => expect(count(/^GET .*\/drawing-sets\/[^/]+\/pages\/$/)).toBeGreaterThan(listsBefore))
    expect(count(/\/drawing-pages\/[^/]+\/file\/$/)).toBe(1)
  })

  it('follows the search already running on the set instead of failing', async () => {
    let polls = 0
    server.use(
      http.post('*/api/v1/drawing-pages/:id/find-similar-columns/jobs/', () =>
        HttpResponse.json(
          { error: { code: 'similar_search_running', message: 'A search of this drawing set is already running.', details: { job_id: 'theirs' }, request_id: 'r' } },
          { status: 409 },
        ),
      ),
      http.get('*/api/v1/similar-columns-jobs/theirs/', () => {
        polls += 1
        const done = polls >= 3
        return HttpResponse.json({
          ...JOB,
          id: 'theirs',
          status: done ? 'completed' : 'processing',
          progress: done ? 100 : 50,
          stage: 'Searching',
          pages_total: 4,
          pages_done: done ? 4 : 2,
          result: done ? { added: 7, pages: [{ page_id: 'p2', page_number: 2, added: 4 }, { page_id: 'p3', page_number: 3, added: 3 }], template: { width_pt: 6, height_pt: 3 } } : null,
        })
      }),
    )
    await findOnPage()
    await userEvent.click(screen.getByRole('button', { name: 'Also on every plan of this set' }))
    expect(await screen.findByText(/Searching every plan of this set: 2 of 4 plans/)).toBeInTheDocument()
    expect(await screen.findByText(/7 columns added on 2 pages\./)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says why a search stopped part-way, with what it added before', async () => {
    const message = 'The set was too large to search in one go: the plans searched so far are kept. Search again to finish it.'
    server.use(
      http.get('*/api/v1/similar-columns-jobs/:id/', ({ params }) =>
        HttpResponse.json({
          ...JOB,
          id: params.id,
          status: 'failed',
          error_code: 'timed_out',
          error_message: message,
          pages_total: 12,
          pages_done: 5,
          result: { added: 2, pages: [{ page_id: 'p2', page_number: 2, added: 2 }], template: { width_pt: 6, height_pt: 3 } },
        }),
      ),
    )
    const count = countRequests()
    await findOnPage()
    const listsBefore = count(/^GET .*\/drawing-sets\/[^/]+\/pages\/$/)
    await userEvent.click(screen.getByRole('button', { name: 'Also on every plan of this set' }))
    expect(await screen.findByText(`${message} 2 columns added on 1 page before it stopped.`)).toBeInTheDocument()
    // Columns were added before it stopped: the pages are refreshed.
    await waitFor(() => expect(count(/^GET .*\/drawing-sets\/[^/]+\/pages\/$/)).toBeGreaterThan(listsBefore))
  })

  it('shows the search again when the person leaves the page and comes back', async () => {
    const view = await openProcessedPage()
    await screen.findByRole('list', { name: 'Members' })
    await userEvent.click(screen.getByRole('button', { name: 'Find similar' }))
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Also on every plan of this set' }))
    expect(await screen.findByText(/Searching every plan of this set/)).toBeInTheDocument()

    await view.router.navigate(`/projects/${mockProjects.all[0]!.id}`)
    await screen.findByRole('heading', { level: 1, name: 'Warehouse' })
    await view.router.navigate(`/projects/${mockProjects.all[0]!.id}/pages/${view.page.id}`)
    expect(await screen.findByText(/5 columns added on 1 page\./)).toBeInTheDocument()
  })

  it("shows the backend's message when there is nothing to match", async () => {
    server.use(
      http.post('*/api/v1/drawing-pages/:id/find-similar-columns/jobs/', () =>
        HttpResponse.json({ error: { code: 'no_symbol', message: 'Nothing is drawn there to match.', details: {}, request_id: 'r' } }, { status: 409 }),
      ),
    )
    await findOnPage()
    await userEvent.click(screen.getByRole('button', { name: 'Also on every plan of this set' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing is drawn there to match.')
    expect(screen.queryByText(/Searching every plan/)).not.toBeInTheDocument()
  })
})

const JOB = {
  page: 'p1',
  drawing_set: 's1',
  point: [500, 500],
  progress: 0,
  stage: '',
  result: null,
  error_code: '',
  error_message: '',
  requested_by: null,
  created_at: '2026-10-26T09:00:00Z',
  started_at: null,
  finished_at: null,
}

describe('Permissions', () => {
  it('viewers see members read-only', async () => {
    await openProcessedPage() // the owner processes the page
    await screen.findByRole('list', { name: 'Members' })
    cleanup()
    mockBackend.startSession('viewer@steelo.test')
    renderApp(`/projects/${mockProjects.all[0]!.id}/pages/${mockDrawings.sets[0]!.pages[0]!.id}`)
    await userEvent.click((await screen.findAllByRole('button', { name: /^Edit W12X26/ }))[0]!)
    const panel = await screen.findByRole('region', { name: /W12X26/ })
    expect(within(panel).queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
    expect(within(panel).queryByRole('button', { name: 'Delete member' })).not.toBeInTheDocument()
    expect(within(panel).getByLabelText('Section')).toBeDisabled()
    expect(screen.queryByRole('group', { name: 'Tools' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Find similar' })).not.toBeInTheDocument()
  })
})
