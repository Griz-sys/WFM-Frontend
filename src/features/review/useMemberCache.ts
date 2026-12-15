import { useQueryClient } from '@tanstack/react-query'

import { listPageMembers } from '../../api/members'
import type { ExtractedMember } from '../../api/types'

/** The mutation key of every save that changes members, so Undo can wait for one in progress. */
export const MEMBER_CHANGE = ['member-change'] as const

/** Keeps the page's member list in the query cache current after a change. */
export function useMemberCache(pageId: string, runId: string | undefined) {
  const queryClient = useQueryClient()
  const key = ['drawing-page', pageId, 'members', runId]
  return {
    /** The members as cached now, which may be newer than the last render. */
    list: () => queryClient.getQueryData<ExtractedMember[]>(key) ?? [],
    /** The members as the server has them now. */
    fetch: () => queryClient.fetchQuery({ queryKey: key, queryFn: () => listPageMembers(pageId), staleTime: 0 }),
    replace: (member: ExtractedMember) =>
      queryClient.setQueryData<ExtractedMember[]>(key, (list) => list?.map((m) => (m.id === member.id ? member : m))),
    append: (member: ExtractedMember) =>
      queryClient.setQueryData<ExtractedMember[]>(key, (list) => [...(list ?? []), member]),
    refetch: () => queryClient.invalidateQueries({ queryKey: key }),
  }
}

export type MemberCache = ReturnType<typeof useMemberCache>
