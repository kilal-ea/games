import * as THREE from 'three';

export interface AldricTextureSet {
  skinAlbedo: THREE.CanvasTexture;
  skinNormal: THREE.CanvasTexture;
  skinRoughness: THREE.CanvasTexture;
  nailAlbedo: THREE.CanvasTexture;
  lipNormal: THREE.CanvasTexture;
  hairCardMap: THREE.CanvasTexture;
  hairCardNormal: THREE.CanvasTexture;
  browCardMap: THREE.CanvasTexture;
  dispose: () => void;
}

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function valueNoise2D(x: number, y: number, grid: Float32Array, size: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);

  const x0 = ((xi % size) + size) % size;
  const x1 = (x0 + 1) % size;
  const y0 = ((yi % size) + size) % size;
  const y1 = (y0 + 1) % size;

  const a = grid[y0 * size + x0];
  const b = grid[y0 * size + x1];
  const c = grid[y1 * size + x0];
  const d = grid[y1 * size + x1];

  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function buildNoiseGrid(size: number, seed: number): Float32Array {
  const rng = createRng(seed);
  const arr = new Float32Array(size * size);
  for (let i = 0; i < arr.length; i++) {
    arr[i] = rng();
  }
  return arr;
}

function generateSkinMaps(maxAnisotropy: number): {
  skinAlbedo: THREE.CanvasTexture;
  skinNormal: THREE.CanvasTexture;
  skinRoughness: THREE.CanvasTexture;
} {
  const size = 512;
  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const aCtx = albedoCanvas.getContext('2d')!;
  const aImg = aCtx.createImageData(size, size);

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = size;
  normalCanvas.height = size;
  const nCtx = normalCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(size, size);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);

  const gLow = buildNoiseGrid(32, 101);
  const gMid = buildNoiseGrid(64, 202);
  const gFine = buildNoiseGrid(128, 303);
  const gPore = buildNoiseGrid(256, 404);
  const heights = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const u = x / size;
      const v = y / size;

      const low = valueNoise2D(u * 16, v * 16, gLow, 32);
      const mid = valueNoise2D(u * 40, v * 40, gMid, 64);
      const fine = valueNoise2D(u * 96, v * 96, gFine, 128);
      const poreRaw = valueNoise2D(u * 224, v * 224, gPore, 256);

      // Skin pore dimples (sharp little pits) + micro dermal ridges
      const porePit = Math.max(0, 1 - Math.abs(poreRaw - 0.5) * 6.5);
      const freckle = low > 0.72 && mid > 0.64 ? (low - 0.72) * 0.6 : 0;
      const mottle = (low - 0.5) * 14 + (mid - 0.5) * 10 + (fine - 0.5) * 6;

      // Subtle hemoglobin vs melanin micro-modulation around neutral white-peach multiplier
      // (main regional skin tone is driven by the bind-pose shader so it stays seamless)
      const rVal = Math.min(255, Math.max(195, 240 + mottle * 0.7 - porePit * 10 - freckle * 42));
      const gVal = Math.min(255, Math.max(178, 232 + mottle * 0.55 - porePit * 12 - freckle * 58));
      const bVal = Math.min(255, Math.max(170, 228 + mottle * 0.45 - porePit * 10 - freckle * 65));

      aImg.data[idx * 4] = rVal;
      aImg.data[idx * 4 + 1] = gVal;
      aImg.data[idx * 4 + 2] = bVal;
      aImg.data[idx * 4 + 3] = 255;

      // Micro-height for fine dermis pore normal map (subtle realistic pores, not coarse grit)
      heights[idx] = fine * 0.18 + mid * 0.10 - porePit * 0.24;

      // Micro-roughness variation (pores rougher inside, raised skin cells slightly smoother)
      const roughByte = Math.min(
        255,
        Math.max(105, Math.round(146 + (fine - 0.5) * 24 + porePit * 36 - (mid - 0.5) * 14)),
      );
      rImg.data[idx * 4] = roughByte;
      rImg.data[idx * 4 + 1] = roughByte;
      rImg.data[idx * 4 + 2] = roughByte;
      rImg.data[idx * 4 + 3] = 255;
    }
  }

  // Sobel-style tangent normal conversion from heightfield
  const strength = 1.05;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const dx = (heights[y * size + xp] - heights[y * size + xm]) * strength;
      const dy = (heights[yp * size + x] - heights[ym * size + x]) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);

      const idx = (y * size + x) * 4;
      nImg.data[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const skinAlbedo = new THREE.CanvasTexture(albedoCanvas);
  skinAlbedo.colorSpace = THREE.SRGBColorSpace;
  skinAlbedo.wrapS = THREE.RepeatWrapping;
  skinAlbedo.wrapT = THREE.RepeatWrapping;
  skinAlbedo.repeat.set(7, 7);
  skinAlbedo.anisotropy = maxAnisotropy;

  const skinNormal = new THREE.CanvasTexture(normalCanvas);
  skinNormal.wrapS = THREE.RepeatWrapping;
  skinNormal.wrapT = THREE.RepeatWrapping;
  skinNormal.repeat.set(12, 12);
  skinNormal.anisotropy = maxAnisotropy;

  const skinRoughness = new THREE.CanvasTexture(roughCanvas);
  skinRoughness.wrapS = THREE.RepeatWrapping;
  skinRoughness.wrapT = THREE.RepeatWrapping;
  skinRoughness.repeat.set(9, 9);
  skinRoughness.anisotropy = maxAnisotropy;

  return { skinAlbedo, skinNormal, skinRoughness };
}

function generateNailAlbedo(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rng = createRng(777);

  ctx.fillStyle = '#d9b5a4';
  ctx.fillRect(0, 0, size, size);

  // Subtle longitudinal keratin striations
  for (let i = 0; i < 180; i++) {
    const x = rng() * size;
    ctx.strokeStyle =
      rng() > 0.5 ? 'rgba(255, 240, 232, 0.08)' : 'rgba(175, 130, 114, 0.07)';
    ctx.lineWidth = 0.8 + rng() * 1.4;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + (rng() - 0.5) * 4, size);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function generateLipNormal(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const gNoise = buildNoiseGrid(64, 555);
  const h = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const crease = Math.sin(u * Math.PI * 36 + valueNoise2D(u * 12, v * 12, gNoise, 64) * 3.0);
      const grain = valueNoise2D(u * 48, v * 48, gNoise, 64);
      h[y * size + x] = crease * 0.35 + grain * 0.25;
    }
  }

  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (h[y * size + xp] - h[y * size + xm]) * 1.4;
      const dy = (h[yp * size + x] - h[ym * size + x]) * 1.4;
      const invLen = 1 / Math.hypot(-dx, -dy, 1);
      const i = (y * size + x) * 4;
      img.data[i] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      img.data[i + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      img.data[i + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function generateHairCardTextures(maxAnisotropy: number): {
  hairCardMap: THREE.CanvasTexture;
  hairCardNormal: THREE.CanvasTexture;
  browCardMap: THREE.CanvasTexture;
} {
  // 512x512 hair card strand bundle texture (dense root, soft feathered sides, wispy tapered tips)
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const alphaCanvas = document.createElement('canvas');
  alphaCanvas.width = size;
  alphaCanvas.height = size;
  const aCtx = alphaCanvas.getContext('2d')!;

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = size;
  normalCanvas.height = size;
  const nCtx = normalCanvas.getContext('2d')!;

  cCtx.fillStyle = '#251811';
  cCtx.fillRect(0, 0, size, size);
  aCtx.fillStyle = '#000000';
  aCtx.fillRect(0, 0, size, size);
  nCtx.fillStyle = 'rgb(128, 128, 255)';
  nCtx.fillRect(0, 0, size, size);

  // Soft dense core gradient: feathered at root (0..0.16) AND wispy at tips (0.55..0.90)
  // so hairlines and cheek borders show individual hair follicles instead of hard card edges
  const coreGrad = aCtx.createLinearGradient(0, 0, 0, size * 0.90);
  coreGrad.addColorStop(0.0, 'rgba(255,255,255,0.0)');
  coreGrad.addColorStop(0.16, 'rgba(255,255,255,0.88)');
  coreGrad.addColorStop(0.55, 'rgba(255,255,255,0.72)');
  coreGrad.addColorStop(0.88, 'rgba(255,255,255,0.0)');
  const hMask = aCtx.createRadialGradient(size * 0.5, size * 0.36, size * 0.08, size * 0.5, size * 0.36, size * 0.48);
  hMask.addColorStop(0.0, 'rgba(255,255,255,0.94)');
  hMask.addColorStop(0.62, 'rgba(255,255,255,0.52)');
  hMask.addColorStop(1.0, 'rgba(0,0,0,0)');
  aCtx.fillStyle = coreGrad;
  aCtx.fillRect(size * 0.08, 0, size * 0.84, size * 0.86);
  aCtx.globalCompositeOperation = 'destination-in';
  aCtx.fillStyle = hMask;
  aCtx.fillRect(0, 0, size, size);
  aCtx.globalCompositeOperation = 'source-over';

  const rng = createRng(909);
  const strandHeights = new Float32Array(size * size);

  const strandCount = 680;
  for (let s = 0; s < strandCount; s++) {
    const centerBias = 0.06 + rng() * 0.88;
    const xStart = centerBias * size;
    const yStart = rng() * size * 0.10;
    const width = 1.1 + rng() * 2.1;
    const maxLen = yStart + size * (0.52 + rng() * 0.44);
    const waveAmp = (rng() - 0.5) * 14;
    const waveFreq = 1.4 + rng() * 2.1;
    const phase = rng() * Math.PI * 2;

    // Rich dark chestnut-brown medieval hair with subtle warm highlights & rare silver flecks
    const isGreyFleck = rng() < 0.05;
    const toneShift = (rng() - 0.5) * 26;
    const baseR = isGreyFleck ? 112 : Math.min(86, Math.max(22, 49 + toneShift));
    const baseG = isGreyFleck ? 104 : Math.min(64, Math.max(15, 34 + toneShift * 0.72));
    const baseB = isGreyFleck ? 96 : Math.min(48, Math.max(11, 24 + toneShift * 0.5));

    const grad = cCtx.createLinearGradient(0, yStart, 0, maxLen);
    grad.addColorStop(0.0, `rgb(${Math.round(baseR * 0.65)}, ${Math.round(baseG * 0.62)}, ${Math.round(baseB * 0.6)})`);
    grad.addColorStop(0.35, `rgb(${Math.round(baseR)}, ${Math.round(baseG)}, ${Math.round(baseB)})`);
    grad.addColorStop(0.9, `rgb(${Math.round(baseR * 1.15)}, ${Math.round(baseG * 1.1)}, ${Math.round(baseB * 1.05)})`);
    grad.addColorStop(1.0, `rgb(${Math.round(baseR * 1.22)}, ${Math.round(baseG * 1.16)}, ${Math.round(baseB * 1.1)})`);

    cCtx.strokeStyle = grad;
    cCtx.lineWidth = width;
    cCtx.lineCap = 'round';
    cCtx.beginPath();

    const edgeFade = 1 - Math.pow(Math.abs(centerBias - 0.5) * 2.0, 1.8);
    const aGrad = aCtx.createLinearGradient(0, yStart, 0, maxLen);
    aGrad.addColorStop(0.0, 'rgba(255,255,255,0)');
    aGrad.addColorStop(0.14, `rgba(255,255,255,${(0.92 * edgeFade + 0.06).toFixed(2)})`);
    aGrad.addColorStop(0.74, `rgba(255,255,255,${(0.80 * edgeFade).toFixed(2)})`);
    aGrad.addColorStop(1.0, 'rgba(255,255,255,0)');

    aCtx.strokeStyle = aGrad;
    aCtx.lineWidth = width * 1.15;
    aCtx.lineCap = 'round';
    aCtx.beginPath();

    const steps = 18;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const py = yStart + t * (maxLen - yStart);
      const px = xStart + Math.sin(t * waveFreq + phase) * waveAmp * t;
      if (k === 0) {
        cCtx.moveTo(px, py);
        aCtx.moveTo(px, py);
      } else {
        cCtx.lineTo(px, py);
        aCtx.lineTo(px, py);
      }

      const ix = Math.round(px);
      const iy = Math.round(py);
      if (ix >= 2 && ix < size - 2 && iy >= 0 && iy < size) {
        const ridge = (1 - t * 0.45) * 0.85;
        strandHeights[iy * size + ix] = Math.max(strandHeights[iy * size + ix], ridge);
        strandHeights[iy * size + ix - 1] = Math.max(strandHeights[iy * size + ix - 1], ridge * 0.6);
        strandHeights[iy * size + ix + 1] = Math.max(strandHeights[iy * size + ix + 1], ridge * 0.6);
      }
    }
    cCtx.stroke();
    aCtx.stroke();
  }

  // Merge alpha into color canvas RGBA
  const cImg = cCtx.getImageData(0, 0, size, size);
  const aImg = aCtx.getImageData(0, 0, size, size);
  for (let i = 0; i < size * size; i++) {
    cImg.data[i * 4 + 3] = aImg.data[i * 4];
  }
  cCtx.putImageData(cImg, 0, 0);

  // Build normal map from strand ridges
  const nImg = nCtx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(size - 1, y + 1);
    for (let x = 0; x < size; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(size - 1, x + 1);
      const dx = (strandHeights[y * size + xp] - strandHeights[y * size + xm]) * 2.2;
      const dy = (strandHeights[yp * size + x] - strandHeights[ym * size + x]) * 0.7;
      const inv = 1 / Math.hypot(-dx, -dy, 1);
      const idx = (y * size + x) * 4;
      nImg.data[idx] = Math.round((-dx * inv * 0.5 + 0.5) * 255);
      nImg.data[idx + 1] = Math.round((-dy * inv * 0.5 + 0.5) * 255);
      nImg.data[idx + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      nImg.data[idx + 3] = 255;
    }
  }
  nCtx.putImageData(nImg, 0, 0);

  const hairCardMap = new THREE.CanvasTexture(colorCanvas);
  hairCardMap.colorSpace = THREE.SRGBColorSpace;
  hairCardMap.anisotropy = maxAnisotropy;

  const hairCardNormal = new THREE.CanvasTexture(normalCanvas);
  hairCardNormal.anisotropy = maxAnisotropy;

  // Brow card texture (256x256 rich dark-chestnut RGB + separate alpha mask so strokes never wash grey)
  const bSize = 256;
  const bColorCanvas = document.createElement('canvas');
  bColorCanvas.width = bSize;
  bColorCanvas.height = bSize;
  const bcCtx = bColorCanvas.getContext('2d')!;
  bcCtx.fillStyle = '#261811';
  bcCtx.fillRect(0, 0, bSize, bSize);

  const bAlphaCanvas = document.createElement('canvas');
  bAlphaCanvas.width = bSize;
  bAlphaCanvas.height = bSize;
  const baCtx = bAlphaCanvas.getContext('2d')!;
  baCtx.fillStyle = '#000000';
  baCtx.fillRect(0, 0, bSize, bSize);

  // Soft elliptical brow core density so overlapping cards form continuous natural arches
  const browCoreGrad = baCtx.createRadialGradient(
    bSize * 0.48,
    bSize * 0.5,
    bSize * 0.05,
    bSize * 0.48,
    bSize * 0.5,
    bSize * 0.44,
  );
  browCoreGrad.addColorStop(0.0, 'rgba(255, 255, 255, 0.78)');
  browCoreGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.44)');
  browCoreGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  baCtx.fillStyle = browCoreGrad;
  baCtx.beginPath();
  baCtx.ellipse(bSize * 0.48, bSize * 0.5, bSize * 0.44, bSize * 0.24, 0, 0, Math.PI * 2);
  baCtx.fill();

  const bRng = createRng(1234);

  for (let i = 0; i < 520; i++) {
    const u = bRng();
    const v = bRng();
    const x0 = (0.06 + u * 0.84) * bSize;
    const y0 = (0.24 + v * 0.52) * bSize;
    const taperX = Math.sin(u * Math.PI);
    const taperY = 1 - Math.abs(v - 0.5) * 1.7;
    const len = (18 + bRng() * 24) * (0.50 + 0.50 * taperX);
    const angle = -0.22 + u * 0.14 + (bRng() - 0.5) * 0.12;
    const lum = 24 + bRng() * 22;
    const alpha = (0.50 + 0.50 * taperX) * Math.max(0, taperY);
    if (alpha <= 0.10) continue;

    const x1 = x0 + Math.cos(angle) * len;
    const y1 = y0 + Math.sin(angle) * len;

    bcCtx.strokeStyle = `rgb(${Math.round(lum * 1.45)}, ${Math.round(lum * 1.0)}, ${Math.round(lum * 0.72)})`;
    bcCtx.lineWidth = 1.6 + bRng() * 1.4;
    bcCtx.lineCap = 'round';
    bcCtx.beginPath();
    bcCtx.moveTo(x0, y0);
    bcCtx.lineTo(x1, y1);
    bcCtx.stroke();

    baCtx.strokeStyle = `rgba(255, 255, 255, ${alpha.toFixed(2)})`;
    baCtx.lineWidth = 1.6 + bRng() * 1.4;
    baCtx.lineCap = 'round';
    baCtx.beginPath();
    baCtx.moveTo(x0, y0);
    baCtx.lineTo(x1, y1);
    baCtx.stroke();
  }

  const bcImg = bcCtx.getImageData(0, 0, bSize, bSize);
  const baImg = baCtx.getImageData(0, 0, bSize, bSize);
  for (let i = 0; i < bSize * bSize; i++) {
    bcImg.data[i * 4 + 3] = baImg.data[i * 4];
  }
  bcCtx.putImageData(bcImg, 0, 0);

  const browCardMap = new THREE.CanvasTexture(bColorCanvas);
  browCardMap.colorSpace = THREE.SRGBColorSpace;
  browCardMap.anisotropy = maxAnisotropy;

  return { hairCardMap, hairCardNormal, browCardMap };
}

export function createAldricTextures(maxAnisotropy: number): AldricTextureSet {
  const { skinAlbedo, skinNormal, skinRoughness } = generateSkinMaps(maxAnisotropy);
  const nailAlbedo = generateNailAlbedo(maxAnisotropy);
  const lipNormal = generateLipNormal(maxAnisotropy);
  const { hairCardMap, hairCardNormal, browCardMap } = generateHairCardTextures(maxAnisotropy);

  return {
    skinAlbedo,
    skinNormal,
    skinRoughness,
    nailAlbedo,
    lipNormal,
    hairCardMap,
    hairCardNormal,
    browCardMap,
    dispose: () => {
      skinAlbedo.dispose();
      skinNormal.dispose();
      skinRoughness.dispose();
      nailAlbedo.dispose();
      lipNormal.dispose();
      hairCardMap.dispose();
      hairCardNormal.dispose();
      browCardMap.dispose();
    },
  };
}
