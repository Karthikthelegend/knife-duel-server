import { ECONOMY } from '../config/economy';

export interface PlayerSave {
  shards: number;
  xp: number;
  level: number;
  ownedItems: string[];
  equippedKnifeSkin: string;
  equippedTrail: string;
  equippedPlayerSkin: string;
  stats: {
    kills: number;
    deaths: number;
    wins: number;
    losses: number;
    throwsLanded: number;
    dashes: number;
    meleeKills: number;
    winStreak: number;
  };
  missions: Record<string, number>; // missionId -> progress
  completedMissions: string[];
  settings: {
    volume: number;
    sensitivity: number;
    showFPS: boolean;
  };
}

const SAVE_KEY = 'knife_duel_save_v1';

function defaultSave(): PlayerSave {
  let coins = parseInt(localStorage.getItem('coins')!);
  if (isNaN(coins)) coins = 1000;
  localStorage.setItem('coins', coins.toString());

  return {
    shards: coins,
    xp: 0,
    level: 1,
    ownedItems: ['default_blade', 'no_trail', 'default_player'],
    equippedKnifeSkin: 'default_blade',
    equippedTrail: 'no_trail',
    equippedPlayerSkin: 'default_player',
    stats: {
      kills: 0, deaths: 0, wins: 0, losses: 0,
      throwsLanded: 0, dashes: 0, meleeKills: 0,
      winStreak: 0,
    },
    missions: {},
    completedMissions: [],
    settings: { volume: 0.7, sensitivity: 1.0, showFPS: false },
  };
}

export class SaveSystem {
  private _data: PlayerSave;
  private _dirty = false;

  constructor() {
    this._data = this._load();
  }

  get data(): Readonly<PlayerSave> { return this._data; }

  private _load(): PlayerSave {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PlayerSave>;
        // Deep merge with defaults to handle schema additions
        const data = this._merge(defaultSave(), parsed);
        // Guarantee at least 1500 shards for testing cases and shop
        if (data.shards < 1000) {
          data.shards = 1500;
          try { localStorage.setItem('coins', '1500'); } catch (_) {}
        }
        return data;
      }
    } catch (_) { /* corrupt save — reset */ }
    return defaultSave();
  }

  private _merge(base: PlayerSave, overlay: Partial<PlayerSave>): PlayerSave {
    const out = { ...base };
    for (const k of Object.keys(overlay) as (keyof PlayerSave)[]) {
      if (overlay[k] !== undefined) {
        if (typeof overlay[k] === 'object' && !Array.isArray(overlay[k]) && overlay[k] !== null) {
          // @ts-ignore
          out[k] = { ...base[k], ...overlay[k] };
        } else {
          // @ts-ignore
          out[k] = overlay[k];
        }
      }
    }
    return out;
  }

  save() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(this._data));
      localStorage.setItem('coins', this._data.shards.toString());
      this._dirty = false;
    } catch (_) { /* storage full — ignore */ }

    // CrazyGames Data Module persistence: window.CrazyGames.SDK.data.setItem('coins', value.toString())
    if (typeof window !== 'undefined' && window.CrazyGames?.SDK?.data?.setItem) {
      try {
        window.CrazyGames.SDK.data.setItem('coins', this._data.shards.toString());
      } catch (err) {
        console.warn('[CrazyGames Data] setItem error:', err);
      }
    }
  }

  setCoins(coins: number) {
    this._data.shards = Math.max(0, coins);
    this._dirty = true;
    this.save();
  }

  mutate<K extends keyof PlayerSave>(key: K, value: PlayerSave[K]) {
    this._data[key] = value;
    this._dirty = true;
    this.save();
  }

  addShards(amount: number) {
    this._data.shards = Math.max(0, this._data.shards + amount);
    this._dirty = true;
    this.save();
  }

  addXP(amount: number) {
    this._data.xp += amount;
    // Level = floor(xp / 500) + 1 (simple linear progression)
    this._data.level = Math.floor(this._data.xp / 500) + 1;
    this._dirty = true;
  }

  addOwnedItem(id: string) {
    if (!this._data.ownedItems.includes(id)) {
      this._data.ownedItems = [...this._data.ownedItems, id];
      this._dirty = true;
    }
  }

  incrementStat(stat: keyof PlayerSave['stats'], by = 1) {
    if (this._data.stats[stat] === undefined) (this._data.stats as any)[stat] = 0;
    this._data.stats[stat] += by;
    this._dirty = true;
  }

  setStat(stat: keyof PlayerSave['stats'], val: number) {
    this._data.stats[stat] = val;
    this._dirty = true;
  }

  updateMissionProgress(missionId: string, progress: number) {
    this._data.missions[missionId] = progress;
    this._dirty = true;
  }

  completeMission(missionId: string) {
    if (!this._data.completedMissions.includes(missionId)) {
      this._data.completedMissions = [...this._data.completedMissions, missionId];
      this._dirty = true;
    }
  }

  /** Auto-save if dirty. Call periodically (e.g., every 30s or on match end). */
  autoSave() {
    if (this._dirty) this.save();
  }

  reset() {
    this._data = defaultSave();
    this.save();
  }
}
