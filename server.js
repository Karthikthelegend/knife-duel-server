/**
 * CrazyGames 1v1 Knife Duel — Scalable Node.js + Socket.io Matchmaking Backend
 *
 * 1. FULL-STACK SETUP:
 *  - Express + Socket.io server in /server.
 *  - CORS enabled for Vite frontend (localhost:5173, etc.) and web deployments.
 *  - Lightweight footprint (<50MB RAM), deployable on free tiers (Render, Railway, Heroku).
 *
 * 2. GLOBAL MATCHMAKING QUEUE:
 *  - Global FIFO waitingQueue for Quick Match.
 *  - Pair waiting players into unique UUID roomIds.
 *  - Auto-removes disconnected players.
 *
 * 3. ISOLATED 1v1 ROOM MANAGEMENT:
 *  - socket.join(roomId) places players in isolated sessions.
 *  - Authoritative room state: { players, mapId, round: 1, timer: 90 }.
 *  - All game events (knife_thrown, player_hit, position_update) broadcast strictly within roomId.
 *
 * 4. "PLAY WITH FRIEND" INTEGRATION:
 *  - 4-character room codes (e.g. 'K9X2') with direct join.
 *
 * 5. SEAMLESS BOT FALLBACK:
 *  - 7-second queue timer automatically instructs client to spawn local AI bot.
 */

import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
const app = express();
const server = http.createServer(app);

// Enable reverse proxy trust for HTTPS and secure WebSocket (WSS) forwarding on CrazyGames
app.set('trust proxy', 1);

// Permitted origin patterns: *.crazygames.com, *.1001juegos.com, and localhost for development
const ALLOWED_ORIGIN_PATTERNS = [
  /^https?:\/\/([a-zA-Z0-9-]+\.)*crazygames\.com(:\d+)?$/,
  /^https?:\/\/([a-zA-Z0-9-]+\.)*1001juegos\.com(:\d+)?$/,
  /^https?:\/\/localhost(:\d+)?$/,
  /^https?:\/\/127\.0\.0\.1(:\d+)?$/,
];

function isOriginAllowed(origin) {
  // Allow requests without Origin header (e.g. native apps, curl, server-to-server health checks)
  if (!origin) return true;
  return ALLOWED_ORIGIN_PATTERNS.some((pattern) => pattern.test(origin));
}

const corsOptions = {
  origin: (origin, callback) => {
    if (isOriginAllowed(origin)) {
      callback(null, true);
    } else {
      console.warn(`[CORS Blocked] Origin not allowed: ${origin}`);
      callback(new Error(`Not allowed by CORS: ${origin}`));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'bypass-tunnel-reminder', 'x-requested-with', 'ngrok-skip-browser-warning'],
};

app.use(cors(corsOptions));
app.use(express.json());

// Initialize Socket.io server with WSS transport support and strict CORS origin validation
const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      if (isOriginAllowed(origin)) {
        callback(null, true);
      } else {
        console.warn(`[Socket.io CORS Blocked] Origin not allowed: ${origin}`);
        callback(new Error(`Not allowed by CORS: ${origin}`));
      }
    },
    methods: ['GET', 'POST', 'OPTIONS'],
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'bypass-tunnel-reminder', 'x-requested-with', 'ngrok-skip-browser-warning'],
  },
  transports: ['websocket', 'polling'], // WSS preferred for low-latency multiplayer
  allowUpgrades: true,
  allowEIO3: true,
  pingInterval: 10000,
  pingTimeout: 5000,
});

// ─────────────────────────────────────────────────────────────────────────────
// STATE & DATA STRUCTURES
// ─────────────────────────────────────────────────────────────────────────────

const ARENA_MAPS = ['compound', 'split'];

const MAP_SPAWNS = {
  compound: [
    { x: -14.0, y: 0.05, z: 0, yaw: Math.PI / 2 },
    { x: 14.0, y: 0.05, z: 0, yaw: -Math.PI / 2 },
  ],
  split: [
    { x: -9.0, y: 0.05, z: 0, yaw: Math.PI / 2 },
    { x: 9.0, y: 0.05, z: 0, yaw: -Math.PI / 2 },
  ],
};

function selectMap(preferred) {
  if (preferred && ARENA_MAPS.includes(preferred)) return preferred;
  return ARENA_MAPS[Math.floor(Math.random() * ARENA_MAPS.length)];
}

/** Global waiting queue for quick matchmaking: array of { socketId, socket, playerName, preferredMap, queuedAt, timeoutId } */
const waitingQueue = [];

/** Authoritative 1v1 match rooms: roomId -> roomState */
const rooms = new Map();

/** "Play with Friend" pending rooms: 4-char code -> { roomCode, roomId, hostSocketId, hostName, createdAt } */
const friendRooms = new Map();

/** Lookup: socketId -> roomId */
const socketToRoom = new Map();

// ─────────────────────────────────────────────────────────────────────────────
// REST HEALTH & METRICS ENDPOINTS
// ─────────────────────────────────────────────────────────────────────────────

app.get('/', (req, res) => {
  res.json({
    status: 'online',
    service: 'CrazyGames 1v1 Knife Duel Matchmaking Server',
    uptime: Math.floor(process.uptime()),
    onlineSockets: io.engine.clientsCount,
    waitingQueueSize: waitingQueue.length,
    activeRooms: rooms.size,
    pendingFriendRooms: friendRooms.size,
    timestamp: new Date().toISOString(),
  });
});

app.get('/health', (req, res) => {
  res.status(200).send('OK');
});

// ─────────────────────────────────────────────────────────────────────────────
// HELPER FUNCTIONS
// ─────────────────────────────────────────────────────────────────────────────

function removeFromQueue(socketId) {
  const idx = waitingQueue.findIndex((p) => p.socketId === socketId);
  if (idx !== -1) {
    const item = waitingQueue[idx];
    if (item.timeoutId) {
      clearTimeout(item.timeoutId);
      item.timeoutId = null;
    }
    waitingQueue.splice(idx, 1);
    return true;
  }
  return false;
}

function generate4CharCode() {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function cleanRoomTimers(room) {
  if (room.countdownInterval) {
    clearInterval(room.countdownInterval);
    room.countdownInterval = null;
  }
  if (room.timerInterval) {
    clearInterval(room.timerInterval);
    room.timerInterval = null;
  }
  if (room.roundEndTimeout) {
    clearTimeout(room.roundEndTimeout);
    room.roundEndTimeout = null;
  }
}

function startRoomCountdown(room) {
  cleanRoomTimers(room);
  room.phase = 'countdown';
  room.countdown = 3;
  room.timer = 90;

  for (const p of Object.values(room.players || {})) {
    p.health = 100;
    p.isDead = false;
    p.hitCounter = 0;
    p.lastDamageTime = 0;
    p.lastHitTime = 0;
    p.statusEffects = [];
    p.attachedProjectiles = [];
  }
  room.health = { host: 100, guest: 100 };

  const healthSync = {
    healths: { host: 100, guest: 100 },
    playerHealth: { host: 100, guest: 100 },
    health: 100,
    isDead: false,
  };
  io.to(room.roomId).emit('health_update', healthSync);
  io.to(room.roomId).emit('health-update', healthSync);
  io.to(room.roomId).emit('player_respawn', healthSync);
  io.to(room.roomId).emit('respawn', healthSync);

  const payload = {
    phase: 'countdown',
    state: 'countdown',
    count: 3,
    timer: 90,
    round: room.round || 1,
    scores: room.scores || { host: 0, guest: 0 },
  };

  io.to(room.roomId).emit('match_state_sync', payload);
  io.to(room.roomId).emit('match-state-sync', payload);
  io.to(room.roomId).emit('match-countdown', { count: 3 });

  room.countdownInterval = setInterval(() => {
    if (!rooms.has(room.roomId)) {
      cleanRoomTimers(room);
      return;
    }

    if (room.countdown === 3) {
      room.countdown = 2;
      const p = {
        phase: 'countdown',
        state: 'countdown',
        count: 2,
        timer: 90,
        round: room.round || 1,
        scores: room.scores || { host: 0, guest: 0 },
      };
      io.to(room.roomId).emit('match_state_sync', p);
      io.to(room.roomId).emit('match-state-sync', p);
      io.to(room.roomId).emit('match-countdown', { count: 2 });
    } else if (room.countdown === 2) {
      room.countdown = 1;
      const p = {
        phase: 'countdown',
        state: 'countdown',
        count: 1,
        timer: 90,
        round: room.round || 1,
        scores: room.scores || { host: 0, guest: 0 },
      };
      io.to(room.roomId).emit('match_state_sync', p);
      io.to(room.roomId).emit('match-state-sync', p);
      io.to(room.roomId).emit('match-countdown', { count: 1 });
    } else if (room.countdown === 1) {
      room.countdown = 0;
      room.phase = 'playing';
      if (room.countdownInterval) {
        clearInterval(room.countdownInterval);
        room.countdownInterval = null;
      }
      const p = {
        phase: 'playing',
        state: 'match-active',
        count: 0,
        text: 'FIGHT!',
        timer: 90,
        round: room.round || 1,
        scores: room.scores || { host: 0, guest: 0 },
      };
      io.to(room.roomId).emit('match_state_sync', p);
      io.to(room.roomId).emit('match-state-sync', p);
      io.to(room.roomId).emit('match-start', { timer: 90 });
      startRoomTimer(room);
    }
  }, 1000);
}

function startRoomTimer(room) {
  if (room.timerInterval) {
    clearInterval(room.timerInterval);
    room.timerInterval = null;
  }
  room.phase = 'playing';
  room.timer = 90;

  room.timerInterval = setInterval(() => {
    if (!rooms.has(room.roomId) || room.phase !== 'playing') {
      if (room.timerInterval) {
        clearInterval(room.timerInterval);
        room.timerInterval = null;
      }
      return;
    }

    room.timer = Math.max(0, room.timer - 1);

    const payload = {
      phase: 'playing',
      state: 'match-active',
      timer: room.timer,
      round: room.round || 1,
      scores: room.scores || { host: 0, guest: 0 },
    };

    io.to(room.roomId).emit('match_state_sync', payload);
    io.to(room.roomId).emit('match-state-sync', payload);

    if (room.timer <= 0) {
      cleanRoomTimers(room);
      const playerList = Object.values(room.players || {});
      const hostPlayer = playerList.find(p => p.role === 'host') || playerList[0];
      const guestPlayer = playerList.find(p => p.role === 'guest') || playerList[1];
      const hostHp = hostPlayer ? (hostPlayer.health ?? 100) : 100;
      const guestHp = guestPlayer ? (guestPlayer.health ?? 100) : 100;
      const hostScore = room.scores?.host ?? 0;
      const guestScore = room.scores?.guest ?? 0;

      // ── Server-Side Draw Condition Evaluation ──────────────────────────────
      // 1. If overall scores are tied when time expires (e.g. 0-0, 1-1, 2-2), strictly declare a DRAW
      // 2. If neither player has achieved a kill or both have equal health and equal score, strictly declare a DRAW
      if (hostScore === guestScore) {
        handleMatchDraw(room);
      } else if (hostHp === guestHp) {
        // Equal health in current round
        if (hostScore > guestScore) {
          handleRoundEnd(room, hostPlayer?.id, 'host');
        } else if (guestScore > hostScore) {
          handleRoundEnd(room, guestPlayer?.id, 'guest');
        } else {
          handleMatchDraw(room);
        }
      } else if (hostScore > guestScore && hostHp >= guestHp) {
        handleRoundEnd(room, hostPlayer?.id, 'host');
      } else if (guestScore > hostScore && guestHp >= hostHp) {
        handleRoundEnd(room, guestPlayer?.id, 'guest');
      } else {
        // Any ambiguity or tie condition defaults strictly to DRAW
        handleMatchDraw(room);
      }
    }
  }, 1000);
}

function handleMatchDraw(room) {
  cleanRoomTimers(room);
  room.phase = 'matchEnd';

  const drawPayload = {
    winner: 'draw',
    winnerRole: 'draw',
    result: 'draw',
    isDraw: true,
    scores: room.scores || { host: 0, guest: 0 },
    message: 'Round time expired with equal health and score. Match ended in a DRAW!',
  };

  io.to(room.roomId).emit('match_over', drawPayload);
  io.to(room.roomId).emit('match-over', drawPayload);
  io.to(room.roomId).emit('match_draw', drawPayload);
  io.to(room.roomId).emit('match-draw', drawPayload);

  const statePayload = {
    phase: 'matchEnd',
    state: 'match-over',
    winner: 'draw',
    winnerRole: 'draw',
    result: 'draw',
    isDraw: true,
    scores: room.scores || { host: 0, guest: 0 },
  };
  io.to(room.roomId).emit('match_state_sync', statePayload);
  io.to(room.roomId).emit('match-state-sync', statePayload);
}

function handleRoundEnd(room, winnerId, winnerRole) {
  cleanRoomTimers(room);
  room.phase = 'roundEnd';

  if (winnerRole === 'host') room.scores.host++;
  if (winnerRole === 'guest') room.scores.guest++;

  const roundsToWin = 3;
  const isMatchOver = room.scores.host >= roundsToWin || room.scores.guest >= roundsToWin;

  if (isMatchOver) {
    room.phase = 'matchEnd';
    const hostWon = room.scores.host >= roundsToWin;
    io.to(room.roomId).emit('match_over', {
      winnerId,
      winnerRole,
      scores: room.scores,
      youWonHost: hostWon,
      youWonGuest: !hostWon,
    });
    const statePayload = {
      phase: 'matchEnd',
      state: 'match-over',
      winnerId,
      winnerRole,
      scores: room.scores,
      youWonHost: hostWon,
      youWonGuest: !hostWon,
    };
    io.to(room.roomId).emit('match_state_sync', statePayload);
    io.to(room.roomId).emit('match-state-sync', statePayload);
  } else {
    const spawns = MAP_SPAWNS[room.mapId] || MAP_SPAWNS.compound;
    io.to(room.roomId).emit('round_win', {
      winnerId,
      winnerRole,
      scores: room.scores,
      round: room.round,
      spawnPoints: {
        host: spawns[0],
        guest: spawns[1],
      },
    });

    const statePayload = {
      phase: 'roundEnd',
      state: 'round-end',
      winnerId,
      winnerRole,
      scores: room.scores,
      round: room.round,
    };
    io.to(room.roomId).emit('match_state_sync', statePayload);
    io.to(room.roomId).emit('match-state-sync', statePayload);

    for (const p of Object.values(room.players)) {
      p.health = 100;
      p.isDead = false;
      p.hitCounter = 0;
      p.lastDamageTime = 0;
      p.lastHitTime = 0;
      p.statusEffects = [];
      p.attachedProjectiles = [];
    }
    room.health = { host: 100, guest: 100 };
    room.round = (room.round || 1) + 1;

    room.roundEndTimeout = setTimeout(() => {
      if (rooms.has(room.roomId) && room.phase === 'roundEnd') {
        startRoomCountdown(room);
      }
    }, 2500);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SOCKET.IO CONNECTION & MATCHMAKING
// ─────────────────────────────────────────────────────────────────────────────

io.on('connection', (socket) => {
  console.log(`[Socket Connected] id=${socket.id} | Total online: ${io.engine.clientsCount}`);

  // ═══════════════════════════════════════════════════════════════════════════
  // 1. GLOBAL MATCHMAKING QUEUE (WITH 5-SECOND BOT FALLBACK)
  // ═══════════════════════════════════════════════════════════════════════════

  socket.on('join_queue', (data) => {
    // If already in queue, remove first
    removeFromQueue(socket.id);

    // If currently in a room, leave it
    const existingRoomId = socketToRoom.get(socket.id);
    if (existingRoomId) {
      socket.leave(existingRoomId);
      socketToRoom.delete(socket.id);
    }

    const playerName = (data?.playerName || 'Player').slice(0, 16);
    console.log(`[Queue] Player "${playerName}" (${socket.id}) requested Quick Match`);

    socket.emit('queue_status', {
      status: 'searching',
      message: 'Searching for opponent...',
    });

    // Check waitingQueue for available opponent
    let matchedOpponent = null;
    while (waitingQueue.length > 0) {
      const candidate = waitingQueue.shift();
      if (candidate.socket.connected && candidate.socket.id !== socket.id) {
        matchedOpponent = candidate;
        break;
      }
      if (candidate.timeoutId) clearTimeout(candidate.timeoutId);
    }

    if (matchedOpponent) {
      // OPPONENT FOUND! Pair them together into an isolated 1v1 room
      if (matchedOpponent.timeoutId) {
        clearTimeout(matchedOpponent.timeoutId);
        matchedOpponent.timeoutId = null;
      }

      const roomId = `room_${crypto.randomUUID()}`;
      const chosenMap = selectMap(data?.preferredMap || matchedOpponent.preferredMap);

      // Place both sockets in isolated room
      socket.join(roomId);
      matchedOpponent.socket.join(roomId);

      socketToRoom.set(socket.id, roomId);
      socketToRoom.set(matchedOpponent.socket.id, roomId);

      // Authoritative match state for this specific room
      const roomState = {
        roomId,
        isPrivate: false,
        mapId: chosenMap,
        round: 1,
        timer: 90,
        phase: 'countdown',
        countdown: 3,
        countdownInterval: null,
        timerInterval: null,
        roundEndTimeout: null,
        players: {
          [matchedOpponent.socket.id]: {
            id: matchedOpponent.socket.id,
            role: 'host',
            name: matchedOpponent.playerName,
            health: 100,
            score: 0,
            hitCounter: 0,
            ready: true,
          },
          [socket.id]: {
            id: socket.id,
            role: 'guest',
            name: playerName,
            health: 100,
            score: 0,
            hitCounter: 0,
            ready: true,
          },
        },
        scores: { host: 0, guest: 0 },
        createdAt: Date.now(),
      };
      rooms.set(roomId, roomState);

      console.log(`[Match Paired] Room: ${roomId} | Map: ${chosenMap} | Host: "${matchedOpponent.playerName}" vs Guest: "${playerName}"`);

      const spawns = MAP_SPAWNS[chosenMap] || MAP_SPAWNS.compound;

      // Notify host and guest with authoritative server spawn coordinates
      matchedOpponent.socket.emit('match_found', {
        roomId,
        role: 'host',
        opponentName: playerName,
        mapId: chosenMap,
        round: 1,
        timer: 90,
        spawnPoints: {
          local: spawns[0],
          remote: spawns[1],
        },
      });

      socket.emit('match_found', {
        roomId,
        role: 'guest',
        opponentName: matchedOpponent.playerName,
        mapId: chosenMap,
        round: 1,
        timer: 90,
        spawnPoints: {
          local: spawns[1],
          remote: spawns[0],
        },
      });

      io.to(roomId).emit('room_ready', {
        roomId,
        mapId: chosenMap,
        round: 1,
        timer: 90,
        spawnPoints: {
          host: spawns[0],
          guest: spawns[1],
        },
      });

      // Start authoritative server-driven countdown
      startRoomCountdown(roomState);
    } else {
      // 5-SECOND QUEUE TIMER: Wait up to 5 seconds for a second player to connect
      console.log(`[Queue] No opponent currently in queue. Placing ${socket.id} into waitingQueue for 5s...`);
      const queueItem = {
        socketId: socket.id,
        socket,
        playerName,
        preferredMap: data?.preferredMap,
        queuedAt: Date.now(),
        timeoutId: null,
      };

      queueItem.timeoutId = setTimeout(() => {
        const idx = waitingQueue.findIndex((p) => p.socketId === socket.id);
        if (idx !== -1) {
          waitingQueue.splice(idx, 1);
          console.log(`[Queue Timeout (5s)] No second player connected for ${socket.id}. Emitting AI Bot fallback.`);
          socket.emit('bot_fallback', {
            reason: 'timeout',
            message: 'No opponent found in 5 seconds. Starting AI Bot duel.',
          });
        }
      }, 5000);

      waitingQueue.push(queueItem);
    }
  });

  // Client manually cancels matchmaking
  socket.on('leave_queue', () => {
    const removed = removeFromQueue(socket.id);
    if (removed) {
      console.log(`[Queue] Player ${socket.id} left queue`);
    }
    socket.emit('queue_left', { success: true });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. "PLAY WITH FRIEND" INTEGRATION (4-CHAR ROOM CODES)
  // ═══════════════════════════════════════════════════════════════════════════

  socket.on('create_friend_room', (data, ack) => {
    removeFromQueue(socket.id);

    const code = (data?.roomCode || generate4CharCode()).toUpperCase();
    const roomId = `friend_${code}`;
    const playerName = (data?.playerName || 'Host Player').slice(0, 16);

    // Clean up any old friend room hosted by this socket
    for (const [existingCode, friendData] of friendRooms.entries()) {
      if (friendData.hostSocketId === socket.id) {
        friendRooms.delete(existingCode);
      }
    }

    socket.join(roomId);
    socketToRoom.set(socket.id, roomId);

    friendRooms.set(code, {
      roomCode: code,
      roomId,
      hostSocketId: socket.id,
      hostName: playerName,
      createdAt: Date.now(),
    });

    console.log(`[Friend Room Created] Code: ${code} | Host: "${playerName}" (${socket.id})`);

    const result = { success: true, roomCode: code, roomId };
    if (typeof ack === 'function') ack(result);
    socket.emit('friend_room_created', result);
  });

  socket.on('join_friend_room', (data, ack) => {
    removeFromQueue(socket.id);

    const code = (data?.roomCode || '').trim().toUpperCase();
    const friendData = friendRooms.get(code);

    if (!friendData) {
      const errorMsg = 'Room code not found or has expired.';
      if (typeof ack === 'function') ack({ success: false, error: errorMsg });
      socket.emit('room_error', { message: errorMsg });
      return;
    }

    const hostSocket = io.sockets.sockets.get(friendData.hostSocketId);
    if (!hostSocket || !hostSocket.connected) {
      friendRooms.delete(code);
      const errorMsg = 'Room host is no longer connected.';
      if (typeof ack === 'function') ack({ success: false, error: errorMsg });
      socket.emit('room_error', { message: errorMsg });
      return;
    }

    if (friendData.hostSocketId === socket.id) {
      const errorMsg = 'Cannot join your own hosted room from the same tab.';
      if (typeof ack === 'function') ack({ success: false, error: errorMsg });
      socket.emit('room_error', { message: errorMsg });
      return;
    }

    const guestName = (data?.playerName || 'Friend Guest').slice(0, 16);
    const roomId = friendData.roomId;

    socket.join(roomId);
    socketToRoom.set(socket.id, roomId);

    // Instantiate authoritative room state
    const chosenMap = selectMap();
    const roomState = {
      roomId,
      isPrivate: true,
      roomCode: code,
      mapId: chosenMap,
      round: 1,
      timer: 90,
      phase: 'countdown',
      countdown: 3,
      countdownInterval: null,
      timerInterval: null,
      roundEndTimeout: null,
      players: {
        [friendData.hostSocketId]: {
          id: friendData.hostSocketId,
          role: 'host',
          name: friendData.hostName,
          health: 100,
          score: 0,
          hitCounter: 0,
          ready: true,
        },
        [socket.id]: {
          id: socket.id,
          role: 'guest',
          name: guestName,
          health: 100,
          score: 0,
          hitCounter: 0,
          ready: true,
        },
      },
      scores: { host: 0, guest: 0 },
      createdAt: Date.now(),
    };
    rooms.set(roomId, roomState);

    // Active session started: remove from pending friend codes
    friendRooms.delete(code);

    console.log(`[Friend Match Started] Code: ${code} | Host: "${friendData.hostName}" vs Guest: "${guestName}"`);

    const spawns = MAP_SPAWNS[chosenMap] || MAP_SPAWNS.compound;

    // Notify host & guest with authoritative server spawn coordinates
    hostSocket.emit('match_found', {
      roomId,
      role: 'host',
      opponentName: guestName,
      mapId: chosenMap,
      round: 1,
      timer: 90,
      roomCode: code,
      spawnPoints: {
        local: spawns[0],
        remote: spawns[1],
      },
    });

    socket.emit('match_found', {
      roomId,
      role: 'guest',
      opponentName: friendData.hostName,
      mapId: chosenMap,
      round: 1,
      timer: 90,
      roomCode: code,
      spawnPoints: {
        local: spawns[1],
        remote: spawns[0],
      },
    });

    io.to(roomId).emit('room_ready', {
      roomId,
      mapId: chosenMap,
      round: 1,
      timer: 90,
      spawnPoints: {
        host: spawns[0],
        guest: spawns[1],
      },
    });

    // Start authoritative server-driven countdown
    startRoomCountdown(roomState);

    if (typeof ack === 'function') ack({ success: true, roomId, roomCode: code });
  });

  // ── ROOM PERSISTENCE: REMATCH & MULTI-ROUND PLAY AGAIN ─────────────────────
  const handleRematchRequest = (data) => {
    const roomId = data?.roomId || socketToRoom.get(socket.id);
    if (!roomId) return;
    const room = rooms.get(roomId);
    if (!room) return;

    console.log(`[Rematch Requested] socket=${socket.id} in room=${roomId}`);
    cleanRoomTimers(room);

    // Reset scores, rounds, and health pools while retaining both players in the room
    room.round = 1;
    room.scores = { host: 0, guest: 0 };
    room.timer = 90;
    room.phase = 'countdown';

    for (const p of Object.values(room.players || {})) {
      p.health = 100;
      p.isDead = false;
      p.hitCounter = 0;
      p.lastDamageTime = 0;
      p.lastHitTime = 0;
      p.statusEffects = [];
      p.attachedProjectiles = [];
    }
    room.health = { host: 100, guest: 100 };

    const spawns = MAP_SPAWNS[room.mapId] || MAP_SPAWNS.compound;
    const rematchPayload = {
      roomId: room.roomId,
      mapId: room.mapId,
      round: 1,
      timer: 90,
      scores: room.scores,
      spawnPoints: {
        host: spawns[0],
        guest: spawns[1],
      },
    };

    io.to(room.roomId).emit('rematch_started', rematchPayload);
    startRoomCountdown(room);
  };

  socket.on('request_rematch', handleRematchRequest);
  socket.on('play_again', handleRematchRequest);

  // ═══════════════════════════════════════════════════════════════════════════
  // 3. ISOLATED 1v1 MATCH EVENTS (BROADCAST STRICTLY WITHIN ROOM)
  // ═══════════════════════════════════════════════════════════════════════════

  /** Guest -> Host: 30Hz player input */
  socket.on('client_input', (payload) => {
    const roomId = socketToRoom.get(socket.id);
    if (roomId) {
      socket.to(roomId).emit('client_input', payload);
    }
  });

  /** Host -> Guest: 30Hz authoritative world snapshot */
  socket.on('world_snapshot', (payload) => {
    const roomId = socketToRoom.get(socket.id);
    if (roomId) {
      socket.to(roomId).emit('world_snapshot', payload);
    }
  });

  /** Knife thrown event */
  socket.on('knife_thrown', (payload) => {
    const roomId = socketToRoom.get(socket.id);
    if (roomId) {
      socket.to(roomId).emit('knife_thrown', {
        ...payload,
        skin: payload?.skin || 'Default',
        senderId: socket.id,
      });
    }
  });

  /** Player state sync (e.g. knife skin, cosmetics) */
  socket.on('player_state', (payload) => {
    const roomId = socketToRoom.get(socket.id);
    if (roomId) {
      socket.to(roomId).emit('player_state', {
        ...payload,
        skin: payload?.skin || 'Default',
        senderId: socket.id,
      });
    }
  });

  /**
   * SERVER-AUTHORITATIVE DAMAGE HANDLING & HEALTH MANAGEMENT
   * - Standardizes damage values: 'slash' = 50 HP, 'throw' = 100 HP
   * - Validates victim is alive (health > 0 and !isDead), never ignoring 100 HP
   * - Deducts damage from authoritative health pool
   * - Prevents duplicate hits via per-victim hit cooldown (180ms)
   * - Emits synchronized health-update and player-hit payloads
   * - Triggers round over if health reaches 0
   */
  function processHit(socket, payload) {
    const roomId = socketToRoom.get(socket.id);
    if (!roomId) return;
    const room = rooms.get(roomId);
    if (!room || !room.players || room.phase !== 'playing') return;

    const attacker = room.players[socket.id];
    let victim = null;

    if (payload?.targetId && room.players[payload.targetId]) {
      victim = room.players[payload.targetId];
    } else if (payload?.targetRole) {
      victim = Object.values(room.players).find(p => p.role === payload.targetRole);
    }

    if (!victim) {
      victim = Object.values(room.players).find(p => p.id !== socket.id);
    }

    if (!victim) return;

    // Strict validation: victim must be alive (health > 0 and !isDead)
    // NOTE: Does NOT ignore hits if their health is exactly 100
    if (victim.health <= 0 || victim.isDead) return;

    // ── Server-Side Hit Cooldown (180ms) ──
    const now = Date.now();
    if (victim.lastDamageTime && (now - victim.lastDamageTime) < 180) {
      return; // Ignore duplicate collision triggers from the same swing/throw
    }
    victim.lastDamageTime = now;
    if (attacker) attacker.lastHitTime = now;

    // Standardized attack damage calculation
    const attackType = payload?.type || payload?.attackType || 'slash';
    let damage = 50;
    if (attackType === 'throw') {
      damage = 100;
    } else if (attackType === 'slash') {
      damage = 50;
    } else if (payload?.damage !== undefined && !isNaN(Number(payload.damage))) {
      damage = Number(payload.damage);
    }

    victim.health = Math.max(0, victim.health - damage);
    if (victim.health <= 0) {
      victim.isDead = true;
    }
    victim.hitCounter = (victim.hitCounter || 0) + 1;

    const playerList = Object.values(room.players);
    const hostP = playerList.find(p => p.role === 'host') || playerList[0];
    const guestP = playerList.find(p => p.role === 'guest') || playerList[1];
    const healths = {
      host: hostP ? hostP.health : 100,
      guest: guestP ? guestP.health : 100,
    };
    room.health = healths;

    const syncPayload = {
      targetId: victim.id,
      targetRole: victim.role,
      targetName: victim.name,
      attackerId: attacker ? attacker.id : socket.id,
      attackerRole: attacker ? attacker.role : (victim.role === 'host' ? 'guest' : 'host'),
      attackerName: attacker ? attacker.name : 'Attacker',
      health: victim.health,
      damage,
      healths,
      playerHealth: healths,
      hitZone: payload?.hitZone || 'body',
      type: attackType,
      isDead: victim.isDead || false,
    };

    // Instant multi-channel broadcast to all clients in the room
    io.to(roomId).emit('health_update', syncPayload);
    io.to(roomId).emit('health-update', syncPayload);
    io.to(roomId).emit('player_hit', syncPayload);
    io.to(roomId).emit('player-hit', syncPayload);

    // Death condition check (0 health = round over)
    if (victim.health <= 0 && room.phase === 'playing') {
      const winnerRole = attacker ? attacker.role : (victim.role === 'host' ? 'guest' : 'host');
      const winnerId = attacker ? attacker.id : socket.id;
      handleRoundEnd(room, winnerId, winnerRole);
    }
  }

  socket.on('player_hit', (payload) => processHit(socket, payload));
  socket.on('player-hit', (payload) => processHit(socket, payload));
  socket.on('register_hit', (payload) => processHit(socket, payload));
  socket.on('register-hit', (payload) => processHit(socket, payload));

  socket.on('request_respawn', () => {
    const roomId = socketToRoom.get(socket.id);
    if (!roomId) return;
    const room = rooms.get(roomId);
    if (!room || !room.players) return;
    const player = room.players[socket.id];
    if (player) {
      player.health = 100;
      player.isDead = false;
      player.hitCounter = 0;
      player.lastDamageTime = 0;
      player.lastHitTime = 0;
      player.statusEffects = [];
      player.attachedProjectiles = [];
    }
    const playerList = Object.values(room.players);
    const hostP = playerList.find(p => p.role === 'host') || playerList[0];
    const guestP = playerList.find(p => p.role === 'guest') || playerList[1];
    const healths = {
      host: hostP ? hostP.health : 100,
      guest: guestP ? guestP.health : 100,
    };
    room.health = healths;
    const sync = {
      healths,
      playerHealth: healths,
      health: 100,
      targetId: socket.id,
      isDead: false,
    };
    io.to(roomId).emit('health_update', sync);
    io.to(roomId).emit('health-update', sync);
    io.to(roomId).emit('player_respawn', sync);
    io.to(roomId).emit('respawn', sync);
  });

  /** Melee slash attack */
  socket.on('player_melee', (payload) => {
    const roomId = socketToRoom.get(socket.id);
    if (roomId) {
      socket.to(roomId).emit('player_melee', payload);
    }
  });

  /** Continuous position update (instant relay with out-of-bounds kill plane check) */
  socket.on('position_update', (payload) => {
    const roomId = socketToRoom.get(socket.id);
    if (roomId) {
      const room = rooms.get(roomId);
      if (room && payload && typeof payload.y === 'number') {
        // Out-of-Bounds Boundary Check (Kill Plane: y < -20)
        if (payload.y < -20 || isNaN(payload.y)) {
          const role = room.players[socket.id]?.role || (socket.id === Object.keys(room.players)[0] ? 'host' : 'guest');
          const spawn = (room.spawnPoints && room.spawnPoints[role]) || { x: 0, y: 1.5, z: 0, yaw: 0 };
          payload.x = spawn.x;
          payload.y = spawn.y;
          payload.z = spawn.z;
          payload.vx = 0;
          payload.vy = 0;
          payload.vz = 0;

          if (room.players[socket.id]) {
            room.players[socket.id].health = Math.max(0, (room.players[socket.id].health || 100) - 1);
          }

          // Teleport/respawn back to safe spawn point
          socket.emit('position_update', payload);

          if (room.phase === 'playing' && room.players[socket.id]?.health <= 0) {
            const oppRole = role === 'host' ? 'guest' : 'host';
            const oppId = Object.keys(room.players).find(id => room.players[id].role === oppRole);
            if (oppId) {
              handleRoundEnd(room, oppId, oppRole);
            }
          }
        }
      }
      socket.to(roomId).emit('position_update', payload);
    }
  });

  /** Round ended (e.g. ring-out / abyss fall) */
  socket.on('round_end', (payload) => {
    const roomId = socketToRoom.get(socket.id);
    if (roomId) {
      const room = rooms.get(roomId);
      if (room && room.phase === 'playing') {
        const winnerRole = payload?.winnerRole || (socket.id === Object.keys(room.players)[0] ? 'host' : 'guest');
        const winnerId = Object.keys(room.players).find(id => room.players[id].role === winnerRole) || socket.id;
        handleRoundEnd(room, winnerId, winnerRole);
        return;
      }
      io.to(roomId).emit('round_end', payload);
    }
  });

  /** Debug helper for automated QA / integration testing of timer expiry */
  socket.on('debug_set_timer', (payload) => {
    const roomId = socketToRoom.get(socket.id);
    if (roomId) {
      const room = rooms.get(roomId);
      if (room && typeof payload?.timer === 'number') {
        room.timer = payload.timer;
      }
    }
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // 4. DISCONNECT & LEAVE ROOM MANAGEMENT
  // ═══════════════════════════════════════════════════════════════════════════

  const handleDisconnectOrLeave = () => {
    // 1. Remove from waiting queue if waiting
    removeFromQueue(socket.id);

    // 2. Remove hosted friend room if pending
    for (const [code, friendData] of friendRooms.entries()) {
      if (friendData.hostSocketId === socket.id) {
        friendRooms.delete(code);
        console.log(`[Friend Room Cleaned] Code: ${code} due to host disconnect`);
      }
    }

    // 3. Handle active match room disconnect
    const roomId = socketToRoom.get(socket.id);
    if (roomId) {
      socketToRoom.delete(socket.id);

      const room = rooms.get(roomId);
      if (room) {
        cleanRoomTimers(room);
      }

      // Notify the remaining opponent in the room
      socket.to(roomId).emit('opponent_disconnected', {
        socketId: socket.id,
        message: 'Opponent disconnected. Victory awarded!',
      });

      // Clean up room state
      rooms.delete(roomId);
      console.log(`[Room Closed] Room ${roomId} terminated due to player disconnect (${socket.id})`);
    }
  };

  socket.on('leave_room', handleDisconnectOrLeave);

  socket.on('disconnect', () => {
    console.log(`[Socket Disconnected] id=${socket.id} | Remaining online: ${io.engine.clientsCount}`);
    handleDisconnectOrLeave();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// START SERVER
// ─────────────────────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 3001;

server.listen(PORT, () => {
  console.log(`=======================================================`);
  console.log(`🚀 CrazyGames 1v1 Knife Duel Server is RUNNING`);
  console.log(`📡 Port: ${PORT}`);
  console.log(`🌐 Health check: http://localhost:${PORT}/health`);
  console.log(`🎮 Socket.io endpoint ready with CORS enabled`);
  console.log(`=======================================================`);
});
