import { Icon } from './Icon'

/** Shown over the page while files are dragged onto it. Not interactive: the drop is caught by the window. */
export function DropOverlay({ children }: { children: string }) {
  return (
    <div className="drop-overlay" role="status">
      <div>
        <Icon name="upload" size={40} />
        {children}
      </div>
    </div>
  )
}
