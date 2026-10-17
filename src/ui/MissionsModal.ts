/**
 * MissionsModal — DOM modal displaying Daily & Lifetime Missions,
 * progress tracking, and reward claiming.
 */

import missionsData from '../data/missions.json';
import type { SaveSystem } from '../systems/save';
import type { AudioSystem } from '../systems/audio';
import { ECONOMY } from '../config/economy';
import { crazygames } from '../systems/crazygames';

type MissionDef = {
  id: string;
  title: string;
  description: string;
  difficulty: string;
  type: string;
  target: number;
  reward: { shards: number; xp: number };
  repeatable?: boolean;
};

const DIFFICULTY_COLORS: Record<string, string> = {
  easy: '#4ade80',
  medium: '#38bdf8',
  hard: '#f59e0b',
  epic: '#c084fc',
};

export class MissionsModal {
  private _el: HTMLElement;
  private _save: SaveSystem;
  private _audio: AudioSystem;
  private _missions: MissionDef[];

  constructor(save: SaveSystem, audio: AudioSystem) {
    this._save = save;
    this._audio = audio;
    this._missions = missionsData as MissionDef[];
    this._el = this._createEl();
  }

  show() {
    try { document.exitPointerLock?.(); } catch (_) {}
    document.body.style.cursor = 'default';
    this._el.style.display = 'flex';
    this._el.style.pointerEvents = 'all';
    this._render();
  }

  hide() {
    this._el.style.display = 'none';
    this._el.style.pointerEvents = 'none';
  }

  private _createEl(): HTMLElement {
    const modal = document.createElement('div');
    modal.id = 'missions-modal';
    Object.assign(modal.style, {
      display: 'none',
      position: 'fixed',
      inset: '0',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'rgba(10, 10, 18, 0.85)',
      backdropFilter: 'blur(12px)',
      webkitBackdropFilter: 'blur(12px)',
      zIndex: '50',
      flexDirection: 'column',
    });

    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        this._audio.play('ui_click');
        this.hide();
      }
    });

    const style = document.createElement('style');
    style.textContent = `
      #missions-inner {
        background: linear-gradient(145deg, #111122, #1a1a30);
        border: 1px solid rgba(56, 189, 248, 0.3);
        border-radius: 16px;
        width: min(600px, 94vw);
        max-height: 85vh;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        box-shadow: 0 24px 60px rgba(0,0,0,0.85), 0 0 35px rgba(0, 229, 255, 0.12);
        color: #fff;
        font-family: 'Rajdhani', sans-serif;
      }
      #missions-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 20px 24px;
        border-bottom: 1px solid rgba(255,255,255,0.08);
      }
      #missions-title {
        font-family: 'Orbitron', sans-serif;
        font-size: 1.25rem;
        font-weight: 700;
        color: #00e5ff;
        letter-spacing: 0.08em;
      }
      #missions-close {
        background: none;
        border: none;
        color: rgba(255,255,255,0.5);
        font-size: 1.4rem;
        cursor: pointer;
        line-height: 1;
        padding: 4px;
        transition: color 0.15s;
      }
      #missions-close:hover { color: #fff; }
      #missions-list {
        display: flex;
        flex-direction: column;
        gap: 12px;
        padding: 20px 24px;
        overflow-y: auto;
        flex: 1;
      }
      .mission-card {
        background: rgba(255,255,255,0.04);
        border: 1px solid rgba(255,255,255,0.08);
        border-radius: 12px;
        padding: 16px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 14px;
        transition: transform 0.1s, border-color 0.15s;
      }
      .mission-card:hover {
        border-color: rgba(56, 189, 248, 0.3);
      }
      .mission-card.completed {
        border-color: rgba(74, 222, 128, 0.4);
        background: rgba(74, 222, 128, 0.05);
      }
      .mission-info {
        display: flex;
        flex-direction: column;
        gap: 4px;
        flex: 1;
      }
      .mission-title-row {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .mission-name {
        font-family: 'Orbitron', sans-serif;
        font-size: 0.95rem;
        font-weight: 700;
        color: #f8fafc;
      }
      .mission-diff-badge {
        font-size: 0.65rem;
        font-weight: 800;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        padding: 2px 6px;
        border-radius: 6px;
        background: rgba(255,255,255,0.08);
      }
      .mission-desc {
        font-size: 0.85rem;
        color: rgba(255,255,255,0.65);
      }
      .mission-progress-bar-bg {
        width: 100%;
        height: 6px;
        background: rgba(255,255,255,0.1);
        border-radius: 3px;
        overflow: hidden;
        margin-top: 4px;
      }
      .mission-progress-bar-fill {
        height: 100%;
        background: linear-gradient(90deg, #38bdf8, #00e5ff);
        border-radius: 3px;
        transition: width 0.3s ease;
      }
      .mission-reward-box {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 6px;
        min-width: 110px;
      }
      .mission-reward-val {
        font-family: 'Orbitron', sans-serif;
        font-size: 0.85rem;
        color: #fbbf24;
        font-weight: 700;
      }
      .mission-claim-btn {
        padding: 8px 14px;
        border: none;
        border-radius: 8px;
        background: linear-gradient(135deg, #16a34a, #22c55e);
        color: #fff;
        font-family: 'Rajdhani', sans-serif;
        font-size: 0.85rem;
        font-weight: 700;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        cursor: pointer;
        transition: filter 0.1s, transform 0.1s;
        box-shadow: 0 2px 10px rgba(34,197,94,0.4);
      }
      .mission-claim-btn:hover { filter: brightness(1.15); transform: translateY(-1px); }
      .mission-claim-btn:active { transform: scale(0.96); }
      .mission-claimed-badge {
        font-size: 0.8rem;
        font-weight: 700;
        color: #4ade80;
        background: rgba(74, 222, 128, 0.12);
        padding: 4px 10px;
        border-radius: 6px;
        border: 1px solid rgba(74, 222, 128, 0.3);
      }
    `;
    document.head.appendChild(style);
    document.getElementById('modal-root')!.appendChild(modal);
    return modal;
  }

  private _getProgress(m: MissionDef): number {
    const stats = this._save.data.stats;
    switch (m.type) {
      case 'kill_count':
        return stats.kills || 0;
      case 'throw_hit':
        return stats.throwsLanded || 0;
      case 'match_win':
        return stats.wins || 0;
      case 'melee_kill':
        return stats.meleeKills || 0;
      case 'dash_count':
        return (stats.dashes || 0) + (this._save.data.missions[m.id] || 0);
      default:
        return this._save.data.missions[m.id] || 0;
    }
  }

  private _render() {
    this._el.innerHTML = '';

    const inner = document.createElement('div');
    inner.id = 'missions-inner';

    // Header
    const header = document.createElement('div');
    header.id = 'missions-header';
    header.innerHTML = `
      <div id="missions-title">🎯 MISSIONS & BOUNTIES</div>
      <div style="display:flex;align-items:center;gap:12px">
        <div style="font-family:'Orbitron',sans-serif;font-size:.9rem;color:#fbbf24">${ECONOMY.currency.symbol} ${this._save.data.shards}</div>
        <button id="missions-close" aria-label="Close">✕</button>
      </div>
    `;
    header.querySelector('#missions-close')!.addEventListener('click', () => {
      this._audio.play('ui_click');
      this.hide();
    });

    // List
    const list = document.createElement('div');
    list.id = 'missions-list';

    for (const m of this._missions) {
      const isCompleted = this._save.data.completedMissions.includes(m.id);
      const currentProgress = this._getProgress(m);
      const isReadyToClaim = !isCompleted && currentProgress >= m.target;
      const progressRatio = Math.min(1.0, currentProgress / m.target);
      const diffColor = DIFFICULTY_COLORS[m.difficulty] || '#fff';

      const card = document.createElement('div');
      card.className = `mission-card${isCompleted ? ' completed' : ''}`;

      card.innerHTML = `
        <div class="mission-info">
          <div class="mission-title-row">
            <span class="mission-name">${m.title}</span>
            <span class="mission-diff-badge" style="color:${diffColor};border-color:${diffColor}44">${m.difficulty}</span>
          </div>
          <div class="mission-desc">${m.description}</div>
          <div style="display:flex;justify-content:space-between;font-size:0.75rem;color:rgba(255,255,255,0.5);margin-top:4px;">
            <span>Progress</span>
            <span>${Math.min(m.target, currentProgress)} / ${m.target}</span>
          </div>
          <div class="mission-progress-bar-bg">
            <div class="mission-progress-bar-fill" style="width:${(progressRatio * 100).toFixed(0)}%;background:${isCompleted ? '#4ade80' : 'linear-gradient(90deg, #38bdf8, #00e5ff)'}"></div>
          </div>
        </div>

        <div class="mission-reward-box">
          <div class="mission-reward-val">💎 +${m.reward.shards}</div>
          ${isCompleted
            ? '<span class="mission-claimed-badge">✔ CLAIMED</span>'
            : (isReadyToClaim
              ? `<button class="mission-claim-btn" id="claim-${m.id}">CLAIM</button>`
              : `<span style="font-size:0.78rem;color:rgba(255,255,255,0.4);font-weight:600">LOCKED</span>`
            )
          }
        </div>
      `;

      if (isReadyToClaim) {
        const claimBtn = card.querySelector(`#claim-${m.id}`) as HTMLElement;
        claimBtn?.addEventListener('click', () => {
          this._save.addShards(m.reward.shards);
          this._save.addXP(m.reward.xp);
          this._save.completeMission(m.id);
          this._save.save();
          this._audio.play('round_win');
          crazygames.happytime();
          this._render();
        });
      }

      list.appendChild(card);
    }

    inner.append(header, list);
    this._el.appendChild(inner);
  }
}
