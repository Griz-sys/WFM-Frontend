import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { mockBackend } from '../../test/mockBackend'
import { acceptUpload, mockDrawings } from '../../test/mockDrawings'
import { mockProjects } from '../../test/mockProjects'
import { renderApp } from '../../test/renderApp'

vi.mock('../../api/drawings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/drawings')>()),
  uploadDrawingSet: (projectId: string, file: File, options: Parameters<typeof acceptUpload>[2]) =>
    acceptUpload(projectId, file, options),
}))

const OWNER = 'estimator@steelo.test'

async function projectWithPages(pages = 2, role: 'owner' | 'viewer' = 'owner') {
  mockBackend.addUser('viewer@steelo.test', 'member', 'Vik', 'Viewer')
  const project = mockProjects.create('Warehouse', OWNER, { 'viewer@steelo.test': 'viewer' })
  mockBackend.startSession(OWNER)
  await acceptUpload(project.id, new File([`%PDF-1.7 pages:${pages}`], 'GA.pdf'))
  if (role === 'viewer') mockBackend.startSession('viewer@steelo.test')
  renderApp(`/projects/${project.id}`)
  await screen.findByRole('heading', { level: 1, name: 'Warehouse' })
  await screen.findAllByRole('listitem', { name: 'Page 1' })
  return screen.getByRole('list', { name: 'Pages' })
}

const pageCard = (grid: HTMLElement, n: number) => within(grid).getByRole('listitem', { name: `Page ${n}` })
/** The 3 members a mock run finds: one column and two beams. */
const MEMBERS = '1 column · 2 beams'

async function chooseOption(item: string) {
  await userEvent.click(await screen.findByRole('button', { name: 'Page options' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: item }))
}

describe('Run extraction', () => {
  it('extracts a page from its card and shows what it found, with the members to look at', async () => {
    const grid = await projectWithPages()
    await userEvent.click(within(pageCard(grid, 1)).getByRole('button', { name: 'Run extraction' }))

    const card = pageCard(grid, 1)
    expect(await within(card).findByText(MEMBERS)).toBeInTheDocument()
    expect(within(card).getByRole('link', { name: /^3 to look at on Page 1/ })).toBeInTheDocument()
    expect(within(card).getByRole('img', { name: 'Not in the ABM' })).toBeInTheDocument()
    expect(within(card).getByRole('img', { name: 'Not pushed to Tekla' })).toBeInTheDocument()
    // The card is short: drawing type, scale and engine notes are in page review.
    expect(within(card).queryByText('Vector drawing')).not.toBeInTheDocument()
    // Page 2 is untouched: pages are processed individually.
    expect(within(pageCard(grid, 2)).getByText('Not run yet')).toBeInTheDocument()
  })

  it('says a page is extracting while it runs, from the page’s running flag', async () => {
    mockDrawings.runOutcome(1, 'stay_processing')
    const grid = await projectWithPages()
    await userEvent.click(within(pageCard(grid, 1)).getByRole('button', { name: 'Run extraction' }))
    const card = pageCard(grid, 1)
    expect(await within(card).findByText('Extracting…')).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: 'Run extraction' })).not.toBeInTheDocument() // no double start
  })

  it('keeps a page in the ABM marked as in the ABM while it extracts again', async () => {
    const project = mockProjects.create('Warehouse', OWNER)
    mockBackend.startSession(OWNER)
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:1'], 'GA.pdf'))
    // Added to the ABM and running again: its status stays "added", the running flag says it runs.
    Object.assign(mockDrawings.sets[0]!.pages[0]!, { status: 'added', latest_job: { id: 'j', status: 'processing', progress: 40, stage: 'Reading' } })
    renderApp(`/projects/${project.id}`)
    const card = await screen.findByRole('listitem', { name: 'Page 1' })
    expect(await within(card).findByText('Extracting…')).toBeInTheDocument()
    expect(within(card).getByRole('img', { name: 'In the ABM' })).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: /Run extraction again/ })).not.toBeInTheDocument() // no double start
  })

  it.each(['processed', 'reviewed', 'added'] as const)('offers to run a page again when it is %s', async (status) => {
    const project = mockProjects.create('Warehouse', OWNER)
    mockBackend.startSession(OWNER)
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:1'], 'GA.pdf'))
    Object.assign(mockDrawings.sets[0]!.pages[0]!, { status, thumbnail_status: 'ready' })
    renderApp(`/projects/${project.id}`)
    const card = await screen.findByRole('listitem', { name: 'Page 1' })
    expect(await within(card).findByRole('button', { name: 'Run extraction again, Page 1' })).toBeInTheDocument()
  })

  it('shows a failure on the card and tries again', async () => {
    mockDrawings.runOutcome(1, 'failed')
    const grid = await projectWithPages()
    await userEvent.click(within(pageCard(grid, 1)).getByRole('button', { name: 'Run extraction' }))
    const card = pageCard(grid, 1)
    expect(await within(card).findByText('Could not read this page')).toBeInTheDocument()

    await userEvent.click(within(card).getByRole('button', { name: 'Try again' }))
    expect(await within(card).findByText(MEMBERS)).toBeInTheDocument()
  })

  it('asks before running a page again', async () => {
    const grid = await projectWithPages()
    await userEvent.click(within(pageCard(grid, 1)).getByRole('button', { name: 'Run extraction' }))
    await within(pageCard(grid, 1)).findByText(MEMBERS)
    await userEvent.click(within(pageCard(grid, 1)).getByRole('button', { name: 'Run extraction again, Page 1' }))
    const dialog = await screen.findByRole('dialog', { name: 'Run page 1 again?' })
    expect(within(dialog).getByText(/previous result is kept/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run again' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('is not offered to viewers', async () => {
    const grid = await projectWithPages(2, 'viewer')
    expect(within(grid).queryByRole('button', { name: /Run extraction/ })).not.toBeInTheDocument()
    expect(within(pageCard(grid, 1)).getByText('Not run yet')).toBeInTheDocument()
  })

  it('runs every page not run yet from the page options', async () => {
    const grid = await projectWithPages(3)
    await userEvent.click(within(pageCard(grid, 1)).getByRole('button', { name: 'Run extraction' }))
    expect(await within(pageCard(grid, 1)).findByText(MEMBERS)).toBeInTheDocument()

    await chooseOption('Run the pages not run yet')
    expect(await screen.findByText('Running 2 pages')).toBeInTheDocument() // page 1 was already run
    for (const n of [2, 3]) expect(await within(pageCard(grid, n)).findByText(MEMBERS)).toBeInTheDocument()

    await chooseOption('Run the pages not run yet')
    expect(await screen.findByText('Every page has already been run')).toBeInTheDocument()
    expect((await screen.findAllByText(/use “Run all again”/)).length).toBeGreaterThan(0)
  })

  it('runs every page again after asking', async () => {
    const grid = await projectWithPages(2)
    await chooseOption('Run the pages not run yet')
    for (const n of [1, 2]) expect(await within(pageCard(grid, n)).findByText(MEMBERS)).toBeInTheDocument()

    await chooseOption('Run every page again…')
    const dialog = await screen.findByRole('dialog', { name: 'Run every page again?' })
    expect(within(dialog).getByText(/Pages people have edited are left as they are/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run all again' }))
    expect(await screen.findByText('Running 2 pages')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('runs again only the pages an older Steelo read', async () => {
    const grid = await projectWithPages(3)
    await userEvent.click(await screen.findByRole('button', { name: 'Page options' }))
    expect(screen.queryByRole('menuitem', { name: /Run outdated pages again/ })).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    mockDrawings.outdate([2]) // page 2 is read by an older version of Steelo
    await chooseOption('Run the pages not run yet')
    for (const n of [1, 2, 3]) expect(await within(pageCard(grid, n)).findByText(MEMBERS)).toBeInTheDocument()
    await chooseOption('Run outdated pages again (1)')
    expect(await screen.findByText('Running 1 page')).toBeInTheDocument()
  })

  it('offers no page options to viewers', async () => {
    await projectWithPages(2, 'viewer')
    expect(screen.queryByRole('button', { name: 'Page options' })).not.toBeInTheDocument()
  })
})
