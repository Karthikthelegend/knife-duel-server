/**
 * AudioSystem — Procedural, high-quality, normalized audio engine via Web Audio API.
 * 
 * Features:
 * - Master Dynamics Compressor to eliminate clipping & distortion.
 * - Normalized, pleasant volume levels across all sound effects.
 * - Dynamic tactical footstep loop driven by player WASD movement velocity.
 * - Crisp, satisfying "slice/thud" hit registration audio.
 */

import * as THREE from 'three';

// Global Three.js AudioListener instance for CrazyGames muteAudio integration
export const threeAudioListener = new THREE.AudioListener();

export class AudioSystem {
  private _ctx: AudioContext | null = null;
  private _compressor: DynamicsCompressorNode | null = null;
  private _masterGain: GainNode | null = null;
  private _enabled = true;
  private _volume = 0.65;
  private _internalVolume = 0.65;
  private _globallyMuted = false;

  // Footstep timing accumulator
  private _footstepTimer = 0;

  private _getCtx(): AudioContext {
    if (!this._ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this._ctx = new AudioCtx();

      // Master Compressor to prevent any audio clipping
      this._compressor = this._ctx.createDynamicsCompressor();
      this._compressor.threshold.setValueAtTime(-14, this._ctx.currentTime);
      this._compressor.knee.setValueAtTime(8, this._ctx.currentTime);
      this._compressor.ratio.setValueAtTime(6, this._ctx.currentTime);
      this._compressor.attack.setValueAtTime(0.003, this._ctx.currentTime);
      this._compressor.release.setValueAtTime(0.18, this._ctx.currentTime);

      this._masterGain = this._ctx.createGain();
      const effectiveVol = this._globallyMuted ? 0 : this._volume;
      this._masterGain.gain.setValueAtTime(effectiveVol, this._ctx.currentTime);

      this._masterGain.connect(this._compressor);
      this._compressor.connect(this._ctx.destination);
    }
    if (this._ctx.state === 'suspended') {
      this._ctx.resume().catch(() => {});
    }
    return this._ctx;
  }

  setVolume(v: number) {
    this._internalVolume = Math.max(0, Math.min(1, v));
    if (!this._globallyMuted) {
      this._volume = this._internalVolume;
      if (this._masterGain && this._ctx) {
        this._masterGain.gain.setValueAtTime(this._volume, this._ctx.currentTime);
      }
      threeAudioListener.setMasterVolume(this._volume);
    }
  }

  setGlobalMute(muted: boolean) {
    this._globallyMuted = muted;
    if (muted) {
      threeAudioListener.setMasterVolume(0);
      if (this._masterGain && this._ctx) {
        this._masterGain.gain.setValueAtTime(0, this._ctx.currentTime);
      }
    } else {
      this._volume = this._internalVolume;
      threeAudioListener.setMasterVolume(this._internalVolume);
      if (this._masterGain && this._ctx) {
        this._masterGain.gain.setValueAtTime(this._internalVolume, this._ctx.currentTime);
      }
    }
  }

  get isGloballyMuted(): boolean {
    return this._globallyMuted;
  }

  setEnabled(e: boolean) {
    this._enabled = e;
  }

  /**
   * Tactical Footstep Generator:
   * Called each frame with player horizontal speed and onGround state.
   * Emits subtle, normalized concrete/tactical footsteps.
   */
  updateFootsteps(speed: number, onGround: boolean, dt: number) {
    if (!this._enabled || !onGround || speed < 1.2) {
      this._footstepTimer = 0.15; // ready to step quickly when starting to move
      return;
    }

    this._footstepTimer -= dt;
    if (this._footstepTimer <= 0) {
      // Step interval scales from 0.42s (jog) to 0.28s (sprint/slide)
      const interval = Math.max(0.26, 0.46 - Math.min(0.2, (speed / 14) * 0.2));
      this._footstepTimer = interval;
      this.playFootstep();
    }
  }

  /**
   * Subtle tactical sneaker/boot concrete step
   */
  playFootstep() {
    if (!this._enabled) return;
    try {
      const ctx = this._getCtx();
      const now = ctx.currentTime;

      // Soft noise transient for shoe sole contact
      const noiseLen = Math.ceil(ctx.sampleRate * 0.035);
      const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < noiseLen; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (noiseLen * 0.35));
      }
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = noiseBuf;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(650 + Math.random() * 120, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);

      noiseSrc.connect(filter);
      filter.connect(gain);
      gain.connect(this._masterGain!);
      noiseSrc.start(now);

      // Low frequency body weight thump
      const osc = ctx.createOscillator();
      const oscGain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(95 + Math.random() * 15, now);
      osc.frequency.exponentialRampToValueAtTime(40, now + 0.05);

      oscGain.gain.setValueAtTime(0.12, now);
      oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);

      osc.connect(oscGain);
      oscGain.connect(this._masterGain!);
      osc.start(now);
      osc.stop(now + 0.06);
    } catch (_) {}
  }

  /**
   * Crisp, satisfying "slice / thud" sound for successful hit registration
   */
  playBodyHit() {
    if (!this._enabled) return;
    try {
      const ctx = this._getCtx();
      const now = ctx.currentTime;

      // 1. Crisp Blade Slash Transient (Filtered noise)
      const noiseLen = Math.ceil(ctx.sampleRate * 0.08);
      const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < noiseLen; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (noiseLen * 0.4));
      }
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = noiseBuf;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2400, now);
      filter.Q.setValueAtTime(1.5, now);

      const noiseGain = ctx.createGain();
      noiseGain.gain.setValueAtTime(0.35, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);

      noiseSrc.connect(filter);
      filter.connect(noiseGain);
      noiseGain.connect(this._masterGain!);
      noiseSrc.start(now);

      // 2. Punchy Body Thud (180Hz -> 50Hz drop)
      const osc = ctx.createOscillator();
      const oscGain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(180, now);
      osc.frequency.exponentialRampToValueAtTime(45, now + 0.12);

      oscGain.gain.setValueAtTime(0.4, now);
      oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);

      osc.connect(oscGain);
      oscGain.connect(this._masterGain!);
      osc.start(now);
      osc.stop(now + 0.13);
    } catch (_) {}
  }

  /**
   * HEADSHOT:
   * Crisp metallic bell chime combined with impact transient.
   */
  playHeadshot() {
    if (!this._enabled) return;
    try {
      const ctx = this._getCtx();
      const now = ctx.currentTime;

      // Metallic chime (1760 Hz, A6)
      const bell = ctx.createOscillator();
      const bellGain = ctx.createGain();
      bell.type = 'sine';
      bell.frequency.setValueAtTime(1760, now);
      bellGain.gain.setValueAtTime(0.45, now);
      bellGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);

      bell.connect(bellGain);
      bellGain.connect(this._masterGain!);
      bell.start(now);
      bell.stop(now + 0.42);

      // Sub-harmonic shimmer (3520 Hz)
      const shim = ctx.createOscillator();
      const shimGain = ctx.createGain();
      shim.type = 'sine';
      shim.frequency.setValueAtTime(3520, now);
      shimGain.gain.setValueAtTime(0.2, now);
      shimGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);

      shim.connect(shimGain);
      shimGain.connect(this._masterGain!);
      shim.start(now);
      shim.stop(now + 0.26);

      // Thud backing
      this.playBodyHit();
    } catch (_) {}
  }

  playLegHit() {
    this.playBodyHit();
  }

  playThrowWhoosh() {
    if (!this._enabled) return;
    try {
      const ctx = this._getCtx();
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(450, now);
      osc.frequency.exponentialRampToValueAtTime(120, now + 0.14);

      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

      osc.connect(gain);
      gain.connect(this._masterGain!);
      osc.start(now);
      osc.stop(now + 0.15);
    } catch (_) {}
  }

  playHitmarkerTick(isHead = false) {
    if (!this._enabled) return;
    try {
      const ctx = this._getCtx();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(isHead ? 1400 : 900, now);
      osc.frequency.exponentialRampToValueAtTime(isHead ? 2200 : 400, now + 0.04);
      gain.gain.setValueAtTime(isHead ? 0.25 : 0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
      osc.connect(gain);
      gain.connect(this._masterGain!);
      osc.start(now);
      osc.stop(now + 0.05);
    } catch (_) {}
  }

  playCaseSpin(totalDurationMs = 3000, onTick?: () => void) {
    if (!this._enabled) return;
    try {
      const startTime = performance.now();
      let delay = 50;

      const scheduleTick = () => {
        const elapsed = performance.now() - startTime;
        if (elapsed >= totalDurationMs) return;

        try {
          const ctx = this._getCtx();
          const now = ctx.currentTime;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(950, now);
          osc.frequency.exponentialRampToValueAtTime(300, now + 0.025);
          gain.gain.setValueAtTime(0.12, now);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.025);
          osc.connect(gain);
          gain.connect(this._masterGain!);
          osc.start(now);
          osc.stop(now + 0.03);
        } catch (_) {}

        onTick?.();

        const progress = elapsed / totalDurationMs;
        delay = 40 + Math.pow(progress, 2.5) * 350;
        setTimeout(scheduleTick, delay);
      };

      scheduleTick();
    } catch (_) {}
  }

  /** General play dispatcher for UI & game events */
  play(id: string) {
    if (!this._enabled) return;
    try {
      switch (id) {
        case 'headshot':
          this.playHeadshot();
          return;
        case 'body_hit':
        case 'knife_hit_player':
        case 'melee_hit':
          this.playBodyHit();
          return;
        case 'leg_hit':
          this.playLegHit();
          return;
        case 'throw_knife':
          this.playThrowWhoosh();
          return;
      }

      const ctx = this._getCtx();
      const now = ctx.currentTime;

      if (id === 'knife_hit_wall') {
        // Metallic clink against concrete/wall
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(1200 + Math.random() * 300, now);
        osc.frequency.exponentialRampToValueAtTime(300, now + 0.08);

        gain.gain.setValueAtTime(0.18, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);

        osc.connect(gain);
        gain.connect(this._masterGain!);
        osc.start(now);
        osc.stop(now + 0.09);
        return;
      }

      if (id === 'melee_slash') {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(380, now);
        osc.frequency.exponentialRampToValueAtTime(160, now + 0.09);

        gain.gain.setValueAtTime(0.18, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

        osc.connect(gain);
        gain.connect(this._masterGain!);
        osc.start(now);
        osc.stop(now + 0.1);
        return;
      }

      if (id === 'jump') {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(220, now);
        osc.frequency.exponentialRampToValueAtTime(340, now + 0.1);

        gain.gain.setValueAtTime(0.15, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);

        osc.connect(gain);
        gain.connect(this._masterGain!);
        osc.start(now);
        osc.stop(now + 0.11);
        return;
      }

      if (id === 'slide') {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(320, now);
        osc.frequency.exponentialRampToValueAtTime(110, now + 0.16);

        gain.gain.setValueAtTime(0.16, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

        osc.connect(gain);
        gain.connect(this._masterGain!);
        osc.start(now);
        osc.stop(now + 0.17);
        return;
      }

      if (id === 'round_win') {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(587.33, now); // D5
        osc.frequency.setValueAtTime(880, now + 0.12); // A5

        gain.gain.setValueAtTime(0.28, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);

        osc.connect(gain);
        gain.connect(this._masterGain!);
        osc.start(now);
        osc.stop(now + 0.46);
        return;
      }

      if (id === 'round_lose') {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(330, now);
        osc.frequency.exponentialRampToValueAtTime(160, now + 0.35);

        gain.gain.setValueAtTime(0.24, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);

        osc.connect(gain);
        gain.connect(this._masterGain!);
        osc.start(now);
        osc.stop(now + 0.36);
        return;
      }

      if (id === 'ui_click') {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(600, now);

        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);

        osc.connect(gain);
        gain.connect(this._masterGain!);
        osc.start(now);
        osc.stop(now + 0.05);
        return;
      }

      if (id === 'countdown_beep') {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(660, now);

        gain.gain.setValueAtTime(0.18, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);

        osc.connect(gain);
        gain.connect(this._masterGain!);
        osc.start(now);
        osc.stop(now + 0.07);
        return;
      }
    } catch (_) {}
  }
}
