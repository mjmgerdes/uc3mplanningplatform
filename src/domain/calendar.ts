import type { Campus, Meeting } from './types.ts'
import { addDays, weekdayOf } from './time.ts'

/**
 * UC3M bachelor's academic calendar 2026/27, second semester.
 * Source: https://uc3m.es/bachelor-degree/practical-information/calendar-schedules
 * (PDF "academic-year 2026-2027 bachelor-degree v4", updated 25 Nov 2026; holidays marked provisional there).
 */
export const CALENDAR_SOURCE = 'https://uc3m.es/bachelor-degree/practical-information/calendar-schedules'
export const TERM_START = '2027-01-26'
export const TERM_END = '2027-05-07'

const NON_TEACHING: { start: string; end: string; campus?: Campus; label: string }[] = [
  { start: '2027-03-19', end: '2027-03-19', label: 'Public holiday' },
  { start: '2027-03-22', end: '2027-03-29', label: 'Easter break' },
  { start: '2027-04-30', end: '2027-04-30', campus: 'Colmenarejo', label: 'Local holiday (Colmenarejo)' },
  { start: '2027-05-06', end: '2027-05-06', campus: 'Getafe', label: 'Local holiday (Getafe)' },
]

export interface TeachingWeek {
  /** Official UC3M week number. */
  number: number
  monday: string
}

/** The 14 official teaching weeks. The week of 22 March is the break and has no number. */
export const TEACHING_WEEKS: TeachingWeek[] = (() => {
  const weeks: TeachingWeek[] = []
  for (let monday = '2027-01-25'; monday <= TERM_END; monday = addDays(monday, 7)) {
    if (monday !== '2027-03-22') weeks.push({ number: weeks.length + 1, monday })
  }
  return weeks
})()

export function nonTeachingReason(date: string, campus: Campus | null): string | null {
  const hit = NON_TEACHING.find((n) => date >= n.start && date <= n.end && (!n.campus || n.campus === campus))
  return hit?.label ?? null
}

const cache = new WeakMap<Meeting, string[]>()

/** Dates the source lists for a meeting. With unknown dates the whole term is assumed. */
export function meetingDates(meeting: Meeting): string[] {
  const hit = cache.get(meeting)
  if (hit) return hit
  const ranges = meeting.dateRanges.length ? meeting.dateRanges : [{ start: TERM_START, end: TERM_END }]
  const dates = new Set<string>()
  for (const r of ranges) {
    let d = addDays(r.start, (meeting.weekday - weekdayOf(r.start) + 7) % 7)
    for (; d <= r.end; d = addDays(d, 7)) dates.add(d)
  }
  const sorted = [...dates].sort()
  cache.set(meeting, sorted)
  return sorted
}

/** Listed dates minus days on which UC3M does not teach. */
export function teachingDates(meeting: Meeting, campus: Campus | null): string[] {
  return meetingDates(meeting).filter((d) => !nonTeachingReason(d, campus))
}

export function meetsInWeek(meeting: Meeting, monday: string): boolean {
  return meetingDates(meeting).includes(addDays(monday, meeting.weekday - 1))
}

/** Parse teaching weeks such as "1-8, 10" into date ranges. */
export function weeksToRanges(text: string): { start: string; end: string }[] {
  return text.split(/[,;]/).map((part) => {
    const m = /^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(part)
    const a = m && TEACHING_WEEKS[Number(m[1]) - 1]
    const b = m && TEACHING_WEEKS[Number(m[2] ?? m[1]) - 1]
    if (!a || !b || b.monday < a.monday) throw new Error(`Invalid teaching weeks "${part.trim()}" (use 1–${TEACHING_WEEKS.length})`)
    return { start: a.monday, end: addDays(b.monday, 6) }
  })
}
