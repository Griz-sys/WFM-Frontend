import type { ColumnSymbol } from '../../api/types'
import { columnBreakdown } from './columnSymbols'
import { TeklaLegend } from './TeklaLegend'
import type { TeklaColour } from './teklaColours'

/** What the colours on the drawing mean: the columns, the member states, and the Tekla colours when shown. */
export function ViewerLegend({ columns, hasMembers, teklaColours }: { columns: ColumnSymbol[] | null | undefined; hasMembers: boolean; teklaColours: ReadonlyMap<string, TeklaColour> | null }) {
  return (
    <ul className="legend" aria-label="Legend">
      {Boolean(columns?.length) && columns && (
        <li>
          <svg width="22" height="12" aria-hidden="true">
            <rect x="6" y="1" width="10" height="10" className="column-overlay__key" />
          </svg>
          <span title={columnBreakdown(columns)}>Column ({columns.length})</span>
        </li>
      )}
      {hasMembers && (
        <>
          <li>
            <i className="sw sw--ok" aria-hidden="true" />
            Extracted
          </li>
          <li>
            <i className="sw sw--manual" aria-hidden="true" />
            Edited by hand
          </li>
          <li>
            <i className="sw sw--look" aria-hidden="true" />
            Needs a look <b aria-hidden="true">!</b>
          </li>
        </>
      )}
      {teklaColours && <TeklaLegend colours={teklaColours.values()} />}
    </ul>
  )
}
