import { describe, expect, it } from 'vitest'
import {
  CAMPFIRE,
  CLEARING_RADIUS,
  SPAWN,
  TERRAIN_HALF,
  baseHeight,
  nearestPathPoint,
  terrainHeight,
  terrainSlope,
} from '../src/world/pineClearing/terrainMath'

describe('clearing terrain heightfield', () => {
  it('is deterministic and finite across the whole terrain', () => {
    for (let z = -TERRAIN_HALF; z <= TERRAIN_HALF; z += 6) {
      for (let x = -TERRAIN_HALF; x <= TERRAIN_HALF; x += 6) {
        const h = terrainHeight(x, z)
        expect(Number.isFinite(h)).toBe(true)
        expect(h).toBe(terrainHeight(x, z))
        expect(Math.abs(h)).toBeLessThan(12)
      }
    }
  })

  it('is continuous (no cliffs between neighbouring samples)', () => {
    let worst = 0
    for (let z = -32; z <= 32; z += 0.5) {
      for (let x = -32; x <= 32; x += 0.5) {
        worst = Math.max(worst, Math.abs(terrainHeight(x + 0.5, z) - terrainHeight(x, z)))
        worst = Math.max(worst, Math.abs(terrainHeight(x, z + 0.5) - terrainHeight(x, z)))
      }
    }
    expect(worst).toBeLessThan(0.6)
  })

  it('is walkable (below the 38 degree slope limit) in the playable area', () => {
    const limit = Math.tan((38 * Math.PI) / 180)
    let steep = 0
    for (let z = -18; z <= 18; z += 1) {
      for (let x = -18; x <= 18; x += 1) {
        if (Math.hypot(x, z) > 18) continue
        if (terrainSlope(x, z) > limit) steep++
      }
    }
    expect(steep).toBe(0)
  })

  it('pulls the terrain toward the height of the nearest path point off the path', () => {
    // terrainHeight blends base height toward the height of the nearest path
    // point, so off-path samples sit strictly closer to that path height.
    let checked = 0
    for (let z = 6; z >= -8; z -= 0.75) {
      for (let x = -8; x <= 3; x += 0.75) {
        const p = nearestPathPoint(x, z)
        if (p.dist < 0.95 || p.dist > 2.85) continue
        const bp = baseHeight(x, z)
        const bc = baseHeight(p.x, p.z)
        if (Math.abs(bp - bc) < 0.02) continue
        const h = terrainHeight(x, z)
        expect(Math.abs(h - bc)).toBeLessThan(Math.abs(bp - bc))
        checked++
      }
    }
    expect(checked).toBeGreaterThan(10)
  })

  it('keeps the spawn point inside the clearing on solid ground', () => {
    const h = terrainHeight(SPAWN.x, SPAWN.z)
    expect(Number.isFinite(h)).toBe(true)
    expect(Math.hypot(SPAWN.x, SPAWN.z)).toBeLessThan(CLEARING_RADIUS - 2)
    expect(terrainSlope(SPAWN.x, SPAWN.z)).toBeLessThan(0.25)
  })

  it('keeps the campfire in a slight hollow and the knoll raised', () => {
    const atFire = terrainHeight(CAMPFIRE.x, CAMPFIRE.z)
    const ring = terrainHeight(CAMPFIRE.x + 6, CAMPFIRE.z) + terrainHeight(CAMPFIRE.x - 6, CAMPFIRE.z)
    expect(atFire).toBeLessThan(ring / 2 + 0.15)
    const knoll = terrainHeight(-9.5, -9.5)
    expect(knoll).toBeGreaterThan(terrainHeight(-1, -9.5) + 0.8)
  })

  it('locates the nearest point on the path', () => {
    const p = nearestPathPoint(0.6, 8)
    expect(p.dist).toBeLessThan(0.05)
    const far = nearestPathPoint(20, 20)
    expect(far.dist).toBeGreaterThan(10)
  })
})
