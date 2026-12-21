import { defineConfig } from 'vitest/config'

// The dev and preview servers proxy /llm to the local OpenAI-compatible endpoint
// so the narrator works without changing vLLM's CORS settings.
const llmTarget = process.env.LLM_TARGET ?? 'http://localhost:8000'
const llmProxy = {
  '/llm': {
    target: llmTarget,
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/llm/, ''),
  },
}

export default defineConfig({
  server: { host: '127.0.0.1', port: 5173, proxy: llmProxy },
  preview: { host: '127.0.0.1', port: 4173, proxy: llmProxy },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
})
