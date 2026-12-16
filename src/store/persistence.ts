import { describeZodError, plannerStateSchema } from '../import/schema.ts'
import type { PlannerState } from '../domain/types.ts'

export const STORAGE_KEY = 'uc3m-planner'
export const SCHEMA_VERSION = 1

interface Envelope {
  app: 'uc3m-planner'
  schemaVersion: number
  savedAt: string
  data: PlannerState
}

export const serialize = (data: PlannerState, savedAt = new Date().toISOString(), indent?: number) =>
  JSON.stringify({ app: 'uc3m-planner', schemaVersion: SCHEMA_VERSION, savedAt, data } satisfies Envelope, null, indent)

export type ParseResult = { ok: true; data: PlannerState; savedAt: string } | { ok: false; errors: string[] }

/** Validate a stored or exported file completely before any of it is used. */
export function deserialize(text: string): ParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, errors: ['The file is not valid JSON.'] }
  }
  const env = raw as Partial<Envelope> | null
  if (env?.app !== 'uc3m-planner') return { ok: false, errors: ['This is not a UC3M planner backup.'] }
  if (env.schemaVersion !== SCHEMA_VERSION)
    return { ok: false, errors: [`Backup version ${String(env.schemaVersion)} is not supported (expected ${SCHEMA_VERSION}).`] }
  const parsed = plannerStateSchema.safeParse(env.data)
  return parsed.success
    ? { ok: true, data: parsed.data, savedAt: String(env.savedAt ?? '') }
    : { ok: false, errors: describeZodError(parsed.error) }
}

export interface LoadResult {
  state: PlannerState | null
  problem: string | null
}

/** An unreadable save is moved aside, never overwritten. */
export function load(storage: Storage, storageKey = STORAGE_KEY): LoadResult {
  let text: string | null
  try {
    text = storage.getItem(storageKey)
  } catch {
    return { state: null, problem: 'Browser storage is unavailable, so changes will not be saved. Export a backup before closing.' }
  }
  if (text === null) return { state: null, problem: null }
  const result = deserialize(text)
  if (result.ok) return { state: result.data, problem: null }
  const key = `${storageKey}-unreadable-${Date.now()}`
  try {
    storage.setItem(key, text)
  } catch {
    return { state: null, problem: `Saved data could not be read (${result.errors[0]}).` }
  }
  return { state: null, problem: `Saved data could not be read (${result.errors[0]}). A copy was kept in browser storage as "${key}".` }
}

export function save(storage: Storage, state: PlannerState, storageKey = STORAGE_KEY): string | null {
  try {
    storage.setItem(storageKey, serialize(state))
    return null
  } catch {
    return 'Changes could not be saved in this browser. Export a backup now.'
  }
}
