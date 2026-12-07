import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ArenaWorldData, CylinderObstacle, QualityConfig } from '../types/game';
import { getDirtMask, getGroundHeight } from './terrain';
import {
  createFoliageTextureSet,
  createRockTextureSet,
  createStoneTextureSet,
  createWoodTextureSet,
} from './textures';

export interface EnvironmentController {
  worldData: ArenaWorldData;
  update: (elapsed: number, playerPos: THREE.Vector3) => void;
  rebuildVegetation: (quality: QualityConfig) => void;
  setShadowMapSize: (size: number, enabled: boolean) => void;
  dispose: () => void;
}

function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function createSkyDome(sunDirection: THREE.Vector3): { mesh: THREE.Mesh; dispose: () => void } {
  const geo = new THREE.SphereGeometry(145, 32, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: { value: sunDirection.clone().normalize() },
      uZenithColor: { value: new THREE.Color(0x5b7c9c) },
      uMidSkyColor: { value: new THREE.Color(0x9cb1bc) },
      uHorizonColor: { value: new THREE.Color(0xbac4ba) },
      uSunGlowColor: { value: new THREE.Color(0xffe1ae) },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      varying vec3 vWorldDir;
      uniform vec3 uSunDir;
      uniform vec3 uZenithColor;
      uniform vec3 uMidSkyColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunGlowColor;

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 upper = mix(uMidSkyColor, uZenithColor, smoothstep(0.18, 0.85, h));
        vec3 col = mix(uHorizonColor, upper, smoothstep(0.04, 0.34, h));

        float sunAmt = max(dot(dir, uSunDir), 0.0);
        col += uSunGlowColor * pow(sunAmt, 6.0) * 0.25;
        col += vec3(1.0, 0.94, 0.82) * pow(sunAmt, 140.0) * 0.9;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'SkyDome';
  return {
    mesh,
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}

function createGrassClumpGeometry(): THREE.BufferGeometry {
  const blades: THREE.BufferGeometry[] = [];
  const bladeCount = 6;

  for (let b = 0; b < bladeCount; b++) {
    const angle = (b / bladeCount) * Math.PI * 2 + (b % 2) * 0.42;
    const offsetR = b === 0 ? 0.01 : 0.065;
    const height = 0.36 + (b % 3) * 0.11;
    const width = 0.036;
    const lean = 0.1 + (b % 2) * 0.055;

    const segs = 3;
    const positions: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];

    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const ox = cosA * offsetR;
    const oz = sinA * offsetR;

    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const w = width * (1 - t * 0.92);
      const y = t * height;
      const curve = t * t * lean;
      const cx = ox + cosA * curve;
      const cz = oz + sinA * curve;

      positions.push(cx - sinA * w, y, cz + cosA * w);
      positions.push(cx + sinA * w, y, cz - cosA * w);

      normals.push(0, 0.88, 0.47);
      normals.push(0, 0.88, 0.47);
    }

    for (let s = 0; s < segs; s++) {
      const i0 = s * 2;
      const i1 = i0 + 1;
      const i2 = i0 + 2;
      const i3 = i0 + 3;
      indices.push(i0, i1, i2, i1, i3, i2);
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    g.setIndex(indices);
    blades.push(g);
  }

  const merged = mergeGeometries(blades, false);
  blades.forEach((b) => b.dispose());
  merged.computeVertexNormals();
  return merged;
}

function createWildflowerGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const stem = new THREE.CylinderGeometry(0.007, 0.011, 0.36, 5);
  stem.translate(0, 0.18, 0);
  parts.push(stem);

  for (let p = 0; p < 5; p++) {
    const a = (p / 5) * Math.PI * 2;
    const petal = new THREE.PlaneGeometry(0.042, 0.06);
    petal.rotateX(-Math.PI * 0.42);
    petal.rotateY(a);
    petal.translate(Math.sin(a) * 0.03, 0.365, Math.cos(a) * 0.03);
    parts.push(petal);
  }

  const nonIndexed = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  parts.forEach((g) => g.dispose());
  const merged = mergeGeometries(nonIndexed, false);
  nonIndexed.forEach((g) => g.dispose());
  merged.computeVertexNormals();
  return merged;
}

function createOrganicFoliageClusterGeo(radius: number, seed: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, 2);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n =
      Math.sin(v.x * 4.2 + seed) * Math.cos(v.z * 4.1 - seed * 0.7) * 0.22 +
      Math.sin(v.y * 5.8 + v.x * 3.1) * 0.12;
    const s = 1 + n;
    pos.setXYZ(i, v.x * s, v.y * s, v.z * s);
  }
  geo.computeVertexNormals();
  return geo;
}

function createBoulderGeometry(seed: number): THREE.BufferGeometry {
  const rand = seededRandom(seed);
  const geo = new THREE.IcosahedronGeometry(1, 2);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();

  const p1 = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
  const p2 = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const n1 = Math.sin(v.dot(p1) * 3.4 + seed) * 0.18;
    const n2 = Math.cos(v.dot(p2) * 5.2 - seed * 0.5) * 0.1;
    const flattenBottom = v.y < 0 ? 0.58 : 1.0;
    const scale = 1 + n1 + n2;
    pos.setXYZ(i, v.x * scale, v.y * scale * flattenBottom, v.z * scale);
  }

  geo.computeVertexNormals();
  return geo;
}

function injectWindShader(
  material: THREE.MeshStandardMaterial,
  windTimeUniform: { value: number },
  amplitude = 0.085,
) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWindTime = windTimeUniform;
    shader.uniforms.uWindAmp = { value: amplitude };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uWindTime;
         uniform float uWindAmp;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         float hFactor = clamp(position.y * 2.2, 0.0, 1.4);
         vec4 worldInstPos = vec4(transformed, 1.0);
         #ifdef USE_INSTANCING
           worldInstPos = instanceMatrix * worldInstPos;
         #endif
         float gust = sin(uWindTime * 1.9 + worldInstPos.x * 0.45 + worldInstPos.z * 0.35)
                    + 0.45 * cos(uWindTime * 3.1 - worldInstPos.x * 0.8 + worldInstPos.z * 0.7);
         transformed.x += gust * uWindAmp * hFactor * hFactor;
         transformed.z += gust * (uWindAmp * 0.55) * hFactor * hFactor;`,
      );
  };
  material.customProgramCacheKey = () => `wind_${amplitude}`;
}

function buildStoneArchway(
  stoneMat: THREE.MeshStandardMaterial,
  mossStoneMat: THREE.MeshStandardMaterial,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'RuinedArchway';

  const plinthGeo = new THREE.BoxGeometry(1.35, 0.55, 1.35);
  const leftPlinth = new THREE.Mesh(plinthGeo, mossStoneMat);
  leftPlinth.position.set(-2.2, 0.275, 0);
  const rightPlinth = new THREE.Mesh(plinthGeo, mossStoneMat);
  rightPlinth.position.set(2.2, 0.275, 0);

  const blockGeo = new THREE.BoxGeometry(1.02, 0.92, 1.02);
  for (let i = 0; i < 4; i++) {
    const lb = new THREE.Mesh(blockGeo, i % 2 === 0 ? stoneMat : mossStoneMat);
    lb.position.set(-2.2, 0.55 + 0.46 + i * 0.9, 0);
    lb.rotation.y = (i % 2 === 0 ? 1 : -1) * 0.03;
    group.add(lb);

    if (i < 3) {
      const rb = new THREE.Mesh(blockGeo, i === 0 ? mossStoneMat : stoneMat);
      rb.position.set(2.2, 0.55 + 0.46 + i * 0.9, 0);
      rb.rotation.y = (i % 2 === 0 ? -1 : 1) * 0.04;
      group.add(rb);
    }
  }

  const capGeo = new THREE.BoxGeometry(1.28, 0.34, 1.28);
  const leftCap = new THREE.Mesh(capGeo, stoneMat);
  leftCap.position.set(-2.2, 4.25, 0);

  const voussoirGeo = new THREE.BoxGeometry(0.76, 0.56, 0.94);
  for (let a = 0; a < 4; a++) {
    const theta = 0.22 + a * 0.34;
    const r = 2.15;
    const vx = -Math.cos(theta) * r;
    const vy = 4.35 + Math.sin(theta) * r * 0.72;
    const v = new THREE.Mesh(voussoirGeo, a === 3 ? mossStoneMat : stoneMat);
    v.position.set(vx, vy, 0);
    v.rotation.z = -theta + Math.PI * 0.5;
    group.add(v);
  }

  const fallenBlock1 = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.7, 0.88), mossStoneMat);
  fallenBlock1.position.set(1.55, 0.32, 1.15);
  fallenBlock1.rotation.set(0.18, 0.54, -0.22);

  const fallenBlock2 = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.52, 0.78), stoneMat);
  fallenBlock2.position.set(0.25, 0.22, 0.92);
  fallenBlock2.rotation.set(-0.14, 1.12, 0.16);

  group.add(leftPlinth, rightPlinth, leftCap, fallenBlock1, fallenBlock2);
  group.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) {
      c.castShadow = true;
      c.receiveShadow = true;
    }
  });
  return group;
}

function buildLowStoneWallSegment(
  length: number,
  height: number,
  stoneMat: THREE.MeshStandardMaterial,
  mossStoneMat: THREE.MeshStandardMaterial,
  seed: number,
): THREE.Group {
  const rand = seededRandom(seed);
  const group = new THREE.Group();
  const blocks = Math.max(3, Math.round(length / 1.05));
  const bw = length / blocks;

  for (let i = 0; i < blocks; i++) {
    const x = -length * 0.5 + bw * (i + 0.5);
    const hBase = height * (0.65 + rand() * 0.35);
    const geo = new THREE.BoxGeometry(bw * 0.96, hBase, 0.78 + rand() * 0.12);
    const mesh = new THREE.Mesh(geo, i % 2 === 0 ? stoneMat : mossStoneMat);
    mesh.position.set(x, hBase * 0.5 - 0.08, (rand() - 0.5) * 0.06);
    mesh.rotation.y = (rand() - 0.5) * 0.05;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);

    if (rand() > 0.35) {
      const topH = 0.28 + rand() * 0.24;
      const topGeo = new THREE.BoxGeometry(bw * 0.82, topH, 0.68);
      const top = new THREE.Mesh(topGeo, mossStoneMat);
      top.position.set(x + (rand() - 0.5) * 0.08, hBase + topH * 0.5 - 0.1, 0);
      top.rotation.z = (rand() - 0.5) * 0.06;
      top.castShadow = true;
      top.receiveShadow = true;
      group.add(top);
    }
  }
  return group;
}

function buildTrainingPell(
  woodMat: THREE.MeshStandardMaterial,
  ropeMat: THREE.MeshStandardMaterial,
  rockMat: THREE.MeshStandardMaterial,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'TrainingPell';

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.42, 0.25, 10), rockMat);
  base.position.y = 0.1;

  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.18, 1.85, 12), woodMat);
  post.position.y = 0.92;

  const cross = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.065, 0.92, 10), woodMat);
  cross.rotation.z = Math.PI / 2;
  cross.position.y = 1.42;

  for (let r = 0; r < 5; r++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.165, 0.024, 8, 18), ropeMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.86 + r * 0.065;
    group.add(ring);
  }

  const cap = new THREE.Mesh(
    new THREE.SphereGeometry(0.155, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.5),
    woodMat,
  );
  cap.position.y = 1.84;

  group.add(base, post, cross, cap);
  group.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) {
      c.castShadow = true;
      c.receiveShadow = true;
    }
  });
  return group;
}

function buildWeaponRack(
  woodMat: THREE.MeshStandardMaterial,
  ironMat: THREE.MeshStandardMaterial,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'WeaponRack';

  const legGeo = new THREE.BoxGeometry(0.09, 1.38, 0.09);
  for (const sx of [-0.75, 0.75]) {
    const legF = new THREE.Mesh(legGeo, woodMat);
    legF.position.set(sx, 0.64, 0.22);
    legF.rotation.x = -0.22;
    const legB = new THREE.Mesh(legGeo, woodMat);
    legB.position.set(sx, 0.64, -0.22);
    legB.rotation.x = 0.22;
    group.add(legF, legB);
  }

  const topRail = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.08, 0.1), woodMat);
  topRail.position.set(0, 1.24, 0);
  const lowRail = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.08, 0.14), woodMat);
  lowRail.position.set(0, 0.42, 0.16);
  group.add(topRail, lowRail);

  for (let i = 0; i < 3; i++) {
    const sw = new THREE.Group();
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.92, 0.018), woodMat);
    blade.position.y = 0.46;
    const guard = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.03, 0.035), ironMat);
    guard.position.y = 0.92;
    const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.18, 8), ironMat);
    grip.position.y = 1.02;
    sw.add(blade, guard, grip);
    sw.position.set(-0.42 + i * 0.42, 0.15, 0.26);
    sw.rotation.x = -0.18;
    group.add(sw);
  }

  group.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) {
      c.castShadow = true;
      c.receiveShadow = true;
    }
  });
  return group;
}

function buildTree(
  barkMat: THREE.MeshStandardMaterial,
  foliageMat: THREE.MeshStandardMaterial,
  crownGeos: THREE.BufferGeometry[],
  seed: number,
  scale: number,
): THREE.Group {
  const rand = seededRandom(seed);
  const group = new THREE.Group();

  const trunkH = 3.1 + rand() * 1.3;
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.35, trunkH, 9), barkMat);
  trunk.position.y = trunkH * 0.5 - 0.15;
  trunk.rotation.z = (rand() - 0.5) * 0.1;
  trunk.rotation.x = (rand() - 0.5) * 0.1;
  trunk.castShadow = true;
  trunk.receiveShadow = true;
  group.add(trunk);

  for (let r = 0; r < 3; r++) {
    const a = (r / 3) * Math.PI * 2 + rand();
    const root = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.19, 0.75, 6), barkMat);
    root.position.set(Math.cos(a) * 0.26, 0.16, Math.sin(a) * 0.26);
    root.rotation.z = -Math.cos(a) * 0.55;
    root.rotation.x = Math.sin(a) * 0.55;
    group.add(root);
  }

  for (let b = 0; b < 4; b++) {
    const ba = (b / 4) * Math.PI * 2 + rand() * 0.6;
    const limb = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.125, 1.85, 6), barkMat);
    limb.position.set(Math.cos(ba) * 0.52, trunkH * 0.74, Math.sin(ba) * 0.52);
    limb.rotation.z = -Math.cos(ba) * 0.72;
    limb.rotation.x = Math.sin(ba) * 0.72;
    limb.castShadow = true;
    group.add(limb);
  }

  const canopyCount = 7;
  for (let c = 0; c < canopyCount; c++) {
    const ca = (c / (canopyCount - 1)) * Math.PI * 2 + rand() * 0.6;
    const cr = c === 0 ? 0.15 : 0.85 + rand() * 0.75;
    const cy = c === 0 ? trunkH + 1.05 : trunkH + 0.1 + rand() * 0.85;
    const geo = crownGeos[c % crownGeos.length];

    const leafCluster = new THREE.Mesh(geo, foliageMat);
    leafCluster.position.set(Math.cos(ca) * cr, cy, Math.sin(ca) * cr);
    const sx = (c === 0 ? 1.15 : 0.85) + rand() * 0.3;
    const sy = 0.65 + rand() * 0.22;
    leafCluster.scale.set(sx, sy, sx * (0.9 + rand() * 0.2));
    leafCluster.rotation.set((rand() - 0.5) * 0.3, rand() * Math.PI * 2, (rand() - 0.5) * 0.3);
    leafCluster.castShadow = true;
    leafCluster.receiveShadow = true;
    group.add(leafCluster);
  }

  group.scale.setScalar(scale);
  return group;
}

export function createArenaEnvironment(
  scene: THREE.Scene,
  anisotropy: number,
  initialQuality: QualityConfig,
): EnvironmentController {
  const obstacles: CylinderObstacle[] = [];
  const cameraOccluders: THREE.Object3D[] = [];
  const disposableItems: { dispose: () => void }[] = [];

  const fogColor = new THREE.Color(0xbac4ba);
  scene.background = fogColor;
  scene.fog = new THREE.FogExp2(fogColor.getHex(), 0.0125);

  const sunPos = new THREE.Vector3(28, 22, 16);
  const sky = createSkyDome(sunPos);
  scene.add(sky.mesh);
  disposableItems.push(sky);

  const hemiLight = new THREE.HemisphereLight(0xa2c0dd, 0x453d29, 0.8);
  hemiLight.position.set(0, 40, 0);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffdfb0, 2.35);
  sunLight.position.copy(sunPos);
  sunLight.castShadow = initialQuality.shadowsEnabled;
  sunLight.shadow.mapSize.set(initialQuality.shadowMapSize, initialQuality.shadowMapSize);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 90;
  const shadowExtent = 26;
  sunLight.shadow.camera.left = -shadowExtent;
  sunLight.shadow.camera.right = shadowExtent;
  sunLight.shadow.camera.top = shadowExtent;
  sunLight.shadow.camera.bottom = -shadowExtent;
  sunLight.shadow.bias = -0.00045;
  sunLight.shadow.normalBias = 0.025;
  sunLight.shadow.radius = 2.5;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const rimLight = new THREE.DirectionalLight(0xbcd0e8, 0.45);
  rimLight.position.set(-22, 12, -20);
  scene.add(rimLight);

  const stoneTex = createStoneTextureSet(anisotropy);
  const rockTex = createRockTextureSet(anisotropy);
  const foliageTex = createFoliageTextureSet(anisotropy);
  const woodTex = createWoodTextureSet(anisotropy, false);
  const barkTex = createWoodTextureSet(anisotropy, true);
  disposableItems.push(stoneTex, rockTex, foliageTex, woodTex, barkTex);

  const stoneMat = new THREE.MeshStandardMaterial({
    map: stoneTex.map,
    normalMap: stoneTex.normalMap,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughnessMap: stoneTex.roughnessMap,
    roughness: 0.88,
    metalness: 0.04,
    color: 0xc2bdb0,
  });
  const mossStoneMat = new THREE.MeshStandardMaterial({
    map: stoneTex.map,
    normalMap: stoneTex.normalMap,
    normalScale: new THREE.Vector2(1.3, 1.3),
    roughnessMap: stoneTex.roughnessMap,
    roughness: 0.92,
    metalness: 0.02,
    color: 0x949e84,
  });
  const rockMat = new THREE.MeshStandardMaterial({
    map: rockTex.map,
    normalMap: rockTex.normalMap,
    normalScale: new THREE.Vector2(1.35, 1.35),
    roughnessMap: rockTex.roughnessMap,
    roughness: 0.9,
    metalness: 0.03,
  });
  const woodMat = new THREE.MeshStandardMaterial({
    map: woodTex.map,
    normalMap: woodTex.normalMap,
    roughnessMap: woodTex.roughnessMap,
    roughness: 0.84,
    metalness: 0.03,
  });
  const barkMat = new THREE.MeshStandardMaterial({
    map: barkTex.map,
    normalMap: barkTex.normalMap,
    roughnessMap: barkTex.roughnessMap,
    roughness: 0.92,
    metalness: 0.02,
  });
  const ropeMat = new THREE.MeshStandardMaterial({
    color: 0x8a724d,
    roughness: 0.92,
    metalness: 0.0,
  });
  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x45494e,
    roughness: 0.45,
    metalness: 0.85,
  });

  const windTimeUniform = { value: 0 };

  const foliageMat = new THREE.MeshStandardMaterial({
    map: foliageTex.map,
    normalMap: foliageTex.normalMap,
    roughnessMap: foliageTex.roughnessMap,
    color: 0x9eb884,
    roughness: 0.86,
    metalness: 0.02,
  });
  injectWindShader(foliageMat, windTimeUniform, 0.045);

  disposableItems.push(
    stoneMat,
    mossStoneMat,
    rockMat,
    woodMat,
    barkMat,
    ropeMat,
    ironMat,
    foliageMat,
  );

  // Ruins & Training Yard Props
  const ruinsGroup = new THREE.Group();
  ruinsGroup.name = 'MedievalRuins';

  const arch = buildStoneArchway(stoneMat, mossStoneMat);
  arch.position.set(-12.5, getGroundHeight(-12.5, -9.5) - 0.1, -9.5);
  arch.rotation.y = 0.65;
  ruinsGroup.add(arch);
  cameraOccluders.push(arch);
  const archCos = Math.cos(0.65);
  const archSin = Math.sin(0.65);
  for (const lx of [-2.2, 2.2]) {
    obstacles.push({
      x: -12.5 + lx * archCos,
      z: -9.5 - lx * archSin,
      radius: 0.88,
      height: 4.5,
    });
  }

  const wallPlacements = [
    { x: 13.2, z: -7.5, rot: -0.95, len: 5.2, h: 1.5 },
    { x: 14.0, z: 6.2, rot: -2.05, len: 4.6, h: 1.25 },
    { x: -13.8, z: 7.4, rot: 2.15, len: 5.4, h: 1.4 },
    { x: 1.5, z: -15.2, rot: 0.08, len: 5.8, h: 1.35 },
  ];

  wallPlacements.forEach((wp, idx) => {
    const seg = buildLowStoneWallSegment(wp.len, wp.h, stoneMat, mossStoneMat, 200 + idx * 17);
    seg.position.set(wp.x, getGroundHeight(wp.x, wp.z) - 0.08, wp.z);
    seg.rotation.y = wp.rot;
    ruinsGroup.add(seg);
    cameraOccluders.push(seg);

    const wc = Math.cos(wp.rot);
    const ws = Math.sin(wp.rot);
    for (const s of [-0.34, 0, 0.34]) {
      const localX = wp.len * s;
      obstacles.push({
        x: wp.x + localX * wc,
        z: wp.z - localX * ws,
        radius: 0.72,
        height: wp.h + 0.4,
      });
    }
  });

  const tallPillarGroup = new THREE.Group();
  const baseBlock = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.7, 1.6), mossStoneMat);
  baseBlock.position.y = 0.35;
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(1.18, 3.6, 1.18), stoneMat);
  shaft.position.y = 2.45;
  const brokenTop = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.45, 0.9), mossStoneMat);
  brokenTop.position.set(-0.1, 4.35, 0.08);
  brokenTop.rotation.z = 0.14;
  tallPillarGroup.add(baseBlock, shaft, brokenTop);
  tallPillarGroup.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) {
      c.castShadow = true;
      c.receiveShadow = true;
    }
  });
  tallPillarGroup.position.set(11.4, getGroundHeight(11.4, 10.2) - 0.1, 10.2);
  tallPillarGroup.rotation.y = 0.32;
  ruinsGroup.add(tallPillarGroup);
  cameraOccluders.push(tallPillarGroup);
  obstacles.push({ x: 11.4, z: 10.2, radius: 1.05, height: 4.5 });

  // Sunken weathered boundary curb stones around training yard edge
  const ringRand = seededRandom(5512);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + ringRand() * 0.18;
    const rad = 9.2 + (ringRand() - 0.5) * 0.9;
    const sx = Math.cos(a) * rad;
    const sz = Math.sin(a) * rad;
    // Leave wide path openings
    if (Math.abs(Math.sin(a - 0.45)) < 0.28 || Math.abs(Math.sin(a + 2.45)) < 0.28) continue;

    const curb = new THREE.Mesh(
      new THREE.BoxGeometry(0.75 + ringRand() * 0.45, 0.26, 0.42 + ringRand() * 0.18),
      i % 2 === 0 ? mossStoneMat : rockMat,
    );
    curb.position.set(sx, getGroundHeight(sx, sz) + 0.02, sz);
    curb.rotation.set((ringRand() - 0.5) * 0.12, -a + Math.PI * 0.5, (ringRand() - 0.5) * 0.1);
    curb.castShadow = true;
    curb.receiveShadow = true;
    ruinsGroup.add(curb);
  }

  const pell = buildTrainingPell(woodMat, ropeMat, rockMat);
  pell.position.set(9.2, getGroundHeight(9.2, 2.2), 2.2);
  ruinsGroup.add(pell);
  cameraOccluders.push(pell);
  obstacles.push({ x: 9.2, z: 2.2, radius: 0.55, height: 1.9 });

  const rack = buildWeaponRack(woodMat, ironMat);
  rack.position.set(-9.6, getGroundHeight(-9.6, 2.8), 2.8);
  rack.rotation.y = 1.25;
  ruinsGroup.add(rack);
  cameraOccluders.push(rack);
  obstacles.push({ x: -9.6, z: 2.8, radius: 0.95, height: 1.3 });

  scene.add(ruinsGroup);

  // Organic Forest Perimeter Trees
  const crownGeos = [
    createOrganicFoliageClusterGeo(1.45, 11),
    createOrganicFoliageClusterGeo(1.22, 23),
    createOrganicFoliageClusterGeo(1.15, 37),
  ];
  crownGeos.forEach((g) => disposableItems.push(g));

  const treesGroup = new THREE.Group();
  treesGroup.name = 'ForestPerimeter';
  const treeRand = seededRandom(88421);
  const treeCount = 46;

  for (let i = 0; i < treeCount; i++) {
    const baseAngle = (i / treeCount) * Math.PI * 2 + (treeRand() - 0.5) * 0.22;
    const dist = i < 16 ? 21 + treeRand() * 9 : 31 + treeRand() * 26;
    const tx = Math.cos(baseAngle) * dist;
    const tz = Math.sin(baseAngle) * dist;
    const ty = getGroundHeight(tx, tz);
    const scale = 0.85 + treeRand() * 0.65;

    const tree = buildTree(barkMat, foliageMat, crownGeos, 500 + i * 29, scale);
    tree.position.set(tx, ty - 0.08, tz);
    tree.rotation.y = treeRand() * Math.PI * 2;
    treesGroup.add(tree);

    if (dist < 35) {
      obstacles.push({ x: tx, z: tz, radius: 0.55 * scale, height: 4.5 });
      cameraOccluders.push(tree);
    }
  }
  scene.add(treesGroup);

  // Boulders & Mossy Rocks (using natural rockMat, NO brick seams!)
  const boulderGeo = createBoulderGeometry(404);
  disposableItems.push(boulderGeo);

  const boulderCount = 68;
  const boulders = new THREE.InstancedMesh(boulderGeo, rockMat, boulderCount);
  boulders.castShadow = true;
  boulders.receiveShadow = true;
  const rockRand = seededRandom(7731);
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();

  for (let i = 0; i < boulderCount; i++) {
    const a = rockRand() * Math.PI * 2;
    const r = 11.2 + rockRand() * 28;
    const rx = Math.cos(a) * r;
    const rz = Math.sin(a) * r;
    const ry = getGroundHeight(rx, rz);
    const s = 0.38 + Math.pow(rockRand(), 1.6) * 1.35;

    dummy.position.set(rx, ry + s * 0.12, rz);
    dummy.rotation.set(rockRand() * 0.4, rockRand() * Math.PI * 2, rockRand() * 0.4);
    dummy.scale.set(
      s * (0.9 + rockRand() * 0.35),
      s * (0.68 + rockRand() * 0.32),
      s * (0.9 + rockRand() * 0.35),
    );
    dummy.updateMatrix();
    boulders.setMatrixAt(i, dummy.matrix);

    cTmp.setRGB(
      0.72 + rockRand() * 0.18,
      0.73 + rockRand() * 0.16,
      0.66 + rockRand() * 0.14,
      THREE.SRGBColorSpace,
    );
    boulders.setColorAt(i, cTmp);

    if (s > 0.72 && r < 34) {
      obstacles.push({ x: rx, z: rz, radius: s * 0.85, height: s * 1.1 });
    }
  }
  boulders.instanceMatrix.needsUpdate = true;
  if (boulders.instanceColor) boulders.instanceColor.needsUpdate = true;
  boulders.computeBoundingSphere();
  scene.add(boulders);
  cameraOccluders.push(boulders);

  // Dynamic Vegetation (Grass Tufts, Wildflowers, Organic Bushes, Earth Pebbles)
  const vegetationGroup = new THREE.Group();
  vegetationGroup.name = 'DynamicVegetation';
  scene.add(vegetationGroup);

  const grassGeo = createGrassClumpGeometry();
  const grassMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.82,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  injectWindShader(grassMat, windTimeUniform, 0.095);

  const flowerGeo = createWildflowerGeometry();
  const flowerMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.72,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  injectWindShader(flowerMat, windTimeUniform, 0.11);

  const bushGeo = createOrganicFoliageClusterGeo(0.46, 77);
  const bushMat = new THREE.MeshStandardMaterial({
    map: foliageTex.map,
    normalMap: foliageTex.normalMap,
    roughnessMap: foliageTex.roughnessMap,
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.0,
  });
  injectWindShader(bushMat, windTimeUniform, 0.045);

  const pebbleGeo = new THREE.DodecahedronGeometry(0.085, 0);
  const pebbleMat = new THREE.MeshStandardMaterial({
    map: rockTex.map,
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.02,
  });

  disposableItems.push(grassGeo, grassMat, flowerGeo, flowerMat, bushGeo, bushMat, pebbleGeo, pebbleMat);

  const rebuildVegetation = (quality: QualityConfig) => {
    vegetationGroup.clear();
    const vegRand = seededRandom(99103);

    // 1. Dense Grass Tufts (with irregular tufts creeping into the arena perimeter)
    const grassCount = quality.grassCount;
    const grassInst = new THREE.InstancedMesh(grassGeo, grassMat, grassCount);
    grassInst.receiveShadow = true;
    grassInst.castShadow = false;

    let placedGrass = 0;
    let attempts = 0;
    while (placedGrass < grassCount && attempts < grassCount * 6) {
      attempts++;
      const a = vegRand() * Math.PI * 2;
      const r = 5.8 + Math.pow(vegRand(), 0.72) * 34;
      const gx = Math.cos(a) * r;
      const gz = Math.sin(a) * r;

      const dirt = getDirtMask(gx, gz);
      if (dirt > 0.62 && vegRand() > 0.09) continue;

      const gy = getGroundHeight(gx, gz);
      const hScale = (0.75 + vegRand() * 0.95) * (1 - dirt * 0.45);
      const wScale = 0.85 + vegRand() * 0.55;

      dummy.position.set(gx, gy - 0.025, gz);
      dummy.rotation.set((vegRand() - 0.5) * 0.16, vegRand() * Math.PI * 2, (vegRand() - 0.5) * 0.16);
      dummy.scale.set(wScale, hScale, wScale);
      dummy.updateMatrix();
      grassInst.setMatrixAt(placedGrass, dummy.matrix);

      // Properly converted sRGB -> linear natural olive/meadow/straw grass colors!
      const tintPick = vegRand();
      if (tintPick < 0.55) {
        cTmp.setRGB(
          0.22 + vegRand() * 0.09,
          0.34 + vegRand() * 0.1,
          0.12 + vegRand() * 0.05,
          THREE.SRGBColorSpace,
        );
      } else if (tintPick < 0.86) {
        cTmp.setRGB(
          0.31 + vegRand() * 0.09,
          0.39 + vegRand() * 0.09,
          0.14 + vegRand() * 0.05,
          THREE.SRGBColorSpace,
        );
      } else {
        cTmp.setRGB(
          0.44 + vegRand() * 0.1,
          0.4 + vegRand() * 0.08,
          0.17 + vegRand() * 0.05,
          THREE.SRGBColorSpace,
        );
      }
      grassInst.setColorAt(placedGrass, cTmp);
      placedGrass++;
    }
    grassInst.count = placedGrass;
    grassInst.instanceMatrix.needsUpdate = true;
    if (grassInst.instanceColor) grassInst.instanceColor.needsUpdate = true;
    grassInst.computeBoundingSphere();
    vegetationGroup.add(grassInst);

    // 2. Wildflowers
    const flowerCount = quality.wildflowerCount;
    const flowerInst = new THREE.InstancedMesh(flowerGeo, flowerMat, flowerCount);
    let placedFlowers = 0;
    attempts = 0;
    while (placedFlowers < flowerCount && attempts < flowerCount * 6) {
      attempts++;
      const a = vegRand() * Math.PI * 2;
      const r = 9.0 + vegRand() * 27;
      const fx = Math.cos(a) * r;
      const fz = Math.sin(a) * r;
      if (getDirtMask(fx, fz) > 0.42) continue;

      const fy = getGroundHeight(fx, fz);
      const s = 0.78 + vegRand() * 0.65;
      dummy.position.set(fx, fy - 0.01, fz);
      dummy.rotation.set((vegRand() - 0.5) * 0.2, vegRand() * Math.PI * 2, (vegRand() - 0.5) * 0.2);
      dummy.scale.setScalar(s);
      dummy.updateMatrix();
      flowerInst.setMatrixAt(placedFlowers, dummy.matrix);

      const fc = vegRand();
      if (fc < 0.42) cTmp.setHex(0xd6c687); // Chamomile cream
      else if (fc < 0.75) cTmp.setHex(0xd19f32); // Buttercup gold
      else cTmp.setHex(0x8864a8); // Wild heather
      flowerInst.setColorAt(placedFlowers, cTmp);
      placedFlowers++;
    }
    flowerInst.count = placedFlowers;
    flowerInst.instanceMatrix.needsUpdate = true;
    if (flowerInst.instanceColor) flowerInst.instanceColor.needsUpdate = true;
    flowerInst.computeBoundingSphere();
    vegetationGroup.add(flowerInst);

    // 3. Organic Woodland Bushes
    const bushCount = Math.round(95 * quality.foliageDensity);
    const bushInst = new THREE.InstancedMesh(bushGeo, bushMat, bushCount);
    bushInst.castShadow = true;
    bushInst.receiveShadow = true;
    for (let i = 0; i < bushCount; i++) {
      const a = vegRand() * Math.PI * 2;
      const r = 13.0 + vegRand() * 24;
      const bx = Math.cos(a) * r;
      const bz = Math.sin(a) * r;
      const by = getGroundHeight(bx, bz);
      const s = 0.75 + vegRand() * 1.1;

      dummy.position.set(bx, by + s * 0.18, bz);
      dummy.rotation.set(vegRand() * 0.3, vegRand() * Math.PI * 2, vegRand() * 0.3);
      dummy.scale.set(s * 1.25, s * 0.76, s * 1.15);
      dummy.updateMatrix();
      bushInst.setMatrixAt(i, dummy.matrix);

      cTmp.setRGB(
        0.55 + vegRand() * 0.28,
        0.65 + vegRand() * 0.25,
        0.48 + vegRand() * 0.2,
        THREE.SRGBColorSpace,
      );
      bushInst.setColorAt(i, cTmp);
    }
    bushInst.instanceMatrix.needsUpdate = true;
    if (bushInst.instanceColor) bushInst.instanceColor.needsUpdate = true;
    bushInst.computeBoundingSphere();
    vegetationGroup.add(bushInst);

    // 4. Natural Dark Earth & Slate Pebbles (NO chalky white stones!)
    const pebbleCount = quality.pebbleCount;
    const pebbleInst = new THREE.InstancedMesh(pebbleGeo, pebbleMat, pebbleCount);
    pebbleInst.receiveShadow = true;
    for (let i = 0; i < pebbleCount; i++) {
      const a = vegRand() * Math.PI * 2;
      const r = 2.0 + vegRand() * 22;
      const px = Math.cos(a) * r;
      const pz = Math.sin(a) * r;
      const py = getGroundHeight(px, pz);
      const s = 0.4 + vegRand() * 0.95;

      dummy.position.set(px, py - 0.03, pz);
      dummy.rotation.set(vegRand() * Math.PI, vegRand() * Math.PI, vegRand() * Math.PI);
      dummy.scale.set(s * 1.25, s * 0.48, s);
      dummy.updateMatrix();
      pebbleInst.setMatrixAt(i, dummy.matrix);

      const shade = 0.32 + vegRand() * 0.22;
      cTmp.setRGB(shade, shade * 0.94, shade * 0.84, THREE.SRGBColorSpace);
      pebbleInst.setColorAt(i, cTmp);
    }
    pebbleInst.instanceMatrix.needsUpdate = true;
    if (pebbleInst.instanceColor) pebbleInst.instanceColor.needsUpdate = true;
    pebbleInst.computeBoundingSphere();
    vegetationGroup.add(pebbleInst);
  };

  rebuildVegetation(initialQuality);

  // Atmospheric Sunbeam Pollen / Dust Motes
  const moteCount = 140;
  const motePositions = new Float32Array(moteCount * 3);
  const moteSeeds = new Float32Array(moteCount);
  const moteRand = seededRandom(3301);
  for (let i = 0; i < moteCount; i++) {
    motePositions[i * 3] = (moteRand() - 0.5) * 28;
    motePositions[i * 3 + 1] = 0.6 + moteRand() * 4.5;
    motePositions[i * 3 + 2] = (moteRand() - 0.5) * 28;
    moteSeeds[i] = moteRand() * Math.PI * 2;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
  const moteMat = new THREE.PointsMaterial({
    color: 0xffe8bd,
    size: 0.055,
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
  });
  const motes = new THREE.Points(moteGeo, moteMat);
  scene.add(motes);
  disposableItems.push(moteGeo, moteMat);

  const update = (elapsed: number, playerPos: THREE.Vector3) => {
    windTimeUniform.value = elapsed;

    sunLight.target.position.set(playerPos.x * 0.45, 0, playerPos.z * 0.45);
    sunLight.position.set(
      playerPos.x * 0.45 + sunPos.x,
      sunPos.y,
      playerPos.z * 0.45 + sunPos.z,
    );

    const posAttr = moteGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < moteCount; i++) {
      const s = moteSeeds[i];
      const y = posAttr.getY(i);
      posAttr.setX(i, posAttr.getX(i) + Math.sin(elapsed * 0.35 + s) * 0.0022);
      posAttr.setY(i, y + Math.cos(elapsed * 0.5 + s) * 0.0016);
    }
    posAttr.needsUpdate = true;
  };

  const setShadowMapSize = (size: number, enabled: boolean) => {
    sunLight.castShadow = enabled;
    if (sunLight.shadow.mapSize.width !== size) {
      sunLight.shadow.mapSize.set(size, size);
      sunLight.shadow.map?.dispose();
      sunLight.shadow.map = null;
    }
  };

  return {
    worldData: { obstacles, cameraOccluders },
    update,
    rebuildVegetation,
    setShadowMapSize,
    dispose: () => {
      vegetationGroup.clear();
      disposableItems.forEach((d) => d.dispose());
    },
  };
}
