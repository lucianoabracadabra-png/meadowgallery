export type AspectPreset =
  | 'original'
  | '1:1'
  | '3:2'
  | '4:3'
  | '5:4'
  | '16:9'
  | '21:9'
  | 'custom';

export type ArtworkOrientation = 'landscape' | 'portrait';

export type ArtworkMedium = 'canvas' | 'photo';

export interface NormalizedCropRect {
  /** Left offset in [0, 1] relative to rotated source image */
  x: number;
  /** Top offset in [0, 1] relative to rotated source image */
  y: number;
  /** Width in (0, 1] */
  width: number;
  /** Height in (0, 1] */
  height: number;
}

export interface ArtworkEditSettings {
  aspectPreset: AspectPreset;
  orientation: ArtworkOrientation;
  lockAspect: boolean;
  /** Physical width in centimeters */
  widthCm: number;
  /** Physical height in centimeters */
  heightCm: number;
  /** Normalized pan offset [-1, 1] inside zoomed frame */
  panX: number;
  panY: number;
  /** Zoom factor >= 1.0 */
  zoom: number;
  /** Fine + 90-deg rotation in degrees [-180, 180] */
  rotationDeg: number;
  /** Computed normalized crop rectangle */
  crop: NormalizedCropRect;
  /** Presentation medium */
  medium: ArtworkMedium;
}

export interface ArtworkRecord {
  id: string;
  title: string;
  artist: string;
  mimeType: string;
  naturalWidth: number;
  naturalHeight: number;
  edit: ArtworkEditSettings;
  /** Data URL or object URL for thumbnail preview */
  thumbnailUrl?: string;
  /** Source object URL for active rendering / editing */
  sourceUrl?: string;
  createdAt: number;
  updatedAt: number;
  /** Flag indicating starter curated sample artwork */
  isSample?: boolean;
}

export interface EaselPlacement {
  artworkId: string;
  x: number;
  z: number;
  /** World Y rotation in radians; front face normal points along (sin(yaw), 0, cos(yaw)) */
  yaw: number;
  /** Backward lean angle in radians (typically ~0.18 rad) */
  tiltRad: number;
  /** Subtle wood frame proportion variation */
  styleSeed: number;
}

export interface TreeCollider {
  x: number;
  z: number;
  radius: number;
}

export interface EaselCollider {
  artworkId: string;
  x: number;
  z: number;
  yaw: number;
  halfWidth: number;
  halfDepth: number;
}

export type QualityProfileId =
  | 'automatic'
  | 'ultra'
  | 'high'
  | 'balanced'
  | 'compatibility';

export interface QualityParameters {
  profile: QualityProfileId;
  renderScale: number;
  /** Target foreground/total blade budget scalar (0.35 .. 1.5) */
  grassCount: number;
  /** Primary geometric grass draw radius (meters) */
  grassRadius: number;
  /** LOD 0 high-detail individual blade radius (meters) */
  grassLod0Dist: number;
  /** LOD 1 curved blade radius (meters) */
  grassLod1Dist: number;
  /** LOD 2 medium-field coverage blade radius (meters) */
  grassLod2Dist: number;
  /** Longitudinal segment count for LOD 0 blades (2..6) */
  bladeSegmentsLod0: number;
  /** Density multiplier applied across spatial chunks */
  grassDensityScale: number;
  /** Enable near-field grass shadow participation on hardware GPUs */
  enableGrassShadows: boolean;
  plumeCount: number;
  wildflowerCount: number;
  shadowMapSize: number;
  shadowDistance: number;
  enableShadows: boolean;
  cloudOctaves: number;
  drawDistance: number;
  anisotropyCap: number;
  antialias: boolean;
  maxResidentArtworks: number;
  artworkMaxTextureSize: number;
}

export type DiagnosticsOverlayMode =
  | 'none'
  | 'lod'
  | 'density'
  | 'moisture'
  | 'elevation'
  | 'slope'
  | 'wind'
  | 'chunks';

export interface VegetationDiagnosticsConfig {
  showTerrain: boolean;
  showGrass: boolean;
  showGroundTextures: boolean;
  showLayerFine: boolean;
  showLayerMeadow: boolean;
  showLayerTall: boolean;
  showLayerFlowers: boolean;
  wireframe: boolean;
  showChunkBounds: boolean;
  overlayMode: DiagnosticsOverlayMode;
  /** Multipliers / direct parameter overrides for live tuning */
  densityMultiplier: number;
  bladeHeightMultiplier: number;
  bladeWidthMultiplier: number;
  bladeCurvatureMultiplier: number;
  colorVariation: number;
  windStrength: number;
  windSpeed: number;
  drawDistanceOverride: number | null;
  lodScaleMultiplier: number;
  hillAmplitudeMultiplier: number;
  terrainFrequencyMultiplier: number;
  terrainMaterialVariation: number;
}

export interface VegetationStats {
  totalGeneratedBlades: number;
  residentBlades: number;
  visibleBlades: number;
  submittedBlades: number;
  visibleChunks: number;
  totalChunksInRange: number;
  lod0Chunks: number;
  lod1Chunks: number;
  lod2Chunks: number;
  lod3Chunks: number;
  vegetationDrawCalls: number;
  vegetationTriangles: number;
  chunkPrepMs: number;
}

export interface QualitySettingsState {
  mode: QualityProfileId;
  manualOverrides?: Partial<Omit<QualityParameters, 'profile'>>;
}

export interface PerformanceMetrics {
  fps: number;
  avgFrameMs: number;
  medianFrameMs: number;
  p95FrameMs: number;
  p99FrameMs: number;
  maxFrameMs: number;
  onePercentLowFps: number;
  gpuFrameMs: number | null;
  framesOver16Ms: number;
  framesOver33Ms: number;
  spikeCount: number;
  sampleCount: number;
  drawCalls: number;
  triangles: number;
  jsHeapMB: number | null;
  activeTier: Exclude<QualityProfileId, 'automatic'>;
  renderScale: number;
  resolutionWidth: number;
  resolutionHeight: number;
}

export interface ExternalArtworkInput {
  id?: string;
  title: string;
  artist?: string;
  imageUrl?: string;
  blob?: Blob;
  widthCm?: number;
  heightCm?: number;
  medium?: ArtworkMedium;
}
