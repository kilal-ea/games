import { useCallback, useEffect, useRef, useState } from 'react';
import { ArenaViewport, type ArenaEngineHandle } from './components/ArenaViewport';
import { GameHUD } from './components/GameHUD';
import { ModelPreviewHUD } from './components/ModelPreviewHUD';
import {
  ModelPreviewViewport,
  type GlbInspectionMetrics,
  type PreviewCameraView,
} from './components/ModelPreviewViewport';
import { VirtualControls } from './components/VirtualControls';
import type { AldricAppearanceMode } from './engine/aldricAppearance';
import type { QualityPreset } from './types/game';

function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(pointer: coarse)').matches ||
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0
  );
}

export default function App() {
  const [mode, setMode] = useState<'preview' | 'arena'>('preview');

  // Model Preview state
  const [activeView, setActiveView] = useState<PreviewCameraView>('threeQuarter');
  const [appearanceMode, setAppearanceMode] = useState<AldricAppearanceMode>('warrior');
  const [showSkeleton, setShowSkeleton] = useState<boolean>(false);
  const [showWireframe, setShowWireframe] = useState<boolean>(false);
  const [metrics, setMetrics] = useState<GlbInspectionMetrics | null>(null);

  // Arena state
  const [quality, setQuality] = useState<QualityPreset>('medium');
  const [touchMode, setTouchMode] = useState<boolean>(() => detectTouchDevice());
  const [controlsVisible, setControlsVisible] = useState<boolean>(() => !detectTouchDevice());
  const [isPointerLocked, setIsPointerLocked] = useState<boolean>(false);

  const engineRef = useRef<ArenaEngineHandle | null>(null);

  const handleEngineReady = useCallback((handle: ArenaEngineHandle) => {
    engineRef.current = handle;
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyH' && mode === 'arena') {
        setControlsVisible((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode]);

  if (mode === 'preview') {
    return (
      <main className="relative w-screen h-screen overflow-hidden bg-[#454950]">
        <ModelPreviewViewport
          activeView={activeView}
          appearanceMode={appearanceMode}
          showSkeleton={showSkeleton}
          showWireframe={showWireframe}
          onMetricsLoaded={setMetrics}
        />
        <ModelPreviewHUD
          activeView={activeView}
          onSelectView={setActiveView}
          appearanceMode={appearanceMode}
          onToggleAppearance={() =>
            setAppearanceMode((m) => (m === 'warrior' ? 'clay' : 'warrior'))
          }
          showSkeleton={showSkeleton}
          onToggleSkeleton={() => setShowSkeleton((s) => !s)}
          showWireframe={showWireframe}
          onToggleWireframe={() => setShowWireframe((w) => !w)}
          metrics={metrics}
          onSwitchToArena={() => setMode('arena')}
        />
      </main>
    );
  }

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#0e0d0b]">
      <ArenaViewport
        quality={quality}
        onEngineReady={handleEngineReady}
        onPointerLockChange={setIsPointerLocked}
      />

      {touchMode && (
        <VirtualControls
          onStickChange={(x, y, mag) => engineRef.current?.setVirtualStick(x, y, mag)}
          onLookDelta={(dx, dy) => engineRef.current?.addTouchLookDelta(dx, dy)}
        />
      )}

      <GameHUD
        quality={quality}
        onQualityChange={setQuality}
        touchMode={touchMode}
        onToggleTouchMode={() =>
          setTouchMode((t) => {
            const next = !t;
            if (next) setControlsVisible(false);
            return next;
          })
        }
        controlsVisible={controlsVisible}
        onToggleControls={() => setControlsVisible((v) => !v)}
        isPointerLocked={isPointerLocked}
        onRequestPointerLock={() => engineRef.current?.requestPointerLock()}
        onResetCamera={() => engineRef.current?.resetCamera()}
      />

      <button
        type="button"
        onClick={() => setMode('preview')}
        className="fixed top-20 left-4 sm:left-5 z-30 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#141210]/85 border border-amber-100/15 text-amber-100 hover:bg-[#1f1b17] transition-colors cursor-pointer"
      >
        Model Preview
      </button>
    </main>
  );
}
