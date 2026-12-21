import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'

export type ProgressFn = (fraction: number) => void

/**
 * Small loader facade around three's loaders. Every public asset lives under
 * /assets (see assets.manifest.json). Loaded GLTF scenes are cloned per world
 * load, so nothing is cached across world switches except decoded textures.
 */
export class AssetStore {
  private readonly gltfLoader: GLTFLoader
  private readonly hdrLoader: HDRLoader
  private readonly texLoader: THREE.TextureLoader

  constructor() {
    this.gltfLoader = new GLTFLoader()
    this.gltfLoader.setMeshoptDecoder(MeshoptDecoder)
    this.hdrLoader = new HDRLoader()
    this.texLoader = new THREE.TextureLoader()
  }

  async loadGLB(url: string, onProgress?: ProgressFn): Promise<GLTF> {
    return this.gltfLoader.loadAsync(url, (event) => {
      if (onProgress && event.total > 0) onProgress(Math.min(1, event.loaded / event.total))
    })
  }

  async loadHDR(url: string, onProgress?: ProgressFn): Promise<THREE.DataTexture> {
    return this.hdrLoader.loadAsync(url, (event) => {
      if (onProgress && event.total > 0) onProgress(Math.min(1, event.loaded / event.total))
    })
  }

  async loadTexture(
    url: string,
    options: { srgb?: boolean; repeat?: boolean; anisotropy?: number } = {},
  ): Promise<THREE.Texture> {
    const tex = await this.texLoader.loadAsync(url)
    tex.colorSpace = options.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
    tex.wrapS = tex.wrapT = options.repeat === false ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping
    tex.anisotropy = options.anisotropy ?? 4
    tex.needsUpdate = true
    return tex
  }
}
