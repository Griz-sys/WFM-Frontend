import { Link } from 'react-router'

import type { DrawingPageListItem } from '../../api/types'
import { Icon } from '../../components/ui/Icon'
import { abmMark, isExtracted, pageState, teklaMark, type PageState } from './pageState'

const SEGMENTS: { state: PageState; label: string }[] = [
  { state: 'clear', label: 'Clear' },
  { state: 'look', label: 'Needs a look' },
  { state: 'running', label: 'Running' },
  { state: 'failed', label: 'Failed' },
  { state: 'none', label: 'Not run' },
]

/** The whole project's review in one strip: what is extracted, what needs a look, what is in the
 *  ABM and in Tekla, and the way to the next page to look at. ``pages`` are the pages in play
 *  (not hidden). */
export function ReviewStrip({ projectId, pages, onShowLook }: { projectId: string; pages: DrawingPageListItem[]; onShowLook: () => void }) {
  const n = pages.length
  const states = pages.map(pageState)
  const count = (s: PageState) => states.filter((x) => x === s).length
  const lookPages = pages.filter((_, i) => states[i] === 'look')
  const lookTotal = lookPages.reduce((sum, p) => sum + p.look_count, 0)
  const next = lookPages[0]
  const pagesWord = (k: number) => `${k} ${k === 1 ? 'page' : 'pages'}`

  return (
    <section className="card review" aria-label="Review progress">
      <div className="stat">
        <b>
          {pages.filter(isExtracted).length} <small>of {n}</small>
        </b>
        <span>Pages extracted</span>
      </div>
      {lookTotal > 0 && (
        <button type="button" className="stat stat--warn stat--button" onClick={onShowLook} title="Show the pages with members to look at">
          <b>{lookTotal}</b>
          <span>
            <Icon name="warn" size={14} />
            To look at, on {pagesWord(lookPages.length)}
          </span>
        </button>
      )}
      <div className="vsep" role="presentation" />
      <div className="stat">
        <b>
          {pages.filter((p) => abmMark(p) > 0).length} <small>of {n}</small>
        </b>
        <span>
          <Icon name="abm" size={14} />
          In ABM
        </span>
      </div>
      <div className="stat">
        <b>
          {pages.filter((p) => teklaMark(p) > 0).length} <small>of {n}</small>
        </b>
        <span>
          <Icon name="tekla" size={14} />
          In Tekla
        </span>
      </div>
      <div className="review__progress">
        <div className="state-bar state-bar--lg" role="img" aria-label={`Pages: ${SEGMENTS.map((s) => `${count(s.state)} ${s.label.toLowerCase()}`).join(', ')}`}>
          {SEGMENTS.filter((s) => s.state !== 'none' && count(s.state) > 0).map((s) => (
            <i key={s.state} data-state={s.state} style={{ width: `${(count(s.state) / n) * 100}%` }} title={`${count(s.state)} ${s.label.toLowerCase()}`} />
          ))}
        </div>
        <div className="state-key" aria-hidden="true">
          {SEGMENTS.map((s) => (
            <span key={s.state}>
              <i data-state={s.state} />
              {s.label}
            </span>
          ))}
        </div>
      </div>
      {next && (
        <Link className="button button--primary" to={`/projects/${projectId}/pages/${next.id}?look=1`}>
          Next to look at
          <Icon name="next" size={16} />
        </Link>
      )}
    </section>
  )
}
