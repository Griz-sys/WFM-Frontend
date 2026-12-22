import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useNavigate } from 'react-router'

import { updateProject } from '../../api/projects'
import { PROJECT_STATUS_LABELS, type ProjectListItem } from '../../api/types'
import { Icon } from '../../components/ui/Icon'
import { AvatarDot } from '../../components/ui/AvatarDot'
import { MoreMenu } from '../../components/ui/MoreMenu'
import { StatusBadge } from '../../components/ui/StatusBadge'
import { useAbmDownload } from '../abm/useAbmDownload'
import { Thumbnail } from '../drawings/Thumbnail'
import { DeleteProjectDialog } from './DeleteProjectDialog'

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

/** What the page-state bar says in words, for a screen reader (and as its hover text). */
function pageStatesText(p: ProjectListItem['pages']) {
  return [
    `${p.clear} clear`,
    `${p.look} ${p.look === 1 ? 'needs' : 'need'} a look`,
    `${p.running} running`,
    p.failed ? `${p.failed} failed` : '',
    `${p.not_run} not run`,
  ]
    .filter(Boolean)
    .join(', ')
}

export function ProjectCard({ project }: { project: ProjectListItem }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const download = useAbmDownload(project)
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(project.name)
  const { pages } = project
  const total = pages.total
  const notRunYet = total > 0 && pages.not_run === total
  const canEdit = project.my_capabilities.includes('project.edit')
  const canDelete = project.my_capabilities.includes('project.archive')
  const opened = project.last_opened

  const rename = useMutation({
    mutationFn: (next: string) => updateProject(project.id, { name: next }, project.version),
    meta: { successMessage: 'Project renamed' },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['projects'] }),
  })

  // The field takes focus once the ⋯ menu has closed (it would pull focus back); a blur counts only after that.
  const armed = useRef(false)
  useEffect(() => {
    armed.current = false
    if (!renaming) return
    const timer = setTimeout(() => {
      input.current?.focus()
      input.current?.select()
      armed.current = true
    }, 0)
    return () => clearTimeout(timer)
  }, [renaming])

  function finishRename(save: boolean) {
    setRenaming(false)
    const next = name.trim()
    if (save && next && next !== project.name) rename.mutate(next)
    else setName(project.name)
  }
  function onKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') finishRename(true)
    if (event.key === 'Escape') {
      event.stopPropagation()
      finishRename(false)
    }
  }

  const segment = (state: string, count: number) =>
    count > 0 ? <i key={state} data-state={state} style={{ width: `${(count / total) * 100}%` }} /> : null
  const fact = (icon: 'abm' | 'tekla', count: number, what: string) => (
    <span className={count === total && total > 0 ? 'pj__done' : undefined} title={`${count} of ${total} pages ${what}`}>
      <Icon name={icon} size={15} />
      <span className="visually-hidden">{icon === 'abm' ? 'In the ABM' : 'Pushed to Tekla'}: </span>
      {count}/{total}
    </span>
  )

  return (
    <li className="pj" aria-label={project.name}>
      <Link to={`/projects/${project.id}`} className={notRunYet ? 'pj__thumb is-dim' : 'pj__thumb'} aria-label={`Open ${project.name}`} tabIndex={-1}>
        {project.cover_page ? (
          <Thumbnail page={{ id: project.cover_page, thumbnail_status: 'ready' }} alt="" />
        ) : (
          <span className="pj__thumb-empty muted">
            <Icon name="drawing" size={26} />
            No drawings
          </span>
        )}
        {notRunYet && <span className="pj__not-run">Not run yet</span>}
        {project.look_count > 0 && (
          <span className="pin pin--look">
            <Icon name="warn" size={13} />
            {project.look_count} to look at
          </span>
        )}
        {pages.running > 0 && (
          <span className="pin pin--run">
            <i className="spin" aria-hidden="true" />
            Extracting {pages.running}
          </span>
        )}
      </Link>
      <div className="pj__meta">
        <div className="pj__title">
          {renaming ? (
            <input
              ref={input}
              className="input pj__rename"
              aria-label={`Rename ${project.name}`}
              value={name}
              maxLength={200}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={onKey}
              onBlur={() => armed.current && finishRename(true)}
            />
          ) : (
            <h2>
              <Link to={`/projects/${project.id}`}>{project.name}</Link>
            </h2>
          )}
          <MoreMenu
            label={`More actions for ${project.name}`}
            className="pj__menu"
            items={[
              { label: 'Open', icon: 'projects', onSelect: () => void navigate(`/projects/${project.id}`) },
              ...(canEdit ? [{ label: 'Rename', icon: 'edit' as const, movesFocus: true, onSelect: () => setRenaming(true) }] : []),
              { label: 'Download ABM', icon: 'download', onSelect: () => download.mutate() },
              ...(canDelete ? [{ label: 'Delete project', icon: 'trash' as const, danger: true, separated: true, onSelect: () => setDeleting(true) }] : []),
            ]}
          />
        </div>
        {total > 0 && (
          <div className="state-bar" role="img" aria-label={`Pages: ${pageStatesText(pages)}`} title={pageStatesText(pages)}>
            {segment('clear', pages.clear)}
            {segment('look', pages.look)}
            {segment('running', pages.running)}
            {segment('failed', pages.failed)}
          </div>
        )}
        <div className="pj__facts">
          {project.status !== 'active' && <StatusBadge tone={project.status === 'archived' ? 'neutral' : 'info'} label={PROJECT_STATUS_LABELS[project.status]} />}
          <span>
            {total} {total === 1 ? 'page' : 'pages'}
          </span>
          {notRunYet ? <span>Not run yet</span> : total > 0 && (
            <>
              {fact('abm', project.abm_pages, 'in the ABM')}
              {fact('tekla', project.tekla_pages, 'pushed to Tekla')}
            </>
          )}
        </div>
        <p className="pj__when">
          {opened ? (
            <>
              <AvatarDot name={opened.by?.full_name || opened.by?.username || '?'} />
              <span>
                Opened <time dateTime={opened.at}>{timeAgo(opened.at)}</time>
                {opened.by ? ` by ${opened.by.full_name || opened.by.username}` : ''}
              </span>
            </>
          ) : (
            <span>Not opened yet</span>
          )}
        </p>
      </div>
      {deleting && <DeleteProjectDialog project={project} onClose={() => setDeleting(false)} />}
    </li>
  )
}
