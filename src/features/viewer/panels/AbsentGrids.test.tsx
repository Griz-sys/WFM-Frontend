import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'

import type { AbsentGrid, AbsentGridChange, AbsentGrids as Answer } from '../../../api/types'
import { toastStore } from '../../../components/feedback/toastStore'
import { absentGrid, absentMember } from '../../../test/absentGrid'
import { createTestQueryClient } from '../../../test/renderApp'
import { server } from '../../../test/server'
import { MEMBER_CHANGE } from '../../review/useMemberCache'
import { useAbsentGrids } from '../useAbsentGrids'
import { AbsentGrids } from './AbsentGrids'

const URL = '*/api/v1/drawing-pages/p1/absent-grids/'
const EDITS = { grids: [], deleted: ['9'], absent_ignored: ['Z'] }

const beam = absentMember('m1')
const both = absentMember('m2', { designation: 'W12X26', at: ['start', 'end'], gap_display: '0\'-0 1/2"' })
const column = absentMember('m3', { designation: 'HSS6X6X1/4', member_type: 'column', at: ['start'] })
const members = [beam, both, column]

/** Serves ``grids`` and records what is saved. ``list`` can be replaced between answers. */
function serve(grids: AbsentGrid[], reason: Answer['reason'] = null) {
  const backend = { list: grids, asked: 0, sent: [] as AbsentGridChange[] }
  server.use(
    http.get(URL, () => {
      backend.asked += 1
      return HttpResponse.json({ reason, grids: backend.list })
    }),
    http.post(URL, async ({ request }) => {
      backend.sent.push((await request.json()) as AbsentGridChange)
      const ignored = backend.sent.filter((c) => c.action === 'ignore').map((c) => c.label)
      return HttpResponse.json({ id: 'p1', grid_edits: { ...EDITS, absent_ignored: [...EDITS.absent_ignored, ...ignored] } })
    }),
  )
  return backend
}

const refuse = (status: number, code: string, message: string, details = {}) =>
  server.use(http.post(URL, () => HttpResponse.json({ error: { code, message, details, request_id: 'r' } }, { status })))

function setup({ canEdit = true } = {}) {
  const onSaved = vi.fn()
  const onHoverMember = vi.fn()
  const client = createTestQueryClient()
  // the viewer holds the page, whose grid edits a change records for Undo
  client.setQueryData(['drawing-page', 'p1'], { id: 'p1', grid_edits: EDITS })
  function Harness({ runId = 'r1', shown = true }: { runId?: string; shown?: boolean }) {
    const absent = useAbsentGrids({
      pageId: 'p1',
      runId,
      enabled: true,
      shown,
      onSaved: (saved) => {
        onSaved(saved)
        void client.invalidateQueries({ queryKey: ['drawing-page', 'p1'] })
      },
    })
    return (
      <>
        <AbsentGrids absent={absent} canEdit={canEdit} onHoverMember={onHoverMember} />
        <output data-testid="drawing">{JSON.stringify({ preview: absent.preview, lit: [...(absent.lit ?? [])] })}</output>
      </>
    )
  }
  const tree = (props: { runId?: string; shown?: boolean } = {}) => (
    <QueryClientProvider client={client}>
      <Harness {...props} />
    </QueryClientProvider>
  )
  const { rerender } = render(tree())
  const drawing = () => JSON.parse(screen.getByTestId('drawing').textContent!) as { preview: unknown[]; lit: string[] }
  return { client, onSaved, onHoverMember, drawing, rerender: (props: Parameters<typeof tree>[0]) => rerender(tree(props)) }
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const press = async (name: string | RegExp) => userEvent.click(await screen.findByRole('button', { name }))
const TITLE = /^Not drawn on this plan/
const header = () => button(TITLE)
const unfold = () => press(TITLE)
const review = () => screen.getByRole('group', { name: 'Members to snap to grid C' })
const box = (name: RegExp) => within(review()).getByRole('checkbox', { name })
const ticks = () => within(review()).getAllByRole<HTMLInputElement>('checkbox').map((c) => c.checked)

describe('Absent grids: the list', () => {
  it('says how many members end at a grid, where it is, and which sheets draw it', async () => {
    serve([
      absentGrid(members),
      absentGrid([beam], { label: 'D', sheets: [{ page_id: 'a', page_number: 4, sheet_number: '' }, { page_id: 'b', page_number: 5, sheet_number: 'S-102' }] }),
      absentGrid([beam], { label: 'E', sheets: [] }),
    ])
    setup()
    await unfold()
    const section = await screen.findByRole('region', { name: TITLE })
    const rows = within(section).getAllByRole('listitem').map((r) => r.textContent)
    expect(rows[0]).toContain('Grid C · 3 members end here')
    expect(rows[0]).toContain('30\'-0" from B · drawn on S-101')
    expect(rows[1]).toContain('Grid D · 1 member ends here')
    expect(rows[1]).toContain('drawn on page 4, S-102')
    expect(rows[2]).not.toContain('drawn on')
  })

  it('names the first three sheets when many draw the grid, and says how many more do', async () => {
    const sheets = (n: number) => Array.from({ length: n }, (_, i) => ({ page_id: `${i}`, page_number: i + 1, sheet_number: `S-${i + 1}` }))
    serve([absentGrid([beam], { sheets: sheets(17) }), absentGrid([beam], { label: 'D', sheets: sheets(4) })])
    setup()
    await unfold()
    expect(await screen.findByText(/drawn on S-1, S-2, S-3 and 14 more$/)).toHaveAttribute('title', expect.stringContaining('S-17'))
    expect(screen.getByText(/drawn on S-1, S-2, S-3, S-4$/)).toBeInTheDocument()
  })

  it('counts the snapped members of a used grid, and folds the ignored ones away', async () => {
    serve([absentGrid([{ ...beam, snapped: true }, both], { state: 'used' }), absentGrid([beam], { label: 'D', state: 'ignored' })])
    setup()
    await unfold()
    expect(await screen.findByText(/1 of 2 members snapped/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Offer again: grid D' })).toBeNull()
    expect(button('Ignored (1)')).toHaveAttribute('aria-expanded', 'false')
    await press('Ignored (1)')
    expect(button('Offer again: grid D')).toBeInTheDocument()
  })

  it('offers only Remove for a used grid that no member ends at any more', async () => {
    serve([absentGrid([], { state: 'used' })])
    setup()
    await unfold()
    expect(await screen.findByText(/no members end here/)).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toEqual([header(), button('Remove grid C')])
  })

  it('says why grids cannot be compared', async () => {
    serve([], 'no_shared_grids')
    setup()
    expect(await screen.findByText(/its scale or a shared grid is missing/)).toBeInTheDocument()
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('shows nothing on a sheet that is not a plan', async () => {
    const backend = serve([], 'not_a_plan')
    setup()
    await waitFor(() => expect(backend.asked).toBe(1))
    expect(screen.queryByText(/missing/)).toBeNull()
    expect(screen.queryByRole('region')).toBeNull()
  })

  it('has no controls without edit rights', async () => {
    serve([absentGrid(members), absentGrid([beam], { label: 'D', state: 'used' })])
    setup({ canEdit: false })
    await unfold()
    expect(await screen.findByText(/3 members end here/)).toBeInTheDocument()
    expect(screen.getAllByRole('button')).toEqual([header()])
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('says when it could not be loaded, and loads on a retry', async () => {
    server.use(http.get(URL, () => HttpResponse.json({ error: { code: 'forbidden', message: 'No access.', details: {} } }, { status: 403 })))
    setup()
    expect(await screen.findByRole('alert')).toHaveTextContent('No access.')
    serve([absentGrid(members)])
    await press('Try again')
    expect(await screen.findByText(/3 members end here/)).toBeInTheDocument()
  })
})

describe('Absent grids: folding', () => {
  it('is folded at first, with how many grids there are of each kind in its header', async () => {
    serve([
      absentGrid(members),
      absentGrid([beam], { label: 'D' }),
      absentGrid([beam], { label: 'E', state: 'used' }),
      absentGrid([beam], { label: 'F', state: 'ignored' }),
    ])
    setup()
    expect(await screen.findByRole('button', { name: 'Not drawn on this plan 2 to review · 1 added · 1 ignored' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText(/3 members end here/)).not.toBeVisible()
    await unfold()
    expect(header()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(/3 members end here/)).toBeVisible()
    await userEvent.click(header())
    expect(screen.getByText(/3 members end here/)).not.toBeVisible()
  })

  it('leaves out of its header the kinds it has none of', async () => {
    serve([absentGrid(members)])
    setup()
    expect(await screen.findByRole('button', { name: 'Not drawn on this plan 1 to review' })).toBeInTheDocument()
  })

  it('stays open as the list changes', async () => {
    const backend = serve([absentGrid(members), absentGrid([beam], { label: 'D' })])
    setup()
    await unfold()
    backend.list = [absentGrid(members, { state: 'ignored' }), absentGrid([beam], { label: 'D' })]
    await press('Ignore grid C')
    expect(await screen.findByRole('button', { name: 'Not drawn on this plan 1 to review · 1 ignored' })).toHaveAttribute('aria-expanded', 'true')
  })

  it('closes the open review as it folds, and takes its preview off the drawing', async () => {
    serve([absentGrid(members)])
    const { drawing, onHoverMember } = setup()
    await unfold()
    await press('Review grid C')
    expect(drawing().lit).toEqual(['m1', 'm2', 'm3'])
    await userEvent.click(header())
    expect(drawing()).toEqual({ preview: [], lit: [] })
    expect(onHoverMember).toHaveBeenLastCalledWith(null)
    expect(header()).toHaveFocus()
    await unfold()
    expect(button('Review grid C')).toHaveAttribute('aria-expanded', 'false')
  })

  it('stays open while members are being snapped, so a refusal is seen', async () => {
    serve([absentGrid(members)])
    let answer = () => {}
    const gate = new Promise<void>((done) => (answer = done))
    server.use(
      http.post(URL, async () => {
        await gate
        return HttpResponse.json({ error: { code: 'page_processing', message: 'The page is being processed.', details: {}, request_id: 'r' } }, { status: 409 })
      }),
    )
    setup()
    await unfold()
    await press('Review grid C')
    await press('Snap 3 members')
    await userEvent.click(header())
    expect(header()).toHaveAttribute('aria-expanded', 'true')
    answer()
    const refusal = await screen.findByRole('alert')
    expect(refusal).toHaveTextContent('The page is being processed.')
    expect(refusal).toBeVisible()
  })
})

describe('Absent grids: the review', () => {
  it('starts with every member ticked and named by its section, end and gap', async () => {
    serve([absentGrid(members)])
    setup()
    await unfold()
    await press('Review grid C')
    expect(ticks()).toEqual([true, true, true])
    expect(box(/^W16X26 · end · 0'-1 1\/4" away$/)).toBeChecked()
    expect(box(/^W12X26 · both ends · 0'-0 1\/2" away$/)).toBeChecked()
    expect(box(/^HSS6X6X1\/4 · column ·/)).toBeChecked()
  })

  it('snaps only the members left ticked, and hands over the edits from before for Undo', async () => {
    const backend = serve([absentGrid(members)])
    const { onSaved } = setup()
    await unfold()
    await press('Review grid C')
    await userEvent.click(box(/^W12X26/))
    expect(screen.getByText('Unticked members stay where they are.')).toBeInTheDocument()
    await press('Snap 2 members')
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(backend.sent).toEqual([{ label: 'C', action: 'snap', members: ['m1', 'm3'] }])
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ pageId: 'p1', before: EDITS, label: 'Grid “C” added, 2 members snapped to it' }))
    expect(screen.queryByRole('group')).toBeNull()
  })

  it('cannot snap with none ticked', async () => {
    serve([absentGrid(members)])
    setup()
    await unfold()
    await press('Review grid C')
    await press('Select none')
    expect(ticks()).toEqual([false, false, false])
    expect(button('Snap 0 members')).toBeDisabled()
    await userEvent.click(box(/^W16X26/))
    expect(button('Snap 1 member')).toBeEnabled()
    await press('Select all')
    expect(button('Snap 3 members')).toBeEnabled()
  })

  it('starts from the snapped members when they are changed', async () => {
    const backend = serve([absentGrid([{ ...beam, snapped: true }, both, column], { state: 'used' })])
    setup()
    await unfold()
    await press('Change members of grid C')
    expect(ticks()).toEqual([true, false, false])
    await userEvent.click(box(/^HSS/))
    await press('Snap 2 members')
    await waitFor(() => expect(backend.sent).toEqual([{ label: 'C', action: 'snap', members: ['m1', 'm3'] }]))
  })

  it('opens one grid at a time', async () => {
    serve([absentGrid(members), absentGrid([beam], { label: 'D' })])
    setup()
    await unfold()
    await press('Review grid C')
    await press('Review grid D')
    expect(screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Members to snap to grid D'])
    expect(button('Review grid C')).toHaveAttribute('aria-expanded', 'false')
    expect(button('Review grid D')).toHaveAttribute('aria-expanded', 'true')
  })

  it('previews the grid and its ticked members on the drawing until it closes', async () => {
    serve([absentGrid(members)])
    const { drawing, rerender } = setup()
    await unfold()
    await press('Review grid C')
    await userEvent.click(box(/^W12X26/))
    expect(drawing().preview).toContainEqual({ kind: 'line', a: [640, 300], b: [640, 1500] })
    expect(drawing().preview).toContainEqual({ kind: 'label', at: [640, 1500], text: 'Grid C' })
    expect(drawing().lit).toEqual(['m1', 'm3'])
    await press('Cancel')
    expect(drawing()).toEqual({ preview: [], lit: [] })
    // another tab, or another page (its run differs)
    for (const away of [{ shown: false }, { runId: 'r2' }]) {
      await press('Review grid C')
      rerender(away)
      expect(drawing()).toEqual({ preview: [], lit: [] })
      rerender({})
      await screen.findByRole('button', { name: 'Review grid C' })
      expect(drawing()).toEqual({ preview: [], lit: [] })
    }
  })

  it('lights a member while its row is hovered or focused, and no longer once the review closes', async () => {
    serve([absentGrid(members)])
    const { onHoverMember } = setup()
    await unfold()
    await press('Review grid C')
    await userEvent.hover(box(/^W12X26/))
    expect(onHoverMember).toHaveBeenLastCalledWith('m2')
    await userEvent.unhover(box(/^W12X26/))
    expect(onHoverMember).toHaveBeenLastCalledWith(null)
    box(/^HSS/).focus()
    expect(onHoverMember).toHaveBeenLastCalledWith('m3')
    await press('Cancel')
    expect(onHoverMember).toHaveBeenLastCalledWith(null)
  })
})

describe('Absent grids: Ignore, Offer again, Remove', () => {
  it.each([
    ['Ignore grid C', 'offered', 'ignore', 'Grid “C” ignored'],
    ['Remove grid C', 'used', 'reset', 'Grid “C” removed'],
    ['Offer again: grid C', 'ignored', 'reset', 'Grid “C” offered again'],
  ] as const)('%s', async (name, state, action, label) => {
    const backend = serve([absentGrid(members, { state })])
    const { onSaved } = setup()
    await unfold()
    if (state === 'ignored') await press('Ignored (1)')
    await press(name)
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ label, before: EDITS })))
    expect(backend.sent).toEqual([{ label: 'C', action }])
  })

  it('says in a notification why it was refused', async () => {
    serve([absentGrid(members)])
    refuse(409, 'page_processing', 'The page is being processed.')
    setup()
    await unfold()
    await press('Ignore grid C')
    await waitFor(() => expect(toastStore.getSnapshot()).toEqual([expect.objectContaining({ tone: 'error', description: 'The page is being processed.' })]))
  })
})

describe('Absent grids: one change at a time', () => {
  it('says it is checking until the first answer', async () => {
    serve([absentGrid(members)])
    setup()
    expect(screen.getByText(/Checking for grids/)).toBeInTheDocument()
    expect(await screen.findByRole('region', { name: TITLE })).toBeInTheDocument()
    expect(screen.queryByText(/Checking for grids/)).toBeNull()
  })

  it('records each change against the page as the last save left it', async () => {
    serve([absentGrid(members), absentGrid([beam], { label: 'D' })])
    const { onSaved } = setup()
    await unfold()
    await press('Ignore grid C')
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    await press('Ignore grid D')
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2))
    expect(onSaved.mock.calls[1]![0].before).toEqual({ ...EDITS, absent_ignored: ['Z', 'C'] })
  })

  it('saves nothing while another change to the page is saving, and shows it', async () => {
    const backend = serve([absentGrid(members), absentGrid([beam], { label: 'D', state: 'used' })])
    const { client } = setup()
    await unfold()
    await press('Review grid C')
    let finish = () => {}
    const other = client.getMutationCache().build(client, { mutationKey: MEMBER_CHANGE, mutationFn: () => new Promise<void>((done) => (finish = done)) })
    const running = other.execute(undefined)
    for (const name of ['Ignore grid C', 'Remove grid D', 'Snap 3 members']) {
      await waitFor(() => expect(button(name)).toHaveAttribute('aria-disabled', 'true'))
      await userEvent.click(button(name))
    }
    expect(backend.sent).toEqual([])
    finish()
    await running
    await waitFor(() => expect(button('Ignore grid C')).not.toHaveAttribute('aria-disabled'))
  })

  it('leaves focus on the button when the change is refused', async () => {
    serve([absentGrid(members)])
    refuse(409, 'page_processing', 'The page is being processed.')
    setup()
    await unfold()
    await press('Ignore grid C')
    await waitFor(() => expect(toastStore.getSnapshot()).toHaveLength(1))
    expect(button('Ignore grid C')).toHaveFocus()
  })
})

describe('Absent grids: a refused save', () => {
  it('keeps the review open with its ticks and says why', async () => {
    const backend = serve([absentGrid(members)])
    refuse(400, 'validation_error', 'Some fields are invalid.', { members: ['One of the members is not at grid C.'] })
    const { onSaved } = setup()
    await unfold()
    await press('Review grid C')
    await userEvent.click(box(/^W12X26/))
    await press('Snap 2 members')
    expect(await screen.findByRole('alert')).toHaveTextContent('One of the members is not at grid C.')
    expect(ticks()).toEqual([true, false, true])
    expect(button('Snap 2 members')).toBeEnabled()
    expect(onSaved).not.toHaveBeenCalled()
    expect(backend.asked).toBe(1)
    expect(toastStore.getSnapshot()).toEqual([])
  })

  it('loads the list again when the grid is no longer offered, keeping the reason and the ticks on screen', async () => {
    const backend = serve([absentGrid(members)])
    refuse(400, 'validation_error', 'Some fields are invalid.', { label: ['Grid C can’t be offered here any more.'] })
    setup()
    await unfold()
    await press('Review grid C')
    await userEvent.click(box(/^W12X26/))
    backend.list = []
    await press('Snap 2 members')
    expect(await screen.findByRole('alert')).toHaveTextContent('Grid C can’t be offered here any more.')
    await waitFor(() => expect(backend.asked).toBe(2))
    expect(ticks()).toEqual([true, false, true])
    await press('Cancel')
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull())
  })
})

describe('Absent grids: focus', () => {
  it('moves into the review, and back to the button of its row on Cancel', async () => {
    serve([absentGrid(members)])
    setup()
    await unfold()
    await press('Review grid C')
    expect(review()).toHaveFocus()
    await press('Cancel')
    expect(button('Review grid C')).toHaveFocus()
  })

  it('goes back to the button of its row after a save, which stays as the row changes', async () => {
    const backend = serve([absentGrid(members)])
    setup()
    await unfold()
    await press('Review grid C')
    backend.list = [absentGrid(members.map((m) => ({ ...m, snapped: true })), { state: 'used' })]
    await press('Snap 3 members')
    expect(await screen.findByRole('button', { name: 'Change members of grid C' })).toHaveFocus()
  })

  it('goes to Review after Remove, not to the Ignore button that takes its place', async () => {
    const backend = serve([absentGrid(members, { state: 'used' })])
    setup()
    await unfold()
    await screen.findByRole('button', { name: 'Remove grid C' })
    backend.list = [absentGrid(members)]
    await press('Remove grid C')
    expect(await screen.findByRole('button', { name: 'Review grid C' })).toHaveFocus()
  })

  it('goes to the header of the section when the row is gone', async () => {
    const backend = serve([absentGrid(members), absentGrid([beam], { label: 'D' })])
    setup()
    await unfold()
    await screen.findByRole('button', { name: 'Ignore grid C' })
    backend.list = [absentGrid(members, { state: 'ignored' }), absentGrid([beam], { label: 'D' })]
    await press('Ignore grid C')
    await screen.findByRole('button', { name: 'Ignored (1)' })
    expect(header()).toHaveFocus()
  })
})
