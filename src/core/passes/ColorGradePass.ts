import * as THREE from 'three'
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'

// Film-style grade applied to the linear HDR buffer before OutputPass tone maps
// it: subtle chromatic aberration, contrast around mid grey, saturation, cool
// shadows / warm highlights, vignette and luma-weighted film grain.

export const ColorGradeShader = {
  name: 'ColorGradeShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uContrast: { value: 1.06 },
    uSaturation: { value: 1.08 },
    uVignette: { value: 0.26 },
    uGrain: { value: 0.022 },
    uCA: { value: 0.0014 },
    uShadowTint: { value: new THREE.Vector3(0.97, 1.0, 1.05) },
    uHighlightTint: { value: new THREE.Vector3(1.05, 1.0, 0.94) },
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
    uniform float uTime;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uCA;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 dir = vUv - 0.5;
      float r2 = dot(dir, dir);
      // Radial chromatic aberration, negligible in the centre.
      vec2 ca = dir * r2 * uCA * 4.0;
      vec3 c;
      c.r = texture2D(tDiffuse, vUv + ca).r;
      c.g = texture2D(tDiffuse, vUv).g;
      c.b = texture2D(tDiffuse, vUv - ca).b;
      c = max(c, 0.0);

      float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(luma), c, uSaturation);

      // Contrast around mid grey (0.18 linear).
      c = (c - 0.18) * uContrast + 0.18;
      c = max(c, 0.0);

      luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c *= mix(uShadowTint, uHighlightTint, smoothstep(0.02, 0.55, luma));

      float vig = smoothstep(0.25, 1.05, sqrt(r2) * 1.4142);
      c *= 1.0 - uVignette * vig;

      float grain = hash12(vUv * vec2(1920.0, 1080.0) + fract(uTime) * 91.7) - 0.5;
      c += grain * uGrain * mix(1.0, 0.35, smoothstep(0.05, 0.8, luma));

      gl_FragColor = vec4(max(c, 0.0), 1.0);
    }
  `,
}

export function createColorGradePass(): ShaderPass {
  return new ShaderPass(ColorGradeShader)
}
