import type { QueryClient } from '@tanstack/react-query'

/** Everything a change to a grid's place makes out of date: the project's grid table, the project
 *  export, and the exports of the drawing pages, whose grids are placed by the table and whose typed
 *  distances feed the table. The page keys carry no project id, so every cached page's export goes
 *  stale; only the ones on screen are fetched again. */
export function invalidateGridOutputs(queryClient: QueryClient, projectId: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ['project-grids', projectId] }),
    queryClient.invalidateQueries({ queryKey: ['project-tekla', projectId] }),
    queryClient.invalidateQueries({ queryKey: ['drawing-page'], predicate: (q) => q.queryKey[2] === 'tekla' }),
  ])
}
