import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { LlmClient, LlmError, normalizeBaseUrl } from '../src/llm/LlmClient'
import { createSseParser } from '../src/llm/sse'
import { loadLlmConfig, saveLlmConfig } from '../src/llm/config'

describe('SSE parser', () => {
  it('reassembles data lines split across chunk boundaries', () => {
    const p = createSseParser()
    expect(p.push('data: {"choices":[{"delta":{"con')).toEqual([])
    expect(p.push('tent":"Hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"}}]}\n\n')).toEqual([
      '{"choices":[{"delta":{"content":"Hel"}}]}',
      '{"choices":[{"delta":{"content":"lo"}}]}',
    ])
    expect(p.flush()).toEqual([])
  })

  it('handles CRLF, comments, multi-line data and a trailing event without newline', () => {
    const p = createSseParser()
    expect(p.push(': keepalive\r\n\r\ndata: line one\r\ndata: line two\r\n\r\n')).toEqual(['line one\nline two'])
    expect(p.push('data: tail')).toEqual([])
    expect(p.flush()).toEqual(['tail'])
  })
})

describe('normalizeBaseUrl', () => {
  it('adds /v1 when only an origin is given and keeps explicit paths', () => {
    expect(normalizeBaseUrl('http://localhost:8000')).toBe('http://localhost:8000/v1')
    expect(normalizeBaseUrl('http://localhost:8000/')).toBe('http://localhost:8000/v1')
    expect(normalizeBaseUrl('http://localhost:8000/v1/')).toBe('http://localhost:8000/v1')
    expect(normalizeBaseUrl('localhost:8000')).toBe('http://localhost:8000/v1')
    expect(normalizeBaseUrl('/llm/v1')).toBe('/llm/v1')
    expect(normalizeBaseUrl('https://gpu.lan:8080/openai/v1')).toBe('https://gpu.lan:8080/openai/v1')
    expect(normalizeBaseUrl('   ')).toBe('http://localhost:8000/v1')
  })
})

let server: Server
let baseUrl = ''
let mode: 'ok' | 'usage' | 'unauthorized' | 'hang' | 'malformed' = 'ok'

beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/v1/models') {
      if (req.headers.authorization === undefined || req.headers.authorization === 'Bearer local') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ data: [{ id: 'deepseek-r1' }, { id: 'other' }] }))
      } else {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'bad key' }))
      }
      return
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      if (mode === 'unauthorized') {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end('{"error":"nope"}')
        return
      }
      if (mode === 'malformed') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.end('data: {not json}\n\n')
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
      if (mode === 'hang') return // never ends
      const parts: Array<[number, string]> = [
        [0, 'data: {"choices":[{"delta":{"role":"assistant","content":""}}]}\n\n'],
        [5, 'data: {"choices":[{"delta":{"content":"Sun'],
        [10, 'light '],
        [15, 'filters through the pines."}}]}\n\n'],
        [20, 'data: {"choices":[{"delta":{"content":" Stay a while."}}]}\n\n'],
      ]
      for (const [t, s] of parts) setTimeout(() => res.write(s), t)
      setTimeout(() => {
        if (mode === 'usage') {
          // vLLM's usage chunk has an empty choices array.
          res.write('data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":5}}\n\n')
        }
        res.write('data: [DONE]\n\n')
        res.end()
      }, 30)
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address() as AddressInfo
  baseUrl = `http://127.0.0.1:${addr.port}/v1`
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

describe('LlmClient', () => {
  it('probes /models and picks the first model when none is configured', async () => {
    const client = new LlmClient({ baseUrl, apiKey: 'local' })
    const res = await client.probe()
    expect(res.ok).toBe(true)
    expect(res.models).toEqual(['deepseek-r1', 'other'])
    expect(client.configuredModel).toBe('deepseek-r1')
  })

  it('reports unauthorized on a 401 probe', async () => {
    const client = new LlmClient({ baseUrl, apiKey: 'wrong' })
    const res = await client.probe()
    expect(res).toMatchObject({ ok: false, error: 'unauthorized' })
  })

  it('reports network errors instead of throwing on probe', async () => {
    const client = new LlmClient({ baseUrl: 'http://127.0.0.1:1/v1' })
    const res = await client.probe(300)
    expect(res.ok).toBe(false)
    expect(res.error).toBe('network')
  })

  it('streams tokens from a chunked SSE response', async () => {
    mode = 'ok'
    const client = new LlmClient({ baseUrl, model: 'deepseek-r1' })
    const tokens: string[] = []
    for await (const t of client.streamChat([{ role: 'user', content: 'hi' }])) tokens.push(t)
    // Transport chunks split mid-JSON, so the first two parts arrive as one SSE event.
    expect(tokens).toEqual(['Sunlight filters through the pines.', ' Stay a while.'])
    expect(await client.chat([{ role: 'user', content: 'hi' }])).toBe('Sunlight filters through the pines. Stay a while.')
  })

  it('ignores the trailing usage chunk with empty choices', async () => {
    mode = 'usage'
    const client = new LlmClient({ baseUrl, model: 'deepseek-r1' })
    expect(await client.chat([{ role: 'user', content: 'hi' }])).toBe('Sunlight filters through the pines. Stay a while.')
  })

  it('maps HTTP 401 to an unauthorized error', async () => {
    mode = 'unauthorized'
    const client = new LlmClient({ baseUrl, model: 'm' })
    const err = await client.chat([{ role: 'user', content: 'hi' }]).catch((e) => e)
    expect(err).toBeInstanceOf(LlmError)
    expect((err as LlmError).kind).toBe('unauthorized')
  })

  it('throws a parse error on malformed chunks', async () => {
    mode = 'malformed'
    const client = new LlmClient({ baseUrl, model: 'm' })
    const err = await client.chat([{ role: 'user', content: 'hi' }]).catch((e) => e)
    expect((err as LlmError).kind).toBe('parse')
  })

  it('times out a hanging stream', async () => {
    mode = 'hang'
    const client = new LlmClient({ baseUrl, model: 'm' })
    const err = await client.chat([{ role: 'user', content: 'hi' }], { timeoutMs: 80 }).catch((e) => e)
    expect(err).toBeInstanceOf(LlmError)
    expect((err as LlmError).kind).toBe('timeout')
  })

  it('maps a caller abort to an aborted error', async () => {
    mode = 'hang'
    const client = new LlmClient({ baseUrl, model: 'm' })
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 30)
    const err = await client.chat([{ role: 'user', content: 'hi' }], { signal: controller.signal, timeoutMs: 5000 }).catch((e) => e)
    expect((err as LlmError).kind).toBe('aborted')
  })
})

describe('LLM config precedence', () => {
  it('defaults to the dev proxy in dev and localhost in production builds', () => {
    expect(loadLlmConfig({ isDev: true }).baseUrl).toBe('/llm/v1')
    expect(loadLlmConfig({ isDev: false }).baseUrl).toBe('http://localhost:8000/v1')
  })

  it('applies env, storage then URL param overrides in order', () => {
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null }
    expect(loadLlmConfig({ isDev: true, storage, envBaseUrl: 'http://gpu:8000/v1' }).baseUrl).toBe('http://gpu:8000/v1')
    saveLlmConfig({ setItem: (k: string, v: string) => void store.set(k, v) }, { baseUrl: 'http://saved:8000/v1', model: 'saved-model', apiKey: 'k' })
    expect(loadLlmConfig({ isDev: true, storage }).baseUrl).toBe('http://saved:8000/v1')
    const cfg = loadLlmConfig({ isDev: true, storage, search: '?llm=http://override:9000/v1&model=override-model' })
    expect(cfg).toEqual({ baseUrl: 'http://override:9000/v1', model: 'override-model', apiKey: 'k' })
  })
})
