import { useState } from 'react'
import { courseMap } from '../data/catalogue.ts'
import { TEACHING_WEEKS } from '../domain/calendar.ts'
import { travelBuffer } from '../domain/generator.ts'
import { groupConflicts, blockConflicts, groupGaps } from '../domain/conflicts.ts'
import { scheduleToIcs } from '../domain/ics.ts'
import * as ops from '../domain/scheduleOps.ts'
import { addDays, dayName, dayShort, shortDate, WEEKDAYS } from '../domain/time.ts'
import type { CourseGroup, Schedule, UnavailableBlock, Weekday } from '../domain/types.ts'
import { CheckStatus, CoursePicker, download, fileSafe, titleOf } from './bits.tsx'
import { usePlanner } from './context.tsx'
import { GeneratorPanel } from './GeneratorPanel.tsx'
import { useScheduleSummary, type ScheduleSummary } from './useScheduleSummary.ts'
import { COURSE_COLORS, WeekCalendar } from './WeekCalendar.tsx'

export const groupTimes = (g: CourseGroup) =>
  [...g.meetings].sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start)).map((m) => `${dayShort(m.weekday)} ${m.start}`).join(', ') || 'no times'

export function BlockForm({ onAdd }: { onAdd: (b: UnavailableBlock) => void }) {
  const [draft, setDraft] = useState({ label: '', weekday: 5 as Weekday, start: '09:00', end: '21:00' })
  return (
    <form className="row block-form" onSubmit={(e) => {
      e.preventDefault()
      if (draft.end <= draft.start) return
      onAdd({ ...draft, label: draft.label.trim() || 'Unavailable', id: ops.newId('block') })
      setDraft({ ...draft, label: '' })
    }}>
      <input aria-label="Reason" placeholder="Reason" value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} />
      <select aria-label="Day" value={draft.weekday} onChange={(e) => setDraft({ ...draft, weekday: Number(e.target.value) as Weekday })}>
        {WEEKDAYS.slice(0, 6).map((d) => <option key={d.id} value={d.id}>{d.short}</option>)}
      </select>
      <input type="time" required aria-label="From" value={draft.start} onChange={(e) => setDraft({ ...draft, start: e.target.value })} />
      <input type="time" required aria-label="To" min={draft.start} value={draft.end} onChange={(e) => setDraft({ ...draft, end: e.target.value })} />
      <button disabled={draft.end <= draft.start}>Block</button>
    </form>
  )
}

export function BlockList({ blocks, onRemove }: { blocks: UnavailableBlock[]; onRemove: (id: string) => void }) {
  return (
    <ul className="plain">
      {blocks.map((b) => (
        <li key={b.id} className="row">
          <span className="grow">{b.label}, {dayName(b.weekday)} {b.start}–{b.end}</span>
          <button onClick={() => onRemove(b.id)} aria-label={`Remove ${b.label}`}>Remove</button>
        </li>
      ))}
    </ul>
  )
}

function Metrics({ summary }: { summary: ScheduleSummary }) {
  const { metrics: m, um, coverage } = summary
  const known = m.sessions > 0
  const confirmed = coverage.filter((c) => c.satisfied).length
  const cells: [string, string, string?][] = [
    ['ECTS', String(summary.ects)],
    ['Verified UM credits', String(um.credits), um.unverified.length ? `${um.unverified.length} not verified` : undefined],
    ['Campus days', known ? m.campusDays.map(dayShort).join(' ') : '–', known ? `${m.averageDaysPerWeek.toFixed(1)} in an average week` : undefined],
    ['Earliest class', m.earliest ?? '–'],
    ['Latest finish', m.latest ?? '–'],
    ['Conflicts', String(summary.check.conflicts.length), summary.check.missing.length ? 'some times unknown' : undefined],
    ['Requirements confirmed', `${confirmed} of ${coverage.length}`],
  ]
  return (
    <dl className="metrics">
      {cells.map(([k, v, note]) => (
        <div key={k}><dt>{k}</dt><dd>{v}{note && <small>{note}</small>}</dd></div>
      ))}
    </dl>
  )
}

function ScheduleActions({ schedule }: { schedule: Schedule }) {
  const { state, groups, update, updateSchedule } = usePlanner()
  const [message, setMessage] = useState('')
  const exportIcs = () => {
    const out = scheduleToIcs(schedule, groups, courseMap)
    if (out.events) download(`${fileSafe(schedule.name)}.ics`, out.text, 'text/calendar')
    setMessage(
      (out.events ? 'Calendar file downloaded. ' : 'Nothing to export yet. ') + (out.skipped.length ? `Left out: ${out.skipped.join('; ')}.` : ''),
    )
  }
  return (
    <>
      <div className="row actions">
        <input aria-label="Schedule name" className="name-input" value={schedule.name} onChange={(e) => updateSchedule('Rename schedule', schedule.id, (s) => ({ ...s, name: e.target.value }), `name-${schedule.id}`)} onBlur={(e) => !e.target.value.trim() && updateSchedule('Rename schedule', schedule.id, (s) => ({ ...s, name: ops.uniqueName('Untitled', state.schedules) }))} />
        <button aria-pressed={schedule.favorite} onClick={() => updateSchedule('Favorite schedule', schedule.id, (s) => ({ ...s, favorite: !s.favorite }))}>{schedule.favorite ? '★ Favorite' : '☆ Favorite'}</button>
        <button onClick={() => update('Duplicate schedule', (s) => ops.duplicateSchedule(s, schedule.id))}>Duplicate</button>
        <button onClick={exportIcs}>Export .ics</button>
        <button onClick={() => update('Delete schedule', (s) => ops.deleteSchedule(s, schedule.id))}>Delete</button>
      </div>
      {message && <p className="notice" role="status">{message}</p>}
    </>
  )
}

function Manual() {
  const { state, active, groups, groupsByCourse, update, updateSchedule, setOpenCourse, go } = usePlanner()
  const summary = useScheduleSummary(active, state, groups)
  const [week, setWeek] = useState<string | null>(null)
  if (!active || !summary) {
    return (
      <div className="empty">
        <p>No schedule yet. Create one, then add courses here or from the catalogue.</p>
        <button className="primary" onClick={() => update('New schedule', (s) => ops.addSchedule(s, ops.makeSchedule('Schedule 1')))}>New schedule</button>
      </div>
    )
  }
  const edit = (label: string, change: (s: Schedule) => Schedule) => updateSchedule(label, active.id, change)
  const weekIndex = TEACHING_WEEKS.findIndex((w) => w.monday === week)
  const buffer = travelBuffer(state.preferences)

  return (
    <div className="builder">
      <aside className="builder-side">
        <CoursePicker exclude={summary.codes} onPick={(code) => edit(`Add ${code}`, (s) => ops.addCourse(s, code))} />
        <ol className="items">
          {active.items.map((item) => {
            const options = groupsByCourse.get(item.courseCode) ?? []
            const course = courseMap.get(item.courseCode)
            const others = summary.selected.filter((g) => g.courseCode !== item.courseCode)
            const gaps = summary.check.missing.filter((m) => m.courseCode === item.courseCode)
            return (
              <li key={item.courseCode} className={`item color-${(summary.colors.get(item.courseCode) ?? 0) % COURSE_COLORS}`}>
                <div className="row">
                  <button className="link grow" onClick={() => setOpenCourse(item.courseCode)}>{titleOf(item.courseCode)}</button>
                  <button disabled={item.courseLocked} title={item.courseLocked ? 'Unlock the course to remove it' : undefined} aria-label={`Remove ${item.courseCode}`} onClick={() => edit(`Remove ${item.courseCode}`, (s) => ops.removeCourse(s, item.courseCode))}>Remove</button>
                </div>
                <p className="sub"><code>{item.courseCode}</code>, {course?.ects} ECTS, {course?.campuses.join(' or ')}</p>
                {options.length ? (
                  <select
                    aria-label={`Group for ${item.courseCode}`}
                    value={item.groupId ?? ''}
                    disabled={item.groupLocked}
                    onChange={(e) => edit(`Change group for ${item.courseCode}`, (s) => ops.selectGroup(s, item.courseCode, groups.get(e.target.value) ?? null))}
                  >
                    <option value="">Choose a group</option>
                    {options.map((g) => {
                      const clash = others.some((o) => groupConflicts(g, o, buffer).length) || blockConflicts(g, active.blocks).length > 0
                      return <option key={g.id} value={g.id}>{g.label}: {groupTimes(g)}{clash ? ' (conflict)' : groupGaps(g).length ? ' (incomplete)' : ''}</option>
                    })}
                  </select>
                ) : (
                  <p className="issue">No class times recorded. <button className="link" onClick={() => setOpenCourse(item.courseCode)}>Add them</button></p>
                )}
                {options.length > 0 && gaps.length > 0 && item.groupId && <p className="issue">Incomplete: {gaps.map((g) => g.reason).join(', ')}</p>}
                <div className="row locks">
                  <label className="tick"><input type="checkbox" checked={item.courseLocked} onChange={() => edit('Lock course', (s) => ops.toggleCourseLock(s, item.courseCode))} /> Lock course</label>
                  <label className="tick"><input type="checkbox" checked={item.groupLocked} disabled={!item.groupId} onChange={() => edit('Lock group', (s) => ops.toggleGroupLock(s, item.courseCode))} /> Lock group</label>
                </div>
              </li>
            )
          })}
        </ol>
        {!active.items.length && <p className="muted">Search above, or add courses from the <button className="link" onClick={() => go('catalogue')}>catalogue</button>.</p>}
        <h2>Unavailable time</h2>
        <BlockList blocks={active.blocks} onRemove={(id) => edit('Remove block', (s) => ({ ...s, blocks: s.blocks.filter((b) => b.id !== id) }))} />
        <BlockForm onAdd={(b) => edit('Block time', (s) => ({ ...s, blocks: [...s.blocks, b] }))} />
        <h2>Notes</h2>
        <textarea aria-label="Schedule notes" rows={3} value={active.notes} onChange={(e) => updateSchedule('Edit notes', active.id, (s) => ({ ...s, notes: e.target.value }), `notes-${active.id}`)} />
      </aside>

      <section className="builder-main">
        <ScheduleActions key={active.id} schedule={active} />
        <Metrics summary={summary} />
        <div className="row week-bar">
          <CheckStatus check={summary.check} />
          <span className="grow" />
          <button disabled={weekIndex <= 0} aria-label="Previous week" onClick={() => setWeek(TEACHING_WEEKS[weekIndex - 1]!.monday)}>‹</button>
          <select aria-label="Teaching week" value={week ?? ''} onChange={(e) => setWeek(e.target.value || null)}>
            <option value="">Whole term</option>
            {TEACHING_WEEKS.map((w) => <option key={w.monday} value={w.monday}>Week {w.number}: {shortDate(w.monday)}–{shortDate(addDays(w.monday, 4))}</option>)}
          </select>
          <button disabled={weekIndex === TEACHING_WEEKS.length - 1} aria-label="Next week" onClick={() => setWeek(TEACHING_WEEKS[weekIndex + 1]!.monday)}>›</button>
        </div>
        <WeekCalendar groups={summary.selected} colors={summary.colors} blocks={active.blocks} conflicts={summary.check.conflicts} monday={week} onOpen={setOpenCourse} />
        {(summary.check.conflicts.length > 0 || summary.check.missing.length > 0) && (
          <div className="problems">
            {summary.check.conflicts.map((c, i) => (
              <p key={i} className="error">
                {c.message}
                {c.dates.length > 0 && ` on ${c.dates.length} ${c.dates.length === 1 ? 'date' : 'dates'}, first ${shortDate(c.dates[0]!)}`}
                {c.datesAssumed && ' (assumes classes run all term, because dates are unknown)'}
              </p>
            ))}
            {summary.check.missing.map((m, i) => <p key={i} className="issue">{titleOf(m.courseCode)}: {m.reason}</p>)}
          </div>
        )}
      </section>
    </div>
  )
}

export function BuilderPage() {
  const { state, active, update } = usePlanner()
  const [mode, setMode] = useState<'manual' | 'generate'>('manual')
  const ordered = [...state.schedules].sort((a, b) => Number(b.favorite) - Number(a.favorite))
  return (
    <div className="page full">
      <h1 className="sr-only">Schedule Builder</h1>
      <div className="schedule-tabs">
        <div className="segmented" role="group" aria-label="Builder mode">
          <button aria-pressed={mode === 'manual'} onClick={() => setMode('manual')}>Build by hand</button>
          <button aria-pressed={mode === 'generate'} onClick={() => setMode('generate')}>Generate</button>
        </div>
        {mode === 'manual' && (
          <>
            <div className="tabs" role="group" aria-label="Schedules">
              {ordered.map((s) => (
                <button key={s.id} aria-pressed={s.id === active?.id} onClick={() => update('Switch schedule', (x) => ({ ...x, activeScheduleId: s.id }), 'switch')}>
                  {s.favorite && '★ '}{s.name || 'Untitled'}
                </button>
              ))}
            </div>
            <button onClick={() => update('New schedule', (s) => ops.addSchedule(s, ops.makeSchedule(ops.uniqueName('New schedule', s.schedules))))}>New schedule</button>
          </>
        )}
      </div>
      {mode === 'manual' ? <Manual /> : <GeneratorPanel onOpen={() => setMode('manual')} />}
    </div>
  )
}
