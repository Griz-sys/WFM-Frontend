import { useMutation } from '@tanstack/react-query'
import { Link } from 'react-router'

import { downloadDraftAbm } from '../../api/abm'
import type { Project } from '../../api/types'
import { Button } from '../../components/ui/Button'
import { projectCan } from '../projects/useProjectPermissions'
import { ProjectAbmTekla } from './AbmTekla'

/** The way into the project's ABM, and its Excel: buttons, not a section (detailing team,
 * 10 Dec 2026). */
export function ProjectAbmButtons({ project }: { project: Project }) {
  const download = useMutation({
    // The Excel of every page that has been run (team columns + 3D coordinates); a finalised
    // version's frozen Excel is under Review and finalise.
    mutationFn: () => downloadDraftAbm(project.id, `${project.name.replace(/[^A-Za-z0-9]+/g, '-')}-ABM.xlsx`),
  })
  return (
    <>
      <Link className="button button--primary" to={`/projects/${project.id}/abm`}>
        Open ABM
      </Link>
      <Button loading={download.isPending} onClick={() => download.mutate()}>
        Download ABM
      </Button>
      {projectCan(project, 'project.edit') && <ProjectAbmTekla projectId={project.id} />}
    </>
  )
}
