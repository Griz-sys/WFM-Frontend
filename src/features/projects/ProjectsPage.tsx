import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'

import { getProjectCounts, listProjects, type ProjectFilters } from '../../api/projects'
import { useAuth } from '../../auth/AuthContext'
import { EmptyState, ErrorState, LoadingState } from '../../components/feedback/States'
import { Button } from '../../components/ui/Button'
import { DropOverlay } from '../../components/ui/DropOverlay'
import { SelectField } from '../../components/ui/Field'
import { Icon } from '../../components/ui/Icon'
import { Pills, type PillItem } from '../../components/ui/Pills'
import { useDebouncedValue } from '../../lib/useDebouncedValue'
import { useDropFiles } from '../../lib/useDropFiles'
import { CreateProjectDialog } from './CreateProjectDialog'
import { ProjectCard } from './ProjectCard'

const PAGE_SIZE = 24
const SORT_OPTIONS = [
  { value: 'opened', label: 'Last opened' },
  { value: 'name', label: 'Name' },
  { value: 'look', label: 'Most to look at' },
]

type Pill = 'all' | 'look' | 'running' | 'clear' | 'archived'
const PILL_PROGRESS: Record<Pill, ProjectFilters['progress']> = { all: undefined, look: 'look', running: 'running', clear: 'clear', archived: undefined }

export function ProjectsPage() {
  const { can } = useAuth()
  const [search, setSearch] = useState('')
  const [pill, setPill] = useState<Pill>('all')
  const [ordering, setOrdering] = useState<NonNullable<ProjectFilters['ordering']>>('opened')
  const [offset, setOffset] = useState(0)
  // PDFs dropped on the page (or none): the dialog opens with them listed and the name filled in.
  const [creating, setCreating] = useState<{ files: File[] } | null>(null)
  const debouncedSearch = useDebouncedValue(search.trim())
  const canCreate = can('projects.create')
  const dragging = useDropFiles((files) => setCreating({ files }), { enabled: canCreate && !creating })

  // Archived projects appear only under their own pill, and every other pill leaves them out.
  const status = pill === 'archived' ? 'archived' : 'current'
  const filters: ProjectFilters = { search: debouncedSearch, status, progress: PILL_PROGRESS[pill], ordering, limit: PAGE_SIZE, offset }
  const query = useQuery({
    queryKey: ['projects', filters],
    queryFn: () => listProjects(filters),
    placeholderData: keepPreviousData,
  })
  // The pills' totals follow the search, not the pill itself.
  const counts = useQuery({
    queryKey: ['projects', 'counts', { search: debouncedSearch, status: 'current' }],
    queryFn: () => getProjectCounts({ search: debouncedSearch, status: 'current' }),
    placeholderData: keepPreviousData,
  })
  const archivedCounts = useQuery({
    queryKey: ['projects', 'counts', { search: debouncedSearch, status: 'archived' }],
    queryFn: () => getProjectCounts({ search: debouncedSearch, status: 'archived' }),
    placeholderData: keepPreviousData,
  })
  const failedCounts = [counts, archivedCounts].filter((q) => q.error && !q.data)
  const filtered = Boolean(debouncedSearch) || pill !== 'all'
  const total = query.data?.count ?? 0
  const pills: PillItem<Pill>[] = [
    { key: 'all', label: 'All', count: counts.data?.all },
    { key: 'look', label: 'Needs a look', count: counts.data?.look },
    { key: 'running', label: 'In progress', count: counts.data?.running },
    { key: 'clear', label: 'All clear', count: counts.data?.clear },
    { key: 'archived', label: 'Archived', count: archivedCounts.data?.all },
  ]

  function clearFilters() {
    setSearch('')
    setPill('all')
    setOffset(0)
  }

  return (
    <>
      <div className="page-header projects-header">
        <div>
          <h1>Projects</h1>
          <p className="projects-header__count muted">{query.data ? `${total} ${total === 1 ? 'project' : 'projects'}` : ' '}</p>
        </div>
        {canCreate && (
          <Button variant="primary" onClick={() => setCreating({ files: [] })}>
            <Icon name="plus" size={18} />
            New project
          </Button>
        )}
      </div>

      <div className="projects-bar" role="search" aria-label="Filter projects">
        <Pills
          label="Show projects"
          items={pills}
          value={pill}
          onChange={(next) => {
            setPill(next)
            setOffset(0)
          }}
        />
        <label className="search-field projects-bar__search">
          <Icon name="search" size={16} />
          <input
            className="input"
            type="search"
            aria-label="Search projects"
            placeholder="Search projects"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setOffset(0)
            }}
          />
        </label>
        <span className="projects-bar__spacer" />
        <SelectField
          label="Sort"
          options={SORT_OPTIONS}
          value={ordering}
          onChange={(e) => {
            setOrdering(e.target.value as typeof ordering)
            setOffset(0)
          }}
        />
      </div>

      {failedCounts.length > 0 && (
        <div className="notice notice--compact projects-bar__error" role="alert">
          <span>Could not load the totals on the filters above.</span>
          <Button variant="secondary" onClick={() => failedCounts.forEach((q) => void q.refetch())}>
            Try again
          </Button>
        </div>
      )}

      {query.isPending && <LoadingState label="Loading projects…" />}
      {query.error && !query.data && <ErrorState title="Could not load projects" error={query.error} onRetry={() => void query.refetch()} />}
      {query.data && query.data.results.length === 0 && (
        <EmptyState
          title={filtered ? 'No projects match' : 'No projects yet'}
          action={
            filtered ? (
              <Button onClick={clearFilters}>Clear search and filters</Button>
            ) : canCreate ? (
              <Button variant="primary" onClick={() => setCreating({ files: [] })}>
                Create your first project
              </Button>
            ) : undefined
          }
        >
          {filtered ? 'Try a different search or filter.' : 'Projects you create or are added to appear here. Drop a PDF anywhere on this page to start one.'}
        </EmptyState>
      )}

      {query.data && query.data.results.length > 0 && (
        <>
          <ul className="pj-cards" aria-label={`Projects, ${total} total`}>
            {query.data.results.map((project) => (
              <ProjectCard key={project.id} project={project} />
            ))}
          </ul>
          {total > PAGE_SIZE && (
            <nav className="pagination" aria-label="Project pages">
              <Button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
                Previous
              </Button>
              <span aria-live="polite">
                {offset + 1}–{offset + query.data.results.length} of {total}
              </span>
              <Button disabled={!query.data.next} onClick={() => setOffset(offset + PAGE_SIZE)}>
                Next
              </Button>
            </nav>
          )}
        </>
      )}

      {dragging && <DropOverlay>Drop PDFs to start a new project</DropOverlay>}
      <CreateProjectDialog key={creating ? 'open' : 'closed'} open={creating !== null} onClose={() => setCreating(null)} initialFiles={creating?.files} />
    </>
  )
}
