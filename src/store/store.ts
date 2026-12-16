import type { PlannerState } from '../domain/types.ts'
import { load, save, deserialize, STORAGE_KEY } from './persistence.ts'

const HISTORY_LIMIT = 100

export interface Snapshot {
  state: PlannerState
  undoLabel: string | null
  redoLabel: string | null
  /** Storage problem to show the user, if any. */
  problem: string | null
}

interface Entry {
  state: PlannerState
  label: string
}

/** Immutable state container with labelled undo/redo and automatic local persistence. */
export class PlannerStore {
  private past: Entry[] = []
  private future: Entry[] = []
  private state: PlannerState
  private problem: string | null
  private listeners = new Set<() => void>()
  private snapshot: Snapshot
  private lastKey: string | null = null
  private storage: Storage

  constructor(storage: Storage, initial: () => PlannerState) {
    this.storage = storage
    const loaded = load(storage)
    this.state = loaded.state ?? initial()
    this.problem = loaded.problem
    this.snapshot = this.makeSnapshot()
  }

  getSnapshot = () => this.snapshot
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  /**
   * Apply a change. Consecutive changes with the same `mergeKey` (typing in one field)
   * share a single undo step.
   */
  update(label: string, change: (s: PlannerState) => PlannerState, mergeKey: string | null = null): void {
    const next = change(this.state)
    if (next === this.state) return
    if (!mergeKey || mergeKey !== this.lastKey) {
      this.past = [...this.past.slice(-(HISTORY_LIMIT - 1)), { state: this.state, label }]
    }
    this.lastKey = mergeKey
    this.future = []
    this.commit(next)
  }

  undo = () => {
    const entry = this.past.at(-1)
    if (!entry) return
    this.past = this.past.slice(0, -1)
    this.future = [...this.future, { state: this.state, label: entry.label }]
    this.lastKey = null
    this.commit(entry.state)
  }

  redo = () => {
    const entry = this.future.at(-1)
    if (!entry) return
    this.future = this.future.slice(0, -1)
    this.past = [...this.past, { state: this.state, label: entry.label }]
    this.lastKey = null
    this.commit(entry.state)
  }

  dismissProblem = () => {
    this.problem = null
    this.emit()
  }

  /** Another tab saved: adopt its state so the tabs cannot overwrite each other with stale data. */
  handleStorageEvent = (e: Pick<StorageEvent, 'key' | 'newValue'>) => {
    if (e.key !== STORAGE_KEY || !e.newValue) return
    const result = deserialize(e.newValue)
    if (!result.ok) return
    this.state = result.data
    this.past = []
    this.future = []
    this.lastKey = null
    this.emit()
  }

  private commit(state: PlannerState) {
    this.state = state
    const failure = save(this.storage, state)
    if (failure) this.problem = failure
    this.emit()
  }

  private makeSnapshot(): Snapshot {
    return {
      state: this.state,
      undoLabel: this.past.at(-1)?.label ?? null,
      redoLabel: this.future.at(-1)?.label ?? null,
      problem: this.problem,
    }
  }

  private emit() {
    this.snapshot = this.makeSnapshot()
    this.listeners.forEach((fn) => fn())
  }
}
