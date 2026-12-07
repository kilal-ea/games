import * as THREE from 'three';
import { createAldricHairGroom, type AldricHairGroom } from './aldricHairGroom';
import {
  createAreolaMaterial,
  createEyeballMaterial,
  createLipsMaterial,
  createNailMaterial,
  createSkinMaterial,
  identifyAldricPart,
} from './aldricMaterials';
import { createAldricTextures, type AldricTextureSet } from './aldricTextures';

export type AldricAppearanceMode = 'warrior' | 'clay';

export interface AldricAppearanceController {
  setMode: (mode: AldricAppearanceMode) => void;
  setWireframe: (enabled: boolean) => void;
  getAddedTriangleCount: () => number;
  dispose: () => void;
}

export function applyAldricHumanAppearance(
  gltfRoot: THREE.Object3D,
  maxAnisotropy: number,
): AldricAppearanceController {
  const textures: AldricTextureSet = createAldricTextures(maxAnisotropy);

  const skinMat = createSkinMaterial(textures, { isEar: false });
  const earMat = createSkinMaterial(textures, { isEar: true });
  const lipsMat = createLipsMaterial(textures);
  const areolaMat = createAreolaMaterial(textures);
  const nailMat = createNailMaterial(textures);
  const eyeMat = createEyeballMaterial();

  const warriorMats: THREE.Material[] = [
    skinMat,
    earMat,
    lipsMat,
    areolaMat,
    nailMat,
    eyeMat,
  ];

  interface BoundSlot {
    mesh: THREE.Mesh;
    originalMaterial: THREE.Material | THREE.Material[];
    warriorMaterial: THREE.Material;
  }

  const slots: BoundSlot[] = [];
  let primaryBodyMesh: THREE.SkinnedMesh | null = null;

  gltfRoot.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (mesh.userData.isHairOverlay) return;

    const kind = identifyAldricPart(mesh);
    let targetMat: THREE.Material = skinMat;
    if (kind === 'ears') targetMat = earMat;
    else if (kind === 'lips') targetMat = lipsMat;
    else if (kind === 'areola') targetMat = areolaMat;
    else if (kind === 'fingernails' || kind === 'toenails') targetMat = nailMat;
    else if (kind === 'eyeballs') targetMat = eyeMat;
    else if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
      primaryBodyMesh = mesh as THREE.SkinnedMesh;
    }

    slots.push({
      mesh,
      originalMaterial: mesh.material,
      warriorMaterial: targetMat,
    });
    mesh.material = targetMat;
  });

  let hairGroom: AldricHairGroom | null = null;
  if (primaryBodyMesh) {
    const bodySkinned = primaryBodyMesh as THREE.SkinnedMesh;
    hairGroom = createAldricHairGroom(bodySkinned, textures);
    (bodySkinned.parent ?? gltfRoot).add(hairGroom.group);
  }

  let addedTris = 0;
  if (hairGroom) {
    hairGroom.group.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.isMesh && m.geometry) {
        if (m.geometry.index) addedTris += m.geometry.index.count / 3;
        else if (m.geometry.attributes.position) addedTris += m.geometry.attributes.position.count / 3;
      }
    });
  }

  return {
    setMode: (mode: AldricAppearanceMode) => {
      slots.forEach((slot) => {
        slot.mesh.material = mode === 'warrior' ? slot.warriorMaterial : slot.originalMaterial;
      });
      if (hairGroom) {
        hairGroom.group.visible = mode === 'warrior';
      }
    },
    setWireframe: (enabled: boolean) => {
      warriorMats.forEach((m) => {
        (m as THREE.MeshPhysicalMaterial).wireframe = enabled;
      });
      slots.forEach((slot) => {
        const orig = Array.isArray(slot.originalMaterial)
          ? slot.originalMaterial
          : [slot.originalMaterial];
        orig.forEach((m) => {
          (m as THREE.MeshStandardMaterial).wireframe = enabled;
        });
      });
      if (hairGroom) {
        hairGroom.group.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (m.isMesh && m.material) {
            const mats = Array.isArray(m.material) ? m.material : [m.material];
            mats.forEach((mat) => {
              (mat as THREE.MeshPhysicalMaterial).wireframe = enabled;
            });
          }
        });
      }
    },
    getAddedTriangleCount: () => Math.round(addedTris),
    dispose: () => {
      slots.forEach((slot) => {
        slot.mesh.material = slot.originalMaterial;
      });
      hairGroom?.group.parent?.remove(hairGroom.group);
      hairGroom?.dispose();
      warriorMats.forEach((m) => m.dispose());
      textures.dispose();
    },
  };
}
