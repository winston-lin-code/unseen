/** The street itself: kerbs, drains and patched tarmac, fences, the playground, and the few things people dropped. */
import * as THREE from 'three';
import type { GrayboxMap, MapBox } from '../../../shared/maps/types';
import { groundAt } from '../../../shared/maps/mapRules';
import { blend, type LaneKit, type Surf } from './laneKit';
import { sweet } from './houses';
import { MAILBOXES } from './landmarks';
import { grass, leaf, leafPile } from './trees';

const WOOD: Surf = { rough: 0.85, vary: 0.16 }, IRON: Surf = { rough: 0.45, metal: 0.5 }, STONE: Surf = { rough: 0.95, vary: 0.1 }, CLOTH: Surf = { rough: 1 };
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** A run of boards, no two the same height, on rails: as closed as the wall it stands for. */
function fence(k: LaneKit, b: MapBox, style: 'boards' | 'pickets') {
  const alongX = b.size.x > b.size.z, long = alongX ? b.size.x : b.size.z, h = b.size.y, n = Math.max(2, Math.round(long / (style === 'boards' ? 0.25 : 0.2))), step = long / n;
  k.at(b.position.x, b.position.y - h / 2, b.position.z, alongX ? 0 : Math.PI / 2);
  for (let i = 0; i < n; i++) {
    const u = -long / 2 + (i + 0.5) * step, top = h - (style === 'boards' ? k.rand() * 0.14 : (i % 2) * 0.07), lean = k.rand() > 0.93 ? k.between(-0.06, 0.06) : 0;
    const tint = style === 'boards' ? k.pick([0x6e6554, 0x7d7461, 0x5c5548]) : [0x7a5046, 0x8c7e58, 0x56697a][Math.floor(i / 6) % 3];
    if (style === 'boards') k.box(step * 0.97, top, 0.045, tint, u, top / 2, 0, WOOD, 0, 0, lean);
    else k.slab([[-step * 0.46, 0], [step * 0.46, 0], [step * 0.46, top - 0.1], [0, top], [-step * 0.46, top - 0.1]], 0.05, tint, u, 0, 0, WOOD, 0, 0, lean);
  }
  for (const y of [h * 0.25, h * 0.75]) k.box(long, 0.09, 0.06, 0x574f42, 0, y, -0.05, WOOD);
  for (let i = 0; i <= Math.max(1, Math.round(long / 2.6)); i++) k.box(0.13, h + 0.05, 0.13, 0x4e473b, -long / 2 + long * i / Math.max(1, Math.round(long / 2.6)), h / 2, -0.02, WOOD);
  for (let i = 0; i < long * 1.3; i++) { const s = k.pick([-1, 1]); grass(k, (k.rand() - 0.5) * long, 0, s * k.between(0.08, 0.22), k.between(0.14, 0.34)); }
}

/** Concrete barriers under striped planks; the amber lamps on top still blink. */
function barricade(k: LaneKit, b: MapBox, stripe: number, lamps: number) {
  const long = b.size.z, h = b.size.y, d = b.size.x, n = Math.max(2, Math.round(long / 1.9)), step = long / n;
  k.at(b.position.x, 0, b.position.z, Math.PI / 2);
  for (let i = 0; i < n; i++) k.slab([[-d / 2, 0], [d / 2, 0], [d / 2, 0.16], [d * 0.24, 0.3], [d * 0.18, h * 0.66], [-d * 0.18, h * 0.66], [-d * 0.24, 0.3], [-d / 2, 0.16]], step - 0.05, 0x8a8880, -long / 2 + (i + 0.5) * step, 0, 0, STONE, Math.PI / 2);
  for (let i = 0; i < Math.round(long / 0.36); i++) k.slab([[-0.18, -0.15], [0.02, -0.15], [0.18, 0.15], [-0.02, 0.15]], 0.06, i % 2 ? 0xd8d2c2 : stripe, -long / 2 + (i + 0.5) * 0.36, h - 0.17, 0, { rough: 0.5 });
  k.box(long, 0.3, 0.045, 0xc4beae, 0, h - 0.17, 0, { rough: 0.5 });
  for (let i = 0; i < lamps; i++) { const x = lamps > 1 ? -long / 2 + 0.5 + i * (long - 1) / (lamps - 1) : 0; k.box(0.16, 0.1, 0.12, 0x2a2a28, x, h + 0.03, 0); k.bar(0.085, 0.07, 0xffa31a, x, h + 0.16, 0, 'z', 10, { glow: 1.7, lamp: 'beacon', vary: 0 }); k.bar(0.1, 0.05, 0x3a2a10, x, h + 0.16, 0, 'z', 10); }
}

function playground(k: LaneKit, map: GrayboxMap) {
  const box = (id: string) => map.geometry.find((b) => b.id === id)!, red = 0xa04434, blue = 0x3f6a86, gold = 0xb8903a;
  for (const id of ['swing-post-west', 'swing-post-east']) {
    // End frames are climbing ladders: solid to the touch, and they look it.
    const b = box(id), w = b.size.z, h = b.size.y; k.at(b.position.x, 0, b.position.z, Math.PI / 2);
    for (const s of [-1, 1]) { k.limb(V(s * w * 0.46, 0, 0), V(s * w * 0.3, h, 0), 0.07, 0.06, red, { rough: 0.5 }, 8); k.box(0.5, 0.05, 0.5, 0x6a6a66, s * w * 0.46, 0.02, 0, STONE); }
    for (let i = 1; i < 10; i++) { const y = i * h / 10; k.bar(0.045, w * (0.92 - 0.32 * y / h), i % 2 ? gold : blue, 0, y, 0, 'x', 6, { rough: 0.5 }); } for (let i = -2; i <= 2; i++) k.box(0.05, h, 0.05, blend(red, 0, 0.3), i * w * 0.13, h / 2, 0, { rough: 0.5 });
  }
  const beam = box('swing-beam'); k.at(beam.position.x, 0, beam.position.z); k.bar(0.075, beam.size.x, red, 0, beam.position.y, 0, 'x', 8, { rough: 0.5 });
  for (const [id, reach, speed] of [['swing-seat-a', 0.42, 1.55], ['swing-seat-b', 0.1, 1.45]] as const) {
    const s = box(id), x = s.position.x - beam.position.x, top = beam.position.y;
    // One swing still moves. Chains lean further the lower they hang.
    for (const c of [-1, 1]) for (let i = 0; i < 9; i++) { const y = s.position.y + (i + 0.5) * (top - s.position.y) / 9; k.box(0.022, (top - s.position.y) / 9, 0.022, 0x8a8e90, x + c * 0.3, y, 0, { ...IRON, sway: [0, reach * (1 - (y - s.position.y) / (top - s.position.y)), speed] }); }
    k.box(0.68, 0.05, 0.26, 0x1c1a1a, x, s.position.y, 0, { rough: 0.6, sway: [0, reach, speed] });
  }
  const ring = box('merry-go-round'); k.at(ring.position.x, 0, ring.position.z, 0.3); const r = ring.size.x / 2;
  k.tube(0.3, 0.42, 0.3, 0x3a3c3e, 0, 0.15, 0, 10, IRON); for (let i = 0; i < 8; i++) k.add(new THREE.CylinderGeometry(r * 1.08, r * 1.08, 0.14, 3, 1, false, i * Math.PI / 4, Math.PI / 4), [red, gold, blue, 0xc4bca4][i % 4], 0, 0.42, 0, 0, 0, 0, { rough: 0.55 });
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + 0.4, x = Math.cos(a), z = Math.sin(a); k.limb(V(x * r * 0.95, 0.48, z * r * 0.95), V(x * r * 0.8, 1.05, z * r * 0.8), 0.025, 0.025, 0xb8bcbc, IRON, 6); k.limb(V(x * r * 0.8, 1.05, z * r * 0.8), V(0, 1.05, 0), 0.025, 0.025, 0xb8bcbc, IRON, 6); } k.tube(0.05, 0.05, 0.62, 0xb8bcbc, 0, 0.78, 0, 8, IRON);
  const sand = box('sandbox-edge'); k.at(sand.position.x, 0, sand.position.z); k.box(sand.size.x - 0.2, 0.05, sand.size.z - 0.2, 0xa08c62, 0, 0.05, 0, CLOTH); for (const s of [-1, 1]) { k.box(sand.size.x, 0.18, 0.16, gold, 0, 0.09, s * sand.size.z / 2, WOOD); k.box(0.16, 0.18, sand.size.z, blue, s * sand.size.x / 2, 0.09, 0, WOOD); }
  k.lump(0.3, 0.12, 0.26, 0xa08c62, 0.5, 0.1, 0.2, CLOTH, 0.2); k.tube(0.12, 0.09, 0.15, 0xc0453a, -0.5, 0.15, 0.3, 9, { rough: 0.4 }, 1.3); k.box(0.05, 0.02, 0.2, 0x4a8a5a, 0.1, 0.1, -0.4, undefined, 0, 0.7);
  // The slide: painted sides and a thin rail on the platform it stands on.
  const top = (map.rises ?? []).find((v) => v.id === 'slide-platform'), chute = (map.rises ?? []).find((v) => v.id === 'slide-chute');
  if (top && chute) {
    k.at(0, 0, 0); for (const z of [top.minZ, top.maxZ]) { k.box(top.maxX - top.minX, 0.05, 0.05, red, (top.minX + top.maxX) / 2, top.y + 0.9, z, { rough: 0.5 }); for (let i = 0; i < 8; i++) k.box(0.04, 0.9, 0.04, i % 2 ? gold : red, top.minX + 0.05 + i * (top.maxX - top.minX - 0.1) / 7, top.y + 0.45, z, { rough: 0.5 }); for (let i = 0; i < 7; i++) k.box((top.maxX - top.minX) / 7 - 0.05, 1.3, 0.03, [blue, gold, red][i % 3], top.minX + (i + 0.5) * (top.maxX - top.minX) / 7, 0.68, z + Math.sign(z - (top.minZ + top.maxZ) / 2) * 0.02, WOOD); }
    for (const z of [chute.minZ + 0.06, chute.maxZ - 0.06]) k.limb(V(chute.minX, chute.y + 0.16, z), V(chute.maxX, 0.2, z), 0.07, 0.07, red, { rough: 0.45 }, 6);
  }
}

function road(k: LaneKit) {
  k.at(0, 0, 0);
  const flat = (points: ReadonlyArray<readonly [number, number]>, tint: number, y: number, surf: Surf = { rough: 0.7, vary: 0 }) => k.flat(points.map(([x, z]) => [x, -z] as const), tint, 0, y, 0, surf, 0, -Math.PI / 2);
  const patch = (x: number, z: number, w: number, d: number, tint: number) => flat([[-1, -0.9], [-0.3, -1], [0.95, -0.92], [1, 0.2], [0.9, 1], [-0.2, 0.95], [-1.02, 0.9]].map(([a, b]) => [x + a * w / 2, z + b * d / 2] as const), tint, 0.022);
  // Where the road was dug up and filled, in three different decades.
  for (const [x, z, w, d, t] of [[-40, 2.2, 4.6, 2.4, 0x24272b], [-24.5, -2.6, 3, 3.6, 0x3a3c3e], [-11, 1.6, 6.4, 1.5, 0x232629], [-3.5, -1.2, 2.2, 2.2, 0x404143], [15.6, 3.2, 3.4, 2.6, 0x26292d], [26, 8, 5.2, 2.2, 0x383a3c], [36, -7, 3.4, 4.2, 0x26292d], [39, 6, 2.2, 2, 0x3c3e40]]) { patch(x, z, w + 0.24, d + 0.24, 0x121416); patch(x, z, w, d, t); }
  // Brakes, hard: the sedan's and the bus's.
  const skid = (points: ReadonlyArray<readonly [number, number]>, gap: number) => { for (const s of [-1, 1]) for (let i = 0; i + 1 < points.length; i++) { const [x0, z0] = points[i], [x1, z1] = points[i + 1], o = s * gap / 2; flat([[x0, z0 + o - 0.1], [x1, z1 + o - 0.1], [x1, z1 + o + 0.1], [x0, z0 + o + 0.1]], 0x0b0c0e, 0.026, { rough: 0.55, vary: 0 }); } };
  skid([[-30, 1.2], [-27, 1.4], [-24.4, 2.2], [-22, 3.3], [-20.6, 3.84]], 1.7);
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) { const z = -5.4 - i * 0.9; flat([[10.24 + s * 0.95 - 0.12 + i * i * 0.07, z], [10.24 + s * 0.95 + 0.12 + i * i * 0.07, z], [10.24 + s * 0.95 + 0.12 + (i + 1) ** 2 * 0.07, z - 0.9], [10.24 + s * 0.95 - 0.12 + (i + 1) ** 2 * 0.07, z - 0.9]].reverse() as Array<[number, number]>, 0x0b0c0e, 0.026, { rough: 0.55, vary: 0 }); }
  // Kerbstones with gaps for the drains; joints in the pavement.
  const drains = [-41, -27, -5, 12];
  for (const s of [-1, 1]) for (let x = -48; x < 19.2; x += 1.2) {
    if (drains.some((d) => Math.abs(d - x - 0.6) < 0.7)) continue;
    k.box(1.17, 0.13, 0.2, 0x8d8c84, x + 0.6, 0.05, s * 8 + k.between(-0.012, 0.012), { rough: 0.9, vary: 0.14 }, 0, k.between(-0.01, 0.01));
  }
  for (const s of [-1, 1]) for (let x = -47.4; x < 19; x += 1.92) k.box(0.035, 0.008, 1.86, 0x26282a, x, 0.021, s * 8.98, { rough: 1, vary: 0 });
  for (const [x, z] of drains.flatMap((d) => [[d, -7.72], [d, 7.72]])) { k.box(1.15, 0.02, 0.6, 0x07080a, x, 0.018, z, { rough: 0.4 }); for (let i = 0; i < 7; i++) k.box(0.07, 0.035, 0.56, 0x45494c, x - 0.48 + i * 0.16, 0.03, z, IRON); k.box(1.25, 0.06, 0.1, 0x35383a, x, 0.03, z + Math.sign(z) * 0.3, IRON); for (let i = 0; i < 5; i++) leaf(k, x + k.between(-0.9, 0.9), 0.05, z + k.between(-0.4, 0.3)); }
  for (const [x, z] of [[-16, 0.9], [22.5, -1.5], [3, 4.6]]) { k.tube(0.42, 0.42, 0.03, 0x3c4042, x, 0.02, z, 16, IRON); k.tube(0.34, 0.34, 0.03, 0x2e3234, x, 0.026, z, 16, IRON); for (let i = 0; i < 4; i++) k.box(0.5, 0.01, 0.04, 0x484d50, x, 0.044, z - 0.18 + i * 0.12, IRON); }
  // The turning circle's kerb, broken where the drives cross it.
  for (let z = -16; z < 16; z += 1.2) k.box(0.2, 0.13, 1.17, 0x8d8c84, 43.2, 0.05, z + 0.6, { rough: 0.9, vary: 0.14 });
  for (let x = 19.4; x < 43; x += 1.2) { if (x < 29 || x > 33.2) k.box(1.17, 0.13, 0.2, 0x8d8c84, x + 0.6, 0.05, -16, { rough: 0.9, vary: 0.14 }); if (Math.abs(x + 0.6 - 33.6) > 2.4) k.box(1.17, 0.13, 0.2, 0x8d8c84, x + 0.6, 0.05, 16, { rough: 0.9, vary: 0.14 }); }
  for (let z = -15; z < 15.5; z += 1.2) if (Math.abs(z + 0.6) > 9.4) k.box(0.2, 0.13, 1.17, 0x8d8c84, 19.2, 0.05, z + 0.6, { rough: 0.9, vary: 0.14 });
  // No. 9's drive, garden paths to the three doors.
  flat([[29.3, -17.3], [33.2, -17.3], [33.2, -15.9], [29.3, -15.9]], 0x5a5a56, 0.02, { rough: 0.9 });
  const path = (x: number, z0: number, z1: number, w: number) => { const n = Math.round(Math.abs(z1 - z0) / 0.7); for (let i = 0; i < n; i++) k.box(w * k.between(0.84, 1), 0.04, 0.6, k.pick([0x77746a, 0x6a675e, 0x828076]), x + k.between(-0.06, 0.06), 0.016, z0 + (z1 - z0) * (i + 0.5) / n, STONE, 0, k.between(-0.05, 0.05)); };
  path(-33.6, -10.2, -9.9, 2.4); path(-7.68, 10, 12.1, 2.2); path(21.1, -15.5, -14.2, 2.4);
  // The road goes on past the barricade, for whoever can get there.
  for (let i = 0; i < 6; i++) flat([[-48 - i * 8, -8 + i * 0.1], [-48 - i * 8, 8 - i * 0.1], [-56 - i * 8, 7.9 - i * 0.1], [-56 - i * 8, -7.9 + i * 0.1]], 0x303438, 0.004, { rough: 0.9, vary: 0 }); for (let i = 0; i < 9; i++) k.box(2.1, 0.01, 0.12, 0x8f8868, -51 - i * 4, 0.012, 0, { vary: 0 });
}

/** A child's bucket, dropped on its side with the night's takings beside it. */
function bucket(k: LaneKit, x: number, z: number, turn: number, tint: number, sweets: number, upright = false, y = 0) {
  k.at(x, y, z, turn);
  if (upright) { k.tube(0.15, 0.11, 0.24, tint, 0, 0.12, 0, 11, { rough: 0.4 }); k.tube(0.13, 0.13, 0.02, 0x1c0e06, 0, 0.235, 0, 11); } else { k.tube(0.15, 0.11, 0.24, tint, 0, 0.14, 0, 11, { rough: 0.4 }, Math.PI / 2 - 0.1); k.tube(0.13, 0.13, 0.015, 0x1c0e06, 0, 0.145, 0.118, 11, undefined, Math.PI / 2 - 0.1); }
  for (const s of [-1, 1]) k.flat([[-0.035, -0.025], [0.035, -0.025], [0, 0.04]], 0x120a06, s * 0.05, upright ? 0.15 : 0.262, upright ? 0.138 : 0, undefined, 0, upright ? 0 : -Math.PI / 2);
  const ring = upright ? 0.3 : 0.14; k.add(new THREE.TorusGeometry(0.14, 0.008, 4, 12, Math.PI), 0x17181a, 0, upright ? 0.24 : ring, upright ? 0 : 0.16, upright ? 0 : 1.9);
  for (let i = 0; i < sweets; i++) { const d = 0.22 + k.rand() * 0.75, a = k.between(-0.7, 0.7); sweet(k, Math.sin(a) * d, 0.035, Math.cos(a) * d); }
}

function bicycle(k: LaneKit, x: number, z: number, turn: number) {
  // On its side in the grass.
  k.at(x, 0.02, z, turn); const red = 0xb03428, lay = (ax: number, ay: number, bx: number, by: number, r: number, c: number, h = 0.16) => k.limb(V(ax, h, ay), V(bx, h, by), r, r, c, { rough: 0.35 }, 5);
  for (const wx of [-0.44, 0.44]) { k.add(new THREE.TorusGeometry(0.25, 0.022, 5, 16), 0x141416, wx, 0.14, 0, Math.PI / 2 - 0.06); k.add(new THREE.TorusGeometry(0.22, 0.008, 4, 14), 0x9a9ea0, wx, 0.14, 0, Math.PI / 2 - 0.06); for (let i = 0; i < 4; i++) k.box(0.44, 0.005, 0.005, 0x9a9ea0, wx, 0.14, 0, IRON, 0.06, i * Math.PI / 4); }
  lay(-0.44, 0, -0.1, -0.02, 0.018, red); lay(-0.1, -0.02, -0.18, -0.36, 0.018, red); lay(-0.44, 0, -0.18, -0.32, 0.014, red); lay(-0.1, -0.02, 0.32, -0.34, 0.02, red); lay(-0.17, -0.34, 0.31, -0.36, 0.018, red); lay(0.44, 0, 0.3, -0.42, 0.016, red);
  k.box(0.22, 0.07, 0.07, 0x17140f, -0.2, 0.17, -0.42); k.limb(V(0.28, 0.02, -0.46), V(0.28, 0.42, -0.46), 0.014, 0.014, 0x9a9ea0, IRON, 5); k.box(0.05, 0.1, 0.05, 0x17140f, 0.28, 0.42, -0.46);
}

/** Cord between two points with flags of old paper, moving in the wind. */
function bunting(k: LaneKit, a: THREE.Vector3, b: THREE.Vector3, sag: number) {
  k.at(0, 0, 0); const n = Math.round(a.distanceTo(b) / 0.52), at = (t: number) => a.clone().lerp(b, t).setY(a.y + (b.y - a.y) * t - Math.sin(t * Math.PI) * sag), turn = Math.atan2(-(b.z - a.z), b.x - a.x);
  for (let i = 0; i < n; i++) {
    const p = at(i / n), q = at((i + 1) / n), m = at((i + 0.5) / n), loose = Math.sin((i + 0.5) / n * Math.PI) * 0.12;
    k.limb(p, q, 0.012, 0.012, 0x2a241c, { vary: 0, sway: [loose * Math.sin(turn), loose * Math.cos(turn), 1.1] }, 3);
    if (i % 17 === 11) continue; // one torn away here and there
    k.flat([[-0.17, 0], [0.17, 0], [0, -0.38]], [0xc8641a, 0x1c181c, 0xc4b894][i % 3], m.x, m.y, m.z, { rough: 1, sway: [(loose + 0.05) * Math.sin(turn), (loose + 0.05) * Math.cos(turn), 1.1] }, turn);
  }
}

/** A bedsheet with two holes: on the tree, or where somebody ran out of it. */
function sheetGhost(k: LaneKit, x: number, y: number, z: number, drop: number) {
  k.at(x, 0, z, k.rand() * 6.3); const sway: Surf = { rough: 1, vary: 0.03, sway: [0.16, 0.1, 0.8] };
  k.tube(0.006, 0.006, drop, 0x2a241c, 0, y + 0.2 + drop / 2, 0, 3, { sway: [0.08, 0.05, 0.8] }); k.lump(0.14, 0.15, 0.14, 0xc8c4b4, 0, y + 0.1, 0, sway, 0.03, 1); k.add(new THREE.ConeGeometry(0.34, 0.75, 7, 1, true), 0xbcb8a8, 0, y - 0.28, 0, 0, 0, 0, sway); for (const s of [-1, 1]) k.lump(0.028, 0.045, 0.02, 0x08080a, s * 0.055, y + 0.11, 0.13, sway, 0, 0);
}


function mailbox(k: LaneKit, x: number, z: number, turn: number, tint: number, full: boolean) {
  k.at(x, 0, z, turn); k.box(0.1, 1.05, 0.1, 0x5a4a38, 0, 0.52, 0, WOOD, 0, 0, 0.04); k.box(0.24, 0.16, 0.5, tint, 0, 1.13, 0.03, { rough: 0.4, metal: 0.3 }); k.add(new THREE.CylinderGeometry(0.12, 0.12, 0.5, 10, 1, false, 0, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI / 2), tint, 0, 1.21, 0.03, 0, 0, 0, { rough: 0.4, metal: 0.3 });
  k.box(0.02, 0.2, 0.06, 0xb8281c, 0.135, 1.27, -0.06, { rough: 0.4 });
  if (full) { k.box(0.22, 0.18, 0.02, 0x0c0c0e, 0, 1.15, 0.285); k.box(0.2, 0.02, 0.22, tint, 0, 1.05, 0.38, { rough: 0.4 }, 0.5); for (let i = 0; i < 4; i++) k.box(0.16, 0.012, 0.2, k.pick([0xd8d0b8, 0xb8c0c8, 0xc8a890]), k.between(-0.02, 0.02), 1.09 + i * 0.028, 0.3 + i * 0.02, CLOTH, k.between(-0.1, 0.2), k.between(-0.2, 0.2)); } else k.box(0.2, 0.17, 0.02, blend(tint, 0, 0.2), 0, 1.15, 0.285, { rough: 0.4 });
}

export function buildStreet(k: LaneKit, map: GrayboxMap) {
  const box = (id: string) => map.geometry.find((b) => b.id === id)!;
  for (const b of map.geometry) if (/^fence-|^backyard-rear-fence/.test(b.id)) fence(k, b, 'boards'); else if (b.id.startsWith('playground-fence')) fence(k, b, 'pickets');
  road(k); playground(k, map);
  barricade(k, box('road-closed-barricade'), 0xb8481e, 4); barricade(k, box('roadwork-barricade'), 0xc06a1c, 2);
  for (const z of [-1.9, 1.9]) k.at(-47.18, 0, z).box(0.09, 2.3, 0.09, 0x6a5a44, 0, 1.15, 0, WOOD);

  // The old lamp: an iron arm over the road, its lantern hung from the end on a chain.
  const pole = box('old-lamp-pole'), arm = box('old-lamp-arm'), iron = 0x2c3236, end = arm.position.z + arm.size.z / 2;
  k.at(pole.position.x, 0, pole.position.z); k.tube(0.09, 0.15, 8.2, iron, 0, 4.1, 0, 10, IRON); k.tube(0.18, 0.24, 0.9, iron, 0, 0.45, 0, 10, IRON); for (const y of [0.95, 2.6, 7.3]) k.tube(0.2, 0.2, 0.08, iron, 0, y, 0, 10, IRON);
  k.box(0.09, 0.11, end - pole.position.z, iron, 0, arm.position.y, (end - pole.position.z) / 2, IRON); k.limb(V(0, 6.1, 0), V(0, arm.position.y - 0.05, 2.8), 0.045, 0.045, iron, IRON, 6); k.limb(V(0, arm.position.y + 0.6, 0), V(0, arm.position.y, end - pole.position.z - 0.4), 0.018, 0.018, iron, IRON, 4); k.tube(0.02, 0.08, 0.7, iron, 0, arm.position.y + 0.35, 0, 8, IRON);
  const light = box('streetlight-pole'); k.at(light.position.x, 0, light.position.z); k.tube(0.08, 0.12, 5.9, 0x3a4044, 0, 3.0, 0, 10, IRON); k.tube(0.16, 0.24, 0.7, 0x3a4044, 0, 0.68, 0, 10, IRON); k.tube(0.13, 0.13, 0.1, 0x3a4044, 0, 1.15, 0, 10, IRON);
  const island = box('turnaround-island'); for (let i = 0; i < 46; i++) { const a = k.rand() * 6.3, d = 0.35 + k.rand() * 0.9; grass(k.at(island.position.x, 0, island.position.z), Math.cos(a) * d, 0.34, Math.sin(a) * d, k.between(0.16, 0.36)); }

  const bin = box('dumpster'), green = 0x3c5f4a; k.at(bin.position.x, 0, bin.position.z, 0); { const { x: w, y: h, z: d } = bin.size;
    k.slab([[-w / 2 + 0.12, 0.14], [w / 2 - 0.12, 0.14], [w / 2, h * 0.9], [-w / 2, h * 0.9]], d, green, 0, 0, 0, { rough: 0.55, metal: 0.2, vary: 0 }); for (let i = 0; i < 6; i++) for (const s of [-1, 1]) k.box(0.09, h * 0.72, 0.05, blend(green, 0, 0.25), -w / 2 + 0.3 + i * (w - 0.6) / 5, h * 0.5, s * d / 2, { rough: 0.6 }); k.box(w + 0.1, 0.1, d + 0.1, blend(green, 0, 0.2), 0, h * 0.88, 0, { rough: 0.6 });
    k.box(w / 2 - 0.04, 0.05, d, 0x22282a, -w / 4, h * 0.97, 0, { rough: 0.6 }); k.box(w / 2 - 0.04, 0.05, d, 0x22282a, w / 4, h * 1.08, -0.1, { rough: 0.6 }, -0.16); for (let i = 0; i < 5; i++) k.lump(0.3, 0.2, 0.26, k.pick([0x16181b, 0x1f2226]), w / 4 + k.between(-0.35, 0.35), h * 0.92, k.between(-0.1, 0.4), { rough: 0.35 }, 0.2); for (const x of [-w / 2 + 0.25, w / 2 - 0.25]) for (const s of [-1, 1]) k.bar(0.08, 0.08, 0x141416, x, 0.08, s * (d / 2 - 0.15), 'z', 8); k.lump(0.34, 0.26, 0.3, 0x16181b, w / 2 + 0.3, 0.24, 0.2, { rough: 0.35 }, 0.2); }
  const pipes = box('storm-pipes'); k.at(pipes.position.x, 0, pipes.position.z); { const r = pipes.size.y / 4, L = pipes.size.x; for (const y of [r, r * 3]) for (const s of [-1, 1]) { k.bar(r, L, 0x8d8f8c, 0, y, s * r, 'x', 12, STONE); for (const e of [-1, 1]) { k.bar(r * 0.78, 0.02, 0x07080a, e * (L / 2 + 0.01), y, s * r, 'x', 12, { rough: 1, vary: 0 }); k.bar(r * 1.04, 0.22, 0x9a9c98, e * (L / 2 - 0.12), y, s * r, 'x', 12, STONE); } } for (const s of [-1, 1]) k.box(0.12, 0.3, 0.4, 0x6a5236, s * L * 0.3, 0.12, 2 * r, WOOD); }
  const hut = (id: string, wall: number, stripe: number, roof: number) => { const b = box(id), { x: w, y: h, z: d } = b.size; k.at(b.position.x, 0, b.position.z); k.box(w, h - 0.1, d, wall, 0, (h - 0.1) / 2, 0, WOOD); const n = Math.round(w / 0.24), m = Math.round(d / 0.24); for (const s of [-1, 1]) { for (let i = 0; i < n; i++) k.box(w / n - 0.03, h - 0.16, 0.03, i % 2 ? stripe : wall, -w / 2 + (i + 0.5) * w / n, h / 2 - 0.04, s * (d / 2 + 0.01), WOOD); for (let i = 0; i < m; i++) k.box(0.03, h - 0.16, d / m - 0.03, i % 2 ? stripe : wall, s * (w / 2 + 0.01), h / 2 - 0.04, -d / 2 + (i + 0.5) * d / m, WOOD); } k.box(w + 0.16, 0.1, d + 0.16, roof, 0, h - 0.02, 0, STONE); k.box(w + 0.2, 0.04, 0.3, blend(roof, 0, 0.3), 0, h + 0.03, 0.3, STONE); };
  hut('garden-shed', 0x5a4a3a, 0x4c3f32, 0x3a3e38); hut('backyard-pool-hut', 0x4f7482, 0xb8b4a0, 0x6a3a30);
  k.at(-15.04, 0, 32.96 - 0.88, Math.PI).box(0.9, 1.9, 0.03, 0x3c3026, 0, 0.98, 0.02, WOOD); k.box(0.06, 0.1, 0.05, 0x8a8e90, 0.32, 1, 0.05, IRON); k.at(0.96, 0, -31.04 + 0.83).box(0.9, 1.9, 0.03, 0xc4bea6, 0, 0.98, 0.02, WOOD); k.add(new THREE.TorusGeometry(0.2, 0.05, 6, 14), 0xc04a34, 0, 1.45, 0.07);
  const bench = box('shed-workbench'); k.at(bench.position.x, 0, bench.position.z); k.box(bench.size.x, 0.1, bench.size.z, 0x8a6c48, 0, 0.95, 0, WOOD); k.box(bench.size.x - 0.1, 0.86, bench.size.z - 0.1, 0x54432f, 0, 0.45, 0, WOOD); for (let i = 0; i < 5; i++) k.box(0.03, 0.56, 0.7, 0x6a5438, -bench.size.x / 2 + 0.03, 0.5, -1.7 + i * 0.85, WOOD); k.tube(0.09, 0.09, 0.2, 0xa8402e, 0, 1.1, 1.2, 9); k.box(0.1, 0.06, 0.4, 0x4a4e52, 0.1, 1.03, 0, IRON, 0, 0.5); k.box(0.3, 0.16, 0.5, 0xa0342a, 0.1, 1.08, -1.2, { rough: 0.4 });
  const lantern = box('no4-porch-lantern-post'); k.at(lantern.position.x, 0, lantern.position.z); k.tube(0.045, 0.06, 2.4, 0x1f2428, 0, 1.2, 0, 8, IRON); k.tube(0.11, 0.15, 0.24, 0x1f2428, 0, 0.12, 0, 8, IRON); k.box(0.05, 0.05, 0.55, 0x1f2428, 0, 2.42, 0.26, IRON);

  const rail = box('ravine-guardrail'); k.at(rail.position.x, 0, rail.position.z); k.slab([[-0.04, -0.16], [0.05, -0.09], [-0.02, 0], [0.05, 0.09], [-0.04, 0.16]], rail.size.x, 0x9aa0a2, 0, rail.position.y, 0, { rough: 0.4, metal: 0.5 }, Math.PI / 2); for (let x = -rail.size.x / 2 + 0.3; x < rail.size.x / 2; x += 2.2) { k.box(0.12, 0.95, 0.1, 0x5c4c3a, x, 0.45, 0.1, WOOD); k.box(0.08, 0.1, 0.015, 0xd8822a, x, 0.75, -0.075, { glow: 0.12 }); }
  // Dead end: a yellow diamond gone grey, no words on it.
  const dead = box('dead-end-sign-post'); k.at(dead.position.x, 0, dead.position.z, Math.PI); k.tube(0.035, 0.035, 2.5, 0x7a7e80, 0, 1.25, 0, 6, IRON); k.box(0.72, 0.72, 0.03, 0xb8932a, 0, 2.3, 0.045, { rough: 0.45 }, 0, 0, Math.PI / 4); k.box(0.64, 0.64, 0.032, 0x1a1712, 0, 2.3, 0.046, undefined, 0, 0, Math.PI / 4); k.box(0.6, 0.6, 0.035, 0xb8932a, 0, 2.3, 0.047, { rough: 0.45 }, 0, 0, Math.PI / 4); k.box(0.08, 0.3, 0.02, 0x1a1712, 0, 2.2, 0.075); k.box(0.34, 0.1, 0.02, 0xa02a20, 0, 2.4, 0.075);
  // Sold, or nearly.
  const sale = box('no9-for-sale-post'); k.at(sale.position.x, 0, sale.position.z, 0.2); k.box(0.1, 1.9, 0.1, 0xb8b2a0, -0.55, 0.95, 0, WOOD); k.box(1.25, 0.09, 0.09, 0xb8b2a0, 0, 1.72, 0, WOOD); k.box(0.96, 0.62, 0.04, 0xa03a2c, 0.1, 1.28, 0, { rough: 0.5, sway: [0, 0.05, 1.3] }); k.slab([[-0.2, -0.16], [0.2, -0.16], [0.2, 0.04], [0, 0.2], [-0.2, 0.04]], 0.05, 0xd8d0b8, 0.1, 1.3, 0, { rough: 0.5, sway: [0, 0.05, 1.3] }); k.box(0.7, 0.14, 0.035, 0xd0a83a, 0.1, 0.86, 0, { rough: 0.5, sway: [0, 0.08, 1.3] });
  MAILBOXES.forEach((m, i) => mailbox(k, m.x, m.z, m.turn ?? 0, [0x3f6a86, 0x8a8c86, 0x2b3a34][i], i === 1));

  // ---- What happened here, in five small pictures ----
  // The line of children from the bus got as far as the pavement.
  bucket(k, 6.9, 5.6, 0.6, 0xd2691a, 9); bucket(k, 5.2, 6.8, 2.4, 0x7a4ab0, 5); bucket(k, 8.3, 6.9, -0.8, 0xd2691a, 3, true);
  k.at(7.6, 0, 6.4, 0.9); k.add(new THREE.ConeGeometry(0.17, 0.42, 9), 0x1c1626, 0, 0.1, 0, 1.45); k.tube(0.3, 0.3, 0.015, 0x1c1626, 0, 0.1, -0.2, 14, undefined, 1.45);
  // One trail of sweets runs on alone, across the grass to the culvert.
  k.at(0, 0, 0); for (let i = 0; i < 44; i++) { const t = (i / 44) ** 0.9, x = 9 + t * 24.2 + Math.sin(t * 9) * 0.8, z = 7.2 + t * 8.6 + Math.sin(t * 5) * 0.9; sweet(k, x + k.between(-0.2, 0.2), 0.045, z + k.between(-0.2, 0.2)); } bucket(k, 32.9, 16.3, 0.2, 0x2f8a6a, 6);
  // It ends at a sheet with two eyeholes, caught on the headwall.
  k.at(36.24, 0, 16.7, Math.PI); k.ragged(0.5, 1.25, 0.06, 0.2, 0.035, 0xc8c4b4, 0, 1.4, 0.06, { rough: 1, sway: [0.02, 0.05, 1.2], vary: 0 }, 0.4); for (const s of [-1, 1]) k.lump(0.04, 0.06, 0.012, 0x08080a, s * 0.08, 1.72, 0.13, { sway: [0.02, 0.05, 1.2] }, 0, 1); k.lump(0.4, 0.09, 0.3, 0xbcb8a8, 0.05, 0.06, 0.3, CLOTH, 0.3);
  bucket(k, -18.1, 1.9, 1.9, 0xd2691a, 7); bicycle(k, -2.2, 11.6, 0.7); bucket(k, -3.3, 11.3, -1.2, 0xd2691a, 5);

  // Paper flags from the lawn tree over the road to the unfinished house; ghosts in the tree itself.
  const tree = box('tree-lawn-west'); bunting(k, V(tree.position.x, 4.9, tree.position.z - 0.4), V(-15.9, 5.1, -13.7), 1.15);
  sheetGhost(k, tree.position.x + 1.25, 3.9, tree.position.z - 0.7, 1.7); sheetGhost(k, tree.position.x - 1.1, 4.4, tree.position.z + 0.6, 1.2); sheetGhost(k, tree.position.x - 0.5, 3.6, tree.position.z - 1.3, 2);

  // Leaves: heaps against things that stop the wind, strays everywhere.
  for (const [x, z, r] of [[-12.2, 12.1, 1.2], [-9, 10.2, 0.8], [-42.9, -8.9, 0.9], [-22.6, -11.2, 1.1], [13.2, -12.9, 1], [38.4, -18.4, 1.2], [43.4, -17.8, 0.9], [44.8, 3.9, 1.1], [-17.0, 11.1, 0.9], [2.9, 15.9, 0.9], [-25.6, 18.6, 1.1], [-44.6, 23, 1], [30.2, 26.6, 0.8], [-19.0, -25.8, 1], [10.4, -24, 0.9], [34.9, -14.9, 0.9]]) leafPile(k.at(0, 0, 0), x, z, r, groundAt(map, x, z));
  k.at(0, 0, 0); for (let i = 0; i < 420; i++) { const x = k.between(-47, 47), z = k.rand() < 0.5 ? k.pick([-1, 1]) * (7.2 + k.rand() ** 2 * 3) : k.between(-34, 34); if (map.collisions.some((c) => x > c.minX && x < c.maxX && z > c.minZ && z < c.maxZ)) continue; leaf(k, x, groundAt(map, x, z) + 0.045, z); }
  for (let i = 0; i < 520; i++) { const x = k.between(-47.5, 47.5), z = k.between(-34.5, 34.5), on = map.floors.filter((f) => Math.abs(x - f.x) < f.width / 2 + 0.1 && Math.abs(z - f.z) < f.depth / 2 + 0.1); if (on.length > 1 || map.collisions.some((c) => x > c.minX - 0.1 && x < c.maxX + 0.1 && z > c.minZ - 0.1 && z < c.maxZ + 0.1)) continue; grass(k, x, groundAt(map, x, z), z, k.between(0.12, 0.3)); }
}
