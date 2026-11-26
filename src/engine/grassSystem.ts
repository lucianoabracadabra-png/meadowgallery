import * as THREE from 'three';
import { mulberry32 } from '../core/math';
import { createGrassGeometryLodSet } from './grassGeometry';
import {
  createMeadowGrassMaterial,
  createSharedGrassUniforms,
  createTallPlumeMaterial,
  createWildflowerMaterial,
  MAX_EASEL_CLEARS,
  overlayModeToInt,
} from './grassMaterial';
import { GrassChunkManager } from './grassChunkManager';
import type {
  EaselPlacement,
  QualityParameters,
  VegetationDiagnosticsConfig,
  VegetationStats,
} from '../types/exhibition';

const MAX_PLUME_INSTANCES = 16000;
const MAX_FLOWER_INSTANCES = 9500;

export interface GrassSystem {
  group: THREE.Group;
  update: (
    elapsedSec: number,
    camera: THREE.Camera,
    quality: QualityParameters,
    placements: EaselPlacement[],
  ) => void;
  setDiagnostics: (diag: Partial<VegetationDiagnosticsConfig>) => void;
  getDiagnostics: () => VegetationDiagnosticsConfig;
  getStats: () => VegetationStats;
  setStressTestTargetBlades: (targetBlades: number | null) => void;
  dispose: () => void;
}

export const DEFAULT_VEGETATION_DIAGNOSTICS: VegetationDiagnosticsConfig = {
  showTerrain: true,
  showGrass: true,
  showGroundTextures: true,
  showLayerFine: true,
  showLayerMeadow: true,
  showLayerTall: true,
  showLayerFlowers: true,
  wireframe: false,
  showChunkBounds: false,
  overlayMode: 'none',
  densityMultiplier: 1.0,
  bladeHeightMultiplier: 1.0,
  bladeWidthMultiplier: 1.0,
  bladeCurvatureMultiplier: 1.0,
  colorVariation: 1.0,
  windStrength: 1.0,
  windSpeed: 1.0,
  drawDistanceOverride: null,
  lodScaleMultiplier: 1.0,
  hillAmplitudeMultiplier: 1.0,
  terrainFrequencyMultiplier: 1.0,
  terrainMaterialVariation: 1.0,
};

function createToroidalAccentGeo(
  baseGeo: THREE.BufferGeometry,
  maxCount: number,
  seed: number,
): THREE.InstancedBufferGeometry {
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = baseGeo.index;
  geo.attributes.position = baseGeo.attributes.position;
  geo.attributes.uv = baseGeo.attributes.uv;

  const rng = mulberry32(seed);
  const data = new Float32Array(maxCount * 4);
  for (let i = 0; i < maxCount; i++) {
    data[i * 4] = (rng() * 2 - 1) * 90;
    data[i * 4 + 1] = (rng() * 2 - 1) * 90;
    data[i * 4 + 2] = rng() * Math.PI * 2;
    data[i * 4 + 3] = rng();
  }
  geo.setAttribute('aBladeData', new THREE.InstancedBufferAttribute(data, 4));
  return geo;
}

export function createGrassSystem(
  terrainHeightMap: THREE.DataTexture,
  terrainBiomeMap: THREE.DataTexture,
): GrassSystem {
  const group = new THREE.Group();
  let diagnostics: VegetationDiagnosticsConfig = { ...DEFAULT_VEGETATION_DIAGNOSTICS };
  let lastLod0Segments = 5;

  let lodSet = createGrassGeometryLodSet(lastLod0Segments);
  const sharedUniforms = createSharedGrassUniforms(terrainHeightMap, terrainBiomeMap);

  const lodMaterials: [
    THREE.ShaderMaterial,
    THREE.ShaderMaterial,
    THREE.ShaderMaterial,
    THREE.ShaderMaterial,
  ] = [
    createMeadowGrassMaterial(sharedUniforms, 0),
    createMeadowGrassMaterial(sharedUniforms, 1),
    createMeadowGrassMaterial(sharedUniforms, 2),
    createMeadowGrassMaterial(sharedUniforms, 3),
  ];

  const chunkManager = new GrassChunkManager(lodSet, lodMaterials);
  group.add(chunkManager.group);

  // Layer D: Tall Grass & Backlit Feather Plumes (anchored in world-space wrapped grid around camera)
  const plumeMat = createTallPlumeMaterial(sharedUniforms);
  const plumeGeo = createToroidalAccentGeo(lodSet.plume, MAX_PLUME_INSTANCES, 9419);
  const plumeDataAttr = plumeGeo.getAttribute('aBladeData') as THREE.InstancedBufferAttribute;
  const plumeBaseCoords = new Float32Array(plumeDataAttr.array as Float32Array);
  const plumeMesh = new THREE.Mesh(plumeGeo, plumeMat);
  plumeMesh.frustumCulled = false;
  plumeMesh.renderOrder = 2;
  group.add(plumeMesh);

  // Layer E: Understated Meadow Wildflowers
  const flowerMat = createWildflowerMaterial(sharedUniforms);
  const flowerGeo = createToroidalAccentGeo(lodSet.wildflower, MAX_FLOWER_INSTANCES, 5309);
  const flowerDataAttr = flowerGeo.getAttribute('aBladeData') as THREE.InstancedBufferAttribute;
  const flowerBaseCoords = new Float32Array(flowerDataAttr.array as Float32Array);
  const flowerMesh = new THREE.Mesh(flowerGeo, flowerMat);
  flowerMesh.frustumCulled = false;
  flowerMesh.renderOrder = 2;
  group.add(flowerMesh);

  let lastAnchorX = 99999;
  let lastAnchorZ = 99999;

  // Snaps toroidal Layer D/E accent instances onto deterministic world-space grid cells when camera moves >18m
  // so individual stems/flowers stay pinned in world coordinates instead of sliding with the camera.
  const wrapAccentsToWorld = (
    attr: THREE.InstancedBufferAttribute,
    baseData: Float32Array,
    activeCount: number,
    anchorX: number,
    anchorZ: number,
    span: number,
  ) => {
    const arr = attr.array as Float32Array;
    const half = span * 0.5;
    for (let i = 0; i < activeCount; i++) {
      const off = i * 4;
      const bx = baseData[off];
      const bz = baseData[off + 1];
      let wx = ((bx - anchorX + half) % span);
      if (wx < 0) wx += span;
      wx += anchorX - half;
      let wz = ((bz - anchorZ + half) % span);
      if (wz < 0) wz += span;
      wz += anchorZ - half;
      arr[off] = wx;
      arr[off + 1] = wz;
    }
    attr.needsUpdate = true;
  };

  let latestStats: VegetationStats = chunkManager.getStats();

  return {
    group,
    update: (elapsedSec, camera, quality, placements) => {
      if (quality.bladeSegmentsLod0 !== lastLod0Segments) {
        const nextSet = createGrassGeometryLodSet(quality.bladeSegmentsLod0);
        lodSet.dispose();
        lodSet = nextSet;
        lastLod0Segments = quality.bladeSegmentsLod0;
        chunkManager.setLodGeometrySet(lodSet);
      }

      const camPos = camera.position;
      sharedUniforms.uTime.value = elapsedSec;
      sharedUniforms.uCameraPos.value.copy(camPos);
      sharedUniforms.uDrawDistance.value = diagnostics.drawDistanceOverride ?? quality.grassRadius;

      // Update easel foot clearing spots (nearest active easels within draw distance)
      let idx = 0;
      const maxClearDistSq = (sharedUniforms.uDrawDistance.value + 8) ** 2;
      for (let i = 0; i < placements.length && idx < MAX_EASEL_CLEARS; i++) {
        const p = placements[i];
        const dx = p.x - camPos.x;
        const dz = p.z - camPos.z;
        if (dx * dx + dz * dz < maxClearDistSq) {
          sharedUniforms.uEaselClears.value[idx].set(p.x, p.z, 1.05);
          idx++;
        }
      }
      for (let i = idx; i < MAX_EASEL_CLEARS; i++) {
        sharedUniforms.uEaselClears.value[i].set(99999, 99999, 0);
      }

      if (!diagnostics.showGrass) {
        chunkManager.group.visible = false;
        plumeMesh.visible = false;
        flowerMesh.visible = false;
        latestStats = {
          totalGeneratedBlades: 0,
          residentBlades: 0,
          visibleBlades: 0,
          submittedBlades: 0,
          visibleChunks: 0,
          totalChunksInRange: 0,
          lod0Chunks: 0,
          lod1Chunks: 0,
          lod2Chunks: 0,
          lod3Chunks: 0,
          vegetationDrawCalls: 0,
          vegetationTriangles: 0,
          chunkPrepMs: 0,
        };
        return;
      }

      chunkManager.group.visible = diagnostics.showLayerFine || diagnostics.showLayerMeadow;
      const chunkStats = chunkManager.update(
        camera,
        quality,
        diagnostics.densityMultiplier,
        diagnostics.lodScaleMultiplier,
        diagnostics.drawDistanceOverride,
      );

      // Update world-anchored plumes & flowers only when camera crosses 18m threshold
      const plumeCount = Math.min(
        MAX_PLUME_INSTANCES,
        Math.round(quality.plumeCount * Math.min(1.5, diagnostics.densityMultiplier)),
      );
      const flowerCount = Math.min(
        MAX_FLOWER_INSTANCES,
        Math.round(quality.wildflowerCount * Math.min(1.5, diagnostics.densityMultiplier)),
      );

      const anchorX = Math.round(camPos.x / 18) * 18;
      const anchorZ = Math.round(camPos.z / 18) * 18;
      if (anchorX !== lastAnchorX || anchorZ !== lastAnchorZ) {
        lastAnchorX = anchorX;
        lastAnchorZ = anchorZ;
        wrapAccentsToWorld(plumeDataAttr, plumeBaseCoords, MAX_PLUME_INSTANCES, anchorX, anchorZ, 180);
        wrapAccentsToWorld(flowerDataAttr, flowerBaseCoords, MAX_FLOWER_INSTANCES, anchorX, anchorZ, 140);
      }

      plumeMesh.visible = diagnostics.showLayerTall;
      plumeGeo.instanceCount = diagnostics.showLayerTall ? plumeCount : 0;

      flowerMesh.visible = diagnostics.showLayerFlowers;
      flowerGeo.instanceCount = diagnostics.showLayerFlowers ? flowerCount : 0;

      const accentDrawCalls =
        (plumeMesh.visible && plumeGeo.instanceCount > 0 ? 1 : 0) +
        (flowerMesh.visible && flowerGeo.instanceCount > 0 ? 1 : 0);
      const accentTris =
        (plumeMesh.visible ? plumeGeo.instanceCount * 12 : 0) +
        (flowerMesh.visible ? flowerGeo.instanceCount * 6 : 0);

      latestStats = {
        ...chunkStats,
        submittedBlades:
          chunkStats.submittedBlades +
          (plumeMesh.visible ? plumeGeo.instanceCount : 0) +
          (flowerMesh.visible ? flowerGeo.instanceCount : 0),
        vegetationDrawCalls: chunkStats.vegetationDrawCalls + accentDrawCalls,
        vegetationTriangles: chunkStats.vegetationTriangles + accentTris,
      };
    },

    setDiagnostics: (patch) => {
      diagnostics = { ...diagnostics, ...patch };
      sharedUniforms.uBladeHeightMult.value = diagnostics.bladeHeightMultiplier;
      sharedUniforms.uBladeWidthMult.value = diagnostics.bladeWidthMultiplier;
      sharedUniforms.uCurvatureMult.value = diagnostics.bladeCurvatureMultiplier;
      sharedUniforms.uColorVariation.value = diagnostics.colorVariation;
      sharedUniforms.uWindStrength.value = diagnostics.windStrength;
      sharedUniforms.uWindSpeed.value = diagnostics.windSpeed;
      sharedUniforms.uShowLayerFine.value = diagnostics.showLayerFine ? 1.0 : 0.0;
      sharedUniforms.uShowLayerMeadow.value = diagnostics.showLayerMeadow ? 1.0 : 0.0;
      sharedUniforms.uDiagOverlay.value = overlayModeToInt(diagnostics.overlayMode);

      chunkManager.setWireframe(diagnostics.wireframe);
      chunkManager.setShowChunkBounds(diagnostics.showChunkBounds);
      plumeMat.wireframe = diagnostics.wireframe;
      flowerMat.wireframe = diagnostics.wireframe;
    },

    getDiagnostics: () => ({ ...diagnostics }),

    getStats: () => latestStats,

    setStressTestTargetBlades: (targetBlades) => {
      chunkManager.setStressTestTargetBlades(targetBlades);
    },

    dispose: () => {
      chunkManager.dispose();
      lodSet.dispose();
      for (const m of lodMaterials) m.dispose();
      plumeGeo.dispose();
      plumeMat.dispose();
      flowerGeo.dispose();
      flowerMat.dispose();
    },
  };
}
