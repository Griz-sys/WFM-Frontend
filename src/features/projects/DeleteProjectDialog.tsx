import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

import { deleteProject } from '../../api/projects'
import { toApiError } from '../../api/errors'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { FormAlert, TextField } from '../../components/ui/Field'

/** Delete the project for everyone, typing its name to be sure (owners). Its data is kept. */
export function DeleteProjectDialog({
  project,
  onClose,
  onDeleted,
}: {
  project: { id: string; name: string }
  onClose: () => void
  onDeleted?: () => void
}) {
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const matches = name.trim() === project.name.trim()
  const remove = useMutation({
    mutationFn: () => deleteProject(project.id, name),
    meta: { suppressErrorToast: true, successMessage: `Deleted “${project.name}”` },
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: ['project', project.id] })
      await queryClient.invalidateQueries({ queryKey: ['projects'] })
      onDeleted?.()
      onClose()
    },
  })
  function submit(event: FormEvent) {
    event.preventDefault()
    if (matches) remove.mutate()
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title={`Delete “${project.name}”?`}>
      <FormAlert message={remove.error ? toApiError(remove.error).message : null} />
      <p>
        The project, its drawings, ABM and 3D model leave Steelo for everyone on it. They are not erased: if it was
        deleted by mistake, an administrator can bring it back.
      </p>
      <form onSubmit={submit} noValidate>
        <TextField
          label={`Type the project's name to confirm: ${project.name}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="off"
          autoFocus
        />
        <div className="button-row">
          <Button type="submit" variant="danger" disabled={!matches} loading={remove.isPending}>
            Delete project
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  )
}
