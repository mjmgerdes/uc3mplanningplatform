import catalogue from '../src/data/catalogue.json'
import { buildCourses } from '../src/domain/courses.ts'
import type { Campus, CatalogueFile, Course, CourseGroup, MajorApproval, Meeting, Requirement, TransferEvaluation, Weekday } from '../src/domain/types.ts'

export const file = catalogue as CatalogueFile
export const courses = buildCourses(file.listings)
export const courseMap = new Map(courses.map((c) => [c.code, c]))

export const FULL = [{ start: '2027-01-26', end: '2027-05-07', room: null }]

type MeetingSpec = [Weekday, string, string, Meeting['dateRanges']?, (Campus | null)?]

/** Synthetic timetable data for tests only. */
export function group(courseCode: string, label: string, meetings: MeetingSpec[], extra: Partial<CourseGroup> = {}): CourseGroup {
  const id = `${courseCode}:${label}`
  return {
    id, courseCode, label, campus: 'Getafe', language: null, professor: null,
    meetings: meetings.map(([weekday, start, end, dateRanges = FULL, campus = null], i) => ({
      id: `${id}:m${i}`, kind: 'lecture', sourceLabel: null, weekday, start, end, dateRanges, campus,
    })),
    complete: true, issues: [],
    provenance: { source: 'manual', url: null, verifiedAt: null, importedAt: '2026-12-15T00:00:00Z', note: 'test' },
    ...extra,
  }
}

export const testCourse = (code: string, ects = 6, campuses: Campus[] = ['Getafe']): Course => ({
  code, title: `Course ${code}`, ects, languages: ['English'], campuses, types: ['O'], years: [2], listings: [],
})

export const lsa = (courseCode: string, extra: Partial<TransferEvaluation> = {}): TransferEvaluation => ({
  id: `lsa-${courseCode}`, courseCode, status: 'approved', submittedAt: null, decidedAt: null, link: '', notes: '', evidence: '',
  requirementIds: [], creditType: null, umCourse: '', umCredits: null, distribution: null, ...extra,
})
export const major = (courseCode: string, extra: Partial<MajorApproval> = {}): MajorApproval => ({
  id: `major-${courseCode}`, courseCode, status: 'approved', submittedAt: null, decidedAt: null, link: '', notes: '', evidence: '',
  requirementIds: [], creditType: null, countsAs: '', residencyCredits: null, ...extra,
})
export const requirement = (id: string, extra: Partial<Requirement> = {}): Requirement => ({
  id, label: id, detail: '', unit: 'courses', needed: 1, stages: ['lsa', 'major'], creditSource: 'um-credits', distributions: [], done: false, notes: '', ...extra,
})
