import * as THREE from 'three'
import { mulberry32 } from '../../util/math'
import { TERRAIN_SIZE, terrainHeight } from './terrainMath'

export interface OccluderSpec {
  x: number
  z: number
  scale: number
  kind: 'tree' | 'fir'
}

/**
 * Cheap black silhouette proxies for the god-ray occlusion mask: terrain, tree
 * trunks and canopy blobs. Rendered by GodRaysPass from the main camera over a
 * white background; ~40 instances keep the extra pass to a few thousand
 * triangles instead of re-rendering the full forest.
 */
export class GodRayOccluders {
  readonly scene: THREE.Scene
  private readonly geometries: THREE.BufferGeometry[] = []
  private readonly materials: THREE.Material[] = []
  private readonly meshes: THREE.Mesh[] = []

  constructor(specs: ReadonlyArray<OccluderSpec>) {
    const scene = new THREE.Scene()
    scene.name = 'godray-occluders'
    scene.background = new THREE.Color(0xffffff)
    this.scene = scene

    const black = new THREE.MeshBasicMaterial({ color: 0x000000, fog: false })
    this.materials.push(black)

    // Terrain silhouette, slightly below the real surface so the ground only
    // blocks rays that actually dip under the horizon.
    const terrainGeo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, 18, 18)
    terrainGeo.rotateX(-Math.PI / 2)
    const pos = terrainGeo.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < pos.count; i++) pos.setY(i, terrainHeight(pos.getX(i), pos.getZ(i)) - 0.35)
    terrainGeo.computeBoundingSphere()
    const terrain = new THREE.Mesh(terrainGeo, black)
    terrain.name = 'occluder-terrain'
    scene.add(terrain)
    this.geometries.push(terrainGeo)
    this.meshes.push(terrain)

    const trees = specs.filter((s) => s.kind === 'tree')
    const firs = specs.filter((s) => s.kind === 'fir')

    // Trunks.
    const trunkGeo = new THREE.CylinderGeometry(0.26, 0.34, 1, 6)
    this.geometries.push(trunkGeo)
    const trunks = new THREE.InstancedMesh(trunkGeo, black, Math.max(1, trees.length))
    // Canopy blobs: three overlapping spheres per broadleaf tree.
    const blobGeo = new THREE.IcosahedronGeometry(1, 1)
    this.geometries.push(blobGeo)
    const blobs = new THREE.InstancedMesh(blobGeo, black, Math.max(1, trees.length * 3))
    const firGeo = new THREE.ConeGeometry(1, 1, 7)
    this.geometries.push(firGeo)
    const firMeshes = new THREE.InstancedMesh(firGeo, black, Math.max(1, firs.length))

    const m4 = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const p = new THREE.Vector3()
    const s = new THREE.Vector3()
    const rng = mulberry32(555)

    let ti = 0
    let bi = 0
    for (const spec of trees) {
      const gy = terrainHeight(spec.x, spec.z)
      const h = 7.4 * spec.scale
      p.set(spec.x, gy + h * 0.5, spec.z)
      s.set(spec.scale, h, spec.scale)
      q.identity()
      m4.compose(p, q, s)
      trunks.setMatrixAt(ti++, m4)
      for (let b = 0; b < 3; b++) {
        const a = rng() * Math.PI * 2
        const off = 1.25 * spec.scale
        const r = (1.7 + rng() * 0.6) * spec.scale
        p.set(spec.x + Math.cos(a) * off, gy + h * (0.68 + b * 0.12) + rng() * 0.4, spec.z + Math.sin(a) * off)
        s.set(r, r * 0.82, r)
        q.setFromEuler(new THREE.Euler(0, rng() * 3, 0))
        m4.compose(p, q, s)
        blobs.setMatrixAt(bi++, m4)
      }
    }
    trunks.count = ti
    blobs.count = bi
    trunks.instanceMatrix.needsUpdate = true
    blobs.instanceMatrix.needsUpdate = true
    scene.add(trunks, blobs)
    this.meshes.push(trunks, blobs)

    let fi = 0
    for (const spec of firs) {
      const gy = terrainHeight(spec.x, spec.z)
      const h = 4.2 * spec.scale
      const r = 1.35 * spec.scale
      p.set(spec.x, gy + h * 0.55, spec.z)
      s.set(r, h, r)
      q.identity()
      m4.compose(p, q, s)
      firMeshes.setMatrixAt(fi++, m4)
    }
    firMeshes.count = fi
    firMeshes.instanceMatrix.needsUpdate = true
    scene.add(firMeshes)
    this.meshes.push(firMeshes)
  }

  dispose(): void {
    for (const m of this.meshes) if (m instanceof THREE.InstancedMesh) m.dispose()
    for (const g of this.geometries) g.dispose()
    for (const m of this.materials) m.dispose()
  }
}
