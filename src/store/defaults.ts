import { plannerStateSchema, describeZodError } from '../import/schema.ts'
import seedGroups from '../data/timetable.seed.json'
import type { CourseGroup, PlannerState, Preferences } from '../domain/types.ts'

export const DEFAULT_PREFERENCES: Preferences = {
  requiredCourses: [],
  pools: [],
  lockedGroups: {},
  minEcts: { mode: 'hard', value: 18 },
  maxEcts: { mode: 'hard', value: 30 },
  excludedWeekdays: { mode: 'soft', value: [5] },
  earliestStart: { mode: 'soft', value: '09:00' },
  latestEnd: { mode: 'off', value: '20:00' },
  campuses: { mode: 'off', value: ['Getafe', 'Leganés'] },
  travel: { mode: 'hard', minutes: 60 },
  allowIncomplete: true,
  earlyThreshold: '10:00',
  weights: {
    coverage: 8, freeFriday: 7, freeMonday: 6, campusDays: 5, earlyMornings: 3, gaps: 3, workload: 4, verifiedTransfers: 5,
  },
  blocks: [],
}

export const SEED_GROUPS = seedGroups as CourseGroup[]

const BASE: PlannerState = {
  groups: SEED_GROUPS,
  transferEvaluations: [],
  majorApprovals: [],
  requirements: [],
  schedules: [],
  activeScheduleId: null,
  courseNotes: {},
  preferences: DEFAULT_PREFERENCES,
}

/** True when the build is connected to accounts, so many people share the same code. */
export const HAS_ACCOUNTS = Boolean(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY)

/**
 * Optional git-ignored file with approvals, requirements and plans. See personal.example.json.
 * One person's file must never reach a shared site, so vite.config.ts blanks it in builds with accounts.
 */
const personalFiles = import.meta.glob('../data/personal.local.json', { eager: true, import: 'default' })

export function initialState(personal: unknown = HAS_ACCOUNTS ? undefined : Object.values(personalFiles)[0]): PlannerState {
  const merged = { ...BASE, ...(personal as Partial<PlannerState> | undefined) }
  const parsed = plannerStateSchema.safeParse(merged)
  if (!parsed.success) throw new Error(`personal.local.json is invalid: ${describeZodError(parsed.error).join('; ')}`)
  const state = parsed.data
  return { ...state, activeScheduleId: state.activeScheduleId ?? state.schedules[0]?.id ?? null }
}
