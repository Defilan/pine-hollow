import { describe, expect, it } from 'vitest'
import {
  PLAYER,
  NEUTRAL_INPUT,
  applyLook,
  createPlayerState,
  stepPlayer,
  type MoveEnv,
  type MoveInput,
  type PlayerState,
} from '../src/controls/controllerMath'
import { terrainHeight, terrainSlope, SPAWN } from '../src/world/pineClearing/terrainMath'

const flatEnv = (overrides: Partial<MoveEnv> = {}): MoveEnv => ({
  mode: 'walk',
  colliders: [],
  boundsCenter: { x: 0, z: 0 },
  boundsRadius: 1e6,
  ...overrides,
})

const input = (overrides: Partial<MoveInput> = {}): MoveInput => ({ ...NEUTRAL_INPUT, ...overrides })

function simulate(s: PlayerState, inp: MoveInput, seconds: number, env: MoveEnv, dt = 1 / 60): PlayerState {
  const steps = Math.round(seconds / dt)
  for (let i = 0; i < steps; i++) stepPlayer(s, inp, dt, env)
  return s
}

describe('FirstPersonController kinematics', () => {
  it('reaches walk speed with inertia rather than instantly', () => {
    const s = createPlayerState(0, 0, 0, 0)
    stepPlayer(s, input({ forward: true }), 1 / 60, flatEnv())
    const firstSpeed = Math.hypot(s.velocity.x, s.velocity.z)
    expect(firstSpeed).toBeGreaterThan(0.1)
    expect(firstSpeed).toBeLessThan(PLAYER.walkSpeed * 0.75)
    simulate(s, input({ forward: true }), 0.5, flatEnv())
    expect(Math.hypot(s.velocity.x, s.velocity.z)).toBeCloseTo(PLAYER.walkSpeed, 2)
    // Forward at yaw 0 moves down -Z.
    expect(s.position.z).toBeLessThan(-1)
    expect(Math.abs(s.position.x)).toBeLessThan(1e-6)
  })

  it('sprints faster than walking and coasts to a stop with friction', () => {
    const walk = createPlayerState(0, 0, 0, 0)
    const sprint = createPlayerState(0, 0, 0, 0)
    simulate(walk, input({ forward: true }), 1, flatEnv())
    simulate(sprint, input({ forward: true, sprint: true }), 1, flatEnv())
    expect(Math.hypot(sprint.velocity.x, sprint.velocity.z)).toBeCloseTo(PLAYER.sprintSpeed, 2)
    expect(Math.hypot(sprint.velocity.x, sprint.velocity.z)).toBeGreaterThan(Math.hypot(walk.velocity.x, walk.velocity.z) * 1.5)

    const before = Math.abs(sprint.position.z)
    simulate(sprint, input(), 0.1, flatEnv())
    expect(Math.hypot(sprint.velocity.x, sprint.velocity.z)).toBeLessThan(PLAYER.sprintSpeed * 0.6)
    expect(Math.abs(sprint.position.z)).toBeGreaterThan(before)
    simulate(sprint, input(), 2, flatEnv())
    expect(Math.hypot(sprint.velocity.x, sprint.velocity.z)).toBeLessThan(0.01)
  })

  it('cannot sprint backwards', () => {
    const s = createPlayerState(0, 0, 0, 0)
    simulate(s, input({ back: true, sprint: true }), 1, flatEnv())
    expect(Math.hypot(s.velocity.x, s.velocity.z)).toBeCloseTo(PLAYER.walkSpeed, 2)
    expect(s.position.z).toBeGreaterThan(0)
  })

  it('jumps to the ballistic apex and lands back on the ground', () => {
    const s = createPlayerState(0, 0, 0, 0)
    stepPlayer(s, input({ jump: true }), 1 / 60, flatEnv())
    expect(s.onGround).toBe(false)
    let apex = 0
    let steps = 0
    while (!s.onGround && steps < 600) {
      apex = Math.max(apex, s.position.y)
      stepPlayer(s, input(), 1 / 60, flatEnv())
      steps++
    }
    expect(s.onGround).toBe(true)
    const expected = (PLAYER.jumpSpeed * PLAYER.jumpSpeed) / (2 * PLAYER.gravity)
    expect(apex).toBeGreaterThan(expected * 0.9)
    expect(apex).toBeLessThan(expected * 1.08)
    expect(s.position.y).toBeCloseTo(0, 6)
  })

  it('crouch lowers the eye height smoothly and slows movement', () => {
    const s = createPlayerState(0, 0, 0, 0)
    stepPlayer(s, input({ crouch: true }), 1 / 60, flatEnv())
    expect(s.eyeHeight).toBeGreaterThan(PLAYER.eyeCrouch)
    expect(s.eyeHeight).toBeLessThan(PLAYER.eyeStand)
    simulate(s, input({ crouch: true }), 0.6, flatEnv())
    expect(s.eyeHeight).toBeCloseTo(PLAYER.eyeCrouch, 2)
    simulate(s, input({ crouch: true, forward: true }), 1, flatEnv())
    expect(Math.hypot(s.velocity.x, s.velocity.z)).toBeCloseTo(PLAYER.crouchSpeed, 2)
  })

  it('pushes the player out of trunk colliders and never leaves them inside', () => {
    const env = flatEnv({ colliders: [{ x: 0, z: -5, radius: 1.0 }] })
    for (const start of [
      [0, 0, 0, 0],
      [0.2, -4.0, 0, 0],
      [-0.3, -4.2, 0, 0],
      [0.9, -4.3, 0, 0],
    ] as const) {
      const s = createPlayerState(start[0], 0, start[1], start[3])
      s.velocity.z = -8
      simulate(s, input({ forward: true, sprint: true }), 2, env)
      const d = Math.hypot(s.position.x - 0, s.position.z + 5)
      expect(d).toBeGreaterThanOrEqual(1.0 + PLAYER.radius - 1e-6)
    }
  })

  it('clamps the player inside the circular boundary', () => {
    const env = flatEnv({ boundsRadius: 20 })
    const s = createPlayerState(0, 0, 19.5, 0)
    s.yaw = Math.PI // face +Z, outward
    simulate(s, input({ forward: true, sprint: true }), 2, env)
    expect(Math.hypot(s.position.x, s.position.z)).toBeLessThanOrEqual(20 - PLAYER.radius + 1e-6)
  })

  it('blocks climbing a 45 degree face beyond the slope limit', () => {
    // Ramp rising toward -Z at 45 degrees.
    const ramp = (x: number, z: number): number => Math.max(0, -z) * Math.tan((45 * Math.PI) / 180) + x * 0
    const env = flatEnv({ heightAt: ramp })
    const s = createPlayerState(0, 0, 1, 0)
    const startY = s.position.y
    simulate(s, input({ forward: true, sprint: true }), 1.5, env)
    // The ramp begins at z = 0; the player may reach the foot but must not climb it.
    // The slope probe reaches 0.3 m ahead, so the player may gain at most that
    // much of the face before uphill motion is cancelled.
    expect(s.position.z).toBeGreaterThan(-0.4)
    expect(s.position.y - startY).toBeLessThan(0.35)
    void terrainSlope
  })

  it('walks up gentle terrain and follows the ground height', () => {
    const gentle = (x: number, _z: number): number => 0.25 * x
    const env = flatEnv({ heightAt: gentle })
    const s = createPlayerState(0, 0, 0, 0)
    s.yaw = Math.PI / 2 // face -X
    simulate(s, input({ forward: true }), 2, env)
    expect(s.position.x).toBeLessThan(-3)
    expect(s.position.y).toBeCloseTo(gentle(s.position.x, s.position.z), 6)
    expect(s.onGround).toBe(true)
  })

  it('does not tunnel through the ground on a huge dt spike', () => {
    const s = createPlayerState(0, 0, 0, 0)
    stepPlayer(s, input({ jump: true }), 1 / 60, flatEnv())
    for (let i = 0; i < 25; i++) stepPlayer(s, input(), 0.5, flatEnv())
    expect(s.position.y).toBeGreaterThanOrEqual(0)
    expect(s.onGround).toBe(true)
  })

  it('walks on the real clearing terrain from the spawn point', () => {
    const env = flatEnv({ heightAt: terrainHeight })
    const s = createPlayerState(SPAWN.x, terrainHeight(SPAWN.x, SPAWN.z), SPAWN.z, SPAWN.yaw)
    expect(s.position.y - terrainHeight(s.position.x, s.position.z)).toBeCloseTo(0, 6)
    simulate(s, input({ forward: true }), 3, env)
    expect(s.position.y).toBeCloseTo(terrainHeight(s.position.x, s.position.z), 6)
    expect(Math.hypot(s.velocity.x, s.velocity.z)).toBeGreaterThan(0.1)
  })

  it('clamps pitch and turns with the mouse', () => {
    const s = createPlayerState(0, 0, 0, 0)
    applyLook(s, 100, 0)
    expect(s.yaw).toBeLessThan(0)
    applyLook(s, 0, -100000)
    expect(s.pitch).toBeCloseTo(PLAYER.maxPitch, 6)
    applyLook(s, 0, 100000)
    expect(s.pitch).toBeCloseTo(-PLAYER.maxPitch, 6)
  })
})

describe('Fly mode (splat world)', () => {
  const flyEnv: MoveEnv = { mode: 'fly', colliders: [], boundsCenter: { x: 0, z: 0 }, boundsRadius: 10, boundsCenterY: 0 }

  it('moves along the look direction including pitch', () => {
    const s = createPlayerState(0, 0, 0, 0)
    s.pitch = Math.PI / 4
    simulate(s, input({ forward: true }), 1, flyEnv)
    expect(s.position.z).toBeLessThan(-1.5)
    expect(s.position.y).toBeGreaterThan(1.5)
    expect(Math.hypot(s.position.x, s.position.y, s.position.z)).toBeLessThanOrEqual(10 + 1e-6)
  })

  it('stays inside the capture bounds sphere and removes outward velocity', () => {
    const s = createPlayerState(0, 0, 9, Math.PI) // facing +Z, toward the edge
    simulate(s, input({ forward: true, sprint: true }), 3, flyEnv)
    expect(Math.hypot(s.position.x, s.position.y, s.position.z)).toBeLessThanOrEqual(10 + 1e-6)
    expect(s.velocity.z).toBeLessThanOrEqual(1e-6)
  })
})
