import { useId, useState, type ReactNode } from 'react'
import { courseMap, courses } from '../data/catalogue.ts'
import { courseTitle, normalizeText } from '../domain/courses.ts'
import type { ScheduleCheck } from '../domain/conflicts.ts'
import type { PetitionStatus } from '../domain/types.ts'

export const PETITION_LABEL: Record<PetitionStatus, string> = {
  'not-started': 'Not recorded',
  preparing: 'Preparing',
  submitted: 'Submitted',
  'more-info': 'More info needed',
  approved: 'Approved',
  denied: 'Denied',
}

export function Status({ status }: { status: PetitionStatus }) {
  return <span className={`status status-${status}`}>{PETITION_LABEL[status]}</span>
}

export function statusText(check: ScheduleCheck): string {
  const n = check.conflicts.length
  const missing = new Set(check.missing.map((m) => m.courseCode)).size
  const gaps = `${missing} ${missing === 1 ? 'course needs' : 'courses need'} a group or complete class times`
  if (check.status === 'empty') return 'No courses yet'
  if (check.status === 'conflict-free') return 'Conflict-free'
  if (check.status === 'conflict') return `${n} ${n === 1 ? 'conflict' : 'conflicts'}${missing ? `, ${gaps}` : ''}`
  return `Not verified: ${gaps}`
}

export function CheckStatus({ check }: { check: ScheduleCheck }) {
  return <span className={`check check-${check.status}`}>{statusText(check)}</span>
}

export function Field({ label, hint, children, wide }: { label: string; hint?: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={wide ? 'field wide' : 'field'}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  )
}

/** Type-ahead over the catalogue. Picks a course, then clears. */
export function CoursePicker({ onPick, exclude = [], label = 'Add a course by code or title' }: { onPick: (code: string) => void; exclude?: string[]; label?: string }) {
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const listId = useId()
  const words = normalizeText(query).trim().split(/\s+/)
  const matches = query.trim()
    ? courses.filter((c) => !exclude.includes(c.code) && words.every((w) => normalizeText(`${c.code} ${c.title ?? ''}`).includes(w))).slice(0, 8)
    : []
  const pick = (code: string | undefined) => {
    if (!code) return
    onPick(code)
    setQuery('')
    setCursor(0)
  }
  return (
    <div className="picker">
      <input
        type="search"
        role="combobox"
        aria-label={label}
        aria-expanded={matches.length > 0}
        aria-controls={listId}
        aria-activedescendant={matches.length ? `${listId}-${cursor}` : undefined}
        placeholder={label}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setCursor(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setCursor((c) => Math.min(matches.length - 1, c + 1))
          else if (e.key === 'ArrowUp') setCursor((c) => Math.max(0, c - 1))
          else if (e.key === 'Enter') pick(matches[cursor]?.code)
          else if (e.key === 'Escape') setQuery('')
          else return
          e.preventDefault()
        }}
      />
      {matches.length > 0 && (
        <ul id={listId} role="listbox">
          {matches.map((c, i) => (
            <li
              key={c.code}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === cursor}
              onMouseEnter={() => setCursor(i)}
              onMouseDown={(e) => {
                e.preventDefault()
                pick(c.code)
              }}
            >
              <code>{c.code}</code> {courseTitle(c)} <small>{c.ects} ECTS</small>
            </li>
          ))}
        </ul>
      )}
      {query.trim() && !matches.length && <p className="picker-empty">No matching course.</p>}
    </div>
  )
}

export const titleOf = (code: string) => courseTitle(courseMap.get(code), code)

export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export const fileSafe = (s: string) => s.trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'schedule'

/** External links entered by the user: only http(s) is made clickable. */
export function SafeLink({ href, children }: { href: string; children: ReactNode }) {
  return /^https?:\/\//i.test(href) ? (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ) : null
}

export const numberOrNull = (text: string): number | null => {
  const n = Number(text)
  return text.trim() === '' || !Number.isFinite(n) || n < 0 ? null : n
}
