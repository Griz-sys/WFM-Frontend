import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'

import { getPage } from '../../api/drawings'
import { listPageMembers } from '../../api/members'
import type { ExtractedMember } from '../../api/types'
import { LoadingState } from '../../components/feedback/States'
import { type Box, DrawingStage, type FocusRequest } from '../viewer/DrawingStage'
import type { Point } from '../viewer/snapEnd'
import { usePagePdf } from '../viewer/usePagePdf'

interface AbmDrawingProps {
  projectId: string
  pageId: string
  fileName: string
  selectedId: string | null
  hoveredId: string | null
  focus: FocusRequest | null
  onSelect: (id: string | null) => void
  onHover: (id: string | null) => void
  placing?: boolean
  onPlace?: (point: [number, number]) => void
  onCancelPlace?: () => void
  pickingLine?: string | null
  onPickLine?: (line: [Point, Point]) => void
  previewLine?: [Point, Point] | null
  boxing?: boolean
  onBox?: (box: Box) => void
  previewBox?: Box | null
  placingHint?: string
  onMoveEnd?: (member: ExtractedMember, geometry: number[][]) => void
}

/** The source drawing of the selected ABM entry, with that page's members outlined. Shares
 *  its caches with the page workspace, so switching between the two does not reload. */
export function AbmDrawing(props: AbmDrawingProps) {
  const { projectId, pageId, fileName } = props
  const [download, setDownload] = useState<{ loaded: number; total?: number } | null>(null)
  const [showLabels, setShowLabels] = useState(true)
  const page = useQuery({ queryKey: ['drawing-page', pageId], queryFn: () => getPage(pageId) })
  const pdf = usePagePdf(pageId, [], (loaded, total) => setDownload({ loaded, total }))
  const runId = page.data?.current_run?.id
  const members = useQuery({
    queryKey: ['drawing-page', pageId, 'members', runId],
    queryFn: () => listPageMembers(pageId),
    enabled: Boolean(page.data),
  })

  if (!page.data) return <LoadingState label="Opening drawing…" />
  const current = page.data

  return (
    <DrawingStage
      key={pageId}
      widthPt={current.width_pt ?? 0}
      heightPt={current.height_pt ?? 0}
      rotation={current.rotation}
      pageNumber={current.page_number}
      docPage={1}
      label={`Drawing: page ${current.page_number} of ${fileName}`}
      pdfState={pdf}
      download={download}
      members={members.data ?? []}
      showLabels={showLabels}
      selectedId={props.selectedId}
      hoveredId={props.hoveredId}
      focus={props.focus}
      onSelect={props.onSelect}
      onHover={props.onHover}
      placing={props.placing}
      onPlace={props.onPlace}
      onCancelPlace={props.onCancelPlace}
      pickingLine={props.pickingLine}
      onPickLine={props.onPickLine}
      previewLine={props.previewLine}
      boxing={props.boxing}
      onBox={props.onBox}
      previewBox={props.previewBox}
      placingHint={props.placingHint}
      onMoveEnd={props.onMoveEnd}
      grids={current.current_run?.grids ?? undefined}
      scaleRatio={current.current_run?.scale_ratio}
      toolbar={
        <>
          <strong className="abm-drawing__title">
            Page {current.page_number} <span className="muted">· {fileName}</span>
          </strong>
          <Link
            className="button button--secondary"
            to={`/projects/${projectId}/pages/${pageId}${props.selectedId ? `?member=${props.selectedId}` : ''}`}
          >
            Open page
          </Link>
          <label className="checkbox">
            <input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} /> Labels
          </label>
        </>
      }
    />
  )
}
