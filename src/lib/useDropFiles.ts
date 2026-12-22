import { useEffect, useRef, useState } from 'react'

/** Dropping files anywhere on the page: ``dragging`` is true while files are held over it (show
 *  the overlay), and ``onFiles`` gets the dropped files that pass ``accept``. Off while ``enabled``
 *  is false (a dialog is open, or the person may not add files). */
export function useDropFiles(onFiles: (files: File[]) => void, { enabled = true, accept = (file: File) => /\.pdf$/i.test(file.name) || file.type === 'application/pdf' } = {}): boolean {
  const [dragging, setDragging] = useState(false)
  // Held in refs so the window listeners are added once, not on every render.
  const handler = useRef(onFiles)
  const filter = useRef(accept)
  useEffect(() => {
    handler.current = onFiles
    filter.current = accept
  })

  useEffect(() => {
    if (!enabled) return
    let depth = 0
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files')
    const enter = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      depth += 1
      setDragging(true)
    }
    const leave = (event: DragEvent) => {
      if (!hasFiles(event)) return
      depth -= 1
      if (depth <= 0) {
        depth = 0
        setDragging(false)
      }
    }
    const over = (event: DragEvent) => {
      if (hasFiles(event)) event.preventDefault()
    }
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      depth = 0
      setDragging(false)
      const files = Array.from(event.dataTransfer?.files ?? []).filter(filter.current)
      if (files.length) handler.current(files)
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
      setDragging(false)
    }
  }, [enabled])

  return dragging
}
