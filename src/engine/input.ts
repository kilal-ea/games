import type { InputState } from '../types/game';

export class InputManager {
  private keys = new Set<string>();
  private lookDeltaX = 0;
  private lookDeltaY = 0;
  private zoomDelta = 0;

  // Virtual analog stick state (mobile / touch)
  private virtualMoveX = 0;
  private virtualMoveY = 0;
  private virtualMagnitude = 0;

  // Desktop mouse drag & optional pointer-lock support
  private isDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private domElement: HTMLElement;
  private onPointerLockChange?: (locked: boolean) => void;

  // Phase 2 hook: double-tap directional gesture tracking
  private lastKeyDownTime: Record<string, number> = {};
  private pendingDodgeTap: { x: number; y: number } | null = null;

  constructor(domElement: HTMLElement, onPointerLockChange?: (locked: boolean) => void) {
    this.domElement = domElement;
    this.onPointerLockChange = onPointerLockChange;
    this.bindEvents();
  }

  private bindEvents() {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);

    this.domElement.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    this.domElement.addEventListener('wheel', this.handleWheel, { passive: false });
  }

  private handleBlur = () => {
    this.keys.clear();
    this.isDragging = false;
  };

  private handlePointerLockChange = () => {
    const locked = document.pointerLockElement === this.domElement;
    this.onPointerLockChange?.(locked);
  };

  private handleKeyDown = (e: KeyboardEvent) => {
    const code = e.code;
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      // Prevent page scroll while playing
      if (document.activeElement === document.body || document.activeElement === this.domElement) {
        e.preventDefault();
      }
    }

    if (!this.keys.has(code)) {
      const now = performance.now();
      const prev = this.lastKeyDownTime[code] ?? 0;
      if (now - prev < 240) {
        if (code === 'KeyW') this.pendingDodgeTap = { x: 0, y: 1 };
        else if (code === 'KeyS') this.pendingDodgeTap = { x: 0, y: -1 };
        else if (code === 'KeyA') this.pendingDodgeTap = { x: -1, y: 0 };
        else if (code === 'KeyD') this.pendingDodgeTap = { x: 1, y: 0 };
      }
      this.lastKeyDownTime[code] = now;
    }

    this.keys.add(code);
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private handlePointerDown = (e: PointerEvent) => {
    // Only handle mouse dragging here; touch camera uses the dedicated touch zone
    if (e.pointerType === 'touch') return;
    if (e.button === 0 || e.button === 2) {
      this.isDragging = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
    }
  };

  private handlePointerMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;

    if (document.pointerLockElement === this.domElement) {
      this.lookDeltaX += e.movementX * 0.0026;
      this.lookDeltaY += e.movementY * 0.0022;
      return;
    }

    if (!this.isDragging) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;

    this.lookDeltaX += dx * 0.0052;
    this.lookDeltaY += dy * 0.0042;
  };

  private handlePointerUp = () => {
    this.isDragging = false;
  };

  private handleWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.zoomDelta += Math.sign(e.deltaY) * 0.45;
  };

  public setVirtualStick(x: number, y: number, magnitude: number) {
    this.virtualMoveX = x;
    this.virtualMoveY = y;
    this.virtualMagnitude = magnitude;
  }

  public addTouchLookDelta(dx: number, dy: number) {
    this.lookDeltaX += dx * 0.0058;
    this.lookDeltaY += dy * 0.0046;
  }

  public requestPointerLock() {
    try {
      this.domElement.requestPointerLock?.();
    } catch {
      // Safe no-op in restricted sandboxes
    }
  }

  public exitPointerLock() {
    try {
      if (document.pointerLockElement) {
        document.exitPointerLock?.();
      }
    } catch {
      // Safe no-op
    }
  }

  public sample(): InputState {
    let kx = 0;
    let ky = 0;

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) ky += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) ky -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;

    const keyLen = Math.hypot(kx, ky);
    let moveX = 0;
    let moveY = 0;
    let moveMagnitude = 0;

    if (keyLen > 0) {
      moveX = kx / keyLen;
      moveY = ky / keyLen;
      moveMagnitude = 1;
    } else if (this.virtualMagnitude > 0.02) {
      moveX = this.virtualMoveX;
      moveY = this.virtualMoveY;
      moveMagnitude = this.virtualMagnitude;
    }

    const sprint =
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      this.virtualMagnitude > 0.72;

    const state: InputState = {
      moveX,
      moveY,
      moveMagnitude,
      sprint,
      lookDeltaX: this.lookDeltaX,
      lookDeltaY: this.lookDeltaY,
      zoomDelta: this.zoomDelta,
      dodgeDirectionTap: this.pendingDodgeTap,
    };

    this.lookDeltaX = 0;
    this.lookDeltaY = 0;
    this.zoomDelta = 0;
    this.pendingDodgeTap = null;

    return state;
  }

  public dispose() {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    this.domElement.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.domElement.removeEventListener('wheel', this.handleWheel);
  }
}
