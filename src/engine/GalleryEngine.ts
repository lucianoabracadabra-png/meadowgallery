import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  AdaptiveQualityController,
  estimateInitialQualityTier,
} from '../core/qualityManager';
import { groundHeightAt } from '../core/terrainMath';
import { exhibitionStore } from '../services/exhibitionStore';
import { createEaselSystem } from './easelSystem';
import { createGrassSystem, DEFAULT_VEGETATION_DIAGNOSTICS } from './grassSystem';
import { createNavigationController } from './navigationController';
import { createProceduralTextureSuite } from './proceduralTextures';
import { createSkyAndAtmosphere, HORIZON_COLOR, SUN_DIRECTION } from './skyAndAtmosphere';
import { createTerrainSystem } from './terrainSystem';
import { createTreeSystem } from './treeSystem';
import type {
  PerformanceMetrics,
  QualityParameters,
  QualitySettingsState,
  TreeCollider,
  VegetationDiagnosticsConfig,
  VegetationStats,
} from '../types/exhibition';

export interface GalleryEngineCallbacks {
  onContextLost?: (lost: boolean) => void;
  onFirstInteract?: () => void;
  onMetricsUpdate?: (metrics: PerformanceMetrics) => void;
  onVegetationStatsUpdate?: (stats: VegetationStats) => void;
  onDiagnosticsUpdate?: (diag: VegetationDiagnosticsConfig) => void;
}

export interface FixedCameraPose {
  id: string;
  label: string;
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  eyeOffset?: number;
}

function detectSoftwareWebGL(): { isSoftwareGl: boolean; rendererString: string } {
  try {
    const probeCanvas = document.createElement('canvas');
    const gl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    if (!gl) return { isSoftwareGl: true, rendererString: 'unavailable' };
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    const isSoftware = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    return { isSoftwareGl: isSoftware, rendererString: gpu };
  } catch {
    return { isSoftwareGl: true, rendererString: 'error' };
  }
}

export class GalleryEngine {
  private readonly container: HTMLElement;
  private readonly callbacks: GalleryEngineCallbacks;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly isSoftwareGl: boolean;
  private readonly rendererString: string;

  private readonly qualityController: AdaptiveQualityController;
  private qualityOverrides?: Partial<Omit<QualityParameters, 'profile'>>;

  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly textures: ReturnType<typeof createProceduralTextureSuite>;
  private readonly skySystem: ReturnType<typeof createSkyAndAtmosphere>;
  private readonly terrainSystem: ReturnType<typeof createTerrainSystem>;
  private readonly grassSystem: ReturnType<typeof createGrassSystem>;
  private readonly treeSystem: ReturnType<typeof createTreeSystem>;
  private readonly easelSystem: ReturnType<typeof createEaselSystem>;
  private readonly nav: ReturnType<typeof createNavigationController>;

  private envRT: THREE.WebGLRenderTarget | null = null;
  private unsubscribeStore: (() => void) | null = null;

  private frameId = 0;
  private isDisposed = false;
  private isContextLost = false;
  private startTimeMs = performance.now();
  private lastFrameMs = performance.now();
  private lastMetricsEmitMs = 0;
  private lastAppliedPixelRatio = 0;
  private lastAppliedShadowSize = 0;
  private lastAppliedShadows = true;

  // Optional WebGL2 GPU timer query
  private timerExt: {
    TIME_ELAPSED_EXT: number;
    GPU_DISJOINT_EXT: number;
  } | null = null;
  private activeQuery: WebGLQuery | null = null;
  private pendingQueries: WebGLQuery[] = [];
  private latestGpuMs: number | null = null;

  // Fixed camera override for verification / poses
  private fixedPoseHeightOverride: number | null = null;

  constructor(container: HTMLElement, callbacks: GalleryEngineCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    const probe = detectSoftwareWebGL();
    this.isSoftwareGl = probe.isSoftwareGl;
    this.rendererString = probe.rendererString;

    const initialTier = estimateInitialQualityTier(this.isSoftwareGl);
    this.qualityController = new AdaptiveQualityController('automatic', initialTier);

    const initialParams = this.qualityController.getParameters();
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl && initialParams.antialias,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl && initialParams.enableShadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.outline = 'none';
    this.renderer.domElement.dataset.testid = 'gallery-canvas';

    container.appendChild(this.renderer.domElement);

    // Optional GPU timer query extension
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!this.isSoftwareGl && gl && typeof gl.createQuery === 'function') {
      this.timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    }

    this.scene = new THREE.Scene();
    this.scene.background = HORIZON_COLOR.clone();
    this.scene.fog = new THREE.FogExp2(HORIZON_COLOR.getHex(), 0.0029);

    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(54, width / height, 0.12, 1200);

    // Procedural Studio Environment Reflection (mandatory for authentic PBR wood/metal)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    this.scene.environment = this.envRT.texture;
    pmrem.dispose();

    // Warm/cool outdoor daylight rig
    this.hemiLight = new THREE.HemisphereLight('#c8dce8', '#687439', 0.92);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff5e0', 1.75);
    this.sunLight.position.copy(SUN_DIRECTION).multiplyScalar(80);
    this.sunLight.castShadow = !this.isSoftwareGl && initialParams.enableShadows;
    this.sunLight.shadow.mapSize.set(initialParams.shadowMapSize, initialParams.shadowMapSize);
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.025;
    this.sunLight.shadow.camera.near = 4;
    this.sunLight.shadow.camera.far = 175;
    const sd = initialParams.shadowDistance;
    this.sunLight.shadow.camera.left = -sd;
    this.sunLight.shadow.camera.right = sd;
    this.sunLight.shadow.camera.top = sd;
    this.sunLight.shadow.camera.bottom = -sd;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    const maxAniso = this.isSoftwareGl
      ? 1
      : Math.min(this.renderer.capabilities.getMaxAnisotropy(), initialParams.anisotropyCap);

    // Build modular world systems (trees first so canopy shade bakes into terrain biome map)
    this.textures = createProceduralTextureSuite(maxAniso);
    this.skySystem = createSkyAndAtmosphere();
    this.treeSystem = createTreeSystem(this.textures);
    this.terrainSystem = createTerrainSystem(this.textures, this.treeSystem.canopySpecs);
    this.grassSystem = createGrassSystem(
      this.terrainSystem.terrainHeightMap,
      this.terrainSystem.terrainBiomeMap,
    );
    this.easelSystem = createEaselSystem(this.textures, maxAniso);

    this.scene.add(this.skySystem.mesh);
    this.scene.add(this.terrainSystem.group);
    this.scene.add(this.grassSystem.group);
    this.scene.add(this.treeSystem.group);
    this.scene.add(this.easelSystem.group);

    this.nav = createNavigationController(
      this.camera,
      this.renderer.domElement,
      this.callbacks.onFirstInteract,
    );

    this.applyQualityToRenderer(initialParams);
    this.handleResize();

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // Bind events
    window.addEventListener('resize', this.handleResize);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored);

    // Initialize ExhibitionStore with tree colliders & subscribe to dynamic updates
    exhibitionStore.init(this.treeSystem.colliders).then(() => {
      if (this.isDisposed) return;
      this.unsubscribeStore = exhibitionStore.subscribe((state) => {
        this.easelSystem.syncExhibition(
          state.artworks,
          state.placements,
          (id) => exhibitionStore.getArtworkBlob(id),
        );
        this.applyQualitySettingsState(state.qualitySettings);
      });
    });

    // Expose programmatic verification interface (no visible debug UI)
    this.registerGlobalHandle();

    // Start render loop
    this.tick();
  }

  public setNavigationEnabled(enabled: boolean): void {
    this.nav.setEnabled(enabled);
  }

  public getTreeColliders(): TreeCollider[] {
    return this.treeSystem.colliders;
  }

  public getMetrics(): PerformanceMetrics {
    return this.qualityController.getMetrics();
  }

  public getVegetationStats(): VegetationStats {
    return this.grassSystem.getStats();
  }

  public getDiagnostics(): VegetationDiagnosticsConfig {
    return this.grassSystem.getDiagnostics();
  }

  public setDiagnostics(patch: Partial<VegetationDiagnosticsConfig>): void {
    this.grassSystem.setDiagnostics(patch);
    const full = this.grassSystem.getDiagnostics();
    this.terrainSystem.setDiagnostics({
      visible: full.showTerrain,
      showGroundTextures: full.showGroundTextures,
      wireframe: full.wireframe,
      overlayMode: full.overlayMode,
      materialVariation: full.terrainMaterialVariation,
      hillAmplitudeMultiplier: full.hillAmplitudeMultiplier,
      terrainFrequencyMultiplier: full.terrainFrequencyMultiplier,
    });
    this.callbacks.onDiagnosticsUpdate?.(full);
  }

  public setStressTestTargetBlades(targetBlades: number | null): void {
    this.grassSystem.setStressTestTargetBlades(targetBlades);
  }

  public getEnvironmentInfo(): {
    isSoftwareGl: boolean;
    rendererString: string;
    userAgent: string;
  } {
    return {
      isSoftwareGl: this.isSoftwareGl,
      rendererString: this.rendererString,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    };
  }

  public applyQualitySettingsState(settings: QualitySettingsState): void {
    this.qualityOverrides = settings.manualOverrides;
    if (this.qualityController.getMode() !== settings.mode) {
      this.qualityController.setMode(settings.mode);
    }
    const params = this.qualityController.getParameters(this.qualityOverrides);
    this.applyQualityToRenderer(params);
  }

  private applyQualityToRenderer(params: QualityParameters): void {
    const targetDpr = this.isSoftwareGl
      ? 1
      : Math.min(window.devicePixelRatio || 1, 2) * params.renderScale;

    if (Math.abs(targetDpr - this.lastAppliedPixelRatio) > 0.02) {
      this.renderer.setPixelRatio(Math.max(0.5, targetDpr));
      this.lastAppliedPixelRatio = targetDpr;
      this.handleResize();
    }

    const enableShadows = !this.isSoftwareGl && params.enableShadows;
    if (enableShadows !== this.lastAppliedShadows) {
      this.renderer.shadowMap.enabled = enableShadows;
      this.sunLight.castShadow = enableShadows;
      this.lastAppliedShadows = enableShadows;
    }

    if (enableShadows && params.shadowMapSize !== this.lastAppliedShadowSize) {
      this.sunLight.shadow.mapSize.set(params.shadowMapSize, params.shadowMapSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
      this.lastAppliedShadowSize = params.shadowMapSize;
    }

    const sd = params.shadowDistance;
    this.sunLight.shadow.camera.left = -sd;
    this.sunLight.shadow.camera.right = sd;
    this.sunLight.shadow.camera.top = sd;
    this.sunLight.shadow.camera.bottom = -sd;
    this.sunLight.shadow.camera.updateProjectionMatrix();

    this.camera.far = 1400;
    this.camera.updateProjectionMatrix();
  }

  private handleResize = (): void => {
    if (this.isDisposed) return;
    const width = Math.max(1, this.container.clientWidth || window.innerWidth);
    const height = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  };

  private handleContextLost = (event: Event): void => {
    event.preventDefault();
    this.isContextLost = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.callbacks.onContextLost?.(true);
  };

  private handleContextRestored = (): void => {
    this.isContextLost = false;
    this.callbacks.onContextLost?.(false);
    this.lastFrameMs = performance.now();
    this.tick();
  };

  private pollGpuTimer(gl: WebGL2RenderingContext): void {
    if (!this.timerExt) return;
    while (this.pendingQueries.length > 0) {
      const q = this.pendingQueries[0];
      const available = gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE);
      const disjoint = gl.getParameter(this.timerExt.GPU_DISJOINT_EXT);
      if (!available) break;
      this.pendingQueries.shift();
      if (!disjoint) {
        const ns = Number(gl.getQueryParameter(q, gl.QUERY_RESULT));
        this.latestGpuMs = Math.round((ns / 1_000_000) * 100) / 100;
      }
      gl.deleteQuery(q);
    }
  }

  private afterDraw(workStartMs: number, cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) {
      this.qualityController.recordFrame(performance.now() - workStartMs, performance.now());
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    gl.flush();
    const poll = () => {
      if (this.isDisposed || this.isContextLost) {
        gl.deleteSync(sync);
        return;
      }
      const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        gl.deleteSync(sync);
        const now = performance.now();
        this.qualityController.recordFrame(Math.max(1, now - workStartMs), now);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick = (): void => {
    if (this.isDisposed || this.isContextLost) return;

    const nowMs = performance.now();
    const deltaMs = nowMs - this.lastFrameMs;
    const deltaSec = Math.min(0.1, Math.max(0.001, deltaMs / 1000));
    const elapsedSec = (nowMs - this.startTimeMs) / 1000;
    this.lastFrameMs = nowMs;

    if (!this.isSoftwareGl) {
      const qualityChanged = this.qualityController.recordFrame(deltaMs, nowMs);
      if (qualityChanged) {
        this.applyQualityToRenderer(this.qualityController.getParameters(this.qualityOverrides));
      }
    }
    const params = this.qualityController.getParameters(this.qualityOverrides);

    // Update movement & collisions (unless fixed pose overrides eye height)
    const diag = this.grassSystem.getDiagnostics();
    const sculptParams = {
      hillAmplitudeMultiplier: diag.hillAmplitudeMultiplier,
      terrainFrequencyMultiplier: diag.terrainFrequencyMultiplier,
    };
    if (this.fixedPoseHeightOverride === null) {
      this.nav.update(
        deltaSec,
        this.treeSystem.colliders,
        this.easelSystem.getColliders(),
        sculptParams,
      );
    }

    // Keep directional shadow frustum centered on camera in texel-snapped steps to avoid shadow shimmer
    const snap = 2.0;
    const snapX = Math.round(this.camera.position.x / snap) * snap;
    const snapZ = Math.round(this.camera.position.z / snap) * snap;
    this.sunLight.target.position.set(snapX, groundHeightAt(snapX, snapZ, sculptParams), snapZ);
    this.sunLight.position
      .copy(SUN_DIRECTION)
      .multiplyScalar(80)
      .add(this.sunLight.target.position);

    const storeState = exhibitionStore.getState();
    const placementsList = Object.values(storeState.placements);

    this.skySystem.update(elapsedSec, this.camera.position, params.cloudOctaves);
    this.grassSystem.update(elapsedSec, this.camera, params, placementsList);
    this.treeSystem.update(elapsedSec);
    this.easelSystem.update(
      this.camera.position,
      params,
      (id) => exhibitionStore.getArtworkBlob(id),
    );

    // GPU timer start
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (this.timerExt && !this.activeQuery && this.pendingQueries.length < 4) {
      this.pollGpuTimer(gl);
      const q = gl.createQuery();
      if (q) {
        this.activeQuery = q;
        gl.beginQuery(this.timerExt.TIME_ELAPSED_EXT, q);
      }
    }

    this.renderer.render(this.scene, this.camera);

    if (this.timerExt && this.activeQuery) {
      gl.endQuery(this.timerExt.TIME_ELAPSED_EXT);
      this.pendingQueries.push(this.activeQuery);
      this.activeQuery = null;
    }

    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    this.qualityController.setRenderInfo(
      this.renderer.info.render.calls,
      this.renderer.info.render.triangles,
      size.x,
      size.y,
      this.latestGpuMs,
    );

    if (nowMs - this.lastMetricsEmitMs > 400) {
      this.lastMetricsEmitMs = nowMs;
      this.callbacks.onMetricsUpdate?.(this.qualityController.getMetrics());
      this.callbacks.onVegetationStatsUpdate?.(this.grassSystem.getStats());
    }

    if (this.isSoftwareGl) {
      this.afterDraw(nowMs, this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  /**
   * Computes and applies all 12 Phase II verification poses (§28) while preserving
   * exact matching coordinates for Phase I before-and-after comparison shots.
   */
  public setVerificationPose(poseIndex: number): FixedCameraPose {
    const state = exhibitionStore.getState();
    const firstArt = state.artworks[0];
    const firstPlacement = firstArt ? state.placements[firstArt.id] : undefined;

    let pose: FixedCameraPose;

    switch (poseIndex) {
      case 1:
        // 1. Human eye-level view looking across dense foreground grass & dominant hill (matches before-eye.png)
        this.fixedPoseHeightOverride = null;
        pose = { id: 'pose-1-eye-meadow', label: 'Eye-Level Meadow', x: 0, z: 4.2, yaw: 0.08, pitch: -0.02 };
        this.nav.setPose(pose.x, pose.z, pose.yaw, pose.pitch);
        break;

      case 2:
        // 2. Close-up of individual curved grass blades (matches before-closeup.png)
        this.fixedPoseHeightOverride = 0.42;
        pose = { id: 'pose-2-closeup-blades', label: 'Close-Up Grass Blades', x: 3.2, z: -4.5, yaw: 0.0, pitch: -0.35, eyeOffset: 0.42 };
        this.camera.position.set(pose.x, groundHeightAt(pose.x, pose.z) + 0.42, pose.z);
        this.camera.rotation.set(pose.pitch, pose.yaw, 0, 'YXZ');
        break;

      case 3:
        // 3. Low-angle view demonstrating natural curved grass silhouettes & feather plumes
        this.fixedPoseHeightOverride = 0.38;
        pose = { id: 'pose-3-low-silhouette', label: 'Low-Angle Silhouette', x: 4.5, z: -2.0, yaw: -0.55, pitch: 0.05, eyeOffset: 0.38 };
        this.camera.position.set(pose.x, groundHeightAt(pose.x, pose.z) + 0.38, pose.z);
        this.camera.rotation.set(pose.pitch, pose.yaw, 0, 'YXZ');
        break;

      case 4:
        // 4. Artwork positioned within dense vegetation (slope-grounded tripod)
        if (firstPlacement) {
          const dist = 2.65;
          const cx = firstPlacement.x + Math.sin(firstPlacement.yaw) * dist;
          const cz = firstPlacement.z + Math.cos(firstPlacement.yaw) * dist;
          this.fixedPoseHeightOverride = 1.18;
          pose = {
            id: 'pose-4-easel-meadow',
            label: 'Artwork in Dense Grass',
            x: cx,
            z: cz,
            yaw: firstPlacement.yaw,
            pitch: -0.14,
            eyeOffset: 1.18,
          };
          this.camera.position.set(pose.x, groundHeightAt(pose.x, pose.z) + 1.18, pose.z);
          this.camera.rotation.set(pose.pitch, pose.yaw, 0, 'YXZ');
        } else {
          this.fixedPoseHeightOverride = null;
          pose = { id: 'pose-4-easel-meadow', label: 'Artwork in Dense Grass', x: 0, z: -5, yaw: 0, pitch: -0.14 };
          this.nav.setPose(pose.x, pose.z, pose.yaw, pose.pitch);
        }
        break;

      case 5:
        // 5. Wide landscape view showing the dominant hill (matches before-wide.png)
        this.fixedPoseHeightOverride = 2.4;
        pose = { id: 'pose-5-wide-hill', label: 'Wide Dominant Hill', x: 18, z: 16, yaw: 0.48, pitch: 0.01, eyeOffset: 2.4 };
        this.camera.position.set(pose.x, groundHeightAt(pose.x, pose.z) + 2.4, pose.z);
        this.camera.rotation.set(pose.pitch, pose.yaw, 0, 'YXZ');
        break;

      case 6:
        // 6. View from the bottom of a shallow valley looking up slopes
        this.fixedPoseHeightOverride = null;
        pose = { id: 'pose-6-valley', label: 'Shallow Valley View', x: 24, z: -36, yaw: 0.44, pitch: 0.04 };
        this.nav.setPose(pose.x, pose.z, pose.yaw, pose.pitch);
        break;

      case 7:
        // 7. View from the crest of the dominant hill overlooking the rolling exhibition
        this.fixedPoseHeightOverride = null;
        pose = { id: 'pose-7-hill-crest', label: 'Dominant Hill Crest', x: -35, z: -119, yaw: -2.42, pitch: -0.10 };
        this.nav.setPose(pose.x, pose.z, pose.yaw, pose.pitch);
        break;

      case 8:
        // 8. Backlit grass under natural sunlight
        this.fixedPoseHeightOverride = 0.62;
        pose = { id: 'pose-8-backlit', label: 'Backlit Sunlight Grass', x: 6, z: 12, yaw: -0.58, pitch: -0.04, eyeOffset: 0.62 };
        this.camera.position.set(pose.x, groundHeightAt(pose.x, pose.z) + 0.62, pose.z);
        this.camera.rotation.set(pose.pitch, pose.yaw, 0, 'YXZ');
        break;

      case 9:
        // 9. Grass and terrain beneath a hero tree
        this.fixedPoseHeightOverride = null;
        pose = { id: 'pose-9-tree-shade', label: 'Tree Understory', x: -20.5, z: -41, yaw: 0.52, pitch: -0.16 };
        this.nav.setPose(pose.x, pose.z, pose.yaw, pose.pitch);
        break;

      case 10:
        // 10. Long-distance vegetation LOD transition panorama
        this.fixedPoseHeightOverride = 3.2;
        pose = { id: 'pose-10-lod-transitions', label: 'Long-Distance LODs', x: 28, z: 24, yaw: 0.34, pitch: -0.08, eyeOffset: 3.2 };
        this.camera.position.set(pose.x, groundHeightAt(pose.x, pose.z) + 3.2, pose.z);
        this.camera.rotation.set(pose.pitch, pose.yaw, 0, 'YXZ');
        break;

      case 11:
        // 11. Mobile portrait view (matches before-mobile.png)
        this.fixedPoseHeightOverride = null;
        pose = { id: 'pose-11-mobile', label: 'Mobile Portrait', x: 1.5, z: 1.5, yaw: 0.25, pitch: -0.02 };
        this.nav.setPose(pose.x, pose.z, pose.yaw, pose.pitch);
        break;

      default:
        // 12. Compatibility-profile landscape view
        this.fixedPoseHeightOverride = null;
        pose = { id: 'pose-12-compat', label: 'Compatibility Landscape', x: -6, z: 8, yaw: 0.14, pitch: -0.03 };
        this.nav.setPose(pose.x, pose.z, pose.yaw, pose.pitch);
        break;
    }

    return pose;
  }

  public releaseFixedPose(): void {
    this.fixedPoseHeightOverride = null;
  }

  private registerGlobalHandle(): void {
    const win = window as unknown as Record<string, unknown>;
    win.__GALLERY_ENGINE__ = {
      setPose: (x: number, z: number, yaw: number, pitch: number) => {
        this.fixedPoseHeightOverride = null;
        this.nav.setPose(x, z, yaw, pitch);
      },
      setVerificationPose: (idx: number) => this.setVerificationPose(idx),
      releaseFixedPose: () => this.releaseFixedPose(),
      getMetrics: () => this.qualityController.getMetrics(),
      resetMetrics: () => this.qualityController.resetSamples(),
      getEnvironmentInfo: () => this.getEnvironmentInfo(),
      getNavState: () => this.nav.getState(),
      getVegetationStats: () => this.getVegetationStats(),
      getDiagnostics: () => this.getDiagnostics(),
      setDiagnostics: (patch: Partial<VegetationDiagnosticsConfig>) => this.setDiagnostics(patch),
      resetDiagnostics: () => this.setDiagnostics(DEFAULT_VEGETATION_DIAGNOSTICS),
      setStressTestTargetBlades: (target: number | null) => this.setStressTestTargetBlades(target),
      getExhibitionSummary: () => {
        const s = exhibitionStore.getState();
        return {
          count: s.artworks.length,
          placements: Object.values(s.placements),
          artworks: s.artworks.map((a) => ({
            id: a.id,
            title: a.title,
            widthCm: a.edit.widthCm,
            heightCm: a.edit.heightCm,
            medium: a.edit.medium,
          })),
        };
      },
      setQualityProfile: (mode: QualitySettingsState['mode']) => {
        return exhibitionStore.setQualitySettings({ mode });
      },
      seedSyntheticArtworks: async (count: number) => {
        const files: File[] = [];
        const c = document.createElement('canvas');
        c.width = 400;
        c.height = 300;
        const ctx = c.getContext('2d')!;
        for (let i = 0; i < count; i++) {
          ctx.fillStyle = `hsl(${(i * 37) % 360}, 45%, 52%)`;
          ctx.fillRect(0, 0, 400, 300);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(40, 40, 120, 80);
          const blob = await new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/jpeg', 0.8));
          files.push(new File([blob], `synthetic-${i + 1}.jpg`, { type: 'image/jpeg' }));
        }
        await exhibitionStore.addFiles(files);
      },
      clearAllArtworks: () => exhibitionStore.clearAll(),
      restoreSampleArtworks: () => exhibitionStore.restoreSampleCollection(),
    };
  }

  public dispose(): void {
    this.isDisposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    window.removeEventListener('resize', this.handleResize);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);

    this.unsubscribeStore?.();
    this.nav.dispose();
    this.easelSystem.dispose();
    this.treeSystem.dispose();
    this.grassSystem.dispose();
    this.terrainSystem.dispose();
    this.skySystem.dispose();
    this.textures.dispose();
    this.envRT?.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
