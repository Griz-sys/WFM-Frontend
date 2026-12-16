import type { Project } from '../../api/types'
import { IconButton, IconLink } from '../../components/ui/IconButton'
import { projectCan } from '../projects/useProjectPermissions'
import type { ScopeKind } from './ScopeDialog'
import { useAbmDownload } from './useAbmDownload'

/** The project header's ABM group (Add, Open, Download) and Push to Tekla. Download is the whole
 *  project: every page added to the ABM. */
export function ProjectAbmButtons({ project, ask }: { project: Project; ask: (kind: ScopeKind) => void }) {
  const download = useAbmDownload(project)
  const canEdit = projectCan(project, 'project.edit')
  return (
    <>
      <div className="toolgroup" role="group" aria-label="ABM">
        {canEdit && <IconButton icon="abmAdd" label="Add to ABM" onClick={() => ask('abm')} />}
        <IconLink icon="abm" label="Open ABM" to={`/projects/${project.id}/abm`} />
        <IconButton icon="download" label="Download ABM (whole project)" disabled={download.isPending} onClick={() => download.mutate()} />
      </div>
      {canEdit && <IconButton icon="tekla" label="Push to Tekla" variant="primary" tip="left" onClick={() => ask('tekla')} />}
    </>
  )
}
