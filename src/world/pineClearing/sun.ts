import * as THREE from 'three'

// Sun constants for the Pine Hollow sky.
// HDRI_SUN was measured from public/assets/hdri/qwantani_puresky_2k.hdr by
// scripts/find-sun.mjs (brightest region of the equirect image, three.js
// mapping). SUN_TARGET_AZIMUTH is the direction we want the sun to occupy in
// world space, chosen so the light rakes across the clearing toward the spawn
// path. The environment is rotated to line the HDRI's sun up with it.
export const HDRI_SUN = {
  azimuth: 0.629404052040325,
  elevation: 0.4898264383563405,
} as const

/** Azimuth of the sun in world space (radians, atan2(z, x)). */
export const SUN_TARGET_AZIMUTH = -1.2

// Rotation applied to scene.backgroundRotation / environmentRotation.
// Measured against rendered frames: three samples the background/environment
// at Ry(-rotation) * viewDir, so the visible sun azimuth becomes
// HDRI_SUN.azimuth - ENV_ROTATION_Y. This value lands it on the target.
export const ENV_ROTATION_Y = HDRI_SUN.azimuth - SUN_TARGET_AZIMUTH

export const SUN_DIRECTION = new THREE.Vector3(
  Math.cos(HDRI_SUN.elevation) * Math.cos(SUN_TARGET_AZIMUTH),
  Math.sin(HDRI_SUN.elevation),
  Math.cos(HDRI_SUN.elevation) * Math.sin(SUN_TARGET_AZIMUTH),
).normalize()

export const SUN_COLOR = new THREE.Color(0xffc38c)
export const SUN_INTENSITY = 3.4
export const FOG_COLOR = new THREE.Color(0x9a8f84)
export const FOG_DENSITY = 0.0135
