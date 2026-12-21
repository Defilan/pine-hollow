import * as THREE from 'three'
import type { QualitySettings } from '../../core/Quality'
import { ENV_ROTATION_Y, FOG_COLOR, FOG_DENSITY, SUN_COLOR, SUN_DIRECTION, SUN_INTENSITY } from './sun'

const SHADOW_EXTENT = 27
const SHADOW_DISTANCE = 90

/**
 * Image-based sky lighting plus the single directional sun. The HDRI drives
 * both the visible background and the PMREM environment map; rotating it by
 * ENV_ROTATION_Y moves its baked sun onto SUN_DIRECTION so the visible sun disc,
 * the shadow-casting light and the specular highlights all agree.
 */
export class SkyLighting {
  readonly sun: THREE.DirectionalLight
  readonly sunDirection = SUN_DIRECTION.clone()
  private readonly scene: THREE.Scene
  private readonly hdri: THREE.DataTexture
  private readonly envTarget: THREE.WebGLRenderTarget

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, hdri: THREE.DataTexture, quality: QualitySettings) {
    this.scene = scene
    this.hdri = hdri

    hdri.mapping = THREE.EquirectangularReflectionMapping
    hdri.colorSpace = THREE.NoColorSpace
    hdri.needsUpdate = true

    const pmrem = new THREE.PMREMGenerator(renderer)
    pmrem.compileEquirectangularShader()
    this.envTarget = pmrem.fromEquirectangular(hdri)
    pmrem.dispose()

    scene.background = hdri
    // Slightly under 1 so the bright hazy sky keeps its gradient under ACES
    // instead of clipping to white around the sun.
    scene.backgroundIntensity = 0.46
    scene.backgroundBlurriness = 0.0
    scene.backgroundRotation.set(0, ENV_ROTATION_Y, 0)
    scene.environment = this.envTarget.texture
    scene.environmentIntensity = 0.58
    scene.environmentRotation.set(0, ENV_ROTATION_Y, 0)
    scene.fog = new THREE.FogExp2(FOG_COLOR, FOG_DENSITY)

    this.sun = new THREE.DirectionalLight(SUN_COLOR, SUN_INTENSITY)
    this.sun.position.copy(SUN_DIRECTION).multiplyScalar(SHADOW_DISTANCE)
    this.sun.target.position.set(0, 0, 0)
    this.sun.castShadow = true
    const cam = this.sun.shadow.camera
    cam.left = -SHADOW_EXTENT
    cam.right = SHADOW_EXTENT
    cam.top = SHADOW_EXTENT
    cam.bottom = -SHADOW_EXTENT
    cam.near = 10
    cam.far = SHADOW_DISTANCE * 2 + 30
    this.sun.shadow.bias = -0.0004
    this.sun.shadow.normalBias = 0.06
    this.sun.shadow.radius = 2.5
    scene.add(this.sun)
    scene.add(this.sun.target)

    this.applyQuality(quality)
  }

  applyQuality(quality: QualitySettings): void {
    const size = quality.shadowMapSize
    this.sun.castShadow = quality.shadows
    if (this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.mapSize.set(size, size)
      // Force three to allocate a new shadow map at the new resolution.
      this.sun.shadow.map?.dispose()
      this.sun.shadow.map = null
    }
  }

  dispose(): void {
    this.scene.background = null
    this.scene.environment = null
    this.scene.fog = null
    this.scene.remove(this.sun)
    this.scene.remove(this.sun.target)
    this.sun.shadow.map?.dispose()
    this.sun.dispose()
    this.envTarget.dispose()
    this.hdri.dispose()
  }
}
