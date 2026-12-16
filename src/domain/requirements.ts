import type { MajorApproval, PetitionStatus, Requirement, TransferEvaluation } from './types.ts'

/**
 * confirmed  every stage the requirement needs is approved
 * partial    at least one needed stage is approved, the others are still open
 * potential  linked by the user, nothing approved yet
 * denied     a needed stage was denied
 */
export type CoverageLevel = 'confirmed' | 'partial' | 'potential' | 'denied'

export interface CourseCoverage {
  courseCode: string
  level: CoverageLevel
  lsa: PetitionStatus
  major: PetitionStatus
  /** Credits toward a credit-based requirement. Null = not verified. */
  credits: number | null
}

export interface RequirementCoverage {
  requirement: Requirement
  courses: CourseCoverage[]
  /** Confirmed courses or credits. Unverified credit amounts add nothing. */
  confirmed: number
  satisfied: boolean
  /** Best state reached, for display and ranking. */
  level: CoverageLevel | 'none' | 'done'
}

export interface ApprovalRecords {
  transferEvaluations: TransferEvaluation[]
  majorApprovals: MajorApproval[]
}

export const petitionStatus = (p: { status: PetitionStatus } | undefined): PetitionStatus => p?.status ?? 'not-started'

/** Is this course connected to this requirement, by an explicit link or a granted distribution area? */
function isLinked(r: Requirement, lsa?: TransferEvaluation, major?: MajorApproval): boolean {
  return Boolean(
    lsa?.requirementIds.includes(r.id) ||
      major?.requirementIds.includes(r.id) ||
      (lsa?.distribution && r.distributions.includes(lsa.distribution)),
  )
}

export function courseCoverage(r: Requirement, code: string, records: ApprovalRecords): CourseCoverage | null {
  const lsa = records.transferEvaluations.find((t) => t.courseCode === code)
  const major = records.majorApprovals.find((m) => m.courseCode === code)
  if (!isLinked(r, lsa, major)) return null
  const statuses = r.stages.map((s) => petitionStatus(s === 'lsa' ? lsa : major))
  const level: CoverageLevel = statuses.includes('denied')
    ? 'denied'
    : statuses.every((s) => s === 'approved')
      ? 'confirmed'
      : statuses.includes('approved')
        ? 'partial'
        : 'potential'
  return {
    courseCode: code,
    level,
    lsa: petitionStatus(lsa),
    major: petitionStatus(major),
    credits: (r.creditSource === 'um-credits' ? lsa?.umCredits : major?.residencyCredits) ?? null,
  }
}

const ORDER: CoverageLevel[] = ['confirmed', 'partial', 'potential', 'denied']

export function requirementCoverage(
  requirements: Requirement[],
  codes: string[],
  records: ApprovalRecords,
): RequirementCoverage[] {
  const unique = [...new Set(codes)]
  return requirements.map((requirement) => {
    const courses = unique.flatMap((c) => courseCoverage(requirement, c, records) ?? [])
    const approved = courses.filter((c) => c.level === 'confirmed')
    const confirmed =
      requirement.unit === 'courses' ? approved.length : approved.reduce((sum, c) => sum + (c.credits ?? 0), 0)
    const satisfied = requirement.done || (requirement.needed !== null && confirmed >= requirement.needed)
    const best = ORDER.find((l) => courses.some((c) => c.level === l)) ?? 'none'
    return { requirement, courses, confirmed, satisfied, level: requirement.done ? 'done' : best }
  })
}

/** Verified UM credits: LSA-approved courses with an explicitly recorded amount only. */
export function verifiedUmCredits(codes: string[], evaluations: TransferEvaluation[]) {
  let credits = 0
  const unverified: string[] = []
  for (const code of new Set(codes)) {
    const e = evaluations.find((t) => t.courseCode === code)
    if (e?.status === 'approved' && e.umCredits !== null) credits += e.umCredits
    else unverified.push(code)
  }
  return { credits, unverified }
}
