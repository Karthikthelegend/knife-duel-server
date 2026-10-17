/**
 * MapManager — manages 3 competitive arenas.
 *
 * 1. MAP 1 — COMPOUND: Fully enclosed 50x50 tactical courtyard with perimeter walls,
 *    shipping container cover, and central pillar structure.
 * 2. MAP 2 — SPLIT: Two platforms with connecting catwalk bridges and central void gap.
 */

import * as THREE from 'three';
import type { Collidable } from '../systems/physics';

export interface ArenaDefinition {
  id: string;
  name: string;
  subtitle: string;
  skyColor: number;
  fogColor: number;
  fogNear: number;
  fogFar: number;
  spawnPoints: [THREE.Vector3, THREE.Vector3];
  frictionMultiplier?: number;
  build(scene: THREE.Scene, collidables: Collidable[]): void;
  update?(dt: number, scene: THREE.Scene, collidables: Collidable[]): void;
  reset?(): void;
  dispose?(): void;
}

// ── Daylight Lighting Setup ──────────────────────────────────────────────────

function setupDaylight(scene: THREE.Scene, skyColor = 0x87ceeb) {
  try {
    scene.background = new THREE.Color(skyColor);
    scene.fog = new THREE.Fog(skyColor, 60, 200);

    const ambient = new THREE.AmbientLight(0xdbeafe, 0.75);
    scene.add(ambient);

    const sun = new THREE.DirectionalLight(0xfffbeb, 1.4);
    sun.position.set(18, 36, 14);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 1024;
    sun.shadow.mapSize.height = 1024;
    sun.shadow.camera.near = 0.5;
    sun.shadow.camera.far = 120;
    sun.shadow.camera.left = -30;
    sun.shadow.camera.right = 30;
    sun.shadow.camera.top = 30;
    sun.shadow.camera.bottom = -30;
    sun.shadow.bias = -0.0004;
    scene.add(sun);
  } catch (err) {
    console.error('[MapManager] Error setting up daylight lighting, applying fallback lights:', err);
    const amb = new THREE.AmbientLight(0xffffff, 1.0);
    scene.add(amb);
    const dir = new THREE.DirectionalLight(0xffffff, 1.0);
    dir.position.set(10, 20, 10);
    scene.add(dir);
  }
}

// ── Procedural Textures ──────────────────────────────────────────────────────

// ── Texture Cache ────────────────────────────────────────────────────────────
const _textureCache = new Map<string, THREE.CanvasTexture>();

export function createGridTexture(colorHex: string): THREE.CanvasTexture {
  if (_textureCache.has(colorHex)) {
    return _textureCache.get(colorHex)!;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = colorHex;
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;

  const step = 32;
  for (let i = 0; i <= 256; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 256);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(256, i);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  _textureCache.set(colorHex, texture);
  return texture;
}

function createConcreteGridTexture(size = 256): THREE.CanvasTexture {
  const cacheKey = `concrete_${size}`;
  if (_textureCache.has(cacheKey)) {
    return _textureCache.get(cacheKey)!;
  }
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#d4d8dd';
  ctx.fillRect(0, 0, size, size);

  const imgData = ctx.getImageData(0, 0, size, size);
  const data = imgData.data;
  for (let i = 0; i < data.length; i += 4) {
    const noise = (Math.random() - 0.5) * 12;
    data[i]     = Math.min(255, Math.max(0, data[i] + noise));
    data[i + 1] = Math.min(255, Math.max(0, data[i + 1] + noise));
    data[i + 2] = Math.min(255, Math.max(0, data[i + 2] + noise));
  }
  ctx.putImageData(imgData, 0, 0);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 1.5;
  const step = 32;
  for (let i = 0; i <= size; i += step) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  _textureCache.set(cacheKey, texture);
  return texture;
}

function createAsphaltTexture(size = 256): THREE.CanvasTexture {
  const cacheKey = `asphalt_${size}`;
  if (_textureCache.has(cacheKey)) {
    return _textureCache.get(cacheKey)!;
  }
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#3d3d3d';
  ctx.fillRect(0, 0, size, size);

  const imgData = ctx.getImageData(0, 0, size, size);
  const data = imgData.data;
  for (let i = 0; i < data.length; i += 4) {
    const noise = (Math.random() - 0.5) * 18;
    data[i]     = Math.min(255, Math.max(0, data[i] + noise));
    data[i + 1] = Math.min(255, Math.max(0, data[i + 1] + noise));
    data[i + 2] = Math.min(255, Math.max(0, data[i + 2] + noise));
  }
  ctx.putImageData(imgData, 0, 0);

  ctx.strokeStyle = '#ffffff40';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(size/2, size * 0.3); ctx.lineTo(size/2, size * 0.7); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(size * 0.3, size/2); ctx.lineTo(size * 0.7, size/2); ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  _textureCache.set(cacheKey, texture);
  return texture;
}

function createHazardStripeTexture(size = 128): THREE.CanvasTexture {
  const cacheKey = `hazard_${size}`;
  if (_textureCache.has(cacheKey)) {
    return _textureCache.get(cacheKey)!;
  }
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = '#0f172a';
  const stripeW = 16;
  for (let x = -size; x < size * 2; x += stripeW * 2) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + stripeW, 0);
    ctx.lineTo(x + stripeW - size, size);
    ctx.lineTo(x - size, size);
    ctx.closePath();
    ctx.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  _textureCache.set(cacheKey, texture);
  return texture;
}

function createWallTexture(size = 256): THREE.CanvasTexture {
  const cacheKey = `wall_${size}`;
  if (_textureCache.has(cacheKey)) {
    return _textureCache.get(cacheKey)!;
  }
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#505860';
  ctx.fillRect(0, 0, size, size);

  const imgData = ctx.getImageData(0, 0, size, size);
  const data = imgData.data;
  for (let i = 0; i < data.length; i += 4) {
    const noise = (Math.random() - 0.5) * 14;
    data[i]     = Math.min(255, Math.max(0, data[i] + noise));
    data[i + 1] = Math.min(255, Math.max(0, data[i + 1] + noise));
    data[i + 2] = Math.min(255, Math.max(0, data[i + 2] + noise));
  }
  ctx.putImageData(imgData, 0, 0);

  ctx.strokeStyle = '#3a4048';
  ctx.lineWidth = 2;
  for (let y = 0; y <= size; y += 32) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(size, y); ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  _textureCache.set(cacheKey, texture);
  return texture;
}

import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// ── Mesh Creation & Merging Helpers ──────────────────────────────────────────

function addBox(
  scene: THREE.Scene,
  collidables: Collidable[],
  w: number, h: number, d: number,
  x: number, y: number, z: number,
  color: number,
  options?: { metalness?: number; roughness?: number; emissive?: number; map?: THREE.Texture; opacity?: number }
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  const matOpts: THREE.MeshStandardMaterialParameters = {
    color,
    metalness: options?.metalness ?? 0.1,
    roughness: options?.roughness ?? 0.8,
    emissive: options?.emissive ?? 0x000000,
  };
  if (options?.map) matOpts.map = options.map;
  if (options?.opacity !== undefined && options.opacity < 1.0) {
    matOpts.transparent = true;
    matOpts.opacity = options.opacity;
  }
  const mat = new THREE.MeshStandardMaterial(matOpts);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  mesh.receiveShadow = true;
  mesh.castShadow = false; // Static map geometry NEVER casts shadows (shadows reserved for dynamic players/knives only)
  mesh.userData['collidable'] = true;
  mesh.frustumCulled = true;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  scene.add(mesh);
  collidables.push({ mesh, isStatic: true });
  return mesh;
}

function createMergedBoxMesh(
  boxes: Array<{ w: number; h: number; d: number; x: number; y: number; z: number }>,
  material: THREE.Material,
  scene: THREE.Scene,
  collidables: Collidable[],
  options?: { receiveShadow?: boolean; castShadow?: boolean; collidable?: boolean }
): THREE.Mesh | null {
  if (boxes.length === 0) return null;

  try {
    const geos: THREE.BufferGeometry[] = [];
    for (const b of boxes) {
      const geo = new THREE.BoxGeometry(b.w, b.h, b.d);
      geo.translate(b.x, b.y, b.z);
      geos.push(geo);

      // Register individual collidable for exact AABB collision calculation
      if (options?.collidable !== false) {
        const dummyMesh = new THREE.Mesh(new THREE.BoxGeometry(b.w, b.h, b.d));
        dummyMesh.position.set(b.x, b.y, b.z);
        dummyMesh.updateMatrixWorld(true);
        dummyMesh.userData['collidable'] = true;
        dummyMesh.castShadow = false;
        dummyMesh.receiveShadow = false;
        dummyMesh.frustumCulled = true;
        dummyMesh.matrixAutoUpdate = false;
        dummyMesh.updateMatrix();
        collidables.push({ mesh: dummyMesh, isStatic: true });
      }
    }

    const mergedGeo = BufferGeometryUtils.mergeGeometries(geos, false);
    geos.forEach(g => g.dispose());

    if (!mergedGeo) throw new Error('BufferGeometryUtils.mergeGeometries returned null');

    const mergedMesh = new THREE.Mesh(mergedGeo, material);
    mergedMesh.receiveShadow = options?.receiveShadow ?? true;
    mergedMesh.castShadow = false; // Strictly disabled for map meshes to eliminate shadow stutter
    mergedMesh.userData['collidable'] = options?.collidable !== false;
    mergedMesh.frustumCulled = true;
    mergedMesh.matrixAutoUpdate = false;
    mergedMesh.updateMatrix();
    scene.add(mergedMesh);
    return mergedMesh;
  } catch (err) {
    console.error('[MapManager] Geometry merging failed, falling back to individual meshes:', err);
    // Robust fallback: Render individual unmerged BoxGeometries
    for (const b of boxes) {
      const geo = new THREE.BoxGeometry(b.w, b.h, b.d);
      const mesh = new THREE.Mesh(geo, material);
      mesh.position.set(b.x, b.y, b.z);
      mesh.receiveShadow = options?.receiveShadow ?? true;
      mesh.castShadow = false;
      mesh.userData['collidable'] = options?.collidable !== false;
      mesh.frustumCulled = true;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      scene.add(mesh);
      if (options?.collidable !== false) {
        collidables.push({ mesh, isStatic: true });
      }
    }
    return null;
  }
}

// ── Backdrop Helpers ─────────────────────────────────────────────────────────

function addSkyboxBackdrop(scene: THREE.Scene) {
  try {
    // Distant city buildings silhouettes merged into a single draw call
    const buildingMat = new THREE.MeshStandardMaterial({
      color: 0x2c3e50,
      metalness: 0.3,
      roughness: 0.9,
      emissive: 0x0a0f14,
    });

    const buildingGeos: THREE.BufferGeometry[] = [];
    const buildingCount = 24;
    const radius = 80;
    for (let i = 0; i < buildingCount; i++) {
      const angle = (i / buildingCount) * Math.PI * 2;
      const bx = Math.cos(angle) * radius + ((i % 5) - 2) * 3;
      const bz = Math.sin(angle) * radius + (((i * 3) % 5) - 2) * 3;
      const bw = 3 + (i % 4) * 1.5;
      const bh = 8 + (i % 6) * 3.5;
      const bd = 3 + ((i * 2) % 4) * 1.5;

      const geo = new THREE.BoxGeometry(bw, bh, bd);
      geo.translate(bx, bh * 0.5, bz);
      buildingGeos.push(geo);
    }

    const mergedBuildings = BufferGeometryUtils.mergeGeometries(buildingGeos, false);
    buildingGeos.forEach(g => g.dispose());
    if (mergedBuildings) {
      const buildingsMesh = new THREE.Mesh(mergedBuildings, buildingMat);
      buildingsMesh.castShadow = false;
      buildingsMesh.receiveShadow = false;
      buildingsMesh.frustumCulled = true;
      buildingsMesh.matrixAutoUpdate = false;
      buildingsMesh.updateMatrix();
      scene.add(buildingsMesh);
    }
  } catch (e) {
    console.warn('[MapManager] Skyline backdrop skipped due to error:', e);
  }

  try {
    // Distant mountain range merged into a single draw call
    const mountainMat = new THREE.MeshStandardMaterial({
      color: 0x4a6741,
      metalness: 0.05,
      roughness: 0.95,
    });

    const mountainGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2 + (i % 3) * 0.1;
      const mx = Math.cos(angle) * 120;
      const mz = Math.sin(angle) * 120;
      const mh = 12 + (i % 5) * 3.5;
      const mw = 8 + (i % 4) * 3;

      const geo = new THREE.ConeGeometry(mw, mh, 5);
      geo.translate(mx, mh * 0.3, mz);
      mountainGeos.push(geo);
    }

    const mergedMountains = BufferGeometryUtils.mergeGeometries(mountainGeos, false);
    mountainGeos.forEach(g => g.dispose());
    if (mergedMountains) {
      const mountainsMesh = new THREE.Mesh(mergedMountains, mountainMat);
      mountainsMesh.castShadow = false;
      mountainsMesh.receiveShadow = false;
      mountainsMesh.frustumCulled = true;
      mountainsMesh.matrixAutoUpdate = false;
      mountainsMesh.updateMatrix();
      scene.add(mountainsMesh);
    }
  } catch (e) {
    console.warn('[MapManager] Mountain backdrop skipped due to error:', e);
  }
}

// ═════════════════════════════════════════════════════════════════════════════
// 1. MAP 1 — TACTICAL COMPOUND (Fully Enclosed 50x50 Arena - Highly Optimized)
// ═════════════════════════════════════════════════════════════════════════════

export const ClassicArena: ArenaDefinition = {
  id: 'compound',
  name: 'Compound',
  subtitle: 'PROCEDURAL PROTOTYPE ARENA — 40x40 GRID & TACTICAL COVER',
  skyColor: 0x87ceeb,
  fogColor: 0x87ceeb,
  fogNear: 50,
  fogFar: 180,
  spawnPoints: [
    new THREE.Vector3(-14, 0.05, 0),
    new THREE.Vector3( 14, 0.05, 0),
  ],

  build(scene, collidables) {
    setupDaylight(scene);
    addSkyboxBackdrop(scene);

    const arenaWidth = 40;
    const arenaDepth = 40;
    const wallHeight = 6;
    const wallThick = 1.2;

    // ── Floor: 40, 1, 40 at y: -0.5. Apply texture #e8ecf1, repeat 40, 40 ──
    const floorGeo = new THREE.BoxGeometry(40, 1, 40);
    const floorTex = createGridTexture('#e8ecf1');
    floorTex.repeat.set(40, 40);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      metalness: 0.1,
      roughness: 0.85,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.position.set(0, -0.5, 0);
    floorMesh.receiveShadow = true;
    floorMesh.castShadow = false;
    floorMesh.userData['collidable'] = true;
    floorMesh.frustumCulled = true;
    floorMesh.matrixAutoUpdate = false;
    floorMesh.updateMatrix();
    scene.add(floorMesh);
    collidables.push({ mesh: floorMesh, isStatic: true });

    // ── Blue Cover: 6 instances merged into 1 single draw-call mesh ───────────
    const blueTex = createGridTexture('#1e60d5');
    blueTex.repeat.set(4, 3);
    const blueMat = new THREE.MeshStandardMaterial({
      map: blueTex,
      metalness: 0.2,
      roughness: 0.7,
    });

    const blueConfigs = [
      { w: 4, h: 3, d: 3, x: -11, y: 1.5, z: -7 },
      { w: 4, h: 3, d: 3, x:  11, y: 1.5, z:  7 },
      { w: 3, h: 2.5, d: 4, x: -7, y: 1.25, z:  12 },
      { w: 3, h: 2.5, d: 4, x:  7, y: 1.25, z: -12 },
      { w: 2.5, h: 3, d: 5, x: -16.5, y: 1.5, z: 0 },
      { w: 2.5, h: 3, d: 5, x:  16.5, y: 1.5, z: 0 },
    ];
    createMergedBoxMesh(blueConfigs, blueMat, scene, collidables);

    // ── Red Cover: Stairs & Archways merged into 1 single draw-call mesh ──────
    const redTex = createGridTexture('#d92534');
    redTex.repeat.set(4, 3);
    const redMat = new THREE.MeshStandardMaterial({
      map: redTex,
      metalness: 0.25,
      roughness: 0.65,
    });

    const redConfigs = [
      // North Stairs
      { w: 5, h: 1, d: 2, x: 0, y: 0.5, z: -11 },
      { w: 5, h: 2, d: 2, x: 0, y: 1.0, z: -13 },
      { w: 5, h: 3, d: 3, x: 0, y: 1.5, z: -15.5 },
      // South Stairs
      { w: 5, h: 1, d: 2, x: 0, y: 0.5, z: 11 },
      { w: 5, h: 2, d: 2, x: 0, y: 1.0, z: 13 },
      { w: 5, h: 3, d: 3, x: 0, y: 1.5, z: 15.5 },
      // West Archway
      { w: 1.4, h: 4.5, d: 1.4, x: -5, y: 2.25, z: -3.5 },
      { w: 1.4, h: 4.5, d: 1.4, x: -5, y: 2.25, z:  3.5 },
      { w: 1.8, h: 1.2, d: 8.4, x: -5, y: 4.6,  z:  0 },
      // East Archway
      { w: 1.4, h: 4.5, d: 1.4, x: 5, y: 2.25, z: -3.5 },
      { w: 1.4, h: 4.5, d: 1.4, x: 5, y: 2.25, z:  3.5 },
      { w: 1.8, h: 1.2, d: 8.4, x: 5, y: 4.6,  z:  0 },
    ];
    createMergedBoxMesh(redConfigs, redMat, scene, collidables);

    // ── Perimeter Boundary Walls merged into 1 single draw call ──────────────
    const wallTex = createGridTexture('#334155');
    wallTex.repeat.set(8, 2);
    const wallMat = new THREE.MeshStandardMaterial({
      map: wallTex,
      metalness: 0.4,
      roughness: 0.8,
    });

    const walls = [
      { w: arenaWidth + wallThick * 2, h: wallHeight, d: wallThick, x: 0, y: wallHeight * 0.5, z: -20 },
      { w: arenaWidth + wallThick * 2, h: wallHeight, d: wallThick, x: 0, y: wallHeight * 0.5, z:  20 },
      { w: wallThick, h: wallHeight, d: arenaDepth, x: -20, y: wallHeight * 0.5, z: 0 },
      { w: wallThick, h: wallHeight, d: arenaDepth, x:  20, y: wallHeight * 0.5, z: 0 },
    ];
    createMergedBoxMesh(walls, wallMat, scene, collidables);

    // ── Floodlight Towers at 4 corners (merged metal & lamp geometries) ───────
    const towerPillars: Array<{ w: number; h: number; d: number; x: number; y: number; z: number }> = [];
    const towerHeads: Array<{ w: number; h: number; d: number; x: number; y: number; z: number }> = [];
    const towerLamps: Array<{ w: number; h: number; d: number; x: number; y: number; z: number }> = [];

    for (const [fx, fz] of [[-18, -18], [18, -18], [-18, 18], [18, 18]]) {
      towerPillars.push({ w: 0.9, h: 11.0, d: 0.9, x: fx, y: 5.5, z: fz });
      towerHeads.push({ w: 2.6, h: 0.4, d: 0.8, x: fx, y: 10.8, z: fz });
      towerLamps.push({ w: 2.2, h: 0.5, d: 0.5, x: fx, y: 10.5, z: fz });
    }

    const towerMat1 = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.8, roughness: 0.2 });
    const towerMat2 = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.8, roughness: 0.2 });
    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfef08a,
      emissiveIntensity: 2.2,
    });

    createMergedBoxMesh(towerPillars, towerMat1, scene, collidables);
    createMergedBoxMesh(towerHeads, towerMat2, scene, collidables);
    createMergedBoxMesh(towerLamps, lampMat, scene, collidables, { collidable: false });
  },
};

// ═════════════════════════════════════════════════════════════════════════════
// 2. MAP 2 — SPLIT (Two Platforms with Connecting Bridges — Highly Optimized)
// ═════════════════════════════════════════════════════════════════════════════

export const SplitArena: ArenaDefinition = {
  id: 'split',
  name: 'Split',
  subtitle: 'TWO PLATFORMS — CONNECTING BRIDGES & VOID GAP',
  skyColor: 0x87ceeb,
  fogColor: 0x87ceeb,
  fogNear: 60,
  fogFar: 200,
  spawnPoints: [
    new THREE.Vector3(-9.0, 0.05, 0),
    new THREE.Vector3( 9.0, 0.05, 0),
  ],

  build(scene, collidables) {
    setupDaylight(scene);
    addSkyboxBackdrop(scene);

    const platformWidth = 11;
    const platformDepth = 18;
    const platformHeight = 1.2;
    const gapWidth = 5.5;

    const gridTex = createConcreteGridTexture(512);
    gridTex.repeat.set(3, 4.5);
    const platformMat = new THREE.MeshStandardMaterial({
      map: gridTex,
      metalness: 0.05,
      roughness: 0.85,
    });

    const leftX = -(platformWidth * 0.5 + gapWidth * 0.5);
    const rightX = (platformWidth * 0.5 + gapWidth * 0.5);

    // ── Merged Platforms ───────────────────────────────────────────────────
    createMergedBoxMesh([
      { w: platformWidth, h: platformHeight, d: platformDepth, x: leftX, y: -platformHeight * 0.5, z: 0 },
      { w: platformWidth, h: platformHeight, d: platformDepth, x: rightX, y: -platformHeight * 0.5, z: 0 },
    ], platformMat, scene, collidables);

    // ── Connecting Catwalk Bridges across Center Gap (Merged Decks & Rails) ─
    const bridgeW = gapWidth + 0.6; // 6.1 units across gap
    const bridgeD = 2.8;            // 2.8 units deep catwalk
    const bridgeH = 0.3;
    const metalTex = createGridTexture('#1e293b');
    metalTex.repeat.set(2, 1);
    const bridgeMat = new THREE.MeshStandardMaterial({
      map: metalTex,
      metalness: 0.6,
      roughness: 0.3,
    });
    const railMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      metalness: 0.5,
      roughness: 0.4,
    });

    const bridgeDecks = [
      { w: bridgeW, h: bridgeH, d: bridgeD, x: 0, y: -bridgeH * 0.5, z: -5.0 },
      { w: bridgeW, h: bridgeH, d: bridgeD, x: 0, y: -bridgeH * 0.5, z:  5.0 },
    ];
    createMergedBoxMesh(bridgeDecks, bridgeMat, scene, collidables);

    const bridgeRails = [
      { w: bridgeW, h: 0.4, d: 0.15, x: 0, y: 0.2, z: -5.0 - bridgeD * 0.5 + 0.08 },
      { w: bridgeW, h: 0.4, d: 0.15, x: 0, y: 0.2, z: -5.0 + bridgeD * 0.5 - 0.08 },
      { w: bridgeW, h: 0.4, d: 0.15, x: 0, y: 0.2, z:  5.0 - bridgeD * 0.5 + 0.08 },
      { w: bridgeW, h: 0.4, d: 0.15, x: 0, y: 0.2, z:  5.0 + bridgeD * 0.5 - 0.08 },
    ];
    createMergedBoxMesh(bridgeRails, railMat, scene, collidables);

    // ── Hazard Warning Stripes along Platform Edges ────────────────────────
    const hazardTex = createHazardStripeTexture(256);
    hazardTex.repeat.set(1, 8);
    const hazardMat = new THREE.MeshStandardMaterial({
      map: hazardTex,
      roughness: 0.5,
    });
    createMergedBoxMesh([
      { w: 0.55, h: 0.04, d: platformDepth, x: -gapWidth * 0.5 - 0.28, y: 0.02, z: 0 },
      { w: 0.55, h: 0.04, d: platformDepth, x:  gapWidth * 0.5 + 0.28, y: 0.02, z: 0 },
    ], hazardMat, scene, collidables, { collidable: false });

    // ── Tactical Cover (Merged White Base & Red Caps) ──────────────────────
    const coverWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 });
    const coverRedMat = new THREE.MeshStandardMaterial({ color: 0xef4444, metalness: 0.5, roughness: 0.3 });
    const coverLowMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.6 });

    const pillarBases: Array<{ w: number; h: number; d: number; x: number; y: number; z: number }> = [];
    const pillarCaps: Array<{ w: number; h: number; d: number; x: number; y: number; z: number }> = [];
    for (const [x, z] of [
      [leftX - 2.5, -5.0], [leftX - 2.5, 5.0],
      [rightX + 2.5, -5.0], [rightX + 2.5, 5.0],
    ]) {
      pillarBases.push({ w: 1.2, h: 3.2, d: 1.2, x, y: 1.6, z });
      pillarCaps.push({ w: 1.25, h: 0.2, d: 1.25, x, y: 3.1, z });
    }
    createMergedBoxMesh(pillarBases, coverWhiteMat, scene, collidables);
    createMergedBoxMesh(pillarCaps, coverRedMat, scene, collidables);

    createMergedBoxMesh([
      { w: 0.8, h: 1.2, d: 5.0, x: leftX + 3.2, y: 0.6, z: 0 },
      { w: 0.8, h: 1.2, d: 5.0, x: rightX - 3.2, y: 0.6, z: 0 },
    ], coverLowMat, scene, collidables);

    // ── Perimeter Walls (Merged 1 Draw Call — Completely Enclosed & Flushed) ─
    const wallThick = 1.2;
    const wallH = 8.0;
    const wallY = 2.8; // Extends from y = -1.2 (bottom of platform) to y = 6.8 (top)
    const totalArenaW = platformWidth * 2 + gapWidth; // 27.5 units wide
    const totalArenaD = platformDepth;                 // 18.0 units deep

    const wallTex = createWallTexture(256);
    wallTex.repeat.set(8, 2);
    const wallMat = new THREE.MeshStandardMaterial({
      map: wallTex,
      color: 0x5a6270,
      metalness: 0.2,
      roughness: 0.85,
    });

    createMergedBoxMesh([
      // North Wall (Spans full width + corner overlaps, sits flush at z = -9.0)
      {
        w: totalArenaW + wallThick * 2,
        h: wallH,
        d: wallThick,
        x: 0,
        y: wallY,
        z: -(totalArenaD * 0.5 + wallThick * 0.5),
      },
      // South Wall (Spans full width + corner overlaps, sits flush at z = +9.0)
      {
        w: totalArenaW + wallThick * 2,
        h: wallH,
        d: wallThick,
        x: 0,
        y: wallY,
        z: totalArenaD * 0.5 + wallThick * 0.5,
      },
      // West Wall (Sits flush at x = -13.75, spans full depth + corner overlaps)
      {
        w: wallThick,
        h: wallH,
        d: totalArenaD + wallThick * 2,
        x: -(totalArenaW * 0.5 + wallThick * 0.5),
        y: wallY,
        z: 0,
      },
      // East Wall (Sits flush at x = +13.75, spans full depth + corner overlaps)
      {
        w: wallThick,
        h: wallH,
        d: totalArenaD + wallThick * 2,
        x: totalArenaW * 0.5 + wallThick * 0.5,
        y: wallY,
        z: 0,
      },
    ], wallMat, scene, collidables);
  },
};

// ═════════════════════════════════════════════════════════════════════════════
// 3. MAP MANAGER & SELECTION (COMPOUND, SPLIT)
// ═════════════════════════════════════════════════════════════════════════════

export const ALL_ARENAS: ArenaDefinition[] = [
  ClassicArena,
  SplitArena,
];

export class MapManager {
  private _arenas: ArenaDefinition[] = ALL_ARENAS;
  private _currentArena: ArenaDefinition = ClassicArena;

  get arenas(): ArenaDefinition[] {
    return this._arenas;
  }

  get currentArena(): ArenaDefinition {
    return this._currentArena;
  }

  getRandomArena(): ArenaDefinition {
    const idx = Math.floor(Math.random() * this._arenas.length);
    return this._arenas[idx];
  }

  getArenaById(id: string): ArenaDefinition {
    if (id === 'split') return SplitArena;
    return ClassicArena;
  }

  selectArena(idOrRandom?: string): ArenaDefinition {
    if (!idOrRandom || idOrRandom === 'random' || idOrRandom === 'compound' || idOrRandom === 'classic') {
      this._currentArena = ClassicArena;
    } else {
      this._currentArena = this.getArenaById(idOrRandom);
    }
    return this._currentArena;
  }
}
