import { useRef, type KeyboardEvent, type ReactNode } from 'react'

export interface PanelTab<K extends string> {
  key: K
  label: string
  count?: number
}

/** The side panel's tabs. Only the chosen tab is in the Tab order; the arrow keys, Home and End move
 *  between them (and choose), as a tab list does. */
export function PanelTabs<K extends string>({ label, tabs, value, onChange, panelId, children }: {
  label: string
  tabs: readonly PanelTab<K>[]
  value: K
  onChange: (key: K) => void
  /** The id of the tab panel the tabs control. */
  panelId: string
  /** The panel itself, so the tabs and what they show stay together. */
  children: ReactNode
}) {
  const buttons = useRef(new Map<K, HTMLButtonElement>())

  function move(event: KeyboardEvent) {
    const at = tabs.findIndex((t) => t.key === value)
    const next =
      event.key === 'ArrowRight' ? (at + 1) % tabs.length : event.key === 'ArrowLeft' ? (at - 1 + tabs.length) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1
    const tab = tabs[next]
    if (!tab) return
    event.preventDefault()
    onChange(tab.key)
    buttons.current.get(tab.key)?.focus()
  }

  return (
    <>
      <div className="tabs" role="tablist" aria-label={label} onKeyDown={move}>
        {tabs.map(({ key, label: text, count }) => (
          <button
            key={key}
            ref={(el) => {
              if (el) buttons.current.set(key, el)
              else buttons.current.delete(key)
            }}
            type="button"
            role="tab"
            id={`tab-${key}`}
            tabIndex={key === value ? 0 : -1}
            aria-selected={key === value}
            aria-controls={panelId}
            onClick={() => onChange(key)}
          >
            {text}
            {count !== undefined && count > 0 && <span className="count">{count}</span>}
          </button>
        ))}
      </div>
      <div id={panelId} role="tabpanel" aria-labelledby={`tab-${value}`} className="pane">
        {children}
      </div>
    </>
  )
}
