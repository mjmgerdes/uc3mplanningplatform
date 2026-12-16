import { weeksToRanges } from '../domain/calendar.ts'
import { UNAVAILABLE_CODES } from '../domain/courses.ts'
import { isIsoDate, isTime } from '../domain/time.ts'
import type { Campus, Course, CourseGroup, DateRange, Meeting, MeetingKind, Weekday } from '../domain/types.ts'
import { parseCsv, toCsv } from './csv.ts'
import { describeZodError, groupSchema } from './schema.ts'

export interface ParsedImport {
  groups: CourseGroup[]
  errors: string[]
  warnings: string[]
}

export const CSV_COLUMNS = [
  'course_code', 'group', 'kind', 'weekday', 'start', 'end', 'date_start', 'date_end', 'weeks',
  'campus', 'room', 'language', 'professor', 'source_url', 'verified_at',
] as const

const DAY_NAMES: Record<string, Weekday> = {}
;[
  ['1', 'mon', 'monday', 'lunes', 'l'],
  ['2', 'tue', 'tuesday', 'martes', 'm'],
  ['3', 'wed', 'wednesday', 'miercoles', 'x'],
  ['4', 'thu', 'thursday', 'jueves', 'j'],
  ['5', 'fri', 'friday', 'viernes', 'v'],
  ['6', 'sat', 'saturday', 'sabado', 's'],
].forEach((names, i) => names.forEach((n) => (DAY_NAMES[n] = (i + 1) as Weekday)))

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
const CAMPUSES: Record<string, Campus> = { getafe: 'Getafe', leganes: 'Leganés', colmenarejo: 'Colmenarejo' }
const LANGUAGES: Record<string, 'English' | 'Spanish'> = { english: 'English', en: 'English', spanish: 'Spanish', es: 'Spanish' }
const KINDS: Record<string, MeetingKind> = {
  lecture: 'lecture', magistral: 'lecture', practice: 'practice', practicas: 'practice', lab: 'lab', laboratorio: 'lab', other: 'other',
}

/**
 * One CSV row = one date range of one meeting. Rows sharing course, group, kind, weekday and time
 * are merged into a single meeting. Bad rows are rejected with a reason, never repaired by guessing.
 */
export function parseTimetableCsv(text: string, importedAt: string): ParsedImport {
  const result: ParsedImport = { groups: [], errors: [], warnings: [] }
  let rows: Record<string, string>[]
  try {
    rows = parseCsv(text)
  } catch (e) {
    result.errors.push((e as Error).message)
    return result
  }
  if (!rows.length) {
    result.errors.push('The file has no data rows.')
    return result
  }
  const missing = ['course_code', 'group', 'weekday', 'start', 'end'].filter((c) => !(c in rows[0]!))
  if (missing.length) {
    result.errors.push(`Missing columns: ${missing.join(', ')}.`)
    return result
  }
  const groups = new Map<string, CourseGroup>()
  /** Groups with a rejected row: the rest of the group must not look complete. */
  const damaged = new Set<string>()
  rows.forEach((row, i) => {
    const code = row.course_code ?? ''
    const label = row.group ?? ''
    const campusText = fold(row.campus ?? '')
    const campus = campusText ? (CAMPUSES[campusText] ?? null) : null
    const id = `${code}:${label}:${campus ?? 'unknown'}`
    const reject = (why: string) => {
      result.errors.push(`Row ${i + 2}: ${why}`)
      damaged.add(`${code}:${label}`)
    }
    if (!/^\d+$/.test(code)) return reject(`invalid course code "${code}"`)
    if (!label) return reject('group is empty')
    if (campusText && !campus) return reject(`unknown campus "${row.campus}"`)
    const weekday = DAY_NAMES[fold(row.weekday ?? '')]
    if (!weekday) return reject(`unknown weekday "${row.weekday}"`)
    const start = (row.start ?? '').padStart(5, '0')
    const end = (row.end ?? '').padStart(5, '0')
    if (!isTime(start) || !isTime(end)) return reject(`invalid time "${row.start}"–"${row.end}"`)
    if (end <= start) return reject(`class ends (${end}) before it starts (${start})`)
    const kind = row.kind ? KINDS[fold(row.kind)] : 'other'
    if (!kind) return reject(`unknown kind "${row.kind}"`)
    const language = row.language ? LANGUAGES[fold(row.language)] : null
    if (language === undefined) return reject(`unknown language "${row.language}"`)
    if (row.verified_at && Number.isNaN(Date.parse(row.verified_at))) return reject(`invalid verified_at "${row.verified_at}"`)

    const room = row.room || null
    let ranges: DateRange[] = []
    if (row.date_start || row.date_end) {
      if (!isIsoDate(row.date_start ?? '') || !isIsoDate(row.date_end ?? '')) return reject('dates must be YYYY-MM-DD, with both start and end')
      if (row.date_end! < row.date_start!) return reject('date_end is before date_start')
      ranges = [{ start: row.date_start!, end: row.date_end!, room }]
    } else if (row.weeks) {
      try {
        ranges = weeksToRanges(row.weeks).map((r) => ({ ...r, room }))
      } catch (e) {
        return reject((e as Error).message)
      }
    }

    let group = groups.get(id)
    if (!group) {
      group = {
        id, courseCode: code, label, campus, language, professor: row.professor || null, meetings: [], complete: true, issues: [],
        provenance: {
          source: 'csv', url: row.source_url || null,
          verifiedAt: row.verified_at ? new Date(row.verified_at).toISOString() : null, importedAt, note: null,
        },
      }
      groups.set(id, group)
    } else {
      if (language && group.language && language !== group.language) return reject(`language differs from other rows of group ${label}`)
      group.language ??= language
      group.professor ??= row.professor || null
    }
    const same = group.meetings.find((m) => m.kind === kind && m.weekday === weekday && m.start === start && m.end === end)
    if (same) same.dateRanges.push(...ranges)
    else
      group.meetings.push({
        id: `${id}:m${group.meetings.length + 1}`, kind, sourceLabel: null, weekday, start, end, dateRanges: ranges, campus: null,
      } satisfies Meeting)
  })
  for (const g of groups.values()) {
    if (damaged.has(`${g.courseCode}:${g.label}`)) {
      g.complete = false
      g.issues.push('At least one row for this group was rejected during import.')
    }
  }
  result.groups = [...groups.values()]
  return result
}

/** Accepts an array of groups or `{ "groups": [...] }` in the app's own group format. */
export function parseTimetableJson(text: string, importedAt: string): ParsedImport {
  const result: ParsedImport = { groups: [], errors: [], warnings: [] }
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    result.errors.push('The file is not valid JSON.')
    return result
  }
  const list = Array.isArray(data) ? data : (data as { groups?: unknown } | null)?.groups
  if (!Array.isArray(list)) {
    result.errors.push('Expected a list of groups, or an object with a "groups" list.')
    return result
  }
  list.forEach((raw, i) => {
    const parsed = groupSchema.safeParse(raw)
    if (parsed.success) {
      result.groups.push({ ...parsed.data, provenance: { ...parsed.data.provenance, importedAt } })
    } else result.errors.push(`Group ${i + 1}: ${describeZodError(parsed.error, 3).join('; ')}`)
  })
  return result
}

export type ReviewAction = 'new' | 'replace' | 'unchanged' | 'rejected'

export interface ReviewedGroup {
  group: CourseGroup
  action: ReviewAction
  problems: string[]
  /** Preselected in the import table. */
  recommended: boolean
}

const fingerprint = (g: CourseGroup) =>
  JSON.stringify([g.label, g.campus, g.language, g.professor, g.complete, g.meetings.map(({ id: _id, ...m }) => m)])

/** Cross-check parsed groups against the catalogue and existing records. */
export function reviewImport(
  groups: CourseGroup[],
  courses: ReadonlyMap<string, Course>,
  existing: ReadonlyMap<string, CourseGroup>,
): ReviewedGroup[] {
  const seen = new Set<string>()
  return groups.map((original) => {
    let group = original
    const reject = (why: string): ReviewedGroup => ({ group, action: 'rejected', problems: [why], recommended: false })
    if (UNAVAILABLE_CODES.has(group.courseCode)) return reject('This course is not offered in Spring 2027.')
    const course = courses.get(group.courseCode)
    if (!course) return reject('This course code is not in the catalogue of English and bilingual courses.')
    if (seen.has(group.id)) return reject('The same group appears twice in this import.')
    seen.add(group.id)

    const added: string[] = []
    if (!group.meetings.length) added.push('No class meetings.')
    // UC3M teaching model: 6 ECTS courses meet twice a week, 3 ECTS courses once.
    else if (course.ects >= 6 && group.meetings.length < 2)
      added.push(`Only one weekly class for a ${course.ects} ECTS course; UC3M normally schedules two.`)
    const incomplete = added.length > 0
    if (group.campus && !course.campuses.includes(group.campus))
      added.push(`The catalogue lists this course in ${course.campuses.join(' and ')}, not ${group.campus}.`)
    if (!group.campus) added.push('Campus unknown.')
    if (group.language === 'Spanish') added.push('This group is taught in Spanish.')
    if (group.meetings.some((m) => !m.dateRanges.length) && !group.issues.some((i) => /dates/i.test(i))) added.push('Teaching dates unknown.')
    for (let i = 0; i < group.meetings.length; i++)
      for (const b of group.meetings.slice(i + 1)) {
        const a = group.meetings[i]!
        if (a.weekday === b.weekday && a.start < b.end && b.start < a.end) added.push(`Two classes in this group overlap at ${b.start}.`)
      }
    const fresh = added.filter((p) => !group.issues.includes(p))
    if (fresh.length || incomplete)
      group = { ...group, complete: group.complete && !incomplete, issues: [...group.issues, ...fresh] }

    const before = existing.get(group.id)
    const problems = [...group.issues]
    let recommended = true
    if (before && before.meetings.length > group.meetings.length) {
      problems.push(`The saved record has ${before.meetings.length} classes and this one has ${group.meetings.length}.`)
      recommended = false
    }
    const action = !before ? 'new' : fingerprint(before) === fingerprint(group) ? 'unchanged' : 'replace'
    return { group, action, problems, recommended }
  })
}

export function groupsToCsv(groups: CourseGroup[]): string {
  const rows: (string | null)[][] = [[...CSV_COLUMNS]]
  for (const g of groups)
    for (const m of g.meetings)
      for (const r of m.dateRanges.length ? m.dateRanges : [null])
        rows.push([
          g.courseCode, g.label, m.kind, String(m.weekday), m.start, m.end, r?.start ?? '', r?.end ?? '', '',
          m.campus ?? g.campus, r?.room ?? '', g.language, g.professor, g.provenance.url, g.provenance.verifiedAt,
        ])
  return toCsv(rows)
}
