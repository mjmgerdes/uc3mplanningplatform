import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addSchedule, makeSchedule } from '../src/domain/scheduleOps.ts'
import { accountKey, AccountSync, type Remote, type RemoteRow } from '../src/store/accountSync.ts'
import { initialState } from '../src/store/defaults.ts'
import { deserialize, serialize } from '../src/store/persistence.ts'
import { supabaseAccounts, type AccountService } from '../src/store/supabase.ts'
import { AccountGate } from '../src/ui/Account.tsx'
import { App } from '../src/ui/App.tsx'

const fresh = () => initialState({})

/** Behaves like the table: one row per person, saves refused unless based on the current revision. */
class FakeRemote implements Remote {
  row: RemoteRow | null = null
  down = false
  loseReply = false
  private check() {
    if (this.down) throw new Error('offline')
  }
  private reply(revision: number) {
    if (!this.loseReply) return revision
    this.loseReply = false
    throw new Error('reply lost')
  }
  async read() {
    this.check()
    return this.row && { ...this.row }
  }
  async create(data: string) {
    this.check()
    if (this.row) return null
    this.row = { data, revision: 1 }
    return this.reply(1)
  }
  async update(data: string, base: number) {
    this.check()
    if (this.row?.revision !== base) return null
    this.row = { data, revision: base + 1 }
    return this.reply(base + 1)
  }
}

class Device implements Storage {
  private map = new Map<string, string>()
  get length() { return this.map.size }
  clear() { this.map.clear() }
  getItem(k: string) { return this.map.get(k) ?? null }
  key(i: number) { return [...this.map.keys()][i] ?? null }
  removeItem(k: string) { this.map.delete(k) }
  setItem(k: string, v: string) { this.map.set(k, v) }
}

const add = (sync: AccountSync, name: string) => sync.store.update(`Add ${name}`, (s) => addSchedule(s, makeSchedule(name)))
const names = (sync: AccountSync) => sync.store.getSnapshot().state.schedules.map((s) => s.name)
const saved = (remote: FakeRemote) => {
  const r = deserialize(remote.row!.data)
  return r.ok ? r.data.schedules.map((s) => s.name) : r.errors
}
const pause = () => new Promise((r) => setTimeout(r, 3))

beforeEach(() => {
  localStorage.clear()
  window.location.hash = ''
})
afterEach(cleanup)

describe('account saving', () => {
  it('saves to the account and opens on another device', async () => {
    const remote = new FakeRemote()
    const laptop = await AccountSync.open(new Device(), 'u', remote, fresh)
    expect(remote.row).toBeNull()
    add(laptop, 'Plan')
    expect(laptop.getStatus()).toBe('saving')
    await laptop.flush()
    expect(laptop.getStatus()).toBe('saved')
    add(laptop, 'Second')
    await laptop.flush()
    expect(remote.row!.revision).toBe(2)
    expect(names(await AccountSync.open(new Device(), 'u', remote, fresh))).toEqual(['Plan', 'Second'])
  })

  it('keeps two people on one browser apart, and sign-out clears the copy', async () => {
    const device = new Device()
    const a = await AccountSync.open(device, 'a', new FakeRemote(), fresh)
    add(a, 'Private')
    await a.flush()
    expect(names(await AccountSync.open(device, 'b', new FakeRemote(), fresh))).toEqual([])
    a.forget()
    expect([device.getItem(accountKey('a')), device.getItem(`${accountKey('a')}:sync`)]).toEqual([null, null])
  })

  it('picks up changes from another device', async () => {
    const remote = new FakeRemote()
    const laptop = await AccountSync.open(new Device(), 'u', remote, fresh)
    const phone = await AccountSync.open(new Device(), 'u', remote, fresh)
    add(laptop, 'Plan')
    await laptop.flush()
    await phone.refresh()
    expect(names(phone)).toEqual(['Plan'])
    expect(phone.hasUnsentChanges()).toBe(false)
  })

  it.each(['mine', 'theirs'] as const)('never overwrites a newer version without asking (keep %s)', async (keep) => {
    const remote = new FakeRemote()
    const laptop = await AccountSync.open(new Device(), 'u', remote, fresh)
    const phone = await AccountSync.open(new Device(), 'u', remote, fresh)
    add(laptop, 'Laptop')
    await laptop.flush()
    await pause()
    add(phone, 'Phone')
    await phone.flush()
    expect(phone.getStatus()).toBe('conflict')
    expect(saved(remote)).toEqual(['Laptop'])
    expect(names(phone)).toEqual(['Phone'])
    phone.resolveConflict(keep)
    await phone.flush()
    expect(phone.getStatus()).toBe('saved')
    expect(saved(remote)).toEqual([keep === 'mine' ? 'Phone' : 'Laptop'])
    expect(names(phone)).toEqual(saved(remote))
    if (keep === 'theirs') {
      phone.store.undo()
      expect(names(phone)).toEqual(['Phone'])
    }
  })

  it('keeps changes made offline and sends them after reopening', async () => {
    const remote = new FakeRemote()
    const device = new Device()
    const first = await AccountSync.open(device, 'u', remote, fresh)
    add(first, 'Plan')
    await first.flush()
    remote.down = true
    add(first, 'Offline')
    await first.flush()
    expect(first.getStatus()).toBe('offline')
    const reopened = await AccountSync.open(device, 'u', remote, fresh)
    expect(names(reopened)).toEqual(['Plan', 'Offline'])
    remote.down = false
    await reopened.refresh()
    expect(saved(remote)).toEqual(['Plan', 'Offline'])
  })

  it('recognises its own save when the reply was lost', async () => {
    const remote = new FakeRemote()
    const sync = await AccountSync.open(new Device(), 'u', remote, fresh)
    add(sync, 'Plan')
    remote.loseReply = true
    await sync.flush()
    expect(sync.getStatus()).toBe('offline')
    await pause()
    add(sync, 'Next')
    await sync.flush()
    expect(sync.getStatus()).toBe('saved')
    expect(saved(remote)).toEqual(['Plan', 'Next'])
  })

  it('refuses to open, rather than start empty, when the account is unreachable or unreadable', async () => {
    const remote = new FakeRemote()
    remote.down = true
    await expect(AccountSync.open(new Device(), 'u', remote, fresh)).rejects.toThrow('offline')
    remote.down = false
    remote.row = { data: '{"app":"uc3m-planner","schemaVersion":99}', revision: 4 }
    await expect(AccountSync.open(new Device(), 'u', remote, fresh)).rejects.toThrow(/could not be read/)
    expect(remote.row.revision).toBe(4)
  })

  it('still reaches the account when browser storage is full', async () => {
    const remote = new FakeRemote()
    const device = new Device()
    const sync = await AccountSync.open(device, 'u', remote, fresh)
    device.setItem = () => { throw new Error('QuotaExceededError') }
    add(sync, 'Plan')
    await sync.flush()
    expect(saved(remote)).toEqual(['Plan'])
    expect(sync.getStatus()).toBe('saved')
  })
})

describe('Supabase requests', () => {
  it('reads, creates and updates only against the expected revision', async () => {
    const calls: { method: string; url: string; body: unknown }[] = []
    const replies = [[], { revision: 1 }, [{ revision: 2 }], []]
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ method: init?.method ?? 'GET', url: decodeURIComponent(String(input)), body: init?.body ? JSON.parse(String(init.body)) : null })
      return new Response(JSON.stringify(replies[calls.length - 1]), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    const { remote } = supabaseAccounts('https://example.test', 'key', fetcher as typeof fetch)
    expect(await remote.read()).toBeNull()
    expect(await remote.create('x')).toBe(1)
    expect(await remote.update('y', 1)).toBe(2)
    expect(await remote.update('z', 1)).toBeNull()
    expect(calls.map((c) => c.method)).toEqual(['GET', 'POST', 'PATCH', 'PATCH'])
    expect(calls[1]!.body).toEqual({ data: 'x' })
    expect(calls[2]!.url).toContain('revision=eq.1')
  })
  it('reports an existing row as a clash, and other failures as errors', async () => {
    const respond = (status: number, code: string) => supabaseAccounts('https://example.test', 'key', (async () =>
      new Response(JSON.stringify({ code, message: 'no' }), { status, headers: { 'content-type': 'application/json' } })) as typeof fetch).remote
    expect(await respond(409, '23505').create('x')).toBeNull()
    await expect(respond(403, '42501').create('x')).rejects.toThrow('no')
  })
})

describe('sign-in screen', () => {
  const service = (remote: Remote, user: { id: string; email: string } | null) => {
    let ended = () => {}
    return {
      remote, user: async () => user, signIn: vi.fn(async () => {}), deleteAccount: vi.fn(async () => {}),
      signOut: vi.fn(async () => ended()), onSignedOut: (fn: () => void) => { ended = fn; return () => {} },
    } satisfies AccountService
  }
  const open = (svc: AccountService) => {
    const reload = vi.fn()
    const connect = async () => svc
    render(<AccountGate connect={connect} reload={reload}><App /></AccountGate>)
    return reload
  }

  it('asks signed-out visitors to use Google', async () => {
    const svc = service(new FakeRemote(), null)
    open(svc)
    await userEvent.click(await screen.findByRole('button', { name: 'Sign in with Google' }))
    expect(svc.signIn).toHaveBeenCalled()
    expect(screen.queryByRole('navigation')).toBeNull()
  })

  it('opens the account, saves changes, and signs out cleanly', async () => {
    const remote = new FakeRemote()
    const svc = service(remote, { id: 'u', email: 'friend@example.test' })
    const reload = open(svc)
    const user = userEvent.setup()
    await user.type(await screen.findByRole('searchbox', { name: /Search code/ }), '16637')
    await user.click(screen.getByRole('button', { name: 'Add 16637' }))
    expect(screen.getByText('Saving…')).toBeTruthy()
    await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy(), { timeout: 4000 })
    expect(remote.row!.data).toContain('16637')
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(reload).toHaveBeenCalled()
    expect(localStorage.length).toBe(0)
  })

  it('offers a choice when two devices disagree', async () => {
    const remote = new FakeRemote()
    open(service(remote, { id: 'u', email: 'friend@example.test' }))
    const user = userEvent.setup()
    await screen.findByRole('navigation')
    remote.row = { data: serialize(addSchedule(fresh(), makeSchedule('Phone plan')), '2026-01-01T00:00:00.000Z'), revision: 7 }
    const search = screen.getByRole('searchbox', { name: /Search code/ })
    await user.clear(search)
    await user.type(search, '16637')
    await user.click(screen.getByRole('button', { name: 'Add 16637' }))
    await user.click(await screen.findByRole('button', { name: /Use the other/ }, { timeout: 4000 }))
    await act(async () => {})
    expect(screen.getByTitle('Active schedule').textContent).toBe('Phone plan')
  })

  it('deletes the account only after confirmation', async () => {
    window.location.hash = '#/data'
    const svc = service(new FakeRemote(), { id: 'u', email: 'friend@example.test' })
    open(svc)
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const button = await screen.findByRole('button', { name: 'Delete my account' })
    await userEvent.click(button)
    expect(svc.deleteAccount).not.toHaveBeenCalled()
    confirm.mockReturnValue(true)
    await userEvent.click(button)
    expect(svc.deleteAccount).toHaveBeenCalled()
    expect(svc.signOut).toHaveBeenCalled()
    confirm.mockRestore()
  })
})
