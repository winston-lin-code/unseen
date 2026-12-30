import type { MapId } from './registry.js';
import { groundAt } from './mapRules.js';
import { getMap } from './registry.js';

export type PropKind = 'chair' | 'crate' | 'barrier' | 'bottle' | 'case';
type Placement = [x: number, y: number, z: number, kind: PropKind];

/** Throwable props in authored (60x44) coordinates, 14 per map. */
export const AUTHORED_PROPS: Record<MapId, Placement[]> = {
  'starfall-galleria': [[-20.4,0,-7,'chair'],[-7.6,0,-9.2,'case'],[4.8,0,-15.4,'crate'],[9.8,0,-16.2,'chair'],[24.8,0,-8.8,'bottle'],[-17.4,0,-1.6,'barrier'],[-26.8,0,-2.4,'crate'],[2.6,0,6,'bottle'],[18.6,0,-0.4,'chair'],[23.8,0,6.6,'chair'],[-13.4,0,15.6,'bottle'],[3.4,0,16.6,'barrier'],[7,0,18.8,'case'],[13.6,0,-18.8,'crate']],
  'grand-aspen': [[-21.6,0,8,'chair'],[-9.7,0,-3.6,'bottle'],[-25.4,0,-2.6,'chair'],[-13.2,0,-12.2,'case'],[-18.6,0,15.4,'chair'],[-6.4,0,-12.4,'crate'],[7,0,-16,'crate'],[2.8,0,-6,'chair'],[7.6,0,5.2,'bottle'],[-6.6,0,8.6,'chair'],[3.6,0,13.6,'bottle'],[11.9,0,-6,'barrier'],[11.9,0,5,'barrier'],[-12.4,0,19.4,'case']],
  'merriweather-pier': [[-22,0,-3.6,'barrier'],[-13.4,0,1.4,'crate'],[-8.6,0,-2.6,'bottle'],[4.6,0,5.2,'chair'],[10,0,-7.6,'crate'],[-0.2,0,-13.8,'bottle'],[9.8,0,-19.6,'case'],[14.8,0,-14.6,'barrier'],[24.4,0,-4.6,'chair'],[20.2,0,4.4,'crate'],[-2.6,0,11.6,'chair'],[8.4,0,14.4,'case'],[-14.8,0,18.6,'crate'],[-19,0,12,'bottle']],
  // The retired test range.
  'research-facility': [
  [-18,0,10,'chair'],[-14,0,12,'crate'],[-8,0,14,'barrier'],[-4,0,10,'bottle'],
  [2,0,12,'case'],[8,0,14,'chair'],[14,0,10,'crate'],[20,0,16,'bottle'],
  [-20,0,-10,'barrier'],[-12,0,-14,'chair'],[-4,0,-16,'crate'],[4,0,-12,'bottle'],
  [12,0,-14,'case'],[20,0,-8,'chair']
],
  'hollow-lane': [[-26.5,0,3,'barrier'],[-21.5,0,-10,'chair'],[-5.5,0,-14.5,'crate'],[-1,0,6,'bottle'],[10,0,3,'case'],[-23.5,0,10,'chair'],[10,0,-19.5,'barrier'],[25.6,0,-20.2,'crate'],[-8.5,0,14,'bottle'],[5.5,0,15.5,'chair'],[16,0,15,'case'],[17,0,7.5,'barrier'],[-13,0,20.5,'bottle'],[-15.5,0,-19.5,'crate']],
  'ashgrove-manor': [[-15,0,-3,'chair'],[-11,0,-11,'chair'],[-26.2,0,-8,'crate'],[-4,0,9,'bottle'],[10,0,-15,'case'],[-1,0,-1,'chair'],[3.5,0,4.8,'barrier'],[7,0,13.8,'crate'],[13.5,0,9.5,'bottle'],[-22,0,18.2,'barrier'],[22.8,0,-6.4,'case'],[25.6,0,10.6,'bottle'],[-19,0,13,'chair'],[-26.2,0,9,'crate']],
  'sterling-house': [[-22.4,0,-19,'crate'],[-19,0,18.4,'barrier'],[-9.8,0,-15.6,'crate'],[-3.6,0,-19.6,'bottle'],[12,0,-20,'case'],[22.6,0,-12.6,'chair'],[-7.6,0,-5.8,'chair'],[-0.2,0,0.8,'chair'],[13.4,0,-6.2,'bottle'],[2.8,0,4.2,'barrier'],[-9.4,0,13.6,'chair'],[12.6,0,7.4,'bottle'],[19,0,12.6,'bottle'],[23.8,0,-1.4,'case']],
  'orpheum-theatre': [[-21.8,0,2.8,'barrier'],[-16.4,0,8.6,'bottle'],[-16.2,0,-13.4,'bottle'],[-11.6,0,-13.6,'chair'],[2.4,0,-12.2,'bottle'],[8.6,0,-13.2,'chair'],[20,0,-18.6,'crate'],[20.6,0,-3.4,'chair'],[14,0,-5,'case'],[-6.6,0,-1.8,'bottle'],[-17,0,12.6,'bottle'],[-10,0,12.4,'crate'],[13,0,12.6,'chair'],[17.4,0,16.2,'case']],
  'halcyon-ferry': [[-0.9,0,-16.6,'chair'],[5.8,0,-14.2,'bottle'],[-5.6,0,-16.4,'bottle'],[7.6,0,-11,'chair'],[-10.6,0,-9.4,'bottle'],[5.6,0,1.8,'chair'],[-3.4,0,11,'crate'],[4.4,0,16.6,'crate'],[11.6,0,12.4,'barrier'],[10,0,18.2,'bottle'],[20.2,0,3.6,'barrier'],[23,0,-3.2,'case'],[-16,0,-12.6,'case'],[-19.4,0,17.8,'crate']],
};

/** Prop starting positions in the live (scaled) layout. */
export function propLayout(mapId: MapId) {
  const s = getMap(mapId).layoutScale ?? 1;
  return AUTHORED_PROPS[mapId].map(([x, y, z, kind]) => ({ x: x * s, y: y + groundAt(getMap(mapId), x * s, z * s), z: z * s, kind }));
}
