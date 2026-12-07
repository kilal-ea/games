import * as THREE from 'three';
import { createGroundTextureSet } from './textures';

export const ARENA_PLAYABLE_RADIUS = 32;
export const TERRAIN_SIZE = 180;

export function getGroundHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const angle = Math.atan2(z, x);

  const broad =
    Math.sin(x * 0.065 + 0.4) * Math.cos(z * 0.06 - 0.3) * 0.85 +
    Math.sin(x * 0.13 - z * 0.11) * 0.28;
  const detail =
    Math.sin(x * 0.42 + z * 0.37) * 0.065 +
    Math.cos(x * 0.71 - z * 0.63) * 0.035;

  const ringWeight = THREE.MathUtils.smoothstep(r, 8.5, 16.5);
  const innerMicro = Math.sin(x * 0.55) * Math.cos(z * 0.52) * 0.035;

  const pathMask =
    Math.exp(-Math.pow(Math.sin(angle - 0.35), 2) * 18) *
    THREE.MathUtils.smoothstep(r, 9, 14) *
    (1 - THREE.MathUtils.smoothstep(r, 26, 36));

  const outerRise = Math.pow(Math.max(0, (r - 30) / 36), 1.65) * 6.8;
  const ridgeDetail =
    r > 28
      ? (Math.sin(angle * 5 + 0.8) * 1.15 + Math.cos(angle * 3 - 0.5) * 0.85) *
        THREE.MathUtils.smoothstep(r, 28, 48)
      : 0;

  return (
    innerMicro * (1 - ringWeight) +
    (broad * 0.85 + detail) * ringWeight * (1 - pathMask * 0.45) +
    outerRise +
    ridgeDetail
  );
}

export function getDirtMask(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const angle = Math.atan2(z, x);

  const edgeNoise =
    Math.sin(angle * 7 + r * 0.25) * 1.15 +
    Math.cos(angle * 11 - x * 0.22) * 0.75;
  const centralYard = 1 - THREE.MathUtils.smoothstep(r + edgeNoise, 7.6, 12.6);

  const trailA =
    Math.exp(-Math.pow(Math.sin(angle - 0.45), 2) * 26) *
    (1 - THREE.MathUtils.smoothstep(r, 18, 28));
  const trailB =
    Math.exp(-Math.pow(Math.sin(angle + 2.45), 2) * 24) *
    (1 - THREE.MathUtils.smoothstep(r, 16, 26));

  const ruinPatch =
    Math.exp(-((x - 13) * (x - 13) + (z + 8) * (z + 8)) / 18) * 0.75 +
    Math.exp(-((x + 14) * (x + 14) + (z - 9) * (z - 9)) / 20) * 0.7;

  return THREE.MathUtils.clamp(centralYard + trailA * 0.78 + trailB * 0.72 + ruinPatch, 0, 1);
}

export function getGroundNormal(x: number, z: number, target = new THREE.Vector3()): THREE.Vector3 {
  const eps = 0.25;
  const hL = getGroundHeight(x - eps, z);
  const hR = getGroundHeight(x + eps, z);
  const hD = getGroundHeight(x, z - eps);
  const hU = getGroundHeight(x, z + eps);
  target.set(hL - hR, 2 * eps, hD - hU).normalize();
  return target;
}

export interface TerrainResult {
  mesh: THREE.Mesh;
  dispose: () => void;
}

export function createArenaTerrain(anisotropy: number): TerrainResult {
  const segments = 160;
  const geometry = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, segments, segments);
  geometry.rotateX(-Math.PI / 2);

  const pos = geometry.attributes.position;
  const colors = new Float32Array(pos.count * 3);

  const dirtColor = new THREE.Color(0x6b563c);
  const darkDirtColor = new THREE.Color(0x4b3c2b);
  const mossEdgeColor = new THREE.Color(0x4d582c);
  const grassRich = new THREE.Color(0x3a5223);
  const grassDry = new THREE.Color(0x5b6030);
  const hillsideRock = new THREE.Color(0x4c4c44);
  const tempColor = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = getGroundHeight(x, z);
    pos.setY(i, y);

    const dirt = getDirtMask(x, z);
    const r = Math.hypot(x, z);
    const patchNoise =
      (Math.sin(x * 0.23 + z * 0.19) * 0.5 + 0.5) * 0.6 +
      (Math.cos(x * 0.61 - z * 0.53) * 0.5 + 0.5) * 0.4;

    tempColor.copy(grassRich).lerp(grassDry, patchNoise * 0.65);

    const dirtMix = tempColor.clone();
    const wornTone = darkDirtColor.clone().lerp(dirtColor, 0.35 + patchNoise * 0.55);
    // Add subtle mossy transition ring between dirt and meadow
    if (dirt > 0.18 && dirt < 0.72) {
      wornTone.lerp(mossEdgeColor, 0.35);
    }
    dirtMix.lerp(wornTone, dirt);

    const slopeBlend = THREE.MathUtils.smoothstep(r, 34, 62) * THREE.MathUtils.smoothstep(y, 2.2, 6.5);
    dirtMix.lerp(hillsideRock, slopeBlend * 0.6);

    colors[i * 3] = dirtMix.r;
    colors[i * 3 + 1] = dirtMix.g;
    colors[i * 3 + 2] = dirtMix.b;
  }

  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();

  const groundTextures = createGroundTextureSet(anisotropy);

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: groundTextures.map,
    normalMap: groundTextures.normalMap,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: groundTextures.roughnessMap,
    roughness: 0.94,
    metalness: 0.02,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.name = 'ArenaTerrain';

  return {
    mesh,
    dispose: () => {
      geometry.dispose();
      material.dispose();
      groundTextures.dispose();
    },
  };
}
