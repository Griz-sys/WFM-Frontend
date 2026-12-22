import type { WireframeGrid } from '../../api/types'
import { signedFeetInchesSixteenths } from '../abm/format'

/** Placing a member by grid and offset, as the old Wireframer did ("C/4, 2'-6" right"): the
 *  point is the grid line's position plus the offset, written in feet-inches for the fields. */

export interface GridOffset {
  label: string
  offset: string
}

// The forms the backend's parse_length_mm reads (steelo/members/lengths.py), so a length typed
// into a field checked here is never refused where the server would take it.
const METRIC = /^(\d+(?:\.\d+)?)\s*(mm|m)$/i
const BARE = /^\d+(?:\.\d+)?$/
const FEET_INCHES = /^(?:(\d+(?:\.\d+)?)\s*(?:'|ft|feet)\s*-?\s*)?(?:(\d+(?:\.\d+)?)?\s*(\d+\/\d+)?\s*(?:"|in|inch|inches))?$/i

/** Millimetres of a typed length, signed (+ or -; a minus sign in U+2212 too). Every form has the
 *  same shape: optional feet, optional whole inches, optional fraction, each marked by its unit.
 *  2'-6", 30' 3/16", 3/16", 6", 1'-0 1/2", 2.5', 10', 30 ft 6 in, 6 inches, curly quotes and
 *  1,410' all read. Metric reads too: 7391 mm, 7.391 m, and a bare number is mm. Blank or 0 is 0;
 *  null when it isn't a length (inches without a unit, 30' 6, are not). */
export function parseFeetInches(text: string): number | null {
  const value = text
    .trim()
    .replace(/,/g, '')
    .replace(/[’′]/g, "'")
    .replace(/[”″]/g, '"')
    .replace(/\u2212/g, '-')
  if (value === '' || value === '0') return 0
  const sign = value.startsWith('-') ? -1 : 1
  const body = value.replace(/^[+-]\s*/, '')
  const metric = METRIC.exec(body)
  if (metric) return sign * Number(metric[1]) * (metric[2]!.toLowerCase() === 'm' ? 1000 : 1)
  if (BARE.test(body)) return sign * Number(body)
  const m = FEET_INCHES.exec(body)
  if (!m) return null
  const [, feet, whole, fraction] = m
  if (feet === undefined && whole === undefined && fraction === undefined) return null
  const [top, bottom] = (fraction ?? '0/1').split('/').map(Number)
  if (bottom === 0) return null
  const inches = Number(feet ?? 0) * 12 + Number(whole ?? 0) + top! / bottom!
  return sign * inches * 25.4
}

/** The project's straight grid lines of one direction ("x": lines across X, at an X position),
 *  in order. Diagonal lines have no single position to measure from. */
export function straightGrids(grids: WireframeGrid[], direction: 'x' | 'y'): WireframeGrid[] {
  return grids
    .filter((g) => g.direction === direction && (g.angle_deg == null || g.angle_deg === 0))
    .sort((a, b) => Number(a.position_mm) - Number(b.position_mm))
}

/** [x, y] in feet-inches for a grid crossing plus offsets, or what is missing. */
export function gridPoint(grids: WireframeGrid[], x: GridOffset, y: GridOffset): [string, string] | string {
  const out: [string, string] = ['', '']
  for (const [i, axis, pick] of [
    [0, 'X', x],
    [1, 'Y', y],
  ] as const) {
    const line = straightGrids(grids, axis === 'X' ? 'x' : 'y').find((g) => g.label === pick.label)
    if (!line) return `Pick an ${axis} grid.`
    const offset = parseFeetInches(pick.offset)
    if (offset === null) return `${axis} offset: type a length like 2'-6".`
    out[i] = signedFeetInchesSixteenths(String(Number(line.position_mm) + offset)) ?? ''
  }
  return out
}

/** The grid nearest a coordinate (mm) and the offset from it, in feet-inches ("0" on it). */
export function nearestGrid(grids: WireframeGrid[], direction: 'x' | 'y', mm: string | null): GridOffset {
  const lines = straightGrids(grids, direction)
  if (!lines.length || mm == null) return { label: '', offset: '0' }
  const at = Number(mm)
  const near = lines.reduce((a, b) => (Math.abs(Number(b.position_mm) - at) < Math.abs(Number(a.position_mm) - at) ? b : a))
  const gap = at - Number(near.position_mm)
  const offset = signedFeetInchesSixteenths(String(gap)) ?? '0'
  return { label: near.label, offset: offset === `0'-0"` ? '0' : offset }
}
