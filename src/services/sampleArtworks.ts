import { computeCropRect } from '../core/artworkGeometry';
import { mulberry32 } from '../core/math';
import { canvasToBlob } from './imageProcessor';
import type { StoredArtworkRow } from './persistence';

interface SampleDefinition {
  id: string;
  title: string;
  artist: string;
  widthPx: number;
  heightPx: number;
  widthCm: number;
  heightCm: number;
  medium: 'canvas' | 'photo';
  paint: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
}

function drawBrushCloud(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  color: string,
  rng: () => number,
) {
  ctx.save();
  ctx.fillStyle = color;
  for (let i = 0; i < 24; i++) {
    const ox = (rng() - 0.5) * rx * 1.4;
    const oy = (rng() - 0.5) * ry * 0.9;
    const r = (0.25 + rng() * 0.45) * ry;
    ctx.globalAlpha = 0.08 + rng() * 0.14;
    ctx.beginPath();
    ctx.ellipse(cx + ox, cy + oy, r * 1.6, r * 0.85, (rng() - 0.5) * 0.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawTreeCrown(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  trunkH: number,
  rng: () => number,
  darkHex: string,
  midHex: string,
  lightHex: string,
) {
  // Trunk
  ctx.save();
  ctx.strokeStyle = '#4e3f30';
  ctx.lineWidth = Math.max(3, radius * 0.14);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x, y + trunkH);
  ctx.quadraticCurveTo(x + (rng() - 0.5) * 8, y + trunkH * 0.45, x, y);
  ctx.stroke();

  const layers = [
    { color: darkHex, count: 45, spread: 0.95, rScale: 0.36, yOff: 0.1 },
    { color: midHex, count: 55, spread: 0.82, rScale: 0.28, yOff: -0.05 },
    { color: lightHex, count: 38, spread: 0.65, rScale: 0.22, yOff: -0.22 },
  ];

  for (const layer of layers) {
    ctx.fillStyle = layer.color;
    for (let i = 0; i < layer.count; i++) {
      const a = rng() * Math.PI * 2;
      const d = Math.sqrt(rng()) * radius * layer.spread;
      const lx = x + Math.cos(a) * d;
      const ly = y + Math.sin(a) * d * 0.78 + radius * layer.yOff;
      const lr = radius * layer.rScale * (0.6 + rng() * 0.7);
      ctx.globalAlpha = 0.45 + rng() * 0.4;
      ctx.beginPath();
      ctx.ellipse(lx, ly, lr, lr * 0.75, rng() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

const SAMPLE_DEFINITIONS: SampleDefinition[] = [
  {
    id: 'sample-meadow-path',
    title: 'Summer Meadow Path',
    artist: 'H. Lindqvist',
    widthPx: 1024,
    heightPx: 920,
    widthCm: 95,
    heightCm: 85,
    medium: 'canvas',
    paint: (ctx, w, h) => {
      const rng = mulberry32(101);
      // Sky gradient
      const sky = ctx.createLinearGradient(0, 0, 0, h * 0.56);
      sky.addColorStop(0, '#6c9ec7');
      sky.addColorStop(0.55, '#9ec1dc');
      sky.addColorStop(1, '#dce6e5');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h * 0.6);

      drawBrushCloud(ctx, w * 0.55, h * 0.22, w * 0.22, h * 0.12, '#ffffff', rng);
      drawBrushCloud(ctx, w * 0.28, h * 0.18, w * 0.14, h * 0.08, '#f6f3ec', rng);

      // Distant soft blue-green hills
      ctx.fillStyle = '#87a3b5';
      ctx.beginPath();
      ctx.moveTo(0, h * 0.53);
      ctx.quadraticCurveTo(w * 0.35, h * 0.45, w * 0.7, h * 0.49);
      ctx.quadraticCurveTo(w * 0.88, h * 0.51, w, h * 0.47);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();

      // Sunlit meadow base
      const meadow = ctx.createLinearGradient(0, h * 0.52, 0, h);
      meadow.addColorStop(0, '#8db452');
      meadow.addColorStop(0.45, '#689c3b');
      meadow.addColorStop(1, '#48762c');
      ctx.fillStyle = meadow;
      ctx.fillRect(0, h * 0.52, w, h * 0.48);

      // Winding sunlit dirt path
      ctx.fillStyle = '#c8be9b';
      ctx.beginPath();
      ctx.moveTo(w * 0.28, h);
      ctx.bezierCurveTo(w * 0.42, h * 0.82, w * 0.66, h * 0.72, w * 0.49, h * 0.57);
      ctx.lineTo(w * 0.53, h * 0.57);
      ctx.bezierCurveTo(w * 0.72, h * 0.72, w * 0.51, h * 0.84, w * 0.42, h);
      ctx.closePath();
      ctx.fill();

      // Trees framing the path with richer canopy contrast
      drawTreeCrown(ctx, w * 0.23, h * 0.36, w * 0.17, h * 0.28, rng, '#264d1b', '#568d30', '#9ec74a');
      drawTreeCrown(ctx, w * 0.82, h * 0.44, w * 0.12, h * 0.18, rng, '#2f5821', '#5f9136', '#a4c94e');
      drawTreeCrown(ctx, w * 0.56, h * 0.50, w * 0.06, h * 0.08, rng, '#406b2d', '#6d9b42', '#9fc158');

      // Sunlit path pebble & brush strokes
      for (let i = 0; i < 180; i++) {
        const t = rng();
        const py = h * 0.58 + t * h * 0.42;
        const px = w * (0.48 - t * 0.14 + Math.sin(t * 5.2) * 0.11) + (rng() - 0.5) * (18 + t * 55);
        ctx.fillStyle = rng() > 0.4 ? 'rgba(222, 212, 178, 0.55)' : 'rgba(155, 144, 108, 0.45)';
        ctx.fillRect(px, py, 4 + rng() * 14, 1.5 + rng() * 3.5);
      }

      // Crisp painterly grass & wildflower impasto strokes
      for (let i = 0; i < 1600; i++) {
        const gx = rng() * w;
        const gy = h * 0.53 + Math.pow(rng(), 1.15) * h * 0.47;
        const t = (gy - h * 0.53) / (h * 0.47);
        const pick = rng();
        ctx.fillStyle =
          pick > 0.92
            ? 'rgba(232, 214, 102, 0.65)'
            : pick > 0.52
              ? 'rgba(165, 202, 74, 0.42)'
              : 'rgba(46, 86, 30, 0.38)';
        ctx.fillRect(gx, gy, 3 + t * 14, 1.8 + t * 4.5);
      }
    },
  },
  {
    id: 'sample-prairie-clouds',
    title: 'After the Rain, Prairie',
    artist: 'M. Castellano',
    widthPx: 1320,
    heightPx: 860,
    widthCm: 130,
    heightCm: 85,
    medium: 'canvas',
    paint: (ctx, w, h) => {
      const rng = mulberry32(202);
      const sky = ctx.createLinearGradient(0, 0, 0, h * 0.62);
      sky.addColorStop(0, '#9ba6b1');
      sky.addColorStop(0.6, '#d3d9de');
      sky.addColorStop(1, '#f4f6f5');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h * 0.64);

      drawBrushCloud(ctx, w * 0.38, h * 0.28, w * 0.35, h * 0.16, '#5c6670', rng);
      drawBrushCloud(ctx, w * 0.62, h * 0.34, w * 0.28, h * 0.13, '#68737e', rng);
      drawBrushCloud(ctx, w * 0.78, h * 0.14, w * 0.26, h * 0.12, '#7d8791', rng);

      // Distant low ridge
      ctx.fillStyle = '#90b383';
      ctx.fillRect(0, h * 0.58, w, h * 0.03);

      // Vibrant open prairie grass
      const grass = ctx.createLinearGradient(0, h * 0.6, 0, h);
      grass.addColorStop(0, '#8ba33c');
      grass.addColorStop(0.4, '#799923');
      grass.addColorStop(1, '#587816');
      ctx.fillStyle = grass;
      ctx.fillRect(0, h * 0.6, w, h * 0.4);

      for (let i = 0; i < 1200; i++) {
        const y = h * 0.61 + Math.pow(rng(), 1.3) * h * 0.39;
        const x = rng() * w;
        const t = (y - h * 0.6) / (h * 0.4);
        ctx.fillStyle = rng() > 0.45 ? 'rgba(148, 178, 42, 0.32)' : 'rgba(65, 88, 18, 0.28)';
        ctx.fillRect(x, y, 4 + t * 24, 1.5 + t * 5);
      }
    },
  },
  {
    id: 'sample-feather-grass',
    title: 'Wind in the Feather Grass',
    artist: 'A. Takahashi',
    widthPx: 840,
    heightPx: 1120,
    widthCm: 75,
    heightCm: 100,
    medium: 'photo',
    paint: (ctx, w, h) => {
      const rng = mulberry32(303);
      const bg = ctx.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, '#5a632f');
      bg.addColorStop(0.5, '#3b4a1e');
      bg.addColorStop(1, '#263313');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Soft golden bokeh
      for (let i = 0; i < 35; i++) {
        const bx = rng() * w;
        const by = rng() * h * 0.6;
        const br = 20 + rng() * 70;
        const g = ctx.createRadialGradient(bx, by, 2, bx, by, br);
        g.addColorStop(0, 'rgba(240, 224, 165, 0.28)');
        g.addColorStop(1, 'rgba(240, 224, 165, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fill();
      }

      // Sweeping backlit grass plumes
      for (let i = 0; i < 160; i++) {
        const sx = rng() * w * 1.1 - w * 0.1;
        const sy = h * (0.45 + rng() * 0.6);
        const ex = sx + 120 + rng() * 240;
        const ey = sy - (280 + rng() * 420);
        const bright = rng() > 0.35;
        ctx.strokeStyle = bright ? 'rgba(245, 236, 200, 0.55)' : 'rgba(95, 112, 46, 0.6)';
        ctx.lineWidth = bright ? 1.5 + rng() * 2.2 : 2 + rng() * 3;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(sx + 40, (sy + ey) * 0.5, ex, ey);
        ctx.stroke();

        if (bright) {
          for (let j = 0; j < 18; j++) {
            const t = 0.45 + j * 0.03;
            const px = (1 - t) * (1 - t) * sx + 2 * (1 - t) * t * (sx + 40) + t * t * ex;
            const py = (1 - t) * (1 - t) * sy + 2 * (1 - t) * t * ((sy + ey) * 0.5) + t * t * ey;
            ctx.strokeStyle = 'rgba(255, 248, 222, 0.42)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(px + 18 + rng() * 26, py - 8 - rng() * 14);
            ctx.stroke();
          }
        }
      }
    },
  },
  {
    id: 'sample-solitary-oaks',
    title: 'Two Oaks on the Plain',
    artist: 'C. Moreau',
    widthPx: 1200,
    heightPx: 800,
    widthCm: 120,
    heightCm: 80,
    medium: 'canvas',
    paint: (ctx, w, h) => {
      const rng = mulberry32(404);
      const sky = ctx.createLinearGradient(0, 0, 0, h * 0.42);
      sky.addColorStop(0, '#f4f6f0');
      sky.addColorStop(1, '#e5ebd8');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h * 0.44);

      // Distant treeline
      ctx.fillStyle = '#476632';
      for (let x = 0; x < w; x += 14) {
        const th = 12 + rng() * 18;
        ctx.beginPath();
        ctx.arc(x, h * 0.41, th * 0.65, 0, Math.PI * 2);
        ctx.fill();
      }

      // Golden yellow distant canola/meadow band
      ctx.fillStyle = '#c8d642';
      ctx.fillRect(0, h * 0.42, w, h * 0.04);

      // Foreground green expanse
      const field = ctx.createLinearGradient(0, h * 0.45, 0, h);
      field.addColorStop(0, '#6a8f34');
      field.addColorStop(0.6, '#587828');
      field.addColorStop(1, '#3b531b');
      ctx.fillStyle = field;
      ctx.fillRect(0, h * 0.45, w, h * 0.55);

      drawTreeCrown(ctx, w * 0.21, h * 0.31, w * 0.075, h * 0.14, rng, '#29471b', '#3a6125', '#527c34');
      drawTreeCrown(ctx, w * 0.72, h * 0.34, w * 0.06, h * 0.11, rng, '#396120', '#54822e', '#74a23d');
    },
  },
  {
    id: 'sample-sage-horizon',
    title: 'Silent Steppe Study IV',
    artist: 'E. Voronova',
    widthPx: 960,
    heightPx: 960,
    widthCm: 90,
    heightCm: 90,
    medium: 'canvas',
    paint: (ctx, w, h) => {
      const rng = mulberry32(505);
      const sky = ctx.createLinearGradient(0, 0, 0, h * 0.48);
      sky.addColorStop(0, '#c8c5b9');
      sky.addColorStop(0.6, '#e2dfd4');
      sky.addColorStop(1, '#eff0ea');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, w, h * 0.5);

      drawBrushCloud(ctx, w * 0.45, h * 0.24, w * 0.42, h * 0.15, '#ffffff', rng);

      const earth = ctx.createLinearGradient(0, h * 0.46, 0, h);
      earth.addColorStop(0, '#b5ba77');
      earth.addColorStop(0.5, '#89994a');
      earth.addColorStop(1, '#5d7130');
      ctx.fillStyle = earth;
      ctx.fillRect(0, h * 0.46, w, h * 0.54);

      // Sage tufts in foreground
      for (let i = 0; i < 42; i++) {
        const sx = rng() * w;
        const sy = h * (0.64 + rng() * 0.34);
        const sr = 18 + rng() * 34;
        ctx.fillStyle = rng() > 0.4 ? 'rgba(176, 185, 162, 0.65)' : 'rgba(128, 140, 108, 0.58)';
        for (let k = 0; k < 10; k++) {
          ctx.beginPath();
          ctx.arc(sx + (rng() - 0.5) * sr, sy + (rng() - 0.5) * sr * 0.45, sr * 0.25, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    },
  },
];

export async function generateSampleArtworks(): Promise<StoredArtworkRow[]> {
  const now = Date.now();
  const rows: StoredArtworkRow[] = [];

  for (let i = 0; i < SAMPLE_DEFINITIONS.length; i++) {
    const def = SAMPLE_DEFINITIONS[i];
    const canvas = document.createElement('canvas');
    canvas.width = def.widthPx;
    canvas.height = def.heightPx;
    const ctx = canvas.getContext('2d', { alpha: false, colorSpace: 'srgb' })!;
    def.paint(ctx, def.widthPx, def.heightPx);

    const blob = await canvasToBlob(canvas, 'image/jpeg', 0.92);

    // Create smaller thumbnail
    const thumbCanvas = document.createElement('canvas');
    const maxThumb = 280;
    const scale = maxThumb / Math.max(def.widthPx, def.heightPx);
    thumbCanvas.width = Math.round(def.widthPx * scale);
    thumbCanvas.height = Math.round(def.heightPx * scale);
    const tCtx = thumbCanvas.getContext('2d', { alpha: false, colorSpace: 'srgb' })!;
    tCtx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
    const thumbnailBlob = await canvasToBlob(thumbCanvas, 'image/webp', 0.85);

    const ratio = def.widthCm / def.heightCm;
    rows.push({
      id: def.id,
      title: def.title,
      artist: def.artist,
      mimeType: 'image/jpeg',
      naturalWidth: def.widthPx,
      naturalHeight: def.heightPx,
      edit: {
        aspectPreset: 'custom',
        orientation: def.widthCm >= def.heightCm ? 'landscape' : 'portrait',
        lockAspect: true,
        widthCm: def.widthCm,
        heightCm: def.heightCm,
        panX: 0,
        panY: 0,
        zoom: 1,
        rotationDeg: 0,
        crop: computeCropRect(def.widthPx, def.heightPx, ratio, 1, 0, 0),
        medium: def.medium,
      },
      blob,
      thumbnailBlob,
      createdAt: now + i,
      updatedAt: now + i,
      isSample: true,
    });
  }

  return rows;
}
