import * as THREE from 'three';
import type { AldricTextureSet } from './aldricTextures';

interface SurfaceSample {
  pos: THREE.Vector3;
  normal: THREE.Vector3;
  joints: [number, number, number, number];
  weights: [number, number, number, number];
}

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function extractHeadSurfaceSamples(bodyMesh: THREE.SkinnedMesh): SurfaceSample[] {
  const geo = bodyMesh.geometry;
  const posAttr = geo.attributes.position;
  const normAttr = geo.attributes.normal;
  const jAttr = geo.attributes.skinIndex;
  const wAttr = geo.attributes.skinWeight;

  const samples: SurfaceSample[] = [];
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    if (y < 1.50 || Math.abs(x) > 0.11) continue;
    if (isNearEar(x, y, z)) continue;

    samples.push({
      pos: new THREE.Vector3(x, y, z),
      normal: new THREE.Vector3(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i)).normalize(),
      joints: [jAttr.getX(i), jAttr.getY(i), jAttr.getZ(i), jAttr.getW(i)],
      weights: [wAttr.getX(i), wAttr.getY(i), wAttr.getZ(i), wAttr.getW(i)],
    });
  }
  return samples;
}

function findNearestSurface(
  samples: SurfaceSample[],
  target: THREE.Vector3,
  preferNormal?: THREE.Vector3,
): SurfaceSample {
  let best = samples[0];
  let bestScore = Infinity;

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const dx = s.pos.x - target.x;
    const dy = s.pos.y - target.y;
    const dz = s.pos.z - target.z;
    let score = dx * dx + dy * dy + dz * dz;
    if (preferNormal) {
      const dot = s.normal.dot(preferNormal);
      if (dot < 0.05) score += 0.0025;
      else score -= dot * 0.00018;
    }
    if (score < bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}

interface CardBuilderBuffers {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
  skinIndices: number[];
  skinWeights: number[];
  indices: number[];
}

function createBuffers(): CardBuilderBuffers {
  return {
    positions: [],
    normals: [],
    uvs: [],
    colors: [],
    skinIndices: [],
    skinWeights: [],
    indices: [],
  };
}

function isNearEar(x: number, y: number, z: number): boolean {
  return Math.abs(x) > 0.068 && y > 1.616 && y < 1.688 && z > 0.020 && z < 0.072;
}

function isScalpVertex(x: number, y: number, z: number): boolean {
  if (y < 1.615 || Math.abs(x) > 0.088) return false;
  if (isNearEar(x, y, z)) return false;

  // Inset 6mm behind feathered front hair cards so hairline silhouette is soft hair strands, not triangle steps
  const templeDrop = Math.min(0.034, Math.abs(x) * 0.42);
  const frontLineY = 1.750 - templeDrop;
  if (z > 0.045 && y < frontLineY) return false;
  if (z > 0.142 && y < 1.752) return false;

  // Back of skull coverage down to occipital curve
  if (z <= 0.045) {
    const napeLimitY = 1.622 + Math.max(0, z + 0.02) * 0.32;
    if (y < napeLimitY) return false;
  }
  return true;
}

/**
 * Extracts a matte conforming inner-scalp volume cap from the GLB's own skull triangles
 * so zero bare scalp shines between swept hair locks while preserving the original skeleton.
 */
function buildConformingHairUnderShell(bodyMesh: THREE.SkinnedMesh): THREE.BufferGeometry | null {
  const srcGeo = bodyMesh.geometry;
  const idxAttr = srcGeo.index;
  const posAttr = srcGeo.attributes.position;
  const normAttr = srcGeo.attributes.normal;
  const jAttr = srcGeo.attributes.skinIndex;
  const wAttr = srcGeo.attributes.skinWeight;
  if (!idxAttr) return null;

  const buf = createBuffers();
  const vertRemap = new Map<number, number>();

  const getOrCopyVert = (srcIdx: number, offsetDist: number): number => {
    const existing = vertRemap.get(srcIdx);
    if (existing !== undefined) return existing;

    const x = posAttr.getX(srcIdx);
    const y = posAttr.getY(srcIdx);
    const z = posAttr.getZ(srcIdx);
    const nx = normAttr.getX(srcIdx);
    const ny = normAttr.getY(srcIdx);
    const nz = normAttr.getZ(srcIdx);

    const outIdx = buf.positions.length / 3;
    buf.positions.push(x + nx * offsetDist, y + ny * offsetDist, z + nz * offsetDist);
    buf.normals.push(nx, ny, nz);

    // Continuous singularity-free UVs
    buf.uvs.push(x * 5.0 + 0.5, (z + y) * 4.0);

    buf.colors.push(0.135, 0.092, 0.068);
    buf.skinIndices.push(jAttr.getX(srcIdx), jAttr.getY(srcIdx), jAttr.getZ(srcIdx), jAttr.getW(srcIdx));
    buf.skinWeights.push(wAttr.getX(srcIdx), wAttr.getY(srcIdx), wAttr.getZ(srcIdx), wAttr.getW(srcIdx));

    vertRemap.set(srcIdx, outIdx);
    return outIdx;
  };

  for (let i = 0; i < idxAttr.count; i += 3) {
    const i0 = idxAttr.getX(i);
    const i1 = idxAttr.getX(i + 1);
    const i2 = idxAttr.getX(i + 2);

    const y0 = posAttr.getY(i0);
    if (y0 < 1.60) continue;

    const p0x = posAttr.getX(i0), p0z = posAttr.getZ(i0);
    const p1x = posAttr.getX(i1), p1y = posAttr.getY(i1), p1z = posAttr.getZ(i1);
    const p2x = posAttr.getX(i2), p2y = posAttr.getY(i2), p2z = posAttr.getZ(i2);

    const allScalp =
      isScalpVertex(p0x, y0, p0z) &&
      isScalpVertex(p1x, p1y, p1z) &&
      isScalpVertex(p2x, p2y, p2z);

    if (allScalp) {
      buf.indices.push(
        getOrCopyVert(i0, 0.0038),
        getOrCopyVert(i1, 0.0038),
        getOrCopyVert(i2, 0.0038),
      );
    }
  }

  if (buf.indices.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(buf.positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(buf.normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(buf.colors, 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(buf.skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(buf.skinWeights, 4));
  geo.setIndex(buf.indices);
  geo.computeBoundingSphere();
  return geo;
}

function addCurvedHairRibbon(
  buf: CardBuilderBuffers,
  centerPath: THREE.Vector3[],
  normalPath: THREE.Vector3[],
  jointsPath: [number, number, number, number][],
  weightsPath: [number, number, number, number][],
  baseWidth: number,
  tipWidth: number,
  rootColor: THREE.Color,
  tipColor: THREE.Color,
  archDepth = 0.0022,
): void {
  const segs = centerPath.length - 1;
  if (segs < 1) return;

  const baseVert = buf.positions.length / 3;
  const cols = 3;
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const c = new THREE.Color();

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    if (i === 0) tangent.subVectors(centerPath[1], centerPath[0]).normalize();
    else if (i === segs) tangent.subVectors(centerPath[segs], centerPath[segs - 1]).normalize();
    else tangent.subVectors(centerPath[i + 1], centerPath[i - 1]).normalize();

    const nrm = normalPath[i];
    side.crossVectors(tangent, nrm);
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    else side.normalize();

    const halfW = THREE.MathUtils.lerp(baseWidth, tipWidth, Math.pow(t, 0.85)) * 0.5;
    const arch = archDepth * (1 - t * 0.45);
    c.lerpColors(rootColor, tipColor, t);
    const vCoord = 1 - t;

    const offsets = [-1, 0, 1];
    for (let k = 0; k < cols; k++) {
      const f = offsets[k];
      const ridgePush = f === 0 ? arch : -arch * 0.3;
      const px = centerPath[i].x + side.x * halfW * f + nrm.x * ridgePush;
      const py = centerPath[i].y + side.y * halfW * f + nrm.y * ridgePush;
      const pz = centerPath[i].z + side.z * halfW * f + nrm.z * ridgePush;

      const vn = nrm.clone().addScaledVector(side, f * 0.30).normalize();

      buf.positions.push(px, py, pz);
      buf.normals.push(vn.x, vn.y, vn.z);
      buf.uvs.push(k * 0.5, vCoord);
      buf.colors.push(c.r, c.g, c.b);
      buf.skinIndices.push(...jointsPath[i]);
      buf.skinWeights.push(...weightsPath[i]);
    }
  }

  for (let i = 0; i < segs; i++) {
    for (let k = 0; k < cols - 1; k++) {
      const a = baseVert + i * cols + k;
      const b = a + 1;
      const cIdx = a + cols;
      const d = cIdx + 1;
      buf.indices.push(a, cIdx, b);
      buf.indices.push(b, cIdx, d);
    }
  }
}

function pushOutOfEars(pt: THREE.Vector3): void {
  const absX = Math.abs(pt.x);
  if (absX > 0.068 && pt.y > 1.616 && pt.y < 1.688 && pt.z > 0.018 && pt.z < 0.072) {
    // Tuck smoothly over the ear helix or behind the ear without flaring outward past the ear lobe
    pt.x = Math.sign(pt.x) * Math.min(absX, 0.074);
    if (pt.y > 1.662) {
      pt.y = Math.max(pt.y, 1.688);
    } else {
      pt.z = Math.min(pt.z, 0.016);
    }
  }
}

function buildGeometryFromBuffers(buf: CardBuilderBuffers): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(buf.positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(buf.normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(buf.uvs, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(buf.colors, 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(buf.skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(buf.skinWeights, 4));
  geo.setIndex(buf.indices);
  geo.computeBoundingSphere();
  return geo;
}

export interface AldricHairGroom {
  group: THREE.Group;
  dispose: () => void;
}

export function createAldricHairGroom(
  bodyMesh: THREE.SkinnedMesh,
  textures: AldricTextureSet,
): AldricHairGroom {
  const group = new THREE.Group();
  group.name = 'aldric_hair_groom';
  group.userData.isHairOverlay = true;

  const samples = extractHeadSurfaceSamples(bodyMesh);
  const skullCenter = new THREE.Vector3(0, 1.702, 0.042);
  const rng = createRng(2026);

  const underCapMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.0,
    envMapIntensity: 0.25,
  });

  const hairMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: textures.hairCardMap,
    normalMap: textures.hairCardNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    vertexColors: true,
    alphaTest: 0.22,
    transparent: false,
    depthWrite: true,
    side: THREE.DoubleSide,
    roughness: 0.54,
    metalness: 0.0,
    specularIntensity: 0.42,
    specularColor: new THREE.Color(0xcab5a4),
    sheen: 0.35,
    sheenRoughness: 0.52,
    sheenColor: new THREE.Color(0x8a6d58),
    envMapIntensity: 0.52,
  });

  const browMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.browCardMap,
    vertexColors: true,
    alphaTest: 0.08,
    transparent: false,
    depthWrite: true,
    side: THREE.DoubleSide,
    roughness: 0.78,
    metalness: 0.0,
    envMapIntensity: 0.30,
  });

  // 0. CONFORMING INNER-SCALP MATTE UNDER-CAP (zero bare scalp gaps, zero UV singularities)
  const underShellGeo = buildConformingHairUnderShell(bodyMesh);
  if (underShellGeo) {
    const underMesh = new THREE.SkinnedMesh(underShellGeo, underCapMat);
    underMesh.name = 'aldric_hair_undercap';
    underMesh.castShadow = true;
    underMesh.receiveShadow = true;
    underMesh.bind(bodyMesh.skeleton, bodyMesh.bindMatrix);
    group.add(underMesh);
  }

  const hairBuf = createBuffers();
  const browBuf = createBuffers();

  // 1. SWEPT-BACK MEDIEVAL WARRIOR HAIRSTYLE (feathered hairline sweeping UP & BACK over full crown & nape)
  const scalpRows = [
    // Front hairline above forehead: sweeps upward onto the front crown, then back down occiput
    { latMin: -1.16, latMax: 1.16, count: 32, yBase: 1.743, zFront: 0.143, len: 0.165, width: 0.032, lift: 0.0044, isTemple: false },
    // Anterior crown fill
    { latMin: -1.20, latMax: 1.20, count: 30, yBase: 1.764, zFront: 0.120, len: 0.162, width: 0.036, lift: 0.0054, isTemple: false },
    // Crown apex locks draping smoothly down occipital skull
    { latMin: -1.16, latMax: 1.16, count: 26, yBase: 1.784, zFront: 0.068, len: 0.155, width: 0.038, lift: 0.0062, isTemple: false },
    // Back upper occipital locks draping down toward neck
    { latMin: -1.22, latMax: 1.22, count: 24, yBase: 1.742, zFront: 0.000, len: 0.135, width: 0.038, lift: 0.0058, isTemple: false },
    // Mid occipital volume
    { latMin: -1.16, latMax: 1.16, count: 22, yBase: 1.694, zFront: -0.038, len: 0.112, width: 0.036, lift: 0.0052, isTemple: false },
    // Lower occipital & nape layered tips (ending cleanly around y ~ 1.565..1.59)
    { latMin: -1.06, latMax: 1.06, count: 20, yBase: 1.646, zFront: -0.048, len: 0.082, width: 0.032, lift: 0.0046, isTemple: false },
    // Left & right temple sweeps filling upper temple & tucking over/behind the ears
    { latMin: -1.38, latMax: -0.76, count: 16, yBase: 1.738, zFront: 0.106, len: 0.118, width: 0.032, lift: 0.0038, isTemple: true },
    { latMin: 0.76, latMax: 1.38, count: 16, yBase: 1.738, zFront: 0.106, len: 0.118, width: 0.032, lift: 0.0038, isTemple: true },
  ];

  for (const row of scalpRows) {
    for (let i = 0; i < row.count; i++) {
      const frac = row.count === 1 ? 0.5 : i / (row.count - 1);
      const lat = THREE.MathUtils.lerp(row.latMin, row.latMax, frac) + (rng() - 0.5) * 0.05;

      const rx = Math.sin(lat) * 0.076;
      const rz = row.zFront - Math.abs(Math.sin(lat)) * 0.036;
      const ry = row.yBase - Math.abs(lat) * 0.018 + (rng() - 0.5) * 0.005;

      const query = new THREE.Vector3(rx, ry, rz);
      const prefer = query.clone().sub(skullCenter).normalize();
      const rootSurf = findNearestSurface(samples, query, prefer);

      const segs = 7;
      const pts: THREE.Vector3[] = [];
      const nrms: THREE.Vector3[] = [];
      const joints: [number, number, number, number][] = [];
      const weights: [number, number, number, number][] = [];

      const cur = rootSurf.pos.clone().addScaledVector(rootSurf.normal, 0.0036);
      const stepLen = (row.len * (0.88 + rng() * 0.24)) / segs;

      // Continuous center-free lateral sweep so there is never a gap at x = 0
      const sideBias = Math.sin(lat) * 0.12 + (rng() - 0.5) * 0.12;

      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        if (s > 0) {
          let desiredY: number;
          let desiredZ: number;
          if (row.isTemple) {
            desiredY = cur.z > 0.025 ? -0.18 : -0.82;
            desiredZ = cur.z > 0.025 ? -0.94 : -0.45;
          } else if (cur.z > 0.070) {
            const frontT = Math.min(1, (cur.z - 0.070) / 0.075);
            desiredY = 0.06 + frontT * 0.48;
            desiredZ = -0.86;
          } else if (cur.z > 0.010) {
            const domeT = (cur.z - 0.010) / 0.060;
            desiredY = -0.78 * (1 - domeT) + 0.06 * domeT;
            desiredZ = -0.60 * (1 - domeT) - 0.96 * domeT;
          } else {
            desiredY = -0.94;
            desiredZ = -0.26;
          }

          const desired = new THREE.Vector3(
            sideBias * (1 - t * 0.45),
            desiredY,
            desiredZ,
          ).normalize();

          const surfN = nrms[s - 1];
          desired.addScaledVector(surfN, -desired.dot(surfN) * 0.85).normalize();
          cur.addScaledVector(desired, stepLen);

          const surfPrefer = cur.clone().sub(skullCenter).normalize();
          const near = findNearestSurface(samples, cur, surfPrefer);
          const targetClear = 0.0048 + row.lift * Math.sin(t * Math.PI * 0.9);
          const signedDist = cur.clone().sub(near.pos).dot(near.normal);
          cur.addScaledVector(near.normal, targetClear - signedDist);

          pushOutOfEars(cur);
          pts.push(cur.clone());
          nrms.push(near.normal.clone());
          joints.push(near.joints);
          weights.push(near.weights);
        } else {
          pushOutOfEars(cur);
          pts.push(cur.clone());
          nrms.push(rootSurf.normal.clone());
          joints.push(rootSurf.joints);
          weights.push(rootSurf.weights);
        }
      }

      const shade = 0.82 + rng() * 0.34;
      const rootCol = new THREE.Color(0.56 * shade, 0.50 * shade, 0.46 * shade);
      const tipCol = new THREE.Color(0.94 * shade, 0.86 * shade, 0.80 * shade);
      addCurvedHairRibbon(
        hairBuf,
        pts,
        nrms,
        joints,
        weights,
        row.width * (0.9 + rng() * 0.2),
        row.width * (0.55 + rng() * 0.2),
        rootCol,
        tipCol,
        0.0024,
      );
    }
  }

  // 2. NATURAL MEDIEVAL EYEBROWS (16 overlapping micro-cards per brow forming smooth hair arches)
  for (const sideSign of [-1, 1]) {
    const browCount = 16;
    for (let i = 0; i < browCount; i++) {
      const f = i / (browCount - 1);
      const x0 = sideSign * THREE.MathUtils.lerp(0.012, 0.041, f);
      const x1 = sideSign * THREE.MathUtils.lerp(0.021, 0.050, f);
      const yArch = 1.696 - f * 0.0052 + Math.sin(f * Math.PI) * 0.0026;

      const pStartQuery = new THREE.Vector3(x0, yArch + (rng() - 0.5) * 0.0008, 0.155);
      const pEndQuery = new THREE.Vector3(x1, yArch - 0.0014, 0.149);
      const browPrefer = new THREE.Vector3(sideSign * 0.2, 0.15, 0.96).normalize();

      const s0 = findNearestSurface(samples, pStartQuery, browPrefer);
      const s1 = findNearestSurface(samples, pEndQuery, browPrefer);
      const sMid = findNearestSurface(samples, pStartQuery.clone().lerp(pEndQuery, 0.5), browPrefer);

      const pts = [
        s0.pos.clone().addScaledVector(s0.normal, 0.0012),
        sMid.pos.clone().addScaledVector(sMid.normal, 0.0016),
        s1.pos.clone().addScaledVector(s1.normal, 0.0012),
      ];
      const nrms = [s0.normal.clone(), sMid.normal.clone(), s1.normal.clone()];
      const joints = [s0.joints, sMid.joints, s1.joints];
      const weights = [s0.weights, sMid.weights, s1.weights];

      const shade = 0.85 + rng() * 0.25;
      const taperWidth = 1 - Math.pow(Math.max(0, (f - 0.45) / 0.55), 1.4) * 0.48;
      addCurvedHairRibbon(
        browBuf,
        pts,
        nrms,
        joints,
        weights,
        0.0074 * taperWidth,
        0.0048 * taperWidth,
        new THREE.Color(0.86 * shade, 0.80 * shade, 0.76 * shade),
        new THREE.Color(0.96 * shade, 0.90 * shade, 0.86 * shade),
        0.0006,
      );
    }
  }

  // 3. MOUSTACHE (natural swept chevron locks hugging upper lip & blending cleanly into beard)
  const stachePerSide = 16;
  for (const sideSign of [-1, 1]) {
    for (let i = 0; i < stachePerSide; i++) {
      const f = i / (stachePerSide - 1);
      const xRoot = sideSign * THREE.MathUtils.lerp(0.0015, 0.034, f);
      const yRoot = 1.622 - f * 0.006 + (rng() - 0.5) * 0.0014;
      const q = new THREE.Vector3(xRoot, yRoot, 0.165);
      const prefer = new THREE.Vector3(sideSign * 0.35, -0.1, 0.92).normalize();
      const s0 = findNearestSurface(samples, q, prefer);

      const segs = 3;
      const pts: THREE.Vector3[] = [s0.pos.clone().addScaledVector(s0.normal, 0.0014)];
      const nrms: THREE.Vector3[] = [s0.normal.clone()];
      const joints: [number, number, number, number][] = [s0.joints];
      const weights: [number, number, number, number][] = [s0.weights];

      const cur = pts[0].clone();
      const totalLen = 0.015 + f * 0.010 + rng() * 0.002;
      const flowDir = new THREE.Vector3(sideSign * (0.42 + f * 0.38), -0.84, 0.08 - f * 0.32).normalize();

      for (let s = 1; s <= segs; s++) {
        const t = s / segs;
        cur.addScaledVector(flowDir, totalLen / segs);
        const near = findNearestSurface(samples, cur, prefer);
        const targetClear = 0.0020 + t * 0.0018;
        const dist = cur.clone().sub(near.pos).dot(near.normal);
        cur.addScaledVector(near.normal, targetClear - dist);
        pts.push(cur.clone());
        nrms.push(near.normal.clone());
        joints.push(near.joints);
        weights.push(near.weights);
      }

      const shade = 0.80 + rng() * 0.30;
      addCurvedHairRibbon(
        hairBuf,
        pts,
        nrms,
        joints,
        weights,
        0.0080,
        0.0046,
        new THREE.Color(0.60 * shade, 0.53 * shade, 0.48 * shade),
        new THREE.Color(0.92 * shade, 0.84 * shade, 0.78 * shade),
        0.0013,
      );
    }
  }

  // 4. COHESIVE CHEEK-TO-CHIN MEDIEVAL BEARD (sideburns -> diagonal cheek flow -> chin)
  const jawCenter = new THREE.Vector3(0, 1.585, 0.075);

  // Diagonal cheek & mandible locks flowing forward-downward along jaw line
  for (const sideSign of [-1, 1]) {
    const cheekRows = [
      { yStart: 1.637, yEnd: 1.611, zStart: 0.074, zEnd: 0.132, count: 12, len: 0.028, width: 0.019 },
      { yStart: 1.616, yEnd: 1.590, zStart: 0.075, zEnd: 0.138, count: 14, len: 0.032, width: 0.020 },
      { yStart: 1.592, yEnd: 1.568, zStart: 0.078, zEnd: 0.144, count: 14, len: 0.036, width: 0.021 },
    ];
    for (const row of cheekRows) {
      for (let i = 0; i < row.count; i++) {
        const f = i / (row.count - 1);
        const qy = THREE.MathUtils.lerp(row.yStart, row.yEnd, f) + (rng() - 0.5) * 0.003;
        const qz = THREE.MathUtils.lerp(row.zStart, row.zEnd, f);
        const qx = sideSign * (0.070 - f * 0.036);

        // Leave lips clear
        if (qy > 1.586 && Math.abs(qx) < 0.033 && qz > 0.125) continue;

        const query = new THREE.Vector3(qx, qy, qz);
        const prefer = query.clone().sub(jawCenter).normalize();
        const s0 = findNearestSurface(samples, query, prefer);

        const segs = 4;
        const pts: THREE.Vector3[] = [s0.pos.clone().addScaledVector(s0.normal, 0.0018)];
        const nrms: THREE.Vector3[] = [s0.normal.clone()];
        const joints: [number, number, number, number][] = [s0.joints];
        const weights: [number, number, number, number][] = [s0.weights];

        const cur = pts[0].clone();
        const strandLen = row.len * (0.88 + rng() * 0.26);
        const flowDir = new THREE.Vector3(-sideSign * 0.34, -0.88, 0.34).normalize();

        for (let s = 1; s <= segs; s++) {
          const t = s / segs;
          cur.addScaledVector(flowDir, strandLen / segs);
          const near = findNearestSurface(samples, cur, prefer);
          const targetClear = 0.0024 + t * 0.0028;
          const dist = cur.clone().sub(near.pos).dot(near.normal);
          cur.addScaledVector(near.normal, targetClear - dist);
          pts.push(cur.clone());
          nrms.push(near.normal.clone());
          joints.push(near.joints);
          weights.push(near.weights);
        }

        const shade = 0.80 + rng() * 0.34;
        addCurvedHairRibbon(
          hairBuf,
          pts,
          nrms,
          joints,
          weights,
          row.width,
          row.width * 0.58,
          new THREE.Color(0.54 * shade, 0.48 * shade, 0.44 * shade),
          new THREE.Color(0.90 * shade, 0.84 * shade, 0.78 * shade),
          0.0018,
        );
      }
    }
  }

  // Front Chin, Soul Patch & Lower Jawline Volume (tapered outer silhouette)
  const chinTiers = [
    { y: 1.582, angleMax: 0.60, count: 16, len: 0.030, width: 0.015, lift: 0.0026 },
    { y: 1.564, angleMax: 0.74, count: 22, len: 0.034, width: 0.016, lift: 0.0032 },
    { y: 1.547, angleMax: 0.62, count: 20, len: 0.028, width: 0.015, lift: 0.0028 },
  ];

  for (const tier of chinTiers) {
    for (let i = 0; i < tier.count; i++) {
      const f = tier.count === 1 ? 0.5 : i / (tier.count - 1);
      const ang = THREE.MathUtils.lerp(-tier.angleMax, tier.angleMax, f) + (rng() - 0.5) * 0.04;
      const centerTaper = 0.58 + 0.42 * Math.max(0, Math.cos(ang * 1.45));

      const qx = Math.sin(ang) * 0.062;
      const qz = 0.084 + Math.cos(ang) * 0.068;
      const query = new THREE.Vector3(qx, tier.y + (rng() - 0.5) * 0.003, qz);
      const prefer = query.clone().sub(jawCenter).normalize();
      prefer.y = Math.min(prefer.y, 0.05);
      prefer.normalize();

      const s0 = findNearestSurface(samples, query, prefer);

      const segs = 4;
      const pts: THREE.Vector3[] = [s0.pos.clone().addScaledVector(s0.normal, 0.0018)];
      const nrms: THREE.Vector3[] = [s0.normal.clone()];
      const joints: [number, number, number, number][] = [s0.joints];
      const weights: [number, number, number, number][] = [s0.weights];

      const cur = pts[0].clone();
      const strandLen = tier.len * centerTaper * (0.88 + rng() * 0.24);
      const flowDir = new THREE.Vector3(-Math.sin(ang) * 0.14, -0.95, Math.cos(ang) * 0.18 - 0.06).normalize();

      for (let s = 1; s <= segs; s++) {
        const t = s / segs;
        cur.addScaledVector(flowDir, strandLen / segs);
        const near = findNearestSurface(samples, cur, prefer);
        const targetClear = tier.lift + t * 0.0034;
        const dist = cur.clone().sub(near.pos).dot(near.normal);
        if (dist < targetClear) cur.addScaledVector(near.normal, targetClear - dist);
        pts.push(cur.clone());
        nrms.push(near.normal.clone());
        joints.push(near.joints);
        weights.push(near.weights);
      }

      const shade = 0.80 + rng() * 0.34;
      addCurvedHairRibbon(
        hairBuf,
        pts,
        nrms,
        joints,
        weights,
        tier.width * centerTaper,
        tier.width * 0.46 * centerTaper,
        new THREE.Color(0.54 * shade, 0.48 * shade, 0.44 * shade),
        new THREE.Color(0.92 * shade, 0.85 * shade, 0.80 * shade),
        0.0018,
      );
    }
  }

  const hairGeo = buildGeometryFromBuffers(hairBuf);
  const hairMesh = new THREE.SkinnedMesh(hairGeo, hairMat);
  hairMesh.name = 'aldric_hair_beard';
  hairMesh.castShadow = true;
  hairMesh.receiveShadow = true;
  hairMesh.bind(bodyMesh.skeleton, bodyMesh.bindMatrix);
  group.add(hairMesh);

  const browGeo = buildGeometryFromBuffers(browBuf);
  const browMesh = new THREE.SkinnedMesh(browGeo, browMat);
  browMesh.name = 'aldric_eyebrows_lashes';
  browMesh.castShadow = false;
  browMesh.receiveShadow = true;
  browMesh.bind(bodyMesh.skeleton, bodyMesh.bindMatrix);
  group.add(browMesh);

  return {
    group,
    dispose: () => {
      underShellGeo?.dispose();
      hairGeo.dispose();
      browGeo.dispose();
      underCapMat.dispose();
      hairMat.dispose();
      browMat.dispose();
    },
  };
}
