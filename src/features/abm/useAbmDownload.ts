import { useMutation } from '@tanstack/react-query'

import { downloadAbm } from '../../api/abm'
import { toApiError } from '../../api/errors'
import { notify } from '../../components/feedback/toastStore'

/** Download the ABM of a whole project: every page added to it. Says so when none is. */
export function useAbmDownload(project: { id: string; name: string }) {
  return useMutation({
    mutationFn: () => downloadAbm(project.id, `${project.name.replace(/[^A-Za-z0-9]+/g, '-')}-ABM.xlsx`),
    meta: { suppressErrorToast: true },
    onError: (error) => {
      const failed = toApiError(error)
      if (failed.code === 'abm_empty') notify.error('No page is in the ABM yet', 'Add pages to the ABM first.')
      else notify.error('Could not download the ABM', failed.message)
    },
  })
}
