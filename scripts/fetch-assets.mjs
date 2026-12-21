// Downloads the pinned Poly Haven (CC0) assets, optimizes the glTF models with
// gltf-transform and writes the results into public/assets. Optimized outputs
// are committed, so this only needs to run when the manifest changes.
//
// Usage: node scripts/fetch-assets.mjs [--force] [--with-splats] [--only=models,textures,hdri,splats]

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
    const s = await stat(outPath)
    console.log(`model ${model.id}: ${(s.size / 1e6).toFixed(2)} MB`)
  }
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
await writeAttribution()
console.log('done')
