import type { GrayboxMap } from './types.js';
import { facilityMap } from './facility.js';
import { hollowLaneMap } from './hollow-lane.js';
import { ashgroveManorMap } from './ashgrove-manor.js';
import { openFacing } from './mapRules.js';

export type MapId = typeof facilityMap.id | typeof hollowLaneMap.id | typeof ashgroveManorMap.id;
export const MAP_IDS: readonly MapId[] = [facilityMap.id, hollowLaneMap.id, ashgroveManorMap.id];
export const MAPS: Record<MapId, GrayboxMap> = {
  [facilityMap.id]: facilityMap,
  [hollowLaneMap.id]: hollowLaneMap,
  [ashgroveManorMap.id]: ashgroveManorMap,
};

// Normalize every spawn to face open space (authored facings near walls looked straight at them).
for (const map of Object.values(MAPS)) {
  for (const spawn of map.spawns) spawn.facing = openFacing(map, spawn.position.x, spawn.position.z, spawn.facing);
}

export function isMapId(value: unknown): value is MapId {
  return typeof value==='string' && MAP_IDS.includes(value as MapId);
}

export function getMap(value: unknown): GrayboxMap {
  return isMapId(value) ? MAPS[value] : facilityMap;
}
