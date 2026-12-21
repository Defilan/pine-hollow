// Pure, seeded models for the clearing's wildlife. No three.js imports so the
// behaviour is unit-tested in Node; the renderers in Birds/Butterflies/
// Squirrels only read poses from here.

import { TAU, clamp, lerp } from '../../util/math'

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
