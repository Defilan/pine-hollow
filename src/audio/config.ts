import { clamp } from '../util/math'
import type { AudioDebugState } from './types'

export interface AudioSettings {
  volume: number
  muted: boolean
}

export const DEFAULT_AUDIO_SETTINGS: AudioSettings = { volume: 0.7, muted: false }
export const AUDIO_STORAGE_KEY = 'pine-hollow.audio'

/** Master gain multiplier while the game is paused (and the menu is open). */
export const PAUSE_DUCK = 0.3

export function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_AUDIO_SETTINGS.volume
  return clamp(value, 0, 1)
}

export function effectiveMasterGain(volume: number, muted: boolean, ducked: boolean): number {
  if (muted) return 0
  return clampVolume(volume) * (ducked ? PAUSE_DUCK : 1)
}

/**
 * Settings come from localStorage, then `?volume=0.4&muted=1` query params
 * (handy for testing and for linking straight into a quiet page).
 */
export function loadAudioSettings(opts: {
  search: string
  storage?: Pick<Storage, 'getItem'> | null
}): AudioSettings {
  const settings: AudioSettings = { ...DEFAULT_AUDIO_SETTINGS }
  try {
    const raw = opts.storage?.getItem(AUDIO_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AudioSettings>
      if (typeof parsed.volume === 'number') settings.volume = clampVolume(parsed.volume)
      if (typeof parsed.muted === 'boolean') settings.muted = parsed.muted
    }
  } catch {
    // storage unavailable or malformed: keep defaults
  }
  const params = new URLSearchParams(opts.search)
  const volume = params.get('volume')
  if (volume !== null && volume.trim() !== '') {
    const parsed = Number(volume)
    if (Number.isFinite(parsed)) settings.volume = clampVolume(parsed)
  }
  const muted = params.get('muted')
  if (muted !== null) settings.muted = muted === '1' || muted === 'true'
  return settings
}

export function saveAudioSettings(storage: Pick<Storage, 'setItem'> | null, settings: AudioSettings): void {
  try {
    storage?.setItem(AUDIO_STORAGE_KEY, JSON.stringify({ volume: clampVolume(settings.volume), muted: !!settings.muted }))
  } catch {
    // storage unavailable: settings still apply for this session
  }
}

/** Metres walked between footfalls; sprinting lengthens the stride. */
export function strideForSpeed(speed: number, crouched: boolean): number {
  if (crouched) return 0.6
  return speed > 4.5 ? 1.05 : 0.78
}

/** Alternating slight left/right pan so footfalls do not stack dead centre. */
export function panForStep(stepIndex: number): number {
  return (stepIndex % 2 === 0 ? -1 : 1) * 0.09
}

export function formatAudioState(state: AudioDebugState): string {
  return `audio ${state.context} vol ${state.volume.toFixed(2)}${state.muted ? ' (muted)' : ''} beds ${state.beds.join(',') || '-'} level ${state.level.toFixed(3)}`
}
