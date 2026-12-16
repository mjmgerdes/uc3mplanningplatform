import { createClient } from '@supabase/supabase-js'
import type { Remote } from './accountSync.ts'

export interface User {
  id: string
  email: string
}

export interface AccountService {
  user(): Promise<User | null>
  /** Runs when the session ends, including from another tab. Returns a function that stops listening. */
  onSignedOut(fn: () => void): () => void
  signIn(): Promise<void>
  signOut(): Promise<void>
  /** Permanently removes the account and its saved planner. Sign out afterwards. */
  deleteAccount(): Promise<void>
  remote: Remote
}

const DUPLICATE_KEY = '23505'

export function supabaseAccounts(url: string, key: string, fetcher?: typeof fetch): AccountService {
  const client = createClient(url, key, {
    // PKCE returns a ?code= in the address, leaving the #/page part to the app.
    auth: { flowType: 'pkce' },
    ...(fetcher ? { global: { fetch: fetcher } } : {}),
  })
  const table = () => client.from('planner_states')
  const remote: Remote = {
    async read() {
      const { data, error } = await table().select('data, revision').maybeSingle()
      if (error) throw new Error(error.message)
      return data as { data: string; revision: number } | null
    },
    async create(text) {
      const { data, error } = await table().insert({ data: text }).select('revision').single()
      if (error?.code === DUPLICATE_KEY) return null
      if (error) throw new Error(error.message)
      return data.revision as number
    },
    async update(text, base) {
      const { data, error } = await table().update({ data: text }).eq('revision', base).select('revision').maybeSingle()
      if (error) throw new Error(error.message)
      return (data?.revision as number | undefined) ?? null
    },
  }
  return {
    async user() {
      const { data, error } = await client.auth.getSession()
      if (error) throw new Error(error.message)
      const user = data.session?.user
      return user ? { id: user.id, email: user.email ?? '' } : null
    },
    onSignedOut(fn) {
      const { data } = client.auth.onAuthStateChange((event) => {
        if (event === 'SIGNED_OUT') fn()
      })
      return () => data.subscription.unsubscribe()
    },
    async signIn() {
      const { error } = await client.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: `${window.location.origin}/`, queryParams: { prompt: 'select_account' } },
      })
      if (error) throw new Error(error.message)
    },
    async signOut() {
      const { error } = await client.auth.signOut({ scope: 'local' })
      if (error) throw new Error(error.message)
    },
    async deleteAccount() {
      const { error } = await client.rpc('delete_my_account')
      if (error) throw new Error(error.message)
    },
    remote,
  }
}
