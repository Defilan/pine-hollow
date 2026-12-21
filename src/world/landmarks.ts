// Landmarks are the shared vocabulary between the 3D world, the HUD and the
// LLM narrator: the guide resolves what the crosshair points at through this
// registry, and the same facts are handed to the model as grounding.

export interface Landmark {
  id: string
  name: string
  /** World position on the terrain (XZ); y is looked up at runtime. */
  x: number
  z: number
  /** Height of the landmark's focal point above the ground. */
  yOffset: number
  /** Inside this radius (m) the player counts as standing at the landmark. */
  radius: number
  /** Extra distance (m) the landmark can be picked from when looked at directly. */
  viewDistance: number
  /** Grounding facts for the LLM. */
  facts: string[]
  /** Curated lines used when the local narrator is offline. */
  ambient: string[]
}

export interface LookOrigin {
  x: number
  y: number
  z: number
}

export interface LookDir {
  x: number
  y: number
  z: number
}

export function resolveLookTarget(
  origin: LookOrigin,
  dir: LookDir,
  landmarks: ReadonlyArray<Landmark>,
  heightAt?: (x: number, z: number) => number,
): Landmark | null {
  const len = Math.hypot(dir.x, dir.y, dir.z)
  if (len < 1e-6) return null
  const dx0 = dir.x / len
  const dy0 = dir.y / len
  const dz0 = dir.z / len

  let best: Landmark | null = null
  let bestScore = -Infinity
  for (const l of landmarks) {
    const ty = (heightAt ? heightAt(l.x, l.z) : 0) + l.yOffset
    const vx = l.x - origin.x
    const vy = ty - origin.y
    const vz = l.z - origin.z
    const dist = Math.hypot(vx, vy, vz)
    let score = -Infinity
    if (dist <= l.radius) {
      // Standing at the landmark: closer wins.
      score = 10 - dist * 0.25
    } else if (dist <= l.radius + l.viewDistance) {
      const dot = (vx * dx0 + vy * dy0 + vz * dz0) / dist
      if (dot >= 0.55) score = dot * 2 + (1 - dist / (l.radius + l.viewDistance))
    }
    if (score > bestScore) {
      bestScore = score
      best = l
    }
  }
  return best
}

export function nearbyLandmarks(x: number, z: number, landmarks: ReadonlyArray<Landmark>, range: number): Landmark[] {
  return landmarks
    .map((l) => ({ l, d: Math.hypot(l.x - x, l.z - z) }))
    .filter((e) => e.d <= range)
    .sort((a, b) => a.d - b.d)
    .map((e) => e.l)
}
