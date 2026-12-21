import { clamp, damp, moveToward } from '../util/math'

// Pure kinematic controller shared by the forest clearing (walk mode) and the
// splat room (fly mode). No three.js imports so the whole thing is unit-tested
// in Node.

export interface Vec3 {
  x: number
  y: number
  z: number
}

export interface CircleCollider {
  x: number
  z: number
  radius: number
}

export interface MoveInput {
  forward: boolean
  back: boolean
  left: boolean
  right: boolean
  sprint: boolean
  jump: boolean
  crouch: boolean
  up: boolean
  down: boolean
}

export const NEUTRAL_INPUT: MoveInput = {
  forward: false,
  back: false,
  left: false,
  right: false,
  sprint: false,
  jump: false,
  crouch: false,
  up: false,
  down: false,
}

export interface PlayerState {
  /** Feet position in world space. */
  position: Vec3
  velocity: Vec3
  yaw: number
  pitch: number
  eyeHeight: number
  onGround: boolean
  crouching: boolean
  bobPhase: number
  bobAmount: number
}

export interface MoveEnv {
  mode: 'walk' | 'fly'
  heightAt?: (x: number, z: number) => number
  colliders: ReadonlyArray<CircleCollider>
  boundsCenter: { x: number; z: number }
  boundsRadius: number
  /** Fly mode only: centre of the bounding sphere in 3D. */
  boundsCenterY?: number
}

export const PLAYER = {
  radius: 0.35,
  eyeStand: 1.7,
  eyeCrouch: 1.05,
  walkSpeed: 4.0,
  sprintSpeed: 7.0,
  crouchSpeed: 1.8,
  accel: 28,
  airAccel: 6,
  groundFriction: 9,
  gravity: 22,
  jumpSpeed: 6.2,
  maxSlope: Math.tan((38 * Math.PI) / 180),
  maxStep: 0.5,
  flySpeed: 5.5,
  flySprint: 11,
  flyAccel: 18,
  flyFriction: 6,
  maxPitch: (85 * Math.PI) / 180,
  lookSensitivity: 0.0022,
  maxDt: 0.05,
} as const

export function createPlayerState(x: number, y: number, z: number, yaw: number): PlayerState {
  return {
    position: { x, y, z },
    velocity: { x: 0, y: 0, z: 0 },
    yaw,
    pitch: 0,
    eyeHeight: PLAYER.eyeStand,
    onGround: true,
    crouching: false,
    bobPhase: 0,
    bobAmount: 0,
  }
}

export function applyLook(s: PlayerState, dx: number, dy: number, sensitivity = PLAYER.lookSensitivity): void {
  s.yaw -= dx * sensitivity
  s.pitch = clamp(s.pitch - dy * sensitivity, -PLAYER.maxPitch, PLAYER.maxPitch)
}

// Horizontal forward/right basis for a yaw angle (camera looks down -Z at yaw 0).
export function yawBasis(yaw: number): { fx: number; fz: number; rx: number; rz: number } {
  const sin = Math.sin(yaw)
  const cos = Math.cos(yaw)
  return { fx: -sin, fz: -cos, rx: cos, rz: -sin }
}

export function stepPlayer(s: PlayerState, input: MoveInput, rawDt: number, env: MoveEnv): PlayerState {
  const dt = clamp(rawDt, 0, PLAYER.maxDt)
  if (dt === 0) return s

  s.crouching = input.crouch && (env.mode === 'fly' || s.onGround)
  const targetEye = s.crouching ? PLAYER.eyeCrouch : PLAYER.eyeStand
  s.eyeHeight = damp(s.eyeHeight, targetEye, 12, dt)

  if (env.mode === 'fly') return stepFly(s, input, dt, env)
  return stepWalk(s, input, dt, env)
}

function stepWalk(s: PlayerState, input: MoveInput, dt: number, env: MoveEnv): PlayerState {
  const { fx, fz, rx, rz } = yawBasis(s.yaw)
  const fwd = (input.forward ? 1 : 0) - (input.back ? 1 : 0)
  const strafe = (input.right ? 1 : 0) - (input.left ? 1 : 0)
  let wx = fx * fwd + rx * strafe
  let wz = fz * fwd + rz * strafe
  const wl = Math.hypot(wx, wz)
  if (wl > 0) {
    wx /= wl
    wz /= wl
  }

  const speed = s.crouching ? PLAYER.crouchSpeed : input.sprint && fwd > 0 ? PLAYER.sprintSpeed : PLAYER.walkSpeed

  // Slope limit: on a face steeper than maxSlope, drop the uphill component of
  // the wish direction so the player slides along the face instead of climbing.
  if (wl > 0 && s.onGround && env.heightAt) {
    const eps = 0.3
    const gx = (env.heightAt(s.position.x + eps, s.position.z) - env.heightAt(s.position.x - eps, s.position.z)) / (2 * eps)
    const gz = (env.heightAt(s.position.x, s.position.z + eps) - env.heightAt(s.position.x, s.position.z - eps)) / (2 * eps)
    const slope = Math.hypot(gx, gz)
    if (slope > PLAYER.maxSlope) {
      const ux = gx / slope
      const uz = gz / slope
      const along = wx * ux + wz * uz
      if (along > 0) {
        wx -= ux * along
        wz -= uz * along
        const l2 = Math.hypot(wx, wz)
        if (l2 > 1e-6) {
          wx /= l2
          wz /= l2
        } else {
          wx = 0
          wz = 0
        }
      }
      // Coasting momentum must not carry the player uphill either.
      const vAlong = s.velocity.x * ux + s.velocity.z * uz
      if (vAlong > 0) {
        s.velocity.x -= ux * vAlong
        s.velocity.z -= uz * vAlong
      }
    }
  }

  const hasWish = wl > 0 && (wx !== 0 || wz !== 0)
  if (hasWish) {
    const accel = (s.onGround ? PLAYER.accel : PLAYER.airAccel) * dt
    s.velocity.x = moveToward(s.velocity.x, wx * speed, accel)
    s.velocity.z = moveToward(s.velocity.z, wz * speed, accel)
  } else if (s.onGround) {
    const f = Math.exp(-PLAYER.groundFriction * dt)
    s.velocity.x *= f
    s.velocity.z *= f
  }

  if (s.onGround) {
    if (input.jump) {
      s.velocity.y = PLAYER.jumpSpeed
      s.onGround = false
    } else {
      s.velocity.y = 0
    }
  } else {
    s.velocity.y -= PLAYER.gravity * dt
  }

  const prevX = s.position.x
  const prevZ = s.position.z
  let nx = prevX + s.velocity.x * dt
  let nz = prevZ + s.velocity.z * dt

  // Circular world boundary.
  const bx = nx - env.boundsCenter.x
  const bz = nz - env.boundsCenter.z
  const bd = Math.hypot(bx, bz)
  const maxR = env.boundsRadius - PLAYER.radius
  if (bd > maxR && bd > 1e-6) {
    const k = maxR / bd
    nx = env.boundsCenter.x + bx * k
    nz = env.boundsCenter.z + bz * k
  }

  // Circle colliders, two passes so corners between two trunks settle.
  for (let pass = 0; pass < 2; pass++) {
    for (const c of env.colliders) {
      const dx = nx - c.x
      const dz = nz - c.z
      const minD = c.radius + PLAYER.radius
      const d2 = dx * dx + dz * dz
      if (d2 < minD * minD) {
        const d = Math.sqrt(d2) || 1e-6
        const push = minD - d
        nx += (dx / d) * push
        nz += (dz / d) * push
      }
    }
  }

  const gh = env.heightAt ? env.heightAt(nx, nz) : 0
  if (s.onGround) {
    const prevGh = env.heightAt ? env.heightAt(prevX, prevZ) : 0
    if (gh - prevGh > PLAYER.maxStep) {
      // Too tall to step up: stay where we were.
      s.position.x = prevX
      s.position.z = prevZ
      s.position.y = prevGh
      s.velocity.x = 0
      s.velocity.z = 0
    } else {
      s.position.x = nx
      s.position.z = nz
      s.position.y = gh
    }
  } else {
    s.position.x = nx
    s.position.z = nz
    s.position.y += s.velocity.y * dt
    if (s.position.y <= gh) {
      s.position.y = gh
      s.velocity.y = 0
      s.onGround = true
    }
  }

  const horizontalSpeed = Math.hypot(s.velocity.x, s.velocity.z)
  if (s.onGround) s.bobPhase += dt * (4.2 + horizontalSpeed * 1.15)
  const targetBob = s.onGround ? clamp(horizontalSpeed / PLAYER.walkSpeed, 0, 1.4) : 0
  s.bobAmount = damp(s.bobAmount, targetBob, 8, dt)
  return s
}

function stepFly(s: PlayerState, input: MoveInput, dt: number, env: MoveEnv): PlayerState {
  const sin = Math.sin(s.yaw)
  const cos = Math.cos(s.yaw)
  const cp = Math.cos(s.pitch)
  const sp = Math.sin(s.pitch)
  const fwd = (input.forward ? 1 : 0) - (input.back ? 1 : 0)
  const strafe = (input.right ? 1 : 0) - (input.left ? 1 : 0)
  const lift = (input.up || input.jump ? 1 : 0) - (input.down || input.crouch ? 1 : 0)

  let wx = -sin * cp * fwd + cos * strafe
  let wy = sp * fwd + lift
  let wz = -cos * cp * fwd - sin * strafe
  const wl = Math.hypot(wx, wy, wz)
  const hasWish = wl > 0
  if (hasWish) {
    const speed = input.sprint ? PLAYER.flySprint : PLAYER.flySpeed
    const k = speed / wl
    wx *= k
    wy *= k
    wz *= k
    const accel = PLAYER.flyAccel * dt
    s.velocity.x = moveToward(s.velocity.x, wx, accel)
    s.velocity.y = moveToward(s.velocity.y, wy, accel)
    s.velocity.z = moveToward(s.velocity.z, wz, accel)
  } else {
    const f = Math.exp(-PLAYER.flyFriction * dt)
    s.velocity.x *= f
    s.velocity.y *= f
    s.velocity.z *= f
  }

  s.position.x += s.velocity.x * dt
  s.position.y += s.velocity.y * dt
  s.position.z += s.velocity.z * dt

  // Soft spherical bounds around the capture.
  const cx = s.position.x - env.boundsCenter.x
  const cy = s.position.y - (env.boundsCenterY ?? 0)
  const cz = s.position.z - env.boundsCenter.z
  const d = Math.hypot(cx, cy, cz)
  if (d > env.boundsRadius && d > 1e-6) {
    const k = env.boundsRadius / d
    s.position.x = env.boundsCenter.x + cx * k
    s.position.y = (env.boundsCenterY ?? 0) + cy * k
    s.position.z = env.boundsCenter.z + cz * k
    const nx = cx / d
    const ny = cy / d
    const nz = cz / d
    const vn = s.velocity.x * nx + s.velocity.y * ny + s.velocity.z * nz
    if (vn > 0) {
      s.velocity.x -= nx * vn
      s.velocity.y -= ny * vn
      s.velocity.z -= nz * vn
    }
  }
  s.onGround = false
  s.bobAmount = damp(s.bobAmount, 0, 8, dt)
  return s
}
