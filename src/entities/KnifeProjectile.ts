import * as THREE from 'three';
import { GAMEPLAY } from '../config/gameplay';
import type { AudioSystem } from '../systems/audio';
import type { JuiceSystem } from '../systems/juice';
import type { CameraSystem } from '../systems/camera';
import type { Player } from './Player';
import { CombatKnife } from './CombatKnife';
import { SkinRegistry, TrailRegistry, getTrailColor } from '../config/skins';

/**
 * Creates a high-quality 3D tactical combat knife mesh.
 * Features:
 * - Dual-beveled combat blade with sharp tip, spine notches, and bright steel finish
 * - Dark carbon-fiber crossguard / hilt
 * - Ergonomic ribbed grip handle with finger grooves (dark rubber)
 * - Metallic ring pommel cap
 * - Optional tactical glove/forearm for viewmodel
 */
export function createStylizedKnifeMesh(isViewmodel = false): THREE.Group {
  const knife = new THREE.Group();

  // ── Materials ─────────────────────────────────────────────────────────────
  // Bright surgical combat steel blade with metallic gleam (never black)
  const bladeMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    metalness: 0.85,
    roughness: 0.18,
    emissive: 0x1e293b,
  });

  // Razor-sharp cutting edge bevel (brilliant chrome silver)
  const bladeEdgeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    metalness: 0.95,
    roughness: 0.08,
    emissive: 0x334155,
  });

  // Dark gunmetal spine notches & serrations
  const spineNotchMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    metalness: 0.8,
    roughness: 0.25,
    emissive: 0x0f172a,
  });

  // Tactical blood groove / fuller with subtle cybernetic neon accent
  const fullerMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    metalness: 0.85,
    roughness: 0.3,
    emissive: 0x0284c7, // subtle cyan glow accent
  });

  // Dark carbon-fiber / matte dark gray metal guard
  const guardMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    metalness: 0.75,
    roughness: 0.35,
    emissive: 0x0a0f1d,
  });

  // Ergonomic ribbed grip handle (dark tactical rubber/leather)
  const handleMat = new THREE.MeshStandardMaterial({
    color: 0x18181b,
    metalness: 0.15,
    roughness: 0.85,
  });

  const grooveRingMat = new THREE.MeshStandardMaterial({
    color: 0x09090b,
    metalness: 0.25,
    roughness: 0.7,
  });

  // Metallic ring / pommel cap at base of handle
  const pommelMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    metalness: 0.9,
    roughness: 0.2,
    emissive: 0x1e293b,
  });

  // ── Tactical Combat Blade Geometry ─────────────────────────────────────────
  // Broad, substantial blade (0.32m long, 0.075m tall/wide, 0.022m thick)
  const bladeLength = 0.32;
  const bladeHeight = 0.075;
  const bladeThick = 0.022;

  // 1. Main Blade Spine & Slab (central reinforced spine)
  const spineGeo = new THREE.BoxGeometry(bladeThick, bladeHeight * 0.45, bladeLength);
  const spineMesh = new THREE.Mesh(spineGeo, bladeMat);
  spineMesh.position.set(0, bladeHeight * 0.22, -bladeLength * 0.5);
  spineMesh.castShadow = !isViewmodel;
  knife.add(spineMesh);

  // 2. Dual-Beveled Cutting Edge (angled ground primary bevel extending down)
  const bevelLength = bladeLength * 0.95;
  const bevelShape = new THREE.Shape();
  bevelShape.moveTo(-bladeThick * 0.5, bladeHeight * 0.05);
  bevelShape.lineTo(bladeThick * 0.5, bladeHeight * 0.05);
  bevelShape.lineTo(0.001, -bladeHeight * 0.48);
  bevelShape.lineTo(-0.001, -bladeHeight * 0.48);
  bevelShape.closePath();

  const bevelExtrudeGeo = new THREE.ExtrudeGeometry(bevelShape, {
    steps: 1,
    depth: bevelLength,
    bevelEnabled: false,
  });
  const bevelMesh = new THREE.Mesh(bevelExtrudeGeo, bladeEdgeMat);
  bevelMesh.position.set(0, 0, -bevelLength);
  bevelMesh.castShadow = !isViewmodel;
  knife.add(bevelMesh);

  // 3. Sharp Drop-Point Combat Tip (tapered wedge with beveled swedge)
  const tipShape = new THREE.Shape();
  tipShape.moveTo(0, bladeHeight * 0.44);             // spine top
  tipShape.lineTo(0.10, bladeHeight * 0.12);            // clip swedge
  tipShape.lineTo(0.12, -bladeHeight * 0.42);           // sharp point
  tipShape.lineTo(0, -bladeHeight * 0.48);             // edge base
  tipShape.closePath();

  const tipExtrudeGeo = new THREE.ExtrudeGeometry(tipShape, {
    steps: 1,
    depth: bladeThick * 0.75,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.003,
    bevelSegments: 2,
  });
  tipExtrudeGeo.center();
  const tipMesh = new THREE.Mesh(tipExtrudeGeo, bladeEdgeMat);
  tipMesh.rotation.y = -Math.PI / 2;
  tipMesh.position.set(0, -0.005, -bladeLength - 0.055);
  tipMesh.castShadow = !isViewmodel;
  knife.add(tipMesh);

  // 4. Inset Fuller / Blood Groove (central accent channel)
  const fullerGeo = new THREE.BoxGeometry(bladeThick * 1.15, 0.012, bladeLength * 0.65);
  const fullerMesh = new THREE.Mesh(fullerGeo, fullerMat);
  fullerMesh.position.set(0, bladeHeight * 0.12, -bladeLength * 0.45);
  knife.add(fullerMesh);

  // 5. Angular Spine Notches / Serrations (5 distinct tactical teeth)
  for (let i = 0; i < 5; i++) {
    const notchGeo = new THREE.BoxGeometry(bladeThick * 1.35, 0.012, 0.016);
    const notchMesh = new THREE.Mesh(notchGeo, spineNotchMat);
    notchMesh.position.set(0, bladeHeight * 0.45 + 0.004, -0.04 - i * 0.032);
    knife.add(notchMesh);
  }

  // ── Crossguard / Hilt (Dark carbon-fiber guard) ───────────────────────────
  const guardGeo = new THREE.BoxGeometry(0.048, 0.095, 0.024);
  const guardMesh = new THREE.Mesh(guardGeo, guardMat);
  guardMesh.position.set(0, 0, 0.008);
  guardMesh.castShadow = !isViewmodel;
  knife.add(guardMesh);

  // Guard beveled chamfers
  for (const side of [-1, 1]) {
    const guardBevelGeo = new THREE.BoxGeometry(0.006, 0.085, 0.02);
    const guardBevelMesh = new THREE.Mesh(guardBevelGeo, pommelMat);
    guardBevelMesh.position.set(side * 0.021, 0, 0.008);
    knife.add(guardBevelMesh);
  }

  // ── Handle / Grip (Ergonomic contoured with finger grooves) ───────────────
  const handleLen = 0.175;
  const handleGeo = new THREE.CylinderGeometry(0.020, 0.022, handleLen, 10);
  const handleMesh = new THREE.Mesh(handleGeo, handleMat);
  handleMesh.rotation.x = Math.PI / 2;
  handleMesh.position.set(0, -0.008, handleLen * 0.5 + 0.020);
  handleMesh.castShadow = !isViewmodel;
  knife.add(handleMesh);

  // 4 Ergonomic Finger Groove Ribs (contoured tactical rings)
  for (let i = 0; i < 4; i++) {
    const ringGeo = new THREE.CylinderGeometry(0.023, 0.023, 0.012, 10);
    const ringMesh = new THREE.Mesh(ringGeo, grooveRingMat);
    ringMesh.rotation.x = Math.PI / 2;
    ringMesh.position.set(0, -0.008, 0.045 + i * 0.034);
    knife.add(ringMesh);

    // Textured grip side nubs
    for (const side of [-1, 1]) {
      const nubGeo = new THREE.BoxGeometry(0.004, 0.028, 0.008);
      const nubMesh = new THREE.Mesh(nubGeo, pommelMat);
      nubMesh.position.set(side * 0.020, -0.008, 0.045 + i * 0.034);
      knife.add(nubMesh);
    }
  }

  // ── Pommel (Metallic Cap & Tactical Strike Ring) ───────────────────────────
  const pommelCapGeo = new THREE.CylinderGeometry(0.024, 0.022, 0.020, 10);
  const pommelCapMesh = new THREE.Mesh(pommelCapGeo, pommelMat);
  pommelCapMesh.rotation.x = Math.PI / 2;
  pommelCapMesh.position.set(0, -0.008, handleLen + 0.028);
  pommelCapMesh.castShadow = !isViewmodel;
  knife.add(pommelCapMesh);

  // Metallic tactical retention / strike ring
  const pommelRingGeo = new THREE.TorusGeometry(0.022, 0.006, 8, 18);
  const pommelRingMesh = new THREE.Mesh(pommelRingGeo, pommelMat);
  pommelRingMesh.position.set(0, -0.008, handleLen + 0.046);
  pommelRingMesh.castShadow = !isViewmodel;
  knife.add(pommelRingMesh);

  // ── First-Person Hand / Glove (Viewmodel Only) ─────────────────────────────
  if (isViewmodel) {
    const gloveMat = new THREE.MeshStandardMaterial({
      color: 0x18181b,
      metalness: 0.2,
      roughness: 0.85,
    });

    const carbonMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      metalness: 0.75,
      roughness: 0.35,
    });

    const sleeveMat = new THREE.MeshStandardMaterial({
      color: 0x27272a,
      metalness: 0.1,
      roughness: 0.9,
    });

    // 1. Palm / Fist wrapped around handle
    const fistGeo = new THREE.BoxGeometry(0.065, 0.055, 0.13);
    const fistMesh = new THREE.Mesh(fistGeo, gloveMat);
    fistMesh.position.set(0.005, -0.006, 0.095);
    knife.add(fistMesh);

    // 2. Carbon-Fiber Knuckle Protector Plate
    const knuckleGeo = new THREE.BoxGeometry(0.058, 0.016, 0.09);
    const knuckleMesh = new THREE.Mesh(knuckleGeo, carbonMat);
    knuckleMesh.position.set(0.032, 0.018, 0.095);
    knuckleMesh.rotation.z = -0.3;
    knife.add(knuckleMesh);

    // 3. 4 Curled Armored Fingers gripping the handle
    for (let i = 0; i < 4; i++) {
      const fingerGeo = new THREE.CylinderGeometry(0.009, 0.008, 0.054, 8);
      const fingerMesh = new THREE.Mesh(fingerGeo, gloveMat);
      fingerMesh.rotation.z = Math.PI / 2;
      fingerMesh.position.set(0.026, -0.014 + i * 0.002, 0.048 + i * 0.030);
      knife.add(fingerMesh);

      // Carbon finger joint guards
      const jointGeo = new THREE.BoxGeometry(0.008, 0.012, 0.014);
      const jointMesh = new THREE.Mesh(jointGeo, carbonMat);
      jointMesh.position.set(0.036, -0.014 + i * 0.002, 0.048 + i * 0.030);
      knife.add(jointMesh);
    }

    // 4. Opposing Thumb firmly bracing against the guard/grip
    const thumbGeo = new THREE.CylinderGeometry(0.010, 0.009, 0.058, 8);
    const thumbMesh = new THREE.Mesh(thumbGeo, gloveMat);
    thumbMesh.rotation.set(0.2, 0, Math.PI / 2.3);
    thumbMesh.position.set(-0.028, 0.012, 0.055);
    knife.add(thumbMesh);

    // 5. Wrist Strap & Buckle
    const strapGeo = new THREE.CylinderGeometry(0.040, 0.039, 0.035, 10);
    const strapMesh = new THREE.Mesh(strapGeo, carbonMat);
    strapMesh.rotation.x = Math.PI / 2;
    strapMesh.position.set(0.005, -0.008, 0.185);
    knife.add(strapMesh);

    // 6. Forearm Tactical Combat Sleeve extending back off-screen
    const armGeo = new THREE.CylinderGeometry(0.046, 0.040, 0.32, 10);
    const armMesh = new THREE.Mesh(armGeo, sleeveMat);
    armMesh.rotation.x = Math.PI / 2;
    armMesh.position.set(0.008, -0.012, 0.34);
    knife.add(armMesh);
  }

  return knife;
}

import type { NetSystem } from '../systems/net';

// ── Pre-allocated reusable vectors (Eliminate GC in knife flight loop) ──────
const _vTargetCenter = new THREE.Vector3();
const _vToTarget = new THREE.Vector3();
const _vSegmentPt = new THREE.Vector3();
const _vBoxHitPt = new THREE.Vector3();
const _vFloorHit = new THREE.Vector3();
const _vFloorNormal = new THREE.Vector3(0, 1, 0);
const _vFlightDir = new THREE.Vector3();
const _vForward = new THREE.Vector3(0, 0, -1);
const _embedDir = new THREE.Vector3();
const _closestHitPt = new THREE.Vector3();
const _vFlightStep = new THREE.Vector3();
const _knockbackDir = new THREE.Vector3();
const _knockbackImpulse = new THREE.Vector3();

export class KnifeProjectile {
  /** Outer world group: handles world position and flight heading */
  readonly mesh: THREE.Group;

  /** Inner tumble group: spins end-over-end along X-axis while in flight */
  private _tumbleGroup: THREE.Group;

  /** CS:GO style multi-mesh combat knife model */
  readonly knifeModel: CombatKnife;
  readonly bladeMesh: THREE.Mesh;
  skinName: string = 'Default';
  trailName: string = 'None';

  done = false;
  private _velocity: THREE.Vector3;
  private _owner: Player;
  private _scene: THREE.Scene;
  private _audio: AudioSystem;
  private _juice: JuiceSystem | null = null;
  private _camera: CameraSystem | null = null;
  private _net: NetSystem | null = null;
  private _collidables: THREE.Mesh[] = [];

  // WebGL Points Trail (Pre-allocated buffer to eliminate GC)
  private _trailPositions = new Float32Array(60);
  private _trailAttr: THREE.BufferAttribute;
  private _trailCount = 0;
  trailGeometry: THREE.BufferGeometry;
  trailMaterial: THREE.PointsMaterial;
  trailPointsMesh: THREE.Points;

  private _age = 0;
  private _embedded = false;
  private _embedTimer = 0;
  private _quiverTimer = 0;
  private _quiverBasePos = new THREE.Vector3();
  private _quiverBaseRot = new THREE.Euler();
  private _materials: THREE.Material[] = [];

  // Reusable objects for Continuous Collision Detection (CCD)
  private _prevPos = new THREE.Vector3();
  private _currentPos = new THREE.Vector3();
  private _stepRaycaster = new THREE.Raycaster();
  private _stepDir = new THREE.Vector3();

  constructor(
    position: THREE.Vector3,
    direction: THREE.Vector3,
    owner: Player,
    scene: THREE.Scene,
    audio: AudioSystem,
    juice?: JuiceSystem,
    collidables?: THREE.Mesh[],
    camera?: CameraSystem,
    skinName?: string,
    trailName?: string,
    net?: NetSystem
  ) {
    this._owner = owner;
    this._scene = scene;
    this._audio = audio;
    this._juice = juice ?? null;
    this._collidables = collidables ?? [];
    this._camera = camera ?? null;
    this._net = net ?? null;

    const speed = GAMEPLAY.knife.throwSpeed; // 52 units/sec
    this._velocity = direction.clone().normalize().multiplyScalar(speed);

    // Outer group represents projectile origin
    this.mesh = new THREE.Group();
    this.mesh.position.copy(position);

    // Inner group handles tumble spin
    this._tumbleGroup = new THREE.Group();
    let initialSkin = skinName;
    if (!initialSkin) {
      try { initialSkin = localStorage.getItem('equippedKnife') || 'Default'; } catch (_) { initialSkin = 'Default'; }
    }
    this.knifeModel = new CombatKnife(initialSkin);
    // Align knife model so point aligns with flight heading and tumbles around guard
    this.knifeModel.rotation.set(-Math.PI / 2, 0, 0);
    this.bladeMesh = this.knifeModel.bladeMesh;
    this._tumbleGroup.add(this.knifeModel);
    this.mesh.add(this._tumbleGroup);

    // Cache materials for dissolve fade
    this.knifeModel.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material) {
        if (Array.isArray(child.material)) {
          this._materials.push(...child.material);
        } else {
          this._materials.push(child.material);
        }
      }
    });

    // ── WebGL Trail Logic: THREE.Points with BufferGeometry & Additive PointsMaterial ──
    let chosenTrail = trailName;
    if (!chosenTrail) {
      try { chosenTrail = localStorage.getItem('equippedTrail') || 'None'; } catch (_) { chosenTrail = 'None'; }
    }
    this.trailName = chosenTrail;
    const trailColor = getTrailColor(this.trailName);

    this.trailGeometry = new THREE.BufferGeometry();
    this._trailAttr = new THREE.BufferAttribute(this._trailPositions, 3);
    this.trailGeometry.setAttribute('position', this._trailAttr);
    this.trailGeometry.setDrawRange(0, 0);

    this.trailMaterial = new THREE.PointsMaterial({
      size: 0.15,
      color: trailColor,
      transparent: true,
      blending: THREE.AdditiveBlending,
    });
    this.trailPointsMesh = new THREE.Points(this.trailGeometry, this.trailMaterial);
    this.trailPointsMesh.frustumCulled = false;
    this.trailPointsMesh.visible = false;
    this._scene.add(this.trailPointsMesh);

    // Orient outer mesh along trajectory forward direction
    this._orientToVelocity();

    this._prevPos.copy(position);
    this._currentPos.copy(position);

    this._scene.add(this.mesh);
  }

  get owner(): Player {
    return this._owner;
  }

  get velocity(): THREE.Vector3 {
    return this._velocity;
  }

  update(dt: number, targets: Player[], collidables?: THREE.Mesh[]) {
    if (this.done) return;
    if (collidables && collidables.length > 0) {
      this._collidables = collidables;
    }

    this._age += dt;

    // ── 1. Embedded State (Stuck in Wall/Floor) ─────────────────────────────
    if (this._embedded) {
      this._embedTimer -= dt;

      // Quiver vibration effect right after impact (first 0.15s)
      if (this._quiverTimer > 0) {
        this._quiverTimer -= dt;
        const quiverFreq = 55;
        const quiverDamp = Math.max(0, this._quiverTimer / 0.15);
        const quiverAmp = 0.02 * quiverDamp;
        const wobble = Math.sin((0.15 - this._quiverTimer) * quiverFreq) * quiverAmp;
        this._tumbleGroup.rotation.x = this._quiverBaseRot.x + wobble;
        this._tumbleGroup.rotation.z = this._quiverBaseRot.z + wobble * 0.5;
      }

      // Dissolve fade-out during final dissolveDuration (0.5s)
      const dissolveDuration = GAMEPLAY.knife.dissolveDuration;
      if (this._embedTimer <= dissolveDuration) {
        const opacity = Math.max(0, this._embedTimer / dissolveDuration);
        for (const mat of this._materials) {
          mat.transparent = true;
          mat.opacity = opacity;
        }
      }

      // Expired -> recycle back into pool
      if (this._embedTimer <= 0) {
        this.recycle();
      }
      return;
    }

    // If projectile owner is dead or invalid, immediately recycle to prevent ghost hits
    if (!this._owner || this._owner.isDead || this._owner.health <= 0) {
      this.recycle();
      return;
    }

    // ── 2. Active Flight Physics ───────────────────────────────────────────
    this._prevPos.copy(this.mesh.position);

    // Ballistic gravity curve (subtle downward acceleration: -14 units/sec²)
    this._velocity.y += GAMEPLAY.knife.ballisticGravity * dt;

    // Calculate candidate next position (Zero allocations)
    _vFlightStep.copy(this._velocity).multiplyScalar(dt);
    this._currentPos.copy(this._prevPos).add(_vFlightStep);
    const stepLength = _vFlightStep.length();

    // Roblox Tumble Effect: Rapidly spin end-over-end along X-axis while in flight
    this._tumbleGroup.rotation.x += GAMEPLAY.knife.tumbleSpinRate * dt;

    // Orient outer group along velocity
    this._orientToVelocity();

    // ── 3. Continuous Collision Detection (CCD): Swept Sphere / Raycast ───
    if (stepLength > 0.0001) {
      this._stepDir.copy(_vFlightStep).normalize();
      this._stepRaycaster.set(this._prevPos, this._stepDir);
      this._stepRaycaster.far = stepLength + GAMEPLAY.knife.sweepRadius;

      // ── A. Check Target Players ──────────────────────────────────────────
      let closestPlayerHit: { player: Player; point: THREE.Vector3; dist: number } | null = null;

      for (const target of targets) {
        if (target === this._owner || target.isDead || target.health <= 0) continue;

        // 1. Precise 3D Bounding Box raycast intersection
        if (target.boundingBox && !target.boundingBox.isEmpty()) {
          const hitPt = this._stepRaycaster.ray.intersectBox(target.boundingBox, _vBoxHitPt);
          if (hitPt) {
            const dist = this._prevPos.distanceTo(hitPt);
            if (dist <= stepLength + GAMEPLAY.knife.sweepRadius + 0.1) {
              if (!closestPlayerHit || dist < closestPlayerHit.dist) {
                _closestHitPt.copy(hitPt);
                closestPlayerHit = {
                  player: target,
                  point: _closestHitPt,
                  dist,
                };
              }
            }
          }
        }

        // 2. Swept cylinder / sphere approximation fallback
        const targetFeet = target.position;
        const targetRadius = GAMEPLAY.physics.playerRadius + GAMEPLAY.knife.sweepRadius;
        const targetHeight = target.body.height;

        // Vector from prevPos to target center
        _vTargetCenter.copy(targetFeet);
        _vTargetCenter.y += targetHeight * 0.5;
        _vToTarget.copy(_vTargetCenter).sub(this._prevPos);

        // Project targetCenter onto flight segment
        const proj = _vToTarget.dot(this._stepDir);
        if (proj >= -0.2 && proj <= stepLength + targetRadius) {
          // Point on segment closest to targetCenter
          const clampedProj = THREE.MathUtils.clamp(proj, 0, stepLength);
          _vSegmentPt.copy(this._prevPos).addScaledVector(this._stepDir, clampedProj);

          // Check if within player cylinder bounds
          const verticalDist = Math.abs(_vSegmentPt.y - _vTargetCenter.y);
          const horizontalDist = Math.sqrt((_vSegmentPt.x - _vTargetCenter.x) ** 2 + (_vSegmentPt.z - _vTargetCenter.z) ** 2);

          if (horizontalDist <= targetRadius && verticalDist <= targetHeight * 0.5 + 0.2) {
            if (!closestPlayerHit || proj < closestPlayerHit.dist) {
              _closestHitPt.copy(_vSegmentPt);
              closestPlayerHit = {
                player: target,
                point: _closestHitPt,
                dist: proj,
              };
            }
          }
        }
      }

      // If hit player:
      if (closestPlayerHit) {
        this._onHitPlayer(closestPlayerHit.player, closestPlayerHit.point);
        return;
      }

      // ── B. Check Environment Collidables ─────────────────────────────────
      if (this._collidables.length > 0) {
        const hits = this._stepRaycaster.intersectObjects(this._collidables, false);
        if (hits.length > 0 && hits[0].distance <= stepLength + 0.05) {
          const hit = hits[0];
          this._onHitEnvironment(hit.point, hit.face?.normal ?? null);
          return;
        }
      }

      // ── C. Check Arena Floor Boundary ────────────────────────────────────
      if (this._currentPos.y <= 0.08) {
        _vFloorHit.copy(this._prevPos);
        if (Math.abs(this._velocity.y) > 0.001) {
          const t = (0.08 - this._prevPos.y) / this._velocity.y;
          _vFloorHit.addScaledVector(this._velocity, Math.max(0, t));
        } else {
          _vFloorHit.y = 0.08;
        }
        this._onHitEnvironment(_vFloorHit, _vFloorNormal);
        return;
      }
    }

    // Advance position
    this.mesh.position.copy(this._currentPos);

    // ── WebGL Trail Logic: Pre-allocated Float32Array, Zero Garbage Collection ──
    if (this._trailCount < 20) {
      this._trailCount++;
    }
    for (let i = (this._trailCount - 1) * 3; i >= 3; i--) {
      this._trailPositions[i] = this._trailPositions[i - 3];
    }
    this._trailPositions[0] = this.mesh.position.x;
    this._trailPositions[1] = this.mesh.position.y;
    this._trailPositions[2] = this.mesh.position.z;

    this.trailGeometry.setDrawRange(0, this._trailCount);
    this._trailAttr.needsUpdate = true;
    const hasTrail = this.trailName && this.trailName !== 'None' && this.trailName !== 'no_trail';
    this.trailPointsMesh.visible = Boolean(hasTrail && this._trailCount > 0);

    // Cull if out of arena bounds / too old
    if (this._age > 8 || this.mesh.position.lengthSq() > 2500) {
      this.recycle();
    }
  }

  /** Orient outer group in direction of flight */
  private _orientToVelocity() {
    if (this._velocity.lengthSq() > 0.01) {
      _vFlightDir.copy(this._velocity).normalize();
      this.mesh.quaternion.setFromUnitVectors(_vForward, _vFlightDir);
    }
  }

  /**
   * ON HIT ENEMY:
   * Lethal damage or massive knockback impulse launching opponent backward.
   * Knockback scales with victim's hit counter!
   */
  private _onHitPlayer(victim: Player, hitPoint: THREE.Vector3) {
    if (victim.isDead || victim.health <= 0) {
      this.recycle();
      return;
    }

    this.mesh.position.copy(hitPoint);

    const hitZone = victim.getHitZone(hitPoint.y);

    // Standardized throw attack: exactly 100 HP
    const damage = 100;
    if (hitZone === 'head') {
      // ── HEADSHOT: Instant kill ──────────────────────────────────────────
      this._audio.playHeadshot();

      if (this._juice) {
        this._juice.hitStop(0.08); // 0.08s freeze frame
        this._juice.shake(0.26, 16);
        this._juice.triggerHitmarker('head');
        this._juice.burst(hitPoint, 0xf59e0b, 25); // golden spark burst
      }
      if (this._camera) {
        this._camera.fovPunch(5); // punch FOV in by 5 deg and snap back
      }
    } else if (hitZone === 'body') {
      // ── BODY SHOT: 100 HP Throw ─────────────────────────────────────────
      this._audio.playBodyHit();

      if (this._juice) {
        this._juice.shake(0.09, 10);
        this._juice.triggerHitmarker('body');
        this._juice.burst(hitPoint, 0xef4444, 15);
      }
      if (this._camera) {
        this._camera.addRecoil(0.025); // subtle upward kick
      }
    } else {
      // ── LEG SHOT: 100 HP Throw ──────────────────────────────────────────
      this._audio.playLegHit();

      if (this._juice) {
        this._juice.shake(0.05, 8);
        this._juice.triggerHitmarker('leg');
        this._juice.burst(hitPoint, 0xef4444, 10);
      }
      if (this._camera) {
        this._camera.addRecoil(0.015);
      }
    }

    victim.flashRed(0.1);

    // Knockback calculation with hit scaling (Zero allocations)
    _knockbackDir.copy(this._velocity);
    _knockbackDir.y = 0;
    if (_knockbackDir.lengthSq() < 0.001) {
      _knockbackDir.set(0, 0, -1);
    } else {
      _knockbackDir.normalize();
    }

    const baseKnockback = hitZone === 'head' ? GAMEPLAY.knife.knockbackBase * 1.5 : GAMEPLAY.knife.knockbackBase;
    const perHit = GAMEPLAY.knife.knockbackPerHit;
    const totalKnockback = baseKnockback + victim.hitCounter * perHit;

    // Upward angle component
    const upAmount = totalKnockback * GAMEPLAY.knife.knockbackUpFraction;
    _knockbackImpulse.copy(_knockbackDir).multiplyScalar(totalKnockback);
    _knockbackImpulse.y = upAmount;

    // Apply knockback & damage
    victim.applyKnockback(_knockbackImpulse);
    victim.hitCounter++;
    const attackerPos = this.owner ? this.owner.body.position : undefined;
    victim.takeDamage(damage, attackerPos);

    // Authoritative multiplayer hit registration (Throw = 100 HP)
    if (this._owner && this._owner.isLocal && this._net && this._net.isConnected) {
      this._net.sendPlayerHit({
        targetRole: this._net.role === 'host' ? 'guest' : 'host',
        type: 'throw',
        damage: 100,
        hitZone,
      });
    }

    // Stop flight & embed in victim's position
    this._velocity.set(0, 0, 0);
    this._startEmbed(hitPoint, null);
  }

  /**
   * ON HIT ENVIRONMENT:
   * The knife halts instantly and sticks into the floor or wall at its collision angle.
   * Persists for 3 seconds before dissolving.
   */
  private _onHitEnvironment(hitPoint: THREE.Vector3, normal: THREE.Vector3 | null) {
    this._audio.play('knife_hit_wall');

    if (this._juice) {
      this._juice.burst(hitPoint, 0x94a3b8, 8);
      this._juice.shake(0.04, 8);
    }

    this._velocity.set(0, 0, 0);
    this._startEmbed(hitPoint, normal);
  }

  private _startEmbed(hitPoint: THREE.Vector3, normal: THREE.Vector3 | null) {
    this._embedded = true;
    this._embedTimer = GAMEPLAY.knife.embedDuration; // 3.0 seconds

    // Slightly embed the blade point into the surface (0.08 units along flight direction)
    _embedDir.copy(this._stepDir).normalize();
    this.mesh.position.copy(hitPoint).addScaledVector(_embedDir, 0.08);

    // Save quiver reference position/rotation
    this._quiverTimer = 0.15;
    this._quiverBasePos.copy(this.mesh.position);
    this._quiverBaseRot.copy(this._tumbleGroup.rotation);
  }

  /**
   * Re-initializes a pooled knife projectile for reuse.
   */
  spawn(
    position: THREE.Vector3,
    direction: THREE.Vector3,
    owner: Player,
    collidables?: THREE.Mesh[],
    camera?: CameraSystem,
    skinName?: string,
    trailName?: string,
    net?: NetSystem
  ) {
    this.done = false;
    this._embedded = false;
    this._age = 0;
    this._embedTimer = 0;
    this._quiverTimer = 0;
    this._owner = owner;
    if (collidables) this._collidables = collidables;
    if (camera) this._camera = camera;
    if (net) this._net = net;

    let chosenSkin = skinName;
    if (!chosenSkin) {
      try { chosenSkin = localStorage.getItem('equippedKnife') || 'Default'; } catch (_) { chosenSkin = 'Default'; }
    }
    this.skinName = chosenSkin;
    const mat = SkinRegistry[chosenSkin] || SkinRegistry['Default'];
    this.bladeMesh.material = mat;

    let chosenTrail = trailName;
    if (!chosenTrail) {
      try { chosenTrail = localStorage.getItem('equippedTrail') || 'None'; } catch (_) { chosenTrail = 'None'; }
    }
    this.trailName = chosenTrail;
    const trailColor = getTrailColor(this.trailName);
    this.trailMaterial.color.setHex(trailColor);
    this._trailCount = 0;
    this.trailGeometry.setDrawRange(0, 0);
    this._trailAttr.needsUpdate = true;
    const hasTrail = this.trailName && this.trailName !== 'None' && this.trailName !== 'no_trail';
    this.trailPointsMesh.visible = false;

    const speed = GAMEPLAY.knife.throwSpeed;
    this._velocity.copy(direction).normalize().multiplyScalar(speed);

    this.mesh.position.copy(position);
    this._tumbleGroup.rotation.set(0, 0, 0);

    for (const mat of this._materials) {
      mat.transparent = false;
      mat.opacity = 1.0;
    }

    this._orientToVelocity();
    this._prevPos.copy(position);
    this._currentPos.copy(position);

    this.mesh.visible = true;
    if (this.mesh.parent !== this._scene) {
      this._scene.add(this.mesh);
    }
  }

  /**
   * Deactivate and return to pool without destroying GPU buffers.
   * Reset velocity and hide mesh so no scene.remove() is needed.
   */
  recycle() {
    this.done = true;
    this.mesh.visible = false;
    this._velocity.set(0, 0, 0);
    this._owner = null as any;
    this._embedded = false;
    this._age = 0;
    this._embedTimer = 0;
    this._quiverTimer = 0;
    this._trailCount = 0;
    this.trailGeometry.setDrawRange(0, 0);
    this._trailAttr.needsUpdate = true;
    this.trailPointsMesh.visible = false;
  }

  dispose() {
    if (this.done) return;
    this.done = true;
    this._velocity.set(0, 0, 0);
    this.mesh.visible = false;
    this._scene.remove(this.mesh);
    this._scene.remove(this.trailPointsMesh);
    this.trailGeometry.dispose();
    this.trailMaterial.dispose();

    // Dispose all child meshes
    this.mesh.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry?.dispose();
        if (Array.isArray(child.material)) {
          child.material.forEach((m) => m.dispose());
        } else {
          child.material?.dispose();
        }
      }
    });
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// GLOBAL KNIFE PROJECTILE POOL (20 PRE-BUILT COMBAT KNIVES)
// ═══════════════════════════════════════════════════════════════════════════

export const knifePool: KnifeProjectile[] = [];

/**
 * Pre-populates 20 pre-built CombatKnife projectiles added to the scene on load.
 * DO NOT use scene.add() or scene.remove() during active gameplay.
 */
export function initKnifePool(
  scene: THREE.Scene,
  audio: AudioSystem,
  juice?: JuiceSystem,
  collidables?: THREE.Mesh[],
  net?: NetSystem
): KnifeProjectile[] {
  for (const k of knifePool) {
    if (k.mesh.parent) k.mesh.parent.remove(k.mesh);
  }
  knifePool.length = 0;

  const dummyOrigin = new THREE.Vector3(0, -999, 0);
  const dummyDir = new THREE.Vector3(0, 0, -1);

  for (let i = 0; i < 20; i++) {
    const knife = new KnifeProjectile(
      dummyOrigin,
      dummyDir,
      null as any,
      scene,
      audio,
      juice,
      collidables,
      undefined,
      'Default',
      'None',
      net
    );
    knife.done = true;
    knife.mesh.visible = false;
    knife.velocity.set(0, 0, 0);
    knifePool.push(knife);
  }

  return knifePool;
}

/**
 * Pull an inactive knife from the pool, set visible = true, and apply physics.
 */
export function acquireKnife(
  position: THREE.Vector3,
  direction: THREE.Vector3,
  owner: Player,
  collidables?: THREE.Mesh[],
  camera?: CameraSystem,
  skinName?: string,
  trailName?: string,
  net?: NetSystem
): KnifeProjectile {
  let knife = knifePool.find(k => k.done);
  if (!knife) {
    // If all in flight, reuse the oldest
    knife = knifePool[0];
  }
  knife.spawn(position, direction, owner, collidables, camera, skinName, trailName, net);
  return knife;
}

/**
 * Clear all active/flying projectiles owned by a specific player (e.g. when that player dies).
 */
export function clearProjectilesFor(player?: Player | null) {
  for (const k of knifePool) {
    if (!k.done) {
      if (!player || k.owner === player) {
        k.recycle();
      }
    }
  }
}

/**
 * Instantly reset and recycle all knife projectiles across the arena on respawn/round end.
 */
export function clearAllProjectiles() {
  for (const k of knifePool) {
    k.recycle();
  }
}
