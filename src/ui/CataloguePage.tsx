import { useDeferredValue, useMemo, useState } from 'react'
import { catalogue, courses, degrees } from '../data/catalogue.ts'
import { courseTitle, normalizeText } from '../domain/courses.ts'
import { petitionStatus, requirementCoverage } from '../domain/requirements.ts'
import { addCourse, addSchedule, makeSchedule, removeCourse } from '../domain/scheduleOps.ts'
import { dayShort, WEEKDAYS } from '../domain/time.ts'
import type { Course, CourseNote, PetitionStatus, Weekday } from '../domain/types.ts'
import { PETITION_LABEL, Status } from './bits.tsx'
import { usePlanner } from './context.tsx'

const NO_FILTERS = {
  q: '', degree: '', year: '', campus: '', ects: '', language: '', lsa: '', major: '', distribution: '', requirement: '',
  freeDays: [] as Weekday[], startFrom: '', endBy: '', difficulty: '', favorites: false, timetable: false,
}
type Filters = typeof NO_FILTERS
type SortKey = 'code' | 'title' | 'ects' | 'campus' | 'language' | 'year' | 'groups' | 'lsa' | 'major' | 'difficulty'

// Kept for the session so the view survives moving between pages.
let remembered: { filters: Filters; sort: { key: SortKey; dir: 1 | -1 } } = { filters: NO_FILTERS, sort: { key: 'code', dir: 1 } }

const searchText = new Map(
  courses.map((c) => [c.code, normalizeText([c.code, c.title ?? '', ...c.listings.map((l) => `${l.degreeCode} ${l.degreeName}`)].join(' '))]),
)
const YEARS = [...new Set(courses.flatMap((c) => c.years))].sort()
const ECTS = [...new Set(courses.map((c) => c.ects))].sort((a, b) => a - b)
const STATUS_ORDER = Object.keys(PETITION_LABEL) as PetitionStatus[]

export const EMPTY_NOTE: CourseNote = { favorite: false, difficulty: null, difficultySource: '', notes: '' }

export function CataloguePage() {
  const { state, groupsByCourse, active, update, updateSchedule, setOpenCourse, openCourse } = usePlanner()
  const [filters, setFiltersState] = useState(remembered.filters)
  const [sort, setSortState] = useState(remembered.sort)
  const [targetId, setTargetId] = useState<string | null>(null)
  const target = state.schedules.find((s) => s.id === targetId) ?? active
  const setFilters = (change: Partial<Filters>) => {
    remembered = { ...remembered, filters: { ...filters, ...change } }
    setFiltersState(remembered.filters)
  }
  const setSort = (key: SortKey) => {
    remembered = { ...remembered, sort: { key, dir: sort.key === key ? (sort.dir === 1 ? -1 : 1) : 1 } }
    setSortState(remembered.sort)
  }
  const f = useDeferredValue(filters)

  const lsa = useMemo(() => new Map(state.transferEvaluations.map((t) => [t.courseCode, t])), [state.transferEvaluations])
  const major = useMemo(() => new Map(state.majorApprovals.map((m) => [m.courseCode, m])), [state.majorApprovals])
  const distributions = [...new Set(state.transferEvaluations.flatMap((t) => t.distribution ?? []))].sort()

  const timeFilter = f.freeDays.length > 0 || f.startFrom !== '' || f.endBy !== ''
  const { rows, unknownTimes } = useMemo(() => {
    const words = normalizeText(f.q).trim().split(/\s+/)
    const requirement = state.requirements.filter((r) => r.id === f.requirement)
    let unknown = 0
    const matches = courses.filter((c) => {
      // Degree, year, campus and language describe one listing, so one listing must match them all.
      const listing = c.listings.some(
        (l) =>
          (!f.degree || l.degreeCode === f.degree) &&
          (!f.year || String(l.year ?? 'none') === f.year) &&
          (!f.campus || l.campus === f.campus) &&
          (!f.language || l.language === f.language),
      )
      const note = state.courseNotes[c.code]
      if (
        !listing ||
        !words.every((w) => searchText.get(c.code)!.includes(w)) ||
        (f.ects && String(c.ects) !== f.ects) ||
        (f.lsa && petitionStatus(lsa.get(c.code)) !== f.lsa) ||
        (f.major && petitionStatus(major.get(c.code)) !== f.major) ||
        (f.distribution && lsa.get(c.code)?.distribution !== f.distribution) ||
        (f.difficulty && !(note?.difficulty && note.difficulty <= Number(f.difficulty))) ||
        (f.favorites && !note?.favorite) ||
        (requirement.length && !requirementCoverage(requirement, [c.code], state)[0]!.courses.some((x) => x.level !== 'denied'))
      )
        return false
      const groups = (groupsByCourse.get(c.code) ?? []).filter((g) => g.meetings.length)
      if (f.timetable && !groups.length) return false
      if (!timeFilter) return true
      if (!groups.length) {
        unknown++
        return false
      }
      return groups.some(
        (g) => g.complete && g.meetings.every((m) => !f.freeDays.includes(m.weekday) && (!f.startFrom || m.start >= f.startFrom) && (!f.endBy || m.end <= f.endBy)),
      )
    })
    const value = (c: Course): string | number => {
      switch (sort.key) {
        case 'code': return Number(c.code)
        case 'title': return c.title ?? '￿'
        case 'ects': return c.ects
        case 'campus': return c.campuses.join()
        case 'language': return c.languages.join()
        case 'year': return c.years[0] ?? 9
        case 'groups': return groupsByCourse.get(c.code)?.length ?? 0
        case 'lsa': return STATUS_ORDER.indexOf(petitionStatus(lsa.get(c.code)))
        case 'major': return STATUS_ORDER.indexOf(petitionStatus(major.get(c.code)))
        case 'difficulty': return state.courseNotes[c.code]?.difficulty ?? 9
      }
    }
    matches.sort((a, b) => {
      const x = value(a), y = value(b)
      const d = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en')
      return d * sort.dir || Number(a.code) - Number(b.code)
    })
    return { rows: matches, unknownTimes: unknown }
  }, [f, sort, state, lsa, major, groupsByCourse, timeFilter])

  const [filtersOpen, setFiltersOpen] = useState(false)
  const toggle = (code: string) => {
    if (!target) {
      update('Add course', (s) => addSchedule(s, addCourse(makeSchedule('My schedule'), code)))
      return
    }
    const has = target.items.some((i) => i.courseCode === code)
    updateSchedule(has ? `Remove ${code}` : `Add ${code}`, target.id, (s) => (has ? removeCourse(s, code) : addCourse(s, code)))
  }
  const toggleFavorite = (code: string) =>
    update('Favorite', (s) => {
      const note = s.courseNotes[code] ?? EMPTY_NOTE
      return { ...s, courseNotes: { ...s.courseNotes, [code]: { ...note, favorite: !note.favorite } } }
    })

  const select = (key: keyof Filters, label: string, options: [string, string][]) => (
    <label className="field">
      <span>{label}</span>
      <select value={filters[key] as string} onChange={(e) => setFilters({ [key]: e.target.value })} data-active={filters[key] !== '' || undefined}>
        <option value="">Any</option>
        {options.map(([v, t]) => (
          <option key={v} value={v}>{t}</option>
        ))}
      </select>
    </label>
  )
  const statuses = STATUS_ORDER.map((s) => [s, PETITION_LABEL[s]] as [string, string])
  const heading = (key: SortKey, label: string, className?: string) => (
    <th className={className} aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
      <button onClick={() => setSort(key)}>{label}{sort.key === key && <span aria-hidden="true">{sort.dir === 1 ? ' ▲' : ' ▼'}</span>}</button>
    </th>
  )
  const changed = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS)

  return (
    <div className="catalogue">
      <aside className="filters" aria-label="Filters" data-open={filtersOpen || undefined}>
        <input type="search" autoFocus={window.innerWidth > 800} aria-label="Search code, title or degree" placeholder="Search code, title or degree" value={filters.q} onChange={(e) => setFilters({ q: e.target.value })} />
        <button className="filters-toggle" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}>{filtersOpen ? 'Hide filters' : 'More filters'}</button>
        <div className="filter-grid">
          <div className="wide">{select('degree', 'Degree program', degrees.map(([c, n]) => [c, `${n} (${c})`]))}</div>
          {select('campus', 'Campus', [['Getafe', 'Getafe'], ['Leganés', 'Leganés']])}
          {select('language', 'Language', [['English', 'English'], ['Bilingual', 'Bilingual']])}
          {select('year', 'Year', [...YEARS.map((y) => [String(y), `Year ${y}`] as [string, string]), ['none', 'Not stated']])}
          {select('ects', 'ECTS', ECTS.map((e) => [String(e), String(e)]))}
        </div>
        <h2>Approval and degree progress</h2>
        <div className="filter-grid">
          {select('lsa', 'LSA transfer', statuses)}
          {select('major', 'Major approval', statuses)}
          {select('distribution', 'Distribution', distributions.map((d) => [d, d]))}
          {select('difficulty', 'Difficulty', [1, 2, 3, 4].map((n) => [String(n), `${n} or easier`]))}
          <div className="wide">{select('requirement', 'Could count toward', state.requirements.map((r) => [r.id, r.label]))}</div>
        </div>
        <h2>Class times</h2>
        <fieldset className="days">
          <legend>No class on</legend>
          {WEEKDAYS.slice(0, 5).map((d) => (
            <label key={d.id}>
              <input
                type="checkbox"
                checked={filters.freeDays.includes(d.id)}
                onChange={() => setFilters({ freeDays: filters.freeDays.includes(d.id) ? filters.freeDays.filter((x) => x !== d.id) : [...filters.freeDays, d.id] })}
              />
              {d.short}
            </label>
          ))}
        </fieldset>
        <div className="filter-grid">
          <label className="field"><span>Starts from</span><input type="time" value={filters.startFrom} onChange={(e) => setFilters({ startFrom: e.target.value })} /></label>
          <label className="field"><span>Ends by</span><input type="time" value={filters.endBy} onChange={(e) => setFilters({ endBy: e.target.value })} /></label>
        </div>
        <label className="tick"><input type="checkbox" checked={filters.timetable} onChange={(e) => setFilters({ timetable: e.target.checked })} /> Has class times</label>
        <label className="tick"><input type="checkbox" checked={filters.favorites} onChange={(e) => setFilters({ favorites: e.target.checked })} /> Favorites only</label>
        <button disabled={!changed} onClick={() => setFilters(NO_FILTERS)}>Clear filters</button>
      </aside>

      <section className="results">
        <div className="toolbar">
          <h1>{rows.length} {rows.length === 1 ? 'course' : 'courses'} <small>of {catalogue.meta.courseCount}, from {catalogue.meta.listingCount} degree listings</small></h1>
          <label className="inline">
            Add to
            <select value={target?.id ?? ''} onChange={(e) => setTargetId(e.target.value)}>
              {!state.schedules.length && <option value="">New schedule</option>}
              {state.schedules.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        </div>
        {timeFilter && unknownTimes > 0 && (
          <p className="notice">{unknownTimes} matching courses are hidden because their class times are not recorded yet.</p>
        )}
        <div className="table-scroll">
          <table className="courses">
            <thead>
              <tr>
                <th aria-label="Favorite" />
                {heading('code', 'Code')}
                {heading('title', 'Title')}
                {heading('ects', 'ECTS', 'num')}
                {heading('campus', 'Campus')}
                {heading('language', 'Language')}
                {heading('year', 'Year')}
                {heading('groups', 'Class times')}
                {heading('lsa', 'LSA')}
                {heading('major', 'Major')}
                {heading('difficulty', 'Diff.', 'num')}
                <th aria-label="Add to schedule" />
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const note = state.courseNotes[c.code]
                const groups = groupsByCourse.get(c.code) ?? []
                const item = target?.items.find((i) => i.courseCode === c.code)
                const days = [...new Set(groups.flatMap((g) => g.meetings.map((m) => m.weekday)))].sort()
                const m = major.get(c.code)
                return (
                  <tr key={c.code} data-open={openCourse === c.code || undefined}>
                    <td><button className="star" aria-pressed={note?.favorite ?? false} aria-label={`Favorite ${c.code}`} onClick={() => toggleFavorite(c.code)}>{note?.favorite ? '★' : '☆'}</button></td>
                    <td><code>{c.code}</code></td>
                    <td className="title"><button className="link" onClick={() => setOpenCourse(c.code)}>{courseTitle(c)}</button></td>
                    <td className="num">{c.ects}</td>
                    <td>{c.campuses.join(', ')}</td>
                    <td>{c.languages.join(', ')}</td>
                    <td>{c.years.join(', ') || '–'}</td>
                    <td>{groups.length ? `${groups.length} gr. ${days.map(dayShort).join(' ')}` : <span className="muted" title="No class times recorded">–</span>}</td>
                    <td>{lsa.has(c.code) && <Status status={lsa.get(c.code)!.status} />}</td>
                    <td>{m && <span title={m.countsAs}><Status status={m.status} /></span>}</td>
                    <td className="num">{note?.difficulty ?? ''}</td>
                    <td><button className={item ? 'added' : ''} disabled={item?.courseLocked} title={item?.courseLocked ? 'Locked in this schedule' : undefined} aria-label={`${item ? 'Remove' : 'Add'} ${c.code}`} onClick={() => toggle(c.code)}>{item ? 'Added' : 'Add'}</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {!rows.length && <p className="empty">No courses match. Clear a filter or try another word.</p>}
        </div>
      </section>
    </div>
  )
}
