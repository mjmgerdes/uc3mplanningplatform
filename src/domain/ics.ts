import { teachingDates } from './calendar.ts'
import { meetingCampus, selectedGroups, type GroupIndex } from './conflicts.ts'
import { courseTitle } from './courses.ts'
import { addDays } from './time.ts'
import type { Course, Schedule } from './types.ts'

const escape = (s: string) => s.replace(/([\\;,])/g, '\\$1').replace(/\r?\n/g, '\\n')

/** Fold to 75 octets per RFC 5545 without splitting a multi-byte character. */
function fold(line: string): string {
  const encoder = new TextEncoder()
  let out = ''
  let width = 0
  for (const ch of line) {
    const size = encoder.encode(ch).length
    if (width + size > 75) {
      out += '\r\n '
      width = 1
    }
    out += ch
    width += size
  }
  return out
}

const VTIMEZONE = [
  'BEGIN:VTIMEZONE', 'TZID:Europe/Madrid',
  'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
  'END:VTIMEZONE',
]

export interface IcsExport {
  text: string
  events: number
  /** Classes left out because their teaching dates are unknown, and courses without a group. */
  skipped: string[]
}

export function scheduleToIcs(schedule: Schedule, groups: GroupIndex, courses: ReadonlyMap<string, Course>, now = new Date()): IcsExport {
  const stamp = now.toISOString().replace(/[-:]|\.\d+/g, '')
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//UC3M Planner//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${escape(schedule.name)}`, ...VTIMEZONE]
  const skipped: string[] = []
  let events = 0
  const selected = selectedGroups(schedule, groups)
  for (const item of schedule.items) {
    const group = selected.find((g) => g.courseCode === item.courseCode)
    if (!group) {
      skipped.push(`${item.courseCode}: no timetabled group selected`)
      continue
    }
    const title = courseTitle(courses.get(item.courseCode), item.courseCode)
    for (const m of group.meetings) {
      if (!m.dateRanges.length) {
        skipped.push(`${item.courseCode} group ${group.label}, ${m.start}: teaching dates unknown`)
        continue
      }
      const campus = meetingCampus(m, group)
      m.dateRanges.forEach((range, i) => {
        const dates = teachingDates({ ...m, dateRanges: [range] }, campus)
        const first = dates[0]
        const last = dates.at(-1)
        if (!first || !last) return
        const at = (d: string, t: string) => `${d.replaceAll('-', '')}T${t.replace(':', '')}00`
        lines.push(
          'BEGIN:VEVENT',
          `UID:${escape(`${schedule.id}-${m.id}-${i}`).replaceAll(' ', '_')}@uc3m-planner`,
          `DTSTAMP:${stamp}`,
          `DTSTART;TZID=Europe/Madrid:${at(first, m.start)}`,
          `DTEND;TZID=Europe/Madrid:${at(first, m.end)}`,
        )
        if (last > first) lines.push(`RRULE:FREQ=WEEKLY;UNTIL=${last.replaceAll('-', '')}T225959Z`)
        for (let d = first; d < last; d = addDays(d, 7)) {
          if (!dates.includes(d)) lines.push(`EXDATE;TZID=Europe/Madrid:${at(d, m.start)}`)
        }
        lines.push(
          `SUMMARY:${escape(`${title} (${m.kind})`)}`,
          `LOCATION:${escape([range.room, campus && `UC3M ${campus}`].filter(Boolean).join(', '))}`,
          `DESCRIPTION:${escape(`UC3M ${item.courseCode}, group ${group.label}`)}`,
          'END:VEVENT',
        )
        events++
      })
    }
  }
  lines.push('END:VCALENDAR')
  return { text: lines.map(fold).join('\r\n') + '\r\n', events, skipped }
}
