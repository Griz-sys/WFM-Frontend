import { useEffect, useRef, type ReactNode } from 'react'

import type { ExtractedMember } from '../../api/types'
import type { ApiError } from '../../api/errors'
import { ErrorState, LoadingState } from '../../components/feedback/States'
import { Icon } from '../../components/ui/Icon'
import { IconButton } from '../../components/ui/IconButton'
import { Pills } from '../../components/ui/Pills'
import { isColumnMember, matchNote, MATCH_LABELS, weightPerFoot } from './memberAppearance'
import { memberRef, memberShown, type MemberFilter } from './memberList'

interface MembersPanelProps {
  members: ExtractedMember[]
  loading: boolean
  /** The members could not be loaded. */
  error: ApiError | Error | null
  onRetry: () => void
  filter: MemberFilter
  onFilter: (filter: MemberFilter) => void
  query: string
  onQuery: (query: string) => void
  selectedId: string | null
  hoveredId: string | null
  pickedIds: ReadonlySet<string>
  /** A click on a row: the member is lit on the drawing, which centres on it. */
  onSelect: (id: string) => void
  /** Double-click, Ctrl or ⌘ + click, or its edit button. */
  onOpen: (id: string) => void
  onHover: (id: string | null) => void
  /** What goes above the list (the Tekla colour filter). */
  header?: ReactNode
  /** The member being edited or added: shown instead of the list. */
  detail?: ReactNode
  /** Said under the list when the page has no members (not run, or none found). */
  empty: ReactNode
}

/** The page's members: filter, search, and a row for each. */
export function MembersPanel({ members, loading, error, onRetry, filter, onFilter, query, onQuery, selectedId, hoveredId, pickedIds, onSelect, onOpen, onHover, header, detail, empty }: MembersPanelProps) {
  const shown = members.filter((m) => memberShown(m, filter, query))
  const selectedRow = useRef<HTMLLIElement | null>(null)
  const list = useRef<HTMLUListElement | null>(null)
  // Closing the editor puts focus back on the member it was for (or the first one, if it was deleted),
  // rather than leaving it on a button that is gone. Never on the search box: the page's keys
  // (Ctrl+Z to undo a delete) do not work while typing in a field.
  const hadDetail = useRef(false)
  useEffect(() => {
    if (detail) hadDetail.current = true
    else if (hadDetail.current) {
      hadDetail.current = false
      const row = selectedRow.current?.querySelector<HTMLButtonElement>('.mrow__main') ?? list.current?.querySelector<HTMLButtonElement>('.mrow__main')
      row?.focus()
    }
  }, [detail])
  useEffect(() => {
    selectedRow.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [selectedId])
  if (detail) return <div className="viewer-members viewer-members--detail">{detail}</div>
  const count = (f: MemberFilter) => members.filter((m) => memberShown(m, f, '')).length

  return (
    <div className="viewer-members">
      <label className="search-field">
        <Icon name="search" size={16} />
        <input className="input" type="search" aria-label="Search members" placeholder="Search section, mark or grid" value={query} onChange={(e) => onQuery(e.target.value)} />
      </label>
      <Pills
        label="Show members"
        value={filter}
        onChange={onFilter}
        items={[
          { key: 'all', label: 'All', count: count('all') },
          { key: 'beam', label: 'Beams', count: count('beam') },
          { key: 'column', label: 'Columns', count: count('column') },
          { key: 'look', label: 'Needs a look', count: count('look'), icon: 'warn' },
        ]}
      />
      {header}
      {loading && <LoadingState label="Loading members…" />}
      {error && !loading && <ErrorState title="Could not load the members" error={error} onRetry={onRetry} />}
      {!loading && !error && members.length === 0 && <div className="viewer-members__empty">{empty}</div>}
      {!loading && members.length > 0 && shown.length === 0 && <p className="muted viewer-members__empty">No members match.</p>}
      <ul ref={list} className="members-list" aria-label="Members">
        {shown.map((m) => {
          const ref = memberRef(m)
          const selected = m.id === selectedId
          const name = m.designation || 'No section'
          return (
            <li
              key={m.id}
              ref={selected ? selectedRow : undefined}
              className={`mrow${selected ? ' is-sel' : ''}${m.id === hoveredId ? ' is-hover' : ''}${pickedIds.has(m.id) ? ' is-picked' : ''}`}
              data-member-id={m.id}
              onPointerEnter={() => onHover(m.id)}
              onPointerLeave={() => onHover(null)}
            >
              <button
                type="button"
                className="mrow__main"
                aria-pressed={selected}
                aria-label={`${name}${m.mark ? `, ${m.mark}` : ''}${ref ? `, ${ref}` : ''}`}
                onClick={(event) => {
                  if (event.ctrlKey || event.metaKey) return onOpen(m.id)
                  if (event.detail > 1) return
                  onSelect(m.id)
                }}
                onDoubleClick={() => onOpen(m.id)}
              >
                <Icon name={isColumnMember(m) ? 'column' : 'beam'} size={18} />
                <span className="mrow__txt">
                  <b>{name}</b>
                  <span className="muted">
                    {m.mark || '—'}
                    {(weightPerFoot(m) ?? matchNote(m) ?? (m.match_status === 'unsupported' ? MATCH_LABELS.unsupported : null)) && (
                      <> · {weightPerFoot(m) ?? matchNote(m) ?? MATCH_LABELS.unsupported}</>
                    )}
                  </span>
                </span>
                {ref && <span className="mrow__ref">{ref}</span>}
                {(m.origin === 'manual' || m.is_corrected) && (
                  <span className="mrow__dot" title="Edited by hand">
                    <span className="visually-hidden">Edited by hand</span>
                  </span>
                )}
                {m.needs_look && (
                  <span className="mrow__warn" title={m.look_reasons.map((r) => r.message).join(' ')}>
                    <Icon name="warn" size={16} />
                    <span className="visually-hidden">Needs a look: {m.look_reasons.map((r) => r.message).join(' ')}</span>
                  </span>
                )}
              </button>
              <IconButton icon="edit" small variant="flat" tip="left" label={`Edit ${name}${m.mark ? ` ${m.mark}` : ''}`} className="mrow__edit" onClick={() => onOpen(m.id)} />
            </li>
          )
        })}
      </ul>
    </div>
  )
}
