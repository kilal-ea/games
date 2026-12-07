import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export interface RendererContext {
  renderer: THREE.WebGLRenderer;
  isSoftwareGl: boolean;
  envTexture: THREE.Texture;
  dispose: () => void;
}

export function createArenaRenderer(
  container: HTMLElement,
  scene: THREE.Scene,
  pixelRatioCap = 2,
  shadowsEnabled = true,
): RendererContext {
  const isSoftwareGl = detectSoftwareWebGL();

  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    powerPreference: 'high-performance',
    stencil: false,
  });

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.setPixelRatio(
    isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, pixelRatioCap),
  );
  renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);

  renderer.shadowMap.enabled = !isSoftwareGl && shadowsEnabled;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  container.appendChild(renderer.domElement);

  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  const envRenderTarget = pmremGenerator.fromScene(roomEnv, 0.04);
  const envTexture = envRenderTarget.texture;
  scene.environment = envTexture;
  scene.environmentIntensity = 0.65;
  roomEnv.dispose();
  pmremGenerator.dispose();

  const dispose = () => {
    envRenderTarget.dispose();
    renderer.dispose();
    if (renderer.domElement.parentNode === container) {
      container.removeChild(renderer.domElement);
    }
  };

  return { renderer, isSoftwareGl, envTexture, dispose };
}
