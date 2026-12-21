// End-to-end smoke test: boots the built app with `vite preview`, drives it
// through Playwright (Chromium), and writes screenshots + a JSON report to
// artifacts/. Fails on console errors, unhandled rejections and failed checks.
//
// Usage: npm run build && npm run smoke

import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { chromium } from 'playwright'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const artifacts = resolve(root, 'artifacts')
const EXPECT_SPLAT = process.env.SMOKE_SKIP_SPLAT !== '1'
let BASE = ''

const results = []
const consoleErrors = []
const consoleNetworkNoise = []
const failedRequests = []

function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`)
}

async function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return true
    } catch {
      // retry
    }
    await sleep(250)
  }
  return false
}

async function startPreview(port, extraEnv = {}) {
  // detached puts npx and its vite child in one process group so the whole
  // group can be killed afterwards; otherwise a stale preview server keeps
  // the port bound for the next run.
  const proc = spawn('npx', ['--no-install', 'vite', 'preview', '--port', String(port), '--strictPort'], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...extraEnv },
    detached: true,
  })
  proc.stderr.on('data', (d) => process.env.SMOKE_VERBOSE && process.stderr.write(d))
  return {
    proc,
    stop() {
      try {
        process.kill(-proc.pid, 'SIGTERM')
      } catch {
        proc.kill('SIGTERM')
      }
    },
  }
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const s = createNetServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address()
      s.close(() => resolve(port))
    })
  })
}

// Minimal OpenAI-compatible endpoint so the smoke test can exercise the real
// streaming path through the Vite preview proxy without a local LLM.
function startMockLlm() {
  const MOCK_REPLY = ['Warm firelight ', 'flickers across the stones ', 'while the pines lean in to listen.']
  const server = createServer((req, res) => {
    const url = req.url ?? ''
    if (req.method === 'GET' && url.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ object: 'list', data: [{ id: 'deepseek-mock', object: 'model' }] }))
      return
    }
    if (req.method === 'POST' && url.endsWith('/chat/completions')) {
      let body = ''
      req.on('data', (c) => (body += c))
      req.on('end', () => {
        let parsed = {}
        try {
          parsed = JSON.parse(body)
        } catch {
          // ignore
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
        const pieces = parsed.stream === false ? [MOCK_REPLY.join('')] : MOCK_REPLY
        pieces.forEach((piece, i) => {
          setTimeout(() => {
            if (parsed.stream !== false) {
              res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: piece } }] })}\n\n`)
              if (i === pieces.length - 1) {
                // vLLM-style trailing usage chunk with an empty choices array.
                res.write('data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":10}}\n\n')
                res.write('data: [DONE]\n\n')
                res.end()
              }
            } else {
              res.write(JSON.stringify({ choices: [{ message: { role: 'assistant', content: piece } }] }))
              res.end()
            }
          }, 40 * (i + 1))
        })
      })
      return
    }
    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end('{"error":"not found"}')
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolve({ server, url: `http://127.0.0.1:${addr.port}` })
    })
  })
}

async function main() {
  await mkdir(artifacts, { recursive: true })
  const mockLlm = await startMockLlm()
  const port = Number(process.env.SMOKE_PORT ?? (await freePort()))
  BASE = `http://127.0.0.1:${port}`
  // Point the preview proxy at the mock endpoint for this run.
  const server = await startPreview(port, { LLM_TARGET: mockLlm.url })
  let browser
  try {
    if (!(await waitForServer(BASE))) throw new Error('preview server did not start')

    // The full Chromium build (channel: 'chromium') gets hardware WebGL through
    // ANGLE/Metal on this Mac; the default headless shell falls back to
    // SwiftShader and renders at about 1 fps. Ubuntu CI runners have no GPU, so
    // route WebGL through ANGLE on SwiftShader there.
    const launchArgs = ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader']
    if (process.platform === 'linux') launchArgs.push('--use-gl=angle', '--use-angle=swiftshader')
    browser = await chromium.launch({
      headless: true,
      channel: 'chromium',
      args: launchArgs,
    })
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })
    const page = await context.newPage()

    page.on('console', (msg) => {
      if (msg.type() !== 'error') return
      const text = msg.text()
      if (/\/llm\/|localhost:8000\/v1\/|ERR_CONNECTION_REFUSED|Failed to load resource/.test(text)) consoleNetworkNoise.push(text)
      else consoleErrors.push(text)
    })
    page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`))
    page.on('requestfailed', (req) => {
      const url = req.url()
      if (/\/llm\/|localhost:8000\/v1\//.test(url)) return
      failedRequests.push(`${url} :: ${req.failure()?.errorText}`)
    })

    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => document.body.dataset.ready === 'true', undefined, { timeout: 120000 })
    check('clearing world loads', true)
    await page.screenshot({ path: resolve(artifacts, '01-loading-ready.png') })

    const app = (fn, arg) => page.evaluate(fn, arg)
    const stats = () => app(() => window.__app.getStats())
    const audioState = () => app(() => window.__app.getAudioState())
    const avgLevel = async (samples = 6) => {
      let sum = 0
      for (let i = 0; i < samples; i++) {
        await sleep(50)
        sum += (await audioState()).level
      }
      return sum / samples
    }

    // --- enter the world ----------------------------------------------------
    await page.click('#btn-start')
    await page.waitForFunction(() => document.body.dataset.state === 'playing', undefined, { timeout: 10000 })
    await sleep(1200)
    check('enters playing state', (await app(() => window.__app.getState())) === 'playing')
    // First-run detection depends on reported CPU cores; pin medium so the
    // fauna and draw-count checks see the same preset on every runner.
    await app(() => window.__app.setQuality('medium'))
    const initial = await app(() => ({ p: window.__app.getPlayer(), g: window.__app.sampleGround(window.__app.getPlayer().x, window.__app.getPlayer().z) }))
    check(
      'player spawns on the terrain',
      Math.abs(initial.p.y - initial.g) < 0.02 && Math.abs(initial.p.eyeY - initial.p.y - 1.7) < 0.1,
      `feet y=${initial.p.y.toFixed(3)} ground=${initial.g.toFixed(3)} eye offset=${(initial.p.eyeY - initial.p.y).toFixed(3)}`,
    )
    await page.screenshot({ path: resolve(artifacts, '02-clearing-spawn.png') })

    // --- ambience on entering the world ------------------------------------
    await sleep(1200)
    const audio0 = await audioState()
    check(
      'entering the world starts ambient audio',
      audio0.context === 'running' && audio0.ready && audio0.beds.includes('birds-forest') && audio0.beds.includes('wind-pines'),
      `context=${audio0.context} ready=${audio0.ready} beds=${audio0.beds.join(',')}`,
    )
    check('campfire emitter is present', audio0.emitters.includes('campfire'), `emitters=${audio0.emitters.join(',')}`)
    const level0 = await avgLevel()
    check('clearing ambience is audible', level0 > 0.002, `mean level ${level0.toFixed(4)}`)

    // --- movement + ground follow ------------------------------------------
    const stepsBefore = audio0.steps
    await page.keyboard.down('KeyW')
    await sleep(1000)
    await page.keyboard.up('KeyW')
    await sleep(250)
    const moved = await app(() => {
      const p = window.__app.getPlayer()
      return { p, g: window.__app.sampleGround(p.x, p.z) }
    })
    const dist = Math.hypot(moved.p.x - initial.p.x, moved.p.z - initial.p.z)
    check('W moves the player', dist > 1.5, `moved ${dist.toFixed(2)} m`)
    const stepsAfter = (await audioState()).steps
    const expectedSteps = Math.round(dist / 0.78)
    check(
      'footsteps follow distance walked',
      stepsAfter - stepsBefore >= 3 && Math.abs(stepsAfter - stepsBefore - expectedSteps) <= 2,
      `steps=${stepsAfter - stepsBefore} expected≈${expectedSteps} for ${dist.toFixed(2)} m`,
    )
    check('camera follows the ground after walking', Math.abs(moved.p.y - moved.g) < 0.03 && moved.p.onGround, `feet=${moved.p.y.toFixed(3)} ground=${moved.g.toFixed(3)}`)

    // sprint
    const beforeSprint = await app(() => window.__app.getPlayer())
    await page.keyboard.down('ShiftLeft')
    await page.keyboard.down('KeyW')
    await sleep(900)
    await page.keyboard.up('KeyW')
    await page.keyboard.up('ShiftLeft')
    await sleep(300)
    const afterSprint = await app(() => window.__app.getPlayer())
    const sprintDist = Math.hypot(afterSprint.x - beforeSprint.x, afterSprint.z - beforeSprint.z)
    check('sprint covers more ground than walking', sprintDist > dist * 1.05, `sprint ${sprintDist.toFixed(2)} m vs walk ${dist.toFixed(2)} m`)

    // jump
    await app(() => window.__app.setPose({ x: 1.8, z: 6.0, yaw: 0.2, pitch: -0.05 }))
    await sleep(200)
    const groundBeforeJump = await app(() => window.__app.getPlayer().y)
    await page.keyboard.press('Space')
    let apex = groundBeforeJump
    for (let i = 0; i < 20; i++) {
      await sleep(50)
      const x = await app(() => window.__app.getPlayer())
      apex = Math.max(apex, x.y)
    }
    check('Space jumps', apex - groundBeforeJump > 0.4, `apex +${(apex - groundBeforeJump).toFixed(2)} m`)

    // --- hero screenshots ---------------------------------------------------
    const shots = [
      ['03-clearing-path.png', { x: 2.0, z: 9.5, yaw: 0.12, pitch: -0.03 }],
      ['04-clearing-campfire.png', { x: 1.2, z: 3.2, yaw: 0.05, pitch: -0.12 }],
      ['05-clearing-toward-sun.png', { x: 4.5, z: 4.0, yaw: -1.0, pitch: 0.06 }],
      ['06-clearing-knoll-view.png', { x: -8.6, z: -8.2, yaw: 2.45, pitch: -0.08 }],
    ]
    for (const [file, pose] of shots) {
      await app((p) => window.__app.setPose(p), pose)
      await sleep(500)
      await page.screenshot({ path: resolve(artifacts, file) })
    }

    // --- birds ---------------------------------------------------------------
    const fauna0 = await app(() => window.__app.getFaunaState())
    check(
      'sky flock wheels over the clearing',
      !!fauna0 && fauna0.skyBirds >= 5 && fauna0.skyPositions.every((p) => p.y > 14),
      fauna0 ? `birds=${fauna0.skyBirds} minAlt=${Math.min(...fauna0.skyPositions.map((p) => p.y)).toFixed(1)}` : 'no fauna state',
    )
    check(
      'songbirds perch and sing in the canopy',
      !!fauna0 && fauna0.songbirds.perched >= 4 && fauna0.songbirds.perched + fauna0.songbirds.flying <= 5 && fauna0.songbirds.chirps >= 1,
      fauna0 ? `perched=${fauna0.songbirds.perched} flying=${fauna0.songbirds.flying} chirps=${fauna0.songbirds.chirps}` : 'no fauna state',
    )
    // Aim the camera at a sky bird for the screenshot.
    await app(() => {
      const f = window.__app.getFaunaState()
      const p = window.__app.getPlayer()
      const target = f.skyPositions[0]
      const dx = target.x - p.x
      const dy = target.y - (p.y + 1.7)
      const dz = target.z - p.z
      window.__app.setPose({ yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) })
    })
    await sleep(120)
    await page.screenshot({ path: resolve(artifacts, '17-fauna-birds.png') })
    // Stand on a perched songbird to flush it.
    const perch0 = await app(() => window.__app.getFaunaState().songbirds.positions[0])
    if (perch0) {
      await app((p) => window.__app.setPose({ x: p.x + 0.6, z: p.z + 0.6, yaw: 0, pitch: 0 }), perch0)
      await sleep(700)
      const fauna1 = await app(() => window.__app.getFaunaState())
      check(
        'approaching a songbird flushes it',
        fauna1.songbirds.flushes >= 1 && fauna1.songbirds.perched + fauna1.songbirds.flying <= 5,
        `flushes=${fauna1.songbirds.flushes} perched=${fauna1.songbirds.perched} flying=${fauna1.songbirds.flying}`,
      )
      await sleep(2600)
      const fauna2 = await app(() => window.__app.getFaunaState())
      check(
        'flushed songbird lands on another perch',
        fauna2.songbirds.perched === fauna0.songbirds.perched || fauna2.songbirds.flying > 0,
        `perched=${fauna2.songbirds.perched} flying=${fauna2.songbirds.flying}`,
      )
    }
    // --- butterflies ---------------------------------------------------------
    const anchors = [
      { id: 'sunbeam-glade', x: -4.6, z: 6.8, r: 2.8 },
      { id: 'fern-sea', x: 9.4, z: -7.6, r: 3.0 },
      { id: 'periwinkle-cover', x: 11.4, z: 7.9, r: 2.4 },
      { id: 'fire-edge', x: 1.1, z: -0.4, r: 2.7 },
    ]
    const bf0 = await app(() => window.__app.getFaunaState().butterflies)
    const covered = anchors.every((a) => bf0.positions.some((p) => Math.hypot(p.x - a.x, p.z - a.z) < a.r * 2 + 1))
    check('butterflies populate all four glades', bf0.count >= 8 && covered, `count=${bf0.count} airborne=${bf0.airborne}`)
    // Screenshot a sunbeam-glade butterfly from just outside lift-off range.
    await app(() => {
      const bf = window.__app.getFaunaState().butterflies
      const target = bf.positions.find((p) => Math.hypot(p.x + 4.6, p.z - 6.8) < 5) ?? bf.positions[0]
      const dx = target.x + 2.6
      const dz = target.z - 4.8
      const len = Math.hypot(dx, dz) || 1
      const standX = target.x - (dx / len) * 1.9
      const standZ = target.z - (dz / len) * 1.9
      const eyeY = window.__app.sampleGround(standX, standZ) + 1.7
      window.__app.setPose({
        x: standX,
        z: standZ,
        yaw: Math.atan2(-(target.x - standX), -(target.z - standZ)),
        pitch: Math.atan2(target.y - eyeY, Math.hypot(target.x - standX, target.z - standZ)),
      })
    })
    await sleep(120)
    await page.screenshot({ path: resolve(artifacts, '15-fauna-butterflies.png') })
    const liftsBefore = (await app(() => window.__app.getFaunaState().butterflies)).lifts
    const nearButterfly = await app(() => window.__app.getFaunaState().butterflies.positions[0])
    await app((p) => window.__app.setPose({ x: p.x + 0.25, z: p.z + 0.25, yaw: 0, pitch: -0.4 }), nearButterfly)
    await sleep(450)
    const bf1 = await app(() => window.__app.getFaunaState().butterflies)
    check('approaching a butterfly lifts it off', bf1.lifts >= liftsBefore + 1, `lifts=${bf1.lifts - liftsBefore}`)
    await app(() => window.__app.setPose({ x: 1.2, z: 3.6, yaw: 0.05, pitch: -0.25 }))
    await sleep(300)

    // --- squirrels -----------------------------------------------------------
    // Earlier walks and screenshots may have flushed both squirrels, so wait
    // for at least one to respawn before checking the routes.
    let sq0 = await app(() => window.__app.getFaunaState().squirrels)
    for (let i = 0; i < 120 && sq0.visible === 0; i++) {
      await sleep(250)
      sq0 = await app(() => window.__app.getFaunaState().squirrels)
    }
    check(
      'squirrels are out on their routes',
      sq0.count >= 2 && sq0.visible >= 1 && sq0.visible + sq0.hidden === sq0.count,
      `count=${sq0.count} visible=${sq0.visible} hidden=${sq0.hidden}`,
    )
    const sqPos = sq0.positions[0]
    if (sqPos) {
      // View the squirrel from 5.8 m, outside its 5 m flush radius.
      await app((p) => {
        const dx = p.x
        const dz = p.z - 0.5
        const len = Math.hypot(dx, dz) || 1
        const standX = p.x - (dx / len) * 5.8
        const standZ = p.z - (dz / len) * 5.8
        const eyeY = window.__app.sampleGround(standX, standZ) + 1.7
        window.__app.setPose({
          x: standX,
          z: standZ,
          yaw: Math.atan2(-(p.x - standX), -(p.z - standZ)),
          pitch: Math.atan2(p.y + 0.2 - eyeY, Math.hypot(p.x - standX, p.z - standZ)),
        })
      }, sqPos)
      await sleep(140)
      await page.screenshot({ path: resolve(artifacts, '16-fauna-squirrel.png') })
      const fleesBefore = sq0.flees
      await app((p) => window.__app.setPose({ x: p.x + 0.8, z: p.z + 0.8, yaw: 0, pitch: -0.3 }), sqPos)
      await sleep(1400)
      const sq1 = await app(() => window.__app.getFaunaState().squirrels)
      check(
        'approaching a squirrel flushes it toward a trunk',
        sq1.flees >= fleesBefore + 1 && (sq1.fleeing >= 1 || sq1.climbs >= 1 || sq1.hidden >= 1),
        `flees=${sq1.flees} fleeing=${sq1.fleeing} climbs=${sq1.climbs} hidden=${sq1.hidden}`,
      )
      await sleep(2400)
      const sq2 = await app(() => window.__app.getFaunaState().squirrels)
      check(
        'flushed squirrel climbs and hides',
        sq2.climbs >= 1 && sq2.hidden >= 1,
        `climbs=${sq2.climbs} hidden=${sq2.hidden}`,
      )
    }
    await app(() => window.__app.setPose({ x: 1.2, z: 3.6, yaw: 0.05, pitch: -0.25 }))

    // --- narrator (offline fallback) ---------------------------------------
    await app(() => window.__app.setPose({ x: 1.2, z: 3.6, yaw: 0.05, pitch: -0.25 }))
    await sleep(700)
    await page.keyboard.press('KeyG')
    await sleep(400)
    const caption = await app(() => window.__app.getCaption())
    check('guide caption appears with the endpoint offline', caption.length > 10, `caption="${caption.slice(0, 70)}"`)
    await page.screenshot({ path: resolve(artifacts, '07-narrator-caption.png') })
    await sleep(600)

    // --- chat ---------------------------------------------------------------
    await page.keyboard.press('KeyT')
    await sleep(200)
    check('chat panel opens', await app(() => window.__app.isChatOpen()))
    await page.keyboard.type('What is burning over there?')
    await page.keyboard.press('Enter')
    await sleep(700)
    const chatText = await page.evaluate(() => document.querySelector('#chat-log')?.textContent ?? '')
    check('chat answers even when offline', /offline|endpoint/i.test(chatText), `log="${chatText.slice(-90)}"`)
    await page.screenshot({ path: resolve(artifacts, '08-chat-offline.png') })
    await page.keyboard.press('Escape')
    await sleep(200)
    check('Escape closes chat', !(await app(() => window.__app.isChatOpen())))

    // --- quality presets ----------------------------------------------------
    for (const preset of ['low', 'high', 'medium']) {
      await app((p) => window.__app.setQuality(p), preset)
      await sleep(900)
      await page.screenshot({ path: resolve(artifacts, `09-clearing-quality-${preset}.png`) })
    }
    check('quality preset sticks', (await app(() => window.__app.getQuality())) === 'medium')

    const clearStats = await stats()
    check('clearing reports frames', clearStats.fps > 0, `fps=${clearStats.fps} frame=${clearStats.frameMs}ms draws=${clearStats.draws} tris=${clearStats.triangles}`)

    // --- pause menu + audio controls ---------------------------------------
    await page.keyboard.press('Escape')
    await sleep(400)
    const paused = (await app(() => window.__app.getState())) === 'paused'
    check('Escape opens the pause menu', paused)
    await page.screenshot({ path: resolve(artifacts, '10-pause-menu.png') })
    if (paused) {
      const ducked = await audioState()
      check('audio ducks while paused', ducked.ducked && ducked.masterGain < 0.7, `masterGain=${ducked.masterGain.toFixed(2)}`)
      await page.evaluate(() => {
        const slider = document.querySelector('#audio-volume')
        slider.value = '0.4'
        slider.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await sleep(200)
      const afterSlider = await audioState()
      const stored = await page.evaluate(() => localStorage.getItem('pine-hollow.audio'))
      check(
        'volume slider updates audio and persists',
        Math.abs(afterSlider.volume - 0.4) < 0.001 && !!stored && Math.abs(JSON.parse(stored).volume - 0.4) < 0.001,
        `volume=${afterSlider.volume} stored=${stored}`,
      )
      await page.evaluate(() => {
        const slider = document.querySelector('#audio-volume')
        slider.value = '0.7'
        slider.dispatchEvent(new Event('input', { bubbles: true }))
      })
      await page.click('#btn-resume')
      await sleep(400)
      check('Resume returns to playing', (await app(() => window.__app.getState())) === 'playing')
      const resumedAudio = await audioState()
      check('audio unducks on resume', !resumedAudio.ducked && Math.abs(resumedAudio.masterGain - 0.7) < 0.001, `masterGain=${resumedAudio.masterGain.toFixed(2)}`)
    }
    await page.keyboard.press('KeyM')
    await sleep(450)
    const mutedState = await audioState()
    const mutedLevel = await avgLevel()
    check('M mutes audio', mutedState.muted && mutedState.masterGain === 0 && mutedLevel < 0.0005, `muted=${mutedState.muted} level=${mutedLevel.toFixed(5)}`)
    await page.keyboard.press('KeyM')
    await sleep(450)
    const unmutedState = await audioState()
    const unmutedLevel = await avgLevel()
    check('M unmutes audio', !unmutedState.muted && unmutedLevel > 0.001, `muted=${unmutedState.muted} level=${unmutedLevel.toFixed(4)}`)

    // --- splat world --------------------------------------------------------
    if (EXPECT_SPLAT) {
      console.log('... switching to the splat world from the pause menu')
      await page.keyboard.press('Escape')
      await sleep(400)
      await page.click('#pause .world-card[data-world="splat"]')
      await page.waitForFunction(() => document.body.dataset.state === 'playing' && document.body.dataset.world === 'splat', undefined, { timeout: 180000 })
      await sleep(2500)
      const info = await app(() => window.__app.getSplatInfo())
      check('splat world loads a capture', !!info && info.numSplats > 1000, info ? `splats=${info.numSplats} source=${info.source} radius=${info.boundsRadius.toFixed(2)}` : 'no splat info')
      const splatA = await app(() => window.__app.getCamera())
      await page.screenshot({ path: resolve(artifacts, '11-splat-spawn.png') })
      const splatAudio = await audioState()
      check(
        'splat world switches to the room tone',
        splatAudio.beds.length === 1 && splatAudio.beds[0] === 'room-tone' && splatAudio.emitters.length === 0,
        `beds=${splatAudio.beds.join(',')} emitters=${splatAudio.emitters.join(',')}`,
      )
      await page.keyboard.down('KeyW')
      await sleep(800)
      await page.keyboard.up('KeyW')
      await sleep(300)
      const splatB = await app(() => window.__app.getCamera())
      const splatMoved = Math.hypot(splatB.x - splatA.x, splatB.y - splatA.y, splatB.z - splatA.z)
      check('fly mode moves in the splat world', splatMoved > 0.5, `moved ${splatMoved.toFixed(2)} m`)
      const splatStats = await stats()
      check('splat world reports frames', splatStats.fps > 0, `fps=${splatStats.fps} frame=${splatStats.frameMs}ms draws=${splatStats.draws}`)
      await page.keyboard.press('KeyG')
      await sleep(500)
      const splatCaption = await app(() => window.__app.getCaption())
      check('narrator works in the splat world', splatCaption.length > 10, `caption="${splatCaption.slice(0, 60)}"`)
      await page.screenshot({ path: resolve(artifacts, '12-splat-after-move.png') })

      // Quality changes must also rebuild the splat pass chain cleanly.
      await app(() => window.__app.setQuality('low'))
      await sleep(800)
      await page.screenshot({ path: resolve(artifacts, '12b-splat-quality-low.png') })
      await app(() => window.__app.setQuality('medium'))
      await sleep(800)
      const splatStats2 = await stats()
      check('splat world keeps rendering after quality changes', splatStats2.fps > 0, `fps=${splatStats2.fps} frame=${splatStats2.frameMs}ms`)

      // Back to the clearing to make sure repeated world switches are clean.
      await app(() => window.__app.switchWorld('clearing'))
      await page.waitForFunction(() => document.body.dataset.state === 'playing' && document.body.dataset.world === 'clearing', undefined, { timeout: 120000 })
      await sleep(1000)
      check('switching back to the clearing works', (await app(() => window.__app.getWorldId())) === 'clearing')
      await sleep(800)
      const backAudio = await audioState()
      check(
        'clearing ambience returns after the switch',
        backAudio.beds.includes('birds-forest') && backAudio.beds.includes('wind-pines') && backAudio.emitters.includes('campfire') && !backAudio.beds.includes('room-tone'),
        `beds=${backAudio.beds.join(',')} emitters=${backAudio.emitters.join(',')}`,
      )
    }

    const lastError = await app(() => window.__app.getLastError())
    check('no world load errors', lastError === null, lastError ?? '')

    // --- narrator connected to the mock DeepSeek endpoint via the proxy ----
    const llmPage = await context.newPage()
    llmPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`llm-page: ${msg.text()}`)
    })
    llmPage.on('pageerror', (err) => consoleErrors.push(`llm-page pageerror: ${err.message}`))
    await llmPage.goto(`${BASE}/?llm=/llm/v1`, { waitUntil: 'domcontentloaded' })
    await llmPage.waitForFunction(() => document.body.dataset.ready === 'true', undefined, { timeout: 120000 })
    await llmPage.waitForFunction(() => window.__app.getNarratorStatus() === 'connected', undefined, { timeout: 15000 })
    check('narrator probe connects through the /llm proxy', true)
    await llmPage.click('#btn-start')
    await llmPage.waitForFunction(() => document.body.dataset.state === 'playing', undefined, { timeout: 10000 })
    await sleep(600)
    await llmPage.evaluate(() => window.__app.setPose({ x: 1.2, z: 3.4, yaw: 0.05, pitch: -0.3 }))
    await sleep(400)
    await llmPage.keyboard.press('KeyG')
    await llmPage.waitForFunction(() => (window.__app.getCaption() ?? '').includes('Warm firelight flickers'), undefined, { timeout: 8000 }).catch(() => undefined)
    const llmCaption = await llmPage.evaluate(() => window.__app.getCaption())
    check('guide streams tokens from the LLM into the caption', llmCaption.includes('Warm firelight flickers across the stones'), `caption="${llmCaption.slice(0, 80)}"`)
    await llmPage.screenshot({ path: resolve(artifacts, '13-narrator-llm-connected.png') })
    await sleep(500)
    await llmPage.keyboard.press('KeyT')
    await llmPage.fill('#chat-input', 'What is burning?')
    await llmPage.press('#chat-input', 'Enter')
    await llmPage.waitForFunction(() => (document.querySelector('#chat-log')?.textContent ?? '').includes('Warm firelight flickers across the stones'), undefined, { timeout: 8000 }).catch(() => undefined)
    const llmChat = await llmPage.evaluate(() => document.querySelector('#chat-log')?.textContent ?? '')
    check('chat answers stream from the LLM', llmChat.includes('Warm firelight flickers across the stones'), `log="${llmChat.slice(-80)}"`)
    const chip = await llmPage.evaluate(() => document.querySelector('#narrator-chip')?.textContent ?? '')
    check('narrator chip shows the connected model', /connected/i.test(chip) && /deepseek-mock/.test(chip), `chip="${chip}"`)
    await llmPage.screenshot({ path: resolve(artifacts, '14-chat-llm-connected.png') })
    await llmPage.close()
    check('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '))
    check('no failed requests', failedRequests.length === 0, failedRequests.slice(0, 3).join(' | '))

    const report = {
      when: new Date().toISOString(),
      results,
      stats: { clearing: clearStats },
      consoleErrors,
      consoleNetworkNoise,
      failedRequests,
    }
    await writeFile(resolve(artifacts, 'smoke-report.json'), JSON.stringify(report, null, 2))
    const failed = results.filter((r) => !r.ok)
    console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
    if (failed.length > 0) process.exitCode = 1
  } finally {
    if (browser) await browser.close().catch(() => undefined)
    server.stop()
    mockLlm.server.close()
  }
}

main().catch((err) => {
  console.error('smoke test crashed:', err)
  process.exitCode = 1
})
