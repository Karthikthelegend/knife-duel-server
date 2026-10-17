/**
 * PhysicsSystem — grounded physics and lateral collision resolution.
 *
 * Ground detection:
 *  - Casts a raycast straight down from player origin (length: 1.1m)
 *  - If grounded: clamps feet directly to the surface, resets vertical velocity, sets onGround = true
 *  - If not grounded: applies continuous gravity (velocity.y -= 28 * dt)
 */

import * as THREE from 'three';
import { GAMEPLAY } from '../config/gameplay';
import type { PhysicsBody } from '../entities/Player';

export type { PhysicsBody };

export const FIXED_TIMESTEP = 1 / 60;
export const MAX_SUBSTEPS = 5;

export interface Collidable {
  mesh: THREE.Mesh;
  isStatic?: boolean;
}

// ── Pre-allocated reusable vectors (Eliminate GC in physics loop) ────────────
const _rayOrigin = new THREE.Vector3();
const _downDir = new THREE.Vector3(0, -1, 0);
const _upAxis = new THREE.Vector3(0, 1, 0);
const _moveDir = new THREE.Vector3();
const _testDir1 = new THREE.Vector3();
const _testDir2 = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _groundHits: THREE.Intersection[] = [];
const _lateralHits: THREE.Intersection[] = [];
const _PERIMETER_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export class PhysicsSystem {
  private _collidables: Collidable[] = [];
  private _collidableMeshes: THREE.Mesh[] = [];
  private _groundRaycaster = new THREE.Raycaster();
  private _lateralRaycaster = new THREE.Raycaster();
  private _meshBoxes = new Map<THREE.Mesh, THREE.Box3>();
  private _playerBox = new THREE.Box3();
  private _accumulator = 0;

  get alpha(): number {
    return Math.min(1, Math.max(0, this._accumulator / FIXED_TIMESTEP));
  }

  get accumulator(): number {
    return this._accumulator;
  }

  resetAccumulator() {
    this._accumulator = 0;
  }

  addCollidable(c: Collidable) {
    this._collidables.push(c);
    this._collidableMeshes.push(c.mesh);
    this._meshBoxes.set(c.mesh, new THREE.Box3().setFromObject(c.mesh));
  }

  setCollidables(collidables: Collidable[]) {
    this._collidables = collidables;
    this._collidableMeshes = collidables.map(c => c.mesh);
    this._meshBoxes.clear();
    for (const c of collidables) {
      this._meshBoxes.set(c.mesh, new THREE.Box3().setFromObject(c.mesh));
    }
  }

  removeCollidable(mesh: THREE.Mesh) {
    this._collidables = this._collidables.filter((c) => c.mesh !== mesh);
    this._collidableMeshes = this._collidables.map(c => c.mesh);
    this._meshBoxes.delete(mesh);
  }

  /**
   * Run fixed-timestep sub-steps with accumulator.
   * Clamps dt (Math.min(dt, 0.1)) to prevent spiral of death when lagging.
   */
  update(dt: number, onFixedStep: (fixedDt: number) => void) {
    if (isNaN(dt) || dt <= 0) return;
    const clampedDt = Math.min(dt, 0.1);
    this._accumulator += clampedDt;

    let subSteps = 0;
    while (this._accumulator >= FIXED_TIMESTEP && subSteps < MAX_SUBSTEPS) {
      onFixedStep(FIXED_TIMESTEP);
      this._accumulator -= FIXED_TIMESTEP;
      subSteps++;
    }

    if (subSteps >= MAX_SUBSTEPS) {
      this._accumulator = 0;
    }
  }

  /**
   * Resolve a physics body for one frame.
   * Uses THREE.Box3 and Raycasters to block movement into walls, sliding along the wall normal on impact.
   */
  step(body: PhysicsBody, dt: number) {
    if (isNaN(dt) || dt <= 0) return;
    if (isNaN(body.velocity.x) || isNaN(body.velocity.y) || isNaN(body.velocity.z)) {
      body.velocity.set(0, 0, 0);
    }
    if (isNaN(body.position.x) || isNaN(body.position.y) || isNaN(body.position.z)) {
      body.position.set(0, 0, 0);
    }
    if (body.angularFactor) {
      body.angularFactor.set(0, 1, 0);
    }

    const collidableMeshes = this._collidableMeshes;

    // ── 0. Velocity Clamping ──────────────────────────────────────────────
    const MAX_HORIZ_VELOCITY = 24.0;
    const hSpeed = Math.hypot(body.velocity.x, body.velocity.z);
    if (hSpeed > MAX_HORIZ_VELOCITY) {
      const scale = MAX_HORIZ_VELOCITY / hSpeed;
      body.velocity.x *= scale;
      body.velocity.z *= scale;
    }

    // ── 1. Integrate horizontal position ───────────────────────────────────
    body.position.x += body.velocity.x * dt;
    body.position.z += body.velocity.z * dt;

    // ── 2. Vertical Physics & Fast-Path Multi-Point Ground Detection ────
    const r = body.radius;
    const h = body.height || 1.6;

    if (body.velocity.y > 0) {
      // Upward impulse (jumping / knockback) — player is airborne
      body.velocity.y -= GAMEPLAY.player.gravity * dt;
      body.position.y += body.velocity.y * dt;
      body.onGround = false;
    } else {
      // Downward / resting physics
      const rayStartOffset = 0.6;
      const rayCastDist = 0.8;
      const rayY = body.position.y + rayStartOffset;

      this._groundRaycaster.far = rayCastDist;

      // 1. Fast-path: Check center ray first (handles 95% of ground frames in 1 raycast)
      _rayOrigin.set(body.position.x, rayY, body.position.z);
      this._groundRaycaster.set(_rayOrigin, _downDir);
      _groundHits.length = 0;
      this._groundRaycaster.intersectObjects(collidableMeshes, false, _groundHits);

      let isGrounded = false;
      let highestGroundY = -Infinity;

      if (_groundHits.length > 0) {
        const hit = _groundHits[0];
        if (hit.point.y <= body.position.y + 0.25 && hit.distance <= rayStartOffset + 0.15) {
          highestGroundY = hit.point.y;
          isGrounded = true;
        }
      }

      // 2. Fallback: If center ray didn't hit (e.g. standing on edge of crate/platform), test 4 perimeter points
      if (!isGrounded) {
        const testRadius = r * 0.45;
        for (let i = 0; i < 4; i++) {
          const pDir = _PERIMETER_DIRS[i];
          _rayOrigin.set(body.position.x + pDir[0] * testRadius, rayY, body.position.z + pDir[1] * testRadius);
          this._groundRaycaster.set(_rayOrigin, _downDir);
          _groundHits.length = 0;
          this._groundRaycaster.intersectObjects(collidableMeshes, false, _groundHits);

          if (_groundHits.length > 0) {
            const hit = _groundHits[0];
            if (hit.point.y <= body.position.y + 0.25 && hit.distance <= rayStartOffset + 0.15) {
              if (hit.point.y > highestGroundY) {
                highestGroundY = hit.point.y;
                isGrounded = true;
              }
            }
          }
        }
      }

      if (isGrounded) {
        body.position.y = highestGroundY;
        body.velocity.y = 0;
        body.onGround = true;
      } else {
        // Airborne: apply continuous gravity
        body.velocity.y -= GAMEPLAY.player.gravity * dt;
        body.position.y += body.velocity.y * dt;
        body.onGround = false;
      }
    }

    // ── 3. Frictionless Cylinder / Capsule Wall Collision Resolution (Anti-Snagging) ────
    // Changing the player collider to a Cylinder/Sphere (capsule) ensures the character
    // glides across any uneven geometry or mathematical seams between floor & wall blocks.
    // Zero-friction contact material: friction = 0.0, restitution = 0.0, perfectly preserving tangential momentum.
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < this._collidables.length; i++) {
        const c = this._collidables[i];
        let box = this._meshBoxes.get(c.mesh);
        if (!box) {
          box = new THREE.Box3().setFromObject(c.mesh);
          this._meshBoxes.set(c.mesh, box);
        }

        // Fast vertical rejection: step height clearance and body height
        if (box.max.y <= body.position.y + 0.25 || box.min.y >= body.position.y + h) continue;

        // Broadphase XZ check
        if (
          body.position.x < box.min.x - r ||
          body.position.x > box.max.x + r ||
          body.position.z < box.min.z - r ||
          body.position.z > box.max.z + r
        ) {
          continue;
        }

        // Find closest point on obstacle AABB to the cylinder center (px, pz)
        const cx = Math.max(box.min.x, Math.min(body.position.x, box.max.x));
        const cz = Math.max(box.min.z, Math.min(body.position.z, box.max.z));
        const dx = body.position.x - cx;
        const dz = body.position.z - cz;
        const distSq = dx * dx + dz * dz;

        if (distSq < r * r) {
          let nx = 0;
          let nz = 0;
          let pushDist = 0;

          if (distSq > 1e-8) {
            // Smooth rounded cylinder contact on edge or corner (no snagging on seams)
            const dist = Math.sqrt(distSq);
            nx = dx / dist;
            nz = dz / dist;
            pushDist = r - dist;
          } else {
            // Center is inside box: push out along shallowest penetration axis
            const dMinX = body.position.x - box.min.x;
            const dMaxX = box.max.x - body.position.x;
            const dMinZ = body.position.z - box.min.z;
            const dMaxZ = box.max.z - body.position.z;
            const minOverlap = Math.min(dMinX, dMaxX, dMinZ, dMaxZ);

            if (minOverlap === dMinX) {
              nx = -1;
              pushDist = dMinX + r;
            } else if (minOverlap === dMaxX) {
              nx = 1;
              pushDist = dMaxX + r;
            } else if (minOverlap === dMinZ) {
              nz = -1;
              pushDist = dMinZ + r;
            } else {
              nz = 1;
              pushDist = dMaxZ + r;
            }
          }

          // Push cylinder body out of wall
          body.position.x += nx * (pushDist + 0.001);
          body.position.z += nz * (pushDist + 0.001);

          // Frictionless Contact Material Response (friction: 0.0, restitution: 0.0):
          // Eliminate normal velocity into wall, 100% preserve tangential speed
          const normalVel = body.velocity.x * nx + body.velocity.z * nz;
          if (normalVel < 0) {
            body.velocity.x -= normalVel * nx;
            body.velocity.z -= normalVel * nz;
          }
        }
      }
    }

    // ── 4. Raycaster Wall Sliding along impact normal (Zero-Friction) ────────
    const speedSq = body.velocity.x * body.velocity.x + body.velocity.z * body.velocity.z;
    if (speedSq > 0.01) {
      _moveDir.set(body.velocity.x, 0, body.velocity.z).normalize();
      _testDir1.copy(_moveDir).applyAxisAngle(_upAxis, Math.PI / 4);
      _testDir2.copy(_moveDir).applyAxisAngle(_upAxis, -Math.PI / 4);
      const testDirs = [_moveDir, _testDir1, _testDir2];

      const waistY = body.position.y + Math.min(h * 0.5, 0.8);
      for (const dir of testDirs) {
        _origin.set(body.position.x, waistY, body.position.z);
        this._lateralRaycaster.set(_origin, dir);
        this._lateralRaycaster.far = r + 0.2;

        _lateralHits.length = 0;
        this._lateralRaycaster.intersectObjects(collidableMeshes, false, _lateralHits);
        const minDist = r + 0.06;

        if (_lateralHits.length > 0 && _lateralHits[0].distance < minDist) {
          const hit = _lateralHits[0];
          if (hit.face) {
            _normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
            _normal.y = 0;
            if (_normal.lengthSq() > 0.001) {
              _normal.normalize();
              const dot = body.velocity.x * _normal.x + body.velocity.z * _normal.z;
              if (dot < 0) {
                // Zero-friction frictionless glide along wall normal
                body.velocity.x -= dot * _normal.x;
                body.velocity.z -= dot * _normal.z;
              }
              const pushback = minDist - hit.distance;
              body.position.x += _normal.x * pushback;
              body.position.z += _normal.z * pushback;
            }
          }
        }
      }
    }
  }
}
