import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import type { ExtractedMember } from '../../../api/types'
import { Button } from '../../../components/ui/Button'
import { TextField } from '../../../components/ui/Field'
import { REVIEW_STATUS } from '../../review/reviewStatus'
import { countedElsewhere, isColumnMember, labelExtras, lengthNote, matchNote, memberKind, MEMBER_KINDS, sectionName, weightPerFoot } from '../memberAppearance'
import { stepId } from '../teklaColours'

interface QuantitiesPanelProps {
  members: ExtractedMember[]
  loading: boolean
  selectedId: string | null
  hoveredId: string | null
  onSelect: (id: string) => void
  /** Open a member's edit form (selecting only shows it on the drawing). */
  onEdit?: (id: string) => void
  onHover: (id: string | null) => void
  /** Review progress/actions and the selected member's editor, shown above the list. */
  children?: ReactNode
  onAdd?: () => void
  /** The ids of the ticked members. Kept by the page: a box dragged on the drawing ticks some too. */
  ticked: ReadonlySet<string>
  onTick: (ids: string[], on: boolean) => void
  /** Actions for the members ticked in the list; no tick boxes without it. */
  bulkActions?: (chosen: ExtractedMember[], clear: () => void) => ReactNode
}

/** Short flags for a row: section type problems first, then how the length was obtained. */
function memberFlags(member: ExtractedMember, kind: ReturnType<typeof memberKind>): string {
  const flags: string[] = []
  if (kind === 'unsupported') flags.push(MEMBER_KINDS.unsupported.label)
  const match = matchNote(member)
  if (match) flags.push(match)
  const note = lengthNote(member)
  if (note) flags.push(note)
  if (!flags.length && kind === 'low') flags.push(MEMBER_KINDS.low.label)
  return flags.join(' · ')
}

/** The row's Flags text. */
function flagsText(member: ExtractedMember): string {
  return member.origin === 'manual' ? 'Manual' : memberFlags(member, memberKind(member))
}

/** What a row shows: members that show the same are listed as one row (66 alike columns on a
 *  sheet are one line, opened to the members on request). */
function rowKey(member: ExtractedMember): string {
  const length = member.length_mm != null ? member.length_display : (countedElsewhere(member) ?? (isColumnMember(member) ? 'levels' : '-'))
  return [member.designation, labelExtras(member), length, weightPerFoot(member), member.review_status, member.is_corrected, flagsText(member)].join('|')
}

/** Every detected member on the page, linked both ways with the drawing. */
export function QuantitiesPanel({ members, loading, selectedId, hoveredId, onSelect, onEdit, onHover, children, onAdd, ticked, onTick: tick, bulkActions }: QuantitiesPanelProps) {
  const [search, setSearch] = useState('')
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>())

  const query = search.trim().toUpperCase().replace(/\s+/g, '')
  const visible = useMemo(() => (query ? members.filter((m) => m.designation.includes(query)) : members), [members, query])
  // Selected on the drawing → bring its row into view.
  useEffect(() => {
    if (!selectedId) return
    rowRefs.current.get(selectedId)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [selectedId])

  // Members, not quantities: the totals are the ABM draft's (the estimator's view).
  const total = members.length
  const number = useMemo(() => new Map(members.map((m, i) => [m.id, i + 1])), [members])
  // Ticked members still on the page (a re-run replaces them).
  const chosen = useMemo(() => members.filter((m) => ticked.has(m.id)), [members, ticked])
  const groups = useMemo(() => {
    const byKey = new Map<string, ExtractedMember[]>()
    for (const m of visible) {
      const key = rowKey(m)
      const group = byKey.get(key)
      if (group) group.push(m)
      else byKey.set(key, [m])
    }
    return [...byKey]
  }, [visible])
  // The members in the order the rows read, a group's members after its heading.
  const order = useMemo(() => groups.flatMap(([, group]) => group.map((m) => m.id)), [groups])
  // ↑ / ↓ select the member above / below the highlighted one, as clicking its row would.
  const tableRef = useRef<HTMLDivElement>(null)
  const refocus = useRef<string | null>(null)
  useEffect(() => {
    if (!selectedId || !order.includes(selectedId)) return
    const onKey = (event: KeyboardEvent) => {
      if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || event.defaultPrevented) return
      if (event.ctrlKey || event.metaKey || event.altKey || document.querySelector('[role="dialog"]')) return
      const target = event.target as HTMLElement
      const typing = target instanceof HTMLInputElement ? !['checkbox', 'radio', 'button'].includes(target.type) : ['TEXTAREA', 'SELECT'].includes(target.tagName)
      if (typing || target.isContentEditable) return
      const id = stepId(order, selectedId, event.key === 'ArrowDown' ? 1 : -1)
      if (!id) return
      event.preventDefault() // not also scroll the panel
      // Keyboard focus follows the highlight when it was on the list.
      refocus.current = tableRef.current?.contains(document.activeElement) ? id : null
      onSelect(id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [order, selectedId, onSelect])
  useEffect(() => {
    if (!selectedId || refocus.current !== selectedId) return
    refocus.current = null
    rowRefs.current.get(selectedId)?.querySelector<HTMLElement>('button.link-button')?.focus({ preventScroll: true })
  }, [selectedId])
  const showFlags = useMemo(() => visible.some((m) => flagsText(m) !== ''), [visible])
  const toggleGroup = (key: string) =>
    setOpened((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const allVisibleTicked = visible.length > 0 && visible.every((m) => ticked.has(m.id))

  const memberRow = (m: ExtractedMember, nested: boolean) => {
    const selected = m.id === selectedId
    return (
      <tr
        key={m.id}
        className={nested ? 'quantities__member' : undefined}
        ref={(el) => {
          if (el) rowRefs.current.set(m.id, el)
          else rowRefs.current.delete(m.id)
        }}
        data-selected={selected || undefined}
        data-hovered={m.id === hoveredId || undefined}
        onPointerEnter={() => onHover(m.id)}
        onPointerLeave={() => onHover(null)}
      >
        {bulkActions && (
          <td>
            <input
              type="checkbox"
              aria-label={`Choose ${sectionName(m)}, member ${number.get(m.id)}`}
              checked={ticked.has(m.id)}
              onChange={(e) => tick([m.id], e.target.checked)}
            />
          </td>
        )}
        <td>
          <button
            type="button"
            className="link-button"
            aria-pressed={selected}
            aria-label={`${sectionName(m)}, member ${number.get(m.id)}. Show on drawing`}
            onClick={() => onSelect(m.id)}
          >
            {m.designation || (
              <span className="muted nowrap" title="No section label on the drawing for this member (its length is known). Enter the section, or add the sheet that lists it">
                {sectionName(m)}
              </span>
            )}
          </button>
          {labelExtras(m) && (
            <span className="muted nowrap" title="Studs and camber, as printed with the label">
              {' '}
              {labelExtras(m)}
            </span>
          )}
        </td>
        <td className="muted nowrap">
          {m.length_mm != null ? (
            m.length_display
          ) : countedElsewhere(m) ? (
            <span title="The same column is counted on another sheet: it has no length here and is not in the ABM">
              {countedElsewhere(m)}
            </span>
          ) : isColumnMember(m) ? (
            <span title="A column's length is its storey height: set the page's level and add it to the project">From levels</span>
          ) : (
            <>
              <span aria-hidden="true">—</span>
              <span className="visually-hidden">Not measured</span>
            </>
          )}
        </td>
        <td className="num nowrap">
          {weightPerFoot(m)?.replace(' lb/ft', '') ?? (
            <span className="muted" aria-label="No weight">
              —
            </span>
          )}
        </td>
        <td className="nowrap">
          {REVIEW_STATUS[m.review_status].label}
          {m.is_corrected && <span className="muted"> · corrected</span>}
        </td>
        {showFlags && <td className="nowrap">{flagsText(m)}</td>}
        {onEdit && (
          <td>
            <button
              type="button"
              className="link-button"
              title="Edit"
              aria-label={`Edit ${sectionName(m)}, member ${number.get(m.id)}`}
              onClick={() => onEdit(m.id)}
            >
              ✎
            </button>
          </td>
        )}
      </tr>
    )
  }

  return (
    <div className="panel">
      <div className="panel__header panel__header--row">
        <div>
          <h2>Quantities</h2>
          <p className="muted" title="Weight per foot from the project’s section data">
            {total} {total === 1 ? 'member' : 'members'}
          </p>
        </div>
        {onAdd && <Button onClick={onAdd}>+ Add member</Button>}
      </div>
      {children}
      {bulkActions && chosen.length > 0 && bulkActions(chosen, () => tick(chosen.map((m) => m.id), false))}
      <div className="panel__controls">
        <TextField label="Search sections" type="search" placeholder="e.g. W12X26" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {loading && <p className="muted">Loading members…</p>}
      {!loading && members.length === 0 && <p className="muted">No members detected on this page.</p>}
      {!loading && members.length > 0 && visible.length === 0 && <p className="muted">No sections match “{search}”.</p>}

      {visible.length > 0 && (
        <div className="panel__table" ref={tableRef}>
          <table className="table table--compact quantities">
            <caption className="visually-hidden">
              Detected members. Select one to show it on the drawing; the up and down arrow keys then move to the member above or below.
            </caption>
            <thead>
              <tr>
                {bulkActions && (
                  <th scope="col">
                    <input
                      type="checkbox"
                      aria-label="Choose every member listed"
                      checked={allVisibleTicked}
                      onChange={(e) => tick(visible.map((m) => m.id), e.target.checked)}
                    />
                  </th>
                )}
                <th scope="col">Section</th>
                <th scope="col">Length</th>
                <th scope="col" className="num">
                  Wt/ft
                </th>
                <th scope="col">Status</th>
                {showFlags && <th scope="col">Flags</th>}
                {onEdit && (
                  <th scope="col">
                    <span className="visually-hidden">Edit</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {groups.map(([key, group]) => {
                const first = group[0]!
                if (group.length === 1) return memberRow(first, false)
                const open = opened.has(key) || group.some((m) => m.id === selectedId)
                const name = sectionName(first)
                return (
                  <Fragment key={key}>
                    <tr className="quantities__group">
                      {bulkActions && (
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Choose all ${group.length} ${name}`}
                            checked={group.every((m) => ticked.has(m.id))}
                            onChange={(e) => tick(group.map((m) => m.id), e.target.checked)}
                          />
                        </td>
                      )}
                      <td>
                        <button
                          type="button"
                          className="link-button nowrap"
                          aria-expanded={open}
                          aria-label={`${name} × ${group.length}: show each member`}
                          onClick={() => toggleGroup(key)}
                        >
                          <span aria-hidden="true">{open ? '▾' : '▸'} </span>
                          {first.designation || name} <span className="quantities__count">× {group.length}</span>
                        </button>
                      </td>
                      <td className="muted nowrap">
                        {first.length_mm != null ? first.length_display : (countedElsewhere(first) ?? (isColumnMember(first) ? 'From levels' : '—'))}
                      </td>
                      <td className="num nowrap">{weightPerFoot(first)?.replace(' lb/ft', '') ?? '—'}</td>
                      <td className="nowrap">
                        {REVIEW_STATUS[first.review_status].label}
                        {first.is_corrected && <span className="muted"> · corrected</span>}
                      </td>
                      {showFlags && <td className="nowrap">{flagsText(first)}</td>}
                      {onEdit && <td />}
                    </tr>
                    {open && group.map((m) => memberRow(m, true))}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
