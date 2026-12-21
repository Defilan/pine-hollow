import * as THREE from 'three'
import { TAU, mulberry32 } from '../../util/math'
import { terrainHeight } from './terrainMath'

/**
 * The Ember Ring: a stone-ringed campfire with crossed logs, two additive
 * flame planes with a procedural shader, a GPU-animated ember column and one
 * flickering point light. The only dynamic light in the clearing.
 */
export class Campfire {
  readonly group: THREE.Group
  readonly light: THREE.PointLight
  private readonly flames: THREE.ShaderMaterial
  private readonly embers: THREE.ShaderMaterial
  private readonly disposables: Array<{ dispose(): void }> = []
  private readonly baseIntensity: number

  constructor(x: number, z: number) {
    const group = new THREE.Group()
    group.name = 'campfire'
    const groundY = terrainHeight(x, z)
    group.position.set(x, groundY, z)
    this.group = group

    const rng = mulberry32(99)

    // Stone ring.
    const stoneGeo = new THREE.IcosahedronGeometry(0.17, 1)
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x4d4a46, roughness: 0.95, metalness: 0 })
    const stones = new THREE.InstancedMesh(stoneGeo, stoneMat, 9)
    const m4 = new THREE.Matrix4()
    const q = new THREE.Quaternion()
    const e = new THREE.Euler()
    const s = new THREE.Vector3()
    const p = new THREE.Vector3()
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU + rng() * 0.2
      const r = 0.62 + rng() * 0.08
      e.set(rng() * 0.4, rng() * TAU, rng() * 0.3)
      q.setFromEuler(e)
      p.set(Math.cos(a) * r, 0.07, Math.sin(a) * r)
      const sc = 0.8 + rng() * 0.45
      s.set(sc, sc * 0.72, sc)
      m4.compose(p, q, s)
      stones.setMatrixAt(i, m4)
    }
    stones.instanceMatrix.needsUpdate = true
    stones.castShadow = true
    stones.receiveShadow = true
    stones.name = 'fire-stones'
    group.add(stones)
    this.disposables.push(stoneGeo, stoneMat, { dispose: () => stones.dispose() })

    // Crossed logs.
    const logGeo = new THREE.CylinderGeometry(0.055, 0.07, 0.86, 7)
    const logMat = new THREE.MeshStandardMaterial({ color: 0x2a1d15, roughness: 0.92 })
    for (let i = 0; i < 3; i++) {
      const log = new THREE.Mesh(logGeo, logMat)
      log.rotation.set(Math.PI / 2 - 0.28, (i / 3) * Math.PI, 0)
      log.position.set(0, 0.1, 0)
      log.castShadow = true
      log.receiveShadow = true
      group.add(log)
    }
    this.disposables.push(logGeo, logMat)

    // Flame planes (procedural additive shader).
    this.flames = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        varying vec2 vUv;

        float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
        }

        void main() {
          vec2 uv = vUv;
          float t = uTime;
          float n = noise(vec2(uv.x * 3.2, uv.y * 2.6 - t * 2.6)) * 0.62
                  + noise(vec2(uv.x * 7.5 + 4.0, uv.y * 5.5 - t * 4.2)) * 0.38;
          float width = mix(0.34, 0.05, clamp(uv.y + (n - 0.5) * 0.45, 0.0, 1.0));
          float body = smoothstep(width, width * 0.15, abs(uv.x - 0.5 + (n - 0.5) * 0.18));
          float base = smoothstep(0.0, 0.12, uv.y);
          float top = smoothstep(1.0, 0.45, uv.y + (n - 0.5) * 0.5);
          float shape = body * base * top;
          float core = smoothstep(0.45, 0.95, shape);
          vec3 col = mix(vec3(1.0, 0.22, 0.02), vec3(1.0, 0.78, 0.32), core);
          gl_FragColor = vec4(col * shape * 3.2, 1.0);
        }
      `,
    })
    const flameGeo = new THREE.PlaneGeometry(0.62, 0.95, 1, 1)
    for (let i = 0; i < 2; i++) {
      const flame = new THREE.Mesh(flameGeo, this.flames)
      flame.position.set(0, 0.5, 0)
      flame.rotation.y = (i * Math.PI) / 2 + 0.5
      flame.renderOrder = 6
      group.add(flame)
    }
    this.disposables.push(flameGeo, this.flames)

    // Rising embers.
    const EMBERS = 36
    const emberPositions = new Float32Array(EMBERS * 3)
    const emberSeeds = new Float32Array(EMBERS * 3)
    for (let i = 0; i < EMBERS; i++) {
      emberPositions[i * 3] = (rng() - 0.5) * 0.3
      emberPositions[i * 3 + 1] = 0.25
      emberPositions[i * 3 + 2] = (rng() - 0.5) * 0.3
      emberSeeds[i * 3] = rng()
      emberSeeds[i * 3 + 1] = rng()
      emberSeeds[i * 3 + 2] = rng()
    }
    const emberGeo = new THREE.BufferGeometry()
    emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPositions, 3))
    emberGeo.setAttribute('aSeed', new THREE.BufferAttribute(emberSeeds, 3))
    this.embers = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uPixelRatio: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec3 aSeed;
        uniform float uTime;
        uniform float uPixelRatio;
        varying float vLife;
        void main() {
          float life = fract(uTime * (0.22 + aSeed.x * 0.25) + aSeed.y);
          vec3 p = position;
          p.y += life * (1.6 + aSeed.z * 1.2);
          p.x += sin(life * 6.0 + aSeed.z * 12.0) * 0.22 * life;
          p.z += cos(life * 5.0 + aSeed.x * 10.0) * 0.22 * life;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = (2.0 + aSeed.x * 2.5) * uPixelRatio * (10.0 / max(-mv.z, 0.6)) * (1.0 - life * 0.6);
          vLife = (1.0 - life) * smoothstep(0.0, 0.08, life);
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vLife;
        void main() {
          float d = length(gl_PointCoord - vec2(0.5));
          float a = smoothstep(0.5, 0.1, d);
          gl_FragColor = vec4(vec3(1.0, 0.55, 0.18) * a * vLife * 2.4, 1.0);
        }
      `,
    })
    const emberPoints = new THREE.Points(emberGeo, this.embers)
    emberPoints.frustumCulled = false
    emberPoints.renderOrder = 7
    group.add(emberPoints)
    this.disposables.push(emberGeo, this.embers, { dispose: () => emberPoints.geometry.dispose() })

    this.light = new THREE.PointLight(0xff8036, 16, 18, 2)
    this.light.position.set(0, 0.85, 0)
    this.baseIntensity = 16
    group.add(this.light)
  }

  setPixelRatio(ratio: number): void {
    this.embers.uniforms.uPixelRatio.value = ratio
  }

  update(time: number): void {
    this.flames.uniforms.uTime.value = time
    this.embers.uniforms.uTime.value = time
    const flicker = 0.86 + 0.09 * Math.sin(time * 11.3) + 0.05 * Math.sin(time * 23.7 + 1.3)
    this.light.intensity = this.baseIntensity * flicker
  }

  dispose(): void {
    this.light.dispose()
    for (const d of this.disposables) d.dispose()
  }
}
