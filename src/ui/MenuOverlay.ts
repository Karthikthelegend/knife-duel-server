/**
 * MenuOverlay — full-screen main menu rendered as a DOM overlay.
 * Features:
 * - ⚔ Quick Match (P2P matchmaking with 6-second seamless bot fallback)
 * - 👥 Play with Friend (4-character room codes & direct link sharing ?room=K9X2)
 * - 🤖 Practice vs Bot
 * - Shop, Cases, Missions modals + settings & arena selector.
 */

import type { SaveSystem } from '../systems/save';
import type { AudioSystem } from '../systems/audio';
import { ECONOMY } from '../config/economy';
import { crazygames } from '../systems/crazygames';

export type MenuAction =
  | 'play_quick'
  | 'play_friend'
  | 'play_vs_bot'
  | 'open_shop'
  | 'open_cases'
  | 'open_missions'
  | 'open_settings';

export class MenuOverlay {
  private _root: HTMLElement;
  private _handlers: Partial<Record<MenuAction, () => void>> = {};
  private _save: SaveSystem;
  private _audio: AudioSystem;
  private _shardsEl!: HTMLElement;
  private _userBadgeEl!: HTMLElement;
  private _username = 'Duelist';
  private _selectedArena = 'compound';
  private _selectedRegion = localStorage.getItem('selectedRegion') || 'ASIA';

  constructor(save: SaveSystem, audio: AudioSystem) {
    this._save = save;
    this._audio = audio;
    this._root = document.getElementById('overlay-root')!;
    this._render();
  }

  getSelectedArena(): string {
    return this._selectedArena;
  }

  getSelectedRegion(): string {
    return this._selectedRegion;
  }

  on(action: MenuAction, handler: () => void) {
    this._handlers[action] = handler;
  }

  show() {
    try { document.exitPointerLock?.(); } catch (_) {}
    document.body.style.cursor = 'default';
    this._root.style.display = 'flex';
    this._refreshShards();
  }

  hide() {
    this._root.style.display = 'none';
  }

  setUsername(name: string) {
    this._username = name;
    const txt = document.getElementById('menu-username-text');
    if (txt) txt.textContent = name;
  }

  private _refreshShards() {
    if (this._shardsEl) {
      this._shardsEl.textContent = `${ECONOMY.currency.symbol} ${this._save.data.shards}`;
    }
  }

  private _btn(label: string, action: MenuAction, variant: 'primary' | 'secondary' | 'ghost' = 'primary') {
    const el = document.createElement('button');
    el.className = `menu-btn menu-btn--${variant}`;
    el.textContent = label;
    el.addEventListener('click', () => {
      this._audio.play('ui_click');
      // Only request pointer lock on immediate match starts (Quick Play or Play vs Bot)
      if (action === 'play_quick' || action === 'play_vs_bot') {
        const canvas = document.querySelector('#canvas-container canvas') as HTMLCanvasElement | null;
        if (canvas) {
          canvas.tabIndex = 0;
          canvas.focus();
          try {
            canvas.requestPointerLock();
          } catch (_) {}
        }
      }
      this._handlers[action]?.();
    });
    return el;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // QUICK MATCHMAKING MODAL (RADAR SWEEP + 6S COUNTDOWN)
  // ═══════════════════════════════════════════════════════════════════════════

  showSearchingOverlay(onCancel: () => void): { close: () => void } {
    try { document.exitPointerLock?.(); } catch (_) {}
    document.body.style.cursor = 'default';
    const overlay = document.createElement('div');
    overlay.className = 'net-modal-backdrop';
    overlay.id = 'searching-overlay';

    const card = document.createElement('div');
    card.className = 'net-modal-card';

    card.innerHTML = `
      <div class="net-radar-wrap">
        <div class="net-radar-sweep"></div>
        <div class="net-radar-ring net-radar-ring-1"></div>
        <div class="net-radar-ring net-radar-ring-2"></div>
        <div class="net-radar-center">⚔</div>
      </div>
      <div class="net-modal-title" style="font-size:1.35rem;letter-spacing:.12em;">SEARCHING FOR OPPONENT...</div>
      <div class="net-modal-sub">Connecting to regional duel server</div>
      <button class="menu-btn menu-btn--ghost net-cancel-btn" id="net-searching-cancel">CANCEL</button>
    `;

    overlay.appendChild(card);
    document.body.appendChild(overlay);

    const cancelBtn = card.querySelector('#net-searching-cancel') as HTMLElement;
    cancelBtn.addEventListener('click', () => {
      this._audio.play('ui_click');
      overlay.remove();
      onCancel();
    });

    return {
      close: () => {
        try { overlay.remove(); } catch (_) {}
      },
    };
  }

  showMatchmakingModal(onCancel: () => void): {
    updateProgress: (text: string) => void;
    close: () => void;
  } {
    try { document.exitPointerLock?.(); } catch (_) {}
    document.body.style.cursor = 'default';
    const overlay = document.createElement('div');
    overlay.className = 'net-modal-backdrop';

    const card = document.createElement('div');
    card.className = 'net-modal-card';

    card.innerHTML = `
      <div class="net-radar-wrap">
        <div class="net-radar-sweep"></div>
        <div class="net-radar-ring net-radar-ring-1"></div>
        <div class="net-radar-ring net-radar-ring-2"></div>
        <div class="net-radar-center">⚔</div>
      </div>
      <div class="net-modal-title">SEARCHING FOR OPPONENT...</div>
      <div class="net-modal-sub" id="net-matchmaking-status">Connecting to matchmaking queue...</div>
      <div class="net-countdown-pill" id="net-matchmaking-timer">SEARCHING FOR OPPONENT (5s)…</div>
      <button class="menu-btn menu-btn--ghost net-cancel-btn" id="net-matchmaking-cancel">CANCEL</button>
    `;

    overlay.appendChild(card);
    document.body.appendChild(overlay);

    const cancelBtn = card.querySelector('#net-matchmaking-cancel') as HTMLElement;
    const statusEl  = card.querySelector('#net-matchmaking-status') as HTMLElement;
    const timerEl   = card.querySelector('#net-matchmaking-timer') as HTMLElement;

    cancelBtn.addEventListener('click', () => {
      this._audio.play('ui_click');
      overlay.remove();
      onCancel();
    });

    return {
      updateProgress: (text: string) => {
        if (timerEl) timerEl.textContent = text;
      },
      close: () => {
        overlay.remove();
      },
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PLAY WITH FRIEND MODAL (HOST 4-CHAR CODE & JOIN TAB)
  // ═══════════════════════════════════════════════════════════════════════════

  showFriendModal(
    hostCode: string,
    onJoinCode: (code: string) => void,
    onCancel: () => void,
    isConnectedCheck?: () => boolean
  ): {
    setCopiedLink: () => void;
    setCopiedCode: () => void;
    close: () => void;
    setError: (msg: string) => void;
    setHostError: (msg: string) => void;
    setHostStatus: (msg: string) => void;
  } {
    try { document.exitPointerLock?.(); } catch (_) {}
    document.body.style.cursor = 'default';
    const overlay = document.createElement('div');
    overlay.className = 'net-modal-backdrop';

    const card = document.createElement('div');
    card.className = 'net-modal-card net-friend-card';

    const joinUrl = `${window.location.origin}${window.location.pathname}?room=${hostCode}`;

    card.innerHTML = `
      <div class="net-tabs">
        <button class="net-tab active" id="tab-host-btn">HOST MATCH</button>
        <button class="net-tab" id="tab-join-btn">JOIN MATCH</button>
      </div>

      <!-- Host View -->
      <div id="view-host" class="net-view">
        <div class="net-code-label">SHARE ROOM CODE</div>
        <div class="net-room-code" id="net-host-code">${hostCode}</div>
        <div class="net-button-row">
          <button class="menu-btn menu-btn--secondary net-copy-btn" id="btn-copy-link">📋 COPY LINK</button>
          <button class="menu-btn menu-btn--secondary net-copy-btn" id="btn-copy-code">🔢 COPY CODE</button>
        </div>
        <div class="net-pulse-status" id="net-host-status">
          <span class="net-pulse-dot" id="net-host-dot"></span>
          <span id="net-host-text">Waiting for friend to connect…</span>
        </div>
        <div id="net-host-error" class="net-error-text" style="margin-top:8px;text-align:center;"></div>
      </div>

      <!-- Join View -->
      <div id="view-join" class="net-view" style="display:none;">
        <div class="net-code-label">ENTER 4-CHARACTER ROOM CODE</div>
        <input type="text" id="net-join-input" class="net-code-input" maxlength="4" placeholder="K9X2" spellcheck="false" autocomplete="off" />
        <div id="net-join-error" class="net-error-text"></div>
        <button class="menu-btn menu-btn--primary" id="btn-submit-join">CONNECT & DUEL</button>
      </div>

      <button class="menu-btn menu-btn--ghost net-cancel-btn" id="net-friend-cancel">CANCEL</button>
    `;

    overlay.appendChild(card);
    document.body.appendChild(overlay);

    const tabHostBtn   = card.querySelector('#tab-host-btn') as HTMLElement;
    const tabJoinBtn   = card.querySelector('#tab-join-btn') as HTMLElement;
    const viewHost     = card.querySelector('#view-host') as HTMLElement;
    const viewJoin     = card.querySelector('#view-join') as HTMLElement;
    const copyLinkBtn  = card.querySelector('#btn-copy-link') as HTMLElement;
    const copyCodeBtn  = card.querySelector('#btn-copy-code') as HTMLElement;
    const joinInput    = card.querySelector('#net-join-input') as HTMLInputElement;
    const submitJoin   = card.querySelector('#btn-submit-join') as HTMLElement;
    const errorEl      = card.querySelector('#net-join-error') as HTMLElement;
    const hostErrorEl  = card.querySelector('#net-host-error') as HTMLElement;
    const hostDot      = card.querySelector('#net-host-dot') as HTMLElement;
    const hostText     = card.querySelector('#net-host-text') as HTMLElement;
    const cancelBtn    = card.querySelector('#net-friend-cancel') as HTMLElement;

    // Check initial connection
    if (isConnectedCheck && !isConnectedCheck()) {
      if (hostErrorEl) hostErrorEl.textContent = 'Cannot reach multiplayer server. Please check connection.';
      if (hostDot) hostDot.style.background = '#ef4444';
      if (hostText) hostText.textContent = 'Multiplayer server unreachable';
    }

    // Switch Tabs
    tabHostBtn.addEventListener('click', () => {
      this._audio.play('ui_click');
      tabHostBtn.classList.add('active');
      tabJoinBtn.classList.remove('active');
      viewHost.style.display = 'block';
      viewJoin.style.display = 'none';
      if (isConnectedCheck && !isConnectedCheck()) {
        hostErrorEl.textContent = 'Cannot reach multiplayer server. Please check connection.';
      } else {
        hostErrorEl.textContent = '';
      }
    });

    tabJoinBtn.addEventListener('click', () => {
      this._audio.play('ui_click');
      tabJoinBtn.classList.add('active');
      tabHostBtn.classList.remove('active');
      viewJoin.style.display = 'block';
      viewHost.style.display = 'none';
      if (isConnectedCheck && !isConnectedCheck()) {
        errorEl.textContent = 'Cannot reach multiplayer server. Please check connection.';
      } else {
        errorEl.textContent = '';
      }
      setTimeout(() => joinInput.focus(), 100);
    });

    // Copy Invite Link using CrazyGames inviteLink SDK with fallback
    copyLinkBtn.addEventListener('click', async () => {
      this._audio.play('ui_click');
      try {
        const link = await crazygames.getInviteLink({ roomId: hostCode });
        await navigator.clipboard.writeText(link);
        copyLinkBtn.textContent = '✔ LINK COPIED!';
        setTimeout(() => { copyLinkBtn.textContent = '📋 COPY LINK'; }, 2000);
      } catch (_) {
        navigator.clipboard.writeText(joinUrl).then(() => {
          copyLinkBtn.textContent = '✔ LINK COPIED!';
          setTimeout(() => { copyLinkBtn.textContent = '📋 COPY LINK'; }, 2000);
        });
      }
    });

    // Copy Room Code
    copyCodeBtn.addEventListener('click', () => {
      this._audio.play('ui_click');
      navigator.clipboard.writeText(hostCode).then(() => {
        copyCodeBtn.textContent = '✔ COPIED!';
        setTimeout(() => { copyCodeBtn.textContent = '🔢 COPY CODE'; }, 2000);
      });
    });

    // Join Code Submit
    const triggerJoin = () => {
      if (isConnectedCheck && !isConnectedCheck()) {
        errorEl.textContent = 'Cannot reach multiplayer server. Please check connection.';
        return;
      }
      const code = joinInput.value.trim().toUpperCase();
      if (code.length < 4) {
        errorEl.textContent = 'Please enter a valid 4-character code.';
        return;
      }
      const canvas = document.querySelector('#canvas-container canvas') as HTMLCanvasElement | null;
      if (canvas) {
        canvas.tabIndex = 0;
        canvas.focus();
        try {
          canvas.requestPointerLock();
        } catch (_) {}
      }
      errorEl.textContent = 'Connecting to room…';
      this._audio.play('ui_click');
      onJoinCode(code);
    };

    submitJoin.addEventListener('click', triggerJoin);
    joinInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') triggerJoin();
    });

    // Auto-uppercase input
    joinInput.addEventListener('input', () => {
      joinInput.value = joinInput.value.toUpperCase();
      if (isConnectedCheck && !isConnectedCheck()) {
        errorEl.textContent = 'Cannot reach multiplayer server. Please check connection.';
      } else {
        errorEl.textContent = '';
      }
    });

    cancelBtn.addEventListener('click', () => {
      this._audio.play('ui_click');
      overlay.remove();
      onCancel();
    });

    return {
      setCopiedLink: () => {
        copyLinkBtn.textContent = '✔ COPIED!';
        setTimeout(() => { copyLinkBtn.textContent = '📋 COPY LINK'; }, 2000);
      },
      setCopiedCode: () => {
        copyCodeBtn.textContent = '✔ COPIED!';
        setTimeout(() => { copyCodeBtn.textContent = '🔢 COPY CODE'; }, 2000);
      },
      close: () => {
        overlay.remove();
      },
      setError: (msg: string) => {
        errorEl.textContent = msg;
      },
      setHostError: (msg: string) => {
        if (hostErrorEl) hostErrorEl.textContent = msg;
      },
      setHostStatus: (msg: string) => {
        if (hostText) hostText.textContent = msg;
      },
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // DIRECT URL CONNECTING OVERLAY (?room=K9X2)
  // ═══════════════════════════════════════════════════════════════════════════

  showDirectConnectingModal(roomCode: string, onCancel: () => void): {
    close: () => void;
    setError: (msg: string) => void;
  } {
    const overlay = document.createElement('div');
    overlay.className = 'net-modal-backdrop';

    const card = document.createElement('div');
    card.className = 'net-modal-card';

    card.innerHTML = `
      <div class="net-radar-wrap">
        <div class="net-radar-sweep"></div>
        <div class="net-radar-center">🔗</div>
      </div>
      <div class="net-modal-title">JOINING ROOM ${roomCode}…</div>
      <div class="net-modal-sub" id="net-direct-status">Connecting to host via WebRTC…</div>
      <div id="net-direct-error" class="net-error-text"></div>
      <button class="menu-btn menu-btn--ghost net-cancel-btn" id="net-direct-cancel">CANCEL</button>
    `;

    overlay.appendChild(card);
    document.body.appendChild(overlay);

    const cancelBtn = card.querySelector('#net-direct-cancel') as HTMLElement;
    const errorEl   = card.querySelector('#net-direct-error') as HTMLElement;

    cancelBtn.addEventListener('click', () => {
      this._audio.play('ui_click');
      overlay.remove();
      onCancel();
    });

    return {
      close: () => overlay.remove(),
      setError: (msg: string) => { errorEl.textContent = msg; },
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // MAIN MENU RENDERING
  // ═══════════════════════════════════════════════════════════════════════════

  private _render() {
    const style = document.createElement('style');
    style.textContent = `
      #overlay-root {
        background: radial-gradient(ellipse at 50% 80%, #16213e 0%, #0a0a12 70%);
        display: flex; flex-direction: column; align-items: center; justify-content: center;
        gap: 0; pointer-events: all;
      }
      .menu-title {
        font-family: 'Orbitron', sans-serif;
        font-size: clamp(3rem, 10vw, 5.8rem); font-weight: 900;
        background: linear-gradient(135deg, #ff4444, #ffaa00 60%, #ff4444);
        -webkit-background-clip: text; -webkit-text-fill-color: transparent;
        background-clip: text; filter: drop-shadow(0 0 40px rgba(255,68,68,.6));
        margin-bottom: 6px; letter-spacing: .05em;
      }
      .menu-subtitle {
        font-family: 'Rajdhani', sans-serif; font-size: 1rem;
        color: rgba(255,255,255,.45); letter-spacing: .3em; text-transform: uppercase;
        margin-bottom: 40px;
      }
      .menu-actions { display: flex; flex-direction: column; gap: 10px; width: min(340px, 86vw); }
      .menu-btn {
        width: 100%; padding: 14px 24px; border: none; border-radius: 10px;
        font-family: 'Rajdhani', sans-serif; font-size: 1.1rem; font-weight: 700;
        letter-spacing: .1em; text-transform: uppercase; cursor: pointer;
        transition: transform .1s, box-shadow .15s, filter .1s;
        position: relative; overflow: hidden;
      }
      .menu-btn::after {
        content: ''; position: absolute; inset: 0;
        background: linear-gradient(135deg, rgba(255,255,255,.15), transparent);
        pointer-events: none;
      }
      .menu-btn:hover { transform: translateY(-2px); filter: brightness(1.15); }
      .menu-btn:active { transform: scale(.97); }
      .menu-btn--primary {
        background: linear-gradient(135deg, #dc2626, #ef4444);
        color: #fff; box-shadow: 0 4px 24px rgba(220,38,38,.5);
        font-size: 1.25rem; padding: 16px 28px;
      }
      .menu-btn--secondary {
        background: rgba(255,255,255,.07); color: rgba(255,255,255,.85);
        border: 1px solid rgba(255,255,255,.12);
      }
      .menu-btn--ghost {
        background: transparent; color: rgba(255,255,255,.45);
        font-size: .85rem; padding: 8px 12px;
      }
      .menu-row { display: flex; gap: 8px; width: 100%; }
      .menu-row .menu-btn { flex: 1; }
      .menu-shards {
        font-family: 'Orbitron', sans-serif; font-size: .9rem; font-weight: 700;
        color: #ffaa00; margin-top: 20px; letter-spacing: .05em;
        filter: drop-shadow(0 0 6px rgba(255,170,0,.5));
      }
      .menu-version { color: rgba(255,255,255,.15); font-size:.7rem; margin-top:10px; }
      .menu-divider { width: 100%; height:1px; background: rgba(255,255,255,.08); margin: 6px 0; }
      .menu-region-wrap {
        display: flex; flex-direction: column; gap: 5px; width: 100%; margin-bottom: 6px;
      }
      .menu-region-label {
        font-family: 'Rajdhani', sans-serif; font-size: 0.72rem; font-weight: 700;
        letter-spacing: 0.18em; color: rgba(255,255,255,0.45); text-align: center; text-transform: uppercase;
      }
      .menu-region-select {
        width: 100%; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.1);
        border-radius: 8px; padding: 7px 10px; color: #38bdf8; font-family: 'Rajdhani', sans-serif;
        font-size: 0.85rem; font-weight: 700; outline: none; cursor: pointer; text-align-last: center;
        transition: border-color 0.15s ease, background 0.15s ease;
      }
      .menu-region-select:hover, .menu-region-select:focus {
        border-color: #38bdf8; background: rgba(56,189,248,0.08);
      }
      .menu-region-select option {
        background: #0f172a; color: #f8fafc; font-family: 'Rajdhani', sans-serif; font-weight: 600;
      }
      .menu-arena-wrap {
        display: flex; flex-direction: column; gap: 5px; width: 100%; margin-bottom: 4px;
      }
      .menu-arena-label {
        font-family: 'Rajdhani', sans-serif; font-size: 0.72rem; font-weight: 700;
        letter-spacing: 0.18em; color: rgba(255,255,255,0.45); text-align: center; text-transform: uppercase;
      }
      .menu-arena-tabs {
        display: flex; gap: 4px; background: rgba(255,255,255,0.06); padding: 3px;
        border-radius: 8px; border: 1px solid rgba(255,255,255,0.1);
      }
      .menu-arena-tab {
        flex: 1; padding: 6px 2px; border: none; border-radius: 6px;
        background: transparent; color: rgba(255,255,255,0.55);
        font-family: 'Rajdhani', sans-serif; font-size: 0.75rem; font-weight: 700;
        letter-spacing: 0.04em; cursor: pointer; transition: all 0.15s ease;
      }
      .menu-arena-tab:hover {
        color: #fff; background: rgba(255,255,255,0.08);
      }
      .menu-arena-tab.active {
        background: #38bdf8; color: #0f172a; font-weight: 800;
        box-shadow: 0 2px 8px rgba(56,189,248,0.4);
      }

      /* ── Modern Cyberpunk Modals ───────────────────────────────────────── */
      .net-modal-backdrop {
        position: fixed; inset: 0; background: rgba(0, 0, 0, 0.85);
        backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
        display: flex; align-items: center; justify-content: center;
        z-index: 100; animation: fadeIn .2s ease;
      }
      .net-modal-card {
        background: rgba(15, 23, 42, 0.92);
        border: 1px solid rgba(255, 255, 255, 0.16);
        border-radius: 20px; padding: 32px 28px;
        width: min(380px, 90vw); display: flex; flex-direction: column;
        align-items: center; gap: 16px; box-shadow: 0 16px 48px rgba(0,0,0,0.8);
        text-align: center;
      }
      .net-modal-title {
        font-family: 'Orbitron', sans-serif; font-size: 1.4rem; font-weight: 900;
        letter-spacing: .12em; color: #f8fafc; text-shadow: 0 0 16px rgba(56,189,248,0.5);
      }
      .net-modal-sub {
        font-family: 'Rajdhani', sans-serif; font-size: 0.9rem; color: #94a3b8;
        letter-spacing: .06em;
      }

      /* Radar Sweep Animation */
      .net-radar-wrap {
        position: relative; width: 90px; height: 90px; border-radius: 50%;
        background: radial-gradient(circle, rgba(56,189,248,0.15), rgba(15,23,42,0.6));
        border: 2px solid rgba(56,189,248,0.4); display: flex; align-items: center; justify-content: center;
        overflow: hidden; box-shadow: 0 0 24px rgba(56,189,248,0.25);
      }
      .net-radar-ring {
        position: absolute; border: 1px dashed rgba(56,189,248,0.3); border-radius: 50%;
      }
      .net-radar-ring-1 { width: 55px; height: 55px; }
      .net-radar-ring-2 { width: 80px; height: 80px; }
      .net-radar-sweep {
        position: absolute; inset: 0;
        background: conic-gradient(from 0deg, transparent 60%, rgba(56,189,248,0.4) 100%);
        border-radius: 50%; animation: radarSpin 2s linear infinite;
      }
      .net-radar-center {
        position: relative; z-index: 2; font-size: 1.6rem;
      }
      @keyframes radarSpin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }

      .net-countdown-pill {
        font-family: 'Orbitron', sans-serif; font-size: 0.85rem; font-weight: 800;
        color: #38bdf8; background: rgba(56,189,248,0.12); padding: 5px 16px;
        border-radius: 12px; border: 1px solid rgba(56,189,248,0.3);
      }
      .net-cancel-btn {
        margin-top: 4px; font-size: 0.85rem !important; width: auto !important;
      }

      /* Play with Friend Card */
      .net-friend-card {
        padding: 26px 24px; gap: 14px;
      }
      .net-tabs {
        display: flex; width: 100%; gap: 6px; background: rgba(255,255,255,0.06);
        padding: 3px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.1);
      }
      .net-tab {
        flex: 1; padding: 8px 4px; border: none; border-radius: 7px;
        background: transparent; color: rgba(255,255,255,0.55);
        font-family: 'Rajdhani', sans-serif; font-size: 0.85rem; font-weight: 800;
        cursor: pointer; transition: all .15s ease;
      }
      .net-tab.active {
        background: #f59e0b; color: #0f172a; font-weight: 800;
        box-shadow: 0 2px 10px rgba(245,158,11,0.4);
      }
      .net-view { width: 100%; display: flex; flex-direction: column; align-items: center; gap: 12px; }
      .net-code-label {
        font-family: 'Rajdhani', sans-serif; font-size: 0.75rem; font-weight: 700;
        letter-spacing: .2em; color: rgba(255,255,255,0.5); text-transform: uppercase;
      }
      .net-room-code {
        font-family: 'Orbitron', monospace; font-size: 3.2rem; font-weight: 900;
        letter-spacing: 0.3em; color: #fbbf24; text-shadow: 0 0 28px rgba(251,191,36,0.6);
        background: rgba(0,0,0,0.35); padding: 8px 20px; border-radius: 12px;
        border: 1px solid rgba(251,191,36,0.4); width: 100%; box-sizing: border-box;
      }
      .net-button-row { display: flex; gap: 8px; width: 100%; }
      .net-button-row .menu-btn { flex: 1; padding: 10px 12px; font-size: 0.85rem; }
      .net-pulse-status {
        display: flex; align-items: center; gap: 8px; font-family: 'Rajdhani', sans-serif;
        font-size: 0.85rem; font-weight: 700; color: #cbd5e1;
      }
      .net-pulse-dot {
        width: 8px; height: 8px; border-radius: 50%; background: #4ade80;
        box-shadow: 0 0 8px #4ade80; animation: pulseDot 1.2s infinite alternate;
      }
      @keyframes pulseDot {
        from { opacity: 0.4; transform: scale(0.9); }
        to { opacity: 1.0; transform: scale(1.3); }
      }
      .net-code-input {
        width: 100%; background: rgba(0,0,0,0.45); border: 2px solid rgba(56,189,248,0.5);
        border-radius: 12px; padding: 12px; font-family: 'Orbitron', monospace;
        font-size: 2rem; font-weight: 900; letter-spacing: 0.25em; text-align: center;
        color: #38bdf8; outline: none; transition: border-color .15s ease;
      }
      .net-code-input:focus { border-color: #38bdf8; box-shadow: 0 0 16px rgba(56,189,248,0.4); }
      .net-error-text {
        color: #ef4444; font-family: 'Rajdhani', sans-serif; font-size: 0.85rem;
        font-weight: 700; min-height: 18px;
      }
      #menu-top-gear:hover {
        transform: scale(1.12) rotate(35deg) !important;
        background: rgba(56, 189, 248, 0.22) !important;
        border-color: #38bdf8 !important;
        box-shadow: 0 0 20px rgba(56, 189, 248, 0.6) !important;
      }
      #menu-top-gear:active {
        transform: scale(0.95) rotate(70deg) !important;
      }
      @keyframes fadeIn {
        from { opacity: 0; }
        to { opacity: 1; }
      }
    `;
    document.head.appendChild(style);

    const topGear = document.createElement('button');
    topGear.id = 'menu-top-gear';
    topGear.setAttribute('aria-label', 'Settings');
    topGear.textContent = '⚙';
    topGear.style.cssText = `
      position: fixed; top: 20px; right: 24px; width: 44px; height: 44px;
      border-radius: 50%; background: rgba(15, 23, 42, 0.85);
      border: 1px solid rgba(56, 189, 248, 0.4); color: #38bdf8;
      font-size: 1.35rem; cursor: pointer; display: flex;
      align-items: center; justify-content: center; backdrop-filter: blur(8px);
      box-shadow: 0 4px 18px rgba(0, 0, 0, 0.5); z-index: 200;
      transition: transform 0.18s cubic-bezier(0.175, 0.885, 0.32, 1.275), background 0.15s, border-color 0.15s, box-shadow 0.15s;
    `;
    topGear.addEventListener('click', () => {
      this._audio.play('ui_click');
      this._handlers['open_settings']?.();
    });

    const title    = document.createElement('div');
    title.className = 'menu-title';
    title.textContent = 'KNIFE DUEL';

    const subtitle  = document.createElement('div');
    subtitle.className = 'menu-subtitle';
    subtitle.textContent = '1 vs 1 · Throw · Slash · Win';

    const actions  = document.createElement('div');
    actions.className = 'menu-actions';

    // ── Arena / Map Selector ───────────────────────────────────────────────
    const arenaWrap = document.createElement('div');
    arenaWrap.className = 'menu-arena-wrap';

    const arenaLabel = document.createElement('div');
    arenaLabel.className = 'menu-arena-label';
    arenaLabel.textContent = 'Select Arena';

    const arenaTabs = document.createElement('div');
    arenaTabs.className = 'menu-arena-tabs';

    const maps = [
      { id: 'compound', label: 'Compound' },
      { id: 'split', label: 'Split' },
    ];

    const tabButtons: HTMLButtonElement[] = [];
    maps.forEach(m => {
      const btn = document.createElement('button');
      btn.className = `menu-arena-tab ${m.id === this._selectedArena ? 'active' : ''}`;
      btn.textContent = m.label;
      btn.addEventListener('click', () => {
        this._selectedArena = m.id;
        this._audio.play('ui_click');
        tabButtons.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
      });
      tabButtons.push(btn);
      arenaTabs.appendChild(btn);
    });

    arenaWrap.append(arenaLabel, arenaTabs);

    // ── Region Selector ───────────────────────────────────────────────────
    const regionWrap = document.createElement('div');
    regionWrap.className = 'menu-region-wrap';

    const regionLabel = document.createElement('div');
    regionLabel.className = 'menu-region-label';
    regionLabel.textContent = 'Server Region';

    const regionSelect = document.createElement('select');
    regionSelect.className = 'menu-region-select';
    regionSelect.id = 'menu-region-select';

    const regions = [
      { id: 'ASIA', label: '🌏 ASIA (Auto - Low Ping)' },
      { id: 'EU',   label: '🌍 EU (Frankfurt)' },
      { id: 'NA',   label: '🌎 NA (US East)' },
    ];

    regions.forEach(r => {
      const opt = document.createElement('option');
      opt.value = r.id;
      opt.textContent = r.label;
      if (r.id === this._selectedRegion) opt.selected = true;
      regionSelect.appendChild(opt);
    });

    regionSelect.addEventListener('change', () => {
      this._selectedRegion = regionSelect.value;
      localStorage.setItem('selectedRegion', this._selectedRegion);
      this._audio.play('ui_click');
    });

    regionWrap.append(regionLabel, regionSelect);

    // ── Play Actions ───────────────────────────────────────────────────────
    // Primary: QUICK MATCH (Instant P2P / Bot fallback)
    const playQuick   = this._btn('⚔ PLAY (QUICK MATCH)', 'play_quick',  'primary');
    const playFriend  = this._btn('👥 PLAY WITH FRIEND', 'play_friend', 'secondary');
    const playBot     = this._btn('🤖 PRACTICE VS BOT',  'play_vs_bot', 'secondary');

    const row = document.createElement('div');
    row.className = 'menu-row';
    row.append(playFriend, playBot);

    const divider  = document.createElement('div'); divider.className = 'menu-divider';
    const divider2 = document.createElement('div'); divider2.className = 'menu-divider';

    const shop     = this._btn('🛒 Shop',       'open_shop',       'ghost');
    const cases    = this._btn('📦 Cases',      'open_cases',      'ghost');
    const missions = this._btn('🎯 Missions',   'open_missions',   'ghost');
    const settings = this._btn('⚙ Settings',   'open_settings',   'ghost');

    const shopRow = document.createElement('div');
    shopRow.className = 'menu-row';
    shopRow.append(shop, cases, missions, settings);

    actions.append(regionWrap, arenaWrap, playQuick, row, divider, shopRow, divider2);

    const shards = document.createElement('div');
    shards.className = 'menu-shards';
    shards.textContent = `${ECONOMY.currency.symbol} ${this._save.data.shards}`;
    shards.title = 'Click to add +500 testing stars';
    shards.style.cursor = 'pointer';
    shards.style.userSelect = 'none';
    shards.addEventListener('click', () => {
      this._save.addShards(500);
      this._audio.play('round_win');
      this._refreshShards();
    });
    const userBadge = document.createElement('div');
    userBadge.id = 'menu-user-badge';
    userBadge.style.cssText = `
      position: fixed; top: 20px; left: 24px; padding: 7px 16px;
      border-radius: 20px; background: rgba(15, 23, 42, 0.85);
      border: 1px solid rgba(56, 189, 248, 0.4); color: #38bdf8;
      font-family: 'Rajdhani', sans-serif; font-size: 0.95rem; font-weight: 700;
      letter-spacing: 0.08em; display: flex; align-items: center; gap: 8px;
      backdrop-filter: blur(8px); box-shadow: 0 4px 18px rgba(0,0,0,0.5); z-index: 200;
      text-transform: uppercase; user-select: none;
    `;
    userBadge.innerHTML = `<span>👤</span> <span id="menu-username-text">${this._username}</span>`;
    this._userBadgeEl = userBadge;

    this._root.append(userBadge, topGear, title, subtitle, actions, shards);
    this._root.style.display = 'flex';
  }
}
