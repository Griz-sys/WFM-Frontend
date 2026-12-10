import * as Menu from '@radix-ui/react-dropdown-menu'
import { useState } from 'react'
import { Link } from 'react-router'

import { ALL_KINDS, recordTeklaPush, type MemberKinds } from '../../api/abm'
import { toApiError } from '../../api/errors'
import type { PageTekla } from '../../api/types'
import { getPageTekla } from '../../api/wireframe'
import { notify } from '../../components/feedback/toastStore'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { downloadText, onlyKinds, pushToTekla, skippedSummary, type TeklaSkipped } from './tekla'

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/** The Export menu of a plan page, Export CSV and Push to Tekla: its members placed as the 3D
 *  wireframe places them (project mm from the reference point, Z from the level). */
export function TeklaExport({ projectId, pageId }: { projectId: string; pageId: string }) {
  const [busy, setBusy] = useState<'csv' | 'push' | null>(null)
  // A push sends the page's grids as they are, so people are asked to check them first; it
  // sends all the page's members, or its beams or its columns only (10 Dec 2026).
  const [confirmPush, setConfirmPush] = useState<MemberKinds | null>(null)

  async function load(): Promise<{ data: PageTekla; left: string } | null> {
    const data = await getPageTekla(pageId)
    const skipped = skippedSummary(data.skipped as TeklaSkipped[])
    // No elevation set: beams still go out, at Z = 0 (their lengths and plan positions hold).
    const assumed = data.elevation_assumed ? 'No elevation set: exported at elevation 0.' : ''
    // No reference point and no grid: placed from the sheet's corner (one page needs no other).
    const corner = data.reference_assumed ? "No reference point: placed from the sheet's corner." : ''
    const left = [assumed, corner, skipped].filter(Boolean).join(' ')
    // A page of grids only (no members yet) still exports and pushes its grids.
    if (data.counts.beams + data.counts.columns + data.counts.grids === 0) {
      notify.error('Nothing on this page can be placed yet', left || 'No members or grids found on this page.')
      return null
    }
    return { data, left }
  }

  async function run(kind: 'csv' | 'push', action: () => Promise<void>) {
    setBusy(kind)
    try {
      await action()
    } catch (e) {
      notify.error(kind === 'csv' ? 'Export failed' : 'Push to Tekla failed', toApiError(e).message)
    } finally {
      setBusy(null)
    }
  }

  const exportCsv = () =>
    run('csv', async () => {
      const loaded = await load()
      if (!loaded) return
      const { data, left } = loaded
      if (data.counts.beams) downloadText(data.beams_csv, `beams_${data.file_stem}.csv`)
      if (data.counts.columns) downloadText(data.columns_csv, `columns_${data.file_stem}.csv`)
      if (data.counts.grids) downloadText(data.grids_csv, `grids_${data.file_stem}.csv`)
      notify.success(
        `Exported ${plural(data.counts.beams, 'beam')}, ${plural(data.counts.columns, 'column')} and ${plural(data.counts.grids, 'grid line')}`,
        left || undefined,
      )
    })

  const push = (kinds: MemberKinds) =>
    run('push', async () => {
      const loaded = await load()
      if (!loaded) return
      const result = await pushToTekla(kinds.length === 2 ? loaded.data.payload : onlyKinds(loaded.data.payload, kinds))
      await recordTeklaPush(projectId, [pageId], kinds)
      const counts = `grids ${result.grids}, ${plural(result.beams, 'beam')}, ${plural(result.columns, 'column')}`
      if (result.ok) notify.success(`Pushed to Tekla: ${counts}`, loaded.left || undefined)
      else notify.error(`Tekla reported ${plural(result.errors.length, 'error')} (${counts} inserted)`, 'See the error window in Tekla.')
    })

  return (
    <>
      <Menu.Root>
        <Menu.Trigger className="button button--secondary" disabled={busy !== null} aria-busy={busy !== null || undefined}>
          {busy === 'csv' ? 'Exporting…' : busy === 'push' ? 'Pushing to Tekla…' : 'Export'}
          <span aria-hidden="true"> ▾</span>
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content className="menu" align="end" sideOffset={6}>
            <Menu.Item className="menu__item" onSelect={exportCsv} title="Download this page's beams, columns and grids as CSV, in the old Wireframer's format (mm)">
              Export CSV
            </Menu.Item>
            <Menu.Item
              className="menu__item"
              onSelect={() => setConfirmPush(ALL_KINDS)}
              title="Send this page's grids, beams and columns to Tekla on this PC (the Tekla macro's HTTP server must be running)"
            >
              Push to Tekla
            </Menu.Item>
            <Menu.Item className="menu__item" onSelect={() => setConfirmPush(['beams'])} title="Send this page's grids and beams (braces with them) to Tekla">
              Push beams only
            </Menu.Item>
            <Menu.Item className="menu__item" onSelect={() => setConfirmPush(['columns'])} title="Send this page's grids and columns to Tekla">
              Push columns only
            </Menu.Item>
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
      <ConfirmDialog
        open={confirmPush !== null}
        title="Check the grids first"
        confirmLabel="Push to Tekla"
        tone="primary"
        onConfirm={() => {
          const kinds = confirmPush ?? ALL_KINDS
          setConfirmPush(null)
          void push(kinds)
        }}
        onCancel={() => setConfirmPush(null)}
      >
        <p>
          This page’s grid lines go to Tekla as they are, and its beams and columns are placed on them. Check them in the{' '}
          <Link to={`/projects/${projectId}/wireframe#grids`}>grid table</Link> before you push.
        </p>
      </ConfirmDialog>
    </>
  )
}
