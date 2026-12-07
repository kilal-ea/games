import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import aldricGlbUrl from '../models/male-base-mesh-base_male.glb?url';
import {
  applyAldricHumanAppearance,
  type AldricAppearanceController,
  type AldricAppearanceMode,
} from '../engine/aldricAppearance';
import { detectSoftwareWebGL } from '../engine/renderer';

export type PreviewCameraView =
  | 'threeQuarter'
  | 'front'
  | 'side'
  | 'back'
  | 'face'
  | 'hands'
  | 'feet';

export interface GlbInspectionMetrics {
  fileName: string;
  meshCount: number;
  skinnedMeshCount: number;
  totalVertices: number;
  totalTriangles: number;
  hairOverlayTriangles: number;
  boneCount: number;
  materialCount: number;
  textureCount: number;
  animationCount: number;
  heightMeters: number;
  widthMeters: number;
  depthMeters: number;
  minY: number;
  hasValidSkinWeights: boolean;
  facingDirection: string;
  poseSummary: string;
}

interface ModelPreviewViewportProps {
  activeView: PreviewCameraView;
  appearanceMode: AldricAppearanceMode;
  showSkeleton: boolean;
  showWireframe: boolean;
  onMetricsLoaded: (metrics: GlbInspectionMetrics) => void;
}

const CAMERA_PRESETS: Record<
  PreviewCameraView,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  threeQuarter: { pos: [1.82, 1.24, 2.55], target: [0, 0.78, 0.06] },
  front: { pos: [0, 0.94, 3.15], target: [0, 0.78, 0.06] },
  side: { pos: [3.15, 0.94, 0.08], target: [0, 0.78, 0.08] },
  back: { pos: [0, 0.96, -3.15], target: [0, 0.78, 0.06] },
  face: { pos: [0.15, 1.65, 0.54], target: [0, 1.635, 0.11] },
  hands: { pos: [-0.54, 1.05, 0.70], target: [-0.47, 1.00, 0.25] },
  feet: { pos: [0.36, 0.28, 0.68], target: [0, 0.07, 0.09] },
};

export function ModelPreviewViewport({
  activeView,
  appearanceMode,
  showSkeleton,
  showWireframe,
  onMetricsLoaded,
}: ModelPreviewViewportProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const skeletonHelperRef = useRef<THREE.SkeletonHelper | null>(null);
  const modelRootRef = useRef<THREE.Object3D | null>(null);
  const appearanceRef = useRef<AldricAppearanceController | null>(null);
  const renderNowRef = useRef<(() => void) | null>(null);
  const onMetricsRef = useRef(onMetricsLoaded);
  onMetricsRef.current = onMetricsLoaded;

  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const scene = new THREE.Scene();
    const studioBg = new THREE.Color(0x454950);
    scene.background = studioBg;
    scene.fog = new THREE.Fog(0x454950, 6.5, 16);

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    const camera = new THREE.PerspectiveCamera(38, width / height, 0.04, 40);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    // Subtle studio environment reflections for eyes, hair sheen, and skin specular
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.48;
    roomEnv.dispose();
    pmrem.dispose();

    // Portrait-grade warm-key / cool-fill 3-point lighting
    const hemi = new THREE.HemisphereLight(0xdce6f5, 0x3b3530, 0.72);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1e0, 2.35);
    keyLight.position.set(2.4, 3.8, 3.2);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.left = -1.6;
    keyLight.shadow.camera.right = 1.6;
    keyLight.shadow.camera.top = 2.2;
    keyLight.shadow.camera.bottom = -0.4;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.015;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xcddcf2, 0.85);
    fillLight.position.set(-2.8, 2.0, 2.0);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffe9d2, 1.35);
    rimLight.position.set(0.7, 2.4, -3.1);
    scene.add(rimLight);

    // Studio floor disc + subtle 1m scale grid
    const floorGeo = new THREE.CircleGeometry(5.0, 64);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x383c42,
      roughness: 0.92,
      metalness: 0.0,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new THREE.GridHelper(6, 12, 0x282b30, 0x30343a);
    grid.position.y = 0.002;
    scene.add(grid);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.22;
    controls.maxDistance = 6.0;
    controlsRef.current = controls;

    const initialPreset = CAMERA_PRESETS[activeView];
    camera.position.set(...initialPreset.pos);
    controls.target.set(...initialPreset.target);
    controls.update();

    renderNowRef.current = () => {
      controls.update();
      renderer.render(scene, camera);
    };

    let disposed = false;
    let frameId = 0;

    // Load actual GLB file without modifying skeleton or base mesh geometry
    const loader = new GLTFLoader();
    loader.load(
      aldricGlbUrl,
      (gltf) => {
        if (disposed) return;

        const root = gltf.scene;
        modelRootRef.current = root;
        scene.add(root);

        let meshCount = 0;
        let skinnedMeshCount = 0;
        let totalVertices = 0;
        let totalTriangles = 0;
        const materials = new Set<THREE.Material>();
        const textures = new Set<THREE.Texture>();
        const boneSet = new Set<THREE.Bone>();
        let hasValidSkinWeights = true;

        root.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.isMesh) {
            meshCount++;
            mesh.castShadow = true;
            mesh.receiveShadow = true;

            const geo = mesh.geometry;
            const posAttr = geo.attributes.position;
            if (posAttr) totalVertices += posAttr.count;
            if (geo.index) totalTriangles += geo.index.count / 3;
            else if (posAttr) totalTriangles += posAttr.count / 3;

            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            mats.forEach((m) => {
              if (!m) return;
              materials.add(m);
              const std = m as THREE.MeshStandardMaterial;
              if (std.map) textures.add(std.map);
              if (std.normalMap) textures.add(std.normalMap);
              if (std.roughnessMap) textures.add(std.roughnessMap);
              if (std.metalnessMap) textures.add(std.metalnessMap);
            });

            const skinned = obj as THREE.SkinnedMesh;
            if (skinned.isSkinnedMesh) {
              skinnedMeshCount++;
              skinned.skeleton.bones.forEach((b) => boneSet.add(b));

              const skinW = geo.attributes.skinWeight;
              if (!skinW) {
                hasValidSkinWeights = false;
              } else {
                for (let i = 0; i < skinW.count; i++) {
                  const sum = skinW.getX(i) + skinW.getY(i) + skinW.getZ(i) + skinW.getW(i);
                  if (sum < 0.01) {
                    hasValidSkinWeights = false;
                    break;
                  }
                }
              }
            }
          }
        });

        // Compute exact base GLB bounding box before adding hair overlay
        root.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        box.getSize(size);

        // Apply Phase 2A realistic skin, eye, nail, lip materials + surface-snapped hair/beard/brows
        const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        const appearance = applyAldricHumanAppearance(root, maxAniso);
        appearance.setMode(appearanceMode);
        appearance.setWireframe(showWireframe);
        appearanceRef.current = appearance;

        // Attach SkeletonHelper (kept hidden unless toggled)
        const skelHelper = new THREE.SkeletonHelper(root);
        skelHelper.visible = showSkeleton;
        skeletonHelperRef.current = skelHelper;
        scene.add(skelHelper);

        renderer.render(scene, camera);
        setLoading(false);
        onMetricsRef.current({
          fileName: 'src/models/male-base-mesh-base_male.glb',
          meshCount,
          skinnedMeshCount,
          totalVertices,
          totalTriangles,
          hairOverlayTriangles: appearance.getAddedTriangleCount(),
          boneCount: boneSet.size,
          materialCount: materials.size,
          textureCount: textures.size,
          animationCount: gltf.animations.length,
          heightMeters: size.y,
          widthMeters: size.x,
          depthMeters: size.z,
          minY: box.min.y,
          hasValidSkinWeights,
          facingDirection: '+Z (Forward)',
          poseSummary: 'Relaxed A-Pose (arms ~52° down, elbows & hands slightly forward)',
        });
      },
      undefined,
      (err) => {
        if (disposed) return;
        setLoading(false);
        setLoadError(err instanceof Error ? err.message : 'Failed to load GLB model.');
      },
    );

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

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
      controls.update();
      renderer.render(scene, camera);
      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    }

    if (isSoftwareGl) {
      renderer.render(scene, camera);
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }

    return () => {
      disposed = true;
      renderNowRef.current = null;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      appearanceRef.current?.dispose();
      appearanceRef.current = null;
      controls.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update camera preset when view button clicked
  useEffect(() => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    const preset = CAMERA_PRESETS[activeView];
    cam.position.set(...preset.pos);
    ctrl.target.set(...preset.target);
    ctrl.update();
    renderNowRef.current?.();
  }, [activeView]);

  // Toggle between Warrior Look and Original Clay
  useEffect(() => {
    appearanceRef.current?.setMode(appearanceMode);
    renderNowRef.current?.();
  }, [appearanceMode]);

  // Toggle skeleton helper
  useEffect(() => {
    if (skeletonHelperRef.current) {
      skeletonHelperRef.current.visible = showSkeleton;
      renderNowRef.current?.();
    }
  }, [showSkeleton]);

  // Toggle wireframe mode
  useEffect(() => {
    if (appearanceRef.current) {
      appearanceRef.current.setWireframe(showWireframe);
    } else {
      const root = modelRootRef.current;
      if (!root) return;
      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh && mesh.material) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          mats.forEach((m) => {
            (m as THREE.MeshStandardMaterial).wireframe = showWireframe;
          });
        }
      });
    }
    renderNowRef.current?.();
  }, [showWireframe]);

  return (
    <div className="relative w-full h-full">
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />
      {loading && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="bg-[#18191c]/90 border border-white/15 rounded-lg px-4 py-2 text-sm text-stone-200">
            Loading GLB base mesh...
          </div>
        </div>
      )}
      {loadError && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#18191c]/90 p-6">
          <div className="max-w-md bg-[#232529] border border-red-400/30 rounded-lg p-4 text-sm text-red-200">
            {loadError}
          </div>
        </div>
      )}
    </div>
  );
}
