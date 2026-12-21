import type { QualityPreset } from '../core/Quality'
import type { WorldId } from '../world/World'
import { must } from './dom'
import { SettingsPanel } from './SettingsPanel'

/** Pause / menu overlay: resume, world switch, quality and narrator settings. */
export class PauseMenu {
  private readonly root = must('pause')
  private readonly cards = Array.from(this.root.querySelectorAll<HTMLButtonElement>('.world-card'))
  private readonly qualityButtons = Array.from(this.root.querySelectorAll<HTMLButtonElement>('#pause-quality button'))
  readonly settings: SettingsPanel

  onResume?: () => void
  onResetPov?: () => void
  onSelectWorld?: (id: WorldId) => void
  onQuality?: (preset: QualityPreset) => void

  constructor() {
    must('btn-resume').addEventListener('click', () => this.onResume?.())
    must('btn-reset-pov').addEventListener('click', () => this.onResetPov?.())
    for (const card of this.cards) {
      card.addEventListener('click', () => this.onSelectWorld?.(card.dataset.world as WorldId))
    }
    for (const btn of this.qualityButtons) {
      btn.addEventListener('click', () => this.onQuality?.(btn.dataset.quality as QualityPreset))
    }
    this.settings = new SettingsPanel(must('settings-panel'))
  }

  show(): void {
    this.root.classList.remove('hidden')
  }

  hide(): void {
    this.root.classList.add('hidden')
  }

  get visible(): boolean {
    return !this.root.classList.contains('hidden')
  }

  setWorld(id: WorldId): void {
    for (const card of this.cards) {
      const selected = card.dataset.world === id
      card.classList.toggle('selected', selected)
      card.setAttribute('aria-pressed', String(selected))
    }
  }

  setQuality(preset: QualityPreset): void {
    for (const btn of this.qualityButtons) btn.classList.toggle('selected', btn.dataset.quality === preset)
  }
}
