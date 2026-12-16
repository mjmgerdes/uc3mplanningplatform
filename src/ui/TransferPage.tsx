import { useState } from 'react'
import { courseMap } from '../data/catalogue.ts'
import { petitionStatus } from '../domain/requirements.ts'
import type { CreditType, MajorApproval, MajorCreditType, PetitionStatus, PlannerState, TransferEvaluation } from '../domain/types.ts'
import { CoursePicker, Field, numberOrNull, PETITION_LABEL, SafeLink, Status, titleOf } from './bits.tsx'
import { usePlanner } from './context.tsx'

const DISTRIBUTIONS = [['SS', 'Social Science'], ['NS', 'Natural Science'], ['HU', 'Humanities'], ['MSA', 'Math and Symbolic Analysis'], ['CE', 'Creative Expression'], ['ID', 'Interdisciplinary']] as const
const CREDIT_LABEL: Record<CreditType, string> = { exact: 'Exact UM course', departmental: 'Departmental credit', none: 'No credit' }
const MAJOR_LABEL: Record<MajorCreditType, string> = { exact: 'Counts as a specific course', 'major-exception': 'BCN major exception', none: 'Does not count' }

const basePetition = (courseCode: string) => ({
  courseCode, status: 'not-started' as const, submittedAt: null, decidedAt: null, link: '', notes: '', evidence: '', requirementIds: [],
})
const newTransfer = (code: string): TransferEvaluation => ({ ...basePetition(code), id: `lsa-${code}`, creditType: null, umCourse: '', umCredits: null, distribution: null })
const newMajor = (code: string): MajorApproval => ({ ...basePetition(code), id: `major-${code}`, creditType: null, countsAs: '', residencyCredits: null })

function upsert<T extends { courseCode: string }>(list: T[], code: string, make: (code: string) => T, change: Partial<T>): T[] {
  return list.some((x) => x.courseCode === code)
    ? list.map((x) => (x.courseCode === code ? { ...x, ...change } : x))
    : [...list, { ...make(code), ...change }]
}

function PetitionFields({ value, onChange, stage }: { value: TransferEvaluation | MajorApproval; onChange: (c: Partial<TransferEvaluation & MajorApproval>, key: string) => void; stage: 'lsa' | 'major' }) {
  const { state } = usePlanner()
  // Requirements that involve the department are linked on the department stage only.
  const linkable = state.requirements.filter((r) => (r.stages.includes('major') ? 'major' : 'lsa') === stage)
  return (
    <>
      <Field label="Submitted"><input type="date" value={value.submittedAt ?? ''} onChange={(e) => onChange({ submittedAt: e.target.value || null }, 'submitted')} /></Field>
      <Field label="Decided"><input type="date" value={value.decidedAt ?? ''} onChange={(e) => onChange({ decidedAt: e.target.value || null }, 'decided')} /></Field>
      <Field label="Link" wide><input type="url" placeholder="https://" value={value.link} onChange={(e) => onChange({ link: e.target.value }, 'link')} /></Field>
      {value.link && <p className="wide"><SafeLink href={value.link}>Open link</SafeLink></p>}
      <Field label="Evidence" hint="Name or location of the email, PDF or syllabus. Files themselves are not stored here." wide><input value={value.evidence} onChange={(e) => onChange({ evidence: e.target.value }, 'evidence')} /></Field>
      <Field label="Notes" wide><textarea rows={3} value={value.notes} onChange={(e) => onChange({ notes: e.target.value }, 'notes')} /></Field>
      {linkable.length > 0 && (
        <fieldset className="wide links-to">
          <legend>Intended requirements</legend>
          {linkable.map((r) => (
            <label key={r.id} className="tick">
              <input type="checkbox" checked={value.requirementIds.includes(r.id)} onChange={() => onChange({ requirementIds: value.requirementIds.includes(r.id) ? value.requirementIds.filter((x) => x !== r.id) : [...value.requirementIds, r.id] }, `req-${r.id}`)} /> {r.label}
            </label>
          ))}
        </fieldset>
      )}
    </>
  )
}

const StatusSelect = ({ value, onChange }: { value: PetitionStatus; onChange: (s: PetitionStatus) => void }) => (
  <Field label="Status">
    <select value={value} onChange={(e) => onChange(e.target.value as PetitionStatus)}>
      {Object.entries(PETITION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
    </select>
  </Field>
)

export const trackedCodes = (s: PlannerState) =>
  [...new Set([...s.transferEvaluations.map((t) => t.courseCode), ...s.majorApprovals.map((m) => m.courseCode)])].sort((a, b) => Number(a) - Number(b))

export function TransferPage() {
  const { state, update, setOpenCourse } = usePlanner()
  const codes = trackedCodes(state)
  const [selected, setSelected] = useState<string | null>(codes[0] ?? null)
  const code = selected && codes.includes(selected) ? selected : (codes[0] ?? null)
  const untracked = [...new Set(state.schedules.flatMap((s) => s.items.map((i) => i.courseCode)))].filter((c) => !codes.includes(c))
  const track = (list: string[]) => {
    update('Track transfer', (s) => ({ ...s, transferEvaluations: list.reduce((acc, c) => upsert(acc, c, newTransfer, {}), s.transferEvaluations) }))
    if (list[0]) setSelected(list[0])
  }
  const lsa = (code && state.transferEvaluations.find((t) => t.courseCode === code)) || newTransfer(code ?? '')
  const major = (code && state.majorApprovals.find((m) => m.courseCode === code)) || newMajor(code ?? '')
  const setLsa = (change: Partial<TransferEvaluation>, key: string) => code && update('Edit LSA transfer', (s) => ({ ...s, transferEvaluations: upsert(s.transferEvaluations, code, newTransfer, change) }), `lsa-${code}-${key}`)
  const setMajor = (change: Partial<MajorApproval>, key: string) => code && update('Edit BCN approval', (s) => ({ ...s, majorApprovals: upsert(s.majorApprovals, code, newMajor, change) }), `major-${code}-${key}`)

  return (
    <div className="page full transfer">
      <section>
        <div className="toolbar"><h1>Transfer Tracker</h1></div>
        <p className="lede">A course needs two separate approvals: LSA decides whether it transfers, then the Psychology Department decides whether it counts toward BCN.</p>
        <div className="row">
          <CoursePicker label="Track a course" exclude={codes} onPick={(c) => track([c])} />
          {untracked.length > 0 && <button onClick={() => track(untracked)}>Track {untracked.length} from my schedules</button>}
        </div>
        <div className="table-scroll">
          <table className="courses">
            <thead><tr><th>Course</th><th>1. LSA transfer</th><th>UM credit</th><th>2. BCN approval</th><th>Counts as</th></tr></thead>
            <tbody>
              {codes.map((c) => {
                const t = state.transferEvaluations.find((x) => x.courseCode === c)
                const m = state.majorApprovals.find((x) => x.courseCode === c)
                return (
                  <tr key={c} data-open={c === code || undefined}>
                    <td className="title"><button className="link" onClick={() => setSelected(c)}>{titleOf(c)}</button> <code>{c}</code></td>
                    <td><Status status={petitionStatus(t)} /></td>
                    <td>{[t?.umCourse, t?.umCredits != null && `${t.umCredits} cr`, t?.distribution].filter(Boolean).join(', ') || <span className="muted">Not verified</span>}</td>
                    <td><Status status={petitionStatus(m)} /></td>
                    <td>{m?.countsAs || '–'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {!codes.length && <p className="empty">No courses tracked yet. Search above to start.</p>}
        </div>
      </section>
      {code && (
        <section className="petitions" aria-label={`Approvals for ${code}`}>
          <div className="row">
            <h2 className="grow">{titleOf(code)} <code>{code}</code></h2>
            <button onClick={() => setOpenCourse(code)}>Course details</button>
            <button onClick={() => update('Stop tracking', (s) => ({ ...s, transferEvaluations: s.transferEvaluations.filter((t) => t.courseCode !== code), majorApprovals: s.majorApprovals.filter((m) => m.courseCode !== code) }))}>Stop tracking</button>
          </div>
          <fieldset>
            <legend>1. LSA transfer approval</legend>
            <div className="form-grid">
              <StatusSelect value={lsa.status} onChange={(status) => setLsa({ status }, 'status')} />
              <Field label="Type of credit">
                <select value={lsa.creditType ?? ''} onChange={(e) => setLsa({ creditType: (e.target.value || null) as CreditType | null }, 'type')}>
                  <option value="">Not known</option>{Object.entries(CREDIT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              <Field label="UM course or department"><input value={lsa.umCourse} onChange={(e) => setLsa({ umCourse: e.target.value }, 'course')} /></Field>
              <Field label="UM credits" hint={`${courseMap.get(code)?.ects ?? '?'} ECTS. Enter the amount LSA confirms.`}><input type="number" min={0} step={0.5} value={lsa.umCredits ?? ''} onChange={(e) => setLsa({ umCredits: numberOrNull(e.target.value) }, 'credits')} /></Field>
              <Field label="Distribution granted">
                <select value={lsa.distribution ?? ''} onChange={(e) => setLsa({ distribution: e.target.value || null }, 'dist')}>
                  <option value="">None recorded</option>{DISTRIBUTIONS.map(([k, v]) => <option key={k} value={k}>{v} ({k})</option>)}
                </select>
              </Field>
              <PetitionFields stage="lsa" value={lsa} onChange={setLsa} />
            </div>
          </fieldset>
          <fieldset>
            <legend>2. Psychology Department approval for BCN</legend>
            <div className="form-grid">
              <StatusSelect value={major.status} onChange={(status) => setMajor({ status }, 'status')} />
              <Field label="Type of approval">
                <select value={major.creditType ?? ''} onChange={(e) => setMajor({ creditType: (e.target.value || null) as MajorCreditType | null }, 'type')}>
                  <option value="">Not known</option>{Object.entries(MAJOR_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Field>
              <Field label="Counts as" hint="Use the department's own wording."><input value={major.countsAs} onChange={(e) => setMajor({ countsAs: e.target.value }, 'as')} /></Field>
              <Field label="In-residence credits granted" hint="Leave empty unless the department confirms it."><input type="number" min={0} step={0.5} value={major.residencyCredits ?? ''} onChange={(e) => setMajor({ residencyCredits: numberOrNull(e.target.value) }, 'residency')} /></Field>
              <PetitionFields stage="major" value={major} onChange={setMajor} />
            </div>
          </fieldset>
        </section>
      )}
    </div>
  )
}
