import { useId, useState, type ReactNode, type Ref } from 'react'

import { Icon } from '../../components/ui/Icon'

interface OwnFold {
  /** Open until the person toggles it; follows this value while they have not. */
  defaultOpen: boolean
  open?: never
  onToggle?: never
}

/** For a parent that has something to do as the section folds, or a reason to keep it open. */
interface ControlledFold {
  defaultOpen?: never
  open: boolean
  onToggle: () => void
}

type PageSectionProps = (OwnFold | ControlledFold) & {
  title: string
  /** The section's state in a few words, shown in its header while it is closed too. */
  meta?: ReactNode
  /** The header's button, for a parent that moves focus to it. */
  toggleRef?: Ref<HTMLButtonElement>
  children: ReactNode
}

/** One folding section of a viewer tab: a heading that is a button, its status, and the body. */
export function PageSection({ title, meta, defaultOpen = false, open: controlled, onToggle, toggleRef, children }: PageSectionProps) {
  const id = useId()
  const [choice, setChoice] = useState<boolean | null>(null)
  const open = controlled ?? choice ?? defaultOpen
  return (
    <section className="page-section" aria-labelledby={`${id}-head`} data-open={open}>
      <h3 className="page-section__head">
        <button ref={toggleRef} type="button" id={`${id}-head`} aria-expanded={open} aria-controls={`${id}-body`} onClick={onToggle ?? (() => setChoice(!open))}>
          <span className="page-section__chevron" aria-hidden="true">
            <Icon name="chevron" size={16} />
          </span>
          <span className="page-section__title">{title}</span>
          {meta && (
            <>
              {' '}
              <span className="page-section__meta">{meta}</span>
            </>
          )}
        </button>
      </h3>
      {/* hidden, not unmounted: a form being typed in keeps its text while folded */}
      <div id={`${id}-body`} className="page-section__body" hidden={!open}>
        {children}
      </div>
    </section>
  )
}
