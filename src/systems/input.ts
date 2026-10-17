/**
 * InputSystem — keyboard + pointer-lock mouse + right-click + touch joystick.
 *
 * CHANGES from v1:
 *  - Pointer-lock is now owned by PointerLockControls (CameraSystem).
 *    InputSystem no longer calls requestPointerLock / reads pointerLocked.
 *  - Right-click (mousedown button 2) is mapped to 'dash' alongside Shift.
 *  - lookDeltaX / lookDeltaY removed — PointerLockControls feeds those directly
 *    to the camera's quaternion; movement direction is derived from camera.yaw.
 */

import * as THREE from 'three';

export type InputState = {
  // Movement
  forward:    boolean;
  backward:   boolean;
  left:       boolean;
  right:      boolean;
  // Abilities
  jump:       boolean;
  dash?:      boolean;    // Deprecated (kept optional for network wire compatibility)
  slide:      boolean;    // C
  throwKnife: boolean;    // Left-Click or Right-Click (M1/M2)
  melee:      boolean;    // Left-Click (M1)
  // One-shot events (reset after one frame)
  togglePOV: boolean;    // V
  inspect:   boolean;    // F
  pause:     boolean;    // Escape
  // Touch virtual joystick (-1..1)
  touchMoveX: number;
  touchMoveY: number;
};

export const IDLE_INPUT_STATE: InputState = Object.freeze({
  forward: false, backward: false, left: false, right: false,
  jump: false, dash: false, slide: false,
  throwKnife: false, melee: false,
  togglePOV: false, inspect: false, pause: false,
  touchMoveX: 0, touchMoveY: 0,
});

const defaultState = (): InputState => ({ ...IDLE_INPUT_STATE });

/** Physical key → InputState boolean field */
const KEY_MAP: Partial<Record<string, keyof InputState>> = {
  KeyW: 'forward',   ArrowUp: 'forward',
  KeyS: 'backward',  ArrowDown: 'backward',
  KeyA: 'left',      ArrowLeft: 'left',
  KeyD: 'right',     ArrowRight: 'right',
  Space: 'jump',
  KeyC: 'slide',
  KeyF: 'inspect',
  Escape: 'pause',
};

export class InputSystem {
  readonly state: InputState = defaultState();

  // Whether the canvas pointer-lock is active (set externally by CameraSystem)
  isPointerLocked = false;

  constructor(canvas: HTMLElement) {
    this._bindKeyboard();
    this._bindMouse(canvas);
    this._bindTouch(canvas);
    this._bindBlurAndPointerLock();
  }

  // ── Keyboard ──────────────────────────────────────────────────────────────

  private _bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      const field = KEY_MAP[e.code];
      if (field && typeof this.state[field] === 'boolean') {
        (this.state as unknown as Record<string, boolean>)[field] = true;
      }
    });

    window.addEventListener('keyup', (e) => {
      const field = KEY_MAP[e.code];
      if (field && typeof this.state[field] === 'boolean') {
        (this.state as unknown as Record<string, boolean>)[field] = false;
      }
    });
  }

  // ── Blur & PointerLock State Sync ──────────────────────────────────────────

  private _bindBlurAndPointerLock() {
    // When window loses focus or pointer lock is lost, immediately reset all key states
    window.addEventListener('blur', () => {
      this.reset();
    });

    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement) {
        this.isPointerLocked = false;
        this.reset();
      } else {
        this.isPointerLocked = true;
      }
    });
  }

  // ── Mouse ─────────────────────────────────────────────────────────────────

  private _bindMouse(canvas: HTMLElement) {
    // Left-click (M1 / button 0): Melee Slash; Right-click (M2 / button 2): Knife Throw
    const onMouseDown = (e: MouseEvent) => {
      if (!this.isPointerLocked) return;
      if (e.button === 0) {
        this.state.melee = true;
      } else if (e.button === 2) {
        this.state.throwKnife = true;
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (e.button === 0) {
        this.state.melee = false;
      } else if (e.button === 2) {
        this.state.throwKnife = false;
      }
    };

    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousedown', onMouseDown);
    canvas.addEventListener('mouseup', onMouseUp);
    window.addEventListener('mouseup', onMouseUp);

    // Prevent context menu on right-click (canvas + window level)
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // ── Touch Controls are handled by the responsive DOM overlay in HUD.ts ─────
  private _bindTouch(_canvas: HTMLElement) {
    // Touch movement (virtual joystick) and look drag are managed
    // by HUD's touch overlay layer for precision and dedicated action buttons.
  }

  /**
   * Explicitly resets all movement and action booleans to false.
   * Call when pointer lock is lost, window loses focus, or Escape/Settings is toggled
   * so that keys held down during the focus shift never get stuck.
   */
  reset() {
    this.state.forward = false;
    this.state.backward = false;
    this.state.left = false;
    this.state.right = false;
    this.state.jump = false;
    this.state.dash = false;
    this.state.slide = false;
    this.state.throwKnife = false;
    this.state.melee = false;
    this.state.togglePOV = false;
    this.state.inspect = false;
    this.state.pause = false;
    this.state.touchMoveX = 0;
    this.state.touchMoveY = 0;
  }

  /**
   * Call at the END of every frame to reset one-shot event flags.
   * lookDeltaX/Y are gone — PointerLockControls handles those.
   */
  flush() {
    this.state.togglePOV = false;
    this.state.inspect = false;
    this.state.pause = false;
  }

  destroy() { /* nothing to tear down */ }
}
