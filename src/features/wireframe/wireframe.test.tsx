import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeAll, describe, expect, it, vi } from 'vitest'

import { mockBackend } from '../../test/mockBackend'
import { acceptUpload, mockDrawings } from '../../test/mockDrawings'
import { mockProjects } from '../../test/mockProjects'
import { preloadRoutes, renderApp } from '../../test/renderApp'
import { server } from '../../test/server'

/** A "Show" option of the drawing toolbar: opens the menu when it is closed. */
async function showOption(name: string | RegExp) {
  if (!screen.queryByRole('menuitemcheckbox', { name })) await userEvent.click(await screen.findByRole('button', { name: 'Show' }))
  return screen.findByRole('menuitemcheckbox', { name })
}

vi.mock('../viewer/pdf', () => ({ loadPdf: async () => ({ numPages: 1 }) }))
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
          convertToPdfPoint: (x: number, y: number) => [x / zoom, 1684 - y / zoom],
        })
      }, [zoom, onViewport])
      return <div role="img" aria-label={label} />
    },
  }
})

beforeAll(() => preloadRoutes('/projects/p/pages/p', '/projects/p/wireframe'))

const OWNER = 'estimator@steelo.test'

async function call(method: string, path: string, body?: object) {
  const response = await fetch(`http://localhost/api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  return response.json()
}

/** Page 1 processed, reviewed and added. Mock members: W12X26 (no span), W12X26 with a span
 *  from (150, 95) to (450, 95) pt at 1:96, HSS unsupported. */
async function addedPage() {
  mockBackend.addUser('viewer@steelo.test', 'member', 'Vik', 'Viewer')
  const project = mockProjects.create('Warehouse', OWNER, { 'viewer@steelo.test': 'viewer' })
  mockBackend.startSession(OWNER)
  await acceptUpload(project.id, new File(['%PDF-1.7 pages:1'], 'GA.pdf'))
  const page = mockDrawings.sets[0]!.pages[0]!
  await call('POST', `/drawing-pages/${page.id}/run-plan/`)
  await call('POST', `/drawing-pages/${page.id}/accept-all/`)
  const members = await call('GET', `/drawing-pages/${page.id}/members/`)
  const hss = members.find((m: { profile: string }) => m.profile === 'HSS')
  await call('POST', `/members/${hss.id}/review/`, { version: hss.version, status: 'unsupported' })
  await call('POST', `/drawing-pages/${page.id}/mark-reviewed/`)
  await call('POST', `/drawing-pages/${page.id}/add-to-project/`)
  return { project, page }
}

describe('Level set-up', () => {
  it('sets level, elevation and the reference grid point from the page workspace', async () => {
    const { project, page } = await addedPage()
    const { container } = renderApp(`/projects/${project.id}/pages/${page.id}?tab=level`)
    const panel = await screen.findByRole('tabpanel')
    expect(within(panel).getByRole('heading', { name: 'Level' })).toBeInTheDocument()
    await userEvent.type(within(panel).getByLabelText('Level'), 'Level 2')
    await userEvent.type(within(panel).getByLabelText('Elevation (top of steel)'), "14'")
    // Just the level and its elevation up front: the 3D reference point is folded away.
    const reference = within(panel).getByText('Reference grid point: not set').closest('details')!
    expect(reference).not.toHaveAttribute('open')
    await userEvent.click(within(panel).getByText('Reference grid point: not set'))
    expect(reference).toHaveAttribute('open')
    await userEvent.type(within(panel).getByLabelText('Grid label'), 'A/1')
    expect(within(panel).getByText('Not set')).toBeInTheDocument()

    await userEvent.click(within(panel).getByRole('button', { name: 'Pick on the drawing' }))
    expect(screen.getByText(/reference grid intersection/)).toBeInTheDocument()
    await waitFor(() => expect(container.querySelector('.page-layer')).not.toBeNull())
    fireEvent.click(container.querySelector('.page-layer')!, { clientX: 40, clientY: 400 })
    expect(await within(screen.getByRole('tabpanel')).findByText(/Picked \(not saved yet\)/)).toBeInTheDocument()

    await userEvent.click(within(screen.getByRole('tabpanel')).getByRole('button', { name: 'Save level' }))
    expect(await screen.findByText('Level saved')).toBeInTheDocument()
    const saved = mockDrawings.sets[0]!.pages[0]!
    expect(saved.level_label).toBe('Level 2')
    expect(saved.elevation_mm).toBe('4267.2')
    expect(saved.reference_point).not.toBeNull()
    expect(container.querySelector('.point-marker text')).toHaveTextContent('A/1')
    expect(within(screen.getByRole('tabpanel')).getByText('Reference grid point: A/1')).toBeInTheDocument()
  })

  it('takes the reference point from a grid intersection found on the plan', async () => {
    const { project, page } = await addedPage()
    const { container } = renderApp(`/projects/${project.id}/pages/${page.id}?tab=level`)
    const panel = await screen.findByRole('tabpanel')
    await userEvent.selectOptions(within(panel).getByLabelText('Or choose a grid intersection'), 'A/1')
    expect(within(panel).getByText(/Picked \(not saved yet\) on grid A\/1/)).toBeInTheDocument()
    expect(within(panel).getByLabelText('Grid label')).toHaveValue('A/1')
    await userEvent.click(within(panel).getByRole('button', { name: 'Save level' }))
    expect(await screen.findByText('Level saved')).toBeInTheDocument()
    const saved = mockDrawings.sets[0]!.pages[0]!
    expect([saved.reference_point, saved.reference_label]).toEqual([[150, 95], 'A/1'])
    expect(container.querySelector('.point-marker text')).toHaveTextContent('A/1')
  })

  it('snaps a click near a grid intersection onto it', async () => {
    const { project, page } = await addedPage()
    const { container } = renderApp(`/projects/${project.id}/pages/${page.id}?tab=level`)
    const panel = await screen.findByRole('tabpanel')
    await userEvent.click(within(panel).getByRole('button', { name: 'Pick on the drawing' }))
    expect(screen.getByText(/it snaps to the nearest one/)).toBeInTheDocument()
    await waitFor(() => expect(container.querySelector('.page-layer')).not.toBeNull())
    // At the 10% zoom used in tests, (16, 160) on screen is (160, 84) pt: 15 pt from A/1.
    fireEvent.click(container.querySelector('.page-layer')!, { clientX: 16, clientY: 160 })
    expect(await within(screen.getByRole('tabpanel')).findByText(/on grid A\/1 at 150, 95 pt/)).toBeInTheDocument()
    expect(within(screen.getByRole('tabpanel')).getByLabelText('Grid label')).toHaveValue('A/1')
  })

  it('draws the grid lines and can hide them', async () => {
    const { project, page } = await addedPage()
    const { container } = renderApp(`/projects/${project.id}/pages/${page.id}`)
    const toggle = within(await screen.findByRole('group', { name: 'Show on the drawing' })).getByRole('checkbox', { name: 'Grids' })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Fit plan' })).toBeInTheDocument()) // zoom to the grids
    await waitFor(() => expect(container.querySelectorAll('.grid-overlay line:not(.grid-overlay__hit)')).toHaveLength(2))
    expect(container.querySelector('.grid-overlay [data-drawn="false"] title')).toHaveTextContent(/Grid A \(only a stub is drawn/)
    // A dimension printed from grid 1 gives a reference line at its other end: hidden until asked
    // for, then drawn apart from the grids and named only on hover.
    expect(container.querySelector('.grid-overlay [data-reference="true"]')).toBeNull()
    await userEvent.click(await showOption(/Dimension lines \(1\)/))
    expect(container.querySelector('.grid-overlay [data-reference="true"] title')).toHaveTextContent(
      /Reference line DIM-X1: 3'-0" from grid 1 \(a printed dimension's end, not a grid\)/,
    )
    expect(container.querySelector('.grid-overlay [data-reference="true"] text')).toBeNull()
    await userEvent.click(toggle) // grids off: the reference line stays on its own
    expect(container.querySelectorAll('.grid-overlay line:not(.grid-overlay__hit)')).toHaveLength(1)
    await userEvent.click(await showOption(/Dimension lines \(1\)/))
    expect(container.querySelector('.grid-overlay')).toBeNull()
  })

  it('fills the level in from the drawings for the person to save', async () => {
    const { project, page } = await addedPage()
    renderApp(`/projects/${project.id}/pages/${page.id}?tab=level`)
    const proposal = await screen.findByRole('note', { name: 'Proposed from the drawings' })
    expect(within(proposal).getByText(/LEVEL 2 · 14'-0" · reference A\/1/)).toBeInTheDocument()
    expect(within(proposal).getByText(/Elevation from page 9: 2ND TOS 14' - 0"/)).toBeInTheDocument()
    await userEvent.click(within(proposal).getByRole('button', { name: 'Use these' }))
    const panel = screen.getByRole('tabpanel')
    expect(within(panel).getByLabelText('Level')).toHaveValue('LEVEL 2')
    expect(within(panel).getByLabelText('Elevation (top of steel)')).toHaveValue("14'-0\"")
    expect(within(panel).getByLabelText('Grid label')).toHaveValue('A/1')
    expect(mockDrawings.sets[0]!.pages[0]!.elevation_mm).toBeNull() // nothing saved yet
    // Filled in, not saved: the box says so instead of offering the same values again.
    expect(within(proposal).queryByRole('button', { name: 'Use these' })).toBeNull()
    expect(proposal).toHaveTextContent('Filled in below: choose Save level to keep them.')
    await userEvent.click(within(panel).getByRole('button', { name: 'Save level' }))
    expect(await screen.findByText('Level saved')).toBeInTheDocument()
    expect(mockDrawings.sets[0]!.pages[0]!.reference_point).toEqual([150, 95])
    expect(await within(proposal).findByText('Already applied')).toBeInTheDocument()

    // Changing a value away from the drawings offers them again.
    await userEvent.clear(within(panel).getByLabelText('Level'))
    await userEvent.type(within(panel).getByLabelText('Level'), 'MEZZANINE')
    expect(within(proposal).getByRole('button', { name: 'Use these' })).toBeInTheDocument()
  })

  it('says what is still needed when the drawings give only part of the set-up', async () => {
    const { project, page } = await addedPage()
    mockDrawings.noElevationProposed(page.id) // as on Structures p.20: no elevation marked
    renderApp(`/projects/${project.id}/pages/${page.id}?tab=level`)
    const proposal = await screen.findByRole('note', { name: 'Proposed from the drawings' })
    await userEvent.click(within(proposal).getByRole('button', { name: 'Use these' }))
    await userEvent.click(within(screen.getByRole('tabpanel')).getByRole('button', { name: 'Save level' }))
    expect(await within(proposal).findByText('Already applied')).toBeInTheDocument()
    expect(proposal).toHaveTextContent('Still needed: the elevation. The drawings don’t give it: type it below.')
  })

  it('asks nothing of a sheet that is not a plan', async () => {
    const { project, page } = await addedPage()
    mockDrawings.sheetKind(page.id, 'elevation') // as on Structures p.21 (braced frames)
    renderApp(`/projects/${project.id}/wireframe`)
    const row = (await screen.findByRole('link', { name: /Page 1 · GA.pdf/ })).closest('tr')!
    expect(row).toHaveTextContent('Nothing: elevation sheet, its members are not placed in 3D')
    expect(screen.queryByText('Every page is set up')).toBeInTheDocument()
  })

  it('tells the Level tab of a sheet that is not a plan that nothing is needed', async () => {
    const { project, page } = await addedPage()
    mockDrawings.sheetKind(page.id, 'elevation')
    renderApp(`/projects/${project.id}/pages/${page.id}?tab=level`)
    expect(await screen.findByText(/This is not a plan \(elevation sheet\): it needs no level set-up/)).toBeInTheDocument()
    expect(screen.queryByRole('note', { name: 'Proposed from the drawings' })).toBeNull()
  })

  it('applies the proposed levels from the wireframe page', async () => {
    const { project } = await addedPage()
    renderApp(`/projects/${project.id}/wireframe`)
    const card = await screen.findByRole('region', { name: 'Proposed from the drawings' })
    const row = within(card).getByRole('row', { name: /Page 1/ })
    expect(within(row).getByText('2ND TOS 14\' - 0"', { exact: false })).toBeInTheDocument()
    await userEvent.click(within(card).getByRole('button', { name: 'Apply to 1 page' }))
    expect(await screen.findByText('Levels set from the drawings')).toBeInTheDocument()
    expect(mockDrawings.sets[0]!.pages[0]!.elevation_mm).toBe('4267.2')
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Proposed from the drawings' })).queryByRole('button', { name: /Apply to/ })).toBeNull())
  })

  it('keeps an elevation a person saved, replacing it only when asked', async () => {
    // PTC, 20 Nov 2026: 0'-0" saved on the foundation plans, then "Apply to 10 pages" put the
    // drawings' 100'-0" back, and the table showed only the drawings' value.
    const { project } = await addedPage()
    Object.assign(mockDrawings.sets[0]!.pages[0]!, {
      level_label: 'LEVEL 2',
      elevation_mm: '0.0',
      elevation_display: '0"',
      reference_point: [150, 95],
      reference_label: 'A/1',
    })
    renderApp(`/projects/${project.id}/wireframe`)
    const card = await screen.findByRole('region', { name: 'Proposed from the drawings' })
    const row = within(card).getByRole('row', { name: /Page 1/ })
    expect(within(row).getByText(/0'-0" saved/)).toBeInTheDocument()
    expect(within(row).getByText(/Drawings say 14'-0"/)).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: /Apply to/ })).toBeNull() // nothing blank to fill
    await userEvent.click(within(row).getByRole('button', { name: 'Replace page 1 with the drawings' }))
    await waitFor(() => expect(mockDrawings.sets[0]!.pages[0]!.elevation_mm).toBe('4267.2'))
  })

  it('marks a row up to date when the page has its level, elevation and reference point', async () => {
    const { project } = await addedPage()
    Object.assign(mockDrawings.sets[0]!.pages[0]!, {
      level_label: 'LEVEL 2',
      elevation_mm: '4267.2',
      elevation_display: `14'-0"`,
      reference_point: [150, 95],
      reference_label: 'A/1',
    })
    renderApp(`/projects/${project.id}/wireframe`)
    const card = await screen.findByRole('region', { name: 'Proposed from the drawings' })
    const row = within(card).getByRole('row', { name: /Page 1/ })
    expect(within(row).getByText('Up to date')).toBeInTheDocument()
    expect(within(row).queryByText('Set')).toBeNull()
    expect(within(row).queryByRole('button')).toBeNull()
  })

  it('says a row needs the elevation when neither the drawings nor the page have one', async () => {
    const { project, page } = await addedPage()
    mockDrawings.noElevationProposed(page.id)
    Object.assign(mockDrawings.sets[0]!.pages[0]!, {
      level_label: 'LEVEL 2',
      elevation_mm: null,
      reference_point: [150, 95],
      reference_label: 'A/1',
    })
    renderApp(`/projects/${project.id}/wireframe`)
    const card = await screen.findByRole('region', { name: 'Proposed from the drawings' })
    const row = within(card).getByRole('row', { name: /Page 1/ })
    expect(within(row).getByText('Needs elevation')).toBeInTheDocument()
    expect(within(row).queryByText('Up to date')).toBeNull()
    expect(within(row).queryByRole('button')).toBeNull()
  })

  it('explains a bad elevation', async () => {
    const { project, page } = await addedPage()
    renderApp(`/projects/${project.id}/pages/${page.id}?tab=level`)
    const panel = await screen.findByRole('tabpanel')
    await userEvent.type(within(panel).getByLabelText('Elevation (top of steel)'), 'high')
    await userEvent.click(within(panel).getByRole('button', { name: 'Save level' }))
    expect(await within(panel).findByText(/feet and inches/)).toBeInTheDocument()
  })
})

describe('Project grids', () => {
  const card = () => screen.getByRole('region', { name: 'Grids' })

  it('fills the grid table from the drawings and flags lines the plans disagree on', async () => {
    const { project } = await addedPage()
    renderApp(`/projects/${project.id}/wireframe`)
    await screen.findByRole('region', { name: 'Grids' })
    expect(await within(card()).findByText(/No grid table yet/)).toBeInTheDocument()
    await userEvent.click(within(card()).getByRole('button', { name: 'Fill from the drawings' }))
    expect(await screen.findByText(/Grids from the drawings: 3 added/)).toBeInTheDocument()
    const table = await within(card()).findByRole('table', { name: 'The project’s grid lines' })
    const row = within(table).getByRole('row', { name: /^2 / })
    expect(within(row).getAllByText('30\'-0"')).toHaveLength(2) // from the origin, and from grid 1
    expect(within(row).getByText('⚠ 1 of 2 agree')).toBeInTheDocument()
    // Listed above the table as a conflict, with the way to resolve it.
    const conflicts = within(card()).getByRole('region', { name: 'Grid conflicts' })
    expect(within(conflicts).getByRole('button', { name: '1 of 2 plans agree on where it is' })).toBeInTheDocument()
    await userEvent.click(within(conflicts).getByRole('button', { name: 'Edit 2' }))
    expect(await screen.findByRole('dialog', { name: 'Grid 2' })).toBeInTheDocument()
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Grid 2' })).getByRole('button', { name: 'Cancel' }))
    expect(within(card()).getByRole('button', { name: 'Refresh from the drawings' })).toBeInTheDocument()
  })

  it('opens where a grid comes from out of its conflict, to take the position a plan gives', async () => {
    const { project } = await addedPage()
    renderApp(`/projects/${project.id}/wireframe`)
    await userEvent.click(await within(await screen.findByRole('region', { name: 'Grids' })).findByRole('button', { name: 'Fill from the drawings' }))
    const conflicts = await within(card()).findByRole('region', { name: 'Grid conflicts' })
    // The message itself is the way in, so there is no second link beside it.
    expect(within(conflicts).queryByRole('button', { name: 'Where 2 comes from' })).not.toBeInTheDocument()
    await userEvent.click(within(conflicts).getByRole('button', { name: '1 of 2 plans agree on where it is' }))
    const dialog = await screen.findByRole('dialog', { name: 'Where grid 2 comes from' })
    // One plan agrees with the table and one does not.
    expect(await within(dialog).findAllByText('Yes')).toHaveLength(1)
    await userEvent.click(within(dialog).getByRole('button', { name: `Use p.2's position for grid 2: 36'-8"` }))
    expect(await within(dialog).findByText(/In the table: 36'-8"/)).toBeInTheDocument()
    // Not Escape: that goes to the toast saying the grid was set, which sits above the dialog.
    await userEvent.click(within(dialog).getByText('Close'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    const row = within(await within(card()).findByRole('table', { name: 'The project’s grid lines' })).getByRole('row', { name: /^2 / })
    expect(within(row).getAllByText('36\'-8"').length).toBeGreaterThan(0)
    expect(within(row).getByRole('checkbox', { name: 'Lock grid 2' })).toBeChecked()
    // Taking a plan's position locks the line, so there is nothing left to check
    await waitFor(() => expect(within(card()).queryByRole('region', { name: 'Grid conflicts' })).not.toBeInTheDocument())
  })

  it('leaves a grid out of the conflicts while it is locked or hidden', async () => {
    const { project } = await addedPage()
    renderApp(`/projects/${project.id}/wireframe`)
    await userEvent.click(await within(await screen.findByRole('region', { name: 'Grids' })).findByRole('button', { name: 'Fill from the drawings' }))
    const table = await within(card()).findByRole('table', { name: 'The project’s grid lines' })
    const conflict = () => within(card()).queryByRole('region', { name: 'Grid conflicts' })
    expect(conflict()).toBeInTheDocument()
    for (const name of ['Lock grid 2', 'Hide grid 2']) {
      await userEvent.click(within(table).getByRole('checkbox', { name }))
      await waitFor(() => expect(conflict()).not.toBeInTheDocument())
      await userEvent.click(within(table).getByRole('checkbox', { name }))
      await waitFor(() => expect(conflict()).toBeInTheDocument())
    }
  })

  it('folds the grid conflicts away behind their count, and remembers it', async () => {
    const { project } = await addedPage()
    renderApp(`/projects/${project.id}/wireframe`)
    await userEvent.click(await within(await screen.findByRole('region', { name: 'Grids' })).findByRole('button', { name: 'Fill from the drawings' }))
    const conflicts = await within(card()).findByRole('region', { name: 'Grid conflicts' })
    expect(within(conflicts).getByRole('button', { name: /1 of 2 plans agree/ })).toBeInTheDocument()
    await userEvent.click(within(conflicts).getByRole('button', { name: /Hide conflicts/ }))
    expect(within(conflicts).queryByRole('button', { name: /1 of 2 plans agree/ })).not.toBeInTheDocument()
    expect(within(conflicts).getByText('1 grid conflict')).toBeInTheDocument()
    expect(localStorage.getItem(`steelo.grid-conflicts-shown.${project.id}`)).toBe('0')
    await userEvent.click(within(conflicts).getByRole('button', { name: /Show conflicts/ }))
    expect(within(conflicts).getByRole('button', { name: /1 of 2 plans agree/ })).toBeInTheDocument()
  })

  it('folds the grid table away behind a summary, and remembers it', async () => {
    const { project } = await addedPage()
    renderApp(`/projects/${project.id}/wireframe`)
    await screen.findByRole('region', { name: 'Grids' })
    await userEvent.click(await within(card()).findByRole('button', { name: 'Fill from the drawings' }))
    await within(card()).findByRole('table', { name: 'The project’s grid lines' })
    expect(within(card()).getByText('3 grid lines')).toBeInTheDocument()
    await userEvent.click(within(card()).getByRole('button', { name: 'Hide table' }))
    expect(within(card()).queryByRole('table', { name: 'The project’s grid lines' })).not.toBeInTheDocument()
    expect(localStorage.getItem(`steelo.grids-table-shown.${project.id}`)).toBe('0')
    await userEvent.click(within(card()).getByRole('button', { name: 'Show table' }))
    expect(within(card()).getByRole('table', { name: 'The project’s grid lines' })).toBeInTheDocument()
  })

  describe('shortcut', () => {
    const tableName = 'The project’s grid lines'

    /** A project whose grid table is filled, with the person having folded it away. */
    async function projectWithFoldedGrids() {
      const { project, page } = await addedPage()
      await call('POST', `/projects/${project.id}/grids/fill/`)
      localStorage.setItem(`steelo.grids-table-shown.${project.id}`, '0')
      return { project, page }
    }

    it('opens the wireframe at the grid table, unfolded, from a #grids link', async () => {
      const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
      const { project } = await projectWithFoldedGrids()
      renderApp(`/projects/${project.id}/wireframe#grids`)
      expect(await within(await screen.findByRole('region', { name: 'Grids' })).findByRole('table', { name: tableName })).toBeInTheDocument()
      await waitFor(() => expect(scroll.mock.contexts.some((el) => (el as Element).id === 'grids')).toBe(true))
      // The person's own choice to fold it is not overwritten.
      expect(localStorage.getItem(`steelo.grids-table-shown.${project.id}`)).toBe('0')
      scroll.mockRestore()
    })

    it('has a jump bar whose Grids link unfolds and scrolls to the table, every time', async () => {
      const scroll = vi.spyOn(Element.prototype, 'scrollIntoView')
      const { project } = await projectWithFoldedGrids()
      renderApp(`/projects/${project.id}/wireframe`)
      await screen.findByRole('region', { name: 'Grids' })
      expect(within(card()).queryByRole('table', { name: tableName })).not.toBeInTheDocument()
      const jump = within(screen.getByRole('navigation', { name: 'On this page' }))
      expect(jump.getByRole('link', { name: 'Level set-up' })).toHaveAttribute('href', `/projects/${project.id}/wireframe#wf-setup`)
      await userEvent.click(jump.getByRole('link', { name: 'Grids' }))
      expect(await within(card()).findByRole('table', { name: tableName })).toBeInTheDocument()
      await waitFor(() => expect(scroll.mock.contexts.filter((el) => (el as Element).id === 'grids')).toHaveLength(1))
      // Folded again by hand, the same link brings it back.
      await userEvent.click(within(card()).getByRole('button', { name: 'Hide table' }))
      await userEvent.click(jump.getByRole('link', { name: 'Grids' }))
      expect(await within(card()).findByRole('table', { name: tableName })).toBeInTheDocument()
      await waitFor(() => expect(scroll.mock.contexts.filter((el) => (el as Element).id === 'grids')).toHaveLength(2))
      scroll.mockRestore()
    })

    it('is offered from a page’s Level tab (no longer from the project page: team, 10 Dec 2026)', async () => {
      const { project, page } = await addedPage()
      const grids = `/projects/${project.id}/wireframe#grids`
      renderApp(`/projects/${project.id}/pages/${page.id}?tab=level`)
      expect(await screen.findByRole('link', { name: 'Grid table' })).toHaveAttribute('href', grids)
    })
  })

  it('corrects, adds, hides and deletes grid lines', async () => {
    const { project } = await addedPage()
    renderApp(`/projects/${project.id}/wireframe`)
    await userEvent.click(await within(await screen.findByRole('region', { name: 'Grids' })).findByRole('button', { name: 'Fill from the drawings' }))
    await within(card()).findByRole('table')
    expect(within(card()).getByRole('checkbox', { name: 'Lock grid 2' })).not.toBeChecked()

    await userEvent.click(within(card()).getByRole('button', { name: 'Edit grid 2' }))
    let dialog = await screen.findByRole('dialog', { name: 'Grid 2' })
    await userEvent.clear(within(dialog).getByLabelText('From the origin'))
    await userEvent.type(within(dialog).getByLabelText('From the origin'), 'far')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText(/Use feet and inches/)).toBeInTheDocument()
    await userEvent.clear(within(dialog).getByLabelText('From the origin'))
    await userEvent.type(within(dialog).getByLabelText('From the origin'), "31'-6\"")
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    const row = within(card()).getByRole('row', { name: /^2 / })
    // From the origin, and the spacing from grid 1 (at the origin): both 31'-6".
    await waitFor(() => expect(within(row).getAllByText("31'-6\"")).toHaveLength(2))
    expect(within(row).getByText('You')).toBeInTheDocument()
    // A line a person corrects is locked, so a refresh or a grids file leaves it alone.
    await waitFor(() => expect(within(card()).getByRole('checkbox', { name: 'Lock grid 2' })).toBeChecked())

    // A fractional position reads the same in both columns, not rounded to the inch in the spacing.
    await userEvent.click(within(card()).getByRole('button', { name: 'Edit grid 2' }))
    dialog = await screen.findByRole('dialog', { name: 'Grid 2' })
    await userEvent.clear(within(dialog).getByLabelText('From the origin'))
    await userEvent.type(within(dialog).getByLabelText('From the origin'), "19'-1 1/2\"")
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(within(within(card()).getByRole('row', { name: /^2 / })).getAllByText("19'-1 1/2\"")).toHaveLength(2))

    await userEvent.click(within(card()).getByRole('button', { name: 'Add grid' }))
    dialog = await screen.findByRole('dialog', { name: 'Add a grid' })
    await userEvent.type(within(dialog).getByLabelText('Label'), 'B')
    await userEvent.selectOptions(within(dialog).getByLabelText('Direction'), 'y')
    await userEvent.type(within(dialog).getByLabelText('From the origin'), "-12'-6\"")
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add grid' }))
    expect(await within(card()).findByRole('row', { name: /^B Along Y -12'-6"/ })).toBeInTheDocument()

    await userEvent.click(within(card()).getByRole('checkbox', { name: 'Hide grid A' }))
    await waitFor(() => expect(within(card()).getByRole('checkbox', { name: 'Hide grid A' })).toBeChecked())
    await userEvent.click(within(card()).getByRole('button', { name: 'Delete grid B' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Delete grid B?' })).getByRole('button', { name: 'Delete grid' }))
    await waitFor(() => expect(within(card()).queryByRole('row', { name: /^B / })).toBeNull())
  })

  describe('measuring a grid from another grid', () => {
    async function openTable() {
      const { project } = await addedPage()
      const { queryClient } = renderApp(`/projects/${project.id}/wireframe`)
      await userEvent.click(await within(await screen.findByRole('region', { name: 'Grids' })).findByRole('button', { name: 'Fill from the drawings' }))
      await within(card()).findByRole('table')
      return { project, queryClient }
    }
    /** The id of the table's grid ``label`` (along X). */
    async function idOf(project: { id: string }, label: string): Promise<string> {
      const rows = (await call('GET', `/projects/${project.id}/grids/`)) as { id: string; label: string; direction: string }[]
      return rows.find((g) => g.label === label && g.direction === 'x')!.id
    }
    /** The bodies of the saves sent to the grid table from here on. */
    function recordSaves() {
      const bodies: Record<string, unknown>[] = []
      server.use(
        http.patch('*/api/v1/projects/:id/grids/:grid/', async ({ request }) => {
          bodies.push((await request.clone().json()) as Record<string, unknown>)
        }),
        http.post('*/api/v1/projects/:id/grids/', async ({ request }) => {
          bodies.push((await request.clone().json()) as Record<string, unknown>)
        }),
      )
      return bodies
    }
    /** The row of grid ``label``: its direction, position from the origin, spacing and what it is measured from. */
    const rowOf = (label: string) =>
      within(within(card()).getByRole('row', { name: new RegExp(`^${label} `) }))
        .getAllByRole('cell')
        .slice(0, 4)
        .map((c) => c.textContent)
    /** Adds grid ``label`` (along X) lying ``distance`` past ``reference``. */
    async function addMeasured(label: string, reference: string, distance: string) {
      await userEvent.click(within(card()).getByRole('button', { name: 'Add grid' }))
      const add = await screen.findByRole('dialog', { name: 'Add a grid' })
      await userEvent.type(within(add).getByLabelText('Label'), label)
      await userEvent.click(within(add).getByRole('button', { name: 'Another grid' }))
      await userEvent.selectOptions(within(add).getByLabelText('Reference grid'), reference)
      await userEvent.type(within(add).getByLabelText('Distance from the reference grid'), distance)
      await userEvent.click(within(add).getByRole('button', { name: 'Add grid' }))
      await within(card()).findByRole('row', { name: new RegExp(`^${label} Along X`) })
    }
    async function openEdit() {
      await openTable()
      await userEvent.click(within(card()).getByRole('button', { name: 'Edit grid 2' }))
      return screen.findByRole('dialog', { name: 'Grid 2' })
    }

    it('works out the position from the reference grid, the distance and the side', async () => {
      const dialog = await openEdit()
      await userEvent.click(within(dialog).getByRole('button', { name: 'Another grid' }))
      // the grid nearest to where this one is, with the distance that now separates them
      expect(within(dialog).getByLabelText('Reference grid')).toHaveValue('1')
      expect(within(dialog).getByLabelText('Distance from the reference grid')).toHaveValue(`30'-0"`)
      expect(within(dialog).queryByLabelText('From the origin')).toBeNull()

      await userEvent.clear(within(dialog).getByLabelText('Distance from the reference grid'))
      await userEvent.type(within(dialog).getByLabelText('Distance from the reference grid'), "25'-0\"")
      expect(within(dialog).getByRole('status')).toHaveTextContent(`From the origin: 25'-0"`)
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      const row = within(card()).getByRole('row', { name: /^2 / })
      await waitFor(() => expect(within(row).getAllByText("25'-0\"")).toHaveLength(2))
      await waitFor(() => expect(within(card()).getByRole('checkbox', { name: 'Lock grid 2' })).toBeChecked())
    })

    it('measures a new grid to the other side of its reference', async () => {
      await openTable()
      await userEvent.click(within(card()).getByRole('button', { name: 'Add grid' }))
      const add = await screen.findByRole('dialog', { name: 'Add a grid' })
      await userEvent.type(within(add).getByLabelText('Label'), 'B')
      await userEvent.selectOptions(within(add).getByLabelText('Direction'), 'y')
      await userEvent.click(within(add).getByRole('button', { name: 'Another grid' }))
      await userEvent.selectOptions(within(add).getByLabelText('Reference grid'), 'A')
      await userEvent.type(within(add).getByLabelText('Distance from the reference grid'), "12'-6\"")
      await userEvent.click(within(add).getByRole('button', { name: /^- .*Below/ }))
      expect(within(add).getByRole('status')).toHaveTextContent(`From the origin: -12'-6"`)
      await userEvent.click(within(add).getByRole('button', { name: 'Add grid' }))
      expect(await within(card()).findByRole('row', { name: /^B Along Y -12'-6"/ })).toBeInTheDocument()
    })

    it('saves a position past 1000 feet from the origin', async () => {
      await openTable()
      await userEvent.click(within(card()).getByRole('button', { name: 'Add grid' }))
      const add = await screen.findByRole('dialog', { name: 'Add a grid' })
      await userEvent.type(within(add).getByLabelText('Label'), '9')
      await userEvent.type(within(add).getByLabelText('From the origin'), "1408'-11 1/16\"")
      await userEvent.click(within(add).getByRole('button', { name: 'Add grid' }))
      expect(await within(card()).findByRole('row', { name: /^9 Along X 1408'-11 1\/16"/ })).toBeInTheDocument()

      await userEvent.click(within(card()).getByRole('button', { name: 'Edit grid 2' }))
      const dialog = await screen.findByRole('dialog', { name: 'Grid 2' })
      await userEvent.click(within(dialog).getByRole('button', { name: 'Another grid' }))
      await userEvent.selectOptions(within(dialog).getByLabelText('Reference grid'), '9')
      await userEvent.clear(within(dialog).getByLabelText('Distance from the reference grid'))
      await userEvent.type(within(dialog).getByLabelText('Distance from the reference grid'), "1'-2\"")
      await userEvent.click(within(dialog).getByRole('button', { name: /^- / }))
      expect(within(dialog).getByRole('status')).toHaveTextContent(`From the origin: 1407'-9 1/16"`)
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(within(within(card()).getByRole('row', { name: /^2 / })).getAllByText("1407'-9 1/16\"").length).toBeGreaterThan(0)
    })

    async function addGrid(label: string, position: string) {
      await userEvent.click(within(card()).getByRole('button', { name: 'Add grid' }))
      const add = await screen.findByRole('dialog', { name: 'Add a grid' })
      await userEvent.type(within(add).getByLabelText('Label'), label)
      await userEvent.type(within(add).getByLabelText('From the origin'), position)
      await userEvent.click(within(add).getByRole('button', { name: 'Add grid' }))
      await within(card()).findByRole('row', { name: new RegExp(`^${label} Along X`) })
    }
    /** Edits grid ``label`` to lie ``distance`` past ``reference``; the body its save sent. */
    async function measureGrid(label: string, reference: string, distance: string) {
      let sent: { position?: string; reference?: string; distance?: string; locked?: boolean } | null = null
      server.use(
        http.patch('*/api/v1/projects/:id/grids/:grid/', async ({ request }) => {
          sent = (await request.clone().json()) as { position?: string; reference?: string; distance?: string; locked?: boolean }
        }),
      )
      await userEvent.click(within(card()).getByRole('button', { name: `Edit grid ${label}` }))
      const dialog = await screen.findByRole('dialog', { name: `Grid ${label}` })
      await userEvent.click(within(dialog).getByRole('button', { name: 'Another grid' }))
      await userEvent.selectOptions(within(dialog).getByLabelText('Reference grid'), reference)
      await userEvent.clear(within(dialog).getByLabelText('Distance from the reference grid'))
      await userEvent.type(within(dialog).getByLabelText('Distance from the reference grid'), distance)
      await userEvent.click(within(dialog).getByRole('button', { name: /^\+ / }))
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      return sent
    }

    it('sends the grid it is measured from and the exact distance, not a position rounded to 1/16"', async () => {
      const { project } = await openTable()
      // a grid the drawings placed off the 1/16" steps
      await addGrid('S', '9150.5 mm')
      expect(await measureGrid('2', 'S', "1'-0\"")).toEqual({ reference: await idOf(project, 'S'), distance: '304.8 mm' })
      // locking it is the backend's, on a real change
      await waitFor(() => expect(within(card()).getByRole('checkbox', { name: 'Lock grid 2' })).toBeChecked())
    })

    it('moves a grid by less than the 1/16" the table shows, though both positions read the same', async () => {
      const { project } = await openTable()
      await addGrid('S', '9150 mm')
      // T is 1'-2 1/16" past S (356.5 mm), and 1'-2" past S (9505.6 mm) reads as 31'-2 1/4", as T does
      await addGrid('T', '9506.5 mm')
      expect(await measureGrid('T', 'S', `1'-2"`)).toEqual({ reference: await idOf(project, 'S'), distance: '355.6 mm' })
      await waitFor(() => expect(within(card()).getByRole('checkbox', { name: 'Lock grid T' })).toBeChecked())
    })

    it('leaves a grid where it is when the distance filled in is not changed', async () => {
      await openTable()
      await addGrid('S', '9150 mm')
      await addGrid('T', '9506.5 mm')
      await userEvent.click(within(card()).getByRole('button', { name: 'Edit grid T' }))
      const dialog = await screen.findByRole('dialog', { name: 'Grid T' })
      await userEvent.click(within(dialog).getByRole('button', { name: 'Another grid' }))
      expect(within(dialog).getByLabelText('Distance from the reference grid')).toHaveValue(`1'-2 1/16"`)
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(within(card()).getByRole('checkbox', { name: 'Lock grid T' })).not.toBeChecked()
    })

    it('asks for the reference grid and a readable distance before saving', async () => {
      const dialog = await openEdit()
      await userEvent.click(within(dialog).getByRole('button', { name: 'Another grid' }))
      await userEvent.selectOptions(within(dialog).getByLabelText('Reference grid'), '')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      expect(await within(dialog).findByText('Choose the grid to measure from.')).toBeInTheDocument()

      await userEvent.selectOptions(within(dialog).getByLabelText('Reference grid'), '1')
      await userEvent.clear(within(dialog).getByLabelText('Distance from the reference grid'))
      await userEvent.type(within(dialog).getByLabelText('Distance from the reference grid'), 'far')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      expect(await within(dialog).findByText(/Use feet and inches, like/)).toBeInTheDocument()
      expect(screen.getByRole('dialog', { name: 'Grid 2' })).toBeInTheDocument()
    })

    it('keeps the position when it goes back to the origin, and does not lock a grid left as it was', async () => {
      const dialog = await openEdit()
      await userEvent.click(within(dialog).getByRole('button', { name: 'Another grid' }))
      await userEvent.clear(within(dialog).getByLabelText('Distance from the reference grid'))
      await userEvent.type(within(dialog).getByLabelText('Distance from the reference grid'), "10'-0\"")
      await userEvent.click(within(dialog).getByRole('button', { name: 'The origin' }))
      expect(within(dialog).getByLabelText('From the origin')).toHaveValue(`10'-0"`)

      await userEvent.click(within(dialog).getByRole('button', { name: 'Another grid' }))
      await userEvent.clear(within(dialog).getByLabelText('Distance from the reference grid'))
      await userEvent.type(within(dialog).getByLabelText('Distance from the reference grid'), "30'-0\"")
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(within(card()).getByRole('checkbox', { name: 'Lock grid 2' })).not.toBeChecked()
    })

    it('adds a grid measured from another, and says which grid it is measured from', async () => {
      const { project } = await openTable()
      const saves = recordSaves()
      await addMeasured('C', '2', `10'-0"`)
      expect(saves).toEqual([{ label: 'C', direction: 'x', reference: await idOf(project, '2'), distance: '3048.0 mm', angle_deg: null }])
      // measured from a grid, so no position: the backend places it, and the grids measured from it follow
      expect(saves[0]).not.toHaveProperty('position')
      expect(rowOf('C')).toEqual(['Along X', `40'-0"`, `10'-0"`, `10'-0" from 2`])
      // a grid placed from the origin is measured from none
      expect(rowOf('2')[3]).toBe('—')
    })

    it('moves the grids measured from a grid along with it, each keeping its distance', async () => {
      await openTable()
      await addMeasured('C', '2', `10'-0"`)
      await measureGrid('2', '1', `25'-0"`)
      // 2 is 25'-0" from 1 now, so C (10'-0" past 2) is at 35'-0" and still 10'-0" from 2
      await waitFor(() => expect(rowOf('2').slice(1, 3)).toEqual([`25'-0"`, `25'-0"`]))
      expect(rowOf('C')).toEqual(['Along X', `35'-0"`, `10'-0"`, `10'-0" from 2`])
      expect(within(card()).getByRole('checkbox', { name: 'Lock grid C' })).toBeChecked()
    })

    it('opens a grid measured from another with its reference, distance and side filled in', async () => {
      await openTable()
      await addMeasured('C', '2', `10'-0"`)
      const saves = recordSaves()
      await userEvent.click(within(card()).getByRole('button', { name: 'Edit grid C' }))
      const dialog = await screen.findByRole('dialog', { name: 'Grid C' })
      expect(within(dialog).getByRole('button', { name: 'Another grid' })).toHaveAttribute('aria-pressed', 'true')
      expect(within(dialog).getByLabelText('Reference grid')).toHaveValue('2')
      expect(within(dialog).getByLabelText('Distance from the reference grid')).toHaveValue(`10'-0"`)
      expect(within(dialog).getByRole('button', { name: /^\+ / })).toHaveAttribute('aria-pressed', 'true')
      // as it was filled in, the save has nothing to change, and the grid is not locked
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(saves).toEqual([{}])
      expect(within(card()).getByRole('checkbox', { name: 'Lock grid C' })).not.toBeChecked()
    })

    it('opens a grid measured to the - side of its reference on that side', async () => {
      await openTable()
      await userEvent.click(within(card()).getByRole('button', { name: 'Add grid' }))
      const add = await screen.findByRole('dialog', { name: 'Add a grid' })
      await userEvent.type(within(add).getByLabelText('Label'), 'C')
      await userEvent.click(within(add).getByRole('button', { name: 'Another grid' }))
      await userEvent.selectOptions(within(add).getByLabelText('Reference grid'), '2')
      await userEvent.type(within(add).getByLabelText('Distance from the reference grid'), `5'-0"`)
      await userEvent.click(within(add).getByRole('button', { name: /^- / }))
      await userEvent.click(within(add).getByRole('button', { name: 'Add grid' }))
      await within(card()).findByRole('row', { name: /^C Along X/ })
      expect(rowOf('C')[3]).toBe(`-5'-0" from 2`)

      await userEvent.click(within(card()).getByRole('button', { name: 'Edit grid C' }))
      const dialog = await screen.findByRole('dialog', { name: 'Grid C' })
      expect(within(dialog).getByLabelText('Distance from the reference grid')).toHaveValue(`5'-0"`)
      expect(within(dialog).getByRole('button', { name: /^- / })).toHaveAttribute('aria-pressed', 'true')
    })

    it('measures a grid from none when it is set from the origin, and it stays where it is', async () => {
      await openTable()
      await addMeasured('C', '2', `10'-0"`)
      const saves = recordSaves()
      await userEvent.click(within(card()).getByRole('button', { name: 'Edit grid C' }))
      const dialog = await screen.findByRole('dialog', { name: 'Grid C' })
      await userEvent.click(within(dialog).getByRole('button', { name: 'The origin' }))
      expect(within(dialog).getByLabelText('From the origin')).toHaveValue(`40'-0"`)
      await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      // sent in millimetres, so it is not rounded to the 1/16" the text reads
      expect(saves).toEqual([{ position: '12192.0 mm' }])
      await waitFor(() => expect(rowOf('C')[3]).toBe('—'))
      expect(rowOf('C').slice(0, 2)).toEqual(['Along X', `40'-0"`])
      // it no longer follows grid 2
      await measureGrid('2', '1', `25'-0"`)
      await waitFor(() => expect(rowOf('2')[1]).toBe(`25'-0"`))
      expect(rowOf('C')[1]).toBe(`40'-0"`)
    })

    it('re-links the grids measured from a deleted grid to its own reference, so they stay where they are', async () => {
      await openTable()
      await addMeasured('C', '2', `10'-0"`)
      await userEvent.click(within(card()).getByRole('button', { name: 'Delete grid 2' }))
      await userEvent.click(within(await screen.findByRole('dialog', { name: 'Delete grid 2?' })).getByRole('button', { name: 'Delete grid' }))
      await waitFor(() => expect(within(card()).queryByRole('row', { name: /^2 / })).toBeNull())
      // 2 was measured from none, so C is now measured from none, at 40'-0" as before
      expect(rowOf('C')).toEqual(['Along X', `40'-0"`, `40'-0"`, '—'])
    })
  })

  describe('refreshing what a grid edit reaches', () => {
    it('makes the exports of the drawing pages and of the project out of date, as well as the table', async () => {
      const { project } = await addedPage()
      const { queryClient } = renderApp(`/projects/${project.id}/wireframe`)
      await userEvent.click(await within(await screen.findByRole('region', { name: 'Grids' })).findByRole('button', { name: 'Fill from the drawings' }))
      const table = await within(card()).findByRole('table')
      const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
      await userEvent.click(within(table).getByRole('checkbox', { name: 'Hide grid 2' }))
      await waitFor(() => {
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['project-grids', project.id] })
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['project-tekla', project.id] })
        expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['drawing-page'], predicate: expect.any(Function) }))
      })
    })
  })

  it('does not lock a grid line when it is saved without a change', async () => {
    const { project } = await addedPage()
    renderApp(`/projects/${project.id}/wireframe`)
    await userEvent.click(await within(await screen.findByRole('region', { name: 'Grids' })).findByRole('button', { name: 'Fill from the drawings' }))
    await within(card()).findByRole('table')

    await userEvent.click(within(card()).getByRole('button', { name: 'Edit grid 2' }))
    const dialog = await screen.findByRole('dialog', { name: 'Grid 2' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(within(card()).getByRole('checkbox', { name: 'Lock grid 2' })).not.toBeChecked()
  })

  it('previews a Tekla grids file against the drawings, then puts it in the table', async () => {
    const { project } = await addedPage()
    renderApp(`/projects/${project.id}/wireframe`)
    await screen.findByRole('region', { name: 'Grids' })
    await userEvent.upload(within(card()).getByLabelText('Grids file'), new File(['COORDINATES'], 'grids.txt', { type: 'text/plain' }))
    const dialog = await screen.findByRole('dialog', { name: 'Grids file: grids.txt' })
    expect(within(dialog).getByText(/reference crossing is at the origin/)).toBeInTheDocument()
    expect(within(dialog).getByText(/⚠ 1 more than 6" from where the drawings place them/)).toBeInTheDocument()
    const row = within(dialog).getByRole('row', { name: /^2 / })
    expect(within(row).getByText('⚠ -0\'-10"')).toBeInTheDocument()
    expect(within(within(dialog).getByRole('row', { name: /^3 / })).getByText('Not on the drawings')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Put in the table' }))
    expect(await screen.findByText('Grids from the file put in the table')).toBeInTheDocument()
    const added = await within(card()).findByRole('row', { name: /^3 / })
    expect(within(added).getByText('Grids file')).toBeInTheDocument()
  })

  it('lets viewers look but not change', async () => {
    const { project } = await addedPage()
    mockBackend.startSession('viewer@steelo.test')
    renderApp(`/projects/${project.id}/wireframe`)
    await screen.findByRole('region', { name: 'Grids' })
    expect(within(card()).queryByRole('button', { name: 'Fill from the drawings' })).toBeNull()
  })
})

describe('Column sizes by mark', () => {
  const card = () => screen.getByRole('region', { name: 'Column sizes by mark' })

  it('says the schedule sheet is missing and takes each mark’s section once', async () => {
    const { project } = await addedPage()
    renderApp(`/projects/${project.id}/wireframe`)
    await screen.findByRole('region', { name: 'Column sizes by mark' })
    expect(await within(card()).findByText(/sheet S1\.9, which this project doesn’t have/)).toBeInTheDocument()
    const row = within(card()).getByRole('row', { name: /^C2 95/ })
    await userEvent.type(within(row).getByLabelText('Section for C2'), 'W14')
    await userEvent.click(within(card()).getByRole('button', { name: 'Save sizes' }))
    expect(await within(card()).findByText(/'W14' is not a section/)).toBeInTheDocument()
    await userEvent.clear(within(row).getByLabelText('Section for C2'))
    await userEvent.type(within(row).getByLabelText('Section for C2'), 'hss6x6x3/8')
    await userEvent.click(within(card()).getByRole('button', { name: 'Save sizes' }))
    expect(await screen.findByText(/Column sizes saved: generate the wireframe again/)).toBeInTheDocument()
    expect(within(row).getByLabelText('Section for C2')).toHaveValue('HSS6X6X3/8')
  })

  it('shows a viewer the sizes without inputs', async () => {
    const { project } = await addedPage()
    mockBackend.startSession('viewer@steelo.test')
    renderApp(`/projects/${project.id}/wireframe`)
    await screen.findByRole('region', { name: 'Column sizes by mark' })
    expect(await within(card()).findByRole('row', { name: /^C2 95/ })).toBeInTheDocument()
    expect(within(card()).queryByRole('button', { name: 'Save sizes' })).toBeNull()
  })
})

describe('Wireframe', () => {
  it('shows what each page still needs before it can be placed', async () => {
    const { project, page } = await addedPage()
    renderApp(`/projects/${project.id}/wireframe`)
    const setup = await screen.findByRole('table', { name: /level set-up/ })
    const row = within(setup).getByRole('link', { name: 'Page 1 · GA.pdf' }).closest('tr')!
    expect(within(row).getByText('elevation, reference grid point')).toBeInTheDocument()
    expect(within(row).getByText('1:96')).toBeInTheDocument()
    expect(row).toHaveTextContent(/1:963elevation/) // three column symbols found (I, square, round)
    expect(within(row).getByRole('link')).toHaveAttribute('href', `/projects/${project.id}/pages/${page.id}?tab=level`)
    expect(screen.getByRole('note')).toHaveTextContent(/starting wireframe, not a detailed model/)
  })

  it('generates a revision, places what it can and lists the rest', async () => {
    const { project, page } = await addedPage()
    await call('PATCH', `/drawing-pages/${page.id}/level/`, {
      level_label: 'Level 2',
      elevation: "14'",
      reference_point: [150, 95],
      reference_label: 'A/1',
    })
    renderApp(`/projects/${project.id}/wireframe`)
    expect(await screen.findByText('Every page is set up')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Generate wireframe' }))

    const revision = await screen.findByRole('region', { name: /Revision 1/ })
    const stats = within(revision).getByLabelText('Wireframe summary')
    expect(within(stats).getByText('Placed').nextSibling).toHaveTextContent('4') // beam + 3 columns
    expect(within(stats).getByText('Columns').nextSibling).toHaveTextContent('3')
    expect(within(stats).getByText('Missing data').nextSibling).toHaveTextContent('1')
    expect(within(stats).getByText('Not in 3D').nextSibling).toHaveTextContent('1')
    expect(within(revision).getByText(/Levels: Level 2 at 14'-0"/)).toBeInTheDocument()
    expect(within(revision).getByRole('img', { name: 'Wireframe view: 1 beams and 3 columns placed' })).toBeInTheDocument()
    expect(within(revision).queryByText(/No columns:/)).not.toBeInTheDocument()

    const elements = within(revision).getByRole('table', { name: 'Wireframe elements' })
    const placed = within(elements).getAllByText('Placed')[0]!.closest('tr')!
    // (450 − 150) pt ÷ 72 × 96 × 25.4 = 10,160 mm = 33'-4"
    expect(placed).toHaveTextContent(`0'-0", 0'-0", 14'-0"`)
    expect(placed).toHaveTextContent(`33'-4", 0'-0", 14'-0"`)
    expect(within(placed).getByRole('link', { name: 'p.1' })).toHaveAttribute('href', expect.stringContaining('?member='))

    // The column symbol at (460, 95): 310 pt right of the reference = 34'-5" at 1:96; 0 → 14 ft.
    const column = within(elements).getAllByText('Size not on plan')[0]!.closest('tr')!
    expect(column).toHaveTextContent(/^Column/)
    expect(column).toHaveTextContent(`34'-5", 0'-0", 0'-0"`)
    expect(column).toHaveTextContent(`34'-5", 0'-0", 14'-0"`)
    expect(column).toHaveTextContent(/Wide-flange column \(I\), drawn about 13.6" × 12.5"/)
    expect(within(elements).getByText(/Round tube column, drawn about 6" diameter/)).toBeInTheDocument()
    expect(within(elements).getByText(/Square tube column, drawn about 5"/)).toBeInTheDocument()

    await userEvent.click(within(revision).getByRole('checkbox', { name: /Only elements that are not placed/ }))
    expect(within(elements).queryByText('Placed')).not.toBeInTheDocument()
    expect(within(elements).getByText('No measured span.')).toBeInTheDocument()
  })

  it('opens the column scheduler on a page of its own, and back', async () => {
    const { project } = await addedPage()
    renderApp(`/projects/${project.id}/wireframe`)
    await userEvent.click(await screen.findByRole('button', { name: 'Generate wireframe' }))
    await screen.findByRole('region', { name: /Revision 1/ })
    await userEvent.click(screen.getByRole('link', { name: 'Open column scheduler →' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Column Schedule' })).toBeInTheDocument()
    expect(screen.getByText('Revision 1')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: /Revision 1/ })).not.toBeInTheDocument() // not the wireframe page
    await userEvent.click(screen.getByRole('link', { name: /Back to wireframe/ }))
    expect(await screen.findByRole('region', { name: /Revision 1/ })).toBeInTheDocument()
  })

  it('takes an old link to the scheduler tab to its page', async () => {
    const { project } = await addedPage()
    await call('POST', `/projects/${project.id}/wireframes/`, {})
    renderApp(`/projects/${project.id}/wireframe?tab=columns`)
    expect(await screen.findByRole('heading', { level: 1, name: 'Column Schedule' })).toBeInTheDocument()
  })

  it('keeps earlier revisions', async () => {
    const { project } = await addedPage()
    renderApp(`/projects/${project.id}/wireframe`)
    await userEvent.click(await screen.findByRole('button', { name: 'Generate wireframe' }))
    await screen.findByRole('region', { name: /Revision 1/ })
    await userEvent.click(screen.getByRole('button', { name: 'Generate again' }))
    expect(await screen.findByRole('region', { name: /Revision 2/ })).toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText('Revision'), screen.getByRole('option', { name: /Revision 1/ }))
    expect(await screen.findByRole('region', { name: /Revision 1/ })).toBeInTheDocument()
  })

  it('opens the 3D view full window and leaves it with Escape or the button', async () => {
    const { project } = await addedPage()
    await call('POST', `/projects/${project.id}/wireframes/`)
    renderApp(`/projects/${project.id}/wireframe`)
    const full = await screen.findByRole('button', { name: 'Full screen' })
    await userEvent.click(full)
    const view = full.closest('.wf3d')!
    expect(view).toHaveAttribute('data-expanded')
    expect(screen.getByRole('button', { name: 'Exit full screen' })).toHaveAttribute('aria-pressed', 'true')
    expect(document.body.style.overflow).toBe('hidden')

    await userEvent.keyboard('{Escape}')
    expect(view).not.toHaveAttribute('data-expanded')
    expect(document.body.style.overflow).toBe('')

    await userEvent.click(screen.getByRole('button', { name: 'Full screen' }))
    await userEvent.click(screen.getByRole('button', { name: 'Exit full screen' }))
    expect(view).not.toHaveAttribute('data-expanded')
  })

  it('has one Rotate / Move switch over the view; flat views move', async () => {
    const { project, page } = await addedPage()
    await call('PATCH', `/drawing-pages/${page.id}/level/`, {
      level_label: 'Level 2',
      elevation: "14'",
      reference_point: [150, 95],
      reference_label: 'A/1',
    })
    await call('POST', `/projects/${project.id}/wireframes/`)
    renderApp(`/projects/${project.id}/wireframe`)
    const drag = await screen.findByRole('group', { name: 'Drag to' })
    expect(within(drag).getByRole('button', { name: 'Rotate' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Top' }))
    expect(within(drag).getByRole('button', { name: 'Move' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: '3D' }))
    expect(within(drag).getByRole('button', { name: 'Rotate' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('shows no out-of-date notice right after generating', async () => {
    const { project } = await addedPage()
    await call('POST', `/projects/${project.id}/wireframes/`)
    renderApp(`/projects/${project.id}/wireframe`)
    await screen.findByRole('region', { name: /Revision 1/ })
    expect(screen.queryByRole('note', { name: 'Wireframe out of date' })).not.toBeInTheDocument()
  })

  it('names the pages whose set-up changed since generating', async () => {
    const { project, page } = await addedPage()
    await call('POST', `/projects/${project.id}/wireframes/`)
    await call('PATCH', `/drawing-pages/${page.id}/level/`, { level_label: 'Level 3', elevation: "28'" })
    renderApp(`/projects/${project.id}/wireframe`)
    const notice = await screen.findByRole('note', { name: 'Wireframe out of date' })
    expect(notice).toHaveTextContent('The 3D model is out of date')
    expect(notice).toHaveTextContent('level set-up changed on 1 page (page 1 · GA.pdf)')
    // The update is right there, beside the model, not only at the top of the page.
    await userEvent.click(within(notice).getByRole('button', { name: 'Update the 3D model' }))
    expect(await screen.findByRole('region', { name: /Revision 2/ })).toBeInTheDocument()
  })

  it.each([
    ['timed_out', 'Timed out', 'Generating the wireframe took too long and was stopped. Nothing was lost. Generate it again.'],
    ['generation_error', 'Failed', 'Generating the wireframe failed unexpectedly. Nothing was lost. Generate it again.'],
  ])('says why a generation failed (%s)', async (code, badge, message) => {
    const { project } = await addedPage()
    const generated = await call('POST', `/projects/${project.id}/wireframes/`)
    server.use(
      http.get('*/api/v1/projects/:id/wireframes/', () =>
        HttpResponse.json([{ ...generated, status: 'failed', error_code: code, error_message: message }]),
      ),
    )
    renderApp(`/projects/${project.id}/wireframe`)
    const revision = await screen.findByRole('region', { name: /Revision 1/ })
    expect(within(revision).getByRole('heading', { name: new RegExp(`Revision 1 ${badge}`) })).toBeInTheDocument()
    expect(within(revision).getByText(message)).toBeInTheDocument()
  })

  it('needs pages in the project first', async () => {
    const project = mockProjects.create('Empty', OWNER)
    mockBackend.startSession(OWNER)
    renderApp(`/projects/${project.id}/wireframe`)
    expect(await screen.findByText(/No pages in the project yet/)).toBeInTheDocument()
    const generate = screen.getByRole('button', { name: 'Generate wireframe' })
    expect(generate).toBeDisabled()
    // Why, next to the button (and read with it)
    expect(generate).toHaveAccessibleDescription(/Built from pages added to the project/)
  })

  it('viewers can look but not generate', async () => {
    const { project } = await addedPage()
    mockBackend.startSession('viewer@steelo.test')
    renderApp(`/projects/${project.id}/wireframe`)
    await screen.findByRole('table', { name: /level set-up/ })
    expect(screen.queryByRole('button', { name: /Generate/ })).not.toBeInTheDocument()
  })

  it('is linked from the project review card', async () => {
    const { project } = await addedPage()
    await call('POST', `/projects/${project.id}/wireframes/`)
    renderApp(`/projects/${project.id}`)
    const card = await screen.findByRole('region', { name: 'Project review' })
    expect(await within(card).findByText('Draft')).toBeInTheDocument()
    expect(within(card).getByRole('link', { name: 'Open wireframe' })).toHaveAttribute('href', `/projects/${project.id}/wireframe`)
  })
})

describe('Column symbols on the drawing', () => {
  it('outlines each column found on the plan and counts them beside the Columns tick', async () => {
    const { project, page } = await addedPage()
    const { container } = renderApp(`/projects/${project.id}/pages/${page.id}`)
    const columns = await screen.findByRole('checkbox', { name: 'Columns 3' })
    expect(columns.closest('label')!.querySelector('.show__count')).toHaveAttribute('title', '1 I, 1 square, 1 round')
    await waitFor(() => expect(container.querySelectorAll('.column-overlay rect')).toHaveLength(2))
    expect(container.querySelectorAll('.column-overlay circle')).toHaveLength(1) // the round tube
    const titles = [...container.querySelectorAll('.column-overlay title')].map((t) => t.textContent)
    expect(titles).toEqual([
      'Wide-flange column (I), drawn about 13.6" × 12.5"',
      'Square tube column, drawn about 5"',
      'Round tube column, drawn about 6" diameter',
    ])
    await userEvent.click(await showOption('Labels'))
    expect(container.querySelectorAll('.column-overlay rect, .column-overlay circle')).toHaveLength(0)
  })
})

describe('Editing the wireframe', () => {
  async function openDraft() {
    const setup = await addedPage()
    await call('PATCH', `/drawing-pages/${setup.page.id}/level/`, { level_label: 'Level 2', elevation: "14'", reference_point: [150, 95] })
    await call('POST', `/projects/${setup.project.id}/wireframes/`)
    return setup
  }
  const table = () => screen.findByRole('table', { name: 'Wireframe elements' })
  const stat = (label: string) => within(screen.getByLabelText('Wireframe summary')).getByText(label).nextSibling

  it('moves an element by editing its ends in feet-inches', async () => {
    const { project } = await openDraft()
    renderApp(`/projects/${project.id}/wireframe`)
    const placed = within(await table()).getAllByText('Placed')[0]!.closest('tr')!
    await userEvent.click(placed)
    const panel = screen.getByRole('region', { name: /^Beam W12X26/ })
    expect(within(panel).getByLabelText('End x')).toHaveValue(`33'-4"`)
    await userEvent.clear(within(panel).getByLabelText('End x'))
    await userEvent.type(within(panel).getByLabelText('End x'), "30'")
    await userEvent.type(within(panel).getByLabelText('Reason / note'), 'Grid 3')
    await userEvent.click(within(panel).getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Changes saved')).toBeInTheDocument()
    await waitFor(() => expect(stat('Edited')).toHaveTextContent('1'))
    expect(within(await table()).getByText(`30'-0", 0'-0", 14'-0"`)).toBeInTheDocument()
  })

  it('places an element that could not be placed', async () => {
    const { project } = await openDraft()
    renderApp(`/projects/${project.id}/wireframe`)
    await userEvent.click(within(await table()).getByText('No measured span.').closest('tr')!)
    const panel = screen.getByRole('region', { name: /^Beam W12X26/ })
    for (const [label, value] of [['Start x', '0'], ['Start y', "10'"], ['Start z', "14'"], ['End x', "20'"], ['End y', "10'"], ['End z', "14'"]]) {
      await userEvent.type(within(panel).getByLabelText(label!), value!)
    }
    await userEvent.click(within(panel).getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(stat('Missing data')).toHaveTextContent('0'))
  })

  it('adds and removes elements', async () => {
    const { project } = await openDraft()
    renderApp(`/projects/${project.id}/wireframe`)
    await table()
    await userEvent.click(screen.getByRole('button', { name: '+ Add element' }))
    const form = screen.getByRole('region', { name: 'Add an element' })
    await userEvent.type(within(form).getByLabelText('Section'), 'w14x90')
    for (const [label, value] of [['Start x', '0'], ['Start y', '0'], ['Start z', '0'], ['End x', '0'], ['End y', '0'], ['End z', "14'"]]) {
      await userEvent.type(within(form).getByLabelText(label!), value!)
    }
    await userEvent.click(within(form).getByRole('button', { name: 'Add element' }))
    const panel = await screen.findByRole('region', { name: /^Column W14X90/ })
    await waitFor(() => expect(stat('Added')).toHaveTextContent('1'))

    await userEvent.click(within(panel).getByRole('button', { name: 'Remove' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Remove this element?' })).getByRole('button', { name: 'Remove element' }))
    expect(await screen.findByText('Element removed')).toBeInTheDocument()
    await waitFor(() => expect(stat('Removed')).toHaveTextContent('1'))
    expect(within(await table()).queryByText('W14X90')).not.toBeInTheDocument()
  })

  it('saves as reviewed (frozen, with the work left) and continues in a copy', async () => {
    const { project } = await openDraft()
    renderApp(`/projects/${project.id}/wireframe`)
    await table()
    await userEvent.click(screen.getByRole('button', { name: 'Save as reviewed…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Save revision 1 as reviewed?' })
    expect(within(dialog).getByText('1 elements not placed')).toBeInTheDocument()
    expect(within(dialog).getByText('3 columns without a size')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save as reviewed' }))
    expect(await screen.findByText(/Saved as reviewed and frozen\. Remaining manual work: 1 not placed/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '+ Add element' })).not.toBeInTheDocument()

    await userEvent.click(within(await table()).getAllByText('Placed')[0]!.closest('tr')!)
    expect(within(screen.getByRole('region', { name: /^Beam W12X26/ })).getByLabelText('End x')).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: 'Copy to a new revision' }))
    expect(await screen.findByRole('region', { name: /Revision 2/ })).toBeInTheDocument()
    expect(await screen.findByText(/Started from revision 1/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '+ Add element' })).toBeInTheDocument()
  })

  it('shows the model beside the page, the member chosen in the list highlighted', async () => {
    const { project, page } = await openDraft()
    const members = await call('GET', `/drawing-pages/${page.id}/members/`)
    const measured = members.find((m: { geometry: unknown[] }) => m.geometry.length === 2)
    renderApp(`/projects/${project.id}/pages/${page.id}?member=${measured.id}`)
    await userEvent.click(await screen.findByRole('tab', { name: /^Page/ }))
    const panel = await screen.findByRole('tabpanel')
    expect(await within(panel).findByRole('img', { name: /Wireframe view/ })).toBeInTheDocument()
    expect(within(panel).getByText(/Revision 1/)).toBeInTheDocument()
    expect(within(panel).getByText(/W12X26 highlighted/)).toBeInTheDocument()
    expect(within(panel).getByRole('link', { name: 'Open the full 3D view' })).toHaveAttribute(
      'href',
      `/projects/${project.id}/wireframe?member=${measured.id}`,
    )
  })

  it('says how to get a model when there is none yet', async () => {
    const { project, page } = await addedPage()
    renderApp(`/projects/${project.id}/pages/${page.id}`)
    await userEvent.click(await screen.findByRole('tab', { name: /^Page/ }))
    const panel = await screen.findByRole('tabpanel')
    expect(await within(panel).findByText(/No wireframe yet/)).toBeInTheDocument()
    expect(within(panel).getByRole('link', { name: 'Go to the wireframe' })).toHaveAttribute('href', `/projects/${project.id}/wireframe`)
  })

  it('opens at a member linked from the plan', async () => {
    const { project, page } = await openDraft()
    const members = await call('GET', `/drawing-pages/${page.id}/members/`)
    const measured = members.find((m: { geometry: unknown[] }) => m.geometry.length === 2)
    renderApp(`/projects/${project.id}/wireframe?member=${measured.id}`)
    expect(await screen.findByRole('region', { name: /^Beam W12X26/ })).toBeInTheDocument()
  })
})
