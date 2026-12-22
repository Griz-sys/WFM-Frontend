import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { mockBackend } from '../../test/mockBackend'
import { mockProjects } from '../../test/mockProjects'
import { renderApp } from '../../test/renderApp'
import { server } from '../../test/server'

const upload = vi.hoisted(() => ({ calls: [] as { name: string; runWhenReady: boolean | undefined }[] }))
vi.mock('../../api/drawings', async (original) => ({
  ...(await original<typeof import('../../api/drawings')>()),
  uploadDrawingSet: async (_project: string, file: File, options: { runWhenReady?: boolean } = {}) => {
    upload.calls.push({ name: file.name, runWhenReady: options.runWhenReady })
    return { id: crypto.randomUUID(), page_count: 1 }
  },
}))

const OWNER = 'estimator@steelo.test'

beforeEach(() => {
  upload.calls = []
  mockBackend.startSession(OWNER)
})

/** Four projects: one with members to look at, one running, one clear, one nothing run yet. */
function seed() {
  const owner = mockBackend.userByEmail(OWNER)
  const trinity = mockProjects.create('Trinity School', OWNER)
  mockProjects.setHome(trinity, {
    pages: { clear: 6, look: 3, running: 1, not_run: 2 },
    look_count: 11,
    abm_pages: 6,
    tekla_pages: 4,
    last_opened: { at: '2026-12-10T09:00:00Z', by: owner },
  })
  const eastfield = mockProjects.create('Eastfield Plant', OWNER)
  mockProjects.setHome(eastfield, { pages: { clear: 8 }, abm_pages: 8, tekla_pages: 8, last_opened: { at: '2026-12-14T09:00:00Z', by: owner } })
  const riverside = mockProjects.create('Riverside Deck', OWNER)
  mockProjects.setHome(riverside, { pages: { clear: 12, look: 2, running: 4, not_run: 6 }, look_count: 3, abm_pages: 10, last_opened: { at: '2026-12-12T09:00:00Z', by: owner } })
  const library = mockProjects.create('Elm Library', OWNER)
  mockProjects.setHome(library, { pages: { not_run: 9 } })
  return { trinity, eastfield, riverside, library }
}

const names = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
const cardOf = async (name: string) => (await screen.findByRole('link', { name })).closest('li')!

describe('Projects home', () => {
  it('shows what needs doing on each card: to look at, extracting, pages added and pushed, who opened it', async () => {
    seed()
    renderApp('/projects')
    const card = await cardOf('Trinity School')
    expect(within(card).getByText('11 to look at')).toBeInTheDocument()
    expect(within(card).getByText('Extracting 1')).toBeInTheDocument()
    expect(within(card).getByText('12 pages')).toBeInTheDocument()
    expect(within(card).getByTitle('6 of 12 pages in the ABM')).toHaveTextContent('6/12')
    expect(within(card).getByTitle('4 of 12 pages pushed to Tekla')).toHaveTextContent('4/12')
    expect(within(card).getByRole('img', { name: /Pages: 6 clear, 3 need a look, 1 running, 2 not run/ })).toBeInTheDocument()
    expect(within(card).getByText(/by Esha Estimator/)).toBeInTheDocument()
  })

  it('dims a project nothing has run on, saying so', async () => {
    seed()
    renderApp('/projects')
    const card = await cardOf('Elm Library')
    expect(within(card).getAllByText('Not run yet').length).toBeGreaterThan(0)
    expect(card.querySelector('.pj__thumb')).toHaveClass('is-dim')
    expect(within(card).queryByText(/to look at/)).not.toBeInTheDocument()
  })

  it('has filter pills with their counts, and each narrows the list', async () => {
    seed()
    renderApp('/projects')
    await cardOf('Trinity School')
    const pills = screen.getByRole('group', { name: 'Show projects' })
    await waitFor(() => expect(within(pills).getByRole('button', { name: /^All 4/ })).toBeInTheDocument())
    expect(within(pills).getByRole('button', { name: /^Needs a look 2/ })).toBeInTheDocument()
    expect(within(pills).getByRole('button', { name: /^In progress 2/ })).toBeInTheDocument()
    expect(within(pills).getByRole('button', { name: /^All clear 1/ })).toBeInTheDocument() // Elm Library has no run page, so it is not clear

    await userEvent.click(within(pills).getByRole('button', { name: /^Needs a look/ }))
    await waitFor(() => expect(names()).toHaveLength(2))
    expect(names()).toEqual(expect.arrayContaining(['Trinity School', 'Riverside Deck']))

    await userEvent.click(within(pills).getByRole('button', { name: /^All clear/ }))
    await waitFor(() => expect(names()).toEqual(['Eastfield Plant']))
  })

  it('lists archived projects only under their own pill, in place of a status filter', async () => {
    seed()
    mockProjects.create('Old Depot', OWNER, {}, 'archived')
    renderApp('/projects')
    await cardOf('Trinity School')
    const pills = screen.getByRole('group', { name: 'Show projects' })
    await waitFor(() => expect(within(pills).getByRole('button', { name: /^Archived 1/ })).toBeInTheDocument())
    expect(within(pills).getByRole('button', { name: /^All 4/ })).toBeInTheDocument()
    expect(names()).not.toContain('Old Depot')
    expect(screen.queryByRole('combobox', { name: 'Status' })).not.toBeInTheDocument()

    await userEvent.click(within(pills).getByRole('button', { name: /^Archived/ }))
    await waitFor(() => expect(names()).toEqual(['Old Depot']))

    await userEvent.click(within(pills).getByRole('button', { name: /^All 4/ }))
    await waitFor(() => expect(names()).toHaveLength(4))
  })

  it('searches by name, and the pill counts follow the search', async () => {
    seed()
    renderApp('/projects')
    await cardOf('Trinity School')
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'Elm')
    await waitFor(() => expect(names()).toEqual(['Elm Library']))
    const pills = screen.getByRole('group', { name: 'Show projects' })
    await waitFor(() => expect(within(pills).getByRole('button', { name: /^All 1/ })).toBeInTheDocument())
    expect(within(pills).getByRole('button', { name: /^Needs a look 0/ })).toBeInTheDocument()
  })

  it('sorts by last opened first, then by name, then by most to look at', async () => {
    seed()
    renderApp('/projects')
    await waitFor(() => expect(names()).toEqual(['Eastfield Plant', 'Riverside Deck', 'Trinity School', 'Elm Library']))
    await userEvent.selectOptions(screen.getByLabelText('Sort'), 'name')
    await waitFor(() => expect(names()).toEqual(['Eastfield Plant', 'Elm Library', 'Riverside Deck', 'Trinity School']))
    await userEvent.selectOptions(screen.getByLabelText('Sort'), 'look')
    await waitFor(() => expect(names()[0]).toBe('Trinity School'))
    expect(names()[1]).toBe('Riverside Deck')
  })

  it('offers to clear the search when nothing matches', async () => {
    seed()
    renderApp('/projects')
    await cardOf('Trinity School')
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'zzz')
    expect(await screen.findByText('No projects match')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Clear search and filters' }))
    await waitFor(() => expect(names()).toHaveLength(4))
  })

  it('renames a project on its card', async () => {
    seed()
    renderApp('/projects')
    const card = await cardOf('Elm Library')
    await userEvent.click(within(card).getByRole('button', { name: 'More actions for Elm Library' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    const field = await within(card).findByRole('textbox', { name: 'Rename Elm Library' })
    await waitFor(() => expect(field).toHaveFocus())
    await userEvent.clear(field)
    await userEvent.type(field, 'Elm Avenue Library{Enter}')
    expect(await screen.findByRole('link', { name: 'Elm Avenue Library' })).toBeInTheDocument()
    expect(mockProjects.all.some((p) => p.name === 'Elm Avenue Library')).toBe(true)
  })

  it('leaves the name alone when renaming is cancelled with Escape', async () => {
    seed()
    renderApp('/projects')
    const card = await cardOf('Elm Library')
    await userEvent.click(within(card).getByRole('button', { name: 'More actions for Elm Library' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    const field = await within(card).findByRole('textbox', { name: 'Rename Elm Library' })
    await waitFor(() => expect(field).toHaveFocus())
    await userEvent.type(field, ' X{Escape}')
    expect(await within(card).findByRole('heading', { name: 'Elm Library' })).toBeInTheDocument()
    expect(mockProjects.all.some((p) => p.name === 'Elm Library')).toBe(true)
  })

  it('deletes a project once its name is typed', async () => {
    seed()
    renderApp('/projects')
    const card = await cardOf('Elm Library')
    await userEvent.click(within(card).getByRole('button', { name: 'More actions for Elm Library' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete project' }))
    const dialog = await screen.findByRole('dialog', { name: /Delete “Elm Library”/ })
    expect(within(dialog).getByRole('button', { name: 'Delete project' })).toBeDisabled()
    await userEvent.type(within(dialog).getByLabelText(/Type the project's name/), 'Elm Library')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete project' }))
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Elm Library' })).not.toBeInTheDocument())
  })

  it('offers Open, Rename, Download ABM and Delete in the card menu', async () => {
    seed()
    renderApp('/projects')
    const card = await cardOf('Elm Library')
    await userEvent.click(within(card).getByRole('button', { name: 'More actions for Elm Library' }))
    expect((await screen.findAllByRole('menuitem')).map((i) => i.textContent)).toEqual(['Open', 'Rename', 'Download ABM', 'Delete project'])
  })
})

describe('Projects home when the totals fail', () => {
  it('keeps the list and says the pill totals could not load, with a way to retry', async () => {
    seed()
    let failing = true
    server.use(
      http.get('*/api/v1/projects/counts/', () => (failing ? HttpResponse.json({ detail: 'down' }, { status: 500 }) : undefined)),
    )
    renderApp('/projects')
    expect(await screen.findByRole('link', { name: 'Trinity School' })).toBeInTheDocument()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/totals/i)
    failing = false
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: /^All 4/ })).toBeInTheDocument()
  })
})

describe('New project', () => {
  const pdf = (name: string) => new File(['%PDF-1.7'], name, { type: 'application/pdf' })

  it('lists the PDFs, fills the name from the first, and starts extracting by default', async () => {
    renderApp('/projects')
    await userEvent.click(await screen.findByRole('button', { name: 'New project' }))
    const dialog = await screen.findByRole('dialog', { name: 'New project' })
    expect(within(dialog).getByRole('checkbox', { name: 'Start extracting every page straight away' })).toBeChecked()
    await userEvent.upload(within(dialog).getByLabelText('Choose PDF drawings'), [pdf('Trinity_Midland_Lower_School.pdf'), pdf('Addendum.pdf')])
    expect(within(dialog).getByLabelText('Project name')).toHaveValue('Trinity Midland Lower School')
    expect(within(dialog).getByText('Addendum.pdf')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove Addendum.pdf' }))
    expect(within(dialog).queryByText('Addendum.pdf')).not.toBeInTheDocument()
  })

  it('creates the project and uploads each PDF in turn, asking to run them when ready', async () => {
    renderApp('/projects')
    await userEvent.click(await screen.findByRole('button', { name: 'New project' }))
    const dialog = await screen.findByRole('dialog', { name: 'New project' })
    await userEvent.upload(within(dialog).getByLabelText('Choose PDF drawings'), [pdf('A.pdf'), pdf('B.pdf')])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create project' }))
    await screen.findByRole('heading', { level: 1, name: 'A' })
    expect(upload.calls).toEqual([
      { name: 'A.pdf', runWhenReady: true },
      { name: 'B.pdf', runWhenReady: true },
    ])
  })

  it('does not ask to run them when the box is unticked', async () => {
    renderApp('/projects')
    await userEvent.click(await screen.findByRole('button', { name: 'New project' }))
    const dialog = await screen.findByRole('dialog', { name: 'New project' })
    await userEvent.upload(within(dialog).getByLabelText('Choose PDF drawings'), pdf('A.pdf'))
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Start extracting every page straight away' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create project' }))
    await screen.findByRole('heading', { level: 1, name: 'A' })
    expect(upload.calls).toEqual([{ name: 'A.pdf', runWhenReady: false }])
  })

  it('opens when a PDF is dropped anywhere on the page, named from the file', async () => {
    renderApp('/projects')
    await screen.findByRole('heading', { level: 1, name: 'Projects' })
    const file = pdf('Harbor_Street_Warehouse.pdf')
    fireEvent.dragEnter(window, { dataTransfer: { types: ['Files'], files: [file] } })
    expect(await screen.findByText('Drop PDFs to start a new project')).toBeInTheDocument()
    fireEvent.drop(window, { dataTransfer: { types: ['Files'], files: [file] } })
    const dialog = await screen.findByRole('dialog', { name: 'New project' })
    expect(within(dialog).getByLabelText('Project name')).toHaveValue('Harbor Street Warehouse')
    expect(within(dialog).getByText('Harbor_Street_Warehouse.pdf')).toBeInTheDocument()
  })

  it('ignores a dropped file that is not a PDF', async () => {
    renderApp('/projects')
    await screen.findByRole('heading', { level: 1, name: 'Projects' })
    const file = new File(['x'], 'notes.txt', { type: 'text/plain' })
    fireEvent.drop(window, { dataTransfer: { types: ['Files'], files: [file] } })
    expect(screen.queryByRole('dialog', { name: 'New project' })).not.toBeInTheDocument()
  })
})
