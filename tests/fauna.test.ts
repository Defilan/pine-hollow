import { describe, expect, it } from 'vitest'
import { mulberry32 } from '../src/util/math'
import {
  fleeRadius,
  flightPosition,
  makeSkyFlock,
  makeTransitPath,
  nextTransitStart,
  pickPerch,
  planFlight,
  shouldFlee,
  skyBirdPose,
  transitPose,
  type Perch,
} from '../src/world/pineClearing/faunaMath'

const PERCHES: Perch[] = [
  { id: 0, x: 3, y: 4, z: 0, kind: 'branch' },
  { id: 1, x: 10, y: 3, z: 0, kind: 'branch' },
  { id: 2, x: 20, y: 1, z: 0, kind: 'rock' },
]

describe('perches', () => {
  it('picks a perch clear of the player and skips the excluded one', () => {
    const rng = mulberry32(7)
    for (let i = 0; i < 30; i++) {
      const perch = pickPerch(PERCHES, rng, 2, 0, 4, 0)
      expect(perch).not.toBeNull()
      expect(perch!.id).not.toBe(0)
      expect(Math.hypot(perch!.x - 2, perch!.z) >= 4).toBe(true)
    }
    expect(pickPerch(PERCHES, rng, 100, 100, 1000)).toBeNull()
  })

  it('plans a flight whose midpoint arcs above the straight line', () => {
    const rng = mulberry32(11)
    const plan = planFlight(PERCHES[0], PERCHES[2], 5, rng)
    expect(plan.duration).toBeGreaterThanOrEqual(0.8)
    expect(plan.duration).toBeLessThanOrEqual(2.6)
    expect(plan.arc).toBeGreaterThan(1.4)
    const start = flightPosition(plan, 0)
    const mid = flightPosition(plan, 0.5)
    const end = flightPosition(plan, 1)
    expect(start).toEqual({ x: 3, y: 4, z: 0 })
    expect(end).toEqual({ x: 20, y: 1, z: 0 })
    expect(mid.y).toBeGreaterThan(2.5)
    // Out-of-range u clamps to the endpoints.
    expect(flightPosition(plan, -1)).toEqual(start)
    expect(flightPosition(plan, 2)).toEqual(end)
  })
})

describe('flee rules', () => {
  it('expands the flush radius when the player sprints', () => {
    expect(fleeRadius('bird', 2)).toBe(4.5)
    expect(fleeRadius('bird', 6)).toBe(7.5)
    expect(fleeRadius('squirrel', 2)).toBe(5)
    expect(fleeRadius('squirrel', 6)).toBe(8)
    expect(fleeRadius('bird', 4.5)).toBe(4.5)
  })

  it('triggers inside the radius only', () => {
    expect(shouldFlee('bird', 3, 0, 2)).toBe(true)
    expect(shouldFlee('bird', 6, 0, 2)).toBe(false)
    expect(shouldFlee('bird', 6, 0, 6)).toBe(true)
    expect(shouldFlee('squirrel', 0, 7.9, 6)).toBe(true)
    expect(shouldFlee('squirrel', 0, 8.1, 6)).toBe(false)
  })
})

describe('sky flock', () => {
  it('builds the requested birds between 20 and 34 m altitude', () => {
    const birds = makeSkyFlock(mulberry32(3), 6)
    expect(birds).toHaveLength(6)
    for (const b of birds) {
      expect(b.altitude).toBeGreaterThanOrEqual(20)
      expect(b.altitude).toBeLessThanOrEqual(34)
      expect(Math.abs(b.angularSpeed)).toBeGreaterThanOrEqual(0.1)
    }
  })

  it('keeps orbiting birds aloft and facing along their motion', () => {
    const birds = makeSkyFlock(mulberry32(3), 6)
    for (let t = 0; t < 120; t += 3.7) {
      for (const b of birds) {
        const pose = skyBirdPose(b, t)
        expect(pose.position.y).toBeGreaterThan(18)
        expect(pose.position.y).toBeLessThan(36)
        expect(Math.abs(pose.yaw)).toBeLessThanOrEqual(Math.PI + 1e-9)
        expect(Math.abs(pose.bank)).toBeLessThanOrEqual(0.45 + 1e-9)
      }
    }
  })

  it('starts transits 50 to 110 s apart and stays above the treeline', () => {
    const rng = mulberry32(19)
    let t = 0
    for (let i = 0; i < 12; i++) {
      const next = nextTransitStart(t, rng)
      expect(next - t).toBeGreaterThanOrEqual(50)
      expect(next - t).toBeLessThanOrEqual(110)
      const path = makeTransitPath(rng, next)
      expect(path.members).toHaveLength(4)
      expect(path.duration).toBeGreaterThanOrEqual(26)
      expect(path.duration).toBeLessThanOrEqual(36)
      // Outside its window the path is inactive.
      expect(transitPose(path, next - 1, 0)).toBeNull()
      expect(transitPose(path, next + path.duration + 1, 0)).toBeNull()
      const mid = transitPose(path, next + path.duration / 2, 0)
      expect(mid).not.toBeNull()
      expect(mid!.position.y).toBeGreaterThan(12)
      expect(mid!.position.y).toBeLessThan(26)
      t = next
    }
  })
})
