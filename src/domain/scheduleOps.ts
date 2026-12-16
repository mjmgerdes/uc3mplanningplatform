import { UNAVAILABLE_CODES } from './courses.ts'
import type { CourseGroup, PlannerState, Schedule, ScheduleItem } from './types.ts'

export const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

export function makeSchedule(name: string, partial: Partial<Schedule> = {}): Schedule {
  const now = new Date().toISOString()
  return { id: newId('schedule'), name, favorite: false, items: [], blocks: [], notes: '', createdAt: now, updatedAt: now, ...partial }
}

export function uniqueName(base: string, schedules: Schedule[]): string {
  const names = new Set(schedules.map((s) => s.name))
  if (!names.has(base)) return base
  for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`
}

export function editSchedule(state: PlannerState, id: string, change: (s: Schedule) => Schedule): PlannerState {
  let changed = false
  const schedules = state.schedules.map((s) => {
    if (s.id !== id) return s
    const next = change(s)
    if (next === s) return s
    changed = true
    return { ...next, updatedAt: new Date().toISOString() }
  })
  return changed ? { ...state, schedules } : state
}

export function addSchedule(state: PlannerState, schedule: Schedule): PlannerState {
  return { ...state, schedules: [...state.schedules, schedule], activeScheduleId: schedule.id }
}

export function duplicateSchedule(state: PlannerState, id: string): PlannerState {
  const source = state.schedules.find((s) => s.id === id)
  if (!source) return state
  const copy = makeSchedule(uniqueName(`${source.name} copy`, state.schedules), {
    items: source.items, blocks: source.blocks, notes: source.notes,
  })
  return addSchedule(state, copy)
}

export function deleteSchedule(state: PlannerState, id: string): PlannerState {
  const schedules = state.schedules.filter((s) => s.id !== id)
  const activeScheduleId = state.activeScheduleId === id ? (schedules[0]?.id ?? null) : state.activeScheduleId
  return { ...state, schedules, activeScheduleId }
}

/** A course can appear once per schedule. A sole known group is not chosen automatically. */
export function addCourse(schedule: Schedule, courseCode: string): Schedule {
  if (UNAVAILABLE_CODES.has(courseCode) || schedule.items.some((i) => i.courseCode === courseCode)) return schedule
  return { ...schedule, items: [...schedule.items, { courseCode, groupId: null, courseLocked: false, groupLocked: false }] }
}

export function removeCourse(schedule: Schedule, courseCode: string): Schedule {
  const item = schedule.items.find((i) => i.courseCode === courseCode)
  if (!item || item.courseLocked) return schedule
  return { ...schedule, items: schedule.items.filter((i) => i !== item) }
}

export function editItem(schedule: Schedule, courseCode: string, change: Partial<ScheduleItem>): Schedule {
  return { ...schedule, items: schedule.items.map((i) => (i.courseCode === courseCode ? { ...i, ...change } : i)) }
}

/** Choose a group. Ignored while the group is locked or when the group belongs to another course. */
export function selectGroup(schedule: Schedule, courseCode: string, group: CourseGroup | null): Schedule {
  const item = schedule.items.find((i) => i.courseCode === courseCode)
  if (!item || item.groupLocked || (group && group.courseCode !== courseCode)) return schedule
  return editItem(schedule, courseCode, { groupId: group?.id ?? null })
}

export function toggleCourseLock(schedule: Schedule, courseCode: string): Schedule {
  const item = schedule.items.find((i) => i.courseCode === courseCode)
  return item ? editItem(schedule, courseCode, { courseLocked: !item.courseLocked }) : schedule
}

/** Locking a group also locks its course. Requires a selected group. */
export function toggleGroupLock(schedule: Schedule, courseCode: string): Schedule {
  const item = schedule.items.find((i) => i.courseCode === courseCode)
  if (!item || (!item.groupLocked && !item.groupId)) return schedule
  return editItem(schedule, courseCode, item.groupLocked ? { groupLocked: false } : { groupLocked: true, courseLocked: true })
}

/** Merge imported groups by id, and delete groups while clearing schedule selections that used them. */
export function mergeGroups(state: PlannerState, incoming: CourseGroup[]): PlannerState {
  if (!incoming.length) return state
  const byId = new Map(state.groups.map((g) => [g.id, g]))
  for (const g of incoming) byId.set(g.id, g)
  return { ...state, groups: [...byId.values()] }
}

export function deleteGroup(state: PlannerState, groupId: string): PlannerState {
  const { [Object.keys(state.preferences.lockedGroups).find((c) => state.preferences.lockedGroups[c] === groupId) ?? '']: _gone, ...lockedGroups } =
    state.preferences.lockedGroups
  return {
    ...state,
    groups: state.groups.filter((g) => g.id !== groupId),
    preferences: { ...state.preferences, lockedGroups },
    schedules: state.schedules.map((s) =>
      s.items.some((i) => i.groupId === groupId)
        ? { ...s, items: s.items.map((i) => (i.groupId === groupId ? { ...i, groupId: null, groupLocked: false } : i)) }
        : s,
    ),
  }
}
