import * as THREE from 'three'
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js'
import type { CircleCollider } from '../../controls/controllerMath'
import { TAU, lerp, mulberry32 } from '../../util/math'
import { applyWind, type WindOptions } from './wind'
import {
  CAMPFIRE,
  FALLEN_LOG,
  FERN_SEA,
  TERRAIN_HALF,
  nearestPathPoint,
  pathMask,
  terrainHeight,
} from './terrainMath'
import { createGrassMaterial, createGrassTuftGeometry } from './Grass'
import type { OccluderSpec } from './Occluders'

export interface PropModelSources {
  tree: GLTF
  treeLod: GLTF
  fir: GLTF
  firLod: GLTF
  log: GLTF
  roots: GLTF
  boulder: GLTF
  fern: GLTF
  nettle: GLTF
  periwinkle: GLTF
}

export interface PropSet {
  root: THREE.Group
  colliders: CircleCollider[]
  /** Objects whose instance count scales with the density quality setting. */
  scalable: Array<{ mesh: THREE.InstancedMesh; full: number }>
  /** Trunk/canopy specs for the god-ray silhouette scene. */
  occluders: OccluderSpec[]
  applyDensity(fraction: number): void
}

interface Template {
  geometry: THREE.BufferGeometry
  material: THREE.MeshStandardMaterial
}

interface Placement {
  x: number
  z: number
  yaw: number
  scale: number
  tint?: THREE.Color
}

type Role = 'solid' | 'leaf'

const windByModel: Record<string, WindOptions> = {
  tree: { key: 'tree-leaves', amplitude: 0.16, frequency: 1.05, weightByHeight: 0.16 },
  treeLod: { key: 'tree-leaves-lod', amplitude: 0.16, frequency: 1.05, weightByHeight: 0.16 },
  fir: { key: 'fir', amplitude: 0.07, frequency: 1.2, weightByHeight: 0.28 },
  firLod: { key: 'fir-lod', amplitude: 0.07, frequency: 1.2, weightByHeight: 0.28 },
  fern: { key: 'fern', amplitude: 0.045, frequency: 1.5, weightByHeight: 1.1 },
  nettle: { key: 'nettle', amplitude: 0.03, frequency: 1.7, weightByHeight: 1.7 },
  periwinkle: { key: 'periwinkle', amplitude: 0.022, frequency: 1.8, weightByHeight: 3.2 },
}

// Hand-placed hero trees around the clearing: [x, z, scale].
const HERO_TREES: ReadonlyArray<readonly [number, number, number]> = [
  [-11.5, 5.5, 1.05],
  [-14.5, -2.5, 1.15],
  [-5.5, 12.5, 0.95],
  [10.5, 8.5, 1.0],
  [12.5, -3.5, 1.1],
  [7.5, -12.5, 1.0],
  [-14.0, -13.5, 1.1],
  [0.5, -15.0, 1.0],
  [16.0, 3.5, 0.9],
  [3.9, 18.8, 0.86],
]

const HERO_FIRS: ReadonlyArray<readonly [number, number, number]> = [
  [-8.5, 11.2, 1.5],
  [-13.2, -6.6, 1.5],
  [13.6, 7.0, 1.6],
  [9.0, -11.5, 1.45],
  [-2.5, -12.5, 1.55],
  [5.6, 12.8, 1.35],
  [-16.0, 9.5, 1.6],
  [15.6, -9.0, 1.5],
  [2.0, -18.0, 1.65],
]

// Boulders: [x, z, scale]. Three of them form the knoll outcrop.
const BOULDERS: ReadonlyArray<readonly [number, number, number]> = [
  [-9.2, -10.2, 1.25],
  [-11.0, -8.7, 0.9],
  [-8.3, -8.1, 0.6],
  [1.7, 6.9, 0.42],
  [10.0, -2.0, 0.75],
  [-2.4, -6.2, 0.5],
  [13.0, 5.4, 0.85],
]

export const PROP_BOUNDS_RADIUS = 24.5

function computeUnionBounds(templates: Template[]): THREE.Box3 {
  const box = new THREE.Box3()
  for (const t of templates) {
    t.geometry.computeBoundingBox()
    if (t.geometry.boundingBox) box.union(t.geometry.boundingBox)
  }
  return box
}

function prepareMaterial(src: THREE.Material, role: Role, wind: WindOptions | undefined): THREE.MeshStandardMaterial {
  const m = src.clone() as THREE.MeshStandardMaterial
  m.envMapIntensity = 0.62
  if (m.map) m.map.anisotropy = 4
  if (role === 'leaf') {
    // Blended foliage sorts badly and fights shadows. Cutout (alpha test) with
    // depth writes is the standard real-time choice for leaves and ferns.
    if (m.transparent || m.alphaTest === 0) {
      m.alphaTest = Math.max(m.alphaTest, 0.35)
      m.transparent = false
      m.depthWrite = true
    }
    m.side = THREE.DoubleSide
    if (wind) applyWind(m, wind)
  }
  return m
}

function bakeTemplates(gltf: GLTF, modelKey: string): Template[] {
  const templates: Template[] = []
  const wind = windByModel[modelKey]
  gltf.scene.updateMatrixWorld(true)
  const rootInv = new THREE.Matrix4().copy(gltf.scene.matrixWorld).invert()
  gltf.scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh
    if (!mesh.isMesh) return
    const srcMat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material
    const matName = (srcMat.name ?? '').toLowerCase()
    const isFoliage = srcMat.transparent || /leaf|leaves|fern|nettle|periwinkle|twig/.test(matName)
    // Fir needles are opaque twig meshes; only alpha/blended foliage sways.
    const role: Role = isFoliage && !(modelKey.startsWith('fir') && !srcMat.transparent) ? 'leaf' : 'solid'
    const geometry = mesh.geometry.clone()
    const relative = new THREE.Matrix4().multiplyMatrices(rootInv, mesh.matrixWorld)
    geometry.applyMatrix4(relative)
    geometry.computeBoundingBox()
    geometry.computeBoundingSphere()
    const material = prepareMaterial(srcMat, role, wind)
    templates.push({ geometry, material })
  })
  return templates
}

function addInstanced(
  group: THREE.Group,
  templates: Template[],
  placements: Placement[],
  options: { name: string; castShadow: boolean; receiveShadow: boolean; scalable: boolean; count?: number; scalableList?: PropSet['scalable'] },
): THREE.InstancedMesh[] {
  const bounds = computeUnionBounds(templates)
  const isScalable = options.scalable
  const meshes: THREE.InstancedMesh[] = []
  // Sort so that lowering the instance count keeps the first placements, which
  // callers order by importance (hero first, distant ring last).
  for (const tpl of templates) {
    const im = new THREE.InstancedMesh(tpl.geometry, tpl.material, placements.length)
    const m4 = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const e = new THREE.Euler()
    const s = new THREE.Vector3()
    const p = new THREE.Vector3()
    for (let i = 0; i < placements.length; i++) {
      const pl = placements[i]
      const groundY = terrainHeight(pl.x, pl.z)
      const y = groundY - bounds.min.y * pl.scale
      e.set(0, pl.yaw, 0)
      q.setFromEuler(e)
      p.set(pl.x, y, pl.z)
      s.setScalar(pl.scale)
      m4.compose(p, q, s)
      im.setMatrixAt(i, m4)
      if (pl.tint) im.setColorAt(i, pl.tint)
    }
    im.instanceMatrix.needsUpdate = true
    if (im.instanceColor) im.instanceColor.needsUpdate = true
    im.castShadow = options.castShadow
    im.receiveShadow = options.receiveShadow
    im.name = `${options.name}:${tpl.material.name}`
    im.computeBoundingSphere()
    group.add(im)
    if (isScalable) {
      im.count = options.count ?? placements.length
      options.scalableList?.push({ mesh: im, full: placements.length })
    }
    meshes.push(im)
  }
  return meshes
}

function distToColliders(x: number, z: number, colliders: ReadonlyArray<CircleCollider>): number {
  let best = Infinity
  for (const c of colliders) {
    const d = Math.hypot(x - c.x, z - c.z) - c.radius
    if (d < best) best = d
  }
  return best
}

interface ScatterOptions {
  count: number
  rMin: number
  rMax: number
  gap: number
  colliders: ReadonlyArray<CircleCollider>
  /** Optional cluster centre; radius comes from rMin/rMax around it. */
  center?: { x: number; z: number }
  pathLimit?: number
}

function scatter(rng: () => number, opts: ScatterOptions): Array<{ x: number; z: number }> {
  const out: Array<{ x: number; z: number }> = []
  const cx = opts.center?.x ?? 0
  const cz = opts.center?.z ?? 0
  const pathLimit = opts.pathLimit ?? 0.12
  let attempts = 0
  while (out.length < opts.count && attempts < opts.count * 40) {
    attempts++
    const angle = rng() * TAU
    const r = Math.sqrt(lerp(opts.rMin * opts.rMin, opts.rMax * opts.rMax, rng()))
    const x = cx + Math.cos(angle) * r
    const z = cz + Math.sin(angle) * r
    if (Math.abs(x) > TERRAIN_HALF - 3 || Math.abs(z) > TERRAIN_HALF - 3) continue
    if (pathMask(x, z) > pathLimit) continue
    if (Math.hypot(x - CAMPFIRE.x, z - CAMPFIRE.z) < 2.1) continue
    if (Math.hypot(x - FALLEN_LOG.x, z - FALLEN_LOG.z) < 2.7) continue
    if (distToColliders(x, z, opts.colliders) < opts.gap) continue
    out.push({ x, z })
  }
  return out
}

function tint(rng: () => number, spread = 0.14): THREE.Color {
  const v = 1 + (rng() * 2 - 1) * spread
  return new THREE.Color(v * (1 + (rng() - 0.5) * 0.06), v, v * (1 + (rng() - 0.5) * 0.08))
}

export function buildProps(models: PropModelSources): PropSet {
  const root = new THREE.Group()
  root.name = 'props'
  const colliders: CircleCollider[] = []
  const scalable: PropSet['scalable'] = []

  const templ = {
    tree: bakeTemplates(models.tree, 'tree'),
    treeLod: bakeTemplates(models.treeLod, 'treeLod'),
    fir: bakeTemplates(models.fir, 'fir'),
    firLod: bakeTemplates(models.firLod, 'firLod'),
    log: bakeTemplates(models.log, 'log'),
    roots: bakeTemplates(models.roots, 'roots'),
    boulder: bakeTemplates(models.boulder, 'boulder'),
    fern: bakeTemplates(models.fern, 'fern'),
    nettle: bakeTemplates(models.nettle, 'nettle'),
    periwinkle: bakeTemplates(models.periwinkle, 'periwinkle'),
  }

  // --- structured props (trees, firs, log, roots, boulders) -----------------
  const rng = mulberry32(20261221)

  const heroTreePlacements: Placement[] = HERO_TREES.map(([x, z, scale]) => ({ x, z, scale, yaw: rng() * TAU }))
  addInstanced(root, templ.tree, heroTreePlacements, { name: 'tree-hero', castShadow: true, receiveShadow: true, scalable: false })
  for (const p of heroTreePlacements) colliders.push({ x: p.x, z: p.z, radius: 0.5 * p.scale })

  const heroFirPlacements: Placement[] = HERO_FIRS.map(([x, z, scale]) => ({ x, z, scale, yaw: rng() * TAU }))
  addInstanced(root, templ.fir, heroFirPlacements, { name: 'fir-hero', castShadow: true, receiveShadow: true, scalable: false })
  for (const p of heroFirPlacements) colliders.push({ x: p.x, z: p.z, radius: 0.42 * p.scale })

  // Outer ring: low-detail tree variants, dense enough to close the horizon
  // behind the fog. Kept in a separate instanced group so density can thin it.
  const outerTrees: Placement[] = []
  let guard = 0
  while (outerTrees.length < 18 && guard++ < 2000) {
    const angle = rng() * TAU
    const r = 21 + rng() * 11
    const x = Math.cos(angle) * r
    const z = Math.sin(angle) * r
    if (nearestPathPoint(x, z).dist < 3.2) continue
    // Keep the exit corridor along the spawn path open.
    if (z > 14 && Math.abs(x - 2.6) < 4) continue
    outerTrees.push({ x, z, scale: 1.05 + rng() * 0.45, yaw: rng() * TAU })
  }
  // Nearest outer trees first so a reduced count still keeps a full ring.
  outerTrees.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))
  addInstanced(root, templ.treeLod, outerTrees, { name: 'tree-outer', castShadow: false, receiveShadow: true, scalable: true, scalableList: scalable })
  for (const p of outerTrees) if (Math.hypot(p.x, p.z) < PROP_BOUNDS_RADIUS + 2) colliders.push({ x: p.x, z: p.z, radius: 0.55 * p.scale })

  const outerFirs: Placement[] = []
  guard = 0
  while (outerFirs.length < 12 && guard++ < 2000) {
    const angle = rng() * TAU
    const r = 22 + rng() * 10
    const x = Math.cos(angle) * r
    const z = Math.sin(angle) * r
    if (nearestPathPoint(x, z).dist < 3.2) continue
    outerFirs.push({ x, z, scale: 1.6 + rng() * 0.6, yaw: rng() * TAU })
  }
  outerFirs.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))
  addInstanced(root, templ.firLod, outerFirs, { name: 'fir-outer', castShadow: false, receiveShadow: true, scalable: true, scalableList: scalable })
  for (const p of outerFirs) if (Math.hypot(p.x, p.z) < PROP_BOUNDS_RADIUS + 2) colliders.push({ x: p.x, z: p.z, radius: 0.42 * p.scale })

  // Fallen log landmark, with three colliders along its axis.
  addInstanced(root, templ.log, [{ x: FALLEN_LOG.x, z: FALLEN_LOG.z, yaw: FALLEN_LOG.yaw, scale: 1.0 }], {
    name: 'falling-log',
    castShadow: true,
    receiveShadow: true,
    scalable: false,
  })
  for (const offset of [-1.5, 0, 1.5]) {
    colliders.push({
      x: FALLEN_LOG.x + Math.cos(FALLEN_LOG.yaw) * offset,
      z: FALLEN_LOG.z - Math.sin(FALLEN_LOG.yaw) * offset,
      radius: 0.62,
    })
  }

  addInstanced(
    root,
    templ.roots,
    [
      { x: -10.6, z: 4.4, yaw: 0.4, scale: 1.0 },
      { x: 11.4, z: 7.9, yaw: 2.1, scale: 0.9 },
    ],
    { name: 'pine-roots', castShadow: true, receiveShadow: true, scalable: false },
  )

  const boulderPlacements: Placement[] = BOULDERS.map(([x, z, scale]) => ({ x, z, scale, yaw: rng() * TAU }))
  addInstanced(root, templ.boulder, boulderPlacements, { name: 'boulders', castShadow: true, receiveShadow: true, scalable: false })
  for (const p of boulderPlacements) colliders.push({ x: p.x, z: p.z, radius: 0.95 * p.scale })

  // --- scalable understory --------------------------------------------------
  const fernSpots = [
    ...scatter(rng, { count: 110, rMin: 3.4, rMax: PROP_BOUNDS_RADIUS, gap: 0.25, colliders }),
    ...scatter(rng, { count: 46, rMin: 0.5, rMax: 5.2, gap: 0.25, colliders, center: FERN_SEA }),
  ]
  const fernPlacements: Placement[] = fernSpots.map((s) => ({ ...s, yaw: rng() * TAU, scale: 0.65 + rng() * 0.6, tint: tint(rng, 0.1) }))
  addInstanced(root, templ.fern, fernPlacements, { name: 'ferns', castShadow: false, receiveShadow: true, scalable: true, scalableList: scalable })

  const nettleSpots = scatter(rng, { count: 60, rMin: 4.5, rMax: PROP_BOUNDS_RADIUS, gap: 0.3, colliders })
  const nettlePlacements: Placement[] = nettleSpots.map((s) => ({ ...s, yaw: rng() * TAU, scale: 0.7 + rng() * 0.55, tint: tint(rng, 0.12) }))
  addInstanced(root, templ.nettle, nettlePlacements, { name: 'nettles', castShadow: false, receiveShadow: true, scalable: true, scalableList: scalable })

  const periSpots = scatter(rng, { count: 34, rMin: 4, rMax: 22, gap: 0.25, colliders })
  const periPlacements: Placement[] = periSpots.map((s) => ({ ...s, yaw: rng() * TAU, scale: 0.75 + rng() * 0.45, tint: tint(rng, 0.08) }))
  addInstanced(root, templ.periwinkle, periPlacements, { name: 'periwinkle', castShadow: false, receiveShadow: true, scalable: true, scalableList: scalable })

  // Procedural grass tufts, densest inside the clearing where the player walks.
  const grassSpots = scatter(rng, { count: 2300, rMin: 2.0, rMax: 23.5, gap: 0.12, colliders, pathLimit: 0.3 })
  const grassGeo = createGrassTuftGeometry(mulberry32(4242))
  const grassMat = createGrassMaterial()
  const grass = new THREE.InstancedMesh(grassGeo, grassMat, grassSpots.length)
  {
    const m4 = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const e = new THREE.Euler()
    const s = new THREE.Vector3()
    const p = new THREE.Vector3()
    const c = new THREE.Color()
    for (let i = 0; i < grassSpots.length; i++) {
      const spot = grassSpots[i]
      e.set(0, rng() * TAU, 0)
      q.setFromEuler(e)
      const scale = 0.75 + rng() * 0.7
      p.set(spot.x, terrainHeight(spot.x, spot.z) - 0.01, spot.z)
      s.setScalar(scale)
      m4.compose(p, q, s)
      grass.setMatrixAt(i, m4)
      const v = 1 + (rng() * 2 - 1) * 0.18
      c.setRGB(v, v * (0.95 + rng() * 0.12), v * 0.92)
      grass.setColorAt(i, c)
    }
    grass.instanceMatrix.needsUpdate = true
    if (grass.instanceColor) grass.instanceColor.needsUpdate = true
    grass.castShadow = false
    grass.receiveShadow = true
    grass.name = 'grass'
    grass.computeBoundingSphere()
    root.add(grass)
    scalable.push({ mesh: grass, full: grassSpots.length })
  }

  const occluders: OccluderSpec[] = [
    ...heroTreePlacements.map((p) => ({ x: p.x, z: p.z, scale: p.scale, kind: 'tree' as const })),
    ...outerTrees.map((p) => ({ x: p.x, z: p.z, scale: p.scale, kind: 'tree' as const })),
    ...heroFirPlacements.map((p) => ({ x: p.x, z: p.z, scale: p.scale, kind: 'fir' as const })),
    ...outerFirs.map((p) => ({ x: p.x, z: p.z, scale: p.scale, kind: 'fir' as const })),
  ]

  const set: PropSet = {
    root,
    colliders,
    scalable,
    occluders,
    applyDensity(fraction: number): void {
      for (const entry of scalable) entry.mesh.count = Math.max(1, Math.round(entry.full * fraction))
    },
  }
  set.applyDensity(1)
  return set
}

function disposeMaterialTextures(material: THREE.Material): void {
  for (const value of Object.values(material as unknown as Record<string, unknown>)) {
    if (value && (value as THREE.Texture).isTexture) (value as THREE.Texture).dispose()
  }
}

/** Frees GPU resources of every instanced mesh created by buildProps. */
export function disposeProps(root: THREE.Object3D): void {
  const seenGeo = new Set<THREE.BufferGeometry>()
  const seenMat = new Set<THREE.Material>()
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh
    if (!mesh.isMesh) return
    if (!seenGeo.has(mesh.geometry)) {
      seenGeo.add(mesh.geometry)
      mesh.geometry.dispose()
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    for (const m of mats) {
      if (!seenMat.has(m)) {
        seenMat.add(m)
        disposeMaterialTextures(m)
        m.dispose()
      }
    }
  })
}
