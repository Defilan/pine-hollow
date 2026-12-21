import { LlmClient, LlmError } from './LlmClient'
import { buildChatMessages, buildFlavorMessages, buildGuideMessages, type WorldBrief } from './prompts'
import type { ChatMessage } from './LlmClient'
import type { Landmark } from '../world/landmarks'

export type NarratorStatus = 'unknown' | 'checking' | 'connected' | 'offline' | 'unauthorized'
export type NarratorSource = 'llm' | 'local'

export interface NarratorCallbacks {
  onStart: (speaker: string) => void
  onToken: (token: string) => void
  onDone: (text: string, source: NarratorSource) => void
  /** Called when a stream failed and local fallback text was used instead. */
  onError?: (kind: string, message: string) => void
}

export interface NarratorOptions {
  /** Minimum time between automatic flavor lines. */
  autoFlavorCooldownMs?: number
}

interface RunOptions {
  maxTokens: number
  temperature?: number
  /** Fallback text used when the endpoint fails mid-request. */
  fallback: () => string
  /** Human readable error passed to onError. */
  failureMessage: string
}

/**
 * Orchestrates the optional LLM features on top of LlmClient. Every call has a
 * local fallback line (curated or ambient text) so the narrator never leaves
 * the player with an empty caption when the endpoint is unreachable.
 */
export class Narrator {
  private readonly client: LlmClient
  private status: NarratorStatus = 'unknown'
  private abort: AbortController | null = null
  private lastFlavorAt = -Infinity
  private readonly seenZones = new Set<string>()
  private readonly cooldown: number

  onStatus?: (status: NarratorStatus) => void

  constructor(client: LlmClient, opts: NarratorOptions = {}) {
    this.client = client
    this.cooldown = opts.autoFlavorCooldownMs ?? 20000
  }

  getStatus(): NarratorStatus {
    return this.status
  }

  private setStatus(status: NarratorStatus): void {
    if (status === this.status) return
    this.status = status
    this.onStatus?.(status)
  }

  /** Applies new endpoint settings; restarts the probe. */
  async configure(baseUrl: string, model: string, apiKey: string): Promise<NarratorStatus> {
    this.cancel()
    this.client.setConfig(baseUrl, model, apiKey)
    return this.probe()
  }

  /** Re-applies the configured model (after a probe auto-detects one). */
  async probe(): Promise<NarratorStatus> {
    this.setStatus('checking')
    const res = await this.client.probe()
    this.setStatus(res.ok ? 'connected' : res.error === 'unauthorized' ? 'unauthorized' : 'offline')
    return this.status
  }

  cancel(): void {
    this.abort?.abort()
    this.abort = null
  }

  resetAmbientMemory(): void {
    this.seenZones.clear()
    this.lastFlavorAt = -Infinity
  }

  async guide(brief: WorldBrief, target: Landmark | null, ambientLines: string[], cb: NarratorCallbacks): Promise<void> {
    const fallback = (): string => this.pick(target?.ambient, ambientLines)
    if (this.status !== 'connected') {
      this.emitLocal(cb, fallback(), 'Narrator')
      return
    }
    const messages = buildGuideMessages(brief, target ? { name: target.name, facts: target.facts } : null)
    await this.run(messages, cb, 'Narrator', {
      maxTokens: 110,
      temperature: 0.7,
      fallback,
      failureMessage: 'The narrator could not be reached, so a curated line is shown instead.',
    })
  }

  /**
   * Emits one ambient line. With `auto` it only fires once per zone and never
   * more often than the cooldown; returns whether a line was started.
   */
  async flavor(
    brief: WorldBrief,
    ambientLines: string[],
    zoneId: string,
    cb: NarratorCallbacks,
    opts: { auto?: boolean } = {},
  ): Promise<boolean> {
    const now = performance.now()
    if (opts.auto) {
      if (this.seenZones.has(zoneId)) return false
      if (now - this.lastFlavorAt < this.cooldown) return false
      this.seenZones.add(zoneId)
    }
    this.lastFlavorAt = now
    const fallback = (): string => this.pick(undefined, ambientLines)
    if (this.status !== 'connected') {
      this.emitLocal(cb, fallback(), 'Ambient')
      return true
    }
    await this.run(buildFlavorMessages(brief), cb, 'Ambient', {
      maxTokens: 48,
      temperature: 0.85,
      fallback,
      failureMessage: 'The narrator could not be reached, so a curated line is shown instead.',
    })
    return true
  }

  async chat(
    brief: WorldBrief,
    history: ReadonlyArray<ChatMessage>,
    userText: string,
    cb: NarratorCallbacks,
  ): Promise<void> {
    if (this.status !== 'connected') {
      const message =
        this.status === 'unauthorized'
          ? 'The narrator endpoint rejected the API key. Open the menu and check the narrator settings.'
          : 'The local narrator is offline. Start an OpenAI-compatible endpoint (default http://localhost:8000/v1) and check the narrator settings.'
      cb.onStart('Narrator')
      cb.onToken(message)
      cb.onDone(message, 'local')
      cb.onError?.('offline', message)
      return
    }
    const messages = buildChatMessages(brief, history, userText)
    await this.run(messages, cb, 'Narrator', {
      maxTokens: 140,
      temperature: 0.6,
      fallback: () => 'The local narrator stopped responding before it could answer.',
      failureMessage: 'The local narrator did not respond.',
    })
  }

  private emitLocal(cb: NarratorCallbacks, text: string, speaker: string): void {
    cb.onStart(speaker)
    cb.onToken(text)
    cb.onDone(text, 'local')
  }

  private pick(preferred: string[] | undefined, fallback: string[]): string {
    const pool = preferred && preferred.length > 0 ? preferred : fallback
    if (pool.length === 0) return ''
    return pool[Math.floor(Math.random() * pool.length)]
  }

  private async run(messages: ChatMessage[], cb: NarratorCallbacks, speaker: string, opts: RunOptions): Promise<void> {
    this.cancel()
    const controller = new AbortController()
    this.abort = controller
    cb.onStart(speaker)
    let text = ''
    try {
      for await (const token of this.client.streamChat(messages, {
        signal: controller.signal,
        maxTokens: opts.maxTokens,
        temperature: opts.temperature,
      })) {
        if (controller.signal.aborted) break
        text += token
        cb.onToken(token)
      }
      if (!text.trim()) throw new LlmError('parse', 'The narrator returned an empty reply')
      cb.onDone(text.trim(), 'llm')
    } catch (err) {
      const kind = err instanceof LlmError ? err.kind : 'network'
      if (kind === 'aborted') {
        if (text.trim()) cb.onDone(text.trim(), 'llm')
        return
      }
      if (kind === 'network' || kind === 'timeout') this.setStatus('offline')
      else if (kind === 'unauthorized') this.setStatus('unauthorized')
      if (!text.trim()) {
        const line = opts.fallback()
        cb.onToken(line)
        cb.onDone(line, 'local')
      } else {
        cb.onDone(text.trim(), 'llm')
      }
      cb.onError?.(kind, opts.failureMessage)
    } finally {
      if (this.abort === controller) this.abort = null
    }
  }
}
