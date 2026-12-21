import { el, must } from './dom'

export interface AssistantBubble {
  append(token: string): void
  finish(): void
}

/** Narrator chat overlay. All model text is written with textContent. */
export class ChatPanel {
  private readonly root = must('chat')
  private readonly log = must('chat-log')
  private readonly form = must<HTMLFormElement>('chat-form')
  private readonly input = must<HTMLInputElement>('chat-input')

  onSend?: (text: string) => void
  onOpen?: () => void
  onClose?: () => void

  constructor() {
    this.form.addEventListener('submit', (e) => {
      e.preventDefault()
      const text = this.input.value.trim()
      if (!text) return
      this.input.value = ''
      this.addUser(text)
      this.onSend?.(text)
    })
    must('btn-chat-close').addEventListener('click', () => this.close())
  }

  open(): void {
    this.root.classList.remove('hidden')
    this.input.focus()
    this.onOpen?.()
  }

  close(): void {
    if (!this.isOpen()) return
    this.root.classList.add('hidden')
    this.onClose?.()
  }

  isOpen(): boolean {
    return !this.root.classList.contains('hidden')
  }

  focusInput(): void {
    this.input.focus()
  }

  addUser(text: string): void {
    this.append('user', text)
  }

  addError(text: string): void {
    this.append('error', text)
  }

  addLocal(text: string): void {
    this.append('assistant', text)
  }

  startAssistant(): AssistantBubble {
    const node = el('div', { className: 'msg assistant pending' })
    this.log.appendChild(node)
    this.scrollToEnd()
    let text = ''
    return {
      append: (token: string) => {
        text += token
        node.textContent = text
        node.classList.remove('pending')
        this.scrollToEnd()
      },
      finish: () => {
        node.classList.remove('pending')
        if (!text) node.textContent = '(no reply)'
      },
    }
  }

  clear(): void {
    this.log.textContent = ''
  }

  private append(kind: 'user' | 'assistant' | 'error', text: string): void {
    this.log.appendChild(el('div', { className: `msg ${kind}`, text }))
    this.scrollToEnd()
  }

  private scrollToEnd(): void {
    this.log.scrollTop = this.log.scrollHeight
  }
}
