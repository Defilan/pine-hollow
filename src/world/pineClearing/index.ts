import * as THREE from 'three'
import type { WorldLoadContext } from '../World'
import type { FaunaState, SpawnPose, World } from '../World'
import type { QualitySettings } from '../../core/Quality'
import type { CircleCollider } from '../../controls/controllerMath'
import type { GodRaysConfig } from '../../core/PostFX'
import type { WorldBrief } from '../../llm/prompts'
import { clamp, mulberry32 } from '../../util/math'
import { Terrain } from './Terrain'
import { SkyLighting } from './SkyLighting'
import { buildProps, disposeProps, PROP_BOUNDS_RADIUS, type PropModelSources, type PropSet } from './Props'
import { Campfire } from './Campfire'
import { DustMotes } from './Dust'
import { GodRayOccluders } from './Occluders'
import { windUniforms } from './wind'
import { CAMPFIRE, SPAWN, pathMask, terrainHeight } from './terrainMath'
import { PINE_HOLLOW_AMBIENT, PINE_HOLLOW_LANDMARKS, PINE_HOLLOW_SUMMARY } from './landmarks'
import type { PlayerSnapshot, WorldAmbientAudio, WorldAudioEvent } from '../../audio/types'
import { SkyFlock, Songbirds } from './Birds'
import { Butterflies } from './Butterflies'
import { Squirrels } from './Squirrels'
import { faunaTime } from './faunaGeometry'

const IDLE_PLAYER: PlayerSnapshot = { x: 0, y: 0, z: 0, vx: 0, vz: 0, speed: 0, crouched: false, onGround: true }
const MAX_PENDING_EVENTS = 48

const HDRI_URL = '/assets/hdri/qwantani_puresky_2k.hdr'
const TEX = '/assets/textures'
const MODELS: Record<keyof PropModelSources, string> = {
  tree: '/assets/models/jacaranda_tree.glb',
  treeLod: '/assets/models/jacaranda_tree_lod.glb',
  fir: '/assets/models/fir_sapling_medium.glb',
  firLod: '/assets/models/fir_sapling_medium_lod.glb',
  log: '/assets/models/dead_tree_trunk_02.glb',
  roots: '/assets/models/pine_roots.glb',
  boulder: '/assets/models/boulder_01.glb',
  fern: '/assets/models/fern_02.glb',
  nettle: '/assets/models/nettle_plant.glb',
  periwinkle: '/assets/models/periwinkle_plant.glb',
}

const MODEL_WEIGHTS: Record<keyof PropModelSources, number> = {
  tree: 4,
  treeLod: 3,
  fir: 3,
  firLod: 3,
  log: 1,
  roots: 2,
  boulder: 2,
  fern: 1,
  nettle: 1,
  periwinkle: 1,
}

export class PineClearingWorld implements World {
  readonly id = 'clearing' as const
  readonly title = 'Pine Hollow'
  readonly subtitle = 'A forest clearing at golden hour'
  readonly kind = 'mesh' as const
  readonly moveMode = 'walk' as const
  readonly scene: THREE.Scene
  readonly spawn: SpawnPose
  readonly boundsCenter = { x: 0, z: 0 }
  readonly boundsRadius = PROP_BOUNDS_RADIUS
  readonly heightAt = terrainHeight
  readonly colliders: ReadonlyArray<CircleCollider>
  readonly landmarks = PINE_HOLLOW_LANDMARKS

  private readonly sky: SkyLighting
  private readonly terrain: Terrain
  private readonly props: PropSet
  private readonly campfire: Campfire
  private readonly dust: DustMotes
  private readonly occluders: GodRayOccluders
  private readonly textures: THREE.Texture[]
  private readonly godRays: GodRaysConfig
  private readonly skyFlock: SkyFlock
  private readonly songbirds: Songbirds
  private readonly butterflies: Butterflies
  private readonly squirrels: Squirrels
  private readonly audioEvents: WorldAudioEvent[] = []

  constructor(parts: {
    scene: THREE.Scene
    sky: SkyLighting
    terrain: Terrain
    props: PropSet
    campfire: Campfire
    dust: DustMotes
    occluders: GodRayOccluders
    textures: THREE.Texture[]
  }) {
    this.scene = parts.scene
    this.sky = parts.sky
    this.terrain = parts.terrain
    this.props = parts.props
    this.campfire = parts.campfire
    this.dust = parts.dust
    this.occluders = parts.occluders
    this.textures = parts.textures
    this.dust.setPixelRatio(1)
    this.campfire.setPixelRatio(1)
    this.colliders = [...parts.props.colliders, { x: CAMPFIRE.x, z: CAMPFIRE.z, radius: 0.85 }]
    this.spawn = {
      x: SPAWN.x,
      y: terrainHeight(SPAWN.x, SPAWN.z),
      z: SPAWN.z,
      yaw: SPAWN.yaw,
      pitch: -0.05,
    }
    this.godRays = {
      occluderScene: parts.occluders.scene,
      sunDir: this.sky.sunDirection.clone(),
      color: new THREE.Color(1.0, 0.72, 0.42),
      intensity: 0.15,
    }

    const faunaRng = mulberry32(20261222)
    const emit = (event: WorldAudioEvent): void => {
      if (this.audioEvents.length < MAX_PENDING_EVENTS) this.audioEvents.push(event)
    }
    this.skyFlock = new SkyFlock(faunaRng)
    this.songbirds = new Songbirds(parts.props.perches, faunaRng, 1, emit)
    this.butterflies = new Butterflies(1, emit)
    this.squirrels = new Squirrels(parts.props.trunks, 1, emit)
    this.scene.add(this.skyFlock.mesh)
    for (const mesh of this.songbirds.meshes) this.scene.add(mesh)
    this.scene.add(this.butterflies.mesh)
    for (const group of this.squirrels.groups) this.scene.add(group)
  }

  getGodRays(): GodRaysConfig | null {
    return this.godRays
  }

  getWorldBrief(location: string, nearby: string[]): WorldBrief {
    return { title: this.title, summary: PINE_HOLLOW_SUMMARY, location, nearby }
  }

  getAmbientLines(): string[] {
    return PINE_HOLLOW_AMBIENT
  }

  getAmbientAudio(): WorldAmbientAudio {
    return {
      beds: [
        { id: 'birds-forest', asset: 'birds-forest', gain: 0.55 },
        { id: 'wind-pines', asset: 'wind-pines', gain: 0.45 },
      ],
      emitters: [
        {
          id: 'campfire',
          asset: 'campfire',
          position: { x: CAMPFIRE.x, y: terrainHeight(CAMPFIRE.x, CAMPFIRE.z) + 0.5, z: CAMPFIRE.z },
          gain: 0.9,
          refDistance: 1.6,
          maxDistance: 18,
          rolloffFactor: 1.6,
        },
      ],
    }
  }

  surfaceAt(x: number, z: number): 'dirt' | 'grass' {
    return pathMask(x, z) > 0.4 ? 'dirt' : 'grass'
  }

  drainAudioEvents(): WorldAudioEvent[] {
    if (this.audioEvents.length === 0) return []
    return this.audioEvents.splice(0, this.audioEvents.length)
  }

  getFaunaState(): FaunaState {
    const song = this.songbirds.getDebug()
    const skyPositions = this.skyFlock.getPositions()
    const butterflies = this.butterflies.getDebug()
    const squirrels = this.squirrels.getDebug()
    return {
      skyBirds: skyPositions.length,
      skyPositions,
      songbirds: {
        perched: song.perched,
        flying: song.flying,
        flushes: song.flushes,
        chirps: song.chirps,
        positions: song.perchedPositions,
      },
      butterflies: {
        count: butterflies.count,
        airborne: butterflies.airborne,
        lifts: butterflies.lifts,
        positions: butterflies.positions,
      },
      squirrels: {
        count: squirrels.count,
        visible: squirrels.visible,
        fleeing: squirrels.fleeing,
        hidden: squirrels.hidden,
        flees: squirrels.flees,
        climbs: squirrels.climbs,
        positions: squirrels.positions,
      },
    }
  }

  setQuality(quality: QualitySettings): void {
    this.sky.applyQuality(quality)
    this.props.applyDensity(quality.density)
    this.dust.setEnabled(quality.dust)
    this.skyFlock.setDensity(quality.faunaDensity)
    this.songbirds.setDensity(quality.faunaDensity)
    this.butterflies.setDensity(quality.faunaDensity)
    this.squirrels.setDensity(quality.faunaDensity)
  }

  setPixelRatio(ratio: number): void {
    this.dust.setPixelRatio(ratio)
    this.campfire.setPixelRatio(ratio)
  }

  update(dt: number, time: number, _camera: THREE.PerspectiveCamera, player?: PlayerSnapshot): void {
    windUniforms.uTime.value = time
    faunaTime.value = time
    this.campfire.update(time)
    this.dust.update(time)
    const snapshot = player ?? IDLE_PLAYER
    if (dt > 0) this.skyFlock.update(dt)
    this.songbirds.update(dt, snapshot)
    this.butterflies.update(dt, snapshot)
    this.squirrels.update(dt, snapshot)
  }

  dispose(): void {
    this.scene.remove(this.terrain.mesh)
    this.scene.remove(this.props.root)
    this.scene.remove(this.campfire.group)
    this.scene.remove(this.dust.points)
    this.scene.remove(this.skyFlock.mesh)
    for (const mesh of this.songbirds.meshes) this.scene.remove(mesh)
    this.scene.remove(this.butterflies.mesh)
    for (const group of this.squirrels.groups) this.scene.remove(group)
    this.sky.dispose()
    this.terrain.dispose()
    disposeProps(this.props.root)
    this.campfire.dispose()
    this.dust.dispose()
    this.skyFlock.dispose()
    this.songbirds.dispose()
    this.butterflies.dispose()
    this.squirrels.dispose()
    this.occluders.dispose()
    for (const t of this.textures) t.dispose()
  }
}

export async function createPineClearingWorld(ctx: WorldLoadContext): Promise<PineClearingWorld> {
  const { renderer, assets, quality, onProgress } = ctx

  interface Task {
    key: string
    label: string
    weight: number
    start: (report: (fraction: number) => void) => Promise<unknown>
  }
  const tasks: Task[] = []
  const add = (key: string, label: string, weight: number, start: Task['start']): void => {
    tasks.push({ key, label, weight, start })
  }

  add('hdri', 'Raising the sky', 2.5, (rep) => assets.loadHDR(HDRI_URL, rep))
  const textureSpecs: Array<[string, string, boolean]> = [
    ['groundDiffuse', `${TEX}/forrest_ground_01_diff.webp`, true],
    ['groundNormal', `${TEX}/forrest_ground_01_nor.webp`, false],
    ['groundArm', `${TEX}/forrest_ground_01_arm.webp`, false],
    ['pathDiffuse', `${TEX}/stony_dirt_path_diff.webp`, true],
    ['pathNormal', `${TEX}/stony_dirt_path_nor.webp`, false],
    ['pathArm', `${TEX}/stony_dirt_path_arm.webp`, false],
  ]
  for (const [key, url, srgb] of textureSpecs) {
    add(key, 'Laying the forest floor', 1.0, () => assets.loadTexture(url, { srgb, repeat: true, anisotropy: 8 }))
  }
  for (const key of Object.keys(MODELS) as Array<keyof PropModelSources>) {
    add(`model:${key}`, 'Growing the forest', MODEL_WEIGHTS[key], (rep) => assets.loadGLB(MODELS[key], rep))
  }

  const totalWeight = tasks.reduce((acc, t) => acc + t.weight, 0)
  const fractions = new Array<number>(tasks.length).fill(0)
  let lastEmit = -1
  const emit = (label: string): void => {
    const done = tasks.reduce((acc, t, i) => acc + t.weight * fractions[i], 0)
    const p = clamp(done / totalWeight, 0, 0.97)
    if (p - lastEmit > 0.005 || p >= 0.97) {
      lastEmit = p
      onProgress(p, label)
    }
  }

  const settled = await Promise.all(
    tasks.map(async (task, i) => {
      const value = await task.start((f) => {
        fractions[i] = Math.max(fractions[i], clamp(f, 0, 1))
        emit(task.label)
      })
      fractions[i] = 1
      emit(task.label)
      return [task.key, value] as const
    }),
  )
  const res = Object.fromEntries(settled) as Record<string, unknown>
  const hdri = res.hdri as unknown as THREE.DataTexture
  const models = Object.fromEntries(
    (Object.keys(MODELS) as Array<keyof PropModelSources>).map((k) => [k, res[`model:${k}`]]),
  ) as unknown as PropModelSources
  const textures = {
    groundDiffuse: res.groundDiffuse as unknown as THREE.Texture,
    groundNormal: res.groundNormal as unknown as THREE.Texture,
    groundArm: res.groundArm as unknown as THREE.Texture,
    pathDiffuse: res.pathDiffuse as unknown as THREE.Texture,
    pathNormal: res.pathNormal as unknown as THREE.Texture,
    pathArm: res.pathArm as unknown as THREE.Texture,
  }

  onProgress(0.98, 'Shaping the clearing')
  const scene = new THREE.Scene()
  scene.name = 'pine-hollow'

  const sky = new SkyLighting(scene, renderer, hdri, quality)
  const terrain = new Terrain(textures)
  scene.add(terrain.mesh)

  const props = buildProps(models)
  props.applyDensity(quality.density)
  scene.add(props.root)

  const campfire = new Campfire(CAMPFIRE.x, CAMPFIRE.z)
  scene.add(campfire.group)

  const dust = new DustMotes(quality.dust ? 320 : 0, 1)
  dust.setEnabled(quality.dust)
  scene.add(dust.points)

  const occluders = new GodRayOccluders(props.occluders)

  const world = new PineClearingWorld({
    scene,
    sky,
    terrain,
    props,
    campfire,
    dust,
    occluders,
    textures: Object.values(textures),
  })
  world.setQuality(quality)
  onProgress(1, 'Ready')
  return world
}
