import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { ExtractedMember, GridLine } from '../../api/types'
import type { ExportedAxis } from './exportedGrids'
import { MemberOverlay } from './MemberOverlay'
import type { PageViewport } from './pdf'
import type { TeklaColour } from './teklaColours'

const viewport = {
  width: 200,
  height: 200,
  scale: 1,
  convertToViewportPoint: (x: number, y: number) => [x, 200 - y],
  convertToPdfPoint: (x: number, y: number) => [x, 200 - y],
} as unknown as PageViewport

const member = (id: string) =>
  ({
    id,
    designation: 'W12X26',
    label_bbox: [10, 10, 30, 16],
    geometry: [
      [0, 20],
      [100, 20],
    ],
    review_status: 'pending',
    warnings: [],
    low_confidence: false,
  }) as unknown as ExtractedMember

function draw(colours?: Map<string, TeklaColour>) {
  return render(
    <MemberOverlay viewport={viewport} members={[member('a'), member('b')]} selectedId={null} hoveredId={null} onSelect={() => {}} onHover={() => {}} colours={colours} />,
  ).container
}

describe('Tekla colours on the page', () => {
  it('draws each coloured member along its span and colours its label box', () => {
    const page = draw(new Map([['a', 'grid']]))
    const spans = page.querySelectorAll('.tekla-spans line')
    expect(spans).toHaveLength(1)
    expect(spans[0]).toHaveAttribute('stroke', '#00ff04')
    expect(page.querySelector('[data-member-id="a"]')).toHaveAttribute('data-tekla', 'grid')
    expect(page.querySelector('[data-member-id="b"]')).not.toHaveAttribute('data-tekla')
  })

  it('passes no key through a props spread', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const line = { ...member('line'), label_bbox: null, member_type: 'beam' } as unknown as ExtractedMember
    render(<MemberOverlay viewport={viewport} members={[member('a'), line]} selectedId={null} hoveredId={null} onSelect={() => {}} onHover={() => {}} />)
    const spread = error.mock.calls.filter((call) => String(call[0]).includes('"key" prop is being spread'))
    error.mockRestore()
    expect(spread).toHaveLength(0)
  })

  it('without the colours the page is as before', () => {
    const page = draw()
    expect(page.querySelector('.tekla-spans')).toBeNull()
    expect(page.querySelector('[data-tekla]')).toBeNull()
  })
})

describe('The length shown while an end is dragged', () => {
  const grid = (label: string, x1: number, y1: number, x2: number, y2: number): GridLine => ({
    label,
    x1,
    y1,
    x2,
    y2,
    angle: x1 === x2 ? 90 : 0,
    orientation: x1 === x2 ? 'vertical' : 'horizontal',
    drawn: true,
    bubbles: [],
    person: false, absent: false,
    secondary: false,
    reference: '',
    distance_text: '',
  })
  // 1/8" = 1'-0" (a point is 33.87 mm): grids 5 and 6 are printed 30'-0" apart (270 pt) but drawn
  // 270.1 pt apart, which is 30'-0 1/8" at the scale.
  const GRIDS = [grid('5', 10, 0, 10, 200), grid('6', 280.1, 0, 280.1, 200), grid('E', 0, 20, 300, 20)]
  const AXES: ExportedAxis[] = [
    { direction: 'X', angleDeg: null, lines: [{ label: '5', positionMm: 20383.5 }, { label: '6', positionMm: 29527.5 }] },
    { direction: 'Y', angleDeg: null, lines: [{ label: 'E', positionMm: 0 }] },
  ]
  const beam = { ...member('beam'), label_bbox: null, geometry: [[10, 20], [200, 20]], member_type: 'beam', length_mm: 6000 } as unknown as ExtractedMember

  function drag(axes: ExportedAxis[]) {
    const { container } = render(
      <MemberOverlay viewport={viewport} members={[beam]} selectedId="beam" hoveredId={null} onSelect={() => {}} onHover={() => {}} onMoveEnd={vi.fn()} grids={GRIDS} axes={axes} rotation={0} scaleRatio={96} />,
    )
    const end = container.querySelector<SVGCircleElement>('.member-span__handle[data-end="end"]')!
    fireEvent.pointerDown(end, { button: 0, clientX: 200, clientY: 180 })
    // Near grid 6 along E (y = 20 up the page, 180 down it)
    fireEvent.pointerMove(end, { clientX: 281, clientY: 181 })
    return container.querySelector('.member-span__snap')
  }

  it("is the grid spacing, not the drawing's, when both ends are on grid lines", () => {
    expect(drag(AXES)).toHaveTextContent(`6 / E · 30'-0"`)
  })

  it('is what the drawing measures when the page has no exported grids', () => {
    expect(drag([])).toHaveTextContent(`6 / E · 30'-0 1/8"`)
  })
})
