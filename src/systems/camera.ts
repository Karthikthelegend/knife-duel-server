/**
 * CameraSystem — wraps Three.js PointerLockControls for FPS + TPS views.
 *
 * Architecture:
 *  - PointerLockControls owns mouse-look and pointer-lock state.
 *  - We set minPolarAngle/maxPolarAngle to enforce ±85° pitch.
 *  - Camera POSITION is driven by us each frame (PLC only touches rotation).
 *  - Yaw / pitch are read back from the camera quaternion so movement code
 *    can derive a heading direction without duplicating state.
 *  - POV toggle ('V') switches between FPS and OTS third-person.
 */

import * as THREE from 'three';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import { GAMEPLAY } from '../config/gameplay';

export type POV = 'first' | 'third';

// ── Pre-allocated reusable vectors (Eliminate GC in camera loop) ────────────
const _eyePos = new THREE.Vector3();
const _lookDir = new THREE.Vector3();
const _targetQuat = new THREE.Quaternion();
const _forwardDir = new THREE.Vector3(0, 0, -1);
const _forwardHeading = new THREE.Vector3(0, 0, -1);
const _upAxis = new THREE.Vector3(0, 1, 0);
const _localOffset = new THREE.Vector3();
const _qYaw = new THREE.Quaternion();
const _idealPos = new THREE.Vector3();
const _toIdeal = new THREE.Vector3();
const _lookTarget = new THREE.Vector3();

export class CameraSystem {
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: PointerLockControls;
  pov: POV = 'first';

  // ── Target Accumulation and Lerp variables ─────────────────────────────────
  targetYaw = 0;
  targetPitch = 0;
  currentYaw = 0;
  currentPitch = 0;
  private _onMouseMove: (e: MouseEvent) => void;

  // Smoothed camera eye-height for crouch interpolation
  private _currentEyeHeight: number;
  private _basePointerSpeed: number;
  private _sensitivity: number = 1.0;

  // FPS camera decoupled position smoother
  private _fpsInitialized = false;

  // TPS camera position smoother
  private _tpsCurrent = new THREE.Vector3();
  private _tpsInitialized = false;

  // Headbob state
  private _bobPhase = 0;

  // Juice: FOV punch & recoil
  private _fovPunchOffset = 0;
  private _recoilPitch = 0;
  private _trackTargetPos = new THREE.Vector3();
  private _hasTrackTarget = false;
  private _trackTimer = 0;

  // Reusable objects (avoid per-frame allocations)
  private _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private _raycaster = new THREE.Raycaster();

  constructor(canvas: HTMLElement, aspect: number) {
    const cfg = GAMEPLAY.camera;
    this.camera = new THREE.PerspectiveCamera(cfg.fovFPS, aspect, 0.05, 500);

    // ── PointerLockControls setup ────────────────────────────────────────
    // We let PointerLockControls manage the pointer lock state and events,
    // but set pointerSpeed to 0 to prevent raw synchronous camera jitter.
    this.controls = new PointerLockControls(this.camera, canvas);
    this.controls.pointerSpeed = 0;

    this._basePointerSpeed = cfg.pointerSpeed;
    const savedSens = parseFloat(localStorage.getItem('knife_duel_sensitivity') || '1.0');
    this.setSensitivity(isNaN(savedSens) ? 1.0 : savedSens);

    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.z = 0;
    this._currentEyeHeight = cfg.eyeHeightStand;
    this.resetRoll();

    // ── MouseMove Listener: Target Accumulation & Strict Pitch Clamping ───────
    this._onMouseMove = (e: MouseEvent) => {
      if (!this.controls.isLocked) return;
      const movementX = e.movementX || (e as any).mozMovementX || (e as any).webkitMovementX || 0;
      const movementY = e.movementY || (e as any).mozMovementY || (e as any).webkitMovementY || 0;

      const mouseSensitivity = 0.0022 * this._basePointerSpeed * this._sensitivity;
      this.targetYaw -= movementX * mouseSensitivity;
      this.targetPitch -= movementY * mouseSensitivity;

      // Strict Pitch Clamping: prevent looking past straight up or straight down (±85° / ±1.48 rad)
      const maxPitch = (85 * Math.PI) / 180;
      this.targetPitch = Math.max(-maxPitch, Math.min(maxPitch, this.targetPitch));
    };
    document.addEventListener('mousemove', this._onMouseMove, { passive: true });
  }

  /** Force camera roll to exactly zero so the horizon remains level upon spawning / round reset */
  resetRoll() {
    this.camera.rotation.z = 0;
    if (this.controls.object) {
      this.controls.object.rotation.z = 0;
    }
  }

  /** Set exact camera heading yaw and pitch on spawn */
  setYawPitch(yaw: number, pitch = 0) {
    this.targetYaw = yaw;
    this.currentYaw = yaw;
    this.targetPitch = pitch;
    this.currentPitch = pitch;

    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.x = pitch;
    this.camera.rotation.y = yaw;
    this.camera.rotation.z = 0;
    this.camera.quaternion.setFromEuler(this.camera.rotation);
    this.resetRoll();
  }

  /**
   * Forcefully snap camera to exact server spawn position & rotation,
   * zeroing out smoothing history and rolling effects.
   */
  snapToSpawn(position?: THREE.Vector3, yaw = 0, pitch = 0) {
    const validPos = (position && typeof position.x === 'number' && !isNaN(position.x))
      ? position
      : new THREE.Vector3(0, 2.5, 0);

    const validYaw = typeof yaw === 'number' && !isNaN(yaw) ? yaw : 0;
    const validPitch = typeof pitch === 'number' && !isNaN(pitch) ? pitch : 0;

    this.setYawPitch(validYaw, validPitch);
    this.resetRoll();

    const cfg = GAMEPLAY.camera;
    const eyeHeight = cfg.eyeHeightStand;
    this._currentEyeHeight = eyeHeight;
    this.camera.position.set(validPos.x, validPos.y + eyeHeight, validPos.z);
    this._fpsInitialized = true;
    this._tpsCurrent.copy(this.camera.position);
    this._tpsInitialized = false;

    this._fovPunchOffset = 0;
    this._recoilPitch = 0;
    this._hasTrackTarget = false;
    this._trackTimer = 0;
  }

  setSensitivity(factor: number) {
    this._sensitivity = THREE.MathUtils.clamp(factor, 0.1, 3.0);
    try {
      localStorage.setItem('knife_duel_sensitivity', this._sensitivity.toFixed(1));
    } catch (_) {}
  }

  get sensitivity(): number {
    return this._sensitivity;
  }

  // ── Public getters ────────────────────────────────────────────────────────

  /** Horizontal yaw angle in radians — used for movement direction and character facing. */
  get yaw(): number {
    return this.currentYaw;
  }

  /** Vertical pitch angle in radians (negative = looking up). */
  get pitch(): number {
    return this.currentPitch;
  }

  /** Is the mouse cursor currently locked? */
  get isLocked(): boolean {
    return this.controls.isLocked;
  }

  /**
   * Rotate camera yaw and pitch directly (used by mobile touch drag).
   */
  rotateCamera(deltaX: number, deltaY: number) {
    const mouseSensitivity = 0.0022 * this._basePointerSpeed * this._sensitivity;
    this.targetYaw -= deltaX * mouseSensitivity;
    this.targetPitch -= deltaY * mouseSensitivity;

    const maxPitch = (85 * Math.PI) / 180;
    this.targetPitch = Math.max(-maxPitch, Math.min(maxPitch, this.targetPitch));
  }

  // ── POV toggle (Disabled: camera forced strictly to default first-person) ───

  togglePOV() {
    this.pov = 'first';
    this.camera.fov = GAMEPLAY.camera.fovFPS;
    this.camera.updateProjectionMatrix();
  }

  // ── Juice / Feel ─────────────────────────────────────────────────────────

  /** Punch FOV inward by degrees (e.g. 5°) and snap back for headshot impact */
  fovPunch(amount = 5) {
    this._fovPunchOffset = -amount;
  }

  /** Subtle upward directional recoil kick */
  addRecoil(pitchAmount = 0.025) {
    this._recoilPitch += pitchAmount;
    this.targetPitch += pitchAmount;
  }

  /** Snap camera to track a falling/defeated opponent briefly */
  trackTarget(targetPos: THREE.Vector3, duration = 0.8) {
    this._trackTargetPos.copy(targetPos);
    this._hasTrackTarget = true;
    this._trackTimer = duration;
  }

  // ── Per-frame update ──────────────────────────────────────────────────────

  /**
   * Position and orient the camera each frame.
   * Smoothly interpolates current rotation towards target rotation using a frame-independent lerp.
   * Visual Position Smoothing (Camera Decoupling): Lerps camera position towards targetPosition
   * (physics body position + eye height offset) to eliminate micro-bounces and wall resolution jitter.
   */
  update(
    playerFeet: THREE.Vector3,
    isMoving: boolean,
    isSliding: boolean,
    dt: number,
    scene: THREE.Scene
  ) {
    // ── Smooth Lerp in the Game Loop: Target Accumulation & Lerp ────────────
    if (dt > 0) {
      const smoothFactor = 15.0; // Snappy, frame-independent buttery smooth rotation
      this.currentYaw += (this.targetYaw - this.currentYaw) * Math.min(1, smoothFactor * dt);
      this.currentPitch += (this.targetPitch - this.currentPitch) * Math.min(1, smoothFactor * dt);
    }

    // Apply currentPitch strictly to camera.rotation.x, currentYaw to camera.rotation.y, and lock roll to 0
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.x = this.currentPitch;
    this.camera.rotation.y = this.currentYaw;
    this.camera.rotation.z = 0;
    this.camera.quaternion.setFromEuler(this.camera.rotation);

    // ── Slide Kinematics & Eye Height Offset ────────────────────────────
    const targetEyeHeight = isSliding ? 0.8 : (GAMEPLAY.camera.eyeHeightStand || 1.75);
    this._currentEyeHeight = THREE.MathUtils.lerp(
      this._currentEyeHeight,
      targetEyeHeight,
      dt > 0 ? Math.min(1, 18 * dt) : 1
    );

    // FOV: camera.fov = THREE.MathUtils.lerp(camera.fov, isSliding ? 85 : 75, dt * 12). Call camera.updateProjectionMatrix().
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, isSliding ? 85 : 75, dt * 12);
    if (Math.abs(this._fovPunchOffset) > 0.01) {
      this._fovPunchOffset = THREE.MathUtils.lerp(this._fovPunchOffset, 0, Math.min(1, 18 * dt));
      this.camera.fov += this._fovPunchOffset;
    }
    this.camera.updateProjectionMatrix();

    // Calculate targetPosition (physics body position + eye height offset)
    _eyePos.set(playerFeet.x, playerFeet.y + this._currentEyeHeight, playerFeet.z);

    if (this.pov === 'first') {
      this._updateFPS(_eyePos, isMoving && !isSliding, dt);
    } else {
      this._updateTPS(_eyePos, playerFeet, dt, scene);
    }

    // ── Target tracking during round-end climax ────────────────────────
    if (this._trackTimer > 0 && this._hasTrackTarget) {
      this._trackTimer -= dt;
      if (this._trackTimer <= 0) {
        this._hasTrackTarget = false;
      }
      _lookDir.copy(this._trackTargetPos).sub(this.camera.position);
      if (_lookDir.lengthSq() > 0.01) {
        _lookDir.normalize();
        _targetQuat.setFromUnitVectors(_forwardDir, _lookDir);
        this.camera.quaternion.slerp(_targetQuat, Math.min(1, 10 * dt));
      }
    }
  }

  // ── FPS (Visual Position Smoothing / Camera Decoupling) ─────────────────────

  private _updateFPS(targetPosition: THREE.Vector3, _isMoving: boolean, dt: number) {
    // Visual Position Smoothing (Camera Decoupling):
    // Do not snap the camera position instantly to raw physics position every frame.
    // Instead lerp camera towards targetPosition (physics position + eye height offset)
    // with a tuned blend factor (~0.5 per 60Hz frame / frame-independent) to absorb micro-bounces.
    if (!this._fpsInitialized || this.camera.position.distanceToSquared(targetPosition) > 25) {
      this.camera.position.copy(targetPosition);
      this._fpsInitialized = true;
    } else {
      const lerpFactor = dt > 0 ? (1.0 - Math.exp(-28 * dt)) : 0.5;
      this.camera.position.lerp(targetPosition, THREE.MathUtils.clamp(lerpFactor, 0.1, 0.85));
    }
  }

  // ── TPS (Over-the-Shoulder) ───────────────────────────────────────────────

  private _updateTPS(
    eyePos: THREE.Vector3,
    playerFeet: THREE.Vector3,
    _dt: number,
    scene: THREE.Scene
  ) {
    const cfg = GAMEPLAY.camera;
    const yaw = this.yaw;

    // Player central position (chest/eye level)
    const playerCenter = _eyePos.set(playerFeet.x, playerFeet.y + 1.2, playerFeet.z);

    // TPS offset in player-local space (right, up, back).
    _localOffset.set(cfg.tpsOffsetX, cfg.tpsOffsetY, -cfg.tpsOffsetZ);

    // Rotate offset by player yaw (horizontal facing only)
    _qYaw.setFromAxisAngle(_upAxis, yaw);
    _localOffset.applyQuaternion(_qYaw);
    _idealPos.copy(playerFeet).add(_localOffset);

    // ── Camera Collision & Wall Clipping (Continuous Raycaster from player center to ideal camera pos) ──
    _toIdeal.copy(_idealPos).sub(playerCenter);
    const targetDist = _toIdeal.length();

    if (targetDist > 0.01) {
      _toIdeal.normalize();
      this._raycaster.set(playerCenter, _toIdeal);
      this._raycaster.far = targetDist + 0.1;

      const hits = this._raycaster.intersectObjects(scene.children, true).filter(h => {
        if (!h.object || !(h.object instanceof THREE.Mesh)) return false;
        if (h.object.userData['collidable'] === false) return false;
        // Skip player humanoid / knife / viewmodel / sprites / lights
        let curr: THREE.Object3D | null = h.object;
        while (curr) {
          if (curr.name === 'localPlayer' || curr.userData['isPlayer'] || curr.type === 'Sprite') return false;
          curr = curr.parent;
        }
        return h.distance <= targetDist;
      });

      if (hits.length > 0) {
        // Immediately clamp camera in front of wall with sphere radius offset (0.25m)
        const sphereRadiusOffset = 0.25;
        const clampedDist = Math.max(0.2, hits[0].distance - sphereRadiusOffset);
        _idealPos.copy(playerCenter).addScaledVector(_toIdeal, clampedDist);
      }
    }

    // ── Smooth Camera Interpolation: THREE.Vector3.lerp() with continuous 0.1 blend factor ──
    if (!this._tpsInitialized) {
      this._tpsCurrent.copy(_idealPos);
      this.camera.position.copy(_idealPos);
      this._tpsInitialized = true;
    } else {
      this._tpsCurrent.lerp(_idealPos, 0.1);
      this.camera.position.copy(this._tpsCurrent);
    }

    // ── Continuous lookAt() update so the camera never loses the player ──
    _forwardHeading.set(0, 0, -1).applyQuaternion(_qYaw).multiplyScalar(1.5);
    _lookTarget.copy(playerCenter).add(_forwardHeading);
    this.camera.lookAt(_lookTarget);
  }

  // ── Resize ────────────────────────────────────────────────────────────────

  onResize(width: number, height: number) {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  // ── Cleanup ───────────────────────────────────────────────────────────────

  dispose() {
    if (this._onMouseMove) {
      document.removeEventListener('mousemove', this._onMouseMove);
    }
    this.controls.dispose();
  }
}
