import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  const shared = Boolean(loadEnv(mode, process.cwd(), 'VITE_').VITE_SUPABASE_URL)
  return {
    plugins: [
      react(),
      {
        // A site with accounts serves many people, so one person's local profile must not be built into it.
        name: 'omit-personal-profile',
        enforce: 'pre',
        load: (id: string) => (shared && id.split('?')[0]!.endsWith('/personal.local.json') ? '{}' : null),
      },
    ],
    server: { port: 5173 },
    worker: { format: 'es' },
    test: {
      environment: 'jsdom', include: ['tests/**/*.test.{ts,tsx}', 'private/**/*.test.ts'], testTimeout: 15000,
      env: { VITE_SUPABASE_URL: '', VITE_SUPABASE_PUBLISHABLE_KEY: '' },
    },
  }
})
