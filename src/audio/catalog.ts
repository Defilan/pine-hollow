// Committed ambient loops under public/assets/audio (see assets.manifest.json
// and public/assets/ATTRIBUTION.md). Every clip is CC0 and loops seamlessly.
export const AUDIO_ASSETS = {
  'birds-forest': { url: '/assets/audio/birds_forest.mp3' },
  'wind-pines': { url: '/assets/audio/wind_pines.mp3' },
  campfire: { url: '/assets/audio/campfire.mp3' },
} as const

export type AudioAssetId = keyof typeof AUDIO_ASSETS

/** Procedural ambient clips synthesised at unlock time (no network). */
export const SYNTH_BEDS = ['room-tone'] as const

export function isAudioAssetId(id: string): id is AudioAssetId {
  return Object.prototype.hasOwnProperty.call(AUDIO_ASSETS, id)
}
