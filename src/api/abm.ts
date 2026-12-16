import { apiClient } from './client'
import { ApiError } from './errors'
import type { components } from './schema'
import type { AbmSummary, AbmTotals, AddedToAbm, DrawingPage, PaginatedAbmEntries } from './types'

/** ABM filters, as sent to GET /projects/:id/abm/ (all optional; lists are comma-separated). */
export interface AbmFilters {
  search?: string
  profile?: string
  designation?: string
  page?: string
  batch?: string
  review_status?: string
  source?: string
  match_status?: string
  confidence_lt?: string
  length_min?: string
  length_max?: string
  length_missing?: boolean
  /** No length, a length flagged as doubtful, or a column without its section. */
  to_check?: boolean
  quantity_min?: string
  quantity_max?: string
  include_rejected?: boolean
  /** Every page that has been run, not only those added to the project (not a final figure). */
  draft?: boolean
  ordering?: string
  limit?: number
  offset?: number
}

export async function listAbm(projectId: string, filters: AbmFilters): Promise<PaginatedAbmEntries> {
  const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined && v !== '' && v !== false))
  const { data } = await apiClient.get<PaginatedAbmEntries>(`/api/v1/projects/${projectId}/abm/`, { params })
  return data
}

export async function getAbmSummary(projectId: string, draft = false): Promise<AbmSummary> {
  const { data } = await apiClient.get<AbmSummary>(`/api/v1/projects/${projectId}/abm/summary/`, {
    params: draft ? { draft: true } : undefined,
  })
  return data
}

/** The draft ABM (every page that has been run, before review) as an Excel workbook. */
export async function downloadDraftAbm(projectId: string, filename: string): Promise<void> {
  const { data } = await apiClient.get<Blob>(`/api/v1/projects/${projectId}/abm/draft-export/`, { responseType: 'blob' })
  saveBlob(data, filename)
}

function saveBlob(data: Blob, filename: string): void {
  const url = URL.createObjectURL(data)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

/** The ABM of every page added to it (not a draft) as an Excel workbook. Nothing added: 409
 *  ``abm_empty``. The error body arrives as a blob, so it is read here to keep its code. */
export async function downloadAbm(projectId: string, filename: string): Promise<void> {
  const response = await apiClient.get<Blob>(`/api/v1/projects/${projectId}/abm/export/`, {
    responseType: 'blob',
    timeout: 0,
    validateStatus: () => true,
  })
  if (response.status >= 200 && response.status < 300) return saveBlob(response.data, filename)
  let body: unknown = null
  try {
    body = JSON.parse(await response.data.text())
  } catch {
    // not JSON: the generic message below
  }
  const error = (body as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error
  throw new ApiError({
    status: response.status,
    code: error?.code ?? 'http_error',
    message: error?.message ?? `The server returned an unexpected response (HTTP ${response.status}).`,
    details: error?.details,
  })
}

/** What goes: beams (braces and joists with them), columns, or both. */
export type MemberKinds = ('beams' | 'columns')[]
export const ALL_KINDS: MemberKinds = ['beams', 'columns']

export async function addPageToProject(pageId: string, kinds: MemberKinds = ALL_KINDS): Promise<DrawingPage> {
  const { data } = await apiClient.post<DrawingPage>(`/api/v1/drawing-pages/${pageId}/add-to-project/`, { kinds })
  return data
}

/** Every processed page of the project into the ABM; pages in another engineer's batch are skipped. */
export async function addProjectToAbm(projectId: string, kinds: MemberKinds): Promise<{ added: number; skipped: number }> {
  const { data } = await apiClient.post<{ added: number; skipped: number }>(`/api/v1/projects/${projectId}/add-to-abm/`, { kinds })
  return data
}

/** The chosen ``pages`` (every processed page when omitted) into the ABM. Adding a page again
 *  refreshes it: nothing is counted twice. ``not_added`` names the chosen pages left out and why. */
export async function addToAbm(projectId: string, options: { pages?: string[]; kinds?: MemberKinds } = {}): Promise<AddedToAbm> {
  const { data } = await apiClient.post<AddedToAbm>(`/api/v1/projects/${projectId}/add-to-abm/`, {
    kinds: options.kinds ?? ALL_KINDS,
    ...(options.pages ? { pages: options.pages } : {}),
  })
  return data
}

/** Note on the pages that their beams and/or columns went to Tekla. */
export async function recordTeklaPush(projectId: string, pages: string[], kinds: MemberKinds): Promise<void> {
  await apiClient.post(`/api/v1/projects/${projectId}/tekla-pushed/`, { pages, kinds })
}

export async function removePageFromProject(pageId: string, reason = ''): Promise<DrawingPage> {
  const { data } = await apiClient.post<DrawingPage>(`/api/v1/drawing-pages/${pageId}/remove-from-project/`, { reason })
  return data
}

export async function getAbmTotals(projectId: string, draft = false): Promise<AbmTotals> {
  const { data } = await apiClient.get<AbmTotals>(`/api/v1/projects/${projectId}/abm/totals/`, {
    params: draft ? { draft: true } : undefined,
  })
  return data
}

export type BeamMark = components['schemas']['Mark']
export type AssignMarkResult = components['schemas']['AssignMarkResult']

/** Beams known by a mark only (their sections in a schedule not in the set), per mark. */
export async function listBeamMarks(projectId: string): Promise<BeamMark[]> {
  const { data } = await apiClient.get<BeamMark[]>(`/api/v1/projects/${projectId}/abm/marks/`)
  return data
}

/** Give every beam with ``mark`` the section ``designation`` (audited, per beam). */
export async function assignMarkSection(projectId: string, mark: string, designation: string): Promise<AssignMarkResult> {
  const { data } = await apiClient.post<AssignMarkResult>(`/api/v1/projects/${projectId}/abm/marks/assign/`, { mark, designation })
  return data
}
