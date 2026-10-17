/**
 * CaseOpeningModal — animated roulette-style case unboxing.
 * Spins through the loot pool, decelerates, lands on a result,
 * plays audio ticks, then reveals the item with fanfare.
 */

import casesData from '../data/cases.json';
import cosmeticsData from '../data/cosmetics.json';
import type { SaveSystem } from '../systems/save';
import type { AudioSystem } from '../systems/audio';
import { ECONOMY } from '../config/economy';
import { equipSkin } from '../config/skins';

type CaseDef = {
  id: string;
  name: string;
  description: string;
  price: number;
  pool: { itemId: string; weight: number }[];
};

type CosmeticItem = {
  id: string;
  name: string;
  rarity: string;
  color?: string;
};

const ALL_COSMETICS: CosmeticItem[] = [
  ...(cosmeticsData.skins as CosmeticItem[]),
  ...(cosmeticsData.trails as CosmeticItem[]),
  ...(cosmeticsData.playerSkins as CosmeticItem[]),
];

const RARITY_COLORS: Record<string, string> = {
  common: '#9e9e9e', uncommon: '#4caf50', rare: '#2196f3',
  epic: '#9c27b0', legendary: '#ff9800',
};

function weightedPick(pool: { itemId: string; weight: number }[]): string {
  const total = pool.reduce((s, e) => s + e.weight, 0);
  let r = Math.random() * total;
  for (const entry of pool) {
    r -= entry.weight;
    if (r <= 0) return entry.itemId;
  }
  return pool[pool.length - 1].itemId;
}

export class CaseOpeningModal {
  private _el: HTMLElement;
  private _save: SaveSystem;
  private _audio: AudioSystem;
  private _cases: CaseDef[];

  constructor(save: SaveSystem, audio: AudioSystem) {
    this._save = save;
    this._audio = audio;
    this._cases = casesData as CaseDef[];
    this._el = this._createEl();
  }

  show() {
    try { document.exitPointerLock?.(); } catch (_) {}
    document.body.style.cursor = 'default';
    this._el.style.display = 'flex';
    this._el.style.pointerEvents = 'all';
    this._renderCaseList();
  }

  hide() {
    this._el.style.display = 'none';
    this._el.style.pointerEvents = 'none';
  }

  private _createEl(): HTMLElement {
    const modal = document.createElement('div');
    modal.id = 'case-modal';
    Object.assign(modal.style, {
      display: 'none', position: 'fixed', inset: '0',
      alignItems: 'center', justifyContent: 'center',
      background: 'rgba(0,0,0,.8)', backdropFilter: 'blur(12px)',
      zIndex: '50', flexDirection: 'column',
    });

    const style = document.createElement('style');
    style.textContent = `
      #case-inner {
        background: linear-gradient(145deg,#111122,#1a1a30);
        border: 1px solid rgba(255,255,255,.1); border-radius: 16px;
        width: min(580px, 95vw); overflow: hidden;
        box-shadow: 0 20px 60px rgba(0,0,0,.8);
      }
      #case-header {
        display:flex; align-items:center; justify-content:space-between;
        padding:20px 24px; border-bottom:1px solid rgba(255,255,255,.08);
      }
      .case-close { background:none; border:none; color:rgba(255,255,255,.5); font-size:1.4rem; cursor:pointer; }
      .case-close:hover { color:#fff; }
      #case-list { display:flex; gap:12px; padding:24px; flex-wrap:wrap; justify-content:center; }
      .case-card {
        background:rgba(255,255,255,.04); border:1px solid rgba(255,255,255,.1);
        border-radius:12px; padding:16px; cursor:pointer; width:150px; text-align:center;
        transition:transform .1s, border-color .15s;
      }
      .case-card:hover { transform:translateY(-3px); border-color:rgba(255,170,0,.4); }
      .case-icon { font-size:3rem; margin-bottom:8px; }
      .case-name { font-family:'Orbitron',sans-serif; font-size:.75rem; font-weight:700; margin-bottom:4px; }
      .case-desc { font-size:.7rem; color:rgba(255,255,255,.4); margin-bottom:8px; }
      .case-price { color:#ffaa00; font-family:'Orbitron',sans-serif; font-size:.85rem; }
      /* Roulette */
      #case-roulette {
        position:relative; overflow:hidden; height:120px;
        border-top:1px solid rgba(255,255,255,.08); border-bottom:1px solid rgba(255,255,255,.08);
      }
      #case-roulette-track { display:flex; position:absolute; top:10px; height:100px; gap:6px; padding:0 6px; }
      .roulette-item {
        flex-shrink:0; width:100px; height:100px; border-radius:10px;
        display:flex; align-items:center; justify-content:center; flex-direction:column; gap:6px;
        background:rgba(255,255,255,.06); border:1px solid rgba(255,255,255,.1);
        font-size:.7rem; text-align:center; padding:8px;
      }
      .roulette-swatch { width:40px; height:40px; border-radius:50%; }
      #case-marker {
        position:absolute; left:50%; top:0; bottom:0; width:3px;
        background:linear-gradient(180deg,#ffaa00,#ff4444); transform:translateX(-50%);
        z-index:2; box-shadow:0 0 10px #ffaa00;
      }
      .case-roulette-fade-left, .case-roulette-fade-right {
        position:absolute; top:0; bottom:0; width:100px; z-index:3; pointer-events:none;
      }
      .case-roulette-fade-left  { left:0;  background:linear-gradient(90deg,#111122,transparent); }
      .case-roulette-fade-right { right:0; background:linear-gradient(-90deg,#111122,transparent); }
      /* Result reveal */
      #case-result {
        padding:32px; text-align:center; display:none;
      }
      #case-result.visible { display:block; }
      .result-swatch {
        width:100px; height:100px; border-radius:50%; margin:0 auto 16px;
        border:3px solid rgba(255,255,255,.2);
        box-shadow:0 0 40px currentColor;
      }
      .result-name { font-family:'Orbitron',sans-serif; font-size:1.2rem; font-weight:700; margin-bottom:4px; }
      .result-rarity { font-size:.8rem; text-transform:uppercase; letter-spacing:.15em; margin-bottom:20px; }
      .result-cta {
        display:flex; gap:10px; justify-content:center;
      }
      .result-btn {
        padding:10px 24px; border-radius:8px; border:none;
        font-family:'Rajdhani',sans-serif; font-size:.9rem; font-weight:700;
        letter-spacing:.1em; text-transform:uppercase; cursor:pointer;
      }
      .result-btn--primary { background:linear-gradient(135deg,#dc2626,#ef4444); color:#fff; }
      .result-btn--ghost   { background:rgba(255,255,255,.07); color:rgba(255,255,255,.8); border:1px solid rgba(255,255,255,.12); }
    `;
    document.head.appendChild(style);
    document.getElementById('modal-root')!.appendChild(modal);
    return modal;
  }

  private _renderCaseList() {
    const save = this._save.data;
    this._el.innerHTML = '';

    const inner = document.createElement('div');
    inner.id = 'case-inner';

    // Header
    const header = document.createElement('div');
    header.id = 'case-header';
    header.innerHTML = `
      <div style="font-family:'Orbitron',sans-serif;font-size:1.2rem;font-weight:700">📦 CASES</div>
      <div style="display:flex;align-items:center;gap:10px">
        <div style="font-family:'Orbitron',sans-serif;font-size:.9rem;color:#ffaa00">${ECONOMY.currency.symbol} ${save.shards}</div>
        <button class="case-close" aria-label="Close">✕</button>
      </div>
    `;
    header.querySelector('.case-close')!.addEventListener('click', () => this.hide());

    const list = document.createElement('div');
    list.id = 'case-list';

    const emojis: Record<string, string> = { case_standard: '📦', case_elite: '🎁', case_legendary: '👑' };

    for (const c of this._cases) {
      const card = document.createElement('div');
      card.className = 'case-card';
      card.innerHTML = `
        <div class="case-icon">${emojis[c.id] ?? '📦'}</div>
        <div class="case-name">${c.name}</div>
        <div class="case-desc">${c.description}</div>
        <div class="case-price">${ECONOMY.currency.symbol} ${c.price}</div>
      `;
      const canAfford = save.shards >= c.price;
      if (!canAfford) card.style.opacity = '0.5';
      else card.addEventListener('click', () => this._openCase(c));
      list.appendChild(card);
    }

    inner.append(header, list);
    this._el.appendChild(inner);
  }

  private _openCase(c: CaseDef) {
    this._save.addShards(-c.price);
    const wonId = weightedPick(c.pool);
    const item  = ALL_COSMETICS.find(i => i.id === wonId);
    if (!item) return;

    // Build roulette screen
    this._el.innerHTML = '';
    const inner = document.createElement('div');
    inner.id = 'case-inner';
    inner.style.padding = '0';

    const roulette = document.createElement('div');
    roulette.id = 'case-roulette';

    const marker = document.createElement('div');
    marker.id = 'case-marker';

    const fadeL = document.createElement('div');
    fadeL.className = 'case-roulette-fade-left';
    const fadeR = document.createElement('div');
    fadeR.className = 'case-roulette-fade-right';

    const track = document.createElement('div');
    track.id = 'case-roulette-track';

    // Build 40-item roulette strip with winner at item 34
    const strip: string[] = [];
    for (let i = 0; i < 40; i++) {
      strip.push(i === 34 ? wonId : weightedPick(c.pool));
    }
    for (const id of strip) {
      const it = ALL_COSMETICS.find(x => x.id === id);
      if (!it) continue;
      const el = document.createElement('div');
      el.className = 'roulette-item';
      el.innerHTML = `
        <div class="roulette-swatch" style="background:${it.color ?? '#666'};box-shadow:0 0 10px ${it.color ?? '#666'}66"></div>
        <div style="font-size:.6rem;color:rgba(255,255,255,.7)">${it.name}</div>
      `;
      track.appendChild(el);
    }

    roulette.append(marker, fadeL, fadeR, track);
    inner.appendChild(roulette);

    const result = document.createElement('div');
    result.id = 'case-result';
    inner.appendChild(result);
    this._el.appendChild(inner);

    // Animate roulette
    const itemW = 106; // 100px + 6px gap
    // Target: item 34's centre aligned with marker (which is at 50% of container)
    const containerW = this._el.querySelector('#case-roulette')!.clientWidth || 580;
    const targetLeft = containerW / 2 - 34 * itemW - 50 + (Math.random() - 0.5) * 60;

    let start: number | null = null;
    const totalMs = 3000;
    const initLeft = 0;

    const animate = (ts: number) => {
      if (!start) start = ts;
      const elapsed = ts - start;
      const t = Math.min(elapsed / totalMs, 1);
      // Ease out cubic
      const ease = 1 - Math.pow(1 - t, 3);
      track.style.transform = `translateX(${initLeft + (targetLeft - initLeft) * ease}px)`;
      if (t < 1) {
        requestAnimationFrame(animate);
      } else {
        this._showResult(item, result, c);
      }
    };

    this._audio.playCaseSpin(totalMs, () => {});
    requestAnimationFrame(animate);
  }

  private _showResult(item: CosmeticItem, el: HTMLElement, c: CaseDef) {
    this._save.addOwnedItem(item.id);
    this._save.save();

    const rarityColor = RARITY_COLORS[item.rarity] ?? '#fff';
    el.innerHTML = `
      <div class="result-swatch" style="background:${item.color ?? '#666'};color:${item.color ?? '#666'}"></div>
      <div class="result-name">${item.name}</div>
      <div class="result-rarity" style="color:${rarityColor}">${item.rarity}</div>
      <div class="result-cta">
        <button class="result-btn result-btn--primary" id="result-open-again">Open Again</button>
        <button class="result-btn result-btn--ghost" id="result-done">Done</button>
      </div>
    `;
    el.classList.add('visible');
    el.style.display = 'block';

    document.getElementById('result-open-again')!.addEventListener('click', () => {
      if (this._save.data.shards >= c.price) this._openCase(c);
      else this._renderCaseList();
    });
    document.getElementById('result-done')!.addEventListener('click', () => {
      equipSkin(item.name);
      this.hide();
    });
  }
}
