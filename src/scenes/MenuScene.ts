import type { SaveSystem } from '../systems/save';
import type { AudioSystem } from '../systems/audio';

/**
 * MenuScene — wraps the Three.js renderer for a simple animated background
 * shown behind the MenuOverlay DOM layer. Uses a rotating star-field effect.
 */

import * as THREE from 'three';

export class MenuScene {
  private _scene: THREE.Scene;
  private _camera: THREE.PerspectiveCamera;
  private _renderer: THREE.WebGLRenderer;
  private _stars: THREE.Points;
  private _elapsed = 0;
  private _knifeMeshes: THREE.Group[] = [];

  constructor(renderer: THREE.WebGLRenderer) {
    this._renderer = renderer;
    this._scene = new THREE.Scene();
    this._scene.background = new THREE.Color(0x0a0a12);
    this._scene.fog = new THREE.FogExp2(0x0a0a12, 0.04);

    const { width, height } = renderer.domElement;
    this._camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 300);
    this._camera.position.set(0, 2, 12);
    this._camera.lookAt(0, 0, 0);

    this._stars = this._buildStars();
    this._scene.add(this._stars);

    this._buildFloatingKnives();
    this._buildLights();
  }

  private _buildStars(): THREE.Points {
    const count = 1200;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3    ] = (Math.random() - 0.5) * 200;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 200;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 200;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.3, sizeAttenuation: true });
    return new THREE.Points(geo, mat);
  }

  private _buildFloatingKnives() {
    const count = 12;
    for (let i = 0; i < count; i++) {
      const group = new THREE.Group();

      const bladeGeo = new THREE.BoxGeometry(0.08, 0.08, 0.9);
      const bladeMat = new THREE.MeshStandardMaterial({ color: 0xccddff, metalness: 0.95, roughness: 0.1 });
      const blade = new THREE.Mesh(bladeGeo, bladeMat);

      const handleGeo = new THREE.BoxGeometry(0.1, 0.1, 0.35);
      const handleMat = new THREE.MeshLambertMaterial({ color: 0x3e2723 });
      const handle = new THREE.Mesh(handleGeo, handleMat);
      handle.position.z = 0.62;

      group.add(blade, handle);
      group.position.set(
        (Math.random() - 0.5) * 16,
        (Math.random() - 0.5) * 6,
        (Math.random() - 0.5) * 8 - 4
      );
      group.rotation.set(
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2
      );
      group.userData['speed'] = 0.3 + Math.random() * 0.6;
      group.userData['floatPhase'] = Math.random() * Math.PI * 2;

      this._scene.add(group);
      this._knifeMeshes.push(group);
    }
  }

  private _buildLights() {
    const ambient = new THREE.AmbientLight(0x202040, 1.5);
    this._scene.add(ambient);

    const red = new THREE.PointLight(0xff2244, 3, 20);
    red.position.set(-5, 3, 5);
    this._scene.add(red);

    const blue = new THREE.PointLight(0x2244ff, 3, 20);
    blue.position.set(5, 3, 5);
    this._scene.add(blue);
  }

  update(dt: number) {
    this._elapsed += dt;
    this._stars.rotation.y += dt * 0.01;

    for (const knife of this._knifeMeshes) {
      const speed = knife.userData['speed'] as number;
      const phase = knife.userData['floatPhase'] as number;
      knife.rotation.x += dt * speed * 0.8;
      knife.rotation.y += dt * speed * 1.2;
      knife.position.y += Math.sin(this._elapsed * 0.5 + phase) * dt * 0.3;
      // Keep roughly in bounds
      if (knife.position.y > 6)  knife.position.y -= 0.1;
      if (knife.position.y < -6) knife.position.y += 0.1;
    }

    // Gentle camera orbit
    this._camera.position.x = Math.sin(this._elapsed * 0.08) * 3;
    this._camera.position.y = 2 + Math.sin(this._elapsed * 0.05) * 1;
    this._camera.lookAt(0, 0, 0);
  }

  render() {
    this._renderer.render(this._scene, this._camera);
  }

  onResize(w: number, h: number) {
    this._camera.aspect = w / h;
    this._camera.updateProjectionMatrix();
  }

  dispose() {
    // Cleanup if switching scenes
  }
}
