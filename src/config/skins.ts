import * as THREE from 'three';
import { CombatKnife } from '../entities/CombatKnife';

/**
 * SKIN MATERIAL DICTIONARY
 * Centralized Three.js material definitions for all CS:GO style combat knife finishes.
 */
export const SkinRegistry: Record<string, THREE.MeshStandardMaterial> = {
  "Default": new THREE.MeshStandardMaterial({ color: 0xcccccc, emissive: 0x222222, emissiveIntensity: 0.4, metalness: 0.8, roughness: 0.2 }),
  "Crimson Edge": new THREE.MeshStandardMaterial({ color: 0x8b0000, emissive: 0xff1133, emissiveIntensity: 1.3, metalness: 0.85, roughness: 0.15 }),
  "Arctic Frost": new THREE.MeshStandardMaterial({ color: 0x00bfff, emissive: 0x00aaff, emissiveIntensity: 1.5, metalness: 0.9, roughness: 0.1 }),
  "Spark": new THREE.MeshStandardMaterial({ color: 0xffd700, emissive: 0xffaa00, emissiveIntensity: 1.5, metalness: 1.0, roughness: 0.1 }),
  "Crimson Mist": new THREE.MeshStandardMaterial({ color: 0xff3333, emissive: 0xff2244, emissiveIntensity: 1.2, metalness: 0.6, roughness: 0.4 }),
  "Obsidian Shard": new THREE.MeshStandardMaterial({ color: 0x1f1035, emissive: 0x8a2be2, emissiveIntensity: 1.4, metalness: 0.9, roughness: 0.1 }),
  "Solar Flare": new THREE.MeshStandardMaterial({ color: 0xff6600, emissive: 0xff4500, emissiveIntensity: 1.8, metalness: 0.95, roughness: 0.1 }),

  // Aliases for compatibility with cosmetic IDs & inventory
  "Standard Issue": new THREE.MeshStandardMaterial({ color: 0xcccccc, emissive: 0x222222, emissiveIntensity: 0.4, metalness: 0.8, roughness: 0.2 }),
  "default_blade": new THREE.MeshStandardMaterial({ color: 0xcccccc, emissive: 0x222222, emissiveIntensity: 0.4, metalness: 0.8, roughness: 0.2 }),
  "crimson_edge": new THREE.MeshStandardMaterial({ color: 0x8b0000, emissive: 0xff1133, emissiveIntensity: 1.3, metalness: 0.85, roughness: 0.15 }),
  "arctic_frost": new THREE.MeshStandardMaterial({ color: 0x00bfff, emissive: 0x00aaff, emissiveIntensity: 1.5, metalness: 0.9, roughness: 0.1 }),
  "obsidian_shard": new THREE.MeshStandardMaterial({ color: 0x1f1035, emissive: 0x8a2be2, emissiveIntensity: 1.4, metalness: 0.9, roughness: 0.1 }),
  "solar_flare": new THREE.MeshStandardMaterial({ color: 0xff6600, emissive: 0xff4500, emissiveIntensity: 1.8, metalness: 0.95, roughness: 0.1 }),
};

/**
 * EFFECT REGISTRY (Formerly TrailRegistry)
 * Maps knife effect / trail names to distinct hex colors for WebGL Additive Particle Trails.
 */
export const EffectRegistry: Record<string, number> = {
  "None": 0x00e5ff,
  "no_trail": 0x00e5ff,
  "no_effect": 0x00e5ff,
  "Spark": 0xffee58,
  "trail_spark": 0xffee58,
  "effect_spark": 0xffee58,
  "Crimson Mist": 0xe53935,
  "trail_blood": 0xe53935,
  "effect_blood": 0xe53935,
  "Neon Streak": 0x00e5ff,
  "trail_neon": 0x00e5ff,
  "effect_neon": 0x00e5ff,
  "Void": 0x8a2be2,
  "trail_void": 0x8a2be2,
  "effect_void": 0x8a2be2,
  "Solar": 0xff6600,
  "Arctic": 0x00aaff,
  "Frost": 0x00bfff,
};

// Backwards compatibility alias
export const TrailRegistry = EffectRegistry;

export function getEffectColor(effectName?: string): number {
  if (!effectName || effectName === 'None' || effectName === 'no_trail' || effectName === 'no_effect') return 0x00e5ff;
  return EffectRegistry[effectName] ?? 0x00e5ff;
}

export function getTrailColor(trailName?: string): number {
  return getEffectColor(trailName);
}

export function getSkinMaterial(skinName?: string): THREE.MeshStandardMaterial {
  if (!skinName) return SkinRegistry["Default"];
  return SkinRegistry[skinName] || SkinRegistry["Default"];
}

export function getEquippedSkin(): string {
  try {
    return localStorage.getItem('equippedKnife') || 'Default';
  } catch (_) {
    return 'Default';
  }
}

export function getEquippedEffect(): string {
  try {
    return localStorage.getItem('equippedEffect') || localStorage.getItem('equippedTrail') || 'None';
  } catch (_) {
    return 'None';
  }
}

// Active viewmodel / player reference for live material updates
let activeViewmodelGroup: THREE.Group | null = null;
let activeLocalPlayer: any = null;

export function registerViewmodelGroup(group: THREE.Group) {
  activeViewmodelGroup = group;
  applySkinToViewmodel(group);
}

export function registerLocalPlayer(player: any) {
  activeLocalPlayer = player;
  const equipped = getEquippedSkin();
  equipSkin(equipped);
}

/**
 * Strictly traverses the viewmodelGroup and applies the saved or specified skin material to the blade mesh.
 */
export function applySkinToViewmodel(viewmodelGroup: THREE.Group, skinName?: string) {
  const chosenSkin = skinName || getEquippedSkin();
  const mat = getSkinMaterial(chosenSkin);

  viewmodelGroup.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      if (child.name === 'blade' || child.userData?.['isBlade'] || (child.parent as any)?.bladeMesh === child) {
        child.material = mat;
      }
    }
  });

  const knife = viewmodelGroup.children.find((c): c is CombatKnife => c instanceof CombatKnife);
  if (knife && knife.bladeMesh) {
    knife.bladeMesh.material = mat;
  }
}

/**
 * Equips a knife skin by name, updates localStorage, and hot-swaps the viewmodel blade material.
 */
export function equipSkin(skinName: string) {
  try {
    localStorage.setItem('equippedKnife', skinName);
  } catch (_) {}

  const mat = getSkinMaterial(skinName);

  if (activeViewmodelGroup) {
    applySkinToViewmodel(activeViewmodelGroup, skinName);
  }

  if (activeLocalPlayer && activeLocalPlayer.handKnife instanceof CombatKnife) {
    activeLocalPlayer.handKnife.bladeMesh.material = mat;
  }

  window.dispatchEvent(new CustomEvent('knife_skin_equipped', { detail: { skin: skinName } }));
}

/**
 * Equips a knife effect by name, updates localStorage (both equippedEffect & equippedTrail for compatibility).
 */
export function equipEffect(effectName: string) {
  try {
    localStorage.setItem('equippedEffect', effectName);
    localStorage.setItem('equippedTrail', effectName);
  } catch (_) {}

  window.dispatchEvent(new CustomEvent('knife_effect_equipped', { detail: { effect: effectName } }));
}

// Make globally accessible
if (typeof window !== 'undefined') {
  (window as any).equipSkin = equipSkin;
  (window as any).equipEffect = equipEffect;
  (window as any).SkinRegistry = SkinRegistry;
  (window as any).EffectRegistry = EffectRegistry;
}
