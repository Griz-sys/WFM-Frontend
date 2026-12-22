import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'

import { getUploadLimits, uploadDrawingSet } from '../../api/drawings'
import { toApiError } from '../../api/errors'
import { createProject } from '../../api/projects'
import { notify } from '../../components/feedback/toastStore'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { FormAlert, TextField } from '../../components/ui/Field'
import { Icon } from '../../components/ui/Icon'
import { NO_ERRORS, toFormErrors, type FormErrors } from '../../lib/formErrors'
import { formatBytes, precheck } from '../drawings/status'
import { detailsPayload, NO_DETAILS } from './projectDetails'
import { ProjectDetailsFields } from './ProjectDetailsFields'

/** "Trinity_Midland-Lower School.pdf" → "Trinity Midland-Lower School": a name to start from. */
function nameFromFile(file: File): string {
  return file.name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim()
}

interface CreateProjectDialogProps {
  open: boolean
  onClose: () => void
  /** PDFs dropped on the page: listed, with the name filled in from the first. */
  initialFiles?: File[]
}

export function CreateProjectDialog({ open, onClose, initialFiles }: CreateProjectDialogProps) {
  // The dropped files are the starting state of each opening: the page remounts the dialog for each drop.
  return open ? <CreateProjectForm onClose={onClose} initialFiles={initialFiles ?? []} /> : null
}

function CreateProjectForm({ onClose, initialFiles }: { onClose: () => void; initialFiles: File[] }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const picker = useRef<HTMLInputElement>(null)
  const limits = useQuery({ queryKey: ['upload-limits'], queryFn: getUploadLimits, staleTime: Infinity })
  const [name, setName] = useState(initialFiles[0] ? nameFromFile(initialFiles[0]) : '')
  const [files, setFiles] = useState<File[]>(initialFiles)
  const [problem, setProblem] = useState<string | null>(null)
  const [details, setDetails] = useState(NO_DETAILS)
  const [errors, setErrors] = useState<FormErrors>(NO_ERRORS)
  const [startNow, setStartNow] = useState(true)
  // Which file is going up (1-based) and how far, once the project exists.
  const [uploading, setUploading] = useState<{ at: number; fraction: number } | null>(null)

  function add(chosen: File[]) {
    const bad = limits.data ? chosen.map((f) => precheck(f, limits.data)).find(Boolean) : null
    setProblem(bad ?? null)
    const ok = chosen.filter((f) => !limits.data || !precheck(f, limits.data))
    if (!ok.length) return
    setFiles((current) => [...current, ...ok.filter((f) => !current.some((c) => c.name === f.name && c.size === f.size))])
    setName((current) => current || nameFromFile(ok[0]!))
  }

  const mutation = useMutation({
    mutationFn: async () => {
      const { client_name, tekla_version } = detailsPayload(details)
      const project = await createProject({ name: name.trim(), client_name, tekla_version })
      const failed: string[] = []
      for (const [i, file] of files.entries()) {
        setUploading({ at: i + 1, fraction: 0 })
        try {
          await uploadDrawingSet(project.id, file, {
            runWhenReady: startNow,
            onProgress: (fraction) => setUploading({ at: i + 1, fraction }),
          })
        } catch (error) {
          failed.push(`${file.name}: ${toApiError(error).message}`)
        }
      }
      return { project, failed }
    },
    meta: { suppressErrorToast: true },
    onSuccess: async ({ project, failed }) => {
      await queryClient.invalidateQueries({ queryKey: ['projects'] })
      if (failed.length) notify.error(`${failed.length} of ${files.length} drawings did not upload`, failed.join(' '))
      else notify.success('Project created', files.length && startNow ? 'Extraction starts as each set is ready.' : undefined)
      onClose()
      navigate(`/projects/${project.id}`)
    },
    onError: (error) => {
      setUploading(null)
      setErrors(toFormErrors(error))
    },
  })

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) return setErrors({ fields: { name: ['Enter a project name.'] }, form: null })
    mutation.mutate()
  }

  const busy = mutation.isPending

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()} title="New project" description="You become the project owner and can add colleagues afterwards.">
      <FormAlert message={errors.form} />
      <form onSubmit={handleSubmit} noValidate>
        <TextField
          label="Project name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={errors.fields.name}
          maxLength={200}
          hint="For example the job name or tender reference."
          required
          autoFocus
        />
        <div className="field">
          <span className="field__label" id="new-files-label">
            Drawings
          </span>
          {files.length > 0 && (
            <ul className="new-files" aria-labelledby="new-files-label">
              {files.map((file, i) => (
                <li key={`${file.name}:${file.size}`} className="new-files__row">
                  <Icon name="abm" size={18} />
                  <strong>{file.name}</strong>
                  <span className="muted">{formatBytes(file.size)}</span>
                  {uploading?.at === i + 1 ? (
                    <progress className="new-files__progress" max={1} value={uploading.fraction} aria-label={`Uploading ${file.name}`} />
                  ) : (
                    !busy && (
                      <button type="button" className="ibtn ibtn--sm ibtn--flat" aria-label={`Remove ${file.name}`} onClick={() => setFiles(files.filter((f) => f !== file))}>
                        <Icon name="close" size={16} />
                      </button>
                    )
                  )}
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="new-files__pick" disabled={busy} onClick={() => picker.current?.click()}>
            <Icon name="upload" size={22} />
            <strong>Drop PDFs here or click to choose</strong>
            <span className="muted">You can add more drawings later</span>
          </button>
          <input
            ref={picker}
            type="file"
            accept=".pdf,application/pdf"
            multiple
            className="visually-hidden"
            tabIndex={-1}
            aria-label="Choose PDF drawings"
            onChange={(e) => {
              add(Array.from(e.target.files ?? []))
              e.target.value = ''
            }}
          />
          {problem && (
            <p className="field__error" role="alert">
              <span aria-hidden="true">! </span>
              {problem}
            </p>
          )}
        </div>
        <label className="checkbox new-files__start">
          <input type="checkbox" checked={startNow} disabled={busy} onChange={(e) => setStartNow(e.target.checked)} />
          Start extracting every page straight away
        </label>
        <details className="new-files__more">
          <summary>More details</summary>
          <ProjectDetailsFields creating value={details} onChange={setDetails} errors={errors} />
        </details>
        <div className="button-row">
          <Button type="submit" variant="primary" loading={busy}>
            {busy && uploading ? `Uploading ${uploading.at} of ${files.length}…` : 'Create project'}
          </Button>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
