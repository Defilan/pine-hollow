import * as THREE from 'three'
import { TERRAIN_SIZE, pathMask, terrainHeight } from './terrainMath'
import { fbm2 } from '../../util/noise'
import { clamp } from '../../util/math'

export interface TerrainTextures {
  groundDiffuse: THREE.Texture
  groundNormal: THREE.Texture
  groundArm: THREE.Texture
  pathDiffuse: THREE.Texture
  pathNormal: THREE.Texture
  pathArm: THREE.Texture
}

const TERRAIN_SEGMENTS = 144
const MASK_SIZE = 256
const GROUND_TILE_METERS = 6
const PATH_TILE_METERS = 3.4

/**
 * Heightfield mesh with a two-layer ground shader: forest floor tiled by world
 * position and a footpath layer blended in through a generated mask texture.
 * The path layer is sampled manually from world XZ, so the same geometry UVs
 * can stay dedicated to the tiled forest floor maps.
 */
export class Terrain {
  readonly mesh: THREE.Mesh
  private readonly material: THREE.MeshStandardMaterial
  private readonly maskTexture: THREE.DataTexture

  constructor(textures: TerrainTextures) {
    const geometry = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, TERRAIN_SEGMENTS, TERRAIN_SEGMENTS)
    geometry.rotateX(-Math.PI / 2)
    const pos = geometry.attributes.position as THREE.BufferAttribute
    const uv = geometry.attributes.uv as THREE.BufferAttribute
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const z = pos.getZ(i)
      pos.setY(i, terrainHeight(x, z))
      // Tiled forest-floor UVs in metres.
      uv.setXY(i, x / GROUND_TILE_METERS, z / GROUND_TILE_METERS)
    }
    pos.needsUpdate = true
    uv.needsUpdate = true
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()

    this.maskTexture = this.buildMaskTexture()

    for (const t of [textures.groundDiffuse, textures.groundNormal, textures.groundArm]) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping
      t.needsUpdate = true
    }
    for (const t of [textures.pathDiffuse, textures.pathNormal, textures.pathArm]) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping
      t.needsUpdate = true
    }

    this.material = new THREE.MeshStandardMaterial({
      map: textures.groundDiffuse,
      normalMap: textures.groundNormal,
      roughnessMap: textures.groundArm,
      roughness: 1,
      metalness: 0,
      envMapIntensity: 0.55,
    })
    this.material.normalScale.set(1.15, 1.15)
    this.material.name = 'terrain-blend'

    const uniforms = {
      tPathDiffuse: { value: textures.pathDiffuse },
      tPathArm: { value: textures.pathArm },
      tMask: { value: this.maskTexture },
    }
    const sizeConst = TERRAIN_SIZE.toFixed(1)
    const pathTile = PATH_TILE_METERS.toFixed(2)

    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms)
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vGroundXZ;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGroundXZ = position.xz;')
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
          uniform sampler2D tPathDiffuse;
          uniform sampler2D tPathArm;
          uniform sampler2D tMask;
          varying vec2 vGroundXZ;`,
        )
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
          vec2 maskUv = vGroundXZ / ${sizeConst} + 0.5;
          vec4 maskSample = texture2D(tMask, maskUv);
          float pathWeight = maskSample.r;
          float groundMacro = maskSample.g;
          float edgeNoise = maskSample.b;
          vec3 groundAlbedo = texture2D(map, vMapUv).rgb * mix(0.80, 1.14, groundMacro);
          vec2 pathUv = vGroundXZ / ${pathTile};
          vec3 pathAlbedo = texture2D(tPathDiffuse, pathUv).rgb * mix(0.9, 1.06, groundMacro);
          float pathBlend = smoothstep(0.42, 0.72, pathWeight + (edgeNoise - 0.5) * 0.32);
          vec3 terrainAlbedo = mix(groundAlbedo, pathAlbedo, pathBlend);
          diffuseColor.rgb *= terrainAlbedo;
        `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `
          float roughnessFactor = roughness * texture2D(roughnessMap, vRoughnessMapUv).g;
          float pathRoughness = texture2D(tPathArm, vGroundXZ / ${pathTile}).g * roughness;
          roughnessFactor = mix(roughnessFactor, clamp(pathRoughness, 0.12, 1.0), pathBlend);
        `,
        )
    }
    this.material.customProgramCacheKey = () => 'terrain-blend'

    this.mesh = new THREE.Mesh(geometry, this.material)
    this.mesh.name = 'terrain'
    this.mesh.receiveShadow = true
    this.mesh.castShadow = false
  }

  private buildMaskTexture(): THREE.DataTexture {
    const data = new Uint8Array(MASK_SIZE * MASK_SIZE * 4)
    for (let j = 0; j < MASK_SIZE; j++) {
      for (let i = 0; i < MASK_SIZE; i++) {
        const x = ((i + 0.5) / MASK_SIZE - 0.5) * TERRAIN_SIZE
        const z = ((j + 0.5) / MASK_SIZE - 0.5) * TERRAIN_SIZE
        const idx = (j * MASK_SIZE + i) * 4
        const path = pathMask(x, z)
        const macro = clamp(0.5 + fbm2(x * 0.045 + 3.1, z * 0.045 - 7.7, 901, 3) * 1.4, 0, 1)
        const edge = clamp(0.5 + fbm2(x * 0.9, z * 0.9, 555, 2) * 1.6, 0, 1)
        data[idx] = Math.round(path * 255)
        data[idx + 1] = Math.round(macro * 255)
        data[idx + 2] = Math.round(edge * 255)
        data[idx + 3] = 255
      }
    }
    const texture = new THREE.DataTexture(data, MASK_SIZE, MASK_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType)
    texture.minFilter = THREE.LinearFilter
    texture.magFilter = THREE.LinearFilter
    texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping
    texture.colorSpace = THREE.NoColorSpace
    texture.needsUpdate = true
    return texture
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    this.material.dispose()
    this.maskTexture.dispose()
  }
}
