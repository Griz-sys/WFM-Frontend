import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'

import { getDrawingSet, getPage, listPages } from '../../api/drawings'
import { toApiError } from '../../api/errors'
import {
  carryGridDistances,
  findSimilarColumns,
  gridEditsOf,
  removeColumn,
  removeInBox,
  removeLike,
  type FindSimilarResult,
  type LineEnds,
  type PageGridEdits,
} from '../../api/processing'
import { editMember, getPageThickness, listPageIssues, listPageMembers, reviewMember, reviewMembers } from '../../api/members'
import { getProject } from '../../api/projects'
import type { ColumnSymbol, DrawingPageListItem, ExtractedMember, GridLine, RunChangeMember } from '../../api/types'
import { getPageTekla } from '../../api/wireframe'
import { ErrorState, LoadingState } from '../../components/feedback/States'
import { notify } from '../../components/feedback/toastStore'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import type { MoreMenuItem } from '../../components/ui/MoreMenu'
import { useStableCallback } from '../../lib/useStableCallback'
import { useWindowKeydown } from '../../lib/useWindowKeydown'
import { useScopeDialog } from '../abm/useScopeDialog'
import { isExtracted } from '../drawings/pageState'
import { batchesQuery } from '../drawings/queries'
import { groupLabel, kindGroup, tabFromParam } from '../drawings/sheets'
import { lineOf, penAtQuery } from '../projects/penAt'
import { PickedPenDialog } from '../projects/ProjectPens'
import { projectCan } from '../projects/useProjectPermissions'
import { MemberEditor } from '../review/MemberEditor'
import { MEMBER_CHANGE, useMemberCache } from '../review/useMemberCache'
import { invalidateGridOutputs, isGridOutput } from '../wireframe/gridQueries'
import { BulkEditCard } from './BulkEditCard'
import { ColourFilter } from './ColourFilter'
import { DrawingStage, type FocusRequest, type GhostShape, type ZoomRequest } from './DrawingStage'
import { parseExportedGrids, type GridPreset } from './exportedGrids'
import { GridDialog } from './GridDialog'
import { GridFileDialog } from './GridFileDialog'
import { initialForm, presetDistance, slopeBetween, type GridForm } from './gridForm'
import { gridHint } from './gridHint'
import { distanceFromNearest, gridLabels, refsAt } from './gridRefs'
import { gridsBox } from './grids'
import { isColumnMember } from './memberAppearance'
import { MembersPanel } from './MembersPanel'
import { PanelTabs } from './PanelTabs'
import { columnSymbolPoint, memberRef, memberShown, type MemberFilter } from './memberList'
import { NewMemberCard } from './NewMemberCard'
import { addedStep, memberStep, type BoxTake } from './pageHistory'
import type { AreaBox } from './PageAreaControls'
import { AbsentGrids } from './panels/AbsentGrids'
import { GridsPanel } from './panels/GridsPanel'
import { PageTab } from './PageTab'
import { ScalePanel } from './panels/ScalePanel'
import { SetSimilarSearchStatus } from './SetSimilarSearchStatus'
import { ShortcutsDialog } from './ShortcutsDialog'
import { snapEnd } from './snapEnd'
import { colourCounts, nextId, stepId, teklaColour, type TeklaClasses, type TeklaColour } from './teklaColours'
import { useAbsentGrids } from './useAbsentGrids'
import { usePageHistory } from './usePageHistory'
import { usePagePdf } from './usePagePdf'
import { usePagePreview } from './usePagePreview'
import { useSetSimilarSearch } from './useSetSimilarSearch'
import { pagerLabel, pagerNote } from './pageLabels'
import { RunButton } from './RunButton'
import { middleOf, nearestGridPointOf } from './sheetPoints'
import { toolHint } from './toolHint'
import { columnBreakdown } from './columnSymbols'
import { ViewerLegend } from './ViewerLegend'
import { StageHint, ViewerStatusBar, ViewerTopBar, type PagerPage, type Tool } from './ViewerBars'

/** Find similar is hidden for now (16 Nov 2026): its results were not good enough. Set to true to
 * bring the button back; the code behind it is kept. */
const SHOW_FIND_SIMILAR = false

const POLL_MS = 2000
/** How near (screen pixels) a click must be to a grid crossing, a member or a grid line to snap onto it. */
const SNAP_PX = 12

type PanelTab = 'members' | 'grids' | 'page'
type Point = [number, number]

const same = (a: number, b: number) => Math.abs(a - b) < 0.005


export function PageViewerPage() {
  const { projectId = '', pageId = '' } = useParams()
  const navigate = useNavigate()
  // ?member=<id>: open with that member selected and in view (links from the ABM).
  const [searchParams] = useSearchParams()
  const linkedMember = searchParams.get('member')
  // ?look=1: open at the first member to look at (the flag on a page card).
  const lookOnOpen = searchParams.get('look') === '1'
  // ?sheets=plan: opened from that tab of the project page: Previous / Next and the page list go
  // through that tab's pages only (until "Show all pages").
  const sheets = tabFromParam(searchParams.get('sheets'))
  // ?batch=<id>: opened from a batch's page: the page list goes through that batch's pages, in its
  // order, and the way back is to it.
  const batchParam = searchParams.get('batch')
  const [download, setDownload] = useState<{ loaded: number; total?: number } | null>(null)

  // Workspace state: shared by the drawing, the panel and the bars.
  const [tab, setTab] = useState<PanelTab>(() => (searchParams.get('tab') === 'level' ? 'page' : 'members'))
  const [panelOpen, setPanelOpen] = useState(true)
  const [showKeys, setShowKeys] = useState(false)
  const [memberFilter, setMemberFilter] = useState<MemberFilter>('all')
  const [memberQuery, setMemberQuery] = useState('')
  const [showLabels, setShowLabels] = useState(true)
  const [showGrids, setShowGrids] = useState(true)
  const [showBeams, setShowBeams] = useState(true)
  const [showColumns, setShowColumns] = useState(true)
  // The detailers' checking colours, as Push to Tekla classes the members: off until asked.
  const [showTeklaColours, setShowTeklaColours] = useState(false)
  // Review by colour: only one colour's members in the list and on the drawing.
  const [colourFilter, setColourFilter] = useState<TeklaColour | null>(null)
  // Reference lines from printed dimensions: off until a person asks (a plan can have twenty).
  const [showDimensionLines, setShowDimensionLines] = useState(false)
  const [fitNonce, setFitNonce] = useState(0)
  // A click highlights a member in the list; double-click, Ctrl or ⌘ + click opens it for editing.
  const [selectedId, setSelectedId] = useState<string | null>(linkedMember)
  const [editingId, setEditingId] = useState<string | null>(linkedMember)
  // Goes up when a member changes outside the edit form, which is then remade: saving the old form
  // would put its old values back
  const [formNonce, setFormNonce] = useState(0)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [peekAt, setPeekAt] = useState<{ x: number; y: number } | null>(null)
  const [focus, setFocus] = useState<FocusRequest | null>(() => (linkedMember ? { memberId: linkedMember, nonce: 1 } : null))
  // The tools: one at a time, off by a second click, Esc, or when used.
  const [tool, setTool] = useState<Tool | null>(null)
  const [gridDir, setGridDir] = useState<'vertical' | 'horizontal'>('vertical')
  const [beamStart, setBeamStart] = useState<Point | null>(null)
  // A member just placed on the drawing, waiting for its section.
  const [draft, setDraft] = useState<{ kind: 'beam' | 'column'; points: Point[] } | null>(null)
  // The thickness switch: a click on a member picks every member drawn as thick.
  const [thicknessOn, setThicknessOn] = useState(false)
  const [pickedIds, setPickedIds] = useState<ReadonlySet<string>>(new Set())
  const [pickedWidth, setPickedWidth] = useState<number | null>(null)
  const [bulkEditing, setBulkEditing] = useState(false)
  // The box tool was started with Shift + S: its box toggles members in the picks.
  const [boxAdding, setBoxAdding] = useState(false)
  const [placing, setPlacing] = useState(false)
  // Picking the reference grid point (Page tab) uses the same click-on-drawing mode.
  const [pickingReference, setPickingReference] = useState(false)
  const [pickedReference, setPickedReference] = useState<Point | null>(null)
  // The grid intersection the picked point snapped to (its label fills in the Level form).
  const [pickedLabel, setPickedLabel] = useState<string | null>(null)
  // Find similar: a click on a column symbol Steelo missed; its likes become columns.
  const [findingSimilar, setFindingSimilar] = useState(false)
  // Drawing the box of the part of the sheet to count (the page's area).
  const [drawingArea, setDrawingArea] = useState(false)
  const [proposedArea, setProposedArea] = useState<{ area: AreaBox | null } | null>(null)
  // Remove in box: a box dragged round false finds; what is in it, to confirm.
  const [boxRemoving, setBoxRemoving] = useState(false)
  const [boxFound, setBoxFound] = useState<{
    box: [number, number, number, number]
    columns: number
    members: number
    grids: string[]
    take: BoxTake
  } | null>(null)
  // Picking a pen: the next click on the drawing reads the pen of the line there.
  const [pickingPen, setPickingPen] = useState(false)
  // A diagonal grid's second point (the grid form asks for it).
  const [gridPick, setGridPick] = useState<'slope' | null>(null)
  // Upload grids: a grids file exported from Tekla gives the page's grids its distances.
  const [gridFileOpen, setGridFileOpen] = useState(false)
  const [gridDialog, setGridDialog] = useState<{ point: Point; editing: string | null; line?: LineEnds; form: GridForm; deleting?: boolean } | null>(null)
  // The grid pressed in the Grids tab or on the drawing: marked on both. Tied to its page.
  const [shownGrid, setShownGrid] = useState<{ pageId: string; label: string } | null>(null)
  const [hoverGrid, setHoverGrid] = useState<string | null>(null)
  // Where the pointer is on a grid line of the drawing, for its card (a row in the Grids tab lights the line without one).
  const [gridPeek, setGridPeek] = useState<{ label: string; x: number; y: number } | null>(null)
  const [gridZoom, setGridZoom] = useState<ZoomRequest | null>(null)
  // A member of the previous run pressed in "Changes since the last run": where it was.
  const [oldShown, setOldShown] = useState<{ pageId: string; point: Point; label: string; zoom: ZoomRequest } | null>(null)
  const showOld = useCallback(
    (m: RunChangeMember, label: string) => {
      const points = [...(m.geometry ?? []), ...(m.label_bbox ? [m.label_bbox.slice(0, 2), m.label_bbox.slice(2, 4)] : [])] as number[][]
      if (!points.length) return
      const xs = points.map((p) => p[0]!)
      const ys = points.map((p) => p[1]!)
      const box: [number, number, number, number] = [Math.min(...xs) - 150, Math.min(...ys) - 150, Math.max(...xs) + 150, Math.max(...ys) + 150]
      const point: Point = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]
      setSelectedId(null)
      setOldShown((o) => ({ pageId, point, label, zoom: { box, nonce: (o?.zoom.nonce ?? 0) + 1 } }))
    },
    [pageId],
  )
  const oldHere = oldShown && oldShown.pageId === pageId ? oldShown : null
  const [penPoint, setPenPoint] = useState<Point | null>(null)
  // The pen picked was sent (saved): its line is no longer highlighted.
  const [penSent, setPenSent] = useState(false)
  // The pen dialog's own request (same key): the line read is highlighted while it is decided on.
  const penAt = useQuery({ ...penAtQuery(pageId, penPoint ?? [0, 0]), enabled: penPoint !== null })
  const penLine = penPoint && !penSent ? lineOf(penAt.data) : null
  // A column a person is removing (found wrongly), and the last one removed (for Remove all like this).
  const [removingColumn, setRemovingColumn] = useState<ColumnSymbol | null>(null)
  const [lastRemoved, setLastRemoved] = useState<{ pageId: string; point: Point } | null>(null)
  // "Remove all like this": the columns found drawn like the last one removed, to confirm.
  const [likeFound, setLikeFound] = useState<Point[] | null>(null)
  const [similarFound, setSimilar] = useState<{ pageId: string; point: Point; result: FindSimilarResult } | null>(null)
  const similar = similarFound?.pageId === pageId ? similarFound : null // shown on its own page only
  const queryClient = useQueryClient()

  const project = useQuery({ queryKey: ['project', projectId], queryFn: () => getProject(projectId) })
  const batches = useQuery(batchesQuery(projectId))
  const page = useQuery({
    queryKey: ['drawing-page', pageId],
    queryFn: () => getPage(pageId),
    placeholderData: keepPreviousData,
    refetchInterval: (q) => (q.state.data?.running ? POLL_MS : false),
  })
  const setId = page.data?.drawing_set
  const drawingSet = useQuery({ queryKey: ['drawing-set', setId], queryFn: () => getDrawingSet(setId!), enabled: Boolean(setId) })
  const siblings = useQuery({
    queryKey: ['drawing-set', setId, 'pages', 'viewer'],
    queryFn: () => listPages(setId!),
    enabled: Boolean(setId),
    staleTime: 30_000,
    // The page list keeps its status current while any page is being processed.
    refetchInterval: (q) => (q.state.data?.some((p) => p.running) ? POLL_MS : false),
  })
  // The page's picture, shown at once while the PDF is drawn; the pages either side fetched ahead.
  const strip = siblings.data ?? []
  const at = strip.findIndex((p) => p.id === pageId)
  const previewUrl = usePagePreview(pageId, at >= 0 ? [strip[at - 1]?.id, strip[at + 1]?.id] : [])

  // A run started or finished elsewhere (another tab, the project page) shows up in the page list
  // first: bring this page's own data up to date so its header agrees.
  const stripJob = siblings.data?.find((p) => p.id === pageId)?.latest_job
  const pageJob = page.data?.id === pageId ? page.data.latest_job : undefined
  const { refetch: refetchPage } = page
  useEffect(() => {
    if (stripJob && pageJob && (stripJob.id !== pageJob.id || stripJob.status !== pageJob.status)) void refetchPage()
  }, [stripJob, pageJob, refetchPage])
  // The page's own PDF, in parallel with the page list; the pages either side fetched ahead.
  const pdf = usePagePdf(pageId, at >= 0 ? [strip[at - 1]?.id, strip[at + 1]?.id] : [], (loaded, total) => setDownload({ loaded, total }))

  // This page's own detail: not the previous page's, kept as placeholder while switching. The
  // only source of overlay and panel data (columns, grids, grid points, summary, scale check,
  // grid spacings): the page list's runs do not carry them.
  const detail = page.data?.id === pageId && !page.isPlaceholderData ? page.data : undefined
  const current: DrawingPageListItem | undefined = detail ?? siblings.data?.find((p) => p.id === pageId)
  /** The run with its overlay and panel data: null = no run, undefined = the detail is loading. */
  const detailRun = detail ? detail.current_run : undefined
  const runLoading = !detail && Boolean(current?.current_run)
  const runId = current?.current_run?.id
  const members = useQuery({
    queryKey: ['drawing-page', pageId, 'members', runId],
    queryFn: () => listPageMembers(pageId),
    enabled: Boolean(runId),
  })
  const issues = useQuery({
    queryKey: ['drawing-page', pageId, 'issues', runId],
    queryFn: () => listPageIssues(pageId),
    enabled: Boolean(runId),
  })

  const allMembers = useMemo(() => (runId ? (members.data ?? []) : []), [members.data, runId])
  // A deleted member is out of the list, the drawing and the ABM.
  const liveMembers = useMemo(() => allMembers.filter((m) => m.review_status !== 'rejected'), [allMembers])
  const isPlanPage = Boolean(current && kindGroup(current) === 'plan')
  // While it runs again the page keeps its old run, but the backend refuses what is worked out
  // from it (409 page_not_processed).
  const planRead = Boolean(runId) && isPlanPage && Boolean(current && isExtracted(current))
  const tekla = useQuery({
    queryKey: ['drawing-page', pageId, 'tekla', runId],
    queryFn: () => getPageTekla(pageId),
    // The Grids tab, the grid hint on the drawing and the Tekla colours all read the export: plan
    // pages only, as the export is, fetched once the page has been read.
    enabled: planRead,
    // Run again refreshes it before the page shows it running: the 409 then is expected, and
    // the last export stays on screen ("Could not refresh data — Run the page first").
    meta: { suppressErrorToast: true },
  })
  const exportedAxes = useMemo(() => (tekla.data ? parseExportedGrids(tekla.data.grids_csv) : []), [tekla.data])
  const teklaColours = useMemo(() => {
    if (!showTeklaColours || !tekla.data) return null
    const data = tekla.data as TeklaClasses
    const out = new Map<string, TeklaColour>()
    for (const m of liveMembers) {
      const colour = teklaColour(data, m.id)
      if (colour) out.set(m.id, colour)
    }
    return out
  }, [showTeklaColours, tekla.data, liveMembers])
  const activeColour = teklaColours ? colourFilter : null
  const inColour = useMemo(() => (activeColour ? liveMembers.filter((m) => teklaColours?.get(m.id) === activeColour) : liveMembers), [liveMembers, activeColour, teklaColours])
  const colourCountsShown = useMemo(() => (teklaColours ? colourCounts(liveMembers.map((m) => teklaColours.get(m.id) ?? null)) : []), [liveMembers, teklaColours])
  // What the drawing shows: beams and columns can each be hidden.
  const stageMembers = useMemo(() => inColour.filter((m) => (isColumnMember(m) ? showColumns : showBeams)), [inColour, showColumns, showBeams])
  const gridPoints = detailRun?.grid_points
  const cache = useMemberCache(pageId, runId)
  const selected = liveMembers.find((m) => m.id === selectedId) ?? null
  const flagged = useMemo(() => liveMembers.filter((m) => m.needs_look), [liveMembers])
  const lookCount = runId && members.data ? flagged.length : (current?.look_count ?? 0)
  const pageGrids = useMemo(() => detailRun?.grids ?? [], [detailRun])
  const rotation = current?.rotation ?? 0
  const scaleRatio = detailRun?.scale_ratio ?? null

  // The picks the members list shows (its tab and its search): those are what Edit together changes.
  const editablePicks = useMemo(() => liveMembers.filter((m) => pickedIds.has(m.id) && memberShown(m, memberFilter, memberQuery)), [liveMembers, pickedIds, memberFilter, memberQuery])

  const clearPicked = useCallback(() => {
    setPickedIds(new Set())
    setPickedWidth(null)
    setBulkEditing(false)
  }, [])
  const cancelPlace = useStableCallback(() => {
    setPlacing(false)
    setTool(null)
    setBoxAdding(false)
    setBeamStart(null)
    setPickingReference(false)
    setFindingSimilar(false)
    setDrawingArea(false)
    setPickingPen(false)
    setPenPoint(null)
    setBoxRemoving(false)
    setGridPick(null)
  })
  /** Starts one of the older click-on-the-drawing modes (the reference point, a pen, the page area …). */
  const beginPlacing = useStableCallback(
    (what: 'reference' | 'similar' | 'area' | 'pen' | 'box-remove') => {
      cancelPlace()
      setDraft(null)
      setThicknessOn(false)
      clearPicked()
      setPickingReference(what === 'reference')
      setFindingSimilar(what === 'similar')
      setDrawingArea(what === 'area')
      setPickingPen(what === 'pen')
      setBoxRemoving(what === 'box-remove')
      setPlacing(true)
    },
  )
  const chooseTool = useStableCallback(
    (next: Tool | null, adding?: boolean) => {
      cancelPlace()
      setHoverGrid(null)
      setGridPeek(null)
      if (next) {
        setThicknessOn(false)
        // Shift + S keeps the picks: its box adds to them.
        if (!adding) clearPicked()
        setDraft(null)
        setTool(next)
        setBoxAdding(next === 'box' && Boolean(adding))
        setPlacing(true)
      }
    },
  )

  // After Find similar added columns: the pages' columns, their members (new ABM entries) and
  // the set's pages change. The set's PDF does not: invalidating it would download and parse
  // the drawing again.
  const { refetch: refetchMembers } = cache
  const refreshAfterSimilar = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['drawing-page'] })
    void queryClient.invalidateQueries({ queryKey: ['drawing-set', setId], predicate: (q) => q.queryKey[2] !== 'pdf' })
    void refetchMembers()
  }, [queryClient, setId, refetchMembers])
  // This page only: one request.
  const refreshColumns = () => {
    void queryClient.invalidateQueries({ queryKey: ['drawing-page'] })
    void refetchMembers()
  }
  // Who may change the page: its grids, and everything else Undo takes back.
  const gridsEditable =
    projectCan(project.data, 'project.edit') &&
    (batches.data?.find((b) => b.id === current?.batch)?.can_work ?? true) &&
    Boolean(detail?.current_run)
  // A page's typed distances and exported grids feed the project's grid table and every page's
  // export (carry distances changes other pages), so those are refreshed as well.
  const refreshGrids = useCallback(() => {
    // the page's own grid outputs are left to invalidateGridOutputs, or each would be fetched twice
    void queryClient.invalidateQueries({ queryKey: ['drawing-page', pageId], predicate: (q) => !isGridOutput(q) })
    void queryClient.invalidateQueries({ queryKey: ['drawing-set', setId], predicate: (q) => q.queryKey[2] !== 'pdf' })
    void invalidateGridOutputs(queryClient, projectId)
  }, [queryClient, pageId, setId, projectId])
  // Saved members update the cache in place, so what was worked out from them is refreshed here.
  const refreshAbsentGrids = () => void queryClient.invalidateQueries({ queryKey: ['drawing-page', pageId, 'absent-grids'] })
  const history = usePageHistory({
    pageId,
    enabled: gridsEditable,
    members: allMembers,
    cache,
    onStep: (step, redo) => {
      if (step.kind === 'members') {
        setFormNonce((n) => n + 1)
        if (step.members.length === 1) setSelectedId(step.members[0]!.id)
        refreshAbsentGrids()
        return
      }
      if (step.kind === 'columns' && !redo) setLastRemoved(null)
      if (step.kind !== 'grids') refreshColumns()
      if (step.kind !== 'columns') refreshGrids()
    },
  })
  const saveMembers = (saved: ExtractedMember[]) => {
    const step = memberStep(cache.list(), saved)
    if (step) history.record(step)
    saved.forEach(cache.replace)
    refreshAbsentGrids()
  }
  const absent = useAbsentGrids({
    pageId,
    runId,
    enabled: planRead,
    shown: tab === 'grids',
    onSaved: (saved) => {
      history.record({ kind: 'grids', label: saved.label, edits: saved.before }, saved.pageId)
      notify.success(saved.label, saved.note)
      // the person may have gone to another page while it saved
      if (saved.pageId !== pageId) void queryClient.invalidateQueries({ queryKey: ['drawing-page', saved.pageId] })
      refreshGrids()
    },
  })
  // Team, 10 Dec 2026: a member end dragged on the drawing; the length follows at the page's scale.
  const moveEnd = useMutation({
    mutationKey: MEMBER_CHANGE,
    mutationFn: ({ member, geometry }: { member: ExtractedMember; geometry: number[][] }) => editMember(member.id, member.version, { geometry }, 'End moved on the drawing'),
    onSuccess: (member) => {
      saveMembers([member])
      setFormNonce((n) => n + 1)
      notify.success('End moved', member.length_display ? `Length now ${member.length_display}` : undefined)
    },
    onError: () => void refetchMembers(),
  })
  // Delete (Del key, the picked members): the member leaves the page and the ABM; Undo brings it back.
  const deleteMembers = useMutation({
    mutationKey: MEMBER_CHANGE,
    mutationFn: (list: ExtractedMember[]) => (list.length === 1 ? reviewMember(list[0]!.id, list[0]!.version, 'rejected').then((m) => [m]) : reviewMembers(pageId, list, { status: 'rejected' })),
    meta: { suppressErrorToast: true },
    onSuccess: (saved) => {
      saveMembers(saved)
      setEditingId(null)
      setSelectedId(null)
      clearPicked()
      notify.success(saved.length === 1 ? 'Member deleted' : `${saved.length} members deleted`, 'Undo with Ctrl+Z')
    },
    onError: (error) => {
      notify.error('Could not delete', toApiError(error).message)
      void refetchMembers()
    },
  })
  // Bring back from the Rejected list. A column removed on the drawing is restored through its
  // column (so a later run keeps it); one deleted with Del, or one the server finds no removed
  // column for, goes back by its status alone.
  const bringBack = useMutation({
    mutationKey: MEMBER_CHANGE,
    mutationFn: async (m: ExtractedMember): Promise<{ column: Point } | { saved: ExtractedMember }> => {
      const point = columnSymbolPoint(m)
      if (point) {
        try {
          await removeColumn(pageId, point, true)
          return { column: point }
        } catch (error) {
          if (toApiError(error).code !== 'no_column_here') throw error
        }
      }
      return { saved: await reviewMember(m.id, m.version, 'accepted') }
    },
    meta: { suppressErrorToast: true },
    onSuccess: (result, m) => {
      if ('column' in result) {
        history.record({ kind: 'columns', label: 'Column brought back', points: [result.column], removed: false })
        refreshColumns()
      } else {
        saveMembers([result.saved])
      }
      setMemberFilter('all')
      selectFromList(m.id)
      notify.success('Member brought back', 'Undo with Ctrl+Z')
    },
    onError: (error) => {
      notify.error('Could not bring it back', toApiError(error).message)
      void refetchMembers()
    },
  })
  const columnRemoval = useMutation({
    mutationFn: (point: Point) => removeColumn(pageId, point),
    meta: { successMessage: 'Column list updated' },
    onSuccess: (_, point) => {
      setRemovingColumn(null)
      setLastRemoved({ pageId, point })
      history.record({ kind: 'columns', label: 'Column removed', points: [point], removed: true })
      refreshColumns()
    },
  })
  const boxRemoval = useMutation({
    mutationFn: ({ box, take }: { box: [number, number, number, number]; take: BoxTake }) => removeInBox(pageId, box, take),
    meta: { suppressErrorToast: true },
    onSuccess: (removed, { box, take }) => {
      setBoxFound(null)
      const n = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
      const kept = removed.kept.length ? `; ${n(removed.kept.length, 'member')} you edited or added kept` : ''
      const grids = removed.grids.length ? `, ${n(removed.grids.length, 'grid')}` : ''
      notify.success(`Removed ${n(removed.columns.length, 'column')}${grids} and ${n(removed.members.length, 'member')}${kept}.`)
      if (removed.columns.length || removed.members.length || removed.grids.length) history.record({ kind: 'box', label: 'Box removal', box, take, removed })
      refreshColumns()
    },
  })
  const findLike = useMutation({
    mutationFn: (point: Point) => removeLike(pageId, point, false),
    onSuccess: (result) => setLikeFound(result.columns),
  })
  const removeAllLike = useMutation({
    mutationFn: (point: Point) => removeLike(pageId, point, true),
    onSuccess: () => {
      notify.success(`Removed ${likeFound?.length ?? 0} columns drawn like it`)
      if (likeFound?.length) history.record({ kind: 'columns', label: `${likeFound.length} columns drawn alike removed`, points: likeFound, removed: true })
      setLikeFound(null)
      refreshColumns()
    },
  })
  const findSimilar = useMutation({
    mutationFn: ({ point, box }: { point: Point; box?: [number, number, number, number] }) => findSimilarColumns(pageId, point, box),
    onSuccess: (result, { point }) => {
      setSimilar({ pageId, point, result })
      refreshAfterSimilar()
    },
  })
  // Every plan of the set: a job the viewer follows (and finds again when the person comes back).
  const setSearch = useSetSimilarSearch(pageId, setId, refreshAfterSimilar)
  const carryDistances = useMutation({
    mutationFn: () => carryGridDistances(projectId),
    onSuccess: (result) => {
      if (result.pages === 0) {
        notify.info('Nothing to change', 'No other page draws these grids without their typed distances.')
      } else {
        const left = result.skipped.length
        notify.success(
          `Grid distances used on ${result.pages} page${result.pages === 1 ? '' : 's'}`,
          `${result.queued.length} running again${left ? `; ${left} left as they are (edits or a run going): run those page by page` : ''}.`,
        )
      }
      refreshGrids()
    },
  })

  // ---- the thickness switch ----
  const thickness = useQuery({
    queryKey: ['drawing-page', pageId, 'thickness', runId],
    queryFn: () => getPageThickness(pageId),
    // Only when the switch is on: it is a slow lookup nobody needs otherwise.
    enabled: thicknessOn && Boolean(runId),
    retry: false,
  })
  useEffect(() => {
    if (thickness.error) notify.error('Could not read the line thicknesses', toApiError(thickness.error).message)
  }, [thickness.error])
  const widthOf = (id: string): number | null => thickness.data?.members[id] ?? null
  const pickThickness = (width: number) => {
    if (pickedWidth !== null && same(pickedWidth, width)) return clearPicked()
    const ids = liveMembers.filter((m) => {
      const w = widthOf(m.id)
      return w !== null && same(w, width)
    })
    if (!ids.length) return notify.info(`No extracted members are drawn at thickness ${Number(width.toFixed(2))}`)
    setPickedIds(new Set(ids.map((m) => m.id)))
    setPickedWidth(width)
  }
  const setThickness = (on: boolean) => {
    cancelPlace()
    setDraft(null)
    clearPicked()
    setThicknessOn(on)
  }

  // ---- members: select, open, step through the ones to look at ----
  // Selecting in the list zooms the drawing to the member; selecting on the drawing shows its row.
  const selectFromList = useCallback((id: string) => {
    setSelectedId(id)
    setEditingId((e) => (e === id ? e : null))
    setFocus((f) => ({ memberId: id, nonce: (f?.nonce ?? 0) + 1 }))
  }, [])
  const openMember = useCallback((id: string, centre: boolean) => {
    setSelectedId(id)
    setEditingId(id)
    setBulkEditing(false)
    setDraft(null)
    setTab('members')
    setPanelOpen(true)
    if (centre) setFocus((f) => ({ memberId: id, nonce: (f?.nonce ?? 0) + 1 }))
  }, [])
  const nextLook = useCallback(() => {
    if (!flagged.length) return notify.info('Nothing left to look at on this page')
    const i = flagged.findIndex((m) => m.id === selectedId)
    openMember(flagged[(i + 1) % flagged.length]!.id, true)
  }, [flagged, selectedId, openMember])
  // Next member of the colour being reviewed (N, with the Tekla colours on), shown on the drawing.
  const showNextOfColour = useCallback(() => {
    const id = nextId(
      stageMembers.map((m) => m.id),
      selectedId,
    )
    if (id) selectFromList(id)
  }, [stageMembers, selectedId, selectFromList])
  // Opened from the flag on a page card: at its first member to look at.
  const [openedLook, setOpenedLook] = useState(false)
  if (lookOnOpen && !openedLook && members.data) {
    setOpenedLook(true)
    const first = members.data.find((m) => m.needs_look && m.review_status !== 'rejected')
    if (first) openMember(first.id, true)
  }
  const selectFromDrawing = useStableCallback((id: string | null) => {
    if (thicknessOn) {
      if (id === null) return
      const width = widthOf(id)
      return width === null ? notify.info('No line was found under this member') : pickThickness(width)
    }
    if (id === null) {
      if (pickedIds.size) return clearPicked()
      setSelectedId((current) => (current && editingId !== current ? null : current))
      setHoverGrid(null)
      setGridPeek(null)
      return
    }
    if (pickedIds.has(id)) {
      // A click on a picked member takes it out of the picks (the others stay picked).
      if (pickedIds.size === 1) return clearPicked()
      const rest = new Set(pickedIds)
      rest.delete(id)
      setPickedIds(rest)
      setPickedWidth(null)
      return
    }
    setSelectedId((current) => (current === id && editingId !== id ? null : id))
    setEditingId((e) => (e === id ? e : null))
    setBulkEditing(false)
    setTab('members')
    setPanelOpen(true)
  })
  const openFromDrawing = useCallback((id: string) => !thicknessOn && openMember(id, false), [thicknessOn, openMember])
  const onGridHoverOnDrawing = useCallback((label: string | null, at?: { x: number; y: number }) => {
    setHoverGrid(label)
    setGridPeek(label && at ? { label, ...at } : null)
  }, [])
  const onMemberHover = useCallback((id: string | null, point?: { x: number; y: number }) => {
    setHoveredId(id)
    setPeekAt(id ? (point ?? null) : null)
  }, [])

  // ---- grids ----
  // A grid line's form, from the Grids tab.
  const editGrid = useStableCallback(
    (label: string, point: Point, line: GridLine, deleting: boolean = false) => {
      if (!detail) return
      // a drawn copy of a label the person placed elsewhere is that copy, not their record
      const record = line.person ? gridEditsOf(detail.grid_edits).grids.find((r) => r.label === label) : undefined
      const at: Point = record ? [record.x, record.y] : point
      setGridDialog({
        point: at,
        editing: label,
        line: [line.x1, line.y1, line.x2, line.y2],
        form: initialForm(detail, detailRun?.grids ?? [], label, at),
        deleting,
      })
    },
  )
  const shownLabel = shownGrid?.pageId === pageId ? shownGrid.label : null
  // The grid's primary line (the real one when its label is drawn more than once).
  const lineOfGrid = (label: string, straight = false) => {
    const lines = (detailRun?.grids ?? []).filter((g) => g.label === label && !(straight && g.arc))
    return lines.find((g) => !g.secondary) ?? lines[0]
  }
  const showGridFromList = useCallback(
    (label: string) => {
      setShownGrid({ pageId, label })
      setShowGrids(true)
      const line = (detailRun?.grids ?? []).filter((g) => g.label === label).find((g) => !g.secondary) ?? detailRun?.grids?.find((g) => g.label === label)
      const box = line ? gridsBox([{ ...line, secondary: false }]) : null
      if (box) setGridZoom((z) => ({ box, nonce: (z?.nonce ?? 0) + 1 }))
    },
    [pageId, detailRun],
  )
  // A click on a grid on the drawing: its row in the grid table is lit and shown.
  const selectGridFromDrawing = useCallback(
    (label: string) => {
      if (thicknessOn) return
      setShownGrid((g) => (g?.pageId === pageId && g.label === label ? null : { pageId, label }))
      setTab('grids')
      setPanelOpen(true)
    },
    [pageId, thicknessOn],
  )
  const editGridFromList = (label: string, preset?: GridPreset, deleting = false) => {
    const line = lineOfGrid(label, true)
    if (!line) return
    editGrid(label, [(line.x1 + line.x2) / 2, (line.y1 + line.y2) / 2], line, deleting)
    if (!preset || !detail) return
    const reference = lineOfGrid(preset.reference, true)
    setGridDialog((d) => d && { ...d, form: presetDistance(d.form, detailRun?.grids ?? [], reference, d.point, detail.rotation, preset.distanceMm) })
  }
  const afterGridSaved = (before: PageGridEdits, message: string) => {
    // what follows the colon is what to do next, not what was done
    history.record({ kind: 'grids', label: message.split(':')[0]!, edits: before })
    // a grid just added: its row is shown, lit, in the Grids tab
    const added = gridDialog && gridDialog.editing === null ? gridDialog.form.label.trim() : null
    if (added) {
      setShownGrid({ pageId, label: added })
      setTab('grids')
      setPanelOpen(true)
    }
    setGridDialog(null)
    notify.success(message)
    refreshGrids()
  }

  // ---- placing: a click on the drawing, by the tool in use ----
  const snapAt = useCallback(
    (point: Point, scale: number): { point: Point; snapped: boolean } => {
      const snap = snapEnd(point, { grids: pageGrids, members: liveMembers, tolerance: SNAP_PX / scale })
      return { point: snap.point, snapped: snap.label !== null }
    },
    [pageGrids, liveMembers],
  )
  const place = useStableCallback((location: Point, scale: number = 1) => {
    if (gridPick === 'slope') {
      setPlacing(false)
      setGridPick(null)
      setGridDialog((d) => d && { ...d, form: { ...d.form, group: '', slope: slopeBetween(d.point, location, rotation) || d.form.slope } })
      return
    }
    if (tool === 'beam' || tool === 'column') {
      const { point } = snapAt(location, scale)
      if (tool === 'column') {
        chooseTool(null)
        setDraft({ kind: 'column', points: [point] })
        setTab('members')
        setPanelOpen(true)
        return
      }
      if (!beamStart) return setBeamStart(point)
      if (Math.hypot(point[0] - beamStart[0], point[1] - beamStart[1]) < 3) return
      chooseTool(null)
      setDraft({ kind: 'beam', points: [beamStart, point] })
      setTab('members')
      setPanelOpen(true)
      return
    }
    if (tool === 'grid') {
      if (!detail) return
      const form = initialForm(detail, detailRun?.grids ?? [], null, location, gridDir)
      chooseTool(null)
      setGridDialog({ point: location, editing: null, form })
      return
    }
    if (tool === 'box') return // a box is dragged, not clicked
    setPlacing(false)
    if (drawingArea || boxRemoving) {
      setDrawingArea(false) // an area is a box: a plain click draws none
      setBoxRemoving(false)
      return
    }
    if (pickingPen) {
      setPickingPen(false)
      setPenSent(false)
      setPenPoint(location)
      return
    }
    if (findingSimilar) {
      setFindingSimilar(false)
      setSimilar(null)
      findSimilar.mutate({ point: location })
      return
    }
    if (pickingReference) {
      setPickingReference(false)
      const snapped = nearestGridPointOf(gridPoints, location)
      setPickedReference(snapped ? [snapped.x, snapped.y] : location)
      setPickedLabel(snapped?.label ?? null)
      setTab('page')
      setPanelOpen(true)
    }
  })
  const onBox = (box: [number, number, number, number]) => {
    const [l, b, r, t] = box
    const inside = (p: Point | null) => p !== null && l <= p[0] && p[0] <= r && b <= p[1] && p[1] <= t
    if (tool === 'box') {
      const adding = boxAdding
      chooseTool(null)
      if (r - l < 3 && t - b < 3) return
      const ids = stageMembers.filter((m) => inside(middleOf(m))).map((m) => m.id)
      if (!ids.length) return notify.info('No members inside that box')
      if (!adding) {
        setPickedIds(new Set(ids))
        setPickedWidth(null)
        return
      }
      // The member clicked before counts as part of what was picked; the box then toggles.
      const next = new Set(pickedIds)
      if (selected) {
        next.add(selected.id)
        setSelectedId(null) // it lives in the picks now: the box must not bring it back after it was toggled off
      }
      for (const id of ids) {
        if (!next.delete(id)) next.add(id)
      }
      if (!next.size) return clearPicked()
      setPickedIds(next)
      setPickedWidth(null)
      return
    }
    setPlacing(false)
    if (boxRemoving) {
      setBoxRemoving(false)
      const columns = (detailRun?.columns ?? []).filter((c) => inside([c.x, c.y])).length
      const inBox = allMembers.filter((m) => {
        if (!m.label_bbox || m.review_status === 'rejected' || m.review_status === 'unsupported') return false
        if ((m.original as { source?: string } | null)?.source === 'column_symbol') return false
        return inside(middleOf(m))
      }).length
      // Grids the engine drew with a bubble or a line end in the box (those a person added stay).
      const grids = [
        ...new Set(
          (detailRun?.grids ?? [])
            .filter((g) => !g.person)
            .filter((g) => [...g.bubbles, [g.x1, g.y1], [g.x2, g.y2]].some(([x = NaN, y = NaN]) => inside([x, y])))
            .map((g) => g.label),
        ),
      ]
      boxRemoval.reset()
      return setBoxFound({ box, columns, members: inBox, grids, take: { columns: columns > 0, members: inBox > 0, grids: grids.length > 0 } })
    }
    if (drawingArea) {
      setDrawingArea(false)
      return setProposedArea({ area: box })
    }
    setFindingSimilar(false)
    setSimilar(null)
    findSimilar.mutate({ point: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], box })
  }

  // ---- what the tool will draw, following the pointer ----
  // What was drawn so far is a prop; what follows the pointer is worked out inside the stage, so a
  // mouse move does not render this page again.
  const { preview: absentPreview } = absent
  const ghost = useMemo<GhostShape[]>(() => {
    if (!draft) return absentPreview
    return draft.kind === 'beam' ? [{ kind: 'line', a: draft.points[0]!, b: draft.points[1]! }] : [{ kind: 'column', at: draft.points[0]! }]
  }, [draft, absentPreview])
  const ghostAt = useStableCallback((point: Point, scale: number): GhostShape[] => {
    const out: GhostShape[] = []
    if (!tool) return out
    if (tool === 'grid') {
      const near = distanceFromNearest(point, gridDir, pageGrids, rotation, scaleRatio)
      out.push({ kind: 'sheet-line', direction: gridDir, at: point })
      if (near) out.push({ kind: 'label', at: point, text: `${near.text ? `${near.text} from` : 'Near'} ${near.label}` })
    } else if (tool === 'beam' || tool === 'column') {
      const snap = snapAt(point, scale)
      if (tool === 'beam' && beamStart) {
        out.push({ kind: 'line', a: beamStart, b: snap.point }, { kind: 'point', at: beamStart })
      }
      out.push(tool === 'column' ? { kind: 'column', at: snap.point } : { kind: 'point', at: snap.point, snapped: snap.snapped })
      if (snap.snapped) out.push({ kind: 'point', at: snap.point, snapped: true })
    }
    return out
  })
  const draftRefs = useMemo(() => (draft ? draft.points.map((p) => refsAt(p, pageGrids, rotation, scaleRatio)) : []), [draft, pageGrids, rotation, scaleRatio])
  const gridOptions = useMemo(() => gridLabels(pageGrids, rotation), [pageGrids, rotation])

  // ---- keys ----
  const stepBack = useStableCallback(() => {
    if (placing || tool) return chooseTool(null)
    if (thicknessOn) return setThickness(false)
    if (pickedIds.size || bulkEditing) return clearPicked()
    if (draft) return setDraft(null)
    if (editingId) return setEditingId(null)
    if (selectedId) return setSelectedId(null)
    if (shownGrid) setShownGrid(null)
  })

  const pagesNow = siblings.data
  const pageIndex = (pagesNow ?? []).findIndex((p) => p.id === pageId)
  const goToPage = (id: string) => {
    setSelectedId(null)
    setEditingId(null)
    setHoveredId(null)
    setDraft(null)
    cancelPlace()
    clearPicked()
    setThicknessOn(false)
    setPickedReference(null)
    setPickedLabel(null)
    setPenPoint(null) // the line read belongs to this page
    const filter = batchParam ? `?batch=${batchParam}` : sheets === 'all' ? '' : `?sheets=${sheets}`
    navigate(`/projects/${projectId}/pages/${id}${filter}`)
  }
  // The pages that can be stepped through: hidden ones are left out (the open page stays, even if
  // it is hidden), and so are pages of other tabs when it was opened from one.
  const openedFrom = batchParam ? batches.data?.find((b) => b.id === batchParam) : undefined
  const pages = openedFrom
    ? openedFrom.pages.flatMap((id) => (pagesNow ?? []).filter((p) => p.id === id && (p.id === pageId || !p.hidden)))
    : (pagesNow ?? []).filter((p) => p.id === pageId || (!p.hidden && (sheets === 'all' || kindGroup(p) === sheets)))
  const here = pages.findIndex((p) => p.id === pageId)

  const canRunBase = projectCan(project.data, 'project.edit') && (batches.data?.find((b) => b.id === current?.batch)?.can_work ?? true)
  const canRun = canRunBase
  const canAdd = canRun && Boolean(current && isExtracted(current))
  const finalised = project.data?.status === 'finalized'
  const sheetNo = current?.current_run?.sheet_number
  const label = sheetNo ? `${sheetNo}` : `Page ${current?.page_number ?? ''}`
  const scope = useScopeDialog(projectId, new Map([[pageId, label]]))

  useWindowKeydown((event) => {
    if (event.defaultPrevented) return
    const target = event.target instanceof HTMLElement ? event.target : null
    const typing = target !== null && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)
    const dialog = Boolean(document.querySelector('[role="dialog"]'))
    if (event.key === 'Escape') {
      if (typing || dialog) return
      return stepBack()
    }
    if (typing || dialog || event.ctrlKey || event.metaKey || event.altKey) return
    const key = event.key.toLowerCase()
    const edit = canRun && Boolean(current?.current_run)
    if (key === 'n') (teklaColours ? showNextOfColour : nextLook)()
    else if ((event.key === 'Delete' || event.key === 'Backspace') && selected && edit) deleteMembers.mutate([selected])
    else if (key === 'f') setFitNonce((n) => n + 1)
    else if (key === '[' && pageIndex > 0 && here > 0) goToPage(pages[here - 1]!.id)
    else if (key === ']' && here >= 0 && here < pages.length - 1) goToPage(pages[here + 1]!.id)
    else if (key === 'p') setPanelOpen((o) => !o)
    else if (key === 't' && edit) setThickness(!thicknessOn)
    else if (key === 'b' && edit) chooseTool(tool === 'beam' ? null : 'beam')
    else if (key === 'c' && edit) chooseTool(tool === 'column' ? null : 'column')
    else if (key === 's' && edit) chooseTool(tool === 'box' ? null : 'box', event.shiftKey)
    else if (key === 'g' && gridsEditable) chooseTool(tool === 'grid' ? null : 'grid')
    else if ((key === 'v' || key === 'h') && tool === 'grid') setGridDir(key === 'v' ? 'vertical' : 'horizontal')
    else if (event.key === '?') setShowKeys(true)
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      // ↑ / ↓ move the highlight to the member below / above in the list, as a click on its row would
      const listed = panelOpen && tab === 'members' && memberFilter !== 'rejected' && !bulkEditing && !draft && !(selected && editingId === selected.id)
      if (!listed || !selectedId) return
      const ids = allMembers.filter((m) => memberShown(m, memberFilter, memberQuery)).map((m) => m.id)
      const id = ids.includes(selectedId) ? stepId(ids, selectedId, event.key === 'ArrowDown' ? 1 : -1) : null
      if (!id) return
      const fromList = target?.closest('.members-list') != null // keyboard focus follows the highlight
      selectFromList(id)
      if (fromList) document.querySelector<HTMLElement>(`.members-list [data-member-id="${id}"] .mrow__main`)?.focus({ preventScroll: true })
    } else return
    event.preventDefault()
  })

  const error = project.error ?? (page.isPlaceholderData ? null : page.error) ?? drawingSet.error
  if (error) {
    const notFound = toApiError(error).status === 404
    return notFound ? (
      <div className="state state--empty">
        <h1 className="state__title">Page not found</h1>
        <p>It does not exist, was removed, or you are not a member of this project.</p>
        <Link to={`/projects/${projectId}`}>Back to the project</Link>
      </div>
    ) : (
      <ErrorState title="Could not open the page" error={error} />
    )
  }
  if (!project.data || !drawingSet.data || !current) return <LoadingState label="Opening page…" />

  const backTo = openedFrom ? `/projects/${projectId}/batches/${openedFrom.id}` : `/projects/${projectId}${sheets === 'all' ? '' : `?tab=${sheets}`}`
  // Grids whose spacing a printed dimension gives: confirmed, drawn as before (team, 10 Dec 2026).
  const printedGrids = new Set((detailRun?.grid_spacings ?? []).filter((s) => s.agrees === true).flatMap((s) => s.grids))
  const sheetName = current.sheet_name || current.current_run?.sheet_title || ''
  const primaryGrids = new Set((detailRun?.grids ?? []).filter((g) => !g.secondary).map((g) => g.label)).size

  // What the drawing shows beyond grids, beams and columns: kept in one "Show" menu.
  const showOptions = [
    ...(liveMembers.length > 0 ? [{ label: 'Labels', checked: showLabels, onChange: setShowLabels }] : []),
    ...(detailRun?.dimension_lines?.length
      ? [
          {
            label: `Dimension lines (${detailRun.dimension_lines.length})`,
            checked: showDimensionLines,
            onChange: setShowDimensionLines,
            title: 'Lines at the ends of dimensions printed from a grid line. Shown only: they change no lengths.',
          },
        ]
      : []),
    ...(current.current_run && isPlanPage && liveMembers.length > 0
      ? [{ label: 'Tekla colours', checked: showTeklaColours, onChange: setShowTeklaColours, title: "Colour each member as Push to Tekla classes it, in the old Wireframer's colours" }]
      : []),
  ]

  // ---- the hint over the drawing, and the legend ----
  const movable = canRun && selected && selected.geometry.length === 2 && !isColumnMember(selected)
  const hint = toolHint({
    tool,
    boxAdding,
    beamStart: Boolean(beamStart),
    gridDir,
    onGridDir: setGridDir,
    gridPick,
    pickingPen,
    boxRemoving,
    drawingArea,
    findingSimilar,
    pickingReference,
    hasGridPoints: Boolean(gridPoints?.length),
    thicknessOn,
    thicknessLoading: thickness.isPending,
    movable: Boolean(movable) && showLabels,
  })
  const legend = <ViewerLegend hasExtracted={liveMembers.length > 0 || Boolean(detailRun?.columns?.length)} hasMembers={liveMembers.length > 0} teklaColours={teklaColours} />

  // ---- the panel: members, grids, page ----
  const detailNode: ReactNode = bulkEditing ? (
    <BulkEditCard
      pageId={pageId}
      members={editablePicks}
      kind={memberFilter === 'beam' || memberFilter === 'column' ? memberFilter : null}
      onSaved={(saved) => {
        saveMembers(saved)
        notify.success(`${saved.length} member${saved.length === 1 ? '' : 's'} saved`)
        // The other kind (or what the search hid) stays picked for its own turn.
        const left = new Set(pickedIds)
        for (const m of saved) left.delete(m.id)
        if (left.size) {
          setPickedIds(left)
          setPickedWidth(null)
          setBulkEditing(false)
        } else clearPicked()
      }}
      onClose={() => setBulkEditing(false)}
    />
  ) : draft ? (
    <NewMemberCard
      key={draft.points.map((p) => p.join(',')).join(';')}
      pageId={pageId}
      kind={draft.kind}
      points={draft.points}
      refs={draftRefs}
      onAdded={(member) => {
        cache.append(member)
        refreshAbsentGrids()
        history.record(addedStep(member))
        setDraft(null)
        setSelectedId(member.id)
        setFocus((f) => ({ memberId: member.id, nonce: (f?.nonce ?? 0) + 1 }))
        notify.success('Member added')
      }}
      onCancel={() => setDraft(null)}
    />
  ) : selected && editingId === selected.id ? (
    <MemberEditor
      key={`${selected.id}:${formNonce}`}
      member={selected}
      index={liveMembers.indexOf(selected) + 1}
      canEdit={canRun}
      locked={false}
      grids={detailRun && !detailRun.scale_ratio ? undefined : gridOptions}
      thickness={thicknessOn ? widthOf(selected.id) : null}
      onPickThickness={pickThickness}
      onSaved={(saved) => saveMembers([saved])}
      onDeleted={(saved) => {
        saveMembers([saved])
        setEditingId(null)
        setSelectedId(null)
        notify.success('Member deleted', 'Undo with Ctrl+Z')
      }}
      onStale={() => void cache.refetch()}
      onClose={() => setEditingId(null)}
    />
  ) : undefined
  // A member of a page in the ABM: its entry there, and its place in the 3D model.
  const memberLinks =
    detailNode && selected && editingId === selected.id && current.status === 'added' && !draft && !bulkEditing ? (
      <p className="button-row button-row--tight">
        <Link to={`/projects/${projectId}/abm?member=${selected.id}`}>Show in ABM</Link>
        <Link to={`/projects/${projectId}/wireframe?member=${selected.id}`}>Show in 3D</Link>
      </p>
    ) : null

  const toolsMenu: MoreMenuItem[] = [
    ...(canRun && current.current_run ? [{ label: 'Pens: read the pen of a line', icon: 'thickness' as const, onSelect: () => (pickingPen ? cancelPlace() : beginPlacing('pen')) }] : []),
    ...(canRun && current.current_run ? [{ label: 'Remove in box: false finds', icon: 'boxSelect' as const, onSelect: () => (boxRemoving ? cancelPlace() : beginPlacing('box-remove')) }] : []),
    ...(gridsEditable ? [{ label: 'Upload grids…', icon: 'upload' as const, onSelect: () => setGridFileOpen(true) }] : []),
    ...(gridsEditable ? [{ label: 'Use grid distances on all pages', icon: 'rerun' as const, disabled: carryDistances.isPending, onSelect: () => carryDistances.mutate() }] : []),
    ...(SHOW_FIND_SIMILAR && canRun && current.current_run ? [{ label: 'Find similar columns', icon: 'column' as const, onSelect: () => beginPlacing('similar') }] : []),
  ]

  const notes = (
    <>
      {detail?.current_run?.summary?.grids_changed && (
        <button
          type="button"
          className="status-badge status-badge--warning"
          title="The grids are exported where you set them. Columns at grid crossings and member ends follow them when the page runs again: run it again once you have finished with the grids."
          onClick={() => (setTab('page'), setPanelOpen(true))}
        >
          Grids changed · run again
        </button>
      )}
      {lastRemoved?.pageId === pageId && canRun && (
        <Button loading={findLike.isPending} title="Find the columns on this page drawn like the one you removed" onClick={() => findLike.mutate(lastRemoved.point)}>
          Remove all like this
        </Button>
      )}
      {showTeklaColours && tekla.isFetching && !tekla.data && (
        <span className="muted" role="status">
          Working out the colours…
        </span>
      )}
      {showTeklaColours && tekla.error && (
        <span className="muted" role="status">
          Colours not available: {toApiError(tekla.error).message}
        </span>
      )}
      {findSimilar.error && (
        <span className="field__error" role="alert">
          {toApiError(findSimilar.error).message}
        </span>
      )}
      {similar && !setSearch.job && (
        <span className="similar-result" role="status">
          {similar.result.added ? `${similar.result.added} column${similar.result.added === 1 ? '' : 's'} added on this page.` : 'No new columns: those found are already columns.'}{' '}
          <Button loading={setSearch.starting} onClick={() => setSearch.start(similar.point)}>
            Also on every plan of this set
          </Button>
          <Button aria-label="Dismiss" onClick={() => setSimilar(null)}>
            ×
          </Button>
        </span>
      )}
      {setSearch.startError && (
        <span className="field__error" role="alert">
          {setSearch.startError.message}
        </span>
      )}
      {setSearch.job && (
        <SetSimilarSearchStatus
          job={setSearch.job}
          onDismiss={() => {
            setSearch.dismiss()
            setSimilar(null)
          }}
        />
      )}
      {runLoading && (
        <span className="muted" role="status">
          Loading the drawing overlays…
        </span>
      )}
    </>
  )

  const peekMember = hoveredId && peekAt && !tool && !placing ? stageMembers.find((m) => m.id === hoveredId) : undefined
  const peekGrid =
    gridPeek && gridPeek.label === hoverGrid && !peekMember && !tool && !placing ? gridHint(gridPeek.label, { grids: pageGrids, rotation, scaleRatio, axes: exportedAxes }) : null

  return (
    <div className="viewer ws" data-panel={panelOpen ? 'open' : 'closed'}>
      <ViewerTopBar
        backTo={backTo}
        crumbs={[
          { label: 'Projects', to: '/projects' },
          { label: project.data.name, to: backTo },
          ...(openedFrom ? [{ label: openedFrom.name, to: backTo }] : []),
        ]}
        title={
          <>
            Page {current.page_number} <span className="muted">of {drawingSet.data.page_count}</span>
            {sheetName && <span className="crumbs__sheet"> · {[sheetNo, sheetName].filter(Boolean).join(' ')}</span>}
          </>
        }
        lookCount={lookCount}
        onNextLook={nextLook}
        thicknessOn={thicknessOn}
        onThickness={setThickness}
        canEdit={canRun && Boolean(current.current_run)}
        tool={tool}
        onTool={chooseTool}
        undo={gridsEditable ? { label: history.undoLabel ?? undefined, busy: history.undoing, onClick: history.undo } : null}
        redo={gridsEditable ? { label: history.redoLabel ?? undefined, busy: history.redoing, onClick: history.redo } : null}
        run={<RunButton page={current} canRun={canRun} />}
        modelTo={`/projects/${projectId}/wireframe`}
        canPush={canAdd}
        onAsk={(kind) => scope.ask(kind, { page: { id: pageId, label } })}
        tools={toolsMenu}
        onKeys={() => setShowKeys(true)}
        panelOpen={panelOpen}
        onPanel={() => setPanelOpen((o) => !o)}
      />
      <div className="ws-notes">{notes}</div>
      <div className="ws-body">
        <div className="stage-col">
          <StageHint>{hint}</StageHint>
          <DrawingStage
            widthPt={current.width_pt ?? 0}
            heightPt={current.height_pt ?? 0}
            rotation={current.rotation}
            pdfState={pdf}
            download={download}
            previewUrl={previewUrl}
            pageNumber={current.page_number}
            docPage={1}
            label={`Drawing: page ${current.page_number} of ${drawingSet.data.original_filename}`}
            members={stageMembers}
            showLabels={showLabels}
            teklaColours={teklaColours}
            selectedId={selectedId}
            hoveredId={hoveredId}
            pickedIds={pickedIds}
            litIds={absent.lit}
            onMoveEnd={canRun && !tool ? (member, geometry) => moveEnd.mutate({ member, geometry }) : undefined}
            savingEnd={moveEnd.isPending ? { id: moveEnd.variables.member.id, geometry: moveEnd.variables.geometry } : null}
            scaleRatio={scaleRatio}
            gridAxes={exportedAxes}
            focus={focus}
            onSelect={selectFromDrawing}
            onOpenMember={openFromDrawing}
            onHover={onMemberHover}
            placing={placing}
            onPlace={place}
            ghost={ghost}
            ghostAt={tool ? ghostAt : undefined}
            boxing={findingSimilar || drawingArea || boxRemoving || tool === 'box'}
            onBox={onBox}
            onCancelPlace={cancelPlace}
            area={(current.area as AreaBox | null | undefined) ?? null}
            columns={showColumns ? (detailRun?.columns ?? undefined) : undefined}
            onColumnClick={canRun ? setRemovingColumn : undefined}
            onGridClick={detail && !gridDialog ? (gridLabel: string) => selectGridFromDrawing(gridLabel) : undefined}
            grids={detailRun?.grids ?? undefined}
            printedGrids={printedGrids}
            dimensionLines={detailRun?.dimension_lines}
            showGrids={showGrids}
            highlightGrid={shownLabel}
            hoverGrid={hoverGrid}
            onGridHover={onGridHoverOnDrawing}
            zoomTo={oldHere?.zoom ?? (shownGrid?.pageId === pageId ? gridZoom : null)}
            showDimensionLines={showDimensionLines}
            highlightLine={penLine}
            marker={
              oldHere
                ? { point: oldHere.point, label: oldHere.label }
                : pickedReference || current.reference_point
                  ? { point: (pickedReference ?? current.reference_point) as Point, label: (pickedReference ? pickedLabel : null) || current.reference_label || 'Reference' }
                  : null
            }
            fitNonce={fitNonce}
            statusBar={(zoom) => (
              <ViewerStatusBar
                legend={legend}
                bulk={
                  pickedIds.size > 0
                    ? {
                        text: `${pickedIds.size} picked${pickedWidth !== null ? ` · thickness ${Number(pickedWidth.toFixed(2))}` : ''}${editablePicks.length < pickedIds.size ? ` · ${editablePicks.length} shown` : ''}`,
                        onEdit: canRun ? () => (setBulkEditing(true), setEditingId(null), setDraft(null), setTab('members'), setPanelOpen(true)) : undefined,
                        editDisabled: editablePicks.length === 0,
                        onDelete: canRun ? () => deleteMembers.mutate(liveMembers.filter((m) => pickedIds.has(m.id))) : undefined,
                        onClear: clearPicked,
                      }
                    : null
                }
                pages={pages.map<PagerPage>((p) => ({ id: p.id, label: pagerLabel(p), note: pagerNote(p) }))}
                pageId={pageId}
                onGo={goToPage}
                show={{ grids: showGrids, beams: showBeams, columns: showColumns }}
                columnCount={detailRun?.columns?.length || null}
                columnsTitle={detailRun?.columns?.length ? columnBreakdown(detailRun.columns) : undefined}
                onShow={(key, on) => (key === 'grids' ? setShowGrids(on) : key === 'beams' ? setShowBeams(on) : setShowColumns(on))}
                showOptions={showOptions}
                zoom={zoom}
              />
            )}
          />
          {!current.current_run && (
            <p className="stage__notice" role="status">
              This page has not been processed yet.{' '}
              {canRun ? 'Choose “Run extraction” on its card, or the run button above.' : finalised ? 'The project is finalised: reopen it on the project page to run pages.' : ''}
            </p>
          )}
        </div>

        {panelOpen && (
          <aside className="ws-panel" aria-label="Side panel">
            <PanelTabs
              label="Page tools"
              panelId="viewer-panel"
              value={tab}
              onChange={setTab}
              tabs={[
                { key: 'members', label: 'Members', count: liveMembers.length },
                { key: 'grids', label: 'Grids', count: primaryGrids },
                { key: 'page', label: 'Page' },
              ]}
            >
              {tab === 'members' && (
                <MembersPanel
                  members={allMembers}
                  loading={Boolean(runId) && members.isPending}
                  error={runId && members.isError ? members.error : null}
                  onRetry={() => void members.refetch()}
                  filter={memberFilter}
                  onFilter={setMemberFilter}
                  query={memberQuery}
                  onQuery={setMemberQuery}
                  selectedId={selectedId}
                  hoveredId={hoveredId}
                  pickedIds={pickedIds}
                  onSelect={(id) => (selectedId === id && editingId !== id ? setSelectedId(null) : selectFromList(id))}
                  onOpen={(id) => openMember(id, true)}
                  onHover={setHoveredId}
                  onBringBack={canRun && current.current_run ? (m) => bringBack.mutate(m) : undefined}
                  bringingBackId={bringBack.isPending ? bringBack.variables.id : null}
                  header={teklaColours ? <ColourFilter counts={colourCountsShown} active={activeColour} onPick={setColourFilter} onNext={showNextOfColour} /> : undefined}
                  detail={
                    detailNode ? (
                      <>
                        {detailNode}
                        {memberLinks}
                      </>
                    ) : undefined
                  }
                  empty={
                    current.current_run ? (
                      <p className="muted">No members found on this page.</p>
                    ) : (
                      <p className="muted">{canRun ? 'Run extraction on this page to read its members.' : 'This page has not been run yet.'}</p>
                    )
                  }
                />
              )}
              {tab === 'grids' && (
                <GridsPanel
                  key={current.id}
                  hasRun={Boolean(current.current_run)}
                  exportable={isPlanPage}
                  runLoading={runLoading}
                  runGrids={detailRun?.grids}
                  printed={detailRun?.grid_spacings}
                  exported={tekla}
                  selected={shownLabel}
                  hover={hoverGrid}
                  // not while the grid form is open: a second form would swap it and lose the typing
                  canEdit={gridsEditable && !gridDialog}
                  adding={tool === 'grid'}
                  scale={
                    <ScalePanel
                      run={current.current_run ? detailRun : null}
                      page={detail}
                      project={project.data}
                      canEdit={canRun}
                    />
                  }
                  absent={<AbsentGrids absent={absent} canEdit={gridsEditable} onHoverMember={setHoveredId} />}
                  onSelect={showGridFromList}
                  onHover={setHoverGrid}
                  onEdit={editGridFromList}
                  onDelete={(gridLabel) => editGridFromList(gridLabel, undefined, true)}
                  onAdd={() => chooseTool(tool === 'grid' ? null : 'grid')}
                />
              )}
              {tab === 'page' && (
                <PageTab
                  key={current.id}
                  projectId={projectId}
                  openLevel={searchParams.get('tab') === 'level'}
                  project={project.data}
                  finalised={finalised}
                  page={current}
                  run={detailRun}
                  runLoading={runLoading}
                  canRun={canRun}
                  members={allMembers}
                  issues={issues.data ?? []}
                  issuesLoading={Boolean(runId) && issues.isPending}
                  onShowChange={(id) => {
                    setOldShown(null)
                    setTab('members')
                    selectFromList(id)
                  }}
                  onShowFlag={(id) => {
                    setTab('members')
                    setMemberFilter('all')
                    selectFromList(id)
                  }}
                  onShowOld={showOld}
                  level={{
                    picked: pickedReference,
                    pickedLabel,
                    gridPoints,
                    onPick: () => beginPlacing('reference'),
                    onChoose: (point) => {
                      setPickedReference([point.x, point.y])
                      setPickedLabel(point.label)
                    },
                    onPickedSaved: () => {
                      setPickedReference(null)
                      setPickedLabel(null)
                    },
                  }}
                  area={{ drawing: drawingArea, onDraw: () => (drawingArea ? cancelPlace() : beginPlacing('area')), proposed: proposedArea, onPropose: setProposedArea }}
                />
              )}
            </PanelTabs>
          </aside>
        )}
      </div>

      {peekMember && peekAt && (
        <div className="float peek" role="tooltip" style={{ left: Math.min(peekAt.x + 16, window.innerWidth - 280), top: peekAt.y + 16 }}>
          <b>
            {peekMember.designation || 'No section'}
            {peekMember.mark ? ` · ${peekMember.mark}` : ''}
          </b>
          {(memberRef(peekMember) || peekMember.length_display) && (
            <span className="muted">{[memberRef(peekMember), peekMember.length_display].filter(Boolean).join(' · ')}</span>
          )}
          {peekMember.needs_look && <span className="peek__look">{peekMember.look_reasons.map((r) => r.message).join(' ') || 'Needs a look'}</span>}
        </div>
      )}

      {peekGrid && gridPeek && (
        <div className="float peek" role="tooltip" style={{ left: Math.min(gridPeek.x + 16, window.innerWidth - 280), top: gridPeek.y + 16 }}>
          <b>{peekGrid.title}</b>
          <span className="muted">{peekGrid.detail}</span>
          {peekGrid.note && <span className="muted">{peekGrid.note}</span>}
        </div>
      )}

      {openedFrom || sheets !== 'all' ? (
        <p className="ws-filter-note visually-hidden">
          {openedFrom ? `${openedFrom.name} only` : `${groupLabel(sheets)} only`}{' '}
          <button type="button" className="link-button" onClick={() => navigate(`/projects/${projectId}/pages/${pageId}`, { replace: true })}>
            Show all pages
          </button>
        </p>
      ) : null}

      {scope.dialog}
      {showKeys && <ShortcutsDialog onClose={() => setShowKeys(false)} />}

      <ConfirmDialog
        open={removingColumn !== null}
        title="Remove this column?"
        confirmLabel="Remove column"
        pending={columnRemoval.isPending}
        error={columnRemoval.error ? toApiError(columnRemoval.error).message : null}
        onConfirm={() => removingColumn && columnRemoval.mutate([removingColumn.x, removingColumn.y])}
        onCancel={() => {
          setRemovingColumn(null)
          columnRemoval.reset()
        }}
      >
        <p>
          Steelo found a column here that isn’t one. It is taken off this page and stays off when the page runs again; if it has an ABM entry, that entry is deleted. Undo brings it back.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={boxFound !== null}
        title="Remove what is in this box?"
        confirmLabel="Remove"
        pending={boxRemoval.isPending}
        error={boxRemoval.error ? toApiError(boxRemoval.error).message : null}
        onConfirm={() => {
          if (boxFound && (boxFound.take.columns || boxFound.take.members || boxFound.take.grids)) boxRemoval.mutate({ box: boxFound.box, take: boxFound.take })
        }}
        onCancel={() => setBoxFound(null)}
      >
        {boxFound && (
          <>
            <label className="checkbox">
              <input type="checkbox" disabled={!boxFound.columns} checked={boxFound.take.columns} onChange={(e) => setBoxFound({ ...boxFound, take: { ...boxFound.take, columns: e.target.checked } })} /> {boxFound.columns} column
              {boxFound.columns === 1 ? '' : 's'}
            </label>
            <label className="checkbox">
              <input type="checkbox" disabled={!boxFound.members} checked={boxFound.take.members} onChange={(e) => setBoxFound({ ...boxFound, take: { ...boxFound.take, members: e.target.checked } })} /> {boxFound.members} member
              {boxFound.members === 1 ? '' : 's'}
            </label>
            <label className="checkbox">
              <input type="checkbox" disabled={!boxFound.grids.length} checked={boxFound.take.grids} onChange={(e) => setBoxFound({ ...boxFound, take: { ...boxFound.take, grids: e.target.checked } })} /> {boxFound.grids.length} grid
              {boxFound.grids.length === 1 ? '' : 's'}
              {boxFound.grids.length > 0 && ` (${boxFound.grids.join(', ')})`}
            </label>
            <p className="muted">
              Columns are taken off this page and stay off when it runs again; members are deleted; grids are deleted (every grid of that name on the page), as Delete does. Members you edited or added, and grids you added, are kept. Undo
              brings it all back.
            </p>
          </>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={likeFound !== null}
        title={likeFound?.length ? `Remove ${likeFound.length} columns drawn like this?` : 'No other column is drawn like it'}
        confirmLabel={likeFound?.length ? `Remove ${likeFound.length} columns` : 'OK'}
        pending={removeAllLike.isPending}
        error={removeAllLike.error ? toApiError(removeAllLike.error).message : null}
        onConfirm={() => (likeFound?.length && lastRemoved ? removeAllLike.mutate(lastRemoved.point) : setLikeFound(null))}
        onCancel={() => setLikeFound(null)}
      >
        <p>
          {likeFound?.length
            ? 'Columns on this page whose drawing matches the one you removed, closely. Each is removed as you would one by one: it stays off when the page runs again, and Undo brings them all back.'
            : 'Steelo compares the drawing round each column with the one you removed; none on this page matches it closely.'}
        </p>
      </ConfirmDialog>

      {penPoint && project.data && <PickedPenDialog project={project.data} pageId={pageId} point={penPoint} onSend={() => setPenSent(true)} onClose={() => setPenPoint(null)} />}
      {gridFileOpen && detail && (
        <GridFileDialog
          page={detail}
          onSaved={(before, message) => {
            setGridFileOpen(false)
            afterGridSaved(before, message)
          }}
          onClose={() => setGridFileOpen(false)}
        />
      )}
      {gridDialog && detail && (
        <GridDialog
          page={detail}
          grids={detailRun?.grids ?? []}
          point={gridDialog.point}
          editing={gridDialog.editing}
          line={gridDialog.line}
          form={gridDialog.form}
          startWithDelete={gridDialog.deleting}
          onForm={(form) => setGridDialog((d) => d && { ...d, form })}
          hidden={gridPick === 'slope'}
          onPickSlope={() => {
            setGridPick('slope')
            setPlacing(true)
          }}
          onSaved={afterGridSaved}
          onClose={() => setGridDialog(null)}
        />
      )}
    </div>
  )
}

