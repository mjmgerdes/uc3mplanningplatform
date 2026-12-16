import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/source-sans-3'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import './styles/app.css'
import { AccountGate } from './ui/Account.tsx'
import { App } from './ui/App.tsx'
import { PlannerProvider } from './ui/context.tsx'
import { PlannerStore } from './store/store.ts'
import { HAS_ACCOUNTS, initialState } from './store/defaults.ts'
import type { AccountService } from './store/supabase.ts'

let service: Promise<AccountService> | undefined
const connect = () =>
  (service ??= import('./store/supabase.ts').then((m) =>
    m.supabaseAccounts(import.meta.env.VITE_SUPABASE_URL as string, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string)))

function localApp() {
  const store = new PlannerStore(window.localStorage, () => initialState())
  window.addEventListener('storage', store.handleStorageEvent)
  return <PlannerProvider store={store}><App /></PlannerProvider>
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>{HAS_ACCOUNTS ? <AccountGate connect={connect}><App /></AccountGate> : localApp()}</StrictMode>,
)
