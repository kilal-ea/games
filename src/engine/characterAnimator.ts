import * as THREE from 'three';

type EulerPose = [number, number, number];
type PoseMap = Record<string, EulerPose>;

function createQuatTrack(
  nodeName: string,
  times: number[],
  eulers: EulerPose[],
): THREE.QuaternionKeyframeTrack {
  const values: number[] = [];
  const q = new THREE.Quaternion();
  const e = new THREE.Euler(0, 0, 0, 'XYZ');

  for (const [rx, ry, rz] of eulers) {
    e.set(rx, ry, rz, 'XYZ');
    q.setFromEuler(e);
    values.push(q.x, q.y, q.z, q.w);
  }
  return new THREE.QuaternionKeyframeTrack(`${nodeName}.quaternion`, times, values);
}

function buildClipFromKeyframes(
  clipName: string,
  times: number[],
  keyframePoses: PoseMap[],
  hipYOffsets?: number[],
): THREE.AnimationClip {
  const tracks: THREE.KeyframeTrack[] = [];
  const nodeNames = Object.keys(keyframePoses[0]);

  for (const node of nodeNames) {
    const eulers = keyframePoses.map((pose) => pose[node] ?? [0, 0, 0]);
    tracks.push(createQuatTrack(node, times, eulers));
  }

  if (hipYOffsets) {
    const posValues: number[] = [];
    for (const yOff of hipYOffsets) {
      posValues.push(0, 0.95 + yOff, 0);
    }
    tracks.push(new THREE.VectorKeyframeTrack('hips.position', times, posValues));
  }

  const duration = times[times.length - 1];
  const clip = new THREE.AnimationClip(clipName, duration, tracks);
  clip.optimize();
  return clip;
}

function createCombatIdleClip(isOpponent = false): THREE.AnimationClip {
  const times = [0, 1.3, 2.6];
  const guardBoost = isOpponent ? 0.12 : 0;

  const basePose = (breath: number, sway: number): PoseMap => ({
    hips: [0.02, -0.18 + sway * 0.03, 0],
    spine: [0.05 + breath * 0.015, 0.08, 0],
    chest: [0.04 + breath * 0.025, 0.1, 0],
    head: [-0.04 - breath * 0.015, -0.02 - sway * 0.02, 0],

    // Free left arm poised slightly forward for balance / future shield
    leftShoulder: [0.04, 0, 0.06],
    leftUpperArm: [-0.26 - breath * 0.03, 0.12, 0.22],
    leftForearm: [-0.62 - breath * 0.04, 0, -0.18],
    leftHand: [0, 0, -0.12],

    // Right sword arm held in natural combat-ready mid-guard
    rightShoulder: [0.04, 0, -0.06],
    rightUpperArm: [-0.42 - guardBoost - breath * 0.03, -0.18, -0.24],
    rightForearm: [-0.88 - guardBoost - breath * 0.04, 0.16, 0.12],
    rightHand: [0.08, -0.1, -0.06],

    // Grounded staggered combat stance (left foot slightly forward, knees gently flexed)
    leftThigh: [-0.14, 0.1, 0.05],
    leftShin: [0.22, 0, 0],
    leftFoot: [-0.08, 0, 0],

    rightThigh: [0.1, -0.12, -0.05],
    rightShin: [0.14, 0, 0],
    rightFoot: [-0.22, 0, 0],
  });

  return buildClipFromKeyframes(
    isOpponent ? 'opponentIdle' : 'idle',
    times,
    [basePose(0, 0), basePose(1, 1), basePose(0, 0)],
    [0, -0.012, 0],
  );
}

function createWalkClip(): THREE.AnimationClip {
  // 4-phase stride cycle (1.04s): Contact L -> Passing -> Contact R -> Passing -> Contact L
  const times = [0, 0.26, 0.52, 0.78, 1.04];

  const makeStride = (
    lThighX: number,
    lShinX: number,
    lFootX: number,
    rThighX: number,
    rShinX: number,
    rFootX: number,
    twistY: number,
    lArmX: number,
    rArmX: number,
  ): PoseMap => ({
    hips: [0.03, twistY * 0.7, -twistY * 0.14],
    spine: [0.07, -twistY * 0.4, 0],
    chest: [0.05, -twistY * 0.55, 0],
    head: [-0.05, twistY * 0.25, 0],

    leftShoulder: [0, 0, 0.04],
    leftUpperArm: [lArmX, 0.06, 0.16],
    leftForearm: [-0.46 + Math.min(0, lArmX * 0.4), 0, -0.08],
    leftHand: [0, 0, -0.08],

    // Keep sword arm natural & steady while swinging subtly opposite right leg
    rightShoulder: [0, 0, -0.05],
    rightUpperArm: [-0.32 + rArmX * 0.45, -0.12, -0.22],
    rightForearm: [-0.74 + rArmX * 0.2, 0.1, 0.08],
    rightHand: [0.06, -0.08, -0.04],

    leftThigh: [lThighX, 0.04, 0.03],
    leftShin: [lShinX, 0, 0],
    leftFoot: [lFootX, 0, 0],

    rightThigh: [rThighX, -0.04, -0.03],
    rightShin: [rShinX, 0, 0],
    rightFoot: [rFootX, 0, 0],
  });

  const poses: PoseMap[] = [
    // t=0: Left leg forward contact, Right leg push-off
    makeStride(-0.42, 0.14, 0.14, 0.34, 0.24, -0.22, 0.11, 0.22, -0.22),
    // t=0.26: Passing (Right knee swinging through)
    makeStride(0.02, 0.08, -0.08, -0.18, 0.62, -0.18, 0.0, 0.0, 0.0),
    // t=0.52: Right leg forward contact, Left leg push-off
    makeStride(0.34, 0.24, -0.22, -0.42, 0.14, 0.14, -0.11, -0.22, 0.22),
    // t=0.78: Passing (Left knee swinging through)
    makeStride(-0.18, 0.62, -0.18, 0.02, 0.08, -0.08, 0.0, 0.0, 0.0),
    // t=1.04: Loop back to t=0
    makeStride(-0.42, 0.14, 0.14, 0.34, 0.24, -0.22, 0.11, 0.22, -0.22),
  ];

  return buildClipFromKeyframes('walk', times, poses, [-0.02, 0.018, -0.02, 0.018, -0.02]);
}

function createRunClip(): THREE.AnimationClip {
  // Athletic armored run cycle (0.68s)
  const times = [0, 0.17, 0.34, 0.51, 0.68];

  const makeRun = (
    lThighX: number,
    lShinX: number,
    lFootX: number,
    rThighX: number,
    rShinX: number,
    rFootX: number,
    twistY: number,
    lArmX: number,
    rArmX: number,
  ): PoseMap => ({
    hips: [0.1, twistY * 0.85, -twistY * 0.18],
    spine: [0.13, -twistY * 0.5, 0],
    chest: [0.1, -twistY * 0.7, 0],
    head: [-0.14, twistY * 0.3, 0],

    leftShoulder: [0, 0, 0.05],
    leftUpperArm: [-0.2 + lArmX, 0.08, 0.2],
    leftForearm: [-0.95 + lArmX * 0.25, 0, -0.12],
    leftHand: [0, 0, -0.08],

    // Sword arm tucked comfortably across side while sprinting
    rightShoulder: [0, 0, -0.06],
    rightUpperArm: [-0.18 + rArmX * 0.55, -0.18, -0.26],
    rightForearm: [-0.98 + rArmX * 0.2, 0.14, 0.12],
    rightHand: [0.1, -0.12, -0.05],

    leftThigh: [lThighX, 0.03, 0.03],
    leftShin: [lShinX, 0, 0],
    leftFoot: [lFootX, 0, 0],

    rightThigh: [rThighX, -0.03, -0.03],
    rightShin: [rShinX, 0, 0],
    rightFoot: [rFootX, 0, 0],
  });

  const poses: PoseMap[] = [
    makeRun(-0.74, 0.28, 0.18, 0.62, 0.45, -0.3, 0.15, 0.48, -0.42),
    makeRun(-0.08, 0.22, -0.1, -0.35, 1.05, -0.22, 0.0, 0.0, 0.0),
    makeRun(0.62, 0.45, -0.3, -0.74, 0.28, 0.18, -0.15, -0.48, 0.42),
    makeRun(-0.35, 1.05, -0.22, -0.08, 0.22, -0.1, 0.0, 0.0, 0.0),
    makeRun(-0.74, 0.28, 0.18, 0.62, 0.45, -0.3, 0.15, 0.48, -0.42),
  ];

  return buildClipFromKeyframes('run', times, poses, [-0.045, 0.032, -0.045, 0.032, -0.045]);
}

export interface CharacterAnimator {
  mixer: THREE.AnimationMixer;
  update: (dt: number, horizontalSpeed: number, maxWalkSpeed: number, maxRunSpeed: number) => void;
  dispose: () => void;
}

export function createWarriorAnimator(root: THREE.Object3D, isOpponent = false): CharacterAnimator {
  const mixer = new THREE.AnimationMixer(root);

  const idleClip = createCombatIdleClip(isOpponent);
  const idleAction = mixer.clipAction(idleClip);
  idleAction.play();

  if (isOpponent) {
    idleAction.setEffectiveWeight(1);
    return {
      mixer,
      update: (dt: number) => {
        mixer.update(dt);
      },
      dispose: () => {
        mixer.stopAllAction();
        mixer.uncacheRoot(root);
      },
    };
  }

  const walkClip = createWalkClip();
  const runClip = createRunClip();
  const walkAction = mixer.clipAction(walkClip);
  const runAction = mixer.clipAction(runClip);

  walkAction.play();
  runAction.play();

  let wIdle = 1;
  let wWalk = 0;
  let wRun = 0;

  idleAction.setEffectiveWeight(1);
  walkAction.setEffectiveWeight(0);
  runAction.setEffectiveWeight(0);

  const update = (dt: number, horizontalSpeed: number, maxWalkSpeed: number, maxRunSpeed: number) => {
    let targetIdle = 0;
    let targetWalk = 0;
    let targetRun = 0;

    if (horizontalSpeed < 0.15) {
      targetIdle = 1;
    } else if (horizontalSpeed <= maxWalkSpeed + 0.15) {
      const t = THREE.MathUtils.clamp(horizontalSpeed / maxWalkSpeed, 0, 1);
      targetIdle = 1 - t;
      targetWalk = t;
    } else {
      const t = THREE.MathUtils.clamp(
        (horizontalSpeed - maxWalkSpeed) / Math.max(0.5, maxRunSpeed - maxWalkSpeed),
        0,
        1,
      );
      targetWalk = 1 - t;
      targetRun = t;
    }

    const blendSpeed = 10;
    wIdle = THREE.MathUtils.damp(wIdle, targetIdle, blendSpeed, dt);
    wWalk = THREE.MathUtils.damp(wWalk, targetWalk, blendSpeed, dt);
    wRun = THREE.MathUtils.damp(wRun, targetRun, blendSpeed, dt);

    const total = wIdle + wWalk + wRun || 1;
    idleAction.setEffectiveWeight(wIdle / total);
    walkAction.setEffectiveWeight(wWalk / total);
    runAction.setEffectiveWeight(wRun / total);

    // Sync gait playback speed with ground velocity so feet don't skate
    walkAction.timeScale = THREE.MathUtils.clamp(horizontalSpeed / Math.max(0.6, maxWalkSpeed * 0.9), 0.65, 1.35);
    runAction.timeScale = THREE.MathUtils.clamp(horizontalSpeed / Math.max(1.2, maxRunSpeed * 0.92), 0.78, 1.35);

    mixer.update(dt);
  };

  return {
    mixer,
    update,
    dispose: () => {
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
    },
  };
}
