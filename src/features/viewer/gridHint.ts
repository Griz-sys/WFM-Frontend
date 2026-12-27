import type { GridLine } from '../../api/types'
import { signedFeetInchesSixteenths } from '../abm/format'
import { axisRows, type ExportedAxis } from './exportedGrids'
import { kindOf, seenOrientation } from './gridForm'
import { MM_PER_POINT, placed } from './gridRefs'
import { ABSENT_GRID_NOTE } from './grids'

export interface GridHint {
  title: string
  /** The direction, then how far the grid is from the base grid when that is known. */
  detail: string
  /** What is unusual about the line on the drawing: a stub, a secondary line, a carried distance, an absent grid. */
  note: string | null
}

interface HintContext {
  grids: GridLine[]
  rotation: number
  scaleRatio: number | null | undefined
  /** The page's export: its figures are the ones the Grids tab shows, so they come first. */
  axes: ExportedAxis[]
}

const DIRECTION = { vertical: 'Vertical', horizontal: 'Horizontal', diagonal: 'Diagonal' } as const

const distance = (mm: number) => signedFeetInchesSixteenths(String(mm))

function noteOf(line: GridLine): string | null {
  if (line.absent) return ABSENT_GRID_NOTE
  if (line.from_page != null) return `${line.distance_text} from ${line.reference}, typed on page ${line.from_page}`
  if (line.secondary) return 'Another line is the real grid; no grid points here'
  if (!line.drawn) return 'Only a stub is drawn; its position is inferred'
  return null
}

/** How far a grid is from the base of its direction, in feet-inches: 'Base grid' for the base itself,
 *  null when it cannot be told. */
function fromBase(label: string, line: GridLine, { grids, rotation, scaleRatio, axes }: HintContext): string | null {
  for (const axis of axes) {
    const index = axis.lines.findIndex((l) => l.label === label)
    if (index === -1) continue
    if (index === 0) return 'Base grid'
    return distance(axisRows(axis, null)[index]?.fromFirstMm ?? 0)
  }
  const orientation = seenOrientation(kindOf(line), rotation)
  if (line.arc || orientation === 'diagonal') return null
  const list = placed(grids, rotation)[orientation]
  const mine = list.find((p) => p.label === label)
  if (!mine || list.length === 0) return null
  const base = Math.min(...list.map((p) => p.at))
  if (mine.at === base) return 'Base grid'
  return scaleRatio ? distance((mine.at - base) * MM_PER_POINT * scaleRatio) : null
}

/** What to say about a grid line under the pointer on the drawing, or null for a label the page does not have. */
export function gridHint(label: string, context: HintContext): GridHint | null {
  const lines = context.grids.filter((g) => g.label === label)
  const line = lines.find((g) => !g.secondary) ?? lines[0]
  if (!line) return null
  const direction = line.arc ? 'Curved' : DIRECTION[seenOrientation(kindOf(line), context.rotation)]
  const from = fromBase(label, line, context)
  const base = from === 'Base grid' ? from : from ? `${from} from base` : null
  return { title: `Grid ${label}`, detail: base ? `${direction} · ${base}` : direction, note: noteOf(line) }
}
