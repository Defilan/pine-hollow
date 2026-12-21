import { must } from './dom'

/** Lower-third caption card that streams narrator text and fades on its own. */
export class CaptionCard {
  private readonly root = must('caption')
  private readonly speakerEl = must('caption-speaker')
  private readonly textEl = must('caption-text')
  private hideTimer = 0

  start(speaker: string): void {
    window.clearTimeout(this.hideTimer)
    this.speakerEl.textContent = speaker
    this.textEl.textContent = ''
    this.root.classList.remove('hidden')
  }

  append(token: string): void {
    this.textEl.textContent = (this.textEl.textContent ?? '') + token
  }

  finish(autoHideMs = 9000): void {
    window.clearTimeout(this.hideTimer)
    this.hideTimer = window.setTimeout(() => this.hide(), autoHideMs)
  }

  hide(): void {
    window.clearTimeout(this.hideTimer)
    this.root.classList.add('hidden')
  }

  get text(): string {
    return this.textEl.textContent ?? ''
  }

  get visible(): boolean {
    return !this.root.classList.contains('hidden')
  }
}
