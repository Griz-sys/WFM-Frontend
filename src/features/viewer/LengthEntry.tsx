import { type KeyboardEvent, type SyntheticEvent, useEffect, useId, useRef, useState } from 'react'

import { parseFeetInches } from '../wireframe/gridPosition'

interface LengthEntryProps {
  /** Where the box sits (px, from the top left of the surface it is placed in). */
  x: number
  y: number
  /** What the box starts with: the length of the member as dragged. */
  initial: string
  /** The typed length in mm as it is typed, or null while it is not one: for the live preview. */
  onChange: (mm: number | null) => void
  /** The typed length in mm; null when the text was left as it started, so the end stays where it
   *  was dragged (the text is rounded to 1/16", the drag is not). */
  onApply: (mm: number | null) => void
  onCancel: () => void
  /** Says why a length that parses cannot be used (shown as the hint), or null when it can. */
  check?: (mm: number) => string | null
}

const NOT_A_LENGTH = `Type a length like 12'-6", 3/16" or 3810 mm`

const stop = (event: SyntheticEvent) => event.stopPropagation()

/** The length typed in, in mm: null when it is not a length above zero. */
function readLength(text: string): number | null {
  const mm = parseFeetInches(text)
  return mm !== null && mm > 0 ? mm : null
}

/**
 * A small box to type the length of a member whose end is being dragged (Ctrl while dragging).
 * Enter applies it, Esc or leaving the box cancels.
 */
export function LengthEntry({ x, y, initial, onChange, onApply, onCancel, check }: LengthEntryProps) {
  const [text, setText] = useState(initial)
  const [problem, setProblem] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const hintId = useId()

  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation() // not the page's own Esc
      onCancel()
    } else if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      if (text === initial) return onApply(null)
      const mm = readLength(text)
      if (mm === null) return setProblem(NOT_A_LENGTH)
      const why = check?.(mm) ?? null
      if (why) setProblem(why)
      else onApply(mm)
    }
  }

  return (
    // Sits on the drawing, whose clicks deselect and whose drags pan: none of them are for this box
    <div className="length-entry" style={{ left: x, top: y }} onPointerDown={stop} onClick={stop} onDoubleClick={stop} onWheel={stop}>
      <input
        ref={input}
        type="text"
        inputMode="text"
        autoComplete="off"
        spellCheck={false}
        aria-label="Member length"
        aria-invalid={problem !== null || undefined}
        aria-describedby={problem !== null ? hintId : undefined}
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          setProblem(null)
          onChange(readLength(event.target.value))
        }}
        onKeyDown={onKeyDown}
        onBlur={onCancel}
      />
      {problem !== null && (
        <span id={hintId} className="length-entry__hint" role="alert">
          {problem}
        </span>
      )}
    </div>
  )
}
