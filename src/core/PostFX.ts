import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js'
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js'
import { GodRaysPass } from './passes/GodRaysPass'
import { createColorGradePass } from './passes/ColorGradePass'
import type { QualitySettings } from './Quality'

// UnrealBloomPass blurs its input directly. The HDRI sun is thousands of
// times brighter than the sky, so without a ceiling its bloom halo floods the
// whole frame to white. Scaling anything above uMax down to uMax (hue
// preserving) keeps the sun as a modest glow; ACES maps values above ~6 to
// near-white anyway, so nothing visible is lost after tone mapping.
const HDR_CLAMP_SHADER = {
  name: 'HdrClampShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uMax: { value: 6.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uMax;
    varying vec2 vUv;
    void main() {
      vec3 c = max(texture2D(tDiffuse, vUv).rgb, 0.0);
      float peak = max(c.r, max(c.g, c.b));
      if (peak > uMax) c *= uMax / peak;
      gl_FragColor = vec4(c, 1.0);
    }
  `,
}

export interface GodRaysConfig {
  occluderScene: THREE.Scene
  sunDir: THREE.Vector3
  color: THREE.Color
  intensity: number
}

export interface PostFXConfig {
  kind: 'mesh' | 'splat'
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  quality: QualitySettings
  godRays?: GodRaysConfig
  /**
   * Luminance the bloom threshold is compared against in linear HDR. The
   * clearing keeps it high so only the sun, embers and wet highlights bloom;
   * the splat scene gets a slightly softer threshold.
   */
  bloom?: { strength: number; radius: number; threshold: number }
}

/**
 * Owns the EffectComposer and rebuilds the pass chain whenever the world or
 * quality preset changes. The chain is:
 *
 *   RenderPass -> GTAO (mesh, medium/high) -> GodRays (mesh, medium/high)
 *   -> UnrealBloom -> ColorGrade -> OutputPass -> SMAA/FXAA
 *
 * Passes before OutputPass operate on a half-float linear HDR buffer; tone
 * mapping and sRGB conversion happen exactly once in OutputPass, and the
 * anti-aliasing pass runs on the LDR result.
 */
export class PostFX {
  readonly composer: EffectComposer
  private readonly grade: ShaderPass
  private readonly output: OutputPass
  private gtao: GTAOPass | null = null
  private godRays: GodRaysPass | null = null
  private bloom: UnrealBloomPass | null = null
  private aa: SMAAPass | FXAAPass | null = null
  private config: PostFXConfig | null = null
  private width = 1
  private height = 1

  constructor(renderer: THREE.WebGLRenderer) {
    // No explicit render target: EffectComposer allocates half-float HDR buffers.
    this.composer = new EffectComposer(renderer)
    this.grade = createColorGradePass()
    this.output = new OutputPass()
  }

  get passes(): string[] {
    return this.composer.passes.map((p) => p.constructor.name)
  }

  configure(config: PostFXConfig): void {
    this.config = config
    const { quality, kind } = config
    const passes = this.composer.passes
    passes.length = 0

    this.gtao?.dispose()
    this.gtao = null
    this.godRays?.dispose()
    this.godRays = null
    this.bloom?.dispose()
    this.bloom = null
    this.aa?.dispose()
    this.aa = null

    passes.push(new RenderPass(config.scene, config.camera))

    if (kind === 'mesh' && quality.gtao) {
      const gtao = new GTAOPass(config.scene, config.camera, this.width, this.height)
      gtao.output = GTAOPass.OUTPUT.Default
      gtao.blendIntensity = 0.8
      gtao.updateGtaoMaterial({
        radius: 0.55,
        distanceExponent: 1.2,
        thickness: 1.2,
        scale: 1.0,
        samples: quality.preset === 'high' ? 16 : 12,
        distanceFallOff: 1.0,
      })
      gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 4, radiusExponent: 1, rings: 2, samples: 12 })
      this.gtao = gtao
      passes.push(gtao)
    }

    if (kind === 'mesh' && quality.godRays && config.godRays) {
      const godRays = new GodRaysPass(config.camera, config.godRays)
      this.godRays = godRays
      passes.push(godRays)
    }

    if (quality.bloom) {
      passes.push(new ShaderPass(HDR_CLAMP_SHADER))
      const b = config.bloom ?? (kind === 'mesh' ? { strength: 0.16, radius: 0.6, threshold: 1.0 } : { strength: 0.08, radius: 0.5, threshold: 1.05 })
      const bloom = new UnrealBloomPass(new THREE.Vector2(this.width, this.height), b.strength, b.radius, b.threshold)
      this.bloom = bloom
      passes.push(bloom)
    }

    passes.push(this.grade)
    passes.push(this.output)

    if (quality.aa === 'smaa') {
      const smaa = new SMAAPass()
      this.aa = smaa
      passes.push(smaa)
    } else {
      const fxaa = new FXAAPass()
      this.aa = fxaa
      passes.push(fxaa)
    }

    // Keep the newly added passes matched to the current canvas size.
    this.composer.setSize(this.width, this.height)
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.width = Math.max(1, Math.floor(width))
    this.height = Math.max(1, Math.floor(height))
    this.composer.setPixelRatio(pixelRatio)
    this.composer.setSize(this.width, this.height)
  }

  render(time: number, dt: number): void {
    if (!this.config) return
    this.grade.uniforms.uTime.value = time
    this.composer.render(dt)
  }

  dispose(): void {
    this.composer.passes.length = 0
    this.gtao?.dispose()
    this.godRays?.dispose()
    this.bloom?.dispose()
    this.aa?.dispose()
    this.composer.dispose()
  }
}
