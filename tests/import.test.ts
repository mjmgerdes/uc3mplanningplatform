import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseCsv } from '../src/import/csv.ts'
import { officialPageUrl, parseOfficialPage } from '../src/import/parseOfficialPage.ts'
import { groupsToCsv, parseTimetableCsv, parseTimetableJson, reviewImport } from '../src/import/timetableImport.ts'
import { SEED_GROUPS } from '../src/store/defaults.ts'
import { courseMap, group } from './helpers.ts'

const NOW = '2026-12-16T00:00:00.000Z'
const html = readFileSync('tests/fixtures/official-demografia.html', 'utf8')
const meetingsOf = (g: { meetings: object[] }) => g.meetings.map((m) => ({ ...m, id: '' }))

describe('official timetable page', () => {
  const page = parseOfficialPage(html, { importedAt: NOW })
  it('reads groups, linked lecture, dates, rooms and campus', () => {
    expect(page.errors).toEqual([])
    expect(page.warnings).toEqual([])
    expect(page.groups.map((g) => [g.id, g.campus, g.complete])).toEqual([['16637:55:Getafe', 'Getafe', true], ['16637:56:Getafe', 'Getafe', true]])
  })
  it('agrees with the bundled records transcribed from the same page', () => {
    for (const g of page.groups) {
      const seed = SEED_GROUPS.find((s) => s.id === g.id)!
      expect(meetingsOf(g).map((m) => ({ ...m, sourceLabel: '' }))).toEqual(meetingsOf(seed).map((m) => ({ ...m, sourceLabel: '' })))
    }
  })
  it('refuses the wrong semester, year, or an incomplete copy', () => {
    const errors = (from: string | RegExp, to: string) => parseOfficialPage(html.replace(from, to), { importedAt: NOW }).errors.join()
    expect(errors('2o. cuatrimestre', '1o. cuatrimestre')).toMatch(/first semester/)
    expect(errors('2026/2027, ', '2025/2026, ')).toMatch(/not 2026/)
    expect(errors(/<header>.*<\/header>/, '')).toMatch(/whole page/)
    expect(parseOfficialPage('<p>hello</p>', { importedAt: NOW }).groups).toEqual([])
  })
  it('marks a group without a practical session as incomplete', () => {
    const r = parseOfficialPage(html.replace('(grupos 55 y 56)', '(grupos 55, 56 y 57)'), { importedAt: NOW })
    expect(r.groups.find((g) => g.label === '57')).toMatchObject({ complete: false, issues: [expect.stringMatching(/none is shown/)] })
  })
  it('flags unreadable dates and times instead of guessing', () => {
    const r = parseOfficialPage(html.replace('27.ene-17.mar:', 'semanas impares:'), { importedAt: NOW })
    expect(r.warnings[0]).toMatch(/semanas impares/)
    const t = parseOfficialPage(html.replace('16:15 a 17:45', 'por determinar'), { importedAt: NOW })
    expect(t.errors[0]).toMatch(/no valid class time/)
    expect(t.groups.find((g) => g.label === '55')!.complete).toBe(false)
  })
  it('builds the link to the public page', () => {
    expect(officialPageUrl('16637', '504', 'Getafe')).toBe(SEED_GROUPS[0]!.provenance.url)
  })
})

describe('CSV and JSON import', () => {
  const head = 'course_code,group,kind,weekday,start,end,date_start,date_end,weeks,campus,room,language,professor,source_url,verified_at\n'
  it('parses quoted CSV', () => {
    expect(parseCsv('A,b\r\n"x, ""y""","1\n2"\r\n')).toEqual([{ a: 'x, "y"', b: '1\n2' }])
    expect(() => parseCsv('a\n"x')).toThrow()
  })
  it('merges rows into linked meetings and keeps unknowns unknown', () => {
    const r = parseTimetableCsv(head +
      '16637,55,lecture,Mon,9:00,10:30,2027-02-01,2027-03-15,,Getafe,1.1,English,,,\n' +
      '16637,55,lecture,Mon,9:00,10:30,2027-04-05,2027-05-03,,Getafe,1.1,,,,\n' +
      '16637,55,practice,miércoles,11:00,12:30,,,1-3,getafe,,,,,\n' +
      '19770,1,,Tue,11:00,12:30,,,,,,,,,\n', NOW)
    expect(r.errors).toEqual([])
    expect(r.groups[0]!.meetings.map((m) => m.dateRanges.length)).toEqual([2, 1])
    expect(r.groups[1]).toMatchObject({ campus: null, language: null, professor: null, provenance: { verifiedAt: null, source: 'csv' } })
    expect(r.groups[1]!.meetings[0]!.dateRanges).toEqual([])
  })
  it('rejects bad rows by line and marks the rest of that group incomplete', () => {
    const r = parseTimetableCsv(head +
      '16637,55,lecture,Mon,09:00,10:30,,,,Getafe,,,,,\n16637,55,practice,Funday,09:00,10:30,,,,Getafe,,,,,\n' +
      '16637,56,lecture,Mon,11:00,10:30,,,,Getafe,,,,,\n16637,56,lecture,Mon,11:00,12:30,2027-02-30,2027-03-01,,Getafe,,,,,\n', NOW)
    expect(r.errors).toEqual([
      expect.stringMatching(/^Row 3: unknown weekday/), expect.stringMatching(/^Row 4: class ends/), expect.stringMatching(/^Row 5: dates/),
    ])
    expect(r.groups).toHaveLength(1)
    expect(r.groups[0]!.complete).toBe(false)
  })
  it('round-trips through CSV and JSON', () => {
    const back = parseTimetableCsv(groupsToCsv(SEED_GROUPS), NOW).groups
    expect(back.map((g) => [g.id, g.meetings.map((m) => [m.weekday, m.start, m.end, m.dateRanges])]))
      .toEqual(SEED_GROUPS.map((g) => [g.id, g.meetings.map((m) => [m.weekday, m.start, m.end, m.dateRanges])]))
    expect(parseTimetableJson(JSON.stringify({ groups: SEED_GROUPS }), NOW).groups).toHaveLength(SEED_GROUPS.length)
    expect(parseTimetableJson('[{"id":"x"}]', NOW).errors[0]).toMatch(/^Group 1/)
    expect(parseTimetableJson('nope', NOW).errors).toHaveLength(1)
  })
})

describe('import review', () => {
  const review = (g: ReturnType<typeof group>, existing: ReturnType<typeof group>[] = []) =>
    reviewImport([g], courseMap, new Map(existing.map((x) => [x.id, x])))[0]!
  const two = group('16637', '1', [[1, '09:00', '10:30'], [2, '09:00', '10:30']])
  it('rejects unknown and unavailable courses', () => {
    expect(review({ ...two, courseCode: '99999' }).action).toBe('rejected')
    expect(review({ ...two, courseCode: '20971' }).problems[0]).toMatch(/not offered/)
  })
  it('distinguishes new, unchanged, replacement, and shrinking records', () => {
    expect(review(two).action).toBe('new')
    expect(review(two, [two]).action).toBe('unchanged')
    expect(review({ ...two, label: '1', professor: 'X' }, [two])).toMatchObject({ action: 'replace', recommended: true })
    expect(review({ ...two, meetings: two.meetings.slice(1) }, [two])).toMatchObject({ action: 'replace', recommended: false })
  })
  it('flags a 6 ECTS course with one class, and a campus mismatch', () => {
    const r = review({ ...two, campus: 'Leganés', meetings: two.meetings.slice(1) })
    expect(r.group.complete).toBe(false)
    expect(r.problems.join()).toMatch(/two.*not Leganés/)
  })
})
