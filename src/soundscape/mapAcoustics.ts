/** What a map does to sound: which floor is underfoot, and how much wall stands in the way. Pure. */
import { getMap } from '../../shared/maps/registry';
import type { MapMaterial } from '../../shared/maps/types';
import type { MapId } from '../../shared/protocol';
import { collisionSpans, segmentBoxEntry } from '../../shared/wave3Rules';
import type { SampleName } from './samples';

export type StepSurface = Extract<SampleName, 'stepConcrete' | 'stepStone' | 'stepWood' | 'stepGrass' | 'stepGravel' | 'stepCarpet'>;

const SURFACES: Partial<Record<MapMaterial, StepSurface>> = {
  wood: 'stepWood', vegetation: 'stepGrass', asphalt: 'stepConcrete', concrete: 'stepConcrete', plaster: 'stepStone', brick: 'stepStone', tile: 'stepStone', carpet: 'stepCarpet', metal: 'stepConcrete',
};

/** Overlapping floors are drawn stacked by material (see floorHeight in visual/mapBuilder.ts): the top one is walked on. */
const LAYER: Partial<Record<MapMaterial, number>> = { vegetation: 0, asphalt: 1, concrete: 2, plaster: 3, brick: 3, tile: 3, metal: 3, carpet: 5, wood: 4 };

export function surfaceAt(mapId: MapId, x: number, z: number): StepSurface {
  let top: MapMaterial | undefined;
  for (const f of getMap(mapId).floors) {
    if (Math.abs(x - f.x) > f.width / 2 || Math.abs(z - f.z) > f.depth / 2) continue;
    if (top === undefined || (LAYER[f.material] ?? 3) >= (LAYER[top] ?? 3)) top = f.material;
  }
  if (top) return SURFACES[top] ?? 'stepStone';
  // Bare ground: lawn outdoors, the facility's tiles indoors.
  return mapId === 'hollow-lane' ? 'stepGrass' : 'stepStone';
}

/** Anything lower than this is talked over, not through. */
const WALL_TOP = 2.2;

/** Number of full-height walls between two points, capped at `max`. */
export function wallsBetween(mapId: MapId, a: { x: number; z: number }, b: { x: number; z: number }, max = 3): number {
  const map = getMap(mapId);
  const spans = collisionSpans(map);
  let walls = 0;
  for (const box of map.collisions) {
    const span = spans.get(box.id);
    if (span && (span[1] < WALL_TOP || span[0] > 1.6)) continue;
    const at = segmentBoxEntry(a, b, box);
    // A source flush against (or inside) a wall is not behind it.
    if (at === undefined || at <= 0.001 || at >= 0.995) continue;
    if (++walls >= max) break;
  }
  return walls;
}
