import * as THREE from 'three';
import { cmToMeters } from '../core/artworkGeometry';
import { computeEaselTripodGrounding } from '../core/exhibitionLayout';
import { groundNormalAt } from '../core/terrainMath';
import { renderEditedArtworkCanvas } from '../services/imageProcessor';
import { HORIZON_COLOR, SUN_DIRECTION } from './skyAndAtmosphere';
import type { ProceduralTextureSuite } from './proceduralTextures';
import type {
  ArtworkRecord,
  EaselCollider,
  EaselPlacement,
  QualityParameters,
} from '../types/exhibition';

interface EaselInstanceEntry {
  artwork: ArtworkRecord;
  placement: EaselPlacement;
  group: THREE.Group;
  artMesh: THREE.Mesh;
  artMaterial: THREE.ShaderMaterial;
  collider: EaselCollider;
  currentSignature: string;
  currentTextureRes: number;
  loadingTier: number; // 0 = none, 1 = thumb, 2 = full
  activeTexture: THREE.Texture | null;
  lastUsedFrame: number;
}

export interface EaselSystem {
  group: THREE.Group;
  syncExhibition: (
    artworks: ArtworkRecord[],
    placements: Record<string, EaselPlacement>,
    getBlob: (id: string) => Blob | undefined,
  ) => void;
  update: (
    cameraPos: THREE.Vector3,
    quality: QualityParameters,
    getBlob: (id: string) => Blob | undefined,
  ) => void;
  getColliders: () => EaselCollider[];
  getInspectableTargets: () => THREE.Object3D[];
  dispose: () => void;
}

function createArtworkMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: null },
      uHasMap: { value: 0 },
      uSunDir: { value: SUN_DIRECTION.clone() },
      uHorizonColor: { value: HORIZON_COLOR.clone() },
      uFogDensity: { value: 0.0029 },
      uCanvasWeave: { value: null },
      uIsCanvas: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uHasMap;
      uniform vec3 uSunDir;
      uniform vec3 uHorizonColor;
      uniform float uFogDensity;
      uniform sampler2D uCanvasWeave;
      uniform float uIsCanvas;

      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      void main() {
        vec3 albedo = vec3(0.92, 0.90, 0.86);
        if (uHasMap > 0.5) {
          albedo = texture2D(uMap, vUv).rgb;
        }

        // Subtle linen grain micro-relief on canvas works without shifting color
        if (uIsCanvas > 0.5) {
          float weave = texture2D(uCanvasWeave, vUv * 6.0).r;
          albedo *= 0.985 + weave * 0.03;
        }

        // Very gentle outdoor daylight integration preserving original colors & contrast
        float ndl = dot(normalize(vWorldNormal), normalize(uSunDir));
        float lightBalance = mix(0.92, 1.03, ndl * 0.5 + 0.5);
        vec3 color = albedo * lightBalance;

        // Atmospheric distance fog only at gallery walking distances (> 12m), zero color shift up close
        float dist = length(cameraPosition - vWorldPos);
        float fogDist = max(0.0, dist - 10.0);
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * fogDist * fogDist);
        color = mix(color, uHorizonColor, clamp(fogFactor * 0.85, 0.0, 1.0));

        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

function buildEaselGroup(
  artwork: ArtworkRecord,
  placement: EaselPlacement,
  woodMat: THREE.MeshStandardMaterial,
  metalMat: THREE.MeshStandardMaterial,
  canvasEdgeMat: THREE.MeshStandardMaterial,
  photoBackingMat: THREE.MeshStandardMaterial,
  shadowMat: THREE.MeshBasicMaterial,
  artMaterial: THREE.ShaderMaterial,
): { group: THREE.Group; artMesh: THREE.Mesh; disposables: THREE.BufferGeometry[] } {
  const disposables: THREE.BufferGeometry[] = [];
  const group = new THREE.Group();

  const artW = cmToMeters(artwork.edit.widthCm);
  const artH = cmToMeters(artwork.edit.heightCm);
  const isCanvas = artwork.edit.medium === 'canvas';
  const artDepth = isCanvas ? 0.026 : 0.014;

  // Proportions adapt cleanly to physical artwork dimensions
  const trayWidth = Math.max(0.62, Math.min(artW * 0.94, artW + 0.06));
  const bottomRestY = artH > 1.35 ? 0.56 : 0.72;
  const tilt = placement.tiltRad;
  const mastTopY = Math.max(1.82, bottomRestY + artH * Math.cos(tilt) + 0.24);
  const tripod = computeEaselTripodGrounding(artwork, placement);
  const legSpreadX = tripod.legSpreadX;
  const frontLegFootZ = tripod.frontLegFootZ;
  const rearLegFootZ = tripod.rearLegFootZ;

  group.position.set(placement.x, tripod.centerGroundY, placement.z);
  group.rotation.y = placement.yaw;

  // Helper to orient a beam between two 3D points
  const makeBeam = (
    p1: THREE.Vector3,
    p2: THREE.Vector3,
    w: number,
    d: number,
    mat: THREE.Material,
  ) => {
    const len = p1.distanceTo(p2);
    const geo = new THREE.BoxGeometry(w, len, d);
    disposables.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(p1).add(p2).multiplyScalar(0.5);
    const dir = p2.clone().sub(p1).normalize();
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  };

  const apex = new THREE.Vector3(0, mastTopY, -0.06);

  // 1. Left & Right front splayed tripod legs adapted individually to local slope height
  const leftFoot = new THREE.Vector3(-legSpreadX, tripod.leftFootLocalY, frontLegFootZ);
  const rightFoot = new THREE.Vector3(legSpreadX, tripod.rightFootLocalY, frontLegFootZ);
  const topLeft = new THREE.Vector3(-0.042, mastTopY - 0.02, -0.04);
  const topRight = new THREE.Vector3(0.042, mastTopY - 0.02, -0.04);

  group.add(makeBeam(leftFoot, topLeft, 0.036, 0.026, woodMat));
  group.add(makeBeam(rightFoot, topRight, 0.036, 0.026, woodMat));

  // 2. Rear hinged tripod leg adapted individually to local slope height
  const rearFoot = new THREE.Vector3(0, tripod.rearFootLocalY, rearLegFootZ);
  const rearTop = new THREE.Vector3(0, mastTopY - 0.03, -0.068);
  group.add(makeBeam(rearFoot, rearTop, 0.034, 0.026, woodMat));

  // 3. Central vertical spine/mast aligned to front plane tilt
  const frontPlaneDir = new THREE.Vector3(0, Math.cos(tilt), -Math.sin(tilt)).normalize();
  const spineBottom = new THREE.Vector3(0, bottomRestY - 0.20, frontLegFootZ * 0.52);
  const spineTop = spineBottom.clone().addScaledVector(frontPlaneDir, artH + 0.30);
  group.add(makeBeam(spineBottom, spineTop, 0.040, 0.028, woodMat));

  // 4. Lower horizontal support crossbar + canvas tray ledge
  const trayY = bottomRestY;
  const trayT = (trayY - leftFoot.y) / (topLeft.y - leftFoot.y);
  const trayZ = THREE.MathUtils.lerp(leftFoot.z, topLeft.z, trayT) + 0.022;

  const trayGeo = new THREE.BoxGeometry(trayWidth, 0.030, 0.062);
  disposables.push(trayGeo);
  const trayMesh = new THREE.Mesh(trayGeo, woodMat);
  trayMesh.position.set(0, trayY, trayZ);
  trayMesh.rotation.x = -tilt;
  trayMesh.castShadow = true;
  trayMesh.receiveShadow = true;
  group.add(trayMesh);

  // Front retaining lip on the tray
  const lipGeo = new THREE.BoxGeometry(trayWidth, 0.022, 0.012);
  disposables.push(lipGeo);
  const lipMesh = new THREE.Mesh(lipGeo, woodMat);
  lipMesh.position.set(0, trayY + 0.018, trayZ + 0.028);
  lipMesh.rotation.x = -tilt;
  lipMesh.castShadow = true;
  group.add(lipMesh);

  // 5. Slim top hinge block & discreet brass wingnut pin
  const capGeo = new THREE.BoxGeometry(0.108, 0.038, 0.046);
  disposables.push(capGeo);
  const capMesh = new THREE.Mesh(capGeo, woodMat);
  capMesh.position.copy(apex);
  capMesh.castShadow = true;
  group.add(capMesh);

  const boltGeo = new THREE.CylinderGeometry(0.008, 0.008, 0.14, 10);
  boltGeo.rotateZ(Math.PI / 2);
  disposables.push(boltGeo);
  const boltMesh = new THREE.Mesh(boltGeo, metalMat);
  boltMesh.position.set(0, mastTopY - 0.03, -0.042);
  group.add(boltMesh);

  // 6. Stretched Canvas / Print Panel seated flush on tray ledge
  const artGroup = new THREE.Group();
  const centerDistFromTray = artH * 0.5 + 0.018;
  artGroup.position.set(
    0,
    trayY + centerDistFromTray * Math.cos(tilt),
    trayZ - centerDistFromTray * Math.sin(tilt) + artDepth * 0.5 + 0.004,
  );
  artGroup.rotation.x = -tilt;

  // Backing / Canvas Stretcher Frame
  const backingGeo = new THREE.BoxGeometry(artW, artH, artDepth);
  disposables.push(backingGeo);
  const backingMesh = new THREE.Mesh(
    backingGeo,
    isCanvas ? canvasEdgeMat : photoBackingMat,
  );
  backingMesh.castShadow = true;
  backingMesh.receiveShadow = true;
  artGroup.add(backingMesh);

  // Front Artwork Surface (offset slightly in front of backing to avoid Z-fighting)
  const artFaceGeo = new THREE.PlaneGeometry(artW, artH);
  disposables.push(artFaceGeo);
  const artMesh = new THREE.Mesh(artFaceGeo, artMaterial);
  artMesh.position.z = artDepth * 0.5 + 0.0015;
  artMesh.userData.artworkId = artwork.id;
  artGroup.add(artMesh);

  // Slim top clamp resting unobtrusively on top edge of canvas
  const clampGeo = new THREE.BoxGeometry(0.068, 0.024, artDepth + 0.020);
  disposables.push(clampGeo);
  const clampMesh = new THREE.Mesh(clampGeo, woodMat);
  clampMesh.position.set(0, artH * 0.5 + 0.012, 0);
  clampMesh.castShadow = true;
  artGroup.add(clampMesh);

  group.add(artGroup);

  // 7. Soft Contact Shadow Disc aligned smoothly to local hill normal beneath tripod
  const shadowGeo = new THREE.CircleGeometry(Math.max(0.75, trayWidth * 0.72), 20);
  shadowGeo.rotateX(-Math.PI / 2);
  disposables.push(shadowGeo);
  const shadowDisc = new THREE.Mesh(shadowGeo, shadowMat);
  const [gnx, gny, gnz] = groundNormalAt(placement.x, placement.z);
  const worldNorm = new THREE.Vector3(gnx, gny, gnz);
  // Rotate world normal into easel-local space
  worldNorm.applyAxisAngle(new THREE.Vector3(0, 1, 0), -placement.yaw);
  shadowDisc.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), worldNorm);
  shadowDisc.position.set(0, 0.035, (frontLegFootZ + rearLegFootZ) * 0.35);
  group.add(shadowDisc);

  return { group, artMesh, disposables };
}

export function createEaselSystem(
  textures: ProceduralTextureSuite,
  maxAnisotropy: number,
): EaselSystem {
  const group = new THREE.Group();
  const entries = new Map<string, EaselInstanceEntry>();
  const disposablesByArtwork = new Map<string, THREE.BufferGeometry[]>();

  const woodMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.woodAlbedo,
    bumpMap: textures.woodBump,
    bumpScale: 0.015,
    roughness: 0.76,
    metalness: 0.0,
    envMapIntensity: 0.35,
  });

  const metalMat = new THREE.MeshStandardMaterial({
    color: '#46413b',
    roughness: 0.38,
    metalness: 0.85,
    envMapIntensity: 0.9,
  });

  const canvasEdgeMat = new THREE.MeshStandardMaterial({
    color: '#ebe6dc',
    bumpMap: textures.canvasWeaveBump,
    bumpScale: 0.008,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.25,
  });

  const photoBackingMat = new THREE.MeshStandardMaterial({
    color: '#252320',
    roughness: 0.62,
    metalness: 0.05,
    envMapIntensity: 0.3,
  });

  const shadowMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadowMap,
    transparent: true,
    depthWrite: false,
    opacity: 0.44,
  });

  const tmpCamPos = new THREE.Vector3();
  const distEntries: Array<{ entry: EaselInstanceEntry; distSq: number }> = [];
  let frameCounter = 0;
  let activeAsyncUploads = 0;
  const MAX_CONCURRENT_UPLOADS = 8;

  function disposeEntry(id: string) {
    const entry = entries.get(id);
    if (!entry) return;
    group.remove(entry.group);
    const geos = disposablesByArtwork.get(id);
    if (geos) {
      for (const g of geos) g.dispose();
      disposablesByArtwork.delete(id);
    }
    entry.activeTexture?.dispose();
    entry.artMaterial.dispose();
    entries.delete(id);
  }

  function signatureFor(artwork: ArtworkRecord, placement: EaselPlacement): string {
    return `${artwork.updatedAt}|${artwork.edit.widthCm}x${artwork.edit.heightCm}|${artwork.edit.medium}|${placement.x},${placement.z},${placement.yaw}`;
  }

  function loadTextureForEntry(
    entry: EaselInstanceEntry,
    targetMaxDim: number,
    targetTier: number,
    blob: Blob,
  ) {
    if (entry.loadingTier >= targetTier) return;
    entry.loadingTier = targetTier;
    activeAsyncUploads++;

    const sigAtStart = entry.currentSignature;
    renderEditedArtworkCanvas(blob, entry.artwork.edit, targetMaxDim)
      .then((canvas) => {
        activeAsyncUploads = Math.max(0, activeAsyncUploads - 1);
        const current = entries.get(entry.artwork.id);
        if (!current || current.currentSignature !== sigAtStart) {
          return;
        }
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = maxAnisotropy;
        tex.generateMipmaps = true;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.needsUpdate = true;

        current.activeTexture?.dispose();
        current.activeTexture = tex;
        current.currentTextureRes = targetMaxDim;
        current.artMaterial.uniforms.uMap.value = tex;
        current.artMaterial.uniforms.uHasMap.value = 1;
      })
      .catch(() => {
        activeAsyncUploads = Math.max(0, activeAsyncUploads - 1);
        const current = entries.get(entry.artwork.id);
        if (current) current.loadingTier = 0;
      });
  }

  return {
    group,
    syncExhibition: (artworks, placements, getBlob) => {
      const incomingIds = new Set(artworks.map((a) => a.id));

      // Remove deleted artworks
      for (const existingId of Array.from(entries.keys())) {
        if (!incomingIds.has(existingId)) {
          disposeEntry(existingId);
        }
      }

      // Add or update changed artworks
      for (const artwork of artworks) {
        const placement = placements[artwork.id];
        if (!placement) continue;

        const sig = signatureFor(artwork, placement);
        const existing = entries.get(artwork.id);
        if (existing && existing.currentSignature === sig) {
          existing.artwork = artwork;
          existing.placement = placement;
          continue;
        }

        if (existing) {
          disposeEntry(artwork.id);
        }

        const artMaterial = createArtworkMaterial();
        artMaterial.uniforms.uCanvasWeave.value = textures.canvasWeaveBump;
        artMaterial.uniforms.uIsCanvas.value = artwork.edit.medium === 'canvas' ? 1 : 0;

        const built = buildEaselGroup(
          artwork,
          placement,
          woodMat,
          metalMat,
          canvasEdgeMat,
          photoBackingMat,
          shadowMat,
          artMaterial,
        );

        const artW = cmToMeters(artwork.edit.widthCm);
        const collider: EaselCollider = {
          artworkId: artwork.id,
          x: placement.x,
          z: placement.z,
          yaw: placement.yaw,
          halfWidth: Math.max(0.45, artW * 0.52),
          halfDepth: 0.62,
        };

        const entry: EaselInstanceEntry = {
          artwork,
          placement,
          group: built.group,
          artMesh: built.artMesh,
          artMaterial,
          collider,
          currentSignature: sig,
          currentTextureRes: 0,
          loadingTier: 0,
          activeTexture: null,
          lastUsedFrame: frameCounter,
        };

        entries.set(artwork.id, entry);
        disposablesByArtwork.set(artwork.id, built.disposables);
        group.add(built.group);

        // Immediately start lightweight texture load for new entry
        const blob = getBlob(artwork.id);
        if (blob && activeAsyncUploads < MAX_CONCURRENT_UPLOADS) {
          loadTextureForEntry(entry, 512, 1, blob);
        }
      }
    },

    update: (cameraPos, quality, getBlob) => {
      frameCounter++;
      tmpCamPos.copy(cameraPos);

      distEntries.length = 0;
      for (const entry of entries.values()) {
        const dx = entry.placement.x - tmpCamPos.x;
        const dz = entry.placement.z - tmpCamPos.z;
        distEntries.push({ entry, distSq: dx * dx + dz * dz });
      }

      distEntries.sort((a, b) => a.distSq - b.distSq);

      const residentCap = quality.maxResidentArtworks;
      const highResDistSq = 36 * 36;

      for (let i = 0; i < distEntries.length; i++) {
        const { entry, distSq } = distEntries[i];
        const withinBudget = i < residentCap;
        const wantsFull = withinBudget && distSq < highResDistSq;
        const targetRes = wantsFull ? quality.artworkMaxTextureSize : 320;
        const targetTier = wantsFull ? 2 : 1;

        entry.lastUsedFrame = frameCounter;

        // Upgrade texture asynchronously without blocking render loop
        if (
          activeAsyncUploads < MAX_CONCURRENT_UPLOADS &&
          (entry.currentTextureRes === 0 || (wantsFull && entry.currentTextureRes < targetRes))
        ) {
          const blob = getBlob(entry.artwork.id);
          if (blob) {
            loadTextureForEntry(entry, targetRes, targetTier, blob);
          }
        }

        // Evict high-res GPU textures for far artworks exceeding residency cap
        if (!withinBudget && entry.currentTextureRes > 512 && entry.loadingTier !== 1) {
          const blob = getBlob(entry.artwork.id);
          if (blob && activeAsyncUploads < MAX_CONCURRENT_UPLOADS) {
            entry.loadingTier = 0;
            loadTextureForEntry(entry, 320, 1, blob);
          }
        }
      }
    },

    getColliders: () => {
      const list: EaselCollider[] = [];
      for (const entry of entries.values()) {
        list.push(entry.collider);
      }
      return list;
    },

    getInspectableTargets: () => {
      const list: THREE.Object3D[] = [];
      for (const entry of entries.values()) {
        list.push(entry.artMesh);
      }
      return list;
    },

    dispose: () => {
      for (const id of Array.from(entries.keys())) {
        disposeEntry(id);
      }
      woodMat.dispose();
      metalMat.dispose();
      canvasEdgeMat.dispose();
      photoBackingMat.dispose();
      shadowMat.dispose();
    },
  };
}
