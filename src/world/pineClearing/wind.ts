// One shared time uniform drives the wind in every foliage material. Each
// material gets its own GLSL constants injected via onBeforeCompile, so the
// custom program cache key must include those constants.
export const windUniforms = {
  uTime: { value: 0 },
}

export interface WindOptions {
  key: string
  amplitude: number
  frequency: number
  /** Multiplier turning local vertex height into a 0..1 sway weight. */
  weightByHeight: number
}

export function applyWind(material: import('three').Material, opts: WindOptions): void {
  const { key, amplitude, frequency, weightByHeight } = opts
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 windOrigin = vec3(instanceMatrix[3].x, instanceMatrix[3].y, instanceMatrix[3].z);
          float windPhase = windOrigin.x * 0.31 + windOrigin.z * 0.23;
          float windWeight = clamp(position.y * ${weightByHeight.toFixed(4)}, 0.0, 1.0);
          float windGust = sin(uTime * ${frequency.toFixed(3)} + windPhase) * 0.62
            + sin(uTime * ${(frequency * 2.3).toFixed(3)} + windPhase * 1.7) * 0.38;
          transformed.x += windGust * ${amplitude.toFixed(4)} * windWeight;
          transformed.z += windGust * ${(amplitude * 0.6).toFixed(4)} * windWeight;
        #endif
        `,
      )
  }
  material.customProgramCacheKey = () => `wind:${key}`
  material.needsUpdate = true
}
