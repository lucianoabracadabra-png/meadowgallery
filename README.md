# Meadow Gallery — Open-Air Exhibition

A real-time, browser-based 3D open-air art gallery built with React, TypeScript, Tailwind CSS, and Three.js (WebGL2). Visitors explore a gently rolling 540×540 m temperate countryside meadow with a dominant sunlit hill (~18 m), secondary hills, shallow valleys, mature deciduous trees, multi-layer curved meadow vegetation animated by a 3-scale coherent GPU wind field, and slope-grounded wooden tripod A-frame easels displaying true-to-scale paintings and photographs.

## Phase II Architecture Overview

- **Pure Core (`src/core/`)** — Deterministic rolling terrain relief & ecological biome math (`terrainMath.ts`), progressive R2 low-discrepancy world-space chunk sampling & 16-bit CPU/GPU height codec (`grassDistribution.ts`), physical cm-to-meter geometry & crop synchronization (`artworkGeometry.ts`), slope-aware organic exhibition layout with 3-foot tripod grounding math (`exhibitionLayout.ts`), sliding tree/easel collision solver (`collision.ts`), and adaptive quality & zero-GC frame-time distribution controller (`qualityManager.ts`). Covered by `node:test` unit tests (`src/core/core.test.ts`).
- **Decoupled Exhibition Data & Persistence (`src/services/`)** — `exhibitionStore.ts` manages artwork decoding (`imageProcessor.ts`), IndexedDB storage (`persistence.ts`), starter sample works (`sampleArtworks.ts`), and an external integration API (`importExternalArtworks`), completely isolated from WebGL/Three.js.
- **Modular 3D Engine (`src/engine/`)**:
  - `skyAndAtmosphere.ts` — Analytic daylight atmospheric dome & warm/cool outdoor horizon haze.
  - `terrainSystem.ts` — 540×540 m sculpted rolling terrain + outer countryside rim, 768×768 16-bit height & biome/shade `DataTexture`s, and rotated multi-scale stochastic ground PBR textures.
  - `grassGeometry.ts` — Parametric curved quadratic-Bézier blade templates (V-fold LOD 0, reduced-segment LOD 1/2, crossed cluster LOD 3, feathered tall grass plumes, wildflowers).
  - `grassWind.ts` — Shared GLSL 3-scale coherent wind field (macro rolling waves, domain-warped meso curl deflection, blade harmonic micro-flutter with arc-length conservation).
  - `grassMaterial.ts` — Shared GLSL `ShaderMaterial`s reading chunk origin via `modelMatrix[3].xz`, with grazing-angle view widening, coverage preservation, vertex-level clip culling, wrapped diffuse + AO + tree/easel shade + solar subsurface translucency, and diagnostic heatmap overlays.
  - `grassChunkManager.ts` & `grassSystem.ts` — 20×20 m spatial chunking (`22,000` progressive R2 blades/chunk at base density), LRU chunk cache (`220` chunks), 3D frustum culling, conservative 3-step terrain ridge occlusion culling, hierarchical LOD 0–3 selection, and world-snapped tall plumes & wildflowers.
  - `treeSystem.ts` & `easelSystem.ts` — Multi-limb hero trees with deep slope-safe trunk seating, distant treeline aligned to rolling terrain, and 3-foot slope-adapted wooden tripod easels with distance-budgeted texture streaming.
  - `navigationController.ts` & `GalleryEngine.ts` — 5-point smoothed terrain walking at 1.65 m eye height, desktop/mobile multi-touch controls, and adaptive quality orchestration.
- **Minimal Visitor UI & Hidden Developer Diagnostics (`src/components/`, `src/App.tsx`)** — Normal visitors see only the single discreet settings button (`ConfigurationModal.tsx`, `ArtworkEditor.tsx`). Developers can inspect live vegetation/terrain telemetry, layer toggles, LOD/biome heatmaps, stress presets (100k–2M blades), and tuning sliders via `?diagnostics=1` or `Alt+Shift+D` (`DeveloperDiagnosticsPanel.tsx`).

### Evaluated Architectural Alternatives

| Choice | Chosen Approach | Alternative Evaluated | Trade-off |
|---|---|---|---|
| **Grass Geometry & Shading** | WebGL 2 `InstancedBufferGeometry` + parametric GPU Bézier `ShaderMaterial` | WebGPU / TSL compute grass | Preserves universal WebGL 2 browser/mobile compatibility and Phase I PBR sky/easels while keeping per-blade vertex data compact (16 bytes `vec4 aBladeData`). |
| **Spatial Anchoring** | World-space 20×20 m spatial chunks + progressive R2 sampling | Camera-sliding toroidal blade ring | Permanently pins grass blades to world coordinates without shimmer or sliding while allowing smooth `instanceCount` LOD scaling per chunk. |
| **Terrain Grounding** | Dual CPU analytic height + 768×768 16-bit RG `DataTexture` | CPU-only vertex upload per blade | Guarantees <1 mm CPU/GPU height agreement for easels, trees, walking camera, and GPU blades with single-texel GPU lookup. |

## Setup, Development & Build

```bash
npm install
npm run dev       # Starts Vite development server on port 3000
npm run lint      # Runs TypeScript typechecking (tsc --noEmit)
npm run build     # Produces production static bundle in dist/
npx --yes tsx --test src/core/core.test.ts  # Runs core unit tests (10/10 passing)
```

## Measured Diagnostics vs. Target Hardware Benchmarks

Containerized headless Chromium verification uses **SwiftShader CPU-emulated WebGL**, where rasterization is CPU-bound and runs orders of magnitude slower than discrete or integrated GPUs.

### Verified SwiftShader CPU-WebGL Measurements (1280×720)

- **Chunked Scalability Stress Test (`?diagnostics=1` / Stress Presets)**:
  - `100k` target -> `112.8k` generated/resident, `3.9k` visible (`10.9k` submitted), `33` veg draw calls, `97.4k` tris, `0.4–51.1 ms` prep, `87.5 MB` JS heap
  - `250k` target -> `152.6k` generated/resident, `5.3k` visible (`12.3k` submitted), `33` veg draw calls, `108.1k` tris, `0.4 ms` steady prep, `87.5 MB` JS heap
  - `500k` target -> `305.2k` generated/resident, `10.6k` visible (`17.6k` submitted), `33` veg draw calls, `148.9k` tris, `0.5 ms` steady prep, `87.5 MB` JS heap
  - `1M` target -> `610.4k` generated/resident, `21.2k` visible (`28.2k` submitted), `33` veg draw calls, `230.7k` tris, `0.6 ms` steady prep, `87.5 MB` JS heap
  - `2M` target -> `1.22M` generated/resident, `42.4k` visible (`49.4k` submitted), `33` veg draw calls, `394.0k` tris, `0.6 ms` steady prep, `87.5 MB` JS heap
- **Scenario Matrix (SwiftShader CPU-WebGL)**:
  - Grass disabled (4 artworks): `123` draw calls, `117.4k` tris, `711.5 ms` avg CPU-WebGL frame
  - Compatibility (4 artworks): `156` draw calls, `738.3k` tris, `71.9k` visible blades (`2.07M` resident), `1725.1 ms` avg CPU-WebGL frame
  - Balanced (4 artworks): `165` draw calls, `1.18M` tris, `108.4k` visible blades (`2.73M` resident), `1913.2 ms` avg CPU-WebGL frame
  - Ultra (4 artworks): `178` draw calls, `3.13M` tris, `336.8k` visible blades (`4.84M` resident), `2917.0 ms` avg CPU-WebGL frame
  - Balanced + 25 / 100 artworks: `237` / `367` draw calls, `1.18M` tris, `0.5–0.7 ms` steady chunk prep, stable `87.5 MB` heap

### Unverified Hardware GPU Targets (Require Real-Device Validation)

- **Target Hardware Budgets**: `≤ 16.67 ms` total frame (`60+ FPS`) on desktop/workstation GPUs (`High`/`Ultra`), `3–5 ms` GPU vegetation pass budget, `≤ 1`–`2` minor frame drops on `WASD`/mouse look across LOD transitions.
- **Manual Hardware Verification Checklist**:
  1. Open on Chrome/Edge/Firefox/Safari with hardware WebGL2 enabled and `?diagnostics=1` (`Alt+Shift+D`) to observe hardware `FPS`, `P95`/`P99`, and WebGL2 `EXT_disjoint_timer_query_webgl2` GPU frame times across `Compatibility`, `Balanced`, `High`, and `Ultra`.
  2. Walk up the ~18 m dominant hill, descend into valleys, verify 3-foot easel grounding on slopes, Pointer Lock + `WASD`, and iOS/Android multi-touch controls.
  3. Confirm zero console/shader errors and persistent artwork editing/upload across page reloads.

## External Application Integration

Host applications can push artworks directly from a backend API without touching Three.js scene code:

```ts
import { exhibitionStore } from './services/exhibitionStore';

await exhibitionStore.importExternalArtworks([
  {
    id: 'catalog-104',
    title: 'Autumn Field Study',
    artist: 'Studio Archive',
    imageUrl: '/api/artworks/104/image',
    widthCm: 120,
    heightCm: 80,
    medium: 'canvas',
  },
]);
```
