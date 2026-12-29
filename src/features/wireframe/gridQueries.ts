import type { Query, QueryClient } from '@tanstack/react-query'

/** Whether a query of a drawing page is worked out from the project's grids as well as its own. */
export const isGridOutput = ({ queryKey }: Pick<Query, 'queryKey'>) => queryKey[2] === 'tekla' || queryKey[2] === 'absent-grids'

/** Everything a change to a grid's place makes out of date: the project's grid table, the project
 *  export, the exports of the drawing pages, whose grids are placed by the table and whose typed
 *  distances feed the table, and the absent grids offered on them. The page keys carry no project
 *  id, so these go stale for every cached page; only the ones on screen are fetched again. */
export function invalidateGridOutputs(queryClient: QueryClient, projectId: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ['project-grids', projectId] }),
    queryClient.invalidateQueries({ queryKey: ['project-tekla', projectId] }),
    queryClient.invalidateQueries({ queryKey: ['drawing-page'], predicate: isGridOutput }),
  ])
}
