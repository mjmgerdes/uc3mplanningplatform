import { teachingDates, TEACHING_WEEKS } from './calendar.ts'
import { meetingCampus } from './conflicts.ts'
import { addDays, toMinutes } from './time.ts'
import type { CourseGroup, Weekday } from './types.ts'

export interface TimetableMetrics {
  /** Weekdays with at least one class during the term. */
  campusDays: Weekday[]
  /** Average days with class per teaching week. */
  averageDaysPerWeek: number
  earliest: string | null
  latest: string | null
  /** Average idle minutes between classes per teaching week. */
  gapMinutesPerWeek: number
  /** Share of all class sessions that begin before the early threshold. */
  earlyShare: number
  /** Teaching weeks in which Monday / Friday has no class. */
  freeMondays: number
  freeFridays: number
  sessions: number
}

/** Metrics over real teaching dates, so classes limited to some weeks only count in those weeks. */
export function timetableMetrics(groups: CourseGroup[], earlyThreshold = '10:00'): TimetableMetrics {
  const byDate = new Map<string, { start: number; end: number }[]>()
  const days = new Set<Weekday>()
  const early = toMinutes(earlyThreshold)
  let earliest = Infinity
  let latest = -Infinity
  let sessions = 0
  let earlySessions = 0
  for (const g of groups) {
    for (const m of g.meetings) {
      const start = toMinutes(m.start)
      const end = toMinutes(m.end)
      for (const date of teachingDates(m, meetingCampus(m, g))) {
        const list = byDate.get(date)
        if (list) list.push({ start, end })
        else byDate.set(date, [{ start, end }])
        days.add(m.weekday)
        earliest = Math.min(earliest, start)
        latest = Math.max(latest, end)
        sessions++
        if (start < early) earlySessions++
      }
    }
  }
  let gaps = 0
  for (const list of byDate.values()) {
    list.sort((a, b) => a.start - b.start)
    let end = list[0]!.end
    for (const s of list.slice(1)) {
      gaps += Math.max(0, s.start - end)
      end = Math.max(end, s.end)
    }
  }
  const weeks = TEACHING_WEEKS.length
  const free = (offset: number) => TEACHING_WEEKS.filter((w) => !byDate.has(addDays(w.monday, offset))).length
  const text = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
  return {
    campusDays: [...days].sort(),
    averageDaysPerWeek: byDate.size / weeks,
    earliest: sessions ? text(earliest) : null,
    latest: sessions ? text(latest) : null,
    gapMinutesPerWeek: gaps / weeks,
    earlyShare: sessions ? earlySessions / sessions : 0,
    freeMondays: free(0),
    freeFridays: free(4),
    sessions,
  }
}
