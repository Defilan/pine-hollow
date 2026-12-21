import * as THREE from 'three'
import { TAU } from '../../util/math'
import type { PlayerSnapshot, WorldAudioEvent } from '../../audio/types'
import {
  applyFlap,
  buildColoredGeometry,
  disposeGeometry,
  faunaTime,
  setFlapAttributes,
  setInstancePhase,
  type Part,
} from './faunaGeometry'
import {
  flightPosition,
  makeSkyFlock,
  makeTransitPath,
  nextTransitStart,
  pickPerch,
  planFlight,
  shouldFlee,
  skyBirdPose,
  transitPose,
  type FlightPlan,
  type Perch,
  type SkyBird,
  type TransitPath,
} from './faunaMath'

const PATROL_MAX = 6
const TRANSIT_MAX = 4
const SONGBIRD_MAX = 5

// Dark silhouette colours; the sun and HDRI provide the rim light.
const ROOK_BODY = 0x1e2128
const ROOK_WING = 0x171a20

function flapBirdGeometry(opts: {
  body: [number, number, number]
  head: [number, number, number]
  wingSpan: number
  wingChord: number
  bodyColor: number
  wingColor: number
  beakColor: number
}): THREE.BufferGeometry {
  const [bw, bh, bl] = opts.body
  const [hw, hh, hl] = opts.head
  const half = opts.wingSpan / 2
  const wingLen = half - bw * 0.4
  const wingMid = bw * 0.4 + wingLen / 2
  const parts: Part[] = [
    { geometry: new THREE.SphereGeometry(1, 8, 6), color: opts.bodyColor, scale: [bw, bh, bl] },
    { geometry: new THREE.SphereGeometry(1, 8, 6), color: opts.bodyColor, scale: [hw, hh, hl], position: [0, bh * 0.35, bl * 1.02] },
    {
      geometry: new THREE.ConeGeometry(hw * 0.4, hl * 1.7, 5),
      color: opts.beakColor,
      rotation: [Math.PI / 2, 0, 0],
      position: [0, bh * 0.3, bl * 1.02 + hl * 1.25],
    },
    { geometry: new THREE.BoxGeometry(bw * 1.2, bh * 0.22, bl * 0.85), color: opts.bodyColor, position: [0, 0, -bl * 1.45] },
    { geometry: new THREE.BoxGeometry(wingLen, bh * 0.16, opts.wingChord), color: opts.wingColor, position: [wingMid, bh * 0.25, 0.02], rotation: [0, 0, 0.09] },
    { geometry: new THREE.BoxGeometry(wingLen, bh * 0.16, opts.wingChord), color: opts.wingColor, position: [-wingMid, bh * 0.25, 0.02], rotation: [0, 0, -0.09] },
  ]
  const geo = buildColoredGeometry(parts)
  for (const p of parts) p.geometry.dispose()
  setFlapAttributes(geo, bw * 0.5)
  return geo
}

function foldedSongbirdGeometry(): THREE.BufferGeometry {
  const body = 0xb8b0a4
  const breast = 0xd6cbbb
  const wing = 0x8b8378
  const dark = 0x3a332c
  const parts: Part[] = [
    { geometry: new THREE.SphereGeometry(1, 8, 6), color: body, scale: [0.055, 0.06, 0.085], position: [0, 0.09, 0] },
    { geometry: new THREE.SphereGeometry(1, 8, 6), color: breast, scale: [0.04, 0.046, 0.034], position: [0, 0.088, 0.05] },
    { geometry: new THREE.SphereGeometry(1, 8, 6), color: body, scale: [0.04, 0.04, 0.044], position: [0, 0.163, 0.062] },
    { geometry: new THREE.ConeGeometry(0.012, 0.042, 5), color: dark, rotation: [Math.PI / 2, 0, 0], position: [0, 0.158, 0.117] },
    { geometry: new THREE.BoxGeometry(0.045, 0.012, 0.11), color: wing, rotation: [-0.35, 0, 0], position: [0, 0.1, -0.1] },
    { geometry: new THREE.BoxGeometry(0.018, 0.052, 0.09), color: wing, rotation: [0, 0, -0.28], position: [0.05, 0.105, -0.012] },
    { geometry: new THREE.BoxGeometry(0.018, 0.052, 0.09), color: wing, rotation: [0, 0, 0.28], position: [-0.05, 0.105, -0.012] },
  ]
  const geo = buildColoredGeometry(parts)
  for (const p of parts) p.geometry.dispose()
  return geo
}

function flyingSongbirdGeometry(): THREE.BufferGeometry {
  return flapBirdGeometry({
    body: [0.035, 0.034, 0.07],
    head: [0.022, 0.022, 0.026],
    wingSpan: 0.3,
    wingChord: 0.085,
    bodyColor: 0x8f877a,
    wingColor: 0x746d62,
    beakColor: 0x2e2822,
  })
}

// ---------------------------------------------------------------- sky flock

export class SkyFlock {
  readonly mesh: THREE.InstancedMesh
  private readonly birds: SkyBird[]
  private readonly rng: () => number
  private readonly geometry: THREE.BufferGeometry
  private readonly material: THREE.MeshStandardMaterial
  private activePatrol = PATROL_MAX
  private elapsed = 0
  private transit: TransitPath | null = null
  private nextStart: number
  private readonly matrix = new THREE.Matrix4()
  private readonly position = new THREE.Vector3()
  private readonly scale = new THREE.Vector3()
  private readonly yawQuat = new THREE.Quaternion()
  private readonly rollQuat = new THREE.Quaternion()
  private readonly rot = new THREE.Euler()
  private readonly zAxis = new THREE.Vector3(0, 0, 1)

  constructor(rng: () => number) {
    this.rng = rng
    this.birds = makeSkyFlock(rng, PATROL_MAX)
    this.nextStart = nextTransitStart(0, rng)
    this.geometry = flapBirdGeometry({
      body: [0.09, 0.08, 0.3],
      head: [0.055, 0.055, 0.07],
      wingSpan: 1.5,
      wingChord: 0.3,
      bodyColor: ROOK_BODY,
      wingColor: ROOK_WING,
      beakColor: 0x2a2b2f,
    })
    const phases = new Float32Array(PATROL_MAX + TRANSIT_MAX)
    for (let i = 0; i < phases.length; i++) phases[i] = rng() * TAU
    setInstancePhase(this.geometry, phases)
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0,
      envMapIntensity: 0.3,
      side: THREE.DoubleSide,
    })
    this.material.name = 'sky-bird'
    applyFlap(this.material, { key: 'sky-bird', speed: 7.5, amplitude: 0.55, timeUniform: faunaTime })
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, PATROL_MAX + TRANSIT_MAX)
    this.mesh.name = 'sky-birds'
    this.mesh.castShadow = false
    this.mesh.receiveShadow = false
    this.mesh.frustumCulled = false
    this.writeMatrices()
  }

  setDensity(fraction: number): void {
    this.activePatrol = Math.max(1, Math.min(PATROL_MAX, Math.round(PATROL_MAX * fraction)))
  }

  update(dt: number): void {
    this.elapsed += dt
    if (this.elapsed >= this.nextStart) {
      this.transit = makeTransitPath(this.rng, this.elapsed)
      this.nextStart = nextTransitStart(this.elapsed, this.rng)
    }
    if (this.transit && this.elapsed > this.transit.startTime + this.transit.duration) {
      this.transit = null
    }
    this.writeMatrices()
  }

  private setInstance(index: number, x: number, y: number, z: number, yaw: number, bank: number, scale: number): void {
    this.position.set(x, y, z)
    this.rot.set(0, yaw, 0)
    this.yawQuat.setFromEuler(this.rot)
    this.rollQuat.setFromAxisAngle(this.zAxis, bank)
    this.yawQuat.multiply(this.rollQuat)
    this.scale.setScalar(scale)
    this.matrix.compose(this.position, this.yawQuat, this.scale)
    this.mesh.setMatrixAt(index, this.matrix)
  }

  private writeMatrices(): void {
    for (let i = 0; i < PATROL_MAX; i++) {
      if (i < this.activePatrol) {
        const pose = skyBirdPose(this.birds[i], this.elapsed)
        const s = 1.55 + (this.birds[i].seed % 1) * 0.35
        this.setInstance(i, pose.position.x, pose.position.y, pose.position.z, pose.yaw, pose.bank, s)
      } else {
        this.setInstance(i, 0, -100, 0, 0, 0, 0)
      }
    }
    for (let m = 0; m < TRANSIT_MAX; m++) {
      const pose = this.transit ? transitPose(this.transit, this.elapsed, m) : null
      const index = PATROL_MAX + m
      if (pose) this.setInstance(index, pose.position.x, pose.position.y, pose.position.z, pose.yaw, pose.bank, 1.45)
      else this.setInstance(index, 0, -100, 0, 0, 0, 0)
    }
    this.mesh.instanceMatrix.needsUpdate = true
  }

  getPositions(): Array<{ x: number; y: number; z: number }> {
    const out: Array<{ x: number; y: number; z: number }> = []
    for (let i = 0; i < this.activePatrol; i++) {
      const pose = skyBirdPose(this.birds[i], this.elapsed)
      out.push(pose.position)
    }
    if (this.transit) {
      for (let m = 0; m < TRANSIT_MAX; m++) {
        const pose = transitPose(this.transit, this.elapsed, m)
        if (pose) out.push(pose.position)
      }
    }
    return out
  }

  dispose(): void {
    this.mesh.dispose()
    disposeGeometry(this.geometry)
    this.material.dispose()
  }
}

// ----------------------------------------------------------------- songbirds

interface Songbird {
  index: number
  species: number
  perch: Perch | null
  flight: FlightPlan | null
  state: 'perch' | 'flee' | 'hidden'
  nextSingAt: number
  respawnAt: number
  yaw: number
}

// Songbirds start at least this far from the clearing spawn point.
const SPAWN_X = 2.4
const SPAWN_Z = 15.5

const SPECIES_TINTS: Array<[number, number, number]> = [
  [1.0, 0.74, 0.58], // robin
  [0.56, 0.72, 1.0], // bluebird
  [0.95, 0.95, 0.92], // chickadee
  [1.0, 0.96, 0.46], // goldfinch
  [0.82, 0.68, 0.54], // wren
]

export class Songbirds {
  private readonly perched: THREE.InstancedMesh
  private readonly flying: THREE.InstancedMesh
  private readonly perchedGeo: THREE.BufferGeometry
  private readonly flyingGeo: THREE.BufferGeometry
  private readonly perchedMat: THREE.MeshStandardMaterial
  private readonly flyingMat: THREE.MeshStandardMaterial
  private readonly birds: Songbird[] = []
  private readonly perches: ReadonlyArray<Perch>
  private readonly rng: () => number
  private readonly emit: (event: WorldAudioEvent) => void
  private activeCount: number
  private elapsed = 0
  private flushes = 0
  private chirps = 0
  private readonly matrix = new THREE.Matrix4()
  private readonly position = new THREE.Vector3()
  private readonly scale = new THREE.Vector3()
  private readonly quat = new THREE.Quaternion()
  private readonly rot = new THREE.Euler()
  private readonly tint = new THREE.Color()

  constructor(perches: ReadonlyArray<Perch>, rng: () => number, density: number, emit: (event: WorldAudioEvent) => void) {
    this.perches = perches
    this.rng = rng
    this.emit = emit
    this.activeCount = Math.max(1, Math.min(SONGBIRD_MAX, Math.round(SONGBIRD_MAX * density)))

    this.perchedGeo = foldedSongbirdGeometry()
    this.flyingGeo = flyingSongbirdGeometry()
    const phases = new Float32Array(SONGBIRD_MAX)
    for (let i = 0; i < SONGBIRD_MAX; i++) phases[i] = rng() * TAU
    setInstancePhase(this.flyingGeo, phases)
    this.perchedMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, envMapIntensity: 0.5 })
    this.perchedMat.name = 'songbird-perched'
    this.flyingMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, envMapIntensity: 0.5, side: THREE.DoubleSide })
    this.flyingMat.name = 'songbird-flying'
    applyFlap(this.flyingMat, { key: 'songbird', speed: 16, amplitude: 0.12, timeUniform: faunaTime })

    this.perched = new THREE.InstancedMesh(this.perchedGeo, this.perchedMat, SONGBIRD_MAX)
    this.perched.name = 'songbirds-perched'
    this.perched.castShadow = true
    this.perched.receiveShadow = true
    this.perched.frustumCulled = false
    this.flying = new THREE.InstancedMesh(this.flyingGeo, this.flyingMat, SONGBIRD_MAX)
    this.flying.name = 'songbirds-flying'
    this.flying.castShadow = true
    this.flying.receiveShadow = false
    this.flying.frustumCulled = false

    const used = new Set<number>()
    for (let i = 0; i < SONGBIRD_MAX; i++) {
      const species = i % SPECIES_TINTS.length
      const t = SPECIES_TINTS[species]
      this.tint.setRGB(t[0], t[1], t[2])
      this.perched.setColorAt(i, this.tint)
      this.flying.setColorAt(i, this.tint)
      const bird: Songbird = {
        index: i,
        species,
        perch: null,
        flight: null,
        state: 'hidden',
        nextSingAt: 0.3 + i * 0.25,
        respawnAt: 0,
        yaw: rng() * TAU,
      }
      if (i < this.activeCount) {
        const perch = this.findPerch(SPAWN_X, SPAWN_Z, 6, used)
        if (perch) {
          bird.perch = perch
          bird.state = 'perch'
          used.add(perch.id)
        } else {
          bird.respawnAt = 2 + i
        }
      }
      this.birds.push(bird)
    }
    if (this.perched.instanceColor) this.perched.instanceColor.needsUpdate = true
    if (this.flying.instanceColor) this.flying.instanceColor.needsUpdate = true
    this.writeMatrices()
  }

  get meshes(): THREE.Object3D[] {
    return [this.perched, this.flying]
  }

  private findPerch(playerX: number, playerZ: number, minDist: number, used: Set<number>): Perch | null {
    for (let attempt = 0; attempt < 4; attempt++) {
      const perch = pickPerch(this.perches, this.rng, playerX, playerZ, minDist)
      if (perch && !used.has(perch.id)) return perch
    }
    // Fall back to any unused perch that clears the minimum distance once.
    const candidates = this.perches.filter((p) => !used.has(p.id) && Math.hypot(p.x - playerX, p.z - playerZ) >= minDist)
    if (candidates.length === 0) return null
    return candidates[Math.min(candidates.length - 1, Math.floor(this.rng() * candidates.length))]
  }

  setDensity(fraction: number): void {
    this.activeCount = Math.max(1, Math.min(SONGBIRD_MAX, Math.round(SONGBIRD_MAX * fraction)))
    const used = new Set<number>()
    for (const bird of this.birds) {
      if (bird.index >= this.activeCount) {
        bird.state = 'hidden'
        bird.perch = null
        bird.flight = null
        continue
      }
      if (bird.state === 'hidden' && !bird.perch) {
        const perch = this.findPerch(SPAWN_X, SPAWN_Z, 6, used)
        if (perch) {
          bird.perch = perch
          bird.state = 'perch'
          bird.nextSingAt = this.elapsed + 0.4 + bird.index * 0.2
        }
      }
      if (bird.perch) used.add(bird.perch.id)
    }
    this.writeMatrices()
  }

  update(dt: number, player: PlayerSnapshot): void {
    if (dt <= 0) return
    this.elapsed += dt
    const used = new Set<number>()
    for (const bird of this.birds) {
      if (bird.index < this.activeCount && bird.state === 'perch' && bird.perch) used.add(bird.perch.id)
    }
    for (const bird of this.birds) {
      if (bird.index >= this.activeCount) continue
      if (bird.state === 'hidden') {
        if (this.elapsed >= bird.respawnAt) {
          const perch = this.findPerch(player.x, player.z, 12, used)
          if (perch) {
            bird.perch = perch
            bird.state = 'perch'
            bird.yaw = this.rng() * TAU
            bird.nextSingAt = this.elapsed + 0.6 + this.rng() * 2
            used.add(perch.id)
          } else {
            bird.respawnAt = this.elapsed + 5
          }
        }
      } else if (bird.state === 'perch' && bird.perch) {
        const p = bird.perch
        if (shouldFlee('bird', p.x - player.x, p.z - player.z, player.speed)) {
          // Flush radius is larger than the model's detail budget: at this
          // distance the silhouette and motion read as a bird.
          this.emit({ type: 'flutter', position: { x: p.x, y: p.y + 0.1, z: p.z }, gain: 0.5 })
          this.flushes++
          used.delete(p.id)
          const target = this.findPerch(player.x, player.z, 18, used)
          if (target) {
            bird.flight = planFlight(p, target, this.elapsed, this.rng)
            bird.state = 'flee'
            bird.yaw = Math.atan2(target.x - p.x, target.z - p.z)
            used.add(target.id)
          } else {
            bird.state = 'hidden'
            bird.perch = null
            bird.respawnAt = this.elapsed + 12 + this.rng() * 18
          }
        } else if (this.elapsed >= bird.nextSingAt) {
          this.emit({
            type: 'chirp',
            position: { x: p.x, y: p.y + 0.12, z: p.z },
            variant: bird.species % 4,
            gain: 0.5,
            rate: 0.94 + this.rng() * 0.14,
          })
          this.chirps++
          bird.nextSingAt = this.elapsed + 3.5 + this.rng() * 5.5
        }
      } else if (bird.state === 'flee' && bird.flight) {
        const u = (this.elapsed - bird.flight.startTime) / bird.flight.duration
        if (u >= 1) {
          bird.perch = bird.flight.to
          bird.flight = null
          bird.state = 'perch'
          bird.yaw = this.rng() * TAU
          bird.nextSingAt = this.elapsed + 1 + this.rng() * 3.5
          used.add(bird.perch.id)
        }
      }
    }
    this.writeMatrices()
  }

  private writeMatrices(): void {
    for (let i = 0; i < SONGBIRD_MAX; i++) {
      const bird = this.birds[i]
      if (bird && bird.state === 'perch' && bird.perch && bird.index < this.activeCount) {
        const p = bird.perch
        const sway = Math.sin(this.elapsed * 1.4 + i * 2.1) * 0.035
        this.position.set(p.x, p.y - 0.03, p.z)
        this.rot.set(0, bird.yaw, sway)
        this.quat.setFromEuler(this.rot)
        this.scale.setScalar(0.95 + (bird.species % 3) * 0.08)
        this.matrix.compose(this.position, this.quat, this.scale)
        this.perched.setMatrixAt(i, this.matrix)
        this.scale.setScalar(0)
        this.matrix.compose(this.position, this.quat, this.scale)
        this.flying.setMatrixAt(i, this.matrix)
      } else if (bird && bird.state === 'flee' && bird.flight && bird.index < this.activeCount) {
        const u = Math.min(1, Math.max(0, (this.elapsed - bird.flight.startTime) / bird.flight.duration))
        const pos = flightPosition(bird.flight, u)
        this.position.set(pos.x, pos.y, pos.z)
        this.rot.set(0, bird.yaw, 0)
        this.quat.setFromEuler(this.rot)
        this.scale.setScalar(1)
        this.matrix.compose(this.position, this.quat, this.scale)
        this.flying.setMatrixAt(i, this.matrix)
        this.scale.setScalar(0)
        this.matrix.compose(this.position, this.quat, this.scale)
        this.perched.setMatrixAt(i, this.matrix)
      } else {
        this.position.set(0, -100, 0)
        this.rot.set(0, 0, 0)
        this.quat.setFromEuler(this.rot)
        this.scale.setScalar(0)
        this.matrix.compose(this.position, this.quat, this.scale)
        this.perched.setMatrixAt(i, this.matrix)
        this.flying.setMatrixAt(i, this.matrix)
      }
    }
    this.perched.instanceMatrix.needsUpdate = true
    this.flying.instanceMatrix.needsUpdate = true
  }

  getDebug(): {
    perched: number
    flying: number
    flushes: number
    chirps: number
    perchedPositions: Array<{ x: number; y: number; z: number }>
  } {
    let perched = 0
    let flying = 0
    const perchedPositions: Array<{ x: number; y: number; z: number }> = []
    for (const bird of this.birds) {
      if (bird.index >= this.activeCount) continue
      if (bird.state === 'perch' && bird.perch) {
        perched++
        perchedPositions.push({ x: bird.perch.x, y: bird.perch.y, z: bird.perch.z })
      } else if (bird.state === 'flee') {
        flying++
      }
    }
    return { perched, flying, flushes: this.flushes, chirps: this.chirps, perchedPositions }
  }

  dispose(): void {
    this.perched.dispose()
    this.flying.dispose()
    disposeGeometry(this.perchedGeo)
    disposeGeometry(this.flyingGeo)
    this.perchedMat.dispose()
    this.flyingMat.dispose()
  }
}
