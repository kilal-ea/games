import { useRef, useState } from 'react';

interface VirtualControlsProps {
  onStickChange: (x: number, y: number, magnitude: number) => void;
  onLookDelta: (dx: number, dy: number) => void;
}

export function VirtualControls({ onStickChange, onLookDelta }: VirtualControlsProps) {
  const baseRadius = 56;
  const maxTravel = 44;

  const [knobOffset, setKnobOffset] = useState({ x: 0, y: 0 });
  const [stickActive, setStickActive] = useState(false);

  const stickPointerId = useRef<number | null>(null);
  const stickCenter = useRef({ x: 0, y: 0 });

  const lookPointerId = useRef<number | null>(null);
  const lastLookPos = useRef({ x: 0, y: 0 });

  const handleStickDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (stickPointerId.current !== null) return;
    stickPointerId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);

    const rect = e.currentTarget.getBoundingClientRect();
    stickCenter.current = {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
    setStickActive(true);
    updateStick(e.clientX, e.clientY);
  };

  const handleStickMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== stickPointerId.current) return;
    e.stopPropagation();
    updateStick(e.clientX, e.clientY);
  };

  const handleStickUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== stickPointerId.current) return;
    e.stopPropagation();
    stickPointerId.current = null;
    setStickActive(false);
    setKnobOffset({ x: 0, y: 0 });
    onStickChange(0, 0, 0);
  };

  const updateStick = (clientX: number, clientY: number) => {
    const dx = clientX - stickCenter.current.x;
    const dy = clientY - stickCenter.current.y;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, maxTravel);
    const angle = Math.atan2(dy, dx);

    const ox = Math.cos(angle) * clamped;
    const oy = Math.sin(angle) * clamped;
    setKnobOffset({ x: ox, y: oy });

    const mag = clamped / maxTravel;
    if (mag < 0.05) {
      onStickChange(0, 0, 0);
    } else {
      // Screen +Y is downward, forward moveY is +1 upward
      onStickChange(ox / maxTravel, -oy / maxTravel, mag);
    }
  };

  const handleLookDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (lookPointerId.current !== null) return;
    lookPointerId.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    lastLookPos.current = { x: e.clientX, y: e.clientY };
  };

  const handleLookMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== lookPointerId.current) return;
    const dx = e.clientX - lastLookPos.current.x;
    const dy = e.clientY - lastLookPos.current.y;
    lastLookPos.current = { x: e.clientX, y: e.clientY };
    onLookDelta(dx, dy);
  };

  const handleLookUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== lookPointerId.current) return;
    lookPointerId.current = null;
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-20 flex justify-between items-end">
      {/* Left-side virtual analog stick */}
      <div className="p-6 sm:p-8 pointer-events-auto">
        <div
          onPointerDown={handleStickDown}
          onPointerMove={handleStickMove}
          onPointerUp={handleStickUp}
          onPointerCancel={handleStickUp}
          style={{ width: baseRadius * 2, height: baseRadius * 2 }}
          className={`relative rounded-full border transition-colors touch-none flex items-center justify-center ${
            stickActive
              ? 'bg-[#171411]/75 border-amber-200/45'
              : 'bg-[#141210]/55 border-stone-300/25'
          }`}
          aria-label="Movement analog stick"
        >
          {/* Walk/Run threshold ring */}
          <div className="w-[72%] h-[72%] rounded-full border border-dashed border-stone-300/20 pointer-events-none" />
          {/* Thumb knob */}
          <div
            style={{
              transform: `translate(${knobOffset.x}px, ${knobOffset.y}px)`,
            }}
            className="absolute w-11 h-11 rounded-full bg-stone-200/85 border border-amber-900/40 shadow-md pointer-events-none"
          />
        </div>
      </div>

      {/* Right-side touch area for camera rotation */}
      <div
        onPointerDown={handleLookDown}
        onPointerMove={handleLookMove}
        onPointerUp={handleLookUp}
        onPointerCancel={handleLookUp}
        className="pointer-events-auto w-1/2 h-[72vh] touch-none flex items-end justify-end p-6"
        aria-label="Camera rotation touch area"
      >
        <span className="text-[11px] tracking-wide text-stone-300/60 bg-[#141210]/50 px-2.5 py-1 rounded border border-stone-300/10 pointer-events-none">
          Drag to Look
        </span>
      </div>
    </div>
  );
}
