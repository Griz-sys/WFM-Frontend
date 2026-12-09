import * as DialogPrimitive from '@radix-ui/react-dialog'
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'

interface DialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  /** Lets the person drag the dialog by its title to see what is under it. */
  movable?: boolean
  /** False leaves the page behind the dialog usable (no overlay, no focus trap), and a click or
   *  focus outside does not close it: only Escape or its own buttons do. */
  modal?: boolean
  /** Grows the dialog to fit wide content such as a table, up to the width of the window, instead
   *  of the standard fixed width. */
  fitContent?: boolean
  /** False only darkens the page behind a modal dialog, so a highlight on it stays sharp. */
  blur?: boolean
  children: ReactNode
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** Accessible modal: focus trap, Escape to close, focus returns to the trigger. */
export function Dialog({ open, onOpenChange, title, description, movable = false, modal = true, fitContent = false, blur = true, children }: DialogProps) {
  const contentRef = useRef<HTMLDivElement>(null)
  // Held here, not in the content, so a dialog hidden for a moment comes back where it was left.
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const stopDrag = useRef<(() => void) | null>(null)
  useEffect(() => () => stopDrag.current?.(), [])

  function startDrag(event: ReactPointerEvent<HTMLElement>) {
    const content = contentRef.current
    if (!movable || !content || event.button !== 0) return
    stopDrag.current?.()
    // The dialog is kept inside the window: how far it may move each way from where it is now.
    const { left, top, right, bottom } = content.getBoundingClientRect()
    const from = { x: event.clientX, y: event.clientY }
    const start = offset
    const move = (e: PointerEvent) => {
      setOffset({
        x: start.x + clamp(e.clientX - from.x, -left, window.innerWidth - right),
        y: start.y + clamp(e.clientY - from.y, -top, window.innerHeight - bottom),
      })
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      stopDrag.current = null
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
    stopDrag.current = stop
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange} modal={modal}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className={blur ? 'dialog-overlay' : 'dialog-overlay dialog-overlay--plain'} />
        <DialogPrimitive.Content
          ref={contentRef}
          className={fitContent ? 'dialog dialog--fit' : 'dialog'}
          style={movable ? { translate: `${offset.x}px ${offset.y}px` } : undefined}
          onInteractOutside={modal ? undefined : (event) => event.preventDefault()}
        >
          <div className={movable ? 'dialog__header dialog__header--movable' : 'dialog__header'} onPointerDown={startDrag}>
            <DialogPrimitive.Title className="dialog__title">{title}</DialogPrimitive.Title>
          </div>
          {description ? (
            <DialogPrimitive.Description className="dialog__description">
              {description}
            </DialogPrimitive.Description>
          ) : (
            <DialogPrimitive.Description className="visually-hidden">{title}</DialogPrimitive.Description>
          )}
          {children}
          <DialogPrimitive.Close className="dialog__close" aria-label="Close">
            ×
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
