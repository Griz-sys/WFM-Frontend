import { IconButton } from '../../components/ui/IconButton'
import type { ZoomControls } from './DrawingStage'

/** Zoom out, zoom in and fit plan, for the bar under a drawing. The level is read out for screen readers.
 *  Fitting the whole sheet is the F key only. */
export function ZoomButtons({ zoom }: { zoom: ZoomControls }) {
  return (
    <>
      <IconButton icon="zoomOut" small variant="flat" tip="up" label="Zoom out" disabled={!zoom.canOut} onClick={zoom.out} />
      <span className="visually-hidden" aria-live="polite">
        Zoom {Math.round(zoom.zoom * 100)}%
      </span>
      <IconButton icon="zoomIn" small variant="flat" tip="up" label="Zoom in" disabled={!zoom.canIn} onClick={zoom.in} />
      {zoom.fitPlan && <IconButton icon="fitPlan" small variant="flat" tip="left" label="Fit plan" onClick={zoom.fitPlan} />}
    </>
  )
}
