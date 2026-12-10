import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'

import { getRunChanges } from '../../api/members'
import type { RunChangeMember } from '../../api/types'
import { StatusBadge } from '../../components/ui/StatusBadge'

const FIELD_NAMES: Record<string, string> = {
  designation: 'section',
  length_mm: 'length',
  quantity: 'quantity',
  studs_text: 'studs',
  camber_mm: 'camber',
  geometry: 'ends moved',
  member_type: 'type',
  mark: 'mark',
}

/** A member's name in the lists: its section, or its type when it has none (a column the
 *  Column Scheduler added for a symbol with no size beside it). */
const nameOf = (m: { designation: string; member_type: string }) =>
  m.designation || `${m.member_type ? m.member_type[0]!.toUpperCase() + m.member_type.slice(1) : 'Member'} (no size)`

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

interface RunChangesProps {
  pageId: string
  /** The page's current run: the comparison is with the run before it. */
  runId: string
  /** A member of the current run: select it and show it on the drawing. */
  onShow: (id: string) => void
  /** A member of the previous run (no longer listed): show where it was. */
  onShowOld: (member: RunChangeMember, label: string) => void
}

/** What running the page again changed, and which of people's fixes it kept (team, 10 Dec 2026).
 *  Shown only after a re-run; opened at once when a fix could not be kept. */
export function RunChanges({ pageId, runId, onShow, onShowOld }: RunChangesProps) {
  const changes = useQuery({ queryKey: ['drawing-page', pageId, 'run-changes', runId], queryFn: () => getRunChanges(pageId) })
  const data = changes.data
  const [open, setOpen] = useState<boolean | null>(null)
  if (!data?.previous_run) return null
  const { new: found, gone, changed, carried, not_carried: lost } = data
  const expanded = open ?? lost.length > 0
  const nothing = found.length + gone.length + changed.length + carried.length + lost.length === 0

  const item = (m: RunChangeMember, text: string, old = false) => (
    <li key={m.id}>
      <button type="button" className="link-button" onClick={() => (old ? onShowOld(m, text) : onShow(m.id))}>
        {text}
      </button>
    </li>
  )
  const named = (m: RunChangeMember) => [nameOf(m), m.length_display].filter(Boolean).join(' · ')

  return (
    <section className="run-changes" aria-label="Changes since the last run">
      <button type="button" className="run-changes__toggle" aria-expanded={expanded} onClick={() => setOpen(!expanded)}>
        <strong>Changes since the last run</strong> <span className="muted">(engine {data.previous_run.engine_version} before)</span>
      </button>
      <p className="run-changes__summary">
        {nothing ? (
          <span className="muted">The same members as before.</span>
        ) : (
          <>
            {found.length > 0 && <span>{plural(found.length, 'new member')}</span>}
            {gone.length > 0 && <span>{plural(gone.length, 'member')} gone</span>}
            {changed.length > 0 && <span>{plural(changed.length, 'member')} read differently</span>}
            {carried.length > 0 && <span>{plural(carried.length, 'fix', 'fixes')} kept</span>}
            {lost.length > 0 && <StatusBadge tone="warning" label={`${plural(lost.length, 'fix', 'fixes')} not kept: check`} />}
          </>
        )}
      </p>
      {expanded && !nothing && (
        <div className="run-changes__lists">
          {lost.length > 0 && (
            <>
              <h4>Fixes not kept</h4>
              <p className="muted">No member was found at the same place this time. Press one to see where it was, then fix it again or add it.</p>
              <ul aria-label="Fixes not kept">{lost.map((m) => item(m, `${named(m)} (was here)`, true))}</ul>
            </>
          )}
          {carried.length > 0 && (
            <>
              <h4>Fixes kept</h4>
              <ul aria-label="Fixes kept">
                {carried.map((c) =>
                  item(
                    c.member,
                    [
                      nameOf(c.member),
                      ...c.fields.map((f) => (f === 'review_status' ? c.member.review_status : (FIELD_NAMES[f] ?? f))),
                    ].join(' · '),
                  ),
                )}
              </ul>
            </>
          )}
          {changed.length > 0 && (
            <>
              <h4>Read differently</h4>
              <ul aria-label="Read differently">
                {changed.map((c) =>
                  item(
                    c.member,
                    `${[c.before.designation, c.before.length_display].filter(Boolean).join(' ')} → ${[c.after.designation, c.after.length_display].filter(Boolean).join(' ')}`,
                  ),
                )}
              </ul>
            </>
          )}
          {found.length > 0 && (
            <>
              <h4>New</h4>
              <ul aria-label="New members">{found.map((m) => item(m, named(m)))}</ul>
            </>
          )}
          {gone.length > 0 && (
            <>
              <h4>Gone</h4>
              <ul aria-label="Gone">{gone.map((m) => item(m, `${named(m)} (was here)`, true))}</ul>
            </>
          )}
        </div>
      )}
    </section>
  )
}
