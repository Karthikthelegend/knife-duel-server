/**
 * CombatSystem — weapon, viewmodel, throwing knife, and melee slash mechanics.
 *
 * Responsibilities:
 *  1. Stylized 3D Viewmodel knife in first-person camera space:
 *     - Attached directly to the Three.js camera (bottom-right of screen)
 *     - Mouse-driven weapon sway (knife lags behind camera movement)
 *     - Procedural idle breathing sway (slow sine bob)
 *     - Movement-responsive bobbing
 *     - Quick draw animation (on match start / after throw cooldown)
 *     - Melee slash dynamic sweep animation
 *  2. Melee slash mechanic (Left-Click / M1):
 *     - 0.25s slash animation
 *     - 2.2 unit frontal raycast hit detection
 *     - Knockback impulse + hit scaling
 *  3. Throwing knife mechanic (Right-Click / M2):
 *     - Screen crosshair raycast aim
 *     - Spawns KnifeProjectile at 52 units/sec with ballistic drop & tumble
 *     - 1.0s cooldown with visual draw-back
 *  4. Knockback & Hit Counter scaling:
 *     - Tracks hit counters and scales knockback forces
 */

import * as THREE from 'three';
import { GAMEPLAY } from '../config/gameplay';
import { KnifeProjectile, createStylizedKnifeMesh, acquireKnife } from '../entities/KnifeProjectile';
import { CombatKnife } from '../entities/CombatKnife';
import { registerViewmodelGroup, SkinRegistry } from '../config/skins';

// ── Pre-allocated reusable vectors (Eliminate GC in combat loop) ────────────
const _aimTargetPoint = new THREE.Vector3();
const _spawnOrigin = new THREE.Vector3();
const _throwDir = new THREE.Vector3();
const _toOpp = new THREE.Vector3();
const _hitPos = new THREE.Vector3();
const _boxCenter = new THREE.Vector3();
const _meleeDir = new THREE.Vector3();
const _meleeImpulse = new THREE.Vector3();
import type { Player } from '../entities/Player';
import type { CameraSystem } from './camera';
import type { AudioSystem } from './audio';
import type { JuiceSystem } from './juice';
import type { InputState } from './input';
import type { HUD } from '../ui/HUD';
import type { NetSystem } from './net';

export const THROW_COOLDOWN = 1.2;

export class CombatSystem {
  private _camera: CameraSystem;
  private _scene: THREE.Scene;
  private _audio: AudioSystem;
  private _juice: JuiceSystem;
  private _hud: HUD;
  private _net?: NetSystem;

  // ── Viewmodel ─────────────────────────────────────────────────────────────
  private _viewmodelRoot: THREE.Group;
  private _targetSway = { x: 0 };

  // Viewmodel animation timers & state
  private _elapsedTime = 0;
  private _drawTimer = 0;       // counts down when playing draw animation
  private _slashTimer = 0;      // counts down when playing melee slash
  private _throwAnimTimer = 0;  // brief throw release animation (0.08s)
  public isInspecting = false;  // Infinite inspect state (Key 'F')

  // ── Cooldowns ─────────────────────────────────────────────────────────────
  private _throwCooldown = 0;
  private _lastThrowTime = 0;
  private _meleeCooldown = 0;

  // ── Knife Projectile Pool ─────────────────────────────────────────────────
  private _knifePool: KnifeProjectile[] = [];

  // Reusable raycaster for crosshair aiming & melee
  private _aimRaycaster = new THREE.Raycaster();
  private _camDir = new THREE.Vector3();
  private _camRight = new THREE.Vector3();
  private _camUp = new THREE.Vector3();

  constructor(
    camera: CameraSystem,
    scene: THREE.Scene,
    audio: AudioSystem,
    juice: JuiceSystem,
    hud: HUD,
    net?: NetSystem
  ) {
    this._camera = camera;
    this._scene = scene;
    this._audio = audio;
    this._juice = juice;
    this._hud = hud;
    this._net = net;

    // ── Setup: const viewmodel = new THREE.Group(); camera.add(viewmodel); scene.add(camera); ──
    const viewmodel = new THREE.Group();
    this._camera.camera.add(viewmodel);
    this._scene.add(this._camera.camera);

    // ── Multi-Mesh CS:GO Style Combat Knife Viewmodel ────────────────────────
    const equippedSkin = localStorage.getItem('equippedKnife') || 'Default';
    const combatKnife = new CombatKnife(equippedSkin);
    combatKnife.name = 'viewmodel_combat_knife';
    // Align knife in first-person camera: blade points up/forward, crossguard and handle angled naturally
    combatKnife.rotation.set(-Math.PI / 3, 0.15, -0.25);

    // Explicitly configure all child meshes so they never get culled or rendered invisible
    combatKnife.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.frustumCulled = false;
        child.renderOrder = 999;
        child.castShadow = false;
        child.receiveShadow = false;
        if (child.material) {
          if (Array.isArray(child.material)) {
            child.material.forEach((m) => {
              m.depthTest = true;
              m.depthWrite = true;
              m.transparent = false;
              m.opacity = 1.0;
              m.needsUpdate = true;
            });
          } else {
            child.material.depthTest = true;
            child.material.depthWrite = true;
            child.material.transparent = false;
            child.material.opacity = 1.0;
            child.material.needsUpdate = true;
          }
        }
      }
    });

    viewmodel.add(combatKnife);
    viewmodel.renderOrder = 999;

    // Register viewmodel with live skin updater
    registerViewmodelGroup(viewmodel);

    // Dedicated key and rim lights so viewmodel knife always gleams brightly
    const vmKeyLight = new THREE.PointLight(0xffffff, 2.8, 3.5);
    vmKeyLight.position.set(0.2, 0.3, 0.1);
    viewmodel.add(vmKeyLight);
    const vmRimLight = new THREE.DirectionalLight(0x93c5fd, 1.2);
    vmRimLight.position.set(-0.3, 0.2, 0.3);
    viewmodel.add(vmRimLight);

    // Set local position: viewmodel.position.set(0.4, -0.35, -0.6)
    viewmodel.position.set(0.4, -0.35, -0.6);
    viewmodel.rotation.set(0.1, -0.2, 0);

    this._viewmodelRoot = viewmodel;

    // ── Sway Logic (Execute after mouse move): ─────────────────────────────
    // targetSway.x = THREE.MathUtils.clamp(mouseMovementX * 0.002, -0.1, 0.1)
    document.addEventListener('mousemove', (e: MouseEvent) => {
      if (this._camera.isLocked) {
        this._targetSway.x = THREE.MathUtils.clamp(e.movementX * 0.002, -0.1, 0.1);
      }
    });

    // Trigger initial draw animation
    this.playDrawAnimation();
  }

  /**
   * Explicitly ensures the viewmodel weapon is instantiated, added to the camera hierarchy,
   * assigned a valid material, and set to visible in multiplayer / solo match modes.
   */
  ensureViewmodelVisible() {
    if (this._viewmodelRoot) {
      if (this._viewmodelRoot.parent !== this._camera.camera) {
        this._camera.camera.add(this._viewmodelRoot);
      }
      if (!this._scene.children.includes(this._camera.camera)) {
        this._scene.add(this._camera.camera);
      }
      this._viewmodelRoot.visible = this._camera.pov === 'first';
      let knife = this._viewmodelRoot.children.find((c): c is CombatKnife => c instanceof CombatKnife);
      if (!knife) {
        const skin = localStorage.getItem('equippedKnife') || 'Default';
        knife = new CombatKnife(skin);
        knife.name = 'viewmodel_combat_knife';
        knife.rotation.set(-Math.PI / 3, 0.15, -0.25);
        this._viewmodelRoot.add(knife);
      }
      knife.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.frustumCulled = false;
          child.renderOrder = 999;
          if (child.material) {
            if (Array.isArray(child.material)) {
              child.material.forEach((m) => { m.depthTest = true; m.needsUpdate = true; });
            } else {
              child.material.depthTest = true;
              child.material.needsUpdate = true;
            }
          }
        }
      });
      registerViewmodelGroup(this._viewmodelRoot);
    }
  }

  /**
   * Resets all weapon attack states, cooldowns, animations, and restores viewmodel visibility
   * and attachment to the camera at default idle coordinates.
   */
  resetWeaponState() {
    this._throwCooldown = 0;
    this._meleeCooldown = 0;
    this._slashTimer = 0;
    this._throwAnimTimer = 0;
    this.isInspecting = false;
    this._lastThrowTime = 0;
    this._drawTimer = 0;

    if (this._viewmodelRoot) {
      // Re-attach to camera hierarchy if detached
      if (this._viewmodelRoot.parent !== this._camera.camera) {
        this._camera.camera.add(this._viewmodelRoot);
      }
      if (!this._scene.children.includes(this._camera.camera)) {
        this._scene.add(this._camera.camera);
      }

      // Explicitly force weapon mesh and group to be visible for first-person POV
      this._viewmodelRoot.visible = this._camera.pov === 'first';

      // Snap immediately to default idle coordinates relative to camera
      this._viewmodelRoot.position.set(0.4, -0.35, -0.6);
      this._viewmodelRoot.rotation.set(0.1, -0.2, 0);
      this._targetSway.x = 0;

      let knife = this._viewmodelRoot.children.find((c): c is CombatKnife => c instanceof CombatKnife);
      if (!knife) {
        const skin = localStorage.getItem('equippedKnife') || 'Default';
        knife = new CombatKnife(skin);
        knife.name = 'viewmodel_combat_knife';
        knife.rotation.set(-Math.PI / 3, 0.15, -0.25);
        this._viewmodelRoot.add(knife);
      }
      knife.visible = true;

      knife.traverse((child) => {
        child.visible = true;
        if (child instanceof THREE.Mesh) {
          child.frustumCulled = false;
          child.renderOrder = 999;
          if (child.material) {
            if (Array.isArray(child.material)) {
              child.material.forEach((m) => {
                m.depthTest = true;
                m.depthWrite = true;
                m.transparent = false;
                m.opacity = 1.0;
                m.needsUpdate = true;
              });
            } else {
              child.material.depthTest = true;
              child.material.depthWrite = true;
              child.material.transparent = false;
              child.material.opacity = 1.0;
              child.material.needsUpdate = true;
            }
          }
        }
      });
      registerViewmodelGroup(this._viewmodelRoot);
    }

    this._camera.resetRoll();
    this.playDrawAnimation();
  }

  /** Trigger knife draw animation swooping up from bottom-right */
  playDrawAnimation() {
    this._drawTimer = GAMEPLAY.viewmodel.drawDuration;
  }

  /** Explicitly reset viewmodel and camera Z-roll on spawn and round reset */
  resetViewmodelRoll() {
    if (this._viewmodelRoot) {
      this._viewmodelRoot.rotation.z = 0;
    }
    this._camera.camera.rotation.z = 0;
    this._camera.resetRoll();
  }

  get viewmodelRoot(): THREE.Group {
    return this._viewmodelRoot;
  }

  /**
   * Main per-frame update for combat system.
   */
  update(
    dt: number,
    localPlayer: Player,
    opponent: Player,
    input: InputState,
    knives: KnifeProjectile[],
    collidables: THREE.Mesh[]
  ) {
    this._elapsedTime += dt;

    // ── Tick cooldowns ──────────────────────────────────────────────────────
    if (this._throwCooldown > 0) {
      const prevCooldown = this._throwCooldown;
      this._throwCooldown = Math.max(0, this._throwCooldown - dt);

      // Trigger draw animation right before throw cooldown ends so knife draws back into hand
      const drawDuration = GAMEPLAY.viewmodel.drawDuration;
      if (prevCooldown > drawDuration && this._throwCooldown <= drawDuration) {
        this.playDrawAnimation();
      }
    }

    if (this._meleeCooldown > 0) {
      this._meleeCooldown = Math.max(0, this._meleeCooldown - dt);
    }

    // ── Handle Combat Inputs (if alive) ─────────────────────────────────────
    if (!localPlayer.isDead) {
      if (input.slide || input.throwKnife || input.melee) {
        this.cancelInspect();
      }

      // 1. Throw Knife (Left-Click / M1 or Right-Click / M2)
      const now = performance.now();
      const throwReady = (now - this._lastThrowTime >= THROW_COOLDOWN * 1000) && this._throwCooldown <= 0;
      if (input.throwKnife && throwReady && this._slashTimer <= 0) {
        this.cancelInspect();
        this._executeThrow(localPlayer, opponent, knives, collidables);
      }

      // 2. Melee Slash (Left-Click / M1)
      if (input.melee && this._meleeCooldown <= 0 && this._throwAnimTimer <= 0) {
        this.cancelInspect();
        this._executeMelee(localPlayer, opponent);
      }

      // 3. Inspect Weapon ('F' Key)
      if (input.inspect && this._slashTimer <= 0 && this._throwAnimTimer <= 0 && this._drawTimer <= 0) {
        this.triggerInspect();
      }
    }

    // ── Viewmodel Animation & Sway ──────────────────────────────────────────
    this._updateViewmodel(dt, localPlayer);
  }

  /**
   * THROWING KNIFE MECHANIC:
   * - Raycasts from center of camera (crosshair) into 3D world.
   * - Calculates trajectory to hit that exact crosshair point.
   * - Launches knife at 52 units/sec with ballistic gravity & tumble.
   * - Puts knife on 1.2s cooldown with visual draw-back and HUD cooldown ring/bar.
   */
  private _executeThrow(
    localPlayer: Player,
    opponent: Player,
    knives: KnifeProjectile[],
    collidables: THREE.Mesh[]
  ) {
    this._lastThrowTime = performance.now();
    this._throwCooldown = THROW_COOLDOWN;
    this._throwAnimTimer = 0.08; // brief release flick
    this._hud.triggerThrowCooldown(THROW_COOLDOWN);

    const cam = this._camera.camera;
    cam.getWorldDirection(this._camDir);

    // Camera coordinate frame vectors
    this._camRight.set(1, 0, 0).applyQuaternion(cam.quaternion);
    this._camUp.set(0, 1, 0).applyQuaternion(cam.quaternion);

    // 1. Raycast from camera center (crosshair) into scene
    this._aimRaycaster.set(cam.position, this._camDir);
    this._aimRaycaster.camera = cam;
    this._aimRaycaster.far = 120;

    const targetsToTest: THREE.Object3D[] = [...collidables];
    if (!opponent.isDead) {
      opponent.mesh.traverse((obj) => {
        if (obj instanceof THREE.Mesh && !(obj instanceof THREE.Sprite)) {
          targetsToTest.push(obj);
        }
      });
    }

    const hits = this._aimRaycaster.intersectObjects(targetsToTest, true);
    let aimTargetPoint: THREE.Vector3;

    if (hits.length > 0) {
      _aimTargetPoint.copy(hits[0].point);
    } else {
      // Target point straight ahead along crosshair line of sight
      _aimTargetPoint.copy(cam.position).addScaledVector(this._camDir, 60);
    }

    // 2. Knife spawn origin (just in front of camera, slightly right & below eye)
    _spawnOrigin.copy(cam.position)
      .addScaledVector(this._camDir, 0.35)
      .addScaledVector(this._camRight, 0.16)
      .addScaledVector(this._camUp, -0.12);

    // 3. Direction vector toward crosshair target
    _throwDir.copy(_aimTargetPoint).sub(_spawnOrigin).normalize();

    // 4. Retrieve or recycle KnifeProjectile from pool with equipped skin and trail
    const equippedSkin = localStorage.getItem('equippedKnife') || 'Default';
    const equippedTrail = localStorage.getItem('equippedTrail') || 'None';
    const projectile = acquireKnife(
      _spawnOrigin,
      _throwDir,
      localPlayer,
      collidables,
      this._camera,
      equippedSkin,
      equippedTrail,
      this._net
    );

    if (!knives.includes(projectile)) {
      knives.push(projectile);
    }
    this._audio.playThrowWhoosh();

    // 5. Broadcast knife thrown to multiplayer session with skin and trail attached
    if (this._net) {
      const payload = {
        origin: { x: _spawnOrigin.x, y: _spawnOrigin.y, z: _spawnOrigin.z },
        dir: { x: _throwDir.x, y: _throwDir.y, z: _throwDir.z },
        skin: equippedSkin,
        trail: equippedTrail,
      };
      this._net.sendKnifeThrown(payload);
    }
  }

  /**
   * MELEE SLASH (KEY 'F'):
   * - 0.25s slash animation
   * - 2.2 units frontal raycast & cone check
   * - 3-tier hitbox damage & feedback
   */
  private _executeMelee(localPlayer: Player, opponent: Player) {
    this._meleeCooldown = GAMEPLAY.melee.cooldown;
    this._slashTimer = GAMEPLAY.melee.slashDuration; // 0.25s

    const cam = this._camera.camera;
    cam.getWorldDirection(this._camDir);

    const range = GAMEPLAY.melee.range; // 2.2 units
    let hitOpponent = false;
    let hitPointY = cam.position.y;

    if (!opponent.isDead) {
      // Raycast from camera origin
      this._aimRaycaster.set(cam.position, this._camDir);
      this._aimRaycaster.camera = cam;
      this._aimRaycaster.far = range + 0.3;

      const oppMeshes: THREE.Object3D[] = [];
      opponent.mesh.traverse((obj) => {
        if (obj instanceof THREE.Mesh && !(obj instanceof THREE.Sprite)) {
          oppMeshes.push(obj);
        }
      });

      const hits = this._aimRaycaster.intersectObjects(oppMeshes, true);
      const boxHit = this._aimRaycaster.ray.intersectsBox(opponent.boundingBox);

      if (hits.length > 0 && hits[0].distance <= range + 0.2) {
        hitOpponent = true;
        hitPointY = hits[0].point.y;
      } else if (boxHit) {
        opponent.boundingBox.getCenter(_boxCenter);
        if (cam.position.distanceTo(_boxCenter) <= range + 1.2) {
          hitOpponent = true;
          hitPointY = _boxCenter.y;
        }
      } else {
        // Generous frontal proximity cone check (feels great in melee action games)
        _toOpp.copy(opponent.position);
        _toOpp.y += opponent.body.height * 0.5;
        _toOpp.sub(cam.position);
        const dist = _toOpp.length();

        if (dist <= range + GAMEPLAY.physics.playerRadius) {
          _toOpp.normalize();
          const dot = this._camDir.dot(_toOpp);
          // Within 55-degree forward cone
          if (dot > 0.57) {
            hitOpponent = true;
            hitPointY = cam.position.y;
          }
        }
      }
    }

    if (hitOpponent && !opponent.isDead && opponent.health > 0) {
      const hitZone = opponent.getHitZone(hitPointY);
      _hitPos.copy(opponent.position);
      _hitPos.y += opponent.body.height * 0.6;

      // Standardize melee slash attack: 50 HP (100 on headshot)
      let damage = 50;
      if (hitZone === 'head') {
        damage = 100;
        this._audio.playHeadshot();
        this._juice.hitStop(0.08);
        this._juice.shake(0.26, 16);
        this._juice.triggerHitmarker('head');
        this._camera.fovPunch(5);
        this._juice.burst(_hitPos, 0xf59e0b, 25);
      } else if (hitZone === 'body') {
        damage = 50;
        this._audio.playBodyHit();
        this._camera.addRecoil(0.025);
        this._juice.shake(0.1, 10);
        this._juice.triggerHitmarker('body');
        this._juice.burst(_hitPos, 0xef4444, 15);
      } else {
        damage = 50;
        this._audio.playLegHit();
        this._camera.addRecoil(0.015);
        this._juice.shake(0.05, 8);
        this._juice.triggerHitmarker('leg');
        this._juice.burst(_hitPos, 0xef4444, 10);
      }

      opponent.flashRed(0.1);

      // Melee knockback with hit scaling
      _meleeDir.copy(this._camDir);
      _meleeDir.y = 0;
      if (_meleeDir.lengthSq() < 0.001) _meleeDir.set(0, 0, -1);
      _meleeDir.normalize();

      const baseKnockback = hitZone === 'head' ? GAMEPLAY.melee.knockbackBase * 1.5 : GAMEPLAY.melee.knockbackBase;
      const perHit = GAMEPLAY.melee.knockbackPerHit;
      const totalKnockback = baseKnockback + opponent.hitCounter * perHit;

      _meleeImpulse.copy(_meleeDir).multiplyScalar(totalKnockback);
      _meleeImpulse.y = totalKnockback * GAMEPLAY.melee.knockbackUpFraction;

      opponent.applyKnockback(_meleeImpulse);
      opponent.hitCounter++;
      opponent.takeDamage(damage, this._camera.camera.position);

      // Standardized network hit payload to authoritative server (Slash = 50 HP)
      if (this._net && this._net.isConnected) {
        this._net.sendPlayerHit({
          targetRole: this._net.role === 'host' ? 'guest' : 'host',
          type: 'slash',
          damage: 50,
          hitZone,
        });
      }

      this._hud.addKillFeedEntry(`⚔ Melee Slash [${hitZone.toUpperCase()}] hit! -${damage} HP`, hitZone === 'head' ? '#eab308' : '#f59e0b');
    } else {
      this._audio.play('melee_slash');
    }
  }

  /**
   * Procedural viewmodel update:
   *  - Idle breathing sway
   *  - Walking & sprinting momentum sway
   *  - Draw animation ease-in
   *  - Melee slash animation arc
   */
  private _updateViewmodel(dt: number, localPlayer: Player) {
    const isFirstPerson = this._camera.pov === 'first';

    // In third-person mode, hide viewmodel (player body shows weapon)
    this._viewmodelRoot.visible = isFirstPerson && !localPlayer.isDead;
    if (!this._viewmodelRoot.visible) return;

    let targetX = 0.4;
    let targetY = -0.35;
    let targetZ = -0.6;

    let targetRotX = 0.1;
    let targetRotY = -0.2;
    let targetRotZ = 0.0;

    // ── Sway Logic: Lerp viewmodel.rotation.y toward targetSway.x ────────
    targetRotY += this._targetSway.x;
    this._targetSway.x = THREE.MathUtils.lerp(this._targetSway.x, 0, dt * 8);

    // ── Steady-Cam: Viewmodel Y is steady at -0.35 (wobble removed) ──────

    // ── Throw Animation (Flick & Drop) ────────────────────────────────────
    if (this._throwAnimTimer > 0) {
      this._throwAnimTimer -= dt;
      targetZ -= 0.06;
      targetY -= 0.08;
      targetRotX -= 0.3;
    } else if (this._throwCooldown > 0.22) {
      targetY -= 0.35;
    }

    // ── Quick Draw Animation (0.22s ease-out swooping in) ─────────────────
    if (this._drawTimer > 0) {
      this._drawTimer -= dt;
      const p = 1 - Math.max(0, this._drawTimer / 0.22);
      const ease = 1 - Math.pow(1 - p, 3);
      targetY += THREE.MathUtils.lerp(-0.15, 0, ease);
      targetRotX += (1 - ease) * 0.4;
    }

    // ── Infinite Weapon Inspect Animation ('F' key) ────
    if (this.isInspecting) {
      this._viewmodelRoot.rotation.y += dt * 2.0; // Continuous spin
      this._viewmodelRoot.rotation.z = Math.sin(performance.now() * 0.005) * 0.2; // Slight wobble
    }

    // ── Melee Slash Animation (0.25s dynamic slash arc) ───────────────────
    if (this._slashTimer > 0) {
      this._slashTimer -= dt;
      const slashDuration = GAMEPLAY.melee.slashDuration;
      const p = 1 - Math.max(0, this._slashTimer / slashDuration);

      if (p < 0.4) {
        const windUp = p / 0.4;
        targetX += THREE.MathUtils.lerp(0, 0.08, windUp);
        targetY += THREE.MathUtils.lerp(0, 0.06, windUp);
        targetRotX += THREE.MathUtils.lerp(0, 0.4, windUp);
        targetRotY += THREE.MathUtils.lerp(0, -0.3, windUp);
      } else {
        const slashP = (p - 0.4) / 0.6;
        const slashEase = Math.sin(slashP * Math.PI * 0.5);
        targetX += THREE.MathUtils.lerp(0.08, -0.22, slashEase);
        targetY += THREE.MathUtils.lerp(0.06, -0.16, slashEase);
        targetZ += THREE.MathUtils.lerp(0, -0.1, slashEase);
        targetRotX += THREE.MathUtils.lerp(0.4, -0.5, slashEase);
        targetRotY += THREE.MathUtils.lerp(-0.3, 0.6, slashEase);
        targetRotZ += THREE.MathUtils.lerp(0, -0.8, slashEase);
      }
    }

    const lerpRate = 22 * dt;
    this._viewmodelRoot.position.x = THREE.MathUtils.lerp(this._viewmodelRoot.position.x, targetX, lerpRate);
    this._viewmodelRoot.position.y = THREE.MathUtils.lerp(this._viewmodelRoot.position.y, targetY, lerpRate);
    this._viewmodelRoot.position.z = THREE.MathUtils.lerp(this._viewmodelRoot.position.z, targetZ, lerpRate);

    if (!this.isInspecting) {
      this._viewmodelRoot.rotation.x = THREE.MathUtils.lerp(this._viewmodelRoot.rotation.x, targetRotX, lerpRate);
      this._viewmodelRoot.rotation.y = THREE.MathUtils.lerp(this._viewmodelRoot.rotation.y, targetRotY, lerpRate);
      this._viewmodelRoot.rotation.z = THREE.MathUtils.lerp(this._viewmodelRoot.rotation.z, targetRotZ, lerpRate);
    }
  }

  /** Trigger infinite weapon inspect animation ('F' key) */
  triggerInspect() {
    if (this._slashTimer > 0 || this._throwAnimTimer > 0) return;
    this.isInspecting = !this.isInspecting;
    if (this.isInspecting) {
      this._audio.play('ui_click');
    } else {
      this.cancelInspect();
    }
  }

  /** Cancel weapon inspect animation and reset to base orientation */
  cancelInspect() {
    if (this.isInspecting) {
      this.isInspecting = false;
      this._viewmodelRoot.rotation.set(0.1, -0.2, 0); // Reset to base orientation
    }
  }

  /** Remaining throw cooldown ratio (0..1) */
  get throwCooldownRatio(): number {
    return Math.max(0, this._throwCooldown / GAMEPLAY.knife.throwCooldown);
  }

  /** Remaining melee cooldown ratio (0..1) */
  get meleeCooldownRatio(): number {
    return Math.max(0, this._meleeCooldown / GAMEPLAY.melee.cooldown);
  }

  dispose() {
    this._camera.camera.remove(this._viewmodelRoot);
    this._viewmodelRoot.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry?.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material?.dispose();
        }
      }
    });
  }
}
