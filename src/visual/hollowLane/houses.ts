/** Three houses and a skeleton of one, each somebody's: roofs, windows with a room behind them, doorways left open, and the rooms inside. */
import * as THREE from 'three';
import type { GrayboxMap, MapBox, MapDecor } from '../../../shared/maps/types';
import { blend, type LaneKit, type LampName, type Surf } from './laneKit';
import { DOORS, GARAGE, TV_LIGHT } from './landmarks';
import type { BakedLamp } from './moonlight';
import { grass, leaf } from './trees';
import { pumpkin } from './vehicles';

export type Glow = (x: number, y: number, z: number, colour: number, power: number, reach: number) => void;
type Door = { readonly x: number; readonly width: number; readonly turn: number; readonly z: number };

interface House { prefix: string; lamp: LampName; trim: number; shutter?: number; roof: number; curtain: number; foot: number }
const HOUSES: readonly House[] = [
  { prefix: 'no7-', lamp: 'no7', trim: 0xc9c5b0, shutter: 0x27453a, roof: 0x3a3f45, curtain: 0xb8683a, foot: 0x6a665e },
  { prefix: 'no9-', lamp: 'no9', trim: 0xa39a80, shutter: 0x5b4030, roof: 0x4a3b32, curtain: 0x8a7a52, foot: 0x5c5850 },
  { prefix: 'no4-', lamp: 'no4', trim: 0x8b8478, roof: 0x2f3138, curtain: 0xb9a98c, foot: 0x4c4742 },
];
const H = 6.4;
const WOOD: Surf = { rough: 0.72 }, CLOTH: Surf = { rough: 1 }, STONE: Surf = { rough: 0.95 }, IRON: Surf = { rough: 0.45, metal: 0.5 };
const NIGHT = 0x1a2636;

export function rgb(hex: number): [number, number, number] { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; }
export function glowInto(list: BakedLamp[]): Glow { return (x, y, z, colour, power, reach) => list.push({ x, y, z, color: rgb(colour), power, reach }); }

/** The outline of a house's outer walls. */
function footprint(map: GrayboxMap, prefix: string) {
  const box = new THREE.Box3();
  for (const c of map.collisions) if (c.id.startsWith(prefix) && /-(front|rear|west|east)\b/.test(c.id)) box.union(new THREE.Box3(new THREE.Vector3(c.minX, 0, c.minZ), new THREE.Vector3(c.maxX, H, c.maxZ)));
  return box;
}
const houseAt = (map: GrayboxMap, x: number, z: number) => HOUSES.find((h) => footprint(map, h.prefix).expandByScalar(0.8).containsPoint(new THREE.Vector3(x, 1, z)));

/** One window on a wall face, and its other side in the room. `color` is the light behind it; without one the room is dark. */
function window(k: LaneKit, house: House, d: MapDecor, seed: number, motif: number, glow: Glow) {
  const [w, h] = d.size ?? [1.6, 1.3], y = d.y ?? 1.75, turn = d.turn ?? 0, upstairs = y > 3.5, lit = d.color, lamp = lit === TV_LIGHT ? 'tv' as const : house.lamp, boarded = (d.scale ?? 1) < 1;
  k.at(d.x, y, d.z, turn);
  const t = house.trim, pane = (tint: number, amount: number): Surf => ({ rough: 0.12, metal: 0.2, vary: 0, ...(amount ? { glow: amount, lamp } : {}) });
  if (lit !== undefined) {
    // Brightest low in the middle, where the lamp stands; the corners of the room fall away.
    k.add(new THREE.PlaneGeometry(w, h, 6, 4), (px, py) => blend(0x2a160c, lit, Math.max(0.12, 1 - Math.hypot(px / w * 1.7, (py + h * 0.12) / h * 1.5))), 0, 0, 0.05, 0, 0, 0, pane(0, 1.15));
    glow(d.x + Math.sin(turn) * 0.7, upstairs ? 3.4 : 1.7, d.z + Math.cos(turn) * 0.7, lit, upstairs ? 0.8 : 2.3, upstairs ? 7 : 6);
    if (lamp === 'tv') { k.box(w * 0.34, h * 0.36, 0.01, 0xdfe9ff, w * 0.06, -h * 0.16, 0.056, pane(0, 1.4)); k.box(w * 0.4, h * 0.05, 0.012, 0x0a0c10, w * 0.06, -h * 0.37, 0.058); k.box(w * 0.3, h * 0.42, 0.012, 0x0a0c12, -w * 0.25, -h * 0.3, 0.06); }
    else if (motif === 0) { k.flat([[-0.16, 0], [0.16, 0], [0.1, 0.2], [-0.1, 0.2]], blend(lit, 0xffffff, 0.35), w * 0.2, -h * 0.2, 0.056, pane(0, 1.7)); k.box(0.03, h * 0.3, 0.01, 0x140c08, w * 0.2, -h * 0.35, 0.056); }
    else if (motif === 1) { k.box(0.16, 0.2, 0.012, 0x120a08, -w * 0.18, -h / 2 + 0.16, 0.056); k.lump(0.13, 0.2, 0.01, 0x120a08, -w * 0.18, -h / 2 + 0.38, 0.056, CLOTH, 0.3); } // a plant nobody watered
    else if (motif === 2) { k.lump(0.1, 0.15, 0.01, 0x0e0806, w * 0.16, -h / 2 + 0.16, 0.056, CLOTH, 0); k.lump(0.075, 0.07, 0.01, 0x0e0806, w * 0.16, -h / 2 + 0.35, 0.056, CLOTH, 0); for (const s of [-1, 1]) k.flat([[-0.03, 0], [0.03, 0], [0.01 * s, 0.07]], 0x0e0806, w * 0.16 + s * 0.045, -h / 2 + 0.39, 0.058); } // somebody's cat, still waiting
  } else {
    k.add(new THREE.PlaneGeometry(w, h, 4, 3), (px, py) => blend(0x070a0f, 0x33475e, Math.max(0, (px / w + py / h) * 0.9 + 0.1)), 0, 0, 0.05, 0, 0, 0, { rough: 0.08, metal: 0.55, vary: 0 });
  }
  // Curtains, tied back (or torn down on one side).
  const cloth = house.curtain, shine: Surf = lit !== undefined ? { rough: 1, glow: 0.3, lamp, vary: 0.08 } : CLOTH;
  if (lamp !== 'tv' && !boarded) for (const s of seed > 0.9 ? [-1] : [-1, 1]) {
    k.flat([[s * w / 2, h / 2], [s * w * 0.1, h / 2], [s * w * 0.2, h * 0.12], [s * w * 0.37, -h * 0.16], [s * w * 0.31, -h / 2], [s * w / 2, -h / 2]], cloth, 0, 0, 0.064, shine);
    for (let i = 1; i < 4; i++) k.box(0.018, h * 0.96, 0.004, blend(cloth, 0, 0.45), s * w * (0.5 - i * 0.045), 0, 0.068, shine, 0, 0, s * 0.03 * i);
  }
  const frame = (out: number) => {
    for (const s of [-1, 1]) k.box(0.13, h + 0.26, 0.13, t, s * (w / 2 + 0.065), 0, out, WOOD);
    k.box(w + 0.42, 0.16, 0.17, t, 0, h / 2 + 0.1, out * 1.1, WOOD); k.box(w + 0.5, 0.09, 0.26, t, 0, -h / 2 - 0.08, out * 1.35, WOOD);
    const panes = Math.max(2, Math.round(w / 0.8)); for (let i = 1; i < panes; i++) k.box(0.045, h, 0.05, t, -w / 2 + w * i / panes, 0, out * 1.25, WOOD); k.box(w, 0.045, 0.05, t, 0, h * 0.06, out * 1.25, WOOD);
  };
  frame(0.07);
  if (house.shutter !== undefined) for (const s of [-1, 1]) {
    // No. 9 has lost some of its shutters, and one hangs by a hinge.
    if (house.prefix === 'no9-' && seed * s > 0.3) continue;
    const sag = house.prefix === 'no9-' && s < 0 && seed > 0.5 ? 0.09 : 0, x = s * (w / 2 + 0.38);
    k.box(0.46, h + 0.16, 0.05, house.shutter, x, -sag * 0.5, 0.06, WOOD, 0, 0, sag); for (let i = 0; i < 7; i++) k.box(0.36, 0.05, 0.035, blend(house.shutter, 0xffffff, 0.08), x, -h * 0.42 + i * h * 0.14, 0.09, WOOD, 0.5, 0, sag);
  }
  if (boarded) for (let i = 0; i < 3; i++) k.box(w + 0.5, 0.2, 0.04, k.pick([0x8a7250, 0x76603f]), 0, -h * 0.3 + i * h * 0.3, 0.17, WOOD, 0, 0, (i - 1) * 0.1 + 0.04);
  if (house.prefix === 'no4-') { k.box(0.24, 0.3, 0.2, t, 0, h / 2 + 0.2, 0.08, STONE); if (!upstairs) { k.box(w * 0.9, 0.2, 0.24, 0x54483a, 0, -h / 2 - 0.22, 0.17, WOOD); for (let i = 0; i < 7; i++) grass(k.at(d.x + Math.cos(turn) * (i - 3) * w * 0.12 + Math.sin(turn) * 0.18, y - h / 2 - 0.12, d.z - Math.sin(turn) * (i - 3) * w * 0.12 + Math.cos(turn) * 0.18), 0, 0, 0, 0.22); } }
  // Seen from the room: night in the glass, and the same curtains.
  k.at(d.x - Math.sin(turn) * 0.35, y, d.z - Math.cos(turn) * 0.35, turn + Math.PI);
  k.box(w, h, 0.01, NIGHT, 0, 0, 0.045, { rough: 0.1, metal: 0.5, glow: 0.18 });
  frame(0.06);
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) k.box(w * 0.07, h + 0.5, 0.05 + (i % 2) * 0.04, i % 2 ? blend(cloth, 0, 0.3) : cloth, s * w * (0.53 - i * 0.065), -0.12, 0.13, CLOTH);
}

/** Roof over an eave slab: low courses of shingle from the gutter to the ridge (`rise`: [distance from the ridge, height] outward to the eave). */
function roof(k: LaneKit, slab: MapBox, rise: ReadonlyArray<readonly [number, number]>, tint: number, trim: number) {
  const { x, y, z } = slab.position, w = slab.size.x, d = slab.size.z, low = y - slab.size.y / 2, eave = y + slab.size.y / 2;
  k.at(x, 0, z);
  const line = [...rise, [d / 2, eave] as const];
  const section: Array<[number, number]> = [[-d / 2, low + 0.02], [d / 2, low + 0.02], ...[...line].reverse().map(([a, b]) => [a, b - 0.05] as [number, number]), ...line.slice(1).map(([a, b]) => [-a, b - 0.05] as [number, number])];
  k.slab(section, w - 0.1, blend(tint, 0, 0.3), 0, 0, 0, STONE, Math.PI / 2);
  // Gable ends in boards, under a painted edge.
  for (const s of [-1, 1]) for (let i = 0; i + 1 < line.length; i++) for (const side of [-1, 1]) {
    const [a0, h0] = line[i], [a1, h1] = line[i + 1];
    k.limb(new THREE.Vector3(s * w / 2, h0, side * a0), new THREE.Vector3(s * w / 2, h1, side * a1), 0.11, 0.11, trim, WOOD, 4);
  }
  for (let i = 0; i + 1 < line.length; i++) {
    const [a0, h0] = line[i], [a1, h1] = line[i + 1], run = a1 - a0, slope = Math.atan2(h0 - h1, run), length = Math.hypot(run, h0 - h1), rows = Math.max(1, Math.round(length / 0.62));
    for (let r = 0; r < rows; r++) for (const side of [-1, 1]) {
      let at = -w / 2; const t = (r + 0.5) / rows;
      while (at < w / 2 - 0.05) {
        const piece = Math.min(w / 2 - at, k.between(1.6, 3.4));
        k.box(piece - 0.02, 0.05, length / rows + 0.1, tint, at + piece / 2, h0 + (h1 - h0) * t + k.between(0, 0.015), side * (a0 + run * t), { rough: 0.8, vary: 0.2 }, side * (slope + 0.05));
        at += piece;
      }
    }
  }
  k.bar(0.1, w + 0.04, tint, 0, rise[0][1] + 0.03, 0, 'x', 6, STONE);
  for (const side of [-1, 1]) {
    k.box(w, 0.3, 0.06, trim, 0, y, side * (d / 2), WOOD); k.add(new THREE.CylinderGeometry(0.1, 0.1, w, 8, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(Math.PI / 2), 0x8c8f8c, 0, eave - 0.06, side * (d / 2 + 0.11), 0, 0, 0, IRON);
    // Leaves nobody cleared from the gutter.
    for (let i = 0; i < 9; i++) leaf(k, k.between(-w / 2, w / 2), eave + 0.03, side * (d / 2 + k.between(0, 0.15)));
  }
}

/** Corner boards, a stone foot, the board under the eaves and two downpipes. */
function shell(k: LaneKit, map: GrayboxMap, house: House, door: Door) {
  const b = footprint(map, house.prefix), cx = (b.min.x + b.max.x) / 2, cz = (b.min.z + b.max.z) / 2, w = b.max.x - b.min.x, d = b.max.z - b.min.z, brick = house.prefix === 'no4-';
  k.at(cx, 0, cz);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    if (brick) for (let i = 0; i < 13; i++) k.box(i % 2 ? 0.5 : 0.34, 0.42, i % 2 ? 0.34 : 0.5, house.trim, sx * (w / 2 - 0.1), 0.25 + i * 0.48, sz * (d / 2 - 0.1), STONE);
    else k.box(0.3, H - 0.05, 0.3, house.trim, sx * (w / 2 - 0.08), H / 2, sz * (d / 2 - 0.08), WOOD);
  }
  for (const s of [-1, 1]) { k.box(w, 0.28, 0.08, house.trim, 0, H - 0.16, s * (d / 2 + 0.03), WOOD); k.box(0.08, 0.28, d, house.trim, s * (w / 2 + 0.03), H - 0.16, 0, WOOD); k.box(0.07, 0.14, d, house.trim, s * (w / 2 + 0.03), 3.62, 0, WOOD); k.box(w, 0.14, 0.07, house.trim, 0, 3.62, s * (d / 2 + 0.03), WOOD); }
  for (const c of map.geometry) {
    if (!c.collisionId || !c.id.startsWith(house.prefix) || !/-(front|rear|west|east)\b/.test(c.id)) continue;
    const alongX = c.size.x > c.size.z, out = alongX ? Math.sign(c.position.z - cz) : Math.sign(c.position.x - cx);
    if (alongX) k.at(0, 0, 0).box(c.size.x, 0.42, 0.1, house.foot, c.position.x, 0.21, c.position.z + out * 0.2, STONE); else k.at(0, 0, 0).box(0.1, 0.42, c.size.z, house.foot, c.position.x + out * 0.2, 0.21, c.position.z, STONE);
  }
  const front = Math.cos(door.turn);
  for (const s of [-1, 1]) { const px = s > 0 ? b.max.x - 0.5 : b.min.x + 0.5, pz = door.z + front * 0.12; k.at(0, 0, 0).tube(0.055, 0.055, H - 0.3, 0x7f8380, px, H / 2 - 0.05, pz, 7, IRON); for (const y of [0.9, 3, 5.2]) k.box(0.18, 0.05, 0.06, 0x5f6360, px, y, pz, IRON); k.limb(new THREE.Vector3(px, 0.2, pz), new THREE.Vector3(px, 0.07, pz + front * 0.35), 0.055, 0.06, 0x7f8380, IRON, 7); }
}

/** What frames a doorway. The leaves stand open against the inner wall, so the gap is as free as it looks. */
function doorCase(k: LaneKit, house: House, door: Door, glow: Glow) {
  const w = door.width, t = house.trim, top = 3;
  k.at(door.x, 0, door.z, door.turn);
  for (const s of [-1, 1]) { k.box(0.26, top + 0.1, 0.16, t, s * (w / 2 + 0.13), top / 2, 0.08, WOOD); k.box(0.34, 0.2, 0.2, t, s * (w / 2 + 0.13), top + 0.02, 0.1, WOOD); k.box(0.34, 0.3, 0.2, t, s * (w / 2 + 0.13), 0.5, 0.1, WOOD); }
  k.box(w + 0.7, 0.2, 0.2, t, 0, top + 0.16, 0.1, WOOD);
  const lantern = (x: number, y: number, on: number) => {
    k.box(0.05, 0.05, 0.2, 0x202428, x, y + 0.24, 0.1, IRON); k.box(0.2, 0.05, 0.2, 0x202428, x, y + 0.19, 0.19, IRON); k.box(0.13, 0.26, 0.13, 0xffb964, x, y, 0.19, { glow: on, lamp: house.lamp, vary: 0 }); for (const a of [-1, 1]) for (const b of [-1, 1]) k.box(0.022, 0.3, 0.022, 0x202428, x + a * 0.075, y, 0.19 + b * 0.075, IRON); k.box(0.17, 0.04, 0.17, 0x202428, x, y - 0.15, 0.19, IRON);
  };
  const light = (x: number, y: number, power: number) => glow(door.x + Math.cos(door.turn) * x + Math.sin(door.turn) * 0.7, y, door.z - Math.sin(door.turn) * x + Math.cos(door.turn) * 0.7, 0xffae5c, power, 6);
  if (house.prefix === 'no7-') {
    // A pediment with a fan window, a lantern each side, and paper bats climbing the wall.
    k.slab([[-w / 2 - 0.5, 0], [w / 2 + 0.5, 0], [0, 0.95]], 0.16, t, 0, top + 0.26, 0.08, WOOD); k.slab([[-w / 2 - 0.05, 0], [w / 2 + 0.05, 0], [0, 0.72]], 0.03, 0x46564a, 0, top + 0.33, 0.175, WOOD);
    k.add(new THREE.CircleGeometry(0.42, 12, 0, Math.PI), 0xffc27a, 0, top + 0.36, 0.2, 0, 0, 0, { glow: 0.6, lamp: 'no7', vary: 0 }); for (let i = 1; i < 6; i++) k.box(0.03, 0.42, 0.02, t, Math.cos(i / 6 * Math.PI) * 0.21, top + 0.36 + Math.sin(i / 6 * Math.PI) * 0.21, 0.21, WOOD, 0, 0, i / 6 * Math.PI - Math.PI / 2);
    for (const s of [-1, 1]) lantern(s * (w / 2 + 0.62), 2.3, 1.5); light(w / 2 + 0.6, 2.3, 1.7); light(-w / 2 - 0.6, 2.3, 1.7);
    for (let i = 0; i < 7; i++) { const s = 0.2 + (i % 3) * 0.06; k.flat([[0, -0.5], [0.3, -0.1], [0.6, -0.34], [0.72, 0.05], [1.3, 0.32], [0.5, 0.42], [0.16, 0.2], [0.14, 0.44], [0, 0.26], [-0.14, 0.44], [-0.16, 0.2], [-0.5, 0.42], [-1.3, 0.32], [-0.72, 0.05], [-0.6, -0.34], [-0.3, -0.1]].map(([a, b]) => [a * s, b * s] as const), 0x08080a, 2.3 + i * 0.42 + Math.sin(i * 2) * 0.1, 3.3 + i * 0.36 + Math.cos(i * 3) * 0.16, 0.12, CLOTH, 0.2, 0, Math.sin(i * 5) * 0.4); }
  } else if (house.prefix === 'no9-') {
    // The porch light was the first thing the sellers took: a bare cable end and one cold bulb.
    k.box(w + 0.9, 0.07, 0.34, 0x5b4030, 0, top + 0.3, 0.17, WOOD); k.box(w - 0.3, 0.44, 0.03, 0x1a2636, 0, top + 0.56, 0.05, { rough: 0.1, metal: 0.4 }); for (let i = 0; i < 4; i++) k.box(0.05, 0.44, 0.05, t, -w / 2 + 0.3 + i * (w - 0.6) / 3, top + 0.56, 0.07, WOOD);
    k.limb(new THREE.Vector3(w / 2 + 0.6, 2.9, 0.06), new THREE.Vector3(w / 2 + 0.64, 2.45, 0.14), 0.014, 0.014, 0x111214, CLOTH, 4); k.box(0.22, 0.28, 0.06, 0xa0a49c, w / 2 + 0.7, 1.55, 0.08, IRON); // meter box
  } else {
    // A brick arch, a keystone, ivy, and a lamp that has burned here for sixty years.
    for (let i = 0; i <= 12; i++) { const a = i / 12 * Math.PI, rx = w / 2 + 0.2; k.box(0.34, 0.44, 0.2, i === 6 ? t : 0x6b4a3e, Math.cos(a) * rx, top + 0.18 + Math.sin(a) * 0.78, 0.1, STONE, 0, 0, Math.atan2(Math.sin(a) / 0.78 * rx, Math.cos(a)) - Math.PI / 2); }
    k.add(new THREE.CircleGeometry(1, 14, 0, Math.PI).scale(w / 2, 0.6, 1), 0xffae5c, 0, top + 0.28, 0.04, 0, 0, 0, { glow: 0.3, lamp: 'no4', vary: 0 });
    for (let i = 0; i < 46; i++) { const t2 = k.rand(), x = -w / 2 - 0.5 - k.rand() * 1.5 * (1 - t2 * 0.5), y = 0.1 + t2 * 4.6; k.lump(0.17, 0.14, 0.05, k.pick([0x2f3c24, 0x46502a, 0x6a3a20]), x + Math.sin(y * 2) * 0.18, y, 0.07, { rough: 1, sway: [0.012, 0, 2] }, 0.3, 0); }
  }
  // Open leaves, seen from the hall.
  k.at(door.x - Math.sin(door.turn) * 0.35, 0, door.z - Math.cos(door.turn) * 0.35, door.turn + Math.PI);
  const leafTint = house.prefix === 'no7-' ? 0x8c3a24 : house.prefix === 'no9-' ? 0x6a6a58 : 0x2c3a34;
  for (const s of [-1, 1]) { const x = s * (w / 2 + 0.72); k.box(1.36, 2.84, 0.06, leafTint, x, 1.44, 0.16, WOOD); for (const y of [0.72, 1.9]) k.box(0.98, y < 1 ? 0.8 : 1.1, 0.02, blend(leafTint, 0, 0.25), x, y, 0.2, WOOD); k.box(0.06, 0.16, 0.07, 0xb08a3a, x + s * 0.56, 1.35, 0.22, IRON); k.box(0.2, 3, 0.1, t, s * (w / 2 + 0.05), 1.5, 0.05, WOOD); }
  k.at(door.x, 0, door.z, door.turn).box(w, 0.04, 0.5, 0x4a3a2a, 0, 0.03, -0.2, WOOD);
}

/** A shaded lamp on a long cord from the rafters. */
function pendant(k: LaneKit, x: number, z: number, lamp: LampName, shade: number, colour: number, power: number, glow: Glow, y = 2.95) {
  k.at(x, 0, z).tube(0.012, 0.012, H - y - 0.1, 0x16140f, 0, (H + y) / 2, 0, 4); k.tube(0.1, 0.34, 0.26, shade, 0, y, 0, 10, { glow: 0.25, lamp, vary: 0 }); k.lump(0.08, 0.08, 0.08, blend(colour, 0xffffff, 0.4), 0, y - 0.1, 0, { glow: 2, lamp, vary: 0 }, 0, 1);
  glow(x, y, z, colour, power, 8.5);
}

/** The rooms: supper on the table, a sofa still warm, boxes half packed, a piano with its lid up. */
function rooms(k: LaneKit, map: GrayboxMap, glow: Glow) {
  const box = (id: string) => map.geometry.find((b) => b.id === id)!;
  const stand = (id: string, turn = 0) => { const b = box(id); k.at(b.position.x, 0, b.position.z, turn); return b.size; };
  // No. 7, sitting room and kitchen.
  let s = stand('no7-sofa'); const plum = 0x6a3f4a;
  k.box(s.x, 0.4, s.z, blend(plum, 0, 0.25), 0, 0.22, 0, CLOTH); k.box(0.26, s.y, s.z, plum, -s.x / 2 + 0.13, s.y / 2, 0, CLOTH); for (const e of [-1, 1]) k.box(s.x, 0.66, 0.24, plum, 0, 0.33, e * (s.z / 2 - 0.12), CLOTH); for (let i = 0; i < 4; i++) k.box(s.x - 0.3, 0.16, s.z / 4 - 0.16, blend(plum, 0xffffff, 0.06), 0.13, 0.49, (i - 1.5) * (s.z - 0.5) / 4, CLOTH); k.lump(0.28, 0.1, 0.5, 0xc07a3a, 0.16, 0.6, 1.3, CLOTH, 0.25); k.box(0.1, 0.34, 0.36, 0x9a8a4a, -0.18, 0.72, -1.5, CLOTH, 0, 0, 0.35);
  s = stand('no7-fridge', Math.PI / 2); k.box(s.z, s.y, s.x, 0xc2bda8, 0, s.y / 2, 0, { rough: 0.35, metal: 0.1 }); k.box(s.z - 0.04, 0.03, 0.02, 0x3a3a36, 0, 1.36, s.x / 2 + 0.005); for (const y of [1.0, 1.62]) k.box(0.05, 0.34, 0.06, 0x8f9496, -0.48, y, s.x / 2 + 0.03, IRON); for (const [x, y, c] of [[0.1, 1.05, 0xe8e0c8], [0.34, 0.9, 0xd89a4a], [0.2, 1.64, 0x9ab4c8]] as const) k.box(0.22, 0.28, 0.01, c, x, y, s.x / 2 + 0.012, CLOTH, 0, 0, k.between(-0.15, 0.15));
  s = stand('no7-counter'); k.box(s.x, s.y - 0.06, s.z - 0.1, 0x7a8468, 0, (s.y - 0.06) / 2, 0, WOOD); k.box(s.x + 0.06, 0.06, s.z, 0xa08a68, 0, s.y - 0.03, 0, { rough: 0.5 }); for (let i = 0; i < 8; i++) for (const f of [-1, 1]) { k.box(s.x / 8 - 0.08, 0.7, 0.02, 0x8a9476, (i - 3.5) * s.x / 8, 0.48, f * (s.z / 2 - 0.045), WOOD); k.box(0.1, 0.03, 0.03, 0xb08a3a, (i - 3.5) * s.x / 8, 0.76, f * (s.z / 2 - 0.02), IRON); }
  for (let i = 0; i < 4; i++) { const x = -2.5 + i * 1.25, z = 0.2; k.tube(0.15, 0.1, 0.025, 0xe0dccc, x, 1.012, z, 14, { rough: 0.3 }); k.lump(0.085, 0.03, 0.07, [0x8a5a2a, 0x6a7a3a, 0x9a4a2a, 0x8a5a2a][i], x, 1.035, z, undefined, 0.3); k.box(0.015, 0.008, 0.17, 0xb0b4b6, x + 0.21, 1.006, z, IRON); k.box(0.015, 0.008, 0.17, 0xb0b4b6, x - 0.21, 1.006, z, IRON); k.tube(0.04, 0.032, 0.12, 0x9ab4b8, x + 0.24, i === 2 ? 1.035 : 1.06, z - 0.24, 8, { rough: 0.1 }, i === 2 ? Math.PI / 2 : 0); }
  k.tube(0.2, 0.17, 0.2, 0xa83a2a, 0.1, 1.1, -0.2, 12, { rough: 0.35 }); k.tube(0.17, 0.17, 0.02, 0x7a4a1e, 0.1, 1.19, -0.2, 12); k.limb(new THREE.Vector3(0.1, 1.15, -0.2), new THREE.Vector3(0.36, 1.42, -0.28), 0.014, 0.014, 0x9a7a4a, WOOD, 5); for (const x of [-1.1, 1.3]) { k.tube(0.025, 0.03, 0.2, 0xe4dcc4, x, 1.1, -0.22, 7); k.lump(0.02, 0.05, 0.02, 0xffc060, x, 1.24, -0.22, { glow: 2.2, lamp: 'pumpkins', vary: 0 }, 0, 0); }
  pendant(k, -33, -16, 'no7', 0xd8a05a, 0xffb56a, 3.6, glow); pendant(k, -30, -23.1, 'no7', 0x9a4a3a, 0xffa050, 3.2, glow);
  // No. 9, mostly packed.
  s = stand('no9-bed'); k.box(s.x, 0.3, s.z, 0x5a4638, 0, 0.17, 0, WOOD); k.box(s.x - 0.08, 0.34, s.z - 0.06, 0xa9a290, 0, 0.5, 0, CLOTH); for (let i = 0; i < 5; i++) k.box(0.05, 0.345, s.z - 0.05, 0x77849a, -0.9 + i * 0.45, 0.5, 0, CLOTH);
  s = stand('no9-boxes'); for (const [x, y, z, w, h, d] of [[-0.38, 0.3, 0.05, 0.8, 0.6, 1.2], [0.42, 0.34, -0.1, 0.74, 0.68, 1.1], [-0.35, 0.86, 0, 0.72, 0.5, 0.9], [0.4, 0.94, -0.05, 0.7, 0.5, 0.8]]) { k.box(w, h, d, 0x94713f, x, y, z, CLOTH); k.box(0.09, h + 0.006, d + 0.006, 0xb89a62, x, y, z, CLOTH); }
  k.at(20.6, 0, -24.3).tube(0.07, 0.09, 0.03, 0x6a6e70, 0, 0.03, 0, 8, IRON); k.tube(0.025, 0.03, 0.16, 0xe4dcc4, 0, 0.12, 0, 7); k.lump(0.022, 0.05, 0.022, 0xffc060, 0, 0.24, 0, { glow: 2.4, lamp: 'no9', vary: 0 }, 0, 0); glow(20.6, 0.9, -24.3, 0xff9a40, 2.4, 8);
  // No. 4: lamplight, a wing chair and the piano.
  s = stand('no4-armchair', -Math.PI / 2); const moss = 0x4f5a3a; k.box(s.x, 0.42, s.z, moss, 0, 0.23, 0, CLOTH); k.box(s.x, s.y, 0.26, moss, 0, s.y / 2, -s.z / 2 + 0.13, CLOTH); for (const e of [-1, 1]) k.box(0.22, 0.7, s.z, blend(moss, 0, 0.12), e * (s.x / 2 - 0.11), 0.35, 0, CLOTH); k.box(0.72, 0.14, 0.8, blend(moss, 0xffffff, 0.07), 0, 0.5, 0.1, CLOTH); k.box(0.26, 0.02, 0.2, 0xd8d0b8, 0.1, 0.585, 0.15, CLOTH, 0, 0.5);
  s = stand('no4-piano', Math.PI); k.box(s.x, s.y, s.z * 0.45, 0x3a2418, 0, s.y / 2, -s.z * 0.27, { rough: 0.3 }); k.box(s.x, 0.74, s.z, 0x3a2418, 0, 0.37, 0, { rough: 0.3 }); k.box(s.x - 0.2, 0.03, 0.2, 0xe4dcc8, 0, 0.76, s.z / 2 - 0.16, { rough: 0.3 }); for (let i = 0; i < 24; i++) if (i % 7 !== 2 && i % 7 !== 6) k.box(0.04, 0.035, 0.12, 0x0c0a0a, -s.x / 2 + 0.16 + i * 0.08, 0.79, s.z / 2 - 0.2); k.box(0.5, 0.3, 0.015, 0xd8d0b8, 0, 0.98, 0.1, CLOTH, -0.2); for (const x of [-0.8, 0.8]) { k.tube(0.02, 0.05, 0.12, 0xb08a3a, x, 1.26, -0.3, 7, IRON); k.tube(0.02, 0.02, 0.12, 0xe4dcc4, x, 1.38, -0.3, 6); }
  pendant(k, -12.6, 18.4, 'no4', 0x6a7a4a, 0xffa858, 3.6, glow); pendant(k, -2.6, 24, 'no4', 0x8a5a3a, 0xff9a48, 2.4, glow);
}

/** The unfinished house: upper studs, rafters and ridge. Thin timber only: a gable you can see the moon through. */
function frame(k: LaneKit, map: GrayboxMap) {
  const truss = map.geometry.filter((b) => /^frame-truss-\d/.test(b.id)), raw = 0xa88e62;
  if (!truss.length) return;
  const { x } = truss[0].position, half = truss[0].size.x / 2, eave = truss[0].position.y, peak = eave + 1.62, at = (a: number, b: number, c: number) => new THREE.Vector3(a, b, c);
  k.at(0, 0, 0);
  for (const t of truss) for (const s of [-1, 1]) { k.limb(at(x + s * half, eave, t.position.z), at(x, peak, t.position.z), 0.075, 0.075, raw, WOOD, 4); k.limb(at(x + s * half * 0.5, eave, t.position.z), at(x + s * half * 0.5, eave + 0.8, t.position.z), 0.05, 0.05, raw, WOOD, 4); k.box(0.13, eave - 2.95, 0.13, raw, x + s * (half - 0.28), (eave + 2.95) / 2, t.position.z, WOOD); }
  const z0 = Math.min(...truss.map((t) => t.position.z)), z1 = Math.max(...truss.map((t) => t.position.z)); k.box(0.1, 0.16, z1 - z0 + 0.5, raw, x, peak, (z0 + z1) / 2, WOOD);
  const lumber = map.geometry.find((b) => b.id === 'frame-lumber-stack')!; k.at(lumber.position.x, 0, lumber.position.z);
  for (let y = 0; y < 5; y++) for (let i = 0; i < 4; i++) k.box(0.27, 0.19, lumber.size.z - k.between(0, 0.18), k.pick([raw, 0xb89c6c, 0x96794e]), -0.45 + i * 0.3, 0.12 + y * 0.215, 0, WOOD);
  // A tarpaulin thrown over it that the wind keeps lifting.
  k.ragged(1.3, 0.1, 1.9, 0.3, 0.05, 0x2f5a86, 0.02, 1.13, 0.2, { rough: 0.5, sway: [0.02, 0.01, 2] }, 0); k.box(0.02, 0.55, 1.7, 0x2f5a86, 0.64, 0.86, 0.2, { rough: 0.5, sway: [0.06, 0, 2.2] }); k.box(0.02, 0.4, 1.6, 0x2a5078, -0.64, 0.94, 0.25, { rough: 0.5, sway: [0.05, 0, 2] });
  const mixer = map.geometry.find((b) => b.id === 'frame-cement-mixer')!; k.at(mixer.position.x, 0, mixer.position.z, 0.5);
  k.tube(0.34, 0.56, 0.5, 0xc07a28, 0, 1.08, 0.12, 12, { rough: 0.5 }, 0.5); k.tube(0.56, 0.4, 0.5, 0xb06a20, 0, 0.72, -0.12, 12, { rough: 0.5 }, 0.5); k.tube(0.28, 0.28, 0.02, 0x14120f, 0, 1.3, 0.24, 12, undefined, 0.5); k.box(1.2, 0.3, 1.0, 0x5a5e5c, 0, 0.32, 0, IRON); for (const s of [-1, 1]) { k.box(0.1, 0.95, 0.5, 0x4a4e4c, s * 0.6, 0.6, 0, IRON); k.bar(0.26, 0.12, 0x141416, s * 0.58, 0.26, -0.4, 'x', 12); }
}


export function buildHouses(k: LaneKit, map: GrayboxMap, glow: Glow, hash: (key: string) => number) {
  const slab = (id: string) => map.geometry.find((b) => b.id === id)!;
  const [no7, no9, no4] = HOUSES;
  shell(k, map, no7, DOORS.no7); shell(k, map, no9, DOORS.no9); shell(k, map, no4, DOORS.no4);
  // Roof lines stay within a hand of what the Unseen stands on.
  roof(k, slab('no7-roof'), [[0, 8.12], [2.75, 7.86], [4.1, 7.0]], no7.roof, no7.trim);
  roof(k, slab('no9-roof'), [[0, 7.16]], no9.roof, no9.trim);
  roof(k, slab('no4-roof'), [[0, 7.3], [4.2, 7.02]], no4.roof, no4.trim);
  for (const house of HOUSES) doorCase(k, house, DOORS[house.prefix.slice(0, 3) as 'no7'], glow);
  // One lamp, one plant and one cat to a house; other lit windows show only the light.
  const shown = new Map<House, number>();
  (map.decor ?? []).filter((d) => d.kind === 'window').forEach((d) => {
    const house = houseAt(map, d.x, d.z);
    if (!house) return;
    const motif = shown.get(house) ?? 0, still = d.color !== undefined && d.color !== TV_LIGHT;
    if (still) shown.set(house, motif + 1);
    window(k, house, d, hash(`window:${d.x}:${d.y}:${d.z}`), motif, glow);
  });
  rooms(k, map, glow);
  frame(k, map);

  // What each roof carries, thin against the sky: a witch on a vane, an aerial, a chimney with its pots.
  const ridge = slab('no7-roof').position, iron: Surf = { rough: 0.5, metal: 0.4, vary: 0 };
  k.at(ridge.x + 6.5, 8.1, ridge.z); k.tube(0.03, 0.04, 1.7, 0x15161a, 0, 0.85, 0, 5, iron); k.box(1.5, 0.03, 0.03, 0x15161a, 0, 0.75, 0, iron); k.box(0.03, 0.03, 0.7, 0x15161a, 0, 0.6, 0, iron);
  k.slab([[-0.85, 0], [-0.35, 0.05], [-0.25, 0.3], [0.02, 0.62], [0.1, 1.0], [0.28, 0.66], [0.22, 0.42], [0.3, 0.1], [0.95, 0.04], [0.95, -0.03], [-0.35, -0.03]], 0.03, 0x0d0d11, 0, 1.2, 0, { ...iron, sway: [0.03, 0.14, 0.7] });
  const nine = slab('no9-roof').position; k.at(nine.x - 6, 7.1, nine.z + 1, 0.5); k.tube(0.025, 0.03, 2.5, 0x8a8e90, 0, 1.25, 0, 5, iron); for (let i = 0; i < 6; i++) k.box(1.3 - i * 0.16, 0.025, 0.025, 0x8a8e90, 0, 2.3, -0.5 + i * 0.22, iron); k.box(0.03, 0.03, 1.3, 0x8a8e90, 0, 2.3, 0.05, iron);
  const stack = slab('no4-chimney'), sy = stack.position.y + stack.size.y / 2; k.at(stack.position.x, 0, stack.position.z); k.box(1.24, 0.16, 1.24, no4.trim, 0, sy, 0, STONE); k.box(1.12, 0.12, 1.12, 0x5a4038, 0, sy - 0.22, 0, STONE); for (const s of [-1, 1]) k.tube(0.13, 0.17, 0.55, 0x9a5a3a, s * 0.24, sy + 0.34, 0, 8, STONE);

  // No. 9's garage: a shut up-and-over door with the sellers' light still showing under it.
  k.at(GARAGE.x, 0, GARAGE.z, 0); const gw = GARAGE.width, gh = GARAGE.height;
  for (let i = 0; i < 4; i++) { k.box(gw, gh / 4 - 0.03, 0.07, 0xb0a888, 0, 0.06 + gh / 8 + i * gh / 4, 0.06, WOOD); for (let j = 0; j < 4; j++) k.box(gw / 4 - 0.18, gh / 4 - 0.2, 0.02, i === 2 ? 0x1a2636 : 0x9c9476, (j - 1.5) * gw / 4, 0.06 + gh / 8 + i * gh / 4, 0.1, i === 2 ? { rough: 0.1, metal: 0.4 } : WOOD); }
  for (const s of [-1, 1]) k.box(0.18, gh + 0.2, 0.14, no9.trim, s * (gw / 2 + 0.09), gh / 2 + 0.06, 0.07, WOOD); k.box(gw + 0.5, 0.2, 0.18, no9.trim, 0, gh + 0.16, 0.09, WOOD); k.box(0.3, 0.05, 0.06, 0x6a6e70, 0, 0.5, 0.11, IRON); k.box(gw - 0.06, 0.035, 0.03, 0xffb060, 0, 0.03, 0.08, { glow: 0.9, lamp: 'no9', vary: 0 });

  // Doorsteps. No. 7: a bowl that says help yourself, tipped over.
  k.at(-31.6, 0.37, -11.2); k.tube(0.24, 0.13, 0.17, 0x4a3084, 0, 0.18, 0, 12, { rough: 0.8 }, 1.25); k.tube(0.21, 0.21, 0.01, 0x120a1c, 0, 0.208, 0.083, 12, undefined, 1.25); for (let i = 0; i < 16; i++) sweet(k, k.between(-0.5, 0.35), 0.02, 0.2 + k.rand() * 0.6);
  // No. 4: half a pumpkin carved on yesterday's paper, the knife still in reach.
  k.at(-5.1, 0.37, 13.0, 2.6); k.box(0.9, 0.008, 0.62, 0xb0aa98, 0, 0.005, 0, CLOTH, 0, 0.2); k.box(0.6, 0.008, 0.5, 0xa09a88, 0.3, 0.01, 0.2, CLOTH, 0, -0.4);
  pumpkin(k, 0, 0.22, 0, 0.26, 0xc8641a); k.tube(0.13, 0.11, 0.02, 0x3a1a08, 0, 0.425, 0, 10); k.tube(0.05, 0.14, 0.09, 0xb85414, 0.4, 0.06, 0.16, 8); k.flat([[-0.05, -0.04], [0.05, -0.04], [0, 0.05]], 0x1c0c04, 0.1, 0.27, 0.285); k.box(0.02, 0.012, 0.2, 0xb0b4b6, -0.36, 0.02, 0.18, IRON, 0, 0.6); k.box(0.03, 0.025, 0.12, 0x3a2418, -0.27, 0.02, 0.31, WOOD, 0, 0.6); for (let i = 0; i < 10; i++) k.box(0.03, 0.01, 0.018, 0xe0cf98, k.between(-0.3, 0.3), 0.022, k.between(0.25, 0.5), undefined, 0, k.rand() * 3);
}

export function sweet(k: LaneKit, x: number, y: number, z: number) {
  const c = k.pick([0xd83a4a, 0xe8b030, 0x5ab06a, 0xb05ac8, 0xe07a2a, 0x4a90c8]), a = k.rand() * 3; k.box(0.055, 0.03, 0.035, c, x, y, z, { rough: 0.3 }, 0, a); k.box(0.1, 0.008, 0.025, c, x, y, z, { rough: 0.3 }, 0, a);
}
