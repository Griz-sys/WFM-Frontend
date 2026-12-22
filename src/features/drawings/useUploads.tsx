import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useRef, useState, type ReactNode } from 'react'

import { getUploadLimits, uploadDrawingSet } from '../../api/drawings'
import { toApiError } from '../../api/errors'
import { notify } from '../../components/feedback/toastStore'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import type { UploadLimits } from '../../api/types'
import { precheck } from './status'

export interface UploadTile {
  id: number
  name: string
  /** 0 to 1 */
  progress: number
}

/** PDFs going up to a project, one after another: their progress tiles (shown in the page grid)
 *  and the question when a file is already in the project. A file that fails the quick check is
 *  reported, not queued. */
export function useUploads(projectId: string): { add: (files: File[]) => void; tiles: UploadTile[]; limits: UploadLimits | undefined; dialog: ReactNode } {
  const queryClient = useQueryClient()
  const limits = useQuery({ queryKey: ['upload-limits'], queryFn: getUploadLimits, staleTime: Infinity })
  const [tiles, setTiles] = useState<UploadTile[]>([])
  const [duplicate, setDuplicate] = useState<{ file: File; message: string } | null>(null)
  const queue = useRef<File[]>([])
  const draining = useRef(false)
  const counter = useRef(0)

  const send = useCallback(
    async (file: File, confirmDuplicate: boolean) => {
      const id = ++counter.current
      setTiles((t) => [...t, { id, name: file.name, progress: 0 }])
      try {
        const created = await uploadDrawingSet(projectId, file, {
          confirmDuplicate,
          onProgress: (progress) => setTiles((t) => t.map((x) => (x.id === id ? { ...x, progress } : x))),
        })
        notify.success('Drawing set uploaded', `${created.page_count} ${created.page_count === 1 ? 'page is' : 'pages are'} being prepared. Run extraction when ready.`)
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['project', projectId, 'drawing-sets'] }),
          queryClient.invalidateQueries({ queryKey: ['projects'] }),
        ])
      } catch (error) {
        const failed = toApiError(error)
        if (failed.code === 'duplicate_drawing_set') setDuplicate({ file, message: failed.message })
        else notify.error(`Could not upload ${file.name}`, failed.message)
      } finally {
        setTiles((t) => t.filter((x) => x.id !== id))
      }
    },
    [projectId, queryClient],
  )

  const add = useCallback(
    (files: File[]) => {
      if (!limits.data) return
      for (const file of files) {
        const problem = precheck(file, limits.data)
        if (problem) notify.error('Not uploaded', problem)
        else queue.current.push(file)
      }
      if (draining.current) return
      draining.current = true
      void (async () => {
        while (queue.current.length) await send(queue.current.shift()!, false)
        draining.current = false
      })()
    },
    [limits.data, send],
  )

  const dialog = (
    <ConfirmDialog
      open={duplicate !== null}
      title="This file is already in the project"
      confirmLabel="Upload anyway"
      tone="primary"
      onConfirm={() => {
        const file = duplicate?.file
        setDuplicate(null)
        if (file) void send(file, true)
      }}
      onCancel={() => setDuplicate(null)}
    >
      <p>{duplicate?.message}</p>
      <p>Uploading again keeps both copies as separate drawing sets. Nothing is replaced.</p>
    </ConfirmDialog>
  )

  return { add, tiles, limits: limits.data, dialog }
}
