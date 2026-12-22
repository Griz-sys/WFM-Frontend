import { useCallback, useState, type ReactNode } from 'react'

import { ScopeDialog, type ScopeKind } from './ScopeDialog'

interface Ask {
  page?: { id: string; label: string }
  selected?: string[]
}

/** Opens the shared Add to ABM / Push to Tekla dialog: ``ask('abm', { page })`` from a page,
 *  ``ask('tekla', { selected })`` from the selection bar, ``ask('abm')`` for the whole project.
 *  Render ``dialog`` once in the screen. */
export function useScopeDialog(projectId: string, labels?: ReadonlyMap<string, string>): { ask: (kind: ScopeKind, options?: Ask) => void; dialog: ReactNode } {
  const [open, setOpen] = useState<({ kind: ScopeKind } & Ask) | null>(null)
  const ask = useCallback((kind: ScopeKind, options: Ask = {}) => setOpen({ kind, ...options }), [])
  const dialog = open ? <ScopeDialog {...open} projectId={projectId} labels={labels} onClose={() => setOpen(null)} /> : null
  return { ask, dialog }
}
