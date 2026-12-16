import { HAS_ACCOUNTS } from '../store/defaults.ts'
import { useEffect, useRef, useState } from 'react'
import { courseMap } from '../data/catalogue.ts'
import { courseTitle } from '../domain/courses.ts'
import { groupGaps } from '../domain/conflicts.ts'
import { addCourse, addSchedule, deleteGroup, makeSchedule, mergeGroups, removeCourse } from '../domain/scheduleOps.ts'
import { dayShort, shortDate } from '../domain/time.ts'
import type { CourseGroup, CourseNote, Listing } from '../domain/types.ts'
import { officialPageUrl } from '../import/parseOfficialPage.ts'
import { EMPTY_NOTE } from './CataloguePage.tsx'
import { Field, SafeLink, Status } from './bits.tsx'
import { usePlanner } from './context.tsx'
import { GroupEditor } from './GroupEditor.tsx'

const SOURCE_LABEL = { 'uc3m-public-timetable': 'UC3M public timetable', csv: 'CSV import', json: 'JSON import', manual: 'Entered by hand' }

export function GroupSummary({ group }: { group: CourseGroup }) {
  const p = group.provenance
  return (
    <>
      <ul className="meetings">
        {group.meetings.map((m) => (
          <li key={m.id}>
            <b>{dayShort(m.weekday)} {m.start}–{m.end}</b> {m.kind}
            <small>
              {m.dateRanges.length
                ? m.dateRanges.map((r) => `${shortDate(r.start)}–${shortDate(r.end)}${r.room ? `, ${r.room}` : ''}`).join(' · ')
                : 'Teaching dates unknown'}
            </small>
          </li>
        ))}
      </ul>
      {[...new Set([...group.issues, ...groupGaps(group).map((g) => g[0]!.toUpperCase() + g.slice(1) + '.')])].map((i) => <p key={i} className="issue">{i}</p>)}
      <p className="source">
        {SOURCE_LABEL[p.source]}, {p.verifiedAt ? `checked ${new Date(p.verifiedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : 'not yet checked against UC3M'}.{' '}
        {p.url && <SafeLink href={p.url}>Source</SafeLink>}
      </p>
    </>
  )
}

function Evidence({ listing }: { listing: Listing }) {
  const [missing, setMissing] = useState(false)
  return (
    <figure className="evidence">
      {missing ? (
        <p className="muted">Screenshot not available. Run <code>npm run extract</code> with UC3M.html in the project folder.</p>
      ) : (
        <a href={`/evidence/${listing.evidence}`} target="_blank" rel="noreferrer" title="Open full size">
          <img src={`/evidence/${listing.evidence}`} alt={`Original UC3M row for ${listing.courseCode}, ${listing.degreeName}`} onError={() => setMissing(true)} />
        </a>
      )}
      <figcaption>{listing.sourceImage}</figcaption>
    </figure>
  )
}

export function CourseDrawer({ code }: { code: string }) {
  const { state, groupsByCourse, update, updateSchedule, setOpenCourse, go } = usePlanner()
  const [editing, setEditing] = useState<CourseGroup | 'new' | null>(null)
  const [evidence, setEvidence] = useState<string | null>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const course = courseMap.get(code)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpenCourse(null)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      previous?.focus()
    }
  }, [setOpenCourse])

  const note = state.courseNotes[code] ?? EMPTY_NOTE
  const setNote = (change: Partial<CourseNote>, key: string) =>
    update('Edit course notes', (s) => ({ ...s, courseNotes: { ...s.courseNotes, [code]: { ...(s.courseNotes[code] ?? EMPTY_NOTE), ...change } } }), `note-${code}-${key}`)
  const groups = groupsByCourse.get(code) ?? []
  const lsa = state.transferEvaluations.find((t) => t.courseCode === code)
  const major = state.majorApprovals.find((m) => m.courseCode === code)

  return (
    <aside className="drawer" role="dialog" aria-label={`Course ${code}`}>
      <div className="drawer-head">
        <div>
          <code>{code}</code>
          <h2>{courseTitle(course, code)}</h2>
          {course && <p>{course.ects} ECTS, {course.campuses.join(' and ')}, {course.languages.join(' and ')}</p>}
        </div>
        <button ref={closeRef} onClick={() => setOpenCourse(null)}>Close</button>
      </div>

      <section>
        <h3>Schedules</h3>
        <div className="chips">
          {state.schedules.map((s) => {
            const item = s.items.find((i) => i.courseCode === code)
            return (
              <label key={s.id} className="tick">
                <input type="checkbox" checked={!!item} disabled={item?.courseLocked} onChange={() => updateSchedule(item ? `Remove ${code}` : `Add ${code}`, s.id, (x) => (item ? removeCourse(x, code) : addCourse(x, code)))} />
                {s.name}{item?.courseLocked && ' (locked)'}
              </label>
            )
          })}
          <button onClick={() => update('Add to new schedule', (s) => addSchedule(s, addCourse(makeSchedule(`With ${code}`), code)))}>New schedule</button>
        </div>
      </section>

      <section>
        <h3>Class groups</h3>
        {!groups.length && !editing && <p className="muted">No class times recorded. Open the UC3M timetable below, then import it in Data Management or enter a group by hand.</p>}
        {groups.map((g) =>
          editing !== 'new' && editing?.id === g.id ? (
            <GroupEditor key={g.id} courseCode={code} group={g} onCancel={() => setEditing(null)} onSave={(next) => {
              update(`Edit group ${next.label}`, (s) => mergeGroups(next.id === g.id ? s : deleteGroup(s, g.id), [next]))
              setEditing(null)
            }} />
          ) : (
            <div key={g.id} className="group">
              <div className="row">
                <b>Group {g.label}</b>
                <span>{[g.campus, g.language, g.professor].filter(Boolean).join(', ')}</span>
                <button onClick={() => setEditing(g)}>Edit</button>
                <button onClick={() => update(`Delete group ${g.label}`, (s) => deleteGroup(s, g.id))}>Delete</button>
              </div>
              <GroupSummary group={g} />
            </div>
          ),
        )}
        {editing === 'new' ? (
          <GroupEditor courseCode={code} group={null} onCancel={() => setEditing(null)} onSave={(g) => {
            update(`Add group ${g.label}`, (s) => mergeGroups(s, [g]))
            setEditing(null)
          }} />
        ) : (
          <div className="row">
            <button onClick={() => setEditing('new')}>Add a group by hand</button>
            <button onClick={() => { setOpenCourse(null); go('data') }}>Import class times</button>
          </div>
        )}
      </section>

      <section>
        <h3>Approvals</h3>
        <dl className="pairs">
          <dt>LSA transfer</dt>
          <dd><Status status={lsa?.status ?? 'not-started'} /> {lsa?.umCredits != null ? `${lsa.umCredits} UM credits` : 'UM credits not verified'}</dd>
          <dt>BCN major</dt>
          <dd><Status status={major?.status ?? 'not-started'} /> {major?.countsAs}</dd>
        </dl>
        <button onClick={() => { setOpenCourse(null); go('transfer') }}>Open transfer tracker</button>
      </section>

      <section>
        <h3>Workload and notes</h3>
        <div className="form-grid">
          <Field label="Difficulty">
            <select value={note.difficulty ?? ''} onChange={(e) => setNote({ difficulty: e.target.value ? Number(e.target.value) : null }, 'difficulty')}>
              <option value="">Not documented</option>
              {['Very light', 'Light', 'Average', 'Heavy', 'Very heavy'].map((t, i) => <option key={t} value={i + 1}>{i + 1} {t}</option>)}
            </select>
          </Field>
          <Field label="Based on"><input value={note.difficultySource} placeholder="Syllabus, student review…" onChange={(e) => setNote({ difficultySource: e.target.value }, 'source')} /></Field>
          <Field label="Notes" wide><textarea rows={2} value={note.notes} onChange={(e) => setNote({ notes: e.target.value }, 'notes')} /></Field>
        </div>
      </section>

      <section>
        <h3>Degree listings</h3>
        <table className="listings">
          <thead><tr><th>Degree</th><th>Year</th><th>Type</th><th>Language</th><th>Campus</th><th>Links</th></tr></thead>
          <tbody>
            {course?.listings.map((l) => (
              <tr key={l.id}>
                <td>{l.degreeName} ({l.degreeCode})</td>
                <td>{l.year ?? '–'}</td>
                <td>{l.type}</td>
                <td>{l.language}</td>
                <td>{l.campus}</td>
                <td className="links">
                  <a href={officialPageUrl(code, l.degreeCode, l.campus)} target="_blank" rel="noreferrer">Timetable</a>
                  {!HAS_ACCOUNTS && <button className="link" aria-expanded={evidence === l.id} onClick={() => setEvidence(evidence === l.id ? null : l.id)}>Screenshot</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {course?.listings.filter((l) => l.id === evidence).map((l) => <Evidence key={l.id} listing={l} />)}
        {course?.languages.includes('Bilingual') && <p className="muted">Bilingual means UC3M shows both language flags. Confirm the language of the specific group.</p>}
      </section>
    </aside>
  )
}
