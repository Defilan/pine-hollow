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
  makeButterflies,
  updateButterflies,
  makeSquirrels,
  updateSquirrels,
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

describe('butterflies', () => {
  it('scales the set with density and keeps every anchor populated', () => {
    for (const [density, expected] of [
      [0.5, 7],
      [0.8, 9],
      [1, 12],
    ] as const) {
      const list = makeButterflies(mulberry32(41), density)
      expect(list).toHaveLength(expected)
      const anchors = new Set(list.map((b) => b.anchor))
      expect(anchors).toEqual(new Set(['sunbeam-glade', 'fern-sea', 'periwinkle-cover', 'fire-edge']))
    }
  })

  it('stays put when the player is far and lifts off inside 1.3 m', () => {
    const list = makeButterflies(mulberry32(41), 1)
    const b = list[0]
    b.mode = 'hover'
    b.elapsed = 10
    b.retargetAt = 100
    b.retargets = 1
    b.targetX = b.x
    b.targetZ = b.z
    b.targetY = b.y
    let lifts = 0
    updateButterflies([b], 0.016, b.x + 5, b.z + 5, () => lifts++)
    expect(lifts).toBe(0)
    expect(b.mode).toBe('hover')
    // Repeated updates far away keep it close to its target.
    for (let i = 0; i < 30; i++) {
      b.targetX = b.x
      b.targetZ = b.z
      b.targetY = b.y
      updateButterflies([b], 0.05, b.x + 5, b.z + 5)
    }
    expect(lifts).toBe(0)
    expect(Math.hypot(b.x - b.homeX, b.z - b.homeZ)).toBeLessThanOrEqual(b.radius + 0.01)

    const startX = b.x
    const startZ = b.z
    updateButterflies([b], 0.016, b.x + 0.5, b.z + 0.5, () => lifts++)
    expect(lifts).toBe(1)
    expect(b.mode).toBe('flee')
    for (let i = 0; i < 80; i++) updateButterflies([b], 0.016, b.x + 5, b.z + 5)
    expect(b.mode).not.toBe('flee')
    expect(Math.hypot(b.x - startX, b.z - startZ)).toBeGreaterThan(1)
    expect(b.y).toBeGreaterThan(0.4)
  })

  it('is deterministic for the same dt sequence', () => {
    const a = makeButterflies(mulberry32(9), 1)
    const b = makeButterflies(mulberry32(9), 1)
    for (let i = 0; i < 240; i++) {
      const px = Math.sin(i * 0.05) * 8
      const pz = Math.cos(i * 0.04) * 8
      updateButterflies(a, 0.05, px, pz)
      updateButterflies(b, 0.05, px, pz)
    }
    expect(a.map((x) => [x.x, x.z, x.y, x.yaw])).toEqual(b.map((x) => [x.x, x.z, x.y, x.yaw]))
  })

  it('rests low and lifts into flight after its rest timer', () => {
    const list = makeButterflies(mulberry32(13), 1)
    const b = list[0]
    b.mode = 'rest'
    b.elapsed = 0
    b.restUntil = 1
    b.y = 0.24
    b.x = b.homeX + 5
    b.z = b.homeZ
    // Keep the player far from this butterfly for the rest of the check.
    for (let i = 0; i < 40; i++) updateButterflies(list, 0.05, 100, 100)
    expect(b.mode).not.toBe('rest')
  })
})

describe('squirrels', () => {
  const trunks = [{ x: 5, z: 5 }]
  const idle = { x: 0, z: 0, speed: 0 }

  it('builds one visible log squirrel and one intermittent hidden squirrel', () => {
    const list = makeSquirrels()
    expect(list).toHaveLength(2)
    expect(list[0].mode).toBe('forage')
    expect(list[1].mode).toBe('hidden')
    const logA = list[0].waypoints[0]
    const logB = list[0].waypoints[1]
    expect(Math.hypot(logA.x - logB.x, logA.z - logB.z)).toBeCloseTo(3.8, 2)
  })

  it('runs the fallen log route between the two ends', () => {
    const [s] = makeSquirrels()
    // Start at the far end of the clearing so the player cannot flush it.
    let sawRun = false
    for (let i = 0; i < 200; i++) {
      updateSquirrels([s], 0.05, { x: 100, z: 100, speed: 0 }, trunks)
      if (s.mode === 'run') sawRun = true
      if (s.mode === 'forage' && s.waypoint === 1) break
    }
    expect(sawRun).toBe(true)
    expect(s.mode).toBe('forage')
    expect(s.waypoint).toBe(1)
    expect(s.x).toBeCloseTo(s.waypoints[1].x, 4)
    expect(s.z).toBeCloseTo(s.waypoints[1].z, 4)
  })

  it('chatters, flees, climbs the nearest trunk, hides and respawns', () => {
    const [s] = makeSquirrels()
    const events: string[] = []
    // Player right next to the squirrel triggers chatter and flee.
    updateSquirrels([s], 0.05, { x: s.x + 1, z: s.z, speed: 0 }, trunks, (type) => events.push(type))
    expect(s.mode).toBe('flee')
    expect(events).toEqual(['chatter'])
    // Let the flee and climb finish (climb lasts at most 1.9 s).
    let enteredClimb = false
    for (let i = 0; i < 80; i++) {
      updateSquirrels([s], 0.05, { x: 100, z: 100, speed: 0 }, trunks)
      if (s.mode === 'climb') {
        enteredClimb = true
        expect(s.climbToX).toBe(5)
        expect(s.climbToZ).toBe(5)
      }
    }
    expect(enteredClimb).toBe(true)
    expect(s.mode).toBe('hidden')
    // Hidden for the default delay, then back foraging at the first waypoint.
    for (let i = 0; i < 100; i++) updateSquirrels([s], 0.05, { x: 100, z: 100, speed: 0 }, trunks)
    expect(s.mode).toBe('hidden')
    for (let i = 0; i < 100; i++) updateSquirrels([s], 0.05, { x: 100, z: 100, speed: 0 }, trunks)
    expect(s.mode).toBe('forage')
    expect(s.x).toBeCloseTo(s.waypoints[0].x, 4)
    expect(s.z).toBeCloseTo(s.waypoints[0].z, 4)
  })

  it('hides the intermittent squirrel after the last waypoint and stays hidden 12 s', () => {
    const list = makeSquirrels()
    const s = list[1]
    // Teleport it into the last-waypoint forage state.
    s.mode = 'forage'
    s.waypoint = s.waypoints.length - 1
    s.x = s.waypoints[1].x
    s.z = s.waypoints[1].z
    s.timer = 0.05
    updateSquirrels(list, 0.1, idle, trunks)
    expect(s.mode).toBe('hidden')
    expect(s.timer).toBeCloseTo(12, 5)
    for (let i = 0; i < 23; i++) updateSquirrels(list, 0.5, idle, trunks)
    expect(s.mode).toBe('hidden')
    for (let i = 0; i < 3; i++) updateSquirrels(list, 0.5, idle, trunks)
    expect(s.mode).toBe('forage')
    expect(s.waypoint).toBe(0)
    expect(s.x).toBeCloseTo(s.waypoints[0].x, 4)
  })

  it('keeps a respawn away from a player standing on the waypoint', () => {
    const list = makeSquirrels()
    const s = list[1]
    s.mode = 'hidden'
    s.timer = 0.01
    const home = s.waypoints[0]
    updateSquirrels(list, 0.05, { x: home.x, z: home.z, speed: 0 }, trunks)
    expect(s.mode).toBe('hidden')
    expect(s.timer).toBeGreaterThan(0.9)
  })
})
