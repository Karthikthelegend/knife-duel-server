/**
 * Bot — High-speed AI bot duelist inspired by Deadshot.io and Roblox Knife Duel.
 *
 * Core Features:
 * 1. Symmetrical Input Interface:
 *    - Uses the exact same input interface as a human player (InputState & PlayerLookCamera).
 *    - Drives Player.updateLocal() with identical movement physics, slide crouch scaling (50%),
 *      slide boost (+40%), jump force, air control, and ground friction.
 * 2. Movement Behavior:
 *    - Stalks the player while maintaining a safe distance from arena edges (downward probe raycasting).
 *    - Unpredictably uses 'C' slide (crouch duck) and jumps / slide-hops to dodge incoming knives.
 * 3. Combat Logic:
 *    - Predicts player trajectory when throwing knives, factoring in projectile travel time (52 u/s)
 *      and gravity drop (-14 u/s²).
 *    - Humanized Imperfection:
 *      * 180ms–270ms reaction delay before reacting to player actions.
 *      * Inaccuracy offset (±2.5° of randomized aim error with smooth wander).
 *      * 15% chance to mistime a throw or dash into empty space.
 * 4. Adaptive Difficulty:
 *    - Scales reaction speed and flanking/dodging intelligence with the player's win streak.
 * 5. Zero-Allocation AI Loop:
 *    - Pre-allocated snapshot buffer and reusable scratch vectors eliminate all GC pauses.
 */

import * as THREE from 'three';
import { GAMEPLAY } from '../config/gameplay';
import type { Player, PlayerLookCamera } from './Player';
import type { AudioSystem } from '../systems/audio';
import type { JuiceSystem } from '../systems/juice';
import { KnifeProjectile, acquireKnife } from './KnifeProjectile';
import type { InputState } from '../systems/input';

/** Curated pool of authentic competitive gamertags for bot opponents */
const BOT_NAMES = [
  'ShadowBlade',
  'ViperX',
  'Phantom7',
  'GhostSniper',
  'FrostByte',
  'ApexHunter',
  'SilentEdge',
  'NovaStrike',
  'CobraKai',
  'DeadshotPro',
  'NightRaven',
  'SpectreX',
  'CyberSamurai',
  'HyperDash',
  'BlazeRider',
  'Kunoichi99',
];

interface PlayerSnapshot {
  time: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  onGround: boolean;
  isSliding: boolean;
}

interface IncomingKnifeThreat {
  knife: KnifeProjectile;
  detectedTime: number;
  reactionTime: number;
  reacted: boolean;
}

// ── Reusable Scratch Vectors & Constants (Zero-Allocation AI Loop) ──────────
const _botSpawnOrigin = new THREE.Vector3();
const _toTarget = new THREE.Vector3();
const _entryWaypoint = new THREE.Vector3();
const _exitWaypoint = new THREE.Vector3();
const _desiredMove = new THREE.Vector3();
const _strafeVec = new THREE.Vector3();
const _leftProbe = new THREE.Vector3();
const _rightProbe = new THREE.Vector3();
const _inwardProbe = new THREE.Vector3();
const _probePos = new THREE.Vector3();
const _toBot = new THREE.Vector3();
const _knifeDir = new THREE.Vector3();
const _closestPoint = new THREE.Vector3();
const _lateral = new THREE.Vector3();
const _yUpAxis = new THREE.Vector3(0, 1, 0);
const _botEye = new THREE.Vector3();
const _targetPos = new THREE.Vector3();
const _targetVel = new THREE.Vector3();
const _predictedPos = new THREE.Vector3();
const _aimPoint = new THREE.Vector3();
const _throwDirVec = new THREE.Vector3();
const _meleeToTarget = new THREE.Vector3();
const _meleeImpulse = new THREE.Vector3();
const _fwdVec = new THREE.Vector3();
const _rightVec = new THREE.Vector3();

export class Bot {
  readonly player: Player;
  readonly name: string;

  /** Symmetrical input interface — identical to human InputSystem.state */
  readonly input: InputState;

  /** Simulated look camera orientation — identical to CameraSystem */
  readonly look: { yaw: number; pitch: number; pov?: string; togglePOV?: () => void };

  // External references
  private _scene: THREE.Scene;
  private _audio: AudioSystem;
  private _juice: JuiceSystem | null;
  private _collidableMeshes: THREE.Mesh[] = [];

  // ── Difficulty & Adaptation ───────────────────────────────────────────────
  private _winStreak = 0;
  private _baseReactionDelay = 0.225; // 225ms baseline (180ms - 270ms range)
  private _aimErrorDeg = 2.5;         // ±2.5 degrees randomized aim error
  private _mistimeChance = 0.15;       // 15% chance to mistime throw or dash

  // ── Reaction Delay Buffer (Zero-Allocation Pool) ───────────────────────────
  private _snapshotHistory: PlayerSnapshot[] = [];
  private _snapshotPool: PlayerSnapshot[] = [];
  private _historyMaxAge = 1.0; // keep up to 1s history

  // ── Combat Timers ─────────────────────────────────────────────────────────
  private _throwCooldown = 0;
  private _meleeCooldown = 0;
  private _strafeTimer = 0;
  private _strafeDir = 1; // 1 = right, -1 = left
  private _jumpTimer = 0;
  private _slideActionTimer = 0;
  private _lastThrowAttemptTime = 0;

  // ── Knife Threat Tracking ─────────────────────────────────────────────────
  private _trackedThreats: IncomingKnifeThreat[] = [];

  // ── Aim wandering & smoothing ─────────────────────────────────────────────
  private _currentLookDir = new THREE.Vector3(0, 0, -1);
  private _targetLookDir = new THREE.Vector3(0, 0, -1);
  private _aimWanderTimer = 0;
  private _aimErrorOffset = new THREE.Vector2(0, 0);

  // ── Edge Avoidance Raycasters ─────────────────────────────────────────────
  private _edgeRaycaster = new THREE.Raycaster();
  private _downDir = new THREE.Vector3(0, -1, 0);
  private _edgeHits: THREE.Intersection[] = [];

  constructor(
    player: Player,
    scene: THREE.Scene,
    audio: AudioSystem,
    juice?: JuiceSystem,
    collidables?: { mesh: THREE.Mesh; isStatic?: boolean }[],
    winStreak = 0
  ) {
    this.player = player;
    this._scene = scene;
    this._audio = audio;
    this._juice = juice ?? null;

    if (collidables) {
      this._collidableMeshes = collidables.map((c) => c.mesh);
    }

    // Pick random authentic competitive gamertag
    this.name = BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)];

    // Initialize human input interface
    this.input = {
      forward: false,
      backward: false,
      left: false,
      right: false,
      jump: false,
      dash: false,
      slide: false,
      throwKnife: false,
      melee: false,
      inspect: false,
      togglePOV: false,
      pause: false,
      touchMoveX: 0,
      touchMoveY: 0,
    };

    // Initialize look orientation
    this.look = {
      yaw: 0,
      pitch: 0,
    };

    // Pre-allocate 32 snapshots in pool
    for (let i = 0; i < 32; i++) {
      this._snapshotPool.push({
        time: 0,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        onGround: true,
        isSliding: false,
      });
    }

    this.setDifficulty(winStreak);
  }

  setDifficulty(winStreak: number) {
    this._winStreak = winStreak;
    // Scale baseline reaction delay: 0 streak = 260ms, 5+ streak = 185ms
    this._baseReactionDelay = THREE.MathUtils.clamp(0.26 - winStreak * 0.015, 0.18, 0.27);
    // Aim inaccuracy: 0 streak = +/- 2.5 deg, 5+ streak = +/- 1.0 deg
    this._aimErrorDeg = THREE.MathUtils.clamp(2.5 - winStreak * 0.3, 0.9, 2.5);
    // Mistime probability: 0 streak = 15%, 5+ streak = 4%
    this._mistimeChance = THREE.MathUtils.clamp(0.15 - winStreak * 0.022, 0.04, 0.15);
  }

  reset(spawnPosition: THREE.Vector3) {
    this._throwCooldown = 0;
    this._meleeCooldown = 0;
    this._strafeTimer = 0;
    this._jumpTimer = 0;
    this._slideActionTimer = 0;
    this._lastThrowAttemptTime = 0;
    this._trackedThreats.length = 0;
    this._currentLookDir.set(0, 0, -1);
    this._targetLookDir.set(0, 0, -1);

    // Recycle all snapshots to pool
    while (this._snapshotHistory.length > 0) {
      this._snapshotPool.push(this._snapshotHistory.pop()!);
    }

    this._resetInputs();
  }

  private _obtainSnapshot(): PlayerSnapshot {
    return this._snapshotPool.pop() || {
      time: 0,
      position: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      onGround: true,
      isSliding: false,
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // MAIN UPDATE LOOP
  // ═══════════════════════════════════════════════════════════════════════════

  update(
    dt: number,
    opponent: Player,
    knives: KnifeProjectile[],
    collidables?: THREE.Mesh[]
  ) {
    if (this.player.isDead) {
      this._resetInputs();
      return;
    }

    if (collidables && collidables.length > 0) {
      this._collidableMeshes = collidables;
    }

    const nowSec = performance.now() * 0.001;

    // ── 1. Tick Cooldowns ───────────────────────────────────────────────────
    this._throwCooldown = Math.max(0, this._throwCooldown - dt);
    this._meleeCooldown = Math.max(0, this._meleeCooldown - dt);
    this._strafeTimer -= dt;
    this._jumpTimer -= dt;
    this._slideActionTimer -= dt;

    // ── 2. Update Perception History Buffer (Humanized Reaction Delay) ──────
    const snap = this._obtainSnapshot();
    snap.time = nowSec;
    snap.position.copy(opponent.body.position);
    snap.velocity.copy(opponent.body.velocity);
    snap.onGround = opponent.body.onGround;
    snap.isSliding = opponent.isSliding;
    this._snapshotHistory.push(snap);

    // Prune old snapshots back to pool
    const cutoff = nowSec - this._historyMaxAge;
    while (this._snapshotHistory.length > 1 && this._snapshotHistory[0].time < cutoff) {
      this._snapshotPool.push(this._snapshotHistory.shift()!);
    }

    // Retrieve delayed snapshot reflecting 180ms-270ms human reaction time
    const reactionDelay = this._baseReactionDelay + (Math.sin(nowSec * 3.5) * 0.02);
    const delayedTargetTime = nowSec - reactionDelay;
    const perceivedPlayer = this._getDelayedPlayerSnapshot(delayedTargetTime, opponent);

    // ── 3. Reset One-Shot Inputs ────────────────────────────────────
    this._resetInputs();

    // ── 4. Evaluate Knife Threats & Execute Dodges ('C' Slide & Jumps) ──────
    const isDodging = this._handleIncomingKnifeEvasions(nowSec, knives);

    // ── 5. Stalking Movement & Edge Avoidance ───────────────────────────────
    if (!isDodging) {
      this._handleStalkingMovement(dt, perceivedPlayer);
    }

    // ── 6. Aim Tracking & Ballistic Trajectory Prediction ───────────────────
    this._handleAimAndLook(dt, perceivedPlayer);

    // ── 7. Combat Execution (Throw Knife & Melee) ───────────────────────────
    this._handleCombatActions(nowSec, opponent, knives);

    // ── 8. Drive Player.updateLocal() using identical input interface ───────
    this.player.updateLocal(this.input, this.look, dt);
    this.player.updateVisuals(dt);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // MOVEMENT BEHAVIOR: STALKING & EDGE AVOIDANCE
  // ═══════════════════════════════════════════════════════════════════════════

  private _handleStalkingMovement(dt: number, perceivedPlayer: PlayerSnapshot) {
    const botPos = this.player.position;
    const oppPos = perceivedPlayer.position;

    // ── Split Arena Gap & Waypoint Navigation ──────────────────────────────
    const botOnLeft = botPos.x < -2.2;
    const botOnRight = botPos.x > 2.2;
    const oppOnLeft = oppPos.x < -2.2;
    const oppOnRight = oppPos.x > 2.2;
    const isAcrossGap = (botOnLeft && oppOnRight) || (botOnRight && oppOnLeft);
    const isOnBridge = Math.abs(botPos.x) <= 2.2 && (Math.abs(botPos.z - (-5.0)) <= 2.0 || Math.abs(botPos.z - 5.0) <= 2.0);

    if (isAcrossGap) {
      // Pick nearest bridge: North (z = -5.0) or South (z = 5.0)
      const bridgeZ = Math.abs(botPos.z - (-5.0)) <= Math.abs(botPos.z - 5.0) ? -5.0 : 5.0;
      const entryX = botOnLeft ? -3.5 : 3.5;
      const exitX = botOnLeft ? 3.5 : -3.5;
      _entryWaypoint.set(entryX, 0, bridgeZ);
      _exitWaypoint.set(exitX, 0, bridgeZ);

      const distToEntry = Math.hypot(botPos.x - entryX, botPos.z - bridgeZ);

      if (distToEntry > 1.2 && !isOnBridge) {
        // Step 1: Head toward nearest bridge entrance waypoint
        _toTarget.copy(_entryWaypoint).sub(botPos);
      } else {
        // Step 2: Head across catwalk bridge toward opposite side waypoint
        _toTarget.copy(_exitWaypoint).sub(botPos);
      }
    } else if (isOnBridge) {
      // Crossing bridge: drive straight toward player's side
      const targetX = oppPos.x > botPos.x ? 4.0 : -4.0;
      const bridgeZ = Math.abs(botPos.z - (-5.0)) <= Math.abs(botPos.z - 5.0) ? -5.0 : 5.0;
      _toTarget.set(targetX - botPos.x, 0, bridgeZ - botPos.z);
    } else {
      _toTarget.copy(oppPos).sub(botPos);
    }

    _toTarget.y = 0;
    const distToPlayer = Math.hypot(oppPos.x - botPos.x, oppPos.z - botPos.z);

    if (_toTarget.lengthSq() > 0.001) {
      _toTarget.normalize();
    } else {
      _toTarget.set(0, 0, -1);
    }

    _desiredMove.set(0, 0, 0);

    if (isAcrossGap || isOnBridge) {
      // Direct navigation along bridge axis (avoid circle-strafing off the catwalk)
      _desiredMove.copy(_toTarget);

      // Slide across bridge if aligned
      if (this.player.body.onGround && this.player.slideCooldownRatio <= 0 && Math.random() < 0.03) {
        if (this._isGroundSafeInDirection(_desiredMove, 3.5)) {
          this.input.slide = true;
        }
      }
    } else {
      // Perpendicular vector for strafing
      _strafeVec.set(-_toTarget.z, 0, _toTarget.x);

      // Periodically switch strafe direction
      if (this._strafeTimer <= 0) {
        this._strafeTimer = THREE.MathUtils.randFloat(1.2, 2.4);
        this._strafeDir = Math.random() < 0.5 ? 1 : -1;
      }

      // Ideal dueling distance: 5.5m to 10.5m
      const minDuelingDist = 5.5;
      const maxDuelingDist = 10.5;

      if (distToPlayer > maxDuelingDist) {
        // Advance forward with flanking strafe
        _desiredMove.addScaledVector(_toTarget, 1.0);
        _desiredMove.addScaledVector(_strafeVec, this._strafeDir * 0.45);

        // Trigger 'C' slide forward when safe to close distance rapidly
        if (this.player.body.onGround && this.player.slideCooldownRatio <= 0 && distToPlayer > 12) {
          if (this._isGroundSafeInDirection(_desiredMove, 4.5)) {
            this.input.slide = true;
          }
        }
      } else if (distToPlayer < minDuelingDist) {
        // Backpedal and strafe away from player to maintain knife spacing
        _desiredMove.addScaledVector(_toTarget, -0.85);
        _desiredMove.addScaledVector(_strafeVec, this._strafeDir * 0.6);
      } else {
        // Dynamic circle-strafing in mid-range
        _desiredMove.addScaledVector(_strafeVec, this._strafeDir * 0.95);
        // Subtle weave forward/backward
        const weave = Math.sin(performance.now() * 0.002);
        _desiredMove.addScaledVector(_toTarget, weave * 0.3);

        // Occasional slide-hop repositioning at high win streaks
        if (this._winStreak >= 2 && this.player.body.onGround && Math.random() < 0.02) {
          if (this._isGroundSafeInDirection(_desiredMove, 4.0)) {
            this.input.slide = true;
            this._slideActionTimer = 0.25;
          }
        }
      }
    }

    // If currently sliding and slide-hop timer ready, execute jump during slide!
    if (this.player.isSliding && this._slideActionTimer <= 0 && Math.random() < 0.35) {
      this.input.jump = true;
      this._slideActionTimer = 99; // one-shot
    }

    // ── Edge Avoidance & Arena Perimeter Safety ────────────────────────────
    const safeMove = this._enforceEdgeSafety(_desiredMove);

    // Convert world-space desired direction into camera-relative inputs
    this._applyMoveVectorToInputs(safeMove);
  }

  /**
   * Probes downward in front of the bot to ensure the bot stays safely
   * on the platform and never walks, slides, or falls off into the abyss.
   */
  private _enforceEdgeSafety(candidateMove: THREE.Vector3): THREE.Vector3 {
    if (candidateMove.lengthSq() < 0.001) return candidateMove;
    candidateMove.normalize();

    const botPos = this.player.position;

    // 1. Probe 1.8m ahead in candidate direction
    const isSafeAhead = this._isGroundSafeInDirection(candidateMove, 1.8);

    if (isSafeAhead) {
      return candidateMove;
    }

    // Edge detected! Reject candidate move and probe alternative angles
    _leftProbe.set(-candidateMove.z, 0, candidateMove.x);
    _rightProbe.set(candidateMove.z, 0, -candidateMove.x);
    _inwardProbe.set(-botPos.x, 0, -botPos.z).normalize();

    if (this._isGroundSafeInDirection(_leftProbe, 1.5)) {
      return _leftProbe;
    } else if (this._isGroundSafeInDirection(_rightProbe, 1.5)) {
      return _rightProbe;
    } else {
      return _inwardProbe;
    }
  }

  /** Downward raycast probe to test if floor exists ahead */
  private _isGroundSafeInDirection(dir: THREE.Vector3, distance: number): boolean {
    if (this._collidableMeshes.length === 0) return true;

    _probePos.copy(this.player.position).addScaledVector(dir, distance);
    _probePos.y += 1.0;

    this._edgeRaycaster.set(_probePos, this._downDir);
    this._edgeRaycaster.far = 1.6;

    this._edgeHits.length = 0;
    this._edgeRaycaster.intersectObjects(this._collidableMeshes, false, this._edgeHits);
    if (this._edgeHits.length === 0) return false;

    // Must hit solid surface above void line (y >= -0.3)
    return this._edgeHits[0].point.y >= -0.3;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // DODGE INCOMING KNIFE THROWS ('C' SLIDE & UNPREDICTABLE JUMPS)
  // ═══════════════════════════════════════════════════════════════════════════

  private _handleIncomingKnifeEvasions(nowSec: number, knives: KnifeProjectile[]): boolean {
    const botPos = this.player.position;

    // Scan for active knives from opponent traveling toward bot
    for (const knife of knives) {
      if (knife.done || knife.owner === this.player) continue;

      const knifePos = knife.mesh.position;
      const knifeVel = knife.velocity;
      if (!knifeVel || knifeVel.lengthSq() < 1) continue;

      _toBot.copy(botPos).sub(knifePos);
      const dist = _toBot.length();

      // Threat detection range: within 22 units
      if (dist > 22 || dist < 0.5) continue;

      _knifeDir.copy(knifeVel).normalize();

      // Check if knife is traveling toward the bot
      const dot = _knifeDir.dot(_toBot) / dist;
      if (dot < 0.6) continue;

      // Predict closest point of approach
      const proj = _toBot.dot(_knifeDir);
      _closestPoint.copy(knifePos).addScaledVector(_knifeDir, proj);
      const missDist = _closestPoint.distanceTo(botPos);

      // If trajectory passes within 1.8m of bot, it's a threat!
      if (missDist < 1.8) {
        let threat = this._trackedThreats.find((t) => t.knife === knife);
        if (!threat) {
          // Add humanized reaction delay (180ms - 270ms) before responding
          const delay = THREE.MathUtils.randFloat(0.18, 0.27) * (1.0 - Math.min(0.35, this._winStreak * 0.07));
          threat = {
            knife,
            detectedTime: nowSec,
            reactionTime: nowSec + delay,
            reacted: false,
          };
          this._trackedThreats.push(threat);
        }

        // Check if reaction delay has elapsed
        if (nowSec >= threat.reactionTime && !threat.reacted) {
          threat.reacted = true;
          this._executeDodgeManeuver(_knifeDir);
          return true;
        }
      }
    }

    // Clean up finished threats
    this._trackedThreats = this._trackedThreats.filter((t) => !t.knife.done);

    return false;
  }

  private _executeDodgeManeuver(knifeDir: THREE.Vector3) {
    // 15% chance to mistime dodge or dash into empty space
    const isMistimed = Math.random() < this._mistimeChance;

    // Lateral dodge direction perpendicular to knife trajectory
    _lateral.set(-knifeDir.z, 0, knifeDir.x);
    if (Math.random() < 0.5) _lateral.negate();

    if (isMistimed) {
      // Misjudged evasion angle (dash perpendicular into empty space)
      _lateral.applyAxisAngle(_yUpAxis, THREE.MathUtils.degToRad(75));
    }

    const safeDodge = this._enforceEdgeSafety(_lateral);
    this._applyMoveVectorToInputs(safeDodge);

    // Roll dodge action:
    // 50% = Deadshot 'C' Slide (crouch profile, -50% height, +40% speed boost)
    // 30% = Jump (Space)
    // 20% = Dash (Shift)
    const roll = Math.random();

    if (roll < 0.50 && this.player.body.onGround && this.player.slideCooldownRatio <= 0) {
      // 'C' SLIDE: Instantly shrink collider/camera height by 50% to duck under knives!
      this.input.slide = true;

      // 40% chance during slide to perform a Deadshot slide-hop!
      if (Math.random() < 0.40) {
        setTimeout(() => {
          if (this.player.isSliding) {
            this.input.jump = true;
          }
        }, 180);
      }
    } else if (roll < 0.80 && this.player.body.onGround) {
      // UNPREDICTABLE JUMP: Leap over low throws
      this.input.jump = true;
    } else if (this.player.body.onGround) {
      // SLIDE: Rapid evasive duck & slide
      this.input.slide = true;
    } else {
      this.input.jump = true;
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // COMBAT LOGIC: BALLISTIC TRAJECTORY PREDICTION & HUMANIZED IMPERFECTION
  // ═══════════════════════════════════════════════════════════════════════════

  private _handleAimAndLook(dt: number, perceivedPlayer: PlayerSnapshot) {
    _botEye.copy(this.player.position);
    _botEye.y += 1.45;
    _targetPos.copy(perceivedPlayer.position);
    _targetVel.copy(perceivedPlayer.velocity);

    // ── 1. Trajectory Prediction factoring in Speed (52 u/s) & Gravity (-14 u/s²)
    const throwSpeed = GAMEPLAY.knife.throwSpeed;       // 52 units/sec
    const gravity = GAMEPLAY.knife.ballisticGravity;    // -14 units/sec²

    const directDist = _botEye.distanceTo(_targetPos);
    const estTime = directDist / throwSpeed;

    // Predict future target position based on delayed perceived velocity
    _predictedPos.copy(_targetPos).addScaledVector(_targetVel, estTime);

    // Clamp Y position if target is on ground so prediction doesn't go below floor
    if (perceivedPlayer.onGround) {
      _predictedPos.y = Math.max(0, _predictedPos.y);
    }

    // Refined travel time
    const refinedDist = _botEye.distanceTo(_predictedPos);
    const flightTime = refinedDist / throwSpeed;

    // Ballistic drop compensation:
    // Drop: dy = 0.5 * gravity * t² = -7 * t²
    // Bot aims upward by +7 * t² + chest center offset (0.85m above feet)
    const dropCompensation = -0.5 * gravity * (flightTime ** 2);
    const aimHeightOffset = 0.85; // aim at torso center

    _aimPoint.set(
      _predictedPos.x,
      _predictedPos.y + aimHeightOffset + dropCompensation,
      _predictedPos.z
    );

    // Direction from bot eye to ballistic aim point
    this._targetLookDir.copy(_aimPoint).sub(_botEye).normalize();

    // ── 2. Humanized Aim Inaccuracy (+/- 2.5 degrees) & Micro-Wander ─────────
    this._aimWanderTimer -= dt;
    if (this._aimWanderTimer <= 0) {
      this._aimWanderTimer = THREE.MathUtils.randFloat(0.12, 0.28);
      const maxErrRad = THREE.MathUtils.degToRad(this._aimErrorDeg);
      this._aimErrorOffset.set(
        (Math.random() - 0.5) * 2 * maxErrRad,
        (Math.random() - 0.5) * 2 * maxErrRad
      );
    }

    // ── 3. Smooth Mouse Look Tracking (No Instant Snaps) ────────────────────
    // Humanized mouse tracking speed (14 to 22 rad/sec)
    const trackingSpeed = THREE.MathUtils.lerp(14, 22, Math.min(1, this._winStreak / 4));
    this._currentLookDir.lerp(this._targetLookDir, Math.min(1, trackingSpeed * dt)).normalize();

    // Compute look pitch & yaw from direction
    let baseYaw = Math.atan2(-this._currentLookDir.x, -this._currentLookDir.z);
    let basePitch = Math.asin(THREE.MathUtils.clamp(this._currentLookDir.y, -0.98, 0.98));

    // Apply inaccuracy offset
    this.look.yaw = baseYaw + this._aimErrorOffset.x;
    this.look.pitch = THREE.MathUtils.clamp(
      basePitch + this._aimErrorOffset.y,
      THREE.MathUtils.degToRad(-85),
      THREE.MathUtils.degToRad(85)
    );
  }

  private _handleCombatActions(
    nowSec: number,
    realOpponent: Player,
    knives: KnifeProjectile[]
  ) {
    if (realOpponent.isDead) return;

    const dist = this.player.position.distanceTo(realOpponent.position);

    // ── 1. Melee Slash (Range: 2.2 units, Key 'F') ──────────────────────────
    if (dist <= GAMEPLAY.melee.range && this._meleeCooldown <= 0) {
      this.input.melee = true;
      this._meleeCooldown = GAMEPLAY.melee.cooldown;
      this._executeBotMelee(realOpponent);
      return;
    }

    // ── 2. Throw Knife (Left-Click) ─────────────────────────────────────────
    if (this._throwCooldown <= 0 && dist >= 3.0 && dist <= 28.0) {
      // 15% chance to mistime a throw (rush click or hesitate)
      const isMistimed = Math.random() < this._mistimeChance;

      if (isMistimed && nowSec - this._lastThrowAttemptTime < 0.25) {
        return; // hesitated / mistimed
      }

      this._lastThrowAttemptTime = nowSec;
      this.input.throwKnife = true;
      this._throwCooldown = GAMEPLAY.knife.throwCooldown;
      this._executeBotThrow(knives, isMistimed);
    }
  }

  private _executeBotThrow(knives: KnifeProjectile[], isMistimed: boolean) {
    // Throw spawn origin (slightly in front of eye)
    const yaw = this.look.yaw;
    const pitch = this.look.pitch;

    // Convert pitch and yaw into throw direction vector
    _throwDirVec.set(
      -Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      -Math.cos(yaw) * Math.cos(pitch)
    ).normalize();

    if (isMistimed) {
      // Add slight jitter on mistimed throw
      const err = THREE.MathUtils.degToRad(4.0);
      _throwDirVec.x += (Math.random() - 0.5) * err;
      _throwDirVec.y += (Math.random() - 0.5) * err;
      _throwDirVec.normalize();
    }

    _botSpawnOrigin.copy(this.player.position);
    _botSpawnOrigin.y += 1.45;
    _botSpawnOrigin.addScaledVector(_throwDirVec, 0.4);

    const projectile = acquireKnife(
      _botSpawnOrigin,
      _throwDirVec,
      this.player,
      this._collidableMeshes,
      undefined,
      'Default',
      'None'
    );

    if (!knives.includes(projectile)) {
      knives.push(projectile);
    }
    this._audio.playThrowWhoosh();
  }

  private _executeBotMelee(target: Player) {
    this._audio.play('melee_hit');

    // 3-tier hitbox zone calculation
    const hitZone = target.getHitZone(target.position.y + 1.2);
    let damage: number = GAMEPLAY.melee.damage; // 40
    if (hitZone === 'head') {
      damage = 100;
      this._audio.playHeadshot();
    } else if (hitZone === 'leg') {
      damage = 20;
    }

    // Knockback
    _meleeToTarget.copy(target.position).sub(this.player.position);
    _meleeToTarget.y = 0;
    if (_meleeToTarget.lengthSq() < 0.001) _meleeToTarget.set(0, 0, 1);
    _meleeToTarget.normalize();

    const baseKnockback = GAMEPLAY.melee.knockbackBase;
    const perHit = GAMEPLAY.melee.knockbackPerHit;
    const totalKnockback = baseKnockback + target.hitCounter * perHit;

    _meleeImpulse.copy(_meleeToTarget).multiplyScalar(totalKnockback);
    _meleeImpulse.y = totalKnockback * GAMEPLAY.melee.knockbackUpFraction;

    target.applyKnockback(_meleeImpulse);
    target.hitCounter++;
    target.takeDamage(damage, this.player.body.position);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // HELPERS
  // ═══════════════════════════════════════════════════════════════════════════

  private _applyMoveVectorToInputs(worldDir: THREE.Vector3) {
    if (worldDir.lengthSq() < 0.01) {
      this.input.forward = false;
      this.input.backward = false;
      this.input.left = false;
      this.input.right = false;
      return;
    }

    // Camera forward and right vectors based on bot's look yaw
    const yaw = this.look.yaw;
    _fwdVec.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    _rightVec.set(Math.cos(yaw), 0, -Math.sin(yaw));

    const fwdDot = worldDir.dot(_fwdVec);
    const rightDot = worldDir.dot(_rightVec);

    this.input.forward = fwdDot > 0.35;
    this.input.backward = fwdDot < -0.35;
    this.input.right = rightDot > 0.35;
    this.input.left = rightDot < -0.35;
  }

  private _getDelayedPlayerSnapshot(targetTime: number, fallbackPlayer: Player): PlayerSnapshot {
    if (this._snapshotHistory.length === 0) {
      return {
        time: targetTime,
        position: fallbackPlayer.body.position,
        velocity: fallbackPlayer.body.velocity,
        onGround: fallbackPlayer.body.onGround,
        isSliding: fallbackPlayer.isSliding,
      };
    }

    // Find snapshot closest to targetTime
    let closest = this._snapshotHistory[0];
    let minDiff = Math.abs(closest.time - targetTime);

    for (let i = 1; i < this._snapshotHistory.length; i++) {
      const diff = Math.abs(this._snapshotHistory[i].time - targetTime);
      if (diff < minDiff) {
        minDiff = diff;
        closest = this._snapshotHistory[i];
      }
    }

    return closest;
  }

  private _resetInputs() {
    this.input.forward = false;
    this.input.backward = false;
    this.input.left = false;
    this.input.right = false;
    this.input.jump = false;
    this.input.dash = false;
    this.input.slide = false;
    this.input.throwKnife = false;
    this.input.melee = false;
    this.input.togglePOV = false;
    this.input.pause = false;
    this.input.touchMoveX = 0;
    this.input.touchMoveY = 0;
  }
}
