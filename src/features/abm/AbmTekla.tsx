import * as Menu from '@radix-ui/react-dropdown-menu'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import { addPageToProject, addProjectToAbm, recordTeklaPush, type MemberKinds } from '../../api/abm'
import { toApiError } from '../../api/errors'
import type { DrawingPageListItem, PageTekla } from '../../api/types'
import { getPageTekla, getProjectTekla } from '../../api/wireframe'
import { notify } from '../../components/feedback/toastStore'
import { onlyKinds, pushToTekla, skippedSummary, type TeklaSkipped } from '../viewer/tekla'

/** Add to ABM and Push to Tekla, for a page or the whole project, all its members or its beams
 *  (braces and joists with them) or its columns only (detailing team, 10 Dec 2026). */

const CHOICES: { label: string; kinds: MemberKinds }[] = [
  { label: 'All', kinds: ['beams', 'columns'] },
  { label: 'Beams only', kinds: ['beams'] },
  { label: 'Columns only', kinds: ['columns'] },
]

const RUN = ['processed', 'reviewed', 'added']

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

export function KindsMenu({
  label,
  busyLabel,
  busy,
  ariaLabel,
  title,
  variant = 'secondary',
  onPick,
}: {
  label: string
  busyLabel: string
  busy: boolean
  ariaLabel?: string
  title?: string
  variant?: 'primary' | 'secondary'
  onPick: (kinds: MemberKinds) => void
}) {
  return (
    <Menu.Root>
      <Menu.Trigger className={`button button--${variant}`} aria-label={ariaLabel} title={title} disabled={busy} aria-busy={busy || undefined}>
        {busy ? busyLabel : label}
        <span aria-hidden="true"> ▾</span>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className="menu" align="end" sideOffset={6}>
          {CHOICES.map((c) => (
            <Menu.Item key={c.label} className="menu__item" onSelect={() => onPick(c.kinds)}>
              {c.label}
            </Menu.Item>
          ))}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

/** Push what ``load`` gives to Tekla on this PC, only ``kinds``, and note it on its pages. */
function useTeklaPush(projectId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ load, kinds }: { load: () => Promise<PageTekla>; kinds: MemberKinds }) => {
      const data = await load()
      const count = (kinds.includes('beams') ? data.counts.beams : 0) + (kinds.includes('columns') ? data.counts.columns : 0)
      const left = skippedSummary(data.skipped as TeklaSkipped[])
      if (count === 0) throw new Error(left || 'Nothing of that kind can be placed yet: run the plan pages and set their levels first.')
      const result = await pushToTekla(onlyKinds(data.payload, kinds))
      await recordTeklaPush(projectId, data.pages, kinds)
      return { result, left }
    },
    meta: { suppressErrorToast: true },
    onError: (e) => notify.error('Push to Tekla failed', toApiError(e).message),
    onSuccess: async ({ result, left }) => {
      const counts = `grids ${result.grids}, ${plural(result.beams, 'beam')}, ${plural(result.columns, 'column')}`
      if (result.ok) notify.success(`Pushed to Tekla: ${counts}`, left || undefined)
      else notify.error(`Tekla reported ${plural(result.errors.length, 'error')} (${counts} inserted)`, 'See the error window in Tekla.')
      await queryClient.invalidateQueries({ queryKey: ['drawing-set'] })
    },
  })
}

/** The project page header's Add to ABM and Push to Tekla, for every page. */
export function ProjectAbmTekla({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient()
  const add = useMutation({
    mutationFn: (kinds: MemberKinds) => addProjectToAbm(projectId, kinds),
    onSuccess: async ({ added, skipped }) => {
      notify.success(
        `Added ${plural(added, 'page')} to the ABM`,
        skipped ? `${plural(skipped, 'page')} in another engineer's batch left out.` : undefined,
      )
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['drawing-set'] }),
        queryClient.invalidateQueries({ queryKey: ['abm', projectId] }),
      ])
    },
  })
  const push = useTeklaPush(projectId)
  return (
    <>
      <KindsMenu
        label="Add to ABM"
        busyLabel="Adding…"
        busy={add.isPending}
        title="Put every processed page's members into the ABM (adding again counts them once)"
        onPick={(kinds) => add.mutate(kinds)}
      />
      <KindsMenu
        label="Push to Tekla"
        busyLabel="Pushing to Tekla…"
        busy={push.isPending}
        title="Send every run page's grids, beams and columns to Tekla on this PC (the Tekla macro's HTTP server must be running)"
        onPick={(kinds) => push.mutate({ load: () => getProjectTekla(projectId), kinds })}
      />
    </>
  )
}

function shortDate(at: string): string {
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

/** A page card's line on what it has in the ABM and what went to Tekla, with both actions. */
export function PageAbmTekla({ page, projectId, canEdit }: { page: DrawingPageListItem; projectId: string; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const add = useMutation({
    mutationFn: (kinds: MemberKinds) => addPageToProject(page.id, kinds),
    meta: { successMessage: `Page ${page.page_number} added to the ABM` },
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['drawing-set', page.drawing_set] }),
        queryClient.invalidateQueries({ queryKey: ['abm', projectId] }),
      ]),
  })
  const push = useTeklaPush(projectId)
  const inAbm = page.status === 'added' ? [page.abm_beams && 'beams', page.abm_columns && 'columns'].filter(Boolean).join(', ') : ''
  const pushed = (
    [
      ['beams', page.tekla_beams_pushed_at],
      ['columns', page.tekla_columns_pushed_at],
    ] as const
  ).filter(([, at]) => at)
  const actions = canEdit && RUN.includes(page.status)
  if (!inAbm && !pushed.length && !actions) return null
  return (
    <div className="page-card__abm">
      {(inAbm || pushed.length > 0) && (
        <p className="muted">
          {inAbm && <span>ABM: {inAbm}</span>}
          {inAbm && pushed.length > 0 && ' · '}
          {pushed.length > 0 && <span>Tekla: {pushed.map(([kind, at]) => `${kind} ${shortDate(at!)}`).join(', ')}</span>}
        </p>
      )}
      {actions && (
        <div className="button-row button-row--tight">
          <KindsMenu
            label="Add to ABM"
            busyLabel="Adding…"
            busy={add.isPending}
            ariaLabel={`Add to ABM — page ${page.page_number}`}
            onPick={(kinds) => add.mutate(kinds)}
          />
          <KindsMenu
            label="Push to Tekla"
            busyLabel="Pushing…"
            busy={push.isPending}
            ariaLabel={`Push to Tekla — page ${page.page_number}`}
            onPick={(kinds) => push.mutate({ load: () => getPageTekla(page.id), kinds })}
          />
        </div>
      )}
    </div>
  )
}
