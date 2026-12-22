import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { mockBackend } from '../../test/mockBackend'
import { acceptUpload, mockDrawings } from '../../test/mockDrawings'
import { mockProjects } from '../../test/mockProjects'
import { renderApp } from '../../test/renderApp'
import { server } from '../../test/server'

const downloadAbm = vi.fn(async () => {})
vi.mock('../../api/abm', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/abm')>()),
  downloadAbm: (...args: unknown[]) => downloadAbm(...(args as [])),
}))

const OWNER = 'estimator@steelo.test'

async function openProject() {
  const project = mockProjects.create('Warehouse', OWNER)
  mockBackend.startSession(OWNER)
  await acceptUpload(project.id, new File(['%PDF-1.7 pages:2'], 'GA.pdf'))
  renderApp(`/projects/${project.id}`)
  await screen.findByRole('heading', { level: 1, name: 'Warehouse' })
  return project
}

describe('Opening a project', () => {
  it('tells the server the project was opened, once, so the home page can say who opened it last', async () => {
    const opened: string[] = []
    server.events.on('request:start', ({ request }) => {
      const { pathname } = new URL(request.url)
      if (request.method === 'POST' && pathname.endsWith('/opened/')) opened.push(pathname)
    })
    onTestFinished(() => server.events.removeAllListeners())
    const project = await openProject()
    await waitFor(() => expect(opened).toEqual([`/api/v1/projects/${project.id}/opened/`]))
  })
})

describe('Project page layout', () => {
  it('puts the pages first, then review and finalise, and keeps the rest folded away', async () => {
    await openProject()
    const pages = await screen.findByRole('region', { name: /^Pages/ })
    const folded = (name: string) => {
      const group = screen.getByText(name, { selector: 'summary' }).closest('details')!
      expect(group).not.toHaveAttribute('open')
      return group
    }
    const review = folded('Review and finalise')
    const sectionData = folded('Section data')
    const members = folded('Members')
    const follows = (a: HTMLElement, b: HTMLElement) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(follows(pages, review)).toBe(true)
    expect(follows(review, sectionData)).toBe(true)
    expect(follows(sectionData, members)).toBe(true)
    expect(screen.queryByText(/Your role:/)).not.toBeInTheDocument()
  })

  it('has no ABM section: only Open ABM and Download ABM in the header (team, 10 Dec 2026)', async () => {
    const project = await openProject()
    expect(screen.queryByRole('region', { name: 'ABM' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Column scheduler' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open ABM' })).toHaveAttribute('href', `/projects/${project.id}/abm`)
    await userEvent.click(screen.getByRole('button', { name: 'Download ABM (whole project)' }))
    await waitFor(() => expect(downloadAbm).toHaveBeenCalledWith(project.id, 'Warehouse-ABM.xlsx'))
  })
})

describe('Review strip', () => {
  async function openWithRuns() {
    const project = mockProjects.create('Warehouse', OWNER)
    mockBackend.startSession(OWNER)
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:3'], 'GA.pdf'))
    const [one, two] = mockDrawings.sets[0]!.pages
    for (const page of [one!, two!]) await fetch(`http://localhost/api/v1/drawing-pages/${page.id}/run-plan/`, { method: 'POST' })
    // page 2: nothing left to look at, and added to the ABM
    await fetch(`http://localhost/api/v1/drawing-pages/${two!.id}/accept-all/`, { method: 'POST' })
    const members = (await (await fetch(`http://localhost/api/v1/drawing-pages/${two!.id}/members/`)).json()) as { id: string; version: number; profile: string }[]
    const hss = members.find((m) => m.profile === 'HSS')!
    await fetch(`http://localhost/api/v1/members/${hss.id}/review/`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: hss.version, status: 'unsupported' }) })
    await fetch(`http://localhost/api/v1/drawing-pages/${two!.id}/add-to-project/`, { method: 'POST' })
    renderApp(`/projects/${project.id}`)
    const strip = await screen.findByRole('region', { name: 'Review progress' })
    await within(strip).findByText(/To look at, on 1 page/)
    return { project, strip, one: one! }
  }

  it('counts pages extracted, members to look at, and pages in the ABM and Tekla', async () => {
    const { strip } = await openWithRuns()
    expect(within(strip).getByText('Pages extracted').previousSibling).toHaveTextContent('2 of 3')
    expect(within(strip).getByText('To look at, on 1 page').previousSibling).toHaveTextContent('3')
    expect(within(strip).getByText('In ABM').closest('.stat')).toHaveTextContent('1 of 3')
    expect(within(strip).getByText('In Tekla').closest('.stat')).toHaveTextContent('0 of 3')
    expect(within(strip).getByRole('img', { name: /Pages: 1 clear, 1 needs a look, 0 running, 0 failed, 1 not run/ })).toBeInTheDocument()
  })

  it('shows only the pages to look at when that number is pressed', async () => {
    const { strip } = await openWithRuns()
    await userEvent.click(within(strip).getByRole('button', { name: /To look at, on 1 page/ }))
    const pills = screen.getByRole('group', { name: 'Show pages' })
    expect(within(pills).getByRole('button', { name: /^Needs a look/ })).toHaveAttribute('aria-pressed', 'true')
    const grid = screen.getByRole('list', { name: 'Pages' })
    expect(within(grid).queryAllByRole('listitem', { name: /^Page \d/ }).map((li) => li.getAttribute('aria-label'))).toEqual(['Page 1'])
  })

  it('goes to the first page to look at, opened at its first member', async () => {
    const { project, strip, one } = await openWithRuns()
    expect(within(strip).getByRole('link', { name: /Next to look at/ })).toHaveAttribute('href', `/projects/${project.id}/pages/${one.id}?look=1`)
    const card = screen.getByRole('listitem', { name: 'Page 1' })
    expect(within(card).getByRole('link', { name: /^3 to look at on Page 1/ })).toHaveAttribute('href', `/projects/${project.id}/pages/${one.id}?look=1`)
  })

  it('leaves out the to-look-at figure and the link when nothing needs a look', async () => {
    const project = mockProjects.create('Warehouse', OWNER)
    mockBackend.startSession(OWNER)
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:1'], 'GA.pdf'))
    renderApp(`/projects/${project.id}`)
    const strip = await screen.findByRole('region', { name: 'Review progress' })
    expect(within(strip).queryByText(/To look at/)).not.toBeInTheDocument()
    expect(within(strip).queryByRole('link', { name: /Next to look at/ })).not.toBeInTheDocument()
  })
})
