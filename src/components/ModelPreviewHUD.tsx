import { Bone, ChevronDown, ChevronUp, Eye, Grid, Swords } from 'lucide-react';
import { useState } from 'react';
import type { AldricAppearanceMode } from '../engine/aldricAppearance';
import type { GlbInspectionMetrics, PreviewCameraView } from './ModelPreviewViewport';

interface ModelPreviewHUDProps {
  activeView: PreviewCameraView;
  onSelectView: (view: PreviewCameraView) => void;
  appearanceMode: AldricAppearanceMode;
  onToggleAppearance: () => void;
  showSkeleton: boolean;
  onToggleSkeleton: () => void;
  showWireframe: boolean;
  onToggleWireframe: () => void;
  metrics: GlbInspectionMetrics | null;
  onSwitchToArena: () => void;
}

const VIEW_TABS: { id: PreviewCameraView; label: string }[] = [
  { id: 'threeQuarter', label: '3/4 View' },
  { id: 'front', label: 'Front' },
  { id: 'side', label: 'Side' },
  { id: 'back', label: 'Back' },
  { id: 'face', label: 'Face' },
  { id: 'hands', label: 'Hands' },
  { id: 'feet', label: 'Feet' },
];

export function ModelPreviewHUD({
  activeView,
  onSelectView,
  appearanceMode,
  onToggleAppearance,
  showSkeleton,
  onToggleSkeleton,
  showWireframe,
  onToggleWireframe,
  metrics,
  onSwitchToArena,
}: ModelPreviewHUDProps) {
  const [dockOpen, setDockOpen] = useState(true);

  return (
    <>
      {/* Top Bar */}
      <header className="pointer-events-none fixed top-0 left-0 right-0 z-30 flex items-start justify-between gap-3 p-4">
        <div className="pointer-events-auto bg-[#17191c]/92 border border-white/15 rounded-lg px-3.5 py-2">
          <h1 className="font-display text-sm sm:text-base font-semibold tracking-wide text-stone-100 whitespace-nowrap">
            Aldric — Human Character Lookdev
          </h1>
          <p className="text-xs text-stone-400 whitespace-nowrap">
            {metrics ? metrics.fileName : 'Loading src/models/male-base-mesh-base_male.glb'}
          </p>
        </div>

        <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onToggleAppearance}
            className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              appearanceMode === 'warrior'
                ? 'bg-amber-700/85 border-amber-400/50 text-amber-50'
                : 'bg-[#17191c]/92 border-white/15 text-stone-200 hover:bg-[#22252a]'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>{appearanceMode === 'warrior' ? 'Warrior Look' : 'Original Clay'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleSkeleton}
            className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showSkeleton
                ? 'bg-amber-700/85 border-amber-400/50 text-amber-50'
                : 'bg-[#17191c]/92 border-white/15 text-stone-200 hover:bg-[#22252a]'
            }`}
          >
            <Bone className="w-3.5 h-3.5" />
            <span>Skeleton</span>
          </button>

          <button
            type="button"
            onClick={onToggleWireframe}
            className={`flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showWireframe
                ? 'bg-amber-700/85 border-amber-400/50 text-amber-50'
                : 'bg-[#17191c]/92 border-white/15 text-stone-200 hover:bg-[#22252a]'
            }`}
          >
            <Grid className="w-3.5 h-3.5" />
            <span>Wireframe</span>
          </button>

          <button
            type="button"
            onClick={onSwitchToArena}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-[#17191c]/92 border border-white/15 text-stone-200 hover:bg-[#22252a] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Swords className="w-3.5 h-3.5" />
            <span>Training Arena</span>
          </button>
        </div>
      </header>

      {/* Collapsible Bottom Inspection Dock */}
      <div className="pointer-events-none fixed bottom-4 left-1/2 -translate-x-1/2 z-30 flex flex-col items-center gap-1.5 max-w-[94vw]">
        <button
          type="button"
          onClick={() => setDockOpen((v) => !v)}
          className="pointer-events-auto flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#17191c]/90 border border-white/15 text-stone-300 hover:text-white cursor-pointer"
        >
          {dockOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          <span>{dockOpen ? 'Hide Controls' : 'Show Controls'}</span>
        </button>

        {dockOpen && (
          <>
            {metrics && (
              <div className="pointer-events-auto bg-[#17191c]/92 border border-white/15 rounded-lg px-4 py-1.5 text-xs text-stone-300 flex flex-wrap items-center justify-center gap-x-3.5 gap-y-1 tabular-nums">
                <span>
                  Base GLB: <strong className="text-stone-100">{metrics.totalTriangles.toLocaleString()}</strong> tris
                </span>
                <span className="text-stone-600" aria-hidden="true">·</span>
                <span>
                  Groom: <strong className="text-stone-100">+{metrics.hairOverlayTriangles.toLocaleString()}</strong> tris
                </span>
                <span className="text-stone-600" aria-hidden="true">·</span>
                <span>
                  <strong className="text-stone-100">{metrics.boneCount}</strong> bones
                </span>
                <span className="text-stone-600" aria-hidden="true">·</span>
                <span>
                  <strong className="text-stone-100">{metrics.heightMeters.toFixed(3)}m</strong> tall
                </span>
              </div>
            )}

            <div
              className="pointer-events-auto flex flex-wrap items-center justify-center gap-1 bg-[#17191c]/92 border border-white/15 rounded-lg p-1"
              role="group"
              aria-label="Model inspection camera views"
            >
              {VIEW_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSelectView(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeView === tab.id
                      ? 'bg-amber-700/85 text-amber-50'
                      : 'text-stone-300 hover:text-white hover:bg-white/5'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </>
  );
}
