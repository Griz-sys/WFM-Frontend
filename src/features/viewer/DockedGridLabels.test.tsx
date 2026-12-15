import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { GridLine } from '../../api/types'
import { DockedGridLabels } from './DockedGridLabels'
import type { PageViewport } from './pdf'

// The page is 1000 px tall: PDF y runs up, layer pixels run down.
const viewport = { width: 2000, height: 1000, scale: 1, convertToViewportPoint: (x: number, y: number) => [x, 1000 - y] } as unknown as PageViewport

// Runs from above the page's top edge (a bubble up there) to below it.
const grid = (extra: Partial<GridLine> = {}) =>
  ({
    label: 'A',
    x1: 100,
    y1: 1500,
    x2: 100,
    y2: -500,
    bubbles: [[100, 1520, 9]],
    person: false,
    secondary: false,
    ...extra,
  }) as unknown as GridLine

function scroller(size = { clientWidth: 400, clientHeight: 300 }) {
  const el = document.createElement('div')
  const layer = document.createElement('div')
  for (const [key, value] of Object.entries(size)) Object.defineProperty(el, key, { value, configurable: true })
  return { scrollRef: { current: el }, layerRef: { current: layer }, el }
}

function show(props: Partial<Parameters<typeof DockedGridLabels>[0]> = {}, size?: { clientWidth: number; clientHeight: number }) {
  const s = scroller(size)
  const view = render(<DockedGridLabels scrollRef={s.scrollRef} layerRef={s.layerRef} viewport={viewport} grids={[grid()]} highlight={null} {...props} />)
  return { ...s, ...view }
}

describe('DockedGridLabels', () => {
  it('shows the label of a line whose bubble is off screen, at the edge it leaves by', () => {
    const { container } = show()
    const label = container.querySelector('.grid-dock__label')
    expect(label).toHaveTextContent('A')
    expect(label).toHaveAttribute('data-side', 'top')
    expect(label).toHaveStyle({ left: '100px' })
  })

  it('moves a label that would overlap its neighbour one row in, each staying on its own line', () => {
    const next = grid({ label: 'B', x1: 103, x2: 103, bubbles: [[103, 1520, 9]] })
    const { container } = show({ grids: [grid(), next] })
    const [first, second] = [...container.querySelectorAll<HTMLElement>('.grid-dock__label')]
    expect(first).toHaveStyle({ left: '100px', top: '4px' })
    expect(first).not.toHaveAttribute('data-row')
    expect(second).toHaveAttribute('data-row', '1')
    expect(second).toHaveStyle({ left: '103px' })
    expect(parseFloat(second!.style.top)).toBeGreaterThan(4)
  })

  it('shows nothing while the bubble is on screen', () => {
    const { container } = show({ grids: [grid({ bubbles: [[100, 900, 9]] })] })
    expect(container.querySelector('.grid-dock__label')).toBeNull()
  })

  it('shows nothing before the scroll area has a size', () => {
    const { container } = show({}, { clientWidth: 0, clientHeight: 0 })
    expect(container.querySelector('.grid-dock__label')).toBeNull()
  })

  it('follows the scrolling', async () => {
    const { el, container } = show()
    el.scrollLeft = 40
    fireEvent.scroll(el)
    await waitFor(() => expect(container.querySelector('.grid-dock__label')).toHaveStyle({ left: '60px' }))
    el.scrollLeft = 300 // the line is off to the left now
    fireEvent.scroll(el)
    await waitFor(() => expect(container.querySelector('.grid-dock__label')).toBeNull())
  })

  it('marks the highlighted and the person-added grids as the lines are', () => {
    const { container } = show({ grids: [grid({ person: true })], highlight: 'A' })
    const label = container.querySelector('.grid-dock__label')
    expect(label).toHaveAttribute('data-highlighted', 'true')
    expect(label).toHaveAttribute('data-person', 'true')
    expect(label).toHaveAttribute('data-confirmed', 'true')
  })

  it('is decoration only unless grids can be edited', () => {
    const { container } = show()
    expect(container.querySelector('.grid-dock')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('opens the grid for editing from its label', async () => {
    const onGridClick = vi.fn()
    const g = grid()
    show({ grids: [g], onGridClick })
    await userEvent.click(screen.getByRole('button', { name: 'Edit grid A' }))
    expect(onGridClick).toHaveBeenCalledWith('A', [100, 500], g)
  })
})
