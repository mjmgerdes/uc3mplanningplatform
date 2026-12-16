import { useState } from 'react'
import { requirementCoverage, verifiedUmCredits, type CourseCoverage, type RequirementCoverage } from '../domain/requirements.ts'
import { newId } from '../domain/scheduleOps.ts'
import type { Requirement } from '../domain/types.ts'
import { Field, numberOrNull, PETITION_LABEL, titleOf } from './bits.tsx'
import { usePlanner } from './context.tsx'
import { trackedCodes } from './TransferPage.tsx'

function describe(c: CourseCoverage, r: Requirement): string {
  const stages = r.stages.map((s) => `${s === 'lsa' ? 'LSA' : 'major'} ${PETITION_LABEL[s === 'lsa' ? c.lsa : c.major].toLowerCase()}`).join(', ')
  return r.unit === 'credits' ? `${stages}; ${c.credits === null ? 'credits not verified' : `${c.credits} credits`}` : stages
}

function progress({ requirement: r, confirmed, satisfied, level }: RequirementCoverage): [string, string] {
  if (r.done) return ['conflict-free', 'Completed elsewhere']
  if (satisfied) return ['conflict-free', 'Confirmed']
  if (r.needed === null) return ['incomplete', 'Amount to confirm']
  if (confirmed > 0) return ['incomplete', `${confirmed} of ${r.needed} confirmed`]
  if (level === 'confirmed') return ['incomplete', 'Approved, credits not verified']
  if (level === 'partial') return ['incomplete', 'Partly approved']
  if (level === 'potential') return ['empty', 'Possible, not approved']
  if (level === 'denied') return ['conflict', 'Denied']
  return ['empty', 'Nothing planned']
}

function RequirementEditor({ r, onClose }: { r: Requirement; onClose: () => void }) {
  const { update } = usePlanner()
  const set = (change: Partial<Requirement>, key: string) => update('Edit requirement', (s) => ({ ...s, requirements: s.requirements.map((x) => (x.id === r.id ? { ...x, ...change } : x)) }), `req-${r.id}-${key}`)
  return (
    <div className="editor">
      <div className="form-grid">
        <Field label="Name" wide><input autoFocus value={r.label} onChange={(e) => set({ label: e.target.value }, 'label')} /></Field>
        <Field label="Detail" wide><input value={r.detail} onChange={(e) => set({ detail: e.target.value }, 'detail')} /></Field>
        <Field label="Counted in">
          <select value={r.unit} onChange={(e) => set({ unit: e.target.value as Requirement['unit'] }, 'unit')}><option value="courses">Courses</option><option value="credits">Credits</option></select>
        </Field>
        <Field label="Amount still needed" hint="Leave empty if not confirmed."><input type="number" min={0} step={0.5} value={r.needed ?? ''} onChange={(e) => set({ needed: numberOrNull(e.target.value) }, 'needed')} /></Field>
        <Field label="Approval needed from">
          <select value={r.stages.join('+')} onChange={(e) => set({ stages: e.target.value.split('+') as Requirement['stages'] }, 'stages')}>
            <option value="lsa+major">LSA and my major</option><option value="lsa">LSA only</option><option value="major">My major only</option>
          </select>
        </Field>
        {r.unit === 'credits' && (
          <Field label="Which credits">
            <select value={r.creditSource} onChange={(e) => set({ creditSource: e.target.value as Requirement['creditSource'] }, 'source')}><option value="um-credits">UM transfer credits</option><option value="residency-credits">In-residence credits</option></select>
          </Field>
        )}
        <Field label="Distribution codes that count" hint="For example SS, HU"><input defaultValue={r.distributions.join(', ')} onBlur={(e) => set({ distributions: e.target.value.split(/[,\s]+/).map((x) => x.toUpperCase()).filter(Boolean) }, 'dist')} /></Field>
        <Field label="Notes" wide><textarea rows={2} value={r.notes} onChange={(e) => set({ notes: e.target.value }, 'notes')} /></Field>
      </div>
      <label className="tick"><input type="checkbox" checked={r.done} onChange={(e) => set({ done: e.target.checked }, 'done')} /> Already completed outside this semester</label>
      <div className="row">
        <button className="primary" onClick={onClose}>Done</button>
        <button onClick={() => update('Delete requirement', (s) => ({
          ...s,
          requirements: s.requirements.filter((x) => x.id !== r.id),
          transferEvaluations: s.transferEvaluations.map((t) => ({ ...t, requirementIds: t.requirementIds.filter((x) => x !== r.id) })),
          majorApprovals: s.majorApprovals.map((t) => ({ ...t, requirementIds: t.requirementIds.filter((x) => x !== r.id) })),
        }))}>Delete requirement</button>
      </div>
    </div>
  )
}

export function GraduationPage() {
  const { state, active, update, setOpenCourse, go } = usePlanner()
  const [scope, setScope] = useState<string>(active?.id ?? 'all')
  const [editing, setEditing] = useState<string | null>(null)
  const schedule = state.schedules.find((s) => s.id === scope)
  const codes = schedule ? schedule.items.map((i) => i.courseCode) : trackedCodes(state)
  const coverage = requirementCoverage(state.requirements, codes, state)
  const um = verifiedUmCredits(codes, state.transferEvaluations)
  const done = coverage.filter((c) => c.satisfied).length
  return (
    <div className="page">
      <div className="toolbar">
        <h1>Graduation Progress</h1>
        <label className="inline">Based on
          <select value={schedule ? scope : 'all'} onChange={(e) => setScope(e.target.value)}>
            <option value="all">Every tracked course</option>
            {state.schedules.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      </div>
      <p className="lede">{done} of {coverage.length} requirements confirmed. {um.credits} verified UM credits{um.unverified.length > 0 && `, with ${um.unverified.length} ${um.unverified.length === 1 ? 'course' : 'courses'} not verified`}. Only approved courses with recorded credits count.</p>
      <ul className="plain requirements">
        {coverage.map((c) => {
          const r = c.requirement
          const [tone, label] = progress(c)
          return (
            <li key={r.id}>
              <div className="row">
                <div className="grow"><h2>{r.label}</h2><p>{r.detail}</p></div>
                <span className={`check check-${tone}`}>{label}</span>
                <button onClick={() => setEditing(editing === r.id ? null : r.id)} aria-expanded={editing === r.id}>Edit</button>
              </div>
              {c.courses.length > 0 && <ul className="cover">{c.courses.map((x) => <li key={x.courseCode}><button className="link" onClick={() => setOpenCourse(x.courseCode)}>{titleOf(x.courseCode)}</button> <span className="muted">{describe(x, r)}</span></li>)}</ul>}
              {r.notes && editing !== r.id && <p className="muted">{r.notes}</p>}
              {editing === r.id && <RequirementEditor r={r} onClose={() => setEditing(null)} />}
            </li>
          )
        })}
      </ul>
      {!coverage.length && <p className="empty">No requirements yet. Add what you still need for your degree, such as a distribution area or an upper-level course, and this page shows which UC3M courses could cover it.</p>}
      <div className="row">
        <button onClick={() => {
          const id = newId('requirement')
          update('Add requirement', (s) => ({ ...s, requirements: [...s.requirements, { id, label: 'New requirement', detail: '', unit: 'courses', needed: 1, stages: ['lsa', 'major'], creditSource: 'um-credits', distributions: [], done: false, notes: '' }] }))
          setEditing(id)
        }}>Add requirement</button>
        <button onClick={() => go('transfer')}>Link courses in the transfer tracker</button>
      </div>
    </div>
  )
}
