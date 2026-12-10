import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { mockBackend } from '../../test/mockBackend'
import { acceptUpload } from '../../test/mockDrawings'
import { mockProjects } from '../../test/mockProjects'
import { renderApp } from '../../test/renderApp'

const downloadDraftAbm = vi.fn(async () => {})
vi.mock('../../api/abm', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/abm')>()),
  downloadDraftAbm: (...args: unknown[]) => downloadDraftAbm(...(args as [])),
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
    await userEvent.click(screen.getByRole('button', { name: 'Download ABM' }))
    await waitFor(() => expect(downloadDraftAbm).toHaveBeenCalledWith(project.id, 'Warehouse-ABM.xlsx'))
  })
})
