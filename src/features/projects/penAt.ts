import { getPenAt, type PenAt } from '../../api/processing'

/** The pen read at a point: the dialog and the drawing's highlight share this one request. */
export const penAtQuery = (pageId: string, point: [number, number]) => ({
  queryKey: ['pen-at', pageId, point] as const,
  queryFn: () => getPenAt(pageId, point),
  retry: false,
})

/** The line a pen was read from ([x1, y1, x2, y2], PDF points), or null without one. */
export function lineOf(pen: PenAt | undefined): [number, number, number, number] | null {
  const [x1, y1, x2, y2] = pen?.line ?? []
  return x1 === undefined || y1 === undefined || x2 === undefined || y2 === undefined ? null : [x1, y1, x2, y2]
}
