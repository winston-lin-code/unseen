/**
 * Set dressing for real places: draws `map.decor` and `map.signs`. Render-only; collision is always the
 * map's own boxes. Everything static merges into two meshes (lit and glowing), signs into two atlases,
 * so a whole fairground costs a handful of draw calls. The carousel and the big wheel turn on their own.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { DecorKind, GrayboxMap, MapDecor, MapSign } from '../../shared/maps/types';
import { groundAt } from '../../shared/maps/mapRules';
import { hash01 } from './mapMood';

const TAU = Math.PI * 2;
const BULBS = [0xff5a4a, 0xffc24a, 0x5aff8a, 0x5ab4ff, 0xff6ad8];
const scratch = new THREE.Color();

/** Collects coloured primitives and bakes them into one lit and one glowing geometry. */
export class Kit {
  private readonly lit: THREE.BufferGeometry[] = [];
  private readonly glow: THREE.BufferGeometry[] = [];
  readonly frame = new THREE.Matrix4();

  add(geometry: THREE.BufferGeometry, color: number, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, glow = 0) {
    geometry.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z)).applyMatrix4(this.frame);
    geometry.deleteAttribute('uv');
    scratch.setHex(color);
    if (glow) scratch.multiplyScalar(glow);
    const count = geometry.getAttribute('position').count;
    if (!geometry.index) geometry.setIndex(Array.from({ length: count }, (_, i) => i));
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) colors.set([scratch.r, scratch.g, scratch.b], i * 3);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    (glow ? this.glow : this.lit).push(geometry);
  }
  box(w: number, h: number, d: number, color: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, glow = 0) { this.add(new THREE.BoxGeometry(w, h, d), color, x, y, z, rx, ry, rz, glow); }
  tube(top: number, bottom: number, h: number, color: number, x: number, y: number, z: number, sides = 10, rx = 0, rz = 0, glow = 0) { this.add(new THREE.CylinderGeometry(top, bottom, h, sides), color, x, y, z, rx, 0, rz, glow); }
  ball(r: number, color: number, x: number, y: number, z: number, glow = 0, sx = 1, sy = 1, sz = 1) { this.add(new THREE.SphereGeometry(r, 10, 8).scale(sx, sy, sz), color, x, y, z, 0, 0, 0, glow); }

  build(name: string): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    for (const [list, glowing] of [[this.lit, false], [this.glow, true]] as const) {
      if (!list.length) continue;
      const merged = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, glowing ? new THREE.MeshBasicMaterial({ vertexColors: true }) : new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.75, metalness: 0.05 }));
      mesh.name = `${name}:${glowing ? 'glow' : 'lit'}`;
      mesh.castShadow = mesh.receiveShadow = !glowing;
      group.add(mesh);
    }
    return group;
  }
}

/** A shop dummy: featureless, jointed, a little taller than you. */
function figure(k: Kit, seed: number, skin: number, cloth: number) {
  const lean = (seed - 0.5) * 0.1, arm = 0.15 + seed * 0.9;
  k.tube(0.3, 0.3, 0.04, 0x55585a, 0, 0.02, 0, 14);
  for (const s of [-1, 1]) { k.tube(0.075, 0.055, 0.86, skin, s * 0.1, 0.46, 0, 8); }
  k.tube(0.2, 0.15, 0.34, cloth, 0, 1.02, 0, 10); k.tube(0.21, 0.17, 0.42, cloth, 0, 1.34, 0, 10, lean);
  k.tube(0.05, 0.06, 0.14, skin, 0, 1.6, 0, 8); k.ball(0.115, skin, lean, 1.76, 0.01, 0, 0.85, 1.2, 1);
  for (const s of [-1, 1]) { k.tube(0.045, 0.045, 0.34, cloth, s * (0.25 + arm * 0.05), 1.36, 0, 7, 0, s * 0.22); k.tube(0.04, 0.03, 0.36, skin, s * 0.31, 1.06 + (s > 0 ? arm * 0.12 : 0), s > 0 ? arm * 0.17 : 0.02, 7, s > 0 ? -arm : 0); }
}

function horse(k: Kit, x: number, y: number, z: number, turn: number, color: number) {
  const c = Math.cos(turn), s = Math.sin(turn);
  const at = (f: number, h: number, side = 0): [number, number, number] => [x + f * s + side * c, y + h, z + f * c - side * s];
  const part = (w: number, h: number, d: number, tint: number, f: number, up: number, side = 0, tilt = 0) => { const p = at(f, up, side); k.add(new THREE.BoxGeometry(w, h, d).rotateX(tilt), tint, p[0], p[1], p[2], 0, turn); };
  part(0.26, 0.32, 0.82, color, 0, 0); part(0.17, 0.52, 0.2, color, 0.43, 0.28, 0, 0.4); part(0.15, 0.17, 0.36, color, 0.62, 0.48, 0, 0.35);
  part(0.05, 0.42, 0.16, 0x3a2018, 0.32, 0.36, 0, 0.4); part(0.3, 0.08, 0.34, 0xb8262e, -0.02, 0.19); part(0.07, 0.4, 0.07, 0x3a2018, -0.46, -0.04, 0, 0.35);
  for (const [f, side, tilt] of [[0.32, 0.09, -0.8], [0.32, -0.09, -0.4], [-0.32, 0.09, 0.7], [-0.32, -0.09, 0.3]]) part(0.075, 0.46, 0.085, color, f - Math.sin(tilt) * 0.14, -0.32, side, tilt);
  k.tube(0.022, 0.022, 2.5, 0xd8b24a, x, y + 0.35, z, 6);
}

/** 0 = rides idle round, 1 = the place's machine is running and they turn in earnest. */
export const rides = { power: 0 };
/** Spins `group` slowly about an axis while it is on screen. */
function turning(group: THREE.Group, axis: 'y' | 'z', radiansPerSecond: number) {
  let last = performance.now();
  for (const child of group.children) child.onBeforeRender = () => {
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
    group.rotation[axis] = (group.rotation[axis] + dt * radiansPerSecond * (1 + rides.power * 7)) % TAU;
  };
  return group;
}

type Draw = (k: Kit, d: MapDecor, seed: number, group: THREE.Group) => void;

const DRAW: Record<DecorKind, Draw> = {
  // A display window in a shopfront: a lit back panel with shapes standing in front of it.
  shopWindow(k, d, seed) {
    const [w, h] = d.size ?? [3, 2.1, 0], c = d.color ?? 0xffd9a0, y = 0.55 + h / 2;
    k.box(w, h, 0.02, c, 0, y, 0.02, 0, 0, 0, 0.3); k.box(w, h * 0.3, 0.02, c, 0, 0.55 + h * 0.86, 0.025, 0, 0, 0, 0.55);
    for (const s of [-1, 1]) k.box(0.1, h + 0.2, 0.16, 0x2a2c30, s * (w / 2 + 0.05), y, 0.08);
    k.box(w + 0.3, 0.1, 0.18, 0x2a2c30, 0, 0.5, 0.09); k.box(w + 0.3, 0.12, 0.18, 0x2a2c30, 0, 0.6 + h, 0.09); k.box(0.05, h, 0.12, 0x2a2c30, 0, y, 0.08); k.box(w + 0.1, 0.5, 0.1, 0x54463e, 0, 0.25, 0.05);
    const n = Math.max(2, Math.round(w / 0.8));
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + (i + 0.5) * w / n, pick = (seed * 11 + i * 0.61) % 1, dark = 0x0b0910;
      if (d.scale === undefined && pick > 0.45) { k.box(0.26, 0.55, 0.03, dark, x, 1.3, 0.045); k.ball(0.09, dark, x, 1.72, 0.05, 0, 1, 1.25, 0.3); k.box(0.08, 0.5, 0.03, dark, x - 0.08, 0.8, 0.045); k.box(0.08, 0.5, 0.03, dark, x + 0.08, 0.8, 0.045); }
      else { const t = 0.3 + pick * 0.6; k.box(0.42, t, 0.03, dark, x, 0.56 + t / 2, 0.045); k.box(0.24, 0.2, 0.03, dark, x + 0.06, 0.66 + t, 0.045); }
    }
  },
  stripes(k, d) {
    const [w, h] = d.size ?? [6, 4, 0], n = Math.max(2, Math.round(w / 0.75)), step = w / n;
    for (let i = 0; i < n; i++) k.box(step, h, 0.03, i % 2 ? 0xd8c8a0 : d.color ?? 0xa83430, -w / 2 + (i + 0.5) * step, h / 2, 0.02);
    for (let i = 0; i < n; i++) k.add(new THREE.CircleGeometry(step / 2, 10, Math.PI, Math.PI), i % 2 ? 0xa88a4a : 0xd8b85a, -w / 2 + (i + 0.5) * step, h - 0.02, 0.05);
  },
  poster(k, d, seed) {
    const c = d.color ?? [0x9a3a34, 0x2f5a7a, 0x7a6a2a, 0x4a3a72][Math.floor(seed * 4)];
    k.box(0.96, 1.4, 0.04, 0x1c1c1e, 0, 1.75, 0.02); k.box(0.86, 1.3, 0.02, c, 0, 1.75, 0.045); k.add(new THREE.CircleGeometry(0.26 + seed * 0.08, 20), 0xe8dcb8, 0, 1.95, 0.058);
    k.box(0.1, 0.42, 0.01, 0x120c10, 0, 1.82, 0.066); k.ball(0.07, 0x120c10, 0, 2.08, 0.064, 0, 1, 1.3, 0.1); k.box(0.66, 0.09, 0.01, 0xe8dcb8, 0, 1.38, 0.06); k.box(0.44, 0.05, 0.01, 0xe8dcb8, 0, 1.24, 0.06);
  },
  garments(k, d, seed) {
    const [w, h, z] = d.size ?? [2.2, 1.5, 1.1], n = Math.round(w / 0.13);
    k.tube(0.025, 0.025, w + 0.2, 0x9a9ea2, 0, h + 0.12, 0, 7, 0, Math.PI / 2);
    for (let i = 0; i < n; i++) { const t = (seed * 13 + i * 0.37) % 1, long = h * (0.6 + t * 0.3); k.box(0.07, long, z + 0.12 + t * 0.12, [0x7a2a34, 0x2f4a5e, 0x8a7a52, 0x4a3a56, 0xa89a88, 0x31483a][Math.floor(t * 6)], -w / 2 + (i + 0.5) * w / n, h + 0.06 - long / 2, 0, 0, (t - 0.5) * 0.14); }
  },
  stock(k, d, seed) {
    // Goods on both long faces and along the top of a plain block.
    const [w, h, z] = d.size ?? [1, 1, 1], alongX = w >= z, long = alongX ? w : z, half = (alongX ? z : w) / 2, n = Math.max(3, Math.round(long / 0.27)), shelves = Math.max(1, Math.floor(h / 0.55));
    const put = (u: number, y: number, v: number, a: number, b: number, c: number, tint: number) => alongX ? k.box(a, b, c, tint, u, y, v) : k.box(c, b, a, tint, v, y, u);
    const tints = d.color === undefined ? [0xc04a3a, 0x3a6aa0, 0xd0a840, 0x4a8a5a, 0xc8c0b0, 0x8a4a90] : [d.color, 0xc8c0b0, 0x5a5048];
    for (let shelf = 0; shelf < shelves; shelf++) for (const side of [-1, 1]) {
      const y = h - 0.5 - shelf * 0.55;
      put(0, y - 0.03, side * (half + 0.1), long, 0.04, 0.22, 0x4a4442);
      for (let i = 0; i < n; i++) { const t = (seed * 17 + i * 0.41 + shelf * 0.23 + side * 0.13 + 1) % 1; if (t < 0.18) continue; const b = 0.16 + t * 0.26; put(-long / 2 + (i + 0.5) * long / n, y + b / 2, side * (half + 0.1), 0.2, b, 0.17, tints[Math.floor(t * 97) % tints.length]); }
    }
    for (let i = 0; i < n; i++) { const t = (seed * 23 + i * 0.53) % 1; if (t < 0.4) continue; put(-long / 2 + (i + 0.5) * long / n, h + 0.1 + t * 0.06, (t - 0.7) * half, 0.21, 0.2 + t * 0.12, 0.22, tints[i % tints.length]); }
  },
  tableSet(k, d, seed) {
    const h = d.size?.[1] ?? 0.8;
    k.tube(0.98, 0.98, 0.06, d.color ?? 0xd8cfb8, 0, h + 0.03, 0, 20); k.tube(0.1, 0.13, 0.3, 0xb0aca0, seed * 0.5 - 0.2, h + 0.2, 0.1, 9);
    for (let i = 0; i < 3; i++) { const a = i / 3 * TAU + seed * 3, x = Math.sin(a) * 1.02, z = Math.cos(a) * 1.02; k.tube(0.22, 0.22, 0.06, 0xa8382c, x, 0.5, z, 12); k.tube(0.03, 0.05, 0.48, 0x7a7e82, x, 0.25, z, 6); }
  },
  seats(k, d) {
    const [w, , z] = d.size ?? [0.9, 1.05, 4], n = Math.round(z / 0.62);
    for (let i = 0; i < n; i++) { const v = -z / 2 + (i + 0.5) * z / n; k.box(0.14, 0.72, 0.5, 0x8a2430, w / 2 - 0.04, 1.02, v, 0, 0, -0.12); k.box(0.5, 0.12, 0.48, 0x6a1a26, -w / 2 + 0.1, 0.62, v); k.box(0.6, 0.06, 0.06, 0x2a1a18, 0, 1.09, v + z / n / 2); }
  },
  cans(k, d) { const [w, h, z] = d.size ?? [1, 1, 1]; k.box(w + 0.12, 0.07, z + 0.12, d.color ?? 0x2c1c14, 0, h + 0.03, 0); for (let i = 0; i < 4; i++) k.tube(0.06, 0.06, 0.18, [0xc04a3a, 0xc8ccd0][i % 2], (i / 3 - 0.5) * w * 0.7, h + 0.16, (i % 2 - 0.5) * z * 0.4, 8); },
  mannequin: (k, _d, seed) => figure(k, seed, 0xd8cfc4, [0x7a2a34, 0x2f4a5e, 0x6a5a30, 0x3f3a44][Math.floor(seed * 4)]),
  christmasTree(k) {
    k.tube(0.14, 0.18, 0.7, 0x4a3224, 0, 0.35, 0);
    for (let i = 0; i < 5; i++) k.add(new THREE.ConeGeometry(1.7 - i * 0.29, 1.05, 14), 0x1f4a30, 0, 0.95 + i * 0.52, 0);
    for (let i = 0; i < 90; i++) { const t = i / 90, r = 1.62 * (1 - t) + 0.08, a = i * 0.86; k.ball(0.045, BULBS[i % 5], Math.cos(a) * r, 0.62 + t * 2.75, Math.sin(a) * r, 1.6); }
    k.add(new THREE.OctahedronGeometry(0.2), 0xffe08a, 0, 3.66, 0, 0, 0, 0, 2);
  },
  santaThrone(k) {
    // Empty, and turned to face whoever climbs the steps.
    k.box(1.1, 0.5, 1.0, 0x6a4a1e, 0, 0.25, 0); k.box(0.86, 0.16, 0.8, 0xa82632, 0, 0.56, 0.06); k.box(1.1, 1.5, 0.18, 0x8a1c26, 0, 1.2, -0.44); k.box(0.8, 1.1, 0.1, 0xb8303c, 0, 1.2, -0.32);
    for (const s of [-1, 1]) { k.box(0.16, 0.42, 0.9, 0xb8923e, s * 0.52, 0.72, 0); k.ball(0.12, 0xd8b24a, s * 0.52, 0.96, 0.42); k.tube(0.07, 0.08, 1.95, 0xb8923e, s * 0.54, 0.98, -0.46); k.ball(0.13, 0xffd27a, s * 0.54, 2.02, -0.46, 0.8); for (let i = 0; i < 3; i++) k.ball(0.025, 0xe8c878, s * 0.2, 0.86 + i * 0.32, -0.26, 0.3); }
    k.tube(0.02, 0.36, 0.42, 0xb8923e, 0, 2.1, -0.44, 5); k.ball(0.1, 0xffe08a, 0, 2.36, -0.44, 1.4);
    // Somebody's red hat, left on the seat.
    k.add(new THREE.ConeGeometry(0.17, 0.36, 12), 0xc02030, 0.12, 0.84, 0.12, 0.5, 0, 0.6); k.tube(0.19, 0.19, 0.08, 0xe8e4da, 0.12, 0.68, 0.12, 14); k.ball(0.06, 0xe8e4da, -0.06, 0.96, 0.24);
  },
  grottoHut(k) {
    for (let i = 0; i < 9; i++) for (const s of [-1, 1]) { k.tube(0.1, 0.1, 1.66, i % 2 ? 0x6a4630 : 0x5a3a26, 0, 0.1 + i * 0.19, s * 0.72, 8, 0, Math.PI / 2); k.tube(0.1, 0.1, 1.5, i % 2 ? 0x5a3a26 : 0x6a4630, s * 0.72, 0.12 + i * 0.19, 0, 8, Math.PI / 2); }
    for (const s of [-1, 1]) { k.box(1.2, 0.12, 2.0, 0xe4ecf4, s * 0.46, 2.06, 0, 0, 0, -s * 0.72); k.box(0.42, 0.42, 0.06, 0xffc46a, s * 0.44, 1.12, 0.8, 0, 0, 0, 1.1); k.box(0.42, 0.42, 0.06, 0xffc46a, -s * 0.82, 1.12, 0, 0, Math.PI / 2, 0, 1.1); }
    k.box(1.3, 0.75, 1.3, 0x5a3a26, 0, 1.95, 0, 0, 0, Math.PI / 4 * 0); k.box(0.46, 1.25, 0.08, 0xa82632, 0, 0.64, 0.81); k.tube(0.16, 0.16, 0.05, 0x2f6a4a, 0, 1.0, 0.87, 12, Math.PI / 2); k.ball(0.04, 0xd8b24a, 0.15, 0.62, 0.88);
    for (let i = 0; i < 10; i++) { const t = (i - 4.5) / 4.5; k.ball(0.05, BULBS[i % 5], t * 0.88, 2.42 - Math.abs(t) * 0.72, 1.02, 1.6); k.add(new THREE.ConeGeometry(0.035, 0.14 + (i % 3) * 0.09, 5), 0xd8ecff, t * 0.88, 2.24 - Math.abs(t) * 0.72, 1.0, Math.PI, 0, 0, 0.3); }
    k.box(0.3, 0.7, 0.3, 0x7a4a3a, 0.4, 2.5, -0.4); k.box(0.38, 0.08, 0.38, 0xe4ecf4, 0.4, 2.88, -0.4);
  },
  giftPile(k, _d, seed) {
    for (let i = 0; i < 5; i++) { const s = 0.28 + ((seed * 7 + i * 0.37) % 1) * 0.3, x = Math.cos(i * 1.9) * 0.42, z = Math.sin(i * 1.9) * 0.42, c = [0xb0323a, 0x2f6a4a, 0xc9b46a, 0x34589a, 0xd8d4cc][i]; k.box(s, s * 0.8, s, c, x, s * 0.4, z, 0, i * 0.7); k.box(s * 1.02, s * 0.82, 0.05, 0xe8dcae, x, s * 0.4, z, 0, i * 0.7); }
  },
  escalator(k) {
    for (let i = 0; i < 11; i++) k.box(0.42, 0.1, 1.9, 0x3a3f42, 2.2 - i * 0.42, 0.25 + i * 0.24 + 2.4 * 0.02, 0, 0, 0, 0);
    for (const z of [-1.15, 1.15]) { k.box(5.3, 0.9, 0.08, 0x7f9298, 0, 2.15, z, 0, 0, -0.5); k.box(5.4, 0.1, 0.16, 0x1b1d1f, 0, 2.64, z, 0, 0, -0.5); }
    k.box(0.1, 0.6, 2.2, 0xd8a832, 2.55, 0.6, 0);
  },
  arcadeCabinet(k, d) {
    const c = d.color ?? 0xff4fd8;
    k.box(0.86, 0.34, 0.06, c, 0, 1.72, 0.88, -0.12, 0, 0, 1.1); k.box(0.7, 0.52, 0.04, c, 0, 1.28, 0.875, -0.18, 0, 0, 0.55);
    k.box(0.86, 0.1, 0.3, 0x15131c, 0, 0.94, 0.96, 0.2); k.ball(0.045, 0xd8262e, -0.2, 1.05, 0.98); for (let i = 0; i < 3; i++) k.tube(0.03, 0.03, 0.03, BULBS[i], 0.05 + i * 0.1, 1.0, 1, 8, 0.2, 0, 0.8);
    k.box(0.05, 1.8, 0.3, c, -0.46, 0.95, 0.86, 0, 0, 0, 0.12); k.box(0.24, 0.3, 0.03, 0x5a5e62, 0, 0.45, 0.88);
  },
  palm(k, _d, seed) {
    k.tube(0.06, 0.1, 1.7, 0x5a4630, 0, 0.85, 0, 7, 0.05);
    for (let i = 0; i < 9; i++) { const a = i / 9 * TAU + seed; k.box(0.14, 0.02, 1.15, [0x5a5a34, 0x3f5232][i % 2], Math.sin(a) * 0.48, 1.62, Math.cos(a) * 0.48, 0.5, a); }
  },
  lights(k, d) {
    if (!d.to) return;
    const dx = d.to.x - d.x, dz = d.to.z - d.z, n = Math.max(4, Math.round(Math.hypot(dx, dz) / 0.75));
    let px = 0, py = 0, pz = 0;
    for (let i = 1; i <= n; i++) {
      const t = i / n, x = dx * t, z = dz * t, y = -Math.sin(t * Math.PI) * 0.75, len = Math.hypot(x - px, y - py, z - pz);
      k.add(new THREE.BoxGeometry(0.02, 0.02, len).applyMatrix4(new THREE.Matrix4().lookAt(new THREE.Vector3(x, y, z), new THREE.Vector3(px, py, pz), new THREE.Vector3(0, 1, 0))), 0x14161a, (x + px) / 2, (y + py) / 2, (z + pz) / 2);
      // A dead bulb now and then: the string is as old as the place.
      if (hash01(`${d.x}:${i}`) > 0.16) k.ball(0.06, BULBS[i % 5], x, y - 0.08, z, 1.5);
      [px, py, pz] = [x, y, z];
    }
  },
  screen(k) { k.box(13, 3.6, 0.05, 0x12100f, 0, 2.6, 0.03); k.box(12.2, 3, 0.03, 0x9fb0d0, 0, 2.6, 0.07, 0, 0, 0, 0.34); for (const s of [-1, 1]) k.box(1, 4.2, 0.3, 0x6a1620, s * 6.9, 2.5, 0.16); },
  pins(k) { for (let row = 0; row < 4; row++) for (let i = 0; i <= row; i++) { if (row === 2 && i === 1) continue; const z = (i - row / 2) * 0.32, x = row * 0.27 - 0.4; k.tube(0.03, 0.06, 0.26, 0xe8e2d4, x, 0.2, z, 8); k.ball(0.045, 0xe8e2d4, x, 0.36, z); k.tube(0.036, 0.036, 0.03, 0xb0262e, x, 0.29, z, 8); } },
  bed(k, _d, seed) {
    k.box(1.6, 0.26, 2.1, 0xd8d0c0, 0, 0.7, 0); k.box(1.64, 0.28, 1.35, [0x7c3a2c, 0x54684a, 0x8a6a30][Math.floor(seed * 3)], 0, 0.72, 0.38, 0, seed * 0.08);
    for (const s of [-1, 1]) k.box(0.62, 0.16, 0.36, 0xeae4d8, s * 0.38, 0.9, -0.78, 0.15, s * 0.1);
    k.box(1.7, 1.25, 0.1, 0x4a2c1c, 0, 0.75, -1.1);
  },
  bathtub(k) {
    k.box(1.02, 0.1, 2.02, 0xe4e8e0, 0, 0.72, 0); k.box(0.76, 0.03, 1.7, 0x233028, 0, 0.775, 0);
    // The curtain is drawn most of the way round.
    k.tube(0.02, 0.02, 2.2, 0xb8bcb8, 0.55, 2.1, 0, 6, Math.PI / 2); for (let i = 0; i < 12; i++) k.box(0.05, 1.7, 0.14, 0xb8c4a8, 0.55 + (i % 2) * 0.07, 1.25, -0.95 + i * 0.12);
  },
  door(k, d) { k.box(1.15, 2.5, 0.07, d.color ?? 0x5a3322, 0.58, 1.25, 0); k.box(0.8, 0.9, 0.09, 0x6e4430, 0.58, 1.75, 0); k.box(0.8, 0.8, 0.09, 0x6e4430, 0.58, 0.65, 0); k.ball(0.05, 0xd0a848, 1.03, 1.15, 0.08); k.ball(0.05, 0xd0a848, 1.03, 1.15, -0.08); },
  tricycle(k) {
    k.add(new THREE.TorusGeometry(0.24, 0.045, 6, 18), 0x17181a, 0, 0.28, 0.36, 0, Math.PI / 2); for (const s of [-1, 1]) k.add(new THREE.TorusGeometry(0.13, 0.04, 6, 14), 0x17181a, s * 0.22, 0.17, -0.3, 0, Math.PI / 2);
    k.box(0.1, 0.07, 0.72, 0xb8302a, 0, 0.36, 0.02, -0.3); k.box(0.26, 0.06, 0.28, 0xd8b23a, 0, 0.42, -0.24); k.tube(0.02, 0.02, 0.44, 0xc8ccd0, 0, 0.62, 0.32, 6, -0.2); k.tube(0.02, 0.02, 0.44, 0xc8ccd0, 0, 0.82, 0.28, 6, 0, Math.PI / 2);
    for (const s of [-1, 1]) k.box(0.02, 0.2, 0.02, 0xe8d8e0, s * 0.23, 0.72, 0.28);
  },
  fireplace(k) { k.box(1.9, 1.3, 0.06, 0x0a0706, 0, 0.75, 0.82); k.box(3.2, 0.2, 0.6, 0x4a2c1c, 0, 1.75, 0.85); for (let i = 0; i < 7; i++) k.add(new THREE.ConeGeometry(0.14, 0.4 + (i % 3) * 0.18, 6), i % 2 ? 0xffb23a : 0xff5a1e, -0.6 + i * 0.2, 0.42, 0.92, 0, 0, 0, 1.4); for (let i = 0; i < 3; i++) k.tube(0.09, 0.09, 1.3, 0x2a1a12, 0, 0.2 + i * 0.06, 0.9 + (i % 2) * 0.12, 7, 0, Math.PI / 2); },
  typewriter(k) { k.box(0.42, 0.16, 0.38, 0x23262a, 0, 0.08, 0); k.tube(0.05, 0.05, 0.48, 0x101214, 0, 0.22, -0.08, 8, 0, Math.PI / 2); k.box(0.28, 0.34, 0.01, 0xe6e0d0, 0, 0.36, -0.1, -0.2); for (let i = 0; i < 4; i++) k.box(0.24, 0.012, 0.32, 0xdcd6c6, 0.62, 0.01 + i * 0.013, 0.02 * i, 0, i * 0.09); k.box(0.08, 0.5, 0.08, 0xb08a3a, -0.85, 0.25, -0.2); k.add(new THREE.ConeGeometry(0.24, 0.24, 12, 1, true), 0xffc070, -0.85, 0.58, -0.2, 0, 0, 0, 1); },
  bottles(k, _d, seed) { for (let i = 0; i < 18; i++) { const h = 0.22 + ((seed * 9 + i * 0.31) % 1) * 0.12, x = -1.8 + i * 0.21; k.tube(0.045, 0.045, h, [0x6a3a14, 0x2c5a34, 0x9a6a1c, 0x6a7a80][i % 4], x, h / 2, 0.05 * (i % 2), 7); k.tube(0.016, 0.02, 0.12, 0x2a2018, x, h + 0.05, 0.05 * (i % 2), 6); } },
  statue(k) { k.tube(0.42, 0.6, 0.5, 0x9aa6ac, 0, 0.25, 0, 12); k.add(new THREE.ConeGeometry(0.42, 1.3, 12), 0xaab6bc, 0, 1.1, 0); k.ball(0.15, 0xb8c4ca, 0, 1.86, 0, 0, 0.9, 1.15, 1); for (const s of [-1, 1]) k.box(0.1, 0.1, 0.5, 0xaab6bc, s * 0.18, 1.5, 0.24, -0.3, -s * 0.3); for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; k.add(new THREE.ConeGeometry(0.05, 0.4 + (i % 3) * 0.14, 5), 0xcfe4f4, Math.cos(a) * 0.62, 0.3, Math.sin(a) * 0.62, Math.PI); } },
  wallLamp(k) { k.box(0.1, 0.24, 0.05, 0x8a6a34, 0, 0, 0.03); k.add(new THREE.CylinderGeometry(0.09, 0.15, 0.22, 10, 1, true), 0xffc27a, 0, 0.14, 0.16, 0, 0, 0, 1.15); },
  kiosk(k, d, seed) {
    const c = d.color ?? 0xb8862c;
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2, s = Math.sin(a), o = Math.cos(a), w = i % 2 ? 0 : 1; k.box(1.7, 0.42, 0.05, c, s * 1, 2.2, o * 1, 0, a, 0, i === 0 ? 0.9 : 0.25); k.box(1.6, 0.9, 0.03, 0x1a2026, s * 0.975, 1.45, o * 0.975, 0, a); k.box(1.9, 0.08, 0.3, 0xd8cfb8, s * 1.05, 0.98, o * 1.05, 0, a); k.box(1.5, 0.05, 0.05, 0x9aa0a0, s * 1, 1.45 + w * 0.2, o * 1, 0, a); }
    k.box(2.2, 0.14, 2.2, 0x2a2c30, 0, 2.52, 0); k.box(1.1, 0.7, 0.12, c, 0, 2.95, 0, 0, seed, 0, 0.7);
    for (let i = 0; i < 7; i++) k.box(0.13, 0.24, 0.05, BULBS[(i * 3) % 5], -0.6 + i * 0.2, 1.7, 1.0);
  },
  gazebo(k) {
    // An eight-sided bandstand roof on posts, strung with cold bulbs, snow on top.
    for (let i = 0; i < 8; i++) { const a = (i + 0.5) / 8 * TAU, b = (i + 1.5) / 8 * TAU, r = 2.75; k.box(0.14, 2.7, 0.14, 0xd8d4cc, Math.sin(a) * r, 1.35, Math.cos(a) * r); k.ball(0.09, 0xbfdcff, Math.sin(a) * r, 2.5, Math.cos(a) * r, 1.7);
      const mx = (Math.sin(a) + Math.sin(b)) * r / 2, mz = (Math.cos(a) + Math.cos(b)) * r / 2, turn = (a + b) / 2; k.box(2.1, 0.28, 0.08, 0xd8d4cc, mx, 2.62, mz, 0, turn); for (const t of [-0.6, 0, 0.6]) k.ball(0.055, 0xe8f4ff, mx + Math.cos(turn) * t, 2.42, mz - Math.sin(turn) * t, 1.8); }
    k.add(new THREE.ConeGeometry(3.3, 1.5, 8), 0xdfe8f2, 0, 3.5, 0, 0, Math.PI / 8); k.tube(0.06, 0.1, 0.9, 0x8a6a34, 0, 4.6, 0, 6); k.ball(0.2, 0xffe2a0, 0, 5.1, 0, 1.3);
  },
  grandfatherClock(k) { k.box(1.35, 0.3, 1.35, 0x2a180e, 0, 3.1, 0); for (const s of [-1, 1]) { k.add(new THREE.CircleGeometry(0.44, 24), 0xe8dcb8, 0, 2.45, s * 0.61, 0, s < 0 ? Math.PI : 0, 0, 0.8); k.box(0.03, 0.34, 0.02, 0x101010, 0, 2.58, s * 0.63); k.box(0.22, 0.03, 0.02, 0x101010, 0.09, 2.45, s * 0.63); k.box(0.7, 1.3, 0.03, 0x120a06, 0, 1.15, s * 0.61); k.tube(0.13, 0.13, 0.04, 0xd8b24a, 0.12, 0.85, s * 0.64, 14, Math.PI / 2, 0, 0.3); k.box(0.02, 0.7, 0.02, 0xd8b24a, 0.06, 1.25, s * 0.64, 0, 0, 0.1); } },
  helterSkelter(k) {
    // A striped lighthouse of a slide, bulbs all the way up: the pier's compass point.
    const H = 11.5, r = (y: number) => 2.15 - y * 0.085;
    for (let i = 0; i < 10; i++) { const y = i * H / 10; k.tube(r(y + H / 10), r(y), H / 10, i % 2 ? 0xe4d8bc : 0xb8262e, 0, y + H / 20, 0, 18); }
    for (let i = 0; i < 64; i++) { const t = i / 64, a = t * TAU * 3, y = 0.7 + t * (H - 1.6), R = r(y) + 0.42; k.box(0.95, 0.08, 1.25, 0xd8b24a, Math.sin(a) * R, y, Math.cos(a) * R, 0, a + Math.PI / 2, 0.1); k.box(0.06, 0.34, 1.25, 0x34589a, Math.sin(a) * (R + 0.46), y + 0.16, Math.cos(a) * (R + 0.46), 0, a); if (i % 2) k.ball(0.075, BULBS[i % 5], Math.sin(a) * (R + 0.5), y + 0.38, Math.cos(a) * (R + 0.5), 1.7); }
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; k.box(0.1, 1.2, 0.1, 0xe4d8bc, Math.sin(a) * 1.35, H + 0.6, Math.cos(a) * 1.35); k.ball(0.09, 0xffd27a, Math.sin(a) * 1.45, H + 1.1, Math.cos(a) * 1.45, 1.8); }
    k.add(new THREE.ConeGeometry(1.9, 1.7, 16), 0xb8262e, 0, H + 2, 0); k.ball(0.22, 0xffe2a0, 0, H + 3, 0, 1.8);
  },
  beachHut(k, d) {
    const c = d.color ?? 0x3f7c8a;
    for (let i = 0; i < 8; i++) k.box(0.21, 2.3, 0.03, i % 2 ? 0xe8e0cc : c, -0.84 + i * 0.24, 1.2, 0.87); for (const s of [-1, 1]) { k.box(1.35, 0.09, 2.1, 0x4a3a30, s * 0.54, 2.72, 0, 0, 0, -s * 0.62); for (let i = 0; i < 7; i++) k.box(0.03, 2.3, 0.21, i % 2 ? 0xe8e0cc : c, s * 0.965, 1.2, -0.72 + i * 0.24); }
    k.add(new THREE.CylinderGeometry(1.06, 1.06, 1.6, 3).rotateX(Math.PI / 2).rotateZ(Math.PI).scale(1, 0.5, 1), c, 0, 2.55, 0); k.box(0.8, 1.8, 0.04, 0x2a2420, 0, 0.95, 0.9); k.ball(0.05, 0xd8b24a, 0.28, 0.95, 0.95); k.box(1.2, 0.12, 0.5, 0x5a4632, 0, 0.06, 1.1);
  },
  schoolBus(k) {
    const L = 9.28, Y = 0xd89a1e;
    for (const s of [-1, 1]) { for (let i = 0; i < 9; i++) k.box(0.05, 0.7, 0.78, i === 6 ? 0xffd9a0 : 0x10161c, s * 1.27, 2.15, -L / 2 + 1.1 + i * 0.9, 0, 0, 0, i === 6 ? 0.35 : 0); for (const y of [0.95, 1.3, 1.62]) k.box(0.04, 0.05, L, 0x151515, s * 1.27, y, 0); for (const z of [-3.1, 2.9]) { k.tube(0.52, 0.52, 0.34, 0x101214, s * 1.14, 0.52, z, 16, 0, Math.PI / 2); k.tube(0.24, 0.24, 0.36, 0x8a8e90, s * 1.15, 0.52, z, 10, 0, Math.PI / 2); } }
    k.box(2.56, 0.2, L + 0.1, 0x151515, 0, 0.42, 0); k.box(2.3, 0.22, L - 0.2, 0xe8e0d0, 0, 2.98, 0); k.box(2.0, 0.8, 1.5, Y, 0, 0.95, L / 2 + 0.7); k.box(1.9, 0.3, 0.1, 0x1a1a1a, 0, 0.8, L / 2 + 1.46);
    for (const e of [-1, 1]) { const z = e * (L / 2 + 0.03); k.box(2.1, 0.8, 0.05, 0x10161c, 0, 2.05, z); k.box(1.5, 0.24, 0.06, 0x1a1a1a, 0, 2.68, z); for (const s of [-1, 1]) k.ball(0.11, 0xff3a26, s * 0.95, 2.68, z + e * 0.02, e < 0 ? 1.9 : 0.8, 1, 1, 0.5); }
    for (const s of [-1, 1]) k.ball(0.14, 0xffe8b0, s * 0.72, 0.98, L / 2 + 1.46, 1.6, 1, 1, 0.5);
    // The stop arm is still out and the emergency door hangs open.
    k.tube(0.32, 0.32, 0.05, 0xc0202c, -1.75, 1.7, 2.6, 8, Math.PI / 2, 0, 0.7); k.box(0.5, 0.05, 0.05, 0x9a9ea2, -1.48, 1.7, 2.6); k.box(0.9, 1.7, 0.06, Y, 1.0, 1.5, -L / 2 - 0.42, 0, 1.1);
  },
  boxTruck(k) {
    for (const x of [-1.6, 1.5]) for (const s of [-1, 1]) k.tube(0.46, 0.46, 0.3, 0x101214, x, 0.46, s * 1.02, 14, Math.PI / 2);
    k.box(1.5, 1.9, 2.1, 0x7a2f2a, 3.05, 1.25, 0); k.box(0.06, 0.8, 1.8, 0x10161c, 3.82, 1.75, 0); for (const s of [-1, 1]) { k.box(0.9, 0.7, 0.04, 0x10161c, 3.1, 1.75, s * 1.06); k.box(3.2, 0.5, 0.03, 0x7a2f2a, -0.2, 2.0, s * 1.17); k.ball(0.12, 0xffe8b0, 3.8, 0.85, s * 0.75, 0.9); }
    k.box(0.05, 2.3, 2, 0x0c0c0e, -2.42, 1.6, 0); k.box(2.2, 0.06, 1.3, 0x9a9ea2, -3.4, 0.42, 0, 0, 0, 0.36); k.box(0.7, 0.6, 0.6, 0x8a7356, -4.9, 0.3, 0.7); k.box(0.9, 0.7, 0.5, 0x6a4a36, -5.1, 0.35, -0.8, 0, 0.4);
  },
  iceCreamVan(k) {
    for (const x of [-1.4, 1.4]) for (const s of [-1, 1]) k.tube(0.42, 0.42, 0.28, 0x101214, x, 0.42, s * 0.95, 14, Math.PI / 2);
    for (const s of [-1, 1]) { k.box(4.4, 0.5, 0.03, 0xe48aa8, 0, 0.75, s * 1.07); k.box(2, 1, 0.04, 0xfff0d0, -0.3, 1.75, s * 1.07, 0, 0, 0, s > 0 ? 0.9 : 0.12); for (let i = 0; i < 6; i++) k.box(0.4, 0.05, 0.8, i % 2 ? 0xf4ece0 : 0xe05a7a, -1.3 + i * 0.4, 2.36, s * 1.42, s * 0.35); for (let i = 0; i < 5; i++) k.box(0.22, 0.3, 0.02, BULBS[i], 1.1 + (i % 3) * 0.3, 1.3 + Math.floor(i / 3) * 0.4, s * 1.075); }
    k.box(0.05, 0.9, 1.8, 0x10161c, 2.22, 1.7, 0);
    k.add(new THREE.ConeGeometry(0.42, 1.2, 12), 0xc8924a, -0.4, 3.2, 0, Math.PI); for (const [x, y, z, c] of [[-0.6, 3.95, 0, 0xf4c4d4], [-0.2, 3.95, 0.05, 0xf4ece0], [-0.4, 4.3, 0, 0x8a5a3a]] as const) k.ball(0.38, c, x, y, z, 0.6); k.ball(0.1, 0xe0202c, -0.4, 4.72, 0, 1.2);
  },
  pumpkin(k, _d, seed) {
    for (let i = 0; i < 7; i++) { const a = i / 7 * TAU; k.ball(0.17, [0xd0691c, 0xc05a14][i % 2], Math.sin(a) * 0.11, 0.19, Math.cos(a) * 0.11, 0, 1, 1.08, 1); } k.tube(0.025, 0.04, 0.12, 0x4a5a2a, 0, 0.42, 0, 6, 0.2);
    for (const s of [-1, 1]) k.add(new THREE.CircleGeometry(0.05, 3), 0xffc24a, s * 0.09, 0.25, 0.285, 0, s * 0.25, Math.PI / 2, 2); for (let i = 0; i < 5; i++) k.box(0.045, 0.035 + (i % 2) * 0.03, 0.01, 0xffb030, (i - 2) * 0.05, 0.13 + Math.abs(i - 2) * 0.014 * (seed > 0.5 ? 1 : -1), 0.29, 0, 0, 0, 2);
  },
  scarecrow(k, _d, seed) {
    k.box(0.08, 1.9, 0.08, 0x4a3826, 0, 0.95, 0); k.box(1.5, 0.07, 0.07, 0x4a3826, 0, 1.42, 0, 0, 0, 0.05); k.box(0.46, 0.7, 0.24, [0x5a3a34, 0x34465a][Math.floor(seed * 2)], 0, 1.2, 0.03); for (const s of [-1, 1]) { k.box(0.5, 0.17, 0.17, 0x5a4a34, s * 0.44, 1.42, 0.02); for (let i = 0; i < 3; i++) k.box(0.2, 0.015, 0.02, 0xb89a4a, s * 0.78, 1.36 + i * 0.05, 0.02, 0, 0, s * (i - 1) * 0.4); }
    k.ball(0.17, 0xa88a5a, 0, 1.8, 0.03, 0, 1, 1.15, 1); for (const s of [-1, 1]) k.box(0.05, 0.05, 0.02, 0x14100c, s * 0.06, 1.84, 0.19, 0, 0, 0.78); k.box(0.14, 0.015, 0.02, 0x14100c, 0, 1.73, 0.19); k.tube(0.3, 0.32, 0.03, 0x2a2018, 0, 1.96, 0.02, 14); k.add(new THREE.ConeGeometry(0.17, 0.36, 12), 0x2a2018, 0.02, 2.14, 0, 0, 0, 0.18);
  },
  organPipes(k) { for (let i = 0; i < 15; i++) { const t = Math.abs(i - 7) / 7, h = 2 + (1 - t) * 0.9; k.tube(0.09, 0.09, h * 0.8, 0xb89a5a, -1.4 + i * 0.2, 0.9 + h * 0.4, 0.46, 9); k.tube(0.09, 0.03, 0.2, 0xa8884a, -1.4 + i * 0.2, 0.82, 0.46, 9); } k.box(3.1, 0.18, 0.2, 0x3a2618, 0, 0.72, 0.46); for (let i = 0; i < 20; i++) k.box(0.075, 0.03, 0.26, i % 3 === 1 ? 0x14100c : 0xe8dcc0, -0.8 + i * 0.084, 0.62, 0.55); },
  grandChandelier(k) {
    k.tube(0.03, 0.03, 0.8, 0x6a5228, 0, 0.45, 0, 6);
    for (const [r, y, n] of [[1.7, -0.35, 18], [1.1, 0, 12], [0.5, 0.3, 6]] as const) { k.add(new THREE.TorusGeometry(r, 0.045, 6, 36), 0xc09a4a, 0, y, 0, Math.PI / 2); for (let i = 0; i < n; i++) { const a = i / n * TAU, x = Math.sin(a) * r, z = Math.cos(a) * r; k.tube(0.035, 0.035, 0.16, 0xf0e4c8, x, y + 0.12, z, 6); if ((i * 5) % 7) k.ball(0.05, 0xffc878, x, y + 0.25, z, 1.6, 0.8, 1.5, 0.8); k.add(new THREE.OctahedronGeometry(0.07), 0xc8dce8, x, y - 0.16, z, 0, 0, 0, 0.5); } }
  },
  candles(k, _d, seed) { for (let i = 0; i < 5; i++) { const h = 0.12 + ((seed * 7 + i * 0.37) % 1) * 0.3, a = i * 1.3 + seed * 5, r = i ? 0.2 : 0; const x = Math.sin(a) * r, z = Math.cos(a) * r; k.tube(0.04, 0.05, h, 0xe0d4b4, x, h / 2, z, 8); if (i !== 3) k.ball(0.03, 0xffb84a, x, h + 0.05, z, 2.2, 0.8, 1.8, 0.8); } k.tube(0.3, 0.34, 0.025, 0xc8bc9c, 0, 0.012, 0, 12); },
  dustSheet(k, _d, seed) { k.add(new THREE.ConeGeometry(0.55, 1.3, 9, 1, true), 0xb8b2a4, 0, 0.65, 0, 0, seed * 3); k.ball(0.24, 0xc4beb0, 0, 1.28, 0.02, 0, 1, 1.25, 1); k.ball(0.34, 0xb8b2a4, 0, 1.0, 0, 0, 1.2, 0.6, 0.8); },
  carousel(k, _d, _s, group) {
    k.tube(0.35, 0.42, 2.9, 0xe0c890, 0, 1.45, 0, 12); for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; k.box(0.2, 1.9, 0.03, 0xa8c4d8, Math.sin(a) * 0.4, 1.5, Math.cos(a) * 0.4, 0, a, 0, 0.35); }
    const ride = new Kit(); ride.frame.copy(new THREE.Matrix4());
    for (let i = 0; i < 16; i++) { const a = i / 16 * TAU; ride.add(new THREE.ConeGeometry(2.75, 0.95, 1, 1, true, a, TAU / 16), i % 2 ? 0xb82a34 : 0xe8d8b0, 0, 3.35, 0); ride.box(1.08, 0.34, 0.05, i % 2 ? 0xe8c050 : 0x34589a, Math.sin(a + TAU / 32) * 2.68, 2.8, Math.cos(a + TAU / 32) * 2.68, 0, a + TAU / 32); ride.ball(0.055, BULBS[i % 5], Math.sin(a) * 2.74, 2.62, Math.cos(a) * 2.74, 1.7); }
    for (let i = 0; i < 8; i++) { const a = i / 8 * TAU; horse(ride, Math.sin(a) * 1.85, 0.95 + (i % 2) * 0.3, Math.cos(a) * 1.85, a + Math.PI / 2, [0xe6dcc8, 0x3a3430, 0xb89a6a, 0x9a9490][i % 4]); }
    group.add(turning(ride.build('carousel'), 'y', 0.16));
  },
  ferrisWheel(k, _d, _s, group) {
    const R = 7.4, hub = 8.6;
    // Legs lean in from the solid feet either side of the loading deck.
    for (const x of [-1, 1]) for (const z of [-1.1, 1.1]) k.box(0.28, 9.6, 0.28, 0x8a9296, x * 2.9, hub / 2, z, 0, 0, x * 0.66);
    k.tube(0.3, 0.3, 2.8, 0x6a7276, 0, hub, 0, 12, Math.PI / 2);
    const wheel = new Kit();
    for (const z of [-0.75, 0.75]) { wheel.add(new THREE.TorusGeometry(R, 0.09, 6, 56), 0xb8c0c4, 0, 0, z); for (let i = 0; i < 12; i++) wheel.box(0.07, R, 0.07, 0x9aa2a6, Math.sin(i / 12 * TAU) * R / 2, Math.cos(i / 12 * TAU) * R / 2, z, 0, 0, -i / 12 * TAU); }
    for (let i = 0; i < 48; i++) if (i % 7) wheel.ball(0.09, BULBS[i % 5], Math.sin(i / 48 * TAU) * R, Math.cos(i / 48 * TAU) * R, 0.88, 1.7);
    for (let i = 0; i < 12; i++) { const a = i / 12 * TAU; wheel.ball(0.62, [0xb03a34, 0x34589a, 0xc09a34, 0x4c7a5c][i % 4], Math.sin(a) * R, Math.cos(a) * R, 0, 0, 1, 0.75, 1); }
    const built = turning(wheel.build('ferris-wheel'), 'z', 0.035); built.position.y = hub; group.add(built);
  },
  clownMouth(k) {
    // A face as tall as the building; you walk in between the teeth.
    k.add(new THREE.CircleGeometry(4.3, 40), 0xe8ded0, 0, 4.1, 0.03);
    k.add(new THREE.RingGeometry(2.5, 3.15, 36, 1, 0, Math.PI), 0xc0202c, 0, 1.35, 0.08); for (const s of [-1, 1]) k.box(0.65, 1.4, 0.05, 0xc0202c, s * 2.82, 0.7, 0.08);
    for (let i = 0; i < 7; i++) { const a = (i + 0.5) / 7 * Math.PI; k.add(new THREE.ConeGeometry(0.24, 0.62, 4), 0xefe8d4, Math.cos(a) * 2.35, 1.35 + Math.sin(a) * 2.35, 0.14, 0, 0, a + Math.PI / 2); }
    for (const s of [-1, 1]) { k.add(new THREE.CircleGeometry(0.85, 24).scale(0.8, 1.15, 1), 0x2f4a9a, s * 1.55, 5.9, 0.06); k.ball(0.5, 0xfff2c0, s * 1.5, 5.75, 0.08, 1.1, 1, 1, 0.3); k.ball(0.17, 0x100808, s * 1.42, 5.62, 0.28, 0, 1, 1.4, 0.4); k.box(1.2, 0.16, 0.06, 0x3a1410, s * 1.6, 7.05, 0.1, 0, 0, s * 0.35); k.ball(1.25, 0xd05a1e, s * 4.2, 6, -0.3, 0, 1, 1.1, 0.5); k.ball(1, 0xd05a1e, s * 4.7, 4.6, -0.3, 0, 1, 1, 0.5); }
    k.ball(0.62, 0xd8202a, 0, 4.85, 0.3, 0.9);
    for (let i = 0; i <= 22; i++) { const a = i / 22 * Math.PI; k.ball(0.075, i % 2 ? 0xffd27a : 0xff5a6a, Math.cos(a) * 3.35, 1.35 + Math.sin(a) * 3.35, 0.14, i % 6 === 5 ? 0.15 : 1.7); }
  },
  tentRoof(k) { for (let i = 0; i < 20; i++) k.add(new THREE.ConeGeometry(21.5, 7, 1, 1, true, i / 20 * TAU, TAU / 20).scale(0.86, 1, 0.68), i % 2 ? 0xa83430 : 0xd8c8a0, 0, 3.4, 0); for (const s of [-1, 1]) k.tube(0.16, 0.18, 8, 0x8a7a5a, s * 6.2, 0.2, 0, 8); k.tube(0.04, 0.05, 1.6, 0x8a7a5a, 0, 7.5, 0, 6); k.box(1.4, 0.7, 0.04, 0xc09a34, 0.72, 7.9, 0); },
  bumperCar(k, _d, seed) { const c = [0xb03a34, 0x3a6ab0, 0xc09a34, 0x4c9a5c][Math.floor(seed * 4)]; k.tube(0.78, 0.86, 0.2, 0x17181a, 0, 0.2, 0, 18); k.ball(0.68, c, 0, 0.5, 0.12, 0, 0.95, 0.55, 1.05); k.box(0.86, 0.6, 0.12, c, 0, 0.82, -0.5, -0.2); k.add(new THREE.TorusGeometry(0.15, 0.025, 6, 14), 0x101214, 0, 0.92, 0.16, -0.7); k.tube(0.02, 0.02, 3.6, 0x9aa2a6, 0, 2.6, -0.62, 6); for (const s of [-1, 1]) k.ball(0.08, 0xfff0c0, s * 0.32, 0.6, 0.78, seed > 0.5 ? 1.3 : 0.2); },
  awning(k, d) { for (let i = 0; i < 8; i++) k.box(0.45, 0.05, 1, i % 2 ? 0xe4d8bc : d.color ?? 0xb03a34, -1.58 + i * 0.45, 0.16, 0.42, 0.42); },
  animatronic(k, d, seed) {
    const c = d.color ?? 0x7a4a2a, lean = (seed - 0.5) * 0.2;
    k.tube(0.34, 0.4, 0.85, c, 0, 1.1, 0, 12, 0, lean * 0.4); k.ball(0.36, c, lean, 1.82, 0, 0, 1.05, 0.92, 0.95); k.box(0.36, 0.13, 0.24, 0xcbb896, lean, 1.66, 0.3, 0.25);
    for (const s of [-1, 1]) { k.tube(0.12, 0.14, 0.7, c, s * 0.18, 0.36, 0, 8); k.tube(0.09, 0.11, 0.75, c, s * 0.47, 1.12, 0.1, 8, -0.3, s * 0.3); k.ball(0.13, c, lean + s * 0.27, 2.14, 0); k.ball(0.055, 0x0c0808, lean + s * 0.13, 1.88, 0.31); k.ball(0.022, 0xffe0a0, lean + s * 0.13, 1.88, 0.36, 2); }
    k.box(0.26, 0.12, 0.06, 0xb0262e, lean, 1.46, 0.36); k.tube(0.16, 0.18, 0.2, 0x15151a, lean, 2.24, 0, 12);
  },
  fortuneTeller(k) { k.box(1.56, 0.5, 1.56, 0xc09a34, 0, 2.55, 0); k.box(1.2, 1.1, 0.04, 0x2a1838, 0, 1.55, 0.77); figureBust(k); k.ball(0.17, 0xa0d8ff, 0, 1.18, 0.86, 1.2); k.box(1.5, 0.1, 0.4, 0x7a5a2a, 0, 1, 0.9); },
  prizes(k, _d, seed) { for (let i = 0; i < 6; i++) { const c = [0xc4679a, 0x7aa0c4, 0xc4a04a, 0x6a9a6a][Math.floor((seed * 5 + i * 0.7) % 4)], x = -1.2 + i * 0.48; k.ball(0.14, c, x, 0.14, 0.06); k.ball(0.1, c, x, 0.34, 0.08); for (const s of [-1, 1]) k.ball(0.04, c, x + s * 0.08, 0.44, 0.07); } k.box(3.1, 0.08, 0.36, 0x5a4030, 0, -0.04, 0.08); },
};
function figureBust(k: Kit) { k.tube(0.24, 0.32, 0.5, 0x7a2a5a, 0, 1.38, 0.84, 10); k.ball(0.15, 0xd8b898, 0, 1.76, 0.86, 0, 0.9, 1.15, 0.9); k.ball(0.18, 0xb8862c, 0, 1.86, 0.83, 0, 1.05, 0.7, 1); for (const s of [-1, 1]) k.ball(0.02, 0xfff0d0, s * 0.055, 1.78, 1, 2); }

const FACING = { north: 0, south: Math.PI, east: Math.PI / 2, west: -Math.PI / 2 } as const;
const ROWS = 16;

/** All signs of one kind share an atlas: one texture, one draw call. */
function signAtlas(signs: readonly MapSign[], neon: boolean): THREE.Mesh | undefined {
  if (!signs.length) return undefined;
  const width = 1024, row = 64, columns = Math.ceil(signs.length / ROWS), cell = width / columns;
  const rows = Math.ceil(signs.length / columns);
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = row * rows;
  const ctx = canvas.getContext('2d')!;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const planes: THREE.BufferGeometry[] = [];
  signs.forEach((s, i) => {
    const cx = (i % columns) * cell, cy = Math.floor(i / columns) * row, css = `#${s.color.toString(16).padStart(6, '0')}`;
    const font = s.style === 'neon' ? 'italic 700 44px "Brush Script MT","Segoe Script",cursive' : s.style === 'plate' ? '700 46px Georgia,serif' : '700 38px "Rockwell","Courier New",serif';
    ctx.font = font;
    const used = Math.min(cell - 8, ctx.measureText(s.text).width + 44);
    const left = cx + (cell - used) / 2;
    if (s.style !== 'neon') { ctx.fillStyle = s.style === 'plate' ? '#2a1a10' : '#4a2620'; ctx.fillRect(left, cy + 1, used, row - 2); ctx.strokeStyle = css; ctx.lineWidth = 3; ctx.strokeRect(left + 4, cy + 5, used - 8, row - 10); }
    ctx.fillStyle = css;
    if (s.style === 'neon') { ctx.shadowColor = css; ctx.shadowBlur = 12; ctx.fillText(s.text, cx + cell / 2, cy + row / 2 + 2, used - 30); ctx.shadowBlur = 3; ctx.fillStyle = '#fff6ec'; ctx.globalAlpha = 0.3; }
    ctx.fillText(s.text, cx + cell / 2, cy + row / 2 + 2, used - 30);
    ctx.globalAlpha = 1; ctx.shadowBlur = 0;
    const plane = new THREE.PlaneGeometry(s.width, s.width * row / used), uv = plane.getAttribute('uv') as THREE.BufferAttribute;
    for (let v = 0; v < uv.count; v++) uv.setXY(v, (left + uv.getX(v) * used) / width, 1 - (cy + (1 - uv.getY(v)) * row) / canvas.height);
    plane.rotateY(FACING[s.facing]).translate(s.position.x, s.position.y, s.position.z);
    planes.push(plane);
  });
  const geometry = mergeGeometries(planes, false);
  for (const p of planes) p.dispose();
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  const material = neon
    ? new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffffff })
    : new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.12, roughness: 0.8 });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = neon ? 'signs:neon' : 'signs:painted';
  if (neon) mesh.renderOrder = 3;
  return mesh;
}

export function dressPlace(group: THREE.Group, map: GrayboxMap) {
  const kit = new Kit();
  for (const [index, item] of (map.decor ?? []).entries()) {
    const y = (item.y ?? 0) + (item.onWall || item.kind === 'lights' ? 0 : groundAt(map, item.x, item.z)), scale = item.scale ?? 1;
    const frame = new THREE.Matrix4().compose(new THREE.Vector3(item.x, y, item.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), item.turn ?? 0), new THREE.Vector3(scale, scale, scale));
    const moving = new THREE.Group();
    kit.frame.copy(frame);
    DRAW[item.kind](kit, item, hash01(`${map.id}:${item.kind}:${index}`), moving);
    if (moving.children.length) { moving.position.set(item.x, y, item.z); group.add(moving); }
  }
  // Snow lies along the top of every hedge.
  kit.frame.identity();
  for (const box of map.geometry) if (map.id === 'grand-aspen' && box.id.startsWith('hedge')) kit.box(box.size.x + 0.12, 0.16, box.size.z + 0.12, 0xdfe8f2, box.position.x, box.position.y + box.size.y / 2 + 0.05, box.position.z);
  // Funhouse glass: every panel is framed in tube light, so the maze is corridors of glowing frames.
  let pane = 0;
  for (const box of map.geometry) {
    if (!box.id.startsWith('glass-')) continue;
    const { x, y, z } = box.position, along = box.size.x > box.size.z, long = along ? box.size.x : box.size.z, thick = along ? box.size.z : box.size.x;
    const tint = [0xff5ad0, 0x5ad8ff, 0xb88cff][pane++ % 3], panes = Math.max(1, Math.round(long / 1.7)), base = y - box.size.y / 2;
    for (const side of [-1, 1]) for (let i = 0; i <= panes; i++) {
      const u = -long / 2 + 0.05 + (long - 0.1) * i / panes, v = side * (thick / 2 + 0.02);
      kit.box(0.05, 2.7, 0.05, tint, x + (along ? u : v), base + 1.4, z + (along ? v : u), 0, 0, 0, 0.7);
      if (i < panes) for (const h of [0.08, 2.75]) { const m = u + (long - 0.1) / panes / 2; kit.box(along ? (long - 0.1) / panes : 0.05, 0.05, along ? 0.05 : (long - 0.1) / panes, tint, x + (along ? m : v), base + h, z + (along ? v : m), 0, 0, 0, 0.7); }
    }
  }
  if (map.decor?.length) group.add(kit.build('dressing'));
  const signs = map.signs ?? [];
  for (const mesh of [signAtlas(signs.filter(s => s.style === 'neon'), true), signAtlas(signs.filter(s => s.style !== 'neon'), false)]) if (mesh) group.add(mesh);
}
