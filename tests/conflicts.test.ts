import { describe, expect, it } from 'vitest'
import { meetingDates, teachingDates, TEACHING_WEEKS, weeksToRanges } from '../src/domain/calendar.ts'
import { checkSchedule, groupConflicts } from '../src/domain/conflicts.ts'
import { scheduleToIcs } from '../src/domain/ics.ts'
import { timetableMetrics } from '../src/domain/metrics.ts'
import { makeSchedule } from '../src/domain/scheduleOps.ts'
import type { CourseGroup } from '../src/domain/types.ts'
import seed from '../src/data/timetable.seed.json'
import { courseMap, group } from './helpers.ts'

const early = [{ start: '2027-01-26', end: '2027-03-16', room: null }]
const late = [{ start: '2027-03-30', end: '2027-05-07', room: null }]
const item = (g: CourseGroup | null, code = g!.courseCode) => ({ courseCode: code, groupId: g?.id ?? null, courseLocked: false, groupLocked: false })
const check = (gs: CourseGroup[], extra = {}) =>
  checkSchedule(makeSchedule('t', { items: gs.map((g) => item(g)), ...extra }), new Map(gs.map((g) => [g.id, g])), 60)

describe('meeting conflicts', () => {
  it('detects overlapping meetings', () => {
    const r = check([group('1', 'a', [[1, '09:00', '10:30']]), group('2', 'a', [[1, '10:00', '11:30']])])
    expect(r.status).toBe('conflict')
    expect(r.conflicts[0]).toMatchObject({ kind: 'overlap', courses: ['1', '2'] })
  })
  it('allows back-to-back classes and different days', () => {
    expect(check([group('1', 'a', [[1, '09:00', '10:30']]), group('2', 'a', [[1, '10:30', '12:00'], [2, '09:00', '10:30']])]).status).toBe('conflict-free')
  })
  it('allows the same time in different teaching weeks', () => {
    expect(check([group('1', 'a', [[2, '09:00', '10:30', early]]), group('2', 'a', [[2, '09:00', '10:30', late]])]).status).toBe('conflict-free')
  })
  it('handles alternate weeks by date', () => {
    const on = (d: string) => ({ start: d, end: d, room: null })
    const a = group('1', 'a', [[1, '09:00', '10:30', [on('2027-02-01'), on('2027-02-15')]]])
    const b = group('2', 'a', [[1, '09:00', '10:30', [on('2027-02-08'), on('2027-02-22')]]])
    expect(groupConflicts(a, b, 0)).toEqual([])
    const c = group('3', 'a', [[1, '09:00', '10:30', [on('2027-02-15')]]])
    expect(groupConflicts(a, c, 0)[0]!.dates).toEqual(['2027-02-15'])
  })
  it('checks every linked meeting in a group', () => {
    const linked = group('1', 'a', [[1, '09:00', '10:30'], [3, '16:00', '17:30']])
    expect(check([linked, group('2', 'a', [[3, '17:00', '18:30']])]).status).toBe('conflict')
  })
  it('treats unknown dates as possible conflicts and never as verified', () => {
    const r = check([group('1', 'a', [[1, '09:00', '10:30', []]]), group('2', 'a', [[1, '09:00', '10:30']])])
    expect(r.conflicts[0]!.datesAssumed).toBe(true)
    expect(check([group('1', 'a', [[1, '09:00', '10:30', []]])]).status).toBe('incomplete')
  })
  it('flags impossible campus changes and respects the buffer', () => {
    const a = group('1', 'a', [[1, '09:00', '10:30']])
    const b = group('2', 'a', [[1, '11:00', '12:30']], { campus: 'Leganés' })
    expect(groupConflicts(a, b, 60)[0]).toMatchObject({ kind: 'travel' })
    expect(groupConflicts(b, a, 60)).toHaveLength(1)
    expect(groupConflicts(a, b, 30)).toEqual([])
    expect(groupConflicts(a, { ...b, campus: 'Getafe' }, 60)).toEqual([])
    const otherWeeks = group('2', 'b', [[1, '11:00', '12:30', late]], { campus: 'Leganés' })
    expect(groupConflicts(group('1', 'b', [[1, '09:00', '10:30', early]]), otherWeeks, 60)).toEqual([])
  })
  it('flags custom unavailable time', () => {
    const blocks = [{ id: 'b', label: 'Work', weekday: 1 as const, start: '10:00', end: '12:00' }]
    expect(check([group('1', 'a', [[1, '09:00', '10:30']])], { blocks }).conflicts[0]).toMatchObject({ kind: 'block' })
  })
})

describe('missing timetable data', () => {
  it('is never conflict-free without a group, meetings, campus, or complete record', () => {
    const none = checkSchedule(makeSchedule('t', { items: [item(null, '9')] }), new Map(), 60)
    expect(none).toMatchObject({ status: 'incomplete', missing: [{ courseCode: '9', reason: 'no timetable recorded' }] })
    const g = group('1', 'a', [[1, '09:00', '10:30']])
    expect(checkSchedule(makeSchedule('t', { items: [item(null, '1')] }), new Map([[g.id, g]]), 60).missing[0]!.reason).toBe('no group selected')
    expect(check([group('1', 'a', [])]).status).toBe('incomplete')
    expect(check([{ ...g, complete: false }]).status).toBe('incomplete')
    expect(check([{ ...g, campus: null }]).status).toBe('incomplete')
    expect(check([]).status).toBe('empty')
  })
  it('reports a known conflict together with what is missing', () => {
    const a = group('1', 'a', [[1, '09:00', '10:30']])
    const b = group('2', 'a', [[1, '09:00', '10:30']])
    const s = makeSchedule('t', { items: [item(a), item(b), item(null, '3')] })
    const r = checkSchedule(s, new Map([[a.id, a], [b.id, b]]), 60)
    expect(r.status).toBe('conflict')
    expect(r.missing).toHaveLength(1)
  })
})

describe('teaching calendar', () => {
  it('has 14 teaching weeks and skips the Easter break', () => {
    expect(TEACHING_WEEKS).toHaveLength(14)
    expect(TEACHING_WEEKS[7]!.monday).toBe('2027-03-15')
    expect(TEACHING_WEEKS[8]!.monday).toBe('2027-03-29')
    expect(TEACHING_WEEKS.at(-1)!.monday).toBe('2027-05-03')
  })
  it('lists exact dates and removes holidays', () => {
    const m = group('1', 'a', [[5, '09:00', '10:30']]).meetings[0]!
    expect(meetingDates(m)).toContain('2027-03-26')
    expect(teachingDates(m, 'Getafe')).not.toContain('2027-03-26')
    expect(teachingDates(m, 'Getafe')).not.toContain('2027-03-19')
  })
  it('converts teaching weeks to dates', () => {
    expect(weeksToRanges('1-2, 9')).toEqual([{ start: '2027-01-25', end: '2027-02-07' }, { start: '2027-03-29', end: '2027-04-04' }])
    expect(() => weeksToRanges('3-99')).toThrow()
    expect(() => weeksToRanges('odd')).toThrow()
  })
})

describe('metrics', () => {
  it('measures only weeks in which classes meet', () => {
    const m = timetableMetrics([group('1', 'a', [[1, '09:00', '10:30', [{ start: '2027-02-01', end: '2027-02-15', room: null }]]])])
    expect(m).toMatchObject({ sessions: 3, freeMondays: 11, freeFridays: 14, campusDays: [1], earliest: '09:00', latest: '10:30', earlyShare: 1 })
  })
  it('counts gaps once and ignores overlaps', () => {
    const day = [{ start: '2027-02-01', end: '2027-02-01', room: null }]
    const m = timetableMetrics([group('1', 'a', [[1, '09:00', '12:00', day], [1, '10:00', '11:00', day], [1, '13:00', '14:00', day]])])
    expect(m.gapMinutesPerWeek * 14).toBeCloseTo(60)
  })
})

describe('ICS export', () => {
  const g = (seed as CourseGroup[]).find((x) => x.courseCode === '16637' && x.label === '55')!
  it('exports real dates in Madrid time', () => {
    const s = makeSchedule('Plan; one', { items: [item(g), item(null, '19770')] })
    const out = scheduleToIcs(s, new Map([[g.id, g]]), courseMap, new Date('2026-12-15T00:00:00Z'))
    expect(out.events).toBe(4)
    expect(out.skipped).toEqual(['19770: no timetabled group selected'])
    expect(out.text).toContain('DTSTART;TZID=Europe/Madrid:20270201T143000\r\n')
    expect(out.text).toContain('RRULE:FREQ=WEEKLY;UNTIL=20270315T225959Z')
    expect(out.text).toContain('X-WR-CALNAME:Plan\\; one')
    expect(out.text.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true)
  })
  it('excludes holidays and skips classes with unknown dates', () => {
    const a = group('16637', 'x', [[5, '09:00', '10:30'], [1, '09:00', '10:30', []]])
    const out = scheduleToIcs(makeSchedule('t', { items: [item(a)] }), new Map([[a.id, a]]), courseMap)
    expect(out.events).toBe(1)
    expect(out.text).toContain('EXDATE;TZID=Europe/Madrid:20270326T090000')
    expect(out.skipped[0]).toMatch(/dates unknown/)
  })
})
