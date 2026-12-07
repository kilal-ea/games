import { useCallback, useEffect, useRef, useState } from 'react';
import { ArenaViewport, type ArenaEngineHandle } from './components/ArenaViewport';
import { GameHUD } from './components/GameHUD';
import { VirtualControls } from './components/VirtualControls';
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
      if (e.code === 'KeyH') {
        setControlsVisible((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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
    </main>
  );
}
