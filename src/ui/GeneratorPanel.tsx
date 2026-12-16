import { useEffect, useRef, useState, type ReactNode } from 'react'
import { courseMap, courses } from '../data/catalogue.ts'
import { WEIGHT_LABELS, type GeneratedSchedule, type GeneratorInput, type GeneratorResult } from '../domain/generator.ts'
import { addSchedule, makeSchedule, newId, uniqueName } from '../domain/scheduleOps.ts'
import { dayShort, WEEKDAYS } from '../domain/time.ts'
import { WEIGHT_KEYS, type Campus, type ConstraintMode, type Preferences } from '../domain/types.ts'
import { BlockForm, BlockList, groupTimes } from './BuilderPage.tsx'
import { CoursePicker, titleOf } from './bits.tsx'
import { usePlanner } from './context.tsx'
import { COURSE_COLORS, WeekCalendar } from './WeekCalendar.tsx'

let lastResult: GeneratorResult | null = null

function ConstraintRow({ label, mode, onMode, children }: { label: string; mode: ConstraintMode; onMode: (m: ConstraintMode) => void; children: ReactNode }) {
  return (
    <div className="constraint" data-off={mode === 'off' || undefined}>
      <span>{label}</span>
      <div className="row">{children}</div>
      <div className="segmented small" role="group" aria-label={`${label} mode`}>
        {(['hard', 'soft', 'off'] as const).map((m) => (
          <button key={m} aria-pressed={mode === m} onClick={() => onMode(m)}>{m === 'hard' ? 'Must' : m === 'soft' ? 'Prefer' : 'Off'}</button>
        ))}
      </div>
    </div>
  )
}

function CodeList({ codes, onRemove, extra }: { codes: string[]; onRemove: (code: string) => void; extra?: (code: string) => ReactNode }) {
  return (
    <ul className="plain codes">
      {codes.map((c) => (
        <li key={c} className="row">
          <code>{c}</code><span className="grow">{titleOf(c)}</span>{extra?.(c)}
          <button onClick={() => onRemove(c)} aria-label={`Remove ${c}`}>Remove</button>
        </li>
      ))}
    </ul>
  )
}

function Result({ s, onSave }: { s: GeneratedSchedule; onSave: (s: GeneratedSchedule, open: boolean) => void }) {
  const { groups, setOpenCourse } = usePlanner()
  const [open, setOpen] = useState(s.rank === 1)
  const selected = s.picks.flatMap((p) => (p.groupId ? (groups.get(p.groupId) ?? []) : []))
  const colors = new Map(s.picks.map((p, i) => [p.courseCode, i]))
  const missing = [...new Set(s.incomplete.map((i) => i.courseCode))]
  return (
    <li className="result">
      <div className="row result-head">
        <b className="rank">{s.rank}</b>
        <span className="score">{s.total.toFixed(1)}</span>
        <span className="grow">
          {s.ects} ECTS. {s.metrics.sessions ? `On campus ${s.metrics.campusDays.map(dayShort).join(', ')}.` : 'No known class times.'}{' '}
          <span className={`check check-${missing.length ? 'incomplete' : 'conflict-free'}`}>{missing.length ? `Not verified: ${missing.length} ${missing.length === 1 ? 'course lacks' : 'courses lack'} complete times` : 'Conflict-free'}</span>
        </span>
        <button onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide' : 'Why this rank'}</button>
        <button onClick={() => onSave(s, false)}>Save</button>
        <button onClick={() => onSave(s, true)}>Save and edit</button>
      </div>
      <p className="picks">
        {s.picks.map((p, i) => {
          const g = p.groupId ? groups.get(p.groupId) : null
          return <button key={p.courseCode} className={`pick color-${i % COURSE_COLORS}`} onClick={() => setOpenCourse(p.courseCode)}>{titleOf(p.courseCode)} <small>{g ? `gr. ${g.label}, ${groupTimes(g)}` : 'times unknown'}</small></button>
        })}
      </p>
      {open && (
        <div className="why">
          <div>
            <p>{s.explanation}</p>
            <table className="components">
              <thead><tr><th>Preference</th><th className="num">Points</th><th>Detail</th></tr></thead>
              <tbody>
                {s.components.filter((c) => c.weight > 0).map((c) => (
                  <tr key={c.key}>
                    <td>{c.label}</td>
                    <td className="num">{c.points.toFixed(1)} / {c.maxPoints.toFixed(1)}<meter min={0} max={1} value={c.score} aria-hidden="true" /></td>
                    <td>{c.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <WeekCalendar compact groups={selected} colors={colors} blocks={[]} conflicts={[]} monday={null} onOpen={setOpenCourse} />
        </div>
      )}
    </li>
  )
}

export function GeneratorPanel({ onOpen }: { onOpen: () => void }) {
  const { state, active, groupsByCourse, update } = usePlanner()
  const p = state.preferences
  const [result, setResult] = useState<GeneratorResult | null>(lastResult)
  const [running, setRunning] = useState(false)
  const [stale, setStale] = useState(false)
  const [message, setMessage] = useState('')
  const worker = useRef<Worker | null>(null)
  useEffect(() => () => worker.current?.terminate(), [])

  const set = (change: Partial<Preferences>, key?: string) => {
    setStale(true)
    update('Change generator settings', (s) => ({ ...s, preferences: { ...s.preferences, ...change } }), key ? `prefs-${key}` : null)
  }

  const run = () => {
    worker.current?.terminate()
    const w = new Worker(new URL('./generator.worker.ts', import.meta.url), { type: 'module' })
    worker.current = w
    setRunning(true)
    setMessage('')
    w.onmessage = (e: MessageEvent<GeneratorResult>) => {
      lastResult = e.data
      setResult(e.data)
      setRunning(false)
      setStale(false)
      w.terminate()
    }
    w.onerror = () => {
      setRunning(false)
      setMessage('The generator stopped unexpectedly. Try again with fewer courses.')
    }
    w.postMessage({
      courses, groups: state.groups, preferences: p, requirements: state.requirements,
      records: { transferEvaluations: state.transferEvaluations, majorApprovals: state.majorApprovals }, courseNotes: state.courseNotes,
    } satisfies GeneratorInput)
  }

  const save = (s: GeneratedSchedule, open: boolean) => {
    const name = uniqueName(`Generated ${s.rank}`, state.schedules)
    update('Save generated schedule', (x) => addSchedule(x, makeSchedule(name, {
      items: s.picks.map((k) => ({
        courseCode: k.courseCode, groupId: k.groupId,
        courseLocked: p.requiredCourses.includes(k.courseCode) || k.courseCode in p.lockedGroups, groupLocked: p.lockedGroups[k.courseCode] === k.groupId && k.groupId !== null,
      })),
      blocks: p.blocks,
      notes: s.explanation,
    })))
    if (open) onOpen()
    else setMessage(`Saved as "${name}".`)
  }

  const copyLocks = () => {
    if (!active) return
    const locked = active.items.filter((i) => i.courseLocked || i.groupLocked)
    set({
      requiredCourses: [...new Set([...p.requiredCourses, ...locked.map((i) => i.courseCode)])],
      lockedGroups: { ...p.lockedGroups, ...Object.fromEntries(locked.flatMap((i) => (i.groupLocked && i.groupId ? [[i.courseCode, i.groupId]] : []))) },
      blocks: [...p.blocks, ...active.blocks.filter((b) => !p.blocks.some((x) => x.id === b.id))],
    })
  }
  const favorites = Object.entries(state.courseNotes).filter(([c, n]) => n.favorite && courseMap.has(c)).map(([c]) => c)
  const setPool = (id: string, change: Partial<Preferences['pools'][number]>, key?: string) => set({ pools: p.pools.map((x) => (x.id === id ? { ...x, ...change } : x)) }, key && `${key}-${id}`)
  const dropRequired = (code: string) => {
    const { [code]: _gone, ...lockedGroups } = p.lockedGroups
    set({ requiredCourses: p.requiredCourses.filter((c) => c !== code), lockedGroups })
  }
  const required = [...new Set([...p.requiredCourses, ...Object.keys(p.lockedGroups)])]

  return (
    <div className="generator">
      <aside className="builder-side">
        <h2>Required courses</h2>
        <CodeList codes={required} onRemove={dropRequired} extra={(code) => {
          const options = groupsByCourse.get(code) ?? []
          return options.length > 0 && (
            <select aria-label={`Group for ${code}`} value={p.lockedGroups[code] ?? ''} onChange={(e) => {
              const { [code]: _old, ...rest } = p.lockedGroups
              set({ requiredCourses: required, lockedGroups: e.target.value ? { ...rest, [code]: e.target.value } : rest })
            }}>
              <option value="">Any group</option>
              {options.map((g) => <option key={g.id} value={g.id}>Only {g.label}</option>)}
            </select>
          )
        }} />
        <CoursePicker label="Add a required course" exclude={required} onPick={(c) => set({ requiredCourses: [...p.requiredCourses, c] })} />
        {active?.items.some((i) => i.courseLocked || i.groupLocked) && <button onClick={copyLocks}>Use locks from "{active.name}"</button>}

        <h2>Course pools</h2>
        {p.pools.map((pool) => (
          <fieldset key={pool.id} className="pool">
            <legend className="sr-only">{pool.name}</legend>
            <div className="row">
              <input className="grow" aria-label="Pool name" value={pool.name} onChange={(e) => setPool(pool.id, { name: e.target.value }, 'name')} />
              <label className="inline">at least <input type="number" min={0} max={20} value={pool.min} onChange={(e) => setPool(pool.id, { min: Math.max(0, Math.floor(Number(e.target.value)) || 0) }, 'min')} /></label>
              <button onClick={() => set({ pools: p.pools.filter((x) => x.id !== pool.id) })}>Delete</button>
            </div>
            <CodeList codes={pool.courseCodes} onRemove={(c) => setPool(pool.id, { courseCodes: pool.courseCodes.filter((x) => x !== c) })} />
            <CoursePicker label="Add a course to this pool" exclude={pool.courseCodes} onPick={(c) => setPool(pool.id, { courseCodes: [...pool.courseCodes, c] })} />
            {favorites.some((c) => !pool.courseCodes.includes(c)) && <button onClick={() => setPool(pool.id, { courseCodes: [...new Set([...pool.courseCodes, ...favorites])] })}>Add my favorites</button>}
          </fieldset>
        ))}
        <button onClick={() => set({ pools: [...p.pools, { id: newId('pool'), name: `Pool ${p.pools.length + 1}`, courseCodes: [], min: 1 }] })}>New pool</button>

        <h2>Constraints</h2>
        <p className="muted">Must rules a schedule out. Prefer only affects its rank.</p>
        <ConstraintRow label="Minimum ECTS" mode={p.minEcts.mode} onMode={(mode) => set({ minEcts: { ...p.minEcts, mode } })}>
          <input type="number" aria-label="Minimum ECTS" min={0} step={1.5} value={p.minEcts.value} onChange={(e) => set({ minEcts: { ...p.minEcts, value: Number(e.target.value) || 0 } }, 'min')} />
        </ConstraintRow>
        <ConstraintRow label="Maximum ECTS" mode={p.maxEcts.mode} onMode={(mode) => set({ maxEcts: { ...p.maxEcts, mode } })}>
          <input type="number" aria-label="Maximum ECTS" min={0} step={1.5} value={p.maxEcts.value} onChange={(e) => set({ maxEcts: { ...p.maxEcts, value: Number(e.target.value) || 0 } }, 'max')} />
        </ConstraintRow>
        <ConstraintRow label="No class on" mode={p.excludedWeekdays.mode} onMode={(mode) => set({ excludedWeekdays: { ...p.excludedWeekdays, mode } })}>
          {WEEKDAYS.slice(0, 5).map((d) => (
            <button key={d.id} className="day" aria-label={d.name} aria-pressed={p.excludedWeekdays.value.includes(d.id)} onClick={() => set({ excludedWeekdays: { ...p.excludedWeekdays, value: p.excludedWeekdays.value.includes(d.id) ? p.excludedWeekdays.value.filter((x) => x !== d.id) : [...p.excludedWeekdays.value, d.id].sort() } })}>{d.short}</button>
          ))}
        </ConstraintRow>
        <ConstraintRow label="Start no earlier than" mode={p.earliestStart.mode} onMode={(mode) => set({ earliestStart: { ...p.earliestStart, mode } })}>
          <input type="time" aria-label="Earliest start" value={p.earliestStart.value} onChange={(e) => e.target.value && set({ earliestStart: { ...p.earliestStart, value: e.target.value } }, 'start')} />
        </ConstraintRow>
        <ConstraintRow label="Finish no later than" mode={p.latestEnd.mode} onMode={(mode) => set({ latestEnd: { ...p.latestEnd, mode } })}>
          <input type="time" aria-label="Latest finish" value={p.latestEnd.value} onChange={(e) => e.target.value && set({ latestEnd: { ...p.latestEnd, value: e.target.value } }, 'end')} />
        </ConstraintRow>
        <ConstraintRow label="Campus" mode={p.campuses.mode} onMode={(mode) => set({ campuses: { ...p.campuses, mode } })}>
          {(['Getafe', 'Leganés'] as Campus[]).map((c) => (
            <button key={c} className="day" aria-pressed={p.campuses.value.includes(c)} onClick={() => set({ campuses: { ...p.campuses, value: p.campuses.value.includes(c) ? p.campuses.value.filter((x) => x !== c) : [...p.campuses.value, c] } })}>{c}</button>
          ))}
        </ConstraintRow>
        <ConstraintRow label="Time between campuses" mode={p.travel.mode} onMode={(mode) => set({ travel: { ...p.travel, mode } })}>
          <input type="number" aria-label="Minutes between campuses" min={0} step={5} value={p.travel.minutes} onChange={(e) => set({ travel: { ...p.travel, minutes: Math.max(0, Number(e.target.value) || 0) } }, 'travel')} /> min
        </ConstraintRow>
        <label className="tick"><input type="checkbox" checked={p.allowIncomplete} onChange={(e) => set({ allowIncomplete: e.target.checked })} /> Include courses without complete class times (marked not verified)</label>
        <h3>Blocked time</h3>
        <BlockList blocks={p.blocks} onRemove={(id) => set({ blocks: p.blocks.filter((b) => b.id !== id) })} />
        <BlockForm onAdd={(b) => set({ blocks: [...p.blocks, b] })} />

        <h2>What matters most</h2>
        {WEIGHT_KEYS.map((k) => (
          <label key={k} className="weight">
            <span>{WEIGHT_LABELS[k]}</span>
            <input type="range" min={0} max={10} value={p.weights[k]} onChange={(e) => set({ weights: { ...p.weights, [k]: Number(e.target.value) } }, `w-${k}`)} />
            <output>{p.weights[k]}</output>
          </label>
        ))}
        <label className="inline">Early means before <input type="time" value={p.earlyThreshold} onChange={(e) => e.target.value && set({ earlyThreshold: e.target.value }, 'early')} /></label>
      </aside>

      <section className="builder-main">
        <div className="row">
          <button className="primary" onClick={run} disabled={running}>{running ? 'Searching…' : 'Generate schedules'}</button>
          <span role="status">
            {message || (result && !running && `${result.validCount.toLocaleString('en')} valid ${result.validCount === 1 ? 'schedule' : 'schedules'} found${result.schedules.length < result.validCount ? `, top ${result.schedules.length} shown` : ''}.`)}
          </span>
        </div>
        {stale && result && !running && <p className="notice">Settings changed since this list was made. Generate again to update it.</p>}
        {result?.truncated && <p className="notice">The search stopped at its size limit, so a better schedule may exist. Use smaller pools or a tighter ECTS range to search everything.</p>}
        {result?.problems.map((x) => <p key={x} className="error">{x}</p>)}
        {result && result.excluded.length > 0 && (
          <details><summary>{result.excluded.length} pool courses ruled out</summary>
            <ul>{result.excluded.map((x) => <li key={x.courseCode}>{x.courseCode} {titleOf(x.courseCode)}: {x.reason}</li>)}</ul>
          </details>
        )}
        {!result && <p className="empty">Choose required courses or a pool, set your constraints, then generate. The search is exact: every result meets all "Must" rules for the class times on record.</p>}
        <ol className="plain">{result?.schedules.map((s) => <Result key={s.key} s={s} onSave={save} />)}</ol>
      </section>
    </div>
  )
}
