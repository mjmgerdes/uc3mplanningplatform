import { describe, expect, it } from 'vitest'
import { checkGroups } from '../src/domain/conflicts.ts'
import { generateSchedules, type GeneratorInput } from '../src/domain/generator.ts'
import type { Course, CourseGroup, Preferences } from '../src/domain/types.ts'
import { DEFAULT_PREFERENCES } from '../src/store/defaults.ts'
import { group, lsa, major, requirement, testCourse } from './helpers.ts'

const prefs = (p: Partial<Preferences>): Preferences => ({
  ...DEFAULT_PREFERENCES,
  minEcts: { mode: 'off', value: 0 }, maxEcts: { mode: 'off', value: 60 },
  excludedWeekdays: { mode: 'off', value: [] }, earliestStart: { mode: 'off', value: '09:00' },
  ...p,
})
const run = (courses: Course[], groups: CourseGroup[], p: Partial<Preferences>, extra: Partial<GeneratorInput> = {}) =>
  generateSchedules({ courses, groups, preferences: prefs(p), requirements: [], records: { transferEvaluations: [], majorApprovals: [] }, courseNotes: {}, ...extra })
const ids = (r: ReturnType<typeof run>) => r.schedules.map((s) => s.picks.map((p) => p.groupId ?? `${p.courseCode}:?`).join(' ')).sort()

const A = testCourse('1'), B = testCourse('2'), C = testCourse('3')
const a1 = group('1', 'a', [[1, '09:00', '10:30'], [3, '09:00', '10:30']])
const a2 = group('1', 'b', [[2, '11:00', '12:30']])
const b1 = group('2', 'a', [[3, '10:00', '11:30']])
const b2 = group('2', 'b', [[4, '10:00', '11:30']])

describe('schedule generation', () => {
  it('finds exactly the feasible combinations, honouring linked meetings', () => {
    const r = run([A, B], [a1, a2, b1, b2], { requiredCourses: ['1', '2'] })
    expect(ids(r)).toEqual(['1:a 2:b', '1:b 2:a', '1:b 2:b'])
    expect(r).toMatchObject({ validCount: 3, truncated: false })
  })
  it('matches a brute-force check on a larger case', () => {
    const cs = ['1', '2', '3', '4'].map((c) => testCourse(c))
    const gs = cs.flatMap((c, i) => [0, 1, 2].map((k) =>
      group(c.code, String(k), [[((i * 2 + k) % 5 + 1) as 1, '09:00', '11:00'], [((i + k * 2) % 5 + 1) as 1, '10:00', '12:00']])))
    const by = (c: string) => gs.filter((g) => g.courseCode === c)
    let expected = 0
    for (const w of by('1')) for (const x of by('2')) for (const y of by('3')) for (const z of by('4'))
      if (!checkGroups([w, x, y, z], [], 60).length) expected++
    expect(run(cs, gs, { requiredCourses: ['1', '2', '3', '4'] }).validCount).toBe(expected)
  })
  it('is deterministic regardless of input order', () => {
    const p = { requiredCourses: ['1'], pools: [{ id: 'p', name: 'P', courseCodes: ['2', '3'], min: 1 }] }
    const one = run([A, B, C], [a1, a2, b1, b2], p)
    const two = run([C, B, A], [b2, b1, a2, a1], { ...p, pools: [{ ...p.pools[0]!, courseCodes: ['3', '2'] }] })
    expect(two.schedules).toEqual(one.schedules)
  })
  it('respects pool minimums and ECTS limits', () => {
    const r = run([A, B, C], [a2, b2], {
      pools: [{ id: 'p', name: 'P', courseCodes: ['1', '2', '3'], min: 2 }],
      minEcts: { mode: 'hard', value: 12 }, maxEcts: { mode: 'hard', value: 12 },
    })
    expect(r.validCount).toBe(3)
    expect(r.schedules.every((s) => s.ects === 12 && s.picks.length === 2)).toBe(true)
  })
  it('honours locked groups', () => {
    const r = run([A, B], [a1, a2, b2], { lockedGroups: { '1': a2.id }, requiredCourses: ['2'] })
    expect(ids(r)).toEqual(['1:b 2:b'])
  })
  it('applies hard days, times, campus, travel and blocked time', () => {
    const only = (p: Partial<Preferences>) => ids(run([A], [a1, a2], { requiredCourses: ['1'], ...p }))
    expect(only({ excludedWeekdays: { mode: 'hard', value: [1] } })).toEqual(['1:b'])
    expect(only({ earliestStart: { mode: 'hard', value: '10:00' } })).toEqual(['1:b'])
    expect(only({ latestEnd: { mode: 'hard', value: '11:00' } })).toEqual(['1:a'])
    expect(only({ blocks: [{ id: 'x', label: 'x', weekday: 2, start: '12:00', end: '13:00' }] })).toEqual(['1:a'])
    expect(run([A], [a1], { requiredCourses: ['1'], campuses: { mode: 'hard', value: ['Leganés'] } }).problems[0]).toMatch(/only offered in Getafe/)
    const far = group('2', 'z', [[2, '13:00', '14:00']], { campus: 'Leganés' })
    const both = { requiredCourses: ['1', '2'] }
    expect(run([A, B], [a2, far], { ...both, travel: { mode: 'hard', minutes: 60 } }).validCount).toBe(0)
    expect(run([A, B], [a2, far], { ...both, travel: { mode: 'hard', minutes: 30 } }).validCount).toBe(1)
    expect(run([A, B], [a2, far], { ...both, travel: { mode: 'soft', minutes: 60 } }).validCount).toBe(1)
  })
  it('turns a hard constraint into a ranking preference when soft', () => {
    const r = run([A], [a1, a2], { requiredCourses: ['1'], excludedWeekdays: { mode: 'soft', value: [1] } })
    expect(r.validCount).toBe(2)
    expect(r.schedules[0]!.picks[0]!.groupId).toBe('1:b')
    expect(r.schedules[0]!.components.some((c) => c.key === 'soft-days')).toBe(true)
  })
  it('explains impossible requests', () => {
    expect(run([A], [a1], { requiredCourses: ['1'], excludedWeekdays: { mode: 'hard', value: [1] } }).problems[0]).toMatch(/meets on Monday/)
    expect(run([A], [], { requiredCourses: ['1'], allowIncomplete: false }).problems[0]).toMatch(/no timetable/)
    expect(run([A], [], { requiredCourses: ['20971'] }).problems[0]).toMatch(/not offered/)
    expect(run([A], [], {}).problems).toHaveLength(1)
  })
  it('says when the search was cut short', () => {
    const r = generateSchedules(
      { courses: [A, B], groups: [a1, a2, b1, b2], preferences: prefs({ requiredCourses: ['1', '2'] }), requirements: [], records: { transferEvaluations: [], majorApprovals: [] }, courseNotes: {} },
      { maxNodes: 100, maxValid: 1, keep: 10 })
    expect(r.truncated).toBe(true)
  })
})

describe('ranking', () => {
  const weights = (k: Partial<Preferences['weights']>) => ({ ...Object.fromEntries(Object.keys(DEFAULT_PREFERENCES.weights).map((x) => [x, 0])), ...k }) as Preferences['weights']
  const pool = { pools: [{ id: 'p', name: 'P', courseCodes: ['1', '2'], min: 1 }], maxEcts: { mode: 'hard' as const, value: 6 } }
  const top = (r: ReturnType<typeof run>) => r.schedules[0]!.picks[0]!.courseCode
  const mon = group('1', 'a', [[1, '08:00', '09:30']]), fri = group('2', 'a', [[5, '12:00', '13:30']])

  it('follows adjustable weights', () => {
    expect(top(run([A, B], [mon, fri], { ...pool, weights: weights({ freeFriday: 5 }) }))).toBe('1')
    expect(top(run([A, B], [mon, fri], { ...pool, weights: weights({ freeMonday: 5 }) }))).toBe('2')
    expect(top(run([A, B], [mon, fri], { ...pool, weights: weights({ earlyMornings: 5 }) }))).toBe('2')
  })
  it('uses documented difficulty and LSA approvals', () => {
    const note = (difficulty: number) => ({ favorite: false, difficulty, difficultySource: '', notes: '' })
    expect(top(run([A, B], [mon, fri], { ...pool, weights: weights({ workload: 5 }) }, { courseNotes: { '1': note(5), '2': note(1) } }))).toBe('2')
    expect(top(run([A, B], [mon, fri], { ...pool, weights: weights({ verifiedTransfers: 5 }) }, { records: { transferEvaluations: [lsa('2')], majorApprovals: [] } }))).toBe('2')
  })
  it('ranks confirmed coverage above partial, and partial above potential', () => {
    const r = run([A, B, C], [mon, fri], { pools: [{ id: 'p', name: 'P', courseCodes: ['1', '2', '3'], min: 1 }], maxEcts: { mode: 'hard', value: 6 }, weights: weights({ coverage: 5 }) }, {
      requirements: [requirement('r')],
      records: { transferEvaluations: [lsa('1')], majorApprovals: [major('1', { requirementIds: ['r'] }), major('2', { requirementIds: ['r'] }), major('3', { status: 'submitted', requirementIds: ['r'] })] },
    })
    expect(r.schedules.map((s) => [s.picks[0]!.courseCode, s.components[0]!.score])).toEqual([['1', 1], ['2', 0.5], ['3', 0]])
  })
  it('never lets missing timetables win on timetable preferences', () => {
    const r = run([A, B], [mon], { ...pool, weights: weights({ freeFriday: 5, campusDays: 5 }) })
    expect(top(r)).toBe('1')
    expect(r.schedules[1]!.incomplete[0]!.reason).toBe('no timetable recorded')
    expect(r.schedules[1]!.explanation).toMatch(/Not verified as conflict-free/)
  })
  it('gives points that add up and explains the order', () => {
    const r = run([A, B], [mon, fri], pool)
    for (const s of r.schedules) {
      expect(s.components.reduce((n, c) => n + c.points, 0)).toBeCloseTo(s.total)
      expect(s.explanation.length).toBeGreaterThan(40)
    }
    expect(r.schedules[0]!.total).toBeGreaterThanOrEqual(r.schedules[1]!.total)
    expect(r.schedules[1]!.explanation).toMatch(/below #1|ties with #1/)
  })
})
