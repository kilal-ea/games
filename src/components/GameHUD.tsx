import { ChevronDown, ChevronUp, Compass, Gamepad2, Lock, RotateCcw } from 'lucide-react';
import type { QualityPreset } from '../types/game';

interface GameHUDProps {
  quality: QualityPreset;
  onQualityChange: (q: QualityPreset) => void;
  touchMode: boolean;
  onToggleTouchMode: () => void;
  controlsVisible: boolean;
  onToggleControls: () => void;
  isPointerLocked: boolean;
  onRequestPointerLock: () => void;
  onResetCamera: () => void;
}

const QUALITY_ORDER: QualityPreset[] = ['low', 'medium', 'high'];

export function GameHUD({
  quality,
  onQualityChange,
  touchMode,
  onToggleTouchMode,
  controlsVisible,
  onToggleControls,
  isPointerLocked,
  onRequestPointerLock,
  onResetCamera,
}: GameHUDProps) {
  const cycleQuality = () => {
    const idx = QUALITY_ORDER.indexOf(quality);
    onQualityChange(QUALITY_ORDER[(idx + 1) % QUALITY_ORDER.length]);
  };

  return (
    <>
      {/* Top Bar: Minimal Title Top-Left + Compact Responsive Controls Top-Right */}
      <header className="pointer-events-none fixed top-0 left-0 right-0 z-30 flex items-start justify-between gap-2 p-3 sm:p-5">
        <div className="pointer-events-auto bg-[#141210]/85 border border-amber-100/15 rounded-lg px-3 py-1.5 sm:px-3.5 sm:py-2 max-w-[52vw]">
          <h1 className="font-display text-xs sm:text-base font-semibold tracking-wide text-amber-100 truncate">
            Medieval Blood Arena
          </h1>
          <p className="text-[11px] sm:text-xs text-stone-400 truncate">
            Training Grounds · Phase 1
          </p>
        </div>

        <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-1.5 sm:gap-2 max-w-[46vw] sm:max-w-none">
          {/* Desktop Quality Selector */}
          <div
            className="hidden sm:flex items-center bg-[#141210]/85 border border-amber-100/15 rounded-lg p-1 gap-0.5"
            role="group"
            aria-label="Graphics quality"
          >
            {QUALITY_ORDER.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => onQualityChange(preset)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  quality === preset
                    ? 'bg-amber-700/80 text-amber-50'
                    : 'text-stone-300 hover:text-white hover:bg-white/5'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>

          {/* Compact Mobile Quality Cycle Button */}
          <button
            type="button"
            onClick={cycleQuality}
            className="sm:hidden flex items-center px-2.5 py-1.5 text-[11px] font-medium rounded-lg bg-[#141210]/85 border border-amber-100/15 text-amber-100 capitalize whitespace-nowrap shrink-0 cursor-pointer"
            title="Cycle graphics quality"
          >
            {quality}
          </button>

          {!touchMode && (
            <button
              type="button"
              onClick={onRequestPointerLock}
              className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isPointerLocked
                  ? 'bg-amber-800/85 border-amber-400/40 text-amber-100'
                  : 'bg-[#141210]/85 border-amber-100/15 text-stone-200 hover:bg-[#1f1b17]'
              }`}
              title="Lock mouse for free camera look (Esc to unlock)"
            >
              <Lock className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{isPointerLocked ? 'Mouse Locked' : 'Free Look'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={onToggleTouchMode}
            className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 text-[11px] sm:text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              touchMode
                ? 'bg-amber-800/85 border-amber-400/40 text-amber-100'
                : 'bg-[#141210]/85 border-amber-100/15 text-stone-200 hover:bg-[#1f1b17]'
            }`}
            title="Toggle mobile virtual stick and touch camera"
          >
            <Gamepad2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Touch Stick</span>
          </button>

          <button
            type="button"
            onClick={onResetCamera}
            className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-medium rounded-lg bg-[#141210]/85 border border-amber-100/15 text-stone-200 hover:bg-[#1f1b17] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="Reset third-person camera behind warrior"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Reset View</span>
          </button>
        </div>
      </header>

      {/* Collapsible Bottom Dock for Controls Guide (stows cleanly out of thumb-stick path on mobile) */}
      <div className="pointer-events-none fixed bottom-3 sm:bottom-4 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center max-w-[72vw] sm:max-w-[94vw]">
        <button
          type="button"
          onClick={onToggleControls}
          className={`pointer-events-auto flex items-center gap-1.5 px-3 py-1.5 text-[11px] sm:text-xs font-medium bg-[#141210]/90 border border-amber-100/15 text-stone-300 hover:text-amber-100 transition-colors cursor-pointer ${
            controlsVisible ? 'rounded-t-lg border-b-0' : 'rounded-lg'
          }`}
        >
          <Compass className="w-3.5 h-3.5 text-amber-300/80" />
          <span className="whitespace-nowrap">{controlsVisible ? 'Hide Controls' : 'Controls'}</span>
          {controlsVisible ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
        </button>

        {controlsVisible && (
          <div className="pointer-events-auto bg-[#141210]/90 border border-amber-100/15 rounded-lg px-3.5 sm:px-4 py-2 text-[11px] sm:text-xs text-stone-300 flex flex-wrap items-center justify-center gap-x-4 sm:gap-x-5 gap-y-1">
            {touchMode ? (
              <>
                <span className="whitespace-nowrap">
                  <strong className="text-amber-200 font-medium">Left Stick</strong> Walk / Run
                </span>
                <span className="text-stone-600" aria-hidden="true">·</span>
                <span className="whitespace-nowrap">
                  <strong className="text-amber-200 font-medium">Right Drag</strong> Camera
                </span>
              </>
            ) : (
              <>
                <span className="whitespace-nowrap">
                  <strong className="text-amber-200 font-medium">WASD</strong> Move
                </span>
                <span className="text-stone-600" aria-hidden="true">·</span>
                <span className="whitespace-nowrap">
                  <strong className="text-amber-200 font-medium">Shift</strong> Run
                </span>
                <span className="text-stone-600" aria-hidden="true">·</span>
                <span className="whitespace-nowrap">
                  <strong className="text-amber-200 font-medium">Drag / Free Look</strong> Camera
                </span>
                <span className="text-stone-600" aria-hidden="true">·</span>
                <span className="whitespace-nowrap">
                  <strong className="text-amber-200 font-medium">Scroll</strong> Zoom
                </span>
              </>
            )}
          </div>
        )}
      </div>
    </>
  );
}
