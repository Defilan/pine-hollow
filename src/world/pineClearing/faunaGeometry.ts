// Small low-poly fauna geometry built from coloured primitives, merged into
// one BufferGeometry per creature. Kept procedural: Poly Haven ships no animal
// models (checked 2026-12-21), and these are silhouettes read at a distance.

import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export interface Part {
  geometry: THREE.BufferGeometry
  color: THREE.ColorRepresentation
  position?: [number, number, number]
  rotation?: [number, number, number]
  scale?: [number, number, number]
}

/** Shared clock for the wing-flap shaders, driven by World.update's time. */
export const faunaTime = { value: 0 }

function colorGeometry(geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation): THREE.BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry
  const c = new THREE.Color(color)
  const count = g.getAttribute('position').count
  const colors = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) {
    colors[i * 3] = c.r
    colors[i * 3 + 1] = c.g
    colors[i * 3 + 2] = c.b
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  // uv is present on all primitives; drop it so joins stay consistent.
  if (g.getAttribute('uv')) g.deleteAttribute('uv')
  return g
}

export function buildColoredGeometry(parts: Part[]): THREE.BufferGeometry {
  const prepared: THREE.BufferGeometry[] = []
  for (const part of parts) {
    const g = part.geometry.clone()
    if (part.scale) g.scale(part.scale[0], part.scale[1], part.scale[2])
    if (part.rotation) {
      g.rotateX(part.rotation[0])
      g.rotateY(part.rotation[1])
      g.rotateZ(part.rotation[2])
    }
    if (part.position) g.translate(part.position[0], part.position[1], part.position[2])
    prepared.push(colorGeometry(g, part.color))
    g.dispose()
  }
  const merged = mergeGeometries(prepared, false)
  for (const g of prepared) g.dispose()
  if (!merged) throw new Error('fauna geometry merge failed')
  merged.computeBoundingBox()
  merged.computeBoundingSphere()
  return merged
}

/**
 * Adds a wing flapping vertex offset driven by a per-instance phase. Wing
 * vertices carry an `aFlap` weight (0 on the body, +/-1 at the wing tips).
 */
export function applyFlap(
  material: THREE.Material,
  opts: { key: string; speed: number; amplitude: number; timeUniform: { value: number } },
): void {
  const { key, speed, amplitude, timeUniform } = opts
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aFlap;\nattribute float aPhase;\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        transformed.y += sin(uTime * ${speed.toFixed(3)} + aPhase) * aFlap * ${amplitude.toFixed(4)};`,
      )
  }
  material.customProgramCacheKey = () => `flap:${key}`
  material.needsUpdate = true
}

/** Wing telemetry for the shared flap geometry: `aFlap` and `aPhase` per vertex. */
export function setFlapAttributes(geometry: THREE.BufferGeometry, wingXThreshold: number, ramp = 0.35): void {
  const pos = geometry.getAttribute('position')
  const flap = new Float32Array(pos.count)
  for (let i = 0; i < pos.count; i++) {
    const x = Math.abs(pos.getX(i))
    // 0 on the body, ramping to 1 toward the wing tips.
    flap[i] = x <= wingXThreshold ? 0 : Math.min(1, (x - wingXThreshold) / ramp) * Math.sign(pos.getX(i) || 1)
  }
  geometry.setAttribute('aFlap', new THREE.BufferAttribute(flap, 1))
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(new Float32Array(pos.count), 1))
}

export function setInstancePhase(geometry: THREE.BufferGeometry, phases: Float32Array): void {
  geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1))
}

export function disposeGeometry(geometry: THREE.BufferGeometry): void {
  geometry.dispose()
}
