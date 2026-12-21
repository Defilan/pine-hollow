export type SurfaceKind = 'dirt' | 'grass'

export interface AudioVec3 {
  x: number
  y: number
  z: number
}

/** A looping stereo layer that fills the whole space (wind, distant birdsong). */
export interface AudioBedSpec {
  /** Bed id, e.g. 'birds-forest'. Reused ids keep playing across world swaps. */
  id: string
  /** Catalog asset id, or 'room-tone' for the procedural room tone. */
  asset: string
  /** Linear gain of the bed before the master gain. */
  gain: number
}

/** A looping point source panned in 3D (the campfire). */
export interface AudioEmitterSpec {
  id: string
  asset: string
  position: AudioVec3
  gain: number
  refDistance: number
  maxDistance: number
  rolloffFactor?: number
}

export interface WorldAmbientAudio {
  beds: AudioBedSpec[]
  emitters: AudioEmitterSpec[]
}

/** One-shot positional sound emitted by a world (fauna events). */
export type WorldAudioEvent =
  | { type: 'chirp'; position: AudioVec3; variant: number; gain?: number; rate?: number }
  | { type: 'flutter'; position: AudioVec3; gain?: number }
  | { type: 'chatter'; position: AudioVec3; gain?: number }
  | { type: 'rustle'; position: AudioVec3; gain?: number }

/** Read-only player snapshot handed to `World.update` for fauna reactions. */
export interface PlayerSnapshot {
  x: number
  y: number
  z: number
  vx: number
  vz: number
  speed: number
  crouched: boolean
  onGround: boolean
}

export interface AudioDebugState {
  context: 'unavailable' | 'suspended' | 'running' | 'closed'
  unlocked: boolean
  muted: boolean
  volume: number
  masterGain: number
  ducked: boolean
  beds: string[]
  emitters: string[]
  ready: boolean
  failedAssets: string[]
  level: number
  steps: number
}
