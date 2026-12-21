import type * as THREE from 'three'
import type { AssetStore } from '../core/Assets'
import type { GodRaysConfig } from '../core/PostFX'
import type { QualitySettings } from '../core/Quality'
import type { CircleCollider } from '../controls/controllerMath'
import type { WorldBrief } from '../llm/prompts'
import type { Landmark } from './landmarks'
import type { PlayerSnapshot, SurfaceKind, WorldAmbientAudio, WorldAudioEvent } from '../audio/types'

export type WorldId = 'clearing' | 'splat'

export interface WorldLoadContext {
  renderer: THREE.WebGLRenderer
  camera: THREE.PerspectiveCamera
  assets: AssetStore
  quality: QualitySettings
  onProgress: (fraction: number, label: string) => void
}

export interface Vec3Snapshot {
  x: number
  y: number
  z: number
}

/** Wildlife positions and counters exposed on the debug bridge and smoke test. */
export interface FaunaState {
  skyBirds: number
  skyPositions: Vec3Snapshot[]
  songbirds: {
    perched: number
    flying: number
    flushes: number
    chirps: number
    positions: Vec3Snapshot[]
  }
  butterflies: {
    count: number
    airborne: number
    lifts: number
    positions: Vec3Snapshot[]
  }
  squirrels: {
    count: number
    visible: number
    fleeing: number
    hidden: number
    flees: number
    climbs: number
    positions: Vec3Snapshot[]
  }
}

export interface SpawnPose {
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
}

/**
 * A loadable, explorable area. The App owns the renderer, camera, controller
 * and composer; a World supplies the scene, collision data, spawn pose,
 * post-processing hints and narrator context, and can be disposed cleanly so
 * worlds switch without leaking GPU memory.
 */
export interface World {
  readonly id: WorldId
  readonly title: string
  readonly subtitle: string
  readonly kind: 'mesh' | 'splat'
  readonly scene: THREE.Scene
  readonly spawn: SpawnPose
  readonly moveMode: 'walk' | 'fly'
  readonly boundsCenter: { x: number; z: number }
  readonly boundsCenterY?: number
  readonly boundsRadius: number
  readonly heightAt?: (x: number, z: number) => number
  readonly colliders: ReadonlyArray<CircleCollider>
  readonly landmarks: ReadonlyArray<Landmark>
  /** Extra Sun/GodRays configuration; null when the world has no light shafts. */
  getGodRays(): GodRaysConfig | null
  /** Narrator context for the current player position. */
  getWorldBrief(location: string, nearby: string[]): WorldBrief
  /** Curated lines used when the local narrator is offline. */
  getAmbientLines(): string[]
  /** Looping ambience beds and positional emitters for the audio engine. */
  getAmbientAudio?(): WorldAmbientAudio | null
  /** Surface under a walk position, used to pick footstep sounds. */
  surfaceAt?(x: number, z: number): SurfaceKind
  /** Positional one-shots emitted since the last call (fauna sounds). */
  drainAudioEvents?(): WorldAudioEvent[]
  /** Wildlife snapshots for debugging and the smoke test; null when there is none. */
  getFaunaState?(): FaunaState | null
  setQuality(quality: QualitySettings): void
  setPixelRatio?(ratio: number): void
  update(dt: number, time: number, camera: THREE.PerspectiveCamera, player?: PlayerSnapshot): void
  dispose(): void
}
