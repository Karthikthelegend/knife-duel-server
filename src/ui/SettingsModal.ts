/**
 * SettingsModal.ts — Main Menu & In-Game Settings Modal.
 * Provides controls for:
 * - Mouse Sensitivity (0.1x to 3.0x with real-time feedback & persistence)
 * - Master Audio Volume (0% to 100%)
 * - Keybindings & Controls guide
 */

import type { SaveSystem } from '../systems/save';
import type { AudioSystem } from '../systems/audio';

export class SettingsModal {
  private _el: HTMLElement;
  private _save: SaveSystem;
  private _audio: AudioSystem;
  private _onClose?: () => void;

  constructor(save: SaveSystem, audio: AudioSystem) {
    this._save = save;
    this._audio = audio;
    this._el = this._createEl();
    const root = document.getElementById('modal-root') || document.body;
    root.appendChild(this._el);
  }

  show(onClose?: () => void) {
    try { document.exitPointerLock?.(); } catch (_) {}
    document.body.style.cursor = 'default';
    this._onClose = onClose;
    this._el.style.display = 'flex';
    this._el.style.pointerEvents = 'all';
    this._render();
  }

  hide() {
    this._el.style.display = 'none';
    this._el.style.pointerEvents = 'none';
    this._onClose?.();
  }

  private _createEl(): HTMLElement {
    const modal = document.createElement('div');
    modal.id = 'main-settings-modal';
    Object.assign(modal.style, {
      display: 'none',
      position: 'fixed',
      inset: '0',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'rgba(10, 10, 18, 0.85)',
      backdropFilter: 'blur(12px)',
      webkitBackdropFilter: 'blur(12px)',
      zIndex: '15000',
    });

    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        this._audio.play('ui_click');
        this.hide();
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && this._el.style.display === 'flex') {
        e.preventDefault();
        this._audio.play('ui_click');
        this.hide();
      }
    });

    return modal;
  }

  private _render() {
    this._el.innerHTML = '';

    const currentSens = parseFloat(
      localStorage.getItem('knife_duel_sensitivity') ||
      String(this._save.data.settings?.sensitivity ?? 1.0)
    );
    const validSens = isNaN(currentSens) ? 1.0 : currentSens;

    const currentVol = Math.round(
      (this._save.data.settings?.volume ?? 0.7) * 100
    );

    const card = document.createElement('div');
    card.className = 'settings-card-inner';
    Object.assign(card.style, {
      background: 'rgba(15, 23, 42, 0.96)',
      border: '1px solid rgba(56, 189, 248, 0.35)',
      borderRadius: '16px',
      padding: '28px 32px',
      width: 'min(460px, 92vw)',
      maxHeight: '90vh',
      overflowY: 'auto',
      boxShadow: '0 24px 60px rgba(0, 0, 0, 0.85), 0 0 35px rgba(0, 229, 255, 0.15)',
      color: '#fff',
      fontFamily: "'Rajdhani', sans-serif",
      display: 'flex',
      flexDirection: 'column',
      gap: '20px',
    });

    // ── Header ─────────────────────────────────────────────────────────────
    const header = document.createElement('div');
    header.style.cssText = 'display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid rgba(255,255,255,0.12); padding-bottom:12px;';
    header.innerHTML = `
      <h2 style="font-family:'Orbitron',sans-serif; font-size:1.3rem; letter-spacing:0.12em; color:#00e5ff; display:flex; align-items:center; gap:10px; margin:0;">
        <span>⚙</span> GAME SETTINGS
      </h2>
      <button id="btn-settings-close-x" style="background:none; border:none; color:rgba(255,255,255,0.6); font-size:1.5rem; cursor:pointer; line-height:1; transition:color 0.15s; padding:4px;">✕</button>
    `;

    // ── Mouse Sensitivity Slider ───────────────────────────────────────────
    const sensSection = document.createElement('div');
    sensSection.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
        <label for="main-sens-slider" style="font-size:1.05rem; font-weight:700; letter-spacing:0.05em; color:#f1f5f9;">
          🎯 MOUSE SENSITIVITY
        </label>
        <span id="main-sens-display" style="font-family:'Orbitron',monospace; font-size:1.15rem; color:#00e5ff; font-weight:700;">
          ${validSens.toFixed(1)}x
        </span>
      </div>
      <input type="range" id="main-sens-slider" min="0.1" max="3.0" step="0.1" value="${validSens.toFixed(1)}" style="width:100%; accent-color:#00e5ff; cursor:pointer; height:8px; border-radius:4px; background:rgba(255,255,255,0.2);" />
      <div style="display:flex; justify-content:space-between; font-size:0.8rem; color:rgba(255,255,255,0.45); margin-top:6px;">
        <span>0.1 (Slow)</span>
        <span>1.0 (Standard)</span>
        <span>3.0 (Fast)</span>
      </div>
    `;

    // ── Master Volume Slider ───────────────────────────────────────────────
    const volSection = document.createElement('div');
    volSection.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
        <label for="main-vol-slider" style="font-size:1.05rem; font-weight:700; letter-spacing:0.05em; color:#f1f5f9;">
          🔊 MASTER VOLUME
        </label>
        <span id="main-vol-display" style="font-family:'Orbitron',monospace; font-size:1.15rem; color:#38bdf8; font-weight:700;">
          ${currentVol}%
        </span>
      </div>
      <input type="range" id="main-vol-slider" min="0" max="100" step="5" value="${currentVol}" style="width:100%; accent-color:#38bdf8; cursor:pointer; height:8px; border-radius:4px; background:rgba(255,255,255,0.2);" />
      <div style="display:flex; justify-content:space-between; font-size:0.8rem; color:rgba(255,255,255,0.45); margin-top:6px;">
        <span>0% (Mute)</span>
        <span>50%</span>
        <span>100% (Max)</span>
      </div>
    `;

    // ── Controls Guide Cheat Sheet ─────────────────────────────────────────
    const controlsGuide = document.createElement('div');
    controlsGuide.style.cssText = 'background:rgba(0,0,0,0.35); border:1px solid rgba(255,255,255,0.08); border-radius:10px; padding:14px; font-size:0.9rem; color:rgba(255,255,255,0.8); display:grid; grid-template-columns:1fr 1fr; gap:8px;';
    controlsGuide.innerHTML = `
      <div><b style="color:#00e5ff">WASD</b> · Movement</div>
      <div><b style="color:#00e5ff">SPACE</b> · Ground Jump</div>
      <div><b style="color:#00e5ff">C</b> · Tactical Slide</div>
      <div><b style="color:#00e5ff">M1</b> · Melee Slash</div>
      <div><b style="color:#00e5ff">M2</b> · Throw Knife</div>
    `;

    // ── Save & Close Button ────────────────────────────────────────────────
    const btnSaveClose = document.createElement('button');
    btnSaveClose.className = 'menu-btn menu-btn--primary';
    btnSaveClose.style.cssText = 'width:100%; padding:14px; background:linear-gradient(135deg, #00e5ff, #0284c7); border:none; border-radius:8px; color:#020617; font-family:"Orbitron",sans-serif; font-weight:900; font-size:1rem; letter-spacing:0.1em; cursor:pointer; box-shadow:0 4px 18px rgba(0,229,255,0.45);';
    btnSaveClose.textContent = '✔ SAVE & CLOSE';

    card.append(header, sensSection, volSection, controlsGuide, btnSaveClose);
    this._el.appendChild(card);

    // ── Event Listeners ───────────────────────────────────────────────────
    const closeX = card.querySelector('#btn-settings-close-x') as HTMLElement;
    closeX.addEventListener('click', () => {
      this._audio.play('ui_click');
      this.hide();
    });

    btnSaveClose.addEventListener('click', () => {
      this._audio.play('ui_click');
      this.hide();
    });

    // Sensitivity Slider logic
    const sensSlider = card.querySelector('#main-sens-slider') as HTMLInputElement;
    const sensDisplay = card.querySelector('#main-sens-display') as HTMLElement;
    sensSlider.addEventListener('input', () => {
      const val = parseFloat(sensSlider.value);
      if (!isNaN(val)) {
        sensDisplay.textContent = `${val.toFixed(1)}x`;
        localStorage.setItem('knife_duel_sensitivity', val.toFixed(1));
        this._save.mutate('settings', {
          ...this._save.data.settings,
          sensitivity: val,
        });
        this._save.save();

        // Also sync HUD in-game settings slider if exists
        const hudSensSlider = document.getElementById('sens-slider') as HTMLInputElement | null;
        const hudSensDisplay = document.getElementById('sens-val-display');
        if (hudSensSlider) hudSensSlider.value = val.toFixed(1);
        if (hudSensDisplay) hudSensDisplay.textContent = val.toFixed(1);
      }
    });

    // Volume Slider logic
    const volSlider = card.querySelector('#main-vol-slider') as HTMLInputElement;
    const volDisplay = card.querySelector('#main-vol-display') as HTMLElement;
    volSlider.addEventListener('input', () => {
      const val = parseInt(volSlider.value, 10);
      if (!isNaN(val)) {
        volDisplay.textContent = `${val}%`;
        const volRatio = val / 100;
        this._audio.setVolume(volRatio);
        this._save.mutate('settings', {
          ...this._save.data.settings,
          volume: volRatio,
        });
        this._save.save();
      }
    });
  }
}
