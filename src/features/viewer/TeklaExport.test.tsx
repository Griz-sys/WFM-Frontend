import { render as rtlRender, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PageTekla } from '../../api/types'
import { notify } from '../../components/feedback/toastStore'
import { TeklaExport } from './TeklaExport'

const mocks = vi.hoisted(() => ({ data: null as unknown as PageTekla, downloads: [] as string[], pushed: [] as unknown[] }))

vi.mock('../../api/wireframe', () => ({ getPageTekla: async () => mocks.data }))
vi.mock('./tekla', async (original) => ({
  ...(await original<typeof import('./tekla')>()),
  downloadText: (_: string, name: string) => mocks.downloads.push(name),
  pushToTekla: async (payload: unknown) => {
    mocks.pushed.push(payload)
    return { ok: true, grids: 1, beams: 1, columns: 0, errors: [] }
  },
}))

const LEVEL = 'The page has no level elevation.'

// The warning links to the project's grid table, so the component needs a router.
const render = (ui: ReactElement) => rtlRender(<MemoryRouter>{ui}</MemoryRouter>)

/** Picks Push to Tekla from the Export menu and confirms the "check the grids" warning. */
async function pushAndConfirm() {
  await userEvent.click(screen.getByRole('button', { name: 'Export' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Push to Tekla' }))
  const dialog = await screen.findByRole('dialog', { name: 'Check the grids first' })
  await userEvent.click(within(dialog).getByRole('button', { name: 'Push to Tekla' }))
}

beforeEach(() => {
  mocks.downloads = []
  mocks.pushed = []
  mocks.data = {
    pages: ['p1'],
    not_sent: [],
    file_stem: '02=Stru_p15',
    beams_csv: 'COMPONENT_ID…',
    columns_csv: 'COMPONENT_ID…',
    grids_csv: 'index,direction,values,labels…',
    payload: { replaceExisting: true, beams: [{ profile: 'W12X26' }] },
    classes: { b1: '3' },
    counts: { beams: 1, columns: 0, grids: 0, skipped: 1 },
    skipped: [{ id: 'x', kind: 'column', designation: '', reasons: [LEVEL] }],
    elevation_assumed: false,
    reference_assumed: false,
    grid_spacing: { from_table: [], order_differs: [] },
  }
})

describe('TeklaExport', () => {
  it('downloads the CSV of each kind the page has', async () => {
    const success = vi.spyOn(notify, 'success')
    render(<TeklaExport projectId="x" pageId="p1" />)
    await userEvent.click(screen.getByRole('button', { name: 'Export' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Export CSV' }))
    await waitFor(() => expect(mocks.downloads).toEqual(['beams_02=Stru_p15.csv']))
    expect(success).toHaveBeenCalledWith('Exported 1 beam, 0 columns and 0 grid lines', `1 left out: ${LEVEL} (1)`)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('asks to check the grids first, and pushes nothing until confirmed', async () => {
    render(<TeklaExport projectId="x" pageId="p1" />)
    await userEvent.click(screen.getByRole('button', { name: 'Export' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Push to Tekla' }))
    const dialog = await screen.findByRole('dialog', { name: 'Check the grids first' })
    expect(within(dialog).getByRole('link', { name: 'grid table' })).toHaveAttribute('href', '/projects/x/wireframe#grids')
    expect(mocks.pushed).toEqual([])
  })

  it('pushes nothing when the warning is cancelled', async () => {
    render(<TeklaExport projectId="x" pageId="p1" />)
    await userEvent.click(screen.getByRole('button', { name: 'Export' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Push to Tekla' }))
    const dialog = await screen.findByRole('dialog', { name: 'Check the grids first' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(mocks.pushed).toEqual([])
  })

  it('pushes the payload to Tekla once the warning is confirmed', async () => {
    const success = vi.spyOn(notify, 'success')
    render(<TeklaExport projectId="x" pageId="p1" />)
    await pushAndConfirm()
    await waitFor(() => expect(mocks.pushed).toEqual([mocks.data.payload]))
    expect(success).toHaveBeenCalledWith('Pushed to Tekla: grids 1, 1 beam, 0 columns', `1 left out: ${LEVEL} (1)`)
  })

  it('pushes the columns only, with the grids, when asked', async () => {
    mocks.data = { ...mocks.data, payload: { grids: {}, beams: [{ profile: 'W12X26' }], columns: [{ profile: 'W10X33' }] } }
    render(<TeklaExport projectId="x" pageId="p1" />)
    await userEvent.click(screen.getByRole('button', { name: 'Export' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Push columns only' }))
    const dialog = await screen.findByRole('dialog', { name: 'Check the grids first' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Push to Tekla' }))
    await waitFor(() => expect(mocks.pushed).toEqual([{ grids: {}, columns: [{ profile: 'W10X33' }] }]))
  })

  it('says why when nothing can be placed', async () => {
    const error = vi.spyOn(notify, 'error')
    mocks.data = { ...mocks.data, counts: { beams: 0, columns: 0, grids: 0, skipped: 1 } }
    render(<TeklaExport projectId="x" pageId="p1" />)
    await pushAndConfirm()
    await waitFor(() => expect(error).toHaveBeenCalledWith('Nothing on this page can be placed yet', `1 left out: ${LEVEL} (1)`))
    expect(mocks.pushed).toEqual([])
  })

  it('exports and pushes a page of grids only', async () => {
    const success = vi.spyOn(notify, 'success')
    mocks.data = { ...mocks.data, counts: { beams: 0, columns: 0, grids: 51, skipped: 0 }, skipped: [] }
    render(<TeklaExport projectId="x" pageId="p1" />)
    await userEvent.click(screen.getByRole('button', { name: 'Export' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Export CSV' }))
    await waitFor(() => expect(mocks.downloads).toEqual(['grids_02=Stru_p15.csv']))
    expect(success).toHaveBeenCalledWith('Exported 0 beams, 0 columns and 51 grid lines', undefined)
    await pushAndConfirm()
    await waitFor(() => expect(mocks.pushed).toEqual([mocks.data.payload]))
  })
})
