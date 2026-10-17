/**
 * HUD — DOM overlay for Deadshot-style match HUD and responsive Mobile Touch Controls.
 * Pure HTML/CSS/DOM overlay mounted into #hud-root over the Three.js canvas.
 *
 * 1. MATCH HUD (DEADSHOT STYLE):
 *  - Center: Minimalist circular crosshair with dynamic spread on movement.
 *  - Top-Center: "ROUND 1", "ROUND 2", "FINAL ROUND" (fades out after 2s) + match timer.
 *  - Top-Left: "YOU" + 2 round win pips + current win streak flame counter.
 *  - Top-Right: "OPPONENT" + 2 round win pips.
 *  - Bottom-Right: Knife throw cooldown ring / indicator.
 *
 * 2. MOBILE TOUCH CONTROLS:
 *  - Auto-detect touch devices on initial touch interaction.
 *  - Left screen half: Floating virtual thumbstick for WASD movement.
 *  - Right screen half: Dragging rotates the camera look angle.
 *  - Dedicated UI action buttons: Large THROW, SLIDE, JUMP, DASH, SLASH, POV.
 *  - touch-action: none and mobile safe-areas compliance throughout.
 */

import * as THREE from 'three';
import type { Player } from '../entities/Player';
import type { InputSystem } from '../systems/input';
import type { CameraSystem } from '../systems/camera';
import type { AudioSystem } from '../systems/audio';
import type { SaveSystem } from '../systems/save';
import { GAMEPLAY } from '../config/gameplay';

// ── Minecraft Heart Bitmaps ──────────────────────────────────────────────────

const HEART_MAP = [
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

function buildHeartSvg(state: 'full' | 'half' | 'empty' | 'flash'): string {
  const border = '#09090b';
  let fill = '#e11d48';
  let highlight = '#ffffff';

  if (state === 'empty') {
    fill = '#27272a';
    highlight = '#52525b';
  } else if (state === 'flash') {
    fill = '#ffffff';
    highlight = '#ffffff';
  }

  let rects = '';
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const v = HEART_MAP[r][c];
      if (v === 0) continue;
      if (state === 'half' && c >= 4 && v >= 2) {
        const emptyColor = v === 3 ? '#52525b' : '#27272a';
        rects += `<rect x="${c}" y="${r}" width="1" height="1" fill="${emptyColor}"/>`;
        continue;
      }
      const color = v === 1 ? border : v === 3 ? highlight : fill;
      rects += `<rect x="${c}" y="${r}" width="1" height="1" fill="${color}"/>`;
    }
  }

  return `<svg viewBox="0 0 9 9" width="22" height="22" style="image-rendering:pixelated;shape-rendering:crispEdges;display:block;">${rects}</svg>`;
}

export class HUD {
  private _root: HTMLElement;

  // External system bindings
  private _input?: InputSystem;
  private _camera?: CameraSystem;
  private _audio?: AudioSystem;
  private _save?: SaveSystem;

  // HUD Elements
  private _crosshairEl: HTMLElement;
  private _roundBannerEl: HTMLElement;
  private _matchTimerEl: HTMLElement;

  // Win Pips & Cards
  private _pipYou1: HTMLElement;
  private _pipYou2: HTMLElement;
  private _pipYou3: HTMLElement;
  private _pipOpp1: HTMLElement;
  private _pipOpp2: HTMLElement;
  private _pipOpp3: HTMLElement;
  private _streakValEl: HTMLElement;
  private _streakWrapEl: HTMLElement;

  // Settings Menu State
  private _settingsModal: HTMLElement | null = null;
  private _isSettingsOpen = false;
  private _onPauseToggle?: (isPaused: boolean) => void;

  // Health
  private _heartEls: HTMLElement[] = [];
  private _healthText: HTMLElement;
  private _prevHp = 100;
  private _damageResetTimer: number | null = null;

  // Feed & Badges
  private _killFeed: HTMLElement;
  private _hitCounterBadge: HTMLElement;
  private _countdownOverlay: HTMLElement;
  private _roundResultOverlay: HTMLElement;
  private _arenaBanner: HTMLElement;

  // Dynamic Crosshair Spread
  private _currentSpread = 10;
  private _prevSpreadStr = '';

  // Banner Fadeout Timer
  private _bannerFadeTimer: number | null = null;
  private _countdownHideTimer: number | null = null;

  // DOM State Cache (Zero DOM-thrashing at 100+ FPS)
  private _prevScoreYou = -1;
  private _prevScoreOpp = -1;
  private _prevTimerSecs = -1;
  private _prevTimerColor = '';
  private _prevActiveStreak = -1;
  private _prevHitCounter = -1;
  private _prevHealthText = '';
  private _prevTouchCooldown: boolean | null = null;
  private _heartStates: string[] = [];

  // Mobile Touch Controls State
  private _isTouchMode = false;
  private _touchMoveZone: HTMLElement;
  private _touchLookZone: HTMLElement;
  private _joystickBase: HTMLElement;
  private _joystickKnob: HTMLElement;
  private _moveTouchId: number | null = null;
  private _lookTouchId: number | null = null;
  private _baseX = 0;
  private _baseY = 0;
  private _lastLookX = 0;
  private _lastLookY = 0;

  // Action Buttons
  private _btnThrow: HTMLElement;
  private _btnSlide: HTMLElement;
  private _btnJump: HTMLElement;
  private _btnMelee: HTMLElement;

  constructor(
    input?: InputSystem,
    camera?: CameraSystem,
    audio?: AudioSystem,
    save?: SaveSystem
  ) {
    this._input = input;
    this._camera = camera;
    this._audio = audio;
    this._save = save;

    this._root = document.getElementById('hud-root')!;
    this._root.innerHTML = HUD._template();

    // Cache Match HUD Elements
    this._crosshairEl        = document.getElementById('hud-crosshair')!;
    this._roundBannerEl      = document.getElementById('hud-round-banner')!;
    this._matchTimerEl       = document.getElementById('hud-match-timer')!;
    this._pipYou1            = document.getElementById('pip-you-1')!;
    this._pipYou2            = document.getElementById('pip-you-2')!;
    this._pipYou3            = document.getElementById('pip-you-3')!;
    this._pipOpp1            = document.getElementById('pip-opp-1')!;
    this._pipOpp2            = document.getElementById('pip-opp-2')!;
    this._pipOpp3            = document.getElementById('pip-opp-3')!;
    this._streakValEl        = document.getElementById('hud-streak-val')!;
    this._streakWrapEl       = document.getElementById('hud-streak-wrap')!;
    this._healthText         = document.getElementById('hud-health-text')!;
    this._killFeed           = document.getElementById('hud-killfeed')!;
    this._hitCounterBadge    = document.getElementById('hud-hit-badge')!;
    this._countdownOverlay   = document.getElementById('hud-countdown')!;
    this._roundResultOverlay = document.getElementById('hud-round-result')!;
    this._arenaBanner        = document.getElementById('hud-arena-banner')!;

    // Cache Hearts
    for (let i = 1; i <= 10; i++) {
      const el = document.getElementById(`mc-heart-${i}`);
      if (el) this._heartEls.push(el);
    }
    this._renderHearts(100, false);
    this._ensureDamageElements();

    // Cache Touch Elements
    this._touchMoveZone = document.getElementById('touch-move-zone')!;
    this._touchLookZone = document.getElementById('touch-look-zone')!;
    this._joystickBase  = document.getElementById('touch-joystick-base')!;
    this._joystickKnob  = document.getElementById('touch-joystick-knob')!;
    this._btnThrow      = document.getElementById('btn-touch-throw')!;
    this._btnSlide      = document.getElementById('btn-touch-slide')!;
    this._btnJump       = document.getElementById('btn-touch-jump')!;
    this._btnMelee      = document.getElementById('btn-touch-melee')!;

    this._setupTouchControls();
  }

  bind(input: InputSystem, camera: CameraSystem, audio?: AudioSystem, save?: SaveSystem) {
    this._input = input;
    this._camera = camera;
    if (audio) this._audio = audio;
    if (save) this._save = save;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 1. MATCH HUD UPDATES
  // ═══════════════════════════════════════════════════════════════════════════

  /** Display "ROUND 1", "ROUND 2", or "FINAL ROUND", fading out automatically after 2s */
  showRoundBanner(roundNum: number, youWon: number, oppWon: number) {
    if (this._bannerFadeTimer !== null) {
      window.clearTimeout(this._bannerFadeTimer);
      this._bannerFadeTimer = null;
    }

    let text = `ROUND ${roundNum}`;
    if (youWon === 1 && oppWon === 1) {
      text = 'FINAL ROUND';
    } else if (youWon === 1 || oppWon === 1) {
      text = (roundNum >= 3) ? 'FINAL ROUND' : `ROUND ${roundNum}`;
    }

    this._roundBannerEl.textContent = text;
    this._roundBannerEl.classList.add('visible');

    this._bannerFadeTimer = window.setTimeout(() => {
      this._roundBannerEl.classList.remove('visible');
      this._bannerFadeTimer = null;
    }, 2000); // Fades out after 2 seconds
  }

  setOpponentName(name: string) {
    const el = document.getElementById('hud-opp-name');
    if (el) el.textContent = name;
  }

  private _ensureDamageElements() {
    if (!document.getElementById('damage-vignette')) {
      const div = document.createElement('div');
      div.id = 'damage-vignette';
      div.style.cssText = 'position:fixed; top:0; left:0; width:100vw; height:100vh; box-shadow:inset 0 0 150px rgba(255,0,0,0); pointer-events:none; transition: box-shadow 0.1s ease-out; z-index: 10;';
      document.body.appendChild(div);
    }
    if (!document.getElementById('damage-indicator')) {
      const img = document.createElement('img');
      img.id = 'damage-indicator';
      img.src = "data:image/svg+xml;utf8,<svg viewBox='0 0 100 100' xmlns='http://www.w3.org/2000/svg'><path d='M50 10 L90 90 L50 70 L10 90 Z' fill='red'/></svg>";
      img.style.cssText = "position:fixed; top:50%; left:50%; width:100px; height:100px; margin-top:-50px; margin-left:-50px; opacity:0; pointer-events:none; z-index: 11; transition: opacity 0.2s;";
      document.body.appendChild(img);
    }
  }

  private _damageIndicatorTimer: number | null = null;
  private _vignetteShadowTimer: number | null = null;

  triggerDamage(attackerPos: THREE.Vector3, playerPos: THREE.Vector3, cameraRotationY: number) {
    this._ensureDamageElements();
    const indicator = document.getElementById('damage-indicator');
    const vignette = document.getElementById('damage-vignette');

    if (indicator) {
      const angle = Math.atan2(attackerPos.x - playerPos.x, attackerPos.z - playerPos.z) - cameraRotationY;
      indicator.style.transform = "rotate(" + (angle * 180 / Math.PI) + "deg) translateY(-150px)";
      indicator.style.opacity = '1';

      if (this._damageIndicatorTimer) clearTimeout(this._damageIndicatorTimer);
      this._damageIndicatorTimer = window.setTimeout(() => {
        indicator.style.opacity = '0';
      }, 500);
    }

    if (vignette) {
      vignette.style.boxShadow = 'inset 0 0 150px rgba(255,0,0,0.6)';
      if (this._vignetteShadowTimer) clearTimeout(this._vignetteShadowTimer);
      this._vignetteShadowTimer = window.setTimeout(() => {
        vignette.style.boxShadow = 'inset 0 0 150px rgba(255,0,0,0)';
      }, 500);
    }
  }

  update(
    player: Player,
    scoreYou: number,
    scoreOpponent: number,
    timeLeft: number,
    pov: 'first' | 'third',
    throwCooldownRatio = 0,
    winStreak = 0,
    dt = 0.016
  ) {
    // ── Dynamic Crosshair Spread on Movement (quantized to 0.5px to eliminate CSS thrashing) ───
    const speed = Math.hypot(player.body.velocity.x, player.body.velocity.z);
    const isMoving = speed > 0.6 || !player.body.onGround || player.isSliding;
    const targetSpread = isMoving ? (16 + Math.min(12, speed * 0.7)) : 10;
    this._currentSpread = THREE.MathUtils.lerp(this._currentSpread, targetSpread, Math.min(1, 14 * dt));
    const spreadRounded = Math.round(this._currentSpread * 2) * 0.5;
    const spreadStr = `${spreadRounded}px`;
    if (spreadStr !== this._prevSpreadStr) {
      this._prevSpreadStr = spreadStr;
      this._crosshairEl.style.setProperty('--crosshair-spread', spreadStr);
    }

    // ── Top-Left: "YOU" + 3 Round Win Pips + Flame Streak ─────────────────
    if (scoreYou !== this._prevScoreYou) {
      this._prevScoreYou = scoreYou;
      this._pipYou1.classList.toggle('active-you', scoreYou >= 1);
      this._pipYou2.classList.toggle('active-you', scoreYou >= 2);
      this._pipYou3.classList.toggle('active-you', scoreYou >= 3);
    }

    const activeStreak = (this._save?.data.stats.winStreak ?? winStreak);
    if (activeStreak !== this._prevActiveStreak) {
      this._prevActiveStreak = activeStreak;
      this._streakValEl.textContent = String(activeStreak);
      this._streakWrapEl.style.display = 'flex';
    }

    // ── Top-Right: "OPPONENT" + 3 Round Win Pips ──────────────────────────
    if (scoreOpponent !== this._prevScoreOpp) {
      this._prevScoreOpp = scoreOpponent;
      this._pipOpp1.classList.toggle('active-opp', scoreOpponent >= 1);
      this._pipOpp2.classList.toggle('active-opp', scoreOpponent >= 2);
      this._pipOpp3.classList.toggle('active-opp', scoreOpponent >= 3);
    }

    // ── Top-Center: Match Timer (Update only once per whole second) ─────────
    const totalSecs = Math.max(0, Math.floor(timeLeft));
    if (totalSecs !== this._prevTimerSecs) {
      this._prevTimerSecs = totalSecs;
      const mins = Math.floor(totalSecs / 60);
      const secs = totalSecs % 60;
      this._matchTimerEl.textContent = `${mins}:${secs.toString().padStart(2, '0')}`;
      const color = totalSecs <= 10 ? '#ef4444' : '#f8fafc';
      if (color !== this._prevTimerColor) {
        this._prevTimerColor = color;
        this._matchTimerEl.style.color = color;
      }
    }

    // Sync touch throw button cooldown if in mobile mode
    if (this._isTouchMode) {
      const isCooldown = throwCooldownRatio > 0.01;
      if (isCooldown !== this._prevTouchCooldown) {
        this._prevTouchCooldown = isCooldown;
        this._btnThrow?.classList.toggle('on-cooldown', isCooldown);
      }
    }

    // ── Minecraft 10-Hearts Health System ─────────────────────────────────
    const hp = Math.max(0, player.health);
    if (hp !== this._prevHp) {
      if (hp < this._prevHp) {
        const prevFull = Math.ceil(this._prevHp / 10);
        const currFull = Math.floor(hp / 10);

        for (let i = 1; i <= 10; i++) {
          const el = this._heartEls[i - 1];
          if (!el) continue;

          if (i > currFull && i <= prevFull) {
            this._heartStates[i - 1] = 'flash';
            el.innerHTML = buildHeartSvg('flash');
            el.classList.add('heart-shake');
          } else if (i <= currFull) {
            if (this._heartStates[i - 1] !== 'full') {
              this._heartStates[i - 1] = 'full';
              el.innerHTML = buildHeartSvg('full');
            }
          } else {
            if (this._heartStates[i - 1] !== 'empty') {
              this._heartStates[i - 1] = 'empty';
              el.innerHTML = buildHeartSvg('empty');
            }
          }
        }

        if (this._damageResetTimer !== null) {
          window.clearTimeout(this._damageResetTimer);
        }
        this._damageResetTimer = window.setTimeout(() => {
          this._renderHearts(hp, false);
          this._heartEls.forEach(el => el.classList.remove('heart-shake'));
          this._damageResetTimer = null;
        }, 280);
      } else {
        this._renderHearts(hp, false);
      }
      this._prevHp = hp;
    }
    const hpStr = `${Math.ceil(hp)}`;
    if (hpStr !== this._prevHealthText) {
      this._prevHealthText = hpStr;
      this._healthText.textContent = hpStr;
    }

    // ── Hit Counter & Knockback Scaling Badge ─────────────────────────────
    if (player.hitCounter !== this._prevHitCounter) {
      this._prevHitCounter = player.hitCounter;
      if (player.hitCounter > 0) {
        const extraKnockback = player.hitCounter * GAMEPLAY.knife.knockbackPerHit;
        this._hitCounterBadge.style.display = 'flex';
        this._hitCounterBadge.innerHTML = `
          <span style="color:#ef4444;font-weight:900">HITx${player.hitCounter}</span>
          <span style="color:#f59e0b;font-size:0.7rem">+${extraKnockback} KB</span>
        `;
      } else {
        this._hitCounterBadge.style.display = 'none';
      }
    }
  }

  /**
   * Instantly reset client HUD health UI to 100 / Max HP on respawn event.
   */
  resetHealth(hp = 100) {
    if (this._damageResetTimer !== null) {
      window.clearTimeout(this._damageResetTimer);
      this._damageResetTimer = null;
    }
    this._prevHp = hp;
    for (let i = 0; i < 10; i++) {
      this._heartStates[i] = 'full';
      const el = this._heartEls[i];
      if (el) {
        el.innerHTML = buildHeartSvg('full');
        el.classList.remove('heart-shake');
      }
    }
    const hpStr = `${Math.ceil(hp)}`;
    this._prevHealthText = hpStr;
    if (this._healthText) {
      this._healthText.textContent = hpStr;
    }
    this._prevHitCounter = 0;
    if (this._hitCounterBadge) {
      this._hitCounterBadge.style.display = 'none';
    }
  }

  private _renderHearts(hp: number, isDamaged: boolean) {
    const fullHearts = Math.floor(hp / 10);
    const hasHalf = hp % 10 >= 5;

    for (let i = 1; i <= 10; i++) {
      const el = this._heartEls[i - 1];
      if (!el) continue;

      let state: 'full' | 'half' | 'empty' = 'empty';
      if (i <= fullHearts) {
        state = 'full';
      } else if (i === fullHearts + 1 && hasHalf) {
        state = 'half';
      }

      if (this._heartStates[i - 1] !== state) {
        this._heartStates[i - 1] = state;
        el.innerHTML = buildHeartSvg(state);
      }
    }
  }

  addKillFeedEntry(text: string, color = '#ef4444') {
    const entry = document.createElement('div');
    entry.className = 'kf-entry';
    entry.style.color = color;
    entry.textContent = text;
    this._killFeed.prepend(entry);
    setTimeout(() => entry.remove(), 4000);
  }

  showCountdown(text: string, color = '#00e5ff') {
    if (this._countdownHideTimer !== null) {
      window.clearTimeout(this._countdownHideTimer);
      this._countdownHideTimer = null;
    }
    this._countdownOverlay.textContent = text;
    this._countdownOverlay.style.color = color;
    this._countdownOverlay.style.textShadow = `0 0 35px ${color}, 0 0 70px ${color}`;
    this._countdownOverlay.style.display = 'block';
    this._countdownOverlay.style.opacity = '1';
    this._countdownOverlay.style.transition = 'transform 0.22s cubic-bezier(0.175, 0.885, 0.32, 1.275), opacity 0.25s ease';
    this._countdownOverlay.style.transform = 'translate(-50%, -50%) scale(1.0)';
  }

  hideCountdown(delayMs = 0) {
    if (this._countdownHideTimer !== null) {
      window.clearTimeout(this._countdownHideTimer);
      this._countdownHideTimer = null;
    }

    const startFade = () => {
      this._countdownOverlay.style.transition = 'transform 0.3s ease, opacity 0.3s ease';
      this._countdownOverlay.style.opacity = '0';
      this._countdownOverlay.style.transform = 'translate(-50%, -50%) scale(1.5)';
      this._countdownHideTimer = window.setTimeout(() => {
        this._countdownOverlay.style.display = 'none';
        this._countdownHideTimer = null;
      }, 300);
    };

    if (delayMs > 0) {
      this._countdownHideTimer = window.setTimeout(startFade, delayMs);
    } else {
      startFade();
    }
  }

  showArenaBanner(name: string, subtitle?: string, onComplete?: () => void) {
    const titleEl = document.getElementById('hud-arena-title')!;
    const subEl   = document.getElementById('hud-arena-sub')!;

    titleEl.textContent = `ARENA: ${name.toUpperCase()}`;
    subEl.textContent = subtitle ?? '';

    this._arenaBanner.style.opacity = '1';
    this._arenaBanner.style.transform = 'translate(-50%, -50%) scale(1)';

    setTimeout(() => {
      this._arenaBanner.style.opacity = '0';
      this._arenaBanner.style.transform = 'translate(-50%, -50%) scale(0.95)';
      setTimeout(() => {
        onComplete?.();
      }, 150);
    }, 1200); // 1.2-second banner before countdown
  }

  showRoundResult(won: boolean, isDraw = false) {
    if (isDraw) {
      this._roundResultOverlay.textContent = 'ROUND DRAW';
      this._roundResultOverlay.style.color = '#facc15';
    } else {
      this._roundResultOverlay.textContent = won ? 'ROUND WON' : 'ROUND LOST';
      this._roundResultOverlay.style.color = won ? '#4ade80' : '#ef4444';
    }
    this._roundResultOverlay.style.opacity = '1';
    setTimeout(() => { this._roundResultOverlay.style.opacity = '0'; }, 2000);
  }

  setVisible(v: boolean) {
    this._root.style.display = v ? 'block' : 'none';
    const hudContainer = document.getElementById('hud-container');
    if (hudContainer) {
      hudContainer.style.display = v ? 'flex' : 'none';
    }
    const btnGear = document.getElementById('btn-settings-gear');
    if (btnGear) {
      btnGear.style.display = v ? 'flex' : 'none';
    }
    if (!v) {
      const ch = document.getElementById('crosshair');
      if (ch) ch.style.display = 'none';
      if (this._crosshairEl) this._crosshairEl.style.display = 'none';
      this.closeSettings();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. MOBILE TOUCH CONTROLS
  // ═══════════════════════════════════════════════════════════════════════════

  private _enableTouchMode() {
    if (this._isTouchMode) return;
    this._isTouchMode = true;
    document.body.classList.add('is-touch-device');
    this._root.classList.add('is-touch-device');
  }

  private _setupTouchControls() {
    // 1. Auto-detect mobile devices
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|mobile|CriOS/i.test(navigator.userAgent) ||
      ('ontouchstart' in window) ||
      (navigator.maxTouchPoints && navigator.maxTouchPoints > 0) ||
      (window.innerWidth <= 1024 && window.matchMedia('(pointer: coarse)').matches);

    if (isMobile) {
      this._enableTouchMode();
    }
    window.addEventListener('touchstart', () => this._enableTouchMode(), { once: true, passive: true });
    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') this._enableTouchMode();
    }, { once: true, passive: true });

    // 2. Left screen half: Floating Virtual Thumbstick
    const MAX_STICK_RADIUS = 45;

    this._touchMoveZone.addEventListener('touchstart', (e) => {
      e.preventDefault();
      for (const t of Array.from(e.changedTouches)) {
        if (this._moveTouchId === null) {
          this._moveTouchId = t.identifier;
          this._baseX = t.clientX;
          this._baseY = t.clientY;

          this._joystickBase.style.left = `${this._baseX}px`;
          this._joystickBase.style.top  = `${this._baseY}px`;
          this._joystickBase.classList.add('active');
          this._joystickKnob.style.transform = 'translate(0px, 0px)';
        }
      }
    }, { passive: false });

    this._touchMoveZone.addEventListener('touchmove', (e) => {
      e.preventDefault();
      if (!this._input || this._moveTouchId === null) return;

      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this._moveTouchId) {
          const dx = t.clientX - this._baseX;
          const dy = t.clientY - this._baseY;
          const dist = Math.hypot(dx, dy);

          const kx = dist > MAX_STICK_RADIUS ? (dx / dist) * MAX_STICK_RADIUS : dx;
          const ky = dist > MAX_STICK_RADIUS ? (dy / dist) * MAX_STICK_RADIUS : dy;

          this._joystickKnob.style.transform = `translate(${kx}px, ${ky}px)`;

          const normX = kx / MAX_STICK_RADIUS;
          const normY = ky / MAX_STICK_RADIUS;

          this._input.state.touchMoveX = normX;
          this._input.state.touchMoveY = normY;

          // Also set WASD booleans for complete system compatibility
          this._input.state.forward  = normY < -0.25;
          this._input.state.backward = normY > 0.25;
          this._input.state.left     = normX < -0.25;
          this._input.state.right    = normX > 0.25;
        }
      }
    }, { passive: false });

    const endMoveTouch = (e: TouchEvent) => {
      e.preventDefault();
      if (this._moveTouchId === null) return;

      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this._moveTouchId) {
          this._moveTouchId = null;
          this._joystickBase.classList.remove('active');
          this._joystickKnob.style.transform = 'translate(0px, 0px)';

          if (this._input) {
            this._input.state.touchMoveX = 0;
            this._input.state.touchMoveY = 0;
            this._input.state.forward  = false;
            this._input.state.backward = false;
            this._input.state.left     = false;
            this._input.state.right    = false;
          }
        }
      }
    };

    this._touchMoveZone.addEventListener('touchend', endMoveTouch, { passive: false });
    this._touchMoveZone.addEventListener('touchcancel', endMoveTouch, { passive: false });

    // 3. Right screen half: Dragging rotates the camera look angle
    this._touchLookZone.addEventListener('touchstart', (e) => {
      e.preventDefault();
      for (const t of Array.from(e.changedTouches)) {
        if (this._lookTouchId === null) {
          this._lookTouchId = t.identifier;
          this._lastLookX = t.clientX;
          this._lastLookY = t.clientY;
        }
      }
    }, { passive: false });

    this._touchLookZone.addEventListener('touchmove', (e) => {
      e.preventDefault();
      if (!this._camera || this._lookTouchId === null) return;

      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this._lookTouchId) {
          const deltaX = t.clientX - this._lastLookX;
          const deltaY = t.clientY - this._lastLookY;
          this._lastLookX = t.clientX;
          this._lastLookY = t.clientY;

          this._camera.rotateCamera(deltaX, deltaY);
        }
      }
    }, { passive: false });

    const endLookTouch = (e: TouchEvent) => {
      e.preventDefault();
      if (this._lookTouchId === null) return;

      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this._lookTouchId) {
          this._lookTouchId = null;
        }
      }
    };

    this._touchLookZone.addEventListener('touchend', endLookTouch, { passive: false });
    this._touchLookZone.addEventListener('touchcancel', endLookTouch, { passive: false });

    // 4. Dedicated UI Action Buttons
    const bindBtn = (
      btn: HTMLElement,
      onDown: () => void,
      onUp: () => void
    ) => {
      btn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation();
        btn.classList.add('pressed');
        onDown();
      }, { passive: false });

      btn.addEventListener('touchend', (e) => {
        e.preventDefault();
        e.stopPropagation();
        btn.classList.remove('pressed');
        onUp();
      }, { passive: false });

      btn.addEventListener('touchcancel', (e) => {
        e.preventDefault();
        e.stopPropagation();
        btn.classList.remove('pressed');
        onUp();
      }, { passive: false });

      // Fallback desktop click support
      btn.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        btn.classList.add('pressed');
        onDown();
      });
      window.addEventListener('mouseup', () => {
        if (btn.classList.contains('pressed')) {
          btn.classList.remove('pressed');
          onUp();
        }
      });
    };

    // THROW Button
    bindBtn(
      this._btnThrow,
      () => {
        if (this._input) this._input.state.throwKnife = true;
        this._audio?.play('ui_click');
      },
      () => {
        if (this._input) this._input.state.throwKnife = false;
      }
    );

    // SLIDE ('C') Button
    bindBtn(
      this._btnSlide,
      () => {
        if (this._input) this._input.state.slide = true;
      },
      () => {
        if (this._input) this._input.state.slide = false;
      }
    );

    // JUMP (Space) Button
    bindBtn(
      this._btnJump,
      () => {
        if (this._input) this._input.state.jump = true;
      },
      () => {
        if (this._input) this._input.state.jump = false;
      }
    );

    // SLASH / MELEE ('F') Button
    bindBtn(
      this._btnMelee,
      () => {
        if (this._input) this._input.state.melee = true;
      },
      () => {
        if (this._input) this._input.state.melee = false;
      }
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 3. THROW COOLDOWN LOGIC & HUD FEEDBACK
  // ═══════════════════════════════════════════════════════════════════════════

  triggerThrowCooldown(duration = 1.2) {
    if (this._isTouchMode && this._btnThrow) {
      this._btnThrow.classList.add('on-cooldown');
      setTimeout(() => {
        this._btnThrow?.classList.remove('on-cooldown');
      }, duration * 1000);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 4. SETTINGS MENU, MOUSE SENSITIVITY & LIVE AUDIO
  // ═══════════════════════════════════════════════════════════════════════════

  setupSettingsMenu(
    camera: CameraSystem,
    onPauseToggle?: (isPaused: boolean) => void,
    onLeaveMatch?: () => void
  ) {
    this._camera = camera;
    this._onPauseToggle = onPauseToggle;

    this._settingsModal = document.getElementById('settings-menu');
    const btnGear = document.getElementById('btn-settings-gear');
    const btnCloseX = document.getElementById('btn-close-settings-x');
    const btnResume = document.getElementById('btn-resume-game');
    const btnLeaveMatch = document.getElementById('btn-leave-match');
    const sensSlider = document.getElementById('sens-slider') as HTMLInputElement | null;
    const sensValDisplay = document.getElementById('sens-val-display');
    const volSlider = document.getElementById('vol-slider') as HTMLInputElement | null;
    const volValDisplay = document.getElementById('vol-val-display');

    if (sensSlider && sensValDisplay) {
      sensSlider.value = camera.sensitivity.toFixed(1);
      sensValDisplay.textContent = camera.sensitivity.toFixed(1);

      sensSlider.oninput = () => {
        const val = parseFloat(sensSlider.value);
        if (!isNaN(val)) {
          camera.setSensitivity(val);
          sensValDisplay.textContent = val.toFixed(1);
          if (this._save) {
            this._save.mutate('settings', {
              ...this._save.data.settings,
              sensitivity: val,
            });
            this._save.save();
          }
        }
      };
    }

    if (volSlider && volValDisplay) {
      const currentVolPct = Math.round((this._save?.data.settings?.volume ?? 0.7) * 100);
      volSlider.value = String(currentVolPct);
      volValDisplay.textContent = `${currentVolPct}%`;

      volSlider.oninput = () => {
        const pct = parseInt(volSlider.value, 10);
        if (!isNaN(pct)) {
          const volFraction = THREE.MathUtils.clamp(pct / 100, 0, 1);
          this._audio?.setVolume(volFraction);
          volValDisplay.textContent = `${pct}%`;
          if (this._save) {
            this._save.mutate('settings', {
              ...this._save.data.settings,
              volume: volFraction,
            });
            this._save.save();
          }
        }
      };
    }

    if (btnGear) {
      btnGear.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.toggleSettings();
      };
    }

    if (btnCloseX) {
      btnCloseX.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.closeSettings();
      };
    }

    if (btnResume) {
      btnResume.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.closeSettings();
      };
    }

    if (btnLeaveMatch) {
      btnLeaveMatch.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.closeSettings();
        onLeaveMatch?.();
      };
    }

    if (this._settingsModal) {
      this._settingsModal.onclick = (e) => {
        if (e.target === this._settingsModal) {
          e.preventDefault();
          e.stopPropagation();
          this.closeSettings();
        }
      };
    }
  }

  get isSettingsOpen(): boolean {
    return this._isSettingsOpen;
  }

  get isMenuOpen(): boolean {
    return this._isSettingsOpen;
  }

  openSettings() {
    if (this._isSettingsOpen) return;
    this._isSettingsOpen = true;
    this._input?.reset();
    if (this._settingsModal) {
      this._settingsModal.style.display = 'flex';
    }
    const sensSlider = document.getElementById('sens-slider') as HTMLInputElement | null;
    const sensValDisplay = document.getElementById('sens-val-display');
    if (sensSlider && sensValDisplay && this._camera) {
      sensSlider.value = this._camera.sensitivity.toFixed(1);
      sensValDisplay.textContent = this._camera.sensitivity.toFixed(1);
    }
    const volSlider = document.getElementById('vol-slider') as HTMLInputElement | null;
    const volValDisplay = document.getElementById('vol-val-display');
    if (volSlider && volValDisplay && this._save) {
      const currentVolPct = Math.round((this._save.data.settings?.volume ?? 0.7) * 100);
      volSlider.value = String(currentVolPct);
      volValDisplay.textContent = `${currentVolPct}%`;
    }
    try {
      document.exitPointerLock?.();
    } catch (_) {}
    this._camera?.controls.unlock();
    document.body.style.cursor = 'default';
    this._onPauseToggle?.(true);
  }

  closeSettings() {
    if (!this._isSettingsOpen) return;
    this._isSettingsOpen = false;
    this._input?.reset();
    if (this._settingsModal) {
      this._settingsModal.style.display = 'none';
    }
    try {
      const canvas = document.querySelector('#canvas-container canvas') as HTMLCanvasElement | null;
      if (canvas) {
        canvas.tabIndex = 0;
        canvas.focus();
      }
      this._camera?.controls.lock();
    } catch (_) {}
    this._onPauseToggle?.(false);
  }

  toggleSettings() {
    if (this._isSettingsOpen) {
      this.closeSettings();
    } else {
      this.openSettings();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 3. HTML / CSS TEMPLATE
  // ═══════════════════════════════════════════════════════════════════════════

  private static _template(): string {
    return `
    <style>
      :root {
        --crosshair-spread: 10px;
      }

      /* ── Top-Center: Round Banner & Match Timer ────────────────────────── */
      #hud-top-center {
        position: absolute;
        top: calc(env(safe-area-inset-top, 16px) + 12px);
        left: 50%;
        transform: translateX(-50%);
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 6px;
        pointer-events: none;
        z-index: 25;
      }
      .hud-round-banner {
        font-family: 'Orbitron', sans-serif;
        font-size: clamp(1rem, 2.5vw, 1.4rem);
        font-weight: 900;
        letter-spacing: 0.22em;
        color: #ffffff;
        text-shadow: 0 0 16px rgba(56, 189, 248, 0.9);
        background: rgba(15, 23, 42, 0.85);
        padding: 6px 26px;
        border-radius: 20px;
        border: 1px solid rgba(56, 189, 248, 0.5);
        box-shadow: 0 4px 24px rgba(0, 0, 0, 0.6);
        opacity: 0;
        transform: translateY(-8px) scale(0.92);
        transition: opacity 0.35s cubic-bezier(0.16, 1, 0.3, 1), transform 0.35s cubic-bezier(0.16, 1, 0.3, 1);
        white-space: nowrap;
      }
      .hud-round-banner.visible {
        opacity: 1;
        transform: translateY(0) scale(1);
      }
      #hud-match-timer {
        font-family: 'Orbitron', sans-serif;
        font-size: 1.25rem;
        font-weight: 800;
        color: #f8fafc;
        text-shadow: 0 0 10px rgba(0, 0, 0, 0.8);
        background: rgba(15, 23, 42, 0.65);
        padding: 3px 16px;
        border-radius: 12px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        letter-spacing: 0.1em;
        backdrop-filter: blur(8px);
      }

      /* ── Top-Left & Top-Right: Player Cards & Pips ─────────────────────── */
      .hud-player-card {
        position: absolute;
        top: calc(env(safe-area-inset-top, 16px) + 12px);
        display: flex;
        align-items: center;
        gap: 12px;
        background: rgba(15, 23, 42, 0.75);
        padding: 8px 16px;
        border-radius: 14px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        backdrop-filter: blur(8px);
        box-shadow: 0 4px 18px rgba(0, 0, 0, 0.45);
        pointer-events: none;
        z-index: 25;
      }
      .hud-player-card--you {
        left: calc(env(safe-area-inset-left, 16px) + 12px);
        border-left: 3px solid #4ade80;
      }
      .hud-player-card--opp {
        right: calc(env(safe-area-inset-right, 16px) + 12px);
        border-right: 3px solid #ef4444;
      }
      .hud-player-info {
        display: flex;
        flex-direction: column;
        gap: 5px;
      }
      .hud-player-name {
        font-family: 'Orbitron', sans-serif;
        font-size: 0.92rem;
        font-weight: 800;
        letter-spacing: 0.12em;
      }
      .hud-player-card--you .hud-player-name {
        color: #4ade80;
        text-shadow: 0 0 10px rgba(74, 222, 128, 0.5);
      }
      .hud-player-card--opp .hud-player-name {
        color: #ef4444;
        text-shadow: 0 0 10px rgba(239, 68, 68, 0.5);
      }
      .hud-pips {
        display: flex;
        gap: 6px;
        align-items: center;
      }
      .hud-pip {
        width: 14px;
        height: 8px;
        border-radius: 4px;
        border: 1.5px solid rgba(255, 255, 255, 0.25);
        background: rgba(255, 255, 255, 0.08);
        transition: all 0.25s cubic-bezier(0.34, 1.56, 0.64, 1);
      }
      .hud-pip.active-you {
        background: #4ade80;
        border-color: #4ade80;
        box-shadow: 0 0 10px #4ade80, 0 0 2px #fff;
        transform: scale(1.15);
      }
      .hud-pip.active-opp {
        background: #ef4444;
        border-color: #ef4444;
        box-shadow: 0 0 10px #ef4444, 0 0 2px #fff;
        transform: scale(1.15);
      }

      /* Win Streak Flame Counter */
      .hud-streak-badge {
        display: flex;
        align-items: center;
        gap: 4px;
        background: linear-gradient(135deg, rgba(245, 158, 11, 0.2), rgba(239, 68, 68, 0.25));
        border: 1px solid rgba(245, 158, 11, 0.5);
        padding: 3px 8px;
        border-radius: 8px;
        font-family: 'Orbitron', sans-serif;
        font-size: 0.75rem;
        font-weight: 800;
        color: #fbbf24;
        text-shadow: 0 0 8px rgba(245, 158, 11, 0.6);
        animation: flameGlow 1.8s ease-in-out infinite alternate;
      }
      @keyframes flameGlow {
        from { box-shadow: 0 0 6px rgba(245, 158, 11, 0.2); }
        to { box-shadow: 0 0 14px rgba(245, 158, 11, 0.55); }
      }
      .hud-flame-icon {
        font-size: 0.85rem;
        display: inline-block;
        animation: flameFlicker 0.6s infinite alternate;
      }
      @keyframes flameFlicker {
        0% { transform: scale(1) rotate(-3deg); }
        100% { transform: scale(1.15) rotate(3deg); }
      }
      .hud-streak-tag {
        font-family: 'Rajdhani', sans-serif;
        font-size: 0.65rem;
        font-weight: 700;
        letter-spacing: 0.1em;
        opacity: 0.75;
      }

      /* ── Center: Minimalist Circular Crosshair with Dynamic Spread ──────── */
      #hud-crosshair {
        position: absolute;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        width: 60px;
        height: 60px;
        pointer-events: none;
        display: none;
        align-items: center;
        justify-content: center;
        z-index: 20;
      }
      .crosshair-center-dot {
        position: absolute;
        width: 4px;
        height: 4px;
        background: #00f0ff;
        border-radius: 50%;
        box-shadow: 0 0 8px #00f0ff, 0 0 2px #fff;
      }
      .crosshair-ring {
        position: absolute;
        width: calc(var(--crosshair-spread, 10px) * 2 + 8px);
        height: calc(var(--crosshair-spread, 10px) * 2 + 8px);
        border: 1.5px solid rgba(255, 255, 255, 0.45);
        border-radius: 50%;
        box-shadow: 0 0 6px rgba(0, 240, 255, 0.25);
        transition: width 0.05s ease-out, height 0.05s ease-out;
      }
      .crosshair-tick {
        position: absolute;
        background: rgba(255, 255, 255, 0.88);
        box-shadow: 0 0 3px rgba(0, 0, 0, 0.9);
        border-radius: 1px;
      }
      .crosshair-tick--top {
        width: 2px;
        height: 6px;
        transform: translateY(calc(-1 * var(--crosshair-spread, 10px) - 5px));
      }
      .crosshair-tick--bottom {
        width: 2px;
        height: 6px;
        transform: translateY(calc(var(--crosshair-spread, 10px) + 5px));
      }
      .crosshair-tick--left {
        width: 6px;
        height: 2px;
        transform: translateX(calc(-1 * var(--crosshair-spread, 10px) - 5px));
      }
      .crosshair-tick--right {
        width: 6px;
        height: 2px;
        transform: translateX(calc(var(--crosshair-spread, 10px) + 5px));
      }

      /* ── Health & Bottom-Center ─────────────────────────────────────────── */
      #hud-health-wrap {
        position: fixed;
        bottom: 30px;
        left: 50%;
        transform: translateX(-50%);
        width: max-content;
        z-index: 9999;
        padding-bottom: max(env(safe-area-inset-bottom), 10px);
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 6px;
        pointer-events: none;
      }
      .hud-label { font-size:.65rem; letter-spacing:.15em; opacity:.6; text-transform:uppercase; }
      #hud-mc-hearts {
        display: flex;
        align-items: center;
        gap: 3px;
        padding: 5px 12px;
        background: rgba(15, 23, 42, 0.75);
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.15);
        backdrop-filter: blur(6px);
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
      }
      .mc-heart-wrap {
        display: inline-flex;
        width: 22px;
        height: 22px;
        align-items: center;
        justify-content: center;
      }
      .mc-heart-wrap.heart-shake {
        animation: mcHeartShake 0.28s ease-in-out;
      }
      @keyframes mcHeartShake {
        0% { transform: translate(0, 0); }
        20% { transform: translate(-2px, -3px) rotate(-4deg); }
        40% { transform: translate(3px, 2px) rotate(4deg); }
        60% { transform: translate(-2px, 1px) rotate(-2deg); }
        80% { transform: translate(2px, -2px) rotate(2deg); }
        100% { transform: translate(0, 0) rotate(0deg); }
      }
      #hud-health-text {
        font-size: 1.3rem;
        font-weight: 800;
        font-family: 'Orbitron', sans-serif;
        text-shadow: 0 0 10px rgba(225, 29, 72, 0.5);
      }

      /* Desktop Action bar */
      #hud-action-bar {
        display: flex;
        gap: 10px;
        margin-top: 2px;
      }
      .hud-action-pill {
        display: flex;
        align-items: center;
        gap: 5px;
        background: rgba(15, 23, 42, 0.75);
        padding: 3px 8px;
        border-radius: 6px;
        border: 1px solid rgba(255, 255, 255, 0.15);
        font-family: 'Rajdhani', sans-serif;
        font-size: 0.75rem;
        font-weight: 700;
        color: #e2e8f0;
      }
      .hud-key-tag {
        background: rgba(255, 255, 255, 0.18);
        padding: 1px 4px;
        border-radius: 3px;
        font-size: 0.65rem;
      }

      /* Hit Counter badge */
      #hud-hit-badge {
        display: none;
        align-items: center;
        gap: 6px;
        background: rgba(239, 68, 68, 0.2);
        border: 1px solid rgba(239, 68, 68, 0.6);
        padding: 2px 10px;
        border-radius: 12px;
        font-family: 'Orbitron', sans-serif;
        font-size: 0.75rem;
        animation: hitPulse 0.5s ease infinite alternate;
      }
      @keyframes hitPulse {
        from { transform: scale(1); }
        to { transform: scale(1.05); }
      }

      /* Kill Feed */
      #hud-killfeed {
        position: absolute;
        right: calc(env(safe-area-inset-right, 16px) + 16px);
        top: calc(env(safe-area-inset-top, 16px) + 76px);
        display: flex;
        flex-direction: column;
        gap: 6px;
        pointer-events: none;
        max-width: 260px;
        z-index: 25;
      }
      .kf-entry {
        font-size: .85rem;
        font-weight: 700;
        font-family: 'Rajdhani', sans-serif;
        background: rgba(15, 23, 42, .75);
        padding: 4px 10px;
        border-radius: 6px;
        border: 1px solid rgba(255, 255, 255, .1);
        backdrop-filter: blur(6px);
        animation: kfIn .18s ease;
      }
      @keyframes kfIn {
        from { opacity: 0; transform: translateX(20px); }
        to { opacity: 1; transform: translateX(0); }
      }

      /* Overlays */
      #hud-countdown {
        position: fixed;
        top: 42%;
        left: 50%;
        transform: translate(-50%, -50%) scale(1);
        font-family: 'Orbitron', sans-serif;
        font-size: clamp(4.5rem, 14vw, 8.5rem);
        font-weight: 900;
        letter-spacing: 0.12em;
        color: #00e5ff;
        text-shadow: 0 0 35px #00e5ff, 0 0 70px rgba(0, 229, 255, 0.6);
        opacity: 0;
        display: none;
        pointer-events: none;
        z-index: 25000;
        white-space: nowrap;
        user-select: none;
      }
      #hud-round-result {
        position: absolute;
        top: 36%;
        left: 50%;
        transform: translate(-50%, -50%);
        font-family: 'Orbitron', sans-serif;
        font-size: clamp(1.5rem, 5vw, 2.5rem);
        font-weight: 900;
        letter-spacing: .15em;
        text-shadow: 0 0 30px currentColor;
        opacity: 0;
        transition: opacity .5s;
        pointer-events: none;
        z-index: 40;
      }
      #hud-arena-banner {
        position: absolute;
        top: 32%;
        left: 50%;
        transform: translate(-50%, -50%) scale(1.1);
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 6px;
        background: rgba(15, 23, 42, 0.88);
        padding: 16px 36px;
        border-radius: 16px;
        border: 1px solid rgba(255, 255, 255, 0.2);
        backdrop-filter: blur(12px);
        box-shadow: 0 8px 32px rgba(0, 0, 0, 0.6);
        opacity: 0;
        transition: opacity .25s ease, transform .25s ease;
        pointer-events: none;
        z-index: 40;
      }
      #hud-arena-tag {
        font-family: 'Rajdhani', sans-serif;
        font-size: 0.75rem;
        font-weight: 700;
        letter-spacing: 0.25em;
        color: #38bdf8;
      }
      #hud-arena-title {
        font-family: 'Orbitron', sans-serif;
        font-size: clamp(1.4rem, 4vw, 2.2rem);
        font-weight: 900;
        letter-spacing: 0.08em;
        color: #fff;
        text-shadow: 0 0 20px rgba(56, 189, 248, 0.8);
      }
      #hud-arena-sub {
        font-family: 'Rajdhani', sans-serif;
        font-size: 0.85rem;
        font-weight: 700;
        letter-spacing: 0.12em;
        color: #cbd5e1;
      }

      /* ── Mobile Touch Controls Layer ───────────────────────────────────── */
      .mobile-touch-layer {
        display: none;
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 30;
        touch-action: none;
        -webkit-touch-callout: none;
        -webkit-user-select: none;
        user-select: none;
      }
      .is-touch-device .mobile-touch-layer {
        display: block;
      }
      .is-touch-device #hud-action-bar {
        display: none !important;
      }

      /* Touch Movement (Left Half) & Look (Right Half) Zones */
      .touch-move-zone {
        position: absolute;
        top: 0;
        left: 0;
        width: 50vw;
        height: 100vh;
        pointer-events: auto;
        touch-action: none;
      }
      .touch-look-zone {
        position: absolute;
        top: 0;
        right: 0;
        width: 50vw;
        height: 100vh;
        pointer-events: auto;
        touch-action: none;
      }

      /* Floating Virtual Thumbstick */
      .touch-joystick-base {
        position: absolute;
        width: 110px;
        height: 110px;
        margin-left: -55px;
        margin-top: -55px;
        border-radius: 50%;
        background: radial-gradient(circle, rgba(56, 189, 248, 0.18) 0%, rgba(15, 23, 42, 0.75) 70%);
        border: 2px solid rgba(56, 189, 248, 0.45);
        box-shadow: 0 0 20px rgba(56, 189, 248, 0.3), inset 0 0 15px rgba(56, 189, 248, 0.2);
        pointer-events: none;
        opacity: 0;
        transform: scale(0.85);
        transition: opacity 0.15s ease, transform 0.15s ease;
        z-index: 32;
      }
      .touch-joystick-base.active {
        opacity: 1;
        transform: scale(1);
      }
      .touch-joystick-knob {
        position: absolute;
        top: 50%;
        left: 50%;
        width: 46px;
        height: 46px;
        margin-left: -23px;
        margin-top: -23px;
        border-radius: 50%;
        background: radial-gradient(circle at 35% 35%, #38bdf8, #0284c7);
        border: 2px solid #ffffff;
        box-shadow: 0 0 14px rgba(56, 189, 248, 0.8), 0 4px 10px rgba(0, 0, 0, 0.5);
        pointer-events: none;
        transition: transform 0.02s linear;
      }

      /* Mobile Action Buttons */
      .touch-action-buttons {
        position: absolute;
        right: 0;
        bottom: 0;
        width: 50vw;
        height: 100vh;
        pointer-events: none;
      }
      .touch-btn {
        position: absolute;
        pointer-events: auto;
        touch-action: none;
        -webkit-touch-callout: none;
        -webkit-user-select: none;
        user-select: none;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        border-radius: 50%;
        border: 1.5px solid rgba(255, 255, 255, 0.25);
        background: rgba(15, 23, 42, 0.75);
        color: #fff;
        backdrop-filter: blur(8px);
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
        transition: transform 0.08s ease, filter 0.1s ease;
        cursor: pointer;
        z-index: 35;
      }
      .touch-btn:active, .touch-btn.pressed {
        transform: scale(0.92);
        filter: brightness(1.25);
      }
      .touch-btn-label {
        font-family: 'Rajdhani', sans-serif;
        font-size: 0.65rem;
        font-weight: 800;
        letter-spacing: 0.08em;
        margin-top: 1px;
      }

      /* Button specific placements respecting safe areas */
      .touch-btn--throw {
        width: 76px;
        height: 76px;
        right: calc(env(safe-area-inset-right, 16px) + 20px);
        bottom: calc(env(safe-area-inset-bottom, 16px) + 20px);
        background: linear-gradient(135deg, rgba(2, 132, 199, 0.88), rgba(14, 165, 233, 0.88));
        border: 2.5px solid #38bdf8;
        box-shadow: 0 0 24px rgba(56, 189, 248, 0.55), 0 4px 14px rgba(0, 0, 0, 0.5);
      }
      .touch-btn--throw.on-cooldown {
        opacity: 0.5;
        filter: grayscale(0.5);
      }
      .touch-btn--throw .touch-btn-label {
        font-size: 0.75rem;
        color: #f0f9ff;
      }

      .touch-btn--jump {
        width: 58px;
        height: 58px;
        right: calc(env(safe-area-inset-right, 16px) + 20px);
        bottom: calc(env(safe-area-inset-bottom, 16px) + 112px);
        background: rgba(30, 41, 59, 0.85);
        border-color: rgba(74, 222, 128, 0.5);
        color: #4ade80;
      }

      .touch-btn--slide {
        width: 54px;
        height: 54px;
        right: calc(env(safe-area-inset-right, 16px) + 112px);
        bottom: calc(env(safe-area-inset-bottom, 16px) + 20px);
        background: rgba(30, 41, 59, 0.85);
        border-color: rgba(245, 158, 11, 0.5);
        color: #fbbf24;
      }

      .touch-btn--melee {
        width: 48px;
        height: 48px;
        right: calc(env(safe-area-inset-right, 16px) + 98px);
        bottom: calc(env(safe-area-inset-bottom, 16px) + 104px);
        background: rgba(30, 41, 59, 0.85);
        border-color: rgba(239, 68, 68, 0.5);
        color: #f87171;
      }
    </style>

    <div id="hud-container" style="position: fixed; inset: 0; pointer-events: none; z-index: 10000 !important; display: flex; flex-direction: column;">
      <!-- ── Top-Left: "YOU" + 3 Round Win Pips + Flame Streak Counter ──────── -->
      <div id="hud-card-you" class="hud-player-card hud-player-card--you">
        <div class="hud-player-info">
          <div class="hud-player-name">YOU</div>
          <div class="hud-pips">
            <div class="hud-pip" id="pip-you-1"></div>
            <div class="hud-pip" id="pip-you-2"></div>
            <div class="hud-pip" id="pip-you-3"></div>
          </div>
        </div>
        <div class="hud-streak-badge" id="hud-streak-wrap">
          <span class="hud-flame-icon">🔥</span>
          <span id="hud-streak-val">0</span>
          <span class="hud-streak-tag">STREAK</span>
        </div>
      </div>

      <!-- ── Top-Center: "ROUND 1", "ROUND 2", "FINAL ROUND" + Timer ────────── -->
      <div id="hud-top-center">
        <div id="hud-round-banner" class="hud-round-banner">ROUND 1</div>
        <div id="hud-match-timer">1:30</div>
      </div>

      <!-- ── Top-Right: "OPPONENT" + 3 Round Win Pips ───────────────────────── -->
      <div id="hud-card-opp" class="hud-player-card hud-player-card--opp">
        <div class="hud-player-info" style="align-items: flex-end;">
          <div class="hud-player-name" id="hud-opp-name">OPPONENT</div>
          <div class="hud-pips">
            <div class="hud-pip" id="pip-opp-1"></div>
            <div class="hud-pip" id="pip-opp-2"></div>
            <div class="hud-pip" id="pip-opp-3"></div>
          </div>
        </div>
      </div>

      <!-- ── Center: Minimalist Circular Crosshair with Dynamic Spread ──────── -->
      <div id="crosshair" style="position:fixed; top:50%; left:50%; width:4px; height:4px; background-color:#ffffff; border-radius:50%; transform:translate(-50%, -50%); pointer-events:none; z-index:10000; mix-blend-mode:difference;"></div>
      <div id="hud-crosshair">
        <div class="crosshair-center-dot"></div>
        <div class="crosshair-ring"></div>
        <div class="crosshair-tick crosshair-tick--top"></div>
        <div class="crosshair-tick crosshair-tick--bottom"></div>
        <div class="crosshair-tick crosshair-tick--left"></div>
        <div class="crosshair-tick crosshair-tick--right"></div>
      </div>

      <!-- ── Bottom-Center: Minecraft Hearts Health & Action Pills ──────────── -->
      <div id="hud-health-wrap" style="position: fixed; bottom: 30px; left: 50%; transform: translateX(-50%); width: max-content; z-index: 9999; padding-bottom: max(env(safe-area-inset-bottom), 10px); box-sizing: border-box;">
        <div id="hud-hit-badge"></div>
        <div id="hud-mc-hearts">
          <div class="mc-heart-wrap" id="mc-heart-1"></div>
          <div class="mc-heart-wrap" id="mc-heart-2"></div>
          <div class="mc-heart-wrap" id="mc-heart-3"></div>
          <div class="mc-heart-wrap" id="mc-heart-4"></div>
          <div class="mc-heart-wrap" id="mc-heart-5"></div>
          <div class="mc-heart-wrap" id="mc-heart-6"></div>
          <div class="mc-heart-wrap" id="mc-heart-7"></div>
          <div class="mc-heart-wrap" id="mc-heart-8"></div>
          <div class="mc-heart-wrap" id="mc-heart-9"></div>
          <div class="mc-heart-wrap" id="mc-heart-10"></div>
        </div>
        <div style="display:flex;gap:6px;align-items:baseline">
          <div id="hud-health-text">100</div>
          <div class="hud-label">HP</div>
        </div>
        <div id="hud-action-bar">
          <div id="hud-cd-melee" class="hud-action-pill">M1 SLASH</div>
          <div id="hud-cd-throw" class="hud-action-pill">M2 THROW</div>
          <div id="hud-cd-slide" class="hud-action-pill"><span class="hud-key-tag">C</span> SLIDE</div>
        </div>
      </div>

      <!-- Kill feed -->
      <div id="hud-killfeed"></div>

      <!-- Countdown & round result overlays -->
      <div id="hud-countdown"></div>
      <div id="hud-round-result"></div>

      <!-- Arena banner overlay -->
      <div id="hud-arena-banner">
        <div id="hud-arena-tag">MAP SELECTED</div>
        <div id="hud-arena-title">ARENA: CLASSIC</div>
        <div id="hud-arena-sub">CIRCULAR FLOATING ARENA — VOID RING-OUT</div>
      </div>

      <!-- ── Mobile Touch Controls Layer ────────────────────────────────────── -->
      <div id="mobile-touch-layer" class="mobile-touch-layer">
        <!-- Left: Movement zone & floating joystick -->
        <div id="touch-move-zone" class="touch-move-zone"></div>
        <div id="touch-joystick-base" class="touch-joystick-base">
          <div id="touch-joystick-knob" class="touch-joystick-knob"></div>
        </div>

        <!-- Right: Camera look drag zone -->
        <div id="touch-look-zone" class="touch-look-zone"></div>

        <!-- Action Buttons: M1 (Slash), M2 (Throw), and C (Slide) -->
        <div class="touch-action-buttons">
          <button id="btn-touch-throw" class="touch-btn touch-btn--throw" aria-label="M2 Throw Knife">
            <svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor">
              <path d="M19.7 4.3c-.4-.4-1.1-.4-1.5 0L10.9 11.6l1.4 1.4 7.4-7.3c.4-.4.4-1.1 0-1.4zM4.3 19.7l3.6-3.6-1.4-1.4-3.6 3.6c-.4.4-.4 1.1 0 1.4.4.4 1 .4 1.4 0zM9.5 14.5l-1.4-1.4 2.8-2.8 1.4 1.4-2.8 2.8z"/>
            </svg>
            <span class="touch-btn-label">M2 (THROW)</span>
          </button>

          <button id="btn-touch-jump" class="touch-btn touch-btn--jump" aria-label="Jump">
            <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
              <path d="M12 4l-8 8h5v8h6v-8h5z"/>
            </svg>
            <span class="touch-btn-label">JUMP</span>
          </button>

          <button id="btn-touch-slide" class="touch-btn touch-btn--slide" aria-label="C Slide">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor">
              <path d="M19 19H5v-2h14v2zm-4.7-6.7L18.6 8 10 3.5 6 9.5l3.8 2.3-4.5 4.5 1.4 1.4 6.6-6.4 1 1z"/>
            </svg>
            <span class="touch-btn-label">C (SLIDE)</span>
          </button>

          <button id="btn-touch-melee" class="touch-btn touch-btn--melee" aria-label="M1 Melee Slash">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
              <path d="M14.5 2.5l7 7-3.5 3.5-7-7 3.5-3.5zm-5 5l2 2-7.5 7.5-1.5 4 4-1.5 7.5-7.5-2-2-2.5 2.5-1.5-1.5 2.5-2.5-1-1z"/>
            </svg>
            <span class="touch-btn-label">M1 (SLASH)</span>
          </button>
        </div>
      </div>
    </div>
    `;
  }
}
