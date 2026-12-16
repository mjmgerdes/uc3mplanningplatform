import { useRef, useState } from 'react'
import { catalogue, courseMap, courses } from '../data/catalogue.ts'
import { groupGaps } from '../domain/conflicts.ts'
import { mergeGroups } from '../domain/scheduleOps.ts'
import { EXPECTED_COURSES, EXPECTED_LISTINGS } from '../import/extractCatalogue.ts'
import { OFFICIAL_INDEX_URL, parseOfficialPage } from '../import/parseOfficialPage.ts'
import { CSV_COLUMNS, groupsToCsv, parseTimetableCsv, parseTimetableJson, reviewImport, type ParsedImport, type ReviewedGroup } from '../import/timetableImport.ts'
import { initialState } from '../store/defaults.ts'
import { deserialize, serialize } from '../store/persistence.ts'
import { groupTimes } from './BuilderPage.tsx'
import { AccountSection, useAccount } from './Account.tsx'
import { download, titleOf } from './bits.tsx'
import { usePlanner } from './context.tsx'

interface Review {
  rows: ReviewedGroup[]
  errors: string[]
  warnings: string[]
  selected: Set<string>
}

const ACTION = { new: 'New', replace: 'Replaces saved group', unchanged: 'Already saved', rejected: 'Cannot import' }
const today = () => new Date().toISOString().slice(0, 10)

function TimetableImport() {
  const { groups, update } = usePlanner()
  const [review, setReview] = useState<Review | null>(null)
  const [message, setMessage] = useState('')
  const [sourceUrl, setSourceUrl] = useState('')

  const show = (parts: ParsedImport[]) => {
    setMessage('')
    const rows = reviewImport(parts.flatMap((p) => p.groups), courseMap, groups)
    setReview({
      rows,
      errors: parts.flatMap((p) => p.errors),
      warnings: parts.flatMap((p) => p.warnings),
      selected: new Set(rows.filter((r) => r.recommended && (r.action === 'new' || r.action === 'replace')).map((r) => r.group.id)),
    })
  }
  const parse = (text: string, name: string, savedAt?: number): ParsedImport => {
    const now = new Date().toISOString()
    if (/\.json$/i.test(name) || /^\s*[[{]/.test(text)) return parseTimetableJson(text, now)
    if (/\.html?$/i.test(name) || /^\s*</.test(text)) return parseOfficialPage(text, { importedAt: now, verifiedAt: savedAt ? new Date(savedAt).toISOString() : now, url: /^https:\/\//.test(sourceUrl) ? sourceUrl : null })
    return parseTimetableCsv(text, now)
  }
  const accept = () => {
    if (!review) return
    const chosen = review.rows.filter((r) => review.selected.has(r.group.id) && r.action !== 'rejected').map((r) => r.group)
    update(`Import ${chosen.length} groups`, (s) => mergeGroups(s, chosen))
    setReview(null)
    setMessage(`${chosen.length} ${chosen.length === 1 ? 'group' : 'groups'} imported.`)
  }

  return (
    <section>
      <h2>Import class times</h2>
      <ol className="steps">
        <li>Open <a href={OFFICIAL_INDEX_URL} target="_blank" rel="noreferrer">UC3M's public timetable</a>, choose a degree, "2º cuatrimestre", then a course. Each course's details here also link straight to its page.</li>
        <li>On that page, select all and copy.</li>
        <li>Paste below. Nothing is saved until you review it.</li>
      </ol>
      <div className="form-grid">
        <label className="field wide"><span>Page address (optional, kept as the source)</span><input type="url" placeholder="https://aplicaciones.uc3m.es/…" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} /></label>
      </div>
      <textarea
        className="paste"
        rows={3}
        value=""
        aria-label="Paste a UC3M timetable page, CSV or JSON"
        placeholder="Paste a UC3M timetable page, CSV or JSON here"
        onChange={() => undefined}
        onPaste={(e) => {
          e.preventDefault()
          const html = e.clipboardData.getData('text/html')
          const text = e.clipboardData.getData('text/plain')
          if (/<table/i.test(html)) show([parse(html, 'pasted.html')])
          else if (text.trim()) show([parse(text, '')])
        }}
      />
      <div className="row">
        <label className="file">Or choose files (.html, .csv, .json)
          <input type="file" multiple accept=".html,.htm,.csv,.json" onChange={async (e) => {
            const input = e.currentTarget
            const files = [...(input.files ?? [])]
            const parsed = await Promise.all(files.map(async (f) => {
              const p = parse(await f.text(), f.name, f.lastModified)
              return { ...p, errors: p.errors.map((x) => `${f.name}: ${x}`), warnings: p.warnings.map((x) => `${f.name}: ${x}`) }
            }))
            input.value = ''
            if (parsed.length) show(parsed)
          }} />
        </label>
        <button onClick={() => download('timetable-template.csv', CSV_COLUMNS.join(',') + '\r\n', 'text/csv')}>Download CSV template</button>
      </div>
      {message && <p className="notice" role="status">{message}</p>}
      {review && (
        <div className="review" aria-label="Import review">
          <h3>Review: {review.rows.length} {review.rows.length === 1 ? 'group' : 'groups'} read</h3>
          {review.errors.map((x, i) => <p key={i} className="error">{x}</p>)}
          {review.warnings.map((x, i) => <p key={i} className="issue">{x}</p>)}
          {review.rows.length > 0 && (
            <table className="courses">
              <thead><tr><th aria-label="Import" /><th>Course</th><th>Group</th><th>Classes</th><th>Campus</th><th>Result</th><th>Check</th></tr></thead>
              <tbody>
                {review.rows.map((r, i) => (
                  <tr key={i}>
                    <td><input type="checkbox" aria-label={`Import ${r.group.courseCode} group ${r.group.label}`} disabled={r.action === 'rejected'} checked={r.action !== 'rejected' && review.selected.has(r.group.id)} onChange={() => {
                      const selected = new Set(review.selected)
                      if (!selected.delete(r.group.id)) selected.add(r.group.id)
                      setReview({ ...review, selected })
                    }} /></td>
                    <td><code>{r.group.courseCode}</code> {courseMap.has(r.group.courseCode) && titleOf(r.group.courseCode)}</td>
                    <td>{r.group.label}</td>
                    <td>{groupTimes(r.group)}</td>
                    <td>{r.group.campus ?? 'Unknown'}</td>
                    <td>{ACTION[r.action]}</td>
                    <td>{r.problems.map((x) => <p key={x} className="issue">{x}</p>)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="row">
            <button className="primary" disabled={!review.selected.size} onClick={accept}>Import {review.selected.size} selected</button>
            <button onClick={() => setReview(null)}>Discard</button>
          </div>
        </div>
      )}
    </section>
  )
}

function Backup() {
  const account = useAccount()
  const { state, update } = usePlanner()
  const [errors, setErrors] = useState<string[]>([])
  const [message, setMessage] = useState('')
  const input = useRef<HTMLInputElement>(null)
  return (
    <section>
      <h2>Backup</h2>
      <p>{account ? 'Everything you enter is saved to your account automatically. Restore a backup here to bring in a planner from another copy of this app.' : 'Everything you enter is saved in this browser automatically. Export a backup to move it or keep it safe.'} A backup contains your approvals and notes, so keep it private.</p>
      <div className="row">
        <button className="primary" onClick={() => download(`uc3m-planner-backup-${today()}.json`, serialize(state, undefined, 2), 'application/json')}>Export backup</button>
        <label className="file">Restore a backup
          <input ref={input} type="file" accept=".json,application/json" onChange={async (e) => {
            const file = e.target.files?.[0]
            if (!file) return
            const result = deserialize(await file.text())
            if (input.current) input.current.value = ''
            setErrors(result.ok ? [] : result.errors)
            if (result.ok) update('Restore backup', () => result.data)
            setMessage(result.ok ? `Restored ${result.data.schedules.length} schedules and ${result.data.groups.length} groups. Use Undo to go back.` : '')
          }} />
        </label>
        <button onClick={() => { update('Reset to starting data', () => initialState()); setMessage('Reset to the starting data. Use Undo to go back.') }}>Reset to starting data</button>
      </div>
      {errors.length > 0 && <p className="error">Nothing was changed. {errors.join(' ')}</p>}
      {message && <p className="notice" role="status">{message}</p>}
    </section>
  )
}

export function DataPage() {
  const { state, groupsByCourse, setOpenCourse } = usePlanner()
  const listings = catalogue.listings.length
  const ok = listings === EXPECTED_LISTINGS && courses.length === EXPECTED_COURSES
  const untitled = courses.filter((c) => !c.title).map((c) => c.code)
  const mixed = courses.filter((c) => c.languages.length > 1).length
  const twoCampus = courses.filter((c) => c.campuses.length > 1).length
  const incomplete = state.groups.filter((g) => groupGaps(g).length).length
  const unverified = state.groups.filter((g) => !g.provenance.verifiedAt).length
  return (
    <div className="page">
      <h1>Data Management</h1>
      <TimetableImport />
      <section>
        <h2>Saved class times</h2>
        <p>{state.groups.length} groups for {groupsByCourse.size} of {courses.length} courses. {incomplete} incomplete, {unverified} never checked against UC3M.</p>
        <div className="row">
          <button onClick={() => download(`uc3m-timetable-${today()}.csv`, groupsToCsv(state.groups), 'text/csv')}>Export CSV</button>
          <button onClick={() => download(`uc3m-timetable-${today()}.json`, JSON.stringify({ groups: state.groups }, null, 2), 'application/json')}>Export JSON</button>
        </div>
        <ul className="plain saved">
          {[...groupsByCourse].sort((a, b) => Number(a[0]) - Number(b[0])).map(([code, gs]) => (
            <li key={code}><code>{code}</code> <button className="link" onClick={() => setOpenCourse(code)}>{titleOf(code)}</button> <span className="muted">{gs.map((g) => `${g.label}${groupGaps(g).length ? ' (incomplete)' : ''}`).join(', ')}</span></li>
          ))}
        </ul>
      </section>
      <Backup />
      <AccountSection />
      <section>
        <h2>Catalogue check</h2>
        <p className={ok ? '' : 'error'}>{listings} listings and {courses.length} unique courses, {ok ? 'matching' : 'NOT matching'} the expected {EXPECTED_LISTINGS} and {EXPECTED_COURSES}.</p>
        <ul>
          <li>Courses without a title in the source: {untitled.join(', ') || 'none'}</li>
          <li>{mixed} courses are English in some degrees and bilingual in others.</li>
          <li>{twoCampus} courses are listed on both campuses.</li>
          <li>20971 Educational Psychology is blocked because it is not offered in Spring 2027.</li>
        </ul>
        <p className="muted">Source file fingerprint (SHA-256): <code className="hash">{catalogue.meta.sourceSha256}</code></p>
      </section>
    </div>
  )
}
