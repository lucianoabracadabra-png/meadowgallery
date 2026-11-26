import * as THREE from 'three';
import { resolveMovementCollisions } from '../core/collision';
import { clamp } from '../core/math';
import { groundHeightAt, type TerrainSculptParams } from '../core/terrainMath';
import type { EaselCollider, TreeCollider } from '../types/exhibition';

const EYE_HEIGHT_METERS = 1.65;
const WALK_SPEED = 2.6;
const BRISK_SPEED = 5.2;
const PLAYER_RADIUS = 0.42;

function smoothedWalkingGroundHeight(
  x: number,
  z: number,
  params?: TerrainSculptParams,
): number {
  const c = groundHeightAt(x, z, params);
  const r = 0.75;
  const avg =
    0.4 * c +
    0.15 *
      (groundHeightAt(x + r, z, params) +
        groundHeightAt(x - r, z, params) +
        groundHeightAt(x, z + r, params) +
        groundHeightAt(x, z - r, params));
  return avg;
}

export interface NavigationController {
  update: (
    deltaSec: number,
    trees: TreeCollider[],
    easels: EaselCollider[],
    terrainParams?: TerrainSculptParams,
  ) => void;
  setEnabled: (enabled: boolean) => void;
  releasePointerLock: () => void;
  setPose: (x: number, z: number, yaw: number, pitch: number, terrainParams?: TerrainSculptParams) => void;
  getState: () => {
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    isPointerLocked: boolean;
  };
  dispose: () => void;
}

export function createNavigationController(
  camera: THREE.PerspectiveCamera,
  canvas: HTMLCanvasElement,
  onFirstInteract?: () => void,
): NavigationController {
  // Spawn at open meadow promenade facing gently north-northwest toward initial easels & hero trees
  let posX = 0;
  let posZ = 4.2;
  let smoothY = groundHeightAt(posX, posZ) + EYE_HEIGHT_METERS;
  let yaw = 0.08; // slightly angled across meadow vista
  let pitch = -0.02;

  let velX = 0;
  let velZ = 0;
  let enabled = true;
  let interacted = false;

  const keys = new Set<string>();
  let isPointerLocked = false;
  let skipLockedMoves = 0;
  let mouseDragging = false;
  let lastMouseX = 0;
  let lastMouseY = 0;

  // Multi-touch state: left half of viewport = walk vector, right half = look delta
  let moveTouchId: number | null = null;
  let moveOriginX = 0;
  let moveOriginY = 0;
  let moveDeltaX = 0;
  let moveDeltaY = 0;

  let lookTouchId: number | null = null;
  let lookLastX = 0;
  let lookLastY = 0;

  const markInteracted = () => {
    if (!interacted) {
      interacted = true;
      onFirstInteract?.();
    }
  };

  const applyCameraPose = () => {
    camera.position.set(posX, smoothY, posZ);
    camera.rotation.order = 'YXZ';
    camera.rotation.y = yaw;
    camera.rotation.x = pitch;
    camera.rotation.z = 0;
  };
  applyCameraPose();

  const onKeyDown = (e: KeyboardEvent) => {
    if (!enabled) return;
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement
    ) {
      return;
    }
    const code = e.code;
    if (
      code === 'KeyW' ||
      code === 'KeyA' ||
      code === 'KeyS' ||
      code === 'KeyD' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'ShiftLeft' ||
      code === 'ShiftRight'
    ) {
      keys.add(code);
      markInteracted();
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    keys.delete(e.code);
  };

  const onWindowBlur = () => {
    keys.clear();
    mouseDragging = false;
    moveTouchId = null;
    lookTouchId = null;
    moveDeltaX = 0;
    moveDeltaY = 0;
  };

  const onPointerLockChange = () => {
    isPointerLocked = document.pointerLockElement === canvas;
    if (isPointerLocked) {
      // Ignore the initial warp delta that Chromium/Firefox emit right after locking
      skipLockedMoves = 2;
    }
  };

  const onMouseDown = (e: MouseEvent) => {
    if (!enabled) return;
    if (e.button !== 0) return;
    markInteracted();
    mouseDragging = true;
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;

    // Request pointer lock cleanly on desktop click (with drag fallback if declined/sandboxed)
    if (
      typeof canvas.requestPointerLock === 'function' &&
      document.pointerLockElement !== canvas &&
      !('ontouchstart' in window && navigator.maxTouchPoints > 0)
    ) {
      try {
        const res = canvas.requestPointerLock() as unknown;
        if (res && typeof (res as Promise<void>).catch === 'function') {
          (res as Promise<void>).catch(() => {
            // Drag-look fallback remains active automatically
          });
        }
      } catch {
        // Fallback drag-look works seamlessly
      }
    }
  };

  const onMouseUp = () => {
    mouseDragging = false;
  };

  const onMouseMove = (e: MouseEvent) => {
    if (!enabled) return;
    const sensitivity = 0.0021;

    if (isPointerLocked) {
      if (skipLockedMoves > 0) {
        skipLockedMoves--;
        return;
      }
      // Guard against browser cursor-recentering spikes
      if (Math.abs(e.movementX) > 220 || Math.abs(e.movementY) > 220) {
        return;
      }
      const mx = clamp(e.movementX, -120, 120);
      const my = clamp(e.movementY, -120, 120);
      yaw -= mx * sensitivity;
      pitch = clamp(pitch - my * sensitivity, -1.25, 1.25);
    } else if (mouseDragging) {
      const dx = clamp(e.clientX - lastMouseX, -140, 140);
      const dy = clamp(e.clientY - lastMouseY, -140, 140);
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      yaw -= dx * sensitivity * 1.35;
      pitch = clamp(pitch - dy * sensitivity * 1.35, -1.25, 1.25);
    }
  };

  const onTouchStart = (e: TouchEvent) => {
    if (!enabled) return;
    e.preventDefault();
    markInteracted();
    const halfWidth = window.innerWidth * 0.5;

    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.clientX < halfWidth && moveTouchId === null) {
        moveTouchId = t.identifier;
        moveOriginX = t.clientX;
        moveOriginY = t.clientY;
        moveDeltaX = 0;
        moveDeltaY = 0;
      } else if (t.clientX >= halfWidth && lookTouchId === null) {
        lookTouchId = t.identifier;
        lookLastX = t.clientX;
        lookLastY = t.clientY;
      }
    }
  };

  const onTouchMove = (e: TouchEvent) => {
    if (!enabled) return;
    e.preventDefault();
    const touchSensitivity = 0.0042;
    const maxJoystickPx = 56;

    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === moveTouchId) {
        moveDeltaX = clamp((t.clientX - moveOriginX) / maxJoystickPx, -1, 1);
        moveDeltaY = clamp((t.clientY - moveOriginY) / maxJoystickPx, -1, 1);
      } else if (t.identifier === lookTouchId) {
        const dx = t.clientX - lookLastX;
        const dy = t.clientY - lookLastY;
        lookLastX = t.clientX;
        lookLastY = t.clientY;
        yaw -= dx * touchSensitivity;
        pitch = clamp(pitch - dy * touchSensitivity, -1.25, 1.25);
      }
    }
  };

  const onTouchEnd = (e: TouchEvent) => {
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === moveTouchId) {
        moveTouchId = null;
        moveDeltaX = 0;
        moveDeltaY = 0;
      } else if (t.identifier === lookTouchId) {
        lookTouchId = null;
      }
    }
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);
  document.addEventListener('pointerlockchange', onPointerLockChange);
  canvas.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mouseup', onMouseUp);
  window.addEventListener('mousemove', onMouseMove);
  canvas.addEventListener('touchstart', onTouchStart, { passive: false });
  canvas.addEventListener('touchmove', onTouchMove, { passive: false });
  canvas.addEventListener('touchend', onTouchEnd, { passive: false });
  canvas.addEventListener('touchcancel', onTouchEnd, { passive: false });

  return {
    update: (deltaSec, trees, easels, terrainParams) => {
      const dt = Math.min(deltaSec, 0.08);
      let inputForward = 0;
      let inputRight = 0;

      if (enabled) {
        if (keys.has('KeyW') || keys.has('ArrowUp')) inputForward += 1;
        if (keys.has('KeyS') || keys.has('ArrowDown')) inputForward -= 1;
        if (keys.has('KeyD') || keys.has('ArrowRight')) inputRight += 1;
        if (keys.has('KeyA') || keys.has('ArrowLeft')) inputRight -= 1;

        if (moveTouchId !== null) {
          inputRight += moveDeltaX;
          inputForward -= moveDeltaY;
        }
      }

      const len = Math.hypot(inputForward, inputRight);
      if (len > 1) {
        inputForward /= len;
        inputRight /= len;
      }

      const isBrisk = keys.has('ShiftLeft') || keys.has('ShiftRight');
      const speed = isBrisk ? BRISK_SPEED : WALK_SPEED;

      // Forward direction in XZ plane for Three.js camera (yaw=0 looks along -Z)
      const fwdX = -Math.sin(yaw);
      const fwdZ = -Math.cos(yaw);
      const rightX = Math.cos(yaw);
      const rightZ = -Math.sin(yaw);

      const targetVelX = (fwdX * inputForward + rightX * inputRight) * speed;
      const targetVelZ = (fwdZ * inputForward + rightZ * inputRight) * speed;

      // Smooth acceleration & deceleration (frame-rate independent exponential damping)
      const accelLambda = len > 0.01 ? 10.5 : 8.5;
      const blend = 1 - Math.exp(-accelLambda * dt);
      velX += (targetVelX - velX) * blend;
      velZ += (targetVelZ - velZ) * blend;

      const nextX = posX + velX * dt;
      const nextZ = posZ + velZ * dt;

      const resolved = resolveMovementCollisions(
        nextX,
        nextZ,
        PLAYER_RADIUS,
        trees,
        easels,
      );
      posX = resolved.x;
      posZ = resolved.z;

      // Gentle broad-footprint ground-following eye height smoothing over rolling hills
      const targetY =
        smoothedWalkingGroundHeight(posX, posZ, terrainParams) + EYE_HEIGHT_METERS;
      const yBlend = 1 - Math.exp(-9.5 * dt);
      smoothY += (targetY - smoothY) * yBlend;

      applyCameraPose();
    },

    setEnabled: (nextEnabled) => {
      enabled = nextEnabled;
      if (!nextEnabled) {
        keys.clear();
        mouseDragging = false;
        moveTouchId = null;
        lookTouchId = null;
        moveDeltaX = 0;
        moveDeltaY = 0;
        if (document.pointerLockElement === canvas) {
          document.exitPointerLock?.();
        }
      }
    },

    releasePointerLock: () => {
      if (document.pointerLockElement === canvas) {
        document.exitPointerLock?.();
      }
    },

    setPose: (x, z, nextYaw, nextPitch, terrainParams) => {
      posX = x;
      posZ = z;
      velX = 0;
      velZ = 0;
      yaw = nextYaw;
      pitch = clamp(nextPitch, -1.25, 1.25);
      smoothY = smoothedWalkingGroundHeight(x, z, terrainParams) + EYE_HEIGHT_METERS;
      applyCameraPose();
    },

    getState: () => ({
      x: posX,
      y: smoothY,
      z: posZ,
      yaw,
      pitch,
      isPointerLocked,
    }),

    dispose: () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('pointerlockchange', onPointerLockChange);
      canvas.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      canvas.removeEventListener('touchstart', onTouchStart);
      canvas.removeEventListener('touchmove', onTouchMove);
      canvas.removeEventListener('touchend', onTouchEnd);
      canvas.removeEventListener('touchcancel', onTouchEnd);
      if (document.pointerLockElement === canvas) {
        document.exitPointerLock?.();
      }
    },
  };
}
