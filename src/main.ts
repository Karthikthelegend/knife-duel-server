/**
 * main.ts — Application entry point.
 *
 * Boot sequence:
 *  1. Create Three.js renderer + attach to #canvas-container
 *  2. Initialise all systems (input, audio, save, net)
 *  3. Show MenuScene + MenuOverlay
 *  4. On "Play" → switch to MatchScene (bot or peer)
 *  5. On match end → return to menu
 */

import * as THREE from 'three';
import { SaveSystem } from './systems/save';
import { AudioSystem } from './systems/audio';
import { InputSystem } from './systems/input';
import { NetSystem } from './systems/net';
import { MenuScene } from './scenes/MenuScene';
import { MatchScene } from './scenes/MatchScene';
import { MenuOverlay } from './ui/MenuOverlay';
import { ShopModal } from './ui/ShopModal';
import { CaseOpeningModal } from './ui/CaseOpeningModal';
import { SettingsModal } from './ui/SettingsModal';
import { MissionsModal } from './ui/MissionsModal';
import { crazygames } from './systems/crazygames';
import { MapManager, ALL_ARENAS } from './maps';
import type { ArenaDefinition } from './maps';
import { GAMEPLAY } from './config/gameplay';
import { equipSkin } from './config/skins';

// Prevent browser context menu on right click globally
window.addEventListener('contextmenu', e => e.preventDefault());

// ── Renderer setup ───────────────────────────────────────────────────────────

const container = document.getElementById('canvas-container')!;
const renderer = new THREE.WebGLRenderer({
  antialias: false,
  powerPreference: 'high-performance',
  precision: 'mediump',
  stencil: false,
  depth: true,
  alpha: false,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.domElement.tabIndex = 0;
renderer.domElement.style.outline = 'none';
container.appendChild(renderer.domElement);

// ── Systems ───────────────────────────────────────────────────────────────────

const save  = new SaveSystem();
const audio = new AudioSystem();
const input = new InputSystem(renderer.domElement);
const net   = new NetSystem();

audio.setVolume(save.data.settings.volume);
crazygames.bind(audio, save);

// ── Loading screen progress ───────────────────────────────────────────────────

function setProgress(pct: number, text: string) {
  const bar = document.getElementById('loading-bar') as HTMLElement;
  const txt = document.getElementById('loading-text') as HTMLElement;
  bar.style.width = `${pct}%`;
  txt.textContent = text;
}

function hideLoadingScreen() {
  const screen = document.getElementById('loading-screen') as HTMLElement;
  screen.classList.add('hidden');
  setTimeout(() => { screen.style.display = 'none'; }, 700);
}

// ── Scenes ────────────────────────────────────────────────────────────────────

type AppState = 'menu' | 'match';
let appState: AppState = 'menu';
let menuScene: MenuScene;
let matchScene: MatchScene | null = null;

// ── UI ────────────────────────────────────────────────────────────────────────

const shopModal     = new ShopModal(save, audio);
const caseModal     = new CaseOpeningModal(save, audio);
const settingsModal = new SettingsModal(save, audio);
const missionsModal = new MissionsModal(save, audio);

let menuOverlay: MenuOverlay;

function initMenu() {
  menuScene = new MenuScene(renderer);
  menuOverlay = new MenuOverlay(save, audio);

  menuOverlay.on('play_quick',    () => startQuickMatch());
  menuOverlay.on('play_friend',   () => startPlayWithFriend());
  menuOverlay.on('play_vs_bot',   () => startMatch(true, menuOverlay.getSelectedArena()));
  menuOverlay.on('open_shop',     () => { audio.play('ui_click'); shopModal.show(); });
  menuOverlay.on('open_cases',    () => { audio.play('ui_click'); caseModal.show(); });
  menuOverlay.on('open_missions', () => { audio.play('ui_click'); missionsModal.show(); });
  menuOverlay.on('open_settings', () => { audio.play('ui_click'); settingsModal.show(); });

  appState = 'menu';
}

const mapManager = new MapManager();

let lastWasBot = true;
let lastSelectedArena: ArenaDefinition | undefined;

function startMatch(useBotOpponent: boolean, arenaIdOrIndex?: number | string | ArenaDefinition) {
  lastWasBot = useBotOpponent;

  let arena: ArenaDefinition;
  if (arenaIdOrIndex && typeof arenaIdOrIndex === 'object') {
    arena = arenaIdOrIndex;
  } else if (typeof arenaIdOrIndex === 'number') {
    arena = mapManager.arenas[arenaIdOrIndex] ?? mapManager.getRandomArena();
  } else if (typeof arenaIdOrIndex === 'string') {
    arena = mapManager.getArenaById(arenaIdOrIndex);
  } else {
    arena = mapManager.getRandomArena();
  }
  lastSelectedArena = arena;

  menuOverlay.hide();

  const canvas = renderer.domElement;
  canvas.tabIndex = 0;
  canvas.focus();
  try {
    canvas.requestPointerLock();
  } catch (_) {}

  // Clean up any lingering match scene
  matchScene?.dispose();
  matchScene = null;

  // Signal gameplay start to CrazyGames SDK
  crazygames.gameplayStart();

  try {
    // Pass renderer.domElement so CameraSystem can attach PointerLockControls
    matchScene = new MatchScene(
      renderer, renderer.domElement, arena, input, audio, save, net, useBotOpponent
    );
    matchScene.lockControls();
    appState = 'match';
  } catch (err) {
    console.error('[main] Failed to initialize MatchScene:', err);
    returnToMenu();
    return;
  }

  matchScene.onLeaveMatch(() => {
    crazygames.gameplayStop();
    returnToMenu();
  });

  matchScene.onPlayerDeath(() => {
    crazygames.gameplayStop();
  });

  matchScene.onPlayerRespawn(() => {
    crazygames.gameplayStart();
  });

  matchScene.onMatchEnd((result) => {
    crazygames.gameplayStop();
    if (result.youWon) {
      crazygames.happytime();
    }

    // Release pointer lock and show cursor immediately
    try { document.exitPointerLock?.(); } catch (_) {}
    document.body.style.cursor = 'default';

    // Hide HUD and crosshair
    const hudRoot = document.getElementById('hud-root');
    if (hudRoot) hudRoot.style.display = 'none';
    const hudContainer = document.getElementById('hud-container');
    if (hudContainer) hudContainer.style.display = 'none';
    const crosshair = document.getElementById('crosshair');
    if (crosshair) crosshair.style.display = 'none';

    // Remove any existing match end overlays to ensure exactly one clean card
    document.querySelectorAll('.net-modal-backdrop, #match-end-overlay').forEach(el => el.remove());

    // Award economy currency: 25 for win, 15 for draw, 10 for defeat
    // Streak & Reward Safety: On draw, win streak is preserved and never reset
    const shardsEarned = result.isDraw ? 15 : (result.youWon ? 25 : 10);
    const xpEarned = result.isDraw ? 60 : (result.youWon ? 100 : 40);
    save.addShards(shardsEarned);
    save.addXP(xpEarned);

    // Show high-impact cybernetic Match End modal overlay
    const overlay = document.createElement('div');
    overlay.className = 'net-modal-backdrop';
    overlay.id = 'match-end-overlay';
    Object.assign(overlay.style, {
      zIndex: '20000',
      background: 'rgba(5, 5, 12, 0.88)',
      backdropFilter: 'blur(10px)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
    });

    const card = document.createElement('div');
    card.className = 'net-modal-card';
    const borderColor = result.isDraw
      ? 'rgba(250, 204, 21, 0.5)'
      : (result.youWon ? 'rgba(74,222,128,0.4)' : 'rgba(239,68,68,0.4)');
    const shadowColor = result.isDraw
      ? 'rgba(250, 204, 21, 0.25)'
      : (result.youWon ? 'rgba(74,222,128,0.2)' : 'rgba(239,68,68,0.2)');
    Object.assign(card.style, {
      maxWidth: '440px',
      gap: '18px',
      border: `2px solid ${borderColor}`,
      boxShadow: `0 0 50px ${shadowColor}`,
    });

    const titleColor = result.isDraw ? '#facc15' : (result.youWon ? '#4ade80' : '#ef4444');
    const titleText = result.isDraw
      ? '🤝 DRAW'
      : (result.forfeit
        ? '🏆 VICTORY BY FORFEIT'
        : (result.youWon ? '🏆 VICTORY!' : '💀 DEFEAT'));

    const subText = result.isDraw
      ? 'Time expired with equal health and score.'
      : (result.forfeit
        ? 'Opponent disconnected from the match.'
        : (result.youWon ? 'Flawless execution in the arena.' : 'Better luck in the next duel.'));

    card.innerHTML = `
      <div style="font-size:2.4rem;font-weight:900;letter-spacing:.05em;color:${titleColor};text-shadow:0 0 30px currentColor;font-family:'Orbitron',sans-serif">
        ${titleText}
      </div>
      <div style="font-size:1.1rem;color:rgba(255,255,255,0.7);font-family:'Rajdhani',sans-serif;font-weight:600">
        ${subText}
      </div>

      <!-- Score Box -->
      <div style="display:flex;align-items:center;justify-content:center;gap:24px;background:rgba(255,255,255,0.05);padding:12px 28px;border-radius:12px;border:1px solid rgba(255,255,255,0.1);width:100%;box-sizing:border-box">
        <div style="text-align:center">
          <div style="font-size:0.75rem;color:rgba(255,255,255,0.5);font-family:'Rajdhani',sans-serif;letter-spacing:.15em;text-transform:uppercase">YOU</div>
          <div style="font-size:2.2rem;font-weight:900;color:#38bdf8;font-family:'Orbitron',sans-serif">${result.yourRounds}</div>
        </div>
        <div style="font-size:1.5rem;font-weight:700;color:rgba(255,255,255,0.3);font-family:'Orbitron',sans-serif">–</div>
        <div style="text-align:center">
          <div style="font-size:0.75rem;color:rgba(255,255,255,0.5);font-family:'Rajdhani',sans-serif;letter-spacing:.15em;text-transform:uppercase">OPPONENT</div>
          <div style="font-size:2.2rem;font-weight:900;color:#ef4444;font-family:'Orbitron',sans-serif">${result.oppRounds}</div>
        </div>
      </div>

      <!-- Rewards & Stats Badge -->
      <div style="display:flex;gap:12px;width:100%;justify-content:center">
        <div style="background:rgba(245,158,11,0.12);border:1px solid rgba(245,158,11,0.35);color:#fbbf24;padding:6px 14px;border-radius:10px;font-family:'Rajdhani',sans-serif;font-weight:700;font-size:0.95rem">
          🔥 Streak: ${save.data.stats.winStreak}
        </div>
        <div style="background:rgba(56,189,248,0.12);border:1px solid rgba(56,189,248,0.35);color:#38bdf8;padding:6px 14px;border-radius:10px;font-family:'Rajdhani',sans-serif;font-weight:700;font-size:0.95rem">
          💎 +${shardsEarned} Shards
        </div>
      </div>

      <!-- Action Buttons -->
      <div style="display:flex;flex-direction:column;gap:10px;width:100%;margin-top:8px">
        <button id="btn-play-again" class="menu-btn menu-btn--primary" style="font-size:1.15rem;padding:12px">
          ⚔ PLAY AGAIN
        </button>
        <button id="btn-back-menu" class="menu-btn menu-btn--secondary" style="font-size:1.05rem;padding:12px">
          🏠 RETURN TO LOBBY
        </button>
      </div>
    `;

    overlay.appendChild(card);
    document.body.appendChild(overlay);

    const playAgainBtn = card.querySelector('#btn-play-again') as HTMLElement | null;
    const backBtn = card.querySelector('#btn-back-menu') as HTMLElement;

    playAgainBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      audio.play('ui_click');
      overlay.remove();
      document.querySelectorAll('.net-modal-backdrop, #match-end-overlay').forEach(el => el.remove());
      // Ensure room persistence across multiple rounds and matches
      if (!lastWasBot && net.roomId && net.isSocketConnected) {
        net.requestRematch();
        startMatch(false, lastSelectedArena);
      } else {
        net.disconnect();
        startMatch(lastWasBot, lastSelectedArena);
      }
    }, { once: true });

    backBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      audio.play('ui_click');
      overlay.remove();
      document.querySelectorAll('.net-modal-backdrop, #match-end-overlay').forEach(el => el.remove());
      returnToMenu();
    }, { once: true });

    appState = 'menu';
  });

  appState = 'match';
}

// ═══════════════════════════════════════════════════════════════════════════
// 1. QUICK MATCHMAKING (5-SECOND QUEUE / SEARCHING UI / BOT FALLBACK)
// ═══════════════════════════════════════════════════════════════════════════

function startQuickMatch() {
  audio.play('ui_click');
  net.removeAllListeners();

  const selectedArena = menuOverlay.getSelectedArena();
  const selectedRegion = menuOverlay.getSelectedRegion();

  let hasStarted = false;

  // Display clean "SEARCHING FOR OPPONENT..." HTML text overlay during queue
  const searchingModal = menuOverlay.showSearchingOverlay(() => {
    net.leaveQueue();
    net.removeAllListeners();
    hasStarted = true;
  });

  const launchMatch = (isBot: boolean, arena: string) => {
    if (hasStarted) return;
    hasStarted = true;
    searchingModal.close();
    net.removeAllListeners();
    startMatch(isBot, arena);
  };

  // Real multiplayer pairing when opponent connects within 5s window
  net.once('peer_connected', () => {
    const arena = net.selectedMap || selectedArena;
    launchMatch(false, arena);
  });

  // 5-second bot fallback from server
  net.once('bot_fallback', () => {
    launchMatch(true, selectedArena);
  });

  // Client fail-safe timeout (5.6s)
  setTimeout(() => {
    if (!hasStarted) {
      launchMatch(true, selectedArena);
    }
  }, 5600);

  net.startMatchmaking(5.5, selectedRegion, selectedArena);
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. PLAY WITH FRIEND (4-CHARACTER CODE & DIRECT JOIN)
// ═══════════════════════════════════════════════════════════════════════════

async function startPlayWithFriend() {
  audio.play('ui_click');
  net.removeAllListeners();

  const roomCode = net.generateRoomCode();

  const friendModal = menuOverlay.showFriendModal(
    roomCode,
    async (codeToJoin) => {
      if (!net.isSocketConnected) {
        friendModal.setError('Cannot reach multiplayer server. Please check connection.');
        return;
      }
      try {
        await net.joinFriend(codeToJoin);
      } catch (err: any) {
        if (!net.isSocketConnected || err?.message?.includes('Cannot reach') || err?.message?.includes('timed out')) {
          friendModal.setError('Cannot reach multiplayer server. Please check connection.');
        } else {
          friendModal.setError(err?.message || 'Cannot reach multiplayer server. Please check connection.');
        }
      }
    },
    () => {
      net.disconnect();
    },
    () => net.isSocketConnected
  );

  // Listen for opponent connection (for either Host or Guest tab)
  net.once('peer_connected', () => {
    friendModal.close();
    const arena = net.selectedMap || menuOverlay.getSelectedArena();
    startMatch(false, arena);
  });

  // Start hosting room in background
  if (!net.isSocketConnected) {
    friendModal.setHostError('Cannot reach multiplayer server. Please check connection.');
  } else {
    try {
      await net.hostFriend(roomCode);
    } catch (err) {
      console.warn('Friend room host error:', err);
      friendModal.setHostError('Cannot reach multiplayer server. Please check connection.');
    }
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// 3. DIRECT URL QUERY PARAMETER JOIN (?room=K9X2)
// ═══════════════════════════════════════════════════════════════════════════

function joinFromDirectUrl(roomCode: string) {
  const directModal = menuOverlay.showDirectConnectingModal(roomCode, () => {
    net.disconnect();
    window.history.replaceState({}, '', window.location.pathname);
  });

  net.removeAllListeners();

  if (!net.isSocketConnected) {
    directModal.setError('Cannot reach multiplayer server. Please check connection.');
    setTimeout(() => {
      directModal.close();
      window.history.replaceState({}, '', window.location.pathname);
    }, 2500);
    return;
  }

  net.once('peer_connected', () => {
    directModal.close();
    window.history.replaceState({}, '', window.location.pathname);
    const arena = net.selectedMap || 'compound';
    startMatch(false, arena);
  });

  net.joinFriend(roomCode).catch((err: any) => {
    console.warn('Direct URL join failed:', err);
    directModal.setError(
      !net.isSocketConnected
        ? 'Cannot reach multiplayer server. Please check connection.'
        : 'Host room not found or unavailable. Returning to menu…'
    );
    setTimeout(() => {
      directModal.close();
      window.history.replaceState({}, '', window.location.pathname);
    }, 2200);
  });
}

function returnToMenu() {
  document.querySelectorAll('.net-modal-backdrop, #match-end-overlay').forEach(el => el.remove());
  net.disconnect();
  matchScene?.dispose();
  matchScene = null;
  document.body.style.cursor = 'default';

  // Explicitly hide match UI and crosshair
  const hudRoot = document.getElementById('hud-root');
  if (hudRoot) hudRoot.style.display = 'none';
  const hudContainer = document.getElementById('hud-container');
  if (hudContainer) hudContainer.style.display = 'none';
  const crosshair = document.getElementById('crosshair');
  if (crosshair) crosshair.style.display = 'none';

  menuScene = new MenuScene(renderer);
  menuOverlay.show();
  appState = 'menu';
}

// ── Resize ────────────────────────────────────────────────────────────────────

window.addEventListener('resize', () => {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h);
  menuScene?.onResize(w, h);
  matchScene?.onResize(w, h);
});

// ── Decoupled Simulation Tick (60Hz) & Visual Render Loop (rAF) ──────────────
// Background Logic Tick completely decouples Socket.io event processing, physics
// updates, and remote interpolation from requestAnimationFrame.
// An unthrottled Web Worker ticker + high-frequency setInterval ensures the simulation
// runs at a steady 60Hz even when the browser window is unfocused or backgrounded.

let lastTickTime = performance.now();

function tickSimulation() {
  const now = performance.now();
  const elapsed = (now - lastTickTime) / 1000;
  lastTickTime = now;
  // Safety clamp to prevent huge delta steps if system is suspended
  const dt = Math.min(Math.max(elapsed, 0.001), 0.1);

  if (appState === 'menu') {
    menuScene.update(dt);
  } else if (appState === 'match' && matchScene) {
    matchScene.update(dt);
  }
}

// Setup unthrottled ticker: Web Worker (immune to background tab throttling) + setInterval fallback
let simulationWorker: Worker | null = null;
try {
  const workerBlob = new Blob([
    `let t = null;
     self.onmessage = function(e) {
       if (e.data === 'start' && !t) {
         t = setInterval(function() {
           self.postMessage('tick');
         }, 1000 / 60);
       } else if (e.data === 'stop' && t) {
         clearInterval(t);
         t = null;
       }
     };`
  ], { type: 'application/javascript' });
  const workerUrl = URL.createObjectURL(workerBlob);
  simulationWorker = new Worker(workerUrl);
  simulationWorker.onmessage = () => {
    tickSimulation();
  };
  simulationWorker.postMessage('start');
} catch (e) {
  console.warn('[Ticker] Web Worker ticker fallback to setInterval', e);
}

// Companion interval to ensure continuous 60Hz tick if Worker is unsupported
setInterval(() => {
  const now = performance.now();
  // If the Worker ticked recently (< 25ms), let Worker drive the ticks
  if (simulationWorker && (now - lastTickTime) < 25) return;
  tickSimulation();
}, 1000 / 60);

// Visual Render Loop: exclusively handles WebGL scene rendering via requestAnimationFrame
function renderLoop() {
  if (appState === 'menu') {
    menuScene.render();
  } else if (appState === 'match' && matchScene) {
    matchScene.render();
  }
  requestAnimationFrame(renderLoop);
}

// ── Boot ─────────────────────────────────────────────────────────────────────

async function boot() {
  document.body.style.cursor = 'default';
  equipSkin(localStorage.getItem('equippedKnife') || 'Default');

  // 1. Signal loadingStart during asset loading phase
  crazygames.loadingStart();
  setProgress(10, 'Initializing CrazyGames SDK…');

  // 2. Initialize CrazyGames SDK v3 on boot
  await crazygames.init();

  // 3. Data Module: Load persistent currency from CrazyGames Data Module
  try {
    const loadedCoins = await crazygames.loadCoins();
    if (typeof loadedCoins === 'number' && !isNaN(loadedCoins)) {
      save.setCoins(loadedCoins);
    }
  } catch (err) {
    console.warn('[main] Could not load coins from CrazyGames Data module:', err);
  }

  // 4. User Module: Fetch & display logged-in player's CrazyGames username
  if (crazygames.user?.username) {
    net.playerName = crazygames.user.username;
  }

  // 5. Settings Sync: Listen for platform audio & chat settings
  crazygames.onSettingsChange((settings) => {
    if (settings.muteAudio !== undefined) {
      audio.setGlobalMute(settings.muteAudio);
    }
  });
  if (crazygames.isAudioMuted) {
    audio.setGlobalMute(true);
  }

  await new Promise(r => setTimeout(r, 100));

  setProgress(40, 'Building arena…');
  await new Promise(r => setTimeout(r, 100));

  setProgress(70, 'Preparing menu…');
  initMenu();

  if (crazygames.user?.username) {
    menuOverlay.setUsername(crazygames.user.username);
  }

  await new Promise(r => setTimeout(r, 150));

  setProgress(100, 'Ready!');
  await new Promise(r => setTimeout(r, 300));

  // 6. Signal loadingStop when asset loading and scene preparation is complete
  crazygames.loadingStop();
  hideLoadingScreen();

  document.body.style.cursor = 'default';
  lastTickTime = performance.now();
  requestAnimationFrame(renderLoop);

  // 7. Cross-System Link Sharing: Parse URL for invite parameter on game boot (?roomId=... / ?room=... / ?invite=...)
  const urlParams = new URLSearchParams(window.location.search);
  const inviteParam = urlParams.get('roomId') || urlParams.get('room') || urlParams.get('invite');
  if (inviteParam) {
    const cleanRoom = inviteParam.trim().toUpperCase();
    console.log(`[main] Detected invite link on boot: Joining room "${cleanRoom}"`);
    joinFromDirectUrl(cleanRoom);
  }
}

boot();
