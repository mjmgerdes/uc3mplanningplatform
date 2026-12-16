import { existsSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { buildCourses, totalEcts } from '../src/domain/courses.ts'
import { extractListings, readRowsLiteral } from '../src/import/extractCatalogue.ts'
import { courseMap, courses, file } from './helpers.ts'

const SOURCE = 'UC3M.html'
const html = (rows: unknown[]) => `<script>\nconst rows=${JSON.stringify(rows)}, titles=[]\n</script>`
const row = [19770, 'A "quoted" ] title', 2, '517-Bachelor in Neuroscience', 'O', 6, 'English', 'Getafe', 'a.webp', 'UklG']

describe('catalogue extraction', () => {
  it('has the expected 571 listings and 474 unique course codes', () => {
    expect(file.listings).toHaveLength(571)
    expect(file.meta).toMatchObject({ listingCount: 571, courseCount: 474 })
    expect(new Set(file.listings.map((l) => l.courseCode)).size).toBe(474)
    expect(courses).toHaveLength(474)
    expect(new Set(file.listings.map((l) => l.id)).size).toBe(571)
  })

  it('reads the rows array without running scripts, even with brackets inside strings', () => {
    expect(readRowsLiteral(html([row]))).toEqual([row])
    expect(extractListings(html([row]))[0]!.listing).toMatchObject({ courseCode: '19770', degreeCode: '517', title: 'A "quoted" ] title' })
  })

  it('rejects malformed rows and keeps blanks as null', () => {
    expect(() => extractListings(html([[...row.slice(0, 5), 0, ...row.slice(6)]]))).toThrow(/ECTS/)
    expect(() => extractListings('<html></html>')).toThrow(/const rows/)
    const blank = [...row]
    blank[1] = ''
    blank[2] = ''
    expect(extractListings(html([blank]))[0]!.listing).toMatchObject({ title: null, year: null })
  })

  it('keeps the two untitled courses untitled', () => {
    expect(courseMap.get('20139')!.title).toBeNull()
    expect(courseMap.get('20140')!.title).toBeNull()
  })

  it.runIf(existsSync(SOURCE))('matches the original source file, which is unmodified', () => {
    const source = readFileSync(SOURCE)
    expect(createHash('sha256').update(source).digest('hex')).toBe(file.meta.sourceSha256)
    expect(extractListings(source.toString('utf8')).map((e) => e.listing)).toEqual(file.listings)
  })

  it('never commits private material to the public repository', () => {
    const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n')
    expect(tracked.filter((f) => /UC3M\.html|personal\.local|public\/evidence|backup.*\.json|^\.env(?!\.example$)/.test(f))).toEqual([])
    // The template may list setting names, never values.
    expect(readFileSync('.env.example', 'utf8').split('\n').filter((l) => /^[^#=]+=./.test(l))).toEqual([])
  })
})

describe('duplicate listings', () => {
  it('collapses listings to one course and keeps every degree relationship', () => {
    const demography = courseMap.get('16637')!
    expect(demography.listings.map((l) => l.degreeCode).sort()).toEqual(['504', '505', '506', '507', '508'])
    expect(demography.ects).toBe(6)
    expect(courses.reduce((n, c) => n + c.listings.length, 0)).toBe(571)
  })

  it('excludes 20971 Educational Psychology even if a source lists it', () => {
    expect(courseMap.has('20971')).toBe(false)
    expect(buildCourses([{ ...file.listings[0]!, courseCode: '20971' }])).toEqual([])
  })

  it('refuses listings of one code with different ECTS', () => {
    const l = file.listings[0]!
    expect(() => buildCourses([l, { ...l, id: 'x', ects: 3 }])).toThrow(/different ECTS/)
  })
})

describe('ECTS', () => {
  it('counts each code once and supports fractional credits', () => {
    expect(totalEcts(['16637', '16637', '19770'], courseMap)).toBe(12)
    const small = courses.find((c) => c.ects === 1.5)!
    expect(totalEcts([small.code, '16637'], courseMap)).toBe(7.5)
    expect(totalEcts(['19770', '16637', '19615', '16641'], courseMap)).toBe(24)
  })
})
