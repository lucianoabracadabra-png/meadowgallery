import type { ArtworkEditSettings } from '../types/exhibition';

export interface DecodedImageInfo {
  width: number;
  height: number;
  bitmap?: ImageBitmap;
  image?: HTMLImageElement;
}

export async function decodeBlobToImage(blob: Blob): Promise<DecodedImageInfo> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      return { width: bitmap.width, height: bitmap.height, bitmap };
    } catch {
      // Fallback to HTMLImageElement if createImageBitmap fails on exotic format
    }
  }

  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth, height: img.naturalHeight, image: img });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Unsupported or corrupted image file'));
    };
    img.src = url;
  });
}

function createCanvas2D(
  width: number,
  height: number,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d', { alpha: false, colorSpace: 'srgb' });
  if (!ctx) throw new Error('Could not acquire 2D canvas context');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

/**
 * Renders the non-destructively edited (rotated, zoomed, panned, cropped) artwork
 * onto a target HTMLCanvasElement sized proportionally to its physical dimensions.
 */
export async function renderEditedArtworkCanvas(
  blob: Blob,
  edit: ArtworkEditSettings,
  maxOutputDimension = 1536,
): Promise<HTMLCanvasElement> {
  const decoded = await decodeBlobToImage(blob);
  const srcW = decoded.width;
  const srcH = decoded.height;
  const drawable: CanvasImageSource = (decoded.bitmap ?? decoded.image)!;

  try {
    const rad = (edit.rotationDeg * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));

    // Step 1: Rotate source image onto an intermediate canvas (at bounded resolution for fast non-blocking processing)
    const maxIntermediate = Math.min(2400, Math.max(srcW, srcH));
    const downscale = Math.max(srcW, srcH) > maxIntermediate ? maxIntermediate / Math.max(srcW, srcH) : 1;
    const sw = Math.max(1, Math.round(srcW * downscale));
    const sh = Math.max(1, Math.round(srcH * downscale));

    const rotW = Math.max(1, Math.round(sw * cos + sh * sin));
    const rotH = Math.max(1, Math.round(sw * sin + sh * cos));

    const { canvas: rotCanvas, ctx: rotCtx } = createCanvas2D(rotW, rotH);
    rotCtx.fillStyle = '#f5f2eb';
    rotCtx.fillRect(0, 0, rotW, rotH);
    rotCtx.translate(rotW / 2, rotH / 2);
    rotCtx.rotate(rad);
    rotCtx.drawImage(drawable, -sw / 2, -sh / 2, sw, sh);

    // Step 2: Crop according to edit.crop and output at exact physical aspect ratio
    const cropX = Math.max(0, edit.crop.x * rotW);
    const cropY = Math.max(0, edit.crop.y * rotH);
    const cropW = Math.max(2, edit.crop.width * rotW);
    const cropH = Math.max(2, edit.crop.height * rotH);

    const physicalAspect = Math.max(0.1, edit.widthCm / Math.max(1, edit.heightCm));
    let outW: number;
    let outH: number;
    if (physicalAspect >= 1) {
      outW = Math.min(maxOutputDimension, Math.max(256, Math.round(cropW)));
      outH = Math.max(64, Math.round(outW / physicalAspect));
    } else {
      outH = Math.min(maxOutputDimension, Math.max(256, Math.round(cropH)));
      outW = Math.max(64, Math.round(outH * physicalAspect));
    }

    const { canvas: outCanvas, ctx: outCtx } = createCanvas2D(outW, outH);
    outCtx.fillStyle = '#f5f2eb';
    outCtx.fillRect(0, 0, outW, outH);
    outCtx.drawImage(rotCanvas, cropX, cropY, cropW, cropH, 0, 0, outW, outH);

    return outCanvas;
  } finally {
    decoded.bitmap?.close();
  }
}

export async function generateThumbnailBlob(
  blob: Blob,
  edit: ArtworkEditSettings,
  maxSide = 320,
): Promise<Blob> {
  const canvas = await renderEditedArtworkCanvas(blob, edit, maxSide);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error('Failed to encode thumbnail'));
      },
      'image/webp',
      0.86,
    );
  });
}

export function canvasToBlob(canvas: HTMLCanvasElement, mime = 'image/png', quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Canvas encoding failed'));
      },
      mime,
      quality,
    );
  });
}
