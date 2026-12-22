import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { addToAbm, recordTeklaPush, type MemberKinds } from '../../api/abm'
import { toApiError } from '../../api/errors'
import { getPagesTekla, getProjectTekla } from '../../api/wireframe'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { FormAlert } from '../../components/ui/Field'
import { Icon } from '../../components/ui/Icon'
import { notify } from '../../components/feedback/toastStore'
import { onlyKinds, pushToTekla, skippedSummary, type TeklaSkipped } from '../viewer/tekla'

/** The one dialog for Add to ABM and Push to Tekla: which pages, then which members. */
export type ScopeKind = 'abm' | 'tekla'
type Which = 'page' | 'selected' | 'project'

const KIND_CHOICES: { label: string; kinds: MemberKinds }[] = [
  { label: 'Beams and columns', kinds: ['beams', 'columns'] },
  { label: 'Beams only', kinds: ['beams'] },
  { label: 'Columns only', kinds: ['columns'] },
]

const NOTES: Record<ScopeKind, string> = {
  abm: 'Members already in the ABM are replaced, not added again, so nothing is counted twice.',
  tekla: 'Members already pushed are updated in the Tekla model, not created a second time.',
}

/** Why a chosen page was left out, in words (the API's reason codes). */
const LEFT_OUT: Record<string, string> = {
  hidden: 'hidden',
  not_run: 'not run yet',
  failed: 'could not be read',
  running: 'still extracting',
  batch_assigned: "in another engineer's batch",
}

interface LeftOut {
  id: string
  reason: string
}

interface Outcome {
  title: string
  description?: string
  left: LeftOut[]
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

interface ScopeDialogProps {
  kind: ScopeKind
  projectId: string
  /** The page it was opened from ("this page"). */
  page?: { id: string; label: string }
  /** Pages ticked on the project page. */
  selected?: string[]
  /** Names for the pages listed in the result (page id to sheet label). */
  labels?: ReadonlyMap<string, string>
  onClose: () => void
}

export function ScopeDialog({ kind, projectId, page, selected = [], labels, onClose }: ScopeDialogProps) {
  const queryClient = useQueryClient()
  const abm = kind === 'abm'
  const title = abm ? 'Add to ABM' : 'Push to Tekla'
  const [which, setWhich] = useState<Which>(page ? 'page' : selected.length ? 'selected' : 'project')
  const [kinds, setKinds] = useState<MemberKinds>(KIND_CHOICES[0]!.kinds)

  const pages = which === 'page' ? [page!.id] : which === 'selected' ? selected : undefined

  const run = useMutation({
    mutationFn: async (): Promise<Outcome> => {
      if (abm) {
        const result = await addToAbm(projectId, { pages, kinds })
        return {
          title: result.added ? `Added ${plural(result.added, 'page')} to the ABM` : 'No page was added to the ABM',
          description: result.skipped && !result.not_added.length ? `${plural(result.skipped, 'page')} in another engineer's batch left out.` : undefined,
          left: result.not_added,
        }
      }
      const data = pages ? await getPagesTekla(projectId, pages) : await getProjectTekla(projectId)
      const count = (kinds.includes('beams') ? data.counts.beams : 0) + (kinds.includes('columns') ? data.counts.columns : 0)
      const skipped = skippedSummary(data.skipped as TeklaSkipped[])
      if (count === 0) throw new Error(skipped || 'Nothing of that kind can be placed yet: run the plan pages and set their levels first.')
      const result = await pushToTekla(onlyKinds(data.payload, kinds))
      await recordTeklaPush(projectId, data.pages, kinds)
      const counts = `grids ${result.grids}, ${plural(result.beams, 'beam')}, ${plural(result.columns, 'column')}`
      if (!result.ok) throw new Error(`Tekla reported ${plural(result.errors.length, 'error')} (${counts} inserted). See the error window in Tekla.`)
      return { title: `Pushed to Tekla: ${counts}`, description: skipped || undefined, left: data.not_sent }
    },
    meta: { suppressErrorToast: true },
    onSuccess: async (outcome) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['drawing-set'] }),
        queryClient.invalidateQueries({ queryKey: ['drawing-page'] }),
        queryClient.invalidateQueries({ queryKey: ['abm', projectId] }),
        queryClient.invalidateQueries({ queryKey: ['project', projectId] }),
        queryClient.invalidateQueries({ queryKey: ['projects'] }),
      ])
      if (outcome.left.length === 0) {
        notify.success(outcome.title, outcome.description)
        onClose()
      }
    },
  })

  const outcome = run.data
  const options: { value: Which; label: string }[] = [
    ...(page ? [{ value: 'page' as const, label: `This page (${page.label})` }] : []),
    ...(selected.length ? [{ value: 'selected' as const, label: `${selected.length} selected ${selected.length === 1 ? 'page' : 'pages'}` }] : []),
    { value: 'project', label: 'Whole project (all extracted pages)' },
  ]

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={title}>
      {outcome && outcome.left.length > 0 ? (
        <>
          <p role="status">{outcome.title}.</p>
          <div>
            <p className="scope__left-title">{abm ? 'Not added' : 'Not sent'}</p>
            <ul className="scope__left">
              {outcome.left.map((item) => (
                <li key={item.id}>
                  <strong>{labels?.get(item.id) ?? 'A page'}</strong>: {LEFT_OUT[item.reason] ?? item.reason}
                </li>
              ))}
            </ul>
          </div>
          <div className="button-row">
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </div>
        </>
      ) : (
        <form
          className="scope"
          onSubmit={(event) => {
            event.preventDefault()
            run.mutate()
          }}
        >
          <FormAlert message={run.error ? toApiError(run.error).message : null} />
          <fieldset className="scope__group">
            <legend>Which pages</legend>
            {options.map((o) => (
              <label key={o.value} className="scope__choice">
                <input type="radio" name="scope-pages" checked={which === o.value} onChange={() => setWhich(o.value)} />
                {o.label}
              </label>
            ))}
          </fieldset>
          <fieldset className="scope__group scope__group--row">
            <legend>Which members</legend>
            {KIND_CHOICES.map((c) => (
              <label key={c.label} className="scope__choice">
                <input type="radio" name="scope-members" checked={kinds.join() === c.kinds.join()} onChange={() => setKinds(c.kinds)} />
                {c.label}
              </label>
            ))}
          </fieldset>
          <p className="scope__note">{NOTES[kind]}</p>
          <div className="button-row">
            <Button type="submit" variant="primary" loading={run.isPending}>
              <Icon name={abm ? 'abmAdd' : 'tekla'} size={18} />
              {title}
            </Button>
            <Button onClick={onClose}>Cancel</Button>
          </div>
        </form>
      )}
    </Dialog>
  )
}
