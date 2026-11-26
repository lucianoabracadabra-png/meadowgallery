import * as THREE from 'three';
import { mulberry32 } from '../core/math';

export interface ProceduralTextureSuite {
  woodAlbedo: THREE.CanvasTexture;
  woodBump: THREE.CanvasTexture;
  canvasWeaveBump: THREE.CanvasTexture;
  barkAlbedo: THREE.CanvasTexture;
  barkBump: THREE.CanvasTexture;
  leafClusterMap: THREE.CanvasTexture;
  meadowGroundMap: THREE.CanvasTexture;
  meadowGroundDryMap: THREE.CanvasTexture;
  meadowGroundNormal: THREE.CanvasTexture;
  contactShadowMap: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function createWoodTextures(maxAnisotropy: number): {
  albedo: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 512;
  const [albedoC, aCtx] = makeCanvas(w, h);
  const [bumpC, bCtx] = makeCanvas(w, h);
  const rng = mulberry32(4211);

  // Base warm natural beech/pine tone (like reference easel)
  aCtx.fillStyle = '#c8a77b';
  aCtx.fillRect(0, 0, w, h);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, w, h);

  // Longitudinal wood grain fibers
  for (let x = 0; x < w; x += 2) {
    const wave = Math.sin(x * 0.05) * 8 + Math.sin(x * 0.13) * 4;
    const tone = (rng() - 0.5) * 26 + Math.sin((x + wave) * 0.19) * 14;
    const r = Math.min(255, Math.max(0, 198 + tone));
    const g = Math.min(255, Math.max(0, 163 + tone * 0.85));
    const b = Math.min(255, Math.max(0, 118 + tone * 0.65));
    aCtx.fillStyle = `rgb(${r | 0},${g | 0},${b | 0})`;
    aCtx.fillRect(x, 0, 2, h);

    const bVal = Math.min(255, Math.max(0, 128 + tone * 1.4));
    bCtx.fillStyle = `rgb(${bVal | 0},${bVal | 0},${bVal | 0})`;
    bCtx.fillRect(x, 0, 2, h);
  }

  // Subtle growth rings and medullary flecks
  for (let i = 0; i < 180; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const len = 18 + rng() * 90;
    const dark = rng() > 0.4;
    aCtx.fillStyle = dark ? 'rgba(130, 92, 52, 0.16)' : 'rgba(235, 208, 168, 0.14)';
    aCtx.fillRect(x, y, 1 + rng() * 2, len);
    bCtx.fillStyle = dark ? 'rgba(90,90,90,0.22)' : 'rgba(165,165,165,0.18)';
    bCtx.fillRect(x, y, 1.5, len);
  }

  // Small natural wood knots
  for (let k = 0; k < 3; k++) {
    const kx = 40 + rng() * (w - 80);
    const ky = 40 + rng() * (h - 80);
    const grad = aCtx.createRadialGradient(kx, ky, 1, kx, ky, 12);
    grad.addColorStop(0, 'rgba(96, 66, 36, 0.55)');
    grad.addColorStop(0.5, 'rgba(135, 96, 56, 0.25)');
    grad.addColorStop(1, 'rgba(198, 163, 118, 0)');
    aCtx.fillStyle = grad;
    aCtx.beginPath();
    aCtx.ellipse(kx, ky, 7, 16, 0, 0, Math.PI * 2);
    aCtx.fill();
  }

  const albedo = new THREE.CanvasTexture(albedoC);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = albedo.wrapT = THREE.RepeatWrapping;
  albedo.anisotropy = maxAnisotropy;

  const bump = new THREE.CanvasTexture(bumpC);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.anisotropy = maxAnisotropy;

  return { albedo, bump };
}

function createCanvasWeaveBump(maxAnisotropy: number): THREE.CanvasTexture {
  const s = 256;
  const [c, ctx] = makeCanvas(s, s);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, s, s);

  for (let y = 0; y < s; y += 4) {
    for (let x = 0; x < s; x += 4) {
      const warp = ((x >> 2) + (y >> 2)) % 2 === 0;
      const v = warp ? 150 : 108;
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x, y, 3, 3);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createBarkTextures(maxAnisotropy: number): {
  albedo: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const s = 512;
  const [aC, aCtx] = makeCanvas(s, s);
  const [bC, bCtx] = makeCanvas(s, s);
  const rng = mulberry32(8831);

  aCtx.fillStyle = '#4e4439';
  aCtx.fillRect(0, 0, s, s);
  bCtx.fillStyle = '#707070';
  bCtx.fillRect(0, 0, s, s);

  for (let i = 0; i < 650; i++) {
    const x = rng() * s;
    const y = rng() * s;
    const w = 2 + rng() * 7;
    const h = 24 + rng() * 95;
    const isCrevice = rng() > 0.45;
    aCtx.fillStyle = isCrevice ? 'rgba(42, 34, 26, 0.45)' : 'rgba(104, 93, 78, 0.35)';
    aCtx.fillRect(x, y, w, h);
    bCtx.fillStyle = isCrevice ? 'rgba(45, 45, 45, 0.55)' : 'rgba(185, 185, 185, 0.45)';
    bCtx.fillRect(x, y, w, h);
  }

  // Subtle lichen patches
  for (let i = 0; i < 45; i++) {
    aCtx.fillStyle = 'rgba(115, 126, 92, 0.18)';
    aCtx.beginPath();
    aCtx.arc(rng() * s, rng() * s, 4 + rng() * 14, 0, Math.PI * 2);
    aCtx.fill();
  }

  const albedo = new THREE.CanvasTexture(aC);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = albedo.wrapT = THREE.RepeatWrapping;
  albedo.repeat.set(2, 4);
  albedo.anisotropy = maxAnisotropy;

  const bump = new THREE.CanvasTexture(bC);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(2, 4);
  bump.anisotropy = maxAnisotropy;

  return { albedo, bump };
}

function createLeafClusterTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const s = 512;
  const [c, ctx] = makeCanvas(s, s);
  const rng = mulberry32(9917);

  ctx.clearRect(0, 0, s, s);

  // Subtle central twigs
  ctx.strokeStyle = '#473c2e';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  for (let t = 0; t < 6; t++) {
    const angle = (t / 6) * Math.PI * 2 + rng() * 0.4;
    ctx.beginPath();
    ctx.moveTo(s / 2, s / 2);
    ctx.lineTo(s / 2 + Math.cos(angle) * 140, s / 2 + Math.sin(angle) * 140);
    ctx.stroke();
  }

  // Cluster of organic deciduous leaves with airy gaps
  const leafColors = [
    '#3b5e24',
    '#49702b',
    '#567f32',
    '#638c38',
    '#33531f',
    '#70983d',
  ];

  for (let i = 0; i < 95; i++) {
    const a = rng() * Math.PI * 2;
    const r = Math.pow(rng(), 0.62) * (s * 0.4);
    const lx = s / 2 + Math.cos(a) * r;
    const ly = s / 2 + Math.sin(a) * r;
    const rot = a + (rng() - 0.5) * 1.4;
    const len = 26 + rng() * 24;
    const wid = 13 + rng() * 11;

    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(rot);
    ctx.fillStyle = leafColors[Math.floor(rng() * leafColors.length)];

    ctx.beginPath();
    ctx.moveTo(-len * 0.5, 0);
    ctx.bezierCurveTo(-len * 0.2, -wid * 0.7, len * 0.25, -wid * 0.65, len * 0.55, 0);
    ctx.bezierCurveTo(len * 0.25, wid * 0.65, -len * 0.2, wid * 0.7, -len * 0.5, 0);
    ctx.closePath();
    ctx.fill();

    // Subtle midrib
    ctx.strokeStyle = 'rgba(180, 205, 110, 0.28)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-len * 0.42, 0);
    ctx.lineTo(len * 0.45, 0);
    ctx.stroke();

    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createMeadowGroundTextures(maxAnisotropy: number): {
  albedo: THREE.CanvasTexture;
  dry: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
} {
  const s = 512;
  const [c, ctx] = makeCanvas(s, s);
  const [dC, dCtx] = makeCanvas(s, s);
  const [hC, hCtx] = makeCanvas(s, s);
  const rng = mulberry32(5521);

  // Rich olive-moss base representing dense grass thatch & humus
  ctx.fillStyle = '#3f571e';
  ctx.fillRect(0, 0, s, s);
  dCtx.fillStyle = '#6c6334';
  dCtx.fillRect(0, 0, s, s);
  hCtx.fillStyle = '#707070';
  hCtx.fillRect(0, 0, s, s);

  const drawWrappedStroke = (
    targetCtx: CanvasRenderingContext2D,
    x: number,
    y: number,
    dx: number,
    dy: number,
    lw: number,
    style: string,
  ) => {
    targetCtx.strokeStyle = style;
    targetCtx.lineWidth = lw;
    targetCtx.lineCap = 'round';
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const px = x + ox * s;
        const py = y + oy * s;
        if (px < -24 || px > s + 24 || py < -24 || py > s + 24) continue;
        targetCtx.beginPath();
        targetCtx.moveTo(px, py);
        targetCtx.quadraticCurveTo(px + dx * 0.5 + 2, py + dy * 0.5, px + dx, py + dy);
        targetCtx.stroke();
      }
    }
  };

  // Soft mossy humus blotches (wrapped seamlessly across borders)
  for (let i = 0; i < 650; i++) {
    const x = rng() * s;
    const y = rng() * s;
    const r = 4 + rng() * 14;
    const p = rng();
    const col =
      p < 0.4
        ? 'rgba(42, 58, 22, 0.28)'
        : p < 0.75
          ? 'rgba(84, 106, 36, 0.24)'
          : 'rgba(110, 100, 54, 0.18)';
    const dryCol =
      p < 0.45 ? 'rgba(92, 78, 46, 0.30)' : 'rgba(136, 124, 62, 0.26)';
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(x + ox * s, y + oy * s, r, 0, Math.PI * 2);
        ctx.fill();

        dCtx.fillStyle = dryCol;
        dCtx.beginPath();
        dCtx.arc(x + ox * s, y + oy * s, r, 0, Math.PI * 2);
        dCtx.fill();

        hCtx.fillStyle = p < 0.4 ? 'rgba(65,65,65,0.22)' : 'rgba(175,175,175,0.20)';
        hCtx.beginPath();
        hCtx.arc(x + ox * s, y + oy * s, r * 0.8, 0, Math.PI * 2);
        hCtx.fill();
      }
    }
  }

  // Thousands of pressed turf & fallen grass blade fibers for ground-level realism
  for (let i = 0; i < 3800; i++) {
    const x = rng() * s;
    const y = rng() * s;
    const ang = rng() * Math.PI * 2;
    const len = 5 + rng() * 15;
    const dx = Math.cos(ang) * len;
    const dy = Math.sin(ang) * len;
    const lw = 0.8 + rng() * 1.4;
    const p = rng();

    const bladeCol =
      p < 0.35
        ? 'rgba(62, 92, 26, 0.42)'
        : p < 0.72
          ? 'rgba(96, 126, 40, 0.36)'
          : p < 0.9
            ? 'rgba(128, 134, 48, 0.30)'
            : 'rgba(146, 128, 72, 0.28)';

    drawWrappedStroke(ctx, x, y, dx, dy, lw, bladeCol);

    const dryBladeCol =
      p < 0.55 ? 'rgba(154, 140, 74, 0.36)' : 'rgba(104, 88, 52, 0.32)';
    drawWrappedStroke(dCtx, x, y, dx, dy, lw, dryBladeCol);

    const hShade = Math.floor(110 + rng() * 115);
    drawWrappedStroke(hCtx, x, y, dx, dy, lw, `rgba(${hShade},${hShade},${hShade},0.45)`);
  }

  // Build tangent-space normal map from height canvas
  const [nC, nCtx] = makeCanvas(s, s);
  const hImg = hCtx.getImageData(0, 0, s, s);
  const nImg = nCtx.createImageData(s, s);
  const src = hImg.data;
  const dst = nImg.data;
  const strength = 2.6;

  for (let y = 0; y < s; y++) {
    const ym = (y - 1 + s) % s;
    const yp = (y + 1) % s;
    for (let x = 0; x < s; x++) {
      const xm = (x - 1 + s) % s;
      const xp = (x + 1) % s;

      const hL = src[(y * s + xm) * 4] / 255;
      const hR = src[(y * s + xp) * 4] / 255;
      const hU = src[(ym * s + x) * 4] / 255;
      const hD = src[(yp * s + x) * 4] / 255;

      const nx = (hL - hR) * strength;
      const ny = (hU - hD) * strength;
      const nz = 1.0;
      const len = Math.hypot(nx, ny, nz);

      const idx = (y * s + x) * 4;
      dst[idx] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round(((nz / len) * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const albedo = new THREE.CanvasTexture(c);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = albedo.wrapT = THREE.RepeatWrapping;
  albedo.anisotropy = maxAnisotropy;

  const dry = new THREE.CanvasTexture(dC);
  dry.colorSpace = THREE.SRGBColorSpace;
  dry.wrapS = dry.wrapT = THREE.RepeatWrapping;
  dry.anisotropy = maxAnisotropy;

  const normal = new THREE.CanvasTexture(nC);
  normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
  normal.anisotropy = maxAnisotropy;

  return { albedo, dry, normal };
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const s = 128;
  const [c, ctx] = makeCanvas(s, s);
  const grad = ctx.createRadialGradient(s / 2, s / 2, 2, s / 2, s / 2, s / 2);
  grad.addColorStop(0, 'rgba(18, 22, 12, 0.52)');
  grad.addColorStop(0.5, 'rgba(18, 22, 12, 0.22)');
  grad.addColorStop(1, 'rgba(18, 22, 12, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, s, s);

  const tex = new THREE.CanvasTexture(c);
  return tex;
}

export function createProceduralTextureSuite(maxAnisotropy: number): ProceduralTextureSuite {
  const wood = createWoodTextures(maxAnisotropy);
  const canvasWeaveBump = createCanvasWeaveBump(maxAnisotropy);
  const bark = createBarkTextures(maxAnisotropy);
  const leafClusterMap = createLeafClusterTexture(maxAnisotropy);
  const ground = createMeadowGroundTextures(maxAnisotropy);
  const contactShadowMap = createContactShadowTexture();

  return {
    woodAlbedo: wood.albedo,
    woodBump: wood.bump,
    canvasWeaveBump,
    barkAlbedo: bark.albedo,
    barkBump: bark.bump,
    leafClusterMap,
    meadowGroundMap: ground.albedo,
    meadowGroundDryMap: ground.dry,
    meadowGroundNormal: ground.normal,
    contactShadowMap,
    dispose: () => {
      wood.albedo.dispose();
      wood.bump.dispose();
      canvasWeaveBump.dispose();
      bark.albedo.dispose();
      bark.bump.dispose();
      leafClusterMap.dispose();
      ground.albedo.dispose();
      ground.dry.dispose();
      ground.normal.dispose();
      contactShadowMap.dispose();
    },
  };
}
