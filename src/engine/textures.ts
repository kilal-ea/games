import * as THREE from 'three';

export interface PBRTextureSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  dispose: () => void;
}

function hash2D(ix: number, iy: number, seed: number): number {
  let n = ix * 374761393 + iy * 668265263 + seed * 1442695041;
  n = (n ^ (n >> 13)) * 1274126177;
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}

function valueNoise2D(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;

  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);

  const x0 = ((xi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y0 = ((yi % period) + period) % period;
  const y1 = (y0 + 1) % period;

  const a = hash2D(x0, y0, seed);
  const b = hash2D(x1, y0, seed);
  const c = hash2D(x0, y1, seed);
  const d = hash2D(x1, y1, seed);

  return THREE.MathUtils.lerp(THREE.MathUtils.lerp(a, b, u), THREE.MathUtils.lerp(c, d, u), v);
}

function tileableFbm(u: number, v: number, baseFreq: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let freq = baseFreq;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise2D(u * freq, v * freq, freq, seed + o * 31);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

function buildNormalFromHeight(
  heightField: Float32Array,
  size: number,
  strength: number,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const tl = heightField[ym * size + xm];
      const t = heightField[ym * size + x];
      const tr = heightField[ym * size + xp];
      const l = heightField[y * size + xm];
      const r = heightField[y * size + xp];
      const bl = heightField[yp * size + xm];
      const b = heightField[yp * size + x];
      const br = heightField[yp * size + xp];

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;

      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz);
      nx /= len;
      ny /= len;
      nz /= len;

      const idx = (y * size + x) * 4;
      d[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      d[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      d[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      d[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function finalizeTexture(
  tex: THREE.CanvasTexture,
  isColor: boolean,
  repeatX: number,
  repeatY: number,
  anisotropy: number,
): THREE.CanvasTexture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

export function createGroundTextureSet(anisotropy: number): PBRTextureSet {
  const size = 512;
  const heightField = new Float32Array(size * size);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const colorCtx = colorCanvas.getContext('2d')!;
  const colorImg = colorCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d')!;
  const roughImg = roughCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n1 = tileableFbm(u, v, 8, 4, 101);
      const n2 = tileableFbm(u, v, 24, 3, 202);
      const grit = tileableFbm(u, v, 48, 2, 303);

      const h = n1 * 0.5 + n2 * 0.32 + grit * 0.18;
      heightField[y * size + x] = h;

      // Neutral-warm micro-variation multiplied against terrain vertex colors
      const base = 186 + (n1 - 0.5) * 68 + (n2 - 0.5) * 44 + (grit - 0.5) * 28;
      const gritDark = grit < 0.32 ? -18 : 0;

      const idx = (y * size + x) * 4;
      colorImg.data[idx] = THREE.MathUtils.clamp(Math.round(base * 1.02 + gritDark), 0, 255);
      colorImg.data[idx + 1] = THREE.MathUtils.clamp(Math.round(base * 0.99 + gritDark), 0, 255);
      colorImg.data[idx + 2] = THREE.MathUtils.clamp(Math.round(base * 0.93 + gritDark), 0, 255);
      colorImg.data[idx + 3] = 255;

      const roughVal = THREE.MathUtils.clamp(Math.round((0.84 + (1 - n2) * 0.14) * 255), 0, 255);
      roughImg.data[idx] = roughVal;
      roughImg.data[idx + 1] = roughVal;
      roughImg.data[idx + 2] = roughVal;
      roughImg.data[idx + 3] = 255;
    }
  }

  colorCtx.putImageData(colorImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  const map = finalizeTexture(new THREE.CanvasTexture(colorCanvas), true, 26, 26, anisotropy);
  const normalMap = finalizeTexture(buildNormalFromHeight(heightField, size, 2.4), false, 26, 26, anisotropy);
  const roughnessMap = finalizeTexture(new THREE.CanvasTexture(roughCanvas), false, 26, 26, anisotropy);

  return {
    map,
    normalMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

export function createRockTextureSet(anisotropy: number): PBRTextureSet {
  const size = 256;
  const heightField = new Float32Array(size * size);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const colorCtx = colorCanvas.getContext('2d')!;
  const colorImg = colorCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d')!;
  const roughImg = roughCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const crag = tileableFbm(u, v, 5, 4, 2101);
      const grain = tileableFbm(u, v, 18, 3, 2202);
      const crack = Math.abs(tileableFbm(u, v, 8, 2, 2303) - 0.5) < 0.03 ? 0.35 : 0;
      const lichen = Math.max(0, tileableFbm(u, v, 6, 3, 2404) - 0.56) * 2.2;

      const h = (crag * 0.65 + grain * 0.35) * (1 - crack);
      heightField[y * size + x] = h;

      const tone = 92 + (crag - 0.5) * 46 + (grain - 0.5) * 26 - crack * 38;
      const r = THREE.MathUtils.lerp(tone * 1.0, 74, lichen * 0.6);
      const g = THREE.MathUtils.lerp(tone * 0.98, 92, lichen * 0.6);
      const b = THREE.MathUtils.lerp(tone * 0.92, 58, lichen * 0.6);

      const idx = (y * size + x) * 4;
      colorImg.data[idx] = THREE.MathUtils.clamp(Math.round(r), 0, 255);
      colorImg.data[idx + 1] = THREE.MathUtils.clamp(Math.round(g), 0, 255);
      colorImg.data[idx + 2] = THREE.MathUtils.clamp(Math.round(b), 0, 255);
      colorImg.data[idx + 3] = 255;

      const rough = THREE.MathUtils.clamp(Math.round((0.82 + (1 - grain) * 0.16) * 255), 0, 255);
      roughImg.data[idx] = rough;
      roughImg.data[idx + 1] = rough;
      roughImg.data[idx + 2] = rough;
      roughImg.data[idx + 3] = 255;
    }
  }

  colorCtx.putImageData(colorImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  const map = finalizeTexture(new THREE.CanvasTexture(colorCanvas), true, 1, 1, anisotropy);
  const normalMap = finalizeTexture(buildNormalFromHeight(heightField, size, 2.8), false, 1, 1, anisotropy);
  const roughnessMap = finalizeTexture(new THREE.CanvasTexture(roughCanvas), false, 1, 1, anisotropy);

  return {
    map,
    normalMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

export function createFoliageTextureSet(anisotropy: number): PBRTextureSet {
  const size = 256;
  const heightField = new Float32Array(size * size);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const colorCtx = colorCanvas.getContext('2d')!;
  const colorImg = colorCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d')!;
  const roughImg = roughCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const leafCluster = tileableFbm(u, v, 10, 3, 3101);
      const leafDetail = tileableFbm(u, v, 28, 2, 3202);
      const h = leafCluster * 0.55 + leafDetail * 0.45;
      heightField[y * size + x] = h;

      const shade = 0.52 + h * 0.65;
      const idx = (y * size + x) * 4;
      colorImg.data[idx] = THREE.MathUtils.clamp(Math.round(58 * shade), 0, 255);
      colorImg.data[idx + 1] = THREE.MathUtils.clamp(Math.round(84 * shade), 0, 255);
      colorImg.data[idx + 2] = THREE.MathUtils.clamp(Math.round(38 * shade), 0, 255);
      colorImg.data[idx + 3] = 255;

      const rough = THREE.MathUtils.clamp(Math.round((0.76 + (1 - leafDetail) * 0.2) * 255), 0, 255);
      roughImg.data[idx] = rough;
      roughImg.data[idx + 1] = rough;
      roughImg.data[idx + 2] = rough;
      roughImg.data[idx + 3] = 255;
    }
  }

  colorCtx.putImageData(colorImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  const map = finalizeTexture(new THREE.CanvasTexture(colorCanvas), true, 2, 2, anisotropy);
  const normalMap = finalizeTexture(buildNormalFromHeight(heightField, size, 2.2), false, 2, 2, anisotropy);
  const roughnessMap = finalizeTexture(new THREE.CanvasTexture(roughCanvas), false, 2, 2, anisotropy);

  return {
    map,
    normalMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

export function createStoneTextureSet(anisotropy: number): PBRTextureSet {
  const size = 256;
  const heightField = new Float32Array(size * size);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const colorCtx = colorCanvas.getContext('2d')!;
  const colorImg = colorCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d')!;
  const roughImg = roughCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n1 = tileableFbm(u, v, 6, 4, 411);
      const n2 = tileableFbm(u, v, 20, 3, 522);
      const mossMask = Math.max(0, tileableFbm(u, v, 4, 3, 633) - 0.54) * 2.2;

      const row = Math.floor(v * 4);
      const rowFrac = (v * 4) % 1;
      const colOffset = (row % 2) * 0.5;
      const colFrac = ((u * 2 + colOffset) % 1 + 1) % 1;
      const seam =
        rowFrac < 0.045 || rowFrac > 0.955 || colFrac < 0.03 || colFrac > 0.97 ? 1 : 0;

      const h = (n1 * 0.65 + n2 * 0.35) * (1 - seam * 0.55);
      heightField[y * size + x] = h;

      const stoneTone = 108 + (n1 - 0.5) * 48 + (n2 - 0.5) * 24 - seam * 38;
      const r = THREE.MathUtils.lerp(stoneTone * 1.02, 72, mossMask * 0.65);
      const g = THREE.MathUtils.lerp(stoneTone * 0.99, 96, mossMask * 0.65);
      const b = THREE.MathUtils.lerp(stoneTone * 0.91, 56, mossMask * 0.65);

      const idx = (y * size + x) * 4;
      colorImg.data[idx] = THREE.MathUtils.clamp(Math.round(r), 0, 255);
      colorImg.data[idx + 1] = THREE.MathUtils.clamp(Math.round(g), 0, 255);
      colorImg.data[idx + 2] = THREE.MathUtils.clamp(Math.round(b), 0, 255);
      colorImg.data[idx + 3] = 255;

      const rough = THREE.MathUtils.clamp(Math.round((0.76 + (1 - n2) * 0.2 + seam * 0.1) * 255), 0, 255);
      roughImg.data[idx] = rough;
      roughImg.data[idx + 1] = rough;
      roughImg.data[idx + 2] = rough;
      roughImg.data[idx + 3] = 255;
    }
  }

  colorCtx.putImageData(colorImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  const map = finalizeTexture(new THREE.CanvasTexture(colorCanvas), true, 2, 2, anisotropy);
  const normalMap = finalizeTexture(buildNormalFromHeight(heightField, size, 2.8), false, 2, 2, anisotropy);
  const roughnessMap = finalizeTexture(new THREE.CanvasTexture(roughCanvas), false, 2, 2, anisotropy);

  return {
    map,
    normalMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

export function createSteelTextureSet(anisotropy: number, darkIron = false): PBRTextureSet {
  const size = 256;
  const heightField = new Float32Array(size * size);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const colorCtx = colorCanvas.getContext('2d')!;
  const colorImg = colorCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d')!;
  const roughImg = roughCtx.createImageData(size, size);

  const baseTone = darkIron ? 76 : 162;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Subtle hammered plate grain without harsh horizontal striping
      const hammer = tileableFbm(u, v, 8, 3, 802);
      const fine = tileableFbm(u, v, 20, 2, 701);
      const pit = tileableFbm(u, v, 24, 2, 903);
      const wear = pit < 0.25 ? -0.1 : 0;

      const h = fine * 0.35 + hammer * 0.55 + wear;
      heightField[y * size + x] = h;

      const shade = baseTone + (fine - 0.5) * 14 + (hammer - 0.5) * 18 + wear * 35;
      const idx = (y * size + x) * 4;
      colorImg.data[idx] = THREE.MathUtils.clamp(Math.round(shade * 0.98), 0, 255);
      colorImg.data[idx + 1] = THREE.MathUtils.clamp(Math.round(shade * 1.0), 0, 255);
      colorImg.data[idx + 2] = THREE.MathUtils.clamp(Math.round(shade * 1.04), 0, 255);
      colorImg.data[idx + 3] = 255;

      const baseRough = darkIron ? 0.44 : 0.32;
      const rVal = THREE.MathUtils.clamp(
        Math.round((baseRough + (1 - fine) * 0.14 + (wear < 0 ? 0.18 : 0)) * 255),
        0,
        255,
      );
      roughImg.data[idx] = rVal;
      roughImg.data[idx + 1] = rVal;
      roughImg.data[idx + 2] = rVal;
      roughImg.data[idx + 3] = 255;
    }
  }

  colorCtx.putImageData(colorImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  const map = finalizeTexture(new THREE.CanvasTexture(colorCanvas), true, 1, 1, anisotropy);
  const normalMap = finalizeTexture(buildNormalFromHeight(heightField, size, 0.95), false, 1, 1, anisotropy);
  const roughnessMap = finalizeTexture(new THREE.CanvasTexture(roughCanvas), false, 1, 1, anisotropy);

  return {
    map,
    normalMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

export function createLeatherTextureSet(
  anisotropy: number,
  tint: [number, number, number] = [88, 56, 36],
  quilted = false,
): PBRTextureSet {
  const size = 256;
  const heightField = new Float32Array(size * size);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const colorCtx = colorCanvas.getContext('2d')!;
  const colorImg = colorCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d')!;
  const roughImg = roughCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const grain = tileableFbm(u, v, 18, 3, 1111);
      const crease = tileableFbm(u, v, 6, 3, 1212);

      let quiltHeight = 0;
      if (quilted) {
        const d1 = Math.abs(((u * 6 + v * 6) % 1) - 0.5);
        const d2 = Math.abs((((u * 6 - v * 6) % 1) + 1) % 1 - 0.5);
        quiltHeight = Math.min(d1, d2) < 0.06 ? -0.35 : 0.15;
      }

      const h = grain * 0.4 + crease * 0.35 + quiltHeight;
      heightField[y * size + x] = h;

      const factor = 0.8 + grain * 0.25 + crease * 0.15 + quiltHeight * 0.35;
      const idx = (y * size + x) * 4;
      colorImg.data[idx] = THREE.MathUtils.clamp(Math.round(tint[0] * factor), 0, 255);
      colorImg.data[idx + 1] = THREE.MathUtils.clamp(Math.round(tint[1] * factor), 0, 255);
      colorImg.data[idx + 2] = THREE.MathUtils.clamp(Math.round(tint[2] * factor), 0, 255);
      colorImg.data[idx + 3] = 255;

      const rVal = THREE.MathUtils.clamp(Math.round((0.68 + (1 - grain) * 0.22) * 255), 0, 255);
      roughImg.data[idx] = rVal;
      roughImg.data[idx + 1] = rVal;
      roughImg.data[idx + 2] = rVal;
      roughImg.data[idx + 3] = 255;
    }
  }

  colorCtx.putImageData(colorImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  const map = finalizeTexture(new THREE.CanvasTexture(colorCanvas), true, 2, 2, anisotropy);
  const normalMap = finalizeTexture(buildNormalFromHeight(heightField, size, 1.9), false, 2, 2, anisotropy);
  const roughnessMap = finalizeTexture(new THREE.CanvasTexture(roughCanvas), false, 2, 2, anisotropy);

  return {
    map,
    normalMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

export function createWoodTextureSet(anisotropy: number, barkMode = false): PBRTextureSet {
  const size = 256;
  const heightField = new Float32Array(size * size);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const colorCtx = colorCanvas.getContext('2d')!;
  const colorImg = colorCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d')!;
  const roughImg = roughCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const streak = tileableFbm(u * 4, v * 0.4, 8, 4, barkMode ? 1401 : 1501);
      const fine = tileableFbm(u * 2, v, 16, 2, 1602);
      const ridge = barkMode ? Math.pow(streak, 1.4) : streak;
      heightField[y * size + x] = ridge * 0.7 + fine * 0.3;

      const baseR = barkMode ? 76 : 114;
      const baseG = barkMode ? 60 : 84;
      const baseB = barkMode ? 46 : 56;
      const mod = 0.65 + ridge * 0.55 + (fine - 0.5) * 0.15;

      const idx = (y * size + x) * 4;
      colorImg.data[idx] = THREE.MathUtils.clamp(Math.round(baseR * mod), 0, 255);
      colorImg.data[idx + 1] = THREE.MathUtils.clamp(Math.round(baseG * mod), 0, 255);
      colorImg.data[idx + 2] = THREE.MathUtils.clamp(Math.round(baseB * mod), 0, 255);
      colorImg.data[idx + 3] = 255;

      const rVal = THREE.MathUtils.clamp(Math.round((0.82 + (1 - ridge) * 0.14) * 255), 0, 255);
      roughImg.data[idx] = rVal;
      roughImg.data[idx + 1] = rVal;
      roughImg.data[idx + 2] = rVal;
      roughImg.data[idx + 3] = 255;
    }
  }

  colorCtx.putImageData(colorImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  const map = finalizeTexture(new THREE.CanvasTexture(colorCanvas), true, 1, 2, anisotropy);
  const normalMap = finalizeTexture(
    buildNormalFromHeight(heightField, size, barkMode ? 3.2 : 1.8),
    false,
    1,
    2,
    anisotropy,
  );
  const roughnessMap = finalizeTexture(new THREE.CanvasTexture(roughCanvas), false, 1, 2, anisotropy);

  return {
    map,
    normalMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

export function createChainmailTextureSet(anisotropy: number): PBRTextureSet {
  const size = 128;
  const heightField = new Float32Array(size * size);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const colorCtx = colorCanvas.getContext('2d')!;
  const colorImg = colorCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d')!;
  const roughImg = roughCtx.createImageData(size, size);

  const rings = 12;
  for (let y = 0; y < size; y++) {
    const v = (y / size) * rings;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * rings;
      const cellY = Math.floor(v);
      const fu = ((u + (cellY % 2) * 0.5) % 1) - 0.5;
      const fv = (v % 1) - 0.5;
      const dist = Math.hypot(fu, fv);
      const ringMask = Math.max(0, 1 - Math.abs(dist - 0.34) / 0.12);

      heightField[y * size + x] = ringMask;
      const shade = 42 + ringMask * 126;

      const idx = (y * size + x) * 4;
      colorImg.data[idx] = Math.round(shade * 0.96);
      colorImg.data[idx + 1] = Math.round(shade * 0.98);
      colorImg.data[idx + 2] = Math.round(shade * 1.03);
      colorImg.data[idx + 3] = 255;

      const rVal = Math.round((0.75 - ringMask * 0.38) * 255);
      roughImg.data[idx] = rVal;
      roughImg.data[idx + 1] = rVal;
      roughImg.data[idx + 2] = rVal;
      roughImg.data[idx + 3] = 255;
    }
  }

  colorCtx.putImageData(colorImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);

  const map = finalizeTexture(new THREE.CanvasTexture(colorCanvas), true, 3, 3, anisotropy);
  const normalMap = finalizeTexture(buildNormalFromHeight(heightField, size, 2.5), false, 3, 3, anisotropy);
  const roughnessMap = finalizeTexture(new THREE.CanvasTexture(roughCanvas), false, 3, 3, anisotropy);

  return {
    map,
    normalMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

export function createSoftShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(10, 8, 6, 0.72)');
  grad.addColorStop(0.5, 'rgba(10, 8, 6, 0.32)');
  grad.addColorStop(1, 'rgba(10, 8, 6, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
