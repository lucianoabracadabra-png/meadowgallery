import { clamp } from './math';
import { TERRAIN_DATA_EXTENT, TERRAIN_MAX_H, TERRAIN_MIN_H } from '../engine/terrainConfig';

/**
 * Pure deterministic world-space vegetation distribution & chunk math.
 * Decoupled from Three.js so it can be unit-tested cleanly in Node.
 */

export const GRASS_CHUNK_SIZE = 20; // meters per spatial vegetation chunk (matches §15 8-32m range)

/** R2 low-discrepancy quasirandom constants (plastic constant generalizations) */
const R2_A1 = 0.7548776662466927;
const R2_A2 = 0.5698402909980532;

export function hashIntPair(ix: number, iz: number, salt = 0): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(salt, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

export function hashFloat(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export interface ChunkSamplePoint {
  /** Local coordinates inside [0, chunkSize) */
  localX: number;
  localZ: number;
  /** World coordinates */
  worldX: number;
  worldZ: number;
  /** Yaw angle [0, 2pi) */
  yaw: number;
  /** Normalized per-blade seed [0, 1) */
  seed: number;
}

/**
 * Progressive R2 low-discrepancy point inside a chunk [0, chunkSize) x [0, chunkSize).
 * Any prefix [0..N) covers all four quadrants evenly, enabling continuous GPU LOD instanceCount scaling
 * without regenerating buffers or creating visible grid bands.
 */
export function sampleProgressiveChunkPoint(
  cx: number,
  cz: number,
  index: number,
  chunkSize = GRASS_CHUNK_SIZE,
  salt = 31,
): ChunkSamplePoint {
  const chunkSeed = hashIntPair(cx, cz, salt);
  const chunkSeed2 = hashIntPair(cx, cz, salt + 71);
  const cellSalt = cx * 73856093 + cz * 19349663 + index * 83492791 + salt * 131;

  // R2 sequence + tiny organic jitter to break up diagonals while staying uniform across prefixes
  const jx = (hashFloat(cellSalt + 5) - 0.5) * 0.014;
  const jz = (hashFloat(cellSalt + 11) - 0.5) * 0.014;
  let u = (chunkSeed + (index + 1) * R2_A1 + jx) % 1;
  let v = (chunkSeed2 + (index + 1) * R2_A2 + jz) % 1;
  if (u < 0) u += 1;
  if (v < 0) v += 1;

  const localX = u * chunkSize;
  const localZ = v * chunkSize;
  const originX = cx * chunkSize;
  const originZ = cz * chunkSize;

  return {
    localX,
    localZ,
    worldX: originX + localX,
    worldZ: originZ + localZ,
    yaw: hashFloat(cellSalt + 19) * 6.28318530718,
    seed: hashFloat(cellSalt + 43),
  };
}

/**
 * Computes a deterministic jittered stratified + R2 low-discrepancy blade sample
 * anchored strictly to integer world chunk coordinates (cx, cz).
 */
export function sampleChunkPoint(
  cx: number,
  cz: number,
  index: number,
  gridSide: number,
  chunkSize = GRASS_CHUNK_SIZE,
  salt = 17,
): ChunkSamplePoint {
  const gx = index % gridSide;
  const gz = Math.floor(index / gridSide);
  const cellSize = chunkSize / gridSide;

  const chunkSeed = hashIntPair(cx, cz, salt);
  const cellSalt = cx * 73856093 + cz * 19349663 + index * 83492791 + salt * 131;
  const jx = (index * R2_A1 + chunkSeed) % 1;
  const jz = (index * R2_A2 + hashFloat(cellSalt)) % 1;

  // Keep points inside cell with organic jitter (0.1..0.9 of cell) for even coverage without grid lines
  const u = (gx + 0.1 + jx * 0.8) * cellSize;
  const v = (gz + 0.1 + jz * 0.8) * cellSize;

  const originX = cx * chunkSize;
  const originZ = cz * chunkSize;

  return {
    localX: u,
    localZ: v,
    worldX: originX + u,
    worldZ: originZ + v,
    yaw: ((hashFloat(cellSalt + 19) * 6.28318530718) + (jx * 0.5)) % 6.28318530718,
    seed: hashFloat(cellSalt + 43),
  };
}

/**
 * Encodes & decodes terrain height identically to the 16-bit RG texture pipeline,
 * enabling unit verification of CPU/GPU height consistency.
 */
export function encodeTerrainHeight16Bit(height: number): [number, number] {
  const range = TERRAIN_MAX_H - TERRAIN_MIN_H;
  const norm = clamp((height - TERRAIN_MIN_H) / range, 0, 1);
  const h16 = Math.round(norm * 65535);
  return [(h16 >> 8) & 0xff, h16 & 0xff];
}

export function decodeTerrainHeight16Bit(rByte: number, gByte: number): number {
  const h16 = (rByte << 8) + gByte;
  const norm = h16 / 65535;
  return TERRAIN_MIN_H + norm * (TERRAIN_MAX_H - TERRAIN_MIN_H);
}

export function worldToTerrainUV(worldX: number, worldZ: number): [number, number] {
  return [
    clamp(worldX / TERRAIN_DATA_EXTENT + 0.5, 0, 1),
    clamp(worldZ / TERRAIN_DATA_EXTENT + 0.5, 0, 1),
  ];
}
