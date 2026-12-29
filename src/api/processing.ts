import { apiClient } from './client'
import type { components } from './schema'
import type { AbsentGridChange, AbsentGrids, DrawingPage, ProcessingJob, SimilarColumnsJob } from './types'

type Schemas = components['schemas']

/** Start Run Plan for a page. Returns the already-active job if there is one. */
export async function runPlan(pageId: string, options: { discardReview?: boolean } = {}): Promise<ProcessingJob> {
  const { data } = await apiClient.post<ProcessingJob>(`/api/v1/drawing-pages/${pageId}/run-plan/`, {
    discard_review: options.discardReview ?? false,
  })
  return data
}

/** What "Run all pages" did: page numbers queued now, already running, or skipped (and why). */
export interface SetRunResult {
  queued: number[]
  running: number[]
  skipped: { page: number; reason: string }[]
}

/** Run Plan on every page of a drawing set not run yet (pending or failed pages). */
/** Run every page not run yet; with ``runAgain``, processed pages too (reviewed pages are skipped). */
export async function runAllPages(drawingSetId: string, runAgain = false, outdatedOnly = false): Promise<SetRunResult> {
  const { data } = await apiClient.post<SetRunResult>(`/api/v1/drawing-sets/${drawingSetId}/run-plan/`, {
    run_again: runAgain,
    outdated_only: outdatedOnly,
  })
  return data
}

/** Run Plan on the ticked pages: those not run yet, and with ``runAgain`` processed ones too. */
export async function runSelectedPages(
  projectId: string,
  pageIds: string[],
  runAgain = false,
  /** Run pages people edited too: their fixes carry over to the new run (confirm first). */
  discardReview = false,
): Promise<SetRunResult> {
  const { data } = await apiClient.post<SetRunResult>(`/api/v1/projects/${projectId}/pages/run-plan/`, {
    pages: pageIds,
    run_again: runAgain,
    discard_review: discardReview,
  })
  return data
}

export type SetScaleResult = Schemas['SetScaleResult']

/** Set the scale of one page (``page``), or the project's: used on pages whose own scale
 *  isn't clear. '' = back to the scale read from the drawing. The pages it changes run again. */
export async function setScale(
  projectId: string,
  scale: string,
  options: { page?: string; discardReview?: boolean } = {},
): Promise<SetScaleResult> {
  const { data } = await apiClient.post<SetScaleResult>(`/api/v1/projects/${projectId}/scale/`, {
    scale,
    page: options.page ?? null,
    discard_review: options.discardReview ?? false,
  })
  return data
}

/** Count only inside ``area`` ([left, bottom, right, top], PDF points) on the page, or the
 *  whole sheet again (null). The page runs again. */
export async function setPageArea(
  pageId: string,
  area: [number, number, number, number] | null,
  options: { discardReview?: boolean } = {},
): Promise<DrawingPage> {
  const { data } = await apiClient.post<DrawingPage>(`/api/v1/drawing-pages/${pageId}/area/`, {
    area,
    discard_review: options.discardReview ?? false,
  })
  return data
}

/** A pen: a line width (pt) and/or a colour (#rrggbb); one without either takes any. */
export interface Pen {
  width: number | null
  colour: string
}

export interface ProjectPens {
  member: Pen[]
  grid: Pen[]
  /** The pens columns are drawn with: every column-size shape drawn with them is a column. */
  column: Pen[]
}

export type PenAt = Schemas['PenAt']
export type ProjectPensResult = Schemas['ProjectPensResult']

/** The pen of the line nearest a point on the page (PDF points); 404 ``no_line_here``. */
export async function getPenAt(pageId: string, point: [number, number]): Promise<PenAt> {
  const { data } = await apiClient.get<PenAt>(`/api/v1/drawing-pages/${pageId}/pen/`, {
    params: { x: point[0], y: point[1] },
  })
  return data
}

/** Save the project's pens and (``runAgain``) run its pages again with them; pages with review
 *  work are left as they are and listed. */
export async function setProjectPens(projectId: string, pens: ProjectPens, runAgain = true): Promise<ProjectPensResult> {
  const { data } = await apiClient.post<ProjectPensResult>(`/api/v1/projects/${projectId}/pens/`, {
    ...pens,
    run_again: runAgain,
  })
  return data
}

/** Remove the column found at (x, y) on the page (PDF points): it stays removed when the page
 *  runs again, and its ABM entry is rejected. ``undo``: bring back the one removed there. */
export async function removeColumn(pageId: string, point: [number, number], undo = false): Promise<{ removed: number }> {
  const { data } = await apiClient.post<{ removed: number }>(`/api/v1/drawing-pages/${pageId}/columns/remove/`, {
    x: point[0],
    y: point[1],
    undo,
  })
  return data
}

export interface RemovedInBox {
  columns: [number, number][]
  members: string[]
  kept: { id: string; designation: string; why: string }[]
  /** Grids deleted (each with a bubble or a line end in the box). */
  grids: string[]
}

/** Remove the false finds inside a box on the sheet (PDF points: left, bottom, right, top):
 *  columns whose centre is in it, members whose label is, grids with a bubble or a line end in it
 *  (deleted as Delete does); what a person reviewed is kept. */
export async function removeInBox(
  pageId: string,
  box: [number, number, number, number],
  kinds: { columns: boolean; members: boolean; grids: boolean },
): Promise<RemovedInBox> {
  const { data } = await apiClient.post<RemovedInBox>(`/api/v1/drawing-pages/${pageId}/remove-in-box/`, { box, ...kinds })
  return data
}

/** Bring back what a box removed. */
export async function undoRemoveInBox(pageId: string, removed: RemovedInBox): Promise<void> {
  await apiClient.post(`/api/v1/drawing-pages/${pageId}/remove-in-box/`, {
    box: [0, 0, 1, 1],
    undo: { columns: removed.columns, members: removed.members, grids: removed.grids },
  })
}

/** The page's columns drawn like the one at (x, y): listed, or removed (``apply``). */
export async function removeLike(
  pageId: string,
  point: [number, number],
  apply: boolean,
): Promise<{ columns: [number, number][]; removed: number }> {
  const { data } = await apiClient.post<{ columns: [number, number][]; removed: number }>(
    `/api/v1/drawing-pages/${pageId}/columns/remove-like/`,
    { x: point[0], y: point[1], apply },
    { timeout: 120_000 },
  )
  return data
}

export async function listPageJobs(pageId: string): Promise<ProcessingJob[]> {
  const { data } = await apiClient.get<ProcessingJob[]>(`/api/v1/drawing-pages/${pageId}/jobs/`)
  return data
}

export type FindSimilarResult = Schemas['FindSimilarResult']

/** A column symbol Steelo missed (PDF points on the page): every mark drawn like it on this page
 *  becomes a column. ``box`` ([left, bottom, right, top], PDF points): a box drawn around the
 *  symbol, which says exactly what to match. (Every plan of the set: ``startSimilarColumnsJob``.) */
export async function findSimilarColumns(
  pageId: string,
  point: [number, number],
  box?: [number, number, number, number],
): Promise<FindSimilarResult> {
  const { data } = await apiClient.post<FindSimilarResult>(`/api/v1/drawing-pages/${pageId}/find-similar-columns/`, {
    point,
    scope: 'page',
    ...(box ? { box } : {}),
  })
  return data
}

/** The same on every plan of the page's drawing set, as a job a worker runs: poll it with
 *  ``getSimilarColumnsJob``. One search per drawing set at a time: a second start answers 409
 *  ``similar_search_running`` with the running job's id in ``details.job_id``. */
export async function startSimilarColumnsJob(pageId: string, point: [number, number]): Promise<SimilarColumnsJob> {
  const { data } = await apiClient.post<SimilarColumnsJob>(`/api/v1/drawing-pages/${pageId}/find-similar-columns/jobs/`, { point })
  return data
}

export async function getSimilarColumnsJob(jobId: string): Promise<SimilarColumnsJob> {
  const { data } = await apiClient.get<SimilarColumnsJob>(`/api/v1/similar-columns-jobs/${jobId}/`)
  return data
}

/** A grid as the "Add grids" dialog gives it (the old Wireframer's): the point clicked on the
 *  sheet (PDF points), label, orientation, and the reference grid and distance from it. */
export type PageGridInput = Schemas['PageGridRequest']

/** A grid a person placed on the page, as saved (``DrawingPage.grid_edits``). */
export interface PageGridRecord {
  label: string
  orientation: 'vertical' | 'horizontal' | 'diagonal'
  x: number
  y: number
  slope: number | null
  real_angle: number | null
  reference: string
  distance_text: string
  distance_in: number | null
  base: boolean
  replaces: string | null
  /** The ends of the drawn line replaced, when its label names several lines. */
  replaces_at?: LineEnds | null
  /** Not drawn on this plan: placed from the project's other plans. */
  absent?: boolean
  /** The extent of an absent grid's line: that of the grid it is measured from. */
  span?: [number, number]
  /** The lines of the members left unticked when an absent grid was snapped to. */
  off?: LineEnds[]
}

/** [x1, y1, x2, y2] of a grid line, PDF points: names one line of a label drawn more than once. */
export type LineEnds = [number, number, number, number]

export interface PageGridEdits {
  grids: PageGridRecord[]
  /** A label (every line with it), or one line of a label drawn more than once. */
  deleted: (string | { label: string; at: LineEnds })[]
  /** The line a person picked as the real grid of a repeated label. */
  primary?: Record<string, LineEnds>
  /** Labels of absent grids a person chose not to be offered on this page. */
  absent_ignored?: string[]
}

/** Add a grid, edit one (drawn or added), delete one, or pick which line of a repeated label is
 *  the real grid (``at``: that line's ends); the page runs again. */
export async function changePageGrid(
  pageId: string,
  change: { action: 'add' | 'edit' | 'delete' | 'pick'; label?: string; at?: LineEnds; all?: boolean; grid?: PageGridInput },
  options: { discardReview?: boolean } = {},
): Promise<DrawingPage> {
  const { data } = await apiClient.post<DrawingPage>(`/api/v1/drawing-pages/${pageId}/grids/`, {
    ...change,
    discard_review: options.discardReview ?? false,
  })
  return data
}

/** The project's grids this plan doesn't draw though members end there, with those members. */
export async function getAbsentGrids(pageId: string): Promise<AbsentGrids> {
  const { data } = await apiClient.get<AbsentGrids>(`/api/v1/drawing-pages/${pageId}/absent-grids/`)
  return data
}

/** Adds an absent grid and snaps ``members`` to it (``snap``), stops offering it on this page
 *  (``ignore``), or takes either back (``reset``). ``snap`` without members is refused. */
export async function changeAbsentGrid(pageId: string, change: AbsentGridChange): Promise<DrawingPage> {
  const { data } = await apiClient.post<DrawingPage>(`/api/v1/drawing-pages/${pageId}/absent-grids/`, change)
  return data
}

/** Put the page's grids back as they were (undo, redo); the page runs again. */
export async function setPageGridEdits(
  pageId: string,
  edits: PageGridEdits,
  options: { discardReview?: boolean } = {},
): Promise<DrawingPage> {
  const { data } = await apiClient.put<DrawingPage>(`/api/v1/drawing-pages/${pageId}/grids/`, {
    grid_edits: edits,
    discard_review: options.discardReview ?? false,
  })
  return data
}

/** The page's grid edits as saved ({} on a page without any). */
export function gridEditsOf(raw: unknown): PageGridEdits {
  const value = (raw ?? {}) as Partial<PageGridEdits>
  const edits: PageGridEdits = { grids: value.grids ?? [], deleted: value.deleted ?? [] }
  // kept, so undo and redo don't drop a person's pick
  if (value.primary && Object.keys(value.primary).length) edits.primary = value.primary
  // kept, so undoing a later grid change does not offer an ignored grid again
  if (value.absent_ignored?.length) edits.absent_ignored = value.absent_ignored
  return edits
}

export type CarryGridDistancesResult = Schemas['CarryGridDistancesResult']

/** "Use on all pages": the grid distances typed on any page, on every processed page that
 *  draws the same grids (those pages run again; pages with review work are listed). */
export async function carryGridDistances(projectId: string): Promise<CarryGridDistancesResult> {
  const { data } = await apiClient.post<CarryGridDistancesResult>(`/api/v1/projects/${projectId}/grids/carry/`)
  return data
}

export type PageGridImportResult = Schemas['PageGridImportResult']

/** A Tekla grids file on the page (the old Wireframer's "Attach Grids CSV"): the page's grids
 *  that are in the file get its distances, exact; ``apply`` false previews it. */
export async function importPageGrids(
  pageId: string,
  file: File,
  apply: boolean,
  options: { discardReview?: boolean } = {},
): Promise<PageGridImportResult> {
  const form = new FormData()
  form.append('file', file)
  form.append('apply', apply ? 'true' : 'false')
  form.append('discard_review', options.discardReview ? 'true' : 'false')
  const { data } = await apiClient.post<PageGridImportResult>(`/api/v1/drawing-pages/${pageId}/grids/import/`, form)
  return data
}
