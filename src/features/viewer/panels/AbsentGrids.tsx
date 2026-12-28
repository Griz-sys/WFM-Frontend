import { useEffect, useId, useRef, useState } from 'react'

import type { AbsentGrid, AbsentGridMember } from '../../../api/types'
import { ErrorState, LoadingState } from '../../../components/feedback/States'
import { Button } from '../../../components/ui/Button'
import { isColumnMember } from '../memberAppearance'
import { PageSection } from '../PageSection'
import type { AbsentGridsState } from '../useAbsentGrids'

const TITLE = 'Not drawn on this plan'

interface AbsentGridsProps {
  absent: AbsentGridsState
  canEdit: boolean
  /** Must be stable: it is also called as a review closes, to unlight its last member. */
  onHoverMember: (id: string | null) => void
}

const count = (n: number) => `${n} member${n === 1 ? '' : 's'}`

const endHere = (members: AbsentGridMember[]) => `${count(members.length)} end${members.length === 1 ? 's' : ''} here`

function whichEnd(member: AbsentGridMember): string {
  if (isColumnMember(member)) return 'column'
  return member.at.length > 1 ? 'both ends' : (member.at[0] ?? 'end')
}

const SHEETS_NAMED = 3

const sheetNames = ({ sheets }: AbsentGrid) => sheets.map((s) => s.sheet_number || `page ${s.page_number}`)

function whereDrawn(grid: AbsentGrid): string {
  const names = sheetNames(grid)
  // a single name takes no more room than "and 1 more"
  const more = names.length > SHEETS_NAMED + 1 ? names.length - SHEETS_NAMED : 0
  const named = `${names.slice(0, more ? SHEETS_NAMED : undefined).join(', ')}${more ? ` and ${more} more` : ''}`
  return `${grid.distance_display} from ${grid.reference}${named ? ` · drawn on ${named}` : ''}`
}

function status({ state, members }: AbsentGrid): string {
  if (state !== 'used') return endHere(members)
  return members.length ? `${members.filter((m) => m.snapped).length} of ${count(members.length)} snapped` : 'no members end here'
}

const KINDS: [AbsentGrid['state'], string][] = [
  ['offered', 'to review'],
  ['used', 'added'],
  ['ignored', 'ignored'],
]

/** Says how many grids there are of each kind, as "2 to review · 1 ignored". */
const summary = (grids: AbsentGrid[]) =>
  KINDS.flatMap(([state, name]) => {
    const n = grids.filter((g) => g.state === state).length
    return n ? `${n} ${name}` : []
  }).join(' · ')

/** The project's grids that this plan leaves out though its members end there, folded at first.
 *  Each can be reviewed and its ticked members snapped to it, or ignored on this page. */
export function AbsentGrids({ absent, canEdit, onHoverMember }: AbsentGridsProps) {
  const { grids, reason, error, review } = absent
  const id = useId()
  const [unfolded, setUnfolded] = useState(false)
  const [showIgnored, setShowIgnored] = useState(false)
  const header = useRef<HTMLButtonElement>(null)
  const reviewButtons = useRef(new Map<string, HTMLButtonElement>())
  const reviewed = useRef<string | null>(null)
  const changed = useRef<string | null>(null)

  // Focus is moved only when the button that had it is gone.
  const returnFocus = (label: string) => {
    if (document.activeElement !== document.body) return
    ;(reviewButtons.current.get(label) ?? header.current)?.focus()
  }
  const open = review?.label ?? null
  useEffect(() => {
    const was = reviewed.current
    reviewed.current = open
    if (was !== null && open === null) returnFocus(was)
  }, [open])
  useEffect(() => {
    const label = changed.current
    changed.current = null
    if (label !== null) returnFocus(label)
  }, [grids])

  if (error)
    return (
      <section aria-label={TITLE}>
        <ErrorState title="Could not check for grids this plan leaves out" error={error} onRetry={absent.retry} />
      </section>
    )
  if (absent.loading) return <LoadingState label="Checking for grids this plan leaves out…" />
  if (!grids || reason === 'not_a_plan') return null
  const cannotCompare = reason ? <p className="muted">Grids from other plans can’t be compared with this page yet: its scale or a shared grid is missing.</p> : null
  if (grids.length === 0) return cannotCompare

  const ignored = grids.filter((g) => g.state === 'ignored')
  // not `disabled`, which would drop the focus of the button pressed
  const waiting = absent.busy || undefined
  const act = (action: (grid: AbsentGrid) => void, grid: AbsentGrid) => {
    if (absent.busy) return
    changed.current = grid.label
    action(grid)
  }
  const toggle = () => {
    // a refused snap says why in the review, which must be on screen by then
    if (review?.saving) return
    if (unfolded) absent.closeReview()
    setUnfolded(!unfolded)
  }

  return (
    <PageSection title={TITLE} meta={summary(grids)} open={unfolded} onToggle={toggle} toggleRef={header}>
      <div className="absent-grids">
        {cannotCompare}
        <ul>
          {grids
            .filter((g) => g.state !== 'ignored')
            .map((grid) => {
              const { label } = grid
              const used = grid.state === 'used'
              const expanded = open === label
              return (
                <li key={label}>
                  <div className="absent-grids__row">
                    <p>
                      <b>Grid {label}</b> · {status(grid)}
                      {!used && (
                        <span className="muted grid-row__note" title={sheetNames(grid).join(', ') || undefined}>
                          {whereDrawn(grid)}
                        </span>
                      )}
                    </p>
                    {canEdit && (
                      <div className="absent-grids__acts">
                        {(grid.members.length > 0 || expanded) && (
                          <Button
                            ref={(button) => {
                              if (button) reviewButtons.current.set(label, button)
                              return () => void reviewButtons.current.delete(label)
                            }}
                            aria-expanded={expanded}
                            aria-controls={expanded ? `${id}-review` : undefined}
                            aria-label={used ? `Change members of grid ${label}` : `Review grid ${label}`}
                            onClick={() => (expanded ? absent.closeReview() : absent.openReview(grid))}
                          >
                            {used ? 'Change members' : 'Review'}
                          </Button>
                        )}
                        {/* keyed: one element for both would keep the focus of Remove on Ignore */}
                        {used ? (
                          <Button key="remove" aria-disabled={waiting} aria-label={`Remove grid ${label}`} onClick={() => act(absent.reset, grid)}>
                            Remove
                          </Button>
                        ) : (
                          <Button key="ignore" aria-disabled={waiting} aria-label={`Ignore grid ${label}`} onClick={() => act(absent.ignore, grid)}>
                            Ignore
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                  {canEdit && expanded && review && (
                    <MemberReview
                      key={label}
                      id={`${id}-review`}
                      grid={grid}
                      ticked={review.ticked}
                      saving={review.saving}
                      waiting={absent.busy && !review.saving}
                      error={review.error}
                      onTick={absent.tick}
                      onSnap={(members) => absent.snap(grid, members)}
                      onCancel={absent.closeReview}
                      onHoverMember={onHoverMember}
                    />
                  )}
                </li>
              )
            })}
        </ul>
        {ignored.length > 0 && (
          <>
            <button type="button" className="link-button absent-grids__ignored" aria-expanded={showIgnored} aria-controls={`${id}-ignored`} onClick={() => setShowIgnored((s) => !s)}>
              Ignored ({ignored.length})
            </button>
            <ul id={`${id}-ignored`} hidden={!showIgnored}>
              {ignored.map((grid) => (
                <li key={grid.label} className="absent-grids__row">
                  <p>
                    <b>Grid {grid.label}</b> · {status(grid)}
                  </p>
                  {canEdit && (
                    <div className="absent-grids__acts">
                      <Button aria-disabled={waiting} aria-label={`Offer again: grid ${grid.label}`} onClick={() => act(absent.reset, grid)}>
                        Offer again
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </PageSection>
  )
}

interface MemberReviewProps {
  id: string
  grid: AbsentGrid
  ticked: ReadonlySet<string>
  saving: boolean
  /** Another change to the page is saving. */
  waiting: boolean
  error: string | null
  onTick: (ids: Iterable<string>) => void
  onSnap: (members: string[]) => void
  onCancel: () => void
  onHoverMember: (id: string | null) => void
}

/** The members that end at an absent grid, each with a tick, and the button that snaps them. */
function MemberReview({ id, grid, ticked, saving, waiting, error, onTick, onSnap, onCancel, onHoverMember }: MemberReviewProps) {
  const group = useRef<HTMLDivElement>(null)
  const { members } = grid
  // only the members still listed: one that left the grid since it was ticked would be refused
  const chosen = members.filter((m) => ticked.has(m.id)).map((m) => m.id)
  useEffect(() => {
    group.current?.focus()
    return () => onHoverMember(null)
  }, [onHoverMember])
  // The Snap button is disabled while it saves, which drops its focus.
  useEffect(() => {
    if (error && document.activeElement === document.body) group.current?.focus()
  }, [error])

  return (
    <div ref={group} id={id} className="absent-review" role="group" aria-label={`Members to snap to grid ${grid.label}`} tabIndex={-1}>
      <div className="absent-review__all">
        <button type="button" className="link-button" disabled={saving} onClick={() => onTick(members.map((m) => m.id))}>
          Select all
        </button>
        <button type="button" className="link-button" disabled={saving} onClick={() => onTick([])}>
          Select none
        </button>
      </div>
      <ul>
        {members.map((m) => (
          <li key={m.id} onPointerEnter={() => onHoverMember(m.id)} onPointerLeave={() => onHoverMember(null)} onFocus={() => onHoverMember(m.id)} onBlur={() => onHoverMember(null)}>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={ticked.has(m.id)}
                disabled={saving}
                onChange={(e) => onTick(e.target.checked ? [...chosen, m.id] : chosen.filter((other) => other !== m.id))}
              />
              <span>
                {m.designation || 'No section'} <span className="muted">· {whichEnd(m)} · {m.gap_display} away</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {error && (
        <p className="field__error" role="alert">
          {error}
        </p>
      )}
      <div className="button-row button-row--tight">
        <Button variant="primary" disabled={chosen.length === 0} aria-disabled={waiting || undefined} loading={saving} onClick={() => onSnap(chosen)}>
          Snap {count(chosen.length)}
        </Button>
        <Button disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <p className="muted">Unticked members stay where they are.</p>
    </div>
  )
}
