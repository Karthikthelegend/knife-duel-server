import * as THREE from 'three';
import { GAMEPLAY } from '../config/gameplay';
import { Player } from '../entities/Player';
import { Bot } from '../entities/Bot';
import { KnifeProjectile, initKnifePool, acquireKnife, knifePool, clearProjectilesFor, clearAllProjectiles } from '../entities/KnifeProjectile';
import { InputSystem, type InputState, IDLE_INPUT_STATE } from '../systems/input';
import { CameraSystem } from '../systems/camera';
import { PhysicsSystem } from '../systems/physics';
import { AudioSystem } from '../systems/audio';
import { JuiceSystem } from '../systems/juice';
import { CombatSystem } from '../systems/combat';
import { SaveSystem } from '../systems/save';
import { NetSystem, NetInterpolator, type ClientInputPacket, type HostWorldSnapshot } from '../systems/net';
import { HUD } from '../ui/HUD';
import type { ArenaDefinition } from '../maps';
import { MapManager } from '../maps';
import { SkinRegistry } from '../config/skins';

// ── Pre-allocated reusable objects (Eliminate GC in match loop) ────────────
const _guestThrowDir = new THREE.Vector3();
const _guestSpawnOrigin = new THREE.Vector3();
const _netOrigin = new THREE.Vector3();
const _netDir = new THREE.Vector3();
const _guestMeleeToPlayer = new THREE.Vector3();
const _spawnPlayerPos = new THREE.Vector3();
const _spawnOppPos = new THREE.Vector3();
const _eulerYaw = new THREE.Euler(0, 0, 0, 'YXZ');

const MAX_SNAPSHOT_KNIVES = 32;
const _knifeSnapshotsPool: Array<{
  id: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ownerIsHost: boolean;
  done: boolean;
  skin?: string;
}> = Array.from({ length: MAX_SNAPSHOT_KNIVES }, (_, i) => ({
  id: i,
  x: 0,
  y: 0,
  z: 0,
  vx: 0,
  vy: 0,
  vz: 0,
  ownerIsHost: false,
  done: false,
  skin: undefined,
}));
const _activeKnifeSnapshots: typeof _knifeSnapshotsPool = [];

export type MatchResult = {
  youWon: boolean;
  yourRounds: number;
  oppRounds: number;
  isDraw?: boolean;
  forfeit?: boolean;
};

export class MatchScene {
  private _scene: THREE.Scene;
  private _renderer: THREE.WebGLRenderer;
  private _camera: CameraSystem;
  private _input: InputSystem;
  private _physics: PhysicsSystem;
  private _audio: AudioSystem;
  private _juice: JuiceSystem;
  private _combat!: CombatSystem;
  private _save: SaveSystem;
  private _net: NetSystem;
  private _hud: HUD;

  private _player!: Player;
  private _opponent!: Player;
  private _bot: Bot | null = null;
  private _knives: KnifeProjectile[] = [];
  private _targets: Player[] = [];

  // Network interpolation state
  private _targetPosition = new THREE.Vector3();
  private _targetQuaternion = new THREE.Quaternion();
  private _opponentState: { isSliding?: boolean } = {};
  private _hasReceivedNetworkTransform = false;
  private _lastRenderTime = performance.now();

  private _arena: ArenaDefinition;
  private _mapManager = new MapManager();
  private _collidables: { mesh: THREE.Mesh; isStatic: boolean }[] = [];
  private _collidableMeshes: THREE.Mesh[] = [];

  // Multiplayer networking state
  private _remoteInterpolator = new NetInterpolator();
  private _netSendTimer = 0;
  private _guestInputState: InputState = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    jump: false,
    dash: false,
    slide: false,
    throwKnife: false,
    melee: false,
  };
  private _lastGuestInput: InputState | null = null;
  private _lastGuestLook = { yaw: 0, pitch: 0 };
  private _opponentLook = { yaw: 0, pitch: 0 };
  private _guestThrowCooldown = 0;
  private _guestMeleeCooldown = 0;
  private _playerFallCooldown = 0;
  private _opponentFallCooldown = 0;

  private _roundsYou = 0;
  private _roundsOpp = 0;
  private _roundTimer = 0;
  private _countdownTimer = 0;
  private _lastCountdownStep = -1;
  private _phase: 'banner' | 'countdown' | 'playing' | 'roundEnd' | 'matchEnd' = 'banner';
  private _roundEndTimer = 0;
  private _matchResult: MatchResult | null = null;
  private _hasEndedMatch = false;

  private _onMatchEnd: ((r: MatchResult) => void) | null = null;
  private _onLeaveMatch: (() => void) | null = null;
  private _onPlayerDeath: (() => void) | null = null;
  private _onPlayerRespawn: (() => void) | null = null;
  private _canvas!: HTMLElement;
  private _onCanvasClick!: () => void;
  private _onKeyDown!: (e: KeyboardEvent) => void;

  constructor(
    renderer: THREE.WebGLRenderer,
    canvas: HTMLElement,
    arena: ArenaDefinition | undefined,
    input: InputSystem,
    audio: AudioSystem,
    save: SaveSystem,
    net: NetSystem,
    useBotOpponent: boolean
  ) {
    this._renderer = renderer;
    this._arena = arena ?? this._mapManager.getRandomArena();
    this._input = input;
    this._audio = audio;
    this._save = save;
    this._net = net;

    this._scene = new THREE.Scene();
    this._scene.background = new THREE.Color(this._arena.skyColor);
    this._scene.fog = new THREE.Fog(this._arena.fogColor, this._arena.fogNear, this._arena.fogFar);

    // 1. Build arena geometry & lighting FIRST before players / camera attachment
    this._buildArena();

    const { width, height } = renderer.domElement;
    // ── CameraSystem now needs the canvas for PointerLockControls ──────────
    this._camera = new CameraSystem(canvas, width / height);
    // Explicitly add camera to scene
    this._scene.add(this._camera.camera);

    this._physics = new PhysicsSystem();
    this._physics.setCollidables(this._collidables);

    this._hud = new HUD(this._input, this._camera, this._audio, this._save);
    this._juice = new JuiceSystem(this._camera.camera, this._scene, this._audio);
    this._combat = new CombatSystem(this._camera, this._scene, this._audio, this._juice, this._hud, this._net);
    this._combat.ensureViewmodelVisible();
    this._combat.playDrawAnimation();

    // Setup settings menu & leave callbacks (Live non-blocking overlay)
    this._hud.setupSettingsMenu(
      this._camera,
      undefined,
      () => {
        this._onLeaveMatch?.();
      }
    );

    // ── Pointer lock event bridge → InputSystem & Crosshair Toggle ─────────
    this._camera.controls.addEventListener('lock', () => {
      this._input.isPointerLocked = true;
      const ch = document.getElementById('crosshair');
      if (ch) ch.style.display = 'block';
      const hudCh = document.getElementById('hud-crosshair');
      if (hudCh) hudCh.style.display = 'flex';
    });
    this._camera.controls.addEventListener('unlock', () => {
      this._input.isPointerLocked = false;
      this._input.reset();
      const ch = document.getElementById('crosshair');
      if (ch) ch.style.display = 'none';
      const hudCh = document.getElementById('hud-crosshair');
      if (hudCh) hudCh.style.display = 'none';
    });

    // ── Click directly on 3D canvas (renderer.domElement) to lock cursor during match ──
    this._onCanvasClick = () => {
      if (!this._camera.controls.isLocked && !this._hud.isSettingsOpen && this._phase !== 'matchEnd') {
        this._camera.controls.lock();
      }
    };
    this._canvas = canvas;
    this._canvas.addEventListener('click', this._onCanvasClick);

    this._onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        this._input.reset();
        this._hud.toggleSettings();
      }
    };
    window.addEventListener('keydown', this._onKeyDown);

    // 2. Spawn players with strict fallback validation
    this._spawnPlayers(useBotOpponent);
    this._setupNetworking();
    this._showMapBannerAndStartCountdown();
  }

  lockControls() {
    if (!this._camera.controls.isLocked && !this._hud.isSettingsOpen) {
      try {
        this._camera.controls.lock();
      } catch (_) {}
    }
  }

  onMatchEnd(cb: (r: MatchResult) => void) {
    this._onMatchEnd = cb;
  }

  onLeaveMatch(cb: () => void) {
    this._onLeaveMatch = cb;
  }

  onPlayerDeath(cb: () => void) {
    this._onPlayerDeath = cb;
  }

  onPlayerRespawn(cb: () => void) {
    this._onPlayerRespawn = cb;
  }

  private _buildArena() {
    try {
      this._arena.build(this._scene, this._collidables);
    } catch (err) {
      console.error('[MatchScene] Arena build failed, generating fallback arena & lighting:', err);
      // Fallback daylight lighting
      const ambient = new THREE.AmbientLight(0xffffff, 0.8);
      this._scene.add(ambient);
      const sun = new THREE.DirectionalLight(0xfffbeb, 1.2);
      sun.position.set(15, 30, 15);
      this._scene.add(sun);

      // Fallback floor (50x1x50)
      const floorGeo = new THREE.BoxGeometry(50, 1, 50);
      const floorMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.8 });
      const floorMesh = new THREE.Mesh(floorGeo, floorMat);
      floorMesh.position.set(0, -0.5, 0);
      floorMesh.receiveShadow = true;
      floorMesh.userData['collidable'] = true;
      this._scene.add(floorMesh);
      this._collidables.push({ mesh: floorMesh, isStatic: true });
    }

    if (this._physics) {
      this._physics.setCollidables(this._collidables);
    }
    this._collidableMeshes = this._collidables.map(c => c.mesh);
    initKnifePool(this._scene, this._audio, this._juice, this._collidableMeshes, this._net);
    this._knives = knifePool;
  }

  private _spawnPlayers(useBotOpponent: boolean) {
    const defaultSpawns: [THREE.Vector3, THREE.Vector3] = [
      new THREE.Vector3(-14, 0.05, 0),
      new THREE.Vector3( 14, 0.05, 0),
    ];
    const spawns = (this._arena?.spawnPoints && this._arena.spawnPoints.length === 2)
      ? this._arena.spawnPoints
      : defaultSpawns;

    const isGuest = this._net.role === 'guest';
    if (this._net.serverSpawns &&
        typeof this._net.serverSpawns.local?.x === 'number' && !isNaN(this._net.serverSpawns.local.x) &&
        typeof this._net.serverSpawns.remote?.x === 'number' && !isNaN(this._net.serverSpawns.remote.x)) {
      _spawnPlayerPos.set(
        this._net.serverSpawns.local.x,
        typeof this._net.serverSpawns.local.y === 'number' ? Math.max(0.0, Math.min(this._net.serverSpawns.local.y, 1.0)) : 0.05,
        this._net.serverSpawns.local.z
      );
      _spawnOppPos.set(
        this._net.serverSpawns.remote.x,
        typeof this._net.serverSpawns.remote.y === 'number' ? Math.max(0.0, Math.min(this._net.serverSpawns.remote.y, 1.0)) : 0.05,
        this._net.serverSpawns.remote.z
      );
    } else {
      const p1 = spawns[isGuest ? 1 : 0] || defaultSpawns[0];
      const p2 = spawns[isGuest ? 0 : 1] || defaultSpawns[1];
      _spawnPlayerPos.set(p1.x, typeof p1.y === 'number' ? Math.max(0.0, Math.min(p1.y, 1.0)) : 0.05, p1.z);
      _spawnOppPos.set(p2.x, typeof p2.y === 'number' ? Math.max(0.0, Math.min(p2.y, 1.0)) : 0.05, p2.z);
    }

    const initialPlayerYaw = this._net.serverSpawns?.local?.yaw ?? (isGuest ? -Math.PI / 2 : Math.PI / 2);
    const initialOppYaw = this._net.serverSpawns?.remote?.yaw ?? (isGuest ? Math.PI / 2 : -Math.PI / 2);

    this._player = new Player(
      _spawnPlayerPos,
      { isLocal: true, bodyColor: 0x2196f3 },
      this._scene, this._audio, this._juice
    );
    this._player.respawn(_spawnPlayerPos, initialPlayerYaw);
    this._player.frictionMultiplier = this._arena.frictionMultiplier ?? 1.0;
    this._player.currentArena = this._arena.name;
    this._player.onLocalDamage = (attackerPos) => {
      this._hud.triggerDamage(attackerPos, this._player.body.position, this._camera.camera.rotation.y);
    };

    const opponentPlayer = new Player(
      _spawnOppPos,
      { isLocal: false, bodyColor: 0xef4444 },
      this._scene, this._audio, this._juice
    );
    opponentPlayer.respawn(_spawnOppPos, initialOppYaw);
    opponentPlayer.frictionMultiplier = this._player.frictionMultiplier;
    opponentPlayer.currentArena = this._player.currentArena;
    this._opponent = opponentPlayer;

    this._targetPosition.copy(_spawnOppPos);
    _eulerYaw.set(0, initialOppYaw, 0, 'YXZ');
    this._targetQuaternion.setFromEuler(_eulerYaw);

    this._targets = [this._player, this._opponent];

    // Explicitly zero camera & viewmodel roll and snap camera immediately to player spawn
    this._camera.snapToSpawn(_spawnPlayerPos, initialPlayerYaw);
    this._combat?.resetViewmodelRoll();
    this._input.flush();

    this._hud.setVisible(true);
    const hudContainer = document.getElementById('hud-container');
    if (hudContainer) hudContainer.style.display = 'flex';

    if (useBotOpponent) {
      this._hasReceivedNetworkTransform = true;
      this._opponent.setVisible(true);
      this._bot = new Bot(
        opponentPlayer,
        this._scene,
        this._audio,
        this._juice,
        this._collidables,
        this._save.data.stats.winStreak
      );
      this._hud.setOpponentName(this._bot.name);
    } else {
      // Spawn remote player mesh and body immediately at safe ground coordinates
      this._hasReceivedNetworkTransform = true;
      this._opponent.setVisible(true);
      this._opponent.mesh.position.copy(_spawnOppPos);
      this._opponent.body.position.copy(_spawnOppPos);
      this._opponent.body.previousPosition.copy(_spawnOppPos);
      this._remoteInterpolator.clear();
      this._remoteInterpolator.push({
        x: _spawnOppPos.x,
        y: _spawnOppPos.y,
        z: _spawnOppPos.z,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: initialOppYaw,
        pitch: 0,
        isSliding: false,
        timestamp: performance.now() * 0.001,
      });
      this._hud.setOpponentName(this._net.opponentName || 'Online Opponent');
    }
  }

  private _setupNetworking() {
    if (this._net.role === 'solo') return;

    // Disconnect resilience: award match to remaining player if peer disconnects
    this._net.on('peer_disconnected', () => {
      if (!this._bot && this._phase !== 'matchEnd') {
        this._hud.addKillFeedEntry('⚠ Opponent disconnected! Victory awarded.', '#4ade80');
        this._endMatchByForfeit();
      }
    });

    if (this._net.role === 'host') {
      this._net.on('client_input', (pkt: ClientInputPacket) => {
        this._guestInputState.forward = !!pkt.input.forward;
        this._guestInputState.backward = !!pkt.input.backward;
        this._guestInputState.left = !!pkt.input.left;
        this._guestInputState.right = !!pkt.input.right;
        this._guestInputState.jump = !!pkt.input.jump;
        this._guestInputState.dash = !!pkt.input.dash;
        this._guestInputState.slide = !!pkt.input.slide;
        this._guestInputState.throwKnife = !!pkt.input.throwKnife;
        this._guestInputState.melee = !!pkt.input.melee;
        this._lastGuestInput = this._guestInputState;
        this._lastGuestLook.yaw = pkt.yaw;
        this._lastGuestLook.pitch = pkt.pitch;

        if (pkt.skin && this._opponent?.handKnife?.bladeMesh) {
          const incomingSkin = SkinRegistry[pkt.skin] || SkinRegistry["Default"];
          this._opponent.handKnife.bladeMesh.material = incomingSkin;
        }

        if (pkt.input.throwKnife && this._guestThrowCooldown <= 0) {
          this._executeGuestThrow(pkt.yaw, pkt.pitch, pkt.skin);
          this._guestThrowCooldown = GAMEPLAY.knife.throwCooldown;
        }
        if (pkt.input.melee && this._guestMeleeCooldown <= 0) {
          this._executeGuestMelee();
          this._guestMeleeCooldown = GAMEPLAY.melee.cooldown;
        }
      });
    }

    if (this._net.role === 'guest') {
      this._net.on('world_snapshot', (snap: HostWorldSnapshot) => {
        if (!snap?.hostPlayer) return;
        this._targetPosition.set(snap.hostPlayer.x, snap.hostPlayer.y, snap.hostPlayer.z);
        _eulerYaw.set(0, snap.hostPlayer.yaw, 0, 'YXZ');
        this._targetQuaternion.setFromEuler(_eulerYaw);
        this._opponentLook.yaw = snap.hostPlayer.yaw;
        this._opponentLook.pitch = snap.hostPlayer.pitch;
        this._opponent.body.velocity.set(snap.hostPlayer.vx, snap.hostPlayer.vy, snap.hostPlayer.vz);
        this._opponent.isSliding = !!snap.hostPlayer.isSliding;

        this._remoteInterpolator.push({
          x: snap.hostPlayer.x,
          y: snap.hostPlayer.y,
          z: snap.hostPlayer.z,
          vx: snap.hostPlayer.vx,
          vy: snap.hostPlayer.vy,
          vz: snap.hostPlayer.vz,
          yaw: snap.hostPlayer.yaw,
          pitch: snap.hostPlayer.pitch,
          isSliding: snap.hostPlayer.isSliding,
          timestamp: snap.timestamp,
        });

        if (!this._hasReceivedNetworkTransform) {
          this._opponent.mesh.position.copy(this._targetPosition);
          this._opponent.mesh.quaternion.copy(this._targetQuaternion);
          this._opponent.body.position.copy(this._targetPosition);
          this._hasReceivedNetworkTransform = true;
          this._opponent.setVisible(true);
        }

        // Gently adjust guest prediction if drifted
        const dx = this._player.body.position.x - snap.guestPlayer.x;
        const dz = this._player.body.position.z - snap.guestPlayer.z;
        if (dx * dx + dz * dz > 9) {
          this._player.body.position.set(snap.guestPlayer.x, snap.guestPlayer.y, snap.guestPlayer.z);
          this._player.body.velocity.set(snap.guestPlayer.vx, snap.guestPlayer.vy, snap.guestPlayer.vz);
        }

        // Sync health & score
        if (this._player.health > snap.guestPlayer.health) {
          this._player.takeDamage(this._player.health - snap.guestPlayer.health, this._opponent.body.position);
        }
        if (this._opponent.health > snap.hostPlayer.health) {
          this._opponent.takeDamage(this._opponent.health - snap.hostPlayer.health);
        }

        this._roundsYou = snap.scoreGuest;
        this._roundsOpp = snap.scoreHost;
        this._roundTimer = snap.roundTimer;
      });
    }

    // Room-isolated gameplay events
    this._net.on('position_update', (data: any) => {
      if (data?.x !== undefined && data?.y !== undefined && data?.z !== undefined) {
        this._targetPosition.set(data.x, data.y, data.z);
        if (data.yaw !== undefined) {
          _eulerYaw.set(0, data.yaw, 0, 'YXZ');
          this._targetQuaternion.setFromEuler(_eulerYaw);
          this._opponentLook.yaw = data.yaw;
        }
        if (data.pitch !== undefined) {
          this._opponentLook.pitch = data.pitch;
        }
        if (data.vx !== undefined && data.vz !== undefined) {
          this._opponent.body.velocity.set(data.vx, data.vy ?? 0, data.vz);
        }
        if (data.isSliding !== undefined) {
          this._opponent.isSliding = !!data.isSliding;
        }

        this._remoteInterpolator.push({
          x: data.x,
          y: data.y,
          z: data.z,
          vx: data.vx ?? 0,
          vy: data.vy ?? 0,
          vz: data.vz ?? 0,
          yaw: data.yaw ?? 0,
          pitch: data.pitch ?? 0,
          isSliding: data.isSliding,
          timestamp: data.timestamp,
        });

        if (!this._hasReceivedNetworkTransform) {
          this._opponent.mesh.position.copy(this._targetPosition);
          this._opponent.mesh.quaternion.copy(this._targetQuaternion);
          this._opponent.body.position.copy(this._targetPosition);
          this._hasReceivedNetworkTransform = true;
          this._opponent.setVisible(true);
        }
      }
    });

    this._net.on('knife_thrown', (data: any) => {
      this._audio.playThrowWhoosh();
      if (data && data.origin && data.dir) {
        _netOrigin.set(data.origin.x, data.origin.y, data.origin.z);
        _netDir.set(data.dir.x, data.dir.y, data.dir.z).normalize();
        const incomingSkin = data.skin || 'Default';
        const incomingTrail = data.trail || 'None';
        const collidableMeshes = this._collidables.map(c => c.mesh);
        acquireKnife(
          _netOrigin,
          _netDir,
          this._opponent,
          collidableMeshes,
          undefined,
          incomingSkin,
          incomingTrail
        );
      }
    });

    this._net.on('player_state', (data: any) => {
      if (data?.skin && this._opponent?.handKnife?.bladeMesh) {
        const incomingSkin = SkinRegistry[data.skin] || SkinRegistry["Default"];
        this._opponent.handKnife.bladeMesh.material = incomingSkin;
      }
    });

    // ── Server-Authoritative Health & Damage Synchronization ───────────────
    const handleHealthSync = (data: any) => {
      if (!data) return;

      // 1. Sync authoritative health pools
      if (data.healths || data.playerHealth) {
        const pool = data.healths || data.playerHealth;
        if (this._net.role === 'host') {
          if (pool.host !== undefined) this._player.health = Math.max(0, pool.host);
          if (pool.guest !== undefined) this._opponent.health = Math.max(0, pool.guest);
        } else if (this._net.role === 'guest') {
          if (pool.guest !== undefined) this._player.health = Math.max(0, pool.guest);
          if (pool.host !== undefined) this._opponent.health = Math.max(0, pool.host);
        }
      } else if (data.health !== undefined) {
        const isLocalTarget = (data.targetRole && data.targetRole === this._net.role) ||
                             (data.targetId && data.targetId === this._net.socketId);
        if (isLocalTarget) {
          this._player.health = Math.max(0, data.health);
        } else {
          this._opponent.health = Math.max(0, data.health);
        }
      }

      // 2. Enforce death & clear active projectiles for dead players
      if (this._player.health <= 0) {
        if (!this._player.isDead) {
          this._onPlayerDeath?.();
        }
        this._player.isDead = true;
        this._player.mesh.visible = false;
        clearProjectilesFor(this._player);
      }
      if (this._opponent.health <= 0) {
        this._opponent.isDead = true;
        this._opponent.mesh.visible = false;
        clearProjectilesFor(this._opponent);
      }

      // 3. Instant UI Reset if respawned / full HP
      if (this._player.health === 100 && !data.damage) {
        this._hud.resetHealth(100);
      }

      // 4. Identify if local player took damage or dealt damage
      if (data.damage) {
        const isLocalVictim = (data.targetRole && data.targetRole === this._net.role) ||
                             (data.targetId && data.targetId === this._net.socketId);

        if (isLocalVictim) {
          this._player.flashRed(0.12);
          this._juice.shake(0.12, 10);
          this._audio.play(data.hitZone === 'head' ? 'headshot' : 'body_hit');
          this._hud.triggerDamage(this._opponent.position, this._player.position, this._camera.yaw);
          this._hud.addKillFeedEntry(`✘ Took damage: -${data.damage} HP [${(data.hitZone || 'body').toUpperCase()}]`, '#ef4444');
        } else if (data.attackerRole === this._net.role || data.attackerId === this._net.socketId || !isLocalVictim) {
          this._opponent.flashRed(0.12);
          this._juice.triggerHitmarker(data.hitZone || 'body');
          this._audio.play(data.hitZone === 'head' ? 'headshot' : (data.type === 'throw' ? 'knife_hit_player' : 'body_hit'));
          this._hud.addKillFeedEntry(`✔ Hit registered: -${data.damage} HP [${(data.hitZone || 'body').toUpperCase()}]`, '#4ade80');
        }
      }
    };

    const handleRespawn = (data?: any) => {
      this._player.health = 100;
      this._player.isDead = false;
      this._player.mesh.visible = true;
      this._opponent.health = 100;
      this._opponent.isDead = false;
      this._opponent.mesh.visible = true;
      this._hud.resetHealth(100);
      clearAllProjectiles();
      this._onPlayerRespawn?.();
    };

    this._net.on('health_update', handleHealthSync);
    this._net.on('health-update', handleHealthSync);
    this._net.on('player_hit', handleHealthSync);
    this._net.on('player-hit', handleHealthSync);
    this._net.on('respawn', handleRespawn);
    this._net.on('player_respawn', handleRespawn);

    this._net.on('round_win', (data: any) => {
      if (this._phase !== 'matchEnd') {
        const youWon = data.winnerRole === this._net.role || data.winnerId === this._net.playerName;
        this._endRound(youWon);
      }
    });

    const handleMatchOver = (data: any) => {
      if (this._hasEndedMatch || this._phase === 'matchEnd') return;
      if (data?.result === 'draw' || data?.isDraw || data?.winner === 'draw' || data?.winnerRole === 'draw') {
        this._endMatchDraw(data?.scores);
        return;
      }

      const youWon = (this._net.role === 'host' && data.youWonHost) ||
                     (this._net.role === 'guest' && data.youWonGuest) ||
                     (data.winnerRole === this._net.role) ||
                     (data.winnerId === this._net.playerName);
      this._roundsYou = youWon ? 3 : (data.scores?.[this._net.role] ?? 0);
      this._roundsOpp = youWon ? (data.scores?.[this._net.role === 'host' ? 'guest' : 'host'] ?? 0) : 3;
      this._endRound(youWon);
    };

    this._net.on('match_over', handleMatchOver);
    this._net.on('match_draw', handleMatchOver);

    // Server-Authoritative Match Flow, Countdown & Timer Synchronization
    const handleMatchState = (data: any) => {
      if (data?.scores) {
        if (this._net.role === 'host') {
          this._roundsYou = data.scores.host;
          this._roundsOpp = data.scores.guest;
        } else if (this._net.role === 'guest') {
          this._roundsYou = data.scores.guest;
          this._roundsOpp = data.scores.host;
        }
      }

      if (data?.timer !== undefined) {
        this._roundTimer = data.timer;
      }

      const phase = data?.phase || data?.state;

      if (phase === 'countdown' || (data?.count !== undefined && data?.count > 0)) {
        this._phase = 'countdown';
        const count = data.count;
        if (count === 3) {
          this._hud.showCountdown('3', '#00e5ff');
          this._audio.play('ui_click');
        } else if (count === 2) {
          this._hud.showCountdown('2', '#00e5ff');
          this._audio.play('ui_click');
        } else if (count === 1) {
          this._hud.showCountdown('1', '#fbbf24');
          this._audio.play('ui_click');
        }
      } else if (phase === 'playing' || phase === 'match-active' || data?.count === 0) {
        if (this._phase !== 'playing') {
          this._phase = 'playing';
          this._hud.showCountdown('FIGHT!', '#4ade80');
          this._audio.play('round_win');
          this._juice.shake(0.08, 8);
          this._hud.hideCountdown(1000);
        }
      } else if (phase === 'roundEnd' || phase === 'round-end') {
        this._phase = 'roundEnd';
        this._hud.hideCountdown(0);
      } else if (phase === 'matchEnd' || phase === 'match-over') {
        this._phase = 'matchEnd';
        this._hud.hideCountdown(0);
        if (data?.result === 'draw' || data?.isDraw || data?.winner === 'draw' || data?.winnerRole === 'draw') {
          this._endMatchDraw(data?.scores);
        }
      }
    };

    this._net.on('match_state_sync', handleMatchState);
    this._net.on('match-state-sync', handleMatchState);
    this._net.on('match-countdown', (data: any) => handleMatchState({ phase: 'countdown', count: data?.count }));
    this._net.on('match-start', (data: any) => handleMatchState({ phase: 'playing', count: 0, timer: data?.timer ?? 90 }));


  }

  private _executeGuestThrow(yaw: number, pitch: number, skinName?: string) {
    _guestThrowDir.set(
      -Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      -Math.cos(yaw) * Math.cos(pitch)
    ).normalize();

    _guestSpawnOrigin.copy(this._opponent.body.position);
    _guestSpawnOrigin.y += 1.45;
    _guestSpawnOrigin.addScaledVector(_guestThrowDir, 0.4);

    const guestSkin = skinName || (this._lastGuestInput as any)?.skin || 'Default';
    const guestTrail = (this._lastGuestInput as any)?.trail || 'None';
    acquireKnife(
      _guestSpawnOrigin,
      _guestThrowDir,
      this._opponent,
      this._collidableMeshes,
      undefined,
      guestSkin,
      guestTrail,
      this._net
    );

    this._audio.playThrowWhoosh();
  }

  private _executeGuestMelee() {
    this._audio.play('melee_hit');
    _guestMeleeToPlayer.copy(this._player.position).sub(this._opponent.position);
    _guestMeleeToPlayer.y = 0;
    const dist = _guestMeleeToPlayer.length();
    if (dist <= GAMEPLAY.melee.range + 0.5 && !this._player.isDead && this._player.health > 0) {
      const hitZone = this._player.getHitZone(this._player.position.y + 1.2);
      let damage: number = 50;
      if (hitZone === 'head') {
        damage = 100;
        this._audio.playHeadshot();
      } else {
        damage = 50;
      }
      this._player.takeDamage(damage, this._opponent.body.position);
      _guestMeleeToPlayer.normalize();
      const impulse = _guestMeleeToPlayer.multiplyScalar(GAMEPLAY.melee.knockbackBase);
      impulse.y = GAMEPLAY.melee.knockbackBase * GAMEPLAY.melee.knockbackUpFraction;
      this._player.applyKnockback(impulse);
    }
  }

  private _showMapBannerAndStartCountdown() {
    this._phase = 'countdown';
    this._countdownTimer = 3.6;
    this._lastCountdownStep = -1;
    this._roundTimer = GAMEPLAY.match.roundTime;
    const totalRoundsPlayed = this._roundsYou + this._roundsOpp;
    const currentRoundNum = totalRoundsPlayed + 1;
    this._hud.showRoundBanner(currentRoundNum, this._roundsYou, this._roundsOpp);
    this._hud.showArenaBanner(this._arena.name, this._arena.subtitle);
  }

  private _startCountdown() {
    this._phase = 'countdown';
    this._countdownTimer = 3.6;
    this._lastCountdownStep = -1;
    this._roundTimer = GAMEPLAY.match.roundTime;
    const totalRoundsPlayed = this._roundsYou + this._roundsOpp;
    const currentRoundNum = totalRoundsPlayed + 1;
    this._hud.showRoundBanner(currentRoundNum, this._roundsYou, this._roundsOpp);
  }

  update(dt: number) {
    const safeDt = isNaN(dt) || dt <= 0 ? 0.016 : Math.min(dt, 0.1);
    dt = safeDt;

    if (this._phase === 'countdown') {
      this._audio.updateFootsteps(0, false, dt);

      // Keep player horizontal velocity zeroed, but allow gravity & physics to settle onto ground immediately
      this._player.body.velocity.x = 0;
      this._player.body.velocity.z = 0;
      this._player.body.previousPosition.copy(this._player.body.position);
      this._physics.step(this._player.body, dt);
      this._player.updateBoundingBox();

      if (this._bot) {
        this._bot.player.body.velocity.x = 0;
        this._bot.player.body.velocity.z = 0;
        this._bot.player.body.previousPosition.copy(this._bot.player.body.position);
        this._physics.step(this._bot.player.body, dt);
        this._bot.player.updateBoundingBox();
        this._opponent.mesh.position.copy(this._opponent.body.position);
        this._opponent.updateVisuals(dt);
      } else if (this._net.role === 'host') {
        this._opponent.body.velocity.x = 0;
        this._opponent.body.velocity.z = 0;
        this._opponent.body.previousPosition.copy(this._opponent.body.position);
        this._physics.step(this._opponent.body, dt);
        this._opponent.updateBoundingBox();
      }

      // In solo mode against bot, drive countdown locally
      if (this._net.role === 'solo') {
        this._countdownTimer -= dt;

        // 3-second animated countdown sequence: 3 -> 2 -> 1 -> FIGHT!
        if (this._countdownTimer > 2.4) {
          if (this._lastCountdownStep !== 3) {
            this._lastCountdownStep = 3;
            this._hud.showCountdown('3', '#00e5ff');
            this._audio.play('ui_click');
          }
        } else if (this._countdownTimer > 1.2) {
          if (this._lastCountdownStep !== 2) {
            this._lastCountdownStep = 2;
            this._hud.showCountdown('2', '#00e5ff');
            this._audio.play('ui_click');
          }
        } else if (this._countdownTimer > 0.0) {
          if (this._lastCountdownStep !== 1) {
            this._lastCountdownStep = 1;
            this._hud.showCountdown('1', '#fbbf24');
            this._audio.play('ui_click');
          }
        } else if (this._countdownTimer > -0.6) {
          if (this._lastCountdownStep !== 0) {
            this._lastCountdownStep = 0;
            this._hud.showCountdown('FIGHT!', '#4ade80');
            this._audio.play('round_win');
            this._juice.shake(0.08, 8);
            this._hud.hideCountdown(1000);
          }
        } else {
          this._phase = 'playing';
          this._roundTimer = GAMEPLAY.match.roundTime;
        }
      }

      // Camera orientation, viewmodel and scene rendering remain active
      this._camera.update(
        this._player.body.position,
        false,
        false,
        dt,
        this._scene
      );

      // Juice effects update
      this._juice.update(dt);

      // Keep bot position synced or interpolate remote opponent
      if (this._bot) {
        this._opponent.mesh.position.copy(this._opponent.body.position);
        this._opponent.updateVisuals(dt);
      } else if (this._hasReceivedNetworkTransform) {
        // Interpolate remote opponent even during countdown
        this._remoteInterpolator.interpolate(
          this._targetPosition,
          this._opponentLook,
          this._opponentState
        );
        this._opponent.mesh.position.lerp(this._targetPosition, Math.min(1, dt * 25));
        _eulerYaw.set(0, this._opponentLook.yaw, 0, 'YXZ');
        this._targetQuaternion.setFromEuler(_eulerYaw);
        this._opponent.mesh.quaternion.slerp(this._targetQuaternion, Math.min(1, dt * 25));
        this._opponent.body.position.copy(this._opponent.mesh.position);
        this._opponent.updateVisuals(dt);
      }

      // Stream look orientation & falling/grounded position to peer continuously
      this._netSendTimer += dt;
      if (this._netSendTimer >= 0.033) {
        this._netSendTimer = 0;
        this._net.sendPositionUpdate({
          x: this._player.body.position.x,
          y: this._player.body.position.y,
          z: this._player.body.position.z,
          vx: this._player.body.velocity.x,
          vy: this._player.body.velocity.y,
          vz: this._player.body.velocity.z,
          yaw: this._camera.yaw,
          pitch: this._camera.pitch,
          isSliding: false,
        });

        if (this._net.role === 'host') {
          const nowSec = performance.now() * 0.001;
          this._net.sendWorldSnapshot({
            seq: Math.floor(performance.now()),
            timestamp: nowSec,
            hostPlayer: {
              x: this._player.body.position.x,
              y: this._player.body.position.y,
              z: this._player.body.position.z,
              vx: this._player.body.velocity.x,
              vy: this._player.body.velocity.y,
              vz: this._player.body.velocity.z,
              yaw: this._camera.yaw,
              pitch: this._camera.pitch,
              health: this._player.health,
              isSliding: false,
              isDashing: false,
              hitCounter: this._player.hitCounter,
            },
            guestPlayer: {
              x: this._opponent.body.position.x,
              y: this._opponent.body.position.y,
              z: this._opponent.body.position.z,
              vx: this._opponent.body.velocity.x,
              vy: this._opponent.body.velocity.y,
              vz: this._opponent.body.velocity.z,
              yaw: this._lastGuestLook.yaw,
              pitch: this._lastGuestLook.pitch,
              health: this._opponent.health,
              isSliding: this._opponent.isSliding,
              isDashing: false,
              hitCounter: this._opponent.hitCounter,
            },
            knives: [],
            scoreHost: this._roundsYou,
            scoreGuest: this._roundsOpp,
            roundTimer: this._roundTimer,
            phase: this._phase,
          });
        } else if (this._net.role === 'guest') {
          this._net.sendClientInput(IDLE_INPUT_STATE, this._camera);
        }
      }

      // Update HUD keeping round timer stationary at 1:30
      this._hud.update(
        this._player, this._roundsYou, this._roundsOpp,
        Math.max(0, this._roundTimer), this._camera.pov,
        0,
        this._save.data.stats.winStreak, dt
      );

      // Lock player inputs during countdown
      this._input.state.jump = false;
      this._input.state.throwKnife = false;
      this._input.state.melee = false;
      this._input.state.slide = false;
      this._input.flush();
      return;
    }

    if (this._phase === 'roundEnd' || this._phase === 'matchEnd') {
      this._audio.updateFootsteps(0, false, dt);
      this._roundEndTimer -= dt;
      if (this._roundEndTimer <= 0 && this._phase === 'roundEnd') {
        this._respawnRound();
      }
      if (this._phase === 'matchEnd' && this._roundEndTimer <= 0) {
        this._phase = 'banner'; // terminal state so callback fires only once
        this._onMatchEnd?.(this._matchResult!);
      }
      return;
    }

    // ── Playing ─────────────────────────────────────────────────────────────
    if (this._juice.isHitStopped) {
      // Hit-stop freeze frame: pause world simulation, continue camera shake & juice
      this._audio.updateFootsteps(0, false, dt);
      this._juice.update(dt);
      this._camera.update(
        this._player.body.position,
        false,
        false,
        dt,
        this._scene
      );
      this._hud.update(
        this._player, this._roundsYou, this._roundsOpp,
        Math.max(0, this._roundTimer), this._camera.pov,
        this._combat ? this._combat.throwCooldownRatio : 0,
        this._save.data.stats.winStreak, dt
      );
      this._input.flush();
      return;
    }

    // Isolate player-driven inputs: only accept controls when locked, focused, and settings closed
    const isInputActive = this._camera.controls.isLocked && !this._hud.isSettingsOpen;
    const activeInput = isInputActive ? this._input.state : IDLE_INPUT_STATE;

    const timeScale = this._juice.getTimeScale();
    const effectiveDt = dt * timeScale;

    // Tactical Footsteps audio tied directly to movement velocity
    const hSpeed = Math.hypot(this._player.body.velocity.x, this._player.body.velocity.z);
    this._audio.updateFootsteps(hSpeed, this._player.body.onGround, effectiveDt);

    // Arena dynamic update (e.g. outer perimeter rings collapse every 10s)
    this._arena.update?.(effectiveDt, this._scene, this._collidables);

    // Local player — full controller update (includes gravity + friction + idle deceleration)
    this._player.updateLocal(activeInput, this._camera, effectiveDt);

    // Motion blur / ribbon trails behind sliding players
    this._juice.emitTrail(this._player.body.position, false, this._player.isSliding, effectiveDt);
    this._juice.emitTrail(this._opponent.body.position, false, this._opponent.isSliding, effectiveDt);

    // Combat system update (viewmodel, left-click throw, melee slash, hit scaling)
    this._combat.update(
      effectiveDt,
      this._player,
      this._opponent,
      activeInput,
      this._knives,
      this._collidableMeshes
    );

    // Tick guest cooldowns
    this._guestThrowCooldown = Math.max(0, this._guestThrowCooldown - effectiveDt);
    this._guestMeleeCooldown = Math.max(0, this._guestMeleeCooldown - effectiveDt);

    // Fixed-timestep sub-stepping for physics and bot AI (Clamped delta time)
    this._physics.update(effectiveDt, (fixedDt) => {
      this._player.body.previousPosition.copy(this._player.body.position);
      this._physics.step(this._player.body, fixedDt);
      this._player.updateBoundingBox();

      if (!this._bot && this._net.role === 'host') {
        if (this._lastGuestInput) {
          this._opponent.updateLocal(this._lastGuestInput, this._lastGuestLook, fixedDt);
        }
        this._opponent.body.previousPosition.copy(this._opponent.body.position);
        this._physics.step(this._opponent.body, fixedDt);
        this._opponent.updateBoundingBox();
      }

      if (this._bot) {
        this._bot.player.body.previousPosition.copy(this._bot.player.body.position);
        this._bot.update(fixedDt, this._player, this._knives, this._collidableMeshes);
        this._physics.step(this._bot.player.body, fixedDt);
        this._bot.player.updateBoundingBox();
      }
    });

    // ── Opponent Network Interpolation ──
    if (!this._bot && this._hasReceivedNetworkTransform) {
      this._remoteInterpolator.interpolate(
        this._targetPosition,
        this._opponentLook,
        this._opponentState,
        this._targetQuaternion
      );
      this._opponent.mesh.position.copy(this._targetPosition);
      this._opponent.mesh.quaternion.copy(this._targetQuaternion);
      this._opponent.mesh.rotation.x = 0;
      this._opponent.mesh.rotation.z = 0;
      this._opponent.body.position.copy(this._targetPosition);
      this._opponent.body.previousPosition.copy(this._targetPosition);
      if (this._opponentState.isSliding !== undefined) {
        this._opponent.isSliding = this._opponentState.isSliding;
      }
      this._opponent.updateVisuals(effectiveDt);
    } else if (this._bot) {
      this._opponent.mesh.position.copy(this._opponent.body.position);
      this._opponent.updateVisuals(effectiveDt);
    }

    // ── Network Streaming at 30Hz (every 33ms) ─────────────────────────────
    this._netSendTimer += effectiveDt;
    if (this._netSendTimer >= 0.033) { // 30Hz
      this._netSendTimer = 0;
      const nowSec = performance.now() * 0.001;

      // Compact transform update (always emitted even when unfocused)
      this._net.sendPositionUpdate({
        x: this._player.body.position.x,
        y: this._player.body.position.y,
        z: this._player.body.position.z,
        vx: this._player.body.velocity.x,
        vy: this._player.body.velocity.y,
        vz: this._player.body.velocity.z,
        yaw: this._camera.yaw,
        pitch: this._camera.pitch,
        isSliding: this._player.isSliding,
      });

      if (this._net.role === 'host') {
        _activeKnifeSnapshots.length = 0;
        let snapIdx = 0;
        for (let i = 0; i < this._knives.length && snapIdx < MAX_SNAPSHOT_KNIVES; i++) {
          const k = this._knives[i];
          if (!k.done) {
            const snap = _knifeSnapshotsPool[snapIdx++];
            snap.id = snapIdx;
            snap.x = k.mesh.position.x;
            snap.y = k.mesh.position.y;
            snap.z = k.mesh.position.z;
            snap.vx = k.velocity.x;
            snap.vy = k.velocity.y;
            snap.vz = k.velocity.z;
            snap.ownerIsHost = k.owner === this._player;
            snap.done = k.done;
            snap.skin = k.skinName;
            _activeKnifeSnapshots.push(snap);
          }
        }

        this._net.sendWorldSnapshot({
          seq: Math.floor(performance.now()),
          timestamp: nowSec,
          hostPlayer: {
            x: this._player.body.position.x,
            y: this._player.body.position.y,
            z: this._player.body.position.z,
            vx: this._player.body.velocity.x,
            vy: this._player.body.velocity.y,
            vz: this._player.body.velocity.z,
            yaw: this._camera.yaw,
            pitch: this._camera.pitch,
            health: this._player.health,
            isSliding: this._player.isSliding,
            isDashing: false,
            hitCounter: this._player.hitCounter,
          },
          guestPlayer: {
            x: this._opponent.body.position.x,
            y: this._opponent.body.position.y,
            z: this._opponent.body.position.z,
            vx: this._opponent.body.velocity.x,
            vy: this._opponent.body.velocity.y,
            vz: this._opponent.body.velocity.z,
            yaw: this._lastGuestLook.yaw,
            pitch: this._lastGuestLook.pitch,
            health: this._opponent.health,
            isSliding: this._opponent.isSliding,
            isDashing: false,
            hitCounter: this._opponent.hitCounter,
          },
          knives: _activeKnifeSnapshots,
          scoreHost: this._roundsYou,
          scoreGuest: this._roundsOpp,
          roundTimer: this._roundTimer,
          phase: this._phase,
        });
      } else if (this._net.role === 'guest') {
        this._net.sendClientInput(activeInput, this._camera);
      }
    }

    // Knife updates from pre-built pool with Continuous Collision Detection
    for (let i = 0; i < this._knives.length; i++) {
      const knife = this._knives[i];
      if (!knife.done) {
        knife.update(effectiveDt, this._targets, this._collidableMeshes);
      }
    }

    // Camera — PointerLockControls already applied rotation.
    // We only need to set position.
    this._camera.update(
      this._player.body.position,
      this._player.isMoving,
      this._player.isSliding,
      effectiveDt,
      this._scene
    );

    // Juice (updates with real dt so shake & particles decay smoothly)
    this._juice.update(dt);

    // Round timer: driven locally in solo mode, server-authoritative in multiplayer
    if (this._net.role === 'solo') {
      this._roundTimer -= effectiveDt;
    }

    // ── Debounce fall timers ──────────────────────────────────────────────
    this._playerFallCooldown = Math.max(0, this._playerFallCooldown - effectiveDt);
    this._opponentFallCooldown = Math.max(0, this._opponentFallCooldown - effectiveDt);

    // ── Ring-Out & Split Gap Death Check (falling off edge into the abyss) ──
    const isSplitMap = this._arena.id === 'split';
    const isInsideSplitGap = (pos: THREE.Vector3) => {
      if (!isSplitMap) return false;
      // Void gap: between x = -2.65 and +2.65, not on bridges (z = -5 or z = +5 within +/- 1.45)
      const inXGap = Math.abs(pos.x) < 2.65;
      const onBridge = (Math.abs(pos.z - (-5.0)) <= 1.45 || Math.abs(pos.z - 5.0) <= 1.45) && pos.y >= -0.2;
      return inXGap && !onBridge && pos.y < -0.3;
    };

    const isPlayerOut = this._player.body.position.y < -3.0 || isInsideSplitGap(this._player.body.position) || isNaN(this._player.body.position.y);
    if (isPlayerOut) {
      // 1. Explicitly reset all physics velocities to zero before repositioning the body
      this._player.body.velocity.set(0, 0, 0);
      this._player.body.angularVelocity.set(0, 0, 0);
      this._player.slideVelocity.set(0, 0, 0);
      this._player.body.position.copy(_spawnPlayerPos);
      this._player.body.previousPosition.copy(_spawnPlayerPos);
      this._player.mesh.position.copy(_spawnPlayerPos);
      this._player.body.onGround = true;

      // 2. Teleport camera cleanly to spawn
      this._camera.snapToSpawn(_spawnPlayerPos, this._camera.yaw);

      // 3. Reset weapon visibility, attack states, and snap to camera idle position
      this._combat.resetWeaponState();

      // 4. Debounced death & round-end notification (prevents repeated frame triggers / loops)
      if (this._playerFallCooldown <= 0) {
        this._playerFallCooldown = 1.5;
        if (!this._player.isDead && this._phase === 'playing') {
          this._onPlayerDeath?.();
          this._player.takeDamage(100);
          this._hud.addKillFeedEntry('💀 You fell off into the abyss!', '#ef4444');
          if (this._net.role !== 'solo') {
            const oppRole = this._net.role === 'host' ? 'guest' : 'host';
            this._net.sendRoundEnd({ winnerRole: oppRole, round: this._roundsYou + this._roundsOpp + 1 });
          }
        }
      }
    }

    const isOpponentOut = this._opponent.body.position.y < -3.0 || isInsideSplitGap(this._opponent.body.position) || isNaN(this._opponent.body.position.y);
    if (isOpponentOut) {
      // 1. Explicitly reset all physics velocities to zero before repositioning the body
      this._opponent.body.velocity.set(0, 0, 0);
      this._opponent.body.angularVelocity.set(0, 0, 0);
      this._opponent.slideVelocity.set(0, 0, 0);
      this._opponent.body.position.copy(_spawnOppPos);
      this._opponent.body.previousPosition.copy(_spawnOppPos);
      this._opponent.mesh.position.copy(_spawnOppPos);
      this._opponent.body.onGround = true;

      // 2. Debounced death & round-end notification
      if (this._opponentFallCooldown <= 0) {
        this._opponentFallCooldown = 1.5;
        if (!this._opponent.isDead && this._phase === 'playing') {
          this._opponent.takeDamage(100);
          const oppName = this._bot ? this._bot.name : 'Opponent';
          this._hud.addKillFeedEntry(`💥 ${oppName} fell into the abyss!`, '#4ade80');
          if (this._net.role !== 'solo') {
            this._net.sendRoundEnd({ winnerRole: this._net.role as ('host' | 'guest'), round: this._roundsYou + this._roundsOpp + 1 });
          }
        }
      }
    }

    // ── Round end check (solo mode) ───────────────────────────────────────
    if (this._net.role === 'solo') {
      let roundEnded = false;
      let youWonRound = false;

      if (this._player.isDead) {
        roundEnded = true; youWonRound = false;
      } else if (this._opponent.isDead) {
        roundEnded = true; youWonRound = true;
      } else if (this._roundTimer <= 0) {
        if (this._player.health === this._opponent.health && this._roundsYou === this._roundsOpp) {
          this._endMatchDraw();
          return;
        }
        roundEnded = true;
        youWonRound = this._player.health >= this._opponent.health;
      }

      if (roundEnded) this._endRound(youWonRound);
    }

    // HUD
    this._hud.update(
      this._player, this._roundsYou, this._roundsOpp,
      Math.max(0, this._roundTimer), this._camera.pov,
      this._combat.throwCooldownRatio,
      this._save.data.stats.winStreak,
      effectiveDt
    );

    this._input.flush();
  }

  private _endMatchDraw(scores?: any) {
    if (this._hasEndedMatch) return;
    this._hasEndedMatch = true;
    this._phase = 'matchEnd';
    if (scores) {
      if (this._net.role === 'host') {
        this._roundsYou = scores.host ?? this._roundsYou;
        this._roundsOpp = scores.guest ?? this._roundsOpp;
      } else if (this._net.role === 'guest') {
        this._roundsYou = scores.guest ?? this._roundsYou;
        this._roundsOpp = scores.host ?? this._roundsOpp;
      }
    }
    this._matchResult = {
      youWon: false,
      isDraw: true,
      yourRounds: this._roundsYou,
      oppRounds: this._roundsOpp,
    };
    this._roundEndTimer = 0;
    this._player.body.velocity.set(0, 0, 0);
    this._opponent.body.velocity.set(0, 0, 0);

    this._hud.showRoundResult(false, true);
    this._hud.addKillFeedEntry('🤝 Match ended in a DRAW (Time Expired)', '#facc15');

    // Streak Safety: Win streak is preserved on draw, not reset
    this._save.autoSave();

    this._camera.controls.unlock();
    try { document.exitPointerLock?.(); } catch (_) {}
    document.body.style.cursor = 'default';
    this._hud.setVisible(false);
    this._audio.play('ui_click');
    this._juice.shake(0.06, 6);
    this._onMatchEnd?.(this._matchResult);
  }

  private _endMatchByForfeit() {
    if (this._hasEndedMatch) return;
    this._hasEndedMatch = true;
    this._phase = 'matchEnd';
    this._matchResult = {
      youWon: true,
      yourRounds: GAMEPLAY.match.roundsToWin,
      oppRounds: this._roundsOpp,
      forfeit: true,
    };
    this._roundEndTimer = 0;
    this._player.body.velocity.set(0, 0, 0);
    this._opponent.body.velocity.set(0, 0, 0);
    this._save.incrementStat('wins');
    this._save.incrementStat('winStreak');
    this._save.autoSave();
    this._camera.controls.unlock();
    try { document.exitPointerLock?.(); } catch (_) {}
    document.body.style.cursor = 'default';
    this._hud.setVisible(false);
    this._audio.play('round_win');
    this._juice.shake(0.12, 12);
    this._onMatchEnd?.(this._matchResult);
  }

  private _endRound(youWon: boolean) {
    if (youWon) this._roundsYou++; else this._roundsOpp++;
    this._hud.showRoundResult(youWon);
    const oppName = this._bot ? this._bot.name : 'Opponent';
    this._hud.addKillFeedEntry(
      youWon ? `✔ You defeated ${oppName}` : `✘ ${oppName} won the round`,
      youWon ? '#4ade80' : '#ef4444'
    );
    this._audio.play(youWon ? 'round_win' : 'round_lose');
    this._juice.shake(youWon ? 0.08 : 0.18, 8, 0.03);

    const needed = GAMEPLAY.match.roundsToWin;
    if (this._roundsYou >= needed || this._roundsOpp >= needed) {
      if (this._hasEndedMatch) return;
      this._hasEndedMatch = true;
      this._phase = 'matchEnd';
      this._matchResult = {
        youWon: this._roundsYou >= needed,
        yourRounds: this._roundsYou,
        oppRounds: this._roundsOpp,
      };
      this._roundEndTimer = 0;
      this._player.body.velocity.set(0, 0, 0);
      this._opponent.body.velocity.set(0, 0, 0);
      if (this._matchResult.youWon) {
        this._save.incrementStat('wins');
        this._save.incrementStat('winStreak');
      } else {
        this._save.incrementStat('losses');
        this._save.setStat('winStreak', 0);
      }
      this._save.autoSave();
      // Instant pointer lock release & cursor unlock
      this._camera.controls.unlock();
      try { document.exitPointerLock?.(); } catch (_) {}
      document.body.style.cursor = 'default';
      this._hud.setVisible(false);
      this._onMatchEnd?.(this._matchResult);
    } else {
      // Trigger 0.25x slow motion for 0.6 seconds
      this._juice.startSlowMo(0.25, 0.6);
      // Snap camera to track the falling/defeated opponent briefly
      this._camera.trackTarget(this._opponent.body.position, 1.0);
      this._phase = 'roundEnd';
      this._roundEndTimer = GAMEPLAY.match.respawnDelay;
    }
  }

  private _respawnRound() {
    this._arena.reset?.();
    const spawns = this._arena.spawnPoints;
    const isGuest = this._net.role === 'guest';
    if (this._net.serverSpawns) {
      _spawnPlayerPos.set(
        this._net.serverSpawns.local.x,
        typeof this._net.serverSpawns.local.y === 'number' ? Math.max(0.0, Math.min(this._net.serverSpawns.local.y, 1.0)) : 0.05,
        this._net.serverSpawns.local.z
      );
      _spawnOppPos.set(
        this._net.serverSpawns.remote.x,
        typeof this._net.serverSpawns.remote.y === 'number' ? Math.max(0.0, Math.min(this._net.serverSpawns.remote.y, 1.0)) : 0.05,
        this._net.serverSpawns.remote.z
      );
    } else {
      const p1 = spawns[isGuest ? 1 : 0] || spawns[0];
      const p2 = spawns[isGuest ? 0 : 1] || spawns[1];
      _spawnPlayerPos.set(p1.x, typeof p1.y === 'number' ? Math.max(0.0, Math.min(p1.y, 1.0)) : 0.05, p1.z);
      _spawnOppPos.set(p2.x, typeof p2.y === 'number' ? Math.max(0.0, Math.min(p2.y, 1.0)) : 0.05, p2.z);
    }

    const initialPlayerYaw = this._net.serverSpawns?.local?.yaw ?? (isGuest ? -Math.PI / 2 : Math.PI / 2);
    const initialOppYaw = this._net.serverSpawns?.remote?.yaw ?? (isGuest ? Math.PI / 2 : -Math.PI / 2);

    this._player.respawn(_spawnPlayerPos, initialPlayerYaw);
    this._opponent.respawn(_spawnOppPos, initialOppYaw);
    this._hud.resetHealth(100);
    this._onPlayerRespawn?.();
    this._targetPosition.copy(_spawnOppPos);
    _eulerYaw.set(0, initialOppYaw, 0, 'YXZ');
    this._targetQuaternion.setFromEuler(_eulerYaw);
    this._remoteInterpolator.clear();
    this._remoteInterpolator.push({
      x: _spawnOppPos.x,
      y: _spawnOppPos.y,
      z: _spawnOppPos.z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: initialOppYaw,
      pitch: 0,
      isSliding: false,
      timestamp: performance.now() * 0.001,
    });

    // Snap camera strictly to designated spawn coordinates and orientation
    this._camera.snapToSpawn(_spawnPlayerPos, initialPlayerYaw);
    this._combat?.resetWeaponState();
    this._bot?.reset(_spawnOppPos);
    this._bot?.setDifficulty(this._save.data.stats.winStreak);
    clearAllProjectiles();
    this._input.flush();

    // Immediately synchronize peer with authoritative zero-velocity transform
    this._net.sendPositionUpdate({
      x: _spawnPlayerPos.x,
      y: _spawnPlayerPos.y,
      z: _spawnPlayerPos.z,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: initialPlayerYaw,
      pitch: 0,
      isSliding: false,
    });

    if (this._net.role === 'solo') {
      this._startCountdown();
    } else {
      this._phase = 'countdown';
      this._roundTimer = 90;
      const totalRoundsPlayed = this._roundsYou + this._roundsOpp;
      const currentRoundNum = totalRoundsPlayed + 1;
      this._hud.showRoundBanner(currentRoundNum, this._roundsYou, this._roundsOpp);
    }
  }

  render() {
    const now = performance.now();
    const renderDt = Math.min((now - this._lastRenderTime) * 0.001, 0.05);
    this._lastRenderTime = now;

    const alpha = this._physics.alpha;

    // Interpolate local player visual mesh between previous and current physics state
    if (this._player) {
      this._player.interpolateVisuals(alpha);
      this._player.mesh.rotation.y = this._camera.yaw;
      this._player.mesh.rotation.x = 0;
      this._player.mesh.rotation.z = 0;
    }

    // Interpolate bot opponent visual mesh between previous and current physics state
    if (this._bot && this._opponent) {
      this._opponent.interpolateVisuals(alpha);
    }

    // Advanced Network Snapshot Buffer Interpolation (Exact render time timestamp sync at 100+ FPS)
    if (!this._bot && this._hasReceivedNetworkTransform && this._opponent) {
      this._remoteInterpolator.interpolate(
        this._targetPosition,
        this._opponentLook,
        this._opponentState,
        this._targetQuaternion
      );
      this._opponent.mesh.position.copy(this._targetPosition);
      this._opponent.mesh.quaternion.copy(this._targetQuaternion);
      this._opponent.mesh.rotation.x = 0;
      this._opponent.mesh.rotation.z = 0;
      this._opponent.body.position.copy(this._opponent.mesh.position);
      this._opponent.body.previousPosition.copy(this._opponent.mesh.position);
      if (this._opponentState.isSliding !== undefined) {
        this._opponent.isSliding = this._opponentState.isSliding;
      }
      this._opponent.updateVisuals(renderDt);
    }

    // Update camera using smoothly interpolated player mesh position for 144Hz+ rendering
    if (this._player) {
      this._camera.update(
        this._player.mesh.position,
        this._player.isMoving,
        this._player.isSliding,
        renderDt,
        this._scene
      );
    }

    this._renderer.render(this._scene, this._camera.camera);
  }

  onResize(w: number, h: number) {
    this._camera.onResize(w, h);
  }

  dispose() {
    this._hud.setVisible(false);
    const ch = document.getElementById('crosshair');
    if (ch) ch.style.display = 'none';
    const hudCh = document.getElementById('hud-crosshair');
    if (hudCh) hudCh.style.display = 'none';
    if (this._canvas && this._onCanvasClick) {
      this._canvas.removeEventListener('click', this._onCanvasClick);
    }
    if (this._onKeyDown) {
      window.removeEventListener('keydown', this._onKeyDown);
    }
    this._camera.controls.unlock();
    try { document.exitPointerLock?.(); } catch (_) {}
    document.body.style.cursor = 'default';
    this._camera.dispose();
    this._combat.dispose();
    this._player.dispose();
    this._opponent.dispose();
    this._arena.dispose?.();
    for (const k of knifePool) k.recycle();
  }
}
