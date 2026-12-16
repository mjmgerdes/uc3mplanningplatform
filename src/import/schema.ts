import { z } from 'zod'
import { isIsoDate, isTime } from '../domain/time.ts'
import { WEIGHT_KEYS, type PlannerState } from '../domain/types.ts'

const time = z.string().refine(isTime, 'must be a time like 09:00')
const date = z.string().refine(isIsoDate, 'must be a date like 2027-01-26')
const weekday = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6), z.literal(7)])
const campus = z.enum(['Getafe', 'Leganés', 'Colmenarejo'])
const endsAfterStart = (m: { start: string; end: string }) => m.end > m.start

const meeting = z
  .object({
    id: z.string().min(1),
    kind: z.enum(['lecture', 'practice', 'lab', 'other']),
    sourceLabel: z.string().nullable(),
    weekday,
    start: time,
    end: time,
    dateRanges: z.array(
      z.object({ start: date, end: date, room: z.string().nullable() }).refine((r) => r.end >= r.start, 'ends before it starts'),
    ),
    campus: campus.nullable(),
  })
  .refine(endsAfterStart, 'class must end after it starts')

export const groupSchema = z.object({
  id: z.string().min(1),
  courseCode: z.string().regex(/^\d+$/, 'must be a UC3M course code'),
  label: z.string().min(1),
  campus: campus.nullable(),
  language: z.enum(['English', 'Spanish']).nullable(),
  professor: z.string().nullable(),
  meetings: z.array(meeting),
  complete: z.boolean(),
  issues: z.array(z.string()),
  provenance: z.object({
    source: z.enum(['uc3m-public-timetable', 'csv', 'json', 'manual']),
    url: z.string().nullable(),
    verifiedAt: z.string().nullable(),
    importedAt: z.string(),
    note: z.string().nullable(),
  }),
})

const petition = {
  id: z.string().min(1),
  courseCode: z.string(),
  status: z.enum(['not-started', 'preparing', 'submitted', 'more-info', 'approved', 'denied']),
  submittedAt: date.nullable(),
  decidedAt: date.nullable(),
  link: z.string(),
  notes: z.string(),
  evidence: z.string(),
  requirementIds: z.array(z.string()),
}
const transfer = z.object({
  ...petition,
  creditType: z.enum(['exact', 'departmental', 'none']).nullable(),
  umCourse: z.string(),
  umCredits: z.number().nonnegative().nullable(),
  distribution: z.string().nullable(),
})
const major = z.object({
  ...petition,
  creditType: z.enum(['exact', 'major-exception', 'none']).nullable(),
  countsAs: z.string(),
  residencyCredits: z.number().nonnegative().nullable(),
})
const requirement = z.object({
  id: z.string().min(1),
  label: z.string(),
  detail: z.string(),
  unit: z.enum(['courses', 'credits']),
  needed: z.number().nonnegative().nullable(),
  stages: z.array(z.enum(['lsa', 'major'])).min(1),
  creditSource: z.enum(['um-credits', 'residency-credits']),
  distributions: z.array(z.string()),
  done: z.boolean(),
  notes: z.string(),
})
const block = z.object({ id: z.string(), label: z.string(), weekday, start: time, end: time }).refine(endsAfterStart, 'block must end after it starts')
const schedule = z.object({
  id: z.string().min(1),
  name: z.string(),
  favorite: z.boolean(),
  items: z.array(
    z.object({ courseCode: z.string(), groupId: z.string().nullable(), courseLocked: z.boolean(), groupLocked: z.boolean() }),
  ),
  blocks: z.array(block),
  notes: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
const mode = z.enum(['hard', 'soft', 'off'])
const preferences = z.object({
  requiredCourses: z.array(z.string()),
  pools: z.array(z.object({ id: z.string(), name: z.string(), courseCodes: z.array(z.string()), min: z.number().int().nonnegative() })),
  lockedGroups: z.record(z.string(), z.string()),
  minEcts: z.object({ mode, value: z.number() }),
  maxEcts: z.object({ mode, value: z.number() }),
  excludedWeekdays: z.object({ mode, value: z.array(weekday) }),
  earliestStart: z.object({ mode, value: time }),
  latestEnd: z.object({ mode, value: time }),
  campuses: z.object({ mode, value: z.array(campus) }),
  travel: z.object({ mode, minutes: z.number().nonnegative() }),
  allowIncomplete: z.boolean(),
  earlyThreshold: time,
  weights: z.object(Object.fromEntries(WEIGHT_KEYS.map((k) => [k, z.number().min(0).max(10)])) as Record<(typeof WEIGHT_KEYS)[number], z.ZodNumber>),
  blocks: z.array(block),
})

const uniqueBy = (key: string) => (xs: unknown[]) => {
  const ids = xs.map((x) => (x as Record<string, unknown>)[key])
  return new Set(ids).size === ids.length
}

export const plannerStateSchema = z.object({
  groups: z.array(groupSchema).refine(uniqueBy('id'), 'duplicate group ids'),
  transferEvaluations: z.array(transfer).refine(uniqueBy('courseCode'), 'duplicate course'),
  majorApprovals: z.array(major).refine(uniqueBy('courseCode'), 'duplicate course'),
  requirements: z.array(requirement).refine(uniqueBy('id'), 'duplicate ids'),
  schedules: z.array(schedule).refine(uniqueBy('id'), 'duplicate ids'),
  activeScheduleId: z.string().nullable(),
  courseNotes: z.record(
    z.string(),
    z.object({
      favorite: z.boolean(),
      difficulty: z.number().min(1).max(5).nullable(),
      difficultySource: z.string(),
      notes: z.string(),
    }),
  ),
  preferences,
}) satisfies z.ZodType<PlannerState>

export const describeZodError = (error: z.ZodError, limit = 5) =>
  error.issues.slice(0, limit).map((i) => `${i.path.join(' › ') || 'file'}: ${i.message}`)
