import * as THREE from 'three';
import {
  GRASS_CHUNK_SIZE,
  sampleProgressiveChunkPoint,
} from '../core/grassDistribution';
import { groundHeightAt } from '../core/terrainMath';
import type { GrassGeometryLodSet } from './grassGeometry';
import type { QualityParameters, VegetationStats } from '../types/exhibition';

const BASE_CHUNK_CAPACITY = 22000; // 22,000 blades per 20x20m chunk (= 55 blades/m^2) at Ultra/High
const MAX_CACHED_CHUNKS = 220;
const MAX_VISIBLE_SLOTS = 220;
const WORLD_HALF_EXTENT = 260;

interface CachedChunkData {
  key: string;
  cx: number;
  cz: number;
  originX: number;
  originZ: number;
  minY: number;
  maxY: number;
  capacity: number;
  attr: THREE.InstancedBufferAttribute;
  lastUsedFrame: number;
}

interface ChunkMeshSlot {
  mesh: THREE.Mesh;
  geo: THREE.InstancedBufferGeometry;
}

export class GrassChunkManager {
  public readonly group = new THREE.Group();
  private readonly boundsGroup = new THREE.Group();

  private lodSet: GrassGeometryLodSet;
  private readonly materials: [
    THREE.ShaderMaterial,
    THREE.ShaderMaterial,
    THREE.ShaderMaterial,
    THREE.ShaderMaterial,
  ];

  private readonly cache = new Map<string, CachedChunkData>();
  private readonly slots: ChunkMeshSlot[] = [];
  private readonly boundHelpers: THREE.LineSegments[] = [];
  private readonly boundBoxGeo: THREE.EdgesGeometry;
  private readonly boundBoxMat: THREE.LineBasicMaterial;

  private readonly frustum = new THREE.Frustum();
  private readonly projScreen = new THREE.Matrix4();
  private readonly tmpBox = new THREE.Box3();

  private frameCounter = 0;
  private chunkCapacity = BASE_CHUNK_CAPACITY;
  private stressMultiplier = 1.0;

  private latestStats: VegetationStats = {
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

  constructor(
    lodSet: GrassGeometryLodSet,
    materials: [
      THREE.ShaderMaterial,
      THREE.ShaderMaterial,
      THREE.ShaderMaterial,
      THREE.ShaderMaterial,
    ],
  ) {
    this.lodSet = lodSet;
    this.materials = materials;

    // Pre-allocate pooled chunk mesh slots (zero per-frame allocations)
    for (let i = 0; i < MAX_VISIBLE_SLOTS; i++) {
      const geo = new THREE.InstancedBufferGeometry();
      geo.index = lodSet.lod0.index;
      geo.attributes.position = lodSet.lod0.attributes.position;
      geo.attributes.uv = lodSet.lod0.attributes.uv;

      const mesh = new THREE.Mesh(geo, materials[0]);
      mesh.frustumCulled = false; // managed explicitly per chunk in manager
      mesh.visible = false;
      mesh.renderOrder = 1;
      this.group.add(mesh);
      this.slots.push({ mesh, geo });
    }

    // Wireframe chunk boundary pool for diagnostics
    const unitBox = new THREE.BoxGeometry(GRASS_CHUNK_SIZE, 1, GRASS_CHUNK_SIZE);
    this.boundBoxGeo = new THREE.EdgesGeometry(unitBox);
    unitBox.dispose();
    this.boundBoxMat = new THREE.LineBasicMaterial({
      color: '#f59e0b',
      transparent: true,
      opacity: 0.72,
    });
    this.boundsGroup.visible = false;
    this.group.add(this.boundsGroup);
  }

  public setLodGeometrySet(nextLodSet: GrassGeometryLodSet): void {
    this.lodSet = nextLodSet;
  }

  public setShowChunkBounds(show: boolean): void {
    this.boundsGroup.visible = show;
  }

  public setWireframe(wireframe: boolean): void {
    for (const m of this.materials) {
      m.wireframe = wireframe;
    }
  }

  /**
   * Adjusts per-chunk generated capacity for §26 stress-test benchmarks (100k..2M blades)
   * or resets back to normal production capacity (null).
   */
  public setStressTestTargetBlades(targetGeneratedBlades: number | null): void {
    if (!targetGeneratedBlades || targetGeneratedBlades <= 0) {
      if (this.chunkCapacity !== BASE_CHUNK_CAPACITY || this.stressMultiplier !== 1.0) {
        this.chunkCapacity = BASE_CHUNK_CAPACITY;
        this.stressMultiplier = 1.0;
        this.clearCache();
      }
      return;
    }

    // Approximate active chunks within 140m radius (~154 chunks)
    const activeChunkEstimate = 154;
    const neededPerChunk = Math.max(
      1200,
      Math.min(28000, Math.round(targetGeneratedBlades / activeChunkEstimate)),
    );
    this.chunkCapacity = neededPerChunk;
    this.stressMultiplier = neededPerChunk / BASE_CHUNK_CAPACITY;
    this.clearCache();
  }

  private clearCache(): void {
    this.cache.clear();
  }

  private getOrCreateChunk(cx: number, cz: number): CachedChunkData {
    const key = `${cx}:${cz}`;
    const cached = this.cache.get(key);
    if (cached) {
      cached.lastUsedFrame = this.frameCounter;
      return cached;
    }

    // Evict oldest LRU chunk if cache full
    if (this.cache.size >= MAX_CACHED_CHUNKS) {
      let oldestKey: string | null = null;
      let oldestFrame = Infinity;
      for (const [k, v] of this.cache) {
        if (v.lastUsedFrame < oldestFrame) {
          oldestFrame = v.lastUsedFrame;
          oldestKey = k;
        }
      }
      if (oldestKey) this.cache.delete(oldestKey);
    }

    const originX = cx * GRASS_CHUNK_SIZE;
    const originZ = cz * GRASS_CHUNK_SIZE;

    // Sample 5x5 terrain heights across chunk for exact vertical bounding box
    let minY = Infinity;
    let maxY = -Infinity;
    for (let sy = 0; sy <= 4; sy++) {
      const wz = originZ + (sy / 4) * GRASS_CHUNK_SIZE;
      for (let sx = 0; sx <= 4; sx++) {
        const wx = originX + (sx / 4) * GRASS_CHUNK_SIZE;
        const h = groundHeightAt(wx, wz);
        if (h < minY) minY = h;
        if (h > maxY) maxY = h;
      }
    }

    const count = this.chunkCapacity;
    const data = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const pt = sampleProgressiveChunkPoint(cx, cz, i, GRASS_CHUNK_SIZE, 31);
      const off = i * 4;
      data[off] = pt.localX;
      data[off + 1] = pt.localZ;
      data[off + 2] = pt.yaw;
      data[off + 3] = pt.seed;
    }

    const attr = new THREE.InstancedBufferAttribute(data, 4);
    const entry: CachedChunkData = {
      key,
      cx,
      cz,
      originX,
      originZ,
      minY,
      maxY,
      capacity: count,
      attr,
      lastUsedFrame: this.frameCounter,
    };
    this.cache.set(key, entry);
    return entry;
  }

  /**
   * Conservative terrain ridge occlusion: checks 3 points along sightline from camera
   * to chunk center; if an intervening hill stands >= 0.7m above the top of the chunk's grass,
   * the chunk is safely occluded.
   */
  private isHiddenBehindHill(
    camPos: THREE.Vector3,
    chunkCenterX: number,
    chunkCenterZ: number,
    chunkTopY: number,
    dist: number,
  ): boolean {
    if (dist < 38) return false;
    const steps = 3;
    for (let s = 1; s <= steps; s++) {
      const f = s / (steps + 1);
      const rx = camPos.x + (chunkCenterX - camPos.x) * f;
      const rz = camPos.z + (chunkCenterZ - camPos.z) * f;
      const rayY = camPos.y + (chunkTopY - camPos.y) * f;
      if (groundHeightAt(rx, rz) > rayY + 0.75) {
        return true;
      }
    }
    return false;
  }

  public update(
    camera: THREE.Camera,
    quality: QualityParameters,
    densityOverrideMult: number,
    lodScaleMult: number,
    drawDistOverride: number | null,
  ): VegetationStats {
    this.frameCounter++;
    const prepStart = performance.now();

    camera.updateMatrixWorld();
    this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);

    const drawRadius = drawDistOverride ?? quality.grassRadius;
    const lod0Dist = quality.grassLod0Dist * lodScaleMult;
    const lod1Dist = quality.grassLod1Dist * lodScaleMult;
    const lod2Dist = quality.grassLod2Dist * lodScaleMult;

    // Respect manual grassCount slider overrides smoothly relative to Ultra/High budget
    const budgetRatio = Math.max(0.45, Math.min(1.5, quality.grassCount / 145000));
    const effectiveDensity = Math.max(
      0.25,
      Math.min(
        2.5,
        (this.stressMultiplier > 1.01
          ? this.stressMultiplier
          : quality.grassDensityScale * (0.45 + 0.55 * budgetRatio)) * densityOverrideMult,
      ),
    );

    const camX = camera.position.x;
    const camZ = camera.position.z;
    const maxChunkIdx = Math.floor(WORLD_HALF_EXTENT / GRASS_CHUNK_SIZE);
    const chunkRadius = Math.ceil((drawRadius + GRASS_CHUNK_SIZE) / GRASS_CHUNK_SIZE);
    const camCx = Math.floor(camX / GRASS_CHUNK_SIZE);
    const camCz = Math.floor(camZ / GRASS_CHUNK_SIZE);

    let slotIdx = 0;
    let totalGeneratedBlades = 0;
    let visibleBlades = 0;
    let totalChunksInRange = 0;
    let lod0Chunks = 0;
    let lod1Chunks = 0;
    let lod2Chunks = 0;
    let lod3Chunks = 0;
    let totalTris = 0;

    // Gather chunks in range and sort nearest-first so foreground slots never starve
    const candidates: Array<{ cx: number; cz: number; dist: number }> = [];
    const maxDistSq = (drawRadius + GRASS_CHUNK_SIZE * 0.72) ** 2;

    for (let dz = -chunkRadius; dz <= chunkRadius; dz++) {
      const cz = camCz + dz;
      if (cz < -maxChunkIdx || cz >= maxChunkIdx) continue;
      const centerZ = (cz + 0.5) * GRASS_CHUNK_SIZE;

      for (let dx = -chunkRadius; dx <= chunkRadius; dx++) {
        const cx = camCx + dx;
        if (cx < -maxChunkIdx || cx >= maxChunkIdx) continue;
        const centerX = (cx + 0.5) * GRASS_CHUNK_SIZE;

        const ddx = centerX - camX;
        const ddz = centerZ - camZ;
        const distSq = ddx * ddx + ddz * ddz;
        if (distSq > maxDistSq) continue;

        totalChunksInRange++;
        candidates.push({ cx, cz, dist: Math.sqrt(distSq) });
      }
    }

    candidates.sort((a, b) => a.dist - b.dist);

    let boundIdx = 0;
    const showBounds = this.boundsGroup.visible;

    for (let i = 0; i < candidates.length && slotIdx < MAX_VISIBLE_SLOTS; i++) {
      const { cx, cz, dist } = candidates[i];
      const chunk = this.getOrCreateChunk(cx, cz);
      totalGeneratedBlades += chunk.capacity;

      // Nearest horizontal point from camera to chunk bounds for crisp LOD boundary selection
      const nearX = Math.max(chunk.originX, Math.min(chunk.originX + GRASS_CHUNK_SIZE, camX));
      const nearZ = Math.max(chunk.originZ, Math.min(chunk.originZ + GRASS_CHUNK_SIZE, camZ));
      const edgeDist = Math.hypot(nearX - camX, nearZ - camZ);
      if (edgeDist > drawRadius) continue;

      this.tmpBox.min.set(chunk.originX - 0.5, chunk.minY - 0.15, chunk.originZ - 0.5);
      this.tmpBox.max.set(
        chunk.originX + GRASS_CHUNK_SIZE + 0.5,
        chunk.maxY + 1.05,
        chunk.originZ + GRASS_CHUNK_SIZE + 0.5,
      );

      if (!this.frustum.intersectsBox(this.tmpBox)) continue;

      const centerX = chunk.originX + GRASS_CHUNK_SIZE * 0.5;
      const centerZ = chunk.originZ + GRASS_CHUNK_SIZE * 0.5;
      if (this.isHiddenBehindHill(camera.position, centerX, centerZ, chunk.maxY + 0.95, dist)) {
        continue;
      }

      // Select hierarchical LOD level
      let lodLevel: 0 | 1 | 2 | 3;
      let densityFrac: number;
      let baseGeo: THREE.BufferGeometry;

      if (edgeDist <= lod0Dist) {
        lodLevel = 0;
        densityFrac = 1.0;
        baseGeo = this.lodSet.lod0;
        lod0Chunks++;
      } else if (edgeDist <= lod1Dist) {
        lodLevel = 1;
        densityFrac = 0.52;
        baseGeo = this.lodSet.lod1;
        lod1Chunks++;
      } else if (edgeDist <= lod2Dist) {
        lodLevel = 2;
        densityFrac = 0.24;
        baseGeo = this.lodSet.lod2;
        lod2Chunks++;
      } else {
        lodLevel = 3;
        densityFrac = 0.095;
        baseGeo = this.lodSet.lod3;
        lod3Chunks++;
      }

      const instanceCount = Math.max(
        40,
        Math.min(chunk.capacity, Math.round(chunk.capacity * densityFrac * Math.min(1.35, effectiveDensity))),
      );

      const slot = this.slots[slotIdx++];
      slot.geo.index = baseGeo.index;
      slot.geo.attributes.position = baseGeo.attributes.position;
      slot.geo.attributes.uv = baseGeo.attributes.uv;
      slot.geo.setAttribute('aBladeData', chunk.attr);
      slot.geo.instanceCount = instanceCount;

      slot.mesh.material = this.materials[lodLevel];
      slot.mesh.position.set(chunk.originX, 0, chunk.originZ);
      slot.mesh.visible = true;

      const trisPerInstance = (baseGeo.index?.count ?? 6) / 3;
      totalTris += instanceCount * trisPerInstance;
      visibleBlades += instanceCount;

      if (showBounds) {
        let helper = this.boundHelpers[boundIdx];
        if (!helper) {
          helper = new THREE.LineSegments(this.boundBoxGeo, this.boundBoxMat);
          this.boundsGroup.add(helper);
          this.boundHelpers.push(helper);
        }
        const hSpan = Math.max(0.5, chunk.maxY - chunk.minY + 0.9);
        helper.position.set(
          centerX,
          chunk.minY + hSpan * 0.5,
          centerZ,
        );
        helper.scale.set(1, hSpan, 1);
        helper.visible = true;
        boundIdx++;
      }
    }

    // Hide unused pooled mesh slots and bounding helpers
    for (let i = slotIdx; i < MAX_VISIBLE_SLOTS; i++) {
      this.slots[i].mesh.visible = false;
    }
    for (let i = boundIdx; i < this.boundHelpers.length; i++) {
      this.boundHelpers[i].visible = false;
    }

    const prepMs = Math.round((performance.now() - prepStart) * 100) / 100;
    let residentBlades = 0;
    for (const c of this.cache.values()) residentBlades += c.capacity;

    this.latestStats = {
      totalGeneratedBlades: totalChunksInRange * this.chunkCapacity,
      residentBlades,
      visibleBlades,
      submittedBlades: visibleBlades,
      visibleChunks: slotIdx,
      totalChunksInRange,
      lod0Chunks,
      lod1Chunks,
      lod2Chunks,
      lod3Chunks,
      vegetationDrawCalls: slotIdx,
      vegetationTriangles: Math.round(totalTris),
      chunkPrepMs: prepMs,
    };

    return this.latestStats;
  }

  public getStats(): VegetationStats {
    return this.latestStats;
  }

  public dispose(): void {
    for (const slot of this.slots) {
      slot.geo.dispose();
    }
    this.boundBoxGeo.dispose();
    this.boundBoxMat.dispose();
    this.cache.clear();
  }
}
