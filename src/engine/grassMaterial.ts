import * as THREE from 'three';
import { GRASS_WIND_GLSL } from './grassWind';
import { HORIZON_COLOR, SUN_DIRECTION } from './skyAndAtmosphere';
import { TERRAIN_DATA_EXTENT, TERRAIN_MAX_H, TERRAIN_MIN_H } from './terrainConfig';
import type { DiagnosticsOverlayMode } from '../types/exhibition';

export const MAX_EASEL_CLEARS = 18;

export interface GrassMaterialUniforms {
  uTime: { value: number };
  uCameraPos: { value: THREE.Vector3 };
  uSunDir: { value: THREE.Vector3 };
  uHorizonColor: { value: THREE.Color };
  uFogDensity: { value: number };
  uTerrainMap: { value: THREE.DataTexture };
  uBiomeMap: { value: THREE.DataTexture };
  uTerrainExtent: { value: number };
  uTerrainMinH: { value: number };
  uTerrainMaxH: { value: number };
  uEaselClears: { value: THREE.Vector3[] };
  uDrawDistance: { value: number };
  uBladeHeightMult: { value: number };
  uBladeWidthMult: { value: number };
  uCurvatureMult: { value: number };
  uColorVariation: { value: number };
  uWindStrength: { value: number };
  uWindSpeed: { value: number };
  uShowLayerFine: { value: number };
  uShowLayerMeadow: { value: number };
  uDiagOverlay: { value: number };
}

export function createSharedGrassUniforms(
  terrainHeightMap: THREE.DataTexture,
  terrainBiomeMap: THREE.DataTexture,
): GrassMaterialUniforms {
  const clears: THREE.Vector3[] = [];
  for (let i = 0; i < MAX_EASEL_CLEARS; i++) {
    clears.push(new THREE.Vector3(99999, 99999, 0));
  }

  return {
    uTime: { value: 0 },
    uCameraPos: { value: new THREE.Vector3() },
    uSunDir: { value: SUN_DIRECTION.clone() },
    uHorizonColor: { value: HORIZON_COLOR.clone() },
    uFogDensity: { value: 0.0028 },
    uTerrainMap: { value: terrainHeightMap },
    uBiomeMap: { value: terrainBiomeMap },
    uTerrainExtent: { value: TERRAIN_DATA_EXTENT },
    uTerrainMinH: { value: TERRAIN_MIN_H },
    uTerrainMaxH: { value: TERRAIN_MAX_H },
    uEaselClears: { value: clears },
    uDrawDistance: { value: 135 },
    uBladeHeightMult: { value: 1.0 },
    uBladeWidthMult: { value: 1.0 },
    uCurvatureMult: { value: 1.0 },
    uColorVariation: { value: 1.0 },
    uWindStrength: { value: 1.0 },
    uWindSpeed: { value: 1.0 },
    uShowLayerFine: { value: 1.0 },
    uShowLayerMeadow: { value: 1.0 },
    uDiagOverlay: { value: 0 },
  };
}

export function overlayModeToInt(mode: DiagnosticsOverlayMode): number {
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

const TERRAIN_DECODE_GLSL = /* glsl */ `
  uniform sampler2D uTerrainMap;
  uniform sampler2D uBiomeMap;
  uniform float uTerrainExtent;
  uniform float uTerrainMinH;
  uniform float uTerrainMaxH;

  vec2 terrainUV(vec2 worldXZ) {
    return clamp(worldXZ / uTerrainExtent + 0.5, 0.001, 0.999);
  }

  float decodeHeight(vec4 tData) {
    float normH = (tData.r * 255.0 * 256.0 + tData.g * 255.0) / 65535.0;
    return mix(uTerrainMinH, uTerrainMaxH, normH);
  }
`;

export function createMeadowGrassMaterial(
  sharedUniforms: GrassMaterialUniforms,
  lodIndex: 0 | 1 | 2 | 3,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...sharedUniforms,
      uLodIndex: { value: lodIndex },
      uLodBlendStart: { value: lodIndex === 0 ? 10 : lodIndex === 1 ? 24 : lodIndex === 2 ? 52 : 105 },
      uLodBlendEnd: { value: lodIndex === 0 ? 15 : lodIndex === 1 ? 33 : lodIndex === 2 ? 70 : 140 },
    },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec4 aBladeData; // [localX, localZ, yaw, seed]

      uniform float uTime;
      uniform vec3 uCameraPos;
      uniform vec3 uSunDir;
      uniform vec3 uEaselClears[${MAX_EASEL_CLEARS}];
      uniform float uDrawDistance;
      uniform float uBladeHeightMult;
      uniform float uBladeWidthMult;
      uniform float uCurvatureMult;
      uniform float uShowLayerFine;
      uniform float uShowLayerMeadow;
      uniform float uLodIndex;
      uniform float uLodBlendStart;
      uniform float uLodBlendEnd;

      varying float vHeightT;
      varying float vSide;
      varying float vSeed;
      varying float vLush;
      varying float vDry;
      varying float vCanopyShade;
      varying float vVisible;
      varying float vDist;
      varying float vWindGust;
      varying float vSpecies;
      varying vec2 vChunkOrigin;
      varying vec3 vBladeNormal;
      varying vec3 vWorldPos;

      ${TERRAIN_DECODE_GLSL}
      ${GRASS_WIND_GLSL}

      float hash1(float n) {
        return fract(sin(n * 127.1 + 31.7) * 43758.5453123);
      }

      void main() {
        vec2 chunkOrigin = vec2(modelMatrix[3][0], modelMatrix[3][2]);
        vec2 worldXZ = chunkOrigin + aBladeData.xy;
        float yaw = aBladeData.z;
        float seed = aBladeData.w;
        float seed2 = hash1(seed * 41.3 + worldXZ.x * 0.13);
        float seed3 = hash1(seed * 93.7 - worldXZ.y * 0.17);

        // Layer B (fine understory 0..0.42) vs Layer C (meadow grass 0.42..0.92) vs taller tuft (0.92..1.0)
        float isMeadowLayer = step(0.42, seed);
        float layerMask = mix(uShowLayerFine, uShowLayerMeadow, isMeadowLayer);

        vec2 tUv = terrainUV(worldXZ);
        vec4 tData = texture2D(uTerrainMap, tUv);
        vec4 bData = texture2D(uBiomeMap, tUv);

        float groundY = decodeHeight(tData);
        float lush = tData.b;
        float tallPatch = tData.a;
        float dryness = bData.r;
        float canopyShade = bData.b;
        float slopeN = bData.a;

        float dist = length(worldXZ - uCameraPos.xz);

        // Smooth stochastic distance fade so LOD transitions never form hard rings
        float distLimit = max(25.0, uDrawDistance);
        float farFade = 1.0 - smoothstep(distLimit * 0.72, distLimit * 0.98, dist);
        // Thin out shorter understory blades gradually into LOD 2-3 to preserve silhouette density cheaply
        float understoryKeep = mix(1.0 - smoothstep(14.0, 38.0, dist) * 0.85, 1.0, isMeadowLayer);
        float stochasticKeep = step(seed2 * 0.35, understoryKeep);

        // Subtle easel foot pressing without bald circles
        float easelPress = 1.0;
        for (int i = 0; i < ${MAX_EASEL_CLEARS}; i++) {
          vec3 ec = uEaselClears[i];
          if (ec.z > 0.01) {
            float ed = length(worldXZ - ec.xy);
            float press = smoothstep(0.18, ec.z * 0.78, ed);
            easelPress = min(easelPress, 0.32 + 0.68 * press);
          }
        }

        // Physical blade dimensions:
        // Fine understory: 11-22cm tall, 1.15-1.7cm wide
        // Common meadow: 24-47cm tall, 1.55-2.4cm wide
        // Taller patch clusters: up to 68cm
        float baseH = mix(0.11 + seed2 * 0.11, 0.24 + seed2 * 0.23, isMeadowLayer);
        baseH += tallPatch * (0.10 + seed3 * 0.16) * isMeadowLayer;
        // Shorter under dense tree canopies and on exposed dry hilltops, fuller in lush valleys
        baseH *= mix(0.86, 1.16, lush) * (1.0 - canopyShade * 0.36) * (1.0 - slopeN * 0.16);
        baseH *= uBladeHeightMult * easelPress * farFade * layerMask * stochasticKeep;

        float baseW = mix(0.0115 + seed3 * 0.0055, 0.0155 + seed3 * 0.0085, isMeadowLayer);
        baseW *= uBladeWidthMult;

        // Coverage preservation: gently compensate blade width at mid/far distances as density decreases
        float coverageBoost = 1.0 + smoothstep(6.0, 48.0, dist) * 1.65 + smoothstep(48.0, 125.0, dist) * 1.55;
        baseW *= coverageBoost;

        float uSide = position.x; // [-1, 0, +1]
        float t = position.y;     // [0..1]
        float ribFold = position.z;

        // Crossed cluster card rotation for LOD 3
        float cardAngle = yaw + (ribFold > 1.5 ? 1.5707963 : 0.0);
        float cs = cos(cardAngle);
        float sn = sin(cardAngle);

        // Quadratic Bézier spine reconstruction in local blade space
        float lean = (0.14 + seed3 * 0.26 + (1.0 - isMeadowLayer) * 0.06) * uCurvatureMult;
        float droop = lean * (0.65 + tallPatch * 0.45);
        vec2 p0 = vec2(0.0, 0.0);
        vec2 p1 = vec2(lean * 0.42 * baseH, baseH * 0.56);
        vec2 p2 = vec2((lean + droop) * baseH, baseH * (1.0 - min(0.32, droop * 0.36)));

        float omt = 1.0 - t;
        vec2 spine = omt * omt * p0 + 2.0 * omt * t * p1 + t * t * p2;
        vec2 tangent2D = 2.0 * omt * (p1 - p0) + 2.0 * t * (p2 - p1);
        vec2 curveNormal2D = normalize(vec2(-tangent2D.y, tangent2D.x) + vec2(0.0, 0.001));

        // Width taper with subtle organic swell near lower third and crisp pointed tip
        float widthProfile = (1.0 - pow(t, 1.38)) * (0.85 + 0.25 * sin(t * 2.5));
        float halfW = baseW * widthProfile;

        // Subtle longitudinal blade twist
        float twist = (seed2 - 0.5) * 0.55 * t;
        vec3 bladeRightLocal = vec3(cos(twist), 0.0, sin(twist));
        vec3 spineLocal = vec3(0.0, spine.y, spine.x);
        // V-fold center rib depth for realistic self-shading and crisp ridge highlights
        float foldDepth = (ribFold < 1.5 ? ribFold : 0.0) * halfW * 0.38;

        vec3 localPos = spineLocal + bladeRightLocal * (uSide * halfW) + vec3(0.0, 0.0, foldDepth);

        // Rotate into world XZ orientation
        vec3 rotPos = vec3(
          localPos.x * cs + localPos.z * sn,
          localPos.y,
          -localPos.x * sn + localPos.z * cs
        );

        // 3-scale coherent GPU wind field
        float stiffness = mix(0.75, 1.25, isMeadowLayer) * (0.85 + seed2 * 0.35);
        vec3 windSample = evalGrassWind(worldXZ, uTime, seed, t, stiffness);
        float pushLen = length(windSample.xy);
        rotPos.x += windSample.x * baseH * 1.45;
        rotPos.z += windSample.y * baseH * 1.45;
        // Arc-length conservation: blade tips arc downward gently as they bend
        rotPos.y -= min(rotPos.y * 0.42, pushLen * pushLen * baseH * 0.55);

        vec3 worldPos = vec3(worldXZ.x + rotPos.x, groundY + rotPos.y, worldXZ.y + rotPos.z);

        // Grazing-angle view-space widening (Ghost of Tsushima / SimonDev): prevents edge-on flicker
        vec3 bladeRightWorld = normalize(vec3(
          bladeRightLocal.x * cs + bladeRightLocal.z * sn,
          0.0,
          -bladeRightLocal.x * sn + bladeRightLocal.z * cs
        ));
        vec3 toCam = normalize(uCameraPos - worldPos);
        float edgeDot = dot(bladeRightWorld.xz, toCam.xz);
        float edgeViewFactor = 1.0 - abs(edgeDot);
        float widenAmt = smoothstep(0.55, 0.98, edgeViewFactor) * (1.0 - t * 0.7) * halfW * 0.85;
        vec3 screenSide = normalize(cross(vec3(0.0, 1.0, 0.0), toCam) + vec3(0.001, 0.0, 0.0));
        worldPos += screenSide * uSide * widenAmt;

        // Reconstruct rotated curved normal + subtle V-fold lateral tilt for rich normal-based shading
        vec3 baseNormLocal = normalize(vec3(uSide * 0.38, curveNormal2D.y, curveNormal2D.x));
        vec3 worldNorm = normalize(vec3(
          baseNormLocal.x * cs + baseNormLocal.z * sn,
          baseNormLocal.y,
          -baseNormLocal.x * sn + baseNormLocal.z * cs
        ));

        vHeightT = t;
        vSide = uSide;
        vSeed = seed;
        vLush = lush;
        vDry = dryness;
        vCanopyShade = canopyShade;
        vVisible = step(0.025, baseH);
        vDist = dist;
        vWindGust = windSample.z;
        vSpecies = seed3;
        vChunkOrigin = chunkOrigin;
        vBladeNormal = worldNorm;
        vWorldPos = worldPos;

        // Subtle easel shadow projection onto surrounding grass along -uSunDir.xz
        vec2 shadowOff = -normalize(uSunDir.xz) * 0.95;
        for (int i = 0; i < ${MAX_EASEL_CLEARS}; i++) {
          vec3 ec = uEaselClears[i];
          if (ec.z > 0.01) {
            float sd = length(worldXZ - (ec.xy + shadowOff));
            vCanopyShade = max(vCanopyShade, (1.0 - smoothstep(0.25, 1.15, sd)) * 0.55);
          }
        }

        if (baseH < 0.025) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        } else {
          gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
        }
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uCameraPos;
      uniform vec3 uSunDir;
      uniform vec3 uHorizonColor;
      uniform float uFogDensity;
      uniform float uColorVariation;
      uniform float uLodIndex;
      uniform int uDiagOverlay;

      varying float vHeightT;
      varying float vSide;
      varying float vSeed;
      varying float vLush;
      varying float vDry;
      varying float vCanopyShade;
      varying float vVisible;
      varying float vDist;
      varying float vWindGust;
      varying float vSpecies;
      varying vec2 vChunkOrigin;
      varying vec3 vBladeNormal;
      varying vec3 vWorldPos;

      void main() {
        if (vVisible < 0.5) discard;

        // Natural temperate countryside meadow palette (no neon greens)
        vec3 rootCol = mix(vec3(0.14, 0.20, 0.060), vec3(0.17, 0.22, 0.072), vDry);
        vec3 lushMid = vec3(0.23, 0.35, 0.092);
        vec3 oliveMid = vec3(0.30, 0.37, 0.120);
        vec3 dryMid = vec3(0.40, 0.39, 0.165);

        vec3 freshTip = vec3(0.37, 0.48, 0.145);
        vec3 goldenTip = vec3(0.49, 0.50, 0.195);
        vec3 dryStrawTip = vec3(0.58, 0.53, 0.28);

        float varMix = uColorVariation;
        vec3 midCol = mix(oliveMid, lushMid, clamp(vLush * 1.1, 0.0, 1.0));
        midCol = mix(midCol, dryMid, smoothstep(0.35, 0.85, vDry) * 0.55 * varMix);

        vec3 tipCol = mix(goldenTip, freshTip, clamp(vLush * 0.65 + (1.0 - vDry) * 0.35, 0.0, 1.0));
        // Occasional sun-cured straw blades woven organically through the field
        float strawSelect = smoothstep(0.76, 0.96, vSpecies * 0.65 + vDry * 0.45) * varMix;
        tipCol = mix(tipCol, dryStrawTip, strawSelect * 0.78);
        midCol = mix(midCol, dryStrawTip * 0.78, strawSelect * 0.52);

        vec3 albedo = mix(rootCol, midCol, smoothstep(0.0, 0.46, vHeightT));
        albedo = mix(albedo, tipCol, smoothstep(0.38, 1.0, vHeightT));

        // Subtle midrib darkening / edge lightness for close-up leaf legibility
        float ribShade = mix(0.95, 1.05, abs(vSide));
        albedo *= ribShade;

        // Two-sided normal lighting + wrapped diffuse so back-facing blades stay sunlit and never turn black
        vec3 sunDir = normalize(uSunDir);
        vec3 viewDir = normalize(uCameraPos - vWorldPos);
        vec3 n = normalize(vBladeNormal);
        if (!gl_FrontFacing) n = -n;

        float ndl = dot(n, sunDir);
        float wrappedDiffuse = clamp((ndl + 0.72) / 1.72, 0.0, 1.0);
        float skyHemisphere = 0.58 + 0.42 * clamp(n.y, -0.2, 1.0);

        // Root ambient occlusion + soft dappled tree-canopy shade
        float ao = mix(0.64, 1.0, pow(vHeightT, 0.65));
        float treeShadowFactor = mix(1.0, 0.50, vCanopyShade);

        // Warm subsurface scattering / thin-leaf translucency when looking toward sunlight
        float backLight = pow(clamp(dot(-viewDir, sunDir), 0.0, 1.0), 3.0);
        float sss = backLight * smoothstep(0.28, 1.0, vHeightT) * 0.42 * treeShadowFactor;
        vec3 sssTint = mix(vec3(0.32, 0.36, 0.10), vec3(0.44, 0.40, 0.15), strawSelect);

        // Subtle cool-sky grazing sheen along upper curved leaves (never plastic gloss)
        float fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 3.5) * 0.08 * vHeightT;

        vec3 directLight = vec3(1.06, 1.01, 0.90) * wrappedDiffuse * 0.80 * treeShadowFactor;
        vec3 skyFill = vec3(0.56, 0.65, 0.56) * skyHemisphere * 0.50;

        vec3 litColor = albedo * ao * (directLight + skyFill) + sssTint * sss + vec3(0.22, 0.28, 0.18) * fresnel;

        // Diagnostic heatmap overrides
        if (uDiagOverlay == 1) {
          vec3 lodCols[4];
          lodCols[0] = vec3(0.18, 0.85, 0.32);
          lodCols[1] = vec3(0.92, 0.78, 0.16);
          lodCols[2] = vec3(0.92, 0.42, 0.14);
          lodCols[3] = vec3(0.72, 0.22, 0.85);
          int li = int(clamp(uLodIndex, 0.0, 3.0));
          litColor = mix(litColor, lodCols[li], 0.72);
        } else if (uDiagOverlay == 6) {
          litColor = mix(vec3(0.12, 0.26, 0.58), vec3(0.96, 0.78, 0.22), vWindGust);
        } else if (uDiagOverlay == 7) {
          float chHash = fract(sin(dot(vChunkOrigin, vec2(12.9898, 78.233))) * 43758.5453);
          vec3 cCol = vec3(fract(chHash * 3.1), fract(chHash * 5.7), fract(chHash * 7.3));
          litColor = mix(litColor, cCol, 0.55);
        }

        // Exponential horizon distance fog matched to sky & terrain
        float fogDist = max(0.0, vDist - 16.0);
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * fogDist * fogDist);
        litColor = mix(litColor, uHorizonColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(litColor, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createTallPlumeMaterial(sharedUniforms: GrassMaterialUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: sharedUniforms as unknown as Record<string, THREE.IUniform>,
    side: THREE.DoubleSide,
    transparent: false,
    alphaTest: 0.36,
    vertexShader: /* glsl */ `
      attribute vec4 aBladeData;

      uniform float uTime;
      uniform vec3 uCameraPos;
      uniform float uDrawDistance;
      uniform float uBladeHeightMult;
      uniform vec3 uEaselClears[${MAX_EASEL_CLEARS}];

      varying vec2 vUv;
      varying float vVisible;
      varying float vDist;
      varying float vBacklit;
      varying float vCanopyShade;

      ${TERRAIN_DECODE_GLSL}
      ${GRASS_WIND_GLSL}

      void main() {
        vec2 worldXZ = aBladeData.xy;
        float yaw = aBladeData.z;
        float seed = aBladeData.w;

        vec2 tUv = terrainUV(worldXZ);
        vec4 tData = texture2D(uTerrainMap, tUv);
        vec4 bData = texture2D(uBiomeMap, tUv);
        float groundY = decodeHeight(tData);
        float tallPatch = tData.a;
        float canopyShade = bData.b;

        float dist = length(worldXZ - uCameraPos.xz);
        float limit = min(92.0, uDrawDistance * 0.72);
        float edgeFade = 1.0 - smoothstep(limit * 0.58, limit * 0.94, dist);

        float clearFactor = 1.0;
        for (int i = 0; i < ${MAX_EASEL_CLEARS}; i++) {
          vec3 ec = uEaselClears[i];
          if (ec.z > 0.01) {
            float ed = length(worldXZ - ec.xy);
            clearFactor = min(clearFactor, smoothstep(ec.z * 0.75, ec.z * 1.35, ed));
          }
        }

        float patchMask = smoothstep(0.10, 0.44, tallPatch) * (1.0 - canopyShade * 0.85) * edgeFade * clearFactor;
        float hScale = (0.68 + seed * 0.48) * uBladeHeightMult * patchMask;

        vec3 localPos = position;
        localPos.y *= hScale;
        localPos.x *= 1.0 + smoothstep(8.0, 50.0, dist) * 1.2;

        float cs = cos(yaw);
        float sn = sin(yaw);
        vec3 rotPos = vec3(
          localPos.x * cs - localPos.z * sn,
          localPos.y,
          localPos.x * sn + localPos.z * cs
        );

        float t = uv.y;
        vec3 wind = evalGrassWind(worldXZ, uTime, seed, t, 1.3);
        rotPos.x += wind.x * hScale * 1.15;
        rotPos.z += wind.y * hScale * 1.15;
        rotPos.y -= min(rotPos.y * 0.35, length(wind.xy) * hScale * 0.35);

        vec3 worldPos = vec3(worldXZ.x + rotPos.x, groundY + rotPos.y, worldXZ.y + rotPos.z);

        vUv = uv;
        vVisible = patchMask;
        vDist = dist;
        vCanopyShade = canopyShade;
        vec3 viewDir = normalize(worldPos - uCameraPos);
        vBacklit = pow(max(dot(viewDir, normalize(vec3(0.46, 0.54, -0.70))), 0.0), 2.5);

        if (patchMask < 0.08) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        } else {
          gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
        }
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uHorizonColor;
      uniform float uFogDensity;

      varying vec2 vUv;
      varying float vVisible;
      varying float vDist;
      varying float vBacklit;
      varying float vCanopyShade;

      void main() {
        if (vVisible < 0.08) discard;

        float isHead = smoothstep(0.50, 0.58, vUv.y);
        float edgeDist = abs(vUv.x - 0.5) * 2.0;
        float bristle = sin(vUv.x * 52.0 + vUv.y * 34.0) * sin(vUv.y * 92.0);
        float feather = bristle * 0.5 + 0.5;
        float alpha = mix(1.0, smoothstep(0.92, 0.14, edgeDist) * (0.34 + 0.66 * feather), isHead);
        if (alpha < 0.38) discard;

        vec3 stemCol = vec3(0.24, 0.31, 0.10);
        vec3 plumeCol = mix(vec3(0.56, 0.52, 0.34), vec3(0.84, 0.78, 0.56), vBacklit * 0.65 + (vUv.y - 0.5));
        vec3 col = mix(stemCol, plumeCol, isHead) * mix(1.0, 0.55, vCanopyShade);

        float fogDist = max(0.0, vDist - 8.0);
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * fogDist * fogDist);
        col = mix(col, uHorizonColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export function createWildflowerMaterial(sharedUniforms: GrassMaterialUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: sharedUniforms as unknown as Record<string, THREE.IUniform>,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec4 aBladeData;

      uniform float uTime;
      uniform vec3 uCameraPos;
      uniform float uDrawDistance;
      uniform float uBladeHeightMult;

      varying vec2 vUv;
      varying float vTint;
      varying float vVisible;
      varying float vDist;

      ${TERRAIN_DECODE_GLSL}
      ${GRASS_WIND_GLSL}

      void main() {
        vec2 worldXZ = aBladeData.xy;
        float yaw = aBladeData.z;
        float seed = aBladeData.w;

        vec2 tUv = terrainUV(worldXZ);
        vec4 tData = texture2D(uTerrainMap, tUv);
        vec4 bData = texture2D(uBiomeMap, tUv);
        float groundY = decodeHeight(tData);
        float lush = tData.b;
        float canopyShade = bData.b;

        float dist = length(worldXZ - uCameraPos.xz);
        float limit = min(68.0, uDrawDistance * 0.55);
        float edgeFade = 1.0 - smoothstep(limit * 0.52, limit * 0.92, dist);

        // Restrained natural pockets of wildflowers (never an ornamental garden)
        float pocket = smoothstep(0.52, 0.78, sin(worldXZ.x * 0.075) * cos(worldXZ.y * 0.085) * 0.5 + 0.5);
        float keep = pocket * (0.45 + lush * 0.55) * (1.0 - canopyShade * 0.85) * edgeFade;
        float hScale = (0.28 + seed * 0.20) * uBladeHeightMult * keep;

        float cs = cos(yaw);
        float sn = sin(yaw);
        vec3 lp = position * hScale;
        vec3 rotPos = vec3(lp.x * cs - lp.z * sn, lp.y, lp.x * sn + lp.z * cs);

        vec3 wind = evalGrassWind(worldXZ, uTime, seed, uv.y, 0.85);
        rotPos.x += wind.x * hScale * 0.8;
        rotPos.z += wind.y * hScale * 0.8;

        vec3 worldPos = vec3(worldXZ.x + rotPos.x, groundY + rotPos.y, worldXZ.y + rotPos.z);

        vUv = uv;
        vTint = seed;
        vVisible = keep;
        vDist = dist;

        if (keep < 0.08) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        } else {
          gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
        }
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uHorizonColor;
      uniform float uFogDensity;

      varying vec2 vUv;
      varying float vTint;
      varying float vVisible;
      varying float vDist;

      void main() {
        if (vVisible < 0.08) discard;

        float isBloom = step(0.86, vUv.y);
        vec3 stemCol = vec3(0.20, 0.31, 0.11);
        vec3 whiteDaisy = vec3(0.90, 0.89, 0.82);
        vec3 buttercup = vec3(0.84, 0.73, 0.25);
        vec3 cloverViolet = vec3(0.72, 0.67, 0.76);

        vec3 petalCol = vTint < 0.64 ? whiteDaisy : (vTint < 0.90 ? buttercup : cloverViolet);
        vec3 col = mix(stemCol, petalCol, isBloom);

        float fogDist = max(0.0, vDist - 8.0);
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * fogDist * fogDist);
        col = mix(col, uHorizonColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}
