import { describe, expect, it } from 'vitest'

import type { DrawingPageListItem } from '../../api/types'
import { abmMark, memberCounts, pageState, PAGE_FILTERS, rangeBetween, teklaMark } from './pageState'

const page = (changes: Partial<DrawingPageListItem> = {}) =>
  ({
    status: 'processed',
    running: false,
    latest_job: null,
    look_count: 0,
    beam_count: 0,
    column_count: 0,
    abm_changed: false,
    tekla_beams_pushed_at: null,
    tekla_columns_pushed_at: null,
    tekla_beams_changed: false,
    tekla_columns_changed: false,
    ...changes,
  }) as DrawingPageListItem

describe('pageState', () => {
  it('says running from the running flag, even for a page that stays in the ABM', () => {
    expect(pageState(page({ status: 'added', running: true }))).toBe('running')
  })
  it('is failed for a page that could not be read, none for one not run, look or clear for one read', () => {
    expect(pageState(page({ status: 'failed' }))).toBe('failed')
    expect(pageState(page({ status: 'pending' }))).toBe('none')
    expect(pageState(page({ look_count: 3 }))).toBe('look')
    expect(pageState(page({ status: 'added' }))).toBe('clear')
  })
})

describe('markers', () => {
  it('shows the ABM marker as not in, in, or in but changed', () => {
    expect(abmMark(page())).toBe(0)
    expect(abmMark(page({ status: 'added' }))).toBe(1)
    expect(abmMark(page({ status: 'added', abm_changed: true }))).toBe(2)
  })
  it('shows the Tekla marker changed only for a kind that was pushed and has changed since', () => {
    expect(teklaMark(page())).toBe(0)
    expect(teklaMark(page({ tekla_beams_pushed_at: 'x' }))).toBe(1)
    expect(teklaMark(page({ tekla_beams_pushed_at: 'x', tekla_beams_changed: true }))).toBe(2)
    // a column change does not mark pushed beams
    expect(teklaMark(page({ tekla_beams_pushed_at: 'x', tekla_columns_changed: true }))).toBe(1)
  })
})

describe('rangeBetween', () => {
  const order = ['a', 'b', 'c', 'd', 'e']
  it('takes everything between the last one picked and this one, either way round', () => {
    expect(rangeBetween(order, 'b', 'd')).toEqual(['b', 'c', 'd'])
    expect(rangeBetween(order, 'd', 'b')).toEqual(['b', 'c', 'd'])
  })
  it('is just this page when nothing was picked before, or the earlier one is gone', () => {
    expect(rangeBetween(order, null, 'c')).toEqual(['c'])
    expect(rangeBetween(order, 'zz', 'c')).toEqual(['c'])
  })
})

describe('the page filters', () => {
  const keeps = (key: string, p: DrawingPageListItem) => PAGE_FILTERS.find((f) => f.key === key)!.keep(p)
  it('keeps the pages read but not in the ABM or Tekla for those two', () => {
    expect(keeps('abm', page())).toBe(true)
    expect(keeps('abm', page({ status: 'added' }))).toBe(false)
    expect(keeps('abm', page({ status: 'pending' }))).toBe(false) // not run: nothing to add
    expect(keeps('tekla', page({ tekla_columns_pushed_at: 'x', tekla_columns_changed: true }))).toBe(true) // changed since
  })
  it('puts failed pages with the ones not run', () => {
    expect(keeps('none', page({ status: 'failed' }))).toBe(true)
    expect(keeps('none', page({ status: 'pending' }))).toBe(true)
  })
})

describe('memberCounts', () => {
  it('lists columns then beams, leaving out a kind with none', () => {
    expect(memberCounts(page({ column_count: 64, beam_count: 9 }))).toBe('64 columns · 9 beams')
    expect(memberCounts(page({ column_count: 1 }))).toBe('1 column')
    expect(memberCounts(page())).toBe('')
  })
})
