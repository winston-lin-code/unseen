/**
 * The building kit of Hollow Lane: coloured low-poly pieces that carry their own surface (roughness,
 * metal, glow) and their own movement in the wind, so a whole street of cars, houses and trees is one
 * material and one merged mesh. Faces are flat: that is the look.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash01 } from '../mapMood';

/** What a lamp belongs to. Each has its own brightness (see `laneLamps`), so it can fail by itself. */
export const LAMP = { steady: 0, truck: 1, bus: 2, no7: 3, no9: 4, no4: 5, pumpkins: 6, strings: 7, beacon: 8, car: 9, tv: 10, mast: 11 } as const;
export type LampName = keyof typeof LAMP;
export const LAMPS = Object.keys(LAMP).length;

export interface Surf {
  rough?: number; metal?: number;
  /** Shines by this much of its own colour. */
  glow?: number; lamp?: LampName;
  /** Metres it swings along x and z at most, and how fast. */
  sway?: readonly [x: number, z: number, speed?: number];
  /** Tone differs by up to this much from piece to piece. */
  vary?: number;
}
type Tint = number | ((x: number, y: number, z: number) => number);

const colour = new THREE.Color();
const euler = new THREE.Euler(), local = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1), spot = new THREE.Vector3(), quat = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

export class LaneKit {
  private readonly parts: THREE.BufferGeometry[] = [];
  private readonly frame = new THREE.Matrix4();
  private turn = 0;
  private n = 0;
  /** Repeatable chance, 0..1. */
  rand(): number { return hash01(`lane:${this.n++}`); }
  between(a: number, b: number): number { return a + (b - a) * this.rand(); }
  pick<T>(list: readonly T[]): T { return list[Math.floor(this.rand() * list.length) % list.length]; }

  /** Everything added next stands here, turned about the vertical (0 faces +z). */
  at(x: number, y: number, z: number, turn = 0, scale = 1): this {
    this.frame.compose(spot.set(x, y, z), quat.setFromAxisAngle(UP, turn), one.clone().multiplyScalar(scale));
    this.turn = turn;
    return this;
  }

  add(source: THREE.BufferGeometry, tint: Tint, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, surf: Surf = {}): void {
    const geometry = source.index ? source.toNonIndexed() : source;
    if (geometry !== source) source.dispose();
    geometry.deleteAttribute('uv');
    const at = geometry.getAttribute('position'), count = at.count;
    const colors = new Float32Array(count * 3), surface = new Float32Array(count * 4), sway = new Float32Array(count * 3);
    const tone = 1 + ((this.rand() - 0.5) * 2) * (surf.vary ?? 0.06);
    const swing = surf.sway, c = Math.cos(this.turn), s = Math.sin(this.turn);
    for (let i = 0; i < count; i++) {
      colour.setHex(typeof tint === 'number' ? tint : tint(at.getX(i), at.getY(i), at.getZ(i))).multiplyScalar(tone);
      colors.set([colour.r, colour.g, colour.b], i * 3);
      surface.set([surf.rough ?? 0.82, surf.metal ?? 0, surf.glow ?? 0, LAMP[surf.lamp ?? 'steady']], i * 4);
      if (swing) sway.set([swing[0] * c + swing[1] * s, swing[1] * c - swing[0] * s, (swing[2] ?? 1) * 10], i * 3);
    }
    geometry.applyMatrix4(local.makeRotationFromEuler(euler.set(rx, ry, rz)).setPosition(x, y, z)).applyMatrix4(this.frame);
    geometry.computeVertexNormals();
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('aSurface', new THREE.BufferAttribute(surface, 4));
    geometry.setAttribute('aSway', new THREE.BufferAttribute(sway, 3));
    this.parts.push(geometry);
  }

  box(w: number, h: number, d: number, tint: Tint, x: number, y: number, z: number, surf?: Surf, rx = 0, ry = 0, rz = 0) { this.add(new THREE.BoxGeometry(w, h, d), tint, x, y, z, rx, ry, rz, surf); }
  tube(top: number, bottom: number, h: number, tint: Tint, x: number, y: number, z: number, sides = 8, surf?: Surf, rx = 0, rz = 0) { this.add(new THREE.CylinderGeometry(top, bottom, h, sides), tint, x, y, z, rx, 0, rz, surf); }
  /** Lying along x or z. */
  bar(r: number, length: number, tint: Tint, x: number, y: number, z: number, axis: 'x' | 'z', sides = 6, surf?: Surf) { this.tube(r, r, length, tint, x, y, z, sides, surf, axis === 'z' ? Math.PI / 2 : 0, axis === 'x' ? Math.PI / 2 : 0); }
  /** Upright flat shape facing +z, drawn from its outline. */
  flat(points: ReadonlyArray<readonly [number, number]>, tint: Tint, x: number, y: number, z: number, surf?: Surf, ry = 0, rx = 0, rz = 0) { this.add(new THREE.ShapeGeometry(outline(points)), tint, x, y, z, rx, ry, rz, surf); }
  /** The same with thickness (centred on z). */
  slab(points: ReadonlyArray<readonly [number, number]>, depth: number, tint: Tint, x: number, y: number, z: number, surf?: Surf, ry = 0, rx = 0, rz = 0) {
    this.add(new THREE.ExtrudeGeometry(outline(points), { depth, bevelEnabled: false, curveSegments: 4 }).translate(0, 0, -depth / 2), tint, x, y, z, rx, ry, rz, surf);
  }
  /** From one point to another, tapering. */
  limb(a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, tint: Tint, surf?: Surf, sides = 5) {
    const way = b.clone().sub(a), length = way.length();
    if (length < 0.01) return;
    this.add(new THREE.CylinderGeometry(rb, ra, length, sides, 1, rb < 0.03).applyQuaternion(quat.clone().setFromUnitVectors(UP, way.divideScalar(length))), tint, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, 0, 0, 0, surf);
  }
  /** A lump: foliage, stone, a sack. `rough` 0..1 is how far it strays from an ellipsoid. */
  lump(rx: number, ry: number, rz: number, tint: Tint, x: number, y: number, z: number, surf?: Surf, rough = 0.18, detail = 1) {
    const geometry = new THREE.IcosahedronGeometry(1, detail), at = geometry.getAttribute('position'), seed = this.rand() * 99;
    for (let i = 0; i < at.count; i++) {
      const px = at.getX(i), py = at.getY(i), pz = at.getZ(i);
      // By place, not by vertex: the corners three faces share must stay one corner.
      const r = 1 + rough * 2 * (hash01(`${px.toFixed(2)},${py.toFixed(2)},${pz.toFixed(2)}:${seed}`) - 0.6);
      at.setXYZ(i, px * r * rx, py * r * ry, pz * r * rz);
    }
    this.add(geometry, tint, x, y, z, 0, 0, 0, surf);
  }
  /** A block with a broken surface that fills its footprint: hedge, bank of earth. */
  ragged(w: number, h: number, d: number, cell: number, stray: number, tint: Tint, x: number, y: number, z: number, surf?: Surf, round = 0.25) {
    const cells = (v: number) => Math.max(1, Math.round(v / cell)), seed = this.rand() * 99;
    const geometry = new THREE.BoxGeometry(w, h, d, cells(w), cells(h), cells(d)), at = geometry.getAttribute('position');
    for (let i = 0; i < at.count; i++) {
      const px = at.getX(i), py = at.getY(i), pz = at.getZ(i), key = `${px.toFixed(2)},${py.toFixed(2)},${pz.toFixed(2)}:${seed}`;
      const up = Math.max(0, (py + h / 2) / h - 0.72) / 0.28, tuck = 1 - up * up * round;
      const on = (v: number, size: number) => (Math.abs(Math.abs(v) - size / 2) < 0.001 ? 1 : 0.5);
      const j = (axis: string) => (hash01(key + axis) - 0.5) * 2 * stray;
      at.setXYZ(i, px * (w > 2 ? 1 - (1 - tuck) * (d / w) : tuck) + j('x') * on(px, w), py + (py > -h / 2 + 0.01 ? j('y') : 0), pz * (d > 2 ? 1 - (1 - tuck) * (w / d) : tuck) + j('z') * on(pz, d));
    }
    this.add(geometry, tint, x, y, z, 0, 0, 0, surf);
  }

  get triangles(): number { return this.parts.reduce((sum, g) => sum + g.getAttribute('position').count / 3, 0); }

  build(name: string, material: THREE.Material): THREE.Mesh | undefined {
    if (!this.parts.length) return undefined;
    const merged = mergeGeometries(this.parts, false);
    for (const part of this.parts.splice(0)) part.dispose();
    const count = merged.getAttribute('position').count, index = new Uint32Array(count);
    for (let i = 0; i < count; i++) index[i] = i;
    merged.setIndex(new THREE.BufferAttribute(index, 1));
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }
}

function outline(points: ReadonlyArray<readonly [number, number]>): THREE.Shape {
  return new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
}

/** Two colours mixed, as a number. */
export const blend = (a: number, b: number, t: number): number => new THREE.Color(a).lerp(new THREE.Color(b), t).getHex();
