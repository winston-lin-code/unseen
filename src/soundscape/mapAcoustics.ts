/** What a map does to sound: what is underfoot or in the claws, and how much wall stands in the way. Pure. */
import { groundAt } from '../../shared/maps/mapRules';
import { getMap } from '../../shared/maps/registry';
import { lidAt, spaceOf } from '../../shared/maps/space';
import type { MapBox, MapMaterial } from '../../shared/maps/types';
import type { MapId } from '../../shared/protocol';
import { collisionSpans, segmentBoxEntry } from '../../shared/wave3Rules';

/** What a foot or a claw lands on. Each has one voice in surfaces.ts. */
export type Footing = 'asphalt' | 'concrete' | 'stone' | 'tile' | 'wood' | 'metal' | 'glass' | 'grass' | 'gravel' | 'chips' | 'earth' | 'snow' | 'carpet';

const FOOTING: Record<MapMaterial, Footing> = {
  asphalt: 'asphalt', concrete: 'concrete', plaster: 'stone', brick: 'stone', tile: 'tile', glass: 'glass', wood: 'wood', metal: 'metal', vegetation: 'grass', carpet: 'carpet',
};
/** Floors whose material only says how they are drawn; the name says what they are. */
const BY_NAME: ReadonlyArray<readonly [RegExp, Footing]> = [
  [/gravel/, 'gravel'], [/woodchip|sawdust/, 'chips'], [/^snow/, 'snow'], [/lino$/, 'tile'], [/-lip$/, 'earth'],
];
const footing = (id: string, material: MapMaterial | undefined): Footing => BY_NAME.find(([name]) => name.test(id))?.[1] ?? FOOTING[material ?? 'plaster'];

/** Overlapping floors are drawn stacked by material (see floorHeight in visual/mapBuilder.ts): the top one is walked on. */
const LAYER: Partial<Record<MapMaterial, number>> = { vegetation: 0, asphalt: 1, concrete: 2, plaster: 3, brick: 3, tile: 3, metal: 3, carpet: 5, wood: 4 };

/** The floor, stoop or stage at a spot. With the height of the feet, also whatever they stand on top of. */
export function footingAt(mapId: MapId, x: number, z: number, feet?: number): Footing {
  const map = getMap(mapId), ground = groundAt(map, x, z);
  if (feet !== undefined && feet > ground + 0.4) {
    const under = map.geometry.find((b) => !b.hidden && Math.abs(b.position.y + b.size.y / 2 - feet) < 0.3 && Math.abs(x - b.position.x) < b.size.x / 2 + 0.4 && Math.abs(z - b.position.z) < b.size.z / 2 + 0.4);
    if (under) return footing(under.id, under.material);
  }
  if (ground > 0.02) {
    let top: { id: string; y: number; material: MapMaterial } | undefined;
    for (const r of map.rises ?? []) if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ && (!top || r.y > top.y)) top = r;
    if (top) return footing(top.id, top.material);
  }
  let top: { id: string; material: MapMaterial } | undefined;
  for (const f of map.floors) {
    if (Math.abs(x - f.x) > f.width / 2 || Math.abs(z - f.z) > f.depth / 2) continue;
    if (top === undefined || (LAYER[f.material] ?? 3) >= (LAYER[top.material] ?? 3)) top = f;
  }
  if (top) return footing(top.id, top.material);
  // Bare ground: lawn outdoors, the facility's tiles indoors.
  return map.roofed ? 'tile' : 'grass';
}

/** What a climber near this point (feet or eyes) holds on to: the closest wall, or the ceiling over it. */
export function gripAt(mapId: MapId, p: { x: number; y: number; z: number }): { footing: Footing; ceiling: boolean } {
  const map = getMap(mapId);
  let side: MapBox | undefined, sideGap = 1.2, over: MapBox | undefined, overGap = 1.5;
  for (const b of map.geometry) {
    if (b.hidden) continue;
    const dx = Math.max(0, Math.abs(p.x - b.position.x) - b.size.x / 2), dz = Math.max(0, Math.abs(p.z - b.position.z) - b.size.z / 2);
    if (dx > 1.2 || dz > 1.2) continue;
    const low = b.position.y - b.size.y / 2, high = b.position.y + b.size.y / 2, gap = Math.hypot(dx, dz);
    if (low >= p.y && dx + dz < 0.4 && low - p.y < overGap) { over = b; overGap = low - p.y; }
    else if (b.collisionId && low < p.y + 0.6 && high > p.y - 0.6 && gap < sideGap) { side = b; sideGap = gap; }
  }
  const lid = lidAt(spaceOf(map), p.x, p.z);
  // The body hangs 1.1 m below what it holds; flat against a wall it is within 0.4 m of it.
  if (sideGap > 0.55 && lid !== undefined && lid - p.y < overGap) return { footing: mapId === 'halcyon-ferry' ? 'metal' : 'stone', ceiling: true };
  if (sideGap > 0.55 && over) return { footing: footing(over.id, over.material), ceiling: true };
  return { footing: side ? footing(side.id, side.material) : 'stone', ceiling: false };
}

/** Anything lower than this is talked over, not through. */
const WALL_TOP = 2.2;

/** Number of full-height walls between two points, capped at `max`. With heights, a wall the line passes over does not count. */
export function wallsBetween(mapId: MapId, a: { x: number; y?: number; z: number }, b: { x: number; y?: number; z: number }, max = 3): number {
  const map = getMap(mapId);
  const spans = collisionSpans(map);
  let walls = 0;
  for (const box of map.collisions) {
    const span = spans.get(box.id);
    if (span && (span[1] < WALL_TOP || span[0] > 1.6)) continue;
    const at = segmentBoxEntry(a, b, box);
    // A source flush against (or inside) a wall is not behind it.
    if (at === undefined || at <= 0.001 || at >= 0.995) continue;
    if (span && a.y !== undefined && b.y !== undefined && a.y + (b.y - a.y) * at > span[1] + 0.2) continue;
    if (++walls >= max) break;
  }
  return walls;
}
