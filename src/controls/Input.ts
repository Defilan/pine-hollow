import type { MoveInput } from './controllerMath'

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || !el.tagName) return false
  const tag = el.tagName.toLowerCase()
  return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable === true
}

/**
 * Keyboard, mouse and pointer-lock state. Look input comes from pointer-lock
 * mouse movement, or from click-drag when pointer lock is unavailable (for
 * example in embedded previews or automated browsers).
 */
export class Input {
  private readonly keys = new Set<string>()
  private dx = 0
  private dy = 0
  private jumpQueued = false
  private dragging = false
  private lastClientX = 0
  private lastClientY = 0
  private locked = false

  /** Set false while a text field or overlay should swallow movement keys. */
  enabled = true

  private readonly canvas: HTMLElement
  onLockChange?: (locked: boolean) => void

  constructor(canvas: HTMLElement) {
    this.canvas = canvas
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
    window.addEventListener('blur', this.onWindowBlur)
    document.addEventListener('mousemove', this.onMouseMove)
    document.addEventListener('pointerlockchange', this.onPointerLockChange)
    canvas.addEventListener('mousedown', this.onMouseDown)
    window.addEventListener('mouseup', this.onMouseUp)
    canvas.addEventListener('contextmenu', (e) => e.preventDefault())
  }

  get isLocked(): boolean {
    return this.locked
  }

  /** Requests pointer lock. Resolves true once locked, false if unavailable. */
  requestLock(): Promise<boolean> {
    const el = this.canvas as HTMLElement & { requestPointerLock?: () => Promise<void> | void }
    if (typeof el.requestPointerLock !== 'function') return Promise.resolve(false)
    if (document.pointerLockElement === this.canvas) return Promise.resolve(true)
    return new Promise((resolve) => {
      let settled = false
      const finish = (value: boolean): void => {
        if (settled) return
        settled = true
        window.clearTimeout(timer)
        document.removeEventListener('pointerlockchange', onChange)
        document.removeEventListener('pointerlockerror', onError)
        resolve(value)
      }
      const onChange = (): void => finish(document.pointerLockElement === this.canvas)
      const onError = (): void => finish(false)
      document.addEventListener('pointerlockchange', onChange)
      document.addEventListener('pointerlockerror', onError)
      // Some browsers never fire either event when the request is denied.
      const timer = window.setTimeout(() => finish(document.pointerLockElement === this.canvas), 350)
      try {
        const result = el.requestPointerLock()
        if (result && typeof (result as Promise<void>).then === 'function') {
          ;(result as Promise<void>).then(
            () => finish(document.pointerLockElement === this.canvas),
            () => finish(false),
          )
        }
      } catch {
        finish(false)
      }
    })
  }

  exitLock(): void {
    if (document.pointerLockElement === this.canvas) document.exitPointerLock()
  }

  consumeLook(): { dx: number; dy: number } {
    const out = { dx: this.dx, dy: this.dy }
    this.dx = 0
    this.dy = 0
    return out
  }

  poll(): MoveInput {
    const down = (code: string): boolean => this.keys.has(code)
    const jump = this.jumpQueued
    this.jumpQueued = false
    return {
      forward: down('KeyW') || down('ArrowUp'),
      back: down('KeyS') || down('ArrowDown'),
      left: down('KeyA') || down('ArrowLeft'),
      right: down('KeyD') || down('ArrowRight'),
      sprint: down('ShiftLeft') || down('ShiftRight'),
      jump,
      crouch: down('ControlLeft') || down('ControlRight') || down('KeyC'),
      up: down('Space') || down('KeyE'),
      down: down('ControlLeft') || down('ControlRight') || down('KeyQ'),
    }
  }

  clear(): void {
    this.keys.clear()
    this.jumpQueued = false
    this.dx = 0
    this.dy = 0
    this.dragging = false
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.enabled || isTypingTarget(e.target)) return
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault()
    if (e.code === 'Space' && !e.repeat) this.jumpQueued = true
    this.keys.add(e.code)
  }

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code)
  }

  private onWindowBlur = (): void => {
    this.clear()
  }

  private onMouseMove = (e: MouseEvent): void => {
    if (document.pointerLockElement === this.canvas) {
      this.dx += e.movementX
      this.dy += e.movementY
      return
    }
    if (this.dragging && this.enabled) {
      this.dx += e.clientX - this.lastClientX
      this.dy += e.clientY - this.lastClientY
      this.lastClientX = e.clientX
      this.lastClientY = e.clientY
    }
  }

  private onMouseDown = (e: MouseEvent): void => {
    if (e.button !== 0 || !this.enabled) return
    this.dragging = true
    this.lastClientX = e.clientX
    this.lastClientY = e.clientY
  }

  private onMouseUp = (): void => {
    this.dragging = false
  }

  private onPointerLockChange = (): void => {
    this.locked = document.pointerLockElement === this.canvas
    if (!this.locked) this.clear()
    this.onLockChange?.(this.locked)
  }
}
