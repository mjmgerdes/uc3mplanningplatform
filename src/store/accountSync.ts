import type { PlannerState } from '../domain/types.ts'
import { deserialize, serialize, STORAGE_KEY } from './persistence.ts'
import { PlannerStore } from './store.ts'

export interface RemoteRow {
  data: string
  revision: number
}

/** The account's single saved planner. `null` from a write means it changed elsewhere first. */
export interface Remote {
  read(): Promise<RemoteRow | null>
  create(data: string): Promise<number | null>
  update(data: string, base: number): Promise<number | null>
}

export type SyncStatus = 'saved' | 'saving' | 'offline' | 'conflict'

interface Meta {
  /** Account revision this device's copy is based on; 0 = nothing saved to the account yet. */
  revision: number
  /** This device has changes the account does not. */
  dirty: boolean
  /** `savedAt` of copies sent without a reply, to recognise one that did arrive. */
  attempts: string[]
}

const PUSH_DELAY = 1000
const RETRY_DELAY = 20_000
const CLEAN: Meta = { revision: 0, dirty: false, attempts: [] }

export const accountKey = (userId: string) => `${STORAGE_KEY}:${userId}`

export class UnreadableAccountData extends Error {}

function parseRow(row: RemoteRow) {
  const result = deserialize(row.data)
  if (!result.ok) throw new UnreadableAccountData(`Your saved planner could not be read (${result.errors[0]}). Nothing was changed.`)
  return result
}

const savedAt = (text: string) => {
  const result = deserialize(text)
  return result.ok ? result.savedAt : null
}

/**
 * Keeps one account's planner in step between this browser and the server.
 * Every change is saved in the browser first, then sent. A copy based on an older
 * revision is never sent over a newer one: the person chooses which to keep.
 */
export class AccountSync {
  readonly store: PlannerStore
  private storage: Storage
  private key: string
  private remote: Remote
  private status: SyncStatus = 'saved'
  private theirs: RemoteRow | null = null
  private savedLocally = true
  private unsavedMeta: Meta | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private queue: Promise<void> = Promise.resolve()
  private listeners = new Set<() => void>()

  private constructor(storage: Storage, key: string, remote: Remote, initial: () => PlannerState) {
    this.storage = storage
    this.key = key
    this.remote = remote
    this.store = new PlannerStore(storage, initial, key)
    this.store.onCommit = (savedLocally) => {
      this.savedLocally = savedLocally
      this.writeMeta({ ...this.readMeta(), dirty: true })
      if (this.status !== 'conflict') this.setStatus('saving')
      this.schedule(PUSH_DELAY)
    }
  }

  /** Throws if the account cannot be read and this browser has no copy to fall back on. */
  static async open(storage: Storage, userId: string, remote: Remote, initial: () => PlannerState): Promise<AccountSync> {
    const key = accountKey(userId)
    const local = storage.getItem(key)
    const hasLocal = local !== null && deserialize(local).ok
    const make = () => new AccountSync(storage, key, remote, initial)
    let row: RemoteRow | null
    try {
      row = await remote.read()
    } catch (error) {
      if (!hasLocal) throw error
      const sync = make()
      sync.setStatus('offline')
      return sync
    }
    const meta = hasLocal ? readMeta(storage, key) : CLEAN
    if (row) {
      parseRow(row)
      if (!meta.dirty) {
        storage.setItem(key, row.data)
        writeMeta(storage, key, { revision: row.revision, dirty: false, attempts: [] })
        return make()
      }
    } else if (hasLocal) {
      // The account has no copy, for example after its first save failed.
      writeMeta(storage, key, { ...meta, revision: 0, dirty: true })
    } else {
      writeMeta(storage, key, CLEAN)
    }
    const sync = make()
    if (sync.readMeta().dirty) sync.setStatus('saving')
    return sync
  }

  /** Listen for browser events. Returns a function that stops listening. */
  start(): () => void {
    const onVisibility = () => void (document.visibilityState === 'hidden' ? this.flush() : this.refresh())
    const onOnline = () => void this.refresh()
    window.addEventListener('storage', this.store.handleStorageEvent)
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisibility)
    if (this.hasUnsentChanges()) this.schedule(0)
    else if (this.status === 'offline') this.schedule(RETRY_DELAY)
    return () => {
      window.removeEventListener('storage', this.store.handleStorageEvent)
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisibility)
      clearTimeout(this.timer)
    }
  }

  getStatus = () => this.status
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  hasUnsentChanges = () => this.readMeta().dirty

  /** Send any waiting changes now. */
  flush = (): Promise<void> => {
    clearTimeout(this.timer)
    return this.exclusive(() => this.push())
  }

  /** Send waiting changes, or pick up changes made on another device. */
  refresh = (): Promise<void> => {
    clearTimeout(this.timer)
    return this.exclusive(async () => {
      if (this.status === 'conflict') return
      if (this.readMeta().dirty) return this.push()
      const row = await this.remote.read()
      // Something may have been edited while waiting; its push will find any clash.
      if (this.readMeta().dirty) return
      if (row && row.revision !== this.readMeta().revision) {
        const { data } = parseRow(row)
        this.storage.setItem(this.key, row.data)
        this.writeMeta({ revision: row.revision, dirty: false, attempts: [] })
        this.store.adopt(data)
      }
      this.setStatus('saved')
    })
  }

  resolveConflict(keep: 'mine' | 'theirs') {
    if (!this.theirs) return
    const row = this.theirs
    this.theirs = null
    this.setStatus('saving')
    this.writeMeta({ revision: row.revision, dirty: true, attempts: [] })
    if (keep === 'theirs') {
      const { data } = parseRow(row)
      this.store.update('Use the version from another device', () => data)
    }
    void this.flush()
  }

  /** Remove this account's copy from the browser, for example on sign-out from a shared computer. */
  forget() {
    clearTimeout(this.timer)
    this.store.onCommit = null
    this.storage.removeItem(this.key)
    this.storage.removeItem(metaKey(this.key))
  }

  private async push(): Promise<void> {
    if (this.status === 'conflict') return
    // Repeats only when the server turns out to hold our own earlier copy.
    for (let tries = 0; tries < 3; tries++) {
      const meta = this.readMeta()
      if (!meta.dirty) return this.setStatus('saved')
      const text = (this.savedLocally && this.storage.getItem(this.key)) || serialize(this.store.getSnapshot().state)
      const sentAt = savedAt(text)
      this.setStatus('saving')
      this.writeMeta({ ...meta, attempts: [...meta.attempts, sentAt ?? ''].slice(-10) })
      const revision = meta.revision === 0 ? await this.remote.create(text) : await this.remote.update(text, meta.revision)
      if (revision !== null) {
        const changedSince = this.savedLocally
          ? this.storage.getItem(this.key) !== text
          : serialize(this.store.getSnapshot().state, sentAt ?? undefined) !== text
        this.writeMeta({ revision, dirty: changedSince, attempts: [] })
        if (changedSince) return this.schedule(PUSH_DELAY)
        return this.setStatus('saved')
      }
      const row = await this.remote.read()
      if (!row) this.writeMeta({ revision: 0, dirty: true, attempts: [] })
      else if (meta.attempts.includes(savedAt(row.data) ?? '-')) this.writeMeta({ revision: row.revision, dirty: true, attempts: [] })
      else {
        parseRow(row)
        this.theirs = row
        return this.setStatus('conflict')
      }
    }
    throw new Error('The account copy kept changing.')
  }

  /** One sync at a time, including across tabs where the browser supports it. */
  private exclusive(job: () => Promise<void>): Promise<void> {
    const run = async () => {
      try {
        await (navigator.locks ? navigator.locks.request(`${this.key}:lock`, job) : job())
      } catch {
        this.setStatus('offline')
        this.schedule(RETRY_DELAY)
      }
    }
    this.queue = this.queue.then(run)
    return this.queue
  }

  private schedule(delay: number) {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.refresh(), delay)
  }

  private setStatus(status: SyncStatus) {
    if (status === this.status) return
    this.status = status
    this.listeners.forEach((fn) => fn())
  }

  private readMeta(): Meta {
    return this.unsavedMeta ?? readMeta(this.storage, this.key)
  }
  private writeMeta(meta: Meta) {
    try {
      writeMeta(this.storage, this.key, meta)
      this.unsavedMeta = null
    } catch {
      // Browser storage is full or blocked: keep track in memory so changes still reach the account.
      this.unsavedMeta = meta
    }
  }
}

const metaKey = (key: string) => `${key}:sync`

function readMeta(storage: Storage, key: string): Meta {
  try {
    return { ...CLEAN, ...(JSON.parse(storage.getItem(metaKey(key)) ?? 'null') as Partial<Meta> | null) }
  } catch {
    // Treat as unsent so a lost marker can never discard this device's copy silently.
    return { ...CLEAN, dirty: true }
  }
}

function writeMeta(storage: Storage, key: string, meta: Meta) {
  storage.setItem(metaKey(key), JSON.stringify(meta))
}
