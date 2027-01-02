import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PropVisuals } from '../src/visual/props';
import type { TextureLibrary } from '../src/visual/textures';
import { Kit } from '../src/visual/placeDressing';
import { clownMask, effigy, clockTrim } from '../src/visual/carvings';

function checkMesh(mesh: THREE.Mesh) {
  for (const key of ['position', 'normal', 'color']) {
    const attr = mesh.geometry.getAttribute(key);
    expect(attr.count).toBe(mesh.geometry.getAttribute('position').count);
    expect(attr.array.every(Number.isFinite)).toBe(true);
  }
  expect(mesh.geometry.index).toBeTruthy();
  return mesh.geometry.index!.count / 3;
}

describe('throwables', () => {
  const texture = new THREE.Texture();
  const models = new PropVisuals({ surface: () => texture, hazard: () => texture } as unknown as TextureLibrary);
  for (const kind of ['chair', 'crate', 'barrier', 'case', 'bottle'] as const) {
    it(`${kind} rests on the floor and reuses bounded mesh batches`, () => {
      const prop = models.create(kind), copy = models.create(kind);
      expect(prop.userData.propKind).toBe(kind);
      const bounds = new THREE.Box3().setFromObject(prop);
      expect(Math.abs(bounds.min.y)).toBeLessThan(.002);
      expect(bounds.max.y).toBeGreaterThan(.6);
      expect(prop.children.length).toBeLessThanOrEqual(3);
      let triangles = 0;
      prop.children.forEach((child, i) => {
        const mesh = child as THREE.Mesh, other = copy.children[i] as THREE.Mesh;
        expect(mesh).not.toBe(other);
        expect(mesh.geometry).toBe(other.geometry);
        expect(mesh.material).toBe(other.material);
        expect(mesh.geometry.userData.shared).toBe(true);
        expect((mesh.material as THREE.Material).userData.shared).toBe(true);
        triangles += checkMesh(mesh);
      });
      expect(triangles).toBeLessThan(3500);
    });
  }
});

describe('sculpted scenery', () => {
  for (const sculpt of [clownMask, effigy, clockTrim]) {
    it(`${sculpt.name} keeps baked shading through static merging`, () => {
      const kit = new Kit();
      sculpt(kit, 0);
      const group = kit.build('detail');
      expect(group.children).toHaveLength(1);
      const mesh = group.children[0] as THREE.Mesh;
      checkMesh(mesh);
      expect(new Set(mesh.geometry.getAttribute('color').array).size).toBeGreaterThan(100);
    });
  }
});
