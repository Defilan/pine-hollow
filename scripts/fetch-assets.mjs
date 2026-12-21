// Downloads the pinned Poly Haven (CC0) assets, optimizes the glTF models with
// gltf-transform and writes the results into public/assets. Optimized outputs
// are committed, so this only needs to run when the manifest changes.
//
// Usage: node scripts/fetch-assets.mjs [--force] [--with-splats] [--only=models,textures,hdri,splats,audio]

import { execFileSync } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(await readFile(join(root, 'assets.manifest.json'), 'utf8'))
const args = new Set(process.argv.slice(2))
const force = args.has('--force')
const withSplats = args.has('--with-splats')
const onlyArg = process.argv.find((a) => a.startsWith('--only='))
const only = onlyArg ? new Set(onlyArg.slice(7).split(',')) : null
const want = (section) => (only ? only.has(section) : true)

const rawDir = join(root, '.cache/assets/raw')
const outDir = join(root, 'public/assets')
const api = 'https://api.polyhaven.com/files/'

async function exists(path) {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function download(url, dest) {
  if (!force && (await exists(dest))) return dest
  await mkdir(dirname(dest), { recursive: true })
  const tmp = `${dest}.part`
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`GET ${url} -> ${res.status}`)
  await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp))
  await rename(tmp, dest)
  return dest
}

async function getJson(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`)
  return res.json()
}

// --- models ---------------------------------------------------------------

async function fetchModels() {
  const { default: sharp } = await import('sharp')
  for (const model of manifest.models) {
    const outPath = join(outDir, model.out)
    if (!force && (await exists(outPath))) {
      console.log(`model ${model.id}: up to date`)
      continue
    }
    const files = await getJson(api + model.id)
    const gltfInfo = files.gltf?.[model.res]?.gltf
    if (!gltfInfo) throw new Error(`No gltf ${model.res} for ${model.id}`)
    const srcDir = join(rawDir, 'models', model.id)
    await rm(srcDir, { recursive: true, force: true })
    const gltfPath = join(srcDir, `${model.id}.gltf`)
    await download(gltfInfo.url, gltfPath)
    for (const [rel, info] of Object.entries(gltfInfo.include ?? {})) {
      await download(info.url, join(srcDir, rel))
    }
    await mkdir(dirname(outPath), { recursive: true })
    const cmd = [
      'optimize',
      gltfPath,
      outPath,
      '--compress',
      'meshopt',
      '--texture-compress',
      'webp',
      '--texture-size',
      String(model.textureSize),
      '--simplify-error',
      String(model.simplifyError),
      '--simplify-ratio',
      String(model.simplifyRatio),
    ]
    console.log(`model ${model.id}: optimizing`)
    execFileSync('npx', ['--no-install', 'gltf-transform', ...cmd], { stdio: 'pipe', cwd: root })
    if (model.alphaKey) {
      await mergeAlphaMap({ model, files, srcDir, outPath, sharp })
    }
    const s = await stat(outPath)
    console.log(`model ${model.id}: ${(s.size / 1e6).toFixed(2)} MB`)
  }
}

// --- alpha compositing ----------------------------------------------------

// Poly Haven's glTF packages put the colour of alpha-masked assets (leaves,
// ferns) in an opaque JPEG and ship the transparency mask as a separate file.
// The glTF itself only references the JPEG, so leaf cards render as opaque
// rectangles unless the mask is merged back in. After optimization this
// replaces each masked material's base colour texture with an RGBA WebP and
// switches BLEND to MASK (alpha test with depth writes).
function parseGlb(buf) {
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB file')
  const chunks = []
  let offset = 12
  while (offset < buf.length) {
    const length = buf.readUInt32LE(offset)
    const type = buf.readUInt32LE(offset + 4)
    chunks.push({ type, data: buf.subarray(offset + 8, offset + 8 + length) })
    offset += 8 + length
  }
  const jsonChunk = chunks.find((c) => c.type === 0x4e4f534a)
  const binChunk = chunks.find((c) => c.type === 0x004e4942)
  if (!jsonChunk || !binChunk) throw new Error('GLB is missing its JSON or BIN chunk')
  return { json: JSON.parse(jsonChunk.data.toString('utf8')), bin: Buffer.from(binChunk.data) }
}

function writeGlb(json, bin) {
  const jsonBuf = Buffer.from(JSON.stringify(json), 'utf8')
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4
  const binPad = (4 - (bin.length % 4)) % 4
  const jsonBody = jsonPad ? Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]) : jsonBuf
  const binBody = binPad ? Buffer.concat([bin, Buffer.alloc(binPad)]) : bin
  const header = Buffer.alloc(12)
  header.writeUInt32LE(0x46546c67, 0)
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(12 + 8 + jsonBody.length + 8 + binBody.length, 8)
  const jsonHeader = Buffer.alloc(8)
  jsonHeader.writeUInt32LE(jsonBody.length, 0)
  jsonHeader.writeUInt32LE(0x4e4f534a, 4)
  const binHeader = Buffer.alloc(8)
  binHeader.writeUInt32LE(binBody.length, 0)
  binHeader.writeUInt32LE(0x004e4942, 4)
  return Buffer.concat([header, jsonHeader, jsonBody, binHeader, binBody])
}

async function mergeAlphaMap({ model, files, srcDir, outPath, sharp }) {
  const res = model.res ?? '1k'
  const alphaInfo = files[model.alphaKey]?.[res]?.png ?? files[model.alphaKey]?.[res]?.jpg
  if (!alphaInfo) throw new Error(`No ${model.alphaKey} map ${res} for ${model.id}`)
  const alphaPath = join(srcDir, `alpha_${model.alphaKey}.${alphaInfo.url.endsWith('.png') ? 'png' : 'jpg'}`)
  await download(alphaInfo.url, alphaPath)

  const rawGltf = JSON.parse(await readFile(join(srcDir, `${model.id}.gltf`), 'utf8'))
  const { json, bin } = parseGlb(await readFile(outPath))
  const size = model.textureSize ?? 1024
  const mergedViews = new Map()
  for (const mat of json.materials ?? []) {
    if (mat.alphaMode !== 'MASK' && mat.alphaMode !== 'BLEND') continue
    const texIndex = mat.pbrMetallicRoughness?.baseColorTexture?.index
    const textureSource = (textures, index) => {
      const tex = index === undefined ? undefined : textures[index]
      return tex?.extensions?.EXT_texture_webp?.source ?? tex?.source
    }
    const source = textureSource(json.textures, texIndex)
    const image = source === undefined ? undefined : json.images[source]
    if (!image || image.bufferView === undefined) continue
    const rawMat = rawGltf.materials?.find((m) => m.name === mat.name)
    const rawTexIndex = rawMat?.pbrMetallicRoughness?.baseColorTexture?.index
    const rawSource = textureSource(rawGltf.textures, rawTexIndex)
    const rawUri = rawSource === undefined ? undefined : rawGltf.images[rawSource]?.uri
    if (!rawUri) throw new Error(`${model.id}: no raw base colour image for material ${mat.name}`)
    const rawPath = join(srcDir, rawUri)
    if (mergedViews.has(image.bufferView)) continue
    const diff = await sharp(rawPath)
      .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    const alpha = await sharp(alphaPath)
      .resize({ width: diff.info.width, height: diff.info.height, fit: 'fill' })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true })
    const webp = await sharp(diff.data, { raw: { width: diff.info.width, height: diff.info.height, channels: 3 } })
      .joinChannel(alpha.data, { raw: { width: alpha.info.width, height: alpha.info.height, channels: 1 } })
      .webp({ quality: 86, alphaQuality: 90 })
      .toBuffer()
    mergedViews.set(image.bufferView, webp)
    image.mimeType = 'image/webp'
    if (mat.alphaMode === 'BLEND') {
      mat.alphaMode = 'MASK'
      mat.alphaCutoff = 0.5
    }
  }
  if (mergedViews.size === 0) throw new Error(`${model.id}: no alpha-masked materials found`)
  // Only buffer 0 lives in the GLB BIN chunk. It holds the image views plus
  // the meshopt compressed payloads addressed from EXT_meshopt_compression
  // (the fallback views point at buffer 1, which is not stored). Repack both.
  const regions = []
  json.bufferViews.forEach((v, i) => {
    if ((v.buffer ?? 0) !== 0) return
    regions.push({ start: v.byteOffset ?? 0, length: v.byteLength, replacement: mergedViews.get(i), set: (off, len) => ((v.byteOffset = off), (v.byteLength = len)) })
  })
  for (const v of json.bufferViews) {
    const ext = v.extensions?.EXT_meshopt_compression
    if (!ext || (ext.buffer ?? 0) !== 0) continue
    regions.push({ start: ext.byteOffset ?? 0, length: ext.byteLength, set: (off, len) => ((ext.byteOffset = off), (ext.byteLength = len)) })
  }
  regions.sort((a, b) => a.start - b.start)
  const parts = []
  let offset = 0
  for (const r of regions) {
    const pad = (4 - (offset % 4)) % 4
    if (pad) {
      parts.push(Buffer.alloc(pad))
      offset += pad
    }
    const bytes = r.replacement ?? bin.subarray(r.start, r.start + r.length)
    r.set(offset, bytes.length)
    parts.push(bytes)
    offset += bytes.length
  }
  const tail = (4 - (offset % 4)) % 4
  if (tail) parts.push(Buffer.alloc(tail))
  json.buffers[0].byteLength = offset + tail
  await writeFile(outPath, writeGlb(json, Buffer.concat(parts)))
}

// --- textures -------------------------------------------------------------

async function fetchTextures() {
  const { default: sharp } = await import('sharp')
  for (const tex of manifest.textures) {
    const maps = { diff: 'Diffuse', nor: 'nor_gl', arm: 'arm' }
    for (const [suffix, key] of Object.entries(maps)) {
      const out = join(outDir, `${tex.out}_${suffix}.webp`)
      if (!force && (await exists(out))) continue
      const files = await getJson(api + tex.id)
      const jpg = files[key]?.[tex.res]?.jpg
      if (!jpg) throw new Error(`No ${key} ${tex.res} for ${tex.id}`)
      const raw = join(rawDir, 'textures', `${tex.id}_${suffix}.jpg`)
      await download(jpg.url, raw)
      await mkdir(dirname(out), { recursive: true })
      await sharp(raw)
        .resize({ width: tex.maxSize, height: tex.maxSize, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: tex.quality })
        .toFile(out)
      console.log(`texture ${tex.id}_${suffix}: done`)
    }
  }
}

// --- hdri -----------------------------------------------------------------

async function fetchHdri() {
  for (const h of manifest.hdri) {
    const out = join(outDir, h.out)
    if (!force && (await exists(out))) {
      console.log(`hdri ${h.id}: up to date`)
      continue
    }
    const files = await getJson(api + h.id)
    const hdr = files.hdri?.[h.res]?.hdr
    if (!hdr) throw new Error(`No hdri ${h.res} for ${h.id}`)
    await download(hdr.url, out)
    const s = await stat(out)
    console.log(`hdri ${h.id}: ${(s.size / 1e6).toFixed(2)} MB`)
  }
}

// --- splats ---------------------------------------------------------------

async function fetchSplats() {
  for (const splat of manifest.splats) {
    const out = join(outDir, splat.out)
    if (!force && (await exists(out))) {
      console.log(`splat ${splat.id}: up to date`)
      continue
    }
    await download(splat.url, out)
    const s = await stat(out)
    console.log(`splat ${splat.id}: ${(s.size / 1e6).toFixed(2)} MB`)
  }
}

// --- audio ----------------------------------------------------------------

async function fetchAudio() {
  // Short ambient loops from Freesound's public preview CDN (CC0). They are
  // small enough to commit directly under public/assets/audio.
  for (const clip of manifest.audio ?? []) {
    const outPath = join(outDir, clip.out)
    if (!force && (await exists(outPath))) {
      console.log(`audio ${clip.id}: up to date`)
      continue
    }
    await download(clip.url, outPath)
    const s = await stat(outPath)
    console.log(`audio ${clip.id}: ${(s.size / 1e6).toFixed(2)} MB`)
  }
}

// --- attribution ----------------------------------------------------------

async function writeAttribution() {
  const unique = (items) => [...new Set(items)]
  const modelIds = unique(manifest.models.map((m) => m.id))
  const lines = [
    '# Asset credits',
    '',
    'Generated by scripts/fetch-assets.mjs. Do not edit by hand.',
    '',
    '## Poly Haven (CC0 1.0, https://polyhaven.com/license)',
    '',
    ...modelIds.map((id) => `- Model \`${id}\` (https://polyhaven.com/a/${id}), optimized with gltf-transform (LOD variants share the same source)`),
    ...manifest.textures.map((t) => `- Texture \`${t.id}\` (https://polyhaven.com/a/${t.id})`),
    ...manifest.hdri.map((h) => `- HDRI \`${h.id}\` (https://polyhaven.com/a/${h.id})`),
    '',
    '## Gaussian splat scenes',
    '',
    ...manifest.splats.map(
      (s) => `- \`${s.out.replace(/^splats\//, '')}\`: ${s.credit}. Local copy is served from /assets/${s.out}; without it the app falls back to ${s.url}.`,
    ),
    '',
    '## Audio',
    '',
    ...(manifest.audio ?? []).map(
      (clip) => `- \`${clip.out.replace(/^audio\//, '')}\`: "${clip.title}" by ${clip.author} (${clip.page}), ${clip.license}`,
    ),
    '',
    '## Rendering',
    '',
    '- three.js (MIT), Spark Gaussian splat renderer (MIT)',
    '',
  ]
  await writeFile(join(outDir, 'ATTRIBUTION.md'), lines.join('\n'))
}

await mkdir(outDir, { recursive: true })
if (want('models')) await fetchModels()
if (want('textures')) await fetchTextures()
if (want('hdri')) await fetchHdri()
if (withSplats && want('splats')) await fetchSplats()
if (want('audio')) await fetchAudio()
await writeAttribution()
console.log('done')
