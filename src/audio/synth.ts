// Pure sample generation with no Web Audio dependency, so every voice is
// deterministic and testable in Node. Recomputed once when the audio context
// unlocks and then uploaded as AudioBuffers.

import { mulberry32 } from '../util/math'
import type { SurfaceKind } from './types'

export const CHIRP_VARIANTS = 4
export const SYNTH_PEAK = 0.85

function normalize(samples: Float32Array, peak = SYNTH_PEAK): Float32Array {
  let max = 0
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i])
    if (a > max) max = a
  }
  if (max > 1e-9) {
    const k = peak / max
    for (let i = 0; i < samples.length; i++) samples[i] *= k
  }
  return samples
}

function fadeEdges(samples: Float32Array, sampleRate: number, seconds = 0.008): Float32Array {
  const n = Math.min(Math.floor(sampleRate * seconds), Math.floor(samples.length / 2))
  for (let i = 0; i < n; i++) {
    const g = i / n
    samples[i] *= g
    samples[samples.length - 1 - i] *= g
  }
  return samples
}

interface Note {
  /** Offset from the start of the clip, seconds. */
  start: number
  duration: number
  f0: number
  f1: number
  /** Amplitude of partials 2, 3, ...; the fundamental is always 1. */
  harmonics?: number[]
  vibrato?: { rate: number; depth: number }
  attack?: number
  release?: number
}

// The syllable model follows procedural birdsong synthesis (a sine plus a few
// harmonics whose pitch sweeps and amplitude envelope shape each syllable).
function renderNotes(notes: Note[], seconds: number, sampleRate: number): Float32Array {
  const out = new Float32Array(Math.ceil(seconds * sampleRate))
  for (const note of notes) {
    const start = Math.floor(note.start * sampleRate)
    const count = Math.floor(note.duration * sampleRate)
    if (count <= 0) continue
    const attack = Math.max(1, (note.attack ?? 0.012) * sampleRate)
    const release = Math.max(1, (note.release ?? 0.03) * sampleRate)
    const harmonics = note.harmonics ?? [0.22]
    let phase = 0
    for (let i = 0; i < count && start + i < out.length; i++) {
      const u = i / count
      let f = note.f0 + (note.f1 - note.f0) * u
      if (note.vibrato) f *= 1 + note.vibrato.depth * Math.sin(u * Math.PI * 2 * note.vibrato.rate * note.duration)
      phase += (f / sampleRate) * Math.PI * 2
      let env = Math.min(1, i / attack, (count - i) / release)
      env *= 0.85 + 0.15 * Math.sin(u * Math.PI)
      let v = 0
      for (let h = 0; h < harmonics.length; h++) v += harmonics[h] * Math.sin(phase * (h + 2))
      out[start + i] += (Math.sin(phase) + v) * env
    }
  }
  return out
}

/**
 * Four songbird phrase variants: a repeated two-note whistle, a fast trill, a
 * rising chirp run and a slow warble. Each is 0.8 to 2.1 s with silent tails so
 * overlapping birds still read as separate phrases.
 */
export function renderChirpBank(sampleRate: number, seed = 20261221): Float32Array[] {
  const rng = mulberry32(seed)
  const j = (base: number, spread = 0.06): number => base * (1 + (rng() * 2 - 1) * spread)

  const twoNote: Note[] = [
    { start: 0.0, duration: 0.28, f0: j(2650), f1: j(2150), harmonics: [0.18], attack: 0.02 },
    { start: 0.38, duration: 0.32, f0: j(3350), f1: j(2900), harmonics: [0.18], attack: 0.02 },
    { start: 1.15, duration: 0.28, f0: j(2700), f1: j(2200), harmonics: [0.18], attack: 0.02 },
    { start: 1.53, duration: 0.34, f0: j(3400), f1: j(2920), harmonics: [0.18], attack: 0.02 },
  ]
  const trill: Note[] = []
  for (let i = 0; i < 18; i++) {
    trill.push({
      start: i * 0.072,
      duration: 0.038,
      f0: j(4600 - i * 35, 0.03),
      f1: j(4100 - i * 30, 0.03),
      harmonics: [0.1],
      attack: 0.004,
      release: 0.012,
    })
  }
  const run: Note[] = []
  for (let i = 0; i < 6; i++) {
    run.push({
      start: i * 0.11,
      duration: 0.075,
      f0: j(1900 + i * 90),
      f1: j(4200 + i * 160),
      harmonics: [0.25, 0.08],
      attack: 0.006,
      release: 0.02,
    })
  }
  const warble: Note[] = [
    { start: 0.0, duration: 0.5, f0: 3200, f1: 3400, vibrato: { rate: 9, depth: 0.07 }, harmonics: [0.3, 0.1], attack: 0.05, release: 0.08 },
    { start: 0.62, duration: 0.42, f0: 3700, f1: 3450, vibrato: { rate: 11, depth: 0.06 }, harmonics: [0.3, 0.1], attack: 0.04, release: 0.08 },
  ]

  return [
    fadeEdges(normalize(renderNotes(twoNote, 2.1, sampleRate)), sampleRate),
    fadeEdges(normalize(renderNotes(trill, 1.45, sampleRate)), sampleRate),
    fadeEdges(normalize(renderNotes(run, 0.9, sampleRate)), sampleRate),
    fadeEdges(normalize(renderNotes(warble, 1.25, sampleRate)), sampleRate),
  ]
}

export function renderFootstep(sampleRate: number, seed: number, surface: SurfaceKind): Float32Array {
  const rng = mulberry32(seed)
  const dirt = surface === 'dirt'
  const seconds = dirt ? 0.14 : 0.17
  const n = Math.floor(sampleRate * seconds)
  const out = new Float32Array(n)
  const cutoff = dirt ? 900 : 3200
  const coeff = 1 - Math.exp((-2 * Math.PI * cutoff) / sampleRate)
  const thumpHz = dirt ? 88 : 112
  const thumpDecay = dirt ? 26 : 34
  let lp = 0
  let lp2 = 0
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate
    const noise = rng() * 2 - 1
    lp += (noise - lp) * coeff
    lp2 += (lp - lp2) * coeff
    const body = dirt ? lp2 * 1.6 : lp * 0.9
    const grain = dirt ? 1 : 0.55 + 0.45 * Math.sin(t * 2 * Math.PI * 55)
    const thump = Math.sin(2 * Math.PI * thumpHz * t) * Math.exp(-thumpDecay * t) * (dirt ? 0.5 : 0.25)
    const env = Math.exp(-(dirt ? 32 : 22) * t)
    out[i] = body * grain * env + thump
  }
  return fadeEdges(normalize(out, dirt ? 0.55 : 0.45), sampleRate, 0.004)
}

export function renderLanding(sampleRate: number, seed: number, surface: SurfaceKind): Float32Array {
  const rng = mulberry32(seed)
  const dirt = surface === 'dirt'
  const n = Math.floor(sampleRate * 0.26)
  const out = new Float32Array(n)
  const coeff = 1 - Math.exp((-2 * Math.PI * (dirt ? 700 : 1800)) / sampleRate)
  let lp = 0
  let lp2 = 0
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate
    const noise = rng() * 2 - 1
    lp += (noise - lp) * coeff
    lp2 += (lp - lp2) * coeff
    const thump = Math.sin(2 * Math.PI * (dirt ? 68 : 82) * t) * Math.exp(-18 * t)
    const burst = lp2 * Math.exp(-24 * t) * 1.4
    out[i] = thump * 0.9 + burst
  }
  return normalize(fadeEdges(out, sampleRate, 0.006), 0.7)
}

export function renderWingFlutter(sampleRate: number, seed: number): Float32Array {
  const rng = mulberry32(seed)
  const n = Math.floor(sampleRate * 0.5)
  const out = new Float32Array(n)
  const coeff = 1 - Math.exp((-2 * Math.PI * 2200) / sampleRate)
  let lp = 0
  let hp = 0
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate
    const noise = rng() * 2 - 1
    lp += (noise - lp) * coeff
    hp = noise - lp
    // Nine short wing beats with a fast attack and a slowing tail.
    const beats = 10 + 2.5 * Math.sin(t * 2 * Math.PI * 9)
    const env = Math.max(0, Math.sin(2 * Math.PI * 13 * t)) ** 3
    out[i] = hp * env * (0.6 + 0.4 * Math.sin(beats)) * Math.exp(-2.2 * t)
  }
  return fadeEdges(normalize(out, 0.6), sampleRate, 0.006)
}

export function renderSquirrelChatter(sampleRate: number, seed: number): Float32Array {
  const rng = mulberry32(seed)
  const notes: Note[] = []
  for (let i = 0; i < 7; i++) {
    const f = 2100 + (rng() * 2 - 1) * 220 - i * 45
    notes.push({
      start: i * 0.105 + (rng() * 2 - 1) * 0.008,
      duration: 0.045 + rng() * 0.015,
      f0: f,
      f1: f * 0.62,
      harmonics: [0.5, 0.2],
      attack: 0.004,
      release: 0.014,
    })
  }
  return fadeEdges(normalize(renderNotes(notes, 0.95, sampleRate)), sampleRate, 0.006)
}

export function renderLeafRustle(sampleRate: number, seed: number): Float32Array {
  const rng = mulberry32(seed)
  const n = Math.floor(sampleRate * 0.7)
  const out = new Float32Array(n)
  const coeff = 1 - Math.exp((-2 * Math.PI * 2600) / sampleRate)
  let lp = 0
  let slow = 0
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate
    const noise = rng() * 2 - 1
    lp += (noise - lp) * coeff
    // Scritching: high-passed noise gated by a fast irregular envelope.
    const gate = 0.25 + 0.75 * Math.max(0, Math.sin(2 * Math.PI * 23 * t + Math.sin(t * 31) * 2))
    const env = Math.min(1, t / 0.04) * Math.exp(-2.8 * t)
    slow += (noise - slow) * 0.002
    out[i] = (noise - lp * 0.85) * gate * env
  }
  return fadeEdges(normalize(out, 0.45), sampleRate, 0.01)
}

/**
 * Quiet airy room tone for the Painted Room. The tail is crossfaded into the
 * head so the buffer loops without a seam.
 */
export function renderRoomTone(sampleRate: number, seed: number, seconds = 4): Float32Array {
  const rng = mulberry32(seed)
  const n = Math.floor(seconds * sampleRate)
  const fade = Math.floor(sampleRate * 0.25)
  const coeff = 1 - Math.exp((-2 * Math.PI * 260) / sampleRate)
  const raw = new Float32Array(n + fade)
  let lp = 0
  let lp2 = 0
  for (let i = 0; i < raw.length; i++) {
    const noise = rng() * 2 - 1
    lp += (noise - lp) * coeff
    lp2 += (lp - lp2) * coeff
    const t = i / sampleRate
    raw[i] = lp2 * 3.0 * (0.85 + 0.15 * Math.sin(2 * Math.PI * 0.11 * t))
  }
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    if (i < fade) {
      const a = i / fade
      out[i] = raw[i] * a + raw[n + i] * (1 - a)
    } else {
      out[i] = raw[i]
    }
  }
  return normalize(out, 0.25)
}
