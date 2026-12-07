import * as THREE from 'three';
import type { CharacterSkeletonNodes } from '../types/game';
import {
  createChainmailTextureSet,
  createLeatherTextureSet,
  createSoftShadowTexture,
  createSteelTextureSet,
} from './textures';

export type WarriorVariant = 'player' | 'opponent';

export interface BuiltCharacter {
  group: THREE.Group;
  rig: CharacterSkeletonNodes;
  dispose: () => void;
}

function createSwordMesh(
  variant: WarriorVariant,
  steelMat: THREE.MeshStandardMaterial,
  darkIronMat: THREE.MeshStandardMaterial,
  leatherMat: THREE.MeshStandardMaterial,
  brassMat: THREE.MeshStandardMaterial,
): THREE.Group {
  const sword = new THREE.Group();
  sword.name = 'MedievalSword';

  const isBastard = variant === 'opponent';
  const bladeLen = isBastard ? 1.02 : 0.88;
  const bladeWidth = isBastard ? 0.048 : 0.044;
  const gripLen = isBastard ? 0.22 : 0.145;

  // Cross-section diamond beveled blade using ExtrudeGeometry
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(0, -0.008);
  bladeShape.lineTo(bladeWidth * 0.5, 0);
  bladeShape.lineTo(0, 0.008);
  bladeShape.lineTo(-bladeWidth * 0.5, 0);
  bladeShape.closePath();

  const bladeGeo = new THREE.BufferGeometry();
  // Tapered diamond blade built explicitly for razor-sharp edge and tip
  const segs = 6;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const y = 0.02 + t * bladeLen;
    const taper = t < 0.82 ? 1 - t * 0.34 : (1 - 0.82 * 0.34) * (1 - (t - 0.82) / 0.18);
    const w = bladeWidth * 0.5 * Math.max(0.01, taper);
    const thick = 0.0085 * Math.max(0.15, 1 - t * 0.65);

    // 4 diamond vertices per ring: right(+x), front(+z), left(-x), back(-z)
    positions.push(w, y, 0);
    positions.push(0, y, thick);
    positions.push(-w, y, 0);
    positions.push(0, y, -thick);
  }

  for (let i = 0; i < segs; i++) {
    const b = i * 4;
    const n = (i + 1) * 4;
    for (let s = 0; s < 4; s++) {
      const sNext = (s + 1) % 4;
      indices.push(b + s, n + s, n + sNext);
      indices.push(b + s, n + sNext, b + sNext);
    }
  }
  bladeGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  bladeGeo.setIndex(indices);
  bladeGeo.computeVertexNormals();

  const bladeMat = new THREE.MeshPhysicalMaterial({
    color: isBastard ? 0xc4cad0 : 0xdde3ea,
    metalness: 0.94,
    roughness: 0.19,
    anisotropy: 0.65,
    clearcoat: 0.25,
  });

  const bladeMesh = new THREE.Mesh(bladeGeo, bladeMat);
  bladeMesh.castShadow = true;
  sword.add(bladeMesh);

  // Central fuller groove accent strip (slightly narrower and cleanly offset to avoid z-fighting)
  const fullerGeo = new THREE.BoxGeometry(0.01, bladeLen * 0.56, 0.019);
  const fuller = new THREE.Mesh(fullerGeo, darkIronMat);
  fuller.position.y = 0.045 + bladeLen * 0.28;
  sword.add(fuller);

  // Crossguard (curved for player, straight heavy quillons for opponent)
  const guardMat = isBastard ? darkIronMat : steelMat;
  const guardGroup = new THREE.Group();
  guardGroup.position.y = 0.01;
  const guardCore = new THREE.Mesh(new THREE.BoxGeometry(isBastard ? 0.25 : 0.21, 0.022, 0.03), guardMat);
  guardGroup.add(guardCore);

  for (const side of [-1, 1]) {
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.015, 8, 8), isBastard ? darkIronMat : brassMat);
    tip.position.set(side * (isBastard ? 0.128 : 0.108), isBastard ? 0 : 0.012, 0);
    guardGroup.add(tip);
  }
  sword.add(guardGroup);

  // Leather-wrapped grip centered around y = -gripLen*0.5
  const grip = new THREE.Mesh(
    new THREE.CylinderGeometry(0.016, 0.0185, gripLen, 10),
    leatherMat,
  );
  grip.position.y = -gripLen * 0.5;
  sword.add(grip);

  // Brass wire riser ring on grip
  const riser = new THREE.Mesh(new THREE.TorusGeometry(0.018, 0.004, 6, 14), brassMat);
  riser.rotation.x = Math.PI / 2;
  riser.position.y = -gripLen * 0.48;
  sword.add(riser);

  // Wheel / Scent-stopper pommel
  const pommel = new THREE.Mesh(
    isBastard
      ? new THREE.OctahedronGeometry(0.032, 0)
      : new THREE.CylinderGeometry(0.03, 0.03, 0.024, 14),
    isBastard ? darkIronMat : brassMat,
  );
  if (!isBastard) pommel.rotation.x = Math.PI / 2;
  pommel.position.y = -gripLen - 0.022;
  sword.add(pommel);

  sword.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) {
      c.castShadow = true;
    }
  });

  // Dispose unused shape reference
  void bladeShape;
  return sword;
}

function createJointPivot(name: string, x = 0, y = 0, z = 0): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  g.position.set(x, y, z);
  return g;
}

export function buildMedievalWarrior(
  variant: WarriorVariant,
  anisotropy: number,
): BuiltCharacter {
  const isPlayer = variant === 'player';

  const steelTex = createSteelTextureSet(anisotropy, false);
  const darkIronTex = createSteelTextureSet(anisotropy, true);
  const chainTex = createChainmailTextureSet(anisotropy);
  const gambesonTex = createLeatherTextureSet(
    anisotropy,
    isPlayer ? [48, 52, 58] : [96, 30, 32],
    true,
  );
  const leatherTex = createLeatherTextureSet(
    anisotropy,
    isPlayer ? [82, 52, 34] : [54, 38, 28],
    false,
  );
  const contactTex = createSoftShadowTexture();

  const plateMat = new THREE.MeshStandardMaterial({
    map: isPlayer ? steelTex.map : darkIronTex.map,
    normalMap: isPlayer ? steelTex.normalMap : darkIronTex.normalMap,
    roughnessMap: isPlayer ? steelTex.roughnessMap : darkIronTex.roughnessMap,
    metalness: 0.88,
    roughness: isPlayer ? 0.32 : 0.42,
    color: isPlayer ? 0xd2d7dd : 0x8d9299,
  });

  const trimSteelMat = new THREE.MeshStandardMaterial({
    map: steelTex.map,
    normalMap: steelTex.normalMap,
    metalness: 0.9,
    roughness: 0.28,
    color: isPlayer ? 0xe0e4ea : 0xa5abb3,
  });

  const darkIronMat = new THREE.MeshStandardMaterial({
    map: darkIronTex.map,
    normalMap: darkIronTex.normalMap,
    metalness: 0.85,
    roughness: 0.46,
    color: 0x62676f,
  });

  const chainMat = new THREE.MeshStandardMaterial({
    map: chainTex.map,
    normalMap: chainTex.normalMap,
    roughnessMap: chainTex.roughnessMap,
    metalness: 0.82,
    roughness: 0.48,
    color: isPlayer ? 0xb7bec7 : 0x8e939a,
  });

  const clothMat = new THREE.MeshStandardMaterial({
    map: gambesonTex.map,
    normalMap: gambesonTex.normalMap,
    roughnessMap: gambesonTex.roughnessMap,
    roughness: 0.88,
    metalness: 0.04,
  });

  const leatherMat = new THREE.MeshStandardMaterial({
    map: leatherTex.map,
    normalMap: leatherTex.normalMap,
    roughnessMap: leatherTex.roughnessMap,
    roughness: 0.72,
    metalness: 0.08,
  });

  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xc2994b,
    metalness: 0.88,
    roughness: 0.3,
  });

  const skinMat = new THREE.MeshStandardMaterial({
    color: isPlayer ? 0xc29377 : 0xb3846a,
    roughness: 0.68,
    metalness: 0.02,
  });

  const eyeMat = new THREE.MeshStandardMaterial({
    color: 0x1c1714,
    roughness: 0.3,
  });

  const group = new THREE.Group();
  group.name = isPlayer ? 'PlayerWarrior' : 'OpponentWarrior';

  // Soft radial ground contact shadow
  const contactMat = new THREE.MeshBasicMaterial({
    map: contactTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.55,
  });
  const contactPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.15), contactMat);
  contactPlane.rotation.x = -Math.PI / 2;
  contactPlane.position.y = 0.02;
  group.add(contactPlane);

  // Build Anatomical Skeletal Hierarchy (bottom-center grounded at y = 0)
  // Proportions: Hip y=0.95, Spine->Chest +0.44, Neck +0.09, Head +0.16, Total ~1.82m
  const root = createJointPivot('root', 0, 0, 0);
  const hips = createJointPivot('hips', 0, 0.95, 0);
  const spine = createJointPivot('spine', 0, 0.11, 0);
  const chest = createJointPivot('chest', 0, 0.2, 0);
  const neck = createJointPivot('neck', 0, 0.19, 0.01);
  const head = createJointPivot('head', 0, 0.09, 0.01);

  // Left (+X) and Right (-X) Arm Hierarchies
  const leftShoulder = createJointPivot('leftShoulder', 0.175, 0.12, 0);
  const leftUpperArm = createJointPivot('leftUpperArm', 0.055, -0.02, 0);
  const leftForearm = createJointPivot('leftForearm', 0, -0.285, 0);
  const leftHand = createJointPivot('leftHand', 0, -0.255, 0);
  const shieldMount = createJointPivot('shieldMount', 0.04, -0.02, 0.02);

  const rightShoulder = createJointPivot('rightShoulder', -0.175, 0.12, 0);
  const rightUpperArm = createJointPivot('rightUpperArm', -0.055, -0.02, 0);
  const rightForearm = createJointPivot('rightForearm', 0, -0.285, 0);
  const rightHand = createJointPivot('rightHand', 0, -0.255, 0);
  const swordMount = createJointPivot('swordMount', 0, -0.055, 0.018);

  // Left (+X) and Right (-X) Leg Hierarchies
  const leftHip = createJointPivot('leftHip', 0.102, -0.03, 0);
  const leftThigh = createJointPivot('leftThigh', 0, -0.02, 0);
  const leftShin = createJointPivot('leftShin', 0, -0.44, 0);
  const leftFoot = createJointPivot('leftFoot', 0, -0.41, 0);

  const rightHip = createJointPivot('rightHip', -0.102, -0.03, 0);
  const rightThigh = createJointPivot('rightThigh', 0, -0.02, 0);
  const rightShin = createJointPivot('rightShin', 0, -0.44, 0);
  const rightFoot = createJointPivot('rightFoot', 0, -0.41, 0);

  group.add(root);
  root.add(hips);
  hips.add(spine, leftHip, rightHip);
  spine.add(chest);
  chest.add(neck, leftShoulder, rightShoulder);
  neck.add(head);

  leftShoulder.add(leftUpperArm);
  leftUpperArm.add(leftForearm);
  leftForearm.add(leftHand);
  leftHand.add(shieldMount);

  rightShoulder.add(rightUpperArm);
  rightUpperArm.add(rightForearm);
  rightForearm.add(rightHand);
  rightHand.add(swordMount);

  leftHip.add(leftThigh);
  leftThigh.add(leftShin);
  leftShin.add(leftFoot);

  rightHip.add(rightThigh);
  rightThigh.add(rightShin);
  rightShin.add(rightFoot);

  // --- PELVIS / TASSETS / SKIRT ---
  const pelvis = new THREE.Mesh(new THREE.CylinderGeometry(0.158, 0.145, 0.17, 14), clothMat);
  pelvis.scale.set(1.08, 1, 0.78);
  hips.add(pelvis);

  // Leather belt & brass buckle
  const belt = new THREE.Mesh(new THREE.CylinderGeometry(0.168, 0.168, 0.055, 16), leatherMat);
  belt.scale.set(1.08, 1, 0.8);
  belt.position.y = 0.04;
  hips.add(belt);

  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.062, 0.03), brassMat);
  buckle.position.set(0, 0.04, 0.135);
  hips.add(buckle);

  // Scabbard worn on left hip (+X)
  const scabbard = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.74, 0.022), leatherMat);
  scabbard.position.set(0.175, -0.26, -0.05);
  scabbard.rotation.set(0.32, 0, -0.14);
  const scabbardChape = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.09, 0.026), brassMat);
  scabbardChape.position.y = -0.35;
  scabbard.add(scabbardChape);
  hips.add(scabbard);

  // Tassets / Surcoat skirt panels
  if (isPlayer) {
    // Segmented steel fauld & tassets
    for (const sx of [-0.11, 0.11]) {
      const tasset = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.19, 0.025), plateMat);
      tasset.position.set(sx, -0.08, 0.115);
      tasset.rotation.x = -0.14;
      tasset.rotation.y = sx > 0 ? 0.25 : -0.25;
      hips.add(tasset);
    }
    const mailSkirt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.162, 0.19, 0.24, 14, 1, true),
      chainMat,
    );
    mailSkirt.scale.set(1.06, 1, 0.78);
    mailSkirt.position.y = -0.09;
    hips.add(mailSkirt);
  } else {
    // Opponent crimson quilted surcoat skirt
    const surcoatSkirt = new THREE.Mesh(
      new THREE.CylinderGeometry(0.168, 0.22, 0.34, 14),
      clothMat,
    );
    surcoatSkirt.scale.set(1.08, 1, 0.8);
    surcoatSkirt.position.y = -0.13;
    hips.add(surcoatSkirt);
  }

  // --- TORSO / CUIRASS / SURCOAT ---
  const lowerTorso = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.152, 0.22, 14), clothMat);
  lowerTorso.scale.set(1.1, 1, 0.78);
  lowerTorso.position.y = 0.08;
  spine.add(lowerTorso);

  if (isPlayer) {
    // Sculpted medieval steel breastplate & backplate
    const cuirass = new THREE.Mesh(new THREE.CylinderGeometry(0.195, 0.158, 0.31, 22), plateMat);
    cuirass.scale.set(1.14, 1, 0.82);
    cuirass.position.y = 0.06;
    chest.add(cuirass);

    // Medial ridge down breastplate & dorsal seam down backplate
    const keel = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.26, 0.045), trimSteelMat);
    keel.position.set(0, 0.06, 0.148);
    const dorsalRidge = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.27, 0.03), trimSteelMat);
    dorsalRidge.position.set(0, 0.06, -0.142);
    chest.add(keel, dorsalRidge);

    // Backplate leather securing straps & brass buckles (prominent in 3rd-person view)
    for (const sy of [-0.03, 0.13]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.028, 0.025), leatherMat);
      strap.position.set(0, sy, -0.144);
      chest.add(strap);
      for (const sx of [-0.11, 0.11]) {
        const bkl = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.034, 0.03), brassMat);
        bkl.position.set(sx, sy, -0.146);
        chest.add(bkl);
      }
    }

    // Gorget collar
    const gorget = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.135, 0.085, 18), plateMat);
    gorget.position.set(0, 0.2, 0.01);
    chest.add(gorget);
  } else {
    // Opponent crimson surcoat over iron mail & leather baldric
    const surcoat = new THREE.Mesh(new THREE.CylinderGeometry(0.195, 0.165, 0.32, 14), clothMat);
    surcoat.scale.set(1.15, 1, 0.82);
    surcoat.position.y = 0.06;
    chest.add(surcoat);

    // Diagonal leather baldric with iron studs
    const baldric = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.42, 0.29), leatherMat);
    baldric.position.set(0, 0.05, 0.01);
    baldric.rotation.z = 0.65;
    chest.add(baldric);

    const ironCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.098, 0.138, 0.08, 14), chainMat);
    ironCollar.position.set(0, 0.195, 0.01);
    chest.add(ironCollar);
  }

  // --- NECK & HEAD / HELM ---
  const neckMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.068, 0.11, 10), chainMat);
  neckMesh.position.y = 0.04;
  neck.add(neckMesh);

  // Head base
  const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.105, 14, 12), skinMat);
  cranium.scale.set(0.92, 1.08, 1.0);
  cranium.position.y = 0.085;
  head.add(cranium);

  // Jaw & chin
  const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.075, 0.11), skinMat);
  jaw.position.set(0, 0.032, 0.028);
  head.add(jaw);

  // Subtle shadowed eyes
  for (const ex of [-0.034, 0.034]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 6), eyeMat);
    eye.position.set(ex, 0.088, 0.094);
    head.add(eye);
  }

  if (isPlayer) {
    // Player: Classic Italian Sallet / Barbute open-face helm with mail aventail
    const skullBowl = new THREE.Mesh(
      new THREE.SphereGeometry(0.122, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62),
      plateMat,
    );
    skullBowl.scale.set(0.96, 1.08, 1.08);
    skullBowl.position.set(0, 0.105, -0.005);
    head.add(skullBowl);

    // Dorsal crest comb
    const crest = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.05, 0.22), trimSteelMat);
    crest.position.set(0, 0.215, -0.01);
    head.add(crest);

    // Cheek guards (flanking face, open center for visibility)
    for (const side of [-1, 1]) {
      const cheek = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.12, 0.11), plateMat);
      cheek.position.set(side * 0.098, 0.055, 0.022);
      cheek.rotation.y = side * -0.22;
      head.add(cheek);
    }

    // Brow & nasal reinforcement
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.024, 0.04), trimSteelMat);
    brow.position.set(0, 0.125, 0.105);
    const nasal = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.068, 0.025), trimSteelMat);
    nasal.position.set(0, 0.09, 0.115);
    head.add(brow, nasal);

    // Mail aventail back drape
    const aventail = new THREE.Mesh(
      new THREE.CylinderGeometry(0.112, 0.14, 0.14, 14, 1, false, Math.PI * 0.3, Math.PI * 1.4),
      chainMat,
    );
    aventail.position.set(0, 0.01, -0.01);
    head.add(aventail);
  } else {
    // Opponent: Dark Iron Kettle Helm with wide sloped brim & mail coif
    const kettleCrown = new THREE.Mesh(
      new THREE.SphereGeometry(0.118, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
      darkIronMat,
    );
    kettleCrown.position.set(0, 0.115, 0);
    head.add(kettleCrown);

    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.125, 0.195, 0.042, 18, 1, true), darkIronMat);
    brim.material = darkIronMat.clone();
    brim.material.side = THREE.DoubleSide;
    brim.position.set(0, 0.105, 0);
    head.add(brim);

    // Mail coif wrapping lower face & neck
    const coif = new THREE.Mesh(new THREE.CylinderGeometry(0.102, 0.135, 0.13, 14), chainMat);
    coif.position.set(0, 0.015, -0.005);
    head.add(coif);

    // Dark iron nasal bar
    const nasal = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.075, 0.024), darkIronMat);
    nasal.position.set(0, 0.088, 0.112);
    head.add(nasal);
  }

  // --- ARMS & HANDS (Left +X, Right -X) ---
  const buildArm = (
    side: 1 | -1,
    shoulderPivot: THREE.Group,
    upperPivot: THREE.Group,
    forearmPivot: THREE.Group,
    handPivot: THREE.Group,
  ) => {
    // Layered Pauldron
    const pauldronMain = new THREE.Mesh(
      new THREE.SphereGeometry(0.082, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
      isPlayer ? plateMat : darkIronMat,
    );
    pauldronMain.scale.set(1.08, 0.95, 1.05);
    pauldronMain.rotation.z = -side * 0.45;
    pauldronMain.position.set(side * 0.035, 0.015, 0);
    shoulderPivot.add(pauldronMain);

    const lame = new THREE.Mesh(
      new THREE.CylinderGeometry(0.068, 0.074, 0.05, 10),
      isPlayer ? trimSteelMat : darkIronMat,
    );
    lame.position.set(side * 0.052, -0.055, 0);
    shoulderPivot.add(lame);

    // Upper Arm (rerebrace)
    const upperMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.054, 0.048, 0.25, 10),
      isPlayer ? chainMat : clothMat,
    );
    upperMesh.position.y = -0.14;
    upperPivot.add(upperMesh);

    const rerebrace = new THREE.Mesh(
      new THREE.CylinderGeometry(0.058, 0.052, 0.14, 10),
      isPlayer ? plateMat : darkIronMat,
    );
    rerebrace.position.y = -0.145;
    upperPivot.add(rerebrace);

    // Elbow Couter (cap)
    const couter = new THREE.Mesh(
      new THREE.SphereGeometry(0.052, 10, 8),
      isPlayer ? trimSteelMat : darkIronMat,
    );
    couter.scale.set(0.95, 0.95, 1.15);
    forearmPivot.add(couter);

    // Forearm Vambrace
    const vambrace = new THREE.Mesh(
      new THREE.CylinderGeometry(0.049, 0.039, 0.23, 10),
      isPlayer ? plateMat : darkIronMat,
    );
    vambrace.position.y = -0.125;
    forearmPivot.add(vambrace);

    // Gauntlet Cuff & Articulated Hand
    const cuff = new THREE.Mesh(
      new THREE.CylinderGeometry(0.044, 0.042, 0.065, 10),
      isPlayer ? trimSteelMat : leatherMat,
    );
    cuff.position.y = -0.015;
    handPivot.add(cuff);

    const palm = new THREE.Mesh(
      new THREE.BoxGeometry(0.042, 0.078, 0.062),
      isPlayer ? plateMat : leatherMat,
    );
    palm.position.set(0, -0.055, 0.006);
    handPivot.add(palm);

    // Curled fingers gripping forward/inward so right hand holds sword handle cleanly
    const fingers = new THREE.Mesh(
      new THREE.BoxGeometry(0.046, 0.048, 0.042),
      isPlayer ? trimSteelMat : leatherMat,
    );
    fingers.position.set(-side * 0.012, -0.088, 0.024);
    fingers.rotation.x = 0.45;
    handPivot.add(fingers);

    const thumb = new THREE.Mesh(
      new THREE.BoxGeometry(0.022, 0.042, 0.024),
      leatherMat,
    );
    thumb.position.set(-side * 0.022, -0.048, 0.038);
    thumb.rotation.x = -0.35;
    handPivot.add(thumb);
  };

  buildArm(1, leftShoulder, leftUpperArm, leftForearm, leftHand);
  buildArm(-1, rightShoulder, rightUpperArm, rightForearm, rightHand);

  // Attach Sword directly into rightHand's swordMount, properly aligned along palm grip axis
  const sword = createSwordMesh(variant, trimSteelMat, darkIronMat, leatherMat, brassMat);
  // In swordMount local space: hand hangs along -Y, fingers curl toward +Z.
  // Rotate sword forward around X by +76 deg so grip sits in the fist and blade projects forward & slightly upward!
  sword.position.set(0, 0, 0);
  sword.rotation.set(Math.PI * 0.43, 0, 0);
  swordMount.add(sword);

  // --- LEGS & SABATONS (Left +X, Right -X) ---
  const buildLeg = (
    thighPivot: THREE.Group,
    shinPivot: THREE.Group,
    footPivot: THREE.Group,
  ) => {
    const thigh = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.062, 0.4, 12), clothMat);
    thigh.position.y = -0.21;
    thighPivot.add(thigh);

    // Steel cuisse plate on front of thigh
    const cuisse = new THREE.Mesh(
      new THREE.CylinderGeometry(0.082, 0.065, 0.25, 10, 1, false, -Math.PI * 0.42, Math.PI * 0.84),
      isPlayer ? plateMat : darkIronMat,
    );
    cuisse.position.set(0, -0.22, 0.005);
    thighPivot.add(cuisse);

    // Knee Poleyn
    const poleyn = new THREE.Mesh(
      new THREE.SphereGeometry(0.063, 10, 8),
      isPlayer ? trimSteelMat : darkIronMat,
    );
    poleyn.scale.set(0.95, 0.95, 1.12);
    poleyn.position.z = 0.012;
    shinPivot.add(poleyn);

    // Steel Greave
    const greave = new THREE.Mesh(
      new THREE.CylinderGeometry(0.061, 0.044, 0.37, 12),
      isPlayer ? plateMat : darkIronMat,
    );
    greave.position.y = -0.2;
    shinPivot.add(greave);

    // Boot / Sabaton resting flush at y = -0.09 (since hip=0.95, thigh=-0.02-0.44, shin=-0.41 -> ankle=0.08)
    const ankle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.044, 0.048, 0.075, 10),
      leatherMat,
    );
    ankle.position.y = -0.032;
    footPivot.add(ankle);

    const sole = new THREE.Mesh(
      new THREE.BoxGeometry(0.092, 0.022, 0.22),
      leatherMat,
    );
    sole.position.set(0, -0.078, 0.048);
    footPivot.add(sole);

    const sabatonArch = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.047, 0.145, 10),
      isPlayer ? plateMat : leatherMat,
    );
    sabatonArch.rotation.x = Math.PI * 0.44;
    sabatonArch.position.set(0, -0.052, 0.068);
    footPivot.add(sabatonArch);

    const toeCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.042, 10, 8),
      isPlayer ? trimSteelMat : darkIronMat,
    );
    toeCap.scale.set(0.96, 0.65, 1.32);
    toeCap.position.set(0, -0.066, 0.142);
    footPivot.add(toeCap);
  };

  buildLeg(leftThigh, leftShin, leftFoot);
  buildLeg(rightThigh, rightShin, rightFoot);

  // Enable shadow casting & receiving across character meshes
  group.traverse((child) => {
    if ((child as THREE.Mesh).isMesh && child !== contactPlane) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });

  const rig: CharacterSkeletonNodes = {
    root,
    hips,
    spine,
    chest,
    neck,
    head,
    leftShoulder,
    leftUpperArm,
    leftForearm,
    leftHand,
    rightShoulder,
    rightUpperArm,
    rightForearm,
    rightHand,
    swordMount,
    shieldMount,
    leftHip,
    leftThigh,
    leftShin,
    leftFoot,
    rightHip,
    rightThigh,
    rightShin,
    rightFoot,
  };

  const dispose = () => {
    steelTex.dispose();
    darkIronTex.dispose();
    chainTex.dispose();
    gambesonTex.dispose();
    leatherTex.dispose();
    contactTex.dispose();
    group.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.isMesh) {
        m.geometry?.dispose();
        if (Array.isArray(m.material)) {
          m.material.forEach((mat) => mat.dispose());
        } else {
          m.material?.dispose();
        }
      }
    });
  };

  return { group, rig, dispose };
}
