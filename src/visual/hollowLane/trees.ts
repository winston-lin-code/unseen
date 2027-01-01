/** Autumn at its end: bare twisted trees, a few that kept their leaves, ragged hedges, banks and leaf piles. */
import * as THREE from 'three';
import { blend, type LaneKit, type Surf } from './laneKit';

const BARK = 0x3a2c22, BARK_PALE = 0x564437;
const RUST = [0x7a4420, 0x96602a, 0x84501f, 0x5c3a1e, 0xa07a34] as const;
const WOOD: Surf = { rough: 0.95, vary: 0.1 };
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** One crooked bough and everything that grows from it. Returns the tips. */
function bough(k: LaneKit, from: THREE.Vector3, way: THREE.Vector3, length: number, r: number, depth: number, tint: number, tips: THREE.Vector3[] = []): THREE.Vector3[] {
  let at = from, heading = way.clone().normalize();
  const joints = 3;
  for (let i = 0; i < joints; i++) {
    // Each joint changes its mind: that is what makes a tree look wrong at night.
    heading = heading.clone().add(V(k.between(-0.5, 0.5), k.between(-0.12, 0.34), k.between(-0.5, 0.5))).normalize();
    const to = at.clone().addScaledVector(heading, length / joints), ra = r * (1 - i / joints * 0.55), rb = r * (1 - (i + 1) / joints * 0.55);
    k.limb(at, to, ra, rb, tint, WOOD, depth > 1 ? 6 : 4);
    at = to;
    if (depth > 0 && i > 0) for (let b = 0; b < (depth > 1 ? 2 : 1); b++) bough(k, at, heading.clone().multiplyScalar(0.6).add(V(k.between(-1, 1), k.between(0, 0.7), k.between(-1, 1))), length * k.between(0.5, 0.72), rb * 0.72, depth - 1, tint, tips);
  }
  tips.push(at);
  return tips;
}

/** A trunk that fills its square footprint (0.7 m) up to `height`, with roots gripping the ground. */
function trunk(k: LaneKit, x: number, z: number, height: number, tint: number) {
  const lean = [0.05, -0.04, 0.06, 0], n = 4;
  for (let i = 0; i < n; i++) {
    const y0 = height * i / n, y1 = height * (i + 1) / n, r = (y: number) => 0.43 - 0.12 * (y / height);
    k.limb(V(x + lean[i] * 0.8, y0, z + lean[(i + 1) % 4] * 0.8), V(x + lean[(i + 1) % 4] * 0.8, y1, z + lean[(i + 2) % 4] * 0.8), r(y0), r(y1), tint, WOOD, 7);
  }
  for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2 + k.rand(); k.limb(V(x + Math.cos(a) * 0.24, 0.42, z + Math.sin(a) * 0.24), V(x + Math.cos(a) * 0.72, 0, z + Math.sin(a) * 0.72), 0.15, 0.04, tint, WOOD, 4); }
  for (let i = 0; i < 3; i++) { const a = k.rand() * 6.3, y = k.between(1, height - 1); k.limb(V(x + Math.cos(a) * 0.3, y, z + Math.sin(a) * 0.3), V(x + Math.cos(a) * 0.5, y + 0.1, z + Math.sin(a) * 0.5), 0.1, 0.06, tint, WOOD, 5); }
}

/** A tree that still has leaves: clumps fill the crown block the Unseen can sit on (`half` wide, `bottom` to `top`). */
export function crownedTree(k: LaneKit, x: number, z: number, height: number, half: number, bottom: number, top: number) {
  trunk(k, x, z, height, BARK);
  for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2 + 0.4; bough(k, V(x, height - 0.35, z), V(Math.cos(a), 1.5, Math.sin(a)), (top - height) * 0.75, 0.15, 0, BARK); }
  const base = k.pick(RUST), sway: Surf = { rough: 1, sway: [0.05, 0.035, 0.9], vary: 0.16 }, mid = (bottom + top) / 2;
  const leafy = (y: number) => blend(base, y < 0 ? 0x2c1a10 : 0xc88a3a, Math.min(0.6, Math.abs(y) * 0.55));
  const clump = (dx: number, y: number, dz: number, r: number) => k.lump(r, r * 0.74, r, (_x, yy) => leafy(yy), x + dx, y, z + dz, sway, 0.24);
  clump(0, mid, 0, half * 0.85); clump(0, top - 0.55, 0, half * 0.62);
  for (let i = 0; i < 7; i++) { const a = i / 7 * Math.PI * 2, r = half * k.between(0.4, 0.52); clump(Math.cos(a) * (half - r * 0.8), mid + k.between(-0.45, 0.4), Math.sin(a) * (half - r * 0.8), r); }
  // A few leaves still letting go at the edge.
  for (let i = 0; i < 16; i++) { const a = k.rand() * 6.3, d = half * k.between(0.8, 1.15); k.box(0.16, 0.02, 0.1, k.pick(RUST), x + Math.cos(a) * d, bottom - k.between(0, 0.9), z + Math.sin(a) * d, { rough: 1, sway: [0.12, 0.1, 1.4] }, k.rand() * 3, k.rand() * 3, k.rand() * 3); }
}

/** A dead tree: nothing but reaching limbs. */
export function bareTree(k: LaneKit, x: number, z: number, height: number, spread: number, limbs = 5, depth = 2, tint = BARK_PALE) {
  trunk(k, x, z, height, tint);
  for (let i = 0; i < limbs; i++) { const a = i / limbs * Math.PI * 2 + k.rand(); bough(k, V(x, height - 0.1 - (i % 3) * 0.35, z), V(Math.cos(a) * 1.1, k.between(0.7, 1.5), Math.sin(a) * 1.1), spread * k.between(0.8, 1.15), 0.19, depth, tint); }
}

/** A whole bare tree standing at the origin, for instancing along the edge of the world. */
export function woodsTree(k: LaneKit, seedHeight: number) {
  const tint = 0x1c1a1c, fork = V(k.between(-0.4, 0.4), seedHeight * 0.38, k.between(-0.4, 0.4));
  k.limb(V(0, 0, 0), fork, 0.34, 0.24, tint, WOOD, 5);
  for (let i = 0; i < 4; i++) { const a = i / 4 * Math.PI * 2 + k.rand(); bough(k, fork, V(Math.cos(a) * 0.8, 1.3, Math.sin(a) * 0.8), seedHeight * k.between(0.42, 0.62), 0.2, 1, tint); }
}
/** A dark fir of ragged tiers. */
export function fir(k: LaneKit, height: number) {
  const tint = 0x131c18;
  k.tube(0.14, 0.22, height * 0.2, 0x17120e, 0, height * 0.1, 0, 5);
  for (let i = 0; i < 5; i++) { const t = i / 5, r = (1 - t) * height * 0.2 + 0.25; k.tube(r * 0.12, r, height * 0.27, tint, k.between(-0.08, 0.08), height * (0.24 + t * 0.66), k.between(-0.08, 0.08), 7, { rough: 1, vary: 0.12 }, k.between(-0.06, 0.06), k.between(-0.06, 0.06)); }
}

/** The tree across the road: root plate torn up at one end, a dead crown at the other. Fills w x h x d. */
export function fallenTree(k: LaneKit, x: number, z: number, w: number, h: number, d: number) {
  const left = x - w / 2, r = Math.min(h, d) / 2;
  for (let i = 0; i < 5; i++) k.limb(V(left + w * i / 5, r + (i % 2) * 0.03, z + (i % 2 ? 0.03 : -0.03)), V(left + w * (i + 1) / 5, r + ((i + 1) % 2) * 0.03, z + ((i + 1) % 2 ? 0.03 : -0.03)), r * (1.06 - i * 0.035), r * (1.06 - (i + 1) * 0.035), i % 2 ? 0x4a382a : BARK_PALE, WOOD, 8);
  k.tube(r * 0.92, r * 0.92, 0.04, 0x9a7a4e, left + w, r, z, 8, WOOD, 0, Math.PI / 2); k.tube(r * 0.55, r * 0.55, 0.05, 0x7a5a36, left + w + 0.01, r, z, 8, WOOD, 0, Math.PI / 2);
  for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2; k.limb(V(left + 0.15, r, z), V(left - k.between(0.05, 0.35), Math.max(0.05, r + Math.sin(a) * k.between(0.5, 1)), z + Math.cos(a) * k.between(0.5, 1)), 0.16, 0.03, BARK, WOOD, 4); }
  k.lump(0.3, 0.55, 0.6, 0x3a2c20, left, r, z, WOOD, 0.3);
  for (let i = 0; i < 7; i++) bough(k, V(left + w * k.between(0.55, 0.98), r * 1.5, z + k.between(-0.2, 0.2)), V(k.between(0.2, 0.7), 1.6, k.between(-0.25, 0.25)), k.between(0.7, 1.1), 0.07, 1, BARK);
  for (let i = 0; i < 4; i++) k.lump(0.34, 0.2, 0.3, 0x4a5630, left + w * k.between(0.1, 0.8), h - 0.02, z + k.between(-0.2, 0.2), { rough: 1 }, 0.3);
}

/** An unclipped hedge, half its leaves gone brown. Fills its box. */
export function hedge(k: LaneKit, x: number, z: number, w: number, h: number, d: number) {
  const green = k.pick([0x3c4a26, 0x414a22, 0x354428]), leaf = () => blend(green, k.pick([0x8a5a22, 0x5c6a30, 0x2a3018]), k.rand() * 0.75), long = Math.max(w, d);
  k.ragged(w * 0.97, h, d * 0.94, 0.42, 0.1, (px, y, pz) => blend(blend(0x1c2014, green, Math.min(1, y / h + 0.65)), 0x8a6a2c, Math.max(0, Math.sin(px * 1.7 + pz * 2.3) * 0.35)), x, h / 2, z, { rough: 1, vary: 0 });
  for (let i = 0; i < long * 7; i++) {
    const u = (k.rand() - 0.5) * long * 0.96, v = k.pick([-1, 1]) * (Math.min(w, d) / 2 - 0.03), high = k.rand() < 0.45, y = high ? h - 0.05 : k.between(0.15, h), out = high ? v * k.rand() : v;
    k.lump(0.17, 0.13, 0.17, leaf(), x + (w > d ? u : out), y, z + (w > d ? out : u), { rough: 1, sway: [0.015, 0.015, 2] }, 0.35, 0);
  }
  for (let i = 0; i < long * 1.6; i++) { const u = (k.rand() - 0.5) * long * 0.9, px = x + (w > d ? u : 0), pz = z + (w > d ? 0 : u); k.limb(V(px, h - 0.1, pz), V(px + k.between(-0.15, 0.15), h + k.between(0.12, 0.34), pz + k.between(-0.15, 0.15)), 0.018, 0.008, BARK, WOOD, 3); }
}

/** A bank of earth with dead grass along its top. Fills its box. */
export function bank(k: LaneKit, x: number, z: number, w: number, h: number, d: number) {
  k.ragged(w, h, d, 0.55, 0.11, (px, y, pz) => blend(y > h * 0.22 ? 0x46502c : 0x3c3022, 0x6a5a34, 0.5 + 0.5 * Math.sin(px * 0.9 + pz * 1.7 + y * 2)), x, h / 2, z, { rough: 1, vary: 0 }, 0.2);
  for (let i = 0; i < w * 5; i++) grass(k, x + (k.rand() - 0.5) * w * 0.97, h - 0.05, z + (k.rand() - 0.5) * d * 0.85, k.between(0.2, 0.42));
  for (let i = 0; i < w * 0.5; i++) k.lump(0.2, 0.15, 0.16, 0x5a5a54, x + (k.rand() - 0.5) * w, k.between(0.05, h * 0.6), z + k.pick([-1, 1]) * d * 0.47, WOOD, 0.3, 0);
}

/** A tuft of dead grass: three crossed blades. */
export function grass(k: LaneKit, x: number, y: number, z: number, h: number) {
  const tint = k.pick([0x6e6236, 0x4c5630, 0x7a6a3a]), a = k.rand() * 3;
  for (let i = 0; i < 3; i++) k.flat([[-0.05, 0], [0.05, 0], [0.09 * (i - 1), h * (1 - i * 0.15)]], tint, x, y, z, { rough: 1, sway: [0.03, 0.02, 1.7] }, a + i * 1.05);
}

/** Leaves blown into a heap: low enough to wade through. */
export function leafPile(k: LaneKit, x: number, z: number, r: number, y = 0) {
  k.lump(r, 0.1 + r * 0.1, r * 0.86, () => k.pick(RUST), x, y + 0.01, z, { rough: 1, vary: 0 }, 0.2, 2);
  for (let i = 0; i < 22 * r; i++) { const a = k.rand() * 6.3, d = r * (0.25 + k.rand() ** 0.7 * 1.1); leaf(k, x + Math.cos(a) * d, y + 0.02 + Math.max(0, 1 - d / r) * 0.16, z + Math.sin(a) * d); }
}
export function leaf(k: LaneKit, x: number, y: number, z: number) {
  const s = k.between(0.07, 0.12);
  k.flat([[-s, 0], [0, -s * 0.55], [s, 0], [0, s * 0.55]], k.pick(RUST), x, y, z, { rough: 1, vary: 0.2 }, 0, -Math.PI / 2 + k.between(-0.35, 0.35), k.rand() * 6.3);
}

export function boulder(k: LaneKit, x: number, y: number, z: number, w: number, h: number, d: number) {
  k.lump(w * 0.6, h * 0.66, d * 0.6, (_x, yy) => blend(0x4c4e4c, yy > h * 0.3 ? 0x5c6648 : 0x3a3a3a, 0.45), x, y - h * 0.06, z, WOOD, 0.16);
}
