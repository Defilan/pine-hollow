import type { QualityPreset } from '../core/Quality'
import type { NarratorStatus } from '../llm/Narrator'
import { CaptionCard } from './CaptionCard'
import { must } from './dom'

const STATUS_TEXT: Record<NarratorStatus, string> = {
  unknown: 'Narrator: checking',
  checking: 'Narrator: checking',
  connected: 'Narrator: connected',
  offline: 'Narrator: offline',
  unauthorized: 'Narrator: unauthorized',
}

export class Hud {
  readonly caption = new CaptionCard()
  private readonly root = must('hud')
  private readonly worldLabel = must('world-label')
  private readonly chip = must('narrator-chip')
  private readonly toastEl = must('toast')
  private readonly hint = must('hint')
  private readonly qualitySelect = must<HTMLSelectElement>('quality-select')
  private readonly audioBtn = must<HTMLButtonElement>('btn-audio')
  private readonly debugEl = must('debug')
  private toastTimer = 0
  private hintTimer = 0

  onQualityChange?: (preset: QualityPreset) => void
  onOpenChat?: () => void
  onOpenMenu?: () => void
  onAudioToggle?: () => void

  constructor() {
    this.qualitySelect.addEventListener('change', () => {
      this.onQualityChange?.(this.qualitySelect.value as QualityPreset)
      this.qualitySelect.blur()
    })
    must('btn-chat').addEventListener('click', () => this.onOpenChat?.())
    must('btn-menu').addEventListener('click', () => this.onOpenMenu?.())
    this.audioBtn.addEventListener('click', () => this.onAudioToggle?.())
  }

  show(): void {
    this.root.classList.remove('hidden')
  }

  hide(): void {
    this.root.classList.add('hidden')
  }

  setWorld(title: string): void {
    this.worldLabel.textContent = title
  }

  setQuality(preset: QualityPreset): void {
    this.qualitySelect.value = preset
  }

  setAudio(state: { muted: boolean; volume: number }): void {
    this.audioBtn.dataset.muted = String(state.muted)
    this.audioBtn.setAttribute('aria-pressed', String(state.muted))
    this.audioBtn.textContent = state.muted ? 'Sound off' : 'Sound'
    this.audioBtn.title = state.muted ? 'Unmute sound (M)' : `Mute sound (M), volume ${Math.round(state.volume * 100)}%`
  }

  setNarratorStatus(status: NarratorStatus, detail?: string): void {
    this.chip.dataset.status = status
    this.chip.textContent = detail ?? STATUS_TEXT[status]
    this.chip.title = detail ?? STATUS_TEXT[status]
  }

  toast(text: string, ms = 2600): void {
    window.clearTimeout(this.toastTimer)
    this.toastEl.textContent = text
    this.toastEl.classList.remove('hidden')
    this.toastTimer = window.setTimeout(() => this.toastEl.classList.add('hidden'), ms)
  }

  setDebug(text: string | null): void {
    if (text === null) {
      this.debugEl.classList.add('hidden')
      return
    }
    this.debugEl.textContent = text
    this.debugEl.classList.remove('hidden')
  }

  // The key hint line fades after a while so it stops competing with the view.
  scheduleHintFade(delayMs = 14000): void {
    window.clearTimeout(this.hintTimer)
    this.hint.classList.remove('faded')
    this.hintTimer = window.setTimeout(() => this.hint.classList.add('faded'), delayMs)
  }
}
