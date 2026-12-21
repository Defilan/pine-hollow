import * as THREE from 'three'
import { TAU, mulberry32 } from '../../util/math'

/**
 * Floating dust motes that catch the sunlight in the clearing. One Points
 * object with a tiny shader; drift and twinkle are computed on the GPU from a
 * per-particle seed, so there is no per-frame CPU work.
 */
export class DustMotes {
  readonly points: THREE.Points
  private readonly material: THREE.ShaderMaterial
  private readonly geometry: THREE.BufferGeometry

  constructor(count: number, pixelRatio = 1, center = { x: 0, z: 0 }) {
    const rng = mulberry32(31337)
    const positions = new Float32Array(count * 3)
    const seeds = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      const angle = rng() * TAU
      const r = Math.sqrt(rng()) * 15
      positions[i * 3] = center.x + Math.cos(angle) * r
      positions[i * 3 + 1] = 0.25 + rng() * 4.6
      positions[i * 3 + 2] = center.z + Math.sin(angle) * r
      seeds[i * 3] = rng()
      seeds[i * 3 + 1] = rng()
      seeds[i * 3 + 2] = rng()
    }
    this.geometry = new THREE.BufferGeometry()
    this.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    this.geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3))
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(center.x, 3, center.z), 22)

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: pixelRatio },
        uColor: { value: new THREE.Color(1.0, 0.82, 0.58) },
        uOpacity: { value: 0.38 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aSeed;
        uniform float uTime;
        uniform float uPixelRatio;
        varying float vTwinkle;
        void main() {
          vec3 p = position;
          float t = uTime * (0.12 + aSeed.x * 0.18);
          p.x += sin(t * 1.3 + aSeed.y * 6.2831) * 0.7 + sin(t * 0.7 + aSeed.z * 9.0) * 0.3;
          p.z += cos(t * 1.1 + aSeed.x * 5.1) * 0.7;
          p.y += sin(t * 0.9 + aSeed.z * 4.0) * 0.4 + mod(uTime * 0.045 + aSeed.y, 1.0) * 0.5;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float size = 0.8 + aSeed.y * 1.4;
          gl_PointSize = min(size * uPixelRatio * (10.0 / max(-mv.z, 1.2)), 4.5 * uPixelRatio);
          vTwinkle = 0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * (0.4 + aSeed.z * 0.8) + aSeed.x * 20.0));
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying float vTwinkle;
        void main() {
          float d = length(gl_PointCoord - vec2(0.5));
          float a = smoothstep(0.5, 0.08, d);
          gl_FragColor = vec4(uColor * a * vTwinkle * uOpacity, 1.0);
        }
      `,
    })
    this.points = new THREE.Points(this.geometry, this.material)
    this.points.name = 'dust-motes'
    this.points.frustumCulled = false
    this.points.visible = count > 0
    this.points.renderOrder = 5
  }

  setPixelRatio(ratio: number): void {
    this.material.uniforms.uPixelRatio.value = ratio
  }

  setEnabled(enabled: boolean): void {
    this.points.visible = enabled && this.geometry.getAttribute('position').count > 0
  }

  update(time: number): void {
    this.material.uniforms.uTime.value = time
  }

  dispose(): void {
    this.geometry.dispose()
    this.material.dispose()
  }
}
