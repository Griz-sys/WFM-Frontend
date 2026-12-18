import { Icon, type IconName } from './Icon'

export interface PillItem<K extends string> {
  key: K
  label: string
  /** Shown after the label. */
  count?: number
  /** Drawn before the label. */
  icon?: IconName
}

/** A row of exclusive choices with counts (filters). Each is a toggle button, so the chosen one is
 *  announced as pressed. */
export function Pills<K extends string>({
  label,
  items,
  value,
  onChange,
}: {
  label: string
  items: readonly PillItem<K>[]
  value: K
  onChange: (key: K) => void
}) {
  return (
    <div className="pills" role="group" aria-label={label}>
      {items.map((item) => (
        <button key={item.key} type="button" aria-pressed={item.key === value} onClick={() => onChange(item.key)}>
          {item.icon && <Icon name={item.icon} size={14} />}
          {item.label}{' '}
          {item.count !== undefined && <span className="n">{item.count}</span>}
        </button>
      ))}
    </div>
  )
}
