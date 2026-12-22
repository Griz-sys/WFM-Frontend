import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { mockBackend } from '../../test/mockBackend'
import { acceptUpload, mockDrawings } from '../../test/mockDrawings'
import { mockProjects } from '../../test/mockProjects'
import { renderApp } from '../../test/renderApp'

const OWNER = 'estimator@steelo.test'

async function projectWithPages(pages = 3) {
  const project = mockProjects.create('Warehouse', OWNER)
  mockBackend.startSession(OWNER)
  await acceptUpload(project.id, new File([`%PDF-1.7 pages:${pages}`], 'GA.pdf'))
  return project
}

async function open(projectId: string) {
  renderApp(`/projects/${projectId}`)
  await screen.findAllByRole('listitem', { name: 'Page 1' })
}

const pageCards = () =>
  within(screen.getByRole('list', { name: 'Pages' }))
    .queryAllByRole('listitem', { name: /^Page \d/ })
    .map((li) => li.getAttribute('aria-label'))
/** Ticks a page's box. Shift is held across calls only by one ``userEvent.setup()`` instance. */
const tick = (n: number, user: Pick<typeof userEvent, 'click'> = userEvent) => user.click(screen.getByRole('checkbox', { name: `Select Page ${n} of GA.pdf` }))
const bar = () => within(screen.getByRole('toolbar', { name: 'Selected pages' }))
async function chooseMore(item: string) {
  await userEvent.click(bar().getByRole('button', { name: 'More for the selected pages' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: item }))
}

describe('Selecting pages', () => {
  it('picks a range with Shift-click, from the last page ticked', async () => {
    await open((await projectWithPages(5)).id)
    const user = userEvent.setup()
    await tick(2, user)
    await user.keyboard('{Shift>}')
    await tick(4, user)
    await user.keyboard('{/Shift}')
    expect(bar().getByText('3 pages selected')).toBeInTheDocument()
    for (const n of [2, 3, 4]) expect(screen.getByRole('checkbox', { name: `Select Page ${n} of GA.pdf` })).toBeChecked()
    for (const n of [1, 5]) expect(screen.getByRole('checkbox', { name: `Select Page ${n} of GA.pdf` })).not.toBeChecked()
  })

  it('picks a range upwards too, and Shift with nothing picked before picks just that page', async () => {
    await open((await projectWithPages(4)).id)
    const user = userEvent.setup()
    await user.keyboard('{Shift>}')
    await tick(3, user)
    await user.keyboard('{/Shift}')
    expect(bar().getByText('1 page selected')).toBeInTheDocument()
    await user.keyboard('{Shift>}')
    await tick(1, user)
    await user.keyboard('{/Shift}')
    expect(bar().getByText('3 pages selected')).toBeInTheDocument()
  })

  it('selects every page shown, and Escape clears the selection', async () => {
    await open((await projectWithPages(3)).id)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all' }))
    expect(bar().getByText('3 pages selected')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('toolbar', { name: 'Selected pages' })).not.toBeInTheDocument())
    expect(screen.getByRole('checkbox', { name: 'Select Page 2 of GA.pdf' })).not.toBeChecked()
  })

  it('clears the selection with its own button, and the filters come back', async () => {
    await open((await projectWithPages(2)).id)
    await tick(1)
    expect(screen.queryByRole('group', { name: 'Show pages' })).not.toBeInTheDocument()
    await userEvent.click(bar().getByRole('button', { name: 'Clear selection' }))
    expect(screen.getByRole('group', { name: 'Show pages' })).toBeInTheDocument()
  })

  it('offers no selection to a viewer', async () => {
    mockBackend.addUser('viewer@steelo.test', 'member', 'Vik', 'Viewer')
    const project = mockProjects.create('Warehouse', OWNER, { 'viewer@steelo.test': 'viewer' })
    mockBackend.startSession(OWNER)
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:2'], 'GA.pdf'))
    mockBackend.startSession('viewer@steelo.test')
    await open(project.id)
    expect(screen.queryByRole('checkbox', { name: /^Select/ })).not.toBeInTheDocument()
  })
})

describe('Filtering pages', () => {
  it('filters by pill and by sheet number or name', async () => {
    const project = await projectWithPages(3)
    await open(project.id)
    await userEvent.click(within(screen.getByRole('listitem', { name: 'Page 1' })).getByRole('button', { name: 'Run extraction' }))
    await within(screen.getByRole('listitem', { name: 'Page 1' })).findByText(/beams?/)

    const pills = screen.getByRole('group', { name: 'Show pages' })
    await userEvent.click(within(pills).getByRole('button', { name: /^Needs a look 1/ }))
    expect(pageCards()).toEqual(['Page 1'])
    await userEvent.click(within(pills).getByRole('button', { name: /^Not run 2/ }))
    expect(pageCards()).toEqual(['Page 2', 'Page 3'])
    await userEvent.click(within(pills).getByRole('button', { name: /^All 3/ }))
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search pages' }), 'page 3')
    expect(pageCards()).toEqual(['Page 3'])
  })
})

describe('Hiding selected pages', () => {
  it('hides only the ticked pages, and can show them again', async () => {
    await open((await projectWithPages()).id)
    await tick(1)
    await tick(3)
    await chooseMore('Hide pages')

    expect(await screen.findByText('2 pages hidden')).toBeInTheDocument()
    await waitFor(() => expect(pageCards()).toEqual(['Page 2']))

    await userEvent.click(await screen.findByRole('button', { name: 'Page options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Show hidden pages (2)' }))
    await waitFor(() => expect(pageCards()).toEqual(['Page 1', 'Page 2', 'Page 3']))
    expect(within(screen.getByRole('listitem', { name: 'Page 1' })).getByText('Hidden')).toBeInTheDocument()

    await tick(1)
    await chooseMore('Show pages again')
    expect(await screen.findByText('1 page shown again')).toBeInTheDocument()
    expect(mockDrawings.sets[0]!.pages.map((p) => p.hidden)).toEqual([false, false, true])
  })
})

describe('Deleting and running selected pages', () => {
  it('deletes the ticked pages once confirmed, saying their members leave the ABM', async () => {
    await open((await projectWithPages()).id)
    await tick(1)
    await tick(3)
    await userEvent.click(bar().getByRole('button', { name: 'Delete selected pages' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete 2 pages?' })
    expect(within(dialog).getByText(/taken out of the ABM/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete pages' }))
    expect(await screen.findByText('2 pages deleted')).toBeInTheDocument()
    await waitFor(() => expect(pageCards()).toEqual(['Page 2']))
    expect(screen.getByRole('region', { name: 'Pages (1)' })).toBeInTheDocument()
  })

  it('deletes one page from its card', async () => {
    await open((await projectWithPages(2)).id)
    await userEvent.click(within(screen.getByRole('listitem', { name: 'Page 2' })).getByRole('button', { name: 'Delete Page 2' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete this page?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete page' }))
    expect(await screen.findByText('Page deleted')).toBeInTheDocument()
    await waitFor(() => expect(pageCards()).toEqual(['Page 1']))
  })

  it('runs only the ticked pages, and asks before reading run pages again', async () => {
    await open((await projectWithPages()).id)
    await tick(2)
    await userEvent.click(bar().getByRole('button', { name: 'Run extraction' }))
    expect(await screen.findByText('Running 1 page')).toBeInTheDocument()
    await waitFor(() => expect(mockDrawings.sets[0]!.pages.map((p) => p.status)).toEqual(['pending', 'processed', 'pending']))

    await tick(1)
    await tick(2)
    await userEvent.click(bar().getByRole('button', { name: 'Run extraction' }))
    const dialog = await screen.findByRole('dialog', { name: 'Run 1 page again?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run selected' }))
    expect(await screen.findByText('Running 2 pages')).toBeInTheDocument()
  })

  it('asks again about a page people edited, and runs it keeping their fixes', async () => {
    const project = await projectWithPages(1)
    await open(project.id)
    await userEvent.click(within(screen.getByRole('listitem', { name: 'Page 1' })).getByRole('button', { name: 'Run extraction' }))
    await within(screen.getByRole('listitem', { name: 'Page 1' })).findByText(/beams?/)
    // someone fixed a member on the page
    const page = mockDrawings.sets[0]!.pages[0]!
    await fetch(`http://localhost/api/v1/drawing-pages/${page.id}/accept-all/`, { method: 'POST' })

    await tick(1)
    await userEvent.click(bar().getByRole('button', { name: 'Run extraction' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Run 1 page again?' })).getByRole('button', { name: 'Run selected' }))
    const edits = await screen.findByRole('dialog', { name: '1 page has edits' })
    expect(within(edits).getByText(/carries those fixes over to the new run/)).toBeInTheDocument()
    await userEvent.click(within(edits).getByRole('button', { name: 'Run again, keeping the fixes' }))
    await waitFor(() => expect(screen.getAllByText('Running 1 page')).not.toHaveLength(0))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('offers no deleting to an editor once batches are assigned to engineers', async () => {
    mockBackend.addUser('ed@steelo.test', 'member', 'Ed', 'Editor')
    const project = mockProjects.create('Warehouse', OWNER, { 'ed@steelo.test': 'editor' })
    mockBackend.startSession(OWNER)
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:3'], 'GA.pdf'))
    const pages = mockDrawings.sets[0]!.pages.map((p) => p.id)
    mockDrawings.assign(mockDrawings.addBatch(project.id, 'Level 1', pages), ['ed@steelo.test'])
    mockBackend.startSession('ed@steelo.test')
    await open(project.id)
    await tick(1)
    expect(bar().getByRole('button', { name: 'Run extraction' })).toBeInTheDocument()
    expect(bar().queryByRole('button', { name: 'Delete selected pages' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete Page 1' })).not.toBeInTheDocument()
  })
})
