/**
 * Where the Unseen's stolen voice is speaking from: a small dim ring that breathes with the voice. Drawn
 * through walls, for the Unseen alone (the caller passes nothing for anyone else).
 */
import * as THREE from 'three';
import type { Vec3 } from '../../shared/protocol';
import type { TextureLibrary } from './textures';

/** Mouth height. */
const HEIGHT = 1.5;

export class MimicMarker {
  readonly root = new THREE.Group();
  private readonly ring: THREE.Sprite;
  private readonly dot: THREE.Sprite;
  private shown = false;
  private fade = 0;
  private target = 0;
  private level = 0;

  constructor(textures: TextureLibrary) {
    const sprite = (map: THREE.Texture) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, color: 0xc4b3e4, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, fog: false }));
      s.renderOrder = 31;
      this.root.add(s);
      return s;
    };
    this.ring = sprite(textures.ring());
    this.dot = sprite(textures.glow());
    this.root.visible = false;
  }

  set(position: Vec3 | undefined, level = 0) {
    this.shown = !!position;
    this.target = position ? level : 0;
    if (position) this.root.position.set(position.x, position.y + HEIGHT, position.z);
  }

  update(dt: number) {
    if (!this.shown && this.fade <= 0) return;
    this.fade = Math.max(0, Math.min(1, this.fade + (this.shown ? dt * 8 : -dt * 3)));
    this.level += (this.target - this.level) * Math.min(1, dt * 14);
    this.root.visible = this.fade > 0;
    this.ring.scale.setScalar(0.4 + 0.3 * this.level);
    this.dot.scale.setScalar(0.22);
    this.ring.material.opacity = 0.28 * this.fade;
    this.dot.material.opacity = 0.2 * this.fade;
  }
}
