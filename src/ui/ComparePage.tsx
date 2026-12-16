import { useState } from 'react'
import { TEACHING_WEEKS } from '../domain/calendar.ts'
import { dayShort, formatDuration } from '../domain/time.ts'
import type { Schedule } from '../domain/types.ts'
import { duplicateSchedule } from '../domain/scheduleOps.ts'
import { CheckStatus, titleOf } from './bits.tsx'
import { usePlanner } from './context.tsx'
import { summarize, type ScheduleSummary } from './useScheduleSummary.ts'
import { WeekCalendar } from './WeekCalendar.tsx'

const MAX = 4
let remembered: string[] | null = null

interface Row {
  label: string
  show: (s: ScheduleSummary) => string
  /** Lower is better unless `high`. Omitted = not ranked. */
  rank?: (s: ScheduleSummary) => number
  high?: boolean
  /** Only comparable when every class time is known. */
  needsTimes?: boolean
}
const weeks = TEACHING_WEEKS.length
const ROWS: Row[] = [
  { label: 'ECTS', show: (s) => String(s.ects) },
  { label: 'Verified UM credits', show: (s) => `${s.um.credits}${s.um.unverified.length ? ` (${s.um.unverified.length} not verified)` : ''}`, rank: (s) => s.um.credits, high: true },
  { label: 'Requirements confirmed', show: (s) => `${s.coverage.filter((c) => c.satisfied).length} of ${s.coverage.length}`, rank: (s) => s.coverage.filter((c) => c.satisfied).length, high: true },
  { label: 'Requirements partly approved', show: (s) => String(s.coverage.filter((c) => !c.satisfied && (c.level === 'partial' || c.level === 'confirmed')).length), rank: (s) => s.coverage.filter((c) => !c.satisfied && (c.level === 'partial' || c.level === 'confirmed')).length, high: true },
  { label: 'Conflicts', show: (s) => String(s.check.conflicts.length), rank: (s) => s.check.conflicts.length, needsTimes: true },
  { label: 'Campus days', show: (s) => s.metrics.campusDays.map(dayShort).join(' ') || '–', rank: (s) => s.metrics.averageDaysPerWeek, needsTimes: true },
  { label: 'Average days per week', show: (s) => s.metrics.averageDaysPerWeek.toFixed(1), rank: (s) => s.metrics.averageDaysPerWeek, needsTimes: true },
  { label: 'Free Mondays', show: (s) => `${s.metrics.freeMondays} of ${weeks}`, rank: (s) => s.metrics.freeMondays, high: true, needsTimes: true },
  { label: 'Free Fridays', show: (s) => `${s.metrics.freeFridays} of ${weeks}`, rank: (s) => s.metrics.freeFridays, high: true, needsTimes: true },
  { label: 'Earliest class', show: (s) => s.metrics.earliest ?? '–', rank: (s) => -Number((s.metrics.earliest ?? '00:00').replace(':', '')), needsTimes: true },
  { label: 'Latest finish', show: (s) => s.metrics.latest ?? '–', rank: (s) => Number((s.metrics.latest ?? '99:99').replace(':', '')), needsTimes: true },
  { label: 'Gaps per week', show: (s) => formatDuration(s.metrics.gapMinutesPerWeek), rank: (s) => s.metrics.gapMinutesPerWeek, needsTimes: true },
  { label: 'Average difficulty', show: (s) => (s.difficulty ? `${s.difficulty.average.toFixed(1)} (${s.difficulty.rated} rated)` : 'Not rated') },
]

export function ComparePage() {
  const { state, groups, update, setOpenCourse, go } = usePlanner()
  const [chosen, setChosenState] = useState<string[]>(() => remembered ?? state.schedules.slice(0, 3).map((s) => s.id))
  const setChosen = (ids: string[]) => {
    remembered = ids
    setChosenState(ids)
  }
  const shown = chosen.flatMap((id) => state.schedules.find((s) => s.id === id) ?? [])
  const columns: { schedule: Schedule; summary: ScheduleSummary }[] = shown.map((schedule) => ({ schedule, summary: summarize(schedule, state, groups) }))
  // One color per course across every column.
  const colors = new Map([...new Set(columns.flatMap((c) => c.summary.codes))].map((code, i) => [code, i]))
  const complete = (s: ScheduleSummary) => s.codes.length > 0 && !s.check.missing.length

  const best = (row: Row): number | null => {
    if (!row.rank || columns.length < 2) return null
    // A schedule with unknown class times cannot win a timetable comparison.
    const eligible = columns.filter((c) => !row.needsTimes || complete(c.summary))
    const values = eligible.map((c) => row.rank!(c.summary))
    if (values.length < 2 || new Set(values).size < 2) return null
    return row.high ? Math.max(...values) : Math.min(...values)
  }

  return (
    <div className="page full">
      <h1>Schedule Comparison</h1>
      <div className="chips" role="group" aria-label="Schedules to compare">
        {state.schedules.map((s) => (
          <label key={s.id} className="tick">
            <input type="checkbox" checked={chosen.includes(s.id)} disabled={!chosen.includes(s.id) && shown.length >= MAX} onChange={() => setChosen(chosen.includes(s.id) ? chosen.filter((x) => x !== s.id) : [...shown.map((x) => x.id), s.id])} />
            {s.favorite && '★ '}{s.name}
          </label>
        ))}
        <span className="muted">Up to {MAX}</span>
      </div>
      {columns.length === 0 ? (
        <p className="empty">{state.schedules.length ? 'Choose schedules above to compare them.' : 'Save a schedule in the Schedule Builder first.'}</p>
      ) : (
        <div className="table-scroll">
          <table className="compare">
            <thead>
              <tr>
                <td />
                {columns.map(({ schedule }) => (
                  <th key={schedule.id} scope="col">
                    {schedule.name}
                    <div className="row">
                      <button onClick={() => { update('Switch schedule', (s) => ({ ...s, activeScheduleId: schedule.id }), 'switch'); go('builder') }}>Edit</button>
                      <button onClick={() => update('Duplicate schedule', (s) => duplicateSchedule(s, schedule.id))}>Duplicate</button>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr><th scope="row">Week</th>{columns.map(({ schedule, summary }) => <td key={schedule.id}><WeekCalendar compact groups={summary.selected} colors={colors} blocks={schedule.blocks} conflicts={summary.check.conflicts} monday={null} onOpen={setOpenCourse} /></td>)}</tr>
              <tr><th scope="row">Status</th>{columns.map(({ schedule, summary }) => <td key={schedule.id}><CheckStatus check={summary.check} /></td>)}</tr>
              {ROWS.map((row) => {
                const top = best(row)
                return (
                  <tr key={row.label}>
                    <th scope="row">{row.label}</th>
                    {columns.map(({ schedule, summary }) => {
                      const wins = top !== null && (!row.needsTimes || complete(summary)) && row.rank!(summary) === top
                      return <td key={schedule.id} className={wins ? 'best' : undefined}>{row.show(summary)}{wins && <span className="best-tag"> best</span>}{row.needsTimes && !complete(summary) && <small className="muted"> known times only</small>}</td>
                    })}
                  </tr>
                )
              })}
              <tr><th scope="row">Courses</th>{columns.map(({ schedule, summary }) => (
                <td key={schedule.id}><ul className="plain">{schedule.items.map((i) => <li key={i.courseCode}>{titleOf(i.courseCode)} <small>{summary.selected.find((g) => g.courseCode === i.courseCode)?.label ? `gr. ${summary.selected.find((g) => g.courseCode === i.courseCode)!.label}` : 'no group'}</small></li>)}</ul></td>
              ))}</tr>
              <tr><th scope="row">Notes</th>{columns.map(({ schedule }) => <td key={schedule.id} className="notes">{schedule.notes}</td>)}</tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
