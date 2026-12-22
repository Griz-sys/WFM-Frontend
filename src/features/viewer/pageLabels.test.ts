import { describe, expect, it } from 'vitest'

import type { DrawingPageListItem } from '../../api/types'
import { pagerLabel } from './pageLabels'

const page = (over: object) => ({ page_number: 3, sheet_name: '', current_run: null, ...over }) as DrawingPageListItem

describe('pagerLabel', () => {
  it('is the sheet number and name', () => {
    expect(pagerLabel(page({ sheet_name: 'Foundation plan', current_run: { sheet_number: 'S-101' } }))).toBe('S-101 Foundation plan')
  })
  it('falls back to the page number, and to the title the run read', () => {
    expect(pagerLabel(page({}))).toBe('Page 3')
    expect(pagerLabel(page({ current_run: { sheet_number: '', sheet_title: 'Roof' } }))).toBe('Page 3 Roof')
  })
})
