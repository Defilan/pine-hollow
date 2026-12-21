import { describe, expect, it } from 'vitest'
import {
  AUDIO_STORAGE_KEY,
  DEFAULT_AUDIO_SETTINGS,
  PAUSE_DUCK,
  clampVolume,
  effectiveMasterGain,
  loadAudioSettings,
  panForStep,
  saveAudioSettings,
  strideForSpeed,
} from '../src/audio/config'
import { AUDIO_ASSETS, isAudioAssetId } from '../src/audio/catalog'
import {
  CHIRP_VARIANTS,
  SYNTH_PEAK,
  renderChirpBank,
  renderFootstep,
  renderLanding,
  renderLeafRustle,
  renderRoomTone,
  renderSquirrelChatter,
  renderWingFlutter,
} from '../src/audio/synth'

const SR = 48000

function peak(samples: Float32Array): number {
  let max = 0
  for (const v of samples) max = Math.max(max, Math.abs(v))
  return max
}

function rms(samples: Float32Array): number {
  let sum = 0
  for (const v of samples) sum += v * v
  return Math.sqrt(sum / samples.length)
}

// Energy preferring high frequencies: the ratio of squared first differences
// to squared samples. Grass footsteps and rustles sit higher than dirt thuds.
function brightness(samples: Float32Array): number {
  let diff = 0
  let energy = 0
  for (let i = 1; i < samples.length; i++) {
    const d = samples[i] - samples[i - 1]
    diff += d * d
    energy += samples[i] * samples[i]
  }
  return energy > 0 ? diff / energy : 0
}

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    data,
  }
}

describe('audio settings', () => {
  it('defaults to unmuted at 70 percent volume', () => {
    expect(DEFAULT_AUDIO_SETTINGS).toEqual({ volume: 0.7, muted: false })
    expect(loadAudioSettings({ search: '' })).toEqual(DEFAULT_AUDIO_SETTINGS)
  })

  it('clamps volume and treats non-finite input as the default', () => {
    expect(clampVolume(-1)).toBe(0)
    expect(clampVolume(2)).toBe(1)
    expect(clampVolume(0.42)).toBe(0.42)
    expect(clampVolume(Number.NaN)).toBe(DEFAULT_AUDIO_SETTINGS.volume)
  })

  it('round trips through storage and ignores malformed storage', () => {
    const storage = memoryStorage()
    saveAudioSettings(storage, { volume: 0.35, muted: true })
    expect(storage.data.has(AUDIO_STORAGE_KEY)).toBe(true)
    expect(loadAudioSettings({ search: '', storage })).toEqual({ volume: 0.35, muted: true })
    storage.data.set(AUDIO_STORAGE_KEY, '{not json')
    expect(loadAudioSettings({ search: '', storage })).toEqual(DEFAULT_AUDIO_SETTINGS)
  })

  it('lets query parameters override storage', () => {
    const storage = memoryStorage()
    saveAudioSettings(storage, { volume: 0.35, muted: true })
    expect(loadAudioSettings({ search: '?volume=0.9&muted=0', storage })).toEqual({ volume: 0.9, muted: false })
    expect(loadAudioSettings({ search: '?volume=abc', storage }).volume).toBe(0.35)
  })

  it('applies mute and pause ducking to the master gain', () => {
    expect(effectiveMasterGain(0.7, false, false)).toBeCloseTo(0.7)
    expect(effectiveMasterGain(0.7, true, false)).toBe(0)
    expect(effectiveMasterGain(0.7, false, true)).toBeCloseTo(0.7 * PAUSE_DUCK)
    expect(effectiveMasterGain(0.7, true, true)).toBe(0)
    expect(effectiveMasterGain(5, false, false)).toBe(1)
  })

  it('lengthens the stride when sprinting and shortens it when crouching', () => {
    const walk = strideForSpeed(4.0, false)
    const sprint = strideForSpeed(7.0, false)
    const crouch = strideForSpeed(1.8, true)
    expect(crouch).toBeLessThan(walk)
    expect(walk).toBeLessThan(sprint)
    expect(walk).toBeCloseTo(0.78)
  })

  it('alternates footstep pan left and right', () => {
    expect(panForStep(0)).toBeLessThan(0)
    expect(panForStep(1)).toBeGreaterThan(0)
    expect(panForStep(0)).toBeCloseTo(-panForStep(1))
    expect(panForStep(2)).toBeCloseTo(panForStep(0))
  })
})

describe('audio catalog', () => {
  it('recognises the committed loop ids and rejects synthetic ones', () => {
    expect(isAudioAssetId('birds-forest')).toBe(true)
    expect(isAudioAssetId('wind-pines')).toBe(true)
    expect(isAudioAssetId('campfire')).toBe(true)
    expect(isAudioAssetId('room-tone')).toBe(false)
    for (const asset of Object.values(AUDIO_ASSETS)) {
      expect(asset.url.startsWith('/assets/audio/')).toBe(true)
      expect(asset.url.endsWith('.mp3')).toBe(true)
    }
  })
})

describe('procedural voices', () => {
  it('renders four distinct deterministic chirp phrases with clean edges', () => {
    const a = renderChirpBank(SR, 1234)
    const b = renderChirpBank(SR, 1234)
    expect(a).toHaveLength(CHIRP_VARIANTS)
    for (let i = 0; i < a.length; i++) {
      expect(a[i].length).toBeGreaterThan(SR * 0.5)
      expect(Array.from(a[i].slice(0, 8))).toEqual(Array.from(b[i].slice(0, 8)))
      expect(a[i]).toEqual(b[i])
      expect(peak(a[i])).toBeCloseTo(SYNTH_PEAK, 3)
      expect(rms(a[i])).toBeGreaterThan(0.01)
      expect(Math.abs(a[i][0])).toBeLessThan(1e-4)
      expect(Math.abs(a[i][a[i].length - 1])).toBeLessThan(1e-4)
    }
    // Variants must not be copies of each other.
    for (let i = 0; i < a.length; i++) {
      for (let j = i + 1; j < a.length; j++) {
        const n = Math.min(a[i].length, a[j].length)
        let maxDiff = 0
        for (let k = 0; k < n; k++) maxDiff = Math.max(maxDiff, Math.abs(a[i][k] - a[j][k]))
        expect(maxDiff).toBeGreaterThan(0.2)
      }
    }
  })

  it('gives footsteps surface-specific tone and clean starts', () => {
    const dirt = renderFootstep(SR, 7, 'dirt')
    const grass = renderFootstep(SR, 7, 'grass')
    expect(dirt.length).toBeGreaterThan(SR * 0.1)
    expect(grass.length).toBeGreaterThan(SR * 0.1)
    expect(brightness(grass)).toBeGreaterThan(brightness(dirt) * 1.3)
    for (const buf of [dirt, grass]) {
      expect(peak(buf)).toBeGreaterThan(0.3)
      expect(Math.abs(buf[0])).toBeLessThan(0.02)
      expect(Math.abs(buf[buf.length - 1])).toBeLessThan(0.02)
      expect(rms(buf)).toBeGreaterThan(0.01)
    }
    expect(renderFootstep(SR, 7, 'dirt')).toEqual(dirt)
  })

  it('renders landings, wing flutter, squirrel chatter and leaf rustle', () => {
    const landing = renderLanding(SR, 3, 'dirt')
    expect(landing.length).toBeGreaterThan(SR * 0.2)
    expect(peak(landing)).toBeCloseTo(0.7, 2)
    expect(rms(landing)).toBeGreaterThan(0.02)

    const flutter = renderWingFlutter(SR, 5)
    expect(flutter.length).toBeGreaterThan(SR * 0.4)
    expect(peak(flutter)).toBeCloseTo(0.6, 2)
    expect(Math.abs(flutter[0])).toBeLessThan(1e-3)
    expect(Math.abs(flutter[flutter.length - 1])).toBeLessThan(1e-3)

    const chatter = renderSquirrelChatter(SR, 9)
    expect(chatter.length).toBeGreaterThan(SR * 0.8)
    expect(peak(chatter)).toBeCloseTo(SYNTH_PEAK, 2)
    expect(Array.from(renderSquirrelChatter(SR, 9))).toEqual(Array.from(chatter))

    const rustle = renderLeafRustle(SR, 13)
    expect(rustle.length).toBeGreaterThan(SR * 0.6)
    expect(peak(rustle)).toBeCloseTo(0.45, 2)
    expect(brightness(rustle)).toBeGreaterThan(brightness(renderFootstep(SR, 7, 'dirt')))
  })

  it('loops the room tone without a seam', () => {
    const tone = renderRoomTone(SR, 17, 2)
    expect(tone.length).toBe(SR * 2)
    expect(rms(tone)).toBeGreaterThan(0.02)
    expect(rms(tone)).toBeLessThan(0.2)
    const seam = Math.abs(tone[0] - tone[tone.length - 1])
    let diff = 0
    for (let i = 1; i < tone.length; i++) diff += (tone[i] - tone[i - 1]) ** 2
    const rmsDiff = Math.sqrt(diff / (tone.length - 1))
    expect(seam).toBeLessThanOrEqual(rmsDiff * 5)
  })
})
