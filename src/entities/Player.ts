/**
 * Player — high-speed 3D player controller & character model.
 *
 * Movement & Physics:
 *  - Raycast straight down from player capsule origin (length 1.1m) via PhysicsSystem
 *  - Feet firmly clamped to floor surface, no floating
 *  - Slide ('C') only allowed when grounded, locked to floor
 *  - Continuous gravity (28 * dt) when airborne
 *
 * Health & Visuals:
 *  - 10 Minecraft-Style Hearts billboard floating above opponent's head
 *  - Mesh red flash for 0.1s on damage
 *  - 3-tier hit zones (Head top 20%, Body middle 50%, Legs bottom 30%)
 */

import * as THREE from 'three';
import { GAMEPLAY } from '../config/gameplay';
import type { CameraSystem } from '../systems/camera';
import type { AudioSystem } from '../systems/audio';
import type { JuiceSystem } from '../systems/juice';
import type { InputState } from '../systems/input';
import { CombatKnife } from './CombatKnife';
import { registerLocalPlayer } from '../config/skins';

export interface PhysicsBody {
  position: THREE.Vector3;
  previousPosition: THREE.Vector3;
  velocity: THREE.Vector3;
  angularVelocity: THREE.Vector3;
  angularFactor: THREE.Vector3;
  onGround: boolean;
  radius: number;
  height: number;
}

export const BASE_SPEED = 12;
export const SLIDE_SPEED = 14;
export const NORMAL_HEIGHT = 1.6;
export const SLIDE_HEIGHT = 0.8;

export interface PlayerLookCamera {
  yaw: number;
  pitch?: number;
  pov?: string;
  togglePOV?: () => void;
}

export interface PlayerOptions {
  isLocal: boolean;
  bodyColor?: number;
}

/**
 * 3D Floating Minecraft-Style Hearts Billboard
 * Mounted 0.35m above the opponent's head, always facing camera (THREE.Sprite).
 * Classic Minecraft hearts: full red, flashing white on damage with shake, and empty dark gray.
 */
class FloatingHeartsBillboard {
  readonly sprite: THREE.Sprite;
  private _canvas: HTMLCanvasElement;
  private _ctx: CanvasRenderingContext2D;
  private _texture: THREE.CanvasTexture;
  private _damageShakeTimer = 0;
  private _damagedHearts: number[] = [];

  constructor() {
    this._canvas = document.createElement('canvas');
    this._canvas.width = 300;
    this._canvas.height = 36;
    this._ctx = this._canvas.getContext('2d')!;

    this._texture = new THREE.CanvasTexture(this._canvas);
    this._texture.minFilter = THREE.NearestFilter;
    this._texture.magFilter = THREE.NearestFilter;

    const mat = new THREE.SpriteMaterial({
      map: this._texture,
      transparent: true,
      depthTest: false, // always render in front of player head
    });
    this.sprite = new THREE.Sprite(mat);
    this.sprite.scale.set(1.4, 0.17, 1);
    this.draw(100);
  }

  update(dt: number, health: number) {
    if (this._damageShakeTimer > 0) {
      this._damageShakeTimer -= dt;
      this.draw(health, true);
    }
  }

  reset(health = 100) {
    this._damageShakeTimer = 0;
    this._damagedHearts = [];
    this.draw(health, false);
  }

  onDamage(oldHp: number, newHp: number) {
    this._damageShakeTimer = 0.25;
    const oldHearts = Math.ceil(oldHp / 10);
    const newHearts = Math.ceil(newHp / 10);
    this._damagedHearts = [];
    for (let i = newHearts + 1; i <= oldHearts; i++) {
      this._damagedHearts.push(i);
    }
    this.draw(newHp, true);
  }

  draw(health: number, isShaking = false) {
    const ctx = this._ctx;
    ctx.clearRect(0, 0, this._canvas.width, this._canvas.height);

    const heartsCount = Math.max(0, Math.min(10, Math.ceil(health / 10)));
    const startX = 14;
    const gap = 27;

    for (let i = 1; i <= 10; i++) {
      let x = startX + (i - 1) * gap;
      let y = 6;

      const isDamaged = this._damagedHearts.includes(i) && isShaking;
      if (isDamaged) {
        x += (Math.random() - 0.5) * 4;
        y += (Math.random() - 0.5) * 4;
        this._drawHeart(ctx, x, y, 'flash');
      } else if (i <= heartsCount) {
        this._drawHeart(ctx, x, y, 'full');
      } else {
        this._drawHeart(ctx, x, y, 'empty');
      }
    }

    this._texture.needsUpdate = true;
  }

  /**
   * Draw classic pixel-art Minecraft Heart
   */
  private _drawHeart(ctx: CanvasRenderingContext2D, x: number, y: number, state: 'full' | 'empty' | 'flash') {
    const p = 2.4; // pixel scaling

    // Pixel matrix 9x9 (Minecraft Heart design)
    // 0: transparent, 1: black border, 2: fill (red / dark gray / white), 3: highlight (white)
    const map = [
      [0, 1, 1, 0, 0, 0, 1, 1, 0],
      [1, 2, 2, 1, 0, 1, 2, 2, 1],
      [1, 3, 2, 2, 1, 2, 2, 2, 1],
      [1, 2, 2, 2, 2, 2, 2, 2, 1],
      [1, 2, 2, 2, 2, 2, 2, 2, 1],
      [0, 1, 2, 2, 2, 2, 2, 1, 0],
      [0, 0, 1, 2, 2, 2, 1, 0, 0],
      [0, 0, 0, 1, 2, 1, 0, 0, 0],
      [0, 0, 0, 0, 1, 0, 0, 0, 0],
    ];

    let fillColor = '#e11d48'; // classic red
    let highlightColor = '#ffffff';

    if (state === 'empty') {
      fillColor = '#27272a'; // empty dark charcoal
      highlightColor = '#3f3f46';
    } else if (state === 'flash') {
      fillColor = '#ffffff'; // flashing pure white
      highlightColor = '#ffffff';
    }

    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        const val = map[r][c];
        if (val === 0) continue;

        if (val === 1) {
          ctx.fillStyle = '#09090b'; // dark outline
        } else if (val === 2) {
          ctx.fillStyle = fillColor;
        } else if (val === 3) {
          ctx.fillStyle = highlightColor;
        }

        ctx.fillRect(Math.round(x + c * p), Math.round(y + r * p), Math.ceil(p), Math.ceil(p));
      }
    }
  }

  dispose() {
    this._texture.dispose();
    (this.sprite.material as THREE.Material).dispose();
  }
}

export class Player {
  readonly mesh: THREE.Group;
  readonly body: PhysicsBody;
  readonly boundingBox: THREE.Box3 = new THREE.Box3();
  health: number;
  readonly isLocal: boolean;
  isDead = false;

  /** Hit counter: tracks total hits received this round for knockback scaling */
  hitCounter = 0;

  // ── Procedural Humanoid Model Components ──────────────────────────────
  readonly humanoidGroup: THREE.Group;
  private _torsoMesh: THREE.Mesh;
  private _headGroup: THREE.Group;
  private _headMesh: THREE.Mesh;
  private _visorMesh: THREE.Mesh;
  private _leftShoulderPivot: THREE.Group;
  private _rightShoulderPivot: THREE.Group;
  private _leftHipPivot: THREE.Group;
  private _rightHipPivot: THREE.Group;
  private _leftLegMesh: THREE.Mesh;
  private _rightLegMesh: THREE.Mesh;
  private _leftArmMesh: THREE.Mesh;
  private _rightArmMesh: THREE.Mesh;
  readonly handKnife: CombatKnife;
  private _floatingHearts: FloatingHeartsBillboard | null = null;

  // Materials
  private _torsoMat: THREE.MeshLambertMaterial;
  private _skinMat: THREE.MeshLambertMaterial;
  private _visorMat: THREE.MeshLambertMaterial;
  private _pantsMat: THREE.MeshLambertMaterial;
  private _origBodyColor: number;

  // Red flash on damage
  private _flashRedTimer = 0;

  // Walk animation timing
  private _walkAnimTime = 0;

  // ── Arena Specific Physics ─────────────────────────────────────────────
  frictionMultiplier = 1.0;
  currentArena = 'Compound';

  // ── Exact Slide Kinematics ─────────────────────────────────────────────
  isSliding = false;
  slideTimer = 0;
  slideVelocity = new THREE.Vector3();
  onLocalDamage?: (attackerPos: THREE.Vector3) => void;

  // ── Jump ─────────────────────────────────────────────────────────────────
  private _jumpCooldown = 0;

  // ── Reusable vectors (avoid GC pressure) ─────────────────────────────────
  private _moveDir = new THREE.Vector3();
  private _targetVel = new THREE.Vector3();
  private _diffVel = new THREE.Vector3();
  private _bodyHorizVel = new THREE.Vector3();
  private _fwd = new THREE.Vector3();
  private _right = new THREE.Vector3();
  private _slideFwd = new THREE.Vector3();

  // ── Scene references ──────────────────────────────────────────────────────
  private _scene: THREE.Scene;
  private _audio: AudioSystem;
  private _juice: JuiceSystem;

  constructor(
    startPos: THREE.Vector3,
    opts: PlayerOptions,
    scene: THREE.Scene,
    audio: AudioSystem,
    juice: JuiceSystem
  ) {
    this.isLocal = opts.isLocal;
    this.health  = GAMEPLAY.player.maxHealth;
    this._scene  = scene;
    this._audio  = audio;
    this._juice  = juice;
    this._origBodyColor = opts.bodyColor ?? (opts.isLocal ? 0x2563eb : 0xdc2626);

    // ── Build root mesh & humanoid group ─────────────────────────────────
    this.mesh = new THREE.Group();
    this.humanoidGroup = new THREE.Group();
    this.mesh.add(this.humanoidGroup);

    // Tactical materials
    this._torsoMat = new THREE.MeshLambertMaterial({ color: 0x2c2f33 }); // tactical vest
    this._skinMat = new THREE.MeshLambertMaterial({ color: 0xe0ac69 });  // skin tone
    this._visorMat = new THREE.MeshLambertMaterial({ color: 0x111111 }); // visor / glasses
    this._pantsMat = new THREE.MeshLambertMaterial({ color: 0x1e293b }); // tactical pants/sleeves

    // 1. Legs (Left/Right): 0.2 x 0.75 x 0.2 parented to hip pivots
    const legGeo = new THREE.BoxGeometry(0.2, 0.75, 0.2);

    this._leftHipPivot = new THREE.Group();
    this._leftHipPivot.position.set(-0.14, 0.75, 0);
    this._leftLegMesh = new THREE.Mesh(legGeo, this._pantsMat);
    this._leftLegMesh.position.set(0, -0.375, 0);
    this._leftLegMesh.castShadow = true;
    this._leftLegMesh.receiveShadow = true;
    this._leftLegMesh.frustumCulled = true;
    this._leftHipPivot.add(this._leftLegMesh);
    this.humanoidGroup.add(this._leftHipPivot);

    this._rightHipPivot = new THREE.Group();
    this._rightHipPivot.position.set(0.14, 0.75, 0);
    this._rightLegMesh = new THREE.Mesh(legGeo, this._pantsMat);
    this._rightLegMesh.position.set(0, -0.375, 0);
    this._rightLegMesh.castShadow = true;
    this._rightLegMesh.receiveShadow = true;
    this._rightLegMesh.frustumCulled = true;
    this._rightHipPivot.add(this._rightLegMesh);
    this.humanoidGroup.add(this._rightHipPivot);

    // 2. Torso: 0.5 x 0.7 x 0.3 (Material: Tactical dark gray #2c2f33)
    const torsoGeo = new THREE.BoxGeometry(0.5, 0.7, 0.3);
    this._torsoMesh = new THREE.Mesh(torsoGeo, this._torsoMat);
    this._torsoMesh.position.set(0, 1.1, 0);
    this._torsoMesh.castShadow = true;
    this._torsoMesh.receiveShadow = true;
    this._torsoMesh.frustumCulled = true;

    // Subtle tactical belt / rig geometry
    const beltGeo = new THREE.BoxGeometry(0.52, 0.1, 0.32);
    const beltMat = new THREE.MeshLambertMaterial({ color: 0x111111 });
    const beltMesh = new THREE.Mesh(beltGeo, beltMat);
    beltMesh.position.set(0, -0.3, 0);
    beltMesh.frustumCulled = true;
    this._torsoMesh.add(beltMesh);

    // Tactical chest rig / pouch
    const rigGeo = new THREE.BoxGeometry(0.38, 0.28, 0.33);
    const rigMat = new THREE.MeshLambertMaterial({ color: 0x1e293b });
    const rigMesh = new THREE.Mesh(rigGeo, rigMat);
    rigMesh.position.set(0, 0.05, 0);
    rigMesh.frustumCulled = true;
    this._torsoMesh.add(rigMesh);

    // Team badge on tactical chest rig
    const badgeGeo = new THREE.BoxGeometry(0.22, 0.14, 0.02);
    const badgeMat = new THREE.MeshLambertMaterial({ color: this._origBodyColor });
    const badgeMesh = new THREE.Mesh(badgeGeo, badgeMat);
    badgeMesh.position.set(0, 0.05, -0.17);
    badgeMesh.frustumCulled = true;
    this._torsoMesh.add(badgeMesh);
    this.humanoidGroup.add(this._torsoMesh);

    // 3. Head: 0.3 x 0.3 x 0.3 placed exactly above torso (Material: Skin tone #e0ac69)
    this._headGroup = new THREE.Group();
    this._headGroup.position.set(0, 1.6, 0);

    const headGeo = new THREE.BoxGeometry(0.3, 0.3, 0.3);
    this._headMesh = new THREE.Mesh(headGeo, this._skinMat);
    this._headMesh.castShadow = true;
    this._headMesh.receiveShadow = true;
    this._headMesh.frustumCulled = true;
    this._headGroup.add(this._headMesh);

    // Flat dark visor mesh on front face (Material: #111111) to indicate looking direction
    const visorGeo = new THREE.BoxGeometry(0.24, 0.1, 0.04);
    this._visorMesh = new THREE.Mesh(visorGeo, this._visorMat);
    this._visorMesh.position.set(0, 0.02, -0.155);
    this._visorMesh.frustumCulled = true;
    this._headGroup.add(this._visorMesh);
    this.humanoidGroup.add(this._headGroup);

    // 4. Arms (Left/Right): 0.15 x 0.6 x 0.15 parented to shoulder pivots
    const armGeo = new THREE.BoxGeometry(0.15, 0.6, 0.15);

    this._leftShoulderPivot = new THREE.Group();
    this._leftShoulderPivot.position.set(-0.35, 1.35, 0);
    this._leftArmMesh = new THREE.Mesh(armGeo, this._pantsMat);
    this._leftArmMesh.position.set(0, -0.3, 0);
    this._leftArmMesh.castShadow = true;
    this._leftArmMesh.frustumCulled = true;
    this._leftShoulderPivot.add(this._leftArmMesh);
    this.humanoidGroup.add(this._leftShoulderPivot);

    this._rightShoulderPivot = new THREE.Group();
    this._rightShoulderPivot.position.set(0.35, 1.35, 0);
    this._rightArmMesh = new THREE.Mesh(armGeo, this._pantsMat);
    this._rightArmMesh.position.set(0, -0.3, 0);
    this._rightArmMesh.castShadow = true;
    this._rightArmMesh.frustumCulled = true;
    this._rightShoulderPivot.add(this._rightArmMesh);
    this.humanoidGroup.add(this._rightShoulderPivot);

    // CS:GO Combat knife in right hand (visible in 3rd person and on opponent)
    const initialSkin = opts.isLocal ? (localStorage.getItem('equippedKnife') || 'Default') : 'Default';
    this.handKnife = new CombatKnife(initialSkin);
    this.handKnife.scale.set(0.85, 0.85, 0.85);
    this.handKnife.position.set(0.04, -0.55, -0.12);
    this.handKnife.rotation.set(0.2, 0, -0.1);
    this.handKnife.visible = !opts.isLocal;
    this.handKnife.traverse((c) => {
      if (c instanceof THREE.Mesh) c.frustumCulled = true;
    });
    this._rightShoulderPivot.add(this.handKnife);

    if (opts.isLocal) {
      registerLocalPlayer(this);
    }

    // ── Floating Enemy Hearts Billboard (Opponent only) ─────────────────
    if (!opts.isLocal) {
      this._floatingHearts = new FloatingHeartsBillboard();
      this._floatingHearts.sprite.position.set(0, 1.75, 0);
      this._floatingHearts.sprite.frustumCulled = true;
      this.mesh.add(this._floatingHearts.sprite);
    }

    this.mesh.position.copy(startPos);

    // ── Physics body ─────────────────────────────────────────────────────
    const cfg = GAMEPLAY.physics;
    this.body = {
      position: new THREE.Vector3().copy(this.mesh.position),
      previousPosition: new THREE.Vector3().copy(this.mesh.position),
      velocity: new THREE.Vector3(0, 0, 0),
      angularVelocity: new THREE.Vector3(0, 0, 0),
      angularFactor: new THREE.Vector3(0, 1, 0),
      onGround: true,
      radius:   cfg.playerRadius,
      height:   NORMAL_HEIGHT,
    };

    // ── Hide local player meshes from camera in 1st person (prevent clipping) ──
    if (opts.isLocal) {
      this.humanoidGroup.visible = false;
    }

    scene.add(this.mesh);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // LOCAL PLAYER UPDATE
  // ═══════════════════════════════════════════════════════════════════════════

  updateLocal(
    input: InputState,
    camera: CameraSystem | PlayerLookCamera,
    dt: number
  ) {
    if (this.isDead || isNaN(dt) || dt <= 0) return;

    if (isNaN(this.body.velocity.x) || isNaN(this.body.velocity.y) || isNaN(this.body.velocity.z)) {
      this.body.velocity.set(0, 0, 0);
    }

    this._tickCooldowns(dt);
    this._updateFlashRed(dt);

    // ── Build movement direction from camera yaw ─────────────────────────
    const yaw = camera.yaw;
    this._fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    this._right.set( Math.cos(yaw), 0, -Math.sin(yaw));

    this._moveDir.set(0, 0, 0);
    if (input.forward)  this._moveDir.add(this._fwd);
    if (input.backward) this._moveDir.sub(this._fwd);
    if (input.left)     this._moveDir.sub(this._right);
    if (input.right)    this._moveDir.add(this._right);

    // Touch joystick supplement
    this._moveDir.addScaledVector(this._fwd,  -input.touchMoveY);
    this._moveDir.addScaledVector(this._right,  input.touchMoveX);

    const hasInput = this._moveDir.lengthSq() > 0.001;
    if (hasInput) this._moveDir.normalize();

    // ── Slide Kinematics (Fixed 0.6s max duration at SLIDE_SPEED) ──────
    const maxSlideDuration = GAMEPLAY.player.slideDuration;
    const maxSlideSpeed = SLIDE_SPEED;

    // ── Slide Input Listener: On 'C' keydown, IF isGrounded AND currentSpeed > 5 AND slideTimer <= 0:
    const currentSpeed = this._horizontalSpeed();
    if (input.slide && this.body.onGround && currentSpeed > 5 && this.slideTimer <= 0) {
      this.isSliding = true;
      this.slideTimer = maxSlideDuration;
      if (this._moveDir.lengthSq() > 0.001) {
        this._slideFwd.copy(this._moveDir);
      } else {
        this._slideFwd.copy(this._fwd);
      }
      this._slideFwd.y = 0;
      if (this._slideFwd.lengthSq() > 0.001) {
        this._slideFwd.normalize();
      } else {
        this._slideFwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
      }
      this.slideVelocity.copy(this._slideFwd).multiplyScalar(maxSlideSpeed);
      this.body.velocity.x = this.slideVelocity.x;
      this.body.velocity.z = this.slideVelocity.z;
      this._audio.play('slide');
      this._juice.shake(0.04, 6);
    }

    if (this.slideTimer > 0) {
      this.slideTimer -= dt;
    }

    // ── Slide Deceleration: Multiply slide velocity by (1 - 4 * dt) ──────
    if (this.isSliding) {
      const slideDecel = Math.max(0, 1 - 4 * dt);
      this.slideVelocity.multiplyScalar(slideDecel);
      this.body.velocity.x = this.slideVelocity.x;
      this.body.velocity.z = this.slideVelocity.z;

      const minSpeed = 5;
      if (this.slideVelocity.length() < minSpeed || this.slideTimer <= 0) {
        this.isSliding = false;
      }

      // Jump preservation while sliding
      if (input.jump && this.body.onGround && this._jumpCooldown <= 0) {
        this.body.velocity.y = GAMEPLAY.player.jumpForce;
        this.body.onGround = false;
        this._jumpCooldown = GAMEPLAY.player.jumpCooldown;
        this.isSliding = false; // resets camera height
        this._audio.play('jump');
        this._juice.shake(0.04, 6);
      }
    } else {
      this._handleIdle(input, hasInput, dt);
    }

    // ── Third-person humanoid & knife visibility ──────────────────────────
    const showBody = !this.isLocal || camera.pov === 'third';
    this.humanoidGroup.visible = showBody;
    this.handKnife.visible = showBody;

    // ── Face movement direction / look yaw (Lock X/Z rotation strictly to 0) ──
    this.mesh.rotation.x = 0;
    this.mesh.rotation.z = 0;
    this.humanoidGroup.rotation.x = 0;
    this.humanoidGroup.rotation.z = 0;

    // Strictly match camera look yaw & pitch
    this.mesh.rotation.y = yaw;
    this.humanoidGroup.rotation.y = 0;
    if (camera.pitch !== undefined) {
      this.setHeadPitch(camera.pitch);
    }

    // ── Walk Animation: Math.sin(time * 12) * speedMultiplier applied to shoulder and hip pivots ──
    this._updateWalkAnimation(dt);

    // ── Crouch visual: squash body mesh while sliding ─────────────────────
    const isCrouching = this.isSliding;
    const targetScaleY = isCrouching ? 0.5 : 1.0;
    this.humanoidGroup.scale.y = THREE.MathUtils.lerp(
      this.humanoidGroup.scale.y, targetScaleY, Math.min(1, 18 * dt)
    );
    this.body.height = isCrouching ? SLIDE_HEIGHT : NORMAL_HEIGHT;
    this.updateBoundingBox();
  }

  /** Instant O(1) bounding box update without hierarchical tree traversal */
  updateBoundingBox() {
    const r = this.body.radius || 0.4;
    const h = this.body.height || 1.6;
    const px = this.body.position.x;
    const py = this.body.position.y;
    const pz = this.body.position.z;
    this.boundingBox.min.set(px - r, py, pz - r);
    this.boundingBox.max.set(px + r, py + h, pz + r);
  }

  /** Update opponent / bot visual effects (floating hearts billboard & walk animation) */
  updateVisuals(dt: number) {
    this.mesh.rotation.x = 0;
    this.mesh.rotation.z = 0;
    this.humanoidGroup.rotation.x = 0;
    this.humanoidGroup.rotation.z = 0;
    this._updateFlashRed(dt);
    this._updateWalkAnimation(dt);
    this.updateBoundingBox();
    if (this._floatingHearts) {
      this._floatingHearts.update(dt, this.health);
    }
  }

  /** Natural opposite arm/leg walking stride using Math.sin(time * 15) * speed */
  private _updateWalkAnimation(dt: number) {
    if (this.isSliding) {
      // When isSliding is true, pause the leg animation and rotate the Torso forward slightly
      this._torsoMesh.rotation.x = THREE.MathUtils.lerp(this._torsoMesh.rotation.x, 0.35, Math.min(1, 15 * dt));
      this._leftHipPivot.rotation.x = THREE.MathUtils.lerp(this._leftHipPivot.rotation.x, -0.3, Math.min(1, 15 * dt));
      this._rightHipPivot.rotation.x = THREE.MathUtils.lerp(this._rightHipPivot.rotation.x, 0.5, Math.min(1, 15 * dt));
      this._leftShoulderPivot.rotation.x = THREE.MathUtils.lerp(this._leftShoulderPivot.rotation.x, 0.2, Math.min(1, 15 * dt));
      this._rightShoulderPivot.rotation.x = THREE.MathUtils.lerp(this._rightShoulderPivot.rotation.x, -0.3, Math.min(1, 15 * dt));
      return;
    }

    // Reset torso forward rotation
    this._torsoMesh.rotation.x = THREE.MathUtils.lerp(this._torsoMesh.rotation.x, 0, Math.min(1, 15 * dt));

    const speed = this._horizontalSpeed();
    const isMoving = speed > 0.4 && this.body.onGround;
    const speedFactor = isMoving ? Math.min(1.0, speed / BASE_SPEED) : 0;

    // Apply Math.sin(performance.now() * 15) * speed for clean mirrored running cycle
    const stride = Math.sin((performance.now() * 0.001) * 15) * speedFactor;
    const armSwing = stride * 0.7;
    const legSwing = stride * 0.75;

    // Opposite arm/leg walking stride
    this._leftShoulderPivot.rotation.x = THREE.MathUtils.lerp(this._leftShoulderPivot.rotation.x, armSwing, 15 * dt);
    this._rightShoulderPivot.rotation.x = THREE.MathUtils.lerp(this._rightShoulderPivot.rotation.x, -armSwing, 15 * dt);
    this._leftHipPivot.rotation.x = THREE.MathUtils.lerp(this._leftHipPivot.rotation.x, -legSwing, 15 * dt);
    this._rightHipPivot.rotation.x = THREE.MathUtils.lerp(this._rightHipPivot.rotation.x, legSwing, 15 * dt);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // IDLE & MOVEMENT HANDLER
  // ═══════════════════════════════════════════════════════════════════════════

  private _handleIdle(input: InputState, hasInput: boolean, dt: number) {
    const p = GAMEPLAY.player;

    const mult = typeof this.frictionMultiplier === 'number' && !isNaN(this.frictionMultiplier) && this.frictionMultiplier > 0
      ? this.frictionMultiplier
      : 1.0;
    const accel = this.body.onGround ? p.groundAcceleration : p.airAcceleration;
    const friction = this.body.onGround ? p.groundFriction * mult : p.airFriction;

    if (hasInput) {
      this._targetVel.copy(this._moveDir).multiplyScalar(p.moveSpeed);
      this._bodyHorizVel.set(this.body.velocity.x, 0, this.body.velocity.z);
      this._diffVel.copy(this._targetVel).sub(this._bodyHorizVel);
      const dvLen = this._diffVel.length();
      const maxDelta = accel * dt;
      if (dvLen > maxDelta) this._diffVel.normalize().multiplyScalar(maxDelta);
      this.body.velocity.x += this._diffVel.x;
      this.body.velocity.z += this._diffVel.z;
    } else {
      const xzSpeed = this._horizontalSpeed();
      const reduction = Math.min(xzSpeed, friction * dt);
      if (xzSpeed > 0.001) {
        const factor = (xzSpeed - reduction) / xzSpeed;
        this.body.velocity.x *= factor;
        this.body.velocity.z *= factor;
      }
    }

    // ── Velocity Clamping: Cap horizontal speed so running into walls doesn't accumulate velocity ──
    const maxSpeed = p.moveSpeed;
    const curSpeed = this._horizontalSpeed();
    if (curSpeed > maxSpeed) {
      const scale = maxSpeed / curSpeed;
      this.body.velocity.x *= scale;
      this.body.velocity.z *= scale;
    }

    if (isNaN(this.body.velocity.x) || isNaN(this.body.velocity.z)) {
      this.body.velocity.x = 0;
      this.body.velocity.z = 0;
    }

    // Jump
    this._tryJump(input);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // JUMP
  // ═══════════════════════════════════════════════════════════════════════════

  private _tryJump(input: InputState) {
    if (input.jump && this.body.onGround && this._jumpCooldown <= 0) {
      this.body.velocity.y = GAMEPLAY.player.jumpForce;
      this.body.onGround   = false;
      this._jumpCooldown   = GAMEPLAY.player.jumpCooldown;
      this._audio.play('jump');
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // DAMAGE / KNOCKBACK / RESPAWN
  // ═══════════════════════════════════════════════════════════════════════════

  applyKnockback(impulse: THREE.Vector3) {
    this.body.velocity.add(impulse);
    if (impulse.y > 1) {
      this.body.onGround = false;
    }
  }

  /** Flash mesh bright red for 0.1s on damage */
  flashRed(duration = 0.1) {
    this._flashRedTimer = duration;
    this._torsoMat.color.setHex(0xff0000);
    this._skinMat.color.setHex(0xff2222);
    this._pantsMat.color.setHex(0xaa0000);
  }

  private _updateFlashRed(dt: number) {
    if (this._flashRedTimer > 0) {
      this._flashRedTimer -= dt;
      if (this._flashRedTimer <= 0) {
        this._torsoMat.color.setHex(0x2c2f33);
        this._skinMat.color.setHex(0xe0ac69);
        this._pantsMat.color.setHex(0x1e293b);
      }
    }
  }

  takeDamage(amount: number, attackerPos?: THREE.Vector3): boolean {
    if (this.isDead || this.health <= 0) return false;

    const oldHp = this.health;
    this.health = Math.max(0, this.health - amount);

    // Update floating enemy hearts billboard
    if (this._floatingHearts) {
      this._floatingHearts.onDamage(oldHp, this.health);
    }

    // Flash mesh red
    this.flashRed(0.1);

    if (this.isLocal) {
      this._juice.flash('#ff0000', 0.45, 4);
      this._juice.shake(0.1, 10);
      if (attackerPos && this.onLocalDamage) {
        this.onLocalDamage(attackerPos);
      }
    }

    if (this.health <= 0) {
      this.isDead = true;
      this.mesh.visible = false;
      return true;
    }
    return false;
  }

  /**
   * 3-Tier Hitbox detection:
   * HEAD (Top 20%): relY >= 0.80 -> Instant kill (100 HP / 10 hearts)
   * BODY (Middle 50%): 0.30 <= relY < 0.80 -> 40 HP (4 hearts)
   * LEGS (Bottom 30%): relY < 0.30 -> 20 HP (2 hearts)
   */
  getHitZone(hitPointY: number): 'head' | 'body' | 'leg' {
    const feetY = this.body.position.y;
    const totalHeight = this.body.height || 1.8;
    const relY = (hitPointY - feetY) / totalHeight;

    if (relY >= 0.80) {
      return 'head';
    } else if (relY >= 0.30) {
      return 'body';
    } else {
      return 'leg';
    }
  }

  /**
   * Smoothly interpolate visual mesh position between previous and current physics state.
   * alpha is the time accumulator remainder in [0, 1].
   */
  interpolateVisuals(alpha: number) {
    const a = Math.min(1, Math.max(0, alpha));
    this.mesh.position.lerpVectors(this.body.previousPosition, this.body.position, a);
  }

  respawn(position: THREE.Vector3, initialYaw = 0) {
    this.health     = GAMEPLAY.player.maxHealth;
    this.hitCounter = 0;
    this.isDead     = false;
    this.mesh.visible = true;

    // Reset red flash effects
    this._flashRedTimer = 0;
    this._torsoMat.color.setHex(0x2c2f33);
    this._skinMat.color.setHex(0xe0ac69);
    this._pantsMat.color.setHex(0x1e293b);

    // Forcefully snap the player's physical body to the exact server-designated spawn coordinates
    this.body.position.copy(position);
    this.body.previousPosition.copy(position);
    this.mesh.position.copy(position);

    // Completely zero out all physics velocity and angular momentum
    this.body.velocity.set(0, 0, 0);
    this.body.angularVelocity.set(0, 0, 0);
    this.body.onGround = true;
    this.isSliding  = false;
    this.slideTimer = 0;
    this.slideVelocity.set(0, 0, 0);

    // Strict rotation reset (Lock X and Z to 0)
    this.mesh.rotation.set(0, initialYaw, 0);
    this.humanoidGroup.rotation.set(0, 0, 0);
    if (this._headGroup) this._headGroup.rotation.set(0, 0, 0);
    this.humanoidGroup.scale.set(1, 1, 1);
    this.body.height = NORMAL_HEIGHT;

    // Reset torso & limb rotations
    this._torsoMesh.rotation.set(0, 0, 0);
    this._leftShoulderPivot.rotation.set(0, 0, 0);
    this._rightShoulderPivot.rotation.set(0, 0, 0);
    this._leftHipPivot.rotation.set(0, 0, 0);
    this._rightHipPivot.rotation.set(0, 0, 0);

    // Immediately update bounding box
    this.updateBoundingBox();

    if (this._floatingHearts) {
      this._floatingHearts.reset(this.health);
    }
  }

  setHeadPitch(pitch: number) {
    if (this._headGroup && typeof pitch === 'number' && !isNaN(pitch)) {
      this._headGroup.rotation.x = THREE.MathUtils.clamp(pitch, -Math.PI / 2.5, Math.PI / 2.5);
    }
  }

  setVisible(visible: boolean) {
    this.mesh.visible = visible;
    if (this._floatingHearts) {
      this._floatingHearts.sprite.visible = visible;
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // HELPERS
  // ═══════════════════════════════════════════════════════════════════════════

  private _tickCooldowns(dt: number) {
    this._jumpCooldown = Math.max(0, this._jumpCooldown - dt);
  }

  private _horizontalSpeed(): number {
    return Math.sqrt(this.body.velocity.x ** 2 + this.body.velocity.z ** 2);
  }

  get position(): THREE.Vector3 { return this.body.position; }
  get isMoving(): boolean { return this._horizontalSpeed() > 0.5; }
  get slideCooldownRatio(): number { return Math.max(0, this.slideTimer / 0.6); }

  dispose() {
    this._scene.remove(this.mesh);
    (this._torsoMesh.geometry as THREE.BufferGeometry).dispose();
    (this._headMesh.geometry as THREE.BufferGeometry).dispose();
    (this._visorMesh.geometry as THREE.BufferGeometry).dispose();
    (this._leftArmMesh.geometry as THREE.BufferGeometry).dispose();
    (this._rightArmMesh.geometry as THREE.BufferGeometry).dispose();
    (this._leftLegMesh.geometry as THREE.BufferGeometry).dispose();
    (this._rightLegMesh.geometry as THREE.BufferGeometry).dispose();
    this.handKnife.traverse((child) => {
      if (child instanceof THREE.Mesh) child.geometry?.dispose();
    });
    this._floatingHearts?.dispose();
  }
}
