/** Line icons. Decorative: the link or button beside one names it (give icon-only buttons an
 *  aria-label). The steel ones follow the pictures Tekla users already know (I-profile beam,
 *  upright column, grid with bubbles) without copying Tekla's artwork. */

type Part = string | { d: string; width?: number; fill?: boolean; dash?: string }

const PATHS = {
  // Navigation
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  projects: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  users: 'M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6M21 19v-1a4 4 0 0 0-3-3.9M15 4.1a3 3 0 0 1 0 5.8',
  sections: 'M5 4h14M5 20h14M12 4v16', // a steel I-section
  templates: 'M4 6h16v4H4zM4 14h10v4H4zM18 14v4M16 16h4', // stacked plates, one more to add
  operations: 'M3 12h4l3-8 4 16 3-8h4',
  drawing: 'M5 3h10l4 4v14H5zM15 3v4h4M8 12h8M8 16h5', // a sheet with a folded corner
  chevron: 'M9 6l6 6-6 6',
  // Steel
  beam: [
    'M3 15.5 14 9l7 2.2L10 17.7z',
    'M3 15.5v2.2l7 2.2v-2.2',
    'M10 19.9 21 13.4v-2.2',
    'M6.5 13.4v-3L17.5 4 21 5.1v6.1',
    'M6.5 10.4 10 11.5l11-6.4',
  ],
  column: ['M8 3h8M8 21h8M12 3v18', { d: 'M6 3h12M6 21h12', width: 2.6 }],
  grid: ['M8 6v15M16 6v15M3 11h18M3 17h18', 'M10 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0M18 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0'],
  gridPick: [{ d: 'M7 3v18M3 8h18', dash: '2.5 2.5' }, { d: 'm12 12 8 3-3.5 1.5L15 20z', fill: true }],
  thickness: [{ d: 'M4 6h16', width: 1 }, { d: 'M4 11h16', width: 2.4 }, { d: 'M4 17.5h16', width: 4.4 }],
  boxSelect: [{ d: 'M4 3h12a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', dash: '3 2.5' }, { d: 'm13 13 8 3-3.5 1.5L16 21z', fill: true }],
  cube: ['m12 3 8 4.5v9L12 21l-8-4.5v-9z', 'm4 7.5 8 4.5 8-4.5M12 12v9'],
  tekla: [{ d: 'M4 5h9M8.5 5v9', width: 2.6 }, 'M13 16h7m-3-3 3 3-3 3', 'M4 19h5'],
  abmAdd: ['M3 6a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', 'M6.5 9h6M6.5 13h6M6.5 17h3', { d: 'M20 13v6m-3-3h6', width: 2 }],
  abm: ['M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M8 8h8M8 12h8M8 16h5'],
  panel: ['M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', 'M15 4v16'],
  pages: ['M4 6h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z', 'M10.5 6h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z', 'M17 6h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z'],
  download: 'M12 4v11m-4.5-4.5L12 15l4.5-4.5M5 20h14',
  upload: 'M12 16V5m-4.5 4.5L12 5l4.5 4.5M5 20h14',
  run: { d: 'M7 4.5v15l12-7.5z', fill: true },
  rerun: ['M20 12a8 8 0 1 1-2.6-5.9', 'M20 4v5h-5'],
  // General
  undo: ['M9 7 4 12l5 5', 'M4 12h10a5 5 0 0 1 0 10h-2'],
  redo: ['m15 7 5 5-5 5', 'M20 12H10a5 5 0 0 0 0 10h2'],
  edit: ['m4 20 4-1L19 8l-3-3L5 16z', 'm14 7 3 3'],
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  close: 'M6 6l12 12M18 6 6 18',
  back: 'M15 5l-7 7 7 7',
  next: 'm9 5 7 7-7 7',
  plus: 'M12 5v14M5 12h14',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M20 20l-4-4',
  check: 'm5 12.5 4.5 4.5L19 7',
  warn: ['M12 4 2.5 20h19z', 'M12 10v4.5M12 17.5v.1'],
  eye: ['M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z', 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0'],
  lock: ['M7 11h10a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2z', 'M8 11V8a4 4 0 0 1 8 0v3'],
  fitPlan: ['M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', 'M9 9h6v6H9z'], // fit, with the plan inside
  zoomIn: ['M11 4.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13', 'm16 16 4.5 4.5M11 8v6M8 11h6'],
  zoomOut: ['M11 4.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13', 'm16 16 4.5 4.5M8 11h6'],
  more: [
    { d: 'M6.3 12a1.3 1.3 0 1 1-2.6 0 1.3 1.3 0 0 1 2.6 0', fill: true },
    { d: 'M13.3 12a1.3 1.3 0 1 1-2.6 0 1.3 1.3 0 0 1 2.6 0', fill: true },
    { d: 'M20.3 12a1.3 1.3 0 1 1-2.6 0 1.3 1.3 0 0 1 2.6 0', fill: true },
  ],
} as const satisfies Record<string, Part | readonly Part[]>

export type IconName = keyof typeof PATHS

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const parts: readonly Part[] = (Array.isArray(PATHS[name]) ? PATHS[name] : [PATHS[name]]) as readonly Part[]
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {parts.map((part, i) => {
        const p = typeof part === 'string' ? { d: part } : part
        return (
          <path
            key={i}
            d={p.d}
            strokeWidth={'width' in p ? p.width : undefined}
            fill={'fill' in p && p.fill ? 'currentColor' : undefined}
            strokeDasharray={'dash' in p ? p.dash : undefined}
          />
        )
      })}
    </svg>
  )
}
