import type * as THREE from 'three';

export type QualityPreset = 'low' | 'medium' | 'high';

export interface QualityConfig {
  preset: QualityPreset;
  pixelRatioCap: number;
  shadowMapSize: number;
  shadowsEnabled: boolean;
  grassCount: number;
  wildflowerCount: number;
  pebbleCount: number;
  foliageDensity: number;
}

export const QUALITY_PRESETS: Record<QualityPreset, QualityConfig> = {
  low: {
    preset: 'low',
    pixelRatioCap: 1,
    shadowMapSize: 1024,
    shadowsEnabled: true,
    grassCount: 1600,
    wildflowerCount: 240,
    pebbleCount: 140,
    foliageDensity: 0.65,
  },
  medium: {
    preset: 'medium',
    pixelRatioCap: 1.5,
    shadowMapSize: 2048,
    shadowsEnabled: true,
    grassCount: 3400,
    wildflowerCount: 520,
    pebbleCount: 280,
    foliageDensity: 1.0,
  },
  high: {
    preset: 'high',
    pixelRatioCap: 2,
    shadowMapSize: 2048,
    shadowsEnabled: true,
    grassCount: 5600,
    wildflowerCount: 820,
    pebbleCount: 420,
    foliageDensity: 1.25,
  },
};

export interface InputState {
  /** Normalized horizontal movement axis (-1 left .. +1 right) */
  moveX: number;
  /** Normalized vertical movement axis (-1 back .. +1 forward) */
  moveY: number;
  /** Continuous movement magnitude (0 .. 1) */
  moveMagnitude: number;
  /** Sprint modifier held */
  sprint: boolean;
  /** Accumulated camera yaw delta since last frame (radians) */
  lookDeltaX: number;
  /** Accumulated camera pitch delta since last frame (radians) */
  lookDeltaY: number;
  /** Camera zoom delta */
  zoomDelta: number;
  /** Hook for Phase 2 eight-direction dodge gesture detection */
  dodgeDirectionTap: { x: number; y: number } | null;
}

export type LocomotionState = 'idle' | 'walk' | 'run';

export interface CharacterSkeletonNodes {
  root: THREE.Group;
  hips: THREE.Group;
  spine: THREE.Group;
  chest: THREE.Group;
  neck: THREE.Group;
  head: THREE.Group;
  leftShoulder: THREE.Group;
  leftUpperArm: THREE.Group;
  leftForearm: THREE.Group;
  leftHand: THREE.Group;
  rightShoulder: THREE.Group;
  rightUpperArm: THREE.Group;
  rightForearm: THREE.Group;
  rightHand: THREE.Group;
  swordMount: THREE.Group;
  shieldMount: THREE.Group;
  leftHip: THREE.Group;
  leftThigh: THREE.Group;
  leftShin: THREE.Group;
  leftFoot: THREE.Group;
  rightHip: THREE.Group;
  rightThigh: THREE.Group;
  rightShin: THREE.Group;
  rightFoot: THREE.Group;
}

export interface CombatantActor {
  id: string;
  name: string;
  group: THREE.Group;
  rig: CharacterSkeletonNodes;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  facingYaw: number;
  radius: number;
  locomotionState: LocomotionState;
  currentSpeed: number;
}

export interface CylinderObstacle {
  x: number;
  z: number;
  radius: number;
  height: number;
}

export interface ArenaWorldData {
  obstacles: CylinderObstacle[];
  cameraOccluders: THREE.Object3D[];
}
