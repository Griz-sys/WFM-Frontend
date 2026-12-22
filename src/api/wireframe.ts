import { apiClient } from './client'
import type {
  ColumnMetaGroup,
  ApplyToAbmResult,
  ColumnChanges,
  DrawingPage,
  GridSource,
  GridFillResult,
  GridImportResult,
  LevelProposals,
  PageTekla,
  ProjectGrid,
  SchedulerColumns,
  Wireframe,
  WireframeElement,
  WireframeSetup,
} from './types'

export interface LevelChanges {
  level_label?: string
  /** As typed: 14'-0", 0, -10', 4267 mm. Blank clears it. */
  elevation?: string
  reference_point?: [number, number] | null
  reference_label?: string
}

export async function setPageLevel(pageId: string, changes: LevelChanges): Promise<DrawingPage> {
  const { data } = await apiClient.patch<DrawingPage>(`/api/v1/drawing-pages/${pageId}/level/`, changes)
  return data
}

export async function getWireframeSetup(projectId: string): Promise<WireframeSetup> {
  const { data } = await apiClient.get<WireframeSetup>(`/api/v1/projects/${projectId}/wireframe-setup/`)
  return data
}

export async function listWireframes(projectId: string): Promise<Wireframe[]> {
  const { data } = await apiClient.get<Wireframe[]>(`/api/v1/projects/${projectId}/wireframes/`)
  return data
}

/** ``draft``: build from every page that has been run, not only pages added to the project. */
export async function generateWireframe(projectId: string, options: { draft?: boolean } = {}): Promise<Wireframe> {
  const { data } = await apiClient.post<Wireframe>(`/api/v1/projects/${projectId}/wireframes/`, {
    draft: options.draft ?? false,
  })
  return data
}

export async function listWireframeElements(wireframeId: string): Promise<WireframeElement[]> {
  const { data } = await apiClient.get<WireframeElement[]>(`/api/v1/wireframes/${wireframeId}/elements/`)
  return data
}

/** Coordinates: numbers (mm) or text in feet-inches / mm, e.g. "14'-0\"". */
export type Point = [number | string, number | string, number | string]

export interface ElementChanges {
  element_type?: 'beam' | 'column'
  designation?: string
  level_label?: string
  start?: Point
  end?: Point
  reason?: string
}

export async function editElement(id: string, version: number, changes: ElementChanges): Promise<WireframeElement> {
  const { data } = await apiClient.patch<WireframeElement>(`/api/v1/wireframe-elements/${id}/`, { version, ...changes })
  return data
}

export async function addElement(
  wireframeId: string,
  element: Required<Pick<ElementChanges, 'element_type' | 'start' | 'end'>> & ElementChanges,
): Promise<WireframeElement> {
  const { data } = await apiClient.post<WireframeElement>(`/api/v1/wireframes/${wireframeId}/elements/`, element)
  return data
}

export async function removeElement(id: string, version: number, reason = ''): Promise<void> {
  await apiClient.delete(`/api/v1/wireframe-elements/${id}/`, { data: { version, reason } })
}

/** A removed element back as it was: the undo of a removal. */
export async function restoreElement(id: string, version: number, reason = ''): Promise<WireframeElement> {
  const { data } = await apiClient.post<WireframeElement>(`/api/v1/wireframe-elements/${id}/restore/`, { version, reason })
  return data
}

export async function markWireframeReviewed(wireframeId: string, note = ''): Promise<Wireframe> {
  const { data } = await apiClient.post<Wireframe>(`/api/v1/wireframes/${wireframeId}/mark-reviewed/`, { note })
  return data
}

export async function copyWireframe(wireframeId: string): Promise<Wireframe> {
  const { data } = await apiClient.post<Wireframe>(`/api/v1/wireframes/${wireframeId}/copy/`)
  return data
}

/** Each plan's level, elevation and reference grid point as read from the drawings (OD-10). */
export async function getLevelProposals(projectId: string): Promise<LevelProposals> {
  const { data } = await apiClient.get<LevelProposals>(`/api/v1/projects/${projectId}/level-proposals/`)
  return data
}

/** Set the proposed values on these pages (audited, as when typed). */
/** ``replace``: also overwrite values a person saved (by default only blanks are filled). */
export async function applyLevelProposals(projectId: string, pages: string[], replace = false): Promise<{ applied: number }> {
  const { data } = await apiClient.post<{ applied: number }>(`/api/v1/projects/${projectId}/level-proposals/apply/`, { pages, replace })
  return data
}

// --- Column Scheduler ---------------------------------------------------------------------------

export async function getSchedulerColumns(wireframeId: string): Promise<SchedulerColumns> {
  const { data } = await apiClient.get<SchedulerColumns>(`/api/v1/wireframes/${wireframeId}/columns/`)
  return data
}

/** Change one column or many at once (all or none). Height moves the top; levels snap. */
export async function bulkEditColumns(
  wireframeId: string,
  items: { id: string; version: number }[],
  changes: ColumnChanges,
  reason = '',
): Promise<SchedulerColumns> {
  const { data } = await apiClient.post<SchedulerColumns>(`/api/v1/wireframes/${wireframeId}/columns/bulk-edit/`, {
    items,
    changes,
    reason,
  })
  return data
}

/** The columns as CSV, in the old Wireframer export's columns (mm). */
export async function downloadColumnsCsv(wireframeId: string, filename: string): Promise<void> {
  const { data } = await apiClient.get<Blob>(`/api/v1/wireframes/${wireframeId}/columns.csv`, { responseType: 'blob' })
  const url = URL.createObjectURL(data)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

/** Give the ABM entries the revision's column sections and heights. */
export async function applyColumnsToAbm(wireframeId: string): Promise<ApplyToAbmResult> {
  const { data } = await apiClient.post<ApplyToAbmResult>(`/api/v1/wireframes/${wireframeId}/columns/apply-to-abm/`)
  return data
}

/** The project's grid table: grid lines in project mm, filled from the drawings. */
export async function listProjectGrids(projectId: string): Promise<ProjectGrid[]> {
  const { data } = await apiClient.get<ProjectGrid[]>(`/api/v1/projects/${projectId}/grids/`)
  return data
}

/** Fill or refresh the grid table from the drawings; rows a person set or locked stay. */
export async function fillProjectGrids(projectId: string): Promise<GridFillResult> {
  const { data } = await apiClient.post<GridFillResult>(`/api/v1/projects/${projectId}/grids/fill/`)
  return data
}

/** Where a grid lies: from the origin (``position``), or measured from another grid
 *  (``reference``, its id, with a signed ``distance`` from it), which the grids measured from it follow. */
export interface GridPlacement {
  /** From the origin, as typed: 30'-0", -12'-6", 0 or 9144 mm. */
  position?: string
  reference?: string
  /** From the reference, signed: negative is left of or below it. */
  distance?: string
}

export interface GridChanges extends GridPlacement {
  label?: string
  angle_deg?: number | null
  hidden?: boolean
  locked?: boolean
}

export async function addProjectGrid(
  projectId: string,
  grid: GridPlacement & { label: string; direction: ProjectGrid['direction']; angle_deg?: number | null },
): Promise<ProjectGrid> {
  const { data } = await apiClient.post<ProjectGrid>(`/api/v1/projects/${projectId}/grids/`, grid)
  return data
}

export async function changeProjectGrid(projectId: string, gridId: string, changes: GridChanges): Promise<ProjectGrid> {
  const { data } = await apiClient.patch<ProjectGrid>(`/api/v1/projects/${projectId}/grids/${gridId}/`, changes)
  return data
}

/** Where a grid line's position comes from, plan by plan (the old Wireframer's grid path). */
export async function getGridSources(projectId: string, gridId: string): Promise<GridSource[]> {
  const { data } = await apiClient.get<GridSource[]>(`/api/v1/projects/${projectId}/grids/${gridId}/sources/`)
  return data
}

export async function deleteProjectGrid(projectId: string, gridId: string): Promise<void> {
  await apiClient.delete(`/api/v1/projects/${projectId}/grids/${gridId}/`)
}

/** A grids file (Tekla export, or a grids CSV): ``apply`` false previews it against the
 *  drawings, true puts it in the grid table (locked rows stay). */
export async function importProjectGrids(projectId: string, file: File, apply: boolean): Promise<GridImportResult> {
  const form = new FormData()
  form.append('file', file)
  form.append('apply', apply ? 'true' : 'false')
  const { data } = await apiClient.post<GridImportResult>(`/api/v1/projects/${projectId}/grids/import/`, form)
  return data
}

/** A plan page's members for Tekla: the old Wireframer's CSVs and the Tekla macro's payload. */
export async function getPageTekla(pageId: string): Promise<PageTekla> {
  const { data } = await apiClient.get<PageTekla>(`/api/v1/drawing-pages/${pageId}/tekla/`)
  return data
}

/** Every run page's members for Tekla in one beams and one columns CSV (the page Export CSV,
 *  for the whole project). */
export async function getProjectTekla(projectId: string): Promise<PageTekla> {
  const { data } = await apiClient.get<PageTekla>(`/api/v1/projects/${projectId}/tekla/`)
  return data
}

/** The chosen pages' members for Tekla, as the project's GET gives them. ``not_sent`` names the
 *  chosen pages left out and why (not run, failed, running). */
export async function getPagesTekla(projectId: string, pages: string[]): Promise<PageTekla> {
  const { data } = await apiClient.post<PageTekla>(`/api/v1/projects/${projectId}/tekla/`, { pages })
  return data
}

/** The project's column meta-groups: named groups of columns (by their members). */
export async function listColumnMetaGroups(projectId: string): Promise<ColumnMetaGroup[]> {
  const { data } = await apiClient.get<ColumnMetaGroup[]>(`/api/v1/projects/${projectId}/column-groups/`)
  return data
}

export async function createColumnMetaGroup(projectId: string, name: string, members: string[]): Promise<ColumnMetaGroup> {
  const { data } = await apiClient.post<ColumnMetaGroup>(`/api/v1/projects/${projectId}/column-groups/`, { name, members })
  return data
}

export async function deleteColumnMetaGroup(projectId: string, groupId: string): Promise<void> {
  await apiClient.delete(`/api/v1/projects/${projectId}/column-groups/${groupId}/`)
}
