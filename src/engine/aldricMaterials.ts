import * as THREE from 'three';
import type { AldricTextureSet } from './aldricTextures';

export type AldricPartKind =
  | 'body_skin'
  | 'areola'
  | 'lips'
  | 'fingernails'
  | 'toenails'
  | 'ears'
  | 'eyeballs';

export function identifyAldricPart(mesh: THREE.Mesh): AldricPartKind {
  const count = mesh.geometry.attributes.position?.count ?? 0;
  if (count === 457) return 'areola';
  if (count === 2210) return 'lips';
  if (count === 639) return 'fingernails';
  if (count === 1195) return 'toenails';
  if (count === 3444) return 'ears';
  if (count === 1076) return 'eyeballs';
  return 'body_skin';
}

function injectBindPoseVaryings(shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#include <common>
varying vec3 vBindPos;
varying vec3 vBindNormal;`,
    )
    .replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
vBindPos = position;
vBindNormal = objectNormal;`,
    );

  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <common>',
    `#include <common>
varying vec3 vBindPos;
varying vec3 vBindNormal;

float aldricHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float aldricNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(aldricHash(i + vec3(0,0,0)), aldricHash(i + vec3(1,0,0)), f.x),
        mix(aldricHash(i + vec3(0,1,0)), aldricHash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(aldricHash(i + vec3(0,0,1)), aldricHash(i + vec3(1,0,1)), f.x),
        mix(aldricHash(i + vec3(0,1,1)), aldricHash(i + vec3(1,1,1)), f.x), f.y), f.z);
}`,
  );
}

export function createSkinMaterial(
  textures: AldricTextureSet,
  options: { isEar?: boolean } = {},
): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: textures.skinAlbedo,
    normalMap: textures.skinNormal,
    normalScale: new THREE.Vector2(0.14, 0.14),
    roughnessMap: textures.skinRoughness,
    roughness: 0.60,
    metalness: 0.0,
    specularIntensity: 0.48,
    specularColor: new THREE.Color(0xfff0e6),
    sheen: 0.20,
    sheenRoughness: 0.68,
    sheenColor: new THREE.Color(0xf0b89c),
    clearcoat: 0.04,
    clearcoatRoughness: 0.52,
    envMapIntensity: 0.68,
    side: THREE.FrontSide,
  });

  const isEar = options.isEar ? 1.0 : 0.0;
  mat.customProgramCacheKey = () => (options.isEar ? 'aldric-ear-skin-v2' : 'aldric-body-skin-v2');

  mat.onBeforeCompile = (shader) => {
    injectBindPoseVaryings(shader);

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
vec3 bp = vBindPos;
vec3 bn = normalize(vBindNormal);

// Procedural 3D macro-variation in bind space (seamless across UV boundaries)
float macroN = aldricNoise(bp * 22.0);
float fineN = aldricNoise(bp * 115.0);

// Base weathered Northern European medieval warrior complexion (linear space)
vec3 baseSkin = vec3(0.47, 0.275, 0.195);
vec3 weatheredTan = vec3(0.39, 0.215, 0.142);
vec3 paleVentral = vec3(0.52, 0.330, 0.245);

// Sun exposure gradient: face, neck, forearms, dorsal hands slightly more tanned
float faceZone = smoothstep(1.42, 1.56, bp.y);
float forearmSun = smoothstep(0.32, 0.48, abs(bp.x)) * (1.0 - smoothstep(0.95, 1.25, bp.y));
float sunMask = clamp(faceZone * 0.65 + forearmSun * 0.55 + max(bn.y, 0.0) * 0.18, 0.0, 1.0);
vec3 tone = mix(baseSkin, weatheredTan, sunMask * 0.55);

// Sheltered ventral inner torso/palm/sole lighter tone
float innerTorso = (1.0 - smoothstep(0.06, 0.22, abs(bp.x))) * smoothstep(0.85, 1.40, bp.y) * smoothstep(0.05, 0.14, bp.z);
tone = mix(tone, paleVentral, innerTorso * 0.36);

// Subtle melanin mottling & freckle grain across shoulders/face/arms
tone *= mix(0.94, 1.05, macroN * 0.7 + fineN * 0.3);

// Facial capillary warmth: nose bridge/tip, cheekbones, brow & ears
float distNose = length(vec2(bp.x * 1.35, (bp.y - 1.642) * 1.4)) * step(0.13, bp.z);
float noseFlush = (1.0 - smoothstep(0.012, 0.042, distNose)) * smoothstep(0.135, 0.165, bp.z);
float cheekDist = length(vec2((abs(bp.x) - 0.042) * 1.1, (bp.y - 1.646) * 1.35));
float cheekFlush = (1.0 - smoothstep(0.015, 0.052, cheekDist)) * smoothstep(0.10, 0.145, bp.z);
float earFlush = ${isEar.toFixed(1)} * 0.45 + smoothstep(0.072, 0.088, abs(bp.x)) * smoothstep(1.62, 1.68, bp.y) * 0.35;
vec3 hemoglobinFlush = vec3(0.55, 0.215, 0.155);
tone = mix(tone, hemoglobinFlush, clamp(noseFlush * 0.34 + cheekFlush * 0.26 + earFlush * 0.28, 0.0, 0.5));

// Cool under-eye & temple shadow for believable facial bone depth
float underEyeDist = length(vec2((abs(bp.x) - 0.030) * 1.1, (bp.y - 1.662) * 2.1));
float underEyeMask = (1.0 - smoothstep(0.008, 0.028, underEyeDist)) * smoothstep(0.125, 0.15, bp.z);
tone = mix(tone, vec3(0.30, 0.195, 0.18), underEyeMask * 0.34);

// Eyelid lash-line framing
float eyeLashDist = length(vec2((abs(bp.x) - 0.031) * 0.9, (bp.y - 1.675) * 2.3));
float lidCrease = (1.0 - smoothstep(0.012, 0.022, eyeLashDist)) * smoothstep(0.136, 0.148, bp.z);
tone *= (1.0 - lidCrease * 0.30);

// Subtle scalp/brow/beard root follicle shadow so hair cards blend seamlessly into skin
float browDist = length(vec2((abs(bp.x) - 0.030) * 0.72, (bp.y - 1.693) * 2.8));
float browShadow = (1.0 - smoothstep(0.010, 0.024, browDist)) * smoothstep(0.132, 0.152, bp.z);

float beardJawMask = smoothstep(0.048, 0.135, bp.z) * (1.0 - smoothstep(1.615, 1.644, bp.y)) * smoothstep(1.525, 1.545, bp.y);
float mouthClear = 1.0 - smoothstep(0.010, 0.028, length(vec2(bp.x * 0.85, (bp.y - 1.602) * 1.8)));
float cheekStubble = beardJawMask * (1.0 - mouthClear * 0.75) * (0.55 + 0.45 * fineN);

float scalpMask = smoothstep(1.700, 1.740, bp.y) * (1.0 - smoothstep(0.105, 0.148, bp.z))
                + (1.0 - smoothstep(-0.01, 0.048, bp.z)) * smoothstep(1.605, 1.655, bp.y);
scalpMask = clamp(scalpMask, 0.0, 1.0);

vec3 follicleTint = vec3(0.16, 0.105, 0.08);
tone = mix(tone, follicleTint, clamp(browShadow * 0.38 + cheekStubble * 0.42 + scalpMask * 0.52, 0.0, 0.70));

// Subtle healed medieval warrior cheek scar
float scarLine = abs((bp.y - 1.652) - (bp.x - 0.042) * 0.85);
float scarMask = (1.0 - smoothstep(0.0012, 0.0038, scarLine))
               * smoothstep(0.024, 0.032, bp.x) * (1.0 - smoothstep(0.055, 0.064, bp.x))
               * smoothstep(0.115, 0.135, bp.z);
tone = mix(tone, vec3(0.54, 0.35, 0.30), scarMask * 0.46);

// Hands & Feet realism: knuckles, palms, dorsal veins, and calloused heels/soles
float handMask = smoothstep(0.43, 0.48, abs(bp.x)) * smoothstep(0.92, 0.98, bp.y) * (1.0 - smoothstep(1.11, 1.16, bp.y));
float palmSide = smoothstep(0.15, -0.35, bn.y) * smoothstep(0.0, 0.45, bn.z);
float dorsalSide = smoothstep(-0.1, 0.55, bn.y);
float knuckleBand = (1.0 - smoothstep(0.018, 0.048, abs(bp.z - 0.295))) * dorsalSide * handMask;
float dorsalVein = smoothstep(0.58, 0.68, abs(sin((bp.x * 95.0 + bp.z * 32.0) + macroN * 4.5))) * dorsalSide * handMask * (1.0 - smoothstep(0.29, 0.34, bp.z));
tone = mix(tone, vec3(0.54, 0.34, 0.27), handMask * palmSide * 0.34);
tone = mix(tone, vec3(0.48, 0.22, 0.16), knuckleBand * 0.35);
tone = mix(tone, vec3(0.32, 0.26, 0.25), dorsalVein * 0.15);

float footMask = (1.0 - smoothstep(0.08, 0.125, bp.y)) * (1.0 - smoothstep(0.24, 0.29, abs(bp.x)));
float soleSide = (1.0 - smoothstep(0.005, 0.025, bp.y)) + smoothstep(0.0, 0.35, -bn.y) * footMask;
float heelAndBall = (1.0 - smoothstep(0.03, 0.07, abs(bp.z - 0.005))) + (1.0 - smoothstep(0.03, 0.07, abs(bp.z - 0.135)));
tone = mix(tone, vec3(0.43, 0.28, 0.20), clamp(soleSide, 0.0, 1.0) * 0.35);
tone = mix(tone, vec3(0.46, 0.26, 0.18), clamp(heelAndBall, 0.0, 1.0) * footMask * 0.22);

// Body crease & joint ambient occlusion
float elbowCrease = (1.0 - smoothstep(0.015, 0.055, abs(abs(bp.x) - 0.315))) * (1.0 - smoothstep(1.16, 1.24, bp.y)) * smoothstep(1.10, 1.15, bp.y);
tone *= (1.0 - elbowCrease * 0.10);

diffuseColor.rgb *= tone;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
// Regional sebum/oiliness vs weathered dry skin
float tZoneMask = (1.0 - smoothstep(0.01, 0.045, abs(vBindPos.x))) * smoothstep(1.63, 1.72, vBindPos.y) * smoothstep(0.145, 0.168, vBindPos.z);
float palmFootCallous = (1.0 - smoothstep(0.005, 0.028, vBindPos.y)) * 0.16;
roughnessFactor = clamp(roughnessFactor - tZoneMask * 0.12 + palmFootCallous, 0.34, 0.88);`,
      )
      .replace(
        '#include <opaque_fragment>',
        `// Warm hemoglobin subsurface scattering approximation (ears, nose, cheeks, fingers)
vec3 viewDirW = normalize(vViewPosition);
float rim = pow(clamp(1.0 - abs(dot(normal, viewDirW)), 0.0, 1.0), 2.1);
float earSss = ${isEar.toFixed(1)} * 0.55 + smoothstep(0.070, 0.088, abs(vBindPos.x)) * smoothstep(1.62, 1.68, vBindPos.y) * 0.42;
float noseSss = (1.0 - smoothstep(0.012, 0.036, length(vBindPos.xy - vec2(0.0, 1.642)))) * smoothstep(0.150, 0.172, vBindPos.z) * 0.45;
float fingerSss = smoothstep(0.48, 0.56, abs(vBindPos.x)) * smoothstep(0.95, 1.08, vBindPos.y) * 0.32;
float sssWeight = clamp(0.15 + earSss + noseSss + fingerSss, 0.15, 0.85);
outgoingLight += vec3(0.40, 0.09, 0.04) * (0.12 + 0.52 * rim) * sssWeight * diffuseColor.rgb * 1.4;
#include <opaque_fragment>`,
      );
  };

  return mat;
}

export function createLipsMaterial(textures: AldricTextureSet): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    normalMap: textures.lipNormal,
    normalScale: new THREE.Vector2(0.24, 0.24),
    roughness: 0.48,
    metalness: 0.0,
    specularIntensity: 0.42,
    clearcoat: 0.08,
    clearcoatRoughness: 0.42,
    sheen: 0.12,
    sheenColor: new THREE.Color(0xb06c64),
    envMapIntensity: 0.58,
  });

  mat.customProgramCacheKey = () => 'aldric-lips-v2';
  mat.onBeforeCompile = (shader) => {
    injectBindPoseVaryings(shader);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
// Outer natural male lip vs recessed inner mouth cavity/tongue
float depthZ = smoothstep(0.146, 0.159, vBindPos.z);
vec3 outerLip = vec3(0.285, 0.132, 0.112);
vec3 wetInner = vec3(0.18, 0.065, 0.060);
float lipCenterCrease = 1.0 - smoothstep(0.0, 0.0042, abs(vBindPos.y - 1.602));
vec3 lipColor = mix(wetInner, outerLip, depthZ);
lipColor *= (1.0 - lipCenterCrease * 0.48);
diffuseColor.rgb *= lipColor;`,
    );
  };
  return mat;
}

export function createAreolaMaterial(textures: AldricTextureSet): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0x9b6b59),
    map: textures.skinAlbedo,
    normalMap: textures.skinNormal,
    normalScale: new THREE.Vector2(0.18, 0.18),
    roughness: 0.58,
    metalness: 0.0,
    envMapIntensity: 0.65,
  });
}

export function createNailMaterial(textures: AldricTextureSet): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: textures.nailAlbedo,
    roughness: 0.28,
    metalness: 0.0,
    clearcoat: 0.52,
    clearcoatRoughness: 0.22,
    specularIntensity: 0.7,
    envMapIntensity: 0.9,
  });

  mat.customProgramCacheKey = () => 'aldric-nail-v1';
  mat.onBeforeCompile = (shader) => {
    injectBindPoseVaryings(shader);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `#include <map_fragment>
// Natural keratin tint with subtle pale free edge at distal tips
float tipHint = smoothstep(0.32, 0.385, vBindPos.z) + (1.0 - smoothstep(0.025, 0.15, vBindPos.y)) * smoothstep(0.185, 0.214, vBindPos.z);
vec3 bedColor = vec3(0.62, 0.44, 0.37);
vec3 freeEdge = vec3(0.74, 0.66, 0.59);
diffuseColor.rgb *= mix(bedColor, freeEdge, clamp(tipHint * 0.55, 0.0, 0.7));`,
    );
  };
  return mat;
}

export function createEyeballMaterial(): THREE.MeshPhysicalMaterial {
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.12,
    metalness: 0.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.035,
    ior: 1.42,
    specularIntensity: 1.0,
    envMapIntensity: 1.35,
  });

  mat.customProgramCacheKey = () => 'aldric-eyeball-v2';
  mat.onBeforeCompile = (shader) => {
    injectBindPoseVaryings(shader);

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
// Verified eyeball poles from GLB: L=(0.0306, 1.6750, 0.1466), R=(-0.0306, 1.6750, 0.1466), r~0.0124m
vec2 eyeCenter = vec2(vBindPos.x >= 0.0 ? 0.0306 : -0.0306, 1.6750);
vec2 rel = (vBindPos.xy - eyeCenter) / 0.0124;
float r = length(rel);
float theta = atan(rel.y, rel.x);
float frontMask = smoothstep(0.132, 0.139, vBindPos.z);

// Sclera base (natural muted warm ivory with upper-lid shadow & peripheral veins)
vec3 sclera = vec3(0.74, 0.70, 0.66);
float cornerRed = smoothstep(0.60, 0.95, r);
float veinWave = sin(theta * 14.0 + r * 26.0 + aldricNoise(vBindPos * 380.0) * 3.5);
float veins = smoothstep(0.84, 0.99, veinWave) * smoothstep(0.56, 0.85, r) * 0.32;
sclera = mix(sclera, vec3(0.58, 0.25, 0.22), clamp(cornerRed * 0.28 + veins, 0.0, 0.52));
float upperLidAO = smoothstep(0.05, 0.60, rel.y) * 0.34;
sclera *= (1.0 - upperLidAO);

// Warrior steel-grey / hazel-amber striated iris
float fiberA = sin(theta * 42.0 + aldricNoise(vec3(theta * 6.0, r * 12.0, 1.0)) * 3.0) * 0.5 + 0.5;
float fiberB = sin(theta * 88.0 - r * 18.0) * 0.5 + 0.5;
float irisFibers = mix(fiberA, fiberB, 0.42);
vec3 outerIris = vec3(0.11, 0.15, 0.17);   // cool steel slate outer iris
vec3 midIris   = vec3(0.19, 0.24, 0.21);   // muted hazel-moss mid iris
vec3 innerIris = vec3(0.32, 0.24, 0.13);   // warm amber collarette near pupil
float rNorm = clamp((r - 0.175) / (0.475 - 0.175), 0.0, 1.0);
vec3 irisCol = mix(innerIris, midIris, smoothstep(0.0, 0.42, rNorm));
irisCol = mix(irisCol, outerIris, smoothstep(0.45, 0.92, rNorm));
irisCol *= mix(0.65, 1.38, irisFibers);

// Dark limbal ring framing the iris
float limbus = smoothstep(0.42, 0.47, r) * (1.0 - smoothstep(0.47, 0.505, r));
irisCol = mix(irisCol, vec3(0.035, 0.045, 0.055), limbus * 0.85);

// Blend pupil -> iris -> sclera
float isPupil = 1.0 - smoothstep(0.165, 0.185, r);
float isIris = (1.0 - smoothstep(0.47, 0.505, r)) * (1.0 - isPupil);

vec3 eyeRgb = sclera;
eyeRgb = mix(eyeRgb, irisCol, isIris * frontMask);
eyeRgb = mix(eyeRgb, vec3(0.015, 0.018, 0.022), isPupil * frontMask);
diffuseColor.rgb *= eyeRgb;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
vec2 rEyeCenter = vec2(vBindPos.x >= 0.0 ? 0.0306 : -0.0306, 1.6750);
float rIris = length((vBindPos.xy - rEyeCenter) / 0.0124);
float corneaMask = (1.0 - smoothstep(0.46, 0.51, rIris)) * smoothstep(0.134, 0.140, vBindPos.z);
roughnessFactor = mix(0.18, 0.05, corneaMask);`,
      );
  };
  return mat;
}
