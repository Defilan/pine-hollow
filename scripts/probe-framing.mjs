// Framing / lighting probe: drives the built app with Playwright and measures
// screenshots numerically (brightness, contrast, clipped area, sun position).
// Used to tune the HDRI sun alignment and the splat room spawn pose.
//
// Usage: npm run build && node scripts/probe-framing.mjs sun|shots|room-grid|room-origin
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'
import sharp from 'sharp'

const mode = process.argv[2] ?? 'sun'
const PORT = Number(process.env.PROBE_PORT ?? 4300 + Math.floor(Math.random() * 500))
const BASE = `http://127.0.0.1:${PORT}`
const OUT = 'artifacts/probe'
await mkdir(OUT, { recursive: true })

const server = spawn('npx', ['--no-install', 'vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore', detached: true })
let browser

async function stats(buf, tw = 160, th = 90) {
  const { data, info } = await sharp(buf).resize(tw, th, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const n = info.width * info.height
  let sum = 0
  let sum2 = 0
  let max = 0
  let maxX = 0
  let maxY = 0
  const lums = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const l = 0.2126 * data[i * 3] + 0.7152 * data[i * 3 + 1] + 0.0722 * data[i * 3 + 2]
    lums[i] = l
    sum += l
    sum2 += l * l
    if (l > max) {
      max = l
      maxX = i % info.width
      maxY = Math.floor(i / info.width)
    }
  }
  const mean = sum / n
  const std = Math.sqrt(Math.max(0, sum2 / n - mean * mean))
  // centroid of the brightest 1% pixels
  const sorted = Array.from(lums).sort((a, b) => b - a)
  const thresh = sorted[Math.floor(n * 0.01)]
  let cx = 0
  let cy = 0
  let cw = 0
  for (let i = 0; i < n; i++) {
    if (lums[i] >= thresh) {
      cx += (i % info.width) * lums[i]
      cy += Math.floor(i / info.width) * lums[i]
      cw += lums[i]
    }
  }
  // centroid of clipped (>= 250) pixels: isolates the sun disc from bright sky
  let kx = 0, ky = 0, kn = 0
  for (let i = 0; i < n; i++) if (lums[i] >= 250) { kx += (i % info.width); ky += Math.floor(i / info.width); kn++ }
  const clipped = kn > 0 ? [+(kx / kn / (info.width - 1)).toFixed(3), +(ky / kn / (info.height - 1)).toFixed(3), kn] : null
  return {
    clipped,
    mean: +mean.toFixed(1),
    std: +std.toFixed(1),
    p50: +sorted[Math.floor(n * 0.5)].toFixed(0),
    p95: +sorted[Math.floor(n * 0.05)].toFixed(0),
    max: +max.toFixed(0),
    maxAt: [+(maxX / (info.width - 1)).toFixed(2), +(maxY / (info.height - 1)).toFixed(2)],
    centroid: [+(cx / cw / (info.width - 1)).toFixed(2), +(cy / cw / (info.height - 1)).toFixed(2)],
  }
}

async function boot() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(BASE)
      if (r.ok) break
    } catch {
      // retry
    }
    await sleep(250)
  }
  browser = await chromium.launch({ headless: true, channel: 'chromium', args: ['--ignore-gpu-blocklist'] })
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 })
  page.on('pageerror', (e) => console.log('[pageerror]', e.message.slice(0, 300)))
  const splatOverride = process.env.PROBE_SPLAT ? `?splat=${encodeURIComponent(process.env.PROBE_SPLAT)}` : ''
  await page.goto(BASE + '/' + splatOverride)
  await page.waitForFunction(() => document.body.dataset.ready === 'true', undefined, { timeout: 120000 })
  await page.click('#btn-start')
  await page.waitForFunction(() => document.body.dataset.state === 'playing', undefined, { timeout: 10000 })
  await sleep(1500)
  if (process.env.PROBE_QUALITY) {
    await page.evaluate((q) => window.__app.setQuality(q), process.env.PROBE_QUALITY)
    await sleep(1200)
  }
  return page
}

try {
  const page = await boot()
  if (mode === 'sun') {
    const az = -1.2
    const elev = 0.4898264383563405
    const yawForAz = (azimuth) => Math.atan2(-Math.cos(azimuth), -Math.sin(azimuth))
    const candidates = [
      ['face-sun-center', { x: 1.2, z: 2.5, yaw: yawForAz(az), pitch: elev }],
      ['face-away-center', { x: 1.2, z: 2.5, yaw: yawForAz(az) + Math.PI, pitch: 0.15 }],
      ['face-sun-knoll', { x: -8.6, z: -8.2, yaw: yawForAz(az), pitch: elev * 0.7 }],
      ['face-sun-east', { x: 1.2, z: 2.5, yaw: yawForAz(az + 1.57), pitch: elev * 0.6 }],
      ['face-mirror-west', { x: 1.2, z: 2.5, yaw: yawForAz(-az), pitch: elev * 0.8 }],
      ['look-up', { x: 1.2, z: 2.5, yaw: 0, pitch: 1.1 }],
    ]
    for (const [name, pose] of candidates) {
      await page.evaluate((p) => window.__app.setPose(p), pose)
      await sleep(600)
      const shot = await page.screenshot()
      await sharp(shot).toFile(`${OUT}/sun-${name}.png`)
      const s = await stats(shot, 480, 270)
      console.log(name.padEnd(20), JSON.stringify(s))
    }
  } else if (mode === 'shots') {
    const yawForAz = (azimuth) => Math.atan2(-Math.cos(azimuth), -Math.sin(azimuth))
    const poses = [
      ['spawn', { x: 2.4, z: 15.5, yaw: 0.12, pitch: -0.05 }],
      ['path', { x: 1.5, z: 8.5, yaw: 0.15, pitch: -0.03 }],
      ['campfire', { x: 1.2, z: 3.2, yaw: 0.05, pitch: -0.14 }],
      ['sun', { x: 4.5, z: 4.0, yaw: yawForAz(-1.2), pitch: 0.16 }],
      ['knoll', { x: -8.6, z: -8.2, yaw: 2.3, pitch: -0.08 }],
      ['log', { x: 4.0, z: 4.5, yaw: yawForAz(-0.46), pitch: -0.1 }],
      ['sunbeam', { x: -1.0, z: 9.0, yaw: yawForAz(-0.9), pitch: 0.05 }],
    ]
    for (const [name, pose] of poses) {
      await page.evaluate((p) => window.__app.setPose(p), pose)
      await sleep(700)
      const shot = await page.screenshot()
      await sharp(shot).toFile(`${OUT}/shot-${name}.png`)
      console.log(name.padEnd(10), JSON.stringify(await stats(shot, 320, 180)))
    }
  } else if (mode === 'room-spawn') {
    await page.evaluate(() => window.__app.switchWorld('splat'))
    await page.waitForFunction(() => document.body.dataset.state === 'playing' && document.body.dataset.world === 'splat', undefined, { timeout: 180000 })
    for (const wait of [500, 1500, 3000, 5000]) {
      await sleep(wait)
      const pose = await page.evaluate(() => ({ p: window.__app.getPlayer(), c: window.__app.getCamera(), locked: window.__app.isLocked(), stats: window.__app.getStats() }))
      const shot = await page.screenshot()
      await sharp(shot).toFile(`${OUT}/room-spawn-${wait}.png`)
      console.log(`after +${wait}ms`, JSON.stringify(pose).slice(0, 260), JSON.stringify(await stats(shot)))
    }
  } else if (mode === 'room-origin') {
    await page.evaluate(() => window.__app.switchWorld('splat'))
    await page.waitForFunction(() => document.body.dataset.state === 'playing' && document.body.dataset.world === 'splat', undefined, { timeout: 180000 })
    await sleep(2500)
    const results = []
    for (const px of [-12, -4, 0, 6, 16, 30]) for (const pz of [-8, 0, 8]) for (const py of [-3, -1, 1, 3]) {
      for (const yaw of [Math.PI / 2, Math.PI / 2 + 0.5, Math.PI / 2 - 0.5, 0, Math.PI]) {
        for (const pitch of [-0.15, 0.05, 0.25]) {
          await page.evaluate((p) => window.__app.setPose(p), { x: px, z: pz, y: py - 1.7, yaw, pitch })
          await sleep(90)
          const shot = await page.screenshot()
          const s = await stats(shot)
          results.push({ px, pz, py, yaw: +yaw.toFixed(2), pitch, ...s })
        }
      }
    }
    results.sort((a, b) => b.mean + b.std - (a.mean + a.std))
    for (const r of results.slice(0, 14)) console.log(`px${r.px} pz${r.pz} py${r.py} yaw${r.yaw} pitch${r.pitch}`, 'mean', r.mean, 'std', r.std, 'p50', r.p50, 'p95', r.p95, 'max', r.max)
    for (const [i, r] of results.slice(0, 5).entries()) {
      await page.evaluate((p) => window.__app.setPose(p), { x: r.px, z: r.pz, y: r.py - 1.7, yaw: r.yaw, pitch: r.pitch })
      await sleep(500)
      await page.screenshot({ path: `${OUT}/splat-best-${i}.png` })
    }
  } else if (mode === 'room-grid') {
    await page.evaluate(() => window.__app.switchWorld('splat'))
    await page.waitForFunction(() => document.body.dataset.state === 'playing' && document.body.dataset.world === 'splat', undefined, { timeout: 180000 })
    await sleep(2500)
    const info = await page.evaluate(() => window.__app.getSplatInfo())
    console.log('info', JSON.stringify(info))
    const { min, max } = info.box
    const size = max.map((v, i) => v - min[i])
    const center = max.map((v, i) => (v + min[i]) / 2)
    console.log('center', center.map((v) => v.toFixed(1)), 'size', size.map((v) => v.toFixed(1)))
    const results = []
    const SKIP_VALLEY_GRID = process.env.PROBE_GRID === '1'
    const fr = process.env.PROBE_FR ? process.env.PROBE_FR.split(',').map(Number) : [0.5, 0.28, 0.72]
    for (const fx of (SKIP_VALLEY_GRID ? fr : [])) for (const fz of fr) for (const fy of [0.35, 0.5, 0.65]) {
      const pos = { x: min[0] + size[0] * fx, y: min[1] + size[1] * fy - 1.7, z: min[2] + size[2] * fz }
      for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        await page.evaluate((p) => window.__app.setPose(p), { ...pos, yaw, pitch: 0 })
        await sleep(120)
        const shot = await page.screenshot()
        const s = await stats(shot)
        results.push({ name: `x${fx}-y${fy}-z${fz}-yaw${yaw.toFixed(2)}`, pos, yaw, ...s })
      }
    }
    results.sort((a, b) => b.mean + b.std - (a.mean + a.std))
    console.log('--- top candidates ---')
    for (const r of results.slice(0, 12)) console.log(r.name.padEnd(28), 'mean', r.mean, 'std', r.std, 'p50', r.p50, 'p95', r.p95)
    for (const [i, r] of results.slice(0, 4).entries()) {
      await page.evaluate((p) => window.__app.setPose(p), { ...r.pos, yaw: r.yaw, pitch: 0 })
      await sleep(400)
      await page.screenshot({ path: `${OUT}/valley-best-${i}.png` })
    }
    // Also try the raw origin with a few yaws, as in Spark's webxr example.
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      await page.evaluate((p) => window.__app.setPose(p), { x: 0, y: -1.7 + 0.3, z: 0, yaw, pitch: 0 })
      await sleep(300)
      const shot = await page.screenshot()
      await sharp(shot).toFile(`${OUT}/room-origin-yaw${yaw.toFixed(2)}.png`)
      console.log('origin', yaw.toFixed(2), JSON.stringify(await stats(shot)))
    }
  }
} catch (err) {
  console.log('PROBE ERROR', err)
} finally {
  if (browser) await browser.close().catch(() => undefined)
  try {
    process.kill(-server.pid, 'SIGTERM')
  } catch {
    server.kill('SIGTERM')
  }
}
