// ─── Gameplay Tuning ─────────────────────────────────────────────────────────
// ALL gameplay numbers live here. Never hard-code values elsewhere.
// Changing a number here changes it everywhere.

export const GAMEPLAY = {
  // ─────────────────────────────────────────────────────────────────────────
  // PLAYER MOVEMENT
  // ─────────────────────────────────────────────────────────────────────────
  player: {
    /** Top horizontal speed on the ground (units/sec). */
    moveSpeed: 12,

    /** How quickly horizontal velocity ramps up toward moveSpeed on ground.
     *  Higher = snappier starts. Unit: fraction of speed gap per second. */
    groundAcceleration: 18,

    /** Same as groundAcceleration but applied in the air.
     *  40% air control means the player can steer but not stop instantly. */
    airAcceleration: 7.2,   // 40% of groundAcceleration

    /** Fraction of ground deceleration applied when no input is held. */
    groundFriction: 14,

    /** Friction applied when no movement key is held while airborne. */
    airFriction: 0.8,

    // ── Jump ──────────────────────────────────────────────────────────────
    /** Instant upward velocity impulse on Spacebar press. */
    jumpForce: 9,

    /** Downward acceleration while airborne (positive = downward here,
     *  applied as -gravity each frame). */
    gravity: 28,

    /** Minimum time between jumps (prevents double-jump spam). */
    jumpCooldown: 0.25,

    // ── Slide ─────────────────────────────────────────────────────────────
    /** Velocity multiplier applied at the START of a slide.
     *  1.4 = +40% forward velocity burst. */
    slideBoostMultiplier: 1.4,

    /** Duration the slide state is forced-on (seconds).
     *  Player stays crouched and low-friction until this expires. */
    slideDuration: 0.6,

    /** Ground friction during the slide. Very low — player glides. */
    slideFriction: 0.8,

    /** Minimum seconds between consecutive slide-boost triggers. */
    slideCooldown: 0.7,

    /** Camera / collider height shrinks to this fraction while sliding.
     *  0.5 = 50% of normal — tight crouch profile. */
    slideCrouchFraction: 0.5,

    // ── Health ────────────────────────────────────────────────────────────
    maxHealth: 100,
  },

  // ─────────────────────────────────────────────────────────────────────────
  // CAMERA
  // ─────────────────────────────────────────────────────────────────────────
  camera: {
    /** Mouse sensitivity multiplier fed into PointerLockControls.pointerSpeed. */
    pointerSpeed: 0.8,

    /** FPS eye height above player origin (feet). Positioned at top of capsule. */
    eyeHeightStand: 1.75,

    /** FPS eye height while sliding (crouched). */
    eyeHeightCrouch: 0.8,

    /** Speed at which camera height lerps between stand/crouch. */
    crouchLerpSpeed: 12,

    /** FPS field-of-view (degrees). */
    fovFPS: 90,

    /** Third-person field-of-view (degrees). */
    fovTPS: 75,

    /** TPS camera offset in PLAYER-LOCAL space (right, up, back).
     *  X: 0.6 right  Y: 1.8 up  Z: -2.5 back (negative = behind player). */
    tpsOffsetX:  0.6,
    tpsOffsetY:  1.8,
    tpsOffsetZ: -2.5,

    /** Polar angle limits for PointerLockControls pitch clamp.
     *  85 deg from vertical = 5 deg from horizon each way. */
    minPolarAngleDeg: 5,   // 90 - 85 = 5 deg from zenith
    maxPolarAngleDeg: 175, // 90 + 85 = 175 deg from zenith

    /** TPS position lerp speed (higher = snappier follow). */
    tpsLerpSpeed: 14,

    /** FPS headbob amplitude in metres. */
    bobAmplitude: 0.04,

    /** FPS headbob cycles per second while running. */
    bobFrequency: 8,
  },

  // ─────────────────────────────────────────────────────────────────────────
  // KNIFE PROJECTILE
  // ─────────────────────────────────────────────────────────────────────────
  knife: {
    /** Initial velocity magnitude in units/sec. */
    throwSpeed: 52,

    /** Downward ballistic acceleration while in flight (units/sec²).
     *  Negative = pulls knife downward. Keep subtle for satisfying arc. */
    ballisticGravity: -14,

    /** Roblox tumble: radians/sec the knife spins end-over-end on its X-axis. */
    tumbleSpinRate: 22,

    /** Seconds between throw actions (includes visual draw-back animation). */
    throwCooldown: 1.2,

    /** Damage dealt when a thrown knife hits an enemy directly. */
    throwDamage: 50,

    /** Seconds the knife stays embedded before starting to dissolve. */
    embedDuration: 3.0,

    /** Seconds the dissolve fade takes. */
    dissolveDuration: 0.5,

    /** Swept-sphere radius for continuous collision detection. */
    sweepRadius: 0.06,

    /** Base knockback magnitude when a knife hits an enemy. */
    knockbackBase: 10,

    /** Extra knockback added per accumulated hit on the victim.
     *  Makes ring-outs easier as the duel progresses. */
    knockbackPerHit: 4,

    /** Upward component of knockback (0 = pure horizontal, 1 = 45°). */
    knockbackUpFraction: 0.35,

    /** Max concurrent knives allowed in flight. */
    maxConcurrent: 1,
  },

  // ─────────────────────────────────────────────────────────────────────────
  // MELEE COMBAT
  // ─────────────────────────────────────────────────────────────────────────
  melee: {
    /** Frontal raycast length (units). */
    range: 2.2,

    /** Damage dealt on a melee hit. */
    damage: 40,

    /** Duration of the slash animation (seconds). */
    slashDuration: 0.25,

    /** Seconds before the next melee can trigger. */
    cooldown: 0.65,

    /** Base knockback magnitude on melee hit. */
    knockbackBase: 6,

    /** Extra knockback per hit counter. */
    knockbackPerHit: 2,

    /** Upward component of melee knockback. */
    knockbackUpFraction: 0.2,
  },

  // ─────────────────────────────────────────────────────────────────────────
  // VIEWMODEL
  // ─────────────────────────────────────────────────────────────────────────
  viewmodel: {
    /** Local position of the viewmodel in camera space (right, down, forward). */
    posX:  0.35,
    posY: -0.28,
    posZ: -0.55,

    /** Idle breathing sway amplitude (units). */
    swayAmplitude: 0.006,

    /** Idle breathing sway frequency (Hz). */
    swayFrequency: 1.2,

    /** Draw animation duration (seconds). */
    drawDuration: 0.22,

    /** How far below resting position the knife starts the draw animation. */
    drawDropAmount: 0.12,
  },

  // ─────────────────────────────────────────────────────────────────────────
  // BOT AI
  // ─────────────────────────────────────────────────────────────────────────
  bot: {
    reactionDelay: 0.35,
    aimErrorDeg: 6,
    aggroRange: 12,
    retreatRange: 3,
    throwProbability: 0.4,
    decisionInterval: 0.6,
    meleeRange: 2.2,
  },

  // ─────────────────────────────────────────────────────────────────────────
  // MATCH RULES
  // ─────────────────────────────────────────────────────────────────────────
  match: {
    roundsToWin: 3,
    roundTime: 90,
    respawnDelay: 2.5,
    peerConnectTimeout: 7,
    countdownSeconds: 3,
  },

  // ─────────────────────────────────────────────────────────────────────────
  // PHYSICS / COLLIDER
  // ─────────────────────────────────────────────────────────────────────────
  physics: {
    playerRadius: 0.4,
    playerHeight: 1.8,
    playerHeightCrouch: 0.9,  // 50% of playerHeight
    stepHeight: 0.35,
    groundCheckDist: 0.12,
  },

  // ─────────────────────────────────────────────────────────────────────────
  // GRAPHICS & OPTIMIZATION
  // ─────────────────────────────────────────────────────────────────────────
  graphics: {
    /** Low graphics mode toggle for mobile & low-end devices */
    lowGraphics: false,
    /** Maximum active particles in the global pool */
    maxParticles: 150,
    /** Maximum active pooled knife instances */
    maxPooledKnives: 16,
  },
} as const;

export type GameplayConfig = typeof GAMEPLAY;

