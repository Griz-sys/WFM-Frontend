import type { ButtonHTMLAttributes } from 'react'
import { Link, type LinkProps } from 'react-router'

import { Icon, type IconName } from './Icon'

type Variant = 'default' | 'primary' | 'flat' | 'danger'

interface Look {
  icon: IconName
  /** The button's name: read out, and shown as a tip on hover and focus. */
  label: string
  variant?: Variant
  small?: boolean
  /** Where the tip shows (default: below). */
  tip?: 'left' | 'up' | 'right'
  className?: string
}

function classes({ variant = 'default', small, className }: Look, on?: boolean) {
  return ['ibtn', variant !== 'default' && `ibtn--${variant}`, small && 'ibtn--sm', on && 'is-on', className].filter(Boolean).join(' ')
}

/** An icon-only button: the picture is the label, the name shows as a tip. */
export function IconButton({
  icon,
  label,
  variant,
  small,
  tip,
  className,
  pressed,
  type = 'button',
  ...rest
}: Look & { pressed?: boolean } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) {
  return (
    <button
      type={type}
      className={classes({ icon, label, variant, small, className }, pressed)}
      aria-label={label}
      aria-pressed={pressed}
      data-tip={label}
      data-tip-pos={tip}
      {...rest}
    >
      <Icon name={icon} size={small ? 18 : 22} />
    </button>
  )
}

/** The same for a link (opens another page). */
export function IconLink({ icon, label, variant, small, tip, className, ...rest }: Look & Omit<LinkProps, 'children'>) {
  return (
    <Link className={classes({ icon, label, variant, small, className })} aria-label={label} data-tip={label} data-tip-pos={tip} {...rest}>
      <Icon name={icon} size={small ? 18 : 22} />
    </Link>
  )
}
