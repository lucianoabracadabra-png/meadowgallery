import * as THREE from 'three';
import { clamp } from '../core/math';
import {
  encodeTerrainHeight16Bit,
} from '../core/grassDistribution';
import {
  groundHeightAt,
  meadowBiomeAt,
  terrainSlopeAt,
  type TerrainSculptParams,
} from '../core/terrainMath';
import {
  TERRAIN_DATA_EXTENT,
  TERRAIN_MAX_H,
  TERRAIN_MIN_H,
} from './terrainConfig';
import type { ProceduralTextureSuite } from './proceduralTextures';
import type { TreeCanopySpec } from './treeSystem';
import type { DiagnosticsOverlayMode } from '../types/exhibition';

export { TERRAIN_DATA_EXTENT, TERRAIN_MAX_H, TERRAIN_MIN_H };

export interface TerrainSystem {
  group: THREE.Group;
  terrainHeightMap: THREE.DataTexture;
  terrainBiomeMap: THREE.DataTexture;
  setDiagnostics: (opts: {
    visible?: boolean;
    showGroundTextures?: boolean;
    wireframe?: boolean;
    overlayMode?: DiagnosticsOverlayMode;
    materialVariation?: number;
    hillAmplitudeMultiplier?: number;
    terrainFrequencyMultiplier?: number;
  }) => void;
  dispose: () => void;
}

function overlayModeToInt(mode: DiagnosticsOverlayMode): number {
  switch (mode) {
    case 'lod':
      return 1;
    case 'density':
      return 2;
    case 'moisture':
      return 3;
    case 'elevation':
      return 4;
    case 'slope':
      return 5;
    case 'wind':
      return 6;
    case 'chunks':
      return 7;
    default:
      return 0;
  }
}

function fillTerrainTextures(
  heightData: Uint8Array,
  biomeData: Uint8Array,
  size: number,
  canopies: TreeCanopySpec[],
  sculpt: TerrainSculptParams,
): void {
  for (let iy = 0; iy < size; iy++) {
    const v = iy / (size - 1);
    const z = (v - 0.5) * TERRAIN_DATA_EXTENT;
    for (let ix = 0; ix < size; ix++) {
      const u = ix / (size - 1);
      const x = (u - 0.5) * TERRAIN_DATA_EXTENT;

      const h = groundHeightAt(x, z, sculpt);
      const [r, g] = encodeTerrainHeight16Bit(h);

      const biome = meadowBiomeAt(x, z, sculpt);
      const slope = terrainSlopeAt(x, z, sculpt);

      // Compute soft dappled canopy shade from nearby trees
      let canopyShade = 0;
      for (let t = 0; t < canopies.length; t++) {
        const c = canopies[t];
        const dx = x - c.x;
        const dz = z - c.z;
        const maxR = c.crownRadius * 1.45;
        if (Math.abs(dx) > maxR || Math.abs(dz) > maxR) continue;
        const dist = Math.hypot(dx, dz);
        if (dist < maxR) {
          const falloff = 1 - dist / maxR;
          canopyShade = Math.max(canopyShade, falloff * falloff * 0.92);
        }
      }

      const idx = (iy * size + ix) * 4;
      heightData[idx] = r;
      heightData[idx + 1] = g;
      heightData[idx + 2] = Math.round(clamp(biome.lushness, 0, 1) * 255);
      heightData[idx + 3] = Math.round(clamp(biome.tallPatch, 0, 1) * 255);

      biomeData[idx] = Math.round(clamp(biome.dryness, 0, 1) * 255);
      biomeData[idx + 1] = Math.round(clamp(biome.soilExposure, 0, 1) * 255);
      biomeData[idx + 2] = Math.round(clamp(canopyShade, 0, 1) * 255);
      biomeData[idx + 3] = Math.round(clamp(slope / 0.6, 0, 1) * 255);
    }
  }
}

export function createTerrainSystem(
  textures: ProceduralTextureSuite,
  canopies: TreeCanopySpec[],
): TerrainSystem {
  const group = new THREE.Group();
  const TEX_SIZE = 768;
  const heightData = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const biomeData = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);

  let currentSculpt: TerrainSculptParams = {
    hillAmplitudeMultiplier: 1.0,
    terrainFrequencyMultiplier: 1.0,
  };

  fillTerrainTextures(heightData, biomeData, TEX_SIZE, canopies, currentSculpt);

  const terrainHeightMap = new THREE.DataTexture(heightData, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat);
  terrainHeightMap.magFilter = THREE.LinearFilter;
  terrainHeightMap.minFilter = THREE.LinearFilter;
  terrainHeightMap.wrapS = THREE.ClampToEdgeWrapping;
  terrainHeightMap.wrapT = THREE.ClampToEdgeWrapping;
  terrainHeightMap.needsUpdate = true;

  const terrainBiomeMap = new THREE.DataTexture(biomeData, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat);
  terrainBiomeMap.magFilter = THREE.LinearFilter;
  terrainBiomeMap.minFilter = THREE.LinearFilter;
  terrainBiomeMap.wrapS = THREE.ClampToEdgeWrapping;
  terrainBiomeMap.wrapT = THREE.ClampToEdgeWrapping;
  terrainBiomeMap.needsUpdate = true;

  // Inner rolling meadow terrain mesh (540 x 540m, 220x220 segments ≈ 2.45m spacing)
  const innerGeo = new THREE.PlaneGeometry(540, 540, 220, 220);
  innerGeo.rotateX(-Math.PI / 2);

  // Outer rolling horizon countryside (254m to 980m)
  const outerGeo = new THREE.RingGeometry(254, 980, 96, 14);
  outerGeo.rotateX(-Math.PI / 2);

  const sculptMeshes = (sculpt: TerrainSculptParams) => {
    const pos = innerGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, groundHeightAt(x, z, sculpt));
    }
    pos.needsUpdate = true;
    innerGeo.computeVertexNormals();
    innerGeo.computeBoundingSphere();

    const outerPos = outerGeo.attributes.position;
    for (let i = 0; i < outerPos.count; i++) {
      const x = outerPos.getX(i);
      const z = outerPos.getZ(i);
      const dist = Math.hypot(x, z);
      // Seamless match at inner boundary (254-275m), transitioning into soft rolling distant hills
      const baseH = groundHeightAt(x, z, sculpt);
      const outerSwell =
        (Math.sin(x * 0.0085 + z * 0.005) * 4.5 +
          Math.cos(x * 0.005 - z * 0.009) * 3.8 +
          4.2) *
        sculpt.hillAmplitudeMultiplier;
      const t = clamp((dist - 255) / 140, 0, 1);
      const smoothT = t * t * (3 - 2 * t);
      outerPos.setY(i, baseH * (1 - smoothT) + outerSwell * smoothT - 0.12);
    }
    outerPos.needsUpdate = true;
    outerGeo.computeVertexNormals();
  };

  sculptMeshes(currentSculpt);

  const sharedUniforms = {
    uHeightMap: { value: terrainHeightMap },
    uBiomeMap: { value: terrainBiomeMap },
    uDryMap: { value: textures.meadowGroundDryMap },
    uTerrainExtent: { value: TERRAIN_DATA_EXTENT },
    uTerrainMinH: { value: TERRAIN_MIN_H },
    uTerrainMaxH: { value: TERRAIN_MAX_H },
    uShowTextures: { value: 1.0 },
    uDiagOverlay: { value: 0 },
    uMatVariation: { value: 1.0 },
  };

  const innerMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.meadowGroundMap,
    normalMap: textures.meadowGroundNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.22,
  });

  innerMat.onBeforeCompile = (shader) => {
    shader.uniforms.uHeightMap = sharedUniforms.uHeightMap;
    shader.uniforms.uBiomeMap = sharedUniforms.uBiomeMap;
    shader.uniforms.uDryMap = sharedUniforms.uDryMap;
    shader.uniforms.uTerrainExtent = sharedUniforms.uTerrainExtent;
    shader.uniforms.uTerrainMinH = sharedUniforms.uTerrainMinH;
    shader.uniforms.uTerrainMaxH = sharedUniforms.uTerrainMaxH;
    shader.uniforms.uShowTextures = sharedUniforms.uShowTextures;
    shader.uniforms.uDiagOverlay = sharedUniforms.uDiagOverlay;
    shader.uniforms.uMatVariation = sharedUniforms.uMatVariation;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vTerrainWorldPos;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform sampler2D uHeightMap;
         uniform sampler2D uBiomeMap;
         uniform sampler2D uDryMap;
         uniform float uTerrainExtent;
         uniform float uTerrainMinH;
         uniform float uTerrainMaxH;
         uniform float uShowTextures;
         uniform int uDiagOverlay;
         uniform float uMatVariation;
         varying vec3 vTerrainWorldPos;

         float tHash2(vec2 p) {
           p = fract(p * vec2(127.1, 311.7));
           p += dot(p, p + 34.53);
           return fract(p.x * p.y);
         }

         float tNoise2(vec2 p) {
           vec2 i = floor(p);
           vec2 f = fract(p);
           f = f * f * (3.0 - 2.0 * f);
           return mix(
             mix(tHash2(i), tHash2(i + vec2(1.0, 0.0)), f.x),
             mix(tHash2(i + vec2(0.0, 1.0)), tHash2(i + vec2(1.0, 1.0)), f.x),
             f.y
           );
         }

         // Two-layer rotated stochastic texture bombing to eliminate grid tiling
         vec3 sampleStochasticTex(sampler2D tex, vec2 worldXZ, float scale) {
           vec2 uvA = worldXZ * scale;
           float cellAngle = tNoise2(floor(uvA * 0.5)) * 6.28318;
           float cs = cos(cellAngle);
           float sn = sin(cellAngle);
           vec2 uvB = mat2(cs, -sn, sn, cs) * (worldXZ * scale * 0.77) + vec2(0.37, 0.61);
           float blendW = tNoise2(worldXZ * scale * 0.42);
           return mix(texture2D(tex, uvA).rgb, texture2D(tex, uvB).rgb, smoothstep(0.25, 0.75, blendW));
         }`,
      )
      .replace(
        '#include <map_fragment>',
        `vec2 tUv = clamp(vTerrainWorldPos.xz / uTerrainExtent + 0.5, 0.001, 0.999);
         vec4 hSample = texture2D(uHeightMap, tUv);
         vec4 bSample = texture2D(uBiomeMap, tUv);

         float lush = hSample.b;
         float tall = hSample.a;
         float dryness = bSample.r;
         float soilExp = bSample.g;
         float canopyShade = bSample.b;
         float slopeN = bSample.a;

         if (uShowTextures > 0.5) {
           // Multi-scale stochastic ground turf + dry straw/soil blend (1m and 3.5m physical scales)
           vec3 fineTurf = sampleStochasticTex(map, vTerrainWorldPos.xz, 0.34);
           vec3 broadTurf = sampleStochasticTex(map, vTerrainWorldPos.xz, 0.095);
           vec3 drySoilTex = sampleStochasticTex(uDryMap, vTerrainWorldPos.xz, 0.28);

           vec3 baseGround = mix(fineTurf, broadTurf, 0.42);
           float dryMix = clamp(dryness * 0.52 + soilExp * 0.48 + canopyShade * 0.35, 0.0, 0.88);
           baseGround = mix(baseGround, drySoilTex, dryMix * uMatVariation);

           // Ecological meadow color harmony synced to grass blade root/mid palette
           vec3 valleyLush = vec3(0.18, 0.29, 0.080);
           vec3 warmOlive = vec3(0.28, 0.35, 0.115);
           vec3 hillDryTint = vec3(0.39, 0.39, 0.165);
           vec3 humusShade = vec3(0.13, 0.16, 0.068);

           vec3 ecoTint = mix(warmOlive, valleyLush, clamp(lush * 1.15, 0.0, 1.0));
           ecoTint = mix(ecoTint, hillDryTint, smoothstep(0.38, 0.85, dryness) * 0.55 * uMatVariation);
           ecoTint = mix(ecoTint, humusShade, canopyShade * 0.68);

           // Macro cloud/meadow mottled tone breaks up horizon homogeneity
           float macroMottle = tNoise2(vTerrainWorldPos.xz * 0.028) * 0.55 + tNoise2(vTerrainWorldPos.xz * 0.088) * 0.45;
           baseGround *= mix(0.80, 1.16, macroMottle);

           diffuseColor.rgb *= mix(baseGround, baseGround * ecoTint * 1.95, 0.68);
         } else {
           diffuseColor.rgb = vec3(0.46, 0.49, 0.44);
         }

         // Diagnostic visualization overlays
         if (uDiagOverlay == 3) {
           diffuseColor.rgb = mix(vec3(0.65, 0.52, 0.22), vec3(0.12, 0.58, 0.26), lush);
         } else if (uDiagOverlay == 4) {
           float normH = (hSample.r * 255.0 * 256.0 + hSample.g * 255.0) / 65535.0;
           diffuseColor.rgb = mix(vec3(0.16, 0.32, 0.58), vec3(0.85, 0.42, 0.18), normH);
         } else if (uDiagOverlay == 5) {
           diffuseColor.rgb = mix(vec3(0.18, 0.62, 0.28), vec3(0.85, 0.18, 0.18), slopeN);
         } else if (uDiagOverlay == 2) {
           float estDensity = clamp(0.45 + lush * 0.45 - canopyShade * 0.45 - slopeN * 0.25 + tall * 0.15, 0.0, 1.0);
           diffuseColor.rgb = mix(vec3(0.15, 0.18, 0.32), vec3(0.24, 0.82, 0.32), estDensity);
         } else if (uDiagOverlay == 7) {
           vec2 cCoord = floor(vTerrainWorldPos.xz / 24.0);
           float checker = mod(cCoord.x + cCoord.y, 2.0);
           vec2 cFrac = abs(fract(vTerrainWorldPos.xz / 24.0) - 0.5);
           float border = step(0.48, max(cFrac.x, cFrac.y));
           diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.22, 0.32, 0.20), vec3(0.32, 0.42, 0.28), checker), 0.35);
           diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95, 0.85, 0.25), border * 0.8);
         }`,
      );
  };

  const innerMesh = new THREE.Mesh(innerGeo, innerMat);
  innerMesh.receiveShadow = true;
  innerMesh.castShadow = false;
  group.add(innerMesh);

  const outerMat = new THREE.MeshStandardMaterial({
    color: '#526427',
    map: textures.meadowGroundMap,
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.15,
  });
  const outerMesh = new THREE.Mesh(outerGeo, outerMat);
  outerMesh.receiveShadow = false;
  outerMesh.castShadow = false;
  group.add(outerMesh);

  return {
    group,
    terrainHeightMap,
    terrainBiomeMap,
    setDiagnostics: (opts) => {
      if (opts.visible !== undefined) group.visible = opts.visible;
      if (opts.showGroundTextures !== undefined) {
        sharedUniforms.uShowTextures.value = opts.showGroundTextures ? 1.0 : 0.0;
      }
      if (opts.wireframe !== undefined) {
        innerMat.wireframe = opts.wireframe;
        outerMat.wireframe = opts.wireframe;
      }
      if (opts.overlayMode !== undefined) {
        sharedUniforms.uDiagOverlay.value = overlayModeToInt(opts.overlayMode);
      }
      if (opts.materialVariation !== undefined) {
        sharedUniforms.uMatVariation.value = opts.materialVariation;
      }
      if (
        opts.hillAmplitudeMultiplier !== undefined ||
        opts.terrainFrequencyMultiplier !== undefined
      ) {
        const nextAmp = opts.hillAmplitudeMultiplier ?? currentSculpt.hillAmplitudeMultiplier;
        const nextFreq = opts.terrainFrequencyMultiplier ?? currentSculpt.terrainFrequencyMultiplier;
        if (
          Math.abs(nextAmp - currentSculpt.hillAmplitudeMultiplier) > 0.001 ||
          Math.abs(nextFreq - currentSculpt.terrainFrequencyMultiplier) > 0.001
        ) {
          currentSculpt = {
            hillAmplitudeMultiplier: nextAmp,
            terrainFrequencyMultiplier: nextFreq,
          };
          sculptMeshes(currentSculpt);
          fillTerrainTextures(heightData, biomeData, TEX_SIZE, canopies, currentSculpt);
          terrainHeightMap.needsUpdate = true;
          terrainBiomeMap.needsUpdate = true;
        }
      }
    },
    dispose: () => {
      innerGeo.dispose();
      innerMat.dispose();
      outerGeo.dispose();
      outerMat.dispose();
      terrainHeightMap.dispose();
      terrainBiomeMap.dispose();
    },
  };
}
