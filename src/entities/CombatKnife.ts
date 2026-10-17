import * as THREE from 'three';
import { SkinRegistry, getSkinMaterial } from '../config/skins';

/**
 * CombatKnife — CS:GO style multi-mesh tactical combat knife.
 * Built with modular Handle, Crossguard, and Point-tapered Blade components.
 */
export class CombatKnife extends THREE.Group {
  readonly handleMesh: THREE.Mesh;
  readonly crossguardMesh: THREE.Mesh;
  bladeMesh: THREE.Mesh;

  constructor(materialOrSkinName?: THREE.Material | string) {
    super();

    // 1. Handle Mesh: CylinderGeometry(0.04, 0.03, 0.3, 12), MeshStandardMaterial({ color: 0x111111, roughness: 0.9 }) positioned at y: -0.15
    const handleGeo = new THREE.CylinderGeometry(0.04, 0.03, 0.3, 12);
    const handleMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 });
    this.handleMesh = new THREE.Mesh(handleGeo, handleMat);
    this.handleMesh.position.set(0, -0.15, 0);
    this.handleMesh.castShadow = true;
    this.handleMesh.receiveShadow = true;
    this.add(this.handleMesh);

    // 2. Crossguard Mesh: BoxGeometry(0.12, 0.02, 0.06), MeshStandardMaterial({ color: 0x050505, roughness: 0.8 }) positioned at y: 0
    const guardGeo = new THREE.BoxGeometry(0.12, 0.02, 0.06);
    const guardMat = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.8 });
    this.crossguardMesh = new THREE.Mesh(guardGeo, guardMat);
    this.crossguardMesh.position.set(0, 0, 0);
    this.crossguardMesh.castShadow = true;
    this.crossguardMesh.receiveShadow = true;
    this.add(this.crossguardMesh);

    // 3. Blade Mesh: BoxGeometry(0.05, 0.4, 0.01), defaultBladeMaterial positioned at y: 0.2
    const bladeGeometry = new THREE.BoxGeometry(0.05, 0.4, 0.01);
    const pos = bladeGeometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y > 0.1) {
        // Move the top vertices (y > 0.1) inward on the X-axis to create a sharp combat point tip
        const factor = Math.max(0, (0.2 - y) / 0.1);
        pos.setX(i, pos.getX(i) * factor);
      }
    }
    pos.needsUpdate = true;
    bladeGeometry.computeVertexNormals();

    let defaultBladeMaterial: THREE.Material;
    if (materialOrSkinName instanceof THREE.Material) {
      defaultBladeMaterial = materialOrSkinName;
    } else if (typeof materialOrSkinName === 'string') {
      defaultBladeMaterial = getSkinMaterial(materialOrSkinName);
    } else {
      defaultBladeMaterial = SkinRegistry["Default"];
    }

    this.bladeMesh = new THREE.Mesh(bladeGeometry, defaultBladeMaterial);
    this.bladeMesh.position.set(0, 0.2, 0);
    this.bladeMesh.castShadow = true;
    this.bladeMesh.receiveShadow = true;
    this.add(this.bladeMesh);
  }

  setSkin(skinNameOrMaterial: string | THREE.Material) {
    if (skinNameOrMaterial instanceof THREE.Material) {
      this.bladeMesh.material = skinNameOrMaterial;
    } else {
      this.bladeMesh.material = getSkinMaterial(skinNameOrMaterial);
    }
  }
}
