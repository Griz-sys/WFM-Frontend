import { apiClient } from './client'
import type { Membership, PaginatedProjects, Project, ProjectCounts, ProjectRole, UserLookup } from './types'

export interface ProjectFilters {
  search?: string
  status?: 'current' | 'active' | 'finalized' | 'archived' | 'all'
  /** The home page's pills: projects with members to look at, pages running, or all clear. */
  progress?: 'look' | 'running' | 'clear'
  /** Last changed when omitted. */
  ordering?: 'opened' | 'name' | 'look'
  limit: number
  offset: number
}

const base = '/api/v1/projects/'

export async function listProjects(filters: ProjectFilters): Promise<PaginatedProjects> {
  const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== '' && v != null))
  const { data } = await apiClient.get<PaginatedProjects>(base, { params })
  return data
}

/** The pills' totals, for the same search and status as the list. */
export async function getProjectCounts(filters: Pick<ProjectFilters, 'search' | 'status'>): Promise<ProjectCounts> {
  const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== '' && v != null))
  const { data } = await apiClient.get<ProjectCounts>(`${base}counts/`, { params })
  return data
}

/** Note that the person opened the project (the home page's "Opened … by …"). */
export async function markProjectOpened(id: string): Promise<void> {
  await apiClient.post(`${base}${id}/opened/`)
}

export async function getProject(id: string): Promise<Project> {
  const { data } = await apiClient.get<Project>(`${base}${id}/`)
  return data
}

type ProjectSettings = Pick<Project, 'name' | 'client_name' | 'team_name' | 'tekla_version' | 'target_completion_date'>

export async function createProject(settings: Pick<ProjectSettings, 'name' | 'client_name' | 'tekla_version'>): Promise<Project> {
  const { data } = await apiClient.post<Project>(base, settings)
  return data
}

/** Rename and/or change the project's settings; ``version`` is the one edited (stale → 409). */
export async function updateProject(id: string, changes: Partial<ProjectSettings>, version: number): Promise<Project> {
  const { data } = await apiClient.patch<Project>(`${base}${id}/`, { ...changes, version })
  return data
}

export async function setArchived(id: string, archived: boolean, version: number): Promise<Project> {
  const { data } = await apiClient.post<Project>(`${base}${id}/${archived ? 'archive' : 'restore'}/`, {
    version,
  })
  return data
}

/** Deletes the project for everyone (owners): it leaves every list and link; its data is kept. */
export async function deleteProject(id: string, name: string): Promise<void> {
  await apiClient.post(`${base}${id}/delete/`, { name })
}

export async function listMembers(projectId: string): Promise<Membership[]> {
  const { data } = await apiClient.get<Membership[]>(`${base}${projectId}/members/`)
  return data
}

export async function addMember(projectId: string, userId: string, role: ProjectRole): Promise<Membership> {
  const { data } = await apiClient.post<Membership>(`${base}${projectId}/members/`, { user_id: userId, role })
  return data
}

export async function changeMemberRole(projectId: string, membershipId: string, role: ProjectRole) {
  const { data } = await apiClient.patch<Membership>(`${base}${projectId}/members/${membershipId}/`, { role })
  return data
}

export async function removeMember(projectId: string, membershipId: string): Promise<void> {
  await apiClient.delete(`${base}${projectId}/members/${membershipId}/`)
}

export async function lookupUsers(search: string): Promise<UserLookup[]> {
  const { data } = await apiClient.get<UserLookup[]>('/api/v1/users/lookup/', { params: { search } })
  return data
}
