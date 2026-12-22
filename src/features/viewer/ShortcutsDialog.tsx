import { Dialog } from '../../components/ui/Dialog'

const KEYS: [string, string][] = [
  ['Click', 'Highlight a member or grid in the side list'],
  ['↑ ↓', 'Highlight the member above or below in the list'],
  ['Double-click', 'Edit the member (or Ctrl / ⌘ + click)'],
  ['N', 'Edit the next member that needs a look'],
  ['Del', 'Delete the selected member'],
  ['Esc', 'Step back: tool off, picks cleared, selection cleared'],
  ['T', 'Pick by line thickness on or off'],
  ['B', 'Add a missed beam'],
  ['C', 'Add a missed column'],
  ['S', 'Select several with a box'],
  ['Shift S', 'Add to the picks with a box (members already picked leave them)'],
  ['Click picked', 'Click a picked member on the drawing to unpick it'],
  ['G', 'Add a grid (V or H for its direction)'],
  ['F', 'Fit drawing'],
  ['[ ]', 'Previous or next page'],
  ['P', 'Hide or show the side panel'],
  ['Ctrl Z', 'Undo'],
  ['Ctrl Y', 'Redo'],
]

/** The keyboard shortcuts of the drawing page, under the ? button. */
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title="Keyboard shortcuts">
      <dl className="keys">
        {KEYS.map(([key, text]) => (
          <div key={key} className="keys__row">
            <dt>
              <kbd className="kbd">{key}</kbd>
            </dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  )
}
