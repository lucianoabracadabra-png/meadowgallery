import { clamp, fbm2D, smoothstep } from './math';

export interface TerrainSculptParams {
  hillAmplitudeMultiplier: number;
  terrainFrequencyMultiplier: number;
}

const DEFAULT_TERRAIN_PARAMS: TerrainSculptParams = {
  hillAmplitudeMultiplier: 1.0,
  terrainFrequencyMultiplier: 1.0,
};

interface EllipticalFeature {
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  rot: number;
  amp: number;
  /** Exponent on Gaussian distance (1.0 = standard Gaussian, 1.35 = slightly broader crown) */
  power: number;
}

/**
 * Authored macro-topography composed of one dominant hill, three secondary rolling hills,
 * gentle connecting saddles, and shallow meadow valleys.
 */
const LANDSCAPE_FEATURES: EllipticalFeature[] = [
  // Dominant Hill (N-NW vista crest, ~17.5m tall, broad walkable slopes)
  { cx: -42, cz: -126, rx: 64, rz: 52, rot: 0.36, amp: 17.8, power: 1.15 },
  // Secondary Eastern Ridge Hill
  { cx: 112, cz: -52, rx: 56, rz: 66, rot: -0.45, amp: 11.4, power: 1.1 },
  // Secondary Southwestern Knoll
  { cx: -102, cz: 72, rx: 58, rz: 50, rot: 0.28, amp: 9.4, power: 1.1 },
  // Far Northeastern Horizon Hill
  { cx: 104, cz: -168, rx: 78, rz: 62, rot: 0.52, amp: 14.5, power: 1.15 },
  // Western Ridge Swell
  { cx: -152, cz: -42, rx: 58, rz: 74, rot: -0.22, amp: 10.8, power: 1.1 },
  // Southern Gentle Rise behind spawn
  { cx: 48, cz: 118, rx: 66, rz: 54, rot: -0.35, amp: 8.8, power: 1.05 },
  // Shallow Central-East Valley / Swale (encourages greener dense meadow)
  { cx: 24, cz: -36, rx: 38, rz: 32, rot: 0.4, amp: -3.4, power: 1.0 },
  // Shallow Western Meadow Swale
  { cx: -48, cz: -14, rx: 34, rz: 38, rot: -0.25, amp: -2.8, power: 1.0 },
  // Gentle Southeast Saddle Dip
  { cx: 46, cz: 34, rx: 38, rz: 34, rot: 0.18, amp: -2.2, power: 1.0 },
  // Subtle gentle foreground rise near spawn edge
  { cx: -12, cz: -26, rx: 22, rz: 18, rot: 0.2, amp: 1.15, power: 1.0 },
];

function evalEllipticalFeature(x: number, z: number, f: EllipticalFeature): number {
  const dx = x - f.cx;
  const dz = z - f.cz;
  const cs = Math.cos(f.rot);
  const sn = Math.sin(f.rot);
  const lx = (dx * cs - dz * sn) / f.rx;
  const lz = (dx * sn + dz * cs) / f.rz;
  const r2 = lx * lx + lz * lz;
  if (r2 > 5.5) return 0;
  return f.amp * Math.exp(-Math.pow(r2, f.power));
}

/**
 * Reconstructed rolling countryside elevation at world coordinates (x, z).
 * Combines authored asymmetrical hills & shallow valleys, domain-warped multi-scale FBM swells,
 * and subtle gentle ground undulations while keeping walking slopes comfortable.
 */
export function groundHeightAt(
  x: number,
  z: number,
  params: TerrainSculptParams = DEFAULT_TERRAIN_PARAMS,
): number {
  const ampScale = params.hillAmplitudeMultiplier;
  const freqScale = params.terrainFrequencyMultiplier;

  // Domain warp coordinates gently so hills and ridges curve organically
  const wx = (fbm2D(x * 0.0065 + 4.1, z * 0.0065 - 8.3, 2, 311) - 0.5) * 26.0;
  const wz = (fbm2D(x * 0.0065 - 12.7, z * 0.0065 + 5.9, 2, 617) - 0.5) * 26.0;
  const warpedX = x + wx;
  const warpedZ = z + wz;

  let macroElevation = 0;
  for (let i = 0; i < LANDSCAPE_FEATURES.length; i++) {
    macroElevation += evalEllipticalFeature(warpedX, warpedZ, LANDSCAPE_FEATURES[i]);
  }

  // Broad natural countryside swells (40-100m wavelength)
  const broad =
    (fbm2D(warpedX * 0.0095 * freqScale + 11.4, warpedZ * 0.0095 * freqScale - 7.2, 4, 401) -
      0.5) *
    6.4;

  // Medium rolling meadow undulations (12-30m wavelength)
  const medium =
    (fbm2D(x * 0.026 * freqScale - 4.1, z * 0.026 * freqScale + 18.7, 3, 919) - 0.5) * 1.45;

  // Small natural surface contour (4-10m wavelength, gentle enough to prevent camera bounce)
  const local =
    (fbm2D(x * 0.075 * freqScale + 2.3, z * 0.075 * freqScale - 5.9, 2, 1607) - 0.5) * 0.26;

  const distFromCenter = Math.hypot(x, z);
  // Subtle distant rolling rim beyond 165m so the far horizon rises gently behind the exhibition
  const distantCountryside =
    smoothstep(155, 340, distFromCenter) *
    (1.2 + fbm2D(x * 0.0055 * freqScale + 1.9, z * 0.0055 * freqScale - 3.2, 3, 2111) * 8.5);

  return (macroElevation + broad + medium) * ampScale + local + distantCountryside * ampScale;
}

export function groundNormalAt(
  x: number,
  z: number,
  eps = 0.45,
  params: TerrainSculptParams = DEFAULT_TERRAIN_PARAMS,
): [number, number, number] {
  const hL = groundHeightAt(x - eps, z, params);
  const hR = groundHeightAt(x + eps, z, params);
  const hD = groundHeightAt(x, z - eps, params);
  const hU = groundHeightAt(x, z + eps, params);

  const nx = hL - hR;
  const ny = 2 * eps;
  const nz = hD - hU;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}

export function terrainSlopeAt(
  x: number,
  z: number,
  params: TerrainSculptParams = DEFAULT_TERRAIN_PARAMS,
): number {
  const [, ny] = groundNormalAt(x, z, 0.5, params);
  return Math.acos(clamp(ny, -1, 1));
}

/**
 * Signed local curvature estimate: negative in concave valleys/swales (accumulates moisture),
 * positive on convex hill crests (more wind-exposed & drier).
 */
export function terrainCurvatureAt(
  x: number,
  z: number,
  span = 8.0,
  params: TerrainSculptParams = DEFAULT_TERRAIN_PARAMS,
): number {
  const hC = groundHeightAt(x, z, params);
  const hAvg =
    0.25 *
    (groundHeightAt(x - span, z, params) +
      groundHeightAt(x + span, z, params) +
      groundHeightAt(x, z - span, params) +
      groundHeightAt(x, z + span, params));
  return clamp((hC - hAvg) / 2.5, -1, 1);
}

export interface MeadowBiomeSample {
  /** Moisture & vibrant chlorophyll greenness [0..1] */
  lushness: number;
  /** Warm dry/golden grass prevalence [0..1] */
  dryness: number;
  /** Taller meadow & feather-plume cluster factor [0..1] */
  tallPatch: number;
  /** Subtle wildflower pocket density [0..1] */
  wildflowerDensity: number;
  /** Exposed soil / organic litter hint on steeper slopes or ridges [0..1] */
  soilExposure: number;
}

/**
 * Coherent ecological meadow variation driven by topography (valleys vs hill crests,
 * slope angle, curvature) blended smoothly with multi-scale organic noise.
 */
export function meadowBiomeAt(
  x: number,
  z: number,
  params: TerrainSculptParams = DEFAULT_TERRAIN_PARAMS,
): MeadowBiomeSample {
  const h = groundHeightAt(x, z, params);
  const slope = terrainSlopeAt(x, z, params);
  const curv = terrainCurvatureAt(x, z, 10.0, params);

  const mesoMoisture = fbm2D(x * 0.016 + 3.7, z * 0.016 - 1.9, 3, 733);
  const dryNoise = fbm2D(x * 0.025 + 19.4, z * 0.025 + 6.2, 3, 1871);
  const tallNoise = fbm2D(x * 0.042 - 8.2, z * 0.042 + 12.1, 3, 1291);
  const flowerNoise = fbm2D(x * 0.068 + 21.3, z * 0.068 - 14.5, 2, 2447);

  // Concave valleys hold moisture; high exposed crests dry slightly faster
  const valleyMoistureBoost = smoothstep(0.4, -0.5, curv) * 0.24 + smoothstep(6.0, -2.5, h) * 0.14;
  const crestDryBoost = smoothstep(-0.1, 0.55, curv) * 0.22 + smoothstep(5.0, 16.0, h) * 0.16;

  const lushness = clamp(mesoMoisture * 0.78 + valleyMoistureBoost - crestDryBoost * 0.45, 0.05, 0.98);
  const dryness = clamp(dryNoise * 0.65 + crestDryBoost - valleyMoistureBoost * 0.5, 0.02, 0.92);
  const tallPatch = smoothstep(0.46, 0.76, tallNoise + valleyMoistureBoost * 0.35 - crestDryBoost * 0.25);
  const wildflowerDensity = smoothstep(0.56, 0.85, flowerNoise + valleyMoistureBoost * 0.18);
  const soilExposure = clamp(smoothstep(0.16, 0.42, slope) * 0.6 + (1 - lushness) * 0.22, 0, 0.85);

  return {
    lushness,
    dryness,
    tallPatch,
    wildflowerDensity,
    soilExposure,
  };
}
