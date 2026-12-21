import * as THREE from 'three'
import { TERRAIN_SIZE, terrainHeight } from './terrainMath'

export interface OccluderSpec {
  x: number
  z: number
  scale: number
  kind: 'tree' | 'fir'
}

/**
 * Cheap black silhouette proxies for the god-ray occlusion mask: terrain, tree
 * trunks and fir cones. Rendered by GodRaysPass from the main camera over a
 * white background; ~40 instances keep the extra pass to a few thousand
 * triangles instead of re-rendering the full forest. Broadleaf canopies are
 * left out on purpose: big round canopy proxies project as giant dark discs
 * in the radial shaft blur, while trunks alone give clean vertical shafts.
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
    const firGeo = new THREE.ConeGeometry(1, 1, 7)
    this.geometries.push(firGeo)
    const firMeshes = new THREE.InstancedMesh(firGeo, black, Math.max(1, firs.length * 3))

    const m4 = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const p = new THREE.Vector3()
    const s = new THREE.Vector3()

    let ti = 0
    for (const spec of trees) {
      const gy = terrainHeight(spec.x, spec.z)
      // jacaranda_tree is about 18 m tall with a trunk about 1.8 m across.
      const h = 18 * spec.scale
      p.set(spec.x, gy + h * 0.5, spec.z)
      s.set(spec.scale * 2.5, h * 0.55, spec.scale * 2.5)
      q.identity()
      m4.compose(p, q, s)
      trunks.setMatrixAt(ti++, m4)
    }
    trunks.count = ti
    trunks.instanceMatrix.needsUpdate = true
    scene.add(trunks)
    this.meshes.push(trunks)

    let fi = 0
    for (const spec of firs) {
      const gy = terrainHeight(spec.x, spec.z)
      // fir_sapling_medium is a row of three 8.7 m firs 5 m apart.
      const h = 8.7 * spec.scale
      for (const offset of [-5, 0, 5]) {
        const d = offset * spec.scale
        p.set(spec.x + d, gy + h * 0.5, spec.z)
        s.set(1.4 * spec.scale, h, 1.4 * spec.scale)
        q.identity()
        m4.compose(p, q, s)
        firMeshes.setMatrixAt(fi++, m4)
      }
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
