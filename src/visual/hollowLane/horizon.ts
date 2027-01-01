/** What stands beyond the fences, out of reach: woods to hide the edge, and one shape on each horizon to steer by. */
import * as THREE from 'three';
import type { GrayboxMap } from '../../../shared/maps/types';
import { hash01 } from '../mapMood';
import { blend, LaneKit, type Surf } from './laneKit';
import { fir, woodsTree } from './trees';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const DARK: Surf = { rough: 1, vary: 0.08 };

export interface Wood { x: number; z: number; height: number }

/** Where the trees of the surrounding woods stand: [bare, bare, fir]. */
export function woods(map: GrayboxMap): Wood[][] {
  const { minX, maxX, minZ, maxZ } = map.bounds, kinds: Wood[][] = [[], [], []], r = (key: string) => hash01(`woods:${key}`);
  const plant = (x: number, z: number, i: number | string) => {
    // The road west stays open.
    if (x < minX && Math.abs(z) < 11) return;
    const t = r(`${i}:kind`), kind = t < 0.36 ? 0 : t < 0.68 ? 1 : 2;
    kinds[kind].push({ x, z, height: kind === 2 ? 7 + r(`${i}:h`) * 7 : 7.5 + r(`${i}:h`) * 5 });
  };
  for (let i = 0; i < 60; i++) { const x = minX - 4 + (i + r(`${i}:x`)) * (maxX - minX + 8) / 60; plant(x, minZ - 2.4 - r(`${i}:n`) * 12, i); }
  for (const s of [-1, 1]) for (let i = 0; i < 38; i++) { const z = minZ + (i + r(`${s}${i}:z`)) * (maxZ - minZ) / 38; plant((s < 0 ? minX : maxX) + s * (2.6 + r(`${s}${i}:o`) * 13), z, `${s}${i}`); }
  // South the ground falls away: the far bank is a long way off.
  for (let i = 0; i < 44; i++) plant(minX - 6 + (i + r(`s${i}:x`)) * (maxX - minX + 12) / 44, maxZ + 11 + r(`s${i}:o`) * 16, `s${i}`);
  return kinds;
}

export function plantWoods(group: THREE.Group, map: GrayboxMap, material: THREE.Material): void {
  const shapes = [(k: LaneKit) => woodsTree(k, 1 * 10), (k: LaneKit) => { for (let i = 0; i < 60; i++) k.rand(); woodsTree(k, 10); }, (k: LaneKit) => fir(k, 10)];
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = V(0, 1, 0);
  woods(map).forEach((list, kind) => {
    const kit = new LaneKit(); shapes[kind](kit);
    const tree = kit.build('woods', material);
    if (!tree || !list.length) return;
    const trees = new THREE.InstancedMesh(tree.geometry, material, list.length);
    list.forEach((w, i) => { const s = w.height / 10; trees.setMatrixAt(i, matrix.compose(V(w.x, -0.15, w.z), turn.setFromAxisAngle(up, hash01(`turn:${kind}:${i}`) * 6.28), V(s * 1.05, s, s * 1.05))); });
    trees.name = 'woods'; trees.computeBoundingSphere();
    group.add(trees);
  });
}

/** Undergrowth along the fences' far side, and the four landmarks. */
export function buildHorizon(k: LaneKit, map: GrayboxMap) {
  const { minX, maxX, minZ, maxZ } = map.bounds, scrub = () => k.pick([0x1e2618, 0x2a2a1a, 0x232c1e, 0x33281a]);
  k.at(0, 0, 0);
  for (let x = minX - 1; x < maxX + 1; x += 1.5) k.lump(k.between(1, 1.6), k.between(1.2, 2.3), k.between(0.7, 1.1), scrub(), x, 0.7, minZ - 1.7 - k.rand() * 0.9, DARK, 0.3);
  for (const s of [-1, 1]) for (let z = minZ; z < maxZ; z += 1.5) { if (s < 0 && Math.abs(z) < 9) continue; k.lump(k.between(0.8, 1.2), k.between(1.3, 2.6), k.between(1, 1.6), scrub(), (s < 0 ? minX : maxX) + s * (1.5 + k.rand() * 0.8), 0.7, z, DARK, 0.3); }
  for (let x = minX; x < maxX; x += 2.6) k.lump(k.between(1.2, 2.2), k.between(0.8, 1.5), 1.2, scrub(), x, -0.4, maxZ + 2.6 + k.rand() * 2, DARK, 0.3);

  // West, over the closed road: the water tower.
  k.at(-84, 0, -20); const steel = 0x39424c;
  for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2, b = (i + 1) / 6 * Math.PI * 2; k.limb(V(Math.cos(a) * 5.4, 0, Math.sin(a) * 5.4), V(Math.cos(a) * 3.8, 17, Math.sin(a) * 3.8), 0.24, 0.2, steel, DARK, 5); for (const [y0, y1] of [[1, 8.5], [8.5, 16]]) { const r = (y: number) => 5.4 - y * 0.094; k.limb(V(Math.cos(a) * r(y0), y0, Math.sin(a) * r(y0)), V(Math.cos(b) * r(y1), y1, Math.sin(b) * r(y1)), 0.07, 0.07, steel, DARK, 3); } }
  k.tube(0.6, 0.6, 17, steel, 0, 8.5, 0, 7, DARK); k.tube(5.2, 5.2, 5, 0x55606c, 0, 20, 0, 14, DARK); k.tube(5.2, 2.2, 1.8, 0x4a545e, 0, 16.6, 0, 14, DARK); k.tube(0.3, 5.5, 2.6, 0x39424c, 0, 23.8, 0, 14, DARK); k.tube(5.5, 5.5, 0.14, steel, 0, 17.5, 0, 14, DARK); k.lump(0.28, 0.28, 0.28, 0xff2a1c, 0, 25.5, 0, { glow: 2, lamp: 'mast', vary: 0 }, 0, 1);

  // North, behind the yards: a radio mast, three slow red lights.
  k.at(16, 0, -92); for (const [x, z] of [[-1, -0.6], [1, -0.6], [0, 1.1]]) k.limb(V(x * 1.4, 0, z * 1.4), V(x * 0.3, 40, z * 0.3), 0.14, 0.09, 0x39424c, DARK, 4);
  for (let i = 0; i < 18; i++) { const r = (y: number) => 1.4 - y * 0.0275, y = i * 2.2, s = i % 2 ? 1 : -1; k.limb(V(s * r(y), y, -0.6 * r(y)), V(-s * r(y + 2.2), y + 2.2, -0.6 * r(y + 2.2)), 0.05, 0.05, 0x39424c, DARK, 3); } for (const y of [14, 27, 40.4]) k.lump(0.3, 0.3, 0.3, 0xff2a1c, 0, y, 0, { glow: 2.2, lamp: 'mast', vary: 0 }, 0, 1);

  // East, past the dead end: a church with no light in it.
  k.at(86, 0, 14, -Math.PI / 2); const stone = 0x39404c; k.box(5, 15, 5, stone, 0, 7.5, 0, DARK); k.add(new THREE.ConeGeometry(3.5, 13, 4, 1).rotateY(Math.PI / 4), 0x262b36, 0, 21.5, 0, 0, 0, 0, DARK); k.box(0.18, 2.2, 0.18, 0x262b36, 0, 29, 0, DARK); k.box(1.2, 0.18, 0.18, 0x262b36, 0, 29.3, 0, DARK); k.slab([[-5, 0], [5, 0], [5, 7], [0, 12], [-5, 7]], 16, stone, 0, 0, -10, DARK); k.flat([[-0.7, 0], [0.7, 0], [0.7, 2], [0, 3], [-0.7, 2]], 0x0c0f16, 0, 10, 2.53, DARK);

  // South, over the ravine: one house on the far bank. Somebody left a light on. Or came home.
  k.at(-14, 0, 78, Math.PI); const wall = 0x242a34; k.lump(20, 5, 9, 0x141a16, 0, 0, 0, DARK, 0.1, 2); k.box(8, 7, 6, wall, 0, 7.5, 0, DARK); k.slab([[-4.6, 0], [4.6, 0], [0, 5]], 6.6, blend(wall, 0, 0.3), 0, 11, 0, DARK); k.box(3, 11, 3.4, wall, 5, 9.5, 0.6, DARK); k.add(new THREE.ConeGeometry(2.7, 5, 4, 1).rotateY(Math.PI / 4), blend(wall, 0, 0.3), 5, 17.4, 0.6, 0, 0, 0, DARK); k.box(0.9, 2.4, 0.9, wall, -2.6, 14.6, 0, DARK); k.box(0.9, 1.4, 0.06, 0xffb45a, 5, 13, 2.34, { glow: 1.1, lamp: 'mast', vary: 0 });
}
