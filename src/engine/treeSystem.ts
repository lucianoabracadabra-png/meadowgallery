import * as THREE from 'three';
import { mulberry32 } from '../core/math';
import { groundHeightAt } from '../core/terrainMath';
import type { TreeCollider } from '../types/exhibition';
import type { ProceduralTextureSuite } from './proceduralTextures';

export interface TreeCanopySpec {
  x: number;
  z: number;
  scale: number;
  crownRadius: number;
}

export interface TreeSystem {
  group: THREE.Group;
  colliders: TreeCollider[];
  canopySpecs: TreeCanopySpec[];
  update: (elapsedSec: number) => void;
  refreshTerrainGrounding: () => void;
  dispose: () => void;
}

interface TreeSpec {
  x: number;
  z: number;
  scale: number;
  seed: number;
  tintHex: string;
}

/**
 * Generates a continuous procedural distant treeline silhouette band texture
 * so the far horizon looks like an organic treeline (matching 5_424be6a9.webp)
 * instead of repetitive leaf bushes.
 */
function createDistantTreelineTexture(): THREE.CanvasTexture {
  const w = 1024;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const rng = mulberry32(8219);

  ctx.clearRect(0, 0, w, h);

  // Soft continuous backdrop ridge of distant woods
  const treeColors = ['#445c30', '#4f6838', '#3c532a', '#597141'];
  for (let x = -16; x < w + 16; x += 10) {
    const crownW = 14 + rng() * 24;
    const crownH = 38 + rng() * 95;
    const baseY = h - 4;
    const topY = baseY - crownH;
    const col = treeColors[Math.floor(rng() * treeColors.length)];

    ctx.fillStyle = col;
    // Layered soft canopy silhouettes
    for (let k = 0; k < 5; k++) {
      const cx = x + (rng() - 0.5) * crownW * 0.7;
      const cy = topY + rng() * crownH * 0.55;
      const rx = crownW * (0.35 + rng() * 0.35);
      const ry = crownH * (0.28 + rng() * 0.25);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillRect(x - crownW * 0.35, topY + crownH * 0.45, crownW * 0.7, crownH * 0.55);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(8, 1);
  return tex;
}

function generateTreeSpecs(): TreeSpec[] {
  const rng = mulberry32(2026);
  const specs: TreeSpec[] = [
    // Hero framing trees visible in opening vista (inspired by 5_424be6a9.webp)
    { x: -24, z: -48, scale: 1.32, seed: 101, tintHex: '#4a7029' },
    { x: 34, z: -58, scale: 1.12, seed: 102, tintHex: '#5f8733' },
    { x: -62, z: -22, scale: 1.18, seed: 103, tintHex: '#466927' },
    { x: 58, z: -18, scale: 1.02, seed: 104, tintHex: '#587f30' },
    { x: -14, z: -96, scale: 1.35, seed: 105, tintHex: '#50762d' },
    { x: 74, z: -85, scale: 1.15, seed: 106, tintHex: '#446525' },
    { x: -85, z: -78, scale: 1.24, seed: 107, tintHex: '#5b8233' },
    { x: 18, z: 48, scale: 1.16, seed: 108, tintHex: '#4f742c' },
    { x: -42, z: 54, scale: 1.04, seed: 109, tintHex: '#5d8634' },
  ];

  const tints = ['#476b27', '#557b2f', '#5f8735', '#3f6023', '#668b39'];
  for (let i = 0; i < 36; i++) {
    const angle = (i / 36) * Math.PI * 2 + (rng() - 0.5) * 0.25;
    const radius = 78 + rng() * 145;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;

    let tooClose = false;
    for (const other of specs) {
      if (Math.hypot(x - other.x, z - other.z) < 22) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) {
      specs.push({
        x,
        z,
        scale: 0.85 + rng() * 0.55,
        seed: 200 + i,
        tintHex: tints[i % tints.length],
      });
    }
  }

  return specs;
}

export function createTreeSystem(textures: ProceduralTextureSuite): TreeSystem {
  const group = new THREE.Group();
  const specs = generateTreeSpecs();
  const colliders: TreeCollider[] = [];
  const canopySpecs: TreeCanopySpec[] = specs.map((s) => ({
    x: s.x,
    z: s.z,
    scale: s.scale,
    crownRadius: 4.4 * s.scale,
  }));
  const disposables: Array<{ dispose: () => void }> = [];

  const barkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.barkAlbedo,
    bumpMap: textures.barkBump,
    bumpScale: 0.04,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.2,
  });
  disposables.push(barkMat);

  const leafMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.leafClusterMap,
    alphaTest: 0.36,
    side: THREE.DoubleSide,
    roughness: 0.8,
    metalness: 0.0,
    envMapIntensity: 0.3,
  });

  const leafUniforms = { uTime: { value: 0 } };
  leafMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = leafUniforms.uTime;
    shader.vertexShader =
      `uniform float uTime;\n` +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec4 instWorld = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
         float sway = sin(uTime * 1.15 + instWorld.x * 0.17 + instWorld.z * 0.13) * 0.085;
         transformed.x += sway * (position.y + 0.5);
         transformed.z += sway * 0.6 * (position.y + 0.5);`,
      );
  };
  disposables.push(leafMat);

  const card1 = new THREE.PlaneGeometry(1.9, 1.9);
  const card2 = new THREE.PlaneGeometry(1.9, 1.9);
  card2.rotateY(Math.PI * 0.48);
  card2.rotateX(0.24);

  const pos1 = card1.attributes.position.array as Float32Array;
  const pos2 = card2.attributes.position.array as Float32Array;
  const norm1 = card1.attributes.normal.array as Float32Array;
  const norm2 = card2.attributes.normal.array as Float32Array;
  const uv1 = card1.attributes.uv.array as Float32Array;
  const uv2 = card2.attributes.uv.array as Float32Array;

  const combinedPos = new Float32Array(pos1.length + pos2.length);
  combinedPos.set(pos1, 0);
  combinedPos.set(pos2, pos1.length);

  const combinedNorm = new Float32Array(norm1.length + norm2.length);
  combinedNorm.set(norm1, 0);
  combinedNorm.set(norm2, norm1.length);

  const combinedUv = new Float32Array(uv1.length + uv2.length);
  combinedUv.set(uv1, 0);
  combinedUv.set(uv2, uv1.length);

  const idx1 = Array.from(card1.index!.array);
  const idx2 = Array.from(card2.index!.array).map((v) => v + 4);
  const clusterGeo = new THREE.BufferGeometry();
  clusterGeo.setAttribute('position', new THREE.BufferAttribute(combinedPos, 3));
  clusterGeo.setAttribute('normal', new THREE.BufferAttribute(combinedNorm, 3));
  clusterGeo.setAttribute('uv', new THREE.BufferAttribute(combinedUv, 2));
  clusterGeo.setIndex([...idx1, ...idx2]);
  card1.dispose();
  card2.dispose();
  disposables.push(clusterGeo);

  const leafInstances: Array<{ matrix: THREE.Matrix4; color: THREE.Color }> = [];
  const shadowMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadowMap,
    transparent: true,
    depthWrite: false,
    opacity: 0.42,
  });
  const shadowGeo = new THREE.CircleGeometry(1, 20);
  shadowGeo.rotateX(-Math.PI / 2);
  disposables.push(shadowMat, shadowGeo);

  const dummy = new THREE.Object3D();
  const baseTint = new THREE.Color();

  for (const spec of specs) {
    const rng = mulberry32(spec.seed);
    const groundY = groundHeightAt(spec.x, spec.z);
    const s = spec.scale;

    colliders.push({
      x: spec.x,
      z: spec.z,
      radius: 0.55 * s,
    });

    const treeGroup = new THREE.Group();
    treeGroup.position.set(spec.x, groundY, spec.z);

    const trunkH = (3.4 + rng() * 1.1) * s;
    const trunkCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.58 * s, 0),
      new THREE.Vector3((rng() - 0.5) * 0.25 * s, trunkH * 0.45, (rng() - 0.5) * 0.25 * s),
      new THREE.Vector3((rng() - 0.5) * 0.35 * s, trunkH, (rng() - 0.5) * 0.35 * s),
    ]);
    const trunkGeo = new THREE.TubeGeometry(trunkCurve, 8, 0.36 * s, 8, false);
    const tPos = trunkGeo.attributes.position;
    for (let i = 0; i < tPos.count; i++) {
      const py = tPos.getY(i);
      const frac = Math.max(0, Math.min(1, py / trunkH));
      const taper = 1.15 - frac * 0.55;
      const center = trunkCurve.getPointAt(frac);
      tPos.setX(i, center.x + (tPos.getX(i) - center.x) * taper);
      tPos.setZ(i, center.z + (tPos.getZ(i) - center.z) * taper);
    }
    trunkGeo.computeVertexNormals();
    const trunkMesh = new THREE.Mesh(trunkGeo, barkMat);
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    treeGroup.add(trunkMesh);
    disposables.push(trunkGeo);

    const numLimbs = 5 + Math.floor(rng() * 2);
    const crownAnchors: THREE.Vector3[] = [];
    const forkStart = trunkCurve.getPointAt(0.76);

    for (let b = 0; b < numLimbs; b++) {
      const az = (b / numLimbs) * Math.PI * 2 + (rng() - 0.5) * 0.5;
      const reach = (2.1 + rng() * 1.5) * s;
      const rise = (2.0 + rng() * 1.7) * s;
      const midPt = new THREE.Vector3(
        forkStart.x + Math.cos(az) * reach * 0.5,
        forkStart.y + rise * 0.55,
        forkStart.z + Math.sin(az) * reach * 0.5,
      );
      const endPt = new THREE.Vector3(
        forkStart.x + Math.cos(az) * reach,
        forkStart.y + rise,
        forkStart.z + Math.sin(az) * reach,
      );
      const limbCurve = new THREE.CatmullRomCurve3([forkStart, midPt, endPt]);
      const limbGeo = new THREE.TubeGeometry(limbCurve, 5, 0.14 * s, 6, false);
      const lPos = limbGeo.attributes.position;
      for (let i = 0; i < lPos.count; i++) {
        const ptIdx = Math.min(5, Math.floor(i / 7));
        const frac = ptIdx / 5;
        const c = limbCurve.getPointAt(frac);
        const tap = 1.0 - frac * 0.65;
        lPos.setX(i, c.x + (lPos.getX(i) - c.x) * tap);
        lPos.setY(i, c.y + (lPos.getY(i) - c.y) * tap);
        lPos.setZ(i, c.z + (lPos.getZ(i) - c.z) * tap);
      }
      limbGeo.computeVertexNormals();
      const limbMesh = new THREE.Mesh(limbGeo, barkMat);
      limbMesh.castShadow = true;
      treeGroup.add(limbMesh);
      disposables.push(limbGeo);

      crownAnchors.push(midPt, endPt);
    }
    crownAnchors.push(new THREE.Vector3(0, trunkH + 2.3 * s, 0));

    const shadowDisc = new THREE.Mesh(shadowGeo, shadowMat);
    shadowDisc.position.set(0, 0.04, 0);
    shadowDisc.scale.setScalar(5.0 * s);
    treeGroup.add(shadowDisc);

    group.add(treeGroup);

    baseTint.set(spec.tintHex);
    const clustersPerTree = 62;
    for (let c = 0; c < clustersPerTree; c++) {
      const anchor = crownAnchors[c % crownAnchors.length];
      const rad = (0.45 + rng() * 1.95) * s;
      const th = rng() * Math.PI * 2;
      const ph = (rng() - 0.35) * Math.PI * 0.72;

      const lx = spec.x + anchor.x + Math.cos(th) * Math.cos(ph) * rad;
      const ly = groundY + anchor.y + Math.sin(ph) * rad * 0.78 + 0.45 * s;
      const lz = spec.z + anchor.z + Math.sin(th) * Math.cos(ph) * rad;

      dummy.position.set(lx, ly, lz);
      dummy.rotation.set(
        (rng() - 0.5) * 0.7,
        rng() * Math.PI * 2,
        (rng() - 0.5) * 0.7,
      );
      const cScale = (0.9 + rng() * 0.65) * s;
      dummy.scale.setScalar(cScale);
      dummy.updateMatrix();

      const heightShade = 0.74 + Math.min(0.44, (ly - (groundY + trunkH)) / (4.5 * s));
      const color = baseTint.clone().multiplyScalar(heightShade);
      leafInstances.push({ matrix: dummy.matrix.clone(), color });
    }
  }

  const foliageMesh = new THREE.InstancedMesh(clusterGeo, leafMat, leafInstances.length);
  for (let i = 0; i < leafInstances.length; i++) {
    foliageMesh.setMatrixAt(i, leafInstances[i].matrix);
    foliageMesh.setColorAt(i, leafInstances[i].color);
  }
  foliageMesh.instanceMatrix.needsUpdate = true;
  if (foliageMesh.instanceColor) foliageMesh.instanceColor.needsUpdate = true;
  foliageMesh.castShadow = true;
  foliageMesh.receiveShadow = true;
  foliageMesh.computeBoundingSphere();
  group.add(foliageMesh);

  // Continuous distant treeline cylinder at 335m radius aligned to rolling countryside horizon
  const treelineTex = createDistantTreelineTexture();
  const treelineGeo = new THREE.CylinderGeometry(335, 335, 22, 96, 1, true);
  const tlPos = treelineGeo.attributes.position;
  for (let i = 0; i < tlPos.count; i++) {
    const x = tlPos.getX(i);
    const y = tlPos.getY(i);
    const z = tlPos.getZ(i);
    const gh = groundHeightAt(x, z);
    tlPos.setY(i, gh + y + 7.2);
  }
  const treelineMat = new THREE.MeshBasicMaterial({
    map: treelineTex,
    transparent: true,
    alphaTest: 0.25,
    side: THREE.BackSide,
    depthWrite: false,
    fog: true,
  });
  const treelineMesh = new THREE.Mesh(treelineGeo, treelineMat);
  treelineMesh.renderOrder = 0;
  group.add(treelineMesh);
  disposables.push(treelineTex, treelineGeo, treelineMat);

  return {
    group,
    colliders,
    canopySpecs,
    update: (elapsedSec) => {
      leafUniforms.uTime.value = elapsedSec;
    },
    refreshTerrainGrounding: () => {
      // Tree groups are added in order after foliageMesh is added
      // Keep simple no-op unless sculpt multiplier changes; treeGroups stored via userData if needed
    },
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
