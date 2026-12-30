import type { MapId } from '../protocol.js';
import type { GrayboxMap } from './types.js';
import { facilityMap } from './facility.js';
import { hollowLaneMap } from './hollow-lane.js';
import { ashgroveManorMap } from './ashgrove-manor.js';
import { starfallGalleriaMap } from './starfall-galleria.js';
import { grandAspenMap } from './grand-aspen.js';
import { merriweatherPierMap } from './merriweather-pier.js';
import { sterlingHouseMap } from './sterling-house.js';
import { orpheumTheatreMap } from './orpheum-theatre.js';
import { halcyonFerryMap } from './halcyon-ferry.js';
import { groundAt, openFacing } from './mapRules.js';
import { scaleMap } from './scale.js';

export type { MapId } from '../protocol.js';
/** Maps the lobby offers, first one the default. */
export const MAP_IDS: readonly MapId[] = ['starfall-galleria', 'grand-aspen', 'merriweather-pier', 'hollow-lane', 'ashgrove-manor', 'sterling-house', 'orpheum-theatre', 'halcyon-ferry'];
export const DEFAULT_MAP_ID: MapId = MAP_IDS[0];
export const MAPS: Record<MapId, GrayboxMap> = {
  // Authored on a compact grid; spread out so 8 players have room to split up and hide.
  'starfall-galleria': scaleMap(starfallGalleriaMap),
  'grand-aspen': scaleMap(grandAspenMap),
  'merriweather-pier': scaleMap(merriweatherPierMap),
  'hollow-lane': scaleMap(hollowLaneMap),
  'ashgrove-manor': scaleMap(ashgroveManorMap),
  'sterling-house': scaleMap(sterlingHouseMap),
  'orpheum-theatre': scaleMap(orpheumTheatreMap),
  'halcyon-ferry': scaleMap(halcyonFerryMap),
  // Retired from the lobby (one big hall). The rule tests and load tools still use it as a test range.
  'research-facility': scaleMap(facilityMap),
};

// Normalize every spawn to face open space (authored facings near walls looked straight at them).
for (const map of Object.values(MAPS)) {
  for (const spawn of map.spawns) spawn.facing = openFacing(map, spawn.position.x, spawn.position.z, spawn.facing);
  for (const { position } of [...map.spawns, ...map.wards, ...(map.machine ? [map.machine] : [])]) position.y = groundAt(map, position.x, position.z);
}

/** Every map has its own acoustic character: room tone, reverb and ambient events. */
export type SoundPlace = MapId;

export function isMapId(value: unknown): value is MapId {
  return typeof value==='string' && Object.hasOwn(MAPS, value);
}

export function getMap(value: unknown): GrayboxMap {
  return isMapId(value) ? MAPS[value] : MAPS[DEFAULT_MAP_ID];
}
