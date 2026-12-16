import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { notify } from '../../components/feedback/toastStore'
import { mockBackend } from '../../test/mockBackend'
import { acceptUpload, mockDrawings } from '../../test/mockDrawings'
import { mockProjects } from '../../test/mockProjects'
import { createTestQueryClient, renderApp } from '../../test/renderApp'
import { ScopeDialog } from './ScopeDialog'

/** Add to ABM and Push to Tekla: one dialog for both, from a page, from the selected pages or for
 *  the whole project, with all members or beams or columns only. */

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

/** A project with page 1 run (processed) and page 2 not run. */
async function projectWithTwoPages() {
  const project = mockProjects.create('Warehouse', OWNER)
  mockBackend.startSession(OWNER)
  await acceptUpload(project.id, new File(['%PDF-1.7 pages:2'], 'GA.pdf'))
  const [run, notRun] = mockDrawings.sets[0]!.pages
  await fetch(`http://localhost/api/v1/drawing-pages/${run!.id}/run-plan/`, { method: 'POST' })
  return { project, run: run!, notRun: notRun! }
}

function renderDialog(props: Partial<React.ComponentProps<typeof ScopeDialog>> & { projectId: string; kind: 'abm' | 'tekla' }) {
  const onClose = vi.fn()
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <ScopeDialog onClose={onClose} {...props} />
    </QueryClientProvider>,
  )
  return onClose
}

describe('the Add to ABM / Push to Tekla dialog', () => {
  it('offers this page, the selected pages and the whole project, with this page chosen first', async () => {
    const { project, run, notRun } = await projectWithTwoPages()
    renderDialog({ kind: 'abm', projectId: project.id, page: { id: run.id, label: 'S-101' }, selected: [run.id, notRun.id] })
    const pages = screen.getByRole('group', { name: 'Which pages' })
    expect(within(pages).getAllByRole('radio').map((r) => r.parentElement?.textContent)).toEqual([
      'This page (S-101)',
      '2 selected pages',
      'Whole project (all extracted pages)',
    ])
    expect(within(pages).getByRole('radio', { name: 'This page (S-101)' })).toBeChecked()
    expect(within(screen.getByRole('group', { name: 'Which members' })).getAllByRole('radio').map((r) => r.parentElement?.textContent)).toEqual([
      'Beams and columns',
      'Beams only',
      'Columns only',
    ])
  })

  it('has only the whole project when opened from the header, and says re-adding counts nothing twice', async () => {
    const { project } = await projectWithTwoPages()
    renderDialog({ kind: 'abm', projectId: project.id })
    expect(within(screen.getByRole('group', { name: 'Which pages' })).getAllByRole('radio')).toHaveLength(1)
    expect(screen.getByText(/nothing is counted twice/)).toBeInTheDocument()
  })

  it('words the note for Tekla differently', async () => {
    const { project } = await projectWithTwoPages()
    renderDialog({ kind: 'tekla', projectId: project.id })
    expect(screen.getByText(/updated in the Tekla model, not created a second time/)).toBeInTheDocument()
  })

  it('adds the whole project and closes, naming how many pages went in', async () => {
    const { project } = await projectWithTwoPages()
    const success = vi.spyOn(notify, 'success')
    const onClose = renderDialog({ kind: 'abm', projectId: project.id })
    await userEvent.click(screen.getByRole('radio', { name: 'Columns only' }))
    await userEvent.click(screen.getByRole('button', { name: 'Add to ABM' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(success).toHaveBeenCalledWith('Added 1 page to the ABM', undefined)
    expect(mockDrawings.sets[0]!.pages[0]).toMatchObject({ status: 'added', abm_beams: false, abm_columns: true })
  })

  it('lists the chosen pages that were not added, and why', async () => {
    const { project, run, notRun } = await projectWithTwoPages()
    const onClose = renderDialog({
      kind: 'abm',
      projectId: project.id,
      selected: [run.id, notRun.id],
      labels: new Map([
        [run.id, 'S-101'],
        [notRun.id, 'S-201'],
      ]),
    })
    await userEvent.click(screen.getByRole('button', { name: 'Add to ABM' }))
    expect(await screen.findByText('S-201')).toBeInTheDocument()
    expect(screen.getByText(/not run yet/)).toBeInTheDocument()
    expect(screen.getByText('Added 1 page to the ABM.')).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('pushes only the beams to Tekla, and notes it on the pages', async () => {
    const { project, run } = await projectWithTwoPages()
    const onClose = renderDialog({ kind: 'tekla', projectId: project.id, selected: [run.id] })
    await userEvent.click(screen.getByRole('radio', { name: 'Beams only' }))
    await userEvent.click(screen.getByRole('button', { name: 'Push to Tekla' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(tekla.pushed[0]).toHaveProperty('beams')
    expect(tekla.pushed[0]).not.toHaveProperty('columns')
    expect(mockDrawings.sets[0]!.pages[0]!.tekla_beams_pushed_at).toBeTruthy()
    expect(mockDrawings.sets[0]!.pages[0]!.tekla_columns_pushed_at).toBeFalsy()
  })

  it('lists the chosen pages not sent to Tekla', async () => {
    const { project, run, notRun } = await projectWithTwoPages()
    renderDialog({ kind: 'tekla', projectId: project.id, selected: [run.id, notRun.id], labels: new Map([[notRun.id, 'S-201']]) })
    await userEvent.click(screen.getByRole('button', { name: 'Push to Tekla' }))
    expect(await screen.findByText('Not sent')).toBeInTheDocument()
    expect(screen.getByText('S-201')).toBeInTheDocument()
  })

  it('opens from the project header', async () => {
    const { project } = await projectWithTwoPages()
    renderApp(`/projects/${project.id}`)
    await screen.findByRole('heading', { level: 1, name: 'Warehouse' })
    await userEvent.click(await screen.findByRole('button', { name: 'Add to ABM' }))
    expect(await screen.findByRole('dialog', { name: 'Add to ABM' })).toBeInTheDocument()
  })

  it('offers neither to a viewer', async () => {
    mockBackend.addUser('viewer@steelo.test', 'member', 'Vik', 'Viewer')
    const project = mockProjects.create('Warehouse', OWNER, { 'viewer@steelo.test': 'viewer' })
    mockBackend.startSession('viewer@steelo.test')
    renderApp(`/projects/${project.id}`)
    await screen.findByRole('heading', { level: 1, name: 'Warehouse' })
    expect(screen.queryByRole('button', { name: 'Add to ABM' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Push to Tekla' })).not.toBeInTheDocument()
  })
})
