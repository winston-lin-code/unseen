/**
 * Prop visuals with shared geometry and materials per kind. Each prop instance only allocates its
 * own Object3D/Mesh wrappers, so creating one per new prop id is cheap and nothing needs disposal
 * when a prop disappears. Origins sit at the prop's base (server props rest at y = 0).
 */
import * as THREE from 'three';
import type { PropState } from '../../shared/protocol';
import type { TextureLibrary } from './textures';

type Kind = PropState['kind'];

interface Part {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  position: [number, number, number];
  rotation?: [number, number, number];
}

export class PropVisuals {
  private templates = new Map<Kind, Part[]>();

  constructor(private readonly textures: TextureLibrary) {}

  private shared<T extends THREE.BufferGeometry | THREE.Material>(resource: T) {
    resource.userData.shared = true;
    return resource;
  }

  private template(kind: Kind): Part[] {
    const cached = this.templates.get(kind);
    if (cached) return cached;
    const parts: Part[] = [];
    const box = (w: number, h: number, d: number) => this.shared(new THREE.BoxGeometry(w, h, d));
    if (kind === 'chair') {
      const wood = this.shared(new THREE.MeshStandardMaterial({ color: 0x6b4430, roughness: 0.7, map: this.textures.surface('wood', 'manor'), bumpMap: this.textures.surface('wood', 'manor'), bumpScale: 0.6 }));
      const cushion = this.shared(new THREE.MeshStandardMaterial({ color: 0x5a2a2c, roughness: 0.95 }));
      const leg = box(0.07, 0.5, 0.07);
      parts.push({ geometry: box(0.82, 0.08, 0.82), material: wood, position: [0, 0.52, 0] });
      parts.push({ geometry: box(0.72, 0.06, 0.7), material: cushion, position: [0, 0.59, 0.02] });
      parts.push({ geometry: box(0.82, 0.72, 0.07), material: wood, position: [0, 0.94, -0.38], rotation: [-0.08, 0, 0] });
      for (const [x, z] of [[-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]]) {
        parts.push({ geometry: leg, material: wood, position: [x, 0.25, z] });
      }
    } else if (kind === 'crate') {
      const crate = this.shared(new THREE.MeshStandardMaterial({ color: 0xa78b62, roughness: 0.85, map: this.textures.crate(), bumpMap: this.textures.crate(), bumpScale: 1.2 }));
      parts.push({ geometry: box(1, 0.9, 1), material: crate, position: [0, 0.45, 0] });
    } else if (kind === 'case') {
      const shell = this.shared(new THREE.MeshStandardMaterial({ color: 0x2c343a, roughness: 0.42, metalness: 0.55, map: this.textures.surface('metal', 'facility') }));
      const trim = this.shared(new THREE.MeshStandardMaterial({ color: 0x8a9296, roughness: 0.35, metalness: 0.8 }));
      const label = this.shared(new THREE.MeshStandardMaterial({ color: 0xd8a23a, emissive: 0x6a4410, emissiveIntensity: 0.5, roughness: 0.6 }));
      parts.push({ geometry: box(1.4, 0.68, 0.8), material: shell, position: [0, 0.36, 0] });
      parts.push({ geometry: box(1.44, 0.05, 0.84), material: trim, position: [0, 0.5, 0] });
      parts.push({ geometry: box(0.42, 0.05, 0.08), material: trim, position: [0, 0.75, 0] });
      parts.push({ geometry: box(0.05, 0.08, 0.06), material: trim, position: [-0.19, 0.72, 0] });
      parts.push({ geometry: box(0.05, 0.08, 0.06), material: trim, position: [0.19, 0.72, 0] });
      parts.push({ geometry: box(0.34, 0.12, 0.01), material: label, position: [0.36, 0.3, 0.405] });
    } else if (kind === 'barrier') {
      const stripes = this.shared(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6, map: this.textures.hazard(), emissive: 0x2a2208, emissiveIntensity: 0.4 }));
      const frame = this.shared(new THREE.MeshStandardMaterial({ color: 0x3a3d3f, roughness: 0.55, metalness: 0.5 }));
      parts.push({ geometry: box(2, 0.28, 0.1), material: stripes, position: [0, 0.54, 0] });
      parts.push({ geometry: box(1.9, 0.08, 0.06), material: frame, position: [0, 0.22, 0] });
      for (const x of [-0.85, 0.85]) {
        parts.push({ geometry: box(0.07, 0.7, 0.07), material: frame, position: [x, 0.35, 0] });
        parts.push({ geometry: box(0.1, 0.05, 0.45), material: frame, position: [x, 0.025, 0] });
      }
    } else {
      const profile: THREE.Vector2[] = [
        new THREE.Vector2(0, 0), new THREE.Vector2(0.11, 0), new THREE.Vector2(0.12, 0.04), new THREE.Vector2(0.12, 0.38),
        new THREE.Vector2(0.1, 0.46), new THREE.Vector2(0.045, 0.53), new THREE.Vector2(0.04, 0.64), new THREE.Vector2(0.046, 0.66), new THREE.Vector2(0, 0.66),
      ];
      const glass = this.shared(new THREE.MeshStandardMaterial({ color: 0x3f8a6c, roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.82, emissive: 0x0f3324, emissiveIntensity: 0.6 }));
      const labelMat = this.shared(new THREE.MeshStandardMaterial({ color: 0xd8cfb4, roughness: 0.9 }));
      parts.push({ geometry: this.shared(new THREE.LatheGeometry(profile, 14)), material: glass, position: [0, 0, 0] });
      parts.push({ geometry: this.shared(new THREE.CylinderGeometry(0.123, 0.123, 0.14, 14, 1, true)), material: labelMat, position: [0, 0.2, 0] });
    }
    this.templates.set(kind, parts);
    return parts;
  }

  create(kind: Kind): THREE.Object3D {
    const group = new THREE.Group();
    for (const part of this.template(kind)) {
      const m = new THREE.Mesh(part.geometry, part.material);
      m.position.set(...part.position);
      if (part.rotation) m.rotation.set(...part.rotation);
      m.castShadow = true;
      m.receiveShadow = true;
      group.add(m);
    }
    group.userData.propKind = kind;
    return group;
  }
}
