/** Core entities. Each is stored and evolved separately; see CLAUDE.md for the data model. */

export type Campus = 'Getafe' | 'Leganés' | 'Colmenarejo'
export type ListingLanguage = 'English' | 'Bilingual'
/** 1 = Monday … 6 = Saturday, 7 = Sunday */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7

// ---------------------------------------------------------------- Catalogue (static, read-only)

/** One row of the original catalogue: a course as offered inside one degree program. */
export interface Listing {
  id: string
  courseCode: string
  title: string | null
  year: number | null
  degreeCode: string
  degreeName: string
  /** UC3M course type letter exactly as displayed (B, O, P, H). */
  type: string
  ects: number
  language: ListingLanguage
  campus: Campus
  /** Name of the screenshot the row was transcribed from. */
  sourceImage: string
  /** Extracted evidence crop, served from /evidence when extracted locally. */
  evidence: string
}

/** A unique UC3M course code. Credits belong here, never to listings. */
export interface Course {
  code: string
  title: string | null
  ects: number
  languages: ListingLanguage[]
  campuses: Campus[]
  types: string[]
  years: number[]
  listings: Listing[]
}

export interface CatalogueFile {
  meta: { sourceFile: string; sourceSha256: string; listingCount: number; courseCount: number }
  listings: Listing[]
}

// ---------------------------------------------------------------- Timetable

export interface DateRange {
  /** ISO dates, inclusive. */
  start: string
  end: string
  room: string | null
}

export type MeetingKind = 'lecture' | 'practice' | 'lab' | 'other'

/** A weekly class meeting. Every meeting in a group is required (linked). */
export interface Meeting {
  id: string
  kind: MeetingKind
  /** Label as shown by the source, e.g. "MAGISTRAL (grupos 55 y 56)". */
  sourceLabel: string | null
  weekday: Weekday
  start: string
  end: string
  /** Empty means the teaching dates are unknown. */
  dateRanges: DateRange[]
  /** Overrides the group campus when one meeting is elsewhere. */
  campus: Campus | null
}

export type ProvenanceSource = 'uc3m-public-timetable' | 'csv' | 'json' | 'manual'

export interface Provenance {
  source: ProvenanceSource
  url: string | null
  /** When a person or importer last checked the values against UC3M. Null = never verified. */
  verifiedAt: string | null
  importedAt: string
  note: string | null
}

export interface CourseGroup {
  id: string
  courseCode: string
  label: string
  campus: Campus | null
  language: 'English' | 'Spanish' | null
  professor: string | null
  meetings: Meeting[]
  /** False when the record is known or suspected to miss required meetings. */
  complete: boolean
  /** Human-readable data problems found at import or entry. */
  issues: string[]
  provenance: Provenance
}

// ---------------------------------------------------------------- Transfer and graduation

export type PetitionStatus =
  | 'not-started'
  | 'preparing'
  | 'submitted'
  | 'more-info'
  | 'approved'
  | 'denied'

/** What LSA granted. These are deliberately distinct and never inferred from each other. */
export type CreditType = 'exact' | 'departmental' | 'none'

interface Petition {
  id: string
  courseCode: string
  status: PetitionStatus
  submittedAt: string | null
  decidedAt: string | null
  link: string
  notes: string
  evidence: string
  requirementIds: string[]
}

/** Stage 1: LSA approval to transfer the course. */
export interface TransferEvaluation extends Petition {
  creditType: CreditType | null
  /** UM course for an exact equivalency, or the departmental designation (e.g. PSYCH 2XX). */
  umCourse: string
  /** Verified UM credits. Null = unknown. Never derived from ECTS. */
  umCredits: number | null
  /** Distribution area granted by LSA, if any. */
  distribution: string | null
}

export type MajorCreditType = 'exact' | 'major-exception' | 'none'

/** Stage 2: Psychology Department approval for the course to count toward BCN. */
export interface MajorApproval extends Petition {
  creditType: MajorCreditType | null
  /** The wording of the approval, e.g. a course number or "Advanced Course". */
  countsAs: string
  /** Psychology in-residence credits granted. Null = not addressed. */
  residencyCredits: number | null
}

export type ApprovalStage = 'lsa' | 'major'

export interface Requirement {
  id: string
  label: string
  detail: string
  unit: 'courses' | 'credits'
  /** Null = the remaining amount has not been confirmed. */
  needed: number | null
  /** Stages that must be approved before a course is confirmed for this requirement. */
  stages: ApprovalStage[]
  /** Which credits count for credit-based requirements. */
  creditSource: 'um-credits' | 'residency-credits'
  /** LSA distribution areas that count automatically. */
  distributions: string[]
  done: boolean
  notes: string
}

// ---------------------------------------------------------------- Schedules

export interface ScheduleItem {
  courseCode: string
  groupId: string | null
  courseLocked: boolean
  groupLocked: boolean
}

export interface UnavailableBlock {
  id: string
  label: string
  weekday: Weekday
  start: string
  end: string
}

export interface Schedule {
  id: string
  name: string
  favorite: boolean
  items: ScheduleItem[]
  blocks: UnavailableBlock[]
  notes: string
  createdAt: string
  updatedAt: string
}

export interface CourseNote {
  favorite: boolean
  /** Documented workload, 1 (light) to 5 (heavy). Null = not documented. */
  difficulty: number | null
  difficultySource: string
  notes: string
}

// ---------------------------------------------------------------- Scheduling preferences

export type ConstraintMode = 'hard' | 'soft' | 'off'

export interface CoursePool {
  id: string
  name: string
  courseCodes: string[]
  min: number
}

export const WEIGHT_KEYS = [
  'coverage',
  'freeFriday',
  'freeMonday',
  'campusDays',
  'earlyMornings',
  'gaps',
  'workload',
  'verifiedTransfers',
] as const
export type WeightKey = (typeof WEIGHT_KEYS)[number]

export interface Preferences {
  requiredCourses: string[]
  pools: CoursePool[]
  /** Course code → group id that must be used. */
  lockedGroups: Record<string, string>
  minEcts: { mode: ConstraintMode; value: number }
  maxEcts: { mode: ConstraintMode; value: number }
  excludedWeekdays: { mode: ConstraintMode; value: Weekday[] }
  earliestStart: { mode: ConstraintMode; value: string }
  latestEnd: { mode: ConstraintMode; value: string }
  campuses: { mode: ConstraintMode; value: Campus[] }
  travel: { mode: ConstraintMode; minutes: number }
  /** Permit courses with no usable timetable. Results using them are marked incomplete. */
  allowIncomplete: boolean
  /** Classes starting before this count as early. */
  earlyThreshold: string
  weights: Record<WeightKey, number>
  blocks: UnavailableBlock[]
}

// ---------------------------------------------------------------- Persisted state

export interface PlannerState {
  groups: CourseGroup[]
  transferEvaluations: TransferEvaluation[]
  majorApprovals: MajorApproval[]
  requirements: Requirement[]
  schedules: Schedule[]
  activeScheduleId: string | null
  courseNotes: Record<string, CourseNote>
  preferences: Preferences
}
