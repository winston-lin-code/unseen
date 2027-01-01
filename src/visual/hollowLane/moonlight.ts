/**
 * Baked light for a street that never moves. Once per visit the whole map is looked at from above, in
 * quarter-metre squares, and two small pictures are made:
 *  - shade: how high the moon's shadow reaches over each spot, how much open sky it sees, fallen leaves;
 *  - lamps: the coloured light every window, pumpkin and string of bulbs throws on the ground around it.
 * So forty small pools of light and real moon shadows cost a pixel two texture reads. Pure: no WebGL.
 */
import type { MapPoint } from '../../../shared/maps/types';
import { hash01 } from '../mapMood';

export const CELL = 0.25;
/** Shade heights are stored as (height + 1) / SPAN: 0 means the moon reaches the ground. */
export const SPAN = 14;
/** Lamp colours are stored as sqrt(light / LAMP_PEAK). */
export const LAMP_PEAK = 3;

/** Something that stops light: a footprint and the height it reaches. */
export interface Caster { minX: number; maxX: number; minZ: number; maxZ: number; top: number; /** Off the ground: stops the moon, not the lamps. */ over?: boolean; /** Ragged outline, like a tree. */ leafy?: boolean }
export interface BakedLamp { x: number; y: number; z: number; color: readonly [number, number, number]; power: number; reach: number }
export interface LaneLight { width: number; height: number; minX: number; minZ: number; shade: Uint8Array; lamps: Uint8Array }

export function bakeLaneLight(bounds: { minX: number; maxX: number; minZ: number; maxZ: number }, casters: readonly Caster[], lamps: readonly BakedLamp[], moon: MapPoint, leaves: (x: number, z: number) => number = () => 0): LaneLight {
  const { minX, minZ } = bounds, width = Math.ceil((bounds.maxX - minX) / CELL), height = Math.ceil((bounds.maxZ - minZ) / CELL);
  const standing = new Float32Array(width * height), all = new Float32Array(width * height);
  const clamp = (v: number, hi: number) => (v < 0 ? 0 : v > hi ? hi : v);
  for (const c of casters) {
    const x0 = clamp(Math.floor((c.minX - minX) / CELL), width - 1), x1 = clamp(Math.ceil((c.maxX - minX) / CELL) - 1, width - 1);
    const z0 = clamp(Math.floor((c.minZ - minZ) / CELL), height - 1), z1 = clamp(Math.ceil((c.maxZ - minZ) / CELL) - 1, height - 1);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, rx = (x1 - x0) / 2 + 0.5, rz = (z1 - z0) / 2 + 0.5;
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      let top = c.top;
      if (c.leafy) {
        const d = Math.hypot((x - cx) / rx, (z - cz) / rz), ragged = hash01(`leaf:${x >> 1},${z >> 1}`);
        if (d > 0.78 + ragged * 0.3 || ragged > 0.86) continue;
        top = c.top - d * 0.8;
      }
      const i = z * width + x;
      if (!c.over && top > standing[i]) standing[i] = top;
      if (top > all[i]) all[i] = top;
    }
  }

  const shade = new Uint8Array(width * height * 4), flat = Math.hypot(moon.x, moon.z) || 1, rise = moon.y / flat, mx = moon.x / flat, mz = moon.z / flat;
  /** Steps toward the moon, and points round about, worked out once. */
  const toMoon: Array<[number, number, number]> = [], around: Array<[number, number, number]> = [];
  for (let d = CELL * 1.5; d < 13; d += CELL * 1.5) toMoon.push([Math.round(mx * d / CELL), Math.round(mz * d / CELL), d * rise]);
  for (const r of [1.2, 3, 6.5]) for (let k = 0; k < 8; k++) { const a = (k + 0.5) / 8 * Math.PI * 2; around.push([Math.round(Math.cos(a) * r / CELL), Math.round(Math.sin(a) * r / CELL), 1 / (r * 2.2)]); }
  for (let z = 0; z < height; z++) for (let x = 0; x < width; x++) {
    const i = z * width + x;
    let reach = all[i] > 3 && standing[i] < 3 ? all[i] : -1;
    for (const [ox, oz, drop] of toMoon) {
      const sx = x + ox, sz = z + oz;
      if (sx < 0 || sz < 0 || sx >= width || sz >= height) break;
      const top = all[sz * width + sx];
      if (top > 0 && top - drop > reach) reach = top - drop;
    }
    // Open sky: how steeply the surroundings rise, in eight directions.
    let shut = 0;
    for (const [ox, oz, slope] of around) shut += Math.min(1, all[clamp(z + oz, height - 1) * width + clamp(x + ox, width - 1)] * slope) / around.length;
    const inside = all[i] > 3 && standing[i] < 3;
    shade[i * 4] = Math.round(Math.min(1, Math.max(0, (reach + 1) / SPAN)) * 255);
    shade[i * 4 + 1] = Math.round(Math.max(0.3, (inside ? 0.62 : 1) - shut * 0.75) * 255);
    shade[i * 4 + 2] = Math.round(Math.min(1, Math.max(0, leaves(minX + (x + 0.5) * CELL, minZ + (z + 0.5) * CELL))) * 255);
    shade[i * 4 + 3] = 255;
  }

  const light = new Float32Array(width * height * 3);
  for (const lamp of lamps) {
    const lx = (lamp.x - minX) / CELL, lz = (lamp.z - minZ) / CELL, r = lamp.reach / CELL;
    for (let z = Math.max(0, Math.floor(lz - r)); z < Math.min(height, lz + r); z++) for (let x = Math.max(0, Math.floor(lx - r)); x < Math.min(width, lx + r); x++) {
      const dx = x + 0.5 - lx, dz = z + 0.5 - lz, d = Math.hypot(dx, dz);
      if (d >= r) continue;
      let open = true;
      // A lamp at height y over a spot on the ground: blocked by whatever stands higher than the line between.
      for (let s = 2; s < d - 1.5 && open; s += 1) if (standing[Math.floor(z + 0.5 - dz * s / d) * width + Math.floor(x + 0.5 - dx * s / d)] > lamp.y * s / d + 0.05) open = false;
      if (!open) continue;
      const m = d * CELL, edge = 1 - d / r, e = lamp.power * edge * edge * (3 - 2 * edge) / (1 + m * m * 0.55), i = (z * width + x) * 3;
      for (let c = 0; c < 3; c++) light[i + c] += lamp.color[c] * e;
    }
  }
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) for (let c = 0; c < 4; c++) out[i * 4 + c] = c === 3 ? 255 : Math.round(Math.sqrt(Math.min(1, light[i * 3 + c] / LAMP_PEAK)) * 255);
  return { width, height, minX, minZ, shade, lamps: out };
}
