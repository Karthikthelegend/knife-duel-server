/**
 * ShopModal — DOM modal for browsing & purchasing cosmetics.
 * Tabs: Knife Skins | Trails | Player Skins
 */

import cosmeticsData from '../data/cosmetics.json';
import type { SaveSystem } from '../systems/save';
import type { AudioSystem } from '../systems/audio';
import { ECONOMY } from '../config/economy';
import { equipSkin, equipEffect } from '../config/skins';

type CosmeticItem = {
  id: string;
  name: string;
  rarity: string;
  type: string;
  description?: string;
  color?: string;
  price: number;
  unlocked?: boolean;
};

const RARITY_COLORS: Record<string, string> = {
  common: '#9e9e9e',
  uncommon: '#4caf50',
  rare: '#2196f3',
  epic: '#9c27b0',
  legendary: '#ff9800',
};

export class ShopModal {
  private _el: HTMLElement;
  private _save: SaveSystem;
  private _audio: AudioSystem;
  private _activeTab = 'knife_skin';

  constructor(save: SaveSystem, audio: AudioSystem) {
    this._save = save;
    this._audio = audio;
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
    modal.id = 'shop-modal';
    Object.assign(modal.style, {
      display: 'none', position: 'fixed', inset: '0',
      alignItems: 'center', justifyContent: 'center',
      background: 'rgba(0,0,0,.75)', backdropFilter: 'blur(10px)',
      zIndex: '50', flexDirection: 'column', gap: '0',
    });

    const style = document.createElement('style');
    style.textContent = `
      #shop-inner {
        background: linear-gradient(145deg,#111122,#1a1a30);
        border: 1px solid rgba(255,255,255,.1); border-radius: 16px;
        width: min(640px, 95vw); max-height: 80vh; overflow: hidden;
        display: flex; flex-direction: column;
        box-shadow: 0 20px 60px rgba(0,0,0,.8), 0 0 0 1px rgba(255,68,68,.1);
      }
      #shop-header {
        display: flex; align-items: center; justify-content: space-between;
        padding: 20px 24px; border-bottom: 1px solid rgba(255,255,255,.08);
      }
      #shop-title { font-family: 'Orbitron',sans-serif; font-size: 1.2rem; font-weight: 700; }
      #shop-shards {
        font-family: 'Orbitron',sans-serif; font-size: .9rem; color: #ffaa00;
        filter: drop-shadow(0 0 4px rgba(255,170,0,.4));
      }
      #shop-close {
        background: none; border: none; color: rgba(255,255,255,.5);
        font-size: 1.4rem; cursor: pointer; line-height: 1; padding: 4px;
      }
      #shop-close:hover { color: #fff; }
      #shop-tabs {
        display: flex; gap: 0; border-bottom: 1px solid rgba(255,255,255,.08);
        padding: 0 24px;
      }
      .shop-tab {
        flex: 1; text-align: center;
        padding: 12px 16px; font-family: 'Rajdhani',sans-serif;
        font-size: .85rem; font-weight: 600; letter-spacing: .1em;
        text-transform: uppercase; cursor: pointer; border-bottom: 2px solid transparent;
        color: rgba(255,255,255,.4); transition: color .15s, border-color .15s;
        background: none; border-top: none; border-left: none; border-right: none;
      }
      .shop-tab.active { color: #fff; border-bottom-color: #ef4444; }
      #shop-grid {
        display: grid; grid-template-columns: repeat(auto-fill,minmax(140px,1fr));
        gap: 12px; padding: 20px 24px; overflow-y: auto; flex: 1;
      }
      .shop-item {
        background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08);
        border-radius: 12px; padding: 14px; cursor: pointer;
        transition: transform .1s, border-color .15s, box-shadow .15s;
        display: flex; flex-direction: column; gap: 8px; align-items: center;
        text-align: center; position: relative;
      }
      .shop-item:hover { transform: translateY(-2px); border-color: rgba(255,255,255,.2); }
      .shop-item.owned { border-color: #22c55e44; }
      .shop-item.equipped { border-color: #22c55e; box-shadow: 0 0 12px rgba(34,197,94,.2); }
      .shop-item-swatch {
        width: 48px; height: 48px; border-radius: 50%;
        border: 2px solid rgba(255,255,255,.2);
      }
      .shop-item-name { font-size:.8rem; font-weight:600; color:rgba(255,255,255,.9); }
      .shop-item-rarity { font-size:.65rem; text-transform:uppercase; letter-spacing:.1em; }
      .shop-item-price { font-size:.8rem; color:#ffaa00; font-family:'Orbitron',sans-serif; }
      .shop-item-badge {
        position:absolute; top:6px; right:6px; font-size:.6rem; padding:2px 6px;
        border-radius:99px; font-weight:700; letter-spacing:.05em; text-transform:uppercase;
      }
      .badge-owned    { background:#22c55e22; color:#22c55e; border:1px solid #22c55e55; }
      .badge-equipped { background:#22c55e; color:#fff; }
      .shop-buy-btn {
        width:100%; padding:7px; border:none; border-radius:7px;
        background:linear-gradient(135deg,#dc2626,#ef4444);
        color:#fff; font-family:'Rajdhani',sans-serif; font-size:.8rem; font-weight:700;
        letter-spacing:.1em; text-transform:uppercase; cursor:pointer;
        transition:filter .1s; margin-top:2px;
      }
      .shop-buy-btn:hover { filter:brightness(1.2); }
      .shop-buy-btn:disabled { background:rgba(255,255,255,.1); color:rgba(255,255,255,.3); cursor:default; filter:none; }
      .shop-equip-btn {
        width:100%; padding:7px; border:1px solid #22c55e; border-radius:7px;
        background:transparent; color:#22c55e; font-family:'Rajdhani',sans-serif;
        font-size:.8rem; font-weight:700; letter-spacing:.1em; text-transform:uppercase;
        cursor:pointer; transition:background .1s; margin-top:2px;
      }
      .shop-equip-btn:hover { background:#22c55e22; }
    `;
    document.head.appendChild(style);
    document.getElementById('modal-root')!.appendChild(modal);
    return modal;
  }

  private _render() {
    let coins = parseInt(localStorage.getItem('coins')!);
    if (isNaN(coins)) coins = 1000;
    localStorage.setItem('coins', coins.toString());

    const save = this._save.data;
    this._el.innerHTML = '';

    const inner = document.createElement('div');
    inner.id = 'shop-inner';

    // Header
    const header = document.createElement('div');
    header.id = 'shop-header';
    header.innerHTML = `
      <div id="shop-title">🛒 SHOP</div>
      <div style="display:flex;align-items:center;gap:10px">
        <div id="shop-shards">💎 ${this._save.data.shards}</div>
        <button id="shop-close" aria-label="Close">✕</button>
      </div>
    `;
    header.querySelector('#shop-close')!.addEventListener('click', () => this.hide());

    // Tabs — Strictly "KNIVES" and "EFFECTS"
    const tabs = document.createElement('div');
    tabs.id = 'shop-tabs';
    const tabDefs = [
      { type: 'knife_skin', label: '🔪 Knives' },
      { type: 'effect',     label: '✨ Effects' },
    ];
    tabDefs.forEach(({ type, label }) => {
      const btn = document.createElement('button');
      btn.className = `shop-tab${this._activeTab === type ? ' active' : ''}`;
      btn.textContent = label;
      btn.addEventListener('click', () => { this._activeTab = type; this._render(); });
      tabs.appendChild(btn);
    });

    // Grid
    const grid = document.createElement('div');
    grid.id = 'shop-grid';

    const allItems: CosmeticItem[] = [
      ...(cosmeticsData.skins as CosmeticItem[]),
      ...(cosmeticsData.trails as CosmeticItem[]),
    ].filter(i => {
      if (this._activeTab === 'effect') return i.type === 'effect' || i.type === 'trail';
      return i.type === this._activeTab;
    });

    for (const item of allItems) {
      const owned    = save.ownedItems.includes(item.id);
      const equipped = save.equippedKnifeSkin === item.id
        || save.equippedTrail === item.id;

      const card = document.createElement('div');
      card.className = `shop-item${owned ? ' owned' : ''}${equipped ? ' equipped' : ''}`;

      const swatch = document.createElement('div');
      swatch.className = 'shop-item-swatch';
      swatch.style.background = (item as { color?: string }).color ?? '#666';
      swatch.style.boxShadow = `0 0 12px ${(item as { color?: string }).color ?? '#666'}66`;

      const name = document.createElement('div');
      name.className = 'shop-item-name';
      name.textContent = item.name;

      const rarity = document.createElement('div');
      rarity.className = 'shop-item-rarity';
      rarity.style.color = RARITY_COLORS[item.rarity] ?? '#fff';
      rarity.textContent = item.rarity;

      card.append(swatch, name, rarity);

      if (equipped) {
        const badge = document.createElement('div');
        badge.className = 'shop-item-badge badge-equipped';
        badge.textContent = 'On';
        card.appendChild(badge);
      } else if (owned) {
        const badge = document.createElement('div');
        badge.className = 'shop-item-badge badge-owned';
        badge.textContent = '✓';
        card.appendChild(badge);
      }

      if (owned && !equipped) {
        const btn = document.createElement('button');
        btn.className = 'shop-equip-btn';
        btn.textContent = 'Equip';
        btn.addEventListener('click', () => {
          if (item.type === 'knife_skin') {
            this._save.mutate('equippedKnifeSkin', item.id);
            equipSkin(item.name);
          }
          if (item.type === 'effect' || item.type === 'trail') {
            this._save.mutate('equippedTrail', item.id);
            equipEffect(item.name);
          }
          this._save.save();
          this._audio.play('ui_click');
          this._render();
        });
        card.appendChild(btn);
      } else if (!owned) {
        const price = document.createElement('div');
        price.className = 'shop-item-price';
        price.textContent = item.price === 0 ? 'FREE' : `🪙 ${item.price}`;
        card.appendChild(price);

        const btn = document.createElement('button');
        btn.className = 'shop-buy-btn';
        btn.textContent = 'Buy';
        btn.disabled = item.price > coins;
        btn.addEventListener('click', () => {
          if (coins < item.price) return;
          coins -= item.price;
          localStorage.setItem('coins', coins.toString());
          this._save.addShards(-item.price);
          this._save.addOwnedItem(item.id);
          this._save.save();
          this._audio.play('ui_click');
          this._render();
        });
        card.appendChild(btn);
      }

      grid.appendChild(card);
    }

    inner.append(header, tabs, grid);
    this._el.appendChild(inner);
  }
}
