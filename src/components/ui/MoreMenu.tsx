import * as Menu from '@radix-ui/react-dropdown-menu'
import { useRef } from 'react'

import { Icon, type IconName } from './Icon'

export interface MoreMenuItem {
  label: string
  icon?: IconName
  onSelect: () => void
  danger?: boolean
  disabled?: boolean
  /** A line above this item. */
  separated?: boolean
  /** The action puts focus somewhere itself (a rename field): the menu does not return it to its button. */
  movesFocus?: boolean
}

/** A ⋯ button that opens a menu of actions. ``label`` names the button (and says what it is for). */
export function MoreMenu({ label, items, className, align = 'end' }: { label: string; items: MoreMenuItem[]; className?: string; align?: 'start' | 'end' }) {
  const movedFocus = useRef(false)
  return (
    <Menu.Root>
      <Menu.Trigger className={['ibtn ibtn--sm ibtn--flat', className].filter(Boolean).join(' ')} aria-label={label}>
        <Icon name="more" size={18} />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          className="menu"
          align={align}
          sideOffset={6}
          onCloseAutoFocus={(event) => {
            if (movedFocus.current) event.preventDefault()
            movedFocus.current = false
          }}
        >
          {items.map((item) => (
            <div key={item.label}>
              {item.separated && <Menu.Separator className="menu__separator" />}
              <Menu.Item className={item.danger ? 'menu__item menu__item--danger' : 'menu__item'} disabled={item.disabled}
                onSelect={() => {
                  movedFocus.current = Boolean(item.movesFocus)
                  item.onSelect()
                }}
              >
                {item.icon && <Icon name={item.icon} size={17} />}
                {item.label}
              </Menu.Item>
            </div>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
