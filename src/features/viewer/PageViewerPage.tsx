import * as Menu from '@radix-ui/react-dropdown-menu'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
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
import { GridDialog } from './GridDialog'
import { GridFileDialog } from './GridFileDialog'
import { BLANK_GRID_FORM, initialForm, presetDistance, slopeBetween, type GridForm } from './gridForm'
import type { GridPreset } from './exportedGrids'
import { editMember, type MemberChanges, listPageIssues, listPageMembers } from '../../api/members'
import { getProject } from '../../api/projects'
import type { ColumnSymbol, DrawingPageListItem, ExtractedMember, GridLine, RunChangeMember } from '../../api/types'
import { getPageTekla } from '../../api/wireframe'
import { ErrorState, LoadingState } from '../../components/feedback/States'
import { notify } from '../../components/feedback/toastStore'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { StatusBadge } from '../../components/ui/StatusBadge'
import { batchesQuery } from '../drawings/queries'
import { usePageRun } from '../drawings/usePageRun'
import { isActiveJob, PAGE_STATUS } from '../drawings/status'
import { groupLabel, kindGroup, tabFromParam } from '../drawings/sheets'
import { usePagePreview } from './usePagePreview'
import { ProjectLockedNotice } from '../finalize/ProjectLockedNotice'
import { lineOf, penAtQuery } from '../projects/penAt'
import { PickedPenDialog } from '../projects/ProjectPens'
import { projectCan } from '../projects/useProjectPermissions'
import { AddMemberForm, type PickKind } from '../review/AddMemberForm'
import { BulkReviewBar } from '../review/BulkReviewBar'
import { MemberEditor } from '../review/MemberEditor'
import { ENDS_PICKED, LABEL_BOXED, type MemberPick, pickedEnds } from '../review/memberPick'
import type { Point } from './snapEnd'
import type { Box } from './DrawingStage'
import { ReviewBar } from '../review/ReviewBar'
import { RunChanges } from '../review/RunChanges'
import { MEMBER_CHANGE, useMemberCache } from '../review/useMemberCache'
import { invalidateGridOutputs } from '../wireframe/gridQueries'
import { DrawingStage, type FocusRequest, type ZoomRequest } from './DrawingStage'
import { columnBreakdown } from './columnSymbols'
import { gridsBox, nearestGridPoint } from './grids'
import { memberKind, MEMBER_KINDS, type MemberKind } from './memberAppearance'
import { membersInBox } from './membersInBox'
import { PageAreaControls, type AreaBox } from './PageAreaControls'
import { ShowMenu, type ShowOption } from './ShowMenu'
import { TeklaExport } from './TeklaExport'
import { TeklaLegend } from './TeklaLegend'
import { colourCounts, nextId, teklaColour, type TeklaClasses, type TeklaColour } from './teklaColours'
import { ColourFilter } from './ColourFilter'
import { addedStep, memberStep, type BoxTake } from './pageHistory'
import { PageStrip } from './PageStrip'
import { FlagsPanel } from './panels/FlagsPanel'
import { GridsPanel } from './panels/GridsPanel'
import { LevelPanel } from './panels/LevelPanel'
import { PagePanel } from './panels/PagePanel'
import { QuantitiesPanel } from './panels/QuantitiesPanel'
import { ScalePanel } from './panels/ScalePanel'
import { SetSimilarSearchStatus } from './SetSimilarSearchStatus'
import { useSetSimilarSearch } from './useSetSimilarSearch'
import { usePageHistory } from './usePageHistory'
import { usePagePdf } from './usePagePdf'
import { ModelPanel } from './panels/ModelPanel'
import { ViewerRail, type ViewerTab } from './ViewerRail'

/** Find similar is hidden for now (16 Nov 2026): its results were not good enough. Set to true to
 * bring the button back; the code behind it is kept. */
const SHOW_FIND_SIMILAR = false

const POLL_MS = 2000
const ALL = 'ALL'
/** No member ticked. One shared set, so the memoised drawing overlay is not redrawn for nothing. */
const NO_IDS: ReadonlySet<string> = new Set()

const STRIP_KEY = 'steelo.viewer.page-strip'

function readStrip(): boolean {
  try {
    return localStorage.getItem(STRIP_KEY) === '1'
  } catch {
    return false
  }
}

export function PageViewerPage() {
  const { projectId = '', pageId = '' } = useParams()
  const navigate = useNavigate()
  // ?member=<id>: open with that member selected and in view (links from the ABM).
  const [searchParams] = useSearchParams()
  const linkedMember = searchParams.get('member')
  // ?sheets=plan: opened from that tab of the project page: the strip and Previous / Next go
  // through that tab's pages only (until "Show all pages").
  const sheets = tabFromParam(searchParams.get('sheets'))
  // ?batch=<id>: opened from a batch's page: the strip and Previous / Next go through that
  // batch's pages, in its order, and Close goes back to it.
  const batchParam = searchParams.get('batch')
  const [download, setDownload] = useState<{ loaded: number; total?: number } | null>(null)

  // Workspace state: shared by the drawing, the panels and the toolbar.
  const [tab, setTab] = useState<ViewerTab>(() => (searchParams.get('tab') === 'level' ? 'level' : 'quantities'))
  const [panelOpen, setPanelOpen] = useState(true)
  // The page strip is closed until asked for (the drawing gets its width); the choice is remembered.
  const [stripOpen, setStripOpenState] = useState(readStrip)
  const setStripOpen = useCallback((next: boolean | ((open: boolean) => boolean)) => {
    setStripOpenState((was) => {
      const open = typeof next === 'function' ? next(was) : next
      try {
        localStorage.setItem(STRIP_KEY, open ? '1' : '0')
      } catch {
        // storage unavailable: the choice lasts this visit
      }
      return open
    })
  }, [])
  // Full drawing: the app menu, the panel and the page strip out of the way (UX review).
  const [full, setFull] = useState(false)
  const [family, setFamily] = useState<string>(ALL)
  const [showLabels, setShowLabels] = useState(true)
  const [showGrids, setShowGrids] = useState(true)
  // The detailers' checking colours, as Push to Tekla classes the members: off until asked.
  const [showTeklaColours, setShowTeklaColours] = useState(false)
  // Review by colour: only one colour's members in the list and on the drawing.
  const [colourFilter, setColourFilter] = useState<TeklaColour | null>(null)
  // Reference lines from printed dimensions: off until a person asks (a plan can have twenty).
  const [showDimensionLines, setShowDimensionLines] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(linkedMember)
  const [editingId, setEditingId] = useState<string | null>(linkedMember)
  // Goes up when a member changes outside the edit form, which is then remade: saving the old form
  // would put its old values back
  const [formNonce, setFormNonce] = useState(0)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [focus, setFocus] = useState<FocusRequest | null>(() => (linkedMember ? { memberId: linkedMember, nonce: 1 } : null))
  // Adding a missed member: null = not adding; a location (a column), line or box null = not picked yet.
  const [adding, setAdding] = useState<{ kind: PickKind; location: [number, number] | null; line: [Point, Point] | null; box: Box | null } | null>(null)
  const [placing, setPlacing] = useState(false)
  // Two ends or a label box being picked: for the add form, or for the member open in the editor.
  const [memberPick, setMemberPick] = useState<MemberPick | null>(null)
  // Picking the reference grid point (Level panel) uses the same click-on-drawing mode.
  const [pickingReference, setPickingReference] = useState(false)
  const [pickedReference, setPickedReference] = useState<[number, number] | null>(null)
  // The grid intersection the picked point snapped to (its label fills in the Level form).
  const [pickedLabel, setPickedLabel] = useState<string | null>(null)
  // Find similar: a click on a column symbol Steelo missed; its likes become columns.
  const [findingSimilar, setFindingSimilar] = useState(false)
  // Drawing the box of the part of the sheet to count (the page's area).
  const [drawingArea, setDrawingArea] = useState(false)
  const [proposedArea, setProposedArea] = useState<{ area: AreaBox | null } | null>(null)
  // Remove in box: a box dragged round false finds; what is in it, to confirm.
  const [boxRemoving, setBoxRemoving] = useState(false)
  // Choose in box: a box dragged round members ticks them in the list, for a bulk change.
  const [choosingInBox, setChoosingInBox] = useState(false)
  // The ticked members, kept for the page they were ticked on (the Quantities list and the box both tick).
  const [tickedOn, setTickedOn] = useState<{ pageId: string; ids: ReadonlySet<string> }>({ pageId, ids: NO_IDS })
  const ticked = tickedOn.pageId === pageId ? tickedOn.ids : NO_IDS
  const tick = useCallback(
    (ids: string[], on: boolean) =>
      setTickedOn((current) => {
        const next = new Set(current.pageId === pageId ? current.ids : NO_IDS)
        for (const id of ids) {
          if (on) next.add(id)
          else next.delete(id)
        }
        return { pageId, ids: next }
      }),
    [pageId],
  )
  const [boxFound, setBoxFound] = useState<{
    box: [number, number, number, number]
    columns: number
    members: number
    grids: string[]
    take: BoxTake
  } | null>(null)
  // Picking a pen: the next click on the drawing reads the pen of the line there.
  const [pickingPen, setPickingPen] = useState(false)
  // Add grids (the old Wireframer's): 'point' = the next click opens the grid dialog there;
  // 'slope' = the next click is the second point of a diagonal's slope.
  const [gridPick, setGridPick] = useState<'point' | 'slope' | null>(null)
  // Upload grids: a grids file exported from Tekla gives the page's grids its distances.
  const [gridFileOpen, setGridFileOpen] = useState(false)
  const [gridDialog, setGridDialog] = useState<{ point: [number, number]; editing: string | null; line?: LineEnds; form: GridForm } | null>(null)
  // The grid pressed in the Grids tab: marked on the drawing, which zooms to it. Tied to its page.
  const [shownGrid, setShownGrid] = useState<{ pageId: string; label: string } | null>(null)
  const [gridZoom, setGridZoom] = useState<ZoomRequest | null>(null)
  // A member of the previous run pressed in "Changes since the last run": where it was.
  const [oldShown, setOldShown] = useState<{ pageId: string; point: [number, number]; label: string; zoom: ZoomRequest } | null>(null)
  const showOld = useCallback((m: RunChangeMember, label: string) => {
    const points = [...(m.geometry ?? []), ...(m.label_bbox ? [m.label_bbox.slice(0, 2), m.label_bbox.slice(2, 4)] : [])] as number[][]
    if (!points.length) return
    const xs = points.map((p) => p[0]!)
    const ys = points.map((p) => p[1]!)
    const box: [number, number, number, number] = [Math.min(...xs) - 150, Math.min(...ys) - 150, Math.max(...xs) + 150, Math.max(...ys) + 150]
    const point: [number, number] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]
    setSelectedId(null)
    setOldShown((o) => ({ pageId, point, label, zoom: { box, nonce: (o?.zoom.nonce ?? 0) + 1 } }))
  }, [pageId])
  const oldHere = oldShown && oldShown.pageId === pageId ? oldShown : null
  const [penPoint, setPenPoint] = useState<[number, number] | null>(null)
  // The pen picked was sent (saved): its line is no longer highlighted.
  const [penSent, setPenSent] = useState(false)
  // The pen dialog's own request (same key): the line read is highlighted while it is decided on.
  const penAt = useQuery({ ...penAtQuery(pageId, penPoint ?? [0, 0]), enabled: penPoint !== null })
  const penLine = penPoint && !penSent ? lineOf(penAt.data) : null
  // A column a person is removing (found wrongly), and the last one removed (for Remove all like this).
  const [removingColumn, setRemovingColumn] = useState<ColumnSymbol | null>(null)
  const [lastRemoved, setLastRemoved] = useState<{ pageId: string; point: [number, number] } | null>(null)
  // "Remove all like this": the columns found drawn like the last one removed, to confirm.
  const [likeFound, setLikeFound] = useState<[number, number][] | null>(null)
  const [similarFound, setSimilar] = useState<{ pageId: string; point: [number, number]; result: FindSimilarResult } | null>(null)
  const similar = similarFound?.pageId === pageId ? similarFound : null  // shown on its own page only
  // Another tool, or another member, ends the picking.
  const toolPick = Boolean(gridPick || pickingPen || boxRemoving || choosingInBox || drawingArea || findingSimilar || pickingReference)
  const pickWanted =
    memberPick?.target === 'add' ? Boolean(adding) : !adding && memberPick?.target === selectedId && memberPick?.target === editingId
  if (memberPick && (toolPick || !pickWanted)) {
    setMemberPick(null)
    if (!toolPick) setPlacing(false)
  }
  const labelPick = memberPick?.what === 'label'
  const queryClient = useQueryClient()

  const project = useQuery({ queryKey: ['project', projectId], queryFn: () => getProject(projectId) })
  const batches = useQuery(batchesQuery(projectId))
  const page = useQuery({
    queryKey: ['drawing-page', pageId],
    queryFn: () => getPage(pageId),
    placeholderData: keepPreviousData,
    refetchInterval: (q) => (isActiveJob(q.state.data?.latest_job) ? POLL_MS : false),
  })
  const setId = page.data?.drawing_set
  const drawingSet = useQuery({ queryKey: ['drawing-set', setId], queryFn: () => getDrawingSet(setId!), enabled: Boolean(setId) })
  const siblings = useQuery({
    queryKey: ['drawing-set', setId, 'pages', 'viewer'],
    queryFn: () => listPages(setId!),
    enabled: Boolean(setId),
    staleTime: 30_000,
    // Thumbnails keep their status current while any page is being processed.
    refetchInterval: (q) => (q.state.data?.some((p) => isActiveJob(p.latest_job)) ? POLL_MS : false),
  })
  // The page's picture, shown at once while the PDF is drawn; the pages either side fetched ahead.
  const strip = siblings.data ?? []
  const at = strip.findIndex((p) => p.id === pageId)
  const previewUrl = usePagePreview(pageId, at >= 0 ? [strip[at - 1]?.id, strip[at + 1]?.id] : [])

  // A run started or finished elsewhere (another tab, the drawing set page) shows up in the
  // page strip first: bring this page's own data up to date so its header agrees.
  const stripJob = siblings.data?.find((p) => p.id === pageId)?.latest_job
  const pageJob = page.data?.id === pageId ? page.data.latest_job : undefined
  const { refetch: refetchPage } = page
  useEffect(() => {
    if (stripJob && pageJob && (stripJob.id !== pageJob.id || stripJob.status !== pageJob.status)) void refetchPage()
  }, [stripJob, pageJob, refetchPage])
  // The page's own PDF, in parallel with the page strip; the pages either side fetched ahead.
  const pdf = usePagePdf(pageId, at >= 0 ? [strip[at - 1]?.id, strip[at + 1]?.id] : [], (loaded, total) =>
    setDownload({ loaded, total }),
  )

  // This page's own detail: not the previous page's, kept as placeholder while switching. The
  // only source of overlay and panel data (columns, grids, grid points, summary, scale check,
  // grid spacings): the page list's runs will not carry them (backend Step B).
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
  const isPlanPage = Boolean(current && kindGroup(current) === 'plan')
  const tekla = useQuery({
    queryKey: ['drawing-page', pageId, 'tekla', runId],
    queryFn: () => getPageTekla(pageId),
    // The Grids tab shows the spacing as exported: plan pages only, as the export is.
    enabled: Boolean(runId) && isPlanPage && (showTeklaColours || (panelOpen && tab === 'grids')),
  })
  const teklaColours = useMemo(() => {
    if (!showTeklaColours || !tekla.data) return null
    const data = tekla.data as TeklaClasses
    const out = new Map<string, TeklaColour>()
    for (const m of allMembers) {
      const colour = teklaColour(data, m.id)
      if (colour) out.set(m.id, colour)
    }
    return out
  }, [showTeklaColours, tekla.data, allMembers])
  const families = useMemo(() => {
    const counts = new Map<string, number>()
    for (const m of allMembers) counts.set(m.profile, (counts.get(m.profile) ?? 0) + m.quantity)
    return [...counts.entries()].sort((a, b) => b[1] - a[1])
  }, [allMembers])
  const activeFamily = family !== ALL && families.some(([f]) => f === family) ? family : ALL
  const inFamily = useMemo(
    () => (activeFamily === ALL ? allMembers : allMembers.filter((m) => m.profile === activeFamily)),
    [allMembers, activeFamily],
  )
  const activeColour = teklaColours ? colourFilter : null
  const shown = useMemo(
    () => (activeColour ? inFamily.filter((m) => teklaColours?.get(m.id) === activeColour) : inFamily),
    [inFamily, activeColour, teklaColours],
  )
  const colourCountsShown = useMemo(
    () => (teklaColours ? colourCounts(inFamily.map((m) => teklaColours.get(m.id) ?? null)) : []),
    [inFamily, teklaColours],
  )
  const kindsPresent = useMemo(() => [...new Set(shown.map(memberKind))] as MemberKind[], [shown])
  const lowCount = useMemo(() => shown.filter((m) => memberKind(m) === 'low').length, [shown])
  const gridPoints = detailRun?.grid_points
  const cache = useMemberCache(pageId, runId)
  const selected = allMembers.find((m) => m.id === selectedId) ?? null
  const cancelPlace = useCallback(() => {
    setPlacing(false)
    setMemberPick(null)
    setPickingReference(false)
    setFindingSimilar(false)
    setDrawingArea(false)
    setPickingPen(false)
    setPenPoint(null)
    setBoxRemoving(false)
    setChoosingInBox(false)
    setGridPick(null)
  }, [])
  /** Waits for a column's point, a member's two ends or the box round its label. */
  const startPick = useCallback(
    (what: PickKind | 'label', target: string) => {
      cancelPlace()
      setPlacing(true)
      if (what !== 'point') setMemberPick({ what, target })
    },
    [cancelPlace],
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
    current?.status !== 'reviewed' &&
    Boolean(detail?.current_run)
  // A page's typed distances and exported grids feed the project's grid table and every page's
  // export (carry distances changes other pages), so those are refreshed as well.
  const refreshGrids = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ['drawing-page', pageId] })
    void queryClient.invalidateQueries({ queryKey: ['drawing-set', setId], predicate: (q) => q.queryKey[2] !== 'pdf' })
    void invalidateGridOutputs(queryClient, projectId)
  }, [queryClient, pageId, setId, projectId])
  const history = usePageHistory({
    pageId,
    enabled: gridsEditable,
    members: allMembers,
    cache,
    onStep: (step, redo) => {
      if (step.kind === 'members') {
        setFormNonce((n) => n + 1)
        if (step.members.length === 1) setSelectedId(step.members[0]!.id)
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
  }
  // Team, 10 Dec 2026: a member end dragged on the drawing; the length follows at the page's scale.
  const moveEnd = useMutation({
    mutationKey: MEMBER_CHANGE,
    mutationFn: ({ member, changes, reason }: { member: ExtractedMember; changes: MemberChanges; reason: string }) =>
      editMember(member.id, member.version, changes, reason),
    onSuccess: (member, { reason }) => {
      saveMembers([member])
      setFormNonce((n) => n + 1)
      if (reason === LABEL_BOXED) return void notify.success('Label boxed')
      notify.success(reason === ENDS_PICKED ? 'Ends set' : 'End moved', member.length_display ? `Length now ${member.length_display}` : undefined)
      // A member with no label box has no outline on the drawing: ask for it next.
      if (reason === ENDS_PICKED && !member.label_bbox) startPick('label', member.id)
    },
    onError: () => void refetchMembers(),
  })
  const columnRemoval = useMutation({
    mutationFn: (point: [number, number]) => removeColumn(pageId, point),
    meta: { successMessage: 'Column list updated' },
    onSuccess: (_, point) => {
      setRemovingColumn(null)
      setLastRemoved({ pageId, point })
      history.record({ kind: 'columns', label: 'Column removed', points: [point], removed: true })
      refreshColumns()
    },
  })
  const boxRemoval = useMutation({
    mutationFn: ({ box, take }: { box: [number, number, number, number]; take: BoxTake }) =>
      removeInBox(pageId, box, take),
    meta: { suppressErrorToast: true },
    onSuccess: (removed, { box, take }) => {
      setBoxFound(null)
      const n = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`
      const kept = removed.kept.length ? `; ${n(removed.kept.length, 'member')} you reviewed or added kept` : ''
      const grids = removed.grids.length ? `, ${n(removed.grids.length, 'grid')}` : ''
      notify.success(`Removed ${n(removed.columns.length, 'column')}${grids} and ${n(removed.members.length, 'member')}${kept}.`)
      if (removed.columns.length || removed.members.length || removed.grids.length)
        history.record({ kind: 'box', label: 'Box removal', box, take, removed })
      refreshColumns()
    },
  })
  const findLike = useMutation({
    mutationFn: (point: [number, number]) => removeLike(pageId, point, false),
    onSuccess: (result) => setLikeFound(result.columns),
  })
  const removeAllLike = useMutation({
    mutationFn: (point: [number, number]) => removeLike(pageId, point, true),
    onSuccess: () => {
      notify.success(`Removed ${likeFound?.length ?? 0} columns drawn like it`)
      if (likeFound?.length)
        history.record({ kind: 'columns', label: `${likeFound.length} columns drawn alike removed`, points: likeFound, removed: true })
      setLikeFound(null)
      refreshColumns()
    },
  })
  const findSimilar = useMutation({
    mutationFn: ({ point, box }: { point: [number, number]; box?: [number, number, number, number] }) =>
      findSimilarColumns(pageId, point, box),
    onSuccess: (result, { point }) => {
      setSimilar({ pageId, point, result })
      refreshAfterSimilar()
    },
  })
  // Every plan of the set: a job the viewer follows (and finds again when the person comes back).
  const setSearch = useSetSimilarSearch(pageId, setId, refreshAfterSimilar)
  const pageRotation = current?.rotation ?? 0
  const place = useCallback(
    (location: [number, number]) => {
      if (labelPick) return // a label is boxed by dragging: a click picks nothing
      setPlacing(false)
      if (gridPick === 'slope') {
        setGridPick(null)
        setGridDialog((d) => d && { ...d, form: { ...d.form, group: '', slope: slopeBetween(d.point, location, pageRotation) || d.form.slope } })
        return
      }
      if (gridPick === 'point') {
        setGridPick(null)
        setGridDialog({ point: location, editing: null, form: detail ? initialForm(detail, detailRun?.grids ?? [], null, location) : BLANK_GRID_FORM })
        return
      }
      if (drawingArea || boxRemoving || choosingInBox) {
        setDrawingArea(false) // an area is a box: a plain click draws none
        setBoxRemoving(false)
        setChoosingInBox(false)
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
        const snapped = nearestGridPoint(gridPoints, location)
        setPickedReference(snapped ? [snapped.x, snapped.y] : location)
        setPickedLabel(snapped?.label ?? null)
        setTab('level')
        setPanelOpen(true)
        return
      }
      setAdding((a) => (a ? { ...a, location } : { kind: 'line', location, line: null, box: null }))
      setTab('quantities')
      setPanelOpen(true)
    },
    [pickingReference, gridPoints, findingSimilar, findSimilar, drawingArea, pickingPen, boxRemoving, choosingInBox, gridPick, pageRotation, detail, detailRun, labelPick],
  )

  // Selecting in the list zooms the drawing to the member; selecting on the drawing opens
  // the Quantities list at that row.
  const selectFromList = useCallback((id: string) => {
    setSelectedId(id)
    setEditingId((e) => (e === id ? e : null))
    setFocus((f) => ({ memberId: id, nonce: (f?.nonce ?? 0) + 1 }))
  }, [])
  // Next member of the colour being reviewed (N), shown on the drawing.
  const showNextOfColour = useCallback(() => {
    const id = nextId(
      shown.map((m) => m.id),
      selectedId,
    )
    if (id) selectFromList(id)
  }, [shown, selectedId, selectFromList])
  useEffect(() => {
    if (!teklaColours) return
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) return
      if (document.querySelector('[role="dialog"]') || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key === 'n' || event.key === 'N') showNextOfColour()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [teklaColours, showNextOfColour])
  // The edit form opens only from a row's edit button (selecting just shows the member).
  const editFromList = useCallback(
    (id: string) => {
      selectFromList(id)
      setEditingId(id)
    },
    [selectFromList],
  )
  const selectFromDrawing = useCallback((id: string | null) => {
    setSelectedId(id)
    setEditingId((e) => (e === id ? e : null))
    if (id) {
      setTab('quantities')
      setPanelOpen(true)
    }
  }, [])
  const showMember = useCallback(
    (id: string) => {
      setFamily(ALL)
      selectFromList(id)
    },
    [selectFromList],
  )

  // A grid line's form, from the drawing (a click on the line) or from the Grids tab.
  const editGrid = useCallback(
    (label: string, point: [number, number], line: GridLine) => {
      if (!detail) return
      // a drawn copy of a label the person placed elsewhere is that copy, not their record
      const record = line.person ? gridEditsOf(detail.grid_edits).grids.find((r) => r.label === label) : undefined
      const at: [number, number] = record ? [record.x, record.y] : point
      setGridDialog({
        point: at,
        editing: label,
        line: [line.x1, line.y1, line.x2, line.y2],
        form: initialForm(detail, detailRun?.grids ?? [], label, at),
      })
    },
    [detail, detailRun],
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
  const editGridFromList = (label: string, preset?: GridPreset) => {
    const line = lineOfGrid(label, true)
    if (!line) return
    editGrid(label, [(line.x1 + line.x2) / 2, (line.y1 + line.y2) / 2], line)
    if (!preset || !detail) return
    const reference = lineOfGrid(preset.reference, true)
    setGridDialog((d) => d && { ...d, form: presetDistance(d.form, detailRun?.grids ?? [], reference, d.point, detail.rotation, preset.distanceMm) })
  }
  const carryDistances = useMutation({
    mutationFn: () => carryGridDistances(projectId),
    onSuccess: (result) => {
      if (result.pages === 0) {
        notify.info('Nothing to change', 'No other page draws these grids without their typed distances.')
      } else {
        const left = result.skipped.length
        notify.success(
          `Grid distances used on ${result.pages} page${result.pages === 1 ? '' : 's'}`,
          `${result.queued.length} running again${left ? `; ${left} left as they are (review work or a run going): run those page by page` : ''}.`,
        )
      }
      refreshGrids()
    },
  })
  const startGridPick = useCallback(() => {
    setAdding(null)
    setPickingReference(false)
    setFindingSimilar(false)
    setDrawingArea(false)
    setPickingPen(false)
    setPenPoint(null)
    setBoxRemoving(false)
    setChoosingInBox(false)
    setGridPick('point')
    setPlacing(true)
  }, [])
  // G: Add grids by click.
  useEffect(() => {
    if (!gridsEditable) return
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) return
      if (document.querySelector('[role="dialog"]')) return
      if (event.ctrlKey || event.metaKey) return
      if (event.key === 'g' || event.key === 'G') startGridPick()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [gridsEditable, startGridPick])
  const afterGridSaved = (before: PageGridEdits, message: string) => {
    // what follows the colon is what to do next, not what was done
    history.record({ kind: 'grids', label: message.split(':')[0]!, edits: before })
    setGridDialog(null)
    notify.success(message)
    refreshGrids()
  }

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

  // Hidden pages are left out of review (the open page stays, even if it is hidden), and so are
  // pages of other tabs when it was opened from one.
  const openedFrom = batchParam ? batches.data?.find((b) => b.id === batchParam) : undefined
  const pages = openedFrom
    ? openedFrom.pages.flatMap((id) => (siblings.data ?? []).filter((p) => p.id === id && (p.id === pageId || !p.hidden)))
    : (siblings.data ?? []).filter((p) => p.id === pageId || (!p.hidden && (sheets === 'all' || kindGroup(p) === sheets)))
  const backTo = openedFrom
    ? `/projects/${projectId}/batches/${openedFrom.id}`
    : `/projects/${projectId}${sheets === 'all' ? '' : `?tab=${sheets}`}`
  const index = pages.findIndex((p) => p.id === pageId)
  const prev = index > 0 ? pages[index - 1] : undefined
  const next = index >= 0 && index < pages.length - 1 ? pages[index + 1] : undefined
  const go = (id: string) => {
    setSelectedId(null)
    setHoveredId(null)
    setAdding(null)
    setPlacing(false)
    setMemberPick(null)
    setPickingReference(false)
    setPickedReference(null)
    setPickedLabel(null)
    setPenPoint(null) // the line read belongs to this page
    const filter = openedFrom ? `?batch=${openedFrom.id}` : sheets === 'all' ? '' : `?sheets=${sheets}`
    navigate(`/projects/${projectId}/pages/${id}${filter}`)
  }
  const status = PAGE_STATUS[current.status]
  // A page in a batch assigned to other engineers is theirs to work on (16 Nov 2026).
  const batch = batches.data?.find((b) => b.id === current.batch)
  const canRun = projectCan(project.data, 'project.edit') && (batch?.can_work ?? true)
  // Grids whose spacing a printed dimension gives: confirmed, drawn as before (team, 10 Dec 2026).
  const printedGrids = new Set(
    (detailRun?.grid_spacings ?? []).filter((s) => s.agrees === true).flatMap((s) => s.grids),
  )
  const finalised = project.data?.status === 'finalized'
  // Pages added to the project stay editable: their members are ABM entries (OD-31).
  const reviewLocked = current.status === 'reviewed'
  const canAdd = canRun && (current.status === 'processed' || current.status === 'added')

  // What the drawing shows: one "Show" menu instead of a row of boxes.
  const primaryGrids = detailRun?.grids?.filter((g) => !g.secondary).length ?? 0
  const showOptions: ShowOption[] = [
    ...(allMembers.length > 0 ? [{ label: 'Labels', checked: showLabels, onChange: setShowLabels }] : []),
    ...(detailRun?.grids?.length ? [{ label: `Grids (${primaryGrids})`, checked: showGrids, onChange: setShowGrids }] : []),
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
    ...(current.current_run && isPlanPage && allMembers.length > 0
      ? [
          {
            label: 'Tekla colours',
            checked: showTeklaColours,
            onChange: setShowTeklaColours,
            title: "Colour each member as Push to Tekla classes it, in the old Wireframer's colours",
          },
        ]
      : []),
  ]

  const onTab = (nextTab: ViewerTab) => {
    if (panelOpen && nextTab === tab) setPanelOpen(false)
    else {
      setTab(nextTab)
      setPanelOpen(true)
    }
  }

  return (
    <div
      className="viewer workspace"
      data-panel={panelOpen ? 'open' : 'closed'}
      data-strip={stripOpen ? 'open' : 'closed'}
      data-full={full ? 'on' : 'off'}
    >
      <header className="workspace__header">
        <div>
          <nav aria-label="Breadcrumb" className="breadcrumb">
            <Link to="/projects">Projects</Link> <span aria-hidden="true">/</span>{' '}
            <Link to={`/projects/${projectId}${sheets === 'all' ? '' : `?tab=${sheets}`}`}>{project.data.name}</Link>{' '}
            <span aria-hidden="true">/</span>{' '}
            {openedFrom && (
              <>
                <Link to={backTo}>{openedFrom.name}</Link> <span aria-hidden="true">/</span>{' '}
              </>
            )}
            <span>{drawingSet.data.original_filename}</span>
          </nav>
          <div className="viewer__title-row">
            <Button className="viewer__step" disabled={!prev} onClick={() => prev && go(prev.id)} aria-label="Previous page" title="Previous page">
              ‹
            </Button>
            <h1 className="viewer__title">
              Page {current.page_number} <span className="muted">of {drawingSet.data.page_count}</span>{' '}
              <StatusBadge tone={status.tone} label={status.label} />
              {current.current_run?.engine_outdated && (
                <button
                  type="button"
                  className="status-badge status-badge--warning viewer__outdated"
                  title={`Read with Steelo ${current.current_run.engine_version}; now ${current.current_run.current_engine_version ?? 'newer'}. Run again to read it with the latest rules.`}
                  onClick={() => {
                    setTab('page')
                    setPanelOpen(true)
                  }}
                >
                  Older version · run again
                </button>
              )}
              {detail?.current_run?.summary?.grids_changed && (
                <button
                  type="button"
                  className="status-badge status-badge--warning viewer__outdated"
                  title="The grids are exported where you set them. Columns at grid crossings and member ends follow them when the page runs again: run it again once you have finished with the grids."
                  onClick={() => {
                    setTab('page')
                    setPanelOpen(true)
                  }}
                >
                  Grids changed · run again
                </button>
              )}
            </h1>
            <Button className="viewer__step" disabled={!next} onClick={() => next && go(next.id)} aria-label="Next page" title="Next page">
              ›
            </Button>
          </div>
        </div>
        <ViewerRail
          active={tab}
          open={panelOpen}
          counts={{ quantities: allMembers.length, flags: issues.data?.length }}
          onChange={onTab}
        />
        <div className="workspace__nav" role="toolbar" aria-label="Page navigation">
          <Button aria-pressed={stripOpen} onClick={() => setStripOpen((o) => !o)}>
            Pages
          </Button>
          <Button
            aria-pressed={full}
            title="Hide the menu, the panel and the page strip to give the drawing the whole window"
            onClick={() => {
              setFull((f) => !f)
              setPanelOpen(full)
              setStripOpenState(full && readStrip())
            }}
          >
            {full ? 'Exit full drawing' : 'Full drawing'}
          </Button>
          <PageRunButton page={current} canRun={canRun} />
          <Link className="button button--secondary" to={`/projects/${projectId}/abm`}>
            ABM
          </Link>
          <Link className="button button--secondary workspace__close" to={backTo} aria-label="Close page review" title="Close">
            <span aria-hidden="true">✕</span>
          </Link>
        </div>
      </header>

      {panelOpen && (
        <aside id="viewer-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="workspace__panel">
          {tab === 'quantities' && (
            <QuantitiesPanel
              members={shown}
              loading={Boolean(runId) && members.isPending}
              selectedId={selectedId}
              hoveredId={hoveredId}
              onSelect={selectFromList}
              onEdit={editFromList}
              onHover={setHoveredId}
              ticked={ticked}
              onTick={tick}
              bulkActions={
                canRun && !reviewLocked && current.current_run
                  ? (chosen, clear) => (
                      <BulkReviewBar
                        pageId={pageId}
                        chosen={chosen}
                        onSaved={saveMembers}
                        onStale={() => void cache.refetch()}
                        onClear={clear}
                      />
                    )
                  : undefined
              }
              onAdd={
                canAdd && !adding
                  ? () => {
                      cancelPlace()
                      setSelectedId(null)
                      setAdding({ kind: 'line', location: null, line: null, box: null })
                      startPick('line', 'add')
                    }
                  : undefined
              }
            >
              {teklaColours && (
                <ColourFilter counts={colourCountsShown} active={activeColour} onPick={setColourFilter} onNext={showNextOfColour} />
              )}
              {current.current_run && (
                <RunChanges
                  pageId={pageId}
                  runId={current.current_run.id}
                  onShow={(id) => {
                    setOldShown(null)
                    selectFromList(id)
                  }}
                  onShowOld={showOld}
                />
              )}
              {current.current_run && (
                <ReviewBar
                  projectId={projectId}
                  page={current}
                  members={allMembers}
                  canEdit={canRun}
                  onAccepted={(open) => {
                    const step = memberStep(
                      open,
                      open.map((m) => ({ ...m, review_status: 'accepted' as const })),
                    )
                    if (step) history.record(step)
                    void cache.refetch()
                  }}
                />
              )}
              {adding && (
                <AddMemberForm
                  pageId={pageId}
                  location={adding.location}
                  line={adding.line}
                  box={adding.box}
                  onPick={(what) => startPick(what, 'add')}
                  onKind={(kind) => {
                    setAdding((a) => a && { ...a, kind })
                    if (placing) startPick(kind, 'add')
                  }}
                  onAdded={(member) => {
                    cache.append(member)
                    history.record(addedStep(member))
                    setAdding(null)
                    cancelPlace()
                    setFamily(ALL)
                    editFromList(member.id)
                  }}
                  onCancel={() => {
                    setAdding(null)
                    cancelPlace()
                  }}
                />
              )}
              {selected && editingId === selected.id && !adding && (
                <MemberEditor
                  key={`${selected.id}:${formNonce}`}
                  member={selected}
                  index={allMembers.indexOf(selected) + 1}
                  canEdit={canRun}
                  locked={reviewLocked}
                  onSaved={(saved) => saveMembers([saved])}
                  onStale={() => void cache.refetch()}
                  onClose={() => setEditingId(null)}
                  onPickEnds={() => startPick('line', selected.id)}
                  onBoxLabel={() => startPick('label', selected.id)}
                />
              )}
              {selected && !adding && current.status === 'added' && selected.review_status !== 'rejected' && (
                <p className="button-row button-row--tight">
                  <Link to={`/projects/${projectId}/abm?member=${selected.id}`}>Show in ABM</Link>
                  <Link to={`/projects/${projectId}/wireframe?member=${selected.id}`}>Show in 3D</Link>
                </p>
              )}
            </QuantitiesPanel>
          )}
          {tab === 'flags' && (
            <FlagsPanel
              issues={issues.data ?? []}
              members={allMembers}
              loading={Boolean(runId) && issues.isPending}
              onShowMember={showMember}
            />
          )}
          {tab === 'scale' && (
            <ScalePanel
              run={current.current_run ? detailRun : null}
              page={detail}
              project={project.data}
              canEdit={canRun}
              onShowGrids={() => setTab('grids')}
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
              // not while the grid form is open: a second form would swap it and lose the typing
              canEdit={gridsEditable && !gridDialog}
              adding={gridPick === 'point'}
              onSelect={showGridFromList}
              onEdit={editGridFromList}
              onAdd={() => (gridPick === 'point' ? cancelPlace() : startGridPick())}
            />
          )}
          {tab === 'level' && (
            <LevelPanel
              key={current.id}
              projectId={projectId}
              page={current}
              canEdit={canRun}
              picked={pickedReference}
              pickedLabel={pickedLabel}
              gridPoints={gridPoints}
              gridPointsLoading={runLoading}
              onPick={() => {
                setAdding(null)
                setPickingReference(true)
                setPlacing(true)
              }}
              onChoose={(point) => {
                setPickedReference([point.x, point.y])
                setPickedLabel(point.label)
              }}
              onPickedSaved={() => {
                setPickedReference(null)
                setPickedLabel(null)
              }}
            />
          )}
          {tab === 'model' && <ModelPanel projectId={projectId} memberId={selectedId} onPickMember={selectFromList} />}
          {tab === 'page' && (
            <>
              {finalised && project.data && <ProjectLockedNotice project={project.data} />}
              <PagePanel key={current.id} page={current} run={current.current_run ? detailRun : null} canRun={canRun} />
            </>
          )}
        </aside>
      )}

      <div className="workspace__stage">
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
          members={shown}
          showLabels={showLabels}
          teklaColours={teklaColours}
          legend={
            <>
              {showLabels && (kindsPresent.length > 0 || Boolean(detailRun?.columns?.length)) && (
                <ul className="legend" aria-label="Legend">
                  {Boolean(detailRun?.columns?.length) && (
                    <li>
                      <svg width="22" height="12" aria-hidden="true">
                        <rect x="6" y="1" width="10" height="10" className="column-overlay__key" />
                      </svg>
                      <span title={columnBreakdown(detailRun!.columns!)}>Column ({detailRun!.columns!.length})</span>
                    </li>
                  )}
                  {!teklaColours && kindsPresent.map((kind) => (
                    <li key={kind}>
                      <svg width="22" height="12" aria-hidden="true">
                        <rect x="1" y="1" width="20" height="10" rx="2" className={`member-shape member-shape--${kind}`} />
                      </svg>
                      {MEMBER_KINDS[kind].label}
                      {kind === 'low' && ` (${lowCount})`}
                    </li>
                  ))}
                </ul>
              )}
              {teklaColours && <TeklaLegend colours={teklaColours.values()} />}
            </>
          }
          selectedId={selectedId}
          hoveredId={hoveredId}
          chosenIds={ticked}
          onMoveEnd={canRun && !reviewLocked ? (member, geometry) => moveEnd.mutate({ member, changes: { geometry }, reason: 'End moved on the drawing' }) : undefined}
          pickingLine={memberPick?.what === 'line' ? memberPick.target : null}
          onPickLine={(line) => {
            cancelPlace()
            if (memberPick?.target === 'add') {
              setAdding((a) => a && { ...a, line })
              if (!adding?.box) startPick('label', 'add')
              return
            }
            const member = allMembers.find((m) => m.id === memberPick?.target)
            if (member) moveEnd.mutate({ member, changes: pickedEnds(member, line), reason: ENDS_PICKED })
          }}
          previewLine={adding?.kind === 'line' && memberPick?.what !== 'line' ? adding.line : null}
          previewBox={adding?.kind === 'line' && !labelPick ? adding.box : null}
          scaleRatio={detailRun?.scale_ratio}
          focus={focus}
          onSelect={selectFromDrawing}
          onHover={setHoveredId}
          placing={placing}
          placingHint={
            gridPick === 'point'
              ? 'Click on the drawing where the grid line is (Esc to stop)'
              : gridPick === 'slope'
              ? 'Click a second point on the grid line to give its slope'
              : pickingPen
              ? 'Click a line on the drawing to see its pen (line width and colour)'
              : labelPick
              ? 'Drag a box round the member’s printed label, or skip it if none is printed'
              : boxRemoving
              ? 'Drag a box around the false finds to remove: the columns, members and grid bubbles inside it'
              : choosingInBox
              ? 'Drag a box around the members to choose: they are ticked in the list'
              : drawingArea
              ? 'Drag a box around the part of the sheet to count: what is outside is not counted'
              : findingSimilar
              ? 'Drag a box around a column symbol Steelo missed (or click on it): every mark drawn like it becomes a column'
              : pickingReference
              ? gridPoints?.length
                ? 'Click near the reference grid intersection (it snaps to the nearest one)'
                : 'Click the reference grid intersection'
              : undefined
          }
          columns={detailRun?.columns ?? undefined}
          onColumnClick={canRun && !reviewLocked ? setRemovingColumn : undefined}
          // not while the grid form is open: a click would swap it for another grid's and lose the typing
          onGridClick={gridsEditable && detail && !gridDialog ? editGrid : undefined}
          grids={detailRun?.grids ?? undefined}
          printedGrids={printedGrids}
          dimensionLines={detailRun?.dimension_lines}
          showGrids={showGrids}
          highlightGrid={shownLabel}
          zoomTo={oldHere?.zoom ?? (shownGrid?.pageId === pageId ? gridZoom : null)}
          showDimensionLines={showDimensionLines}
          onPlace={place}
          boxing={findingSimilar || drawingArea || boxRemoving || choosingInBox || labelPick}
          area={(current.area as AreaBox | null | undefined) ?? null}
          onBox={(box) => {
            if (memberPick?.what === 'label') {
              if (box[2] - box[0] < 1 || box[3] - box[1] < 1) return // a stroke, not a box: drag again
              cancelPlace()
              if (memberPick.target === 'add') return setAdding((a) => a && { ...a, box })
              const member = allMembers.find((m) => m.id === memberPick.target)
              if (member) moveEnd.mutate({ member, changes: { label_bbox: box }, reason: LABEL_BOXED })
              return
            }
            setPlacing(false)
            if (choosingInBox) {
              setChoosingInBox(false)
              const ids = membersInBox(shown, box)
              if (ids.length === 0) return notify.info('No members in that box')
              tick(ids, true)
              setTab('quantities')
              setPanelOpen(true)
              return
            }
            if (boxRemoving) {
              setBoxRemoving(false)
              const [l, b, r, t] = box
              const inside = (x: number, y: number) => l <= x && x <= r && b <= y && y <= t
              const columns = (detailRun?.columns ?? []).filter((c) => inside(c.x, c.y)).length
              const members = allMembers.filter((m) => {
                if (!m.label_bbox || m.review_status === 'rejected' || m.review_status === 'unsupported') return false
                if ((m.original as { source?: string } | null)?.source === 'column_symbol') return false
                const [ml, mb, mr, mt] = m.label_bbox
                return inside((ml! + mr!) / 2, (mb! + mt!) / 2)
              }).length
              // Grids the engine drew with a bubble or a line end in the box (those a person added stay).
              const grids = [
                ...new Set(
                  (detailRun?.grids ?? [])
                    .filter((g) => !g.person)
                    .filter((g) => [...g.bubbles, [g.x1, g.y1], [g.x2, g.y2]].some(([x = NaN, y = NaN]) => inside(x, y)))
                    .map((g) => g.label),
                ),
              ]
              boxRemoval.reset()
              return setBoxFound({
                box,
                columns,
                members,
                grids,
                take: { columns: columns > 0, members: members > 0, grids: grids.length > 0 },
              })
            }
            if (drawingArea) {
              setDrawingArea(false)
              return setProposedArea({ area: box })
            }
            setFindingSimilar(false)
            setSimilar(null)
            findSimilar.mutate({ point: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], box })
          }}
          onCancelPlace={cancelPlace}
          highlightLine={penLine}
          marker={
            oldHere
              ? { point: oldHere.point, label: oldHere.label }
              : pickedReference || current.reference_point
              ? {
                  point: (pickedReference ?? current.reference_point) as [number, number],
                  label: (pickedReference ? pickedLabel : null) || current.reference_label || 'Reference',
                }
              : null
          }
          toolbar={
            <>
              <div className="tool-group" role="group" aria-label="View">
                {families.length > 0 && (
                  <div className="family-tabs" role="group" aria-label="Show section types">
                    <button type="button" aria-pressed={activeFamily === ALL} onClick={() => setFamily(ALL)}>
                      All <span className="family-tabs__count">{allMembers.length}</span>
                    </button>
                    {families.map(([f, count]) => (
                      <button key={f} type="button" aria-pressed={activeFamily === f} onClick={() => setFamily(f)}>
                        {f} <span className="family-tabs__count">{count}</span>
                      </button>
                    ))}
                  </div>
                )}
                <ShowMenu options={showOptions} />
              </div>
              {gridsEditable && (
                <div className="tool-group" role="group" aria-label="History">
                  <Button
                    disabled={!history.undoLabel}
                    loading={history.undoing}
                    onClick={history.undo}
                    title={history.undoLabel ? `Undo: ${history.undoLabel} (Ctrl+Z)` : 'Nothing to undo (Ctrl+Z)'}
                  >
                    Undo
                  </Button>
                  <Button
                    disabled={!history.redoLabel}
                    loading={history.redoing}
                    onClick={history.redo}
                    title={history.redoLabel ? `Redo: ${history.redoLabel} (Ctrl+Y)` : 'Nothing to redo (Ctrl+Y)'}
                  >
                    Redo
                  </Button>
                </div>
              )}
              {((canRun && current.current_run) || gridsEditable) && (
                <div className="tool-group" role="group" aria-label="Edit">
                  <span className="tool-group__label" aria-hidden="true">
                    Edit
                  </span>
                  {canRun && current.current_run && (
                    <Button
                      aria-pressed={pickingPen}
                      title="Click a line to see its pen, and read the project's members or grid lines by it"
                      onClick={() => {
                        if (pickingPen) return cancelPlace()
                        setAdding(null)
                        setPickingReference(false)
                        setFindingSimilar(false)
                        setDrawingArea(false)
                        setBoxRemoving(false)
                        setChoosingInBox(false)
                        setPickingPen(true)
                        setPlacing(true)
                      }}
                    >
                      Pens
                    </Button>
                  )}
                  {gridsEditable && (
                    <Menu.Root>
                      <Menu.Trigger
                        className="button button--secondary"
                        data-active={gridPick === 'point' || undefined}
                        title="Add grids on the drawing, or upload a grids file exported from Tekla"
                      >
                        {gridPick === 'point' ? 'Adding grids' : '⊞ Grids'}
                        <span aria-hidden="true"> ▾</span>
                      </Menu.Trigger>
                      <Menu.Portal>
                        <Menu.Content className="menu" align="start" sideOffset={6}>
                          <Menu.Item
                            className="menu__item"
                            title="Click on the drawing where the grid line is. Click a grid line to edit or delete it."
                            onSelect={() => (gridPick === 'point' ? cancelPlace() : startGridPick())}
                          >
                            {gridPick === 'point' ? 'Stop adding grids' : 'Add grids (G)'}
                          </Menu.Item>
                          <Menu.Item
                            className="menu__item"
                            title="A grids file exported from Tekla: the page's grids get its distances, exact"
                            onSelect={() => setGridFileOpen(true)}
                          >
                            Upload grids…
                          </Menu.Item>
                          <Menu.Item
                            className="menu__item"
                            title="The grid distances typed on any page of the project, used on every page that draws the same grids (those pages run again)"
                            disabled={carryDistances.isPending}
                            onSelect={() => carryDistances.mutate()}
                          >
                            Use grid distances on all pages
                          </Menu.Item>
                        </Menu.Content>
                      </Menu.Portal>
                    </Menu.Root>
                  )}
                  <PageAreaControls
                    page={current}
                    canEdit={canRun}
                    drawing={drawingArea}
                    onDraw={() => {
                      if (drawingArea) return cancelPlace()
                      setAdding(null)
                      setPickingReference(false)
                      setFindingSimilar(false)
                      setPickingPen(false)
                      setBoxRemoving(false)
                      setChoosingInBox(false)
                      setDrawingArea(true)
                      setPlacing(true)
                    }}
                    proposed={proposedArea}
                    onPropose={setProposedArea}
                  />
                  {SHOW_FIND_SIMILAR && canRun && current.current_run && (
                    <Button
                      aria-pressed={findingSimilar}
                      loading={findSimilar.isPending}
                      title="Point at a column symbol Steelo missed: every mark drawn like it becomes a column"
                      onClick={() => {
                        if (findingSimilar) return cancelPlace()
                        setAdding(null)
                        setPickingReference(false)
                        setDrawingArea(false)
                        setPickingPen(false)
                        setBoxRemoving(false)
                        setChoosingInBox(false)
                        setFindingSimilar(true)
                        setPlacing(true)
                      }}
                    >
                      Find similar
                    </Button>
                  )}
                  {canRun && !reviewLocked && current.current_run && (
                    <Button
                      aria-pressed={boxRemoving}
                      title="Drag a box round columns or members Steelo found wrongly, to remove them together"
                      onClick={() => {
                        if (boxRemoving) return cancelPlace()
                        setAdding(null)
                        setPickingReference(false)
                        setDrawingArea(false)
                        setPickingPen(false)
                        setFindingSimilar(false)
                        setChoosingInBox(false)
                        setBoxRemoving(true)
                        setPlacing(true)
                      }}
                    >
                      Remove in box
                    </Button>
                  )}
                  {canRun && !reviewLocked && current.current_run && (
                    <Button
                      aria-pressed={choosingInBox}
                      title="Drag a box round members to tick them in the list, to accept, reject or edit them together"
                      onClick={() => {
                        if (choosingInBox) return cancelPlace()
                        setAdding(null)
                        setPickingReference(false)
                        setDrawingArea(false)
                        setPickingPen(false)
                        setFindingSimilar(false)
                        setBoxRemoving(false)
                        setChoosingInBox(true)
                        setPlacing(true)
                      }}
                    >
                      Choose in box
                    </Button>
                  )}
                </div>
              )}
              {current.current_run && kindGroup(current) === 'plan' && (
                <div className="tool-group" role="group" aria-label="Export">
                  <TeklaExport projectId={projectId} pageId={current.id} />
                </div>
              )}
            </>
          }
          status={
            <>
              {lastRemoved?.pageId === pageId && canRun && (
                <Button
                  loading={findLike.isPending}
                  title="Find the columns on this page drawn like the one you removed"
                  onClick={() => findLike.mutate(lastRemoved.point)}
                >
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
                  {similar.result.added
                    ? `${similar.result.added} column${similar.result.added === 1 ? '' : 's'} added on this page.`
                    : 'No new columns: those found are already columns.'}{' '}
                  <Button
                    loading={setSearch.starting}
                    onClick={() => {
                      setSearch.start(similar.point)
                    }}
                  >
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
          }
        />
        {!current.current_run && (
          <p className="stage__notice" role="status">
            This page has not been processed yet.{' '}
            {canRun
              ? 'Open Page in the left rail and choose Run Plan.'
              : finalised
                ? 'The project is finalised: reopen it on the project page to run pages.'
                : ''}
          </p>
        )}
      </div>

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
          Steelo found a column here that isn’t one. It is taken off this page and stays off when the page runs again; if it
          has an ABM entry, that entry is rejected. Undo brings it back.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={boxFound !== null}
        title="Remove what is in this box?"
        confirmLabel="Remove"
        pending={boxRemoval.isPending}
        error={boxRemoval.error ? toApiError(boxRemoval.error).message : null}
        onConfirm={() => {
          if (boxFound && (boxFound.take.columns || boxFound.take.members || boxFound.take.grids))
            boxRemoval.mutate({ box: boxFound.box, take: boxFound.take })
        }}
        onCancel={() => setBoxFound(null)}
      >
        {boxFound && (
          <>
            <label className="checkbox">
              <input
                type="checkbox"
                disabled={!boxFound.columns}
                checked={boxFound.take.columns}
                onChange={(e) => setBoxFound({ ...boxFound, take: { ...boxFound.take, columns: e.target.checked } })}
              />{' '}
              {boxFound.columns} column{boxFound.columns === 1 ? '' : 's'}
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                disabled={!boxFound.members}
                checked={boxFound.take.members}
                onChange={(e) => setBoxFound({ ...boxFound, take: { ...boxFound.take, members: e.target.checked } })}
              />{' '}
              {boxFound.members} member{boxFound.members === 1 ? '' : 's'}
            </label>
            <label className="checkbox">
              <input
                type="checkbox"
                disabled={!boxFound.grids.length}
                checked={boxFound.take.grids}
                onChange={(e) => setBoxFound({ ...boxFound, take: { ...boxFound.take, grids: e.target.checked } })}
              />{' '}
              {boxFound.grids.length} grid{boxFound.grids.length === 1 ? '' : 's'}
              {boxFound.grids.length > 0 && ` (${boxFound.grids.join(', ')})`}
            </label>
            <p className="muted">
              Columns are taken off this page and stay off when it runs again; members are rejected; grids are deleted
              (every grid of that name on the page), as Delete does. Members you accepted, edited or added, and grids you
              added, are kept. Undo brings it all back.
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

      {penPoint && project.data && (
        <PickedPenDialog
          project={project.data}
          pageId={pageId}
          point={penPoint}
          onSend={() => setPenSent(true)}
          onClose={() => setPenPoint(null)}
        />
      )}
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

      {stripOpen && (
        <aside className="workspace__strip">
          {(openedFrom || sheets !== 'all') && (
            <div className="page-strip__filter" role="group" aria-label="Pages shown">
              <span>{openedFrom ? `${openedFrom.name} only` : `${groupLabel(sheets)} only`}</span>
              <button
                type="button"
                className="link-button"
                onClick={() => navigate(`/projects/${projectId}/pages/${pageId}`, { replace: true })}
              >
                Show all pages
              </button>
            </div>
          )}
          <PageStrip pages={pages} currentId={pageId} setName={drawingSet.data.original_filename} onOpen={go} />
        </aside>
      )}
    </div>
  )
}

/** Run Plan / Run again for this page from the header, so it is there in the full drawing view too. */
function PageRunButton({ page, canRun }: { page: DrawingPageListItem; canRun: boolean }) {
  const { action, mutation, confirmDialog } = usePageRun(page, canRun)
  if (!action) return null
  return (
    <>
      <Button aria-label={`${action.label} — this page`} loading={mutation.isPending} onClick={action.onClick}>
        {action.label}
      </Button>
      {confirmDialog}
    </>
  )
}
