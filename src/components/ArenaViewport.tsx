import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { createWarriorAnimator } from '../engine/characterAnimator';
import { buildMedievalWarrior } from '../engine/characterBuilder';
import { ThirdPersonCameraController } from '../engine/cameraController';
import { createArenaEnvironment, type EnvironmentController } from '../engine/environment';
import { InputManager } from '../engine/input';
import { PlayerMovementController, RUN_SPEED, WALK_SPEED } from '../engine/playerController';
import { createArenaRenderer } from '../engine/renderer';
import { createArenaTerrain, getGroundHeight } from '../engine/terrain';
import {
  QUALITY_PRESETS,
  type CombatantActor,
  type QualityPreset,
} from '../types/game';

export interface ArenaEngineHandle {
  resetCamera: () => void;
  setVirtualStick: (x: number, y: number, magnitude: number) => void;
  addTouchLookDelta: (dx: number, dy: number) => void;
  requestPointerLock: () => void;
}

interface ArenaViewportProps {
  quality: QualityPreset;
  onEngineReady: (handle: ArenaEngineHandle) => void;
  onPointerLockChange: (locked: boolean) => void;
}

export function ArenaViewport({
  quality,
  onEngineReady,
  onPointerLockChange,
}: ArenaViewportProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const envRef = useRef<EnvironmentController | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const isSoftwareRef = useRef(false);
  const [contextLost, setContextLost] = useState(false);

  const onEngineReadyRef = useRef(onEngineReady);
  onEngineReadyRef.current = onEngineReady;
  const onPointerLockRef = useRef(onPointerLockChange);
  onPointerLockRef.current = onPointerLockChange;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const initialConfig = QUALITY_PRESETS[quality];
    const scene = new THREE.Scene();

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    const camera = new THREE.PerspectiveCamera(54, width / height, 0.15, 220);

    const rendererCtx = createArenaRenderer(
      container,
      scene,
      initialConfig.pixelRatioCap,
      initialConfig.shadowsEnabled,
    );
    const { renderer, isSoftwareGl } = rendererCtx;
    rendererRef.current = renderer;
    isSoftwareRef.current = isSoftwareGl;

    const maxAnisotropy = isSoftwareGl
      ? 1
      : Math.min(8, renderer.capabilities.getMaxAnisotropy());

    // 1. Terrain
    const terrain = createArenaTerrain(maxAnisotropy);
    scene.add(terrain.mesh);

    // 2. Environment, Ruins, Vegetation, Lighting
    const environment = createArenaEnvironment(scene, maxAnisotropy, initialConfig);
    envRef.current = environment;

    // 3. Build Player Warrior ("Aldric") & Opponent Warrior ("Varek")
    const playerBuilt = buildMedievalWarrior('player', maxAnisotropy);
    const playerStartPos = new THREE.Vector3(0, getGroundHeight(0, 4.3), 4.3);
    playerBuilt.group.position.copy(playerStartPos);
    playerBuilt.group.rotation.y = Math.PI; // Facing -Z toward opponent
    scene.add(playerBuilt.group);

    const opponentBuilt = buildMedievalWarrior('opponent', maxAnisotropy);
    const opponentStartPos = new THREE.Vector3(0.35, getGroundHeight(0.35, -4.2), -4.2);
    opponentBuilt.group.position.copy(opponentStartPos);
    opponentBuilt.group.rotation.y = -0.08; // Facing +Z toward player
    scene.add(opponentBuilt.group);

    const playerActor: CombatantActor = {
      id: 'player',
      name: 'Aldric',
      group: playerBuilt.group,
      rig: playerBuilt.rig,
      position: playerStartPos.clone(),
      velocity: new THREE.Vector3(),
      facingYaw: Math.PI,
      radius: 0.48,
      locomotionState: 'idle',
      currentSpeed: 0,
    };

    const opponentActor: CombatantActor = {
      id: 'opponent',
      name: 'Varek',
      group: opponentBuilt.group,
      rig: opponentBuilt.rig,
      position: opponentStartPos.clone(),
      velocity: new THREE.Vector3(),
      facingYaw: -0.08,
      radius: 0.5,
      locomotionState: 'idle',
      currentSpeed: 0,
    };

    // 4. Skeletal Animation Mixers
    const playerAnimator = createWarriorAnimator(playerBuilt.rig.root, false);
    const opponentAnimator = createWarriorAnimator(opponentBuilt.rig.root, true);

    // 5. Input, Camera & Movement Controllers
    const inputManager = new InputManager(renderer.domElement, (locked) => {
      onPointerLockRef.current(locked);
    });

    const cameraController = new ThirdPersonCameraController(environment.worldData.cameraOccluders);
    cameraController.reset(0.24, 0.23, 4.55);

    const movementController = new PlayerMovementController(
      environment.worldData.obstacles,
      opponentActor,
    );

    // Expose safe control handle to React HUD
    onEngineReadyRef.current({
      resetCamera: () => cameraController.reset(0.24, 0.23, 4.55),
      setVirtualStick: (x, y, mag) => inputManager.setVirtualStick(x, y, mag),
      addTouchLookDelta: (dx, dy) => inputManager.addTouchLookDelta(dx, dy),
      requestPointerLock: () => inputManager.requestPointerLock(),
    });

    // Snap camera immediately on first frame so initial render has hero framing
    cameraController.update(camera, playerActor.position, 0.016);
    playerAnimator.update(0.016, 0, WALK_SPEED, RUN_SPEED);
    opponentAnimator.update(0.016, 0, WALK_SPEED, RUN_SPEED);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // WebGL context loss listeners
    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const handleContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    // Resize listener
    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    // Render loop with mandatory software-WebGL afterDraw pacing
    let lastTimeMs = performance.now();
    const startTimeMs = lastTimeMs;
    let frameId = 0;
    let disposed = false;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      if (!sync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      gl.flush();
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const status = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (status === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick() {
      if (disposed) return;

      const nowMs = performance.now();
      const dt = Math.min((nowMs - lastTimeMs) / 1000, 0.05);
      lastTimeMs = nowMs;
      const elapsed = (nowMs - startTimeMs) / 1000;

      const input = inputManager.sample();
      cameraController.addRotation(input.lookDeltaX, input.lookDeltaY, input.zoomDelta);

      movementController.update(playerActor, input, cameraController.yaw, dt);
      cameraController.update(camera, playerActor.position, dt);

      playerAnimator.update(dt, playerActor.currentSpeed, WALK_SPEED, RUN_SPEED);
      opponentAnimator.update(dt, 0, WALK_SPEED, RUN_SPEED);
      environment.update(elapsed, playerActor.position);

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    if (isSoftwareGl) {
      renderer.render(scene, camera);
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);

      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      inputManager.dispose();
      playerAnimator.dispose();
      opponentAnimator.dispose();
      playerBuilt.dispose();
      opponentBuilt.dispose();
      terrain.dispose();
      environment.dispose();
      rendererCtx.dispose();
    };
    // Mount WebGL scene once; quality updates apply dynamically below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Apply dynamic quality preset updates without tearing down WebGL context
  useEffect(() => {
    const cfg = QUALITY_PRESETS[quality];
    const renderer = rendererRef.current;
    const env = envRef.current;
    if (!renderer || !env) return;

    const isSoft = isSoftwareRef.current;
    renderer.setPixelRatio(isSoft ? 1 : Math.min(window.devicePixelRatio || 1, cfg.pixelRatioCap));
    renderer.shadowMap.enabled = !isSoft && cfg.shadowsEnabled;
    env.setShadowMapSize(cfg.shadowMapSize, !isSoft && cfg.shadowsEnabled);
    env.rebuildVegetation(cfg);
  }, [quality]);

  return (
    <div className="relative w-full h-full">
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
      {contextLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#12100e] text-stone-200 p-6 text-center">
          <div className="max-w-md space-y-2">
            <h2 className="font-display text-xl text-amber-200">Graphics Context Interrupted</h2>
            <p className="text-sm text-stone-400">
              WebGL rendering was temporarily paused by the browser. Reload the page if the arena does not resume automatically.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
