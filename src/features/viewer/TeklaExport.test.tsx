import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { PageTekla } from '../../api/types'
import { notify } from '../../components/feedback/toastStore'
import { TeklaExport } from './TeklaExport'

const mocks = vi.hoisted(() => ({ data: null as unknown as PageTekla, downloads: [] as string[] }))

vi.mock('../../api/wireframe', () => ({ getPageTekla: async () => mocks.data }))
vi.mock('./tekla', async (original) => ({
  ...(await original<typeof import('./tekla')>()),
  downloadText: (_: string, name: string) => mocks.downloads.push(name),
}))

const LEVEL = 'The page has no level elevation.'

beforeEach(() => {
  mocks.downloads = []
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
    column_height_assumed: [],
    grid_spacing: { from_table: [], order_differs: [] },
  }
})

describe('TeklaExport', () => {
  it('is one Export CSV button: pushing to Tekla is the top bar’s', () => {
    render(<TeklaExport pageId="p1" />)
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Export' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument()
  })

  it('downloads the CSV of each kind the page has', async () => {
    const success = vi.spyOn(notify, 'success')
    render(<TeklaExport pageId="p1" />)
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }))
    await waitFor(() => expect(mocks.downloads).toEqual(['beams_02=Stru_p15.csv']))
    expect(success).toHaveBeenCalledWith('Exported 1 beam, 0 columns and 0 grid lines', `1 left out: ${LEVEL} (1)`)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('says why when nothing can be placed', async () => {
    const error = vi.spyOn(notify, 'error')
    mocks.data = { ...mocks.data, counts: { beams: 0, columns: 0, grids: 0, skipped: 1 } }
    render(<TeklaExport pageId="p1" />)
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }))
    await waitFor(() => expect(error).toHaveBeenCalledWith('Nothing on this page can be placed yet', `1 left out: ${LEVEL} (1)`))
    expect(mocks.downloads).toEqual([])
  })

  it('exports a page of grids only', async () => {
    const success = vi.spyOn(notify, 'success')
    mocks.data = { ...mocks.data, counts: { beams: 0, columns: 0, grids: 51, skipped: 0 }, skipped: [] }
    render(<TeklaExport pageId="p1" />)
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }))
    await waitFor(() => expect(mocks.downloads).toEqual(['grids_02=Stru_p15.csv']))
    expect(success).toHaveBeenCalledWith('Exported 0 beams, 0 columns and 51 grid lines', undefined)
  })

  it('says so when the export fails', async () => {
    const error = vi.spyOn(notify, 'error')
    mocks.data = null as unknown as PageTekla
    render(<TeklaExport pageId="p1" />)
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }))
    await waitFor(() => expect(error).toHaveBeenCalledWith('Export failed', expect.any(String)))
  })
})
