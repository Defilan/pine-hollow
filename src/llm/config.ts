export interface LlmConfig {
  baseUrl: string
  model: string
  apiKey: string
}

export const LLM_STORAGE_KEY = 'pine-hollow.llm'

// In dev and preview the Vite proxy forwards /llm to http://localhost:8000, so
// no CORS setup is needed. A static production build talks to the endpoint
// directly; vLLM then needs `--allowed-origins <page origin>`.
export function defaultBaseUrl(isDev: boolean): string {
  return isDev ? '/llm/v1' : 'http://localhost:8000/v1'
}

interface StorageLike {
  getItem(key: string): string | null
}

export function loadLlmConfig(
  options: {
    search?: string
    storage?: StorageLike | null
    isDev?: boolean
    envBaseUrl?: string
    envModel?: string
  } = {},
): LlmConfig {
  let cfg: LlmConfig = { baseUrl: '', model: '', apiKey: '' }
  try {
    const raw = options.storage?.getItem(LLM_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LlmConfig>
      if (typeof parsed.baseUrl === 'string') cfg.baseUrl = parsed.baseUrl
      if (typeof parsed.model === 'string') cfg.model = parsed.model
      if (typeof parsed.apiKey === 'string') cfg.apiKey = parsed.apiKey
    }
  } catch {
    // Ignore corrupt storage, fall through to defaults.
  }
  if (!cfg.baseUrl) cfg.baseUrl = options.envBaseUrl || defaultBaseUrl(options.isDev ?? false)
  if (!cfg.model) cfg.model = options.envModel || ''

  if (options.search) {
    const params = new URLSearchParams(options.search)
    const llm = params.get('llm')
    const model = params.get('model')
    if (llm) cfg.baseUrl = llm
    if (model) cfg.model = model
  }
  return cfg
}

export function saveLlmConfig(storage: Pick<Storage, 'setItem'> | null | undefined, config: LlmConfig): void {
  try {
    storage?.setItem(LLM_STORAGE_KEY, JSON.stringify(config))
  } catch {
    // Private mode or full storage: settings still apply for this session.
  }
}
