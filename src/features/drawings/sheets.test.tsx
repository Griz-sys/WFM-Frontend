import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { mockBackend } from '../../test/mockBackend'
import { acceptUpload, mockDrawings } from '../../test/mockDrawings'
import { mockProjects } from '../../test/mockProjects'
import { renderApp } from '../../test/renderApp'

const OWNER = 'estimator@steelo.test'

async function call(path: string, body?: object) {
  await fetch(`http://localhost/api/v1${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
}

/** Three run pages: two plans (one sharing its "number" with the other) and a detail sheet. */
async function openProject() {
  const project = mockProjects.create('Warehouse', OWNER)
  mockBackend.startSession(OWNER)
  await acceptUpload(project.id, new File(['%PDF-1.7 pages:3'], 'GA.pdf'))
  mockDrawings.sheetRead(1, { kind: 'plan', number: 'S302', title: 'THIRD FLOOR FRAMING PLAN' })
  mockDrawings.sheetRead(2, { kind: 'plan', number: 'AZP3', title: 'ROOF FRAMING PLAN' })
  mockDrawings.sheetRead(3, { kind: 'detail', number: 'AZP3', title: 'DETAILS' })
  for (const page of mockDrawings.sets[0]!.pages) await call(`/drawing-pages/${page.id}/run-plan/`)
  renderApp(`/projects/${project.id}`)
  return screen.findByRole('list', { name: 'Pages' })
}

const card = (n: number) => screen.getByRole('listitem', { name: `Page ${n}` })
const sheets = () => screen.getByRole('group', { name: 'Sheets' })

describe('Sheet names and kinds', () => {
  it('shows each card’s sheet number and name', async () => {
    await openProject()
    expect(await within(card(1)).findByText('S302')).toBeInTheDocument()
    expect(within(card(1)).getByText('THIRD FLOOR FRAMING PLAN')).toBeInTheDocument()
    // A "number" printed on every sheet of a file (a job code) is not the sheet's number.
    expect(within(card(2)).getByText('Page 2')).toBeInTheDocument()
    expect(within(card(2)).getByText('ROOF FRAMING PLAN')).toBeInTheDocument()
    expect(within(card(3)).getByText('DETAILS')).toBeInTheDocument()
  })

  it('splits the pages by kind of sheet: tabs above the grid with their counts', async () => {
    await openProject()
    await within(card(1)).findByText('S302')
    await userEvent.click(within(sheets()).getByRole('button', { name: 'Plans 2' }))
    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Page 3' })).not.toBeInTheDocument())
    expect(card(1)).toBeInTheDocument()
    await userEvent.click(within(sheets()).getByRole('button', { name: 'Details 1' }))
    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Page 1' })).not.toBeInTheDocument())
    await userEvent.click(within(sheets()).getByRole('button', { name: 'All 3' }))
    expect(await screen.findByRole('listitem', { name: 'Page 1' })).toBeInTheDocument()
  })

  it('keeps the tab in the address, so coming back from a page opens the same tab', async () => {
    const project = mockProjects.create('Warehouse', OWNER)
    mockBackend.startSession(OWNER)
    await acceptUpload(project.id, new File(['%PDF-1.7 pages:3'], 'GA.pdf'))
    mockDrawings.sheetRead(3, { kind: 'detail', number: 'D1', title: 'DETAILS' })
    for (const page of mockDrawings.sets[0]!.pages) await call(`/drawing-pages/${page.id}/run-plan/`)
    renderApp(`/projects/${project.id}?tab=detail`)
    await screen.findByRole('listitem', { name: 'Page 3' })
    expect(screen.queryByRole('listitem', { name: 'Page 1' })).not.toBeInTheDocument()
    expect(within(sheets()).getByRole('button', { name: 'Details 1' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('moves a page to another tab, keeps the tab open and puts it back as read', async () => {
    await openProject()
    await within(card(3)).findByText('DETAILS')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Page 3 of GA.pdf' }))
    await userEvent.click(screen.getByRole('button', { name: 'Move the 1 selected pages to another tab' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Plans' }))
    expect(await screen.findByText('1 page moved to Plans')).toBeInTheDocument()
    // Every page is a plan now: no tabs to choose from.
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Sheets' })).not.toBeInTheDocument())

    await userEvent.click(screen.getByRole('checkbox', { name: 'Select Page 3 of GA.pdf' }))
    await userEvent.click(screen.getByRole('button', { name: 'Move the 1 selected pages to another tab' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'As read' }))
    expect(await within(sheets()).findByRole('button', { name: 'Details 1' })).toBeInTheDocument()
  })

  it('lets a person correct a sheet name on its card', async () => {
    await openProject()
    await within(card(1)).findByText('S302')
    await userEvent.click(within(card(1)).getByRole('button', { name: 'Rename Page 1' }))
    const input = await within(card(1)).findByRole('textbox', { name: 'Sheet name, Page 1' })
    await userEvent.clear(input)
    await userEvent.type(input, 'Level 3 framing{Enter}')
    expect(await within(card(1)).findByText('Level 3 framing')).toBeInTheDocument()
  })
})
