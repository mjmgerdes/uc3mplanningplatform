import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { CourseGroup, PlannerState, Schedule } from '../domain/types.ts'
import { editSchedule } from '../domain/scheduleOps.ts'
import type { PlannerStore } from '../store/store.ts'

export const PAGES = [
  ['catalogue', 'Catalogue'],
  ['builder', 'Schedule Builder'],
  ['compare', 'Schedule Comparison'],
  ['transfer', 'Transfer Tracker'],
  ['graduation', 'Graduation Progress'],
  ['data', 'Data Management'],
] as const
export type Page = (typeof PAGES)[number][0]

interface PlannerContext {
  store: PlannerStore
  state: PlannerState
  undoLabel: string | null
  redoLabel: string | null
  problem: string | null
  groups: ReadonlyMap<string, CourseGroup>
  groupsByCourse: ReadonlyMap<string, CourseGroup[]>
  active: Schedule | null
  update: PlannerStore['update']
  updateSchedule: (label: string, id: string, change: (s: Schedule) => Schedule, mergeKey?: string) => void
  page: Page
  go: (page: Page) => void
  /** Course shown in the detail drawer. */
  openCourse: string | null
  setOpenCourse: (code: string | null) => void
}

const Context = createContext<PlannerContext | null>(null)

const readPage = (): Page => PAGES.find(([id]) => `#/${id}` === window.location.hash)?.[0] ?? 'catalogue'

export function PlannerProvider({ store, children }: { store: PlannerStore; children: ReactNode }) {
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const [page, setPage] = useState<Page>(readPage)
  const [openCourse, setOpenCourse] = useState<string | null>(null)
  useEffect(() => {
    const onHash = () => {
      setPage(readPage())
      setOpenCourse(null)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const { state } = snap
  const groups = useMemo(() => new Map(state.groups.map((g) => [g.id, g])), [state.groups])
  const groupsByCourse = useMemo(() => {
    const map = new Map<string, CourseGroup[]>()
    const sorted = [...state.groups].sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }))
    for (const g of sorted) map.set(g.courseCode, [...(map.get(g.courseCode) ?? []), g])
    return map
  }, [state.groups])
  const value: PlannerContext = {
    store,
    state,
    undoLabel: snap.undoLabel,
    redoLabel: snap.redoLabel,
    problem: snap.problem,
    groups,
    groupsByCourse,
    active: state.schedules.find((s) => s.id === state.activeScheduleId) ?? null,
    update: store.update.bind(store),
    updateSchedule: (label, id, change, mergeKey) => store.update(label, (s) => editSchedule(s, id, change), mergeKey ?? null),
    page,
    go: (p) => {
      window.location.hash = `#/${p}`
    },
    openCourse,
    setOpenCourse,
  }
  return <Context value={value}>{children}</Context>
}

export function usePlanner(): PlannerContext {
  const value = useContext(Context)
  if (!value) throw new Error('usePlanner must be used inside PlannerProvider')
  return value
}
