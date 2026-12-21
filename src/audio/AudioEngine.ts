import { AUDIO_ASSETS, isAudioAssetId } from './catalog'
import { clampVolume, effectiveMasterGain, panForStep, type AudioSettings } from './config'
import {
  CHIRP_VARIANTS,
  renderChirpBank,
  renderFootstep,
  renderLanding,
  renderLeafRustle,
  renderRoomTone,
  renderSquirrelChatter,
  renderWingFlutter,
} from './synth'
import type {
  AudioBedSpec,
  AudioDebugState,
  AudioEmitterSpec,
  AudioVec3,
  SurfaceKind,
  WorldAmbientAudio,
  WorldAudioEvent,
} from './types'

const SYNTH_SAMPLE_RATE = 44100

function toAudioBuffer(ctx: AudioContext, samples: Float32Array, sampleRate: number): AudioBuffer {
  const buffer = ctx.createBuffer(1, samples.length, sampleRate)
  buffer.getChannelData(0).set(samples)
  return buffer
}

interface BedEntry {
  spec: AudioBedSpec
  source: AudioBufferSourceNode
  gain: GainNode
}

interface EmitterEntry {
  spec: AudioEmitterSpec
  source: AudioBufferSourceNode
  gain: GainNode
  panner: PannerNode
}

/**
 * The only AudioContext in the app; created synchronously inside a user
 * gesture, and every node hangs off master so dispose() silences and closes in
 * one pass. Voices are scheduled Web Audio nodes (one-shots per sound), with
 * decoded CC0 loops under the beds and synthesised one-shots for everything
 * else.
 */
export class AudioEngine {
  private settings: AudioSettings
  private ducked = false
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private analyser: AnalyserNode | null = null
  private unlockPromise: Promise<void> | null = null
  private unavailable = false
  private initialLoaded = false
  private buffers = new Map<string, AudioBuffer>()
  private loading = new Set<string>()
  private failed = new Set<string>()
  private ambient: WorldAmbientAudio | null = null
  private beds = new Map<string, BedEntry>()
  private emitters = new Map<string, EmitterEntry>()
  private levelBytes = new Uint8Array(1024)
  private steps = 0

  constructor(settings: AudioSettings) {
    this.settings = { volume: clampVolume(settings.volume), muted: !!settings.muted }
  }

  get isUnlocked(): boolean {
    return this.ctx !== null
  }

  /** Creates the AudioContext in the current gesture and starts loading. */
  unlock(): Promise<void> {
    if (this.unlockPromise) return this.unlockPromise
    const w =
      typeof window !== 'undefined'
        ? (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext })
        : null
    const Ctor = w?.AudioContext ?? w?.webkitAudioContext
    if (!Ctor) {
      this.unavailable = true
      this.unlockPromise = Promise.resolve()
      return this.unlockPromise
    }
    this.unlockPromise = this.start(Ctor)
    return this.unlockPromise
  }

  private async start(Ctor: typeof AudioContext): Promise<void> {
    let ctx: AudioContext
    try {
      ctx = new Ctor()
    } catch {
      this.unavailable = true
      return
    }
    this.ctx = ctx
    const master = ctx.createGain()
    master.gain.value = effectiveMasterGain(this.settings.volume, this.settings.muted, this.ducked)
    const compressor = ctx.createDynamicsCompressor()
    compressor.threshold.value = -16
    compressor.knee.value = 18
    compressor.ratio.value = 4
    compressor.attack.value = 0.005
    compressor.release.value = 0.2
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    master.connect(compressor)
    compressor.connect(analyser)
    analyser.connect(ctx.destination)
    this.master = master
    this.analyser = analyser
    this.levelBytes = new Uint8Array(analyser.fftSize)

    this.buildSynthBuffers(ctx)
    // Resume inside the gesture's call stack.
    const resumed = ctx.resume().catch(() => undefined)
    this.reconcileAmbient()
    await resumed
    await Promise.allSettled((Object.keys(AUDIO_ASSETS) as string[]).map((id) => this.loadAsset(id)))
    this.initialLoaded = true
    this.reconcileAmbient()
  }

  private buildSynthBuffers(ctx: AudioContext): void {
    const sr = ctx.sampleRate || SYNTH_SAMPLE_RATE
    const chirps = renderChirpBank(sr)
    for (let i = 0; i < chirps.length; i++) this.buffers.set(`chirp-${i}`, toAudioBuffer(ctx, chirps[i], sr))
    this.buffers.set('step-dirt', toAudioBuffer(ctx, renderFootstep(sr, 11, 'dirt'), sr))
    this.buffers.set('step-grass', toAudioBuffer(ctx, renderFootstep(sr, 12, 'grass'), sr))
    this.buffers.set('landing-dirt', toAudioBuffer(ctx, renderLanding(sr, 21, 'dirt'), sr))
    this.buffers.set('landing-grass', toAudioBuffer(ctx, renderLanding(sr, 22, 'grass'), sr))
    this.buffers.set('flutter', toAudioBuffer(ctx, renderWingFlutter(sr, 31), sr))
    this.buffers.set('chatter', toAudioBuffer(ctx, renderSquirrelChatter(sr, 41), sr))
    this.buffers.set('rustle', toAudioBuffer(ctx, renderLeafRustle(sr, 51), sr))
    this.buffers.set('room-tone', toAudioBuffer(ctx, renderRoomTone(sr, 61), sr))
  }

  private async loadAsset(id: string): Promise<void> {
    const ctx = this.ctx
    if (!ctx || this.buffers.has(id) || this.loading.has(id) || this.failed.has(id)) return
    if (!isAudioAssetId(id)) {
      this.fail(id, `unknown audio asset "${id}"`)
      return
    }
    this.loading.add(id)
    try {
      const res = await fetch(AUDIO_ASSETS[id].url)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.arrayBuffer()
      const buffer = await ctx.decodeAudioData(data)
      this.buffers.set(id, buffer)
    } catch (err) {
      this.fail(id, err instanceof Error ? err.message : String(err))
    } finally {
      this.loading.delete(id)
    }
  }

  private fail(id: string, message: string): void {
    if (this.failed.has(id)) return
    this.failed.add(id)
    console.warn(`[audio] ${id}: ${message}`)
  }

  resume(): void {
    const ctx = this.ctx
    if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
  }

  suspend(): void {
    const ctx = this.ctx
    if (ctx && ctx.state === 'running') void ctx.suspend().catch(() => undefined)
  }

  applySettings(settings: AudioSettings): void {
    this.settings = { volume: clampVolume(settings.volume), muted: !!settings.muted }
    this.applyMasterGain()
  }

  setDucked(ducked: boolean): void {
    this.ducked = ducked
    this.applyMasterGain()
  }

  private applyMasterGain(): void {
    const { ctx, master } = this
    if (!ctx || !master) return
    const target = effectiveMasterGain(this.settings.volume, this.settings.muted, this.ducked)
    const now = ctx.currentTime
    master.gain.cancelScheduledValues(now)
    master.gain.setTargetAtTime(target, now, 0.03)
  }

  // ----------------------------------------------------------- listener

  /**
   * Call after the camera is synced each frame; AudioParams are moved with
   * setTargetAtTime rather than the deprecated setPosition() to avoid zipper
   * noise.
   */
  setListener(position: AudioVec3, forward: AudioVec3, up: AudioVec3): void {
    const ctx = this.ctx
    if (!ctx) return
    const l = ctx.listener as AudioListener & {
      positionX?: AudioParam
      positionY?: AudioParam
      positionZ?: AudioParam
      forwardX?: AudioParam
      forwardY?: AudioParam
      forwardZ?: AudioParam
      upX?: AudioParam
      upY?: AudioParam
      upZ?: AudioParam
      setPosition?: (x: number, y: number, z: number) => void
      setOrientation?: (x: number, y: number, z: number, ux: number, uy: number, uz: number) => void
    }
    const t = ctx.currentTime
    if (l.positionX && l.forwardX && l.upX) {
      l.positionX.setTargetAtTime(position.x, t, 0.02)
      l.positionY!.setTargetAtTime(position.y, t, 0.02)
      l.positionZ!.setTargetAtTime(position.z, t, 0.02)
      l.forwardX.setTargetAtTime(forward.x, t, 0.02)
      l.forwardY!.setTargetAtTime(forward.y, t, 0.02)
      l.forwardZ!.setTargetAtTime(forward.z, t, 0.02)
      l.upX.setTargetAtTime(up.x, t, 0.02)
      l.upY!.setTargetAtTime(up.y, t, 0.02)
      l.upZ!.setTargetAtTime(up.z, t, 0.02)
    } else {
      l.setPosition?.(position.x, position.y, position.z)
      l.setOrientation?.(forward.x, forward.y, forward.z, up.x, up.y, up.z)
    }
  }

  // ------------------------------------------------------------ ambient

  /**
   * World swaps fade the old beds and emitters before stopping them; a bed id
   * reused by the new world keeps its loop running.
   */
  setAmbient(spec: WorldAmbientAudio | null): void {
    this.ambient = spec
    this.reconcileAmbient()
  }

  private reconcileAmbient(): void {
    const ctx = this.ctx
    if (!ctx || !this.master) return
    const wantBeds = new Map((this.ambient?.beds ?? []).map((b) => [b.id, b]))
    const wantEmitters = new Map((this.ambient?.emitters ?? []).map((e) => [e.id, e]))

    for (const [id, entry] of [...this.beds]) {
      const spec = wantBeds.get(id)
      if (!spec || spec.asset !== entry.spec.asset) {
        this.stopBed(id)
        continue
      }
      if (spec.gain !== entry.spec.gain) entry.gain.gain.setTargetAtTime(spec.gain, ctx.currentTime, 0.3)
      entry.spec = spec
    }
    for (const [id, spec] of wantBeds) {
      if (this.beds.has(id)) continue
      const buffer = this.buffers.get(spec.asset)
      if (buffer) {
        this.startBed(ctx, spec, buffer)
      } else if (isAudioAssetId(spec.asset)) {
        void this.loadAsset(spec.asset).then(() => {
          if (this.buffers.has(spec.asset)) this.reconcileAmbient()
        })
      }
    }

    for (const [id, entry] of [...this.emitters]) {
      const spec = wantEmitters.get(id)
      if (!spec || spec.asset !== entry.spec.asset) {
        this.stopEmitter(id)
        continue
      }
      const panner = entry.panner
      if (panner.positionX) {
        panner.positionX.setTargetAtTime(spec.position.x, ctx.currentTime, 0.05)
        panner.positionY.setTargetAtTime(spec.position.y, ctx.currentTime, 0.05)
        panner.positionZ.setTargetAtTime(spec.position.z, ctx.currentTime, 0.05)
      } else {
        panner.setPosition(spec.position.x, spec.position.y, spec.position.z)
      }
      if (spec.gain !== entry.spec.gain) entry.gain.gain.setTargetAtTime(spec.gain, ctx.currentTime, 0.3)
      panner.refDistance = spec.refDistance
      panner.maxDistance = spec.maxDistance
      panner.rolloffFactor = spec.rolloffFactor ?? 1.1
      entry.spec = spec
    }
    for (const [id, spec] of wantEmitters) {
      if (this.emitters.has(id)) continue
      const buffer = this.buffers.get(spec.asset)
      if (buffer) {
        this.startEmitter(ctx, spec, buffer)
      } else if (isAudioAssetId(spec.asset)) {
        void this.loadAsset(spec.asset).then(() => {
          if (this.buffers.has(spec.asset)) this.reconcileAmbient()
        })
      }
    }
  }

  private startBed(ctx: AudioContext, spec: AudioBedSpec, buffer: AudioBuffer): void {
    if (!this.master) return
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true
    const gain = ctx.createGain()
    const now = ctx.currentTime
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(spec.gain, now + 0.8)
    source.connect(gain)
    gain.connect(this.master)
    source.start(now)
    this.beds.set(spec.id, { spec, source, gain })
  }

  private stopBed(id: string): void {
    const entry = this.beds.get(id)
    if (!entry) return
    this.beds.delete(id)
    const ctx = this.ctx
    if (!ctx) return
    const now = ctx.currentTime
    try {
      entry.gain.gain.cancelScheduledValues(now)
      entry.gain.gain.setTargetAtTime(0, now, 0.25)
      entry.source.stop(now + 0.9)
    } catch {
      // already stopped or context closing
    }
    entry.source.onended = () => {
      try {
        entry.source.disconnect()
        entry.gain.disconnect()
      } catch {
        // already disconnected
      }
    }
  }

  private startEmitter(ctx: AudioContext, spec: AudioEmitterSpec, buffer: AudioBuffer): void {
    if (!this.master) return
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true
    const gain = ctx.createGain()
    const panner = ctx.createPanner()
    panner.panningModel = 'HRTF'
    panner.distanceModel = 'inverse'
    panner.refDistance = spec.refDistance
    panner.maxDistance = spec.maxDistance
    panner.rolloffFactor = spec.rolloffFactor ?? 1.1
    if (panner.positionX) {
      panner.positionX.value = spec.position.x
      panner.positionY.value = spec.position.y
      panner.positionZ.value = spec.position.z
    } else {
      panner.setPosition(spec.position.x, spec.position.y, spec.position.z)
    }
    const now = ctx.currentTime
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(spec.gain, now + 0.8)
    source.connect(gain)
    gain.connect(panner)
    panner.connect(this.master)
    source.start(now)
    this.emitters.set(spec.id, { spec, source, gain, panner })
  }

  private stopEmitter(id: string): void {
    const entry = this.emitters.get(id)
    if (!entry) return
    this.emitters.delete(id)
    const ctx = this.ctx
    if (!ctx) return
    const now = ctx.currentTime
    try {
      entry.gain.gain.cancelScheduledValues(now)
      entry.gain.gain.setTargetAtTime(0, now, 0.25)
      entry.source.stop(now + 0.9)
    } catch {
      // already stopped or context closing
    }
    entry.source.onended = () => {
      try {
        entry.source.disconnect()
        entry.gain.disconnect()
        entry.panner.disconnect()
      } catch {
        // already disconnected
      }
    }
  }

  // ------------------------------------------------------------- one-shots

  handleEvent(event: WorldAudioEvent): void {
    switch (event.type) {
      case 'chirp': {
        const variant = ((Math.round(event.variant) % CHIRP_VARIANTS) + CHIRP_VARIANTS) % CHIRP_VARIANTS
        this.playPositional(`chirp-${variant}`, event.position, event.gain ?? 0.5, 5, 70, 1.3, event.rate ?? 1)
        break
      }
      case 'flutter':
        this.playPositional('flutter', event.position, event.gain ?? 0.55, 8, 60, 1.4)
        break
      case 'chatter':
        this.playPositional('chatter', event.position, event.gain ?? 0.55, 5, 45, 1.5)
        break
      case 'rustle':
        this.playPositional('rustle', event.position, event.gain ?? 0.45, 4, 40, 1.5)
        break
    }
  }

  private playPositional(
    key: string,
    position: AudioVec3,
    gainValue: number,
    refDistance: number,
    maxDistance: number,
    rolloff: number,
    rate = 1,
  ): void {
    const ctx = this.ctx
    const master = this.master
    if (!ctx || !master) return
    const buffer = this.buffers.get(key)
    if (!buffer) return
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = rate
    const gain = ctx.createGain()
    gain.gain.value = gainValue
    const panner = ctx.createPanner()
    panner.panningModel = 'HRTF'
    panner.distanceModel = 'inverse'
    panner.refDistance = refDistance
    panner.maxDistance = maxDistance
    panner.rolloffFactor = rolloff
    if (panner.positionX) {
      panner.positionX.value = position.x
      panner.positionY.value = position.y
      panner.positionZ.value = position.z
    } else {
      panner.setPosition(position.x, position.y, position.z)
    }
    source.connect(gain)
    gain.connect(panner)
    panner.connect(master)
    source.onended = () => {
      try {
        source.disconnect()
        gain.disconnect()
        panner.disconnect()
      } catch {
        // already disconnected
      }
    }
    source.start()
  }

  playFootstep(surface: SurfaceKind, speed: number, crouched: boolean): void {
    const ctx = this.ctx
    const master = this.master
    if (!ctx || !master) return
    const buffer = this.buffers.get(`step-${surface}`)
    if (!buffer) return
    const stepIndex = this.steps++
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = 0.93 + (((stepIndex * 37) % 13) / 13) * 0.14
    const gain = ctx.createGain()
    const level = crouched ? 0.25 : speed > 4.5 ? 0.55 : 0.4
    gain.gain.value = level * (0.92 + (((stepIndex * 17) % 7) / 7) * 0.16)
    const pan = ctx.createStereoPanner()
    pan.pan.value = panForStep(stepIndex)
    source.connect(gain)
    gain.connect(pan)
    pan.connect(master)
    source.onended = () => {
      try {
        source.disconnect()
        gain.disconnect()
        pan.disconnect()
      } catch {
        // already disconnected
      }
    }
    source.start()
  }

  playLanding(surface: SurfaceKind, impact: number): void {
    const ctx = this.ctx
    const master = this.master
    if (!ctx || !master) return
    const buffer = this.buffers.get(`landing-${surface}`)
    if (!buffer) return
    const source = ctx.createBufferSource()
    source.buffer = buffer
    const gain = ctx.createGain()
    gain.gain.value = Math.min(0.9, Math.max(0.3, 0.35 + impact * 0.45))
    source.connect(gain)
    gain.connect(master)
    source.onended = () => {
      try {
        source.disconnect()
        gain.disconnect()
      } catch {
        // already disconnected
      }
    }
    source.start()
  }

  // --------------------------------------------------------------- debug

  getLevel(): number {
    const analyser = this.analyser
    const ctx = this.ctx
    if (!analyser || !ctx || ctx.state !== 'running') return 0
    if (this.levelBytes.length !== analyser.fftSize) this.levelBytes = new Uint8Array(analyser.fftSize)
    analyser.getByteTimeDomainData(this.levelBytes)
    let sum = 0
    for (let i = 0; i < this.levelBytes.length; i++) {
      const v = (this.levelBytes[i] - 128) / 128
      sum += v * v
    }
    return Math.sqrt(sum / this.levelBytes.length)
  }

  getDebugState(): AudioDebugState {
    const ctx = this.ctx
    const context: AudioDebugState['context'] =
      this.unavailable || !ctx ? 'unavailable' : ctx.state === 'running' ? 'running' : ctx.state === 'suspended' ? 'suspended' : 'closed'
    return {
      context,
      unlocked: !!ctx,
      muted: this.settings.muted,
      volume: this.settings.volume,
      masterGain: effectiveMasterGain(this.settings.volume, this.settings.muted, this.ducked),
      ducked: this.ducked,
      beds: [...this.beds.keys()],
      emitters: [...this.emitters.keys()],
      ready: !!ctx && this.initialLoaded && this.loading.size === 0,
      failedAssets: [...this.failed],
      level: this.getLevel(),
      steps: this.steps,
    }
  }

  dispose(): void {
    for (const id of [...this.beds.keys()]) this.stopBed(id)
    for (const id of [...this.emitters.keys()]) this.stopEmitter(id)
    const ctx = this.ctx
    this.ctx = null
    this.master = null
    this.analyser = null
    this.unlockPromise = null
    this.initialLoaded = false
    this.buffers.clear()
    this.loading.clear()
    this.ambient = null
    if (ctx) void ctx.close().catch(() => undefined)
  }
}
