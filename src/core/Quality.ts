export type QualityPreset = 'low' | 'medium' | 'high'

export interface QualitySettings {
  preset: QualityPreset
  /** Multiplier applied on top of the device pixel ratio cap. */
  resolutionScale: number
  /** Cap for the renderer pixel ratio before resolutionScale. */
  pixelRatioCap: number
  shadows: boolean
  shadowMapSize: number
  gtao: boolean
  godRays: boolean
  bloom: boolean
  aa: 'fxaa' | 'smaa'
  /** Fraction of scatter instances that are shown. */
  density: number
  /** Fraction of wildlife shown (birds, butterflies, squirrels); 1 keeps all. */
  faunaDensity: number
  dust: boolean
  /** SparkRenderer.maxStdDev (lower is faster). */
  splatMaxStdDev: number
  /** SplatMesh.lodScale (higher is more detailed). */
  splatLodScale: number
}

export const QUALITY_PRESETS: Record<QualityPreset, QualitySettings> = {
  low: {
    preset: 'low',
    resolutionScale: 0.75,
    pixelRatioCap: 1,
    shadows: true,
    shadowMapSize: 1024,
    gtao: false,
    godRays: false,
    bloom: false,
    aa: 'fxaa',
    density: 0.45,
    faunaDensity: 0.5,
    dust: false,
    splatMaxStdDev: Math.sqrt(5),
    splatLodScale: 0.6,
  },
  medium: {
    preset: 'medium',
    resolutionScale: 1,
    pixelRatioCap: 1,
    shadows: true,
    shadowMapSize: 2048,
    gtao: true,
    godRays: true,
    bloom: true,
    aa: 'smaa',
    density: 0.75,
    faunaDensity: 0.8,
    dust: true,
    splatMaxStdDev: Math.sqrt(8),
    splatLodScale: 1,
  },
  high: {
    preset: 'high',
    resolutionScale: 1,
    pixelRatioCap: 1.5,
    shadows: true,
    shadowMapSize: 4096,
    gtao: true,
    godRays: true,
    bloom: true,
    aa: 'smaa',
    density: 1,
    faunaDensity: 1,
    dust: true,
    splatMaxStdDev: Math.sqrt(8),
    splatLodScale: 1.25,
  },
}

export const QUALITY_ORDER: QualityPreset[] = ['low', 'medium', 'high']
export const QUALITY_STORAGE_KEY = 'pine-hollow.quality'

export function nextPreset(preset: QualityPreset): QualityPreset {
  const i = QUALITY_ORDER.indexOf(preset)
  return QUALITY_ORDER[(i + 1) % QUALITY_ORDER.length]
}

export function isQualityPreset(value: unknown): value is QualityPreset {
  return value === 'low' || value === 'medium' || value === 'high'
}

interface DeviceHints {
  hardwareConcurrency?: number
  devicePixelRatio?: number
  coarsePointer?: boolean
  reducedMotion?: boolean
}

// First-run guess only; the user's explicit choice is persisted and wins.
export function detectPreset(hints: DeviceHints): QualityPreset {
  if (hints.coarsePointer) return 'low'
  const cores = hints.hardwareConcurrency ?? 8
  const dpr = hints.devicePixelRatio ?? 1
  if (cores <= 4) return 'low'
  if (cores >= 8 && dpr >= 1) return 'medium'
  return 'low'
}
