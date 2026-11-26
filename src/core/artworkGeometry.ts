import { clamp } from './math';
import type {
  AspectPreset,
  ArtworkEditSettings,
  ArtworkOrientation,
  NormalizedCropRect,
} from '../types/exhibition';

export const PRESET_RATIOS: Record<Exclude<AspectPreset, 'original' | 'custom'>, number> = {
  '1:1': 1,
  '3:2': 3 / 2,
  '4:3': 4 / 3,
  '5:4': 5 / 4,
  '16:9': 16 / 9,
  '21:9': 21 / 9,
};

export const MIN_DIMENSION_CM = 15;
export const MAX_DIMENSION_CM = 400;

export function cmToMeters(cm: number): number {
  return cm / 100;
}

export function clampDimensionCm(cm: number): number {
  if (!Number.isFinite(cm)) return 80;
  return Math.round(clamp(cm, MIN_DIMENSION_CM, MAX_DIMENSION_CM) * 10) / 10;
}

/**
 * Compute rotated image dimensions (bounding box of source pixels after rotationDeg)
 * or orthogonal orientation ratio.
 */
export function getEffectiveSourceSize(
  naturalWidth: number,
  naturalHeight: number,
  rotationDeg: number,
): { width: number; height: number } {
  const nw = Math.max(1, naturalWidth);
  const nh = Math.max(1, naturalHeight);
  const rad = (rotationDeg * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  // If orthogonal multiple of 90, exact swap; otherwise inscribed axis-aligned canvas size
  const isRightAngle = Math.abs(rotationDeg % 90) < 0.001;
  if (isRightAngle) {
    const turns = Math.round(rotationDeg / 90) % 2;
    return Math.abs(turns) === 1 ? { width: nh, height: nw } : { width: nw, height: nh };
  }
  return {
    width: nw * c + nh * s,
    height: nw * s + nh * c,
  };
}

export function getPresetAspectRatio(
  preset: AspectPreset,
  orientation: ArtworkOrientation,
  naturalWidth: number,
  naturalHeight: number,
  widthCm: number,
  heightCm: number,
  rotationDeg = 0,
): number {
  if (preset === 'custom') {
    const w = Math.max(1, widthCm);
    const h = Math.max(1, heightCm);
    return w / h;
  }

  let baseRatio: number;
  if (preset === 'original') {
    const eff = getEffectiveSourceSize(naturalWidth, naturalHeight, rotationDeg);
    baseRatio = eff.width / eff.height;
    // Allow explicit orientation override even for original
    if (orientation === 'landscape' && baseRatio < 1) baseRatio = 1 / baseRatio;
    if (orientation === 'portrait' && baseRatio > 1) baseRatio = 1 / baseRatio;
    return baseRatio;
  }

  baseRatio = PRESET_RATIOS[preset];
  if (baseRatio === 1) return 1;
  return orientation === 'portrait' ? 1 / baseRatio : baseRatio;
}

/**
 * Computes a normalized crop rectangle centered with pan & zoom, constrained to [0, 1]
 * matching the target aspect ratio relative to the rotated source image.
 */
export function computeCropRect(
  sourceWidth: number,
  sourceHeight: number,
  targetAspectRatio: number,
  zoom: number,
  panX: number,
  panY: number,
): NormalizedCropRect {
  const sw = Math.max(1, sourceWidth);
  const sh = Math.max(1, sourceHeight);
  const sourceAspect = sw / sh;
  const safeAspect = clamp(targetAspectRatio, 0.15, 6);
  const safeZoom = clamp(zoom, 1, 8);

  let baseW: number;
  let baseH: number;

  if (sourceAspect > safeAspect) {
    // Source is wider than target crop
    baseH = 1;
    baseW = safeAspect / sourceAspect;
  } else {
    // Source is taller than target crop
    baseW = 1;
    baseH = sourceAspect / safeAspect;
  }

  const width = clamp(baseW / safeZoom, 0.02, 1);
  const height = clamp(baseH / safeZoom, 0.02, 1);

  const maxOffsetX = Math.max(0, (1 - width) * 0.5);
  const maxOffsetY = Math.max(0, (1 - height) * 0.5);

  const cx = 0.5 + clamp(panX, -1, 1) * maxOffsetX;
  const cy = 0.5 + clamp(panY, -1, 1) * maxOffsetY;

  return {
    x: clamp(cx - width * 0.5, 0, 1 - width),
    y: clamp(cy - height * 0.5, 0, 1 - height),
    width,
    height,
  };
}

/**
 * Default physical dimensions in cm for a newly uploaded image.
 * Scales sensibly around ~70-120 cm depending on aspect ratio.
 */
export function createDefaultArtworkEdit(
  naturalWidth: number,
  naturalHeight: number,
): ArtworkEditSettings {
  const w = Math.max(1, naturalWidth);
  const h = Math.max(1, naturalHeight);
  const ratio = w / h;
  const orientation: ArtworkOrientation = ratio >= 1 ? 'landscape' : 'portrait';

  let widthCm: number;
  let heightCm: number;
  if (ratio >= 1) {
    widthCm = Math.round(clamp(85 * Math.sqrt(ratio), 55, 160));
    heightCm = Math.round(clamp(widthCm / ratio, MIN_DIMENSION_CM, MAX_DIMENSION_CM));
  } else {
    heightCm = Math.round(clamp(85 / Math.sqrt(ratio), 55, 150));
    widthCm = Math.round(clamp(heightCm * ratio, MIN_DIMENSION_CM, MAX_DIMENSION_CM));
  }

  const crop = computeCropRect(w, h, widthCm / heightCm, 1, 0, 0);

  return {
    aspectPreset: 'original',
    orientation,
    lockAspect: true,
    widthCm,
    heightCm,
    panX: 0,
    panY: 0,
    zoom: 1,
    rotationDeg: 0,
    crop,
    medium: 'canvas',
  };
}

/**
 * Synchronizes physical cm dimensions and crop area cleanly whenever user changes
 * preset, orientation, widthCm, heightCm, zoom, pan, or rotation.
 */
export function synchronizeEditSettings(
  current: ArtworkEditSettings,
  patch: Partial<ArtworkEditSettings>,
  naturalWidth: number,
  naturalHeight: number,
): ArtworkEditSettings {
  const next: ArtworkEditSettings = {
    ...current,
    ...patch,
  };

  const eff = getEffectiveSourceSize(naturalWidth, naturalHeight, next.rotationDeg);

  // If preset changed (to non-custom), adjust physical dimensions preserving area or longest edge
  if (patch.aspectPreset && patch.aspectPreset !== 'custom') {
    const ratio = getPresetAspectRatio(
      next.aspectPreset,
      next.orientation,
      naturalWidth,
      naturalHeight,
      next.widthCm,
      next.heightCm,
      next.rotationDeg,
    );
    const area = current.widthCm * current.heightCm;
    const newW = clampDimensionCm(Math.sqrt(area * ratio));
    const newH = clampDimensionCm(newW / ratio);
    next.widthCm = newW;
    next.heightCm = newH;
  } else if (patch.orientation && next.aspectPreset !== 'custom') {
    const ratio = getPresetAspectRatio(
      next.aspectPreset,
      next.orientation,
      naturalWidth,
      naturalHeight,
      next.widthCm,
      next.heightCm,
      next.rotationDeg,
    );
    const area = current.widthCm * current.heightCm;
    next.widthCm = clampDimensionCm(Math.sqrt(area * ratio));
    next.heightCm = clampDimensionCm(next.widthCm / ratio);
  } else if (patch.orientation && next.aspectPreset === 'custom') {
    const isCurrentlyLandscape = current.widthCm >= current.heightCm;
    if (
      (patch.orientation === 'landscape' && !isCurrentlyLandscape) ||
      (patch.orientation === 'portrait' && isCurrentlyLandscape)
    ) {
      next.widthCm = current.heightCm;
      next.heightCm = current.widthCm;
    }
  } else if (patch.widthCm !== undefined && patch.heightCm === undefined) {
    next.widthCm = clampDimensionCm(patch.widthCm);
    if (next.lockAspect) {
      const targetRatio =
        current.aspectPreset === 'custom'
          ? Math.max(0.15, current.widthCm / Math.max(1, current.heightCm))
          : getPresetAspectRatio(
              next.aspectPreset,
              next.orientation,
              naturalWidth,
              naturalHeight,
              current.widthCm,
              current.heightCm,
              next.rotationDeg,
            );
      next.heightCm = clampDimensionCm(next.widthCm / targetRatio);
    } else {
      next.aspectPreset = 'custom';
      next.orientation = next.widthCm >= next.heightCm ? 'landscape' : 'portrait';
    }
  } else if (patch.heightCm !== undefined && patch.widthCm === undefined) {
    next.heightCm = clampDimensionCm(patch.heightCm);
    if (next.lockAspect) {
      const targetRatio =
        current.aspectPreset === 'custom'
          ? Math.max(0.15, current.widthCm / Math.max(1, current.heightCm))
          : getPresetAspectRatio(
              next.aspectPreset,
              next.orientation,
              naturalWidth,
              naturalHeight,
              current.widthCm,
              current.heightCm,
              next.rotationDeg,
            );
      next.widthCm = clampDimensionCm(next.heightCm * targetRatio);
    } else {
      next.aspectPreset = 'custom';
      next.orientation = next.widthCm >= next.heightCm ? 'landscape' : 'portrait';
    }
  }

  // Always clamp final cm dimensions
  next.widthCm = clampDimensionCm(next.widthCm);
  next.heightCm = clampDimensionCm(next.heightCm);
  next.zoom = clamp(next.zoom, 1, 8);
  next.panX = clamp(next.panX, -1, 1);
  next.panY = clamp(next.panY, -1, 1);
  next.rotationDeg = clamp(next.rotationDeg, -180, 180);

  // Sync crop rectangle automatically to exact physical dimension ratio
  const physicalRatio = next.widthCm / Math.max(1, next.heightCm);
  next.crop = computeCropRect(
    eff.width,
    eff.height,
    physicalRatio,
    next.zoom,
    next.panX,
    next.panY,
  );

  return next;
}
