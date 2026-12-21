// Locates the sun in a Radiance .hdr equirect image and prints its direction
// using three.js's equirectangular mapping (u = atan2(z, x) / 2PI + 0.5,
// v = asin(y) / PI + 0.5, with the HDR texture uploaded flipped).
//
// Usage: node scripts/find-sun.mjs public/assets/hdri/qwantani_puresky_2k.hdr

import { readFileSync } from 'node:fs'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'

const file = process.argv[2] ?? 'public/assets/hdri/qwantani_puresky_2k.hdr'
const buf = readFileSync(file)
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
const { width, height, data } = new HDRLoader().parse(ab)

// Positive half-float bit patterns are ordered like their values, so the raw
// sums are enough to rank pixels by brightness.
const samples = []
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4
    samples.push([data[i] + data[i + 1] + data[i + 2], x, y])
  }
}
samples.sort((a, b) => b[0] - a[0])
const top = samples.slice(0, 200)
let su = 0
let sv = 0
let sw = 0
for (const [w, x, y] of top) {
  su += ((x + 0.5) / width) * w
  sv += ((y + 0.5) / height) * w
  sw += w
}
const u = su / sw
const vFromTop = sv / sw
const phi = (u - 0.5) * Math.PI * 2
const elev = (0.5 - vFromTop) * Math.PI
const dir = { x: Math.cos(elev) * Math.cos(phi), y: Math.sin(elev), z: Math.cos(elev) * Math.sin(phi) }
console.log(JSON.stringify({ file, width, height, u, vFromTop, azimuth: phi, elevation: elev, dir }, null, 2))
