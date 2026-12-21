// Pure, seeded models for the clearing's wildlife. No three.js imports so the
// behaviour is unit-tested in Node; the renderers in Birds/Butterflies/
// Squirrels only read poses from here.

import { TAU, clamp, lerp } from '../../util/math'
import { CAMPFIRE, FALLEN_LOG, FERN_SEA, KNOLL, SUNBEAM_GLADE } from './terrainMath'

export interface Vec3 {
  x: number
  y: number
  z: number
}

// ------------------------------------------------------------------- perches

export interface Perch {
  id: number
  x: number
  y: number
  z: number
  kind: 'branch' | 'rock' | 'log'
}

/**
 * Picks a perch at least `minDist` from the player, skipping the perch the
 * bird just left. Returns null when no perch qualifies (caller hides the bird).
 */
export function pickPerch(
  perches: ReadonlyArray<Perch>,
  rng: () => number,
  playerX: number,
  playerZ: number,
  minDist: number,
  exclude?: number,
): Perch | null {
  const candidates: Perch[] = []
  for (const p of perches) {
    if (p.id === exclude) continue
    if (Math.hypot(p.x - playerX, p.z - playerZ) < minDist) continue
    candidates.push(p)
  }
  if (candidates.length === 0) return null
  const index = Math.min(candidates.length - 1, Math.floor(rng() * candidates.length))
  return candidates[index]
}

export interface FlightPlan {
  from: Perch
  to: Perch
  startTime: number
  duration: number
  /** Extra height at the middle of the flight, metres. */
  arc: number
}

export function planFlight(from: Perch, to: Perch, startTime: number, rng: () => number): FlightPlan {
  const dist = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z)
  const speed = 6.5 + rng() * 1.5
  return {
    from,
    to,
    startTime,
    duration: clamp(dist / speed, 0.8, 2.6),
    arc: 1.4 + rng() * 1.6,
  }
}

/** Position along a bird's flight arc; `u` is 0 at take-off and 1 at landing. */
export function flightPosition(plan: FlightPlan, u: number): Vec3 {
  if (u <= 0) return { x: plan.from.x, y: plan.from.y, z: plan.from.z }
  if (u >= 1) return { x: plan.to.x, y: plan.to.y, z: plan.to.z }
  const t = u
  return {
    x: lerp(plan.from.x, plan.to.x, t),
    y: lerp(plan.from.y, plan.to.y, t) + Math.sin(t * Math.PI) * plan.arc,
    z: lerp(plan.from.z, plan.to.z, t),
  }
}

// ---------------------------------------------------------------- flee rules

export type FleeKind = 'bird' | 'squirrel'

/** Flush radius; a sprinting player (faster than 4.5 m/s) pushes it out. */
export function fleeRadius(kind: FleeKind, playerSpeed: number): number {
  const sprinting = playerSpeed > 4.5
  if (kind === 'bird') return sprinting ? 7.5 : 4.5
  return sprinting ? 8.0 : 5.0
}

export function shouldFlee(kind: FleeKind, dx: number, dz: number, playerSpeed: number): boolean {
  return Math.hypot(dx, dz) < fleeRadius(kind, playerSpeed)
}

// ---------------------------------------------------------------- sky flock

export interface SkyBird {
  seed: number
  centerX: number
  centerZ: number
  radius: number
  altitude: number
  angularSpeed: number
  phase: number
  bobAmp: number
  bobRate: number
}

/**
 * A loose flock wheeling around a thermal that drifts slowly over the
 * clearing. Altitudes stay between 20 and 34 m above the ground.
 */
export function makeSkyFlock(rng: () => number, count: number): SkyBird[] {
  const birds: SkyBird[] = []
  for (let i = 0; i < count; i++) {
    const dir = rng() < 0.5 ? -1 : 1
    birds.push({
      seed: rng() * 1000,
      centerX: (rng() * 2 - 1) * 6,
      centerZ: (rng() * 2 - 1) * 6,
      radius: 14 + rng() * 16,
      altitude: 20 + rng() * 14,
      angularSpeed: dir * (0.1 + rng() * 0.08),
      phase: rng() * TAU,
      bobAmp: 0.6 + rng() * 1.2,
      bobRate: 0.35 + rng() * 0.35,
    })
  }
  return birds
}

export interface SkyPose {
  position: Vec3
  /** Yaw around Y so a +Z-facing bird model points along its velocity. */
  yaw: number
  bank: number
}

export function skyBirdPose(bird: SkyBird, t: number): SkyPose {
  const cx = bird.centerX + Math.sin(t * 0.05 + bird.seed) * 4
  const cz = bird.centerZ + Math.cos(t * 0.04 + bird.seed * 1.3) * 3
  const a = bird.phase + t * bird.angularSpeed
  const x = cx + Math.cos(a) * bird.radius
  const z = cz + Math.sin(a) * bird.radius
  const y = bird.altitude + Math.sin(t * bird.bobRate + bird.seed * 6) * bird.bobAmp
  // Velocity is the time derivative of the orbit (ignoring the slow drift).
  const vx = -Math.sin(a) * bird.angularSpeed
  const vz = Math.cos(a) * bird.angularSpeed
  const yaw = Math.atan2(vx, vz)
  const bank = clamp(bird.angularSpeed * 2.2, -0.45, 0.45)
  return { position: { x, y, z }, yaw, bank }
}

export interface TransitMember {
  dx: number
  dy: number
  dz: number
  phase: number
}

export interface TransitPath {
  start: Vec3
  end: Vec3
  startTime: number
  duration: number
  members: TransitMember[]
}

/** A straight crossing high over the clearing, 50 to 110 s apart. */
export function nextTransitStart(time: number, rng: () => number): number {
  return time + 50 + rng() * 60
}

export function makeTransitPath(rng: () => number, startTime: number): TransitPath {
  const angle = rng() * TAU
  const half = 55
  const altitude = 15 + rng() * 8
  const endAltitude = altitude + (rng() * 2 - 1) * 3
  const members: TransitMember[] = []
  for (let i = 0; i < 4; i++) {
    members.push({
      dx: (rng() * 2 - 1) * 4,
      dy: (rng() * 2 - 1) * 1.2,
      dz: (rng() * 2 - 1) * 4,
      phase: rng() * TAU,
    })
  }
  return {
    start: { x: Math.cos(angle) * -half, y: altitude, z: Math.sin(angle) * -half },
    end: { x: Math.cos(angle) * half, y: endAltitude, z: Math.sin(angle) * half },
    startTime,
    duration: 26 + rng() * 10,
    members,
  }
}

export function transitPose(path: TransitPath, t: number, member: number): SkyPose | null {
  const u = (t - path.startTime) / path.duration
  if (u < 0 || u > 1) return null
  const m = path.members[member % path.members.length]
  const x = lerp(path.start.x, path.end.x, u) + m.dx + Math.sin(t * 1.7 + m.phase) * 1.2
  const y = lerp(path.start.y, path.end.y, u) + m.dy + Math.sin(t * 2.3 + m.phase) * 0.6
  const z = lerp(path.start.z, path.end.z, u) + m.dz + Math.cos(t * 1.3 + m.phase) * 1.0
  const yaw = Math.atan2(path.end.x - path.start.x, path.end.z - path.start.z)
  // Slight banking wobble as the flock rides its own air.
  const bank = Math.sin(t * 1.9 + m.phase) * 0.12
  return { position: { x, y, z }, yaw, bank }
}

// --------------------------------------------------------------- butterflies

export interface ButterflyAnchor {
  id: string
  x: number
  z: number
  radius: number
  count: number
}

export const BUTTERFLY_ANCHORS: ReadonlyArray<ButterflyAnchor> = [
  { id: 'sunbeam-glade', x: SUNBEAM_GLADE.x, z: SUNBEAM_GLADE.z, radius: 2.8, count: 4 },
  { id: 'fern-sea', x: FERN_SEA.x, z: FERN_SEA.z, radius: 3.0, count: 3 },
  { id: 'periwinkle-cover', x: 11.4, z: 7.9, radius: 2.4, count: 2 },
  { id: 'fire-edge', x: CAMPFIRE.x, z: CAMPFIRE.z, radius: 2.7, count: 3 },
]

export type ButterflyColor = readonly [number, number, number]

export const BUTTERFLY_COLORS: ReadonlyArray<ButterflyColor> = [
  [0.98, 0.9, 0.55],
  [0.97, 0.95, 0.88],
  [0.96, 0.58, 0.22],
  [0.64, 0.66, 0.98],
]

/** Butterflies lift off when the player comes this close, in metres. */
export const BUTTERFLY_LIFT_RADIUS = 1.3

export type ButterflyMode = 'rest' | 'hover' | 'flee'

export interface Butterfly {
  id: number
  anchor: string
  homeX: number
  homeZ: number
  radius: number
  colorIndex: number
  x: number
  z: number
  /** Altitude above the ground, metres. */
  y: number
  targetX: number
  targetZ: number
  targetY: number
  yaw: number
  phase: number
  scale: number
  mode: ButterflyMode
  elapsed: number
  restUntil: number
  fleeUntil: number
  fleeVx: number
  fleeVz: number
  retargets: number
  retargetAt: number
}

function fraction(v: number): number {
  return v - Math.floor(v)
}

function butterflyHash(b: Butterfly, salt: number): number {
  return fraction(Math.sin(b.id * 12.9898 + b.retargets * 78.233 + salt * 37.719 + b.phase) * 43758.5453)
}

function pickButterflyTarget(b: Butterfly): void {
  b.retargets++
  const r1 = butterflyHash(b, 1)
  const r2 = butterflyHash(b, 2)
  const r3 = butterflyHash(b, 3)
  const angle = r1 * TAU
  const r = Math.sqrt(r2) * b.radius
  b.targetX = b.homeX + Math.cos(angle) * r
  b.targetZ = b.homeZ + Math.sin(angle) * r
  b.targetY = 0.55 + r3 * 0.75
  b.retargetAt = b.elapsed + 2.4 + r1 * 3.4
}

/** Builds the butterfly set for the given fauna density fraction. */
export function makeButterflies(rng: () => number, density: number): Butterfly[] {
  const out: Butterfly[] = []
  let id = 0
  for (const anchor of BUTTERFLY_ANCHORS) {
    const count = Math.max(1, Math.round(anchor.count * density))
    for (let i = 0; i < count; i++) {
      const angle = rng() * TAU
      const r = Math.sqrt(rng()) * anchor.radius * 0.8
      const x = anchor.x + Math.cos(angle) * r
      const z = anchor.z + Math.sin(angle) * r
      const b: Butterfly = {
        id,
        anchor: anchor.id,
        homeX: anchor.x,
        homeZ: anchor.z,
        radius: anchor.radius,
        colorIndex: id % BUTTERFLY_COLORS.length,
        x,
        z,
        y: 0.24,
        targetX: x,
        targetZ: z,
        targetY: 0.7,
        yaw: rng() * TAU,
        phase: rng() * TAU,
        scale: 1.15 + rng() * 0.4,
        mode: 'rest',
        elapsed: 0,
        restUntil: rng() * 4,
        fleeUntil: 0,
        fleeVx: 0,
        fleeVz: 0,
        retargets: 0,
        retargetAt: 0,
      }
      out.push(b)
      id++
    }
  }
  return out
}

/**
 * Advances butterfly motion: resting on low plants, slow meandering flight
 * around the anchor, and a fast lift-off away from a player inside 1.3 m.
 * Deterministic for a fixed dt sequence so the unit tests can pin behaviour.
 */
export function updateButterflies(
  list: Butterfly[],
  dt: number,
  playerX: number,
  playerZ: number,
  onLift?: (b: Butterfly) => void,
): void {
  if (dt <= 0) return
  for (const b of list) {
    b.elapsed += dt
    const dxp = b.x - playerX
    const dzp = b.z - playerZ
    const playerDist = Math.hypot(dxp, dzp)
    if (b.mode !== 'flee' && playerDist < BUTTERFLY_LIFT_RADIUS) {
      const len = playerDist > 1e-4 ? playerDist : 1
      const ux = playerDist > 1e-4 ? dxp / len : Math.sin(b.phase)
      const uz = playerDist > 1e-4 ? dzp / len : Math.cos(b.phase)
      const speed = 3.4
      b.fleeVx = ux * speed + Math.cos(b.phase) * 0.4
      b.fleeVz = uz * speed + Math.sin(b.phase) * 0.4
      b.fleeUntil = b.elapsed + 0.9
      b.targetY = 1.1
      b.mode = 'flee'
      onLift?.(b)
    }
    if (b.mode === 'flee') {
      b.x += b.fleeVx * dt
      b.z += b.fleeVz * dt
      b.y += (b.targetY - b.y) * Math.min(1, dt * 6)
      const hx = b.x - b.homeX
      const hz = b.z - b.homeZ
      const hd = Math.hypot(hx, hz)
      if (hd > b.radius * 1.6) {
        b.x = b.homeX + (hx / hd) * b.radius * 1.6
        b.z = b.homeZ + (hz / hd) * b.radius * 1.6
      }
      b.yaw = Math.atan2(b.fleeVx, b.fleeVz)
      if (b.elapsed >= b.fleeUntil) {
        b.mode = 'hover'
        pickButterflyTarget(b)
      }
      continue
    }
    if (b.mode === 'rest') {
      b.y += (0.24 - b.y) * Math.min(1, dt * 4)
      if (b.elapsed >= b.restUntil) {
        b.mode = 'hover'
        b.y = Math.max(b.y, 0.5)
        pickButterflyTarget(b)
      }
      continue
    }
    const tx = b.targetX - b.x
    const tz = b.targetZ - b.z
    const dist = Math.hypot(tx, tz)
    const speed = 0.55 + 0.25 * Math.sin(b.phase)
    if (dist > 0.08) {
      const step = Math.min(dist, speed * dt)
      b.x += (tx / dist) * step
      b.z += (tz / dist) * step
      b.yaw = Math.atan2(tx, tz)
    }
    b.y += (b.targetY - b.y) * Math.min(1, dt * 2.4)
    if (dist < 0.16 || b.elapsed >= b.retargetAt) {
      // Every third arrival settles on a flower or leaf for a few seconds.
      if (dist < 0.16 && b.retargets % 3 === 0) {
        b.mode = 'rest'
        b.restUntil = b.elapsed + 3.5 + 2.5 * fraction(b.phase)
      } else {
        pickButterflyTarget(b)
      }
    }
  }
}

// ---------------------------------------------------------------- squirrels

export interface SquirrelPoint {
  x: number
  z: number
}

export interface SquirrelRouteSpec {
  waypoints: SquirrelPoint[]
  /** Seconds hidden after foraging the last waypoint; 0 keeps the route visible. */
  hiddenBetween: number
  startHidden: boolean
}

const LOG_AXIS_X = Math.cos(FALLEN_LOG.yaw)
const LOG_AXIS_Z = -Math.sin(FALLEN_LOG.yaw)

export const SQUIRREL_ROUTES: ReadonlyArray<SquirrelRouteSpec> = [
  {
    waypoints: [
      { x: FALLEN_LOG.x + LOG_AXIS_X * 1.9, z: FALLEN_LOG.z + LOG_AXIS_Z * 1.9 },
      { x: FALLEN_LOG.x - LOG_AXIS_X * 1.9, z: FALLEN_LOG.z - LOG_AXIS_Z * 1.9 },
    ],
    hiddenBetween: 0,
    startHidden: false,
  },
  {
    waypoints: [
      { x: KNOLL.x + 1.3, z: KNOLL.z + 1.5 },
      { x: -10.6 + 0.9, z: 4.4 + 0.9 },
    ],
    hiddenBetween: 12,
    startHidden: true,
  },
]

export type SquirrelMode = 'hidden' | 'forage' | 'run' | 'flee' | 'climb'

export interface Squirrel {
  id: number
  waypoints: SquirrelPoint[]
  hiddenBetween: number
  x: number
  z: number
  /** Height above the ground; only nonzero while climbing a trunk. */
  y: number
  yaw: number
  mode: SquirrelMode
  waypoint: number
  timer: number
  forageFor: number
  fleeVx: number
  fleeVz: number
  climbFromX: number
  climbFromZ: number
  climbToX: number
  climbToZ: number
  climbDuration: number
  legs: number
  tail: number
  nibble: number
  elapsed: number
}

export const SQUIRREL_RUN_SPEED = 1.5
export const SQUIRREL_FLEE_SPEED = 4.4
export const SQUIRREL_FLEE_DURATION = 0.9
export const SQUIRREL_HIDE_DEFAULT = 9

export function makeSquirrels(): Squirrel[] {
  return SQUIRREL_ROUTES.map((route, id) => {
    const first = route.waypoints[0]
    return {
      id,
      waypoints: route.waypoints.map((p) => ({ ...p })),
      hiddenBetween: route.hiddenBetween,
      x: first.x,
      z: first.z,
      y: 0,
      yaw: id * 1.9,
      mode: route.startHidden ? 'hidden' : 'forage',
      waypoint: 0,
      timer: route.startHidden ? 3 + id * 1.5 : 3.4,
      forageFor: 3.4,
      fleeVx: 0,
      fleeVz: 0,
      climbFromX: first.x,
      climbFromZ: first.z,
      climbToX: first.x,
      climbToZ: first.z,
      climbDuration: 1.4,
      legs: id * 1.7,
      tail: id * 2.1,
      nibble: 0,
      elapsed: 0,
    }
  })
}

export function forageDuration(s: Squirrel): number {
  return 2.6 + ((s.id * 2 + s.waypoint * 3) % 3) * 0.8
}

function hideSquirrel(s: Squirrel): void {
  s.mode = 'hidden'
  s.y = 0
  s.timer = s.hiddenBetween > 0 ? s.hiddenBetween : SQUIRREL_HIDE_DEFAULT
}

function nearestTrunk(trunks: ReadonlyArray<SquirrelPoint>, x: number, z: number): SquirrelPoint | null {
  let best: SquirrelPoint | null = null
  let bestDist = Infinity
  for (const t of trunks) {
    const d = Math.hypot(t.x - x, t.z - z)
    if (d < bestDist) {
      bestDist = d
      best = t
    }
  }
  return best
}

export type SquirrelEventType = 'chatter' | 'rustle'

/**
 * Advances squirrel behaviour: foraging at waypoints, running the route,
 * fleeing away from a close player, climbing the nearest trunk and hiding
 * before respawning at the first waypoint.
 */
export function updateSquirrels(
  squirrels: Squirrel[],
  dt: number,
  player: { x: number; z: number; speed: number },
  trunks: ReadonlyArray<SquirrelPoint>,
  onEvent?: (type: SquirrelEventType, s: Squirrel) => void,
): void {
  if (dt <= 0) return
  for (const s of squirrels) {
    s.elapsed += dt
    s.tail += dt * (s.mode === 'flee' ? 7 : s.mode === 'climb' ? 4.5 : 2.4)
    if (s.mode === 'hidden') {
      s.timer -= dt
      if (s.timer <= 0) {
        const home = s.waypoints[0]
        if (shouldFlee('squirrel', home.x - player.x, home.z - player.z, player.speed)) {
          s.timer = 1
          continue
        }
        s.x = home.x
        s.z = home.z
        s.y = 0
        s.waypoint = 0
        s.mode = 'forage'
        s.forageFor = forageDuration(s)
        s.timer = s.forageFor
        s.nibble = 0
        onEvent?.('rustle', s)
      }
      continue
    }
    if (s.mode !== 'flee' && s.mode !== 'climb' && shouldFlee('squirrel', s.x - player.x, s.z - player.z, player.speed)) {
      const dx = s.x - player.x
      const dz = s.z - player.z
      const len = Math.hypot(dx, dz)
      const ux = len > 1e-4 ? dx / len : Math.sin(s.id + 1)
      const uz = len > 1e-4 ? dz / len : Math.cos(s.id + 1)
      s.fleeVx = ux * SQUIRREL_FLEE_SPEED
      s.fleeVz = uz * SQUIRREL_FLEE_SPEED
      s.mode = 'flee'
      s.timer = SQUIRREL_FLEE_DURATION
      s.yaw = Math.atan2(ux, uz)
      onEvent?.('chatter', s)
      continue
    }
    if (s.mode === 'flee') {
      s.x += s.fleeVx * dt
      s.z += s.fleeVz * dt
      s.legs += dt * 16
      s.timer -= dt
      if (s.timer <= 0) {
        const trunk = nearestTrunk(trunks, s.x, s.z)
        if (trunk) {
          s.climbFromX = s.x
          s.climbFromZ = s.z
          s.climbToX = trunk.x
          s.climbToZ = trunk.z
          const runDist = Math.hypot(trunk.x - s.x, trunk.z - s.z)
          s.climbDuration = 1.1 + Math.min(0.8, runDist / 8)
          s.timer = s.climbDuration
          s.yaw = Math.atan2(trunk.x - s.x, trunk.z - s.z)
          s.mode = 'climb'
        } else {
          hideSquirrel(s)
        }
      }
      continue
    }
    if (s.mode === 'climb') {
      s.timer -= dt
      const u = clamp(1 - s.timer / s.climbDuration, 0, 1)
      const approach = Math.min(1, u / 0.3)
      s.x = lerp(s.climbFromX, s.climbToX, approach)
      s.z = lerp(s.climbFromZ, s.climbToZ, approach)
      s.y = Math.max(0, (u - 0.3) / 0.7) * 4.4
      s.legs += dt * 11
      if (s.timer <= 0) hideSquirrel(s)
      continue
    }
    if (s.mode === 'forage') {
      s.nibble += dt * 2.8
      s.timer -= dt
      if (s.timer <= 0) {
        if (s.hiddenBetween > 0 && s.waypoint === s.waypoints.length - 1) {
          hideSquirrel(s)
        } else {
          s.waypoint = (s.waypoint + 1) % s.waypoints.length
          s.mode = 'run'
        }
      }
      continue
    }
    const target = s.waypoints[s.waypoint]
    const dx = target.x - s.x
    const dz = target.z - s.z
    const dist = Math.hypot(dx, dz)
    s.legs += dt * 11
    if (dist <= SQUIRREL_RUN_SPEED * dt + 0.02) {
      s.x = target.x
      s.z = target.z
      s.mode = 'forage'
      s.forageFor = forageDuration(s)
      s.timer = s.forageFor
      s.nibble = 0
    } else {
      s.x += (dx / dist) * SQUIRREL_RUN_SPEED * dt
      s.z += (dz / dist) * SQUIRREL_RUN_SPEED * dt
      s.yaw = Math.atan2(dx, dz)
    }
  }
}
