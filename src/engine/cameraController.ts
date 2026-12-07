import * as THREE from 'three';
import { getGroundHeight } from './terrain';

const _focusPos = new THREE.Vector3();
const _desiredCamPos = new THREE.Vector3();
const _rayDir = new THREE.Vector3();
const _rayOrigin = new THREE.Vector3();
const _samplePos = new THREE.Vector3();

export class ThirdPersonCameraController {
  public yaw = 0; // 0 looks toward -Z (from +Z behind player)
  public pitch = 0.24;
  public distance = 4.55;

  private targetYaw = 0;
  private targetPitch = 0.24;
  private targetDistance = 4.55;

  private smoothFocus = new THREE.Vector3();
  private currentDistance = 4.55;
  private initialized = false;

  private raycaster = new THREE.Raycaster();
  private occluders: THREE.Object3D[];

  constructor(occluders: THREE.Object3D[]) {
    this.occluders = occluders;
    this.raycaster.near = 0.25;
  }

  public reset(yaw = 0.18, pitch = 0.24, distance = 4.55) {
    this.targetYaw = yaw;
    this.targetPitch = pitch;
    this.targetDistance = distance;
  }

  public addRotation(deltaX: number, deltaY: number, zoomDelta = 0) {
    this.targetYaw -= deltaX;
    this.targetPitch = THREE.MathUtils.clamp(this.targetPitch + deltaY, -0.18, 1.05);
    if (zoomDelta !== 0) {
      this.targetDistance = THREE.MathUtils.clamp(this.targetDistance + zoomDelta, 2.8, 7.6);
    }
  }

  public update(camera: THREE.PerspectiveCamera, playerPos: THREE.Vector3, dt: number) {
    // Frame-rate independent smooth look interpolation
    this.yaw = THREE.MathUtils.damp(this.yaw, this.targetYaw, 18, dt);
    this.pitch = THREE.MathUtils.damp(this.pitch, this.targetPitch, 18, dt);

    // Subtle over-the-right-shoulder framing so both warrior & opponent ahead read clearly
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);
    const shoulderOffset = 0.34;

    _focusPos.set(
      playerPos.x + rightX * shoulderOffset,
      playerPos.y + 1.46,
      playerPos.z + rightZ * shoulderOffset,
    );

    if (!this.initialized) {
      this.smoothFocus.copy(_focusPos);
      this.currentDistance = this.targetDistance;
      this.initialized = true;
    } else {
      const followLambda = 14;
      this.smoothFocus.x = THREE.MathUtils.damp(this.smoothFocus.x, _focusPos.x, followLambda, dt);
      this.smoothFocus.y = THREE.MathUtils.damp(this.smoothFocus.y, _focusPos.y, followLambda, dt);
      this.smoothFocus.z = THREE.MathUtils.damp(this.smoothFocus.z, _focusPos.z, followLambda, dt);
    }

    // Compute camera spherical offset behind focus
    const cosPitch = Math.cos(this.pitch);
    const offsetX = Math.sin(this.yaw) * cosPitch;
    const offsetY = Math.sin(this.pitch);
    const offsetZ = Math.cos(this.yaw) * cosPitch;

    _rayDir.set(offsetX, offsetY, offsetZ).normalize();
    _rayOrigin.copy(this.smoothFocus);

    let safeDistance = this.targetDistance;

    // 1. Obstacle raycast collision against ruins, stone walls, boulders, trees
    if (this.occluders.length > 0) {
      this.raycaster.set(_rayOrigin, _rayDir);
      this.raycaster.far = this.targetDistance + 0.35;
      const hits = this.raycaster.intersectObjects(this.occluders, true);
      if (hits.length > 0) {
        safeDistance = Math.min(safeDistance, Math.max(1.25, hits[0].distance - 0.35));
      }
    }

    // 2. Terrain height collision guard along the camera arm
    const steps = 6;
    for (let i = 1; i <= steps; i++) {
      const d = (safeDistance * i) / steps;
      _samplePos.copy(_rayOrigin).addScaledVector(_rayDir, d);
      const minGroundY = getGroundHeight(_samplePos.x, _samplePos.z) + 0.42;
      if (_samplePos.y < minGroundY) {
        // Pull inward smoothly to prevent clipping below hills
        safeDistance = Math.min(safeDistance, Math.max(1.35, d * 0.85));
        break;
      }
    }

    // Fast pull-in on collision, smooth release when clear
    const distLambda = safeDistance < this.currentDistance ? 24 : 7;
    this.currentDistance = THREE.MathUtils.damp(this.currentDistance, safeDistance, distLambda, dt);

    _desiredCamPos.copy(this.smoothFocus).addScaledVector(_rayDir, this.currentDistance);

    // Final hard floor safety clamp
    const camGround = getGroundHeight(_desiredCamPos.x, _desiredCamPos.z) + 0.38;
    if (_desiredCamPos.y < camGround) {
      _desiredCamPos.y = camGround;
    }

    camera.position.copy(_desiredCamPos);
    camera.lookAt(this.smoothFocus.x, this.smoothFocus.y - 0.06, this.smoothFocus.z);
  }
}
