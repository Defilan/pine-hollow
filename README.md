# Pine Hollow

An explorable, photoreal 3D world that runs entirely in the browser, with an optional narrator powered by a local DeepSeek (or any OpenAI-compatible) endpoint.

Two places to explore:

- **Pine Hollow**: a forest clearing at golden hour, built from scanned Poly Haven assets with PBR materials, an HDRI sky matched to a dynamic sun, dynamic shadows, GTAO, screen-space volumetric light shafts, HDR bloom, a film-style colour grade, wind-driven foliage, drifting dust motes and a flickering campfire. You walk it in first person with collision against trees, rocks, the fallen log and the terrain. A Web Audio soundscape (wind and birdsong beds, a positional crackling fire, surface-aware footsteps) starts when you enter; `M` or the HUD button mutes it and the pause menu sets master volume. Six rooks wheel high overhead, a loose transit crosses the sky every minute or two, and five songbirds perch on branches, rocks and the fallen log, singing and flushing when you get close. Butterflies drift over the sunbeam glade, the fern sea, the periwinkle patch and the fire edge, lifting off when you come within 1.3 m; two squirrels work the clearing, one along the fallen log and one between the knoll and the pine roots, chattering and bolting up the nearest trunk when startled.
- **Painted Room**: a captured bedroom rendered with Gaussian splatting through [Spark](https://sparkjs.dev), a second world you fly through with the same controls and the same post-processing.

```
npm install
npm run dev        # http://127.0.0.1:5173
```

Requires Node 20+ and a WebGL2 browser. Everything works offline once `node_modules` is installed; the narrator is optional and the world degrades to curated text when no endpoint answers.

## Controls

| Input | Action |
| --- | --- |
| Click **Enter the world** | Start, lock the pointer (click and drag also looks around when pointer lock is unavailable) |
| `W` `A` `S` `D` | Move (walk mode) or fly along the view direction (splat room) |
| Mouse | Look |
| `Shift` | Sprint / fly faster |
| `Space` | Jump (walk) or rise (fly) |
| `C` or `Ctrl` | Crouch (walk) or descend (fly) |
| `G` | Guide: the narrator describes what you are looking at |
| `F` | Ambient flavor line |
| `T` | Chat with the narrator |
| `M` | Mute or unmute all sound (also the HUD Sound button and the pause menu) |
| `Q` | Cycle quality: low, medium, high |
| `` ` `` | Performance overlay (fps, frame time, draw calls, triangles) |
| `Esc` | Close chat, or open the pause menu (world switch, quality, narrator settings) |

In the splat room the fly bounds are a 0.7 m soft sphere just ahead of the spawn point; scanning showed the capture turns empty (black) beyond about 0.8 m from the spawn, so the camera is held where the room stays visible in every direction. Move with the mouse to look around, `W`/`S` to drift along the view direction, `Space`/`C` to rise and sink.

## The narrator (optional local LLM)

The narrator talks to any OpenAI-compatible `/v1` endpoint. The intended target is a DeepSeek model served locally, for example with vLLM on port 8000:

```bash
vllm serve deepseek-ai/DeepSeek-R1-Distill-Qwen-7B --port 8000
```

How the app reaches it:

- **Dev and preview servers** (`npm run dev`, `npm run preview`): the app defaults to `/llm/v1`, which Vite proxies to `http://localhost:8000` (override with `LLM_TARGET=http://host:port npm run dev`). No CORS setup is needed because the browser only talks to Vite.
- **Static production build**: the default becomes `http://localhost:8000/v1` (direct). Recent vLLM releases disable cross-origin browser access by default, so either permit the page origin or build with the proxy path:

  ```bash
  vllm serve <deepseek-model> --port 8000 --allowed-origins http://localhost:4173
  # or serve the built app behind the Vite preview proxy:
  VITE_LLM_BASE_URL=/llm/v1 npm run build && npm run preview
  ```

- **Overrides**, highest priority first: `?llm=http://host:8000/v1&model=<id>` query parameters, then the values saved from the pause menu (**Local narrator** section, stored in `localStorage`), then `VITE_LLM_BASE_URL` / `VITE_LLM_MODEL` at build time, then the defaults above. The base URL may be an origin (`http://gpu.lan:8000`, `/v1` is appended) or a full base path.
- The API key field is optional; local servers usually accept any non-empty token. If your server sets `--api-key`, enter the same value.
- On startup the app probes `GET /models` with a 1.5 s timeout and shows the status in the HUD chip (`Narrator: connected (model)`, `offline`, or `unauthorized`). The first listed model is used when no model is configured.

What the narrator does:

- **Guide (`G`)**: resolves the landmark under the crosshair (or the one you are standing at) through the same landmark registry the 3D world uses, and streams a two-sentence description grounded in that landmark's facts.
- **Flavor (`F`, and automatically at most once per landmark per session with a 20 s cooldown)**: one ambient sentence.
- **Chat (`T`)**: short answers about the world. History is trimmed to the last 8 turns.
- Every request streams over SSE, one in flight at a time (a new request aborts the previous), 20 s timeout, rendered with `textContent` only. When the endpoint is unreachable, guide and flavor fall back to curated lines and chat answers with a short offline notice; nothing blocks the render loop.

Environment settings for ports and keys are never read from the page; the only network calls the app makes by default are the probe and the narrator requests to the endpoint you configure.

## Quality presets

| | Low | Medium (default) | High |
| --- | --- | --- | --- |
| Render scale | 0.75x, pixel ratio cap 1 | 1x, cap 1 | 1x, cap 1.5 |
| Shadow map | 1024 | 2048 | 4096 |
| GTAO | off | half-res | higher sample count |
| Light shafts (god rays) | off | on | on |
| Bloom | off | on | on |
| Anti-aliasing | FXAA | SMAA | SMAA |
| Foliage, fern, grass density | 45% | 75% | 100% |
| Spark splats | `maxStdDev` sqrt(5), LOD 0.6 | defaults | LOD 1.25 |

The first preset is guessed from cores, pixel ratio and pointer type, then stored in `localStorage`. Switch live with `Q`, the HUD select, or the pause menu. The render loop pauses work when the tab is hidden.

## Project layout

```
index.html                 loading screen, HUD, pause menu, chat markup
vite.config.ts             dev/preview servers, /llm proxy, vitest config
assets.manifest.json       pinned source assets and their processing options
wrangler.jsonc             Cloudflare Workers Static Assets deployment config
.github/workflows/ci.yml   CI: typecheck, tests, build, Playwright smoke, deploy on main
public/_headers            Cloudflare cache headers for hashed bundles and public assets
scripts/
  fetch-assets.mjs         downloads Poly Haven assets, optimizes models, splat download, audio loops
  find-sun.mjs             measures the HDRI sun azimuth/elevation for sun.ts
  probe-framing.mjs        numeric screenshot probe used to tune sun alignment and splat framing
  inspect-models.mjs       prints triangles, materials and bounds of the optimized GLBs
  smoke.mjs                Playwright end-to-end smoke test (also covers a mock LLM endpoint)
src/
  main.ts                  bootstrap and fatal error handling
  app/App.ts               owns renderer, composer, worlds, controller, narrator and UI wiring
  core/
    Renderer setup lives in App; Quality.ts holds the presets and detection
    PostFX.ts              EffectComposer chain, rebuilt per world and quality
    passes/GodRaysPass.ts  screen-space light shafts from a proxy occlusion mask
    passes/ColorGradePass.ts  contrast, saturation, split tone, vignette, grain, CA
    Assets.ts              GLTF (meshopt), HDR and texture loaders
  controls/
    Input.ts               keyboard, pointer lock, drag-look fallback
    controllerMath.ts      pure kinematic controller (walk and fly), unit-tested
  audio/
    AudioEngine.ts         the single AudioContext: beds, HRTF emitters, one-shots, listener, master gain
    synth.ts               pure-PCM procedural voices (chirps, footsteps, flutter, chatter, rustle, room tone)
    config.ts              volume/mute settings precedence, master gain, stride and step pan helpers
    catalog.ts             committed loop ids and URLs
    types.ts               ambience specs, world audio events, player snapshot
  llm/
    LlmClient.ts           OpenAI-compatible client, SSE streaming, error mapping
    sse.ts                 incremental Server-Sent Events parser
    Narrator.ts            guide, flavor and chat orchestration with local fallbacks
    prompts.ts             grounded system and user prompts
    config.ts              endpoint configuration precedence and persistence
  ui/                      LoadingScreen, Hud, CaptionCard, ChatPanel, PauseMenu, SettingsPanel, UILayer
  world/
    World.ts               World interface every area implements, FaunaState debug snapshot
    landmarks.ts           landmark registry and crosshair resolver shared with the narrator
    pineClearing/          terrainMath, Terrain (two-layer ground shader), SkyLighting, Props
                           (instancing, scatter, LODs), Grass (procedural tufts, wind), Campfire,
                           Dust, Occluders (god-ray silhouettes), wind.ts, sun.ts, landmarks.ts,
                           faunaMath.ts (pure perch/flight/flee/flock/butterfly/squirrel models),
                           faunaGeometry.ts (coloured low-poly parts, wing-flap shader hook),
                           Birds.ts (SkyFlock, Songbirds), Butterflies.ts (instanced butterflies),
                           Squirrels.ts (articulated low-poly squirrels)
    splatRoom/             Spark SplatMesh world, framing config, local/remote resolution
  util/                    seeded RNG, hashing, value noise/fbm, scalar helpers
tests/                     vitest suites: controller, terrain, SSE/LLM client, prompts/landmarks/quality, audio, fauna
public/assets/             committed optimized assets + ATTRIBUTION.md
```

## Rendering notes

- **Renderer**: three.js r187 `WebGLRenderer` (WebGL2) with `EffectComposer`. three.js r188 (published 2026-12-21) removed the classic `GTAOPass` from the addons, so the project pins r187. WebGPURenderer was not used: EffectComposer and Spark both target the classic renderer.
- **Pass order (clearing)**: `RenderPass -> GTAO -> GodRays -> HDR clamp -> UnrealBloom -> ColorGrade -> OutputPass (ACES + sRGB) -> SMAA/FXAA`. The composer renders to half-float HDR buffers.
- **HDR clamp before bloom**: the HDRI sun is thousands of times brighter than the sky. UnrealBloomPass blurs its input directly, so without a ceiling the bloom halo flooded the frame to white (measured: about 11% of the frame clipped). A tiny hue-preserving clamp at 6.0 bounds bloom input and keeps the sun a modest glow; ACES maps values above that to near-white anyway.
- **Sun alignment**: `scripts/find-sun.mjs` finds the brightest region of `qwantani_puresky_2k.hdr` and converts it to a direction with three's equirect mapping. `sun.ts` stores it plus the target azimuth. The visible sun azimuth becomes `HDRI azimuth - ENV_ROTATION_Y`, verified by rendering the sky toward the computed sun direction and locating clipped pixels (centre [0.50, 0.52] when facing the sun).
- **God rays**: a proxy scene (terrain plus trunk and fir silhouettes sized to the real trees, a few thousand triangles; broadleaf canopy proxies are left out because big round blobs project as dark discs in the radial blur) renders black-on-white at the main camera into a half-res mask; a radial blur marches toward the sun's screen position and adds sun-tinted shafts. The pass fades as the sun leaves the frame and is skipped on low.
- **Terrain**: one analytic heightfield (`terrainMath.ts`) drives the mesh, scatter placement, colliders and the player controller. The ground material extends `MeshStandardMaterial` through `onBeforeCompile` to blend the forest floor with the footpath using a generated mask texture (path mask, macro variation, edge noise).
- **Foliage**: scanned Poly Haven foliage is converted from blended transparency to alpha-tested cutouts (depth writes, no sorting artifacts, threshold 0.15 so thin leaflets survive the mip average at a distance), gets a per-material wind sway in the vertex shader, and is instanced. Hero trees (jacaranda, about 8 m at the placed scale) and fir clumps (about 8 m) cast shadows; the outer ring uses decimated LODs with 512 px textures and does not cast. Model transforms are baked once per template after dequantizing meshopt's normalized integer attributes, and multi-plant files (three firs in a row, four ferns in a grid) are recentred on their combined bounds so placements spin around the clump. Grass is a procedural 36-triangle tuft geometry with up-facing normals, instanced a couple of thousand times.
- **Splat room**: Spark renders into the same composer. The world lazily imports Spark (so the clearing loads without its 2.7 MB script), loads `room.spz` from `public/assets` (HEAD-checked first, falling back to the hosted copy), normalizes the capture with `quaternion.set(1,0,0,0)` and `scale 0.5`, derives the spawn and fly bounds from the capture's bounding box, and exposes `maxStdDev` / `lodScale` to the quality presets. Never issue a Range request against the splat URL: it caches a partial body and the full fetch later fails to decompress (`corrupt deflate stream`).
- **Fauna**: seeded with `mulberry32`, so bird routes repeat on every load. The sky flock is one `InstancedMesh` of 6 rooks: 5 circle slow drifting thermals 20 to 34 m up, and a 4-bird transit crosses the clearing every 50 to 110 s, 15 to 23 m up. Songbirds are two `InstancedMesh`es (folded perch pose, spread-wing flight pose) sharing perches derived from the hero trees, hero firs, bigger boulders and the fallen log. They sing within the first 1.5 s, flush at 4.5 m (7.5 m when sprinting), arc to a perch at least 18 m from the player, and call at random 3.5 to 9 s intervals. Wing flaps are a vertex offset in `onBeforeCompile` keyed on a shared clock. `faunaDensity` scales the active counts (low 0.5, medium 0.8, high 1); the sky flock and butterflies cast no shadows. Chirps, wing flutter, squirrel chatter and leaf rustle are emitted as `WorldAudioEvent`s and drained by `App.frame` into the `AudioEngine`.

- **Critters**: 12 butterflies (density scaled) are one `InstancedMesh` with per-instance colors and a wing-flap vertex shader; each rests low on the ground between slow meanders around its anchor, and lifts off at 3.4 m/s when the player steps inside 1.3 m. Two squirrels are articulated rigs (merged low-poly body, front and back leg pairs, a four-segment tail chain). The log squirrel cycles between the two ends of the fallen trunk; the second forages at the knoll and the pine roots, then hides for 12 s. A squirrel inside 5 m (8 m when sprinting) chatters, bolts away, climbs the nearest trunk, hides, then respawns clear of the player.
- **World switching**: each world disposes its geometries, materials, textures and GPU targets. Both worlds share one camera, controller, composer and UI.
- **Audio**: one `AudioContext` per page, created synchronously inside the user's Start/Resume click (with a pointerdown fallback) because browsers keep new contexts suspended until a gesture. The graph is `voices -> master gain -> compressor -> analyser -> destination`; the analyser gives the smoke test a real output level and drops to zero when muted. `AudioContext.suspend()` runs while the tab is hidden and `resume()` when it returns; the pause menu ducks the master gain to 0.3 instead of suspending so the volume slider still gives feedback. Continuous beds (`birds-forest`, `wind-pines`) are decoded CC0 loops under `public/assets/audio`; the campfire is the `campfire` loop through an HRTF `PannerNode` with the inverse distance model; everything else (songbird chirps, footstep dirt/grass, landing thud, wing flutter, squirrel chatter, leaf rustle, the Painted Room tone) is procedural PCM rendered once into buffers. Listener pose follows the camera each frame through the `positionX/Y/Z` and `forwardX/Y/Z` AudioParams. Footsteps use a stride accumulator over distance travelled (0.78 m walk, 1.05 m sprint, 0.60 m crouch), pick dirt on the path (`pathMask > 0.4`) and grass elsewhere, and stay silent when airborne or sliding against a collider. The Painted Room plays only a quiet synthesised room tone. A missing or undecodable clip logs one warning and stays silent; nothing blocks rendering.

## Assets and the asset pipeline

All optimized assets are committed under `public/assets` (about 38 MB total) so the app runs without any setup step.

```bash
npm run fetch-assets                        # models, textures, HDRI and audio from assets.manifest.json
npm run fetch-assets -- --only=audio        # only the CC0 ambience loops
npm run fetch-assets -- --with-splats       # also download room.spz (~7.8 MB)
node scripts/find-sun.mjs public/assets/hdri/qwantani_puresky_2k.hdr
```

`fetch-assets.mjs` pulls each pinned Poly Haven asset (originals cached in `.cache/`), runs `gltf-transform optimize` (meshopt compression, WebP textures, simplification tuned per model) and converts terrain textures to WebP. Poly Haven's glTF packages ship alpha-masked foliage (leaves, ferns, fir twigs) as an opaque JPEG plus a separate alpha map, so the script composites each mask into the base colour texture as RGBA WebP after optimizing and switches BLEND materials to MASK. Raw Poly Haven bundles are large (`jacaranda_tree` is 215 MB at 1k with 3.8 M triangles, `fir_sapling_medium` 78 MB); the optimized GLBs total about 20 MB.

| Asset | Source | Use | Optimized size |
| --- | --- | --- | --- |
| `qwantani_puresky` (2k HDR) | Poly Haven, CC0 | sky, IBL, sun position | 4.6 MB |
| `jacaranda_tree` + LOD | Poly Haven, CC0 | hero broadleaf trees, outer ring | 5.9 + 2.3 MB |
| `fir_sapling_medium` + LOD | Poly Haven, CC0 | fir clumps, outer ring | 5.7 + 2.0 MB |
| `dead_tree_trunk_02`, `pine_roots`, `boulder_01` | Poly Haven, CC0 | fallen log, roots, knoll rocks | 0.7, 1.6, 1.2 MB |
| `fern_02`, `nettle_plant`, `periwinkle_plant` | Poly Haven, CC0 | instanced understory | 0.1, 0.2, 0.3 MB |
| `forrest_ground_01` (2k), `stony_dirt_path` (1k) | Poly Haven, CC0 | terrain albedo, normal, ARM | 4.6 + 1.1 MB WebP |
| `room.spz` (500k splats) | World Labs Marble scene distributed with Spark example assets (`painted_bedroom.spz`) | Painted Room world | 7.8 MB |
| `birds_forest.mp3` (27 s loop) | Freesound, Magnesus, CC0 (https://freesound.org/people/Magnesus/sounds/723913/) | forest birdsong bed | 0.6 MB |
| `wind_pines.mp3` (90 s loop) | Freesound, petebuchwald, CC0 (https://freesound.org/people/petebuchwald/sounds/288899/) | wind bed | 2.1 MB |
| `campfire.mp3` (13 s loop) | Freesound, Nox_Sound, CC0 (https://freesound.org/people/Nox_Sound/sounds/558967/) | positional campfire emitter | 0.4 MB |

`public/assets/ATTRIBUTION.md` is generated with the same credits. The Spark example asset repository does not state a license per splat file; replace `room.spz` with your own capture before redistributing. Any `.spz`, `.ply`, `.sog` or `.ksplat` capture can be swapped in with `?splat=<url>` or by editing `assets.manifest.json` and `ROOM_CONFIG` in `src/world/splatRoom/index.ts`.

## Verification

```bash
npm run typecheck    # tsc --noEmit, strict
npm run test         # vitest: 76 tests across controller, terrain, SSE/LLM client, prompts, landmarks, quality, audio, fauna
npm run build        # typecheck + production bundle
npm run smoke        # Playwright Chromium against the built app, screenshots in artifacts/
```

`npm run smoke` boots `vite preview`, checks the clearing (load, spawn on terrain, walking, sprinting, jumping, ground follow, offline narrator caption, offline chat, quality switches, pause menu), switches to the splat room (capture loaded, fly movement, frames, narrator), switches back, then opens a second page pointed at a mock OpenAI-compatible server through the `/llm` proxy and verifies streamed guide and chat replies and the connected chip. It fails on console errors, page errors, failed requests and failed checks, and writes `artifacts/smoke-report.json` plus numbered screenshots. Set `SMOKE_SKIP_SPLAT=1` to skip the splat room.

On an Apple M-series laptop the smoke run reported 60 fps (16.7 ms frames) in both worlds at the medium preset in a 1280x720 Chromium window, with about 111 draw calls and 25 million triangles per frame across all passes (shadow map, GTAO, god rays, scene, bloom, grade, AA); the denser tree canopies are the bulk of the triangles.

## CI and deployment

`.github/workflows/ci.yml` runs on pushes to `main`, pull requests and manual dispatch:

- **build**: `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, checks `dist/_headers` exists and uploads `dist` as an artifact.
- **smoke**: after `build`, runs on `macos-latest` (software WebGL on Ubuntu runners is too slow for the full scene), installs Chromium, downloads `dist`, runs `npm run smoke` and uploads `artifacts/` (report and screenshots) even on failure.
- **deploy**: after `build` and `smoke`, only on `main` pushes or manual dispatch. Runs `cloudflare/wrangler-action` with `wrangler deploy` (Wrangler pinned to `4.176.2`) and writes the live URL to the job summary.

Hosting is **Cloudflare Workers Static Assets** (`wrangler.jsonc`, assets-only Worker named `pine-hollow` with no `main` script). Static asset requests are free and unlimited on Cloudflare's free plan; the site is about 46 MB across roughly 26 files and the largest file is well under the 25 MiB per-file limit. The first deploy creates the `*.workers.dev` URL (`https://pine-hollow.<your-subdomain>.workers.dev`).

One-time setup:

1. In the Cloudflare dashboard, open Workers & Pages and set an account `workers.dev` subdomain if the account does not have one yet.
2. Create an API token from the "Edit Cloudflare Workers" template, scoped to the account, and copy the account ID.
3. Add repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (Settings > Secrets and variables > Actions, or `gh secret set`).

`public/_headers` sets one-year immutable caching on Vite's hashed JS/CSS bundles and one-day caching on the stable asset folders. The production narrator still points at the local endpoint default (`http://localhost:8000/v1`), so remote visitors get the offline chip and curated guide and flavor text; point the narrator settings at a reachable endpoint to enable LLM replies.

## Known limitations

- No touch controls (the plan listed them as a stretch).
- The Painted Room has baked lighting and no geometry collision; the camera is clamped to a sphere inside the room.
- Splat framing (`ROOM_CONFIG`) is tuned for `room.spz`; a different capture needs its own spawn fraction and bounds, found with `node scripts/probe-framing.mjs room-grid` and a yaw sweep around candidate positions. The room's fly range is intentionally small because the capture is only solid near the spawn.
- The clearing is a single hand-composed area; new areas implement the `World` interface.
- Audio needs one click/keypress to start (browser autoplay policy); the Enter button is that gesture. Headless browsers without an audio device still run the graph; the smoke test verifies the analyser level.
- The wind recording includes distant birds, so the two clearing beds overlap in content.
- Fauna meshes are procedural low-poly silhouettes (Poly Haven ships no animal models); they are tuned to read at a distance, not for close inspection. Butterflies and the sky flock cast no shadows.
- Screenshots are checked numerically (exposure, clipped area, contrast, sun position) rather than compared against reference images.

## Credits

- Rendering: [three.js](https://threejs.org) (MIT), [Spark](https://sparkjs.dev) by World Labs and contributors (MIT).
- Assets: [Poly Haven](https://polyhaven.com) (CC0). The Painted Room capture is the `painted_bedroom.spz` scene distributed with Spark's example assets.
- Audio loops (Freesound, CC0): "Forest birds - ambient seamless loop" by Magnesus (sounds/723913), "Rocky Mountain Outdoors: wind and birds" by petebuchwald (sounds/288899), "Ambiance_Campfire_Loop_Stereo.wav" by Nox_Sound (sounds/558967). Full credits in `public/assets/ATTRIBUTION.md`.
- Splat framing and sun alignment were tuned with the numeric probe in `scripts/probe-framing.mjs`.
