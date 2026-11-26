import { cmToMeters } from './artworkGeometry';
import { hashStringToSeed, mulberry32 } from './math';
import { groundHeightAt, terrainSlopeAt } from './terrainMath';
import type { ArtworkRecord, EaselPlacement, TreeCollider } from '../types/exhibition';

export interface LayoutOptions {
  /** Minimum clear walkway radius around player spawn (0, 0, 4) */
  spawnClearCenter?: { x: number; z: number; radius: number };
  /** Maximum slope in radians for easel placement (default 0.21 rad ≈ 12°) */
  maxSlopeRad?: number;
}

export interface EaselTripodGroundInfo {
  centerGroundY: number;
  legSpreadX: number;
  frontLegFootZ: number;
  rearLegFootZ: number;
  leftFootLocalY: number;
  rightFootLocalY: number;
  rearFootLocalY: number;
}

/**
 * Computes exact per-foot terrain contact offsets relative to easel center groundY
 * so every tripod leg rests flush on sloped rolling hills while the canvas stays upright.
 */
export function computeEaselTripodGrounding(
  artwork: ArtworkRecord,
  placement: EaselPlacement,
): EaselTripodGroundInfo {
  const artW = cmToMeters(artwork.edit.widthCm);
  const artH = cmToMeters(artwork.edit.heightCm);
  const trayWidth = Math.max(0.62, Math.min(artW * 0.94, artW + 0.06));
  const bottomRestY = artH > 1.35 ? 0.56 : 0.72;
  const mastTopY = Math.max(1.82, bottomRestY + artH * Math.cos(placement.tiltRad) + 0.24);
  const legSpreadX = Math.max(0.42, Math.min(0.82, trayWidth * 0.50));
  const frontLegFootZ = 0.24;
  const rearLegFootZ = -Math.max(0.72, mastTopY * 0.44);

  const centerGroundY = groundHeightAt(placement.x, placement.z);
  const cosY = Math.cos(placement.yaw);
  const sinY = Math.sin(placement.yaw);

  // Transform easel local (lx, lz) into world (wx, wz) around (placement.x, placement.z)
  const localToWorld = (lx: number, lz: number): [number, number] => [
    placement.x + lx * cosY + lz * sinY,
    placement.z - lx * sinY + lz * cosY,
  ];

  const [lwx, lwz] = localToWorld(-legSpreadX, frontLegFootZ);
  const [rwx, rwz] = localToWorld(legSpreadX, frontLegFootZ);
  const [bwx, bwz] = localToWorld(0, rearLegFootZ);

  // Embed leg tips slightly (-0.045m) beneath local ground so tips never hover in close-up
  const leftFootLocalY = groundHeightAt(lwx, lwz) - centerGroundY - 0.045;
  const rightFootLocalY = groundHeightAt(rwx, rwz) - centerGroundY - 0.045;
  const rearFootLocalY = groundHeightAt(bwx, bwz) - centerGroundY - 0.045;

  return {
    centerGroundY,
    legSpreadX,
    frontLegFootZ,
    rearLegFootZ,
    leftFootLocalY,
    rightFootLocalY,
    rearFootLocalY,
  };
}

function normalizeAngle(rad: number): number {
  let a = rad % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Computes physical footprint radius for spacing & overlap prevention
 */
export function getArtworkSpacingRadius(artwork: ArtworkRecord): number {
  const wM = cmToMeters(artwork.edit.widthCm);
  const hM = cmToMeters(artwork.edit.heightCm);
  // Wide panoramic works get generous lateral breathing room
  return Math.max(2.6, Math.max(wM, hM * 0.7) * 1.15 + 1.9);
}

/**
 * Computes a natural pedestrian viewing point ~2.4m in front of an easel
 */
export function getViewingPocketCenter(
  x: number,
  z: number,
  yaw: number,
  distance = 2.4,
): { vx: number; vz: number } {
  return {
    vx: x + Math.sin(yaw) * distance,
    vz: z + Math.cos(yaw) * distance,
  };
}

/**
 * Generates an organic curated meandering path waypoint for index k.
 * Combines gentle golden-angle outward expansion with meandering meadow curves
 * and soft 2-4 artwork cluster groupings across hills, valleys, and slopes.
 */
function candidateLocation(
  attempt: number,
  baseIndex: number,
  rng: () => number,
): { x: number; z: number; pathTargetX: number; pathTargetZ: number } {
  const goldenAngle = 2.399963229728653;
  const effIndex = baseIndex + attempt * 0.37;

  // Keep the first ~5 artworks in an inviting panoramic arc across the foreground bowl & lower slope
  if (baseIndex < 5 && attempt < 18) {
    const arcAngles = [-0.42, 0.28, -0.88, 0.72, -0.08];
    const arcRadii = [9.5, 12.2, 16.5, 18.0, 22.5];
    const idx = baseIndex;
    const baseAngle = arcAngles[idx] + (rng() - 0.5) * 0.22 + attempt * 0.08;
    const radius = arcRadii[idx] + attempt * 1.1 + (rng() - 0.5) * 1.6;
    const x = Math.sin(baseAngle) * radius;
    const z = 4 - Math.cos(baseAngle) * radius;
    return {
      x,
      z,
      pathTargetX: x * 0.35 + (rng() - 0.5) * 3.0,
      pathTargetZ: z + 5.5,
    };
  }

  // Beyond the opening vista: organic clustered meadow spiral spanning valley pockets and walkable slopes
  const clusterId = Math.floor(effIndex / 3);
  const memberOffset = effIndex % 3;

  const clusterAngle = clusterId * goldenAngle + Math.sin(clusterId * 0.7) * 0.45;
  const clusterRadius = 11.5 + Math.sqrt(clusterId + 1) * 8.6 + attempt * 0.9;

  const cx = Math.sin(clusterAngle) * clusterRadius;
  const cz = -4 - Math.cos(clusterAngle) * clusterRadius;

  const subAngle = clusterAngle + (memberOffset - 1) * 0.85 + (rng() - 0.5) * 0.5;
  const subRadius = 3.6 + rng() * 2.8 + attempt * 0.25;

  const x = cx + Math.sin(subAngle) * subRadius;
  const z = cz + Math.cos(subAngle) * subRadius;

  const clearingX = cx * 0.86;
  const clearingZ = cz * 0.86 + 2.5;

  return {
    x,
    z,
    pathTargetX: clearingX + (rng() - 0.5) * 3.0,
    pathTargetZ: clearingZ + (rng() - 0.5) * 3.0,
  };
}

function isPlacementValid(
  x: number,
  z: number,
  yaw: number,
  radius: number,
  placed: Array<{ x: number; z: number; yaw: number; radius: number }>,
  trees: TreeCollider[],
  spawnClear: { x: number; z: number; radius: number },
  maxSlopeRad: number,
): boolean {
  // Stay well inside the playable 540x540m countryside
  if (Math.hypot(x, z) > 225) {
    return false;
  }

  // Check spawn clearing
  if (Math.hypot(x - spawnClear.x, z - spawnClear.z) < spawnClear.radius + radius * 0.4) {
    return false;
  }

  // Check terrain slope at easel center and its front viewing pocket
  if (terrainSlopeAt(x, z) > maxSlopeRad) {
    return false;
  }

  const { vx, vz } = getViewingPocketCenter(x, z, yaw, 2.3);
  if (terrainSlopeAt(vx, vz) > maxSlopeRad + 0.04) {
    return false;
  }

  // Ensure local ground beneath tripod legs has no sharp step (> 0.28m)
  const hc = groundHeightAt(x, z);
  const hFront = groundHeightAt(x + Math.sin(yaw) * 0.3, z + Math.cos(yaw) * 0.3);
  const hRear = groundHeightAt(x - Math.sin(yaw) * 0.85, z - Math.cos(yaw) * 0.85);
  if (Math.abs(hFront - hc) > 0.24 || Math.abs(hRear - hc) > 0.28) {
    return false;
  }

  // Check tree trunk clearance (both easel and its front viewing area)
  for (let i = 0; i < trees.length; i++) {
    const t = trees[i];
    const minTreeDist = t.radius + 3.2 + radius * 0.35;
    if (Math.hypot(x - t.x, z - t.z) < minTreeDist) return false;
    if (Math.hypot(vx - t.x, vz - t.z) < t.radius + 1.8) return false;
  }

  // Check existing easels & their viewing cones
  for (let i = 0; i < placed.length; i++) {
    const other = placed[i];
    const minDist = radius + other.radius;
    if (Math.hypot(x - other.x, z - other.z) < minDist) return false;

    const ov = getViewingPocketCenter(other.x, other.z, other.yaw, 2.2);
    if (Math.hypot(x - ov.vx, z - ov.vz) < Math.max(2.3, radius * 0.7)) return false;
    if (Math.hypot(vx - other.x, vz - other.z) < Math.max(2.3, other.radius * 0.7)) return false;
  }

  return true;
}

/**
 * Computes organic, curated easel placements for all artworks.
 * Preserves existing artwork positions whenever valid on the rolling terrain,
 * and deterministically migrates any easel whose ground slope exceeds maxSlopeRad.
 */
export function computeExhibitionLayout(
  artworks: ArtworkRecord[],
  existingPlacements: Record<string, EaselPlacement>,
  trees: TreeCollider[],
  options: LayoutOptions = {},
): Record<string, EaselPlacement> {
  const spawnClear = options.spawnClearCenter ?? { x: 0, z: 4, radius: 4.5 };
  const maxSlopeRad = options.maxSlopeRad ?? 0.21;

  const result: Record<string, EaselPlacement> = {};
  const placedList: Array<{ x: number; z: number; yaw: number; radius: number }> = [];

  // Phase 1: Preserve valid existing placements in stable creation order
  const sorted = [...artworks].sort((a, b) => a.createdAt - b.createdAt);
  const needsPlacement: ArtworkRecord[] = [];

  for (const artwork of sorted) {
    const existing = existingPlacements[artwork.id];
    const radius = getArtworkSpacingRadius(artwork);
    if (
      existing &&
      isPlacementValid(
        existing.x,
        existing.z,
        existing.yaw,
        radius,
        placedList,
        trees,
        spawnClear,
        maxSlopeRad,
      )
    ) {
      result[artwork.id] = existing;
      placedList.push({
        x: existing.x,
        z: existing.z,
        yaw: existing.yaw,
        radius,
      });
    } else {
      needsPlacement.push(artwork);
    }
  }

  // Phase 2: Place new or displaced artworks organically without altering preserved ones
  let slotCursor = placedList.length;
  for (const artwork of needsPlacement) {
    const seed = hashStringToSeed(artwork.id);
    const rng = mulberry32(seed);
    const radius = getArtworkSpacingRadius(artwork);

    let chosen: EaselPlacement | null = null;
    for (let attempt = 0; attempt < 260; attempt++) {
      const cand = candidateLocation(attempt, slotCursor, rng);
      const dx = cand.pathTargetX - cand.x;
      const dz = cand.pathTargetZ - cand.z;
      const baseYaw = Math.atan2(dx, dz);
      const yawJitter = (rng() - 0.5) * 0.36; // +/- ~10 deg natural variety
      const yaw = normalizeAngle(baseYaw + yawJitter);

      if (
        isPlacementValid(
          cand.x,
          cand.z,
          yaw,
          radius,
          placedList,
          trees,
          spawnClear,
          maxSlopeRad,
        )
      ) {
        chosen = {
          artworkId: artwork.id,
          x: Math.round(cand.x * 1000) / 1000,
          z: Math.round(cand.z * 1000) / 1000,
          yaw: Math.round(yaw * 10000) / 10000,
          tiltRad: 0.16 + (rng() - 0.5) * 0.04,
          styleSeed: rng(),
        };
        break;
      }
    }

    // Fallback ring if very dense (>250 works)
    if (!chosen) {
      const fallbackRadius = 40 + slotCursor * 1.4;
      const fallbackAngle = slotCursor * 2.39996;
      const fx = Math.sin(fallbackAngle) * fallbackRadius;
      const fz = -Math.cos(fallbackAngle) * fallbackRadius;
      chosen = {
        artworkId: artwork.id,
        x: fx,
        z: fz,
        yaw: normalizeAngle(Math.atan2(-fx, -fz)),
        tiltRad: 0.16,
        styleSeed: rng(),
      };
    }

    result[artwork.id] = chosen;
    placedList.push({
      x: chosen.x,
      z: chosen.z,
      yaw: chosen.yaw,
      radius,
    });
    slotCursor++;
  }

  return result;
}
