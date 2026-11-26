import * as THREE from 'three';

export interface GrassGeometryLodSet {
  /** High-detail V-fold parametric blade (positions store [uSide, t, ribFold]) */
  lod0: THREE.BufferGeometry;
  /** Curved ribbon blade (reduced segments) */
  lod1: THREE.BufferGeometry;
  /** Simplified 2-segment curved blade with slightly fuller base for coverage */
  lod2: THREE.BufferGeometry;
  /** Crossed 2-blade far-field coverage cluster */
  lod3: THREE.BufferGeometry;
  /** Arched tall grass & feather plume stem */
  plume: THREE.BufferGeometry;
  /** Understated 4-petal meadow wildflower on slender stem */
  wildflower: THREE.BufferGeometry;
  dispose: () => void;
}

/**
 * Builds a parametric curved-blade template where:
 *   position.x = lateral side in [-1, 0, +1]
 *   position.y = normalized height t in [0, 1]
 *   position.z = V-fold center rib depth (1 at center rib, 0 at outer edges)
 * Actual quadratic Bézier curve, width taper, twist, and wind bend are computed in the vertex shader.
 */
function createParametricBlade(segments: number, useVFold: boolean): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  if (useVFold) {
    // 3 vertices per row (left, center rib, right) tapering to 1 tip vertex
    for (let i = 0; i < segments; i++) {
      const t = i / segments;
      positions.push(-1, t, 0);
      positions.push(0, t, 1);
      positions.push(1, t, 0);
      uvs.push(0, t, 0.5, t, 1, t);
    }
    // Tip vertex
    positions.push(0, 1, 0.35);
    uvs.push(0.5, 1);

    for (let i = 0; i < segments - 1; i++) {
      const r0 = i * 3;
      const r1 = (i + 1) * 3;
      // Left half quad
      indices.push(r0, r0 + 1, r1);
      indices.push(r0 + 1, r1 + 1, r1);
      // Right half quad
      indices.push(r0 + 1, r0 + 2, r1 + 1);
      indices.push(r0 + 2, r1 + 2, r1 + 1);
    }
    const lastRow = (segments - 1) * 3;
    const tip = segments * 3;
    indices.push(lastRow, lastRow + 1, tip);
    indices.push(lastRow + 1, lastRow + 2, tip);
  } else {
    // 2 vertices per row tapering to a crisp single tip vertex
    for (let i = 0; i < segments; i++) {
      const t = i / segments;
      positions.push(-1, t, 0);
      positions.push(1, t, 0);
      uvs.push(0, t, 1, t);
    }
    positions.push(0, 1, 0);
    uvs.push(0.5, 1);

    for (let i = 0; i < segments - 1; i++) {
      const r0 = i * 2;
      const r1 = (i + 1) * 2;
      indices.push(r0, r0 + 1, r1);
      indices.push(r0 + 1, r1 + 1, r1);
    }
    const lastRow = (segments - 1) * 2;
    const tip = segments * 2;
    indices.push(lastRow, lastRow + 1, tip);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Far-field crossed coverage cluster (2 crossed single-segment curved cards = 4 triangles)
 * so blades remain visible from any azimuth without widening a single card artificially.
 * Encodes card rotation index in position.z (0 or 1).
 */
function createCrossedClusterGeometry(): THREE.BufferGeometry {
  const positions = new Float32Array([
    // Card A (side -1..1, z=0)
    -1.0, 0.0, 0.0,
     1.0, 0.0, 0.0,
    -0.65, 0.6, 0.0,
     0.65, 0.6, 0.0,
     0.0, 1.0, 0.0,
    // Card B (rotated in shader via z=2.0 marker)
    -1.0, 0.0, 2.0,
     1.0, 0.0, 2.0,
    -0.65, 0.6, 2.0,
     0.65, 0.6, 2.0,
     0.0, 1.0, 2.0,
  ]);
  const uvs = new Float32Array([
    0, 0, 1, 0, 0.15, 0.6, 0.85, 0.6, 0.5, 1,
    0, 0, 1, 0, 0.15, 0.6, 0.85, 0.6, 0.5, 1,
  ]);
  const indices = [
    0, 1, 2, 1, 3, 2, 2, 3, 4,
    5, 6, 7, 6, 8, 7, 7, 8, 9,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function createTallPlumeGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const segs = 6;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const isPlume = t > 0.54;
    const width = isPlume
      ? Math.sin(((t - 0.54) / 0.46) * Math.PI) * 0.072 + 0.011
      : 0.013 * (1 - t * 0.25);
    const curveZ = t * t * 0.24;

    positions.push(-width * 0.5, t, curveZ);
    positions.push(width * 0.5, t, curveZ);
    uvs.push(0, t, 1, t);
  }

  for (let i = 0; i < segs; i++) {
    const b0 = i * 2;
    indices.push(b0, b0 + 1, b0 + 2);
    indices.push(b0 + 1, b0 + 3, b0 + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

function createWildflowerGeometry(): THREE.BufferGeometry {
  // Slender stem + delicate 4-petal crossed blossom cup
  const positions = new Float32Array([
    // Stem
    -0.006, 0.0, 0.0,
     0.006, 0.0, 0.0,
    -0.005, 0.84, 0.03,
     0.005, 0.84, 0.03,
    // Crossed blossom petals A
    -0.044, 0.85, 0.068,
     0.044, 0.85, 0.068,
     0.044, 0.88, -0.012,
    -0.044, 0.88, -0.012,
    // Crossed blossom petals B (angled slightly)
     0.0, 0.86, 0.074,
     0.0, 0.86, -0.014,
     0.036, 0.90, 0.03,
    -0.036, 0.90, 0.03,
  ]);
  const uvs = new Float32Array([
    0, 0, 1, 0, 0, 0.82, 1, 0.82,
    0, 0.92, 1, 0.92, 1, 1, 0, 1,
    0, 0.94, 1, 0.94, 1, 1, 0, 1,
  ]);
  const indices = [
    0, 1, 2, 1, 3, 2,
    4, 5, 6, 4, 6, 7,
    8, 10, 9, 8, 9, 11,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

export function createGrassGeometryLodSet(lod0Segments = 5): GrassGeometryLodSet {
  const seg0 = Math.max(3, Math.min(6, Math.round(lod0Segments)));
  const lod0 = createParametricBlade(seg0, true);
  const lod1 = createParametricBlade(3, false);
  const lod2 = createParametricBlade(2, false);
  const lod3 = createCrossedClusterGeometry();
  const plume = createTallPlumeGeometry();
  const wildflower = createWildflowerGeometry();

  return {
    lod0,
    lod1,
    lod2,
    lod3,
    plume,
    wildflower,
    dispose: () => {
      lod0.dispose();
      lod1.dispose();
      lod2.dispose();
      lod3.dispose();
      plume.dispose();
      wildflower.dispose();
    },
  };
}
