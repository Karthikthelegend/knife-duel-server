/**
 * NetSystem — Real-time 1v1 online multiplayer using scalable Node.js + Socket.io backend.
 *
 * Architecture:
 * 1. BACKEND INTEGRATION:
 *  - Connects to lightweight Node.js + Express + Socket.io server.
 *  - CORS enabled, automatic localhost / production origin resolution.
 *  - Low memory footprint deployable on free tiers (Render, Railway, Heroku).
 *
 * 2. GLOBAL MATCHMAKING QUEUE:
 *  - Emits 'join_queue' when Quick Match is clicked.
 *  - Server FIFO matching pairs players into isolated UUID room sessions.
 *  - 7-second seamless Bot Fallback (server instructs client to duel AI bot if queue waits >7s).
 *
 * 3. ISOLATED 1v1 ROOM MANAGEMENT:
 *  - Host & Guest isolated in dedicated room via socket.join(roomId).
 *  - Authoritative room state managed on server.
 *  - Events (client_input, world_snapshot, knife_thrown, player_hit, position_update)
 *    are broadcast strictly to roomId.
 *
 * 4. PLAY WITH FRIEND:
 *  - 4-character room codes (e.g. 'K9X2') with direct URL join (?room=K9X2).
 *
 * 5. DISCONNECT RESILIENCE & INTERPOLATION:
 *  - NetInterpolator provides 100ms smooth lerp buffer to eliminate jitter.
 *  - Automatic victory award if opponent disconnects.
 */

import * as THREE from 'three';
import { io, Socket } from 'socket.io-client';
import { GAMEPLAY } from '../config/gameplay';
import type { InputState } from './input';
import type { PlayerLookCamera } from '../entities/Player';

export type NetRole = 'host' | 'guest' | 'solo';

// ── Network Packets ──────────────────────────────────────────────────────────

export interface ClientInputPacket {
  seq: number;
  input: {
    forward: boolean;
    backward: boolean;
    left: boolean;
    right: boolean;
    jump: boolean;
    dash: boolean;
    slide: boolean;
    throwKnife: boolean;
    melee: boolean;
  };
  yaw: number;
  pitch: number;
  timestamp: number;
  skin?: string;
}

export interface PlayerNetState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  health: number;
  isSliding: boolean;
  isDashing: boolean;
  hitCounter: number;
}

export interface KnifeNetState {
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
}

export interface HostWorldSnapshot {
  seq: number;
  timestamp: number;
  hostPlayer: PlayerNetState;
  guestPlayer: PlayerNetState;
  knives: KnifeNetState[];
  scoreHost: number;
  scoreGuest: number;
  roundTimer: number;
  phase: string;
}

export interface NetMessage<T = unknown> {
  type: string;
  payload: T;
  seq?: number;
  timestamp?: number;
}

type EventHandler<T = any> = (data: T) => void;

// ── Advanced Snapshot Buffer (Zero-Allocation Interpolation) ────────────────
const _interpEuler = new THREE.Euler(0, 0, 0, 'YXZ');

export interface NetTransformSample {
  timestamp: number;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  quaternion: THREE.Quaternion;
  yaw: number;
  pitch: number;
  isSliding: boolean;
}

export interface SpawnCoord {
  x: number;
  y: number;
  z: number;
  yaw?: number;
}

export interface ServerSpawnPoints {
  local: SpawnCoord;
  remote: SpawnCoord;
}

export class NetInterpolator {
  private _buffer: NetTransformSample[] = [];
  private _pool: NetTransformSample[] = [];
  // 50ms responsive interpolation buffer window (masks server tick jitter & latency)
  private _bufferDuration = 0.050;
  private _hasSample = false;

  constructor() {
    // Pre-allocate 32 snapshot instances to eliminate per-frame GC allocations
    for (let i = 0; i < 32; i++) {
      this._pool.push({
        timestamp: 0,
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        quaternion: new THREE.Quaternion(),
        yaw: 0,
        pitch: 0,
        isSliding: false,
      });
    }
  }

  private _obtainSample(): NetTransformSample {
    return this._pool.pop() || {
      timestamp: 0,
      position: new THREE.Vector3(),
      velocity: new THREE.Vector3(),
      quaternion: new THREE.Quaternion(),
      yaw: 0,
      pitch: 0,
      isSliding: false,
    };
  }

  private _recycleSample(sample: NetTransformSample) {
    if (this._pool.length < 32) {
      this._pool.push(sample);
    }
  }

  push(sample: {
    x: number; y: number; z: number;
    vx: number; vy: number; vz: number;
    yaw: number; pitch: number;
    isSliding?: boolean;
    timestamp?: number;
  }) {
    if (isNaN(sample.x) || isNaN(sample.y) || isNaN(sample.z)) return;

    const time = sample.timestamp ?? (performance.now() * 0.001);

    // If teleport/large jump occurred (> 12m), clear buffer so player doesn't drag across arena
    if (this._buffer.length > 0) {
      const last = this._buffer[this._buffer.length - 1];
      const distSq = (sample.x - last.position.x) ** 2 + (sample.z - last.position.z) ** 2;
      if (distSq > 144) {
        while (this._buffer.length > 0) {
          this._recycleSample(this._buffer.pop()!);
        }
      }
    }

    const item = this._obtainSample();
    item.timestamp = time;
    item.position.set(sample.x, sample.y, sample.z);
    item.velocity.set(sample.vx || 0, sample.vy || 0, sample.vz || 0);
    item.yaw = sample.yaw;
    item.pitch = sample.pitch;
    item.isSliding = Boolean(sample.isSliding);
    _interpEuler.set(0, sample.yaw, 0, 'YXZ');
    item.quaternion.setFromEuler(_interpEuler);

    this._buffer.push(item);
    this._hasSample = true;

    // Prune samples older than 0.6 seconds back to object pool
    const cutoff = time - 0.6;
    while (this._buffer.length > 3 && this._buffer[0].timestamp < cutoff) {
      this._recycleSample(this._buffer.shift()!);
    }
  }

  /**
   * Advanced Snapshot Interpolation:
   * Interpolate remote player's position and rotation based on the exact render time
   * between the surrounding snapshots in the buffer.
   */
  interpolate(
    targetPosition: THREE.Vector3,
    targetRotation: { yaw: number; pitch?: number },
    outState?: { isSliding?: boolean },
    targetQuaternion?: THREE.Quaternion
  ): boolean {
    if (this._buffer.length === 0) return false;

    if (this._buffer.length === 1) {
      const single = this._buffer[0];
      targetPosition.copy(single.position);
      targetRotation.yaw = single.yaw;
      if (targetRotation.pitch !== undefined) targetRotation.pitch = single.pitch;
      if (outState) outState.isSliding = single.isSliding;
      if (targetQuaternion) targetQuaternion.copy(single.quaternion);
      return true;
    }

    const now = performance.now() * 0.001;
    const renderTime = now - this._bufferDuration;

    // If renderTime is earlier than our oldest sample: clamp to oldest
    if (renderTime <= this._buffer[0].timestamp) {
      const oldest = this._buffer[0];
      targetPosition.copy(oldest.position);
      targetRotation.yaw = oldest.yaw;
      if (targetRotation.pitch !== undefined) targetRotation.pitch = oldest.pitch;
      if (outState) outState.isSliding = oldest.isSliding;
      if (targetQuaternion) targetQuaternion.copy(oldest.quaternion);
      return true;
    }

    // If renderTime is ahead of newest sample: extrapolate forward with damped dead-reckoning
    const newest = this._buffer[this._buffer.length - 1];
    if (renderTime >= newest.timestamp) {
      const dt = Math.min(0.1, renderTime - newest.timestamp);
      // Damped extrapolation to avoid overshooting
      const damp = Math.max(0, 1 - dt * 2.5);
      targetPosition.copy(newest.position).addScaledVector(newest.velocity, dt * damp);
      targetRotation.yaw = newest.yaw;
      if (targetRotation.pitch !== undefined) targetRotation.pitch = newest.pitch;
      if (outState) outState.isSliding = newest.isSliding;
      if (targetQuaternion) targetQuaternion.copy(newest.quaternion);
      return true;
    }

    // Find the two surrounding snapshots [s0, s1] such that s0.timestamp <= renderTime <= s1.timestamp
    for (let i = 0; i < this._buffer.length - 1; i++) {
      const s0 = this._buffer[i];
      const s1 = this._buffer[i + 1];
      if (s0.timestamp <= renderTime && renderTime <= s1.timestamp) {
        const span = s1.timestamp - s0.timestamp;
        const alpha = span > 0.00001 ? Math.max(0, Math.min(1, (renderTime - s0.timestamp) / span)) : 0;

        // Smooth cubic ease position interpolation
        const smoothAlpha = alpha * alpha * (3 - 2 * alpha);
        targetPosition.lerpVectors(s0.position, s1.position, smoothAlpha);

        // Quaternion slerp for precise orientation
        if (targetQuaternion) {
          targetQuaternion.slerpQuaternions(s0.quaternion, s1.quaternion, alpha);
        }

        // Shortest arc angle interpolation for yaw
        let diff = (s1.yaw - s0.yaw) % (Math.PI * 2);
        if (diff > Math.PI) diff -= Math.PI * 2;
        if (diff < -Math.PI) diff += Math.PI * 2;
        targetRotation.yaw = s0.yaw + diff * alpha;

        if (targetRotation.pitch !== undefined) {
          targetRotation.pitch = THREE.MathUtils.lerp(s0.pitch, s1.pitch, alpha);
        }
        if (outState) {
          outState.isSliding = alpha > 0.5 ? s1.isSliding : s0.isSliding;
        }
        return true;
      }
    }

    return true;
  }

  clear() {
    while (this._buffer.length > 0) {
      this._recycleSample(this._buffer.pop()!);
    }
    this._hasSample = false;
  }

  get hasSample(): boolean {
    return this._hasSample;
  }
}

// ── Server URL Resolver ──────────────────────────────────────────────────────

// Default production backend URL for CrazyGames WSS hosting
export const PRODUCTION_BACKEND_URL = 'https://knife-duel-multiplayer.crazygames.com';

function getSocketServerUrl(): string {
  // 1. Explicit Vite environment variable (import.meta.env.VITE_SERVER_URL)
  const envUrl = (import.meta as any).env?.VITE_SERVER_URL;
  if (envUrl && typeof envUrl === 'string' && envUrl.trim().length > 0) {
    return envUrl.trim();
  }

  // 2. Query parameter (?server=https://...) or localStorage override for developer testing
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const queryServer = params.get('server');
    if (queryServer && queryServer.trim().startsWith('http')) return queryServer.trim();

    const savedServer = localStorage.getItem('knife_duel_server_url');
    if (savedServer && savedServer.trim().startsWith('http')) return savedServer.trim();

    // 3. Localhost development fallback ONLY when running on local machine
    if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
      return 'http://localhost:3001';
    }
  }

  // 4. Default to production backend URL, eliminating localhost hardcoding
  return PRODUCTION_BACKEND_URL;
}

// ── Main NetSystem ───────────────────────────────────────────────────────────

export class NetSystem {
  role: NetRole = 'solo';
  roomCode: string | null = null;
  roomId: string | null = null;
  opponentName = 'Opponent';
  selectedMap: string | null = null;
  playerName = 'Duelist';
  serverSpawns: ServerSpawnPoints | null = null;

  private _socket: Socket | null = null;
  private _handlers = new Map<string, EventHandler[]>();
  private _fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private _connected = false;
  private _isSearching = false;
  private _seq = 0;

  public get socketId(): string | undefined {
    return (this as any).socket?.id || (this as any)._socket?.id || (this as any).id;
  }

  constructor() {
    // Proactively initialize socket connection
    this._ensureSocket();
  }

  private _ensureSocket(): Socket {
    if (this._socket) return this._socket;

    const serverUrl = getSocketServerUrl();
    console.log(`[NetSystem] Initializing Socket.io connection to backend at: ${serverUrl}`);

    try {
      this._socket = io(serverUrl, {
        transports: ['websocket', 'polling'],
        autoConnect: true,
        reconnection: true,
        reconnectionAttempts: 10,
        reconnectionDelay: 1000,
        extraHeaders: {
          'bypass-tunnel-reminder': 'true',
        },
      });
    } catch (err) {
      console.error(`[NetSystem] Socket.io client creation failed for ${serverUrl}:`, err);
      this._socket = io({ autoConnect: false });
    }

    this._setupSocketListeners(this._socket, serverUrl);
    return this._socket;
  }

  private _setupSocketListeners(socket: Socket, serverUrl: string) {
    // ── Connection lifecycle & detailed error logging ───────────────────────
    socket.on('connect', () => {
      console.log(`[NetSystem] Connected to multiplayer server at ${serverUrl}! Socket ID: ${socket.id}`);
      this._emit('connect');
    });

    socket.on('connect_error', (err: any) => {
      console.error(
        `[NetSystem] connect_error: Cannot reach multiplayer backend server at "${serverUrl}". ` +
        `The server is offline, unreachable, or the tunnel URL has expired. Error:`,
        err?.message || err
      );
      this._emit('connect_error', err);
    });

    socket.on('disconnect', (reason: string) => {
      console.warn(
        `[NetSystem] disconnect: Disconnected from multiplayer backend server at "${serverUrl}". Reason: "${reason}". ` +
        `The multiplayer server is currently unreachable.`
      );
      this._connected = false;
      this._emit('disconnect', reason);
      this._emit('peer_disconnected', { reason });
    });

    socket.on('connect_timeout', () => {
      console.error(
        `[NetSystem] connect_timeout: Connection attempt to multiplayer backend server at "${serverUrl}" timed out. ` +
        `The backend server is unreachable.`
      );
      this._emit('connect_timeout');
    });

    socket.on('queue_status', (data: any) => {
      this._emit('queue_status', data);
    });

    socket.on('match_found', (data: {
      roomId: string;
      role: 'host' | 'guest';
      opponentName: string;
      mapId: string;
      round?: number;
      timer?: number;
      roomCode?: string;
      spawnPoints?: ServerSpawnPoints;
    }) => {
      console.log(`[NetSystem] Match Found! Room: ${data.roomId} | Role: ${data.role} | Opponent: ${data.opponentName}`);
      this.role = data.role;
      this.roomId = data.roomId;
      this.opponentName = data.opponentName || 'Online Opponent';
      this.selectedMap = data.mapId || null;
      if (data.roomCode) this.roomCode = data.roomCode;
      if (data.spawnPoints) this.serverSpawns = data.spawnPoints;
      this._connected = true;
      this._isSearching = false;

      if (this._fallbackTimer) {
        clearTimeout(this._fallbackTimer);
        this._fallbackTimer = null;
      }

      this._emit('peer_connected');
    });

    // 7-second seamless Bot Fallback notification from server
    socket.on('bot_fallback', (data: any) => {
      console.log('[NetSystem] Received server bot_fallback:', data);
      if (this._isSearching) {
        this._isSearching = false;
        this.role = 'solo';
        if (this._fallbackTimer) {
          clearTimeout(this._fallbackTimer);
          this._fallbackTimer = null;
        }
        this._emit('bot_fallback', data);
      }
    });

    // Server-authoritative match flow and state sync (countdown: 3, 2, 1, FIGHT, timers)
    socket.on('match_state_sync', (data: any) => {
      this._emit('match_state_sync', data);
    });

    socket.on('match-state-sync', (data: any) => {
      this._emit('match_state_sync', data);
    });

    socket.on('match-countdown', (data: any) => {
      this._emit('match-countdown', data);
      this._emit('match_state_sync', { phase: 'countdown', state: 'countdown', count: data?.count });
    });

    socket.on('match-start', (data: any) => {
      this._emit('match-start', data);
      this._emit('match_state_sync', { phase: 'playing', state: 'match-active', count: 0, timer: data?.timer ?? 90 });
    });

    // In-game packets forwarded from opponent in isolated room
    socket.on('client_input', (pkt: ClientInputPacket) => {
      this._emit('client_input', pkt);
    });

    socket.on('world_snapshot', (snap: HostWorldSnapshot) => {
      this._emit('world_snapshot', snap);
    });

    socket.on('knife_thrown', (data: any) => {
      this._emit('knife_thrown', data);
    });

    socket.on('player_state', (data: any) => {
      this._emit('player_state', data);
    });

    socket.on('player_hit', (data: any) => {
      this._emit('player_hit', data);
    });

    socket.on('health_update', (data: any) => {
      this._emit('health_update', data);
    });

    socket.on('round_win', (data: any) => {
      if (data?.spawnPoints) {
        if (this.role === 'host') {
          this.serverSpawns = { local: data.spawnPoints.host || data.spawnPoints.local, remote: data.spawnPoints.guest || data.spawnPoints.remote };
        } else if (this.role === 'guest') {
          this.serverSpawns = { local: data.spawnPoints.guest || data.spawnPoints.local, remote: data.spawnPoints.host || data.spawnPoints.remote };
        }
      }
      this._emit('round_win', data);
    });

    socket.on('match_over', (data: any) => {
      this._emit('match_over', data);
    });

    socket.on('match-over', (data: any) => {
      this._emit('match_over', data);
    });

    socket.on('match_draw', (data: any) => {
      this._emit('match_draw', data);
    });

    socket.on('match-draw', (data: any) => {
      this._emit('match_draw', data);
    });

    socket.on('player_melee', (data: any) => {
      this._emit('player_melee', data);
    });

    socket.on('position_update', (data: any) => {
      this._emit('position_update', data);
    });

    socket.on('round_end', (data: any) => {
      if (data?.spawnPoints) {
        if (this.role === 'host') {
          this.serverSpawns = { local: data.spawnPoints.host || data.spawnPoints.local, remote: data.spawnPoints.guest || data.spawnPoints.remote };
        } else if (this.role === 'guest') {
          this.serverSpawns = { local: data.spawnPoints.guest || data.spawnPoints.local, remote: data.spawnPoints.host || data.spawnPoints.remote };
        }
      }
      this._emit('round_end', data);
    });

    socket.on('rematch_started', (data: any) => {
      console.log('[NetSystem] Rematch started, room persisted:', data);
      if (data?.spawnPoints) {
        if (this.role === 'host') {
          this.serverSpawns = { local: data.spawnPoints.host || data.spawnPoints.local, remote: data.spawnPoints.guest || data.spawnPoints.remote };
        } else if (this.role === 'guest') {
          this.serverSpawns = { local: data.spawnPoints.guest || data.spawnPoints.local, remote: data.spawnPoints.host || data.spawnPoints.remote };
        }
      }
      this._emit('rematch_started', data);
    });

    socket.on('opponent_disconnected', (data: any) => {
      console.warn('[NetSystem] Opponent disconnected from room:', data);
      this._connected = false;
      this._emit('peer_disconnected', data);
    });
  }

  // ── Event Emitter ─────────────────────────────────────────────────────────

  on<T = any>(event: string, handler: EventHandler<T>) {
    if (!this._handlers.has(event)) this._handlers.set(event, []);
    this._handlers.get(event)!.push(handler);
  }

  once<T = any>(event: string, handler: EventHandler<T>) {
    const wrapper: EventHandler<T> = (data: T) => {
      this.off(event, wrapper);
      handler(data);
    };
    this.on(event, wrapper);
  }

  off<T = any>(event: string, handler: EventHandler<T>) {
    const list = this._handlers.get(event);
    if (list) {
      this._handlers.set(event, list.filter(h => h !== handler));
    }
  }

  removeAllListeners(event?: string) {
    if (event) {
      this._handlers.delete(event);
    } else {
      this._handlers.clear();
    }
  }

  private _emit(event: string, data?: any) {
    this._handlers.get(event)?.slice().forEach(h => {
      try {
        h(data);
      } catch (err) {
        console.error(`Error in NetSystem event handler [${event}]:`, err);
      }
    });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 1. PLAY WITH FRIEND (4-CHARACTER ROOM CODE & DIRECT URL)
  // ═══════════════════════════════════════════════════════════════════════════

  generateRoomCode(): string {
    const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  /**
   * Host a private friend match with a 4-character room code on the server.
   */
  async hostFriend(customCode?: string): Promise<string> {
    this.disconnect();
    const code = (customCode ?? this.generateRoomCode()).toUpperCase();
    this.roomCode = code;
    const socket = this._ensureSocket();

    if (!socket.connected) {
      throw new Error('Cannot reach multiplayer server. Please check connection.');
    }

    return new Promise((resolve, reject) => {
      this.role = 'host';
      const timer = setTimeout(() => {
        if (!this.roomId) {
          reject(new Error('Cannot reach multiplayer server. Please check connection.'));
        }
      }, 5000);

      socket.emit('create_friend_room', {
        roomCode: code,
        playerName: this.playerName,
      }, (res: any) => {
        clearTimeout(timer);
        if (res?.roomId) this.roomId = res.roomId;
        resolve(code);
      });
    });
  }

  /**
   * Join a friend's private room using their 4-character code.
   */
  async joinFriend(code: string): Promise<void> {
    this.disconnect();
    const cleanCode = code.trim().toUpperCase();
    this.roomCode = cleanCode;
    const socket = this._ensureSocket();

    if (!socket.connected) {
      throw new Error('Cannot reach multiplayer server. Please check connection.');
    }

    return new Promise((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.disconnect();
          reject(new Error('Cannot reach multiplayer server. Please check connection.'));
        }
      }, 7000);

      socket.emit('join_friend_room', {
        roomCode: cleanCode,
        playerName: this.playerName,
      }, (res: any) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);

        if (res?.success) {
          this.role = 'guest';
          this.roomId = res.roomId;
          this._connected = true;
          resolve();
        } else {
          this.disconnect();
          if (!socket.connected) {
            reject(new Error('Cannot reach multiplayer server. Please check connection.'));
          } else {
            reject(new Error(res?.error || 'Could not join friend room. Check code & try again.'));
          }
        }
      });
    });
  }

  /** Backwards compatible aliases */
  host(timeoutSeconds = 7): Promise<string> {
    return this.hostFriend();
  }

  join(code: string): Promise<void> {
    return this.joinFriend(code);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. GLOBAL MATCHMAKING QUEUE (WITH 7-SECOND SEAMLESS BOT FALLBACK)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Quick matchmaking queue:
   * 1. Emits 'join_queue' to global FIFO matchmaking server.
   * 2. If paired with another player, receives 'match_found' and starts 1v1 match.
   * 3. 5-second Fallback: Server sends 'bot_fallback' if queue exceeds 5s,
   *    plus a local safety timer spawns AI Bot with zero error messages.
   */
  async startMatchmaking(timeoutSeconds = 5.5, region?: string, preferredMap?: string): Promise<void> {
    this.disconnect();
    this._isSearching = true;
    const socket = this._ensureSocket();

    // Client-side fail-safe fallback timer in case server is unreachable
    if (this._fallbackTimer) clearTimeout(this._fallbackTimer);
    this._fallbackTimer = setTimeout(() => {
      if (this._isSearching && !this._connected) {
        console.log('[NetSystem] Client fail-safe timer expired. Triggering bot fallback.');
        this._isSearching = false;
        this.role = 'solo';
        this.disconnect();
        this._emit('bot_fallback');
      }
    }, (timeoutSeconds + 0.2) * 1000);

    // Request queue placement from server
    socket.emit('join_queue', {
      playerName: this.playerName,
      region,
      preferredMap,
    });
  }

  /**
   * Leave matchmaking queue
   */
  leaveQueue() {
    this._isSearching = false;
    if (this._fallbackTimer) {
      clearTimeout(this._fallbackTimer);
      this._fallbackTimer = null;
    }
    this._socket?.emit('leave_queue');
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 3. PACKET DISPATCH & DATA TRANSMISSION
  // ═══════════════════════════════════════════════════════════════════════════

  /** Send generic typed packet */
  send<T = unknown>(type: string, payload: T) {
    if (!this._socket || !this._connected) return;
    this._socket.emit(type, payload);
  }

  /** Guest -> Host: Send 30Hz input packet */
  sendClientInput(input: InputState, camera: PlayerLookCamera) {
    if (this.role !== 'guest' || !this._connected || !this._socket) return;

    const packet: ClientInputPacket = {
      seq: this._seq++,
      input: {
        forward: input.forward,
        backward: input.backward,
        left: input.left,
        right: input.right,
        jump: input.jump,
        dash: input.dash ?? false,
        slide: input.slide,
        throwKnife: input.throwKnife,
        melee: input.melee,
      },
      yaw: camera.yaw,
      pitch: camera.pitch ?? 0,
      timestamp: performance.now() * 0.001,
      skin: localStorage.getItem('equippedKnife') || 'Default',
    };

    this._socket.emit('client_input', packet);
  }

  /** Host -> Guest: Broadcast authoritative world state snapshot */
  sendWorldSnapshot(snapshot: HostWorldSnapshot) {
    if (this.role !== 'host' || !this._connected || !this._socket) return;
    this._socket.emit('world_snapshot', snapshot);
  }

  /** Broadcast knife thrown in room with equipped skin and trail */
  sendKnifeThrown(data: { origin: { x: number; y: number; z: number }; dir: { x: number; y: number; z: number }; skin?: string; trail?: string }) {
    if (!this._connected || !this._socket) return;
    const payload = {
      ...data,
      skin: data.skin || localStorage.getItem('equippedKnife') || 'Default',
      trail: data.trail || localStorage.getItem('equippedTrail') || 'None',
    };
    this._socket.emit('knife_thrown', payload);
  }

  /** Broadcast player cosmetic/state update (e.g. skin) to opponent */
  sendPlayerState(data?: { skin?: string }) {
    if (!this._connected || !this._socket) return;
    const payload = {
      ...data,
      skin: data?.skin || localStorage.getItem('equippedKnife') || 'Default',
    };
    this._socket.emit('player_state', payload);
  }

  /** Broadcast standardized register_hit / player_hit to authoritative server */
  sendRegisterHit(data: { targetId?: string; targetRole?: string; type?: string; damage: number; hitZone?: string }) {
    if (!this._connected || !this._socket) return;
    const payload = {
      ...data,
      targetRole: data.targetRole || (this.role === 'host' ? 'guest' : 'host'),
      type: data.type || 'slash',
    };
    this._socket.emit('player-hit', payload);
    this._socket.emit('player_hit', payload);
    this._socket.emit('register_hit', payload);
    this._socket.emit('register-hit', payload);
  }

  /** Broadcast player hit in room (Server-Authoritative Damage Handling) */
  sendPlayerHit(data: { damage: number; targetId?: string; targetRole?: string; hitZone?: string; type?: string }) {
    if (!this._connected || !this._socket) return;
    const payload = {
      ...data,
      targetRole: data.targetRole || (this.role === 'host' ? 'guest' : 'host'),
      type: data.type || 'slash',
    };
    this._socket.emit('player-hit', payload);
    this._socket.emit('player_hit', payload);
    this._socket.emit('register_hit', payload);
    this._socket.emit('register-hit', payload);
  }

  /** Broadcast player melee slash */
  sendPlayerMelee(data: { hitZone?: string; damage?: number }) {
    if (!this._connected || !this._socket) return;
    this._socket.emit('player_melee', data);
  }

  /** Broadcast position update */
  sendPositionUpdate(data: { x: number; y: number; z: number; vx: number; vy: number; vz: number; yaw: number; pitch: number; isSliding?: boolean }) {
    if (!this._connected || !this._socket) return;
    this._socket.emit('position_update', data);
  }

  /** Broadcast round end */
  sendRoundEnd(data: { winnerRole: 'host' | 'guest'; round: number }) {
    if (!this._connected || !this._socket) return;
    this._socket.emit('round_end', data);
  }

  /** Request rematch in current room (room persistence across matches) */
  requestRematch() {
    if (!this._connected || !this._socket || !this.roomId) return;
    console.log(`[NetSystem] Emitting request_rematch for room ${this.roomId}`);
    this._socket.emit('request_rematch', { roomId: this.roomId });
    this._socket.emit('play_again', { roomId: this.roomId });
  }

  /** Join existing room directly by room code or room UUID */
  async joinRoom(targetRoom: string): Promise<void> {
    return this.joinFriend(targetRoom);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 4. DISCONNECT & CLEANUP
  // ═══════════════════════════════════════════════════════════════════════════

  disconnect() {
    this._isSearching = false;
    if (this._fallbackTimer) {
      clearTimeout(this._fallbackTimer);
      this._fallbackTimer = null;
    }

    if (this._socket) {
      if (this.roomId) {
        this._socket.emit('leave_room');
      }
      this._socket.emit('leave_queue');
    }

    this._connected = false;
    this.role = 'solo';
    this.roomCode = null;
    this.roomId = null;
    this.selectedMap = null;
    this.serverSpawns = null;
  }

  get isConnected(): boolean {
    return this._connected;
  }

  get isSocketConnected(): boolean {
    return Boolean(this._socket?.connected);
  }
}
