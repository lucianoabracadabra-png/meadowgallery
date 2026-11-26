import type {
  PerformanceMetrics,
  QualityParameters,
  QualityProfileId,
} from '../types/exhibition';

export type QualityTier = Exclude<QualityProfileId, 'automatic'>;

export const QUALITY_TIER_ORDER: QualityTier[] = [
  'compatibility',
  'balanced',
  'high',
  'ultra',
];

export const QUALITY_PRESETS: Record<QualityTier, QualityParameters> = {
  ultra: {
    profile: 'ultra',
    renderScale: 1.0,
    grassCount: 220000,
    grassRadius: 155,
    grassLod0Dist: 14,
    grassLod1Dist: 34,
    grassLod2Dist: 74,
    bladeSegmentsLod0: 5,
    grassDensityScale: 1.35,
    enableGrassShadows: true,
    plumeCount: 16000,
    wildflowerCount: 9500,
    shadowMapSize: 2048,
    shadowDistance: 75,
    enableShadows: true,
    cloudOctaves: 5,
    drawDistance: 700,
    anisotropyCap: 16,
    antialias: true,
    maxResidentArtworks: 64,
    artworkMaxTextureSize: 2048,
  },
  high: {
    profile: 'high',
    renderScale: 1.0,
    grassCount: 145000,
    grassRadius: 135,
    grassLod0Dist: 12,
    grassLod1Dist: 28,
    grassLod2Dist: 62,
    bladeSegmentsLod0: 5,
    grassDensityScale: 1.0,
    enableGrassShadows: true,
    plumeCount: 10500,
    wildflowerCount: 6500,
    shadowMapSize: 2048,
    shadowDistance: 60,
    enableShadows: true,
    cloudOctaves: 4,
    drawDistance: 620,
    anisotropyCap: 8,
    antialias: true,
    maxResidentArtworks: 48,
    artworkMaxTextureSize: 2048,
  },
  balanced: {
    profile: 'balanced',
    renderScale: 0.9,
    grassCount: 85000,
    grassRadius: 112,
    grassLod0Dist: 9.5,
    grassLod1Dist: 22,
    grassLod2Dist: 48,
    bladeSegmentsLod0: 4,
    grassDensityScale: 0.72,
    enableGrassShadows: false,
    plumeCount: 5500,
    wildflowerCount: 3800,
    shadowMapSize: 1024,
    shadowDistance: 46,
    enableShadows: true,
    cloudOctaves: 3,
    drawDistance: 520,
    anisotropyCap: 4,
    antialias: true,
    maxResidentArtworks: 36,
    artworkMaxTextureSize: 1536,
  },
  compatibility: {
    profile: 'compatibility',
    renderScale: 0.8,
    grassCount: 72000,
    grassRadius: 96,
    grassLod0Dist: 8.5,
    grassLod1Dist: 20,
    grassLod2Dist: 42,
    bladeSegmentsLod0: 3,
    grassDensityScale: 0.62,
    enableGrassShadows: false,
    plumeCount: 4200,
    wildflowerCount: 2800,
    shadowMapSize: 512,
    shadowDistance: 30,
    enableShadows: false,
    cloudOctaves: 2,
    drawDistance: 440,
    anisotropyCap: 2,
    antialias: false,
    maxResidentArtworks: 24,
    artworkMaxTextureSize: 1024,
  },
};

export interface FrameTimingRecorderOptions {
  windowSize?: number;
  downgradeCooldownMs?: number;
  upgradeCooldownMs?: number;
  /** Target frame budget in ms (default ~18.5ms to stabilize 60fps with headroom) */
  downgradeP95ThresholdMs?: number;
  /** Upgrade threshold in ms (requires sustained fast frames before stepping up) */
  upgradeP95ThresholdMs?: number;
}

/**
 * Tracks frame-time distributions using a zero-allocation circular buffer
 * and drives hysteresis-stabilized automatic quality adaptation.
 */
export class AdaptiveQualityController {
  private readonly buffer: Float64Array;
  private readonly sortedScratch: Float64Array;
  private cursor = 0;
  private count = 0;
  private totalFrames = 0;

  private mode: QualityProfileId = 'automatic';
  private activeTier: QualityTier = 'high';
  private lastTransitionAt = 0;
  private warmupUntilMs = 0;

  private readonly downgradeCooldownMs: number;
  private readonly upgradeCooldownMs: number;
  private readonly downgradeP95ThresholdMs: number;
  private readonly upgradeP95ThresholdMs: number;

  private latestGpuMs: number | null = null;
  private drawCalls = 0;
  private triangles = 0;
  private resolutionWidth = 1440;
  private resolutionHeight = 900;

  constructor(
    initialMode: QualityProfileId = 'automatic',
    initialTier: QualityTier = 'high',
    options: FrameTimingRecorderOptions = {},
  ) {
    const windowSize = options.windowSize ?? 120;
    this.buffer = new Float64Array(windowSize);
    this.sortedScratch = new Float64Array(windowSize);
    this.mode = initialMode;
    this.activeTier = initialMode === 'automatic' ? initialTier : initialMode;
    this.downgradeCooldownMs = options.downgradeCooldownMs ?? 1800;
    this.upgradeCooldownMs = options.upgradeCooldownMs ?? 4500;
    this.downgradeP95ThresholdMs = options.downgradeP95ThresholdMs ?? 21.5;
    this.upgradeP95ThresholdMs = options.upgradeP95ThresholdMs ?? 11.0;
  }

  public setMode(mode: QualityProfileId, nowMs = performance.now()): void {
    this.mode = mode;
    if (mode !== 'automatic') {
      this.activeTier = mode;
    }
    this.lastTransitionAt = nowMs;
    this.warmupUntilMs = nowMs + 1000;
  }

  public getMode(): QualityProfileId {
    return this.mode;
  }

  public getActiveTier(): QualityTier {
    return this.activeTier;
  }

  public getParameters(
    overrides?: Partial<Omit<QualityParameters, 'profile'>>,
  ): QualityParameters {
    const base = QUALITY_PRESETS[this.activeTier];
    if (!overrides) return { ...base, profile: this.mode };
    return {
      ...base,
      ...overrides,
      profile: this.mode,
    };
  }

  public setRenderInfo(
    drawCalls: number,
    triangles: number,
    resWidth: number,
    resHeight: number,
    gpuMs: number | null = null,
  ): void {
    this.drawCalls = drawCalls;
    this.triangles = triangles;
    this.resolutionWidth = resWidth;
    this.resolutionHeight = resHeight;
    if (gpuMs !== null) this.latestGpuMs = gpuMs;
  }

  /**
   * Records one frame interval in milliseconds and returns true if quality tier changed.
   */
  public recordFrame(frameMs: number, nowMs = performance.now()): boolean {
    if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 4000) {
      return false;
    }

    this.buffer[this.cursor] = frameMs;
    this.cursor = (this.cursor + 1) % this.buffer.length;
    if (this.count < this.buffer.length) this.count++;
    this.totalFrames++;

    if (this.mode !== 'automatic') return false;
    if (nowMs < this.warmupUntilMs) return false;
    if (this.count < this.buffer.length) return false;

    const metrics = this.getMetrics();
    const tierIndex = QUALITY_TIER_ORDER.indexOf(this.activeTier);
    const elapsed = nowMs - this.lastTransitionAt;

    // Downgrade quickly (after cooldown) if P95 or median violates frame budget
    if (
      tierIndex > 0 &&
      elapsed >= this.downgradeCooldownMs &&
      (metrics.p95FrameMs > this.downgradeP95ThresholdMs ||
        metrics.medianFrameMs > 18.5)
    ) {
      this.activeTier = QUALITY_TIER_ORDER[tierIndex - 1];
      this.lastTransitionAt = nowMs;
      this.resetSamples();
      return true;
    }

    // Upgrade cautiously only when sustained headroom exists
    if (
      tierIndex < QUALITY_TIER_ORDER.length - 1 &&
      elapsed >= this.upgradeCooldownMs &&
      this.count >= this.buffer.length &&
      metrics.p95FrameMs < this.upgradeP95ThresholdMs &&
      metrics.framesOver16Ms === 0
    ) {
      this.activeTier = QUALITY_TIER_ORDER[tierIndex + 1];
      this.lastTransitionAt = nowMs;
      this.resetSamples();
      return true;
    }

    return false;
  }

  public resetSamples(): void {
    this.cursor = 0;
    this.count = 0;
  }

  public getMetrics(): PerformanceMetrics {
    const n = this.count;
    if (n === 0) {
      return {
        fps: 0,
        avgFrameMs: 0,
        medianFrameMs: 0,
        p95FrameMs: 0,
        p99FrameMs: 0,
        maxFrameMs: 0,
        onePercentLowFps: 0,
        gpuFrameMs: this.latestGpuMs,
        framesOver16Ms: 0,
        framesOver33Ms: 0,
        spikeCount: 0,
        sampleCount: 0,
        drawCalls: this.drawCalls,
        triangles: this.triangles,
        jsHeapMB: readHeapMB(),
        activeTier: this.activeTier,
        renderScale: QUALITY_PRESETS[this.activeTier].renderScale,
        resolutionWidth: this.resolutionWidth,
        resolutionHeight: this.resolutionHeight,
      };
    }

    let sum = 0;
    let over16 = 0;
    let over33 = 0;
    let maxMs = 0;

    for (let i = 0; i < n; i++) {
      const val = this.buffer[i];
      this.sortedScratch[i] = val;
      sum += val;
      if (val > 16.67) over16++;
      if (val > 33.33) over33++;
      if (val > maxMs) maxMs = val;
    }

    const slice = this.sortedScratch.subarray(0, n);
    slice.sort();

    const avg = sum / n;
    const median = slice[Math.floor(n * 0.5)];
    const p95 = slice[Math.min(n - 1, Math.floor(n * 0.95))];
    const p99 = slice[Math.min(n - 1, Math.floor(n * 0.99))];

    // Count spikes exceeding 2x median and > 25ms
    let spikes = 0;
    const spikeFloor = Math.max(25, median * 2.0);
    for (let i = 0; i < n; i++) {
      if (this.buffer[i] > spikeFloor) spikes++;
    }

    const onePercentLowFps = p99 > 0 ? 1000 / p99 : 0;
    const fps = avg > 0 ? 1000 / avg : 0;

    return {
      fps: Math.round(fps * 10) / 10,
      avgFrameMs: Math.round(avg * 100) / 100,
      medianFrameMs: Math.round(median * 100) / 100,
      p95FrameMs: Math.round(p95 * 100) / 100,
      p99FrameMs: Math.round(p99 * 100) / 100,
      maxFrameMs: Math.round(maxMs * 100) / 100,
      onePercentLowFps: Math.round(onePercentLowFps * 10) / 10,
      gpuFrameMs: this.latestGpuMs,
      framesOver16Ms: over16,
      framesOver33Ms: over33,
      spikeCount: spikes,
      sampleCount: n,
      drawCalls: this.drawCalls,
      triangles: this.triangles,
      jsHeapMB: readHeapMB(),
      activeTier: this.activeTier,
      renderScale: QUALITY_PRESETS[this.activeTier].renderScale,
      resolutionWidth: this.resolutionWidth,
      resolutionHeight: this.resolutionHeight,
    };
  }
}

function readHeapMB(): number | null {
  const perf = performance as unknown as {
    memory?: { usedJSHeapSize?: number };
  };
  if (perf && perf.memory && typeof perf.memory.usedJSHeapSize === 'number') {
    return Math.round((perf.memory.usedJSHeapSize / (1024 * 1024)) * 10) / 10;
  }
  return null;
}

/**
 * Picks an initial sensible tier without relying strictly on user-agent.
 * Uses hardware concurrency, screen pixel count, and software-GL flag as a starting point
 * before live frame-time adaptation takes over.
 */
export function estimateInitialQualityTier(isSoftwareGl: boolean): QualityTier {
  if (isSoftwareGl) return 'compatibility';
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  const pixels =
    typeof window !== 'undefined'
      ? window.innerWidth * window.innerHeight * Math.min(window.devicePixelRatio || 1, 2)
      : 1920 * 1080;

  if (cores >= 8 && pixels <= 4_200_000) return 'high';
  if (cores <= 4 || pixels > 5_000_000) return 'balanced';
  return 'high';
}
