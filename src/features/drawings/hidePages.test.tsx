import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { mockBackend } from '../../test/mockBackend'
import { acceptUpload, mockDrawings } from '../../test/mockDrawings'
import { mockProjects } from '../../test/mockProjects'
import { renderApp } from '../../test/renderApp'

const OWNER = 'estimator@steelo.test'

async function projectWithPages() {
  const project = mockProjects.create('Warehouse', OWNER)
  mockBackend.startSession(OWNER)
  await acceptUpload(project.id, new File(['%PDF-1.7 pages:3'], 'GA.pdf'))
  return project
}

const pageCards = () =>
  within(screen.getByRole('list', { name: 'Pages of GA.pdf' }))
    .getAllByRole('listitem')
    .map((li) => li.getAttribute('aria-label'))

describe('Hiding selected pages', () => {
  it('hides only the ticked pages, and can show them again', async () => {
    const project = await projectWithPages()
    renderApp(`/projects/${project.id}`)
    await screen.findByRole('list', { name: 'Pages of GA.pdf' })

    await userEvent.click(screen.getByRole('button', { name: 'Select pages' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select page 1 of GA.pdf' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select page 3 of GA.pdf' }))
    await userEvent.click(screen.getByRole('button', { name: 'Hide selected (2)' }))

    expect(await screen.findByText('2 pages hidden')).toBeInTheDocument()
    await waitFor(() => expect(pageCards()).toEqual(['Page 2']))

    await userEvent.click(await screen.findByRole('button', { name: 'Show hidden pages (2)' }))
    await waitFor(() => expect(pageCards()).toEqual(['Page 1', 'Page 2', 'Page 3']))
    const page1 = screen.getByRole('listitem', { name: 'Page 1' })
    expect(within(page1).getByText('Hidden')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Select pages' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select page 1 of GA.pdf' }))
    await userEvent.click(screen.getByRole('button', { name: 'Show selected (1)' }))
    expect(await screen.findByText('1 page shown again')).toBeInTheDocument()
    expect(mockDrawings.sets[0]!.pages.map((p) => p.hidden)).toEqual([false, false, true])
  })

})

describe('Removing and running selected pages (team, 10 Dec 2026)', () => {
  async function select(...numbers: number[]) {
    await screen.findByRole('list', { name: 'Pages of GA.pdf' })
    await userEvent.click(screen.getByRole('button', { name: 'Select pages' }))
    for (const n of numbers) await userEvent.click(screen.getByRole('checkbox', { name: `Select page ${n} of GA.pdf` }))
  }

  it('removes the ticked pages from the project once confirmed', async () => {
    const project = await projectWithPages()
    renderApp(`/projects/${project.id}`)
    await select(1, 3)
    await userEvent.click(screen.getByRole('button', { name: 'Remove selected (2)' }))
    const dialog = await screen.findByRole('dialog', { name: 'Remove 2 pages from the project?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove pages' }))
    expect(await screen.findByText('2 pages removed')).toBeInTheDocument()
    await waitFor(() => expect(pageCards()).toEqual(['Page 2']))
    expect(screen.getByRole('heading', { name: 'Pages (1)' })).toBeInTheDocument()
  })

  it('runs only the ticked pages, and asks before reading run pages again', async () => {
    const project = await projectWithPages()
    renderApp(`/projects/${project.id}`)
    await select(2)
    await userEvent.click(screen.getByRole('button', { name: 'Run selected (1)' }))
    expect(await screen.findByText('Running 1 page')).toBeInTheDocument()
    await waitFor(() => expect(mockDrawings.sets[0]!.pages.map((p) => p.status)).toEqual(['pending', 'processed', 'pending']))

    await select(1, 2)
    await userEvent.click(screen.getByRole('button', { name: 'Run selected (2)' }))
    const dialog = await screen.findByRole('dialog', { name: 'Run 1 page again?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run selected' }))
    expect(await screen.findByText('Running 2 pages')).toBeInTheDocument()
  })

  it('offers no removal to an editor once batches are assigned to engineers', async () => {
    mockBackend.addUser('ed@steelo.test', 'member', 'Ed', 'Editor')
    const project = mockProjects.create('Warehouse', OWNER, { 'ed@steelo.test': 'editor' })
    mockBackend.startSession(OWNER)
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:3'], 'GA.pdf'))
    const pages = mockDrawings.sets[0]!.pages.map((p) => p.id)
    mockDrawings.assign(mockDrawings.addBatch(project.id, 'Level 1', pages), ['ed@steelo.test'])
    mockBackend.startSession('ed@steelo.test')
    renderApp(`/projects/${project.id}`)
    await select(1)
    expect(screen.getByRole('button', { name: 'Run selected (1)' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Remove selected/ })).not.toBeInTheDocument()
  })
})

