import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'

import { ApiError } from '../../../api/errors'
import type { GridLine, GridSpacing, PageTekla } from '../../../api/types'
import { createTestQueryClient } from '../../../test/renderApp'
import { server } from '../../../test/server'
import { useAbsentGrids } from '../useAbsentGrids'
import { AbsentGrids } from './AbsentGrids'
import { GridsPanel } from './GridsPanel'

const HEADER = 'index,direction,values,labels,angle_deg,origin_x_mm,origin_y_mm'
// 1-2-3 are 19'-0" apart; A-B are 20'-0" apart; X1-X2 are 3'-0" apart across the lines, at 30°.
const CSV = [HEADER, '0,X,0.0 5791.2 11582.4,1 2 3,,,', '1,Y,0.0 6096.0,A B,,,', '2,A,0.0 914.4,X1 X2,30.0,100.0,200.0', ''].join('\n')

const drawn = (label: string, extra: Partial<GridLine> = {}) => ({ label, secondary: false, arc: null, ...extra }) as unknown as GridLine
const printed = (grids: string[], valueMm: number, text: string, extra: Partial<GridSpacing> = {}) =>
  ({ grids, text, value_mm: valueMm, drawn_mm: valueMm, agrees: true, ...extra }) as GridSpacing

function exported(csv: string | null, extra: { fromTable?: string[]; isPending?: boolean; isFetching?: boolean; error?: Error | null } = {}) {
  return {
    data: csv === null ? undefined : ({ grids_csv: csv, grid_spacing: { from_table: extra.fromTable ?? [], order_differs: [] } } as unknown as PageTekla),
    isPending: extra.isPending ?? false,
    isFetching: extra.isFetching ?? extra.isPending ?? false,
    error: extra.error ?? null,
    refetch: vi.fn(),
  }
}

function setup(props: Partial<React.ComponentProps<typeof GridsPanel>> = {}) {
  const handlers = { onSelect: vi.fn(), onEdit: vi.fn(), onAdd: vi.fn() }
  const view = render(
    <GridsPanel
      hasRun
      exportable
      runLoading={false}
      runGrids={['1', '2', '3', 'A', 'B', 'X1', 'X2'].map((l) => drawn(l))}
      printed={[]}
      exported={exported(CSV)}
      selected={null}
      canEdit
      adding={false}
      {...handlers}
      {...props}
    />,
  )
  return { ...view, ...handlers }
}

const rowOf = (label: string) => screen.getByRole('button', { name: label }).closest('tr') as HTMLElement
const showing = (name: string) => userEvent.click(within(screen.getByRole('group', { name: 'Show' })).getByRole('button', { name }))
const cells = (row: HTMLElement) => within(row).getAllByRole('cell').map((c) => c.textContent)

describe('Grids panel: all spacings', () => {
  it('lists every spacing of every direction together, first', () => {
    setup()
    const table = screen.getByRole('table', { name: 'All spacings' })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows.map(cells)).toEqual([
      ['X', '1 – 2', "19'-0\"", expect.stringContaining('No dimension found')],
      ['X', '2 – 3', "19'-0\"", expect.stringContaining('No dimension found')],
      ['Y', 'A – B', "20'-0\"", expect.stringContaining('No dimension found')],
      ['Angled 30°', 'X1 – X2', "3'-0\"", expect.stringContaining('No dimension found')],
    ])
    expect(screen.queryByRole('table', { name: 'X grids' })).toBeNull()
  })

  it('compares each with the spacing the drawing prints', () => {
    setup({ printed: [printed(['1', '2'], 5791.2, "19'-0\""), printed(['3', '2'], 5486.4, "18'-0\"")] })
    const rows = within(screen.getByRole('table', { name: 'All spacings' })).getAllByRole('row')
    expect(within(rows[1]!).getByText("Matches 19'-0\"")).toBeInTheDocument()
    expect(within(rows[2]!).getByText("Differs 18'-0\"")).toBeInTheDocument()
  })

  it('puts the printed value of a spacing that does not match on its own line', () => {
    setup({ printed: [printed(['1', '2'], 5791.2, "19'-0\""), printed(['3', '2'], 5486.4, "18'-0\"")] })
    const rows = within(screen.getByRole('table', { name: 'All spacings' })).getAllByRole('row')
    expect(within(rows[2]!).getByText("Differs 18'-0\"").textContent).toMatch(/Differs\n18'-0"$/)
  })

  it('shows a grid on the drawing from either end of a pair', async () => {
    const { onSelect } = setup()
    const row = within(screen.getByRole('table', { name: 'All spacings' })).getAllByRole('row')[3]!
    await userEvent.click(within(row).getByRole('button', { name: 'B' }))
    expect(onSelect).toHaveBeenCalledWith('B')
  })

  it('has a view for each direction the export has, and All', () => {
    setup()
    const views = within(screen.getByRole('group', { name: 'Show' })).getAllByRole('button')
    expect(views.map((b) => [b.textContent, b.getAttribute('aria-pressed')])).toEqual([
      ['All', 'true'],
      ['X grids', 'false'],
      ['Y grids', 'false'],
      ['Angled 30°', 'false'],
    ])
  })

  it('says why there is no spacing when each direction has a single grid', () => {
    setup({ exported: exported(`${HEADER}
0,X,0.0,1,,,
1,Y,0.0,A,,,
`), runGrids: [drawn('1'), drawn('A')] })
    expect(screen.getByText(/one grid in each direction/)).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'All spacings' })).toBeNull()
  })

  it('has no views to choose from when the export has one direction: that one is shown', () => {
    setup({ exported: exported(`${HEADER}\n0,X,0.0 5791.2,1 2,,,\n`), runGrids: [drawn('1'), drawn('2')] })
    expect(screen.queryByRole('group', { name: 'Show' })).toBeNull()
    expect(screen.getByRole('table', { name: 'X grids' })).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'All spacings' })).toBeNull()
  })
})

describe('Grids panel: grids the plan does not draw', () => {
  const URL = '*/api/v1/drawing-pages/p1/absent-grids/'

  function Absent() {
    const absent = useAbsentGrids({ pageId: 'p1', runId: 'r1', enabled: true, shown: true, onSaved: vi.fn() })
    return <AbsentGrids absent={absent} canEdit onHoverMember={vi.fn()} />
  }
  const section = (
    <QueryClientProvider client={createTestQueryClient()}>
      <Absent />
    </QueryClientProvider>
  )

  it('has no section for them when there are none', async () => {
    const asked = vi.fn()
    server.use(http.get(URL, () => (asked(), HttpResponse.json({ reason: null, grids: [] }))))
    setup({ absent: section })
    await waitFor(() => expect(asked).toHaveBeenCalled())
    expect(screen.queryByRole('region', { name: 'Not drawn on this plan' })).toBeNull()
    expect(screen.getByRole('table', { name: 'Grids' })).toBeInTheDocument()
  })

  it('leaves the tables usable when they could not be loaded', async () => {
    server.use(http.get(URL, () => HttpResponse.json({ error: { code: 'forbidden', message: 'No access.', details: {} } }, { status: 403 })))
    const { onSelect } = setup({
      absent: (
        <QueryClientProvider client={createTestQueryClient()}>
          <Absent />
        </QueryClientProvider>
      ),
    })
    expect(await within(await screen.findByRole('region', { name: 'Not drawn on this plan' })).findByRole('alert')).toHaveTextContent('No access.')
    await userEvent.click(within(screen.getByRole('table', { name: 'Grids' })).getByRole('button', { name: 'B' }))
    expect(onSelect).toHaveBeenCalledWith('B')
  })

  it('marks the row of one that was added, in every table', async () => {
    setup({ runGrids: ['1', '2', '3', 'A', 'B', 'X1', 'X2'].map((l) => drawn(l, { absent: l === '2' })) })
    const all = within(screen.getByRole('table', { name: 'Grids' }))
    expect(all.getByRole('button', { name: '2' }).closest('tr')).toHaveTextContent('Not drawn here')
    expect(all.getAllByText('Not drawn here')).toHaveLength(1)
    await showing('X grids')
    expect(rowOf('2')).toHaveTextContent('Not drawn here')
    expect(rowOf('1')).not.toHaveTextContent('Not drawn here')
  })
})

describe('Grids panel: one direction', () => {
  it('shows only that direction, with where each grid is from the first and the spacing from the one before', async () => {
    setup()
    await showing('X grids')
    expect(screen.getByRole('button', { name: 'X grids' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('table', { name: 'X grids' })).toBeInTheDocument()
    expect(screen.queryByRole('table', { name: 'Y grids' })).toBeNull()
    expect(screen.queryByRole('table', { name: 'All spacings' })).toBeNull()
    expect(cells(rowOf('3'))).toEqual(expect.arrayContaining(["38'-0\"", "19'-0\""]))
    // the first line of a direction has nothing before it
    expect(within(rowOf('1')).getAllByText('—').length).toBeGreaterThan(0)
  })

  it('names the angled family and measures across its lines', async () => {
    setup()
    await showing('Angled 30°')
    expect(screen.getByRole('table', { name: 'Angled grids at 30°' })).toBeInTheDocument()
    expect(within(rowOf('X2')).getAllByText("3'-0\"")).toHaveLength(2)
  })

  it('compares each spacing with the one the drawing prints', async () => {
    setup({ printed: [printed(['1', '2'], 5791.2, "19'-0\""), printed(['2', '3'], 5486.4, "18'-0\"")] })
    await showing('X grids')
    expect(within(rowOf('2')).getByText("Matches 19'-0\"")).toBeInTheDocument()
    expect(within(rowOf('3')).getByText("Differs 18'-0\"")).toBeInTheDocument()
    expect(within(rowOf('1')).queryByText('No dimension found')).toBeNull()
  })

  it('goes back to All when the direction is no longer in the export', async () => {
    const { rerender } = setup()
    await showing('Y grids')
    rerender(
      <GridsPanel
        hasRun
        exportable
        runLoading={false}
        runGrids={[drawn('1'), drawn('2')]}
        printed={[]}
        exported={exported(`${HEADER}\n0,X,0.0 5791.2,1 2,,,\n1,A,0.0 914.4,X1 X2,30.0,0,0\n`)}
        selected={null}
        canEdit
        adding={false}
        onSelect={vi.fn()}
        onEdit={vi.fn()}
        onAdd={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('table', { name: 'All spacings' })).toBeInTheDocument()
  })

})

describe('Grids panel', () => {
  it('says the grid was placed by the scale when the printed value does not fit the drawing', () => {
    setup({ printed: [printed(['1', '2'], 5000, "16'-5\"", { agrees: false, drawn_mm: 5791.2 })] })
    const row = within(screen.getByRole('table', { name: 'All spacings' })).getAllByRole('row')[1]!
    expect(within(row).getByText("Scaled (printed 16'-5\" disagrees)")).toBeInTheDocument()
  })

  it('leaves out the paragraph explaining which value is exported', () => {
    setup()
    expect(screen.getByRole('table', { name: 'All spacings' })).toBeInTheDocument()
    expect(screen.queryByText(/measured on the drawing at its scale/)).not.toBeInTheDocument()
  })

  it('says which grids the project grid table placed', async () => {
    setup({ exported: exported(CSV, { fromTable: ['2'] }) })
    await showing('X grids')
    expect(within(rowOf('2')).getByText('From grid table')).toBeInTheDocument()
    expect(within(rowOf('3')).queryByText('From grid table')).toBeNull()
  })

  it('shows a grid on the drawing when its label is pressed, and marks the one shown', async () => {
    const { onSelect, rerender } = setup()
    await showing('X grids')
    await userEvent.click(screen.getByRole('button', { name: '2' }))
    expect(onSelect).toHaveBeenCalledWith('2')
    expect(screen.getByRole('button', { name: '2' })).toHaveAttribute('aria-pressed', 'false')
    rerender(
      <GridsPanel
        hasRun
        exportable
        runLoading={false}
        runGrids={[drawn('2')]}
        printed={[]}
        exported={exported(CSV)}
        selected="2"
        canEdit
        adding={false}
        onSelect={onSelect}
        onEdit={vi.fn()}
        onAdd={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: '2' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('lets people who can edit change a grid or add one', async () => {
    const { onEdit, onAdd } = setup()
    await showing('X grids')
    await userEvent.click(screen.getByRole('button', { name: 'Edit grid 3' }))
    expect(onEdit).toHaveBeenCalledWith('3')
    await userEvent.click(screen.getByRole('button', { name: 'Add grids' }))
    expect(onAdd).toHaveBeenCalledOnce()
  })

  it('offers to stop while grids are being added', () => {
    setup({ adding: true })
    expect(screen.getByRole('button', { name: 'Stop adding grids' })).toBeInTheDocument()
  })

  it('is read-only for people who cannot edit', async () => {
    setup({ canEdit: false })
    await showing('X grids')
    expect(screen.queryByRole('button', { name: 'Add grids' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Edit grid/ })).toBeNull()
    expect(screen.getByRole('button', { name: '2' })).toBeInTheDocument()
  })

  it('names the grids drawn on the page that are not sent to Tekla, and why', () => {
    setup({
      runGrids: [drawn('1'), drawn('K', { secondary: true }), drawn('R', { arc: { cx: 0, cy: 0, r: 4 } as unknown as GridLine['arc'] })],
    })
    const region = screen.getByRole('region', { name: 'Not sent to Tekla' })
    expect(within(region).getByRole('button', { name: 'K' })).toBeInTheDocument()
    expect(within(region).getByText(/another line with this label is the grid/)).toBeInTheDocument()
    expect(within(region).getByRole('button', { name: 'R' })).toBeInTheDocument()
    expect(within(region).getByText(/curved/)).toBeInTheDocument()
    expect(within(region).queryByRole('button', { name: '1' })).toBeNull()
  })

  it('keeps the printed spacings that are not between neighbouring grids, with what the drawing measures', () => {
    setup({ printed: [printed(['1', '3'], 11582.4, "38'-0\"", { agrees: false, drawn_mm: 10668 })] })
    const table = screen.getByRole('table', { name: 'Other printed spacings' })
    expect(within(table).getByRole('row', { name: /1 – 3 38'-0" Measures 35'-0"/ })).toBeInTheDocument()
  })

  it('asks for a run when the page has none', () => {
    setup({ hasRun: false, runGrids: undefined, exported: exported(null, { isPending: true }) })
    expect(screen.getByText(/Run Plan on this page to read its grids/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add grids' })).toBeNull()
  })

  it('shows loading while the page detail arrives', () => {
    setup({ runLoading: true, runGrids: undefined, exported: exported(null, { isPending: true }) })
    expect(screen.getByRole('status')).toHaveTextContent('Loading the grids…')
  })

  it('says when no grids were found and how to add them', () => {
    setup({ runGrids: [], exported: exported(`${HEADER}\n`) })
    expect(screen.getByText('No grids on this page')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add grids' })).toBeInTheDocument()
  })

  it('keeps the rows and says the spacing is being updated while the export is fetched again', () => {
    const { rerender } = setup({ exported: exported(CSV, { isFetching: true }) })
    expect(screen.getByRole('status')).toHaveTextContent('Updating the spacing…')
    expect(screen.getByRole('table', { name: 'All spacings' })).toBeInTheDocument()
    rerender(
      <GridsPanel
        hasRun
        exportable
        runLoading={false}
        runGrids={[drawn('1')]}
        printed={[]}
        exported={exported(CSV)}
        selected={null}
        canEdit
        adding={false}
        onSelect={vi.fn()}
        onEdit={vi.fn()}
        onAdd={vi.fn()}
      />,
    )
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('shows loading while the exported spacing is worked out', () => {
    setup({ exported: exported(null, { isPending: true }) })
    expect(screen.getByRole('status')).toHaveTextContent('Working out the exported spacing…')
  })

  it('shows the error with a retry, and still lists the grids drawn on the page and what is printed', async () => {
    const failed = exported(null, { error: new ApiError({ status: 500, code: 'server_error', message: 'The server could not work out the export.' }) })
    setup({ exported: failed, printed: [printed(['1', '2'], 5791.2, "19'-0\"")] })
    expect(screen.getByRole('alert')).toHaveTextContent('The server could not work out the export.')
    expect(screen.getByRole('button', { name: '2' })).toBeInTheDocument()
    expect(screen.getByRole('table', { name: 'Printed spacings' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(failed.refetch).toHaveBeenCalledOnce()
  })

  it('on a page that is not a plan, says nothing is sent to Tekla and lists the drawn grids and printed spacings', async () => {
    const { onSelect } = setup({ exportable: false, exported: exported(null, { isPending: true }), printed: [printed(['1', '2'], 5791.2, "19'-0\"")] })
    expect(screen.getByText(/Only plan pages are sent to Tekla/)).toBeInTheDocument()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('table', { name: 'Printed spacings' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '2' }))
    expect(onSelect).toHaveBeenCalledWith('2')
  })
})

describe('Grids panel: printed or scaled', () => {
  // 1-2 is exported at the 19'-0" drawn, though 16'-5" is printed
  const disagreeing = [printed(['1', '2'], 5003.8, "16'-5\"", { agrees: false, drawn_mm: 5791.2 })]

  it('switches a spacing that follows the drawing to the printed value', async () => {
    const { onEdit } = setup({ printed: disagreeing })
    await showing('X grids')
    await userEvent.click(screen.getByRole('button', { name: "Use the printed 16'-5\" for grid 2 from grid 1" }))
    expect(onEdit).toHaveBeenCalledWith('2', { reference: '1', distanceMm: 5003.8 })
    expect(screen.queryByRole('button', { name: /^Use the scaled/ })).toBeNull()
  })

  it('switches a spacing that follows the print to the drawn value, to the inch as it is exported', async () => {
    const { onEdit } = setup({ printed: [printed(['1', '2'], 5791.2, "19'-0\"", { drawn_mm: 5000 })] })
    await userEvent.click(screen.getByRole('button', { name: "Use the scaled 16'-5\" for grid 2 from grid 1" }))
    expect(onEdit).toHaveBeenCalledWith('2', { reference: '1', distanceMm: 197 * 25.4 })
    expect(screen.queryByRole('button', { name: /^Use the printed/ })).toBeNull()
  })

  it('offers it in the All table too', async () => {
    const { onEdit } = setup({ printed: disagreeing })
    await userEvent.click(screen.getByRole('button', { name: "Use the printed 16'-5\" for grid 2 from grid 1" }))
    expect(onEdit).toHaveBeenCalledWith('2', { reference: '1', distanceMm: 5003.8 })
  })

  it('offers nothing when both agree, or to people who cannot edit', () => {
    const agreeing = setup({ printed: [printed(['1', '2'], 5791.2, "19'-0\"")] })
    expect(screen.queryByRole('button', { name: /^Use the/ })).toBeNull()
    agreeing.unmount()
    setup({ printed: disagreeing, canEdit: false })
    expect(screen.queryByRole('button', { name: /^Use the/ })).toBeNull()
  })
})
