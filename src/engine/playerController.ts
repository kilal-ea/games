import * as THREE from 'three';
import type { CombatantActor, CylinderObstacle, InputState } from '../types/game';
import { ARENA_PLAYABLE_RADIUS, getGroundHeight } from './terrain';

export const WALK_SPEED = 2.45;
export const RUN_SPEED = 5.15;

function shortestAngleDiff(from: number, to: number): number {
  let diff = (to - from + Math.PI) % (Math.PI * 2);
  if (diff < 0) diff += Math.PI * 2;
  return diff - Math.PI;
}

export class PlayerMovementController {
  private obstacles: CylinderObstacle[];
  private opponent: CombatantActor;

  constructor(obstacles: CylinderObstacle[], opponent: CombatantActor) {
    this.obstacles = obstacles;
    this.opponent = opponent;
  }

  public update(player: CombatantActor, input: InputState, cameraYaw: number, dt: number) {
    // Camera-relative horizontal basis vectors:
    // forward = (-sin(yaw), 0, -cos(yaw)), right = (cos(yaw), 0, -sin(yaw))
    const fwdX = -Math.sin(cameraYaw);
    const fwdZ = -Math.cos(cameraYaw);
    const rightX = Math.cos(cameraYaw);
    const rightZ = -Math.sin(cameraYaw);

    const wishX = fwdX * input.moveY + rightX * input.moveX;
    const wishZ = fwdZ * input.moveY + rightZ * input.moveX;
    const wishLen = Math.hypot(wishX, wishZ);

    let targetVelX = 0;
    let targetVelZ = 0;

    if (wishLen > 0.01 && input.moveMagnitude > 0.01) {
      const dirX = wishX / wishLen;
      const dirZ = wishZ / wishLen;

      // Support smooth analog speed scaling (walk at partial tilt/no shift, run when sprinting)
      const maxSpeed = input.sprint
        ? THREE.MathUtils.lerp(WALK_SPEED, RUN_SPEED, THREE.MathUtils.clamp((input.moveMagnitude - 0.5) * 2, 0.35, 1))
        : WALK_SPEED * THREE.MathUtils.clamp(input.moveMagnitude, 0.35, 1);

      targetVelX = dirX * maxSpeed;
      targetVelZ = dirZ * maxSpeed;

      // Smoothly rotate character toward movement direction without forcing lock-on
      const desiredYaw = Math.atan2(dirX, dirZ);
      const angleDiff = shortestAngleDiff(player.facingYaw, desiredYaw);
      player.facingYaw += angleDiff * (1 - Math.exp(-11 * dt));
    }

    // Momentum-based acceleration & deceleration
    const accelLambda = wishLen > 0.01 ? 10.5 : 13.0;
    player.velocity.x = THREE.MathUtils.damp(player.velocity.x, targetVelX, accelLambda, dt);
    player.velocity.z = THREE.MathUtils.damp(player.velocity.z, targetVelZ, accelLambda, dt);

    let nextX = player.position.x + player.velocity.x * dt;
    let nextZ = player.position.z + player.velocity.z * dt;

    // Resolve cylinder collisions with ruins, trees, boulders
    for (let i = 0; i < this.obstacles.length; i++) {
      const obs = this.obstacles[i];
      const dx = nextX - obs.x;
      const dz = nextZ - obs.z;
      const minDist = player.radius + obs.radius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist && distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const push = (minDist - dist) / dist;
        nextX += dx * push;
        nextZ += dz * push;
      }
    }

    // Resolve collision with opponent warrior
    {
      const dx = nextX - this.opponent.position.x;
      const dz = nextZ - this.opponent.position.z;
      const minDist = player.radius + this.opponent.radius + 0.12;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist && distSq > 1e-6) {
        const dist = Math.sqrt(distSq);
        const push = (minDist - dist) / dist;
        nextX += dx * push;
        nextZ += dz * push;
      }
    }

    // Natural soft arena perimeter boundary (keeps player inside valley bowl)
    const distFromCenter = Math.hypot(nextX, nextZ);
    if (distFromCenter > ARENA_PLAYABLE_RADIUS) {
      const scale = ARENA_PLAYABLE_RADIUS / distFromCenter;
      nextX *= scale;
      nextZ *= scale;
    }

    const groundY = getGroundHeight(nextX, nextZ);
    player.position.set(nextX, groundY, nextZ);

    player.group.position.copy(player.position);
    player.group.rotation.y = player.facingYaw;

    const speed = Math.hypot(player.velocity.x, player.velocity.z);
    player.currentSpeed = speed;
    if (speed < 0.2) player.locomotionState = 'idle';
    else if (speed < WALK_SPEED + 0.65) player.locomotionState = 'walk';
    else player.locomotionState = 'run';
  }
}
