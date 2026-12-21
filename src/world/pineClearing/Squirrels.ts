import * as THREE from 'three'
import type { PlayerSnapshot, WorldAudioEvent } from '../../audio/types'
import { terrainHeight } from './terrainMath'
import { buildColoredGeometry, disposeGeometry, type Part } from './faunaGeometry'
import {
  makeSquirrels,
  updateSquirrels,
  type Squirrel,
  type SquirrelPoint,
} from './faunaMath'

const FUR = 0x7a4a2a
const FUR_DARK = 0x5b3620
const BELLY = 0xd9c3a0
const DARK = 0x241a12

function bodyGeometry(): THREE.BufferGeometry {
  const parts: Part[] = [
    { geometry: new THREE.SphereGeometry(1, 8, 6), color: FUR, scale: [0.085, 0.105, 0.15], position: [0, 0.17, -0.01] },
    { geometry: new THREE.SphereGeometry(1, 8, 6), color: BELLY, scale: [0.06, 0.07, 0.105], position: [0, 0.158, 0.02] },
    { geometry: new THREE.SphereGeometry(1, 8, 6), color: FUR, scale: [0.062, 0.064, 0.072], position: [0, 0.255, 0.115] },
    { geometry: new THREE.SphereGeometry(1, 6, 5), color: BELLY, scale: [0.032, 0.03, 0.04], position: [0, 0.235, 0.168] },
    { geometry: new THREE.SphereGeometry(1, 4, 3), color: DARK, scale: [0.012, 0.012, 0.01], position: [0.045, 0.272, 0.155] },
    { geometry: new THREE.SphereGeometry(1, 4, 3), color: DARK, scale: [0.012, 0.012, 0.01], position: [-0.045, 0.272, 0.155] },
    { geometry: new THREE.ConeGeometry(0.022, 0.06, 5), color: FUR_DARK, position: [0.036, 0.325, 0.095] },
    { geometry: new THREE.ConeGeometry(0.022, 0.06, 5), color: FUR_DARK, position: [-0.036, 0.325, 0.095] },
    { geometry: new THREE.SphereGeometry(1, 5, 4), color: FUR, scale: [0.048, 0.06, 0.075], position: [0.07, 0.115, -0.09] },
    { geometry: new THREE.SphereGeometry(1, 5, 4), color: FUR, scale: [0.048, 0.06, 0.075], position: [-0.07, 0.115, -0.09] },
  ]
  const geo = buildColoredGeometry(parts)
  for (const p of parts) p.geometry.dispose()
  return geo
}

function legPairGeometry(legHalfWidth: number, footHalfWidth: number, back: boolean): THREE.BufferGeometry {
  const parts: Part[] = []
  for (const side of [-1, 1]) {
    parts.push({
      geometry: new THREE.BoxGeometry(1, 1, 1),
      color: FUR_DARK,
      scale: [0.03, 0.115, back ? 0.045 : 0.034],
      position: [side * legHalfWidth, -0.058, back ? -0.01 : 0.008],
    })
    parts.push({
      geometry: new THREE.SphereGeometry(1, 5, 4),
      color: FUR_DARK,
      scale: [0.024, 0.02, back ? 0.055 : 0.045],
      position: [side * footHalfWidth, -0.112, back ? 0.012 : 0.03],
    })
  }
  const geo = buildColoredGeometry(parts)
  for (const p of parts) p.geometry.dispose()
  return geo
}

function tailSegmentGeometry(length: number, radius: number): THREE.BufferGeometry {
  const parts: Part[] = [
    {
      geometry: new THREE.SphereGeometry(1, 7, 5),
      color: FUR,
      scale: [radius, length * 0.66, radius],
      position: [0, length * 0.5, 0],
    },
    {
      geometry: new THREE.SphereGeometry(1, 6, 4),
      color: FUR_DARK,
      scale: [radius * 0.55, length * 0.42, radius * 0.42],
      position: [0, length * 0.55, -radius * 0.55],
    },
  ]
  const geo = buildColoredGeometry(parts)
  for (const p of parts) p.geometry.dispose()
  return geo
}

const TAIL_LENGTHS = [0.085, 0.095, 0.09, 0.075]
const TAIL_RADII = [0.045, 0.052, 0.046, 0.03]
const TAIL_BASE_ROT = [-0.9, 0.55, 0.45, 0.35]

interface SquirrelRig {
  group: THREE.Group
  bodyRoot: THREE.Group
  frontLegs: THREE.Mesh
  backLegs: THREE.Mesh
  tailNodes: THREE.Object3D[]
}

/**
 * Two articulated low-poly squirrels on seeded routes: one patrols the fallen
 * log, the other forages at the knoll and the pine roots between hiding
 * spells. Body, leg pairs and a four-segment tail are separate meshes so the
 * legs and tail can swing in the frame loop.
 */
export class Squirrels {
  readonly groups: THREE.Group[] = []
  private readonly squirrels: Squirrel[]
  private readonly trunks: ReadonlyArray<SquirrelPoint>
  private readonly emit: (event: WorldAudioEvent) => void
  private readonly rigs: SquirrelRig[] = []
  private readonly bodyGeo: THREE.BufferGeometry
  private readonly frontLegGeo: THREE.BufferGeometry
  private readonly backLegGeo: THREE.BufferGeometry
  private readonly tailGeos: THREE.BufferGeometry[]
  private readonly material: THREE.MeshStandardMaterial
  private activeCount: number
  private flees = 0
  private climbs = 0
  private readonly climbed = new Set<number>()

  constructor(trunks: ReadonlyArray<SquirrelPoint>, density: number, emit: (event: WorldAudioEvent) => void) {
    this.trunks = trunks
    this.emit = emit
    this.squirrels = makeSquirrels()
    this.activeCount = Math.max(1, Math.min(this.squirrels.length, Math.round(this.squirrels.length * density)))

    this.bodyGeo = bodyGeometry()
    this.frontLegGeo = legPairGeometry(0.055, 0.055, false)
    this.backLegGeo = legPairGeometry(0.066, 0.07, true)
    this.tailGeos = TAIL_LENGTHS.map((len, i) => tailSegmentGeometry(len, TAIL_RADII[i]))
    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.86,
      metalness: 0,
      envMapIntensity: 0.42,
    })
    this.material.name = 'squirrel'
    for (let i = 0; i < this.squirrels.length; i++) this.buildRig()
    this.writeRigs()
  }

  private buildRig(): void {
    const group = new THREE.Group()
    group.name = 'squirrel'
    const bodyRoot = new THREE.Group()
    group.add(bodyRoot)

    const body = new THREE.Mesh(this.bodyGeo, this.material)
    body.castShadow = true
    body.receiveShadow = false
    bodyRoot.add(body)

    const frontLegs = new THREE.Mesh(this.frontLegGeo, this.material)
    frontLegs.position.set(0, 0.135, 0.095)
    frontLegs.castShadow = true
    bodyRoot.add(frontLegs)

    const backLegs = new THREE.Mesh(this.backLegGeo, this.material)
    backLegs.position.set(0, 0.135, -0.095)
    backLegs.castShadow = true
    bodyRoot.add(backLegs)

    const tailRoot = new THREE.Group()
    tailRoot.position.set(0, 0.17, -0.16)
    tailRoot.rotation.x = TAIL_BASE_ROT[0]
    bodyRoot.add(tailRoot)
    const tailNodes: THREE.Object3D[] = [tailRoot]
    let parent: THREE.Object3D = tailRoot
    for (let i = 0; i < this.tailGeos.length; i++) {
      const mesh = new THREE.Mesh(this.tailGeos[i], this.material)
      mesh.castShadow = true
      mesh.receiveShadow = false
      parent.add(mesh)
      if (i < this.tailGeos.length - 1) {
        const next = new THREE.Group()
        next.position.set(0, TAIL_LENGTHS[i], 0)
        next.rotation.x = TAIL_BASE_ROT[i + 1]
        parent.add(next)
        tailNodes.push(next)
        parent = next
      }
    }

    this.rigs.push({ group, bodyRoot, frontLegs, backLegs, tailNodes })
    this.groups.push(group)
  }

  setDensity(fraction: number): void {
    this.activeCount = Math.max(1, Math.min(this.squirrels.length, Math.round(this.squirrels.length * fraction)))
    this.writeRigs()
  }

  update(dt: number, player: PlayerSnapshot): void {
    const active = this.squirrels.slice(0, this.activeCount)
    updateSquirrels(active, dt, player, this.trunks, (type, s) => {
      if (type === 'chatter') {
        this.flees++
        this.emit({
          type: 'chatter',
          position: { x: s.x, y: terrainHeight(s.x, s.z) + 0.3 + s.y, z: s.z },
          gain: 0.6,
        })
      } else {
        this.emit({
          type: 'rustle',
          position: { x: s.x, y: terrainHeight(s.x, s.z) + 0.2, z: s.z },
          gain: 0.32,
        })
      }
    })
    // Count climbs when a squirrel enters the climb mode.
    for (let i = 0; i < active.length; i++) {
      const s = active[i]
      if (s.mode === 'climb' && !this.climbed.has(i)) {
        this.climbed.add(i)
        this.climbs++
      } else if (s.mode !== 'climb' && s.mode !== 'hidden') {
        this.climbed.delete(i)
      }
    }
    this.writeRigs()
  }

  private writeRigs(): void {
    for (let i = 0; i < this.rigs.length; i++) {
      const rig = this.rigs[i]
      const s = this.squirrels[i]
      const active = i < this.activeCount && s.mode !== 'hidden'
      rig.group.visible = active
      if (!active) continue
      rig.group.position.set(s.x, terrainHeight(s.x, s.z) + s.y, s.z)
      rig.group.rotation.y = s.yaw

      if (s.mode === 'forage') {
        rig.bodyRoot.position.y = Math.abs(Math.sin(s.nibble)) * 0.012
        rig.bodyRoot.rotation.x = 0.16 + Math.sin(s.nibble * 2) * 0.04
        rig.frontLegs.rotation.x = -0.8 + Math.sin(s.nibble) * 0.15
        rig.backLegs.rotation.x = 0
      } else if (s.mode === 'climb') {
        rig.bodyRoot.position.y = Math.abs(Math.sin(s.legs)) * 0.02
        rig.bodyRoot.rotation.x = -0.85
        rig.frontLegs.rotation.x = Math.sin(s.legs) * 0.6
        rig.backLegs.rotation.x = -Math.sin(s.legs) * 0.6
      } else {
        const amp = s.mode === 'flee' ? 0.65 : 0.5
        rig.bodyRoot.position.y = Math.abs(Math.sin(s.legs)) * (s.mode === 'flee' ? 0.05 : 0.035)
        rig.bodyRoot.rotation.x = s.mode === 'flee' ? 0.12 : 0.06
        rig.frontLegs.rotation.x = Math.sin(s.legs) * amp
        rig.backLegs.rotation.x = -Math.sin(s.legs) * amp
      }
      const tailAmp = s.mode === 'flee' ? 0.22 : 0.12
      for (let n = 0; n < rig.tailNodes.length; n++) {
        rig.tailNodes[n].rotation.x =
          TAIL_BASE_ROT[n] + Math.sin(s.tail - n * 0.8) * (tailAmp + n * 0.025)
      }
    }
  }

  getDebug(): {
    count: number
    visible: number
    fleeing: number
    hidden: number
    flees: number
    climbs: number
    positions: Array<{ x: number; y: number; z: number }>
  } {
    let visible = 0
    let fleeing = 0
    let hidden = 0
    const positions: Array<{ x: number; y: number; z: number }> = []
    for (let i = 0; i < this.activeCount; i++) {
      const s = this.squirrels[i]
      if (s.mode === 'hidden') {
        hidden++
        continue
      }
      visible++
      if (s.mode === 'flee' || s.mode === 'climb') fleeing++
      positions.push({ x: s.x, y: terrainHeight(s.x, s.z) + s.y, z: s.z })
    }
    return { count: this.activeCount, visible, fleeing, hidden, flees: this.flees, climbs: this.climbs, positions }
  }

  dispose(): void {
    disposeGeometry(this.bodyGeo)
    disposeGeometry(this.frontLegGeo)
    disposeGeometry(this.backLegGeo)
    for (const g of this.tailGeos) disposeGeometry(g)
    this.material.dispose()
  }
}
