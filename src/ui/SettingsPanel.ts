import { el } from './dom'

export interface SettingsValues {
  baseUrl: string
  model: string
  apiKey: string
}

/** Local-LLM settings form rendered into the pause menu. */
export class SettingsPanel {
  private readonly baseInput: HTMLInputElement
  private readonly modelInput: HTMLInputElement
  private readonly keyInput: HTMLInputElement
  private readonly statusEl: HTMLElement

  onSave?: (values: SettingsValues) => void
  onTest?: (values: SettingsValues) => Promise<string>

  constructor(root: HTMLElement) {
    const grid = el('div', { className: 'settings-grid' })

    const addField = (label: string, placeholder: string, type = 'text'): HTMLInputElement => {
      const id = `llm-${label.toLowerCase().replace(/\s+/g, '-')}`
      const lbl = el('label', { text: label })
      lbl.setAttribute('for', id)
      const input = el('input', { attrs: { id, type, placeholder, autocomplete: 'off', spellcheck: 'false' } })
      grid.append(lbl, input)
      return input
    }

    this.baseInput = addField('Base URL', '/llm/v1 (dev) or http://localhost:8000/v1')
    this.modelInput = addField('Model', 'auto: first model from /v1/models')
    this.keyInput = addField('API key', 'local', 'password')

    const actions = el('div', { className: 'settings-actions' })
    const saveBtn = el('button', { className: 'primary-btn', text: 'Save and test', attrs: { type: 'button' } })
    const testBtn = el('button', { className: 'ghost-btn', text: 'Test', attrs: { type: 'button' } })
    this.statusEl = el('span', { className: 'settings-status', text: 'Not checked' })
    actions.append(saveBtn, testBtn, this.statusEl)

    root.append(grid, actions)

    saveBtn.addEventListener('click', () => {
      this.onSave?.(this.getValues())
      void this.runTest()
    })
    testBtn.addEventListener('click', () => {
      void this.runTest()
    })
  }

  getValues(): SettingsValues {
    return {
      baseUrl: this.baseInput.value.trim(),
      model: this.modelInput.value.trim(),
      apiKey: this.keyInput.value.trim(),
    }
  }

  setValues(values: SettingsValues): void {
    this.baseInput.value = values.baseUrl
    this.modelInput.value = values.model
    this.keyInput.value = values.apiKey
  }

  setStatus(text: string): void {
    this.statusEl.textContent = text
  }

  private async runTest(): Promise<void> {
    if (!this.onTest) return
    this.setStatus('Checking...')
    try {
      this.setStatus(await this.onTest(this.getValues()))
    } catch {
      this.setStatus('Unreachable')
    }
  }
}
