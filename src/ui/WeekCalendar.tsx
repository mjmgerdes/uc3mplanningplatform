import { meetsInWeek, nonTeachingReason } from '../domain/calendar.ts'
import { meetingCampus, type Conflict } from '../domain/conflicts.ts'
import { addDays, fromMinutes, shortDate, toMinutes, WEEKDAYS } from '../domain/time.ts'
import type { CourseGroup, Meeting, UnavailableBlock } from '../domain/types.ts'
import { titleOf } from './bits.tsx'

export const COURSE_COLORS = 8

interface Placed {
  meeting: Meeting
  group: CourseGroup
  color: number
  start: number
  end: number
  lane: number
  lanes: number
}

/** Put simultaneous meetings side by side. */
function placeDay(entries: Omit<Placed, 'lane' | 'lanes'>[]): Placed[] {
  const sorted = [...entries].sort((a, b) => a.start - b.start || b.end - a.end)
  const out: Placed[] = []
  let cluster: Placed[] = []
  let laneEnds: number[] = []
  const flush = () => {
    cluster.forEach((p) => (p.lanes = laneEnds.length))
    out.push(...cluster)
    cluster = []
    laneEnds = []
  }
  for (const e of sorted) {
    if (cluster.length && e.start >= Math.max(...laneEnds)) flush()
    let lane = laneEnds.findIndex((end) => end <= e.start)
    if (lane < 0) lane = laneEnds.length
    laneEnds[lane] = e.end
    cluster.push({ ...e, lane, lanes: 1 })
  }
  flush()
  return out
}

export function WeekCalendar({ groups, colors, blocks, conflicts, monday, compact = false, onOpen }: {
  groups: CourseGroup[]
  /** Course code → color index. */
  colors: ReadonlyMap<string, number>
  blocks: UnavailableBlock[]
  conflicts: Conflict[]
  /** Null shows every class in the term. */
  monday: string | null
  compact?: boolean
  onOpen?: (code: string) => void
}) {
  const shown = groups.flatMap((g) => g.meetings.filter((m) => !monday || meetsInWeek(m, monday)).map((meeting) => ({
    meeting, group: g, color: colors.get(g.courseCode) ?? 0, start: toMinutes(meeting.start), end: toMinutes(meeting.end),
  })))
  const spans = [...shown, ...blocks.map((b) => ({ start: toMinutes(b.start), end: toMinutes(b.end) }))]
  const first = Math.min(9 * 60, ...spans.map((s) => s.start))
  const last = Math.max(19 * 60, ...spans.map((s) => s.end))
  const from = Math.floor(first / 60)
  const to = Math.ceil(last / 60)
  const total = (to - from) * 60
  const pct = (m: number) => `${((m - from * 60) / total) * 100}%`
  const weekend = [...shown.map((s) => s.meeting.weekday), ...blocks.map((b) => b.weekday)]
  const days = WEEKDAYS.filter((d) => d.id <= 5 || weekend.includes(d.id))
  const inWeek = (dates: string[]) => !monday || dates.some((d) => d >= monday && d <= addDays(monday, 6))
  const bad = new Set(conflicts.filter((c) => !c.dates.length || inWeek(c.dates)).flatMap((c) => c.meetingIds.map((id, i) => `${c.courses[i] ?? c.courses[0]}|${id}`)))
  const hours = Array.from({ length: to - from + 1 }, (_, i) => from + i)

  return (
    <div className={compact ? 'calendar compact' : 'calendar'} style={{ '--hours': to - from, '--days': days.length } as React.CSSProperties}>
      <div className="cal-head">
        <span />
        {days.map((d) => (
          <span key={d.id}>
            {compact ? d.short : d.name}
            {monday && !compact && <small>{shortDate(addDays(monday, d.id - 1))}</small>}
          </span>
        ))}
      </div>
      <div className="cal-body">
        <div className="cal-times" aria-hidden="true">
          {hours.map((h) => <span key={h} style={{ top: pct(h * 60) }}>{fromMinutes(h * 60)}</span>)}
        </div>
        {days.map((d) => {
          const holiday = monday && nonTeachingReason(addDays(monday, d.id - 1), groups[0]?.campus ?? null)
          return (
            <div key={d.id} className="cal-day" role="group" aria-label={d.name}>
              {holiday && !compact && <span className="cal-holiday">{holiday}</span>}
              {blocks.filter((b) => b.weekday === d.id).map((b) => (
                <div key={b.id} className="cal-block" style={{ top: pct(toMinutes(b.start)), height: `${((toMinutes(b.end) - toMinutes(b.start)) / total) * 100}%` }}>
                  {!compact && `${b.label} ${b.start}–${b.end}`}
                </div>
              ))}
              {placeDay(shown.filter((s) => s.meeting.weekday === d.id)).map((p) => {
                const m = p.meeting
                const rooms = [...new Set(m.dateRanges.filter((r) => !monday || (r.start <= addDays(monday, 6) && r.end >= monday)).map((r) => r.room).filter(Boolean))]
                const conflict = bad.has(`${p.group.courseCode}|${m.id}`)
                const name = titleOf(p.group.courseCode)
                return (
                  <button
                    key={`${p.group.id}-${m.id}`}
                    className={`cal-class color-${p.color % COURSE_COLORS}${conflict ? ' conflict' : ''}`}
                    style={{ top: pct(p.start), height: `${((p.end - p.start) / total) * 100}%`, left: `${(p.lane / p.lanes) * 100}%`, width: `${100 / p.lanes}%` }}
                    onClick={() => onOpen?.(p.group.courseCode)}
                    title={`${name}, group ${p.group.label}\n${m.start}–${m.end} ${m.kind}\n${[...rooms, meetingCampus(m, p.group)].filter(Boolean).join(', ')}${conflict ? '\nConflict' : ''}`}
                    tabIndex={compact ? -1 : undefined}
                  >
                    {compact ? <b>{p.group.courseCode}</b> : (
                      <>
                        <b>{name}</b>
                        <span className="time">{m.start}–{m.end}</span>
                        <span>{m.kind}, gr. {p.group.label}{rooms.length ? `, ${rooms.join(' / ')}` : ''}</span>
                        {conflict && <span className="flag">Conflict</span>}
                      </>
                    )}
                  </button>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}
