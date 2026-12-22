import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { mockBackend } from '../../test/mockBackend'
import { acceptUpload, mockDrawings } from '../../test/mockDrawings'
import { mockProjects } from '../../test/mockProjects'
import { renderApp } from '../../test/renderApp'

// jsdom's XHR cannot transmit multipart files; route uploads to the in-memory mock server.
vi.mock('../../api/drawings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/drawings')>()),
  uploadDrawingSet: (projectId: string, file: File, options: Parameters<typeof acceptUpload>[2]) =>
    acceptUpload(projectId, file, options),
}))

const OWNER = 'estimator@steelo.test'

function pdfFile(name: string, pages = 3, content = '') {
  return new File([`%PDF-1.7 pages:${pages} ${content}`], name, { type: 'application/pdf' })
}

async function openProject(role: 'owner' | 'viewer' = 'owner', status: 'active' | 'archived' = 'active') {
  mockBackend.addUser('viewer@steelo.test', 'member', 'Vik', 'Viewer')
  const project = mockProjects.create('Warehouse', OWNER, { 'viewer@steelo.test': 'viewer' }, status)
  mockBackend.startSession(role === 'owner' ? OWNER : 'viewer@steelo.test')
  const view = renderApp(`/projects/${project.id}`)
  await screen.findByRole('heading', { level: 1, name: 'Warehouse' })
  return { project, ...view }
}

async function chooseFiles(files: File | File[]) {
  await waitFor(() => expect(screen.getByRole('button', { name: 'Add drawings' })).toBeEnabled())
  await userEvent.upload(screen.getByLabelText('Choose PDF drawings to add'), files, { applyAccept: false })
}

beforeEach(() => {
  // keep each test's MSW state independent (also reset globally in setup)
  mockDrawings.reset()
})

describe('Drawing upload', () => {
  it('explains supported files and limits before the first upload', async () => {
    await openProject()
    expect(await screen.findByText(/PDF, up to 250 MB and 500 pages a set/)).toBeInTheDocument()
    expect(screen.queryAllByRole('listitem', { name: /^Page \d/ })).toHaveLength(0)
  })

  it('uploads a set and shows every page with its status', async () => {
    await openProject()
    await chooseFiles(pdfFile('GA Plans.pdf', 3))

    expect(await screen.findByText('Drawing set uploaded')).toBeInTheDocument()
    const set = await screen.findByRole('article', { name: 'GA Plans.pdf' })
    expect(await within(set).findByText('Ready')).toBeInTheDocument()
    const pages = await screen.findByRole('list', { name: 'Pages' })
    await waitFor(() => expect(within(pages).getAllByRole('listitem', { name: /^Page \d/ })).toHaveLength(3))
    expect(within(pages).getAllByText('Not run yet')).toHaveLength(3)
    expect(within(pages).getAllByRole('button', { name: 'Run extraction' })).toHaveLength(3)
    expect(within(pages).getByRole('listitem', { name: 'Page 3' })).toBeInTheDocument()
  })

  it('rejects unsupported files before uploading', async () => {
    await openProject()
    await chooseFiles(new File(['x'], 'model.dwg'))
    expect(await screen.findByText('“model.dwg” is not a supported file. Supported: .pdf.')).toBeInTheDocument()
    expect(mockDrawings.sets).toHaveLength(0)
  })

  it('shows the server’s reason when a file is not really a PDF', async () => {
    await openProject()
    await chooseFiles(new File(['PK zip'], 'fake.pdf'))
    expect(await screen.findByText('Could not upload fake.pdf')).toBeInTheDocument()
    expect(screen.getByText('This file is not a PDF, even though its name ends in .pdf.')).toBeInTheDocument()
  })

  it('uploads several PDFs one after another, each as its own set', async () => {
    await openProject()
    await chooseFiles([pdfFile('One.pdf', 1, 'a'), pdfFile('Two.pdf', 2, 'b')])
    expect(await screen.findByRole('article', { name: 'One.pdf' })).toBeInTheDocument()
    expect(await screen.findByRole('article', { name: 'Two.pdf' })).toBeInTheDocument()
    expect(mockDrawings.sets.map((x) => x.set.original_filename)).toEqual(['One.pdf', 'Two.pdf'])
  })

  it('asks before uploading a duplicate and keeps both copies', async () => {
    await openProject()
    await chooseFiles(pdfFile('GA.pdf', 2, 'same'))
    await screen.findByRole('article', { name: 'GA.pdf' })

    await chooseFiles(pdfFile('GA again.pdf', 2, 'same'))
    const dialog = await screen.findByRole('dialog', { name: 'This file is already in the project' })
    expect(within(dialog).getByText(/already uploaded to this project as “GA.pdf”/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Upload anyway' }))

    expect(await screen.findByRole('article', { name: 'GA again.pdf' })).toBeInTheDocument()
    expect(mockDrawings.sets).toHaveLength(2)
  })

  it('flags a failed page on its card, keeps the rest, and retries only what failed', async () => {
    mockDrawings.failPages('Mixed.pdf', [2])
    await openProject()
    await chooseFiles(pdfFile('Mixed.pdf', 3))

    const set = await screen.findByRole('article', { name: 'Mixed.pdf' })
    expect(await within(set).findByText('Ready — 1 page failed')).toBeInTheDocument()
    const pages = await screen.findByRole('list', { name: 'Pages' })
    const page2 = await within(pages).findByRole('listitem', { name: 'Page 2' })
    expect(within(page2).getByText('Could not read this page')).toBeInTheDocument()
    expect(within(page2).getByText(/Page 2 could not be read/)).toBeInTheDocument()
    expect(within(pages).getAllByText('Not run yet')).toHaveLength(2)

    await userEvent.click(within(set).getByRole('button', { name: 'Retry failed pages' }))
    expect(await within(set).findByText('Ready')).toBeInTheDocument()
    await waitFor(() => expect(within(pages).queryByText('Could not read this page')).not.toBeInTheDocument())
    expect(within(set).queryByRole('button', { name: 'Retry failed pages' })).not.toBeInTheDocument()
    expect(mockDrawings.sets[0]!.pages).toHaveLength(3) // no duplicate pages
  })

  it('says preparing the pages timed out and prepares the rest on Retry', async () => {
    await openProject()
    await chooseFiles(pdfFile('Big.pdf', 3))
    await screen.findByRole('article', { name: 'Big.pdf' })
    const stored = mockDrawings.sets[0]!
    Object.assign(stored.set, {
      status: 'failed',
      error_code: 'ingest_timed_out',
      error_message: 'Preparing the pages took too long and stopped before the end. The pages already prepared are kept. Retry to prepare the rest.',
    })
    stored.pages.slice(1).forEach((p) => Object.assign(p, { thumbnail_status: 'pending' }))
    cleanup()
    renderApp(`/projects/${mockProjects.all[0]!.id}`)

    const set = await screen.findByRole('article', { name: 'Big.pdf' })
    expect(within(set).getByText('Timed out')).toBeInTheDocument()
    expect(within(set).getByText(/took too long.*Retry to prepare the rest/)).toBeInTheDocument()
    await userEvent.click(within(set).getByRole('button', { name: 'Retry' }))
    expect(await within(set).findByText('Ready')).toBeInTheDocument()
    expect(within(set).queryByText(/took too long/)).not.toBeInTheDocument()
    expect(within(set).queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
  })

  it('shows every page in one grid, with a compact list of files folded below', async () => {
    await openProject()
    await chooseFiles(pdfFile('GA.pdf', 2))
    expect(await screen.findByRole('region', { name: 'Pages (2)' })).toBeInTheDocument()
    const file = await screen.findByRole('article', { name: 'GA.pdf' })
    expect(within(file).getByText('2 pages')).toBeInTheDocument()
    expect(within(file).queryByText(/uploaded by/)).not.toBeInTheDocument() // details live in the file menu
    expect(file.closest('details')).not.toHaveAttribute('open') // folded away
    expect(await screen.findByRole('list', { name: 'Pages' })).toBeInTheDocument()
    // The way to add more is the card at the end of the grid.
    expect(screen.getByText('or drop PDFs anywhere on this page')).toBeInTheDocument()
  })

  it('offers Download PDF from the file menu', async () => {
    await openProject()
    await chooseFiles(pdfFile('GA.pdf', 1))
    const file = await screen.findByRole('article', { name: 'GA.pdf' })
    await userEvent.click(within(file).getByRole('button', { name: 'Actions for GA.pdf' }))
    expect(await screen.findByRole('menuitem', { name: 'Download PDF' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Remove' })).toBeInTheDocument()
  })
})

describe('Dropping PDFs on the project page', () => {
  it('adds PDFs dropped anywhere on the page, and shows the drop target while they are held over it', async () => {
    await openProject()
    fireEvent.dragEnter(window, { dataTransfer: { types: ['Files'] } })
    expect(await screen.findByText('Drop PDFs to add them to this project')).toBeInTheDocument()
    fireEvent.drop(window, { dataTransfer: { types: ['Files'], files: [pdfFile('GA.pdf', 2)] } })
    expect(await screen.findByRole('article', { name: 'GA.pdf' })).toBeInTheDocument()
    expect(screen.queryByText('Drop PDFs to add them to this project')).not.toBeInTheDocument()
  })

  it('ignores files that are not PDFs', async () => {
    await openProject()
    fireEvent.drop(window, { dataTransfer: { types: ['Files'], files: [new File(['x'], 'notes.txt', { type: 'text/plain' })] } })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('article')).not.toBeInTheDocument()
  })

  it('does nothing for a viewer, who cannot add drawings', async () => {
    await openProject('viewer')
    fireEvent.dragEnter(window, { dataTransfer: { types: ['Files'] } })
    fireEvent.drop(window, { dataTransfer: { types: ['Files'], files: [pdfFile('GA.pdf', 2)] } })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByText('Drop PDFs to add them to this project')).not.toBeInTheDocument()
    expect(screen.queryByRole('article', { name: 'GA.pdf' })).not.toBeInTheDocument()
  })
})

describe('Removing a drawing set', () => {
  it('removes a set after confirmation', async () => {
    await openProject()
    await chooseFiles(pdfFile('E101-RA.pdf', 1))
    const set = await screen.findByRole('article', { name: 'E101-RA.pdf' })
    await userEvent.click(within(set).getByRole('button', { name: 'Actions for E101-RA.pdf' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove' }))
    const dialog = await screen.findByRole('dialog', { name: 'Remove “E101-RA.pdf”?' })
    expect(within(dialog).getByText(/original file is kept for the project history/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove drawing set' }))

    expect(await screen.findByText('Removed “E101-RA.pdf”')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('article', { name: 'E101-RA.pdf' })).not.toBeInTheDocument())
    expect(screen.queryAllByRole('listitem', { name: /^Page \d/ })).toHaveLength(0)
  })

  it('removes a processed set, warning when its pages are in the ABM', async () => {
    await openProject()
    await chooseFiles(pdfFile('Used.pdf', 1))
    const set = await screen.findByRole('article', { name: 'Used.pdf' })
    Object.assign(mockDrawings.sets[0]!.pages[0]!, { status: 'added' }) // its members are in the ABM
    await userEvent.click(within(set).getByRole('button', { name: 'Actions for Used.pdf' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText(/1 page is in the ABM/)).toBeInTheDocument() // counted afresh on open
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove drawing set' }))
    expect(await screen.findByText('Removed “Used.pdf”')).toBeInTheDocument()
  })

  it('explains when a set is still being processed', async () => {
    await openProject()
    await chooseFiles(pdfFile('Busy.pdf', 1))
    const set = await screen.findByRole('article', { name: 'Busy.pdf' })
    Object.assign(mockDrawings.sets[0]!.pages[0]!, { status: 'processing' })
    await userEvent.click(within(set).getByRole('button', { name: 'Actions for Busy.pdf' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Remove' }))
    const dialog = await screen.findByRole('dialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove drawing set' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('while its pages are being processed')
  })

  it('is not offered to viewers', async () => {
    await openProject('viewer')
    await screen.findByText('Drawing sets uploaded to this project appear here.')
    expect(screen.queryByRole('menuitem', { name: 'Remove' })).not.toBeInTheDocument()
  })
})

describe('Drawing permissions', () => {
  it('viewers see drawings but cannot upload', async () => {
    await openProject('viewer')
    expect(await screen.findByText('Drawing sets uploaded to this project appear here.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add drawings' })).not.toBeInTheDocument()
  })

  it('archived projects offer no upload', async () => {
    await openProject('owner', 'archived')
    await screen.findByText(/archived and read-only/)
    expect(screen.queryByRole('button', { name: 'Add drawings' })).not.toBeInTheDocument()
  })
})
