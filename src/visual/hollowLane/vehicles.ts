/** The five abandoned vehicles. Each fills the footprint the server gives it, no more and no less: +x is forward. */
import * as THREE from 'three';
import { blend, type LaneKit, type Surf } from './laneKit';

type Point = readonly [number, number];
const PAINT: Surf = { rough: 0.34, metal: 0.25, vary: 0.02 }, GLASS: Surf = { rough: 0.1, metal: 0.4, vary: 0 }, CHROME: Surf = { rough: 0.28, metal: 0.7, vary: 0 }, RUBBER: Surf = { rough: 0.9, vary: 0 };
const PANE = 0x141c26, TYRE = 0x121315, STEEL = 0x9ea2a4, TRIM = 0x1b1d20;

/** A side outline whose lower edge is cut away over the wheels. `top` runs from the front bumper back to the rear one. */
function side(from: number, to: number, sill: number, wheels: readonly number[], arch: number, top: readonly Point[]): Point[] {
  const out: Point[] = [[from, sill]];
  for (const w of wheels) for (let i = 0; i <= 6; i++) { const a = Math.PI - i / 6 * Math.PI; out.push([w + Math.cos(a) * arch, Math.max(sill, 0.36 + Math.sin(a) * arch)]); }
  return [...out, [to, sill], ...top];
}

function wheels(k: LaneKit, at: readonly number[], r: number, half: number, hub = STEEL) {
  for (const x of at) for (const s of [-1, 1]) {
    k.bar(r, 0.24, TYRE, x, r, s * (half - 0.13), 'z', 14, RUBBER);
    k.bar(r * 0.55, 0.26, hub, x, r, s * (half - 0.13), 'z', 8, CHROME);
    k.bar(r * 0.16, 0.28, TRIM, x, r, s * (half - 0.13), 'z', 6, CHROME);
    k.box(r * 2.2, r * 1.5, 0.02, 0x08090a, x, r * 1.15, s * (half - 0.28), RUBBER);
  }
}
function lamps(k: LaneKit, x: number, y: number, half: number, colour: number, glow: number, lamp: Surf['lamp'], r = 0.12) {
  for (const s of [-1, 1]) { k.bar(r + 0.035, 0.05, STEEL, x, y, s * half, 'x', 10, CHROME); k.bar(r, 0.07, colour, x, y, s * half, 'x', 10, { glow, lamp, vary: 0 }); }
}

/** A family car stopped mid-street: driver's door open, the light inside still on. */
export function sedan(k: LaneKit) {
  const body = 0x2f6672, dark = blend(body, 0x000000, 0.35);
  k.slab(side(-2.28, 2.28, 0.3, [-1.42, 1.42], 0.46, [[2.3, 0.64], [2.22, 0.98], [1.0, 1.1], [-1.72, 1.13], [-2.24, 1.08], [-2.3, 0.62]]), 1.94, body, 0, 0, 0, PAINT);
  wheels(k, [-1.42, 1.42], 0.37, 0.99);
  // Glasshouse: dark glass with painted pillars and roof round it.
  k.slab([[-1.62, 1.1], [-1.18, 1.72], [0.22, 1.74], [0.98, 1.08]], 1.6, PANE, 0, 0, 0, GLASS);
  k.slab([[-1.2, 1.7], [-1.05, 1.79], [0.1, 1.81], [0.28, 1.72]], 1.7, body, 0, 0, 0, PAINT);
  for (const s of [-1, 1]) {
    const post = (a: Point, b: Point, r: number) => k.limb(new THREE.Vector3(a[0], a[1], s * 0.82), new THREE.Vector3(b[0], b[1], s * 0.8), r, r, body, PAINT, 4);
    post([-1.64, 1.1], [-1.16, 1.76], 0.06); post([-0.42, 1.1], [-0.4, 1.76], 0.045); post([1.0, 1.08], [0.22, 1.77], 0.045);
    k.box(4.2, 0.05, 0.03, STEEL, 0, 0.82, s * 0.975, CHROME); k.box(3.4, 0.14, 0.03, dark, 0, 0.36, s * 0.965, PAINT);
    for (const x of [-0.35, 0.5]) k.box(0.18, 0.035, 0.04, STEEL, x, 0.98, s * 0.985, CHROME);
    k.box(0.02, 0.62, 0.02, TRIM, -0.42, 0.74, s * 0.972, RUBBER); k.box(0.1, 0.1, 0.16, body, 0.86, 1.18, s * 0.94, PAINT);
  }
  for (const [x, w] of [[2.27, 1.9], [-2.27, 1.9]]) k.box(0.12, 0.16, w, STEEL, x, 0.52, 0, CHROME);
  k.box(0.04, 0.18, 1.1, TRIM, 2.28, 0.8, 0, RUBBER); for (let i = 0; i < 5; i++) k.box(0.05, 0.02, 1.08, STEEL, 2.285, 0.74 + i * 0.035, 0, CHROME);
  lamps(k, 2.27, 0.84, 0.74, 0xffe6b4, 1.5, 'car'); for (const s of [-1, 1]) k.box(0.04, 0.14, 0.34, 0xc01c14, -2.27, 0.86, s * 0.74, { glow: 0.9, lamp: 'car', vary: 0 });
  k.box(0.02, 0.12, 0.34, 0xc8c4b0, -2.35, 0.52, 0); k.box(0.02, 0.12, 0.34, 0xc8c4b0, 2.35, 0.52, 0);
  // The open door: what it uncovers, and the door itself.
  k.box(0.9, 0.62, 0.02, 0x3a2a1c, 0.33, 0.74, -0.985, { glow: 0.22, lamp: 'car', vary: 0 }); k.box(0.78, 0.4, 0.02, 0xffc98a, 0.34, 1.36, -0.812, { glow: 0.55, lamp: 'car', vary: 0 });
  k.box(0.34, 0.2, 0.03, 0x54402c, 0.16, 0.66, -0.995); k.box(0.12, 0.55, 0.03, 0x54402c, -0.02, 0.9, -0.995);
  const hinge = 0.85, open = 0.5, c = Math.cos(open), s = Math.sin(open);
  k.box(0.92, 0.7, 0.07, body, hinge - c * 0.46, 0.72, -0.98 - s * 0.46, PAINT, 0, -open); k.box(0.74, 0.5, 0.03, 0x4a3826, hinge - c * 0.46 + s * 0.045, 0.72, -0.98 - s * 0.46 + c * 0.045, undefined, 0, -open);
  k.box(0.06, 0.62, 0.05, body, hinge - c * 0.9, 1.38, -0.98 - s * 0.9, PAINT, 0, -open); k.box(0.9, 0.05, 0.05, body, hinge - c * 0.46, 1.68, -0.98 - s * 0.46, PAINT, 0, -open); k.box(0.84, 0.56, 0.015, PANE, hinge - c * 0.46, 1.38, -0.98 - s * 0.46, GLASS, 0, -open);
}

/** A farm pickup with the last load of pumpkins still in the back. */
export function pickup(k: LaneKit) {
  const body = 0x8a3826, rust = 0x5a2a16;
  k.slab(side(-2.28, 2.28, 0.34, [-1.4, 1.45], 0.5, [[2.3, 0.7], [2.24, 1.08], [1.3, 1.18], [-2.28, 1.16]]), 1.94, body, 0, 0, 0, { ...PAINT, rough: 0.5 });
  wheels(k, [-1.4, 1.45], 0.41, 0.99, 0xb8a888);
  k.slab([[-0.02, 1.15], [0.05, 1.82], [0.98, 1.84], [1.38, 1.15]], 1.62, PANE, 0, 0, 0, GLASS);
  k.slab([[0, 1.8], [0.06, 1.92], [0.92, 1.93], [1.06, 1.82]], 1.76, body, 0, 0, 0, PAINT);
  for (const s of [-1, 1]) {
    for (const [a, b] of [[[0, 1.15], [0.03, 1.86]], [[1.4, 1.15], [1, 1.87]]] as const) k.limb(new THREE.Vector3(a[0], a[1], s * 0.83), new THREE.Vector3(b[0], b[1], s * 0.81), 0.06, 0.05, body, PAINT, 4);
    k.box(4.1, 0.09, 0.03, rust, 0, 0.5, s * 0.972); k.box(0.16, 0.04, 0.04, STEEL, 0.3, 1.02, s * 0.985, CHROME); k.box(0.02, 0.66, 0.02, TRIM, 1.28, 0.8, s * 0.972); k.box(0.02, 0.66, 0.02, TRIM, 0.02, 0.8, s * 0.972);
    k.box(2.2, 0.07, 0.1, blend(body, 0xffffff, 0.12), -1.15, 1.19, s * 0.92, PAINT);
  }
  k.box(2.1, 0.04, 1.7, 0x1c1410, -1.16, 1.12, 0); k.box(0.07, 0.07, 1.9, blend(body, 0xffffff, 0.12), -2.24, 1.19, 0, PAINT);
  for (const x of [2.29, -2.29]) k.box(0.1, 0.14, 1.9, x > 0 ? STEEL : 0x6a6e70, x, 0.56, 0, CHROME);
  k.box(0.04, 0.24, 1.2, TRIM, 2.28, 0.86, 0); for (let i = 0; i < 7; i++) k.box(0.05, 0.22, 0.03, STEEL, 2.29, 0.86, -0.48 + i * 0.16, CHROME);
  lamps(k, 2.27, 0.88, 0.78, 0xd8d0b8, 0.06, 'steady', 0.11);
  for (let i = 0; i < 15; i++) { const r = k.between(0.17, 0.27), x = -2.02 + (i % 5) * 0.43 + k.between(-0.05, 0.05), z = (Math.floor(i / 5) - 1) * 0.55 + k.between(-0.08, 0.08); pumpkin(k, x, 1.12 + r * 0.72 + (i % 4 === 1 ? 0.12 : 0), z, r); }
}

/** An uncut pumpkin, centre at (x, y, z). */
export function pumpkin(k: LaneKit, x: number, y: number, z: number, r: number, tint = k.pick([0xc8641a, 0xb85414, 0xd47a24])) {
  const geometry = new THREE.SphereGeometry(r, 10, 6), at = geometry.getAttribute('position');
  for (let i = 0; i < at.count; i++) { const a = Math.atan2(at.getZ(i), at.getX(i)), rib = 1 + 0.07 * Math.cos(a * 5); at.setXYZ(i, at.getX(i) * rib * 1.1, at.getY(i) * 0.82, at.getZ(i) * rib * 1.1); }
  k.add(geometry, tint, x, y, z, 0, k.rand() * 3, 0, { rough: 0.6, vary: 0.12 });
  k.tube(r * 0.1, r * 0.18, r * 0.5, 0x55602c, x, y + r * 0.95, z, 5, undefined, k.between(-0.4, 0.4));
}

/** A removal truck with somebody's home half loaded. */
export function removalTruck(k: LaneKit) {
  const box = 0xb9b2a0, cab = 0x34506e;
  k.slab([[-2.4, 0.78], [1.02, 0.78], [1.02, 2.08], [2.0, 2.08], [2.1, 2.3], [2.1, 2.9], [-2.4, 2.9]], 2.3, box, 0, 0, 0, { rough: 0.55, metal: 0.1, vary: 0.01 });
  k.box(3.3, 0.16, 2.0, TRIM, -0.7, 0.68, 0); wheels(k, [-1.5, 1.55], 0.44, 1.13);
  k.slab(side(0.98, 2.38, 0.4, [1.55], 0.5, [[2.4, 0.95], [2.32, 1.22], [1.98, 2.06], [1.0, 2.06]]), 2.16, cab, 0, 0, 0, PAINT);
  k.slab([[2.37, 1.26], [2.33, 1.28], [2.05, 1.98], [2.09, 1.98]], 1.86, PANE, 0.02, 0, 0, GLASS);
  for (const s of [-1, 1]) {
    k.flat([[1.12, 1.24], [2.16, 1.24], [1.92, 1.9], [1.12, 1.9]], PANE, 0, 0, s * 1.086, GLASS); k.box(0.16, 0.04, 0.04, STEEL, 1.22, 1.12, s * 1.1, CHROME); k.box(0.05, 0.34, 0.14, TRIM, 2.2, 1.5, s * 1.2);
    k.box(3.2, 0.42, 0.02, cab, -0.72, 1.62, s * 1.155, PAINT); k.box(3.2, 0.09, 0.02, 0xc07a34, -0.72, 1.3, s * 1.155, PAINT); for (const x of [-2.3, -1.2, -0.1, 0.95]) k.box(0.05, 2.0, 0.02, blend(box, 0, 0.25), x, 1.84, s * 1.157);
    k.box(0.06, 0.14, 0.2, 0xa01c14, -2.41, 0.9, s * 0.98, { glow: 0.12 });
    k.box(0.05, 0.08, 0.05, 0xffa030, 2.1, 2.78, s * 0.9, { glow: 0.2 });
  }
  lamps(k, 2.37, 0.82, 0.84, 0xd8d0b8, 0.06, 'steady', 0.12); k.box(0.1, 0.2, 2.1, 0x6a6e70, 2.36, 0.5, 0, CHROME); k.box(0.03, 0.2, 1.2, TRIM, 2.39, 1.0, 0);
  // The open back: a dark hold, a rolled-up door, a mattress, a lamp and boxes.
  k.box(0.02, 1.86, 2.02, 0x0a0a0c, -2.415, 1.82, 0, { rough: 1 }); k.bar(0.12, 2.02, STEEL, -2.4, 2.72, 0, 'z', 8, CHROME);
  k.box(0.05, 1.5, 0.9, 0x8f8a86, -2.43, 1.62, 0.5); for (let i = 0; i < 4; i++) k.box(0.02, 0.03, 0.88, 0x5f6c8a, -2.46, 1.1 + i * 0.34, 0.5);
  for (const [y, z, w, h] of [[1.08, -0.5, 0.8, 0.48], [1.5, -0.42, 0.6, 0.36], [1.84, -0.56, 0.46, 0.3]]) { k.box(0.06, h, w, 0x94713f, -2.43, y, z); k.box(0.02, h, 0.06, 0xb89a62, -2.465, y, z); }
  // The ramp, flat to the road, and what fell off it.
  k.box(2.3, 0.05, 1.2, 0x8a8f92, -3.52, 0.36, 0, { rough: 0.5, metal: 0.5 }, 0, 0, 0.29); for (let i = 0; i < 6; i++) k.box(0.04, 0.03, 1.16, 0x5a5f62, -4.4 + i * 0.35, 0.12 + i * 0.105, 0, undefined, 0, 0, 0.29);
}

/** The school bus: lights on, door open, warning lamps still going, nobody aboard. */
export function schoolBus(k: LaneKit) {
  const Y = 0xd08a12, L = 4.64, axles = [-2.9, 2.75];
  k.slab(side(-4.62, 4.62, 0.36, axles, 0.6, [[4.64, 1.56], [-4.64, 1.56]]), 2.5, Y, 0, 0, 0, { ...PAINT, rough: 0.42 });
  wheels(k, axles, 0.5, 1.25, 0x6a6e70);
  k.box(9.1, 0.78, 2.36, PANE, 0, 1.92, 0, GLASS);
  k.slab([[-1.25, 2.28], [1.25, 2.28], [1.25, 2.56], [1.0, 2.8], [0.55, 2.9], [-0.55, 2.9], [-1.0, 2.8], [-1.25, 2.56]], 9.28, (_x, y) => (y > 2.6 ? 0xd8d2c0 : Y), 0, 0, 0, { rough: 0.5, vary: 0 }, Math.PI / 2);
  for (const s of [-1, 1]) {
    for (let i = 0; i <= 10; i++) k.box(i % 10 ? 0.11 : 0.2, 0.78, 0.07, Y, -4.52 + i * 0.904, 1.92, s * 1.21, PAINT);
    k.box(9.2, 0.03, 0.03, TRIM, 0, 1.94, s * 1.2); for (const y of [0.74, 1.08, 1.42]) k.box(9.26, 0.055, 0.03, 0x17181a, 0, y, s * 1.262, { rough: 0.5 });
    // A few windows lit by the one lamp left on inside; seat backs against it.
    for (const i of s > 0 ? [5, 6, 7] : [4, 5, 6, 7]) { const x = -4.07 + i * 0.904; k.box(0.78, 0.6, 0.015, 0xffcf8a, x, 1.96, s * 1.186, { glow: i === 6 ? 0.85 : 0.4, lamp: 'bus', vary: 0 }); k.box(0.36, 0.3, 0.015, 0x2a1a12, x - 0.1, 1.74, s * 1.196, { glow: 0.06 }); }
  }
  // Front.
  k.box(0.04, 0.96, 2.1, PANE, L, 1.98, 0, GLASS); k.box(0.06, 1.0, 0.07, Y, L + 0.01, 1.98, 0, PAINT); k.box(0.05, 0.5, 1.5, 0x17181a, L, 0.86, 0); for (let i = 0; i < 6; i++) k.box(0.03, 0.03, 1.44, 0x54585a, L + 0.03, 0.68 + i * 0.075, 0, CHROME);
  for (const x of [L, -L]) { k.box(0.16, 0.24, 2.46, 0x17181a, x, 0.5, 0, { rough: 0.6 }); k.box(0.03, 0.2, 1.3, 0x17181a, x, 2.62, 0); for (const s of [-1, 1]) for (const [z, c, glow] of [[1.0, 0xd81c12, 0.25], [0.78, 0xff9a1e, 1.5]] as const) k.bar(0.09, 0.06, c, x, 2.6, s * z, 'x', 10, { glow, lamp: 'beacon', vary: 0 }); }
  lamps(k, L, 0.9, 0.98, 0xffe2a8, 1.3, 'bus', 0.15);
  for (const s of [-1, 1]) { k.box(0.05, 0.16, 0.26, 0xb81a12, -L, 0.95, s * 1.0, { glow: 0.5, lamp: 'bus' }); k.box(0.3, 0.05, 0.05, TRIM, L + 0.1, 2.2, s * 1.2); k.box(0.06, 0.4, 0.16, TRIM, L + 0.22, 1.98, s * 1.24); }
  // Kerb side: the folding door stands open on lit steps.
  k.box(0.86, 1.9, 0.02, 0xffc680, 3.72, 1.38, 1.262, { glow: 0.5, lamp: 'bus', vary: 0 }); for (let i = 0; i < 3; i++) k.box(0.84, 0.05, 0.03, 0x2a2018, 3.72, 0.52 + i * 0.3, 1.275); k.box(0.08, 1.2, 0.02, 0x3a2a1c, 3.5, 1.5, 1.276); k.box(0.3, 0.5, 0.02, 0x3a2a1c, 3.9, 1.75, 1.276);
  for (const s of [-1, 1]) { k.box(0.09, 1.96, 0.3, Y, 3.72 + s * 0.46, 1.38, 1.36, PAINT); k.box(0.1, 1.3, 0.18, PANE, 3.72 + s * 0.46, 1.6, 1.37, GLASS); }
  // Road side: the stop arm is out. Rear: the emergency door never closed.
  k.bar(0.25, 0.04, 0xb81822, 2.3, 1.7, -1.56, 'x', 8, { glow: 0.25, lamp: 'beacon' }); k.box(0.05, 0.05, 0.3, STEEL, 2.3, 1.7, -1.38, CHROME); k.box(0.05, 0.06, 0.3, 0xe8e4da, 2.325, 1.7, -1.56, { glow: 0.1 });
  k.box(0.03, 1.66, 0.9, 0x1a1410, -L - 0.02, 1.42, 0.1); k.box(0.02, 0.5, 0.7, 0xffc680, -L - 0.035, 1.95, 0.1, { glow: 0.35, lamp: 'bus', vary: 0 }); k.box(0.86, 1.7, 0.06, Y, -L - 0.3, 1.42, -0.55, PAINT, 0, 0.9); k.box(0.02, 0.7, 0.7, PANE, -L - 0.03, 1.95, -0.85, GLASS);
}

/** The ice cream van: the one warm, sweet thing on the street, and nobody is serving. */
export function iceCreamVan(k: LaneKit) {
  const cream = 0xe6dcc6, pink = 0xd6708e, mint = 0x7fb8a2, warm = 0xffdcae;
  k.slab(side(-2.18, 2.18, 0.34, [-1.4, 1.42], 0.5, [[2.2, 1.0], [2.14, 1.36], [1.82, 2.5], [1.66, 2.6], [-2.08, 2.6], [-2.2, 2.46]]), 2.06, cream, 0, 0, 0, { rough: 0.38, metal: 0.05, vary: 0 });
  wheels(k, [-1.4, 1.42], 0.4, 1.05, pink);
  k.slab([[2.16, 1.4], [2.12, 1.42], [1.83, 2.4], [1.87, 2.4]], 1.84, PANE, 0.02, 0, 0, GLASS);
  for (const s of [-1, 1]) {
    k.slab(side(-2.18, 2.18, 0.34, [-1.4, 1.42], 0.5, [[2.19, 0.98], [-2.19, 0.98]]), 0.02, pink, 0, 0, s * 1.036, PAINT);
    for (let i = 0; i < 11; i++) k.bar(0.2, 0.022, pink, -1.99 + i * 0.398, 0.98, s * 1.036, 'z', 10, PAINT); // the scalloped edge of spilled ice cream
    k.box(4.1, 0.05, 0.02, mint, -0.1, 2.46, s * 1.038, PAINT); k.flat([[1.12, 1.4], [1.98, 1.4], [1.72, 2.2], [1.12, 2.2]], PANE, 0, 0, s * 1.042, GLASS);
  }
  // The hatch, bright inside: shelves, the soft-serve machine, a stack of cones, a scoop left in its tub.
  const z = 1.04;
  k.box(2.24, 1.06, 0.015, warm, -0.55, 1.72, z, { glow: 0.95, lamp: 'truck', vary: 0 }); k.box(2.24, 0.3, 0.015, 0xffb86a, -0.55, 1.34, z + 0.005, { glow: 0.5, lamp: 'truck', vary: 0 });
  for (const [x, y, w, h, c] of [[-1.2, 1.56, 0.34, 0.62, 0x7f8a90], [-1.2, 1.92, 0.4, 0.14, 0xb85a72], [-0.72, 1.46, 0.1, 0.42, 0xa06a34], [-0.56, 1.42, 0.1, 0.34, 0xa06a34], [0.1, 1.42, 0.3, 0.34, 0x5a8a7a], [-0.3, 2.06, 1.1, 0.03, 0x6a4a34], [-0.6, 2.13, 0.12, 0.12, 0xa83a44], [-0.35, 2.13, 0.1, 0.13, 0x4a6a92], [-0.1, 2.13, 0.12, 0.12, 0xa88a3a]] as const) k.box(w, h, 0.012, c, x, y, z + 0.012, { glow: 0.28, lamp: 'truck', vary: 0 });
  for (const x of [-1.7, 0.6]) k.box(0.07, 1.16, 0.06, mint, x, 1.72, z + 0.01, PAINT); k.box(2.38, 0.07, 0.06, mint, -0.55, 2.27, z + 0.01, PAINT); k.box(2.5, 0.06, 0.26, 0xd8d4cc, -0.55, 1.17, z + 0.1, CHROME);
  for (let i = 0; i < 8; i++) k.box(0.31, 0.04, 0.62, i % 2 ? 0xe8e0d0 : pink, -1.63 + i * 0.308, 2.36, z + 0.27, { glow: 0.1, lamp: 'truck', vary: 0 }, 0.32); for (let i = 0; i < 8; i++) k.flat([[-0.15, 0], [0.15, 0], [0, -0.14]], i % 2 ? 0xe8e0d0 : pink, -1.63 + i * 0.308, 2.27, z + 0.56, { glow: 0.1, lamp: 'truck', vary: 0 });
  // The far side is shut, a painted cone on it.
  k.box(2.24, 1.06, 0.02, blend(cream, 0, 0.12), -0.55, 1.72, -z - 0.005, { rough: 0.5 }); k.flat([[-0.17, 0.2], [0.17, 0.2], [0, -0.4]], 0xa8743a, -0.55, 1.6, -z - 0.03, undefined, Math.PI); k.bar(0.2, 0.02, pink, -0.55, 1.92, -z - 0.03, 'z', 12);
  // Lolly pictures by the hatch.
  for (let i = 0; i < 6; i++) { const x = 0.78 + (i % 2) * 0.24, y = 1.95 - Math.floor(i / 2) * 0.32, c = [0xd84a4a, 0xe0b03a, 0x5a9ac0, 0x8a5ab0, 0x6ab07a, 0xe08a3a][i]; k.box(0.13, 0.19, 0.015, c, x, y, z + 0.004, { rough: 0.5 }); k.box(0.03, 0.07, 0.015, 0xd0b080, x, y - 0.13, z + 0.004); }
  lamps(k, 2.16, 0.74, 0.78, 0xffe2a8, 0.7, 'truck', 0.13); k.box(0.1, 0.16, 2.0, STEEL, 2.17, 0.46, 0, CHROME); k.box(0.1, 0.16, 2.0, STEEL, -2.17, 0.46, 0, CHROME); for (const s of [-1, 1]) k.box(0.04, 0.2, 0.14, 0xb81a12, -2.2, 0.9, s * 0.9, { glow: 0.5, lamp: 'truck' });
  for (let i = 0; i < 12; i++) k.lump(0.045, 0.045, 0.045, [0xff6a5a, 0xffc24a, 0x8affc0, 0x7ac0ff][i % 4], -1.95 + i * 0.34, 2.64, 1.0, { glow: 1.5, lamp: 'truck', vary: 0 }, 0, 0);
  // The giant cone: seen from the far end of the street.
  k.tube(0.5, 0.06, 1.35, 0xb8803c, -0.3, 3.3, 0, 12, { rough: 0.7, glow: 0.05, lamp: 'truck' }); for (let i = 0; i < 5; i++) k.tube(0.16 + i * 0.085, 0.14 + i * 0.085, 0.04, 0x8a5a26, -0.3, 2.9 + i * 0.22, 0, 12); k.tube(0.56, 0.5, 0.2, 0xc8924a, -0.3, 4.02, 0, 12, { glow: 0.06, lamp: 'truck' });
  for (const [x, y, zz, r, c] of [[-0.58, 4.28, 0.1, 0.38, 0xf2a8bc], [0, 4.28, -0.08, 0.38, 0xf6ead2], [-0.3, 4.66, 0.02, 0.36, 0x7a4a2c]] as const) k.lump(r, r * 0.92, r, c, x, y, zz, { rough: 0.5, glow: 0.34, lamp: 'truck', vary: 0 }, 0.06, 2);
  k.lump(0.11, 0.11, 0.11, 0xd81c26, -0.28, 5.06, 0, { rough: 0.3, glow: 0.9, lamp: 'truck', vary: 0 }, 0, 1); k.bar(0.16, 0.3, mint, 1.35, 2.78, 0, 'x', 10, PAINT);
}
