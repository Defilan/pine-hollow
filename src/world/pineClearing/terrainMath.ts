import { clamp, lerp, smoothstep } from '../../util/math'
import { fbm2 } from '../../util/noise'

// Analytic heightfield for the clearing. The same functions drive the terrain
// mesh, scatter placement, colliders and the player controller, so there is a
// single source of truth for where the ground is.

export const TERRAIN_SIZE = 72
export const TERRAIN_HALF = TERRAIN_SIZE / 2
export const CLEARING_RADIUS = 26

export const SPAWN = { x: 2.4, z: 15.5, yaw: 0.12 }

export const CAMPFIRE = { x: 1.1, z: -0.4 }
export const KNOLL = { x: -9.5, z: -9.5 }
export const FALLEN_LOG = { x: 7.4, z: 2.8, yaw: 0.55 }
export const SUNBEAM_GLADE = { x: -4.6, z: 6.8 }
export const FERN_SEA = { x: 9.4, z: -7.6 }

// Control points of the footpath, from the clearing entrance to the knoll.
const PATH_CONTROL: ReadonlyArray<readonly [number, number]> = [
  [3.2, 24],
  [2.6, 18],
  [1.8, 13],
  [0.6, 8],
  [-1.4, 3.5],
  [-3.4, -0.5],
  [-5.6, -4.0],
  [-7.6, -6.8],
  [-9.2, -9.0],
]

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t
  const t3 = t2 * t
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
}

// Resample the control points into a dense polyline [x0, z0, x1, z1, ...].
function buildPath(): Float64Array {
  const out: number[] = []
  const n = PATH_CONTROL.length
  const SUB = 10
  for (let i = 0; i < n - 1; i++) {
    const p0 = PATH_CONTROL[Math.max(i - 1, 0)]
    const p1 = PATH_CONTROL[i]
    const p2 = PATH_CONTROL[i + 1]
    const p3 = PATH_CONTROL[Math.min(i + 2, n - 1)]
    for (let s = 0; s < SUB; s++) {
      const t = s / SUB
      out.push(catmullRom(p0[0], p1[0], p2[0], p3[0], t), catmullRom(p0[1], p1[1], p2[1], p3[1], t))
    }
  }
  out.push(PATH_CONTROL[n - 1][0], PATH_CONTROL[n - 1][1])
  return Float64Array.from(out)
}

const PATH = buildPath()

export interface PathSample {
  dist: number
  x: number
  z: number
}

export function nearestPathPoint(x: number, z: number): PathSample {
  let best = Infinity
  let bx = 0
  let bz = 0
  for (let i = 0; i < PATH.length - 2; i += 2) {
    const ax = PATH[i]
    const az = PATH[i + 1]
    const dx = PATH[i + 2] - ax
    const dz = PATH[i + 3] - az
    const len2 = dx * dx + dz * dz
    let t = len2 > 0 ? ((x - ax) * dx + (z - az) * dz) / len2 : 0
    t = clamp(t, 0, 1)
    const px = ax + dx * t
    const pz = az + dz * t
    const d2 = (x - px) * (x - px) + (z - pz) * (z - pz)
    if (d2 < best) {
      best = d2
      bx = px
      bz = pz
    }
  }
  return { dist: Math.sqrt(best), x: bx, z: bz }
}

export function baseHeight(x: number, z: number): number {
  const d = Math.hypot(x, z)
  const bowl = 2.4 * smoothstep(12, 34, d)
  const hills = fbm2(x * 0.035 + 11.3, z * 0.035 - 4.7, 1337, 4) * 2.6 * smoothstep(9, 30, d)
  const undulation = fbm2(x * 0.16, z * 0.16, 77, 3) * 0.22
  const knoll = 1.55 * Math.exp(-((x - KNOLL.x) ** 2 + (z - KNOLL.z) ** 2) / (2 * 3.2 * 3.2))
  const hollow = -0.32 * Math.exp(-((x - CAMPFIRE.x) ** 2 + (z - CAMPFIRE.z) ** 2) / (2 * 4.2 * 4.2))
  return bowl + hills + undulation + knoll + hollow
}

export function pathMask(x: number, z: number): number {
  return 1 - smoothstep(0.75, 2.7, nearestPathPoint(x, z).dist)
}

export function terrainHeight(x: number, z: number): number {
  const b = baseHeight(x, z)
  const p = nearestPathPoint(x, z)
  const w = (1 - smoothstep(0.9, 2.9, p.dist)) * 0.85
  if (w <= 0) return b
  return lerp(b, baseHeight(p.x, p.z), w)
}

// Steepest climb (rise over run) around a point, from central differences.
export function terrainSlope(x: number, z: number, eps = 0.25): number {
  const dx = (terrainHeight(x + eps, z) - terrainHeight(x - eps, z)) / (2 * eps)
  const dz = (terrainHeight(x, z + eps) - terrainHeight(x, z - eps)) / (2 * eps)
  return Math.hypot(dx, dz)
}

export function terrainNormal(x: number, z: number): [number, number, number] {
  const eps = 0.25
  const dx = (terrainHeight(x + eps, z) - terrainHeight(x - eps, z)) / (2 * eps)
  const dz = (terrainHeight(x, z + eps) - terrainHeight(x, z - eps)) / (2 * eps)
  const len = Math.hypot(dx, 1, dz)
  return [-dx / len, 1 / len, -dz / len]
}
