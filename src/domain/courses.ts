import type { Course, Listing } from './types.ts'

/**
 * Codes that must never appear as available, even if present in a source.
 * 20971 Educational Psychology is not offered in Spring 2027.
 */
export const UNAVAILABLE_CODES: ReadonlySet<string> = new Set(['20971'])

const unique = <T>(xs: T[]) => [...new Set(xs)].sort()

/** Collapse degree listings into unique courses. Credits are counted once per code. */
export function buildCourses(listings: Listing[]): Course[] {
  const byCode = new Map<string, Listing[]>()
  for (const l of listings) {
    if (UNAVAILABLE_CODES.has(l.courseCode)) continue
    const group = byCode.get(l.courseCode)
    if (group) group.push(l)
    else byCode.set(l.courseCode, [l])
  }
  return [...byCode].map(([code, ls]) => {
    const ects = new Set(ls.map((l) => l.ects))
    if (ects.size > 1) throw new Error(`Course ${code} has listings with different ECTS values.`)
    return {
      code,
      title: ls.find((l) => l.title)?.title ?? null,
      ects: ls[0]!.ects,
      languages: unique(ls.map((l) => l.language)),
      campuses: unique(ls.map((l) => l.campus)),
      types: unique(ls.map((l) => l.type)),
      years: unique(ls.flatMap((l) => (l.year === null ? [] : [l.year]))),
      listings: ls,
    }
  })
}

export const courseTitle = (c: Course | undefined, code = '') =>
  c ? (c.title ?? `Untitled course ${c.code}`) : `Unknown course ${code}`

export const normalizeText = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Total ECTS over unique course codes. */
export function totalEcts(codes: string[], courses: ReadonlyMap<string, Course>): number {
  return [...new Set(codes)].reduce((sum, code) => sum + (courses.get(code)?.ects ?? 0), 0)
}
