import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { Icon } from '../../components/ui/Icon'
import { IconButton, IconLink } from '../../components/ui/IconButton'
import { MoreMenu, type MoreMenuItem } from '../../components/ui/MoreMenu'
import type { ZoomControls } from './DrawingStage'
import { ShowMenu, type ShowOption } from './ShowMenu'
import { ZoomButtons } from './ZoomButtons'

export type Tool = 'box' | 'beam' | 'column' | 'grid'

export interface Crumb {
  label: string
  to?: string
}

interface TopBarProps {
  backTo: string
  crumbs: Crumb[]
  /** "Page 2 of 12": the page's title; the sheet's name follows it. */
  title: ReactNode
  /** Members to look at on this page. */
  lookCount: number
  onNextLook: () => void
  thicknessOn: boolean
  onThickness: (on: boolean) => void
  /** Whether the person may change the page: the editing tools are shown only then. */
  canEdit: boolean
  tool: Tool | null
  onTool: (tool: Tool | null) => void
  undo: { label?: string; busy: boolean; onClick: () => void } | null
  redo: { label?: string; busy: boolean; onClick: () => void } | null
  /** Run extraction again, for this page. */
  run: ReactNode
  modelTo: string
  canPush: boolean
  onAsk: (kind: 'abm' | 'tekla') => void
  tools: MoreMenuItem[]
  onKeys: () => void
  panelOpen: boolean
  onPanel: () => void
}

const TOOLS: { tool: Tool; icon: 'boxSelect' | 'beam' | 'column' | 'grid'; label: string }[] = [
  { tool: 'box', icon: 'boxSelect', label: 'Select several: drag a box (S)' },
  { tool: 'beam', icon: 'beam', label: 'Add a missed beam (B)' },
  { tool: 'column', icon: 'column', label: 'Add a missed column (C)' },
  { tool: 'grid', icon: 'grid', label: 'Add a grid (G)' },
]

/** The drawing page's top bar: where you are, what is left to look at, and the tools. */
export function ViewerTopBar(p: TopBarProps) {
  return (
    <header className="ws-top">
      <IconLink icon="back" small label="Back to project" tip="right" to={p.backTo} />
      <nav aria-label="Breadcrumb" className="crumbs">
        {p.crumbs.map((c) => (
          <span key={c.label} className="crumbs__item">
            {c.to ? <Link to={c.to}>{c.label}</Link> : c.label}
            <Icon name="next" size={14} />
          </span>
        ))}
        <h1 className="crumbs__current">{p.title}</h1>
      </nav>
      <button type="button" className={`badge ${p.lookCount ? 'badge--warn' : 'badge--ok'}`} onClick={p.onNextLook} title="Go to the next member that needs a look (N)">
        <Icon name={p.lookCount ? 'warn' : 'check'} size={14} />
        {p.lookCount ? `${p.lookCount} to look at` : 'Nothing to look at'}
        {p.lookCount > 0 && <Icon name="next" size={14} />}
      </button>
      <span className="ws-top__spacer" />
      {p.canEdit && (
        <>
          <label className="tswitch" title="Pick by line thickness (T)">
            <Icon name="thickness" size={20} />
            <span className="visually-hidden">Pick by line thickness</span>
            <input type="checkbox" role="switch" checked={p.thicknessOn} onChange={(e) => p.onThickness(e.target.checked)} />
            <i aria-hidden="true" />
          </label>
          <div className="toolgroup" role="group" aria-label="Tools">
            {TOOLS.map((t) => (
              <IconButton key={t.tool} icon={t.icon} label={t.label} pressed={p.tool === t.tool} onClick={() => p.onTool(p.tool === t.tool ? null : t.tool)} />
            ))}
          </div>
          <div className="toolgroup" role="group" aria-label="History">
            <IconButton icon="undo" label={p.undo?.label ? `Undo: ${p.undo.label} (Ctrl+Z)` : 'Undo (Ctrl+Z)'} disabled={!p.undo?.label || p.undo.busy} onClick={p.undo?.onClick} />
            <IconButton icon="redo" label={p.redo?.label ? `Redo: ${p.redo.label} (Ctrl+Y)` : 'Redo (Ctrl+Y)'} disabled={!p.redo?.label || p.redo.busy} onClick={p.redo?.onClick} />
          </div>
        </>
      )}
      <div className="toolgroup" role="group" aria-label="Page">
        {p.run}
        <IconLink icon="cube" label="3D model" to={p.modelTo} />
        {p.canPush && <IconButton icon="abmAdd" label="Add to ABM" onClick={() => p.onAsk('abm')} />}
      </div>
      {p.canPush && <IconButton icon="tekla" label="Push to Tekla" variant="primary" tip="left" onClick={() => p.onAsk('tekla')} />}
      <span className="rd-sep" />
      {p.tools.length > 0 && <MoreMenu label="More page tools" items={p.tools} />}
      <button type="button" className="ibtn ibtn--flat" aria-label="Keyboard shortcuts (?)" data-tip="Keyboard shortcuts (?)" data-tip-pos="left" onClick={p.onKeys}>
        <b className="ibtn__glyph" aria-hidden="true">
          ?
        </b>
      </button>
      <IconButton icon="panel" label={p.panelOpen ? 'Hide side panel (P)' : 'Show side panel (P)'} tip="left" pressed={!p.panelOpen} onClick={p.onPanel} />
    </header>
  )
}

export interface PagerPage {
  id: string
  label: string
  /** "3 to look at", "running", "not run" */
  note: string
}

interface StatusBarProps {
  legend: ReactNode
  /** Several members picked: how many, and what to do with them. */
  bulk: { text: string; onEdit?: () => void; /** None of the picks is on the members list right now (its tab and search). */ editDisabled?: boolean; onDelete?: () => void; onClear: () => void } | null
  pages: PagerPage[]
  pageId: string
  onGo: (id: string) => void
  show: { grids: boolean; beams: boolean; columns: boolean }
  /** Column symbols found on the plan, counted beside the Columns tick; ``columnsTitle`` says which sizes. */
  columnCount: number | null
  columnsTitle: string | undefined
  onShow: (key: 'grids' | 'beams' | 'columns', on: boolean) => void
  showOptions: ShowOption[]
  zoom: ZoomControls
}

/** A tool's instruction, or the thickness switch's, over the top of the drawing. The status region
 *  stays mounted while empty so that screen readers announce a hint when it arrives. */
export function StageHint({ children }: { children: ReactNode }) {
  return (
    <div className="stage-hint" role="status">
      {children ? <div className="hint">{children}</div> : null}
    </div>
  )
}

/** The bar under the drawing: legend or picks, the pages, what is shown, and zoom. */
export function ViewerStatusBar({ legend, bulk, pages, pageId, onGo, show, columnCount, columnsTitle, onShow, showOptions, zoom }: StatusBarProps) {
  const index = pages.findIndex((p) => p.id === pageId)
  const prev = index > 0 ? pages[index - 1] : undefined
  const next = index >= 0 && index < pages.length - 1 ? pages[index + 1] : undefined
  return (
    <footer className="statusbar">
      <div className="statusbar__left">
        {bulk ? (
          <div className="bulk" role="toolbar" aria-label="Picked members">
            <span>{bulk.text}</span>
            {bulk.onEdit && <IconButton icon="edit" small tip="up" label="Edit together" disabled={bulk.editDisabled} onClick={bulk.onEdit} />}
            {bulk.onDelete && <IconButton icon="trash" small variant="danger" tip="up" label="Delete picked" onClick={bulk.onDelete} />}
            <IconButton icon="close" small variant="flat" tip="up" label="Clear picked" onClick={bulk.onClear} />
          </div>
        ) : (
          legend
        )}
      </div>
      <div className="ws-pager" role="group" aria-label="Pages">
        <IconButton icon="back" small variant="flat" tip="up" label="Previous page ([)" disabled={!prev} onClick={() => prev && onGo(prev.id)} />
        <select className="ws-pager__now" aria-label="Page" value={pageId} onChange={(e) => onGo(e.target.value)}>
          {pages.map((p, i) => (
            <option key={p.id} value={p.id}>
              {p.label}
              {p.note ? ` · ${p.note}` : ''} ({i + 1} of {pages.length})
            </option>
          ))}
        </select>
        <IconButton icon="next" small variant="flat" tip="up" label="Next page (])" disabled={!next} onClick={() => next && onGo(next.id)} />
      </div>
      <div className="statusbar__right">
        <div className="show" role="group" aria-label="Show on the drawing">
          {(
            [
              ['grids', 'Grids'],
              ['beams', 'Beams'],
              ['columns', 'Columns'],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              <input type="checkbox" className="check" checked={show[key]} onChange={(e) => onShow(key, e.target.checked)} />
              {label}
              {key === 'columns' && columnCount !== null && (
                <>
                  {' '}
                  <span className="show__count" title={columnsTitle}>
                    {columnCount}
                  </span>
                </>
              )}
            </label>
          ))}
        </div>
        <ShowMenu options={showOptions} />
        <span className="rd-sep" />
        <ZoomButtons zoom={zoom} />
      </div>
    </footer>
  )
}
