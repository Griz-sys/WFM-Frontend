import type { GridLine, GridSpacing } from '../../api/types'

export interface ExportedLine {
  label: string
  /** Square grids: the position as exported. Angled grids: the distance across the lines from the first. */
  positionMm: number
}

/** One row of the grids CSV: the lines of one direction (X: constant x, Y: constant y, A: one angle). */
export interface ExportedAxis {
  direction: 'X' | 'Y' | 'A'
  angleDeg: number | null
  lines: ExportedLine[]
}

const DIRECTIONS = new Set(['X', 'Y', 'A'])

/** The fields of one CSV record. Quotes are honoured (the backend's writer quotes what needs it). */
function fields(record: string): string[] {
  const out: string[] = []
  let value = ''
  let quoted = false
  for (let i = 0; i < record.length; i++) {
    const ch = record[i]
    if (quoted) {
      if (ch === '"' && record[i + 1] === '"') {
        value += '"'
        i++
      } else if (ch === '"') quoted = false
      else value += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      out.push(value)
      value = ''
    } else value += ch
  }
  out.push(value)
  return out
}

/** The grids as the export sends them (``PageTekla.grids_csv``: index, direction, values, labels,
 *  angle_deg, origin_x_mm, origin_y_mm), so the Grids tab shows what Tekla receives. */
export function parseExportedGrids(csv: string): ExportedAxis[] {
  const axes: ExportedAxis[] = []
  for (const record of csv.split(/\r?\n/).slice(1)) {
    if (!record.trim()) continue
    const [, direction = '', values = '', labels = '', angle = ''] = fields(record)
    if (!DIRECTIONS.has(direction)) continue
    const positions = values.split(/\s+/).filter(Boolean).map(Number)
    const names = labels.split(/\s+/).filter(Boolean)
    const lines = names.slice(0, positions.length).map((label, i) => ({ label, positionMm: positions[i] ?? 0 }))
    if (!lines.length) continue
    const degrees = Number(angle)
    axes.push({
      direction: direction as ExportedAxis['direction'],
      angleDeg: direction === 'A' && angle.trim() !== '' && Number.isFinite(degrees) ? degrees : null,
      lines,
    })
  }
  return axes
}

/** How far the export may differ from the printed spacing and still be "the same": the half
 *  inch the sheet's own dimensions are good to. */
const AGREE_MM = 12.7
/** How far the exported spacing may be from the drawn distance and still count as following the drawing. */
const DRAWN_MM = 25.4

export interface PrintedMatch {
  text: string
  valueMm: number
  /** The exported spacing is within half an inch of the printed one. */
  agrees: boolean
  /** The printed value does not fit the drawing at its scale, so the backend left it out and the
   *  export follows the drawing: the spacing is what the drawing measures, not what is printed. */
  scaled: boolean
  /** Measured on the drawing at its scale; null when it was not measured. */
  drawnMm: number | null
}

/** The distance a person picked for a grid, from the grid before it. */
export interface GridPreset {
  reference: string
  distanceMm: number
}

export interface AxisRow {
  label: string
  fromFirstMm: number
  /** From the line before; none for the first. */
  spacingMm: number | null
  /** What the drawing prints for the pair (this line and the one before), if it prints one. */
  printed: PrintedMatch | null
}

const pairKey = (a: string, b: string) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`)

function printedByPair(printed: GridSpacing[] | null | undefined): Map<string, GridSpacing> {
  const byPair = new Map<string, GridSpacing>()
  for (const p of printed ?? []) {
    const [a, b] = p.grids
    if (p.grids.length === 2 && a !== undefined && b !== undefined && !byPair.has(pairKey(a, b))) byPair.set(pairKey(a, b), p)
  }
  return byPair
}

/** An axis line by line: where it is, the spacing from the line before, and the printed spacing
 *  for that pair when there is one. */
export function axisRows(axis: ExportedAxis, printed: GridSpacing[] | null | undefined): AxisRow[] {
  const byPair = printedByPair(printed)
  const first = axis.lines[0]?.positionMm ?? 0
  return axis.lines.map((line, i) => {
    const before = axis.lines[i - 1]
    const spacingMm = before ? line.positionMm - before.positionMm : null
    const match = before ? byPair.get(pairKey(before.label, line.label)) : undefined
    return {
      label: line.label,
      fromFirstMm: line.positionMm - first,
      spacingMm,
      printed:
        match && spacingMm !== null
          ? {
              text: match.text,
              valueMm: match.value_mm,
              agrees: Math.abs(spacingMm - match.value_mm) <= AGREE_MM,
              // only a printed value the drawing confirms places a grid (the backend's ``gridmap``)
              scaled: match.agrees === false && match.drawn_mm !== null && Math.abs(spacingMm - match.drawn_mm) <= DRAWN_MM && Math.abs(spacingMm - match.value_mm) > AGREE_MM,
              drawnMm: match.drawn_mm,
            }
          : null,
    }
  })
}

/** Which of the printed and the drawn value a spacing could be changed to. */
export function spacingChoices(spacingMm: number, { valueMm, drawnMm }: PrintedMatch): { printed: boolean; scaled: boolean } {
  return {
    printed: Math.abs(spacingMm - valueMm) > AGREE_MM,
    scaled: drawnMm !== null && Math.abs(spacingMm - drawnMm) > DRAWN_MM,
  }
}

/** What a direction is called on its button and in the All table. */
export function axisName(axis: ExportedAxis): string {
  if (axis.direction !== 'A') return `${axis.direction} grids`
  return axis.angleDeg === null ? 'Angled grids' : `Angled ${Number(axis.angleDeg.toFixed(1))}°`
}

/** A key for an axis: angled families share a direction, so their place in the export tells them apart. */
export const axisKey = (axis: ExportedAxis, index: number): string => (axis.direction === 'A' ? `A${index}` : axis.direction)

export interface SpacingRow {
  /** X, Y, or the angled family (Angled 30°). */
  axis: string
  from: string
  to: string
  spacingMm: number
  printed: PrintedMatch | null
}

/** Every spacing of the export, direction by direction: one row for each pair of neighbouring grids. */
export function spacingRows(axes: ExportedAxis[], printed: GridSpacing[] | null | undefined): SpacingRow[] {
  return axes.flatMap((axis) =>
    axisRows(axis, printed).flatMap((row, i): SpacingRow[] => {
      const before = axis.lines[i - 1]
      return before && row.spacingMm !== null ? [{ axis: axis.direction === 'A' ? axisName(axis) : axis.direction, from: before.label, to: row.label, spacingMm: row.spacingMm, printed: row.printed }] : []
    }),
  )
}

/** Printed spacings between grids that are not neighbours in the export (or that it does not send). */
export function unmatchedPrinted(axes: ExportedAxis[], printed: GridSpacing[] | null | undefined): GridSpacing[] {
  const neighbours = new Set<string>()
  for (const axis of axes) {
    axis.lines.forEach((line, i) => {
      const before = axis.lines[i - 1]
      if (before) neighbours.add(pairKey(before.label, line.label))
    })
  }
  return (printed ?? []).filter((p) => {
    const [a, b] = p.grids
    return !(p.grids.length === 2 && a !== undefined && b !== undefined && neighbours.has(pairKey(a, b)))
  })
}

export type NotExportedReason = 'secondary' | 'arc' | 'other'

/** Grids drawn on the page that the export does not send, with the reason. */
export function notExported(drawn: GridLine[] | null | undefined, axes: ExportedAxis[]): { label: string; reason: NotExportedReason }[] {
  const sent = new Set(axes.flatMap((axis) => axis.lines.map((line) => line.label)))
  const byLabel = new Map<string, GridLine[]>()
  for (const g of drawn ?? []) byLabel.set(g.label, [...(byLabel.get(g.label) ?? []), g])
  const out: { label: string; reason: NotExportedReason }[] = []
  for (const [label, lines] of byLabel) {
    if (sent.has(label)) continue
    const real = lines.filter((g) => !g.secondary)
    out.push({ label, reason: real.length === 0 ? 'secondary' : real.every((g) => g.arc) ? 'arc' : 'other' })
  }
  return out
}
