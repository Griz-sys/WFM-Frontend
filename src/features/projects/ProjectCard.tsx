import { Link } from 'react-router'

import { PROJECT_STATUS_LABELS } from '../../api/types'
import type { ProjectListItem } from '../../api/types'
import { Icon } from '../../components/ui/Icon'
import { StatusBadge } from '../../components/ui/StatusBadge'
import { formatTonnes, formatTons } from '../abm/format'
import { Thumbnail } from '../drawings/Thumbnail'

const RELATIVE = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 31_557_600],
  ['month', 2_629_800],
  ['week', 604_800],
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
]

/** "5 minutes ago", "yesterday", "3 weeks ago". */
function timeAgo(iso: string, now = Date.now()) {
  const seconds = (new Date(iso).getTime() - now) / 1000
  const found = UNITS.find(([, size]) => Math.abs(seconds) >= size)
  return found ? RELATIVE.format(Math.round(seconds / found[1]), found[0]) : 'just now'
}

/** Client, team and people on the project, whichever are known. */
function projectMeta(project: Pick<ProjectListItem, 'client_name' | 'team_name' | 'member_count'>) {
  const parts = [project.client_name, project.team_name].filter(Boolean)
  if (project.member_count) parts.push(`${project.member_count} ${project.member_count === 1 ? 'member' : 'members'}`)
  return parts.join(' · ')
}

export function ProjectCard({ project }: { project: ProjectListItem }) {
  const meta = projectMeta(project)
  const hasTonnage = Number(project.tonnage.lb) > 0
  const updated = new Date(project.updated_at)

  return (
    <li className="project-card">
      <div className="project-card__thumb">
        {project.cover_page ? (
          <div role="img" aria-label={`Page 1 of ${project.name}`}>
            <Thumbnail page={{ id: project.cover_page, thumbnail_status: 'ready' }} alt="" />
          </div>
        ) : (
          <span className="project-card__thumb-empty muted">
            <Icon name="drawing" size={26} />
            No drawings
          </span>
        )}
      </div>
      <div className="project-card__body">
        <h2 className="project-card__title">
          <Link to={`/projects/${project.id}`} className="project-card__link">
            {project.name}
          </Link>
        </h2>
        {meta && <p className="project-card__meta muted">{meta}</p>}
        <StatusBadge
          tone={project.status === 'archived' ? 'neutral' : project.status === 'finalized' ? 'info' : 'success'}
          label={PROJECT_STATUS_LABELS[project.status]}
        />
        <dl className="project-card__facts">
          <div>
            <dt>Tonnage</dt>
            <dd>
              {hasTonnage ? (
                <>
                  {formatTons(project.tonnage)}
                  <span className="muted">{formatTonnes(project.tonnage)}</span>
                </>
              ) : (
                <span className="muted">—</span>
              )}
            </dd>
          </div>
          <div>
            <dt>Updated</dt>
            <dd>
              <time dateTime={project.updated_at} title={updated.toLocaleString()}>
                {timeAgo(project.updated_at)}
              </time>
              <span className="muted">
                {updated.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}
              </span>
            </dd>
          </div>
        </dl>
      </div>
    </li>
  )
}
