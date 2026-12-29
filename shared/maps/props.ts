import type { MapId } from './registry.js';
import { getMap } from './registry.js';

export type PropKind = 'chair' | 'crate' | 'barrier' | 'bottle' | 'case';
type Placement = [x: number, y: number, z: number, kind: PropKind];

/** Throwable props in authored (60x44) coordinates, 14 per map. */
export const AUTHORED_PROPS: Record<MapId, Placement[]> = {
  'research-facility': [
  [-18,0,10,'chair'],[-14,0,12,'crate'],[-8,0,14,'barrier'],[-4,0,10,'bottle'],
  [2,0,12,'case'],[8,0,14,'chair'],[14,0,10,'crate'],[20,0,16,'bottle'],
  [-20,0,-10,'barrier'],[-12,0,-14,'chair'],[-4,0,-16,'crate'],[4,0,-12,'bottle'],
  [12,0,-14,'case'],[20,0,-8,'chair']
],
  'hollow-lane': [[-26.5,0,3,'barrier'],[-21.5,0,-10,'chair'],[-5.5,0,-14.5,'crate'],[-1,0,6,'bottle'],[10,0,3,'case'],[-23.5,0,10,'chair'],[10,0,-19.5,'barrier'],[25.6,0,-20.2,'crate'],[-8.5,0,14,'bottle'],[5.5,0,15.5,'chair'],[16,0,15,'case'],[17,0,7.5,'barrier'],[-13,0,20.5,'bottle'],[-15.5,0,-19.5,'crate']],
  'ashgrove-manor': [[-15,0,-3,'chair'],[-11,0,-11,'chair'],[-26.2,0,-8,'crate'],[-4,0,9,'bottle'],[10,0,-15,'case'],[-1,0,-1,'chair'],[3.5,0,4.8,'barrier'],[7,0,13.8,'crate'],[13.5,0,9.5,'bottle'],[-22,0,18.2,'barrier'],[22.8,0,-6.4,'case'],[24,0,9,'bottle'],[-19,0,13,'chair'],[-26.2,0,9,'crate']],
};

/** Prop starting positions in the live (scaled) layout. */
export function propLayout(mapId: MapId) {
  const s = getMap(mapId).layoutScale ?? 1;
  return AUTHORED_PROPS[mapId].map(([x, y, z, kind]) => ({ x: x * s, y, z: z * s, kind }));
}
