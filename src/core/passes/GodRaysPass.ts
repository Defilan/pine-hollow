import * as THREE from 'three'
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js'

// Screen-space volumetric light shafts.
//
// 1. A lightweight occluder proxy scene (dark canopy blobs, trunks, terrain)
//    is rendered from the main camera at half resolution over a white
//    background. White means "sky visible", black means "blocked".
// 2. A radial blur marches from every pixel toward the sun's screen position,
//    accumulating mask visibility with decay. Unoccluded rays toward the sun
//    produce bright shafts.
// 3. The shafts are added to the HDR scene colour in sun tint.
//
// The pass reads the current readBuffer and writes readBuffer + shafts into
// writeBuffer, so it must sit before bloom and OutputPass in the chain.

const SAMPLES = 28

export interface GodRaysOptions {
  occluderScene: THREE.Scene
  sunDir: THREE.Vector3
  color: THREE.Color
  intensity: number
}

export class GodRaysPass extends Pass {
  occluderScene: THREE.Scene
  sunDir: THREE.Vector3
  camera: THREE.Camera
  intensity: number
  color: THREE.Color
  resolutionScale = 0.5

  private readonly maskTarget: THREE.WebGLRenderTarget
  private readonly combine: THREE.ShaderMaterial
  private readonly quad: FullScreenQuad

  constructor(camera: THREE.Camera, opts: GodRaysOptions) {
    super()
    this.camera = camera
    this.occluderScene = opts.occluderScene
    this.sunDir = opts.sunDir
    this.color = opts.color
    this.intensity = opts.intensity
    this.needsSwap = true

    this.maskTarget = new THREE.WebGLRenderTarget(256, 256, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      type: THREE.UnsignedByteType,
    })
    this.maskTarget.texture.name = 'GodRays.mask'

    this.combine = new THREE.ShaderMaterial({
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDiffuse: { value: null as THREE.Texture | null },
        tMask: { value: this.maskTarget.texture },
        uSun: { value: new THREE.Vector2(0.5, 0.5) },
        uColor: { value: opts.color.clone() },
        uIntensity: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform sampler2D tMask;
        uniform vec2 uSun;
        uniform vec3 uColor;
        uniform float uIntensity;
        varying vec2 vUv;

        void main() {
          vec3 scene = texture2D(tDiffuse, vUv).rgb;
          vec2 delta = (vUv - uSun) / float(${SAMPLES});
          vec2 uv = vUv;
          float illum = 0.0;
          float weight = 1.0;
          float total = 0.0;
          for (int i = 0; i < ${SAMPLES}; i++) {
            uv -= delta;
            float visible = texture2D(tMask, clamp(uv, vec2(0.002), vec2(0.998))).r;
            illum += visible * weight;
            total += weight;
            weight *= 0.935;
          }
          float shafts = clamp(illum / total, 0.0, 1.0);
          shafts = pow(shafts, 2.2);
          // Fade shafts out right at the sun disc and pull their reach in
          // toward the sun, so distant sky stays a clean gradient instead of
          // showing large canopy-blob shadows.
          float d = length(vUv - uSun);
          shafts *= smoothstep(0.02, 0.2, d) * (1.0 - 0.9 * smoothstep(0.2, 0.7, d));
          vec3 col = scene + uColor * shafts * uIntensity;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    })
    this.quad = new FullScreenQuad(this.combine)
  }

  override setSize(width: number, height: number): void {
    this.maskTarget.setSize(Math.max(1, Math.floor(width * this.resolutionScale)), Math.max(1, Math.floor(height * this.resolutionScale)))
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    const camera = this.camera as THREE.PerspectiveCamera
    const prevTarget = renderer.getRenderTarget()
    const prevAutoClear = renderer.autoClear

    // 1. Occluder visibility mask from the main camera.
    renderer.setRenderTarget(this.maskTarget)
    renderer.autoClear = true
    renderer.setClearColor(0xffffff, 1)
    renderer.clear()
    renderer.render(this.occluderScene, camera)

    // 2. Sun screen position and visibility factor.
    const sunDir = this.sunDir
    const camDir = new THREE.Vector3()
    camera.getWorldDirection(camDir)
    const facing = camDir.dot(sunDir)
    const sunWorld = camera.position.clone().addScaledVector(sunDir, 1000)
    const ndc = sunWorld.clone().project(camera)
    if (camera.isPerspectiveCamera && facing > 0.05) {
      this.combine.uniforms.uSun.value.set((ndc.x + 1) / 2, (ndc.y + 1) / 2)
      // Fade as the sun moves off screen or behind the camera.
      const off = Math.max(Math.abs(ndc.x), Math.abs(ndc.y))
      const onScreen = 1 - THREE.MathUtils.smoothstep(off, 0.9, 1.6)
      const facingFade = THREE.MathUtils.smoothstep(facing, 0.05, 0.45)
      this.combine.uniforms.uIntensity.value = this.intensity * onScreen * facingFade
      this.combine.uniforms.uColor.value.copy(this.color)
      this.combine.uniforms.tDiffuse.value = readBuffer.texture
      this.quad.material = this.combine
      renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer)
      renderer.autoClear = false
      this.quad.render(renderer)
    } else {
      // Sun not visible: straight copy so the chain continues.
      this.combine.uniforms.uIntensity.value = 0
      this.combine.uniforms.tDiffuse.value = readBuffer.texture
      this.quad.material = this.combine
      renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer)
      renderer.autoClear = false
      this.quad.render(renderer)
    }

    renderer.autoClear = prevAutoClear
    renderer.setRenderTarget(prevTarget)
  }

  override dispose(): void {
    this.maskTarget.dispose()
    this.combine.dispose()
    this.quad.dispose()
  }
}
