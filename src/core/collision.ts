import type { EaselCollider, TreeCollider } from '../types/exhibition';

export interface PlayerPosition2D {
  x: number;
  z: number;
}

/**
 * Resolves smooth circle-vs-circle and circle-vs-OBB collisions for ground-constrained
 * human walking, allowing gentle wall-sliding without snagging or bounce.
 */
export function resolveMovementCollisions(
  x: number,
  z: number,
  playerRadius: number,
  trees: TreeCollider[],
  easels: EaselCollider[],
  worldMaxRadius = 260,
): PlayerPosition2D {
  let px = x;
  let pz = z;

  // Two relaxation passes prevent corner tunneling when wedged between props
  for (let pass = 0; pass < 2; pass++) {
    // 1. Tree trunks (circle-vs-circle)
    for (let i = 0; i < trees.length; i++) {
      const t = trees[i];
      const dx = px - t.x;
      const dz = pz - t.z;
      const minDist = playerRadius + t.radius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist) {
        const dist = Math.sqrt(distSq);
        if (dist > 0.0001) {
          const push = minDist - dist;
          px += (dx / dist) * push;
          pz += (dz / dist) * push;
        } else {
          px += minDist;
        }
      }
    }

    // 2. Easels (circle-vs-oriented-bounding-box in XZ plane)
    for (let i = 0; i < easels.length; i++) {
      const e = easels[i];
      const dx = px - e.x;
      const dz = pz - e.z;
      // Fast coarse reject
      const maxExtent = Math.max(e.halfWidth, e.halfDepth) + playerRadius + 0.5;
      if (Math.abs(dx) > maxExtent || Math.abs(dz) > maxExtent) continue;

      const cosY = Math.cos(e.yaw);
      const sinY = Math.sin(e.yaw);
      // Transform player delta into easel local space (local +Z is front normal)
      const localX = dx * cosY - dz * sinY;
      const localZ = dx * sinY + dz * cosY;

      const clampedX = Math.max(-e.halfWidth, Math.min(e.halfWidth, localX));
      const clampedZ = Math.max(-e.halfDepth, Math.min(e.halfDepth, localZ));

      const diffX = localX - clampedX;
      const diffZ = localZ - clampedZ;
      const distSq = diffX * diffX + diffZ * diffZ;

      if (distSq < playerRadius * playerRadius) {
        let pushLocalX = 0;
        let pushLocalZ = 0;

        if (distSq > 0.000001) {
          const dist = Math.sqrt(distSq);
          const overlap = playerRadius - dist;
          pushLocalX = (diffX / dist) * overlap;
          pushLocalZ = (diffZ / dist) * overlap;
        } else {
          // Inside box: push out along nearest edge
          const penX = e.halfWidth - Math.abs(localX);
          const penZ = e.halfDepth - Math.abs(localZ);
          if (penX < penZ) {
            pushLocalX = (localX >= 0 ? 1 : -1) * (penX + playerRadius);
          } else {
            pushLocalZ = (localZ >= 0 ? 1 : -1) * (penZ + playerRadius);
          }
        }

        // Rotate push back to world XZ
        px += pushLocalX * cosY + pushLocalZ * sinY;
        pz += -pushLocalX * sinY + pushLocalZ * cosY;
      }
    }
  }

  // 3. Soft circular meadow perimeter far from the gallery core
  const r = Math.hypot(px, pz);
  if (r > worldMaxRadius) {
    const scale = worldMaxRadius / r;
    px *= scale;
    pz *= scale;
  }

  return { x: px, z: pz };
}
