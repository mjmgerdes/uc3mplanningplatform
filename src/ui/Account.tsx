import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { AccountSync } from '../store/accountSync.ts'
import { initialState, SEED_GROUPS } from '../store/defaults.ts'
import type { AccountService, User } from '../store/supabase.ts'
import { PlannerProvider } from './context.tsx'
import { WeekCalendar } from './WeekCalendar.tsx'

interface Account {
  user: User
  sync: AccountSync
  service: AccountService
}

const Context = createContext<Account | null>(null)
/** Null when the app runs without accounts and saves only in this browser. */
export const useAccount = () => useContext(Context)

type View = { at: 'loading' } | { at: 'signed-out'; error: string } | { at: 'failed'; error: string } | { at: 'ready'; account: Account }

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Google or Supabase reports a failed sign-in in the address. Read it once, then tidy the address. */
function takeSignInError(): string {
  const params = new URLSearchParams(window.location.search)
  const error = params.get('error_description') ?? params.get('error')
  if (!error) return ''
  window.history.replaceState(null, '', window.location.pathname)
  return params.get('error') === 'access_denied' ? 'Sign-in was cancelled.' : `Sign-in did not finish: ${error}`
}

export function AccountGate({ connect, children, reload = () => window.location.reload() }: {
  connect: () => Promise<AccountService>
  children: ReactNode
  reload?: () => void
}) {
  const [view, setView] = useState<View>({ at: 'loading' })
  const [service, setService] = useState<AccountService | null>(null)
  const [signInError] = useState(takeSignInError)

  const load = useCallback(async (isCurrent: () => boolean) => {
    try {
      const svc = await connect()
      if (!isCurrent()) return
      setService(svc)
      const user = await svc.user()
      if (!isCurrent()) return
      if (!user) return setView({ at: 'signed-out', error: signInError })
      const sync = await AccountSync.open(window.localStorage, user.id, svc.remote, () => initialState({}))
      if (isCurrent()) setView({ at: 'ready', account: { user, sync, service: svc } })
    } catch (error) {
      if (isCurrent()) setView({ at: 'failed', error: message(error) })
    }
  }, [connect, signInError])

  useEffect(() => {
    let current = true
    void load(() => current)
    return () => {
      current = false
    }
  }, [load])

  const account = view.at === 'ready' ? view.account : null
  useEffect(() => account?.sync.start(), [account])
  useEffect(() => (account ? account.service.onSignedOut(reload) : undefined), [account, reload])

  if (account)
    return (
      <Context value={account}>
        <PlannerProvider store={account.sync.store}>{children}</PlannerProvider>
      </Context>
    )
  return (
    <main className="gate">
      <div className="gate-text">
      <span className="brand">Madrid Planner</span>
      {view.at === 'loading' && <p role="status">Opening your planner…</p>}
      {view.at === 'signed-out' && (
        <>
          <h1>Plan your spring at UC3M</h1>
          <p>Search the English and bilingual courses, fit them into a week without clashes, and keep track of what transfers home.</p>
          <button className="primary" onClick={() => service?.signIn().catch((error: unknown) => setView({ at: 'signed-out', error: message(error) }))}>Sign in with Google</button>
          {view.error && <p className="error" role="alert">{view.error}</p>}
          <p className="small">Your plans are saved to your account. Other people using the site cannot see them. <a href="/privacy.html">Privacy</a></p>
        </>
      )}
      {view.at === 'failed' && (
        <>
          <h1>Your planner could not be opened</h1>
          <p className="error" role="alert">{view.error}</p>
          <p>Your saved plans are unchanged. Check your connection and try again.</p>
          <div className="row">
            <button className="primary" onClick={() => { setView({ at: 'loading' }); void load(() => true) }}>Try again</button>
            {service && <button onClick={() => void service.signOut().catch(() => undefined).then(reload)}>Sign out</button>}
          </div>
        </>
      )}
      </div>
      <SampleWeek />
    </main>
  )
}

/** Clear this browser's copy, then end the session. The gate reloads the page when the session ends. */
async function leave({ sync, service }: Pick<Account, 'sync' | 'service'>) {
  sync.forget()
  try {
    await service.signOut()
  } catch (error) {
    window.alert(`Sign-out did not finish: ${message(error)}`)
    window.location.reload()
  }
}

const SAMPLE = SEED_GROUPS.filter((g) => ['16637:55:Getafe', '16641:55:Getafe', '19615:56:Getafe'].includes(g.id))
const SAMPLE_COLORS = new Map(SAMPLE.map((g, i) => [g.courseCode, i]))

/** Real classes from UC3M's published timetable, shown as a picture of what the app makes. */
function SampleWeek() {
  return (
    <figure className="gate-week">
      <div inert aria-hidden="true"><WeekCalendar groups={SAMPLE} colors={SAMPLE_COLORS} blocks={[]} conflicts={[]} monday={null} /></div>
      <figcaption>A real week in Getafe: three Spring 2027 courses that fit together.</figcaption>
    </figure>
  )
}

const STATUS = { saved: 'Saved', saving: 'Saving…', offline: 'Not synced', conflict: 'Needs a choice' }

function useSyncStatus(sync: AccountSync) {
  return useSyncExternalStore(sync.subscribe, sync.getStatus)
}

export function AccountMenu() {
  const account = useAccount()
  return account && <SignedIn {...account} />
}

function SignedIn({ user, sync, service }: Account) {
  const status = useSyncStatus(sync)
  const signOut = async () => {
    await sync.flush()
    if (sync.hasUnsentChanges() && !window.confirm('Some changes have not reached your account and will be lost. Sign out anyway?')) return
    await leave({ sync, service })
  }
  return (
    <>
      <span className="muted sync" role="status" title={user.email}>{STATUS[status]}</span>
      <button onClick={() => void signOut()} title={`Signed in as ${user.email}`}>Sign out</button>
    </>
  )
}

export function SyncBanner() {
  const account = useAccount()
  return account && <SyncProblem sync={account.sync} />
}

function SyncProblem({ sync }: { sync: AccountSync }) {
  const status = useSyncStatus(sync)
  if (status === 'offline')
    return <div className="banner" role="alert">Your account cannot be reached. Changes are kept in this browser and will be sent when it is back. <button onClick={() => void sync.refresh()}>Try now</button></div>
  if (status === 'conflict')
    return (
      <div className="banner" role="alert">
        Your planner was also changed on another device. Which version do you want to keep?{' '}
        <button onClick={() => sync.resolveConflict('mine')}>Keep this one</button>{' '}
        <button onClick={() => sync.resolveConflict('theirs')}>Use the other device's</button>
      </div>
    )
  return null
}

export function AccountSection() {
  const account = useAccount()
  const [error, setError] = useState('')
  if (!account) return null
  const remove = async () => {
    if (!window.confirm('Delete your account and everything saved in it? This cannot be undone.')) return
    try {
      await account.service.deleteAccount()
    } catch (e) {
      setError(`Your account was not deleted: ${message(e)}`)
      return
    }
    await leave(account)
  }
  return (
    <section>
      <h2>Account</h2>
      <p>Signed in as {account.user.email}. Other people using this site cannot see your plans, approvals or notes. The site's owner could, through the database. <a href="/privacy.html">Privacy</a></p>
      <div className="row"><button className="danger" onClick={() => void remove()}>Delete my account</button></div>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  )
}
