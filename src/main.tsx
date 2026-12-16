import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/source-sans-3'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import './styles/app.css'
import { App } from './ui/App.tsx'
import { PlannerProvider } from './ui/context.tsx'
import { PlannerStore } from './store/store.ts'
import { initialState } from './store/defaults.ts'

const store = new PlannerStore(window.localStorage, () => initialState())
window.addEventListener('storage', store.handleStorageEvent)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PlannerProvider store={store}>
      <App />
    </PlannerProvider>
  </StrictMode>,
)
