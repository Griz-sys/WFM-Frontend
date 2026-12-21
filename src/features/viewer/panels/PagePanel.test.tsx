import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import type { DrawingPage, ExtractionRun } from '../../../api/types'
import { createTestQueryClient } from '../../../test/renderApp'
import { PageFacts, PageSummary } from './PagePanel'

const RUN = {
  id: 'r1',
  status: 'active',
  engine_name: 'vector-labels',
  engine_version: '1.45',
  engine_outdated: false,
  current_engine_version: '1.45',
  page_kind: 'vector',
  review_reasons: [],
  scale_text: '',
  scale_ratio: null,
  scale_confidence: null,
  member_count: 3,
  created_at: '2026-10-26T09:00:00Z',
}

const page = {
  id: 'pg1',
  page_number: 1,
  status: 'processed',
  thumbnail_status: 'ready', // as the run action needs: without it the panel has no button to hide
  width_pt: 2384,
  height_pt: 1684,
  rotation: 0,
  error_message: '',
  latest_job: null,
  current_run: RUN,
} as unknown as DrawingPage

function renderPanel(run: ExtractionRun | null | undefined, { canRun = false, current = page } = {}) {
  return render(
    <QueryClientProvider client={createTestQueryClient()}>
      <PageSummary page={current} run={run} canRun={canRun} />
      {run && <PageFacts run={run} />}
    </QueryClientProvider>,
  )
}

describe('Page panel', () => {
  it('keeps the analysis numbers in a closed Technical details section', async () => {
    renderPanel({ ...RUN, summary: { paths: 36986 } } as unknown as ExtractionRun)
    const toggle = screen.getByRole('button', { name: /Technical details.*Engine 1\.45/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('36,986')).not.toBeVisible()
    await userEvent.click(toggle)
    expect(screen.getByText('36,986')).toBeVisible()
  })

  it('names the sheet kind in the summary, and says plans are the only source of members', () => {
    renderPanel({ ...RUN, summary: { sheet_kind: 'elevation' } } as unknown as ExtractionRun)
    expect(screen.getByText('Elevation')).toBeInTheDocument()
    expect(screen.getByText(/members taken from plans only/)).toBeInTheDocument()
  })

  it('renders without a summary (older runs, or keys missing)', () => {
    renderPanel(RUN as unknown as ExtractionRun)
    expect(screen.getByText('Vector lines').nextSibling).toHaveTextContent('—')
    expect(screen.getByText('Text characters').nextSibling).toHaveTextContent('—')
    expect(screen.queryByText('Sheet')).toBeNull()
    expect(screen.getByText('vector-labels 1.45')).toBeInTheDocument()
  })

  it('renders a summary with only some keys', () => {
    renderPanel({ ...RUN, summary: { paths: 36986 } } as unknown as ExtractionRun)
    expect(screen.getByText('Vector lines').nextSibling).toHaveTextContent('36,986')
    expect(screen.getByText('Text characters').nextSibling).toHaveTextContent('—')
  })

  it('shows a loading state for the analysis while the page detail is loading', () => {
    renderPanel(undefined)
    expect(screen.getByText('Loading the page analysis…')).toBeInTheDocument()
    expect(screen.queryByText('Vector lines')).toBeNull()
  })

  it('has no run button: running the page is the top bar’s', () => {
    renderPanel(RUN as unknown as ExtractionRun, { canRun: true })
    expect(screen.queryByRole('button', { name: /run/i })).toBeNull()
  })

  it('says the page’s content once, in the result, not again as a fact', () => {
    renderPanel(RUN as unknown as ExtractionRun)
    expect(screen.queryByText('Content')).toBeNull()
    expect(screen.getByText('Vector lines')).toBeInTheDocument()
  })

  it('leaves the older-version note to the top bar’s run button', () => {
    const outdated = { ...RUN, engine_outdated: true, engine_version: '1.0' }
    renderPanel(outdated as unknown as ExtractionRun, { current: { ...page, current_run: outdated } as unknown as DrawingPage })
    expect(screen.queryByText(/older version/)).toBeNull()
  })

  it('sends a page not processed yet to the top bar’s run button, for those who can run it', () => {
    const fresh = { ...page, status: 'pending', current_run: null } as unknown as DrawingPage
    const { unmount } = renderPanel(null, { canRun: true, current: fresh })
    expect(screen.getByText(/This page has not been processed yet\. Use Run extraction in the top bar\./)).toBeInTheDocument()
    expect(screen.queryByRole('button')).toBeNull()
    unmount()
    renderPanel(null, { canRun: false, current: fresh })
    expect(screen.getByText('This page has not been processed yet.')).toBeInTheDocument()
  })
})
