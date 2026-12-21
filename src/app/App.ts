import * as THREE from 'three'
import { AssetStore } from '../core/Assets'
import { PostFX } from '../core/PostFX'
import {
  QUALITY_PRESETS,
  QUALITY_STORAGE_KEY,
  detectPreset,
  isQualityPreset,
  nextPreset,
  type QualityPreset,
  type QualitySettings,
} from '../core/Quality'
import { Input } from '../controls/Input'
import { PLAYER, applyLook, createPlayerState, stepPlayer, type MoveEnv, type PlayerState } from '../controls/controllerMath'
import { LlmClient, type ChatMessage } from '../llm/LlmClient'
import { Narrator, type NarratorCallbacks, type NarratorStatus } from '../llm/Narrator'
import { loadLlmConfig, saveLlmConfig } from '../llm/config'
import type { WorldBrief } from '../llm/prompts'
import { AudioEngine } from '../audio/AudioEngine'
import {
  clampVolume,
  loadAudioSettings,
  saveAudioSettings,
  strideForSpeed,
  type AudioSettings,
} from '../audio/config'
import type { AudioDebugState, PlayerSnapshot } from '../audio/types'
import type { FaunaState } from '../world/World'
import { UILayer } from '../ui/UILayer'
import { nearbyLandmarks, resolveLookTarget } from '../world/landmarks'
import { createPineClearingWorld } from '../world/pineClearing'
import { createSplatRoomWorld, type SplatRoomWorld } from '../world/splatRoom'
import type { World, WorldId } from '../world/World'

type AppState = 'loading' | 'playing' | 'paused'

interface Stats {
  fps: number
  frameMs: number
  draws: number
  triangles: number
}

export interface AppDebugBridge {
  isReady(): boolean
  getState(): string
  getWorldId(): string | null
  getQuality(): QualityPreset
  getPlayer(): { x: number; y: number; z: number; yaw: number; pitch: number; eyeY: number; onGround: boolean }
  getCamera(): { x: number; y: number; z: number }
  getStats(): Stats
  getNarratorStatus(): NarratorStatus
  getCaption(): string
  getLastError(): string | null
  getSplatInfo(): { numSplats: number; source: string; boundsRadius: number; box: { min: number[]; max: number[] } } | null
  isLocked(): boolean
  sampleGround(x: number, z: number): number | null
  switchWorld(id: WorldId): Promise<void>
  setQuality(preset: QualityPreset): void
  guide(): void
  flavor(): void
  sendChat(text: string): void
  isChatOpen(): boolean
  getAudioState(): AudioDebugState
  getFaunaState(): FaunaState | null
  /** Test helper: move the player to an XZ position and look angles. */
  setPose(pose: { x?: number; z?: number; y?: number; yaw?: number; pitch?: number }): void
}

const WORLD_TITLES: Record<WorldId, string> = { clearing: 'Pine Hollow', splat: 'Painted Room' }
const UP = { x: 0, y: 1, z: 0 }

export class App {
  private readonly canvas: HTMLCanvasElement
  private readonly ui: UILayer
  private readonly renderer: THREE.WebGLRenderer
  private readonly camera: THREE.PerspectiveCamera
  private readonly postfx: PostFX
  private readonly assets = new AssetStore()
  private readonly input: Input
  private readonly client: LlmClient
  private readonly narrator: Narrator

  private world: World | null = null
  private worldId: WorldId | null = null
  private pendingWorldId: WorldId = 'clearing'
  private player: PlayerState | null = null
  private moveEnv: MoveEnv | null = null
  private state: AppState = 'loading'
  private quality: QualitySettings
  private loadToken = 0
  private lastError: string | null = null

  private time = 0
  private lastFrame = 0
  private frames = 0
  private statsWindow = 0
  private stats: Stats = { fps: 0, frameMs: 0, draws: 0, triangles: 0 }
  private debugVisible = false
  private debugTimer = 0

  private speaking = false
  private chatHistory: ChatMessage[] = []
  private ambientTimer = 0
  private readonly reducedMotion: boolean
  private readonly lookScratch = new THREE.Vector3()

  private readonly audio: AudioEngine
  private audioSettings: AudioSettings
  private readonly listenerForward = new THREE.Vector3()
  private readonly playerSnapshot: PlayerSnapshot = { x: 0, y: 0, z: 0, vx: 0, vz: 0, speed: 0, crouched: false, onGround: true }
  private stepAccumulator = 0
  private lastFootX = 0
  private lastFootZ = 0
  private wasGrounded = true
  private prevVy = 0

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.ui = new UILayer()
    this.reducedMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    this.audioSettings = loadAudioSettings({ search: window.location.search, storage: window.localStorage })
    this.audio = new AudioEngine(this.audioSettings)

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    })
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.0
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.setClearColor(0x0c0e11, 1)
    // info is accumulated across every pass of a frame so the debug overlay can
    // report real per-frame draw call and triangle totals; reset() runs per frame.
    this.renderer.info.autoReset = false

    this.camera = new THREE.PerspectiveCamera(68, window.innerWidth / Math.max(1, window.innerHeight), 0.08, 700)
    this.camera.rotation.order = 'YXZ'

    this.postfx = new PostFX(this.renderer)
    this.input = new Input(canvas)

    const llmConfig = loadLlmConfig({
      search: window.location.search,
      storage: window.localStorage,
      isDev: import.meta.env.DEV,
      envBaseUrl: import.meta.env.VITE_LLM_BASE_URL,
      envModel: import.meta.env.VITE_LLM_MODEL,
    })
    this.client = new LlmClient(llmConfig)
    this.narrator = new Narrator(this.client, { autoFlavorCooldownMs: 20000 })

    this.quality = this.loadQuality()
  }

  async init(): Promise<void> {
    this.wireUi()
    this.wireInput()
    window.addEventListener('resize', () => this.handleResize())
    document.addEventListener('visibilitychange', () => {
      this.lastFrame = 0
      if (document.hidden) this.audio.suspend()
      else if (this.state === 'playing') this.audio.resume()
    })

    this.ui.menu.settings.setValues({
      baseUrl: this.client.url,
      model: this.client.configuredModel,
      apiKey: this.currentApiKey(),
    })
    this.syncAudioUi()

    // Load the first world and probe the narrator in parallel.
    void this.narrator.probe().then((status) => this.onNarratorStatus(status))
    void this.loadWorld('clearing', { autoEnter: false })

    this.lastFrame = performance.now()
    const loop = (now: number): void => {
      window.requestAnimationFrame(loop)
      this.frame(now)
    }
    window.requestAnimationFrame(loop)
    this.exposeDebugBridge()
  }

  // ---------------------------------------------------------------- UI wiring

  private wireUi(): void {
    const ui = this.ui

    ui.loading.onSelectWorld = (id) => {
      this.pendingWorldId = id
      ui.loading.setSelectedWorld(id)
      void this.loadWorld(id, { autoEnter: false })
    }
    ui.loading.onStart = () => this.startFromLoading()
    ui.loading.onOpenSettings = () => {
      ui.loading.hide()
      ui.menu.setWorld(this.pendingWorldId)
      ui.menu.setQuality(this.quality.preset)
      ui.menu.show()
    }

    ui.hud.onQualityChange = (preset) => this.setQuality(preset)
    ui.hud.onOpenChat = () => this.toggleChat(true)
    ui.hud.onOpenMenu = () => this.pause()
    ui.hud.onAudioToggle = () => this.toggleAudioMute()
    ui.menu.onAudioVolume = (volume) => this.setAudioVolume(volume)
    ui.menu.onAudioMute = () => this.toggleAudioMute()

    ui.chat.onOpen = () => {
      this.input.enabled = false
      this.input.exitLock()
    }
    ui.chat.onClose = () => {
      this.input.enabled = this.state === 'playing'
      ui.hud.scheduleHintFade(6000)
    }
    ui.chat.onSend = (text) => void this.sendChat(text)

    ui.menu.onResume = () => this.resume()
    ui.menu.onResetPov = () => {
      this.spawnPlayer()
      this.resume()
    }
    ui.menu.onSelectWorld = (id) => {
      if (id === this.worldId && this.world) {
        this.resume()
        return
      }
      this.pendingWorldId = id
      ui.menu.hide()
      this.state = 'loading'
      this.input.enabled = false
      ui.loading.show()
      ui.loading.setSelectedWorld(id)
      void this.loadWorld(id, { autoEnter: true })
    }
    ui.menu.onQuality = (preset) => this.setQuality(preset)

    ui.menu.settings.onSave = (values) => {
      const baseUrl = values.baseUrl || this.client.url
      saveLlmConfig(window.localStorage, { baseUrl, model: values.model, apiKey: values.apiKey })
      void this.narrator.configure(baseUrl, values.model, values.apiKey).then((status) => {
        this.onNarratorStatus(status)
        ui.menu.settings.setValues({ baseUrl: this.client.url, model: this.client.configuredModel, apiKey: values.apiKey })
      })
    }
    ui.menu.settings.onTest = async (values) => {
      const probeClient = new LlmClient({ baseUrl: values.baseUrl || this.client.url, model: values.model, apiKey: values.apiKey })
      const res = await probeClient.probe(2500)
      if (res.ok) return `Connected. Models: ${res.models.slice(0, 3).join(', ') || 'none listed'}`
      switch (res.error) {
        case 'unauthorized':
          return 'Unauthorized: check the API key'
        case 'timeout':
          return 'Timed out waiting for the endpoint'
        default:
          return 'Unreachable (is the endpoint running?)'
      }
    }
  }

  private wireInput(): void {
    this.input.onLockChange = (locked) => {
      if (!locked) {
        if (this.state === 'playing' && !this.ui.chat.isOpen()) this.pause()
      } else if (this.state === 'paused' && this.ui.menu.visible) {
        this.ui.menu.hide()
        this.enterPlaying()
      }
    }

    this.canvas.addEventListener('click', () => {
      if (this.state === 'playing' && !this.input.isLocked && !this.ui.chat.isOpen()) {
        // Pointer-lock fallback: also a user gesture that can unlock audio.
        void this.audio.unlock()
        void this.input.requestLock()
      }
    })

    window.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement | null
      const typing = !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (e.code === 'Escape') {
        if (this.ui.chat.isOpen()) {
          this.ui.chat.close()
        } else if (this.ui.menu.visible) {
          this.onMenuDismissed()
        } else if (this.state === 'playing') {
          this.pause()
        }
        return
      }
      if (typing) return
      if (e.code === 'Backquote') {
        this.debugVisible = !this.debugVisible
        if (!this.debugVisible) this.ui.hud.setDebug(null)
        return
      }
      if (this.state !== 'playing' || !this.world) return
      switch (e.code) {
        case 'KeyT':
          e.preventDefault()
          this.toggleChat(!this.ui.chat.isOpen())
          break
        case 'KeyG':
          this.guide()
          break
        case 'KeyF':
          this.flavor(false)
          break
        case 'KeyQ':
          this.setQuality(nextPreset(this.quality.preset))
          break
        case 'KeyM':
          this.toggleAudioMute()
          break
        default:
          break
      }
    })
  }

  // ------------------------------------------------------------------ audio

  private syncAudioUi(): void {
    const state = { muted: this.audioSettings.muted, volume: this.audioSettings.volume }
    this.ui.hud.setAudio(state)
    this.ui.menu.setAudio(state)
  }

  private updateAudioSettings(next: AudioSettings): void {
    this.audioSettings = { volume: clampVolume(next.volume), muted: !!next.muted }
    saveAudioSettings(window.localStorage, this.audioSettings)
    this.audio.applySettings(this.audioSettings)
    this.syncAudioUi()
  }

  private toggleAudioMute(): void {
    this.updateAudioSettings({ ...this.audioSettings, muted: !this.audioSettings.muted })
    this.ui.hud.toast(this.audioSettings.muted ? 'Sound muted' : 'Sound on', 1600)
  }

  private setAudioVolume(volume: number): void {
    this.updateAudioSettings({ ...this.audioSettings, volume })
  }

  private onMenuDismissed(): void {
    this.ui.menu.hide()
    if (this.state === 'paused') this.resume()
    else if (this.state === 'loading') this.ui.loading.show()
  }

  // ----------------------------------------------------------------- quality

  private loadQuality(): QualitySettings {
    try {
      const stored = window.localStorage.getItem(QUALITY_STORAGE_KEY)
      if (isQualityPreset(stored)) return QUALITY_PRESETS[stored]
    } catch {
      // storage unavailable
    }
    const preset = detectPreset({
      hardwareConcurrency: navigator.hardwareConcurrency,
      devicePixelRatio: window.devicePixelRatio,
      coarsePointer: typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches,
      reducedMotion: this.reducedMotion,
    })
    return QUALITY_PRESETS[preset]
  }

  setQuality(preset: QualityPreset): void {
    this.quality = QUALITY_PRESETS[preset]
    try {
      window.localStorage.setItem(QUALITY_STORAGE_KEY, preset)
    } catch {
      // ignore
    }
    this.ui.hud.setQuality(preset)
    this.ui.menu.setQuality(preset)
    this.applyQuality()
    this.ui.hud.toast(`Quality: ${preset}`)
  }

  private applyQuality(): void {
    this.applyResolution()
    if (this.world) {
      this.world.setQuality(this.quality)
      this.configurePost()
    }
  }

  private pixelRatio(): number {
    const dpr = Math.min(window.devicePixelRatio || 1, this.quality.pixelRatioCap)
    return Math.max(0.5, dpr * this.quality.resolutionScale)
  }

  private applyResolution(): void {
    const w = Math.max(1, window.innerWidth)
    const h = Math.max(1, window.innerHeight)
    const pr = this.pixelRatio()
    this.renderer.setPixelRatio(pr)
    this.renderer.setSize(w, h, false)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    this.postfx.setSize(w, h, pr)
    this.world?.setPixelRatio?.(pr)
  }

  private handleResize(): void {
    this.applyResolution()
  }

  private configurePost(): void {
    if (!this.world) return
    const isMesh = this.world.kind === 'mesh'
    this.renderer.toneMappingExposure = isMesh ? 1.0 : 0.88
    this.postfx.configure({
      kind: this.world.kind,
      scene: this.world.scene,
      camera: this.camera,
      quality: this.quality,
      godRays: this.world.getGodRays() ?? undefined,
    })
  }

  // ------------------------------------------------------------------ worlds

  private async loadWorld(id: WorldId, opts: { autoEnter: boolean }): Promise<void> {
    const token = ++this.loadToken
    this.pendingWorldId = id
    document.body.dataset.ready = 'false'
    document.body.dataset.state = 'loading'
    this.ui.loading.setSelectedWorld(id)
    this.ui.loading.setProgress(0, id === 'clearing' ? 'Preparing the clearing...' : 'Looking for the capture...')
    this.lastError = null

    const onProgress = (fraction: number, label: string): void => {
      if (token !== this.loadToken) return
      this.ui.loading.setProgress(fraction, label)
    }
    try {
      const ctx = {
        renderer: this.renderer,
        camera: this.camera,
        assets: this.assets,
        quality: this.quality,
        onProgress,
      }
      const world: World = id === 'clearing' ? await createPineClearingWorld(ctx) : await createSplatRoomWorld(ctx)
      if (token !== this.loadToken) {
        world.dispose()
        return
      }
      this.adoptWorld(world)
      this.ui.loading.setProgress(1, 'Ready')
      this.ui.loading.setReady(true, id === 'clearing' ? 'Ready. Click to enter the clearing.' : 'Ready. Click to enter the capture.')
      if (opts.autoEnter) this.startFromLoading()
    } catch (err) {
      if (token !== this.loadToken) return
      const message = err instanceof Error ? err.message : String(err)
      this.lastError = message
      console.error(`[world:${id}] load failed`, err)
      this.ui.loading.setProgress(0, '')
      this.ui.loading.setReady(false, `Could not load ${WORLD_TITLES[id]}: ${message}`)
    }
  }

  private adoptWorld(world: World): void {
    if (this.world) {
      this.world.dispose()
      this.world = null
    }
    this.world = world
    this.worldId = world.id
    this.ui.hud.setWorld(world.title)
    this.ui.menu.setWorld(world.id)
    this.ui.loading.setSelectedWorld(world.id)
    this.ui.hud.setQuality(this.quality.preset)
    this.ui.menu.setQuality(this.quality.preset)
    this.chatHistory = []
    this.narrator.resetAmbientMemory()
    this.applyResolution()
    this.configurePost()
    this.audio.setAmbient(world.getAmbientAudio?.() ?? null)
    this.spawnPlayer()
    document.body.dataset.world = world.id
    document.body.dataset.ready = 'true'
  }

  private spawnPlayer(): void {
    if (!this.world) return
    const s = this.world.spawn
    const player = createPlayerState(s.x, s.y, s.z, s.yaw)
    player.pitch = s.pitch
    player.eyeHeight = PLAYER.eyeStand
    this.player = player
    this.moveEnv = {
      mode: this.world.moveMode,
      heightAt: this.world.heightAt,
      colliders: this.world.colliders,
      boundsCenter: this.world.boundsCenter,
      boundsRadius: this.world.boundsRadius,
      boundsCenterY: this.world.boundsCenterY,
    }
    this.stepAccumulator = 0
    this.lastFootX = s.x
    this.lastFootZ = s.z
    this.wasGrounded = true
    this.prevVy = 0
    this.syncCamera(0)
  }

  // ---------------------------------------------------------- state machine

  private startFromLoading(): void {
    if (!this.world) return
    // Still inside the button's gesture: create and resume the AudioContext here.
    void this.audio.unlock()
    this.ui.loading.hide()
    this.enterPlaying()
    void this.input.requestLock()
  }

  private enterPlaying(): void {
    if (!this.world) return
    this.state = 'playing'
    this.ui.menu.hide()
    this.ui.hud.show()
    this.ui.hud.scheduleHintFade(14000)
    this.input.enabled = !this.ui.chat.isOpen()
    this.input.clear()
    this.audio.setDucked(false)
    this.audio.resume()
    document.body.dataset.state = 'playing'
  }

  private pause(): void {
    if (this.state !== 'playing') return
    this.state = 'paused'
    this.input.enabled = false
    this.input.exitLock()
    // Duck (not suspend) so the menu's volume slider still gives feedback.
    this.audio.setDucked(true)
    this.ui.menu.setWorld(this.worldId ?? this.pendingWorldId)
    this.ui.menu.setQuality(this.quality.preset)
    this.ui.menu.show()
    document.body.dataset.state = 'paused'
  }

  private resume(): void {
    this.ui.menu.hide()
    // Opened from the loading screen while the first world is still loading:
    // go back to the loading screen instead of entering an empty world.
    if (this.state === 'loading' && !this.world) {
      this.ui.loading.show()
      return
    }
    this.ui.loading.hide()
    void this.audio.unlock()
    this.enterPlaying()
    void this.input.requestLock()
  }

  private toggleChat(open: boolean): void {
    if (open) {
      if (this.state !== 'playing') return
      this.ui.chat.open()
    } else {
      this.ui.chat.close()
    }
  }

  // ---------------------------------------------------------------- narrator

  private currentApiKey(): string {
    try {
      const raw = window.localStorage.getItem('pine-hollow.llm')
      if (raw) return (JSON.parse(raw) as { apiKey?: string }).apiKey ?? ''
    } catch {
      // ignore
    }
    return ''
  }

  private onNarratorStatus(status: NarratorStatus): void {
    const model = this.client.configuredModel
    this.ui.hud.setNarratorStatus(status, status === 'connected' ? `Narrator: connected${model ? ` (${model})` : ''}` : undefined)
    const detail: Record<NarratorStatus, string> = {
      unknown: 'Not checked',
      checking: 'Checking...',
      connected: `Connected${this.client.configuredModel ? ` (${this.client.configuredModel})` : ''}`,
      offline: 'Offline (using curated lines)',
      unauthorized: 'Unauthorized: check the API key',
    }
    this.ui.menu.settings.setStatus(detail[status])
    const modelInput = document.querySelector<HTMLInputElement>('#llm-model')
    if (modelInput && !modelInput.value && status === 'connected' && this.client.configuredModel) {
      modelInput.placeholder = this.client.configuredModel
    }
  }

  private captionCallbacks(speaker: string, onDone?: (text: string, source: string) => void): NarratorCallbacks {
    const caption = this.ui.hud.caption
    this.speaking = true
    return {
      onStart: (sp) => {
        caption.start(sp || speaker)
      },
      onToken: (token) => caption.append(token),
      onDone: (text, source) => {
        this.speaking = false
        caption.finish(9000)
        onDone?.(text, source)
      },
      onError: () => {
        this.speaking = false
      },
    }
  }

  private currentBrief(targetName: string | null): { brief: WorldBrief; ambient: string[] } {
    const world = this.world!
    const p = this.player!
    const nearby = nearbyLandmarks(p.position.x, p.position.z, world.landmarks, 9).map((l) => l.name)
    const location = targetName
      ? `at ${targetName}`
      : nearby.length > 0
        ? `near ${nearby[0]}`
        : world.kind === 'splat'
          ? 'drifting inside the captured room'
          : 'in the open clearing'
    return { brief: world.getWorldBrief(location, nearby), ambient: world.getAmbientLines() }
  }

  private lookTarget(): ReturnType<typeof resolveLookTarget> {
    const world = this.world
    if (!world || world.landmarks.length === 0) return null
    this.camera.getWorldDirection(this.lookScratch)
    return resolveLookTarget(
      { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z },
      { x: this.lookScratch.x, y: this.lookScratch.y, z: this.lookScratch.z },
      world.landmarks,
      world.heightAt,
    )
  }

  guide(): void {
    if (this.state !== 'playing' || !this.world) return
    const target = this.lookTarget()
    const { brief, ambient } = this.currentBrief(target?.name ?? null)
    void this.narrator.guide(brief, target, ambient, this.captionCallbacks('Narrator'))
  }

  flavor(auto: boolean): void {
    if (!this.world) return
    const target = this.lookTarget()
    const { brief, ambient } = this.currentBrief(target?.name ?? null)
    if (!auto) this.speaking = true
    const zoneId = target?.id ?? 'open'
    void this.narrator
      .flavor(brief, ambient, zoneId, this.captionCallbacks('Ambient'), { auto })
      .then((started) => {
        if (!started && !auto) {
          this.speaking = false
          this.ui.hud.toast('The narrator is still settling.')
        }
      })
  }

  private async sendChat(text: string): Promise<void> {
    if (!this.world) return
    const { brief } = this.currentBrief(this.lookTarget()?.name ?? null)
    const history = this.chatHistory.slice()
    this.chatHistory.push({ role: 'user', content: text })
    const bubble = this.ui.chat.startAssistant()
    this.speaking = true
    let text_ = ''
    await this.narrator.chat(brief, history, text, {
      onStart: () => undefined,
      onToken: (token) => {
        text_ += token
        bubble.append(token)
      },
      onDone: (final) => {
        this.speaking = false
        bubble.finish()
        const reply = (final || text_).trim()
        if (reply) this.chatHistory.push({ role: 'assistant', content: reply })
        this.chatHistory = this.chatHistory.slice(-12)
      },
      onError: () => {
        this.speaking = false
      },
    })
  }

  // -------------------------------------------------------------------- loop

  private syncCamera(dt: number): void {
    const p = this.player
    if (!p) return
    let bob = 0
    if (!this.reducedMotion && this.world?.moveMode === 'walk') {
      bob = Math.sin(p.bobPhase * 2) * 0.028 * p.bobAmount
    }
    this.camera.position.set(p.position.x, p.position.y + p.eyeHeight + bob, p.position.z)
    this.camera.rotation.set(p.pitch, p.yaw, 0, 'YXZ')
    void dt
  }

  private frame(now: number): void {
    const rawDt = this.lastFrame === 0 ? 0 : (now - this.lastFrame) / 1000
    this.lastFrame = now
    const dt = Math.min(Math.max(rawDt, 0), 0.1)

    if (this.state === 'playing' && this.player && this.world && this.moveEnv) {
      this.time += dt
      const look = this.input.consumeLook()
      if (look.dx !== 0 || look.dy !== 0) applyLook(this.player, look.dx, look.dy)
      const move = this.input.poll()
      this.prevVy = this.player.velocity.y
      stepPlayer(this.player, move, dt, this.moveEnv)
      // Audio events are drained after world.update and before rendering;
      // footsteps derive from distance travelled, not wall time, so sliding
      // against a collider stays silent.
      this.updateFootsteps()
      this.syncCamera(dt)
      this.maybeAmbient(dt)
    } else {
      // Drain input so keys pressed during menus do not leak into movement.
      this.input.consumeLook()
      this.input.poll()
    }

    this.renderer.info.reset()
    if (this.world) {
      const p = this.player
      if (p) {
        const snap = this.playerSnapshot
        snap.x = p.position.x
        snap.y = p.position.y
        snap.z = p.position.z
        snap.vx = p.velocity.x
        snap.vz = p.velocity.z
        snap.speed = Math.hypot(p.velocity.x, p.velocity.z)
        snap.crouched = p.crouching
        snap.onGround = p.onGround
      }
      this.world.update(this.state === 'playing' ? dt : Math.min(dt, 0.033), this.time, this.camera, this.playerSnapshot)
      this.syncAudio()
      this.postfx.render(this.time, dt)
    }

    this.updateStats(rawDt, now)
  }

  private updateFootsteps(): void {
    const p = this.player
    const world = this.world
    if (!p || !world || world.moveMode !== 'walk') return
    if (!p.onGround) {
      this.stepAccumulator = 0
      this.lastFootX = p.position.x
      this.lastFootZ = p.position.z
      this.wasGrounded = false
      return
    }
    const dx = p.position.x - this.lastFootX
    const dz = p.position.z - this.lastFootZ
    this.lastFootX = p.position.x
    this.lastFootZ = p.position.z
    if (!this.wasGrounded) {
      this.wasGrounded = true
      const impact = Math.min(1, Math.max(0.2, -this.prevVy / 8))
      this.audio.playLanding(world.surfaceAt?.(p.position.x, p.position.z) ?? 'grass', impact)
      this.stepAccumulator = 0
      return
    }
    const dist = Math.hypot(dx, dz)
    if (dist > 2) {
      // Teleport (setPose / respawn): no footfall for the jump.
      this.stepAccumulator = 0
      return
    }
    if (dist <= 0) return
    const speed = Math.hypot(p.velocity.x, p.velocity.z)
    this.stepAccumulator += dist
    const stride = strideForSpeed(speed, p.crouching)
    if (this.stepAccumulator >= stride) {
      this.stepAccumulator -= stride
      this.audio.playFootstep(world.surfaceAt?.(p.position.x, p.position.z) ?? 'grass', speed, p.crouching)
    }
  }

  private syncAudio(): void {
    const cam = this.camera
    cam.getWorldDirection(this.listenerForward)
    this.audio.setListener(cam.position, this.listenerForward, UP)
    if (this.world?.drainAudioEvents) {
      for (const event of this.world.drainAudioEvents()) this.audio.handleEvent(event)
    }
  }

  private maybeAmbient(dt: number): void {
    this.ambientTimer += dt
    if (this.ambientTimer < 1.2) return
    this.ambientTimer = 0
    if (this.speaking || this.ui.hud.caption.visible || this.ui.chat.isOpen()) return
    const target = this.lookTarget()
    if (!target) return
    this.flavor(true)
  }

  private updateStats(rawDt: number, now: number): void {
    this.frames++
    this.statsWindow += rawDt
    if (this.statsWindow >= 0.5) {
      const fps = this.frames / this.statsWindow
      this.stats = {
        fps: Math.round(fps * 10) / 10,
        frameMs: Math.round((this.statsWindow / this.frames) * 10000) / 10,
        draws: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
      }
      this.frames = 0
      this.statsWindow = 0
      document.body.dataset.fps = String(this.stats.fps)
    }
    if (this.debugVisible && now - this.debugTimer > 250) {
      this.debugTimer = now
      const p = this.player
      this.ui.hud.setDebug(
        [
          `fps ${this.stats.fps}  frame ${this.stats.frameMs} ms`,
          `draws ${this.stats.draws}  tris ${this.stats.triangles.toLocaleString()}`,
          `quality ${this.quality.preset}  world ${this.worldId ?? '-'}  state ${this.state}`,
          p ? `pos ${p.position.x.toFixed(1)} ${p.position.y.toFixed(2)} ${p.position.z.toFixed(1)}  ground ${p.onGround}` : 'pos -',
        ].join('\n'),
      )
    }
  }

  // ----------------------------------------------------------- debug bridge

  private exposeDebugBridge(): void {
    const bridge: AppDebugBridge = {
      isReady: () => this.world !== null && this.state !== 'loading',
      getState: () => this.state,
      getWorldId: () => this.worldId,
      getQuality: () => this.quality.preset,
      getPlayer: () => {
        const p = this.player
        if (!p) return { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, eyeY: 0, onGround: false }
        return {
          x: p.position.x,
          y: p.position.y,
          z: p.position.z,
          yaw: p.yaw,
          pitch: p.pitch,
          eyeY: this.camera.position.y,
          onGround: p.onGround,
        }
      },
      getCamera: () => ({ x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z }),
      getStats: () => ({ ...this.stats }),
      getNarratorStatus: () => this.narrator.getStatus(),
      getCaption: () => this.ui.hud.caption.text,
      getLastError: () => this.lastError,
      getSplatInfo: () => {
        const w = this.world as SplatRoomWorld | null
        if (!w || w.kind !== 'splat') return null
        return { numSplats: w.numSplats, source: w.source, boundsRadius: w.boundsRadius, box: w.box }
      },
      isLocked: () => this.input.isLocked,
      sampleGround: (x, z) => (this.world?.heightAt ? this.world.heightAt(x, z) : null),
      switchWorld: async (id) => {
        this.pendingWorldId = id
        this.ui.menu.hide()
        this.state = 'loading'
        this.input.enabled = false
        this.ui.loading.show()
        this.ui.loading.setSelectedWorld(id)
        await this.loadWorld(id, { autoEnter: true })
      },
      setQuality: (preset) => this.setQuality(preset),
      guide: () => this.guide(),
      flavor: () => this.flavor(false),
      sendChat: (text) => {
        if (!this.ui.chat.isOpen()) this.toggleChat(true)
        this.ui.chat.addUser(text)
        void this.sendChat(text)
      },
      isChatOpen: () => this.ui.chat.isOpen(),
      getAudioState: () => {
        const state = this.audio.getDebugState()
        state.level = this.audio.getLevel()
        return state
      },
      getFaunaState: () => this.world?.getFaunaState?.() ?? null,
      setPose: (pose) => {
        const p = this.player
        if (!p) return
        if (pose.x !== undefined) p.position.x = pose.x
        if (pose.z !== undefined) p.position.z = pose.z
        if (pose.y !== undefined) p.position.y = pose.y
        else if (this.world?.heightAt && this.world.moveMode === 'walk') {
          p.position.y = this.world.heightAt(p.position.x, p.position.z)
        }
        if (pose.yaw !== undefined) p.yaw = pose.yaw
        if (pose.pitch !== undefined) p.pitch = pose.pitch
        p.velocity.x = 0
        p.velocity.y = 0
        p.velocity.z = 0
        this.syncCamera(0)
      },
    }
    ;(window as unknown as { __app: AppDebugBridge }).__app = bridge
  }
}
