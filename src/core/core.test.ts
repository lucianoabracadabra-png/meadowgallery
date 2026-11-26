import test from 'node:test';
import assert from 'node:assert/strict';

import {
  cmToMeters,
  computeCropRect,
  createDefaultArtworkEdit,
  getPresetAspectRatio,
  synchronizeEditSettings,
} from './artworkGeometry';
import {
  groundHeightAt,
  groundNormalAt,
  meadowBiomeAt,
  terrainSlopeAt,
} from './terrainMath';
import {
  computeEaselTripodGrounding,
  computeExhibitionLayout,
  getViewingPocketCenter,
} from './exhibitionLayout';
import {
  decodeTerrainHeight16Bit,
  encodeTerrainHeight16Bit,
  GRASS_CHUNK_SIZE,
  sampleChunkPoint,
  sampleProgressiveChunkPoint,
} from './grassDistribution';
import { resolveMovementCollisions } from './collision';
import { AdaptiveQualityController, QUALITY_PRESETS } from './qualityManager';
import type { ArtworkRecord, TreeCollider } from '../types/exhibition';

function makeArtwork(id: string, wCm = 120, hCm = 80, createdAt = 1000): ArtworkRecord {
  const baseEdit = createDefaultArtworkEdit(1600, 1067);
  return {
    id,
    title: `Work ${id}`,
    artist: 'Archive',
    mimeType: 'image/png',
    naturalWidth: 1600,
    naturalHeight: 1067,
    edit: {
      ...baseEdit,
      aspectPreset: 'custom',
      widthCm: wCm,
      heightCm: hCm,
      crop: computeCropRect(1600, 1067, wCm / hCm, 1, 0, 0),
    },
    createdAt,
    updatedAt: createdAt,
  };
}

test('physical dimensions convert accurately to meters regardless of pixel resolution', () => {
  assert.equal(cmToMeters(120), 1.2);
  assert.equal(cmToMeters(80), 0.8);
  assert.equal(cmToMeters(45.5), 0.455);
});

test('aspect presets support both landscape and portrait and sync crop area', () => {
  const ratioLandscape = getPresetAspectRatio('16:9', 'landscape', 1000, 1000, 100, 100);
  const ratioPortrait = getPresetAspectRatio('16:9', 'portrait', 1000, 1000, 100, 100);
  assert.ok(Math.abs(ratioLandscape - 16 / 9) < 0.001);
  assert.ok(Math.abs(ratioPortrait - 9 / 16) < 0.001);

  const initial = createDefaultArtworkEdit(2000, 1000);
  const edited = synchronizeEditSettings(
    initial,
    { aspectPreset: '4:3', orientation: 'portrait', zoom: 1.5, panX: 0.4, panY: -0.3 },
    2000,
    1000,
  );
  const physicalRatio = edited.widthCm / edited.heightCm;
  assert.ok(Math.abs(physicalRatio - 0.75) < 0.02, `Expected 0.75, got ${physicalRatio}`);
  const cropPixelRatio = (edited.crop.width * 2000) / (edited.crop.height * 1000);
  assert.ok(Math.abs(cropPixelRatio - physicalRatio) < 0.03);
  assert.ok(edited.crop.x >= 0 && edited.crop.x + edited.crop.width <= 1.0001);
  assert.ok(edited.crop.y >= 0 && edited.crop.y + edited.crop.height <= 1.0001);
});

test('aspect ratio lock preserves proportion when custom width or height changes', () => {
  const initial = createDefaultArtworkEdit(1500, 1000);
  const updated = synchronizeEditSettings(
    { ...initial, aspectPreset: '3:2', lockAspect: true, widthCm: 120, heightCm: 80 },
    { widthCm: 150 },
    1500,
    1000,
  );
  assert.equal(updated.widthCm, 150);
  assert.equal(updated.heightCm, 100);

  const unlocked = synchronizeEditSettings(
    { ...updated, lockAspect: false },
    { heightCm: 60 },
    1500,
    1000,
  );
  assert.equal(unlocked.widthCm, 150);
  assert.equal(unlocked.heightCm, 60);
  assert.equal(unlocked.aspectPreset, 'custom');
});

test('rolling terrain contains dominant hill, shallow valleys, smooth continuity, and ecological gradients', () => {
  const hSpawn = groundHeightAt(0, 4.2);
  const hNext = groundHeightAt(0.1, 4.3);
  assert.ok(Number.isFinite(hSpawn));
  assert.ok(Math.abs(hNext - hSpawn) < 0.1, 'Terrain must be smooth over 10cm steps');

  const [nx, ny, nz] = groundNormalAt(0, 4.2);
  assert.ok(Math.abs(Math.hypot(nx, ny, nz) - 1) < 0.001);
  assert.ok(terrainSlopeAt(0, 4.2) < 0.25, 'Spawn promenade must be gentle');

  // Dominant hill around (-34, -108) must provide significant elevation (> 13m above valley)
  let peakH = -Infinity;
  let valleyH = Infinity;
  for (let z = -220; z <= 220; z += 12) {
    for (let x = -220; x <= 220; x += 12) {
      const h = groundHeightAt(x, z);
      if (h > peakH) peakH = h;
      if (h < valleyH) valleyH = h;
    }
  }
  assert.ok(peakH >= 13.5, `Expected dominant hill peak >= 13.5m, got ${peakH.toFixed(2)}m`);
  assert.ok(valleyH <= -0.5, `Expected shallow valley floor <= -0.5m, got ${valleyH.toFixed(2)}m`);
  assert.ok(peakH - valleyH >= 15, 'Total relief must exceed 15m');

  // Valley biome tends to hold more lushness than exposed hill summit
  const valleyBiome = meadowBiomeAt(24, -36);
  const crestBiome = meadowBiomeAt(-34, -108);
  assert.ok(valleyBiome.lushness > crestBiome.lushness - 0.1);
});

test('16-bit CPU/GPU terrain height codec matches analytic height within 1mm', () => {
  const sampleCoords: Array<[number, number]> = [
    [0, 4.2],
    [-34, -108],
    [98, -42],
    [24, -36],
    [-86, 62],
    [160, -140],
  ];
  for (const [x, z] of sampleCoords) {
    const exact = groundHeightAt(x, z);
    const [r, g] = encodeTerrainHeight16Bit(exact);
    const decoded = decodeTerrainHeight16Bit(r, g);
    assert.ok(
      Math.abs(decoded - exact) < 0.001,
      `16-bit height mismatch at (${x},${z}): exact=${exact}, decoded=${decoded}`,
    );
  }
});

test('R2 stratified world-space grass sampling is deterministic and stays inside chunk bounds', () => {
  const a1 = sampleChunkPoint(-2, 3, 145, 32, GRASS_CHUNK_SIZE);
  const a2 = sampleChunkPoint(-2, 3, 145, 32, GRASS_CHUNK_SIZE);
  assert.deepEqual(a1, a2, 'World-space chunk sample must be deterministic');

  for (let i = 0; i < 64; i++) {
    const pt = sampleChunkPoint(4, -5, i, 8, GRASS_CHUNK_SIZE);
    assert.ok(pt.localX >= 0 && pt.localX <= GRASS_CHUNK_SIZE);
    assert.ok(pt.localZ >= 0 && pt.localZ <= GRASS_CHUNK_SIZE);
    assert.equal(pt.worldX, 4 * GRASS_CHUNK_SIZE + pt.localX);
    assert.equal(pt.worldZ, -5 * GRASS_CHUNK_SIZE + pt.localZ);
  }

  // Verify progressive R2 sampling covers all 4 chunk quadrants for an N=400 prefix
  const quads = [0, 0, 0, 0];
  const half = GRASS_CHUNK_SIZE * 0.5;
  for (let i = 0; i < 400; i++) {
    const pt = sampleProgressiveChunkPoint(-1, 2, i, GRASS_CHUNK_SIZE);
    const q = (pt.localX >= half ? 1 : 0) + (pt.localZ >= half ? 2 : 0);
    quads[q]++;
  }
  for (let q = 0; q < 4; q++) {
    assert.ok(quads[q] >= 75 && quads[q] <= 125, `Quadrant ${q} skewed: ${quads[q]}`);
  }
});

test('exhibition layout places 100 artworks without overlaps, respects slopes, and migrates steep legacy spots', () => {
  const trees: TreeCollider[] = [
    { x: -18, z: -26, radius: 1.1 },
    { x: 24, z: -32, radius: 1.2 },
    { x: -35, z: 12, radius: 1.0 },
  ];

  const batch1: ArtworkRecord[] = [];
  for (let i = 0; i < 25; i++) {
    batch1.push(makeArtwork(`art-${i}`, i % 3 === 0 ? 160 : 90, i % 2 === 0 ? 110 : 70, 1000 + i));
  }

  const placements1 = computeExhibitionLayout(batch1, {}, trees);
  assert.equal(Object.keys(placements1).length, 25);

  // Add 75 more artworks (total 100) and verify original 25 positions are preserved
  const batch2 = [...batch1];
  for (let i = 25; i < 100; i++) {
    batch2.push(makeArtwork(`art-${i}`, 110, 85, 1000 + i));
  }

  const placements2 = computeExhibitionLayout(batch2, placements1, trees);
  assert.equal(Object.keys(placements2).length, 100);

  for (let i = 0; i < 25; i++) {
    const id = `art-${i}`;
    assert.deepEqual(placements2[id], placements1[id], `Placement for ${id} should be preserved`);
  }

  // Verify no pair of easels overlap, no easel overlaps trees, and slopes are walkable
  const list = Object.values(placements2);
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    assert.ok(terrainSlopeAt(a.x, a.z) <= 0.25, `Easel ${a.artworkId} placed on excessive slope`);
    for (const t of trees) {
      assert.ok(Math.hypot(a.x - t.x, a.z - t.z) >= t.radius + 2.5);
    }
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j];
      const d = Math.hypot(a.x - b.x, a.z - b.z);
      assert.ok(d >= 3.0, `Easels ${a.artworkId} and ${b.artworkId} too close (${d.toFixed(2)}m)`);
      const pocketA = getViewingPocketCenter(a.x, a.z, a.yaw, 2.2);
      assert.ok(Math.hypot(pocketA.vx - b.x, pocketA.vz - b.z) >= 2.0);
    }
  }

  // Test deterministic migration of a legacy placement sitting inside spawn clearing or steep ground
  const invalidLegacy = {
    'art-0': { artworkId: 'art-0', x: 0.2, z: 4.1, yaw: 0, tiltRad: 0.16, styleSeed: 0.5 },
  };
  const migrated = computeExhibitionLayout([batch1[0]], invalidLegacy, trees);
  assert.notDeepEqual(migrated['art-0'], invalidLegacy['art-0'], 'Invalid legacy spot must migrate');
});

test('3-foot easel tripod grounding adapts each leg to local rolling hill height', () => {
  const art = makeArtwork('slope-test', 120, 85, 2000);
  // Pick a gentle slope near (-20, -68) on the flank of the dominant hill
  const placement = { artworkId: 'slope-test', x: -20, z: -68, yaw: 0.4, tiltRad: 0.16, styleSeed: 0.5 };
  const tripod = computeEaselTripodGrounding(art, placement);
  assert.ok(Number.isFinite(tripod.centerGroundY));
  // Front & rear feet on a hill flank should have distinct local ground elevations
  assert.ok(
    Math.abs(tripod.rearFootLocalY - tripod.leftFootLocalY) > 0.01,
    'Tripod legs should adapt independently to sloped ground',
  );
});

test('collision resolver pushes player smoothly out of trees and easels', () => {
  const trees: TreeCollider[] = [{ x: 10, z: 10, radius: 1.0 }];
  const easels = [
    { artworkId: 'e1', x: 0, z: -8, yaw: 0, halfWidth: 0.7, halfDepth: 0.5 },
  ];

  const outTree = resolveMovementCollisions(10.5, 10.0, 0.45, trees, easels);
  assert.ok(Math.hypot(outTree.x - 10, outTree.z - 10) >= 1.44);

  const outEasel = resolveMovementCollisions(0, -8.1, 0.45, trees, easels);
  assert.ok(Math.abs(outEasel.z - -8) >= 0.94 || Math.abs(outEasel.x) >= 1.14);
});

test('vegetation quality presets scale cleanly and adaptive controller respects hysteresis', () => {
  assert.ok(QUALITY_PRESETS.ultra.grassDensityScale > QUALITY_PRESETS.high.grassDensityScale);
  assert.ok(QUALITY_PRESETS.high.grassDensityScale > QUALITY_PRESETS.balanced.grassDensityScale);
  assert.ok(QUALITY_PRESETS.balanced.grassDensityScale > QUALITY_PRESETS.compatibility.grassDensityScale);
  assert.ok(QUALITY_PRESETS.compatibility.grassRadius >= 80, 'Compatibility must cover broad meadow');

  const controller = new AdaptiveQualityController('automatic', 'high', {
    windowSize: 60,
    downgradeCooldownMs: 1000,
    upgradeCooldownMs: 2000,
  });

  let downgraded = false;
  for (let i = 0; i < 60; i++) {
    if (controller.recordFrame(28, 2000 + i * 28)) {
      downgraded = true;
    }
  }
  assert.equal(downgraded, true);
  assert.equal(controller.getActiveTier(), 'balanced');

  let upgradedTooEarly = false;
  for (let i = 0; i < 30; i++) {
    if (controller.recordFrame(6, 3800 + i * 16)) {
      upgradedTooEarly = true;
    }
  }
  assert.equal(upgradedTooEarly, false);

  let upgraded = false;
  for (let i = 0; i < 80; i++) {
    if (controller.recordFrame(6, 6500 + i * 16)) {
      upgraded = true;
    }
  }
  assert.equal(upgraded, true);
  assert.equal(controller.getActiveTier(), 'high');
});
