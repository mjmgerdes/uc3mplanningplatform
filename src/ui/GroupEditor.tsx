import { useState } from 'react'
import { TERM_END, TERM_START, weeksToRanges } from '../domain/calendar.ts'
import { WEEKDAYS } from '../domain/time.ts'
import type { Campus, CourseGroup, Meeting, MeetingKind, Weekday } from '../domain/types.ts'
import { describeZodError, groupSchema } from '../import/schema.ts'
import { Field } from './bits.tsx'

const blankMeeting = (): Meeting => ({
  id: crypto.randomUUID(), kind: 'lecture', sourceLabel: null, weekday: 1, start: '', end: '', dateRanges: [], campus: null,
})

/** Manual entry of one group and all its required meetings. */
export function GroupEditor({ courseCode, group, onSave, onCancel }: { courseCode: string; group: CourseGroup | null; onSave: (g: CourseGroup) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState<Pick<CourseGroup, 'label' | 'campus' | 'language' | 'professor' | 'meetings' | 'complete'>>(() => group ?? { label: '', campus: null, language: null, professor: null, meetings: [blankMeeting()], complete: true })
  const [url, setUrl] = useState(group?.provenance.url ?? '')
  const [checked, setChecked] = useState(false)
  const [weeks, setWeeks] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<string[]>([])
  const setMeeting = (id: string, change: Partial<Meeting>) =>
    setDraft({ ...draft, meetings: draft.meetings.map((m) => (m.id === id ? { ...m, ...change } : m)) })

  const save = () => {
    const now = new Date().toISOString()
    const label = draft.label.trim()
    const id = group && group.label === label && group.campus === draft.campus ? group.id : `${courseCode}:${label}:${draft.campus ?? 'unknown'}`
    const next: CourseGroup = {
      id, courseCode, label, campus: draft.campus, language: draft.language, professor: draft.professor?.trim() || null,
      meetings: draft.meetings, complete: draft.complete, issues: [],
      provenance: { source: 'manual', url: url.trim() || null, verifiedAt: checked ? now : null, importedAt: now, note: group ? 'Edited by hand' : null },
    }
    const parsed = groupSchema.safeParse(next)
    if (parsed.success) onSave(parsed.data)
    else setErrors(describeZodError(parsed.error))
  }

  return (
    <form className="editor" onSubmit={(e) => { e.preventDefault(); save() }}>
      <div className="form-grid">
        <Field label="Group number"><input required autoFocus value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} /></Field>
        <Field label="Campus">
          <select value={draft.campus ?? ''} onChange={(e) => setDraft({ ...draft, campus: (e.target.value || null) as Campus | null })}>
            <option value="">Unknown</option><option>Getafe</option><option>Leganés</option><option>Colmenarejo</option>
          </select>
        </Field>
        <Field label="Language">
          <select value={draft.language ?? ''} onChange={(e) => setDraft({ ...draft, language: (e.target.value || null) as CourseGroup['language'] })}>
            <option value="">Unknown</option><option>English</option><option>Spanish</option>
          </select>
        </Field>
        <Field label="Professor"><input value={draft.professor ?? ''} onChange={(e) => setDraft({ ...draft, professor: e.target.value })} /></Field>
      </div>
      {draft.meetings.map((m, i) => (
        <fieldset key={m.id} className="meeting-edit">
          <legend>Weekly class {i + 1}</legend>
          <div className="row">
            <select aria-label="Type" value={m.kind} onChange={(e) => setMeeting(m.id, { kind: e.target.value as MeetingKind })}>
              <option value="lecture">Lecture</option><option value="practice">Practice</option><option value="lab">Lab</option><option value="other">Other</option>
            </select>
            <select aria-label="Day" value={m.weekday} onChange={(e) => setMeeting(m.id, { weekday: Number(e.target.value) as Weekday })}>
              {WEEKDAYS.slice(0, 6).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <input type="time" required aria-label="Start" value={m.start} onChange={(e) => setMeeting(m.id, { start: e.target.value })} />
            <input type="time" required aria-label="End" value={m.end} onChange={(e) => setMeeting(m.id, { end: e.target.value })} />
            <button type="button" onClick={() => setDraft({ ...draft, meetings: draft.meetings.filter((x) => x.id !== m.id) })}>Remove class</button>
          </div>
          {m.dateRanges.map((r, k) => {
            const set = (change: Partial<typeof r>) => setMeeting(m.id, { dateRanges: m.dateRanges.map((x, j) => (j === k ? { ...x, ...change } : x)) })
            return (
              <div className="row" key={k}>
                <input type="date" required aria-label="From" value={r.start} onChange={(e) => set({ start: e.target.value })} />
                <input type="date" required aria-label="To" value={r.end} onChange={(e) => set({ end: e.target.value })} />
                <input aria-label="Room" placeholder="Room" value={r.room ?? ''} onChange={(e) => set({ room: e.target.value || null })} />
                <button type="button" onClick={() => setMeeting(m.id, { dateRanges: m.dateRanges.filter((_, j) => j !== k) })}>Remove dates</button>
              </div>
            )
          })}
          <div className="row">
            {!m.dateRanges.length && <span className="issue">Teaching dates unknown</span>}
            <button type="button" onClick={() => setMeeting(m.id, { dateRanges: [...m.dateRanges, { start: TERM_START, end: TERM_END, room: null }] })}>Add dates</button>
            <input aria-label="Teaching weeks" placeholder="or weeks: 1-8, 10" value={weeks[m.id] ?? ''} onChange={(e) => setWeeks({ ...weeks, [m.id]: e.target.value })} />
            <button type="button" disabled={!weeks[m.id]} onClick={() => {
              try {
                setMeeting(m.id, { dateRanges: weeksToRanges(weeks[m.id]!).map((r) => ({ ...r, room: m.dateRanges[0]?.room ?? null })) })
                setErrors([])
              } catch (e) {
                setErrors([(e as Error).message])
              }
            }}>Use weeks</button>
          </div>
        </fieldset>
      ))}
      <button type="button" onClick={() => setDraft({ ...draft, meetings: [...draft.meetings, blankMeeting()] })}>Add weekly class</button>
      <Field label="Source link" wide><input type="url" value={url} onChange={(e) => setUrl(e.target.value)} /></Field>
      <label className="tick"><input type="checkbox" checked={draft.complete} onChange={(e) => setDraft({ ...draft, complete: e.target.checked })} /> Every required class is listed</label>
      <label className="tick"><input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> I checked these times against UC3M today</label>
      {errors.map((e) => <p key={e} className="error" role="alert">{e}</p>)}
      <div className="row"><button className="primary">Save group</button><button type="button" onClick={onCancel}>Cancel</button></div>
    </form>
  )
}
