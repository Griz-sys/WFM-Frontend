import { TeklaLegend } from './TeklaLegend'
import type { TeklaColour } from './teklaColours'

/** What the colours on the drawing mean: extracted members (and the columns found on the plan, drawn
 *  the same), the member states, and the Tekla colours when shown. */
export function ViewerLegend({ hasExtracted, hasMembers, teklaColours }: { hasExtracted: boolean; hasMembers: boolean; teklaColours: ReadonlyMap<string, TeklaColour> | null }) {
  return (
    <ul className="legend" aria-label="Legend">
      {hasExtracted && (
        <li>
          <i className="sw sw--ok" aria-hidden="true" />
          Extracted
        </li>
      )}
      {hasMembers && (
        <>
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
