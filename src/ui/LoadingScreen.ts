import type { WorldId } from '../world/World'
import { must } from './dom'

export class LoadingScreen {
  private readonly root = must('loading')
  private readonly fill = must('progress-fill')
  private readonly status = must('loading-status')
  private readonly startBtn = must<HTMLButtonElement>('btn-start')
  private readonly cards = Array.from(this.root.querySelectorAll<HTMLButtonElement>('.world-card'))

  onStart?: () => void
  onSelectWorld?: (id: WorldId) => void
  onOpenSettings?: () => void

  constructor() {
    this.startBtn.addEventListener('click', () => this.onStart?.())
    for (const card of this.cards) {
      card.addEventListener('click', () => this.onSelectWorld?.(card.dataset.world as WorldId))
    }
    must('btn-settings-from-loading').addEventListener('click', () => this.onOpenSettings?.())
  }

  setProgress(fraction: number, label: string): void {
    const pct = Math.round(Math.min(1, Math.max(0, fraction)) * 100)
    this.fill.style.width = `${pct}%`
    this.status.textContent = label
  }

  setStatus(text: string): void {
    this.status.textContent = text
  }

  setReady(ready: boolean, text?: string): void {
    this.startBtn.disabled = !ready
    if (text) this.status.textContent = text
  }

  setSelectedWorld(id: WorldId): void {
    for (const card of this.cards) {
      const selected = card.dataset.world === id
      card.classList.toggle('selected', selected)
      card.setAttribute('aria-pressed', String(selected))
    }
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
}
