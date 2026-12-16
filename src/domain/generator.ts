import { blockConflicts, groupConflicts, groupGaps, meetingCampus } from './conflicts.ts'
import { UNAVAILABLE_CODES } from './courses.ts'
import { timetableMetrics, type TimetableMetrics } from './metrics.ts'
import { requirementCoverage, type ApprovalRecords } from './requirements.ts'
import { dayName, formatDuration } from './time.ts'
import { TEACHING_WEEKS } from './calendar.ts'
import type { Course, CourseGroup, CourseNote, Preferences, Requirement, WeightKey } from './types.ts'

export interface GeneratorInput {
  courses: Course[]
  groups: CourseGroup[]
  preferences: Preferences
  requirements: Requirement[]
  records: ApprovalRecords
  courseNotes: Record<string, CourseNote>
}

export interface Pick {
  courseCode: string
  groupId: string | null
}

export interface ScoreComponent {
  key: string
  label: string
  weight: number
  /** 0 to 1. */
  score: number
  /** Points contributed out of 100. */
  points: number
  /** Points available from this component. */
  maxPoints: number
  detail: string
}

export interface GeneratedSchedule {
  key: string
  rank: number
  picks: Pick[]
  ects: number
  total: number
  components: ScoreComponent[]
  metrics: TimetableMetrics
  /** Courses whose timetable is missing or partial. Non-empty means it is NOT conflict-free. */
  incomplete: { courseCode: string; reason: string }[]
  explanation: string
}

export interface GeneratorResult {
  schedules: GeneratedSchedule[]
  validCount: number
  exploredNodes: number
  /** True when the search hit its limit, so better schedules may exist. */
  truncated: boolean
  /** Reasons the request cannot be met, or candidates that were ruled out. */
  problems: string[]
  excluded: { courseCode: string; reason: string }[]
}

export interface GeneratorLimits {
  maxNodes: number
  maxValid: number
  keep: number
}
export const DEFAULT_LIMITS: GeneratorLimits = { maxNodes: 2_000_000, maxValid: 60_000, keep: 50 }

/** Weight given to a constraint when it is switched from hard to soft. */
export const SOFT_CONSTRAINT_WEIGHT = 8

export const WEIGHT_LABELS: Record<WeightKey, string> = {
  coverage: 'Graduation requirement coverage',
  freeFriday: 'Free Fridays',
  freeMonday: 'Free Mondays',
  campusDays: 'Fewer campus days',
  earlyMornings: 'Fewer early classes',
  gaps: 'Fewer gaps between classes',
  workload: 'Lower workload',
  verifiedTransfers: 'Fewer unverified transfers',
}

/** Buffer used for conflict checks. "Off" disables the travel check. */
export const travelBuffer = (p: Preferences) => (p.travel.mode === 'off' ? 0 : p.travel.minutes)

const byCode = (a: string, b: string) => Number(a) - Number(b) || (a < b ? -1 : a > b ? 1 : 0)

/** First hard constraint a group breaks on its own, or null. */
export function hardViolation(g: CourseGroup, p: Preferences): string | null {
  for (const m of g.meetings) {
    if (p.excludedWeekdays.mode === 'hard' && p.excludedWeekdays.value.includes(m.weekday)) return `meets on ${dayName(m.weekday)}`
    if (p.earliestStart.mode === 'hard' && m.start < p.earliestStart.value) return `starts at ${m.start}`
    if (p.latestEnd.mode === 'hard' && m.end > p.latestEnd.value) return `ends at ${m.end}`
    const campus = meetingCampus(m, g)
    if (p.campuses.mode === 'hard' && campus && !p.campuses.value.includes(campus)) return `meets in ${campus}`
  }
  const blocked = blockConflicts(g, p.blocks)[0]
  return blocked ? blocked.message : null
}

interface Candidate {
  course: Course
  required: boolean
  options: (CourseGroup | null)[]
}

function buildCandidate(course: Course, required: boolean, groups: CourseGroup[], p: Preferences): Candidate | string {
  if (p.campuses.mode === 'hard' && !course.campuses.some((c) => p.campuses.value.includes(c)))
    return `only offered in ${course.campuses.join(' and ')}`
  const lockedId = p.lockedGroups[course.code]
  const own = groups
    .filter((g) => g.courseCode === course.code && (!lockedId || g.id === lockedId))
    .sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }) || a.id.localeCompare(b.id))
  if (lockedId && !own.length) return 'its locked group no longer exists'
  if (!own.length)
    return p.allowIncomplete ? { course, required, options: [null] } : 'no timetable recorded'
  const usable = own.filter((g) => p.allowIncomplete || !groupGaps(g).length)
  if (!usable.length) return 'its recorded groups have incomplete timetables'
  const reasons: string[] = []
  const options = usable.filter((g) => {
    const why = hardViolation(g, p)
    if (why) reasons.push(`group ${g.label} ${why}`)
    return !why
  })
  // Known groups that break a hard constraint must not be disguised as "timetable unknown".
  return options.length ? { course, required, options } : reasons.join('; ')
}

const round = (n: number) => Math.round(n * 10) / 10

function scorePicks(
  picks: { course: Course; group: CourseGroup | null }[],
  input: GeneratorInput,
): { total: number; components: ScoreComponent[]; metrics: TimetableMetrics; ects: number; incomplete: GeneratedSchedule['incomplete'] } {
  const p = input.preferences
  const groups = picks.flatMap((x) => (x.group ? [x.group] : []))
  const metrics = timetableMetrics(groups, p.earlyThreshold)
  const codes = picks.map((x) => x.course.code)
  const ects = picks.reduce((s, x) => s + x.course.ects, 0)
  const incomplete = picks.flatMap((x) =>
    x.group
      ? groupGaps(x.group).map((reason) => ({ courseCode: x.course.code, reason }))
      : [{ courseCode: x.course.code, reason: 'no timetable recorded' }],
  )
  const n = picks.length || 1
  const scheduled = picks.filter((x) => x.group && x.group.meetings.length).length
  // Timetable preferences earn credit only for courses whose times are known, so that
  // missing data can never make a schedule look better than a verified one.
  const known = scheduled / n
  const basis = scheduled < picks.length ? `, based on ${scheduled} of ${picks.length} courses with known times` : ''
  const weeks = TEACHING_WEEKS.length
  const raw: Omit<ScoreComponent, 'points' | 'maxPoints'>[] = []
  const add = (key: WeightKey, score: number, detail: string) =>
    raw.push({ key, label: WEIGHT_LABELS[key], weight: p.weights[key], score: Math.min(1, Math.max(0, score)), detail })

  const open = input.requirements.filter((r) => !r.done)
  const coverage = requirementCoverage(open, codes, input.records)
  const confirmed = coverage.filter((c) => c.satisfied).length
  const coveragePoints = coverage.reduce((sum, c) => {
    if (c.satisfied) return sum + 1
    if (c.level === 'confirmed') return sum + (c.requirement.needed ? c.confirmed / c.requirement.needed : 0.5)
    return sum + (c.level === 'partial' ? 0.5 : 0)
  }, 0)
  const partial = coverage.filter((c) => !c.satisfied && (c.level === 'partial' || c.level === 'confirmed')).length
  add('coverage', open.length ? coveragePoints / open.length : 0,
    open.length ? `${confirmed} of ${open.length} open requirements confirmed, ${partial} partly approved` : 'no requirements recorded')
  add('freeFriday', (metrics.freeFridays / weeks) * known, `${metrics.freeFridays} of ${weeks} Fridays free${basis}`)
  add('freeMonday', (metrics.freeMondays / weeks) * known, `${metrics.freeMondays} of ${weeks} Mondays free${basis}`)
  add('campusDays', (1 - metrics.averageDaysPerWeek / 5) * known, `${round(metrics.averageDaysPerWeek)} campus days in an average week${basis}`)
  add('earlyMornings', (1 - metrics.earlyShare) * known, `${Math.round(metrics.earlyShare * 100)}% of classes start before ${p.earlyThreshold}${basis}`)
  add('gaps', (1 / (1 + metrics.gapMinutesPerWeek / 180)) * known, `${formatDuration(metrics.gapMinutesPerWeek)} of gaps in an average week${basis}`)
  const rated = codes.flatMap((c) => input.courseNotes[c]?.difficulty ?? [])
  const workload = picks.reduce((s, x) => s + (input.courseNotes[x.course.code]?.difficulty ?? 3), 0) / n
  add('workload', 1 - (workload - 1) / 4,
    rated.length ? `average difficulty ${round(workload)} of 5; ${rated.length} of ${n} courses rated, the rest counted as 3` : 'no difficulty ratings recorded; counted as average')
  const approved = codes.filter((c) => input.records.transferEvaluations.find((t) => t.courseCode === c)?.status === 'approved').length
  add('verifiedTransfers', approved / n, `${approved} of ${n} courses have LSA transfer approval`)

  const soft = (key: string, label: string, score: number, detail: string) =>
    raw.push({ key, label, weight: SOFT_CONSTRAINT_WEIGHT, score: Math.min(1, Math.max(0, score)), detail })
  const meetings = groups.flatMap((g) => g.meetings.map((m) => ({ m, g })))
  const share = (ok: (x: (typeof meetings)[number]) => boolean) => (meetings.length ? meetings.filter(ok).length / meetings.length : 0) * known
  const misses = (ok: (x: (typeof meetings)[number]) => boolean) => meetings.filter((x) => !ok(x)).length
  if (p.excludedWeekdays.mode === 'soft' && p.excludedWeekdays.value.length) {
    const ok = (x: (typeof meetings)[number]) => !p.excludedWeekdays.value.includes(x.m.weekday)
    soft('soft-days', `Avoid ${p.excludedWeekdays.value.map(dayName).join(', ')}`, share(ok), `${misses(ok)} weekly classes on avoided days${basis}`)
  }
  if (p.earliestStart.mode === 'soft') {
    const ok = (x: (typeof meetings)[number]) => x.m.start >= p.earliestStart.value
    soft('soft-start', `Start at ${p.earliestStart.value} or later`, share(ok), `${misses(ok)} weekly classes start earlier${basis}`)
  }
  if (p.latestEnd.mode === 'soft') {
    const ok = (x: (typeof meetings)[number]) => x.m.end <= p.latestEnd.value
    soft('soft-end', `Finish by ${p.latestEnd.value}`, share(ok), `${misses(ok)} weekly classes end later${basis}`)
  }
  if (p.campuses.mode === 'soft') {
    const ok = picks.filter((x) => x.group?.campus && p.campuses.value.includes(x.group.campus)).length
    soft('soft-campus', `Stay in ${p.campuses.value.join(', ') || 'no campus'}`, ok / n, `${ok} of ${n} courses confirmed on preferred campuses`)
  }
  if (p.travel.mode === 'soft') {
    let tight = 0
    groups.forEach((a, i) => groups.slice(i + 1).forEach((b) => (tight += groupConflicts(a, b, p.travel.minutes).filter((c) => c.kind === 'travel').length)))
    soft('soft-travel', `${p.travel.minutes} min between campuses`, (1 / (1 + tight)) * known, `${tight} tight campus changes${basis}`)
  }
  if (p.minEcts.mode === 'soft') soft('soft-min-ects', `At least ${p.minEcts.value} ECTS`, p.minEcts.value ? ects / p.minEcts.value : 1, `${ects} ECTS`)
  if (p.maxEcts.mode === 'soft') soft('soft-max-ects', `At most ${p.maxEcts.value} ECTS`, ects ? p.maxEcts.value / ects : 1, `${ects} ECTS`)

  const weightSum = raw.reduce((s, c) => s + c.weight, 0) || 1
  const components = raw.map((c) => ({ ...c, points: (100 * c.weight * c.score) / weightSum, maxPoints: (100 * c.weight) / weightSum }))
  return { total: components.reduce((s, c) => s + c.points, 0), components, metrics, ects, incomplete }
}

function explain(s: Omit<GeneratedSchedule, 'explanation'>, leader: Omit<GeneratedSchedule, 'explanation'>): string {
  const name = (c: ScoreComponent) => `${c.label.charAt(0).toLowerCase()}${c.label.slice(1)}`
  const active = s.components.filter((c) => c.weight > 0)
  const strongest = [...active].sort((a, b) => b.points - a.points).slice(0, 2)
  const lost = [...active].sort((a, b) => b.maxPoints - b.points - (a.maxPoints - a.points))[0]
  const parts = [`Scores ${round(s.total)} of 100. Most points come from ${strongest.map((c) => `${name(c)} (${round(c.points)}; ${c.detail})`).join(' and ')}.`]
  if (s.rank === 1) {
    if (lost && lost.maxPoints - lost.points > 0.05) parts.push(`It loses most on ${name(lost)} (${round(lost.maxPoints - lost.points)} points; ${lost.detail}).`)
  } else {
    const diffs = s.components.map((c, i) => ({ c, d: c.points - (leader.components[i]?.points ?? 0) }))
    const behind = diffs.filter((x) => x.d < -0.05).sort((a, b) => a.d - b.d).slice(0, 2)
    const ahead = diffs.filter((x) => x.d > 0.05).sort((a, b) => b.d - a.d)[0]
    if (Math.abs(leader.total - s.total) < 0.05) parts.push('It ties with #1; ties are ordered by course and group number.')
    else if (behind.length) parts.push(`It ranks below #1 on ${behind.map((x) => `${name(x.c)} (${round(-x.d)} fewer; ${x.c.detail})`).join(' and ')}.`)
    if (ahead) parts.push(`It beats #1 on ${name(ahead.c)} (${round(ahead.d)} more).`)
  }
  if (s.incomplete.length) parts.push(`Not verified as conflict-free: timetable data is missing for ${[...new Set(s.incomplete.map((i) => i.courseCode))].join(', ')}.`)
  return parts.join(' ')
}

/**
 * Deterministic backtracking search. Every returned schedule satisfies all hard constraints
 * for the timetable data that is known; the same input always gives the same output.
 */
export function generateSchedules(input: GeneratorInput, limits: GeneratorLimits = DEFAULT_LIMITS): GeneratorResult {
  const p = input.preferences
  const result: GeneratorResult = { schedules: [], validCount: 0, exploredNodes: 0, truncated: false, problems: [], excluded: [] }
  const index = new Map(input.courses.map((c) => [c.code, c]))
  const required = new Set([...p.requiredCourses, ...Object.keys(p.lockedGroups)])
  const codes = [...new Set([...required, ...p.pools.flatMap((x) => x.courseCodes)])].sort(byCode)
  if (!codes.length) result.problems.push('Add at least one required course or a course pool.')

  const candidates: Candidate[] = []
  for (const code of codes) {
    const course = index.get(code)
    const built = UNAVAILABLE_CODES.has(code)
      ? 'not offered in Spring 2027'
      : course
        ? buildCandidate(course, required.has(code), input.groups, p)
        : 'not in the catalogue'
    if (typeof built !== 'string') candidates.push(built)
    else if (required.has(code)) result.problems.push(`Required course ${code} cannot be scheduled: ${built}.`)
    else result.excluded.push({ courseCode: code, reason: built })
  }
  for (const pool of p.pools) {
    const available = candidates.filter((c) => pool.courseCodes.includes(c.course.code)).length
    if (available < pool.min) result.problems.push(`Pool "${pool.name}" needs ${pool.min} courses but only ${available} can be scheduled.`)
  }
  if (p.minEcts.mode === 'hard' && p.maxEcts.mode === 'hard' && p.minEcts.value > p.maxEcts.value)
    result.problems.push('Minimum ECTS is higher than maximum ECTS.')
  if (result.problems.length) return result

  candidates.sort((a, b) => Number(b.required) - Number(a.required) || a.options.length - b.options.length || byCode(a.course.code, b.course.code))
  const hardTravel = p.travel.mode === 'hard' ? p.travel.minutes : 0
  const compatible = new Map<string, boolean>()
  const fits = (a: CourseGroup, b: CourseGroup) => {
    const key = `${a.id}|${b.id}`
    let ok = compatible.get(key)
    if (ok === undefined) compatible.set(key, (ok = groupConflicts(a, b, hardTravel).length === 0))
    return ok
  }
  const min = p.minEcts.mode === 'hard' ? p.minEcts.value : 0
  const max = p.maxEcts.mode === 'hard' ? p.maxEcts.value : Infinity
  const remainingEcts: number[] = new Array<number>(candidates.length + 1).fill(0)
  for (let i = candidates.length - 1; i >= 0; i--) remainingEcts[i] = remainingEcts[i + 1]! + candidates[i]!.course.ects
  const pools = p.pools.map((pool) => {
    const member = candidates.map((c) => pool.courseCodes.includes(c.course.code))
    const left = new Array<number>(candidates.length + 1).fill(0)
    for (let i = candidates.length - 1; i >= 0; i--) left[i] = left[i + 1]! + (member[i] ? 1 : 0)
    return { min: pool.min, member, left, count: 0 }
  })

  type Kept = Omit<GeneratedSchedule, 'explanation' | 'rank'>
  let kept: Kept[] = []
  const order = (a: Kept, b: Kept) => {
    const d = Math.round(b.total * 1e6) - Math.round(a.total * 1e6)
    return d || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  }
  const picks: { course: Course; group: CourseGroup | null }[] = []

  const leaf = () => {
    if (!picks.length) return
    result.validCount++
    const sorted = [...picks].sort((a, b) => byCode(a.course.code, b.course.code))
    kept.push({
      key: sorted.map((x) => `${x.course.code.padStart(6, '0')}:${x.group?.label ?? '?'}:${x.group?.campus ?? ''}`).join('|'),
      picks: sorted.map((x) => ({ courseCode: x.course.code, groupId: x.group?.id ?? null })),
      ...scorePicks(sorted, input),
    })
    if (kept.length >= limits.keep * 8) kept = kept.sort(order).slice(0, limits.keep)
  }

  const visit = (i: number, ects: number): void => {
    if (result.truncated) return
    if (++result.exploredNodes > limits.maxNodes || result.validCount >= limits.maxValid) {
      result.truncated = true
      return
    }
    if (ects + remainingEcts[i]! < min) return
    if (pools.some((q) => q.count + q.left[i]! < q.min)) return
    if (i === candidates.length) return leaf()
    const c = candidates[i]!
    if (ects + c.course.ects <= max) {
      for (const pool of pools) if (pool.member[i]) pool.count++
      for (const option of c.options) {
        if (option && picks.some((x) => x.group && !fits(x.group, option))) continue
        picks.push({ course: c.course, group: option })
        visit(i + 1, ects + c.course.ects)
        picks.pop()
      }
      for (const pool of pools) if (pool.member[i]) pool.count--
    }
    if (!c.required) visit(i + 1, ects)
  }
  visit(0, 0)

  const ranked = kept.sort(order).slice(0, limits.keep).map((s, i) => ({ ...s, rank: i + 1 }))
  result.schedules = ranked.map((s) => ({ ...s, explanation: explain(s, ranked[0]!) }))
  if (!ranked.length && !result.truncated)
    result.problems.push('No combination meets every hard constraint. Switch a constraint to soft, or widen a pool or the ECTS range.')
  return result
}
