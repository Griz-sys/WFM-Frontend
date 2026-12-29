import { gridEditsOf, type LineEnds } from '../../api/processing'
import type { DrawingPage, GridLine } from '../../api/types'
import { signedFeetInchesSixteenths } from '../abm/format'

export type Orientation = 'vertical' | 'horizontal' | 'diagonal'

const MM_PER_INCH = 25.4

const SAME_LINE = 1.5 // PDF points, as the backend matches a line by its ends

function isLine(g: GridLine, ends: LineEnds): boolean {
  const near = (a: number, b: number) => Math.abs(a - b) <= SAME_LINE
  const [x1, y1, x2, y2] = ends
  return (near(g.x1, x1) && near(g.y1, y1) && near(g.x2, x2) && near(g.y2, y2)) || (near(g.x1, x2) && near(g.y1, y2) && near(g.x2, x1) && near(g.y2, y1))
}

/** The lines named ``label`` on the page, and the clicked one among them when there are several. */
export function repeatedLine(grids: GridLine[], label: string | null, line: LineEnds | undefined) {
  const copies = label ? grids.filter((g) => g.label === label && !g.arc) : []
  const clicked = line && copies.length > 1 ? copies.find((g) => isLine(g, line)) : undefined
  // the real grid already: the copies around it are faded (secondary) and it is not
  const isReal = clicked !== undefined && !clicked.secondary && copies.every((g) => g === clicked || g.secondary)
  return { clicked, count: copies.length, isReal }
}

/** The dialog's values, kept while the person picks a second point for the slope. */
export interface GridForm {
  label: string
  orientation: Orientation
  base: boolean
  /** An existing diagonal group (its slope), or '' for a new slope typed or picked. */
  group: string
  slope: string
  realAngle: string
  reference: string
  distance: string
  direction: '+' | '-'
}

export const BLANK_GRID_FORM: GridForm = {
  label: '',
  orientation: 'vertical',
  base: false,
  group: '',
  slope: '',
  realAngle: '',
  reference: '',
  distance: '',
  direction: '+',
}

// The dialog speaks of the sheet as it is seen. A page stored turned (/Rotate 90 or 270: Revit
// exports, Clwan Up) shows its PDF's vertical lines across, so its grids' orientation, slope and
// +/- side are turned for the dialog and back for the page, which keeps them in PDF terms.

const turned = (rotation: number) => ((rotation % 360) + 360) % 180 !== 0

/** A point in PDF space as seen on the sheet (y up), the page turned clockwise by ``rotation``. */
export function seen([x, y]: [number, number], rotation: number): [number, number] {
  switch (((rotation % 360) + 360) % 360) {
    case 90:
      return [y, -x]
    case 180:
      return [-x, -y]
    case 270:
      return [-y, x]
    default:
      return [x, y]
  }
}

/** Vertical in PDF terms is horizontal as seen on a turned sheet (and the other way round). */
export function seenOrientation(orientation: Orientation, rotation: number): Orientation {
  if (orientation === 'diagonal' || !turned(rotation)) return orientation
  return orientation === 'vertical' ? 'horizontal' : 'vertical'
}

/** A slope in PDF terms as seen on the sheet, or one seen back in PDF terms (the same turn). */
export function seenSlope(slope: number, rotation: number): number {
  return turned(rotation) && slope !== 0 ? Number((-1 / slope).toFixed(6)) : slope
}

/** The +/- side (right / above as seen) in PDF terms, or back: the same flip both ways. */
export function seenDirection(direction: '+' | '-', orientation: Orientation, rotation: number): '+' | '-' {
  const r = ((rotation % 360) + 360) % 360
  const flip = orientation !== 'diagonal' && (r === 180 || (r === 90 && orientation === 'horizontal') || (r === 270 && orientation === 'vertical'))
  return flip ? (direction === '+' ? '-' : '+') : direction
}

/** The slope (rise / run as seen on the sheet) of the line through two picked points (PDF
 *  points); '' if upright as seen. */
export function slopeBetween(a: [number, number], b: [number, number], rotation = 0): string {
  const [ax, ay] = seen(a, rotation)
  const [bx, by] = seen(b, rotation)
  const dx = bx - ax
  return Math.abs(dx) < 1e-9 ? '' : String(Number(((by - ay) / dx).toFixed(6)))
}

export const SLOPE_TOLERANCE = 0.01

/** Rise / run of a straight grid on the sheet (y up); null when vertical. */
export function slopeOf(g: Pick<GridLine, 'x1' | 'y1' | 'x2' | 'y2'>): number | null {
  const dx = g.x2 - g.x1
  return Math.abs(dx) < 1e-9 ? null : Number(((g.y2 - g.y1) / dx).toFixed(6))
}

export const kindOf = (g: GridLine): Orientation =>
  g.orientation === 'vertical' || g.orientation === 'horizontal' ? g.orientation : 'diagonal'

/** The diagonal groups on the page: one per slope, with the grids in it. */
export function slopeGroups(grids: GridLine[]) {
  const groups: { slope: number; labels: string[] }[] = []
  for (const g of grids) {
    if (g.arc || kindOf(g) !== 'diagonal') continue
    const slope = slopeOf(g)
    if (slope === null) continue
    const group = groups.find((x) => Math.abs(x.slope - slope) <= SLOPE_TOLERANCE)
    if (group) group.labels.push(g.label)
    else groups.push({ slope, labels: [g.label] })
  }
  return groups
}

/** The grids a new grid can be measured from: those of its own orientation as seen, or for a
 *  diagonal those of its group (the same slope). Never itself, a grid labelled as the form is, an arc,
 *  or a grid the page doesn't draw, which the server refuses to measure from. */
export function referencesFor(grids: GridLine[], form: GridForm, editing: string | null, rotation: number): GridLine[] {
  const diagonal = form.orientation === 'diagonal'
  const groupSlope = form.group ? Number(form.group) : null
  return grids.filter((g) => {
    if (g.label === editing || g.label === form.label || g.arc || g.absent) return false
    if (!diagonal) return seenOrientation(kindOf(g), rotation) === form.orientation
    const slope = slopeOf(g)
    return groupSlope !== null && slope !== null && kindOf(g) === 'diagonal' && Math.abs(slope - groupSlope) <= SLOPE_TOLERANCE
  })
}

/** How far (PDF points, as seen on the sheet) the point is from a grid line, signed: positive to
 *  the right of a vertical one, above a horizontal one, or on the lower side of a diagonal. */
function offsetFrom(orientation: Orientation, ref: GridLine, point: [number, number], rotation: number): number {
  const [px, py] = seen(point, rotation)
  const [ax, ay] = seen([ref.x1, ref.y1], rotation)
  const [bx, by] = seen([ref.x2, ref.y2], rotation)
  if (orientation === 'vertical') return px - ax
  if (orientation === 'horizontal') return py - ay
  // a diagonal: along its normal that points down (the left, when it is upright)
  const length = Math.hypot(bx - ax, by - ay)
  if (length < 1e-9) return 0
  let nx = (ay - by) / length
  let ny = (bx - ax) / length
  if (ny > 1e-9 || (Math.abs(ny) <= 1e-9 && nx > 0)) [nx, ny] = [-nx, -ny]
  return (px - ax) * nx + (py - ay) * ny
}

// a PDF point is less than a real inch on a sheet whose ratio is below this
const FINE_SCALE_RATIO = 72

/** Real millimetres of a distance measured on the sheet (PDF points), rounded to what the drawing's
 *  scale supports: to 1/16" when the ratio is below ``FINE_SCALE_RATIO``, and to 1/8" otherwise. */
export function measuredMm(points: number, scaleRatio: number): number {
  const step = scaleRatio < FINE_SCALE_RATIO ? 1 / 16 : 1 / 8
  return Math.round((points * scaleRatio) / 72 / step) * step * MM_PER_INCH
}

/** 3213.1 → 10' 6 1/2" to the nearest 1/16"; '' when it rounds to nothing (what the distance field takes). */
export function distanceText(mm: number): string {
  const text = signedFeetInchesSixteenths(String(mm))
  return !text || text === `0'-0"` ? '' : text.replace("'-", "' ")
}

/** The form measured from ``ref``: the grid as reference, the distance to the point as the page's
 *  scale gives it (PDF points → real inches) and the side it lies on. No ``ref`` clears both. */
export function measuredFrom(
  form: GridForm,
  ref: GridLine | undefined,
  point: [number, number],
  rotation: number,
  scaleRatio: number | null,
): GridForm {
  if (!ref) return { ...form, reference: '', distance: '' }
  const offset = offsetFrom(form.orientation, ref, point, rotation)
  return {
    ...form,
    reference: ref.label,
    distance: scaleRatio ? distanceText(measuredMm(Math.abs(offset), scaleRatio)) : '',
    direction: offset < 0 ? '-' : '+',
  }
}

/** The form measured from ``ref`` by a given distance, on the side the drawing shows. The form is
 *  unchanged when ``ref`` is not drawn, since the side is unknown. */
export function presetDistance(
  form: GridForm,
  grids: GridLine[],
  ref: GridLine | undefined,
  point: [number, number],
  rotation: number,
  distanceMm: number,
): GridForm {
  if (!ref) return form
  // a diagonal's reference is listed only under its group
  const slope = form.orientation === 'diagonal' ? slopeOf(ref) : null
  const group = slope === null ? undefined : slopeGroups(grids).find((g) => Math.abs(g.slope - slope) <= SLOPE_TOLERANCE)
  const measured = measuredFrom(form, ref, point, rotation, null)
  return { ...measured, group: group ? String(group.slope) : form.group, distance: distanceText(distanceMm) }
}

export interface NearestContext {
  grids: GridLine[]
  point: [number, number]
  /** The grid being edited (its label), or null when adding one. */
  editing: string | null
  rotation: number
  /** Real inches per inch on the sheet (96 for 1/8" = 1'-0"); null when the page has no scale. */
  scaleRatio: number | null
}

/** The form measured from the closest grid of its group to the point. */
export function withNearestReference(form: GridForm, { grids, point, editing, rotation, scaleRatio }: NearestContext): GridForm {
  let nearest: GridLine | undefined
  let best = Infinity
  for (const ref of referencesFor(grids, form, editing, rotation)) {
    const away = Math.abs(offsetFrom(form.orientation, ref, point, rotation))
    if (away < best) {
      best = away
      nearest = ref
    }
  }
  return measuredFrom(form, nearest, point, rotation, scaleRatio)
}

/** The slope group (as the form holds it) that a diagonal of PDF slope ``slope`` belongs to, or ''. */
function groupOf(grids: GridLine[], slope: number | null): string {
  if (slope === null) return ''
  const group = slopeGroups(grids).find((g) => Math.abs(g.slope - slope) <= SLOPE_TOLERANCE)
  return group ? String(group.slope) : ''
}

/** What the dialog opens with: a new grid at the point (measured from the closest grid of its
 *  ``orientation``), or the grid being edited (as seen, in its own orientation), measured the same
 *  way unless it already has a reference. */
export function initialForm(
  page: DrawingPage,
  grids: GridLine[],
  editing: string | null,
  point?: [number, number],
  orientation: Orientation = 'vertical',
): GridForm {
  const blank = BLANK_GRID_FORM
  const rotation = page.rotation
  const scaleRatio = page.current_run?.scale_ratio ?? null
  if (!editing) {
    const added = { ...blank, orientation }
    return point ? withNearestReference(added, { grids, point, editing, rotation, scaleRatio }) : added
  }
  // A diagonal is measured within its slope group, so it opens in the group its own slope matches.
  const measured = (form: GridForm, slope: number | null): GridForm => {
    if (form.reference || !point) return form
    const diagonal = form.orientation === 'diagonal'
    return withNearestReference(diagonal ? { ...form, group: groupOf(grids, slope) } : form, { grids, point, editing, rotation, scaleRatio })
  }
  const record = gridEditsOf(page.grid_edits).grids.find((r) => r.label === editing)
  if (record) {
    const inches = record.distance_in
    const orientation = seenOrientation(record.orientation, rotation)
    return measured(
      {
        ...blank,
        label: record.label,
        orientation,
        base: record.base,
        slope: record.slope === null ? '' : String(seenSlope(record.slope, rotation)),
        realAngle: record.real_angle === null ? '' : String(record.real_angle),
        reference: record.reference,
        distance: (record.distance_text || '').replace(/^-/, ''),
        direction: seenDirection(inches !== null && inches < 0 ? '-' : '+', orientation, rotation),
      },
      record.slope,
    )
  }
  const drawn = grids.find((g) => g.label === editing)
  if (!drawn) return { ...blank, label: editing }
  const slope = slopeOf(drawn)
  const diagonal = kindOf(drawn) === 'diagonal'
  return measured(
    {
      ...blank,
      label: drawn.label,
      orientation: seenOrientation(kindOf(drawn), rotation),
      slope: diagonal && slope !== null ? String(seenSlope(slope, rotation)) : '',
      // A distance typed on another page and used here: shown, so it can be changed for this page.
      ...(drawn.from_page != null && drawn.reference
        ? { reference: drawn.reference, distance: (drawn.distance_text || '').replace(/^-/, '') }
        : {}),
    },
    slope,
  )
}
