/**
 * CrazyGames SDK v3 Integration Module
 *
 * Full compliance for CrazyGames HTML5 publishing (SDK v3):
 * - SDK v3 initialization: await window.CrazyGames.SDK.init()
 * - Lifecycle tracking: loadingStart(), loadingStop(), gameplayStart(), gameplayStop(), happytime()
 * - Data Module: setItem('coins', val.toString()), getItem('coins') for cross-device progression
 * - User Module: getUser(), isUserAccountAvailable()
 * - Game Settings: addSettingsChangeListener(), muteAudio, disableChat
 * - Social / Multiplayer: inviteLink({ roomId })
 */

import type { AudioSystem } from './audio';
import type { SaveSystem } from './save';
import { threeAudioListener } from './audio';

export interface CrazyGamesSettings {
  disableChat?: boolean;
  muteAudio?: boolean;
}

export interface CrazyGamesUser {
  username: string;
  profilePictureUrl?: string;
  userId?: string;
}

declare global {
  interface Window {
    CrazyGames?: {
      SDK: {
        init: () => Promise<void>;
        game: {
          loadingStart: () => void;
          loadingStop: () => void;
          gameplayStart: () => void;
          gameplayStop: () => void;
          happytime: () => void;
          inviteLink: (params: Record<string, string>, callback?: (err: any, link: string) => void) => Promise<string> | void;
          settings?: CrazyGamesSettings;
          addSettingsChangeListener?: (cb: (settings: CrazyGamesSettings) => void) => void;
          removeSettingsChangeListener?: (cb: (settings: CrazyGamesSettings) => void) => void;
        };
        data?: {
          setItem: (key: string, value: string) => Promise<void> | void;
          getItem: (key: string) => Promise<string | null> | (string | null);
          removeItem?: (key: string) => Promise<void> | void;
          clear?: () => Promise<void> | void;
        };
        user?: {
          isUserAccountAvailable: () => Promise<boolean>;
          getUser: () => Promise<CrazyGamesUser | null>;
        };
        ad?: {
          requestAd: (
            type: 'midgame' | 'rewarded',
            callbacks?: {
              adStarted?: () => void;
              adFinished?: () => void;
              adError?: (error: any) => void;
            }
          ) => Promise<void>;
          hasAdblock: () => Promise<boolean>;
        };
        banner?: {
          requestBanner: (params: any) => Promise<void>;
          clearBanner: (containerId: string) => void;
        };
      };
    };
  }
}

export class CrazyGamesSystem {
  private _isInitialized = false;
  private _hasSDK = false;
  private _audio?: AudioSystem;
  private _save?: SaveSystem;
  private _user: CrazyGamesUser | null = null;
  private _settings: CrazyGamesSettings = {};
  private _settingsListeners: Array<(s: CrazyGamesSettings) => void> = [];

  constructor(audio?: AudioSystem, save?: SaveSystem) {
    this._audio = audio;
    this._save = save;
  }

  bind(audio: AudioSystem, save: SaveSystem) {
    this._audio = audio;
    this._save = save;
  }

  get isAvailable(): boolean {
    return Boolean(this._hasSDK && window.CrazyGames?.SDK);
  }

  get user(): CrazyGamesUser | null {
    return this._user;
  }

  get settings(): CrazyGamesSettings {
    return this._settings;
  }

  get isChatDisabled(): boolean {
    return Boolean(this._settings.disableChat);
  }

  get isAudioMuted(): boolean {
    return Boolean(this._settings.muteAudio);
  }

  /**
   * Boot sequence: initialize CrazyGames SDK v3 and register system settings listeners
   */
  async init(): Promise<void> {
    if (this._isInitialized) return;

    if (typeof window !== 'undefined' && window.CrazyGames && window.CrazyGames.SDK) {
      try {
        console.log('[CrazyGames] Initializing CrazyGames HTML5 SDK v3...');
        await window.CrazyGames.SDK.init();
        this._hasSDK = true;
        this._isInitialized = true;
        console.log('[CrazyGames] SDK v3 initialized successfully!');
      } catch (err) {
        console.warn('[CrazyGames] SDK initialization warning (running in standalone/dev mode):', err);
        this._hasSDK = false;
        this._isInitialized = true;
      }
    } else {
      console.log('[CrazyGames] SDK script not detected in global scope (running in standalone/dev mode).');
      this._hasSDK = false;
      this._isInitialized = true;
    }

    // ── Bind Settings Listener ──────────────────────────────────────────────
    if (this.isAvailable && window.CrazyGames?.SDK?.game?.addSettingsChangeListener) {
      try {
        window.CrazyGames.SDK.game.addSettingsChangeListener((newSettings: CrazyGamesSettings) => {
          console.log('[CrazyGames] System settings changed:', newSettings);
          this.handleSettingsChange(newSettings);
        });
      } catch (err) {
        console.warn('[CrazyGames] Could not attach settings change listener:', err);
      }
    }

    // Check platform settings on boot
    const platformSettings = window.CrazyGames?.SDK?.game?.settings;
    if (platformSettings) {
      this.handleSettingsChange(platformSettings);
    }

    // Check local URL testing parameters: ?muteAudio=true & ?disableChat=true
    if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search);
      const qMute = q.get('muteAudio') === 'true';
      const qChat = q.get('disableChat') === 'true';
      if (qMute || qChat) {
        console.log('[CrazyGames] Local testing query settings override:', { muteAudio: qMute, disableChat: qChat });
        this.handleSettingsChange({ muteAudio: qMute, disableChat: qChat });
      }
    }

    // ── Fetch User Profile on Boot ──────────────────────────────────────────
    await this.fetchUser();
  }

  /**
   * Handle dynamic changes to CrazyGames settings (muteAudio, disableChat)
   */
  handleSettingsChange(settings: CrazyGamesSettings) {
    this._settings = { ...this._settings, ...settings };

    // 1. Audio Mute Sync: If muteAudio returns true, globally mute Three.js AudioListener & AudioSystem
    if (this._settings.muteAudio !== undefined) {
      const shouldMute = Boolean(this._settings.muteAudio);
      console.log(`[CrazyGames] Settings Sync: muteAudio = ${shouldMute}`);
      threeAudioListener.setMasterVolume(shouldMute ? 0 : 1);
      if (this._audio) {
        this._audio.setGlobalMute(shouldMute);
      }
    }

    // 2. Chat Sync: If disableChat returns true, hide/disable all chat UI elements
    if (this._settings.disableChat !== undefined) {
      const shouldDisableChat = Boolean(this._settings.disableChat);
      console.log(`[CrazyGames] Settings Sync: disableChat = ${shouldDisableChat}`);
      this._syncChatVisibility(shouldDisableChat);
    }

    // Notify registered listeners
    this._settingsListeners.forEach((listener) => {
      try {
        listener(this._settings);
      } catch (e) {
        console.error('[CrazyGames] Error in settings listener:', e);
      }
    });
  }

  onSettingsChange(cb: (settings: CrazyGamesSettings) => void) {
    this._settingsListeners.push(cb);
  }

  private _syncChatVisibility(disable: boolean) {
    if (typeof document === 'undefined') return;
    const chatSelectors = [
      '#chat-container',
      '#chat-root',
      '#in-game-chat',
      '.chat-box',
      '#chat-input',
      '.hud-chat',
    ];
    chatSelectors.forEach((sel) => {
      document.querySelectorAll(sel).forEach((el) => {
        (el as HTMLElement).style.display = disable ? 'none' : '';
        (el as HTMLElement).style.pointerEvents = disable ? 'none' : 'auto';
      });
    });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // LIFECYCLE HOOKS
  // ═══════════════════════════════════════════════════════════════════════════

  loadingStart(): void {
    if (this.isAvailable) {
      try {
        window.CrazyGames!.SDK.game.loadingStart();
      } catch (_) {}
    }
  }

  loadingStop(): void {
    if (this.isAvailable) {
      try {
        window.CrazyGames!.SDK.game.loadingStop();
      } catch (_) {}
    }
  }

  gameplayStart(): void {
    if (this.isAvailable) {
      try {
        window.CrazyGames!.SDK.game.gameplayStart();
      } catch (_) {}
    }
  }

  gameplayStop(): void {
    if (this.isAvailable) {
      try {
        window.CrazyGames!.SDK.game.gameplayStop();
      } catch (_) {}
    }
  }

  happytime(): void {
    if (this.isAvailable) {
      try {
        window.CrazyGames!.SDK.game.happytime();
      } catch (_) {}
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // DATA MODULE (Progress & Currency Persistence)
  // ═══════════════════════════════════════════════════════════════════════════

  async setItem(key: string, value: string): Promise<void> {
    try {
      localStorage.setItem(key, value);
    } catch (_) {}

    if (this.isAvailable && window.CrazyGames?.SDK?.data?.setItem) {
      try {
        await window.CrazyGames.SDK.data.setItem(key, value);
      } catch (err) {
        console.warn(`[CrazyGames Data] setItem('${key}') error:`, err);
      }
    }
  }

  async getItem(key: string): Promise<string | null> {
    if (this.isAvailable && window.CrazyGames?.SDK?.data?.getItem) {
      try {
        const val = await window.CrazyGames.SDK.data.getItem(key);
        if (val !== null && val !== undefined) return String(val);
      } catch (err) {
        console.warn(`[CrazyGames Data] getItem('${key}') error:`, err);
      }
    }

    try {
      return localStorage.getItem(key);
    } catch (_) {
      return null;
    }
  }

  async saveCoins(value: number): Promise<void> {
    await this.setItem('coins', value.toString());
  }

  async loadCoins(): Promise<number> {
    const raw = await this.getItem('coins');
    if (raw !== null && raw !== undefined) {
      const parsed = parseInt(raw, 10);
      if (!isNaN(parsed) && parsed >= 0) return parsed;
    }
    return 1000;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // USER MODULE
  // ═══════════════════════════════════════════════════════════════════════════

  async fetchUser(): Promise<CrazyGamesUser | null> {
    if (this.isAvailable && window.CrazyGames?.SDK?.user?.getUser) {
      try {
        const user = await window.CrazyGames.SDK.user.getUser();
        if (user && user.username) {
          this._user = user;
          console.log(`[CrazyGames User] Logged in as: ${user.username}`);
          return user;
        }
      } catch (err) {
        console.warn('[CrazyGames User] getUser error:', err);
      }
    }
    this._user = null;
    return null;
  }

  async isUserAccountAvailable(): Promise<boolean> {
    if (this.isAvailable && window.CrazyGames?.SDK?.user?.isUserAccountAvailable) {
      try {
        return await window.CrazyGames.SDK.user.isUserAccountAvailable();
      } catch (_) {}
    }
    return false;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // CROSS-SYSTEM LINK SHARING (inviteLink)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Implement window.CrazyGames.SDK.game.inviteLink({ roomId }) with graceful fallback
   */
  async getInviteLink(params: { roomId: string }): Promise<string> {
    if (this.isAvailable && window.CrazyGames?.SDK?.game?.inviteLink) {
      try {
        const result = window.CrazyGames.SDK.game.inviteLink(params);
        if (result && typeof (result as any).then === 'function') {
          return await (result as Promise<string>);
        }
        return await new Promise<string>((resolve, reject) => {
          try {
            (window.CrazyGames!.SDK.game.inviteLink as any)(params, (err: any, link: string) => {
              if (err) reject(err);
              else resolve(link);
            });
          } catch (e) {
            reject(e);
          }
        });
      } catch (err) {
        console.warn('[CrazyGames] SDK inviteLink failed, using URL fallback:', err);
      }
    }

    // Direct browser URL fallback with ?roomId=... & ?room=...
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('roomId', params.roomId);
      url.searchParams.set('room', params.roomId);
      return url.toString();
    }

    return `https://crazygames.com/game/knife-duel?roomId=${encodeURIComponent(params.roomId)}`;
  }
}

export const crazygames = new CrazyGamesSystem();
