/**
 * Juice system — intense arcade feedback & feel enhancements:
 *  1. Hit Feedback:
 *     - Hit-stop: Freeze scene animations (60ms standard / 80ms headshot)
 *     - Multi-axis camera shake scaled to impact knockback (X/Y/Z + roll jitter)
 *     - Snappy 'X' hitmarker with procedural audio tick
 *     - Stylized 3D particles: Spurt of glowing neon cubes/sparks at hit point (PEGI 12 compliant, no blood)
 *  2. Slide & Dash Trails:
 *     - Fading motion blur / ribbon trail quads behind the player when sliding or dashing
 *  3. Ring-Out & Round End Climax:
 *     - 0.25x slow motion for 0.6s on round elimination
 *  4. Optimization:
 *     - Pooled InstancedMesh particles (max 150 active particles)
 *     - lowGraphics toggle support
 */

import * as THREE from 'three';
import { GAMEPLAY } from '../config/gameplay';
import type { AudioSystem } from './audio';

interface ShakeState {
  amplitude: number;
  decayRate: number;
  rollAmplitude: number;
  offset: THREE.Vector3;
  rollOffset: number;
}

interface FlashState {
  opacity: number;
  color: string;
  decayRate: number;
}

interface ParticleData {
  active: boolean;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  rx: number; ry: number; rz: number;
  vrx: number; vry: number; vrz: number;
  scale: number;
  baseScale: number;
  life: number;
  maxLife: number;
}

interface TrailQuad {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  active: boolean;
  life: number;
  maxLife: number;
}

const MAX_PARTICLES = 150;
const MAX_TRAILS = 24;

export class JuiceSystem {
  private _camera: THREE.Camera;
  private _scene: THREE.Scene;
  private _audio: AudioSystem | null = null;

  // ── Shake & Flash ────────────────────────────────────────────────────────
  private _shake: ShakeState = {
    amplitude: 0,
    decayRate: 8,
    rollAmplitude: 0,
    offset: new THREE.Vector3(),
    rollOffset: 0,
  };
  private _flash: FlashState = { opacity: 0, color: '#ff0000', decayRate: 4 };
  private _flashEl: HTMLElement;
  private _hitmarkerEl: HTMLElement;

  // ── Hit-Stop (Freeze Frame) ──────────────────────────────────────────────
  private _hitStopTimer = 0;

  // ── Slow-Motion ──────────────────────────────────────────────────────────
  private _slowMoTimer = 0;
  private _slowMoTargetScale = 1.0;
  private _currentScale = 1.0;

  // ── Stylized 3D Particles Pool (PEGI-12 Glowing Cubes) ───────────────────
  private _instancedParticles: THREE.InstancedMesh;
  private _particlePool: ParticleData[] = [];
  private _dummyObject = new THREE.Object3D();
  private _tempColor = new THREE.Color();
  private _particleCol = new THREE.Color();

  // ── Slide & Dash Motion Trails Pool ──────────────────────────────────────
  private _trailPool: TrailQuad[] = [];
  private _trailSpawnTimer = 0;

  constructor(camera: THREE.Camera, scene: THREE.Scene, audio?: AudioSystem) {
    this._camera = camera;
    this._scene = scene;
    this._audio = audio ?? null;

    this._flashEl = this._createFlashEl();
    this._hitmarkerEl = this._createHitmarkerEl();

    // ── Pre-allocate 150-instance Particle Mesh ────────────────────────────
    const cubeGeo = new THREE.BoxGeometry(0.07, 0.07, 0.07);
    const cubeMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.95,
      blending: THREE.NormalBlending,
    });

    this._instancedParticles = new THREE.InstancedMesh(cubeGeo, cubeMat, MAX_PARTICLES);
    this._instancedParticles.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (this._instancedParticles.instanceColor) {
      this._instancedParticles.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    this._instancedParticles.frustumCulled = false;

    // Initialize particle pool states
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this._particlePool.push({
        active: false,
        x: 0, y: 0, z: 0,
        vx: 0, vy: 0, vz: 0,
        rx: 0, ry: 0, rz: 0,
        vrx: 0, vry: 0, vrz: 0,
        scale: 0,
        baseScale: 1,
        life: 0,
        maxLife: 0.4,
      });

      // Hide off-screen initially
      this._dummyObject.position.set(0, -999, 0);
      this._dummyObject.scale.set(0, 0, 0);
      this._dummyObject.updateMatrix();
      this._instancedParticles.setMatrixAt(i, this._dummyObject.matrix);
      this._instancedParticles.setColorAt(i, this._tempColor.setHex(0xffffff));
    }
    this._instancedParticles.instanceMatrix.needsUpdate = true;
    if (this._instancedParticles.instanceColor) {
      this._instancedParticles.instanceColor.needsUpdate = true;
    }
    this._scene.add(this._instancedParticles);

    // ── Pre-allocate Motion Blur Trail Quads ────────────────────────────────
    const trailGeo = new THREE.PlaneGeometry(0.6, 0.25);
    for (let i = 0; i < MAX_TRAILS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x00f0ff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(trailGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.visible = false;
      this._scene.add(mesh);

      this._trailPool.push({
        mesh,
        material: mat,
        active: false,
        life: 0,
        maxLife: 0.28,
      });
    }
  }

  setAudio(audio: AudioSystem) {
    this._audio = audio;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // HIT FEEDBACK (HIT-STOP, SHAKE, HITMARKER, BURST)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Hit-stop: freeze scene simulation for tactical impact feel.
   * Standard hit: 4 frames (60ms). Headshot: 80ms.
   */
  hitStop(duration = 0.06) {
    this._hitStopTimer = Math.max(this._hitStopTimer, duration);
  }

  get isHitStopped(): boolean {
    return this._hitStopTimer > 0;
  }

  /**
   * Dynamic multi-axis camera shake scaled to impact knockback.
   */
  shake(amplitude = 0.15, decayRate = 8, rollAmplitude = 0.02) {
    this._shake.amplitude = Math.max(this._shake.amplitude, amplitude);
    this._shake.decayRate = decayRate;
    this._shake.rollAmplitude = Math.max(this._shake.rollAmplitude, rollAmplitude);
  }

  /**
   * Snappy 'X' crosshair animation with an audio tick.
   */
  triggerHitmarker(type: 'head' | 'body' | 'leg') {
    const isHead = type === 'head';
    const textEl = document.getElementById('hm-text');
    const crossEl = document.getElementById('hm-cross');

    // Play crisp procedural hitmarker audio tick
    if (this._audio) {
      this._audio.playHitmarkerTick(isHead);
    }

    if (crossEl && textEl) {
      if (isHead) {
        this._hitmarkerEl.style.color = '#fbbf24'; // Golden amber
        crossEl.style.filter = 'drop-shadow(0 0 10px #f59e0b)';
        textEl.textContent = 'HEADSHOT!';
        textEl.style.display = 'block';
        this._hitmarkerEl.style.transform = 'translate(-50%, -50%) rotate(45deg) scale(1.4)';
      } else {
        this._hitmarkerEl.style.color = '#ffffff';
        crossEl.style.filter = 'drop-shadow(0 0 4px rgba(0,0,0,0.8))';
        textEl.style.display = 'none';
        this._hitmarkerEl.style.transform = 'translate(-50%, -50%) rotate(45deg) scale(1.15)';
      }

      this._hitmarkerEl.style.opacity = '1';

      // Snappy bounce back to 1.0 then fade
      setTimeout(() => {
        if (this._hitmarkerEl) {
          this._hitmarkerEl.style.transform = 'translate(-50%, -50%) rotate(45deg) scale(1.0)';
        }
      }, 50);

      setTimeout(() => {
        if (this._hitmarkerEl) {
          this._hitmarkerEl.style.opacity = '0';
          this._hitmarkerEl.style.transform = 'translate(-50%, -50%) rotate(45deg) scale(0.85)';
        }
      }, isHead ? 280 : 160);
    }
  }

  /**
   * Spurt of glowing sparks/cubes at hit point (PEGI 12 compliant, zero blood).
   * Fully pooled using InstancedMesh (max 150 active particles).
   */
  burst(position: THREE.Vector3, colorHex = 0xf59e0b, count = 16) {
    if (GAMEPLAY.graphics.lowGraphics) {
      count = Math.min(count, 6);
    }

    let spawned = 0;
    this._tempColor.setHex(colorHex);

    for (let i = 0; i < MAX_PARTICLES && spawned < count; i++) {
      const p = this._particlePool[i];
      if (p.active) continue;

      p.active = true;
      p.x = position.x + (Math.random() - 0.5) * 0.1;
      p.y = position.y + (Math.random() - 0.5) * 0.1;
      p.z = position.z + (Math.random() - 0.5) * 0.1;

      // Cone bursting velocity
      const speed = Math.random() * 5 + 2.5;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.7; // mostly upward and outward
      p.vx = Math.sin(phi) * Math.cos(theta) * speed;
      p.vy = Math.cos(phi) * speed + 1.8;
      p.vz = Math.sin(phi) * Math.sin(theta) * speed;

      // Random tumble spin
      p.rx = Math.random() * Math.PI * 2;
      p.ry = Math.random() * Math.PI * 2;
      p.rz = Math.random() * Math.PI * 2;
      p.vrx = (Math.random() - 0.5) * 16;
      p.vry = (Math.random() - 0.5) * 16;
      p.vrz = (Math.random() - 0.5) * 16;

      p.baseScale = Math.random() * 0.8 + 0.6;
      p.scale = p.baseScale;
      p.life = Math.random() * 0.2 + 0.35;
      p.maxLife = p.life;

      // Color variation
      this._particleCol.copy(this._tempColor);
      this._particleCol.offsetHSL(0, 0, (Math.random() - 0.5) * 0.2);
      this._instancedParticles.setColorAt(i, this._particleCol);

      spawned++;
    }

    if (this._instancedParticles.instanceColor) {
      this._instancedParticles.instanceColor.needsUpdate = true;
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // SLIDE & DASH MOTION TRAILS
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Spawns a fading motion blur / ribbon trail quad behind the player.
   */
  emitTrail(position: THREE.Vector3, isDashing: boolean, isSliding: boolean, dt: number) {
    if (GAMEPLAY.graphics.lowGraphics || (!isDashing && !isSliding)) return;

    this._trailSpawnTimer += dt;
    if (this._trailSpawnTimer < 0.035) return;
    this._trailSpawnTimer = 0;

    // Find available trail quad in pool
    for (const trail of this._trailPool) {
      if (!trail.active) {
        trail.active = true;
        trail.life = trail.maxLife;

        trail.mesh.position.set(position.x, position.y + 0.15, position.z);
        trail.mesh.visible = true;

        const color = isDashing ? 0x00f0ff : 0xf59e0b; // Cyan for dash, amber for slide
        trail.material.color.setHex(color);
        trail.material.opacity = isDashing ? 0.65 : 0.45;
        break;
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // RING-OUT & ROUND END CLIMAX (SLOW-MOTION)
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Trigger slow motion climax (e.g. 0.25x for 0.6s real-time).
   */
  startSlowMo(targetScale = 0.25, durationRealSec = 0.6) {
    this._slowMoTargetScale = targetScale;
    this._slowMoTimer = durationRealSec;
    this._currentScale = targetScale;
  }

  /**
   * Multiplier applied to simulation delta time dt.
   */
  getTimeScale(): number {
    return this._currentScale;
  }

  /** Screen flash */
  flash(color = '#ff0000', opacity = 0.45, decayRate = 4) {
    this._flash.color = color;
    this._flash.opacity = Math.max(this._flash.opacity, opacity);
    this._flash.decayRate = decayRate;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PER-FRAME UPDATE
  // ═══════════════════════════════════════════════════════════════════════════

  update(dt: number) {
    // ── Hit-Stop Countdown ──────────────────────────────────────────────────
    if (this._hitStopTimer > 0) {
      this._hitStopTimer -= dt;
    }

    // ── Slow-Motion Recovery ────────────────────────────────────────────────
    if (this._slowMoTimer > 0) {
      this._slowMoTimer -= dt;
      if (this._slowMoTimer <= 0) {
        this._currentScale = 1.0;
      } else {
        // Smooth ease toward 1.0 at end of slow-mo
        const progress = 1 - (this._slowMoTimer / 0.6);
        if (progress > 0.6) {
          this._currentScale = THREE.MathUtils.lerp(this._slowMoTargetScale, 1.0, (progress - 0.6) / 0.4);
        }
      }
    }

    // ── Multi-Axis Camera Shake ─────────────────────────────────────────────
    if (this._shake.amplitude > 0.001) {
      this._shake.offset.set(
        (Math.random() - 0.5) * this._shake.amplitude,
        (Math.random() - 0.5) * this._shake.amplitude,
        (Math.random() - 0.5) * this._shake.amplitude * 0.4
      );
      this._camera.position.add(this._shake.offset);

      // Roll jitter (z-axis rotation)
      if (this._shake.rollAmplitude > 0.001) {
        this._shake.rollOffset = (Math.random() - 0.5) * this._shake.rollAmplitude;
        this._camera.rotation.z += this._shake.rollOffset;
      }

      this._shake.amplitude -= this._shake.decayRate * dt * this._shake.amplitude;
      this._shake.rollAmplitude -= this._shake.decayRate * dt * this._shake.rollAmplitude;
    }

    // ── Vignette Flash ──────────────────────────────────────────────────────
    if (this._flash.opacity > 0.001) {
      this._flashEl.style.opacity = String(this._flash.opacity);
      this._flashEl.style.background =
        `radial-gradient(ellipse at center, ${this._flash.color}66 0%, ${this._flash.color}00 70%)`;
      this._flash.opacity -= this._flash.decayRate * dt * this._flash.opacity;
    } else {
      this._flashEl.style.opacity = '0';
    }

    // ── Instanced Particle Pool Update (Zero Garbage Collection) ────────────
    let anyActive = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this._particlePool[i];
      if (!p.active) continue;

      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        this._dummyObject.position.set(0, -999, 0);
        this._dummyObject.scale.set(0, 0, 0);
        this._dummyObject.updateMatrix();
        this._instancedParticles.setMatrixAt(i, this._dummyObject.matrix);
        continue;
      }

      anyActive = true;

      // Physics: drag + gravity
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vy -= 16 * dt; // gravity
      p.vx *= 0.96;
      p.vz *= 0.96;

      // Angular rotation
      p.rx += p.vrx * dt;
      p.ry += p.vry * dt;
      p.rz += p.vrz * dt;

      // Shrink scale to zero over lifetime
      const progress = p.life / p.maxLife;
      p.scale = p.baseScale * progress;

      this._dummyObject.position.set(p.x, p.y, p.z);
      this._dummyObject.rotation.set(p.rx, p.ry, p.rz);
      this._dummyObject.scale.set(p.scale, p.scale, p.scale);
      this._dummyObject.updateMatrix();
      this._instancedParticles.setMatrixAt(i, this._dummyObject.matrix);
    }

    if (anyActive) {
      this._instancedParticles.instanceMatrix.needsUpdate = true;
    }

    // ── Slide & Dash Motion Trails Update ────────────────────────────────────
    for (const trail of this._trailPool) {
      if (!trail.active) continue;

      trail.life -= dt;
      if (trail.life <= 0) {
        trail.active = false;
        trail.mesh.visible = false;
      } else {
        const ratio = trail.life / trail.maxLife;
        trail.material.opacity = 0.6 * ratio;
        trail.mesh.scale.set(1 + (1 - ratio) * 0.3, 1, 1);
      }
    }
  }

  // ── DOM Helpers ──────────────────────────────────────────────────────────

  private _createFlashEl(): HTMLElement {
    const el = document.createElement('div');
    el.id = 'juice-flash';
    Object.assign(el.style, {
      position: 'fixed', inset: '0',
      pointerEvents: 'none',
      background: 'radial-gradient(ellipse at center, transparent 40%, #ff000000 100%)',
      opacity: '0',
      transition: 'none',
      zIndex: '25',
    });
    document.getElementById('hud-root')?.appendChild(el);
    return el;
  }

  private _createHitmarkerEl(): HTMLElement {
    const el = document.createElement('div');
    el.id = 'juice-hitmarker';
    Object.assign(el.style, {
      position: 'fixed',
      top: '50%',
      left: '50%',
      transform: 'translate(-50%, -50%) rotate(45deg) scale(1)',
      pointerEvents: 'none',
      zIndex: '35',
      opacity: '0',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      transition: 'transform 0.08s cubic-bezier(0.18, 0.89, 0.32, 1.28), opacity 0.12s ease',
    });

    el.innerHTML = `
      <div id="hm-cross" style="position:relative;width:32px;height:32px;">
        <span style="position:absolute;top:0;left:14px;width:4px;height:10px;border-radius:2px;background:currentColor;"></span>
        <span style="position:absolute;bottom:0;left:14px;width:4px;height:10px;border-radius:2px;background:currentColor;"></span>
        <span style="position:absolute;top:14px;left:0;width:10px;height:4px;border-radius:2px;background:currentColor;"></span>
        <span style="position:absolute;top:14px;right:0;width:10px;height:4px;border-radius:2px;background:currentColor;"></span>
      </div>
      <div id="hm-text" style="font-family:'Orbitron',sans-serif;font-size:0.75rem;font-weight:900;letter-spacing:0.12em;margin-top:4px;text-shadow:0 0 10px currentColor;"></div>
    `;

    document.getElementById('hud-root')?.appendChild(el);
    return el;
  }

  dispose() {
    this._scene.remove(this._instancedParticles);
    this._instancedParticles.geometry.dispose();
    (this._instancedParticles.material as THREE.Material).dispose();

    for (const trail of this._trailPool) {
      this._scene.remove(trail.mesh);
      trail.mesh.geometry.dispose();
      trail.material.dispose();
    }
    this._flashEl.remove();
    this._hitmarkerEl.remove();
  }
}
