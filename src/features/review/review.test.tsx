import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { mockBackend } from '../../test/mockBackend'
import { acceptUpload, mockDrawings } from '../../test/mockDrawings'
import { mockProjects } from '../../test/mockProjects'
import { preloadRoutes, renderApp } from '../../test/renderApp'
import { server } from '../../test/server'
import { similarSearchPolling } from '../viewer/useSetSimilarSearch'

vi.mock('../viewer/pdf', () => ({ loadPdf: async () => ({ numPages: 3 }) }))
vi.mock('../viewer/PdfPageCanvas', async () => {
  const { useEffect } = await import('react')
  return {
    PdfPageCanvas: ({ zoom, label, onViewport }: { zoom: number; label: string; onViewport?: (vp: unknown) => void }) => {
      useEffect(() => {
        onViewport?.({
          scale: zoom,
          width: 2384 * zoom,
          height: 1684 * zoom,
          convertToViewportRectangle: ([l, b, r, t]: number[]) => [l! * zoom, (1684 - b!) * zoom, r! * zoom, (1684 - t!) * zoom],
          convertToViewportPoint: (x: number, y: number) => [x * zoom, (1684 - y) * zoom],
          convertToPdfPoint: (x: number, y: number) => [x / zoom + 500, 1684 - y / zoom - 400],
        })
      }, [zoom, onViewport])
      return <div role="img" aria-label={label} data-zoom={zoom} />
    },
  }
})

beforeAll(() => preloadRoutes('/projects/p/pages/p'))

const OWNER = 'estimator@steelo.test'

async function openProcessedPage(role: 'owner' | 'viewer' = 'owner') {
  mockBackend.addUser('viewer@steelo.test', 'member', 'Vik', 'Viewer')
  const project = mockProjects.create('Warehouse', OWNER, { 'viewer@steelo.test': 'viewer' })
  mockBackend.startSession(OWNER)
  await acceptUpload(project.id, new File(['%PDF-1.7 pages:1'], 'GA.pdf'))
  const page = mockDrawings.sets[0]!.pages[0]!
  if (role === 'viewer') mockBackend.startSession('viewer@steelo.test')
  const view = renderApp(`/projects/${project.id}/pages/${page.id}`)
  await screen.findByRole('heading', { level: 1, name: /^Page 1 of 1/ })
  // Process the page (as the owner) through the Page tool.
  if (role === 'owner') {
    await userEvent.click(screen.getByRole('tab', { name: /^Page/ }))
    await userEvent.click(within(screen.getByRole('tabpanel')).getByRole('button', { name: 'Run Plan' }))
    await within(screen.getByRole('tabpanel')).findByText('Completed')
    await userEvent.click(screen.getByRole('tab', { name: /^Quantities/ }))
  }
  return { page, project, ...view }
}

const memberButton = (n: number, name = 'W12X26') => screen.getByRole('button', { name: `${name}, member ${n}. Show on drawing` })
const editor = () => screen.getByRole('region', { name: /member \d+$/ })

/** Drags a box on the drawing between two PDF points (the mock page's crop starts at 500, 400). */
async function dragBox([x1, y1]: [number, number], [x2, y2]: [number, number]) {
  const drawing = screen.getByRole('img', { name: /Drawing/ })
  const zoom = Number(drawing.dataset.zoom)
  const screenPoint = (x: number, y: number) => ({ clientX: (x - 500) * zoom, clientY: (1684 - 400 - y) * zoom })
  await userEvent.pointer([
    { keys: '[MouseLeft>]', target: drawing, coords: screenPoint(x1, y1) },
    { target: drawing, coords: screenPoint(x2, y2) },
    { keys: '[/MouseLeft]', target: drawing, coords: screenPoint(x2, y2) },
  ])
}

async function select(n: number, name = 'W12X26') {
  await screen.findByRole('table', { name: /Detected members/ })
  await userEvent.click(screen.getByRole('button', { name: `Edit ${name}, member ${n}` }))
  return editor()
}

describe('Correcting members', () => {
  it('saves a correction, keeps the original visible and records history', async () => {
    await openProcessedPage()
    const panel = await select(1)
    expect(within(panel).getByText(/Detected as W12X26, 60% confidence/)).toBeInTheDocument()

    const section = within(panel).getByLabelText('Section')
    await userEvent.clear(section)
    await userEvent.type(section, 'W12X30')
    await userEvent.type(within(panel).getByLabelText('Length'), "24'-3\"")
    await userEvent.click(within(panel).getByRole('button', { name: 'Save changes' }))

    expect(await within(panel).findByText('Changes saved')).toBeInTheDocument()
    expect(within(panel).getByText('Corrected')).toBeInTheDocument()
    const row = memberButton(1, 'W12X30').closest('tr')!
    expect(within(row).getByText("24'-3\"")).toBeInTheDocument()
    expect(within(row).getByText(/corrected/)).toBeInTheDocument()

    await userEvent.click(within(panel).getByRole('button', { name: 'Show history' }))
    const history = await within(panel).findByRole('list', { name: 'Member history' })
    expect(within(history).getByText('Corrected')).toBeInTheDocument()
  })

  it('shows the studs and camber printed with the label, in the list and the editor', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    const row = memberButton(2).closest('tr')!
    expect(within(row).getByTitle('Studs and camber, as printed with the label')).toHaveTextContent('(12) C=3/4"')
    expect(within(memberButton(1).closest('tr')!).queryByTitle(/Studs and camber/)).not.toBeInTheDocument()
    await userEvent.click(within(row).getByRole('button', { name: 'Edit W12X26, member 2' }))
    expect(within(editor()).getByLabelText('Studs')).toHaveValue('12')
    expect(within(editor()).getByLabelText('Camber')).toHaveValue('3/4"')
  })

  it('corrects the studs and camber', async () => {
    await openProcessedPage()
    const panel = await select(2)
    await userEvent.clear(within(panel).getByLabelText('Studs'))
    await userEvent.type(within(panel).getByLabelText('Studs'), 'many')
    await userEvent.click(within(panel).getByRole('button', { name: 'Save changes' }))
    expect(await within(panel).findByText(/Type the number of studs/)).toBeInTheDocument()

    await userEvent.clear(within(panel).getByLabelText('Studs'))
    await userEvent.type(within(panel).getByLabelText('Studs'), '36, 4, 4')
    await userEvent.clear(within(panel).getByLabelText('Camber'))
    await userEvent.type(within(panel).getByLabelText('Camber'), '1 1/4"')
    await userEvent.click(within(panel).getByRole('button', { name: 'Save changes' }))
    expect(await within(panel).findByText('Changes saved')).toBeInTheDocument()
    const row = memberButton(2).closest('tr')!
    expect(within(row).getByTitle('Studs and camber, as printed with the label')).toHaveTextContent('(36, 4, 4) C=1 1/4"')
  })

  it('types a member as a column, and explains where its length and weight come from', async () => {
    await openProcessedPage()
    const panel = await select(1)
    expect(within(panel).getByText('Weight: needs a length')).toBeInTheDocument()
    await userEvent.selectOptions(within(panel).getByLabelText('Type'), 'column')
    await userEvent.click(within(panel).getByRole('button', { name: 'Save changes' }))
    expect(await within(panel).findByText('Changes saved')).toBeInTheDocument()

    expect(within(panel).getByText('Weight: once its height is known')).toBeInTheDocument()
    expect(within(panel).getByLabelText('Length')).toHaveAttribute('placeholder', 'From levels')
    expect(within(panel).getByText(/length is its storey height/)).toBeInTheDocument()
    const row = memberButton(1).closest('tr')!
    expect(within(row).getByText('From levels')).toBeInTheDocument()
    expect(within(panel).getByRole('group', { name: 'Review decision' })).toHaveClass('member-editor__decisions')
  })

  it('explains an unreadable length next to the field', async () => {
    await openProcessedPage()
    const panel = await select(1)
    await userEvent.type(within(panel).getByLabelText('Length'), 'about ten feet')
    await userEvent.click(within(panel).getByRole('button', { name: 'Save changes' }))
    expect(await within(panel).findByText(/Use feet and inches/)).toBeInTheDocument()
    expect(within(panel).getByLabelText('Length')).toHaveAttribute('aria-invalid', 'true')
  })

  it('rejects without a reason, then shows the decision on the list and drawing', async () => {
    const { container } = await openProcessedPage()
    const panel = await select(2)
    await userEvent.click(within(panel).getByRole('button', { name: 'Reject' }))
    expect(await within(panel).findByText('Marked rejected')).toBeInTheDocument()
    expect(within(memberButton(2).closest('tr')!).getByText('Rejected')).toBeInTheDocument()
    await waitFor(() => expect(container.querySelectorAll('.member-overlay rect')[1]).toHaveAttribute('data-kind', 'rejected'))
  })
})

describe('Page review', () => {
  it('accepts the rest, requires a decision on unsupported types, then locks the page', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    expect(screen.getByRole('button', { name: 'Mark reviewed' })).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: 'Accept all (2)' }))
    const dialog = await screen.findByRole('dialog', { name: 'Accept 2 remaining members?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Accept all remaining' }))
    expect(await screen.findByText('Accepted 2 members')).toBeInTheDocument()
    await screen.findByText(/1 to review/)

    const panel = await select(3, 'HSS6X6X1/4')
    await userEvent.click(within(panel).getByRole('button', { name: 'Unsupported' }))
    await within(panel).findByText('Marked unsupported')

    await waitFor(() => expect(screen.getByRole('button', { name: 'Mark reviewed' })).toBeEnabled())
    await userEvent.click(screen.getByRole('button', { name: 'Mark reviewed' }))
    expect(await screen.findByText(/Page review complete/)).toBeInTheDocument()

    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
    const locked = await select(1)
    expect(within(locked).getByText(/Reopen the review to change members/)).toBeInTheDocument()
    expect(within(locked).queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Reopen review' }))
    expect(await screen.findByRole('button', { name: 'Mark reviewed' })).toBeInTheDocument()
  })

  it('asks before re-running a page that has review work', async () => {
    await openProcessedPage()
    const panel = await select(1)
    await userEvent.click(within(panel).getByRole('button', { name: 'Accept' }))
    await within(panel).findByText('Marked accepted')

    await userEvent.click(screen.getByRole('tab', { name: /^Page/ }))
    await userEvent.click(within(screen.getByRole('tabpanel')).getByRole('button', { name: 'Run again' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Run page 1 again?' })).getByRole('button', { name: 'Run again' }))
    const warning = await screen.findByRole('dialog', { name: 'This page has review work' })
    expect(within(warning).getByText(/keeps their fixes and decisions on the same members/)).toBeInTheDocument()
    await userEvent.click(within(warning).getByRole('button', { name: 'Run again, keeping fixes' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('shows what the re-run changed and the fixes it kept (team, 10 Dec 2026)', async () => {
    await openProcessedPage()
    const panel = await select(1)
    await userEvent.click(within(panel).getByRole('button', { name: 'Accept' }))
    await within(panel).findByText('Marked accepted')
    expect(screen.queryByRole('region', { name: 'Changes since the last run' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('tab', { name: /^Page/ }))
    await userEvent.click(within(screen.getByRole('tabpanel')).getByRole('button', { name: 'Run again' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Run page 1 again?' })).getByRole('button', { name: 'Run again' }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'This page has review work' })).getByRole('button', { name: 'Run again, keeping fixes' }))
    await userEvent.click(screen.getByRole('tab', { name: /^Quantities/ }))

    const changes = await screen.findByRole('region', { name: 'Changes since the last run' })
    expect(within(changes).getByText('1 fix kept')).toBeInTheDocument()
    expect(within(changes).queryByText(/not kept/)).not.toBeInTheDocument()
    await userEvent.click(within(changes).getByRole('button', { name: /Changes since the last run/ }))
    const kept = within(changes).getByRole('list', { name: 'Fixes kept' })
    await userEvent.click(within(kept).getByRole('button', { name: /W12X26 · accepted/ }))
    expect(memberButton(1)).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('Choosing several members', () => {
  const tickBox = (n: number, name = 'W12X26') => screen.getByRole('checkbox', { name: `Choose ${name}, member ${n}` })

  it('accepts the chosen members together', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.click(tickBox(1))
    await userEvent.click(tickBox(2))
    const bar = screen.getByRole('group', { name: 'Chosen members' })
    expect(within(bar).getByText('2 members chosen')).toBeInTheDocument()
    await userEvent.click(within(bar).getByRole('button', { name: 'Accept' }))
    expect(await screen.findByText('Accepted 2 members')).toBeInTheDocument()
    const rows = within(screen.getByRole('table', { name: /Detected members/ })).getAllByRole('row').slice(1)
    expect(rows.map((r) => within(r).queryByText('Accepted') !== null)).toEqual([true, true, false])
    expect(screen.queryByRole('group', { name: 'Chosen members' })).not.toBeInTheDocument() // cleared
  })

  it('rejects the chosen members at once, with no reason to type', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.click(screen.getByRole('checkbox', { name: 'Choose every member listed' }))
    const bar = screen.getByRole('group', { name: 'Chosen members' })
    expect(within(bar).getByText('3 members chosen')).toBeInTheDocument()
    await userEvent.click(within(bar).getByRole('button', { name: 'Reject' }))
    expect(await screen.findByText('Rejected 3 members')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('fills in the values the chosen members share, and Mixed where they differ', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.click(tickBox(1))
    await userEvent.click(tickBox(2))
    await userEvent.click(within(screen.getByRole('group', { name: 'Chosen members' })).getByRole('button', { name: 'Edit…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit 2 members' })
    expect(within(dialog).getByLabelText('Section')).toHaveValue('W12X26') // both W12X26
    expect(within(dialog).getByLabelText('Quantity')).toHaveValue(1)
    const studs = within(dialog).getByLabelText('Studs')
    expect(studs).toHaveValue('') // (12) on one, none on the other
    expect(studs).toHaveAttribute('placeholder', 'Mixed')
    expect(within(dialog).getByRole('button', { name: 'Save 2 members' })).toBeDisabled() // nothing changed yet
  })

  it('edits only the fields filled in, for every chosen member', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.click(tickBox(1))
    await userEvent.click(tickBox(2))
    await userEvent.click(within(screen.getByRole('group', { name: 'Chosen members' })).getByRole('button', { name: 'Edit…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit 2 members' })
    const save = within(dialog).getByRole('button', { name: 'Save 2 members' })
    expect(save).toBeDisabled() // nothing to change yet
    await userEvent.type(within(dialog).getByLabelText('Length'), 'long')
    await userEvent.click(save)
    expect(await within(dialog).findByText(/Use feet and inches/)).toBeInTheDocument()
    await userEvent.clear(within(dialog).getByLabelText('Length'))
    await userEvent.clear(within(dialog).getByLabelText('Section'))
    await userEvent.type(within(dialog).getByLabelText('Section'), 'w14x22')
    await userEvent.selectOptions(within(dialog).getByLabelText('Type'), 'column')
    await userEvent.type(within(dialog).getByLabelText('Studs'), '20')
    await userEvent.type(within(dialog).getByLabelText('Camber'), '1/2"')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Also accept them' }))
    await userEvent.click(save)
    expect(await screen.findByText('2 members changed and accepted')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'W14X22, member 1. Show on drawing' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'W14X22, member 2. Show on drawing' })).toBeInTheDocument()
    expect(within(memberButton(1, 'W14X22').closest('tr')!).getByTitle(/Studs and camber/)).toHaveTextContent('(20) C=1/2"')
    expect(screen.getByRole('button', { name: 'HSS6X6X1/4, member 3. Show on drawing' })).toBeInTheDocument()
  })

  it('offers no tick boxes to viewers', async () => {
    await openProcessedPage('viewer')
    expect(screen.queryByRole('checkbox', { name: /^Choose/ })).not.toBeInTheDocument()
  })

  describe('with a box dragged on the drawing', () => {
    // The mock members' labels are centred at x = 120, 170 and 220 (y = 105).
    const round1and2: [[number, number], [number, number]] = [[100, 120], [200, 90]]

    it('ticks the members inside the box, ready to accept together', async () => {
      await openProcessedPage()
      await screen.findByRole('table', { name: /Detected members/ })
      await userEvent.click(screen.getByRole('button', { name: 'Choose in box' }))
      expect(screen.getByText(/Drag a box around the members to choose/)).toBeInTheDocument()
      await dragBox(...round1and2)
      const bar = await screen.findByRole('group', { name: 'Chosen members' })
      expect(within(bar).getByText('2 members chosen')).toBeInTheDocument()
      expect(tickBox(1)).toBeChecked()
      expect(tickBox(2)).toBeChecked()
      expect(tickBox(3, 'HSS6X6X1/4')).not.toBeChecked()
      expect(screen.getByRole('button', { name: 'Choose in box' })).toHaveAttribute('aria-pressed', 'false') // one box, then done
      await userEvent.click(within(bar).getByRole('button', { name: 'Accept' }))
      expect(await screen.findByText('Accepted 2 members')).toBeInTheDocument()
    })

    it('marks the chosen members on the drawing in words too, not by colour alone', async () => {
      const { container } = await openProcessedPage()
      await screen.findByRole('table', { name: /Detected members/ })
      await userEvent.click(screen.getByRole('button', { name: 'Choose in box' }))
      await dragBox(...round1and2)
      await screen.findByRole('group', { name: 'Chosen members' })
      const chosen = () => container.querySelectorAll('.member-overlay rect[data-chosen]')
      await waitFor(() => expect(chosen()).toHaveLength(2))
      expect(chosen()[0]!.querySelector('title')).toHaveTextContent(/, chosen$/)
      expect(container.querySelectorAll('.member-overlay rect')).toHaveLength(3) // the third is not chosen
    })

    it('adds to the members already ticked in the list', async () => {
      await openProcessedPage()
      await screen.findByRole('table', { name: /Detected members/ })
      await userEvent.click(tickBox(3, 'HSS6X6X1/4'))
      await userEvent.click(screen.getByRole('button', { name: 'Choose in box' }))
      await dragBox(...round1and2)
      const bar = await screen.findByRole('group', { name: 'Chosen members' })
      expect(within(bar).getByText('3 members chosen')).toBeInTheDocument()
    })

    it('says so when the box holds no member, and ticks nothing', async () => {
      await openProcessedPage()
      await screen.findByRole('table', { name: /Detected members/ })
      await userEvent.click(screen.getByRole('button', { name: 'Choose in box' }))
      await dragBox([700, 500], [760, 460])
      expect(await screen.findByText('No members in that box')).toBeInTheDocument()
      expect(screen.queryByRole('group', { name: 'Chosen members' })).not.toBeInTheDocument()
    })

    it('stops choosing when the button is pressed again', async () => {
      await openProcessedPage()
      await screen.findByRole('table', { name: /Detected members/ })
      const button = screen.getByRole('button', { name: 'Choose in box' })
      await userEvent.click(button)
      expect(button).toHaveAttribute('aria-pressed', 'true')
      await userEvent.click(button)
      expect(button).toHaveAttribute('aria-pressed', 'false')
      expect(screen.queryByText(/Drag a box around the members to choose/)).not.toBeInTheDocument()
    })

    it('is not offered to viewers', async () => {
      await openProcessedPage('viewer')
      await screen.findByRole('heading', { level: 1, name: /^Page 1/ })
      expect(screen.queryByRole('button', { name: 'Choose in box' })).not.toBeInTheDocument()
    })
  })
})

describe('Undoing manual changes', () => {
  const undo = () => screen.getByRole('button', { name: 'Undo' })
  const redo = () => screen.getByRole('button', { name: 'Redo' })
  const row = (n: number, name?: string) => within(memberButton(n, name).closest('tr')!)
  const tick = (n: number) => userEvent.click(screen.getByRole('checkbox', { name: `Choose W12X26, member ${n}` }))

  it('takes back an edit, then does it again', async () => {
    await openProcessedPage()
    const panel = await select(1)
    await userEvent.clear(within(panel).getByLabelText('Section'))
    await userEvent.type(within(panel).getByLabelText('Section'), 'W12X30')
    await userEvent.type(within(panel).getByLabelText('Length'), "24'-3\"")
    await userEvent.click(within(panel).getByRole('button', { name: 'Save changes' }))
    await within(panel).findByText('Changes saved')

    await userEvent.click(undo())
    expect(await screen.findByText('Undone: W12X30 edited')).toBeInTheDocument()
    expect(row(1).queryByText("24'-3\"")).not.toBeInTheDocument()
    expect(within(editor()).getByLabelText('Section')).toHaveValue('W12X26') // the open form follows
    expect(within(editor()).getByLabelText('Length')).toHaveValue('')

    await userEvent.click(redo())
    await waitFor(() => expect(memberButton(1, 'W12X30')).toBeInTheDocument())
    expect(row(1, 'W12X30').getByText("24'-3\"")).toBeInTheDocument()
  })

  it('takes back a rejection', async () => {
    await openProcessedPage()
    const panel = await select(2)
    await userEvent.click(within(panel).getByRole('button', { name: 'Reject' }))
    await within(panel).findByText('Marked rejected')
    await userEvent.click(undo())
    expect(await screen.findByText('Undone: W12X26 marked rejected')).toBeInTheDocument()
    expect(row(2).queryByText('Rejected')).not.toBeInTheDocument()
  })

  it('gives each member of a bulk change its own values back, in one step', async () => {
    await openProcessedPage()
    const panel = await select(1)
    await userEvent.click(within(panel).getByRole('button', { name: 'Needs review' }))
    await within(panel).findByText('Marked needs review')
    await tick(1)
    await tick(2)
    await userEvent.click(within(screen.getByRole('group', { name: 'Chosen members' })).getByRole('button', { name: 'Edit…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit 2 members' })
    await userEvent.type(within(dialog).getByLabelText('Studs'), '20')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Also accept them' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save 2 members' }))
    await screen.findByText('2 members changed and accepted')

    await userEvent.click(undo())
    expect(await screen.findByText('Undone: 2 members edited')).toBeInTheDocument()
    expect(row(1).getByText('Needs review')).toBeInTheDocument()
    expect(row(1).queryByTitle(/Studs and camber/)).not.toBeInTheDocument()
    expect(row(2).queryByText('Accepted')).not.toBeInTheDocument()
    expect(row(2).getByTitle(/Studs and camber/)).toHaveTextContent('(12) C=3/4"')
  })

  it('takes back “Accept all”', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.click(screen.getByRole('button', { name: 'Accept all (2)' }))
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Accept all remaining' }))
    await screen.findByText('Accepted 2 members')
    await userEvent.click(undo())
    expect(await screen.findByText('Undone: 2 members marked accepted')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Accept all (2)' })).toBeInTheDocument()
  })

  it('rejects an added member, and says it stays listed', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.click(screen.getByRole('button', { name: '+ Add member' }))
    const form = screen.getByRole('region', { name: 'Add a missed member' })
    await userEvent.type(within(form).getByLabelText('Section'), 'W10X12')
    await userEvent.click(within(form).getByRole('button', { name: 'Add member' }))
    await screen.findByRole('button', { name: 'W10X12, member 4. Show on drawing' })
    await userEvent.click(undo())
    expect(await screen.findByText('Undone: W10X12 added')).toBeInTheDocument()
    expect(screen.getByText(/stays in the list as rejected/)).toBeInTheDocument()
    expect(row(4, 'W10X12').getByText('Rejected')).toBeInTheDocument()
    await userEvent.click(redo())
    await waitFor(() => expect(row(4, 'W10X12').getByText('Accepted')).toBeInTheDocument())
  })

  it('goes back through different kinds of change in the order they were made', async () => {
    await openProcessedPage()
    const panel = await select(1)
    await userEvent.click(within(panel).getByRole('button', { name: 'Accept' }))
    await within(panel).findByText('Marked accepted')
    await userEvent.click((await screen.findAllByRole('button', { name: /^Column 1:/ }))[0]!)
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Remove this column?' })).getByRole('button', { name: 'Remove column' }))
    expect(await screen.findByText('Column (2)')).toBeInTheDocument()
    await waitFor(() => expect(undo()).toHaveAttribute('title', 'Undo: Column removed (Ctrl+Z)'))

    await userEvent.keyboard('{Control>}z{/Control}')
    expect(await screen.findByText('Column (3)')).toBeInTheDocument()
    expect(row(1).getByText('Accepted')).toBeInTheDocument()
    await waitFor(() => expect(undo()).toHaveAttribute('title', 'Undo: W12X26 marked accepted (Ctrl+Z)'))
    await userEvent.keyboard('{Control>}z{/Control}')
    await waitFor(() => expect(row(1).queryByText('Accepted')).not.toBeInTheDocument())
    expect(undo()).toBeDisabled()

    await userEvent.keyboard('{Control>}{Shift>}z{/Shift}{/Control}')
    await waitFor(() => expect(row(1).getByText('Accepted')).toBeInTheDocument())
    await userEvent.keyboard('{Control>}y{/Control}')
    expect(await screen.findByText('Column (2)')).toBeInTheDocument()
  })

  it('leaves Ctrl+Z to a text field being typed in', async () => {
    await openProcessedPage()
    const panel = await select(1)
    await userEvent.click(within(panel).getByRole('button', { name: 'Accept' }))
    await within(panel).findByText('Marked accepted')
    await userEvent.click(within(panel).getByLabelText('Mark'))
    await userEvent.keyboard('{Control>}z{/Control}')
    expect(undo()).toBeEnabled()
    expect(row(1).getByText('Accepted')).toBeInTheDocument()
  })

  it('never overwrites what someone else changed since', async () => {
    const { page } = await openProcessedPage()
    const panel = await select(1)
    await userEvent.click(within(panel).getByRole('button', { name: 'Accept' }))
    await within(panel).findByText('Marked accepted')
    const [listed] = (await (await fetch(`http://localhost/api/v1/drawing-pages/${page.id}/members/`)).json()) as { id: string; version: number }[]
    await fetch(`http://localhost/api/v1/members/${listed!.id}/review/`, { method: 'POST', body: JSON.stringify({ version: listed!.version, status: 'rejected' }) })

    await userEvent.click(undo())
    expect(await screen.findByText(/W12X26 was changed since/)).toBeInTheDocument()
    await waitFor(() => expect(row(1).getByText('Rejected')).toBeInTheDocument())
    expect(undo()).toBeDisabled()
  })

  it('drops a step that can never be undone, and keeps one that failed for now', async () => {
    await openProcessedPage()
    const panel = await select(1)
    await userEvent.click(within(panel).getByRole('button', { name: 'Accept' }))
    await within(panel).findByText('Marked accepted')
    await userEvent.click((await screen.findAllByRole('button', { name: /^Column 1:/ }))[0]!)
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Remove this column?' })).getByRole('button', { name: 'Remove column' }))
    await waitFor(() => expect(undo()).toHaveAttribute('title', 'Undo: Column removed (Ctrl+Z)'))

    const fails = (status: number, code: string) =>
      server.use(http.post('*/api/v1/drawing-pages/:id/columns/remove/', () => HttpResponse.json({ error: { code, message: code } }, { status })))
    fails(503, 'unavailable')
    await userEvent.click(undo())
    expect(await screen.findByText('Could not undo: Column removed')).toBeInTheDocument()
    expect(undo()).toHaveAttribute('title', 'Undo: Column removed (Ctrl+Z)')
    fails(404, 'no_column_here')
    await userEvent.click(undo())
    expect(await screen.findByText(/no longer there/)).toBeInTheDocument()
    expect(undo()).toHaveAttribute('title', 'Undo: W12X26 marked accepted (Ctrl+Z)')
  })

  it('is not offered to viewers', async () => {
    await openProcessedPage('viewer')
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  })
})

describe('Adding a missed member', () => {
  const drawing = () => screen.getByRole('img', { name: /Drawing/ })
  /** A click on the drawing that snaps to nothing (Alt), at these screen pixels. */
  const clickAt = (clientX: number, clientY: number) => fireEvent.click(drawing(), { clientX, clientY, altKey: true })
  /** A box dragged on the drawing with the mouse (and the click the browser sends after it). */
  function drawBox(from: [number, number], to: [number, number]) {
    const at = ([clientX, clientY]: [number, number]) => ({ pointerType: 'mouse', button: 0, clientX, clientY })
    fireEvent.pointerDown(drawing(), at(from))
    fireEvent.pointerMove(drawing(), at(to))
    fireEvent.pointerUp(drawing(), at(to))
    fireEvent.click(drawing(), at(to))
  }
  const boxHint = () => screen.queryByText(/Drag a box round the member’s printed label/)
  const addForm = () => screen.getByRole('region', { name: 'Add a missed member' })
  const lineNotice = () => within(editor()).queryByText(/No line on the drawing/)

  /** The bodies sent to the API, which the mock backend still answers. */
  function sent(method: 'post' | 'patch', path: string) {
    const bodies: Record<string, unknown>[] = []
    server.use(
      http[method](path, async ({ request }) => {
        bodies.push((await request.clone().json()) as Record<string, unknown>)
      }),
    )
    return bodies
  }

  async function startAdding() {
    const view = await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.click(screen.getByRole('button', { name: '+ Add member' }))
    return view
  }

  it('picks two ends on the drawing and sends the line', async () => {
    const bodies = sent('post', '*/api/v1/drawing-pages/:id/members/')
    const { container } = await startAdding()
    expect(screen.getByText('Click the first end of the member · Esc to cancel')).toBeInTheDocument()

    clickAt(10, 20)
    expect(screen.getByText(/Click the second end/)).toBeInTheDocument()
    clickAt(10, 20) // the same point again is no second end
    expect(screen.getByText(/Click the second end/)).toBeInTheDocument()
    clickAt(40, 20)
    expect(within(addForm()).getByText(/Ends picked on the drawing/)).toBeInTheDocument()
    expect(screen.queryByText(/Click the (first|second) end/)).not.toBeInTheDocument()
    expect(container.querySelector('.line-preview line')).toBeInTheDocument()

    // Then a box round the printed label, so that the beam's highlight holds it.
    expect(boxHint()).toBeInTheDocument()
    clickAt(70, 20) // a plain click draws no box
    expect(boxHint()).toBeInTheDocument()
    drawBox([10, 20], [40, 30])
    expect(boxHint()).not.toBeInTheDocument()
    expect(within(addForm()).getByText(/Label boxed on the drawing/)).toBeInTheDocument()
    expect(within(addForm()).getByText(/Ends picked on the drawing/)).toBeInTheDocument()
    expect(container.querySelector('.box-preview rect')).toBeInTheDocument()

    await userEvent.type(within(addForm()).getByLabelText('Section'), 'w10x12')
    await userEvent.click(within(addForm()).getByRole('button', { name: 'Add member' }))

    const row = (await screen.findByRole('button', { name: 'W10X12, member 4. Show on drawing' })).closest('tr')!
    expect(within(row).getByText('Manual')).toBeInTheDocument()
    expect(within(row).getByText('Accepted')).toBeInTheDocument()
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({ member_type: '', geometry: [[600, 1084], [900, 1084]], label_bbox: [600, 984, 900, 1084] })
    expect(bodies[0]).not.toHaveProperty('location')
    // Its label box and the selected member's line are drawn.
    await waitFor(() => expect(container.querySelectorAll('.member-overlay rect')).toHaveLength(4))
    expect(container.querySelector('.member-span line')).toBeInTheDocument()
    expect(container.querySelector('.line-preview')).not.toBeInTheDocument()
    expect(container.querySelector('.box-preview')).not.toBeInTheDocument()
    expect(lineNotice()).not.toBeInTheDocument()
  })

  it('places a column at one point', async () => {
    const bodies = sent('post', '*/api/v1/drawing-pages/:id/members/')
    await startAdding()
    await userEvent.selectOptions(within(addForm()).getByLabelText('Type'), 'column')
    expect(screen.getByText('Click the drawing where the member is · Esc to cancel')).toBeInTheDocument()

    clickAt(10, 20)
    expect(within(addForm()).getByText(/Location picked on the drawing/)).toBeInTheDocument()
    await userEvent.type(within(addForm()).getByLabelText('Section'), 'W10X12')
    await userEvent.click(within(addForm()).getByRole('button', { name: 'Add member' }))

    await screen.findByRole('button', { name: 'W10X12, member 4. Show on drawing' })
    expect(bodies[0]).toMatchObject({ member_type: 'column', location: [600, 1084] })
    expect(bodies[0]).not.toHaveProperty('geometry')
    expect(bodies[0]).not.toHaveProperty('label_bbox')
    expect(lineNotice()).not.toBeInTheDocument()
  })

  it('sets the ends of a beam added without them, keeping the typed length', async () => {
    const bodies = sent('patch', '*/api/v1/members/:id/')
    const { container } = await startAdding()
    await userEvent.keyboard('{Escape}')
    await userEvent.type(within(addForm()).getByLabelText('Section'), 'W10X12')
    await userEvent.type(within(addForm()).getByLabelText('Length'), "12'-6\"")
    await userEvent.click(within(addForm()).getByRole('button', { name: 'Add member' }))
    await screen.findByRole('button', { name: 'W10X12, member 4. Show on drawing' })
    expect(lineNotice()).toBeInTheDocument()

    await userEvent.click(within(editor()).getByRole('button', { name: 'Pick its ends on the drawing' }))
    clickAt(10, 20)
    clickAt(40, 20)

    await waitFor(() => expect(lineNotice()).not.toBeInTheDocument())
    // The drawing is zoomed to 150% on the member just added.
    expect(bodies).toEqual([
      { version: 1, reason: 'Ends picked on the drawing', geometry: [[506.7, 1270.7], [526.7, 1270.7]], length: '3810 mm' },
    ])
    expect(within(editor()).getByLabelText('Length')).toHaveValue("12'-6\"")
    expect(container.querySelector('.member-span line')).toBeInTheDocument()

    // It had no label box, so one is asked for next.
    await waitFor(() => expect(boxHint()).toBeInTheDocument())
    expect(container.querySelectorAll('.member-overlay rect')).toHaveLength(3)
    drawBox([10, 20], [40, 30])
    await waitFor(() => expect(container.querySelectorAll('.member-overlay rect')).toHaveLength(4))
    expect(bodies[1]).toEqual({ version: 2, reason: 'Label boxed on the drawing', label_bbox: [506.7, 1264, 526.7, 1270.7] })

    // Undo takes the box away again. A line cannot be taken away by an edit, so the next Undo
    // says how to remove it instead.
    const undo = () => screen.getByRole('button', { name: 'Undo' })
    await userEvent.click(undo())
    await waitFor(() => expect(container.querySelectorAll('.member-overlay rect')).toHaveLength(3))
    await userEvent.click(undo())
    expect(await screen.findByText(/had no line before/)).toBeInTheDocument()

    await userEvent.click(within(editor()).getByRole('button', { name: 'Restore as added' }))
    await waitFor(() => expect(lineNotice()).toBeInTheDocument())
  })

  it('boxes the printed label of a beam from the editor, or leaves the small box', async () => {
    const bodies = sent('post', '*/api/v1/drawing-pages/:id/members/')
    const patched = sent('patch', '*/api/v1/members/:id/')
    await startAdding()
    clickAt(10, 20)
    clickAt(40, 20)
    await userEvent.keyboard('{Escape}') // nothing printed to box
    expect(boxHint()).not.toBeInTheDocument()
    expect(addForm()).toHaveTextContent('No label boxed yet')
    await userEvent.type(within(addForm()).getByLabelText('Section'), 'W10X12')
    await userEvent.click(within(addForm()).getByRole('button', { name: 'Add member' }))
    await screen.findByRole('button', { name: 'W10X12, member 4. Show on drawing' })
    expect(bodies[0]).not.toHaveProperty('label_bbox')

    await userEvent.click(within(editor()).getByRole('button', { name: 'Box its printed label' }))
    drawBox([10, 20], [40, 30])
    await waitFor(() => expect(patched[0]).toMatchObject({ label_bbox: [506.7, 1264, 526.7, 1270.7] }))
    expect(await within(editor()).findByText('Corrected')).toBeInTheDocument()
  })

  it('Esc cancels picking', async () => {
    await startAdding()
    clickAt(10, 20)
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByText(/Click the (first|second) end/)).not.toBeInTheDocument()
    expect(addForm()).toHaveTextContent('No ends picked yet')
    expect(addForm()).toHaveTextContent('won’t appear in the 3D wireframe')

    // Picking again starts from the first end.
    await userEvent.click(within(addForm()).getByRole('button', { name: 'Pick its ends on the drawing' }))
    expect(screen.getByText(/Click the first end/)).toBeInTheDocument()
  })
})

describe('Pens', () => {
  it('reads the pen of a line clicked and sets it as the project’s member pen', async () => {
    const { project } = await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.click(screen.getByRole('button', { name: 'Pens' }))
    expect(screen.getByText(/Click a line on the drawing to see its pen/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Pen of this line' })
    expect(await within(dialog).findByText(/42 lines drawn with it on this page/)).toBeInTheDocument()
    expect(within(dialog).getByText('1.08 pt · #000000')).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Member lines are this pen' }))
    expect(await screen.findByText(/Pens saved: 1 page running again/)).toBeInTheDocument()
    expect(mockProjects.all.find((p) => p.id === project.id)!.pens).toEqual({ member: [{ width: 1.08, colour: '#000000' }], grid: [], column: [] })
  })

  it('sets the pen of a column clicked as the project’s column pen, as the old Wireframer did', async () => {
    const { project } = await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.click(screen.getByRole('button', { name: 'Pens' }))
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Pen of this line' })
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Columns are this pen' }))
    expect(await screen.findByText(/Pens saved: 1 page running again/)).toBeInTheDocument()
    expect(mockProjects.all.find((p) => p.id === project.id)!.pens).toEqual({ member: [], grid: [], column: [{ width: 1.08, colour: '#000000' }] })
  })

  describe('the line read', () => {
    const highlight = () => document.querySelector<SVGLineElement>('.pen-line-overlay__core')

    async function pickLine() {
      await screen.findByRole('table', { name: /Detected members/ })
      await userEvent.click(screen.getByRole('button', { name: 'Pens' }))
      const drawing = screen.getByRole('img', { name: /Drawing/ })
      await userEvent.click(drawing)
      const dialog = await screen.findByRole('dialog', { name: 'Pen of this line' })
      return { dialog, zoom: Number(drawing.dataset.zoom) }
    }

    it('is highlighted on the drawing (the mock line 150,95 → 450,95), with the dialog movable over a darkened, unblurred page', async () => {
      await openProcessedPage()
      const { dialog, zoom } = await pickLine()
      await within(dialog).findByText(/42 lines drawn with it on this page/)
      const line = highlight()!
      const at = (v: number) => String(Math.round(v * 10) / 10)
      expect(line.getAttribute('x1')).toBe(at(150 * zoom))
      expect(line.getAttribute('y1')).toBe(at((1684 - 95) * zoom))
      expect(line.getAttribute('x2')).toBe(at(450 * zoom))
      expect(line.getAttribute('y2')).toBe(at((1684 - 95) * zoom))
      expect(dialog.querySelector('.dialog__header--movable')).not.toBeNull()
      expect(document.querySelector('.dialog-overlay')).toHaveClass('dialog-overlay--plain')
    })

    it('goes as soon as the pen is sent, before the save comes back', async () => {
      await openProcessedPage()
      let release: () => void = () => {}
      server.use(
        http.post('*/api/v1/projects/:id/pens/', async () => {
          await new Promise<void>((resolve) => (release = resolve))
          return HttpResponse.json({ pens: { member: [], grid: [], column: [] }, queued: [], skipped: [] })
        }),
      )
      const { dialog } = await pickLine()
      await within(dialog).findByText(/42 lines drawn/)
      expect(highlight()).not.toBeNull()
      await userEvent.click(within(dialog).getByRole('button', { name: 'Member lines are this pen' }))
      expect(highlight()).toBeNull()
      expect(screen.getByRole('dialog', { name: 'Pen of this line' })).toBeInTheDocument()
      release()
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Pen of this line' })).not.toBeInTheDocument())
      expect(highlight()).toBeNull()
    })

    it('goes when the dialog is cancelled', async () => {
      await openProcessedPage()
      const { dialog } = await pickLine()
      await within(dialog).findByText(/42 lines drawn/)
      await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      expect(highlight()).toBeNull()
    })

    it('goes when the dialog is closed with Escape', async () => {
      await openProcessedPage()
      const { dialog } = await pickLine()
      await within(dialog).findByText(/42 lines drawn/)
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Pen of this line' })).not.toBeInTheDocument())
      expect(highlight()).toBeNull()
    })

    it('is not drawn when there is no line where the drawing was clicked', async () => {
      await openProcessedPage()
      server.use(
        http.get('*/api/v1/drawing-pages/:id/pen/', () =>
          HttpResponse.json({ error: { code: 'no_line_here', message: 'No line there: click right on the line whose pen you want.' } }, { status: 404 }),
        ),
      )
      const { dialog } = await pickLine()
      await within(dialog).findByText(/No line there/)
      expect(highlight()).toBeNull()
    })
  })
})

/** An item of the toolbar's Grids menu (Add grids, Upload grids). */
async function gridsMenu(item: string) {
  await userEvent.click(screen.getByRole('button', { name: /Grids$/ }))
  await userEvent.click(await screen.findByRole('menuitem', { name: item }))
}

describe('Add grids (as the old Wireframer)', () => {
  it('adds a grid at the point clicked, with its reference and distance, and Undo takes it away', async () => {
    const { page, project, queryClient } = await openProcessedPage()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    // what a grid edit on the page reaches: the project's grid table and export, and the pages' exports
    const refreshed = () => {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['project-grids', project.id] })
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['project-tekla', project.id] })
      expect(invalidate).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['drawing-page'], predicate: expect.any(Function) }))
    }
    await screen.findByRole('table', { name: /Detected members/ })
    await gridsMenu('Add grids (G)')
    expect(screen.getByText(/Click on the drawing where the grid line is/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Add Grid Line' })
    // opens measured from the closest vertical grid (the only one, 1): the point is 350 pt to its
    // right (the test's viewport puts the click at x = 500, grid 1 is at 150), 350 × 96 / 72 = 466 11/16"
    expect(within(dialog).getByLabelText('Reference Grid (Vertical)')).toHaveValue('1')
    expect(within(dialog).getByLabelText('Distance from Ref (ft / in)')).toHaveValue(`38' 10 11/16"`)
    expect(within(dialog).getByRole('button', { name: '+ (Right / Above)' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.type(within(dialog).getByLabelText('Grid Label'), '2')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vertical' }))
    await userEvent.selectOptions(within(dialog).getByLabelText('Reference Grid (Vertical)'), '1')
    await userEvent.clear(within(dialog).getByLabelText('Distance from Ref (ft / in)'))
    await userEvent.type(within(dialog).getByLabelText('Distance from Ref (ft / in)'), "10' 6\"")
    await userEvent.click(within(dialog).getByRole('button', { name: '- (Left / Below)' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add Grid' }))
    expect(await screen.findByText(/Grid “2” added: run the page again when you have finished/)).toBeInTheDocument()
    // shown at once; the page says its columns follow the grids when it runs again
    expect(await screen.findByRole('button', { name: 'Grids changed · run again' })).toBeInTheDocument()
    const [record] = (mockDrawings.sets[0]!.pages[0]!.grid_edits as { grids: Record<string, unknown>[] }).grids
    expect(record).toMatchObject({ label: '2', orientation: 'vertical', reference: '1', distance: "10' 6\"", direction: '-' })
    expect(page.id).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Edit grid 2' })).toBeInTheDocument()
    refreshed()

    invalidate.mockClear()
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit grid 2' })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Redo' })).toBeEnabled()
    refreshed()
  })

  it('adds a grid from the Grids tab, which lists it with how its spacing compares with the printed one', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.click(screen.getByRole('tab', { name: /^Grids/ }))
    const panel = screen.getByRole('tabpanel')
    await userEvent.click(await within(panel).findByRole('button', { name: 'Add grids' }))
    expect(within(panel).getByRole('button', { name: 'Stop adding grids' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Add Grid Line' })
    // not while the form is open: another would swap it and lose what was typed
    expect(within(panel).queryByRole('button', { name: /^Edit grid/ })).not.toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText('Grid Label'), '2')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vertical' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add Grid' }))
    // the export is asked again: grid 2 joins grid 1, and the drawing prints 19'-0" between them
    const all = await within(panel).findByRole('table', { name: 'All spacings' })
    expect(within(all).getByText(/^Differs 19'-0"/)).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: 'Add grids' })).toBeInTheDocument()
    await userEvent.click(within(panel).getByRole('button', { name: 'X grids' }))
    expect(within(panel).getByRole('button', { name: 'Edit grid 2' })).toBeInTheDocument()
  })

  it('leaves the drawing usable while the form is open, and a click outside does not close it', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.keyboard('g')
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Add Grid Line' })
    await userEvent.type(within(dialog).getByLabelText('Grid Label'), 'X1')
    expect(document.querySelector('.dialog-overlay')).toBeNull()

    // a grid line no longer opens its own form over the one being filled in
    expect(screen.queryByRole('button', { name: 'Edit grid A' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    expect(screen.getByRole('dialog', { name: 'Add Grid Line' })).toBeInTheDocument()
    expect(within(dialog).getByLabelText('Grid Label')).toHaveValue('X1')

    // the drawing can still be zoomed
    const drawing = screen.getByRole('img', { name: /Drawing/ })
    const zoom = drawing.getAttribute('data-zoom')
    await userEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    await waitFor(() => expect(drawing.getAttribute('data-zoom')).not.toBe(zoom))
    expect(within(dialog).getByLabelText('Grid Label')).toHaveValue('X1')

    // Escape still closes it, and the grid lines can be edited again
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add Grid Line' })).not.toBeInTheDocument())
    expect(await screen.findByRole('button', { name: 'Edit grid A' })).toBeInTheDocument()
  })

  it('measures again from the closest grid when the orientation changes, or another reference is picked', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.keyboard('g')
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Add Grid Line' })
    // horizontal: the closest is A (y = 95); the point is at y = 1284, 1189 pt above it: 1189 × 96 / 72 = 1585 5/16"
    await userEvent.click(within(dialog).getByRole('button', { name: 'Horizontal' }))
    expect(within(dialog).getByLabelText('Reference Grid (Horizontal)')).toHaveValue('A')
    expect(within(dialog).getByLabelText('Distance from Ref (ft / in)')).toHaveValue(`132' 1 5/16"`)
    // no reference: no distance
    await userEvent.selectOptions(within(dialog).getByLabelText('Reference Grid (Horizontal)'), '—')
    expect(within(dialog).queryByLabelText('Distance from Ref (ft / in)')).not.toBeInTheDocument()
    // and back to a vertical grid: measured from 1 again
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vertical' }))
    expect(within(dialog).getByLabelText('Reference Grid (Vertical)')).toHaveValue('1')
    expect(within(dialog).getByLabelText('Distance from Ref (ft / in)')).toHaveValue(`38' 10 11/16"`)
  })

  it('a click on a grid line edits it; Delete Grid removes it', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.click(await screen.findByRole('button', { name: 'Edit grid A' }))
    let dialog = await screen.findByRole('dialog', { name: 'Edit Grid Line' })
    expect(within(dialog).getByLabelText('Grid Label')).toHaveValue('A')
    expect(within(dialog).getByRole('button', { name: 'Horizontal' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.clear(within(dialog).getByLabelText('Grid Label'))
    await userEvent.type(within(dialog).getByLabelText('Grid Label'), 'B')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Grid' }))
    expect(await screen.findByText(/Grid “B” updated/)).toBeInTheDocument()

    await userEvent.click(await screen.findByRole('button', { name: 'Edit grid B' }))
    dialog = await screen.findByRole('dialog', { name: 'Edit Grid Line' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete Grid' }))
    const confirm = await screen.findByRole('dialog', { name: 'Delete grid “B”?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Delete grid' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Edit grid B' })).not.toBeInTheDocument())
  })

  it('G starts adding a grid; a diagonal takes its slope from two points picked', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.keyboard('g')
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    let dialog = await screen.findByRole('dialog', { name: 'Add Grid Line' })
    await userEvent.type(within(dialog).getByLabelText('Grid Label'), 'X1')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Diagonal' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Pick Points for Slope' }))
    expect(screen.queryByRole('dialog', { name: 'Add Grid Line' })).not.toBeInTheDocument()
    expect(screen.getByText(/Click a second point on the grid line/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('img', { name: /Drawing/ }), { clientX: 120, clientY: 60 })
    dialog = await screen.findByRole('dialog', { name: 'Add Grid Line' })
    expect(within(dialog).getByLabelText('Grid Label')).toHaveValue('X1')
    expect(within(dialog).getByLabelText(/^Slope/)).not.toHaveValue('')
  })

  it('uploads a grids file from Tekla: previewed, then the grids of the page get its distances', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await gridsMenu('Upload grids…')
    const dialog = await screen.findByRole('dialog', { name: 'Upload grids' })
    const file = new File(['COORDINATES\nX: 0 20\'-0"\nY: 0 20\'-0"\nLABELS\nX: 1 4\nY: A\n'], 'grids.txt', { type: 'text/plain' })
    await userEvent.upload(within(dialog).getByLabelText('Grids file'), file)
    const table = await within(dialog).findByRole('table', { name: /grids in the file/ })
    const rows = within(table).getAllByRole('row').slice(1).map((r) => r.textContent)
    expect(rows).toEqual(['1Measured from', "4Not on this page: left out", "A140' 0\"40' 1\"Gets the file’s distance"])
    expect(mockDrawings.sets[0]!.pages[0]!.grid_edits ?? null).toEqual(null) // a preview changes nothing
    await userEvent.click(within(dialog).getByRole('button', { name: 'Apply to 1 grid' }))
    expect(await screen.findByText(/Distances from the grids file set on 1 grid/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Upload grids' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled()
  })

  it('uses the grid distances typed on any page on every page drawing the same grids', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await gridsMenu('Use grid distances on all pages')
    expect(await screen.findByText('Grid distances used on 2 pages')).toBeInTheDocument()
    expect(await screen.findByText(/1 running again; 1 left as they are/)).toBeInTheDocument()
  })

  it('a label already on the page is refused', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await gridsMenu('Add grids (G)')
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Add Grid Line' })
    await userEvent.type(within(dialog).getByLabelText('Grid Label'), '1')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add Grid' }))
    expect(await within(dialog).findByText(/Grid labels must be unique/)).toBeInTheDocument()
  })
})

describe('Removing a column', () => {
  it('removes a column found wrongly, and Undo brings it back', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    const [first] = await screen.findAllByRole('button', { name: /^Column 1:/ })
    expect(screen.getByText('Column (3)')).toBeInTheDocument()
    await userEvent.click(first!)
    const dialog = await screen.findByRole('dialog', { name: 'Remove this column?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove column' }))
    expect(await screen.findByText('Column (2)')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await screen.findByText('Column (3)')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
  })

  it('finds the columns drawn like one removed, after confirming', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    const [first] = await screen.findAllByRole('button', { name: /^Column 1:/ })
    await userEvent.click(first!)
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Remove this column?' })).getByRole('button', { name: 'Remove column' }))
    await screen.findByText('Column (2)')
    await userEvent.click(screen.getByRole('button', { name: 'Remove all like this' }))
    // The mock's other columns are a square and a round tube: none drawn like the "I".
    const dialog = await screen.findByRole('dialog', { name: 'No other column is drawn like it' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'OK' }))
    expect(screen.getByText('Column (2)')).toBeInTheDocument()
  })

  it('offers no removal to viewers', async () => {
    await openProcessedPage('viewer')
    await screen.findByRole('heading', { level: 1, name: /^Page 1/ })
    expect(screen.queryByRole('button', { name: /^Column \d+:/ })).not.toBeInTheDocument()
  })
})

describe('Page area', () => {
  /** Drag a box on the drawing from one PDF point to another (the stand-in viewport's mapping). */
  async function dragBox([x1, y1]: [number, number], [x2, y2]: [number, number]) {
    const drawing = screen.getByRole('img', { name: /Drawing/ })
    const zoom = Number(drawing.dataset.zoom)
    const screenPoint = (x: number, y: number) => ({ clientX: (x - 500) * zoom, clientY: (1684 - 400 - y) * zoom })
    await userEvent.pointer([
      { keys: '[MouseLeft>]', target: drawing, coords: screenPoint(x1, y1) },
      { target: drawing, coords: screenPoint(x2, y2) },
      { keys: '[/MouseLeft]', target: drawing, coords: screenPoint(x2, y2) },
    ])
  }

  it('counts only the members inside the box drawn, and clears it again', async () => {
    const { container } = await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.click(screen.getByRole('button', { name: 'Area' }))
    expect(screen.getByText(/around the part of the sheet to count/)).toBeInTheDocument()
    await dragBox([100, 200], [200, 50]) // around members 1 and 2 (labels at x 120, 170)
    const confirm = await screen.findByRole('dialog', { name: 'Count only inside this area?' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Save area and run again' }))
    expect(await screen.findByText('Area saved: the page is running again')).toBeInTheDocument()

    const page = mockDrawings.sets[0]!.pages[0]!
    expect(page.area).toEqual([100, 50, 200, 200])
    await waitFor(() => expect(container.querySelector('.area-overlay')).not.toBeNull())
    const hss = memberButton(3, 'HSS6X6X1/4').closest('tr')!
    await waitFor(() => expect(within(hss).getByText('Rejected')).toBeInTheDocument())

    await userEvent.click(screen.getByRole('button', { name: 'Clear area' }))
    const clear = await screen.findByRole('dialog', { name: 'Count the whole sheet again?' })
    await userEvent.click(within(clear).getByRole('button', { name: 'Clear area and run again' }))
    await waitFor(() => expect(container.querySelector('.area-overlay')).toBeNull())
    expect(page.area).toBeNull()
  })

  it('asks before replacing review work', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.click(screen.getByRole('button', { name: /^Accept all \(/ }))
    await userEvent.click(within(await screen.findByRole('dialog', { name: /^Accept \d+ remaining/ })).getByRole('button', { name: 'Accept all remaining' }))
    await screen.findByText(/^Accepted \d+ members?/)
    await userEvent.click(screen.getByRole('button', { name: 'Area' }))
    await dragBox([100, 200], [200, 50])
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Count only inside this area?' })).getByRole('button', { name: 'Save area and run again' }))
    const warning = await screen.findByRole('dialog', { name: 'This page has review work' })
    await userEvent.click(within(warning).getByRole('button', { name: 'Run again, keeping fixes' }))
    await waitFor(() => expect(mockDrawings.sets[0]!.pages[0]!.area).toEqual([100, 50, 200, 200]))
  })

  it('offers no area to viewers', async () => {
    await openProcessedPage('viewer')
    expect(screen.queryByRole('button', { name: 'Area' })).not.toBeInTheDocument()
  })
})

describe('Remove in box', () => {
  it('removes the columns and members in a box, and Undo brings them back', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    expect(screen.getByText('Column (3)')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Remove in box' }))
    expect(screen.getByText(/Drag a box around the false finds to remove/)).toBeInTheDocument()
    await dragBox([440, 120], [480, 80]) // round the "I" column at (460, 95)
    const dialog = await screen.findByRole('dialog', { name: 'Remove what is in this box?' })
    expect(within(dialog).getByLabelText(/1 column/)).toBeChecked()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText(/Removed 1 column/)).toBeInTheDocument()
    expect(await screen.findByText('Column (2)')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await screen.findByText('Column (3)')).toBeInTheDocument()
  })

  it('deletes the grids with a bubble in the box, and Undo brings them back', async () => {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.click(screen.getByRole('button', { name: 'Remove in box' }))
    await dragBox([130, 640], [170, 600]) // round grid 1's bubble at (150, 620)
    const dialog = await screen.findByRole('dialog', { name: 'Remove what is in this box?' })
    expect(within(dialog).getByLabelText(/1 grid \(1\)/)).toBeChecked()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText(/Removed .*1 grid/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await screen.findByText('Undone: Box removal')).toBeInTheDocument()
  })

  it('offers no box removal to viewers', async () => {
    await openProcessedPage('viewer')
    await screen.findByRole('heading', { level: 1, name: /^Page 1/ })
    expect(screen.queryByRole('button', { name: 'Remove in box' })).not.toBeInTheDocument()
  })
})

// Find similar is hidden for now (SHOW_FIND_SIMILAR in PageViewerPage): un-skip when it returns.
describe.skip('Find similar', () => {
  beforeEach(() => {
    similarSearchPolling.intervalMs = 20 // the job is polled every 2 s in the app
  })

  /** Counts requests by path while the test runs. */
  function countRequests() {
    const seen: string[] = []
    server.events.on('request:start', ({ request }) => seen.push(`${request.method} ${new URL(request.url).pathname}`))
    onTestFinished(() => server.events.removeAllListeners())
    return (pattern: RegExp) => seen.filter((r) => pattern.test(r)).length
  }

  async function findOnPage() {
    await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.click(screen.getByRole('button', { name: 'Find similar' }))
    expect(screen.getByText(/around a column symbol Steelo missed/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    expect(await screen.findByText(/3 columns added on this page/)).toBeInTheDocument()
  }

  it('adds the columns drawn like the one clicked, then searches the whole set as a job', async () => {
    const count = countRequests()
    await findOnPage()
    await userEvent.click(screen.getByRole('button', { name: 'Also on every plan of this set' }))
    expect(await screen.findByText(/Searching every plan of this set/)).toBeInTheDocument()
    expect(await screen.findByText(/5 columns added on 1 page\./)).toBeInTheDocument()
    expect(count(/^POST .*\/find-similar-columns\/jobs\/$/)).toBe(1)
    expect(count(/^POST .*\/find-similar-columns\/$/)).toBe(1) // the page search only: no synchronous set search
    expect(count(/^GET .*\/similar-columns-jobs\/[^/]+\/$/)).toBeGreaterThanOrEqual(2) // polled until done
    // Polling stops once the job has ended.
    const polls = count(/^GET .*\/similar-columns-jobs\//)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(count(/^GET .*\/similar-columns-jobs\//)).toBe(polls)
  })

  it('refreshes the pages when the job ends, without downloading the drawing again', async () => {
    const count = countRequests()
    await findOnPage()
    await waitFor(() => expect(count(/\/drawing-pages\/[^/]+\/file\/$/)).toBe(1))
    const listsBefore = count(/^GET .*\/drawing-sets\/[^/]+\/pages\/$/)
    await userEvent.click(screen.getByRole('button', { name: 'Also on every plan of this set' }))
    expect(await screen.findByText(/5 columns added on 1 page\./)).toBeInTheDocument()
    await waitFor(() => expect(count(/^GET .*\/drawing-sets\/[^/]+\/pages\/$/)).toBeGreaterThan(listsBefore))
    expect(count(/\/drawing-pages\/[^/]+\/file\/$/)).toBe(1)
  })

  it('follows the search already running on the set instead of failing', async () => {
    let polls = 0
    server.use(
      http.post('*/api/v1/drawing-pages/:id/find-similar-columns/jobs/', () =>
        HttpResponse.json(
          { error: { code: 'similar_search_running', message: 'A search of this drawing set is already running.', details: { job_id: 'theirs' }, request_id: 'r' } },
          { status: 409 },
        ),
      ),
      http.get('*/api/v1/similar-columns-jobs/theirs/', () => {
        polls += 1
        const done = polls >= 3
        return HttpResponse.json({
          ...JOB,
          id: 'theirs',
          status: done ? 'completed' : 'processing',
          progress: done ? 100 : 50,
          stage: 'Searching',
          pages_total: 4,
          pages_done: done ? 4 : 2,
          result: done ? { added: 7, pages: [{ page_id: 'p2', page_number: 2, added: 4 }, { page_id: 'p3', page_number: 3, added: 3 }], template: { width_pt: 6, height_pt: 3 } } : null,
        })
      }),
    )
    await findOnPage()
    await userEvent.click(screen.getByRole('button', { name: 'Also on every plan of this set' }))
    expect(await screen.findByText(/Searching every plan of this set: 2 of 4 plans/)).toBeInTheDocument()
    expect(await screen.findByText(/7 columns added on 2 pages\./)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says why a search stopped part-way, with what it added before', async () => {
    const message = 'The set was too large to search in one go: the plans searched so far are kept. Search again to finish it.'
    server.use(
      http.get('*/api/v1/similar-columns-jobs/:id/', ({ params }) =>
        HttpResponse.json({
          ...JOB,
          id: params.id,
          status: 'failed',
          error_code: 'timed_out',
          error_message: message,
          pages_total: 12,
          pages_done: 5,
          result: { added: 2, pages: [{ page_id: 'p2', page_number: 2, added: 2 }], template: { width_pt: 6, height_pt: 3 } },
        }),
      ),
    )
    const count = countRequests()
    await findOnPage()
    const listsBefore = count(/^GET .*\/drawing-sets\/[^/]+\/pages\/$/)
    await userEvent.click(screen.getByRole('button', { name: 'Also on every plan of this set' }))
    expect(await screen.findByText(`${message} 2 columns added on 1 page before it stopped.`)).toBeInTheDocument()
    // Columns were added before it stopped: the pages are refreshed.
    await waitFor(() => expect(count(/^GET .*\/drawing-sets\/[^/]+\/pages\/$/)).toBeGreaterThan(listsBefore))
  })

  it('shows the search again when the person leaves the page and comes back', async () => {
    const view = await openProcessedPage()
    await screen.findByRole('table', { name: /Detected members/ })
    await userEvent.click(screen.getByRole('button', { name: 'Find similar' }))
    await userEvent.click(screen.getByRole('img', { name: /Drawing/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Also on every plan of this set' }))
    expect(await screen.findByText(/Searching every plan of this set/)).toBeInTheDocument()

    await view.router.navigate(`/projects/${mockProjects.all[0]!.id}`)
    await screen.findByRole('heading', { level: 1, name: 'Warehouse' })
    await view.router.navigate(`/projects/${mockProjects.all[0]!.id}/pages/${view.page.id}`)
    expect(await screen.findByText(/5 columns added on 1 page\./)).toBeInTheDocument()
  })

  it("shows the backend's message when there is nothing to match", async () => {
    server.use(
      http.post('*/api/v1/drawing-pages/:id/find-similar-columns/jobs/', () =>
        HttpResponse.json({ error: { code: 'no_symbol', message: 'Nothing is drawn there to match.', details: {}, request_id: 'r' } }, { status: 409 }),
      ),
    )
    await findOnPage()
    await userEvent.click(screen.getByRole('button', { name: 'Also on every plan of this set' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing is drawn there to match.')
    expect(screen.queryByText(/Searching every plan/)).not.toBeInTheDocument()
  })
})

const JOB = {
  page: 'p1',
  drawing_set: 's1',
  point: [500, 500],
  progress: 0,
  stage: '',
  result: null,
  error_code: '',
  error_message: '',
  requested_by: null,
  created_at: '2026-10-26T09:00:00Z',
  started_at: null,
  finished_at: null,
}

describe('Permissions', () => {
  it('viewers see members read-only', async () => {
    await openProcessedPage() // the owner processes the page
    await screen.findByRole('table', { name: /Detected members/ })
    cleanup()
    mockBackend.startSession('viewer@steelo.test')
    renderApp(`/projects/${mockProjects.all[0]!.id}/pages/${mockDrawings.sets[0]!.pages[0]!.id}`)
    const panel = await select(1)
    expect(within(panel).queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
    expect(within(panel).queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument()
    expect(within(panel).getByLabelText('Section')).toBeDisabled()
    expect(screen.queryByRole('button', { name: '+ Add member' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Find similar' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Accept all \(/ })).not.toBeInTheDocument()
  })
})
