import { createSseParser } from './sse'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export type LlmErrorKind = 'network' | 'unauthorized' | 'http' | 'parse' | 'aborted' | 'timeout'

export class LlmError extends Error {
  readonly kind: LlmErrorKind
  readonly status?: number
  constructor(kind: LlmErrorKind, message: string, status?: number) {
    super(message)
    this.name = 'LlmError'
    this.kind = kind
    this.status = status
  }
}

export interface LlmClientConfig {
  baseUrl: string
  model?: string
  apiKey?: string
  fetchImpl?: typeof fetch
}

export interface ProbeResult {
  ok: boolean
  models: string[]
  error?: LlmErrorKind
}

export interface StreamOptions {
  signal?: AbortSignal
  model?: string
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
}

// Accepts "http://localhost:8000", "http://localhost:8000/v1", "/llm/v1" or
// "localhost:8000/v1" and returns a base URL that ends with /v1.
export function normalizeBaseUrl(input: string): string {
  let url = input.trim()
  if (!url) url = 'http://localhost:8000/v1'
  if (!/^https?:\/\//i.test(url) && !url.startsWith('/')) url = `http://${url}`
  url = url.replace(/\/+$/, '')
  if (/^https?:\/\//i.test(url)) {
    const u = new URL(url)
    if (u.pathname === '' || u.pathname === '/') return `${u.origin}/v1`
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`
  }
  if (url === '' || url === '/') return '/v1'
  return url
}

function authHeaders(apiKey: string | undefined): Record<string, string> {
  return apiKey && apiKey.trim().length > 0 ? { Authorization: `Bearer ${apiKey.trim()}` } : {}
}

export class LlmClient {
  private baseUrl: string
  private model: string
  private apiKey: string
  private readonly fetchImpl: typeof fetch

  constructor(config: LlmClientConfig) {
    this.baseUrl = normalizeBaseUrl(config.baseUrl)
    this.model = config.model ?? ''
    this.apiKey = config.apiKey ?? ''
    this.fetchImpl = config.fetchImpl ?? ((...args) => fetch(...args))
  }

  get url(): string {
    return this.baseUrl
  }

  get configuredModel(): string {
    return this.model
  }

  setConfig(baseUrl: string, model?: string, apiKey?: string): void {
    this.baseUrl = normalizeBaseUrl(baseUrl)
    if (model !== undefined) this.model = model
    if (apiKey !== undefined) this.apiKey = apiKey
  }

  async probe(timeoutMs = 1500): Promise<ProbeResult> {
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/models`, {
        headers: authHeaders(this.apiKey),
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (res.status === 401 || res.status === 403) return { ok: false, models: [], error: 'unauthorized' }
      if (!res.ok) return { ok: false, models: [], error: 'http' }
      const json = (await res.json()) as { data?: Array<{ id?: string }> }
      const models = (json.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === 'string')
      if (!this.model && models.length > 0) this.model = models[0]
      return { ok: true, models }
    } catch (err) {
      const name = (err as { name?: string })?.name
      if (name === 'TimeoutError' || name === 'AbortError') return { ok: false, models: [], error: 'timeout' }
      return { ok: false, models: [], error: 'network' }
    }
  }

  async *streamChat(messages: ChatMessage[], opts: StreamOptions = {}): AsyncGenerator<string> {
    const controller = new AbortController()
    let timedOut = false
    const timeoutMs = opts.timeoutMs ?? 20000
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
    const onAbort = (): void => controller.abort()
    if (opts.signal) {
      if (opts.signal.aborted) controller.abort()
      else opts.signal.addEventListener('abort', onAbort, { once: true })
    }

    try {
      let res: Response
      try {
        res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders(this.apiKey) },
          body: JSON.stringify({
            model: opts.model ?? this.model ?? 'default',
            messages,
            stream: true,
            temperature: opts.temperature ?? 0.7,
            max_tokens: opts.maxTokens ?? 120,
          }),
          signal: controller.signal,
        })
      } catch (err) {
        throw this.mapFetchError(err, opts.signal, timedOut)
      }

      if (!res.ok) {
        if (res.status === 401 || res.status === 403) throw new LlmError('unauthorized', 'The narrator endpoint rejected the request', res.status)
        throw new LlmError('http', `The narrator endpoint returned HTTP ${res.status}`, res.status)
      }
      if (!res.body) throw new LlmError('parse', 'The narrator endpoint returned an empty body')

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      const parser = createSseParser()
      const handlePayload = (payload: string): string | null | 'done' => {
        if (payload === '[DONE]') return 'done'
        let json: { choices?: Array<{ delta?: { content?: unknown } }>; error?: { message?: unknown } }
        try {
          json = JSON.parse(payload)
        } catch {
          throw new LlmError('parse', 'Malformed stream chunk from narrator endpoint')
        }
        if (json.error) throw new LlmError('http', String(json.error.message ?? 'narrator error'))
        // vLLM sends a final usage-only chunk whose choices array is empty.
        const delta = json.choices?.[0]?.delta?.content
        return typeof delta === 'string' && delta.length > 0 ? delta : null
      }

      outer: while (true) {
        let chunk: ReadableStreamReadResult<Uint8Array>
        try {
          chunk = await reader.read()
        } catch (err) {
          throw this.mapFetchError(err, opts.signal, timedOut)
        }
        const chunkText = chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true })
        const payloads = chunk.done ? [...parser.push(chunkText), ...parser.flush()] : parser.push(chunkText)
        for (const payload of payloads) {
          const result = handlePayload(payload)
          if (result === 'done') break outer
          if (result) yield result
        }
        if (chunk.done) break
      }
      await reader.cancel().catch(() => undefined)
    } finally {
      clearTimeout(timer)
      if (opts.signal) opts.signal.removeEventListener('abort', onAbort)
    }
  }

  async chat(messages: ChatMessage[], opts: StreamOptions = {}): Promise<string> {
    let out = ''
    for await (const token of this.streamChat(messages, opts)) out += token
    return out
  }

  private mapFetchError(err: unknown, userSignal: AbortSignal | undefined, timedOut: boolean): LlmError {
    if (err instanceof LlmError) return err
    if (userSignal?.aborted) return new LlmError('aborted', 'Request cancelled')
    if (timedOut) return new LlmError('timeout', 'The narrator endpoint timed out')
    const name = (err as { name?: string })?.name
    if (name === 'AbortError' || name === 'TimeoutError') return new LlmError('timeout', 'The narrator endpoint timed out')
    return new LlmError('network', 'Could not reach the narrator endpoint')
  }
}
