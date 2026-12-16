import { meetingDates } from './calendar.ts'
import { toMinutes } from './time.ts'
import type { Campus, Course, CourseGroup, Meeting, Schedule, UnavailableBlock } from './types.ts'

export interface Conflict {
  kind: 'overlap' | 'travel' | 'block'
  /** Course codes involved. */
  courses: string[]
  meetingIds: string[]
  message: string
  /** Shared dates. Empty for blocks, which apply every week. */
  dates: string[]
  /** True when at least one side has unknown teaching dates. */
  datesAssumed: boolean
}

export const meetingCampus = (m: Meeting, g: CourseGroup): Campus | null => m.campus ?? g.campus

const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }) =>
  toMinutes(a.start) < toMinutes(b.end) && toMinutes(b.start) < toMinutes(a.end)

function sharedDates(a: Meeting, b: Meeting): string[] {
  if (a.weekday !== b.weekday) return []
  const other = new Set(meetingDates(b))
  return meetingDates(a).filter((d) => other.has(d))
}

/** Conflicts between two groups: time overlaps and impossible campus changes on a shared date. */
export function groupConflicts(a: CourseGroup, b: CourseGroup, travelMinutes: number): Conflict[] {
  const found: Conflict[] = []
  for (const ma of a.meetings) {
    for (const mb of b.meetings) {
      if (ma.weekday !== mb.weekday) continue
      const overlap = overlaps(ma, mb)
      const ca = meetingCampus(ma, a)
      const cb = meetingCampus(mb, b)
      const gap = Math.max(toMinutes(mb.start) - toMinutes(ma.end), toMinutes(ma.start) - toMinutes(mb.end))
      const travel = !overlap && ca !== null && cb !== null && ca !== cb && gap < travelMinutes
      if (!overlap && !travel) continue
      const dates = sharedDates(ma, mb)
      if (!dates.length) continue
      found.push({
        kind: overlap ? 'overlap' : 'travel',
        courses: [a.courseCode, b.courseCode],
        meetingIds: [ma.id, mb.id],
        message: overlap
          ? `${a.courseCode} (${ma.start}–${ma.end}) overlaps ${b.courseCode} (${mb.start}–${mb.end})`
          : `Only ${gap} min between ${a.courseCode} in ${ca} and ${b.courseCode} in ${cb}; ${travelMinutes} min needed`,
        dates,
        datesAssumed: !ma.dateRanges.length || !mb.dateRanges.length,
      })
    }
  }
  return found
}

export function blockConflicts(group: CourseGroup, blocks: UnavailableBlock[]): Conflict[] {
  return group.meetings.flatMap((m) =>
    blocks
      .filter((b) => b.weekday === m.weekday && overlaps(b, m))
      .map((b) => ({
        kind: 'block' as const,
        courses: [group.courseCode],
        meetingIds: [m.id],
        message: `${group.courseCode} (${m.start}–${m.end}) falls in "${b.label}"`,
        dates: [],
        datesAssumed: false,
      })),
  )
}

/** Why a group cannot be relied on for conflict checks. Empty = usable. */
export function groupGaps(group: CourseGroup): string[] {
  const gaps: string[] = []
  if (!group.meetings.length) gaps.push('no class meetings recorded')
  if (!group.complete) gaps.push('marked as missing required meetings')
  if (group.meetings.some((m) => !m.dateRanges.length)) gaps.push('teaching dates unknown')
  if (group.meetings.some((m) => meetingCampus(m, group) === null)) gaps.push('campus unknown')
  return gaps
}

export type ScheduleStatus = 'empty' | 'conflict' | 'incomplete' | 'conflict-free'

export interface ScheduleCheck {
  status: ScheduleStatus
  conflicts: Conflict[]
  /** Missing timetable information, per course. */
  missing: { courseCode: string; reason: string }[]
}

export type GroupIndex = ReadonlyMap<string, CourseGroup>

export function selectedGroups(schedule: Pick<Schedule, 'items'>, groups: GroupIndex): CourseGroup[] {
  return schedule.items.flatMap((i) => {
    const g = i.groupId ? groups.get(i.groupId) : undefined
    return g && g.courseCode === i.courseCode ? [g] : []
  })
}

export function checkGroups(selected: CourseGroup[], blocks: UnavailableBlock[], travelMinutes: number): Conflict[] {
  const conflicts: Conflict[] = []
  selected.forEach((a, i) => {
    conflicts.push(...blockConflicts(a, blocks))
    for (const b of selected.slice(i + 1)) conflicts.push(...groupConflicts(a, b, travelMinutes))
  })
  return conflicts
}

export function checkSchedule(
  schedule: Pick<Schedule, 'items' | 'blocks'>,
  groups: GroupIndex,
  travelMinutes: number,
  courses?: ReadonlyMap<string, Course>,
): ScheduleCheck {
  const selected = selectedGroups(schedule, groups)
  const conflicts = checkGroups(selected, schedule.blocks, travelMinutes)
  const missing: ScheduleCheck['missing'] = []
  for (const item of schedule.items) {
    const g = selected.find((s) => s.courseCode === item.courseCode)
    if (courses && !courses.has(item.courseCode)) missing.push({ courseCode: item.courseCode, reason: 'not in the catalogue' })
    if (g) for (const reason of groupGaps(g)) missing.push({ courseCode: item.courseCode, reason })
    else {
      const known = [...groups.values()].some((x) => x.courseCode === item.courseCode)
      missing.push({ courseCode: item.courseCode, reason: known ? 'no group selected' : 'no timetable recorded' })
    }
  }
  const status: ScheduleStatus = !schedule.items.length
    ? 'empty'
    : conflicts.length
      ? 'conflict'
      : missing.length
        ? 'incomplete'
        : 'conflict-free'
  return { status, conflicts, missing }
}
