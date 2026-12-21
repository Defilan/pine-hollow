import * as THREE from 'three'
import { TAU, mulberry32 } from '../../util/math'
import type { PlayerSnapshot, WorldAudioEvent } from '../../audio/types'
import { terrainHeight } from './terrainMath'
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
  BUTTERFLY_COLORS,
  makeButterflies,
  updateButterflies,
  type Butterfly,
} from './faunaMath'

export const BUTTERFLY_MAX = 12
const BUTTERFLY_SEED = 20261223

function butterflyGeometry(): THREE.BufferGeometry {
  const wing = 0xffffff
  const body = 0x3d3228
  const parts: Part[] = [
    { geometry: new THREE.SphereGeometry(1, 6, 4), color: body, scale: [0.012, 0.012, 0.05] },
    { geometry: new THREE.SphereGeometry(1, 6, 4), color: wing, scale: [0.062, 0.004, 0.042], position: [0.064, 0.005, 0.014] },
    { geometry: new THREE.SphereGeometry(1, 6, 4), color: wing, scale: [0.062, 0.004, 0.042], position: [-0.064, 0.005, 0.014] },
    { geometry: new THREE.SphereGeometry(1, 6, 4), color: wing, scale: [0.046, 0.004, 0.032], position: [0.052, 0.005, -0.028] },
    { geometry: new THREE.SphereGeometry(1, 6, 4), color: wing, scale: [0.046, 0.004, 0.032], position: [-0.052, 0.005, -0.028] },
  ]
  const geo = buildColoredGeometry(parts)
  for (const p of parts) p.geometry.dispose()
  setFlapAttributes(geo, 0.014, 0.07)
  return geo
}

/**
 * All butterflies live in one InstancedMesh: four wing lobes and a body per
 * instance, tinted per butterfly with instanceColor, wings flapped by the
 * shared vertex shader hook.
 */
export class Butterflies {
  readonly mesh: THREE.InstancedMesh
  private list: Butterfly[]
  private readonly geometry: THREE.BufferGeometry
  private readonly material: THREE.MeshStandardMaterial
  private readonly emit: (event: WorldAudioEvent) => void
  private lifts = 0
  private readonly matrix = new THREE.Matrix4()
  private readonly position = new THREE.Vector3()
  private readonly scale = new THREE.Vector3()
  private readonly quat = new THREE.Quaternion()
  private readonly rot = new THREE.Euler()
  private readonly color = new THREE.Color()

  constructor(density: number, emit: (event: WorldAudioEvent) => void) {
    this.emit = emit
    this.list = makeButterflies(mulberry32(BUTTERFLY_SEED), density)
    this.geometry = butterflyGeometry()
    const phases = new Float32Array(BUTTERFLY_MAX)
    const rng = mulberry32(BUTTERFLY_SEED + 1)
    for (let i = 0; i < BUTTERFLY_MAX; i++) phases[i] = rng() * TAU
    setInstancePhase(this.geometry, phases)
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
      metalness: 0,
      envMapIntensity: 0.45,
      side: THREE.DoubleSide,
    })
    this.material.name = 'butterfly'
    applyFlap(this.material, { key: 'butterfly', speed: 27, amplitude: 0.05, timeUniform: faunaTime })
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, BUTTERFLY_MAX)
    this.mesh.name = 'butterflies'
    this.mesh.castShadow = false
    this.mesh.receiveShadow = false
    this.mesh.frustumCulled = false
    this.applyCount()
  }

  private applyCount(): void {
    const active = Math.min(BUTTERFLY_MAX, this.list.length)
    this.mesh.count = active
    for (let i = 0; i < BUTTERFLY_MAX; i++) {
      const c = BUTTERFLY_COLORS[i % BUTTERFLY_COLORS.length]
      if (i < active) {
        this.color.setRGB(c[0], c[1], c[2])
      } else {
        this.color.setRGB(0, 0, 0)
      }
      this.mesh.setColorAt(i, this.color)
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true
    this.writeMatrices()
  }

  setDensity(fraction: number): void {
    this.list = makeButterflies(mulberry32(BUTTERFLY_SEED), fraction)
    this.applyCount()
  }

  update(dt: number, player: PlayerSnapshot): void {
    updateButterflies(this.list, dt, player.x, player.z, (b) => {
      this.lifts++
      this.emit({
        type: 'flutter',
        position: { x: b.x, y: terrainHeight(b.x, b.z) + b.y, z: b.z },
        gain: 0.16,
      })
    })
    this.writeMatrices()
  }

  private writeMatrices(): void {
    const active = Math.min(BUTTERFLY_MAX, this.list.length)
    for (let i = 0; i < active; i++) {
      const b = this.list[i]
      this.position.set(b.x, terrainHeight(b.x, b.z) + b.y, b.z)
      const roll = Math.sin(b.elapsed * 6 + b.phase) * 0.18
      const pitch = b.mode === 'rest' ? 0 : Math.sin(b.elapsed * 4 + b.phase) * 0.1
      this.rot.set(pitch, b.yaw, roll)
      this.quat.setFromEuler(this.rot)
      this.scale.set(b.scale * (b.mode === 'rest' ? 0.55 : 1), b.scale, b.scale)
      this.matrix.compose(this.position, this.quat, this.scale)
      this.mesh.setMatrixAt(i, this.matrix)
    }
    for (let i = active; i < BUTTERFLY_MAX; i++) {
      this.position.set(0, -100, 0)
      this.scale.setScalar(0)
      this.quat.identity()
      this.matrix.compose(this.position, this.quat, this.scale)
      this.mesh.setMatrixAt(i, this.matrix)
    }
    this.mesh.instanceMatrix.needsUpdate = true
  }

  getDebug(): {
    count: number
    airborne: number
    lifts: number
    positions: Array<{ x: number; y: number; z: number }>
  } {
    let airborne = 0
    const positions: Array<{ x: number; y: number; z: number }> = []
    for (const b of this.list) {
      if (b.mode !== 'rest') airborne++
      positions.push({ x: b.x, y: terrainHeight(b.x, b.z) + b.y, z: b.z })
    }
    return { count: this.list.length, airborne, lifts: this.lifts, positions }
  }

  dispose(): void {
    this.mesh.dispose()
    disposeGeometry(this.geometry)
    this.material.dispose()
  }
}
