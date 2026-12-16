import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: { port: 5173 },
  worker: { format: 'es' },
  test: { environment: 'jsdom', include: ['tests/**/*.test.{ts,tsx}', 'private/**/*.test.ts'], testTimeout: 15000 },
})
