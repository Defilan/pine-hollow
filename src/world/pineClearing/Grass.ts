import * as THREE from 'three'
import { TAU } from '../../util/math'
import { applyWind } from './wind'

/**
 * Procedural grass tuft: a handful of curved blades built as a single
 * BufferGeometry. Poly Haven grass scans are millions of triangles per clump;
 * this tuft is 36 triangles, so a few thousand instances stay cheap.
 *
 * Normals point straight up so the blades shade like the ground they sit on
 * (no hard per-blade facets), a standard real-time grass trick.
 */
export function createGrassTuftGeometry(rng: () => number, blades = 9): THREE.BufferGeometry {
  const positions: number[] = []
  const colors: number[] = []
  const normals: number[] = []
  const indices: number[] = []

  const base = new THREE.Color(0.075, 0.11, 0.035)
  const tip = new THREE.Color(0.36, 0.42, 0.14)
  const c = new THREE.Color()

  for (let b = 0; b < blades; b++) {
    const angle = (b / blades) * TAU + (rng() - 0.5) * 0.7
    const dirX = Math.cos(angle)
    const dirZ = Math.sin(angle)
    const sideX = -dirZ
    const sideZ = dirX
    const height = 0.24 + rng() * 0.24
    const lean = 0.16 + rng() * 0.34
    const width = 0.016 + rng() * 0.014
    const shade = 0.82 + rng() * 0.36

    const rows = 3
    const start = positions.length / 3
    for (let r = 0; r < rows; r++) {
      const t = r / (rows - 1)
      const out = lean * t * t
      const y = height * t * (1 - 0.18 * t * t)
      const half = width * (1 - t * 0.86)
      const cx = dirX * out
      const cz = dirZ * out
      c.copy(base).lerp(tip, t).multiplyScalar(shade)
      for (const s of [-1, 1]) {
        positions.push(cx + sideX * half * s, y, cz + sideZ * half * s)
        colors.push(c.r, c.g, c.b)
        normals.push(0, 1, 0)
      }
    }
    for (let r = 0; r < rows - 1; r++) {
      const a = start + r * 2
      const d = a + 2
      indices.push(a, a + 1, d + 1, a, d + 1, d)
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
  geo.setIndex(indices)
  geo.computeBoundingSphere()
  return geo
}

export function createGrassMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    roughness: 0.88,
    metalness: 0,
    envMapIntensity: 0.5,
  })
  mat.name = 'grass-tuft'
  applyWind(mat, { key: 'grass', amplitude: 0.085, frequency: 1.7, weightByHeight: 2.4 })
  return mat
}
