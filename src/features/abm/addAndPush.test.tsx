import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { mockBackend } from '../../test/mockBackend'
import { acceptUpload, mockDrawings } from '../../test/mockDrawings'
import { mockProjects } from '../../test/mockProjects'
import { renderApp } from '../../test/renderApp'

/** Add to ABM and Push to Tekla, per page or for the whole project, all members or beams or
 *  columns only (detailing team, 10 Dec 2026). */

const tekla = vi.hoisted(() => ({ pushed: [] as Record<string, unknown>[] }))
vi.mock('../viewer/tekla', async (original) => ({
  ...(await original<typeof import('../viewer/tekla')>()),
  pushToTekla: async (payload: Record<string, unknown>) => {
    tekla.pushed.push(payload)
    return { ok: true, grids: 1, beams: 'beams' in payload ? 1 : 0, columns: 'columns' in payload ? 1 : 0, errors: [] }
  },
}))

const OWNER = 'estimator@steelo.test'

beforeEach(() => {
  tekla.pushed = []
})

/** A project with page 1 run (processed, not reviewed) and page 2 not run. */
async function openProject() {
  const project = mockProjects.create('Warehouse', OWNER)
  mockBackend.startSession(OWNER)
  await acceptUpload(project.id, new File(['%PDF-1.7 pages:2'], 'GA.pdf'))
  const page = mockDrawings.sets[0]!.pages[0]!
  await fetch(`http://localhost/api/v1/drawing-pages/${page.id}/run-plan/`, { method: 'POST' })
  renderApp(`/projects/${project.id}`)
  await screen.findByRole('heading', { level: 1, name: 'Warehouse' })
  const card = await screen.findByRole('listitem', { name: 'Page 1' })
  return { project, page, card }
}

async function pick(trigger: string, item: string, within_?: HTMLElement) {
  const scope = within_ ? within(within_) : screen
  await userEvent.click(await scope.findByRole('button', { name: trigger }))
  await userEvent.click(await screen.findByRole('menuitem', { name: item }))
}

describe('Add to ABM and Push to Tekla', () => {
  it('adds a processed page to the ABM from its card, beams then columns', async () => {
    const { card } = await openProject()
    await pick('Add to ABM — page 1', 'Beams only', card)
    expect(await within(card).findByText('ABM: beams')).toBeInTheDocument()
    await pick('Add to ABM — page 1', 'Columns only', card)
    expect(await within(card).findByText('ABM: beams, columns')).toBeInTheDocument()
  })

  it("pushes a page's columns only to Tekla from its card, and the card says so", async () => {
    const { card } = await openProject()
    await pick('Push to Tekla — page 1', 'Columns only', card)
    await waitFor(() => expect(tekla.pushed).toHaveLength(1))
    expect(tekla.pushed[0]).toHaveProperty('columns')
    expect(tekla.pushed[0]).not.toHaveProperty('beams')
    expect(await within(card).findByText(/^Tekla: columns/)).toBeInTheDocument()
  })

  it('adds and pushes the whole project from the header', async () => {
    const { card } = await openProject()
    await pick('Add to ABM', 'All')
    expect(await screen.findByText('Added 1 page to the ABM')).toBeInTheDocument()
    expect(await within(card).findByText('ABM: beams, columns')).toBeInTheDocument()

    await pick('Push to Tekla', 'Beams only')
    await waitFor(() => expect(tekla.pushed).toHaveLength(1))
    expect(tekla.pushed[0]).toHaveProperty('beams')
    expect(tekla.pushed[0]).not.toHaveProperty('columns')
    expect(await within(card).findByText(/^Tekla: beams/)).toBeInTheDocument()
  })

  it('offers neither to a viewer', async () => {
    mockBackend.addUser('viewer@steelo.test', 'member', 'Vik', 'Viewer')
    const project = mockProjects.create('Warehouse', OWNER, { 'viewer@steelo.test': 'viewer' })
    mockBackend.startSession('viewer@steelo.test')
    renderApp(`/projects/${project.id}`)
    await screen.findByRole('heading', { level: 1, name: 'Warehouse' })
    expect(screen.queryByRole('button', { name: /^Add to ABM/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Push to Tekla/ })).not.toBeInTheDocument()
  })
})
