import { useState } from 'react'

import { toApiError } from '../../api/errors'
import { getPageTekla } from '../../api/wireframe'
import { notify } from '../../components/feedback/toastStore'
import { Button } from '../../components/ui/Button'
import { downloadText, skippedSummary, type TeklaSkipped } from './tekla'

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/** Export CSV for a plan page: its members placed as the 3D wireframe places them (project mm from
 *  the reference point, Z from the level). Pushing to Tekla is the top bar's. */
export function TeklaExport({ pageId }: { pageId: string }) {
  const [busy, setBusy] = useState(false)

  async function exportCsv() {
    setBusy(true)
    try {
      const data = await getPageTekla(pageId)
      const skipped = skippedSummary(data.skipped as TeklaSkipped[])
      // No elevation set: beams still go out, at Z = 0 (their lengths and plan positions hold).
      const assumed = data.elevation_assumed ? 'No elevation set: exported at elevation 0.' : ''
      // No reference point and no grid: placed from the sheet's corner (one page needs no other).
      const corner = data.reference_assumed ? "No reference point: placed from the sheet's corner." : ''
      const left = [assumed, corner, skipped].filter(Boolean).join(' ')
      // A page of grids only (no members yet) still exports its grids.
      if (data.counts.beams + data.counts.columns + data.counts.grids === 0) {
        notify.error('Nothing on this page can be placed yet', left || 'No members or grids found on this page.')
        return
      }
      if (data.counts.beams) downloadText(data.beams_csv, `beams_${data.file_stem}.csv`)
      if (data.counts.columns) downloadText(data.columns_csv, `columns_${data.file_stem}.csv`)
      if (data.counts.grids) downloadText(data.grids_csv, `grids_${data.file_stem}.csv`)
      notify.success(
        `Exported ${plural(data.counts.beams, 'beam')}, ${plural(data.counts.columns, 'column')} and ${plural(data.counts.grids, 'grid line')}`,
        left || undefined,
      )
    } catch (e) {
      notify.error('Export failed', toApiError(e).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Button
      loading={busy}
      onClick={() => void exportCsv()}
      title="Download this page's beams, columns and grids as CSV, in the old Wireframer's format (mm)"
    >
      Export CSV
    </Button>
  )
}
