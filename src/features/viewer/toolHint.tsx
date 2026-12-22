import type { ReactNode } from 'react'

import type { Tool } from './ViewerBars'

const THICK_HINT = 'Click any member to pick every member drawn at that thickness. Click it again to unpick.'

/** What the tool in use asks for, said under the drawing (or a tip about moving a member's end);
 *  null when there is nothing to say, which lets the legend show instead. */
export function toolHint({ tool, boxAdding, beamStart, gridDir, onGridDir, gridPick, pickingPen, boxRemoving, drawingArea, findingSimilar, pickingReference, hasGridPoints, thicknessOn, thicknessLoading, movable }: {
  tool: Tool | null
  /** The box tool was started with Shift + S: members in the box join the picks or leave them. */
  boxAdding: boolean
  beamStart: boolean
  gridDir: 'vertical' | 'horizontal'
  onGridDir: (direction: 'vertical' | 'horizontal') => void
  gridPick: 'slope' | null
  pickingPen: boolean
  boxRemoving: boolean
  drawingArea: boolean
  findingSimilar: boolean
  pickingReference: boolean
  hasGridPoints: boolean
  thicknessOn: boolean
  thicknessLoading: boolean
  /** A member is selected and its ends can be dragged. */
  movable: boolean
}): ReactNode {
  if (tool === 'box' && boxAdding) return 'Drag a box: members inside join the picks, and ones already picked leave them · Esc to cancel'
  if (tool === 'box') return 'Drag a box around the members you want · Esc to cancel'
  if (tool === 'beam') return `${beamStart ? 'Now click where the beam ends.' : 'Click where the missed beam starts, then where it ends.'} Points snap to grids. · Esc to cancel`
  if (tool === 'column') return 'Click where the missed column is. It snaps to grids. · Esc to cancel'
  if (tool === 'grid') {
    return (
      <>
        <span className="pills" role="group" aria-label="Grid direction">
          <button type="button" aria-label="Vertical" aria-pressed={gridDir === 'vertical'} title="Vertical (V)" onClick={() => onGridDir('vertical')}>
            V
          </button>
          <button type="button" aria-label="Horizontal" aria-pressed={gridDir === 'horizontal'} title="Horizontal (H)" onClick={() => onGridDir('horizontal')}>
            H
          </button>
        </span>
        Click to place grid line
      </>
    )
  }
  if (gridPick === 'slope') return 'Click a second point on the grid line to give its slope · Esc to cancel'
  if (pickingPen) return 'Click a line on the drawing to see its pen (line width and colour) · Esc to cancel'
  if (boxRemoving) return 'Drag a box around the false finds to remove: the columns, members and grid bubbles inside it · Esc to cancel'
  if (drawingArea) return 'Drag a box around the part of the sheet to count: what is outside is not counted · Esc to cancel'
  if (findingSimilar) return 'Drag a box around a column symbol Steelo missed (or click on it): every mark drawn like it becomes a column · Esc to cancel'
  if (pickingReference) return (hasGridPoints ? 'Click near the reference grid intersection (it snaps to the nearest one)' : 'Click the reference grid intersection') + ' · Esc to cancel'
  if (thicknessOn) return thicknessLoading ? 'Reading the line thicknesses…' : THICK_HINT
  if (movable) return 'Drag a purple end to move it: it snaps to grid crossings, members and grid lines. Hold Shift to keep its angle, Alt to place it freely. Press Ctrl while dragging to type its length.'
  return null
}
