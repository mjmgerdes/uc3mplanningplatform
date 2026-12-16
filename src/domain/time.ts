import type { Weekday } from './types.ts'

export const WEEKDAYS: { id: Weekday; name: string; short: string }[] = [
  { id: 1, name: 'Monday', short: 'Mon' },
  { id: 2, name: 'Tuesday', short: 'Tue' },
  { id: 3, name: 'Wednesday', short: 'Wed' },
  { id: 4, name: 'Thursday', short: 'Thu' },
  { id: 5, name: 'Friday', short: 'Fri' },
  { id: 6, name: 'Saturday', short: 'Sat' },
  { id: 7, name: 'Sunday', short: 'Sun' },
]
export const dayName = (d: Weekday) => WEEKDAYS[d - 1]!.name
export const dayShort = (d: Weekday) => WEEKDAYS[d - 1]!.short

export const isTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s)

export function toMinutes(time: string): number {
  if (!isTime(time)) throw new Error(`Invalid time "${time}"`)
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
}

export const fromMinutes = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

const DAY = 86_400_000
export const isIsoDate = (s: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && addDays(s, 0) === s

export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)
}

export function weekdayOf(iso: string): Weekday {
  const d = new Date(`${iso}T00:00:00Z`).getUTCDay()
  return (d === 0 ? 7 : d) as Weekday
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const shortDate = (iso: string) => `${Number(iso.slice(8))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`

export function formatDuration(minutes: number): string {
  const m = Math.round(minutes)
  const h = Math.floor(m / 60)
  return h ? `${h}h${m % 60 ? ` ${m % 60}m` : ''}` : `${m}m`
}
