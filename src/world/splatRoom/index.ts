import * as THREE from 'three'
import type { SparkRenderer, SplatMesh } from '@sparkjsdev/spark'
import type { World, WorldLoadContext, SpawnPose } from '../World'
import type { QualitySettings } from '../../core/Quality'
import type { GodRaysConfig } from '../../core/PostFX'
import type { WorldBrief } from '../../llm/prompts'
import { clamp } from '../../util/math'
import type { WorldAmbientAudio } from '../../audio/types'

const LOCAL_URL = '/assets/splats/room.spz'
const REMOTE_URL = 'https://storage.googleapis.com/forge-dev-public/painted_bedroom.spz'

/**
 * Framing for room.spz (the "Painted Room" capture, 500k splats, a World Labs
 * Marble scene distributed with Spark's example assets). Spark captures come
 * in arbitrary units and orientation, so the splat mesh is normalized with
 * quaternion.set(1,0,0,0) (OpenCV to OpenGL axes, as in Spark's examples) and
 * the spawn pose and fly bounds are expressed relative to the capture's
 * bounding box:
 *
 * - world box is about 5.2 x 3.6 x 5.8 m, centred on (0.1, -0.84, -1.95)
 * - spawn eye sits 65% up the box (about standing eye height above the floor),
 *   72% toward the +Z wall, looking down the length of the room (-Z)
 * - the fly bounds are a 0.7 m sphere just ahead of the spawn. A bigger sphere
 *   reaches past the captured surface: scanning every 0.6 m offset around the
 *   spawn showed views turning empty (black) beyond about 0.8 m toward the
 *   +Z wall, the side walls, and the floor. Inside this sphere the room stays
 *   visible in every direction, pitch +/- 0.6 rad included.
 *
 * The numbers were tuned with scripts/probe-framing.mjs and a yaw sweep around
 * each candidate position, scoring screenshots by brightness and contrast.
 */
export const ROOM_CONFIG = {
  scale: 0.5,
  position: [0, 0, 0] as [number, number, number],
  spawnFraction: { x: 0.5, y: 0.65, z: 0.72 },
  spawnYaw: 0,
  spawnPitch: 0,
  /** Bounds sphere centre offset from the spawn, in metres. */
  boundsOffset: { x: -0.15, z: -0.3 },
  /** Bounds sphere radius in metres. */
  boundsRadius: 0.7,
  /** Height of the bounds sphere centre above the spawn feet, in metres. */
  boundsLift: 0.35,
}

const ROOM_SUMMARY =
  'A second, separate place: a captured bedroom rendered with Gaussian splatting. Its light is baked into the capture, so there is no day cycle, no wind and no fire here, only the still room as it was recorded.'

const ROOM_AMBIENT = [
  'The painted room hangs around you, every brushstroke fixed in place.',
  'Nothing moves here. The light was recorded once and stays.',
  'The air is held still, like a photograph you can step into.',
]

export function resolveRoomSplatUrl(search: string): string | null {
  // ?splat=<url> overrides the capture, e.g. to try a local export or another hosted scene.
  const override = new URLSearchParams(search).get('splat')
  return override && override.trim() ? override.trim() : null
}

async function resolveSplatUrl(): Promise<string> {
  const override = resolveRoomSplatUrl(window.location.search)
  if (override) return override
  try {
    // HEAD only: a Range request here seeds the HTTP cache with a partial
    // response and the full fetch below then decodes a truncated file.
    const res = await fetch(LOCAL_URL, { method: 'HEAD' })
    const type = (res.headers.get('content-type') ?? '').toLowerCase()
    // A missing file falls through to the SPA index.html, which is text/html.
    if (res.ok && !type.includes('text/html')) return LOCAL_URL
  } catch {
    // fall through to the hosted copy
  }
  return REMOTE_URL
}

export class SplatRoomWorld implements World {
  readonly id = 'splat' as const
  readonly title = 'Painted Room'
  readonly subtitle = 'A captured room you can fly through'
  readonly kind = 'splat' as const
  readonly moveMode = 'fly' as const
  readonly scene: THREE.Scene
  readonly spawn: SpawnPose
  readonly boundsCenter: { x: number; z: number }
  readonly boundsCenterY: number
  readonly boundsRadius: number
  readonly colliders = [] as const
  readonly landmarks = [] as const
  readonly source: 'local' | 'remote' | 'override'
  readonly box: { min: [number, number, number]; max: [number, number, number] }

  private readonly spark: SparkRenderer
  private readonly splat: SplatMesh

  constructor(parts: {
    scene: THREE.Scene
    spark: SparkRenderer
    splat: SplatMesh
    spawn: SpawnPose
    boundsCenter: { x: number; z: number }
    boundsCenterY: number
    boundsRadius: number
    source: 'local' | 'remote' | 'override'
    box: { min: [number, number, number]; max: [number, number, number] }
  }) {
    this.scene = parts.scene
    this.spark = parts.spark
    this.splat = parts.splat
    this.spawn = parts.spawn
    this.boundsCenter = parts.boundsCenter
    this.boundsCenterY = parts.boundsCenterY
    this.boundsRadius = parts.boundsRadius
    this.source = parts.source
    this.box = parts.box
  }

  get numSplats(): number {
    const s = this.splat as unknown as { numSplats?: number }
    return s.numSplats ?? 0
  }

  getGodRays(): GodRaysConfig | null {
    return null
  }

  getWorldBrief(location: string, nearby: string[]): WorldBrief {
    return { title: this.title, summary: ROOM_SUMMARY, location, nearby }
  }

  getAmbientLines(): string[] {
    return ROOM_AMBIENT
  }

  getAmbientAudio(): WorldAmbientAudio {
    // Only a quiet synthesised room tone: the capture is still and has no fire,
    // wind or wildlife.
    return { beds: [{ id: 'room-tone', asset: 'room-tone', gain: 0.15 }], emitters: [] }
  }

  setQuality(quality: QualitySettings): void {
    // Fewer standard deviations shrink every splat quad; lodScale trades detail
    // for fill rate. Spark documents both as the main performance knobs.
    this.spark.maxStdDev = quality.splatMaxStdDev
    this.splat.lodScale = quality.splatLodScale
  }

  update(_dt: number, _time: number, _camera: THREE.PerspectiveCamera): void {
    // Splats carry baked lighting; nothing to animate.
  }

  dispose(): void {
    this.scene.remove(this.splat)
    this.scene.remove(this.spark)
    this.splat.dispose()
    const sparkWithDispose = this.spark as unknown as { dispose?: () => void }
    sparkWithDispose.dispose?.()
    this.scene.clear()
  }
}

export async function createSplatRoomWorld(ctx: WorldLoadContext): Promise<SplatRoomWorld> {
  const { renderer, quality, onProgress } = ctx
  onProgress(0.03, 'Locating the room capture')
  const url = await resolveSplatUrl()
  const source: 'local' | 'remote' | 'override' = url === LOCAL_URL ? 'local' : url === REMOTE_URL ? 'remote' : 'override'

  // Spark is a large module; load it only when the splat world is chosen so
  // the clearing starts without parsing it.
  onProgress(0.05, 'Loading the splat renderer')
  const { SparkRenderer, SplatMesh } = await import('@sparkjsdev/spark')

  const scene = new THREE.Scene()
  scene.name = 'splat-room'
  scene.background = new THREE.Color(0x0c0e12)

  const spark = new SparkRenderer({ renderer, maxStdDev: quality.splatMaxStdDev })
  scene.add(spark)

  const splat = new SplatMesh({
    url,
    lodScale: quality.splatLodScale,
    onProgress: (event) => {
      if (event.total > 0) onProgress(0.08 + 0.82 * clamp(event.loaded / event.total, 0, 1), 'Streaming the room capture')
    },
  })
  // OpenCV (capture) to OpenGL (three.js) axis conversion, per Spark examples.
  splat.quaternion.set(1, 0, 0, 0)
  splat.scale.setScalar(ROOM_CONFIG.scale)
  splat.position.set(...ROOM_CONFIG.position)
  scene.add(splat)

  onProgress(0.9, 'Sorting splats')
  await splat.initialized
  splat.updateMatrixWorld(true)

  const localBox = splat.getBoundingBox()
  const box = localBox.clone().applyMatrix4(splat.matrixWorld)
  const size = box.getSize(new THREE.Vector3())
  const center = box.getCenter(new THREE.Vector3())
  if (!Number.isFinite(size.x) || size.x <= 0 || !Number.isFinite(center.x)) {
    throw new Error('The splat capture has no finite bounds')
  }

  const spawn: SpawnPose = {
    x: box.min.x + size.x * ROOM_CONFIG.spawnFraction.x,
    // Player position is at the feet; the camera sits PLAYER.eyeStand above it.
    y: box.min.y + size.y * ROOM_CONFIG.spawnFraction.y - 1.7,
    z: box.min.z + size.z * ROOM_CONFIG.spawnFraction.z,
    yaw: ROOM_CONFIG.spawnYaw,
    pitch: ROOM_CONFIG.spawnPitch,
  }
  onProgress(1, 'Ready')

  const world = new SplatRoomWorld({
    scene,
    spark,
    splat,
    spawn,
    // The fly bounds test the feet position. The sphere centre sits 0.3 m
    // above the spawn's feet so the player can rise more than they can sink:
    // looking around from the lower half of the room greys out first.
    boundsCenter: { x: spawn.x + ROOM_CONFIG.boundsOffset.x, z: spawn.z + ROOM_CONFIG.boundsOffset.z },
    boundsCenterY: spawn.y + ROOM_CONFIG.boundsLift,
    boundsRadius: ROOM_CONFIG.boundsRadius,
    source,
    box: {
      min: [box.min.x, box.min.y, box.min.z],
      max: [box.max.x, box.max.y, box.max.z],
    },
  })
  world.setQuality(quality)
  return world
}
